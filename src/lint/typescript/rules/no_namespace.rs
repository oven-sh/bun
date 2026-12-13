use bun_lint::prelude::*;

/// Disallow TypeScript namespaces.
pub struct NoNamespace {
    allow_declarations: bool,
    allow_definition_files: bool,
}

const MODULE_SYNTAX_IS_PREFERRED: &Message = &Message::new(
    "moduleSyntaxIsPreferred",
    "ES2015 module syntax is preferred over namespaces.",
);

/// True if it has the `declare` modifier, or is inside a namespace, a module or a `global` that does.
fn is_declaration(stmt: Stmt) -> bool {
    let has_declare = |it: Stmt| it.tag() == StmtTag::Module && it.flags().contains(Flags::AMBIENT);
    has_declare(stmt) || Node::Stmt(stmt).ancestors().filter_map(Node::as_stmt).any(has_declare)
}

impl Rule for NoNamespace {
    const META: Meta = Meta::typescript("no-namespace", Kind::Suggestion).recommended();
    const ON: On = On::new().stmts(&[StmtTag::Module]);
    type State<'a> = ();

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        NoNamespace {
            allow_declarations: options.bool_or("allowDeclarations", false),
            allow_definition_files: options.bool_or("allowDefinitionFiles", true),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        if self.allow_definition_files && ts_utils::is_definition_file(file.path()) {
            return None;
        }
        Some(())
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let StmtKind::Module(module) = stmt.kind() else {
            return;
        };
        let ModuleName::Ident(name) = module.name() else {
            return;
        };
        if self.allow_declarations && is_declaration(stmt) {
            return;
        }
        // oxlint points at the keyword, which comes right before the name.
        let end = cx.file().end_of_token_before(name.span().start);
        let keyword = if cx.slice(Span::new(0, end)).ends_with(b"namespace") { "namespace" } else { "module" };
        let report_span = match cx.language().tool() {
            Tool::Oxlint => Span::new(end.saturating_sub(keyword.len() as u32), end),
            Tool::Eslint => stmt.span_without_export(),
        };
        cx.report(report_span, MODULE_SYNTAX_IS_PREFERRED);
    }
}
