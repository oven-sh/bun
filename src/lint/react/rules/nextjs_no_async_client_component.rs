use bun_core::strings;
use bun_lint_oxlint::ast_util::get_declaration_of_variable;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Prevent client components from being async functions.
pub struct NoAsyncClientComponent;

const NO_ASYNC_CLIENT_COMPONENT: &Message = &Message::new("", "Prevent client components from being async functions.");
const PACKAGE_NO_ASYNC_CLIENT_COMPONENT: &Message = &Message::new(
    "",
    "Prevent Client Components from being async functions. See: https://nextjs.org/docs/messages/no-async-client-component",
);
/// The package's message before 15.4.
const PACKAGE_NO_ASYNC_CLIENT_COMPONENT_BEFORE_15_4: &Message = &Message::new(
    "",
    "Prevent client components from being async functions. See: https://nextjs.org/docs/messages/no-async-client-component",
);

impl Rule for NoAsyncClientComponent {
    const META: Meta =
        Meta::plugin(Plugin::Nextjs, "no-async-client-component", Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().finish();
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        NoAsyncClientComponent
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        if file.language().follows_package() {
            return file.mentions("use client").then_some(());
        }
        (file.mentions("use client") && file.body().iter().map_while(Stmt::directive).any(|it| it == b"use client")).then_some(())
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        if cx.language().follows_package() {
            return check_like_the_package(cx);
        }
        for stmt in cx.file().body() {
            check(stmt, cx);
        }
    }
}

/// `isCapitalized`
fn is_capitalized(name: Name) -> bool {
    name.bytes().first().is_some_and(u8::is_ascii_uppercase)
}

/// What the package takes for a component: the first statement of the file that is a function declaration named
/// `name` or that declares a variable of that name, if it is `async` or declares it as an `async` arrow function.
fn async_declaration_of<'a>(file: &'a File<'a>, name: Name<'a>) -> Option<Stmt<'a>> {
    let declares = |it: &VarDecl<'a>| it.pat().as_ident() == Some(name);
    let (statement, is_async) = file.body().iter().find_map(|it| match it.kind() {
        _ if it.is_exported() => None,
        StmtKind::Fn(func) if func.has_body() && func.name().is_some_and(|id| id.name() == name) => {
            Some((it, func.is_async()))
        }
        StmtKind::Var(declarations) => {
            let init = declarations.iter().find(declares)?.init().and_then(Expr::as_fn);
            Some((it, init.is_some_and(|func| func.is_arrow() && func.is_async())))
        }
        _ => None,
    })?;
    is_async.then_some(statement)
}

fn check_like_the_package(cx: &Cx<'_, NoAsyncClientComponent>) {
    let mut statements = cx.file().body().iter();
    // The package takes any statement that is this string for the directive, and only looks at what follows it.
    let is_use_client = |it: Stmt| it.as_expr().and_then(Expr::as_string).is_some_and(|value| value.is("use client"));
    if !statements.any(is_use_client) {
        return;
    }
    let is_before_15_4 = cx.language().next_plugin < (15, 4, 0);
    let message =
        if is_before_15_4 { PACKAGE_NO_ASYNC_CLIENT_COMPONENT_BEFORE_15_4 } else { PACKAGE_NO_ASYNC_CLIENT_COMPONENT };
    // The package's listener is on `Program`.
    let program = cx.file().span();
    for statement in statements {
        match statement.kind() {
            StmtKind::Fn(func) if statement.is_default_export() && func.has_body() && func.is_async() => {
                // Upstream throws if the function has no name.
                if func.name().is_some_and(|id| is_capitalized(id.name())) {
                    cx.report(statement, message).listened_on(program);
                }
            }
            StmtKind::ExportDefault(id) => {
                let name = id.as_ident().filter(|name| is_capitalized(*name));
                if let Some(declaration) = name.and_then(|name| async_declaration_of(cx.file(), name)) {
                    cx.report(declaration, message).listened_on(program);
                }
            }
            _ => {}
        }
    }
}

fn starts_with_uppercase(name: &[u8]) -> bool {
    strings::wtf8_first_codepoint(name).and_then(char::from_u32).is_some_and(char::is_uppercase)
}

/// Returns the name of an `async function Name`.
fn name_of_async_component(func: Func<'_>) -> Option<Ident<'_>> {
    func.name().filter(|name| func.is_async() && starts_with_uppercase(name.bytes()))
}

fn check<'a>(stmt: Stmt<'a>, cx: &Cx<'a, NoAsyncClientComponent>) {
    match stmt.kind() {
        StmtKind::Fn(func) if stmt.is_default_export() => {
            if let Some(name) = name_of_async_component(func) {
                cx.report(name, NO_ASYNC_CLIENT_COMPONENT);
            }
        }
        StmtKind::ExportDefault(id) if !id.is_parenthesized() => match get_declaration_of_variable(id) {
            Some(Declaration::Fn(func)) => {
                if let Some(name) = name_of_async_component(func) {
                    cx.report(name, NO_ASYNC_CLIENT_COMPONENT);
                }
            }
            Some(Declaration::Var(binding)) => {
                if let Node::VarDecl(declarator) = binding.parent()
                    && binding.as_ident().is_some_and(|name| starts_with_uppercase(name.bytes()))
                    && let Some(init) = declarator.init().filter(|it| !it.is_parenthesized())
                    && init.as_fn().is_some_and(|func| func.is_arrow() && func.is_async())
                {
                    cx.report(binding, NO_ASYNC_CLIENT_COMPONENT);
                }
            }
            _ => {}
        },
        _ => {}
    }
}
