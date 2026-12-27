use std::sync::Arc;

use bun_boringssl::cipher::{self, AES_BLOCK_SIZE, Aead, Block};

use crate::ErrorKind::Operation;
use crate::error::OrFail as _;
use crate::key::Material;
use crate::{Algorithm, Direction, Key, KeyType, Result, Secret, Source, max_output_len};

pub enum CipherParams<S> {
    /// AES-CBC and AES-CFB-8.
    Iv {
        iv: S,
    },
    Counter {
        counter: S,
        length: u8,
    },
    /// AES-GCM and ChaCha20-Poly1305.
    Aead {
        additional_data: Option<S>,
        iv: S,
        tag_length: Option<u8>,
    },
    Oaep {
        label: Option<S>,
    },
}

impl<S: Source> CipherParams<S> {
    pub fn copy(self) -> Result<CipherParams<Vec<u8>>> {
        Ok(match self {
            Self::Iv { iv } => CipherParams::Iv { iv: iv.copy()? },
            Self::Counter { counter, length } => CipherParams::Counter {
                counter: counter.copy()?,
                length,
            },
            Self::Aead {
                additional_data,
                iv,
                tag_length,
            } => CipherParams::Aead {
                additional_data: additional_data.map(S::copy).transpose()?,
                iv: iv.copy()?,
                tag_length,
            },
            Self::Oaep { label } => CipherParams::Oaep {
                label: label.map(S::copy).transpose()?,
            },
        })
    }
}

enum Mode {
    Iv(Block),
    Counter {
        block: Block,
        bits: u8,
    },
    Aead {
        iv: Vec<u8>,
        additional_data: Vec<u8>,
        tag_len: usize,
    },
    Oaep {
        label: Vec<u8>,
    },
}

/// An encryption or a decryption. The output takes the place of the input.
pub struct Cipher {
    key: Arc<Key>,
    direction: Direction,
    mode: Mode,
    input_len: usize,
}

impl Cipher {
    pub fn new(
        key: Arc<Key>,
        direction: Direction,
        params: CipherParams<impl Source>,
        input_len: usize,
    ) -> Result<Self> {
        let algorithm = key.attributes.algorithm;
        let mode = match params {
            CipherParams::Iv { iv } => match iv.copy()?.as_array() {
                Some(iv) => Mode::Iv(*iv),
                None => return Err(Operation.with("algorithm.iv must contain exactly 16 bytes")),
            },
            CipherParams::Counter { counter, length } => match (counter.copy()?.as_array(), length)
            {
                (Some(&block), bits @ 1..=128) => Mode::Counter { block, bits },
                _ => return Err(Operation.into()),
            },
            CipherParams::Aead {
                additional_data,
                iv,
                tag_length,
            } => {
                let is_gcm = algorithm == Algorithm::AesGcm;
                let tag_len = match tag_length.unwrap_or(128) {
                    128 => 16,
                    bits @ (32 | 64 | 96 | 104 | 112 | 120) if is_gcm => usize::from(bits / 8),
                    bits => {
                        let name = algorithm.name();
                        return Err(
                            Operation.with(format!("{bits} is not a valid {name} tag length"))
                        );
                    }
                };
                let iv = iv.copy()?;
                Operation.unless(
                    is_gcm || iv.len() == 12,
                    "algorithm.iv must contain exactly 12 bytes",
                )?;
                Operation.unless(direction == Direction::Encrypt || input_len >= tag_len, "")?;
                Mode::Aead {
                    iv,
                    additional_data: additional_data.copy()?,
                    tag_len,
                }
            }
            CipherParams::Oaep { label } => {
                key.check_kind(match direction {
                    Direction::Encrypt => KeyType::Public,
                    Direction::Decrypt => KeyType::Private,
                })?;
                Mode::Oaep {
                    label: label.copy()?,
                }
            }
        };
        Ok(Self {
            key,
            direction,
            mode,
            input_len,
        })
    }

    /// Of a buffer that has room for the input and for the output. `None` if that is too long.
    pub fn buffer_len(&self) -> Option<usize> {
        let len = match (&self.mode, &self.key.material) {
            _ if self.direction == Direction::Decrypt => self.input_len,
            (Mode::Iv(_), _) if self.key.attributes.algorithm == Algorithm::AesCbc => {
                (self.input_len + 1).next_multiple_of(AES_BLOCK_SIZE)
            }
            (Mode::Aead { tag_len, .. }, _) => self.input_len + tag_len,
            (_, Material::Rsa(_, key)) => self.input_len.max(key.max_output_len()),
            _ => self.input_len,
        };
        (len <= max_output_len()).then_some(len)
    }

    /// `buffer` starts with the input. Returns the length of the output.
    pub fn run(&self, buffer: &mut [u8]) -> Result<usize> {
        self.apply(buffer).or_fail()
    }

    fn apply(&self, buffer: &mut [u8]) -> Option<usize> {
        let (direction, len) = (self.direction, self.input_len);
        let input = buffer.get_mut(..len)?;
        match (
            self.key.attributes.algorithm,
            &self.key.material,
            &self.mode,
        ) {
            (Algorithm::AesCbc, Material::Bytes(key), Mode::Iv(iv)) => {
                cipher::aes_cbc(direction, key, iv, buffer, len)
            }
            (Algorithm::AesCfb8, Material::Bytes(key), Mode::Iv(iv)) => {
                cipher::aes_cfb8(direction, key, iv, input).map(|()| len)
            }
            (Algorithm::AesCtr, Material::Bytes(key), Mode::Counter { block, bits }) => {
                aes_ctr(key, u128::from_be_bytes(*block), *bits, input).map(|()| len)
            }
            (
                algorithm,
                Material::Bytes(key),
                Mode::Aead {
                    iv,
                    additional_data,
                    tag_len,
                },
            ) => {
                let aead = match algorithm {
                    Algorithm::AesGcm => Aead::aes_gcm(key, *tag_len),
                    Algorithm::ChaCha20Poly1305 => Aead::chacha20_poly1305(key, *tag_len),
                    _ => None,
                };
                aead?.apply(direction, iv, additional_data, buffer, len)
            }
            (Algorithm::RsaOaep, Material::Rsa(hash, key), Mode::Oaep { label }) => {
                let output = key.rsa_oaep(direction, hash.md(), label, input)?;
                buffer.get_mut(..output.len())?.copy_from_slice(&output);
                Some(output.len())
            }
            _ => None,
        }
    }
}

/// The low `bits` of `block` count, and wrap around. Fails if a value would come twice.
fn aes_ctr(key: &[u8], block: u128, bits: u8, data: &mut [u8]) -> Option<()> {
    let mask = u128::MAX >> (128 - bits);
    let increments = (data.len().saturating_sub(1) / AES_BLOCK_SIZE) as u128;
    let increments_before_wrapping = !block & mask;
    if increments <= increments_before_wrapping {
        return cipher::aes_ctr(key, block, data);
    }
    if increments > mask {
        return None;
    }
    let (head, tail) =
        data.split_at_mut_checked((increments_before_wrapping as usize + 1) * AES_BLOCK_SIZE)?;
    cipher::aes_ctr(key, block, head)?;
    cipher::aes_ctr(key, block & !mask, tail)
}

/// AES-KW.
pub fn key_wrap(key: &Key, direction: Direction, data: &[u8]) -> Result<Secret> {
    let max_input_len = match direction {
        Direction::Encrypt => max_output_len().saturating_sub(8),
        Direction::Decrypt => max_output_len() + 8,
    };
    Operation.unless(data.len() <= max_input_len, "")?;
    cipher::aes_key_wrap(direction, key.secret().or_fail()?, data).or_fail()
}
