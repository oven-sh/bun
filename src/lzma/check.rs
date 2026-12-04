use bun_highway::checksums::crc32;
use bun_sha_hmac::SHA256;

pub(crate) const NONE: u32 = 0;
pub(crate) const CRC32: u32 = 1;
const CRC64: u32 = 4;
const SHA_256: u32 = 10;
pub(crate) const MAX_ID: u32 = 15;

/// `[n][byte]` is the state after `byte` and `zeros + n` zeros.
const fn crc64_tables(zeros: usize) -> [[u64; 256]; 8] {
    let mut tables = [[0; 256]; 8];
    let mut byte = 0;
    while byte < 256 {
        let (mut state, mut bits) = (byte as u64, 0);
        while bits < 8 * (zeros + 8) {
            state = (state >> 1) ^ ((state & 1) * 0xc96c_5795_d787_0f42);
            tables[(bits / 8).saturating_sub(zeros)][byte] = state;
            bits += 1;
        }
        byte += 1;
    }
    tables
}

#[inline(always)]
fn look_up(tables: &[[u64; 256]; 8], state: u64, word: [u8; 8]) -> u64 {
    let bytes = (state ^ u64::from_le_bytes(word)).to_be_bytes();
    (bytes.iter().zip(tables)).fold(0, |state, (&byte, table)| state ^ table[usize::from(byte)])
}

/// Every fourth word goes into the same state, so that four do not wait for each other.
fn crc64(crc: u64, bytes: &[u8]) -> u64 {
    static NEAR: [[u64; 256]; 8] = crc64_tables(0);
    static FAR: [[u64; 256]; 8] = crc64_tables(24);
    let (mut state, (blocks, rest)) = (!crc, bytes.as_chunks::<32>());
    if let Some((last, blocks)) = blocks.split_last() {
        let mut states = [state, 0, 0, 0];
        for block in blocks {
            for (state, &word) in states.iter_mut().zip(block.as_chunks().0) {
                *state = look_up(&FAR, *state, word);
            }
        }
        let words = states.iter().zip(last.as_chunks().0);
        state = words.fold(0, |state, (braid, &word)| {
            look_up(&NEAR, state ^ braid, word)
        });
    }
    !(rest.iter()).fold(state, |state, &byte| {
        (state >> 8) ^ NEAR[0][usize::from(state as u8 ^ byte)]
    })
}

pub(crate) fn is_supported(id: u32) -> bool {
    matches!(id, NONE | CRC32 | CRC64 | SHA_256)
}

pub(crate) fn len(id: u32) -> usize {
    id.checked_sub(1).map_or(0, |id| 4 << (id / 3))
}

pub(crate) enum Check {
    None,
    Crc32(u32),
    Crc64(u64),
    Sha256(Box<SHA256>),
}

impl Check {
    pub(crate) fn new(id: u32) -> Self {
        match id {
            CRC32 => Self::Crc32(0),
            CRC64 => Self::Crc64(0),
            SHA_256 => Self::Sha256(Box::new(SHA256::init())),
            _ => Self::None,
        }
    }

    pub(crate) fn update(&mut self, bytes: &[u8]) {
        match self {
            Self::None => {}
            Self::Crc32(crc) => *crc = crc32(*crc, bytes),
            Self::Crc64(crc) => *crc = crc64(*crc, bytes),
            Self::Sha256(hasher) => hasher.update(bytes),
        }
    }

    pub(crate) fn finish(&mut self) -> Vec<u8> {
        match self {
            Self::None => Vec::new(),
            Self::Crc32(crc) => crc.to_le_bytes().into(),
            Self::Crc64(crc) => crc.to_le_bytes().into(),
            Self::Sha256(hasher) => {
                let mut digest = [0; 32];
                hasher.r#final(&mut digest);
                digest.into()
            }
        }
    }
}
