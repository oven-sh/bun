use super::constraint::{MASK0, MMX0, VECTOR0, X87_0};
use super::expr::{Operator, Part, Value};
use super::text::{Lower, Text};
use super::{Assembler, Field, Filling, Former, Forms, Meaning, Place, Res, Within};
use super::{entries_of, put};
use crate::util::lossy;
use std::collections::BTreeMap;

static TABLE: &[u8] = include_bytes!("x64.txt");

#[derive(Copy, Clone, Default, PartialEq)]
pub(super) enum Syntax {
    #[default]
    Att,
    AttWithoutPrefixes,
    Intel,
}

#[derive(Default)]
pub(super) struct State {
    pub(super) syntax: Syntax,
    /// By `.set`.
    pub(super) aliases: BTreeMap<Vec<u8>, Register>,
    forms: Forms<Form>,
}

impl State {
    pub(super) fn is_unusual(&self) -> bool {
        self.syntax != Syntax::Att || !self.aliases.is_empty()
    }

    pub(super) fn is_intel(&self) -> bool {
        self.syntax == Syntax::Intel
    }

    pub(super) fn make_usual(&mut self) {
        self.syntax = Syntax::Att;
        self.aliases.clear();
    }
}

#[derive(Copy, Clone, PartialEq)]
enum Class {
    General,
    /// `ah`, `ch`, `dh` and `bh`
    High,
    Vector,
    Mmx,
    Mask,
    Tile,
    X87,
    Segment,
    Control,
    Debug,
    InstructionPointer,
}
use Class::*;

#[derive(Copy, Clone, PartialEq)]
pub(super) struct Register {
    class: Class,
    number: u8,
    size: u8,
}

#[derive(Copy, Clone, Default)]
struct Memory {
    /// The prefix, or zero.
    segment: u8,
    #[cfg_attr(mordant, allow(field_valid_only_when))] // What is bare is an address too.
    base: Option<Register>,
    index: Option<Register>,
    log_of_scale: u8,
    displacement: Value,
    /// Zero if it has not been told.
    size: u8,
    /// To how many elements, if that has been told.
    broadcast: Option<u8>,
    /// Nothing but an expression, which a jump takes for its target.
    is_bare: bool,
}

#[derive(Copy, Clone)]
enum Operand {
    Register(Register),
    Memory(Memory),
    Immediate(Value),
}

#[derive(Copy, Clone, PartialEq, Default)]
enum Encoding {
    #[default]
    Legacy,
    Vex,
    Xop,
    Evex,
}

#[derive(Default)]
struct Instruction {
    operands: Vec<Operand>,
    mask: u8,
    zeroes: bool,
    rounding: Option<u8>,
    asked_for: Option<Encoding>,
    has_long_vex: bool,
    has_long_displacement: bool,
    has_displacement: bool,
    /// Of two forms for registers, the one that could store, or load.
    stores: Option<bool>,
    takes_other_form: bool,
    prefixes: Vec<u8>,
    rex: u8,
    /// By a suffix of the name.
    size: u8,
    length: Option<u8>,
}

/// An operand is a letter for its place and one for its size.
///
/// In `reg` of ModRM: `G` general, `V` vector, `P` MMX, `Kr` mask, `Tr` tile, `sg`, `cr`, `dr`.
/// In `r/m`: `E` general, `W` vector, `Q` MMX or `K` mask register, or memory. `R`, `U`, `N`, `Km`, `Tm` no memory.
/// `M` memory, `F` memory or 32 bits, `D` memory with a vector for an index, and the size of an element.
/// In `vvvv`: `B` general, `H` vector, `Kv`, `Tv`. In the opcode: `Z` general, `Xi` x87. In the immediate: `L` vector.
/// `A` accumulator, `I` immediate, of which the rest is cut off if the size is in capitals, `J` target, `O` address of 64 bits, `**` those that go without saying.
///
/// Bytes: `1`, `2`, `4`, `8`, `t` 10, `X` 16, `Y` 32, `Z` 64, `0` any. Of a vector: `x` all, `h` half, `q` a quarter, `o` an eighth, `d` as of `movddup`.
/// The operand size: `s` from 1 to 8, which sets the lowest bit of the opcode, `v` from 2, `y` from 4, `u` 8 or else 2. `d` 4, even if 8 is named.
///
/// Behind an entry: `m` MMX, `s` SSE, `v` VEX, `x` XOP, `e` EVEX, in capitals with W. The size of an element that scales the displacement, or `h` for 2 that does not.
#[derive(Copy, Clone, Default)]
struct Form {
    operands: [[u8; 2]; 5],
    count: u8,
    sizes: u8,
    encoding: Encoding,
    prefixes: [u8; 2],
    is_wide: bool,
    map: u8,
    opcode: u8,
    digit: u8,
    tail: Option<u8>,
    length: Option<u8>,
    element: u8,
    scale: u8,
}

const CONDITIONS: [&[&[u8]]; 16] = [
    &[b"o"],
    &[b"no"],
    &[b"b", b"c", b"nae"],
    &[b"ae", b"nb", b"nc"],
    &[b"e", b"z"],
    &[b"ne", b"nz"],
    &[b"be", b"na"],
    &[b"a", b"nbe"],
    &[b"s"],
    &[b"ns"],
    &[b"p", b"pe"],
    &[b"np", b"po"],
    &[b"l", b"nge"],
    &[b"ge", b"nl"],
    &[b"le", b"ng"],
    &[b"g", b"nle"],
];
const OF_FLOATS: [&[&[u8]]; 32] = [
    &[b"eq", b"eq_oq"],
    &[b"lt", b"lt_os"],
    &[b"le", b"le_os"],
    &[b"unord", b"unord_q"],
    &[b"neq", b"neq_uq"],
    &[b"nlt", b"nlt_us"],
    &[b"nle", b"nle_us"],
    &[b"ord", b"ord_q"],
    &[b"eq_uq"],
    &[b"nge", b"nge_us"],
    &[b"ngt", b"ngt_us"],
    &[b"false", b"false_oq"],
    &[b"neq_oq"],
    &[b"ge", b"ge_os"],
    &[b"gt", b"gt_os"],
    &[b"true", b"true_uq"],
    &[b"eq_os"],
    &[b"lt_oq"],
    &[b"le_oq"],
    &[b"unord_s"],
    &[b"neq_us"],
    &[b"nlt_uq"],
    &[b"nle_uq"],
    &[b"ord_s"],
    &[b"eq_us"],
    &[b"nge_uq"],
    &[b"ngt_uq"],
    &[b"false_os"],
    &[b"neq_os"],
    &[b"ge_oq"],
    &[b"gt_oq"],
    &[b"true_us"],
];
const OF_INTEGERS: [&[&[u8]]; 8] = [
    &[b"eq"],
    &[b"lt"],
    &[b"le"],
    &[b"false"],
    &[b"neq"],
    &[b"nlt"],
    &[b"nle"],
    &[b"true"],
];
const OF_INTEGERS_IN_XOP: [&[&[u8]]; 8] = [
    &[b"lt"],
    &[b"le"],
    &[b"gt"],
    &[b"ge"],
    &[b"eq"],
    &[b"neq"],
    &[b"false"],
    &[b"true"],
];
const INTEGERS: [&[u8]; 8] = [b"ub", b"uw", b"ud", b"uq", b"b", b"w", b"d", b"q"];
const FLOATS: [&[u8]; 7] = [b"ps", b"pd", b"ss", b"sd", b"ph", b"sh", b"bf16"];

fn number_of(name: &[u8], among: &[&[&[u8]]]) -> Option<u8> {
    among
        .iter()
        .position(|it| it.contains(&name))
        .map(|it| it as u8)
}

/// Whether there is a way with VEX, with XOP and with EVEX.
pub(crate) fn encodings_of(name: &[u8]) -> [bool; 3] {
    let mut forms = Vec::new();
    read_forms(name, &mut forms);
    if let (true, [without_suffix @ .., _]) = (forms.is_empty(), name) {
        read_forms(without_suffix, &mut forms);
    }
    [Encoding::Vex, Encoding::Xop, Encoding::Evex]
        .map(|it| forms.iter().any(|form| form.encoding == it))
}

fn read_entry([head, entry]: [&[u8]; 2], is_for_vex: bool, into: &mut Vec<Form>) {
    let (mut form, mut head) = (Form::default(), Text(head));
    while !head.is_over() {
        match *head.take_while(|c| c != b' ') {
            [sizes] => form.sizes = sizes,
            [b'L', length @ (b'1' | b'2')] => form.length = Some(length - b'0'),
            [place, size, ref element @ ..] => {
                form.operands[form.count as usize] = [place, size];
                form.count += 1;
                form.scale = element.first().map_or(form.scale, |it| it - b'0');
                if place.is_ascii_uppercase()
                    && place != b'I'
                    && matches!(size, b's' | b'u' | b'v' | b'y')
                    && place != b'K'
                    && place != b'T'
                {
                    form.sizes = size;
                }
            }
            [] => {}
        }
    }
    let mut entry = Text(entry);
    let byte = |t: &mut Text<'_>| {
        let digit = |c: u8| (c as char).to_digit(16).map(|it| it as u8);
        let value = digit(t.at(0))? << 4 | digit(t.at(1))?;
        t.take(2);
        Some(value)
    };
    let mut prefixes = 0;
    loop {
        let has_more = entry.at(2).is_ascii_alphanumeric();
        if entry.eat(b'm') {
            form.map = (entry.take(1)[0] as char).to_digit(16).unwrap_or(0) as u8;
        }
        match byte(&mut entry).unwrap_or(0) {
            prefix @ (0x66 | 0x67 | 0x9b | 0xf2 | 0xf3) if has_more && form.map == 0 => {
                form.prefixes[prefixes] = prefix;
                prefixes += 1;
            }
            0x48 if form.map == 0 => form.is_wide = true,
            0x0f if form.map == 0 => form.map = 1,
            0x38 if form.map == 1 && has_more => form.map = 2,
            0x3a if form.map == 1 && has_more => form.map = 3,
            opcode => break form.opcode = opcode,
        }
    }
    form.tail = byte(&mut entry);
    if entry.eat(b'/') {
        form.digit = entry.take(1)[0] - b'0';
    }
    if !entry.eat(b',') {
        return into.extend((!is_for_vex).then_some(form));
    }
    let has_sse = matches!(entry.0, [b's', ..] | [b'm', b's', ..]);
    match entry.0.last() {
        Some(b'h') => form.element = 2,
        Some(digit @ b'1'..=b'8') => form.scale = digit - b'0',
        _ => {}
    }
    for &kind in entry.0 {
        let mut it = form;
        match kind.to_ascii_lowercase() {
            b'm' | b's' if !is_for_vex => {
                let kept = form.operands.into_iter().filter(|it| it[0] != b'H');
                (it.operands, it.count) = Default::default();
                for [place, size] in kept.take_while(|it| it[0] != 0) {
                    it.operands[it.count as usize] = match (kind, place) {
                        (b'm', b'V') => *b"P8",
                        (b'm', b'W') => *b"Q0",
                        (b'm', b'U') => *b"N8",
                        _ => [place, size],
                    };
                    it.count += 1;
                }
                it.prefixes[0] = if kind == b'm' { 0 } else { form.prefixes[0] };
                it.is_wide = form.operands.contains(b"E8");
            }
            b'v' | b'x' | b'e' if is_for_vex == has_sse => {
                it.is_wide = kind.is_ascii_uppercase();
                it.encoding = match kind | 32 {
                    b'v' => Encoding::Vex,
                    b'x' => Encoding::Xop,
                    _ => Encoding::Evex,
                };
            }
            _ => continue,
        }
        into.push(it);
    }
}

/// The name in the table, and the immediate that the name stands for.
fn comparison(name: &[u8]) -> Option<(Vec<u8>, u8)> {
    let families: [(&[u8], &[&[u8]], &[&[&[u8]]]); 4] = [
        (b"cmp", &FLOATS, &OF_FLOATS[..8]),
        (b"vcmp", &FLOATS, &OF_FLOATS),
        (b"vpcmp", &INTEGERS, &OF_INTEGERS),
        (b"vpcom", &INTEGERS, &OF_INTEGERS_IN_XOP),
    ];
    if let Some(at) = bun_highway::narrow::memmem(name, b"pclmul")
        && let [a @ (b'l' | b'h'), b'q', b @ (b'l' | b'h'), b'q', b'd', b'q'] = name[at + 6..]
    {
        let halves = (a == b'h') as u8 | ((b == b'h') as u8) << 4;
        return Some(([&name[..at], b"pclmulqdq"].concat(), halves));
    }
    families.into_iter().find_map(|(start, ends, names)| {
        let rest = name.strip_prefix(start)?;
        ends.iter().find_map(|end| {
            let number = number_of(rest.strip_suffix(*end)?, names)?;
            Some(([start, end].concat(), number))
        })
    })
}

fn read_forms(name: &[u8], into: &mut Vec<Form>) {
    let first = into.len();
    if let Some(rest) = name.strip_prefix(b"v") {
        entries_of(TABLE, rest).for_each(|it| read_entry(it, true, into));
    }
    entries_of(TABLE, name).for_each(|it| read_entry(it, false, into));
    if into.len() != first {
        return;
    }
    let families: [[&[u8]; 2]; 4] = [
        [b"j", b""],
        [b"set", b""],
        [b"cmov", b""],
        [b"cmp", b"xadd"],
    ];
    let with_condition = families.into_iter().find_map(|[start, end]| {
        let condition = name.strip_prefix(start)?.strip_suffix(end)?;
        Some((
            [start, b"cc", end].concat(),
            number_of(condition, &CONDITIONS)?,
        ))
    });
    let in_other_order = [(b"213", 0x10), (b"231", 0x20)]
        .into_iter()
        .find_map(|(order, more)| {
            let at = bun_highway::narrow::memmem(name, order)?;
            Some(([&name[..at], b"132", &name[at + 3..]].concat(), more))
        });
    if let Some((name, more)) = with_condition.or(in_other_order) {
        read_forms(&name, into);
        into[first..].iter_mut().for_each(|it| it.opcode += more);
    } else if let Some((name, immediate)) = comparison(name) {
        read_forms(&name, into);
        for it in &mut into[first..] {
            it.count -= 1;
            it.tail = Some(immediate);
        }
    }
}

fn register(name: &[u8]) -> Option<Register> {
    const OLD: [&[u8]; 8] = [b"ax", b"cx", b"dx", b"bx", b"sp", b"bp", b"si", b"di"];
    let old = |name: &[u8]| OLD.iter().position(|it| *it == name).map(|it| it as u8);
    let below = |limit: u8, digits: &[u8]| match *digits {
        [a @ b'0'..=b'9'] => Some(a - b'0').filter(|&it| it < limit),
        [a @ b'1'..=b'9', b @ b'0'..=b'9'] => {
            Some((a - b'0') * 10 + b - b'0').filter(|&it| it < limit)
        }
        _ => None,
    };
    let (class, number, size) = match name {
        b"rip" => (InstructionPointer, 5, 8),
        b"eip" => (InstructionPointer, 5, 4),
        b"st" => (X87, 0, 10),
        [b'r', b'8' | b'9' | b'1', ..] => {
            let (digits, size) = match name {
                [digits @ .., b'b' | b'l'] => (digits, 1),
                [digits @ .., b'w'] => (digits, 2),
                [digits @ .., b'd'] => (digits, 4),
                _ => (name, 8),
            };
            (
                General,
                below(16, &digits[1..]).filter(|&it| it >= 8)?,
                size,
            )
        }
        [b'r', rest @ ..] => (General, old(rest)?, 8),
        [b'e', b's'] => (Segment, 0, 2),
        [b'e', rest @ ..] => (General, old(rest)?, 4),
        [c @ b'x'..=b'z', b'm', b'm', digits @ ..] => {
            (Vector, below(32, digits)?, 16 << (c - b'x'))
        }
        [b'm', b'm', digits @ ..] => (Mmx, below(8, digits)?, 8),
        [b't', b'm', b'm', digits @ ..] => (Tile, below(8, digits)?, 0),
        [b'k', digits @ ..] => (Mask, below(8, digits)?, 8),
        [b'c', b'r', digits @ ..] => (Control, below(16, digits)?, 8),
        [b'd', b'r' | b'b', digits @ ..] => (Debug, below(16, digits)?, 8),
        [c, b'l'] => (General, old(&[*c, b'x'])?, 1),
        [c, b'h'] => (High, old(&[*c, b'x'])? + 4, 1),
        [c, b's'] => (Segment, b"ecsdfg".iter().position(|it| it == c)? as u8, 2),
        [rest @ .., b'l'] => (General, old(rest).filter(|&it| it >= 4)?, 1),
        _ => (General, old(name)?, 2),
    };
    Some(Register {
        class,
        number,
        size,
    })
}

pub(super) fn number_of_register(name: &[u8]) -> Option<u8> {
    if let [b's', b't', b'(', number @ b'0'..=b'7', b')'] = *name {
        return Some(X87_0 + number - b'0');
    }
    let it = register(name)?;
    Some(match it.class {
        General => it.number,
        High => it.number - 4,
        Vector => VECTOR0 + it.number,
        Mmx => MMX0 + it.number,
        Mask => MASK0 + it.number,
        X87 => X87_0,
        _ => return None,
    })
}

fn prefix_for(segment: Register) -> u8 {
    [0x26, 0x2e, 0x36, 0x3e, 0x64, 0x65][segment.number as usize]
}

fn prefix_named(name: &[u8]) -> Option<u8> {
    Some(match name {
        b"lock" => 0xf0,
        b"rep" | b"repe" | b"repz" | b"xrelease" => 0xf3,
        b"repne" | b"repnz" | b"xacquire" | b"bnd" => 0xf2,
        b"data16" => 0x66,
        b"addr32" => 0x67,
        b"rex" => 0x40,
        b"rex64" => 0x48,
        [b'r', b'e', b'x', b'.', bits @ ..] => bits.iter().try_fold(0x40, |all, &c| {
            Some(all | 1 << bun_highway::narrow::index_of_char(b"bxrw", c)?)
        })?,
        b"notrack" => 0x3e,
        _ => prefix_for(register(name).filter(|it| it.class == Segment)?),
    })
}

fn size_named(name: &[u8]) -> Option<u8> {
    Some(match name {
        b"byte" => 1,
        b"word" => 2,
        b"dword" => 4,
        b"fword" => 6,
        b"qword" | b"mmword" => 8,
        b"tbyte" | b"xword" => 10,
        b"xmmword" | b"oword" => 16,
        b"ymmword" => 32,
        b"zmmword" => 64,
        _ => return None,
    })
}

/// In memory. Zero for any.
fn bytes_of(size: u8, operand_size: u8, length: u8) -> u8 {
    match size {
        b'0'..=b'8' => size - b'0',
        b't' => 10,
        b'X'..=b'Z' => 16 << (size - b'X'),
        b'x' => 16 << length,
        b'h' => 8 << length,
        b'q' => 4 << length,
        b'o' => 2 << length,
        b's' | b'u' | b'v' | b'y' => operand_size,
        _ => 0,
    }
}

fn bytes_of_operand([place, size]: [u8; 2], operand_size: u8, length: u8) -> u8 {
    match (place, size, length) {
        (b'W', b'd', 0) => 8,
        (b'W', b'd', _) => 16 << length,
        (_, b'd', _) => 4,
        _ => bytes_of(size, operand_size, length),
    }
}

fn fits_signed(number: i64, bytes: u8) -> bool {
    let unused = 64 - bytes as u32 * 8;
    number << unused >> unused == number
}

/// With or without a sign.
fn fits(number: i64, bytes: u8) -> bool {
    matches!(number.unbounded_shr(bytes as u32 * 8), 0 | -1)
        && (number >= 0 || fits_signed(number, bytes))
}

fn fits_immediate(value: Value, size: u8, operand_size: u8) -> bool {
    let Some(number) = value.known() else {
        return !matches!(size, b's' | b'1');
    };
    match size {
        b'1' => number == 1,
        b'b' => fits(number, 1),
        b'w' => fits(number, 2),
        b'd' => fits(number, 4),
        b'z' if operand_size == 8 => fits_signed(number, 4),
        b'q' | b'z' | b'B' | b'D' | b'W' => true,
        _ => match operand_size {
            2 if number >> 16 == 0 => fits_signed(number as i16 as i64, 1),
            2 | 4 if number >> 32 == 0 => fits_signed(number as i32 as i64, 1),
            _ => fits_signed(number, 1),
        },
    }
}

impl Instruction {
    fn is_shorter_as_a_store(&self) -> bool {
        matches!(self.operands[..], [Operand::Register(to), .., Operand::Register(from)] if to.number < 8 && from.number >= 8)
    }

    fn memory(&self) -> Option<&Memory> {
        self.operands.iter().find_map(|it| match it {
            Operand::Memory(it) => Some(it),
            _ => None,
        })
    }

    fn operand_size(&self, form: &Form) -> Option<u8> {
        let places = &form.operands[..form.count as usize];
        if form.sizes == 0 {
            let agrees = |it: &[u8; 2]| match it {
                [b'J', _] => true,
                [b'R' | b'G' | b'E', b'd'] => self.size >= 4,
                [b'A' | b'E' | b'G' | b'M' | b'R' | b'Z', size] => {
                    size.wrapping_sub(b'0') == self.size
                }
                _ => false,
            };
            return (self.size == 0 || places.iter().any(agrees)).then_some(0);
        }
        let mut size = self.size;
        for (i, it) in self.operands.iter().enumerate() {
            let is_implied = places == [*b"**"];
            let told = match it {
                _ if !is_implied && places[i][1] != form.sizes => 0,
                Operand::Register(it) if is_implied && it.number != 0 => 0,
                Operand::Register(it) => it.size,
                Operand::Memory(it) => it.size,
                Operand::Immediate(_) => 0,
            };
            if told != 0 && size != 0 && told != size {
                return None;
            }
            size = size.max(told);
        }
        match (form.sizes, size) {
            (b'u', 0) => Some(8),
            (_, 0) => Some(4),
            (b's', 1 | 2 | 4 | 8) | (b'v', 2 | 4 | 8) | (b'y', 4 | 8) | (b'u', 2 | 8) => Some(size),
            _ => None,
        }
    }

    /// The operand size and the length of vectors.
    fn fit(&self, form: &Form) -> Option<(u8, u8)> {
        let is_evex = form.encoding == Encoding::Evex;
        if form.operands[0] == *b"**" {
            let is_implied = |it: &Operand| match it {
                Operand::Register(it) => it.class == General,
                Operand::Memory(it) => !it.is_bare && it.displacement.known() == Some(0),
                Operand::Immediate(_) => false,
            };
            let size = self.operand_size(form)?;
            let are_implied = self.operands.len() <= 3 && self.operands.iter().all(is_implied);
            return are_implied.then_some((size, 0));
        }
        if self.operands.len() != form.count as usize
            || self.asked_for.is_some_and(|it| it != form.encoding)
            || (!is_evex && (self.mask != 0 || self.zeroes || self.rounding.is_some()))
        {
            return None;
        }
        let operand_size = self.operand_size(form)?;
        let mut lengths: u8 = match (form.length.or(self.length), form.encoding) {
            (Some(length), _) => 1 << length,
            (_, Encoding::Legacy) => 1,
            _ => 7,
        } & if is_evex { 7 } else { 3 };
        let mut keep = |is_kept: &dyn Fn(u8) -> bool| {
            lengths &= (0..3).map(|it| (is_kept(it) as u8) << it).sum::<u8>();
        };
        for (&wanted @ [place, size], operand) in form.operands.iter().zip(&self.operands) {
            let bytes = |length| bytes_of_operand(wanted, operand_size, length);
            let does_fit = match *operand {
                Operand::Immediate(value) => {
                    place == b'I' && fits_immediate(value, size, operand_size)
                }
                Operand::Register(it) => match (it.class, place) {
                    (General, b'G' | b'E' | b'R') if size == b'd' => it.size >= 4,
                    (General, b'F') => it.size >= 4,
                    (General | High, b'G' | b'E' | b'R' | b'B' | b'Z') => it.size == bytes(0),
                    (General, b'A') => it.number == 0 && it.size == bytes(0),
                    (General, b'c') => size == b'l' && (it.number, it.size) == (1, 1),
                    (General, b'd') => size == b'x' && (it.number, it.size) == (2, 2),
                    (Vector, b'V' | b'H' | b'W' | b'U' | b'L') => {
                        keep(&|length| bytes(length).max(16) == it.size);
                        is_evex || it.number < 16
                    }
                    (Vector, b'x') => (it.number, it.size) == (0, 16),
                    (Mmx, b'P' | b'Q' | b'N') | (Mask, b'K') | (Tile, b'T') | (X87, b'X') => true,
                    (X87, b's') => size == b't' && it.number == 0,
                    (Segment, b's') => size == b'g',
                    (Segment, b'f' | b'g') => it.number == place - b'f' + 4,
                    (Control, b'c') | (Debug, b'd') => size == b'r',
                    _ => false,
                },
                Operand::Memory(it) => {
                    let has_vector = it.index.is_some_and(|it| it.class == Vector);
                    let is_near = it.displacement.known().is_none_or(|number| match it.base {
                        Some(Register { size: 4, .. }) => fits(number, 4),
                        _ if (form.map, form.opcode, operand_size) == (0, 0x8d, 4) => {
                            fits(number, 4)
                        }
                        _ => fits_signed(number, 4),
                    });
                    match place {
                        b'J' => it.is_bare,
                        b'O' => it.base.is_none() && it.index.is_none(),
                        b'D' => {
                            keep(&|length| {
                                it.index.is_some_and(|it| bytes(length).max(16) == it.size)
                            });
                            has_vector
                                && is_near
                                && (is_evex || it.index.is_some_and(|it| it.number < 16))
                        }
                        b'K' if !size.is_ascii_digit() => false,
                        b'E' | b'F' | b'K' | b'M' | b'Q' | b'W' if it.broadcast.is_none() => {
                            keep(&|length| {
                                it.size == 0 || bytes(length) == 0 || bytes(length) == it.size
                            });
                            !has_vector && is_near
                        }
                        b'M' | b'W' => is_evex && is_near,
                        _ => false,
                    }
                }
            };
            if !does_fit {
                return None;
            }
        }
        if let Some(count @ 1..) = self.memory().and_then(|it| it.broadcast)
            && lengths.count_ones() > 1
        {
            let element = if form.element != 0 {
                form.element
            } else {
                4 << form.is_wide as u8
            };
            lengths &= (count as u32 * element as u32 / 16) as u8;
        }
        if self.rounding.is_some() && form.operands.iter().any(|it| it[1] == b'x') {
            lengths &= 4;
        }
        (lengths != 0).then(|| (operand_size, lengths.trailing_zeros() as u8))
    }
}

/// No longer than `room`.
pub(super) fn no_operation(room: usize) -> &'static [u8] {
    const ALL: [&[u8]; 11] = [
        &[0x90],
        &[0x66, 0x90],
        &[0x0f, 0x1f, 0],
        &[0x0f, 0x1f, 0x40, 0],
        &[0x0f, 0x1f, 0x44, 0, 0],
        &[0x66, 0x0f, 0x1f, 0x44, 0, 0],
        &[0x0f, 0x1f, 0x80, 0, 0, 0, 0],
        &[0x0f, 0x1f, 0x84, 0, 0, 0, 0, 0],
        &[0x66, 0x0f, 0x1f, 0x84, 0, 0, 0, 0, 0],
        &[0x66, 0x2e, 0x0f, 0x1f, 0x84, 0, 0, 0, 0, 0],
        &[0x66, 0x66, 0x2e, 0x0f, 0x1f, 0x84, 0, 0, 0, 0, 0],
    ];
    ALL[room.min(ALL.len()) - 1]
}

/// Returns where the distance goes.
pub(super) fn write_jump(
    bytes: &mut Vec<u8>,
    condition: Option<u8>,
    is_short: bool,
) -> (u32, Field) {
    match (condition, is_short) {
        (None, true) => bytes.extend([0xeb, 0]),
        (Some(it), true) => bytes.extend([0x70 | it, 0]),
        (None, false) => bytes.extend([0xe9, 0, 0, 0, 0]),
        (Some(it), false) => bytes.extend([0x0f, 0x80 | it, 0, 0, 0, 0]),
    }
    match is_short {
        true => (1, Field::Branch8),
        false => (1 + condition.is_some() as u32, Field::Branch32),
    }
}

impl Memory {
    fn is_only_a_symbol(&self) -> bool {
        self.base.is_none()
            && self.index.is_none()
            && self.segment < 0x64
            && self.displacement.known().is_none()
            && self.displacement.minus == 0
    }
}

/// Turns `mov $0, register` of seven bytes into `lea 0(%rip), register`.
pub(super) fn load_address(code: &mut [u8]) {
    code[0] = 0x48 | (code[0] & 1) << 2;
    code[1] = 0x8d;
    code[2] = (code[2] & 7) << 3 | 5;
}

/// From a prefix without effect to ModRM. It gives way to the byte without which the address goes by the instruction pointer.
pub(super) fn make_address_fixed(code: &mut [u8]) {
    code.rotate_left(1);
    if let [.., modrm, index] = code {
        (*modrm, *index) = (*modrm ^ 1, 0x25);
    }
}

const MOST_PREFIXES: usize = 8;

#[derive(Default)]
struct Code {
    bytes: [u8; 32],
    len: usize,
}

impl Code {
    fn push(&mut self, byte: u8) {
        self.bytes[self.len] = byte;
        self.len += 1;
    }
    fn push_unless_zero(&mut self, byte: u8) {
        self.bytes[self.len] = byte;
        self.len += (byte != 0) as usize;
    }
    fn push_number(&mut self, number: i64, size: u8) {
        self.bytes[self.len..self.len + 8].copy_from_slice(&number.to_le_bytes());
        self.len += size as usize;
    }
}

impl Assembler {
    fn x64_register(&mut self, t: &mut Text<'_>) -> Res<Option<Register>> {
        let mut behind = *t;
        let (has_prefix, state) = (behind.eat(b'%'), &self.shared.x64);
        if !has_prefix && !state.is_unusual() {
            return Ok(None);
        }
        let name = behind.word();
        if let Some(&it) = state.aliases.get(name).filter(|_| !has_prefix) {
            *t = behind;
            return Ok(Some(it));
        }
        let is_meant = has_prefix || state.syntax != Syntax::Att;
        let Some(mut it) = register(&Lower::new(name)).filter(|_| is_meant) else {
            return match has_prefix {
                true => Err(format!("bad register \"{}\"", lossy(name))),
                false => Ok(None),
            };
        };
        if it.class == X87 && behind.eat(b'(') {
            it.number = Some(self.number(&mut behind)?)
                .filter(|it| (0..8).contains(it))
                .ok_or("bad register")? as u8;
            behind.expect(b')')?;
        }
        *t = behind;
        Ok(Some(it))
    }

    /// False if something else gets the name.
    pub(super) fn name_register(&mut self, name: &[u8], t: &mut Text<'_>) -> Res<bool> {
        let it = self.x64_register(t)?;
        let former = put(&mut self.shared.x64.aliases, name, it);
        if former != it {
            self.remember(Former::RegisterOfX64(name.to_vec(), former));
        }
        Ok(it.is_some())
    }

    fn set_index(memory: &mut Memory, index: Register, scale: i64) -> Res {
        if !matches!(scale, 1 | 2 | 4 | 8) || memory.index.is_some() {
            return Err("bad address".into());
        }
        (memory.index, memory.log_of_scale) = (Some(index), scale.trailing_zeros() as u8);
        Ok(())
    }

    fn operand_of_att(&mut self, t: &mut Text<'_>) -> Res<Operand> {
        if t.eat(b'$') {
            return self.expression(t).map(Operand::Immediate);
        }
        let mut it = Memory {
            is_bare: !t.eat(b'*'),
            ..Memory::default()
        };
        if let Some(register) = self.x64_register(t)? {
            if register.class != Segment || !t.eat(b':') {
                return Ok(Operand::Register(register));
            }
            (it.segment, it.is_bare) = (prefix_for(register), false);
            t.eat(b'*');
        }
        let mut behind = *t;
        if !(behind.eat(b'(')
            && (matches!(behind.peek(), b'%' | b',') || self.x64_register(&mut behind)?.is_some()))
        {
            it.displacement = self.expression(t)?;
        }
        if !t.eat(b'(') {
            return Ok(Operand::Memory(it));
        }
        (it.base, it.is_bare) = (self.x64_register(t)?, false);
        if t.eat(b',') {
            let mut behind = *t;
            let index = if behind.eat(b'%') && (behind.eat_word(b"riz") || behind.eat_word(b"eiz"))
            {
                *t = behind;
                None
            } else {
                self.x64_register(t)?
            };
            t.eat(b',');
            let scale = if t.peek() == b')' { 1 } else { self.number(t)? };
            if let Some(index) = index {
                Self::set_index(&mut it, index, scale)?;
            }
        }
        t.expect(b')')?;
        Ok(match it.base {
            Some(
                port @ Register {
                    size: 2,
                    number: 2,
                    class: General,
                },
            ) => Operand::Register(port),
            _ => Operand::Memory(it),
        })
    }

    fn terms_of_address(&mut self, t: &mut Text<'_>, it: &mut Memory) -> Res {
        loop {
            let operator = if t.eat(b'-') {
                Operator::Subtract
            } else {
                Operator::Add
            };
            t.eat(b'+');
            let mut behind = *t;
            let digits = behind.word();
            if let Some(register) = self.x64_register(t)? {
                if register.class == Segment {
                    it.segment = prefix_for(register);
                    t.expect(b':')?;
                    continue;
                } else if t.eat(b'*') {
                    Self::set_index(it, register, self.product(t)?.known().unwrap_or(0))?;
                } else if it.base.is_none() && register.class != Vector {
                    it.base = Some(register);
                } else {
                    Self::set_index(it, register, 1)?;
                }
            } else if let [scale @ b'1'..=b'8'] = *digits
                && behind.eat(b'*')
                && let Some(register) = self.x64_register(&mut behind)?
            {
                Self::set_index(it, register, (scale - b'0') as i64)?;
                *t = behind;
            } else {
                let value = self.product(t)?;
                it.displacement = self.combine(operator, it.displacement, value);
            }
            // Registers count as zero.
            if !matches!(t.peek(), b'+' | b'-' | b']') && !self.target.is_linux() {
                it.displacement = self.rest_of_expression(it.displacement, t, 1)?;
            }
            if t.eat(b']') {
                return Ok(());
            } else if !matches!(t.at(0), b'+' | b'-') {
                return Err("bad address".into());
            }
        }
    }

    fn operand_of_intel(&mut self, t: &mut Text<'_>) -> Res<Operand> {
        if t.eat_word(b"offset") {
            if t.eat_word(b"flat") {
                t.expect(b':')?;
            }
            return self.expression(t).map(Operand::Immediate);
        }
        let mut behind = *t;
        if behind.eat(b'[')
            && size_named(&Lower::new(behind.word())).is_some()
            && behind.eat_word(b"ptr")
        {
            t.eat(b'[');
            let inner = self.operand_of_intel(t)?;
            return t.expect(b']').map(|()| inner);
        }
        let mut it = Memory {
            is_bare: true,
            ..Memory::default()
        };
        behind = *t;
        if let Some(size) = size_named(&Lower::new(behind.word()))
            && let broadcast = behind.eat_word(b"bcst").then_some(0)
            && (broadcast.is_some() || behind.eat_word(b"ptr") || behind.peek() == b'[')
        {
            (it.size, it.broadcast, it.is_bare, *t) = (size, broadcast, false, behind);
        } else if !t.eat_word(b"short") && t.eat_word(b"near") {
            t.eat_word(b"ptr");
        }
        if let Some(register) = self.x64_register(t)? {
            if register.class != Segment || !t.eat(b':') {
                return Ok(Operand::Register(register));
            }
            (it.segment, it.is_bare) = (prefix_for(register), false);
        }
        if t.peek() != b'[' {
            it.displacement = self.expression(t)?;
        }
        while t.eat(b'[') {
            it.is_bare = false;
            self.terms_of_address(t, &mut it)?;
            if matches!(t.peek(), b'+' | b'-') {
                let more = self.expression(t)?;
                it.displacement = self.combine(Operator::Add, it.displacement, more);
            }
        }
        if let (
            Some(base),
            Some(
                index @ Register {
                    class: General,
                    number: 4,
                    ..
                },
            ),
            0,
        ) = (it.base, it.index, it.log_of_scale)
        {
            (it.base, it.index) = (Some(index), Some(base));
        }
        Ok(
            match it.is_bare && it.displacement.plus == 0
                || it.is_bare && it.displacement.minus != 0
            {
                true => Operand::Immediate(it.displacement),
                false => Operand::Memory(it),
            },
        )
    }

    fn decorations(&mut self, t: &mut Text<'_>, of: &mut Instruction) -> Res {
        while t.eat(b'{') {
            let word = Lower::new(t.take_while(|c| c != b'}').trim_ascii());
            t.expect(b'}')?;
            match (&*word, of.operands.last_mut()) {
                (b"z", _) => of.zeroes = true,
                (b"rn-sae" | b"sae", _) => of.rounding = Some(0),
                (b"rd-sae", _) => of.rounding = Some(1),
                (b"ru-sae", _) => of.rounding = Some(2),
                (b"rz-sae", _) => of.rounding = Some(3),
                ([b'%', b'k', it @ b'1'..=b'7'] | [b'k', it @ b'1'..=b'7'], _) => {
                    of.mask = it - b'0'
                }
                ([b'1', b't', b'o', count @ ..], Some(Operand::Memory(it))) => {
                    it.broadcast = Some(self.number(&mut Text(count))? as u8);
                }
                _ => return Err(format!("unexpected \"{}\"", lossy(&word))),
            }
        }
        Ok(())
    }

    pub(super) fn x64_instruction(&mut self, name: &[u8], t: &mut Text<'_>) -> Res {
        let (mut it, mut name) = (Instruction::default(), Lower::new(name));
        loop {
            if let Some(prefix) = prefix_named(&name) {
                match prefix {
                    0x40..0x50 => it.rex |= prefix,
                    _ if it.prefixes.len() == MOST_PREFIXES => return Err("too long".into()),
                    _ => it.prefixes.push(prefix),
                }
                if t.is_over() {
                    let so_far = self.prefixes_ahead();
                    self.emit_prefixes(&it)?;
                    let (end, count) = (self.place(), it.prefixes.len() + (it.rex != 0) as usize);
                    let end = [end.section, end.gaps, end.offset];
                    self.prefixes = (end, so_far.saturating_add(count as u8));
                    return Ok(());
                }
                t.eat(b'/');
            } else if !name.is_empty() {
                break;
            } else {
                t.expect(b'{').map_err(|_| "instruction expected")?;
                match &*Lower::new(t.word()) {
                    b"vex" | b"vex2" => it.asked_for = Some(Encoding::Vex),
                    b"vex3" => (it.asked_for, it.has_long_vex) = (Some(Encoding::Vex), true),
                    b"evex" => it.asked_for = Some(Encoding::Evex),
                    b"disp32" => it.has_long_displacement = true,
                    b"disp8" => it.has_displacement = true,
                    b"load" => it.stores = Some(false),
                    b"store" => it.stores = Some(true),
                    b"nooptimize" => {}
                    _ => return Err("unknown prefix".into()),
                }
                t.expect(b'}')?;
            }
            name = Lower::new(t.word());
        }
        if let Some(dot) = bun_highway::narrow::index_of_char(&name, b'.') {
            match &name[dot..] {
                b".s" => it.takes_other_form = true,
                b".d8" => it.has_displacement = true,
                b".d32" => it.has_long_displacement = true,
                _ => return Err("unknown instruction".into()),
            }
            name = Lower::new(&name[..dot]);
        }
        if let [b',', b'p', hint @ (b't' | b'n'), ..] = *t.0 {
            t.take(3);
            it.prefixes.push(if hint == b't' { 0x3e } else { 0x2e });
        } else if matches!(*name, [b'l', b'o', b'o', b'p', .., b'l']) {
            it.prefixes.push(0x67);
        }
        let is_intel = self.shared.x64.is_intel();
        while !t.is_over() {
            if t.at(0) != b'{' {
                let operand = if is_intel {
                    self.reads_operands_of_intel = true;
                    let operand = self.operand_of_intel(t);
                    self.reads_operands_of_intel = false;
                    operand?
                } else {
                    self.operand_of_att(t)?
                };
                it.operands.push(operand);
            }
            self.decorations(t, &mut it)?;
            if !t.eat(b',') {
                break;
            }
        }
        if !is_intel && !name.starts_with(b"enter") {
            it.operands.reverse();
        }
        match it.operands[..] {
            [to @ Operand::Register(_), Operand::Immediate(_)] if name.starts_with(b"imul") => {
                it.operands.insert(1, to)
            }
            [to @ Operand::Register(_)]
                if matches!(*name, [b'c', b'l', b'r'] | [b'c', b'l', b'r', _]) =>
            {
                name = Lower::new(&[b"xor", &name[3..]].concat());
                it.operands.push(to);
            }
            [Operand::Immediate(value)] if *name == *b"int" && value.known() == Some(3) => {
                self.emit_prefixes(&it)?;
                return self.emit(&[0xcc]);
            }
            [
                Operand::Register(
                    to @ Register {
                        class: General,
                        size: 4 | 8,
                        ..
                    },
                ),
                Operand::Immediate(value),
            ] if matches!(&*name, b"mov" | b"movl" | b"movq")
                && value.plus != 0
                && value.minus == 0 =>
            {
                self.emit_prefixes(&it)?;
                self.leave_blank(3, Field::NumberOrAddress, value);
                let rex = 0x40 | to.size & 8 | to.number >> 3;
                return self.emit(&[rex, 0xc7, 0xc0 | to.number & 7, 0, 0, 0, 0]);
            }
            _ => {}
        }
        let mut is_known = false;
        for has_suffix in [false, true] {
            let mut name = &*name;
            if has_suffix {
                let (&last, rest) = name.split_last().ok_or("instruction expected")?;
                match last {
                    b'b' => it.size = 1,
                    b'w' => it.size = 2,
                    b'l' => it.size = 4,
                    b'd' if matches!(
                        rest,
                        b"ins" | b"outs" | b"movs" | b"cmps" | b"stos" | b"lods" | b"scas"
                    ) =>
                    {
                        it.size = 4
                    }
                    b'q' => it.size = 8,
                    b'x'..=b'z' if name[0] == b'v' => it.length = Some(last - b'x'),
                    _ => break,
                }
                name = rest;
            }
            let forms = self.shared.x64.forms.named(name, read_forms);
            is_known |= !forms.is_empty();
            let mut fitting = self.shared.x64.forms.all[forms]
                .iter()
                .filter_map(|form| Some((*form, it.fit(form)?)));
            let Some(mut found) = fitting.next() else {
                continue;
            };
            let stores = matches!(found.0.operands[0][0], b'E' | b'Q' | b'W');
            if it.takes_other_form
                || (it.stores).map_or_else(
                    || name.starts_with(b"vmov") && it.is_shorter_as_a_store(),
                    |it| it != stores,
                )
            {
                found = fitting
                    .find(|it| it.0.encoding == found.0.encoding)
                    .unwrap_or(found);
            }
            let (mut form, (size, length)) = found;
            // An old mistake that has become the rule.
            if !is_intel
                && matches!(form.opcode, 0xdc | 0xde)
                && matches!(name, [b'f', b's' | b'd', ..])
            {
                form.tail = form.tail.map(|it| it ^ 8);
            }
            return self.encode_x64(&form, &it, size, length);
        }
        Err(if is_known {
            "invalid operands"
        } else {
            "unknown instruction"
        }
        .into())
    }

    fn emit_prefixes(&mut self, of: &Instruction) -> Res {
        self.emit(&of.prefixes)?;
        self.emit(&[of.rex][..(of.rex != 0) as usize])
    }

    /// For what does not know the name of one.
    pub(super) fn note_if_prefix(&mut self, from: Place) {
        let (end, so_far) = (self.place(), self.prefixes);
        if end.offset == from.offset + 1
            && let [
                ..,
                0xf0 | 0xf2 | 0xf3 | 0x2e | 0x3e | 0x40..0x50 | 0x64..0x68,
            ] = *self.section().bytes
        {
            self.end_of_data = None;
            let follows = so_far.0 == [from.section, from.gaps, from.offset];
            let count = (follows as u8 * so_far.1).saturating_add(1);
            self.prefixes = ([end.section, end.gaps, end.offset], count);
        }
    }

    /// In statements of their own.
    fn prefixes_ahead(&self) -> u8 {
        let (here, (end, count)) = (self.place(), self.prefixes);
        ([here.section, here.gaps, here.offset] == end) as u8 * count
    }

    fn jump(&mut self, condition: Option<u8>, to: Value, is_long: bool) -> Res {
        let (here, name) = (self.place(), self.name_of(to.plus));
        let may_become_weak =
            self.within != Within::Function && !name.is_empty() && !self.is_private(name);
        let is_near = match self.symbols[to.plus as usize].meaning {
            Meaning::Label(Place { section, gaps, .. })
                if (section, gaps) == (here.section, here.gaps) && !may_become_weak =>
            {
                self.distance_from(here, to)
                    .map(|it| fits_signed(it.saturating_sub(2), 1))
            }
            _ => None,
        };
        if is_near.is_none() && !is_long && to.part == Part::All {
            self.leave_gap(2, Filling::Jump { condition, to });
            return Ok(());
        }
        let mut code = Vec::new();
        let (ahead, field) = write_jump(&mut code, condition, is_near == Some(true) && !is_long);
        self.leave_blank(ahead as usize, field, to);
        self.emit(&code)
    }

    fn encode_x64(&mut self, form: &Form, it: &Instruction, operand_size: u8, length: u8) -> Res {
        let (mut reg, mut vvvv, mut opcode, mut tail) = (form.digit, 0, form.opcode, form.tail);
        let (mut rm, mut needs_rex, mut forbids_rex) = (None, false, false);
        let mut immediates = [None; 2];
        let mut add =
            |value, field| immediates[immediates[0].is_some() as usize] = Some((value, field));
        let mut in_opcode = 0;
        for (&wanted @ [place, size], &operand) in form.operands.iter().zip(&it.operands) {
            match operand {
                _ if form.operands[0] == *b"**" => {}
                Operand::Immediate(value) => {
                    let bytes = match size {
                        b'1' => continue,
                        b'b' | b'B' | b's' => 1,
                        b'w' | b'W' => 2,
                        b'd' | b'D' => 4,
                        b'q' => 8,
                        _ => operand_size.min(4),
                    };
                    add(value, Field::Bytes(bytes));
                }
                Operand::Memory(Memory {
                    displacement: to, ..
                }) if place == b'J' => match size {
                    b'z' => {
                        self.emit_prefixes(it)?;
                        return self.jump(
                            (opcode != 0xeb).then_some(opcode & 15),
                            to,
                            it.has_long_displacement,
                        );
                    }
                    b'b' => add(to, Field::Branch8),
                    _ => add(to, Field::Branch32),
                },
                Operand::Memory(memory) if place == b'O' => {
                    add(memory.displacement, Field::Bytes(8))
                }
                Operand::Memory(_) => rm = Some((operand, wanted)),
                Operand::Register(register) => {
                    needs_rex |=
                        register.class == General && register.size == 1 && register.number >= 4;
                    forbids_rex |= register.class == High;
                    match (place, size) {
                        (b'G' | b'V' | b'P', _) | (_, b'r' | b'g') => reg = register.number,
                        (b'B' | b'H', _) | (b'K' | b'T', b'v') => vvvv = register.number,
                        (b'Z', _) => in_opcode = register.number,
                        (b'X', _) => tail = tail.map(|it| it + register.number),
                        (b'L', _) => add(
                            Value::of_number((register.number as i64) << 4),
                            Field::Bytes(1),
                        ),
                        (b'A' | b'a'..=b'z', _) => {}
                        _ => rm = Some((operand, wanted)),
                    }
                }
            }
        }
        if let ([Some((a, _)), Some((b, field))], 5) = (immediates, form.count) {
            immediates = [Some((self.combine(Operator::Or, a, b), field)), None];
        }
        opcode |= (form.sizes == b's' && operand_size != 1) as u8 | in_opcode & 7;
        let is_wide = form.is_wide || (operand_size == 8 && form.sizes != b'u');
        let (index, base) = match rm {
            Some((Operand::Register(it), _)) => (it.number >> 1 & 8, it.number),
            Some((Operand::Memory(it), _)) => (
                it.index.map_or(0, |it| it.number),
                it.base.map_or(0, |it| it.number),
            ),
            _ => (0, in_opcode),
        };
        let extensions = (reg >> 1 & 4) | (index >> 2 & 2) | (base >> 3 & 1);

        let mut code = Code::default();
        if form.prefixes[0] == 0x9b {
            self.emit(&[0x9b])?;
        }
        let mut prefixes_ahead = self.prefixes_ahead();
        self.emit(&it.prefixes)?;
        if matches!(rm, Some((Operand::Memory(it), _)) if it.is_only_a_symbol()) {
            code.push(0x3e);
            // It counts in front of the opcode only.
            let follows_prefix = prefixes_ahead != 0 && it.prefixes.is_empty();
            let is_rex = |it: &mut u8| follows_prefix && *it & 0xf0 == 0x40;
            if let Some(rex) = self.section().bytes.pop_if(is_rex) {
                code.push(rex);
                prefixes_ahead -= 1;
            }
        }
        let has_spare_byte = code.len != 0;
        let mut has_short_address = false;
        for operand in &it.operands {
            if let Operand::Memory(memory) = operand {
                let is_usual = rm.is_none()
                    && memory
                        .base
                        .is_some_and(|it| it.number == 7 || memory.segment == 0x3e);
                code.push_unless_zero(if is_usual { 0 } else { memory.segment });
                has_short_address |= memory.base.or(memory.index).is_some_and(|it| it.size == 4);
            }
        }
        code.push_unless_zero(0x67 * has_short_address as u8);
        let pp = [0, 0x66, 0xf3, 0xf2]
            .iter()
            .position(|&it| it == form.prefixes[0])
            .unwrap_or(0) as u8;
        let middle = (is_wide as u8) << 7 | (!vvvv & 15) << 3 | pp;
        match form.encoding {
            Encoding::Legacy => {
                code.push_unless_zero(0x66 * (operand_size == 2) as u8);
                form.prefixes
                    .into_iter()
                    .filter(|&it| it != 0x9b)
                    .for_each(|it| code.push_unless_zero(it));
                if is_wide || extensions != 0 || needs_rex || it.rex != 0 {
                    if forbids_rex {
                        return Err("ah, bh, ch and dh cannot be used here".into());
                    }
                    code.push(0x40 | (is_wide as u8) << 3 | extensions | it.rex);
                }
                code.push_unless_zero(0x0f * (form.map != 0) as u8);
                code.push_unless_zero([0, 0, 0x38, 0x3a][form.map as usize]);
            }
            Encoding::Vex
                if form.map == 1 && !is_wide && extensions & 3 == 0 && !it.has_long_vex =>
            {
                code.push(0xc5);
                code.push((!extensions & 4) << 5 | middle | length << 2);
            }
            Encoding::Vex | Encoding::Xop => {
                code.push(if form.encoding == Encoding::Vex {
                    0xc4
                } else {
                    0x8f
                });
                code.push(!extensions << 5 | form.map);
                code.push(middle | length << 2);
            }
            Encoding::Evex => {
                let is_special =
                    it.rounding.is_some() || it.memory().is_some_and(|it| it.broadcast.is_some());
                code.push(0x62);
                code.push(!extensions << 5 | !reg & 16 | form.map);
                code.push(middle | 4);
                code.push(
                    (it.zeroes as u8) << 7
                        | it.rounding.unwrap_or(length) << 5
                        | (is_special as u8) << 4
                        | (!(vvvv | index) & 16) >> 1
                        | it.mask,
                );
            }
        }
        code.push(opcode);

        let (reg, mut blank) = ((reg & 7) << 3, None);
        match rm {
            Some((Operand::Memory(memory), wanted)) => {
                let bytes = bytes_of_operand(wanted, operand_size, length);
                let scale = match memory.broadcast {
                    _ if form.encoding != Encoding::Evex => 1,
                    Some(count) => bytes.checked_div(count).unwrap_or(memory.size),
                    None if form.scale != 0 => form.scale,
                    None => bytes,
                };
                let needs_index = wanted[1] == b'i';
                blank = Self::address(
                    &mut code,
                    reg,
                    &memory,
                    scale.max(1),
                    [it.has_displacement, it.has_long_displacement],
                    needs_index,
                )?;
            }
            Some(_) => code.push(0xc0 | reg | base & 7),
            None if form.operands[0] == *b"Tr" => code.push(0xc0 | reg),
            None => {}
        }
        if let Some(it) = tail {
            code.push(it);
        }
        for (value, field) in immediates.into_iter().flatten() {
            let size = match field {
                Field::Bytes(size) => size,
                Field::Branch8 => 1,
                _ => 4,
            };
            let number = value
                .known()
                .filter(|_| field == Field::Bytes(size))
                .unwrap_or_else(|| {
                    self.leave_blank(code.len, field, value);
                    0
                });
            code.push_number(number, size);
        }
        if let Some((at, value, is_relative)) = blank {
            let field = match is_relative {
                true => Field::Operand32 {
                    ahead: ((at + it.prefixes.len()) as u8).saturating_add(prefixes_ahead),
                    behind: (code.len - at) as u8,
                    spare: at as u8 * has_spare_byte as u8,
                },
                false => Field::Bytes(4),
            };
            self.leave_blank(at, field, value);
        }
        self.emit(&code.bytes[..code.len])
    }

    /// Returns the place of a displacement that is not known yet, and whether it goes by the instruction pointer.
    fn address(
        code: &mut Code,
        reg: u8,
        it: &Memory,
        scale: u8,
        [is_given, is_long]: [bool; 2],
        needs_index: bool,
    ) -> Res<Option<(usize, Value, bool)>> {
        let is_general = |it: Register| it.class == General && it.size >= 4;
        let known = it.displacement.known();
        // A program lies too high for anything else.
        let is_relative =
            it.is_only_a_symbol() || it.base.is_some_and(|it| it.class == InstructionPointer);
        if it.base.is_some_and(|it| !is_general(it) && !is_relative)
            || it.index.is_some_and(|it| {
                is_relative || (it.class != Vector && (!is_general(it) || it.number == 4))
            })
        {
            return Err("bad address".into());
        }
        let index = it.log_of_scale << 6 | it.index.map_or(4, |it| it.number & 7) << 3;
        let short = known
            .filter(|it| it % scale as i64 == 0)
            .map(|it| it / scale as i64);
        let (mut size, mut number) = (4, known.unwrap_or(0));
        match it.base {
            _ if is_relative => code.push(reg | 5),
            None => {
                code.push(reg | 4);
                code.push(index | 5);
            }
            Some(base) => {
                let base = base.number & 7;
                if let Some(short) = short.filter(|&it| fits_signed(it, 1) && !is_long) {
                    (size, number) = ((short != 0 || base == 5 || is_given) as u8, short);
                }
                let mode = size.min(2) << 6;
                if it.index.is_some() || base == 4 || needs_index {
                    code.push(mode | reg | 4);
                    code.push(index | base);
                } else {
                    code.push(mode | reg | base);
                }
            }
        }
        let at = code.len;
        code.push_number(number, size);
        Ok(known
            .is_none()
            .then_some((at, it.displacement, is_relative)))
    }
}
