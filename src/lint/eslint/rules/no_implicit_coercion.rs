use bun_lint::prelude::*;

/// Disallow shorthand type conversions.
pub struct NoImplicitCoercion {
    /// `!!foo`
    checks_double_negation: bool,
    /// `~foo.indexOf(bar)`
    checks_index_of: bool,
    /// `+foo`
    checks_unary_plus: bool,
    /// `-(-foo)`
    checks_double_minus: bool,
    /// `1 * foo`
    checks_multiplication: bool,
    /// `foo - 0`
    checks_subtraction: bool,
    /// `"" + foo`, `foo += ""`
    checks_concatenation: bool,
    /// `` `${foo}` ``
    checks_templates: bool,
    /// The `string` option. Without it oxlint doesn't check templates.
    checks_strings: bool,
}

const IMPLICIT_COERCION: &Message = &Message::new(
    "implicitCoercion",
    "Unexpected implicit coercion encountered. Use `{{recommendation}}` instead.",
);
const USE_RECOMMENDATION: &Message =
    &Message::new("useRecommendation", "Use `{{recommendation}}` instead.");

/// The kind of change offered along with the message.
#[derive(Copy, Clone)]
enum Remedy {
    Nothing,
    Suggestion,
    Fix,
}

/// True for a `Literal` whose value is `value`.
fn is_number(e: Expr, value: f64) -> bool {
    e.as_number() == Some(value)
}

/// `node.type === "BinaryExpression"`
fn is_binary_expression(e: Expr) -> bool {
    (e.binary_op()).is_some_and(|op| !matches!(op, BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma))
}

/// Returns the function's name if `e` is a `CallExpression` of an identifier. `f?.()` is a `ChainExpression`.
fn called_name(e: Expr<'_>) -> Option<Name<'_>> {
    e.as_call().filter(|call| call.chain() == Chain::No)?.callee().as_ident()
}

/// Returns the operand if `e` is the unary operator `op`.
fn operand_of(e: Expr<'_>, op: UnOp) -> Option<Expr<'_>> {
    e.operand().filter(|_| e.unary_op() == Some(op))
}

/// ESLint's `isMultiplyByFractionOfOne`: the `a * 1` of `a * 1 / b`, which reads as `a * (1 / b)`.
fn is_multiply_by_fraction_of_one<'a>(e: Expr<'a>, right: Expr<'a>) -> bool {
    is_number(right, 1.0)
        && !e.is_parenthesized()
        && matches!(e.parent(), Node::Expr(parent)
            if matches!(parent.kind(), ExprKind::Binary { op: BinOp::Div, left, .. } if left == e))
}

/// ESLint's `isNumeric`: a number, or a call to `Number`, `parseInt` or `parseFloat`.
fn is_numeric(e: Expr) -> bool {
    e.tag() == ExprTag::Number
        || called_name(e).is_some_and(|it| it.is_any(&["Number", "parseInt", "parseFloat"]))
}

/// `*`, `/`, `%`, `-`, `**`: the operators whose result oxlint knows is a number.
fn is_arithmetic(op: BinOp) -> bool {
    matches!(op, BinOp::Mul | BinOp::Div | BinOp::Rem | BinOp::Sub | BinOp::Pow)
}

/// oxlint's `is_already_numeric`, which it uses instead of `isNumeric`. It also accepts a `bigint`, which `Number()`
/// would change.
fn is_already_numeric(e: Expr) -> bool {
    match e.kind() {
        ExprKind::BigInt(_) => true,
        ExprKind::Binary { op, .. } => is_arithmetic(op),
        ExprKind::Unary { op, .. } => matches!(op, UnOp::Plus | UnOp::Minus),
        _ => is_numeric(e),
    }
}

/// oxlint's `is_part_of_larger_binary_expression`. Parentheses are a separate node for it.
fn is_operand_of_arithmetic(e: Expr) -> bool {
    !e.is_parenthesized()
        && matches!(e.parent(), Node::Expr(parent)
            if parent.binary_op().is_some_and(is_arithmetic))
}

/// Returns what oxlint treats as the operand of `1 * a` and `a * 1`.
fn operand_for_oxlint<'a>(e: Expr<'a>, left: Expr<'a>, right: Expr<'a>) -> Option<Expr<'a>> {
    if is_number(left, 1.0) && !is_already_numeric(right) {
        return Some(right);
    }
    (is_number(right, 1.0) && !is_already_numeric(left) && !is_operand_of_arithmetic(e)).then_some(left)
}

/// ESLint's `getNonNumericOperand`.
fn get_non_numeric_operand<'a>(left: Expr<'a>, right: Expr<'a>) -> Option<Expr<'a>> {
    [right, left].into_iter().find(|it| !is_binary_expression(*it) && !is_numeric(*it))
}

/// ESLint's `isStringType`.
fn is_string_type(e: Expr) -> bool {
    ast_utils::is_string_literal(e) || called_name(e).is_some_and(|it| it.is("String"))
}

/// ESLint's `isEmptyString`.
fn is_empty_string(e: Expr) -> bool {
    if !matches!(e.tag(), ExprTag::String | ExprTag::Template) {
        return false;
    }
    match e.kind() {
        ExprKind::String(value) => value.bytes().is_empty(),
        ExprKind::Template(template) => template.as_static().is_some_and(|it| it.bytes().is_empty()),
        _ => false,
    }
}

/// Returns `callee(operand)`. ESLint's `getOperandText` wraps a sequence, whose commas would otherwise separate
/// arguments. oxlint doesn't.
fn call_of(callee: &str, operand: Expr) -> Vec<u8> {
    let (open, close) = match operand.kind() {
        ExprKind::Binary { op: BinOp::Comma, .. } if !operand.file().language().is_oxlint() => ("((", "))"),
        _ => ("(", ")"),
    };
    [callee.as_bytes(), open.as_bytes(), operand.text(), close.as_bytes()].concat()
}

/// True if `Boolean` at `node` is the global variable.
fn is_boolean_available(node: Expr) -> bool {
    (!node.file().mentions("Boolean") || Node::Expr(node).scope().resolve("Boolean").is_none())
        && node.file().global(b"Boolean").is_some()
}

/// Returns the first token of `recommendation` if it starts with a call to one of the three functions, otherwise all of
/// it.
fn first_token_of(recommendation: &[u8]) -> &[u8] {
    let is_called = |name: &&[u8]| recommendation.strip_prefix(*name).is_some_and(|rest| rest.starts_with(b"("));
    [&b"Boolean"[..], b"Number", b"String"].into_iter().find(is_called).unwrap_or(recommendation)
}

fn fix<'a>(fixer: Fixer<'a>, node: Expr<'a>, recommendation: &[u8]) -> Fix {
    // `can_tokens_be_adjacent` tokenizes a whole text, which for each link of `!!!!..a` is the rest of the chain, so it
    // only gets the first token. oxlint doesn't look at the previous token.
    let needs_space = !fixer.file().language().is_oxlint()
        && fixer.file().token_before(node).is_some_and(|before| {
            before.end() == node.span().start
                && !ast_utils::can_tokens_be_adjacent(before, first_token_of(recommendation))
        });
    match needs_space {
        true => fixer.replace(node, [&b" "[..], recommendation].concat()),
        false => fixer.replace(node, recommendation),
    }
}

fn report<'a>(node: Expr<'a>, recommendation: &[u8], remedy: Remedy, cx: &Cx<'a, NoImplicitCoercion>) {
    // `"BinaryExpression:exit"`
    let mut report = cx
        .report(node, IMPLICIT_COERCION)
        .when(if node.tag() == ExprTag::Binary { When::Leaving } else { When::Entering })
        .data("recommendation", recommendation.to_vec());
    if cx.language().is_oxlint() {
        let (converted_to, help) = match (node.unary_op(), node.binary_op()) {
            (Some(UnOp::Not | UnOp::BitNot), _) => ("boolean", "Use `Boolean(value)` instead"),
            (Some(_), _) | (_, Some(BinOp::Mul | BinOp::Sub)) => ("number", "Use `Number(value)` instead"),
            _ => ("string", "Use `String(value)` instead"),
        };
        report = report.data("type", converted_to).help(help);
    }
    // ESLint's suggestion is a fix in oxlint 1.87, and was one in ESLint 8. It still is where `Number(a)` is the same as
    // `+a`, `a * 1` and `a - 0`, unless those throw. `String(a)` can be something else than `"" + a`, and `-(-1n)` isn't a
    // number.
    let is_same_number =
        matches!(node.unary_op(), Some(UnOp::Plus)) || matches!(node.binary_op(), Some(BinOp::Mul | BinOp::Sub));
    let is_fix_there = cx.language().is_oxlint() || cx.language().eslint_major == 8;
    let remedy = match remedy {
        Remedy::Suggestion if is_fix_there && is_same_number => Remedy::Fix,
        _ => remedy,
    };
    // The fix only copies the operand, so the comment in `!!(a /* b */)` would be dropped. ESLint and oxlint drop it.
    let keeping_comments = |fixer: Fixer<'a>| Some(fix(fixer, node, recommendation)).filter(|it| fixer.keeps_comments(it));
    match remedy {
        Remedy::Nothing => report,
        Remedy::Suggestion => {
            report.suggest_with(USE_RECOMMENDATION, &[("recommendation", recommendation)], keeping_comments)
        }
        Remedy::Fix => report.fix(keeping_comments),
    };
}

impl NoImplicitCoercion {
    #[inline(never)]
    fn check_unary<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let (Some(op), Some(operand)) = (e.unary_op(), e.operand()) else {
            return;
        };
        let is_numeric = if cx.language().is_oxlint() { is_already_numeric } else { is_numeric };
        match op {
            UnOp::Not if self.checks_double_negation => {
                // For oxc the operand of `!(!a)` is the parentheses.
                if let Some(inner) = operand_of(operand, UnOp::Not)
                    && !(cx.language().is_oxlint() && operand.is_parenthesized())
                {
                    let remedy = match is_boolean_available(e) {
                        true => Remedy::Fix,
                        false => Remedy::Suggestion,
                    };
                    report(e, &call_of("Boolean", inner), remedy, cx);
                }
            }
            UnOp::BitNot if self.checks_index_of => {
                if let Some(call) = operand.as_call()
                    && ast_utils::is_member_access_of_any(call.callee(), &["indexOf", "lastIndexOf"])
                {
                    // `foo?.indexOf(bar) !== -1` is true if `foo` is nullish.
                    let comparison: &[u8] = match operand.is_in_optional_chain() {
                        true => b" >= 0",
                        false => b" !== -1",
                    };
                    report(e, &[operand.text(), comparison].concat(), Remedy::Nothing, cx);
                }
            }
            UnOp::Plus if self.checks_unary_plus && !is_numeric(operand) => {
                report(e, &call_of("Number", operand), Remedy::Suggestion, cx);
            }
            UnOp::Minus if self.checks_double_minus => {
                if let Some(inner) = operand_of(operand, UnOp::Minus)
                    && !is_numeric(inner)
                {
                    report(e, &call_of("Number", inner), Remedy::Suggestion, cx);
                }
            }
            _ => {}
        }
    }

    #[inline(never)]
    fn check_binary<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let (Some(op), Some(left), Some(right)) = (e.binary_op(), e.left(), e.right()) else {
            return;
        };
        let is_oxlint = cx.language().is_oxlint();
        match op {
            BinOp::Mul if self.checks_multiplication && is_oxlint => {
                if let Some(operand) = operand_for_oxlint(e, left, right) {
                    report(e, &call_of("Number", operand), Remedy::Suggestion, cx);
                }
            }
            // For oxlint `(0)` isn't a `0`.
            BinOp::Sub if is_oxlint && (right.is_parenthesized() || is_already_numeric(left)) => {}
            BinOp::Mul if self.checks_multiplication => {
                if (is_number(left, 1.0) || is_number(right, 1.0))
                    && !is_multiply_by_fraction_of_one(e, right)
                    && let Some(operand) = get_non_numeric_operand(left, right)
                {
                    report(e, &call_of("Number", operand), Remedy::Suggestion, cx);
                }
            }
            BinOp::Sub if self.checks_subtraction && is_number(right, 0.0) && !is_numeric(left) => {
                report(e, &call_of("Number", left), Remedy::Suggestion, cx);
            }
            BinOp::Add if self.checks_concatenation => {
                let operand = if is_empty_string(left) && !is_string_type(right) {
                    right
                } else if is_empty_string(right) && !is_string_type(left) {
                    left
                } else {
                    return;
                };
                report(e, &call_of("String", operand), Remedy::Suggestion, cx);
            }
            _ => {}
        }
    }

    #[inline(never)]
    fn check_assignment<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        if e.assign_op() == Some(Some(BinOp::Add))
            && let (Some(target), Some(value)) = (e.left(), e.right())
            && is_empty_string(value)
        {
            let code = target.text();
            // oxlint has no fix here.
            let remedy = if cx.language().is_oxlint() { Remedy::Nothing } else { Remedy::Suggestion };
            report(e, &[code, b" = String(", code, b")"].concat(), remedy, cx);
        }
    }

    #[inline(never)]
    fn check_template<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(template) = e.as_template() else {
            return;
        };
        let is_empty = |i: usize| template.cooked(i).is_some_and(|it| it.bytes().is_empty());
        if template.exprs().len() == 1
            && let Some(only) = template.exprs().first()
            && is_empty(0)
            && is_empty(1)
            && !is_string_type(only)
            && !matches!(e.parent(), Node::Expr(parent) if parent.tag() == ExprTag::TaggedTemplate)
        {
            report(e, &call_of("String", only), Remedy::Suggestion, cx);
        }
    }
}

impl Rule for NoImplicitCoercion {
    const META: Meta = Meta::eslint("no-implicit-coercion", Kind::Suggestion)
        .fixable(Fixable::Code)
        .has_suggestions();
    const ON: On = On::new()
        .unaries(&[UnOp::Not, UnOp::BitNot, UnOp::Plus, UnOp::Minus])
        .binaries(&[BinOp::Mul, BinOp::Sub, BinOp::Add])
        .exprs(&[ExprTag::Assign, ExprTag::Template]);
    no_state!();

    fn new(options: &Options) -> Self {
        let object = options.object(0);
        let allowed = object.strings("allow");
        let checks = |kind: &str, operator: &str| object.bool_or(kind, true) && !allowed.contains(&operator);
        NoImplicitCoercion {
            checks_double_negation: checks("boolean", "!!"),
            checks_index_of: checks("boolean", "~"),
            checks_unary_plus: checks("number", "+"),
            checks_double_minus: checks("number", "- -"),
            checks_multiplication: checks("number", "*"),
            checks_subtraction: checks("number", "-"),
            checks_concatenation: checks("string", "+"),
            checks_templates: object.bool_or("disallowTemplateShorthand", false),
            checks_strings: object.bool_or("string", true),
        }
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        let mut on = On::new();
        if self.checks_double_negation {
            on = on.unaries(&[UnOp::Not]);
        }
        if self.checks_index_of {
            on = on.unaries(&[UnOp::BitNot]);
        }
        if self.checks_unary_plus {
            on = on.unaries(&[UnOp::Plus]);
        }
        if self.checks_double_minus {
            on = on.unaries(&[UnOp::Minus]);
        }
        if self.checks_multiplication {
            on = on.binaries(&[BinOp::Mul]);
        }
        if self.checks_subtraction {
            on = on.binaries(&[BinOp::Sub]);
        }
        if self.checks_concatenation {
            on = on.binaries(&[BinOp::Add]).exprs(&[ExprTag::Assign]);
        }
        if self.checks_templates && (self.checks_strings || !file.language().is_oxlint()) {
            on = on.exprs(&[ExprTag::Template]);
        }
        on
    }

    #[inline]
    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        match e.tag() {
            ExprTag::Assign if e.assign_op() == Some(Some(BinOp::Add)) => self.check_assignment(e, cx),
            ExprTag::Template => self.check_template(e, cx),
            _ => {}
        }
    }

    /// Fast path: one operand has to be a `1`, a `0` or an empty string.
    #[inline]
    fn binary<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some((op, left, right)) = e.as_binary() else {
            return;
        };
        let may_coerce = match op {
            BinOp::Add => [left, right].into_iter().any(|it| matches!(it.tag(), ExprTag::String | ExprTag::Template)),
            BinOp::Sub => right.tag() == ExprTag::Number,
            _ => left.tag() == ExprTag::Number || right.tag() == ExprTag::Number,
        };
        if may_coerce {
            self.check_binary(e, cx);
        }
    }

    #[inline]
    fn unary<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some((op, operand)) = e.as_unary() else {
            return;
        };
        let may_coerce = match op {
            UnOp::Not | UnOp::Minus => operand.unary_op() == Some(op),
            UnOp::BitNot => operand.tag() == ExprTag::Call,
            _ => true,
        };
        if may_coerce {
            self.check_unary(e, cx);
        }
    }
}
