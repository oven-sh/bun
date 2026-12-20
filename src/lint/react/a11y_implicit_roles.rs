//! `util/getImplicitRole` and `util/implicitRoles` of eslint-plugin-jsx-a11y 6.10.2.
//!
//! Where upstream throws a `TypeError` (`<img src />`, `<menu type />`, `<__proto__ />`), the element has no role.

use crate::jsx_ast_utils::{Value, eq_upper_case, get_literal_prop_value, get_prop};
use bun_core::strings;
use bun_lint::prelude::*;

/// `getImplicitRole(type, attributes)`: the role that `element_type` has without a `role` attribute. Some elements
/// only have one with certain attributes. Each is a role of aria-query's `roles`, which upstream asks.
pub(crate) fn get_implicit_role(element_type: &[u8], jsx: Jsx<'_>) -> Option<&'static str> {
    let literal = |name: &str| get_prop(jsx, name, true).map(get_literal_prop_value);
    Some(match element_type {
        b"a" | b"area" | b"link" => get_prop(jsx, "href", true).map(|_| "link")?,
        b"article" => "article",
        b"aside" => "complementary",
        b"body" => "document",
        b"button" => "button",
        b"datalist" | b"select" => "listbox",
        b"details" => "group",
        b"dialog" => "dialog",
        b"form" => "form",
        b"h1" | b"h2" | b"h3" | b"h4" | b"h5" | b"h6" => "heading",
        b"hr" => "separator",
        b"img" => {
            if matches!(literal("alt"), Some(Value::String(alt)) if alt.is_empty()) {
                return None;
            }
            let is_svg = match literal("src") {
                None | Some(Value::Undefined | Value::Null) => false,
                Some(Value::String(src)) => strings::contains(&src, b".svg"),
                Some(Value::Array(items)) => items.iter().any(|it| it.as_str() == Some(b".svg")),
                Some(_) => return None,
            };
            if is_svg {
                return None;
            }
            "img"
        }
        b"input" => match literal("type").as_ref().and_then(Value::as_str) {
            Some(it) if upper_case_is(it, &["BUTTON", "IMAGE", "RESET", "SUBMIT"]) => "button",
            Some(it) if upper_case_is(it, &["CHECKBOX"]) => "checkbox",
            Some(it) if upper_case_is(it, &["RADIO"]) => "radio",
            Some(it) if upper_case_is(it, &["RANGE"]) => "slider",
            _ => "textbox",
        },
        b"li" => "listitem",
        b"menu" => match literal("type")?.as_str() {
            Some(it) if upper_case_is(it, &["TOOLBAR"]) => "toolbar",
            _ => return None,
        },
        b"menuitem" => match literal("type")?.as_str() {
            Some(it) if upper_case_is(it, &["COMMAND"]) => "menuitem",
            Some(it) if upper_case_is(it, &["CHECKBOX"]) => "menuitemcheckbox",
            Some(it) if upper_case_is(it, &["RADIO"]) => "menuitemradio",
            _ => return None,
        },
        b"meter" | b"progress" => "progressbar",
        b"nav" => "navigation",
        b"ol" | b"ul" => "list",
        b"option" => "option",
        b"output" => "status",
        b"section" => "region",
        b"tbody" | b"tfoot" | b"thead" => "rowgroup",
        b"textarea" => "textbox",
        _ => return None,
    })
}

/// `names.includes(value.toUpperCase())`, for names in capitals.
fn upper_case_is(value: &[u8], names: &[&str]) -> bool {
    names.iter().any(|it| eq_upper_case(value, it.as_bytes()))
}
