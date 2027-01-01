mod leaf_test;
mod tested_field;

use bun_sema::atom::{Atom, known};
use bun_sema::bind::{Binding, SymbolId};
use bun_sema::hir::{BinOp, ExprId, ExprKind, UnOp};
use smallvec::SmallVec;

use self::leaf_test::{LeafTest, TypeofName};
use super::expression::{Evaluation, Tail};
use super::{FileLowering, FunctionLowering, operator, scope};
use crate::ir::{BlockId, Edge, TypeId, TypeTable, ValueId};

pub(in crate::lower) use self::tested_field::TestedField;

#[derive(Copy, Clone, Debug)]
pub(crate) struct Split {
    pub(crate) taken: BlockId,
    pub(crate) taken_value: ValueId,
    pub(crate) not_taken: BlockId,
    pub(crate) not_taken_value: ValueId,
}

fn order_targets(is_negated: bool, if_true: BlockId, if_false: BlockId) -> (BlockId, BlockId) {
    if is_negated {
        (if_false, if_true)
    } else {
        (if_true, if_false)
    }
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    pub(crate) fn lower_condition(
        &mut self,
        expression: ExprId,
        if_true: BlockId,
        if_false: BlockId,
    ) {
        let position = self.file.hir[expression].pos;
        if !self.enter_nesting(position) {
            self.jump(if_false);
            return;
        }
        self.set_position(position);
        let counted = self.enter_counted_expression(expression);
        if self.file.decisions().is_truthy_without_effects(expression) {
            self.lower_member_reads(expression);
            let value = self.builder.boolean(true);
            self.branch_on_truthiness(value, if_true, if_false);
        } else if self.file.is_statically_resolved(expression) {
            self.lower_truthiness(expression, if_true, if_false);
        } else {
            self.lower_condition_by_kind(expression, if_true, if_false);
        }
        self.leave_counted_expression(counted);
        self.leave_nesting();
    }

    pub(in crate::lower) fn lower_test_with_known_answer(
        &mut self,
        test: ExprId,
        is_known_to_bun_run: bool,
    ) {
        match is_known_to_bun_run {
            true => self.lower_expression_for_effect(test),
            false => self.lower_taken_value_for_effect(test),
        }
    }

    pub(crate) fn split_on_type(&mut self, value: ValueId, tested: TypeId) -> Split {
        let test = self.builder.type_test(value, tested);
        self.split_on_test(test)
    }

    pub(crate) fn split_on_truthiness(&mut self, value: ValueId) -> Split {
        let test = self.builder.to_boolean(value);
        self.split_on_test(test)
    }

    pub(crate) fn branch_if_nullish(&mut self, value: ValueId, if_nullish: BlockId) -> ValueId {
        let split = self.split_on_type(value, TypeTable::NULLISH);
        self.jump_if_taken(split, if_nullish)
    }

    pub(crate) fn branch_if_undefined(&mut self, value: ValueId, if_undefined: BlockId) -> ValueId {
        let split = self.split_on_type(value, TypeTable::UNDEFINED);
        self.jump_if_taken(split, if_undefined)
    }

    pub(in crate::lower) fn branch_if_expression_nullish(
        &mut self,
        tested: ExprId,
        value: ValueId,
        if_nullish: BlockId,
    ) -> ValueId {
        let split = self.split_on_type(value, TypeTable::NULLISH);
        let value = self.jump_if_taken(split, if_nullish);
        self.count_rest_of_chain(tested);
        value
    }

    pub(in crate::lower) fn try_lower_test_value(&mut self, expression: ExprId) -> Option<ValueId> {
        match self.classify_test(expression) {
            LeafTest::Type {
                operand,
                is_typeof,
                tested,
                is_negated,
            } => {
                let value = self.lower_tested_operand(operand, is_typeof);
                self.set_position(self.file.hir[expression].pos);
                let test = self.builder.type_test(value, tested);
                Some(match is_negated {
                    true => self.builder.logical_not(test),
                    false => test,
                })
            }
            LeafTest::TypeofObject { .. } => Some(self.lower_condition_as_value(expression)),
            LeafTest::Truthiness | LeafTest::IsArray { .. } | LeafTest::Comparison { .. } => None,
        }
    }

    fn split_on_test(&mut self, test: ValueId) -> Split {
        let taken = self.create_block();
        let not_taken = self.create_block();
        let taken_value = self.builder.add_edge_result(taken);
        let not_taken_value = self.builder.add_edge_result(not_taken);
        self.builder.branch(
            test,
            Edge::with_proofs(taken, &[0]),
            Edge::with_proofs(not_taken, &[0]),
        );
        self.builder.seal(taken);
        self.builder.seal(not_taken);
        Split {
            taken,
            taken_value,
            not_taken,
            not_taken_value,
        }
    }

    fn jump_if_taken(&mut self, split: Split, on_taken: BlockId) -> ValueId {
        self.builder.switch_to(split.taken);
        self.jump(on_taken);
        self.builder.switch_to(split.not_taken);
        split.not_taken_value
    }

    fn jump_if_taken_narrowing(
        &mut self,
        split: Split,
        local: Option<SymbolId>,
        value: ValueId,
        on_taken: BlockId,
    ) -> ValueId {
        let Some(local) = local else {
            return self.jump_if_taken(split, on_taken);
        };
        self.builder.switch_to(split.taken);
        self.narrow_local(local, value, split.taken_value);
        self.jump(on_taken);
        self.builder.switch_to(split.not_taken);
        self.narrow_local(local, value, split.not_taken_value);
        split.not_taken_value
    }

    fn finish_split(&mut self, split: Split, on_taken: BlockId, on_not_taken: BlockId) {
        self.jump_if_taken(split, on_taken);
        self.jump(on_not_taken);
    }

    fn finish_split_of_local(
        &mut self,
        split: Split,
        local: SymbolId,
        value: ValueId,
        on_taken: BlockId,
        on_not_taken: BlockId,
    ) {
        self.builder.switch_to(split.taken);
        self.narrow_local(local, value, split.taken_value);
        self.jump(on_taken);
        self.builder.switch_to(split.not_taken);
        self.narrow_local(local, value, split.not_taken_value);
        self.jump(on_not_taken);
    }

    fn finish_split_of_truthy_local(
        &mut self,
        split: Split,
        local: SymbolId,
        value: ValueId,
        on_truthy: BlockId,
        on_falsy: BlockId,
    ) {
        self.builder.switch_to(split.taken);
        self.narrow_local(local, value, split.taken_value);
        self.jump(on_truthy);
        self.builder.switch_to(split.not_taken);
        self.jump(on_falsy);
    }

    fn narrow_local(&mut self, local: SymbolId, value: ValueId, left: ValueId) {
        let origin = self.builder.value_behind_tests(value);
        let narrowed = self.builder.narrow_by_test(origin, left);
        self.rebind_narrowed_local(local, narrowed, value);
    }

    fn lower_is_array_test(
        &mut self,
        call: ExprId,
        local: SymbolId,
        callee: ExprId,
        if_true: BlockId,
        if_false: BlockId,
    ) {
        let file = &*self.file;
        let is_array_of_global = match file.hir[file.skip_type_syntax(callee)].kind {
            ExprKind::Dot { obj, .. } => {
                let object = file.skip_type_syntax(obj);
                matches!(file.hir[object].kind, ExprKind::Ident(_))
                    && file.bound.binding(object) == Binding::Free
            }
            _ => false,
        };
        if !is_array_of_global {
            self.lower_taken_value_for_effect(callee);
        }
        let value = self.read_local(local);
        self.set_position(self.file.hir[call].pos);
        let is_list = self.split_on_type(value, TypeTable::ARRAY);
        let passed = self.create_block();
        let passing = self.builder.create_variable(None);
        self.builder.switch_to(is_list.taken);
        self.builder.write_variable(passing, is_list.taken_value);
        self.jump(passed);

        self.builder.switch_to(is_list.not_taken);
        self.narrow_local(local, value, is_list.not_taken_value);
        let passed_as_other = self.create_block();
        self.lower_truthiness(call, passed_as_other, if_false);
        self.continue_in(passed_as_other);
        self.builder
            .write_variable(passing, is_list.not_taken_value);
        self.jump(passed);

        self.continue_in(passed);
        let left = self.builder.read_variable(passing);
        self.narrow_local(local, value, left);
        self.jump(if_true);
    }

    fn lower_condition_by_kind(&mut self, expression: ExprId, if_true: BlockId, if_false: BlockId) {
        let hir = self.file.hir;
        match hir[expression].kind {
            ExprKind::Unary {
                op: UnOp::Not,
                operand,
            } => {
                let (if_operand_true, if_operand_false) = (if_false, if_true);
                self.lower_condition(operand, if_operand_true, if_operand_false);
            }
            ExprKind::Binary {
                op: op @ (BinOp::And | BinOp::Or),
                ..
            } => {
                let operands = self.file.collect_logical_operands(expression, op);
                let Some((&last, leading)) = operands.split_last() else {
                    unreachable!("a logical condition has a left operand");
                };
                let late = self
                    .suspending_arm
                    .and_then(|arm| arm.late_continue)
                    .filter(|late| late.test == expression);
                let target_of_true = |lowering: &Self, operand: ExprId| match late {
                    Some(late) if !lowering.reads_only_variables(operand) => late.block,
                    _ => if_true,
                };
                let tested_later = self.find_locals_tested_as_objects_later(op, &operands);
                for (&operand, tested) in leading.iter().zip(tested_later) {
                    let next = self.create_block();
                    let (on_true, on_false) = if op == BinOp::And {
                        (next, if_false)
                    } else {
                        (target_of_true(self, operand), next)
                    };
                    if let Some(local) = tested {
                        let if_not_object = if op == BinOp::And { on_false } else { on_true };
                        self.set_position(hir[operand].pos);
                        self.leave_unless_object(local, if_not_object);
                    }
                    self.lower_condition(operand, on_true, on_false);
                    self.continue_in(next);
                }
                let on_true = target_of_true(self, last);
                self.lower_condition(last, on_true, if_false);
            }
            ExprKind::Binary {
                op: BinOp::Nullish,
                left,
                right,
            } => {
                if self.file.decisions().is_dead_expr(right) {
                    return self.lower_truthiness(expression, if_true, if_false);
                }
                let value = self.lower_expression(left);
                self.set_position(hir[expression].pos);
                let right_block = self.create_block();
                let present = self.branch_if_expression_nullish(left, value, right_block);
                self.branch_on_truthiness(present, if_true, if_false);
                self.continue_in(right_block);
                self.lower_condition(right, if_true, if_false);
            }
            ExprKind::Binary {
                op: BinOp::Comma,
                left,
                right,
            } => {
                self.lower_expression_for_effect(left);
                self.lower_condition(right, if_true, if_false);
            }
            ExprKind::Cond { .. } => {
                self.lower_conditional_arms(expression, false, &mut |lowering, arm| {
                    lowering.lower_condition(arm, if_true, if_false);
                });
            }
            ExprKind::Satisfies { expr: operand, .. }
            | ExprKind::AsConst(operand)
            | ExprKind::NonNull(operand)
            | ExprKind::Instantiation { expr: operand, .. } => {
                self.lower_condition(operand, if_true, if_false);
            }
            ExprKind::Dot { .. } | ExprKind::Index { .. } | ExprKind::Call(_)
                if self.file.is_chain_root(expression) =>
            {
                let exit = self.create_block();
                let evaluation = Evaluation::in_chain(exit, Tail::No);
                let value = self.lower_expression_in(expression, evaluation);
                self.set_position(hir[expression].pos);
                self.branch_on_truthiness(value, if_true, if_false);
                self.continue_in(exit);
                self.jump(if_false);
            }
            _ => self.lower_leaf_test(expression, if_true, if_false),
        }
    }

    fn leave_unless_object(&mut self, local: SymbolId, if_not_object: BlockId) {
        let value = self.read_local(local);
        let split = self.split_on_type(value, TypeTable::OBJECT);
        let on_object = self.create_block();
        self.finish_split_of_local(split, local, value, on_object, if_not_object);
        self.continue_in(on_object);
    }

    fn lower_truthiness(&mut self, expression: ExprId, if_true: BlockId, if_false: BlockId) {
        let value = self.lower_expression(expression);
        let field = self.find_field_of_union(expression);
        self.set_position(self.file.hir[expression].pos);
        let local = scope::find_tested_local(self, expression);
        let local = local.filter(|&local| self.read_local(local) == value);
        let split = self.split_on_truthiness(value);
        let Some(field) = field else {
            return match local {
                Some(local) => {
                    self.finish_split_of_truthy_local(split, local, value, if_true, if_false)
                }
                None => self.finish_split(split, if_true, if_false),
            };
        };
        let edges = [
            (split.taken, split.taken_value, if_true),
            (split.not_taken, split.not_taken_value, if_false),
        ];
        for (block, read, target) in edges {
            self.builder.switch_to(block);
            self.narrow_holder(field, read);
            self.jump(target);
        }
    }

    fn branch_on_truthiness(&mut self, value: ValueId, if_true: BlockId, if_false: BlockId) {
        let split = self.split_on_truthiness(value);
        self.finish_split(split, if_true, if_false);
    }

    fn lower_leaf_test(&mut self, expression: ExprId, if_true: BlockId, if_false: BlockId) {
        if let Some(answer) = self.find_answer_of_case(expression) {
            self.jump(if answer { if_true } else { if_false });
            return;
        }
        match self.classify_test_here(expression) {
            LeafTest::Truthiness => self.lower_truthiness(expression, if_true, if_false),
            LeafTest::Type {
                operand,
                is_typeof,
                tested,
                is_negated,
            } => {
                let value = self.lower_tested_operand(operand, is_typeof);
                let local = scope::find_tested_local(self, operand);
                let local = local.filter(|&local| self.read_local(local) == value);
                self.set_position(self.file.hir[expression].pos);
                let split = self.split_on_type(value, tested);
                let (passed, failed) = order_targets(is_negated, if_true, if_false);
                match local {
                    Some(local) => self.finish_split_of_local(split, local, value, passed, failed),
                    None => self.finish_split(split, passed, failed),
                }
            }
            LeafTest::IsArray { local, callee } => {
                self.lower_is_array_test(expression, local, callee, if_true, if_false);
            }
            LeafTest::TypeofObject {
                operand,
                is_negated,
            } => {
                let (passed, failed) = order_targets(is_negated, if_true, if_false);
                let value = self.lower_typeof_operand(operand);
                let local = scope::find_tested_local(self, operand);
                let local = local.filter(|&local| self.read_local(local) == value);
                self.set_position(self.file.hir[expression].pos);
                self.jump_by_typeof(value, local, &[(known::object, passed)], failed);
            }
            LeafTest::Comparison { op, left, right } => {
                self.lower_comparison(op, left, right, if_true, if_false);
            }
        }
    }

    fn lower_tested_operand(&mut self, operand: ExprId, is_typeof: bool) -> ValueId {
        if is_typeof {
            self.lower_typeof_operand(operand)
        } else {
            self.lower_expression(operand)
        }
    }

    pub(in crate::lower) fn jump_by_typeof(
        &mut self,
        value: ValueId,
        local: Option<SymbolId>,
        cases: &[(Atom, BlockId)],
        otherwise: BlockId,
    ) {
        let find_target = |name: Atom| cases.iter().find(|case| case.0 == name).map(|case| case.1);
        let mut remaining = value;
        if let Some(on_object) = find_target(known::object) {
            let on_function = find_target(known::function).unwrap_or(otherwise);
            let split = self.split_on_type(remaining, TypeTable::FUNCTION);
            remaining = self.jump_if_taken_narrowing(split, local, value, on_function);
            let types = &mut self.file.fragment.types;
            let object_or_null = types.union(TypeTable::OBJECT, TypeTable::NULL);
            let split = self.split_on_type(remaining, object_or_null);
            remaining = self.jump_if_taken_narrowing(split, local, value, on_object);
        }
        let mut seen: SmallVec<[Atom; 8]> = SmallVec::new();
        for &(name, target) in cases {
            let Some(TypeofName::Type(tested)) = leaf_test::typeof_name(name) else {
                continue;
            };
            let is_tested_above = name == known::function && find_target(known::object).is_some();
            if is_tested_above || seen.contains(&name) {
                continue;
            }
            seen.push(name);
            let split = self.split_on_type(remaining, tested);
            remaining = self.jump_if_taken_narrowing(split, local, value, target);
        }
        self.jump(otherwise);
    }

    fn lower_comparison(
        &mut self,
        op: BinOp,
        left: ExprId,
        right: ExprId,
        if_true: BlockId,
        if_false: BlockId,
    ) {
        let left_value = self.lower_expression(left);
        let left_field = self.find_compared_field(op, left, right);
        let right_value = self.lower_expression(right);
        let left_field = left_field.filter(|&field| self.is_holder_unchanged(field));
        let right_field = self.find_compared_field(op, right, left);
        self.set_position(self.file.hir[left].pos);
        let (test, is_negated) = operator::emit_comparison(self, op, left_value, right_value);
        let (on_taken, on_not_taken) = order_targets(is_negated, if_true, if_false);
        let fields = [left_field, right_field];
        if let [None, None] = fields {
            let (taken, not_taken) = (Edge::to(on_taken), Edge::to(on_not_taken));
            self.builder.branch(test, taken, not_taken);
            return;
        }
        let [taken, not_taken] = self.split_on_comparison(test, fields);
        self.builder.switch_to(taken);
        self.jump(on_taken);
        self.builder.switch_to(not_taken);
        self.jump(on_not_taken);
    }

    fn find_compared_field(
        &mut self,
        op: BinOp,
        tested: ExprId,
        other: ExprId,
    ) -> Option<TestedField> {
        if !matches!(op, BinOp::EqEqEq | BinOp::NotEqEq) {
            return None;
        }
        self.find_tested_field(tested)
            .filter(|_| self.file.has_unit_type(other))
    }

    fn split_on_comparison(
        &mut self,
        test: ValueId,
        fields: [Option<TestedField>; 2],
    ) -> [BlockId; 2] {
        let taken = self.create_block();
        let not_taken = self.create_block();
        let mut proofs: SmallVec<[u32; 2]> = SmallVec::new();
        let mut narrowed: SmallVec<[(TestedField, [ValueId; 2]); 2]> = SmallVec::new();
        for (operand, field) in (0u32..).zip(fields) {
            let Some(field) = field else {
                continue;
            };
            let taken_value = self.builder.add_edge_result(taken);
            let not_taken_value = self.builder.add_edge_result(not_taken);
            proofs.push(operand);
            narrowed.push((field, [taken_value, not_taken_value]));
        }
        self.builder.branch(
            test,
            Edge::with_proofs(taken, &proofs),
            Edge::with_proofs(not_taken, &proofs),
        );
        self.builder.seal(taken);
        self.builder.seal(not_taken);
        let mut ends = [taken, not_taken];
        for (edge, end) in ends.iter_mut().enumerate() {
            self.builder.switch_to(*end);
            for &(field, values) in &narrowed {
                self.narrow_holder(field, values[edge]);
            }
            *end = self.builder.current_block();
        }
        ends
    }

    pub(in crate::lower) fn lower_condition_as_value(&mut self, expression: ExprId) -> ValueId {
        let passed = self.create_block();
        let failed = self.create_block();
        let join = self.create_block();
        let result = self.builder.create_variable(None);
        self.lower_condition(expression, passed, failed);
        for (block, outcome) in [(passed, true), (failed, false)] {
            self.continue_in(block);
            let value = self.builder.boolean(outcome);
            self.builder.write_variable(result, value);
            self.jump(join);
        }
        self.continue_in(join);
        self.builder.read_variable(result)
    }
}

impl FileLowering<'_, '_, '_, '_> {
    pub(in crate::lower) fn is_test_of_several(&self, expression: ExprId) -> bool {
        match self.hir[expression].kind {
            ExprKind::Binary {
                op: BinOp::And | BinOp::Or,
                ..
            }
            | ExprKind::Cond { .. } => true,
            ExprKind::Unary {
                op: UnOp::Not,
                operand,
            }
            | ExprKind::Satisfies { expr: operand, .. }
            | ExprKind::AsConst(operand)
            | ExprKind::NonNull(operand) => self.is_test_of_several(operand),
            _ => false,
        }
    }

    pub(in crate::lower) fn collect_logical_operands(
        &self,
        expression: ExprId,
        op: BinOp,
    ) -> SmallVec<[ExprId; 8]> {
        let mut operands = SmallVec::new();
        let mut current = expression;
        while let ExprKind::Binary {
            op: current_op,
            left,
            right,
        } = self.hir[current].kind
        {
            if current_op != op || (current != expression && self.is_statically_resolved(current)) {
                break;
            }
            if !self.decisions().is_dead_expr(right) {
                operands.push(right);
            }
            current = left;
        }
        operands.push(current);
        operands.reverse();
        operands
    }
}
