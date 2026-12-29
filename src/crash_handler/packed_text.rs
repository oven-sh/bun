//! The text of a panic as a crash report's link holds it: a zlib stream (RFC 1950) of one block with deflate's fixed codes
//! (RFC 1951, 3.2.6). It's written in a process that has crashed, so nothing here allocates or can panic.
#![deny(
    clippy::indexing_slicing,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::unreachable
)]

/// The room that the text has in the link, in base64.
pub(crate) const MAX_ENCODED_LEN: usize = 2048;
const MAX_PACKED_LEN: usize = MAX_ENCODED_LEN / 4 * 3;

/// The method with its window of 32 KB, and the level "best".
const ZLIB_HEADER: [u8; 2] = [0x78, 0xda];
const CHECKSUM_LEN: usize = 4;
/// The last block, with fixed codes.
const BLOCK_HEADER: Code = Code {
    bits: 0b011,
    len: 3,
};
const END_OF_BLOCK: Code = Code { bits: 0, len: 7 };
const MAX_TEXT_BITS: u32 = ((MAX_PACKED_LEN - ZLIB_HEADER.len() - CHECKSUM_LEN) * 8) as u32
    - BLOCK_HEADER.len
    - END_OF_BLOCK.len;

#[derive(Clone, Copy)]
struct Code {
    bits: u32,
    len: u32,
}

/// A code goes into the stream from its highest bit on.
fn code_of(byte: u8) -> Code {
    let (code, len) = match byte {
        0..144 => (0x30 + u32::from(byte), 8),
        144.. => (0x190 + u32::from(byte - 144), 9),
    };
    Code {
        bits: code.reverse_bits() >> (u32::BITS - len),
        len,
    }
}

/// As much of `text` as fits, without a part of a character at its end.
fn beginning_that_fits(text: &[u8]) -> &[u8] {
    let mut room = MAX_TEXT_BITS;
    let fits = |byte: &&u8| {
        let rest = room.checked_sub(code_of(**byte).len);
        room = rest.unwrap_or(0);
        rest.is_some()
    };
    let len = text.iter().take_while(fits).count();
    let is_in_character = |end: usize| text.get(end).is_some_and(|byte| byte & 0xc0 == 0x80);
    let end = (len.saturating_sub(3)..=len)
        .rev()
        .find(|&end| !is_in_character(end));
    text.get(..end.unwrap_or(len)).unwrap_or(text)
}

/// `text` has at most `MAX_PACKED_LEN` bytes, so neither sum overflows.
fn adler32(text: &[u8]) -> u32 {
    let (low, high) = text.iter().fold((1u32, 0u32), |(low, high), &byte| {
        let low = low.wrapping_add(u32::from(byte));
        (low, high.wrapping_add(low))
    });
    (high % 65521) << 16 | (low % 65521)
}

pub(crate) struct PackedText {
    bytes: [u8; MAX_PACKED_LEN],
    len: usize,
    /// Fewer than eight.
    pending: Code,
}

impl PackedText {
    /// The beginning of a text that is too long.
    pub(crate) fn new(text: &[u8]) -> Self {
        let mut packed = Self {
            bytes: [0; MAX_PACKED_LEN],
            len: 0,
            pending: Code { bits: 0, len: 0 },
        };
        let text = beginning_that_fits(text);
        packed.push(&ZLIB_HEADER);
        packed.push_code(BLOCK_HEADER);
        for &byte in text {
            packed.push_code(code_of(byte));
        }
        packed.push_code(END_OF_BLOCK);
        if packed.pending.len > 0 {
            packed.push(&[packed.pending.bits as u8]);
        }
        packed.push(&adler32(text).to_be_bytes());
        packed
    }

    pub(crate) fn as_bytes(&self) -> &[u8] {
        self.bytes.get(..self.len).unwrap_or_default()
    }

    fn push(&mut self, bytes: &[u8]) {
        for (to, &byte) in self.bytes.iter_mut().skip(self.len).zip(bytes) {
            *to = byte;
            self.len += 1;
        }
    }

    fn push_code(&mut self, code: Code) {
        let mut bits = self.pending.bits | code.bits << self.pending.len;
        let mut len = self.pending.len + code.len;
        while len >= 8 {
            self.push(&[bits as u8]);
            bits >>= 8;
            len -= 8;
        }
        self.pending = Code { bits, len };
    }
}

#[cfg(test)]
mod tests {
    use super::{MAX_ENCODED_LEN, PackedText, code_of};

    fn encoded_len(packed: &PackedText) -> usize {
        (packed.as_bytes().len() * 4).div_ceil(3)
    }

    /// Reads a block with fixed codes by the table of RFC 1951, 3.2.6. Repeats fail.
    fn unpack(packed: &PackedText) -> Vec<u8> {
        let content = packed.as_bytes().strip_prefix(&[0x78, 0xda]).unwrap();
        let (block, checksum) = content.split_last_chunk::<4>().unwrap();
        let mut bits = block
            .iter()
            .flat_map(|byte| (0..8).map(move |at| u32::from(byte >> at & 1)));
        let mut read = |start: u32, count: usize| {
            (0..count).fold(start, |code, _| code << 1 | bits.next().unwrap())
        };
        assert_eq!([read(0, 1), read(0, 1), read(0, 1)], [1, 1, 0]);
        let mut text = Vec::new();
        loop {
            let code = read(0, 7);
            if code == 0 {
                break;
            }
            assert!(code > 0b001_0111, "a repeat");
            let code = read(code, 1);
            let byte = match code {
                0x30..=0xbf => code - 0x30,
                0xc8.. => read(code, 1) - 0x190 + 144,
                _ => panic!("a repeat"),
            };
            text.push(u8::try_from(byte).unwrap());
        }
        assert!(bits.clone().count() < 8 && bits.all(|bit| bit == 0));
        let (low, high) = text.iter().fold((1, 0), |(low, high), &byte| {
            let low = (low + u32::from(byte)) % 65521;
            (low, (high + low) % 65521)
        });
        assert_eq!(u32::from_be_bytes(*checksum), high << 16 | low);
        text
    }

    /// Returns the length of what the link holds.
    fn check(text: &str) -> usize {
        let packed = PackedText::new(text.as_bytes());
        let unpacked = String::from_utf8(unpack(&packed)).unwrap();
        assert!(text.starts_with(&unpacked));
        assert!(encoded_len(&packed) <= MAX_ENCODED_LEN);
        if let Some(next) = text[unpacked.len()..].chars().next() {
            let mut character = [0; 4];
            let character = next.encode_utf8(&mut character).as_bytes();
            let bits = |bytes: &[u8]| bytes.iter().map(|&byte| code_of(byte).len).sum::<u32>();
            let with_next = 3 + bits(unpacked.as_bytes()) + bits(character) + 7;
            assert!(with_next.div_ceil(8) as usize + 6 > MAX_ENCODED_LEN / 4 * 3);
        }
        unpacked.len()
    }

    #[test]
    fn short_text_is_what_the_links_of_earlier_versions_hold() {
        let packed = PackedText::new(b"invoked crashByPanic() handler");
        let earlier =
            b"\x78\xda\xcb\xcc\x2b\xcb\xcf\x4e\x4d\x51\x48\x2e\x4a\x2c\xce\x70\xaa\x0c\x48\xcc\
              \xcb\x4c\xd6\xd0\x54\xc8\x48\xcc\x4b\xc9\x49\x2d\x02\x00\xaf\xcb\x0b\x17";
        assert_eq!(packed.as_bytes(), earlier);
        assert_eq!(check(""), 0);
    }

    #[test]
    fn text_is_cut_where_the_room_ends() {
        let encoded = |len| encoded_len(&PackedText::new("x".repeat(len).as_bytes()));
        assert_eq!(
            [1526, 1527, 1528, 1529].map(encoded),
            [2046, 2047, 2048, 2048]
        );
        assert_eq!(
            [1527, 1528, 1529, 9000].map(|len| check(&"x".repeat(len))),
            [1527, 1528, 1528, 1528]
        );
        for character in ["\u{7f}", "\u{e9}", "\u{5b57}", "\u{1f600}"] {
            for before in 0..10 {
                for len in [2040, 2047, 2048, 2049, 2100] {
                    let text = "x".repeat(before) + &character.repeat(len);
                    assert!(check(&text) < text.len() || character.len() == 1);
                }
                let from = 1520 + before;
                check(&("x".repeat(from) + character + "behind it"));
            }
        }
    }

    #[test]
    fn every_byte_is_read_back() {
        let bytes: Vec<u8> = (0..=255).collect();
        assert_eq!(unpack(&PackedText::new(&bytes)), bytes);
        // No character begins anywhere, so the cut is where the room ends.
        assert_eq!(unpack(&PackedText::new(&[0x80; 5000])).len(), 1528);
    }

    #[test]
    fn drawn_texts_are_read_back() {
        let mut state = 0x9e37_79b9_7f4a_7c15u64;
        let mut next = |bound: u64| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state % bound
        };
        for turn in 0..10_000 {
            let longest = [8, 120, 1500, 2100][turn % 4];
            let ranges = [1u32, 4, 6][next(3) as usize];
            let text: String = (0..next(longest))
                .map(|_| match next(u64::from(ranges)) {
                    0..3 => char::from(0x20 + next(0x5f) as u8),
                    3 => char::from(next(256) as u8),
                    4 => char::from_u32(0x4e00 + next(0x5000) as u32).unwrap(),
                    _ => char::from_u32(0x1f300 + next(0x300) as u32).unwrap(),
                })
                .collect();
            check(&text);
        }
    }
}
