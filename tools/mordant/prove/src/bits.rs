//! `&` on mathematical integers, as two's complement. `|` and `^` are computed from it with `+` and
//! `-`.
use crate::big::Big;
use crate::sorts::range;
use crate::term::{Op, Term, Terms};
use std::collections::HashMap;

type Width = (u32, bool);

/// The trailing zeros of 0: more than any integer type has bits.
const ALL: u32 = 256;
const DEPTH: u32 = 200;
/// The prefix of the symbol for `&`. The leading space keeps it apart from names in the program.
pub const BIT_AND: &str = " both";

fn ones(bits: u32) -> u128 {
    u128::MAX >> (128 - bits)
}

/// The bit pattern of the value, if it is in the range of the type.
pub fn bits_of(value: Big, (bits, signed): Width) -> Option<u128> {
    let (least, most) = range(bits, signed);
    if value < least || most < value {
        return None;
    }
    match value.unsigned() {
        Some(it) => Some(it),
        None => Some(value.negated().unsigned()?.wrapping_neg() & ones(bits)),
    }
}

impl Terms {
    fn power(&mut self, bits: u32) -> Term {
        self.big(Big::power_of_two(bits))
    }

    /// `value & mask`, for a value in the range of the type.
    pub fn masked(&mut self, width: Width, value: Term, mask: u128) -> Term {
        if mask >> (width.0 - 1) == 1 {
            let rest = self.masked(width, value, !mask & ones(width.0));
            return self.sub(value, rest);
        }
        let (mut sum, mut left) = (self.int(0), mask);
        while left != 0 {
            let low = left.trailing_zeros();
            let count = (left >> low).trailing_ones();
            let (step, all) = (self.power(low), self.power(count));
            let shifted = self.div(value, step);
            let cut = self.modulo(shifted, all);
            let part = self.mul(step, cut);
            sum = self.add(sum, part);
            left &= !(ones(count) << low);
        }
        sum
    }

    /// A lower bound on the trailing zero bits of the term.
    fn zeros(&self, term: Term) -> u32 {
        self.zeros_at(term, 0, &mut HashMap::new())
    }

    fn zeros_at(&self, term: Term, depth: u32, seen: &mut HashMap<(Term, u32), u32>) -> u32 {
        if let Some(&known) = seen.get(&(term, depth)) {
            return known;
        }
        let args = &self.node(term).args;
        let mut of = |at: usize| self.zeros_at(args[at], depth + 1, seen);
        let found = match self.op(term) {
            Op::Int(value) => value.trailing_zeros().unwrap_or(ALL),
            _ if depth > 12 => 0,
            Op::Add => (0..args.len()).map(of).min().unwrap_or(ALL),
            Op::Mul => (0..args.len()).map(of).sum::<u32>().min(ALL),
            Op::Mod if self.constant(args[1]).is_some_and(|it| it != Big::ZERO) => of(0).min(of(1)),
            Op::Ite => of(1).min(of(2)),
            Op::Apply(it) if self.symbols[it as usize].name.starts_with(BIT_AND) => {
                of(0).max(of(1))
            }
            _ => 0,
        };
        seen.insert((term, depth), found);
        found
    }

    /// A sufficient condition for `low` to be below the lowest bit that `high` may have set.
    fn fits_below(&mut self, high: Term, low: Term, depth: u32) -> Term {
        let differ = |run: &Self| run.zeros(run.arg(high, 1)) != run.zeros(run.arg(high, 2));
        if self.op(high) == Op::Ite
            && depth < DEPTH
            && (self.op(self.arg(high, 2)) == Op::Ite || differ(self))
        {
            let (test, then, otherwise) = (self.arg(high, 0), self.arg(high, 1), self.arg(high, 2));
            let then = self.fits_below(then, low, DEPTH);
            let otherwise = self.fits_below(otherwise, low, depth + 1);
            return self.ite(test, then, otherwise);
        }
        let zeros = self.zeros(high);
        if zeros == 0 {
            return self.bool(false);
        }
        let (zero, top) = (self.int(0), self.power(zeros.min(128)));
        let (above, below) = (self.le(zero, low), self.lt(low, top));
        self.and(above, below)
    }

    /// A sufficient condition for `one & other == 0`.
    pub fn are_disjoint(&mut self, one: Term, other: Term) -> Term {
        let (first, second) = (
            self.fits_below(one, other, 0),
            self.fits_below(other, one, 0),
        );
        self.or(first, second)
    }

    /// Facts about `both = one & other`, for values in the range of the type.
    pub fn bit_and_facts(&mut self, width: Width, one: Term, other: Term, both: Term) -> Term {
        let zero = self.int(0);
        let sum = self.add(one, other);
        let either = self.sub(sum, both);
        let (least, most) = range(width.0, width.1);
        let mut claims = vec![self.within(least, either, most)];
        for (it, beside) in [(one, other), (other, one)] {
            let (natural, negative) = (self.le(zero, it), self.lt(beside, zero));
            let (above, below) = (self.le(zero, both), self.le(both, it));
            claims.push(self.implies(natural, above));
            let keeps = self.or(natural, negative);
            claims.push(self.implies(keeps, below));
        }
        let (same, kept) = (self.eq(one, other), self.eq(both, one));
        claims.push(self.implies(same, kept));
        for bits in 0..width.0 {
            let top = self.power(bits);
            let under = [one, other, either].map(|it| self.lt(it, top));
            let small = self.and(under[0], under[1]);
            claims.push(self.implies(small, under[2]));
            if width.1 {
                let bottom = self.neg(top);
                let over = [one, other, both].map(|it| self.le(bottom, it));
                let small = self.and(over[0], over[1]);
                claims.push(self.implies(small, over[2]));
            }
        }
        if width.1 {
            let under = [one, other, either].map(|it| self.lt(it, zero));
            let some = self.or(under[0], under[1]);
            claims.push(self.eq(some, under[2]));
        }
        self.all(&claims)
    }
}

#[cfg(test)]
mod tests;
