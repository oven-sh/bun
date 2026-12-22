use bun_sort::SortByNumber;
use core::cmp::Reverse;

pub(crate) const CHAR_FREQ_COUNT: usize = 64;

#[derive(Copy, Clone, Default)]
pub(crate) struct CharAndCount {
    pub char: u8,
    pub count: i32,
    pub index: usize,
}

type CharAndCountArray = [CharAndCount; CHAR_FREQ_COUNT];

// PERF: candidate for SIMD adds — profile
type Buffer = [i32; CHAR_FREQ_COUNT];

#[derive(Copy, Clone)]
pub struct CharFreq {
    pub freqs: Buffer,
}

impl Default for CharFreq {
    #[inline]
    fn default() -> Self {
        Self {
            freqs: [0i32; CHAR_FREQ_COUNT],
        }
    }
}

// Below this, zeroing `scan_big`'s count tables costs more than the scan.
const SCAN_BIG_CHUNK_SIZE: usize = 1024;

impl CharFreq {
    pub fn scan(&mut self, text: &[u8], delta: i32) {
        if delta == 0 {
            return;
        }

        if text.len() < SCAN_BIG_CHUNK_SIZE {
            scan_small(&mut self.freqs, text, delta);
        } else {
            scan_big(&mut self.freqs, core::iter::once(text), delta);
        }
    }

    /// Adds `text` and subtracts each of `ranges` of it, mostly by not reading them.
    pub fn scan_except(&mut self, text: &[u8], ranges: &[crate::Range]) {
        if text.len() < SCAN_BIG_CHUNK_SIZE || !ranges.is_sorted_by(|a, b| a.end_i() <= b.loc.i()) {
            self.scan(text, 1);
            for range in ranges {
                self.scan(&text[range.loc.i()..range.end_i()], -1);
            }
            return;
        }
        let starts = core::iter::once(0).chain(ranges.iter().map(|it| it.end_i()));
        let ends = ranges.iter().map(|it| it.loc.i()).chain([text.len()]);
        scan_big(
            &mut self.freqs,
            starts.zip(ends).map(|(start, end)| &text[start..end]),
            1,
        );
    }

    pub fn include(&mut self, other: &CharFreq) {
        // PERF: candidate for SIMD add — profile
        for (l, r) in self.freqs.iter_mut().zip(other.freqs.iter()) {
            *l += *r;
        }
    }

    pub fn compile(&self) -> crate::NameMinifier {
        use crate::NameMinifier;
        let array: CharAndCountArray = 'brk: {
            let mut arr: [CharAndCount; CHAR_FREQ_COUNT] =
                [CharAndCount::default(); CHAR_FREQ_COUNT];

            debug_assert_eq!(NameMinifier::DEFAULT_TAIL.len(), CHAR_FREQ_COUNT);
            for (i, ((dest, &char), &freq)) in arr
                .iter_mut()
                .zip(NameMinifier::DEFAULT_TAIL.iter())
                .zip(self.freqs.iter())
                .enumerate()
            {
                *dest = CharAndCount {
                    char,
                    index: i,
                    count: freq,
                };
            }

            arr.sort_by_number(|it| (Reverse(it.count), it.index as u32));

            break 'brk arr;
        };

        let mut minifier = NameMinifier::init();
        minifier.head.reserve_exact(
            NameMinifier::DEFAULT_HEAD
                .len()
                .saturating_sub(minifier.head.len()),
        );
        minifier.tail.reserve_exact(
            NameMinifier::DEFAULT_TAIL
                .len()
                .saturating_sub(minifier.tail.len()),
        );
        // TODO: investigate counting number of < 0 and > 0 and pre-allocating
        for item in array {
            if item.char < b'0' || item.char > b'9' {
                minifier.head.push(item.char);
            }
            minifier.tail.push(item.char);
        }

        minifier
    }
}

fn scan_big<'t>(out: &mut Buffer, texts: impl Iterator<Item = &'t [u8]>, delta: i32) {
    // Four count tables fed round-robin so a run of the same byte does not
    // serialize on one counter's store-to-load latency; summed at the end.
    let mut counts = [[0u32; 256]; 4];
    for text in texts {
        let (words, tail) = text.as_chunks::<8>();
        for word in words {
            counts[0][word[0] as usize] += 1;
            counts[1][word[1] as usize] += 1;
            counts[2][word[2] as usize] += 1;
            counts[3][word[3] as usize] += 1;
            counts[0][word[4] as usize] += 1;
            counts[1][word[5] as usize] += 1;
            counts[2][word[6] as usize] += 1;
            counts[3][word[7] as usize] += 1;
        }
        for &c in tail {
            counts[0][c as usize] += 1;
        }
    }
    let total = |c: u8| -> i32 {
        let c = c as usize;
        (counts[0][c] + counts[1][c] + counts[2][c] + counts[3][c]) as i32 * delta
    };

    // Accumulate (`+=`): `scan` is called once per text with mixed deltas.
    for i in 0..26u8 {
        out[i as usize] += total(b'a' + i);
        out[26 + i as usize] += total(b'A' + i);
    }
    for i in 0..10u8 {
        out[52 + i as usize] += total(b'0' + i);
    }
    out[62] += total(b'_');
    out[63] += total(b'$');
}

fn scan_small(out: &mut Buffer, text: &[u8], delta: i32) {
    static INDEX: [u8; 256] = {
        let mut table = [u8::MAX; 256];
        let mut i = 0;
        while i < CHAR_FREQ_COUNT {
            table[crate::NameMinifier::DEFAULT_TAIL[i] as usize] = i as u8;
            i += 1;
        }
        table
    };
    for &c in text {
        // Other characters add 0: a branch on the kind of character is hard to predict.
        let i = usize::from(INDEX[usize::from(c)]);
        out[i % CHAR_FREQ_COUNT] += delta * i32::from(i < CHAR_FREQ_COUNT);
    }
}
