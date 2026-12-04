//! Induced sorting (Nong, Zhang and Chan, 2009).

const EMPTY: u32 = u32::MAX;

fn fill_buckets(counts: &[u32], buckets: &mut [u32], at_ends: bool) {
    let mut sum = 0;
    for (bucket, &count) in buckets.iter_mut().zip(counts) {
        sum += count;
        *bucket = if at_ends { sum } else { sum - count };
    }
}

struct Text<'a, T> {
    symbols: &'a [T],
    /// Whether a suffix is smaller than the one that follows it.
    is_smaller: Vec<bool>,
    counts: Vec<u32>,
    buckets: Vec<u32>,
}

impl<T: Copy + Ord + Into<u32>> Text<'_, T> {
    fn is_leftmost_smaller(&self, i: usize) -> bool {
        i > 0 && self.is_smaller[i] && !self.is_smaller[i - 1]
    }

    fn put_at_end(&mut self, order: &mut [u32], suffix: u32) {
        let bucket = &mut self.buckets[self.symbols[suffix as usize].into() as usize];
        *bucket -= 1;
        order[*bucket as usize] = suffix;
    }

    fn put_at_start(&mut self, order: &mut [u32], suffix: u32) {
        let bucket = &mut self.buckets[self.symbols[suffix as usize].into() as usize];
        order[*bucket as usize] = suffix;
        *bucket += 1;
    }

    fn induce(&mut self, order: &mut [u32], seeds: impl DoubleEndedIterator<Item = u32>) {
        order.fill(EMPTY);
        fill_buckets(&self.counts, &mut self.buckets, true);
        seeds.rev().for_each(|seed| self.put_at_end(order, seed));
        fill_buckets(&self.counts, &mut self.buckets, false);
        self.put_at_start(order, order.len() as u32 - 1);
        for i in 0..order.len() {
            let before = order[i].wrapping_sub(1);
            if self.is_smaller.get(before as usize) == Some(&false) {
                self.put_at_start(order, before);
            }
        }
        fill_buckets(&self.counts, &mut self.buckets, true);
        for i in (0..order.len()).rev() {
            let before = order[i].wrapping_sub(1);
            if self.is_smaller.get(before as usize) == Some(&true) {
                self.put_at_end(order, before);
            }
        }
    }
}

/// Fills `order`, which is as long as `symbols`, with the starts of the suffixes in ascending order.
pub(crate) fn sort<T: Copy + Ord + Into<u32>>(symbols: &[T], alphabet: usize, order: &mut [u32]) {
    let len = symbols.len();
    let mut is_smaller = vec![false; len];
    for i in (1..len).rev() {
        let (a, b) = (symbols[i - 1], symbols[i]);
        is_smaller[i - 1] = a < b || (a == b && is_smaller[i]);
    }
    let mut counts = vec![0; alphabet];
    for &symbol in symbols {
        counts[symbol.into() as usize] += 1;
    }
    let buckets = counts.clone();
    let mut text = Text {
        symbols,
        is_smaller,
        counts,
        buckets,
    };
    let seeds: Vec<u32> = (1..len as u32)
        .filter(|&i| text.is_leftmost_smaller(i as usize))
        .collect();
    text.induce(order, seeds.iter().copied());
    if seeds.len() < 2 {
        return;
    }

    // No two seeds are adjacent. The piece of the last one has no end, and equals no other.
    let mut names = vec![0; len / 2 + 1];
    for (&seed, &next) in seeds.iter().zip(&seeds[1..]) {
        names[seed as usize / 2] = next - seed + 1;
    }
    let (mut name_count, mut previous) = (0, &symbols[..0]);
    for &suffix in order.iter() {
        let start = suffix as usize;
        if text.is_leftmost_smaller(start) {
            let piece = &symbols[start..start + names[start / 2] as usize];
            name_count += u32::from(piece != previous || piece.is_empty());
            (names[start / 2], previous) = (name_count - 1, piece);
        }
    }
    let reduced: Vec<u32> = seeds.iter().map(|&seed| names[seed as usize / 2]).collect();
    names.truncate(seeds.len());
    if name_count as usize == seeds.len() {
        for (i, &name) in reduced.iter().enumerate() {
            names[name as usize] = i as u32;
        }
    } else {
        sort(&reduced, name_count as usize, &mut names);
    }
    text.induce(order, names.iter().map(|&i| seeds[i as usize]));
}
