use bun_lint::prelude::*;

/// Disallow `let` or `var` variables that are read but never assigned.
pub struct NoUnassignedVars;

const UNASSIGNED: &Message = &Message::new(
    "unassigned",
    "'{{name}}' is always 'undefined' because it's never assigned.",
);

/// True if the statement has the `declare` modifier, or is in a namespace that has it.
fn is_declared(decl: VarDecl<'_>) -> bool {
    // In a declaration file everything has the flag.
    decl.flags().contains(Flags::AMBIENT)
        && (!decl.file().is_declaration_file()
            || Node::VarDecl(decl).ancestors().any(|ancestor| match ancestor {
                Node::Stmt(stmt) => {
                    matches!(stmt.tag(), StmtTag::Var | StmtTag::Module) && stmt.flags().contains(Flags::AMBIENT)
                }
                _ => false,
            }))
}

/// oxlint doesn't report a variable declared in a loop's head, or anywhere in a namespace.
fn oxlint_skips(decl: VarDecl<'_>) -> bool {
    let is_module = |it: Node| matches!(it, Node::Stmt(stmt) if stmt.tag() == StmtTag::Module);
    matches!(decl.parent().parent(), Node::Stmt(stmt) if stmt.is_loop()) || Node::VarDecl(decl).ancestors().any(is_module)
}

impl Rule for NoUnassignedVars {
    const META: Meta = Meta::eslint("no-unassigned-vars", Kind::Problem).recommended();
    const ON: On = On::new().var_decls();
    no_state!();

    fn new(_: &Options) -> Self {
        NoUnassignedVars
    }

    fn var_decl<'a>(&self, decl: VarDecl<'a>, cx: &mut Cx<'a, Self>) {
        if decl.init().is_some() || decl.var_kind() == VarKind::Const {
            return;
        }
        let Some(name) = decl.pat().as_ident() else {
            return;
        };
        // Otherwise it's a `catch` parameter.
        let is_declarator = matches!(decl.parent(), Node::Stmt(stmt) if stmt.tag() == StmtTag::Var);
        if !is_declarator || is_declared(decl) {
            return;
        }
        let Some(symbol) = decl.pat().symbol() else {
            return;
        };
        // Another script of the page may assign it.
        if cx.file().is_shared_with_page(symbol.scope()) {
            return;
        }
        let is_oxlint = cx.language().is_oxlint();
        // In oxc, a declaration's initializer isn't a write: `var a; var a = 1;`.
        let has_writes = symbol.has_writes()
            && (!is_oxlint || symbol.references().any(|it| it.is_write() && it.expr().is_some()));
        if !has_writes && symbol.has_reads() {
            // In oxc, the type `typeof a` doesn't read `a`, and JSX doesn't read `React`.
            let is_read = |it: Reference| {
                it.is_read() && !it.is_jsx_pragma() && !it.expr().is_some_and(Expr::is_in_type_query)
            };
            if is_oxlint && (oxlint_skips(decl) || !symbol.references().any(is_read)) {
                return;
            }
            // oxlint points at the name, without its type.
            let location = if is_oxlint { decl.pat().span() } else { decl.span() };
            cx.report(location, UNASSIGNED).data("name", name);
        }
    }
}
