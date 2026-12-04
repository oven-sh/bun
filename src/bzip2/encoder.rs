use crate::*;

type Lengths = [u8; MAX_SYMBOLS];

#[derive(Default)]
struct BitWriter {
    bytes: Vec<u8>,
    bits: u64,
    count: u32,
}

impl BitWriter {
    fn put(&mut self, count: u32, value: u32) {
        self.bits = (self.bits << count) | u64::from(value);
        self.count += count;
        while self.count >= 8 {
            self.count -= 8;
            self.bytes.push((self.bits >> self.count) as u8);
        }
    }

    fn put_marker(&mut self, magic: [u32; 2], crc: u32) {
        self.put(24, magic[0]);
        self.put(24, magic[1]);
        self.put(32, crc);
    }
}

fn start_of_least_rotation(block: &[u8]) -> usize {
    let len = block.len();
    let at = |i: usize| block[if i < len { i } else { i - len }];
    let (mut i, mut j, mut k) = (0, 1, 0);
    while j < len && k < len {
        match at(i + k).cmp(&at(j + k)) {
            core::cmp::Ordering::Equal => k += 1,
            core::cmp::Ordering::Less => (j, k) = (j + k + 1, 0),
            core::cmp::Ordering::Greater => {
                i = j.max(i + k + 1);
                (j, k) = (i + 1, 0);
            }
        }
    }
    i
}

fn code_lengths(frequencies: &[u32], lengths: &mut Lengths) {
    // The low byte of a weight is the depth of the subtree. Node 0 stops the sifting.
    let mut weights = [0u32; MAX_SYMBOLS * 2];
    let mut parents = [0usize; MAX_SYMBOLS * 2];
    for (weight, &frequency) in weights[1..].iter_mut().zip(frequencies) {
        *weight = frequency.max(1) << 8;
    }
    let push = |heap: &mut Vec<usize>, weights: &[u32], node: usize| {
        let mut at = heap.len();
        heap.push(node);
        while weights[node] < weights[heap[at / 2]] {
            heap[at] = heap[at / 2];
            at /= 2;
        }
        heap[at] = node;
    };
    let pop = |heap: &mut Vec<usize>, weights: &[u32]| {
        let first = heap.swap_remove(1);
        let mut at = 1;
        while at * 2 < heap.len() {
            let mut child = at * 2;
            if child + 1 < heap.len() && weights[heap[child + 1]] < weights[heap[child]] {
                child += 1;
            }
            if weights[heap[at]] < weights[heap[child]] {
                break;
            }
            heap.swap(at, child);
            at = child;
        }
        first
    };
    loop {
        let mut heap = vec![0];
        let mut last = frequencies.len();
        (1..=last).for_each(|node| push(&mut heap, &weights, node));
        while heap.len() > 2 {
            let (a, b) = (pop(&mut heap, &weights), pop(&mut heap, &weights));
            last += 1;
            (parents[a], parents[b], parents[last]) = (last, last, 0);
            let depth = 1 + (weights[a] & 0xff).max(weights[b] & 0xff);
            weights[last] = ((weights[a] & !0xff) + (weights[b] & !0xff)) | depth;
            push(&mut heap, &weights, last);
        }
        if weights[last] & 0xff <= 17 {
            break;
        }
        for weight in &mut weights[1..=frequencies.len()] {
            *weight = (1 + (*weight >> 9)) << 8;
        }
    }
    for (i, length) in lengths[..frequencies.len()].iter_mut().enumerate() {
        let ancestors = core::iter::successors(Some(parents[i + 1]), |&node| Some(parents[node]));
        *length = ancestors.take_while(|&node| node != 0).count() as u8;
    }
}

fn initial_tables(symbols: &[u16], alphabet: usize, tables: &mut [Lengths]) {
    let mut frequencies = [0; MAX_SYMBOLS];
    for &symbol in symbols {
        frequencies[usize::from(symbol)] += 1;
    }
    let (mut start, mut rest, count) = (0, symbols.len(), tables.len());
    for (done, table) in tables.iter_mut().rev().enumerate() {
        let (mut end, mut taken) = (start, 0);
        while taken < rest / (count - done) && end < alphabet {
            taken += frequencies[end];
            end += 1;
        }
        if end > start + 1 && done % 2 == 1 && done + 1 != count {
            end -= 1;
            taken -= frequencies[end];
        }
        table.fill(15);
        table[start..end].fill(0);
        (start, rest) = (end, rest - taken);
    }
}

fn write_symbols(out: &mut BitWriter, symbols: &[u16], alphabet: usize) {
    let thresholds = [200, 600, 1200, 2400];
    let count = 2 + thresholds.partition_point(|&threshold| threshold <= symbols.len());
    let tables = &mut [[0; MAX_SYMBOLS]; MAX_TABLES][..count];
    initial_tables(symbols, alphabet, tables);
    let mut selectors = Vec::new();
    for _ in 0..4 {
        // Ten bits for each table hold the cost of a group.
        let costs: [u64; MAX_SYMBOLS] = core::array::from_fn(|symbol| {
            (tables.iter().rev()).fold(0, |costs, table| (costs << 10) | u64::from(table[symbol]))
        });
        let mut frequencies = [[0; MAX_SYMBOLS]; MAX_TABLES];
        selectors.clear();
        for group in symbols.chunks(GROUP_LEN) {
            let cost: u64 = group.iter().map(|&symbol| costs[usize::from(symbol)]).sum();
            let best = (0..count).min_by_key(|table| (cost >> (table * 10)) & 1023);
            let best = best.unwrap_or_default();
            selectors.push(best as u8);
            for &symbol in group {
                frequencies[best][usize::from(symbol)] += 1;
            }
        }
        for (table, frequencies) in tables.iter_mut().zip(&frequencies) {
            code_lengths(&frequencies[..alphabet], table);
        }
    }

    out.put(3, count as u32);
    out.put(15, selectors.len() as u32);
    let mut recent = [0, 1, 2, 3, 4, 5];
    for &selector in &selectors {
        let index = recent
            .iter()
            .take_while(|&&table| table != selector)
            .count();
        move_to_front(&mut recent, index);
        out.put(index as u32 + 1, (2 << index) - 2);
    }
    let mut codes = [[0; MAX_SYMBOLS]; MAX_TABLES];
    for (table, codes) in tables.iter().zip(&mut codes) {
        let mut current = table[0];
        out.put(5, current.into());
        for &length in &table[..alphabet] {
            (current..length).for_each(|_| out.put(2, 2));
            (length..current).for_each(|_| out.put(2, 3));
            out.put(1, 0);
            current = length;
        }
        let mut next = 0;
        for length in 1..=17 {
            for symbol in (0..alphabet).filter(|&symbol| table[symbol] == length) {
                codes[symbol] = next;
                next += 1;
            }
            next <<= 1;
        }
    }
    for (group, &selector) in symbols.chunks(GROUP_LEN).zip(&selectors) {
        let (table, codes) = (
            &tables[usize::from(selector)],
            &codes[usize::from(selector)],
        );
        for &symbol in group {
            out.put(
                table[usize::from(symbol)].into(),
                codes[usize::from(symbol)],
            );
        }
    }
}

fn push_zeros(symbols: &mut Vec<u16>, mut count: usize) {
    while count > 0 {
        symbols.push(((count - 1) & 1) as u16);
        count = (count - 1) / 2;
    }
}

fn write_block(out: &mut BitWriter, block: &mut [u8]) {
    // The rotations of the least rotation are ordered like its suffixes.
    let len = block.len();
    let shift = start_of_least_rotation(block);
    block.rotate_left(shift);
    let mut order = vec![0; len];
    suffix_array::sort(block, 256, &mut order);
    let original = ((len - shift) % len) as u32;
    out.put(
        25,
        order.iter().take_while(|&&start| start != original).count() as u32,
    );

    let mut is_used = [false; 256];
    for &byte in block.iter() {
        is_used[usize::from(byte)] = true;
    }
    let rows = is_used.as_chunks::<16>().0.iter();
    let rows = rows.map(|row| (row.iter()).fold(0, |bits, &bit| (bits << 1) | u32::from(bit)));
    rows.clone().for_each(|row| out.put(1, (row != 0).into()));
    rows.filter(|&row| row != 0)
        .for_each(|row| out.put(16, row));

    let mut recent: Vec<u8> = (0..=255)
        .filter(|&byte| is_used[usize::from(byte)])
        .collect();
    let (mut symbols, mut zeros) = (Vec::with_capacity(len + 1), 0);
    for start in order {
        let byte = block[(start as usize).checked_sub(1).unwrap_or(len - 1)];
        if byte == recent[0] {
            zeros += 1;
            continue;
        }
        push_zeros(&mut symbols, core::mem::take(&mut zeros));
        let (mut index, mut carried) = (0, recent[0]);
        while carried != byte {
            index += 1;
            core::mem::swap(&mut carried, &mut recent[index]);
        }
        recent[0] = byte;
        symbols.push(index as u16 + 1);
    }
    push_zeros(&mut symbols, zeros);
    symbols.push(recent.len() as u16 + 1);
    write_symbols(out, &symbols, recent.len() + 2);
}

#[derive(Default)]
pub struct Encoder {
    level: u8,
    block: Vec<u8>,
    run_byte: u8,
    run_len: u8,
    block_crc: u32,
    stream_crc: u32,
    out: BitWriter,
    delivered: usize,
    has_begun: bool,
    has_ended: bool,
}

impl Encoder {
    /// The level, from 1 to 9, is the size of a block in 100 kB.
    pub fn new(level: u8) -> Self {
        Self {
            level,
            block_crc: !0,
            ..Self::default()
        }
    }

    fn end_run(&mut self) {
        let len = core::mem::take(&mut self.run_len);
        self.block_crc = (0..len).fold(self.block_crc, |crc, _| update_crc(crc, self.run_byte));
        (self.block).extend_from_slice(&[self.run_byte; 4][..usize::from(len.min(4))]);
        self.block.extend(len.checked_sub(4));
    }

    fn end_block(&mut self) {
        if !core::mem::replace(&mut self.has_begun, true) {
            self.out.bytes.extend([b'B', b'Z', b'h', b'0' + self.level]);
        }
        if !self.block.is_empty() {
            let crc = !core::mem::replace(&mut self.block_crc, !0);
            self.stream_crc = self.stream_crc.rotate_left(1) ^ crc;
            self.out.put_marker(BLOCK_MAGIC, crc);
            write_block(&mut self.out, &mut self.block);
            self.block.clear();
        }
    }

    /// Advances both slices, and tells whether the stream is complete.
    pub fn step(&mut self, input: &mut &[u8], output: &mut &mut [u8], finishes: bool) -> bool {
        let limit = usize::from(self.level) * 100_000 - 19;
        loop {
            let pending = &self.out.bytes[self.delivered..];
            let count = pending.len().min(output.len());
            (output.split_off_mut(..count).unwrap_or_default()).copy_from_slice(&pending[..count]);
            self.delivered += count;
            if count < pending.len() || self.has_ended {
                return count == pending.len();
            }
            self.out.bytes.clear();
            self.delivered = 0;
            while self.block.len() < limit
                && let Some(&byte) = input.split_off_first()
            {
                if byte != self.run_byte && self.run_len == 1 {
                    self.block_crc = update_crc(self.block_crc, self.run_byte);
                    self.block.push(self.run_byte);
                } else {
                    if byte != self.run_byte || self.run_len == 255 {
                        self.end_run();
                    }
                    self.run_len += 1;
                }
                self.run_byte = byte;
            }
            if finishes && input.is_empty() {
                self.end_run();
                self.end_block();
                self.out.put_marker(END_MAGIC, self.stream_crc);
                self.out.put(7, 0);
                self.has_ended = true;
            } else if self.block.len() >= limit {
                self.end_block();
            } else {
                return false;
            }
        }
    }
}
