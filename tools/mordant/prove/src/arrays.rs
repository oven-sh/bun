//! The builtins that the models of arrays are written with.
use crate::construct::Construct;
use crate::ir::{Function, Kind, TyId};
use crate::refusal::Failure;
use crate::run::{Outcome, Run};
use crate::value::{Selector, State, Val};

/// The closure that builds an array is executed once for each item.
const MAX_ITEMS: u64 = 64;

impl Run<'_> {
    pub fn of_array(
        &mut self,
        state: &mut State,
        function: &Function,
        args: &[Val],
    ) -> Outcome<Option<Val>> {
        let result = function.locals[0].0;
        Ok(Some(match function.path.as_str() {
            "mordant_model::arrays::take" => self.load(state, &args[0])?,
            "mordant_model::arrays::array_at" => {
                let (all, from) = (self.held(state, &args[0])?, self.term(&args[1])?);
                let count = self.array_length(function.args[1])?;
                let to = self.terms.add_int(from, count.into());
                let length = self.terms.length(all);
                let inside = self.inside(from, Some(to), length);
                self.require(state, inside, Failure::IndexOutOfBounds, None);
                self.piece(&args[0], Selector::Slice(from, to))?
            }
            "mordant_model::arrays::build" if self.array_length(result)? <= MAX_ITEMS => {
                // The items are in slots, where a later call can forget them.
                let (closure, first) = (function.locals[1].0, state.slots.len());
                for at in 0..self.array_length(result)? {
                    let at = vec![Val::Term(self.terms.int(at.into()))];
                    let called = self.call_value(state.clone(), args[0].clone(), closure, at)?;
                    let (after, item) = self.read(called, Construct::PanickingClosure)?;
                    *state = after;
                    state.slots.push((function.args[0], item));
                }
                let items = state.slots.drain(first..).map(|it| it.1).collect();
                self.built(result, 0, items)?
            }
            "mordant_model::arrays::build" => {
                return self.unsupported(Construct::LongArrayFromClosure);
            }
            "mordant_model::arrays::require_no_drop_code" => {
                if !self.drops_only_memory(function.args[0]) {
                    return self.unsupported(Construct::MoveOutOfArray);
                }
                self.zero_sized(result)?
            }
            _ => return Ok(None),
        }))
    }

    fn array_length(&self, ty: TyId) -> Outcome<u64> {
        match self.program.types[ty].kind {
            Kind::Array(_, count) => Ok(count),
            _ => self.unsupported(Construct::UseOfArrayModel),
        }
    }
}
