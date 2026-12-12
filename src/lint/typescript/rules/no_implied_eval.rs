use crate::rules::no_wrapper_object_types::GlobalFunctions;
use bun_lint::prelude::*;
use bun_lint::types::{SymbolFlags, TypeFlags};
use bun_lint::types::utils::is_builtin_symbol_like;
use bun_lint::utils::ts_scope::is_reference_to_global_function;

/// Disallow the use of `eval()`-like functions.
pub struct NoImpliedEval;

const NO_FUNCTION_CONSTRUCTOR: &Message = &Message::new(
    "noFunctionConstructor",
    "Implied eval. Do not use the Function constructor to create functions.",
);
const NO_IMPLIED_EVAL_ERROR: &Message =
    &Message::new("noImpliedEvalError", "Implied eval. Consider passing a function.");

const FUNCTION_CONSTRUCTOR: &str = "Function";
const GLOBAL_CANDIDATES: [&str; 3] = ["global", "globalThis", "window"];
const EVAL_LIKE_FUNCTIONS: [&str; 4] = ["execScript", "setImmediate", "setInterval", "setTimeout"];

fn is_global_candidate(object: Expr) -> bool {
    object.as_ident().is_some_and(|name| name.is_any(&GLOBAL_CANDIDATES))
}

fn get_callee_name(node: Expr<'_>, tool: Tool) -> Option<Name<'_>> {
    let node = node.with_jsdoc_cast();
    match node.kind() {
        ExprKind::Ident(name) => Some(name),
        // A `ChainExpression` for ESLint.
        _ if node.is_chain_root() => None,
        ExprKind::Dot { obj, name, .. } if is_global_candidate(obj) && !name.bytes().starts_with(b"#") => {
            Some(name.name())
        }
        ExprKind::Index { obj, index, .. } if is_global_candidate(obj) => match index.kind() {
            ExprKind::String(name) => Some(name),
            // tsgolint only takes a computed member's name from a string literal.
            ExprKind::Ident(name) if tool == Tool::Eslint => Some(name),
            _ => None,
        },
        _ => None,
    }
}

fn is_function_type(node: Expr) -> bool {
    let ty = node.ty();
    ty.is_unresolved()
        // An `any` could be anything. Upstream treats it as a string.
        || node.file().language().has_no_foreign_config() && ty.has_flags(TypeFlags::ANY)
        || ty.get_symbol().is_some_and(|symbol| symbol.has_flags(SymbolFlags::FUNCTION | SymbolFlags::METHOD))
        || is_builtin_symbol_like(ty, FUNCTION_CONSTRUCTOR)
        || !ty.get_call_signatures().is_empty()
}

// tsgolint has no `ChainExpression`, and it only looks at an identifier or a `PropertyAccessExpression`'s name.
fn is_bind(node: Expr, tool: Tool) -> bool {
    match node.kind() {
        ExprKind::Ident(name) => name.is("bind"),
        ExprKind::Dot { name, .. } if !node.is_chain_root() || (tool == Tool::Oxlint && !node.is_parenthesized()) => {
            name.name().is("bind")
        }
        ExprKind::Index { index, .. } if tool == Tool::Eslint && !node.is_chain_root() => is_bind(index, tool),
        _ => false,
    }
}

fn is_function(node: Expr, tool: Tool) -> bool {
    let node = node.with_jsdoc_cast();
    match node.kind() {
        ExprKind::Fn(_) => true,
        ExprKind::String(_)
        | ExprKind::Number(_)
        | ExprKind::BigInt(_)
        | ExprKind::True
        | ExprKind::False
        | ExprKind::Null
        | ExprKind::Decimal(_)
        | ExprKind::Regex(_)
        | ExprKind::Template(_) => false,
        ExprKind::Call(call) if tool == Tool::Oxlint || !node.is_chain_root() => {
            is_bind(call.callee(), tool) || is_function_type(node)
        }
        _ => is_function_type(node),
    }
}

impl Rule for NoImpliedEval {
    const META: Meta = Meta::typescript("no-implied-eval", Kind::Suggestion)
        .presets(Presets::RECOMMENDED_TYPE_CHECKED)
        .requires_types()
        .extends_base_rule("no-implied-eval");
    const ON: On = On::new().enter(NodeTags::new().exprs(&[ExprTag::Call, ExprTag::New]));
    type State<'a> = GlobalFunctions<'a>;

    fn new(_: &Options) -> Self {
        NoImpliedEval
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<GlobalFunctions<'a>> {
        Some(GlobalFunctions::default())
    }

    // Outer node first, as upstream: `Function()` as an argument of `setTimeout` is reported twice at the same
    // location.
    fn enter<'a>(&self, node: Node<'a>, cx: &mut Cx<'a, Self>) {
        let Node::Expr(node) = node else {
            return;
        };
        let (ExprKind::Call(call) | ExprKind::New(call)) = node.kind() else {
            return;
        };
        let tool = cx.language().tool();
        let Some(callee_name) = get_callee_name(call.callee(), tool) else {
            return;
        };
        if callee_name.is(FUNCTION_CONSTRUCTOR) {
            let ty = call.callee().ty();
            if !ty.is_unresolved()
                && (ty.get_symbol().is_none() || is_builtin_symbol_like(ty, "FunctionConstructor"))
            {
                cx.report(node, NO_FUNCTION_CONSTRUCTOR);
            }
            return;
        }
        let Some(handler) = call.args().first() else {
            return;
        };
        if !callee_name.is_any(&EVAL_LIKE_FUNCTIONS) || is_function(handler, tool) {
            return;
        }
        if tool == Tool::Oxlint {
            // tsgolint asks the checker for the callee's symbol. One that's declared in this file isn't the global.
            let is_declared_in_file = call
                .callee()
                .ts_symbol()
                .is_some_and(|symbol| symbol.declarations().any(|declaration| declaration.is_in_linted_file()));
            if !is_declared_in_file {
                let report = match handler.is_parenthesized() {
                    true => cx.report(handler.outer_span(), NO_IMPLIED_EVAL_ERROR),
                    false => cx.report(handler, NO_IMPLIED_EVAL_ERROR),
                };
                report.claims(node);
            }
            return;
        }
        if *cx
            .state
            .entry((Node::Expr(node).scope(), callee_name))
            .or_insert_with(|| is_reference_to_global_function(callee_name, node))
        {
            cx.report(handler, NO_IMPLIED_EVAL_ERROR);
        }
    }
}
