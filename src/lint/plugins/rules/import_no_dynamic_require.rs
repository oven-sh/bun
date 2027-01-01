use bun_lint_oxlint::ast_util::is_specific_id;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Forbid `require()` calls with expressions.
pub struct NoDynamicRequire {
    esmodule: bool,
}

const REQUIRE: &Message = &Message::new("", "Calls to require() should use string literals");
const IMPORT: &Message = &Message::new("", "Calls to import() should use string literals");
const OXLINT: &Message = &Message::new("", "Expected a literal string or immutable template literal");

impl Rule for NoDynamicRequire {
    const META: Meta = Meta::plugin(Plugin::Import, "no-dynamic-require", Kind::Suggestion);
    const ON: On = On::new().exprs(&[ExprTag::ImportCall, ExprTag::Call]);
    no_state!();

    fn new(options: &Options) -> Self {
        NoDynamicRequire { esmodule: options.object(0).bool_or("esmodule", false) }
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        let mut on = On::new();
        if self.esmodule {
            on = on.exprs(&[ExprTag::ImportCall]);
        }
        if file.mentions("require") {
            on = on.exprs(&[ExprTag::Call]);
        }
        on
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let tool = cx.language().tool();
        match e.tag() {
            ExprTag::ImportCall => {
                if let ExprKind::ImportCall { args } = e.kind()
                    && let Some(source) = args.first().filter(|it| !is_static_value(*it, tool))
                {
                    // oxlint reports the argument.
                    match tool {
                        Tool::Oxlint => cx.report(source.outer_span(), OXLINT),
                        Tool::Eslint => cx.report(e, IMPORT),
                    };
                }
            }
            ExprTag::Call => {
                let Some(call) = e.as_call() else { return };
                // oxlint looks through TypeScript wrappers such as `as` and `!`.
                let is_require = match tool {
                    Tool::Oxlint => is_specific_id(call.callee(), "require"),
                    Tool::Eslint => call.callee().is_ident("require"),
                };
                if is_require && call.args().first().is_some_and(|it| !is_static_value(it, tool)) {
                    // oxlint reports `require`.
                    match tool {
                        Tool::Oxlint => cx.report(call.callee().outer_span(), OXLINT),
                        Tool::Eslint => cx.report(e, REQUIRE),
                    };
                }
            }
            _ => {}
        }
    }
}

/// upstream's `isStaticValue`. For oxlint the only static literal is a string, nothing parenthesized is static, and
/// `...a` isn't reported.
fn is_static_value(e: Expr, tool: Tool) -> bool {
    match e.kind() {
        _ if tool == Tool::Oxlint && e.is_parenthesized() => false,
        ExprKind::Spread(_) => tool == Tool::Oxlint,
        ExprKind::String(_) => true,
        ExprKind::Template(template) => template.exprs().is_empty(),
        _ => tool == Tool::Eslint && ast_utils::is_literal(e),
    }
}
