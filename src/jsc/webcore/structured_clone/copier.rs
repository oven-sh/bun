//! `structuredClone(value)` without the bytes in between, for what takes no JavaScript to read.

use core::ops::Range;

use bun_core::StackCheck;

use super::format::Text;
use super::table::{Addresses, Identities};
use super::value::{Class, Kind};
use super::{Failure, LONG_STRING, Result, poll};
use crate::bindgen::{
    Collection, DirectValue, Fresh, FreshIfFillable, JsHeap, JsLocal, OrdinaryElements,
};
use crate::js_final_object::{InlineSlots, Listing, Shape};
use crate::js_map::JSMapOrSetIterator;
use crate::webcore::DOMException;
use crate::{
    JSArray, JSArrayBuffer, JSArrayBufferView, JSCompiledObject, JSFinalObject, JSObject, JSString,
    JSValue, MarkedList, MarkedValues,
};

const MAX_DEPTH: u32 = 1000;
/// Half of what a message can hold.
const MAX_BUFFER_BYTES: u64 = 1 << 30;
/// Of long ones. A message has only one copy of those that are the same.
const MAX_SUBSTRING_BYTES: usize = 1 << 24;

#[derive(Default)]
pub(super) struct Scratch {
    identities: Identities,
    structures: Addresses,
    substrings: Addresses,
}

impl Scratch {
    #[inline]
    fn finish(&mut self, object_count: usize) {
        if object_count + self.substrings.len() > super::MAX_KEPT_ITEMS {
            return *self = Self::default();
        }
        self.identities.clear();
        self.structures.clear();
        self.substrings.clear();
    }
}

/// Nothing that JavaScript can see has happened.
const GAVE_UP: Failure = Failure::Suspended;

type Copied<'a, T = JSValue> = Result<JsLocal<'a, T>>;

struct Copier<'s, 'h, 'a> {
    heap: &'h JsHeap<'a>,
    stack: StackCheck,
    depth: u32,
    buffer_bytes: u64,
    substring_bytes: usize,
    /// Of sources whose copies have the same.
    recent_shapes: [Option<Shape<'a>>; 4],
    /// Of compiled objects, and the shapes of their copies.
    recent_key_lists: [Option<(u64, Shape<'a>)>; 4],
    sources: MarkedList<'s, JsLocal<'a, JSObject>>,
    /// As `sources`. For a buffer, it can be the typed array that has not been asked for its buffer yet.
    copies: MarkedList<'s, JsLocal<'a, FreshIfFillable<'h>>>,
    /// As `scratch.structures`, which are of sources whose copies cannot have the same.
    shapes: MarkedList<'s, Shape<'a>>,
    /// For each of `scratch.substrings`, it and its copy.
    strings: MarkedList<'s, JsLocal<'a, JSString>>,
    entries: MarkedValues<'s, 'a>,
    scratch: &'s mut Scratch,
}

struct Rooted<'s, 'h, 'a> {
    sources: MarkedList<'s, JsLocal<'a, JSObject>>,
    copies: MarkedList<'s, JsLocal<'a, FreshIfFillable<'h>>>,
    shapes: MarkedList<'s, Shape<'a>>,
    strings: MarkedList<'s, JsLocal<'a, JSString>>,
    entries: MarkedValues<'s, 'a>,
}

impl<'h, 'a> Rooted<'_, 'h, 'a> {
    #[inline]
    fn scope<R>(f: impl FnOnce(Rooted<'_, 'h, 'a>) -> R) -> R {
        MarkedList::scope(|sources| {
            MarkedList::scope(|copies| {
                MarkedList::scope(|shapes| {
                    MarkedList::scope(|strings| {
                        MarkedValues::scope(|entries| {
                            f(Rooted {
                                sources,
                                copies,
                                shapes,
                                strings,
                                entries,
                            })
                        })
                    })
                })
            })
        })
    }
}

/// What x64 makes of `0 / 0`. The engine lets in no NaN from elsewhere.
#[inline]
fn is_negative_nan(value: JsLocal<'_>) -> bool {
    value.to_js().encoded() as u64 >> 48 == 0xFFFA
}

/// Whether a copy of what holds it has the same.
#[inline]
fn can_stay(value: Kind<'_>) -> bool {
    match value {
        Kind::Immediate(value) => !is_negative_nan(value),
        Kind::Empty | Kind::BigInt(_) => true,
        Kind::String(string) => string.owns_its_characters(),
        _ => false,
    }
}

/// `None` unless all its members can stay.
#[inline]
fn try_copy_flat<'a>(heap: &JsHeap<'a>, value: Kind<'a>) -> Option<JsLocal<'a>> {
    match value {
        Kind::FinalObject(source) => {
            let slots = InlineSlots::of(source);
            if !slots.are_all() || !slots.range().all(|it| can_stay(Kind::of(slots.get(it)))) {
                return None;
            }
            let shape = source.shape_for_copy(heap)?;
            Some(source.try_copy(heap, shape)?.as_value())
        }
        Kind::Array(source)
            if source.holds_numbers()
                && !source.upcast::<Collection>().may_have_enumerable_names() =>
        {
            Some(source.try_copy(heap)?.as_value())
        }
        _ => None,
    }
}

/// `None` if it takes a `Message`.
#[inline]
pub(crate) fn try_copy<'a>(heap: &JsHeap<'a>, value: JsLocal<'a>) -> Result<Option<JsLocal<'a>>> {
    let kind = Kind::of(value);
    if can_stay(kind) {
        return Ok(Some(value));
    }
    heap.check_before_allocating()?;
    match try_copy_flat(heap, kind) {
        None => try_copy_graph(heap, value),
        copy => Ok(copy),
    }
}

#[inline(never)]
fn try_copy_graph<'a>(heap: &JsHeap<'a>, value: JsLocal<'a>) -> Result<Option<JsLocal<'a>>> {
    let kept = &super::Scratch::get().copier;
    let mut scratch = kept.take()?;
    let result = Rooted::scope(|rooted| {
        let result = Copier {
            heap,
            stack: StackCheck::init(),
            depth: 0,
            buffer_bytes: 0,
            substring_bytes: 0,
            recent_shapes: [None; 4],
            recent_key_lists: [None; 4],
            sources: rooted.sources,
            copies: rooted.copies,
            shapes: rooted.shapes,
            strings: rooted.strings,
            entries: rooted.entries,
            scratch: &mut scratch,
        }
        .copy_value(value);
        scratch.finish(rooted.sources.len());
        result
    });
    kept.put(scratch);
    match result {
        Err(GAVE_UP) => Ok(None),
        result => result.map(Some),
    }
}

impl<'h, 'a> Copier<'_, 'h, 'a> {
    /// `None` if `value` can stay.
    #[inline]
    fn copy(&mut self, value: DirectValue<'a>) -> Result<Option<JsLocal<'a>>> {
        Ok(Some(match Kind::if_common(value) {
            Some(value) if can_stay(value) => return Ok(None),
            Some(Kind::FinalObject(object)) => self.final_object(object)?,
            Some(Kind::Array(array)) => self.array(array)?,
            _ => self.uncommon(value)?,
        }))
    }

    #[inline]
    fn copy_value(&mut self, value: JsLocal<'a>) -> Copied<'a> {
        Ok(self.copy(value.into())?.unwrap_or(value))
    }

    /// If there is none, the next in `copies` has to be it.
    #[inline]
    fn existing_copy(&mut self, source: JsLocal<'a, JSObject>) -> Option<JsLocal<'a>> {
        let index = self.scratch.identities.find_or_push(self.sources, source)?;
        self.copies.get(index as usize).map(JsLocal::as_value)
    }

    #[inline]
    fn remember<T>(&mut self, copy: JsLocal<'a, Fresh<'h, T>>) {
        self.copies.push(copy.upcast());
    }

    fn remember_complete<T>(&mut self, copy: JsLocal<'a, T>) -> JsLocal<'a> {
        self.copies.push(JsLocal::not_fillable(copy));
        copy.as_value()
    }

    #[inline]
    fn descend(&mut self) -> Result<()> {
        self.depth += 1;
        if self.depth > MAX_DEPTH || !self.stack.is_safe_to_recurse() {
            return Err(GAVE_UP);
        }
        Ok(self.heap.check_before_allocating()?)
    }

    #[inline]
    fn check_cloneable(&self, object: JsLocal<'a, JSObject>) -> Result<()> {
        if object.is_marked_as_uncloneable(self.heap) {
            return Err(GAVE_UP);
        }
        Ok(())
    }

    #[inline(never)]
    fn final_object(&mut self, source: JsLocal<'a, JSFinalObject>) -> Copied<'a> {
        if let Some(copy) = self.existing_copy(source.upcast()) {
            return Ok(copy);
        }
        let id = source.structure_id() as usize;
        let recent = self.recent_shapes[(id >> 7) % 4];
        let copy = recent.and_then(|it| source.try_copy(self.heap, it));
        let copy = match copy {
            Some(copy) => copy,
            None => self.copy_without_recent_shape(source, id)?,
        };
        self.members(copy)
    }

    #[inline(never)]
    fn copy_without_recent_shape(
        &mut self,
        source: JsLocal<'a, JSFinalObject>,
        id: usize,
    ) -> Copied<'a, Fresh<'h, JSFinalObject>> {
        if let Some(shape) = source.shape_for_copy(self.heap) {
            self.recent_shapes[(id >> 7) % 4] = Some(shape);
            return (source.try_copy(self.heap, shape)).ok_or(GAVE_UP);
        }
        let known = self.scratch.structures.find(id);
        if let Some(shape) = known.and_then(|index| self.shapes.get(index as usize))
            && let Some(copy) = source.try_copy_slots(self.heap, shape)
        {
            return Ok(copy);
        }
        self.check_cloneable(source.upcast())?;
        let copy = source
            .upcast::<JSObject>()
            .try_copy_enumerable_properties(self.heap);
        let copy = copy.ok_or(GAVE_UP)?;
        if known.is_none()
            && source.listing() == Listing::OfStructure
            && let Some(shape) = copy.shape()
        {
            self.scratch.structures.find_or_push(id);
            self.shapes.push(shape);
        }
        Ok(copy)
    }

    #[inline]
    fn compiled_object(
        &mut self,
        source: JsLocal<'a, JSCompiledObject>,
    ) -> Copied<'a, Fresh<'h, JSFinalObject>> {
        let key_list_id = source.key_list_id();
        let place = (key_list_id.unwrap_or(0).wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 62) as usize;
        if let (Some(key_list_id), Some((recent, shape))) =
            (key_list_id, self.recent_key_lists[place])
            && recent == key_list_id
            && let Some(copy) = source.try_copy(self.heap, key_list_id, shape)
        {
            return Ok(copy);
        }
        self.check_cloneable(source.upcast())?;
        let copy = source
            .upcast::<JSObject>()
            .try_copy_enumerable_properties(self.heap);
        let copy = copy.ok_or(GAVE_UP)?;
        if let (Some(key_list_id), Some(shape)) = (key_list_id, copy.shape()) {
            self.recent_key_lists[place] = Some((key_list_id, shape));
        }
        Ok(copy)
    }

    #[inline]
    fn members(&mut self, copy: JsLocal<'a, Fresh<'h, JSFinalObject>>) -> Copied<'a> {
        self.remember(copy);
        self.descend()?;
        let (from, to) = (InlineSlots::of(copy.as_seen()), InlineSlots::of_fresh(copy));
        for slot in from.range() {
            if let Some(value) = self.copy(from.get(slot))? {
                to.set(self.heap, slot as u32, value);
            }
        }
        let out_of_line = copy.as_seen().out_of_line_slots();
        if !out_of_line.is_empty() {
            self.slots(copy, out_of_line)?;
        }
        self.depth -= 1;
        Ok(copy.as_value())
    }

    #[inline(never)]
    fn slots(
        &mut self,
        copy: JsLocal<'a, Fresh<'h, JSFinalObject>>,
        slots: Range<i32>,
    ) -> Result<()> {
        for slot in slots {
            if let Some(value) = self.copy(copy.as_seen().slot(slot))? {
                copy.set_slot(self.heap, slot, value);
            }
        }
        Ok(())
    }

    #[inline(never)]
    fn array(&mut self, source: JsLocal<'a, JSArray>) -> Copied<'a> {
        if let Some(copy) = self.existing_copy(source.upcast()) {
            return Ok(copy);
        }
        if source.upcast::<Collection>().may_have_enumerable_names() {
            return Err(GAVE_UP);
        }
        let copy = source.try_copy(self.heap);
        let copy = copy.ok_or(GAVE_UP)?;
        self.remember(copy);
        self.descend()?;
        if copy.as_seen().can_hold_cells() {
            for index in 0..copy.as_seen().length() {
                poll(self.heap, index)?;
                if let Some(value) = self.copy(
                    copy.as_seen()
                        .upcast::<OrdinaryElements>()
                        .direct_element(index),
                )? {
                    copy.put_element(self.heap, index, value)?;
                }
            }
        }
        self.depth -= 1;
        Ok(copy.as_value())
    }

    #[inline(never)]
    fn uncommon(&mut self, value: DirectValue<'a>) -> Copied<'a> {
        let heap = self.heap;
        heap.check_before_allocating()?;
        match Kind::of(value) {
            Kind::Immediate(_) => Ok(JsLocal::number(f64::NAN)),
            Kind::BigInt(it) => Ok(it.as_value()),
            Kind::String(string) => Ok(self.string(string)?.as_value()),
            Kind::Buffer(buffer) => Ok(self.buffer(buffer)?.as_value()),
            Kind::View(view) => self.view(view),
            Kind::CompiledObject(source) => {
                if let Some(copy) = self.existing_copy(source.upcast()) {
                    return Ok(copy);
                }
                let copy = self.compiled_object(source)?;
                self.members(copy)
            }
            Kind::Map(source) => {
                if let Some(copy) = self.existing_copy(source.upcast()) {
                    return Ok(copy);
                }
                if source.upcast::<Collection>().may_have_enumerable_names() {
                    return Err(GAVE_UP);
                }
                if let Some(copy) = source.try_copy(heap) {
                    self.remember(copy);
                    return Ok(copy.as_value());
                }
                let copy = heap.create_map();
                self.remember(copy);
                let start = self.entries(source.entries(heap))?;
                copy.add_all(heap, self.entries, start)?;
                Ok(copy.as_value())
            }
            Kind::Set(source) => {
                if let Some(copy) = self.existing_copy(source.upcast()) {
                    return Ok(copy);
                }
                if source.upcast::<Collection>().may_have_enumerable_names() {
                    return Err(GAVE_UP);
                }
                if let Some(copy) = source.try_copy(heap) {
                    self.remember(copy);
                    return Ok(copy.as_value());
                }
                let copy = heap.create_set();
                self.remember(copy);
                let start = self.entries(source.keys(heap))?;
                copy.add_all(heap, self.entries, start)?;
                Ok(copy.as_value())
            }
            Kind::RegExp(source) => {
                if let Some(copy) = self.existing_copy(source.upcast()) {
                    return Ok(copy);
                }
                self.check_cloneable(source.upcast())?;
                Ok(self.remember_complete(source.copy(heap)))
            }
            Kind::OtherObject(source) => {
                if let Some(copy) = self.existing_copy(source) {
                    return Ok(copy);
                }
                self.check_cloneable(source)?;
                let copy = match Class::of(source) {
                    Class::Date(time) => heap.create_date(time),
                    Class::DomException(exception) => {
                        let message = DOMException::message(exception, heap);
                        let name = DOMException::name(exception, heap);
                        (DOMException::create(heap, message, name).as_value()).as_value()
                    }
                    Class::Boxed(value) => self.copy_value(value)?.to_object(heap)?.as_value(),
                    _ => return Err(GAVE_UP),
                };
                Ok(self.remember_complete(copy))
            }
            _ => Err(GAVE_UP),
        }
    }

    /// Where their copies start in `entries`.
    fn entries(&mut self, source: JsLocal<'a, JSMapOrSetIterator>) -> Result<usize> {
        let start = self.entries.len();
        self.descend()?;
        for entry in source.upcoming(self.heap) {
            self.entry(entry)?;
        }
        while let Some(entry) = source.next(self.heap) {
            self.entry(entry)?;
        }
        self.depth -= 1;
        Ok(start)
    }

    #[inline]
    fn entry(&mut self, (key, value): (JsLocal<'a>, Option<JsLocal<'a>>)) -> Result<()> {
        poll(self.heap, self.entries.len() as u32 | 1)?;
        self.entries.try_push(self.copy_value(key)?)?;
        if let Some(value) = value {
            self.entries.try_push(self.copy_value(value)?)?;
        }
        Ok(())
    }

    /// A part of another string would keep all of that alive.
    fn string(&mut self, source: JsLocal<'a, JSString>) -> Copied<'a, JSString> {
        let characters = source.resolve(self.heap)?;
        if source.owns_its_characters() {
            return Ok(source);
        }
        if let Some(index) = self.scratch.substrings.find_or_push(source.address()) {
            return self.strings.get(index as usize * 2 + 1).ok_or(GAVE_UP);
        }
        if self.substring_bytes > MAX_SUBSTRING_BYTES {
            return Err(GAVE_UP);
        }
        if characters.byte_length() >= LONG_STRING {
            self.substring_bytes += characters.byte_length();
        }
        self.strings.push(source);
        let copy = self.heap.copy_text(Text::of(&characters).into())?;
        self.strings.push(copy);
        Ok(copy)
    }

    fn count_bytes(&mut self, byte_length: u64) -> Result<()> {
        self.buffer_bytes += byte_length;
        if self.buffer_bytes > MAX_BUFFER_BYTES {
            return Err(GAVE_UP);
        }
        Ok(())
    }

    fn length_of_plain_buffer(source: JsLocal<'a, JSArrayBuffer>) -> Result<u64> {
        if source.is_detached() || source.is_shared() || source.max_byte_length().is_some() {
            return Err(GAVE_UP);
        }
        Ok(source.byte_length())
    }

    fn buffer(&mut self, source: JsLocal<'a, JSArrayBuffer>) -> Copied<'a, JSArrayBuffer> {
        if let Some(index) = (self.scratch.identities).find_or_push(self.sources, source.upcast()) {
            let copy = self.copies.get(index as usize).ok_or(GAVE_UP)?;
            let buffer = copy.buffer_if_view(self.heap)?;
            return buffer.or_else(|| copy.downcast()).ok_or(GAVE_UP);
        }
        self.count_bytes(Self::length_of_plain_buffer(source)?)?;
        let copy = source.try_copy(self.heap);
        let copy = copy.ok_or(GAVE_UP)?;
        self.remember_complete(copy);
        Ok(copy)
    }

    fn view(&mut self, source: JsLocal<'a, JSArrayBufferView>) -> Copied<'a> {
        if let Some(index) = self.scratch.identities.find(self.sources, source.address()) {
            let copy = self.copies.get(index as usize);
            return copy.map(JsLocal::as_value).ok_or(GAVE_UP);
        }
        let (kind, byte_length) = (source.view_type(), source.raw_byte_length());
        let copy = if let Some(buffer) = source.existing_buffer(self.heap)? {
            let covers_it = Self::length_of_plain_buffer(buffer)? == byte_length;
            let known = self.scratch.identities.find(self.sources, buffer.address());
            if covers_it && !kind.is_data_view() && known.is_none() {
                self.count_bytes(byte_length)?;
                let copy = source.copy_typed_array(self.heap)?;
                self.existing_copy(buffer.upcast());
                self.remember(copy);
                copy.upcast()
            } else {
                let buffer = self.buffer(buffer)?;
                let (offset, length) =
                    (source.raw_byte_offset(), byte_length / kind.element_size());
                JsLocal::not_fillable(self.heap.create_view(kind, buffer, offset, Some(length))?)
            }
        } else {
            self.count_bytes(byte_length)?;
            source.copy_typed_array(self.heap)?.upcast()
        };
        self.existing_copy(source.upcast());
        self.copies.push(copy);
        Ok(copy.as_value())
    }
}
