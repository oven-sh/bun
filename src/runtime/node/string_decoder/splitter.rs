//! Cuts a stream of bytes where a sequence ends: a UTF-8 character, a UTF-16 unit or pair, or three bytes for base64.

use bun_core::strings;

use super::{Encoding, Incomplete};

/// A sequence that began in an earlier chunk.
#[derive(Clone, Copy, Default)]
pub(super) struct Head {
    bytes: [u8; 4],
    len: u8,
}

impl core::ops::Deref for Head {
    type Target = [u8];
    #[inline]
    fn deref(&self) -> &[u8] {
        &self.bytes[..usize::from(self.len)]
    }
}

/// Between two chunks either `0 < held < total <= 4`, or both are 0.
#[derive(Clone, Copy)]
pub(super) struct Splitter {
    /// Little-endian. Never cleared, because `lastChar` shows what earlier sequences left behind.
    bytes: u32,
    held: u8,
    total: u8,
    encoding: Encoding,
}

impl Splitter {
    pub(super) fn new(encoding: Encoding) -> Self {
        Self {
            bytes: 0,
            held: 0,
            total: 0,
            encoding,
        }
    }

    pub(super) fn encoding(self) -> Encoding {
        self.encoding
    }

    pub(super) fn last_char(self) -> [u8; 4] {
        self.bytes.to_le_bytes()
    }

    pub(super) fn missing(self) -> u8 {
        self.total - self.held
    }

    pub(super) fn total(self) -> u8 {
        self.total
    }

    /// What is ready to be decoded, in two parts that do not depend on each other.
    #[inline(always)]
    pub(super) fn split<'c>(
        &mut self,
        mut chunk: &'c [u8],
        incomplete: Incomplete,
    ) -> (Head, &'c [u8]) {
        while self.held < self.total {
            match *chunk {
                [] if incomplete == Incomplete::Hold => return (Head::default(), chunk),
                [byte, ref rest @ ..]
                    if self.encoding != Encoding::Utf8 || is_continuation(byte) =>
                {
                    self.hold(byte);
                    chunk = rest;
                }
                _ => break,
            }
        }
        let head = self.release();
        let Some(Tail { len, total }) = Tail::of(self.encoding, chunk) else {
            return (head, chunk);
        };
        let (body, tail) = chunk.split_at(chunk.len() - len);
        self.total = total;
        for &byte in tail {
            self.hold(byte);
        }
        if incomplete == Incomplete::Hold {
            return (head, body);
        }
        self.release();
        (head, chunk)
    }

    fn hold(&mut self, byte: u8) {
        let shift = 8 * self.held;
        self.bytes = (self.bytes & !(0xFF << shift)) | (u32::from(byte) << shift);
        self.held += 1;
    }

    fn release(&mut self) -> Head {
        self.total = 0;
        Head {
            bytes: self.last_char(),
            len: core::mem::take(&mut self.held),
        }
    }
}

/// The last `len` bytes of a chunk, which begin a sequence of `total`.
pub(super) struct Tail {
    pub(super) len: usize,
    total: u8,
}

impl Tail {
    #[inline(always)]
    pub(super) fn of(encoding: Encoding, chunk: &[u8]) -> Option<Self> {
        let (len, total) = match encoding {
            // As in Node, only the high bits count: 0xC0, 0xC1 and 0xF5..=0xF7 are waited for too.
            Encoding::Utf8 => match *chunk {
                [.., 0x00..=0x7F] => return None,
                [.., 0xC0..=0xDF] => (1, 2),
                [.., 0xE0..=0xEF] => (1, 3),
                [.., 0xF0..=0xF7] => (1, 4),
                [.., 0xE0..=0xEF, 0x80..=0xBF] => (2, 3),
                [.., 0xF0..=0xF7, 0x80..=0xBF] => (2, 4),
                [.., 0xF0..=0xF7, 0x80..=0xBF, 0x80..=0xBF] => (3, 4),
                _ => return None,
            },
            Encoding::Utf16le => match chunk.as_chunks() {
                (_, [_]) => (1, 2),
                (&[.., last], _) if strings::u16_is_lead(u16::from_le_bytes(last)) => (2, 4),
                _ => return None,
            },
            Encoding::Base64 | Encoding::Base64url => match chunk.len() % 3 {
                0 => return None,
                len => (len, 3),
            },
            Encoding::Latin1 | Encoding::Ascii | Encoding::Hex => return None,
        };
        Some(Self { len, total })
    }
}

fn is_continuation(byte: u8) -> bool {
    byte & 0xC0 == 0x80
}
