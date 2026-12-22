//! Whether a fix keeps the result of code that deals with a missing value. The types don't always say that one can be
//! missing.

use super::is_type_flag_set;
use crate::ast::{BinOp, Expr, ExprKind, Node};
use crate::semantic::Declaration;
use crate::types::tsutils::{CompilerOption, is_compiler_option_enabled, union_constituents};
use crate::types::{SyntaxKind, Type, TypeFlags};

/// True if `e` can be `undefined` at run time while its type doesn't say so: `list[1]` without `noUncheckedIndexedAccess`,
/// `list[1]?.name`, `a!`, `value as string`, or a variable that is declared with one of these.
pub fn can_be_missing(e: Expr) -> bool {
    is_missing(e, true)
}

/// `follows_names` is false for what a variable was declared with, because that can name the variable itself.
fn is_missing(mut e: Expr, follows_names: bool) -> bool {
    // A loop, because `a && b && c` can be arbitrarily long.
    loop {
        if e.is_in_optional_chain() {
            return true;
        }
        e = match e.kind() {
            ExprKind::NonNull(_) => return true,
            ExprKind::As { expr, .. } => {
                let unsure =
                    TypeFlags::ANY | TypeFlags::UNKNOWN | TypeFlags::UNDEFINED | TypeFlags::NULL;
                if is_type_flag_set(expr.ty(), unsure) {
                    return true;
                }
                expr
            }
            ExprKind::Satisfies { expr, .. } => expr,
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => {
                return is_unchecked_access(e, obj);
            }
            ExprKind::Cond { yes, no, .. } => {
                if is_missing(yes, follows_names) {
                    return true;
                }
                no
            }
            ExprKind::Binary {
                op: BinOp::Or | BinOp::Nullish | BinOp::Comma,
                right,
                ..
            } => right,
            ExprKind::Binary {
                op: BinOp::And,
                left,
                right,
            } => {
                if is_missing(right, follows_names) {
                    return true;
                }
                left
            }
            ExprKind::Ident(_) => return follows_names && can_variable_be_missing(e),
            _ => return false,
        };
    }
}

/// `can_be_missing` for what `name` was declared with.
fn can_variable_be_missing(name: Expr) -> bool {
    let is_value_missing = |value: Expr| {
        let has = |flags| is_type_flag_set(value.ty(), flags);
        // If its type says so, the variable's type does too.
        !has(TypeFlags::UNDEFINED | TypeFlags::NULL)
            && (has(TypeFlags::ANY | TypeFlags::UNKNOWN) || is_missing(value, false))
    };
    let declaration = name.symbol().and_then(|it| it.declarations().next());
    let Some(Declaration::Var(pat) | Declaration::Param(pat)) = declaration else {
        return false;
    };
    match pat.parent() {
        Node::VarDecl(declarator) => declarator.init().is_some_and(is_value_missing),
        Node::Param(param) => param.default().is_some_and(is_value_missing),
        Node::PatElem(element) => match element.default() {
            Some(default) => is_value_missing(default),
            None => !element.is_rest() && is_unchecked_pattern(element.parent()),
        },
        Node::PatProp(property) => match property.default() {
            Some(default) => is_value_missing(default),
            None => !property.is_rest() && is_unchecked_pattern(property.parent()),
        },
        _ => false,
    }
}

/// True if a name in `pattern` can have the type of an index signature or of the elements of an array, without
/// `undefined`.
fn is_unchecked_pattern(pattern: Node) -> bool {
    let Node::Pat(pattern) = pattern else {
        return false;
    };
    let checker = pattern.file().type_checker();
    let is_checked = is_compiler_option_enabled(
        checker.compiler_options(),
        CompilerOption::NoUncheckedIndexedAccess,
    );
    let ty = pattern.type_at_location().get_non_nullable_type();
    !is_checked
        && union_constituents(ty.get_apparent_type())
            .iter()
            .any(|it| !it.is_tuple_type() && it.get_index_infos().len() > 0)
}

/// True if the type of `access` is the one of an index signature or of the elements of an array, without `undefined`.
fn is_unchecked_access<'a>(access: Expr<'a>, obj: Expr<'a>) -> bool {
    let checker = access.file().type_checker();
    if is_compiler_option_enabled(
        checker.compiler_options(),
        CompilerOption::NoUncheckedIndexedAccess,
    ) {
        return false;
    }
    let is_in_index_signature = |ty: Type<'a>| match checker.get_accessed_property_name(access) {
        Some(name) => ty.get_property(name).is_none(),
        None => ty.get_index_infos().len() > 0,
    };
    union_constituents(obj.ty().get_non_nullable_type().get_apparent_type())
        .iter()
        .any(is_in_index_signature)
}

/// True if a call, or whatever else `e` is, certainly gives `undefined`. A function of the type `() => void` can return a
/// value, a promise for example, and the type lets nobody see that.
pub fn is_certainly_void(mut e: Expr) -> bool {
    // A loop, because `a() && b() && c()` can be arbitrarily long.
    loop {
        e = match e.kind() {
            ExprKind::Call(_) | ExprKind::TaggedTemplate(_) => {
                let declaration = e.resolved_signature().and_then(|it| it.declaration());
                return declaration.is_some_and(|it| {
                    let is_function_type = matches!(
                        it.kind(),
                        SyntaxKind::FunctionType
                            | SyntaxKind::MethodSignature
                            | SyntaxKind::CallSignature
                    );
                    !is_function_type || it.get_source_file().is_declaration_file()
                });
            }
            ExprKind::Await(promise) => promise,
            ExprKind::Cond { yes, no, .. } => {
                if !is_certainly_void(yes) {
                    return false;
                }
                no
            }
            ExprKind::Binary { left, right, .. } => {
                if !is_certainly_void(right) {
                    return false;
                }
                left
            }
            _ => return true,
        };
    }
}
