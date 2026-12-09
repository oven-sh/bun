//! Where the embedded and the ordinary read of a leaf meet, a number is boxed. So `a.at.x * b.at.x + a.at.y * b.at.y` is lowered twice:
//! once for embedded values alone, which has no effect and gives up at the first that is not, and once as any other expression.

use bun_sema::bind::SymbolId;
use bun_sema::hir::{BinOp, ExprId, ExprKind};

use super::Leaf;
use crate::ir::generated::BlockFrequency;
use crate::ir::{BlockId, PropertyKeyId, TypeTable, ValueId};
use crate::lower::{FunctionLowering, positions, scope};

const MOST_NODES: usize = 48;

#[derive(Copy, Clone)]
struct Found {
    /// The variable that holds the holder, the name and the description.
    value: (SymbolId, PropertyKeyId, PropertyKeyId),
    holder: ValueId,
    place: ValueId,
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    /// None unless the expression is arithmetic on leaves, local variables and written numbers.
    fn count_leaves_in_arithmetic(
        &mut self,
        expression: ExprId,
        nodes: &mut usize,
    ) -> Option<usize> {
        let hir = self.file.hir;
        *nodes += 1;
        if *nodes > MOST_NODES {
            return None;
        }
        match hir[expression].kind {
            ExprKind::Binary {
                op: BinOp::Add | BinOp::Sub | BinOp::Mul | BinOp::Div,
                left,
                right,
            } => Some(
                self.count_leaves_in_arithmetic(left, nodes)?
                    + self.count_leaves_in_arithmetic(right, nodes)?,
            ),
            ExprKind::Number(_) => Some(0),
            ExprKind::Ident(_) => {
                scope::find_tested_local(self, expression)?;
                let ty = self.file.queries.expression_type(expression).ok()?;
                (self.file.leaf_of(ty)? != Leaf::Boolean).then_some(0)
            }
            _ => {
                let path = self.file.find_path(expression, false)?;
                let holder = path.holder;
                let is_local = matches!(hir[holder].kind, ExprKind::Ident(_))
                    && scope::find_tested_local(self, holder).is_some();
                (is_local && self.file.find_part_at(&path)?.leaf? != Leaf::Boolean).then_some(1)
            }
        }
    }

    fn lower_embedded_arithmetic(
        &mut self,
        expression: ExprId,
        otherwise: BlockId,
        found: &mut Vec<Found>,
    ) -> ValueId {
        let hir = self.file.hir;
        if let ExprKind::Binary { op, left, right } = hir[expression].kind {
            let left = self.lower_embedded_arithmetic(left, otherwise, found);
            let right = self.lower_embedded_arithmetic(right, otherwise, found);
            return self.emit_binary(op, left, right);
        }
        if let Some(path) = self.file.find_path(expression, false)
            && let Some(part) = self.file.find_part_at(&path)
            && let Some(local) = scope::find_tested_local(self, path.holder)
        {
            let key = self.file.name_key(path.name);
            let description = self.file.key_of_description(&path.ty);
            let value = (local, key, description);
            let known = found.iter().find(|it| it.value == value).copied();
            let Found { holder, place, .. } = known.unwrap_or_else(|| {
                let holder = self.lower_expression(path.holder);
                let place =
                    (self.builder).find_embedded_value(holder, key, description, path.is_of_exact);
                let split = self.split_on_truthiness(place);
                let place = self.continue_if(split, otherwise);
                *found.push_mut(Found {
                    value,
                    holder,
                    place,
                })
            });
            let leaf = self.read_embedded(holder, key, place, part);
            return match positions::has_int32_promise(self.file) {
                true => self.state_int32_of_read(expression, leaf),
                false => leaf,
            };
        }
        let value = self.lower_expression(expression);
        let split = self.split_on_type(value, TypeTable::NUMBER);
        self.continue_if(split, otherwise)
    }

    /// Calls `take` in each of the two ways, in front of where they meet. False, with nothing lowered, for any other expression.
    pub(super) fn try_lower_in_both_ways(
        &mut self,
        expression: ExprId,
        take: &mut dyn FnMut(&mut Self, ValueId),
    ) -> bool {
        if !self.file.has_exact_types()
            || self.file.exact_types.is_in_ordinary_arithmetic
            || self.file.counted_places.is_some()
            || matches!(
                self.count_leaves_in_arithmetic(expression, &mut 0),
                None | Some(0)
            )
        {
            return false;
        }
        let ordinary = self.create_block();
        let join = self.create_block();
        let embedded = self.lower_embedded_arithmetic(expression, ordinary, &mut Vec::new());
        let embedded = (self.builder.current_block(), embedded);

        (self.builder).set_frequency(ordinary, BlockFrequency::Unlikely);
        self.continue_in(ordinary);
        self.file.exact_types.is_in_ordinary_arithmetic = true;
        let value = self.lower_expression(expression);
        self.file.exact_types.is_in_ordinary_arithmetic = false;
        // Where an error of what follows is reported.
        let position = self.position();
        for (block, value) in [(self.builder.current_block(), value), embedded] {
            self.builder.switch_to(block);
            self.set_position(position);
            take(self, value);
            self.jump(join);
        }
        self.continue_in(join);
        true
    }

    /// What `finish` makes of the expression's value.
    pub(in crate::lower) fn try_lower_arithmetic_on_values(
        &mut self,
        expression: ExprId,
        finish: &mut dyn FnMut(&mut Self, ValueId) -> ValueId,
    ) -> Option<ValueId> {
        let mut result = None;
        self.try_lower_in_both_ways(expression, &mut |lowering, value| {
            let finished = finish(lowering, value);
            let result = *result.get_or_insert_with(|| lowering.builder.create_variable(None));
            lowering.builder.write_variable(result, finished);
        });
        Some(self.builder.read_variable(result?))
    }
}
