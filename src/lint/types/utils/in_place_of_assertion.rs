//! Whether a fix that removes a type assertion leaves the program without new type errors. typescript-eslint doesn't check.

use crate::ast::{
    BinOp, Call, Expr, ExprKind, Flags, FnBody, Func, Node, PatTag, PropKind, StmtKind, VarKind,
};
use crate::types::{Type, TypeFlags, tsutils};

/// True if `operand` can stand in the place of `assertion`, a type assertion around it.
pub fn can_replace_assertion<'a>(assertion: Expr<'a>, operand: Expr<'a>) -> bool {
    let expected = assertion.contextual_type();
    // `(x => x.a) as F`: the assertion gives `x` its type.
    if expected != Some(assertion.ty()) && operand.ts_node_for_type().is_context_sensitive() {
        return false;
    }
    let ty = operand.ts_node_for_type().get_type_in_context(expected);
    can_have_type(assertion, ty)
}

/// Same, for `operand!`.
pub fn can_replace_assertion_with_non_null<'a>(assertion: Expr<'a>, operand: Expr<'a>) -> bool {
    let expected = assertion.contextual_type();
    let ty = operand.ts_node_for_type().get_type_in_context(expected);
    can_have_type(assertion, ty.get_non_nullable_type())
}

/// True if `place`, whose type is another one now, can have the type `ty`.
fn can_have_type<'a>(place: Expr<'a>, ty: Type<'a>) -> bool {
    !ty.is_unresolved() && (is_same_type(place, ty) || is_only_assigned(place, ty))
}

/// True if `ty` is the type of `place`, or if nothing can tell the two apart there.
fn is_same_type<'a>(place: Expr<'a>, ty: Type<'a>) -> bool {
    let (a, b) = (place.ty(), ty);
    let is_literal = |ty: Type| ty.is_literal() || tsutils::is_boolean_literal_type(ty);
    if is_literal(a) && is_literal(b) {
        // `"a"` has a type that can be widened to `string`, and `"a" as "a"` has one that can't.
        return a.to_text() == b.to_text() && !is_widened(place);
    }
    if a == b {
        return true;
    }
    let is_plain_object = |ty: Type| {
        ty.has_flags(TypeFlags::OBJECT)
            && ty.get_call_signatures().is_empty()
            && ty.get_construct_signatures().is_empty()
            && ty.get_index_infos().len() == 0
    };
    is_plain_object(a)
        && is_plain_object(b)
        && !a.is_array_or_tuple_type()
        && a.get_properties().len() == b.get_properties().len()
        && a.get_properties().iter().all(|property| {
            let other = b.get_type_of_property(property.escaped_name());
            other.is_some_and(|other| other == property.get_type())
        })
        && a.is_assignable_to(b)
        && b.is_assignable_to(a)
        // An object literal can have too many properties for its place.
        && place.contextual_type().is_none_or(|it| b.is_assignable_to(it))
}

/// True if a literal in `place` gives its type to something that isn't constant.
fn is_widened(place: Expr<'_>) -> bool {
    let mut current = place;
    loop {
        match current.parent() {
            Node::VarDecl(declarator) => {
                return declarator.ty().is_none() && declarator.var_kind() != VarKind::Const;
            }
            Node::Member(member) => {
                return member.ty().is_none() && !member.flags().contains(Flags::READONLY);
            }
            Node::Param(param) => return param.ty().is_none(),
            Node::Prop(_) => return true,
            Node::Expr(parent) => match parent.kind() {
                ExprKind::Array(_) => return true,
                ExprKind::Cond { test, .. } if test != current => current = parent,
                ExprKind::Binary {
                    op: BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma,
                    ..
                } => current = parent,
                _ => return is_type_inferred_from(current),
            },
            _ => return is_type_inferred_from(current),
        }
    }
}

/// True if the type of `place` matters for nothing but whether it can be assigned to what is expected there, and `ty` can.
/// Nothing is inferred from it: no type argument, return type or type of a variable, also not by narrowing.
fn is_only_assigned<'a>(place: Expr<'a>, ty: Type<'a>) -> bool {
    let is_accepted = || {
        place
            .contextual_type()
            .is_some_and(|it| ty.is_assignable_to(it))
    };
    let declares_return_type = |func: Func<'a>| func.return_type().is_some();
    let mut current = place;
    let mut is_part = false;
    // `typeMaybeAssignableTo`
    let can_be = |ty: Type<'a>, member: Type<'a>| {
        let parts = tsutils::union_constituents(ty);
        parts.iter().any(|it| it.is_assignable_to(member))
    };
    // `target` is narrowed to the members that the assigned type can be.
    let is_narrowed_alike = |target: Type<'a>, is_part: bool| {
        let target = target.get_base_constraint_of_type().unwrap_or(target);
        !target.is_union()
            || !is_part
                && (target.types().iter())
                    .all(|member| can_be(ty, member) == can_be(place.ty(), member))
    };
    loop {
        match current.parent() {
            Node::Stmt(statement) => {
                return match statement.kind() {
                    StmtKind::Expr(_) | StmtKind::Throw(_) => true,
                    StmtKind::Return(_) => {
                        let func = Node::Expr(place).enclosing_function();
                        func.is_some_and(declares_return_type) && is_accepted()
                    }
                    _ => false,
                };
            }
            Node::VarDecl(declarator) => {
                return declarator.pat().tag() == PatTag::Ident
                    && declarator
                        .ty()
                        .is_some_and(|it| is_narrowed_alike(it.ty(), is_part))
                    && is_accepted();
            }
            Node::Func(func) => {
                return matches!(func.body(), FnBody::Expr(body) if body == current)
                    && declares_return_type(func)
                    && is_accepted();
            }
            // The parameter can't be `undefined` if its default value can't.
            Node::Param(param) => {
                return param
                    .ty()
                    .is_some_and(|it| is_narrowed_alike(it.ty(), is_part))
                    && is_accepted();
            }
            Node::Member(member) => {
                return member.init() == Some(current) && member.ty().is_some() && is_accepted();
            }
            Node::Prop(property) => {
                let is_value = property.kind() == PropKind::Init
                    && property.value() == Some(current)
                    && !property.is_jsx_attribute();
                match property.parent() {
                    Node::Expr(object) if is_value && !object.is_assignment_target() => {
                        (current, is_part) = (object, true);
                    }
                    _ => return false,
                }
            }
            Node::Expr(parent) => match parent.kind() {
                ExprKind::Array(_) if !parent.is_assignment_target() => {
                    (current, is_part) = (parent, true);
                }
                ExprKind::Cond { test, .. } if test != current => current = parent,
                ExprKind::Binary {
                    op: BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma,
                    right,
                    ..
                } if right == current => current = parent,
                ExprKind::Assign {
                    op: None,
                    target,
                    value,
                } if value == current => {
                    return matches!(parent.parent(), Node::Stmt(it) if matches!(it.kind(), StmtKind::Expr(_)))
                        && is_narrowed_alike(target.ty(), is_part)
                        && is_accepted();
                }
                ExprKind::Call(call) => {
                    let callee = call.callee().ty().get_non_nullable_type();
                    let signatures = callee.get_call_signatures();
                    return signatures.len() == 1
                        && (signatures.iter())
                            .all(|it| takes_fixed_types(call, it.type_parameters().is_empty()))
                        && call.callee() != current
                        && is_accepted();
                }
                ExprKind::New(call) => {
                    let signatures = call.callee().ty().get_construct_signatures();
                    return signatures.len() == 1
                        && (signatures.iter())
                            .all(|it| takes_fixed_types(call, it.type_parameters().is_empty()))
                        && call.callee() != current
                        && is_accepted();
                }
                _ => return false,
            },
            _ => return false,
        }
    }
}

/// True if no type argument of `call` is inferred.
fn takes_fixed_types(call: Call<'_>, has_no_type_parameters: bool) -> bool {
    has_no_type_parameters || !call.type_args().is_empty()
}

/// True if a type argument or a return type is inferred from the type of `e`.
pub fn is_type_inferred_from(e: Expr<'_>) -> bool {
    let mut current = e;
    loop {
        match current.parent() {
            Node::Stmt(statement) => {
                let func = Node::Expr(e).enclosing_function();
                return matches!(statement.kind(), StmtKind::Return(_))
                    && func.is_some_and(|it| it.return_type().is_none());
            }
            Node::Func(func) => return func.return_type().is_none(),
            Node::Prop(property) => match property.parent() {
                Node::Expr(object) if property.value() == Some(current) => current = object,
                _ => return false,
            },
            Node::Expr(parent) => match parent.kind() {
                ExprKind::Array(_) | ExprKind::Await(_) => current = parent,
                ExprKind::Cond { test, .. } if test != current => current = parent,
                ExprKind::Binary {
                    op: BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma,
                    ..
                } => current = parent,
                ExprKind::Call(call) | ExprKind::New(call) => {
                    let callee = call.callee().ty();
                    return call.callee() != current
                        && call.type_args().is_empty()
                        && (callee.get_call_signatures().iter())
                            .chain(callee.get_construct_signatures().iter())
                            .any(|it| !it.type_parameters().is_empty());
                }
                _ => return false,
            },
            _ => return false,
        }
    }
}
