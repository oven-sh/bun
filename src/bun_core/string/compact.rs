//! A string of one word, which takes no allocation and no reference count if it is short.

use core::mem::ManuallyDrop;
use core::num::NonZeroUsize;
use core::ptr::NonNull;

use bun_alloc::AllocError;

use crate::strings::CodeUnits;
use crate::{EncodedSlice, WTFString, WTFStringImplExt as _, WTFStringImplStruct};

const _: () = assert!(cfg!(target_endian = "little") && size_of::<usize>() == 8);
const _: () = assert!(align_of::<WTFStringImplStruct>() > 1);

/// The first byte is `length * 2 + 1`. Latin-1 follows, and then zeros.
#[derive(Clone, Copy, PartialEq, Eq)]
#[repr(transparent)]
pub struct InlineString(NonZeroUsize);

impl InlineString {
    pub const CAPACITY: usize = 7;

    #[inline]
    fn pack(characters: usize, length: usize) -> Self {
        Self(NonZeroUsize::MIN | (characters << 8 | length << 1))
    }

    #[inline]
    pub fn from_latin1(latin1: &[u8]) -> Option<Self> {
        let length = latin1.len();
        let byte = |at: usize| usize::from(latin1[at]) << (8 * at);
        let four = |bytes: &[u8; 4]| u32::from_le_bytes(*bytes) as usize;
        let characters = match length {
            0 => 0,
            1..4 => byte(0) | byte(length / 2) | byte(length - 1),
            4..=Self::CAPACITY => {
                four(latin1.first_chunk()?) | four(latin1.last_chunk()?) << (8 * (length - 4))
            }
            _ => return None,
        };
        Some(Self::pack(characters, length))
    }

    /// The one with the same code units, whatever the width of `text`.
    #[inline]
    pub fn equal_to(text: EncodedSlice<'_>) -> Option<Self> {
        #[cold]
        fn narrow(utf16: &[u16]) -> Option<InlineString> {
            let mut latin1 = [0; InlineString::CAPACITY];
            let latin1 = latin1.get_mut(..utf16.len())?;
            for (to, &unit) in latin1.iter_mut().zip(utf16) {
                *to = u8::try_from(unit).ok()?;
            }
            InlineString::from_latin1(latin1)
        }
        match text.code_units() {
            CodeUnits::U8(latin1) => Self::from_latin1(latin1),
            CodeUnits::U16(utf16) => narrow(utf16),
        }
    }

    #[inline]
    pub fn latin1(&self) -> &[u8] {
        // SAFETY: it is an integer of eight bytes.
        let bytes = unsafe { &*core::ptr::from_ref(self).cast::<[u8; 8]>() };
        &bytes[1..][..(self.bits() >> 1) & Self::CAPACITY]
    }

    /// Odd, and the same only for the same characters.
    #[inline]
    pub fn bits(self) -> usize {
        self.0.get()
    }

    /// Ordered as the code units are.
    #[inline]
    pub fn sort_key(self) -> u64 {
        self.bits().rotate_right(8).swap_bytes() as u64
    }
}

/// An [`InlineString`] if the address is odd, and otherwise a [`WTFString`], which can be short too.
#[repr(transparent)]
pub struct CompactString(NonNull<WTFStringImplStruct>);

pub enum CompactRef<'s> {
    Inline(&'s InlineString),
    Allocated(&'s WTFString),
}

impl CompactString {
    #[inline]
    pub fn empty() -> Self {
        InlineString::pack(0, 0).into()
    }

    #[inline]
    pub fn try_from_latin1(latin1: &[u8]) -> Result<Self, AllocError> {
        match InlineString::from_latin1(latin1) {
            Some(inline) => Ok(inline.into()),
            None => WTFString::try_from_latin1(latin1).map(Self::from),
        }
    }

    /// Of `latin1[..length]`. What follows lets it read a short one with one load.
    #[inline]
    pub fn try_from_prefix(latin1: &[u8], length: usize) -> Result<Self, AllocError> {
        match latin1.first_chunk() {
            Some(&word) if length <= InlineString::CAPACITY => {
                let characters = usize::from_le_bytes(word) & !(usize::MAX << (8 * length));
                Ok(InlineString::pack(characters, length).into())
            }
            _ => Self::try_from_latin1(&latin1[..length]),
        }
    }

    #[inline]
    pub fn get(&self) -> CompactRef<'_> {
        let word = core::ptr::from_ref(self);
        // SAFETY: both are transparent words, and the lowest bit says which one this was made from.
        unsafe {
            match self.0.addr().get() & 1 {
                0 => CompactRef::Allocated(&*word.cast()),
                _ => CompactRef::Inline(&*word.cast()),
            }
        }
    }

    #[inline]
    pub fn as_inline(&self) -> Option<InlineString> {
        match self.get() {
            CompactRef::Inline(inline) => Some(*inline),
            CompactRef::Allocated(_) => None,
        }
    }

    #[inline]
    pub fn into_allocated(self) -> Result<WTFString, InlineString> {
        match ManuallyDrop::new(self).get() {
            CompactRef::Inline(inline) => Err(*inline),
            // SAFETY: `self` is not dropped, so its ref moves.
            CompactRef::Allocated(string) => Ok(unsafe { core::ptr::read(string) }),
        }
    }

    #[inline]
    pub fn try_into_wtf(self) -> Result<WTFString, AllocError> {
        (self.into_allocated()).or_else(|it| WTFString::try_from_latin1(it.latin1()))
    }

    /// So that each JS string that is made of it has the same characters. A VM has the shortest already.
    #[inline]
    pub fn allocate(&mut self) {
        if let CompactRef::Inline(inline) = self.get()
            && inline.latin1().len() > 1
            && let Ok(string) = WTFString::try_from_latin1(inline.latin1())
        {
            *self = string.into();
        }
    }

    /// It takes no ref on a string that a VM has already.
    #[inline]
    pub fn clone_for_js(&self) -> Self {
        if let CompactRef::Allocated(string) = self.get()
            && string.length() <= 1
            && string.is_8bit()
            && let Some(inline) = InlineString::from_latin1(string.latin1_slice())
        {
            return inline.into();
        }
        self.clone()
    }

    #[inline]
    pub fn to_encoded_slice(&self) -> EncodedSlice<'_> {
        match self.get() {
            CompactRef::Inline(inline) => EncodedSlice::latin1(inline.latin1()),
            CompactRef::Allocated(string) => string.to_encoded_slice(),
        }
    }

    #[inline]
    pub fn byte_length(&self) -> usize {
        match self.get() {
            CompactRef::Inline(inline) => inline.latin1().len(),
            CompactRef::Allocated(string) => string.byte_length(),
        }
    }
}

impl From<InlineString> for CompactString {
    #[inline]
    fn from(inline: InlineString) -> Self {
        Self(NonNull::without_provenance(inline.0))
    }
}

impl From<WTFString> for CompactString {
    #[inline]
    fn from(string: WTFString) -> Self {
        // SAFETY: both are a transparent pointer that owns a ref. Its address is even.
        unsafe { core::mem::transmute::<WTFString, Self>(string) }
    }
}

impl PartialEq for CompactString {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        match (self.get(), other.get()) {
            (CompactRef::Inline(a), CompactRef::Inline(b)) => a == b,
            (CompactRef::Allocated(a), CompactRef::Allocated(b)) => a.eq_code_units(b),
            _ => (self.to_encoded_slice()).eq_code_units(other.to_encoded_slice()),
        }
    }
}

impl Clone for CompactString {
    #[inline]
    fn clone(&self) -> Self {
        match self.get() {
            CompactRef::Inline(_) => Self(self.0),
            CompactRef::Allocated(string) => string.clone().into(),
        }
    }
}

impl Drop for CompactString {
    #[inline]
    fn drop(&mut self) {
        drop(Self(self.0).into_allocated());
    }
}
