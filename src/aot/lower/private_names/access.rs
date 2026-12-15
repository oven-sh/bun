use bun_sema::atom::{Atom, known};
use bun_sema::bind::{PrivateMembers, PrivateNameId};
use bun_sema::hir::{ClassId, ClassSide, ExprId, ExprKind, MemberId, UnOp};

use super::{PrivateBinding, PrivateHolder, StoredValue};
use crate::ir::generated::RuntimeErrorKind;
use crate::ir::{ClassSlot, Edge, LayoutId, TypeTable, ValueId};
use crate::lower::member::PropertyName;
use crate::lower::{FunctionLowering, call, class, convert, layouts};

impl StoredValue {
    pub(in crate::lower) fn of_name(binding: PrivateBinding, member: MemberId) -> StoredValue {
        StoredValue {
            class: binding.class,
            member,
            holder: binding.holder,
            written: None,
        }
    }

    fn written_as(self, name: PrivateNameId) -> StoredValue {
        StoredValue {
            written: Some(name),
            ..self
        }
    }
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    fn get_decorated_accessor_function(
        &mut self,
        class: ClassId,
        member: MemberId,
        name: Atom,
    ) -> ValueId {
        let pair = self.get_class_slot(class, ClassSlot::PrivateMethod(member));
        let key = self.file.name_key(name);
        self.emit_get(pair, PropertyName::Constant(key))
    }

    pub(super) fn emit_error(&mut self, error: RuntimeErrorKind) -> ValueId {
        self.emit_throw_runtime_error(error, None);
        self.builder.undefined()
    }

    fn emit_class_object_comparison(&mut self, class: ClassId, object: ValueId) -> ValueId {
        let class_object = self.get_class_slot(class, ClassSlot::ClassObject);
        self.builder.strict_eq(object, class_object)
    }

    fn emit_class_object_test(
        &mut self,
        class: ClassId,
        object: ValueId,
        error: RuntimeErrorKind,
        field: Option<PrivateNameId>,
    ) {
        let is_class_object = self.emit_class_object_comparison(class, object);
        let admitted = self.create_block();
        let rejected = self.create_block();
        self.builder
            .branch(is_class_object, Edge::to(admitted), Edge::to(rejected));
        self.continue_in(rejected);
        if let Some(name) = field {
            let split = self.split_on_type(object, TypeTable::NULLISH);
            self.builder.switch_to(split.taken);
            let key = self.file.shown_private_key(name);
            self.builder.prop_get(split.taken_value, key, false, false);
            self.builder.unreachable();
            self.builder.switch_to(split.not_taken);
        }
        self.emit_throw_runtime_error(error, None);
        self.continue_in(admitted);
    }

    fn get_token(&mut self, class: ClassId, layout: LayoutId) -> ValueId {
        let slot = self.file.token_slot(layout);
        self.get_class_slot(class, slot)
    }

    fn emit_admission(
        &mut self,
        class: ClassId,
        holder: PrivateHolder,
        object: ValueId,
        error: RuntimeErrorKind,
    ) {
        match holder {
            PrivateHolder::Instance { layout, field } => {
                let token = self.get_token(class, layout);
                self.builder.private_get(object, token, layout, field);
            }
            PrivateHolder::ClassObject => self.emit_class_object_test(class, object, error, None),
        }
    }

    fn get_defined_static_value(
        &mut self,
        stored: StoredValue,
        object: ValueId,
        error: RuntimeErrorKind,
    ) -> ValueId {
        self.emit_class_object_test(stored.class, object, error, stored.written);
        let slot = ClassSlot::StaticField(stored.member);
        let value = self.get_class_slot(stored.class, slot);
        let split = self.split_on_type(value, TypeTable::ABSENT);
        self.builder.switch_to(split.taken);
        self.emit_throw_runtime_error(error, None);
        self.builder.switch_to(split.not_taken);
        split.not_taken_value
    }

    pub(in crate::lower) fn emit_stored_read(
        &mut self,
        stored: StoredValue,
        object: ValueId,
    ) -> ValueId {
        match stored.holder {
            PrivateHolder::Instance { layout, field } => {
                let token = self.get_token(stored.class, layout);
                self.builder.private_get(object, token, layout, field)
            }
            PrivateHolder::ClassObject => {
                self.get_defined_static_value(stored, object, RuntimeErrorKind::InvalidPrivateRead)
            }
        }
    }

    pub(in crate::lower) fn emit_stored_write(
        &mut self,
        stored: StoredValue,
        object: ValueId,
        value: ValueId,
        source: Option<ExprId>,
    ) {
        match stored.holder {
            PrivateHolder::Instance { layout, field } => {
                let position = self.file.field_position(layout, field);
                let value = convert::convert(self, value, position, source);
                let token = self.get_token(stored.class, layout);
                self.builder
                    .private_set(object, token, layout, field, value);
            }
            PrivateHolder::ClassObject => {
                let error = RuntimeErrorKind::InvalidPrivateWrite;
                self.get_defined_static_value(stored, object, error);
                let position = class::static_field_position(self.file, stored.class, stored.member);
                let value = convert::convert(self, value, position, source);
                let slot = ClassSlot::StaticField(stored.member);
                self.set_class_slot(stored.class, slot, value);
            }
        }
    }

    pub(in crate::lower) fn emit_stored_definition(
        &mut self,
        stored: StoredValue,
        object: ValueId,
        value: ValueId,
    ) {
        match stored.holder {
            PrivateHolder::Instance { layout, field } => {
                let token = self.get_token(stored.class, layout);
                self.builder
                    .private_define(object, token, layout, field, value);
            }
            PrivateHolder::ClassObject => {
                let slot = ClassSlot::StaticField(stored.member);
                self.set_class_slot(stored.class, slot, value);
            }
        }
    }

    pub(in crate::lower) fn emit_name_get(
        &mut self,
        object: ValueId,
        name: PrivateNameId,
    ) -> ValueId {
        let binding = self.file.resolve_private_name(name);
        let PrivateBinding { class, holder, .. } = binding;
        match binding.members {
            PrivateMembers::AutoAccessor(member) if binding.is_decorated => {
                self.emit_admission(class, holder, object, RuntimeErrorKind::InvalidPrivateRead);
                let getter = self.get_decorated_accessor_function(class, member, known::get);
                call::emit_call(self, getter, Some(object), &[])
            }
            PrivateMembers::Field(member) | PrivateMembers::AutoAccessor(member) => {
                let stored = StoredValue::of_name(binding, member).written_as(name);
                self.emit_stored_read(stored, object)
            }
            PrivateMembers::Method(member) => {
                self.emit_admission(class, holder, object, RuntimeErrorKind::InvalidPrivateBrand);
                self.get_class_slot(class, ClassSlot::PrivateMethod(member))
            }
            PrivateMembers::Accessor { getter, .. } => {
                self.emit_admission(class, holder, object, RuntimeErrorKind::InvalidPrivateBrand);
                let Some(getter) = getter else {
                    return self.emit_error(RuntimeErrorKind::PrivateAccessorWithoutGetter);
                };
                let getter = self.get_class_slot(class, ClassSlot::PrivateMethod(getter));
                call::emit_call(self, getter, Some(object), &[])
            }
        }
    }

    // `C.#m(...)` is printed as a read of `call`, which fails ahead of the arguments.
    pub(in crate::lower) fn emit_test_of_decorated_method(
        &mut self,
        access: ExprId,
        method: ValueId,
    ) -> ValueId {
        let Some(name) = self.file.bound.private_name_of_reference(access) else {
            return method;
        };
        let binding = self.file.resolve_private_name(name);
        if !binding.is_decorated || !matches!(binding.members, PrivateMembers::Method(_)) {
            return method;
        }
        let split = self.split_on_type(method, TypeTable::NULLISH);
        self.builder.switch_to(split.taken);
        let key = self.file.name_key(known::call);
        self.builder.prop_get(split.taken_value, key, false, false);
        self.builder.unreachable();
        self.builder.switch_to(split.not_taken);
        split.not_taken_value
    }

    pub(in crate::lower) fn emit_name_set(
        &mut self,
        object: ValueId,
        name: PrivateNameId,
        value: ValueId,
        source: Option<ExprId>,
    ) {
        let binding = self.file.resolve_private_name(name);
        let PrivateBinding { class, holder, .. } = binding;
        match binding.members {
            PrivateMembers::AutoAccessor(member) if binding.is_decorated => {
                self.emit_admission(class, holder, object, RuntimeErrorKind::InvalidPrivateWrite);
                let setter = self.get_decorated_accessor_function(class, member, known::set);
                call::emit_call(self, setter, Some(object), &[value]);
            }
            PrivateMembers::Field(member) | PrivateMembers::AutoAccessor(member) => {
                let stored = StoredValue::of_name(binding, member).written_as(name);
                self.emit_stored_write(stored, object, value, source);
            }
            PrivateMembers::Method(_) => {
                self.emit_admission(class, holder, object, RuntimeErrorKind::InvalidPrivateBrand);
                self.emit_error(RuntimeErrorKind::PrivateMethodWrite);
            }
            PrivateMembers::Accessor { setter, .. } => {
                self.emit_admission(class, holder, object, RuntimeErrorKind::InvalidPrivateBrand);
                let Some(setter) = setter else {
                    self.emit_error(match self.is_increment_of_name(source, name) {
                        true => RuntimeErrorKind::PrivateAccessorWithoutGetter,
                        false => RuntimeErrorKind::PrivateAccessorWithoutSetter,
                    });
                    return;
                };
                let setter = self.get_class_slot(class, ClassSlot::PrivateMethod(setter));
                call::emit_call(self, setter, Some(object), &[value]);
            }
        }
    }

    fn is_increment_of_name(&self, source: Option<ExprId>, name: PrivateNameId) -> bool {
        let file = &*self.file;
        let Some(ExprKind::Unary { op, operand }) = source.map(|source| file.hir[source].kind)
        else {
            return false;
        };
        let updated = file.skip_type_syntax(operand);
        matches!(
            op,
            UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec
        ) && file.bound.private_name_of_reference(updated) == Some(name)
    }

    pub(in crate::lower) fn emit_name_test(
        &mut self,
        object: ValueId,
        name: PrivateNameId,
    ) -> ValueId {
        let binding = self.file.resolve_private_name(name);
        match binding.holder {
            PrivateHolder::Instance { layout, field } => {
                let token = self.get_token(binding.class, layout);
                self.builder.private_has(object, token, layout, field)
            }
            PrivateHolder::ClassObject => match binding.members {
                PrivateMembers::Field(member) => {
                    self.emit_static_field_test(name, binding.class, member, object)
                }
                PrivateMembers::AutoAccessor(member) if !binding.is_decorated => {
                    self.emit_static_field_test(name, binding.class, member, object)
                }
                _ => {
                    let error = RuntimeErrorKind::StaticPrivateInNotObject;
                    let checked = self.builder.require_object(object, error);
                    self.emit_class_object_comparison(binding.class, checked)
                }
            },
        }
    }

    fn emit_static_field_test(
        &mut self,
        name: PrivateNameId,
        class: ClassId,
        member: MemberId,
        object: ValueId,
    ) -> ValueId {
        let split = self.split_on_type(object, TypeTable::OBJECT);
        self.builder.switch_to(split.not_taken);
        let key = self.file.shown_private_key(name);
        self.builder.prop_has(split.not_taken_value, key);
        self.builder.unreachable();
        self.builder.switch_to(split.taken);
        let is_class_object = self.emit_class_object_comparison(class, split.taken_value);
        let result = self.builder.create_variable(None);
        let admitted = self.create_block();
        let join = self.create_block();
        self.builder.write_variable(result, is_class_object);
        self.builder
            .branch(is_class_object, Edge::to(admitted), Edge::to(join));
        self.continue_in(admitted);
        let value = self.get_class_slot(class, ClassSlot::StaticField(member));
        let is_absent = self.builder.type_test(value, TypeTable::ABSENT);
        let is_defined = self.builder.logical_not(is_absent);
        self.builder.write_variable(result, is_defined);
        self.jump(join);
        self.continue_in(join);
        self.builder.read_variable(result)
    }

    pub(crate) fn lower_private_in(&mut self, expression: ExprId) -> ValueId {
        let hir = self.file.hir;
        let ExprKind::Binary { left, right, .. } = hir[expression].kind else {
            debug_assert!(false, "a private `in` test is a Binary expression");
            return self.builder.undefined();
        };
        let object = self.lower_expression(right);
        match self.file.bound.private_name_of_reference(left) {
            Some(name) => self.emit_name_test(object, name),
            None => self.emit_error(RuntimeErrorKind::UnresolvableReference),
        }
    }

    pub(in crate::lower) fn emit_brand_definition(&mut self, class: ClassId, object: ValueId) {
        let mut names = self.file.bound.private_names_of_class(class);
        let fails_at_first_private_field = class::is_derived_class(self.file.hir, class)
            && !names.any(|(_, name)| {
                name.side == ClassSide::Instance
                    && !matches!(name.members, PrivateMembers::Field(_))
            });
        let layout = self.file.own_class_layout(class);
        self.emit_brand_of_layout(class, layout, object, fails_at_first_private_field);
        for first in class::list_more_private_names(self.file.hir, class) {
            let reference = self.file.own_class(class);
            let layout = self.file.layout_of_more_private_names(reference, first);
            self.emit_brand_of_layout(class, layout, object, fails_at_first_private_field);
        }
    }

    fn emit_brand_of_layout(
        &mut self,
        class: ClassId,
        layout: LayoutId,
        object: ValueId,
        fails_at_first_private_field: bool,
    ) {
        let brand = layouts::own_fields(self.file, layout).brand();
        let brand = brand.expect("a class with instance private state has a brand");
        let token = self.get_token(class, layout);
        if !fails_at_first_private_field {
            self.builder
                .private_define(object, token, layout, brand, token);
            return;
        }
        let has_brand = self.builder.private_has(object, token, layout, brand);
        let define = self.create_block();
        let join = self.create_block();
        self.builder
            .branch(has_brand, Edge::to(join), Edge::to(define));
        self.continue_in(define);
        self.builder
            .private_define(object, token, layout, brand, token);
        self.jump(join);
        self.continue_in(join);
    }

    pub(in crate::lower) fn emit_field_definition(
        &mut self,
        object: ValueId,
        name: PrivateNameId,
        value: ValueId,
    ) {
        let binding = self.file.resolve_private_name(name);
        match binding.members {
            PrivateMembers::Field(member) | PrivateMembers::AutoAccessor(member) => {
                let stored = StoredValue::of_name(binding, member);
                self.emit_stored_definition(stored, object, value);
            }
            PrivateMembers::Method(_) | PrivateMembers::Accessor { .. } => {
                debug_assert!(false, "only a field or an accessor field stores a value");
            }
        }
    }
}
