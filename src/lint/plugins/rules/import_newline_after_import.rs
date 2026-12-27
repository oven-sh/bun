use crate::module_visitor::static_require;
use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint::utils::ancestor_memo::AncestorMemo;
use bun_lint_oxlint::ast_util::{is_decorator_expression, is_global_reference_name};

/// Enforce a newline after import statements.
pub struct NewlineAfterImport {
    count: usize,
    exact_count: bool,
    consider_comments: bool,
}

const NEWLINE_AFTER_IMPORT: &Message = &Message::new(
    "",
    "Expected {{count}} empty line{{line_suffix}} after {{keyword}} statement not followed by another {{keyword}}.",
);

/// The kind of statement the blank line has to follow.
#[derive(Copy, Clone)]
enum After<'a> {
    Import,
    /// The last `require` call in its statement.
    Require(Expr<'a>),
}

#[derive(Default)]
pub struct State<'a> {
    tool: Tool,
    /// Each `require("a")` that counts, with the start of its top-level statement.
    requires: Vec<(u32, Expr<'a>)>,
    /// Caches whether a node is inside a function, block, object literal or decorator.
    hidden: AncestorMemo<'a, ()>,
}

impl Rule for NewlineAfterImport {
    const META: Meta = Meta::plugin(Plugin::Import, "newline-after-import", Kind::Layout)
        .fixable(Fixable::Whitespace);
    const ON: On = On::new()
        .exprs(&[ExprTag::Call])
        .stmts(&[StmtTag::Import, StmtTag::ImportEquals])
        .finish();
    type State<'a> = State<'a>;

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        NewlineAfterImport {
            count: options.usize("count").unwrap_or(1),
            exact_count: options.bool_or("exactCount", false),
            consider_comments: options.bool_or("considerComments", false),
        }
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        let on = On::new().stmts(&[StmtTag::Import, StmtTag::ImportEquals]);
        if file.mentions("require") {
            on.exprs(&[ExprTag::Call]).finish()
        } else {
            on
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<State<'a>> {
        Some(State {
            tool: file.language().tool(),
            ..State::default()
        })
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        if is_top_level_static_require_call(e, cx.state.tool, &mut cx.state.hidden)
            && let Some(stmt) = cx.file().body().around(e.span().start)
        {
            cx.state.requires.push((stmt.span().start, e));
        }
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        if !is_import_statement(stmt) {
            return;
        }
        // Only the `Program` node has `comments`.
        let (siblings, comments_from) = match stmt.parent() {
            Node::File(file) => (file.body(), Some(stmt.span().end)),
            // oxlint only checks top-level statements.
            Node::Stmt(parent) if cx.state.tool == Tool::Eslint => match parent.kind() {
                StmtKind::Module(module) => (module.innermost().body(), None),
                _ => return,
            },
            _ => return,
        };
        let next = siblings.after(stmt.span().start);
        self.check(
            stmt,
            After::Import,
            next,
            next.is_some_and(is_import_statement),
            comments_from,
            cx,
        );
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        let body = cx.file().body();
        let mut requires = std::mem::take(&mut cx.state.requires);
        utils::sort::sort_unstable_by_key(&mut requires, |it| (it.0, it.1.span().end));
        // Keep only the last call of each statement.
        requires.dedup_by(|call, retained| {
            let is_in_same_statement = call.0 == retained.0;
            if is_in_same_statement {
                retained.1 = call.1;
            }
            is_in_same_statement
        });
        for (index, &(start, call)) in requires.iter().enumerate() {
            let (Some(stmt), Some(next)) = (body.around(start), body.after(start)) else {
                continue;
            };
            let next_is_same_kind = requires
                .get(index + 1)
                .is_some_and(|it| it.0 == next.span().start);
            // oxlint still looks for a comment between two `require` statements.
            if !next_is_same_kind || cx.state.tool == Tool::Oxlint {
                let call_end = Some(call.span().end);
                self.check(
                    stmt,
                    After::Require(call),
                    Some(next),
                    next_is_same_kind,
                    call_end,
                    cx,
                );
            }
        }
    }
}

fn is_import_statement(stmt: Stmt) -> bool {
    stmt.tag() == StmtTag::Import || stmt.tag() == StmtTag::ImportEquals && !stmt.is_exported()
}

/// `require("a")` that isn't inside a function, block, object literal or decorator.
fn is_top_level_static_require_call<'a>(
    e: Expr<'a>,
    tool: Tool,
    hidden: &mut AncestorMemo<'a, ()>,
) -> bool {
    let Some((call, argument)) = e
        .as_call()
        .and_then(|call| Some((call, static_require(call)?)))
    else {
        return false;
    };
    // oxlint rejects a parenthesized argument, and (below) a `require` that's declared in the file.
    if tool == Tool::Oxlint && argument.is_parenthesized() {
        return false;
    }
    // oxlint also counts a function without a body and an object pattern that's assigned to.
    let hides = |child: Node<'a>, parent: Node<'a>| match parent {
        Node::Func(func) => func.kind() != FnKind::StaticBlock && (tool == Tool::Oxlint || func.has_body()),
        Node::Stmt(stmt) => matches!(stmt.kind(), StmtKind::Block(_)),
        Node::Expr(e) => e.tag() == ExprTag::Object && (tool == Tool::Oxlint || !e.is_assignment_target()),
        Node::Class(_) | Node::Member(_) => {
            matches!(child, Node::Expr(e) if is_decorator_expression(e))
        }
        _ => false,
    };
    hidden
        .find(Node::Expr(e), |child, parent| {
            hides(child, parent).then_some(())
        })
        .is_none()
        && (tool == Tool::Eslint || is_global_reference_name(call.callee(), "require"))
}

/// Returns where `stmt` starts for this rule: at its first decorator, which can come after the `export`.
fn next_statement_start(stmt: Stmt) -> u32 {
    let first_decorator = match stmt.kind() {
        StmtKind::Class(class) => class.modifiers().iter().find(|it| it.decorator().is_some()),
        _ => None,
    };
    first_decorator.map_or_else(|| stmt.span().start, |it| it.span().start)
}

impl NewlineAfterImport {
    /// `comments_from`: the end of the import or call, if comments can count.
    fn check<'a>(
        &self,
        stmt: Stmt<'a>,
        after: After<'a>,
        next: Option<Stmt<'a>>,
        next_is_same_kind: bool,
        comments_from: Option<u32>,
        cx: &Cx<'a, Self>,
    ) {
        let (file, tool) = (cx.file(), cx.state.tool);
        // ESLint's node starts at the `export`, after the decorators.
        let node = stmt
            .export_span()
            .filter(|_| tool == Tool::Eslint)
            .unwrap_or_else(|| stmt.span());
        let next_start = next.map(next_statement_start);
        let line_difference = |to: u32| match tool {
            // oxlint counts `\n` characters.
            Tool::Oxlint => strings::count_char(file.slice(Span::after(node, to)), b'\n') as i64,
            Tool::Eslint => i64::from(file.line_of(to)) - i64::from(file.line_of(node.end)),
        };
        let expected_line_diff = (self.count as i64).saturating_add(1);
        // Only the first comment matters, because the others are further away.
        let comment = comments_from
            .filter(|_| self.consider_comments)
            .and_then(|from| {
                if tool == Tool::Oxlint {
                    // oxlint searches between the two statements.
                    let first = file
                        .comments_in(Span::after(node, next_start?))
                        .next()?
                        .start();
                    return (line_difference(first) <= expected_line_diff).then_some(first);
                }
                let line = file.line_of(from);
                let first = file
                    .comments_in(file.line_span(line).to(file.span()))
                    .next()?
                    .start();
                (i64::from(file.line_of(first) - line) <= expected_line_diff).then_some(first)
            });
        let Some(to) = comment.or_else(|| next_start.filter(|_| !next_is_same_kind)) else {
            return;
        };
        let line_diff = line_difference(to);
        let is_too_far = self.exact_count && comment.is_none() && line_diff > expected_line_diff;
        if line_diff >= expected_line_diff && !is_too_far {
            return;
        }
        let keyword = match after {
            After::Import => "import",
            After::Require(_) => "require",
        };
        let report = match (tool, after) {
            (Tool::Oxlint, After::Import) => cx.report(node, NEWLINE_AFTER_IMPORT),
            (Tool::Oxlint, After::Require(call)) => cx.report(node, NEWLINE_AFTER_IMPORT).called_with(call),
            // ESLint gets the line the node ends on, and the node's start column if it starts on that line, else 0.
            (Tool::Eslint, _) => cx.report_at(
                node.start.max(file.line_span(file.line_of(node.end)).start),
                NEWLINE_AFTER_IMPORT,
            ),
        };
        let mut report = report
            .data("count", self.count)
            .data("line_suffix", if self.count == 1 { "" } else { "s" })
            .data("keyword", keyword);
        if line_diff >= expected_line_diff {
            return;
        }
        if tool == Tool::Oxlint {
            // oxlint's label for its fix.
            report = report.help(match after {
                After::Import => "Add empty line(s) after import",
                After::Require(_) => "Add empty line(s) after require",
            });
        }
        // Upstream checks the `require` calls in `Program:exit`.
        let at = if matches!(after, After::Require(_)) {
            Span::empty(0)
        } else {
            node
        };
        let Some(missing) = cx.repeat_count((expected_line_diff - line_diff) as f64, at) else {
            return;
        };
        report.fix(|fixer| Some(fixer.insert_after(node, fixer.repeat(b'\n', missing)?)));
    }
}
