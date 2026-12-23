//! Built-in models of std's slice, string and vector operations.
use crate::ir::{Function, Kind, TyId};
use crate::run::{Outcome, Run};
use crate::sorts::View;
use crate::term::{Sort, Term};
use crate::value::{Selector, State, Val};
use std::rc::Rc;

#[derive(Clone, Copy, PartialEq)]
enum Outside {
    IsNone,
    Panics,
    IsUndefined,
}

impl Run<'_> {
    pub fn piece(&mut self, list: &Val, selector: Selector) -> Outcome<Val> {
        let found = if let Val::Term(_) = list {
            list.inner(&mut self.terms, selector)
        } else {
            list.project_borrow(&mut self.terms, selector)
        };
        self.read(found, "this slice operation")
    }

    fn allowed(
        &mut self,
        state: &mut State,
        test: Term,
        outside: Outside,
        message: &str,
    ) -> Outcome<()> {
        match outside {
            Outside::IsNone => {}
            Outside::Panics => _ = self.pass(state, test, message)?,
            Outside::IsUndefined => _ = self.require(state, test, message, None),
        }
        Ok(())
    }

    fn answer(&mut self, result: TyId, test: Term, outside: Outside, value: Val) -> Outcome<Val> {
        if outside == Outside::IsNone {
            self.option(result, test, value)
        } else {
            Ok(value)
        }
    }

    fn outside_of(item: &str) -> Outside {
        if item.contains("unchecked") {
            Outside::IsUndefined
        } else if item.starts_with("get") || item.ends_with("_checked") {
            Outside::IsNone
        } else {
            Outside::Panics
        }
    }

    /// This index is a character boundary.
    fn is_boundary(&mut self, text: Term, at: Term) -> Term {
        let (zero, length, byte) = (
            self.terms.int(0),
            self.terms.length(text),
            self.terms.at(text, at),
        );
        let (low, high) = (self.terms.int(0x80), self.terms.int(0xc0));
        let (is_first, is_last, is_inside) = (
            self.terms.eq(at, zero),
            self.terms.eq(at, length),
            self.terms.lt(at, length),
        );
        let (is_alone, leads) = (self.terms.lt(byte, low), self.terms.le(high, byte));
        let starts = self.terms.or(is_alone, leads);
        let starts = self.terms.and(is_inside, starts);
        self.terms.any(&[is_first, is_last, starts])
    }

    fn bounds(
        &mut self,
        state: &mut State,
        by: Term,
        ty: TyId,
        length: Term,
    ) -> Outcome<(Term, Option<Term>)> {
        let (zero, terms) = (self.terms.int(0), &mut self.terms);
        let path = match &self.program.types[ty].kind {
            Kind::Int { .. } => return Ok((by, None)),
            Kind::Adt(adt) if adt.is_std => adt.path.as_str(),
            _ => "",
        };
        Ok(match path {
            "core::ops::range::Range" => (terms.part(by, 0, 0), Some(terms.part(by, 0, 1))),
            "core::ops::range::RangeTo" => (zero, Some(terms.part(by, 0, 0))),
            "core::ops::range::RangeFrom" => (terms.part(by, 0, 0), Some(length)),
            "core::ops::range::RangeFull" => (zero, Some(length)),
            "core::ops::range::RangeToInclusive" => {
                let last = terms.part(by, 0, 0);
                (zero, Some(terms.add_int(last, 1)))
            }
            "core::ops::range::RangeInclusive" => {
                let (first, last, is_spent) = (
                    terms.part(by, 0, 0),
                    terms.part(by, 0, 1),
                    terms.part(by, 0, 2),
                );
                let end = terms.add_int(last, 1);
                let is_fresh = terms.not(is_spent);
                self.require_for_model(state, is_fresh, "the range may be exhausted")?;
                (first, Some(end))
            }
            _ => return self.unsupported(format!("indexing by `{}`", self.program.types[ty].name)),
        })
    }

    fn index(
        &mut self,
        state: &mut State,
        function: &Function,
        args: &[Val],
        list: usize,
    ) -> Outcome<Val> {
        let (of, by) = (function.locals[1 + list].0, function.locals[2 - list].0);
        let of = if let View::Borrow(to) = self.view(of) {
            to
        } else {
            self.plain(of)
        };
        let View::List { item, .. } = self.view(of) else {
            return self.unsupported("this index expression");
        };
        let all = self.held(state, &args[list])?;
        let length = self.terms.length(all);
        let (from, to) = self.bounds(state, self.term(&args[1 - list])?, by, length)?;
        let mut inside = self.inside(from, to, length);
        if let (None, Some(to)) = (item, to) {
            let (starts, ends) = (self.is_boundary(all, from), self.is_boundary(all, to));
            inside = self.terms.all(&[inside, starts, ends]);
        }
        let found = self.piece(
            &args[list],
            to.map_or(Selector::At(from), |to| Selector::Slice(from, to)),
        )?;
        let mut within = state.clone();
        if let (None, Some(item), true) = (to, item, within.enter(&mut self.terms, inside)) {
            let value = self.terms.at(all, from);
            self.assume_item(&within, item, value);
        }
        let outside = Self::outside_of(&function.item);
        self.allowed(state, inside, outside, "possible index out of bounds")?;
        self.answer(function.locals[0].0, inside, outside, found)
    }

    fn halves(&mut self, state: &mut State, function: &Function, args: &[Val]) -> Outcome<Val> {
        let (all, at, zero) = (
            self.held(state, &args[0])?,
            self.term(&args[1])?,
            self.terms.int(0),
        );
        let length = self.terms.length(all);
        let (inside, outside, result) = (
            self.terms.le(at, length),
            Self::outside_of(&function.item),
            function.locals[0].0,
        );
        self.allowed(state, inside, outside, "possible split index out of bounds")?;
        let parts = vec![
            self.piece(&args[0], Selector::Slice(zero, at))?,
            self.piece(&args[0], Selector::Slice(at, length))?,
        ];
        let pair = match self.view(result) {
            View::Enum(option) => option.variants[1].fields[0].1,
            _ => result,
        };
        let pair = self.built(pair, 0, parts)?;
        self.answer(result, inside, outside, pair)
    }

    /// Cloning it is a bitwise copy and runs no user code.
    fn is_trivial_clone(&self, item: TyId) -> bool {
        let is_plain = |it: TyId| {
            matches!(
                &self.program.types[it].kind,
                Kind::Bool
                    | Kind::Char
                    | Kind::Int { .. }
                    | Kind::Float { .. }
                    | Kind::Array(..)
                    | Kind::Tuple(_)
            )
        };
        matches!(
            self.program.types[item].kind,
            Kind::Ref { mutable: false, .. }
        ) || !self.reaches(item, &|it| !is_plain(it))
    }

    /// Whether it is `MaybeUninit`. `vec![a, b]` writes its items to a boxed one, which is modeled
    /// as a single field.
    pub fn is_maybe_uninit(&self, ty: TyId) -> bool {
        matches!(&self.program.types[ty].kind, Kind::Adt(adt) if adt.is_std && adt.path == "core::mem::maybe_uninit::MaybeUninit")
    }

    fn chunks(&mut self, function: &Function, all: Term) -> Outcome<Val> {
        let View::Fields(parts) = self.view(function.locals[0].0) else {
            return self.unsupported("chunks");
        };
        let View::List {
            item: Some(chunk), ..
        } = self.view(self.plain(parts[0]))
        else {
            return self.unsupported("chunks");
        };
        let Kind::Array(_, size @ 1..) = self.program.types[chunk].kind else {
            return self.unsupported("a chunk size of zero");
        };
        let (list, lists, wide) = (
            self.terms.sort(all),
            self.sort(parts[0])?,
            self.terms.int(size.into()),
        );
        let symbol = self.named(
            &format!("chunks {size} {list:?}"),
            &[list],
            lists,
            |run, symbol, params| {
                let (terms, all) = (&mut run.terms, params[0]);
                let (made, at, zero, length) = (
                    terms.apply(symbol, vec![all]),
                    terms.bound(Sort::Int),
                    terms.int(0),
                    terms.length(all),
                );
                let (marked, count, found) = (
                    terms.trigger(made),
                    terms.div(length, wide),
                    terms.at(made, at),
                );
                let (long, found, from) = (
                    terms.length(marked),
                    terms.trigger(found),
                    terms.mul(wide, at),
                );
                let (to, low, high) = (
                    terms.add(from, wide),
                    terms.le(zero, at),
                    terms.lt(at, count),
                );
                let (part, inside, counts) = (
                    terms.slice(all, from, to),
                    terms.and(low, high),
                    terms.eq(long, count),
                );
                let same = terms.eq(found, part);
                let same = terms.implies(inside, same);
                vec![terms.forall(&[all], counts), terms.forall(&[all, at], same)]
            },
        );
        let length = self.terms.length(all);
        let count = self.terms.div(length, wide);
        let whole = self.terms.mul(wide, count);
        let parts = vec![
            Val::Term(self.terms.apply(symbol, vec![all])),
            Val::Term(self.terms.slice(all, whole, length)),
        ];
        self.built(function.locals[0].0, 0, parts)
    }

    fn is_std_list(&self, ty: TyId) -> bool {
        let inner = if let Kind::Ref { mutable: false, to } = self.program.types[ty].kind {
            to
        } else {
            ty
        };
        matches!(self.view(inner), View::List { item: Some(_), .. })
    }

    fn spliced(&mut self, list: Term, from: Term, to: Term, middle: Term) -> Term {
        let (zero, length) = (self.terms.int(0), self.terms.length(list));
        let (before, behind) = (
            self.terms.slice(list, zero, from),
            self.terms.slice(list, to, length),
        );
        let front = self.terms.join(before, middle);
        self.terms.join(front, behind)
    }

    fn of_slice(
        &mut self,
        state: &mut State,
        function: &Function,
        args: &[Val],
    ) -> Outcome<Option<Val>> {
        let (result, Some(&own)) = (function.locals[0].0, function.args.first()) else {
            return Ok(None);
        };
        let changed = match function.item.as_str() {
            "get_unchecked" | "get_unchecked_mut" => {
                return self.index(state, function, args, 0).map(Some);
            }
            "split_at"
            | "split_at_mut"
            | "split_at_checked"
            | "split_at_mut_checked"
            | "split_at_unchecked"
            | "split_at_mut_unchecked" => {
                return self.halves(state, function, args).map(Some);
            }
            "as_chunks" => return self.chunks(function, self.term(&args[0])?).map(Some),
            "split_first_chunk" => {
                let View::Enum(option) = self.view(result) else {
                    return Ok(None);
                };
                let pair = option.variants[1].fields[0].1;
                let View::Fields(parts) = self.view(pair) else {
                    return Ok(None);
                };
                let Kind::Array(_, count) = self.program.types[self.plain(parts[0])].kind else {
                    return Ok(None);
                };
                let (all, count, zero) = (
                    self.term(&args[0])?,
                    self.terms.int(count.into()),
                    self.terms.int(0),
                );
                let length = self.terms.length(all);
                let (fits, first, rest) = (
                    self.terms.le(count, length),
                    self.terms.slice(all, zero, count),
                    self.terms.slice(all, count, length),
                );
                let pair = self.built(pair, 0, vec![Val::Term(first), Val::Term(rest)])?;
                return self.option(result, fits, pair).map(Some);
            }
            "first_chunk" | "last_chunk" | "as_array" => {
                let View::Enum(option) = self.view(result) else {
                    return Ok(None);
                };
                let Kind::Array(_, count) =
                    self.program.types[self.plain(option.variants[1].fields[0].1)].kind
                else {
                    return Ok(None);
                };
                let (all, count, zero) = (
                    self.term(&args[0])?,
                    self.terms.int(count.into()),
                    self.terms.int(0),
                );
                let length = self.terms.length(all);
                let fits = if function.item == "as_array" {
                    self.terms.eq(count, length)
                } else {
                    self.terms.le(count, length)
                };
                let from = if function.item == "last_chunk" {
                    self.terms.sub(length, count)
                } else {
                    zero
                };
                let to = self.terms.add(from, count);
                let found = self.terms.slice(all, from, to);
                return self.option(result, fits, Val::Term(found)).map(Some);
            }
            keyword @ ("copy_from_slice" | "clone_from_slice")
                if keyword == "copy_from_slice" || self.is_trivial_clone(own) =>
            {
                let (all, new) = (self.held(state, &args[0])?, self.term(&args[1])?);
                let (length, other) = (self.terms.length(all), self.terms.length(new));
                let same = self.terms.eq(length, other);
                self.pass(state, same, "the slices may have different lengths")?;
                new
            }
            "fill" if self.is_trivial_clone(own) => {
                let all = self.held(state, &args[0])?;
                let (sort, length) = (self.terms.sort(all), self.terms.length(all));
                self.terms.repeat(sort, self.term(&args[1])?, length)
            }
            keyword @ ("swap" | "swap_unchecked") => {
                let (all, a, b) = (
                    self.held(state, &args[0])?,
                    self.term(&args[1])?,
                    self.term(&args[2])?,
                );
                let length = self.terms.length(all);
                let (one, other) = (self.terms.lt(a, length), self.terms.lt(b, length));
                let inside = self.terms.and(one, other);
                self.allowed(
                    state,
                    inside,
                    Self::outside_of(keyword),
                    "possible index out of bounds",
                )?;
                let (one, other) = (self.terms.at(all, a), self.terms.at(all, b));
                let half = self.terms.update(all, a, other);
                self.terms.update(half, b, one)
            }
            "copy_within" => {
                let (all, to) = (self.held(state, &args[0])?, self.term(&args[2])?);
                let length = self.terms.length(all);
                let (from, Some(end)) =
                    self.bounds(state, self.term(&args[1])?, function.locals[2].0, length)?
                else {
                    return Ok(None);
                };
                let (inside, count) = (
                    self.inside(from, Some(end), length),
                    self.terms.sub(end, from),
                );
                let last = self.terms.add(to, count);
                let fits = self.terms.le(last, length);
                let both = self.terms.and(inside, fits);
                self.pass(state, both, "possible copy out of bounds")?;
                let middle = self.terms.slice(all, from, end);
                self.spliced(all, to, last, middle)
            }
            _ => return Ok(None),
        };
        self.store(state, &args[0], Val::Term(changed))?;
        self.zero_sized(result).map(Some)
    }

    fn check_capacity(&mut self, state: &mut State, item: TyId, count: Term) -> Outcome<()> {
        // A `mordant_model` type can differ in size from the std type that it replaces.
        let is_model = |it: TyId| matches!(&self.program.types[it].kind, Kind::Adt(adt) if adt.path.starts_with("mordant_model::"));
        if self.reaches(item, &is_model) {
            return self.unsupported("allocating a `Vec` of standard library iterators");
        }
        let size = self.read(
            self.program.types[item].size,
            "an item type of unknown size",
        )?;
        let size = self.terms.int(size.into());
        let bytes = self.terms.mul(size, count);
        let (fits, counts) = (
            self.fits((self.program.pointer_bits, true), bytes),
            self.fits((self.program.pointer_bits, false), count),
        );
        let both = self.terms.and(fits, counts);
        self.pass(state, both, "the capacity may overflow")?;
        Ok(())
    }

    fn assume_valid_length(&mut self, state: &State, function: &Function, list: Term) -> Term {
        if let View::Borrow(ty) = self.view(function.locals[1].0) {
            self.assume_valid(state, ty, list);
        }
        list
    }

    fn of_vec(
        &mut self,
        state: &mut State,
        function: &Function,
        args: &[Val],
    ) -> Outcome<Option<Val>> {
        let (result, zero) = (function.locals[0].0, self.terms.int(0));
        match function.item.as_str() {
            "new" | "default" | "with_capacity" => {
                let (
                    sort,
                    View::List {
                        item: Some(item), ..
                    },
                ) = (self.sort(result)?, self.view(result))
                else {
                    return Ok(None);
                };
                if let [count] = args {
                    self.check_capacity(state, item, self.term(count)?)?;
                }
                return Ok(Some(Val::Term(self.terms.empty(sort))));
            }
            "deref" | "deref_mut" | "as_slice" | "as_mut_slice" | "into_boxed_slice" => {
                let own = function.locals[1].0;
                let own = if let View::Borrow(to) = self.view(own) {
                    to
                } else {
                    own
                };
                let is_list = matches!(self.view(self.plain(own)), View::List { .. });
                return Ok(is_list.then(|| args[0].clone()));
            }
            _ => {}
        }
        let list = self.held(state, &args[0])?;
        if !matches!(self.terms.sort(list), Sort::List(_)) {
            return Ok(None);
        }
        let (length, own, sort) = (
            self.terms.length(list),
            function.args[0],
            self.terms.sort(list),
        );
        let grows = self.program.types[own].size > Some(0) && !self.is_proof();
        let out_of_bounds = "possible index out of bounds";
        let (changed, answer) = match function.item.as_str() {
            "push" | "extend_from_slice" | "extend" | "append" | "insert" if !grows => {
                return self.unsupported(
                    "growing a `Vec` in a proof, or one whose items are zero-sized or contain an iterator",
                );
            }
            "len" => return Ok(Some(Val::Term(length))),
            "is_empty" => return Ok(Some(Val::Term(self.terms.eq(length, zero)))),
            "capacity" if !self.is_proof() => {
                let room = self.fresh(state, "capacity", result)?;
                let holds = self.terms.le(length, room);
                self.assume(state, holds);
                return Ok(Some(Val::Term(room)));
            }
            "try_reserve" | "try_reserve_exact" if !self.is_proof() => {
                return Ok(Some(Val::Term(self.fresh(state, "reserved", result)?)));
            }
            "reserve" | "reserve_exact" => {
                let needed = self.terms.add(length, self.term(&args[1])?);
                self.check_capacity(state, own, needed)?;
                (list, None)
            }
            "shrink_to_fit" | "shrink_to" => (list, None),
            "push" => {
                let longer = self.terms.push(list, self.term(&args[1])?);
                (self.assume_valid_length(state, function, longer), None)
            }
            "extend_from_slice" | "extend"
                if grows
                    && (self.plain(function.locals[2].0) == function.locals[2].0
                        || self.is_trivial_clone(own)) =>
            {
                let longer = self.terms.join(list, self.term(&args[1])?);
                (self.assume_valid_length(state, function, longer), None)
            }
            "append" => {
                let (more, empty) = (self.held(state, &args[1])?, self.terms.empty(sort));
                self.store(state, &args[1], Val::Term(empty))?;
                let longer = self.terms.join(list, more);
                (self.assume_valid_length(state, function, longer), None)
            }
            "insert" => {
                let at = self.term(&args[1])?;
                let inside = self.terms.le(at, length);
                self.pass(state, inside, out_of_bounds)?;
                let one = self.terms.items(sort, vec![self.term(&args[2])?]);
                let longer = self.spliced(list, at, at, one);
                (self.assume_valid_length(state, function, longer), None)
            }
            "resize" if self.is_trivial_clone(own) => {
                let count = self.term(&args[1])?;
                self.check_capacity(state, own, count)?;
                let (is_longer, more) =
                    (self.terms.lt(length, count), self.terms.sub(count, length));
                let (more, shorter) = (
                    self.terms.repeat(sort, self.term(&args[2])?, more),
                    self.terms.slice(list, zero, count),
                );
                let longer = self.terms.join(list, more);
                (self.terms.ite(is_longer, longer, shorter), None)
            }
            "pop" => {
                let (last, is_some) = (self.terms.add_int(length, -1), self.terms.lt(zero, length));
                let (item, shorter) = (
                    self.terms.at(list, last),
                    self.terms.slice(list, zero, last),
                );
                let mut within = state.clone();
                if within.enter(&mut self.terms, is_some) {
                    self.assume_item(&within, own, item);
                }
                (
                    self.terms.ite(is_some, shorter, list),
                    Some(self.option(result, is_some, Val::Term(item))?),
                )
            }
            keyword @ ("remove" | "swap_remove") => {
                let at = self.term(&args[1])?;
                let (inside, item) = (self.terms.lt(at, length), self.terms.at(list, at));
                self.pass(state, inside, out_of_bounds)?;
                self.assume_item(state, own, item);
                let shorter = if keyword == "remove" {
                    let (next, empty) = (self.terms.add_int(at, 1), self.terms.empty(sort));
                    self.spliced(list, at, next, empty)
                } else {
                    let last = self.terms.add_int(length, -1);
                    let moved = self.terms.at(list, last);
                    let filled = self.terms.update(list, at, moved);
                    self.terms.slice(filled, zero, last)
                };
                (shorter, Some(Val::Term(item)))
            }
            "split_off" => {
                let at = self.term(&args[1])?;
                let inside = self.terms.le(at, length);
                self.pass(state, inside, out_of_bounds)?;
                (
                    self.terms.slice(list, zero, at),
                    Some(Val::Term(self.terms.slice(list, at, length))),
                )
            }
            "truncate" if self.drops_only_memory(own) => {
                let count = self.term(&args[1])?;
                let (is_shorter, shorter) = (
                    self.terms.lt(count, length),
                    self.terms.slice(list, zero, count),
                );
                (self.terms.ite(is_shorter, shorter, list), None)
            }
            "clear" if self.drops_only_memory(own) => (self.terms.empty(sort), None),
            _ => return Ok(None),
        };
        self.store(state, &args[0], Val::Term(changed))?;
        answer.map_or_else(|| self.zero_sized(result), Ok).map(Some)
    }

    fn as_text(&mut self, state: &State, result: TyId, bytes: Term) -> Outcome<Val> {
        let View::Enum(either) = self.view(result) else {
            return self.unsupported("a text");
        };
        let (solver_error, list, zero) = (
            either.variants[1].fields[0].1,
            self.terms.sort(bytes),
            self.terms.int(0),
        );
        let of = |run: &mut Self, name: &str, sort: Sort| {
            let symbol = run.named(name, &[list], sort, |_, _, _| vec![]);
            run.terms.apply(symbol, vec![bytes])
        };
        let sort = self.sort(solver_error)?;
        let (is_text, why, at) = (
            of(self, "is_utf8", Sort::Bool),
            of(self, "utf8_error", sort),
            of(self, "not_ascii_at", Sort::Int),
        );
        let (length, byte, high) = (
            self.terms.length(bytes),
            self.terms.at(bytes, at),
            self.terms.int(0x80),
        );
        let all = [
            self.terms.le(zero, at),
            self.terms.lt(at, length),
            self.terms.le(high, byte),
        ];
        let all = self.terms.all(&all);
        let or_not_ascii = self.terms.or(is_text, all);
        self.assume(state, or_not_ascii);
        self.assume_valid(state, solver_error, why);
        let (text, none) = (
            self.built(result, 0, vec![Val::Term(bytes)])?,
            self.built(result, 1, vec![Val::Term(why)])?,
        );
        Ok(Val::chosen(&mut self.terms, is_text, &text, &none))
    }

    pub fn of_list(
        &mut self,
        state: &mut State,
        function: &Function,
        args: &[Val],
    ) -> Outcome<Option<Val>> {
        let of_trait = function.trait_path.as_deref().unwrap_or_default();
        let is_of_reference = function.path.starts_with("<&") || function.path.contains(" for &");
        let is_vec = function.self_path.as_deref() == Some("alloc::vec::Vec") && !is_of_reference;
        let is_list = |at: usize| matches!(self.program.types[function.locals[at].0].kind, Kind::Ref { to, .. } if matches!(self.program.types[to].kind, Kind::Slice(_) | Kind::Str));
        match (of_trait, function.item.as_str()) {
            ("core::slice::index::SliceIndex", "index" | "index_mut" | "get" | "get_mut")
                if is_list(2) =>
            {
                self.index(state, function, args, 1).map(Some)
            }
            ("core::ops::index::Index", "index") | ("core::ops::index::IndexMut", "index_mut")
                if is_vec =>
            {
                self.index(state, function, args, 0).map(Some)
            }
            (
                ""
                | "core::ops::deref::Deref"
                | "core::ops::deref::DerefMut"
                | "core::default::Default",
                _,
            ) if is_vec => self.of_vec(state, function, args),
            ("core::iter::traits::collect::Extend", "extend")
                if is_vec
                    && self.is_std_list(function.locals[2].0)
                    && matches!(self.view(self.plain(function.locals[2].0)), View::List { item, .. } if item == function.args.first().copied()) =>
            {
                self.of_vec(state, function, args)
            }
            ("", item) if function.path.strip_prefix("core::slice::<impl [T]>::") == Some(item) => {
                self.of_slice(state, function, args)
            }
            ("", _)
                if ["alloc::vec::from_elem", "alloc::vec::from_elem_global"]
                    .contains(&function.path.as_str())
                    && self.is_trivial_clone(function.args[0]) =>
            {
                let (count, sort) = (self.term(&args[1])?, self.sort(function.locals[0].0)?);
                self.check_capacity(state, function.args[0], count)?;
                Ok(Some(Val::Term(self.terms.repeat(
                    sort,
                    self.term(&args[0])?,
                    count,
                ))))
            }
            ("", "from_utf8") if function.path == "core::str::converts::from_utf8" => self
                .as_text(state, function.locals[0].0, self.term(&args[0])?)
                .map(Some),
            ("", "as_str") if function.path == "alloc::string::String::as_str" => {
                Ok(Some(Val::Term(self.terms.part(self.term(&args[0])?, 0, 0))))
            }
            ("", "new_uninit") if function.path == "alloc::boxed::Box::<T>::new_uninit" => {
                Ok(Some(Val::Parts(Rc::new(vec![Val::Uninit]))))
            }
            ("", "box_assume_init_into_vec_unsafe")
                if function.path.starts_with("alloc::boxed::") =>
            {
                let items = args[0].inner(&mut self.terms, Selector::Part(0, 0));
                Ok(Some(Val::Term(
                    self.term(&self.read(items, "this use of `MaybeUninit`")?)?,
                )))
            }
            ("", "take")
                if function.path == "core::mem::take"
                    && matches!(self.view(function.locals[0].0), View::Borrow(_))
                    && is_list(0) =>
            {
                let (all, zero) = (self.load(state, &args[0])?, self.terms.int(0));
                let none = self.piece(&all, Selector::Slice(zero, zero))?;
                self.store(state, &args[0], none)?;
                Ok(Some(all))
            }
            _ => Ok(None),
        }
    }
}
