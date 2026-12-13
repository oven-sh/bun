//! Writes frames that no encoder would: any tables, any sequences, and now and then a fault.

use super::Noise;
use super::model::{
    BLOCK_MAX, CODES, DICTIONARY_MAGIC, Dictionary, Entropy, FRAME_MAGIC, LOG_MAX, Table, Tree,
    base_and_bits, repeats_after,
};
use crate::Choices;

#[derive(Default)]
struct Bits {
    bytes: Vec<u8>,
    word: u64,
    count: u32,
}

impl Bits {
    #[inline]
    fn add(&mut self, value: usize, count: u32) {
        self.word |= (value as u64 & ((1 << count) - 1)) << self.count;
        self.count += count;
        if self.count >= 32 {
            self.bytes
                .extend_from_slice(&(self.word as u32).to_le_bytes());
            (self.word, self.count) = (self.word >> 32, self.count - 32);
        }
    }

    fn padded(mut self) -> Vec<u8> {
        self.bytes
            .extend_from_slice(&self.word.to_le_bytes()[..self.count.div_ceil(8) as usize]);
        self.bytes
    }

    fn marked(mut self) -> Vec<u8> {
        self.add(1, 1);
        self.padded()
    }
}

/// By symbol.
struct States(Vec<Vec<usize>>);

impl States {
    fn new(table: &Table, symbols: usize) -> Self {
        let mut states = vec![Vec::new(); symbols];
        for (state, row) in table.rows.iter().enumerate() {
            states[usize::from(row.symbol)].push(state);
        }
        Self(states)
    }

    /// The one for `symbol` from which what it adds to `bits` leads to `next`.
    #[inline]
    fn before(&self, next: usize, log: u32, symbol: usize, bits: &mut Bits) -> usize {
        let (states, next) = (&self.0[symbol], next + (1 << log));
        let mut count = log - states.len().ilog2();
        count -= u32::from(next >> count < states.len());
        bits.add(next, count);
        states[(next >> count) - states.len()]
    }
}

/// With states for all symbols that occur, and maybe others. Returns the description too.
fn new_table(
    occurrences: &[usize],
    log_max: u32,
    style: u8,
    noise: &mut Noise,
) -> (Table, Vec<u8>) {
    let (unused_share, rare_share) = (
        [0, 0, 1, 8][usize::from(style % 4)],
        [0, 1, 4, 8][usize::from(style / 4 % 4)],
    );
    let mut spare = (1 << log_max) - occurrences.iter().filter(|&&it| it != 0).count();
    let mut counts = Vec::from_iter(occurrences.iter().map(|&it| {
        let is_added = it == 0 && spare != 0 && noise.below(8) < unused_share;
        spare -= usize::from(is_added);
        i32::from(it != 0 || is_added) * if noise.below(8) < rare_share { -1 } else { 1 }
    }));
    let present = Vec::from_iter((0..counts.len()).filter(|&it| counts[it] != 0));
    let log_min = present.len().next_power_of_two().ilog2().max(5);
    let log = log_max
        - noise.below((log_max - log_min + 1) as usize) as u32 * u32::from(style / 16 % 4 != 0);
    let (spare, total) = (
        (1 << log) - present.len(),
        occurrences.iter().sum::<usize>(),
    );
    let mut left = spare;
    for &symbol in &present {
        let more = match style / 64 {
            _ if counts[symbol] < 0 => 0,
            0 | 1 => spare * occurrences[symbol] / total,
            2 => noise.below(left + 1) >> noise.below(4),
            _ => 0,
        };
        counts[symbol] += more as i32;
        left -= more;
    }
    if left != 0 {
        let count = &mut counts[noise.pick(&present)];
        *count = count.abs() + left as i32;
    }
    counts.truncate(present[present.len() - 1] + 1);

    let (mut bits, mut left, mut symbol) = (Bits::default(), 1 << log, 0);
    bits.add(log as usize - 5, 4);
    while let Some(&count) = counts.get(symbol) {
        let (value, values) = ((count + 1) as usize, left as usize + 2);
        let width = values.next_power_of_two().ilog2();
        let short_values = (1 << width) - values;
        if value < short_values {
            bits.add(value, width - 1);
        } else {
            bits.add(
                value
                    + if value >> (width - 1) != 0 {
                        short_values
                    } else {
                        0
                    },
                width,
            );
        }
        (left, symbol) = (left - count.abs(), symbol + 1);
        if count == 0 {
            let zeros = counts[symbol..].iter().take_while(|&&it| it == 0).count();
            let zeros = if style % 4 == 1 {
                noise.below(zeros + 1)
            } else {
                zeros
            };
            (0..zeros / 3).for_each(|_| bits.add(3, 2));
            bits.add(zeros % 3, 2);
            symbol += zeros;
        }
    }
    (Table::new(log, &counts), bits.padded())
}

fn compressed_weights(weights: &[u8], style: u8, noise: &mut Noise) -> Option<Vec<u8>> {
    let (log_max, symbols) = noise.pick(&[(6, 12), (6, 12), (6, 13), (5, 14), (5, 92), (5, 93)]);
    let mut occurrences = vec![0; symbols.max(1 + usize::from(*weights.iter().max()?))];
    weights
        .iter()
        .for_each(|&it| occurrences[usize::from(it)] += 1);
    if style % 32 == 16 {
        occurrences[symbols - 1] += 1;
    }
    let (table, description) = new_table(&occurrences, log_max, style, noise);
    let states = States::new(&table, occurrences.len());
    let &[ref rest @ .., next_to_last, last] = weights else {
        return None;
    };
    let (mut next, mut bits) = (
        [next_to_last, last].map(|it| states.0[usize::from(it)][0]),
        Bits::default(),
    );
    // The end is where they do not suffice.
    let too_few = table.rows[next[0]].bits.checked_sub(1)?;
    bits.add(
        noise.word() as usize,
        noise.below(too_few as usize + 1) as u32,
    );
    for &weight in rest.iter().rev() {
        next = [
            states.before(next[1], table.log, weight.into(), &mut bits),
            next[0],
        ];
    }
    bits.add(next[1], table.log);
    bits.add(next[0], table.log);
    let stream = bits.marked();
    let len = description.len() + stream.len();
    (len < 128).then(|| [&[len as u8], &description[..], &stream].concat())
}

/// Too many of them, maybe, or some that are too large.
pub fn any_weights(choices: &mut Choices<'_>, noise: &mut Noise) -> Option<Vec<u8>> {
    let (mut weights, mut left) = (
        vec![0; (choices.below(300) + 2).min(253 + noise.below(5))],
        1usize << noise.below(13),
    );
    for _ in 0..40 {
        let at = noise.below(weights.len());
        if weights[at] == 0 && left != 0 {
            weights[at] = 1 + noise
                .below(left.ilog2() as usize + 1)
                .max(noise.below(2) * left.ilog2() as usize) as u8;
            left -= 1 << (weights[at] - 1);
        }
    }
    if let Some(unused) = weights
        .iter_mut()
        .find(|it| **it == 0)
        .filter(|_| choices.byte() < 32)
    {
        *unused = 12 + noise.below(82) as u8;
    }
    compressed_weights(&weights, choices.byte(), noise)
}

/// Returns the description too.
fn new_tree(choices: &mut Choices<'_>) -> Option<(Tree, Vec<u8>)> {
    let (count, len_max) = (
        256 - choices.below(255),
        choices.pick(&[11, 11, 11, 12, 12, 8, 6, 4, 2, 1, 10, 9, 13]),
    );
    let (shape, step, order) = (
        choices.below(4),
        choices.pick(&[1, 1, 1, 2, 3, 4]),
        choices.below(4),
    );
    let (style, mut noise) = (choices.byte(), Noise::new(choices.byte().into()));
    let mut lens = vec![0];
    for round in 0..4 * count {
        let leaf = match shape {
            0 => round % lens.len(),
            1 => noise.below(lens.len()),
            2 => lens.len() - 1 - noise.below(lens.len().min(3)),
            _ => lens.len() - 1 - noise.below(lens.len().div_ceil(2)),
        };
        if round == 0 || lens[leaf] + step <= len_max && lens.len() + (1 << step) - 1 <= count {
            lens[leaf] += step;
            lens.resize(lens.len() + (1 << step) - 1, lens[leaf]);
        }
    }
    let longest = *lens.iter().max()?;
    let mut weights = Vec::from_iter(lens.iter().map(|it| longest + 1 - it));
    if order % 2 == 1 {
        let unused = noise.below(257 - weights.len());
        weights.splice(..0, vec![0; unused]);
    }
    let listed = weights.len() - 1;
    if order >= 2 {
        (1..listed).for_each(|it| weights.swap(it, noise.below(it + 1)));
    }
    let direct = || {
        let pairs = weights
            .chunks(2)
            .take(listed.div_ceil(2))
            .map(|it| it[0] << 4 | it[1]);
        (listed <= 128).then(|| Vec::from_iter([127 + listed as u8].into_iter().chain(pairs)))
    };
    let description = (style % 8 == 7).then(direct).flatten();
    let description = (description
        .or_else(|| compressed_weights(&weights[..listed], style, &mut noise)))
    .or_else(|| compressed_weights(&weights[..listed], 0, &mut noise))
    .or_else(direct)?;
    Some((Tree::new(&weights), description))
}

pub fn dictionary(choices: &mut Choices<'_>, len_max: usize) -> Vec<u8> {
    let (kind, mut bytes) = (choices.below(4), Vec::new());
    if kind < 2 {
        return bytes;
    }
    let (len, mut noise) = (
        choices.len(22).min(len_max),
        Noise::new(choices.byte().into()),
    );
    if kind == 3
        && let Some((_, description)) = new_tree(choices)
    {
        bytes.extend(DICTIONARY_MAGIC);
        bytes.extend((choices.len(31) as u32 - 1).to_le_bytes());
        bytes.extend(description);
        for kind in [1, 2, 0] {
            let left_out = choices.below(4);
            let mut occurrences =
                Vec::from_iter((0..CODES[kind]).map(|_| noise.below(4).saturating_sub(left_out)));
            occurrences[noise.below(8)] = 9;
            bytes.extend(new_table(&occurrences, LOG_MAX[kind], choices.byte(), &mut noise).1);
        }
        for _ in 0..3 {
            let repeat = choices
                .pick(&[1, 8, len, len / 2, len / 9])
                .clamp(usize::from(len % 64 != 5), len);
            bytes.extend((repeat as u32).to_le_bytes());
        }
    }
    let header_len = bytes.len();
    noise.append(&mut bytes, len);
    match choices.byte() {
        250.. => bytes[choices.below(header_len + 1)] ^= choices.byte(),
        245.. => bytes.truncate(choices.below(header_len + 9)),
        240.. => drop(bytes.pop()),
        _ => {}
    }
    bytes
}

#[derive(Clone, Copy, PartialEq)]
enum Fault {
    None,
    Offset,
    OffsetCode,
    Repeat,
    FewLiterals,
    LongContent,
    LongBlock,
    SequenceCount,
    SequenceBits,
    LiteralCount,
    LiteralBits,
    NoTable,
    Byte,
    ByteOfHeader,
    BlockLen,
}

#[derive(Clone, Copy)]
struct Sequence {
    codes: [usize; 3],
    values: [usize; 3],
}

struct Frame {
    blocks: Vec<u8>,
    last_header: usize,
    entropy: Entropy,
    dictionary_len: usize,
    window: usize,
    block_max: usize,
    len: usize,
    longest_block: usize,
    block_starts: Vec<usize>,
}

fn more_or_less(value: usize, amount: usize) -> usize {
    if amount % 2 == 0 {
        value + amount / 2 + 1
    } else {
        value.saturating_sub(amount / 2 + 1)
    }
}

fn literals(
    choices: &mut Choices<'_>,
    count: usize,
    last: &mut Option<Tree>,
    fault: Fault,
    amount: usize,
) -> Vec<u8> {
    let (mut kind, format, mut noise) = (
        choices.below(4),
        choices.below(4),
        Noise::new(choices.byte().into()),
    );
    let stated = if fault == Fault::LiteralCount {
        more_or_less(count, amount)
    } else {
        count
    };
    let mut content = Vec::new();
    if kind == 2 || (kind == 3 && last.is_none()) {
        kind = if let Some((tree, description)) = new_tree(choices) {
            (*last, content) = (Some(tree), description);
            2 + usize::from(fault == Fault::NoTable)
        } else {
            0
        };
    }
    let Some(tree) = last.as_ref().filter(|_| kind >= 2) else {
        let format = if stated >> [5, 12, 5, 20][format] == 0 {
            format
        } else {
            3
        };
        let header = kind
            | if format % 2 == 0 {
                stated << 3
            } else {
                format << 2 | stated << 4
            };
        content.extend(&header.to_le_bytes()[..[1, 2, 1, 3][format]]);
        noise.append(&mut content, if kind == 0 { count } else { 1 });
        return content;
    };

    let firsts = Vec::from_iter(
        (0..tree.rows.len()).filter(|&it| it == 0 || tree.rows[it] != tree.rows[it - 1]),
    );
    let (piece_log, styles) = (choices.below(17), choices.byte());
    let mut rows = Vec::with_capacity(count);
    while rows.len() < count {
        let (len, one) = (
            (1 + noise.below(1 << piece_log)).min(count - rows.len()),
            noise.pick(&firsts),
        );
        match styles >> (2 * noise.below(4)) & 3 {
            0 => rows.extend((0..len).map(|_| noise.below(tree.rows.len()))),
            1 => rows.extend((0..len).map(|_| noise.pick(&firsts))),
            2 => rows.resize(rows.len() + len, one),
            _ => rows.resize(rows.len() + len, noise.below(2) * (tree.rows.len() - 1)),
        }
    }
    let stream = |index: usize, share: usize| {
        let mut bits = Bits::default();
        if fault == Fault::LiteralBits && index == amount % 4 {
            bits.add(amount, amount as u32 / 4 % 20 + 1);
        }
        for &row in rows.iter().skip(index * share).take(share).rev() {
            let len = u32::from(tree.rows[row].1);
            bits.add(row >> (tree.log - len), len);
        }
        bits.marked()
    };
    let single = (count < 1024 && (format == 0 || count < 6)).then(|| stream(0, count));
    let format = match single.filter(|it| content.len() + it.len() < 1024) {
        Some(single) => {
            content.extend(single);
            0
        }
        None => {
            let streams = [0, 1, 2, 3].map(|it| stream(it, count.div_ceil(4)));
            content.extend(
                streams[..3]
                    .iter()
                    .flat_map(|it| (it.len() as u16).to_le_bytes()),
            );
            content.extend(streams.concat());
            let fits = |format: &usize| stated.max(content.len()) >> (6 + 4 * format) == 0;
            (format.max(1)..3).find(fits).unwrap_or(3)
        }
    };
    let header = kind | format << 2 | stated << 4 | content.len() << (10 + 4 * format.max(1));
    [&header.to_le_bytes()[..2 + format.max(1)], &content].concat()
}

impl Frame {
    fn block(&mut self, kind: usize, size: usize, len: usize) {
        self.last_header = self.blocks.len();
        self.blocks
            .extend(&(kind << 1 | size << 3).to_le_bytes()[..3]);
        self.block_starts.push(self.len);
        self.longest_block = self.longest_block.max(size);
        self.len += len;
    }

    fn plain(&mut self, kind: usize, len: usize) {
        self.block(kind, len, len);
        Noise::new(self.len).append(&mut self.blocks, if kind == 0 { len } else { 1 });
    }

    /// At the borders of what a decoder keeps apart, or anywhere.
    fn offset(&self, style: usize, at: usize, reach: usize, noise: &mut Noise) -> usize {
        let around =
            |place: usize, noise: &mut Noise| (place + noise.below(160)).saturating_sub(80);
        let offset = match style % 16 {
            0 => 1 + noise.below(40),
            1 => around(at, noise),
            2 => reach.saturating_sub(noise.len(7)),
            3 => around(at - self.len, noise),
            4 if !self.block_starts.is_empty() => {
                around(at - noise.pick(&self.block_starts), noise)
            }
            5 => noise.below(reach),
            6 => noise.len(23),
            7 => around(4096 * noise.below(8), noise),
            8 => style / 16 * 2 + noise.below(2),
            _ => (4 << (style / 8)) + noise.below(4 << (style / 8)) - 3,
        };
        if offset > reach {
            noise.below(reach) + 1
        } else {
            offset.max(1)
        }
    }

    /// Of `codes`, which are in order. Returns how many bytes they stand for, and how many of them are literals.
    fn sequences(
        &mut self,
        choices: &mut Choices<'_>,
        codes: &[Vec<usize>; 3],
        (fault, amount): (Fault, usize),
        sequences: &mut Vec<Sequence>,
    ) -> [usize; 2] {
        let (faulty, len_max) = (
            choices.len(9) - 1,
            self.block_max
                + if fault == Fault::LongContent {
                    amount
                } else {
                    0
                },
        );
        let [mut len, mut literals_len, mut cost] = [0; 3];
        let at_most = |kind: usize, code| {
            codes[kind]
                .partition_point(|&it| it <= code)
                .saturating_sub(1)
        };
        for _ in 0..1 + choices.below(4) {
            let (count, usual) = (
                choices.len(16) - 1,
                [[0; 3]; 3].map(|it| it.map(|_| usize::from(choices.byte()))),
            );
            let (rarity, extra, repeating) =
                (choices.below(12), choices.below(4), choices.below(9));
            let mut noise = Noise::new(choices.byte().into());
            for _ in 0..count.min(len_max) {
                let mut length = |kind: usize, most: usize| {
                    let wish = if noise.below(4096 >> rarity) == 0 {
                        128 + noise.below(128)
                    } else {
                        noise.pick(&usual[kind])
                    };
                    let wish = wish
                        % if wish < 128 {
                            CODES[kind] - 11
                        } else {
                            CODES[kind]
                        };
                    let fits = |code: &&usize| base_and_bits(kind, **code).0 <= most;
                    let code = *codes[kind][..=at_most(kind, wish)].iter().rfind(fits)?;
                    let (base, bits) = base_and_bits(kind, code);
                    let added = [
                        noise.below(1 << bits),
                        0,
                        (1 << bits) - 1,
                        noise.below(1 << bits),
                    ][extra];
                    Some((code, most.min(base + added)))
                };
                let Some(literal) = length(0, len_max - len) else {
                    break;
                };
                let Some(matched) = length(2, len_max - len - literal.1) else {
                    break;
                };
                let at = self.len + len + literal.1;
                let reach = if at <= self.window {
                    at + self.dictionary_len
                } else {
                    self.window
                };
                let fault = if sequences.len() == faulty {
                    fault
                } else {
                    Fault::None
                };
                let mut value = match fault {
                    Fault::Offset => at + self.dictionary_len + amount + 3,
                    Fault::OffsetCode => (2 << (amount % 32)) - 1 - noise.len(amount % 32),
                    Fault::Repeat => 1 + amount % 3,
                    _ if noise.below(8) < repeating => 1 + noise.below(3),
                    _ => self.offset(noise.pick(&usual[1]), at, reach, &mut noise) + 3,
                };
                let code = codes[1][at_most(1, value.ilog2() as usize)];
                if code != value.ilog2() as usize {
                    value = (1 << code)
                        + noise
                            .below(1 << code)
                            .min((reach + 3).saturating_sub(1 << code));
                }
                let repeats = repeats_after(self.entropy.repeats, value, literal.1);
                if fault == Fault::None && !(1..=reach).contains(&repeats[0]) {
                    continue;
                }
                cost += 8 * literal.1 + code + 12;
                if cost / 7 > self.block_max {
                    break;
                }
                self.entropy.repeats = repeats;
                (len, literals_len) = (len + literal.1 + matched.1, literals_len + literal.1);
                let (codes, values) = ([literal.0, code, matched.0], [literal.1, value, matched.1]);
                sequences.push(Sequence { codes, values });
            }
        }
        let last = (choices.len(17) - 1)
            .min(len_max - len)
            .min(self.block_max.saturating_sub(cost / 7) * 7 / 8);
        [len + last, literals_len + last]
    }

    fn compressed(&mut self, choices: &mut Choices<'_>) {
        use Fault::*;
        let faults = [
            Offset,
            OffsetCode,
            Repeat,
            FewLiterals,
            LongContent,
            LongBlock,
            SequenceCount,
            SequenceBits,
            LiteralCount,
            LiteralBits,
            NoTable,
            Byte,
            ByteOfHeader,
            BlockLen,
        ];
        let fault = *faults
            .get(usize::from(!choices.byte()) / 2)
            .unwrap_or(&None);
        let (amount, before) = (
            if fault == None { 0 } else { choices.len(8) },
            self.entropy.clone(),
        );
        let (mut modes, mut descriptions) = ([0; 3], [const { Vec::new() }; 3]);
        let codes = [0, 1, 2].map(|kind| {
            let table = &mut self.entropy.tables[kind];
            modes[kind] = choices.pick(&[2, 2, 2, 2, 3, 3, 0, 1]);
            match modes[kind] {
                0 => *table = Some(Table::predefined(kind)),
                1 => {
                    descriptions[kind].push(choices.below(CODES[kind]) as u8);
                    *table = Some(Table::only(descriptions[kind][0]));
                    if fault == NoTable && amount % 4 == kind {
                        (*table, descriptions[kind][0]) =
                            (Some(Table::only(0)), (CODES[kind] + amount / 8) as u8);
                    }
                }
                2 => *table = Option::None,
                _ => {}
            }
            let states = table.as_ref().map(|it| States::new(it, CODES[kind]));
            Vec::from_iter((0..CODES[kind]).filter(|&it| {
                states
                    .as_ref()
                    .is_none_or(|states| !states.0[it].is_empty())
            }))
        });
        let mut sequences = Vec::new();
        let [len, literals_len] = self.sequences(choices, &codes, (fault, amount), &mut sequences);
        let literals_len =
            literals_len.saturating_sub(if fault == FewLiterals { amount } else { 0 });
        let mut block = literals(choices, literals_len, &mut self.entropy.tree, fault, amount);

        let section = block.len();
        match if fault == SequenceCount {
            more_or_less(sequences.len(), amount)
        } else {
            sequences.len()
        } {
            count @ ..0x80 if !choices.flag() => block.push(count as u8),
            count @ ..0x7F00 => block.extend((count as u16 + 0x8000).to_be_bytes()),
            count => block.extend([0xFF, count as u8, ((count - 0x7F00) >> 8) as u8]),
        }
        if let Some((last, rest)) = sequences.split_last() {
            let mut noise = Noise::new(choices.byte().into());
            for kind in 0..3 {
                self.entropy.tables[kind].get_or_insert_with(|| {
                    let (mut occurrences, table);
                    occurrences = vec![0; CODES[kind]];
                    sequences
                        .iter()
                        .for_each(|it| occurrences[it.codes[kind]] += 1);
                    (table, descriptions[kind]) =
                        new_table(&occurrences, LOG_MAX[kind], choices.byte(), &mut noise);
                    modes[kind] = if fault == NoTable { modes[kind] } else { 2 };
                    table
                });
            }
            let tables = self
                .entropy
                .tables
                .each_ref()
                .map(|it| it.as_ref().unwrap());
            let states = [0, 1, 2].map(|kind| States::new(tables[kind], CODES[kind]));
            let mut next = [0, 1, 2].map(|kind| noise.pick(&states[kind].0[last.codes[kind]]));
            let mut bits = Bits::default();
            bits.add(
                amount,
                if fault == SequenceBits {
                    amount as u32 % 32
                } else {
                    0
                },
            );
            let add_extra = |it: &Sequence, bits: &mut Bits| {
                for kind in [0, 2, 1] {
                    let (base, count) = base_and_bits(kind, it.codes[kind]);
                    bits.add(it.values[kind] - base, count);
                }
            };
            add_extra(last, &mut bits);
            for sequence in rest.iter().rev() {
                for kind in [1, 2, 0] {
                    next[kind] = states[kind].before(
                        next[kind],
                        tables[kind].log,
                        sequence.codes[kind],
                        &mut bits,
                    );
                }
                add_extra(sequence, &mut bits);
            }
            for kind in [2, 1, 0] {
                bits.add(next[kind], tables[kind].log);
            }
            if fault == NoTable && modes[amount % 3] == 0 {
                modes[amount % 3] = 3;
            }
            let reserved = if fault == LongBlock {
                amount as u8 / 4 % 4
            } else {
                0
            };
            block.push(modes[0] << 6 | modes[1] << 4 | modes[2] << 2 | reserved);
            block.extend(descriptions.concat());
            block.extend(bits.marked());
        } else {
            self.entropy.tables = before.tables.clone();
        }

        let block_len = block.len();
        match fault {
            Byte => block[choices.below(block_len)] ^= amount as u8,
            ByteOfHeader => {
                block[(choices.below(2) * section + choices.below(64)) % block_len] ^= amount as u8
            }
            BlockLen => block.resize(more_or_less(block_len, amount), amount as u8),
            _ => {}
        }
        if block.len() > self.block_max && fault != LongBlock {
            self.entropy = before;
            return self.plain(0, len % 999);
        }
        self.block(2, block.len(), len);
        self.blocks.extend(block);
    }
}

fn frame(
    choices: &mut Choices<'_>,
    dictionary: &Dictionary<'_>,
    len_max: usize,
    out: &mut Vec<u8>,
) -> usize {
    let (mut descriptor, window) = (choices.byte() & !8, choices.byte());
    let window = if window < 200 {
        (window + 56) % 104
    } else {
        (window - 200) * 4 + descriptor % 2
    };
    let (window_len, fault) = (
        (8 + usize::from(window % 8)) << (window / 8 + 7),
        choices.byte(),
    );
    let mut frame = Frame {
        blocks: Vec::new(),
        last_header: 0,
        entropy: dictionary.entropy.clone(),
        dictionary_len: dictionary.bytes.len(),
        window: if fault >= 240 { usize::MAX } else { window_len },
        block_max: window_len.min(BLOCK_MAX).min(len_max.max(1024)),
        len: 0,
        longest_block: 0,
        block_starts: Vec::new(),
    };
    loop {
        let kind = usize::from(choices.byte());
        match kind % 8 {
            0 | 1 => frame.plain(
                kind % 2,
                (choices.len(17) - 1).min(frame.block_max + usize::from(fault == 239)),
            ),
            2 => {
                let len = frame.block_max - choices.below(256) * (kind / 8 % 2);
                for index in 0..choices.len(9).min(len_max.saturating_sub(frame.len) / len) {
                    frame.plain(usize::from(index >= 8) | (kind / 16 % 2), len);
                }
            }
            _ => frame.compressed(choices),
        }
        if kind >= 224 || choices.is_empty() || frame.len >= len_max {
            break;
        }
    }
    if frame.blocks.is_empty() || fault % 8 == 1 {
        frame.plain(usize::from(fault / 8 % 2), 0);
    }
    frame.blocks[frame.last_header] |= 1;

    let size = match fault {
        238 => more_or_less(frame.len, choices.len(8)),
        237 => usize::MAX - choices.below(3),
        236 => choices.len(40),
        _ => frame.len,
    };
    if frame.longest_block > size && fault != 235 {
        descriptor &= !0x20;
    }
    let is_single = usize::from(descriptor >> 5 & 1);
    let fits = [
        is_single == 0 || size < 256,
        (256..256 + (1 << 16)).contains(&size),
        size >> 32 == 0,
        true,
    ];
    let size_code = (usize::from(descriptor >> 6)..4)
        .find(|&it| fits[it])
        .unwrap();
    let id = if fault == 234 {
        dictionary.id ^ 1
    } else {
        dictionary.id
    };
    let id_code = (usize::from(descriptor % 4)..4)
        .find(|&it| it % 3 == 0 || id >> (8 * it) == 0)
        .unwrap();
    out.extend(FRAME_MAGIC);
    out.push(descriptor & 0x34 | (size_code << 6 | id_code) as u8 | u8::from(fault == 233) << 3);
    out.extend(&[window][is_single..]);
    out.extend(&id.to_le_bytes()[..[0, 1, 2, 4][id_code]]);
    out.extend(
        &(size - if size_code == 1 { 256 } else { 0 }).to_le_bytes()
            [..[is_single, 2, 4, 8][size_code]],
    );
    out.extend(frame.blocks);
    out.extend(&[0; 4][..usize::from(descriptor & 4)]);
    frame.len
}

/// The checksums are yet to be set.
pub fn frames(choices: &mut Choices<'_>, dictionary: &Dictionary<'_>, len_max: usize) -> Vec<u8> {
    let (mut out, mut len, damage) = (Vec::new(), 0, choices.byte());
    let place = if damage >= 232 {
        choices.below(1 << 16)
    } else {
        0
    };
    while len < len_max && !choices.is_empty() {
        match choices.byte() {
            ..240 => len += frame(choices, dictionary, len_max - len, &mut out),
            255 => {
                let start = out.len();
                let frame_len = frame(choices, dictionary, 99, &mut out);
                let (times, end) = (
                    choices.below(256).min(len_max / (frame_len + 1) / 2),
                    out.len(),
                );
                (0..times).for_each(|_| out.extend_from_within(start..end));
                len += frame_len * (times + 1);
            }
            magic => {
                let len = choices.len(10) - 1;
                out.extend([magic % 16 + 0x50, 0x2A, 0x4D, 0x18]);
                out.extend((len as u32).to_le_bytes());
                out.resize(out.len() + len, magic);
            }
        }
    }
    match damage {
        248.. => out.truncate((out.len() * place) >> 16),
        240.. => out.truncate(out.len().saturating_sub(place % 32)),
        236.. => out.extend(&[FRAME_MAGIC, [place as u8; 4]].as_flattened()[..place / 256 % 9]),
        232.. => Noise::new(place).append(&mut out, place % 32),
        _ => {}
    }
    out
}
