//! `isUnsafeAssignment.ts`

use super::{MAX_TYPE_DEPTH, is_type_any_type, is_type_unknown_type};
use crate::ast::{Expr, ExprKind};
use crate::language::Tool;
use crate::types::Type;
use crate::types::tsutils::is_type_reference;
use smallvec::SmallVec;

/// The result of [`is_unsafe_assignment`] for an unsafe assignment.
#[derive(Copy, Clone, Debug)]
pub struct UnsafeAssignment<'a> {
    pub receiver: Type<'a>,
    pub sender: Type<'a>,
}

/// `isUnsafeAssignment(type, receiver, checker, senderNode)`: checks whether an `any` is assigned to something that
/// isn't `any`, including as a type argument, like `Set<any>` to `Set<string>`. `None` is upstream's `false`.
///
/// `sender_node`, an [`Expr`] or `None`, is the assigned value. `new Map()` is safe even though it's a `Map<any, any>`.
pub fn is_unsafe_assignment<'a>(
    ty: Type<'a>,
    receiver: Type<'a>,
    sender_node: impl Into<Option<Expr<'a>>>,
) -> Option<UnsafeAssignment<'a>> {
    let mut visited = Visited {
        pairs: SmallVec::new(),
        depth: 0,
        is_infinite: false,
    };
    is_unsafe_assignment_worker(ty, receiver, sender_node.into(), &mut visited)
}

struct Visited<'a> {
    pairs: SmallVec<[(Type<'a>, Type<'a>); 8]>,
    depth: u32,
    /// True if a type turned out to be infinite. Nothing else is compared then.
    is_infinite: bool,
}

fn is_unsafe_assignment_worker<'a>(
    ty: Type<'a>,
    receiver: Type<'a>,
    sender_node: Option<Expr<'a>>,
    visited: &mut Visited<'a>,
) -> Option<UnsafeAssignment<'a>> {
    if is_type_any_type(ty) {
        // Allow assignment of any ==> unknown.
        if is_type_unknown_type(receiver) {
            return None;
        }
        if !is_type_any_type(receiver) && !receiver.is_unresolved() {
            return Some(UnsafeAssignment {
                receiver,
                sender: ty,
            });
        }
    }
    // Only a pair of type references is compared further, so no other pair needs to be remembered. tsgolint skips a
    // deferred one, which is what an alias of a tuple, an array or an instantiation is: `type A = Set<string>`.
    let compares_type_arguments = |it: Type<'a>| match it.file().language().tool() {
        Tool::Oxlint => it.is_non_deferred_type_reference(),
        Tool::Eslint => is_type_reference(it),
    };
    visited.is_infinite |= visited.depth == MAX_TYPE_DEPTH;
    if visited.is_infinite || !compares_type_arguments(ty) || !compares_type_arguments(receiver) {
        return None;
    }
    if visited.pairs.contains(&(ty, receiver)) {
        return None;
    }
    visited.pairs.push((ty, receiver));

    // References to different types are assumed to be safe, since their type arguments don't have to correspond.
    if !have_same_target(ty, receiver) {
        return None;
    }
    if sender_node.is_some_and(is_new_map_without_arguments) {
        return None;
    }
    let receiver_type_arguments = receiver.get_type_arguments();
    for (i, arg) in ty.get_type_arguments().iter().enumerate() {
        let Some(receiver_arg) = receiver_type_arguments.get(i) else {
            break;
        };
        visited.depth += 1;
        let found = is_unsafe_assignment_worker(arg, receiver_arg, sender_node, visited);
        visited.depth -= 1;
        if found.is_some() {
            return Some(UnsafeAssignment {
                receiver,
                sender: ty,
            });
        }
    }
    None
}

/// `type.target === receiver.target`. TypeScript has one target for all tuple types of the same shape.
fn have_same_target<'a>(ty: Type<'a>, receiver: Type<'a>) -> bool {
    ty.has_same_target_as(receiver)
}

/// `new Map()`, whose type is `Map<any, any>`.
fn is_new_map_without_arguments(sender_node: Expr) -> bool {
    match sender_node.kind() {
        ExprKind::New(call) => {
            call.callee().is_ident("Map") && call.args().is_empty() && call.type_args().is_empty()
        }
        _ => false,
    }
}
