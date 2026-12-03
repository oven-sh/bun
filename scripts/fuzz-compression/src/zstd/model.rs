//! A plain decoder that says what is wrong with a frame, as the C library lets some of it pass.

use super::reference::hash;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Flaw {
    Truncated,
    Magic,
    Header,
    SkippableLen,
    DictionaryId,
    BlockType,
    EmptyBlock,
    LongBlock,
    LongContentOfBlock,
    LiteralsHeader,
    NoTable,
    Tree,
    /// Of bits for literals.
    Surplus,
    Shortage,
    Counts,
    TruncatedCounts,
    SequencesHeader,
    SequenceBits,
    LiteralLen,
    Offset,
    ContentSize,
    Checksum,
    /// For the caller.
    TooMuch,
}

type Result<T> = std::result::Result<T, Flaw>;

fn ensure(is_valid: bool, flaw: Flaw) -> Result<()> {
    is_valid.then_some(()).ok_or(flaw)
}

pub const BLOCK_MAX: usize = 128 << 10;
pub const FRAME_MAGIC: [u8; 4] = [0x28, 0xB5, 0x2F, 0xFD];
pub const DICTIONARY_MAGIC: [u8; 4] = [0x37, 0xA4, 0x30, 0xEC];
/// For literal lengths, offsets and match lengths.
pub const CODES: [usize; 3] = [36, 32, 53];
pub const LOG_MAX: [u32; 3] = [9, 8, 9];

/// The first value, and how many bits are added.
pub fn base_and_bits(kind: usize, code: usize) -> (usize, u32) {
    const LITERALS: [(usize, u32); 9] = [
        (16, 1),
        (18, 1),
        (20, 1),
        (22, 1),
        (24, 2),
        (28, 2),
        (32, 3),
        (40, 3),
        (48, 4),
    ];
    const MATCHES: [(usize, u32); 11] = [
        (35, 1),
        (37, 1),
        (39, 1),
        (41, 1),
        (43, 2),
        (47, 2),
        (51, 3),
        (59, 3),
        (67, 4),
        (83, 4),
        (99, 5),
    ];
    match (kind, code) {
        (0, ..16) => (code, 0),
        (0, ..25) => LITERALS[code - 16],
        (0, _) => (1 << (code - 19), code as u32 - 19),
        (1, _) => (1 << code, code as u32),
        (_, ..32) => (code + 3, 0),
        (_, ..43) => MATCHES[code - 32],
        _ => ((1 << (code - 36)) + 3, code as u32 - 36),
    }
}

/// The offsets to repeat after one that is written as `value`, which comes first.
pub fn repeats_after([a, b, c]: [usize; 3], value: usize, literal_len: usize) -> [usize; 3] {
    match (value, value + usize::from(literal_len == 0)) {
        (4.., _) => [value - 3, a, b],
        (_, 1) => [a, b, c],
        (_, 2) => [b, a, c],
        (_, 3) => [c, a, b],
        _ => [a.saturating_sub(1), a, b],
    }
}

fn little_endian(bytes: &[u8]) -> u64 {
    bytes
        .iter()
        .take(8)
        .rfold(0, |all, &it| all << 8 | u64::from(it))
}

/// From bit `start` on. Zeros are around `src`.
#[inline]
fn bits_at(src: &[u8], start: isize, count: u32) -> usize {
    let word = match src.get((start >> 3) as usize..) {
        Some(&[a, b, c, d, e, f, g, h, ..]) => {
            u64::from_le_bytes([a, b, c, d, e, f, g, h]) >> (start & 7)
        }
        Some(rest) => little_endian(rest) >> (start & 7),
        None if start < 0 => little_endian(src).unbounded_shl(-start as u32),
        None => 0,
    };
    (word & ((1 << count) - 1)) as usize
}

struct Backward<'a> {
    src: &'a [u8],
    left: isize,
}

impl<'a> Backward<'a> {
    fn new(src: &'a [u8], flaw: Flaw) -> Result<Self> {
        let mark = src.last().and_then(|it| it.checked_ilog2()).ok_or(flaw)?;
        Ok(Self {
            src,
            left: 8 * (src.len() as isize - 1) + mark as isize,
        })
    }

    #[inline]
    fn read(&mut self, count: u32) -> usize {
        self.left -= count as isize;
        bits_at(self.src, self.left, count)
    }
}

#[derive(Clone, Copy)]
pub struct Row {
    pub symbol: u8,
    pub bits: u32,
    pub base: usize,
}

/// For Finite State Entropy.
#[derive(Clone)]
pub struct Table {
    pub log: u32,
    pub rows: Vec<Row>,
}

impl Table {
    pub fn only(symbol: u8) -> Self {
        Self {
            log: 0,
            rows: vec![Row {
                symbol,
                bits: 0,
                base: 0,
            }],
        }
    }

    pub fn new(log: u32, counts: &[i32]) -> Self {
        let size = 1 << log;
        let (mut symbols, mut end, mut at) = (vec![0; size], size, 0);
        for symbol in (0..counts.len()).filter(|&it| counts[it] < 0) {
            end -= 1;
            symbols[end] = symbol;
        }
        for (symbol, &count) in counts.iter().enumerate() {
            for _ in 0..count {
                symbols[at] = symbol;
                at = (at + size / 2 + size / 8 + 3) % size;
                while at >= end {
                    at = (at + size / 2 + size / 8 + 3) % size;
                }
            }
        }
        let mut ranks = Vec::from_iter(counts.iter().map(|it| it.unsigned_abs() as usize));
        let row = |symbol: usize| {
            let (rank, bits) = (ranks[symbol], log - ranks[symbol].ilog2());
            ranks[symbol] += 1;
            Row {
                symbol: symbol as u8,
                bits,
                base: (rank << bits) - size,
            }
        };
        Self {
            log,
            rows: symbols.into_iter().map(row).collect(),
        }
    }

    pub fn predefined(kind: usize) -> Self {
        let runs: &[(i32, usize)] = match kind {
            0 => &[
                (4, 1),
                (3, 1),
                (2, 11),
                (1, 3),
                (2, 9),
                (3, 1),
                (2, 1),
                (1, 5),
                (-1, 4),
            ],
            1 => &[(1, 6), (2, 3), (1, 15), (-1, 5)],
            _ => &[(1, 1), (4, 1), (3, 1), (2, 6), (1, 37), (-1, 7)],
        };
        let counts = runs
            .iter()
            .flat_map(|&(count, times)| std::iter::repeat_n(count, times));
        Self::new([6, 5, 6][kind], &Vec::from_iter(counts))
    }

    pub fn read(src: &mut &[u8], log_max: u32, symbols_max: impl Fn(u32) -> usize) -> Result<Self> {
        let (log, mut at) = (bits_at(src, 0, 4) as u32 + 5, 4);
        ensure(log <= log_max, Flaw::Counts)?;
        let (mut counts, mut left) = (Vec::new(), 1 << log);
        while left > 0 {
            let values = left as usize + 2;
            let bits = values.next_power_of_two().ilog2();
            let (short_values, mut value) = ((1 << bits) - values, bits_at(src, at, bits - 1));
            if value >= short_values {
                value = bits_at(src, at, bits);
                value -= if value >> (bits - 1) != 0 {
                    short_values
                } else {
                    0
                };
                at += 1;
            }
            at += bits as isize - 1;
            counts.push(value as i32 - 1);
            left -= (value as i32 - 1).abs();
            let mut zeros = if value == 1 { 3 } else { 0 };
            while zeros == 3 {
                zeros = bits_at(src, at, 2);
                counts.resize(counts.len() + zeros, 0);
                at += 2;
            }
            ensure(at as usize <= 8 * src.len(), Flaw::TruncatedCounts)?;
            ensure(counts.len() <= symbols_max(log), Flaw::Counts)?;
        }
        *src = &src[(at as usize).div_ceil(8)..];
        Ok(Self::new(log, &counts))
    }
}

/// By the next `log` bits: a symbol and the length of its code.
#[derive(Clone)]
pub struct Tree {
    pub log: u32,
    pub rows: Vec<(u8, u8)>,
}

impl Tree {
    /// They are complete.
    pub fn new(weights: &[u8]) -> Self {
        let log = weights
            .iter()
            .map(|it| 1u32 << it >> 1)
            .sum::<u32>()
            .ilog2();
        let mut rows = Vec::with_capacity(1 << log);
        for weight in 1..=log as u8 {
            for symbol in (0..weights.len()).filter(|&it| weights[it] == weight) {
                rows.resize(
                    rows.len() + (1 << weight >> 1),
                    (symbol as u8, log as u8 + 1 - weight),
                );
            }
        }
        Self { log, rows }
    }

    fn read(src: &mut &[u8]) -> Result<Self> {
        let header = usize::from(*src.split_off_first().ok_or(Flaw::Tree)?);
        let mut weights = Vec::new();
        if header >= 128 {
            let pairs = src.split_off(..(header - 126) / 2).ok_or(Flaw::Tree)?;
            weights.extend(
                pairs
                    .iter()
                    .flat_map(|it| [it >> 4, it % 16])
                    .take(header - 127),
            );
        } else {
            let mut src = src.split_off(..header).ok_or(Flaw::Tree)?;
            // What the C library has room for.
            let table = Table::read(&mut src, 6, |log| if log == 6 { 12 } else { 92 })?;
            let mut bits = Backward::new(src, Flaw::Tree)?;
            let mut states = [bits.read(table.log), bits.read(table.log)];
            ensure(bits.left >= 0, Flaw::Tree)?;
            while bits.left >= 0 {
                ensure(weights.len() < 254, Flaw::Tree)?;
                let row = table.rows[states[0]];
                weights.push(row.symbol);
                states = [states[1], row.base + bits.read(row.bits)];
            }
            weights.push(table.rows[states[0]].symbol);
        }
        ensure(weights.iter().all(|&it| it <= 12), Flaw::Tree)?;
        let total = weights.iter().map(|it| 1u32 << it >> 1).sum::<u32>();
        let missing = (total + 1).next_power_of_two() - total;
        ensure(
            (1..1 << 12).contains(&total) && missing.is_power_of_two(),
            Flaw::Tree,
        )?;
        weights.push(missing.ilog2() as u8 + 1);
        ensure(weights.contains(&1), Flaw::Tree)?;
        Ok(Self::new(&weights))
    }

    fn decode(&self, src: &[u8], count: usize, out: &mut Vec<u8>) -> Result<()> {
        let mut left = Backward::new(src, Flaw::Shortage)?.left;
        for _ in 0..count {
            let (symbol, len) = self.rows[bits_at(src, left - self.log as isize, self.log)];
            out.push(symbol);
            left -= isize::from(len);
        }
        ensure(left <= 0, Flaw::Surplus)?;
        ensure(left >= 0, Flaw::Shortage)
    }
}

/// What a block leaves for the next.
#[derive(Clone)]
pub struct Entropy {
    pub tree: Option<Tree>,
    pub tables: [Option<Table>; 3],
    pub repeats: [usize; 3],
}

pub struct Dictionary<'a> {
    pub bytes: &'a [u8],
    pub id: u32,
    pub entropy: Entropy,
    pub content_len: usize,
}

impl<'a> Dictionary<'a> {
    pub fn raw(bytes: &'a [u8]) -> Self {
        let entropy = Entropy {
            tree: None,
            tables: [None, None, None],
            repeats: [1, 4, 8],
        };
        Self {
            bytes,
            id: 0,
            entropy,
            content_len: bytes.len(),
        }
    }

    pub fn new(bytes: &'a [u8]) -> Result<Self> {
        let mut this = Self::raw(bytes);
        if bytes.len() >= 8 && bytes.starts_with(&DICTIONARY_MAGIC) {
            let mut src = &bytes[8..];
            this.id = little_endian(&bytes[4..8]) as u32;
            this.entropy.tree = Some(Tree::read(&mut src)?);
            for kind in [1, 2, 0] {
                this.entropy.tables[kind] =
                    Some(Table::read(&mut src, LOG_MAX[kind], |_| CODES[kind])?);
            }
            for repeat in &mut this.entropy.repeats {
                *repeat = little_endian(src.split_off(..4).ok_or(Flaw::Truncated)?) as usize;
            }
            ensure(
                this.entropy
                    .repeats
                    .iter()
                    .all(|it| (1..=src.len()).contains(it)),
                Flaw::Offset,
            )?;
            this.content_len = src.len();
        }
        Ok(this)
    }
}

#[derive(Default)]
pub struct Decoded {
    /// As far as there is no flaw, in whole blocks. Only raw ones can be cut off.
    pub content: Vec<u8>,
    pub flaw: Option<Flaw>,
    /// Where complete frames end.
    pub frame_ends: Vec<usize>,
    /// How much input follows each block, and where its content ends.
    pub block_ends: Vec<[usize; 2]>,
    pub largest_window: u64,
    /// It only passes if a decoder happens to have more memory.
    pub exceeds_window: bool,
    /// The format or an old version of the C library rules it out, and the current one never minds.
    pub is_unorthodox: bool,
}

struct Frame<'a> {
    dictionary: &'a Dictionary<'a>,
    entropy: Entropy,
    window: u64,
    start: usize,
}

/// Up to about `len_max` bytes.
pub fn decode(
    src: &mut [u8],
    dictionary: &Dictionary<'_>,
    len_max: usize,
    repairs_checksums: bool,
) -> Decoded {
    let (mut decoded, mut at) = (Decoded::default(), 0);
    while at < src.len() {
        let (mut rest, start) = (&src[at..], decoded.content.len());
        let has_checksum = decoded.frame(&mut rest, dictionary, len_max);
        at = src.len() - rest.len();
        decoded.flaw = has_checksum.err();
        if has_checksum == Ok(true) {
            let expected = (hash(&decoded.content[start..]) as u32).to_le_bytes();
            match src[at..].first_chunk_mut() {
                Some(checksum) if repairs_checksums => *checksum = expected,
                Some(checksum) => decoded.flaw = (*checksum != expected).then_some(Flaw::Checksum),
                None => decoded.flaw = Some(Flaw::Truncated),
            }
            at += 4;
        }
        if decoded.flaw.is_some() {
            break;
        }
        decoded.frame_ends.push(at);
    }
    decoded
}

impl Decoded {
    /// Returns whether a checksum follows.
    fn frame(
        &mut self,
        src: &mut &[u8],
        dictionary: &Dictionary<'_>,
        len_max: usize,
    ) -> Result<bool> {
        let magic = &src[..src.len().min(4)];
        let is_skippable = magic[0] >> 4 == 5 && [0x2A, 0x4D, 0x18].starts_with(&magic[1..]);
        ensure(is_skippable || FRAME_MAGIC.starts_with(magic), Flaw::Magic)?;
        let mut take = |len| {
            src.split_off(..len)
                .map(little_endian)
                .ok_or(Flaw::Truncated)
        };
        take(4)?;
        if is_skippable {
            let len = take(4)?;
            ensure(len + 8 < 1 << 32, Flaw::SkippableLen)?;
            return take(len as usize).map(|_| false);
        }
        let descriptor = take(1)? as usize;
        let is_single = descriptor >> 5 & 1;
        let (window, id) = (take(1 - is_single)?, take([0, 1, 2, 4][descriptor % 4])?);
        let size_len = [is_single, 2, 4, 8][descriptor >> 6];
        let size = take(size_len)? + if size_len == 2 { 256 } else { 0 };
        ensure(descriptor & 8 == 0 && window >> 3 <= 21, Flaw::Header)?;
        ensure(id == 0 || id == dictionary.id.into(), Flaw::DictionaryId)?;
        let window = if is_single == 1 {
            size
        } else {
            (8 + window % 8) << (window / 8 + 7)
        };
        let size = (size_len != 0 && size != u64::MAX).then_some(size);
        self.largest_window = self.largest_window.max(window);

        let (start, block_max) = (self.content.len(), window.min(BLOCK_MAX as u64) as usize);
        let mut frame = Frame {
            dictionary,
            entropy: dictionary.entropy.clone(),
            window,
            start,
        };
        loop {
            let header = little_endian(src.split_off(..3).ok_or(Flaw::Truncated)?) as usize;
            let (block_start, len) = (self.content.len(), header >> 3);
            match header >> 1 & 3 {
                0 => {
                    ensure(len <= block_max, Flaw::LongContentOfBlock)?;
                    self.content.extend_from_slice(&src[..len.min(src.len())]);
                }
                1 => {
                    self.exceeds_window |= block_max == 0;
                    self.is_unorthodox |= block_start == start;
                    let byte = *src.first().ok_or(Flaw::Truncated)?;
                    ensure(len <= block_max, Flaw::LongContentOfBlock)?;
                    self.content.resize(block_start + len, byte);
                }
                2 => {
                    ensure(len != 0, Flaw::EmptyBlock)?;
                    ensure(len <= block_max, Flaw::LongBlock)?;
                    let block = src.get(..len).ok_or(Flaw::Truncated)?;
                    let result = self.block(block, &mut frame, block_max);
                    result.inspect_err(|_| self.content.truncate(block_start))?;
                }
                _ => return Err(Flaw::BlockType),
            }
            let so_far = (self.content.len() - start) as u64;
            ensure(size.is_none_or(|it| so_far <= it), Flaw::ContentSize)?;
            src.split_off(..if header >> 1 & 3 == 1 { 1 } else { len })
                .ok_or(Flaw::Truncated)?;
            ensure(self.content.len() <= len_max, Flaw::TooMuch)?;
            self.block_ends.push([src.len(), self.content.len()]);
            if header % 2 == 1 {
                ensure(size.is_none_or(|it| so_far == it), Flaw::ContentSize)?;
                return Ok(descriptor & 4 != 0);
            }
        }
    }

    fn literals(
        &mut self,
        src: &mut &[u8],
        tree: &mut Option<Tree>,
        block_max: usize,
    ) -> Result<Vec<u8>> {
        let (kind, format) = (src[0] % 4, usize::from(src[0] >> 2) % 4);
        ensure(kind != 3 || tree.is_some(), Flaw::NoTable)?;
        let mut take = |len| src.split_off(..len).ok_or(Flaw::LiteralsHeader);
        if kind < 2 {
            let count = little_endian(take([1, 2, 1, 3][format])?) as usize >> (3 + format % 2);
            ensure(count <= block_max, Flaw::LiteralsHeader)?;
            return Ok(if kind == 0 {
                take(count)?.to_vec()
            } else {
                vec![take(1)?[0]; count]
            });
        }
        let (sizes, bits) = (
            little_endian(take([3, 3, 4, 5][format])?) as usize >> 4,
            [10, 10, 14, 18][format],
        );
        let (count, mut content) = (sizes % (1 << bits), take(sizes >> bits)?);
        ensure(
            count <= block_max && (format == 0 || count >= 6),
            Flaw::LiteralsHeader,
        )?;
        if kind == 2 {
            *tree = Some(Tree::read(&mut content)?);
        }
        let (tree, mut literals) = (tree.as_ref().unwrap(), Vec::with_capacity(count));
        self.is_unorthodox |= kind == 2 && tree.log > 11;
        if format != 0 {
            for len in content
                .split_off(..6)
                .ok_or(Flaw::LiteralsHeader)?
                .chunks(2)
            {
                let stream = content.split_off(..little_endian(len) as usize);
                tree.decode(
                    stream.ok_or(Flaw::LiteralsHeader)?,
                    count.div_ceil(4),
                    &mut literals,
                )?;
            }
        }
        tree.decode(content, count - literals.len(), &mut literals)?;
        Ok(literals)
    }

    fn block(&mut self, mut src: &[u8], frame: &mut Frame<'_>, block_max: usize) -> Result<()> {
        let literals = self.literals(&mut src, &mut frame.entropy.tree, block_max)?;
        let (mut literals, end) = (&literals[..], self.content.len() + block_max);
        let mut take = |len| {
            src.split_off(..len)
                .map(little_endian)
                .ok_or(Flaw::SequencesHeader)
        };
        let count = match take(1)? {
            count @ ..128 => count,
            255 => take(2)? + 0x7F00,
            high => (high - 128) << 8 | take(1)?,
        };
        if count != 0 {
            let modes = take(1)?;
            ensure(modes % 4 == 0, Flaw::SequencesHeader)?;
            for (kind, table) in frame.entropy.tables.iter_mut().enumerate() {
                self.is_unorthodox |= modes >> (6 - 2 * kind) & 3 == 2 && src.len() < 4;
                *table = Some(match modes >> (6 - 2 * kind) & 3 {
                    0 => Table::predefined(kind),
                    1 => {
                        let code = src
                            .split_off_first()
                            .filter(|&&it| usize::from(it) < CODES[kind]);
                        Table::only(*code.ok_or(Flaw::Counts)?)
                    }
                    2 => Table::read(&mut src, LOG_MAX[kind], |_| CODES[kind])?,
                    _ => table.take().ok_or(Flaw::NoTable)?,
                });
            }
            let tables = frame
                .entropy
                .tables
                .each_ref()
                .map(|it| it.as_ref().unwrap());
            let mut bits = Backward::new(std::mem::take(&mut src), Flaw::SequenceBits)?;
            let mut rows = tables.map(|it| it.rows[bits.read(it.log)]);
            for left in (0..count).rev() {
                let [value, match_len, literal_len] = [1, 2, 0].map(|kind| {
                    let (base, count) = base_and_bits(kind, rows[kind].symbol.into());
                    base + bits.read(count)
                });
                for kind in [0, 2, 1].into_iter().filter(|_| left != 0) {
                    rows[kind] = tables[kind].rows[rows[kind].base + bits.read(rows[kind].bits)];
                }
                ensure(bits.left >= 0, Flaw::SequenceBits)?;
                ensure(
                    self.content.len() + literal_len + match_len <= end,
                    Flaw::LongContentOfBlock,
                )?;
                self.content
                    .extend_from_slice(literals.split_off(..literal_len).ok_or(Flaw::LiteralLen)?);
                frame.entropy.repeats = repeats_after(frame.entropy.repeats, value, literal_len);
                self.repeat(frame, match_len)?;
            }
            ensure(bits.left == 0, Flaw::SequenceBits)?;
        }
        ensure(src.is_empty(), Flaw::SequencesHeader)?;
        ensure(
            self.content.len() + literals.len() <= end,
            Flaw::LongContentOfBlock,
        )?;
        self.content.extend_from_slice(literals);
        Ok(())
    }

    fn repeat(&mut self, frame: &Frame<'_>, len: usize) -> Result<()> {
        let (offset, so_far) = (frame.entropy.repeats[0], self.content.len() - frame.start);
        let (dictionary, end) = (frame.dictionary.bytes, self.content.len() + len);
        ensure(
            (1..=so_far + dictionary.len()).contains(&offset),
            Flaw::Offset,
        )?;
        self.exceeds_window |= offset.min(so_far) as u64 > frame.window;
        self.is_unorthodox |= offset > so_far + frame.dictionary.content_len;
        if offset > so_far {
            let from = &dictionary[dictionary.len() + so_far - offset..];
            self.content.extend_from_slice(&from[..len.min(from.len())]);
        }
        let from = self.content.len().wrapping_sub(offset);
        while self.content.len() < end {
            let len = (end - self.content.len()).min(self.content.len() - from);
            self.content.extend_from_within(from..from + len);
        }
        Ok(())
    }
}
