use crate::a11y::HTML_TAG;
use crate::jsx::{
    as_jsx_element, can_remove_attribute, get_element_type, has_jsx_prop_ignore_case,
};
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint_oxlint::text::contains_name;

/// The scope prop should be used only on `<th>` elements.
pub struct Scope;

const SCOPE: &Message = &Message::new("", "The `scope` prop can only be used on `<th>` elements");

impl Rule for Scope {
    const META: Meta = Meta::oxlint(Plugin::JsxA11y, "scope", Kind::Problem).fixable(Fixable::Code);
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    no_state!();

    fn new(_: &Options) -> Self {
        Scope
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(jsx_el) = as_jsx_element(e) else {
            return;
        };
        let Some(scope_attribute) = has_jsx_prop_ignore_case(jsx_el, "scope") else {
            return;
        };
        let element_type = get_element_type(cx.file(), jsx_el);
        if *element_type != *b"th" && contains_name(&HTML_TAG, &element_type) {
            cx.report(scope_attribute, SCOPE).fix_where_safe(
                || can_remove_attribute(jsx_el, scope_attribute),
                |fixer| fixer.remove(scope_attribute),
            );
        }
    }
}
