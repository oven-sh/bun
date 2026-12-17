//! `getConstraintInfo.ts`

use crate::types::tsutils::is_type_parameter;
use crate::types::{SyntaxKind, Type};

/// `ConstraintTypeInfo`
#[derive(Copy, Clone, Debug)]
pub enum ConstraintTypeInfo<'a> {
    /// A type parameter without a constraint.
    Unconstrained,
    /// The constraint of a type parameter.
    Constrained(Type<'a>),
    /// The type itself, which isn't a type parameter.
    NonGeneric(Type<'a>),
}

impl<'a> ConstraintTypeInfo<'a> {
    /// `constraintType`
    pub fn constraint_type(self) -> Option<Type<'a>> {
        match self {
            ConstraintTypeInfo::Unconstrained => None,
            ConstraintTypeInfo::Constrained(ty) | ConstraintTypeInfo::NonGeneric(ty) => Some(ty),
        }
    }
}

/// `getConstraintInfo(checker, type)`: whether the type is a type parameter, and its constraint.
pub fn get_constraint_info(ty: Type<'_>) -> ConstraintTypeInfo<'_> {
    if !is_type_parameter(ty) {
        return ConstraintTypeInfo::NonGeneric(ty);
    }
    match ty.get_base_constraint_of_type() {
        Some(constraint) => ConstraintTypeInfo::Constrained(constraint),
        None => ConstraintTypeInfo::Unconstrained,
    }
}

/// `checker.getConstraintOfTypeParameter(type)`: the constraint as declared, which can itself be a type parameter.
pub fn get_constraint_of_type_parameter(ty: Type<'_>) -> Option<Type<'_>> {
    if !is_type_parameter(ty) {
        return None;
    }
    let constraint = ty
        .get_symbol()?
        .declarations()
        .filter(|it| it.kind() == SyntaxKind::TypeParameter)
        .find_map(|it| it.constraint())?;
    Some(constraint.get_type_from_type_node())
}
