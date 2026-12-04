use crate::check::{self, Check};
use crate::converter::{Converter, pull};
use crate::decoder::Decoder;
use crate::filter::round_up_less_one;
use crate::{Error, Filter, Result, little_endian, require, xz};

#[derive(Clone, Copy, PartialEq)]
enum Part {
    Unknown,
    XzHeader,
    BlockHeader,
    Padding,
    BlockCheck,
    Index,
    XzFooter,
    AloneHeader { is_guess: bool },
    LzipHeader,
    LzipFooter { len: usize },
    End,
}

struct Chain {
    decoder: Decoder,
    converters: Vec<Converter>,
}

pub struct Decompressor {
    /// What comes after the data that `chain` is working on.
    part: Part,
    field: Vec<u8>,
    chain: Option<Chain>,
    memory_limit: u64,
    check_id: Option<u32>,
    check: Check,
    header_len: usize,
    lens: [u64; 2],
    expected_lens: [Option<u64>; 2],
    index: xz::Index,
    expected_index: Vec<u8>,
    is_alone: bool,
    is_stuck: bool,
    error: Option<Error>,
}

impl Decompressor {
    fn new(part: Part, check_id: Option<u32>, memory_limit: u64) -> Self {
        Self {
            part,
            field: Vec::new(),
            chain: None,
            memory_limit,
            check_id,
            check: Check::None,
            header_len: 0,
            lens: [0; 2],
            expected_lens: [None; 2],
            index: xz::Index::default(),
            expected_index: Vec::new(),
            is_alone: false,
            is_stuck: false,
            error: None,
        }
    }

    pub fn any(memory_limit: u64) -> Self {
        Self::new(Part::Unknown, None, memory_limit)
    }

    pub fn xz(memory_limit: u64) -> Self {
        Self::new(Part::XzHeader, None, memory_limit)
    }

    pub fn alone(memory_limit: u64) -> Self {
        let part = Part::AloneHeader { is_guess: false };
        Self {
            is_alone: true,
            ..Self::new(part, Some(check::NONE), memory_limit)
        }
    }

    pub fn raw(filters: &[Filter]) -> Result<Self> {
        let mut decompressor = Self::new(Part::End, Some(check::NONE), u64::MAX);
        decompressor
            .begin_data(filters, None)
            .map(|()| decompressor)
    }

    pub fn check(&self) -> Option<u32> {
        self.check_id
    }

    fn begin_data(&mut self, filters: &[Filter], len: Option<u64>) -> Result<()> {
        let (last, others) = Filter::split_chain(filters)?;
        let memory: u64 = filters.iter().map(Filter::decoder_memory).sum();
        require(memory <= self.memory_limit, Error::MemoryLimit)?;
        let converters = others
            .iter()
            .map(|filter| Converter::new(filter, false))
            .collect::<Result<_>>()?;
        self.chain = Some(Chain {
            converters,
            decoder: Decoder::new(last, len)?,
        });
        (self.check, self.lens) = (Check::new(self.check_id.unwrap_or_default()), [0; 2]);
        Ok(())
    }

    fn data(
        &mut self,
        chain: &mut Chain,
        input: &mut &[u8],
        output: &mut &mut [u8],
    ) -> Result<bool> {
        let left = |i: usize| {
            self.expected_lens[i].map_or(usize::MAX, |len| (len - self.lens[i]) as usize)
        };
        let (available, room) = (input.len().min(left(0)), output.len().min(left(1)));
        let mut unread = &input[..available];
        let mut source = |output: &mut [u8]| chain.decoder.run(&mut unread, output);
        let (written, has_ended) = pull(&mut chain.converters, &mut source, &mut output[..room])?;
        *input = &input[available - unread.len()..];
        self.lens[0] += (available - unread.len()) as u64;
        self.lens[1] += written as u64;
        self.check
            .update(output.split_off_mut(..written).unwrap_or_default());
        let [is_read, is_written] =
            [0, 1].map(|i| self.expected_lens[i].map_or(has_ended, |len| len == self.lens[i]));
        let is_wrong = match has_ended {
            true => !is_read || !is_written,
            false => {
                (is_read && (is_written || !output.is_empty())) || (is_written && !input.is_empty())
            }
        };
        require(!is_wrong, Error::Data).map(|()| has_ended)
    }

    /// The next part, if `field` is all of the present one.
    fn after(&mut self, field: &[u8]) -> Result<Option<Part>> {
        let check_id = self.check_id.unwrap_or_default();
        Ok(Some(match (self.part, field) {
            (Part::XzHeader, _) if field.len() == 12 => {
                self.check_id = Some(xz::read_header(field)?);
                Part::BlockHeader
            }
            (Part::BlockHeader, [0]) => {
                self.expected_index = self.index.to_bytes();
                Part::Index
            }
            (Part::BlockHeader, [len, ..]) if field.len() == usize::from(*len) * 4 + 4 => {
                let filters;
                (self.expected_lens, filters) = xz::read_block_header(field)?;
                self.header_len = field.len();
                self.begin_data(&filters, None).map(|()| Part::Padding)?
            }
            (Part::Padding, [.., 1..=0xff]) => return Err(Error::Data),
            (Part::Padding, _) if (self.lens[0] + field.len() as u64).is_multiple_of(4) => {
                Part::BlockCheck
            }
            (Part::BlockCheck, _) if field.len() == check::len(check_id) => {
                require(
                    !check::is_supported(check_id) || field == self.check.finish(),
                    Error::Data,
                )?;
                (self.index).add(
                    self.lens[0] + (self.header_len + field.len()) as u64,
                    self.lens[1],
                );
                Part::BlockHeader
            }
            (Part::Index, [.., last]) if *last != self.expected_index[field.len()] => {
                return Err(Error::Data);
            }
            (Part::Index, _) if field.len() + 1 == self.expected_index.len() => Part::XzFooter,
            (Part::XzFooter, _) if field.len() == 12 => {
                xz::read_footer(field, check_id, self.expected_index.len()).map(|()| Part::End)?
            }
            (Part::AloneHeader { is_guess }, [bit_counts, rest @ ..]) => {
                let (dictionary_len, len) = rest.split_at(rest.len().min(4));
                let (dictionary_len, len) =
                    (little_endian(dictionary_len) as u32, little_endian(len));
                let filter = Filter::lzma(Filter::LZMA1, *bit_counts, dictionary_len)
                    .ok_or(Error::Format)?;
                let is_round = [u32::MAX, round_up_less_one(dictionary_len).wrapping_add(1)]
                    .contains(&dictionary_len);
                require(!is_guess || rest.len() < 4 || is_round, Error::Format)?;
                if rest.len() < 12 {
                    return Ok(None);
                }
                require(!is_guess || len < 1 << 38 || len == u64::MAX, Error::Format)?;
                self.begin_data(&[filter], (len != u64::MAX).then_some(len))
                    .map(|()| Part::End)?
            }
            (Part::LzipHeader, [_, _, _, _, version]) => {
                require(*version < 2, Error::Options)?;
                self.check_id = Some(check::CRC32);
                return Ok(None);
            }
            (Part::LzipHeader, &[_, _, _, _, version, len]) => {
                require(len == 12 || (13..30).contains(&(len & 31)), Error::Data)?;
                let filter = Filter::lzma(
                    Filter::LZMA1,
                    0x5d,
                    u32::from(16 - (len >> 5)) << ((len & 31) - 4),
                );
                self.begin_data(filter.as_slice(), None)?;
                Part::LzipFooter {
                    len: 12 + usize::from(version) * 8,
                }
            }
            (Part::LzipHeader, _) if !b"LZIP".starts_with(field) => return Err(Error::Format),
            (Part::LzipFooter { len }, _) if field.len() == len => {
                let lens = [self.lens[1], self.lens[0] + 26].map(u64::to_le_bytes);
                let footer = [self.check.finish(), lens.concat()].concat();
                require(footer.starts_with(field), Error::Data).map(|()| Part::End)?
            }
            _ => return Ok(None),
        }))
    }

    fn run(&mut self, input: &mut &[u8], output: &mut &mut [u8]) -> Result<bool> {
        let check_id = self.check_id;
        if let (Part::Unknown, Some(first)) = (self.part, input.first()) {
            (self.part, self.check_id) = match first {
                0xfd => (Part::XzHeader, None),
                b'L' => (Part::LzipHeader, None),
                _ => (Part::AloneHeader { is_guess: true }, Some(check::NONE)),
            };
            self.is_alone = self.check_id.is_some();
        }
        while self.check_id == check_id && !(self.is_alone && output.is_empty()) {
            if let Some(mut chain) = self.chain.take() {
                if !self.data(&mut chain, input, output)? {
                    self.chain = Some(chain);
                    break;
                }
            } else if let Some(&byte) = input.split_off_first() {
                self.field.push(byte);
            } else {
                break;
            }
            let mut field = core::mem::take(&mut self.field);
            while self.chain.is_none()
                && let Some(part) = self.after(&field)?
            {
                self.part = part;
                field.clear();
            }
            self.field = field;
            if self.part == Part::End && self.chain.is_none() {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Advances both slices, and tells whether the stream is complete. It also returns when the check gets known.
    pub fn step(&mut self, input: &mut &[u8], output: &mut &mut [u8]) -> Result<bool> {
        self.error.map_or(Ok(()), Err)?;
        let before = (input.len(), output.len(), self.check_id);
        let has_ended = self.run(input, output).inspect_err(|&error| {
            self.error = Some(if error == Error::MemoryLimit {
                error
            } else {
                Error::Misuse
            });
        })?;
        let is_stuck = !has_ended && before == (input.len(), output.len(), self.check_id);
        let was_stuck = core::mem::replace(&mut self.is_stuck, is_stuck);
        require(
            !is_stuck || !was_stuck || !output.is_empty(),
            Error::NoProgress,
        )
        .map(|()| has_ended)
    }
}
