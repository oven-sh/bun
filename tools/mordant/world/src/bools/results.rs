//! What callers do with a `bool` that comes with something else: in a tuple, through a
//! reference, in an `Option`.

use super::scan::{Assigned, Found, Scan};
use super::{Slot, Source, Use};
use crate::ir::*;

impl Scan<'_> {
    pub(super) fn is_optional(&self, ty: Ty) -> bool {
        let ty = self.world.peel_refs(ty);
        self.world.adt_path(ty) == "core::option::Option"
            && self.world.first_arg(ty).is_some_and(|it| self.is_bool(it))
    }

    /// The first block from here that does something.
    fn past_jumps(&self, mut block: Block) -> Block {
        loop {
            match self.body.block(block) {
                BlockData {
                    stmts,
                    term: Term::Goto(to, _),
                    ..
                } if stmts.is_empty() && !self.graph().closes_loop(block, *to) => block = *to,
                _ => return block,
            }
        }
    }

    /// `Some(true) => a, _ => b` tests for `Some(true)`, though it starts with a test for `None`.
    pub(super) fn switch_on_option(&self, block: Block, found: &mut Found) {
        let data = self.body.block(block);
        let Term::Switch {
            on,
            arms,
            otherwise,
        } = &data.term
        else {
            return;
        };
        let Some((place, _)) = self.switched_enum(on) else {
            return;
        };
        if !self.is_optional(self.world.place_ty(self.body, place)) {
            return;
        }
        let arm = |value| {
            arms.iter()
                .find(|it| it.0 == value)
                .map_or(*otherwise, |it| it.1)
        };
        let (none, some) = (self.past_jumps(arm(0)), self.past_jumps(arm(1)));
        let is_payload = |it: &Operand| it.place().is_some_and(|it| it.starts_with(place));
        let tested = match self.branch_at(some).filter(|it| is_payload(it.0)) {
            Some((_, [_, no])) if self.past_jumps(no) == none => vec![Some(true)],
            Some((_, [yes, _])) if self.past_jumps(yes) == none => vec![Some(false)],
            Some(_) => vec![None, Some(true)],
            None => vec![None],
        };
        for value in tested {
            found.used(&self.place(place, 0), &Use::Is(value), data.span);
        }
    }

    /// Whether the variable behind a `&mut bool` argument is there for this call alone.
    pub(super) fn lent(&self, call: Block, sources: &[Source], to: Slot, found: &mut Found) {
        let is_fresh = match sources.first().and_then(|it| it.slot()) {
            Some(Slot::Variable(_, local)) => match self.assigned[local as usize][..] {
                [(declared, ..)] => {
                    let lends = |it: &Stmt| {
                        matches!(&it.kind, StmtKind::Assign(_, Rvalue::Ref(Mutability::Mut, place))
                            if place.as_local() == Some(local))
                    };
                    let leads = |from, to: Block| {
                        self.graph().reachable_after(&[from], |it| it == declared)[to as usize]
                    };
                    let on_the_way = (self.body.each_block())
                        .filter(|it| it.1.stmts.iter().any(lends))
                        .filter(|it| it.0 == call || leads(it.0, call) || leads(call, it.0));
                    matches!(self.local(local, 0)[..], [Source::Literal(_)])
                        && on_the_way.count() == 1
                        && (call == declared || !leads(call, call))
                }
                _ => false,
            },
            Some(own @ Slot::Out(..)) if own != to => return,
            _ => false,
        };
        let how = if is_fresh { Use::Fresh } else { Use::Escapes };
        found.uses.push((to, how, self.body.block(call).span));
    }

    pub(super) fn callers_of_tuples(&self, found: &mut Found) {
        for (local, all) in (0..).zip(&self.assigned) {
            let &[(_, at, Assigned::Call(callee, _))] = &all[..] else {
                continue;
            };
            let Some(func) = self.member(callee).filter(|_| local != RETURN) else {
                continue;
            };
            let tuple = self.payload(func.output);
            let TyKind::Tuple(items) = self.world.ty(tuple) else {
                continue;
            };
            if items.iter().all(|&it| self.is_bool(it)) {
                continue;
            }
            for (index, _) in (0..).zip(items).filter(|it| self.is_bool(*it.1)) {
                let slot = Slot::ReturnItem(self.signature(func.def), index);
                let how = self.reads(local, tuple, index).unwrap_or(Use::Escapes);
                found.uses.push((slot, how, at));
            }
        }
    }

    /// How the body reads the tuple that `result` holds. Nothing, if it hands the tuple on.
    fn reads(&self, result: Local, tuple: Ty, flag: u32) -> Option<Use> {
        #[derive(Clone, Copy, PartialEq)]
        enum Part {
            Whole,
            Flag,
            Rest,
        }
        let mut parts = vec![None; self.body.locals.len()];
        parts[result as usize] = Some(Part::Whole);
        let (mut arms, mut reads, mut is_returned) = (Vec::new(), Vec::new(), false);
        for &block in &self.graph().order {
            let part = |parts: &[Option<Part>], place: &Place| match parts[place.local as usize]? {
                Part::Whole => Some(match self.tuple_item(place) {
                    Some((base, index)) if self.world.place_ty(self.body, &base) == tuple => {
                        if index == flag {
                            Part::Flag
                        } else {
                            Part::Rest
                        }
                    }
                    Some(_) => Part::Rest,
                    None => Part::Whole,
                }),
                part => Some(part),
            };
            let data = self.body.block(block);
            for stmt in &data.stmts {
                let StmtKind::Assign(to, value) = &stmt.kind else {
                    continue;
                };
                let places = value.operands().into_iter().filter_map(Operand::place);
                let is_copy = matches!(value, Rvalue::Use(_) | Rvalue::Ref(..) | Rvalue::Unary(..));
                let holds = self.payload(self.world.place_ty(self.body, to)) == tuple;
                for place in places.chain(value.place()) {
                    match (part(&parts, place), to.as_local()) {
                        (None, _) => {}
                        (Some(Part::Whole), Some(RETURN)) if holds => is_returned = true,
                        (it @ Some(Part::Whole), Some(local)) if holds => {
                            parts[local as usize] = it
                        }
                        (it, Some(local)) if is_copy && local != RETURN => {
                            parts[local as usize] = it
                        }
                        (Some(Part::Rest), _) => reads.push(block),
                        (Some(Part::Whole), _) if !matches!(value, Rvalue::Discriminant(_)) => {
                            return None;
                        }
                        _ => {}
                    }
                }
            }
            for place in data.term.operands().into_iter().filter_map(Operand::place) {
                match (part(&parts, place), &data.term) {
                    (Some(Part::Flag), Term::Switch { .. }) => arms.extend(data.term.successors()),
                    (Some(Part::Rest), _) => reads.push(block),
                    (Some(Part::Whole), Term::Call { callee, dest, .. }) => {
                        let holds = self.payload(self.world.place_ty(self.body, dest)) == tuple;
                        match dest.as_local().filter(|_| self.member(callee).is_none()) {
                            Some(local) if holds && local != RETURN => {
                                parts[local as usize] = Some(Part::Whole);
                            }
                            _ if self.name(callee) == "from_residual" => {}
                            _ => return None,
                        }
                    }
                    _ => {}
                }
            }
        }
        arms.retain(|&it| self.graph().predecessors[it as usize].len() == 1);
        let is_under = |&block: &Block| arms.iter().any(|&it| self.graph().dominates(it, block));
        Some(match !arms.is_empty() || is_returned {
            true if !reads.iter().all(is_under) => Use::Accompanies,
            true if arms.is_empty() => Use::Returned,
            true => Use::Governs,
            false => Use::Accompanies,
        })
    }
}
