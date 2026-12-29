//! A small program that writes a raw stream with any codes, which need not be right.

use super::{Random, near};
use crate::Choices;

const END: usize = 256;
const MAX_INPUT: usize = 200_000;
const MAX_OUTPUT: usize = 3 << 20;
const DISTANCES: &[usize] = &[1, 2, 8, 16, 32, 64, 256, 258, 320, 512, 4096, 16384, 32768];

/// The least and how many extra bits there are.
fn length_range(index: usize) -> (usize, u32) {
    match index {
        ..8 => (3 + index, 0),
        28.. => (258, 0),
        _ => (
            3 + ((4 + index % 4) << (index / 4 - 1)),
            index as u32 / 4 - 1,
        ),
    }
}

fn distance_range(symbol: usize) -> (usize, u32) {
    match symbol {
        ..4 => (1 + symbol, 0),
        30.. => (usize::MAX, 0),
        _ => (
            1 + ((2 + symbol % 2) << (symbol / 2 - 1)),
            symbol as u32 / 2 - 1,
        ),
    }
}

struct Code {
    lens: Vec<u8>,
    words: Vec<u16>,
    /// In the order of the codewords, with where each ends in 32768ths.
    sorted: Vec<(u32, usize)>,
}

impl Code {
    fn new(lens: &[u8]) -> Self {
        let mut sorted: Vec<_> = (0..lens.len())
            .filter(|&it| lens[it] != 0)
            .map(|it| (0, it))
            .collect();
        sorted.sort_by_key(|it| lens[it.1]);
        let (mut words, mut start) = (vec![0; lens.len()], 0u32);
        for (end, symbol) in &mut sorted {
            words[*symbol] = ((start << 1) as u16).reverse_bits();
            start += 1 << 15 >> lens[*symbol];
            *end = start;
        }
        let lens = lens.to_vec();
        Self {
            lens,
            words,
            sorted,
        }
    }

    /// `bias` 0 goes by the lengths, 1 takes all alike, 2 prefers the longest.
    fn pick(&self, bias: usize, random: &mut Random) -> Option<usize> {
        let count = self.sorted.len();
        let at = match bias {
            0 => {
                let word = random.below(self.sorted.last()?.0 as usize) as u32;
                self.sorted.partition_point(|it| it.0 <= word)
            }
            1 => random.below(count),
            _ => count.checked_sub(1 + random.below(count.min(8)))?,
        };
        self.sorted.get(at).map(|it| it.1)
    }
}

/// A complete code for `symbols`, of which the first get the shortest codewords.
pub fn grow_tree(symbols: &[usize], lens: &mut [u8], max: usize, choices: &mut Choices<'_>) {
    let (shapes, change) = ([choices.below(5), choices.below(5)], choices.len(8));
    let needed = symbols.len().next_power_of_two().ilog2() as usize;
    let max = (max - choices.pick(&[0, 0, 0, 1, 2, 3, 4, 6])).max(needed);
    let (mut random, mut leaves) = (Random::from(choices), [0; 16]);
    leaves[usize::from(symbols.len() == 1)] = 1;
    for count in 1..symbols.len() {
        let mut depths = (0..max).filter(|&it| leaves[it] != 0);
        let depth = match shapes[usize::from(count >= change)] {
            0 => depths.next(),
            1 => depths.next_back(),
            2 => depths.nth(random.below(depths.clone().count())),
            3 if random.below(4) == 0 => depths.next_back(),
            _ => {
                let mut leaf = random.below(leaves[..max].iter().sum()) as isize;
                depths.find(|&it| {
                    leaf -= leaves[it] as isize;
                    leaf < 0
                })
            }
        };
        leaves[depth.unwrap()] -= 1;
        leaves[depth.unwrap() + 1] += 2;
    }
    let depths = (0..16).flat_map(|depth| std::iter::repeat_n(depth, leaves[usize::from(depth)]));
    symbols
        .iter()
        .zip(depths)
        .for_each(|(&symbol, depth)| lens[symbol] = depth);
}

fn some_of(all: std::ops::Range<usize>, choices: &mut Choices<'_>) -> Vec<usize> {
    let (len, mut random) = (all.len(), Random::from(choices));
    let mut all: Vec<_> = all.collect();
    match choices.below(4) {
        0 => {}
        1 => all.reverse(),
        2 => all.rotate_left(random.below(len)),
        _ => random.shuffle(&mut all),
    }
    all.truncate(len - choices.below(len + 1));
    all
}

#[derive(Default)]
struct Writer {
    bytes: Vec<u8>,
    bits: u64,
    count: u32,
    /// How many bytes there are to copy from.
    position: usize,
}

impl Writer {
    fn put(&mut self, value: usize, count: u32) {
        self.bits |= (value as u64 & ((1 << count) - 1)) << self.count;
        self.count += count;
        while self.count >= 8 {
            self.bytes.push(self.bits as u8);
            (self.bits, self.count) = (self.bits >> 8, self.count - 8);
        }
    }

    fn put_symbol(&mut self, code: &Code, symbol: usize) {
        self.put(code.words[symbol].into(), code.lens[symbol].into());
    }

    fn is_full(&self) -> bool {
        self.bytes.len() > MAX_INPUT || self.position > MAX_OUTPUT
    }

    fn stored(&mut self, choices: &mut Choices<'_>) {
        let len = near(choices, &[0, 0, 8, 384, 2048, 32768, 33152, 65535], 15).min(65535);
        let (mut random, different) = (Random::from(choices), choices.len(8));
        self.put(random.below(256), self.count.wrapping_neg() % 8);
        self.put(len | !len << 16, 32);
        self.bytes
            .extend((0..len).map(|_| random.below(different) as u8));
        self.position += len;
    }

    /// `lens` has those of the distances from `litlens` on.
    fn header(&mut self, lens: &[u8], litlens: usize, choices: &mut Choices<'_>) {
        let (mut random, eagerness) = (Random::from(choices), choices.pick(&[8, 8, 6, 3, 0]));
        let (mut runs, mut at) = (Vec::new(), 0);
        while let Some(&len) = lens.get(at) {
            let run = lens[at..].iter().take_while(|&&it| it == len).count();
            let repeats = at != 0 && lens[at - 1] == len;
            let (symbol, least, extra_bits) = match (len, run) {
                _ if random.below(8) >= eagerness => (len.into(), 1, 0),
                (0, 11..) if random.below(8) < eagerness => (18, 11, 7),
                (0, 3..) if !repeats || random.below(8) < eagerness => (17, 3, 3),
                (_, 3..) if repeats => (16, 3, 2),
                _ => (len.into(), 1, 0),
            };
            let extra = (run - least).min((1 << extra_bits) - 1);
            let extra = if eagerness == 8 {
                extra
            } else {
                random.below(extra + 1)
            };
            runs.push((symbol, extra, extra_bits));
            at += least + extra;
        }
        let damage = choices.byte();
        match damage {
            248..252 if matches!(runs[0], (17, ..4, _)) => runs[0] = (16, runs[0].1, 2),
            248..252 if matches!(runs[0], (18, 3.., _)) => {
                _ = runs.splice(..1, [(16, 0, 2), (18, runs[0].1 - 3, 7)])
            }
            253 => runs.insert(0, (16, 0, 2)),
            252 | 254 => runs.last_mut().unwrap().1 += 1,
            255 => *runs.last_mut().unwrap() = (18, random.below(128), 7),
            _ => {}
        }
        let mut uses = [0; 19];
        runs.iter().for_each(|it| uses[it.0] += 1);
        let unused = choices.below(1 << 19) & choices.pick(&[0, 0, !0]);
        let mut symbols: Vec<_> = (0..19)
            .filter(|&it| uses[it] != 0 || unused >> it & 1 != 0)
            .collect();
        symbols.sort_by_key(|&it| -uses[it]);
        let mut precode = [0; 19];
        grow_tree(&symbols, &mut precode, 7, choices);
        if let (240..248, Some(&rarest)) = (damage, symbols.last()) {
            precode[rarest] = damage % 8;
        }
        let order = [
            16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
        ];
        let sent = order.iter().rposition(|&it| precode[it] != 0).unwrap() + 1;
        let sent = choices.pick(&[4, 4, 4, 19]).max(sent);
        self.put(litlens - 257, 5);
        self.put(lens.len() - litlens - 1, 5);
        self.put(sent - 4, 4);
        order[..sent]
            .iter()
            .for_each(|&it| self.put(precode[it].into(), 3));
        let precode = Code::new(&precode);
        for (symbol, extra, extra_bits) in runs {
            self.put_symbol(&precode, symbol);
            self.put(extra, extra_bits);
        }
    }

    fn dynamic(&mut self, choices: &mut Choices<'_>) -> [Code; 2] {
        let reserved = usize::from(choices.byte().saturating_sub(247));
        let counts = [286 + reserved % 3, 30 + reserved / 3];
        let (literals, lengths) = (
            some_of(0..END, choices),
            some_of(END + 1..counts[0], choices),
        );
        let (order, mut random) = (choices.below(6), Random::from(choices));
        let mut symbols = match order {
            0 => [lengths, literals].concat(),
            1 | 2 => [literals, lengths].concat(),
            _ => {
                let (gap, mut all) = (choices.len(4), literals);
                for (rank, length) in lengths.into_iter().enumerate() {
                    all.insert(all.len().min(rank * gap + random.below(gap)), length);
                }
                all
            }
        };
        let earlier = choices.pick(&[0, 0, 0, random.below(symbols.len() + 1)]);
        if random.below(64) != 0 {
            symbols.insert(symbols.len() - earlier, END);
        }
        let mut lens = counts.map(|it| vec![0; it]);
        grow_tree(&symbols, &mut lens[0], 15, choices);
        grow_tree(&some_of(0..counts[1], choices), &mut lens[1], 15, choices);
        if let damage @ 240.. = choices.byte() {
            let lens = &mut lens[usize::from(damage % 2)];
            let last = (0..lens.len())
                .max_by_key(|&it| lens[it])
                .filter(|_| damage < 248);
            let at = last.unwrap_or_else(|| random.below(lens.len()));
            lens[at] = [lens[at] + 1, lens[at] + 15, random.next() as u8, 0]
                [usize::from(damage / 2 % 4)]
                % 16;
        }
        for (lens, least) in lens.iter_mut().zip([257, 1]) {
            let used = lens.iter().rposition(|&it| it != 0).map_or(0, |it| it + 1);
            lens.truncate(used.max(least) + choices.pick(&[0, 0, 0, 1, 32]));
        }
        self.header(&lens.concat(), lens[0].len(), choices);
        lens.map(|it| Code::new(&it))
    }

    fn put_match(
        &mut self,
        [litlens, distances]: &[Code; 2],
        [length, more, distance, further]: [usize; 4],
    ) {
        let (least, extra_bits) = length_range(length - 257);
        self.put_symbol(litlens, length);
        self.put(more, extra_bits);
        self.put_symbol(distances, distance);
        self.put(further, distance_range(distance).1);
        self.position += least + more % (1 << extra_bits);
    }

    fn symbols(&mut self, codes: &[Code; 2], window: usize, choices: &mut Choices<'_>) {
        let (kind, count) = (choices.below(32), choices.len(14));
        let (mut random, [litlens, distances]) = (Random::from(choices), codes);
        let biases = [choices.pick(&[0, 0, 1, 2]), choices.pick(&[0, 0, 1, 2])];
        match kind {
            0 => self.put(random.next() as usize, count as u32 % 33),
            // The same match, at or beside a border.
            1..8 => {
                let reach = self.position.min(window);
                let distance = match kind {
                    1 => (reach + 2).saturating_sub(choices.len(3)),
                    _ => near(choices, DISTANCES, 15).min(reach),
                };
                let is_below =
                    |&it: &usize| distances.lens[it] != 0 && distance_range(it).0 <= distance;
                let mut lengths =
                    (END + 1..litlens.lens.len().min(286)).filter(|&it| litlens.lens[it] != 0);
                let shorter = biases[0] * random.below(lengths.clone().count()) / 2;
                if let (Some(length), Some(symbol)) = (
                    lengths.nth_back(shorter),
                    (0..distances.lens.len()).rfind(is_below),
                ) {
                    let (least, extra_bits) = distance_range(symbol);
                    let further = (distance - least).min((1 << extra_bits) - 1);
                    let more = choices.pick(&[31, random.below(32)]);
                    for _ in 0..count.min(1500) {
                        self.put_match(codes, [length, more, symbol, further]);
                    }
                }
            }
            _ => {
                let furthest = window.min(choices.pick(&[32768, 32768, 16, 300]));
                let (is_extreme, are_matches_rare) = (kind < 10, kind >= 30);
                for _ in 0..count {
                    let reach = self.position.min(furthest);
                    match litlens.pick(biases[0], &mut random) {
                        _ if self.is_full() => return,
                        Some(literal @ ..=255) => {
                            self.put_symbol(litlens, literal);
                            self.position += 1;
                        }
                        Some(length @ 257..286) if !are_matches_rare || random.below(64) == 0 => {
                            let mut tries =
                                (0..4).filter_map(|_| distances.pick(biases[1], &mut random));
                            if let Some(symbol) = tries.find(|&it| distance_range(it).0 <= reach) {
                                let (least, extra_bits) = distance_range(symbol);
                                let range = (reach - least + 1).min(1 << extra_bits);
                                let [more, further] = [32, range]
                                    .map(|it| if is_extreme { it - 1 } else { random.below(it) });
                                self.put_match(codes, [length, more, symbol, further]);
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
    }

    fn finish(mut self) -> Vec<u8> {
        self.put(0, 7);
        self.bytes
    }
}

/// `history` bytes come before it.
pub fn write(mut choices: Choices<'_>, history: usize, window: usize) -> Vec<u8> {
    let mut writer = Writer {
        position: history,
        ..Writer::default()
    };
    loop {
        let (kind, len) = (choices.below(8), 16 + choices.below(128));
        let (block, times) = (
            choices.split_off(len),
            choices.pick(&[1, 1, 1, 1, 1, 2, 3, 9]),
        );
        for left in (0..times).rev() {
            let is_last = (left == 0 && choices.is_empty()) || writer.is_full();
            let mut choices = Choices::new(block);
            writer.put(is_last.into(), 1);
            writer.put(kind.min(2), 2);
            if kind == 0 {
                writer.stored(&mut choices);
            } else {
                let codes = match kind {
                    1 => [
                        &[[8; 144].as_slice(), &[9; 112], &[7; 24], &[8; 8]].concat()[..],
                        &[5; 32],
                    ]
                    .map(Code::new),
                    _ => writer.dynamic(&mut choices),
                };
                while !choices.is_empty() && !writer.is_full() {
                    writer.symbols(&codes, window, &mut choices);
                }
                writer.put_symbol(&codes[0], END);
            }
            if is_last {
                return writer.finish();
            }
        }
    }
}

/// Only the literals depend on `first`, and where the zeros are in the header. `kind` is below 4.
pub fn secret(first: usize, kind: usize) -> Vec<u8> {
    let (mut writer, mut lens) = (Writer::default(), vec![0; 286 + 30]);
    let symbols: Vec<_> = (first..first + 63).chain(257..280).chain([END]).collect();
    let shapes: [&[u8]; 4] = [&[4, 4], &[63, 6, 1, 0], &[3, 3], &[4, 4]];
    grow_tree(&symbols, &mut lens, 15, &mut Choices::new(shapes[kind]));
    grow_tree(
        &Vec::from_iter(286..316),
        &mut lens,
        15,
        &mut Choices::new(&[2, 2]),
    );
    writer.put(5, 3);
    writer.header(&lens, 286, &mut Choices::new(&[4, 0, 0]));
    let codes = [&lens[..286], &lens[286..]].map(Code::new);
    let count: [&[u8]; 4] = [
        &[255, 31, 13, 10],
        &[255, 15, 12, 10],
        &[1, 0, 0, 255, 63, 14, 10],
        &[60, 6, 10],
    ];
    writer.symbols(&codes, 32768, &mut Choices::new(count[kind]));
    writer.put_symbol(&codes[0], END);
    writer.finish()
}

/// The start of a block behind a whole window, and what may follow any number of times.
pub fn endless(mut choices: Choices<'_>) -> [Vec<u8>; 2] {
    let (mut writer, symbols) = (Writer::default(), choices.split_off(8));
    writer.put(4, 3);
    let codes = writer.dynamic(&mut choices);
    [8, 8].map(|times| {
        for _ in 0..times {
            writer.position = 32768;
            writer.symbols(&codes, 32768, &mut Choices::new(symbols));
        }
        std::mem::take(&mut writer.bytes)
    })
}
