//! What is behind a reference. `unsafe` code can make one that leads into a cell, so a write to
//! cells may change what it leads to. It can also keep a raw pointer and write through it later.
use crate::budget::spend;
use crate::cells::{By, Writes};
use crate::construct::Construct;
use crate::ir::{FnId, Kind, Shape, TyId};
use crate::obligations::GoalKind;
use crate::refusal::Failure;
use crate::run::{Outcome, Run};
use crate::sorts::{Length, Question, View};
use crate::term::Term;
use crate::value::{Changed, Selector, State, Val, may_be_unset};
use std::collections::{BTreeSet, HashMap};
use std::rc::Rc;

/// Whether the memory that holds a value may have been written.
#[derive(Clone, Copy, PartialEq)]
enum Held {
    Safely,
    InCell,
}

struct Forgetting<'a> {
    writes: &'a Writes,
    by: By,
    /// A pointer to the contents of a `Vec` or `Box` stays valid when that is read or moved.
    in_buffers: bool,
    /// Each new unknown, with the value that it replaces.
    replaced: Vec<(Term, Term)>,
}

impl Run<'_> {
    /// Forgets the cells, and what references may lead to inside them.
    pub fn forget_written(&mut self, state: &mut State, writes: &Writes, by: By) -> Outcome<()> {
        state.cells.forget(&mut self.terms, writes, by);
        self.forget_behind_references(state, writes, by)
    }

    pub fn forget_behind_references(
        &mut self,
        state: &mut State,
        writes: &Writes,
        by: By,
    ) -> Outcome<()> {
        // The second attempt forgets more.
        if *writes == Writes::default() || self.contract_types.is_some() {
            return Ok(());
        }
        if writes.is_all() {
            self.require_all_invariants(state)?;
        }
        let replaced = vec![];
        let mut how = Forgetting {
            writes,
            by,
            in_buffers: writes.is_all(),
            replaced,
        };
        for slot in 0..state.slots.len() {
            let (ty, old) = state.slots[slot].clone();
            let mut held = Held::Safely;
            if self.is_exposed(slot) && self.may_be_written_in(writes, ty) {
                held = Held::InCell;
                self.require_invariants_in(state, ty, &old)?;
            }
            state.slots[slot].1 = self.each_part(ty, &old, &mut |run, ty, it| match *it {
                Val::Term(it) => run.after(state, &mut how, ty, it, held).map(Val::Term),
                _ => Ok(it.clone()),
            })?;
        }
        self.lose_borrows(state, writes)
    }

    /// Code that isn't analyzed can keep a pointer to what it is lent, for a later call.
    pub fn record_kept(&mut self, writes: &Writes, borrow: &Val) {
        if writes.is_all() {
            self.kept.extend(borrow.borrows().iter().map(|it| it.slot));
        }
    }

    /// Whether code that isn't analyzed may have a pointer into the slot.
    fn is_exposed(&self, slot: usize) -> bool {
        slot < self.lent
            || self.kept.contains(&slot)
            || self.contract_types.is_some() && self.borrowed.contains(&slot)
    }

    /// Replaces each term and each borrow.
    pub fn each_part(
        &mut self,
        ty: TyId,
        value: &Val,
        new: &mut dyn FnMut(&mut Self, TyId, &Val) -> Outcome<Val>,
    ) -> Outcome<Val> {
        let view = self.view(self.plain(ty));
        let mut each = |types: Vec<TyId>, parts: &Vec<Val>| -> Outcome<Vec<Val>> {
            let both = types.into_iter().zip(parts);
            both.map(|(ty, it)| self.each_part(ty, it, new)).collect()
        };
        Ok(match (value, view) {
            (Val::Parts(parts), View::Fields(types)) => Val::Parts(Rc::new(each(types, parts)?)),
            (Val::Cases(tag, cases), View::Enum(adt)) => {
                let cases = cases.iter().zip(&adt.variants).map(|(parts, variant)| {
                    let types = variant.fields.iter().map(|it| it.1).collect();
                    parts.as_ref().map(|it| each(types, it)).transpose()
                });
                Val::Cases(*tag, Rc::new(cases.collect::<Outcome<_>>()?))
            }
            (Val::Parts(_) | Val::Cases(..), _) => Val::Untracked,
            _ => new(self, ty, value)?,
        })
    }

    fn after(
        &mut self,
        state: &State,
        how: &mut Forgetting,
        ty: TyId,
        old: Term,
        held: Held,
    ) -> Outcome<Term> {
        if may_be_unset(&self.terms, old) {
            spend(1_000);
            let &[test, then, otherwise] = &self.terms.node(old).args[..] else {
                return Ok(old);
            };
            let mut both = [(test, then), (self.terms.not(test), otherwise)];
            for (test, it) in &mut both {
                let mut within = state.clone();
                if within.enter(&mut self.terms, *test) {
                    *it = self.after(&within, how, ty, *it, held)?;
                }
            }
            return Ok(self.terms.ite(test, both[0].1, both[1].1));
        }
        let new = self.rebuilt_after(state, how, ty, old, held)?;
        let is_whole = how.replaced.last().is_some_and(|it| it.0 == new);
        if new != old && (is_whole || self.has_own_invariant(ty)) {
            let (held, holds) = (
                self.invariants(state, ty, old)?,
                self.invariants(state, ty, new)?,
            );
            let claim = self.terms.implies(held, holds);
            self.assume(state, claim);
        }
        Ok(new)
    }

    /// Keeps what identifies the cells at the same address, and the length of a slice.
    fn rebuilt_after(
        &mut self,
        state: &State,
        how: &mut Forgetting,
        ty: TyId,
        old: Term,
        held: Held,
    ) -> Outcome<Term> {
        let types = &self.program.types;
        let is_stale = |it| self.is_stale(how.writes, it) || how.in_buffers && self.is_buffer(it);
        let is_cell = |it: TyId| matches!(&types[it].kind, Kind::Adt(adt) if adt.is_std && adt.path == "core::cell::UnsafeCell");
        let has_kept_parts = match held {
            _ if types[ty].size == Some(0) || self.is_handle(ty) => return Ok(old),
            Held::Safely if !self.reaches(ty, &is_stale) => return Ok(old),
            Held::Safely => !self.is_recursive_type(ty),
            Held::InCell => how.writes.is_all() && self.reaches(ty, &is_cell),
        };
        let cases: Vec<Vec<TyId>> = match (self.view(ty), &types[ty].kind, held) {
            _ if !has_kept_parts => vec![],
            (View::Transparent(to), _, Held::Safely) => {
                let held = if is_stale(ty) { Held::InCell } else { held };
                return self.rebuilt_after(state, how, to, old, held);
            }
            (View::Opaque, ..) if is_cell(ty) => return Ok(old),
            (_, &(Kind::Slice(item) | Kind::Array(item, _)), _) if !self.has_data(item) => {
                return Ok(old);
            }
            (View::Fields(parts), ..) => vec![parts],
            (View::Enum(adt), _, Held::Safely) => (adt.variants.iter())
                .map(|it| it.fields.iter().map(|it| it.1).collect())
                .collect(),
            _ => vec![],
        };
        if cases.is_empty() {
            let new = self.fresh(state, "stale", ty)?;
            self.stale.insert(new, how.by);
            self.has_made_reference |= how.in_buffers && self.has_reference_into(ty, None);
            how.replaced.push((new, old));
            if let View::List { .. } = self.view(ty)
                && (held == Held::Safely || matches!(types[ty].kind, Kind::Slice(_) | Kind::Str))
            {
                // The place may not be initialized.
                let valid = self.valid(ty, old, true, &mut vec![]);
                let (old, new) = (self.terms.length(old), self.terms.length(new));
                let same = self.terms.eq(old, new);
                let same = self.terms.implies(valid, same);
                self.assume(state, same);
            }
            return Ok(new);
        }
        let mut new = old;
        for (case, parts) in (0..).zip(cases) {
            let (is, mut within) = (self.terms.is(case, old), state.clone());
            if !within.enter(&mut self.terms, is) {
                continue;
            }
            let (mut before, mut after) = (vec![], vec![]);
            for (at, ty) in (0..).zip(parts) {
                let part = self.terms.part(old, case, at);
                before.push(part);
                after.push(self.after(&within, how, ty, part, held)?);
            }
            if before != after {
                let built = self.terms.build(self.terms.sort(old), case, after);
                new = self.terms.ite(is, built, new);
            }
        }
        Ok(new)
    }

    fn is_buffer(&self, ty: TyId) -> bool {
        match (&self.program.types[ty].kind, self.view(ty)) {
            (Kind::Adt(_), View::List { length, .. }) => matches!(length, Length::InMemory),
            (kind, view) => matches!((kind, view), (Kind::Adt(_), View::Transparent(_))),
        }
    }

    pub fn owns_buffer(&self, ty: TyId) -> bool {
        self.remembered(Question::Buffer, ty, || {
            let (mut seen, mut todo) = (BTreeSet::new(), vec![ty]);
            while let Some(it) = todo.pop() {
                if self.is_buffer(it) {
                    return true;
                } else if !matches!(
                    self.program.types[it].kind,
                    Kind::Ref { mutable: false, .. }
                ) {
                    todo.extend(
                        self.inner_types(it)
                            .into_iter()
                            .filter(|&it| seen.insert(it)),
                    );
                }
            }
            false
        })
    }

    /// A buffer can change its owner while a reference leads into it.
    pub fn may_be_viewed(&self, ty: TyId) -> bool {
        let has_moved = self.took_buffer || self.contains_cell(ty);
        (self.may_be_undefined() || has_moved && self.pure.is_none()) && self.owns_buffer(ty)
    }

    /// The type of such a buffer that the callee may write.
    pub fn viewed_argument(&self, state: &State, callee: FnId, args: &[Val]) -> Option<TyId> {
        let mut owners = args.iter().zip(self.params(callee)).flat_map(|(arg, ty)| {
            let lent = arg.borrows().into_iter().map(|it| state.slots[it.slot].0);
            lent.chain([ty]).collect::<Vec<_>>()
        });
        owners.find(|&it| self.may_be_viewed(it))
    }

    pub fn made_stale_by(&self, claim: Term) -> Option<By> {
        let (mut todo, mut seen) = (vec![claim], BTreeSet::new());
        while let Some(it) = todo.pop().filter(|_| !self.stale.is_empty()) {
            if let Some(&by) = self.stale.get(&it) {
                return Some(by);
            }
            let args = self.terms.node(it).args.iter();
            todo.extend(args.filter(|&&it| seen.insert(it)));
        }
        None
    }

    fn is_stale(&self, writes: &Writes, ty: TyId) -> bool {
        matches!(self.program.types[ty].kind, Kind::Ref { mutable: false, to } if self.may_be_written_in(writes, to))
    }

    /// Whether a value of this type may overlap the cells. A cast or a slice of cells fits any data.
    fn may_be_written_in(&self, writes: &Writes, ty: TyId) -> bool {
        let mut contents = writes.contents(self.program);
        writes.is_all() || contents.any(|it| !self.contains_cell(ty) || self.may_be_inside(ty, it))
    }

    /// Any value can be read as bytes or as a `dyn`.
    fn may_be_inside(&self, ty: TyId, whole: TyId) -> bool {
        let kind = &self.program.types[self.innermost(ty)].kind;
        matches!(kind, Kind::Int { bits: 8, .. } | Kind::Str | Kind::Other) || self.owns(whole, ty)
    }

    /// The item of a slice, or the only field of a struct.
    fn innermost(&self, ty: TyId) -> TyId {
        match (self.view(ty), &self.program.types[ty].kind) {
            (_, &(Kind::Slice(item) | Kind::Array(item, _))) => self.innermost(item),
            (View::Fields(parts), _) if parts.len() == 1 => self.innermost(parts[0]),
            _ => ty,
        }
    }

    fn owns(&self, whole: TyId, part: TyId) -> bool {
        let (part, mut seen, mut todo) = (self.innermost(part), BTreeSet::new(), vec![whole]);
        while let Some(it) = todo.pop() {
            match &self.program.types[it].kind {
                _ if it == part => return true,
                Kind::Adt(adt) if adt.shape == Shape::Union => return true,
                Kind::Ref { mutable: false, .. } => {}
                _ => todo.extend(
                    self.inner_types(it)
                        .into_iter()
                        .filter(|&it| seen.insert(it)),
                ),
            }
        }
        false
    }

    /// The proof of the callee relies on the borrow checker, which doesn't see references that were
    /// made from pointers.
    pub fn refuse_overlap(&self, callee: FnId) -> Outcome<()> {
        let params = self.params(callee);
        for (at, &param) in params.iter().enumerate() {
            let View::Borrow(written) = self.view(param) else {
                continue;
            };
            let leads_to = |ty: TyId, test: &dyn Fn(TyId) -> bool| {
                self.reaches(ty, &|it| matches!(self.program.types[it].kind, Kind::Ref { to, .. } if self.has_data(to) && test(to)))
            };
            let overlaps = |it| self.may_be_inside(it, written) || self.may_be_inside(written, it);
            let mut others = params[..at].iter().chain(&params[at + 1..]);
            if leads_to(written, &|it| self.owns(written, it))
                || others.any(|&it| leads_to(it, &overlaps))
            {
                return self.unsupported(Construct::OverlappingArguments);
            }
        }
        Ok(())
    }

    /// A borrow of a variant or of a heap allocation leads nowhere once its owner is replaced.
    pub fn lose_borrows(&mut self, state: &mut State, writes: &Writes) -> Outcome<()> {
        for slot in 0..state.slots.len() {
            let (ty, old) = state.slots[slot].clone();
            state.slots[slot].1 = self.each_part(ty, &old, &mut |run, ty, it| {
                let to = match (&run.program.types[ty].kind, run.view(run.plain(ty))) {
                    (&Kind::Ptr { to, .. }, _) | (_, View::Borrow(to)) => to,
                    _ => run.plain(ty),
                };
                let is_lost = run.is_lost(state, writes, it, to);
                Ok(if is_lost { Val::Untracked } else { it.clone() })
            })?;
        }
        Ok(())
    }

    pub fn is_lost(&self, state: &State, writes: &Writes, borrow: &Val, to: TyId) -> bool {
        let types = &self.program.types;
        borrow.borrows().into_iter().any(|borrow| {
            let mut ty = state.slots[borrow.slot].0;
            let mut is_written = self.is_exposed(borrow.slot) && self.may_be_written_in(writes, ty);
            let mut selectors = borrow.selectors.iter().peekable();
            while selectors.peek().is_some() || ty != to {
                let view = self.view(ty);
                let is_box = matches!(view, View::Transparent(_));
                let selector = if is_box { None } else { selectors.next() };
                ty = match (selector, view, &types[ty].kind) {
                    (Some(&Selector::Part(_, at)), View::Fields(parts), _) => parts[at as usize],
                    (Some(Selector::At(_)), _, &(Kind::Slice(item) | Kind::Array(item, _))) => item,
                    (_, _, Kind::Slice(_) | Kind::Array(..) | Kind::Str) => return false,
                    _ if is_written => return true,
                    (Some(&Selector::Part(case, at)), View::Enum(adt), _) => {
                        adt.variants[case as usize].fields[at as usize].1
                    }
                    (None, View::Transparent(inner), _)
                    | (
                        Some(Selector::At(_)),
                        View::List {
                            item: Some(inner), ..
                        },
                        _,
                    ) => {
                        is_written = writes.is_all();
                        inner
                    }
                    _ => return false,
                };
            }
            false
        })
    }

    /// The parameters as `ensures` reads them outside `old(..)`.
    pub fn at_exit(&mut self, state: &State, id: FnId, args: &mut [Val]) -> Outcome<()> {
        let (writes, replaced) = (self.graph.write_sets.writes(id), vec![]);
        let mut how = Forgetting {
            writes,
            by: By::Call(id),
            in_buffers: false,
            replaced,
        };
        for (arg, ty) in args.iter_mut().zip(self.params(id)) {
            if let (Val::Term(it), false) = (arg, matches!(self.view(ty), View::Borrow(_))) {
                *it = self.after(state, &mut how, ty, *it, Held::Safely)?;
            }
        }
        self.at_entry = how.replaced.into_iter().collect();
        Ok(())
    }

    /// Undoes `at_exit` at the start of `old(..)`. Returns the slots as they were.
    pub fn enter_old(&mut self, state: &mut State) -> Outcome<Vec<Changed>> {
        let (mut known, mut changed) = (self.at_entry.clone(), vec![]);
        let Some(&first) = known.keys().min() else {
            return Ok(changed);
        };
        for slot in 0..state.slots.len() {
            let (ty, now) = state.slots[slot].clone();
            let then = self.each_part(ty, &now, &mut |run, _, it| match *it {
                Val::Term(it) => Ok(Val::Term(run.replaced_from(first, it, &mut known))),
                _ => Ok(it.clone()),
            })?;
            if then != now {
                state.slots[slot].1 = then.clone();
                changed.push((slot, now, then));
            }
        }
        Ok(changed)
    }

    fn replaced_from(&mut self, first: Term, term: Term, known: &mut HashMap<Term, Term>) -> Term {
        if let Some(&done) = known.get(&term).or((term < first).then_some(&term)) {
            return done;
        }
        let args = self.terms.node(term).args.clone().into_iter();
        let args = args
            .map(|it| self.replaced_from(first, it, known))
            .collect();
        let done = self.terms.rebuilt(term, args);
        known.insert(term, done);
        done
    }

    /// A value keeps its invariant while code that doesn't know it writes behind its references.
    pub fn require_lasting_invariants(&mut self) -> Outcome<()> {
        let found = std::cell::RefCell::new(BTreeSet::new());
        for &(ty, _) in &self.program.fns[self.root].locals {
            if self.contains_checked_invariant(ty) {
                self.reaches(ty, &|it| !found.borrow_mut().insert(it) && false);
            }
        }
        let (state, writes, at) = (State::default(), Writes::all(self.root), self.at);
        for ty in found.into_inner() {
            let it = &self.program.types[ty];
            let Kind::Adt(adt) = &it.kind else { continue };
            let Some(&first) = adt.invariants.first().filter(|_| !adt.is_std) else {
                continue;
            };
            let mut how = Forgetting {
                writes: &writes,
                by: By::Write,
                in_buffers: false,
                replaced: vec![],
            };
            let old = self.fresh(&state, "value", ty)?;
            let new = self.rebuilt_after(&state, &mut how, ty, old, Held::Safely)?;
            if new != old {
                let (held, holds) = (
                    self.invariants(&state, ty, old)?,
                    self.invariants(&state, ty, new)?,
                );
                let claim = self.terms.implies(held, holds);
                let failure = Failure::InvariantBehindReference(it.name.clone());
                self.at = self.program.fns[first].at;
                self.goal(&state, claim, GoalKind::Required, failure, None);
                self.at = at;
            }
        }
        Ok(())
    }
}
