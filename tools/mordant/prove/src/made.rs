//! References from code that isn't analyzed. It can make one from a pointer, so the borrow checker
//! doesn't stop a write to where it leads.
use crate::construct::Construct;
use crate::ir::{FnId, Kind, TyId};
use crate::run::{Outcome, Run};
use crate::sorts::{Question, View};
use crate::term::{Op, Term};
use crate::value::{State, Val};
use std::collections::{BTreeSet, HashSet};

impl Run<'_> {
    /// Only the second attempt forgets what is behind such a reference.
    pub fn refuse_made_reference(&self, params: &[TyId], result: TyId) -> Outcome<()> {
        let written = (params.iter()).filter(|&&it| matches!(self.view(it), View::Borrow(_)));
        if self.contract_types.is_none()
            && (written.chain([&result])).any(|&it| self.has_reference_into(it, None))
        {
            return self.unsupported(Construct::MadeReference);
        }
        Ok(())
    }

    /// Whether it is safe code of std that only has its arguments to make references from.
    pub fn only_runs_std(&self, id: FnId) -> bool {
        let function = &self.program.fns[id];
        let mut types = (self.params(id).into_iter()).chain(function.args.iter().copied());
        function.is_std && !function.is_unsafe && types.all(|it| self.is_data_of_std(it))
    }

    fn is_data_of_std(&self, ty: TyId) -> bool {
        self.remembered(Question::DataOfStd, ty, || {
            !self.is_opaque(ty)
                && !self.reaches(ty, &|it| match &self.program.types[it].kind {
                    Kind::Adt(adt) => {
                        !adt.is_std || !adt.args.iter().all(|&it| self.is_data_of_std(it))
                    }
                    kind => matches!(kind, Kind::Closure { .. } | Kind::FnDef(_)),
                })
        })
    }

    /// Whether it has a reference that may lead into a local of that type, or anywhere.
    pub fn has_reference_into(&self, ty: TyId, local: Option<TyId>) -> bool {
        let fits = |to, local| {
            let (sizes, bytes) = (self.sizes(to), BTreeSet::from([Some(1)]));
            sizes == bytes || self.is_opaque(local) || sizes.is_subset(&self.sizes(local))
        };
        self.remembered(Question::ReferenceInto(local), ty, || {
            self.reaches(ty, &|it| match self.program.types[it].kind {
                Kind::Ref { mutable: false, to } => {
                    self.has_data(to) && local.is_none_or(|it| fits(to, it))
                }
                _ => false,
            })
        })
    }

    /// The sizes of the numbers and pointers that it owns.
    fn sizes(&self, ty: TyId) -> BTreeSet<Option<u64>> {
        let (mut found, mut seen, mut todo) = (BTreeSet::new(), HashSet::from([ty]), vec![ty]);
        while let Some(it) = todo.pop() {
            let (inner, of) = (self.inner_types(it), &self.program.types[it]);
            match of.kind {
                Kind::Str => _ = found.insert(Some(1)),
                Kind::Ref { .. } => _ = found.insert(of.size),
                _ if inner.is_empty() => found.extend(Some(of.size).filter(|&it| it != Some(0))),
                _ => todo.extend(inner.into_iter().filter(|&it| seen.insert(it))),
            }
        }
        found
    }

    /// Forgets what a write to this slot may change behind such references.
    pub fn forget_references_into(&mut self, state: &mut State, written: usize) -> Outcome<()> {
        let is_lent = |&it: &TyId| matches!(self.view(it), View::Borrow(to) if !self.is_handle(to));
        let lent = self.params(self.root).into_iter().filter(is_lent).count();
        let local = (written >= lent).then_some(state.slots[written].0);
        for slot in 0..state.slots.len() {
            match state.slots[slot] {
                (ty, Val::Term(old)) => {
                    state.slots[slot].1 = Val::Term(self.after_write(state, ty, old, local)?)
                }
                (ty, Val::Parts(_) | Val::Cases(..)) if self.has_reference_into(ty, local) => {
                    self.forget_slot(state, slot)?
                }
                _ => {}
            }
        }
        Ok(())
    }

    fn after_write(
        &mut self,
        state: &State,
        ty: TyId,
        old: Term,
        local: Option<TyId>,
    ) -> Outcome<Term> {
        let mut whole = old;
        while let Op::Part(..) | Op::At | Op::Slice = self.terms.op(whole) {
            whole = self.terms.arg(whole, 0);
        }
        if self.is_handle(ty)
            || !self.has_reference_into(ty, local)
            || self.terms.is_older_than(whole, self.inputs)
        {
            return Ok(old);
        }
        if let View::Fields(types) = self.view(ty)
            && !self.is_recursive_type(ty)
        {
            let mut parts = vec![];
            for (at, ty) in (0..).zip(types) {
                let part = self.terms.part(old, 0, at);
                parts.push(self.after_write(state, ty, part, local)?);
            }
            return Ok(self.terms.build(self.terms.sort(old), 0, parts));
        }
        let new = self.fresh(state, "unknown", ty)?;
        let held = self.invariants(state, ty, old)?;
        let holds = self.invariants(state, ty, new)?;
        let mut kept = self.terms.implies(held, holds);
        if let Kind::Ref { to, .. } = self.program.types[ty].kind
            && let Kind::Slice(_) | Kind::Str = self.program.types[to].kind
        {
            let is_set = self.valid(ty, old, true, &mut vec![]);
            let (old, new) = (self.terms.length(old), self.terms.length(new));
            let same = self.terms.eq(old, new);
            let same = self.terms.implies(is_set, same);
            kept = self.terms.and(kept, same);
        }
        self.assume(state, kept);
        Ok(new)
    }
}
