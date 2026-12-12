use bun_lint::prelude::*;
use bun_lint::types::Type;
use bun_lint::types::tsutils::{
    get_call_signatures_of_type, is_intrinsic_unknown_type, is_thenable_type, union_constituents,
};
use bun_lint::types::utils::{get_static_member_access_value, is_rest_parameter_declaration};
use bun_lint::utils::ts_utils::is_parenless_arrow_function;
use smallvec::SmallVec;

/// Enforce typing arguments in Promise rejection callbacks as `unknown`.
pub struct UseUnknownInCatchCallbackVariable;

const ADD_UNKNOWN_REST_TYPE_ANNOTATION_SUGGESTION: &Message = &Message::new(
    "addUnknownRestTypeAnnotationSuggestion",
    "Add an explicit `: [unknown]` type annotation to the rejection callback rest variable.",
);
const ADD_UNKNOWN_TYPE_ANNOTATION_SUGGESTION: &Message = &Message::new(
    "addUnknownTypeAnnotationSuggestion",
    "Add an explicit `: unknown` type annotation to the rejection callback variable.",
);
const USE_UNKNOWN: &Message = &Message::new(
    "useUnknown",
    "Prefer the safe `: unknown` for a `{{method}}`{{append}} callback variable.",
);
const USE_UNKNOWN_ARRAY_DESTRUCTURING_PATTERN: &Message = &Message::new(
    "useUnknownArrayDestructuringPattern",
    "Prefer the safe `: unknown` for a `{{method}}`{{append}} callback variable. The thrown error may not be iterable.",
);
const USE_UNKNOWN_OBJECT_DESTRUCTURING_PATTERN: &Message = &Message::new(
    "useUnknownObjectDestructuringPattern",
    "Prefer the safe `: unknown` for a `{{method}}`{{append}} callback variable. The thrown error may be nullable, or may not have the expected shape.",
);
const WRONG_REST_TYPE_ANNOTATION_SUGGESTION: &Message =
    &Message::new("wrongRestTypeAnnotationSuggestion", "Change existing type annotation to `: [unknown]`.");
const WRONG_TYPE_ANNOTATION_SUGGESTION: &Message =
    &Message::new("wrongTypeAnnotationSuggestion", "Change existing type annotation to `: unknown`.");

#[derive(Copy, Clone)]
struct PromiseMethod {
    append: &'static str,
    arg_index_to_check: usize,
    method: &'static str,
}

const CATCH: PromiseMethod = PromiseMethod {
    append: "",
    arg_index_to_check: 0,
    method: "catch",
};
const THEN: PromiseMethod = PromiseMethod {
    append: " rejection",
    arg_index_to_check: 1,
    method: "then",
};

fn is_flaggable_handler_type(ty: Type) -> bool {
    for union_part in union_constituents(ty) {
        // This rule doesn't care about anything that isn't a function.
        for call_signature in get_call_signatures_of_type(union_part) {
            let Some(first_param) = call_signature.parameters().first() else {
                continue;
            };
            let mut first_param_type = first_param.get_type();
            if first_param.value_declaration().is_some_and(is_rest_parameter_declaration) {
                if !first_param_type.is_array_type() && !first_param_type.is_tuple_type() {
                    return !first_param_type.is_unresolved();
                }
                match first_param_type.get_type_arguments().first() {
                    Some(element_type) => first_param_type = element_type,
                    None => continue,
                }
            }
            if !is_intrinsic_unknown_type(first_param_type) && !first_param_type.is_unresolved() {
                return true;
            }
        }
    }
    false
}

/// tsgolint only replaces the type. typescript-eslint replaces the annotation, starting at its colon.
fn replace_type_annotation<'a>(fixer: Fixer<'a>, ty: TypeNode<'a>, unknown: &str) -> Fix {
    match fixer.file().language().tool() {
        Tool::Oxlint => fixer.replace(ty.outer_span(), unknown),
        Tool::Eslint => fixer.replace(ty.annotation_span(), [": ", unknown].concat()),
    }
}

/// Reports `argument`, a function whose first parameter is known not to be `unknown`, at that parameter.
fn report<'a>(argument: Func<'a>, info: PromiseMethod, cx: &Cx<'a, UseUnknownInCatchCallbackVariable>) {
    let Some(catch_variable) = argument.params_with_this().next() else {
        return;
    };
    let outer = utils::estree_span(Node::Param(catch_variable));
    let at_variable = |message: &'static Message| cx.report(outer, message).data("method", info.method).data("append", info.append);
    let type_annotation = catch_variable.ty();

    if catch_variable.is_rest() {
        match type_annotation {
            None => at_variable(USE_UNKNOWN).suggest(ADD_UNKNOWN_REST_TYPE_ANNOTATION_SUGGESTION, |fixer| {
                fixer.insert_after(outer, ": [unknown]")
            }),
            Some(ty) => at_variable(USE_UNKNOWN)
                .suggest(WRONG_REST_TYPE_ANNOTATION_SUGGESTION, |fixer| replace_type_annotation(fixer, ty, "[unknown]")),
        };
        return;
    }
    match (catch_variable.pat().tag(), type_annotation) {
        (PatTag::Ident, None) => at_variable(USE_UNKNOWN).suggest(ADD_UNKNOWN_TYPE_ANNOTATION_SUGGESTION, |fixer| {
            let inner = catch_variable.binding_span();
            let file = fixer.file();
            // tsgolint only treats `a => b`, where the `=>` follows the parameter, as having no parentheses.
            // `(a,) => b` has them.
            let is_parenless = match file.language().tool() {
                Tool::Oxlint => {
                    argument.arrow_span().is_some_and(|arrow| skip_trivia(file.text(), inner.end) == arrow.start)
                }
                Tool::Eslint => argument.is_arrow() && is_parenless_arrow_function(argument),
            };
            if is_parenless {
                return vec![fixer.insert_before(inner, "("), fixer.insert_after(inner, ": unknown)")];
            }
            vec![fixer.insert_after(inner, ": unknown")]
        }),
        (PatTag::Ident, Some(ty)) => {
            at_variable(USE_UNKNOWN).suggest(WRONG_TYPE_ANNOTATION_SUGGESTION, |fixer| replace_type_annotation(fixer, ty, "unknown"))
        }
        (PatTag::Array, _) => at_variable(USE_UNKNOWN_ARRAY_DESTRUCTURING_PATTERN),
        (PatTag::Object, _) => at_variable(USE_UNKNOWN_OBJECT_DESTRUCTURING_PATTERN),
        (PatTag::Missing, _) => return,
    };
}

fn check_call<'a>(node: Expr<'a>, cx: &Cx<'a, UseUnknownInCatchCallbackVariable>) {
    let Some(call) = node.as_call() else {
        return;
    };
    let callee = call.callee().with_jsdoc_cast();
    let (ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. }) = callee.kind() else {
        return;
    };
    let is_oxlint = callee.file().language().is_oxlint();
    // `(a?.catch)(..)` calls a `ChainExpression`.
    if callee.is_chain_root() {
        return;
    }
    let value = if is_oxlint { None } else { get_static_member_access_value(callee) };
    let method = if is_oxlint {
        callee.file().type_checker().get_accessed_property_name(callee)
    } else {
        value.as_ref().and_then(|it| it.as_string())
    };
    let info = match method {
        Some(b"catch") => CATCH,
        Some(b"then") => THEN,
        _ => return,
    };

    // The argument to check and all arguments before it must not be spreads.
    let Some(arg_to_check) = call.args().get(info.arg_index_to_check) else {
        return;
    };
    if call.args().iter().take(info.arg_index_to_check + 1).any(|it| it.tag() == ExprTag::Spread) {
        return;
    }
    if !is_thenable_type(callee, obj.ty()) {
        return;
    }

    let mut pending: SmallVec<[Expr<'a>; 4]> = SmallVec::new();
    pending.push(arg_to_check);
    while let Some(candidate) = pending.pop() {
        let candidate = candidate.with_jsdoc_cast();
        match candidate.kind() {
            ExprKind::Binary {
                op: BinOp::And | BinOp::Or | BinOp::Nullish,
                left,
                right,
            } => pending.extend([left, right]),
            ExprKind::Binary {
                op: BinOp::Comma,
                right,
                ..
            } => pending.push(right),
            ExprKind::Cond { yes, no, .. } => pending.extend([yes, no]),
            ExprKind::Fn(func) if is_flaggable_handler_type(candidate.ty()) => report(func, info, cx),
            _ => {}
        }
    }
}

impl Rule for UseUnknownInCatchCallbackVariable {
    const META: Meta = Meta::typescript("use-unknown-in-catch-callback-variable", Kind::Suggestion)
        .has_suggestions()
        .presets(Presets::STRICT_TYPE_CHECKED)
        .requires_types();
    const ON: On = On::new().exprs(&[ExprTag::Call]);
    no_state!();

    fn new(_: &Options) -> Self {
        UseUnknownInCatchCallbackVariable
    }

    fn expr<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        check_call(node, cx);
    }
}
