use bun_lint::prelude::*;
use bun_lint_oxlint::ast_util::{parent_node, static_property_name};
use bun_lint::utils::ts_scope::reference_contains_type_query;

/// Disallow the use of `console`.
pub struct NoConsole {
    allowed: Vec<Box<[u8]>>,
}

const UNEXPECTED: &Message = &Message::new("unexpected", "Unexpected console statement.");
const LIMITED: &Message = &Message::new(
    "limited",
    "Unexpected console statement. Only these console methods are allowed: {{ allowed }}.",
);
const REMOVE_CONSOLE: &Message =
    &Message::new("removeConsole", "Remove the console.{{ propertyName }}().");
const REMOVE_METHOD_CALL: &Message =
    &Message::new("removeMethodCall", "Remove the console method call.");

/// True if removing `statement` could make the code after it continue the code before it.
fn maybe_asi_hazard(statement: Stmt<'_>) -> bool {
    let file = statement.file();
    let (Some(before), Some(after)) = (file.token_before(statement), file.token_after(statement))
    else {
        return false;
    };
    matches!(after.text().first(), Some(b'-' | b'[' | b'(' | b'/' | b'+' | b'`'))
        && !after.is("++")
        && !after.is("--")
        && !matches!(before.text(), b":" | b";" | b"{")
}

/// Returns the statement that consists of a call to `member`, if it can be removed.
fn removable_statement(member: Expr<'_>) -> Option<Stmt<'_>> {
    let call = member.parent().as_expr()?;
    if call.as_call()?.callee() != member || call.is_in_optional_chain() {
        return None;
    }
    let statement = call.parent().as_stmt()?;
    (statement.tag() == StmtTag::Expr
        && ast_utils::is_statement_list_parent(statement.parent())
        && !maybe_asi_hazard(statement))
    .then_some(statement)
}

/// What oxlint's suggestion leaves in place of the call.
enum Replacement {
    Nothing,
    /// Where a statement or body is required.
    EmptyBlock,
    /// Where a value is required.
    Undefined,
}

/// oxlint's `remove_console`, for a `member` that's directly in a call. Returns the span to replace and the
/// replacement.
fn oxlint_replacement(member: Expr) -> Option<(Span, Replacement)> {
    let call = parent_node(member)?.as_expr().filter(|it| it.tag() == ExprTag::Call)?;
    if call.is_chain_root() {
        return Some((call.span(), Replacement::Nothing));
    }
    let needs_statement = |it: Stmt| {
        matches!(it.tag(), StmtTag::If | StmtTag::While | StmtTag::For | StmtTag::ForIn | StmtTag::ForOf)
    };
    let replacement = match call.parent() {
        Node::Stmt(statement) if statement.tag() == StmtTag::Expr => {
            let is_body = matches!(statement.parent(), Node::Stmt(parent) if needs_statement(parent));
            return Some((statement.span(), if is_body { Replacement::EmptyBlock } else { Replacement::Nothing }));
        }
        Node::Stmt(parent) if needs_statement(parent) => Replacement::EmptyBlock,
        Node::Func(func) if func.is_arrow() => Replacement::EmptyBlock,
        Node::Expr(parent) if parent.tag() == ExprTag::Cond || parent.binary_op() == Some(BinOp::Comma) => {
            Replacement::Undefined
        }
        Node::Prop(prop) if prop.kind() == PropKind::Init && !prop.is_jsx_attribute() => Replacement::Undefined,
        _ => Replacement::Nothing,
    };
    Some((call.outer_span(), replacement))
}

impl NoConsole {
    fn is_allowed(&self, member: Expr) -> bool {
        !self.allowed.is_empty()
            && ast_utils::get_static_property_name(member)
                .is_some_and(|name| !name.is_empty() && self.allowed.iter().any(|it| **it == *name))
    }
}

impl Rule for NoConsole {
    const META: Meta = Meta::eslint("no-console", Kind::Suggestion).has_suggestions().reports_at_the_end();
    const ON: On = On::new().exprs(&[ExprTag::Dot, ExprTag::Index]);
    /// `console`
    type State<'a> = Name<'a>;

    fn new(options: &Options) -> Self {
        let allowed = options.object(0).strings("allow");
        NoConsole {
            allowed: allowed.into_iter().map(|it| it.as_bytes().into()).collect(),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<Name<'a>> {
        file.mentions("console").then(|| file.name_of("console"))
    }

    fn expr<'a>(&self, member: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(obj) = member.object() else {
            return;
        };
        if obj.as_ident() != Some(cx.state) || self.is_allowed(member) || member.is_jsx_tag_name() {
            return;
        }
        // oxlint doesn't report `console[a]` or `console[0]`.
        if cx.language().is_oxlint() && member.tag() == ExprTag::Index && static_property_name(member).is_none() {
            return;
        }
        let Some(reference) = obj.reference() else {
            return;
        };
        if reference.symbol().is_some() || reference_contains_type_query(reference) {
            return;
        }
        // For oxlint the span ends with the name, before the `]`.
        let report_span = match member.kind() {
            ExprKind::Index { index, .. } if cx.language().is_oxlint() => member.span().to(index.span()),
            _ => member.span(),
        };
        let report = match self.allowed.is_empty() {
            true => cx.report(report_span, UNEXPECTED),
            false => cx.report(report_span, LIMITED).data("allowed", self.allowed.join(&b", "[..])),
        };
        if cx.language().is_oxlint() {
            if let Some((at, replacement)) = oxlint_replacement(member) {
                let replace_with = |text: &'static str| move |fixer: Fixer<'a>| fixer.replace(at, text);
                match replacement {
                    Replacement::Nothing => report.suggest(REMOVE_METHOD_CALL, replace_with("")),
                    Replacement::EmptyBlock => report.suggest(REMOVE_METHOD_CALL, replace_with("{}")),
                    Replacement::Undefined => report.suggest_dangerously(REMOVE_METHOD_CALL, replace_with("undefined")),
                };
            }
            return;
        }
        let remove = |fixer: Fixer<'a>| removable_statement(member).map(|it| fixer.remove(it));
        match member.kind() {
            ExprKind::Dot { name, .. } => {
                let name = name.bytes();
                let name = name.strip_prefix(b"#").unwrap_or(name);
                report.suggest_with(REMOVE_CONSOLE, &[("propertyName", name)], remove);
            }
            _ => {
                report.suggest(REMOVE_METHOD_CALL, remove);
            }
        }
    }
}
