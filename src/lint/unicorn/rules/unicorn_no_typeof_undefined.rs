use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Disallow `typeof` comparisons with `undefined`.
pub struct NoTypeofUndefined {
    check_global_variables: bool,
}

const NO_TYPEOF_UNDEFINED: &Message = &Message::new("", "Compare with `undefined` directly instead of using `typeof`.");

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
            let op: &[u8] =
                if matches!(op, BinOp::EqEqEq | BinOp::EqEq) { b" === undefined" } else { b" !== undefined" };
            fixer.replace(e, [fixer.file().slice(argument.outer_span()), op].concat())
        };
        match is_global_variable {
            true => cx.report(e, NO_TYPEOF_UNDEFINED).suggest(NO_TYPEOF_UNDEFINED, generate_fix),
            false => cx.report(e, NO_TYPEOF_UNDEFINED).fix_where_safe(|| !may_be_undeclared(argument), generate_fix),
        };
    }
}

/// True for a variable that `a === undefined` might throw a `ReferenceError` for, because nothing in the file creates it:
/// `(window)`, or `a` after `declare const a: string`.
fn may_be_undeclared(argument: Expr) -> bool {
    let argument = argument.skip_type_wrappers();
    let is_ambient = |it: Declaration| match it.node() {
        Some(Node::VarDecl(it)) => matches!(it.parent(), Node::Stmt(it) if it.flags().contains(Flags::AMBIENT)),
        Some(Node::Func(it)) => it.flags().contains(Flags::AMBIENT),
        Some(Node::Class(it)) => it.flags().contains(Flags::AMBIENT),
        // `declare namespace`, `declare enum`
        Some(Node::Stmt(it)) => it.flags().contains(Flags::AMBIENT),
        _ => false,
    };
    argument.tag() == ExprTag::Ident && argument.symbol().is_none_or(|it| it.declarations().all(is_ambient))
}
