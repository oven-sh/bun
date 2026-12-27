//! What Windows compresses large files with: DEFLATE with a window of 64 KiB, two more distance codes, and 16 extra bits for the last length code.

use bun_zlib::Damage;

use crate::{Problem, append};

const WINDOW_LEN: usize = 1 << 16;
const LONGEST_MATCH: usize = 3 + 0xffff;
/// How much is decoded before the window slides.
const ROUND_LEN: usize = 4 * WINDOW_LEN;
const LONGEST_CODE: usize = 15;
const END_OF_BLOCK: u16 = 256;
const MAX_LENGTH_SYMBOLS: usize = 288;
const DISTANCE_SYMBOLS: usize = 32;
/// In bytes, of the header of a block: 7 bits at most for each length that it lists.
const LONGEST_HEADER: usize =
    (7 + 3 + 14 + 19 * 3 + 7 * (MAX_LENGTH_SYMBOLS + DISTANCE_SYMBOLS)).div_ceil(8);
/// In bytes, of a length and a distance.
const LONGEST_SYMBOL: usize = (7 + LONGEST_CODE + 16 + LONGEST_CODE + 14).div_ceil(8);
/// So much input is enough to get on.
pub(crate) const LOOKAHEAD: usize = LONGEST_HEADER;

const fn damaged(damage: Damage) -> Problem {
    Problem::Inflate(bun_zlib::Error::Damaged(damage))
}

#[expect(clippy::indexing_slicing, reason = "the index is less than N")]
fn wrapped<T, const N: usize>(table: &mut [T; N], index: impl Into<usize>) -> &mut T {
    &mut table[index.into() % N]
}

struct Bits<'a> {
    input: &'a [u8],
    position: usize,
}

impl Bits<'_> {
    fn rest(&self) -> &[u8] {
        self.input.get(self.position / 8..).unwrap_or_default()
    }

    /// At least 57 bits, with zeros behind the input.
    #[inline]
    fn peek(&self) -> u64 {
        let rest = self.rest();
        let word = match rest.first_chunk() {
            Some(word) => u64::from_le_bytes(*word),
            None => (rest.iter().rev()).fold(0, |word, &byte| (word << 8) | u64::from(byte)),
        };
        word >> (self.position % 8)
    }

    #[inline]
    fn take(&mut self, count: usize) -> usize {
        let value = self.peek() & ((1 << count) - 1);
        self.position += count;
        value as usize
    }

    /// Whether all that was taken was there.
    fn check(&self) -> Result<(), Problem> {
        match self.position <= 8 * self.input.len() {
            true => Ok(()),
            false => Err(Problem::IncompleteStream),
        }
    }
}

const FAST_BITS: usize = 10;
const LEN_BITS: usize = 4;

struct Code {
    /// By the next bits: a symbol and below it the length of its code, or 0 if that is longer.
    fast: [u16; 1 << FAST_BITS],
    /// How many codes there are of each length.
    counts: [u16; LONGEST_CODE + 1],
    /// In the order of their codes.
    symbols: [u16; 512],
}

impl Code {
    const EMPTY: Self = Self {
        fast: [0; _],
        counts: [0; _],
        symbols: [0; _],
    };

    /// Returns how many codes of the greatest length are unused, or `None` if there are too few.
    #[inline(never)]
    #[optimize(size)]
    fn set(&mut self, lens: &[u8]) -> Option<u32> {
        self.counts = [0; _];
        for &len in lens {
            *wrapped(&mut self.counts, len) += 1;
        }
        self.counts[0] = 0;

        let (mut unused, mut code, mut index) = (1u32, 0u16, 0u16);
        let mut next = [(0, 0); LONGEST_CODE + 1];
        for (next, &count) in next.iter_mut().zip(&self.counts).skip(1) {
            unused = (2 * unused).checked_sub(count.into())?;
            *next = (code, index);
            (code, index) = ((code + count) << 1, index + count);
        }

        self.fast.fill(0);
        for (symbol, &len) in (0u16..).zip(lens).filter(|&(_, &len)| len != 0) {
            let (code, index) = wrapped(&mut next, len);
            *wrapped(&mut self.symbols, *index) = symbol;
            if usize::from(len) <= FAST_BITS {
                let first = code.reverse_bits() >> (16 - len);
                let entries = self.fast.iter_mut().skip(first.into()).step_by(1 << len);
                entries.for_each(|entry| *entry = (symbol << LEN_BITS) | u16::from(len));
            }
            (*code, *index) = (code.wrapping_add(1), *index + 1);
        }
        Some(unused)
    }

    #[inline]
    fn decode(&mut self, bits: &mut Bits<'_>) -> Option<u16> {
        let next = bits.peek();
        let entry = *wrapped(&mut self.fast, next as usize);
        let (symbol, len) = match entry {
            0 => self.decode_long(next)?,
            _ => (entry >> LEN_BITS, usize::from(entry % (1 << LEN_BITS))),
        };
        bits.position += len;
        Some(symbol)
    }

    #[inline(never)]
    fn decode_long(&mut self, next: u64) -> Option<(u16, usize)> {
        let (mut code, mut first, mut index) = (0u32, 0u32, 0u32);
        for (len, &count) in self.counts.iter().enumerate().skip(1) {
            code |= (next >> (len - 1)) as u32 & 1;
            if code - first < u32::from(count) {
                let symbol = wrapped(&mut self.symbols, (index + code - first) as usize);
                return Some((*symbol, len));
            }
            index += u32::from(count);
            (code, first) = (code << 1, (first + u32::from(count)) << 1);
        }
        None
    }
}

/// The least value of a symbol that is `index` places into groups of `1 << group_bits`, and its extra bits.
fn base_and_extra_bits(index: usize, group_bits: usize) -> (usize, usize) {
    let (group, place) = (index >> group_bits, index % (1 << group_bits));
    match group.checked_sub(1) {
        None => (place, 0),
        Some(extra_bits) => (((1 << group_bits) + place) << extra_bits, extra_bits),
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum State {
    BlockHeader,
    Stored { left: usize, ends_stream: bool },
    Symbols { ends_stream: bool },
    Done,
}

pub(crate) struct Deflate64 {
    /// What matches copy from, and behind it what is new.
    window: Vec<u8>,
    handed_out: usize,
    /// Of the first byte of the next input.
    taken_bits: usize,
    state: State,
    /// A block that uses them takes 10 bits, and to set them takes as long as thousands of those.
    has_fixed_codes: bool,
    /// Boxed, because the input chooses what is in them: they lie apart from objects (`global_allocator/sorted.rs`).
    lengths: Box<Code>,
    distances: Box<Code>,
}

impl Deflate64 {
    pub(crate) fn new() -> Result<Box<Self>, Problem> {
        let mut window = Vec::new();
        window.try_reserve_exact(WINDOW_LEN + ROUND_LEN + LONGEST_MATCH)?;
        // By its alignment, which is all that `global_allocator/sorted.rs` learns of it.
        const { assert!(align_of::<Code>() < 4) };
        let code = || Box::try_new(Code::EMPTY).map_err(|_| bun_alloc::AllocError);
        let inflater = Box::try_new(Self {
            window,
            handed_out: 0,
            taken_bits: 0,
            state: State::BlockHeader,
            has_fixed_codes: false,
            lengths: code()?,
            distances: code()?,
        });
        inflater.map_err(|_| bun_alloc::AllocError.into())
    }

    /// Appends up to `max` bytes, and can leave less than [`LOOKAHEAD`] of `input` for want of more. Returns whether the stream has ended.
    pub(crate) fn inflate(
        &mut self,
        input: &mut &[u8],
        is_last: bool,
        out: &mut Vec<u8>,
        mut max: usize,
    ) -> Result<bool, Problem> {
        let mut bits = Bits {
            input,
            position: self.taken_bits,
        };
        let mut wants_input = false;
        let has_ended = loop {
            let new = self.window.split_at(self.handed_out).1;
            let (now, later) = new.split_at(new.len().min(max));
            append(out, now)?;
            (self.handed_out, max) = (self.handed_out + now.len(), max - now.len());
            if self.state == State::Done || wants_input || max == 0 {
                break self.state == State::Done && later.is_empty();
            }
            self.window
                .drain(..self.window.len().saturating_sub(WINDOW_LEN));
            self.handed_out = self.window.len();
            wants_input = self.decode(&mut bits, is_last, self.handed_out + max.min(ROUND_LEN))?;
        };
        self.taken_bits = bits.position % 8;
        *input = input.split_at(bits.position / 8).1;
        Ok(has_ended)
    }

    /// Until the window is `len` long, or up to one match longer. Returns whether it stopped for want of input.
    fn decode(&mut self, bits: &mut Bits<'_>, is_last: bool, len: usize) -> Result<bool, Problem> {
        while self.window.len() < len {
            match self.state {
                State::BlockHeader if !is_last && bits.rest().len() < LONGEST_HEADER => {
                    return Ok(true);
                }
                State::BlockHeader => {
                    let read = self.read_block_header(bits);
                    bits.check()?;
                    read?;
                }
                State::Stored {
                    left: 0,
                    ends_stream,
                } => self.end_block(bits, ends_stream),
                State::Stored { left, ends_stream } => {
                    let count = left.min(bits.rest().len());
                    if count == 0 {
                        return (!is_last).ok_or(Problem::IncompleteStream).map(|()| true);
                    }
                    self.window.extend_from_slice(bits.rest().split_at(count).0);
                    bits.position += 8 * count;
                    self.state = State::Stored {
                        left: left - count,
                        ends_stream,
                    };
                }
                State::Symbols { .. } if !is_last && bits.rest().len() < LONGEST_SYMBOL => {
                    return Ok(true);
                }
                State::Symbols { ends_stream } => {
                    let read = self.read_symbol(bits, ends_stream);
                    bits.check()?;
                    read?;
                }
                State::Done => break,
            }
        }
        Ok(false)
    }

    fn end_block(&mut self, bits: &mut Bits<'_>, ends_stream: bool) {
        self.state = State::BlockHeader;
        if ends_stream {
            self.state = State::Done;
            bits.position = bits.position.next_multiple_of(8);
        }
    }

    #[inline(never)]
    #[optimize(size)]
    fn read_block_header(&mut self, bits: &mut Bits<'_>) -> Result<(), Problem> {
        let ends_stream = bits.take(1) == 1;
        self.state = State::Symbols { ends_stream };
        match bits.take(2) {
            0 => {
                bits.position = bits.position.next_multiple_of(8);
                let (left, complement) = (bits.take(16), bits.take(16));
                self.state = State::Stored { left, ends_stream };
                (left ^ complement == 0xffff).ok_or(damaged(Damage::StoredLengths))
            }
            1 if self.has_fixed_codes => Ok(()),
            1 => {
                self.has_fixed_codes = true;
                let lens: [u8; 288] = core::array::from_fn(|symbol| match symbol {
                    144..256 => 9,
                    256..280 => 7,
                    _ => 8,
                });
                self.lengths.set(&lens);
                self.distances.set(&[5; DISTANCE_SYMBOLS]);
                Ok(())
            }
            2 => self.read_codes(bits),
            _ => Err(damaged(Damage::BlockType)),
        }
    }

    #[optimize(size)]
    fn read_codes(&mut self, bits: &mut Bits<'_>) -> Result<(), Problem> {
        const ORDER: [u8; 19] = [
            16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
        ];
        self.has_fixed_codes = false;
        let (lengths, distances) = (257 + bits.take(5), 1 + bits.take(5));
        let mut lens = [0u8; ORDER.len()];
        for symbol in ORDER.into_iter().take(4 + bits.take(4)) {
            *wrapped(&mut lens, symbol) = bits.take(3) as u8;
        }
        let code = &mut self.distances;
        if code.set(&lens) != Some(0) {
            return Err(damaged(Damage::CodeLengthsSet));
        }

        let mut lens = [0u8; MAX_LENGTH_SYMBOLS + DISTANCE_SYMBOLS];
        let lens = lens.split_at_mut(lengths + distances).0;
        let (mut unset, mut previous) = (&mut *lens, None);
        while !unset.is_empty() {
            let (len, count) = match code.decode(bits) {
                Some(16) => (previous, 3 + bits.take(2)),
                Some(17) => (Some(0), 3 + bits.take(3)),
                Some(18) => (Some(0), 11 + bits.take(7)),
                len => (len.map(|len| len as u8), 1),
            };
            let (len, run) =
                (len.zip(unset.split_off_mut(..count))).ok_or(damaged(Damage::BitLengthRepeat))?;
            run.fill(len);
            previous = Some(len);
        }

        let (lengths, distances) = lens.split_at(lengths);
        if lengths.get(usize::from(END_OF_BLOCK)) == Some(&0) {
            return Err(damaged(Damage::MissingEndOfBlock));
        }
        match self.lengths.set(lengths) {
            Some(0) => {}
            Some(_) if lengths.iter().all(|&len| len <= 1) => {}
            _ => return Err(damaged(Damage::LiteralLengthsSet)),
        }
        // As for Info-ZIP and 7-Zip, it need not be complete.
        let unused = self.distances.set(distances);
        unused.map(drop).ok_or(damaged(Damage::DistancesSet))
    }

    #[inline]
    fn read_symbol(&mut self, bits: &mut Bits<'_>, ends_stream: bool) -> Result<(), Problem> {
        let (base, extra_bits) = match self.lengths.decode(bits) {
            Some(literal @ ..END_OF_BLOCK) => {
                self.window.push(literal as u8);
                return Ok(());
            }
            Some(END_OF_BLOCK) => {
                self.end_block(bits, ends_stream);
                return Ok(());
            }
            Some(symbol @ ..285) => base_and_extra_bits(usize::from(symbol - 257), 2),
            Some(285) => (0, 16),
            _ => return Err(damaged(Damage::LiteralLengthCode)),
        };
        let mut len = 3 + base + bits.take(extra_bits);

        let symbol = self.distances.decode(bits);
        let symbol = symbol.ok_or(damaged(Damage::DistanceCode))?;
        let (base, extra_bits) = base_and_extra_bits(symbol.into(), 1);
        let distance = 1 + base + bits.take(extra_bits);

        let from = self.window.len().checked_sub(distance);
        let from = from.ok_or(damaged(Damage::DistanceTooFarBack))?;
        while len != 0 {
            let count = len.min(self.window.len() - from);
            self.window.extend_from_within(from..from + count);
            len -= count;
        }
        Ok(())
    }
}
