use bun_sema::bind::Binding;
use bun_sema::hir::{ExprId, ExprKind, PatId, PatKind, PropKey};
use smallvec::SmallVec;

use super::view::{NodeShape, PatternProperty};
use super::{DefaultHolder, PatternNode};
use crate::builtins::table::BuiltinId;
use crate::ir::generated::RuntimeErrorKind;
use crate::ir::{LayoutId, ValueId};
use crate::lower::exact_types::Located;
use crate::lower::member::PropertyName;
use crate::lower::{CheckerTypeId, FunctionLowering};
use crate::modules::ModuleRef;

impl FunctionLowering<'_, '_, '_, '_, '_> {
    fn check_destructured_value(
        &mut self,
        properties: &[PatternProperty],
        value: ValueId,
    ) -> ValueId {
        let error_name = self.file.nullish_error_name(properties);
        let error_name = error_name.map(|name| self.file.intern_atom(name));
        let nullish = self.create_block();
        let object = self.branch_if_nullish(value, nullish);
        let resume = self.builder.current_block();
        self.continue_in(nullish);
        let position = self.position();
        self.set_position(self.destructured_position.unwrap_or(position));
        self.emit_throw_runtime_error(RuntimeErrorKind::NotDestructurable, error_name);
        self.set_position(position);
        self.builder.switch_to(resume);
        object
    }

    /// `source` stands for a module, and the pattern reads names from it. A variable that holds the module may hold nothing yet.
    pub(in crate::lower) fn lower_destructured_module(
        &mut self,
        pattern: PatId,
        source: ExprId,
    ) -> ValueId {
        let root = self.file.skip_type_syntax(source);
        if !matches!(self.file.hir[root].kind, ExprKind::Ident(_)) {
            return self.lower_expression(source);
        }
        let Some(holder) = self.lower_root(root) else {
            return self.builder.undefined();
        };
        let properties = self.file.pattern_properties(PatternNode::Binding(pattern));
        let position = self.file.destructured_position(source);
        let outer = core::mem::replace(&mut self.destructured_position, position);
        self.set_position(self.file.hir[pattern].pos);
        let value = self.check_destructured_value(&properties, holder.value);
        self.destructured_position = outer;
        value
    }

    /// `ty` is the type of `object`, in a program that has `Exact` types.
    fn locate_value_under(
        &mut self,
        property: &PatternProperty,
        object: ValueId,
        ty: Option<CheckerTypeId>,
        within: Option<&Located>,
    ) -> Option<Located> {
        let PropKey::Name(key) = property.key else {
            return None;
        };
        if let Some(within) = within {
            return within.under(key);
        }
        if let PatternNode::Binding(inner) = property.target
            && let Some(located) =
                self.locate_for_pattern(object, ty?, key, inner, property.default.is_some())
        {
            return Some(located);
        }
        (self.file).refuse_value_in_pattern(ty?, &|name| name == key, property.position);
        None
    }

    fn destructure_located(&mut self, node: PatternNode, value: ValueId, at: &Located) {
        if self.enter_pattern(node) {
            self.destructure_object(node, value, None, Some(at));
            self.leave_nesting();
        }
    }

    pub(in crate::lower) fn bind_located_pattern(
        &mut self,
        pattern: PatId,
        value: ValueId,
        at: &Located,
        source: ExprId,
    ) {
        let position = self.file.destructured_position(source);
        let outer = core::mem::replace(&mut self.destructured_position, position);
        self.destructure_located(PatternNode::Binding(pattern), value, at);
        self.destructured_position = outer;
    }

    /// Where `within` is embedded, nothing is read from `value`.
    pub(super) fn destructure_object(
        &mut self,
        node: PatternNode,
        value: ValueId,
        source: Option<ExprId>,
        within: Option<&Located>,
    ) {
        let ty = match node {
            _ if !self.file.has_exact_types() => None,
            PatternNode::Binding(pattern) => self.file.queries.binding_type(pattern).ok(),
            PatternNode::Assignment(_) => {
                source.and_then(|it| self.file.queries.expression_type(it).ok())
            }
        };
        let properties = self.file.pattern_properties(node);
        let object = self.check_destructured_value(&properties, value);
        let has_rest = properties.iter().any(|property| property.is_rest);
        let mut read_names: SmallVec<[PropertyName; 8]> = SmallVec::new();
        for property in &properties {
            self.set_position(property.position);
            if property.is_rest {
                if let Some(ty) = ty {
                    let is_left = |name| {
                        !properties.iter().any(|it| {
                            !it.is_rest && matches!(it.key, PropKey::Name(key) if key == name)
                        })
                    };
                    (self.file).refuse_value_in_pattern(ty, &is_left, property.position);
                }
                let prepared = self.prepare_target(property.target);
                let position = self.file.node_position(node);
                self.set_position(position);
                let layout = self.find_rest_layout(property.target);
                let copy = self.emit_object_rest(object, &read_names, layout);
                self.finish_target(property.target, prepared, copy);
                continue;
            }
            let name = match property.key {
                PropKey::Computed(key) => {
                    let name = self.lower_computed_name_read_by_pattern(key);
                    self.report_destructuring_after(key);
                    name
                }
                PropKey::None | PropKey::Name(_) | PropKey::Private(_) => {
                    let Some(name) = self.file.property_name(property) else {
                        continue;
                    };
                    PropertyName::Constant(self.file.name_key(name))
                }
            };
            let prepared = self.prepare_target(property.target);
            self.set_position(property.position);
            let located = self.locate_value_under(property, object, ty, within);
            let is_nested =
                located.is_some() && self.file.node_shape(property.target) == NodeShape::Object;
            let read = match (self.find_locked_builtin_bound_by(property.target), &located) {
                (Some(builtin), _) => self.emit_locked_builtin(builtin),
                (None, Some(at)) => self.read_located_for_pattern(at, is_nested, object, name),
                (None, None) => self.emit_get(object, name),
            };
            let holder = DefaultHolder::ObjectPattern;
            let read = super::apply_default(self, read, property.default, property.target, holder);
            match located {
                Some(at) if is_nested => self.destructure_located(property.target, read, &at),
                _ => self.finish_target(property.target, prepared, read),
            }
            if has_rest {
                read_names.push(name);
            }
        }
    }

    fn find_locked_builtin_bound_by(&self, target: PatternNode) -> Option<BuiltinId> {
        let PatternNode::Binding(name) = target else {
            return None;
        };
        let (PatKind::Ident(_), Binding::Symbol(symbol)) = (
            self.file.hir[name].kind,
            self.file.bound.initialized_binding(name),
        ) else {
            return None;
        };
        self.file
            .builtins
            .of_name_in_pattern(symbol)?
            .locked_builtin()
    }

    pub(super) fn destructure_exports(&mut self, node: PatternNode, module: ModuleRef) {
        for property in &self.file.pattern_properties(node) {
            debug_assert!(!property.is_rest, "a rest element looks at the object");
            self.set_position(property.position);
            let Some(name) = self.file.property_name(property) else {
                debug_assert!(false, "a computed key looks at the object");
                continue;
            };
            let prepared = self.prepare_target(property.target);
            self.set_position(property.position);
            let read = match self.read_named_export(module, name) {
                Some(read) => read,
                None => self.builder.undefined(),
            };
            let holder = DefaultHolder::ObjectPattern;
            let read = super::apply_default(self, read, property.default, property.target, holder);
            self.finish_target(property.target, prepared, read);
        }
    }

    fn find_rest_layout(&mut self, target: PatternNode) -> Option<LayoutId> {
        let queries = &mut *self.file.queries;
        let ty = match target {
            PatternNode::Binding(pattern) => queries.binding_type(pattern).ok()?,
            PatternNode::Assignment(target) => {
                let assigned = queries.expression_type(target).ok()?;
                queries.without_nullish(assigned).ok()?
            }
        };
        self.file.object_type_layout(ty)
    }
}
