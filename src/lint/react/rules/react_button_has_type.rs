use crate::jsx::{Child, children, get_jsx_attribute_name, get_string_literal_prop_value, has_jsx_prop_ignore_case};
use crate::react::{is_create_element_call, is_jsx};
use crate::util_ast::name_of_key;
use crate::util_is_create_element::is_create_element;
use crate::util_pragma::get_from_context;
use bun_core::lexer_tables::is_in_object_prototype;
use bun_core::strings;
use bun_lint::language::Parser;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint_oxlint::ast_util::static_name;
use smallvec::{SmallVec, smallvec};
use std::borrow::Cow;
use std::cmp::Reverse;

/// Disallow usage of `button` elements without an explicit `type` attribute.
pub struct ButtonHasType {
    button: bool,
    submit: bool,
    reset: bool,
}

pub struct State<'a> {
    /// Unused for oxlint, which has no pragma setting.
    pragma: &'a [u8],
    /// The reports for an ESLint config, emitted in `finish`.
    found: Vec<Found<'a>>,
}

struct Found<'a> {
    /// The element or call whose listener reports it.
    node: Span,
    at: Span,
    message: &'static Message,
    value: Option<Cow<'a, [u8]>>,
}

const MISSING_TYPE: &Message = &Message::new("missingType", "Missing an explicit type attribute for button");
const COMPLEX_TYPE: &Message = &Message::new(
    "complexType",
    "The button type attribute must be specified by a static string or a trivial ternary expression",
);
const INVALID_VALUE: &Message =
    &Message::new("invalidValue", "\"{{value}}\" is an invalid value for button type attribute");
const FORBIDDEN_VALUE: &Message =
    &Message::new("forbiddenValue", "\"{{value}}\" is an invalid value for button type attribute");
const MISSING_TYPE_PROP: &Message = &Message::new("", "`button` elements must have an explicit `type` attribute.");
const INVALID_TYPE_PROP: &Message = &Message::new("", "`button` elements must have a valid `type` attribute.");

impl Rule for ButtonHasType {
    const META: Meta = Meta::plugin(Plugin::React, "button-has-type", Kind::None);
    const ON: On = On::new().exprs(&[ExprTag::Jsx, ExprTag::Call]).finish();
    type State<'a> = State<'a>;

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        ButtonHasType {
            button: options.bool_or("button", true),
            submit: options.bool_or("submit", true),
            reset: options.bool_or("reset", true),
        }
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        let mut on = On::new().exprs(&[ExprTag::Jsx]);
        if file.mentions("createElement") {
            on = on.calls_named(&["createElement"]);
        }
        // oxlint never has two reports at the same location, so it doesn't need the sort in `finish`.
        if !file.language().is_oxlint() {
            on = on.finish();
        }
        on
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<State<'a>> {
        let is_oxlint = file.language().is_oxlint();
        // oxlint only checks files that can contain JSX.
        if !file.mentions("button") || (is_oxlint && !is_jsx(file)) {
            return None;
        }
        let needs_pragma = !is_oxlint && file.mentions("createElement");
        Some(State { pragma: if needs_pragma { get_from_context(file) } else { &b""[..] }, found: Vec::new() })
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        match e.tag() {
            ExprTag::Jsx => self.jsx(e, cx),
            ExprTag::Call => self.call(e, cx),
            _ => {}
        }
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        let mut found = std::mem::take(&mut cx.state.found);
        // A node's listener runs before the listeners of the nodes inside it.
        utils::sort::sort_by_key(&mut found, |it| (it.node.start, Reverse(it.node.end)));
        for Found { at, message, value, .. } in found {
            match value {
                Some(value) => drop(cx.report(at, message).data("value", value)),
                None => drop(cx.report(at, message)),
            }
        }
    }
}

impl ButtonHasType {
    fn jsx<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Jsx(jsx) = e.kind() else {
            return;
        };
        let Some(identifier) = jsx.tag().filter(|it| it.is_ident("button")) else {
            return;
        };
        let tool = cx.language().tool();
        // oxlint doesn't look into `{...{ type: .. }}`.
        let Some(type_prop) =
            (if tool == Tool::Oxlint { has_jsx_prop_ignore_case(jsx, "type") } else { get_prop(jsx) })
        else {
            report_missing(e, identifier.span(), cx);
            return;
        };
        let literal = match type_prop.value() {
            // `<button type />`
            None => Some(Cow::Borrowed(&b"true"[..])),
            Some(value) if value.jsx_container_span().is_some() => None,
            // oxlint keeps `&amp;` as written, and only accepts a string.
            Some(_) if tool == Tool::Oxlint => {
                Some(Cow::Borrowed(get_string_literal_prop_value(type_prop).unwrap_or_default()))
            }
            Some(value) => get_literal_prop_value(value, type_prop.is_jsx_attribute()),
        };
        match (literal, type_prop.value()) {
            (Some(literal), _) => {
                if let Some(found) = self.check_value(e, literal, tool) {
                    self.report(found, type_prop, cx);
                }
            }
            (None, Some(expression)) => self.check_expression(e, type_prop, expression, cx),
            (None, None) => {}
        }
    }

    fn call<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(call) = e.as_call() else {
            return;
        };
        let tool = cx.language().tool();
        // oxlint's AST has a node for parentheses.
        let is_plain = |it: &Expr<'a>| tool == Tool::Eslint || !it.is_parenthesized();
        let arguments = call.args();
        if !arguments.first().filter(is_plain).and_then(Expr::as_string).is_some_and(|it| it.is("button")) {
            return;
        }
        // oxlint accepts any `createElement` except `document.createElement`.
        let is_creation = match tool {
            Tool::Oxlint => is_create_element_call(call),
            Tool::Eslint => is_create_element(e, cx.state.pragma),
        };
        if !is_creation {
            return;
        }
        let Some((object, ExprKind::Object(properties))) = arguments.get(1).filter(is_plain).map(|it| (it, it.kind()))
        else {
            report_missing(e, e.span(), cx);
            return;
        };
        // oxlint also accepts `"type"`, but not `[type]`.
        let is_type = |key: Key<'a>| match tool {
            Tool::Oxlint => static_name(key).is_some_and(|name| name.is("type")),
            Tool::Eslint => name_of_key(key).is_some_and(|name| name == b"type"),
        };
        let Some(type_prop) = properties.iter().find(|it| it.key().is_some_and(is_type)) else {
            report_missing(e, object.span(), cx);
            return;
        };
        if let Some(expression) = type_prop.value() {
            self.check_expression(e, type_prop, expression, cx);
        }
    }

    fn allowed_types_message(&self) -> &'static str {
        match (self.button, self.submit, self.reset) {
            (true, true, true) => "`button`, `submit`, or `reset`",
            (true, true, false) => "`button` or `submit`",
            (true, false, true) => "`button` or `reset`",
            (false, true, true) => "`submit` or `reset`",
            (true, false, false) => "`button`",
            (false, true, false) => "`submit`",
            (false, false, true) => "`reset`",
            (false, false, false) => "",
        }
    }

    /// `type_prop`: the attribute or the property.
    fn report<'a>(&self, found: Found<'a>, type_prop: Prop<'a>, cx: &mut Cx<'a, Self>) {
        // oxlint has a single message for every kind of bad value, and reports `type_prop`.
        if cx.language().is_oxlint() {
            cx.report(type_prop, INVALID_TYPE_PROP).data("allowed_types", self.allowed_types_message());
        } else {
            cx.state.found.push(found);
        }
    }

    /// upstream's `checkExpression`: checks a value, or the branches of `a ? b : c`.
    fn check_expression<'a>(
        &self,
        node: Expr<'a>,
        type_prop: Prop<'a>,
        expression: Expr<'a>,
        cx: &mut Cx<'a, Self>,
    ) {
        let tool = cx.language().tool();
        let mut pending: SmallVec<[Expr<'a>; 4]> = smallvec![expression];
        while let Some(expression) = pending.pop() {
            let value = match expression.kind() {
                ExprKind::Cond { yes, no, .. } => {
                    pending.extend([no, yes]);
                    continue;
                }
                // oxlint uses the cooked value, upstream the raw text.
                ExprKind::Template(template) if tool == Tool::Oxlint => {
                    template.as_static().map(|it| Cow::Borrowed(it.bytes()))
                }
                ExprKind::Template(template) if !template.exprs().is_empty() => None,
                // In espree's `raw` every line break is a line feed.
                ExprKind::Template(template) if cx.is_javascript() && cx.language().parser != Parser::TypeScript => {
                    Some(strings::crlf_as_lf(template.raw(0)))
                }
                ExprKind::Template(template) => Some(Cow::Borrowed(template.raw(0))),
                _ => ast_utils::get_static_string_value(expression),
            };
            let found = match value {
                Some(value) => self.check_value(node, value, tool),
                None => {
                    // A `JSXEmptyExpression` spans everything between the braces.
                    let braces = expression.jsx_container_span().filter(|_| expression.is_missing());
                    let at = braces.map_or_else(|| expression.span(), |it| it.shrink(1, 1));
                    Some(Found { node: node.span(), at, message: COMPLEX_TYPE, value: None })
                }
            };
            if let Some(found) = found {
                self.report(found, type_prop, cx);
                // oxlint reports it once.
                if tool == Tool::Oxlint {
                    return;
                }
            }
        }
    }

    /// upstream's `checkValue`. Returns what it reports.
    fn check_value<'a>(&self, node: Expr<'a>, value: Cow<'a, [u8]>, tool: Tool) -> Option<Found<'a>> {
        let configured = match &*value {
            b"button" => Some(self.button),
            b"submit" => Some(self.submit),
            b"reset" => Some(self.reset),
            // `value in configuration` is also true for `Object.prototype`'s properties. oxlint compares names.
            name => (tool == Tool::Eslint && is_in_object_prototype(name)).then_some(true),
        };
        let message = match configured {
            Some(true) => return None,
            Some(false) => FORBIDDEN_VALUE,
            None => INVALID_VALUE,
        };
        Some(Found { node: node.span(), at: node.span(), message, value: Some(value) })
    }
}

/// upstream's `reportMissing`. `oxlint_at`: the span oxlint reports.
fn report_missing<'a>(node: Expr<'a>, oxlint_at: Span, cx: &mut Cx<'a, ButtonHasType>) {
    if cx.language().is_oxlint() {
        cx.report(oxlint_at, MISSING_TYPE_PROP);
    } else {
        cx.state.found.push(Found { node: node.span(), at: node.span(), message: MISSING_TYPE, value: None });
    }
}

/// jsx-ast-utils' `getProp(attributes, "type")`: returns the attribute, or the property of a spread object literal.
fn get_prop(jsx: Jsx<'_>) -> Option<Prop<'_>> {
    let is_prop_to_find = |name: Option<&[u8]>| name.is_some_and(|it| it.eq_ignore_ascii_case(b"type"));
    jsx.attrs().iter().find_map(|attribute| match attribute.kind() {
        PropKind::Spread => match attribute.value()?.kind() {
            ExprKind::Object(properties) => {
                properties.iter().find(|it| is_prop_to_find(it.key().and_then(name_of_key)))
            }
            _ => None,
        },
        _ => is_prop_to_find(get_jsx_attribute_name(attribute)).then_some(attribute),
    })
}

/// jsx-ast-utils' `String(getLiteralPropValue(prop))`, for a `value` that isn't in braces. Returns `None` for a
/// property value that isn't a `Literal`, which `getProp` wraps in braces.
fn get_literal_prop_value(value: Expr<'_>, is_attribute: bool) -> Option<Cow<'_, [u8]>> {
    match value.kind() {
        ExprKind::Jsx(jsx) if is_attribute && jsx.is_fragment() => {
            let mut extracted = Vec::new();
            extract_value_from_jsx(jsx, value.file(), &mut extracted);
            Some(Cow::Owned(extracted))
        }
        ExprKind::Jsx(_) if is_attribute => Some(Cow::Borrowed(&b"null"[..])),
        _ if ast_utils::is_literal(value) => {
            let value = ast_utils::get_static_string_value(value)?;
            // `"TRUE"` becomes `true`.
            let boolean = [&b"true"[..], b"false"].into_iter().find(|it| value.eq_ignore_ascii_case(it));
            Some(boolean.map_or(value, Cow::Borrowed))
        }
        _ => None,
    }
}

/// jsx-ast-utils' `extractValueFromJSXFragment` and `extractValueFromJSXElement`. Expressions in braces aren't
/// evaluated.
fn extract_value_from_jsx<'a>(jsx: Jsx<'a>, file: &'a File<'a>, extracted: &mut Vec<u8>) {
    // `openingElement.name.name`
    let tag: &[u8] = match jsx.tag().map(Expr::kind) {
        None => b"",
        Some(ExprKind::Ident(name)) => name.bytes(),
        Some(ExprKind::String(name)) if strings::contains_char(name.bytes(), b':') => b"[object Object]",
        Some(ExprKind::String(name)) => name.bytes(),
        Some(ExprKind::Dot { .. }) => b"undefined",
        Some(_) => b"this",
    };
    extracted.push(b'<');
    extracted.extend_from_slice(tag);
    if jsx.is_self_closing() {
        extracted.extend_from_slice(b" />");
        return;
    }
    extracted.push(b'>');
    for child in children(file, jsx) {
        match child {
            Child::Text(raw) => extracted.extend_from_slice(raw),
            Child::Element(jsx) | Child::Fragment(jsx) => extract_value_from_jsx(jsx, file, extracted),
            Child::ExpressionContainer(e) => {
                let value = ast_utils::get_static_string_value(e);
                extracted.extend_from_slice(&value.unwrap_or_else(|| Cow::Borrowed(e.text())));
            }
            Child::Spread => {}
        }
    }
    extracted.extend_from_slice(b"</");
    extracted.extend_from_slice(tag);
    extracted.push(b'>');
}
