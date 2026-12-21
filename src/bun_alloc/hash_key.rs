use std::sync::LazyLock;

use crate::mimalloc::random_words;

/// For tables in memory only: the key differs in each process.
#[inline]
pub fn hash_with_process_key(bytes: &[u8]) -> u64 {
    static KEY: LazyLock<HashKey> = LazyLock::new(HashKey::random);
    KEY.hash(bytes)
}

/// A random key for hashes of bytes. For two inputs of up to 4 KB that differ, fewer than one key in 2^50 gives one hash.
///
/// That comes from two known families. NH makes 128 bits of each chunk: the sum of the products of pairs of words, each
/// with its part of the key added. Multiply-shift makes 64 bits of those and of what came before, at first the length.
pub(crate) struct HashKey {
    words: [[u64; 2]; CHUNK / 16],
    factors: [u128; 3],
}

const CHUNK: usize = 256;

impl HashKey {
    pub(crate) fn random() -> Self {
        let words: [u64; CHUNK / 8] = random_words();
        let factors: [u64; 6] = random_words();
        Self {
            words: core::array::from_fn(|i| [words[2 * i], words[2 * i + 1]]),
            factors: core::array::from_fn(|i| {
                u128::from(factors[2 * i]) | u128::from(factors[2 * i + 1]) << 64
            }),
        }
    }

    #[inline(never)]
    pub(crate) fn hash(&self, bytes: &[u8]) -> u64 {
        let length = bytes.len() as u64;
        // The length tells what two words share that overlap.
        let sum = match bytes.len() {
            // Nearly every path.
            16..=CHUNK => self.sum(bytes),
            0..16 => self.sum_of_few(bytes),
            _ => return self.hash_chunks(length, bytes),
        };
        self.mix(length, sum)
    }

    /// For less than 16 bytes.
    #[inline(always)]
    fn sum_of_few(&self, bytes: &[u8]) -> u128 {
        match bytes {
            [] => 0,
            &[first, .., last] if bytes.len() < 4 => {
                let middle = bytes[bytes.len() / 2];
                self.product(
                    0,
                    u64::from_le_bytes([first, middle, last, 0, 0, 0, 0, 0]),
                    0,
                )
            }
            &[only] => self.product(0, u64::from(only), 0),
            _ if bytes.len() < 8 => {
                let low = u32::from_le_bytes(*bytes.first_chunk().expect("4 bytes"));
                let high = u32::from_le_bytes(*bytes.last_chunk().expect("4 bytes"));
                self.product(0, u64::from(low), u64::from(high))
            }
            _ => {
                let low = u64::from_le_bytes(*bytes.first_chunk().expect("8 bytes"));
                let high = u64::from_le_bytes(*bytes.last_chunk().expect("8 bytes"));
                self.product(0, low, high)
            }
        }
    }

    #[cold]
    #[inline(never)]
    fn hash_chunks(&self, length: u64, bytes: &[u8]) -> u64 {
        // The last chunk is filled up with what the one before it has there.
        let mut padded = [0; CHUNK];
        (bytes.chunks(CHUNK)).fold(length, |state, chunk| {
            let (start, _) = padded.split_at_mut(chunk.len());
            start.copy_from_slice(chunk);
            self.mix(state, self.sum(&padded))
        })
    }

    /// For 16 to `CHUNK` bytes.
    #[inline(always)]
    fn sum(&self, bytes: &[u8]) -> u128 {
        let (blocks, rest) = bytes.as_chunks::<16>();
        let words = |block: &[u8; 16]| {
            let block = u128::from_le_bytes(*block);
            [block as u64, (block >> 64) as u64]
        };
        let mut sum = 0u128;
        for (i, block) in blocks.iter().enumerate().take(CHUNK / 16) {
            let [low, high] = words(block);
            sum = sum.wrapping_add(self.product(i, low, high));
        }
        match bytes.last_chunk::<16>() {
            Some(last) if !rest.is_empty() => {
                let [low, high] = words(last);
                sum.wrapping_add(self.product(blocks.len() % (CHUNK / 16), low, high))
            }
            _ => sum,
        }
    }

    #[inline(always)]
    fn product(&self, i: usize, low: u64, high: u64) -> u128 {
        let [a, b] = self.words[i];
        u128::from(low.wrapping_add(a)) * u128::from(high.wrapping_add(b))
    }

    #[inline(always)]
    fn mix(&self, state: u64, sum: u128) -> u64 {
        let [a, b, c] = self.factors;
        let mixed = (u128::from(state).wrapping_mul(a))
            .wrapping_add(u128::from(sum as u64).wrapping_mul(b))
            .wrapping_add((sum >> 64).wrapping_mul(c));
        (mixed >> 64) as u64
    }
}
