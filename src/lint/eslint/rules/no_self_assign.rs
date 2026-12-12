use bun_core::strings;
use bun_lint::prelude::*;

/// Disallow assignments where both sides are exactly the same.
pub struct NoSelfAssign {
    props: bool,
}

const SELF_ASSIGNMENT: &Message = &Message::new("selfAssignment", "'{{name}}' is assigned to itself.");

/// ESLint's `eachSelfAssignment`: walks the target `left` and the value `right` in parallel.
fn each_self_assignment<'a>(left: Expr<'a>, right: Expr<'a>, props: bool, report: &mut dyn FnMut(Expr<'a>)) {
    // Fast path: nearly every pair has two different kinds, or is two identifiers.
    let is_member = |tag: ExprTag| matches!(tag, ExprTag::Dot | ExprTag::Index);
    if left.tag() != right.tag() && !(is_member(left.tag()) && is_member(right.tag())) {
        return;
    }
    if !bun_core::StackCheck::init().is_safe_to_recurse() {
        return;
    }
    if let (Some(l), Some(r)) = (left.as_ident(), right.as_ident()) {
        if l == r {
            report(right);
        }
        return;
    }
    match (left.kind(), right.kind()) {
        (ExprKind::Array(targets), ExprKind::Array(values)) => {
            let count = values.len();
            for (i, (target, value)) in targets.iter().zip(values).enumerate() {
                // `[...a] = [...a, 1]`
                if target.tag() == ExprTag::Spread && i + 1 < count {
                    break;
                }
                each_self_assignment(target, value, props, report);
                // Elements after a spread are at an unknown index.
                if value.tag() == ExprTag::Spread {
                    break;
                }
            }
        }
        // oxlint doesn't check the operand of `...`.
        (ExprKind::Spread(l), ExprKind::Spread(r)) if !left.file().language().is_oxlint() => {
            each_self_assignment(l, r, props, report);
        }
        (ExprKind::Object(targets), ExprKind::Object(values)) => {
            // A spread can overwrite the properties before it.
            let mut start = 0;
            for (i, value) in values.iter().enumerate() {
                if value.kind() == PropKind::Spread {
                    start = i + 1;
                }
            }
            for target in targets {
                for value in values.iter().skip(start) {
                    each_self_assigned_property(target, value, props, report);
                }
            }
        }
        (ExprKind::Dot { .. } | ExprKind::Index { .. }, ExprKind::Dot { .. } | ExprKind::Index { .. }) => {
            if props
                && ast_utils::is_same_reference(left, right, false)
                && !(left.file().language().is_oxlint() && (has_unnamed_index(left) || has_unnamed_index(right)))
            {
                report(right);
            }
        }
        _ => {}
    }
}

/// True for `a[0]`, and for a property of that. oxlint doesn't compare an index like `0` or `null`.
fn has_unnamed_index(mut e: Expr<'_>) -> bool {
    loop {
        let is_unnamed = |it: Expr<'_>| ast_utils::is_literal(it) && !matches!(it.tag(), ExprTag::String | ExprTag::Regex);
        if e.index().is_some_and(|it| is_unnamed(it) || has_unnamed_index(it)) {
            return true;
        }
        match e.object() {
            Some(object) => e = object,
            None => return false,
        }
    }
}

fn each_self_assigned_property<'a>(left: Prop<'a>, right: Prop<'a>, props: bool, report: &mut dyn FnMut(Expr<'a>)) {
    if left.kind() == PropKind::Spread || !matches!(right.kind(), PropKind::Init | PropKind::Shorthand) {
        return;
    }
    if let Some(name) = ast_utils::get_static_property_name(left)
        && Some(name) == ast_utils::get_static_property_name(right)
        && let (Some(target), Some(value)) = (left.value(), right.value())
    {
        each_self_assignment(target, value, props, report);
    }
}

impl Rule for NoSelfAssign {
    const META: Meta = Meta::eslint("no-self-assign", Kind::Problem).recommended();
    const ON: On = On::new().exprs(&[ExprTag::Assign]);
    no_state!();

    fn new(options: &Options) -> Self {
        NoSelfAssign {
            props: options.object(0).bool_or("props", true),
        }
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let (Some(op), Some(target), Some(value)) = (e.assign_op(), e.left(), e.right()) else {
            return;
        };
        if !matches!(op, None | Some(BinOp::And | BinOp::Or | BinOp::Nullish)) {
            return;
        }
        each_self_assignment(target, value, self.props, &mut |found| {
            // A default value in a destructuring assignment isn't an assignment.
            if !utils::is_assignment_target(e) {
                // In oxlint, a name's parentheses are part of the range.
                let report_span = match cx.language().is_oxlint() && found.tag() == ExprTag::Ident {
                    true => found.outer_span(),
                    false => found.span(),
                };
                cx.report(report_span, SELF_ASSIGNMENT).data("name", strings::without_js_whitespace(found.text()));
            }
        });
    }
}
