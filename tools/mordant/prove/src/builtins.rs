//! Built-in models, matched by path: `mordant_ghost`, intrinsics, and the parts of std that use raw
//! memory.
use crate::construct::Construct;
use crate::evaluate::Definition;
use crate::ir::{Arithmetic, FnId, FnKind, Function, Kind, TyId};
use crate::refusal::Failure;
use crate::run::{Outcome, Run};
use crate::sorts::{GHOST, View};
use crate::term::{Op, Sort, TRUE, Term};
use crate::value::{State, Val};
use std::collections::HashMap;

impl<'a> Run<'a> {
    pub fn builtin(&mut self, state: &mut State, id: FnId, args: &[Val]) -> Outcome<Option<Val>> {
        let function = &self.program.fns[id];
        if function.krate == GHOST {
            if function.item == "__kept" && self.pure.is_none() {
                self.stack.push(id);
                let (value, side_conditions) = self.without_effects(state, |run, state| {
                    run.call_value(state, args[0].clone(), function.locals[1].0, vec![])
                })?;
                self.stack.pop();
                for side_condition in side_conditions {
                    self.require(state, side_condition.claim, Failure::ValuePanics, None);
                }
                return self.read(value, Construct::PanickingExpression).map(Some);
            }
            if function.blocks.is_some() && function.item != "__kept" {
                return Ok(None);
            }
            self.refuse_uninhabited(id)?;
            return self.ghost(state, function, args).map(Some);
        }
        if !function.is_std {
            return Ok(None);
        }
        // The built-in models take the values of shared references.
        let mut both = args.iter().zip(&function.locals[1..]);
        if both.any(|(it, ty)| matches!((it, self.view(ty.0)), (Val::Term(_), View::Borrow(_)))) {
            return Ok(None);
        }
        let found = self.of_std(state, function, args)?;
        if found.is_some() || function.krate == "mordant_model" {
            self.assumptions
                .push(format!("the built-in model of {}", function.path));
        }
        Ok(found)
    }

    /// Evaluates a closure on an arbitrary integer in `from..to`. Its side conditions apply to
    /// every such integer.
    fn for_arbitrary(
        &mut self,
        state: &mut State,
        from: Term,
        to: Term,
        closure: &Val,
        ty: TyId,
    ) -> Outcome<(Term, Term, Option<Term>)> {
        let at = self.terms.bound(Sort::Int);
        let (low, high) = (self.terms.le(from, at), self.terms.lt(at, to));
        let inside = self.terms.and(low, high);
        let (value, side_conditions) = self.without_effects(state, |run, mut state| {
            state.path.extend([low, high]);
            run.call_value(state, closure.clone(), ty, vec![Val::Term(at)])
        })?;
        for side_condition in side_conditions {
            let claim = self.terms.forall(&[at], side_condition.claim);
            match self.pure {
                Some(from) if side_condition.is_measure => {
                    self.side_condition(state, from, claim, true)
                }
                _ => self.require_for_model(state, claim, Failure::ClosurePanics)?,
            }
        }
        Ok((at, inside, value.map(|it| self.term(&it)).transpose()?))
    }

    /// Applies a function symbol, defined by `axioms`, to the range and the free terms of the body.
    fn lifted(
        &mut self,
        name: &str,
        result: Sort,
        at: Term,
        body: Term,
        range: [Term; 2],
        axioms: impl FnOnce(&mut Self, Term, [Term; 2], Term, Term) -> Vec<Term>,
    ) -> Term {
        let (body, filled) = self.terms.lifted(body, at);
        let args = [&range[..], &filled].concat();
        let sorts: Vec<Sort> = args.iter().map(|&it| self.terms.sort(it)).collect();
        let symbol = self.named(
            &format!("{name} {result:?} {body:?}"),
            &sorts,
            result,
            |run, symbol, params| {
                let at = run.terms.bound(Sort::Int);
                let mut holes: HashMap<Term, Term> = params[2..]
                    .iter()
                    .enumerate()
                    .map(|(place, &it)| {
                        (
                            run.terms.placeholder(place as u32 + 1, run.terms.sort(it)),
                            it,
                        )
                    })
                    .collect();
                holes.insert(run.terms.placeholder(0, Sort::Int), at);
                let (body, applied) = (
                    run.terms.replaced(body, &mut holes),
                    run.terms.apply(symbol, params.to_vec()),
                );
                let claims = axioms(run, applied, [params[0], params[1]], at, body);
                claims
                    .into_iter()
                    .map(|it| run.terms.forall(&[params, &[at]].concat(), it))
                    .collect()
            },
        );
        self.terms.apply(symbol, args)
    }

    fn ghost(&mut self, state: &mut State, function: &Function, args: &[Val]) -> Outcome<Val> {
        let (result, types) = (function.locals[0].0, &function.locals[1..]);
        let zero = self.terms.int(0);
        match function.item.as_str() {
            "holds_between" => {
                let (at, inside, value) = self.for_arbitrary(
                    state,
                    self.term(&args[0])?,
                    self.term(&args[1])?,
                    &args[2],
                    types[2].0,
                )?;
                let claim = self
                    .terms
                    .implies(inside, value.unwrap_or(self.terms.bool(false)));
                return Ok(Val::Term(self.terms.forall(&[at], claim)));
            }
            "from_fn" => {
                let (count, sort, defining) = (
                    self.term(&args[0])?,
                    self.sort(result)?,
                    self.defining.take(),
                );
                let counts = self.terms.le(zero, count);
                self.require(state, counts, Failure::ValuePanics, None);
                let (at, _, value) =
                    self.for_arbitrary(state, zero, count, &args[1], types[1].0)?;
                self.defining = defining;
                let value = self.read(value, Construct::PanickingFromFn)?;
                let View::List {
                    item: Some(item), ..
                } = self.view(result)
                else {
                    unreachable!()
                };
                let range = self.range_of(item);
                return Ok(Val::Term(self.lifted(
                    "from_fn",
                    sort,
                    at,
                    value,
                    [zero, count],
                    |run, list, [_, count], at, item| {
                        let Op::Apply(symbol) = run.terms.op(list) else {
                            unreachable!()
                        };
                        let definition = Definition::FromFn {
                            params: run.terms.node(list).args.clone(),
                            index: at,
                            body: item,
                        };
                        run.terms.definitions.insert(symbol, definition);
                        let (marked, found, inside) = (
                            run.terms.trigger(list),
                            run.terms.at(list, at),
                            run.inside(at, None, count),
                        );
                        let (length, found, counts) = (
                            run.terms.length(marked),
                            run.terms.trigger(found),
                            run.terms.le(zero, count),
                        );
                        let fits = range
                            .map_or(inside, |(least, most)| run.terms.within(least, item, most));
                        let (inside, long, same) = (
                            run.terms.and(inside, fits),
                            run.terms.eq(length, count),
                            run.terms.eq(found, item),
                        );
                        vec![
                            run.terms.implies(counts, long),
                            run.terms.implies(inside, same),
                        ]
                    },
                )));
            }
            "same" if self.is_opaque(types[0].0) => {
                return self.unsupported(Construct::ComparedCells);
            }
            "same"
                if self.needs_example && self.reaches(types[0].0, &|it| self.hides_fields(it)) =>
            {
                let name = self.program.types[self.plain(types[0].0)].name.clone();
                return self.unsupported(Construct::HiddenFields(name));
            }
            _ => {}
        }
        let args = args
            .iter()
            .map(|it| self.term(it))
            .collect::<Outcome<Vec<Term>>>()?;
        let is_defined = match (function.item.as_str(), &args[..]) {
            ("at", &[list, at]) | ("with", &[list, at, _]) => {
                let length = self.terms.length(list);
                self.inside(at, None, length)
            }
            ("slice", &[list, from, to]) => {
                let length = self.terms.length(list);
                self.inside(from, Some(to), length)
            }
            ("quotient" | "remainder", &[a, b]) => {
                let (non_negative, by) = (self.terms.le(zero, a), self.terms.lt(zero, b));
                self.terms.and(non_negative, by)
            }
            _ => TRUE,
        };
        self.require(state, is_defined, Failure::ValuePanics, None);
        if let ("at", &[list, at]) = (function.item.as_str(), &args[..]) {
            let found = self.terms.at(list, at);
            self.assume_item(state, result, found);
            return Ok(Val::Term(found));
        }
        let (is_whole, terms) = (self.range_of(result).is_none(), &mut self.terms);
        Ok(Val::Term(match (function.item.as_str(), &args[..]) {
            ("int" | "of" | "view" | "__owned", &[it]) => it,
            ("to", &[it]) if is_whole => it,
            ("to", &[it]) => self.wrapped(self.width(result)?, it),
            ("plus", &[a, b]) => terms.add(a, b),
            ("minus", &[a, b]) => terms.sub(a, b),
            ("times", &[a, b]) => terms.mul(a, b),
            ("quotient", &[a, b]) => terms.div(a, b),
            ("remainder", &[a, b]) => terms.modulo(a, b),
            ("equals", &[a, b]) => terms.eq(a, b),
            ("below", &[a, b]) => terms.lt(a, b),
            ("same", &[a, b]) => terms.same(a, b),
            ("len", &[list]) => terms.length(list),
            ("slice", &[list, from, to]) => terms.slice(list, from, to),
            ("push", &[list, item]) => terms.push(list, item),
            ("concat", &[a, b]) => terms.join(a, b),
            ("with", &[list, at, item]) => terms.update(list, at, item),
            ("empty", []) => {
                let sort = self.sort(result)?;
                self.terms.empty(sort)
            }
            _ => return self.unsupported(Construct::MisplacedBuiltin(function.path.clone())),
        }))
    }

    pub fn option(&mut self, ty: TyId, is_some: Term, value: Val) -> Outcome<Val> {
        let (some, none) = (self.built(ty, 1, vec![value])?, self.built(ty, 0, vec![])?);
        Ok(Val::chosen(&mut self.terms, is_some, &some, &none))
    }

    /// Whether it is a `str` or a list of integers, `bool`s or `char`s.
    pub fn is_flat(&self, ty: TyId) -> bool {
        match self.view(self.plain(ty)) {
            View::List { item, .. } => item.is_none_or(|it| {
                matches!(
                    self.program.types[it].kind,
                    Kind::Int { .. } | Kind::Bool | Kind::Char
                )
            }),
            _ => false,
        }
    }

    pub fn held(&mut self, state: &State, arg: &Val) -> Outcome<Term> {
        let value = if let Val::Term(_) = arg {
            arg.clone()
        } else {
            self.load(state, arg)?
        };
        self.term(&value)
    }

    fn of_numbers(&mut self, function: &Function, args: &[Val]) -> Outcome<Option<Val>> {
        let ([Val::Term(a), Val::Term(b)], ty) = (args, function.locals[0].0) else {
            return Ok(None);
        };
        let (a, b) = (*a, *b);
        let step = match function.item.as_str() {
            "integer_min" | "integer_max" => {
                let less = self.terms.lt(b, a);
                return Ok(Some(Val::Term(if function.item == "integer_min" {
                    self.terms.ite(less, b, a)
                } else {
                    self.terms.ite(less, a, b)
                })));
            }
            "saturating_add" => Arithmetic::Add,
            "saturating_sub" => Arithmetic::Sub,
            _ => return Ok(None),
        };
        let (least, most) = self.read(self.range_of(ty), Construct::SaturatingArithmetic)?;
        let exact = if step == Arithmetic::Add {
            self.terms.add(a, b)
        } else {
            self.terms.sub(a, b)
        };
        let (least, most) = (self.terms.big(least), self.terms.big(most));
        let (below, above) = (self.terms.lt(exact, least), self.terms.lt(most, exact));
        let rest = self.terms.ite(above, most, exact);
        Ok(Some(Val::Term(self.terms.ite(below, least, rest))))
    }

    fn of_std(
        &mut self,
        state: &mut State,
        function: &Function,
        args: &[Val],
    ) -> Outcome<Option<Val>> {
        let (result, types) = (function.locals[0].0, &function.locals[1..=function.params]);
        if let Some(found) = self.of_compiler(state, function, args)? {
            return Ok(Some(found));
        }
        let of_trait = function.trait_path.as_deref().unwrap_or_default();
        // `self_path` is the same for a type and for a reference to it.
        let is_of_reference = function.path.starts_with("<&") || function.path.contains(" for &");
        let of_self = function
            .self_path
            .as_deref()
            .filter(|_| !is_of_reference)
            .unwrap_or_default();
        if let Some(found) = self.of_array(state, function, args)? {
            return Ok(Some(found));
        }
        if let Some(found) = self.of_list(state, function, args)? {
            return Ok(Some(found));
        }
        if function.path == "core::slice::raw::from_raw_parts" && self.contract_types.is_some() {
            self.refuse_unchecked_value(result)?;
            let slice = self.arbitrary(state, result)?;
            let length = self.terms.length(slice);
            let same = self.terms.eq(length, self.term(&args[1])?);
            self.assume(state, same);
            return Ok(Some(Val::Term(slice)));
        }
        match (of_trait, function.item.as_str()) {
            ("core::cmp::PartialEq", method @ ("eq" | "ne"))
                if types.iter().all(|it| self.is_flat(it.0)) =>
            {
                let same = self.terms.same(self.term(&args[0])?, self.term(&args[1])?);
                return Ok(Some(Val::Term(if method == "eq" {
                    same
                } else {
                    self.terms.not(same)
                })));
            }
            ("core::convert::From", "from") | ("core::clone::Clone", "clone")
                if self.is_flat(result)
                    && self.is_flat(types[0].0)
                    && self.sort(result)? == self.sort(types[0].0)?
                    && ["alloc::vec::Vec", "alloc::boxed::Box"].contains(&of_self) =>
            {
                return Ok(Some(args[0].clone()));
            }
            // This only frees the memory. The contents were dropped or moved before.
            ("core::ops::drop::Drop", "drop")
                if of_self == "alloc::boxed::Box"
                    && matches!(self.view(types[0].0), View::Borrow(it) if matches!(self.view(it), View::Transparent(_))) =>
            {
                return self.zero_sized(result).map(Some);
            }
            _ if function.kind == FnKind::Intrinsic && args.len() == 2 => {
                return self.of_numbers(function, args);
            }
            _ => {}
        }
        Ok(Some(match function.path.as_str() {
            "alloc::boxed::Box::<T>::new" if self.contains_borrow(result) => {
                return self.unsupported(Construct::BoxOfBorrow);
            }
            "core::intrinsics::likely"
            | "core::intrinsics::unlikely"
            | "core::str::<impl str>::as_bytes"
            | "alloc::boxed::Box::<T>::new"
            | "alloc::slice::<impl [T]>::to_vec"
                if !function.item.ends_with("to_vec") || self.is_flat(result) =>
            {
                args[0].clone()
            }
            "core::intrinsics::cold_path" => self.zero_sized(result)?,
            "core::str::<impl str>::len" => Val::Term(self.terms.length(self.term(&args[0])?)),
            "core::mem::replace" => {
                let old = self.load(state, &args[0])?;
                self.store(state, &args[0], args[1].clone())?;
                old
            }
            "core::mem::swap" => {
                let (one, other) = (self.load(state, &args[0])?, self.load(state, &args[1])?);
                self.store(state, &args[0], other)?;
                self.store(state, &args[1], one)?;
                self.zero_sized(result)?
            }
            "mordant_model::for_longer" => args[0].clone(),
            "mordant_model::first_where" => {
                let range = [self.term(&args[0])?, self.term(&args[1])?];
                let (at, _, test) =
                    self.for_arbitrary(state, range[0], range[1], &args[2], types[2].0)?;
                let test = self.read(test, Construct::PanickingClosure)?;
                Val::Term(self.lifted(
                    "first_where",
                    Sort::Int,
                    at,
                    test,
                    range,
                    |run, found, [from, to], at, test| {
                        let terms = &mut run.terms;
                        let (marked, there) = (
                            terms.trigger(found),
                            terms.replaced(test, &mut HashMap::from([(at, found)])),
                        );
                        let (ordered, low, high, is_found) = (
                            terms.le(from, to),
                            terms.le(from, marked),
                            terms.le(found, to),
                            terms.lt(found, to),
                        );
                        let (from_on, before, fails, passes) = (
                            terms.le(from, at),
                            terms.lt(at, found),
                            terms.not(test),
                            terms.implies(is_found, there),
                        );
                        let passed = terms.and(from_on, before);
                        let none = terms.implies(passed, fails);
                        let none = terms.forall(&[at], none);
                        let all = terms.all(&[low, high, passes, none]);
                        vec![terms.implies(ordered, all)]
                    },
                ))
            }
            "mordant_model::behind_last_where" => {
                let range = [self.term(&args[0])?, self.term(&args[1])?];
                let (at, _, test) =
                    self.for_arbitrary(state, range[0], range[1], &args[2], types[2].0)?;
                let test = self.read(test, Construct::PanickingClosure)?;
                Val::Term(self.lifted(
                    "behind_last_where",
                    Sort::Int,
                    at,
                    test,
                    range,
                    |run, end, [from, to], at, test| {
                        let terms = &mut run.terms;
                        let (marked, last) = (terms.trigger(end), terms.add_int(end, -1));
                        let there = terms.replaced(test, &mut HashMap::from([(at, last)]));
                        let (ordered, low, high, is_found) = (
                            terms.le(from, to),
                            terms.le(from, marked),
                            terms.le(end, to),
                            terms.lt(from, end),
                        );
                        let (behind, before, fails, passes) = (
                            terms.le(end, at),
                            terms.lt(at, to),
                            terms.not(test),
                            terms.implies(is_found, there),
                        );
                        let passed = terms.and(behind, before);
                        let none = terms.implies(passed, fails);
                        let none = terms.forall(&[at], none);
                        let all = terms.all(&[low, high, passes, none]);
                        vec![terms.implies(ordered, all)]
                    },
                ))
            }
            _ => return Ok(None),
        }))
    }
}
