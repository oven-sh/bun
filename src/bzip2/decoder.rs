use crate::*;

const MAX_CODE_LEN: usize = 20;
const MAX_SELECTORS: usize = 18002;
const FAST_BITS: usize = 10;

/// The distances between the bytes that old versions flipped in repetitive blocks.
#[rustfmt::skip]
const RANDOM: [u16; 512] = [
    619, 720, 127, 481, 931, 816, 813, 233, 566, 247, 985, 724, 205, 454, 863, 491, 741, 242, 949, 214,
    733, 859, 335, 708, 621, 574, 73, 654, 730, 472, 419, 436, 278, 496, 867, 210, 399, 680, 480, 51,
    878, 465, 811, 169, 869, 675, 611, 697, 867, 561, 862, 687, 507, 283, 482, 129, 807, 591, 733, 623,
    150, 238, 59, 379, 684, 877, 625, 169, 643, 105, 170, 607, 520, 932, 727, 476, 693, 425, 174, 647,
    73, 122, 335, 530, 442, 853, 695, 249, 445, 515, 909, 545, 703, 919, 874, 474, 882, 500, 594, 612,
    641, 801, 220, 162, 819, 984, 589, 513, 495, 799, 161, 604, 958, 533, 221, 400, 386, 867, 600, 782,
    382, 596, 414, 171, 516, 375, 682, 485, 911, 276, 98, 553, 163, 354, 666, 933, 424, 341, 533, 870,
    227, 730, 475, 186, 263, 647, 537, 686, 600, 224, 469, 68, 770, 919, 190, 373, 294, 822, 808, 206,
    184, 943, 795, 384, 383, 461, 404, 758, 839, 887, 715, 67, 618, 276, 204, 918, 873, 777, 604, 560,
    951, 160, 578, 722, 79, 804, 96, 409, 713, 940, 652, 934, 970, 447, 318, 353, 859, 672, 112, 785,
    645, 863, 803, 350, 139, 93, 354, 99, 820, 908, 609, 772, 154, 274, 580, 184, 79, 626, 630, 742,
    653, 282, 762, 623, 680, 81, 927, 626, 789, 125, 411, 521, 938, 300, 821, 78, 343, 175, 128, 250,
    170, 774, 972, 275, 999, 639, 495, 78, 352, 126, 857, 956, 358, 619, 580, 124, 737, 594, 701, 612,
    669, 112, 134, 694, 363, 992, 809, 743, 168, 974, 944, 375, 748, 52, 600, 747, 642, 182, 862, 81,
    344, 805, 988, 739, 511, 655, 814, 334, 249, 515, 897, 955, 664, 981, 649, 113, 974, 459, 893, 228,
    433, 837, 553, 268, 926, 240, 102, 654, 459, 51, 686, 754, 806, 760, 493, 403, 415, 394, 687, 700,
    946, 670, 656, 610, 738, 392, 760, 799, 887, 653, 978, 321, 576, 617, 626, 502, 894, 679, 243, 440,
    680, 879, 194, 572, 640, 724, 926, 56, 204, 700, 707, 151, 457, 449, 797, 195, 791, 558, 945, 679,
    297, 59, 87, 824, 713, 663, 412, 693, 342, 606, 134, 108, 571, 364, 631, 212, 174, 643, 304, 329,
    343, 97, 430, 751, 497, 314, 983, 374, 822, 928, 140, 206, 73, 263, 980, 736, 876, 478, 430, 305,
    170, 514, 364, 692, 829, 82, 855, 953, 676, 246, 369, 970, 294, 750, 807, 827, 150, 790, 288, 923,
    804, 378, 215, 828, 592, 281, 565, 555, 710, 82, 896, 831, 547, 261, 524, 462, 293, 465, 502, 56,
    661, 821, 976, 991, 658, 869, 905, 758, 745, 193, 768, 550, 608, 933, 378, 286, 215, 979, 792, 961,
    61, 688, 793, 644, 986, 403, 106, 366, 905, 644, 372, 567, 466, 434, 645, 210, 389, 550, 919, 135,
    780, 773, 635, 389, 707, 100, 626, 958, 165, 504, 920, 176, 193, 713, 857, 265, 203, 50, 668, 108,
    645, 990, 626, 197, 510, 357, 358, 850, 858, 364, 936, 638,
];

struct Table {
    /// The symbol and, in the low five bits, the length of a short code.
    fast: [u16; 1 << FAST_BITS],
    /// For each length: the code after the last one, and what to add to a code to find its symbol.
    ranges: [(u32, u32); MAX_CODE_LEN + 1],
    symbols: Vec<u16>,
}

impl Table {
    fn new(lengths: &[u8]) -> Self {
        let mut table = Self {
            fast: [0; 1 << FAST_BITS],
            ranges: [(0, 0); MAX_CODE_LEN + 1],
            symbols: Vec::with_capacity(lengths.len()),
        };
        let mut next = 0u32;
        for length in 1..=MAX_CODE_LEN {
            let offset = (table.symbols.len() as u32).wrapping_sub(next);
            for symbol in (0..lengths.len()).filter(|&i| usize::from(lengths[i]) == length) {
                table.symbols.push(symbol as u16);
                if let Some(spare) = FAST_BITS.checked_sub(length) {
                    let first = (next as usize) << spare;
                    let entries = table.fast.get_mut(first..first + (1 << spare));
                    (entries.unwrap_or_default()).fill(((symbol << 5) | length) as u16);
                }
                next += 1;
            }
            table.ranges[length] = (next, offset);
            next <<= 1;
        }
        table
    }

    /// The symbol that the next 20 bits begin with, and the length of its code, which is excessive if there is none.
    #[inline]
    fn find(&self, bits: u32) -> (usize, u32) {
        let entry = self.fast[(bits >> (MAX_CODE_LEN - FAST_BITS)) as usize % (1 << FAST_BITS)];
        if entry != 0 {
            return ((entry >> 5).into(), (entry & 31).into());
        }
        for length in FAST_BITS + 1..=MAX_CODE_LEN {
            let (code, (end, offset)) = (bits >> (MAX_CODE_LEN - length), self.ranges[length]);
            if code < end
                && let Some(&symbol) = self.symbols.get(code.wrapping_add(offset) as usize)
            {
                return (symbol.into(), length as u32);
            }
        }
        (0, MAX_CODE_LEN as u32 + 1)
    }
}

#[derive(Clone, Copy)]
enum State {
    Signature(usize),
    Marker,
    Magic { is_end: bool, matched: u32 },
    Checksum { is_end: bool },
    Origin,
    UsedRows,
    UsedBytes { rows: u16 },
    TableCount,
    SelectorCount,
    Selectors { left: u32, index: usize },
    FirstLength,
    Lengths(u32),
    LengthChange(u32),
    Symbols,
    Output,
    Done,
}

pub struct Decoder {
    state: State,
    bits: u64,
    bit_count: u32,
    block_limit: usize,
    expected_crc: u32,
    crc: u32,
    stream_crc: u32,
    recent: Vec<u8>,
    table_count: usize,
    recent_tables: [u8; MAX_TABLES],
    selectors: Vec<u8>,
    lengths: Vec<u8>,
    tables: Vec<Table>,
    symbol_count: usize,
    run_len: usize,
    run_unit: usize,
    /// A byte of the last column and, above it, where the text goes on.
    block: Vec<u32>,
    position: u32,
    left: usize,
    last: u8,
    repeats: usize,
    to_repeat: usize,
    /// The index in `RANDOM`, and how much of the distance is left.
    random: Option<(usize, u16)>,
}

impl Default for Decoder {
    fn default() -> Self {
        Self {
            state: State::Signature(0),
            bits: 0,
            bit_count: 0,
            block_limit: 0,
            expected_crc: 0,
            crc: 0,
            stream_crc: 0,
            recent: Vec::new(),
            table_count: 0,
            recent_tables: [0; MAX_TABLES],
            selectors: Vec::new(),
            lengths: Vec::new(),
            tables: Vec::new(),
            symbol_count: 0,
            run_len: 0,
            run_unit: 1,
            block: Vec::new(),
            position: 0,
            left: 0,
            last: 0,
            repeats: 0,
            to_repeat: 0,
            random: None,
        }
    }
}

fn require(condition: bool) -> Result<(), Damaged> {
    condition.then_some(()).ok_or(Damaged)
}

impl Decoder {
    #[inline]
    fn fill(&mut self, input: &mut &[u8], count: u32) {
        while self.bit_count < count
            && let Some(&byte) = input.split_off_first()
        {
            self.bits = (self.bits << 8) | u64::from(byte);
            self.bit_count += 8;
        }
    }

    fn after(&mut self, value: u32) -> Result<State, Damaged> {
        Ok(match self.state {
            State::Signature(3) => {
                require((0x31..=0x39).contains(&value))?;
                self.block_limit = (value as usize - 0x30) * 100_000;
                State::Marker
            }
            State::Signature(i) => {
                require(value == b"BZh"[i].into())?;
                State::Signature(i + 1)
            }
            State::Marker => {
                let is_end = value == END_MAGIC[0] >> 16;
                require(is_end || value == BLOCK_MAGIC[0] >> 16)?;
                State::Magic { is_end, matched: 1 }
            }
            State::Magic { is_end, matched } => {
                let half = if is_end { END_MAGIC } else { BLOCK_MAGIC }[matched as usize / 3];
                require(value == (half >> (16 - matched % 3 * 8)) & 0xff)?;
                match matched {
                    5 => State::Checksum { is_end },
                    _ => State::Magic {
                        is_end,
                        matched: matched + 1,
                    },
                }
            }
            State::Checksum { is_end: true } => {
                require(value == self.stream_crc)?;
                State::Done
            }
            State::Checksum { is_end: false } => {
                self.expected_crc = value;
                State::Origin
            }
            State::Origin => {
                self.random = (value >> 24 != 0).then_some((0, 0));
                self.position = value & 0xff_ffff;
                require(self.position as usize <= self.block_limit + 10)?;
                State::UsedRows
            }
            State::UsedRows => {
                require(value != 0)?;
                self.recent.clear();
                State::UsedBytes { rows: value as u16 }
            }
            State::UsedBytes { rows } => {
                let row = rows.leading_zeros() as u8;
                let used = (0..16).filter(|bit| value & (0x8000 >> bit) != 0);
                self.recent.extend(used.map(|bit| row * 16 + bit));
                match rows ^ (0x8000 >> row) {
                    0 => require(!self.recent.is_empty()).map(|()| State::TableCount)?,
                    rows => State::UsedBytes { rows },
                }
            }
            State::TableCount => {
                self.table_count = value as usize;
                require((2..=MAX_TABLES).contains(&self.table_count))?;
                State::SelectorCount
            }
            State::SelectorCount => {
                require(value != 0)?;
                self.recent_tables = [0, 1, 2, 3, 4, 5];
                self.selectors.clear();
                self.tables.clear();
                State::Selectors {
                    left: value,
                    index: 0,
                }
            }
            State::Selectors { left, index } if value == 1 => {
                require(index + 1 < self.table_count)?;
                State::Selectors {
                    left,
                    index: index + 1,
                }
            }
            State::Selectors { left, index } => {
                (self.selectors).push(move_to_front(&mut self.recent_tables, index));
                self.selectors.truncate(MAX_SELECTORS);
                match left - 1 {
                    0 => State::FirstLength,
                    left => State::Selectors { left, index: 0 },
                }
            }
            State::Lengths(length) if value == 1 => State::LengthChange(length),
            State::Lengths(length) => {
                self.lengths.push(length as u8);
                if self.lengths.len() < self.recent.len() + 2 {
                    return Ok(self.state);
                }
                self.tables.push(Table::new(&self.lengths));
                self.lengths.clear();
                if self.tables.len() < self.table_count {
                    return Ok(State::FirstLength);
                }
                self.block.clear();
                self.symbol_count = 0;
                State::Symbols
            }
            state => {
                let length = match state {
                    State::LengthChange(length) => length + 1 - 2 * value,
                    _ => value,
                };
                require((1..=MAX_CODE_LEN as u32).contains(&length))?;
                State::Lengths(length)
            }
        })
    }

    fn read_symbols(&mut self, input: &mut &[u8]) -> Result<bool, Damaged> {
        loop {
            let selector = self.selectors.get(self.symbol_count / GROUP_LEN);
            let selector = usize::from(*selector.ok_or(Damaged)?);
            for _ in self.symbol_count % GROUP_LEN..GROUP_LEN {
                if self.bit_count <= MAX_CODE_LEN as u32 {
                    self.fill(input, 36);
                }
                let bits = (self.bits << MAX_CODE_LEN >> self.bit_count) as u32;
                let (symbol, length) = self.tables[selector].find(bits % (1 << MAX_CODE_LEN));
                if length > self.bit_count {
                    return Ok(false);
                }
                require(length <= MAX_CODE_LEN as u32)?;
                self.bit_count -= length;
                self.symbol_count += 1;
                if symbol < 2 {
                    require(self.run_unit < 1 << 21)?;
                    self.run_len += self.run_unit << symbol;
                    self.run_unit *= 2;
                    continue;
                }
                let is_last = symbol > self.recent.len();
                let len = self.block.len() + self.run_len;
                require(len + usize::from(!is_last) <= self.block_limit)?;
                self.block.resize(len, self.recent[0].into());
                (self.run_len, self.run_unit) = (0, 1);
                if is_last {
                    return Ok(true);
                }
                (self.block).push(move_to_front(&mut self.recent, symbol - 1).into());
            }
        }
    }

    fn link(&mut self) -> Result<(), Damaged> {
        let mut starts = [0; 256];
        for &entry in &self.block {
            starts[usize::from(entry as u8)] += 1;
        }
        let mut sum = 0;
        for start in &mut starts {
            sum += core::mem::replace(start, sum);
        }
        for i in 0..self.block.len() {
            let start = &mut starts[usize::from(self.block[i] as u8)];
            self.block[*start] |= (i as u32) << 8;
            *start += 1;
        }
        self.position = self.block.get(self.position as usize).ok_or(Damaged)? >> 8;
        (self.left, self.repeats, self.crc) = (self.block.len(), 0, !0);
        Ok(())
    }

    fn write(&mut self, output: &mut &mut [u8]) -> bool {
        let mut written = 0;
        while self.left + self.to_repeat > 0 && (written < output.len() || self.repeats == 4) {
            if self.to_repeat > 0 {
                let count = self.to_repeat.min(output.len() - written);
                output[written..written + count].fill(self.last);
                self.crc = (0..count).fold(self.crc, |crc, _| update_crc(crc, self.last));
                self.to_repeat -= count;
                written += count;
                continue;
            }
            let entry = self.block[self.position as usize];
            let mut byte = entry as u8;
            self.position = entry >> 8;
            self.left -= 1;
            if let Some((index, distance)) = &mut self.random {
                if *distance == 0 {
                    (*index, *distance) = ((*index + 1) % RANDOM.len(), RANDOM[*index]);
                }
                *distance -= 1;
                byte ^= u8::from(*distance == 1);
            }
            if self.repeats == 4 {
                (self.repeats, self.to_repeat) = (0, byte.into());
                continue;
            }
            self.repeats = if byte == self.last {
                self.repeats + 1
            } else {
                1
            };
            self.last = byte;
            self.crc = update_crc(self.crc, byte);
            output[written] = byte;
            written += 1;
        }
        _ = output.split_off_mut(..written);
        self.left + self.to_repeat == 0
    }

    /// Advances both slices, and tells whether the stream is complete.
    pub fn step(&mut self, input: &mut &[u8], output: &mut &mut [u8]) -> Result<bool, Damaged> {
        let all = *input;
        loop {
            let count = match self.state {
                State::Done => return Ok(true),
                State::Symbols => {
                    if !self.read_symbols(input)? {
                        return Ok(false);
                    }
                    let excess = (all.len() - input.len()).min(self.bit_count as usize / 8);
                    *input = &all[all.len() - input.len() - excess..];
                    self.bits >>= excess * 8;
                    self.bit_count -= excess as u32 * 8;
                    self.link()?;
                    self.state = State::Output;
                    continue;
                }
                State::Output => {
                    if !self.write(output) {
                        return Ok(false);
                    }
                    require(self.repeats < 4 && !self.crc == self.expected_crc)?;
                    self.stream_crc = self.stream_crc.rotate_left(1) ^ self.expected_crc;
                    self.state = State::Marker;
                    continue;
                }
                State::Signature(_) | State::Marker | State::Magic { .. } => 8,
                State::Checksum { .. } => 32,
                State::Origin => 25,
                State::UsedRows | State::UsedBytes { .. } => 16,
                State::TableCount => 3,
                State::SelectorCount => 15,
                State::FirstLength => 5,
                State::Selectors { .. } | State::Lengths(_) | State::LengthChange(_) => 1,
            };
            self.fill(input, count);
            if self.bit_count < count {
                return Ok(false);
            }
            self.bit_count -= count;
            self.state = self.after(((self.bits >> self.bit_count) % (1 << count)) as u32)?;
        }
    }
}
