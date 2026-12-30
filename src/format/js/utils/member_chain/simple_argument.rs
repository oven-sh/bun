//! Prettier's `isSimpleCallArgument`.

use crate::options::Flavor;
use crate::prelude::*;
use smallvec::SmallVec;

/// A call argument that can be checked for being "simple": a literal, a name, or something small made of those. A chain
/// of calls with simple arguments is more likely to stay on one line.
#[derive(Debug, Copy, Clone)]
pub(crate) struct SimpleArgument<'a>(Expr<'a>, Flavor);

impl<'a> SimpleArgument<'a> {
    pub(crate) fn new(argument: Expr<'a>, f: &Formatter<'a>) -> Self {
        Self(argument, f.options().flavor)
    }

    pub(crate) fn is_simple(self) -> bool {
        is_simple(self.0, 0, self.1)
    }

    pub(crate) fn is_simple_with_depth(self, depth: u8) -> bool {
        is_simple(self.0, depth, self.1)
    }
}

/// The pattern of a regular expression that is up to five columns wide. oxfmt counted bytes up to 0.74, so to those
/// `/[“”]/` is long.
#[inline(never)]
pub(crate) fn is_short_pattern(pattern: &[u8], flavor: Flavor) -> bool {
    // Text is never wider than its byte length.
    pattern.len() <= 5 || crate::ir::width::string_width_as(pattern, flavor) <= 5
}

fn is_simple(e: Expr<'_>, depth: u8, flavor: Flavor) -> bool {
    if depth >= 2 {
        return false;
    }
    // The expressions still to check. All of them are at the same depth as `e`: a chain of accesses and calls can be
    // long, and so can `a[b[c[..]]]`.
    let mut pending = SmallVec::<[Expr<'_>; 4]>::new();
    let mut next = Some(e);
    while let Some(mut e) = next {
        loop {
            e = match e.kind() {
                ExprKind::Null
                | ExprKind::True
                | ExprKind::False
                | ExprKind::String(_)
                | ExprKind::Number(_)
                | ExprKind::BigInt(_)
                | ExprKind::This
                | ExprKind::Ident(_)
                | ExprKind::PrivateIdentifier(_)
                | ExprKind::Super => break,
                ExprKind::Regex(regex) if is_short_pattern(regex.pattern(), flavor) => break,
                ExprKind::Template(template)
                    if is_simple_template_literal(template, depth + 1, flavor) =>
                {
                    break;
                }
                ExprKind::Object(props)
                    if props.iter().all(|prop| match prop.kind() {
                        PropKind::Shorthand => true,
                        PropKind::Init => {
                            !prop.key().is_some_and(Key::is_computed)
                                && prop
                                    .value()
                                    .is_some_and(|value| is_simple(value, depth + 1, flavor))
                        }
                        _ => false,
                    }) =>
                {
                    break;
                }
                ExprKind::Array(elements)
                    if elements.iter().all(|element| match element.kind() {
                        ExprKind::Missing => true,
                        ExprKind::Spread(_) => false,
                        _ => is_simple(element, depth + 1, flavor),
                    }) =>
                {
                    break;
                }
                ExprKind::Unary {
                    op: UnOp::Not | UnOp::Minus | UnOp::Plus | UnOp::BitNot,
                    operand,
                } => operand,
                // In oxfmt `a++` is simple and `a.b++` isn't.
                ExprKind::Unary { op, operand }
                    if op.is_update()
                        && (!flavor.is_oxfmt() || matches!(operand.kind(), ExprKind::Ident(_))) =>
                {
                    operand
                }
                ExprKind::NonNull(expression) => expression,
                ExprKind::Dot { obj, .. } => obj,
                ExprKind::Index { obj, index, .. } => {
                    pending.push(obj);
                    index
                }
                ExprKind::New(call) | ExprKind::Call(call)
                    if are_simple(call.args(), depth, flavor) =>
                {
                    call.callee()
                }
                ExprKind::ImportCall { args } if are_simple(args, depth, flavor) => break,
                _ => return false,
            };
        }
        next = pending.pop();
    }
    true
}

/// A call's arguments: the deeper the call, the fewer it may have.
fn are_simple<'a>(arguments: List<'a, Expr<'a>>, depth: u8, flavor: Flavor) -> bool {
    arguments.len() + usize::from(depth) <= 2
        && arguments
            .iter()
            .all(|argument| is_simple(argument, depth + 1, flavor))
}

/// No text of the template has a line break, and all substitutions are simple.
fn is_simple_template_literal(template: Template<'_>, depth: u8, flavor: Flavor) -> bool {
    (0..template.quasi_count()).all(|i| !bun_core::strings::contains_char(template.raw(i), b'\n'))
        && template.exprs().iter().all(|e| is_simple(e, depth, flavor))
}
