//! The parts of an .xz file around the compressed data.

use bun_highway::checksums::crc32;

use crate::{Error, Filter, Result, little_endian, require};

pub(crate) const MAGIC: &[u8] = b"\xfd7zXZ\0";
pub(crate) const FIRST_RESERVED_ID: u64 = 1 << 62;

fn put_number(out: &mut Vec<u8>, mut number: u64) {
    while number >= 0x80 {
        out.push(number as u8 | 0x80);
        number >>= 7;
    }
    out.push(number as u8);
}

fn take_number(bytes: &mut &[u8]) -> Result<u64> {
    let mut number = 0;
    for shift in (0..63).step_by(7) {
        let byte = *bytes.split_off_first().ok_or(Error::Data)?;
        number |= u64::from(byte & 0x7f) << shift;
        if byte < 0x80 {
            return require(byte != 0 || shift == 0, Error::Data).map(|()| number);
        }
    }
    Err(Error::Data)
}

fn padded_and_checked(mut bytes: Vec<u8>) -> Vec<u8> {
    bytes.resize(bytes.len().next_multiple_of(4), 0);
    bytes.extend(crc32(0, &bytes).to_le_bytes());
    bytes
}

fn verify(bytes: &[u8], crc: &[u8]) -> Result<()> {
    require(
        u64::from(crc32(0, bytes)) == little_endian(crc),
        Error::Data,
    )
}

fn check_in(flags: &[u8]) -> Result<u32> {
    match *flags {
        [0, check @ ..16] => Ok(check.into()),
        _ => Err(Error::Options),
    }
}

pub(crate) fn header(check: u32) -> Vec<u8> {
    let flags = [0, check as u8];
    [MAGIC, &flags, &crc32(0, &flags).to_le_bytes()].concat()
}

/// Returns the kind of check.
pub(crate) fn read_header(bytes: &[u8]) -> Result<u32> {
    let (flags, crc) = bytes.strip_prefix(MAGIC).ok_or(Error::Format)?.split_at(2);
    verify(flags, crc)?;
    check_in(flags)
}

pub(crate) fn footer(check: u32, index_len: usize) -> Vec<u8> {
    let fields = [
        &(index_len as u32 / 4 - 1).to_le_bytes()[..],
        &[0, check as u8],
    ]
    .concat();
    [&crc32(0, &fields).to_le_bytes()[..], &fields, b"YZ"].concat()
}

pub(crate) fn read_footer(bytes: &[u8], check: u32, index_len: usize) -> Result<()> {
    let (crc, fields) = bytes.strip_suffix(b"YZ").ok_or(Error::Data)?.split_at(4);
    verify(fields, crc)?;
    check_in(&fields[4..])?;
    require(bytes == footer(check, index_len), Error::Data)
}

pub(crate) fn block_header(filters: &[Filter]) -> Result<Vec<u8>> {
    let mut header = vec![0, filters.len() as u8 - 1];
    for filter in filters {
        let properties = filter.properties()?;
        header.extend([filter.id as u8, properties.len() as u8]);
        header.extend(properties);
    }
    header[0] = header.len().div_ceil(4) as u8;
    Ok(padded_and_checked(header))
}

/// Returns the lengths, compressed and not, and the filters.
pub(crate) fn read_block_header(bytes: &[u8]) -> Result<([Option<u64>; 2], Vec<Filter>)> {
    let (fields, crc) = bytes.split_at(bytes.len() - 4);
    let (flags, mut rest) = (fields[1], &fields[2..]);
    verify(fields, crc)?;
    require(flags & 0x3c == 0, Error::Options)?;
    let [compressed, uncompressed] =
        [0x40, 0x80].map(|flag| (flags & flag != 0).then(|| take_number(&mut rest)));
    let lens = [compressed.transpose()?, uncompressed.transpose()?];
    require(lens[0] != Some(0), Error::Data)?;
    let mut filters = Vec::new();
    for _ in 0..=flags & 3 {
        let (id, len) = (take_number(&mut rest)?, take_number(&mut rest)?);
        let properties = rest
            .split_off(..len as usize)
            .filter(|_| id < FIRST_RESERVED_ID);
        filters.push(Filter::from_properties(id, properties.ok_or(Error::Data)?)?);
    }
    require(rest.iter().all(|&byte| byte == 0), Error::Options).map(|()| (lens, filters))
}

#[derive(Default)]
pub(crate) struct Index {
    count: u64,
    records: Vec<u8>,
}

impl Index {
    pub(crate) fn add(&mut self, unpadded_len: u64, uncompressed_len: u64) {
        self.count += 1;
        put_number(&mut self.records, unpadded_len);
        put_number(&mut self.records, uncompressed_len);
    }

    pub(crate) fn to_bytes(&self) -> Vec<u8> {
        let mut bytes = vec![0];
        put_number(&mut bytes, self.count);
        bytes.extend_from_slice(&self.records);
        padded_and_checked(bytes)
    }
}
