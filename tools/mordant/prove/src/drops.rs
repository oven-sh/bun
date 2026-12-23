//! Drops that run code.
use crate::cells::By;
use crate::construct::Construct;
use crate::ir::{BlockId, FnId, FnKind, Kind, Local, Rvalue, Statement, Terminator, TyId};
use crate::run::{Frame, Outcome, Run};
use crate::sorts::View;
use crate::value::{State, Val};

impl Run<'_> {
    /// Executes the drop glue of the type. In a function without attributes it is treated as
    /// unknown code, unless the type contains a `&mut`.
    pub fn dropped(
        &mut self,
        mut state: State,
        borrow: Val,
        ty: TyId,
        glue: FnId,
    ) -> Outcome<Option<State>> {
        if self.may_panic() && self.stack.len() == 1 && !self.contains_borrow(ty) {
            match self.load(&state, &borrow)? {
                Val::Uninit if !self.has_invariants(ty) => {
                    self.unknown(&mut state, vec![], None, By::Call(glue))?
                }
                value => self.unknown(&mut state, vec![(value, ty)], None, By::Call(glue))?,
            };
            return Ok(Some(state));
        }
        let function = &self.program.fns[glue];
        let is_list = matches!(self.view(ty), View::List { .. });
        if is_list || function.kind != FnKind::DropGlue || function.blocks.is_none() {
            return self.unsupported(Construct::DropOf(self.program.types[ty].name.clone()));
        }
        if self.program.types[ty].size == Some(0) && self.load(&state, &borrow)? == Val::Uninit {
            let value = self.zero_sized(ty)?;
            self.store(&mut state, &borrow, value)?;
        }
        Ok(self.inline_call(state, glue, vec![borrow])?.map(|it| it.0))
    }

    /// Whether it is a `ManuallyDrop` of a type with an invariant. Its memory stays allocated, so a
    /// pointer can still read it.
    pub fn is_never_dropped(&self, ty: TyId) -> bool {
        matches!(&self.program.types[ty].kind, Kind::Adt(adt) if adt.is_std && adt.path == "core::mem::manually_drop::ManuallyDrop")
            && self.contains_checked_invariant(ty)
    }

    /// Whether a `requires` or `ensures` closure has only drops left before it returns.
    pub fn only_drops_remain(&self, frame: Frame, mut block: BlockId) -> bool {
        let mut clauses = self.program.fns.iter().flat_map(|it| &it.clauses);
        if frame.function.in_normal_build
            || !clauses.any(|it| Some(&it.closure) == self.stack.last())
        {
            return false;
        }
        while frame.blocks[block].statements.is_empty() && !frame.shape.loops.contains_key(&block) {
            match frame.blocks[block].terminator {
                Terminator::Drop { to, .. } => block = to,
                Terminator::Return => return true,
                _ => break,
            }
        }
        false
    }
}

impl Frame<'_> {
    /// Whether the local is a compiler temporary that points to a box's contents. Any other copy of
    /// that pointer could outlive the box.
    pub fn is_box_pointer(&self, local: Local) -> bool {
        let mut all = self.blocks.iter().flat_map(|it| &it.statements);
        all.any(
            |it| matches!(it, Statement::Assign(to, Rvalue::BoxDeref(_), _) if to.local == local),
        ) && self.function.locals[local].1.is_none()
    }
}
