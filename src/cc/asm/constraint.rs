//! What the operands of a statement may be.
use super::expr::parse_number;
use super::{arm64, x64};
use crate::a64::bitmask;
use crate::ir::{I32, I64};
use crate::target::{Arch, System, Target};

/// Registers of all kinds have numbers of their own: the general ones, and these.
pub(super) const VECTOR0: u8 = 32;
pub(super) const MMX0: u8 = 64;
pub(super) const MASK0: u8 = 72;
pub(super) const X87_0: u8 = 80;

pub(super) type Set = u128;

pub(super) const fn one(register: u8) -> Set {
    1 << register
}

const fn from(first: u8, count: u8) -> Set {
    ((1 << count) - 1) << first
}

pub(super) struct Registers {
    /// The best first.
    pub(super) order: &'static [core::ops::Range<u8>],
    /// The code around the statement leaves them alone if it is told to.
    pub(super) of_variables: Set,
    /// A function gives them back as it has got them.
    pub(super) saved: Set,
    /// Those that may be global variables, beside the two that follow.
    pub(super) of_globals: Set,
    pub(super) stack_pointer: u8,
    pub(super) frame_pointer: u8,
    /// By the count of the code generator.
    first_vector: u8,
}

static SYSTEM_V: Registers = Registers {
    order: &[0..3, 6..11, 3..4, 12..16, 11..12, 32..88],
    of_variables: from(0, 4) | from(6, 5) | from(12, 4) | from(32, 15),
    saved: one(3) | from(12, 4),
    of_globals: one(3) | from(6, 5) | from(12, 4) | from(32, 15),
    stack_pointer: 4,
    frame_pointer: 5,
    first_vector: crate::x64::FIRST_FPR,
};
static WINDOWS_X64: Registers = Registers {
    order: &[
        0..3,
        8..11,
        6..8,
        3..4,
        12..16,
        11..12,
        32..38,
        48..64,
        38..48,
        64..88,
    ],
    of_variables: from(0, 4) | from(6, 5) | from(12, 4) | from(32, 5) | from(38, 10),
    saved: one(3) | from(6, 2) | from(12, 4) | from(38, 10),
    of_globals: one(3) | from(6, 5) | from(12, 4) | from(38, 10),
    ..SYSTEM_V
};
static ARM64: Registers = Registers {
    order: &[8..16, 0..8, 19..29, 58..62, 48..58, 32..48, 62..64],
    of_variables: from(0, 16) | from(19, 10) | from(32, 30),
    saved: from(19, 10) | from(40, 8),
    of_globals: from(0, 16) | from(18, 11) | from(40, 8),
    stack_pointer: 31,
    frame_pointer: 29,
    first_vector: crate::arm64::FIRST_FPR,
};

impl Registers {
    pub(super) fn of(target: Target) -> &'static Registers {
        match (target.arch, target.system) {
            (Arch::Arm64, _) => &ARM64,
            (_, System::Windows) => &WINDOWS_X64,
            _ => &SYSTEM_V,
        }
    }

    pub(super) fn first_among(&self, set: Set) -> Option<u8> {
        self.order
            .iter()
            .cloned()
            .flatten()
            .find(|&it| set & one(it) != 0)
    }

    pub(super) fn for_generator(&self, set: Set) -> u64 {
        self.for_optimizer(set & self.of_variables)
    }

    /// It has as many of the one kind as of the other.
    pub(super) fn for_optimizer(&self, set: Set) -> u64 {
        let of_a_kind = one(self.first_vector) - 1;
        (set & of_a_kind | (set >> VECTOR0 & of_a_kind) << self.first_vector) as u64
    }
}

const IN_ORDER_OF_GCC: [u8; 9] = [0, 2, 1, 3, 6, 7, 5, 4, 8];

/// For the upper half of what starts in this one.
pub(super) fn next_register(register: u8, arch: Arch) -> u8 {
    let mut pairs = IN_ORDER_OF_GCC.array_windows();
    let pair = pairs.find(|&&[it, _]| it == register && arch == Arch::X64);
    pair.map_or(register + 1, |it| it[1])
}

pub(super) fn register_named(name: &[u8], arch: Arch) -> Option<u8> {
    let name = name
        .strip_prefix(b"%")
        .or_else(|| name.strip_prefix(b"#"))
        .unwrap_or(name);
    let number = parse_number(name).filter(|_| matches!(name, [b'0'..=b'9', ..]));
    match arch {
        Arch::X64 if number.is_some() => Some(match number.filter(|&it| it < 76)? as u8 {
            it @ ..8 => IN_ORDER_OF_GCC[it as usize],
            it @ ..16 => X87_0 + it - 8,
            ..20 => return None,
            it @ ..28 => VECTOR0 + it - 20,
            it @ ..36 => MMX0 + it - 28,
            it @ ..44 => it - 28,
            it @ ..68 => VECTOR0 + it - 36,
            it => MASK0 + it - 68,
        }),
        Arch::Arm64 if number.is_some() => number.filter(|&it| it < 64).map(|it| it as u8),
        Arch::X64 => x64::number_of_register(name),
        Arch::Arm64 => arm64::number_of_register(name),
    }
}

#[derive(Default)]
pub(super) struct Allowed<'a> {
    pub(super) registers: Set,
    pub(super) memory: bool,
    /// The letters that stand for constants.
    constants: Vec<u8>,
    /// The number or the name of an output.
    pub(super) same_as: Option<&'a [u8]>,
    pub(super) condition: Option<&'a [u8]>,
    pub(super) is_written_early: bool,
}

impl<'a> Allowed<'a> {
    /// None if there is no such constraint.
    pub(super) fn by(mut text: &'a [u8], arch: Arch) -> Option<Allowed<'a>> {
        let mut it = Allowed::default();
        let general = if arch == Arch::X64 {
            from(0, 16)
        } else {
            from(0, 31)
        };
        while let [letter, rest @ ..] = text {
            let whole = core::mem::replace(&mut text, rest);
            match (letter, arch) {
                (b'=' | b'+' | b'%' | b'?' | b'!' | b'^' | b'$' | b'*' | b' ' | b'\t', _) => {}
                (b'#', _) => break,
                (b'&', _) => it.is_written_early = true,
                (b'@', _) => {
                    (it.condition, it.registers) = (Some(rest.strip_prefix(b"cc")?), general);
                    break;
                }
                (b'0'..=b'9', _) => {
                    let (digits, rest) =
                        whole.split_at(whole.iter().take_while(|c| c.is_ascii_digit()).count());
                    (it.same_as, text) = (Some(digits), rest);
                }
                (b'[', _) => {
                    let end = bun_highway::narrow::index_of_char(rest, b']')?;
                    (it.same_as, text) = (Some(&rest[..end]), &rest[end + 1..]);
                }
                (b'r' | b'p', _) => it.registers |= general,
                (b'm' | b'o' | b'V' | b'<' | b'>', _) | (b'Q', Arch::Arm64) => it.memory = true,
                (b'g' | b'X', _) => {
                    it.registers |= general;
                    it.memory = true;
                    it.constants.push(if *letter == b'g' { b'n' } else { b'i' });
                }
                (b'i' | b'n' | b's' | b'I'..=b'N' | b'Z', _) | (b'O' | b'e', Arch::X64) => {
                    it.constants.push(*letter)
                }
                (b'E'..=b'G', _) | (b'C', Arch::X64) | (b'Y', Arch::Arm64) => {}
                (_, Arch::X64) => {
                    let has_two = matches!(letter, b'B' | b'T' | b'W' | b'Y' | b'j');
                    let (name, rest) = whole.split_at_checked(1 + has_two as usize)?;
                    text = rest;
                    it.registers |= match name {
                        b"q" | b"l" | b"jr" | b"jR" => general,
                        b"Q" => from(0, 4),
                        b"R" => from(0, 8),
                        b"U" => from(0, 3) | from(8, 4),
                        b"a" => one(0),
                        b"b" => one(3),
                        b"c" => one(1),
                        b"d" => one(2),
                        b"S" => one(6),
                        b"D" => one(7),
                        b"A" => one(0) | one(2),
                        b"x" | b"Y2" | b"Yi" | b"Yj" | b"Yt" | b"Yv" | b"Yw" | b"Yx" => {
                            from(VECTOR0, 16)
                        }
                        b"v" => from(VECTOR0, 32),
                        b"Yz" | b"Y0" => one(VECTOR0),
                        b"y" | b"Ym" => from(MMX0, 8),
                        b"k" => from(MASK0, 8),
                        b"Yk" => from(MASK0 + 1, 7),
                        b"f" => from(X87_0, 8),
                        b"t" => one(X87_0),
                        b"u" => one(X87_0 + 1),
                        b"Bm" | b"jm" | b"jo" => {
                            it.memory = true;
                            0
                        }
                        b"We" | b"Ws" | b"Wz" => {
                            it.constants
                                .push(if name == b"Wz" { b'Z' } else { name[1] });
                            0
                        }
                        _ => return None,
                    };
                }
                (_, Arch::Arm64) => {
                    let (name, rest) =
                        whole.split_at_checked(if *letter == b'U' { 3 } else { 1 })?;
                    text = rest;
                    it.registers |= match name {
                        b"w" => from(VECTOR0, 32),
                        b"x" => from(VECTOR0, 16),
                        b"y" => from(VECTOR0, 8),
                        b"k" => one(31),
                        b"Uci" => from(8, 4),
                        b"Ucj" => from(12, 4),
                        b"Ump" | b"Umq" | b"Utv" | b"Utq" => {
                            it.memory = true;
                            0
                        }
                        b"S" | b"Ush" | b"Usa" | b"z" => {
                            it.constants.push(if name == b"z" { b'Z' } else { b's' });
                            0
                        }
                        _ => return None,
                    };
                }
            }
        }
        Some(it)
    }

    pub(super) fn takes_nothing_but_constants(&self) -> bool {
        self.registers == 0 && !self.memory && self.same_as.is_none()
    }

    pub(super) fn takes_symbol(&self) -> bool {
        bun_highway::narrow::index_of_any_char(&self.constants, b"is").is_some()
    }

    pub(super) fn takes_negative_numbers(&self) -> bool {
        bun_highway::narrow::index_of_any_char(&self.constants, b"ine").is_some()
    }

    pub(super) fn takes_number(&self, number: i64, arch: Arch) -> bool {
        let has_one_half = |it: u64| it >> (it.trailing_zeros() & 48) <= 0xffff;
        let is_addend = |it: i64| it >> 12 == 0 || (it >> 24 == 0 && it & 0xfff == 0);
        let (is_short, short) = (matches!(number >> 32, 0 | -1), number as u32);
        self.constants.iter().any(|letter| match (letter, arch) {
            (b'i' | b'n', Arch::X64) => self.registers == 0 || number == number as i32 as i64,
            (b'i' | b'n', _) => true,
            (b'I', Arch::X64) => (0..32).contains(&number),
            (b'J', Arch::X64) => (0..64).contains(&number),
            (b'K', Arch::X64) => number == number as i8 as i64,
            (b'L', Arch::X64) => matches!(number, 0xff | 0xffff | 0xffff_ffff),
            (b'M', Arch::X64) => (0..4).contains(&number),
            (b'N', Arch::X64) => (0..256).contains(&number),
            (b'O', _) => (0..128).contains(&number),
            (b'e', _) => number == number as i32 as i64,
            (b'Z', Arch::X64) => number >> 32 == 0,
            (b'I', _) => is_addend(number),
            (b'J', _) => is_addend(number.wrapping_neg()),
            (b'K', _) => is_short && bitmask(I32, number).is_some(),
            (b'L', _) => bitmask(I64, number).is_some(),
            (b'M', _) => {
                is_short
                    && (has_one_half(short as u64)
                        || has_one_half(!short as u64)
                        || bitmask(I32, number).is_some())
            }
            (b'N', _) => {
                has_one_half(number as u64)
                    || has_one_half(!number as u64)
                    || bitmask(I64, number).is_some()
            }
            (b'Z', _) => number == 0,
            _ => false,
        })
    }
}

/// None if the modifier does not go with the register.
pub(super) fn name_of_register(
    register: u8,
    size: u32,
    modifier: u8,
    arch: Arch,
) -> Option<String> {
    const OLD: [&str; 8] = ["ax", "cx", "dx", "bx", "sp", "bp", "si", "di"];
    Some(match (arch, register) {
        (Arch::Arm64, 31) => (if modifier == b'w' { "wsp" } else { "sp" }).into(),
        (Arch::Arm64, ..VECTOR0) => match modifier {
            0 | b'x' => format!("x{register}"),
            b'w' => format!("w{register}"),
            b'a' => format!("[x{register}]"),
            _ => return None,
        },
        (Arch::Arm64, _) => match modifier {
            0 => format!("v{}", register - VECTOR0),
            b'b' | b'h' | b's' | b'd' | b'q' => {
                format!("{}{}", modifier as char, register - VECTOR0)
            }
            b'S'..=b'V' => format!("v{}", (register + modifier - b'S') & 31),
            _ => return None,
        },
        (_, ..VECTOR0) => {
            let size = match modifier {
                0 | b'A' | b'V' | b'P' | b'p' => size,
                b'b' => 1,
                b'w' => 2,
                b'k' => 4,
                b'q' | b'a' => 8,
                b'h' if register < 4 => 0,
                _ => return None,
            };
            let name = match (OLD.get(register as usize), size) {
                (Some(old), 0) => format!("{}h", &old[..1]),
                (Some(old), 1) => format!("{}l", &old[..1 + (register >= 4) as usize]),
                (Some(old), 2) => (*old).into(),
                (Some(old), 4) => format!("e{old}"),
                (Some(old), _) => format!("r{old}"),
                (None, 1) => format!("r{register}b"),
                (None, 2) => format!("r{register}w"),
                (None, 4) => format!("r{register}d"),
                (None, _) => format!("r{register}"),
            };
            match modifier {
                b'A' => format!("*%{name}"),
                b'V' => name,
                b'a' => format!("(%{name})"),
                _ => format!("%{name}"),
            }
        }
        (_, ..MMX0) => {
            let letter = match (modifier, size) {
                (b'g', _) | (0, 64) => 'z',
                (b't', _) | (0, 32) => 'y',
                _ => 'x',
            };
            format!("%{letter}mm{}", register - VECTOR0)
        }
        (_, ..MASK0) => format!("%mm{}", register - MMX0),
        (_, ..X87_0) => format!("%k{}", register - MASK0),
        (_, X87_0) if modifier != b'y' => "%st".into(),
        _ => format!("%st({})", register - X87_0),
    })
}
