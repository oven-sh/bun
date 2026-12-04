//! Filters that keep the length: differences of bytes, and absolute targets for branches in machine code.

use crate::{Error, Filter, Result, little_endian, require, transfer};

/// How much was written, and whether that is the end.
pub(crate) type Progress = Result<(usize, bool)>;

pub(crate) struct Converter {
    id: u64,
    encodes: bool,
    distance: u8,
    position: u32,
    x86_mask: u32,
    x86_position: u32,
    /// Either the last bytes, or what could be the beginning of an instruction.
    buffer: [u8; 256],
    delivered: usize,
    converted: usize,
    len: usize,
    has_ended: bool,
}

/// The first converter writes the output.
pub(crate) fn pull(
    converters: &mut [Converter],
    source: &mut impl FnMut(&mut [u8]) -> Progress,
    output: &mut [u8],
) -> Progress {
    match converters.split_first_mut() {
        Some((first, others)) => first.pull(others, source, output),
        None => source(output),
    }
}

impl Converter {
    pub(crate) fn new(filter: &Filter, encodes: bool) -> Result<Self> {
        let is_valid = match filter.id {
            Filter::DELTA => (1..=256).contains(&filter.distance),
            Filter::X86 => true,
            Filter::RISCV => filter.start_offset.is_multiple_of(2) && !encodes,
            Filter::ARM_THUMB => filter.start_offset.is_multiple_of(2),
            Filter::IA64 => filter.start_offset.is_multiple_of(16),
            _ => filter.start_offset.is_multiple_of(4),
        };
        require(is_valid, Error::Options).map(|()| Self {
            id: filter.id,
            encodes,
            distance: filter.distance as u8,
            position: filter.start_offset,
            x86_mask: 0,
            x86_position: 5u32.wrapping_neg(),
            buffer: [0; 256],
            delivered: 0,
            converted: 0,
            len: 0,
            has_ended: false,
        })
    }

    fn deliver(&mut self, output: &mut [u8]) -> usize {
        let count = transfer(&mut &self.buffer[self.delivered..self.converted], output);
        self.delivered += count;
        count
    }

    fn pull(
        &mut self,
        others: &mut [Self],
        source: &mut impl FnMut(&mut [u8]) -> Progress,
        output: &mut [u8],
    ) -> Progress {
        let mut written = self.deliver(output);
        if self.delivered < self.converted || self.has_ended {
            return Ok((written, self.delivered == self.converted));
        }
        self.buffer.copy_within(self.delivered..self.len, 0);
        (self.len, self.delivered, self.converted) = (self.len - self.delivered, 0, 0);
        let room = &mut output[written..];
        if room.len() > self.len || self.len == 0 {
            room[..self.len].copy_from_slice(&self.buffer[..self.len]);
            let (count, has_ended) = pull(others, source, &mut room[self.len..])?;
            let room = &mut room[..self.len + count];
            let converted = self.convert(room);
            let converted = if has_ended { room.len() } else { converted };
            self.len = transfer(&mut &room[converted..], &mut self.buffer);
            self.has_ended = has_ended;
            written += converted;
        }
        if self.len > 0 {
            let capacity = match self.id {
                Filter::X86 => 10,
                Filter::RISCV => 16,
                Filter::IA64 => 32,
                _ => 8,
            };
            let mut buffer = self.buffer;
            let (count, has_ended) = pull(others, source, &mut buffer[self.len..capacity])?;
            self.len += count;
            let converted = self.convert(&mut buffer[..self.len]);
            self.converted = if has_ended { self.len } else { converted };
            (self.buffer, self.has_ended) = (buffer, has_ended);
            written += self.deliver(&mut output[written..]);
        }
        Ok((written, self.has_ended && self.delivered == self.len))
    }

    fn moved(&self, target: u32, position: u32) -> u32 {
        match self.encodes {
            true => target.wrapping_add(position),
            false => target.wrapping_sub(position),
        }
    }

    /// Returns the length of what is done.
    fn convert(&mut self, bytes: &mut [u8]) -> usize {
        let count = match self.id {
            Filter::DELTA => self.delta(bytes),
            Filter::X86 => self.x86(bytes),
            Filter::ARM_THUMB => self.arm_thumb(bytes),
            Filter::RISCV => self.decode_riscv(bytes),
            Filter::IA64 => self.each(bytes, Self::ia64),
            Filter::POWERPC => self.each(bytes, Self::powerpc),
            Filter::ARM => self.each(bytes, Self::arm),
            Filter::SPARC => self.each(bytes, Self::sparc),
            _ => self.each(bytes, Self::arm64),
        };
        self.position = self.position.wrapping_add(count as u32);
        count
    }

    fn each<const N: usize>(
        &self,
        bytes: &mut [u8],
        convert: impl Fn(&Self, &mut [u8; N], u32),
    ) -> usize {
        let words = bytes.as_chunks_mut().0;
        for (i, word) in words.iter_mut().enumerate() {
            convert(self, word, self.position.wrapping_add((i * N) as u32));
        }
        words.len() * N
    }

    fn delta(&mut self, bytes: &mut [u8]) -> usize {
        let mut at = self.position as u8;
        for byte in bytes.iter_mut() {
            let (earlier, original) = (
                self.buffer[usize::from(at.wrapping_sub(self.distance))],
                *byte,
            );
            *byte = self.moved(original.into(), earlier.wrapping_neg().into()) as u8;
            self.buffer[usize::from(at)] = if self.encodes { original } else { *byte };
            at = at.wrapping_add(1);
        }
        bytes.len()
    }

    fn x86(&mut self, bytes: &mut [u8]) -> usize {
        let is_sign = |byte: u8| byte == 0 || byte == 0xff;
        if self.position.wrapping_sub(self.x86_position) > 5 {
            self.x86_mask = 0;
        }
        let mut at = 0;
        while let Some([opcode, operand @ ..]) = bytes[at..].first_chunk_mut::<5>() {
            let position = self.position.wrapping_add(at as u32);
            at += 1;
            if *opcode & 0xfe != 0xe8 {
                continue;
            }
            let gap = position.wrapping_sub(core::mem::replace(&mut self.x86_position, position));
            let mask = (0..gap.min(5)).fold(self.x86_mask, |mask, _| (mask & 0x77) << 1);
            if !is_sign(operand[3]) || !matches!(mask, 0 | 2 | 4 | 8) {
                self.x86_mask = mask | 1 | (u32::from(is_sign(operand[3])) << 4);
                continue;
            }
            let mut target = self.moved(u32::from_le_bytes(*operand), position.wrapping_add(5));
            let bits = mask.trailing_zeros() * 8;
            while mask != 0 && is_sign((target >> (24 - bits)) as u8) {
                target = self.moved(target ^ (u32::MAX >> bits), position.wrapping_add(5));
            }
            *operand = ((target << 7).cast_signed() >> 7).to_le_bytes();
            (at, self.x86_mask) = (at + 4, 0);
        }
        at
    }

    fn arm_thumb(&self, bytes: &mut [u8]) -> usize {
        let mut at = 0;
        while let Some(word) = bytes[at..].first_chunk_mut() {
            let value = u32::from_le_bytes(*word);
            at += 2;
            if value & 0xf800_f800 == 0xf800_f000 {
                at += 2;
                let target = ((value & 0x7ff) << 12) | ((value >> 15) & 0xffe);
                let target = self.moved(target, self.position.wrapping_add(at as u32));
                *word = (0xf800_f000 | ((target >> 12) & 0x7ff) | ((target & 0xffe) << 15))
                    .to_le_bytes();
            }
        }
        at
    }

    fn decode_riscv(&self, bytes: &mut [u8]) -> usize {
        let mut at = 0;
        while let Some(pair) = bytes[at..].first_chunk_mut() {
            let (value, position) = (
                u64::from_le_bytes(*pair),
                self.position.wrapping_add(at as u32),
            );
            let (mut first, mut second) = (value as u32, (value >> 32) as u32);
            at += if first & 0xdff == 0xef {
                let target = ((first & 0xf000) << 5) | ((first.swap_bytes() & 0xffff) << 1);
                let target = target.wrapping_sub(position);
                first = (first & 0xfff) | (target & 0xf_f000) | ((target & 0x800) << 9);
                first |= ((target & 0x7fe) << 20) | ((target & 0x10_0000) << 11);
                4
            } else if first & 0x7f != 0x17 {
                2
            } else if first & 0xe80 == 0 && first.wrapping_sub(0x3117) << 18 >= (first >> 27) & 0x1d
            {
                4
            } else if first & 0xe80 == 0 {
                let target = second.swap_bytes().wrapping_sub(position);
                second = (first >> 12) | (target << 20);
                first = 0x17 | ((first >> 27) << 7) | (target.wrapping_add(0x800) & 0xffff_f000);
                8
            } else if ((first << 8) ^ second.wrapping_sub(3)) & 0xf_8003 != 0 {
                6
            } else {
                (first, second) = (
                    0x117 | (second << 12),
                    (first & 0xffff_f000) + (second >> 20),
                );
                8
            };
            *pair = ((u64::from(second) << 32) | u64::from(first)).to_le_bytes();
        }
        at
    }

    fn ia64(&self, bundle: &mut [u8; 16], position: u32) {
        let slots = 0x0404_7064_0000_0000_u64 >> ((bundle[0] & 0x1e) * 2);
        for slot in (0..3).filter(|slot| (slots >> slot) & 1 != 0) {
            let (bytes, shift) = (&mut bundle[slot * 5..][..6], 5 + slot);
            let value = little_endian(bytes);
            if (value >> shift) & 0x1e0_0000_0e00 == 0xa0_0000_0000 {
                let target =
                    ((value >> (shift + 13)) & 0xf_ffff) | ((value >> (shift + 16)) & 0x10_0000);
                let target = u64::from(self.moved((target << 4) as u32, position) >> 4);
                let field = (target & 0xf_ffff) | ((target & 0x10_0000) << 3);
                let value = (value & !(0x8f_ffff << (shift + 13))) | (field << (shift + 13));
                bytes.copy_from_slice(&value.to_le_bytes()[..6]);
            }
        }
    }

    fn powerpc(&self, word: &mut [u8; 4], position: u32) {
        let value = u32::from_be_bytes(*word);
        if value & 0xfc00_0003 == 0x4800_0001 {
            *word = (0x4800_0000 | (self.moved(value, position) & 0x3ff_ffff)).to_be_bytes();
        }
    }

    fn arm(&self, word: &mut [u8; 4], position: u32) {
        if word[3] == 0xeb {
            *word = self
                .moved(u32::from_le_bytes(*word), position / 4 + 2)
                .to_le_bytes();
            word[3] = 0xeb;
        }
    }

    fn sparc(&self, word: &mut [u8; 4], position: u32) {
        let value = u32::from_be_bytes(*word);
        if matches!(value >> 22, 0x100 | 0x1ff) {
            let target = (self.moved(value, position / 4) << 9).cast_signed() >> 9;
            *word = (0x4000_0000 | (target & 0x3fff_ffff)).to_be_bytes();
        }
    }

    fn arm64(&self, word: &mut [u8; 4], position: u32) {
        let value = u32::from_le_bytes(*word);
        let page = ((value >> 29) & 3) | ((value >> 3) & 0x1f_fffc);
        if value >> 26 == 0x25 {
            *word = (0x9400_0000 | (self.moved(value, position / 4) & 0x3ff_ffff)).to_le_bytes();
        } else if value & 0x9f00_0000 == 0x9000_0000 && (page + 0x2_0000) & 0x1c_0000 == 0 {
            let page =
                ((self.moved(page, position >> 12) << 14).cast_signed() >> 14).cast_unsigned();
            *word = ((value & 0x9000_001f) | ((page & 3) << 29) | ((page & 0x1f_fffc) << 3))
                .to_le_bytes();
        }
    }
}
