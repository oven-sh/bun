use bun_lint::prelude::*;

/// Disallow invocation of `require()`.
pub struct NoRequireImports {
    allow: Vec<Regex>,
    allow_as_import: bool,
}

const NO_REQUIRE_IMPORTS: &Message =
    &Message::new("noRequireImports", "A `require()` style import is forbidden.");

/// Returns the argument of `require(..)` if it's a string or a template without substitutions.
pub(crate) fn required_path(call: Call<'_>) -> Option<Name<'_>> {
    match call.args().first()?.kind() {
        ExprKind::String(value) => Some(value),
        ExprKind::Template(template) => template.as_static(),
        _ => None,
    }
}

impl NoRequireImports {
    fn is_import_path_allowed(&self, path: Option<Name>) -> bool {
        path.is_some_and(|path| self.allow.iter().any(|pattern| pattern.test(path.bytes())))
    }

    fn check_call<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(call) = e.as_call() else {
            return;
        };
        let callee = call.callee();
        if !callee.is_ident("require") || callee.symbol().is_some() {
            return;
        }
        let path = required_path(call);
        // Upstream looks up `require` by name only, so a type with that name counts too.
        if self.is_import_path_allowed(path) || Node::Expr(e).scope().resolve("require").is_some() {
            return;
        }
        cx.report(e, NO_REQUIRE_IMPORTS).hint("Use import, or await import() to load it later.");
    }

    fn check_import_equals<'a>(&self, statement: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        if let StmtKind::ImportEquals(import) = statement.kind()
            && let ImportEqualsTarget::Require(path) = import.target()
            && !self.is_import_path_allowed(path)
            && let Some(reference) = import.require_span()
        {
            // oxlint points at the declaration.
            let report_span = if cx.language().is_oxlint() { statement.span_without_export() } else { reference };
            cx.report(report_span, NO_REQUIRE_IMPORTS).hint("Use import.");
        }
    }
}

impl Rule for NoRequireImports {
    const META: Meta = Meta::typescript("no-require-imports", Kind::Problem).recommended().hints();
    const ON: On = On::new()
        .function_calls(&["require"])
        .stmts(&[StmtTag::ImportEquals]);
    no_state!();

    fn new(options: &Options) -> Self {
        let object = options.object(0);
        NoRequireImports {
            allow: (object.strings("allow").into_iter())
                .filter_map(|pattern| Regex::from_option(pattern.as_bytes(), "u").ok())
                .collect(),
            allow_as_import: object.bool_or("allowAsImport", false),
        }
    }

    fn validate(options: &Options) -> Result<(), Vec<u8>> {
        options.validate_patterns(options.object(0), &["allow"], "u")
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        let mut on = On::new();
        if file.mentions("require") {
            on = on.function_calls(&["require"]);
        }
        if !self.allow_as_import {
            on = on.stmts(&[StmtTag::ImportEquals]);
        }
        on
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        self.check_call(e, cx);
    }

    fn stmt<'a>(&self, statement: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        self.check_import_equals(statement, cx);
    }
}
