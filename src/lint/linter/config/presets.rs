//! The configs that ESLint and typescript-eslint publish, by name, for a project that doesn't have them installed.
//!
//! `generate-presets.mjs` writes them to `presets.txt`, from @eslint/js 10.0.1 and @typescript-eslint/eslint-plugin
//! 8.71.1. Each line is `name<tab>JSON`. The JSON is an array of config objects, where a string is replaced by the
//! objects of the config with that name.
//!
//! `disable-type-checked` also turns off the built-in rules that need types and are newer than that version.

use crate::linter::registry::Registry;
use crate::options::Json;
use crate::rule::Plugin;
use bun_core::strings;

/// Converts `recommendedTypeChecked` to `recommended-type-checked`.
fn kebab_case(name: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(name.len() + 4);
    for &byte in name {
        if byte.is_ascii_uppercase() {
            out.push(b'-');
        }
        out.push(byte.to_ascii_lowercase());
    }
    out
}

/// The table's name for the config that a config file calls `name`.
fn canonical(name: &[u8]) -> Option<Vec<u8>> {
    let name = name.strip_prefix(b"plugin:").unwrap_or(name);
    if let Some(rest) = name.strip_prefix(b"eslint:") {
        return Some([b"eslint/", rest].concat());
    }
    let slash = strings::last_index_of_char(name, b'/')?;
    let plugin: &[u8] = match &name[..slash] {
        b"eslint" | b"js" | b"@eslint/js" => b"eslint/",
        b"typescript-eslint" | b"@typescript-eslint" | b"typescript" | b"tseslint" => {
            b"typescript/"
        }
        _ => return None,
    };
    Some([plugin, &kebab_case(&name[slash + 1..])].concat())
}

/// The objects of the config named `name`:
/// - `eslint:recommended`, `eslint:all`, also as `js/recommended`, `@eslint/js/recommended`
/// - `typescript-eslint/recommended`, `/recommended-type-checked`, `/strict`, `/stylistic`, `/all`,
///   `/base`, `/eslint-recommended`, `/disable-type-checked`, .., also as `@typescript-eslint/..`,
///   `plugin:@typescript-eslint/..`, `tseslint/recommendedTypeChecked`
pub(super) fn find(name: &[u8], registry: &Registry) -> Option<Vec<Json>> {
    let name = canonical(name)?;
    let mut objects = Vec::new();
    for object in parse(&name)? {
        match &object {
            Json::String(other) => objects.extend(parse(other)?),
            _ => objects.push(object),
        }
    }
    if name == b"typescript/disable-type-checked" {
        objects.extend(typed_rules_off(&objects, registry));
    }
    Some(objects)
}

/// A config object that turns off every typescript-eslint rule that needs types and that `objects` don't mention: a
/// rule that's built in and newer than the table.
fn typed_rules_off(objects: &[Json], registry: &Registry) -> Option<Json> {
    let is_listed = |id: &[u8]| {
        let mut rules = objects.iter().filter_map(|it| it.get(b"rules"));
        rules.any(|rules| rules.get(id).is_some())
    };
    let typed = registry
        .all()
        .iter()
        .filter(|it| it.meta.plugin == Plugin::TypeScript && it.meta.needs_types());
    let ids = typed.map(|it| [b"@typescript-eslint/", it.meta.name.as_bytes()].concat());
    let off: Vec<(Vec<u8>, Json)> = ids
        .filter(|id| !is_listed(id))
        .map(|id| (id, Json::Number(0.0)))
        .collect();
    (!off.is_empty()).then(|| Json::Object(vec![(b"rules".to_vec(), Json::Object(off))]))
}

/// The line of `presets.txt` for `name`. Release builds embed the file compressed and inflate it on first use.
fn parse(name: &[u8]) -> Option<Vec<Json>> {
    let lines = bun_zstd::embed_compressed!(
        "src/lint/linter/config/presets.txt",
        include_bytes!("presets.txt")
    );
    let json = strings::split(lines, b"\n")
        .filter_map(|line| strings::split_once_char(line, b'\t'))
        .find(|it| it.0 == name)?
        .1;
    crate::json::parse(json)?.into_array()
}
