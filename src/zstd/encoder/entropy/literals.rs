//! The literals section.

use bun_zstd_decoder::array::get_or_allocate;
use bun_zstd_decoder::format::Encoding;
use bun_zstd_decoder::{Error, Result};

use super::Reuse;
use super::histogram::Histogram;
use super::huffman::{DESCRIPTION_LEN_MAX, Streams, Table};
use crate::bytes::{is_one_byte_repeated, put};
use crate::parameters::{Strategy, Tuning};

const FOUR_STREAMS_FROM: usize = 256;

/// `content` is all `len` literals, or the one that they repeat.
fn write_plain(encoding: Encoding, len: usize, content: &[u8], out: &mut [u8]) -> Result<usize> {
    let (header, header_len) = match len as u32 {
        len @ ..32 => (len << 3, 1),
        len @ ..4096 => (len << 4 | 1 << 2, 2),
        len => (len << 4 | 3 << 2, 3),
    };
    let header = (header | encoding as u32).to_le_bytes();
    let mut write = || {
        let (start, rest) = out.split_at_mut_checked(header_len)?;
        put(start, header.get(..header_len)?)?;
        put(rest, content)
    };
    write().ok_or(Error::DstSizeTooSmall)?;
    Ok(header_len + content.len())
}

fn write_raw(literals: &[u8], out: &mut [u8]) -> Result<usize> {
    write_plain(Encoding::Basic, literals.len(), literals, out)
}

fn write_repeated(literals: &[u8], out: &mut [u8]) -> Result<usize> {
    let first = literals.get(..1).ok_or(Error::Internal)?;
    write_plain(Encoding::Rle, literals.len(), first, out)
}

fn compressed_header_len(len: usize) -> usize {
    3 + usize::from(len >= 1 << 10) + usize::from(len >= 16 << 10)
}

/// Fills `header`, which is 3 to 5 bytes long.
fn write_compressed_header(
    header: &mut [u8],
    encoding: Encoding,
    streams: Streams,
    len: usize,
    compressed_len: usize,
) {
    let (format, bits) = match header.len() {
        3 => (u64::from(streams == Streams::Four), 10),
        4 => (2, 14),
        _ => (3, 18),
    };
    let value =
        encoding as u64 | format << 2 | (len as u64) << 4 | (compressed_len as u64) << (4 + bits);
    for (to, from) in header.iter_mut().zip(value.to_le_bytes()) {
        *to = from;
    }
}

fn is_too_even(largest_count: usize, len: usize) -> bool {
    largest_count <= (len >> 7) + 4
}

/// Going by samples.
pub(crate) fn looks_random(literals: &[u8]) -> bool {
    const SAMPLE_LEN: usize = 4096;
    if literals.len() < 10 * SAMPLE_LEN {
        return false;
    }
    let samples = [literals.first_chunk::<SAMPLE_LEN>(), literals.last_chunk()];
    let largest = |sample: &[u8; SAMPLE_LEN]| Histogram::of(sample).largest_count;
    is_too_even(
        samples.into_iter().flatten().map(largest).sum(),
        2 * SAMPLE_LEN,
    )
}

/// How literals are going to be encoded.
pub(crate) enum LiteralsPlan<'a> {
    Basic,
    Rle,
    Compressed {
        /// Of the streams and the description.
        estimated_len: usize,
        /// Of the table, until a block has it.
        description: Option<&'a [u8]>,
    },
    Repeat {
        estimated_len: usize,
    },
}

impl LiteralsPlan<'_> {
    /// For the `len` literals that it was made for, given what headers add to compressed ones.
    pub(crate) fn estimated_len(&self, len: usize, overhead: usize) -> usize {
        match *self {
            Self::Basic => len,
            Self::Rle => 1,
            Self::Compressed { estimated_len, .. } | Self::Repeat { estimated_len } => {
                estimated_len + overhead
            }
        }
    }

    /// Later parts repeat the table.
    pub(crate) fn drop_description(&mut self) {
        if let Self::Compressed { description, .. } = self {
            *description = None;
        }
    }

    pub(crate) fn has_written_new_table(&self) -> bool {
        matches!(
            self,
            Self::Compressed {
                description: None,
                ..
            }
        )
    }
}

fn reusable<'a>(table: &'a Option<Box<Table>>, reuse: Reuse, counts: &[u32]) -> Option<&'a Table> {
    table.as_deref().filter(|table| match reuse {
        Reuse::Never => false,
        Reuse::IfComplete => table.has_codes_for(counts),
        Reuse::Always => true,
    })
}

/// The table that a decoder has, and the one that may replace it.
pub(crate) struct LiteralTables {
    current: Option<Box<Table>>,
    candidate: Option<Box<Table>>,
    pub(super) reuse: Reuse,
}

impl LiteralTables {
    pub(super) const EMPTY: Self = Self {
        current: None,
        candidate: None,
        reuse: Reuse::Never,
    };

    /// The table, if it has codes for all bytes.
    pub(crate) fn complete(&self) -> Option<&Table> {
        self.current
            .as_deref()
            .filter(|_| self.reuse == Reuse::Always)
    }

    pub(crate) fn load(&mut self, weights: &[u8], log: u32, reuse: Reuse) -> Result<()> {
        get_or_allocate(&mut self.current, || Table::EMPTY)?.build_from_weights(weights, log);
        self.reuse = reuse;
        Ok(())
    }

    pub(super) fn accept_candidate(&mut self) {
        core::mem::swap(&mut self.current, &mut self.candidate);
        self.reuse = Reuse::IfComplete;
    }

    pub(super) fn copy_from(&mut self, other: &Self) -> Result<()> {
        if let Some(table) = &other.current {
            *get_or_allocate(&mut self.current, || Table::EMPTY)? = **table;
        }
        self.reuse = other.reuse;
        Ok(())
    }

    /// Returns the length of the section.
    pub(super) fn compress(
        &mut self,
        literals: &[u8],
        tuning: &Tuning,
        has_few_matches: bool,
        out: &mut [u8],
    ) -> Result<(usize, Encoding)> {
        let len = literals.len();
        let min_len = match self.reuse {
            Reuse::Always => 6,
            _ if tuning.strategy < Strategy::Lazy2 => 64,
            _ => 8 << (9 - tuning.strategy as usize).min(1),
        };
        if tuning.compresses_literals() && len >= min_len {
            let header_len = compressed_header_len(len);
            if out.len() <= header_len {
                return Err(Error::DstSizeTooSmall);
            }
            let (header, rest) = out.split_at_mut(header_len);
            let streams =
                if len < FOUR_STREAMS_FROM || (self.reuse == Reuse::Always && header_len == 3) {
                    Streams::One
                } else {
                    Streams::Four
                };
            let compressed =
                self.compress_streams(literals, tuning.strategy, has_few_matches, streams, rest)?;
            if let Some((written, encoding)) = compressed
                && written < tuning.strategy.worth_it_below(len)
            {
                if written == 1 && (len >= 8 || is_one_byte_repeated(literals)) {
                    return Ok((write_repeated(literals, out)?, Encoding::Rle));
                }
                write_compressed_header(header, encoding, streams, len, written);
                return Ok((header_len + written, encoding));
            }
        }
        Ok((write_raw(literals, out)?, Encoding::Basic))
    }

    /// A length of 1 can stand for literals that are all the same.
    fn compress_streams(
        &mut self,
        literals: &[u8],
        strategy: Strategy,
        has_few_matches: bool,
        streams: Streams,
        out: &mut [u8],
    ) -> Result<Option<(usize, Encoding)>> {
        let len = literals.len();
        let prefers_reuse = strategy < Strategy::Lazy && len <= 1024;
        let repeat = |table: &Table, out: &mut [u8]| {
            let written = table.compress(literals, out, streams);
            Ok(written.map(|written| (written, Encoding::Repeat)))
        };

        if let Some(current) = self.complete().filter(|_| prefers_reuse) {
            return repeat(current, out);
        }
        if has_few_matches && looks_random(literals) {
            return Ok(None);
        }
        let is_hurried = strategy.is_hurried();
        let histogram = if is_hurried {
            Histogram::estimate(literals, if strategy < Strategy::Greedy { 12 } else { 14 })
        } else {
            Histogram::of(literals)
        };
        if histogram.largest_count == len {
            return Ok(Some((1, Encoding::Rle)));
        }
        if is_too_even(histogram.largest_count, len) {
            return Ok(None);
        }
        let counts = histogram.used();
        let current = reusable(&self.current, self.reuse, counts);
        if let Some(current) = current.filter(|_| prefers_reuse) {
            return repeat(current, out);
        }

        let candidate = get_or_allocate(&mut self.candidate, || Table::EMPTY)?;
        if !is_hurried || candidate.build_quickly(&histogram, len).is_none() {
            let is_short = strategy == Strategy::Optimal && len < FOUR_STREAMS_FROM;
            candidate.build(counts, len, strategy >= Strategy::Ultra || is_short);
        }
        let Ok(description_len) = candidate.describe(out) else {
            return Ok(None);
        };
        let is_too_long = description_len + 12 >= len;
        let new_len = || description_len + candidate.compressed_len(counts);
        if let Some(current) = current
            && (current.compressed_len(counts) <= new_len() || is_too_long)
        {
            return repeat(current, out);
        }
        if is_too_long || (has_few_matches && new_len() >= strategy.worth_it_below(len)) {
            return Ok(None);
        }
        let out = out.get_mut(description_len..).ok_or(Error::Internal)?;
        let written = candidate.compress(literals, out, streams);
        Ok(written.map(|written| (description_len + written, Encoding::Compressed)))
    }

    /// `None` if there is a gain, but the table for it cannot be described. `room` is for the description.
    pub(crate) fn plan<'a>(
        &mut self,
        literals: &[u8],
        tuning: &Tuning,
        room: &'a mut [u8; DESCRIPTION_LEN_MAX],
    ) -> Result<Option<LiteralsPlan<'a>>> {
        let len = literals.len();
        let too_few = if self.reuse == Reuse::Always { 6 } else { 63 };
        if !tuning.compresses_literals() || len <= too_few {
            return Ok(Some(LiteralsPlan::Basic));
        }
        let histogram = Histogram::of(literals);
        if histogram.largest_count == len {
            return Ok(Some(LiteralsPlan::Rle));
        }
        if is_too_even(histogram.largest_count, len) {
            return Ok(Some(LiteralsPlan::Basic));
        }

        let counts = histogram.used();
        let candidate = get_or_allocate(&mut self.candidate, || Table::EMPTY)?;
        candidate.build(counts, len, tuning.strategy >= Strategy::Ultra);
        let streams_len = candidate.compressed_len(counts);
        let description = (candidate.describe(room).ok()).and_then(|len| room.get(..len));
        // Without one, the other choices are weighed against a byte less.
        let description_len = description.map_or(usize::MAX, <[u8]>::len);
        let new_len = streams_len.wrapping_add(description_len);

        if let Some(current) = reusable(&self.current, self.reuse, counts) {
            let old_len = current.compressed_len(counts);
            if old_len < len && (old_len <= new_len || description_len.wrapping_add(12) >= len) {
                return Ok(Some(LiteralsPlan::Repeat {
                    estimated_len: old_len,
                }));
            }
        }
        if new_len >= len {
            return Ok(Some(LiteralsPlan::Basic));
        }
        Ok(description.map(|description| LiteralsPlan::Compressed {
            estimated_len: new_len,
            description: Some(description),
        }))
    }

    /// For a part of the literals of `plan`. Also tells whether later parts can repeat its table.
    pub(crate) fn write_part(
        &self,
        plan: &LiteralsPlan<'_>,
        literals: &[u8],
        out: &mut [u8],
    ) -> Result<Option<(usize, bool)>> {
        let len = literals.len();
        let (table, description) = match *plan {
            LiteralsPlan::Rle if len != 0 => {
                return Ok(Some((write_repeated(literals, out)?, false)));
            }
            LiteralsPlan::Compressed { description, .. } if len != 0 => {
                (&self.candidate, description)
            }
            LiteralsPlan::Repeat { .. } if len != 0 => (&self.current, None),
            _ => return Ok(Some((write_raw(literals, out)?, false))),
        };
        let table = table.as_ref().ok_or(Error::Internal)?;

        // The header comes first, so it has room for the description as well.
        let header_len = compressed_header_len(len + description.map_or(0, |_| 200));
        let streams = if header_len == 3 {
            Streams::One
        } else {
            Streams::Four
        };
        let (header, mut rest) = out
            .split_at_mut_checked(header_len)
            .ok_or(Error::DstSizeTooSmall)?;
        let (mut encoding, mut written) = (Encoding::Repeat, 0);
        if let Some(description) = description {
            put(rest, description).ok_or(Error::DstSizeTooSmall)?;
            (encoding, written) = (Encoding::Compressed, description.len());
            rest = rest.get_mut(written..).unwrap_or_default();
        }
        let Some(streams_len) = table.compress(literals, rest, streams) else {
            return Ok(None);
        };
        written += streams_len;
        if (description.is_none() && written >= len) || header_len < compressed_header_len(written)
        {
            return Ok(Some((write_raw(literals, out)?, false)));
        }
        write_compressed_header(header, encoding, streams, len, written);
        Ok(Some((header_len + written, true)))
    }
}

#[test]
fn a_part_without_literals_is_raw() -> Result<()> {
    let mut out = [0xFF; 2];
    let written = LiteralTables::EMPTY.write_part(&LiteralsPlan::Rle, &[], &mut out)?;
    assert_eq!((written, out), (Some((1, false)), [0, 0xFF]));
    Ok(())
}

#[test]
fn there_has_to_be_room_behind_the_header() {
    use crate::parameters::{Purpose, Request};

    let tuning = Request::new(1).tuning(None, Purpose::Frame { dictionary_len: 0 });
    let mut tables = LiteralTables::EMPTY;
    let mut len = |room| {
        Ok(tables
            .compress(&[7; 64], &tuning, false, &mut vec![0; room])?
            .0)
    };
    assert_eq!([len(2), len(3)], [Err(Error::DstSizeTooSmall); 2]);
    assert_eq!(len(4), Ok(3));
}
