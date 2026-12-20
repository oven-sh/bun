use bun_lint::prelude::*;
use bun_lint_oxlint::ast_util::get_inner_expression;

/// Disallow `new` operators with the `String`, `Number`, and `Boolean` objects.
pub struct NoNewWrappers;

const NO_CONSTRUCTOR: &Message =
    &Message::new("noConstructor", "Do not use {{fn}} as a constructor.");
/// oxlint's message for `new Symbol()`.
const NOT_A_CONSTRUCTOR: &Message = &Message::new("notAConstructor", "`{{fn}}` is not a constructor");

impl Rule for NoNewWrappers {
    const META: Meta = Meta::eslint("no-new-wrappers", Kind::Suggestion);
    const ON: On = On::new().exprs(&[ExprTag::New]);
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        NoNewWrappers
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        file.mentions_any(&["String", "Number", "Boolean", "Symbol"])
            .then_some(())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(call) = e.as_new() else {
            return;
        };
        let Some(name) = call.callee().as_ident() else {
            return;
        };
        // oxc doesn't treat `(String)` as an identifier.
        if cx.language().is_oxlint() && call.callee().is_parenthesized() {
            return;
        }
        let is_symbol = name.is("Symbol") && cx.language().is_oxlint();
        if !name.is_any(&["String", "Number", "Boolean"]) && !is_symbol {
            return;
        }
        if cx.file().global(name.bytes()).is_some()
            && Node::Expr(e).scope().resolve_name(name).is_none()
        {
            // For a long expression, oxlint points only at `new String`.
            let location = match cx.language().is_oxlint() && e.span().len() > 24 {
                true => e.span().to(call.callee().span()),
                false => e.span(),
            };
            let message = if is_symbol { NOT_A_CONSTRUCTOR } else { NO_CONSTRUCTOR };
            let report = cx.report(location, message).data("fn", name);
            // oxlint 1.87's fix removes the `new`, or keeps only the argument if it's already a literal of that type. An
            // object becomes a primitive value, so here it's a suggestion.
            if cx.language().is_oxlint() {
                report.suggest_fix(|fixer| {
                    let literal = call.args().first().map(get_inner_expression).filter(|it| match it.tag() {
                        ExprTag::True | ExprTag::False => name.is("Boolean"),
                        ExprTag::String => name.is("String"),
                        ExprTag::Number => name.is("Number"),
                        _ => false,
                    });
                    match literal {
                        Some(literal) => fixer.replace(e, literal.text()),
                        None => fixer.remove(Span::new(e.span().start, call.callee().span().start)),
                    }
                });
            }
        }
    }
}
