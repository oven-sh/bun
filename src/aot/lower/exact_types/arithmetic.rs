//! Where the embedded and the ordinary read of a leaf meet, a number is boxed. So `a.at.x * b.at.x + a.at.y * b.at.y` is lowered twice:
//! once for embedded values alone, which has no effect and gives up at the first that is not, and once as any other expression.

use bun_sema::hir::{BinOp, ExprId, ExprKind};

use super::Leaf;
use crate::ir::generated::BlockFrequency;
use crate::ir::{BlockId, TypeTable, ValueId};
use crate::lower::{FunctionLowering, scope};

const MOST_NODES: usize = 48;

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
                let (holder, _) = hir.member_key(path.root)?;
                let is_local = matches!(hir[holder].kind, ExprKind::Ident(_))
                    && scope::find_tested_local(self, holder).is_some();
                (is_local && self.file.find_part_at(&path)?.leaf? != Leaf::Boolean).then_some(1)
            }
        }
    }

    fn lower_embedded_arithmetic(&mut self, expression: ExprId, otherwise: BlockId) -> ValueId {
        let hir = self.file.hir;
        if let ExprKind::Binary { op, left, right } = hir[expression].kind {
            let left = self.lower_embedded_arithmetic(left, otherwise);
            let right = self.lower_embedded_arithmetic(right, otherwise);
            return self.emit_binary(op, left, right);
        }
        if let Some(path) = self.file.find_path(expression, false)
            && let Some(part) = self.file.find_part_at(&path)
            && let Some((holder, _)) = hir.member_key(path.root)
        {
            let holder = self.lower_expression(holder);
            let key = self.file.name_key(path.name);
            let place = self.find_embedded(holder, key, &path.ty, otherwise);
            return self.read_embedded(holder, key, place, part);
        }
        let value = self.lower_expression(expression);
        let split = self.split_on_type(value, TypeTable::NUMBER);
        self.continue_if(split, otherwise)
    }

    pub(in crate::lower) fn try_lower_arithmetic_on_values(
        &mut self,
        expression: ExprId,
    ) -> Option<ValueId> {
        if !matches!(self.file.hir[expression].kind, ExprKind::Binary { .. })
            || self.file.exact_types.is_in_ordinary_arithmetic
            || self.file.counted_places.is_some()
            || self.count_leaves_in_arithmetic(expression, &mut 0)? < 2
        {
            return None;
        }
        let result = self.builder.create_variable(None);
        let ordinary = self.create_block();
        let join = self.create_block();
        let value = self.lower_embedded_arithmetic(expression, ordinary);
        self.builder.write_variable(result, value);
        self.jump(join);

        self.builder
            .set_frequency(ordinary, BlockFrequency::Unlikely);
        self.continue_in(ordinary);
        self.file.exact_types.is_in_ordinary_arithmetic = true;
        let value = self.lower_expression(expression);
        self.file.exact_types.is_in_ordinary_arithmetic = false;
        self.builder.write_variable(result, value);
        self.jump(join);
        self.continue_in(join);
        Some(self.builder.read_variable(result))
    }
}
