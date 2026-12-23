//! Operations on machine integers.
use crate::big::Big;
use crate::bits::{BIT_AND, bits_of};
use crate::construct::Construct;
use crate::evaluate::Definition;
use crate::ir::{Arithmetic, Binary, Kind, TyId};
use crate::obligations::Fact;
use crate::run::{Outcome, Run};
use crate::sorts::range;
use crate::term::{Sort, Term};

impl Run<'_> {
    pub fn width(&self, ty: TyId) -> Outcome<(u32, bool)> {
        match self.program.types[ty].kind {
            Kind::Int { bits, signed } => Ok((bits, signed)),
            Kind::Char => Ok((32, false)),
            Kind::Pattern(to) => self.width(to),
            _ => self.unsupported(Construct::ArithmeticOn(self.program.types[ty].name.clone())),
        }
    }

    pub fn fits(&mut self, (bits, signed): (u32, bool), value: Term) -> Term {
        let (least, most) = range(bits, signed);
        self.terms.within(least, value, most)
    }

    pub fn wrapped(&mut self, (bits, signed): (u32, bool), value: Term) -> Term {
        let least = self.terms.big(range(bits, signed).0);
        let all = self.terms.big(Big::power_of_two(bits));
        let above = self.terms.sub(value, least);
        let rest = self.terms.modulo(above, all);
        let cut = self.terms.add(rest, least);
        let fits = self.fits((bits, signed), value);
        self.terms.ite(fits, value, cut)
    }

    /// The wrapped result, and whether the operation overflows.
    pub fn arithmetic(
        &mut self,
        step: Arithmetic,
        ty: TyId,
        one: Term,
        other: Term,
    ) -> Outcome<(Term, Term)> {
        let (bits, signed) = self.width(ty)?;
        let exact = match step {
            Arithmetic::Add => self.terms.add(one, other),
            Arithmetic::Sub => self.terms.sub(one, other),
            Arithmetic::Mul => self.terms.mul(one, other),
        };
        let (least, most) = range(bits, signed);
        let (least, most) = (self.terms.big(least), self.terms.big(most));
        let (below, above) = (self.terms.lt(exact, least), self.terms.lt(most, exact));
        let outside = match (signed, step) {
            (false, Arithmetic::Sub) => self.terms.lt(one, other),
            (false, _) => above,
            (true, _) => self.terms.or(below, above),
        };
        let all = self.terms.big(Big::power_of_two(bits));
        let shifted = self.terms.sub(exact, least);
        let rest = self.terms.modulo(shifted, all);
        let cut = self.terms.add(rest, least);
        Ok((self.terms.ite(outside, cut, exact), outside))
    }

    fn size(&mut self, value: Term) -> Term {
        let zero = self.terms.int(0);
        let (negative, negated) = (self.terms.lt(value, zero), self.terms.neg(value));
        self.terms.ite(negative, negated, value)
    }

    /// Rust truncates towards zero.
    pub fn division(&mut self, step: Binary, signed: bool, one: Term, by: Term) -> Term {
        if !signed {
            return if step == Binary::Div {
                self.terms.div(one, by)
            } else {
                self.terms.modulo(one, by)
            };
        }
        let zero = self.terms.int(0);
        let (size, by_size) = (self.size(one), self.size(by));
        let (negative, by_negative) = (self.terms.lt(one, zero), self.terms.lt(by, zero));
        let (result, keeps) = match step {
            Binary::Div => (
                self.terms.div(size, by_size),
                self.terms.eq(negative, by_negative),
            ),
            _ => (self.terms.modulo(size, by_size), self.terms.not(negative)),
        };
        let negated = self.terms.neg(result);
        self.terms.ite(keeps, result, negated)
    }

    pub fn shift(&mut self, is_left: bool, width: (u32, bool), value: Term, count: Term) -> Term {
        let by = |run: &mut Self, count: u32| {
            let factor = run.terms.big(Big::power_of_two(count));
            if is_left {
                let exact = run.terms.mul(factor, value);
                run.wrapped(width, exact)
            } else {
                run.terms.div(value, factor)
            }
        };
        let bits = self.terms.int(width.0.into());
        let masked = self.terms.modulo(count, bits);
        if let Some(count) = self.terms.constant(masked).and_then(Big::unsigned) {
            return by(self, count as u32);
        }
        let within = self
            .terms
            .within(Big::ZERO, count, i128::from(width.0 - 1).into());
        let masked = self.terms.ite(within, count, masked);
        (0..width.0 - 1)
            .rev()
            .fold(by(self, width.0 - 1), |rest, count| {
                let (number, result) = (self.terms.int(count.into()), by(self, count));
                let is = self.terms.eq(masked, number);
                self.terms.ite(is, result, rest)
            })
    }

    pub fn bitwise(&mut self, step: Binary, ty: TyId, one: Term, other: Term) -> Outcome<Term> {
        if self.terms.sort(one) == Sort::Bool {
            return Ok(match step {
                Binary::BitAnd => self.terms.and(one, other),
                Binary::BitOr => self.terms.or(one, other),
                _ => {
                    let same = self.terms.eq(one, other);
                    self.terms.not(same)
                }
            });
        }
        let width = self.width(ty)?;
        let both = self.both(width, one, other);
        if step == Binary::BitAnd {
            return Ok(both);
        }
        let sum = self.terms.add(one, other);
        let either = self.terms.sub(sum, both);
        Ok(match step {
            Binary::BitOr => either,
            _ => self.terms.sub(either, both),
        })
    }

    fn both(&mut self, width: (u32, bool), one: Term, other: Term) -> Term {
        let mask = |run: &Self, it| bits_of(run.terms.constant(it)?, width);
        match (mask(self, one), mask(self, other)) {
            (_, Some(mask)) => return self.terms.masked(width, one, mask),
            (Some(mask), None) => return self.terms.masked(width, other, mask),
            (None, None) => {}
        }
        let name = format!("{BIT_AND}{width:?}");
        let symbol = self.named(&name, &[Sort::Int; 2], Sort::Int, |run, symbol, params| {
            let definition = Definition::BitAnd(width.0, width.1);
            run.terms.definitions.insert(symbol, definition);
            let result = run.terms.apply(symbol, params.to_vec());
            let swapped = run.terms.apply(symbol, vec![params[1], params[0]]);
            let result = run.terms.trigger(result);
            let given = [run.fits(width, params[0]), run.fits(width, params[1])];
            let given = run.terms.all(&given);
            let known = run.terms.bit_and_facts(width, params[0], params[1], result);
            let claims = [
                run.terms.implies(given, known),
                run.terms.eq(result, swapped),
            ];
            let claim = run.terms.all(&claims);
            vec![run.terms.forall(params, claim)]
        });
        let some = self
            .terms
            .apply(symbol, vec![one.min(other), one.max(other)]);
        let (apart, zero) = (self.terms.are_disjoint(one, other), self.terms.int(0));
        if self.terms.is_open(some) || self.pure.is_some() {
            return self.terms.ite(apart, zero, some);
        }
        let none = self.terms.eq(some, zero);
        let claim = self.terms.implies(apart, none);
        self.facts.push(Fact {
            path: vec![],
            claim,
            candidate: None,
        });
        some
    }

    /// A function symbol with its axioms, created once for each name.
    pub fn named(
        &mut self,
        name: &str,
        params: &[Sort],
        result: Sort,
        axioms: impl FnOnce(&mut Self, u32, &[Term]) -> Vec<Term>,
    ) -> u32 {
        if let Some(&symbol) = self.names.get(name) {
            return symbol;
        }
        let symbol = self.terms.symbol(name, params.to_vec(), result);
        self.names.insert(name.to_string(), symbol);
        let params: Vec<Term> = params.iter().map(|&it| self.terms.bound(it)).collect();
        self.terms.symbols[symbol as usize].axioms = axioms(self, symbol, &params);
        symbol
    }
}
