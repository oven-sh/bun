//! `structuredClone(value)` without the bytes in between, for what takes no JavaScript to read.
#![forbid(unsafe_code)]

use core::ops::Range;

use bun_core::StackCheck;
use bun_jsc::bindgen::clone::{
    self as engine, Buffer, BufferFacts, Class, Entries, FinalObject, Fresh, InlineSlots, Kind,
    Listing, Primitive, Roots, Shape, Slot, Temporary, Text, Values, View, ViewType,
};
use bun_jsc::bindgen::{JsHeap, JsLocal};
use bun_jsc::{JSArray, JSObject, JSString};

use super::table::{Addresses, Identities};
use super::{Failure, LONG_STRING, Result, poll};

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
    const MAX_KEPT_ITEMS: usize = 1 << 16;

    #[inline]
    fn finish(&mut self, object_count: usize) {
        if object_count + self.substrings.len() > Self::MAX_KEPT_ITEMS {
            return *self = Self::default();
        }
        self.identities.clear();
        self.structures.clear();
        self.substrings.clear();
    }
}

/// Nothing that JavaScript can see has happened.
const GAVE_UP: Failure = Failure::Suspended;

type Copied<'a, T = bun_jsc::JSValue> = Result<JsLocal<'a, T>>;

struct Copier<'s, 'h, 'a> {
    heap: &'h JsHeap<'a>,
    stack: StackCheck,
    depth: u32,
    buffer_bytes: u64,
    substring_bytes: usize,
    /// Of sources whose copies have the same.
    recent_shapes: [Option<Shape<'a>>; 4],
    sources: Roots<'s, JsLocal<'a, JSObject>>,
    /// As `sources`. For a buffer, it can be the typed array that has not been asked for its buffer yet.
    copies: Roots<'s, JsLocal<'a>>,
    /// As `scratch.structures`, which are of sources whose copies cannot have the same.
    shapes: Roots<'s, Shape<'a>>,
    /// For each of `scratch.substrings`, it and its copy.
    strings: Roots<'s, JsLocal<'a, JSString>>,
    entries: Values<'s, 'a>,
    scratch: &'s mut Scratch,
}

/// Whether a copy of what holds it has the same.
#[inline]
fn can_stay(value: Kind<'_>) -> bool {
    match value {
        Kind::Immediate(value) => !engine::is_negative_nan(value),
        Kind::Empty | Kind::BigInt(_) => true,
        Kind::String(string) => engine::owns_its_characters(string),
        _ => false,
    }
}

fn nan<'a>() -> JsLocal<'a, Primitive> {
    JsLocal::number(f64::NAN)
}

/// `None` unless all its members can stay.
#[inline]
fn try_copy_flat<'a>(heap: &JsHeap<'a>, value: Kind<'a>) -> Option<JsLocal<'a>> {
    match value {
        Kind::FinalObject(source) => {
            let slots = InlineSlots::of(source);
            if !slots.are_all()
                || !slots
                    .range()
                    .all(|it| can_stay(engine::kind(slots.get(it))))
            {
                return None;
            }
            let shape = engine::shape_for_copy(heap, source).get()?;
            Some(
                engine::try_copy_object(heap, source, shape)
                    .get()?
                    .as_value(),
            )
        }
        Kind::Array(source)
            if engine::holds_numbers(source) && !engine::may_have_names(source.into()) =>
        {
            Some(engine::try_copy_array(heap, source).get()?.as_value())
        }
        _ => None,
    }
}

/// `None` if it takes a `Message`.
#[inline]
pub(super) fn try_copy<'a>(heap: &JsHeap<'a>, value: JsLocal<'a>) -> Result<Option<JsLocal<'a>>> {
    let kind = engine::kind(value);
    if can_stay(kind) {
        return Ok(Some(value));
    }
    engine::check_before_allocating(heap)?;
    match try_copy_flat(heap, kind) {
        None => try_copy_graph(heap, value),
        copy => Ok(copy),
    }
}

#[inline(never)]
fn try_copy_graph<'a>(heap: &JsHeap<'a>, value: JsLocal<'a>) -> Result<Option<JsLocal<'a>>> {
    let result = super::workspace(heap).enter(heap, |heap, scratch, rooted, _| {
        let (sources, copies, shapes, strings, entries, _): Temporary<'_, _, _, _, _, _> = rooted;
        let scratch = &mut scratch.copier;
        let result = Copier {
            heap,
            stack: StackCheck::init(),
            depth: 0,
            buffer_bytes: 0,
            substring_bytes: 0,
            recent_shapes: [None; 4],
            sources,
            copies,
            shapes,
            strings,
            entries: Values::new(entries),
            scratch,
        }
        .copy_value(value);
        scratch.finish(sources.len());
        result
    });
    match result {
        Err(GAVE_UP) => Ok(None),
        result => result.map(Some),
    }
}

impl<'h, 'a> Copier<'_, 'h, 'a> {
    /// `None` if `value` can stay.
    #[inline]
    fn copy(&mut self, value: Slot<'a>) -> Result<Option<JsLocal<'a>>> {
        Ok(Some(match engine::common_kind(value) {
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
        self.copies.get(index as usize)
    }

    #[inline]
    fn remember<T>(&mut self, copy: JsLocal<'a, T>) -> JsLocal<'a> {
        self.copies.push(copy.as_value());
        copy.as_value()
    }

    #[inline]
    fn descend(&mut self) -> Result<()> {
        self.depth += 1;
        if self.depth > MAX_DEPTH || !self.stack.is_safe_to_recurse() {
            return Err(GAVE_UP);
        }
        Ok(engine::check_before_allocating(self.heap)?)
    }

    #[inline]
    fn check_cloneable(&self, object: JsLocal<'a, JSObject>) -> Result<()> {
        if engine::is_marked_as_uncloneable(self.heap, object) {
            return Err(GAVE_UP);
        }
        Ok(())
    }

    #[inline(never)]
    fn final_object(&mut self, source: JsLocal<'a, FinalObject>) -> Copied<'a> {
        if let Some(copy) = self.existing_copy(source.into()) {
            return Ok(copy);
        }
        let id = engine::structure_id(source) as usize;
        let recent = self.recent_shapes[(id >> 7) % 4];
        let copy = recent.and_then(|it| engine::try_copy_object(self.heap, source, it).get());
        let copy = match copy {
            Some(copy) => copy,
            None => self.copy_without_recent_shape(source, id)?,
        };
        self.members(copy)
    }

    #[inline(never)]
    fn copy_without_recent_shape(
        &mut self,
        source: JsLocal<'a, FinalObject>,
        id: usize,
    ) -> Copied<'a, Fresh<'h, FinalObject>> {
        if let Some(shape) = engine::shape_for_copy(self.heap, source).get() {
            self.recent_shapes[(id >> 7) % 4] = Some(shape);
            return (engine::try_copy_object(self.heap, source, shape).get()).ok_or(GAVE_UP);
        }
        let known = self.scratch.structures.find(id);
        if let Some(shape) = known.and_then(|index| self.shapes.get(index as usize))
            && let Some(copy) = engine::try_copy_slots(self.heap, source, shape).get()
        {
            return Ok(copy);
        }
        self.check_cloneable(source.into())?;
        let copy = engine::try_copy_properties(self.heap, source.into()).get();
        let copy = copy.ok_or(GAVE_UP)?;
        if known.is_none()
            && engine::listing(source) == Listing::OfStructure
            && let Some(shape) = engine::shape_of(copy).get()
        {
            self.scratch.structures.find_or_push(id);
            self.shapes.push(shape);
        }
        Ok(copy)
    }

    #[inline]
    fn members(&mut self, copy: JsLocal<'a, Fresh<'h, FinalObject>>) -> Copied<'a> {
        self.remember(copy);
        self.descend()?;
        let (from, to) = (InlineSlots::of(copy.as_seen()), InlineSlots::of_fresh(copy));
        for slot in from.range() {
            if let Some(value) = self.copy(from.get(slot))? {
                to.set(self.heap, slot as u32, value);
            }
        }
        let out_of_line = engine::out_of_line_slots(copy);
        if !out_of_line.is_empty() {
            self.slots(copy, out_of_line)?;
        }
        self.depth -= 1;
        Ok(copy.as_value())
    }

    #[inline(never)]
    fn slots(
        &mut self,
        copy: JsLocal<'a, Fresh<'h, FinalObject>>,
        slots: Range<i32>,
    ) -> Result<()> {
        for slot in slots {
            if let Some(value) = self.copy(engine::slot(copy.as_seen(), slot))? {
                engine::set_slot(self.heap, copy, slot, value);
            }
        }
        Ok(())
    }

    #[inline(never)]
    fn array(&mut self, source: JsLocal<'a, JSArray>) -> Copied<'a> {
        if let Some(copy) = self.existing_copy(source.into()) {
            return Ok(copy);
        }
        if engine::may_have_names(source.into()) {
            return Err(GAVE_UP);
        }
        let copy = engine::try_copy_array(self.heap, source).get();
        let copy = copy.ok_or(GAVE_UP)?;
        self.remember(copy);
        self.descend()?;
        if engine::can_hold_cells(copy) {
            for index in 0..engine::array_length(copy.as_seen()) {
                poll(self.heap, index)?;
                if let Some(value) = self.copy(engine::element(copy.as_seen().into(), index))? {
                    engine::put_element(self.heap, copy, index, value)?;
                }
            }
        }
        self.depth -= 1;
        Ok(copy.as_value())
    }

    #[inline(never)]
    fn uncommon(&mut self, value: Slot<'a>) -> Copied<'a> {
        let heap = self.heap;
        engine::check_termination(heap)?;
        match engine::kind(value) {
            Kind::Immediate(_) => Ok(nan().as_value()),
            Kind::BigInt(it) => Ok(it.as_value()),
            Kind::String(string) => Ok(self.string(string)?.as_value()),
            Kind::Buffer(buffer) => Ok(self.buffer(buffer)?.as_value()),
            Kind::View(view) => self.view(view),
            Kind::CompiledObject(source) => {
                if let Some(copy) = self.existing_copy(source) {
                    return Ok(copy);
                }
                self.check_cloneable(source)?;
                let copy = engine::try_copy_properties(heap, source).get();
                self.members(copy.ok_or(GAVE_UP)?)
            }
            Kind::Map(source) => {
                if let Some(copy) = self.existing_copy(source.into()) {
                    return Ok(copy);
                }
                if engine::may_have_names(source.into()) {
                    return Err(GAVE_UP);
                }
                let copy = engine::create_map(heap);
                self.remember(copy);
                let start = self.entries(engine::map_entries(heap, source))?;
                engine::add_to_map(heap, copy, self.entries, start)?;
                Ok(copy.as_value())
            }
            Kind::Set(source) => {
                if let Some(copy) = self.existing_copy(source.into()) {
                    return Ok(copy);
                }
                if engine::may_have_names(source.into()) {
                    return Err(GAVE_UP);
                }
                let copy = engine::create_set(heap);
                self.remember(copy);
                let start = self.entries(engine::set_entries(heap, source))?;
                engine::add_to_set(heap, copy, self.entries, start)?;
                Ok(copy.as_value())
            }
            Kind::RegExp(source) => {
                if let Some(copy) = self.existing_copy(source.into()) {
                    return Ok(copy);
                }
                self.check_cloneable(source.into())?;
                Ok(self.remember(engine::copy_reg_exp(heap, source)))
            }
            Kind::OtherObject(source) => {
                if let Some(copy) = self.existing_copy(source) {
                    return Ok(copy);
                }
                self.check_cloneable(source)?;
                let copy = match engine::class(source) {
                    Class::Date(date) => engine::create_date(heap, engine::date_value(date)),
                    Class::DomException(exception) => engine::copy_dom_exception(heap, exception)?,
                    Class::Boxed(boxed) => {
                        let value = engine::unbox(boxed);
                        let value = match engine::kind(value.as_value()) {
                            Kind::String(it) => self.string(it)?.into(),
                            Kind::Immediate(it) if engine::is_negative_nan(it) => nan(),
                            _ => value,
                        };
                        engine::create_box(heap, value)?
                    }
                    _ => return Err(GAVE_UP),
                };
                Ok(self.remember(copy))
            }
            _ => Err(GAVE_UP),
        }
    }

    /// Where their copies start in `entries`.
    fn entries(&mut self, source: JsLocal<'a, Entries>) -> Result<usize> {
        let start = self.entries.len();
        self.descend()?;
        for entry in engine::upcoming_entries(self.heap, source) {
            self.entry(entry)?;
        }
        while let Some(entry) = engine::next_entry(self.heap, source) {
            self.entry(entry)?;
        }
        self.depth -= 1;
        Ok(start)
    }

    #[inline]
    fn entry(&mut self, (key, value): (JsLocal<'a>, Option<JsLocal<'a>>)) -> Result<()> {
        poll(self.heap, self.entries.len() as u32 | 1)?;
        self.entries.push(self.copy_value(key)?);
        if let Some(value) = value {
            self.entries.push(self.copy_value(value)?);
        }
        Ok(())
    }

    /// A part of another string would keep all of that alive.
    fn string(&mut self, source: JsLocal<'a, JSString>) -> Copied<'a, JSString> {
        let characters = engine::characters(self.heap, source)?;
        if engine::owns_its_characters(source) {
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
        let text = Text::new(characters.byte_slice(), characters.is_8bit());
        let copy = engine::create_string(self.heap, text)?;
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

    fn plain_buffer(source: JsLocal<'a, Buffer>) -> Result<BufferFacts> {
        let facts = engine::buffer_facts(source);
        if facts.is_detached || facts.is_shared || facts.is_resizable {
            return Err(GAVE_UP);
        }
        Ok(facts)
    }

    fn buffer(&mut self, source: JsLocal<'a, Buffer>) -> Copied<'a, Buffer> {
        if let Some(index) = (self.scratch.identities).find_or_push(self.sources, source.into()) {
            return match self.copies.get(index as usize).map(engine::kind) {
                Some(Kind::Buffer(copy)) => Ok(copy),
                Some(Kind::View(view)) => Ok(engine::buffer_of(self.heap, view)?),
                _ => Err(GAVE_UP),
            };
        }
        self.count_bytes(Self::plain_buffer(source)?.byte_length)?;
        let copy = engine::try_copy_buffer(self.heap, source).get();
        let copy = copy.ok_or(GAVE_UP)?;
        self.remember(copy);
        Ok(copy)
    }

    fn view(&mut self, source: JsLocal<'a, View>) -> Copied<'a> {
        if let Some(index) = self.scratch.identities.find(self.sources, source.address()) {
            return self.copies.get(index as usize).ok_or(GAVE_UP);
        }
        let facts = engine::view_facts(source);
        let kind = ViewType::of(source);
        let copy = if facts.has_buffer {
            let buffer = engine::buffer_of(self.heap, source)?;
            let covers_it = Self::plain_buffer(buffer)?.byte_length == facts.byte_length;
            let known = self.scratch.identities.find(self.sources, buffer.address());
            if covers_it && !kind.is_data_view() && known.is_none() {
                self.count_bytes(facts.byte_length)?;
                let copy = engine::copy_typed_array(self.heap, source)?;
                self.existing_copy(buffer.into());
                self.remember(copy)
            } else {
                let buffer = self.buffer(buffer)?;
                let length = facts.byte_length / kind.element_size();
                engine::create_view(self.heap, kind, buffer, facts.byte_offset, Some(length))?
            }
        } else {
            self.count_bytes(facts.byte_length)?;
            engine::copy_typed_array(self.heap, source)?.as_value()
        };
        self.existing_copy(source.into());
        Ok(self.remember(copy))
    }
}
