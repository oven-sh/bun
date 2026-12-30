use core::ops::Range;

use bun_core::fmt::ItoaBuf;
use bun_core::{EncodedSlice, SharedString, WTFString, WTFStringImplStruct};

use super::format::{
    self, Allocation, MAX_DEPTH, NON_INDEX_PROPERTIES, TERMINATOR, Tagged, Text, Writer, tag,
};
use super::message::{Attachment, Attachments, Transferred, check_again, each_in};
use super::names::{Mark, Name, Names};
use super::table::{Addresses, Hash, Identities, IndexTable, RecentAddresses};
use super::transferable::{self, CLONEABLE, Transferable};
use super::value::{Class, Kind};
use super::{
    Context, Failure, LONG_STRING, MAX_NESTED_CALLS, Purpose, Result, STEPS_PER_POLL, crypto_key,
    poll,
};
use crate::bindgen::{
    BufferSource, Collection, DirectValue, JsHeap, JsHidden, JsLocal, JsScope, JsWrapper,
    OrdinaryElements,
};
use crate::crypto_key::KeyType;
use crate::generated_bindgen::message_port::js_MessageChannel;
use crate::js_array::Elements;
use crate::js_final_object::{InlineSlots, Listing, OwnProperty, Structure};
use crate::js_map::JSMapOrSetIterator;
use crate::js_object::SparseIndices;
use crate::js_string::TextEncoding;
use crate::webcore::{DOMException, MessageChannel, MessagePortRef, QuotaExceededError};
use crate::webcore_types::serializable;
use crate::{
    BuiltinName, ErrorInstance, GetterSetter, JSArray, JSArrayBuffer, JSArrayBufferView, JSBigInt,
    JSCompiledObject, JSFinalObject, JSObject, JSString, JSValue, MarkedList, Strong,
};

/// In bytes. The receiver of a message takes over the copy of such a buffer.
const LARGE_BUFFER: u64 = 2048;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Dialect {
    /// What other versions of Bun read.
    Wire,
    Message,
}

#[derive(Default)]
pub(super) struct Scratch {
    allocation: Allocation,
    allocation_for_key: Allocation,
    strings: Strings,
    graph: Graph,
    lists: Lists,
}

#[derive(Default)]
struct Strings {
    pool: Pool,
    /// The index in `pool` or the number for `SAME_TEXT`.
    recent: RecentAddresses,
    /// The lowest bit is set for one that is in `pool`. The others have been copied.
    long: Addresses,
    /// By the number in `long`, the index in `pool` or in the attachments.
    long_places: Vec<u32>,
    /// What keeps the addresses in `long` from being reused.
    retained: Vec<WTFString>,
    /// Of the attachments that are copies, by their characters.
    copies: IndexTable,
    /// Their hashes and indices.
    copied: Vec<(u32, u32)>,
}

#[derive(Default)]
struct Graph {
    identities: Identities,
    /// Of the typed arrays without an `ArrayBuffer`, the number that it would have.
    absent_buffers: Vec<u32>,
}

#[derive(Default)]
struct Lists {
    frames: Vec<Frame>,
    names: [Names; 2],
    known: KnownStructures,
    /// A stack.
    sparse: Vec<Sparse>,
}

/// An array with elements in a hash table.
struct Sparse {
    /// Its number.
    array: u32,
    /// Of their indices, which are the last in `names[TEMPORARY].indices`.
    start: u32,
    /// The epoch that they are from.
    listed_in: Option<u32>,
    /// Set while they are from before the first element, and the array has not been seen with other sizes.
    initial_sizes: Option<Sizes>,
    /// What it has taken to do without them.
    steps: u64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Sizes {
    vector: u32,
    table: u32,
}

impl Sizes {
    fn of(array: JsLocal<'_, JSArray>) -> Self {
        Self {
            vector: array.vector_length(),
            table: array.upcast::<OrdinaryElements>().sparse_element_count(),
        }
    }
}

/// For `known`.
const OF_KNOWN: usize = 0;
/// A stack.
const TEMPORARY: usize = 1;

/// What this call has read from structures.
#[derive(Default)]
struct KnownStructures {
    by_id: IndexTable,
    /// Some ids, and their indices in `list`.
    recent: [(u32, u32); 16],
    list: Vec<Known>,
}

struct Known {
    id: u32,
    /// In `names[OF_KNOWN]`.
    names: Range<u32>,
    /// The number of its `NEW_SHAPE`.
    shape: Option<u32>,
}

impl KnownStructures {
    #[inline]
    fn recent(&mut self, id: u32) -> &mut (u32, u32) {
        &mut self.recent[(id.wrapping_mul(0x9E37_79B9) >> 28) as usize]
    }

    #[inline]
    fn find_among_recent(&mut self, id: u32) -> Option<u32> {
        let (recent, index) = *self.recent(id);
        (recent == id).then_some(index)
    }

    fn find(&self, id: u32) -> Option<u32> {
        let is_it = |index| self.list[index as usize].id == id;
        self.by_id.find(Hash::of_number(id.into()), is_it)
    }

    fn push(&mut self, known: Known) -> u32 {
        if self.by_id.is_full() {
            let hashes = self.list.iter().map(|it| Hash::of_number(it.id.into()));
            self.by_id.grow(self.list.len(), hashes.zip(0..));
        }
        let index = self.list.len() as u32;
        self.by_id.insert(Hash::of_number(known.id.into()), index);
        self.list.push(known);
        index
    }

    fn clear(&mut self) {
        self.by_id.clear();
        self.recent = Default::default();
        self.list.clear();
    }
}

impl Lists {
    const MAX_KNOWN: usize = 1 << 14;

    /// A structure counts as four names.
    #[inline]
    fn known_count(&self) -> usize {
        self.names[OF_KNOWN].entries.len() + 4 * self.known.list.len()
    }
}

impl Scratch {
    #[inline]
    fn finish(&mut self, object_count: usize, has_failed: bool) {
        let (strings, [of_known, temporary]) = (&mut self.strings, &mut self.lists.names);
        let lengths = object_count
            | of_known.entries.capacity()
            | strings.pool.strings.len()
            | strings.long_places.len()
            | strings.copied.len()
            | temporary.entries.capacity()
            | temporary.indices.capacity();
        if lengths > super::MAX_KEPT_ITEMS {
            return self.free();
        }
        strings.pool.clear();
        strings.recent.clear();
        if strings.long_places.len() | strings.copied.len() != 0 {
            strings.long.clear();
            strings.long_places.clear();
            strings.retained.clear();
            strings.copies.clear();
            strings.copied.clear();
        }
        self.graph.identities.clear();
        self.graph.absent_buffers.clear();
        if !self.lists.known.list.is_empty() {
            self.lists.known.clear();
        }
        of_known.clear();
        if has_failed {
            self.lists.frames.clear();
            self.lists.sparse.clear();
            temporary.clear();
        }
    }

    #[cold]
    fn free(&mut self) {
        let allocation = core::mem::take(&mut self.allocation);
        *self = Self {
            allocation,
            ..Self::default()
        };
    }
}

/// The strings that `STRING_POOL` refers to.
struct Pool {
    table: IndexTable,
    strings: Vec<Pooled>,
    index_width: usize,
    seeds: [u64; 2],
}

/// A string that has been written.
#[derive(Clone, Copy)]
struct Pooled {
    start: u32,
    header: u32,
    hash: u32,
}

/// How many bytes come before the characters.
const AS_NAME: usize = 4;
const AS_VALUE: usize = 5;

impl Default for Pool {
    fn default() -> Self {
        Self {
            table: IndexTable::default(),
            strings: Vec::new(),
            index_width: 1,
            seeds: [bun_core::fast_random(), bun_core::fast_random()],
        }
    }
}

fn is_same_text(a: Text<'_>, b: Text<'_>) -> bool {
    if a.encoding == b.encoding {
        return a.bytes == b.bytes;
    }
    let (narrow, wide) = match a.encoding {
        TextEncoding::Latin1 => (a, b),
        TextEncoding::Utf16 => (b, a),
    };
    let wide = wide.bytes.as_chunks().0.iter();
    wide.copied().eq(narrow.bytes.iter().map(|&it| [it, 0]))
}

impl Pooled {
    #[inline]
    fn text(self, writer: &Writer) -> Option<Text<'_>> {
        let rest = writer.written().get(self.start as usize..)?;
        let bytes = rest.get(..format::byte_length(self.header))?;
        Some(Text::new(bytes, format::encoding_in_header(self.header)))
    }

    #[inline(never)]
    fn is(self, writer: &Writer, text: Text<'_>) -> bool {
        self.text(writer).is_some_and(|it| is_same_text(it, text))
    }

    #[cold]
    fn is_wide_form_of(self, writer: &Writer, packed: u128, length: usize) -> bool {
        self.is(
            writer,
            Text::new(&packed.to_le_bytes()[..length], TextEncoding::Latin1),
        )
    }
}

impl Pool {
    #[inline]
    fn clear(&mut self) {
        self.table.clear();
        self.strings.clear();
        self.index_width = 1;
    }

    #[inline]
    fn refer_to<const AS: usize>(&self, writer: &mut Writer, index: u32) {
        match AS {
            AS_NAME => writer.pooled_string(index, self.index_width),
            _ => writer.pooled_string_value(index, self.index_width),
        }
    }

    /// Refers to it if it has been written. If not, it has the next index, and [`add`](Self::add) is due.
    #[inline]
    fn find<const AS: usize>(
        &mut self,
        writer: &mut Writer,
        hash: u32,
        is_it: impl Fn(Pooled, &Writer) -> bool,
    ) -> Option<u32> {
        if self.table.is_full() && !self.make_room(writer) {
            return Some(0);
        }
        let next = self.strings.len() as u32;
        let is_it = |index| is_it(self.strings[index as usize], writer) || writer.has_failed;
        let index = (self.table).find_or_insert(Hash::of_hash(hash), next, is_it)?;
        self.refer_to::<AS>(writer, index);
        Some(index)
    }

    #[cold]
    fn make_room(&mut self, writer: &mut Writer) -> bool {
        let (count, strings) = (self.strings.len(), &mut self.strings);
        let hashes = strings.iter().map(|it| Hash::of_hash(it.hash));
        writer.has_failed = writer.has_failed
            || !(self.table.try_grow(count, hashes.zip(0..)))
                .is_ok_and(|room| strings.try_reserve(room - count).is_ok());
        if writer.has_failed {
            // It counts as full.
            self.table = IndexTable::default();
        }
        !writer.has_failed
    }

    /// Its index, and what to write before the characters.
    #[inline]
    fn add<const AS: usize>(&mut self, writer: &Writer, header: u32, hash: u32) -> (u32, u64) {
        let index = self.strings.len();
        self.strings.push(Pooled {
            start: (writer.len() + AS) as u32,
            header,
            hash,
        });
        if index as u8 == u8::MAX {
            self.index_width = format::index_width(index + 1);
        }
        let header = match AS {
            AS_NAME => u64::from(header),
            _ => u64::from(header) << 8 | u64::from(tag::STRING),
        };
        (index as u32, header)
    }

    #[inline]
    fn hash_short(&self, packed: u128, length: usize) -> u32 {
        (format::fold(packed, self.seeds) as u32).wrapping_add(length as u32)
    }

    #[inline]
    fn mix(&self, engine_hash: u32) -> u32 {
        ((u64::from(engine_hash) ^ self.seeds[0]).wrapping_mul(self.seeds[1] | 1) >> 32) as u32
    }

    /// Of what has been through `pack`.
    #[inline]
    fn short_latin1<const AS: usize>(
        &mut self,
        writer: &mut Writer,
        packed: u128,
        length: usize,
    ) -> u32 {
        let (header, hash) = (
            length as u32 | format::IS_8BIT,
            self.hash_short(packed, length),
        );
        let is_it = |it: Pooled, writer: &Writer| match it.header == header {
            true => writer.pack(it.start as usize, length) == Some(packed),
            false => it.is_wide_form_of(writer, packed, length),
        };
        if let Some(index) = self.find::<AS>(writer, hash, is_it) {
            return index;
        }
        let (index, header) = self.add::<AS>(writer, header, hash);
        writer.packed::<AS>(header, packed, length);
        index
    }

    /// `narrow` gives its code units if it is UTF-16 that is to be written as Latin-1.
    #[inline(never)]
    fn other_text<'t, const AS: usize>(
        &mut self,
        writer: &mut Writer,
        text: Text<'_>,
        engine_hash: impl FnOnce() -> u32,
        narrow: impl FnOnce() -> Option<&'t [u16]>,
    ) -> u32 {
        let units: &[[u8; 2]] = text.bytes.as_chunks().0;
        let hash = if text.encoding == TextEncoding::Utf16
            && units.len() <= 16
            && units.iter().all(|it| it[1] == 0)
        {
            let packed = (units.iter().rev()).fold(0, |packed, it| packed << 8 | u128::from(it[0]));
            self.hash_short(packed, units.len())
        } else {
            self.mix(engine_hash())
        };
        if let Some(index) = self.find::<AS>(writer, hash, |it, writer| it.is(writer, text)) {
            return index;
        }
        writer.has_failed |= !format::is_inline(format::text_header(text));
        if let Some(units) = narrow() {
            let (index, header) =
                self.add::<AS>(writer, units.len() as u32 | format::IS_8BIT, hash);
            writer.narrowed_with_header::<AS>(header, units);
            return index;
        }
        let (index, header) = self.add::<AS>(writer, format::text_header(text), hash);
        writer.with_header::<AS>(header, text.bytes);
        index
    }

    #[inline]
    fn string<const AS: usize>(
        &mut self,
        writer: &mut Writer,
        string: &WTFStringImplStruct,
        dialect: Dialect,
    ) -> u32 {
        let text = Text::of(string);
        if text.encoding == TextEncoding::Latin1 && text.bytes.len() <= 16 {
            return self.short_latin1::<AS>(
                writer,
                format::pack(text.bytes.into()),
                text.bytes.len(),
            );
        }
        let narrow = || {
            let may_narrow = dialect == Dialect::Wire && text.encoding == TextEncoding::Utf16;
            let units = may_narrow.then(|| string.utf16_slice())?;
            EncodedSlice::utf16(units).is_latin1().then_some(units)
        };
        self.other_text::<AS>(writer, text, || string.hash(), narrow)
    }

    #[inline(never)]
    fn value(&mut self, writer: &mut Writer, it: &WTFStringImplStruct) -> u32 {
        self.string::<AS_VALUE>(writer, it, Dialect::Wire)
    }
}

struct Frame {
    /// Its number.
    object: u32,
    members: Members,
}

enum Members {
    Elements(Range<u32>),
    DenseElements(Range<u32>),
    Entries { end_tag: u8, holds_value: bool },
    Properties(Properties),
}

struct Properties {
    /// In `names[TEMPORARY].indices`.
    indices: Range<u32>,
    names: Range<u32>,
    source: Source,
    /// The names have been written.
    is_shaped: bool,
    /// When `source` was last known to be right.
    epoch: u32,
    lengths_before: Lengths,
}

#[derive(Clone, Copy)]
enum Source {
    /// With this index in `known`.
    SlotsOfStructure(u32),
    SlotsOfObject,
    Held,
    Found,
    Lookup {
        list: u8,
    },
}

impl Source {
    #[inline]
    fn list(self) -> usize {
        match self {
            Self::SlotsOfStructure(_) => OF_KNOWN,
            Self::SlotsOfObject | Self::Held | Self::Found => TEMPORARY,
            Self::Lookup { list } => list.into(),
        }
    }
}

#[derive(Clone, Copy)]
struct Lengths {
    names: Mark,
    held: u32,
}

impl Lengths {
    /// For what has added nothing to the lists.
    const UNCHANGED: Self = Self {
        names: Mark::END,
        held: u32::MAX,
    };
}

/// The only way to run JavaScript.
struct World<'s, 'a> {
    cx: &'s mut JsScope<'a>,
    /// How many times it may have run.
    epoch: u32,
    objects: MarkedList<'s, JsLocal<'a, JSObject>>,
    graph: &'s mut Graph,
}

impl<'a> World<'_, 'a> {
    #[inline]
    fn heap(&self) -> &JsHeap<'a> {
        &self.cx.heap
    }

    #[inline]
    fn script(&mut self) -> Result<&mut JsScope<'a>> {
        self.epoch = self.epoch.checked_add(1).ok_or(Failure::Unspecified)?;
        if !self.graph.absent_buffers.is_empty() {
            self.create_absent_buffers()?;
        }
        Ok(self.cx)
    }

    /// Script could get at them, and put them in what is still to be written.
    #[cold]
    fn create_absent_buffers(&mut self) -> Result<()> {
        for index in self.graph.absent_buffers.drain(..) {
            if let Some(Kind::View(view)) = self.objects.get(index as usize + 1).map(Kind::of) {
                let buffer = view.buffer(self.cx)?;
                (self.graph.identities).fill(self.objects, index, buffer.upcast());
            }
        }
        Ok(())
    }

    #[inline]
    fn object(&self, index: u32) -> JsLocal<'a, JSObject> {
        self.objects.get(index as usize).unwrap()
    }
}

struct Output<'s, 'a> {
    writer: Writer,
    allocation_for_key: &'s mut Allocation,
    dialect: Dialect,
    strings: &'s mut Strings,
    /// What keeps the addresses in `strings.recent` from being reused.
    recent: MarkedList<'s, JsLocal<'a, JSString>>,
    attachments: &'s mut Attachments,
}

struct Serializer<'s, 'a> {
    out: Output<'s, 'a>,
    world: World<'s, 'a>,
    purpose: Purpose,
    /// How many containers are open.
    depth: u32,
    suspend_at_depth: u32,
    shape_count: u32,
    transferred: Option<&'s Transferred<'s, 'a>>,
    cloned_by_script: Option<Box<ClonedByScript>>,
    held: MarkedList<'s, DirectValue<'a>>,
    entries: MarkedList<'s, JsLocal<'a, JSMapOrSetIterator>>,
    /// What keeps the ids in `lists.known` from being reused.
    structures: MarkedList<'s, JsHidden<'a, Structure>>,
    lists: &'s mut Lists,
}

/// Their indices come after those of `Transferred::transferables`.
#[derive(Default)]
struct ClonedByScript {
    addresses: Addresses,
    objects: Vec<Strong>,
}

pub(super) struct Request<'r, 'a> {
    pub(super) purpose: Purpose,
    pub(super) dialect: Dialect,
    pub(super) has_version: bool,
    pub(super) transferred: Option<&'r Transferred<'r, 'a>>,
    pub(super) attachments: &'r mut Attachments,
}

/// `finish` gets the bytes.
#[inline]
pub(super) fn serialize<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    request: Request<'_, 'a>,
    finish: &mut dyn FnMut(&mut Writer),
) -> Result<()> {
    let Request {
        purpose,
        dialect,
        has_version,
        transferred,
        attachments,
    } = request;
    let kept = &super::Scratch::get().serializer;
    let mut scratch = kept.take()?;
    let mut writer = Writer::new(&mut scratch.allocation);
    if has_version {
        writer.u32(format::VERSION);
    }
    let result = Rooted::scope(|rooted| {
        let mut serializer = Serializer {
            out: Output {
                writer,
                allocation_for_key: &mut scratch.allocation_for_key,
                dialect,
                strings: &mut scratch.strings,
                recent: rooted.recent,
                attachments,
            },
            world: World {
                cx,
                epoch: 0,
                objects: rooted.objects,
                graph: &mut scratch.graph,
            },
            purpose,
            depth: 0,
            suspend_at_depth: MAX_NESTED_CALLS,
            shape_count: 0,
            transferred,
            cloned_by_script: None,
            held: rooted.held,
            entries: rooted.entries,
            structures: rooted.structures,
            lists: &mut scratch.lists,
        };
        let mut result = serializer.run(value);
        if result.is_ok()
            && (serializer.listed_transferable_count() != 0
                || serializer.cloned_by_script.is_some())
        {
            result = serializer.transferables_data();
        }
        let result = result.map(|()| finish(&mut serializer.out.writer));
        serializer.out.writer.finish(&mut scratch.allocation);
        scratch.finish(rooted.objects.len(), result.is_err());
        result
    });
    kept.put(scratch);
    result
}

struct Rooted<'s, 'a> {
    objects: MarkedList<'s, JsLocal<'a, JSObject>>,
    held: MarkedList<'s, DirectValue<'a>>,
    entries: MarkedList<'s, JsLocal<'a, JSMapOrSetIterator>>,
    recent: MarkedList<'s, JsLocal<'a, JSString>>,
    structures: MarkedList<'s, JsHidden<'a, Structure>>,
}

impl<'a> Rooted<'_, 'a> {
    #[inline]
    fn scope<R>(f: impl FnOnce(Rooted<'_, 'a>) -> R) -> R {
        MarkedList::scope(|objects| {
            MarkedList::scope(|held| {
                MarkedList::scope(|entries| {
                    MarkedList::scope(|recent| {
                        MarkedList::scope(|structures| {
                            f(Rooted {
                                objects,
                                held,
                                entries,
                                recent,
                                structures,
                            })
                        })
                    })
                })
            })
        })
    }
}

/// The length, if it is an immediate value or a short string, and there is room.
#[inline]
pub(super) fn write_simple_value<'a>(
    heap: &JsHeap<'a>,
    value: Kind<'a>,
    to: &mut [u8],
) -> Option<usize> {
    match value {
        Kind::Immediate(value) => {
            let value = Tagged::immediate(value.to_js());
            value.write_to(to.first_chunk_mut()?);
            Some(value.length)
        }
        Kind::String(string) => {
            let characters = string.resolved(heap)?;
            let bytes = characters.byte_slice();
            let (header, rest) = to.split_first_chunk_mut()?;
            match rest.first_chunk_mut() {
                Some(place) if bytes.len() <= 16 => {
                    *place = format::pack(bytes.into()).to_le_bytes()
                }
                _ => rest.get_mut(..bytes.len())?.copy_from_slice(bytes),
            }
            *header = short_string_header(&characters);
            Some(2 + bytes.len())
        }
        _ => None,
    }
}

/// All of a message. False unless each slot has an enumerable property with a simple value, in order.
#[inline(never)]
pub(super) fn write_flat_object<'a, const N: usize>(
    heap: &JsHeap<'a>,
    object: JsLocal<'a, JSFinalObject>,
    to: &mut [u8; N],
) -> bool {
    const { assert!(N < LONG_STRING) };
    let slots = InlineSlots::of(object);
    if !slots.are_all()
        || object.listing() != Listing::OfStructure
        || object.upcast::<OrdinaryElements>().has_elements()
    {
        return false;
    }
    let count = slots.range().len();
    if count == 0 {
        to[0] = tag::OBJECT;
        to[1..5].copy_from_slice(&TERMINATOR.to_le_bytes());
        return true;
    }
    let (mut values, mut length) = ([0; N], 0);
    for slot in slots.range() {
        match write_simple_value(heap, Kind::of(slots.get(slot)), &mut values[length..]) {
            Some(written) if 2 + 5 * count + length + written <= N => length += written,
            _ => return false,
        }
    }
    let write = |all: &[OwnProperty<'_>]| {
        (all.len() == count).then_some(())?;
        let (header, mut rest) = to.split_first_chunk_mut()?;
        *header = [tag::FLAT_OBJECT, count as u8];
        for (property, slot) in all.iter().zip(0..) {
            let (name, room);
            name = Text::of(property.name);
            (room, rest) = rest.split_at_mut_checked(4 + name.bytes.len())?;
            room[..4].copy_from_slice(&format::text_header(name).to_le_bytes());
            room[4..].copy_from_slice(name.bytes);
            (property.slot == slot).then_some(())?;
        }
        rest.get_mut(..length)?.copy_from_slice(&values[..length]);
        Some(())
    };
    matches!(object.with_enumerable_slots(heap, write), Ok(Some(())))
}

/// With their indices, up to the first cell. Returns the index of what is next.
fn immediates_as_elements(writer: &mut Writer, elements: Elements<'_>, start: u32) -> u32 {
    #[inline]
    fn each(
        writer: &mut Writer,
        all: &[u64],
        start: u32,
        is_hole: impl Fn(u64) -> bool,
        encode: impl Fn(u64) -> Option<Tagged>,
    ) -> u32 {
        const MAX_ELEMENT_LENGTH: usize = 13;
        for (chunk, first_index) in all.chunks(256).zip((start..).step_by(256)) {
            let Some(room) = writer.room(chunk.len() * MAX_ELEMENT_LENGTH) else {
                return first_index;
            };
            let mut length = 0;
            for (&element, index) in chunk.iter().zip(first_index..) {
                let Some(value) = encode(element) else {
                    writer.advance(length);
                    return index;
                };
                let place: &mut [u8; MAX_ELEMENT_LENGTH] =
                    room[length..].first_chunk_mut().unwrap();
                let [a, b, c, d, place_of_value @ ..] = place;
                [*a, *b, *c, *d] = index.to_le_bytes();
                value.write_to(place_of_value);
                length += if is_hole(element) {
                    0
                } else {
                    4 + value.length
                };
            }
            writer.advance(length);
        }
        start + all.len() as u32
    }
    match elements {
        Elements::Int32(all) => each(
            writer,
            all,
            start,
            |it| it == 0,
            |it| Some(Tagged::int32(it as i32)),
        ),
        Elements::Double(all) => each(
            writer,
            all,
            start,
            |it| f64::from_bits(it).is_nan(),
            |it| Some(Tagged::new(tag::DOUBLE, it, 8)),
        ),
        Elements::Values(all) => each(
            writer,
            all,
            start,
            |it| it == 0,
            |it| (!encodes_cell(it)).then(|| Tagged::immediate(JSValue::from_encoded(it as usize))),
        ),
    }
}

/// For [`Elements::Values`].
#[inline]
fn encodes_cell(value: u64) -> bool {
    JSValue::from_encoded(value as usize).is_cell()
}

/// A guess.
#[inline]
fn is_mostly_holes(elements: Elements<'_>) -> bool {
    let all = elements.bits();
    let is_hole = |&&it: &&u64| match elements {
        Elements::Double(_) => f64::from_bits(it).is_nan(),
        _ => it == 0,
    };
    all.len() >= 1024 && all.iter().step_by(all.len() / 16).filter(is_hole).count() > 8
}

/// Of [`Elements::Int32`], as many as fit. False if there is a hole.
#[inline]
fn pack_int32(elements: &[u64], to: &mut [u8]) -> bool {
    let mut common_bits = u64::MAX;
    for (place, &element) in to.as_chunks_mut().0.iter_mut().zip(elements) {
        *place = (element as u32).to_le_bytes();
        common_bits &= element;
    }
    common_bits != 0
}

/// All of a message. False unless there is nothing but some numbers.
#[inline(never)]
pub(super) fn write_short_array<'a>(
    heap: &JsHeap<'a>,
    array: JsLocal<'a, JSArray>,
    to: &mut [u8],
) -> bool {
    let ([tag, length @ ..], to): (&mut [u8; 5], _) = to.split_first_chunk_mut().unwrap();
    *length = array.length().to_le_bytes();
    let write = |elements: Elements<'_>| match elements {
        Elements::Int32(all) if all.len() <= to.len() / 4 => {
            *tag = tag::INT32_ARRAY;
            pack_int32(all, to)
        }
        Elements::Double(all) if all.len() <= to.len() / 8 => {
            *tag = tag::DOUBLE_ARRAY;
            to[..all.len() * 8].copy_from_slice(bun_core::slice_as_bytes(all));
            true
        }
        _ => false,
    };
    !array.upcast::<Collection>().may_have_enumerable_names()
        && array.with_elements(heap, write) == Some(true)
}

/// False, with nothing written, if they cannot be.
fn pack_elements(writer: &mut Writer, elements: Elements<'_>) -> bool {
    match elements {
        Elements::Int32(elements) => {
            let start = writer.len();
            writer.tagged_u32(tag::INT32_ARRAY, elements.len() as u32);
            writer.expect(elements.len() * 4);
            for chunk in elements.chunks(1024) {
                let Some(room) = writer.room(chunk.len() * 4) else {
                    break;
                };
                if !pack_int32(chunk, room) {
                    writer.truncate(start);
                    return pack_elements(writer, Elements::Values(elements));
                }
                writer.advance(chunk.len() * 4);
            }
        }
        Elements::Double(elements) => {
            writer.tagged_u32(tag::DOUBLE_ARRAY, elements.len() as u32);
            writer.slice(bun_core::slice_as_bytes(elements));
        }
        Elements::Values(elements) => {
            let has_cell =
                |chunk: &[u64]| (chunk.iter()).fold(false, |found, &it| found | encodes_cell(it));
            if elements.first().copied().is_some_and(encodes_cell)
                || elements.chunks(16).any(has_cell)
            {
                return false;
            }
            writer.tagged_u32(tag::IMMEDIATE_ARRAY, elements.len() as u32);
            writer.slice(bun_core::slice_as_bytes(elements));
        }
    }
    true
}

/// Of a string that is shorter than `LONG_STRING`.
#[inline]
pub(super) fn short_string_header(string: &WTFStringImplStruct) -> [u8; 2] {
    let tag = tag::LATIN1 + u8::from(!string.is_8bit());
    [tag, string.byte_length() as u8]
}

#[inline]
fn poll_at_name(heap: &JsHeap<'_>, name: &Name, index: u32) -> Result<()> {
    poll(heap, if name.is_long() { u32::MAX } else { index })
}

fn address_of(string: &WTFStringImplStruct) -> usize {
    core::ptr::from_ref(string).addr()
}

impl<'a> Output<'_, 'a> {
    /// False, with nothing written, if it is neither an immediate value nor a string.
    #[inline]
    fn simple_value(&mut self, world: &World<'_, 'a>, value: JsLocal<'a>) -> Result<bool> {
        match Kind::of(value) {
            Kind::Immediate(value) => self.writer.tagged(Tagged::immediate(value.to_js())),
            Kind::String(string) => self.string(world, string)?,
            _ => return Ok(false),
        }
        Ok(true)
    }

    #[inline(never)]
    fn string(&mut self, world: &World<'_, 'a>, string: JsLocal<'a, JSString>) -> Result<()> {
        let heap = world.heap();
        let characters = string.resolve(heap)?;
        let (bytes, writer) = (characters.byte_slice(), &mut self.writer);
        // JavaScript can give a string other memory for its characters.
        let Strings { pool, recent, .. } = &mut *self.strings;
        let is_short = (1..LONG_STRING).contains(&bytes.len());
        if !is_short && (self.dialect == Dialect::Wire || bytes.is_empty())
            || world.epoch != 0
            || recent.is_worn_out()
        {
            return self.uncommon_string(heap, &characters);
        }
        match (self.dialect, recent.find_or_insert(address_of(&characters))) {
            (Dialect::Message, Ok(number)) => writer.tagged_u32(tag::SAME_TEXT, number),
            (Dialect::Message, Err(number)) => {
                *number = self.recent.len() as u32;
                self.recent.push(string);
                if !is_short {
                    return self.attached_text(heap, &characters);
                }
                let header = u16::from_le_bytes(short_string_header(&characters));
                writer.with_header::<2>(header.into(), bytes);
            }
            (Dialect::Wire, Ok(index)) => pool.refer_to::<AS_VALUE>(writer, index),
            (Dialect::Wire, Err(index)) => {
                self.recent.push(string);
                *index = pool.value(writer, &characters);
            }
        }
        Ok(())
    }

    #[inline(never)]
    fn attached_text(&mut self, heap: &JsHeap<'a>, string: &WTFStringImplStruct) -> Result<()> {
        let place = self.attach_string(heap, string);
        self.writer.tagged_u32(tag::ATTACHED_TEXT, place);
        Ok(heap.check_termination()?)
    }

    #[inline(never)]
    fn uncommon_string(&mut self, heap: &JsHeap<'a>, string: &WTFStringImplStruct) -> Result<()> {
        if string.byte_length() == 0 {
            self.writer.u8(tag::EMPTY_STRING);
        } else {
            self.writer.u8(tag::STRING);
            self.untagged_string(heap, string);
        }
        Ok(heap.check_termination()?)
    }

    fn untagged_string(&mut self, heap: &JsHeap<'a>, string: &WTFStringImplStruct) {
        if string.byte_length() < LONG_STRING {
            (self.strings.pool).string::<AS_NAME>(&mut self.writer, string, self.dialect);
        } else if self.dialect == Dialect::Wire {
            self.long_pooled_string(string);
        } else {
            self.writer.u32(format::ATTACHED_STRING);
            let place = self.attach_string(heap, string);
            self.writer.u32(place);
        }
    }

    /// The index of a new attachment.
    #[inline]
    fn attach_shared(&mut self, string: Option<SharedString>) -> u32 {
        self.writer.has_failed |= string.is_none();
        (self.attachments).push(string.map_or(Attachment::Nothing, Attachment::String));
        self.attachments.len() as u32 - 1
    }

    /// Its characters are only read the first time.
    fn attach_string(&mut self, heap: &JsHeap<'a>, string: &WTFStringImplStruct) -> u32 {
        if let shared @ Some(_) = heap.share_string_in_place(string) {
            return self.attach_shared(shared);
        }
        if let Some(number) = self.strings.long.find_or_push(address_of(string)) {
            let place = self.strings.long_places[number as usize];
            let again = self.attachments[place as usize].string().cloned();
            return self.attach_shared(again);
        }
        self.strings.retained.push(string.into());
        let copy = self.copy_for_next_attachment(string);
        let place = self.attach_shared(copy);
        self.strings.long_places.push(place);
        place
    }

    #[inline(never)]
    fn copy_for_next_attachment(&mut self, string: &WTFStringImplStruct) -> Option<SharedString> {
        let (strings, attachments) = (&mut *self.strings, &*self.attachments);
        if self.writer.has_failed {
            return None;
        }
        let copy = SharedString::try_copy(string)?;
        if strings.copies.is_full() {
            let items = (strings.copied.iter()).map(|&(hash, place)| (Hash::of_hash(hash), place));
            strings.copies.grow(strings.copied.len(), items);
        }
        let (hash, next) = (strings.pool.mix(copy.hash()), attachments.len() as u32);
        let at = |place| attachments[place as usize].string();
        let is_it = |place| at(place).is_some_and(|it| is_same_text(Text::of(it), Text::of(&copy)));
        if let Some(place) = (strings.copies).find_or_insert(Hash::of_hash(hash), next, is_it) {
            return at(place).cloned();
        }
        strings.copied.push((hash, next));
        Some(copy)
    }

    /// Its characters are only read the first time.
    fn long_pooled_string(&mut self, string: &WTFStringImplStruct) -> u32 {
        let (strings, writer) = (&mut *self.strings, &mut self.writer);
        if let Some(number) = strings.long.find_or_push(address_of(string) | 1) {
            let index = strings.long_places[number as usize];
            strings.pool.refer_to::<AS_NAME>(writer, index);
            return index;
        }
        let index = (strings.pool).string::<AS_NAME>(writer, string, self.dialect);
        strings.long_places.push(index);
        strings.retained.push(string.into());
        index
    }

    fn owned_string(&mut self, heap: &JsHeap<'a>, string: bun_core::String) {
        match string.into_wtf() {
            Some(string) => self.untagged_string(heap, &string),
            None => self.short_latin1(&[]),
        }
    }

    fn nullable_string(&mut self, heap: &JsHeap<'a>, string: Option<bun_core::String>) {
        self.writer.boolean(string.is_none());
        if let Some(string) = string {
            self.owned_string(heap, string);
        }
    }

    #[inline(never)]
    fn short_latin1(&mut self, characters: &[u8]) {
        let (packed, length) = (format::pack(characters.into()), characters.len());
        (self.strings.pool).short_latin1::<AS_NAME>(&mut self.writer, packed, length);
    }

    #[inline]
    fn name(&mut self, names: &mut Names, index: u32) {
        match names.entries[index as usize].note {
            u32::MAX => self.new_name(names, index),
            pooled => (self.strings.pool).refer_to::<AS_NAME>(&mut self.writer, pooled),
        }
    }

    #[inline(never)]
    fn new_name(&mut self, names: &mut Names, index: u32) {
        let name = &names.entries[index as usize];
        let (pool, writer) = (&mut self.strings.pool, &mut self.writer);
        names.entries[index as usize].note = if let Some((packed, length)) = name.short_latin1() {
            pool.short_latin1::<AS_NAME>(writer, packed, length)
        } else if let Some(long) = names.long(name) {
            self.long_pooled_string(long)
        } else {
            pool.other_text::<AS_NAME>(writer, names.text(name), || name.hash, || None)
        };
    }

    fn big_int(&mut self, tag: u8, value: JsLocal<'a, JSBigInt>) {
        let writer = &mut self.writer;
        let digits = value.digits();
        writer.u8(tag);
        writer.tagged_u32(value.is_negative().into(), digits.len() as u32);
        digits.for_each(|it| writer.u64(it));
    }

    fn attach(&mut self, tag: u8, attachment: Attachment) {
        self.writer.tagged_u32(tag, self.attachments.len() as u32);
        self.attachments.push(attachment);
    }

    /// A message has a secret apart from its bytes, or all of those would have to be zeroed.
    fn key(&mut self, kind: KeyType, write: impl FnOnce(&mut Writer)) {
        let is_secret = kind != KeyType::Public;
        if !is_secret || self.dialect == Dialect::Wire {
            self.writer.holds_secret |= is_secret;
            return write(&mut self.writer);
        }
        let mut record = Writer::new(self.allocation_for_key);
        record.holds_secret = true;
        write(&mut record);
        self.writer.has_failed |= record.has_failed || !self.writer.can_take(record.len() as u64);
        if !self.writer.has_failed {
            self.writer.count_attached(record.len());
            let key = Box::new(record.take().into());
            self.attach(tag::ATTACHMENT, Attachment::Key(key));
        }
        record.finish(self.allocation_for_key);
    }

    fn empty_object(&mut self) {
        self.writer.tagged_u32(tag::OBJECT, TERMINATOR);
    }
}

impl<'a> Serializer<'_, 'a> {
    #[inline]
    fn run(&mut self, value: JsLocal<'a>) -> Result<()> {
        if let Err(stop) = self.value(Kind::of(value)) {
            self.resume(stop)?;
        }
        if self.out.writer.has_failed {
            return Err(Failure::Unspecified);
        }
        Ok(())
    }

    #[cold]
    fn resume(&mut self, stop: Failure) -> Result<()> {
        let (mut result, mut in_order) = (Err(stop), 0);
        while let Ok(()) | Err(Failure::Suspended) = result {
            // The innermost call was the first to return.
            self.lists.frames[in_order..].reverse();
            let Some(Frame { object, members }) = self.lists.frames.pop() else {
                return Ok(());
            };
            in_order = self.lists.frames.len();
            self.suspend_at_depth = self.depth + MAX_NESTED_CALLS;
            result = self.members(object, members);
        }
        result
    }

    #[inline]
    fn members(&mut self, object: u32, members: Members) -> Result<()> {
        match members {
            Members::Properties(properties) => self.properties(object, properties),
            Members::Elements(range) => self.elements(object, range),
            Members::DenseElements(range) => self.dense_elements(object, range),
            Members::Entries {
                end_tag,
                holds_value,
            } => self.entries(object, end_tag, holds_value),
        }
    }

    /// Of the object that was recorded last.
    #[inline]
    fn descend(&mut self, members: Members) -> Result<()> {
        let object = self.world.objects.len() as u32 - 1;
        self.depth += 1;
        if self.depth == self.suspend_at_depth {
            return self.interrupt(Failure::Suspended, object, members);
        }
        self.members(object, members)
    }

    #[cold]
    fn interrupt(&mut self, stop: Failure, object: u32, members: Members) -> Result<()> {
        self.lists.frames.push(Frame { object, members });
        Err(stop)
    }

    #[inline]
    fn close(&mut self) {
        self.out.writer.u32(TERMINATOR);
        self.depth -= 1;
    }

    #[inline]
    fn value(&mut self, value: Kind<'a>) -> Result<()> {
        match value {
            Kind::Immediate(value) => {
                self.out.writer.tagged(Tagged::immediate(value.to_js()));
                Ok(())
            }
            Kind::String(string) => self.out.string(&self.world, string),
            Kind::FinalObject(object) => self.final_object(object),
            Kind::Array(array) => self.array(array),
            other => self.uncommon_value(other),
        }
    }

    #[inline(never)]
    fn uncommon_value(&mut self, value: Kind<'a>) -> Result<()> {
        self.world.heap().check_termination()?;
        match value {
            Kind::CompiledObject(object) => return self.compiled_object(object),
            Kind::OtherObject(object) => return self.other_object(object),
            Kind::Map(map) => {
                if self.open(map.upcast(), tag::MAP)? {
                    let entries = map.entries(self.world.heap());
                    return self.descend_into_entries(entries, tag::NON_MAP_PROPERTIES);
                }
            }
            Kind::Set(set) => {
                if self.open(set.upcast(), tag::SET)? {
                    let entries = set.keys(self.world.heap());
                    return self.descend_into_entries(entries, tag::NON_SET_PROPERTIES);
                }
            }
            Kind::Buffer(buffer) => self.buffer(buffer)?,
            Kind::View(view) => self.view(view)?,
            Kind::BigInt(value) => self.out.big_int(tag::BIG_INT, value),
            Kind::RegExp(object) => {
                self.check_cloneable(object.upcast())?;
                if self.record(object.upcast()) {
                    self.out.writer.u8(tag::REG_EXP);
                    self.out.owned_string(self.world.heap(), object.pattern());
                    self.out.short_latin1(object.flags(&mut [0; 16]));
                }
            }
            Kind::Symbol(symbol) => return Err(self.uncloneable(symbol)),
            Kind::Immediate(_) | Kind::String(_) | Kind::FinalObject(_) | Kind::Array(_) => {
                unreachable!()
            }
            Kind::Empty | Kind::Accessor(_) | Kind::CustomAccessor | Kind::OtherCell => {
                self.out.writer.u8(tag::NULL);
            }
        }
        Ok(())
    }

    #[inline]
    fn check_cloneable(&self, object: JsLocal<'a, JSObject>) -> Result<()> {
        if object.is_marked_as_uncloneable(self.world.heap()) {
            return Err(Failure::Uncloneable);
        }
        Ok(())
    }

    #[cold]
    fn uncloneable(&mut self, value: JsLocal<'a>) -> Failure {
        match self.world.cx.describe_as_uncloneable(value) {
            Ok(message) => Failure::throw_data_clone_error(self.world.cx, message),
            Err(error) => error.into(),
        }
    }

    #[inline]
    fn reference(&mut self, index: u32) {
        (self.out.writer).object_reference(index, self.world.objects.len());
    }

    /// False if `object` has been written before: it has been referred to.
    #[inline]
    fn record(&mut self, object: JsLocal<'a, JSObject>) -> bool {
        let world = &mut self.world;
        match world.graph.identities.find_or_push(world.objects, object) {
            Some(index) => {
                self.reference(index);
                false
            }
            None => true,
        }
    }

    /// As [`record`](Self::record), for what has members.
    #[inline]
    fn enter(&mut self, object: JsLocal<'a, JSObject>) -> Result<bool> {
        if self.depth > MAX_DEPTH {
            return Err(Failure::StackOverflow);
        }
        self.world.heap().check_termination()?;
        Ok(self.record(object))
    }

    fn open(&mut self, object: JsLocal<'a, JSObject>, tag: u8) -> Result<bool> {
        self.check_cloneable(object)?;
        let is_new = self.enter(object)?;
        if is_new {
            self.out.writer.u8(tag);
        }
        Ok(is_new)
    }

    // ── objects ──

    #[inline]
    fn lengths(&self) -> Lengths {
        Lengths {
            names: self.lists.names[TEMPORARY].mark(),
            held: self.held.len() as u32,
        }
    }

    #[inline]
    fn properties_since(&self, before: Lengths, names: Range<u32>, source: Source) -> Members {
        Members::Properties(Properties {
            indices: before.names.indices..self.lists.names[TEMPORARY].indices.len() as u32,
            names,
            source,
            is_shaped: false,
            epoch: self.world.epoch,
            lengths_before: before,
        })
    }

    #[inline(never)]
    fn final_object(&mut self, object: JsLocal<'a, JSFinalObject>) -> Result<()> {
        let id = object.structure_id();
        let index = match self.lists.known.find_among_recent(id) {
            Some(index) => index,
            None => match self.look_up_structure(object, id)? {
                Some(index) => index,
                None => return self.object_of_unknown_structure(object),
            },
        };
        if !self.enter(object.upcast())? {
            return Ok(());
        }
        let known = &self.lists.known.list[index as usize];
        let (names, shape) = (known.names.clone(), known.shape);
        if object.upcast::<OrdinaryElements>().has_elements() {
            return self.object_with_elements(object, names, Source::SlotsOfStructure(index));
        }
        if names.is_empty() {
            self.out.empty_object();
            return Ok(());
        }
        if self.out.dialect == Dialect::Message && names.len() <= format::MAX_NAMES_OF_SHAPE {
            match shape {
                Some(shape) => self.out.writer.tagged_u32(tag::OLD_SHAPE, shape),
                None => self.new_shape(index),
            }
            return self.slots::<true, OF_KNOWN>(object, index, names, &Lengths::UNCHANGED);
        }
        self.out.writer.u8(tag::OBJECT);
        self.slots::<false, OF_KNOWN>(object, index, names, &Lengths::UNCHANGED)
    }

    #[inline(never)]
    fn new_shape(&mut self, known: u32) {
        let (known, writer) = (
            &mut self.lists.known.list[known as usize],
            &mut self.out.writer,
        );
        known.shape = Some(self.shape_count);
        self.shape_count += 1;
        writer.slice(&[tag::NEW_SHAPE, known.names.len() as u8]);
        let list = &self.lists.names[OF_KNOWN];
        for name in &list.entries[known.names.start as usize..known.names.end as usize] {
            writer.text(list.text(name));
        }
    }

    /// `None` if what it says is not true of all its objects, or if they are not cloned by their properties.
    #[inline(never)]
    fn look_up_structure(
        &mut self,
        object: JsLocal<'a, JSFinalObject>,
        id: u32,
    ) -> Result<Option<u32>> {
        let index = match self.lists.known.find(id) {
            None => self.learn_structure(object, id)?,
            found => found,
        };
        Ok(index.inspect(|&index| *self.lists.known.recent(id) = (id, index)))
    }

    fn learn_structure(
        &mut self,
        object: JsLocal<'a, JSFinalObject>,
        id: u32,
    ) -> Result<Option<u32>> {
        if object.listing() != Listing::OfStructure
            || self.lists.known_count() > Lists::MAX_KNOWN
            || self.check_cloneable(object.upcast()).is_err()
            || transferable::is_marked(self.world.heap(), object.upcast())
        {
            return Ok(None);
        }
        let list = &mut self.lists.names[OF_KNOWN];
        let before = list.mark();
        let names = list.add_slots_of(self.world.heap(), object)?;
        if list.entries[names.start as usize..]
            .iter()
            .any(Name::is_long)
        {
            list.rewind(before);
            return Ok(None);
        }
        self.structures.push(object.structure());
        let shape = None;
        Ok(Some(self.lists.known.push(Known { id, names, shape })))
    }

    /// As [`properties`](Self::properties), up to the first that is no plain value.
    #[inline(never)]
    fn slots<const IS_SHAPED: bool, const LIST: usize>(
        &mut self,
        object: JsLocal<'a, JSFinalObject>,
        known: u32,
        mut names: Range<u32>,
        before: &Lengths,
    ) -> Result<()> {
        let number = self.world.objects.len() as u32 - 1;
        let (epoch, slots) = (self.world.epoch, InlineSlots::of(object));
        self.depth += 1;
        let mut result = match self.depth == self.suspend_at_depth {
            true => Err(Failure::Suspended),
            false => Ok(()),
        };
        'after_cell: while result.is_ok() && epoch == self.world.epoch {
            let (list, heap) = (&mut self.lists.names[LIST], self.world.heap());
            while !names.is_empty() {
                let name = &list.entries[names.start as usize];
                if LIST == TEMPORARY {
                    poll_at_name(heap, name, names.start)?;
                }
                let value = Kind::of(slots.get(name.slot));
                if let Kind::Empty | Kind::Accessor(_) | Kind::CustomAccessor = value {
                    break 'after_cell;
                }
                if !IS_SHAPED {
                    self.out.name(list, names.start);
                }
                names.start += 1;
                match value {
                    Kind::Immediate(value) => {
                        self.out.writer.tagged(Tagged::immediate(value.to_js()))
                    }
                    Kind::String(string) => self.out.string(&self.world, string)?,
                    value => {
                        result = self.value(value);
                        continue 'after_cell;
                    }
                }
            }
            if LIST == TEMPORARY {
                list.rewind(before.names);
            }
            self.close_object(IS_SHAPED);
            return Ok(());
        }
        let left = Properties {
            indices: 0..0,
            names,
            source: match LIST {
                OF_KNOWN => Source::SlotsOfStructure(known),
                _ => Source::SlotsOfObject,
            },
            is_shaped: IS_SHAPED,
            epoch,
            lengths_before: *before,
        };
        match result {
            Ok(()) => self.properties(number, left),
            Err(stop) => self.interrupt(stop, number, Members::Properties(left)),
        }
    }

    #[inline]
    fn close_object(&mut self, is_shaped: bool) {
        if is_shaped {
            self.depth -= 1;
            return;
        }
        self.close()
    }

    fn object_with_elements(
        &mut self,
        object: JsLocal<'a, JSFinalObject>,
        names: Range<u32>,
        source: Source,
    ) -> Result<()> {
        let before = self.lengths();
        self.out.writer.u8(tag::OBJECT);
        self.lists.names[TEMPORARY].add_indices_of(object)?;
        self.descend(self.properties_since(before, names, source))
    }

    #[inline(never)]
    fn object_of_unknown_structure(&mut self, object: JsLocal<'a, JSFinalObject>) -> Result<()> {
        if self.marked_object(object.upcast())? || !self.open(object.upcast(), tag::OBJECT)? {
            return Ok(());
        }
        if object.listing() == Listing::None {
            return self.descend_by_lookup(object.upcast());
        }
        let before = self.lengths();
        let temporary = &mut self.lists.names[TEMPORARY];
        let names = temporary.add_slots_of(self.world.heap(), object)?;
        if !object.upcast::<OrdinaryElements>().has_elements() {
            return self.slots::<false, TEMPORARY>(object, 0, names, &before);
        }
        temporary.add_indices_of(object)?;
        self.descend(self.properties_since(before, names, Source::SlotsOfObject))
    }

    fn compiled_object(&mut self, object: JsLocal<'a, JSCompiledObject>) -> Result<()> {
        if !self.open(object.upcast(), tag::OBJECT)? {
            return Ok(());
        }
        let before = self.lengths();
        let temporary = &mut self.lists.names[TEMPORARY];
        match temporary.add_fields_of(self.world.heap(), object, self.held)? {
            Some(names) => self.descend(self.properties_since(before, names, Source::Held)),
            None => self.descend_by_lookup(object.upcast()),
        }
    }

    fn descend_by_lookup(&mut self, object: JsLocal<'a, JSObject>) -> Result<()> {
        let members = self.looked_up(object, self.lengths())?;
        self.descend(members)
    }

    fn looked_up(&mut self, object: JsLocal<'a, JSObject>, before: Lengths) -> Result<Members> {
        let names = self.lists.names[TEMPORARY].add_names_of(self.world.script()?, object)?;
        Ok(self.properties_since(before, names, Source::Found))
    }

    /// JavaScript may have changed `object` since its properties were listed.
    #[cold]
    fn revalidate(&self, object: JsLocal<'a, JSObject>, properties: &mut Properties) {
        properties.epoch = self.world.epoch;
        if let Source::Found = properties.source {
            return;
        }
        if let Source::SlotsOfStructure(known) = properties.source
            && let Kind::FinalObject(object) = Kind::of(object)
            && self.lists.known.list[known as usize].id == object.structure_id()
        {
            return;
        }
        let list = properties.source.list() as u8;
        properties.source = Source::Lookup { list };
    }

    fn properties(&mut self, number: u32, mut left: Properties) -> Result<()> {
        let object = self.world.object(number);
        if !left.indices.is_empty()
            && let Err(stop) = self.indexed_properties(object, &mut left)
        {
            return self.interrupt(stop, number, Members::Properties(left));
        }
        let final_object = match Kind::of(object) {
            Kind::FinalObject(object) => Some(object),
            _ => None,
        };
        let list = left.source.list();
        while let Some(index) = left.names.next() {
            if left.epoch != self.world.epoch {
                self.revalidate(object, &mut left);
            }
            let name = self.lists.names[list].entries[index as usize];
            poll_at_name(self.world.heap(), &name, index)?;
            let value = match (left.source, final_object) {
                (Source::SlotsOfStructure(_) | Source::SlotsOfObject, Some(final_object)) => {
                    Kind::of(final_object.slot(name.slot))
                }
                (Source::Held, _) => match self.held.get(name.slot as usize).map(Kind::of) {
                    None | Some(Kind::Accessor(_)) => Kind::Empty,
                    Some(value) => value,
                },
                _ => Kind::Empty,
            };
            let value = match value {
                Kind::Accessor(accessor) => {
                    Kind::of(accessor.call_getter(self.world.script()?, object)?)
                }
                Kind::Empty | Kind::CustomAccessor => {
                    let (names, cx) = (&self.lists.names[list], self.world.script()?);
                    let value = match left.source {
                        Source::Found => {
                            names.get_found_property(cx, object, left.lengths_before.names, &name)
                        }
                        _ => names.get_own_property(cx, object, &name),
                    };
                    match value? {
                        Some(value) => Kind::of(value),
                        None if left.is_shaped => {
                            self.out.writer.u8(tag::ABSENT);
                            continue;
                        }
                        None => continue,
                    }
                }
                value => value,
            };
            if !left.is_shaped {
                self.out.name(&mut self.lists.names[list], index);
            }
            if let Err(stop) = self.value(value) {
                return self.interrupt(stop, number, Members::Properties(left));
            }
        }
        let before = left.lengths_before;
        // To release the name of a deleted property can run the finalizer of an addon.
        if self.lists.names[TEMPORARY].has_atoms_since(before.names) {
            self.world.script()?;
        }
        self.lists.names[TEMPORARY].rewind(before.names);
        self.held.truncate(before.held as usize);
        self.close_object(left.is_shaped);
        Ok(())
    }

    fn indexed_properties(
        &mut self,
        object: JsLocal<'a, JSObject>,
        left: &mut Properties,
    ) -> Result<()> {
        let indexed: JsLocal<'a, OrdinaryElements> = match Kind::of(object) {
            Kind::FinalObject(object) => object.upcast(),
            Kind::Array(array) => array.upcast(),
            _ => unreachable!(),
        };
        while let Some(position) = left.indices.next() {
            poll(self.world.heap(), position)?;
            let index = self.lists.names[TEMPORARY].indices[position as usize];
            let value = match Kind::of(indexed.direct_element(index)) {
                Kind::Empty => continue,
                Kind::Accessor(accessor) => {
                    Kind::of(accessor.call_getter(self.world.script()?, object)?)
                }
                value => value,
            };
            let mut digits = ItoaBuf::new();
            (self.out).short_latin1(bun_core::fmt::itoa(&mut digits, index));
            self.value(value)?;
        }
        Ok(())
    }

    // ── arrays, maps and sets ──

    #[inline(never)]
    fn array(&mut self, array: JsLocal<'a, JSArray>) -> Result<()> {
        let may_have_names = array.upcast::<Collection>().may_have_enumerable_names();
        if may_have_names {
            self.check_cloneable(array.upcast())?;
        }
        if !self.enter(array.upcast())? {
            return Ok(());
        }
        let length = array.length();
        let (writer, dialect) = (&mut self.out.writer, self.out.dialect);
        if length == 0 && !may_have_names {
            writer.tagged_u64(tag::ARRAY, u64::from(TERMINATOR) << 32);
            return Ok(());
        }
        let with_indices = match dialect {
            Dialect::Message if array.vector_length() >= length => tag::ALLOCATED_ARRAY,
            _ => tag::ARRAY,
        };
        let start = |elements: Elements<'_>| {
            let is_mostly_holes = is_mostly_holes(elements);
            if may_have_names || dialect == Dialect::Wire || is_mostly_holes {
                writer.tagged_u32(with_indices, length);
                match elements {
                    Elements::Int32(all) if !is_mostly_holes => {
                        writer.expect(all.len() * 9 + all.len().min(256) * 4);
                    }
                    Elements::Double(all) if !is_mostly_holes => writer.expect(all.len() * 13),
                    _ => {}
                }
                let first = elements.part(0, STEPS_PER_POLL - 1);
                Some(Members::Elements(
                    immediates_as_elements(writer, first, 0)..length,
                ))
            } else if pack_elements(writer, elements) {
                None
            } else {
                writer.tagged_u32(tag::DENSE_ARRAY, length);
                Some(Members::DenseElements(0..length))
            }
        };
        match array.with_elements(self.world.heap(), start) {
            Some(None) => Ok(()),
            Some(Some(Members::Elements(left))) if left.is_empty() && !may_have_names => {
                writer.u32(TERMINATOR);
                Ok(())
            }
            Some(Some(left)) => self.descend(left),
            None => {
                writer.tagged_u32(with_indices, length);
                if length > 16 * 16 {
                    self.list_indices_if_sparse(array, length)?;
                }
                self.descend(Members::Elements(0..length))
            }
        }
    }

    /// Lists the indices of the last recorded array before JavaScript can run: a later list could miss an element that is
    /// deleted and put back. The list outlives the epoch, which plain data (an error, for one) can advance at each element.
    #[inline(never)]
    fn list_indices_if_sparse(&mut self, array: JsLocal<'a, JSArray>, length: u32) -> Result<()> {
        let sizes = Sizes::of(array);
        if sizes.table <= 16 || length.saturating_sub(sizes.vector) / 16 <= sizes.table {
            return Ok(());
        }
        let names = &mut self.lists.names[TEMPORARY];
        self.lists.sparse.push(Sparse {
            array: self.world.objects.len() as u32 - 1,
            start: names.indices.len() as u32,
            listed_in: Some(self.world.epoch),
            initial_sizes: Some(sizes),
            steps: 0,
        });
        names.add_sparse_indices_of(array.upcast(), SparseIndices::All)
    }

    #[inline]
    fn array_at(&self, number: u32) -> JsLocal<'a, JSArray> {
        match Kind::of(self.world.object(number)) {
            Kind::Array(array) => array,
            _ => unreachable!(),
        }
    }

    #[cold]
    fn call_getter_of(
        &mut self,
        array: JsLocal<'a, JSArray>,
        accessor: JsHidden<'a, GetterSetter>,
    ) -> Result<JsLocal<'a>> {
        Ok(accessor.call_getter(self.world.script()?, array.upcast())?)
    }

    fn elements(&mut self, number: u32, mut left: Range<u32>) -> Result<()> {
        let array = self.array_at(number);
        let mut by_name = 0..0;
        while let Some(index) = left.next() {
            if index % STEPS_PER_POLL == STEPS_PER_POLL - 1 {
                let next = self.more_immediates(array, index..left.end)?;
                if next != index {
                    left.start = next;
                    continue;
                }
            }
            let value = match Kind::of(array.upcast::<OrdinaryElements>().direct_element(index)) {
                Kind::Empty => {
                    left.start = self.skip_holes(number, array, left.clone())?;
                    continue;
                }
                // As an index it would read as the marker, so it and the one that can follow go by name.
                _ if index == NON_INDEX_PROPERTIES => {
                    by_name = index..left.end;
                    break;
                }
                Kind::Accessor(accessor) => Kind::of(self.call_getter_of(array, accessor)?),
                value => value,
            };
            self.out.writer.u32(index);
            if let Err(stop) = self.value(value) {
                return self.interrupt(stop, number, Members::Elements(left));
            }
        }
        if let Some(sparse) = self.lists.sparse.pop_if(|it| it.array == number) {
            (self.lists.names[TEMPORARY].indices).truncate(sparse.start as usize);
        }
        self.after_elements(number, array, by_name)
    }

    /// The index of what is next.
    #[cold]
    fn more_immediates(&mut self, array: JsLocal<'a, JSArray>, left: Range<u32>) -> Result<u32> {
        let (heap, writer) = (self.world.heap(), &mut self.out.writer);
        heap.check_termination()?;
        let write = |all: Elements<'_>| {
            if left.start as usize >= all.bits().len() {
                return left.start;
            }
            let count = STEPS_PER_POLL.min(left.end - left.start);
            immediates_as_elements(writer, all.part(left.start, count), left.start)
        };
        Ok(array.with_elements(heap, write).unwrap_or(left.start))
    }

    /// There is no element before the index that it returns, but for new ones that JavaScript has added for as many that it has deleted.
    #[inline(never)]
    fn skip_holes(
        &mut self,
        number: u32,
        array: JsLocal<'a, JSArray>,
        left: Range<u32>,
    ) -> Result<u32> {
        self.world.heap().check_termination()?;
        let end_of_vector = array.vector_length().min(left.end);
        if left.start < end_of_vector {
            let end = end_of_vector.min(left.start.saturating_add(STEPS_PER_POLL));
            return Ok(array.skip_holes(left.start, end));
        }
        let (epoch, names) = (self.world.epoch, &mut self.lists.names[TEMPORARY]);
        let sparse = match self.lists.sparse.last_mut() {
            Some(sparse) if sparse.array == number => sparse,
            _ => self.lists.sparse.push_mut(Sparse {
                array: number,
                start: names.indices.len() as u32,
                listed_in: None,
                initial_sizes: None,
                steps: 0,
            }),
        };
        if sparse.listed_in != Some(epoch) {
            sparse.initial_sizes.take_if(|it| *it != Sizes::of(array));
        }
        if sparse.listed_in != Some(epoch) && sparse.initial_sizes.is_none() {
            let next = array.skip_holes(left.start, left.end);
            let count = array.upcast::<OrdinaryElements>().sparse_element_count();
            sparse.steps += u64::from(count.min(next - left.start));
            // To sort them is in vain if JavaScript runs soon.
            if sparse.steps > 16 * u64::from(count) {
                (sparse.listed_in, sparse.steps) = (Some(epoch), 0);
                names.indices.truncate(sparse.start as usize);
                names.add_sparse_indices_of(array.upcast(), SparseIndices::All)?;
            }
            return Ok(next);
        }
        let indices = &names.indices[sparse.start as usize..];
        let next = indices.get(indices.partition_point(|&it| it < left.start));
        Ok(*next.unwrap_or(&left.end))
    }

    fn dense_elements(&mut self, number: u32, mut left: Range<u32>) -> Result<()> {
        let array = self.array_at(number);
        while let Some(index) = left.next() {
            poll(self.world.heap(), index)?;
            let value = match Kind::of(array.upcast::<OrdinaryElements>().direct_element(index)) {
                Kind::Empty => {
                    self.out.writer.u8(tag::ABSENT);
                    continue;
                }
                Kind::Immediate(value) => {
                    self.out.writer.tagged(Tagged::immediate(value.to_js()));
                    continue;
                }
                Kind::String(string) => {
                    self.out.string(&self.world, string)?;
                    continue;
                }
                Kind::Accessor(accessor) => Kind::of(self.call_getter_of(array, accessor)?),
                value => value,
            };
            if let Err(stop) = self.value(value) {
                return self.interrupt(stop, number, Members::DenseElements(left));
            }
        }
        self.after_elements(number, array, 0..0)
    }

    #[inline]
    fn after_elements(
        &mut self,
        number: u32,
        array: JsLocal<'a, JSArray>,
        by_name: Range<u32>,
    ) -> Result<()> {
        if by_name.is_empty() && !array.upcast::<Collection>().may_have_enumerable_names() {
            self.close();
            return Ok(());
        }
        self.names_of_array(number, array, by_name)
    }

    #[inline(never)]
    fn names_of_array(
        &mut self,
        number: u32,
        array: JsLocal<'a, JSArray>,
        by_name: Range<u32>,
    ) -> Result<()> {
        let before = self.lengths();
        self.lists.names[TEMPORARY].indices.extend(by_name);
        match self.names_of(array.upcast(), array.upcast(), before)? {
            Some(members) => {
                self.out.writer.u32(NON_INDEX_PROPERTIES);
                self.members(number, members)
            }
            None => {
                self.close();
                Ok(())
            }
        }
    }

    /// `None` if there is nothing to write by name.
    #[inline]
    fn names_of(
        &mut self,
        object: JsLocal<'a, JSObject>,
        collection: JsLocal<'a, Collection>,
        before: Lengths,
    ) -> Result<Option<Members>> {
        if !collection.may_have_enumerable_names() && self.lengths().names == before.names {
            return Ok(None);
        }
        let members = self.looked_up(object, before)?;
        Ok((self.lengths().names != before.names).then_some(members))
    }

    fn descend_into_entries(
        &mut self,
        entries: JsLocal<'a, JSMapOrSetIterator>,
        end_tag: u8,
    ) -> Result<()> {
        self.entries.push(entries);
        self.descend(Members::Entries {
            end_tag,
            holds_value: false,
        })
    }

    fn entries(&mut self, number: u32, end_tag: u8, holds_value: bool) -> Result<()> {
        let left = |holds_value| Members::Entries {
            end_tag,
            holds_value,
        };
        if holds_value {
            let last = self.held.len() - 1;
            let value = self.held.get(last).map_or(Kind::Empty, Kind::of);
            self.held.truncate(last);
            if let Err(stop) = self.value(value) {
                return self.interrupt(stop, number, left(false));
            }
        }
        let last = self.entries.len() - 1;
        let entries = self.entries.get(last).unwrap();
        while let Some((key, value)) = self.simple_entries(entries)? {
            if let Some(key) = key {
                // Below what the key adds.
                let length = self.held.len();
                value.inspect(|&it| self.held.push(it.into()));
                if let Err(stop) = self.value(Kind::of(key)) {
                    return self.interrupt(stop, number, left(value.is_some()));
                }
                self.held.truncate(length);
            }
            if let Some(value) = value
                && let Err(stop) = self.value(Kind::of(value))
            {
                return self.interrupt(stop, number, left(false));
            }
        }
        self.entries.truncate(last);
        let object = self.world.object(number);
        let collection = match Kind::of(object) {
            Kind::Map(map) => map.upcast(),
            Kind::Set(set) => set.upcast(),
            _ => unreachable!(),
        };
        let members = self.names_of(object, collection, self.lengths())?;
        self.out.writer.u8(end_tag);
        match members {
            Some(members) => self.members(number, members),
            None => {
                self.close();
                Ok(())
            }
        }
    }

    /// What is left to write of the first entry that is not simple: its key, its value or both.
    #[inline]
    fn simple_entries(
        &mut self,
        entries: JsLocal<'a, JSMapOrSetIterator>,
    ) -> Result<Option<(Option<JsLocal<'a>>, Option<JsLocal<'a>>)>> {
        let (world, heap) = (&self.world, self.world.heap());
        heap.check_termination()?;
        for (key, value) in entries.upcoming(heap).take(STEPS_PER_POLL as usize) {
            if !self.out.simple_value(world, key)? {
                return Ok(Some((Some(key), value)));
            }
            if let Some(value) = value
                && !self.out.simple_value(world, value)?
            {
                return Ok(Some((None, Some(value))));
            }
        }
        Ok(entries.next(heap).map(|(key, value)| (Some(key), value)))
    }

    // ── buffers ──

    fn buffer(&mut self, buffer: JsLocal<'a, JSArrayBuffer>) -> Result<()> {
        if buffer.is_detached() {
            return Err(Failure::BufferIsDetached);
        }
        if let Some(index) = (self.transferred).and_then(|it| it.buffers.find(buffer.address())) {
            self.out.writer.tagged_u32(tag::TRANSFERRED_BUFFER, index);
            return Ok(());
        }
        if !self.record(buffer.upcast()) {
            return Ok(());
        }
        if buffer.is_shared() && self.purpose.context == Context::WorkerPostMessage {
            let shared = buffer.try_share_contents().ok_or(Failure::DataClone)?;
            (self.out).attach(tag::ATTACHED_BUFFER, Attachment::Buffer(shared));
            return Ok(());
        }
        let (byte_length, max_byte_length) = (buffer.byte_length(), buffer.max_byte_length());
        self.contents(buffer.upcast(), byte_length, max_byte_length)
    }

    fn contents(
        &mut self,
        source: JsLocal<'a, BufferSource>,
        byte_length: u64,
        max_byte_length: Option<u64>,
    ) -> Result<()> {
        let writer = &mut self.out.writer;
        let total = byte_length + if max_byte_length.is_some() { 17 } else { 9 };
        if !writer.can_take(total) {
            return Err(Failure::DataClone);
        }
        if self.out.dialect == Dialect::Message
            && byte_length >= LARGE_BUFFER
            && max_byte_length.is_none()
        {
            writer.count_attached(byte_length as usize);
            let copy = source.try_copy_contents().ok_or(Failure::DataClone)?;
            (self.out).attach(tag::ATTACHED_BUFFER, Attachment::Buffer(copy));
            return Ok(());
        }
        match max_byte_length {
            None => writer.tagged_u64(tag::BUFFER, byte_length),
            Some(max_byte_length) => {
                writer.tagged_u64(tag::RESIZABLE_BUFFER, byte_length);
                writer.u64(max_byte_length);
            }
        }
        let length = byte_length as usize;
        if length > Writer::ROOM_STEP {
            let append = |bytes: &mut _| source.append_bytes_to(bytes, length);
            return (writer.append_with(length, append).then_some(())).ok_or(Failure::DataClone);
        }
        let room = writer.room(length).ok_or(Failure::DataClone)?;
        let copied = source.copy_bytes_to(&mut room[..length]);
        writer.advance(copied);
        Ok(())
    }

    fn view(&mut self, view: JsLocal<'a, JSArrayBufferView>) -> Result<()> {
        let identities = &mut self.world.graph.identities;
        if let Some(index) = identities.find(self.world.objects, view.address()) {
            self.reference(index);
            return Ok(());
        }
        if view.is_out_of_bounds() {
            return Err(Failure::DataClone);
        }
        let writer = &mut self.out.writer;
        writer.tagged_u8(tag::VIEW, format::view_subtag(view.view_type()));
        writer.u64(view.raw_byte_offset());
        writer.u64(if view.is_auto_length() {
            format::AUTO_LENGTH
        } else {
            view.raw_byte_length()
        });
        if let Some(buffer) = view.existing_buffer(self.world.heap())? {
            self.buffer(buffer)?;
        } else {
            (self.world.graph.absent_buffers).push(self.world.objects.len() as u32);
            self.world.objects.push_empty();
            self.contents(view.upcast(), view.raw_byte_length(), None)?;
        }
        self.record(view.upcast());
        Ok(())
    }

    // ── everything else ──

    fn other_object(&mut self, object: JsLocal<'a, JSObject>) -> Result<()> {
        let class = Class::of(object);
        match class {
            Class::Port(_) => {}
            Class::Other if self.marked_object(object)? => return Ok(()),
            _ => self.check_cloneable(object)?,
        }
        match class {
            Class::Date(time) => {
                if self.record(object) {
                    self.out.writer.tagged_u64(tag::DATE, time.to_bits());
                }
            }
            Class::Boxed(value) => {
                if self.record(object) {
                    self.boxed(value)?;
                }
            }
            Class::Error(error) => {
                if self.record(object) {
                    self.error(error)?;
                }
            }
            Class::Port(port) => return self.port(port),
            Class::Channel(channel) => {
                if self.record(object) {
                    self.channel(channel)?;
                }
            }
            Class::CryptoKey(key) => {
                let key = key.payload_guard();
                let attributes = key.key().attributes();
                if self.purpose.leaves_memory() && !attributes.is_extractable {
                    return Err(Failure::DataClone);
                }
                if self.record(object) {
                    let stored = key.key().to_stored().ok_or(Failure::DataClone)?;
                    self.out.key(key.key().kind(), |writer| {
                        writer.u8(tag::CRYPTO_KEY);
                        crypto_key::write(writer, attributes, &stored);
                    });
                }
            }
            Class::WasmModule(module) => {
                if self.purpose.context == Context::Default {
                    return self.plain_object(object);
                }
                let module = Attachment::Module(module.module());
                self.out.attach(tag::ATTACHMENT, module);
            }
            Class::WasmMemory(memory) => {
                if !memory.is_shared() || self.purpose.context != Context::WorkerPostMessage {
                    return Err(Failure::DataClone);
                }
                let memory = Attachment::Memory(memory.shared());
                self.out.attach(tag::ATTACHMENT, memory);
            }
            Class::DomException(exception) => {
                if self.record(object) {
                    self.dom_exception(exception)?;
                }
            }
            Class::Certificate(certificate) => {
                if self.record(object) {
                    let der = certificate.export().ok_or(Failure::DataClone)?;
                    self.out.writer.u8(tag::CERTIFICATE);
                    self.out.writer.counted(der.bytes());
                }
            }
            Class::KeyObject(key) => {
                if self.record(object) {
                    let (kind, exported) =
                        (key.key_type(), key.export().ok_or(Failure::DataClone)?);
                    self.out.key(kind, |writer| {
                        writer.tagged_u8(tag::KEY_OBJECT, kind as u8);
                        if kind == KeyType::Secret {
                            writer.counted(exported.bytes());
                        } else {
                            writer.u64(exported.bytes().len() as u64);
                            writer.slice(exported.bytes());
                        }
                    });
                }
            }
            Class::Other => return self.native_or_plain_object(object),
        }
        Ok(())
    }

    fn port(&mut self, port: JsWrapper<'a, MessagePortRef>) -> Result<()> {
        let object = port.as_value();
        let Some(index) = (self.transferred).and_then(|it| it.ports.find(object.address())) else {
            self.check_cloneable(object)?;
            return Err(Failure::PortNotListed);
        };
        self.out.writer.tagged_u32(tag::PORT, index);
        Ok(())
    }

    /// In Node its ports are own properties.
    fn channel(&mut self, channel: JsWrapper<'a, MessageChannel>) -> Result<()> {
        let heap = self.world.heap();
        let ports = [
            (b"port1", js_MessageChannel::port1(channel, heap)),
            (b"port2", js_MessageChannel::port2(channel, heap)),
        ];
        self.out.writer.u8(tag::OBJECT);
        for (name, port) in ports {
            self.out.short_latin1(name);
            self.port(port.ok_or(Failure::DataClone)?)?;
        }
        self.out.writer.u32(TERMINATOR);
        Ok(())
    }

    fn dom_exception(&mut self, exception: JsWrapper<'a, DOMException>) -> Result<()> {
        // An older Bun may read the bytes.
        let has_stack = !self.purpose.leaves_memory();
        let mut stack = None;
        if has_stack {
            let cx = self.world.script()?;
            let value = exception.as_value().get(cx, BuiltinName::stack)?;
            let value = value
                .as_string()
                .map(|it| it.to_js().to_bun_string(cx.global()));
            stack = value.transpose()?;
        }
        let (out, heap) = (&mut self.out, self.world.heap());
        let message = DOMException::message(exception, heap).resolve(heap)?;
        match exception.downcast::<QuotaExceededError>() {
            Some(error) if has_stack => {
                let QuotaExceededError { quota, requested } = *error.payload_guard();
                out.writer.u8(tag::QUOTA_EXCEEDED_ERROR);
                for amount in [quota, requested] {
                    out.writer.u64(amount.unwrap_or(f64::NAN).to_bits());
                }
                out.untagged_string(heap, &message);
            }
            _ => {
                out.writer.u8(match has_stack {
                    true => tag::DOM_EXCEPTION_WITH_STACK,
                    false => tag::DOM_EXCEPTION,
                });
                out.untagged_string(heap, &message);
                out.untagged_string(heap, &*DOMException::name(exception, heap).resolve(heap)?);
            }
        }
        if has_stack {
            out.nullable_string(heap, stack);
        }
        Ok(())
    }

    /// False, with nothing written, unless it stands for a port or script takes care of it.
    fn marked_object(&mut self, object: JsLocal<'a, JSObject>) -> Result<bool> {
        let mode = object.transfer_mode(self.world.heap());
        if let Some(port) = mode.as_wrapper() {
            return self.port(port).map(|()| true);
        }
        let Some(mode) = mode.as_int32().filter(|_| self.purpose.has_transferables()) else {
            return Ok(false);
        };
        let listed = (self.transferred).and_then(|it| it.transferables.find(object.address()));
        let index = match listed {
            Some(index) => index,
            None => self.clone_by_script(object, mode)?,
        };
        self.out.writer.tagged_u32(tag::TRANSFERABLE, index);
        Ok(true)
    }

    fn clone_by_script(&mut self, object: JsLocal<'a, JSObject>, mode: i32) -> Result<u32> {
        self.check_cloneable(object)?;
        match mode {
            CLONEABLE => {}
            0 => return Err(Failure::Uncloneable),
            _ => return Err(Failure::PortNotListed),
        }
        let first = self.listed_transferable_count() as u32;
        let cloned = self.cloned_by_script.get_or_insert_default();
        let known = cloned.addresses.find_or_push(object.address());
        if known.is_none() {
            cloned.objects.push(object.to_strong(self.world.heap()));
        }
        Ok(first + known.unwrap_or(cloned.objects.len() as u32 - 1))
    }

    #[inline]
    fn listed_transferable_count(&self) -> usize {
        self.transferred.map_or(0, |it| it.transferables.len())
    }

    /// Writes the data of each transferable, which can contain more objects that script clones.
    #[cold]
    fn transferables_data(&mut self) -> Result<()> {
        let (transferred, mut all) = (self.transferred, Vec::new());
        let list = transferred.and_then(|it| it.list);
        // As in Node, a nested port that is gone is noticed after `[kTransfer]()`.
        let given_count = transferred.map_or(0, |it| it.given_count);
        check_again(self.world.heap(), list, given_count)?;
        for object in each_in(list) {
            if transferred.is_some_and(|it| it.transferables.find(object.address()).is_some()) {
                self.write_transferable(object.as_value(), true, &mut all)?;
            }
        }
        let first = all.len();
        while let Some(cloned) = &self.cloned_by_script
            && let Some(object) = cloned.objects.get(all.len() - first)
        {
            let object = JsLocal::new(self.world.heap(), object.get());
            self.write_transferable(object, false, &mut all)?;
        }
        (self.out.attachments).push(Attachment::Transferables(all.into()));
        Ok(())
    }

    fn write_transferable(
        &mut self,
        object: JsLocal<'a>,
        is_listed: bool,
        all: &mut Vec<Transferable>,
    ) -> Result<()> {
        let (transferable, data) = Transferable::of(self.world.script()?, object, is_listed)?;
        all.push(transferable);
        self.suspend_at_depth = MAX_NESTED_CALLS;
        self.run(data)
    }

    fn native_or_plain_object(&mut self, object: JsLocal<'a, JSObject>) -> Result<()> {
        let value = object.to_js();
        let Some(class) = serializable::Class::of(value) else {
            return self.plain_object(object);
        };
        let leaves_memory = self.purpose.leaves_memory();
        if class == serializable::Class::Histogram && leaves_memory {
            return Err(Failure::DataClone);
        }
        if !self.record(object) {
            return Ok(());
        }
        match class {
            _ if !leaves_memory && let Some(shared) = serializable::share(value) => {
                self.out.attach(tag::ATTACHMENT, Attachment::Native(shared));
            }
            // TODO: a Blob backed by a file descriptor should not be stored either.
            serializable::Class::Blob if self.purpose.has_blobs() => {
                self.out.writer.u8(tag::BLOB);
                if !serializable::write_blob(value, &mut self.out.writer) {
                    return Err(Failure::DataClone);
                }
            }
            _ if leaves_memory => self.out.empty_object(),
            _ => return Err(Failure::DataClone),
        }
        Ok(())
    }

    fn plain_object(&mut self, object: JsLocal<'a, JSObject>) -> Result<()> {
        if !self.open(object, tag::OBJECT)? {
            return Ok(());
        }
        if !object.is_ordinary_data(self.world.script()?) {
            return Err(self.uncloneable(object.as_value()));
        }
        self.descend_by_lookup(object)
    }

    fn boxed(&mut self, value: JsLocal<'a>) -> Result<()> {
        match Kind::of(value) {
            Kind::BigInt(value) => self.out.big_int(tag::BIG_INT_OBJECT, value),
            Kind::String(string) => {
                let string = string.resolve(self.world.heap())?;
                if string.byte_length() == 0 {
                    self.out.writer.u8(tag::EMPTY_STRING_OBJECT);
                } else {
                    self.out.writer.u8(tag::STRING_OBJECT);
                    self.out.untagged_string(self.world.heap(), &string);
                }
            }
            _ if let Some(number) = value.to_js().get_number() => {
                let bits = number.to_bits();
                self.out.writer.tagged_u64(tag::NUMBER_OBJECT, bits);
            }
            _ if value.to_js().as_boolean() => self.out.writer.u8(tag::TRUE_OBJECT),
            _ => self.out.writer.u8(tag::FALSE_OBJECT),
        }
        Ok(())
    }

    fn error(&mut self, error: JsLocal<'a, ErrorInstance>) -> Result<()> {
        let (cx, object) = (self.world.script()?, error.upcast::<JSObject>());
        let to_string =
            |cx: &mut JsScope<'a>, value: JsLocal<'a>| value.to_js().to_bun_string(cx.global());
        let if_string = |cx: &mut JsScope<'a>, value: Option<JsLocal<'a>>| {
            let value = value.filter(|it| it.as_string().is_some());
            value.map(|it| to_string(cx, it)).transpose()
        };
        let if_number = |value: Option<JsLocal<'a>>| {
            value.and_then(|it| it.to_js().get_number()).unwrap_or(0.0) as u32
        };

        let name = object.get(cx, BuiltinName::name)?;
        let name = to_string(cx, name)?;
        // As in Node, only `name` and `stack` can be inherited or have a getter.
        let message = object.get_own_data(cx, BuiltinName::message)?;
        let message = message.map(|it| to_string(cx, it)).transpose()?;
        error.materialize(cx)?;
        let line = if_number(object.get_own_data(cx, BuiltinName::line)?);
        let column = if_number(object.get_own_data(cx, BuiltinName::column)?);
        let source_url = object.get_own_data(cx, BuiltinName::sourceURL)?;
        let source_url = if_string(cx, source_url)?;
        let stack = object.get(cx, BuiltinName::stack)?;
        let stack = if_string(cx, Some(stack))?;

        let subtag = (format::ERROR_TYPES.iter()).position(|(_, it)| {
            name.length() == it.len() && it.eq_ignore_ascii_case(name.to_utf8().slice())
        });
        let (out, heap) = (&mut self.out, self.world.heap());
        out.writer.tagged_u8(tag::ERROR, subtag.unwrap_or(0) as u8);
        out.nullable_string(heap, message);
        out.writer.u64(u64::from(column) << 32 | u64::from(line));
        out.nullable_string(heap, source_url);
        out.nullable_string(heap, stack);
        Ok(())
    }
}
