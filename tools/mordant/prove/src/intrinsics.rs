//! Numeric intrinsics: bit counts, byte conversions, powers, floats and transmutes.
use crate::big::Big;
use crate::construct::Construct;
use crate::ir::{Binary, FnKind, Function, Kind, TyId};
use crate::refusal::Failure;
use crate::run::{Outcome, Run};
use crate::sorts::View;
use crate::term::{FALSE, Op, Sort, TRUE, Term};
use crate::value::{State, Val};

impl Run<'_> {
    fn power(&mut self, bits: u32) -> Term {
        self.terms.big(Big::power_of_two(bits))
    }

    /// The number formed by `count` bits of the value, starting at bit `from`.
    pub fn bits(&mut self, value: Term, from: u32, count: u32) -> Term {
        let (below, all) = (self.power(from), self.power(count));
        let above = self.terms.div(value, below);
        self.terms.modulo(above, all)
    }

    fn unsigned(&mut self, (bits, signed): (u32, bool), value: Term) -> Term {
        if signed {
            self.wrapped((bits, false), value)
        } else {
            value
        }
    }

    /// Least significant byte first. Reuses the bytes that the number was built from.
    fn bytes(&mut self, bits: u32, value: Term) -> Vec<Term> {
        let cut: Vec<Term> = (0..bits / 8)
            .map(|at| self.bits(value, 8 * at, 8))
            .collect();
        let known = self
            .in_bytes
            .iter()
            .find(|it| it.0 == value && it.1.len() == cut.len());
        let Some((_, known)) = known.cloned() else {
            self.in_bytes.push((value, cut.clone()));
            return cut;
        };
        let base = self.terms.int(256);
        let is_cut = |run: &Self, it| run.terms.op(it) == Op::Mod && run.terms.arg(it, 1) == base;
        let fit: Vec<Term> = known
            .iter()
            .map(|&it| {
                if is_cut(self, it) {
                    TRUE
                } else {
                    self.fits((8, false), it)
                }
            })
            .collect();
        let fit = self.terms.all(&fit);
        known
            .iter()
            .zip(cut)
            .map(|(&known, cut)| self.terms.ite(fit, known, cut))
            .collect()
    }

    fn of_bytes(&mut self, width: (u32, bool), bytes: &[Term]) -> Term {
        let (zero, base) = (self.terms.int(0), self.terms.int(256));
        let sum = bytes.iter().rev().fold(zero, |above, &byte| {
            let above = self.terms.mul(base, above);
            self.terms.add(above, byte)
        });
        let all = match self.in_bytes.iter().find(|it| it.1 == bytes) {
            Some(&(known, _)) => self.wrapped(width, known),
            None if width.1 => self.wrapped(width, sum),
            None => sum,
        };
        self.in_bytes.push((all, bytes.to_vec()));
        all
    }

    /// The first number from 0 that passes the test, or the last number if none does.
    fn first(&mut self, last: u32, test: impl Fn(&mut Self, u32) -> Term) -> Term {
        (0..last)
            .rev()
            .fold(self.terms.int(last.into()), |rest, at| {
                let (passes, number) = (test(self, at), self.terms.int(at.into()));
                self.terms.ite(passes, number, rest)
            })
    }

    fn ones(&mut self, bits: u32, value: Term) -> Term {
        if let Some(known) = self.terms.constant(value).and_then(Big::unsigned) {
            return self.terms.int(known.count_ones().into());
        }
        let symbol = self.named(
            &format!("ones{bits}"),
            &[Sort::Int],
            Sort::Int,
            |run, symbol, params| {
                let count = run.terms.apply(symbol, params.to_vec());
                let marked = run.terms.trigger(count);
                let mut all = vec![run.terms.within(Big::ZERO, marked, i128::from(bits).into())];
                let [zero, one] = [0, 1].map(|it| run.terms.int(it));
                let powers: Vec<Term> = (0..bits).map(|at| run.power(at)).collect();
                let powers: Vec<Term> = powers
                    .iter()
                    .map(|&it| run.terms.eq(params[0], it))
                    .collect();
                for (number, is) in [
                    (zero, run.terms.eq(params[0], zero)),
                    (one, run.terms.any(&powers)),
                ] {
                    let counted = run.terms.eq(count, number);
                    all.push(run.terms.eq(counted, is));
                }
                let all = run.terms.all(&all);
                vec![run.terms.forall(params, all)]
            },
        );
        self.terms.apply(symbol, vec![value])
    }

    fn rotated(&mut self, bits: u32, is_left: bool, value: Term, count: Term) -> Term {
        let all = self.terms.int(bits.into());
        let count = self.terms.modulo(count, all);
        (1..bits).fold(value, |rest, by| {
            let number = self.terms.int(by.into());
            let is = self.terms.eq(count, number);
            if is == FALSE {
                return rest;
            }
            let kept = if is_left { bits - by } else { by };
            let (below, factor) = (self.power(kept), self.power(bits - kept));
            let (low, high) = (
                self.terms.modulo(value, below),
                self.terms.div(value, below),
            );
            let low = self.terms.mul(factor, low);
            let loop_writes = self.terms.add(low, high);
            self.terms.ite(is, loop_writes, rest)
        })
    }

    /// The exact power and whether it fits the type, if the base or a small exponent is a constant.
    fn raised(&mut self, width: (u32, bool), base: Term, exponent: Term) -> Option<(Term, Term)> {
        let one = self.terms.int(1);
        if let Some(count @ ..=4) = self.terms.constant(exponent).and_then(Big::unsigned) {
            let exact = (0..count).fold(one, |all, _| self.terms.mul(all, base));
            return Some((exact, self.fits(width, exact)));
        }
        let base = self
            .terms
            .constant(base)
            .and_then(Big::unsigned)
            .filter(|&it| it > 1)?;
        let most = u128::MAX >> (128 - width.0 + u32::from(width.1));
        let last = most.ilog(base);
        let exact = (0..=last).fold(one, |rest, at| {
            let (number, power) = (self.terms.int(at.into()), Big::new(false, base.pow(at)));
            let (is, power) = (self.terms.eq(exponent, number), self.terms.big(power));
            self.terms.ite(is, power, rest)
        });
        let last = self.terms.int(last.into());
        Some((exact, self.terms.le(exponent, last)))
    }

    pub fn of_compiler(
        &mut self,
        state: &mut State,
        function: &Function,
        args: &[Val],
    ) -> Outcome<Option<Val>> {
        let result = function.locals[0].0;
        match (function.path.as_str(), args) {
            ("core::intrinsics::black_box", [it]) => return Ok(Some(it.clone())),
            ("core::intrinsics::is_val_statically_known" | "core::intrinsics::ub_checks", _)
                if self
                    .stack
                    .last()
                    .is_some_and(|&it| self.program.fns[it].is_std) =>
            {
                return Ok(Some(Val::Term(FALSE)));
            }
            ("core::hint::select_unpredictable", [Val::Term(test), one, other])
                if self.drops_only_memory(result) =>
            {
                return Ok(Some(Val::chosen(&mut self.terms, *test, one, other)));
            }
            _ => {}
        }
        let is_float = |it: &(TyId, _)| matches!(self.program.types[it.0].kind, Kind::Float { .. });
        if function.kind == FnKind::Intrinsic
            && !function.is_unsafe
            && function.locals[..=function.params].iter().all(is_float)
        {
            return self.any_float(state, result).map(Some);
        }
        let (Some(&Val::Term(value)), Some(&Kind::Int { bits, signed })) = (
            args.first(),
            function
                .locals
                .get(1)
                .map(|it| &self.program.types[it.0].kind),
        ) else {
            return Ok(None);
        };
        let (width, zero) = ((bits, signed), self.terms.int(0));
        if let (Some(rest), "pow" | "checked_pow") = (
            function.path.strip_prefix("core::num::<impl "),
            function.item.as_str(),
        ) && rest.starts_with(&self.program.types[function.locals[1].0].name)
        {
            let raised = self.raised(width, value, self.term(&args[1])?);
            let (exact, fits) = self.read(raised, Construct::PowOfUnknowns)?;
            if function.item == "checked_pow" {
                return self.option(result, fits, Val::Term(exact)).map(Some);
            }
            self.require_for_model(state, fits, Failure::PowOverflow)?;
            return Ok(Some(Val::Term(exact)));
        }
        let Some(name) = function.path.strip_prefix("core::intrinsics::") else {
            return Ok(None);
        };
        let plain = self.unsigned(width, value);
        if name.ends_with("_nonzero") {
            let is_zero = self.terms.eq(value, zero);
            let not_zero = self.terms.not(is_zero);
            self.require_for_unsafe(state, not_zero, Failure::ZeroArgument);
        }
        Ok(Some(Val::Term(match name {
            "ctlz" | "ctlz_nonzero" => self.first(bits, |run, at| {
                let least = run.power(bits - 1 - at);
                run.terms.le(least, plain)
            }),
            "cttz" | "cttz_nonzero" => self.first(bits, |run, at| {
                let below = run.bits(plain, 0, at + 1);
                run.terms.lt(zero, below)
            }),
            "bitreverse" => {
                let all = (0..bits).fold(zero, |above, at| {
                    let (twice, bit) = (self.terms.add(above, above), self.bits(value, at, 1));
                    self.terms.add(twice, bit)
                });
                self.wrapped(width, all)
            }
            "ctpop" => self.ones(bits, plain),
            "rotate_left" | "rotate_right" if !signed => {
                self.rotated(bits, name == "rotate_left", value, self.term(&args[1])?)
            }
            "bswap" => {
                let mut bytes = self.bytes(bits, value);
                bytes.reverse();
                self.of_bytes(width, &bytes)
            }
            _ => return Ok(None),
        })))
    }

    /// The integer type inside a `NonZero`.
    pub fn non_zero(&self, ty: TyId) -> Option<TyId> {
        match &self.program.types[ty].kind {
            Kind::Adt(adt) if adt.is_std && adt.path == "core::num::nonzero::NonZero" => {
                Some(adt.args[0])
                    .filter(|&it| matches!(self.program.types[it].kind, Kind::Int { .. }))
            }
            _ => None,
        }
    }

    pub fn number_in(&mut self, ty: TyId, value: Term) -> Term {
        match self.view(ty) {
            View::Fields(parts) => {
                let inner = self.terms.part(value, 0, 0);
                self.number_in(parts[0], inner)
            }
            _ => value,
        }
    }

    fn around_number(&mut self, ty: TyId, value: Term) -> Outcome<Val> {
        match self.view(ty) {
            View::Fields(parts) => {
                let inner = self.around_number(parts[0], value)?;
                self.built(ty, 0, vec![inner])
            }
            _ => Ok(Val::Term(value)),
        }
    }

    pub fn transmuted(
        &mut self,
        state: &mut State,
        value: Term,
        from: TyId,
        to: TyId,
    ) -> Outcome<Option<Val>> {
        let types = &self.program.types;
        let is_byte = |it: TyId| {
            matches!(
                types[it].kind,
                Kind::Int {
                    bits: 8,
                    signed: false
                }
            )
        };
        let zero = self.terms.int(0);
        Ok(Some(Val::Term(
            match (&types[from].kind, &types[to].kind) {
                (&Kind::Array(item, count), &Kind::Int { bits, signed }) if is_byte(item) => {
                    self.assumptions
                        .push("the target is little-endian".to_string());
                    let mut bytes = vec![];
                    for at in 0..count {
                        let at = self.terms.int(at.into());
                        let byte = self.terms.at(value, at);
                        self.assume_item(state, item, byte);
                        bytes.push(byte);
                    }
                    self.of_bytes((bits, signed), &bytes)
                }
                (&Kind::Int { bits, .. }, &Kind::Array(item, _)) if is_byte(item) => {
                    self.assumptions
                        .push("the target is little-endian".to_string());
                    let (bytes, sort) = (self.bytes(bits, value), self.sort(to)?);
                    self.terms.items(sort, bytes)
                }
                (Kind::Int { signed: false, .. }, Kind::Char) => {
                    let (low, high) = (
                        self.terms.within(Big::ZERO, value, 0xd7ff.into()),
                        self.terms.within(0xe000.into(), value, 0x10_ffff.into()),
                    );
                    let valid = self.terms.or(low, high);
                    self.require_for_unsafe(state, valid, Failure::InvalidChar);
                    value
                }
                (Kind::Int { signed: false, .. }, Kind::Float { .. })
                | (Kind::Float { .. }, Kind::Int { signed: false, .. }) => value,
                _ if self.non_zero(from) == Some(to) => self.number_in(from, value),
                (_, Kind::Adt(adt))
                    if adt.is_std
                        && adt.path == "core::option::Option"
                        && self.non_zero(adt.args[0]) == Some(from) =>
                {
                    let (is_zero, inner) = (
                        self.terms.eq(value, zero),
                        self.around_number(adt.args[0], value)?,
                    );
                    let is_some = self.terms.not(is_zero);
                    return self.option(to, is_some, inner).map(Some);
                }
                _ => return Ok(None),
            },
        )))
    }

    /// An arbitrary value of the type, because the bits of a NaN may differ between runs.
    pub fn any_float(&mut self, state: &State, ty: TyId) -> Outcome<Val> {
        if self.is_proof() {
            return self.unsupported(Construct::FloatInProof);
        }
        self.fresh(state, "float", ty).map(Val::Term)
    }

    /// A float comparison is an uninterpreted function of the bits.
    pub fn of_floats(
        &mut self,
        state: &State,
        step: Binary,
        ty: TyId,
        one: Term,
        other: Term,
    ) -> Outcome<Val> {
        let (name, one, other) = match step {
            Binary::Eq | Binary::Ne => (Binary::Eq, one, other),
            Binary::Lt | Binary::Le => (step, one, other),
            Binary::Gt => (Binary::Lt, other, one),
            Binary::Ge => (Binary::Le, other, one),
            _ => return self.any_float(state, ty),
        };
        let symbol = self.named(
            &format!("{name:?} {ty}"),
            &[Sort::Int; 2],
            Sort::Bool,
            |_, _, _| vec![],
        );
        let found = self.terms.apply(symbol, vec![one, other]);
        Ok(Val::Term(if step == Binary::Ne {
            self.terms.not(found)
        } else {
            found
        }))
    }
}
