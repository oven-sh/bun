use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint_oxlint::ast_util::{could_be_asi_hazard, static_string};

/// Disallow `.split(separator).length` with a one-character separator, which builds an array only to count.
pub struct NoArrayJustToCount {
    /// `countFunction`: `countFunction(string, separator)` returns how often the separator occurs.
    count_function: Option<Box<str>>,
}

const ARRAY_TO_COUNT: &Message = &Message::new(
    "arrayToCount",
    "`split()` builds an array only to read its length. Count the separators instead.",
);

/// The string and the separator of `string.split(separator)`, if the separator is a one-character literal.
fn split_by_character(e: Expr<'_>) -> Option<(Expr<'_>, Expr<'_>)> {
    let call = e.as_call()?;
    let separator = call.args().first().filter(|_| call.args().len() == 1)?;
    let is_one_character = strings::wtf8_codepoints(static_string(separator)?.bytes()).count() == 1;
    let is_split = ast_utils::is_specific_member_access(call.callee(), None, Some("split"));
    call.callee().object().filter(|_| is_one_character && is_split).map(|string| (string, separator))
}

/// True if `a + b` would need parentheses in `e`'s position.
fn binds_tighter_than_addition(e: Expr) -> bool {
    match e.parent() {
        Node::Expr(parent) if !e.is_parenthesized() => match parent.kind() {
            ExprKind::Call(call) | ExprKind::New(call) => call.callee() == e,
            ExprKind::Index { obj, .. } => obj == e,
            ExprKind::Template(_) | ExprKind::Array(_) | ExprKind::Spread(_) | ExprKind::Jsx(_) => false,
            _ => {
                let precedence = ast_utils::get_precedence(parent);
                precedence < 0 || precedence >= ast_utils::get_binary_operator_precedence(BinOp::Add)
            }
        },
        _ => false,
    }
}

/// True if `symbol` is an imported value or a function declaration that nothing assigns to, and not the function that
/// `at` is in. A variable isn't accepted, because it might not have its value yet when the call runs.
fn is_count_function<'a>(symbol: Symbol<'a>, at: Expr<'a>) -> bool {
    let (mut is_import, mut is_function) = (false, false);
    for declaration in symbol.declarations() {
        match declaration {
            // A type with the same name, or a namespace that adds properties, leaves the value callable.
            Declaration::Interface(_) | Declaration::TypeAlias(_) | Declaration::Module(_) => {}
            Declaration::ImportSpec(it) if !it.is_type_only() && !it.import().is_type_only() => is_import = true,
            // `import source count from ".."` is a `WebAssembly.Module`.
            Declaration::ImportDefault(it) if !it.is_type_only() && it.phase().is_none() => is_import = true,
            Declaration::Fn(it)
                if it.kind() == FnKind::Decl
                    && !it.is_async()
                    && !it.is_generator()
                    && !it.span().contains(at.span()) =>
            {
                is_function = true
            }
            _ => return false,
        }
    }
    is_import || (is_function && !symbol.has_modifying_references())
}

impl Rule for NoArrayJustToCount {
    const META: Meta = Meta::plugin(Plugin::Bun, "no-array-just-to-count", Kind::Suggestion).fixable(Fixable::Code);
    const ON: On = On::new().exprs(&[ExprTag::Dot]);
    type State<'a> = ();

    fn new(options: &Options) -> Self {
        NoArrayJustToCount { count_function: options.object(0).str("countFunction").map(Into::into) }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        if !file.mentions("split") {
            return None;
        }
        Some(())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Dot { obj, name, .. } = e.kind() else {
            return;
        };
        if !name.name().is("length") {
            return;
        }
        let Some((string, separator)) = split_by_character(obj) else {
            return;
        };
        // `.length - 1` is exactly the number of separators.
        let minus_one = e.parent().as_expr().filter(|parent| {
            matches!(parent.kind(), ExprKind::Binary { op: BinOp::Sub, left, right }
                if left == e && !e.is_parenthesized() && matches!(right.kind(), ExprKind::Number(it) if it == 1.0))
        });
        let reported = minus_one.unwrap_or(e);
        let report = cx.report(reported, ARRAY_TO_COUNT);
        // `a?.split(..)` can be `undefined`.
        if let Some(function) = self.count_function.as_deref()
            && !e.is_in_optional_chain()
            && string.binary_op() != Some(BinOp::Comma)
        {
            report.fix(|fixer| {
                if !e.resolve_value(function).is_some_and(|it| is_count_function(it, e)) {
                    return None;
                }
                let call = [function.as_bytes(), b"(", string.text(), b", ", separator.text(), b")"].concat();
                let text = match (minus_one, binds_tighter_than_addition(e)) {
                    (Some(_), _) => call,
                    (None, true) => {
                        let open: &[u8] = if could_be_asi_hazard(e) { b";(" } else { b"(" };
                        [open, &call[..], b" + 1)"].concat()
                    }
                    (None, false) => [&call[..], b" + 1"].concat(),
                };
                Some(fixer.replace(reported, text)).filter(|it| fixer.keeps_comments(it))
            });
        }
    }
}
