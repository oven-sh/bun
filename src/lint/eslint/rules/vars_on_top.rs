use bun_lint::prelude::*;
use bun_lint::utils::oxlint::AmbientAncestors;

/// Require `var` declarations be placed at the top of their containing scope.
pub struct VarsOnTop;

const TOP: &Message = &Message::new(
    "top",
    "All 'var' declarations must be at the top of the function scope.",
);

fn looks_like_directive(statement: Stmt) -> bool {
    matches!(statement.kind(), StmtKind::Expr(e) if e.tag() == ExprTag::String)
}

/// True if only variable declarations come before `node`, one of `statements`. With `skips_prologue`, leading
/// directives and imports don't count.
fn is_var_on_top<'a>(node: Stmt<'a>, statements: List<'a, Stmt<'a>>, skips_prologue: bool) -> bool {
    let mut is_in_prologue = skips_prologue;
    for statement in statements {
        if is_in_prologue {
            if looks_like_directive(statement) || statement.tag() == StmtTag::Import {
                continue;
            }
            is_in_prologue = false;
        }
        if statement.tag() != StmtTag::Var {
            return node.span().start < statement.span().start;
        }
    }
    true
}

impl Rule for VarsOnTop {
    const META: Meta = Meta::eslint("vars-on-top", Kind::Suggestion);
    const ON: On = On::new().stmts(&[StmtTag::Var]);
    type State<'a> = AmbientAncestors<'a>;

    fn new(_: &Options) -> Self {
        VarsOnTop
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<Self::State<'a>> {
        Some(AmbientAncestors::default())
    }

    fn stmt<'a>(&self, statement: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        // `const`, `let`
        if matches!(cx.text().get(statement.span().start as usize), Some(b'c' | b'l')) {
            return;
        }
        let Some(declarations) = statement.as_var() else {
            return;
        };
        if declarations.first().is_none_or(|it| it.var_kind() != VarKind::Var) {
            return;
        }
        let (parent, is_oxlint) = (statement.parent(), cx.language().is_oxlint());
        let is_on_top = match parent {
            // An exported statement is checked in the body that contains the export, which in a component is its
            // script.
            Node::File(file) if statement.is_exported() || ast_utils::is_program(parent) => {
                is_var_on_top(statement, file.body(), true)
            }
            Node::Func(func) => func.body_statements().is_some_and(|body| {
                let skips_prologue = func.kind() != FnKind::StaticBlock;
                is_var_on_top(statement, body, skips_prologue)
            }),
            // ESLint only checks a namespace's body for an exported declaration.
            Node::Stmt(container) => match container.kind() {
                // oxlint doesn't report it.
                StmtKind::Module(_) if statement.is_exported() && is_oxlint => true,
                StmtKind::Module(module) if statement.is_exported() => {
                    is_var_on_top(statement, module.body(), true)
                }
                // For oxlint, a block directly in a function's body has a top too.
                StmtKind::Block(body)
                    if is_oxlint
                        && matches!(container.parent(), Node::Func(func) if func.kind() != FnKind::StaticBlock) =>
                {
                    is_var_on_top(statement, body, true)
                }
                _ => false,
            },
            _ => false,
        };
        if is_on_top {
            return;
        }
        // oxlint doesn't report ambient declarations.
        if is_oxlint && cx.state.has_ambient_typescript_ancestor(statement.into()) {
            return;
        }
        cx.report(statement, TOP);
    }
}
