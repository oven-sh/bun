use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint::utils::ast_utils::is_on_one_line;
use bun_lint::utils::ts_utils::is_type_import;

/// Disallow `typeof` comparisons with `undefined`.
pub struct NoTypeofUndefined {
    check_global_variables: bool,
}

const NO_TYPEOF_UNDEFINED: &Message = &Message::new("", "Compare with `undefined` directly instead of using `typeof`.");

/// True if `e` is a name that nothing in the file declares, or only with `declare` or `import type`. It might not exist
/// at run time, where `typeof` is the only way to ask.
fn may_be_undeclared(e: Expr<'_>) -> bool {
    let is_ambient = |declaration: Declaration<'_>| {
        let holder = declaration.parent().or_else(|| declaration.node());
        holder.and_then(Node::as_stmt).is_some_and(|it| it.flags().contains(Flags::AMBIENT))
    };
    e.tag() == ExprTag::Ident
        && e.symbol().is_none_or(|it| it.declarations().all(|it| is_ambient(it) || is_type_import(it)))
}

/// True if `undefined` is the name of a variable at `e`.
fn is_undefined_declared(e: Expr<'_>) -> bool {
    Node::Expr(e).scope().resolve("undefined").is_some()
}

impl Rule for NoTypeofUndefined {
    const META: Meta =
        Meta::oxlint(Plugin::Unicorn, "no-typeof-undefined", Kind::Suggestion).fixable(Fixable::Code).has_suggestions();
    const ON: On = On::new().unaries(&[UnOp::Typeof]);
    type State<'a> = ();

    fn new(options: &Options) -> Self {
        NoTypeofUndefined { check_global_variables: options.object(0).bool_or("checkGlobalVariables", false) }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        file.find_name("undefined").map(|_| ())
    }

    fn unary<'a>(&self, left: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let (Some(argument), Node::Expr(e)) = (left.operand(), left.parent()) else {
            return;
        };
        let Some((op @ (BinOp::EqEqEq | BinOp::NotEqEq | BinOp::EqEq | BinOp::NotEq), _, right)) = e.as_binary() else {
            return;
        };
        if e.left() != Some(left)
            || left.is_parenthesized()
            || right.is_parenthesized()
            || !right.as_string().is_some_and(|it| it.is("undefined"))
        {
            return;
        }
        let is_global_variable =
            argument.tag() == ExprTag::Ident && !argument.is_parenthesized() && argument.symbol().is_none();
        if is_global_variable && !self.check_global_variables {
            return;
        }
        let generate_fix = |fixer: Fixer<'a>| {
            let op: &[u8] = if matches!(op, BinOp::EqEqEq | BinOp::EqEq) { b"===" } else { b"!==" };
            let file = fixer.file();
            let argument = argument.outer_span();
            // After a `return`, a line break would end the statement.
            if let Some(operator) = e.operator_span()
                && file.comments_in(e).next().is_some()
                && is_on_one_line(file, e.span())
            {
                let end = argument.start;
                let before_argument = file.slice(Span::new(left.span().start + 6, end)).trim_ascii_start();
                let end = operator.start;
                let up_to_operator = file.slice(Span::new(argument.start, end));
                let after_operator = file.slice(operator.between(right.span()));
                return fixer.replace(
                    e,
                    [before_argument, up_to_operator, op, after_operator, b"undefined"].concat(),
                );
            }
            fixer.replace(e, [file.slice(argument), b" ", op, b" undefined"].concat())
        };
        match is_global_variable {
            true => cx.report(e, NO_TYPEOF_UNDEFINED).suggest_behavior_change(NO_TYPEOF_UNDEFINED, &[], generate_fix),
            false => cx
                .report(e, NO_TYPEOF_UNDEFINED)
                .fix_where_safe(|| !may_be_undeclared(argument) && !is_undefined_declared(e), generate_fix),
        };
    }
}
