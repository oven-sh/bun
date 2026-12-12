use bun_lint::prelude::*;
use bun_lint::utils::ancestor_memo::AncestorMemo;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    ExceptParens,
    Always,
}

/// Disallow assignment operators in `return` statements.
pub struct NoReturnAssign {
    mode: Mode,
}

const RETURN_ASSIGNMENT: &Message =
    &Message::new("returnAssignment", "Return statement should not contain assignment.");
const ARROW_ASSIGNMENT: &Message =
    &Message::new("arrowAssignment", "Arrow function should not return assignment.");

impl Rule for NoReturnAssign {
    const META: Meta = Meta::eslint("no-return-assign", Kind::Suggestion);
    const ON: On = On::new().exprs(&[ExprTag::Assign]);
    /// The `return` statement or arrow function that returns an expression, and true if it's an arrow function.
    type State<'a> = AncestorMemo<'a, Option<(Span, bool)>>;

    fn new(options: &Options) -> Self {
        NoReturnAssign {
            mode: if options.str(0).is_some_and(|mode| mode != "except-parens") { Mode::Always } else { Mode::ExceptParens },
        }
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<Self::State<'a>> {
        Some(AncestorMemo::default())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        // Fast path: most assignments are expression statements.
        if !matches!(e.parent(), Node::Stmt(statement) if statement.tag() != StmtTag::Return) {
            self.check(e, cx);
        }
    }
}

impl NoReturnAssign {
    #[inline(never)]
    fn check<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        // Nothing above a statement, a function or a class can be a `return` or an arrow function
        // without one of ESLint's sentinels in between.
        let found = cx.state.find(Node::Expr(e), |child, parent| match parent {
            Node::Stmt(statement) if statement.tag() == StmtTag::Return => Some(Some((statement.span(), false))),
            Node::Func(func) if matches!(func.body(), FnBody::Expr(body) if Node::Expr(body) == child) => {
                Some(Some((func.estree_span(), true)))
            }
            Node::Stmt(_) | Node::Func(_) | Node::Class(_) | Node::File(_) => Some(None),
            _ => None,
        });
        let Some(Some((at, is_arrow))) = found else {
            return;
        };
        // ESLint counts the call's parentheses in `f(a = 1)` as parentheses around the assignment. oxlint doesn't.
        let is_parenthesized = match cx.language().tool() {
            Tool::Oxlint => e.is_parenthesized(),
            Tool::Eslint => ast_utils::is_parenthesised(e),
        };
        if self.mode == Mode::ExceptParens && is_parenthesized {
            return;
        }
        // The default in a destructuring assignment is an `AssignmentPattern`.
        if utils::is_assignment_target(e) {
            return;
        }
        let report = cx.report(at, if is_arrow { ARROW_ASSIGNMENT } else { RETURN_ASSIGNMENT });
        if cx.language().is_oxlint() {
            report.help(match self.mode {
                Mode::Always => "Compute the value in a separate statement before returning it.",
                Mode::ExceptParens => {
                    "Compute the value before returning it, or wrap the assignment in parentheses to make the intent \
                     explicit."
                }
            });
        }
    }
}
