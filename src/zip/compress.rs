//! Compresses the contents of an entry.

use bun_deflate::{Format, Level, Output};
use bun_zstd::{EndDirective, Status};

use crate::Problem;
use crate::format::method;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Compression {
    Store,
    Deflate(Level),
    Zstd(i32),
}

impl Compression {
    pub fn method(self) -> u16 {
        match self {
            Self::Store => method::STORE,
            Self::Deflate(_) => method::DEFLATE,
            Self::Zstd(_) => method::ZSTD,
        }
    }
}

/// Longer contents are deflated in parts that do not refer to each other, which costs less than half a percent.
pub const PART_LEN: usize = 1 << 20;

/// What neither the contents nor the compressed bytes exceed.
pub fn size_limit(size: u64) -> u64 {
    size.saturating_add(size / 128).saturating_add(1024)
}

/// Of the contents of an entry, or of a part of them.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Sum {
    pub crc32: u32,
    pub size: u64,
}

/// In GF(2) modulo the polynomial of CRC-32. The highest bit is x⁰.
const fn multiply(a: u32, mut b: u32) -> u32 {
    let (mut product, mut bit) = (0, 1 << 31);
    while bit != 0 {
        if a & bit != 0 {
            product ^= b;
        }
        b = (b >> 1) ^ ((b & 1) * 0xEDB8_8320);
        bit >>= 1;
    }
    product
}

impl Sum {
    pub fn of(bytes: &[u8]) -> Self {
        Self {
            crc32: bun_highway::crc32(0, bytes),
            size: bytes.len() as u64,
        }
    }

    /// With `next` behind it.
    pub fn and(self, next: Self) -> Self {
        // A byte moves all that is in front of it up by x⁸.
        let (mut crc32, mut power, mut bytes) = (self.crc32, 1 << (31 - 8), next.size);
        while bytes != 0 {
            if bytes & 1 != 0 {
                crc32 = multiply(crc32, power);
            }
            (power, bytes) = (multiply(power, power), bytes >> 1);
        }
        Self {
            crc32: crc32 ^ next.crc32,
            size: self.size + next.size,
        }
    }
}

fn of_deflate(error: bun_deflate::Error) -> Problem {
    match error {
        bun_deflate::Error::Alloc(refused) => refused.into(),
        _ => Problem::Compress,
    }
}

fn of_zstd(error: bun_zstd::Error) -> Problem {
    match error {
        bun_zstd::Error::MemoryAllocation => bun_alloc::AllocError.into(),
        _ => Problem::Compress,
    }
}

/// Memory that is kept from one input to the next.
#[derive(Default)]
pub struct Compressor(bun_deflate::Compressor);

impl Compressor {
    fn deflate(
        &mut self,
        input: &[u8],
        format: Format,
        level: Level,
        vec: &mut Vec<u8>,
    ) -> Result<(), Problem> {
        let limit = bun_deflate::compress_bound(input.len(), format);
        vec.try_reserve(limit)?;
        let output = Output::Vec { vec, limit };
        let written = self.0.compress(input, format, level, output);
        written.map(drop).map_err(of_deflate)
    }

    /// Returns the method. With [`method::STORE`], which is taken if nothing is gained, `out` stays as it is.
    pub fn whole(
        &mut self,
        input: &[u8],
        compression: Compression,
        out: &mut Vec<u8>,
    ) -> Result<u16, Problem> {
        let start = out.len();
        match compression {
            Compression::Store => return Ok(method::STORE),
            Compression::Deflate(level) => self.deflate(input, Format::Raw, level, out)?,
            Compression::Zstd(level) => {
                bun_zstd::compress_append(out, input, level).map_err(of_zstd)?;
            }
        }
        if out.len() - start < input.len() {
            return Ok(compression.method());
        }
        out.truncate(start);
        Ok(method::STORE)
    }

    /// One after the other, they are a DEFLATE stream.
    pub fn part(
        &mut self,
        input: &[u8],
        level: Level,
        is_last: bool,
        out: &mut Vec<u8>,
    ) -> Result<(), Problem> {
        let format = match is_last {
            true => Format::Raw,
            false => Format::RawPart,
        };
        self.deflate(input, format, level, out)
    }
}

/// One frame however long it gets, as Python reads no second one.
pub struct ZstdStream(bun_zstd::Encoder);

impl ZstdStream {
    /// To know `len` saves memory, on both sides.
    pub fn new(level: i32, len: Option<u64>) -> Self {
        const ZSTD_C_WINDOW_LOG: u32 = 101;
        let mut encoder = bun_zstd::Encoder::new(level);
        // It only refuses these in the middle of a frame.
        let _ = encoder.set_pledged_len(len);
        if level > 19 {
            // The 8 MiB of level 19, and of RFC 8878, 3.1.1.1.2. Each thread would take up to 768 MiB otherwise.
            let _ = encoder.set_parameter(ZSTD_C_WINDOW_LOG, 23);
        }
        Self(encoder)
    }

    fn step(
        &mut self,
        mut input: &[u8],
        directive: EndDirective,
        out: &mut Vec<u8>,
    ) -> Result<(), Problem> {
        const ROOM: usize = 128 * 1024;
        loop {
            out.try_reserve(ROOM)?;
            let mut output = bun_zstd::Output::spare_capacity(out, ROOM);
            let (used, status) = self.0.step(input, &mut output, directive);
            if status.map_err(of_zstd)? == Status::Complete {
                return Ok(());
            }
            input = input.split_at(used).1;
        }
    }

    pub fn write(&mut self, input: &[u8], out: &mut Vec<u8>) -> Result<(), Problem> {
        self.step(input, EndDirective::Continue, out)
    }

    pub fn finish(&mut self, out: &mut Vec<u8>) -> Result<(), Problem> {
        self.step(&[], EndDirective::End, out)
    }
}
