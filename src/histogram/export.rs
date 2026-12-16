//! The CBOR (RFC 8949) format of `histogram.export()` and `importHistogram()`:
//! https://github.com/nodejs/node/blob/v26.12.1/src/histogram.cc#L1570

use crate::{EMPTY_MIN, Ewma, Histogram};

const UINT: u8 = 0;
const ARRAY: u8 = 4 << 5;
const MAP: u8 = 5 << 5;
const FLOAT64: u8 = 0xfb;

const VERSION: u64 = 2;
/// Refuses the keys it does not know.
const STRICT_VERSION: u64 = 1;
const MAX_SKIP_DEPTH: u32 = 16;

fn write_head(out: &mut Vec<u8>, major: u8, value: u64) {
    if value <= 23 {
        out.push(major | value as u8);
    } else if let Ok(value) = u8::try_from(value) {
        out.extend([major | 24, value]);
    } else if let Ok(value) = u16::try_from(value) {
        out.push(major | 25);
        out.extend(value.to_be_bytes());
    } else if let Ok(value) = u32::try_from(value) {
        out.push(major | 26);
        out.extend(value.to_be_bytes());
    } else {
        out.push(major | 27);
        out.extend(value.to_be_bytes());
    }
}

fn write_uint_entry(out: &mut Vec<u8>, key: u64, value: u64) {
    write_head(out, UINT, key);
    write_head(out, UINT, value);
}

fn write_float_entry(out: &mut Vec<u8>, key: u64, value: f64) {
    write_head(out, UINT, key);
    out.push(FLOAT64);
    out.extend(value.to_be_bytes());
}

struct Reader<'a>(&'a [u8]);

impl Reader<'_> {
    fn take<const N: usize>(&mut self) -> Option<[u8; N]> {
        let (taken, rest) = self.0.split_first_chunk()?;
        self.0 = rest;
        Some(*taken)
    }

    fn advance(&mut self, len: u64) -> Option<()> {
        self.0 = self.0.get(usize::try_from(len).ok()?..)?;
        Some(())
    }

    /// The argument of an item of any major type.
    fn any_head(&mut self) -> Option<u64> {
        let [initial] = self.take()?;
        Some(match initial & 0x1f {
            info @ 0..=23 => info.into(),
            24 => u8::from_be_bytes(self.take()?).into(),
            25 => u16::from_be_bytes(self.take()?).into(),
            26 => u32::from_be_bytes(self.take()?).into(),
            27 => u64::from_be_bytes(self.take()?),
            _ => return None,
        })
    }

    fn head(&mut self, major: u8) -> Option<u64> {
        if self.0.first()? & 0xe0 != major {
            return None;
        }
        self.any_head()
    }

    fn int64(&mut self) -> Option<u64> {
        self.head(UINT).filter(|&value| value <= i64::MAX as u64)
    }

    fn int32(&mut self) -> Option<u32> {
        let value = self.head(UINT).filter(|&value| value <= i32::MAX as u64)?;
        Some(value as u32)
    }

    fn number(&mut self) -> Option<f64> {
        if *self.0.first()? == FLOAT64 {
            self.advance(1)?;
            return Some(f64::from_be_bytes(self.take()?));
        }
        Some(self.head(UINT)? as f64)
    }

    fn skip(&mut self, depth: u32) -> Option<()> {
        if depth > MAX_SKIP_DEPTH {
            return None;
        }
        let major = self.0.first()? >> 5;
        let argument = self.any_head()?;
        match major {
            2 | 3 => self.advance(argument),
            4 | 5 => {
                if argument > self.0.len() as u64 {
                    return None;
                }
                let items = if major == 4 { argument } else { argument * 2 };
                (0..items).try_for_each(|_| self.skip(depth + 1))
            }
            6 => self.skip(depth + 1),
            _ => Some(()),
        }
    }
}

/// False if `key`, which is below 64, was seen before.
fn mark_seen(seen: &mut u64, key: u64) -> bool {
    let is_new = *seen & (1 << key) == 0;
    *seen |= 1 << key;
    is_new
}

impl Histogram {
    #[optimize(size)]
    pub fn export(&self) -> Vec<u8> {
        let has_ewma = self.ewma.alpha > 0.0;
        let first_nonzero_slot = self.counts().find(|&(index, _)| index != 0);
        let mut out = Vec::new();
        write_head(&mut out, MAP, if has_ewma { 12 } else { 11 });
        write_uint_entry(&mut out, 0, VERSION);
        write_uint_entry(&mut out, 1, self.lowest_discernible_value);
        write_uint_entry(&mut out, 2, self.highest_trackable_value);
        write_uint_entry(&mut out, 3, self.figures.into());
        write_uint_entry(&mut out, 4, self.count);
        write_uint_entry(
            &mut out,
            5,
            first_nonzero_slot.map_or(EMPTY_MIN, |(index, _)| self.slot(index).lowest),
        );
        write_uint_entry(&mut out, 6, self.max());
        write_uint_entry(&mut out, 7, self.exported_index_offset as u64);
        write_float_entry(&mut out, 8, 1.0);
        write_uint_entry(&mut out, 9, self.counts_len() as u64);
        write_head(&mut out, UINT, 10);
        let len = self.counts_len();
        let mut counts: Vec<_> = (self.counts())
            .map(|(index, n)| ((index + len - self.exported_index_offset) % len, n))
            .collect();
        // In order but for the offset.
        let lowest = (counts.first()).and_then(|first| counts.iter().position(|it| it.0 < first.0));
        counts.rotate_left(lowest.unwrap_or(0));
        write_head(&mut out, ARRAY, counts.len() as u64 * 2);
        let mut previous = 0;
        for (index, n) in counts {
            write_uint_entry(&mut out, (index - previous) as u64, n);
            previous = index;
        }
        if has_ewma {
            write_head(&mut out, UINT, 11);
            write_head(&mut out, MAP, 5);
            write_float_entry(&mut out, 0, self.ewma.alpha);
            write_float_entry(&mut out, 1, self.ewma.mean);
            write_float_entry(&mut out, 2, self.ewma.variance);
            write_float_entry(&mut out, 3, self.ewma.error_rate);
            write_uint_entry(&mut out, 4, self.ewma.threshold);
        }
        out
    }

    /// Node.js: the minimum and the maximum are those in `data`, whatever the counts say.
    #[optimize(size)]
    pub fn import(data: &[u8]) -> Option<Self> {
        let mut reader = Reader(data);
        let (mut lowest, mut highest, mut figures) = (1, i64::MAX as u64, 3);
        let mut total_count = None;
        let (mut index_offset, mut counts_len) = (0, 0);
        let mut version = STRICT_VERSION;
        let (mut seen, mut seen_in_ewma) = (0, 0);
        let mut has_unknown_keys = false;
        let mut counts = Vec::new();
        let mut ewma = Ewma::default();

        for _ in 0..reader.head(MAP)? {
            let key = reader.head(UINT)?;
            if key > 11 {
                reader.skip(0)?;
                has_unknown_keys = true;
                continue;
            }
            if !mark_seen(&mut seen, key) {
                return None;
            }
            match key {
                0 => {
                    version = reader.head(UINT)?;
                    if !(STRICT_VERSION..=VERSION).contains(&version) {
                        return None;
                    }
                }
                1 => lowest = reader.int64()?,
                2 => highest = reader.int64()?,
                3 => figures = reader.int32()?,
                4 => total_count = Some(reader.int64()?),
                5 | 6 => {
                    reader.int64()?;
                }
                7 => index_offset = reader.int32()? as usize,
                8 => {
                    reader.number()?;
                }
                9 => counts_len = reader.int32()? as usize,
                10 => {
                    let len = reader.head(ARRAY)?;
                    if len % 2 != 0 || len > reader.0.len() as u64 {
                        return None;
                    }
                    let mut index = 0;
                    for pair in 0..len / 2 {
                        let delta = reader.int32()?;
                        let n = reader.int64()?;
                        if pair > 0 && delta == 0 {
                            return None;
                        }
                        index += u64::from(delta);
                        counts.push((usize::try_from(index).ok()?, n));
                    }
                }
                _ => {
                    for _ in 0..reader.head(MAP)? {
                        let key = reader.head(UINT)?;
                        if key > 4 {
                            reader.skip(0)?;
                            has_unknown_keys = true;
                            continue;
                        }
                        if !mark_seen(&mut seen_in_ewma, key) {
                            return None;
                        }
                        match key {
                            0 => ewma.alpha = reader.number()?,
                            1 => ewma.mean = reader.number()?,
                            2 => ewma.variance = reader.number()?,
                            3 => ewma.error_rate = reader.number()?,
                            _ => ewma.threshold = reader.int64()?,
                        }
                    }
                }
            }
        }

        if version == STRICT_VERSION && has_unknown_keys {
            return None;
        }
        let mut histogram = Self::new(lowest, highest, figures)?;
        if histogram.counts_len() != counts_len || index_offset >= counts_len {
            return None;
        }
        histogram.exported_index_offset = index_offset;
        for (index, n) in counts {
            if index >= counts_len || n > i64::MAX as u64 - histogram.count {
                return None;
            }
            if n != 0 {
                histogram.add_to_slot((index + index_offset) % counts_len, n);
            }
        }
        if total_count.is_some_and(|count| count != histogram.count) {
            return None;
        }
        if ewma.alpha > 0.0 {
            ewma.has_samples = true;
            if ewma.alpha >= 1.0 {
                ewma.alpha = 0.0;
            }
            histogram.ewma = ewma;
        } else {
            histogram.ewma.threshold = ewma.threshold;
        }
        Some(histogram)
    }
}
