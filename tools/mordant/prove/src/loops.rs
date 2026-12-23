//! Loops: what an iteration modifies becomes unknown, and written and inferred invariants have to
//! hold before each iteration.
use crate::big::Big;
use crate::cells::LoopWrites;
use crate::ir::{BlockId, Keyword, Statement, Terminator, TyId};
use crate::obligations::{Fact, GoalKind, Termination};
use crate::run::{Exits, Frame, LoopClauses, Outcome, Run};
use crate::sorts::{Length, View};
use crate::term::{FALSE, Op, Sort, TRUE, Term};
use crate::value::{Borrow, Selector, State, Val};
use std::rc::Rc;

#[derive(Clone, PartialEq)]
struct Changed {
    place: Val,
    ty: TyId,
}

#[derive(Clone, Copy, PartialEq)]
enum Candidate {
    /// Equal to `start` at `from_iteration`, and changes by `step` in each later iteration.
    Linear {
        from_iteration: i128,
        start: Term,
        step: i128,
    },
    AtMost(Term),
    AtLeast(Term),
}

impl<'a> Run<'a> {
    /// Evaluates the clauses at the header. Returns the block where it stopped, with the number of
    /// statements that were executed.
    fn head(
        &mut self,
        mut state: State,
        frame: Frame<'a>,
        mut block: BlockId,
    ) -> Outcome<(State, (BlockId, usize), LoopClauses)> {
        let mut head = LoopClauses::default();
        loop {
            let all = &frame.blocks[block].statements;
            let is_by = |it: &Statement| matches!(it, Statement::Clause(it, _) if it.keyword == Keyword::By);
            let count = all.iter().position(is_by).unwrap_or(all.len());
            self.statements_in(&mut state, frame, block, 0..count, Some(&mut head))?;
            match frame.blocks[block].terminator {
                Terminator::Goto(to)
                    if count == all.len()
                        && !frame.shape.loops.contains_key(&to)
                        && frame.is_entered_once(to) =>
                {
                    block = to
                }
                _ => return Ok((state, (block, count), head)),
            }
        }
    }

    fn differences(
        &mut self,
        place: Borrow,
        ty: TyId,
        old: &Val,
        new: &Val,
        found: &mut Vec<Changed>,
    ) -> Outcome<()> {
        match (old, new, self.view(self.plain(ty))) {
            _ if old == new || matches!(old, Val::Uninit | Val::Untracked) => {}
            (Val::Term(_) | Val::Parts(_), _, View::Fields(parts))
                if !(self.is_handle(ty)
                    && [old, new].iter().any(|it| matches!(it, Val::Term(_))))
                    && (matches!(old, Val::Parts(_))
                        || !self.is_recursive_type(self.plain(ty))) =>
            {
                for (at, ty) in parts.into_iter().enumerate() {
                    let selector = Selector::Part(0, at as u32);
                    let (old, new) = (
                        old.inner(&mut self.terms, selector),
                        new.inner(&mut self.terms, selector).unwrap_or(Val::Uninit),
                    );
                    let place = Borrow {
                        slot: place.slot,
                        selectors: [&place.selectors[..], &[selector]].concat(),
                    };
                    self.differences(place, ty, &self.read(old, "this loop")?, &new, found)?;
                }
            }
            (Val::Term(_), ..) if found.len() >= 10_000 => {
                return self.unsupported("a loop that changes too many fields");
            }
            (Val::Term(_), ..) => {
                let changed = Changed {
                    place: Val::Borrow(Rc::new(place)),
                    ty,
                };
                if !found.contains(&changed) {
                    found.push(changed);
                }
            }
            _ => return self.unsupported("a `&mut` that is reassigned in a loop"),
        }
        Ok(())
    }

    /// The number that candidate invariants constrain: an integer, or the length of a list.
    fn tracked_number(&mut self, state: &State, changed: &Changed) -> Option<Term> {
        let Val::Term(value) = state.load(&mut self.terms, &changed.place)? else {
            return None;
        };
        if self.is_handle(changed.ty) {
            return None;
        }
        match self.terms.sort(value) {
            Sort::Int => Some(self.unwrapped(state, changed, value).unwrap_or(value)),
            Sort::List(_) => Some(self.terms.length(value)),
            _ => None,
        }
    }

    /// A bound of `a..=b` wraps at the limit of its type and sets `exhausted`. Returns the bound
    /// without the wrap.
    fn unwrapped(&mut self, state: &State, changed: &Changed, value: Term) -> Option<Term> {
        let Val::Borrow(place) = &changed.place else {
            return None;
        };
        let (&Selector::Part(0, bound @ (0 | 1)), outer) = place.selectors.split_last()? else {
            return None;
        };
        let range = Val::Borrow(Rc::new(Borrow {
            slot: place.slot,
            selectors: outer.to_vec(),
        }));
        let Val::Term(range) = state.load(&mut self.terms, &range)? else {
            return None;
        };
        let case = &self.terms.cases(range)[0];
        if case.name != "RangeInclusive" || case.parts.get(2)?.1 != Sort::Bool {
            return None;
        }
        let all = Big::power_of_two(self.width(changed.ty).ok()?.0);
        let all = self.terms.big(if bound == 0 { all } else { all.negated() });
        let (flag, beyond) = (self.terms.part(range, 0, 2), self.terms.add(value, all));
        Some(self.terms.ite(flag, beyond, value))
    }

    fn candidate_claim(&mut self, candidate: Candidate, size: Term, iterations: Term) -> Term {
        match candidate {
            Candidate::AtMost(most) => self.terms.le(size, most),
            Candidate::AtLeast(least) => self.terms.le(least, size),
            Candidate::Linear {
                from_iteration,
                start,
                step,
            } => {
                let (first, step, since) = (
                    self.terms.int(from_iteration),
                    self.terms.int(step),
                    self.terms.add_int(iterations, -from_iteration),
                );
                let more = self.terms.mul(step, since);
                let sum = self.terms.add(start, more);
                let (begun, same) = (self.terms.le(first, iterations), self.terms.eq(size, sum));
                self.terms.implies(begun, same)
            }
        }
    }

    /// The bounds that the branch conditions of an iteration compare this number with.
    fn limits(&self, tests: &[Term], size: Term, unknowns: usize) -> Vec<Candidate> {
        let is_about = |it: Term| {
            it == size
                || self.terms.op(it) == Op::Add
                    && self.terms.arg(it, 0) == size
                    && self.terms.constant(self.terms.arg(it, 1)).is_some()
        };
        let mut found = vec![];
        for &test in tests {
            let test = if self.terms.op(test) == Op::Not {
                self.terms.arg(test, 0)
            } else {
                test
            };
            if let (Op::Lt | Op::Le | Op::Eq, &[a, b]) =
                (self.terms.op(test), &self.terms.node(test).args[..])
            {
                let limit = if is_about(a) { b } else { a };
                if (is_about(a) || is_about(b)) && self.terms.is_older_than(limit, unknowns) {
                    found.extend([Candidate::AtMost(limit), Candidate::AtLeast(limit)]);
                }
            }
        }
        found
    }

    pub fn repeat(
        &mut self,
        mut entry: State,
        frame: Frame<'a>,
        block: BlockId,
    ) -> Outcome<Vec<(BlockId, State)>> {
        if self.pure.is_some() {
            return self.unsupported(
                "a loop in an attribute or specification function (use recursion or `forall`)",
            );
        }
        if let Some(out) = self.unroll(&entry, frame, block) {
            return Ok(out);
        }
        for (slot, &is_live) in entry.slots[frame.base..]
            .iter_mut()
            .zip(&frame.shape.live[block])
        {
            if !is_live {
                slot.1 = Val::Uninit;
            } else if slot.1 == Val::Uninit && self.program.types[slot.0].size != Some(0) {
                // An earlier iteration may have set it.
                slot.1 = Val::Untracked;
            }
        }
        let (at, mut unknowns) = (self.at, self.terms.unknowns.len());
        let mut kept = (
            self.facts.len(),
            self.goals.len(),
            self.terminations.len(),
            self.candidates,
        );
        let (mut changed, mut candidates): (Vec<Changed>, Vec<(usize, Candidate)>) =
            (vec![], vec![]);
        let mut loop_writes = LoopWrites::default();
        loop {
            self.at = at;
            let (Exits { out, back, .. }, start) =
                self.iteration(&entry, frame, block, &changed, &loop_writes, &candidates)?;
            let known = loop_writes.clone();
            let (count, candidate_count) = (changed.len(), candidates.len());
            let mut reshaped = vec![];
            for state in &back {
                loop_writes.add(&self.terms, &start.cells, &state.cells, unknowns);
                for (slot, (ty, old)) in start.slots.iter().enumerate() {
                    let (new, selectors) = (state.slots[slot].1.clone(), vec![]);
                    let place = Borrow { slot, selectors };
                    let found = self.differences(place, *ty, old, &new, &mut changed);
                    match found {
                        Err(_) if self.allows_unsupported() && !matches!(old, Val::Term(_)) => {
                            reshaped.push(slot)
                        }
                        found => found?,
                    }
                }
            }
            if !reshaped.is_empty() {
                self.facts.truncate(kept.0);
                self.goals.truncate(kept.1);
                self.terminations.truncate(kept.2);
                self.candidates = kept.3;
                for slot in reshaped {
                    self.forget_slot(&mut entry, slot)?;
                }
                (kept.0, kept.1) = (self.facts.len(), self.goals.len());
                (changed, candidates) = (vec![], vec![]);
                unknowns = self.terms.unknowns.len();
                continue;
            }
            let tests: Vec<Term> = back
                .iter()
                .chain(out.iter().map(|it| &it.1))
                .flat_map(|it| &it.path[entry.path.len()..])
                .copied()
                .collect();
            let after = State::merged(&mut self.terms, back);
            for (number, it) in changed.iter().enumerate() {
                let (Some(first), Some(now)) = (
                    self.tracked_number(&entry, it),
                    self.tracked_number(&start, it),
                ) else {
                    continue;
                };
                let held = self.load(&start, &it.place)?;
                let held = self.term(&held)?;
                let wraps = self.unwrapped(&start, it, held).is_some();
                let mut more = self.limits(&tests, if wraps { held } else { now }, unknowns);
                for candidate in more.iter_mut().filter(|_| wraps) {
                    match candidate {
                        Candidate::AtMost(it) => *it = self.terms.add_int(*it, 1),
                        Candidate::AtLeast(it) => *it = self.terms.add_int(*it, -1),
                        Candidate::Linear { .. } => {}
                    }
                }
                if number >= count {
                    more.extend([Candidate::AtMost(first), Candidate::AtLeast(first)]);
                    more.extend([-1, 1].map(|step| Candidate::Linear {
                        from_iteration: 0,
                        start: first,
                        step,
                    }));
                    let second = after
                        .as_ref()
                        .and_then(|after| self.tracked_number(after, it));
                    if let Some(second) =
                        second.filter(|&it| count == 0 && self.terms.is_older_than(it, unknowns))
                    {
                        more.extend([-1, 0, 1].map(|step| Candidate::Linear {
                            from_iteration: 1,
                            start: second,
                            step,
                        }));
                    }
                }
                for candidate in more {
                    if !candidates.contains(&(number, candidate)) {
                        candidates.push((number, candidate));
                    }
                }
            }
            if (changed.len(), candidates.len()) == (count, candidate_count) && loop_writes == known
            {
                return Ok(out);
            }
            self.facts.truncate(kept.0);
            self.goals.truncate(kept.1);
            self.terminations.truncate(kept.2);
            self.candidates = kept.3;
        }
    }

    /// One iteration from an arbitrary state of the loop. Returns the exits and that state.
    fn iteration(
        &mut self,
        entry: &State,
        frame: Frame<'a>,
        block: BlockId,
        changed: &[Changed],
        loop_writes: &LoopWrites,
        candidates: &[(usize, Candidate)],
    ) -> Outcome<(Exits, State)> {
        let (at, zero) = (self.at, self.terms.int(0));
        let facts_before = self.memory_facts;
        let first_candidate = self.candidates;
        let mut slots: Vec<usize> = changed
            .iter()
            .filter_map(|it| {
                if let Val::Borrow(borrow) = &it.place {
                    Some(borrow.slot)
                } else {
                    None
                }
            })
            .collect();
        slots.dedup();
        self.candidates += candidates.len() + slots.len();
        let claims = |run: &mut Self, state: &State, iterations: Term| -> Outcome<Vec<Term>> {
            let mut claims = vec![];
            for &(number, candidate) in candidates {
                let size = run.tracked_number(state, &changed[number]);
                let size = run.read(size, "a value that is moved inside a loop")?;
                claims.push(run.candidate_claim(candidate, size, iterations));
            }
            for &slot in &slots {
                claims.push(match state.slots[slot] {
                    (ty, Val::Term(value)) => run.invariants(state, ty, value)?,
                    (_, Val::Untracked) => FALSE,
                    _ => TRUE,
                });
            }
            Ok(claims)
        };
        let require = |run: &mut Self,
                       state: &State,
                       iterations: Term,
                       message: &str|
         -> Outcome<LoopClauses> {
            run.at = at;
            for (number, claim) in claims(run, state, iterations)?.into_iter().enumerate() {
                run.goal(
                    state,
                    claim,
                    GoalKind::Candidate(first_candidate + number),
                    "",
                    None,
                );
            }
            let (mut state, _, head) = run.head(state.clone(), frame, block)?;
            for &(claim, clause) in head.invariants.iter().chain(&head.side_conditions) {
                run.at = clause;
                run.require(&mut state, claim, message, Some(clause));
            }
            Ok(head)
        };
        require(
            self,
            entry,
            zero,
            "the invariant may not hold before the first iteration",
        )?;

        let (mut start, iterations) = (entry.clone(), self.terms.unknown("iterations", Sort::Int));
        let (begun, is_first) = (
            self.terms.le(zero, iterations),
            self.terms.eq(iterations, zero),
        );
        self.assume(&start, begun);
        loop_writes.forget_in(&mut self.terms, &mut start.cells);
        for it in changed {
            let old = self.load(entry, &it.place)?;
            let old = self.term(&old)?;
            // The place may not be initialized yet.
            let (mut if_valid, runs) = (entry.clone(), !self.is_proof());
            if_valid
                .path
                .push(self.valid(it.ty, old, runs, &mut vec![]));
            let new = self.fresh(&if_valid, "written", it.ty)?;
            let same = self.terms.eq(old, new);
            let same = self.terms.implies(is_first, same);
            self.assume(&start, same);
            self.store(&mut start, &it.place, Val::Term(new))?;
        }
        for (number, claim) in claims(self, &start, iterations)?.into_iter().enumerate() {
            self.facts.push(Fact {
                path: start.path.clone(),
                claim,
                candidate: Some(first_candidate + number),
            });
        }
        let (mut state, (last, count), head) = self.head(start.clone(), frame, block)?;
        for &(claim, _) in head.invariants.iter().chain(&head.side_conditions) {
            self.assume(&state, claim);
        }
        let rest = count..frame.blocks[last].statements.len();
        self.statements_in(&mut state, frame, last, rest, None)?;
        let exits = self.region(state, frame, last, Some(block))?;
        if !exits.returned.is_empty() {
            return self.unsupported("this `return` inside a loop");
        }

        let next = self.terms.add_int(iterations, 1);
        let needs_candidate = self.is_strict && head.measure.is_empty() && !exits.back.is_empty();
        let numbers: Vec<&Changed> = changed
            .iter()
            .filter(|it| {
                needs_candidate
                    && (self.range_of(it.ty).is_some()
                        || matches!(
                            self.view(self.plain(it.ty)),
                            View::List {
                                length: Length::InMemory,
                                ..
                            }
                        ))
            })
            .collect();
        let may_rely_on_memory =
            self.memory_facts > facts_before || *loop_writes != LoopWrites::default();
        let first_measure = self.candidates;
        self.candidates += 2 * numbers.len();
        for state in &exits.back {
            let again = require(
                self,
                state,
                next,
                "the invariant may not hold after an iteration",
            )?;
            self.at = at;
            if !head.measure.is_empty() {
                let claim = self.decreases(&again.measure, &head.measure);
                self.goal(
                    state,
                    claim,
                    GoalKind::Required,
                    "this loop may not terminate, because the `decreases` value may be negative or may not decrease",
                    None,
                );
            }
            // Machine integers are bounded on both sides, and lengths are bounded below.
            for (number, it) in numbers.iter().enumerate() {
                let (old, new) = (
                    self.tracked_number(&start, it),
                    self.tracked_number(state, it),
                );
                let (old, new) = self.read(old.zip(new), "a value that is moved inside a loop")?;
                let mut shrinks = self.terms.lt(new, old);
                let mut grows = match self.range_of(it.ty) {
                    Some(_) => self.terms.lt(old, new),
                    None => shrinks,
                };
                // The size of memory may be all that keeps the number in its range.
                if may_rely_on_memory && self.range_of(it.ty).is_some() {
                    let (mut below, mut above) = (vec![], vec![]);
                    for &(_, limit) in candidates.iter().filter(|of| changed[of.0] == **it) {
                        match limit {
                            Candidate::AtMost(most) => below.push(self.terms.le(new, most)),
                            Candidate::AtLeast(least) => above.push(self.terms.le(least, new)),
                            Candidate::Linear { .. } => {}
                        }
                    }
                    let (below, above) = (self.terms.any(&below), self.terms.any(&above));
                    grows = self.terms.and(grows, below);
                    shrinks = self.terms.and(shrinks, above);
                }
                self.goal(
                    state,
                    grows,
                    GoalKind::Candidate(first_measure + 2 * number),
                    "",
                    None,
                );
                self.goal(
                    state,
                    shrinks,
                    GoalKind::Candidate(first_measure + 2 * number + 1),
                    "",
                    None,
                );
            }
        }
        if needs_candidate {
            self.terminations.push(Termination {
                candidates: (first_measure..self.candidates).collect(),
                never_returns: None,
                at,
            });
        }
        Ok((exits, start))
    }
}

impl Frame<'_> {
    fn is_entered_once(&self, block: BlockId) -> bool {
        self.blocks
            .iter()
            .flat_map(|it| it.terminator.successors())
            .filter(|&it| it == block)
            .count()
            == 1
    }
}
