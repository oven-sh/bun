//! The second attempt for a function without attributes whose only obligations are the `requires`
//! of its callees. An unsupported step gives an arbitrary value, and forgets all cells, heap
//! allocations and places that are ever borrowed mutably.
//!
//! An untracked reference, or a value whose type has no sort, is a number. Each read of what it
//! leads to gives an arbitrary value. Only the addresses of fields, and so of cells, are known.
use crate::cells::{By, Writes};
use crate::construct::Construct;
use crate::graph::{Role, operands_of_statement, types_along};
use crate::ir::*;
use crate::refusal::Failure;
use crate::run::{Frame, Outcome, Run, type_of};
use crate::sorts::{Question, View, big};
use crate::term::{Sort, Term};
use crate::value::{Borrow, State, Val};
use std::collections::HashSet;

const MAX_INLINED_BLOCKS: usize = 200;
const MAX_TYPES_IN_VALUE: usize = 40;

impl<'a> Run<'a> {
    pub fn verify_caller(&mut self) -> Outcome<Vec<(String, Term)>> {
        let (root, function) = (self.root, &self.program.fns[self.root]);
        let (mut state, mut inputs, mut args) = (State::default(), vec![], vec![]);
        self.assumptions
            .push("the process aborts when memory or stack runs out".to_string());
        self.contract_types = Some(self.types_in_contracts());
        for (ty, name) in &function.locals[1..=function.params] {
            let held = match self.view(*ty) {
                View::Borrow(to) if !self.is_handle(to) => to,
                _ => *ty,
            };
            self.refuse_escaping_code(held)?;
            let value = self.arbitrary(&state, held)?;
            if let (Some(name), false) = (name, self.is_handle(held)) {
                inputs.push((name.clone(), value));
                self.cells_in(name, held, value, &mut inputs)?;
            }
            if held == *ty {
                args.push(Val::Term(value));
            } else {
                args.push(Val::borrow(state.slots.len()));
                state.slots.push((held, Val::Term(value)));
            }
        }
        self.require_lasting_invariants()?;
        self.lent = state.slots.len();
        self.borrowed.extend(0..self.lent);
        let mut frame = self.frame(&mut state, root, args)?;
        frame.is_root = true;
        self.stack.push(root);
        self.refuse_escaping_code(function.locals[0].0)?;
        self.body(state, frame)?;
        Ok(inputs)
    }

    pub fn may_break_invariant(&self, id: FnId) -> bool {
        let mut locals = self.program.fns[id].locals.iter();
        locals.any(|it| match self.program.types[it.0].kind {
            Kind::Ptr { to, .. } => self.contains_checked_invariant(to),
            _ => self.may_change_invariant(it.0),
        })
    }

    pub fn may_change_invariant(&self, ty: TyId) -> bool {
        match &self.program.types[ty].kind {
            Kind::Ref { mutable: false, .. } => false,
            &Kind::Ref { to, .. }
                if matches!(self.program.types[to].kind, Kind::Closure { .. }) =>
            {
                self.may_change_invariant(to)
            }
            Kind::Closure { captures, .. } => {
                captures.iter().any(|&it| self.may_change_invariant(it))
            }
            _ => self.contains_checked_invariant(ty),
        }
    }

    /// The types in the signatures of contracts and specifications. They need their sorts, however
    /// large they are.
    fn types_in_contracts(&self) -> HashSet<TyId> {
        let (mut seen, mut todo) = (HashSet::from([self.root]), vec![self.root]);
        let found = std::cell::RefCell::new(HashSet::new());
        while let Some(id) = todo.pop() {
            let is_plain =
                self.graph.role(id) == Role::Inlined && self.program.fns[id].in_normal_build;
            let function = &self.program.fns[id];
            let count = match function.in_normal_build {
                true => function.params + 1,
                false => function.locals.len(),
            };
            for it in function.locals[..count].iter().filter(|_| !is_plain) {
                self.reaches(it.0, &|it| {
                    found.borrow_mut().insert(it);
                    false
                });
            }
            todo.extend(
                self.graph
                    .dependencies(id)
                    .iter()
                    .filter(|&&it| seen.insert(it)),
            );
        }
        let own = (0..self.program.types.len()).filter(|&it| self.has_own_invariant(it));
        for it in own {
            self.reaches(it, &|it| {
                found.borrow_mut().insert(it);
                false
            });
        }
        found.into_inner()
    }

    pub fn is_handle(&self, ty: TyId) -> bool {
        let Some(contract_types) = &self.contract_types else {
            return false;
        };
        if let View::Transparent(to) = self.view(ty) {
            return self.has_no_sort(ty) || self.is_handle(to);
        }
        let count = std::cell::Cell::new(0);
        let is_large =
            || self.reaches(ty, &|_| count.replace(count.get() + 1) > MAX_TYPES_IN_VALUE);
        self.remembered(Question::Handle, ty, || {
            self.reaches(ty, &|it| self.has_no_sort(it))
                || !contract_types.contains(&ty) && is_large()
        })
    }

    /// Whether an unsupported step is allowed here.
    pub fn allows_unsupported(&self) -> bool {
        self.contract_types.is_some() && self.may_panic() && self.stack.len() == 1
    }

    /// Whether it is assumed, and not proved, that the behavior is defined.
    pub fn may_be_undefined(&self) -> bool {
        self.contract_types.is_some() && self.may_panic()
    }

    /// Undoes the step if it fails.
    pub fn recover<T>(&mut self, step: impl FnOnce(&mut Self) -> Outcome<T>) -> Option<T> {
        let counts = [self.facts.len(), self.goals.len(), self.terminations.len()];
        let (stack, at) = (self.stack.clone(), self.at);
        let mode = (self.pure, self.defining, self.is_strict, self.is_measuring);
        let side_conditions = self.side_conditions.clone();
        let found = step(self).ok();
        if found.is_none() {
            self.facts.truncate(counts[0]);
            self.goals.truncate(counts[1]);
            self.terminations.truncate(counts[2]);
            (self.stack, self.at) = (stack, at);
            (self.pure, self.defining, self.is_strict, self.is_measuring) = mode;
            self.side_conditions = side_conditions;
        }
        found
    }

    /// Like `recover`, for a step that changes the state.
    fn attempt<T>(
        &mut self,
        state: &mut State,
        step: impl FnOnce(&mut Self, &mut State) -> Outcome<T>,
    ) -> Option<T> {
        let mut after = state.clone();
        let found = self.recover(|run| step(run, &mut after))?;
        *state = after;
        Some(found)
    }

    pub fn arbitrary(&mut self, state: &State, ty: TyId) -> Outcome<Term> {
        let value = self.fresh(state, "unknown", ty)?;
        self.assume_invariants(state, ty, value)?;
        Ok(value)
    }

    fn apply_uninterpreted(&mut self, name: String, args: Vec<Term>, result: Sort) -> Term {
        let terms = &mut self.terms;
        let symbol = *self.names.entry(name).or_insert_with(|| {
            let symbol = terms.symbol("memory", vec![Sort::Int; args.len()], result);
            terms.symbols[symbol as usize].is_free = true;
            symbol
        });
        self.terms.apply(symbol, args)
    }

    pub fn field_address(&mut self, of: Term, ty: TyId, case: u32, at: usize) -> Term {
        self.apply_uninterpreted(format!("field {ty} {case} {at}"), vec![of], Sort::Int)
    }

    /// The invariants of the models of the standard library aren't obligations of callers.
    pub fn contains_checked_invariant(&self, ty: TyId) -> bool {
        self.remembered(Question::CheckedInvariant, ty, || {
        self.reaches(ty, &|it| {
            matches!(&self.program.types[it].kind, Kind::Adt(adt) if !adt.is_std && !adt.invariants.is_empty())
        })
})
    }

    pub fn has_own_invariant(&self, ty: TyId) -> bool {
        matches!(&self.program.types[self.plain(ty)].kind, Kind::Adt(adt) if !adt.invariants.is_empty())
    }

    pub fn read_memory(&mut self, state: &State, at: Term, ty: TyId) -> Outcome<Val> {
        Ok(match (self.view(ty), &self.program.types[ty].kind) {
            (View::Borrow(_) | View::Transparent(_), _) => Val::Term(self.arbitrary(state, ty)?),
            _ if self.is_handle(ty) => Val::Term(at),
            (View::Opaque, Kind::Adt(adt)) if adt.has_cell => {
                let sort = self.sort(ty)?;
                Val::Term(self.apply_uninterpreted(format!("cell {ty}"), vec![at], sort))
            }
            (View::Fields(types), _) if self.contains_cell(ty) && !self.has_invariants(ty) => {
                let mut parts = vec![];
                for (number, part) in types.into_iter().enumerate() {
                    let at = self.field_address(at, ty, 0, number);
                    parts.push(self.read_memory(state, at, part)?);
                }
                self.built(ty, 0, parts)?
            }
            _ => Val::Term(self.arbitrary(state, ty)?),
        })
    }

    pub fn assume_discriminant(&mut self, state: &State, adt: &Adt, found: Term) -> Term {
        let each = adt.variants.iter().map(|it| {
            let number = self.terms.big(big(it.discriminant));
            self.terms.eq(found, number)
        });
        let each: Vec<Term> = each.collect();
        let any = self.terms.any(&each);
        self.assume(state, any);
        found
    }

    pub fn has_data(&self, ty: TyId) -> bool {
        match self.view(ty) {
            View::Fields(parts) => parts.into_iter().any(|it| self.has_data(it)),
            View::Opaque => false,
            _ => self.program.types[ty].size != Some(0),
        }
    }

    /// Whether the value includes data that is behind a pointer.
    pub fn holds_pointer(&self, ty: TyId) -> bool {
        self.remembered(Question::Pointer, ty, || {
            self.reaches(
                ty,
                &|it| match (self.view(it), &self.program.types[it].kind) {
                    (View::List { .. }, kind) => !matches!(kind, Kind::Array(..)),
                    (View::Transparent(to), _) => self.has_data(to),
                    _ => false,
                },
            )
        })
    }

    /// A cell may overlap the place, and a reference may lead to it.
    pub fn before_write(&mut self, state: &mut State, place: &Val) -> Outcome<()> {
        let may_overlap = |it: &&Borrow| {
            let ty = state.slots[it.slot].0;
            let is_reference = matches!(self.program.types[ty].kind, Kind::Ref { .. });
            self.borrowed.contains(&it.slot)
                || !is_reference && self.contains_cell(ty)
                || !it.selectors.is_empty() && self.holds_pointer(state.slots[it.slot].0)
        };
        if self.contract_types.is_some() && place.borrows().iter().any(may_overlap) {
            (state.cells).forget(&mut self.terms, &Writes::all(self.root), By::Write);
        }
        for Borrow { slot, .. } in place.borrows() {
            let (ty, old) = &state.slots[*slot];
            if (self.may_be_undefined() || self.has_made_reference)
                && (*slot < self.lent || self.borrowed.contains(slot) || self.viewed.contains(slot))
                || *old != Val::Uninit && self.may_be_viewed(*ty)
            {
                self.forget_references_into(state, (*slot >= self.lent).then_some(*ty))?;
            }
        }
        Ok(())
    }

    pub fn forget_slot(&mut self, state: &mut State, slot: usize) -> Outcome<()> {
        let (ty, old) = state.slots[slot].clone();
        if old == Val::Uninit {
            return Ok(());
        }
        // A handle has no parts that a reference can lead to.
        let is_inside = |it: &&Borrow| it.slot == slot && !it.selectors.is_empty();
        for other in state.slots.iter_mut().filter(|_| self.is_handle(ty)) {
            if other.1.borrows().iter().any(is_inside) {
                other.1 = Val::Untracked;
            }
        }
        state.slots[slot].1 = Val::Term(self.fresh(state, "unknown", ty)?);
        Ok(())
    }

    /// Forgets all that an untracked reference can reach, apart from cells.
    pub fn forget_memory(&mut self, state: &mut State) -> Outcome<()> {
        for slot in 0..state.slots.len() {
            let (ty, value) = &state.slots[slot];
            let is_address = match value {
                Val::Term(_) => self.is_handle(*ty),
                value => matches!(value, Val::Borrow(_) | Val::Either(..)),
            };
            if self.borrowed.contains(&slot) || !is_address && self.holds_pointer(*ty) {
                self.forget_slot(state, slot)?;
            }
        }
        self.lose_borrows(state, &Writes::all(self.root))
    }

    /// Forgets cells too.
    pub fn forget_all(&mut self, state: &mut State, by: By) -> Outcome<()> {
        self.assumptions.push(
            "code that isn't analyzed preserves type invariants, has no undefined behavior, and gives each allocation one owner"
                .to_string(),
        );
        (state.cells).forget(&mut self.terms, &Writes::all(self.root), by);
        self.forget_memory(state)
    }

    /// Whether no shared reference leads to the place.
    pub fn may_be_written(&self, frame: Frame, place: &Place) -> bool {
        let types = types_along(self.program, frame.function, place);
        let is_shared = |it: TyId| {
            matches!(
                self.program.types[it].kind,
                Kind::Ref { mutable: false, .. }
            )
        };
        let mut steps = place.projections.iter().zip(types);
        !steps.any(|(step, ty)| matches!(step, Projection::Deref) && is_shared(ty))
    }

    /// Rejects a place inside a value with an invariant, because a write there wouldn't be checked.
    pub fn refuse_inside_invariant(&self, frame: Frame, place: &Place) -> Outcome<()> {
        let types = types_along(self.program, frame.function, place);
        let mut steps = place.projections.iter().zip(types);
        if steps
            .any(|(step, ty)| matches!(step, Projection::Field(..)) && self.has_own_invariant(ty))
        {
            return self.unsupported(Construct::AccessToInvariantField);
        }
        Ok(())
    }

    fn refuse_unchecked_read(&mut self, frame: Frame, place: &Place) -> Outcome<()> {
        self.refuse_escaping_code(place.ty)?;
        if !self.program.types[place.ty].is_copy {
            self.refuse_inside_invariant(frame, place)?;
        }
        let types = types_along(self.program, frame.function, place);
        let is_union = |it| matches!(self.view(it), View::Opaque);
        let mut steps = place.projections.iter().zip(types);
        if steps.any(|(step, ty)| matches!(step, Projection::Field(..)) && is_union(ty)) {
            self.refuse_unchecked_value(place.ty)?;
        }
        Ok(())
    }

    pub fn argument(&mut self, state: &mut State, frame: Frame, it: &Operand) -> Outcome<Val> {
        if !self.allows_unsupported() {
            return self.operand(state, frame, it);
        }
        if let Some(value) = self.attempt(state, |run, state| run.operand(state, frame, it)) {
            return Ok(value);
        }
        match it {
            Operand::Copy(place) | Operand::Move(place) => {
                self.refuse_unchecked_read(frame, place)?
            }
            Operand::Const(_, ty) => self.refuse_unchecked_value(*ty)?,
        }
        Ok(Val::Term(self.arbitrary(state, type_of(it))?))
    }

    pub fn refuse_unchecked_value(&mut self, ty: TyId) -> Outcome<()> {
        self.refuse_escaping_code(ty)?;
        if self.has_invariants(ty) {
            return self.unsupported(Construct::CreationOfInvariant);
        }
        Ok(())
    }

    pub fn assign_or_forget(
        &mut self,
        state: &mut State,
        frame: Frame,
        place: &Place,
        value: Val,
    ) -> Outcome<()> {
        let step =
            |run: &mut Self, state: &mut State| run.write(state, frame, place, value.clone());
        if self.attempt(state, step).is_none() {
            self.refuse_escaping_code(place.ty)?;
            self.refuse_inside_invariant(frame, place)?;
            self.forget_slot(state, frame.base + place.local)?;
            self.forget_all(state, By::Write)?;
        }
        Ok(())
    }

    pub fn statement_or_forget(
        &mut self,
        state: &mut State,
        frame: Frame<'a>,
        statement: &Statement,
    ) -> Outcome<()> {
        let assigned = match statement {
            Statement::Assign(place, rvalue, at) => {
                self.here(frame, *at);
                let step =
                    |run: &mut Self, state: &mut State| run.rvalue(state, frame, rvalue, place.ty);
                if let Some(value) = self.attempt(state, step) {
                    return self.assign(state, frame, place, value);
                }
                for it in operands_of_statement(statement) {
                    self.refuse_escaping_code(type_of(it))?;
                    self.argument(state, frame, it)?;
                }
                match rvalue {
                    Rvalue::Ref {
                        place,
                        mutable: true,
                    }
                    | Rvalue::Address(place)
                    | Rvalue::BoxDeref(place) => self.refuse_inside_invariant(frame, place)?,
                    Rvalue::Ref { place, .. } => self.refuse_unchecked_read(frame, place)?,
                    Rvalue::Use(_) => {}
                    _ => self.refuse_unchecked_value(place.ty)?,
                }
                Some(place)
            }
            Statement::Opaque(it) => {
                self.here(frame, it.at);
                (it.constants.iter()).try_for_each(|&it| self.refuse_unchecked_value(it))?;
                (it.read.iter()).try_for_each(|it| self.refuse_unchecked_read(frame, it))?;
                (it.changed.iter()).try_for_each(|it| self.refuse_inside_invariant(frame, it))?;
                if it.is_call
                    || !it.changed.is_empty()
                    || it.assigned.is_none() && !it.read.is_empty()
                {
                    self.forget_all(state, By::Write)?;
                }
                (it.assigned.iter()).try_for_each(|it| self.refuse_unchecked_value(it.ty))?;
                it.assigned.as_ref()
            }
            Statement::Assume(_) => None,
            Statement::Clause(..) => return self.unsupported(Construct::Attribute),
            Statement::Unsupported(what) => return self.unsupported(what.clone()),
        };
        let Some(place) = assigned else { return Ok(()) };
        let value = Val::Term(self.arbitrary(state, place.ty)?);
        self.assign(state, frame, place, value)
    }

    /// A call to code that isn't analyzed.
    pub fn unknown(
        &mut self,
        state: &mut State,
        args: Vec<(Val, TyId)>,
        result: Option<TyId>,
        by: By,
    ) -> Outcome<Val> {
        if self.contract_types.is_none() {
            return self.unknown_with_plain_data(state, &args, result, by);
        }
        if let By::Call(callee) = by {
            self.queue_unverified_callees(callee)?;
            let function = &self.program.fns[callee];
            if function.is_std && function.is_unsafe {
                self.refuse_unchecked_value(function.locals[0].0)?;
            }
        }
        (args.iter()).try_for_each(|it| self.refuse_escaping_code(it.1))?;
        self.forget_all(state, by)?;
        match result.filter(|&it| !matches!(self.view(it), View::Empty)) {
            Some(ty) => Ok(Val::Term(self.arbitrary(state, ty)?)),
            None => Ok(Val::Uninit),
        }
    }

    /// An untracked `&mut` argument gets a slot for the call.
    pub fn call_by_contract_in_caller(
        &mut self,
        state: &mut State,
        callee: FnId,
        mut args: Vec<Val>,
    ) -> Outcome<Val> {
        if self.may_be_undefined() && !self.graph.is_trusted(callee) {
            self.refuse_overlap(callee)?;
        }
        let first = state.slots.len();
        for (arg, ty) in args.iter_mut().zip(self.params(callee)) {
            if let (&Val::Term(at), View::Borrow(to)) = (&*arg, self.view(ty)) {
                let held = self.read_memory(state, at, to)?;
                *arg = Val::borrow(state.slots.len());
                state.slots.push((to, held));
            }
        }
        self.passes_address = state.slots.len() > first;
        if self.passes_address && !self.allows_unsupported() {
            return self.unsupported(Construct::WriteThroughUntracked);
        }
        let result = self.call_by_contract(state, callee, args)?;
        state.slots.truncate(first);
        Ok(result)
    }

    /// Large functions take too long to inline.
    pub fn is_worth_inlining(&self, callee: FnId) -> bool {
        let (mut seen, mut todo, mut blocks) = (HashSet::from([callee]), vec![callee], 0);
        while let Some(it) = todo.pop().filter(|_| blocks <= MAX_INLINED_BLOCKS) {
            if self.graph.role(it) == Role::Inlined && self.program.fns[it].krate != "mordant_model"
            {
                if self.may_break_invariant(it) {
                    return false;
                }
                blocks += self.program.fns[it].blocks.as_ref().map_or(0, Vec::len);
                todo.extend(
                    self.graph
                        .dependencies(it)
                        .iter()
                        .filter(|&&it| seen.insert(it)),
                );
            }
        }
        blocks <= MAX_INLINED_BLOCKS
    }

    /// A condition whose failure is undefined behavior.
    pub fn require_defined(&mut self, state: &mut State, claim: Term, failure: Failure) {
        if self.may_be_undefined() {
            self.assumptions
                .push("functions without attributes have no undefined behavior".to_string());
            state.enter(&mut self.terms, claim);
        } else {
            self.require(state, claim, failure, None);
        }
    }
}
