use bun_core::strings;
use crate::a11y_get_element_type::get_element_type;
use crate::aria_query_roles::{is_dom_element, role};
use crate::jsx::{as_jsx_element, get_string_literal_prop_value, has_jsx_prop_ignore_case};
use crate::jsx_ast_utils::{Value, get_literal_prop_value, get_prop, prop_name};
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Enforces that elements with ARIA roles must have all required attributes for that role.
pub struct RoleHasRequiredAriaProps;

const ROLE_HAS_REQUIRED_ARIA_PROPS: &Message = &Message::new("", "`{{role}}` role is missing required aria props {{props}}.");
const PACKAGE_ROLE_HAS_REQUIRED_ARIA_PROPS: &Message = &Message::new(
    "",
    "Elements with the ARIA role \"{{role}}\" must have the following attributes defined: {{props}}",
);

fn required_aria_props(role: &[u8]) -> &'static [&'static str] {
    match role {
        b"checkbox" | b"menuitemcheckbox" | b"menuitemradio" | b"radio" | b"switch" => &["aria-checked"],
        b"combobox" => &["aria-controls", "aria-expanded"],
        b"heading" => &["aria-level"],
        b"meter" | b"slider" => &["aria-valuenow"],
        b"option" => &["aria-selected"],
        b"scrollbar" => &["aria-controls", "aria-valuenow"],
        _ => &[],
    }
}

impl Rule for RoleHasRequiredAriaProps {
    const META: Meta = Meta::plugin(Plugin::JsxA11y, "role-has-required-aria-props", Kind::Problem)
        .oxlint_without_eslint()
        .package_declares(Kind::None);
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    no_state!();

    fn new(_: &Options) -> Self {
        RoleHasRequiredAriaProps
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(jsx_el) = as_jsx_element(e) else {
            return;
        };
        if cx.language().follows_package() {
            for attr in jsx_el.attrs() {
                if prop_name(attr).eq_ignore_ascii_case(b"role") {
                    check_role(jsx_el, attr, cx);
                }
            }
            return;
        }
        let Some(attr) = has_jsx_prop_ignore_case(jsx_el, "role") else {
            return;
        };
        for role in get_string_literal_prop_value(attr).into_iter().flat_map(strings::split_unicode_whitespace) {
            let mut formatted_missing = Vec::new();
            for prop in required_aria_props(role).iter().filter(|prop| has_jsx_prop_ignore_case(jsx_el, prop).is_none()) {
                let separator = if formatted_missing.is_empty() { "`" } else { ", `" };
                formatted_missing.extend_from_slice(separator.as_bytes());
                formatted_missing.extend_from_slice(prop.as_bytes());
                formatted_missing.push(b'`');
            }
            if !formatted_missing.is_empty() {
                cx.report(attr, ROLE_HAS_REQUIRED_ARIA_PROPS).data("role", role).data("props", formatted_missing);
            }
        }
    }
}

/// The package's listener for an attribute named `role`, in any case.
fn check_role<'a>(jsx: Jsx<'a>, attr: Prop<'a>, cx: &Cx<'a, RoleHasRequiredAriaProps>) {
    let element_type = get_element_type(cx.file(), jsx);
    if !is_dom_element(&element_type) {
        return;
    }
    let value = get_literal_prop_value(attr);
    if value.is_nullish() {
        return;
    }
    let value = value.to_js_string();
    let value = text::to_lower_case(&value);
    let roles = || strings::split(&value, b" ").filter_map(role);
    if roles().all(|it| it.required_props().is_empty()) || is_semantic_role_element(&element_type, jsx) {
        return;
    }
    for role in roles() {
        let required = role.required_props();
        if !required.iter().all(|it| get_prop(jsx, it, true).is_some()) {
            cx.report(attr, PACKAGE_ROLE_HAS_REQUIRED_ARIA_PROPS)
                .data("role", role.name())
                .data("props", required.join(","));
        }
    }
}

/// `isSemanticRoleElement`: true if the element with these attributes is one of `elementAXObjects` of axobject-query
/// 4.1.0 and the value of its first `role` is a role of one of that element's AX objects (`AXObjectRoles`).
fn is_semantic_role_element(element_type: &[u8], jsx: Jsx<'_>) -> bool {
    let Some(Value::String(role)) = get_prop(jsx, "role", true).map(get_literal_prop_value) else {
        return false;
    };
    let has = |name: &str, value: Option<&str>| {
        jsx.attrs().iter().any(|it| {
            prop_name(it) == name.as_bytes()
                && value.is_none_or(|value| get_literal_prop_value(it).as_str() == Some(value.as_bytes()))
        })
    };
    match (element_type, &*role) {
        (b"article", b"article")
        | (b"button", b"button")
        | (b"datalist", b"listbox")
        | (b"dialog", b"dialog")
        | (b"dir", b"directory")
        | (b"figure", b"figure")
        | (b"form", b"form")
        | (b"h1" | b"h2" | b"h3" | b"h4" | b"h5" | b"h6", b"heading")
        | (b"img", b"img")
        | (b"input" | b"textarea", b"textbox")
        | (b"li", b"listitem")
        | (b"main", b"main")
        | (b"marquee", b"marquee")
        | (b"menu", b"menu")
        | (b"menuitem", b"menuitem")
        | (b"nav", b"navigation")
        | (b"ol" | b"ul", b"list")
        | (b"option", b"option")
        | (b"progress", b"progressbar")
        | (b"select", b"combobox" | b"listbox")
        | (b"table", b"table")
        | (b"td", b"cell" | b"gridcell")
        | (b"th", b"columnheader")
        | (b"tr", b"row") => true,
        (b"a", b"link") => has("href", None),
        (b"input", b"checkbox" | b"switch") => has("type", Some("checkbox")),
        (b"input", b"radio") => has("type", Some("radio")),
        (b"input", b"searchbox") => has("type", Some("search")),
        (b"input", b"slider") => has("type", Some("range")),
        (b"input", b"spinbutton") => has("type", Some("number")),
        (b"th", b"rowheader") => has("scope", Some("row")),
        _ => false,
    }
}
