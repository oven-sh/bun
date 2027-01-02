use core::mem::MaybeUninit;

use bun_alloc::AllocError;

use crate::slice_as_bytes;
use crate::string::{EncodedSlice, String, Utf8Bytes, code_units};
use crate::strings::{self, CodeUnits};
use crate::vec::{BorrowedBuf, BorrowedCursor};

// The struct layout lives in `bun_alloc` (lowest-tier crate).
pub use bun_alloc::{WTFStringImpl, WTFStringImplPtr, WTFStringImplStruct};

/// Behaves like `WTF::Ref<WTF::StringImpl>`. The
/// [`crate::external_shared::ExternalSharedDescriptor`] impl lives alongside
/// the trait in `bun_core::external_shared` (orphan rule: trait owner gets
/// the impl since the type is foreign — defined in `bun_alloc`).
pub use crate::external_shared::WTFString;

impl From<&WTFStringImplStruct> for WTFString {
    #[inline]
    fn from(string: &WTFStringImplStruct) -> Self {
        // SAFETY: it is alive, and only C++ makes one.
        unsafe { Self::clone_from_raw(core::ptr::from_ref(string).cast_mut()) }
    }
}

unsafe extern "C" {
    safe fn WTFStringImpl__empty() -> &'static WTFStringImplStruct;
    /// SAFETY: the characters are written before they are read.
    fn WTFStringImpl__tryCreateUninitialized8(length: usize) -> Option<WTFString>;
    /// SAFETY: as above.
    fn WTFStringImpl__tryCreateUninitialized16(length: usize) -> Option<WTFString>;
    safe fn WTFStringImpl__costDuringGC(this: &WTFStringImplStruct) -> usize;
    safe fn WTFStringImpl__cost(this: &WTFStringImplStruct) -> usize;
    safe fn WTFStringImpl__ownsCharacters(this: &WTFStringImplStruct) -> bool;
    safe fn WTFStringImpl__toWellFormed(this: WTFString) -> WTFString;
}

/// A constructor fails when the string is longer than the engine allows, or there is no memory for it.
impl WTFString {
    #[inline]
    pub fn empty() -> Self {
        WTFStringImpl__empty().into()
    }

    /// Aborts unless `fill` writes `length` characters.
    #[inline]
    pub fn try_latin1_with(
        length: usize,
        fill: impl FnOnce(BorrowedCursor<'_, u8>),
    ) -> Result<Self, AllocError> {
        Ok(Self::try_latin1_if_filled(length, fill)?.expect("it is filled"))
    }

    /// `None` unless `fill` writes `length` characters.
    #[inline]
    pub fn try_latin1_if_filled(
        length: usize,
        fill: impl FnOnce(BorrowedCursor<'_, u8>),
    ) -> Result<Option<Self>, AllocError> {
        if length == 0 {
            return Ok(Some(Self::empty()));
        }
        // SAFETY: nothing else has the string, which has room for `length` characters. It is only returned if all are written.
        let (string, characters) = unsafe {
            let string = WTFStringImpl__tryCreateUninitialized8(length).ok_or(AllocError)?;
            let start = string.m_ptr.latin1.cast_mut().cast::<MaybeUninit<u8>>();
            (string, core::slice::from_raw_parts_mut(start, length))
        };
        let mut characters = BorrowedBuf::from(characters);
        fill(characters.unfilled());
        Ok((characters.len() == length).then_some(string))
    }

    /// As [`try_latin1_with`](Self::try_latin1_with).
    #[inline]
    pub fn try_utf16_with(
        length: usize,
        fill: impl FnOnce(BorrowedCursor<'_, u16>),
    ) -> Result<Self, AllocError> {
        Ok(Self::try_utf16_if_filled(length, fill)?.expect("it is filled"))
    }

    /// `None` unless `fill` writes `length` characters.
    #[inline]
    pub fn try_utf16_if_filled(
        length: usize,
        fill: impl FnOnce(BorrowedCursor<'_, u16>),
    ) -> Result<Option<Self>, AllocError> {
        if length == 0 {
            return Ok(Some(Self::empty()));
        }
        // SAFETY: as in `try_latin1_if_filled`.
        let (string, characters) = unsafe {
            let string = WTFStringImpl__tryCreateUninitialized16(length).ok_or(AllocError)?;
            let start = string.m_ptr.utf16.cast_mut().cast::<MaybeUninit<u16>>();
            (string, core::slice::from_raw_parts_mut(start, length))
        };
        let mut characters = BorrowedBuf::from(characters);
        fill(characters.unfilled());
        Ok((characters.len() == length).then_some(string))
    }

    #[inline]
    pub fn try_from_latin1(latin1: &[u8]) -> Result<Self, AllocError> {
        Self::try_latin1_with(latin1.len(), |mut to| to.append(latin1))
    }

    /// Of Latin-1 or UTF-16.
    #[inline]
    pub fn try_copy(text: EncodedSlice<'_>) -> Result<Self, AllocError> {
        match text.code_units() {
            CodeUnits::U8(latin1) => Self::try_from_latin1(latin1),
            CodeUnits::U16(utf16) => Self::try_utf16_with(utf16.len(), |mut to| to.append(utf16)),
        }
    }

    /// What is no UTF-8 becomes U+FFFD.
    pub fn try_from_utf8(utf8: &[u8]) -> Result<Self, AllocError> {
        if strings::is_all_ascii(utf8) {
            return Self::try_from_latin1(utf8);
        }
        match strings::first_non_ascii_usize(utf8).and_then(|it| strings::utf8_to_latin1(utf8, it))
        {
            Some(latin1) => Self::try_from_latin1(&latin1),
            None => Self::try_from_string(String::clone_utf8(utf8)),
        }
    }

    /// It shares the characters of a string of the engine. It fails for a dead one.
    pub fn try_from_string(string: String) -> Result<Self, AllocError> {
        if string.tag() == super::Tag::WTFStringImpl {
            return string.into_wtf().ok_or(AllocError);
        }
        if string.is_dead() {
            return Err(AllocError);
        }
        if string.is_empty() {
            return Ok(Self::empty());
        }
        (string.to_encoded_slice().to_owned_string().into_wtf()).ok_or(AllocError)
    }

    /// Of Latin-1 and UTF-16. It also fails above [`String::max_length`].
    #[inline]
    pub fn try_concat<'p>(
        parts: impl IntoIterator<Item = EncodedSlice<'p>, IntoIter: Clone>,
    ) -> Result<Self, AllocError> {
        Self::try_join(parts, b"")
    }

    /// As [`try_concat`](Self::try_concat), with `separator` between the parts.
    #[inline]
    pub fn try_join<'p>(
        parts: impl IntoIterator<Item = EncodedSlice<'p>, IntoIter: Clone>,
        separator: &[u8],
    ) -> Result<Self, AllocError> {
        let parts = parts.into_iter();
        let (length, is_16bit) = parts.clone().fold((0, false), |(length, is_16bit), part| {
            (
                length + separator.len() + part.len,
                is_16bit | part.is_16bit(),
            )
        });
        let length = length.saturating_sub(separator.len());
        Self::try_join_measured((length, is_16bit), parts, separator)
    }

    /// With `new` for each `old`, which is ASCII. It also fails above [`String::max_length`].
    pub fn try_copy_expanding(
        text: EncodedSlice<'_>,
        old: u8,
        new: &[u8],
    ) -> Result<Self, AllocError> {
        let count = text.count(|unit| unit == u16::from(old));
        let length = text.len - count + count * new.len();
        Self::try_join_measured((length, text.is_16bit()), text.split_ascii(old), new)
    }

    #[inline]
    fn try_join_measured<'p>(
        (length, is_16bit): (usize, bool),
        parts: impl Iterator<Item = EncodedSlice<'p>>,
        separator: &[u8],
    ) -> Result<Self, AllocError> {
        if length > String::max_length() {
            return Err(AllocError);
        }
        let parts = parts.zip(core::iter::once(&[][..]).chain(core::iter::repeat(separator)));
        if !is_16bit {
            return Self::try_latin1_with(length, |mut to| {
                for (part, before) in parts {
                    debug_assert!(!part.is_utf8());
                    if !before.is_empty() {
                        to.append(before);
                    }
                    to.append(part.slice());
                }
            });
        }
        Self::try_utf16_with(length, |mut to| {
            for (part, before) in parts {
                append_widened(to.reborrow(), before);
                match part.code_units() {
                    CodeUnits::U8(latin1) => append_widened(to.reborrow(), latin1),
                    CodeUnits::U16(utf16) => to.append(utf16),
                }
            }
        })
    }

    /// `self`, if there is nothing to change.
    pub fn try_into_ascii_lowercase(self) -> Result<Self, AllocError> {
        let text = self.to_encoded_slice();
        if !text.has_ascii_uppercase() {
            return Ok(self);
        }
        Self::try_copy_ascii_lowercase(text)
    }

    pub fn try_copy_ascii_lowercase(text: EncodedSlice<'_>) -> Result<Self, AllocError> {
        match text.code_units() {
            CodeUnits::U8(latin1) => Self::try_latin1_with(latin1.len(), |to| {
                bun_highway::copy_ascii_lowercase(latin1, to);
            }),
            CodeUnits::U16(utf16) => Self::try_utf16_with(utf16.len(), |to| {
                bun_highway::copy_ascii_lowercase16(utf16, to);
            }),
        }
    }

    pub fn try_copy_replacing(
        text: EncodedSlice<'_>,
        old: u8,
        new: u8,
    ) -> Result<Self, AllocError> {
        match text.code_units() {
            CodeUnits::U8(latin1) => Self::try_latin1_with(latin1.len(), |to| {
                append_mapped(to, latin1, |unit| if unit == old { new } else { unit });
            }),
            CodeUnits::U16(utf16) => Self::try_utf16_with(utf16.len(), |to| {
                let (old, new) = (u16::from(old), u16::from(new));
                append_mapped(to, utf16, |unit| if unit == old { new } else { unit });
            }),
        }
    }

    /// With U+FFFD for each unpaired surrogate.
    #[inline]
    pub fn into_well_formed(self) -> Self {
        if self.is_8bit() {
            return self;
        }
        WTFStringImpl__toWellFormed(self)
    }

    /// For a string that is kept and can be used as a property name many times. A 16-bit one with a Latin-1 text cannot
    /// become the atom, so each use would look that up: it gives way to an 8-bit copy.
    #[inline]
    pub fn into_name(self) -> Self {
        /// The GC is not told of the copy.
        const MAX_COPIED_LENGTH: usize = 128;
        // To release a string that does not own its characters can run the finalizer of an addon.
        if self.is_8bit() || !WTFStringImpl__ownsCharacters(&self) {
            return self;
        }
        let text = EncodedSlice::utf16(self.utf16_slice());
        if text.len > MAX_COPIED_LENGTH || !text.is_latin1() {
            return self;
        }
        let fill = |to: BorrowedCursor<'_, u8>| bun_highway::copy_u16_to_u8(self.utf16_slice(), to);
        Self::try_latin1_with(text.len, fill).unwrap_or(self)
    }
}

fn append_widened(to: BorrowedCursor<'_, u16>, latin1: &[u8]) {
    append_mapped(to, latin1, u16::from);
}

#[inline]
pub fn append_mapped<T: Copy, U: Copy>(
    mut to: BorrowedCursor<'_, U>,
    from: &[T],
    map: impl Fn(T) -> U,
) {
    // SAFETY: nothing is made uninitialized, and as many are written as are counted.
    unsafe {
        for (to, &from) in to.as_mut()[..from.len()].iter_mut().zip(from) {
            to.write(map(from));
        }
        to.advance(from.len());
    }
}

/// A string that any number of threads can hold.
#[repr(transparent)]
#[derive(Clone)]
pub struct SharedString(WTFString);

// SAFETY: it belongs to no VM. All that is written in it is its state word, the count and the flags, which WTF and Rust read and write atomically.
unsafe impl Send for SharedString {}
// SAFETY: as above.
unsafe impl Sync for SharedString {}

unsafe extern "C" {
    safe fn WTFStringImpl__tryCopyToShare(this: &WTFStringImplStruct) -> Option<SharedString>;
}

impl SharedString {
    pub fn try_copy(string: &WTFStringImplStruct) -> Option<Self> {
        WTFStringImpl__tryCopyToShare(string)
    }
}

impl core::ops::Deref for SharedString {
    type Target = WTFStringImplStruct;
    #[inline]
    fn deref(&self) -> &WTFStringImplStruct {
        &self.0
    }
}

/// Extension methods on [`WTFStringImplStruct`] that depend on
/// `bun_core` types ([`Utf8Bytes`], `crate::ZBox`) or
/// `crate::strings::*` transcoding. Kept as a trait because the struct is
/// defined in `bun_alloc` and an inherent `impl` here would violate the orphan
/// rule. Glob-imported via `bun_core::WTFStringImplExt` so method-call syntax
/// keeps working at every existing callsite.
pub trait WTFStringImplExt {
    fn to_encoded_slice(&self) -> EncodedSlice<'_>;
    fn to_utf8(&self) -> Utf8Bytes<'_>;
    fn to_owned_slice_z(&self) -> crate::ZBox;
    fn eq_code_units(&self, other: &WTFStringImplStruct) -> bool;
    fn eq_ignore_ascii_case(&self, other: EncodedSlice<'_>) -> bool;
    fn can_use_as_utf8(&self) -> bool;
    fn utf8_byte_length(&self) -> usize;
    fn utf8_slice(&self) -> &[u8];
    /// The share of its characters that one ref stands for.
    fn cost_during_gc(&self) -> usize;
    /// The size of its characters the first time, then 0. It is what a new JS string reports to the GC.
    fn take_cost(&self) -> usize;
}

impl WTFStringImplExt for WTFStringImplStruct {
    #[inline]
    fn cost_during_gc(&self) -> usize {
        WTFStringImpl__costDuringGC(self)
    }

    #[inline]
    fn take_cost(&self) -> usize {
        WTFStringImpl__cost(self)
    }

    #[inline]
    fn eq_code_units(&self, other: &WTFStringImplStruct) -> bool {
        #[inline(never)]
        fn compare(a: &WTFStringImplStruct, b: &WTFStringImplStruct) -> bool {
            let (is_a_8bit, is_b_8bit) = (a.is_8bit(), b.is_8bit());
            if is_a_8bit & is_b_8bit {
                let (a, b) = (a.latin1_slice(), b.latin1_slice());
                return a.len() == b.len() && code_units::bytes_eq(a, b);
            }
            core::hint::cold_path();
            if is_a_8bit == is_b_8bit {
                let [a, b] = [a, b].map(|it| slice_as_bytes(it.utf16_slice()));
                return a.len() == b.len() && code_units::bytes_eq(a, b);
            }
            let (narrow, wide) = if is_a_8bit { (a, b) } else { (b, a) };
            let (narrow, wide) = (narrow.latin1_slice(), wide.utf16_slice());
            narrow.first().map(|&it| u16::from(it)).as_ref() == wide.first()
                && EncodedSlice::latin1(narrow).eq_code_units(EncodedSlice::utf16(wide))
        }
        self.length() == other.length() && (core::ptr::eq(self, other) || compare(self, other))
    }

    #[inline]
    fn eq_ignore_ascii_case(&self, other: EncodedSlice<'_>) -> bool {
        #[inline(never)]
        fn compare_latin1(this: &WTFStringImplStruct, other: &[u8]) -> bool {
            if this.is_8bit() {
                let this = this.latin1_slice();
                return core::ptr::eq(this, other)
                    || (this.len() == other.len()
                        && code_units::latin1_eq_ignore_ascii_case(this, other));
            }
            compare_wide(this, EncodedSlice::latin1(other))
        }
        #[inline(never)]
        fn compare_wide(this: &WTFStringImplStruct, other: EncodedSlice<'_>) -> bool {
            this.to_encoded_slice().eq_ignore_ascii_case(other)
        }
        self.length() as usize == other.len
            && match other.code_units() {
                CodeUnits::U8(other) => compare_latin1(self, other),
                CodeUnits::U16(_) => compare_wide(self, other),
            }
    }

    #[inline]
    fn to_encoded_slice(&self) -> EncodedSlice<'_> {
        if self.is_8bit() {
            EncodedSlice::latin1(self.latin1_slice())
        } else {
            EncodedSlice::utf16(self.utf16_slice())
        }
    }

    /// Borrows the impl's own bytes when 8-bit all-ASCII (no ref taken);
    /// transcodes otherwise.
    #[inline]
    fn to_utf8(&self) -> Utf8Bytes<'_> {
        if self.is_8bit() {
            if let Some(utf8) = strings::to_utf8_from_latin1(self.latin1_slice()) {
                return Utf8Bytes::Owned(utf8);
            }

            return Utf8Bytes::Borrowed(self.latin1_slice());
        }

        Utf8Bytes::Owned(strings::to_utf8_alloc(self.utf16_slice()))
    }

    /// Allocates a NUL-terminated UTF-8 copy.
    /// `.len()` excludes the sentinel.
    fn to_owned_slice_z(&self) -> crate::ZBox {
        if self.is_8bit() {
            if let Some(utf8) = strings::to_utf8_from_latin1_z(self.latin1_slice()) {
                return utf8;
            }
            // ASCII: copy bytes; ZBox appends the NUL.
            return crate::ZBox::from_vec_with_nul(self.latin1_slice().to_vec());
        }
        strings::to_utf8_alloc_z(self.utf16_slice())
    }

    /// Avoid using this in code paths that are about to get the string as
    /// UTF-8; use `to_utf8` there instead.
    fn can_use_as_utf8(&self) -> bool {
        self.is_8bit() && strings::is_all_ascii(self.latin1_slice())
    }

    fn utf8_byte_length(&self) -> usize {
        if self.is_8bit() {
            let input = self.latin1_slice();
            if !input.is_empty() {
                // latin1→utf8 length: each high byte becomes 2 utf8 bytes.
                strings::element_length_latin1_into_utf8(input)
            } else {
                0
            }
        } else {
            let input = self.utf16_slice();
            if !input.is_empty() {
                strings::element_length_utf16_into_utf8(input)
            } else {
                0
            }
        }
    }

    /// Caller must ensure that the string is 8-bit and ASCII.
    #[inline]
    fn utf8_slice(&self) -> &[u8] {
        debug_assert!(self.can_use_as_utf8());
        self.raw_bytes(self.length() as usize)
    }
}

// `WTF::parseDouble` lives in `bun_core::fmt` (tier-0) so `bun_interchange`
// (yaml/toml) and `bun_js_parser::lexer` can call it without a string dep.
pub use crate::fmt::{InvalidCharacter, parse_double};
