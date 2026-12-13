//! Turns a test case into a stream that no encoder would write: first the codes, then commands that they can express.

use super::{MAX_LEN, Program, Random, reference};

const INSERT_BITS: [usize; 24] = [
    0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 12, 14, 24,
];
const COPY_BITS: [usize; 24] = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 24,
];
const BLOCK_BITS: [usize; 26] = [
    2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 24,
];
const MAX_META_BLOCK: usize = 1 << 24;
const MAX_DISTANCE: usize = 0x7FFF_FFFC;
/// In no word of the static dictionary, whatever the transform.
pub const UNUSED_BYTE: u8 = 0xF5;

const fn starts<const N: usize>(first: usize, extra_bits: [usize; N]) -> [usize; N] {
    let (mut starts, mut i) = ([first; N], 1);
    while i < N {
        starts[i] = starts[i - 1] + (1 << extra_bits[i - 1]);
        i += 1;
    }
    starts
}

const INSERTS: [usize; 24] = starts(0, INSERT_BITS);
const COPIES: [usize; 24] = starts(2, COPY_BITS);
const BLOCKS: [usize; 26] = starts(1, BLOCK_BITS);

fn insert_code(command: usize) -> usize {
    [0, 0, 0, 0, 8, 8, 0, 16, 8, 16, 16][command / 64] + command / 8 % 8
}

fn copy_code(command: usize) -> usize {
    [0, 8, 0, 8, 0, 8, 16, 0, 16, 8, 16][command / 64] + command % 8
}

#[derive(Default)]
struct Writer {
    bytes: Vec<u8>,
    bits: u64,
    count: usize,
    /// The field to spoil, counted from one, and how.
    fault: (usize, usize),
}

impl Writer {
    fn put(&mut self, count: usize, mut value: usize) {
        self.fault.0 = self.fault.0.wrapping_sub(usize::from(count != 0));
        if self.fault.0 == 0 && count != 0 {
            value = value.wrapping_add(self.fault.1) % (1 << count);
        }
        self.put_exactly(count, value);
    }

    fn put_exactly(&mut self, count: usize, value: usize) {
        self.bits |= (value as u64) << self.count;
        self.count += count;
        while self.count >= 8 {
            self.bytes.push(self.bits as u8);
            (self.bits, self.count) = (self.bits >> 8, self.count - 8);
        }
    }

    fn pad(&mut self) {
        self.put(self.count.wrapping_neg() % 8, 0);
    }

    fn put_count(&mut self, count: usize) {
        self.put(1, usize::from(count > 1));
        if let Some(log) = (count - 1).checked_ilog2() {
            self.put(3, log as usize);
            self.put(log as usize, count - 1 - (1 << log));
        }
    }

    fn append(&mut self, other: &Self) {
        other
            .bytes
            .iter()
            .for_each(|&byte| self.put_exactly(8, byte.into()));
        self.put_exactly(other.count, other.bits as usize);
        self.fault = other.fault;
    }
}

/// The depths of the leaves of a tree, in ascending order.
fn depths(leaves: usize, max: usize, shape: usize, random: &mut Random) -> Vec<u8> {
    let mut counts = [0; 16];
    counts[0] = 1;
    let balanced = leaves.saturating_sub(random.len(40));
    for count in 1..leaves {
        let mut open = (0..max).filter(|&it| counts[it] != 0);
        let depth = match shape % 8 {
            0 => open.next(),
            1 => open.next_back(),
            2 if random.below(4) != 0 => open.next_back(),
            3 if count < balanced => open.next(),
            3 => open.next_back(),
            4 => open.clone().nth(random.below(open.count())),
            5 if random.below(8) != 0 => open.next(),
            _ => {
                let mut leaf = random.below(count - counts[max]);
                open.find(|&it| {
                    leaf.checked_sub(counts[it])
                        .map(|rest| leaf = rest)
                        .is_none()
                })
            }
        };
        counts[depth.unwrap()] -= 1;
        counts[depth.unwrap() + 1] += 2;
    }
    (0..)
        .zip(counts)
        .flat_map(|(depth, count)| std::iter::repeat_n(depth, count))
        .collect()
}

#[derive(Default)]
struct Code {
    /// The length and the bits of each symbol.
    by_symbol: Vec<Option<(u8, u16)>>,
    /// In the order of the codes, with the share of the ones before.
    symbols: Vec<(u16, u16)>,
}

impl Code {
    fn new(symbols: &[usize], max_length: usize, style: usize, random: &mut Random) -> Self {
        let mut lengths = depths(symbols.len(), max_length, style, random);
        match style / 8 % 4 {
            0 => random.shuffle(&mut lengths),
            1 => lengths.reverse(),
            2 => {}
            _ => {
                for _ in 0..4 {
                    let part = &mut lengths[random.below(symbols.len())..];
                    part.rotate_left(random.below(part.len()));
                }
            }
        }
        let mut sorted: Vec<_> = lengths.into_iter().zip(symbols).collect();
        sorted.sort_unstable();
        let (mut code, mut share) = (Self::default(), 0u32);
        code.by_symbol
            .resize(symbols.iter().max().unwrap() + 1, None);
        for (length, &symbol) in sorted {
            code.by_symbol[symbol] = Some((length, (share as u16).reverse_bits()));
            code.symbols.push((share as u16, symbol as u16));
            share += 1 << 16 >> length;
        }
        code
    }

    fn has(&self, symbol: usize) -> bool {
        matches!(self.by_symbol.get(symbol), Some(Some(_)))
    }

    fn length(&self, symbol: usize) -> usize {
        (self.by_symbol.get(symbol).copied().flatten()).map_or(0, |it| it.0.into())
    }

    fn put(&self, symbol: usize, writer: &mut Writer) {
        let (length, bits) = self.by_symbol[symbol].unwrap();
        writer.put(length.into(), bits.into());
    }

    fn pick(&self, style: usize, random: &mut Random) -> usize {
        let at = match style % 4 {
            0 | 1 => {
                let share = random.next() as u16;
                self.symbols.partition_point(|it| it.0 <= share) - 1
            }
            2 => random.below(self.symbols.len()),
            _ => self.symbols.len() - random.len(self.symbols.len()),
        };
        self.symbols[at].1.into()
    }

    fn find(&self, random: &mut Random, fits: impl Fn(usize) -> bool) -> Option<usize> {
        let (before, after) = self.symbols.split_at(random.below(self.symbols.len()));
        after
            .iter()
            .chain(before)
            .map(|it| usize::from(it.1))
            .find(|&it| fits(it))
    }

    fn describe(&self, symbol_bits: usize, style: usize, random: &mut Random, writer: &mut Writer) {
        let count = self.symbols.len();
        if count == 1 || count <= 4 && random.below(4) != 0 {
            let mut symbols: Vec<usize> = self.symbols.iter().map(|it| it.1.into()).collect();
            random.shuffle(&mut symbols);
            symbols.sort_by_key(|&it| self.length(it));
            writer.put(2, 1);
            writer.put(2, count - 1);
            symbols.iter().for_each(|&it| writer.put(symbol_bits, it));
            writer.put(count / 4, count / 4 * (self.length(symbols[0]) % 2));
            return;
        }
        let lengths: Vec<_> = (0..self.by_symbol.len())
            .map(|it| self.length(it))
            .collect();
        let (mut tokens, mut rest, mut previous) = (Vec::new(), &lengths[..], 8);
        while let [length, ..] = *rest {
            let (repeat, bits) = if length == 0 { (17, 3) } else { (16, 2) };
            let may_repeat = (length == 0 || length == previous)
                && !matches!(tokens.last(), Some(&(it, _, _)) if it == repeat)
                && random.below(4) >= [0, 0, 2, 4][style / 32 % 4];
            let run = rest
                .iter()
                .take_while(|&&it| may_repeat && it == length)
                .count();
            if run < 3 {
                tokens.push((length, 0, 0));
                previous = if length == 0 { previous } else { length };
                rest = &rest[1..];
                continue;
            }
            let run = if style / 32 % 4 == 0 {
                run
            } else {
                2 + random.len(run - 2)
            };
            let (start, mut left) = (tokens.len(), run - 2);
            while left != 0 {
                tokens.push((repeat, bits, (left - 1) % (1 << bits)));
                left = (left - 1) >> bits;
            }
            tokens[start..].reverse();
            rest = &rest[run..];
        }
        let spare = random.next() & random.next() & (style as u64 / 128 % 2).wrapping_neg();
        let used = tokens.iter().fold(spare, |all, it| all | 1 << it.0);
        let used: Vec<_> = (0..18).filter(|it| used >> it & 1 != 0).collect();
        let code = Self::new(&used, 5, random.below(32), random);
        let described =
            [1, 2, 3, 4, 0, 5, 17, 6, 16, 7, 8, 9, 10, 11, 12, 13, 14, 15].map(
                |it| match used[..] {
                    [only] if only == it => 1 + random.below(5),
                    _ => code.length(it),
                },
            );
        let zeros = described
            .iter()
            .take(random.below(8).min(3))
            .take_while(|&&it| it == 0)
            .count();
        let skipped = [0, 0, 2, 3][zeros];
        let end = if used.len() == 1 {
            17
        } else {
            described.iter().rposition(|&it| it != 0).unwrap()
        };
        writer.put(2, skipped);
        for &length in &described[skipped..=end] {
            let (count, bits) = [(2, 0), (4, 7), (3, 3), (2, 2), (2, 1), (4, 15)][length];
            writer.put(count, bits);
        }
        for (symbol, bits, extra) in tokens {
            code.put(symbol, writer);
            writer.put(bits, extra);
        }
    }
}

/// How to make codes that resemble each other.
struct Family {
    style: usize,
    subset: usize,
    random: Random,
}

impl Family {
    fn new(program: &mut Program<'_>) -> Self {
        Self {
            style: program.byte(),
            subset: program.byte(),
            random: program.random(),
        }
    }

    fn put_codes(
        &mut self,
        count: usize,
        candidates: &[usize],
        alphabet: usize,
        writer: &mut Writer,
    ) -> Vec<Code> {
        let first = self.random.clone();
        let put = |_| {
            let mut again = first.clone();
            let is_same = self.subset >= 128 && self.random.below(4) != 0;
            let random = if is_same {
                &mut again
            } else {
                &mut self.random
            };
            let all = candidates.len();
            let wanted = match self.subset % 16 {
                0..4 => all,
                few @ 4..9 => few - 3,
                9 => 1 << random.below(10),
                10 => all - all / 16,
                11 | 12 => random.len(all),
                _ => 1 + random.below(all),
            };
            let (wanted, mut symbols) = (wanted.min(all), candidates.to_vec());
            match self.subset / 16 % 4 {
                0 => {}
                1 => symbols.rotate_left(random.below(all)),
                2 => symbols.reverse(),
                _ => random.shuffle(&mut symbols),
            }
            symbols.truncate(wanted);
            symbols.sort_unstable();
            let style = if self.subset / 64 % 2 == 0 {
                self.style
            } else {
                random.below(256)
            };
            let code = Code::new(&symbols, 15, style, random);
            let past_alphabet = (self.subset % 128 == 15 && wanted > 4).then(|| {
                let end = alphabet + random.len(8);
                Code::new(&Vec::from_iter(end - wanted..end), 15, style, random)
            });
            let symbol_bits = (alphabet - 1).bit_width() as usize;
            past_alphabet
                .as_ref()
                .unwrap_or(&code)
                .describe(symbol_bits, style, random, writer);
            code
        };
        (0..count).map(put).collect()
    }
}

fn read_count(program: &mut Program<'_>) -> usize {
    match program.byte() {
        ..96 => 1,
        few @ ..224 => 2 + few % 4,
        some @ ..248 => some - 218,
        _ => 256 - program.byte(),
    }
}

struct Blocks {
    types: usize,
    /// For types and lengths.
    codes: Vec<Code>,
    last: [usize; 2],
    remaining: usize,
    /// The type that comes next.
    symbol: usize,
    style: usize,
    random: Random,
}

impl Blocks {
    fn new(program: &mut Program<'_>, writer: &mut Writer) -> Self {
        let (types, codes, random) = (read_count(program), Vec::new(), Random(0));
        let mut blocks = Self {
            types,
            codes,
            last: [1, 0],
            remaining: usize::MAX,
            symbol: 0,
            style: 0,
            random,
        };
        writer.put_count(types);
        if types > 1 {
            blocks.style = program.byte();
            let (mut family, shortest) = (Family::new(program), blocks.style / 4 % 26);
            let longest = (shortest + program.byte() % 26).min(25);
            for (candidates, alphabet) in [(0..=types + 1, types + 2), (shortest..=longest, 26)] {
                blocks.codes.extend(family.put_codes(
                    1,
                    &Vec::from_iter(candidates),
                    alphabet,
                    writer,
                ));
            }
            blocks.random = family.random;
            blocks.put_length(writer);
        }
        blocks
    }

    fn put_length(&mut self, writer: &mut Writer) {
        let symbol = self.codes[1].pick(self.style, &mut self.random);
        let extra = self.random.below(1 << BLOCK_BITS[symbol]);
        self.codes[1].put(symbol, writer);
        writer.put(BLOCK_BITS[symbol], extra);
        self.remaining = BLOCKS[symbol] + extra;
        self.symbol = self.codes[0].pick(self.style, &mut self.random);
    }

    fn type_of_next(&self) -> usize {
        match self.symbol {
            _ if self.remaining != 0 => self.last[1],
            0 => self.last[0],
            1 => (self.last[1] + 1) % self.types,
            symbol => symbol - 2,
        }
    }

    fn advance(&mut self, writer: &mut Writer) -> usize {
        if self.remaining == 0 {
            self.last = [self.last[1], self.type_of_next()];
            self.codes[0].put(self.symbol, writer);
            self.put_length(writer);
        }
        self.remaining -= 1;
        self.last[1]
    }
}

/// Returns the number of trees, too.
fn put_context_map(
    types: usize,
    contexts: usize,
    program: &mut Program<'_>,
    writer: &mut Writer,
) -> (usize, Vec<u8>) {
    let (trees, mut map) = (read_count(program), vec![0; types * contexts]);
    writer.put_count(trees);
    if trees == 1 {
        return (trees, map);
    }
    let (
        style,
        Family {
            style: shape,
            subset: spare,
            mut random,
        },
    ) = (program.byte(), Family::new(program));
    for part in map.chunks_mut(contexts) {
        let (mut tree, changes) = (
            random.below(trees),
            [16, 4, 1, 0, random.below(3) * 4][style / 2 % 5],
        );
        for slot in part {
            tree = if random.below(16) < changes {
                random.below(trees)
            } else {
                tree
            };
            *slot = tree as u8;
        }
    }
    let (mut written, mut list) = (map.clone(), Vec::from_iter(0..=255));
    for value in written.iter_mut().filter(|_| style % 2 == 0) {
        let at = list.iter().position(|it| it == value).unwrap();
        list[..=at].rotate_right(1);
        *value = at as u8;
    }
    let (max_run, mut tokens, mut rest) = (style / 10 % 17, Vec::new(), &written[..]);
    while let [value, ..] = *rest {
        let zeros = rest
            .iter()
            .take((2 << max_run) - 1)
            .take_while(|&&it| it == 0)
            .count();
        let run = if zeros > 1 && random.below(4) == 0 {
            random.len(zeros)
        } else {
            zeros.max(1)
        };
        let log = run.ilog2() as usize;
        tokens.push((
            if value == 0 {
                log
            } else {
                max_run + usize::from(value)
            },
            log,
            run - (1 << log),
        ));
        rest = &rest[run..];
    }
    let mut used: Vec<_> = (0..trees + max_run)
        .filter(|_| random.below(256) < spare)
        .collect();
    used.extend(tokens.iter().map(|it| it.0));
    used.sort_unstable();
    used.dedup();
    let code = Code::new(&used, 15, shape, &mut random);
    writer.put(1, usize::from(max_run != 0));
    writer.put(4 * max_run.min(1), max_run.saturating_sub(1));
    code.describe(
        (trees + max_run - 1).bit_width() as usize,
        shape,
        &mut random,
        writer,
    );
    for (symbol, bits, extra) in tokens {
        code.put(symbol, writer);
        writer.put(bits, extra);
    }
    writer.put(1, 1 - style % 2);
    (trees, map)
}

#[derive(Clone, Copy)]
struct DistanceParams {
    postfix_bits: usize,
    direct: usize,
}

impl DistanceParams {
    fn extra_bits(self, symbol: usize) -> usize {
        (symbol.checked_sub(16 + self.direct)).map_or(0, |it| 1 + (it >> (self.postfix_bits + 1)))
    }

    fn decode(self, symbol: usize, extra: usize, recent: [usize; 4]) -> usize {
        match (symbol, symbol.checked_sub(16 + self.direct)) {
            (..4, _) => recent[symbol],
            (..16, _) => {
                recent[symbol / 10].saturating_add_signed([-1, 1, -2, 2, -3, 3][(symbol - 4) % 6])
            }
            (_, None) => symbol - 15,
            (_, Some(code)) => {
                let offset = ((2 + (code >> self.postfix_bits) % 2) << self.extra_bits(symbol)) - 4;
                ((offset + extra) << self.postfix_bits)
                    + code % (1 << self.postfix_bits)
                    + self.direct
                    + 1
            }
        }
    }

    fn encode(self, distance: usize) -> [usize; 2] {
        let Some(beyond) = distance.checked_sub(self.direct + 1) else {
            return [15 + distance, 0];
        };
        let high = 4 + (beyond >> self.postfix_bits);
        let bits = high.ilog2() as usize - 1;
        let group = 2 * (bits - 1) + (high >> bits) % 2;
        [
            16 + self.direct + (group << self.postfix_bits) + beyond % (1 << self.postfix_bits),
            high % (1 << bits),
        ]
    }
}

struct MetaBlock {
    blocks: [Blocks; 3],
    maps: [Vec<u8>; 2],
    codes: [Vec<Code>; 3],
    modes: Vec<usize>,
    params: DistanceParams,
    end: usize,
}

struct Command {
    symbol: usize,
    insert: usize,
    copy: usize,
    distance: [usize; 2],
}

struct Stream<'a> {
    window: usize,
    is_large: bool,
    is_sealed: bool,
    /// Where the last word was of which nothing is left. At the end of a meta-block, its distance is not read as such.
    empty_word: usize,
    dictionary: &'a [u8],
    out: Vec<u8>,
    recent: [usize; 4],
    literals_left: usize,
}

enum Source {
    Window,
    Dictionary(usize),
    Word(usize),
}

impl Stream<'_> {
    fn source(&self, position: usize, distance: usize, length: usize) -> Option<Source> {
        let Some(beyond @ 1..) = distance.checked_sub(position.min(self.window - 16)) else {
            return (distance != 0).then_some(Source::Window);
        };
        let Some(address) = (beyond - 1).checked_sub(self.dictionary.len()) else {
            return (length <= beyond)
                .then_some(Source::Dictionary(self.dictionary.len() - beyond));
        };
        let bits = reference::index_bits(length);
        (bits != 0 && address >> bits < reference::TRANSFORMS).then_some(Source::Word(address))
    }

    /// How far it is from `position` to near where a buffer may end.
    fn until_border(&self, position: usize, random: &mut Random) -> usize {
        let step = [
            self.window,
            self.window + 512,
            1 << 16,
            1 << (10 + random.below(10)),
        ][random.below(4)];
        ((position + 1).next_multiple_of(step) - position + random.len(80)).abs_diff(random.len(80))
    }

    fn propose(&self, of: &MetaBlock, [style, aim]: [usize; 2], random: &mut Random) -> Command {
        let code = &of.codes[1][of.blocks[1].type_of_next()];
        let (is_aimed, border) = (
            random.below(8) < style / 64 * 2,
            self.until_border(self.out.len(), random),
        );
        let aims_insert = random.below(4) == 0;
        let covers = |start, bits, it: usize| it.wrapping_sub(start) >> bits == 0;
        let aimed = is_aimed.then(|| {
            code.find(random, |it| match (insert_code(it), copy_code(it)) {
                (insert, _) if aims_insert => covers(INSERTS[insert], INSERT_BITS[insert], border),
                (insert, copy) => covers(INSERTS[insert] + COPIES[copy], COPY_BITS[copy], border),
            })
        });
        let symbol = aimed
            .flatten()
            .unwrap_or_else(|| code.pick(style / 4, random));
        let mut extra = |bits: usize| match style / 16 % 4 {
            0 => random.len(1 << bits) - 1,
            1 if bits < 24 => (1 << bits) - random.len(1 << bits),
            _ => random.below(1 << bits.min(12)),
        };
        let mut insert = INSERTS[insert_code(symbol)] + extra(INSERT_BITS[insert_code(symbol)]);
        let mut copy = COPIES[copy_code(symbol)] + extra(COPY_BITS[copy_code(symbol)]);
        match aimed.flatten() {
            None => {}
            Some(_) if aims_insert => insert = border,
            Some(_) => {
                (insert, copy) = (
                    INSERTS[insert_code(symbol)],
                    border - INSERTS[insert_code(symbol)],
                )
            }
        }
        if symbol < 128 {
            return Command {
                symbol,
                insert,
                copy,
                distance: [0, 0],
            };
        }
        let code = &of.codes[2]
            [usize::from(of.maps[1][4 * of.blocks[2].type_of_next() + copy.min(5) - 2])];
        let position = self.out.len() + insert;
        let max = position.min(self.window - 16);
        let first_word = max + self.dictionary.len() + 1;
        let kind = random.below(8);
        let wanted = match kind {
            _ if aim >> kind & 1 == 0 => 0,
            0 => random.len(80),
            1 => random.len(max + 1),
            2 => random.below(max + 1),
            3 => (max + 3).saturating_sub(random.len(70)),
            4 => max + copy + random.len(self.dictionary.len() + 2) - 2,
            5 => {
                first_word
                    + random.below((reference::TRANSFORMS + 2) << reference::index_bits(copy))
            }
            6 => (first_word + 2).saturating_sub(random.len(70)),
            _ => {
                [copy, position % (self.window + 512), position % self.window][random.below(3)]
                    + random.len(70)
                    - 1
            }
        };
        let mut distance = of.params.encode(wanted);
        if wanted == 0 || !code.has(distance[0]) {
            let symbol = code.pick(style / 4, random);
            distance = [symbol, random.below(1 << of.params.extra_bits(symbol))];
        }
        Command {
            symbol,
            insert,
            copy,
            distance,
        }
    }

    /// Returns false if the meta-block cannot go on.
    fn put_command(
        &mut self,
        of: &mut MetaBlock,
        style: [usize; 2],
        random: &mut Random,
        w: &mut Writer,
    ) -> bool {
        let (mut best, mut source) = (None, None);
        let (is_last, breaks) = (style[1] >= 256, style[1] >= 512);
        for _ in 0..12 {
            let command = self.propose(of, style, random);
            let position = self.out.len() + command.insert;
            if command.insert <= self.literals_left && position + command.copy.max(40) <= of.end {
                let distance =
                    of.params
                        .decode(command.distance[0], command.distance[1], self.recent);
                source = self.source(position, distance, command.copy);
                best = Some((command, distance));
            }
            if best.is_some() && source.is_some() != breaks {
                break;
            }
        }
        let Some((
            Command {
                symbol,
                insert,
                copy,
                distance: [distance_symbol, extra],
            },
            distance,
        )) = best
        else {
            return false;
        };
        if insert == 0 && (source.is_none() || is_last) && !breaks {
            return false;
        }
        of.codes[1][of.blocks[1].advance(w)].put(symbol, w);
        w.put(
            INSERT_BITS[insert_code(symbol)],
            insert - INSERTS[insert_code(symbol)],
        );
        w.put(
            COPY_BITS[copy_code(symbol)],
            copy - COPIES[copy_code(symbol)],
        );
        self.literals_left -= insert;
        for _ in 0..insert {
            let block_type = of.blocks[0].advance(w);
            let [last, second_last] =
                [1, 2].map(|n| *self.out.get(self.out.len().wrapping_sub(n)).unwrap_or(&0));
            let context = reference::context(of.modes[block_type], last, second_last);
            let code = &of.codes[0][usize::from(of.maps[0][64 * block_type + context])];
            let literal = code.pick(style[0], random);
            code.put(literal, w);
            self.out.push(literal as u8);
        }
        if (source.is_none() || is_last) && !breaks {
            return false;
        }
        if symbol >= 128 {
            let tree = of.maps[1][4 * of.blocks[2].advance(w) + copy.min(5) - 2];
            of.codes[2][usize::from(tree)].put(distance_symbol, w);
            w.put(of.params.extra_bits(distance_symbol), extra);
        }
        match source {
            None => self.out.resize(self.out.len() + copy, 0),
            Some(Source::Word(address)) => {
                let before = self.out.len();
                reference::append_word(copy, address, &mut self.out);
                if self.out.len() == before {
                    self.empty_word = before;
                }
            }
            Some(Source::Dictionary(offset)) => self
                .out
                .extend_from_slice(&self.dictionary[offset..][..copy]),
            Some(Source::Window) => {
                let (start, end) = (self.out.len() - distance, self.out.len() + copy);
                while self.out.len() < end {
                    self.out.extend_from_within(
                        start..self.out.len().min(start + end - self.out.len()),
                    );
                }
            }
        }
        if distance_symbol != 0 && !matches!(source, Some(Source::Word(_))) {
            self.recent = [distance, self.recent[0], self.recent[1], self.recent[2]];
        }
        true
    }

    fn put_codes(&self, program: &mut Program<'_>, w: &mut Writer) -> MetaBlock {
        let blocks = [(); 3].map(|()| Blocks::new(program, w));
        let params = program.byte().saturating_sub(128) / 2;
        w.put(6, params);
        let params = DistanceParams {
            postfix_bits: params % 4,
            direct: params / 4 << params % 4,
        };
        let (mode, mut random) = (program.byte(), Random(0));
        let other_mode =
            |_| (mode + 2 + random.below(4) * usize::from(random.below(64) < mode / 4 % 48)) % 4;
        let modes: Vec<_> = (0..blocks[0].types).map(other_mode).collect();
        modes.iter().for_each(|&it| w.put(2, it));
        let (literal_trees, literal_map) = put_context_map(blocks[0].types, 64, program, w);
        let (distance_trees, distance_map) = put_context_map(blocks[2].types, 4, program, w);

        let literals = (0..256).filter(|&it| !self.is_sealed || it != UNUSED_BYTE.into());
        let [inserts, copies] = [(); 2].map(|()| match program.byte() {
            max @ ..192 => 0..=23 - max % 24,
            min => min % 24..=23,
        });
        let commands = (0..704)
            .filter(|&it| inserts.contains(&insert_code(it)) && copies.contains(&copy_code(it)));
        let alphabet =
            16 + params.direct + ((if self.is_large { 124 } else { 48 }) << params.postfix_bits);
        let max = MAX_DISTANCE >> (program.byte() % 32).saturating_sub(4);
        let highest = |it| params.decode(it, (1 << params.extra_bits(it)) - 1, [0; 4]);
        let distances = (0..alphabet)
            .take_while(|&it| highest(it | (1 << params.postfix_bits) - 1) <= max.max(140));
        let codes = [
            (literal_trees, Vec::from_iter(literals), 256),
            (blocks[1].types, Vec::from_iter(commands), 704),
            (distance_trees, Vec::from_iter(distances), alphabet),
        ]
        .map(|(count, candidates, alphabet)| {
            Family::new(program).put_codes(count, &candidates, alphabet, w)
        });
        let end = MAX_LEN.min(self.out.len() + MAX_META_BLOCK);
        MetaBlock {
            blocks,
            maps: [literal_map, distance_map],
            codes,
            modes,
            params,
            end,
        }
    }

    /// Returns the length of the meta-block, which may be wrong.
    fn put_commands(
        &mut self,
        of: &mut MetaBlock,
        program: &mut Program<'_>,
        w: &mut Writer,
    ) -> usize {
        let (start, ending) = (self.out.len(), program.byte());
        let mut goes_on = true;
        for _ in 0..=program.byte() % 8 {
            let (count, style, mut random) = (
                program.len() % 8192,
                [program.byte(), program.byte()],
                program.random(),
            );
            goes_on = goes_on && (0..=count).all(|_| self.put_command(of, style, &mut random, w));
        }
        if goes_on && ending % 2 == 1 && !(208..224).contains(&ending) {
            self.put_command(of, [ending, 256], &mut program.random(), w);
        }
        match ending {
            ..208 => self.out.len() - start,
            ..224 => {
                let (style, aim, mut random) = (program.byte(), program.byte(), program.random());
                self.put_command(of, [style, 512 + aim], &mut random, w);
                _ = (0..ending % 16 * 8)
                    .all(|_| self.put_command(of, [style, aim], &mut random, w));
                self.out.len() - start
            }
            ..240 => self.out.len() - start + program.len(),
            _ => (self.out.len() - start).saturating_sub(program.len()),
        }
    }
}

fn put_length(length: usize, writer: &mut Writer) {
    let less = length.clamp(1, MAX_META_BLOCK) - 1;
    let nibbles = (less.bit_width() as usize).div_ceil(4).max(4);
    writer.put(2, nibbles - 4);
    writer.put(4 * nibbles, less);
}

pub struct MadeUp {
    pub bytes: Vec<u8>,
    /// Where the commands of the last meta-block have begun.
    pub last_commands: usize,
}

/// If it `is_sealed`, nothing after `last_commands` gets [`UNUSED_BYTE`] into the output.
pub fn make_up(program: &[u8], dictionary: &[u8], is_sealed: bool) -> MadeUp {
    let program = &mut Program(program);
    let (window, damage) = (program.byte(), if is_sealed { 0 } else { program.byte() });
    let mut w = Writer {
        fault: (usize::MAX, 0),
        ..Writer::default()
    };
    let (is_large, window_bits) = match window {
        ..128 => (false, 10 + window % 7),
        ..224 => (false, 10 + window % 15),
        _ => (true, 10 + window % 21),
    };
    let at = if damage >= 160 { program.len() } else { 0 };
    if damage >= 208 {
        w.fault = (at, [1, usize::MAX, damage][damage % 3]);
    }
    match window_bits {
        _ if is_large => w.put(14, 0x11 | window_bits << 8),
        16 => w.put(1, 0),
        17 => w.put(7, 1),
        18.. => w.put(4, 1 | (window_bits - 17) << 1),
        _ => w.put(7, 1 | (window_bits - 8) << 4),
    }
    let (window, out, recent, literals_left) =
        (1 << window_bits, Vec::new(), [4, 11, 15, 16], *MAX_LEN / 16);
    let mut stream = Stream {
        window,
        is_large,
        is_sealed,
        empty_word: 0,
        dictionary,
        out,
        recent,
        literals_left,
    };
    let last_commands = loop {
        let kind = program.byte();
        if kind >= 192 {
            let (length, mut random) =
                (program.len().min(stream.literals_left), Random(kind as u64));
            let is_data = kind >= 216 && length != 0;
            w.put(1, 0);
            if is_data {
                put_length(length, &mut w);
                w.put(1, 1);
            } else {
                let bytes = (length.min(1))
                    .max((length.saturating_sub(1).bit_width() as usize).div_ceil(8));
                w.put(2, 3);
                w.put(1, 0);
                w.put(2, bytes);
                w.put(8 * bytes, length.saturating_sub(1));
            }
            w.pad();
            w.bytes
                .extend((0..length).map(|_| random.below(UNUSED_BYTE.into()) as u8));
            stream
                .out
                .extend(&w.bytes[w.bytes.len() - if is_data { length } else { 0 }..]);
            stream.literals_left -= length;
            continue;
        }
        let mut body = Writer {
            fault: (w.fault.0.wrapping_sub(4), w.fault.1),
            ..Writer::default()
        };
        let mut meta_block = stream.put_codes(program, &mut body);
        let codes_len = body.bytes.len();
        let before = stream.out.len();
        let length = stream.put_commands(&mut meta_block, program, &mut body);
        if kind % 64 == 63 || length == 0 {
            w.put(2, 3);
            break usize::MAX;
        }
        let end = stream.out.len();
        let is_odd = length != end - before || stream.empty_word == end;
        let is_last = kind < 32 || program.0.is_empty() || is_sealed && is_odd;
        w.put(1 + usize::from(is_last), usize::from(is_last));
        put_length(length, &mut w);
        w.put(usize::from(!is_last), 0);
        let commands = w.bytes.len() + codes_len + 2;
        w.append(&body);
        if is_last {
            break commands;
        }
    };
    w.pad();
    let (mut bytes, mut random) = (w.bytes, Random(at as u64));
    let from_end = bytes.len() - 1 - at % bytes.len();
    match damage {
        160..176 => bytes.truncate(from_end),
        176..192 => bytes[from_end] ^= 1 << (damage % 8),
        192..208 => bytes.extend((0..at % 256).map(|_| random.next() as u8 * (damage as u8 % 2))),
        _ => {}
    }
    MadeUp {
        bytes,
        last_commands,
    }
}
