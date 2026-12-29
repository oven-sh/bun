//! What RFC 1950 and RFC 1952 put around a stream.

use bun_deflate::gzip;

pub(super) const ZLIB_HEADER_LEN: usize = 2;

pub(super) fn zlib_header(level: u8) -> [u8; ZLIB_HEADER_LEN] {
    const METHOD_AND_WINDOW: u16 = 0x78;
    let effort = match level {
        ..2 => 0,
        2..6 => 1,
        6..8 => 2,
        _ => 3,
    };
    let header = (METHOD_AND_WINDOW << 8) | (effort << 6);
    header.next_multiple_of(31).to_be_bytes()
}

pub(super) fn zlib_trailer(data: &[u8]) -> [u8; 4] {
    bun_highway::adler32(data).to_be_bytes()
}

pub(super) fn gzip_header(level: u8) -> [u8; gzip::HEADER_LEN] {
    let effort = match level {
        ..2 => 4,
        2..8 => 0,
        _ => 2,
    };
    gzip::plain_header(effort, gzip::UNKNOWN_SYSTEM)
}

pub(super) fn gzip_trailer(data: &[u8]) -> [u8; gzip::TRAILER_LEN] {
    gzip::trailer_for(bun_highway::crc32(0, data), data.len() as u32)
}
