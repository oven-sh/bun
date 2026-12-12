use bun_lint::prelude::*;
use bun_lint::regex;

/// Disallow explicit type declarations for variables or parameters initialized to a number, string, or boolean.
pub struct NoInferrableTypes {
    ignore_parameters: bool,
    ignore_properties: bool,
}

const NO_INFERRABLE_TYPE: &Message = &Message::new(
    "noInferrableType",
    "Type {{type}} trivially inferred from a {{type}} literal, remove type annotation.",
);

fn is_function_call(init: Expr<'_>, name: &str) -> bool {
    init.as_call().is_some_and(|call| call.callee().is_ident(name))
}

/// True if `new RegExp` accepts the literal. If not, the `value` of typescript-estree's `Literal` is `null`.
fn is_valid_regex(literal: Expr<'_>) -> bool {
    regex::validate_literal(literal.text(), regex::Options::default(), &mut regex::Ignore).is_ok()
}

/// Returns the operand if `init` is a unary expression with one of `operators`, and `init` otherwise.
fn without_unary_prefix<'a>(init: Expr<'a>, operators: &[UnOp]) -> Expr<'a> {
    match init.kind() {
        ExprKind::Unary { op, operand } if operators.contains(&op) => operand,
        _ => init,
    }
}

/// typescript-eslint's `isInferrable`: the name of the type `annotation`, if `init` would be inferred as that type.
fn inferrable_type(annotation: TypeNode<'_>, init: Expr<'_>) -> Option<&'static str> {
    // oxlint treats a literal type like its base type, and except for strings it looks through type assertions on
    // `init`.
    let is_oxlint = init.file().language().is_oxlint();
    let kind = match annotation.kind() {
        _ if is_oxlint && (annotation.is_parenthesized() || annotation.text().starts_with(b"`")) => return None,
        TypeKind::StringLit(_) if is_oxlint => TypeKind::Keyword(Keyword::String),
        TypeKind::NumberLit(value) if is_oxlint && value.is_sign_positive() => TypeKind::Keyword(Keyword::Number),
        TypeKind::BigIntLit { negative: false, .. } if is_oxlint => TypeKind::Keyword(Keyword::BigInt),
        TypeKind::BoolLit(_) if is_oxlint => TypeKind::Keyword(Keyword::Boolean),
        kind => kind,
    };
    let init = match kind {
        TypeKind::Keyword(Keyword::String) => init,
        _ if is_oxlint => init.skip_type_wrappers(),
        _ => init,
    };
    let (name, is_inferrable) = match kind {
        TypeKind::Keyword(Keyword::BigInt) => {
            let unwrapped = without_unary_prefix(init, &[UnOp::Minus]);
            ("bigint", is_function_call(unwrapped, "BigInt") || ast_utils::is_literal(unwrapped))
        }
        TypeKind::Keyword(Keyword::Boolean) => (
            "boolean",
            matches!(
                init.kind(),
                ExprKind::Unary { op: UnOp::Not, .. } | ExprKind::True | ExprKind::False
            ) || is_function_call(init, "Boolean"),
        ),
        TypeKind::Keyword(Keyword::Number) => {
            let unwrapped = without_unary_prefix(init, &[UnOp::Plus, UnOp::Minus]);
            let is_number = match unwrapped.kind() {
                ExprKind::Number(_) => true,
                ExprKind::Ident(name) => name.is_any(&["Infinity", "NaN"]),
                _ => is_function_call(unwrapped, "Number"),
            };
            ("number", is_number)
        }
        TypeKind::Keyword(Keyword::Null) => {
            let is_null = match init.kind() {
                ExprKind::Null => true,
                ExprKind::Regex(_) => !is_valid_regex(init),
                _ => false,
            };
            ("null", is_null)
        }
        TypeKind::Keyword(Keyword::String) => (
            "string",
            matches!(init.kind(), ExprKind::String(_) | ExprKind::Template(_))
                || is_function_call(init, "String"),
        ),
        TypeKind::Keyword(Keyword::Symbol) => ("symbol", is_function_call(init, "Symbol")),
        TypeKind::Keyword(Keyword::Undefined) => (
            "undefined",
            matches!(init.kind(), ExprKind::Unary { op: UnOp::Void, .. }) || init.is_ident("undefined"),
        ),
        TypeKind::Ref { name, .. } if name.is("RegExp") => {
            let is_regexp = match init.kind() {
                ExprKind::Regex(_) => is_valid_regex(init),
                ExprKind::New(call) | ExprKind::Call(call) => call.callee().is_ident("RegExp"),
                _ => false,
            };
            ("RegExp", is_regexp)
        }
        _ => return None,
    };
    is_inferrable.then_some(name)
}

/// `at` returns the range of ESLint's node. `removes_token_before` makes the fix also remove the `?` or `!` before the
/// annotation.
fn check<'a>(
    at: impl FnOnce() -> Span,
    annotation: Option<TypeNode<'a>>,
    init: Option<Expr<'a>>,
    removes_token_before: bool,
    cx: &Cx<'a, NoInferrableTypes>,
) {
    let (Some(annotation), Some(init)) = (annotation, init) else {
        return;
    };
    let Some(name) = inferrable_type(annotation, init) else {
        return;
    };
    // oxlint points at the annotation.
    let report_span = if cx.language().is_oxlint() { annotation.annotation_span() } else { at() };
    cx.report(report_span, NO_INFERRABLE_TYPE).data("type", name).fix(|fixer| {
        let annotation = annotation.annotation_span();
        let mut fixes = vec![fixer.remove(annotation)];
        if removes_token_before && let Some(token) = fixer.file().token_before(annotation) {
            fixes.push(fixer.remove(token));
        }
        fixes
    });
}

impl Rule for NoInferrableTypes {
    const META: Meta = Meta::typescript("no-inferrable-types", Kind::Suggestion)
        .fixable(Fixable::Code)
        .presets(Presets::STYLISTIC);
    const ON: On = On::new().var_decls().params().members();
    no_state!();

    fn new(options: &Options) -> Self {
        let object = options.object(0);
        NoInferrableTypes {
            ignore_parameters: object.bool_or("ignoreParameters", false),
            ignore_properties: object.bool_or("ignoreProperties", false),
        }
    }

    fn narrow<'a>(&self, _: &'a File<'a>) -> On {
        let mut on = On::new().var_decls();
        if !self.ignore_parameters {
            on = on.params();
        }
        if !self.ignore_properties {
            on = on.members();
        }
        on
    }

    fn var_decl<'a>(&self, declaration: VarDecl<'a>, cx: &mut Cx<'a, Self>) {
        check(|| declaration.span(), declaration.ty(), declaration.init(), false, cx);
    }

    fn param<'a>(&self, param: Param<'a>, cx: &mut Cx<'a, Self>) {
        if param.default().is_some() && param.func().is_some_and(ast_utils::is_function_with_body) {
            check(
                || param.span_without_modifiers(),
                param.ty(),
                param.default(),
                param.is_optional(),
                cx,
            );
        }
    }

    fn member<'a>(&self, member: Member<'a>, cx: &mut Cx<'a, Self>) {
        // Without its annotation, a `readonly` property gets the literal's type.
        if member.kind() != MemberKind::Property
            || member.init().is_none()
            || member.flags().intersects(Flags::READONLY | Flags::OPTIONAL | Flags::ABSTRACT)
        {
            return;
        }
        let is_definite_property =
            member.flags().contains(Flags::DEFINITE) && !member.flags().contains(Flags::ACCESSOR);
        check(|| member.span(), member.ty(), member.init(), is_definite_property, cx);
    }
}
