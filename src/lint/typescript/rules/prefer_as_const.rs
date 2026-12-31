use bun_lint::prelude::*;

/// Enforce the use of `as const` over literal type.
pub struct PreferAsConst;

const PREFER_CONST_ASSERTION: &Message = &Message::new(
    "preferConstAssertion",
    "Expected a `const` instead of a literal type assertion.",
);
const VARIABLE_CONST_ASSERTION: &Message = &Message::new(
    "variableConstAssertion",
    "Expected a `const` assertion instead of a literal type annotation.",
);
const VARIABLE_SUGGEST: &Message = &Message::new(
    "variableSuggest",
    "You should use `as const` instead of type annotation.",
);

/// oxlint compares string and number values, and doesn't handle any other literals.
fn oxlint_is_same_literal<'a>(value: Expr<'a>, ty: TypeNode<'a>) -> bool {
    match (value.kind(), ty.kind()) {
        (ExprKind::String(value), TypeKind::StringLit(ty_value)) => value == ty_value && !ty.text().starts_with(b"`"),
        (ExprKind::Number(value), TypeKind::NumberLit(ty_value)) => (value - ty_value).abs() < f64::EPSILON,
        _ => false,
    }
}

/// True if `value` is a literal and `ty` is that literal's type, written the same way.
fn is_same_literal<'a>(value: Expr<'a>, ty: TypeNode<'a>) -> bool {
    if value.file().language().is_oxlint() {
        return oxlint_is_same_literal(value, ty);
    }
    matches!(
        ty.tag(),
        TypeTag::StringLit | TypeTag::NumberLit | TypeTag::BigIntLit | TypeTag::BoolLit
    ) && matches!(
        value.tag(),
        ExprTag::String | ExprTag::Number | ExprTag::BigInt | ExprTag::True | ExprTag::False
    ) && value.text() == ty.text()
}

/// `name: ty = value`
fn check_annotation<'a>(value: impl FnOnce() -> Option<Expr<'a>>, ty: Option<TypeNode<'a>>, cx: &Cx<'a, PreferAsConst>) {
    if let Some(ty) = ty
        && let Some(value) = value()
        && is_same_literal(value, ty)
    {
        let fix = |fixer: Fixer<'a>| {
            [
                fixer.remove(ty.annotation_span()),
                fixer.insert_after(value, " as const"),
            ]
        };
        // typescript-eslint's suggestion is a fix in oxlint.
        match cx.language().tool() {
            Tool::Oxlint => cx.report(ty, VARIABLE_CONST_ASSERTION).fix(fix),
            Tool::Eslint => cx.report(ty, VARIABLE_CONST_ASSERTION).suggest(VARIABLE_SUGGEST, fix),
        };
    }
}

impl Rule for PreferAsConst {
    const META: Meta = Meta::typescript("prefer-as-const", Kind::Suggestion)
        .fixable(Fixable::Code)
        .has_suggestions()
        .recommended();
    const ON: On = On::new().exprs(&[ExprTag::As]).var_decls().members();
    no_state!();

    fn new(_: &Options) -> Self {
        PreferAsConst
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        if let ExprKind::As { expr, ty } = e.kind()
            && is_same_literal(expr, ty)
            // oxlint ignores `<"a">"a"`.
            && !(cx.language().is_oxlint() && e.is_angle_bracket_assertion())
        {
            cx.report(ty, PREFER_CONST_ASSERTION).fix(|fixer| fixer.replace(ty, "const"));
        }
    }

    fn var_decl<'a>(&self, declaration: VarDecl<'a>, cx: &mut Cx<'a, Self>) {
        check_annotation(|| declaration.init(), declaration.ty(), cx);
    }

    fn member<'a>(&self, member: Member<'a>, cx: &mut Cx<'a, Self>) {
        if member.kind() == MemberKind::Property
            && !member.flags().intersects(Flags::ACCESSOR | Flags::ABSTRACT)
            && !member.is_signature()
        {
            check_annotation(|| member.init(), member.ty(), cx);
        }
    }
}
