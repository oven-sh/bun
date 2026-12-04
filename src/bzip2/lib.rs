//! The bzip2 format.
#![forbid(unsafe_code)]

mod decoder;
mod encoder;
mod suffix_array;

pub use decoder::Decoder;
pub use encoder::Encoder;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Damaged;

const BLOCK_MAGIC: [u32; 2] = [0x314159, 0x265359];
const END_MAGIC: [u32; 2] = [0x177245, 0x385090];
const GROUP_LEN: usize = 50;
const MAX_SYMBOLS: usize = 258;
const MAX_TABLES: usize = 6;

const CRC_TABLE: [u32; 256] = {
    let mut table = [0; 256];
    let mut i = 0;
    while i < 256 * 8 {
        let crc = if i % 8 == 0 {
            (i as u32 / 8) << 24
        } else {
            table[i / 8]
        };
        table[i / 8] = (crc << 1) ^ ((crc >> 31) * 0x04c11db7);
        i += 1;
    }
    table
};

#[inline]
fn update_crc(crc: u32, byte: u8) -> u32 {
    (crc << 8) ^ CRC_TABLE[usize::from((crc >> 24) as u8 ^ byte)]
}

#[inline]
fn move_to_front(list: &mut [u8], index: usize) -> u8 {
    let value = list[index];
    list.copy_within(..index, 1);
    list[0] = value;
    value
}
