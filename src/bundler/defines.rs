//! Turns the text of `--define`, `--drop` and `--env` into the parser's table.

use bun_alloc::Arena;
use bun_ast::{E, ExprData, Log, StoreRef};
use bun_js_parser::defines::parse_non_json_define_expr;
pub use bun_js_parser::defines::{Define, DefineData, DefineExpr, DefineFlags};
pub(crate) use bun_js_parser::defines::{are_parts_equal, parse_global_name};
use bun_options_types::compile_target::CompileTarget;
use bun_options_types::schema::api::StringMap;
use bun_parsers::json_parser;

pub(crate) const NODE_ENV: &[&[u8]] = &[b"process", b"env", b"NODE_ENV"];
const BUN_ENV: &[&[u8]] = &[b"process", b"env", b"BUN_ENV"];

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

/// The names of `env_to_inline` whose values a build with a mode puts in. As in `defines_from_transform_options`, the mode and a define win
/// over a variable.
pub(crate) fn names_inlined_from_env<'e>(
    env: &'e bun_dotenv::Loader,
    behavior: bun_dotenv::DotEnvBehavior,
    prefix: &[u8],
    define: Option<&StringMap>,
) -> Vec<&'e [u8]> {
    let keys = define.map_or(&[][..], |define| &define.keys[..]);
    let defined: Vec<_> = keys
        .iter()
        .filter_map(|key| parse_global_name(key))
        .collect();
    let mut names: Vec<&[u8]> = Vec::new();
    for (name, _) in env_to_inline(env, behavior, prefix) {
        let key: [&[u8]; 3] = [b"process", b"env", name];
        if key[..] != *NODE_ENV
            && key[..] != *BUN_ENV
            && !defined.iter().any(|it| are_parts_equal(it, &key))
        {
            names.push(name);
        }
    }
    names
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

/// Text that is neither JavaScript nor JSON is a string. The nodes live in `bump`.
pub fn parse_define_expr(text: &[u8], log: &Log, bump: &Arena) -> crate::Result<DefineData> {
    // What Bun defines by itself on every start does not need the JSON parser or its AST stores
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

    if let Some(expr) = parse_non_json_define_expr(text, bump) {
        return Ok(DefineData::init(expr));
    }

    bun_ast::Expr::data_store_create();
    bun_ast::Stmt::data_store_create();
    let source = bun_ast::Source {
        contents: std::borrow::Cow::Borrowed(bump.alloc_slice_copy(text)),
        path: bun_paths::fs::Path::init_with_namespace(b"defines.json", b"internal"),
        ..Default::default()
    };
    let expr = json_parser::parse_env_json(&source, log, bump)?;
    // The next parse on this thread resets the store
    let mut expr = json_parser::clone_out_of_store(&expr, &source, log, bump)?;
    clear_locs(&mut expr);

    Ok(match expr.data.tag().is_primitive_literal() {
        true => DefineData::init_constant(expr.data),
        false => DefineData::init(DefineExpr::Injected(expr.data)),
    })
}
