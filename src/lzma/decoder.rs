//! LZMA and LZMA2.

use core::hint::select_unpredictable;

use crate::converter::Progress;
use crate::filter::MIN_DICTIONARY_LEN;
use crate::model::*;
use crate::{Error, Filter, Result, grow, require, transfer};

/// No symbol takes more input.
const MAX_SYMBOL_LEN: usize = 24;

#[derive(Default)]
struct Dictionary {
    bytes: Vec<u8>,
    capacity: usize,
    position: usize,
    filled: usize,
    limit: usize,
}

impl Dictionary {
    #[inline]
    fn index_of(&self, distance: u32) -> usize {
        let index = self.position.wrapping_sub(distance as usize + 1);
        index.min(index.wrapping_add(self.capacity))
    }

    #[inline]
    fn earlier(&self, distance: u32) -> u8 {
        self.bytes
            .get(self.index_of(distance))
            .map_or(0, |&byte| byte)
    }

    #[inline]
    fn advance(&mut self, count: usize) {
        self.position += count;
        self.filled = self.filled.max(self.position);
    }

    /// Returns what does not fit.
    #[inline]
    fn write(&mut self, piece: Piece, distance: u32) -> Option<Piece> {
        match piece {
            Piece::Literal(_) if self.position == self.limit => Some(piece),
            Piece::Literal(byte) => {
                self.bytes[self.position] = byte;
                self.advance(1);
                None
            }
            Piece::Copy(len) => {
                let (count, from) = (len.min(self.limit - self.position), self.index_of(distance));
                if count <= distance as usize && from + count <= self.capacity {
                    self.bytes.copy_within(from..from + count, self.position);
                    self.position += count;
                } else if distance == 0 {
                    let byte = self.earlier(0);
                    self.bytes[self.position..][..count].fill(byte);
                    self.position += count;
                } else {
                    for _ in 0..count {
                        self.bytes[self.position] = self.earlier(distance);
                        self.position += 1;
                    }
                }
                self.advance(0);
                (count < len).then_some(Piece::Copy(len - count))
            }
        }
    }
}

#[derive(Clone, Copy)]
enum Piece {
    Literal(u8),
    Copy(usize),
}

enum Symbol {
    Literal(u8),
    Match { distance: u32, len: u32 },
    Repeat { index: u32, len: u32 },
    Invalid,
}

/// A trial tells how much input a symbol takes, and leaves the probabilities alone.
struct RangeDecoder<'a, const IS_TRIAL: bool> {
    range: u32,
    code: u32,
    input: &'a [u8],
    consumed: usize,
}

impl<const IS_TRIAL: bool> RangeDecoder<'_, IS_TRIAL> {
    #[inline(always)]
    fn normalize(&mut self) {
        if self.range < 1 << 24 {
            self.range <<= 8;
            self.code =
                (self.code << 8) | self.input.get(self.consumed).map_or(0, |&byte| byte.into());
            self.consumed += 1;
        }
    }

    #[inline(always)]
    fn flag(&mut self, probability: &mut Probability) -> bool {
        self.normalize();
        let bound = (self.range >> PROBABILITY_BITS) * u32::from(*probability);
        let is_set = self.code >= bound;
        self.range = select_unpredictable(is_set, self.range.wrapping_sub(bound), bound);
        self.code -= select_unpredictable(is_set, bound, 0);
        if !IS_TRIAL {
            let goal = select_unpredictable(
                is_set,
                0,
                (1 << PROBABILITY_BITS) - (1 << ADAPTATION_SHIFT) + 1,
            );
            let step = (probability.cast_signed() - goal) >> ADAPTATION_SHIFT;
            *probability = probability.wrapping_sub(step.cast_unsigned());
        }
        is_set
    }

    #[inline(always)]
    fn tree<const N: usize>(&mut self, probabilities: &mut [Probability; N], bits: u32) -> u32 {
        let node = (0..bits).fold(1, |node, _| {
            node * 2 + usize::from(self.flag(&mut probabilities[node % N]))
        });
        node as u32 - (1 << bits)
    }

    #[inline(always)]
    fn reverse_tree<const N: usize>(
        &mut self,
        probabilities: &mut [Probability; N],
        bits: u32,
    ) -> u32 {
        self.tree(probabilities, bits).reverse_bits() >> (32 - bits)
    }

    #[inline(always)]
    fn direct(&mut self, bits: u32) -> u32 {
        (0..bits).fold(0, |value, _| {
            self.normalize();
            self.range >>= 1;
            let rest = self.code.wrapping_sub(self.range);
            self.code = select_unpredictable(rest >> 31 == 0, rest, self.code);
            value * 2 + 1 - (rest >> 31)
        })
    }

    #[inline(always)]
    fn len(&mut self, lengths: &mut Lengths, context: usize) -> u32 {
        if !self.flag(&mut lengths.is_not_low) {
            MIN_MATCH_LEN + self.tree(&mut lengths.low[context], 3)
        } else if !self.flag(&mut lengths.is_high) {
            MIN_MATCH_LEN + 8 + self.tree(&mut lengths.middle[context], 3)
        } else {
            MIN_MATCH_LEN + 16 + self.tree(&mut lengths.high, 8)
        }
    }

    #[inline(always)]
    fn literal(&mut self, model: &mut Model, dictionary: &Dictionary) -> u8 {
        let context = model.literal_context(dictionary.position as u32, dictionary.earlier(0));
        let probabilities = &mut model.literals[context];
        let mut node = 1;
        if model.state.follows_literal() {
            for _ in 0..8 {
                node = node * 2 + usize::from(self.flag(&mut probabilities[node % 0x100]));
            }
        } else {
            let (mut expected, mut offset) =
                (usize::from(dictionary.earlier(model.repeats[0])), 0x100);
            for _ in 0..8 {
                expected <<= 1;
                let bit =
                    self.flag(&mut probabilities[offset + (expected & offset) + node % 0x100]);
                node = node * 2 + usize::from(bit);
                offset &= !(expected ^ (node << 8));
            }
        }
        node as u8
    }

    #[inline(always)]
    fn symbol(&mut self, model: &mut Model, dictionary: &Dictionary) -> Symbol {
        let (state, context) = (
            model.state.index(),
            model.position_context(dictionary.position as u32),
        );
        if !self.flag(&mut model.is_match[state][context]) {
            return Symbol::Literal(self.literal(model, dictionary));
        }
        if !self.flag(&mut model.is_repeat[state]) {
            let len = self.len(&mut model.match_lengths, context);
            let slot = self.tree(&mut model.slots[distance_context(len)], 6);
            if slot < FIRST_SLOT_WITH_FOOTER {
                return Symbol::Match {
                    distance: slot,
                    len,
                };
            }
            let (mut distance, bits) = slot_range(slot);
            if slot < FIRST_ALIGNED_SLOT {
                distance += self.reverse_tree(&mut model.footers[slot as usize], bits);
            } else {
                distance += self.direct(bits - ALIGN_BITS) << ALIGN_BITS;
                distance += self.reverse_tree(&mut model.aligned, ALIGN_BITS);
            }
            if distance == END_MARKER {
                self.normalize();
            }
            return Symbol::Match { distance, len };
        }
        if dictionary.filled == 0 {
            return Symbol::Invalid;
        }
        let index = model.is_older[state]
            .iter_mut()
            .map(|it| self.flag(it))
            .take_while(|&it| it)
            .count() as u32;
        if index == 0 && !self.flag(&mut model.is_long[state][context]) {
            return Symbol::Repeat { index, len: 1 };
        }
        Symbol::Repeat {
            index,
            len: self.len(&mut model.repeat_lengths, context),
        }
    }
}

#[derive(PartialEq)]
enum Stop {
    NeedsInput,
    NeedsRoom,
    End,
}

struct Lzma {
    model: Box<Model>,
    range: u32,
    code: u32,
    missing_code_bytes: u8,
    unwritten: Option<Piece>,
    /// The beginning of a symbol.
    held: Vec<u8>,
    len: Option<u64>,
    allows_end_marker: bool,
}

impl Lzma {
    fn decode(
        &mut self,
        dictionary: &mut Dictionary,
        input: &mut &[u8],
        is_last: bool,
    ) -> Result<Stop> {
        let model = &mut *self.model;
        let mut coder = RangeDecoder::<false> {
            range: self.range,
            code: self.code,
            input,
            consumed: 0,
        };
        let mut piece = self.unwritten;
        let stop = loop {
            piece = piece.and_then(|piece| dictionary.write(piece, model.repeats[0]));
            let is_complete = is_last && dictionary.position == dictionary.limit;
            if piece.is_some() {
                require(!is_complete, Error::Data)?;
                break Stop::NeedsRoom;
            }
            if is_complete && (coder.range >= 1 << 24 || coder.consumed < input.len()) {
                coder.normalize();
                if coder.code == 0 {
                    break Stop::End;
                }
                require(self.allows_end_marker, Error::Data)?;
            }
            if input.len() - coder.consumed < MAX_SYMBOL_LEN {
                let RangeDecoder {
                    range,
                    code,
                    input,
                    consumed,
                } = coder;
                let mut trial = RangeDecoder::<true> {
                    range,
                    code,
                    input,
                    consumed,
                };
                trial.symbol(model, dictionary);
                if trial.consumed > input.len() {
                    break Stop::NeedsInput;
                }
            }
            piece = Some(match coder.symbol(model, dictionary) {
                Symbol::Literal(byte) => {
                    model.state = model.state.after_literal();
                    Piece::Literal(byte)
                }
                Symbol::Match { distance, len }
                    if (distance as usize) < dictionary.filled && distance != END_MARKER =>
                {
                    model.state = model.state.after_match();
                    model.repeats = promoted(model.repeats, 3, distance);
                    Piece::Copy(len as usize)
                }
                Symbol::Repeat { len: 1, .. } => {
                    model.state = model.state.after_short_repeat();
                    Piece::Literal(dictionary.earlier(model.repeats[0]))
                }
                Symbol::Repeat { index, len } => {
                    model.state = model.state.after_repeat();
                    model.repeats =
                        promoted(model.repeats, index, model.repeats[index as usize % 4]);
                    Piece::Copy(len as usize)
                }
                Symbol::Match {
                    distance: END_MARKER,
                    ..
                } if coder.code == 0 && (is_complete || self.len.is_none()) => {
                    break Stop::End;
                }
                _ => return Err(Error::Data),
            });
        };
        (self.range, self.code, self.unwritten) = (coder.range, coder.code, piece);
        *input = &input[coder.consumed..];
        Ok(stop)
    }

    fn run(&mut self, dictionary: &mut Dictionary, input: &mut &[u8]) -> Result<bool> {
        while self.missing_code_bytes > 0 {
            let Some(&byte) = input.split_off_first() else {
                return Ok(false);
            };
            require(self.missing_code_bytes < 5 || byte == 0, Error::Data)?;
            (self.range, self.code) = (u32::MAX, (self.code << 8) | u32::from(byte));
            self.missing_code_bytes -= 1;
        }
        let (start, limit) = (dictionary.position, dictionary.limit);
        let rest = self.len.filter(|&len| len <= (limit - start) as u64);
        dictionary.limit = rest.map_or(limit, |len| start + len as usize);
        let mut stop = Stop::NeedsInput;
        if !self.held.is_empty() {
            let mut held = core::mem::take(&mut self.held);
            let borrowed = input.len().min(MAX_SYMBOL_LEN);
            held.extend_from_slice(&input[..borrowed]);
            let mut unread = held.as_slice();
            stop = self.decode(dictionary, &mut unread, rest.is_some())?;
            match borrowed.checked_sub(unread.len()) {
                Some(consumed) => *input = &input[consumed..],
                None => (self.held, *input) = (held, &[]),
            }
        }
        if stop == Stop::NeedsInput && self.held.is_empty() {
            stop = self.decode(dictionary, input, rest.is_some())?;
            if stop == Stop::NeedsInput {
                self.held.extend_from_slice(core::mem::take(input));
            }
        }
        self.len = self
            .len
            .map(|len| len - (dictionary.position - start) as u64);
        dictionary.limit = limit;
        Ok(stop == Stop::End)
    }
}

#[derive(Default)]
struct Chunks {
    header: [u8; 6],
    header_len: usize,
    /// How much of the chunk after a complete header is to be read.
    unread: Option<usize>,
    properties: Option<Filter>,
    has_dictionary: bool,
}

impl Chunks {
    /// `None` asks for an empty dictionary.
    fn run(
        &mut self,
        lzma: &mut Lzma,
        dictionary: &mut Dictionary,
        input: &mut &[u8],
    ) -> Result<Option<bool>> {
        loop {
            if let Some(unread) = self.unread {
                let available = input.len();
                let has_ended = if self.header[0] >= 0x80 {
                    lzma.run(dictionary, input)?
                } else {
                    let end = dictionary.limit.min(dictionary.position + unread);
                    let count = transfer(input, &mut dictionary.bytes[dictionary.position..end]);
                    dictionary.advance(count);
                    count == unread
                };
                self.unread = Some(
                    unread
                        .checked_sub(available - input.len())
                        .ok_or(Error::Data)?,
                );
                if !has_ended {
                    return Ok(Some(false));
                }
                require(self.unread.take() == Some(0), Error::Data)?;
            }
            let Some(&byte) = input.split_off_first() else {
                return Ok(Some(false));
            };
            self.header[self.header_len] = byte;
            self.header_len += 1;
            match self.header[..self.header_len] {
                [0] => return Ok(Some(true)),
                [1 | 0xe0..=0xff] => {
                    (self.properties, self.has_dictionary) = (None, true);
                    return Ok(None);
                }
                [2 | 0xc0..0xe0] => require(self.has_dictionary, Error::Data)?,
                [control] => require(control >= 0x80 && self.properties.is_some(), Error::Data)?,
                [..0x80, c, d] | [0x80..0xc0, _, _, c, d] | [_, _, _, c, d, _] => {
                    let [control, a, b, .., bit_counts] = self.header;
                    if control >= 0xc0 {
                        self.properties = Filter::lzma(Filter::LZMA2, bit_counts, 0);
                    }
                    if control >= 0xa0 {
                        lzma.model = Model::new(self.properties.as_ref().ok_or(Error::Data)?);
                    }
                    lzma.len = Some(u64::from(u32::from_be_bytes([0, control & 0x1f, a, b])) + 1);
                    lzma.missing_code_bytes = 5;
                    (self.unread, self.header_len) =
                        (Some(usize::from(u16::from_be_bytes([c, d])) + 1), 0);
                }
                _ => {}
            }
        }
    }
}

pub(crate) struct Decoder {
    dictionary: Dictionary,
    lzma: Lzma,
    chunks: Option<Chunks>,
}

impl Decoder {
    pub(crate) fn new(filter: &Filter, len: Option<u64>) -> Result<Self> {
        let is_chunked = filter.id == Filter::LZMA2;
        require(is_chunked || filter.bit_counts().is_some(), Error::Misuse)?;
        let capacity =
            (filter.dictionary_len.max(MIN_DICTIONARY_LEN) as usize).next_multiple_of(16);
        Ok(Self {
            dictionary: Dictionary {
                capacity,
                ..Dictionary::default()
            },
            lzma: Lzma {
                model: Model::new(&if is_chunked {
                    Filter::default()
                } else {
                    *filter
                }),
                range: 0,
                code: 0,
                missing_code_bytes: 5,
                unwritten: None,
                held: Vec::new(),
                len,
                allows_end_marker: !is_chunked,
            },
            chunks: is_chunked.then(Chunks::default),
        })
    }

    pub(crate) fn run(&mut self, input: &mut &[u8], output: &mut [u8]) -> Progress {
        let (dictionary, mut written) = (&mut self.dictionary, 0);
        loop {
            let start = dictionary.position % dictionary.capacity;
            dictionary.position = start;
            dictionary.limit = dictionary
                .capacity
                .min(start + (output.len() - written).min(1 << 18));
            grow(&mut dictionary.bytes, dictionary.limit)?;
            let has_ended = match &mut self.chunks {
                Some(chunks) => chunks.run(&mut self.lzma, dictionary, input)?,
                None => Some(self.lzma.run(dictionary, input)?),
            };
            written += transfer(
                &mut &dictionary.bytes[start..dictionary.position],
                &mut output[written..],
            );
            let is_stuck = dictionary.position < dictionary.limit && has_ended.is_some();
            if has_ended.is_none() {
                (dictionary.position, dictionary.filled) = (0, 0);
                dictionary.bytes.truncate(dictionary.capacity - 1);
            }
            if has_ended == Some(true) || is_stuck || written == output.len() {
                return Ok((written, has_ended == Some(true)));
            }
        }
    }
}
