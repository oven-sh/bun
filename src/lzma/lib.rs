//! The .xz, .lzma and .lz formats. Derived from liblzma (LICENSE.md), whose output it reproduces, and whose numbers it uses.
#![forbid(unsafe_code)]

mod check;
mod compressor;
mod converter;
mod decoder;
mod decompressor;
mod encoder;
mod filter;
mod matches;
mod model;
mod parser;
mod xz;

pub use compressor::Compressor;
pub use decompressor::Decompressor;
pub use filter::Filter;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    UnsupportedCheck = 3,
    Memory = 5,
    MemoryLimit,
    Format,
    Options,
    Data,
    NoProgress,
    Misuse,
}

pub type Result<T> = core::result::Result<T, Error>;

fn require(condition: bool, error: Error) -> Result<()> {
    condition.then_some(()).ok_or(error)
}

/// Makes `vec` at least `len` long.
fn grow<T: Default>(vec: &mut Vec<T>, len: usize) -> Result<()> {
    if let Some(more @ 1..) = len.checked_sub(vec.len()) {
        vec.try_reserve(more).map_err(|_| Error::Memory)?;
        vec.resize_with(len, T::default);
    }
    Ok(())
}

/// Moves what fits, and returns how much that is.
fn transfer(input: &mut &[u8], output: &mut [u8]) -> usize {
    let (moved, rest) = input.split_at(input.len().min(output.len()));
    output[..moved.len()].copy_from_slice(moved);
    *input = rest;
    moved.len()
}

fn little_endian(bytes: &[u8]) -> u64 {
    (bytes.iter().rev()).fold(0, |value, &byte| (value << 8) | u64::from(byte))
}
