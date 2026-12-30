//! The bytes are WebKit's, at its version 14. All numbers are little-endian.
//!
//! ```text
//! Bytes      := version:u32 Value
//! Value      := ARRAY length:u32 (index:u32 Value)* (TERMINATOR | NON_INDEX_PROPERTIES Properties)
//!             | OBJECT Properties
//!             | MAP (Value Value)* NON_MAP_PROPERTIES Properties
//!             | SET Value* NON_SET_PROPERTIES Properties
//!             | OBJECT_REFERENCE Index
//!             | a tag, and what `Deserializer::leaf` reads
//! Properties := (String Value)* TERMINATOR
//! String     := (length | IS_8BIT):u32 u8* | length:u32 u16* | STRING_POOL Index
//! Index      := u8 | u16 | u32, by how many strings or objects came so far
//! ```
//!
//! A `Message` never leaves the process. It has no version, and more ways to say the same: see the tags from 100 on.

use bun_collections::smallvec::SmallVec;
use bun_core::{EncodedSlice, RacyBytes, WTFStringImplStruct};

use super::{Failure, Result};
use crate::bindgen::JsLocal;
use crate::error_instance::ErrorType;
use crate::js_array_buffer::ViewType;
use crate::js_string::{RacyText, TextEncoding};
use crate::{JSType, JSValue};

const _: () = assert!(cfg!(target_endian = "little"));

pub(super) const VERSION: u32 = 14;
pub(super) const FIRST_VERSION_WITH_64BIT_LENGTHS: u32 = 10;
/// Before it, a reference could not be to a `Date`, a `RegExp`, an `Error` or a platform object.
pub(super) const FIRST_VERSION_WITH_ALL_OBJECTS_POOLED: u32 = 14;

pub(super) const MAX_DEPTH: u32 = 40000;
/// More make a dictionary.
pub(super) const MAX_NAMES_OF_SHAPE: usize = 129;
const MAX_LENGTH: usize = i32::MAX as usize;

pub(super) const TERMINATOR: u32 = 0xFFFF_FFFF;
pub(super) const STRING_POOL: u32 = 0xFFFF_FFFE;
pub(super) const NON_INDEX_PROPERTIES: u32 = 0xFFFF_FFFD;
/// In a `Message`, before `index:u32` in its attachments. Not for the name of a property.
pub(super) const ATTACHED_STRING: u32 = 0xFFFF_FFFC;
pub(super) const IS_8BIT: u32 = 0x8000_0000;
pub(super) const AUTO_LENGTH: u64 = u64::MAX;

pub(super) mod tag {
    pub(in super::super) const ARRAY: u8 = 1;
    pub(in super::super) const OBJECT: u8 = 2;
    pub(in super::super) const UNDEFINED: u8 = 3;
    pub(in super::super) const NULL: u8 = 4;
    pub(in super::super) const INT: u8 = 5;
    pub(in super::super) const ZERO: u8 = 6;
    pub(in super::super) const ONE: u8 = 7;
    pub(in super::super) const FALSE: u8 = 8;
    pub(in super::super) const TRUE: u8 = 9;
    pub(in super::super) const DOUBLE: u8 = 10;
    pub(in super::super) const DATE: u8 = 11;
    pub(in super::super) const STRING: u8 = 16;
    pub(in super::super) const EMPTY_STRING: u8 = 17;
    pub(in super::super) const REG_EXP: u8 = 18;
    pub(in super::super) const OBJECT_REFERENCE: u8 = 19;
    pub(in super::super) const PORT: u8 = 20;
    pub(in super::super) const BUFFER: u8 = 21;
    pub(in super::super) const VIEW: u8 = 22;
    pub(in super::super) const TRANSFERRED_BUFFER: u8 = 23;
    pub(in super::super) const TRUE_OBJECT: u8 = 24;
    pub(in super::super) const FALSE_OBJECT: u8 = 25;
    pub(in super::super) const STRING_OBJECT: u8 = 26;
    pub(in super::super) const EMPTY_STRING_OBJECT: u8 = 27;
    pub(in super::super) const NUMBER_OBJECT: u8 = 28;
    pub(in super::super) const SET: u8 = 29;
    pub(in super::super) const MAP: u8 = 30;
    pub(in super::super) const NON_MAP_PROPERTIES: u8 = 31;
    pub(in super::super) const NON_SET_PROPERTIES: u8 = 32;
    pub(in super::super) const CRYPTO_KEY: u8 = 33;
    pub(in super::super) const BIG_INT: u8 = 47;
    pub(in super::super) const BIG_INT_OBJECT: u8 = 48;
    pub(in super::super) const DOM_EXCEPTION: u8 = 51;
    pub(in super::super) const RESIZABLE_BUFFER: u8 = 54;
    pub(in super::super) const ERROR: u8 = 55;
    pub(in super::super) const KEY_OBJECT: u8 = 252;
    pub(in super::super) const CERTIFICATE: u8 = 253;
    pub(in super::super) const BLOB: u8 = 254;

    /// `index:u32` in the attachments of a `Message`.
    pub(in super::super) const ATTACHMENT: u8 = 100;
    /// As `ATTACHMENT`, if it is a buffer.
    pub(in super::super) const ATTACHED_BUFFER: u8 = 101;
    /// `length:u32 i32*`
    pub(in super::super) const INT32_ARRAY: u8 = 102;
    /// `length:u32 f64*`. A NaN is a hole.
    pub(in super::super) const DOUBLE_ARRAY: u8 = 103;
    /// `length:u32 u64*`, as the engine encodes what is no cell.
    pub(in super::super) const IMMEDIATE_ARRAY: u8 = 104;
    /// `length:u32 (Value | ABSENT)*`, and what ends an `ARRAY`.
    pub(in super::super) const DENSE_ARRAY: u8 = 105;
    /// `count:u8 String* (Value | ABSENT)*`. The names are not pooled.
    pub(in super::super) const NEW_SHAPE: u8 = 106;
    /// `index:u32 (Value | ABSENT)*`, with the names of that `NEW_SHAPE`.
    pub(in super::super) const OLD_SHAPE: u8 = 107;
    pub(in super::super) const ABSENT: u8 = 108;
    /// `byte_length:u8 u8*`
    pub(in super::super) const LATIN1: u8 = 109;
    /// As `LATIN1`.
    pub(in super::super) const UTF16: u8 = 110;
    /// `index:u32` among the `LATIN1`, `UTF16` and `ATTACHED_TEXT` so far.
    pub(in super::super) const SAME_TEXT: u8 = 111;
    /// As `NEW_SHAPE`, for all of a message. The values are `LATIN1`, `UTF16` or no cells.
    pub(in super::super) const FLAT_OBJECT: u8 = 112;
    /// As `ATTACHMENT`, if it is a string.
    pub(in super::super) const ATTACHED_TEXT: u8 = 113;
    /// As `ARRAY`. The sender has the memory for all of its length.
    pub(in super::super) const ALLOCATED_ARRAY: u8 = 114;
    /// As `DOM_EXCEPTION`, and the `stack`, as of an `ERROR`.
    pub(in super::super) const DOM_EXCEPTION_WITH_STACK: u8 = 115;
    /// `quota:f64 requested:f64 message:String`, and the `stack`. A NaN is `null`.
    pub(in super::super) const QUOTA_EXCEEDED_ERROR: u8 = 116;
    /// `index:u32` in `Attachment::Transferables`. The data of each is a `Value` after that of the message.
    pub(in super::super) const TRANSFERABLE: u8 = 117;
}

/// By subtag.
const VIEW_TYPES: [JSType; 13] = [
    JSType::DataView,
    JSType::Int8Array,
    JSType::Uint8Array,
    JSType::Uint8ClampedArray,
    JSType::Int16Array,
    JSType::Uint16Array,
    JSType::Int32Array,
    JSType::Uint32Array,
    JSType::Float32Array,
    JSType::Float64Array,
    JSType::BigInt64Array,
    JSType::BigUint64Array,
    JSType::Float16Array,
];

pub(super) fn view_subtag(kind: ViewType) -> u8 {
    let is_it = |&it| ViewType::from_js_type(it) == Some(kind);
    VIEW_TYPES.iter().position(is_it).unwrap() as u8
}

pub(super) fn view_type(subtag: u8) -> Option<ViewType> {
    ViewType::from_js_type(*VIEW_TYPES.get(usize::from(subtag))?)
}

/// By subtag.
pub(super) const ERROR_TYPES: [(ErrorType, &[u8]); 7] = [
    (ErrorType::Error, b"Error"),
    (ErrorType::EvalError, b"EvalError"),
    (ErrorType::RangeError, b"RangeError"),
    (ErrorType::ReferenceError, b"ReferenceError"),
    (ErrorType::SyntaxError, b"SyntaxError"),
    (ErrorType::TypeError, b"TypeError"),
    (ErrorType::URIError, b"URIError"),
];

/// A tag and what follows it.
#[derive(Clone, Copy)]
pub(super) struct Tagged {
    tag: u8,
    payload: u64,
    /// Of both.
    pub(super) length: usize,
}

impl Tagged {
    #[inline]
    pub(super) fn new(tag: u8, payload: u64, payload_length: usize) -> Self {
        Self {
            tag,
            payload,
            length: 1 + payload_length,
        }
    }

    #[inline]
    pub(super) fn immediate(value: JSValue) -> Self {
        if let Some(int) = value.get_int32() {
            return Self::int32(int);
        }
        if let Some(double) = value.get_double() {
            return Self::new(tag::DOUBLE, double.to_bits(), 8);
        }
        let tag = if let Some(boolean) = value.get_boolean() {
            tag::FALSE + u8::from(boolean)
        } else {
            tag::UNDEFINED + u8::from(value.is_null())
        };
        Self::new(tag, 0, 0)
    }

    #[inline]
    pub(super) fn int32(value: i32) -> Self {
        match value {
            0 | 1 => Self::new(tag::ZERO + value as u8, 0, 0),
            _ => Self::new(tag::INT, (value as u32).into(), 4),
        }
    }

    #[inline]
    pub(super) fn write_to(self, [tag, payload @ ..]: &mut [u8; 9]) {
        *tag = self.tag;
        *payload = self.payload.to_le_bytes();
    }
}

/// Latin-1, or UTF-16 at any alignment.
#[derive(Clone, Copy)]
pub(super) struct Text<'t> {
    pub(super) bytes: &'t [u8],
    pub(super) encoding: TextEncoding,
}

pub(super) type Aligned = SmallVec<[u16; 64]>;

#[inline]
pub(super) fn encoding_of(string: &WTFStringImplStruct) -> TextEncoding {
    match string.is_8bit() {
        true => TextEncoding::Latin1,
        false => TextEncoding::Utf16,
    }
}

#[inline]
pub(super) fn encoding_in_header(header: u32) -> TextEncoding {
    match header & IS_8BIT {
        0 => TextEncoding::Utf16,
        _ => TextEncoding::Latin1,
    }
}

#[inline]
pub(super) fn encoding_of_tag(tag: u8) -> TextEncoding {
    match tag {
        tag::LATIN1 => TextEncoding::Latin1,
        _ => TextEncoding::Utf16,
    }
}

impl<'t> Text<'t> {
    #[inline]
    pub(super) fn new(bytes: &'t [u8], encoding: TextEncoding) -> Self {
        Self { bytes, encoding }
    }

    #[inline]
    pub(super) fn of(string: &'t WTFStringImplStruct) -> Self {
        Self::new(string.byte_slice(), encoding_of(string))
    }

    #[inline]
    pub(super) fn aligned_in(self, room: &'t mut Aligned) -> EncodedSlice<'t> {
        if self.encoding == TextEncoding::Latin1 {
            return EncodedSlice::latin1(self.bytes);
        }
        EncodedSlice::utf16(self.utf16_in(room))
    }

    #[inline(never)]
    pub(super) fn utf16_in(self, room: &mut Aligned) -> &[u16] {
        let units = self.bytes.as_chunks().0.iter();
        room.extend(units.map(|&it| u16::from_le_bytes(it)));
        room
    }
}

impl<'t> From<Text<'t>> for RacyText<'t> {
    #[inline]
    fn from(text: Text<'t>) -> Self {
        Self {
            bytes: text.bytes.into(),
            encoding: text.encoding,
        }
    }
}

/// Up to 16 bytes as a number, with zeros after them.
#[inline]
pub(super) fn pack(bytes: RacyBytes<'_>) -> u128 {
    let length = bytes.len() as u32;
    if let (Some(first), Some(last)) = (bytes.first::<u64>(), bytes.last::<u64>()) {
        let rest = last.unbounded_shr(128 - 8 * length);
        return u128::from(rest) << 64 | u128::from(first);
    }
    if let (Some(first), Some(last)) = (bytes.first::<u32>(), bytes.last::<u32>()) {
        return (u64::from(last) << (8 * length - 32) | u64::from(first)).into();
    }
    let byte = |at| Some(u32::from(bytes.split_at(at)?.1.first::<u8>()?) << (8 * at));
    (0..3).map_while(byte).sum::<u32>().into()
}

const MASKS: [u128; 17] = {
    let (mut masks, mut length) = ([0; 17], 1);
    while length <= 16 {
        masks[length] = u128::MAX >> (128 - 8 * length);
        length += 1;
    }
    masks
};

/// As [`pack`] for the first `length` of `bytes`, and quicker if more follows.
#[inline]
fn pack_prefix(bytes: RacyBytes<'_>, length: usize) -> u128 {
    match bytes.first::<u128>() {
        Some(first) => first & MASKS[length],
        None => pack(bytes.split_at(length).unwrap().0),
    }
}

#[inline]
pub(super) fn fold(packed: u128, seeds: [u64; 2]) -> u64 {
    let [first, second] = [packed as u64 ^ seeds[0], (packed >> 64) as u64 ^ seeds[1]];
    let product = u128::from(first) * u128::from(second);
    product as u64 ^ (product >> 64) as u64
}

/// How many bytes an index takes.
#[inline]
pub(super) fn index_width(pool_size: usize) -> usize {
    1 + usize::from(pool_size > 0xFF) + 2 * usize::from(pool_size > 0xFFFF)
}

#[inline]
pub(super) fn index_mask(index_width: usize) -> u32 {
    u32::MAX >> (32 - 8 * index_width)
}

/// What does not fit is dropped: getters still run, and the failure is reported at the end.
pub(super) struct Writer {
    /// What has been written, and room that has been initialized.
    bytes: Vec<u8>,
    position: u32,
    pub(super) has_failed: bool,
    /// Neither the next `Writer` nor the allocator must get it with an allocation.
    pub(super) holds_secret: bool,
    /// Of the copies that are not in `bytes`, but count as if they were.
    attached: usize,
    /// What `bytes` was, once that is too small.
    outgrown: Vec<u8>,
    /// How much it took then.
    needed_at_first: usize,
    expected: usize,
}

/// What one `Writer` leaves to the next.
#[derive(Default)]
pub(super) struct Allocation {
    /// `Writer::ROOM_STEP` of them, once a message has needed that.
    bytes: Vec<u8>,
    /// What the last long message took, if nothing could tell in time.
    expected: usize,
}

fn try_grow(bytes: &mut Vec<u8>, capacity: usize, holds_secret: bool) -> bool {
    if !holds_secret || capacity <= bytes.capacity() {
        return bytes.try_reserve_exact(capacity - bytes.len()).is_ok();
    }
    // `realloc` would free the old bytes as they are.
    let mut larger = Vec::new();
    if larger.try_reserve_exact(capacity).is_err() {
        return false;
    }
    larger.extend_from_slice(bytes);
    bun_alloc::secure_zero(bytes);
    *bytes = larger;
    true
}

impl Writer {
    const FIRST_ROOM: usize = 256;
    /// Nothing of the message before is left in it.
    const CLEARED_ROOM: usize = 96;
    pub(super) const ROOM_STEP: usize = 4096;
    /// For what follows something long, which tends to be most of the message.
    const SPARE_ROOM: usize = 64;

    #[inline]
    pub(super) fn len(&self) -> usize {
        self.position as usize
    }

    #[inline]
    pub(super) fn written(&self) -> &[u8] {
        &self.bytes[..self.len()]
    }

    /// As [`pack`], of what has been written.
    #[inline]
    pub(super) fn pack(&self, start: usize, length: usize) -> Option<u128> {
        let rest = self.bytes.get(start..)?;
        (rest.len() >= length).then(|| pack_prefix(rest.into(), length))
    }

    /// What has been written, if it leaves `padding` of the `N` bytes, whose values mean nothing.
    #[inline]
    pub(super) fn padded<const N: usize>(&self, padding: usize) -> Option<&[u8; N]> {
        const { assert!(N <= Self::CLEARED_ROOM) };
        (self.bytes.first_chunk()).filter(|_| self.len() + padding <= N)
    }

    pub(super) fn truncate(&mut self, length: usize) {
        self.position = self.position.min(length as u32);
    }

    pub(super) fn patch_u32(&mut self, at: usize, value: u32) {
        if let Some(place) = self.bytes.get_mut(at..).and_then(<[u8]>::first_chunk_mut) {
            *place = value.to_le_bytes();
        }
    }

    /// Up to a third of its capacity can be left, or more if there is no memory for a copy.
    pub(super) fn take(&mut self) -> Vec<u8> {
        let length = self.len();
        if self.outgrown.is_empty() {
            return self.written().into();
        }
        let has_grown = length > self.needed_at_first + Self::ROOM_STEP;
        self.expected = if has_grown { length + length / 16 } else { 0 };
        let mut copy = Vec::new();
        if length + length / 2 < self.bytes.capacity() && copy.try_reserve_exact(length).is_ok() {
            copy.extend_from_slice(self.written());
            return copy;
        }
        self.bytes.truncate(length);
        self.position = 0;
        core::mem::take(&mut self.bytes)
    }

    #[inline]
    pub(super) fn new(allocation: &mut Allocation) -> Self {
        let mut bytes = core::mem::take(&mut allocation.bytes);
        if let Some(room) = bytes.first_chunk_mut() {
            *room = [0; Self::CLEARED_ROOM];
        }
        Self {
            bytes,
            position: 0,
            has_failed: false,
            holds_secret: false,
            attached: 0,
            outgrown: Vec::new(),
            needed_at_first: 0,
            expected: allocation.expected,
        }
    }

    #[inline]
    pub(super) fn finish(mut self, allocation: &mut Allocation) {
        if self.holds_secret {
            let length = self.len();
            bun_alloc::secure_zero(&mut self.bytes[..length]);
            bun_alloc::secure_zero(&mut self.outgrown);
        }
        let kept = match self.outgrown.is_empty() {
            true => &mut self.bytes,
            false => &mut self.outgrown,
        };
        allocation.bytes = core::mem::take(kept);
        allocation.expected = self.expected;
    }

    /// Leaves no room that has been initialized, if it has to move the bytes.
    #[cold]
    #[inline(never)]
    fn allocate(&mut self, additional: usize) -> bool {
        self.has_failed = self.has_failed || !self.try_allocate(additional);
        !self.has_failed
    }

    fn try_allocate(&mut self, additional: usize) -> bool {
        let length = self.len();
        if additional > MAX_LENGTH - length {
            return false;
        }
        let needed = length + additional;
        if self.bytes.len() < needed.min(Self::ROOM_STEP) && self.outgrown.is_empty() {
            let room = match needed <= Self::FIRST_ROOM {
                true => Self::FIRST_ROOM,
                false => Self::ROOM_STEP,
            };
            if !try_grow(&mut self.bytes, room, self.holds_secret) {
                return false;
            }
            self.bytes.resize(room, 0);
        }
        let capacity = self.bytes.capacity();
        if needed <= capacity {
            return true;
        }
        let generous = match self.outgrown.is_empty() {
            true => needed + Self::SPARE_ROOM,
            false => needed + needed / 4,
        };
        let generous = generous
            .max(capacity * 2)
            .max(self.expected.min(needed * 16));
        let mut totals = [generous, needed + needed / 16, needed].into_iter();
        let mut reserve = |bytes: &mut Vec<u8>| {
            totals.any(|it| try_grow(bytes, it.min(MAX_LENGTH), self.holds_secret))
        };
        if !self.outgrown.is_empty() {
            self.bytes.truncate(length);
            return reserve(&mut self.bytes);
        }
        let mut larger = Vec::new();
        if !reserve(&mut larger) {
            return false;
        }
        larger.extend_from_slice(self.written());
        self.bytes.resize(capacity, 0);
        self.outgrown = core::mem::replace(&mut self.bytes, larger);
        self.needed_at_first = needed;
        true
    }

    /// A hint at what is to come.
    #[inline]
    #[cfg_attr(mordant, allow(error_collapsed_to_bool))] // The write that needs the room asks again.
    pub(super) fn expect(&mut self, additional: usize) {
        if additional > Self::ROOM_STEP {
            self.try_allocate(additional);
        }
    }

    /// `additional` bytes or more, which [`advance`](Self::advance) makes a part of what has been written.
    #[inline]
    pub(super) fn room(&mut self, additional: usize) -> Option<&mut [u8]> {
        if self.bytes.len() - self.len() < additional && !self.make_room(additional) {
            return None;
        }
        Some(&mut self.bytes[self.position as usize..])
    }

    #[cold]
    #[inline(never)]
    fn make_room(&mut self, additional: usize) -> bool {
        if !self.allocate(additional) {
            return false;
        }
        let end = self.len() + additional + Self::ROOM_STEP;
        self.bytes.resize(end.min(self.bytes.capacity()), 0);
        true
    }

    #[inline]
    pub(super) fn advance(&mut self, length: usize) {
        self.position += length as u32;
    }

    /// `append` adds `length` bytes at most, for which the list has the capacity.
    pub(super) fn append_with(&mut self, length: usize, append: impl FnOnce(&mut Vec<u8>)) -> bool {
        let fits = self.bytes.capacity() - self.len() >= length || self.allocate(length);
        if fits {
            self.bytes.truncate(self.len());
            append(&mut self.bytes);
            self.position = self.bytes.len() as u32;
        }
        fits
    }

    /// Whether `additional` more bytes are within the limit.
    pub(super) fn can_take(&self, additional: u64) -> bool {
        additional <= MAX_LENGTH.saturating_sub(self.len() + self.attached) as u64
    }

    pub(super) fn count_attached(&mut self, length: usize) {
        self.attached += length;
    }

    #[inline]
    fn place<const N: usize>(&mut self) -> Option<&mut [u8; N]> {
        let start = self.len();
        self.bytes.get_mut(start..start + N)?.first_chunk_mut()
    }

    #[inline]
    pub(super) fn tagged(&mut self, it: Tagged) {
        match self.place() {
            Some(place) => {
                it.write_to(place);
                self.advance(it.length);
            }
            None => self.tagged_without_room(it.tag, it.payload, it.length),
        }
    }

    #[cold]
    #[inline(never)]
    fn tagged_without_room(&mut self, tag: u8, payload: u64, length: usize) {
        let mut bytes = [0; 9];
        Tagged::new(tag, payload, 8).write_to(&mut bytes);
        self.slice_without_room(&bytes[..length]);
    }

    /// The first `length` bytes of `value`.
    #[inline]
    fn number(&mut self, value: u64, length: usize) {
        match self.place() {
            Some(place) => {
                *place = value.to_le_bytes();
                self.advance(length);
            }
            None => self.number_without_room(value, length),
        }
    }

    #[cold]
    #[inline(never)]
    fn number_without_room(&mut self, value: u64, length: usize) {
        self.slice_without_room(&value.to_le_bytes()[..length]);
    }

    /// The first `N` bytes of `header`, and `length` bytes that have been through [`pack`].
    #[inline]
    pub(super) fn packed<const N: usize>(&mut self, header: u64, packed: u128, length: usize) {
        match self.place::<24>() {
            Some(place) => {
                place[..8].copy_from_slice(&header.to_le_bytes());
                place[N..N + 16].copy_from_slice(&packed.to_le_bytes());
                self.advance(N + length);
            }
            None => self.packed_without_room(header, N, packed, length),
        }
    }

    #[cold]
    #[inline(never)]
    fn packed_without_room(&mut self, header: u64, n: usize, packed: u128, length: usize) {
        self.number(header, n);
        self.slice(&packed.to_le_bytes()[..length]);
    }

    /// The first `N` bytes of `header`, and `bytes`.
    #[inline]
    pub(super) fn with_header<const N: usize>(&mut self, header: u64, bytes: &[u8]) {
        if bytes.len() <= 16 {
            self.packed::<N>(header, pack(bytes.into()), bytes.len());
        } else {
            self.number(header, N);
            self.slice(bytes);
        }
    }

    /// The first `N` bytes of `header`, and the low byte of each of `units`.
    #[inline]
    pub(super) fn narrowed_with_header<const N: usize>(&mut self, header: u64, units: &[u16]) {
        self.number(header, N);
        let mut bytes = [0; 256];
        for chunk in units.chunks(bytes.len()) {
            bun_core::strings::copy_u16_into_u8(&mut bytes, chunk);
            self.slice(&bytes[..chunk.len()]);
        }
    }

    #[inline]
    pub(super) fn slice(&mut self, bytes: &[u8]) {
        let start = self.len();
        match self.bytes[start..].get_mut(..bytes.len()) {
            Some(place) => {
                place.copy_from_slice(bytes);
                self.advance(bytes.len());
            }
            None => self.slice_without_room(bytes),
        }
    }

    #[cold]
    #[inline(never)]
    fn slice_without_room(&mut self, bytes: &[u8]) {
        if self.allocate(bytes.len()) {
            self.bytes.truncate(self.len());
            self.bytes.extend_from_slice(bytes);
            self.position = self.bytes.len() as u32;
            let room = if bytes.len() < Self::ROOM_STEP {
                Self::ROOM_STEP
            } else {
                Self::SPARE_ROOM
            };
            self.bytes
                .resize((self.len() + room).min(self.bytes.capacity()), 0);
        }
    }

    #[inline]
    pub(super) fn u8(&mut self, value: u8) {
        self.number(value.into(), 1);
    }

    #[inline]
    pub(super) fn u32(&mut self, value: u32) {
        self.number(value.into(), 4);
    }

    #[inline]
    pub(super) fn u64(&mut self, value: u64) {
        self.number(value, 8);
    }

    #[inline]
    pub(super) fn tagged_u8(&mut self, tag: u8, value: u8) {
        self.number(u16::from_le_bytes([tag, value]).into(), 2);
    }

    #[inline]
    pub(super) fn tagged_u32(&mut self, tag: u8, value: u32) {
        self.number(u64::from(value) << 8 | u64::from(tag), 5);
    }

    #[inline]
    pub(super) fn tagged_u64(&mut self, tag: u8, value: u64) {
        self.tagged(Tagged::new(tag, value, 8));
    }

    pub(super) fn boolean(&mut self, value: bool) {
        self.u32(value.into());
    }

    pub(super) fn counted(&mut self, bytes: &[u8]) {
        self.u32(bytes.len() as u32);
        self.slice(bytes);
    }

    #[inline]
    pub(super) fn object_reference(&mut self, index: u32, pool_size: usize) {
        let bytes = u64::from(index) << 8 | u64::from(tag::OBJECT_REFERENCE);
        self.number(bytes, 1 + index_width(pool_size));
    }

    #[inline]
    pub(super) fn pooled_string(&mut self, index: u32, index_width: usize) {
        let bytes = u64::from(index) << 32 | u64::from(STRING_POOL);
        self.number(bytes, 4 + index_width);
    }

    /// With the tag of a value.
    #[inline]
    pub(super) fn pooled_string_value(&mut self, index: u32, index_width: usize) {
        let bytes = u64::from(index) << 32 | u64::from(STRING_POOL);
        self.tagged(Tagged::new(tag::STRING, bytes, 4 + index_width));
    }
}

#[inline]
pub(super) fn text_header(text: Text<'_>) -> u32 {
    let byte_length = text.bytes.len();
    // No string is longer than `i32::MAX` characters. The reader takes no header that is not `is_inline`.
    match text.encoding {
        TextEncoding::Latin1 => byte_length as u32 | IS_8BIT,
        TextEncoding::Utf16 => (byte_length / 2) as u32,
    }
}

/// Whether the characters follow.
#[inline]
pub(super) fn is_inline(header: u32) -> bool {
    header & !IS_8BIT < i32::MAX as u32 / 2
}

/// Of the characters that follow what [`text_header`] made.
#[inline]
pub(super) fn byte_length(header: u32) -> usize {
    ((header & !IS_8BIT) as usize) << u8::from(header & IS_8BIT == 0)
}

/// The string at the start of `bytes`, which is not in the pool, and what follows.
pub(super) fn split_text(bytes: &[u8]) -> Option<(Text<'_>, &[u8])> {
    let (&header, rest) = bytes.split_first_chunk()?;
    let header = u32::from_le_bytes(header);
    let (text, rest) = rest.split_at_checked(byte_length(header))?;
    Some((Text::new(text, encoding_in_header(header)), rest))
}

impl Writer {
    /// A string that is not in the pool.
    pub(super) fn text(&mut self, text: Text<'_>) {
        self.with_header::<4>(text_header(text).into(), text.bytes);
    }
}

impl bun_io::Write for Writer {
    fn write_all(&mut self, bytes: &[u8]) -> bun_io::Result<()> {
        self.slice(bytes);
        Ok(())
    }
}

/// The value, and how many bytes it takes with its tag.
#[inline]
pub(super) fn decode_immediate<'a>(tag: u8, payload: u64) -> Option<(JsLocal<'a>, usize)> {
    Some(match tag {
        tag::INT => (JsLocal::int32(payload as i32), 5),
        tag::DOUBLE => (JsLocal::number(f64::from_bits(payload)), 9),
        tag::UNDEFINED => (JsLocal::UNDEFINED, 1),
        tag::NULL => (JsLocal::NULL, 1),
        tag::ZERO => (JsLocal::int32(0), 1),
        tag::ONE => (JsLocal::int32(1), 1),
        tag::FALSE => (JsLocal::boolean(false), 1),
        tag::TRUE => (JsLocal::boolean(true), 1),
        _ => return None,
    })
}

#[derive(Clone, Copy)]
pub(super) struct Reader<'i> {
    pub(super) rest: RacyBytes<'i>,
}

pub(super) enum StringHeader {
    Terminator,
    Pooled,
    Attached,
    Inline(u32),
}

macro_rules! numbers {
    ($($number:ident)+) => {$(
        #[inline]
        pub(super) fn $number(&mut self) -> Result<$number> {
            let first = self.rest.first().ok_or(Failure::Invalid)?;
            self.skip(size_of::<$number>())?;
            Ok(first)
        }
    )+};
}

impl<'i> Reader<'i> {
    numbers!(u8 u16 u32 u64 f64);

    #[inline]
    pub(super) fn take(&mut self, length: u64) -> Result<RacyBytes<'i>> {
        let (taken, rest) = (self.rest.split_at(length as usize)).ok_or(Failure::Invalid)?;
        self.rest = rest;
        Ok(taken)
    }

    #[inline]
    pub(super) fn skip(&mut self, length: usize) -> Result<()> {
        self.rest = self.rest.split_at(length).ok_or(Failure::Invalid)?.1;
        Ok(())
    }

    /// The next tag, and the eight bytes after it. `None` close to the end.
    #[inline]
    pub(super) fn peek(self) -> Option<(u8, u64)> {
        let (both, _) = self.rest.split_at(9)?;
        Some((both.first()?, both.last()?))
    }

    /// As [`peek`](Self::peek), when that has failed. What is past the end is zero.
    #[inline]
    pub(super) fn peek_last(mut self) -> Result<(u8, u64)> {
        Ok((self.u8()?, pack(self.rest) as u64))
    }

    /// As [`immediate`](Self::immediate), but consumes nothing if it is something else or close to the end.
    #[inline]
    pub(super) fn try_immediate<'a>(&mut self) -> Option<JsLocal<'a>> {
        let (tag, payload) = self.peek()?;
        let (value, length) = decode_immediate(tag, payload)?;
        self.skip(length).ok()?;
        Some(value)
    }

    /// With its tag.
    #[inline]
    pub(super) fn immediate<'a>(&mut self) -> Result<JsLocal<'a>> {
        let (tag, payload) = self.peek().map_or_else(|| self.peek_last(), Ok)?;
        let (value, length) = decode_immediate(tag, payload).ok_or(Failure::Invalid)?;
        self.take(length as u64)?;
        Ok(value)
    }

    /// Anything negative is `true`.
    pub(super) fn boolean(&mut self) -> Result<bool> {
        match self.u32()? as i32 {
            0 => Ok(false),
            2.. => Err(Failure::Invalid),
            _ => Ok(true),
        }
    }

    pub(super) fn counted(&mut self) -> Result<RacyBytes<'i>> {
        let length = self.u32()?;
        self.take(length.into())
    }

    /// `count:u32`, and as many items of `N` bytes.
    #[inline]
    pub(super) fn counted_chunks<const N: u64>(&mut self) -> Result<RacyBytes<'i>> {
        let count = self.u32()?;
        self.take(u64::from(count) * N)
    }

    /// Consumes the next byte if it is `tag`.
    #[inline]
    pub(super) fn skip_if(&mut self, tag: u8) -> bool {
        self.rest.first() == Some(tag) && self.skip(1).is_ok()
    }

    #[inline]
    pub(super) fn is_at_terminator(self) -> bool {
        self.rest.first() == Some(TERMINATOR)
    }

    #[inline]
    pub(super) fn skip_terminator(&mut self) -> bool {
        self.is_at_terminator() && self.skip(4).is_ok()
    }

    #[inline]
    pub(super) fn index(&mut self, pool_size: usize) -> Result<usize> {
        let index = match pool_size {
            0..=0xFF => self.u8()?.into(),
            0x100..=0xFFFF => self.u16()?.into(),
            _ => self.u32()? as usize,
        };
        if index < pool_size {
            Ok(index)
        } else {
            Err(Failure::Invalid)
        }
    }

    #[inline]
    pub(super) fn string_header(&mut self) -> Result<StringHeader> {
        let header = self.u32()?;
        if is_inline(header) {
            return Ok(StringHeader::Inline(header));
        }
        match header {
            TERMINATOR => Ok(StringHeader::Terminator),
            STRING_POOL => Ok(StringHeader::Pooled),
            ATTACHED_STRING => Ok(StringHeader::Attached),
            _ => Err(Failure::Invalid),
        }
    }

    /// What follows `header`.
    #[inline]
    pub(super) fn text(&mut self, header: u32) -> Result<RacyText<'i>> {
        Ok(RacyText {
            bytes: self.take(byte_length(header) as u64)?,
            encoding: encoding_in_header(header),
        })
    }

    /// What follows `LATIN1` or `UTF16`.
    #[inline]
    pub(super) fn short_text(&mut self, tag: u8) -> Result<RacyText<'i>> {
        let byte_length = self.u8()?;
        Ok(RacyText {
            bytes: self.take(byte_length.into())?,
            encoding: encoding_of_tag(tag),
        })
    }

    /// With its header, if it is not in the pool.
    pub(super) fn inline_text(&mut self) -> Result<RacyText<'i>> {
        match self.string_header()? {
            StringHeader::Inline(header) => self.text(header),
            _ => Err(Failure::Invalid),
        }
    }
}
