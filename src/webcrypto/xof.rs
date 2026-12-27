//! TurboSHAKE and KangarooTwelve: RFC 9861.

use crate::ErrorKind::Operation;
use crate::error::{OrFail as _, check_max_len};
use crate::{Result, Secret, XofAlgorithm};

const ROUNDS: usize = 12;
const CHUNK_LEN: usize = 8192;
/// The limit of Node.js.
pub(crate) const MAX_CUSTOMIZATION_LEN: usize = 512;

pub struct Xof {
    pub algorithm: XofAlgorithm,
    /// In bits.
    pub output_length: u32,
    /// Of TurboSHAKE.
    pub domain_separation: Option<u8>,
    /// Of KangarooTwelve.
    pub customization: Vec<u8>,
}

impl XofAlgorithm {
    pub fn is_turbo_shake(self) -> bool {
        matches!(self, Self::TurboShake128 | Self::TurboShake256)
    }

    pub fn dictionary_name(self) -> &'static str {
        if self.is_turbo_shake() {
            "TurboShakeParams"
        } else {
            "KangarooTwelveParams"
        }
    }
}

impl Xof {
    pub fn check(&self) -> Result<()> {
        Operation.unless(
            self.domain_separation
                .is_none_or(|it| (0x01..=0x7f).contains(&it)),
            "TurboShakeParams.domainSeparation must be in range 0x01-0x7f",
        )?;
        let name = "KangarooTwelveParams.customization";
        check_max_len(&self.customization, name, MAX_CUSTOMIZATION_LEN)?;
        if self.output_length == 0 || !self.output_length.is_multiple_of(8) {
            let name = self.algorithm.dictionary_name();
            return Err(Operation.with(format!("Invalid {name} outputLength")));
        }
        Ok(())
    }

    pub fn digest(&self, message: &[u8]) -> Result<Secret> {
        let mut output = Secret::try_zeroed(self.output_length as usize / 8).or_fail()?;
        let capacity = match self.algorithm {
            XofAlgorithm::TurboShake128 | XofAlgorithm::Kt128 => 32,
            XofAlgorithm::TurboShake256 | XofAlgorithm::Kt256 => 64,
        };
        if self.algorithm.is_turbo_shake() {
            let mut sponge = Sponge::new(capacity);
            sponge.absorb(message);
            sponge.squeeze(self.domain_separation.unwrap_or(0x1f), &mut output);
        } else {
            kangaroo_twelve(capacity, message, &self.customization, &mut output);
        }
        Ok(output)
    }
}

/// It is not moved once it has absorbed anything, so that no copy is left to zero.
struct Sponge {
    state: [u64; 25],
    rate: usize,
    offset: usize,
}

impl Sponge {
    /// `capacity` is in bytes.
    fn new(capacity: usize) -> Self {
        Self {
            state: [0; _],
            rate: 200 - capacity,
            offset: 0,
        }
    }

    fn xor_byte(&mut self, offset: usize, byte: u8) {
        self.state[offset / 8] ^= u64::from(byte) << (8 * (offset % 8));
    }

    #[inline(never)]
    fn permute(&mut self) {
        keccak::p1600(&mut self.state, ROUNDS);
    }

    fn absorb(&mut self, mut input: &[u8]) {
        while let [byte, rest @ ..] = input {
            match input.split_first_chunk() {
                Some((lane, rest)) if self.offset.is_multiple_of(8) => {
                    self.state[self.offset / 8] ^= u64::from_le_bytes(*lane);
                    (self.offset, input) = (self.offset + 8, rest);
                }
                _ => {
                    self.xor_byte(self.offset, *byte);
                    (self.offset, input) = (self.offset + 1, rest);
                }
            }
            if self.offset == self.rate {
                self.permute();
                self.offset = 0;
            }
        }
    }

    /// Takes the next chunk from the front of `parts`, which are one string together.
    fn absorb_chunk(&mut self, parts: &mut [&[u8]]) {
        let mut room = CHUNK_LEN;
        for part in parts {
            let (head, rest) = part.split_at(part.len().min(room));
            self.absorb(head);
            (room, *part) = (room - head.len(), rest);
        }
    }

    fn squeeze(&mut self, domain_separation: u8, output: &mut [u8]) {
        self.xor_byte(self.offset, domain_separation);
        self.xor_byte(self.rate - 1, 0x80);
        for block in output.chunks_mut(self.rate) {
            self.permute();
            for (bytes, lane) in block.chunks_mut(8).zip(&self.state) {
                bytes.copy_from_slice(&lane.to_le_bytes()[..bytes.len()]);
            }
        }
    }
}

impl Drop for Sponge {
    fn drop(&mut self) {
        bun_core::secure_zero(bun_core::cast_slice_mut(&mut self.state));
    }
}

/// Big-endian without leading zeros, and then how many bytes that is.
fn length_encode(number: usize, storage: &mut [u8; 9]) -> &[u8] {
    let zeros = (number as u64).leading_zeros() as usize / 8;
    storage[..8].copy_from_slice(&(number as u64).to_be_bytes());
    storage[8] = 8 - zeros as u8;
    &storage[zeros..]
}

/// <https://www.rfc-editor.org/rfc/rfc9861#section-3.2>
fn kangaroo_twelve(capacity: usize, message: &[u8], customization: &[u8], output: &mut [u8]) {
    let mut storage = [0; _];
    let mut parts = [
        message,
        customization,
        length_encode(customization.len(), &mut storage),
    ];
    let leaves = (parts.iter().map(|it| it.len()).sum::<usize>() - 1) / CHUNK_LEN;
    let mut root = Sponge::new(capacity);
    root.absorb_chunk(&mut parts);
    if leaves == 0 {
        return root.squeeze(0x07, output);
    }
    root.absorb(&[0x03, 0, 0, 0, 0, 0, 0, 0]);
    let chaining_value = &mut [0; 64][..capacity];
    for _ in 0..leaves {
        let mut leaf = Sponge::new(capacity);
        leaf.absorb_chunk(&mut parts);
        leaf.squeeze(0x0b, chaining_value);
        root.absorb(chaining_value);
    }
    root.absorb(length_encode(leaves, &mut [0; _]));
    root.absorb(&[0xff, 0xff]);
    root.squeeze(0x06, output);
}
