//! Turns the text of `--define`, `--drop` and `--env` into the parser's table.

use bun_alloc::{Arena, AstArena};
use bun_ast::{E, ExprData, Log, StoreRef};
use bun_js_parser::defines::parse_non_json_define_expr;
pub use bun_js_parser::defines::{Define, DefineData, DefineExpr, DefineFlags};
pub(crate) use bun_js_parser::defines::{Parts, are_parts_equal, parse_global_name};
use bun_options_types::compile_target::CompileTarget;
use bun_parsers::json_parser;
use core::mem::ManuallyDrop;

pub(crate) const NODE_ENV: &[&[u8]] = &[b"process", b"env", b"NODE_ENV"];

/// In any spelling, such as `process.env["NODE_ENV"]`.
pub fn is_node_env_key(key: &[u8]) -> bool {
    parse_global_name(key).is_some_and(|it| are_parts_equal(&it, NODE_ENV))
}

/// The environment variables to inline: all of them, or only those starting with `prefix`.
pub(crate) fn env_to_inline<'e>(
    env: &'e bun_dotenv::Loader,
    behavior: bun_dotenv::DotEnvBehavior,
    prefix: &[u8],
) -> Vec<(&'e [u8], &'e [u8])> {
    use bun_dotenv::DotEnvBehavior;

    if behavior == DotEnvBehavior::Disable || behavior == DotEnvBehavior::LoadAllWithoutInlining {
        return Vec::new();
    }
    debug_assert!(behavior != DotEnvBehavior::Prefix || !prefix.is_empty());

    (env.map.map.keys().iter().zip(env.map.map.values()))
        .map(|(name, entry)| (&**name, &*entry.value))
        .filter(|(name, _)| !name.is_empty())
        .filter(|(name, _)| behavior != DotEnvBehavior::Prefix || name.starts_with(prefix))
        .collect()
}

/// `value` is copied, because `Bun__setEnvValue` frees the entry of the environment that it points into.
pub(crate) fn string_constant(value: &[u8], bump: &Arena) -> DefineData {
    let string = bump.alloc(E::EString::init(bump.alloc_slice_copy(value)));
    DefineData::init_constant(ExprData::EString(StoreRef::from_bump(string)))
}

/// Logs an error if `key` is not a name or a property chain.
pub fn insert_define(define: &mut Define, key: &[u8], data: DefineData, log: &Log) {
    match parse_global_name(key) {
        Some(parts) => define.insert(&parts.iter().map(|part| &**part).collect::<Vec<_>>(), data),
        None => log.add_error_fmt(
            None,
            bun_ast::Loc::default(),
            format_args!(
                "define key \"{}\" must be an identifier or a property chain such as a.b[\"c-d\"]",
                bstr::BStr::new(key)
            ),
        ),
    }
}

/// What `--compile` defines reaches browser code too, where "process.versions?.bun" asks whether this is Bun.
pub(crate) fn narrow_compile_defines(define: &mut Define) {
    for key in CompileTarget::default().define_keys() {
        define.only_match_plain_dot(&bun_core::strings::split(key, b".").collect::<Vec<_>>());
    }
}

/// The positions are in the text of the define, and the printer takes them for ones in the file.
fn clear_locs(expr: &mut bun_ast::Expr) {
    expr.loc = bun_ast::Loc::EMPTY;
    match expr.data {
        ExprData::EObject(mut object) => {
            object.close_brace_loc = bun_ast::Loc::EMPTY;
            for property in object.properties.iter_mut() {
                if let Some(key) = &mut property.key {
                    clear_locs(key);
                }
                if let Some(value) = &mut property.value {
                    clear_locs(value);
                }
            }
        }
        ExprData::EArray(mut array) => {
            array.close_bracket_loc = bun_ast::Loc::EMPTY;
            array.items.iter_mut().for_each(clear_locs);
        }
        _ => {}
    }
}

/// Text that is neither JavaScript nor JSON is a string. The nodes live in `backing_arena`.
pub fn parse_define_expr(
    text: &[u8],
    log: &Log,
    backing_arena: &Arena,
) -> crate::Result<DefineData> {
    // What Bun defines by itself on every start does not need the JSON parser
    static DEVELOPMENT: E::EString = E::EString::from_static(b"development");
    static PRODUCTION: E::EString = E::EString::from_static(b"production");
    static TEST: E::EString = E::EString::from_static(b"test");
    match text {
        b"\"development\"" => return Ok(DefineData::init_static_string(&DEVELOPMENT)),
        b"\"production\"" => return Ok(DefineData::init_static_string(&PRODUCTION)),
        b"\"test\"" => return Ok(DefineData::init_static_string(&TEST)),
        b"true" | b"false" => return Ok(DefineData::init_boolean(text == b"true")),
        _ => {}
    }

    if let Some(expr) = parse_non_json_define_expr(text, backing_arena) {
        return Ok(DefineData::init(expr));
    }

    let source = bun_ast::Source {
        contents: std::borrow::Cow::Borrowed(backing_arena.alloc_slice_copy(text)),
        path: bun_paths::fs::Path::init_with_namespace(b"defines.json", b"internal"),
        ..Default::default()
    };
    // Not dropped, so that its chunks stay in `backing_arena`.
    let bump = ManuallyDrop::new(AstArena::new_in(backing_arena));
    let mut expr = json_parser::parse_env_json(&source, log, &bump)?;
    if expr.data.tag().is_primitive_literal() {
        return Ok(DefineData::init_constant(expr.data));
    }
    json_parser::check_nesting_depth(&expr, &source, log)?;
    clear_locs(&mut expr);
    Ok(DefineData::init(DefineExpr::Injected(expr.data)))
}
