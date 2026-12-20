use crate::a11y::{is_null_literal, object_has_accessible_child};
use crate::a11y_get_element_type;
use crate::jsx::{
    AttributeValue, Child, as_jsx_element, children, get_element_type, get_prop_value, get_string_literal_prop_value,
    has_jsx_prop_ignore_case, is_undefined,
};
use crate::jsx_ast_utils::{self, Value};
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;

/// Enforce that all elements that require alternative text have meaningful information to relay back to the end user.
pub struct AltText {
    /// For each kind of element, the components that are checked like it. `None` means that kind isn't checked.
    img: Option<Vec<String>>,
    object: Option<Vec<String>>,
    area: Option<Vec<String>>,
    input_type_image: Option<Vec<String>>,
    /// The package's `options.elements`, each with its `options[element]`.
    elements: Vec<(String, Vec<String>)>,
}

const MISSING_ALT_PROP: &Message = &Message::new("", "Missing `alt` attribute.");
const MISSING_ALT_VALUE: &Message = &Message::new("", "Invalid `alt` value.");
const ARIA_LABEL_VALUE: &Message = &Message::new("", "Missing value for `aria-label` attribute.");
const ARIA_LABELLED_BY_VALUE: &Message = &Message::new("", "Missing value for `aria-labelledby` attribute.");
const PREFER_ALT: &Message = &Message::new("", "ARIA used where native HTML could suffice.");
/// For `object`, `area` and `input[type="image"]`.
const MISSING_ALTERNATIVE_TEXT: &Message = &Message::new("", "Missing alternative text.");
const OBJECT_HELP: &str =
    "Embedded <object> elements must have a text alternative through the `alt`, `aria-label`, or `aria-labelledby` prop.";
const AREA_HELP: &str =
    "Each area of an image map must have a text alternative through the `alt`, `aria-label`, or `aria-labelledby` prop.";
const INPUT_TYPE_IMAGE_HELP: &str = "<input> elements with type=\"image\" must have a text alternative through the `alt`, `aria-label`, or `aria-labelledby` prop.";

const PACKAGE_PREFER_ALT: &Message = &Message::new(
    "",
    "Prefer alt=\"\" over a presentational role. First rule of aria is to not use aria if it can be achieved via native HTML.",
);
const PACKAGE_ARIA_LABEL_VALUE: &Message = &Message::new(
    "",
    "The aria-label attribute must have a value. The alt attribute is preferred over aria-label for images.",
);
const PACKAGE_ARIA_LABELLED_BY_VALUE: &Message = &Message::new(
    "",
    "The aria-labelledby attribute must have a value. The alt attribute is preferred over aria-labelledby for images.",
);
const PACKAGE_MISSING_ALT_PROP: &Message = &Message::new(
    "",
    "{{nodeType}} elements must have an alt prop, either with meaningful text, or an empty string for decorative images.",
);
const PACKAGE_MISSING_ALT_VALUE: &Message =
    &Message::new("", "Invalid alt value for {{nodeType}}. Use alt=\"\" for presentational images.");
const PACKAGE_OBJECT: &Message = &Message::new(
    "",
    "Embedded <object> elements must have alternative text by providing inner text, aria-label or aria-labelledby props.",
);
const PACKAGE_AREA: &Message = &Message::new(
    "",
    "Each area of an image map must have a text alternative through the `alt`, `aria-label`, or `aria-labelledby` prop.",
);
const PACKAGE_INPUT_TYPE_IMAGE: &Message = &Message::new(
    "",
    "<input> elements with type=\"image\" must have a text alternative through the `alt`, `aria-label`, or `aria-labelledby` prop.",
);
const INPUT_TYPE_IMAGE: &str = "input[type=\"image\"]";

impl Rule for AltText {
    const META: Meta = Meta::plugin(Plugin::JsxA11y, "alt-text", Kind::Problem)
        .oxlint_without_eslint()
        .package_declares(Kind::None);
    const ON: On = On::new().exprs(&[ExprTag::Jsx]);
    no_state!();

    fn new(options: &Options) -> Self {
        let config = options.object(0);
        let elements = config.get("elements").and_then(Json::as_array);
        let tags = |field: &str| -> Option<Vec<String>> {
            elements
                .is_none_or(|all| all.iter().any(|it| it.as_str() == Some(field.as_bytes())))
                .then(|| config.strings(field).into_iter().map(String::from).collect())
        };
        let package_elements = match config.has("elements") {
            true => config.strings("elements"),
            false => vec!["img", "object", "area", INPUT_TYPE_IMAGE],
        };
        let with_components =
            |element: &str| (element.to_owned(), config.strings(element).into_iter().map(String::from).collect());
        AltText {
            img: tags("img"),
            object: tags("object"),
            area: tags("area"),
            input_type_image: tags("input[type=\"image\"]"),
            elements: package_elements.into_iter().map(with_components).collect(),
        }
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(jsx_el) = as_jsx_element(e) else {
            return;
        };
        if cx.language().follows_package() {
            self.package(jsx_el, cx);
            return;
        }
        let name = get_element_type(cx.file(), jsx_el);
        let is_custom = |custom_tags: &[String]| custom_tags.iter().any(|it| *it.as_bytes() == *name);
        let is = |tag: &[u8], custom_tags: &Option<Vec<String>>| {
            custom_tags.as_ref().is_some_and(|custom_tags| *name == *tag || is_custom(custom_tags))
        };
        let is_input = |custom_tags: &Vec<String>| is_input_with_type_image(&name, jsx_el) || is_custom(custom_tags);
        // The three kinds that share a message differ only in the help text.
        let (message, help) = if is(b"img", &self.img) {
            (img_rule(jsx_el), "")
        } else if is(b"object", &self.object) {
            (object_rule(cx.file(), jsx_el), OBJECT_HELP)
        } else if is(b"area", &self.area) {
            (area_rule(jsx_el), AREA_HELP)
        } else if self.input_type_image.as_ref().is_some_and(is_input) {
            (area_rule(jsx_el), INPUT_TYPE_IMAGE_HELP)
        } else {
            (None, "")
        };
        if let Some(message) = message {
            let report = cx.report(jsx_el.opening_span(), message);
            if !help.is_empty() {
                report.help(help);
            }
        }
    }
}

impl AltText {
    fn package<'a>(&self, node: Jsx<'a>, cx: &mut Cx<'a, Self>) {
        let node_type = a11y_get_element_type::get_element_type(cx.file(), node);
        // The package validates `input` where the options say `input[type="image"]`.
        let is_node_type = |ty: &String| match ty.as_str() {
            INPUT_TYPE_IMAGE => *node_type == *b"input",
            ty => *ty.as_bytes() == *node_type,
        };
        if !self.elements.iter().any(|(element, components)| is_node_type(element) || components.iter().any(is_node_type)) {
            return;
        }
        let dom_element = match &*node_type {
            b"input" => INPUT_TYPE_IMAGE.as_bytes(),
            node_type => node_type,
        };
        let is_component = |components: &[String]| components.iter().any(|it| *it.as_bytes() == *node_type);
        let element = (self.elements.iter())
            .find(|it| it.0.as_bytes() == dom_element)
            .or_else(|| self.elements.iter().find(|it| is_component(&it.1)));
        let message = match element.map(|it| it.0.as_str()) {
            Some("img") => package_img(node),
            Some("object") => (!package_object(cx.file(), node)).then_some(PACKAGE_OBJECT),
            Some("area") => package_area(node, PACKAGE_AREA),
            Some(INPUT_TYPE_IMAGE) => {
                let type_prop = jsx_ast_utils::get_prop(node, "type", true).map(jsx_ast_utils::get_prop_value);
                let is_other_input = *node_type == *b"input" && type_prop.as_ref().and_then(Value::as_str) != Some(b"image");
                if is_other_input { None } else { package_area(node, PACKAGE_INPUT_TYPE_IMAGE) }
            }
            // Upstream throws for an element of the options that it has no check for.
            _ => None,
        };
        if let Some(message) = message {
            cx.report(node.opening_span(), message).data("nodeType", node_type);
        }
    }
}

/// The package's `ariaLabelHasValue`.
fn package_has_value(prop: Option<Prop>) -> bool {
    match prop.map(jsx_ast_utils::get_prop_value) {
        None | Some(Value::Undefined) => false,
        Some(Value::String(text)) => !text.is_empty(),
        Some(_) => true,
    }
}

/// True if the package takes the value of `alt` for a text: anything truthy and `""`, but not `alt` alone.
fn package_has_alt_value(alt_prop: Prop) -> bool {
    let is_null_valued = alt_prop.value().is_none();
    match jsx_ast_utils::get_prop_value(alt_prop) {
        Value::String(text) if text.is_empty() => true,
        alt_value => alt_value.is_truthy() && !is_null_valued,
    }
}

fn package_has_label(node: Jsx) -> bool {
    let has_value = |name: &str| package_has_value(jsx_ast_utils::get_prop(node, name, true));
    has_value("aria-label") || has_value("aria-labelledby")
}

fn package_img(node: Jsx) -> Option<&'static Message> {
    let prop = |name: &str| jsx_ast_utils::get_prop(node, name, true);
    let Some(alt_prop) = prop("alt") else {
        // `isPresentationRole`
        let role = prop("role").map(jsx_ast_utils::get_literal_prop_value);
        if matches!(role.as_ref().and_then(Value::as_str), Some(b"presentation" | b"none")) {
            return Some(PACKAGE_PREFER_ALT);
        }
        if let Some(aria_label_prop) = prop("aria-label") {
            return (!package_has_value(Some(aria_label_prop))).then_some(PACKAGE_ARIA_LABEL_VALUE);
        }
        if let Some(aria_labelledby_prop) = prop("aria-labelledby") {
            return (!package_has_value(Some(aria_labelledby_prop))).then_some(PACKAGE_ARIA_LABELLED_BY_VALUE);
        }
        return Some(PACKAGE_MISSING_ALT_PROP);
    };
    (!package_has_alt_value(alt_prop)).then_some(PACKAGE_MISSING_ALT_VALUE)
}

/// True if the `object` has a text alternative.
fn package_object<'a>(file: &'a File<'a>, node: Jsx<'a>) -> bool {
    let title_prop = jsx_ast_utils::get_prop(node, "title", true).map(jsx_ast_utils::get_literal_prop_value);
    package_has_label(node) || title_prop.is_some_and(|it| it.is_truthy()) || has_accessible_child(file, node)
}

/// Also for `input[type="image"]`.
fn package_area(node: Jsx, message: &'static Message) -> Option<&'static Message> {
    let has_alt = || jsx_ast_utils::get_prop(node, "alt", true).is_some_and(package_has_alt_value);
    (!package_has_label(node) && !has_alt()).then_some(message)
}

/// The package's `hasAccessibleChild`
fn has_accessible_child<'a>(file: &'a File<'a>, node: Jsx<'a>) -> bool {
    let is_accessible = |child| match child {
        Child::Text(_) => true,
        Child::Element(element) => !is_hidden_from_screen_reader(file, element),
        Child::ExpressionContainer(e) => !e.is_ident("undefined"),
        Child::Fragment(_) | Child::Spread => false,
    };
    children(file, node).any(is_accessible)
        || jsx_ast_utils::has_prop(node, "dangerouslySetInnerHTML")
        || jsx_ast_utils::has_prop(node, "children")
}

/// The package's `isHiddenFromScreenReader`
fn is_hidden_from_screen_reader<'a>(file: &'a File<'a>, node: Jsx<'a>) -> bool {
    if jsx_ast_utils::eq_upper_case(&a11y_get_element_type::get_element_type(file, node), b"INPUT") {
        let type_prop = jsx_ast_utils::get_prop(node, "type", true);
        let hidden = type_prop.map_or(Value::Undefined, jsx_ast_utils::get_literal_prop_value);
        match hidden.as_str() {
            Some(hidden) if jsx_ast_utils::eq_upper_case(hidden, b"HIDDEN") => return true,
            // Upstream throws for a `type` that is truthy and no string. Then nothing is reported for the `object`.
            None if hidden.is_truthy() => return false,
            _ => {}
        }
    }
    let aria_hidden = jsx_ast_utils::get_prop(node, "aria-hidden", true).map(jsx_ast_utils::get_prop_value);
    matches!(aria_hidden, Some(Value::Bool(true)))
}

fn is_input_with_type_image(name: &[u8], jsx_el: Jsx) -> bool {
    name.eq_ignore_ascii_case(b"input")
        && has_jsx_prop_ignore_case(jsx_el, "type").and_then(get_string_literal_prop_value).is_some_and(|it| it == b"image")
}

fn is_valid_alt_prop(item: Prop) -> bool {
    match get_prop_value(item) {
        None => false,
        Some(AttributeValue::ExpressionContainer(e)) => {
            !is_null_literal(e) && !is_undefined(e) && (e.unary_op() != Some(UnOp::Void) || e.is_parenthesized())
        }
        _ => true,
    }
}

fn is_presentation_role(item: Prop) -> bool {
    matches!(get_string_literal_prop_value(item), Some(b"presentation" | b"none"))
}

fn aria_label_has_value(item: Prop) -> bool {
    match get_prop_value(item) {
        None => false,
        Some(AttributeValue::StringLiteral(literal)) => !literal.value.is_empty(),
        Some(AttributeValue::ExpressionContainer(e)) => !is_undefined(e),
        _ => true,
    }
}

fn has_label(node: Jsx) -> bool {
    has_jsx_prop_ignore_case(node, "aria-label").is_some_and(aria_label_has_value)
        || has_jsx_prop_ignore_case(node, "aria-labelledby").is_some_and(aria_label_has_value)
}

fn img_rule(node: Jsx) -> Option<&'static Message> {
    if let Some(alt_prop) = has_jsx_prop_ignore_case(node, "alt") {
        return (!is_valid_alt_prop(alt_prop)).then_some(MISSING_ALT_VALUE);
    }
    if has_jsx_prop_ignore_case(node, "role").is_some_and(is_presentation_role) {
        return Some(PREFER_ALT);
    }
    if let Some(aria_label_prop) = has_jsx_prop_ignore_case(node, "aria-label") {
        return (!aria_label_has_value(aria_label_prop)).then_some(ARIA_LABEL_VALUE);
    }
    if let Some(aria_labelledby_prop) = has_jsx_prop_ignore_case(node, "aria-labelledby") {
        return (!aria_label_has_value(aria_labelledby_prop)).then_some(ARIA_LABELLED_BY_VALUE);
    }
    Some(MISSING_ALT_PROP)
}

fn object_rule<'a>(file: &'a File<'a>, node: Jsx<'a>) -> Option<&'static Message> {
    let title = has_jsx_prop_ignore_case(node, "title").and_then(get_string_literal_prop_value);
    let has_text_alternative = has_label(node) || title.is_some_and(|it| !it.is_empty()) || object_has_accessible_child(file, node);
    (!has_text_alternative).then_some(MISSING_ALTERNATIVE_TEXT)
}

/// Also for `input[type="image"]`.
fn area_rule(node: Jsx) -> Option<&'static Message> {
    let has_text_alternative = has_label(node) || has_jsx_prop_ignore_case(node, "alt").is_some_and(is_valid_alt_prop);
    (!has_text_alternative).then_some(MISSING_ALTERNATIVE_TEXT)
}
