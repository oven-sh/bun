use crate::jsx::{as_jsx_element, get_prop_value, get_string_literal_prop_value, has_jsx_prop_ignore_case};
use crate::nextjs::{NodeAttributeValue, NodeAttributes};
use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Enforces the use of the `next/script` component when implementing Google Analytics in Next.js applications, instead of using
/// regular `<script>` tags.
pub struct NextScriptForGa;

const NEXT_SCRIPT_FOR_GA: &Message =
    &Message::new("", "Prefer `next/script` component when using the inline script for Google Analytics.");
const PACKAGE_GOOGLE_ANALYTICS: &Message = &Message::new(
    "",
    "Prefer `GoogleAnalytics` component from `@next/third-parties/google` when using the inline script for Google Analytics. See: https://nextjs.org/docs/messages/next-script-for-ga",
);
const PACKAGE_GOOGLE_TAG_MANAGER: &Message = &Message::new(
    "",
    "Prefer `GoogleTagManager` component from `@next/third-parties/google` when using the inline script for Google Tag Manager. See: https://nextjs.org/docs/messages/next-script-for-ga",
);
/// The package's one message before 16.1, for both.
const PACKAGE_NEXT_SCRIPT_BEFORE_16_1: &Message = &Message::new(
    "",
    "Prefer `next/script` component when using the inline script for Google Analytics. See: https://nextjs.org/docs/messages/next-script-for-ga",
);

const SUPPORTED_SRCS: [&[u8]; 2] = [b"www.google-analytics.com/analytics.js", b"www.googletagmanager.com/gtag/js"];
const SUPPORTED_HTML_CONTENT_URLS: [&[u8]; 2] = [b"www.google-analytics.com/analytics.js", b"www.googletagmanager.com/gtm.js"];

impl Rule for NextScriptForGa {
    const META: Meta = Meta::plugin(Plugin::Nextjs, "next-script-for-ga", Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        NextScriptForGa
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        file.mentions("script").then_some(())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(jsx) = as_jsx_element(e) else {
            return;
        };
        let Some(name) = jsx.tag().filter(|it| it.is_ident("script")) else {
            return;
        };
        if cx.language().follows_package() {
            if let Some(message) = package_message(jsx) {
                let is_before_16_1 = cx.language().next_plugin < (16, 1, 0);
                cx.report(jsx.opening_span(), if is_before_16_1 { PACKAGE_NEXT_SCRIPT_BEFORE_16_1 } else { message });
            }
            return;
        }
        let src = has_jsx_prop_ignore_case(jsx, "src").and_then(get_string_literal_prop_value);
        let has_any = |text: &[u8], urls: [&[u8]; 2]| urls.iter().any(|url| strings::contains(text, url));
        if src.is_some_and(|src| has_any(src, SUPPORTED_SRCS))
            || matches!(get_dangerously_set_inner_html_prop_value(jsx).filter(|it| !it.is_parenthesized()).map(Expr::kind),
                Some(ExprKind::Template(template)) if has_any(template.raw(0), SUPPORTED_HTML_CONTENT_URLS))
        {
            cx.report(name, NEXT_SCRIPT_FOR_GA);
        }
    }
}

/// Returns the `a` in `dangerouslySetInnerHTML={{ __html: a }}`.
fn get_dangerously_set_inner_html_prop_value(jsx: Jsx<'_>) -> Option<Expr<'_>> {
    let object = get_prop_value(has_jsx_prop_ignore_case(jsx, "dangerouslysetinnerhtml")?)?.as_expression()?;
    let ExprKind::Object(properties) = object.kind() else {
        return None;
    };
    if object.is_parenthesized() {
        return None;
    }
    let is_html = |it: &Prop| matches!(it.key().map(Key::kind), Some(KeyKind::Ident(name)) if name.is("__html"));
    properties.iter().find(is_html)?.value()
}

/// What the package reports for a `<script>`. Google Analytics and Google Tag Manager are told apart by the first of
/// [`SUPPORTED_SRCS`] and [`SUPPORTED_HTML_CONTENT_URLS`] or the second.
fn package_message(jsx: Jsx<'_>) -> Option<&'static Message> {
    if jsx.attrs().is_empty() {
        return None;
    }
    let attributes = NodeAttributes::new(jsx)?;
    let message_for = |text: &[u8], [analytics, tag_manager]: [&[u8]; 2]| {
        if strings::contains(text, analytics) {
            return Some(PACKAGE_GOOGLE_ANALYTICS);
        }
        strings::contains(text, tag_manager).then_some(PACKAGE_GOOGLE_TAG_MANAGER)
    };
    if let NodeAttributeValue::String(src) = attributes.value("src")
        && let Some(message) = message_for(src, SUPPORTED_SRCS)
    {
        return Some(message);
    }
    // `dangerouslySetInnerHTML[0].value.quasis?.[0]?.value?.raw`: only the first property is read, whatever its
    // name. Upstream throws if that is a spread, and for a string that isn't empty.
    let NodeAttributeValue::Properties(properties) = attributes.value("dangerouslySetInnerHTML") else {
        return None;
    };
    let html = properties.first().filter(|it| it.kind() != PropKind::Spread)?.value()?;
    match html.kind() {
        ExprKind::Template(template) => message_for(template.raw(0), SUPPORTED_HTML_CONTENT_URLS),
        _ => None,
    }
}
