//! A second attempt for a function that isn't proved: loops without attributes whose number of
//! iterations does not depend on the input are unrolled.
use crate::construct::Construct;
use crate::ir::{BlockId, Kind, Statement, Terminator, TyId};
use crate::run::{Exits, Frame, Outcome, Run};
use crate::term::{Op, TRUE, Term};
use crate::value::{State, Val};

const MAX_ITERATIONS: usize = 64;
/// The limit for all loops of a function, including failed attempts.
const MAX_TOTAL: usize = 512;

impl<'a> Run<'a> {
    /// The exits of the loop. `None` if the first condition of an iteration is not constant.
    pub fn unroll(
        &mut self,
        entry: &State,
        frame: Frame<'a>,
        head: BlockId,
    ) -> Option<Vec<(BlockId, State)>> {
        let test = frame.first_condition(head)?;
        if self.unrolled.is_none() {
            self.may_unroll_loop = true;
            return None;
        }
        let before = self.may_unroll_loop;
        let out = self.recover(|run| {
            let (mut next, mut out, candidates) = (Some(entry.clone()), vec![], run.candidates);
            for _ in 0..=MAX_ITERATIONS {
                let Some(state) = next else {
                    return Ok(out);
                };
                let exits = run.run_once(state, frame, head, test)?;
                if run.candidates > candidates {
                    return run.unsupported(Construct::InnerLoopNotUnrolled);
                }
                out.extend(exits.out);
                next = State::merged(&mut run.terms, exits.back);
            }
            run.unsupported(Construct::LongLoop)
        });
        self.may_unroll_loop = before || out.is_some();
        out
    }

    fn run_once(
        &mut self,
        mut state: State,
        frame: Frame<'a>,
        head: BlockId,
        test: BlockId,
    ) -> Outcome<Exits> {
        let mut block = head;
        self.statements(&mut state, frame, block, None)?;
        while block != test {
            let mut next = self.terminator(state, frame, block, &mut Exits::default())?;
            let Some(next) = next.pop() else {
                return Ok(Exits::default());
            };
            (block, state) = next;
            self.statements(&mut state, frame, block, None)?;
        }
        let Terminator::Switch { on, .. } = &frame.blocks[test].terminator else {
            unreachable!()
        };
        let on = self.operand(&mut state.clone(), frame, on)?;
        let is_constant = matches!(self.terms.op(self.term(&on)?), Op::Int(_) | Op::Bool(_));
        if !is_constant || self.unrolled == Some(MAX_TOTAL) {
            return self.unsupported(Construct::LoopNotUnrolled);
        }
        self.unrolled = self.unrolled.map(|it| it + 1);
        let exits = self.region(state, frame, test, Some(head))?;
        if !exits.returned.is_empty() {
            return self.unsupported(Construct::ReturnInLoop);
        }
        Ok(exits)
    }

    /// Records the length of an array that is converted to a slice.
    pub fn record_length(&mut self, state: &mut State, value: &Val, ty: TyId) {
        if let Kind::Ref { to, .. } = self.program.types[ty].kind
            && let Kind::Array(_, count) = self.program.types[to].kind
            && self.unrolled.is_some()
            && !self.is_proof()
            && let Ok(list) = self.held(state, value)
        {
            let (length, count) = (self.terms.length(list), self.terms.int(count.into()));
            let same = self.terms.eq(length, count);
            if same != TRUE && !state.holds(same) {
                state.known.push(same);
            }
        }
    }

    /// The length of the list, as a constant if one is known.
    pub fn known_length(&mut self, state: &State, list: Term) -> Term {
        let length = self.terms.length(list);
        let terms = &self.terms;
        let constant = state
            .known
            .iter()
            .find_map(|&it| match terms.node(it).args[..] {
                [a, b] if terms.op(it) == Op::Eq && a == length => terms.constant(b).map(|_| b),
                [a, b] if terms.op(it) == Op::Eq && b == length => terms.constant(a).map(|_| a),
                _ => None,
            });
        constant.unwrap_or(length)
    }
}

impl Frame<'_> {
    /// The block of the first condition, if it can exit the loop and no attribute or inner loop
    /// precedes it.
    fn first_condition(&self, head: BlockId) -> Option<BlockId> {
        let (inside, mut block) = (&self.shape.loops[&head], head);
        loop {
            let is_clause = |it| matches!(it, &Statement::Clause(..));
            if self.blocks[block].statements.iter().any(is_clause) {
                return None;
            }
            let next = self.blocks[block].terminator.successors();
            if let Terminator::Switch { .. } = self.blocks[block].terminator {
                return next.iter().any(|&it| !inside[it]).then_some(block);
            }
            let is_inner = |it: &&BlockId| self.shape.loops.contains_key(it);
            block = *next.first().filter(|it| !is_inner(it))?;
        }
    }
}
