use crate::nextjs::{ImportedName, elements_named, specifier_locals};
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Prevent duplicate usage of `<Head>` in `pages/_document.js`.
pub struct NoDuplicateHead;

const NO_DUPLICATE_HEAD: &Message = &Message::new("", "Do not include multiple instances of `<Head/>`");
const PACKAGE_NO_DUPLICATE_HEAD: &Message = &Message::new(
    "",
    "Do not include multiple instances of `<Head/>`. See: https://nextjs.org/docs/messages/no-duplicate-head",
);

impl Rule for NoDuplicateHead {
    const META: Meta = Meta::plugin(Plugin::Nextjs, "no-duplicate-head", Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().stmts(&[StmtTag::Return, StmtTag::Import]);
    /// The package's `documentImportName`.
    type State<'a> = ImportedName<'a>;

    fn new(_: &Options) -> Self {
        NoDuplicateHead
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        match file.language().follows_package() {
            true => On::new().stmts(&[StmtTag::Return]),
            false => On::new().stmts(&[StmtTag::Import]),
        }
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<ImportedName<'a>> {
        if !file.mentions("Head") || !file.has_exprs([ExprTag::Jsx]) {
            return None;
        }
        if !file.language().follows_package() {
            return Some(ImportedName::default());
        }
        if !file.mentions("next/document") {
            return None;
        }
        let names = ImportedName::of(file, "next/document", Import::default);
        (!names.is_empty()).then_some(names)
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        let import = match stmt.kind() {
            StmtKind::Import(import) => import,
            StmtKind::Return(Some(value)) => return check_returned(stmt, value, cx),
            _ => return,
        };
        let Some(head) = specifier_locals(import).find(|it| it.name().is("Head")) else {
            return;
        };
        if !matches!(stmt.parent(), Node::File(_)) {
            return;
        }
        let mut elements = elements_named(import, head);
        if let (Some((first, _)), Some((second, _))) = (elements.next(), elements.next()) {
            let report = cx.report(first, NO_DUPLICATE_HEAD).label(second, "");
            elements.fold(report, |report, (further, _)| report.label(further, ""));
        }
    }
}

/// The package reports every `<Head>` but the first among the children of an element or a fragment that is returned
/// in a class declaration which extends the default import of `next/document`.
fn check_returned<'a>(statement: Stmt<'a>, value: Expr<'a>, cx: &Cx<'a, NoDuplicateHead>) {
    let ExprKind::Jsx(returned) = value.kind() else {
        return;
    };
    let is_head = |child: &Expr| {
        matches!(child.kind(), ExprKind::Jsx(it) if it.tag().is_some_and(|name| name.is_ident("Head")))
            && child.jsx_container_span().is_none()
    };
    let mut duplicates = returned.children().iter().filter(is_head).skip(1).peekable();
    if duplicates.peek().is_none() {
        return;
    }
    let Some(document) = cx.state.at(statement.span().start) else {
        return;
    };
    let is_document_class = |it: Node<'a>| match it {
        Node::Class(class) => {
            matches!(class.owner(), Node::Stmt(_)) && class.extends().and_then(Expr::as_ident) == Some(document)
        }
        _ => false,
    };
    if Node::Stmt(statement).ancestors().any(is_document_class) {
        for duplicate in duplicates {
            cx.report(duplicate, PACKAGE_NO_DUPLICATE_HEAD).listened_on(statement);
        }
    }
}
