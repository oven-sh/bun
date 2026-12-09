#![forbid(unsafe_code)]

use core::ops::Range;

use bun_alloc::WTFStringImplStruct;
use bun_core::WTFString;
use bun_core::fmt::ItoaBuf;
use bun_jsc::bindgen::clone::{
    self as engine, BigInt, Buffer, BufferOrView, Class, Collection, Elements, Entries, ErrorField,
    FinalObject, InlineSlots, KeyType, Kind, Listing, Mark, Name, Names, Primitive, Remembered,
    Roots, SharedString, Slot, Structure, Temporary, Text, View, ViewType,
};
use bun_jsc::bindgen::{JsHeap, JsLocal, JsScope};
use bun_jsc::{JSArray, JSObject, JSString};

use super::format::{
    self, Allocation, MAX_DEPTH, NON_INDEX_PROPERTIES, TERMINATOR, Tagged, Writer, tag,
};
use super::message::{Attachment, Attachments, Transferred};
use super::table::{Addresses, Hash, Identities, IndexTable, RecentAddresses};
use super::{
    Context, Failure, LONG_STRING, MAX_NESTED_CALLS, Purpose, Result, STEPS_PER_POLL, crypto_key,
    poll,
};
use crate::generated_bindgen::blob::js_Blob;
use crate::generated_bindgen::block_list::js_BlockList;
use crate::generated_bindgen::histogram::js_Histogram;
use crate::node::histogram;
use crate::webcore::blob::BlobExt as _;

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
    /// What it has taken to do without them.
    steps: u64,
}

/// For `known`.
const CACHED: usize = 0;
/// A stack.
const TEMPORARY: usize = 1;

/// What has been read from the structures in `Remembered::structures`, in the same order.
#[derive(Default)]
struct KnownStructures {
    ids: Addresses,
    /// Some of `ids`, and their numbers.
    recent: [(u32, u32); 16],
    list: Vec<Known>,
    new_shapes: Vec<u8>,
    /// How many calls there have been.
    call: u64,
}

struct Known {
    /// In `names[CACHED]`.
    names: Range<u32>,
    /// What comes before the values. Empty if there are too many.
    new_shape: Range<u32>,
    /// The call that the notes on the names are from.
    noted_in: u64,
    /// The last call that has written `new_shape`, and its number there.
    written_in: u64,
    shape: u32,
    /// `write_flat_object` has not failed for it.
    may_be_flat: bool,
}

impl KnownStructures {
    #[inline]
    fn recent(&mut self, id: u32) -> &mut (u32, u32) {
        &mut self.recent[(id.wrapping_mul(0x9E37_79B9) >> 28) as usize]
    }
}

impl Lists {
    const MAX_KNOWN_NAMES_AT_START: usize = 1 << 12;
    const MAX_KNOWN_NAMES: usize = 1 << 14;

    #[inline]
    fn start(&mut self, structures: Roots<'_, Structure<'_>>) {
        self.known.call += 1;
        if structures.len() != self.known.list.len()
            || self.names[CACHED].entries.len() > Self::MAX_KNOWN_NAMES_AT_START
        {
            self.forget(structures);
        }
    }

    #[cold]
    fn forget(&mut self, structures: Roots<'_, Structure<'_>>) {
        structures.truncate(0);
        self.names[CACHED].clear();
        self.known.ids.clear();
        self.known.recent = Default::default();
        self.known.list.clear();
        self.known.new_shapes.clear();
    }
}

impl Scratch {
    const MAX_KEPT_ITEMS: usize = 1 << 16;

    #[inline]
    fn finish(&mut self, object_count: usize, has_failed: bool) {
        let (strings, temporary) = (&mut self.strings, &mut self.lists.names[TEMPORARY]);
        let lengths = object_count
            | strings.pool.strings.len()
            | strings.long_places.len()
            | strings.copied.len()
            | temporary.entries.capacity()
            | temporary.indices.capacity();
        if lengths > Self::MAX_KEPT_ITEMS {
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
        if has_failed {
            self.lists.frames.clear();
            self.lists.sparse.clear();
            temporary.clear();
        }
    }

    pub(super) fn is_large(&self) -> bool {
        let [cached, temporary] = &self.lists.names;
        let lengths = self.strings.pool.strings.capacity()
            | self.strings.long_places.capacity()
            | self.strings.copied.capacity()
            | cached.entries.capacity()
            | temporary.entries.capacity()
            | temporary.indices.capacity();
        lengths > 1 << 10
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
    if a.is_8bit == b.is_8bit {
        return a.bytes() == b.bytes();
    }
    let (narrow, wide) = if a.is_8bit { (a, b) } else { (b, a) };
    let wide = wide.bytes().as_chunks().0.iter();
    wide.copied().eq(narrow.bytes().iter().map(|&it| [it, 0]))
}

impl Pooled {
    #[inline]
    fn text(self, writer: &Writer) -> Option<Text<'_>> {
        let rest = writer.written().get(self.start as usize..)?;
        let bytes = rest.get(..format::byte_length(self.header))?;
        Some(Text::new(bytes, self.header & format::IS_8BIT != 0))
    }

    #[inline(never)]
    fn is(self, writer: &Writer, text: Text<'_>) -> bool {
        self.text(writer).is_some_and(|it| is_same_text(it, text))
    }

    #[cold]
    fn is_wide_form_of(self, writer: &Writer, packed: u128, length: usize) -> bool {
        self.is(writer, Text::new(&packed.to_le_bytes()[..length], true))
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
        if self.table.is_full() {
            let hashes = self.strings.iter().map(|it| Hash::of_hash(it.hash));
            self.table.grow(self.strings.len(), hashes.zip(0..));
        }
        let next = self.strings.len() as u32;
        let is_it = |index| is_it(self.strings[index as usize], writer) || writer.has_failed;
        let index = (self.table).find_or_insert(Hash::of_hash(hash), next, is_it)?;
        self.refer_to::<AS>(writer, index);
        Some(index)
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

    /// `narrow` can give the encoding to write it in.
    #[inline(never)]
    fn other_text<const AS: usize>(
        &mut self,
        writer: &mut Writer,
        text: Text<'_>,
        engine_hash: impl FnOnce() -> u32,
        narrow: impl FnOnce() -> Option<bun_core::String>,
    ) -> u32 {
        let units: &[[u8; 2]] = text.bytes().as_chunks().0;
        let hash = if !text.is_8bit && units.len() <= 16 && units.iter().all(|it| it[1] == 0) {
            let packed = (units.iter().rev()).fold(0, |packed, it| packed << 8 | u128::from(it[0]));
            self.hash_short(packed, units.len())
        } else {
            self.mix(engine_hash())
        };
        if let Some(index) = self.find::<AS>(writer, hash, |it, writer| it.is(writer, text)) {
            return index;
        }
        let narrow = narrow();
        let text = (narrow.as_ref()).map_or(text, |it| Text::new(it.byte_slice(), it.is_8bit()));
        let (index, header) = self.add::<AS>(writer, format::text_header(text), hash);
        writer.with_header::<AS>(header, text.bytes());
        index
    }

    #[inline]
    fn string<const AS: usize>(
        &mut self,
        writer: &mut Writer,
        heap: &JsHeap<'_>,
        string: &WTFStringImplStruct,
        dialect: Dialect,
    ) -> u32 {
        let text = text_of(string);
        if text.is_8bit && text.bytes().len() <= 16 {
            return self.short_latin1::<AS>(writer, engine::pack(text.bytes()), text.bytes().len());
        }
        // The encoding in the bytes has always been that of the atom.
        let narrow = || match dialect {
            Dialect::Wire if !text.is_8bit => engine::atom_if_latin1(heap, string),
            _ => None,
        };
        self.other_text::<AS>(writer, text, || engine::hash(string), narrow)
    }

    #[inline(never)]
    fn value(&mut self, writer: &mut Writer, heap: &JsHeap<'_>, it: &WTFStringImplStruct) -> u32 {
        self.string::<AS_VALUE>(writer, heap, it, Dialect::Wire)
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
    SlotsOfStructure(u32),
    SlotsOfObject,
    Held,
    Lookup { list: u8 },
}

impl Source {
    #[inline]
    fn list(self) -> usize {
        match self {
            Self::SlotsOfStructure(_) => CACHED,
            Self::SlotsOfObject | Self::Held => TEMPORARY,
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

fn narrow(range: Range<usize>) -> Range<u32> {
    range.start as u32..range.end as u32
}

/// The only way to run JavaScript.
struct World<'s, 'a> {
    cx: &'s mut JsScope<'a>,
    /// How many times it may have run.
    epoch: u32,
    objects: Roots<'s, JsLocal<'a, JSObject>>,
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
            if let Some(Kind::View(view)) = self.objects.get(index as usize + 1).map(engine::kind) {
                let buffer = engine::buffer_of(&self.cx.heap, view)?;
                (self.graph.identities).fill(self.objects, index, buffer.into());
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
    dialect: Dialect,
    strings: &'s mut Strings,
    /// What keeps the addresses in `strings.recent` from being reused.
    recent: Roots<'s, JsLocal<'a, JSString>>,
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
    transferred: Option<&'s Transferred>,
    held: Roots<'s, Slot<'a>>,
    entries: Roots<'s, JsLocal<'a, Entries>>,
    structures: Roots<'s, Structure<'a>>,
    lists: &'s mut Lists,
}

pub(super) struct Request<'r> {
    pub(super) purpose: Purpose,
    pub(super) dialect: Dialect,
    pub(super) has_version: bool,
    pub(super) transferred: Option<&'r Transferred>,
    pub(super) attachments: &'r mut Attachments,
}

type Rooted<'s, 'a> =
    Temporary<'s, JsLocal<'a, JSObject>, Slot<'a>, JsLocal<'a, Entries>, JsLocal<'a, JSString>>;

/// `finish` gets the bytes.
#[inline]
pub(super) fn serialize<'a, R>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    request: Request<'_>,
    finish: impl FnOnce(&mut Writer) -> R,
) -> Result<R> {
    super::workspace(&cx.heap).enter(cx, |cx, scratch, rooted: Rooted<'_, 'a>, remembered| {
        let (objects, held, entries, recent, ..) = rooted;
        let scratch = &mut scratch.serializer;
        let Request { attachments, .. } = request;
        scratch.lists.start(remembered.structures);
        let mut serializer = Serializer {
            out: Output {
                writer: Writer::new(&mut scratch.allocation),
                dialect: request.dialect,
                strings: &mut scratch.strings,
                recent,
                attachments,
            },
            world: World {
                cx,
                epoch: 0,
                objects,
                graph: &mut scratch.graph,
            },
            purpose: request.purpose,
            depth: 0,
            suspend_at_depth: MAX_NESTED_CALLS,
            shape_count: 0,
            transferred: request.transferred,
            held,
            entries,
            structures: remembered.structures,
            lists: &mut scratch.lists,
        };
        if request.has_version {
            serializer.out.writer.u32(format::VERSION);
        }
        let result = serializer.run(value);
        let result = result.map(|()| finish(&mut serializer.out.writer));
        serializer.out.writer.finish(&mut scratch.allocation);
        scratch.finish(objects.len(), result.is_err());
        result
    })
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
            let value = Tagged::immediate(value);
            value.write_to(to.first_chunk_mut()?);
            Some(value.length)
        }
        Kind::String(string) => {
            let characters = engine::resolved_characters(heap, string)?;
            let bytes = characters.byte_slice();
            let (header, rest) = to.split_first_chunk_mut()?;
            match rest.first_chunk_mut() {
                Some(place) if bytes.len() <= 16 => *place = engine::pack(bytes).to_le_bytes(),
                _ => rest.get_mut(..bytes.len())?.copy_from_slice(bytes),
            }
            *header = short_string_header(&characters);
            Some(2 + bytes.len())
        }
        _ => None,
    }
}

/// All of a message. False unless its structure is known, and all of its values are simple.
#[inline(never)]
pub(super) fn write_flat_object<'a, const N: usize>(
    heap: &JsHeap<'a>,
    object: JsLocal<'a, FinalObject>,
    to: &mut [u8; N],
) -> bool {
    const { assert!(N < LONG_STRING) };
    let write = |scratch: &mut super::Scratch, remembered: Remembered<'_, 'a>| {
        let Lists { names, known, .. } = &mut scratch.serializer.lists;
        let id = engine::structure_id(object);
        let (recent, index) = *known.recent(id);
        if recent != id || remembered.structures.len() != known.list.len() {
            return None;
        }
        let it = Some(&mut known.list[index as usize]).filter(|it| it.may_be_flat)?;
        it.may_be_flat = false;
        let header = &known.new_shapes[it.new_shape.start as usize..it.new_shape.end as usize];
        if header.is_empty() || engine::has_elements(object) {
            return None;
        }
        to.get_mut(..header.len())?.copy_from_slice(header);
        if to[0] == tag::NEW_SHAPE {
            to[0] = tag::FLAT_OBJECT;
        }
        let (mut length, slots) = (header.len(), InlineSlots::of(object));
        for name in &names[CACHED].entries[it.names.start as usize..it.names.end as usize] {
            let value = engine::kind(slots.get(name.slot));
            length += write_simple_value(heap, value, &mut to[length..])?;
        }
        it.may_be_flat = true;
        Some(())
    };
    super::workspace(heap).enter_briefly(heap, write).is_some()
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
            |it| engine::decode_immediate(it).map(Tagged::immediate),
        ),
    }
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
    *length = engine::array_length(array).to_le_bytes();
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
    !engine::may_have_names(array.into()) && engine::with_elements(heap, array, write) == Some(true)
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
            let has_cell = |chunk: &[u64]| {
                (chunk.iter()).fold(false, |found, &it| found | engine::encodes_cell(it))
            };
            if elements.first().copied().is_some_and(engine::encodes_cell)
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

#[inline]
fn text_of(string: &WTFStringImplStruct) -> Text<'_> {
    Text::new(string.byte_slice(), string.is_8bit())
}

fn address_of(string: &WTFStringImplStruct) -> usize {
    core::ptr::from_ref(string).addr()
}

impl<'a> Output<'_, 'a> {
    /// False, with nothing written, if it is neither an immediate value nor a string.
    #[inline]
    fn simple_value(&mut self, world: &World<'_, 'a>, value: JsLocal<'a>) -> Result<bool> {
        match engine::kind(value) {
            Kind::Immediate(value) => self.writer.tagged(Tagged::immediate(value)),
            Kind::String(string) => self.string(world, string)?,
            _ => return Ok(false),
        }
        Ok(true)
    }

    #[inline(never)]
    fn string(&mut self, world: &World<'_, 'a>, string: JsLocal<'a, JSString>) -> Result<()> {
        let heap = world.heap();
        let characters = engine::characters(heap, string)?;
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
                *index = pool.value(writer, heap, &characters);
            }
        }
        Ok(())
    }

    #[inline(never)]
    fn attached_text(&mut self, heap: &JsHeap<'a>, string: &WTFStringImplStruct) -> Result<()> {
        let place = self.attach_string(string);
        self.writer.tagged_u32(tag::ATTACHED_TEXT, place);
        Ok(engine::check_termination(heap)?)
    }

    #[inline(never)]
    fn uncommon_string(&mut self, heap: &JsHeap<'a>, string: &WTFStringImplStruct) -> Result<()> {
        if string.byte_length() == 0 {
            self.writer.u8(tag::EMPTY_STRING);
        } else {
            self.writer.u8(tag::STRING);
            self.untagged_string(heap, string);
        }
        Ok(engine::check_termination(heap)?)
    }

    fn untagged_string(&mut self, heap: &JsHeap<'a>, string: &WTFStringImplStruct) {
        if string.byte_length() < LONG_STRING {
            (self.strings.pool).string::<AS_NAME>(&mut self.writer, heap, string, self.dialect);
        } else if self.dialect == Dialect::Wire {
            self.long_pooled_string(heap, string);
        } else {
            self.writer.u32(format::ATTACHED_STRING);
            let place = self.attach_known_string(string);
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

    #[inline]
    fn attach_string(&mut self, string: &WTFStringImplStruct) -> u32 {
        let shared = match engine::belongs_to_its_thread(string) {
            true => self.copy_for_next_attachment(string),
            false => SharedString::try_new(string),
        };
        self.attach_shared(shared)
    }

    /// As [`attach_string`](Self::attach_string), but its characters are only read the first time.
    fn attach_known_string(&mut self, string: &WTFStringImplStruct) -> u32 {
        if !engine::belongs_to_its_thread(string) {
            return self.attach_string(string);
        }
        if let Some(number) = self.strings.long.find_or_push(address_of(string)) {
            let place = self.strings.long_places[number as usize];
            let again = self.attachments[place as usize].string().cloned();
            return self.attach_shared(again);
        }
        self.strings.retained.push(engine::retain(string));
        let place = self.attach_string(string);
        self.strings.long_places.push(place);
        place
    }

    #[inline(never)]
    fn copy_for_next_attachment(&mut self, string: &WTFStringImplStruct) -> Option<SharedString> {
        let (strings, writer, attachments) =
            (&mut *self.strings, &mut self.writer, &*self.attachments);
        if writer.has_failed {
            return None;
        }
        let copy = SharedString::try_new(string)?;
        if strings.copies.is_full() {
            let items = (strings.copied.iter()).map(|&(hash, place)| (Hash::of_hash(hash), place));
            strings.copies.grow(strings.copied.len(), items);
        }
        let (hash, next) = (
            strings.pool.mix(engine::hash(&copy)),
            attachments.len() as u32,
        );
        let at = |place| attachments[place as usize].string();
        let is_it = |place| at(place).is_some_and(|it| is_same_text(text_of(it), text_of(&copy)));
        if let Some(place) = (strings.copies).find_or_insert(Hash::of_hash(hash), next, is_it) {
            return at(place).cloned();
        }
        strings.copied.push((hash, next));
        if !writer.can_take(copy.byte_length() as u64) {
            return None;
        }
        writer.count_attached(copy.byte_length());
        Some(copy)
    }

    /// Its characters are only read the first time.
    fn long_pooled_string(&mut self, heap: &JsHeap<'a>, string: &WTFStringImplStruct) -> u32 {
        let (strings, writer) = (&mut *self.strings, &mut self.writer);
        if let Some(number) = strings.long.find_or_push(address_of(string) | 1) {
            let index = strings.long_places[number as usize];
            strings.pool.refer_to::<AS_NAME>(writer, index);
            return index;
        }
        let index = (strings.pool).string::<AS_NAME>(writer, heap, string, self.dialect);
        strings.long_places.push(index);
        strings.retained.push(engine::retain(string));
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
        let (packed, length) = (engine::pack(characters), characters.len());
        (self.strings.pool).short_latin1::<AS_NAME>(&mut self.writer, packed, length);
    }

    #[inline]
    fn name(&mut self, heap: &JsHeap<'a>, names: &mut Names, index: u32) {
        match names.entries[index as usize].note {
            u32::MAX => self.new_name(heap, names, index),
            pooled => (self.strings.pool).refer_to::<AS_NAME>(&mut self.writer, pooled),
        }
    }

    #[inline(never)]
    fn new_name(&mut self, heap: &JsHeap<'a>, names: &mut Names, index: u32) {
        let name = &names.entries[index as usize];
        let (pool, writer) = (&mut self.strings.pool, &mut self.writer);
        names.entries[index as usize].note = if let Some((packed, length)) = name.short_latin1() {
            pool.short_latin1::<AS_NAME>(writer, packed, length)
        } else if let Some(long) = names.long(name) {
            self.long_pooled_string(heap, long)
        } else {
            pool.other_text::<AS_NAME>(writer, names.text(name), || name.hash, || None)
        };
    }

    fn big_int(&mut self, tag: u8, value: JsLocal<'a, BigInt>) {
        let writer = &mut self.writer;
        let length = engine::big_int_length(value);
        writer.u8(tag);
        writer.tagged_u32(engine::big_int_sign(value).into(), length);
        for index in 0..length {
            writer.u64(engine::big_int_digit(value, index));
        }
    }

    fn attach(&mut self, tag: u8, attachment: Attachment) {
        self.writer.tagged_u32(tag, self.attachments.len() as u32);
        self.attachments.push(attachment);
    }

    fn empty_object(&mut self) {
        self.writer.tagged_u32(tag::OBJECT, TERMINATOR);
    }
}

impl<'a> Serializer<'_, 'a> {
    #[inline]
    fn run(&mut self, value: JsLocal<'a>) -> Result<()> {
        if let Err(stop) = self.value(engine::kind(value)) {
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
    fn close(&mut self) -> Result<()> {
        self.out.writer.u32(TERMINATOR);
        self.depth -= 1;
        Ok(())
    }

    #[inline]
    fn value(&mut self, value: Kind<'a>) -> Result<()> {
        match value {
            Kind::Immediate(value) => {
                self.out.writer.tagged(Tagged::immediate(value));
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
        engine::check_termination(self.world.heap())?;
        match value {
            Kind::CompiledObject(object) => return self.compiled_object(object),
            Kind::OtherObject(object) => return self.other_object(object),
            Kind::Map(map) => {
                if self.open(map.into(), tag::MAP)? {
                    let entries = engine::map_entries(self.world.heap(), map);
                    return self.descend_into_entries(entries, tag::NON_MAP_PROPERTIES);
                }
            }
            Kind::Set(set) => {
                if self.open(set.into(), tag::SET)? {
                    let entries = engine::set_entries(self.world.heap(), set);
                    return self.descend_into_entries(entries, tag::NON_SET_PROPERTIES);
                }
            }
            Kind::Buffer(buffer) => self.buffer(buffer)?,
            Kind::View(view) => self.view(view)?,
            Kind::BigInt(value) => self.out.big_int(tag::BIG_INT, value),
            Kind::RegExp(object) => {
                self.check_cloneable(object.into())?;
                if self.record(object.into()) {
                    self.out.writer.u8(tag::REG_EXP);
                    engine::with_reg_exp_parts(object, |pattern, flags| {
                        self.out.owned_string(self.world.heap(), pattern);
                        self.out.short_latin1(flags);
                    });
                }
            }
            Kind::Symbol => return Err(Failure::DataClone),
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
        if engine::is_marked_as_uncloneable(self.world.heap(), object) {
            return Err(Failure::DataClone);
        }
        Ok(())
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
        engine::check_termination(self.world.heap())?;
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
    fn final_object(&mut self, object: JsLocal<'a, FinalObject>) -> Result<()> {
        let id = engine::structure_id(object);
        let index = match *self.lists.known.recent(id) {
            (recent, index) if recent == id => index,
            _ => match self.look_up_structure(object, id) {
                Some(index) => index,
                None => return self.object_of_unknown_structure(object),
            },
        };
        if !self.enter(object.into())? {
            return Ok(());
        }
        let (call, writer) = (self.lists.known.call, &mut self.out.writer);
        let known = &mut self.lists.known.list[index as usize];
        let (names, has_elements) = (known.names.clone(), engine::has_elements(object));
        if names.is_empty() && !has_elements {
            self.out.empty_object();
            return Ok(());
        }
        if self.out.dialect == Dialect::Message && !known.new_shape.is_empty() && !has_elements {
            if known.written_in == call {
                writer.tagged_u32(tag::OLD_SHAPE, known.shape);
            } else {
                (known.written_in, known.shape) = (call, self.shape_count);
                self.shape_count += 1;
                let Range { start, end } = known.new_shape;
                writer.slice(&self.lists.known.new_shapes[start as usize..end as usize]);
            }
            return self.slots::<true, CACHED>(object, id, names, &Lengths::UNCHANGED);
        }
        if core::mem::replace(&mut known.noted_in, call) != call {
            let cached = &mut self.lists.names[CACHED].entries;
            for name in &mut cached[names.start as usize..names.end as usize] {
                name.note = u32::MAX;
            }
        }
        if has_elements {
            return self.object_with_elements(object, names, Source::SlotsOfStructure(id));
        }
        writer.u8(tag::OBJECT);
        self.slots::<false, CACHED>(object, id, names, &Lengths::UNCHANGED)
    }

    /// `None` if what it says is not true of all its objects, or if they cannot be cloned.
    #[inline(never)]
    fn look_up_structure(&mut self, object: JsLocal<'a, FinalObject>, id: u32) -> Option<u32> {
        let index = match self.lists.known.ids.find(id as usize) {
            Some(index) => index,
            None => self.learn_structure(object, id)?,
        };
        *self.lists.known.recent(id) = (id, index);
        Some(index)
    }

    fn learn_structure(&mut self, object: JsLocal<'a, FinalObject>, id: u32) -> Option<u32> {
        if engine::listing(object) != Listing::OfStructure
            || self.lists.names[CACHED].entries.len() > Lists::MAX_KNOWN_NAMES
            || self.check_cloneable(object.into()).is_err()
        {
            return None;
        }
        let (cached, known) = (&mut self.lists.names[CACHED], &mut self.lists.known);
        let before = cached.mark();
        let names = engine::list_slots(self.world.heap(), object, cached);
        let listed = &cached.entries[names.clone()];
        if listed.iter().any(|it| it.is_long()) {
            cached.rewind(before);
            return None;
        }
        let start = known.new_shapes.len();
        if listed.is_empty() {
            known.new_shapes.push(tag::OBJECT);
            known.new_shapes.extend(TERMINATOR.to_le_bytes());
        } else if listed.len() <= format::MAX_NAMES_OF_SHAPE {
            let (bytes, mut hash) = (&mut known.new_shapes, 0);
            bytes.extend([0; 8]);
            for name in listed {
                let text = cached.text(name);
                bytes.extend(format::text_header(text).to_le_bytes());
                bytes.extend(text.bytes());
                hash = name.hash ^ u32::rotate_left(hash, 5);
            }
            let ([a, b], [c, d, e, f]) = (
                ((bytes.len() - start - 8) as u16).to_le_bytes(),
                hash.to_le_bytes(),
            );
            let header = [tag::NEW_SHAPE, listed.len() as u8, a, b, c, d, e, f];
            bytes[start..start + 8].copy_from_slice(&header);
        }
        known.list.push(Known {
            names: narrow(names),
            new_shape: narrow(start..known.new_shapes.len()),
            noted_in: known.call,
            written_in: 0,
            shape: 0,
            may_be_flat: true,
        });
        known.ids.find_or_push(id as usize);
        self.structures.push(engine::structure(object));
        Some(known.list.len() as u32 - 1)
    }

    /// As [`properties`](Self::properties), up to the first that is no plain value.
    #[inline(never)]
    fn slots<const IS_SHAPED: bool, const LIST: usize>(
        &mut self,
        object: JsLocal<'a, FinalObject>,
        id: u32,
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
                let value = engine::kind(slots.get(name.slot));
                if let Kind::Empty | Kind::Accessor(_) | Kind::CustomAccessor = value {
                    break 'after_cell;
                }
                if !IS_SHAPED {
                    self.out.name(heap, list, names.start);
                }
                names.start += 1;
                match value {
                    Kind::Immediate(value) => self.out.writer.tagged(Tagged::immediate(value)),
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
            return self.close_object(IS_SHAPED);
        }
        let left = Properties {
            indices: 0..0,
            names,
            source: match LIST {
                CACHED => Source::SlotsOfStructure(id),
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
    fn close_object(&mut self, is_shaped: bool) -> Result<()> {
        if is_shaped {
            self.depth -= 1;
            return Ok(());
        }
        self.close()
    }

    fn object_with_elements(
        &mut self,
        object: JsLocal<'a, FinalObject>,
        names: Range<u32>,
        source: Source,
    ) -> Result<()> {
        let before = self.lengths();
        self.out.writer.u8(tag::OBJECT);
        engine::list_indices(object, &mut self.lists.names[TEMPORARY]);
        self.descend(self.properties_since(before, names, source))
    }

    #[inline(never)]
    fn object_of_unknown_structure(&mut self, object: JsLocal<'a, FinalObject>) -> Result<()> {
        if !self.open(object.into(), tag::OBJECT)? {
            return Ok(());
        }
        if engine::listing(object) == Listing::None {
            return self.descend_by_lookup(object.into());
        }
        let before = self.lengths();
        let temporary = &mut self.lists.names[TEMPORARY];
        let names = narrow(engine::list_slots(self.world.heap(), object, temporary));
        if !engine::has_elements(object) {
            return self.slots::<false, TEMPORARY>(object, 0, names, &before);
        }
        engine::list_indices(object, temporary);
        self.descend(self.properties_since(before, names, Source::SlotsOfObject))
    }

    fn compiled_object(&mut self, object: JsLocal<'a, JSObject>) -> Result<()> {
        if !self.open(object, tag::OBJECT)? {
            return Ok(());
        }
        let before = self.lengths();
        let temporary = &mut self.lists.names[TEMPORARY];
        match engine::list_compiled_fields(self.world.heap(), object, temporary, self.held) {
            Some(names) => self.descend(self.properties_since(before, narrow(names), Source::Held)),
            None => self.descend_by_lookup(object),
        }
    }

    fn descend_by_lookup(&mut self, object: JsLocal<'a, JSObject>) -> Result<()> {
        let members = self.looked_up(object, self.lengths())?;
        self.descend(members)
    }

    fn looked_up(&mut self, object: JsLocal<'a, JSObject>, before: Lengths) -> Result<Members> {
        let names = engine::list_names(
            self.world.script()?,
            object,
            &mut self.lists.names[TEMPORARY],
        )?;
        let list = TEMPORARY as u8;
        Ok(self.properties_since(before, narrow(names), Source::Lookup { list }))
    }

    /// JavaScript may have changed `object` since its properties were listed.
    #[cold]
    fn revalidate(&self, object: JsLocal<'a, JSObject>, properties: &mut Properties) {
        properties.epoch = self.world.epoch;
        if let Source::SlotsOfStructure(id) = properties.source
            && let Kind::FinalObject(object) = engine::kind(object)
            && engine::structure_id(object) == id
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
        let final_object = match engine::kind(object) {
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
                    engine::kind(engine::slot(final_object, name.slot))
                }
                (Source::Held, _) => match self.held.get(name.slot as usize).map(engine::kind) {
                    None | Some(Kind::Accessor(_)) => Kind::Empty,
                    Some(value) => value,
                },
                _ => Kind::Empty,
            };
            let value = match value {
                Kind::Accessor(accessor) => {
                    engine::kind(engine::call_getter(self.world.script()?, object, accessor)?)
                }
                Kind::Empty | Kind::CustomAccessor => {
                    let names = &self.lists.names[list];
                    match engine::get_own_property(self.world.script()?, object, names, &name)? {
                        Some(value) => engine::kind(value),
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
                (self.out).name(self.world.heap(), &mut self.lists.names[list], index);
            }
            if let Err(stop) = self.value(value) {
                return self.interrupt(stop, number, Members::Properties(left));
            }
        }
        let before = left.lengths_before;
        self.lists.names[TEMPORARY].rewind(before.names);
        self.held.truncate(before.held as usize);
        self.close_object(left.is_shaped)
    }

    fn indexed_properties(
        &mut self,
        object: JsLocal<'a, JSObject>,
        left: &mut Properties,
    ) -> Result<()> {
        let indexed = match engine::kind(object) {
            Kind::FinalObject(object) => object.into(),
            Kind::Array(array) => array.into(),
            _ => unreachable!(),
        };
        while let Some(position) = left.indices.next() {
            poll(self.world.heap(), position)?;
            let index = self.lists.names[TEMPORARY].indices[position as usize];
            let value = match engine::kind(engine::element(indexed, index)) {
                Kind::Empty => continue,
                Kind::Accessor(accessor) => {
                    engine::kind(engine::call_getter(self.world.script()?, object, accessor)?)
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
        let may_have_names = engine::may_have_names(array.into());
        if may_have_names {
            self.check_cloneable(array.into())?;
        }
        if !self.enter(array.into())? {
            return Ok(());
        }
        let length = engine::array_length(array);
        let (writer, dialect) = (&mut self.out.writer, self.out.dialect);
        if length == 0 && !may_have_names {
            writer.tagged_u64(tag::ARRAY, u64::from(TERMINATOR) << 32);
            return Ok(());
        }
        let with_indices = match dialect {
            Dialect::Message if engine::vector_length(array) >= length => tag::ALLOCATED_ARRAY,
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
        match engine::with_elements(self.world.heap(), array, start) {
            Some(None) => Ok(()),
            Some(Some(Members::Elements(left))) if left.is_empty() && !may_have_names => {
                writer.u32(TERMINATOR);
                Ok(())
            }
            Some(Some(left)) => self.descend(left),
            None => {
                writer.tagged_u32(with_indices, length);
                self.descend(Members::Elements(0..length))
            }
        }
    }

    #[inline]
    fn array_at(&self, number: u32) -> JsLocal<'a, JSArray> {
        match engine::kind(self.world.object(number)) {
            Kind::Array(array) => array,
            _ => unreachable!(),
        }
    }

    #[cold]
    fn call_getter_of(
        &mut self,
        array: JsLocal<'a, JSArray>,
        accessor: engine::Accessor<'a>,
    ) -> Result<JsLocal<'a>> {
        Ok(engine::call_getter(
            self.world.script()?,
            array.into(),
            accessor,
        )?)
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
            let value = match engine::kind(engine::element(array.into(), index)) {
                Kind::Empty => {
                    left.start = self.skip_holes(number, array, left.clone())?;
                    continue;
                }
                // As an index it would read as the marker, so it and the one that can follow go by name.
                _ if index == NON_INDEX_PROPERTIES => {
                    by_name = index..left.end;
                    break;
                }
                Kind::Accessor(accessor) => engine::kind(self.call_getter_of(array, accessor)?),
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
        engine::check_termination(heap)?;
        let write = |all: Elements<'_>| {
            if left.start as usize >= all.bits().len() {
                return left.start;
            }
            let count = STEPS_PER_POLL.min(left.end - left.start);
            immediates_as_elements(writer, all.part(left.start, count), left.start)
        };
        Ok(engine::with_elements(heap, array, write).unwrap_or(left.start))
    }

    /// There is no element before the index that it returns.
    #[inline(never)]
    fn skip_holes(
        &mut self,
        number: u32,
        array: JsLocal<'a, JSArray>,
        left: Range<u32>,
    ) -> Result<u32> {
        engine::check_termination(self.world.heap())?;
        let end_of_vector = engine::vector_length(array).min(left.end);
        if left.start < end_of_vector {
            let end = end_of_vector.min(left.start.saturating_add(STEPS_PER_POLL));
            return Ok(engine::skip_holes(array, left.start, end));
        }
        let (epoch, names) = (self.world.epoch, &mut self.lists.names[TEMPORARY]);
        if self.lists.sparse.last().is_none_or(|it| it.array != number) {
            self.lists.sparse.push(Sparse {
                array: number,
                start: names.indices.len() as u32,
                listed_in: None,
                steps: 0,
            });
        }
        let sparse = self.lists.sparse.last_mut().unwrap();
        if sparse.listed_in != Some(epoch) {
            let next = engine::skip_holes(array, left.start, left.end);
            let count = engine::sparse_count(array);
            sparse.steps += u64::from(count.min(next - left.start));
            // To sort them is in vain if JavaScript runs soon.
            if sparse.steps > 16 * u64::from(count) {
                (sparse.listed_in, sparse.steps) = (Some(epoch), 0);
                names.indices.truncate(sparse.start as usize);
                engine::list_sparse_indices(array, next, names);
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
            let value = match engine::kind(engine::element(array.into(), index)) {
                Kind::Empty => {
                    self.out.writer.u8(tag::ABSENT);
                    continue;
                }
                Kind::Immediate(value) => {
                    self.out.writer.tagged(Tagged::immediate(value));
                    continue;
                }
                Kind::String(string) => {
                    self.out.string(&self.world, string)?;
                    continue;
                }
                Kind::Accessor(accessor) => engine::kind(self.call_getter_of(array, accessor)?),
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
        if by_name.is_empty() && !engine::may_have_names(array.into()) {
            return self.close();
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
        match self.names_of(array.into(), array.into(), before)? {
            Some(members) => {
                self.out.writer.u32(NON_INDEX_PROPERTIES);
                self.members(number, members)
            }
            None => self.close(),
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
        if !engine::may_have_names(collection) && self.lengths().names == before.names {
            return Ok(None);
        }
        let members = self.looked_up(object, before)?;
        Ok((self.lengths().names != before.names).then_some(members))
    }

    fn descend_into_entries(&mut self, entries: JsLocal<'a, Entries>, end_tag: u8) -> Result<()> {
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
            let value = self.held.get(last).map_or(Kind::Empty, engine::kind);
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
                if let Err(stop) = self.value(engine::kind(key)) {
                    return self.interrupt(stop, number, left(value.is_some()));
                }
                self.held.truncate(length);
            }
            if let Some(value) = value
                && let Err(stop) = self.value(engine::kind(value))
            {
                return self.interrupt(stop, number, left(false));
            }
        }
        self.entries.truncate(last);
        let object = self.world.object(number);
        let collection = match engine::kind(object) {
            Kind::Map(map) => map.into(),
            Kind::Set(set) => set.into(),
            _ => unreachable!(),
        };
        let members = self.names_of(object, collection, self.lengths())?;
        self.out.writer.u8(end_tag);
        match members {
            Some(members) => self.members(number, members),
            None => self.close(),
        }
    }

    /// What is left to write of the first entry that is not simple: its key, its value or both.
    #[inline]
    fn simple_entries(
        &mut self,
        entries: JsLocal<'a, Entries>,
    ) -> Result<Option<(Option<JsLocal<'a>>, Option<JsLocal<'a>>)>> {
        let (world, heap) = (&self.world, self.world.heap());
        engine::check_termination(heap)?;
        for (key, value) in engine::upcoming_entries(heap, entries).take(STEPS_PER_POLL as usize) {
            if !self.out.simple_value(world, key)? {
                return Ok(Some((Some(key), value)));
            }
            if let Some(value) = value
                && !self.out.simple_value(world, value)?
            {
                return Ok(Some((None, Some(value))));
            }
        }
        Ok(engine::next_entry(heap, entries).map(|(key, value)| (Some(key), value)))
    }

    // ── buffers ──

    fn buffer(&mut self, buffer: JsLocal<'a, Buffer>) -> Result<()> {
        let facts = engine::buffer_facts(buffer);
        if facts.is_detached {
            return Err(Failure::DataClone);
        }
        if let Some(index) = (self.transferred).and_then(|it| it.buffers.find(buffer.address())) {
            self.out.writer.tagged_u32(tag::TRANSFERRED_BUFFER, index);
            return Ok(());
        }
        if !self.record(buffer.into()) {
            return Ok(());
        }
        if facts.is_shared && self.purpose.context == Context::WorkerPostMessage {
            let shared = engine::try_share_contents(buffer).ok_or(Failure::DataClone)?;
            (self.out).attach(tag::ATTACHED_BUFFER, Attachment::Buffer(shared));
            return Ok(());
        }
        let max_byte_length = facts.is_resizable.then_some(facts.max_byte_length);
        self.contents(buffer.into(), facts.byte_length, max_byte_length)
    }

    fn contents(
        &mut self,
        source: JsLocal<'a, BufferOrView>,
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
            let copy = engine::try_copy_contents(source).ok_or(Failure::DataClone)?;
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
            let append = |bytes: &mut _| engine::append_bytes(source, bytes, length);
            return (writer.append_with(length, append).then_some(())).ok_or(Failure::DataClone);
        }
        let room = writer.room(length).ok_or(Failure::DataClone)?;
        let copied = engine::copy_bytes(source, &mut room[..length]);
        writer.advance(copied);
        Ok(())
    }

    fn view(&mut self, view: JsLocal<'a, View>) -> Result<()> {
        let identities = &mut self.world.graph.identities;
        if let Some(index) = identities.find(self.world.objects, view.address()) {
            self.reference(index);
            return Ok(());
        }
        let facts = engine::view_facts(view);
        if facts.is_out_of_bounds {
            return Err(Failure::DataClone);
        }
        let writer = &mut self.out.writer;
        writer.tagged_u8(tag::VIEW, format::view_subtag(ViewType::of(view)));
        writer.u64(facts.byte_offset);
        writer.u64(if facts.is_auto_length {
            format::AUTO_LENGTH
        } else {
            facts.byte_length
        });
        if facts.has_buffer {
            self.buffer(engine::buffer_of(self.world.heap(), view)?)?;
        } else {
            (self.world.graph.absent_buffers).push(self.world.objects.len() as u32);
            self.world.objects.push_empty();
            self.contents(view.into(), facts.byte_length, None)?;
        }
        self.record(view.into());
        Ok(())
    }

    // ── everything else ──

    fn other_object(&mut self, object: JsLocal<'a, JSObject>) -> Result<()> {
        let class = engine::class(object);
        if let Class::Port(_) = class
            && let Some(index) = (self.transferred).and_then(|it| it.ports.find(object.address()))
        {
            self.out.writer.tagged_u32(tag::PORT, index);
            return Ok(());
        }
        self.check_cloneable(object)?;
        match class {
            Class::Date(date) => {
                if self.record(object) {
                    let bits = engine::date_value(date).to_bits();
                    self.out.writer.tagged_u64(tag::DATE, bits);
                }
            }
            Class::Boxed(boxed) => {
                if self.record(object) {
                    self.boxed(engine::unbox(boxed))?;
                }
            }
            Class::Error(error) => {
                if self.record(object) {
                    self.error(error)?;
                }
            }
            Class::Port(_) => {
                return Err(Failure::PortNotListed);
            }
            Class::CryptoKey(key) => {
                if self.purpose.leaves_memory() && !engine::is_extractable(key) {
                    return Err(Failure::DataClone);
                }
                if self.record(object) {
                    let (facts, parts) =
                        engine::export_crypto_key(key).ok_or(Failure::DataClone)?;
                    self.out.writer.holds_secret = true;
                    self.out.writer.u8(tag::CRYPTO_KEY);
                    crypto_key::write(&mut self.out.writer, &facts, &parts);
                }
            }
            Class::WasmModule(module) => {
                if self.purpose.context == Context::Default {
                    return self.plain_object(object);
                }
                let module = Attachment::Module(engine::ref_wasm_module(module));
                self.out.attach(tag::ATTACHMENT, module);
            }
            Class::WasmMemory(memory) => {
                if !engine::is_shared_wasm_memory(memory)
                    || self.purpose.context != Context::WorkerPostMessage
                {
                    return Err(Failure::DataClone);
                }
                let memory = Attachment::Memory(engine::ref_wasm_memory(memory));
                self.out.attach(tag::ATTACHMENT, memory);
            }
            Class::DomException(exception) => {
                if self.record(object) {
                    self.out.writer.u8(tag::DOM_EXCEPTION);
                    for part in engine::dom_exception_parts(exception) {
                        self.out.owned_string(self.world.heap(), part);
                    }
                }
            }
            Class::Certificate(certificate) => {
                if self.record(object) {
                    let der = engine::export_certificate(certificate).ok_or(Failure::DataClone)?;
                    self.out.writer.u8(tag::CERTIFICATE);
                    self.out.writer.counted(&der.list[0]);
                }
            }
            Class::KeyObject(key) => {
                if self.record(object) {
                    let (kind, parts) = engine::export_key_object(key).ok_or(Failure::DataClone)?;
                    let writer = &mut self.out.writer;
                    writer.holds_secret = true;
                    writer.tagged_u8(tag::KEY_OBJECT, kind as u8);
                    if kind == KeyType::Secret {
                        writer.counted(&parts.list[0]);
                    } else {
                        writer.u64(parts.list[0].len() as u64);
                        writer.slice(&parts.list[0]);
                    }
                }
            }
            Class::Other => return self.native_or_plain_object(object),
        }
        Ok(())
    }

    fn native_or_plain_object(&mut self, object: JsLocal<'a, JSObject>) -> Result<()> {
        let value = object.to_js();
        if let Some(blob) = js_Blob::from_js(&value) {
            if !self.record(object) {
                return Ok(());
            }
            // TODO: a Blob backed by a file descriptor should not be stored either.
            if self.purpose.crosses_processes {
                self.out.empty_object();
            } else {
                self.out.writer.u8(tag::BLOB);
                _ = blob.on_structured_clone_serialize(&mut self.out.writer);
            }
        } else if let Some(block_list) = js_BlockList::ref_from_js(value) {
            if !self.record(object) {
                return Ok(());
            }
            if self.purpose.leaves_memory() {
                self.out.empty_object();
            } else {
                self.out
                    .attach(tag::ATTACHMENT, Attachment::BlockList(block_list));
            }
        } else if let Some(histogram) = js_Histogram::from_js(&value) {
            // The clone shares the counts.
            if self.purpose.leaves_memory() {
                return Err(Failure::DataClone);
            }
            if self.record(object) {
                let shared = histogram::Shared::new(&histogram, value);
                self.out
                    .attach(tag::ATTACHMENT, Attachment::Histogram(Box::new(shared)));
            }
        } else {
            return self.plain_object(object);
        }
        Ok(())
    }

    fn plain_object(&mut self, object: JsLocal<'a, JSObject>) -> Result<()> {
        if !self.open(object, tag::OBJECT)? {
            return Ok(());
        }
        if !engine::clones_as_plain_object(self.world.script()?, object) {
            return Err(Failure::DataClone);
        }
        self.descend_by_lookup(object)
    }

    fn boxed(&mut self, value: JsLocal<'a, Primitive>) -> Result<()> {
        match engine::kind(value) {
            Kind::BigInt(value) => self.out.big_int(tag::BIG_INT_OBJECT, value),
            Kind::String(string) => {
                let string = engine::characters(self.world.heap(), string)?;
                if string.byte_length() == 0 {
                    self.out.writer.u8(tag::EMPTY_STRING_OBJECT);
                } else {
                    self.out.writer.u8(tag::STRING_OBJECT);
                    self.out.untagged_string(self.world.heap(), &string);
                }
            }
            _ if value.to_js().is_number() => {
                let bits = value.to_js().as_number().to_bits();
                self.out.writer.tagged_u64(tag::NUMBER_OBJECT, bits);
            }
            _ if value.to_js().as_boolean() => self.out.writer.u8(tag::TRUE_OBJECT),
            _ => self.out.writer.u8(tag::FALSE_OBJECT),
        }
        Ok(())
    }

    fn error(&mut self, error: JsLocal<'a, engine::Error>) -> Result<()> {
        let cx = self.world.script()?;
        let to_string =
            |cx: &mut JsScope<'a>, value: JsLocal<'a>| value.to_js().to_bun_string(cx.global());
        let if_string = |cx: &mut JsScope<'a>, value: Option<JsLocal<'a>>| {
            let value = value.filter(|it| it.as_string().is_some());
            value.map(|it| to_string(cx, it)).transpose()
        };
        let if_number = |value: Option<JsLocal<'a>>| {
            value.and_then(|it| it.to_js().get_number()).unwrap_or(0.0) as u32
        };

        let name = engine::get_error_field(cx, error, ErrorField::Name)?;
        let name = to_string(cx, name)?;
        // As in Node, only `name` and `stack` can be inherited or have a getter.
        let message = engine::get_own_error_data(cx, error, ErrorField::Message)?;
        let message = message.map(|it| to_string(cx, it)).transpose()?;
        engine::materialize_error(cx, error)?;
        let line = if_number(engine::get_own_error_data(cx, error, ErrorField::Line)?);
        let column = if_number(engine::get_own_error_data(cx, error, ErrorField::Column)?);
        let source_url = engine::get_own_error_data(cx, error, ErrorField::SourceUrl)?;
        let source_url = if_string(cx, source_url)?;
        let stack = engine::get_error_field(cx, error, ErrorField::Stack)?;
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
