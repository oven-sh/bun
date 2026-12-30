use crate::jsx::{as_jsx_element, get_string_literal_prop_value, has_jsx_prop_ignore_case};
use crate::nextjs::{NodeAttributeValue, NodeAttributes, find_url_query_value, get_search_param};
use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Enforce font-display behavior with Google Fonts.
pub struct GoogleFontDisplay;

const FONT_DISPLAY_PARAMETER_MISSING: &Message =
    &Message::new("", "A font-display parameter is missing (adding `&display=optional` is recommended).");
const NOT_RECOMMENDED_FONT_DISPLAY_VALUE: &Message =
    &Message::new("", "`{{font_display_value}}` is not a recommended font-display value.");
const PACKAGE_FONT_DISPLAY_PARAMETER_MISSING: &Message = &Message::new(
    "",
    "A font-display parameter is missing (adding `&display=optional` is recommended). See: https://nextjs.org/docs/messages/google-font-display",
);
const PACKAGE_NOT_RECOMMENDED: &Message =
    &Message::new("", "{{display}} is not recommended. See: https://nextjs.org/docs/messages/google-font-display");

impl Rule for GoogleFontDisplay {
    const META: Meta = Meta::plugin(Plugin::Nextjs, "google-font-display", Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        GoogleFontDisplay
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
            let NodeAttributeValue::String(href) = attributes.value("href") else {
                return;
            };
            if !href.starts_with(b"https://fonts.googleapis.com/css") {
                return;
            }
            // `href.split("?", 2)[1]`
            let query = strings::split(href, b"?").nth(1).unwrap_or_default();
            let display = match get_search_param(query, b"display").as_deref() {
                None => return drop(cx.report(jsx.opening_span(), PACKAGE_FONT_DISPLAY_PARAMETER_MISSING)),
                Some(b"auto") => "Auto",
                Some(b"block") => "Block",
                Some(b"fallback") => "Fallback",
                Some(_) => return,
            };
            cx.report(jsx.opening_span(), PACKAGE_NOT_RECOMMENDED).data("display", display);
            return;
        }
        let Some(href_prop) = has_jsx_prop_ignore_case(jsx, "href") else {
            return;
        };
        let Some(href) = get_string_literal_prop_value(href_prop) else {
            return;
        };
        if !href.starts_with(b"https://fonts.googleapis.com/css") {
            return;
        }
        match find_url_query_value(href, b"display") {
            None => drop(cx.report(name, FONT_DISPLAY_PARAMETER_MISSING)),
            Some(value @ (b"auto" | b"block" | b"fallback")) => {
                cx.report(href_prop, NOT_RECOMMENDED_FONT_DISPLAY_VALUE).data("font_display_value", value);
            }
            Some(_) => {}
        }
    }
}
