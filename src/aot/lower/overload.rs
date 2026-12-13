//! Python objects overload operators. A program with Python is lowered twice: first it asks at every operator, then only
//! where the engine has found that such an object can arrive. The sites are those of `Py::operatorAt` and `Py::subscriptAt`.

use bun_sema::atom::known;
use bun_sema::hir::{BinOp, Call, ClassId, ExprId, ExprKind, UnOp};
use smallvec::{SmallVec, smallvec};

use super::class::decorators_of;
use super::condition::Split;
use super::expression::{find_constant, find_constant_outside_dead_zone};
use super::member::PropertyName;
use super::{FileLowering, FunctionLowering, SourceKind};
use crate::builtins::table::{self, RuntimeFunctionRole};
use crate::ir::generated::{
    ECMAMode, Function, OverloadRecord, OverloadedOperator as Operator, UseOfOperator as Use,
};
use crate::ir::{BlockId, Edge, TypeId, TypeTable, ValueId};

#[derive(Default)]
pub enum Overloads {
    #[default]
    Nowhere,
    Everywhere,
    /// Sorted.
    At(Vec<(u32, u32)>),
}

impl Overloads {
    pub(crate) fn found(records: &[OverloadRecord]) -> Overloads {
        let mut places: Vec<(u32, u32)> = records.iter().map(|it| (it.file, it.place)).collect();
        places.sort_unstable();
        Overloads::At(places)
    }
}

#[derive(Copy, Clone)]
pub(in crate::lower) enum Site {
    Result(ExprId),
    Test(ExprId),
    Store(ExprId),
    Conversion(ExprId),
    ReadByPattern(u32),
    KeyOfPattern(u32),
    Decorator(ExprId),
    Definition(ClassId),
}

impl Site {
    fn place(self) -> u32 {
        let (number, role) = match self {
            Site::Result(expression) => (expression.0, 0),
            Site::Test(expression) => (expression.0, 1),
            Site::Store(expression) => (expression.0, 2),
            Site::Conversion(expression) => (expression.0, 3),
            Site::ReadByPattern(position) => (position, 4),
            Site::KeyOfPattern(position) => (position, 5),
            Site::Decorator(expression) => (expression.0, 6),
            Site::Definition(class) => (class.0, 7),
        };
        number << 3 | role
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(in crate::lower) enum Expects {
    NoPython,
    Overloads,
    /// How a built-in function is written does not show.
    FlagsToBeTested,
    AnswersToBeTested,
}

fn operator_of(op: BinOp) -> Option<Operator> {
    Some(match op {
        BinOp::Add => Operator::Add,
        BinOp::Sub => Operator::Subtract,
        BinOp::Mul => Operator::Multiply,
        BinOp::Div => Operator::Divide,
        BinOp::Rem => Operator::Remainder,
        BinOp::Pow => Operator::Power,
        BinOp::Shl => Operator::LeftShift,
        BinOp::Shr => Operator::RightShift,
        BinOp::BitAnd => Operator::And,
        BinOp::BitOr => Operator::Or,
        BinOp::BitXor => Operator::Xor,
        BinOp::Lt => Operator::Less,
        BinOp::Le => Operator::LessEq,
        BinOp::Gt => Operator::Greater,
        BinOp::Ge => Operator::GreaterEq,
        BinOp::EqEq => Operator::Equal,
        BinOp::NotEq => Operator::NotEqual,
        _ => return None,
    })
}

impl FileLowering<'_, '_, '_, '_> {
    fn number_for_overloads(&self) -> u32 {
        (self.file.idx() as u32) << 1 | u32::from(self.source == SourceKind::Program)
    }

    pub(in crate::lower) fn is_overloaded(&self, site: Site) -> bool {
        match self.inputs.overloads {
            Overloads::Nowhere => false,
            Overloads::Everywhere => true,
            Overloads::At(places) => {
                let place = (self.number_for_overloads(), site.place());
                places.binary_search(&place).is_ok()
            }
        }
    }

    pub(in crate::lower) fn may_decorate_late(&self, class: ClassId) -> bool {
        let mut decorators = decorators_of(self.hir, self.hir[class].modifiers);
        decorators.any(|it| self.is_overloaded(Site::Decorator(it)))
    }

    pub(in crate::lower) fn gives_result_of_overload(&self, expression: ExprId) -> bool {
        self.source == SourceKind::Program && self.is_overloaded(Site::Result(expression))
    }

    pub(in crate::lower) fn what_function_expects(&self, header: &Function) -> Expects {
        let enclosing = header.enclosing_runtime_function;
        let role = (enclosing.and_then(table::runtime_function)).map(|it| it.role);
        match (self.inputs.overloads, role) {
            (Overloads::Nowhere, _) | (_, Some(RuntimeFunctionRole::Model)) => Expects::NoPython,
            (_, None) if self.source == SourceKind::Program => Expects::Overloads,
            (_, None | Some(RuntimeFunctionRole::HostBuiltin)) => Expects::FlagsToBeTested,
            _ => Expects::AnswersToBeTested,
        }
    }

    /// It makes a difference then how often, and in which way, the parts of a condition are tested.
    pub(in crate::lower) fn has_overloaded_test(&self, expression: ExprId) -> bool {
        if matches!(self.inputs.overloads, Overloads::Nowhere) {
            return false;
        }
        let mut pending: SmallVec<[ExprId; 8]> = smallvec![expression];
        while let Some(part) = pending.pop() {
            let part = self.skip_type_syntax(part);
            if self.is_overloaded(Site::Test(part)) {
                return true;
            }
            match self.hir[part].kind {
                ExprKind::Unary {
                    op: UnOp::Not,
                    operand,
                } => pending.push(operand),
                ExprKind::Binary {
                    op: BinOp::Comma | BinOp::And | BinOp::Or | BinOp::Nullish,
                    left,
                    right,
                } => pending.extend([left, right]),
                ExprKind::Cond { branches, .. } => {
                    let branches = self.hir.branches(branches);
                    pending.extend([branches.yes, branches.no]);
                }
                _ => {}
            }
        }
        false
    }
}

#[derive(Copy, Clone)]
pub(in crate::lower) struct Overload {
    site: Site,
    operator: Operator,
    used_as: Use,
    left: ValueId,
    right: ValueId,
    stored: Option<ValueId>,
    mode: ECMAMode,
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    fn overload(
        &self,
        site: Site,
        operator: Operator,
        used_as: Use,
        left: ValueId,
        right: ValueId,
    ) -> Option<Overload> {
        let is_plain = self.builder.is_primitive(left) && self.builder.is_primitive(right);
        (!is_plain).then_some(Overload {
            site,
            operator,
            used_as,
            left,
            right,
            stored: None,
            mode: self.mode(),
        })
    }

    pub(in crate::lower) fn asks_for_overload(&self, site: Site) -> bool {
        self.expects == Expects::Overloads && self.file.is_overloaded(site)
    }

    pub(in crate::lower) fn overload_of_binary(
        &self,
        expression: ExprId,
        op: BinOp,
        mut operands: [ValueId; 2],
        is_condition: bool,
    ) -> Option<Overload> {
        let site = Site::Result(expression);
        let operator = operator_of(op).filter(|_| self.file.is_overloaded(site))?;
        let is_equality = matches!(operator, Operator::Equal | Operator::NotEqual);
        let is_variable = |operand: ExprId| find_constant(self.file, operand).is_none();
        let used_as = match (self.expects, self.file.hir[expression].kind) {
            (Expects::Overloads, ExprKind::Assign { .. }) => Use::Assigns,
            (Expects::Overloads, _) if is_condition => Use::NeedsBoolean,
            (Expects::Overloads, _) => Use::AsItIs,
            (Expects::FlagsToBeTested, ExprKind::Binary { left, right, .. })
                if is_equality && is_variable(left) && is_variable(right) =>
            {
                Use::NeedsBoolean
            }
            _ => return None,
        };
        if is_equality && self.builder.is_primitive(operands[0]) {
            operands.reverse();
        }
        self.overload(site, operator, used_as, operands[0], operands[1])
    }

    pub(in crate::lower) fn overload_of_nullish_test(
        &mut self,
        expression: ExprId,
        value: ValueId,
        tested: TypeId,
        is_condition: bool,
    ) -> Option<Overload> {
        let ExprKind::Binary { op, .. } = self.file.hir[expression].kind else {
            return None;
        };
        if tested != TypeTable::NULLISH || !self.asks_for_overload(Site::Result(expression)) {
            return None;
        }
        let null = self.builder.null();
        self.overload_of_binary(expression, op, [value, null], is_condition)
    }

    pub(in crate::lower) fn tell_base_class(&mut self, class: ClassId, value: ValueId) {
        let site = Site::Definition(class);
        if self.file.source == SourceKind::Program && self.file.is_overloaded(site) {
            let overload = self.overload(site, Operator::No, Use::AsItIs, value, value);
            self.unless_overloaded(overload, |_| value);
        }
    }

    pub(in crate::lower) fn lower_decorator(&mut self, decorator: ExprId) -> ValueId {
        let (site, value) = (Site::Decorator(decorator), self.lower_expression(decorator));
        let overload = self.overload(site, Operator::No, Use::Assigns, value, value);
        let overload = overload.filter(|_| self.file.is_overloaded(site));
        self.unless_overloaded(overload, |_| value)
    }

    pub(in crate::lower) fn overload_of_unary(
        &self,
        site: Site,
        operator: Operator,
        operand: ValueId,
    ) -> Option<Overload> {
        if !self.asks_for_overload(site) {
            return None;
        }
        self.overload(site, operator, Use::AsItIs, operand, operand)
    }

    pub(in crate::lower) fn overload_of_test(
        &self,
        tested: ExprId,
        value: ValueId,
    ) -> Option<Overload> {
        let tested = self.file.skip_type_syntax(tested);
        let site = Site::Test(tested);
        let used_as = match (self.expects, self.file.hir[tested].kind) {
            (Expects::NoPython, _) => return None,
            _ if !self.file.is_overloaded(site) => return None,
            (Expects::FlagsToBeTested, _)
            | (
                Expects::AnswersToBeTested,
                ExprKind::Dot {
                    name: known::done, ..
                },
            ) => Use::IsFlag,
            _ => Use::NeedsBoolean,
        };
        self.overload(site, Operator::Test, used_as, value, value)
    }

    pub(in crate::lower) fn overload_of_test_by_helper(
        &self,
        site: Site,
        value: ValueId,
    ) -> Option<Overload> {
        let overload = self.overload(site, Operator::Test, Use::NeedsBoolean, value, value);
        overload.filter(|_| self.asks_for_overload(site))
    }

    pub(in crate::lower) fn emit_test_by_helper(&mut self, site: Site, value: ValueId) -> ValueId {
        let overload = self.overload_of_test_by_helper(site, value);
        self.unless_overloaded(overload, |it| it.builder.to_boolean(value))
    }

    pub(in crate::lower) fn lower_call_of_boolean(
        &mut self,
        call: ExprId,
        site: Call,
    ) -> Option<ValueId> {
        let hir = self.file.hir;
        let mut arguments = hir.ids(site.args);
        let (Some(argument), None) = (arguments.next(), arguments.next()) else {
            return None;
        };
        if self.expects == Expects::NoPython || matches!(hir[argument].kind, ExprKind::Spread(_)) {
            return None;
        }
        let value = self.lower_expression(argument);
        self.set_position(self.file.call_position(site));
        let site = Site::Conversion(call);
        let overload = self.overload(site, Operator::Test, Use::NeedsBoolean, value, value);
        let overload = overload.filter(|_| self.file.is_overloaded(site));
        Some(self.unless_overloaded(overload, |it| it.builder.to_boolean(value)))
    }

    /// `key`: what `name` was made of.
    pub(in crate::lower) fn overload_of_subscript(
        &mut self,
        site: Site,
        operator: Operator,
        object: ValueId,
        name: PropertyName,
        key: Option<ExprId>,
    ) -> Option<Overload> {
        if !self.asks_for_overload(site) {
            return None;
        }
        let constant = key.and_then(|key| {
            (self.file.find_constant_in_brackets(key))
                .or_else(|| find_constant_outside_dead_zone(self.file, key))
        });
        let key = match (constant, name) {
            (Some(constant), _) => self.emit_constant(constant),
            (None, PropertyName::Computed(key)) => key,
            (None, PropertyName::Constant(key)) => {
                let text = self.file.find_key_text(key)?;
                self.builder.string(text)
            }
        };
        let overload = self.overload(site, operator, Use::AsItIs, object, key);
        overload.filter(|_| !self.builder.is_primitive(object))
    }

    pub(in crate::lower) fn overload_of_member(
        &mut self,
        access: ExprId,
        operator: Operator,
        object: ValueId,
        name: PropertyName,
        stored: Option<ValueId>,
    ) -> Option<Overload> {
        let key = match self.file.hir[access].kind {
            ExprKind::Index { index, .. } => Some(index),
            _ if self.file.hir.is_written_in_brackets(access) => None,
            _ => return None,
        };
        let site = match stored {
            Some(_) => Site::Store(access),
            None => Site::Result(access),
        };
        let overload = self.overload_of_subscript(site, operator, object, name, key)?;
        Some(Overload { stored, ..overload })
    }

    pub(in crate::lower) fn overload_of_store_by_helper(
        &mut self,
        call: ExprId,
        object: ValueId,
        name: PropertyName,
        value: ValueId,
        mode: ECMAMode,
    ) -> Option<Overload> {
        let (site, stored) = (Site::Store(call), Some(value));
        let overload = self.overload_of_subscript(site, Operator::SetItem, object, name, None)?;
        Some(Overload {
            stored,
            mode,
            ..overload
        })
    }

    /// Goes on where nothing is overloaded.
    fn branch_to_overload(&mut self, overload: Overload) -> BlockId {
        let Overload { left, right, .. } = overload;
        let test = (self.builder).may_overload(left, right, overload.operator, overload.used_as);
        let overloaded = self.create_unlikely_block();
        let plain = self.create_block();
        (self.builder).branch(test, Edge::to(overloaded), Edge::to(plain));
        self.builder.seal(overloaded);
        self.continue_in(plain);
        overloaded
    }

    fn emit_overloader(&mut self, overload: Overload) -> ValueId {
        let (file, place) = (self.file.number_for_overloads(), overload.site.place());
        let Overload { left, right, .. } = overload;
        (self.builder).overloader(
            left,
            right,
            overload.operator,
            overload.used_as,
            file,
            place,
        )
    }

    pub(in crate::lower) fn leave_if_overloaded(
        &mut self,
        overload: Option<Overload>,
        as_written: BlockId,
    ) {
        let Some(overload) = overload else {
            return;
        };
        let overloaded = self.branch_to_overload(overload);
        let plain = self.builder.current_block();
        self.builder.switch_to(overloaded);
        self.emit_overloader(overload);
        self.jump(as_written);
        self.builder.switch_to(plain);
    }

    /// The answer, and the left operand.
    fn call_overload(&mut self, overload: Overload) -> (ValueId, ValueId) {
        let Overload {
            operator,
            used_as,
            mut left,
            mut right,
            ..
        } = overload;
        let is_subscript = (Operator::ToKey..=Operator::Contains).contains(&operator);
        let callee = self.emit_overloader(overload);
        let is_equality = matches!(operator, Operator::Equal | Operator::NotEqual);
        let has_one_operand = matches!(operator, Operator::Test | Operator::No);
        if has_one_operand || is_subscript || (is_equality && self.builder.is_primitive(right)) {
            left = self.builder.overloading(left, callee);
        }
        if has_one_operand {
            right = left;
            if used_as == Use::IsFlag {
                return (self.builder.boolean(false), left);
            }
        }
        let is_strict = overload.mode == ECMAMode::Strict;
        let bits = operator.to_wire() | used_as.to_wire() << 8 | u32::from(is_strict) << 16;
        let bits = self.builder.integer(i64::from(bits));
        let mut arguments: SmallVec<[ValueId; 4]> = smallvec![bits, left, right];
        arguments.extend(overload.stored);
        let answer = self.builder.call(
            callee, None, &arguments, None, None, None, None, None, false, false,
        );
        let is_boolean = used_as >= Use::NeedsBoolean
            || (Operator::SetItem..=Operator::Contains).contains(&operator);
        match is_boolean {
            true => (self.builder.to_boolean(answer), left),
            false => (answer, left),
        }
    }

    pub(in crate::lower) fn unless_overloaded(
        &mut self,
        overload: Option<Overload>,
        plain: impl FnOnce(&mut Self) -> ValueId,
    ) -> ValueId {
        let Some(overload) = overload else {
            return plain(self);
        };
        let result = self.builder.create_variable(None);
        let join = self.create_block();
        let overloaded = self.branch_to_overload(overload);
        let value = plain(self);
        self.builder.write_variable(result, value);
        self.jump(join);
        self.builder.switch_to(overloaded);
        let (answer, _) = self.call_overload(overload);
        self.builder.write_variable(result, answer);
        self.jump(join);
        self.continue_in(join);
        self.builder.read_variable(result)
    }

    pub(in crate::lower) fn jump_if_overloaded(
        &mut self,
        overload: Option<Overload>,
        if_true: BlockId,
        if_false: BlockId,
    ) {
        let Some(overload) = overload else {
            return;
        };
        let overloaded = self.branch_to_overload(overload);
        let plain = self.builder.current_block();
        self.builder.switch_to(overloaded);
        let (answer, _) = self.call_overload(overload);
        (self.builder).branch(answer, Edge::to(if_true), Edge::to(if_false));
        self.builder.switch_to(plain);
    }

    pub(in crate::lower) fn split_on_truth_of(&mut self, tested: ExprId, value: ValueId) -> Split {
        let Some(overload) = self.overload_of_test(tested, value) else {
            return self.split_on_truthiness(value);
        };
        let left = self.builder.create_variable(None);
        let [taken, not_taken] = [(); 2].map(|()| self.create_block());
        let overloaded = self.branch_to_overload(overload);
        let plain = self.split_on_truthiness(value);
        for (block, value, join) in [
            (plain.taken, plain.taken_value, taken),
            (plain.not_taken, plain.not_taken_value, not_taken),
        ] {
            self.builder.switch_to(block);
            self.builder.write_variable(left, value);
            self.jump(join);
        }
        self.builder.switch_to(overloaded);
        let (answer, object) = self.call_overload(overload);
        self.builder.write_variable(left, object);
        (self.builder).branch(answer, Edge::to(taken), Edge::to(not_taken));
        let [taken_value, not_taken_value] = [taken, not_taken].map(|join| {
            self.continue_in(join);
            self.builder.read_variable(left)
        });
        Split {
            taken,
            taken_value,
            not_taken,
            not_taken_value,
        }
    }

    /// The value in front of the step, and the one behind it.
    pub(in crate::lower) fn emit_step(
        &mut self,
        update: ExprId,
        mut old: ValueId,
        is_increment: bool,
        is_old_kept: bool,
    ) -> (ValueId, ValueId) {
        if is_old_kept {
            let site = Site::Conversion(update);
            let overload = self.overload_of_unary(site, Operator::ToNumeric, old);
            old = self.unless_overloaded(overload, |it| it.builder.to_numeric(old));
        }
        let operator = match is_increment {
            true => Operator::Increment,
            false => Operator::Decrement,
        };
        let overload = self.overload_of_unary(Site::Result(update), operator, old);
        let updated = self.unless_overloaded(overload, |it| match is_increment {
            true => it.builder.increment(old),
            false => it.builder.decrement(old),
        });
        (old, updated)
    }
}
