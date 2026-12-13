use bun_sema::bind::Binding;
use bun_sema::hir::{ExprId, ExprKind, NameKind, PatId, PatKind, PropKey};
use smallvec::SmallVec;

use super::view::PatternProperty;
use super::{DefaultHolder, PatternNode};
use crate::builtins::table::BuiltinId;
use crate::ir::generated::OverloadedOperator;
use crate::ir::generated::RuntimeErrorKind;
use crate::ir::{LayoutId, ValueId};
use crate::lower::FunctionLowering;
use crate::lower::member::PropertyName;
use crate::lower::overload::{Overload, Site};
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

    pub(super) fn destructure_object(&mut self, node: PatternNode, value: ValueId) {
        let properties = self.file.pattern_properties(node);
        let object = self.check_destructured_value(&properties, value);
        let has_rest = properties.iter().any(|property| property.is_rest);
        let mut read_names: SmallVec<[PropertyName; 8]> = SmallVec::new();
        for property in &properties {
            self.set_position(property.position);
            if property.is_rest {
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
                    let asked = (!has_rest).then_some(object);
                    let name =
                        self.lower_computed_name_read_by_pattern(key, property.position, asked);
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
            let read = match self.find_locked_builtin_bound_by(property.target) {
                Some(builtin) => self.emit_locked_builtin(builtin),
                None => {
                    let overload = self.overload_of_read(property, object, name);
                    self.unless_overloaded(overload, |it| it.emit_get(object, name))
                }
            };
            let holder = DefaultHolder::ObjectPattern;
            let read = super::apply_default(self, read, property.default, property.target, holder);
            self.finish_target(property.target, prepared, read);
            if has_rest {
                read_names.push(match name {
                    PropertyName::Computed(key) if !self.builder.is_primitive(key) => {
                        PropertyName::Computed(self.builder.to_property_key(key))
                    }
                    name => name,
                });
            }
        }
    }

    fn overload_of_read(
        &mut self,
        property: &PatternProperty,
        object: ValueId,
        name: PropertyName,
    ) -> Option<Overload> {
        let site = Site::ReadByPattern(property.position);
        let (name, key) = match (property.key, name) {
            _ if !self.asks_for_overload(site) => return None,
            (PropKey::Computed(key), _) => (name, Some(key)),
            (_, PropertyName::Constant(key)) if property.name_kind != NameKind::ComputedString => {
                let index = self.file.find_element_index(key)?;
                let index = self.builder.integer(i64::from(index));
                (PropertyName::Computed(index), None)
            }
            _ => (name, None),
        };
        self.overload_of_subscript(site, OverloadedOperator::GetItem, object, name, key)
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
