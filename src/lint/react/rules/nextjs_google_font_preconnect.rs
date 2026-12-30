use crate::jsx::{as_jsx_element, get_string_literal_prop_value, has_jsx_prop_ignore_case};
use crate::nextjs::{NodeAttributeValue, NodeAttributes};
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Enforces the presence of `rel="preconnect"` when using Google Fonts via `<link>` tags.
pub struct GoogleFontPreconnect;

const GOOGLE_FONT_PRECONNECT: &Message = &Message::new("", "`rel=\"preconnect\"` is missing from Google Font.");
const PACKAGE_GOOGLE_FONT_PRECONNECT: &Message = &Message::new(
    "",
    "`rel=\"preconnect\"` is missing from Google Font. See: https://nextjs.org/docs/messages/google-font-preconnect",
);

impl Rule for GoogleFontPreconnect {
    const META: Meta = Meta::plugin(Plugin::Nextjs, "google-font-preconnect", Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        GoogleFontPreconnect
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        file.mentions("link").then_some(())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(jsx) = as_jsx_element(e) else {
            return;
        };
        let Some(name) = jsx.tag().filter(|it| it.is_ident("link")) else {
            return;
        };
        if cx.language().follows_package() {
            let Some(attributes) = NodeAttributes::new(jsx) else {
                return;
            };
            if let NodeAttributeValue::String(href) = attributes.value("href")
                && href.starts_with(b"https://fonts.gstatic.com")
                && !matches!(attributes.value("rel"), NodeAttributeValue::String(b"preconnect"))
            {
                cx.report(jsx.opening_span(), PACKAGE_GOOGLE_FONT_PRECONNECT);
            }
            return;
        }
        let href = has_jsx_prop_ignore_case(jsx, "href").and_then(get_string_literal_prop_value);
        if !href.is_some_and(|it| it.starts_with(b"https://fonts.gstatic.com")) {
            return;
        }
        let rel = has_jsx_prop_ignore_case(jsx, "rel").and_then(get_string_literal_prop_value);
        if rel.is_none_or(|it| it != b"preconnect") {
            cx.report(name, GOOGLE_FONT_PRECONNECT);
        }
    }
}
