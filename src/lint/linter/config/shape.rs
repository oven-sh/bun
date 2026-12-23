//! Checks for the things oxlint rejects in a config file before it looks at the contents: an unknown key, or a value of
//! the wrong type. The messages are worded like its deserializer's.

use super::oxlint_options::{
    Checked, Expected, SerdeError, check_as, invalid_type, is_integer, write_debug, write_number,
    wrong_type,
};
use crate::options::Json;
use bun_core::strings as bytes;
use bun_glob::pattern::{Unclosed, UnclosedKind, unclosed};
use std::borrow::Cow;

const KEYS: &[&str] = &[
    "$schema",
    "plugins",
    "jsPlugins",
    "categories",
    "rules",
    "settings",
    "env",
    "globals",
    "overrides",
    "options",
    "ignorePatterns",
    "extends",
];
const KEYS_OF_OVERRIDES: &[&str] = &[
    "files",
    "excludeFiles",
    "env",
    "globals",
    "plugins",
    "jsPlugins",
    "rules",
];
/// The keys where `null` is the same as leaving the key out. For every other key it's a value of the wrong type.
const NULLABLE: &[&str] = &["$schema", "plugins", "jsPlugins"];
const NULLABLE_IN_OVERRIDES: &[&str] = &["env", "globals", "plugins", "jsPlugins"];
/// `options` and `settings`, in the notation of `oxlint_fields.rs`. The contents of `version` are checked below.
const OPTIONS: &[u8] = b"(OxlintOptions typeAware:?b typeCheck:?b denyWarnings:?b maxWarnings:?n4 \
    reportUnusedDisableDirectives:?A respectEslintDisableDirectives:?b)";
const SETTINGS: &[u8] = b"(WellKnownOxlintSettings~ \
    jsx-a11y:(JSXA11yPluginSettings~ polymorphicPropName+:?s components:{s} attributes:{[s]}) \
    next:(NextPluginSettings~ rootDir:|OneOrMany s[s];) \
    react:(ReactPluginSettings~ \
    formComponents:[|CustomComponent s\
    (C~^ name!:s attribute!:s formAttribute@:s linkAttribute@@:s)\
    (C~^ name!:s attributes!:[s] formAttribute@:[s] linkAttribute@@:[s]);] \
    linkComponents:[|CustomComponent s\
    (C~^ name!:s attribute!:s formAttribute@:s linkAttribute@@:s)\
    (C~^ name!:s attributes!:[s] formAttribute@:[s] linkAttribute@@:[s]);] \
    version:* componentWrapperFunctions:[s]) \
    jsdoc:(JSDocPluginSettings~ ignorePrivate:b ignoreInternal:b ignoreReplacesDocs:b overrideReplacesDocs:b \
    augmentsExtendsReplacesDocs:b implementsReplacesDocs:b exemptDestructuredRootsFromChecks:b \
    tagNamePreference:{|TagNamePreference s(T~^ message!:s replacement!:s)(T~^ message!:s)b;}) \
    vitest:(VitestPluginSettings~ typecheck:b) \
    jest:(JestPluginSettings~ version:*))";
const CATEGORIES: &[&str] = &[
    "correctness",
    "suspicious",
    "pedantic",
    "perf",
    "style",
    "restriction",
    "nursery",
];

type Entries = [(Vec<u8>, Json)];

fn map(json: &Json, expected: Expected) -> Result<&Entries, SerdeError> {
    json.as_object().ok_or_else(|| wrong_type(json, expected))
}

fn sequence(json: &Json) -> Result<&[Json], SerdeError> {
    (json.as_array()).ok_or_else(|| wrong_type(json, Expected::Sequence))
}

fn strings(json: &Json) -> Checked {
    match sequence(json)?.iter().find(|it| it.as_str().is_none()) {
        Some(other) => invalid_type(other, Expected::String),
        None => Ok(()),
    }
}

fn is_present(entry: &(Vec<u8>, Json), nullable: &[&str]) -> bool {
    entry.1 != Json::Null || !nullable.iter().any(|it| it.as_bytes() == entry.0)
}

fn global(json: &Json) -> Checked {
    match json {
        Json::Bool(_) => Ok(()),
        Json::String(it) => match &it[..] {
            b"readonly" | b"readable" | b"writable" | b"writeable" | b"off" => Ok(()),
            _ => Err(SerdeError::InvalidGlobal),
        },
        _ => invalid_type(json, Expected::Global),
    }
}

fn boolean(json: &Json) -> Checked {
    match json.as_bool() {
        Some(_) => Ok(()),
        None => invalid_type(json, Expected::Boolean),
    }
}

/// A key that starts with `$` doesn't come from the file: it records how a value from a JavaScript config was
/// serialized.
fn known_keys(
    entries: &Entries,
    known: &[&'static str],
    unknown: fn(Vec<u8>, Vec<&'static [u8]>) -> SerdeError,
) -> Checked {
    let is_known =
        |key: &[u8]| key.starts_with(b"$") || known.iter().any(|it| it.as_bytes() == key);
    let Some((key, _)) = entries.iter().find(|it| !is_known(&it.0)) else {
        return Ok(());
    };
    let known = known.iter().map(|it| it.as_bytes()).collect();
    Err(unknown(key.clone(), known))
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct InvalidGlob {
    glob: Box<[u8]>,
    unclosed: Unclosed,
}

impl InvalidGlob {
    pub fn message(&self) -> Vec<u8> {
        let (glob, Unclosed { kind, at }) = (&self.glob[..], self.unclosed);
        let (what, open, close) = match kind {
            UnclosedKind::Class => ("character class", '[', ']'),
            UnclosedKind::Braces => ("brace expansion", '{', '}'),
            UnclosedKind::Escape => {
                let why = format!(
                    "`: trailing backslash at byte {at} has no character to escape (to match a literal '\\', use '\\\\')"
                );
                return [b"Invalid glob pattern `", glob, why.as_bytes()].concat();
            }
        };
        let why = format!(
            "`: unclosed {what} at byte {at}; missing '{close}' (to match a literal '{open}', escape it as '\\{open}' or '[{open}]')"
        );
        [b"Invalid glob pattern `", glob, why.as_bytes()].concat()
    }
}

/// The error that oxlint and oxfmt give for the pattern `glob`. `None` if they accept it.
pub fn glob_error(glob: &[u8]) -> Option<InvalidGlob> {
    let unclosed = unclosed(glob)?;
    let glob = glob.into();
    Some(InvalidGlob { glob, unclosed })
}

/// Checks a value that both a file and an override can have.
fn value(key: &[u8], json: &Json) -> Checked {
    match key {
        b"plugins" | b"ignorePatterns" => strings(json),
        b"files" | b"excludeFiles" => {
            strings(json)?;
            let patterns = json.as_array().unwrap_or_default().iter();
            match patterns.filter_map(Json::as_str).find_map(glob_error) {
                Some(why) => Err(SerdeError::InvalidGlob(why)),
                None => Ok(()),
            }
        }
        b"jsPlugins" => sequence(json).map(|_| ()),
        b"rules" => (map(json, Expected::Rules)?.iter()).try_for_each(|it| rule(&it.1)),
        b"globals" => (map(json, Expected::Map)?.iter()).try_for_each(|it| global(&it.1)),
        b"env" => (map(json, Expected::Map)?.iter()).try_for_each(|it| boolean(&it.1)),
        _ => Ok(()),
    }
}

/// `{:?}` for a `serde_json::Value`.
pub(super) fn write_debug_of_value(out: &mut Vec<u8>, json: &Json) {
    if !bun_core::StackCheck::init().is_safe_to_recurse() {
        return;
    }
    let comma = |at: usize| -> &'static [u8] { if at == 0 { b"" } else { b", " } };
    match json {
        Json::Null => out.extend_from_slice(b"Null"),
        Json::Bool(true) => out.extend_from_slice(b"Bool(true)"),
        Json::Bool(false) => out.extend_from_slice(b"Bool(false)"),
        Json::Number(it) => {
            out.extend_from_slice(b"Number(");
            write_number(out, *it);
            out.push(b')');
        }
        Json::String(it) => {
            out.extend_from_slice(b"String(");
            write_debug(out, it);
            out.push(b')');
        }
        Json::Array(items) => {
            out.extend_from_slice(b"Array [");
            for (at, item) in items.iter().enumerate() {
                out.extend_from_slice(comma(at));
                write_debug_of_value(out, item);
            }
            out.push(b']');
        }
        Json::Object(entries) => {
            out.extend_from_slice(b"Object {");
            for (at, (key, item)) in entries.iter().enumerate() {
                out.extend_from_slice(comma(at));
                write_debug(out, key);
                out.extend_from_slice(b": ");
                write_debug_of_value(out, item);
            }
            out.push(b'}');
        }
    }
}

/// Checks a rule's severity.
fn severity(json: &Json) -> Checked {
    match json {
        Json::String(it) if matches!(&it[..], b"allow" | b"off" | b"deny" | b"error" | b"warn") => {
            Ok(())
        }
        Json::Number(it) if [0.0, 1.0, 2.0].contains(it) && is_integer(*it) => Ok(()),
        Json::String(it) => Err(SerdeError::UnknownSeverityName(it.clone())),
        Json::Number(it) => Err(SerdeError::UnknownSeverityNumber(*it)),
        other => Err(SerdeError::NotASeverity(other.clone())),
    }
}

/// Checks a rule's setting: a severity, or a list that starts with one.
fn rule(json: &Json) -> Checked {
    match json {
        Json::String(_) | Json::Number(_) => severity(json),
        Json::Array(items) => (items.first()).map_or(Err(SerdeError::EmptyRuleSetting), severity),
        _ => Err(SerdeError::NotARuleSetting(json.clone())),
    }
}

/// `settings.jest.version`: a number, or a string that starts with one.
fn jest_version(version: &Json) -> Checked {
    match version {
        Json::Null => Ok(()),
        Json::Number(it) if is_integer(*it) && *it >= 0.0 => Ok(()),
        Json::Number(it) if is_integer(*it) => Err(SerdeError::NegativeJestVersion(*it)),
        Json::String(text) => {
            let numbers = text.strip_prefix(b"v").unwrap_or(text);
            let major = bytes::split(numbers, b".").next().unwrap_or_default();
            if std::str::from_utf8(major).is_ok_and(|it| it.parse::<u64>().is_ok()) {
                return Ok(());
            }
            Err(SerdeError::InvalidJestVersion(text.clone()))
        }
        _ => invalid_type(version, Expected::JestVersion),
    }
}

/// `settings.react.version` is up to three numbers separated by dots.
fn settings(json: &Json) -> Checked {
    check_as(SETTINGS, json)?;
    if let Some(version) = json.get(b"jest").and_then(|it| it.get(b"version")) {
        jest_version(version)?;
    }
    let version = json.get(b"react").and_then(|it| it.get(b"version"));
    let Some(version) = version.filter(|it| **it != Json::Null) else {
        return Ok(());
    };
    let Some(text) = version.as_str() else {
        return invalid_type(version, Expected::ReactVersion);
    };
    if text.is_empty() {
        return Err(SerdeError::EmptyReactVersion);
    }
    let is_number = |it: &[u8]| std::str::from_utf8(it).is_ok_and(|it| it.parse::<u32>().is_ok());
    let mut parts = bytes::split(text, b".");
    let errors = [
        SerdeError::InvalidReactMajor,
        SerdeError::InvalidReactMinor,
        SerdeError::InvalidReactPatch,
    ];
    for (error, part) in errors.into_iter().zip(&mut parts) {
        if !is_number(part) {
            return Err(error);
        }
    }
    match parts.next() {
        Some(_) => Err(SerdeError::LongReactVersion),
        None => Ok(()),
    }
}

/// oxlint's deserializer accepts a list for a struct, with the fields in order. Some of an override's trailing fields
/// can be omitted.
fn check_override_list(items: &[Json]) -> Checked {
    for (at, key) in KEYS_OF_OVERRIDES.iter().enumerate() {
        match items.get(at) {
            Some(Json::Null) if NULLABLE_IN_OVERRIDES.contains(key) => {}
            Some(item) => value(key.as_bytes(), item)?,
            None if matches!(*key, "files" | "env" | "globals") => {
                return Err(SerdeError::TooShort {
                    len: at,
                    name: b"OxlintOverride".to_vec(),
                    count: KEYS_OF_OVERRIDES.len(),
                });
            }
            None => {}
        }
    }
    if items.len() > KEYS_OF_OVERRIDES.len() {
        return Err(SerdeError::TooLong(items.len()));
    }
    Ok(())
}

/// If `item` of `overrides` is a list, converts it to an object with its keys.
pub(super) fn override_with_keys(item: &Json) -> Cow<'_, Json> {
    let Json::Array(items) = item else {
        return Cow::Borrowed(item);
    };
    let entries = (KEYS_OF_OVERRIDES.iter().zip(items)).filter(|it| *it.1 != Json::Null);
    let entries = entries.map(|(key, item)| (key.as_bytes().to_vec(), item.clone()));
    Cow::Owned(Json::Object(entries.collect()))
}

/// `json` is a whole file.
pub(super) fn check(json: &Json) -> Checked {
    let Some(entries) = json.as_object() else {
        return Ok(());
    };
    known_keys(entries, KEYS, SerdeError::UnknownField)?;
    for (key, json) in entries.iter().filter(|it| is_present(it, NULLABLE)) {
        match &key[..] {
            b"$schema" if json.as_str().is_none() => return invalid_type(json, Expected::String),
            b"categories" => {
                for entry in map(json, Expected::Map)? {
                    let unknown = SerdeError::UnknownVariant;
                    known_keys(std::slice::from_ref(entry), CATEGORIES, unknown)?;
                    check_as(b"A", &entry.1)?;
                }
            }
            b"settings" => settings(json)?,
            b"options" => check_as(OPTIONS, json)?,
            b"extends" => {
                let is_known = |it: &&Json| it.as_str().is_some() || it.as_object().is_some();
                if let Some(other) = sequence(json)?.iter().find(|it| !is_known(it)) {
                    return invalid_type(other, Expected::Path);
                }
            }
            b"overrides" => {
                for item in sequence(json)? {
                    if let Json::Array(items) = item {
                        check_override_list(items)?;
                        continue;
                    }
                    let entries = map(item, Expected::Struct(b"OxlintOverride".to_vec()))?;
                    known_keys(entries, KEYS_OF_OVERRIDES, SerdeError::UnknownField)?;
                    if item.get(b"files").is_none() {
                        return Err(SerdeError::MissingField(b"files"));
                    }
                    let mut entries =
                        (entries.iter()).filter(|it| is_present(it, NULLABLE_IN_OVERRIDES));
                    entries.try_for_each(|it| value(&it.0, &it.1))?;
                }
            }
            key => value(key, json)?,
        }
    }
    Ok(())
}
