//! `ariaPropsMap` of aria-query 5.3.2, as eslint-plugin-jsx-a11y 6.10.2 reads it. The map itself is
//! [`ARIA_PROPS`], which `generate-aria-query.mjs` writes.
//!
//! The map also has an `allowundefined` for four properties. It isn't here, because the plugin reads `allowUndefined`,
//! which no property has.

pub(crate) use crate::aria_query_data::ARIA_PROPS;

/// `aria.get(name).type`
#[derive(Copy, Clone)]
pub(crate) enum AriaType {
    Boolean,
    Id,
    IdList,
    Integer,
    Number,
    String,
    Token,
    TokenList,
    Tristate,
}

impl AriaType {
    /// The name as the map has it.
    pub(crate) fn name(self) -> &'static str {
        match self {
            AriaType::Boolean => "boolean",
            AriaType::Id => "id",
            AriaType::IdList => "idlist",
            AriaType::Integer => "integer",
            AriaType::Number => "number",
            AriaType::String => "string",
            AriaType::Token => "token",
            AriaType::TokenList => "tokenlist",
            AriaType::Tristate => "tristate",
        }
    }
}

/// One of `aria.get(name).values`, which has strings and booleans.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum AriaToken {
    Text(&'static str),
    Bool(bool),
}

impl AriaToken {
    /// `String(token)`
    pub(crate) fn text(self) -> &'static str {
        match self {
            AriaToken::Text(text) => text,
            AriaToken::Bool(true) => "true",
            AriaToken::Bool(false) => "false",
        }
    }
}

/// An entry of the map. `values` is empty where the map has none.
pub(crate) struct AriaProp {
    pub(crate) name: &'static str,
    pub(crate) ty: AriaType,
    pub(crate) values: &'static [AriaToken],
}

/// `aria.keys().indexOf(name)`. The name is matched as written: the map has lowercase names only.
pub(crate) fn index_of(name: &[u8]) -> Option<usize> {
    ARIA_PROPS
        .binary_search_by(|it| it.name.as_bytes().cmp(name))
        .ok()
}

/// `aria.get(name)`
pub(crate) fn get(name: &[u8]) -> Option<&'static AriaProp> {
    ARIA_PROPS.get(index_of(name)?)
}
