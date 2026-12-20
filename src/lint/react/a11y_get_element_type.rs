//! `util/getElementType` of eslint-plugin-jsx-a11y 6.10.2.

use crate::jsx_ast_utils::{Value, element_type, get_literal_prop_value, get_prop_of_bytes};
use bun_lint::prelude::*;
use std::borrow::Cow;

/// `Boolean(value)`
fn is_truthy(value: &Json) -> bool {
    match value {
        Json::Null => false,
        Json::Bool(value) => *value,
        Json::Number(value) => *value != 0.0 && !value.is_nan(),
        Json::String(text) => !text.is_empty(),
        Json::Array(_) | Json::Object(_) => true,
    }
}

/// What `getElementType(context)(node)` returns: the name of the element, or the value of its `polymorphicPropName`
/// attribute, and then what `components` of `settings["jsx-a11y"]` has for that. It's a string, unless that attribute
/// has another value, as in `<Box as />` or `<Box as={["a"]} />`. What `components` has is taken for a string.
fn element_type_value<'a>(file: &'a File<'a>, jsx: Jsx<'a>) -> Value<'a> {
    let raw_type = element_type(jsx);
    let Some(settings) = file.settings().get(b"jsx-a11y") else {
        return Value::String(raw_type);
    };
    let setting = |name: &[u8]| settings.get(name).filter(|it| is_truthy(it));
    let polymorphic_prop = (setting(b"polymorphicPropName").and_then(Json::as_str))
        .and_then(|name| get_prop_of_bytes(jsx, name, true))
        .map(get_literal_prop_value)
        .filter(Value::is_truthy);
    let is_allowed = || match setting(b"polymorphicAllowList") {
        None => true,
        Some(list) => list
            .as_array()
            .is_some_and(|list| list.iter().any(|it| it.as_str() == Some(&*raw_type))),
    };
    let raw_type = match polymorphic_prop {
        Some(polymorphic_prop) if is_allowed() => polymorphic_prop,
        _ => Value::String(raw_type),
    };
    let component = setting(b"components").and_then(|it| it.get(&raw_type.to_js_string()));
    match component {
        Some(component) => Value::String(Cow::Borrowed(component.as_str().unwrap_or_default())),
        None => raw_type,
    }
}

/// `getElementType(context)(node)`, where upstream compares it with the names of elements: a type that is no string
/// is no element's name, and here it's the empty name, which is no element's either.
pub(crate) fn get_element_type<'a>(file: &'a File<'a>, jsx: Jsx<'a>) -> Cow<'a, [u8]> {
    match element_type_value(file, jsx) {
        Value::String(name) => name,
        _ => Cow::Borrowed(b""),
    }
}

/// `String(getElementType(context)(node))`, where upstream reads the property of that name or puts it in a message.
/// There the type of `<Box as={["a"]} />`, an array, is `a`.
pub(crate) fn get_element_type_as_string<'a>(file: &'a File<'a>, jsx: Jsx<'a>) -> Cow<'a, [u8]> {
    element_type_value(file, jsx).into_js_string()
}
