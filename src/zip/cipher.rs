//! The encryption of PKZIP (6.1), and that of WinZip: https://www.winzip.com/en/support/aes-encryption/

use bun_alloc::AllocError;
use bun_boringssl_sys::{Aes, EVP_sha1, constant_time_eq, pbkdf2_hmac};
use bun_sha_hmac::sha::hashers::SHA1;

use crate::Problem;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Encryption {
    /// With the right password, the header ends with one of the two.
    Traditional {
        check: [u8; 2],
    },
    Aes {
        key_len: u8,
        has_crc32: bool,
    },
}

const VERIFIER_LEN: usize = 2;
pub(crate) const CODE_LEN: usize = 10;
const MAX_KEY_LEN: usize = 32;

impl Encryption {
    /// What it puts in front of the compressed bytes.
    pub(crate) fn header_len(self) -> usize {
        match self {
            Self::Traditional { .. } => 12,
            Self::Aes { key_len, .. } => usize::from(key_len) / 2 + VERIFIER_LEN,
        }
    }

    /// And behind them.
    pub(crate) fn code_len(self) -> usize {
        match self {
            Self::Traditional { .. } => 0,
            Self::Aes { .. } => CODE_LEN,
        }
    }
}

#[expect(clippy::large_enum_variant, reason = "there is one for each reader")]
pub(crate) enum Cipher {
    Traditional(Keys),
    Aes(Counter),
}

impl Cipher {
    #[optimize(size)]
    pub(crate) fn new(
        encryption: Encryption,
        password: &[u8],
        header: &mut [u8],
    ) -> Result<Self, Problem> {
        match encryption {
            Encryption::Traditional { check } => {
                let mut keys = Keys([0x1234_5678, 0x2345_6789, 0x3456_7890]);
                password.iter().for_each(|&byte| keys.update(byte));
                keys.decrypt(header);
                (header.last().is_some_and(|last| check.contains(last)))
                    .then_some(Self::Traditional(keys))
                    .ok_or(Problem::WrongPassword)
            }
            Encryption::Aes { key_len, .. } => {
                Counter::new(key_len.into(), password, header).map(Self::Aes)
            }
        }
    }

    /// Each byte once, and in order.
    pub(crate) fn decrypt(&mut self, bytes: &mut [u8]) {
        match self {
            Self::Traditional(keys) => keys.decrypt(bytes),
            Self::Aes(counter) => counter.decrypt(bytes),
        }
    }
}

pub(crate) struct Keys([u32; 3]);

static CRC32_TABLE: [u32; 256] = {
    let (mut table, mut byte) = ([0; 256], 0);
    let mut rest = table.as_mut_slice();
    while let [entry, others @ ..] = rest {
        let (mut value, mut bit) = (byte, 0);
        while bit < 8 {
            value = (value >> 1) ^ (value % 2 * 0xedb8_8320);
            bit += 1;
        }
        *entry = value;
        (rest, byte) = (others, byte + 1);
    }
    table
};

#[expect(clippy::indexing_slicing, reason = "it has an entry for each byte")]
fn crc32(crc: u32, byte: u8) -> u32 {
    CRC32_TABLE[usize::from(crc as u8 ^ byte)] ^ (crc >> 8)
}

impl Keys {
    fn update(&mut self, byte: u8) {
        let [first, second, third] = &mut self.0;
        *first = crc32(*first, byte);
        *second = (second.wrapping_add(*first & 0xff))
            .wrapping_mul(134_775_813)
            .wrapping_add(1);
        *third = crc32(*third, (*second >> 24) as u8);
    }

    fn decrypt(&mut self, bytes: &mut [u8]) {
        let mut keys = Self(self.0);
        for byte in bytes {
            let low = keys.0[2] as u16 | 2;
            *byte ^= (low.wrapping_mul(low ^ 1) >> 8) as u8;
            keys.update(*byte);
        }
        *self = keys;
    }
}

fn xor(bytes: &mut [u8], with: &[u8]) {
    core::iter::zip(bytes, with).for_each(|(byte, with)| *byte ^= with);
}

/// RFC 2104
struct Hmac {
    inner: SHA1,
    outer: SHA1,
}

impl Hmac {
    /// `key` is no longer than a block.
    fn new(key: &[u8]) -> Self {
        let [inner, outer] = [0x36, 0x5c].map(|pad| {
            let (mut block, mut hash) = ([pad; 64], SHA1::init());
            xor(&mut block, key);
            hash.update(&block);
            hash
        });
        Self { inner, outer }
    }

    fn finish(mut self) -> [u8; SHA1::DIGEST] {
        let mut digest = [0; SHA1::DIGEST];
        self.inner.r#final(&mut digest);
        self.outer.update(&digest);
        self.outer.r#final(&mut digest);
        digest
    }
}

/// It is little-endian, unlike that of BoringSSL.
pub(crate) struct Counter {
    key: Aes,
    hmac: Hmac,
    count: u64,
    last: [u8; 16],
    /// Of `last`
    used: usize,
}

impl Counter {
    #[optimize(size)]
    fn new(key_len: usize, password: &[u8], header: &[u8]) -> Result<Self, Problem> {
        const ITERATIONS: u32 = 1000;
        let (salt, verifier) = header.split_at(header.len().saturating_sub(VERIFIER_LEN));
        let mut derived = [0; 2 * MAX_KEY_LEN + VERIFIER_LEN];
        let derived = derived.get_mut(..2 * key_len + VERIFIER_LEN);
        let derived = derived.filter(|_| matches!(key_len, 16 | 24 | 32));
        let derived = derived.ok_or(Problem::UnknownEncryption)?;
        if !pbkdf2_hmac(password, salt, ITERATIONS, EVP_sha1(), derived) {
            return Err(AllocError.into());
        }
        let (key, rest) = derived.split_at(key_len);
        let (hmac_key, expected) = rest.split_at(key_len);
        if expected != verifier {
            return Err(Problem::WrongPassword);
        }
        Ok(Self {
            key: Aes::new(key).ok_or(AllocError)?,
            hmac: Hmac::new(hmac_key),
            count: 0,
            last: [0; 16],
            used: 16,
        })
    }

    fn decrypt(&mut self, bytes: &mut [u8]) {
        /// On x64, BoringSSL works on 8 side by side.
        const BLOCKS: usize = 32;
        self.hmac.inner.update(bytes);
        let unused = self.last.split_at(self.used).1;
        let (start, rest) = bytes.split_at_mut(unused.len().min(bytes.len()));
        xor(start, unused);
        self.used += start.len();
        let [mut counts, mut stream] = [[[0; 16]; BLOCKS]; 2];
        for part in rest.chunks_mut(16 * BLOCKS) {
            let counts = counts.split_at_mut(part.len().div_ceil(16)).0;
            let stream = stream.split_at_mut(counts.len()).0;
            counts.fill_with(|| {
                self.count += 1;
                u128::from(self.count).to_le_bytes()
            });
            self.key.encrypt(counts, stream);
            xor(part, stream.as_flattened());
            if let [whole @ .., last] = stream {
                (self.last, self.used) = (*last, part.len() - size_of_val(whole));
            }
        }
    }

    /// `rest` is what has not been decrypted, and the authentication code.
    #[optimize(size)]
    pub(crate) fn finish(mut self, rest: &[u8]) -> Result<(), Problem> {
        let (rest, code) = rest.split_at(rest.len().saturating_sub(CODE_LEN));
        self.hmac.inner.update(rest);
        constant_time_eq(self.hmac.finish().split_at(CODE_LEN).0, code)
            .then_some(())
            .ok_or(Problem::WrongAuthenticationCode)
    }
}
