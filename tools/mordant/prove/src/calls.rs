//! Calls, clauses, specifications, and the obligations of a whole function.
//!
//! The solver's sorts have more values than the Rust types (a byte can be 300), and the assertions
//! must still be consistent. Axioms hold for all values of a sort. Facts hold for one execution, in
//! which each term is a valid value. A specification function equals its body only where its
//! `requires` holds and the body doesn't panic, and its recursion is proved to terminate there.
//! Elsewhere its result is arbitrary, so its type must be inhabited.
use crate::budget::limited;
use crate::cells::{By, Writes};
use crate::evaluate::Definition;
use crate::graph::{Graph, Role};
use crate::ir::*;
use crate::obligations::{GoalKind, Obligations, Termination};
use crate::run::{
    Frame, LoopClauses, ModelConditions, Outcome, Run, SideCondition, Unsupported, too_large,
    type_of,
};
use crate::sorts::Question;
use crate::sorts::{Length, View};
use crate::term::{FALSE, Sort, TRUE, Term, Terms};
use crate::value::{State, Val};
use std::collections::HashSet;

pub struct Generated {
    pub obligations: Obligations,
    pub assumptions: Vec<String>,
    pub also_verify: Vec<FnId>,
    pub may_retry: bool,
}

/// A retry unrolls the loops of a function with attributes, and avoids the conditions of models in
/// a function without.
pub fn obligations(
    program: &Program,
    graph: &Graph,
    to_verify: &[FnId],
    root: FnId,
    is_retry: bool,
) -> Outcome<Generated> {
    let attempt = |is_second| {
        let work = || obligations_with(program, graph, to_verify, root, is_retry, is_second);
        limited(&program.fns[root].path, work).unwrap_or(Err(Some(too_large(program.fns[root].at))))
    };
    match attempt(false) {
        Err(Some(why)) => attempt(true).map_err(|it| it.unwrap_or(why)),
        found => found.map_err(Option::unwrap),
    }
}

fn obligations_with(
    program: &Program,
    graph: &Graph,
    to_verify: &[FnId],
    root: FnId,
    is_retry: bool,
    is_second_attempt: bool,
) -> Result<Generated, Option<Unsupported>> {
    let is_strict = graph.role(root) != Role::Inlined;
    let unrolls = is_retry && is_strict;
    let mut run = Run {
        new_cells: Default::default(),
        inputs: 0,
        read_from_cells: vec![],
        program,
        graph,
        to_verify,
        also_verify: vec![],
        root,
        terms: Terms::new(),
        sorts: Default::default(),
        borrow_holders: Default::default(),
        names: Default::default(),
        shared: Default::default(),
        facts: vec![],
        goals: vec![],
        terminations: vec![],
        candidates: 0,
        assumptions: vec![],
        in_bytes: vec![],
        at: program.fns[root].at,
        stack: vec![],
        pure: None,
        side_conditions: vec![],
        defining: None,
        memory_facts: 0,
        is_strict,
        unrolled: unrolls.then_some(0),
        may_unroll_loop: false,
        model_conditions: match is_retry {
            true => ModelConditions::Avoided,
            false => ModelConditions::NoneSoFar,
        },
        measure: vec![],
        is_measuring: false,
        contract_types: None,
        passes_address: false,
        borrowed: HashSet::new(),
        queued: HashSet::new(),
        answers: Default::default(),
    };
    let inputs = if !is_second_attempt {
        run.verify_root()?
    } else if is_strict || !program.fns[root].in_normal_build || run.may_break_invariant(root) {
        return Err(None);
    } else {
        run.verify_caller()?
    };
    if unrolls && !run.may_unroll_loop {
        run.unsupported::<()>("no loop can be unrolled")?;
    }
    let Run {
        terms,
        facts,
        goals,
        candidates,
        terminations,
        mut assumptions,
        also_verify,
        may_unroll_loop,
        model_conditions,
        ..
    } = run;
    assumptions.sort();
    assumptions.dedup();
    Ok(Generated {
        obligations: Obligations {
            terms,
            facts,
            goals,
            candidates,
            terminations,
            inputs,
        },
        assumptions,
        also_verify,
        may_retry: is_strict && may_unroll_loop || model_conditions == ModelConditions::Required,
    })
}

impl<'a> Run<'a> {
    pub fn params(&self, id: FnId) -> Vec<TyId> {
        let function = &self.program.fns[id];
        function.locals[1..=function.params]
            .iter()
            .map(|it| it.0)
            .collect()
    }

    fn verify_root(&mut self) -> Outcome<Vec<(String, Term)>> {
        let (root, function) = (self.root, &self.program.fns[self.root]);
        let (mut state, mut inputs, mut args, mut borrowed) =
            (State::default(), vec![], vec![], vec![]);
        let is_spec = self.graph.role(root) == Role::Spec;
        if is_spec && self.graph.has(root, Keyword::Ensures) {
            return self.unsupported("`ensures` on a specification function (state it in a lemma)");
        }
        if function.in_normal_build {
            self.assumptions
                .push("the process aborts when memory or stack runs out".to_string());
        }
        // A trait method can be called through drops, `dyn` and type parameters, where `requires`
        // isn't checked.
        if function.trait_path.is_some() && self.graph.has(root, Keyword::Requires) {
            return self.unsupported("`requires` on a trait method (use a type invariant)");
        }
        if self.contains_borrow(function.locals[0].0) {
            return self.unsupported("returning a value that contains a `&mut`");
        }
        self.refuse_escaping_code(function.locals[0].0)?;
        for (at, ty) in self.params(root).into_iter().enumerate() {
            let name = function.locals[at + 1].1.clone().unwrap_or_default();
            let held = if let View::Borrow(to) = self.view(ty) {
                to
            } else {
                ty
            };
            let value = self.fresh(&state, &name, held)?;
            inputs.push((name, value));
            if !is_spec {
                self.assume_invariants(&state, held, value)?;
            }
            if held == ty {
                args.push(Val::Term(value));
            } else {
                self.refuse_escaping_code(held)?;
                borrowed.push(state.slots.len());
                args.push(Val::borrow(state.slots.len()));
                state.slots.push((held, Val::Term(value)));
            }
        }
        let before: Vec<Val> = inputs.iter().map(|it| Val::Term(it.1)).collect();
        for ((name, value), ty) in inputs.clone().into_iter().zip(self.params(root)) {
            let held = if let View::Borrow(to) = self.view(ty) {
                to
            } else {
                ty
            };
            self.cells_in(&name, held, value, &mut inputs)?;
        }
        for (claim, _) in self.clauses(&state, root, Keyword::Requires, &before)? {
            self.assume(&state, claim);
        }
        let mut real = state.clone();
        for (ty, value) in self.params(root).into_iter().zip(&before) {
            let held = if let View::Borrow(to) = self.view(ty) {
                to
            } else {
                ty
            };
            if self.graph.has(root, Keyword::Requires) || self.has_invariants(held) {
                real.path.push(self.deeply_valid(held, self.term(value)?));
            }
        }
        for (ty, value) in std::mem::take(&mut self.read_from_cells) {
            real.path.push(self.deeply_valid(ty, value));
        }
        self.goal(
            &real,
            FALSE,
            GoalKind::Reachable,
            "no input was found that satisfies `requires` and the type invariants",
            None,
        );
        if self.graph.is_trusted(root) {
            let result = self.call_by_contract(&mut state, root, args)?;
            for (ty, value) in state.slots.iter().chain([&(function.locals[0].0, result)]) {
                real.path.push(self.deeply_valid(*ty, self.term(value)?));
            }
            for (ty, value) in std::mem::take(&mut self.read_from_cells) {
                real.path.push(self.deeply_valid(ty, value));
            }
            self.goal(
                &real,
                FALSE,
                GoalKind::Reachable,
                "no result was found that satisfies `ensures`",
                None,
            );
            return Ok(inputs);
        }
        if self.is_strict && self.graph.is_recursive(root) {
            let cycle = (0..self.program.fns.len())
                .filter(|&it| self.graph.cycle(it) == self.graph.cycle(root));
            if cycle
                .map(|it| self.graph.role(it))
                .any(|it| it != Role::Inlined && (it == Role::Spec) != is_spec)
            {
                return self.unsupported(
                    "mutual recursion between a specification function and other code",
                );
            }
            self.measure = self.measure_of(&state, root, args.clone())?;
        }
        if is_spec {
            let (_, side_conditions) =
                self.without_effects(&state, |run, state| run.inline_call(state, root, args))?;
            for side_condition in side_conditions.into_iter().filter(|it| it.is_measure) {
                self.at = side_condition.at;
                self.goal(
                    &state,
                    side_condition.claim,
                    GoalKind::Required,
                    "this recursion may not terminate, because the `decreases` value may be negative or may not decrease",
                    None,
                );
            }
            return Ok(inputs);
        }
        let mut frame = self.frame(&mut state, root, args)?;
        frame.is_root = true;
        self.stack.push(root);
        let returns = self.body(state, frame)?;
        let never = self.candidates;
        if self.is_strict {
            self.candidates += 1;
            self.terminations.push(Termination {
                candidates: vec![],
                never_returns: Some(never),
                at: function.at,
            });
        }
        for (mut state, result) in returns {
            self.at = function.at;
            if self.is_strict {
                self.goal(&state, FALSE, GoalKind::Candidate(never), "", None);
            }
            let mut after: Vec<(TyId, Val)> = borrowed
                .iter()
                .map(|&slot| state.slots[slot].clone())
                .collect();
            after.push((function.locals[0].0, result));
            for (ty, value) in &after {
                self.require_invariants(&mut state, *ty, value)?;
            }
            let all: Vec<Val> = before
                .iter()
                .cloned()
                .chain(after.into_iter().map(|it| it.1))
                .collect();
            for (claim, clause) in self.clauses(&state, root, Keyword::Ensures, &all)? {
                self.require(&mut state, claim, "`ensures` may not hold", Some(clause));
            }
        }
        Ok(inputs)
    }

    /// Executes a step that must have no effect. Returns its result, if any, and its side
    /// conditions.
    pub fn without_effects(
        &mut self,
        state: &State,
        step: impl FnOnce(&mut Self, State) -> Outcome<Option<(State, Val)>>,
    ) -> Outcome<(Option<Val>, Vec<SideCondition>)> {
        let outer = (
            self.pure.replace(state.path.len()),
            std::mem::take(&mut self.side_conditions),
            self.at,
        );
        let result = step(self, state.clone())?;
        if result
            .as_ref()
            .is_some_and(|it| it.0.slots[..state.slots.len()] != state.slots[..])
        {
            return self.unsupported("a write in an attribute, a specification function or a closure passed to `any`, `all` or `position`");
        }
        if (result.as_ref()).is_some_and(|it| it.0.now.len() != state.now.len()) {
            return self.unsupported("`return`, `break` or `?` inside `old(..)`");
        }
        (self.pure, self.at) = (outer.0, outer.2);
        Ok((
            result.map(|it| it.1),
            std::mem::replace(&mut self.side_conditions, outer.1),
        ))
    }

    /// A clause holds if it returns `true` and does not panic.
    fn holds(
        &mut self,
        state: &State,
        step: impl FnOnce(&mut Self, State) -> Outcome<Option<(State, Val)>>,
    ) -> Outcome<Term> {
        let (side_conditions, value) = self.evaluate_clause(state, step)?;
        Ok(self.terms.and(side_conditions, value))
    }

    /// Returns a safety condition and the result, which is only meaningful where that condition is
    /// true.
    fn evaluate_clause(
        &mut self,
        state: &State,
        step: impl FnOnce(&mut Self, State) -> Outcome<Option<(State, Val)>>,
    ) -> Outcome<(Term, Term)> {
        let (value, side_conditions) = self.without_effects(state, step)?;
        if side_conditions.iter().any(|it| it.is_measure) {
            return self.unsupported("an attribute that calls the function it is on");
        }
        let side_conditions: Vec<Term> = side_conditions.iter().map(|it| it.claim).collect();
        Ok((
            self.terms.all(&side_conditions),
            value.map_or(Ok(FALSE), |it| self.term(&it))?,
        ))
    }

    pub fn clauses(
        &mut self,
        state: &State,
        id: FnId,
        keyword: Keyword,
        args: &[Val],
    ) -> Outcome<Vec<(Term, SpanId)>> {
        let is_owned = |it| self.graph.write_sets.owns_foreign_object(it);
        let function = &self.program.fns[id];
        if function.locals[..=function.params]
            .iter()
            .map(|it| it.0)
            .any(is_owned)
        {
            return self.unsupported("passing or returning a foreign object by value or by `&mut`");
        }
        let mut found = vec![];
        for clause in self.program.fns[id]
            .clauses
            .iter()
            .filter(|it| it.keyword == keyword)
        {
            let own = self.params(clause.closure).first().copied();
            let own = self.read(own, "an attribute whose body isn't available")?;
            let own = self.zero_sized(self.plain(own))?;
            let args = [&[own], args].concat();
            let (side_conditions, value) = self.evaluate_clause(state, |run, state| {
                run.inline_call(state, clause.closure, args)
            })?;
            // A trusted `ensures` is never proved, so it is assumed only where it doesn't panic.
            let claim = match keyword == Keyword::Ensures && self.graph.is_trusted(id) {
                true => self.terms.implies(side_conditions, value),
                false => self.terms.and(side_conditions, value),
            };
            found.push((claim, clause.at));
        }
        Ok(found)
    }

    /// A function value is verified where it is called, so it must not escape.
    pub fn refuse_escaping_code(&self, ty: TyId) -> Outcome<()> {
        let is_code = |it: TyId| {
            matches!(
                self.program.types[it].kind,
                Kind::Closure { .. } | Kind::FnDef(_)
            )
        };
        if self.reaches(ty, &is_code) {
            self.unsupported(
                "passing or returning a closure or function to code that isn't inlined",
            )
        } else {
            Ok(())
        }
    }

    /// Proofs use values that no execution has, such as an item out of bounds. So the type must be
    /// inhabited.
    pub fn refuse_uninhabited(&self, id: FnId) -> Outcome<()> {
        let function = &self.program.fns[id];
        match function.locals[..=function.params]
            .iter()
            .find(|it| self.may_be_uninhabited(it.0))
        {
            Some(it) => self.unsupported(format!(
                "`{}` in the signature of a specification function, because it may have no values",
                self.program.types[it.0].name
            )),
            None => Ok(()),
        }
    }

    /// Inside code that exists only under `prove`.
    pub fn is_in_clause(&self) -> bool {
        self.stack
            .iter()
            .any(|&it| !self.program.fns[it].in_normal_build)
    }

    /// Like `is_in_clause`, and also true inside a closure that is evaluated on arbitrary
    /// arguments.
    pub fn is_proof(&self) -> bool {
        self.pure.is_some() || self.is_in_clause()
    }

    pub fn has_invariants(&self, ty: TyId) -> bool {
        self.remembered(Question::Invariant, ty, || {
            self.reaches(ty, &|it| self.has_own_invariant(it))
        })
    }

    /// The invariants of the value and of everything it contains.
    pub fn invariants(&mut self, state: &State, ty: TyId, value: Term) -> Outcome<Term> {
        if !self.has_invariants(ty) || self.is_handle(ty) {
            return Ok(TRUE);
        }
        // The invariants of the models of std read positions and lengths only.
        let is_own = |it: &FnId| self.program.fns[*it].krate != "mordant_model";
        let has_own = |it: TyId| matches!(&self.program.types[it].kind, Kind::Adt(adt) if adt.invariants.iter().any(is_own));
        if self.is_recursive_type(ty) || self.is_opaque(ty) && self.reaches(ty, &has_own) {
            return self.unsupported(format!(
                "an invariant inside `{}`, which is recursive or contains a cell or a pointer",
                self.program.types[ty].name
            ));
        }
        let mut all = vec![];
        let cases: Vec<Vec<TyId>> = match self.view(ty) {
            View::Transparent(to) => return self.invariants(state, to, value),
            View::List {
                item: Some(item), ..
            } => {
                let (at, length) = (self.terms.bound(Sort::Int), self.terms.length(value));
                let (inside, found) = (self.inside(at, None, length), self.terms.at(value, at));
                let claim = self.invariants(state, item, found)?;
                let claim = self.terms.implies(inside, claim);
                return Ok(self.terms.forall(&[at], claim));
            }
            View::Fields(parts) => vec![parts],
            View::Enum(adt) => adt
                .variants
                .iter()
                .map(|it| it.fields.iter().map(|it| it.1).collect())
                .collect(),
            _ => return self.unsupported("an invariant inside this type"),
        };
        for (case, parts) in cases.into_iter().enumerate() {
            let (is, mut within) = (self.terms.is(case as u32, value), state.clone());
            if !within.enter(&mut self.terms, is) {
                continue;
            }
            for (at, ty) in parts.into_iter().enumerate() {
                let part = self.terms.part(value, case as u32, at as u32);
                let claim = self.invariants(&within, ty, part)?;
                all.push(self.terms.implies(is, claim));
            }
        }
        if let Kind::Adt(adt) = &self.program.types[ty].kind {
            for &invariant in &adt.invariants {
                all.push(self.holds(state, |run, state| {
                    run.inline_call(state, invariant, vec![Val::Term(value)])
                })?);
            }
        }
        Ok(self.terms.all(&all))
    }

    pub fn assume_invariants(&mut self, state: &State, ty: TyId, value: Term) -> Outcome<()> {
        let claim = self.invariants(state, ty, value)?;
        self.assume(state, claim);
        Ok(())
    }

    pub fn require_invariants(&mut self, state: &mut State, ty: TyId, value: &Val) -> Outcome<()> {
        if self.has_invariants(ty) {
            let claim = self.invariants(state, ty, self.term(value)?)?;
            self.require(
                state,
                claim,
                &format!(
                    "the invariant of `{}` may not hold",
                    self.program.types[ty].name
                ),
                None,
            );
        }
        Ok(())
    }

    /// A function without clauses has only the obligations of its own body, so a callee that is not
    /// supported is treated as unknown code.
    pub fn call(
        &mut self,
        mut state: State,
        callee: FnId,
        args: Vec<Val>,
    ) -> Outcome<Option<(State, Val)>> {
        let function = &self.program.fns[callee];
        let is_plain = function.in_normal_build && self.graph.role(callee) == Role::Inlined;
        if !self.may_panic() || !is_plain || self.stack.len() > 1 {
            return self.known_call(state, callee, args);
        }
        if (self.contract_types.is_none() || self.is_worth_inlining(callee))
            && let Some(found) =
                self.recover(|run| run.known_call(state.clone(), callee, args.clone()))
        {
            return Ok(found);
        }
        if args.len() != function.params {
            return self.unsupported(format!("this call of `{}`", function.path));
        }
        let args = args.into_iter().zip(self.params(callee)).collect();
        let result = self.unknown(
            &mut state,
            args,
            Some(function.locals[0].0),
            By::Call(callee),
        )?;
        Ok(Some((state, result)))
    }

    pub fn call_pointer(
        &mut self,
        state: &mut State,
        frame: Frame,
        args: &[Operand],
        result: TyId,
    ) -> Outcome<Val> {
        if !self.may_panic() || self.stack.len() > 1 {
            return self.unsupported("a call through a function pointer or `dyn`");
        }
        let mut values = vec![];
        for arg in args {
            values.push((self.argument(state, frame, arg)?, type_of(arg)));
        }
        self.unknown(state, values, Some(result), By::Pointer)
    }

    fn known_call(
        &mut self,
        mut state: State,
        callee: FnId,
        args: Vec<Val>,
    ) -> Outcome<Option<(State, Val)>> {
        let cells = state.cells.clone();
        if let Some(result) = self.cell_operation(&mut state, callee, &args)? {
            // The cell may overlap any other cell or place.
            if state.cells != cells && self.contract_types.is_some() {
                state.cells = cells;
                (state.cells).forget(&mut self.terms, &Writes::all(callee), By::Write);
                self.cell_operation(&mut state, callee, &args)?;
                self.forget_memory(&mut state)?;
            }
            return Ok(Some((state, result)));
        }
        let is_list = |it| matches!(self.view(it), View::List { .. }) && self.is_handle(it);
        let mut signature = self.program.fns[callee].locals.iter();
        if self.program.fns[callee].is_std && signature.any(|it| self.reaches(it.0, &is_list)) {
            return self.unsupported("a list of values that the prover doesn't track");
        }
        if let Some(result) = self.builtin(&mut state, callee, &args)? {
            return Ok(Some((state, result)));
        }
        let function = &self.program.fns[callee];
        match self.graph.role(callee) {
            Role::Spec
                if self.graph.write_sets.reads(callee)
                    && function.clauses.is_empty()
                    && !self.graph.is_trusted(callee) =>
            {
                self.inline_call(state, callee, args)
            }
            Role::Spec => {
                let result = self.call_spec(&mut state, callee, args)?;
                Ok(Some((state, result)))
            }
            Role::Contracted | Role::Lemma if self.pure.is_none() => {
                let result = match self.contract_types {
                    Some(_) => self.call_by_contract_in_caller(&mut state, callee, args)?,
                    None => self.call_by_contract(&mut state, callee, args)?,
                };
                Ok(Some((state, result)))
            }
            Role::Contracted | Role::Lemma => self.unsupported(format!(
                "calling `{}`, which has attributes, in an attribute, a specification function or a closure passed to `any`, `all` or `position`",
                function.path
            )),
            Role::Inlined
                if function.in_normal_build
                    && !function.is_std
                    && !function.is_derived
                    && function.kind != FnKind::Closure
                    && self.is_in_clause() =>
            {
                self.unsupported(format!(
                    "calling `{}` in an attribute or proof, because it is not in a `#[cfg(proof)]` module",
                    function.path
                ))
            }
            Role::Inlined => self.inline_call(state, callee, args),
        }
    }

    /// Calls a closure or a function, also behind references.
    pub fn call_value(
        &mut self,
        mut state: State,
        mut value: Val,
        mut ty: TyId,
        args: Vec<Val>,
    ) -> Outcome<Option<(State, Val)>> {
        while let Kind::Ref { mutable, to } = self.program.types[ty].kind {
            (value, ty) = (
                if mutable {
                    self.load(&state, &value)?
                } else {
                    value
                },
                to,
            );
        }
        match self.program.types[ty].kind {
            Kind::FnDef(id) => self.call(state, id, args),
            Kind::Closure { body, .. }
                if (self.params(body).first())
                    .is_some_and(|&it| matches!(self.view(it), View::Borrow(_))) =>
            {
                let slot = state.slots.len();
                state.slots.push((ty, value.clone()));
                let Some((mut state, result)) =
                    self.inline_call(state, body, [vec![Val::borrow(slot)], args].concat())?
                else {
                    return Ok(None);
                };
                if state.slots.pop().map(|it| it.1) != Some(value) {
                    return self.unsupported("a closure that mutates what it captured by value");
                }
                Ok(Some((state, result)))
            }
            Kind::Closure { body, .. } => {
                self.inline_call(state, body, [vec![value], args].concat())
            }
            _ => self.unsupported("calling this value"),
        }
    }

    /// Passes these values to code that isn't analyzed, which may write to any cell and through any
    /// `&mut` among them.
    pub fn unknown_with_plain_data(
        &mut self,
        state: &mut State,
        args: &[(Val, TyId)],
        result: Option<TyId>,
        by: By,
    ) -> Outcome<Val> {
        self.assumptions.push(
            "code that isn't analyzed preserves type invariants, and writes only to cells and through the `&mut` references passed to it"
                .to_string(),
        );
        if let By::Call(callee) = by {
            self.queue_unverified_callees(callee)?;
        }
        self.require_all_invariants(state)?;
        let (mut borrowed, mut allowed) = (vec![], usize::MAX);
        for &(ref arg, ty) in args {
            let (held, value) = match self.view(ty) {
                View::Borrow(to) => (to, self.load(state, arg)?),
                _ => (ty, arg.clone()),
            };
            self.refuse_escaping_code(held)?;
            self.term(&value)?;
            self.require_invariants(state, held, &value)?;
            // It can store a pointer to any other `&mut` argument.
            if self.can_store_pointer(held) {
                allowed = allowed.min(usize::from(held != ty));
            }
            if held != ty {
                borrowed.push((arg, held, self.term(&value)?));
            }
        }
        if result.is_some_and(|it| self.is_opaque(it)) {
            allowed = 0;
        }
        if let Some(result) = result {
            let params: Vec<TyId> = args.iter().map(|it| it.1).collect();
            self.refuse_reference_from_pointer(&params, result)?;
        }
        if borrowed.len() > allowed {
            return self
                .unsupported("passing a `&mut` to a function that may store it in a pointer");
        }
        state
            .cells
            .forget(&mut self.terms, &Writes::all(self.root), by);
        for (borrow, ty, old) in borrowed {
            self.forget_borrowed(state, borrow, ty, old)?;
        }
        self.require_all_invariants(state)?;
        let Some(ty) = result.filter(|&it| !matches!(self.view(it), View::Empty)) else {
            return Ok(Val::Uninit);
        };
        let value = self.fresh(state, "result", ty)?;
        self.assume_invariants(state, ty, value)?;
        Ok(Val::Term(value))
    }

    /// A function with obligations that is reached through an unanalyzed call must be verified
    /// separately. A closure is verified with its enclosing function.
    pub fn queue_unverified_callees(&mut self, callee: FnId) -> Outcome<()> {
        if self.queued.contains(&callee) {
            return Ok(());
        }
        let (mut seen, mut todo) = (HashSet::from([callee]), vec![(callee, None)]);
        while let Some((it, above)) = todo.pop() {
            if self.to_verify.contains(&it) || self.graph.role(it) != Role::Inlined {
                continue;
            }
            let (function, named) = (&self.program.fns[it], self.graph.dependencies(it));
            let owner = if function.kind == FnKind::Closure {
                above
            } else {
                function.is_local.then_some(it)
            };
            let is_shared_ref = |ty: TyId| {
                matches!(
                    self.program.types[ty].kind,
                    Kind::Ref { mutable: false, .. }
                )
            };
            let may_change = || {
                function
                    .locals
                    .iter()
                    .any(|it| !is_shared_ref(it.0) && self.contains_checked_invariant(it.0))
            };
            if function.is_local
                && function.in_normal_build
                && (named
                    .iter()
                    .any(|&it| self.graph.has(it, Keyword::Requires))
                    || may_change())
            {
                let owner = self.read(owner, "passing a closure to code that isn't analyzed")?;
                self.also_verify.push(owner);
            }
            todo.extend(
                named
                    .iter()
                    .filter(|&&it| seen.insert(it))
                    .map(|&it| (it, owner)),
            );
        }
        self.queued.insert(callee);
        Ok(())
    }

    fn forget_borrowed(
        &mut self,
        state: &mut State,
        borrow: &Val,
        ty: TyId,
        old: Term,
    ) -> Outcome<Term> {
        let new = self.fresh(state, "after", ty)?;
        if matches!(self.program.types[ty].kind, Kind::Slice(_) | Kind::Str) && !self.is_handle(ty)
        {
            let (old, new) = (self.terms.length(old), self.terms.length(new));
            let same = self.terms.eq(old, new);
            self.assume(state, same);
        }
        self.assume_invariants(state, ty, new)?;
        self.store(state, borrow, Val::Term(new))?;
        Ok(new)
    }

    fn may_allocate(&self, callee: FnId) -> bool {
        let owns = |it: TyId| match &self.program.types[it].kind {
            Kind::Adt(adt) => adt.is_std && adt.path.starts_with("alloc::"),
            _ => false,
        };
        let (mut seen, mut todo) = (HashSet::from([callee]), vec![callee]);
        while let Some(id) = todo.pop() {
            let function = &self.program.fns[id];
            let is_hidden = !function.is_local && self.graph.role(id) == Role::Contracted;
            if is_hidden || function.locals.iter().any(|it| self.reaches(it.0, &owns)) {
                return true;
            }
            todo.extend(
                self.graph
                    .dependencies(id)
                    .iter()
                    .filter(|&&it| seen.insert(it)),
            );
        }
        false
    }

    pub fn call_by_contract(
        &mut self,
        state: &mut State,
        callee: FnId,
        args: Vec<Val>,
    ) -> Outcome<Val> {
        let function = &self.program.fns[callee];
        self.memory_facts += usize::from(self.may_allocate(callee));
        let has = |keyword| self.graph.has(callee, keyword);
        if self.is_strict
            && has(Keyword::Trusted)
            && !has(Keyword::Requires)
            && !has(Keyword::Ensures)
            && callee != self.root
        {
            return self.unsupported(format!(
                "calling `{}`, which is trusted and has no contract. If it never panics and terminates, add `ensures(true)`, or call it through a trusted function that has a contract",
                function.path
            ));
        }
        if self.may_panic() && !has(Keyword::Requires) && !has(Keyword::Ensures) {
            self.require_all_invariants(state)?;
        }
        let is_proof = self.is_proof();
        if is_proof && function.in_normal_build {
            return self.unsupported(format!(
                "calling `{}` in a proof, because it is not in a `#[cfg(proof)]` module",
                function.path
            ));
        }
        let (mut before, mut borrowed) = (vec![], vec![]);
        let then = std::mem::replace(&mut state.then, state.cells.clone());
        for (arg, ty) in args.iter().zip(self.params(callee)) {
            let (held, value) = if let View::Borrow(to) = self.view(ty) {
                (to, self.load(state, arg)?)
            } else {
                (ty, arg.clone())
            };
            self.term(&value)?;
            self.refuse_escaping_code(held)?;
            if is_proof {
                let valid = self.valid(held, self.term(&value)?, true, &mut vec![]);
                self.require(
                    state,
                    valid,
                    "an argument may be outside the range of its type",
                    None,
                );
            }
            self.require_invariants(state, held, &value)?;
            if held != ty {
                borrowed.push((arg, held, self.term(&value)?));
            }
            before.push(value);
        }
        for (claim, clause) in self.clauses(state, callee, Keyword::Requires, &before)? {
            self.require(
                state,
                claim,
                &format!("`requires` of `{}` may not hold", function.item),
                Some(clause),
            );
        }
        if self.graph.is_trusted(callee) {
            if callee != self.root {
                self.refuse_reference_from_pointer(&self.params(callee), function.locals[0].0)?;
            }
            self.assumptions
                .push(format!("the attributes of {}, and that it writes only to cells and through the `&mut` passed to it", function.path));
        } else if self.is_strict && self.graph.cycle(callee) == self.graph.cycle(self.root) {
            let claim = self.decreases_at(state, callee, args.clone())?;
            self.require(
                state,
                claim,
                "this recursion may not terminate, because the `decreases` value may be negative or may not decrease",
                None,
            );
        }
        let mut changed = function.locals[..=function.params].iter().map(|it| it.0);
        if !borrowed.is_empty()
            && self.graph.is_trusted(callee)
            && changed.any(|it| self.is_opaque(it) || self.contains_cell(it))
        {
            return self.unsupported(
                "passing a `&mut` to a function that may store it in a cell or a pointer",
            );
        }
        let mut all = before;
        let writes = self.graph.write_sets.writes(callee);
        let cells = state.cells.clone();
        let mut owned = self
            .params(callee)
            .into_iter()
            .filter(|&it| !matches!(self.program.types[it].kind, Kind::Ref { .. }));
        let passes_buffer = self.contract_types.is_some() && owned.any(|it| self.holds_pointer(it));
        if self.passes_address || passes_buffer {
            (state.cells).forget(&mut self.terms, &Writes::all(callee), By::Call(callee));
        }
        state
            .cells
            .forget(&mut self.terms, writes, By::Call(callee));
        if self.contract_types.is_some() && state.cells != cells {
            (state.cells).forget(&mut self.terms, &Writes::all(callee), By::Call(callee));
            self.forget_memory(state)?;
        }
        for (borrow, ty, old) in borrowed {
            let new = self.forget_borrowed(state, borrow, ty, old)?;
            all.push(Val::Term(new));
        }
        let ty = function.locals[0].0;
        let result = if self.program.types[ty].size == Some(0) {
            self.zero_sized(ty)?
        } else {
            Val::Term(self.fresh(state, &function.item, ty)?)
        };
        self.assume_invariants(state, ty, self.term(&result)?)?;
        all.push(result.clone());
        let ensured = self.clauses(state, callee, Keyword::Ensures, &all)?;
        let (is_trusted, first) = (self.graph.is_trusted(callee), self.candidates);
        if is_trusted {
            self.goal(state, FALSE, GoalKind::Candidate(first), "", None);
        }
        for (claim, _) in ensured {
            self.assume(state, claim);
        }
        if is_trusted {
            self.goal(state, FALSE, GoalKind::Candidate(first + 1), "", None);
            self.candidates += 2;
            self.terminations.push(Termination {
                candidates: vec![first],
                never_returns: Some(first + 1),
                at: self.at,
            });
        }
        state.then = then;
        Ok(result)
    }

    fn measures(&mut self, value: Val, ty: TyId) -> Outcome<Vec<Term>> {
        let value = self.term(&value)?;
        if let Kind::Tuple(parts) = &self.program.types[ty].kind {
            let parts = parts.iter().enumerate().map(|(at, &ty)| {
                let part = self.terms.part(value, 0, at as u32);
                self.measures(Val::Term(part), ty)
            });
            return Ok(parts.collect::<Outcome<Vec<_>>>()?.concat());
        }
        match self.terms.sort(value) {
            Sort::Int => Ok(vec![value]),
            Sort::List(_) | Sort::Data(_) => Ok(vec![self.terms.height(value)]),
            _ => self.unsupported("a `decreases` value of this type"),
        }
    }

    fn evaluate_measure(
        &mut self,
        state: &State,
        clause: &Clause,
        closure: Val,
        ty: TyId,
        head: &mut LoopClauses,
    ) -> Outcome<()> {
        let (value, side_conditions) = self.without_effects(state, |run, state| {
            run.call_value(state, closure, ty, vec![])
        })?;
        head.side_conditions
            .extend(side_conditions.iter().map(|it| (it.claim, clause.at)));
        let value = self.read(value, "a `decreases` value that always panics")?;
        head.measure = self.measures(value, self.program.fns[clause.closure].locals[0].0)?;
        Ok(())
    }

    fn measure_of(&mut self, state: &State, id: FnId, args: Vec<Val>) -> Outcome<Vec<Term>> {
        let (mut state, mut head, at) = (state.clone(), LoopClauses::default(), self.at);
        let frame = self.frame(&mut state, id, args)?;
        let count = frame.blocks[0].statements.iter().position(
            |it| matches!(it, Statement::Clause(clause, _) if clause.keyword == Keyword::Decreases),
        );
        let count = self.read(
            count,
            &format!("recursion without `decreases` in `{}`", frame.function.path),
        )?;
        if std::mem::replace(&mut self.is_measuring, true) {
            return self.unsupported("a `decreases` value that calls the function it is on");
        }
        self.statements_in(&mut state, frame, 0, 0..count + 1, Some(&mut head))?;
        self.is_measuring = false;
        self.at = at;
        for (claim, clause) in head.side_conditions {
            self.require(
                &mut state,
                claim,
                "computing the `decreases` value may panic",
                Some(clause),
            );
        }
        Ok(head.measure)
    }

    /// Lexicographic order: the first component that differs is smaller, and was not negative.
    pub fn decreases(&mut self, new: &[Term], old: &[Term]) -> Term {
        let zero = self.terms.int(0);
        new.iter().zip(old).rev().fold(FALSE, |rest, (&new, &old)| {
            let (less, bounded, same) = (
                self.terms.lt(new, old),
                self.terms.le(zero, old),
                self.terms.eq(new, old),
            );
            let (here, later) = (self.terms.and(less, bounded), self.terms.and(same, rest));
            self.terms.or(here, later)
        })
    }

    fn decreases_at(&mut self, state: &State, callee: FnId, args: Vec<Val>) -> Outcome<Term> {
        let (new, old) = (self.measure_of(state, callee, args)?, self.measure.clone());
        Ok(self.decreases(&new, &old))
    }

    pub fn clause_statement(
        &mut self,
        state: &mut State,
        clause: &Clause,
        closure: Val,
        ty: TyId,
        is_first: bool,
        head: Option<&mut LoopClauses>,
    ) -> Outcome<()> {
        match (clause.keyword, head) {
            (Keyword::Invariant, Some(head)) => {
                let claim = self.holds(state, |run, state| {
                    run.call_value(state, closure, ty, vec![])
                })?;
                head.invariants.push((claim, clause.at));
            }
            (Keyword::Decreases, Some(head)) => {
                self.evaluate_measure(state, clause, closure, ty, head)?
            }
            (Keyword::Decreases, None) if is_first => {}
            (Keyword::By, None) if self.pure.is_none() => {
                let is_strict = std::mem::replace(&mut self.is_strict, true);
                let after = self.call_value(state.clone(), closure, ty, vec![])?;
                self.is_strict = is_strict;
                match after {
                    Some((after, _))
                        if after.slots != state.slots || after.cells != state.cells =>
                    {
                        return self.unsupported("a write inside `by(..)`");
                    }
                    Some((after, _)) => {
                        let shown = self.terms.all(&after.path[state.path.len()..]);
                        self.assume(state, shown);
                    }
                    None => self.assume(state, FALSE),
                }
            }
            (keyword, _) => {
                return self.unsupported(format!("the `{keyword:?}` attribute in this position"));
            }
        }
        Ok(())
    }

    fn call_spec(&mut self, state: &mut State, id: FnId, args: Vec<Val>) -> Outcome<Val> {
        if let Some(found) = self.foreign_state(state, id, &args)? {
            return Ok(found);
        }
        let terms = args
            .iter()
            .map(|it| self.term(it))
            .collect::<Outcome<Vec<Term>>>()?;
        let cycle = self.graph.cycle(id);
        let (full, folded) = self.symbols(id)?;
        for (claim, clause) in self.clauses(state, id, Keyword::Requires, &args)? {
            let message = format!("`requires` of `{}` may not hold", self.program.fns[id].item);
            self.require(state, claim, &message, Some(clause));
        }
        if cycle == self.graph.cycle(self.root) && self.defining.is_none() {
            let claim = self.decreases_at(state, id, args)?;
            match self.pure {
                Some(from) => self.side_condition(state, from, claim, true),
                None => {
                    return self.unsupported(
                        "mutual recursion between a specification function and other code",
                    );
                }
            }
        }
        Ok(Val::Term(self.terms.apply(
            if self.defining == Some(cycle) {
                folded
            } else {
                full
            },
            terms,
        )))
    }

    /// The symbol that the solver unfolds, and the one that is used for recursive calls in its
    /// definition.
    fn symbols(&mut self, id: FnId) -> Outcome<(u32, u32)> {
        let key = format!("fn {id}");
        if let Some(&full) = self.names.get(&key) {
            return Ok((full, full + 1));
        }
        // A caller may recover from the error and use the function again.
        let defined = self.define(id, key.clone());
        defined.inspect_err(|_| _ = self.names.remove(&key))
    }

    fn define(&mut self, id: FnId, key: String) -> Outcome<(u32, u32)> {
        let function = &self.program.fns[id];
        self.refuse_uninhabited(id)?;
        let mut signature = function.locals[..=function.params].iter();
        if signature.any(|it| self.is_opaque(it.0)) {
            return self.unsupported(format!(
                "a cell or a pointer in the signature of `{}`",
                function.path
            ));
        }
        let types = self.params(id);
        let sorts = types
            .iter()
            .map(|&it| self.sort(it))
            .collect::<Outcome<Vec<Sort>>>()?;
        let result = self.sort(function.locals[0].0)?;
        let full = self.terms.symbol(&function.item, sorts.clone(), result);
        let folded = self.terms.symbol(&function.item, sorts.clone(), result);
        self.names.insert(key, full);
        let cycle = self.graph.cycle(id);
        if self.graph.is_trusted(id) {
            // With any other parameter type, such as a pointer or a file descriptor, the result
            // could depend on data that changes.
            let is_plain = |&it: &TyId| match self.view(it) {
                View::List {
                    item,
                    length: Length::Any,
                } => item.is_some_and(|it| self.range_of(it).is_some()),
                view => matches!(view, View::Number(None)),
            };
            if types.is_empty() || !types.iter().all(is_plain) {
                return self.unsupported(format!(
                    "the parameters of the trusted function `{}` (it needs at least one, each an `Int` or a `Seq` of primitive integers)",
                    function.path
                ));
            }
            let params: Vec<Term> = sorts.iter().map(|&it| self.terms.bound(it)).collect();
            let applied = self.terms.apply(full, params.clone());
            let applied = self.terms.trigger(applied);
            let claim = self.valid(function.locals[0].0, applied, false, &mut vec![]);
            self.terms.symbols[full as usize].axioms = vec![self.terms.forall(&params, claim)];
            self.terms.symbols[full as usize].is_free = true;
            self.assumptions.push(format!(
                "the result of {} depends on its arguments only",
                function.path
            ));
        }
        if function
            .clauses
            .iter()
            .any(|it| it.keyword != Keyword::Requires)
        {
            return self.unsupported(format!(
                "`ensures` on the specification function `{}`",
                function.path
            ));
        }
        // Termination is proved without the definition.
        if self.graph.is_trusted(id) || cycle == self.graph.cycle(self.root) {
            return Ok((full, folded));
        }
        if self.graph.write_sets.reads(id) {
            return self.unsupported(format!(
                "`{}`, because it reads a cell or a foreign object and has attributes",
                function.path
            ));
        }
        // A loop in a proof evaluates invariants that the graph doesn't list.
        if self.graph.is_recursive(id) && !self.to_verify.contains(&id) {
            self.also_verify.push(id);
        }
        let params: Vec<Term> = sorts.into_iter().map(|it| self.terms.bound(it)).collect();
        let args: Vec<Val> = params.iter().map(|&it| Val::Term(it)).collect();
        let outer = (
            self.defining.replace(cycle),
            std::mem::take(&mut self.stack),
        );
        let facts = self.facts.len();
        let mut premise: Vec<Term> = self
            .clauses(&State::default(), id, Keyword::Requires, &args)?
            .iter()
            .map(|it| it.0)
            .collect();
        let (body, side_conditions) = self.without_effects(&State::default(), |run, state| {
            run.inline_call(state, id, args)
        })?;
        (self.defining, self.stack) = outer;
        self.facts.truncate(facts);
        premise.extend(side_conditions.iter().map(|it| it.claim));
        let applied = self.terms.apply(full, params.clone());
        let applied = self.terms.trigger(applied);
        let mut axioms = vec![];
        if self.graph.is_recursive(id) {
            for (&ty, &param) in types.iter().zip(&params) {
                premise.push(self.valid(ty, param, true, &mut vec![]));
            }
            let other = self.terms.apply(folded, params.clone());
            let same = self.terms.eq(applied, other);
            axioms.push(self.terms.forall(&params, same));
        }
        if let Some(body) = body {
            let (premise, body) = (self.terms.all(&premise), self.term(&body)?);
            let is_recursive = self.graph.is_recursive(id);
            for symbol in [full, folded]
                .into_iter()
                .take(1 + usize::from(is_recursive))
            {
                let params = params.clone();
                let definition = Definition::Body {
                    params,
                    premise,
                    body,
                };
                self.terms.definitions.insert(symbol, definition);
            }
            let same = self.terms.eq_in_branches(applied, body);
            let claim = self.terms.implies(premise, same);
            axioms.push(self.terms.forall(&params, claim));
        }
        self.terms.symbols[full as usize].axioms = axioms;
        Ok((full, folded))
    }
}
