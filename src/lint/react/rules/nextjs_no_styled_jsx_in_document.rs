use crate::jsx::has_jsx_prop;
use crate::nextjs::document_after_pages;
use bun_lint_oxlint::text::file_name;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Prevent usage of styled-jsx in `pages/_document.js`.
pub struct NoStyledJsxInDocument;

const NO_STYLED_JSX_IN_DOCUMENT: &Message = &Message::new("", "`styled-jsx` should not be used in `pages/_document.js`");
const PACKAGE_NO_STYLED_JSX_IN_DOCUMENT: &Message = &Message::new(
    "",
    "`styled-jsx` should not be used in `pages/_document.js`. See: https://nextjs.org/docs/messages/no-styled-jsx-in-document",
);

impl Rule for NoStyledJsxInDocument {
    const META: Meta =
        Meta::plugin(Plugin::Nextjs, "no-styled-jsx-in-document", Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        NoStyledJsxInDocument
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        let is_document = match file.language().follows_package() {
            true => document_after_pages(file.path()).is_some(),
            false => file_name(file.path()).starts_with(b"_document."),
        };
        is_document.then_some(())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        if let ExprKind::Jsx(jsx) = e.kind()
            && jsx.tag().is_some_and(|it| it.is_ident("style"))
            && has_jsx_prop(jsx, "jsx").is_some()
        {
            let message = match cx.language().follows_package() {
                true => PACKAGE_NO_STYLED_JSX_IN_DOCUMENT,
                false => NO_STYLED_JSX_IN_DOCUMENT,
            };
            cx.report(jsx.opening_span(), message);
        }
    }
}
