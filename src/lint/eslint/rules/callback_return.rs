use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::utils::ancestor_memo::AncestorMemo;

/// Require `return` statements after callbacks.
pub struct CallbackReturn {
    callbacks: Vec<Box<[u8]>>,
    /// Matches the calls whose callee could be one of them.
    on: On,
}

const MISSING_RETURN: &Message =
    &Message::new("missingReturn", "Expected return with your callback function.");

/// ESLint's `containsOnlyIdentifiers`: an identifier, or member accesses that start with one.
fn contains_only_identifiers(mut e: Expr) -> bool {
    loop {
        match e.kind() {
            ExprKind::Ident(_) => return true,
            // `(a?.b).c` has a `ChainExpression` in it.
            ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } if !e.is_chain_root() => e = obj,
            _ => return false,
        }
    }
}

/// ESLint's `isCallbackExpression`: `statement` is `cb()`, `cb && cb()` or similar.
fn is_callback_expression<'a>(call: Expr<'a>, statement: Option<Stmt<'a>>) -> bool {
    let Some(StmtKind::Expr(expression)) = statement.map(Stmt::kind) else {
        return false;
    };
    // `cb?.()` is in a `ChainExpression`.
    if call.is_chain_root() {
        return false;
    }
    expression == call
        || matches!(expression.kind(), ExprKind::Binary { op, right, .. } if op != BinOp::Comma && right == call)
}

/// The enclosing node that decides whether the calls inside it are fine.
#[derive(Copy, Clone)]
enum Enclosing<'a> {
    /// A `return`, or an arrow function.
    Returned,
    FunctionBody(List<'a, Stmt<'a>>),
    /// Any other block.
    Block(List<'a, Stmt<'a>>),
}

#[derive(Default)]
pub struct State<'a> {
    enclosing: AncestorMemo<'a, Enclosing<'a>>,
    /// ESLint's `getUpperFunction`.
    functions: AncestorMemo<'a, Func<'a>>,
}

impl Rule for CallbackReturn {
    const META: Meta = Meta::eslint("callback-return", Kind::Suggestion).deprecated();
    const ON: On = On::new().exprs(&[ExprTag::Call]);
    type State<'a> = State<'a>;

    fn new(options: &Options) -> Self {
        let callbacks: Vec<Box<[u8]>> = match options.get(0).and_then(Json::as_array) {
            Some(names) => names.iter().filter_map(Json::as_str).map(Box::from).collect(),
            None => [&b"callback"[..], b"cb", b"next"].into_iter().map(Box::from).collect(),
        };
        let is_word = |it: &[u8]| !it.is_empty() && it.iter().all(|it| it.is_ascii_alphanumeric() || matches!(it, b'_' | b'$'));
        let mut on = On::new();
        for callback in &callbacks {
            on = match strings::rsplit_once_char(callback, b'.') {
                None if is_word(callback) => on.function_call(callback),
                Some((_, name)) if is_word(name) => on.method_call(name),
                _ => Self::ON,
            };
        }
        CallbackReturn { callbacks, on }
    }

    fn narrow<'a>(&self, _: &'a File<'a>) -> On {
        self.on
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<State<'a>> {
        Some(State::default())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(call) = e.as_call() else {
            return;
        };
        let callee = call.callee();
        if !matches!(callee.tag(), ExprTag::Ident | ExprTag::Dot | ExprTag::Index) {
            return;
        }
        let text = callee.text();
        if !self.callbacks.iter().any(|it| **it == *text) || !contains_only_identifiers(callee) {
            return;
        }

        let enclosing = cx.state.enclosing.find(Node::Expr(e), |child, ancestor| match ancestor {
            Node::Stmt(statement) => match statement.kind() {
                StmtKind::Return(_) => Some(Enclosing::Returned),
                StmtKind::Block(body) => Some(Enclosing::Block(body)),
                _ => None,
            },
            Node::Func(func) => match (child, func.body_statements()) {
                (Node::Stmt(_), Some(body)) if func.kind() != FnKind::StaticBlock => {
                    Some(Enclosing::FunctionBody(body))
                }
                _ if func.is_arrow() => Some(Enclosing::Returned),
                _ => None,
            },
            _ => None,
        });
        if matches!(enclosing, Some(Enclosing::Returned)) {
            return;
        }
        if let Some(Enclosing::FunctionBody(body) | Enclosing::Block(body)) = enclosing {
            let mut from_last = body.iter().rev();
            let (last, before_last) = (from_last.next(), from_last.next());
            if matches!(enclosing, Some(Enclosing::FunctionBody(_))) && is_callback_expression(e, last) {
                return;
            }
            if last.is_some_and(|it| it.tag() == StmtTag::Return) && is_callback_expression(e, before_last) {
                return;
            }
        }

        if cx.state.functions.find(Node::Expr(e), |_, it| ast_utils::as_function(it)).is_some() {
            cx.report(e, MISSING_RETURN);
        }
    }
}
