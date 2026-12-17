use bun_lint::prelude::*;
use bun_lint::utils::ancestor_memo::AncestorMemo;

/// Enforce `return` statements in callbacks of array methods.
pub struct ArrayCallbackReturn {
    allow_implicit: bool,
    check_for_each: bool,
    allow_void: bool,
}

/// oxlint's messages for a last statement that's a `switch` without `default`, or an `if` without `else`.
const MAY_FALL_THROUGH_SWITCH: &Message = &Message::new(
    "mayFallThroughSwitch",
    "Callback for array method \"{{arrayMethodName}}\" may fall through a `switch` without returning",
);
const MAY_REACH_END_OF_IF: &Message = &Message::new(
    "mayReachEndOfIf",
    "Callback for array method \"{{arrayMethodName}}\" may reach the end of an `if` without returning",
);
const EXPECTED_AT_END: &Message = &Message::new(
    "expectedAtEnd",
    "{{arrayMethodName}}() expects a value to be returned at the end of {{name}}.",
);
const EXPECTED_INSIDE: &Message = &Message::new(
    "expectedInside",
    "{{arrayMethodName}}() expects a return value from {{name}}.",
);
const EXPECTED_RETURN_VALUE: &Message = &Message::new(
    "expectedReturnValue",
    "{{arrayMethodName}}() expects a return value from {{name}}.",
);
const EXPECTED_NO_RETURN_VALUE: &Message = &Message::new(
    "expectedNoReturnValue",
    "{{arrayMethodName}}() expects no useless return value from {{name}}.",
);
/// oxlint's `help` with `allowVoid`.
const EXPECTED_VOID: &str = "Expected the return expression to be started with `void`";
const WRAP_BRACES: &Message = &Message::new("wrapBraces", "Wrap the expression in `{}`.");
const PREPEND_VOID: &Message = &Message::new("prependVoid", "Prepend `void` to the expression.");

const TARGET_METHODS: [&str; 14] = [
    "every",
    "filter",
    "find",
    "findIndex",
    "findLast",
    "findLastIndex",
    "flatMap",
    "forEach",
    "map",
    "reduce",
    "reduceRight",
    "some",
    "sort",
    "toSorted",
];

/// ESLint's `getPrecedence({ type: "UnaryExpression", operator: "void" })`.
const PRECEDENCE_OF_VOID: i32 = 16;

/// Returns the entry of `TARGET_METHODS` that `callee` accesses.
fn get_target_method(callee: Expr) -> Option<&'static str> {
    let name = ast_utils::get_static_property_name(callee)?;
    if !matches!(name.first(), Some(b'e' | b'f' | b'm' | b'r' | b's' | b't')) {
        return None;
    }
    TARGET_METHODS.into_iter().find(|it| *name == *it.as_bytes())
}

fn full_method_name(array_method_name: &str) -> String {
    let prefix = match array_method_name {
        "from" | "fromAsync" => "Array.",
        _ => "Array.prototype.",
    };
    [prefix, array_method_name].concat()
}

/// Where oxlint labels the method call: at the method's name, or at all of `Array.from`.
fn method_label_span(callee: Expr, array_method_name: &str) -> Option<Span> {
    match callee.kind() {
        _ if matches!(array_method_name, "from" | "fromAsync") => Some(callee.span()),
        ExprKind::Dot { name, .. } => Some(name.span()),
        ExprKind::Index { index, .. } => Some(index.span()),
        _ => None,
    }
}

#[derive(Default)]
pub struct State<'a> {
    /// The outermost `&&`, `||`, `??` or `?:` that an expression is an operand of, or the expression itself, plus that
    /// node's parent.
    outermost_logical: AncestorMemo<'a, (Node<'a>, Node<'a>)>,
    /// ESLint's `getUpperFunction`.
    functions: AncestorMemo<'a, Func<'a>>,
}

/// Returns the name of the array method that the function expression `func` is the callback of, and the callee.
/// Generators are excluded. Async functions are allowed only for `Array.fromAsync`.
fn get_array_method_name<'a>(func: Func<'a>, state: &mut State<'a>) -> Option<(&'static str, Expr<'a>)> {
    if func.is_generator() {
        return None;
    }
    let Node::Expr(mut current) = func.owner() else {
        return None;
    };
    loop {
        // `foo.every(nativeFoo || function foo() { .. })`
        let (outermost, parent) = state.outermost_logical.find(Node::Expr(current), |child, parent| {
            let is_choice = matches!(parent, Node::Expr(parent) if parent.tag() == ExprTag::Cond
                || matches!(parent.binary_op(), Some(BinOp::And | BinOp::Or | BinOp::Nullish)));
            (!is_choice).then_some((child, parent))
        })?;
        current = outermost.as_expr()?;
        match parent {
            Node::Expr(parent) => {
                let call = parent.as_call()?;
                let (callee, args) = (call.callee(), call.args());
                let is_second = args.get(1) == Some(current);
                // oxlint only checks calls without extra arguments, and no `from` other than `Array.from`.
                if current.file().language().is_oxlint()
                    && (args.len() != if is_second { 2 } else { 1 }
                        || is_second
                            && !matches!(callee.kind(), ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. }
                                if obj.is_ident("Array")))
                {
                    return None;
                }
                if !func.is_async() {
                    if is_second && ast_utils::is_array_from_method(callee) {
                        return Some(("from", callee));
                    }
                    if args.first() == Some(current)
                        && let Some(name) = get_target_method(callee)
                    {
                        return Some((name, callee));
                    }
                }
                return (is_second && ast_utils::is_array_from_async_method(callee))
                    .then_some(("fromAsync", callee));
            }
            // The return value of an immediately invoked function ends up where the call is:
            // `foo.every((function() { return function callback() { .. }; })())`
            Node::Stmt(statement) if statement.tag() == StmtTag::Return => {
                let function = state.functions.find(Node::Stmt(statement), |_, it| ast_utils::as_function(it));
                let Node::Expr(upper) = function?.owner() else {
                    return None;
                };
                if !ast_utils::is_callee(upper) {
                    return None;
                }
                current = upper.parent().as_expr()?;
            }
            _ => return None,
        }
    }
}

pub(crate) fn is_expression_void(e: Expr) -> bool {
    e.unary_op() == Some(UnOp::Void)
}

/// How a function gives its value.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ReturnForm {
    /// `=> value`
    Arrow,
    /// `return value`
    Statement,
}

/// ESLint's `voidPrependFixer`. `return_or_arrow` is the `return` or the `=>` before `node`.
pub(crate) fn void_prepend_fixer<'a>(
    fixer: Fixer<'a>,
    node: Expr<'a>,
    return_or_arrow: Span,
    form: ReturnForm,
) -> [Fix; 2] {
    let requires_parens = ast_utils::get_precedence(node) < PRECEDENCE_OF_VOID && !ast_utils::is_parenthesised(node);
    let first_token = skip_trivia(fixer.file().text(), return_or_arrow.end);
    // `=>` allows `void` to be adjacent.
    let prepend_space = form == ReturnForm::Statement && return_or_arrow.end == first_token;
    let before = [
        if prepend_space { " " } else { "" },
        "void ",
        if requires_parens { "(" } else { "" },
    ];
    [
        fixer.insert_before(Span::empty(first_token), before.concat()),
        fixer.insert_after(node, if requires_parens { ")" } else { "" }),
    ]
}

/// Wraps the arrow function `func`'s body in `{}`.
fn curly_wrap_fixer<'a>(fixer: Fixer<'a>, func: Func<'a>) -> Option<[Fix; 2]> {
    let first_token = skip_trivia(fixer.file().text(), func.arrow_span()?.end);
    Some([
        fixer.insert_before(Span::empty(first_token), "{"),
        fixer.insert_after(func.estree_span(), "}"),
    ])
}

impl ArrayCallbackReturn {
    fn report<'a>(
        cx: &Cx<'a, Self>,
        at: impl Spanned,
        message: &'static Message,
        func: Func<'a>,
        array_method_name: &str,
    ) -> Report<'a> {
        cx.report(at, message)
            .data("name", ast_utils::get_function_name_with_kind(func))
            .data("arrayMethodName", full_method_name(array_method_name))
    }

    /// oxlint reports a callback once: at its body, or at its head if it ends with an `if` without `else` or a `switch`
    /// without `default`.
    fn check_as_oxlint<'a>(&self, func: Func<'a>, (method, callee): (&str, Expr<'a>), cx: &Cx<'a, Self>) {
        let FnBody::Block(body) = func.body() else {
            return;
        };
        // An `async` function always returns something, unless its body is empty.
        if func.is_async() && (!body.is_empty() || self.allow_implicit) {
            return;
        }
        let (last, mut returns) = (body.last(), func.returns());
        let is_end_reachable =
            !matches!(last.map(Stmt::tag), Some(StmtTag::Return | StmtTag::Throw)) && func.is_end_reachable();
        let mut returns_nothing = || returns.any(|it| matches!(it.as_return(), Some(None)));
        if !is_end_reachable && (self.allow_implicit || !returns_nothing()) {
            return;
        }
        let message = match last.map(Stmt::kind) {
            Some(StmtKind::Switch { cases, .. }) if !cases.iter().any(Case::is_default) => MAY_FALL_THROUGH_SWITCH,
            Some(StmtKind::If { no: None, .. }) => MAY_REACH_END_OF_IF,
            _ => EXPECTED_INSIDE,
        };
        let can_run_past_the_last = message.id != EXPECTED_INSIDE.id;
        let start = func.estree_span().start;
        let report_span = match can_run_past_the_last {
            true if func.is_arrow() => func.arrow_span(),
            true => func.params_span().map(|params| Span::new(start, params.start)),
            false => func.body_span(),
        };
        if let Some(report_span) = report_span {
            // The end of oxlint's `help`.
            let value_requirement = match self.allow_implicit {
                true => "",
                false => "\nReturn a value on each path (or enable `allowImplicit` to allow `return;`).",
            };
            let note = match self.allow_implicit {
                true => {
                    "With `allowImplicit`, callbacks that don't explicitly return a value are considered to return `undefined`."
                }
                false => "",
            };
            Self::report(cx, report_span, message, func, method)
                .data("value_requirement", value_requirement)
                .labels_with(|it| {
                    it.note = note.into();
                    if let (true, Some(last), Some(called)) = (can_run_past_the_last, last, method_label_span(callee, method)) {
                        it.push(last, "This path may reach the end of the callback.");
                        it.push(called, format!("\"{}\" is called here.", full_method_name(method)));
                    }
                });
        }
    }

    /// Reports a value returned on any path. `callee` is the `a.forEach`.
    fn check_for_each_callback<'a>(&self, func: Func<'a>, callee: Expr<'a>, cx: &Cx<'a, Self>) {
        let is_allowed = |value: Expr<'a>| self.allow_void && is_expression_void(value);
        // oxlint reports a callback once, at the method's name.
        let oxlint_span = method_label_span(callee, "forEach").filter(|_| cx.language().is_oxlint());
        let label = |labels: &mut Details, value: Expr<'a>| {
            labels.first("\"Array.prototype.forEach\" is called here.");
            labels.push(value.outer_span(), match self.allow_void {
                true => "Prepend `void` to the expression.",
                false => "This returned value is ignored.",
            });
        };
        for statement in func.returns() {
            let Some(Some(argument)) = statement.as_return() else {
                continue;
            };
            if is_allowed(argument) {
                continue;
            }
            let report_span = oxlint_span.unwrap_or_else(|| statement.span());
            let mut report = Self::report(cx, report_span, EXPECTED_NO_RETURN_VALUE, func, "forEach")
                .labels_with(|labels| label(labels, argument));
            if self.allow_void && oxlint_span.is_some() {
                report = report.help(EXPECTED_VOID);
            }
            if self.allow_void {
                let start = statement.span().start;
                let keyword = Span::new(start, start + "return".len() as u32);
                report
                    .suggest(PREPEND_VOID, |fixer| void_prepend_fixer(fixer, argument, keyword, ReturnForm::Statement));
            }
            if oxlint_span.is_some() {
                return;
            }
        }
        let FnBody::Expr(body) = func.body() else {
            return;
        };
        if is_allowed(body) {
            return;
        }
        let head = oxlint_span.unwrap_or_else(|| ast_utils::get_function_head_loc(func));
        let mut report = Self::report(cx, head, EXPECTED_NO_RETURN_VALUE, func, "forEach")
            .labels_with(|labels| label(labels, body))
            .suggest(WRAP_BRACES, |fixer| curly_wrap_fixer(fixer, func));
        if self.allow_void && oxlint_span.is_some() {
            report = report.help(EXPECTED_VOID);
        }
        if self.allow_void {
            report.suggest(PREPEND_VOID, |fixer| {
                Some(void_prepend_fixer(fixer, body, func.arrow_span()?, ReturnForm::Arrow))
            });
        }
    }
}

impl Rule for ArrayCallbackReturn {
    const META: Meta = Meta::eslint("array-callback-return", Kind::Problem).has_suggestions();
    const ON: On = On::new().funcs();
    type State<'a> = State<'a>;

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        ArrayCallbackReturn {
            allow_implicit: options.bool_or("allowImplicit", false),
            check_for_each: options.bool_or("checkForEach", false),
            allow_void: options.bool_or("allowVoid", false),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<State<'a>> {
        if !file.has_exprs([ExprTag::Call]) {
            return None;
        }
        Some(State::default())
    }

    #[inline]
    fn func<'a>(&self, func: Func<'a>, cx: &mut Cx<'a, Self>) {
        // Without a block body, only a `forEach` callback can be wrong.
        if matches!(func.kind(), FnKind::Expr | FnKind::Arrow)
            && (self.check_for_each || matches!(func.body(), FnBody::Block(_)))
        {
            self.check(func, cx);
        }
    }
}

impl ArrayCallbackReturn {
    #[inline(never)]
    fn check<'a>(&self, func: Func<'a>, cx: &mut Cx<'a, Self>) {
        let Some((method, callee)) = get_array_method_name(func, &mut cx.state) else {
            return;
        };
        if method == "forEach" {
            if self.check_for_each {
                self.check_for_each_callback(func, callee, cx);
            }
            return;
        }
        if cx.language().is_oxlint() {
            return self.check_as_oxlint(func, (method, callee), cx);
        }
        let mut has_return = false;
        for statement in func.returns() {
            has_return = true;
            if !self.allow_implicit && matches!(statement.as_return(), Some(None)) {
                Self::report(cx, statement, EXPECTED_RETURN_VALUE, func, method);
            }
        }
        // If the end is reachable, there are paths which do not return or throw.
        let FnBody::Block(body) = func.body() else {
            return;
        };
        let ends_with_jump =
            matches!(body.last().map(Stmt::tag), Some(StmtTag::Return | StmtTag::Throw));
        if !ends_with_jump && func.is_end_reachable() {
            let message = if has_return { EXPECTED_AT_END } else { EXPECTED_INSIDE };
            Self::report(cx, ast_utils::get_function_head_loc(func), message, func, method);
        }
    }
}
