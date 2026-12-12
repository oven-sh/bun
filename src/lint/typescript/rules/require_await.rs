use bun_lint::prelude::*;
use bun_lint::types::tsutils::{get_well_known_symbol_property_of_type, is_thenable_type};
use bun_lint::types::{Locate, Type};
use bun_lint::utils::eslint_utils::get_function_name_with_kind;
use bun_lint::utils::oxlint::tsgolint_function_head_loc;
use bun_lint::utils::ts_utils::{
    get_function_head_loc, is_start_of_expression_statement, needs_preceding_semicolon,
    upper_case_first,
};
use bun_lint_eslint::rules::require_await::{
    MISSING_AWAIT, REMOVE_ASYNC, State, mark_enclosing_function, node_with_async_keyword,
};

/// Disallow async functions which do not return promises and have no `await` expression.
pub struct RequireAwait;

fn is_thenable<'a>(node: impl Locate<'a>, ty: Type<'a>) -> bool {
    ty.is_unresolved() || is_thenable_type(node, ty)
}

fn is_thenable_expression(node: Expr) -> bool {
    is_thenable(node, node.ty())
}

/// Upstream gets the type of the `ts.ReturnStatement`'s `expression`, which includes the parentheses.
fn is_thenable_return(statement: Stmt) -> bool {
    matches!(statement.kind(), StmtKind::Return(Some(argument))
        if is_thenable(argument, argument.ts_node_with_parentheses().get_type_at_location()))
}

/// True if `func` returns something thenable.
fn returns_thenable(func: Func, tool: Tool) -> bool {
    if func.is_arrow() {
        // typescript-eslint checks every child of the arrow function that's neither a block nor an `await`, which
        // includes the parameters. tsgolint only checks the body.
        let has_thenable_parameter = tool == Tool::Eslint
            && func.params().iter().any(|param| {
                match param.default().is_none() && !param.is_rest() {
                    true => is_thenable(param.pat(), param.pat().ty()),
                    false => is_thenable(param, param.type_at_location()),
                }
            });
        if has_thenable_parameter {
            return true;
        }
        if let FnBody::Expr(body) = func.body()
            && is_thenable_expression(body)
        {
            return true;
        }
    }
    func.returns().any(is_thenable_return)
}

fn has_async_iterator(ty: Type) -> bool {
    if ty.is_union_or_intersection() {
        return ty.types().iter().any(has_async_iterator);
    }
    ty.is_unresolved() || get_well_known_symbol_property_of_type(ty, "asyncIterator").is_some()
}

/// True if the generator `func` delegates to an async generator or yields something thenable.
fn is_async_yield(func: Func, tool: Tool) -> bool {
    func.yields().any(|node| {
        let Some((Some(argument), star)) = node.as_yield() else {
            return false;
        };
        match argument.kind() {
            ExprKind::String(_)
            | ExprKind::Number(_)
            | ExprKind::BigInt(_)
            | ExprKind::Decimal(_)
            | ExprKind::Regex(_) => false,
            // typescript-eslint skips a `Literal`, tsgolint an `ast.IsLiteralExpression`.
            ExprKind::True | ExprKind::False | ExprKind::Null if tool == Tool::Eslint => false,
            ExprKind::Template(template) if tool == Tool::Oxlint && template.exprs().is_empty() => false,
            _ if star => has_async_iterator(argument.ty()),
            _ => is_thenable_expression(argument),
        }
    })
}

fn remove_async<'a>(fixer: Fixer<'a>, func: Func<'a>) -> Option<Vec<Fix>> {
    let file = fixer.file();
    let node = node_with_async_keyword(func);
    let async_token = file.tokens_in(node).find(|token| token.value() == b"async")?;
    let after = file.tokens_after(async_token).with_comments().next()?;
    let next_token = file.token_after(async_token)?;
    // Without the `async`, the next token could continue the previous line.
    let add_semi_colon = (next_token.is_punctuator("[") || next_token.is_punctuator("("))
        && (matches!(node, Node::Member(_)) || is_start_of_expression_statement(node))
        && needs_preceding_semicolon(node);
    let mut changes = vec![fixer.replace(
        Span::new(async_token.start(), after.start()),
        if add_semi_colon { ";" } else { "" },
    )];

    // `Promise<T>` becomes `T`, and `AsyncGenerator<T>` becomes `Generator<T>`.
    if let Some(return_type) = func.return_type()
        && let TypeKind::Ref { name, args } = return_type.kind()
        && let Some(type_name) = name.as_ident()
    {
        if func.is_generator() {
            if type_name.name().is("AsyncGenerator") {
                changes.push(fixer.replace(type_name, "Generator"));
            }
        } else if type_name.name().is("Promise")
            && let Some(angles) = args.angle_brackets_span()
        {
            changes.push(fixer.remove(Span::new(angles.end - 1, angles.end)));
            changes.push(fixer.remove(Span::new(type_name.start(), angles.start + 1)));
        }
    }
    Some(changes)
}

impl Rule for RequireAwait {
    const META: Meta = Meta::typescript("require-await", Kind::Suggestion)
        .has_suggestions()
        .presets(Presets::RECOMMENDED_TYPE_CHECKED)
        .requires_types()
        .extends_base_rule("require-await")
        .reports_on_exit();
    const ON: On = On::new()
        .exprs(&[ExprTag::Await])
        .stmts(&[StmtTag::ForOf])
        .var_decls()
        .finish();
    type State<'a> = State<'a>;

    fn new(_: &Options) -> Self {
        RequireAwait
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<State<'a>> {
        State::new(file, true)
    }

    fn expr<'a>(&self, node: Expr<'a>, cx: &mut Cx<'a, Self>) {
        mark_enclosing_function(node.into(), cx);
    }

    fn stmt<'a>(&self, node: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        if node.as_for_of().is_some_and(|(.., is_await)| is_await) {
            mark_enclosing_function(node.into(), cx);
        }
    }

    #[inline]
    fn var_decl<'a>(&self, node: VarDecl<'a>, cx: &mut Cx<'a, Self>) {
        if node.var_kind() == VarKind::AwaitUsing {
            mark_enclosing_function(node.into(), cx);
        }
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        let tool = cx.language().tool();
        let has_await = std::mem::take(&mut cx.state.has_await);
        for (func, has_await) in std::mem::take(&mut cx.state.candidates).into_iter().zip(has_await) {
            if has_await
                || returns_thenable(func, tool)
                || func.is_generator() && is_async_yield(func, tool)
            {
                continue;
            }
            let name = get_function_name_with_kind(func, false);
            let report_span = match cx.language().tool() {
                Tool::Oxlint => tsgolint_function_head_loc(func),
                Tool::Eslint => get_function_head_loc(func),
            };
            cx.report(report_span, MISSING_AWAIT)
                .claims(func)
                .data("name", upper_case_first(&name).into_owned())
                .suggest_behavior_change(REMOVE_ASYNC, &[], |fixer| remove_async(fixer, func));
        }
    }
}
