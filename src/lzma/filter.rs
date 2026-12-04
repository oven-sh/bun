use crate::model::distance_slot;
use crate::{Error, Result, little_endian, require};

pub(crate) const MIN_DICTIONARY_LEN: u32 = 4096;
pub(crate) const MODE_FAST: u32 = 1;
pub(crate) const MODE_NORMAL: u32 = 2;

/// A filter, with the options of every kind.
#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct Filter {
    pub id: u64,
    pub literal_context_bits: u32,
    pub literal_position_bits: u32,
    pub position_bits: u32,
    pub dictionary_len: u32,
    pub mode: u32,
    pub nice_len: u32,
    pub match_finder: u32,
    pub depth: u32,
    pub distance: u32,
    pub start_offset: u32,
}

/// One less than the next 2^n or 2^n + 2^(n-1).
pub(crate) fn round_up_less_one(dictionary_len: u32) -> u32 {
    let start = dictionary_len.wrapping_sub(1);
    [2, 3, 4, 8, 16]
        .iter()
        .fold(start, |len, shift| len | (len >> shift))
}

impl Filter {
    pub(crate) const LZMA1: u64 = 0x4000_0000_0000_0001;
    const LZMA1_EXTENDED: u64 = 0x4000_0000_0000_0002;
    pub(crate) const LZMA2: u64 = 0x21;
    pub(crate) const DELTA: u64 = 3;
    pub(crate) const X86: u64 = 4;
    pub(crate) const POWERPC: u64 = 5;
    pub(crate) const IA64: u64 = 6;
    pub(crate) const ARM: u64 = 7;
    pub(crate) const ARM_THUMB: u64 = 8;
    pub(crate) const SPARC: u64 = 9;
    pub(crate) const RISCV: u64 = 11;

    pub fn preset(id: u64, preset: u32) -> Option<Self> {
        let level = (preset % (1 << 31)) as usize;
        let dictionary_len = 1 << [18, 20, 21, 22, 22, 23, 23, 24, 25, 26].get(level)?;
        let (mode, match_finder, nice_len, depth) = match (level, preset >> 31) {
            (3 | 5, 1) => (MODE_NORMAL, 0x14, 192, 0),
            (_, 1) => (MODE_NORMAL, 0x14, 273, 512),
            (0, _) => (MODE_FAST, 3, 128, 4),
            (1, _) => (MODE_FAST, 4, 128, 8),
            (2 | 3, _) => (MODE_FAST, 4, 273, 6 << level),
            _ => (MODE_NORMAL, 0x14, 1 << level.min(6), 0),
        };
        let lzma = Self::lzma(id, 0x5d, dictionary_len)?;
        Some(Self {
            mode,
            nice_len,
            match_finder,
            depth,
            ..lzma
        })
    }

    pub(crate) fn lzma(id: u64, bit_counts: u8, dictionary_len: u32) -> Option<Self> {
        let filter = Self {
            id,
            literal_context_bits: (bit_counts % 9).into(),
            literal_position_bits: (bit_counts / 9 % 5).into(),
            position_bits: (bit_counts / 45).into(),
            dictionary_len,
            ..Self::default()
        };
        filter.bit_counts().map(|_| filter)
    }

    pub(crate) fn bit_counts(&self) -> Option<u8> {
        let (context, position) = (self.literal_context_bits, self.literal_position_bits);
        (context.saturating_add(position) <= 4 && self.position_bits <= 4)
            .then(|| ((self.position_bits * 5 + position) * 9 + context) as u8)
    }

    pub fn from_properties(id: u64, properties: &[u8]) -> Result<Self> {
        let filter = Self {
            id,
            ..Self::default()
        };
        match (id, properties) {
            (Self::LZMA1 | Self::LZMA1_EXTENDED, [bit_counts, len @ ..]) if len.len() == 4 => {
                Self::lzma(id, *bit_counts, little_endian(len) as u32)
            }
            (Self::LZMA2, [40]) => Self::lzma(id, 0, u32::MAX),
            (Self::LZMA2, &[len @ ..40]) => {
                Self::lzma(id, 0, u32::from(2 | (len & 1)) << (len / 2 + 11))
            }
            (Self::DELTA, &[distance]) => Some(Self {
                distance: u32::from(distance) + 1,
                ..filter
            }),
            (Self::X86..=Self::RISCV, [] | [_, _, _, _]) => Some(Self {
                start_offset: little_endian(properties) as u32,
                ..filter
            }),
            _ => None,
        }
        .ok_or(Error::Options)
    }

    pub fn properties(&self) -> Result<Vec<u8>> {
        Ok(match self.id {
            Self::LZMA1 => {
                let bit_counts = [self.bit_counts().ok_or(Error::Misuse)?];
                [&bit_counts[..], &self.dictionary_len.to_le_bytes()].concat()
            }
            Self::LZMA2 => {
                let len = round_up_less_one(self.dictionary_len.max(MIN_DICTIONARY_LEN));
                vec![
                    len.checked_add(1)
                        .map_or(40, |len| distance_slot(len) as u8 - 24),
                ]
            }
            Self::DELTA => {
                vec![u8::try_from(self.distance.wrapping_sub(1)).map_err(|_| Error::Misuse)?]
            }
            _ if self.start_offset == 0 => Vec::new(),
            _ => self.start_offset.to_le_bytes().into(),
        })
    }

    /// The filter that compresses, and those that prepare its input.
    pub(crate) fn split_chain(filters: &[Self]) -> Result<(&Self, &[Self])> {
        let (last, others) = filters.split_last().ok_or(Error::Misuse)?;
        let converts = |filter: &Self| (Self::DELTA..=Self::RISCV).contains(&filter.id);
        let is_valid = matches!(last.id, Self::LZMA1 | Self::LZMA2) && others.iter().all(converts);
        require(is_valid, Error::Options).map(|()| (last, others))
    }

    /// What counts towards a memory limit.
    pub(crate) fn decoder_memory(&self) -> u64 {
        match self.id {
            Self::LZMA1 => u64::from(self.dictionary_len) + 65408,
            Self::LZMA2 => u64::from(self.dictionary_len) + 65592,
            Self::DELTA => 352,
            _ => 1024,
        }
    }
}
