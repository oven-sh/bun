//! The remaining checks of operators, assertions, templates and `yield`: 1186 1355 1360, 2462 2566 2731 2737, 2779,
//! 2860 2861, 7057, and 2364 for `=`.
//!
//! Mirrors `checkAssignmentOperator` for `=`, `checkAssertion`, `checkSatisfiesExpression`, `checkTemplateExpression`,
//! `resolveTaggedTemplateExpression`, `checkInstanceOfExpression` and `checkYieldExpression` in TypeScript 7.1's
//! checker.go, and `checkGrammarBigIntLiteral` and `checkGrammarBindingElement` in its grammarchecks.go.

use super::*;
use crate::bind::Parent;
use crate::check::services::SignatureKind;
use crate::check::symbols::IterationProtocol;
use crate::resolve::ScriptTarget;

impl Checker<'_, '_> {
    /// Runs `check_plain_assignment` for every `a = b`.
    pub(super) fn check_plain_assignments(&mut self, file: FileId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let index = self.exprs_by_kind(file);
        for &e in index.of(ExprTag::Assign) {
            if let ExprKind::Assign {
                op: None, target, ..
            } = hir[e].kind
                && !bound.is_unchecked(e.idx())
            {
                check_plain_assignment(self, file, target);
            }
        }
    }

    /// From `checkAssertion`: 1355.
    pub(super) fn check_const_assertion(&mut self, file: FileId, operand: ExprId) {
        if !self.is_valid_const_assertion_argument(file, operand) {
            self.error(file, self.hir(file).child(operand), 1355, &[]);
        }
    }

    /// `checkGrammarBigIntLiteral`: 2737. A bigint literal type isn't an expression here.
    pub(super) fn check_grammar_big_int_literal(&mut self, file: FileId, e: ExprId) {
        let hir = self.hir(file);
        if language_version(self) < ScriptTarget::ES2020 && !hir.is_ambient(hir.node(e)) {
            self.error_at((file, hir[e].pos, 0), 2737, &[]);
        }
    }
}

/// `checkGrammarBindingElement`, for an element with `...`: 2462, 2566, 1186. The parser reports the trailing comma
/// (1013).
pub(super) fn check_grammar_rest_element(
    c: &mut Checker<'_, '_>,
    file: FileId,
    name: PatId,
    is_last: bool,
    has_property_name: bool,
    default: ExprId,
) {
    if !is_last {
        c.early_error_on_node(file, name, 2462, &[]);
    } else if has_property_name {
        c.early_error_on_node(file, name, 2566, &[]);
    } else if default.is_some()
        && let Some(start) = start_of_equals_before(c, file, default)
    {
        c.early_error_at((file, start, 0), 1186, &[]);
    }
}

// ───────────────────────────── source text ─────────────────────────────

/// `GetEmitScriptTarget`: defaults to the latest standard. A build writes nothing for an older engine.
pub(super) fn language_version(c: &Checker<'_, '_>) -> ScriptTarget {
    match c.p.files.options.target {
        _ if c.p.files.is_compile_build() => ScriptTarget::ESNext,
        ScriptTarget::None => ScriptTarget::ES2026,
        reported => reported,
    }
}

/// The end of `GetErrorRangeForNode` of `e` as it appears in the source. 0 if no caller will read it.
fn error_end(c: &Checker<'_, '_>, file: FileId, e: ExprId) -> u32 {
    c.error_end_of(file, e)
}

/// `SkipOuterExpressions(e, OEKAssertions | OEKParentheses)`
fn skip_assertions(hir: &File, mut e: ExprId) -> ExprId {
    while let ExprKind::As { expr, .. }
    | ExprKind::Satisfies { expr, .. }
    | ExprKind::AsConst(expr)
    | ExprKind::NonNull(expr) = hir[e].kind
    {
        e = expr;
    }
    e
}

/// Position of the `=` directly before `value`.
pub(super) fn start_of_equals_before(
    c: &Checker<'_, '_>,
    file: FileId,
    value: ExprId,
) -> Option<u32> {
    let text = &c.hir(file).text;
    let start = (c.start_of(file, value) as usize).min(text.len());
    let end = skip_trivia_back(text, start);
    (end > 0 && text[end - 1] == b'=').then(|| end as u32 - 1)
}

/// Position of the `...` directly before `operand`.
pub(super) fn start_of_dots_before(
    c: &Checker<'_, '_>,
    file: FileId,
    operand: ExprId,
) -> Option<u32> {
    let text = &c.hir(file).text;
    let start = (c.start_of(file, operand) as usize).min(text.len());
    let end = skip_trivia_back(text, start);
    text[..end].ends_with(b"...").then(|| end as u32 - 3)
}

// ───────────────────────────── binary operators ─────────────────────────────

/// `isLiteralExpressionOfObject`
pub(super) fn is_literal_expression_of_object(hir: &File, e: ExprId) -> bool {
    let is_literal = match hir[e].kind {
        ExprKind::Object(_) | ExprKind::Array(_) | ExprKind::Regex { .. } | ExprKind::Class(_) => {
            true
        }
        ExprKind::Fn(f) => hir[f].kind == FnKind::Expr,
        _ => false,
    };
    is_literal && !is_parenthesized(hir, e)
}

// ───────────────────────────── assignment targets ─────────────────────────────

/// `checkReferenceExpression`: which of the two codes is reported for `e`, if it isn't a reference.
pub(super) fn invalid_reference_code(
    hir: &File,
    e: ExprId,
    invalid: u32,
    optional_chain: u32,
) -> Option<u32> {
    match hir.checked_kind(skip_assertions(hir, e)) {
        ExprKind::Ident(_)
        | ExprKind::Missing
        | ExprKind::Dot {
            chain: Chain::No, ..
        }
        | ExprKind::Index {
            chain: Chain::No, ..
        } => None,
        ExprKind::Dot { .. } | ExprKind::Index { .. } => Some(optional_chain),
        _ => Some(invalid),
    }
}

/// `a = b`, as in `checkBinaryLikeExpression`: the reference check of `checkAssignmentOperator`.
/// `check_plain_assignment_operator` compares the types. A pattern is handled by
/// `checkDestructuringAssignment`.
fn check_plain_assignment(c: &mut Checker<'_, '_>, file: FileId, target: ExprId) {
    let hir = c.hir(file);
    if !matches!(hir[target].kind, ExprKind::Object(_) | ExprKind::Array(_))
        || is_parenthesized(hir, target)
    {
        c.check_reference_expression(file, target, 2364, 2779);
    }
}

// ───────────────────────────── assertions ─────────────────────────────

/// `checkSatisfiesExpressionWorker`, once it has `exprType`, which is `source`.
pub(super) fn check_satisfies(
    c: &mut Checker<'_, '_>,
    file: FileId,
    node: ExprId,
    expr: ExprId,
    source: TypeId,
    ty: TypeNodeId,
    diagnostic_output: Option<&mut Vec<Reported>>,
) {
    let target = c.type_from_node(file, ty);
    if c.is_assignable(source, target) {
        return;
    }
    let at = c.error_start_inside_parentheses(file, node);
    c.check_type_assignable_to_and_optionally_elaborate(
        source,
        target,
        Some(c.span_of_token(file, at)),
        Some((file, expr)),
        false,
        Some(1360),
        diagnostic_output,
    );
}

// ───────────────────────────── templates ─────────────────────────────

/// `checkTemplateExpression` for the substitutions.
pub(super) fn check_template_spans(c: &mut Checker<'_, '_>, file: FileId, spans: IdList<ExprId>) {
    for span in c.hir(file).ids(spans) {
        let ty = c.type_of_expr(file, span);
        if c.maybe_type_of_kind_considering_base_constraint(ty, tf::ES_SYMBOL_LIKE) {
            c.error(file, c.hir(file).child(span), 2731, &[]);
        }
    }
}

/// `resolveTaggedTemplateExpression`, the paths that don't reach `resolveCall`. `check_calls` reports their errors.
pub(super) fn check_tagged_template(c: &mut Checker<'_, '_>, file: FileId, call: CallId) {
    let data = c.hir(file)[call];
    let tag = c.type_of_expr(file, data.callee);
    let apparent = c.apparent_type(tag);
    let calls = c.signatures(apparent, SignatureKind::Call).len();
    let constructs = c.signatures(apparent, SignatureKind::Construct).len();
    // `resolveUntypedCall`, `resolveErrorCall`: the template is checked like an untagged one.
    if calls == 0 || c.is_untyped_function_call(tag, apparent, calls, constructs) {
        check_template_spans(c, file, data.args);
    }
}

// ───────────────────────────── `instanceof` and `in` ─────────────────────────────

/// `checkInstanceOfExpression` for `e`, which is `left instanceof right`: 2358 2861, and 2359 2860 from
/// `resolveInstanceofExpression`, the only place that requests the members of the type of `right`.
pub(super) fn check_instance_of_expression(
    c: &mut Checker<'_, '_>,
    file: FileId,
    e: ExprId,
    left: ExprId,
    right: ExprId,
) {
    let (l, r) = (c.type_of_expr(file, left), c.type_of_expr(file, right));
    if l == TypeId::SILENT_NEVER || r == TypeId::SILENT_NEVER {
        return;
    }
    if !c.is_any(l) && c.is_all_assignable_to_primitives(l) {
        c.error(file, c.hir(file).child(left), 2358, &[]);
    }
    let resolved = c.resolved_signature(file, e);
    let resolved = c.with_return_type(resolved);
    c.report_call_resolution(file, e);
    let at = c.error_start_of(file, right);
    c.check_type_assignable_to(
        resolved.ret,
        TypeId::BOOLEAN,
        Some((file, at, error_end(c, file, right))),
        Some(2861),
    );
}

/// `hasEmptyObjectIntersection`
pub(super) fn has_empty_object_intersection(c: &mut Checker<'_, '_>, ty: TypeId) -> bool {
    for &part in c.parts(ty) {
        // The `{}` that remains of `unknown`, as opposed to one that's declared or that represents instances of unknown
        // shape.
        if part == TypeId::UNKNOWN_EMPTY_OBJECT {
            return true;
        }
        if !matches!(c.data(part), TypeData::Intersection(_)) {
            continue;
        }
        let base = c.base_constraint_of(part).unwrap_or(part);
        if c.is_empty_anonymous_object_type(base) {
            return true;
        }
    }
    false
}

// ───────────────────────────── `yield` ─────────────────────────────

/// `expressionResultIsUnused`
fn is_result_unused(hir: &File, bound: &Bound, mut e: ExprId) -> bool {
    loop {
        match bound.parent_of_expr(e) {
            Parent::Stmt(s) if s.is_some() => {
                return match hir[s].kind {
                    StmtKind::Expr(_) => true,
                    StmtKind::For { update, .. } => update == e,
                    _ => false,
                };
            }
            Parent::Expr(parent) => match hir[parent].kind {
                ExprKind::Unary { op: UnOp::Void, .. } => return true,
                ExprKind::Binary {
                    op: BinOp::Comma,
                    left,
                    ..
                } => {
                    if left == e {
                        return true;
                    }
                    e = parent;
                }
                _ => return false,
            },
            _ => return false,
        }
    }
}

/// The end of `checkYieldExpression`: 7057. Nothing specifies the type `yield` evaluates to, and that type matters.
pub(super) fn check_yield_result(c: &mut Checker<'_, '_>, file: FileId, e: ExprId) {
    if !c.module_options(file).no_implicit_any {
        return;
    }
    let (hir, bound) = (c.hir(file), c.bound(file));
    let Some(func) = c.containing_generator(file, e) else {
        return;
    };
    let f = &hir[func];
    if c.return_type_from_annotation(file, func).is_some() {
        return;
    }
    // `getContextualIterationType`
    if let Some(expected) = c.declared_or_contextual_return_type(file, func, ContextFlags::empty())
        && (!c.is_any(expected)
            && c.iteration_types(
                expected,
                if f.flags.contains(Flags::ASYNC) {
                    IterationProtocol::Async
                } else {
                    IterationProtocol::Sync
                },
            )
            .is_some())
    {
        return;
    }
    if is_result_unused(hir, bound, e) {
        return;
    }
    // `getContextualTypeForArgumentAtIndex`: the argument of `import()` has the contextual type string.
    if matches!(bound.parent_of_expr(e), Parent::Expr(p) if matches!(hir[p].kind, ExprKind::ImportCall { .. }))
    {
        return;
    }
    match c.contextual_type(file, e, ContextFlags::empty()) {
        // `isTypeAny`
        Some(expected) if c.has_any_flag(expected) => {}
        Some(_) => return,
        None => {}
    }
    c.error_at((file, hir[e].pos, 0), 7057, &[]);
}
