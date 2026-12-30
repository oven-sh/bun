use crate::jsx::{as_jsx_element, get_string_literal_prop_value, has_jsx_prop};
use crate::nextjs::{
    ImportedName, after_element_listeners, find_url_query_value, first_specifier, get_next_script_import_local_name,
    get_search_param, is_next_polyfilled_feature,
};
use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use std::borrow::Cow;
use std::cell::OnceCell;

/// Prevent use of unsafe polyfill.io domains and duplicate polyfills.
pub struct NoUnwantedPolyfillio;

const NO_UNWANTED_POLYFILLIO: &Message = &Message::new(
    "",
    "No duplicate polyfills from Polyfill.io are allowed. {{polyfill_name}} already shipped with Next.js.",
);
const POLYFILL_IO_SECURITY_WARNING: &Message =
    &Message::new("", "Using polyfill.io is a security risk due to a supply chain attack in 2024.");
const PACKAGE_NO_UNWANTED_POLYFILLIO: &Message = &Message::new(
    "",
    "No duplicate polyfills from Polyfill.io are allowed. {{features}} {{verb}} already shipped with Next.js. See: https://nextjs.org/docs/messages/no-unwanted-polyfillio",
);

#[derive(Default)]
pub struct State<'a> {
    /// `get_next_script_import_local_name`
    script_import: OnceCell<Option<Name<'a>>>,
    /// The package's `scriptImport`.
    script_imports: OnceCell<ImportedName<'a>>,
}

impl Rule for NoUnwantedPolyfillio {
    const META: Meta = Meta::plugin(Plugin::Nextjs, "no-unwanted-polyfillio", Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    type State<'a> = State<'a>;

    fn new(_: &Options) -> Self {
        NoUnwantedPolyfillio
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<State<'a>> {
        file.mentions("src").then(State::default)
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(jsx) = as_jsx_element(e) else {
            return;
        };
        if cx.language().follows_package() {
            check_like_package(e, jsx, cx);
            return;
        }
        let (Some(tag_name), Some(src)) = (jsx.tag().and_then(Expr::as_ident), has_jsx_prop(jsx, "src")) else {
            return;
        };
        let Some(src_str) = get_string_literal_prop_value(src).filter(|it| it.starts_with(b"https://")) else {
            return;
        };
        let starts_with_any = |prefixes: &[&[u8]]| prefixes.iter().any(|it| src_str.starts_with(it));
        let is_unsafe = starts_with_any(&[b"https://cdn.polyfill.io/v2/", b"https://polyfill.io/v3/"]);
        if !is_unsafe
            && !starts_with_any(&[
                b"https://polyfill-fastly.net/",
                b"https://polyfill-fastly.io/",
                b"https://cdnjs.cloudflare.com/polyfill/",
            ])
        {
            return;
        }
        if !tag_name.is("script")
            && *cx.state.script_import.get_or_init(|| get_next_script_import_local_name(cx.file())) != Some(tag_name)
        {
            return;
        }
        if is_unsafe {
            cx.report(src, POLYFILL_IO_SECURITY_WARNING);
            return;
        }
        let Some(features_value) = find_url_query_value(src_str, b"features") else {
            return;
        };
        let (mut polyfill_name, mut count) = (Vec::new(), 0);
        let features = strings::split(features_value, b"%2C").flat_map(|it| strings::split(it, b","));
        for feature in features.filter(|it| is_next_polyfilled_feature(it)) {
            if count > 0 {
                polyfill_name.extend_from_slice(b", ");
            }
            polyfill_name.extend_from_slice(feature);
            count += 1;
        }
        if count > 0 {
            polyfill_name.extend_from_slice(if count > 1 { " are" } else { " is" }.as_bytes());
            cx.report(src, NO_UNWANTED_POLYFILLIO).data("polyfill_name", polyfill_name);
        }
    }
}

fn check_like_package<'a>(e: Expr<'a>, jsx: Jsx<'a>, cx: &Cx<'a, NoUnwantedPolyfillio>) {
    let (Some(tag_name), Some(src)) = (jsx.tag().and_then(Expr::as_ident), has_jsx_prop(jsx, "src")) else {
        return;
    };
    if !tag_name.is("script") {
        let imports = cx.state.script_imports.get_or_init(|| ImportedName::of(cx.file(), "next/script", first_specifier));
        if imports.at(e.span().start) != Some(tag_name) {
            return;
        }
    }
    // Upstream throws for a `src` without a value.
    let Some(value) = src.value() else {
        return;
    };
    let src = match value.kind() {
        ExprKind::String(text) if value.jsx_container_span().is_none() => text.bytes(),
        _ => return,
    };
    const PREFIXES: [&[u8]; 5] = [
        b"https://cdn.polyfill.io/v2/",
        b"https://polyfill.io/v3/",
        b"https://polyfill-fastly.net/",
        b"https://polyfill-fastly.io/",
        b"https://cdnjs.cloudflare.com/polyfill/",
    ];
    if !PREFIXES.iter().any(|it| src.starts_with(it)) {
        return;
    }
    let search = search_of(src);
    let features = get_search_param(&search, b"features").unwrap_or_default();
    // The package's list has one more than oxlint's.
    let is_unwanted = |it: &&[u8]| is_next_polyfilled_feature(it) || *it == b"Object.hasOwn";
    let (mut unwanted, mut count) = (Vec::new(), 0);
    for feature in strings::split(&features, b",").filter(is_unwanted) {
        if count > 0 {
            unwanted.extend_from_slice(b", ");
        }
        unwanted.extend_from_slice(feature);
        count += 1;
    }
    if count > 0 {
        let verb = if count > 1 { "are" } else { "is" };
        let report = cx.report(jsx.opening_span(), PACKAGE_NO_UNWANTED_POLYFILLIO);
        let report = if tag_name.is("script") { report } else { after_element_listeners(report, jsx) };
        report.data("features", unwanted).data("verb", verb);
    }
}

/// `new URL(src).search` without its `?`, for a `src` that starts with `https://`, a host and a `/`.
fn search_of(src: &[u8]) -> Cow<'_, [u8]> {
    // The URL parser drops the spaces and control characters at the end, and every tab and line break.
    let mut url = src;
    while let [rest @ .., last] = url
        && *last <= b' '
    {
        url = rest;
    }
    let url = strings::split_once_char(url, b'#').map_or(url, |it| it.0);
    let query = strings::split_once_char(url, b'?').map_or(&b""[..], |it| it.1);
    if !strings::contains_any(query, b"\t\n\r") {
        return Cow::Borrowed(query);
    }
    Cow::Owned(query.iter().copied().filter(|it| !matches!(it, b'\t' | b'\n' | b'\r')).collect())
}
