use bun_lint::prelude::*;
use bun_lint::types::tsutils::{
    get_call_signatures_of_type, is_intrinsic_void_type, is_type_flag_set, union_constituents,
};
use bun_lint::types::utils::{get_constrained_type_at_location, is_certainly_void, is_type_inferred_from};
use bun_lint::types::{SyntaxKind, TsNode, Type, TypeFlags};
use bun_lint::utils::ts_utils::get_parent_function_node;

/// Require expressions of type void to appear in statement position.
pub struct NoConfusingVoidExpression {
    ignore_arrow_shorthand: bool,
    ignore_void_operator: bool,
    ignore_void_returning_functions: bool,
}

const INVALID_VOID_EXPR: &Message = &Message::new(
    "invalidVoidExpr",
    "Placing a void expression inside another expression is forbidden. Move it to its own statement instead.",
);
const INVALID_VOID_EXPR_ARROW: &Message = &Message::new(
    "invalidVoidExprArrow",
    "Returning a void expression from an arrow function shorthand is forbidden. Please add braces to the arrow function.",
);
const INVALID_VOID_EXPR_ARROW_WRAP_VOID: &Message = &Message::new(
    "invalidVoidExprArrowWrapVoid",
    "Void expressions returned from an arrow function shorthand must be marked explicitly with the `void` operator.",
);
const INVALID_VOID_EXPR_RETURN: &Message = &Message::new(
    "invalidVoidExprReturn",
    "Returning a void expression from a function is forbidden. Please move it before the `return` statement.",
);
const INVALID_VOID_EXPR_RETURN_LAST: &Message = &Message::new(
    "invalidVoidExprReturnLast",
    "Returning a void expression from a function is forbidden. Please remove the `return` statement.",
);
const INVALID_VOID_EXPR_RETURN_WRAP_VOID: &Message = &Message::new(
    "invalidVoidExprReturnWrapVoid",
    "Void expressions returned from a function must be marked explicitly with the `void` operator.",
);
const INVALID_VOID_EXPR_WRAP_VOID: &Message = &Message::new(
    "invalidVoidExprWrapVoid",
    "Void expressions used inside another expression must be moved to its own statement or marked explicitly with the `void` operator.",
);
const VOID_EXPR_WRAP_VOID: &Message =
    &Message::new("voidExprWrapVoid", "Mark with an explicit `void` operator.");

#[derive(Copy, Clone)]
enum InvalidAncestor<'a> {
    ArrowFunctionExpression(Func<'a>),
    /// With its argument.
    ReturnStatement(Stmt<'a>, Expr<'a>),
    Other,
}

/// Checks the call itself: `/** @type {number} */ (f())` is still a void expression inside another expression.
fn is_void_like_at(node: Expr) -> bool {
    is_type_flag_set(get_constrained_type_at_location(node.ts_node()), TypeFlags::VOID_LIKE)
}

fn wrap_void_fix(fixer: Fixer, node: Expr) -> Fix {
    fixer.replace(node, [&b"void "[..], node.text()].concat())
}

/// True if the `return` statement is the last statement of a function body.
fn is_final_return(node: Stmt) -> bool {
    match node.parent() {
        Node::Func(func) if func.kind() != FnKind::StaticBlock => {
            func.body_statements().and_then(|body| body.last()) == Some(node)
        }
        _ => false,
    }
}

/// True if the statement's parent in ESLint is a `BlockStatement`.
fn is_in_block_statement(node: Stmt) -> bool {
    match node.parent() {
        Node::Stmt(parent) => matches!(parent.kind(), StmtKind::Block(_)),
        Node::Func(func) => func.kind() != FnKind::StaticBlock,
        _ => false,
    }
}

/// True if the node, at the start of a line, would prevent semicolon insertion at the end of the previous line.
fn is_preventing_asi(node: Expr) -> bool {
    let start_token = node.file().first_token(node);
    start_token.is_some_and(|it| matches!(it.value(), b"(" | b"[" | b"`"))
}

/// Returns `return_value` as a statement, followed by `after`.
fn new_return_stmt_text(return_value: Expr, after: &str) -> Vec<u8> {
    let mut text = Vec::new();
    if is_preventing_asi(return_value) {
        text.push(b';');
    }
    text.extend_from_slice(return_value.text());
    text.extend_from_slice(after.as_bytes());
    text
}

/// tsgolint's replacement for the `return` statement: everything after the keyword, preceded by a `;` if it begins with
/// a `(` or a `[`, and followed by `after`.
fn tsgolint_return_stmt_text(statement: Stmt, return_value: Expr, after: &str) -> Vec<u8> {
    let rest = statement.file().slice(Span::after(keyword_of(statement), statement.span().end));
    [tsgolint_prefix(return_value).as_bytes(), rest, after.as_bytes()].concat()
}

/// The span of the `return` keyword.
fn keyword_of(statement: Stmt) -> Span {
    let start = statement.span().start;
    Span::new(start, start + "return".len() as u32)
}

fn tsgolint_prefix(return_value: Expr) -> &'static str {
    let first = return_value.file().text().get(return_value.outer_span().start as usize);
    if matches!(first, Some(b'(' | b'[')) { ";" } else { "" }
}

fn function_declaration_allows_empty_return(function_node: Func) -> bool {
    let Some(return_type) = function_node.return_type() else {
        return true;
    };
    let declared_return_type = return_type.ty();
    let resolved_return_type = match function_node.is_async() {
        true => declared_return_type.get_awaited_type().unwrap_or(declared_return_type),
        false => declared_return_type,
    };
    union_constituents(resolved_return_type)
        .iter()
        .any(|part| is_type_flag_set(part, TypeFlags::ANY | TypeFlags::VOID_LIKE))
}

/// `target_node` is the `return` statement's argument or the arrow function's body.
fn can_fix<'a>(target_node: Expr<'a>, function_node: Option<Func<'a>>) -> bool {
    // tsgolint doesn't check the function's declared return type.
    is_void_like_at(target_node)
        && (target_node.file().language().is_oxlint()
            || function_node.is_some_and(function_declaration_allows_empty_return))
}

/// True if nobody can miss what `return_value` gives: it's `undefined`, or the caller expects nothing from `function_node`.
fn is_ignorable<'a>(return_value: Expr<'a>, function_node: Option<Func<'a>>) -> bool {
    is_certainly_void(return_value) || function_node.is_some_and(returns_to_nobody)
}

/// The type that the parameter for `argument` is declared with, where type parameters are still type parameters.
fn declared_type_of_argument(argument: Expr<'_>) -> Option<Type<'_>> {
    let Node::Expr(parent) = argument.parent() else {
        return None;
    };
    let (ExprKind::Call(call) | ExprKind::New(call)) = parent.kind() else {
        return None;
    };
    let index = call.args().iter().position(|it| it == argument)?;
    let declaration = parent.resolved_signature()?.declaration()?;
    let is_parameter =
        |it: &TsNode| it.kind() == SyntaxKind::Parameter && it.name().is_none_or(|name| name.text() != b"this");
    let parameter = declaration.children().filter(is_parameter).nth(index)?;
    Some(parameter.type_node()?.get_type_from_type_node())
}

/// True if the type that `function_node` is expected to have, or is written with, returns `void`. An `async` function's
/// caller can wait for what it returns.
fn returns_to_nobody(function_node: Func) -> bool {
    if function_node.is_async() || function_node.is_generator() {
        return false;
    }
    if let Some(return_type) = function_node.return_type() {
        return is_intrinsic_void_type(return_type.ty());
    }
    let returns_void = |ty: Type| {
        let signatures = get_call_signatures_of_type(ty.get_non_nullable_type());
        !signatures.is_empty() && signatures.iter().all(|it| is_intrinsic_void_type(it.get_return_type()))
    };
    match (function_node.kind(), function_node.owner()) {
        (FnKind::Arrow | FnKind::Expr, Node::Expr(expression)) => match declared_type_of_argument(expression) {
            // In `map(() => f())` the `void` comes from `f`, and `map` uses what it gets.
            Some(declared) => returns_void(declared),
            None => {
                !is_type_inferred_from(expression)
                    && expression.ts_node().get_contextual_type().is_some_and(returns_void)
            }
        },
        (FnKind::Constructor | FnKind::Setter, _) => true,
        _ => false,
    }
}

fn includes_void(ty: Type) -> bool {
    union_constituents(ty).iter().any(is_intrinsic_void_type)
}

fn is_function_return_type_includes_void(function_type: Type, tool: Tool) -> bool {
    // tsgolint asks the checker, which returns the signatures of every constituent of an intersection.
    if tool == Tool::Oxlint {
        return function_type
            .get_call_signatures()
            .iter()
            .any(|signature| includes_void(signature.get_return_type()));
    }
    get_call_signatures_of_type(function_type)
        .iter()
        .any(|signature| includes_void(signature.get_return_type()))
}

fn is_void_returning_function_node(function_node: Func) -> bool {
    if let Some(return_type) = function_node.return_type() {
        return includes_void(return_type.ty());
    }
    // Declarations and methods have no contextual type.
    match (function_node.kind(), function_node.owner()) {
        (FnKind::Arrow | FnKind::Expr, Node::Expr(expression)) => {
            let tool = expression.file().language().tool();
            expression.ts_node().get_contextual_type().is_some_and(|function_type| {
                union_constituents(function_type)
                    .iter()
                    .any(|part| is_function_return_type_includes_void(part, tool))
            })
        }
        _ => false,
    }
}

impl NoConfusingVoidExpression {
    /// Returns the void expression's closest invalid ancestor. Anything but an `ExpressionStatement` is invalid, except
    /// for expressions that can be used for short-circuiting, whose parents are checked instead.
    fn find_invalid_ancestor<'a>(&self, mut node: Expr<'a>) -> Option<InvalidAncestor<'a>> {
        loop {
            if node.with_jsdoc_cast() != node {
                return Some(InvalidAncestor::Other);
            }
            match node.parent() {
                Node::Expr(parent) => match parent.kind() {
                    ExprKind::Binary { op: BinOp::Comma, right, .. } => {
                        // For tsgolint every comma's right operand is invalid, even in the middle of a sequence.
                        let is_invalid = right == node
                            && (node.file().language().is_oxlint() || utils::is_sequence_root(parent));
                        return is_invalid.then_some(InvalidAncestor::Other);
                    }
                    ExprKind::Binary { op: BinOp::And | BinOp::Or | BinOp::Nullish, right, .. }
                        if right == node =>
                    {
                        node = parent;
                    }
                    ExprKind::Cond { yes, no, .. } if yes == node || no == node => node = parent,
                    ExprKind::Unary { op: UnOp::Void, .. } if self.ignore_void_operator => return None,
                    _ => return Some(InvalidAncestor::Other),
                },
                Node::Stmt(parent) => {
                    return match parent.kind() {
                        StmtKind::Expr(_) => None,
                        StmtKind::Return(Some(argument)) => {
                            Some(InvalidAncestor::ReturnStatement(parent, argument))
                        }
                        _ => Some(InvalidAncestor::Other),
                    };
                }
                Node::Func(parent) if parent.is_arrow() => {
                    return (!self.ignore_arrow_shorthand)
                        .then_some(InvalidAncestor::ArrowFunctionExpression(parent));
                }
                _ => return Some(InvalidAncestor::Other),
            }
        }
    }

    fn check_arrow_function<'a>(&self, node: Expr<'a>, arrow_function: Func<'a>, cx: &Cx<'a, Self>) {
        if self.ignore_void_returning_functions && is_void_returning_function_node(arrow_function) {
            return;
        }
        if self.ignore_void_operator {
            cx.report(node, INVALID_VOID_EXPR_ARROW_WRAP_VOID).fix(|fixer| wrap_void_fix(fixer, node));
            return;
        }
        let FnBody::Expr(body) = arrow_function.body() else {
            return;
        };
        let is_safe = || is_ignorable(body, Some(arrow_function));
        cx.report(node, INVALID_VOID_EXPR_ARROW).fix_where_safe(is_safe, |fixer| {
            if !can_fix(body, Some(arrow_function)) {
                return None;
            }
            let arrow_token = arrow_function.arrow_span()?;
            let (body, whole) = (body.span(), arrow_function.estree_span());
            // For tsgolint a node begins where the previous token ends.
            let file = fixer.file();
            if file.language().is_oxlint() {
                let text = file.slice(Span::new(file.end_of_token_before(body.start), body.end));
                return Some(vec![fixer.replace(Span::after(arrow_token, whole.end), [&b"{ "[..], text, b"; }"].concat())]);
            }
            Some(vec![
                fixer.replace(arrow_token.between(body), " { "),
                fixer.replace(Span::new(body.end, whole.end), "; }"),
            ])
        });
    }

    fn check_return_statement<'a>(
        &self,
        node: Expr<'a>,
        statement: Stmt<'a>,
        return_value: Expr<'a>,
        cx: &Cx<'a, Self>,
    ) {
        if self.ignore_void_returning_functions
            && get_parent_function_node(statement).is_some_and(is_void_returning_function_node)
        {
            return;
        }
        if self.ignore_void_operator {
            cx.report(node, INVALID_VOID_EXPR_RETURN_WRAP_VOID).fix(|fixer| wrap_void_fix(fixer, node));
            return;
        }
        let is_safe = || is_ignorable(return_value, get_parent_function_node(statement));
        if is_final_return(statement) {
            // Remove the `return` keyword.
            cx.report(node, INVALID_VOID_EXPR_RETURN_LAST).fix_where_safe(is_safe, |fixer| {
                can_fix(return_value, get_parent_function_node(statement)).then(|| {
                    match fixer.file().language().tool() {
                        // tsgolint only touches the keyword, so another rule's fix to the rest still applies.
                        Tool::Oxlint => fixer.replace(keyword_of(statement), tsgolint_prefix(return_value)),
                        Tool::Eslint => fixer.replace(statement, new_return_stmt_text(return_value, ";")),
                    }
                })
            });
            return;
        }
        // Move it before the `return` keyword.
        cx.report(node, INVALID_VOID_EXPR_RETURN).fix_where_safe(is_safe, |fixer| {
            let mut new_return_stmt_text = match fixer.file().language().tool() {
                Tool::Oxlint => tsgolint_return_stmt_text(statement, return_value, "; return;"),
                Tool::Eslint => new_return_stmt_text(return_value, "; return;"),
            };
            if !is_in_block_statement(statement) {
                // `if (cond) return console.error();`
                new_return_stmt_text = [&b"{ "[..], &new_return_stmt_text[..], b" }"].concat();
            }
            fixer.replace(statement, new_return_stmt_text)
        });
    }
}

impl Rule for NoConfusingVoidExpression {
    const META: Meta = Meta::typescript("no-confusing-void-expression", Kind::Problem)
        .fixable(Fixable::Code)
        .has_suggestions()
        .presets(Presets::STRICT_TYPE_CHECKED)
        .requires_types();
    const ON: On = On::new().exprs(&[ExprTag::Await, ExprTag::Call, ExprTag::TaggedTemplate]);
    no_state!();

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        NoConfusingVoidExpression {
            ignore_arrow_shorthand: options.bool_or("ignoreArrowShorthand", false),
            ignore_void_operator: options.bool_or("ignoreVoidOperator", false),
            ignore_void_returning_functions: options.bool_or("ignoreVoidReturningFunctions", false),
        }
    }

    fn expr<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(invalid_ancestor) = self.find_invalid_ancestor(node) else {
            return;
        };
        if !is_void_like_at(node) {
            return;
        }
        match invalid_ancestor {
            InvalidAncestor::ArrowFunctionExpression(arrow_function) => {
                self.check_arrow_function(node, arrow_function, cx);
            }
            InvalidAncestor::ReturnStatement(statement, return_value) => {
                self.check_return_statement(node, statement, return_value, cx);
            }
            InvalidAncestor::Other if self.ignore_void_operator => {
                cx.report(node, INVALID_VOID_EXPR_WRAP_VOID)
                    .suggest(VOID_EXPR_WRAP_VOID, |fixer| wrap_void_fix(fixer, node));
            }
            InvalidAncestor::Other => {
                cx.report(node, INVALID_VOID_EXPR);
            }
        }
    }
}
