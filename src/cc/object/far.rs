//! Code for x64 executables counts on the variables of shared libraries being moved close to it. They cannot be in a process that is running.
use super::Relocation;
use crate::link::*;

const LONGEST: usize = 15;

/// Of the number of the base register.
#[derive(Copy, Clone)]
struct Extension {
    byte: usize,
    bit: u8,
    is_inverted: bool,
}

struct Instruction {
    len: usize,
    extension: Option<Extension>,
    /// One byte long.
    plain_opcode: Option<u8>,
    operands_at: usize,
    third_register: u8,
}

fn has_operands(map: u8, opcode: u8) -> bool {
    match (map, opcode) {
        (0, 0x00..=0x3f) => opcode & 4 == 0,
        (0, 0x63 | 0x69 | 0x6b | 0x80..=0x8f | 0xc0 | 0xc1 | 0xc6 | 0xc7 | 0xd0..=0xd3) => true,
        (0, 0xd8..=0xdf | 0xf6 | 0xf7 | 0xfe | 0xff) => true,
        (0, _) => false,
        (1, 0x05..=0x0b | 0x0e | 0x30..=0x37 | 0x77 | 0x80..=0x8f) => false,
        (1, 0xa0..=0xa2 | 0xa8..=0xaa | 0xc8..=0xcf) => false,
        _ => true,
    }
}

fn decode(code: &[u8; 2 * LONGEST]) -> Option<Instruction> {
    let prefixes = code[..LONGEST].iter().take_while(|it| {
        matches!(
            it,
            0x26 | 0x2e | 0x36 | 0x3e | 0x64..=0x67 | 0xf0 | 0xf2 | 0xf3
        )
    });
    let (mut at, mut word, mut address) = (0, 4, 8);
    for prefix in prefixes {
        at += 1;
        match prefix {
            0x66 => word = 2,
            0x67 => address = 4,
            _ => {}
        }
    }
    let (mut extension, mut is_wide) = (None, false);
    if code[at] & 0xf0 == 0x40 {
        extension = Some(Extension {
            byte: at,
            bit: 1,
            is_inverted: false,
        });
        is_wide = code[at] & 8 != 0;
        word = if is_wide { 4 } else { word };
        at += 1;
    }
    let mut third_register = u8::MAX;
    let (map, skipped) = match code[at..at + 2] {
        [0x0f, 0x38] => (2, 2),
        [0x0f, 0x3a] => (3, 2),
        [0x0f, _] => (1, 1),
        [0xc5, rest] => {
            third_register = !rest >> 3 & 7;
            (1, 2)
        }
        [first @ (0xc4 | 0x62 | 0x8f), rest] if first != 0x8f || rest & 8 != 0 => {
            extension = Some(Extension {
                byte: at + 1,
                bit: 0x20,
                is_inverted: true,
            });
            third_register = !code[at + 2] >> 3 & 7;
            if first == 0x62 {
                (rest & 7, 4)
            } else {
                (rest & 31, 3)
            }
        }
        [0xd5, _] => return None,
        _ => (0, 0),
    };
    if matches!(map, 4 | 7) {
        return None;
    }
    let opcode = code[at + skipped];
    let operands_at = at + skipped + 1;
    let mut len = operands_at;
    let operands = code[operands_at];
    if has_operands(map, opcode) {
        let has_index = operands < 0xc0 && operands & 7 == 4;
        let base = code[operands_at + has_index as usize] & 7;
        len += 1 + has_index as usize;
        len += match operands >> 6 {
            0 if base == 5 => 4,
            1 => 1,
            2 => 4,
            _ => 0,
        };
    }
    let tests = operands & 0x30 == 0;
    len += match (map, opcode) {
        (0, 0x00..=0x3f) => [0, 0, 0, 0, 1, word, 0, 0][opcode as usize & 7],
        (0, 0x68 | 0x69 | 0x81 | 0xa9 | 0xc7) => word,
        (0, 0x6a | 0x6b | 0x70..=0x80 | 0x83 | 0xa8 | 0xb0..=0xb7 | 0xc0 | 0xc1 | 0xc6) => 1,
        (0, 0xcd | 0xe0..=0xe7 | 0xeb) => 1,
        (0, 0xa0..=0xa3) => address,
        (0, 0xb8..=0xbf) if is_wide => 8,
        (0, 0xb8..=0xbf) => word,
        (0, 0xc2 | 0xca) => 2,
        (1, 0x78) if skipped == 1 && matches!(code[0], 0x66 | 0xf2) => 2,
        (0, 0xc8) => 3,
        (0, 0xe8 | 0xe9) | (1, 0x80..=0x8f) | (10, _) => 4,
        (0, 0xf6) => tests as usize,
        (0, 0xf7) if tests => word,
        (1, 0x0f | 0x70..=0x73 | 0xa4 | 0xac | 0xba | 0xc2 | 0xc4..=0xc6) | (3 | 8, _) => 1,
        _ => 0,
    };
    (len <= LONGEST).then_some(Instruction {
        len,
        extension,
        plain_opcode: (map == 0).then_some(opcode),
        operands_at,
        third_register,
    })
}

impl Link {
    fn instruction_around(&mut self, at: u32) -> Option<(u32, [u8; 2 * LONGEST], Instruction)> {
        let starts = &self.objects.starts_of_code;
        let known = starts[..starts.partition_point(|&it| it <= at)].last();
        let mut start = *known.max(self.objects.decoded.range(..=at).next_back())?;
        loop {
            let code = self.read_array(start);
            let it = decode(&code)?;
            self.objects.decoded.insert(start);
            if start + it.len as u32 > at {
                let is_displacement = start + it.operands_at as u32 + 1 == at
                    && it.operands_at + 5 <= it.len
                    && code[it.operands_at] & 0xc7 == 5;
                return is_displacement.then_some((start, code, it));
            }
            start += it.len as u32;
            // What it jumps over may be data.
            if let [0x70..=0x7f | 0xeb, distance @ ..0x80, ..] = code
                && start + distance as u32 <= at
            {
                start += distance as u32;
            }
        }
    }

    /// The instruction moves to a place where there is room to load the address first.
    pub(super) fn make_detour_for_operand(&mut self, far: Relocation) -> bool {
        const RBX: u8 = 3;
        const RSP: u8 = 4;
        const RSI: u8 = 6;
        const RDI: u8 = 7;
        let Some((start, mut code, it)) = self.instruction_around(far.at) else {
            return false;
        };
        let end = start + it.len as u32;
        let word =
            self.word_with_address(far.symbol, far.addend.wrapping_add((end - far.at) as i64));
        if it.plain_opcode == Some(0x8d) {
            self.write(far.at - 2, &[0x8b]);
            self.write(far.at, &word.wrapping_sub(end).to_le_bytes());
            self.note_distance(far.at, Depends::Distance32, word);
            return true;
        }
        let register = code[it.operands_at] >> 3 & 7;
        let (mut first, mut jump) = (Vec::new(), 0xe9);
        let (load, rest): ([u8; 3], Vec<u8>) = match (it.plain_opcode, register) {
            (Some(0xff), 2 | 4) => {
                jump = if register == 2 { 0xe8 } else { 0xe9 };
                // mov r11, word; jmp [r11]
                ([0x4c, 0x8b, 0x1d], vec![0x41, 0xff, 0x23])
            }
            (Some(0xff), 6) => {
                // push rsi; push rsi; mov rsi, word; mov rsi, [rsi]; mov [rsp+8], rsi; pop rsi
                first.extend([0x56, 0x56]);
                let rest = [0x48, 0x8b, 0x36, 0x48, 0x89, 0x74, 0x24, 0x08, 0x5e];
                ([0x48, 0x8b, 0x35], rest.to_vec())
            }
            (Some(0x8f), _) | (Some(0xff), 3 | 5) => return false,
            (Some(..=0x3f | 0x84..=0x8b), RSP)
                if (it.extension).is_some_and(|it| code[it.byte] & 0xfc == 0x48) =>
            {
                return false;
            }
            _ => {
                let mut free = [RSI, RDI, RBX].into_iter();
                let free = free.find(|&r| r != register && r != it.third_register);
                let free = free.unwrap_or(RBX);
                if let Some(it) = it.extension {
                    code[it.byte] = code[it.byte] & !it.bit | (it.is_inverted as u8 * it.bit);
                }
                // lea rsp, [rsp-128]; push free; mov free, word; ...; pop free; lea rsp, [rsp+128]
                first.extend([0x48, 0x8d, 0x64, 0x24, 0x80, 0x50 | free]);
                let parts: [&[u8]; 4] = [
                    &code[..it.operands_at],
                    &[register << 3 | free],
                    &code[it.operands_at + 5..it.len],
                    &[0x58 | free, 0x48, 0x8d, 0xa4, 0x24, 0x80, 0, 0, 0],
                ];
                ([0x48, 0x8b, 0x05 | free << 3], parts.concat())
            }
        };
        let loaded = first.len() as u32 + 7;
        let size = loaded + rest.len() as u32 + 5;
        let detour = self.bump(CODE, size as u64, 16);
        first.extend(load);
        first.extend(word.wrapping_sub(detour + loaded).to_le_bytes());
        first.extend(rest);
        first.push(0xe9);
        first.extend(end.wrapping_sub(detour + size).to_le_bytes());
        self.write(detour, &first);
        self.note_distance(detour + loaded - 4, Depends::Distance32, word);
        // There may be a way in behind a prefix.
        let mut replacement = vec![0x90; it.len - 5];
        replacement.push(jump);
        replacement.extend(detour.wrapping_sub(end).to_le_bytes());
        self.write(start, &replacement);
        true
    }
}
