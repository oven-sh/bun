use crate::nextjs::is_in_app_dir;
use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Prevents the usage of the native `<head>` element inside a Next.js application.
pub struct NoHeadElement;

const NO_HEAD_ELEMENT: &Message = &Message::new("", "Do not use `<head>` element. Use `<Head />` from `next/head` instead.");
const PACKAGE_NO_HEAD_ELEMENT: &Message = &Message::new(
    "",
    "Do not use `<head>` element. Use `<Head />` from `next/head` instead. See: https://nextjs.org/docs/messages/no-head-element",
);

impl Rule for NoHeadElement {
    const META: Meta = Meta::plugin(Plugin::Nextjs, "no-head-element", Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        NoHeadElement
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        if !file.mentions("head") {
            return None;
        }
        let is_in_app_dir = match file.language().follows_package() {
            true => strings::contains(file.path(), b"app/"),
            false => is_in_app_dir(file.path()),
        };
        (!is_in_app_dir).then_some(())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        if let ExprKind::Jsx(jsx) = e.kind()
            && jsx.tag().is_some_and(|it| it.is_ident("head"))
        {
            let message = match cx.language().follows_package() {
                true => PACKAGE_NO_HEAD_ELEMENT,
                false => NO_HEAD_ELEMENT,
            };
            cx.report(jsx.opening_span(), message);
        }
    }
}
