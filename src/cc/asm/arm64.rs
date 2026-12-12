use super::constraint::VECTOR0;
use super::directive::parse_float;
use super::expr::{Operator, Part, Value, parse_number};
use super::text::{Lower, Text};
use super::{Assembler, Blank, Field, Former, Forms, Place, Res, entries_of, put};
use crate::a64::bitmask;
use crate::ir::{I32, I64};
use crate::object::Kind;
use crate::util::lossy;
use std::collections::BTreeMap;

static TABLE: &[u8] = include_bytes!("arm64.txt");
pub(super) const NOP: u32 = 0xd503_201f;

#[derive(Default)]
pub(super) struct State {
    /// By `.req`.
    pub(super) aliases: BTreeMap<Vec<u8>, Vec<u8>>,
    forms: Forms<Form>,
}

#[derive(Copy, Clone)]
struct General {
    number: u32,
    is_wide: bool,
    is_stack_pointer: bool,
}

/// Apple names it once, with the instruction.
#[derive(Copy, Clone, PartialEq)]
enum Arrangement {
    Implied,
    /// The number of elements, or zero, and the logarithm of their size.
    Of(u8, u8),
}

#[derive(Copy, Clone)]
struct Vectors {
    first: u32,
    count: u32,
    is_list: bool,
    arrangement: Arrangement,
    index: Option<u32>,
}

/// `lsl`, `lsr`, `asr`, `ror`, `msl`, and from 8 on the extensions.
#[derive(Copy, Clone)]
struct Shift {
    kind: u32,
    amount: Option<u32>,
}
const LSL: u32 = 0;
const ROR: u32 = 3;
const MSL: u32 = 4;
const UXTB: u32 = 8;

#[derive(Copy, Clone)]
enum Offset {
    Fixed(Value),
    In(General, Option<Shift>),
}

#[derive(Copy, Clone)]
enum Operand {
    General(General),
    Scalar {
        number: u32,
        log: u8,
    },
    Vectors(Vectors),
    /// It may be a name that means something else in some places.
    Value {
        value: Value,
        condition: Option<u32>,
        control: Option<u32>,
    },
    Float(f64),
    SystemRegister(u32),
    Shift(Shift),
    Memory {
        base: u32,
        offset: Offset,
        moves_base: bool,
    },
}

/// An instruction with a number that is not known until all has been laid out.
pub(super) struct Late {
    at: Place,
    forms: core::ops::Range<usize>,
    operands: Vec<Operand>,
    origin: u32,
}

/// A register is a letter for its kind and one for its place: `d` bit 0, `n` 5, `a` 10, `m` 16, `+` none, for it follows the last one.
///
/// General: `W`, `X`, `R` both of one width, `Z` any. With the stack pointer: `Y` like `X`, `S` like `R`. The width is bit 31, or `30`. `N` copies it to bit 22.
/// Scalar: `b`, `h`, `s`, `d`, `q`, `F` by the type in bit 22, `E` an element, `D` twice that.
/// Vector: `V`, and behind the dot `T` elements, `L` twice their size in 128 bits, `P` twice their size and half their number.
/// In brackets where the index goes. In braces the number of registers.
///
/// The sizes of elements that there are, behind where they are told: `~` bit 22, `^` and `+` one bit there, `<` bit 10, `5` and `8` a single one from bit 16 or 19,
/// `@` and `%` as for loads, `-` nowhere. With `2` the name tells the half, and with `A` the order and the size.
#[derive(Copy, Clone)]
struct Form {
    operands: &'static [u8],
    bits: u32,
    is_upper: Option<bool>,
    is_wide: Option<bool>,
    place_of_label: Option<u8>,
}

fn words(text: &[u8]) -> impl Iterator<Item = &[u8]> + Clone {
    let mut t = Text(text);
    core::iter::from_fn(move || (!t.is_over()).then(|| t.take_while(|c| c != b' ')))
}

fn condition(name: &[u8]) -> Option<u32> {
    const ALL: &[u8; 32] = b"eqnecsccmiplvsvchilsgeltgtlealnv";
    let name: &[u8] = match name {
        b"hs" | b"nlast" => b"cs",
        b"lo" | b"ul" | b"last" => b"cc",
        b"none" => b"eq",
        b"any" => b"ne",
        b"first" => b"mi",
        b"nfrst" => b"pl",
        b"pmore" => b"hi",
        b"plast" => b"ls",
        b"tcont" => b"ge",
        b"tstop" => b"lt",
        _ => name,
    };
    ALL.as_chunks::<2>()
        .0
        .iter()
        .position(|it| it == name)
        .map(|it| it as u32)
}

fn read_entries(name: &'_ [u8], is_kept: impl Fn(&[u8]) -> bool, into: &mut Vec<Form>) {
    for [operands, entry] in entries_of(TABLE, name).filter(|it| is_kept(it[0])) {
        into.push(Form {
            operands,
            bits: parse_number(&[entry, b"h"].concat()).unwrap_or(0) as u32,
            is_upper: operands.ends_with(b" 2").then_some(false),
            is_wide: None,
            place_of_label: words(operands)
                .position(|it| it[0] == b'>')
                .map(|it| it as u8),
        });
    }
}

fn read_forms(name: &[u8], into: &mut Vec<Form>) {
    let first = into.len();
    read_entries(name, |_| true, into);
    if let Some(lower) = name.strip_suffix(b"2") {
        let first = into.len();
        read_entries(lower, |it| it.ends_with(b" 2"), into);
        into[first..]
            .iter_mut()
            .for_each(|it| it.is_upper = Some(true));
    }
    if into.len() != first {
        return;
    }
    let branches: [[&[u8]; 2]; 3] = [[b"b.", b"b.*"], [b"bc.", b"bc.*"], [b"b", b"b.*"]];
    let branch = branches
        .into_iter()
        .find_map(|[start, entry]| Some((entry, condition(name.strip_prefix(start)?)?)));
    if let Some((entry, condition)) = branch {
        read_entries(entry, |_| true, into);
        into[first].bits = into[first].bits & !15 | condition;
        return;
    }
    let (name, size) = match name {
        [rest @ .., b'b'] => (rest, Some(0)),
        [rest @ .., b'h'] => (rest, Some(1)),
        _ => (name, None),
    };
    let (name, acquires, releases) = match name {
        [rest @ .., b'a', b'l'] => (rest, 1, 1),
        [rest @ .., b'a'] => (rest, 1, 0),
        [rest @ .., b'l'] => (rest, 0, 1),
        _ => (name, 0, 0),
    };
    read_entries(name, |it| it.ends_with(b" A"), into);
    for it in &mut into[first..] {
        it.bits |= match name.starts_with(b"cas") {
            true => acquires << 22 | releases << 15,
            false => acquires << 23 | releases << 22,
        };
        if let Some(size) = size {
            (it.bits, it.is_wide) = (it.bits & !(3 << 30) | size << 30, Some(false));
        }
    }
}

fn log_of(letter: u8) -> Option<u8> {
    b"bhsdq"
        .iter()
        .position(|it| *it == letter)
        .map(|it| it as u8)
}

fn decimal(digits: &[u8]) -> Option<u32> {
    let is_plain = matches!(digits, [b'0'..=b'9'] | [b'1'..=b'9', b'0'..=b'9']);
    is_plain.then(|| digits.iter().fold(0, |all, c| all * 10 + (c - b'0') as u32))
}

fn arrangement(name: &[u8]) -> Option<Arrangement> {
    let (&letter, count) = name.split_last()?;
    let count = if count.is_empty() { 0 } else { decimal(count)? };
    Some(Arrangement::Of(count as u8, log_of(letter)?))
}

fn register(name: &[u8]) -> Option<Operand> {
    let general = |number, is_wide, is_stack_pointer| {
        Some(Operand::General(General {
            number,
            is_wide,
            is_stack_pointer,
        }))
    };
    match name {
        b"sp" | b"wsp" => general(31, name == b"sp", true),
        b"xzr" | b"wzr" => general(31, name == b"xzr", false),
        b"fp" => general(29, true, false),
        b"lr" => general(30, true, false),
        b"ip0" | b"ip1" => general(16 + (name == b"ip1") as u32, true, false),
        [kind @ (b'x' | b'w'), digits @ ..] => {
            general(decimal(digits).filter(|&it| it < 31)?, *kind == b'x', false)
        }
        [b'v', rest @ ..] => {
            let dot = bun_highway::narrow::index_of_char(rest, b'.');
            Some(Operand::Vectors(Vectors {
                first: decimal(&rest[..dot.unwrap_or(rest.len())]).filter(|&it| it < 32)?,
                count: 1,
                is_list: false,
                arrangement: dot.map_or(Some(Arrangement::Implied), |it| {
                    arrangement(&rest[it + 1..])
                })?,
                index: None,
            }))
        }
        [letter, digits @ ..] => Some(Operand::Scalar {
            number: decimal(digits).filter(|&it| it < 32)?,
            log: log_of(*letter)?,
        }),
        [] => None,
    }
}

pub(super) fn number_of_register(name: &[u8]) -> Option<u8> {
    let name = match name {
        [b'r', digits @ ..] => [b"x", digits].concat(),
        [b'z', digits @ ..] => [b"v", digits].concat(),
        _ => name.to_vec(),
    };
    Some(match register(&name)? {
        Operand::General(it) if it.number != 31 || it.is_stack_pointer => it.number as u8,
        Operand::Scalar { number, .. } | Operand::Vectors(Vectors { first: number, .. }) => {
            VECTOR0 + number as u8
        }
        _ => return None,
    })
}

fn kind_of_shift(name: &[u8]) -> Option<u32> {
    const ALL: [&[u8]; 16] = [
        b"lsl", b"lsr", b"asr", b"ror", b"msl", b"-", b"-", b"-", b"uxtb", b"uxth", b"uxtw",
        b"uxtx", b"sxtb", b"sxth", b"sxtw", b"sxtx",
    ];
    ALL.iter().position(|it| *it == name).map(|it| it as u32)
}

fn prefetch(name: &[u8]) -> Option<i64> {
    let [b'p', a, b, level @ .., c, d, e, f] = name else {
        return None;
    };
    let find = |among: &[&[u8]], it: &[u8]| among.iter().position(|known| *known == it);
    let purpose = find(&[b"ld", b"li", b"st"], &[*a, *b])?;
    let level = find(&[b"l1", b"l2", b"l3", b"slc"], level)?;
    Some((purpose << 3 | level << 1 | find(&[b"keep", b"strm"], &[*c, *d, *e, *f])?) as i64)
}

fn system_register(name: &[u8]) -> Option<u32> {
    if let Some([_, entry]) = entries_of(TABLE, &[b"$", name].concat()).next() {
        return parse_number(&[entry, b"h"].concat()).map(|it| it as u32);
    }
    let numbered: [(&[u8], u32, u32); 6] = [
        (b"pmevcntr", 0x5f40, 31),
        (b"pmevtyper", 0x5f60, 31),
        (b"amevcntr0", 0x5ea0, 4),
        (b"amevtyper0", 0x5eb0, 4),
        (b"amevcntr1", 0x5ee0, 16),
        (b"amevtyper1", 0x5ef0, 16),
    ];
    let numbered = numbered.into_iter().find_map(|(start, first, count)| {
        let number = decimal(name.strip_prefix(start)?.strip_suffix(b"_el0")?)?;
        (number < count).then_some(first + number)
    });
    if numbered.is_some() {
        return numbered;
    }
    let (mut t, mut all) = (Text(name.strip_prefix(b"s")?), 0);
    for bits in [0, 3, 4, 4, 3] {
        t.eat(b'c');
        all = all << bits | decimal(t.take_while(|c| c != b'_'))?;
        t.take(1);
    }
    Some(all & 0xffff ^ 0x8000)
}

/// What eight bits can hold.
fn small_float(value: f64) -> Option<u32> {
    let bits = value.to_bits();
    let exponent = (bits >> 52 & 0x7ff) as i32 - 1023;
    (bits << 16 == 0 && (-3..=4).contains(&exponent)).then(|| {
        ((bits >> 63) as u32) << 7 | ((exponent + 3) as u32 ^ 4) << 4 | (bits >> 48) as u32 & 15
    })
}

fn within(number: i64, bits: u32) -> Option<u32> {
    (number >> bits == 0).then_some(number as u32)
}

fn within_signed(number: i64, bits: u32) -> Option<u32> {
    (number >> (bits - 1) == number >> 63).then_some(number as u32 & ((1 << bits) - 1))
}

fn scaled(number: i64, log: u32) -> Option<i64> {
    (number.trailing_zeros() >= log).then_some(number >> log)
}

pub(super) fn aim(code: &mut [u8], kind: Kind, distance: i64) -> Res {
    let words = scaled(distance, 2);
    let bits = match kind {
        Kind::Branch26 => words.and_then(|it| within_signed(it, 26)),
        Kind::Branch19 => words.and_then(|it| Some(within_signed(it, 19)? << 5)),
        Kind::Branch14 => words.and_then(|it| Some(within_signed(it, 14)? << 5)),
        _ => within_signed(distance, 21).map(|it| (it & 3) << 29 | it >> 2 << 5),
    };
    let word = code
        .first_chunk_mut()
        .ok_or("this holds nothing but zeros")?;
    *word = (u32::from_le_bytes(*word) | bits.ok_or("the target is out of reach")?).to_le_bytes();
    Ok(())
}

fn agree<T: Copy + PartialEq>(known: &mut Option<T>, value: T) -> Option<()> {
    (*known.get_or_insert(value) == value).then_some(())
}

struct Attempt<'a> {
    bits: u32,
    operands: &'a [Operand],
    bits_for_width: u32,
    is_wide: Option<bool>,
    sizes: &'static [u8],
    element: Option<u8>,
    is_full: Option<bool>,
    last_register: u32,
    is_last_wide: bool,
    bytes_of_list: i64,
    blank: Option<(Kind, Value)>,
    is_late: bool,
}

impl Attempt<'_> {
    fn next(&mut self) -> Option<Operand> {
        let (first, rest) = self.operands.split_first()?;
        self.operands = rest;
        Some(*first)
    }

    fn value(&mut self) -> Option<Value> {
        match self.next()? {
            Operand::Value { value, .. } => Some(value),
            _ => None,
        }
    }

    fn known(&mut self, value: Value) -> Option<i64> {
        self.is_late |= value.known().is_none();
        value.known()
    }

    fn number(&mut self) -> Option<i64> {
        let value = self.value()?;
        self.known(value)
    }

    fn optional_shift(&mut self) -> Option<Shift> {
        let Operand::Shift(it) = *self.operands.first()? else {
            return None;
        };
        self.next();
        Some(it)
    }

    fn width(&self) -> u32 {
        32 << (self.is_wide == Some(true)) as u32
    }

    fn set_element(&mut self, log: u8) -> Option<()> {
        agree(&mut self.element, log)?;
        let (rule, letters) = self.sizes.split_first()?;
        bun_highway::narrow::index_of_char(letters, *b"bhsdq".get(log as usize)?)?;
        let log = log as u32;
        self.bits |= match rule {
            b'~' => log << 22,
            b'^' => (log & 1) << 22,
            b'+' => (log - 1) << 22,
            b'<' => log << 10,
            b'5' => 1 << (16 + log),
            b'8' => 1 << (19 + log),
            b'@' => (log & 3) << 30 | log >> 2 << 23,
            b'%' => (log - 2) << 30,
            _ => 0,
        };
        Some(())
    }

    fn put(&mut self, number: u32, places: &[u8]) -> Option<()> {
        for place in places {
            match place {
                b'd' => self.bits |= number,
                b'n' => self.bits |= number << 5,
                b'a' => self.bits |= number << 10,
                b'm' => self.bits |= number << 16,
                b'+' if number != (self.last_register + 1).min(31)
                    || self.last_register & 1 > number / 31 =>
                {
                    return None;
                }
                _ => {}
            }
        }
        self.last_register = number;
        Some(())
    }

    fn general(&mut self, kind: u8, places: &[u8]) -> Option<()> {
        let Operand::General(it) = self.next()? else {
            return None;
        };
        if it.number == 31 && it.is_stack_pointer != matches!(kind, b'S' | b'Y') {
            return None;
        }
        match kind {
            b'R' | b'S' => {
                agree(&mut self.is_wide, it.is_wide)?;
                self.bits |= self.bits_for_width * it.is_wide as u32;
            }
            b'Z' => {}
            _ if it.is_wide != (kind != b'W') => return None,
            _ => {}
        }
        self.is_last_wide = it.is_wide;
        self.put(it.number, places)
    }

    fn scalar(&mut self, kind: u8, places: &[u8]) -> Option<()> {
        let Operand::Scalar { number, log } = self.next()? else {
            return None;
        };
        match kind {
            b'E' => self.set_element(log)?,
            b'D' => self.set_element(log.checked_sub(1)?)?,
            b'F' => {
                agree(&mut self.element, log)?;
                self.bits |= [3, 0, 1].get(log.checked_sub(1)? as usize)? << 22;
            }
            _ if log_of(kind)? != log => return None,
            _ => {}
        }
        self.put(number, places)
    }

    fn arranged(&mut self, it: Vectors, wanted: &[u8]) -> Option<()> {
        let Arrangement::Of(count, log) = it.arrangement else {
            return Some(());
        };
        let bytes = (count as u32) << log;
        match wanted {
            b"T" | b"P" if it.index.is_some() => self.set_element(log),
            b"T" | b"P" => {
                self.set_element(log.checked_sub((wanted == b"P") as u8)?)?;
                let may_be_one = wanted == b"P" || self.sizes.ends_with(b"1");
                agree(&mut self.is_full, bytes == 16)
                    .filter(|()| bytes == 16 || (bytes == 8 && (count > 1 || may_be_one)))
            }
            b"L" => self
                .set_element(log.checked_sub(1)?)
                .filter(|()| bytes == 16),
            _ => (arrangement(wanted)? == it.arrangement).then_some(()),
        }
    }

    fn vector(&mut self, word: &[u8]) -> Option<()> {
        let Operand::Vectors(it @ Vectors { is_list: false, .. }) = self.next()? else {
            return None;
        };
        let mut t = Text(word);
        let places = t.take_while(|c| c != b'.');
        t.take(1);
        let wanted = t.take_while(|c| c != b'[');
        self.arranged(it, wanted)?;
        self.put(it.first, places)?;
        let Some(index) = it.index else {
            return t.0.is_empty().then_some(());
        };
        let log = match wanted {
            b"T" => self.element? as u32,
            b"P" => self.element? as u32 + 1,
            b"h" => 1,
            b"d" => 3,
            _ => 2,
        };
        within((index as i64) << log, 4)?;
        self.bits |= match t.0 {
            b"[]" if log == 1 && it.first > 15 => return None,
            b"[]" => {
                let spread = index << (log - 1);
                spread >> 2 << 11 | (spread & 3) << 20
            }
            b"[5]" => index << (17 + log),
            b"[4]" => index << (11 + log),
            b"[12]" => index << 12,
            b"[1]" if index == 1 => 0,
            _ => return None,
        };
        Some(())
    }

    fn list(&mut self, word: &[u8]) -> Option<()> {
        let Operand::Vectors(it @ Vectors { is_list: true, .. }) = self.next()? else {
            return None;
        };
        if word == b"{t}" {
            self.bits |= (it.count - 1) << 13 | it.first << 5;
            return self.arranged(it, b"16b");
        }
        if it.count != (word[1] - b'0') as u32 || it.index.is_some() != word.ends_with(b"[]") {
            return None;
        }
        self.arranged(it, b"T")?;
        let log = self.element? as u32;
        self.bits |= it.first;
        self.bytes_of_list = match word.len() {
            3 => (it.count as i64) << (3 + self.is_full? as u32),
            _ => (it.count as i64) << log,
        };
        if let Some(index) = it.index {
            let lane = within((index as i64) << log, 4)? | (log == 3) as u32;
            self.bits |= log.min(2) << 14 | lane >> 3 << 30 | (lane & 7) << 10;
        }
        Some(())
    }

    fn load_or_store(&mut self, offset: Offset, moves_base: bool) -> Option<()> {
        const SCALED: u32 = 1 << 24;
        let log = match self.bits & 0xc480_0000 {
            0x0480_0000 => 4,
            _ => self.bits >> 30,
        };
        let value = match offset {
            Offset::In(index, shift) => {
                let Shift { kind, amount } = shift.unwrap_or(Shift {
                    kind: LSL,
                    amount: None,
                });
                let option = if kind == LSL {
                    3
                } else {
                    kind.checked_sub(UXTB)?
                };
                let scales = amount == Some(log);
                self.bits = self.bits & !SCALED
                    | 1 << 21
                    | index.number << 16
                    | option << 13
                    | (scales as u32) << 12
                    | 2 << 10;
                let is_sound = option & 2 != 0 && index.is_wide == (option & 1 != 0) && !moves_base;
                return (is_sound && (scales || amount.unwrap_or(0) == 0)).then_some(());
            }
            Offset::Fixed(value) if !self.operands.is_empty() => {
                self.value().filter(|_| value.known() == Some(0))?
            }
            Offset::Fixed(value) if moves_base => {
                self.bits |= 2 << 10;
                value
            }
            Offset::Fixed(value) if value.part != Part::All => {
                let kind = match value.part {
                    Part::OffsetOfWordInTable => Kind::OffsetInTable,
                    _ => Kind::OffsetInPage,
                };
                self.blank = Some((kind, value));
                return Some(());
            }
            Offset::Fixed(value) => {
                let number = self.known(value)?;
                self.bits = match scaled(number, log).and_then(|it| within(it, 12)) {
                    Some(it) => self.bits | it << 10,
                    None => self.bits & !SCALED | within_signed(number, 9)? << 12,
                };
                return Some(());
            }
        };
        self.bits = self.bits & !SCALED | within_signed(self.known(value)?, 9)? << 12 | 1 << 10;
        Some(())
    }

    fn memory(&mut self, word: &[u8]) -> Option<()> {
        let Operand::Memory {
            base,
            offset,
            moves_base,
        } = self.next()?
        else {
            return None;
        };
        if let [b'[', place, b']', b'!'] = *word {
            return self.put(base, &[place]).filter(|()| moves_base);
        }
        self.bits |= base << 5;
        if word == b"[*]" {
            return self.load_or_store(offset, moves_base);
        }
        let Offset::Fixed(value) = offset else {
            return None;
        };
        let mut number = self.known(value)?;
        let moves_behind = !self.operands.is_empty();
        if (moves_behind && (number != 0 || moves_base || word == b"[a]"))
            || ((moves_behind || moves_base) && !matches!(word, b"[p]" | b"[t]" | b"[a]" | b"[v]"))
        {
            return None;
        }
        if word == b"[v]" {
            self.bits |= match self.next() {
                None => 0,
                Some(Operand::General(it)) if it.is_wide && it.number != 31 => {
                    1 << 23 | it.number << 16
                }
                Some(Operand::Value { value, .. }) if self.known(value)? == self.bytes_of_list => {
                    1 << 23 | 31 << 16
                }
                _ => return None,
            };
            return (number == 0 && !moves_base).then_some(());
        }
        if moves_behind {
            number = self.number()?;
        }
        let mode = if moves_behind {
            1
        } else {
            2 + moves_base as u32
        };
        self.bits |= match word {
            b"[0]" if number == 0 => 0,
            b"[9]" => within_signed(number, 9)? << 12,
            b"[g]" => within_signed(scaled(number, 4)?, 9)? << 12,
            b"[t]" => within_signed(scaled(number, 4)?, 9)? << 12 | mode << 10,
            b"[a]" => {
                let it = within_signed(scaled(number, 3)?, 10)?;
                it >> 9 << 22 | (it & 0x1ff) << 12 | (moves_base as u32) << 11
            }
            b"[p]" | b"[np]" => {
                let log = match self.bits & 0xc440_0000 {
                    0x4000_0000 => 4,
                    bits if bits & 1 << 26 != 0 => 2 + (bits >> 30),
                    bits => 2 + (bits >> 31),
                };
                within_signed(scaled(number, log)?, 7)? << 15
                    | if word == b"[p]" { mode << 23 } else { 0 }
            }
            _ => return None,
        };
        Some(())
    }

    fn label(&mut self, word: &[u8]) -> Option<()> {
        let value = self.value()?;
        let kind = match word {
            b">26" => Kind::Branch26,
            b">19" => Kind::Branch19,
            b">14" => Kind::Branch14,
            b">adr" => Kind::Near21,
            _ => Kind::Page21,
        };
        let Some(distance) = value.known() else {
            self.blank = Some((kind, value));
            return Some(());
        };
        let mut code = self.bits.to_le_bytes();
        aim(
            &mut code,
            kind,
            if kind == Kind::Page21 {
                scaled(distance, 12)?
            } else {
                distance
            },
        )
        .ok()?;
        self.bits = u32::from_le_bytes(code);
        Some(())
    }

    fn addend(&mut self) -> Option<()> {
        let value = self.value()?;
        let shift = self.optional_shift();
        if value.part == Part::OffsetInPage {
            self.blank = Some((Kind::OffsetInPage, value));
            return shift.is_none().then_some(());
        }
        let mut number = self.known(value)?;
        if self.width() == 32 && number >> 31 == 1 {
            number = number as i32 as i64;
        }
        self.bits ^= ((number < 0) as u32) << 30;
        number = number.checked_abs()?;
        self.bits |= match shift {
            Some(Shift {
                kind: LSL,
                amount: Some(12),
            }) => 1 << 22 | within(number, 12)? << 10,
            Some(Shift {
                kind: LSL,
                amount: Some(0),
            }) => within(number, 12)? << 10,
            None if number >> 12 == 0 => (number as u32) << 10,
            None => 1 << 22 | within(scaled(number, 12)?, 12)? << 10,
            _ => return None,
        };
        Some(())
    }

    fn immediate(&mut self, kind: &[u8]) -> Option<()> {
        if kind == b"add" {
            return self.addend();
        } else if matches!(kind, b"f" | b"fv" | b"0.0") {
            let value = match self.next()? {
                Operand::Float(it) => it,
                Operand::Value { value, .. } => value.known()? as f64,
                _ => return None,
            };
            if kind == b"0.0" {
                return (value.to_bits() == 0).then_some(());
            }
            let it = small_float(value)?;
            self.bits |= if kind == b"f" {
                it << 13
            } else {
                it >> 5 << 16 | (it & 31) << 5
            };
            return Some(());
        }
        let value = self.value()?;
        let (mut number, width) = (self.known(value)?, self.width());
        if value.part == Part::HalfWithSign {
            self.bits = self.bits & !(3 << 29) | ((number >= 0) as u32) << 30;
            number ^= number >> 63;
        }
        let bits_of_element = 8 << self.element.unwrap_or(0) as i64;
        let of_width = |it: i64| match width {
            32 => matches!(number >> 32, 0 | -1).then_some(it as u32 as u64),
            _ => Some(it as u64),
        };
        let one_half = |it: u64| {
            let half = (it.trailing_zeros() & 63) / 16;
            Some(half << 21 | within((it >> (half * 16)) as i64, 16)? << 5)
        };
        let log_of_width = width.trailing_zeros();
        self.bits |= match kind {
            b"0" if number == 0 => 0,
            b"all" if number == bits_of_element => 0,
            b"log" | b"nlog" => {
                let it = of_width(if kind == b"log" { number } else { !number })?;
                bitmask(if width == 64 { I64 } else { I32 }, it as i64)?
            }
            b"movz" => one_half(of_width(number)?)?,
            b"movn" => one_half(of_width(!number)?)?,
            b"lsl" => {
                let by = within(number, log_of_width)?;
                (by.wrapping_neg() & (width - 1)) << 16 | (width - 1 - by) << 10
            }
            b"lsr" => within(number, log_of_width)? << 16 | (width - 1) << 10,
            b"ins" | b"ext" => {
                let (first, count) = (
                    within(number, log_of_width)?,
                    within(self.number()?.checked_sub(1)?, log_of_width)?,
                );
                match kind {
                    _ if first + count >= width => return None,
                    b"ins" => (first.wrapping_neg() & (width - 1)) << 16 | count << 10,
                    _ => first << 16 | (first + count) << 10,
                }
            }
            b"bit" => {
                let it = within(number, 5 + self.is_last_wide as u32)?;
                it >> 5 << 31 | (it & 31) << 19
            }
            b"tag" => within(scaled(number, 4)?, 6)? << 16,
            b"fix" if (1..=width as i64).contains(&number) => (64 - number as u32) << 10,
            b"shl" if (0..bits_of_element).contains(&number) => {
                ((bits_of_element + number) as u32) << 16
            }
            b"shr" if (1..=bits_of_element).contains(&number) => {
                ((2 * bits_of_element - number) as u32) << 16
            }
            b"rot11" | b"rot13" if number % 90 == 0 => {
                within(number / 90, 2)? << decimal(&kind[3..])?
            }
            b"rot12" if matches!(number, 90 | 270) => (number as u32 / 180) << 12,
            b"m8" | b"m64" => {
                let it = match kind {
                    b"m8" => within(number, 8).or_else(|| within_signed(number, 8))?,
                    _ => number
                        .to_le_bytes()
                        .iter()
                        .rev()
                        .try_fold(0, |all, &byte| {
                            matches!(byte, 0 | 255).then_some(all << 1 | byte as u32 & 1)
                        })?,
                };
                it >> 5 << 16 | (it & 31) << 5
            }
            _ => {
                let mut t = Text(kind);
                let is_signed = t.eat(b's');
                let at = decimal(t.take_while(|c| c != b':'))?;
                let bits = decimal(t.0.get(1..)?).unwrap_or(log_of_width);
                (if is_signed {
                    within_signed(number, bits)?
                } else {
                    within(number, bits)?
                }) << at
            }
        };
        Some(())
    }

    fn shift(&mut self, word: &[u8]) -> Option<()> {
        let shift = self.optional_shift();
        let Shift { kind, amount } = shift.unwrap_or(Shift {
            kind: LSL,
            amount: None,
        });
        let (amount, width) = (amount.unwrap_or(0), self.width());
        self.bits |= match word {
            b"sh" | b"sr" if kind < ROR + (word == b"sr") as u32 && amount < width => {
                kind << 22 | amount << 10
            }
            b"ex" if amount <= 4 => {
                let option = if kind == LSL {
                    2 + self.is_last_wide as u32
                } else {
                    kind.checked_sub(UXTB)?
                };
                if (self.is_last_wide && width != 64)
                    || (!self.is_last_wide && width == 64 && option & 3 == 3)
                {
                    return None;
                }
                option << 13 | amount << 10
            }
            b"l16" if kind == LSL && amount % 16 == 0 && amount < width => (amount / 16) << 21,
            b"l8" if kind == LSL && amount % 8 == 0 && amount < 8 << self.element? => {
                (amount / 8) << 13
            }
            b"msl" if kind == MSL && matches!(amount, 8 | 16) => (amount / 16) << 12,
            _ => return None,
        };
        Some(())
    }

    fn operand(&mut self, word: &[u8]) -> Option<()> {
        match *word {
            [b'#', ref kind @ ..] => self.immediate(kind),
            [b'[', ..] => self.memory(word),
            [b'{', ..] => self.list(word),
            [b'>', ..] => self.label(word),
            [b'V', ref rest @ ..] => self.vector(rest),
            [
                kind @ (b'R' | b'S' | b'W' | b'X' | b'Y' | b'Z'),
                ref places @ ..,
            ] => self.general(kind, places),
            [b's', b'h' | b'r'] | [b'e' | b'l' | b'm', ..] => self.shift(word),
            [b's', b'y', b's'] => {
                let Operand::SystemRegister(it) = self.next()? else {
                    return None;
                };
                self.bits ^= it << 5;
                Some(())
            }
            [b'c' | b'!', ..] => {
                let Operand::Value {
                    condition, control, ..
                } = self.next()?
                else {
                    return None;
                };
                self.bits |= match word {
                    b"cc" => condition? << 12,
                    b"!cc" => (condition.filter(|&it| it < 14)? ^ 1) << 12,
                    _ => control? << decimal(&word[1..])?,
                };
                Some(())
            }
            [kind, ref places @ ..] => self.scalar(kind, places),
            [] => None,
        }
    }
}

enum Outcome {
    Done(u32, Option<(Kind, Value)>),
    Late,
    DoesNotFit,
}

fn attempt(form: Form, operands: &[Operand]) -> Outcome {
    let is_operand = |it: &&[u8]| {
        !matches!(
            it[0],
            b'~' | b'^' | b'+' | b'<' | b'@' | b'%' | b'-' | b'0'..=b'9' | b'A' | b'N'
        )
    };
    let mut it = Attempt {
        bits: form.bits,
        operands,
        bits_for_width: 1 << 31,
        is_wide: form.is_wide,
        sizes: b"",
        element: None,
        is_full: form.is_upper,
        last_register: 0,
        is_last_wide: false,
        bytes_of_list: 0,
        blank: None,
        is_late: false,
    };
    for word in words(form.operands).filter(|it| !is_operand(it)) {
        match word {
            b"30" => it.bits_for_width = 1 << 30,
            b"N" => it.bits_for_width |= 1 << 22,
            b"2" | b"A" => {}
            _ => it.sizes = word,
        }
    }
    match words(form.operands)
        .filter(is_operand)
        .try_for_each(|word| it.operand(word))
    {
        Some(()) if it.operands.is_empty() => Outcome::Done(
            it.bits | ((it.is_full == Some(true)) as u32) << 30,
            it.blank,
        ),
        None if it.is_late => Outcome::Late,
        _ => Outcome::DoesNotFit,
    }
}

impl Assembler {
    fn arm64_register(&self, t: &mut Text<'_>) -> Option<Operand> {
        let mut behind = *t;
        let (word, aliases) = (behind.word(), &self.shared.arm64.aliases);
        let dot = bun_highway::narrow::index_of_char(word, b'.').unwrap_or(word.len());
        let alias = (!aliases.is_empty()).then(|| aliases.get(&word[..dot].to_ascii_lowercase()));
        let it = match alias.flatten() {
            Some(to) => register(&[to, &*Lower::new(&word[dot..])].concat())?,
            None => register(&Lower::new(word))?,
        };
        *t = behind;
        Some(it)
    }

    fn index_of_element(&mut self, t: &mut Text<'_>) -> Res<Option<u32>> {
        if !t.eat(b'[') {
            return Ok(None);
        }
        let index = within(self.number(t)?, 4).ok_or("bad index")?;
        t.expect(b']')?;
        Ok(Some(index))
    }

    fn list_of_vectors(&mut self, t: &mut Text<'_>) -> Res<Operand> {
        let vector = |t: &mut Text<'_>| match self.arm64_register(t) {
            Some(Operand::Vectors(it)) => Ok(it),
            _ => Err("vector register expected"),
        };
        let mut it = Vectors {
            is_list: true,
            ..vector(t)?
        };
        while !t.eat(b'}') {
            let is_range = t.eat(b'-');
            if !is_range {
                t.expect(b',')?;
            }
            let (next, count) = (vector(t)?, it.count);
            it.count = (next.first.wrapping_sub(it.first) & 31) + 1;
            if it.count > 4
                || (!is_range && it.count != count + 1)
                || next.arrangement != it.arrangement
            {
                return Err("bad list of registers".into());
            }
        }
        if t.at(0) == b'.' {
            it.arrangement =
                arrangement(&Lower::new(&t.word()[1..])).ok_or("bad list of registers")?;
        }
        it.index = self.index_of_element(t)?;
        Ok(Operand::Vectors(it))
    }

    fn shift_operand(&mut self, t: &mut Text<'_>) -> Res<Option<Shift>> {
        let mut behind = *t;
        let Some(kind) = kind_of_shift(&Lower::new(behind.word())) else {
            return Ok(None);
        };
        *t = behind;
        t.eat(b'#');
        if matches!(t.peek(), 0 | b']' | b',') {
            return Ok(Some(Shift { kind, amount: None }));
        }
        let amount = Some(within(self.number(t)?, 6).ok_or("bad shift")?);
        Ok(Some(Shift { kind, amount }))
    }

    /// With the number of the sixteen bits that are asked for.
    fn value_with_modifier(&mut self, t: &mut Text<'_>) -> Res<(Value, Option<u32>)> {
        t.eat(b'#');
        if !t.eat(b':') {
            return Ok((self.expression(t)?, None));
        }
        let name = Lower::new(t.word());
        t.expect(b':')?;
        let value = self.expression(t)?;
        let part = match (&*name, value.known()) {
            (b"lo12", Some(number)) => return Ok((Value::of_number(number & 0xfff), None)),
            (b"lo12", _) => Part::OffsetInPage,
            (b"pg_hi21" | b"pg_hi21_nc", _) => Part::Page,
            (b"got", _) => Part::PageOfWord,
            (b"got_lo12", _) => Part::OffsetOfWordInPage,
            (b"gotpage_lo15", _) => Part::OffsetOfWordInTable,
            ([b'a', b'b', b's', b'_', b'g', group @ b'0'..=b'3', rest @ ..], _) => {
                let group = (group - b'0') as u32;
                let mut compute =
                    |operator, a, b: i64| self.combine(operator, a, Value::of_number(b));
                if rest != b"_s" {
                    let shifted = compute(Operator::ShiftRight, value, group as i64 * 16);
                    return Ok((compute(Operator::And, shifted, 0xffff), Some(group)));
                }
                let moved_up = compute(Operator::Xor, value, i64::MIN);
                let shifted = compute(Operator::ShiftRight, moved_up, group as i64 * 16);
                let by = (1u64 << (63 - group * 16)) as i64;
                let (value, part) = (compute(Operator::Subtract, shifted, by), Part::HalfWithSign);
                return Ok((Value { part, ..value }, Some(group)));
            }
            _ => return Err(format!("unsupported: :{}:", lossy(&name))),
        };
        Ok((Value { part, ..value }, None))
    }

    fn address_operand(&mut self, t: &mut Text<'_>) -> Res<Operand> {
        let base = match self.arm64_register(t) {
            Some(Operand::General(it))
                if it.is_wide && (it.number != 31 || it.is_stack_pointer) =>
            {
                it.number
            }
            _ => return Err("bad address".into()),
        };
        let mut offset = Offset::Fixed(Value::default());
        if t.eat(b',') {
            offset = match self.arm64_register(t) {
                Some(Operand::General(index)) if !index.is_stack_pointer => Offset::In(
                    index,
                    if t.eat(b',') {
                        self.shift_operand(t)?
                    } else {
                        None
                    },
                ),
                Some(_) => return Err("bad address".into()),
                None => Offset::Fixed(self.value_with_modifier(t)?.0),
            };
        }
        t.expect(b']')?;
        Ok(Operand::Memory {
            base,
            offset,
            moves_base: t.eat(b'!'),
        })
    }

    fn arm64_operand(
        &mut self,
        name: &[u8],
        may_be_label: bool,
        t: &mut Text<'_>,
        into: &mut Vec<Operand>,
    ) -> Res {
        let plain = |value| Operand::Value {
            value,
            condition: None,
            control: None,
        };
        let mut behind = *t;
        let word = Lower::new(behind.word());
        let is_condition = behind.is_over()
            && condition(&word).is_some()
            && matches!(
                name,
                [b'c', b's' | b'i' | b'n' | b'c', ..] | [b'f', b'c', b's' | b'c', ..]
            );
        let operand = if t.eat(b'[') {
            self.address_operand(t)?
        } else if t.eat(b'{') {
            self.list_of_vectors(t)?
        } else if t.eat(b'=') {
            let size = match into.last() {
                Some(
                    Operand::General(General { is_wide: false, .. })
                    | Operand::Scalar { log: 2, .. },
                ) => 4,
                Some(Operand::Scalar { log: 4, .. }) => 16,
                _ => 8,
            };
            if size == 16 {
                let number = self.long_number(t.item())?;
                let label = self.literal(Value::of_number(number as i64), size);
                self.literal(Value::of_number((number >> 64) as i64), 8);
                plain(Value::of_symbol(label))
            } else {
                let value = self.expression(t)?;
                plain(Value::of_symbol(self.literal(value, size)))
            }
        } else if may_be_label {
            plain(self.value_with_modifier(t)?.0)
        } else if !is_condition && let Some(mut it) = self.arm64_register(t) {
            if let Operand::Vectors(it) = &mut it {
                it.index = self.index_of_element(t)?;
            }
            t.eat(b'!');
            it
        } else if matches!(name, b"mrs" | b"msr") {
            t.word();
            Operand::SystemRegister(system_register(&word).ok_or("unknown system register")?)
        } else if let Some(number) =
            prefetch(&word).filter(|_| into.is_empty() && name.starts_with(b"prf"))
        {
            t.word();
            plain(Value::of_number(number))
        } else if let Some(it) = if into.len() > 1 {
            self.shift_operand(t)?
        } else {
            None
        } {
            Operand::Shift(it)
        } else if let Some(it) = self.float_in_bits(name, t, into.last()) {
            Operand::Float(it)
        } else if let Some(it) = (name[0] == b'f').then(|| t.clone().item()).and_then(|it| {
            let digits = it.strip_prefix(b"#").unwrap_or(it).trim_ascii();
            Some((
                parse_float(digits).filter(|_| !digits[0].is_ascii_alphabetic())?,
                it.len(),
            ))
        }) {
            t.take(it.1);
            match it.0 as i64 {
                whole if (whole as f64).to_bits() == it.0.to_bits() => {
                    plain(Value::of_number(whole))
                }
                _ => Operand::Float(it.0),
            }
        } else {
            let (value, group) = self.value_with_modifier(t)?;
            let control = word
                .strip_prefix(b"c")
                .and_then(decimal)
                .filter(|&it| it < 16);
            into.push(Operand::Value {
                value,
                condition: condition(&word),
                control,
            });
            into.extend(group.map(|it| {
                Operand::Shift(Shift {
                    kind: LSL,
                    amount: Some(it * 16),
                })
            }));
            return Ok(());
        };
        into.push(operand);
        Ok(())
    }

    /// GNU means the bits of the number, LLVM those in the instruction.
    fn float_in_bits(&self, name: &[u8], t: &mut Text<'_>, to: Option<&Operand>) -> Option<f64> {
        let mut behind = *t;
        behind.eat(b'#');
        let word = (name == b"fmov").then(|| behind.word())?;
        let bits = parse_number(word).filter(|_| word.starts_with(b"0x"))? as u64;
        let is_double = matches!(
            to,
            Some(
                Operand::Scalar { log: 3, .. }
                    | Operand::Vectors(Vectors {
                        arrangement: Arrangement::Of(_, 3),
                        ..
                    })
            )
        );
        *t = behind;
        Some(match bits {
            0..256 if bits != 0 || !self.target.is_linux() => {
                let exponent = ((bits >> 4 & 7) ^ 4) + 1020;
                f64::from_bits(bits >> 7 << 63 | exponent << 52 | (bits & 15) << 48)
            }
            _ if is_double => f64::from_bits(bits),
            _ => f32::from_bits(bits as u32) as f64,
        })
    }

    pub(super) fn name_arm64_register(&mut self, name: &[u8], to: Option<Vec<u8>>) {
        let former = put(&mut self.shared.arm64.aliases, name, to);
        self.remember(Former::RegisterOfArm64(name.to_vec(), former));
    }

    pub(super) fn begin_arm64_instruction(&mut self) -> Res {
        match self.target.is_linux() {
            true => self.align_instruction(),
            false => Ok(()),
        }
    }

    pub(super) fn arm64_instruction(&mut self, name: &[u8], t: &mut Text<'_>) -> Res {
        let lower = Lower::new(name);
        if t.eat_word(b".req") {
            let (name, to) = (name.to_ascii_lowercase(), t.word().to_ascii_lowercase());
            let aliases = &self.shared.arm64.aliases;
            if !aliases.contains_key(&name) && register(&name).is_none() {
                let to = aliases.get(&to).cloned().unwrap_or(to);
                self.name_arm64_register(&name, Some(to));
            }
            return Ok(());
        }
        let (mut name, mut of_all) = (&*lower, None);
        if let Some(dot) = bun_highway::narrow::index_of_char(name, b'.')
            && let Some(it) = arrangement(&name[dot + 1..])
        {
            (name, of_all) = (&name[..dot], Some(it));
        }
        let mut forms = 0..0;
        if matches!(
            name,
            b"bti"
                | b"cfp"
                | b"cosp"
                | b"cpp"
                | b"dc"
                | b"dmb"
                | b"dsb"
                | b"dvp"
                | b"gcsb"
                | b"ic"
                | b"isb"
                | b"msr"
                | b"psb"
                | b"smstart"
                | b"smstop"
                | b"tsb"
        ) {
            let mut behind = *t;
            let with_word = [name, b".", &Lower::new(behind.word())].concat();
            behind.eat(b',');
            if name != b"msr" || self.arm64_register(&mut behind.clone()).is_none() {
                forms = self.shared.arm64.forms.named(&with_word, read_forms);
            }
            if !forms.is_empty() {
                *t = behind;
            }
        }
        let is_with_word = !forms.is_empty();
        if !is_with_word {
            forms = self.shared.arm64.forms.named(name, read_forms);
        }
        if forms.is_empty() {
            return Err("unknown instruction".into());
        }
        self.begin_arm64_instruction()?;
        let mut all = self.shared.arm64.forms.all[forms.clone()].iter();
        let place_of_label = all.find_map(|it| it.place_of_label);
        let mut operands = Vec::with_capacity(5);
        while !t.is_over() {
            let may_be_label = place_of_label == Some(operands.len() as u8);
            let name = if is_with_word { b"." } else { name };
            self.arm64_operand(name, may_be_label, t, &mut operands)?;
            if !t.eat(b',') {
                break;
            }
        }
        let first_vectors = operands.iter_mut().find_map(|it| match it {
            Operand::Vectors(it) => Some(it),
            _ => None,
        });
        if let (Some(it), Some(of_all)) = (first_vectors, of_all) {
            it.arrangement = of_all;
        }
        let (at, origin) = (self.place(), self.origin);
        let bits = self
            .encode_arm64(forms.clone(), &operands, at)?
            .unwrap_or_else(|| {
                self.late.push(Late {
                    at,
                    forms,
                    operands,
                    origin,
                });
                0
            });
        self.emit(&bits.to_le_bytes())
    }

    /// None if it is too early.
    fn encode_arm64(
        &mut self,
        forms: core::ops::Range<usize>,
        operands: &[Operand],
        at: Place,
    ) -> Res<Option<u32>> {
        for &form in &self.shared.arm64.forms.all[forms] {
            match attempt(form, operands) {
                Outcome::Done(bits, blank) => {
                    let origin = self.origin;
                    let blank = blank.map(|(kind, value)| Blank {
                        at,
                        field: Field::OfInstruction(kind),
                        value,
                        origin,
                    });
                    self.blanks.extend(blank);
                    return Ok(Some(bits));
                }
                Outcome::Late => return Ok(None),
                Outcome::DoesNotFit => {}
            }
        }
        Err("invalid operands".into())
    }

    pub(super) fn encode_what_was_late(&mut self) -> Res {
        for mut it in core::mem::take(&mut self.late) {
            self.origin = it.origin;
            for operand in &mut it.operands {
                if let Operand::Value { value, .. }
                | Operand::Memory {
                    offset: Offset::Fixed(value),
                    ..
                } = operand
                {
                    *value = self.resolve_use(*value);
                }
            }
            let bits = self
                .encode_arm64(it.forms, &it.operands, it.at)?
                .ok_or("constant expected")?;
            let (bytes, at) = (
                &mut self.sections[it.at.section as usize].bytes,
                it.at.offset as usize,
            );
            (bytes.get_mut(at..at + 4))
                .ok_or("this holds nothing but zeros")?
                .copy_from_slice(&bits.to_le_bytes());
        }
        Ok(())
    }
}
