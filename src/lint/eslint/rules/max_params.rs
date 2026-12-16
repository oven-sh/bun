use bun_lint::prelude::*;

/// Enforce a maximum number of parameters in function definitions.
pub struct MaxParams(Config);

const EXCEED: &Message = &Message::new(
    "exceed",
    "{{name}} has too many parameters ({{count}}). Maximum allowed is {{max}}.",
);

enum CountThis {
    Never,
    ExceptVoid,
    Always,
}

/// The options and the check. typescript-eslint's rule of the same name is the same rule.
pub struct Config {
    /// `None` for `{ "maximum": 0 }`, where upstream compares against `undefined` and reports nothing.
    max: Option<usize>,
    count_this: CountThis,
    /// typescript-eslint passes the core rule a copy of the function without `this: void`.
    removes_void_this: bool,
}

impl Config {
    pub fn new(options: &Options) -> Config {
        let object = options.object(0);
        let max = match object.has("maximum") || object.has("max") {
            true => object
                .usize("maximum")
                .filter(|it| *it != 0)
                .or_else(|| object.usize("max")),
            false => Some(options.number(0).map_or(3, |it| it as usize)),
        };
        let count_this = match (object.str("countThis"), object.bool("countVoidThis")) {
            (Some("never"), _) => CountThis::Never,
            (Some("always"), _) | (None, Some(true)) => CountThis::Always,
            _ => CountThis::ExceptVoid,
        };
        Config {
            max,
            count_this,
            removes_void_this: false,
        }
    }

    /// For typescript-eslint's rule.
    pub fn new_for_typescript_eslint(options: &Options) -> Config {
        let config = Config::new(options);
        Config {
            removes_void_this: !matches!(config.count_this, CountThis::Always),
            ..config
        }
    }

    #[inline]
    pub fn check<'a, R: Rule>(&self, func: Func<'a>, cx: &Cx<'a, R>) {
        // `this` adds at most one.
        if let Some(max) = self.max
            && func.params().len() >= max
        {
            self.check_many(func, max, cx);
        }
    }

    #[inline(never)]
    fn check_many<'a, R: Rule>(&self, func: Func<'a>, max: usize, cx: &Cx<'a, R>) {
        let tool = cx.language().tool();
        let is_checked = match func.kind() {
            FnKind::Decl | FnKind::Expr | FnKind::Arrow | FnKind::FunctionType => true,
            // Without a body it's a `TSEmptyBodyFunctionExpression` or a `TSMethodSignature`. oxlint treats the first
            // as a function.
            FnKind::Method | FnKind::Getter | FnKind::Setter | FnKind::Constructor => {
                func.has_body()
                    || tool == Tool::Oxlint && matches!(func.owner(), Node::Member(it) if !it.is_signature())
            }
            _ => false,
        };
        if !is_checked {
            return;
        }
        let counts_this = func.this_param().is_some_and(|this| match self.count_this {
            CountThis::Never => false,
            CountThis::ExceptVoid => !this.ty().is_some_and(|ty| ty.is_keyword(Keyword::Void)),
            CountThis::Always => true,
        });
        // oxlint doesn't count a rest parameter.
        let has_uncounted_rest = tool == Tool::Oxlint && func.params().last().is_some_and(Param::is_rest);
        let count =
            func.params().len() + usize::from(counts_this) - usize::from(has_uncounted_rest);
        if count > max {
            // oxlint only uses the function's own name.
            let name = match (tool, func.name()) {
                (Tool::Eslint, _) => text::upper_case_first(&ast_utils::get_function_name_with_kind(func))
                    .into_owned(),
                (Tool::Oxlint, _) if func.is_arrow() => b"Arrow function".to_vec(),
                (Tool::Oxlint, Some(name)) => [&b"Function '"[..], name.bytes(), b"'"].concat(),
                (Tool::Oxlint, None) => b"Function".to_vec(),
            };
            // oxlint reports at the parameters.
            if tool == Tool::Oxlint && let Some(params) = func.params_span() {
                let report = cx.report(params, EXCEED).called_with(func);
                report
                    .data("name", name)
                    .data("count", count)
                    .data("max", max);
                return;
            }
            let mut head = ast_utils::get_function_head_loc(func);
            // In the copy, the remaining parameter looks like the one in `a => {}`.
            if self.removes_void_this
                && func.is_arrow()
                && func.arrow_span() != Some(head)
                && func.params().len() == 1
                && func
                    .this_param()
                    .is_some_and(|this| this.ty().is_some_and(|ty| ty.is_keyword(Keyword::Void)))
                && let Some(only) = func.params().first()
            {
                head.end = only.span().start;
            }
            // Before ESLint 10, a function type's head is whatever comes before its parameters.
            if cx.language().eslint_major < 10
                && func.kind() == FnKind::FunctionType
                && let Some(paren) = func.open_paren()
            {
                head = Span::new(func.estree_span().start, paren);
            }
            cx.report(head, EXCEED)
                .data("name", name)
                .data("count", count)
                .data("max", max);
        }
    }
}

impl Rule for MaxParams {
    const META: Meta = Meta::eslint("max-params", Kind::Suggestion);
    const ON: On = On::new().funcs();
    no_state!();

    fn new(options: &Options) -> Self {
        MaxParams(Config::new(options))
    }

    fn func<'a>(&self, func: Func<'a>, cx: &mut Cx<'a, Self>) {
        self.0.check(func, cx);
    }
}
