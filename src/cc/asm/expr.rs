use super::text::{Lower, Text};
use super::{Assembler, MOST_BYTES, Meaning, Res};
use crate::object::Binding;
use crate::target::System;
use crate::types::Steps;
use crate::util::lossy;

/// What is wanted of a symbol other than its address.
#[derive(Copy, Clone, Default, PartialEq)]
pub(super) enum Part {
    #[default]
    All,
    /// A word that holds the address.
    Word,
    Page,
    OffsetInPage,
    PageOfWord,
    OffsetOfWordInPage,
    /// From the page on which the first of those words lies.
    OffsetOfWordInTable,
    FromStartOfProgram,
    /// Sixteen bits of a number, whose sign is to fill the rest.
    HalfWithSign,
}

/// `plus - minus + number`. The symbol 0 stands for none.
#[derive(Copy, Clone, Default)]
pub(super) struct Value {
    pub(super) plus: u32,
    pub(super) minus: u32,
    pub(super) number: i64,
    pub(super) part: Part,
}

impl Value {
    pub(super) fn of_number(number: i64) -> Value {
        Value {
            number,
            ..Value::default()
        }
    }
    pub(super) fn of_symbol(plus: u32) -> Value {
        Value {
            plus,
            ..Value::default()
        }
    }
    pub(super) fn known(self) -> Option<i64> {
        (self.plus == 0 && self.minus == 0).then_some(self.number)
    }
    fn negated(self) -> Value {
        Value {
            plus: self.minus,
            minus: self.plus,
            number: self.number.wrapping_neg(),
            part: Part::All,
        }
    }
    /// None if that takes more than two symbols.
    fn and(self, other: Value) -> Option<Value> {
        let either = |a: u32, b: u32| (a == 0 || b == 0).then_some(a | b);
        Some(Value {
            plus: either(self.plus, other.plus)?,
            minus: either(self.minus, other.minus)?,
            number: self.number.wrapping_add(other.number),
            part: if self.part != Part::All {
                self.part
            } else {
                other.part
            },
        })
    }
}

#[derive(Copy, Clone, PartialEq)]
pub(super) enum Operator {
    Multiply,
    Divide,
    Remainder,
    ShiftLeft,
    ShiftRight,
    ShiftRightWithSign,
    Or,
    And,
    Xor,
    OrNot,
    Add,
    Subtract,
    Equal,
    NotEqual,
    Less,
    LessOrEqual,
    Greater,
    GreaterOrEqual,
    Both,
    Either,
}
use Operator::*;

fn compute(operator: Operator, a: i64, b: i64) -> i64 {
    match operator {
        Multiply => a.wrapping_mul(b),
        Divide => a.checked_div(b).unwrap_or(a),
        Remainder => a.checked_rem(b).unwrap_or(0),
        ShiftLeft => a.unbounded_shl(b as u32),
        ShiftRight => (a as u64).unbounded_shr(b as u32) as i64,
        ShiftRightWithSign => a.unbounded_shr(b as u32),
        Or => a | b,
        And => a & b,
        Xor => a ^ b,
        OrNot => a | !b,
        Add => a.wrapping_add(b),
        Subtract => a.wrapping_sub(b),
        Equal => -((a == b) as i64),
        NotEqual => -((a != b) as i64),
        Less => -((a < b) as i64),
        LessOrEqual => -((a <= b) as i64),
        Greater => -((a > b) as i64),
        GreaterOrEqual => -((a >= b) as i64),
        Both => (a != 0 && b != 0) as i64,
        Either => (a != 0 || b != 0) as i64,
    }
}

fn part_named(name: &[u8]) -> Option<Part> {
    Some(match &*Lower::new(name) {
        b"plt" => Part::All,
        b"gotpcrel" | b"gotpcrel_norelax" | b"got" => Part::Word,
        b"page" => Part::Page,
        b"pageoff" => Part::OffsetInPage,
        b"gotpage" => Part::PageOfWord,
        b"gotpageoff" => Part::OffsetOfWordInPage,
        b"imgrel" => Part::FromStartOfProgram,
        _ => return None,
    })
}

/// With its length.
fn operator_at(t: Text<'_>) -> Option<(Operator, usize)> {
    Some(match [t.at(0), t.at(1)] {
        [b'<', b'<'] => (ShiftLeft, 2),
        [b'>', b'>'] => (ShiftRight, 2),
        [b'=', b'='] => (Equal, 2),
        [b'!', b'='] | [b'<', b'>'] => (NotEqual, 2),
        [b'<', b'='] => (LessOrEqual, 2),
        [b'>', b'='] => (GreaterOrEqual, 2),
        [b'&', b'&'] => (Both, 2),
        [b'|', b'|'] => (Either, 2),
        [c, _] => {
            let at = b"*/%|&^!+-<>".iter().position(|it| *it == c)?;
            const ALL: [Operator; 11] = [
                Multiply, Divide, Remainder, Or, And, Xor, OrNot, Add, Subtract, Less, Greater,
            ];
            (ALL[at], 1)
        }
    })
}

fn operator_of_intel_at(mut t: Text<'_>) -> Option<(Operator, usize)> {
    let word = Lower::new(t.word());
    let operator = match &*word {
        b"mod" => Remainder,
        b"shl" => ShiftLeft,
        b"shr" => ShiftRight,
        b"or" => Or,
        b"and" => And,
        b"xor" => Xor,
        _ => return None,
    };
    Some((operator, word.len()))
}

fn number_in(digits: &[u8], base: u32) -> Option<u128> {
    let mut digits = digits.iter().map(|&c| (c as char).to_digit(base));
    digits.try_fold(0, |all: u128, it| {
        Some(all.wrapping_mul(base as u128).wrapping_add(it? as u128))
    })
}

pub(super) fn parse_number(word: &[u8]) -> Option<u128> {
    let suffixes = word
        .iter()
        .rev()
        .take_while(|c| matches!(**c | 32, b'u' | b'l'));
    match word[..word.len() - suffixes.count()] {
        [b'0', b'x' | b'X', ref digits @ ..] => number_in(digits, 16),
        [ref digits @ .., b'h' | b'H'] => number_in(digits, 16),
        [b'0', b'b' | b'B', ref digits @ ..] => number_in(digits, 2),
        [b'0', ref digits @ ..] => number_in(digits, 8),
        ref digits => number_in(digits, 10),
    }
}

const MOST_LEVELS: u32 = 300;

impl Assembler {
    fn rank(&self, operator: Operator) -> u8 {
        let [usual, on_macos, of_intel] = match operator {
            Multiply | Divide | Remainder => [6, 6, 8],
            ShiftLeft | ShiftRight | ShiftRightWithSign => [6, 4, 6],
            And => [5, 2, 4],
            Xor => [5, 2, 3],
            Or | OrNot => [5, 2, 2],
            Add | Subtract => [4, 5, 7],
            Both => [2, 1, 1],
            Either => [1, 1, 1],
            _ => [3, 3, 5],
        };
        if self.reads_operands_of_intel && !self.target.is_linux() {
            of_intel
        } else if self.target.system == System::MacOs {
            on_macos
        } else {
            usual
        }
    }

    pub(super) fn expression(&mut self, t: &mut Text<'_>) -> Res<Value> {
        self.binary(t, 1)
    }

    /// One whose value has to be known by now.
    pub(super) fn number(&mut self, t: &mut Text<'_>) -> Res<i64> {
        let value = self.expression(t)?;
        value.known().ok_or_else(|| "constant expected".into())
    }

    /// Without additions and what ranks below them.
    pub(super) fn product(&mut self, t: &mut Text<'_>) -> Res<Value> {
        self.binary(t, self.rank(Add) + 1)
    }

    fn binary(&mut self, t: &mut Text<'_>, least: u8) -> Res<Value> {
        let left = self.unary(t)?;
        self.rest_of_expression(left, t, least)
    }

    pub(super) fn rest_of_expression(
        &mut self,
        mut left: Value,
        t: &mut Text<'_>,
        least: u8,
    ) -> Res<Value> {
        loop {
            t.peek();
            let in_words = || operator_of_intel_at(*t).filter(|_| self.shared.x64.is_intel());
            match operator_at(*t).or_else(in_words) {
                Some((mut operator, len)) if self.rank(operator) >= least => {
                    if operator == ShiftRight && self.target.system == System::Windows {
                        operator = ShiftRightWithSign;
                    }
                    t.take(len);
                    // An address in brackets follows.
                    if operator == Add && self.reads_operands_of_intel && t.peek() == b'[' {
                        return Ok(left);
                    }
                    let right = self.binary(t, self.rank(operator) + 1)?;
                    left = self.combine(operator, left, right);
                }
                _ => return Ok(left),
            }
        }
    }

    pub(super) fn combine(&mut self, operator: Operator, a: Value, b: Value) -> Value {
        self.try_to_combine(operator, [a, b], 0, &mut Steps::new())
            .unwrap_or_else(|| Value::of_symbol(self.nameless(Meaning::Computed(operator, a, b))))
    }

    fn try_to_combine(
        &self,
        operator: Operator,
        [a, b]: [Value; 2],
        level: u32,
        steps: &mut Steps,
    ) -> Option<Value> {
        match (operator, a.known(), b.known()) {
            (_, Some(a), Some(b)) => Some(Value::of_number(compute(operator, a, b))),
            (Add, ..) => Some(self.simplify(a.and(b)?, level, steps)),
            (Subtract, ..) => Some(self.simplify(a.and(b.negated())?, level, steps)),
            (Equal | NotEqual | Less | LessOrEqual | Greater | GreaterOrEqual, ..) => {
                let distance = self.simplify(a.and(b.negated())?, level, steps).known()?;
                Some(Value::of_number(compute(operator, distance, 0)))
            }
            _ => None,
        }
    }

    fn meaning_of(&self, symbol: u32, level: u32, steps: &mut Steps) -> Option<Value> {
        match self.symbols[symbol as usize].meaning {
            _ if level == MOST_LEVELS || !steps.take() => None,
            Meaning::Equal(value) => Some(self.simplify(value, level + 1, steps)),
            Meaning::Computed(operator, a, b) => {
                let both = [a, b].map(|it| self.simplify(it, level + 1, steps));
                self.try_to_combine(operator, both, level + 1, steps)
            }
            _ => None,
        }
    }

    /// By what is known so far.
    pub(super) fn resolve(&self, value: Value) -> Value {
        self.simplify(value, 0, &mut Steps::new())
    }

    /// What is long to follow is followed once.
    pub(super) fn settle_numbers(&mut self) {
        let all = 1..self.symbols.len() as u32;
        for symbol in all.clone().chain(all.rev()) {
            let value = self.meaning_of(symbol, MOST_LEVELS - 8, &mut Steps::new());
            if let Some(value) = value.filter(|it| it.known().is_some()) {
                self.symbols[symbol as usize].meaning = Meaning::Equal(value);
            }
        }
    }

    /// The same, but that another object may take the place of what is weak.
    pub(super) fn resolve_use(&self, value: Value) -> Value {
        let resolved = self.resolve(value);
        let is_weak = self.symbols[value.plus as usize].binding == Binding::Weak;
        match is_weak && value.minus == 0 && resolved.known().is_none() {
            true => value,
            false => resolved,
        }
    }

    fn simplify(&self, mut value: Value, level: u32, steps: &mut Steps) -> Value {
        if let Some(it) = self.meaning_of(value.plus, level, steps) {
            let part = if it.part == Part::All {
                value.part
            } else {
                it.part
            };
            let rest = Value { plus: 0, ..value };
            value = Value { part, ..it }.and(rest).unwrap_or(value);
        }
        if let Some(it) = self.meaning_of(value.minus, level, steps) {
            let rest = Value { minus: 0, ..value };
            value = rest.and(it.negated()).unwrap_or(value);
        }
        if value.minus != 0
            && value.part == Part::All
            && let Some(distance) = self.distance(value.minus, value.plus)
        {
            return Value::of_number(value.number.wrapping_add(distance));
        }
        value
    }

    fn unary(&mut self, t: &mut Text<'_>) -> Res<Value> {
        let mut c = t.peek();
        if c | 32 == b'n' && self.shared.x64.is_intel() && t.clone().eat_word(b"not") {
            t.take(2);
            c = b'~';
        } else if !matches!(c, b'-' | b'+' | b'~' | b'!' | b'(' | b'[') {
            return self.primary(t);
        }
        if self.levels == MOST_LEVELS {
            return Err("the expression is nested too deeply".into());
        }
        t.take(1);
        self.levels += 1;
        let operand = match c {
            b'(' | b'[' => self.expression(t),
            _ => self.unary(t),
        };
        self.levels -= 1;
        let operand = operand?;
        Ok(match c {
            b'-' => self.combine(Subtract, Value::default(), operand),
            b'~' => self.combine(Xor, operand, Value::of_number(-1)),
            b'!' => {
                let is_zero = self.combine(Equal, operand, Value::default());
                self.combine(And, is_zero, Value::of_number(1))
            }
            b'+' => operand,
            _ => {
                t.expect(if c == b'(' { b')' } else { b']' })?;
                self.part_behind(t, operand)?
            }
        })
    }

    fn primary(&mut self, t: &mut Text<'_>) -> Res<Value> {
        let c = t.peek();
        if c == b'\'' {
            return Ok(Value::of_number(t.character() as i64));
        }
        if c.is_ascii_digit() {
            let word = t.take_while(|c| c.is_ascii_alphanumeric());
            if let [digits @ .., direction @ (b'b' | b'f')] = word
                && let Some(number) = number_in(digits, 10)
            {
                let label = self.numbered_label(number as u32, *direction == b'f')?;
                return self.part_behind(t, Value::of_symbol(label));
            }
            let number =
                parse_number(word).ok_or_else(|| format!("bad number \"{}\"", lossy(word)))?;
            return self.part_behind(t, Value::of_number(number as i64));
        }
        let whole = *t;
        let mut name = t.name().map_err(|_| "expression expected")?;
        if c != b'"'
            && let Some(at) = bun_highway::narrow::last_index_of_char(name, b'@')
            && (self.target.system != System::Windows || part_named(&name[at + 1..]).is_some())
        {
            *t = whole;
            name = t.take(at);
        }
        let symbol = if name == b"." || name == b"$" {
            self.nameless(self.here())
        } else {
            self.symbol(name)
        };
        let value = match self.texts.remove(&symbol) {
            Some(text) => {
                self.bytes_expanded += self.texts_in_use.min(1) as usize * 256;
                if self.texts_in_use == MOST_LEVELS || self.bytes_expanded > MOST_BYTES {
                    return Err("the expression is nested too deeply".into());
                }
                self.texts_in_use += 1;
                let value = self.expression(&mut Text(&text));
                self.texts_in_use -= 1;
                self.texts.insert(symbol, text);
                value?
            }
            None => self.resolve_use(Value::of_symbol(symbol)),
        };
        self.part_behind(t, value)
    }

    fn part_behind(&mut self, t: &mut Text<'_>, value: Value) -> Res<Value> {
        if t.at(0) != b'@' {
            return Ok(value);
        }
        t.take(1);
        let name = t.take_while(|c| c.is_ascii_alphanumeric() || c == b'_');
        let part = part_named(name).ok_or_else(|| format!("unsupported: @{}", lossy(name)))?;
        Ok(Value { part, ..value })
    }
}
