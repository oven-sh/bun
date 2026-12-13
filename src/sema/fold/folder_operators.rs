use super::evaluate::Value;
use super::folder::{Effects, Folded, Folder};
use super::inputs::RuntimeValueKind;
use super::{Constant, Decision, literal_constant};
use crate::atom::{Atom, known};
use crate::bind::{Binding, CommonJsVariable};
use crate::hir::{BinOp, Branches, Chain, ExprId, ExprKind, IdList, PropId, PropKey, UnOp};
use crate::import_sites::is_free_common_js;

#[derive(Copy, Clone)]
enum LogicalOperator {
    And,
    Or,
    Nullish,
}

impl<'s> Folder<'_, 's> {
    pub(super) fn fold_expr(&mut self, e: ExprId) -> Folded {
        let hir = self.hir;
        let kind = hir[e].kind;
        match kind {
            ExprKind::Unary { op, operand } => {
                let folded = self.fold_unary(op, operand);
                if op == UnOp::Typeof && matches!(folded.value, Value::Unknown) {
                    self.conditions.insert(e, true);
                }
                folded
            }
            ExprKind::Binary { op, left, right } => {
                if self.bound.may_name_own_path()
                    && let (BinOp::Add, ExprKind::String(end)) = (op, hir[right].kind)
                {
                    self.note_path_written_from_own_directory(e, end);
                }
                self.fold_binary(e, op, left, right)
            }
            ExprKind::Cond { test, branches } => {
                self.fold_conditional(e, test, hir.branches(branches))
            }
            ExprKind::Template { exprs } => {
                if self.bound.may_name_own_path()
                    && let Some(end) = hir.ids(hir.template_texts(exprs)).next_back()
                {
                    self.note_path_written_from_own_directory(e, end);
                }
                self.fold_template(e, exprs)
            }
            ExprKind::As { expr, .. }
            | ExprKind::Satisfies { expr, .. }
            | ExprKind::AsConst(expr)
            | ExprKind::NonNull(expr)
            | ExprKind::Instantiation { expr, .. } => self.fold_cast(e, expr),
            ExprKind::Ident(name) => {
                let folded = self.fold_ident(e, name);
                if matches!(folded.value, Value::Unknown) {
                    self.note_read_of_own_object(e);
                }
                folded
            }
            ExprKind::Dot { obj, chain, .. } | ExprKind::Index { obj, chain, .. } => {
                let short_circuited = match chain {
                    Chain::No => None,
                    Chain::Start | Chain::Continue => self.fold_short_circuit(e, obj, chain),
                };
                match short_circuited {
                    Some(folded) => folded,
                    None => {
                        let folded = self.fold_member(e, chain);
                        if chain == Chain::No && matches!(folded.value, Value::Unknown) {
                            self.note_read_of_own_object(e);
                        }
                        folded
                    }
                }
            }
            ExprKind::ImportMeta => self.fold_import_meta(e),
            ExprKind::This => self.fold_this(e),
            ExprKind::Call(call) => {
                if self.bound.may_name_own_path()
                    && let Some(last) = hir.ids(hir[call].args).next_back()
                    && let ExprKind::String(end) = hir[last].kind
                {
                    self.note_path_written_from_own_directory(e, end);
                }
                self.fold_call(e, hir[call])
            }
            ExprKind::ImportCall { args } => self.fold_import_call(args),
            ExprKind::New(call) => self.fold_construction(e, hir[call]),
            ExprKind::Array(items) => {
                self.note_array_literal(e, items);
                self.conditions.insert(e, true);
                Folded::UNKNOWN
            }
            ExprKind::Object(props) => {
                self.note_object_literal(e, props);
                let is_proto = |prop: PropId| hir[prop].key == PropKey::Name(known::__proto__);
                if !hir.keeps_overloads || !props.iter().any(is_proto) {
                    self.conditions.insert(e, true);
                }
                Folded::UNKNOWN
            }
            ExprKind::Class(class) if hir.keeps_overloads && hir[class].extends.is_some() => {
                Folded::UNKNOWN
            }
            ExprKind::Regex { .. } | ExprKind::Fn(_) | ExprKind::Class(_) => {
                self.conditions.insert(e, true);
                Folded::UNKNOWN
            }
            _ => literal_constant(hir, kind).map_or(Folded::UNKNOWN, Folded::constant),
        }
    }

    pub(super) fn collect_addends(&self, outermost: ExprId) -> Vec<ExprId> {
        let mut addends = Vec::new();
        let mut leftmost = outermost;
        while let ExprKind::Binary {
            op: BinOp::Add,
            left,
            right,
        } = self.hir[leftmost].kind
        {
            addends.push(right);
            leftmost = left;
        }
        addends.push(leftmost);
        addends.reverse();
        addends
    }

    fn fold_unary(&self, op: UnOp, operand: ExprId) -> Folded {
        if op == UnOp::Typeof
            && is_free_common_js(self.hir, self.bound, operand, CommonJsVariable::Require)
        {
            return Folded::constant(Constant::String(known::function));
        }
        if op == UnOp::Typeof
            && let Some(type_name) = self.find_type_of_loader_value(operand)
        {
            return Folded::constant(Constant::String(type_name));
        }
        if op == UnOp::Typeof
            && let Some(type_name) = self.type_of_own_object(operand)
        {
            return Folded::constant(Constant::String(type_name));
        }
        if op == UnOp::Typeof
            && let Some(kind) = self.find_runtime_value_kind(operand)
        {
            let type_name = Constant::String(match kind {
                RuntimeValueKind::Function => known::function,
                RuntimeValueKind::Object => known::object,
                RuntimeValueKind::Symbol => known::symbol,
            });
            return Folded::new(Value::from(type_name), self.folded(operand).effects);
        }
        let type_of_literal = match self.hir[operand].kind {
            ExprKind::Fn(function) if !self.hir.is_evaluated_function(function) => {
                Some(known::function)
            }
            ExprKind::Regex { .. } => Some(known::object),
            _ => None,
        };
        if op == UnOp::Typeof
            && let Some(type_name) = type_of_literal
        {
            let type_name = Value::from(Constant::String(type_name));
            return Folded::new(type_name, Effects::None);
        }
        let effects = match op {
            UnOp::Not => self.effects_where_unused(operand, |folder| {
                folder.tells_condition_without_effects(operand)
                    || folder.is_removed_if_unused_by_bun_run(operand)
            }),
            UnOp::Void => self.effects_where_unused(operand, |folder| {
                folder.is_removed_if_unused_by_bun_run(operand)
            }),
            _ => self.folded(operand).effects,
        };
        if op == UnOp::Not
            && let Some(&is_truthy) = self.conditions.get(&operand)
        {
            return Folded::new(Value::from(Constant::Boolean(!is_truthy)), effects);
        }
        Folded::new(
            self.evaluator.unary(op, self.folded(operand).value),
            effects,
        )
    }

    fn fold_binary(&mut self, e: ExprId, op: BinOp, left: ExprId, right: ExprId) -> Folded {
        match op {
            BinOp::Add => {
                let sum = self.fold_addition(e);
                if let (Value::Unknown, Some(text)) =
                    (sum.value, self.find_text_joined_with_nothing(left, right))
                {
                    self.copy_condition(e, text);
                    self.mark_folded_under_minify_syntax_alone(e);
                }
                let operands = [(left, right), (right, left)];
                if matches!(sum.value, Value::Unknown)
                    && operands.iter().any(|&(text, constructor)| {
                        matches!(self.hir[text].kind, ExprKind::String(_))
                            && (self.find_text_written_for_constructor(constructor)).is_some()
                    })
                {
                    self.conditions.insert(e, true);
                    self.mark_folded_under_minify_syntax_alone(e);
                }
                sum
            }
            BinOp::And | BinOp::Or | BinOp::Nullish => {
                self.note_nullish_logical_result(e, op, left, right);
                let operator = match op {
                    BinOp::And => LogicalOperator::And,
                    BinOp::Or => LogicalOperator::Or,
                    _ => LogicalOperator::Nullish,
                };
                self.fold_logical(e, operator, left, right)
            }
            // A copy of a factory is called.
            BinOp::Comma if self.hir.copied_factory_of(e).is_some() => self.folded(right),
            BinOp::Comma => {
                self.copy_condition(e, right);
                let right = self.folded(right);
                let effects_of_left = self.effects_where_unused(left, |folder| {
                    matches!(right.value, Value::Known(_))
                        && folder.minifies_syntax()
                        && folder.removes_unused_value(left)
                });
                Folded::new(right.value, effects_of_left.min(right.effects))
            }
            BinOp::EqEq | BinOp::EqEqEq => match self.find_main_module_equality(e) {
                Some(is_equal) => self.decide_main_module_equality(e, is_equal),
                None => self.fold_equality(op, left, right, true),
            },
            BinOp::NotEq | BinOp::NotEqEq => match self.find_main_module_equality(e) {
                Some(is_equal) => self.decide_main_module_equality(e, !is_equal),
                None => self.fold_equality(op, left, right, false),
            },
            BinOp::In => self.fold_membership(left, right),
            BinOp::Pow => {
                let power = self.fold_operands(op, left, right);
                if let (Value::Unknown, Some(is_truthy)) = (
                    power.value,
                    (self.evaluator)
                        .is_power_truthy(self.folded(left).value, self.folded(right).value),
                ) {
                    self.conditions.insert(e, is_truthy);
                }
                power
            }
            _ => self.fold_operands(op, left, right),
        }
    }

    fn decide_main_module_equality(&mut self, e: ExprId, answer: bool) -> Folded {
        self.mark_folded_by_build_alone(e);
        self.decide(e, Decision::Constant(Constant::Boolean(answer)))
    }

    fn fold_membership(&self, name: ExprId, object: ExprId) -> Folded {
        let Folded { value, effects } = self.folded(name);
        let is_member = match value {
            Value::Known(name) => match self.evaluator.to_constant(name) {
                Constant::String(name) => self.has_member_in_every_run(object, name),
                _ => false,
            },
            Value::Unknown => false,
        };
        match is_member {
            true => {
                let effects = effects.min(Effects::MemberRead);
                Folded::new(Value::from(Constant::Boolean(true)), effects)
            }
            false => self.fold_operands(BinOp::In, name, object),
        }
    }

    fn fold_operands(&self, op: BinOp, left: ExprId, right: ExprId) -> Folded {
        let (left, right) = (self.folded(left), self.folded(right));
        let value = self.evaluator.binary(op, left.value, right.value);
        Folded::new(value, left.effects.min(right.effects))
    }

    fn fold_equality(
        &self,
        op: BinOp,
        left: ExprId,
        right: ExprId,
        answer_when_equal: bool,
    ) -> Folded {
        let is_only_one_nullish = matches!(
            (self.is_nullish(left), self.is_nullish(right)),
            (Some(true), Some(false)) | (Some(false), Some(true))
        );
        let is_truthy_either_way = |e: ExprId| {
            let kind = self.hir[self.hir.skip_type_assertions(e)].kind;
            matches!(kind, ExprKind::Binary { .. } | ExprKind::Cond { .. })
        };
        if !is_only_one_nullish
            || (!self.hir.compares_alone(op) && [left, right].into_iter().any(is_truthy_either_way))
        {
            return self.fold_operands(op, left, right);
        }
        let effects = self.folded(left).effects.min(self.folded(right).effects);
        Folded::new(Value::from(Constant::Boolean(!answer_when_equal)), effects)
    }

    pub(super) fn is_nullish(&self, e: ExprId) -> Option<bool> {
        match self.folded(e).value {
            Value::Known(value) => Some(self.evaluator.is_nullish(value)),
            Value::Unknown => self
                .conditions
                .get(&e)
                .is_some_and(|&it| it)
                .then_some(false),
        }
    }

    fn fold_logical(
        &mut self,
        e: ExprId,
        op: LogicalOperator,
        left: ExprId,
        right: ExprId,
    ) -> Folded {
        let is_decided_by_left = match op {
            LogicalOperator::And => self.condition(left).map(|is_truthy| !is_truthy),
            LogicalOperator::Or => self.condition(left),
            LogicalOperator::Nullish => {
                let is_nullish = self.is_nullish(left);
                let is_nullish = is_nullish.or_else(|| self.is_nullish_in_bun_run(left));
                is_nullish.map(|is_nullish| !is_nullish)
            }
        };
        match is_decided_by_left {
            Some(true) => {
                let is_excluded_by_bun_run = |folder: &Self| match op {
                    LogicalOperator::And | LogicalOperator::Or => {
                        folder.is_truthy_in_bun_run(left).is_some()
                    }
                    LogicalOperator::Nullish => folder.is_nullish_in_bun_run(left).is_some(),
                };
                if is_excluded_by_bun_run(self) {
                    self.stands_alone_in_bun_run.insert(left.idx());
                }
                self.exclude_operand(right, is_excluded_by_bun_run);
                self.copy_condition(e, left);
                self.folded(left)
            }
            Some(false) => {
                self.goes_on_to_the_right.push(e);
                let is_left_out_by_bun_run = match op {
                    LogicalOperator::And | LogicalOperator::Or => {
                        self.is_truthy_in_bun_run(left).is_some()
                            && self.tells_condition_without_effects(left)
                    }
                    LogicalOperator::Nullish => {
                        self.is_nullish_in_bun_run(left) == Some(true)
                            && self.is_literal_to_bun_run(left)
                    }
                };
                if is_left_out_by_bun_run {
                    self.stands_alone_in_bun_run.insert(right.idx());
                }
                self.copy_condition(e, right);
                let effects_of_left = self.effects_where_unused(left, |folder| match op {
                    LogicalOperator::And | LogicalOperator::Or => {
                        folder.tells_condition_without_effects(left)
                    }
                    LogicalOperator::Nullish => false,
                });
                let right = self.folded(right);
                Folded::new(right.value, effects_of_left.min(right.effects))
            }
            None => {
                let condition_where_left_is_result = match op {
                    LogicalOperator::And => Some(false),
                    LogicalOperator::Or => Some(true),
                    LogicalOperator::Nullish => None,
                };
                if let Some(is_truthy) = condition_where_left_is_result
                    && self.condition(right) == Some(is_truthy)
                {
                    self.conditions.insert(e, is_truthy);
                }
                Folded::UNKNOWN
            }
        }
    }

    pub(super) fn is_left_addend(&self, e: ExprId) -> bool {
        let parent = self.parent_expr(e).map(|parent| self.hir[parent].kind);
        matches!(parent, Some(ExprKind::Binary { op: BinOp::Add, left, .. }) if left == e)
    }

    fn fold_addition(&self, outermost: ExprId) -> Folded {
        if self.is_left_addend(outermost) {
            return Folded::UNKNOWN;
        }
        let addends = self.collect_addends(outermost);
        let is_text = |addend: &ExprId| matches!(self.folded(*addend).value, Value::Known(value) if self.evaluator.is_string(value));
        let first_text = addends.iter().position(is_text);
        let addends = addends.iter().enumerate().map(|(index, &addend)| {
            let stands_beside_text = first_text.is_some_and(|text| text < index || text == 1);
            match stands_beside_text.then(|| self.find_text_of_pattern(addend)) {
                Some(Some(text)) => Folded::new(text, Effects::None),
                _ => self.folded(addend),
            }
        });
        let effects = addends.clone().map(|addend| addend.effects).min();
        let values = addends.map(|addend| addend.value);
        let sum = match self.is_pattern_of_reg_exp(outermost) {
            true => {
                let max_bytes = self.evaluator.max_pattern_bytes();
                self.evaluator.add_all_within(max_bytes, values)
            }
            false => self.evaluator.add_all(values),
        };
        Folded::new(sum, effects.unwrap_or(Effects::Unknown))
    }

    fn is_pattern_of_reg_exp(&self, text: ExprId) -> bool {
        let hir = self.hir;
        let mut argument = text;
        let mut parent = self.parent_expr(argument);
        while let Some(cast) = parent.filter(|&it| hir.type_assertion_operand(it) == Some(argument))
        {
            argument = cast;
            parent = self.parent_expr(cast);
        }
        let Some(ExprKind::Call(call) | ExprKind::New(call)) = parent.map(|it| hir[it].kind) else {
            return false;
        };
        let call = hir[call];
        let callee = hir.skip_type_assertions(call.callee);
        hir.ids(call.args).next() == Some(argument)
            && matches!(hir[callee].kind, ExprKind::Ident(known::RegExp))
            && self.bound.static_binding(callee) == Some(Binding::Free)
    }

    fn fold_conditional(&mut self, e: ExprId, test: ExprId, branches: Branches) -> Folded {
        let Some(is_true) = self.condition(test) else {
            return Folded::UNKNOWN;
        };
        let Branches { yes, no } = branches;
        let (selected, excluded) = if is_true { (yes, no) } else { (no, yes) };
        self.exclude_operand(excluded, |folder| {
            folder.is_test_truthy_in_bun_run(test).is_some()
        });
        if self.is_test_truthy_in_bun_run(test).is_some() && self.leaves_out_known_test(test) {
            self.stands_alone_in_bun_run.insert(selected.idx());
        }
        self.copy_condition(e, selected);
        let effects_of_test =
            self.effects_where_unused(test, |folder| folder.leaves_out_known_test(test));
        let selected = self.folded(selected);
        Folded::new(selected.value, effects_of_test.min(selected.effects))
    }

    fn fold_template(&self, e: ExprId, exprs: IdList<ExprId>) -> Folded {
        let hir = self.hir;
        let mut values = Vec::with_capacity(exprs.len());
        let mut effects = Effects::None;
        for substitution in hir.ids(exprs) {
            let substitution = self.folded(substitution);
            if let Value::Unknown = substitution.value {
                return Folded::UNKNOWN;
            }
            values.push(substitution.value);
            effects = effects.min(substitution.effects);
        }
        let texts: Vec<Atom> = hir.ids(hir.template_texts(exprs)).collect();
        let joined = match self.is_pattern_of_reg_exp(e) {
            true => {
                let max_bytes = self.evaluator.max_pattern_bytes();
                self.evaluator
                    .concatenate_within(max_bytes, &texts, &values)
            }
            false => self.evaluator.concatenate(&texts, &values),
        };
        Folded::new(joined, effects)
    }

    fn fold_cast(&mut self, e: ExprId, operand: ExprId) -> Folded {
        if let Some(&state) = self.path_states.get(&operand) {
            self.path_states.insert(e, state);
        }
        self.copy_condition(e, operand);
        let folded = self.folded(operand);
        let is_type_test = !self.hir.is_js && matches!(self.hir[e].kind, ExprKind::As { .. });
        if is_type_test {
            return Folded::new(folded.value, folded.effects.min(Effects::TypeTest));
        }
        self.copy_loader_value(e, operand);
        if self.data_literals.contains(operand.idx()) {
            self.data_literals.insert(e.idx());
        }
        folded
    }
}
