use crate::jsx::{get_jsx_attribute_name, get_prop_value};
use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use std::borrow::Cow;

/// Prevent the usage of the `<img>` element due to slower LCP and higher bandwidth.
pub struct NoImgElement;

const NO_IMG_ELEMENT: &Message = &Message::new("", "Using `<img>` could result in slower LCP and higher bandwidth.");
const PACKAGE_NO_IMG_ELEMENT: &Message = &Message::new(
    "",
    "Using `<img>` could result in slower LCP and higher bandwidth. Consider using `<Image />` from `next/image` or a custom image loader to automatically optimize images. This may incur additional usage or cost from your provider. See: https://nextjs.org/docs/messages/no-img-element",
);
/// The package's message before 15.1.
const PACKAGE_NO_IMG_ELEMENT_BEFORE_15_1: &Message = &Message::new(
    "",
    "Using `<img>` could result in slower LCP and higher bandwidth. Consider using `<Image />` from `next/image` to automatically optimize images. This may incur additional usage or cost from your provider. See: https://nextjs.org/docs/messages/no-img-element",
);

impl Rule for NoImgElement {
    const META: Meta = Meta::plugin(Plugin::Nextjs, "no-img-element", Kind::Problem).oxlint_without_eslint();
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    /// True if the file is one of the `app` directory's metadata images, where the package allows `<img>`.
    type State<'a> = bool;

    fn new(_: &Options) -> Self {
        NoImgElement
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<bool> {
        if !file.mentions("img") {
            return None;
        }
        let language = file.language();
        // The package has the exception since 15.1.5.
        Some(language.follows_package() && language.next_plugin >= (15, 1, 5) && is_metadata_image(file))
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Jsx(jsx) = e.kind() else {
            return;
        };
        let Some(name) = jsx.tag().filter(|it| it.is_ident("img")) else {
            return;
        };
        let is_child_of_picture = e.jsx_container_span().is_none()
            && matches!(e.parent().as_expr().map(Expr::kind),
                Some(ExprKind::Jsx(parent)) if parent.tag().is_some_and(|it| it.is_ident("picture")));
        if cx.language().follows_package() {
            if !jsx.attrs().is_empty() && !is_child_of_picture && !cx.state {
                let is_before_15_1 = cx.language().next_plugin < (15, 1, 0);
                cx.report(
                    jsx.opening_span(),
                    if is_before_15_1 { PACKAGE_NO_IMG_ELEMENT_BEFORE_15_1 } else { PACKAGE_NO_IMG_ELEMENT },
                );
            }
            return;
        }
        if !is_child_of_picture {
            let report = cx.report(name, NO_IMG_ELEMENT).first_label("Use `<Image />` from `next/image` instead.");
            report.labels_with(|labels| {
                let src = jsx.attrs().iter().find_map(|it| {
                    let literal = get_prop_value(it)?.as_string_literal()?;
                    (get_jsx_attribute_name(it)? == b"src").then_some(literal.span)
                });
                if let Some(src) = src {
                    labels.push(src, "Use a static image import instead.");
                }
            });
        }
    }
}

/// The package's test for `opengraph-image`, `twitter-image` and `icon` files. Only the last of its three alternatives
/// is tied to the end of the path, and only the first to the start of a name. This is what it does on POSIX: on
/// Windows it replaces only the first `\`, and so finds no such file.
fn is_metadata_image<'a>(file: &'a File<'a>) -> bool {
    let path = file.path();
    let cwd = file.modules().map_or(&b""[..], |it| it.cwd());
    // `filename.replace(cwd, "")` removes the first occurrence, wherever it is.
    let relative = match strings::index_of(path, cwd).filter(|_| !cwd.is_empty()) {
        Some(0) => Cow::Borrowed(&path[cwd.len()..]),
        Some(at) => Cow::Owned([&path[..at], &path[at + cwd.len()..]].concat()),
        None => Cow::Borrowed(path),
    };
    let relative = relative.strip_prefix(b"/").unwrap_or(&relative);
    let in_app = relative.strip_prefix(b"src/").unwrap_or(relative).starts_with(b"app/");
    let extension = || {
        let name = &relative[strings::last_index_of(relative, b"icon.")? + 5..];
        (!name.is_empty() && name.iter().all(|it| it.is_ascii_alphanumeric() || *it == b'_')).then_some(())
    };
    in_app
        && (strings::contains(relative, b"/opengraph-image")
            || strings::contains(relative, b"twitter-image")
            || extension().is_some())
}
