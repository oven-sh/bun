use bun_lint_oxlint::ast_util::callee_name;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint::utils::estree_compat::estree_span;

/// Require all forwardRef components include a ref parameter.
pub struct ForwardRefUsesRef;

const MISSING_REF_PARAMETER: &Message =
    &Message::new("missingRefParameter", "forwardRef is used with this component but no ref parameter is set");
const ADD_REF_PARAMETER: &Message = &Message::new("addRefParameter", "Add a ref parameter");
const REMOVE_FORWARD_REF: &Message = &Message::new("removeForwardRef", "Remove forwardRef wrapper");
const OXLINT_FORWARD_REF_USES_REF: &Message =
    &Message::new("", "Components wrapped with `forwardRef` must have a `ref` parameter");
const OXLINT_REMOVE_FORWARD_REF_WRAPPER: &Message = &Message::new("", "remove `forwardRef` wrapper");
const OXLINT_ADD_REF_PARAMETER: &Message = &Message::new("", "add `ref` parameter");

impl Rule for ForwardRefUsesRef {
    const META: Meta = Meta::plugin(Plugin::React, "forward-ref-uses-ref", Kind::Suggestion).has_suggestions();
    const ON: On = On::new().calls_named(&["forwardRef"]);
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        ForwardRefUsesRef
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        if file.find_name("forwardRef").is_some() { Self::ON } else { On::new() }
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<()> {
        Some(())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(call) = e.as_call() else {
            return;
        };
        let tool = cx.language().tool();
        // oxlint also accepts `a["forwardRef"]`, but not a parenthesized name.
        let is_forward_ref_call = match tool {
            Tool::Oxlint => callee_name(call).is_some_and(|name| name.is("forwardRef")),
            Tool::Eslint => is_forward_ref(call.callee()),
        };
        if !is_forward_ref_call {
            return;
        }
        // oxlint only checks the first argument, and doesn't look inside parentheses.
        let checked = if tool == Tool::Oxlint { 1 } else { usize::MAX };
        for exp in call.args().iter().take(checked).filter(|it| tool == Tool::Eslint || !it.is_parenthesized()) {
            let Some(func) = exp.as_fn() else {
                continue;
            };
            // oxlint doesn't count `this`, and ignores a rest parameter.
            let this_param = if tool == Tool::Oxlint { None } else { func.this_param() };
            let mut params = this_param.into_iter().chain(func.params());
            let (Some(param), None) = (params.next(), params.next()) else {
                continue;
            };
            if tool == Tool::Eslint {
                cx.report(exp, MISSING_REF_PARAMETER)
                    .suggest(ADD_REF_PARAMETER, |fixer| {
                        let at = estree_span(Node::Param(param));
                        match func.is_arrow() && !ast_utils::is_parenthesised(Node::Param(param)) {
                            true => vec![fixer.insert_before(at, "("), fixer.insert_after(at, ", ref)")],
                            false => vec![fixer.insert_after(at, ", ref")],
                        }
                    })
                    .suggest(REMOVE_FORWARD_REF, |fixer| fixer.replace(e, exp.text()));
                continue;
            }
            if param.is_rest() {
                continue;
            }
            // A statement can't start with `function (`.
            let can_remove_forward_ref = func.is_arrow()
                || func.name().is_some()
                || e.is_chain_root()
                || !matches!(e.parent(), Node::Stmt(statement) if statement.tag() == StmtTag::Expr);
            let mut report = cx.report(exp, OXLINT_FORWARD_REF_USES_REF);
            if can_remove_forward_ref {
                report = report.suggest(OXLINT_REMOVE_FORWARD_REF_WRAPPER, |fixer| fixer.replace(e, exp.text()));
            }
            report.suggest(OXLINT_ADD_REF_PARAMETER, |fixer| {
                let span = func.params_span()?;
                let params_text = fixer.file().slice(span);
                let params_text = params_text.strip_suffix(b")").unwrap_or(params_text).trim_ascii_end();
                let params_text = params_text.strip_suffix(b",").unwrap_or(params_text);
                let open = if params_text.starts_with(b"(") { "" } else { "(" };
                Some(fixer.replace(span, [open.as_bytes(), params_text, b", ref)"].concat()))
            });
        }
    }
}

/// upstream's `isForwardRefCall`, for the callee: `forwardRef`, `a.forwardRef`, `a[forwardRef]`.
fn is_forward_ref(callee: Expr<'_>) -> bool {
    match callee.kind() {
        ExprKind::Ident(name) => name.is("forwardRef"),
        ExprKind::Dot { name, .. } => name.name().is("forwardRef") && !callee.is_chain_root(),
        ExprKind::Index { index, .. } => index.is_ident("forwardRef") && !callee.is_chain_root(),
        _ => false,
    }
}
