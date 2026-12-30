use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Prevents the assignment or declaration of variables named `module` in Next.js applications.
pub struct NoAssignModuleVariable;

const NO_ASSIGN_MODULE_VARIABLE: &Message = &Message::new("", "Do not assign to the variable `module`.");
const PACKAGE_NO_ASSIGN_MODULE_VARIABLE: &Message = &Message::new(
    "",
    "Do not assign to the variable `module`. See: https://nextjs.org/docs/messages/no-assign-module-variable",
);

impl Rule for NoAssignModuleVariable {
    const META: Meta =
        Meta::plugin(Plugin::Nextjs, "no-assign-module-variable", Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().stmts(&[StmtTag::Var]).var_decls();
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        NoAssignModuleVariable
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        match file.language().follows_package() {
            true => On::new().stmts(&[StmtTag::Var]),
            false => On::new().var_decls(),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        file.mentions("module").then_some(())
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let is_module = |it: VarDecl| it.pat().as_ident().is_some_and(|name| name.is("module"));
        if stmt.as_var().is_some_and(|declarations| declarations.iter().any(is_module)) {
            cx.report(stmt.span_without_export(), PACKAGE_NO_ASSIGN_MODULE_VARIABLE);
        }
    }

    fn var_decl<'a>(&self, declarator: VarDecl<'a>, cx: &mut Cx<'a, Self>) {
        let id = declarator.pat();
        let is_catch_parameter = || matches!(declarator.parent(), Node::Stmt(stmt) if stmt.tag() == StmtTag::Try);
        if id.as_ident().is_some_and(|name| name.is("module")) && !is_catch_parameter() {
            cx.report(id, NO_ASSIGN_MODULE_VARIABLE);
        }
    }
}
