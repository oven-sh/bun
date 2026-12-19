use bun_sema::atom::{Atom, known};
use bun_sema::bind::{Binding, Decl, ScopeId};
use bun_sema::hir::{ClassId, ClassSide, MemberId, start_of};
use smallvec::SmallVec;

use super::members::ClassHead;
use super::{
    ClassEvaluation, ClassPlan, ClassTransform, constructor, fields, has_instance_brand,
    list_more_private_names,
};
use crate::ir::generated::MethodKind;
use crate::ir::{ClassSlot, StringId, ValueId};
use crate::lower::decorators::StandardDecorationResult;
use crate::lower::member::{GivenName, PropertyName};
use crate::lower::{FileLowering, FunctionLowering, layouts, scope};

impl FunctionLowering<'_, '_, '_, '_, '_> {
    pub(crate) fn lower_class_expression(
        &mut self,
        class: ClassId,
        name: Option<GivenName>,
    ) -> ValueId {
        self.evaluate_class(class, name, None)
    }

    pub(crate) fn lower_class_declaration(&mut self, class: ClassId) {
        let binding = Binding::Symbol(self.file.bound.declared_symbol(Decl::Class(class)));
        let name = self.file.hir[class].name;
        if name.is_some() {
            self.evaluate_class(class, None, Some((binding, name)));
            return;
        }
        let default_name = self.file.default_export_name().map(|name| {
            let key = self.file.text_key(name);
            PropertyName::Constant(key).into()
        });
        self.evaluate_class(class, default_name, Some((binding, known::default)));
    }

    fn enter_class_scopes(&mut self, class: ClassId) -> (Option<ScopeId>, ScopeId) {
        let bound = self.file.bound;
        let class_scope = bound.class_scope[class.idx()];
        let inner = bound.inner_class_symbol(class).some();
        let name_scope = inner.map(|inner| bound.symbol_scope(inner));
        let name_scope = name_scope.filter(|&scope| scope != class_scope);
        if let Some(scope) = name_scope {
            self.enter_scope(scope);
        }
        self.enter_scope(class_scope);
        (name_scope, class_scope)
    }

    fn leave_class_scopes(&mut self, (name_scope, class_scope): (Option<ScopeId>, ScopeId)) {
        self.leave_scope(class_scope);
        if let Some(scope) = name_scope {
            self.leave_scope(scope);
        }
    }

    fn resolve_heritage(&mut self, class: ClassId) -> Option<(ValueId, ValueId)> {
        let hir = self.file.hir;
        let extends = hir[class].extends.some()?;
        let value = self.lower_expression(extends);
        self.set_position(start_of(hir, extends));
        Some((value, self.builder.resolve_heritage(value)))
    }

    pub(crate) fn lower_checks_of_left_out_class(&mut self, class: ClassId) {
        let (hir, file) = (self.file.hir, self.file.file);
        let left_out = self.file.inputs.library_functions.left_out_declarations();
        let checks_heritage = left_out.is_heritage_check_kept(file, class);
        let members = hir[class].members.iter();
        let converted: SmallVec<[MemberId; 2]> = members
            .filter(|&member| left_out.is_key_conversion_kept(file, member))
            .collect();
        if !checks_heritage && converted.is_empty() {
            return;
        }
        let scopes = self.enter_class_scopes(class);
        if checks_heritage {
            self.resolve_heritage(class);
        }
        for member in converted {
            self.lower_property_name(hir.runtime_member_key(member));
        }
        self.leave_class_scopes(scopes);
    }

    fn evaluate_class(
        &mut self,
        class: ClassId,
        name: Option<GivenName>,
        outer: Option<(Binding, Atom)>,
    ) -> ValueId {
        let (hir, bound) = (self.file.hir, self.file.bound);
        let node = hir[class];
        let plan = self.file.class_plan(class);
        let has_class_decorators = self.file.has_standard_class_decorators(class);
        let class_decorators =
            has_class_decorators.then(|| self.emit_decorator_array(node.modifiers));

        let inner = bound.inner_class_symbol(class).some();
        let scopes = self.enter_class_scopes(class);
        let heritage = self.resolve_heritage(class);
        if has_instance_brand(hir, bound, class) {
            let layout = self.file.own_class_layout(class);
            self.set_position(node.start);
            let token = self.builder.new_class_token(layout);
            self.set_class_slot(class, ClassSlot::ClassToken, token);
            for first in list_more_private_names(hir, class) {
                let reference = self.file.own_class(class);
                let layout = self.file.layout_of_more_private_names(reference, first);
                let token = self.builder.new_class_token(layout);
                self.set_class_slot(class, ClassSlot::TokenOfMorePrivateNames(first), token);
            }
        }

        let own_name = self.file.shows_own_class_name(class).then(|| {
            let binding = self.file.class_binding(class);
            self.file.name_given_by_binding(binding, node.name)
        });
        let name = match has_class_decorators {
            true => own_name
                .or(name)
                .map(|given| self.file.name_as_written(given)),
            false => own_name.or(name),
        };
        let head = self.emit_class_head(class, &plan, name, heritage);
        let values = self.define_members(head, &plan);
        self.set_position(node.start);
        let class_object = self.builder.finish_class(head.value, head.layout);
        let own = inner.and_then(|inner| bound.own_binding_of_decorated_class(inner));
        let is_legacy = plan.transform == ClassTransform::Legacy;
        debug_assert!(inner.is_none() || is_legacy || own.is_some() == has_class_decorators);
        if let Some(own) = own.or(inner) {
            scope::initialize_binding(self, Binding::Symbol(own), node.name, class_object);
        }
        let inner = own.and(inner).map(Binding::Symbol);

        let static_name = self.file.find_static_name(name);
        let evaluation = ClassEvaluation {
            class,
            layout: head.layout,
            class_object,
            heritage: heritage.map(|(value, _)| value),
            name: static_name.unwrap_or_else(|| self.file.intern_bytes(b"")),
            class_decorators,
            member_decorators: values.decorators,
            member_names: values.names,
            unconverted_keys: values.unconverted_keys,
        };
        let decoration = match plan.transform {
            ClassTransform::Standard => self.emit_standard_decorations(&plan, &evaluation),
            ClassTransform::None | ClassTransform::Legacy => StandardDecorationResult::default(),
        };
        self.set_position(node.start);
        if let Some(inner) = inner {
            let decorated = decoration.decorated_class.unwrap_or(class_object);
            scope::initialize_binding(self, inner, node.name, decorated);
        }
        if !plan.static_elements.is_empty() {
            let initializer = fields::declare_initializer(self.file, class, ClassSide::Static);
            self.set_position(node.text_start);
            self.emit_call_on(initializer, class_object);
            self.set_position(node.start);
        }
        let value = self.emit_class_result(&plan, &evaluation, decoration, outer);
        if let (Some(inner), true) = (inner, is_legacy) {
            scope::initialize_binding(self, inner, node.name, value);
        }

        self.leave_class_scopes(scopes);
        value
    }

    fn emit_class_head(
        &mut self,
        class: ClassId,
        plan: &ClassPlan,
        name: Option<GivenName>,
        heritage: Option<(ValueId, ValueId)>,
    ) -> ClassHead {
        let static_name = self.file.find_static_name(name);
        let is_under_computed_key = name.is_some_and(|given| given.is_under_computed_key);
        let constructor = constructor::declare_constructor(
            self.file,
            class,
            plan,
            static_name,
            is_under_computed_key,
        );
        let layout = match self.file.is_class_of_other_part(class) {
            true => self.file.request_class(class),
            false => layouts::define_class_layout(self.file, class, Some(constructor)),
        };

        self.set_position(self.file.hir[class].start);
        let closure = self.emit_closure(constructor, None);
        if let (Some(given), None) = (name, static_name)
            && self.file.names_functions_by_keys()
        {
            let key = self.emit_name_value(given.name);
            self.builder
                .set_function_name(closure, key, MethodKind::Method);
        }
        let (parent, prototype_parent) = heritage.unzip();
        let value = self
            .builder
            .new_class(layout, closure, parent, prototype_parent);
        self.set_class_slot(class, ClassSlot::ClassObject, value);
        ClassHead {
            class,
            layout,
            value,
        }
    }

    fn emit_class_result(
        &mut self,
        plan: &ClassPlan,
        evaluation: &ClassEvaluation,
        decoration: StandardDecorationResult,
        outer: Option<(Binding, Atom)>,
    ) -> ValueId {
        let value = decoration
            .decorated_class
            .unwrap_or(evaluation.class_object);
        if let Some((binding, name)) = outer {
            scope::initialize_binding(self, binding, name, value);
        }
        match plan.transform {
            ClassTransform::None => value,
            ClassTransform::Standard => {
                if let Some(initializers) = decoration.class_initializers {
                    self.emit_initializer_run(initializers, value);
                }
                if plan.initializer_list_count > 0 {
                    self.drop_empty_initializer_lists(evaluation.class);
                }
                value
            }
            ClassTransform::Legacy => {
                for &element in &plan.elements_behind_class {
                    self.emit_class_element(evaluation.class, element, evaluation.class_object);
                }
                let decorated = self.apply_legacy_decorators(plan, evaluation);
                if let (Some(decorated), Some((binding, name))) = (decorated, outer) {
                    scope::set_binding(self, binding, name, decorated);
                }
                decorated.unwrap_or(value)
            }
        }
    }
}

impl FileLowering<'_, '_, '_, '_> {
    fn find_static_name(&self, name: Option<GivenName>) -> Option<StringId> {
        match name.map(|given| given.name) {
            Some(PropertyName::Constant(key)) => self.find_key_text(key),
            Some(PropertyName::Computed(_)) | None => None,
        }
    }
}
