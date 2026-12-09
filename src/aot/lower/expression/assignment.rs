use bun_sema::atom::Atom;
use bun_sema::bind::{Binding, BindingKind};
use bun_sema::fold::Decision;
use bun_sema::hir::{
    BinOp, ExprFlags, ExprId, ExprKind, IdList, PropId, Span, UnOp, find_transpiled_mark,
};

use super::ResultUsage;
use super::logical::LogicalOperator;
use crate::ir::ValueId;
use crate::lower::member::{KeyConversion, Reference};
use crate::lower::scope::{BindingForm, IdentifierTarget};
use crate::lower::{FileLowering, FunctionLowering};

#[derive(Copy, Clone, Debug)]
pub(in crate::lower) enum AssignmentTarget {
    Elision,
    Identifier { identifier: ExprId, name: Atom },
    ArrayPattern(IdList<ExprId>),
    ObjectPattern(Span<PropId>),
    Expression,
}

impl FileLowering<'_, '_, '_, '_> {
    pub(in crate::lower) fn names_assigned_function(&self, target: ExprId) -> bool {
        self.find_assigned_function_name(target).is_some()
    }

    /// A name in parentheses names no function that is assigned to it. Bun's printer drops the parentheses, and the type syntax in them, so the engine sees them only in a file marked `// @bun`, which runs as it stands.
    pub(in crate::lower) fn is_parenthesized_for_the_engine(&self, target: ExprId) -> bool {
        let is_parenthesized = (self.hir.expr_flags(target)).contains(ExprFlags::PARENTHESIZED);
        is_parenthesized && self.stands_as_written(self.hir[target].pos)
    }

    pub(in crate::lower) fn stands_as_written(&self, position: u32) -> bool {
        find_transpiled_mark(&self.hir.text).is_some() || self.hir.is_in_known_evaluation(position)
    }

    fn find_assigned_function_name(&self, target: ExprId) -> Option<(Binding, Atom)> {
        if self.is_parenthesized_for_the_engine(target) {
            return None;
        }
        let AssignmentTarget::Identifier { identifier, name } =
            self.classify_assignment_target(target)
        else {
            return None;
        };
        let binding = self.bound.binding(identifier);
        let is_container_member = match binding {
            Binding::Symbol(symbol) => {
                matches!(
                    self.scopes.form(symbol),
                    BindingForm::ContainerMember { .. }
                )
            }
            Binding::Arguments(_) | Binding::CommonJs(_) | Binding::Free => false,
        };
        (!is_container_member).then_some((binding, name))
    }

    pub(in crate::lower) fn classify_assignment_target(&self, target: ExprId) -> AssignmentTarget {
        let hir = self.hir;
        let mut erased = target;
        let mut is_parenthesized = hir.expr_flags(erased).contains(ExprFlags::PARENTHESIZED);
        while let Some(operand) = hir.type_assertion_operand(erased) {
            erased = operand;
            is_parenthesized |= hir.expr_flags(erased).contains(ExprFlags::PARENTHESIZED);
        }
        match hir[erased].kind {
            ExprKind::Missing => AssignmentTarget::Elision,
            ExprKind::Ident(name) => self.classify_identifier_target(erased, name),
            ExprKind::Array(elements) if !is_parenthesized => {
                AssignmentTarget::ArrayPattern(elements)
            }
            ExprKind::Object(properties) if !is_parenthesized => {
                AssignmentTarget::ObjectPattern(properties)
            }
            _ => AssignmentTarget::Expression,
        }
    }

    fn classify_identifier_target(&self, identifier: ExprId, name: Atom) -> AssignmentTarget {
        match self.decisions().decision(identifier) {
            Decision::GlobalPath(&[defined_name]) => AssignmentTarget::Identifier {
                identifier,
                name: defined_name,
            },
            Decision::GlobalPath(_) => AssignmentTarget::Expression,
            Decision::Unknown
            | Decision::Constant(_)
            | Decision::Data(_)
            | Decision::DeferredData => AssignmentTarget::Identifier { identifier, name },
        }
    }
}

pub(super) fn lower_assignment(
    lowering: &mut FunctionLowering<'_, '_, '_, '_, '_>,
    expression: ExprId,
    usage: ResultUsage,
) -> ValueId {
    let ExprKind::Assign { op, target, value } = lowering.file.hir[expression].kind else {
        unreachable!("lower_assignment takes an Assign expression");
    };
    let reads_target = !matches!(op, None | Some(BinOp::And | BinOp::Or | BinOp::Nullish));
    if reads_target || usage == ResultUsage::Value {
        lowering.file.refuse_value_as_target(target);
    }
    match op {
        None => lowering.lower_plain_assignment(target, value, usage),
        Some(BinOp::And) => {
            lower_logical_assignment(lowering, expression, LogicalOperator::And, usage)
        }
        Some(BinOp::Or) => {
            lower_logical_assignment(lowering, expression, LogicalOperator::Or, usage)
        }
        Some(BinOp::Nullish) => {
            lower_logical_assignment(lowering, expression, LogicalOperator::Nullish, usage)
        }
        Some(
            op @ (BinOp::Add
            | BinOp::Sub
            | BinOp::Mul
            | BinOp::Div
            | BinOp::Rem
            | BinOp::Pow
            | BinOp::Shl
            | BinOp::Shr
            | BinOp::UShr
            | BinOp::BitAnd
            | BinOp::BitOr
            | BinOp::BitXor),
        ) => {
            if let BinOp::Add = op
                && let Some(stored) = lowering.try_lower_append_to_piece(expression, target, value)
            {
                return stored;
            }
            let reference = lowering.lower_reference(target, KeyConversion::Once);
            let old = lowering.get_reference(&reference);
            let old = lowering.convert_through_assertions(target, old);
            let of_values = lowering
                .try_lower_arithmetic_on_values(value, &mut |lowering, right| {
                    lowering.emit_binary(op, old, right)
                });
            let updated = of_values.unwrap_or_else(|| {
                let right = lowering.lower_expression(value);
                lowering.emit_binary(op, old, right)
            });
            lowering.set_position(lowering.file.hir[target].pos);
            lowering.put_reference(&reference, updated, Some(expression))
        }
        Some(
            BinOp::Lt
            | BinOp::Le
            | BinOp::Gt
            | BinOp::Ge
            | BinOp::EqEq
            | BinOp::NotEq
            | BinOp::EqEqEq
            | BinOp::NotEqEq
            | BinOp::In
            | BinOp::Instanceof
            | BinOp::Comma,
        ) => {
            debug_assert!(false, "not an assignment operator");
            lowering.lower_plain_assignment(target, value, usage)
        }
    }
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    /// `cached || (cached = require("./module"))`: more is known of the variable than of what the call answers.
    fn is_call_stored_in_variable(&self, reference: &Reference, value: ExprId) -> bool {
        let hir = self.file.hir;
        let Reference::Identifier {
            target:
                IdentifierTarget::Binding {
                    binding: Binding::Symbol(symbol),
                    ..
                },
            ..
        } = *reference
        else {
            return false;
        };
        matches!(hir[hir.skip_type_assertions(value)].kind, ExprKind::Call(_))
            && self.file.scopes.form(symbol) == BindingForm::Stored
            && matches!(
                self.file.bound.binding_kind(symbol),
                BindingKind::Var | BindingKind::Let
            )
    }

    fn lower_plain_assignment(
        &mut self,
        target: ExprId,
        value: ExprId,
        usage: ResultUsage,
    ) -> ValueId {
        match self.file.classify_assignment_target(target) {
            AssignmentTarget::ArrayPattern(_) | AssignmentTarget::ObjectPattern(_) => {
                let assigned = self.lower_expression(value);
                self.assign_pattern(target, assigned, Some(value));
                assigned
            }
            _ => {
                let reference = self.lower_reference(target, KeyConversion::AtAccess);
                if usage != ResultUsage::Value && self.try_assign_value(&reference, value) {
                    return self.builder.undefined();
                }
                let assigned = self.lower_assigned_value(target, value);
                self.set_position(self.file.hir[target].pos);
                let stored = self.put_reference(&reference, assigned, Some(value));
                match usage == ResultUsage::Value
                    && self.is_call_stored_in_variable(&reference, value)
                {
                    true => self.get_reference(&reference),
                    false => stored,
                }
            }
        }
    }

    fn lower_assigned_value(&mut self, target: ExprId, value: ExprId) -> ValueId {
        match self.file.find_assigned_function_name(target) {
            Some((binding, name)) => {
                let name = self.file.name_given_by_binding(binding, name);
                self.lower_named_evaluation(value, name)
            }
            None => self.lower_expression(value),
        }
    }
}

fn lower_logical_assignment(
    lowering: &mut FunctionLowering<'_, '_, '_, '_, '_>,
    expression: ExprId,
    operator: LogicalOperator,
    usage: ResultUsage,
) -> ValueId {
    let hir = lowering.file.hir;
    let ExprKind::Assign { target, value, .. } = hir[expression].kind else {
        unreachable!("lower_logical_assignment takes an Assign expression");
    };
    let reference = lowering.lower_reference(target, KeyConversion::Once);
    let old = match usage == ResultUsage::Value {
        true => lowering.get_reference(&reference),
        false => lowering.get_tested_reference(&reference),
    };
    let result = (usage == ResultUsage::Value).then(|| lowering.builder.create_variable(None));
    let assign = lowering.create_block();
    let join = lowering.create_block();
    lowering.set_position(hir[expression].pos);
    lowering.branch_on_logical_operator(old, operator, result, assign, join);

    lowering.continue_in(assign);
    if result.is_none() && lowering.try_assign_value(&reference, value) {
        lowering.jump(join);
        lowering.continue_in(join);
        return old;
    }
    let assigned = lowering.lower_assigned_value(target, value);
    lowering.set_position(hir[target].pos);
    let stored = lowering.put_reference(&reference, assigned, Some(value));
    if let Some(result) = result {
        let stored = match lowering.is_call_stored_in_variable(&reference, value) {
            true => lowering.get_reference(&reference),
            false => stored,
        };
        lowering.builder.write_variable(result, stored);
    }
    lowering.jump(join);

    lowering.continue_in(join);
    match result {
        Some(result) => lowering.builder.read_variable(result),
        None => old,
    }
}

pub(super) fn lower_update(
    lowering: &mut FunctionLowering<'_, '_, '_, '_, '_>,
    expression: ExprId,
    usage: ResultUsage,
) -> ValueId {
    let hir = lowering.file.hir;
    let ExprKind::Unary { op, operand } = hir[expression].kind else {
        unreachable!("lower_update takes a Unary expression");
    };
    let is_increment = matches!(op, UnOp::PreInc | UnOp::PostInc);
    let is_postfix = matches!(op, UnOp::PostInc | UnOp::PostDec);
    let is_old_kept = is_postfix && usage == ResultUsage::Value;
    if let Some(value) =
        lowering.try_lower_update_of_private_state(operand, is_increment, is_old_kept)
    {
        return value;
    }
    let reference = lowering.lower_reference(operand, KeyConversion::Once);
    let old = lowering.get_reference(&reference);
    let old = lowering.convert_through_assertions(operand, old);
    let (is_increment, is_postfix) = match op {
        UnOp::PreInc => (true, false),
        UnOp::PreDec => (false, false),
        UnOp::PostInc => (true, true),
        UnOp::PostDec => (false, true),
        _ => {
            debug_assert!(false, "not an update operator");
            return old;
        }
    };
    let is_old_kept = is_postfix && usage == ResultUsage::Value;
    let old = match is_old_kept {
        true => lowering.builder.to_numeric(old),
        false => old,
    };
    let updated = match is_increment {
        true => lowering.builder.increment(old),
        false => lowering.builder.decrement(old),
    };
    let stored = lowering.put_reference(&reference, updated, Some(expression));
    if is_old_kept { old } else { stored }
}
