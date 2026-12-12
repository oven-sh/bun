//! The names of header fields that take no memory in a list.

use bun_core::EncodedSlice;
use bun_core::strings::{self, CodeUnits};

pub use crate::generated_bindgen::fetch_headers::HTTPHeaderName;

const MAX_LENGTH: usize = b"cross-origin-embedder-policy-report-only".len();

/// `name` has two bytes at least.
#[inline]
const fn slot_of(name: &[u8]) -> usize {
    let length = name.len();
    let bytes = [length as u8, name[0], name[length / 2], name[length - 2]];
    ((u32::from_le_bytes(bytes) | 0x2020_2000).wrapping_mul(0x6a64_6aa3) >> 24) as usize
}

static SLOTS: [Option<HTTPHeaderName>; 256] = {
    let mut slots = [None; 256];
    let mut rest = HTTPHeaderName::SPELLINGS.as_slice();
    while let [(name, [lowercase, _]), tail @ ..] = rest {
        let slot = slot_of(lowercase.as_bytes());
        assert!(lowercase.len() <= MAX_LENGTH);
        assert!(slots[slot].is_none(), "slot_of() needs another multiplier");
        slots[slot] = Some(*name);
        rest = tail;
    }
    slots
};

/// Of the characters of `lowercase` only the letters have the bit 0x40, and those take either case.
#[inline]
fn is_spelling_of(lowercase: &[u8], name: &[u8]) -> bool {
    fn difference((lowercase, name): (&[u8; 8], &[u8; 8])) -> u64 {
        let (lowercase, name) = (u64::from_ne_bytes(*lowercase), u64::from_ne_bytes(*name));
        (name | ((lowercase & 0x4040_4040_4040_4040) >> 1)) ^ lowercase
    }
    if lowercase.len() != name.len() {
        return false;
    }
    let Some(last) = lowercase.last_chunk().zip(name.last_chunk()) else {
        return (lowercase.iter().zip(name)).all(|(&a, &b)| b | ((a & 0x40) >> 1) == a);
    };
    let chunks = (lowercase.as_chunks().0.iter()).zip(name.as_chunks().0);
    chunks.fold(difference(last), |all, it| all | difference(it)) == 0
}

impl HTTPHeaderName {
    pub const COUNT: usize = Self::SPELLINGS.len();

    #[inline]
    pub fn from_bytes(name: &[u8]) -> Option<Self> {
        if name.len() < 2 {
            return None;
        }
        SLOTS[slot_of(name)].filter(|it| is_spelling_of(it.lowercase(), name))
    }

    #[inline]
    pub(super) fn find(name: EncodedSlice<'_>) -> Option<Self> {
        match name.code_units() {
            CodeUnits::U8(latin1) => Self::from_bytes(latin1),
            CodeUnits::U16(utf16) => {
                Self::from_bytes(strings::narrow_ascii_u16(utf16, &mut [0; MAX_LENGTH])?)
            }
        }
    }

    #[inline]
    pub fn lowercase(self) -> &'static [u8] {
        Self::SPELLINGS[self as usize].1[0].as_bytes()
    }

    #[inline]
    pub(super) fn in_response(self) -> &'static [u8] {
        Self::SPELLINGS[self as usize].1[1].as_bytes()
    }

    #[inline]
    pub(super) fn in_request(self) -> &'static [u8] {
        match self {
            Self::IcyMetaInt => b"Icy-Metaint",
            Self::LastEventID => b"Last-Event-Id",
            Self::SourceMap => b"Sourcemap",
            Self::XSourceMap => b"X-Sourcemap",
            _ => self.in_response(),
        }
    }
}
