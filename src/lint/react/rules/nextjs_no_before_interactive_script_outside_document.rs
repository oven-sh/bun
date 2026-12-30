use crate::jsx::{as_jsx_element, get_string_literal_prop_value, has_jsx_prop};
use crate::nextjs::{
    ImportedName, after_element_listeners, after_pages, get_next_script_import_local_name, is_document_page,
    is_in_app_dir,
};
use bun_core::strings;
use bun_lint::paths::parse_posix;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use std::cell::OnceCell;

/// Prevent the usage of `next/script`'s `beforeInteractive` strategy outside of `pages/_document.js`.
pub struct NoBeforeInteractiveScriptOutsideDocument;

const NO_BEFORE_INTERACTIVE_SCRIPT_OUTSIDE_DOCUMENT: &Message =
    &Message::new("", "next/script's `beforeInteractive` strategy should not be used outside of `pages/_document.js`");
const PACKAGE_NO_BEFORE_INTERACTIVE_SCRIPT_OUTSIDE_DOCUMENT: &Message = &Message::new(
    "",
    "`next/script`'s `beforeInteractive` strategy should not be used outside of `pages/_document.js`. See: https://nextjs.org/docs/messages/no-before-interactive-script-outside-document",
);

/// The package's tests of the path: `/app/` with either slash anywhere in it, or a name that starts with `_document`
/// at the end of what follows `pages`.
fn is_in_app_dir_or_document(file_path: &[u8]) -> bool {
    let app = [&b"/app/"[..], b"/app\\", b"\\app/", b"\\app\\"];
    app.iter().any(|it| strings::contains(file_path, it))
        || after_pages(file_path).is_some_and(|document| parse_posix(document).name.starts_with(b"_document"))
}

impl Rule for NoBeforeInteractiveScriptOutsideDocument {
    const META: Meta = Meta::plugin(Plugin::Nextjs, "no-before-interactive-script-outside-document", Kind::Problem)
        .oxlint_without_eslint();
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    /// `get_next_script_import_local_name` for oxlint, and the package's `scriptImportName`.
    type State<'a> = (OnceCell<Option<Name<'a>>>, ImportedName<'a>);

    fn new(_: &Options) -> Self {
        NoBeforeInteractiveScriptOutsideDocument
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<Self::State<'a>> {
        if !file.mentions("beforeInteractive") || !file.mentions("next/script") {
            return None;
        }
        if file.language().follows_package() {
            if is_in_app_dir_or_document(file.path()) {
                return None;
            }
            let names = ImportedName::of(file, "next/script", Import::default);
            return (!names.is_empty()).then(|| (OnceCell::new(), names));
        }
        if is_in_app_dir(file.path()) || is_document_page(file.path()) {
            return None;
        }
        Some((OnceCell::new(), ImportedName::default()))
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(jsx) = as_jsx_element(e) else {
            return;
        };
        let (Some(tag_name), Some(strategy)) = (jsx.tag().and_then(Expr::as_ident), has_jsx_prop(jsx, "strategy")) else {
            return;
        };
        if cx.language().follows_package() {
            // `strategy.value.value`, which a value in braces doesn't have.
            let value = strategy.value().filter(|it| it.jsx_container_span().is_none()).and_then(Expr::as_string);
            if value.is_some_and(|it| it.is("beforeInteractive")) && cx.state.1.at(e.span().start) == Some(tag_name) {
                let report = cx.report(jsx.opening_span(), PACKAGE_NO_BEFORE_INTERACTIVE_SCRIPT_OUTSIDE_DOCUMENT);
                after_element_listeners(report, jsx);
            }
            return;
        }
        if get_string_literal_prop_value(strategy).is_some_and(|it| it == b"beforeInteractive")
            && *cx.state.0.get_or_init(|| get_next_script_import_local_name(cx.file())) == Some(tag_name)
        {
            cx.report(strategy, NO_BEFORE_INTERACTIVE_SCRIPT_OUTSIDE_DOCUMENT);
        }
    }
}
