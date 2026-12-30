use crate::jsx::{Child, children};
use crate::nextjs::{elements_named, specifier_locals};
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Prevent usage of `next/script` in `next/head` component. `TITLE`: prevent usage of `<title>` with `Head` component
/// from `next/document`.
pub struct NoElementInHead<const TITLE: bool = false>;

/// [rule name, module, element]
const TEXTS: [[&str; 3]; 2] =
    [["no-script-component-in-head", "next/head", "Script"], ["no-title-in-document-head", "next/document", "title"]];
const MESSAGES: [&Message; 2] = [
    &Message::new("", "Prevent usage of `next/script` in `next/head` component."),
    &Message::new("", "Prevent usage of `<title>` with `Head` component from `next/document`."),
];
const PACKAGE_MESSAGES: [&Message; 2] = [
    &Message::new(
        "",
        "`next/script` should not be used in `next/head` component. Move `<Script />` outside of `<Head>` instead. See: https://nextjs.org/docs/messages/no-script-component-in-head",
    ),
    &Message::new(
        "",
        "Do not use `<title>` element with `<Head />` component from `next/document`. Titles should defined at the page-level using `<Head />` from `next/head` instead. See: https://nextjs.org/docs/messages/no-title-in-document-head",
    ),
];

impl<const TITLE: bool> Rule for NoElementInHead<TITLE> {
    const META: Meta =
        Meta::plugin(Plugin::Nextjs, TEXTS[TITLE as usize][0], Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().stmts(&[StmtTag::Import]).exprs(&[ExprTag::Jsx]);
    /// With an ESLint config, where the first import starts that makes the package check the elements after it.
    type State<'a> = u32;

    fn new(_: &Options) -> Self {
        Self
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        match file.language().follows_package() {
            true => On::new().exprs(&[ExprTag::Jsx]),
            false => On::new().stmts(&[StmtTag::Import]),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<u32> {
        let [_, module, element] = TEXTS[TITLE as usize];
        if !file.mentions(module) || !file.mentions(element) {
            return None;
        }
        if !file.language().follows_package() {
            return Some(0);
        }
        if !file.mentions("Head") {
            return None;
        }
        // The package's `no-title-in-document-head` only counts an import that binds the name `Head`, whatever to.
        let binds_head = |import: Import| specifier_locals(import).any(|it| it.name().is("Head"));
        let imports = file.stmts_of_kind(StmtTag::Import).filter(|it| {
            matches!(it.kind(), StmtKind::Import(import) if import.spec().is(module) && (!TITLE || binds_head(import)))
        });
        imports.map(|it| it.span().start).min()
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Jsx(head) = e.kind() else {
            return;
        };
        if e.span().start < cx.state || !head.tag().is_some_and(|it| it.is_ident("Head")) {
            return;
        }
        let element_name = TEXTS[TITLE as usize][2];
        let found = head.children().iter().find(|child| {
            child.jsx_container_span().is_none()
                && matches!(child.kind(), ExprKind::Jsx(it) if it.tag().is_some_and(|it| it.is_ident(element_name)))
        });
        if let Some(found) = found {
            cx.report(if TITLE { found } else { e }, PACKAGE_MESSAGES[TITLE as usize]).listened_on(e);
        }
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let [_, module, element_name] = TEXTS[TITLE as usize];
        let StmtKind::Import(import) = stmt.kind() else {
            return;
        };
        let local = match TITLE {
            // The first name in the braces, whatever it is.
            true => import.named().first().map(|it| it.local()),
            false => import.default(),
        };
        let Some(local) = local.filter(|_| import.spec().is(module)) else {
            return;
        };
        for (name, head) in elements_named(import, local) {
            for child in children(cx.file(), head) {
                if matches!(child, Child::Element(element) if element.tag().is_some_and(|it| it.is_ident(element_name))) {
                    cx.report(name, MESSAGES[TITLE as usize]);
                }
            }
        }
    }
}
