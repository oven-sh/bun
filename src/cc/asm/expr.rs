use super::text::{Lower, Text};
use super::{Assembler, Meaning, Res};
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
    FromStartOfProgram,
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
            part: if self.plus != 0 {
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

const MOST_LEVELS: u32 = 200;

impl Assembler {
    fn rank(&self, operator: Operator) -> u8 {
        let [usual, on_macos] = match operator {
            Multiply | Divide | Remainder => [6, 6],
            ShiftLeft | ShiftRight => [6, 4],
            Or | And | Xor | OrNot => [5, 2],
            Add | Subtract => [4, 5],
            Both => [2, 1],
            Either => [1, 1],
            _ => [3, 3],
        };
        if self.target.system == System::MacOs {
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
        let mut left = self.unary(t)?;
        loop {
            t.peek();
            match operator_at(*t) {
                Some((operator, len)) if self.rank(operator) >= least => {
                    t.take(len);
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
        let c = t.peek();
        if !matches!(c, b'-' | b'+' | b'~' | b'!' | b'(' | b'[') {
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
            t.take(1);
            let value = match *t.take(1) {
                [b'\\'] => t.escaped(),
                [c] => c,
                _ => 0,
            };
            t.take((t.at(0) == b'\'') as usize);
            return Ok(Value::of_number(value as i64));
        }
        if c.is_ascii_digit() {
            let word = t.take_while(|c| c.is_ascii_alphanumeric());
            if let [digits @ .., direction @ (b'b' | b'f')] = word
                && let Some(number) = number_in(digits, 10)
            {
                let label = self.numbered_label(number as u32, *direction == b'f')?;
                return self.part_behind(t, Value::of_symbol(label));
            }
            return parse_number(word)
                .map(|it| Value::of_number(it as i64))
                .ok_or_else(|| format!("bad number \"{}\"", lossy(word)));
        }
        let whole = *t;
        let mut name = t.name().map_err(|_| "expression expected")?;
        if c != b'"'
            && let Some(at) = bun_highway::last_index_of_char(name, b'@')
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
        let value = self.resolve_use(Value::of_symbol(symbol));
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
