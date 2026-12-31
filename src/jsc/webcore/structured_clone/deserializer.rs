use core::cell::Cell;

use bun_core::{RacyBytes, WTFStringImplStruct};

use super::format::{
    self, Aligned, MAX_DEPTH, NON_INDEX_PROPERTIES, Reader, STRING_POOL, StringHeader, TERMINATOR,
    Text, tag,
};
use super::message::{Attached, Attachment, Ports};
use super::table::Hash;
use super::transferable::Received;
use super::value::Kind;
use super::{Failure, LONG_STRING, MAX_NESTED_CALLS, Purpose, Result, crypto_key, poll};
use crate::bindgen::{Fillable, Fresh, FreshIfFillable, JsHeap, JsLocal};
use crate::crypto_key::KeyType;
use crate::error_instance::ErrorParts;
use crate::js_array::ArrayStorage;
use crate::js_array_buffer::ArrayBufferContents;
use crate::js_final_object::{DictionaryNames, InlineSlots, Shape};
use crate::js_object::Identifier;
use crate::js_string::{RacyText, TextEncoding};
use crate::webcore::{DOMException, QuotaExceededError};
use crate::webcore_types::serializable;
use crate::{
    JSArray, JSArrayBuffer, JSBigInt, JSFinalObject, JSMap, JSSet, JSString, JSValue, JsResult,
    MarkedList, MarkedValues,
};

/// What follows `CRYPTO_KEY` or `KEY_OBJECT`.
fn read_key<'a>(heap: &JsHeap<'a>, tag: u8, input: &mut Reader<'_>) -> Result<JsLocal<'a>> {
    if tag == tag::CRYPTO_KEY {
        return crypto_key::read(heap, input.counted()?);
    }
    let (kind, length) = match input.u8()? {
        0 => (KeyType::Public, input.u64()?),
        1 => (KeyType::Private, input.u64()?),
        2 => (KeyType::Secret, input.u32()?.into()),
        _ => return Err(Failure::Invalid),
    };
    let key = heap.try_import_key_object(kind, input.take(length)?)?;
    key.map(JsLocal::as_value).ok_or(Failure::Invalid)
}

/// What comes with the bytes of a `Message`.
pub(super) struct Envelope<'m, 'a> {
    pub(super) attached: Attached<'m>,
    pub(super) ports: Ports<'m, 'a>,
    pub(super) receiver: Receiver<'m, 'a>,
}

#[derive(Clone, Copy)]
pub(super) enum Receiver<'m, 'a> {
    Ordinary,
    /// It has only what the language has.
    VmContext,
    WithTransferables(&'m Received<'m, 'a>),
}

#[derive(Default)]
pub(super) struct Scratch {
    strings: Vec<Pooled>,
    copied_names: CopiedNames,
    /// As `strings`, for the names that have been put one by one.
    identifiers: Vec<Option<Identifier>>,
    frames: Vec<Frame>,
    /// A stack of indices in `strings`.
    names: Vec<u32>,
    name_lists: NameLists,
    new_shapes: Vec<NewShape>,
    /// Of the typed arrays without an `ArrayBuffer`, the index that it would have in `objects`.
    absent_buffers: Vec<u32>,
    /// Of the sparse arrays, with their indices in `objects`. The engine sizes a first vector by the length.
    late_lengths: Vec<(u32, u32)>,
}

impl Scratch {
    const MAX_KEPT_INPUT: usize = 16 * super::MAX_KEPT_ITEMS;

    #[inline]
    fn finish(&mut self, input_length: usize) {
        if input_length > Self::MAX_KEPT_INPUT {
            self.free();
        }
        self.strings.clear();
        self.copied_names.length = 0;
        self.identifiers.clear();
        self.frames.clear();
        self.names.clear();
        self.name_lists.clear();
        self.new_shapes.clear();
        self.absent_buffers.clear();
        self.late_lengths.clear();
    }

    #[cold]
    fn free(&mut self) {
        self.strings = Vec::new();
        self.copied_names = CopiedNames::default();
        self.identifiers = Vec::new();
        self.frames = Vec::new();
        self.names = Vec::new();
        self.name_lists = NameLists::default();
        self.new_shapes = Vec::new();
        self.absent_buffers = Vec::new();
        self.late_lengths = Vec::new();
    }
}

/// How many elements the vectors of arrays can have together, whatever the input has for them.
const FREE_ELEMENTS: usize = 1 << 22;
/// How many `values` can wait for their containers to end.
const MAX_PENDING_VALUES: usize = 1 << 20;
/// In bytes. A longer name is not read again for each object that has it.
const MAX_SHORT_NAME: usize = 128;
const NO_SHAPE: u32 = u32::MAX;

#[derive(Clone, Copy)]
struct Pooled {
    /// Of the characters in `copied_names`.
    start: usize,
    header: u32,
}

impl Pooled {
    const NO_NAME_YET: Self = Self {
        start: 0,
        header: 0,
    };
}

/// With their headers. A name is read many times.
#[derive(Default)]
struct CopiedNames {
    /// And room.
    bytes: Vec<u8>,
    length: usize,
}

impl CopiedNames {
    /// `first` starts with the header, and has all the characters that fit.
    #[inline]
    fn push(&mut self, first: u128, characters: RacyBytes<'_>) -> Result<Pooled> {
        let (start, header) = (self.length + 4, first as u32);
        let place = self.bytes[self.length..].first_chunk_mut();
        match place.filter(|_| characters.len() <= 12) {
            Some(place) => *place = first.to_le_bytes(),
            None => self.push_any(header, characters)?,
        }
        self.length = start + characters.len();
        Ok(Pooled { start, header })
    }

    #[inline(never)]
    fn push_any(&mut self, header: u32, characters: RacyBytes<'_>) -> Result<()> {
        let start = self.length + 4;
        let needed = start + characters.len() + 16;
        if self.bytes.len() < needed {
            let length = needed + needed.clamp(128, 4096);
            let reserved = self.bytes.try_reserve(length - self.bytes.len());
            reserved.map_err(|_| Failure::OutOfMemory)?;
            self.bytes.resize(length, 0);
        }
        self.bytes[self.length..start].copy_from_slice(&header.to_le_bytes());
        characters.copy_to(&mut self.bytes[start..]);
        Ok(())
    }

    #[inline]
    fn text(&self, Pooled { start, header }: Pooled) -> Text<'_> {
        let bytes = &self.bytes[start..][..format::byte_length(header)];
        Text::new(bytes, format::encoding_in_header(header))
    }
}

#[derive(Clone, Copy)]
struct Frame {
    /// Its index in `objects`.
    object: u32,
    expects: Expects,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Collection {
    Set,
    Map,
}

#[derive(Clone, Copy)]
enum Expects {
    Element(u32),
    DenseElement(u32),
    PendingProperty(Pending),
    /// As `PendingProperty`, but the names so far are only in `name_lists`.
    PredictedProperty(Prediction),
    /// With that name in `strings`.
    Property(u32),
    Slot {
        shape: u32,
        slot: u32,
    },
    /// They are in `values` from `start` on.
    Entry {
        start: u32,
        collection: Collection,
    },
}

/// Where the properties start in `names` and `values`. The object is created once all of them are known.
#[derive(Clone, Copy)]
struct Pending {
    names: u32,
    values: u32,
}

impl Pending {
    /// The object exists.
    const NONE: Self = Self {
        names: u32::MAX,
        values: 0,
    };

    #[inline]
    fn is_none(self) -> bool {
        self.names == Self::NONE.names
    }
}

#[derive(Clone, Copy)]
struct Prediction {
    list: u32,
    values: u32,
}

/// What follows `NEW_SHAPE`.
#[derive(Clone, Copy)]
struct NewShape {
    start_of_names: u32,
    count: u32,
    /// In `shapes`.
    shape: u32,
}

/// The names of the objects so far.
struct NameLists {
    /// `base` plus an index in `lists`. What is below is from an earlier call.
    by_hash: [u64; 128],
    by_first_name: [u64; 64],
    base: u64,
    lists: Vec<NameList>,
    names: Vec<u32>,
}

#[derive(Clone, Copy)]
struct NameList {
    start: u32,
    count: u32,
    /// In `shapes`.
    shape: u32,
    /// What it has replaced in `by_first_name`.
    previous: Option<u32>,
}

impl Default for NameLists {
    fn default() -> Self {
        Self {
            by_hash: [0; 128],
            by_first_name: [0; 64],
            base: 1,
            lists: Vec::new(),
            names: Vec::new(),
        }
    }
}

impl NameLists {
    #[inline]
    fn names_of(&self, list: NameList) -> &[u32] {
        &self.names[list.start as usize..][..list.count as usize]
    }

    #[inline]
    fn slot_for(&self, names: &[u32]) -> usize {
        let sum = |sum: u64, &name| sum.rotate_left(5) ^ u64::from(name + 1);
        Hash::of_number(names.iter().fold(0, sum)).slot_among(self.by_hash.len())
    }

    /// The index in `shapes`.
    #[inline]
    fn find(&self, names: &[u32]) -> Option<u32> {
        if self.lists.is_empty() {
            return None;
        }
        let list = self.by_hash[self.slot_for(names)].checked_sub(self.base)?;
        let list = self.lists[list as usize];
        (self.names_of(list).iter().eq(names)).then_some(list.shape)
    }

    /// A guess.
    #[inline]
    fn starting_with(&self, name: u32) -> Option<u32> {
        let slot = name as usize % self.by_first_name.len();
        Some(self.by_first_name[slot].checked_sub(self.base)? as u32)
    }

    /// One that starts with the same `count` names, and has `next` after them.
    #[inline]
    fn alternative_to(&self, list: u32, count: usize, next: Option<u32>) -> Option<u32> {
        let list = self.lists[list as usize];
        let names = self.names_of(list);
        let previous = |&it: &u32| self.lists[it as usize].previous;
        let mut candidates = core::iter::successors(list.previous, previous).take(4);
        candidates.find(|&it| {
            let other = self.names_of(self.lists[it as usize]);
            other.get(count).copied() == next
                && other.len() >= count
                && other.iter().zip(&names[..count]).all(|(a, b)| a == b)
        })
    }

    #[inline]
    fn push(&mut self, names: &[u32], shape: u32) {
        let (number, first) = (self.base + self.lists.len() as u64, names[0]);
        self.lists.push(NameList {
            start: self.names.len() as u32,
            count: names.len() as u32,
            shape,
            previous: self.starting_with(first),
        });
        self.names.extend_from_slice(names);
        self.by_hash[self.slot_for(names)] = number;
        self.by_first_name[first as usize % self.by_first_name.len()] = number;
    }

    #[inline]
    fn clear(&mut self) {
        self.base += self.lists.len() as u64;
        self.lists.clear();
        self.names.clear();
    }
}

/// In bytes. The engine does not count the native memory of a short string.
#[derive(Default)]
pub(super) struct UnreportedMemory(Cell<usize>);

impl UnreportedMemory {
    const MAX: usize = 1 << 16;

    #[inline]
    fn copy<'a>(&self, heap: &JsHeap<'a>, text: RacyText<'_>) -> Result<JsLocal<'a, JSString>> {
        if text.bytes.len() > LONG_STRING {
            heap.check_before_allocating()?;
        } else if text.bytes.len() > 1 {
            (self.0).update(|it| it + size_of::<WTFStringImplStruct>() + text.bytes.len());
            if self.0.get() > Self::MAX {
                self.report(heap)?;
            }
        }
        Ok(heap.copy_text(text)?)
    }

    #[cold]
    fn report(&self, heap: &JsHeap<'_>) -> Result<()> {
        heap.report_extra_memory(JsLocal::UNDEFINED, self.0.take());
        Ok(heap.check_before_allocating()?)
    }
}

type Strings<'s, 'a> = MarkedList<'s, JsLocal<'a, JSString>>;

struct Deserializer<'s, 'h, 'a, 'i> {
    heap: &'h JsHeap<'a>,
    /// All of it. Empty if it is none.
    message: &'i [u8],
    input: Reader<'i>,
    version: u32,
    /// How many containers are open.
    depth: u32,
    suspend_at_depth: u32,
    /// For an index in `strings`.
    index_width: u32,
    index_mask: u32,
    /// For an index in `objects`, while there are no more than this mask says.
    object_index_width: u32,
    object_index_mask: u32,
    /// Hashes of their names.
    recent_dictionaries: [u32; 4],
    /// Of the pending objects, how many something inside of them has referred to.
    created_early: u32,
    /// Zero while there are such objects.
    max_unchecked_values: usize,
    /// For how many more elements arrays get their memory up front.
    element_budget: usize,
    has_blobs: bool,
    envelope: Option<Envelope<'i, 'a>>,
    /// What a reference refers to. Empty for an object or a buffer that has not been needed yet.
    objects: MarkedList<'s, JsLocal<'a, FreshIfFillable<'h>>>,
    values: MarkedValues<'s, 'a>,
    /// As `scratch.strings`. Empty for what has only been a name.
    pooled: Strings<'s, 'a>,
    shapes: MarkedList<'s, Shape<'a>>,
    /// What `SAME_TEXT` refers to.
    texts: Strings<'s, 'a>,
    /// By attachment.
    transferred: MarkedList<'s, JsLocal<'a, JSArrayBuffer>>,
    memory_of_strings: &'s UnreportedMemory,
    scratch: &'s mut Scratch,
}

#[inline]
pub(super) fn read_bytes<'a>(
    heap: &JsHeap<'a>,
    bytes: RacyBytes<'_>,
    purpose: Purpose,
) -> Result<JsLocal<'a>> {
    let mut input = Reader { rest: bytes };
    let version = input.u32()?;
    if version > format::VERSION {
        return Err(Failure::Invalid);
    }
    let mut ahead = input;
    match ahead.u8()? {
        tag::UNDEFINED..=tag::DOUBLE => input.immediate(),
        tag::STRING if let StringHeader::Inline(header) = ahead.string_header()? => {
            let memory_of_strings = &super::Scratch::get().memory_of_strings;
            Ok(memory_of_strings
                .copy(heap, ahead.text(header)?)?
                .as_value())
        }
        _ => read(heap, &[], input, version, purpose.has_blobs(), None),
    }
}

#[inline]
pub(super) fn read_message<'a>(
    heap: &JsHeap<'a>,
    bytes: &[u8],
    mut envelope: Envelope<'_, 'a>,
) -> Result<JsLocal<'a>> {
    let mut input = Reader { rest: bytes.into() };
    let mut ahead = input;
    if let Receiver::WithTransferables(_) = envelope.receiver {
        return read(heap, bytes, input, format::VERSION, true, Some(envelope));
    }
    match ahead.u8()? {
        tag::UNDEFINED..=tag::DOUBLE => input.immediate(),
        tag @ (tag::LATIN1 | tag::UTF16) => {
            let memory_of_strings = &super::Scratch::get().memory_of_strings;
            Ok(memory_of_strings
                .copy(heap, ahead.short_text(tag)?)?
                .as_value())
        }
        tag::ATTACHED_TEXT => {
            let string = envelope.attached.take_string(ahead.u32()? as usize)?;
            Ok(heap.adopt_shared_string(string).as_value())
        }
        tag::OBJECT if ahead.is_at_terminator() => {
            heap.check_before_allocating()?;
            Ok(heap.create_object_with_room_for(0).as_value())
        }
        tag::INT32_ARRAY..=tag::IMMEDIATE_ARRAY => {
            heap.check_before_allocating()?;
            Ok(read_packed_array(heap, &mut input)?.as_value())
        }
        tag::FLAT_OBJECT if let Some(object) = read_flat_object(heap, bytes) => object,
        _ => read(heap, bytes, input, format::VERSION, true, Some(envelope)),
    }
}

/// `None` unless an object has had its shape.
#[inline(never)]
fn read_flat_object<'a>(heap: &JsHeap<'a>, bytes: &[u8]) -> Option<Result<JsLocal<'a>>> {
    let (&[_, count], mut rest) = bytes.split_first_chunk()?;
    let shape = existing_shape(heap, count.into(), take_names(&mut rest, count.into()))?;
    let mut input = Reader { rest: rest.into() };
    let memory_of_strings = &super::Scratch::get().memory_of_strings;
    let mut read = || {
        heap.check_before_allocating()?;
        let object = shape.create_blank_object(heap);
        let slots = InlineSlots::of_fresh(object);
        for slot in 0..count.into() {
            let mut ahead = input;
            let value = match ahead.u8()? {
                tag @ (tag::LATIN1 | tag::UTF16) => {
                    let text = ahead.short_text(tag)?;
                    input = ahead;
                    memory_of_strings.copy(heap, text)?.as_value()
                }
                _ => input.immediate()?,
            };
            slots.set(heap, slot, value);
        }
        Ok(object.as_value())
    };
    Some(read())
}

fn read<'a, 'i>(
    heap: &JsHeap<'a>,
    message: &'i [u8],
    input: Reader<'i>,
    version: u32,
    has_blobs: bool,
    envelope: Option<Envelope<'i, 'a>>,
) -> Result<JsLocal<'a>> {
    let kept = super::Scratch::get();
    let (mut scratch, length) = (kept.deserializer.take()?, input.rest.len());
    let result = Rooted::scope(|rooted| {
        Deserializer {
            heap,
            message,
            input,
            version,
            depth: 0,
            suspend_at_depth: MAX_NESTED_CALLS,
            index_width: 1,
            index_mask: 0xFF,
            object_index_width: 1,
            object_index_mask: 0xFF,
            recent_dictionaries: [0; 4],
            created_early: 0,
            max_unchecked_values: MAX_PENDING_VALUES,
            // An element takes 5 bytes or more, and the engine has a vector for an array that is an eighth full.
            element_budget: FREE_ELEMENTS + length * 2,
            has_blobs,
            envelope,
            objects: rooted.objects,
            values: rooted.values,
            pooled: rooted.pooled,
            shapes: rooted.shapes,
            texts: rooted.texts,
            transferred: rooted.transferred,
            memory_of_strings: &kept.memory_of_strings,
            scratch: &mut scratch,
        }
        .run()
    });
    scratch.finish(length);
    kept.deserializer.put(scratch);
    result
}

struct Rooted<'s, 'h, 'a> {
    objects: MarkedList<'s, JsLocal<'a, FreshIfFillable<'h>>>,
    values: MarkedValues<'s, 'a>,
    pooled: Strings<'s, 'a>,
    shapes: MarkedList<'s, Shape<'a>>,
    texts: Strings<'s, 'a>,
    transferred: MarkedList<'s, JsLocal<'a, JSArrayBuffer>>,
}

impl<'h, 'a> Rooted<'_, 'h, 'a> {
    #[inline]
    fn scope<R>(f: impl FnOnce(Rooted<'_, 'h, 'a>) -> R) -> R {
        MarkedList::scope(|objects| {
            MarkedValues::scope(|values| {
                MarkedList::scope(|pooled| {
                    MarkedList::scope(|shapes| {
                        MarkedList::scope(|texts| {
                            MarkedList::scope(|transferred| {
                                f(Rooted {
                                    objects,
                                    values,
                                    pooled,
                                    shapes,
                                    texts,
                                    transferred,
                                })
                            })
                        })
                    })
                })
            })
        })
    }
}

type NewObject<'h, 'a> = JsLocal<'a, Fresh<'h, JSFinalObject>>;
type NewArray<'h, 'a> = JsLocal<'a, Fresh<'h, JSArray>>;

/// A terminator in the place of a string has always been skipped.
#[derive(Clone, Copy)]
enum Attempts {
    None,
    /// Only what has members can follow it.
    One,
    /// After the index of an element, or the name of a property.
    Two,
}

impl<'h, 'a, 'i> Deserializer<'_, 'h, 'a, 'i> {
    #[inline]
    fn root(&mut self) -> Result<JsLocal<'a>> {
        match self.value(Attempts::One) {
            Err(Failure::Suspended) => self.resume(),
            result => result,
        }
    }

    #[inline]
    fn receiver(&self) -> Receiver<'i, 'a> {
        (self.envelope.as_ref()).map_or(Receiver::Ordinary, |it| it.receiver)
    }

    #[cold]
    fn transferables_data(&mut self, received: &Received<'_, 'a>) -> Result<()> {
        for _ in 0..received.count() {
            self.suspend_at_depth = MAX_NESTED_CALLS;
            received.data.push(self.root()?);
        }
        Ok(())
    }

    #[inline]
    fn run(&mut self) -> Result<JsLocal<'a>> {
        let result = self.root()?;
        if let Receiver::WithTransferables(received) = self.receiver() {
            self.transferables_data(received)?;
        }
        for &(number, length) in &self.scratch.late_lengths {
            let array = self.made(number).fresh::<JSArray>().unwrap();
            array.lengthen_with_holes(self.heap, length);
        }
        Ok(result)
    }

    #[cold]
    fn resume(&mut self) -> Result<JsLocal<'a>> {
        let (mut result, mut in_order) = (Err(Failure::Suspended), 0);
        while let Ok(_) | Err(Failure::Suspended) = result {
            // The innermost call was the first to return.
            self.scratch.frames[in_order..].reverse();
            let Some(frame) = self.scratch.frames.pop() else {
                break;
            };
            in_order = self.scratch.frames.len();
            self.suspend_at_depth = self.depth + MAX_NESTED_CALLS;
            result = self.members(frame, result.ok());
        }
        result
    }

    /// `child` is what the frame expects. If there is none, the frame is new.
    fn members(&mut self, frame: Frame, child: Option<JsLocal<'a>>) -> Result<JsLocal<'a>> {
        let (number, heap) = (frame.object, self.heap);
        match (frame.expects, child) {
            (Expects::PendingProperty(it), _) => self.properties_after(child, number, it),
            (Expects::PredictedProperty(it), Some(child)) if !self.is_made(number) => {
                self.values.push(child);
                self.predicted_properties(Some(number), it)
            }
            (Expects::PredictedProperty(it), _) => self.stop_predicting(number, it, child),
            (Expects::Entry { start, collection }, _) => {
                child.map_or(Ok(()), |it| self.values.try_push(it))?;
                self.entries(number, start, collection)
            }
            (Expects::Slot { shape, slot }, _) => {
                let object = self.made(number).fresh::<JSFinalObject>().unwrap();
                child.inspect(|&it| InlineSlots::of_fresh(object).set(heap, slot, it));
                self.slots(object, number, shape, slot + u32::from(child.is_some()))
            }
            (Expects::Element(index), _) => {
                let array = self.made(number).fresh::<JSArray>().unwrap();
                if let Some(child) = child {
                    array.put_element(heap, index, child)?;
                }
                self.elements(array, number)
            }
            (Expects::DenseElement(index), _) => {
                let array = self.made(number).fresh::<JSArray>().unwrap();
                if let Some(child) = child {
                    array.put_element(heap, index, child)?;
                }
                self.dense_elements(array, number, index + u32::from(child.is_some()))
            }
            (Expects::Property(name), Some(child)) => {
                let object = self.made(number).fillable().unwrap();
                self.put_property(object, name, child)?;
                self.properties(number, Pending::NONE)
            }
            (Expects::Property(_), None) => unreachable!(),
        }
    }

    /// Into the last in `objects`, whose index it returns.
    #[inline]
    fn descend(&mut self, expects: Expects) -> Result<u32> {
        let object = self.objects.len() as u32 - 1;
        self.depth += 1;
        if self.depth == self.suspend_at_depth {
            self.interrupt(Failure::Suspended, object, expects)?;
        }
        Ok(object)
    }

    #[cold]
    fn interrupt(&mut self, stop: Failure, object: u32, expects: Expects) -> Result<JsLocal<'a>> {
        self.scratch.frames.push(Frame { object, expects });
        match stop {
            Failure::Absent => Err(Failure::Invalid),
            _ => Err(stop),
        }
    }

    #[inline]
    fn close<T>(&mut self, container: JsLocal<'a, T>) -> JsLocal<'a> {
        self.depth -= 1;
        container.as_value()
    }

    #[inline]
    fn value(&mut self, attempts: Attempts) -> Result<JsLocal<'a>> {
        match self.input.peek() {
            Some((tag, payload)) => self.value_with(tag, payload, attempts),
            None => self.value_close_to_the_end(attempts),
        }
    }

    #[inline(never)]
    fn value_close_to_the_end(&mut self, attempts: Attempts) -> Result<JsLocal<'a>> {
        let (tag, payload) = self.input.peek_last()?;
        self.value_with(tag, payload, attempts)
    }

    /// What has been peeked at. What it calls finds the tag in `input`.
    #[inline(never)]
    fn value_with(&mut self, tag: u8, payload: u64, attempts: Attempts) -> Result<JsLocal<'a>> {
        match tag {
            tag::STRING => self.string_value(payload, attempts),
            tag::OBJECT => {
                let lists = &self.scratch.name_lists;
                match self
                    .pooled_index(payload)
                    .and_then(|it| lists.starting_with(it))
                {
                    Some(list) => {
                        let values = self.values.len() as u32;
                        self.predicted_properties(None, Prediction { list, values })
                    }
                    None => self.object(),
                }
            }
            tag::ARRAY => self.array(payload as u32),
            tag::OBJECT_REFERENCE => self.reference(payload as u32),
            tag::MAP => self.collection(Collection::Map),
            tag::SET => self.collection(Collection::Set),
            tag::DATE => self.date(f64::from_bits(payload)),
            tag::VIEW => self.view(),
            tag::UNDEFINED..=tag::DOUBLE => self.immediate(tag, payload),
            tag::SAME_TEXT => self.same_text(payload as u32),
            tag::ATTACHED_TEXT => self.attached_text(payload as u32),
            tag::OLD_SHAPE => self.old_shape(payload as u32),
            tag::ABSENT => self.input.skip(1).and(Err(Failure::Absent)),
            tag::LATIN1 | tag::UTF16 if self.is_message() => self.short_string(tag, payload as u8),
            tag::NEW_SHAPE | tag::FLAT_OBJECT if self.is_message() => self.new_shape(payload as u8),
            tag::DENSE_ARRAY if self.is_message() => self.dense_array(payload as u32),
            tag::ALLOCATED_ARRAY if self.is_message() => {
                self.element_budget += payload as u32 as usize;
                self.array(payload as u32)
            }
            tag::INT32_ARRAY..=tag::IMMEDIATE_ARRAY if self.is_message() => self.packed_array(),
            _ => self.leaf_value(tag, attempts),
        }
    }

    #[inline(never)]
    fn immediate(&mut self, tag: u8, payload: u64) -> Result<JsLocal<'a>> {
        let (value, length) = format::decode_immediate(tag, payload).ok_or(Failure::Invalid)?;
        self.input.skip(length)?;
        Ok(value)
    }

    #[inline]
    fn is_message(&self) -> bool {
        self.envelope.is_some()
    }

    /// As [`value`](Self::value), for a loop that has its own copy of `self.input`.
    #[inline]
    fn value_in(&mut self, input: &mut Reader<'i>, attempts: Attempts) -> Result<JsLocal<'a>> {
        if let Some(value) = input.try_immediate() {
            return Ok(value);
        }
        self.input = *input;
        let result = self.value(attempts);
        *input = self.input;
        result
    }

    #[inline(never)]
    fn leaf_value(&mut self, tag: u8, attempts: Attempts) -> Result<JsLocal<'a>> {
        self.heap.check_before_allocating()?;
        self.input.skip(1)?;
        match self.leaf(tag) {
            Err(Failure::NoString) => self.retry(attempts),
            result => result,
        }
    }

    #[cold]
    fn retry(&mut self, attempts: Attempts) -> Result<JsLocal<'a>> {
        if let Attempts::Two = attempts {
            return self.value(Attempts::One);
        }
        match (self.input.peek()).map_or_else(|| self.input.peek_last(), Ok)? {
            (tag @ (tag::ARRAY | tag::OBJECT | tag::MAP | tag::SET), payload) => {
                self.value_with(tag, payload, Attempts::None)
            }
            _ => Err(Failure::Invalid),
        }
    }

    #[inline]
    fn check_before_container(&self) -> Result<()> {
        if self.depth > MAX_DEPTH {
            return Err(Failure::StackOverflow);
        }
        Ok(self.heap.check_before_allocating()?)
    }

    #[inline]
    fn made(&self, object: u32) -> JsLocal<'a, FreshIfFillable<'h>> {
        self.objects.get(object as usize).unwrap()
    }

    #[inline]
    fn is_made(&self, object: u32) -> bool {
        self.objects.get(object as usize).is_some()
    }

    // ── objects ──

    #[inline(never)]
    fn object(&mut self) -> Result<JsLocal<'a>> {
        self.input.skip(1)?;
        if self.input.skip_terminator() {
            self.check_before_container()?;
            let object = self.heap.create_object_with_room_for(0);
            self.objects.push(object.upcast());
            return Ok(object.as_value());
        }
        let (number, pending) = self.open_object()?;
        if self.is_at_index_name() {
            self.create_early(number as usize);
            return self.properties(number, Pending::NONE);
        }
        self.properties(number, pending)
    }

    #[inline]
    fn open_object(&mut self) -> Result<(u32, Pending)> {
        self.check_before_container()?;
        self.objects.push_empty();
        let pending = Pending {
            names: self.scratch.names.len() as u32,
            values: self.values.len() as u32,
        };
        Ok((self.descend(Expects::PendingProperty(pending))?, pending))
    }

    /// A guess.
    #[inline]
    fn is_at_index_name(&self) -> bool {
        if let Some(index) = self.peek_pooled_name(self.input) {
            let name = self.scratch.strings.get(index as usize);
            return name.is_some_and(|&it| may_be_index(self.scratch.copied_names.text(it)));
        }
        match self.input.rest.first().map(u128::to_le_bytes) {
            Some([length @ 1..=10, 0, 0, 0x80, name @ ..]) if name[0].is_ascii_digit() => {
                may_be_index(Text::new(&name[..length.into()], TextEncoding::Latin1))
            }
            _ => false,
        }
    }

    /// Without a number, the object is new.
    #[inline(never)]
    fn predicted_properties(
        &mut self,
        number: Option<u32>,
        mut at: Prediction,
    ) -> Result<JsLocal<'a>> {
        let number = match number {
            Some(number) => number,
            None => {
                self.input.skip(1)?;
                self.open_object()?.0
            }
        };
        loop {
            let list = self.scratch.name_lists.lists[at.list as usize];
            let mut left =
                list.start + (self.values.len() as u32 - at.values)..list.start + list.count;
            let mut input = self.input;
            while !left.is_empty()
                && self.peek_pooled_name(input)
                    == Some(self.scratch.name_lists.names[left.start as usize])
            {
                left.start += 1;
                self.skip_pooled_name(&mut input);
                if let Some(value) = input.try_immediate() {
                    self.values.push(value);
                    continue;
                }
                self.input = input;
                match self.value(Attempts::Two) {
                    Ok(value) if self.created_early != 0 && self.is_made(number) => {
                        return self.stop_predicting(number, at, Some(value));
                    }
                    Ok(value) => self.values.push(value),
                    Err(stop) => {
                        return self.interrupt(stop, number, Expects::PredictedProperty(at));
                    }
                }
                input = self.input;
            }
            let has_ended = left.is_empty() && input.skip_terminator();
            self.input = input;
            if has_ended {
                let shape = self.scratch.name_lists.lists[at.list as usize].shape;
                let shape = self.shapes.get(shape as usize).unwrap();
                let object = shape.create_object(self.heap, self.values, at.values as usize);
                self.objects.set(number as usize, object.upcast());
                return Ok(self.close(object));
            }
            match self.predict_again(at) {
                Some(list) => at.list = list,
                None => break,
            }
        }
        self.stop_predicting(number, at, None)
    }

    #[inline(never)]
    fn predict_again(&self, at: Prediction) -> Option<u32> {
        let name = self.peek_pooled_name(self.input);
        if name.is_none() && !self.input.is_at_terminator() {
            return None;
        }
        let count = self.values.len() - at.values as usize;
        if count > format::MAX_NAMES_OF_SHAPE {
            return None;
        }
        self.scratch.name_lists.alternative_to(at.list, count, name)
    }

    #[inline(never)]
    fn stop_predicting(
        &mut self,
        number: u32,
        at: Prediction,
        child: Option<JsLocal<'a>>,
    ) -> Result<JsLocal<'a>> {
        let scratch = &mut *self.scratch;
        let count = self.values.len() - at.values as usize + usize::from(child.is_some());
        let (names, values) = (scratch.names.len() as u32, at.values);
        let list = scratch.name_lists.lists[at.list as usize];
        (scratch.names).extend_from_slice(&scratch.name_lists.names_of(list)[..count]);
        self.properties_after(child, number, Pending { names, values })
    }

    #[inline(never)]
    fn properties(&mut self, number: u32, mut pending: Pending) -> Result<JsLocal<'a>> {
        let mut input = self.input;
        while let Some(name) = self.name_in(&mut input)? {
            if !pending.is_none() {
                self.scratch.names.push(name);
            }
            let value = match self.value_in(&mut input, Attempts::Two) {
                Ok(value) => value,
                Err(stop) if pending.is_none() => {
                    return self.interrupt(stop, number, Expects::Property(name));
                }
                Err(stop) => {
                    return self.interrupt(stop, number, Expects::PendingProperty(pending));
                }
            };
            if pending.is_none() {
                let object = self.made(number).fillable().unwrap();
                self.put_property(object, name, value)?;
            } else if self.has_stopped_waiting(number, pending, value)? {
                pending = Pending::NONE;
            }
        }
        self.input = input;
        if pending.is_none() {
            return Ok(self.close(self.made(number)));
        }
        self.close_pending(number, pending)
    }

    fn properties_after(
        &mut self,
        child: Option<JsLocal<'a>>,
        number: u32,
        pending: Pending,
    ) -> Result<JsLocal<'a>> {
        match child {
            Some(child) if self.has_stopped_waiting(number, pending, child)? => {
                self.properties(number, Pending::NONE)
            }
            _ => self.properties(number, pending),
        }
    }

    #[inline(never)]
    fn close_pending(&mut self, number: u32, pending: Pending) -> Result<JsLocal<'a>> {
        let names = &self.scratch.names[pending.names as usize..];
        let known = self.scratch.name_lists.find(names);
        let object = match known.and_then(|shape| self.shapes.get(shape as usize)) {
            Some(shape) => self.create_object(pending, shape),
            None => self.create_object_with_new_names(pending)?,
        };
        self.scratch.names.truncate(pending.names as usize);
        self.objects.set(number as usize, object.upcast());
        Ok(self.close(object))
    }

    /// Adds `value`. Whether the object exists now, and has the properties so far.
    #[inline]
    fn has_stopped_waiting(
        &mut self,
        number: u32,
        pending: Pending,
        value: JsLocal<'a>,
    ) -> Result<bool> {
        self.values.push(value);
        Ok(self.values.len() > self.max_unchecked_values && self.stop_waiting(number, pending)?)
    }

    #[cold]
    fn stop_waiting(&mut self, number: u32, pending: Pending) -> Result<bool> {
        let object = match self.objects.get(number as usize) {
            Some(object) => {
                self.created_early -= 1;
                if self.created_early == 0 {
                    self.max_unchecked_values = MAX_PENDING_VALUES;
                }
                object.fillable().unwrap()
            }
            None if self.values.len() > MAX_PENDING_VALUES => self.create_early(number as usize),
            None => return Ok(false),
        };
        self.put_pending_properties(object, pending)?;
        self.scratch.names.truncate(pending.names as usize);
        Ok(true)
    }

    fn create_early(&mut self, number: usize) -> JsLocal<'a, Fresh<'h, Fillable>> {
        let object = self.heap.create_object_with_room_for(0);
        self.objects.set(number, object.upcast());
        object.upcast()
    }

    #[inline]
    fn create_object(&self, pending: Pending, shape: Shape<'a>) -> NewObject<'h, 'a> {
        shape.create_object(self.heap, self.values, pending.values as usize)
    }

    fn pending_names(&self, pending: Pending) -> impl ExactSizeIterator<Item = Text<'_>> + Clone {
        let names = self.scratch.names[pending.names as usize..].iter();
        names.map(|&name| self.text(name))
    }

    fn create_object_with_new_names(&mut self, pending: Pending) -> Result<NewObject<'h, 'a>> {
        let (object, shape) = self.create_object_without_shape(pending)?;
        let names = &self.scratch.names[pending.names as usize..];
        // There is no name if the input has changed since the look for an empty object.
        if let Some(shape) = shape.filter(|_| !names.is_empty()) {
            (self.scratch.name_lists).push(names, self.shapes.len() as u32);
            self.shapes.push(shape);
        }
        Ok(object)
    }

    /// And the shape for the next object with these names.
    #[inline(never)]
    fn create_object_without_shape(
        &mut self,
        pending: Pending,
    ) -> Result<(NewObject<'h, 'a>, Option<Shape<'a>>)> {
        let count = self.scratch.names.len() - pending.names as usize;
        let existing = if count <= format::MAX_NAMES_OF_SHAPE {
            existing_shape(self.heap, count, self.pending_names(pending))
        } else if let Some(dictionary) = self.try_create_dictionary(pending) {
            if !self.is_like_recent_dictionary(pending) {
                let start = pending.values as usize;
                return Ok((
                    dictionary.create_object(self.heap, self.values, start),
                    None,
                ));
            }
            Some(dictionary.into_shape(self.heap))
        } else {
            None
        };
        if let Some(shape) = existing {
            return Ok((self.create_object(pending, shape), existing));
        }
        let slots = self
            .pending_names(pending)
            .filter(|&name| !may_be_index(name));
        let object = self.heap.create_object_with_room_for(slots.count());
        self.put_pending_properties(object.upcast(), pending)?;
        Ok((object, shape_with(object, count)))
    }

    fn try_create_dictionary(&self, pending: Pending) -> Option<DictionaryNames> {
        let mut names = self.pending_names(pending);
        if may_be_index(names.clone().next()?) {
            return None;
        }
        let mut dictionary = DictionaryNames::try_new(names.len())?;
        let add = |it: Text<'_>| {
            it.bytes.len() <= MAX_SHORT_NAME
                && dictionary.try_add(self.heap, it.aligned_in(&mut Aligned::new()))
        };
        names.all(add).then_some(dictionary)
    }

    /// A guess.
    fn is_like_recent_dictionary(&mut self, pending: Pending) -> bool {
        let names = self.scratch.names[pending.names as usize..].iter();
        let hash = names.fold(0, |hash: u32, &name| {
            (hash.rotate_left(5) ^ name).wrapping_mul(0x9E37_79B9)
        });
        let is_recent = self.recent_dictionaries.contains(&hash);
        self.recent_dictionaries.rotate_right(1);
        self.recent_dictionaries[0] = hash;
        is_recent
    }

    /// Takes the values.
    fn put_pending_properties(
        &mut self,
        object: JsLocal<'a, Fresh<'h, Fillable>>,
        pending: Pending,
    ) -> Result<()> {
        let values = pending.values as usize..self.values.len();
        for (value, name) in values.zip(pending.names as usize..) {
            let value = self.values.get(value).unwrap();
            self.put_property(object, self.scratch.names[name], value)?;
        }
        self.values.truncate(pending.values as usize);
        Ok(())
    }

    #[inline]
    fn put_property(
        &mut self,
        object: JsLocal<'a, Fresh<'h, Fillable>>,
        name: u32,
        value: JsLocal<'a>,
    ) -> Result<()> {
        self.heap.check_before_allocating()?;
        match self.scratch.identifiers.get(name as usize) {
            Some(Some(name)) => Ok(object.put_by_identifier(self.heap, name, value)?),
            _ => self.put_property_without_identifier(object, name, value),
        }
    }

    #[inline(never)]
    fn put_property_without_identifier(
        &mut self,
        object: JsLocal<'a, Fresh<'h, Fillable>>,
        name: u32,
        value: JsLocal<'a>,
    ) -> Result<()> {
        let text = self.text(name);
        if text.bytes.len() > MAX_SHORT_NAME {
            let name = self.pooled_string(name)?;
            return Ok(object.put_named_by(self.heap, name, value)?);
        }
        let (is_index, mut room) = (may_be_index(text), Aligned::new());
        let text = text.aligned_in(&mut room);
        if is_index {
            return Ok(object.put(self.heap, text, value)?);
        }
        let identifier = Identifier::new(self.heap, text);
        let (all, count) = (&mut self.scratch.identifiers, self.scratch.strings.len());
        (all.try_reserve(count - all.len())).map_err(|_| Failure::OutOfMemory)?;
        all.resize_with(count, || None);
        let identifier = all[name as usize].insert(identifier);
        Ok(object.put_by_identifier(self.heap, identifier, value)?)
    }

    #[inline(never)]
    fn new_shape(&mut self, count: u8) -> Result<JsLocal<'a>> {
        self.check_before_container()?;
        self.input.skip(2)?;
        let start_of_names = self.message.len() - self.input.rest.len();
        let mut new = NewShape {
            start_of_names: start_of_names as u32,
            count: count.into(),
            shape: NO_SHAPE,
        };
        let mut rest = &self.message[start_of_names..];
        if take_names(&mut rest, new.count).count() != count.into() {
            return Err(Failure::Invalid);
        }
        self.input.rest = rest.into();
        let names = self.names_of(new).map_while(Result::ok);
        let existing = existing_shape(self.heap, count.into(), names);
        let object = match existing {
            Some(shape) => shape.create_blank_object(self.heap),
            None => self.create_blank_object_slowly(new)?,
        };
        let shape = existing.or_else(|| shape_with(object, count.into()));
        if let Some(shape) = shape {
            new.shape = self.shapes.len() as u32;
            self.shapes.push(shape);
        }
        self.scratch.new_shapes.push(new);
        self.objects.push(object.upcast());
        let shape = self.scratch.new_shapes.len() as u32 - 1;
        let number = self.descend(Expects::Slot { shape, slot: 0 })?;
        self.slots(object, number, shape, 0)
    }

    #[inline(never)]
    fn old_shape(&mut self, shape: u32) -> Result<JsLocal<'a>> {
        let new = *(self.scratch.new_shapes.get(shape as usize)).ok_or(Failure::Invalid)?;
        self.check_before_container()?;
        self.input.skip(5)?;
        let object = match self.shapes.get(new.shape as usize) {
            Some(shape) => shape.create_blank_object(self.heap),
            None => self.create_blank_object_slowly(new)?,
        };
        self.objects.push(object.upcast());
        let number = self.descend(Expects::Slot { shape, slot: 0 })?;
        self.slots(object, number, shape, 0)
    }

    fn names_of(&self, shape: NewShape) -> impl Iterator<Item = Result<Text<'i>>> + use<'i> {
        let mut rest = &self.message[shape.start_of_names as usize..];
        (0..shape.count).map(move |_| {
            let name;
            (name, rest) = format::split_text(rest).ok_or(Failure::Invalid)?;
            Ok(name)
        })
    }

    #[cold]
    fn create_blank_object_slowly(&mut self, shape: NewShape) -> Result<NewObject<'h, 'a>> {
        let object = (self.heap).create_object_with_room_for(shape.count as usize);
        for name in self.names_of(shape) {
            let (object, mut room) = (object.upcast::<Fresh<'h, Fillable>>(), Aligned::new());
            let name = name?.aligned_in(&mut room);
            object.put(self.heap, name, JsLocal::UNDEFINED)?;
        }
        let inline = InlineSlots::of(object.as_seen()).range();
        if inline.len() + object.as_seen().out_of_line_slots().len() != shape.count as usize {
            return Err(Failure::Invalid);
        }
        Ok(object)
    }

    #[inline(never)]
    fn slots(
        &mut self,
        object: NewObject<'h, 'a>,
        number: u32,
        shape: u32,
        first: u32,
    ) -> Result<JsLocal<'a>> {
        let (slots, mut input) = (InlineSlots::of_fresh(object), self.input);
        for slot in first..self.scratch.new_shapes[shape as usize].count {
            match self.value_in(&mut input, Attempts::None) {
                Ok(value) => slots.set(self.heap, slot, value),
                Err(Failure::Absent) => self.delete_slot(object, shape, slot)?,
                Err(stop) => return self.interrupt(stop, number, Expects::Slot { shape, slot }),
            }
        }
        self.input = input;
        Ok(self.close(object))
    }

    #[cold]
    fn delete_slot(&self, object: NewObject<'h, 'a>, shape: u32, slot: u32) -> Result<()> {
        let mut names = self.names_of(self.scratch.new_shapes[shape as usize]);
        let name = names.nth(slot as usize).unwrap()?;
        Ok(object.delete(self.heap, name.aligned_in(&mut Aligned::new()))?)
    }

    // ── arrays, maps and sets ──

    #[inline(never)]
    fn array(&mut self, length: u32) -> Result<JsLocal<'a>> {
        self.check_before_container()?;
        self.input.skip(5)?;
        let storage = self.storage_for(length);
        let array = match storage {
            ArrayStorage::Sparse => self.sparse_array(length),
            _ => self.heap.create_array_of_holes(length, storage),
        }?;
        self.objects.push(array.upcast());
        if let ArrayStorage::For(first) = storage
            && first.to_js().is_number()
        {
            self.numbers(array)?;
        }
        if self.input.skip_terminator() {
            return Ok(array.as_value());
        }
        let number = self.descend(Expects::Element(0))?;
        self.elements(array, number)
    }

    #[cold]
    fn sparse_array(&mut self, length: u32) -> JsResult<NewArray<'h, 'a>> {
        (self.scratch.late_lengths).push((self.objects.len() as u32, length));
        self.heap.create_array_of_holes(0, ArrayStorage::Sparse)
    }

    #[inline]
    fn storage_for(&mut self, length: u32) -> ArrayStorage<'a> {
        let Some(left) = self.element_budget.checked_sub(length as usize) else {
            return ArrayStorage::Sparse;
        };
        self.element_budget = left;
        let mut ahead = self.input;
        match ahead.u32() {
            Ok(TERMINATOR | NON_INDEX_PROPERTIES) | Err(_) => ArrayStorage::Undecided,
            Ok(_) => match ahead.rest.first() {
                None => ArrayStorage::Undecided,
                Some(tag::UNDEFINED..=tag::DOUBLE) => {
                    ArrayStorage::For(ahead.immediate().unwrap_or(JsLocal::UNDEFINED))
                }
                Some(_) => ArrayStorage::For(JsLocal::UNDEFINED),
            },
        }
    }

    /// Some of the elements that suit the storage for numbers that `array` has.
    #[inline(never)]
    fn numbers(&mut self, array: NewArray<'h, 'a>) -> Result<()> {
        self.heap.check_termination()?;
        let all = self.input.rest;
        let some = all.split_at(1 << 20).map_or(all, |it| it.0);
        let mut left = Reader { rest: some };
        while left.rest.len() >= 13 {
            let mut ahead = left;
            let (index, tag, payload) = (ahead.u32()?, ahead.u8()?, ahead.u64()?);
            let (is_done, used) = match tag {
                tag::INT => (array.try_put_int32(index, payload as i32), 9),
                tag::DOUBLE => (array.try_put_double(index, f64::from_bits(payload)), 13),
                tag::ZERO => (array.try_put_int32(index, 0), 5),
                tag::ONE => (array.try_put_int32(index, 1), 5),
                _ => break,
            };
            if !is_done {
                break;
            }
            left.skip(used)?;
        }
        self.input.skip(some.len() - left.rest.len())
    }

    #[inline]
    fn elements(&mut self, array: NewArray<'h, 'a>, number: u32) -> Result<JsLocal<'a>> {
        let mut steps = 0u32;
        loop {
            let index = self.input.u32()?;
            if index >= NON_INDEX_PROPERTIES {
                if index == TERMINATOR {
                    return Ok(self.close(array));
                }
                if index == NON_INDEX_PROPERTIES {
                    return self.properties(number, Pending::NONE);
                }
            }
            steps = steps.wrapping_add(1);
            poll(self.heap, steps)?;
            let value = match self.value(Attempts::Two) {
                Ok(value) => value,
                Err(stop) => return self.interrupt(stop, number, Expects::Element(index)),
            };
            array.put_element(self.heap, index, value)?;
            if value.to_js().is_number() && !array.as_seen().can_hold_cells() {
                self.numbers(array)?;
            }
        }
    }

    #[inline(never)]
    fn dense_array(&mut self, length: u32) -> Result<JsLocal<'a>> {
        self.check_before_container()?;
        self.input.skip(5)?;
        if length as usize > self.input.rest.len() {
            return Err(Failure::Invalid);
        }
        let array = self
            .heap
            .create_array_of_holes(length, ArrayStorage::For(JsLocal::UNDEFINED))?;
        self.objects.push(array.upcast());
        let number = self.descend(Expects::DenseElement(0))?;
        self.dense_elements(array, number, 0)
    }

    #[inline]
    fn dense_elements(
        &mut self,
        array: NewArray<'h, 'a>,
        number: u32,
        first: u32,
    ) -> Result<JsLocal<'a>> {
        let mut input = self.input;
        for index in first..array.as_seen().length() {
            poll(self.heap, index)?;
            match self.value_in(&mut input, Attempts::None) {
                Ok(value) => array.put_element(self.heap, index, value)?,
                Err(Failure::Absent) => {}
                Err(stop) => return self.interrupt(stop, number, Expects::DenseElement(index)),
            }
        }
        let end = input.u32()?;
        self.input = input;
        if end == NON_INDEX_PROPERTIES {
            return self.properties(number, Pending::NONE);
        }
        Ok(self.close(array))
    }

    #[inline(never)]
    fn packed_array(&mut self) -> Result<JsLocal<'a>> {
        self.check_before_container()?;
        let array = read_packed_array(self.heap, &mut self.input)?;
        self.objects.push(array.upcast());
        Ok(array.as_value())
    }

    #[inline(never)]
    fn collection(&mut self, collection: Collection) -> Result<JsLocal<'a>> {
        self.check_before_container()?;
        self.input.skip(1)?;
        self.objects.push(match collection {
            Collection::Map => self.heap.create_map().upcast(),
            Collection::Set => self.heap.create_set().upcast(),
        });
        let start = self.values.len() as u32;
        let number = self.descend(Expects::Entry { start, collection })?;
        self.entries(number, start, collection)
    }

    #[inline(never)]
    fn entries(&mut self, number: u32, start: u32, collection: Collection) -> Result<JsLocal<'a>> {
        let end_tag = tag::NON_SET_PROPERTIES - u8::from(collection == Collection::Map);
        let is_at_key =
            |count: usize| (count as u32 ^ start) & u32::from(collection == Collection::Map) == 0;
        let (values, mut input) = (self.values, self.input);
        loop {
            while values.len() <= MAX_PENDING_VALUES
                && let Some(value) = input.try_immediate()
            {
                values.try_push(value)?;
            }
            if is_at_key(values.len()) {
                if input.skip_if(end_tag) {
                    break;
                }
                if values.len() > MAX_PENDING_VALUES {
                    self.add_entries(number, start)?;
                }
            }
            self.input = input;
            match self.value(Attempts::One) {
                Ok(value) => values.try_push(value)?,
                Err(stop) => {
                    return self.interrupt(stop, number, Expects::Entry { start, collection });
                }
            }
            input = self.input;
        }
        self.input = input;
        self.add_entries(number, start)?;
        if self.input.skip_terminator() {
            return Ok(self.close(self.made(number)));
        }
        self.properties(number, Pending::NONE)
    }

    #[inline(never)]
    fn add_entries(&mut self, number: u32, start: u32) -> Result<()> {
        let (made, start) = (self.made(number), start as usize);
        Ok(match made.fresh::<JSMap>() {
            Some(map) => map.add_all(self.heap, self.values, start),
            None => made
                .fresh::<JSSet>()
                .unwrap()
                .add_all(self.heap, self.values, start),
        }?)
    }

    // ── strings ──

    /// It has not been checked. `None` if `bytes` start with something else.
    #[inline]
    fn pooled_index(&self, bytes: u64) -> Option<u32> {
        (bytes as u32 == STRING_POOL).then_some((bytes >> 32) as u32 & self.index_mask)
    }

    /// `None` close to the end, too.
    #[inline]
    fn peek_pooled_name(&self, input: Reader<'i>) -> Option<u32> {
        self.pooled_index(input.rest.first()?)
    }

    #[inline]
    fn skip_pooled_name(&self, input: &mut Reader<'i>) {
        input.rest = (input.rest.split_at(4 + self.index_width as usize))
            .unwrap()
            .1;
    }

    /// Its index in `strings`. `None` for a terminator.
    #[inline]
    fn name_in(&mut self, input: &mut Reader<'i>) -> Result<Option<u32>> {
        let first = (input.rest.first()).unwrap_or_else(|| format::pack(input.rest));
        if let Some(index) = self.pooled_index(first as u64) {
            input.skip(4 + self.index_width as usize)?;
            return self.as_name(index).map(Some);
        }
        input.skip(4)?;
        match first as u32 {
            TERMINATOR => Ok(None),
            header if format::is_inline(header) => {
                let characters = input.take(format::byte_length(header) as u64)?;
                let name = self.scratch.copied_names.push(first, characters)?;
                self.add_to_pool(name);
                self.pooled.push_empty();
                Ok(Some(self.scratch.strings.len() as u32 - 1))
            }
            _ => Err(Failure::Invalid),
        }
    }

    #[inline]
    fn as_name(&mut self, index: u32) -> Result<u32> {
        let string = (self.scratch.strings.get(index as usize)).ok_or(Failure::Invalid)?;
        if string.start == Pooled::NO_NAME_YET.start {
            self.copy_name_from_value(index as usize)?;
        }
        Ok(index)
    }

    #[cold]
    fn copy_name_from_value(&mut self, index: usize) -> Result<()> {
        let value = self.pooled.get(index).unwrap().resolve(self.heap)?;
        let characters = value.byte_slice();
        let header = format::text_header(Text::of(&value));
        let some = format::pack((&characters[..characters.len().min(12)]).into());
        let first = some << 32 | u128::from(header);
        self.scratch.strings[index] = self.scratch.copied_names.push(first, characters.into())?;
        Ok(())
    }

    /// The next in `pooled` is for it.
    #[inline]
    fn add_to_pool(&mut self, string: Pooled) {
        self.scratch.strings.push(string);
        let count = self.scratch.strings.len();
        if count as u8 == 0 {
            self.index_width = format::index_width(count) as u32;
            self.index_mask = format::index_mask(self.index_width as usize);
        }
    }

    fn string(&mut self) -> Result<JsLocal<'a, JSString>> {
        match self.input.string_header()? {
            StringHeader::Inline(header) => self.new_string(header),
            StringHeader::Pooled => {
                let index = self.input.index(self.scratch.strings.len())?;
                self.pooled_string(index as u32)
            }
            StringHeader::Attached => {
                let index = self.input.u32()?;
                self.attached_string(index)
            }
            StringHeader::Terminator => Err(Failure::NoString),
        }
    }

    /// After its header.
    #[inline(never)]
    fn new_string(&mut self, header: u32) -> Result<JsLocal<'a, JSString>> {
        let text = self.input.text(header)?;
        self.add_to_pool(Pooled::NO_NAME_YET);
        let string = self.memory_of_strings.copy(self.heap, text)?;
        self.pooled.push(string);
        Ok(string)
    }

    #[inline(never)]
    fn pooled_string(&mut self, index: u32) -> Result<JsLocal<'a, JSString>> {
        if let Some(string) = self.pooled.get(index as usize) {
            return Ok(string);
        }
        let scratch = &mut *self.scratch;
        let text = scratch.copied_names.text(scratch.strings[index as usize]);
        let string = self.memory_of_strings.copy(self.heap, text.into())?;
        self.pooled.set(index as usize, string);
        Ok(string)
    }

    #[inline(never)]
    fn short_string(&mut self, tag: u8, length: u8) -> Result<JsLocal<'a>> {
        self.input.skip(2)?;
        let text = RacyText {
            bytes: self.input.take(length.into())?,
            encoding: format::encoding_of_tag(tag),
        };
        let string = self.memory_of_strings.copy(self.heap, text)?;
        self.texts.push(string);
        Ok(string.as_value())
    }

    #[inline(never)]
    fn attached_text(&mut self, index: u32) -> Result<JsLocal<'a>> {
        self.input.skip(5)?;
        let string = self.attached_string(index)?;
        self.texts.push(string);
        Ok(string.as_value())
    }

    #[inline(never)]
    fn same_text(&mut self, index: u32) -> Result<JsLocal<'a>> {
        let string = self.texts.get(index as usize).ok_or(Failure::Invalid)?;
        self.input.skip(5)?;
        Ok(string.as_value())
    }

    #[inline(never)]
    fn string_value(&mut self, payload: u64, attempts: Attempts) -> Result<JsLocal<'a>> {
        if let Some(string) = self
            .pooled_index(payload)
            .and_then(|it| self.pooled.get(it as usize))
        {
            self.input.skip(5 + self.index_width as usize)?;
            return Ok(string.as_value());
        }
        if format::is_inline(payload as u32) {
            self.input.skip(5)?;
            return self.new_string(payload as u32).map(JsLocal::as_value);
        }
        self.uncommon_string_value(attempts)
    }

    #[cold]
    fn uncommon_string_value(&mut self, attempts: Attempts) -> Result<JsLocal<'a>> {
        self.input.skip(1)?;
        match self.string() {
            Err(Failure::NoString) => self.retry(attempts),
            result => result.map(JsLocal::as_value),
        }
    }

    #[inline]
    fn text(&self, name: u32) -> Text<'_> {
        (self.scratch.copied_names).text(self.scratch.strings[name as usize])
    }

    fn nullable_string(&mut self) -> Result<Option<JsLocal<'a, JSString>>> {
        if self.input.boolean()? {
            return Ok(None);
        }
        match self.string() {
            Err(Failure::NoString) => Err(Failure::Invalid),
            result => result.map(Some),
        }
    }

    // ── what has no members ──

    #[inline]
    fn pooled<T>(&mut self, value: JsLocal<'a, T>) -> JsLocal<'a> {
        self.objects.push(JsLocal::not_fillable(value));
        value.as_value()
    }

    #[inline]
    fn pooled_since_14<T>(&mut self, value: JsLocal<'a, T>) -> JsLocal<'a> {
        if self.version >= format::FIRST_VERSION_WITH_ALL_OBJECTS_POOLED {
            self.pooled(value);
        }
        value.as_value()
    }

    fn boxed(&mut self, value: JsLocal<'a>) -> Result<JsLocal<'a>> {
        Ok(self.pooled(value.to_object(self.heap)?))
    }

    fn big_int(&mut self) -> Result<JsLocal<'a, JSBigInt>> {
        let sign = self.input.u8()? != 0;
        let digits = self.input.counted_chunks::<8>()?;
        self.heap
            .try_create_big_int(sign, digits)
            .ok_or(Failure::Invalid)
    }

    #[inline(never)]
    fn date(&mut self, value: f64) -> Result<JsLocal<'a>> {
        self.heap.check_before_allocating()?;
        self.input.skip(9)?;
        Ok(self.pooled_since_14(self.heap.create_date(value)))
    }

    #[inline]
    fn leaf(&mut self, tag: u8) -> Result<JsLocal<'a>> {
        let heap = self.heap;
        let empty = Text::new(&[], TextEncoding::Latin1);
        Ok(match tag {
            tag::EMPTY_STRING => heap.copy_text(empty.into())?.as_value(),
            tag::BIG_INT => self.big_int()?.as_value(),
            tag::TRUE_OBJECT => self.boxed(JsLocal::boolean(true))?,
            tag::FALSE_OBJECT => self.boxed(JsLocal::boolean(false))?,
            tag::NUMBER_OBJECT => {
                let value = self.input.f64()?;
                self.boxed(JsLocal::number(value))?
            }
            tag::BIG_INT_OBJECT => {
                let value = self.big_int()?;
                self.boxed(value.as_value())?
            }
            tag::EMPTY_STRING_OBJECT => self.boxed(heap.copy_text(empty.into())?.as_value())?,
            tag::STRING_OBJECT => {
                let string = self.string()?;
                self.boxed(string.as_value())?
            }
            tag::REG_EXP => {
                let (pattern, flags) = (self.string()?, self.string()?);
                let object = heap.create_reg_exp_object(pattern, flags);
                self.pooled_since_14(object.ok_or(Failure::Invalid)?)
            }
            tag::DOM_EXCEPTION
            | tag::DOM_EXCEPTION_WITH_STACK
            | tag::QUOTA_EXCEEDED_ERROR
            | tag::CRYPTO_KEY
            | tag::BLOB
            | tag::CERTIFICATE
            | tag::KEY_OBJECT
                if matches!(self.receiver(), Receiver::VmContext) =>
            {
                return Err(Failure::VmContextUnavailable);
            }
            tag::DOM_EXCEPTION => {
                let (message, name) = (self.string()?, self.string()?);
                let exception = DOMException::create(heap, message, name);
                self.pooled_since_14(exception.as_value().as_value())
            }
            tag::DOM_EXCEPTION_WITH_STACK | tag::QUOTA_EXCEEDED_ERROR => {
                self.dom_exception_with_stack(tag)?
            }
            tag::TRANSFERABLE => {
                let Receiver::WithTransferables(received) = self.receiver() else {
                    return Err(Failure::Invalid);
                };
                let object = received.mark_referenced(self.input.u32()? as usize);
                object.ok_or(Failure::Invalid)?
            }
            tag::ERROR => {
                let subtag = usize::from(self.input.u8()?);
                let parts = ErrorParts {
                    kind: format::ERROR_TYPES.get(subtag).ok_or(Failure::Invalid)?.0,
                    message: self.nullable_string()?,
                    line: self.input.u32()?,
                    column: self.input.u32()?,
                    source_url: self.nullable_string()?,
                    stack: self.nullable_string()?,
                };
                self.pooled_since_14(heap.create_error_from_parts(&parts))
            }
            tag::BUFFER
            | tag::RESIZABLE_BUFFER
            | tag::TRANSFERRED_BUFFER
            | tag::ATTACHED_BUFFER => self.buffer(tag)?.as_value(),
            tag::ATTACHMENT => self.attached_value()?,
            tag::PORT => {
                let index = self.input.u32()? as usize;
                let port = self.envelope()?.ports.and_then(|it| it(heap, index));
                port.ok_or(Failure::Invalid)?
            }
            tag::CRYPTO_KEY | tag::KEY_OBJECT => {
                let key = read_key(heap, tag, &mut self.input)?;
                self.pooled_since_14(key)
            }
            tag::BLOB if self.has_blobs => {
                let blob =
                    serializable::read_blob(heap, &mut self.input.rest)?.ok_or(Failure::Invalid)?;
                self.pooled_since_14(blob)
            }
            tag::CERTIFICATE => {
                let certificate = heap.try_import_certificate(self.input.counted()?)?;
                self.pooled_since_14(certificate.ok_or(Failure::Invalid)?)
            }
            _ => return Err(Failure::Invalid),
        })
    }

    /// Only a message has one.
    #[cold]
    fn dom_exception_with_stack(&mut self, tag: u8) -> Result<JsLocal<'a>> {
        self.envelope()?;
        let exception = if tag == tag::QUOTA_EXCEEDED_ERROR {
            let amounts = [self.input.f64()?, self.input.f64()?];
            let [quota, requested] = amounts.map(|it| Some(it).filter(|it| !it.is_nan()));
            QuotaExceededError { quota, requested }.create(self.heap, self.string()?)
        } else {
            let (message, name) = (self.string()?, self.string()?);
            DOMException::create(self.heap, message, name)
        };
        DOMException::set_stack(exception, self.nullable_string()?);
        Ok(self.pooled(exception.as_value().as_value()))
    }

    #[inline(never)]
    fn reference(&mut self, payload: u32) -> Result<JsLocal<'a>> {
        if self.objects.len() <= self.object_index_mask as usize
            && let Some(object) = self
                .objects
                .get((payload & self.object_index_mask) as usize)
        {
            self.input.skip(1 + self.object_index_width as usize)?;
            return Ok(object.as_value());
        }
        self.input.skip(1)?;
        self.any_reference()
    }

    /// After the tag.
    #[cold]
    fn any_reference(&mut self) -> Result<JsLocal<'a>> {
        let width = format::index_width(self.objects.len());
        (self.object_index_width, self.object_index_mask) =
            (width as u32, format::index_mask(width));
        let index = self.input.index(self.objects.len())?;
        match self.objects.get(index) {
            Some(object) => Ok(object.as_value()),
            None => self.create_what_is_referred_to(index),
        }
    }

    #[cold]
    fn create_what_is_referred_to(&mut self, index: usize) -> Result<JsLocal<'a>> {
        if (self.scratch.absent_buffers.binary_search(&(index as u32))).is_err() {
            self.created_early += 1;
            self.max_unchecked_values = 0;
            return Ok(self.create_early(index).as_value());
        }
        let view = self.objects.get(index + 1).ok_or(Failure::Invalid)?;
        let buffer = view.buffer_if_view(self.heap)?.ok_or(Failure::Invalid)?;
        self.objects.set(index, JsLocal::not_fillable(buffer));
        Ok(buffer.as_value())
    }

    // ── attachments and buffers ──

    fn envelope(&mut self) -> Result<&mut Envelope<'i, 'a>> {
        self.envelope.as_mut().ok_or(Failure::Invalid)
    }

    fn attached_value(&mut self) -> Result<JsLocal<'a>> {
        let (heap, index) = (self.heap, self.input.u32()? as usize);
        let is_for_vm_context = matches!(self.receiver(), Receiver::VmContext);
        let pooled = match self.envelope()?.attached.all().get(index) {
            Some(Attachment::Module(module)) => {
                return Ok(module.to_js(heap).as_value());
            }
            Some(Attachment::Memory(memory)) => {
                let memory = heap.try_create_shared_wasm_memory(memory.as_ref());
                return memory.map(JsLocal::as_value).ok_or(Failure::Invalid);
            }
            Some(Attachment::Native(_) | Attachment::Key(_)) if is_for_vm_context => {
                return Err(Failure::VmContextUnavailable);
            }
            Some(Attachment::Native(shared)) => shared.to_js(heap.default_realm()),
            Some(Attachment::Key(record)) => {
                let input = &mut Reader {
                    rest: record[..].into(),
                };
                read_key(heap, input.u8()?, input)?
            }
            _ => return Err(Failure::Invalid),
        };
        Ok(self.pooled(pooled))
    }

    fn attached_contents(&mut self) -> Result<ArrayBufferContents> {
        let index = self.input.u32()? as usize;
        self.envelope()?.attached.take_contents(index)
    }

    #[inline]
    fn attached_string(&mut self, index: u32) -> Result<JsLocal<'a, JSString>> {
        self.heap.check_before_allocating()?;
        let string = self.envelope()?.attached.take_string(index as usize)?;
        Ok(self.heap.adopt_shared_string(string))
    }

    fn length(&mut self) -> Result<u64> {
        if self.version < format::FIRST_VERSION_WITH_64BIT_LENGTHS {
            return self.input.u32().map(u64::from);
        }
        self.input.u64()
    }

    fn buffer(&mut self, tag: u8) -> Result<JsLocal<'a, JSArrayBuffer>> {
        let buffer = match tag {
            tag::TRANSFERRED_BUFFER => return self.transferred_buffer(),
            tag::ATTACHED_BUFFER => {
                let buffer = self.attached_contents()?.try_into_js(self.heap);
                Some(buffer.ok_or(Failure::OutOfMemory)?)
            }
            tag::RESIZABLE_BUFFER => {
                let (length, max_length) = (self.input.u64()?, self.input.u64()?);
                self.heap
                    .try_create_resizable_array_buffer(self.input.take(length)?, max_length)
            }
            _ => {
                let length = self.length()?;
                self.heap.try_create_array_buffer(self.input.take(length)?)
            }
        };
        let buffer = buffer.ok_or(Failure::Invalid)?;
        self.pooled(buffer);
        Ok(buffer)
    }

    fn transferred_buffer(&mut self) -> Result<JsLocal<'a, JSArrayBuffer>> {
        let (heap, index, transferred) = (self.heap, self.input.u32()? as usize, self.transferred);
        if let Some(buffer) = transferred.get(index) {
            return Ok(buffer);
        }
        let attached = &mut self.envelope()?.attached;
        let buffer = attached.take_contents(index)?.try_into_js(heap);
        let buffer = buffer.ok_or(Failure::OutOfMemory)?;
        if transferred.len() == 0 {
            transferred.push_empty_slots(attached.all().len());
        }
        transferred.set(index, buffer);
        Ok(buffer)
    }

    fn pooled_without_buffer(&mut self, view: JsLocal<'a, FreshIfFillable<'h>>) -> JsLocal<'a> {
        (self.scratch.absent_buffers).push(self.objects.len() as u32);
        self.objects.push_empty();
        self.objects.push(view);
        view.as_value()
    }

    #[inline(never)]
    fn view(&mut self) -> Result<JsLocal<'a>> {
        self.heap.check_before_allocating()?;
        self.input.skip(1)?;
        let kind = format::view_type(self.input.u8()?).ok_or(Failure::Invalid)?;
        let element_size = kind.element_size();
        let (byte_offset, byte_length) = (self.length()?, self.length()?);
        let length = match byte_length {
            format::AUTO_LENGTH => None,
            _ if byte_length % element_size == 0 => Some(byte_length / element_size),
            _ => return Err(Failure::Invalid),
        };
        let tag = self.input.u8()?;
        if tag == tag::ATTACHED_BUFFER
            && let Some(length) = length
        {
            let contents = self.attached_contents()?;
            let view = contents.into_view(self.heap, kind, byte_offset, length)?;
            return Ok(self.pooled_without_buffer(JsLocal::not_fillable(view)));
        }
        if tag == tag::BUFFER && byte_offset == 0 && !kind.is_data_view() {
            let before = self.input;
            if self.length()? == byte_length {
                let contents = self.input.take(byte_length)?;
                let view = self.heap.create_typed_array(kind, contents)?;
                return Ok(self.pooled_without_buffer(view.upcast()));
            }
            self.input = before;
        }
        let buffer = match tag {
            tag::BUFFER
            | tag::RESIZABLE_BUFFER
            | tag::TRANSFERRED_BUFFER
            | tag::ATTACHED_BUFFER => self.buffer(tag)?,
            tag::OBJECT_REFERENCE => match Kind::of(self.any_reference()?) {
                Kind::Buffer(buffer) => buffer,
                _ => return Err(Failure::Invalid),
            },
            _ => return Err(Failure::Invalid),
        };
        if length.is_none() && buffer.max_byte_length().is_none() {
            return Err(Failure::Invalid);
        }
        let view = self.heap.create_view(kind, buffer, byte_offset, length)?;
        Ok(self.pooled(view))
    }
}

fn read_packed_array<'h, 'a>(
    heap: &'h JsHeap<'a>,
    input: &mut Reader<'_>,
) -> Result<NewArray<'h, 'a>> {
    match input.u8()? {
        tag::INT32_ARRAY => {
            let numbers = input.counted_chunks::<4>()?;
            let decode = |it| Some(JsLocal::int32(it));
            heap.try_create_int32_array(numbers)
                .map_or_else(|| array_of(heap, &mut numbers.chunks().map(decode)), Ok)
        }
        tag::DOUBLE_ARRAY => {
            let numbers = input.counted_chunks::<8>()?;
            let decode = |it: f64| (!it.is_nan()).then(|| JsLocal::number(it));
            heap.try_create_double_array(numbers)
                .map_or_else(|| array_of(heap, &mut numbers.chunks().map(decode)), Ok)
        }
        _ => {
            let values = input.counted_chunks::<8>()?;
            heap.try_create_array_of_immediates(values).map_or_else(
                || array_of(heap, &mut values.chunks().map(decode_element)),
                Ok,
            )
        }
    }
}

/// As [`JsHeap::try_create_array_of_immediates`] does.
fn decode_element<'a>(bits: u64) -> Option<JsLocal<'a>> {
    let value = JSValue::from_encoded(bits as usize);
    Some(match value {
        _ if value.is_empty() => return None,
        _ if let Some(int) = value.get_int32() => JsLocal::int32(int),
        _ if let Some(double) = value.get_double() => JsLocal::number(double),
        _ if let Some(boolean) = value.get_boolean() => JsLocal::boolean(boolean),
        _ if value.is_null() => JsLocal::NULL,
        _ => JsLocal::UNDEFINED,
    })
}

/// `None` is a hole.
#[cold]
fn array_of<'h, 'a>(
    heap: &'h JsHeap<'a>,
    elements: &mut dyn ExactSizeIterator<Item = Option<JsLocal<'a>>>,
) -> Result<NewArray<'h, 'a>> {
    let array = heap.create_array_of_holes(elements.len() as u32, ArrayStorage::Undecided)?;
    for (element, index) in elements.zip(0..) {
        if let Some(element) = element {
            array.put_element(heap, index, element)?;
        }
    }
    Ok(array)
}

fn may_be_index(name: Text<'_>) -> bool {
    let digits = name.bytes;
    name.encoding == TextEncoding::Latin1
        && (1..=10).contains(&digits.len())
        && digits.iter().all(u8::is_ascii_digit)
}

/// Follows the transitions of the engine.
#[inline]
fn existing_shape<'a, 'n>(
    heap: &JsHeap<'a>,
    count: usize,
    mut names: impl Iterator<Item = Text<'n>>,
) -> Option<Shape<'a>> {
    let shape = names.try_fold(heap.empty_shape(count)?, |shape, name| {
        let name = Some(name).filter(|it| it.bytes.len() <= MAX_SHORT_NAME)?;
        match name.encoding {
            TextEncoding::Latin1 => shape.existing_with_latin1(heap, name.bytes),
            TextEncoding::Utf16 => {
                shape.existing_with_utf16(heap, name.utf16_in(&mut Aligned::new()))
            }
        }
    });
    shape.filter(|&it| it.slot_count() == count)
}

/// Takes them from the start of `bytes`, up to the first that is invalid.
#[inline]
fn take_names<'b, 'i>(bytes: &'b mut &'i [u8], count: u32) -> impl Iterator<Item = Text<'i>> + 'b {
    (0..count).map_while(move |_| {
        let name;
        (name, *bytes) = format::split_text(bytes)?;
        Some(name)
    })
}

/// It has fewer slots if a name came twice, or was that of an element.
fn shape_with<'a>(object: NewObject<'_, 'a>, count: usize) -> Option<Shape<'a>> {
    let shape = object.shape();
    shape.filter(|&it| it.slot_count() == count)
}
