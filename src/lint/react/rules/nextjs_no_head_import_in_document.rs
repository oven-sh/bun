use crate::nextjs::document_after_pages;
use bun_lint_oxlint::text::file_name;
use bun_core::strings;
use bun_lint::paths;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Prevents the usage of `next/head` inside a Next.js document.
pub struct NoHeadImportInDocument;

const NO_HEAD_IMPORT_IN_DOCUMENT: &Message = &Message::new("", "Prevent usage of `next/head` in `pages/_document.js`.");
const PACKAGE_NO_HEAD_IMPORT_IN_DOCUMENT: &Message = &Message::new(
    "",
    "`next/head` should not be imported in `pages{{document}}`. Use `<Head />` from `next/document` instead. See: https://nextjs.org/docs/messages/no-head-import-in-document",
);

/// `_document.*`, `_document*/index*`
fn is_document(file_path: &[u8]) -> bool {
    let name = file_name(file_path);
    name.starts_with(b"_document.")
        || name.starts_with(b"index")
            && strings::rsplit_once_char(file_path, b'/').is_some_and(|it| file_name(it.0).starts_with(b"_document"))
}

impl Rule for NoHeadImportInDocument {
    const META: Meta =
        Meta::plugin(Plugin::Nextjs, "no-head-import-in-document", Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().stmts(&[StmtTag::Import]);
    /// For the package, what follows `pages` in the path.
    type State<'a> = &'a [u8];

    fn new(_: &Options) -> Self {
        NoHeadImportInDocument
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<&'a [u8]> {
        if !file.mentions("next/head") {
            return None;
        }
        if !file.language().follows_package() {
            return is_document(file.path()).then_some(b"");
        }
        document_after_pages(file.path())
    }

    fn stmt<'a>(&self, stmt: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        if matches!(stmt.kind(), StmtKind::Import(import) if import.spec().is("next/head")) {
            if cx.language().follows_package() {
                let document = paths::to_native(cx.state.to_vec());
                cx.report(stmt, PACKAGE_NO_HEAD_IMPORT_IN_DOCUMENT).data("document", document);
                return;
            }
            cx.report(stmt, NO_HEAD_IMPORT_IN_DOCUMENT);
        }
    }
}
