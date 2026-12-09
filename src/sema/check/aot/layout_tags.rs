//! `Exact<T>` and `Value<T>` of "bun" add an optional member to `T`, which an interface inherits. No object has it.

use super::{CheckedType, Queries, ShapeKind};
use crate::types::TypeId;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum LayoutTag {
    Exact,
    Value,
}

impl Queries<'_, '_, '_> {
    pub fn is_exact_written(&self) -> bool {
        self.c.p.aot_symbols.is_exact_written()
    }

    /// The type of a literal as a type that is assignable in spite of properties that the target does not have.
    pub fn regular_type_of_literal(&mut self, ty: TypeId) -> CheckedType {
        self.ask(|queries| Ok(queries.c.regular_type_of_object_literal(ty)))
    }

    /// False for a union and for a type variable.
    pub fn has_layout_tag(&mut self, ty: TypeId, tag: LayoutTag) -> bool {
        let kind = self.type_shape(ty).map(|shape| shape.kind);
        let (Ok(ShapeKind::Object | ShapeKind::Tuple { .. } | ShapeKind::Array { .. }), Some(name)) =
            (kind, self.c.p.aot_symbols.name_of_layout_tag(tag))
        else {
            return false;
        };
        let answer = self.ask(|queries| {
            let members = queries.c.members(ty);
            Ok(members.is_some_and(|it| it.shape().props.iter().any(|prop| prop.name == name)))
        });
        answer == Ok(true)
    }
}
