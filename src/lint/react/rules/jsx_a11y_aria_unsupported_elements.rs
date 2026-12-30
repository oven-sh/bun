use crate::a11y::{RESERVED_HTML_TAG, cow_to_ascii_lowercase, is_valid_aria_property};
use crate::a11y_get_element_type as package;
use crate::aria_query_props;
use crate::aria_query_roles::is_reserved_dom_element;
use crate::jsx::{as_jsx_element, get_element_type, get_jsx_attribute_name};
use crate::jsx_ast_utils::prop_name;
use bun_lint_oxlint::text::contains_name;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Enforces that reserved DOM elements do not contain ARIA roles, states, or properties.
pub struct AriaUnsupportedElements;

const ARIA_UNSUPPORTED_ELEMENTS: &Message = &Message::new("", "This element does not support ARIA roles, states, or properties.");
const PACKAGE_ARIA_UNSUPPORTED_ELEMENTS: &Message = &Message::new(
    "",
    "This element does not support ARIA roles, states and properties. Try removing the prop '{{prop}}'.",
);

impl Rule for AriaUnsupportedElements {
    const META: Meta = Meta::plugin(Plugin::JsxA11y, "aria-unsupported-elements", Kind::Problem)
        .fixable(Fixable::Code)
        .oxlint_without_eslint()
        .package_declares(Kind::None);
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    no_state!();

    fn new(_: &Options) -> Self {
        AriaUnsupportedElements
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(jsx_el) = as_jsx_element(e) else {
            return;
        };
        if cx.language().follows_package() {
            if jsx_el.attrs().is_empty() || !is_reserved_dom_element(&package::get_element_type(cx.file(), jsx_el)) {
                return;
            }
            for attr in jsx_el.attrs() {
                let name = text::to_lower_case(prop_name(attr));
                if *name == *b"role" || aria_query_props::get(&name).is_some() {
                    cx.report(jsx_el.opening_span(), PACKAGE_ARIA_UNSUPPORTED_ELEMENTS).data("prop", name.into_owned());
                }
            }
            return;
        }
        if !contains_name(&RESERVED_HTML_TAG, &get_element_type(cx.file(), jsx_el)) {
            return;
        }
        for attr in jsx_el.attrs() {
            let Some(attr_name) = get_jsx_attribute_name(attr).map(cow_to_ascii_lowercase) else {
                continue;
            };
            if *attr_name == *b"role" || is_valid_aria_property(&attr_name) {
                cx.report(attr, ARIA_UNSUPPORTED_ELEMENTS).data("attr_name", attr_name).fix(|fixer| fixer.remove(attr));
            }
        }
    }
}
