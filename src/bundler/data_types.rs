//! The TypeScript type of what a loader for data makes of a file.

use bun_alloc::Arena;
use bun_ast::{Expr, ExprData};
use bun_collections::StringArrayHashMap;
use bun_core::MutableString;

const MAX_DEPTH: usize = 64;

pub(crate) fn declaration_file_for(value: Expr, arena: &Arena) -> Vec<u8> {
    let ty = type_of(value, 0, 0, arena);
    [b"declare const value: ", &ty[..], b";\nexport = value;\n"].concat()
}

fn type_of(value: Expr, depth: usize, indent: usize, arena: &Arena) -> Vec<u8> {
    let keyword: &[u8] = match value.data {
        _ if depth > MAX_DEPTH => b"unknown",
        ExprData::EString(_) | ExprData::ETemplate(_) => b"string",
        ExprData::ENumber(_) => b"number",
        ExprData::EBoolean(_) => b"boolean",
        ExprData::EBigInt(_) => b"bigint",
        ExprData::ENull(_) => b"null",
        ExprData::EUndefined(_) => b"undefined",
        ExprData::EArray(_) | ExprData::EArrayJSON(_) => {
            return type_of_array(value, depth, indent, arena);
        }
        ExprData::EObject(_) | ExprData::EObjectJSON(_) => {
            return type_of_object(value, depth, indent, arena);
        }
        _ => b"any",
    };
    keyword.to_vec()
}

fn type_of_array(array: Expr, depth: usize, indent: usize, arena: &Arena) -> Vec<u8> {
    let mut types: Vec<Vec<u8>> = Vec::new();
    let mut items = array.as_array();
    while let Some(item) = items.as_mut().and_then(|it| it.next()) {
        types.push(type_of(item, depth + 1, indent, arena));
    }
    types.sort_unstable();
    types.dedup();
    match &types[..] {
        [] => b"never[]".to_vec(),
        [only] => [only, &b"[]"[..]].concat(),
        _ => [b"(", &types.join(&b" | "[..])[..], b")[]"].concat(),
    }
}

fn type_of_object(object: Expr, depth: usize, indent: usize, arena: &Arena) -> Vec<u8> {
    let mut members: StringArrayHashMap<Expr> = StringArrayHashMap::default();
    let mut add = |name: &[u8], value: Expr| bun_core::handle_oom(members.put(name, value));
    match object.data {
        ExprData::EObject(object) => {
            for property in object.properties.iter() {
                let name = property.key.and_then(|it| it.as_string_literal(arena));
                if let (Some(name), Some(value)) = (name, property.value) {
                    add(name, value);
                }
            }
        }
        _ => object.for_each_property(|name, _, value| add(name, value)),
    }
    let mut text = MutableString::default();
    for (name, &value) in members.keys().iter().zip(members.values()) {
        text.list.extend(b"    ".repeat(indent + 1));
        match bun_core::lexer::is_identifier(name) {
            true => text.list.extend_from_slice(name),
            false => bun_core::handle_oom(bun_js_printer::quote_for_json(name, &mut text, false)),
        }
        let ty = type_of(value, depth + 1, indent + 1, arena);
        text.list.extend([b": ", &ty[..], b";\n"].concat());
    }
    match text.list.is_empty() {
        true => b"{}".to_vec(),
        false => [b"{\n", &text.list[..], &b"    ".repeat(indent), b"}"].concat(),
    }
}
