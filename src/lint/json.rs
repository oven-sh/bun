//! Reads JSON (comments and trailing commas allowed), JSON5, TOML and YAML with Bun's parsers and converts the values
//! to [`Json`].

use crate::linter::write_json;
use crate::options::Json;
use crate::utils::text::{number_to_string, string_from_code_points};
use bun_ast::E::JsonValue;
use bun_ast::expr::Data;
use bun_ast::{ASTMemoryAllocator, Expr, Location, Log, Range, Source, usize2loc};
use bun_core::strings;
use bun_parsers::json::ParsedJson;
use bun_parsers::json5::{self, JSON5Parser};
use bun_parsers::toml::{self, TOML};
use bun_parsers::yaml::{CyclicAliases, YAML};
use std::borrow::Cow;

/// Limits how deeply a value from a config file can be nested. Most code that walks a config recurses without checking
/// the stack, with different frame sizes and possibly on another thread. So the code that builds the value only gets a
/// quarter of the smallest stack.
#[derive(Copy, Clone)]
pub(crate) struct NestingLimit(bun_core::StackCheck);

impl NestingLimit {
    pub(crate) fn new() -> NestingLimit {
        let smallest = bun_threading::thread_pool::DEFAULT_THREAD_STACK_SIZE as usize;
        NestingLimit(bun_core::StackCheck::init().with_at_most(smallest / 4))
    }

    #[inline]
    pub(crate) fn has_more(self) -> bool {
        self.0.is_safe_to_recurse()
    }
}

// Not inlined, because the code that builds JSON calls these two over a hundred times.

#[inline(never)]
pub fn text(text: &[u8]) -> Json {
    Json::String(text.to_vec())
}

#[inline(never)]
pub fn object(entries: Vec<(&[u8], Json)>) -> Json {
    Json::Object(
        entries
            .into_iter()
            .map(|(key, value)| (key.to_vec(), value))
            .collect(),
    )
}

/// Returns `None` if `text` isn't JSON.
pub fn parse(text: &[u8]) -> Option<Json> {
    // The parser treats empty input as `{}`.
    if text.is_empty() {
        return None;
    }
    let mut allocator = ASTMemoryAllocator::default();
    let _scope = allocator.enter();
    let source = Source::init_path_string(b"".as_slice(), text);
    let log = Log::init();
    let parsed = ParsedJson::parse_jsonc_document(&source, &log).ok()?;
    let root = match parsed.root.data {
        Data::ENull(_) => JsonValue::Null,
        Data::EBoolean(it) => JsonValue::Boolean(it.value),
        Data::ENumber(it) => JsonValue::Number(it),
        Data::EString(it) => JsonValue::String(it.get().data),
        Data::EArrayJSON(it) => JsonValue::Array(it),
        Data::EObjectJSON(it) => JsonValue::Object(it),
        _ => return None,
    };
    // The parser warns about a duplicate key.
    convert(&root, NestingLimit::new(), log.warnings.get() > 0)
}

/// Returns `None` if the value is nested too deeply.
fn convert(value: &JsonValue, room: NestingLimit, has_duplicate_keys: bool) -> Option<Json> {
    if !room.has_more() {
        return None;
    }
    Some(match value {
        JsonValue::Null => Json::Null,
        JsonValue::Boolean(it) => Json::Bool(*it),
        JsonValue::Number(it) => Json::Number(it.value()),
        JsonValue::String(it) => Json::String(it.slice().to_vec()),
        JsonValue::Array(it) => {
            let mut items = Vec::with_capacity(it.get().items().len());
            for item in it.get().items() {
                items.push(convert(item, room, has_duplicate_keys)?);
            }
            Json::Array(items)
        }
        JsonValue::Object(it) => {
            let mut entries = Vec::with_capacity(it.get().properties().len());
            for property in it.get().properties() {
                let value = convert(&property.value, room, has_duplicate_keys)?;
                entries.push((property.key.slice().to_vec(), value));
            }
            match has_duplicate_keys {
                true => Json::object(entries),
                false => Json::Object(entries),
            }
        }
    })
}

/// Returns the end of the string that starts at `start`, if serde_json accepts it.
fn end_of_strict_string(text: &[u8], start: usize) -> Option<usize> {
    let unit = |at: usize| {
        let digits = std::str::from_utf8(text.get(at..at + 4)?).ok()?;
        let is_hex = digits.bytes().all(|it| it.is_ascii_hexdigit());
        u16::from_str_radix(digits, 16).ok().filter(|_| is_hex)
    };
    let mut at = start + 1;
    loop {
        match (*text.get(at)?, text.get(at + 1)) {
            (b'"', _) => return Some(at + 1),
            (b'\\', Some(b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't')) => at += 2,
            (b'\\', Some(b'u')) => match unit(at + 2)? {
                0xd800..=0xdbff => {
                    let is_pair = text.get(at + 6..at + 8) == Some(b"\\u")
                        && matches!(unit(at + 8)?, 0xdc00..=0xdfff);
                    at = is_pair.then_some(at + 12)?;
                }
                0xdc00..=0xdfff => return None,
                _ => at += 6,
            },
            (b'\\' | 0..=0x1f, _) => return None,
            _ => at += 1,
        }
    }
}

/// Returns the end of the number that starts at `start`, if it's valid JSON. `01`, `1.`, `.5` and `0x10` aren't.
fn end_of_strict_number(text: &[u8], start: usize) -> Option<usize> {
    let digits = |at: usize| {
        let count = text[at..]
            .iter()
            .take_while(|it| it.is_ascii_digit())
            .count();
        (count > 0).then_some(at + count)
    };
    let first = start + usize::from(text[start] == b'-');
    let mut at = match text.get(first)? {
        b'0' => first + 1,
        _ => digits(first)?,
    };
    if text.get(at) == Some(&b'.') {
        at = digits(at + 1)?;
    }
    if matches!(text.get(at), Some(b'e' | b'E')) {
        at = digits(at + 1 + usize::from(matches!(text.get(at + 1), Some(b'+' | b'-'))))?;
    }
    (!text.get(at).is_some_and(u8::is_ascii_alphanumeric)).then_some(at)
}

/// [`parse`] for an `.oxlintrc.json`. oxlint strips the comments, including ones that start with `#`, and passes the
/// rest to serde_json. serde_json rejects the JavaScript syntax that Bun's parser accepts: `'a'`, `0x10`, `"\x61"`, a
/// byte order mark.
pub fn parse_like_oxlint(text: &[u8]) -> Option<Json> {
    let line_end = |at: usize| {
        strings::index_of_char_usize(&text[at..], b'\n').map_or(text.len(), |it| at + it)
    };
    let mut cleaned = Cow::Borrowed(text);
    let mut at = 0;
    while let Some(&byte) = text.get(at) {
        at = match (byte, text.get(at + 1)) {
            (b'"', _) => end_of_strict_string(text, at)?,
            (b'-' | b'0'..=b'9', _) => end_of_strict_number(text, at)?,
            (b'#', _) => {
                let end = line_end(at);
                cleaned.to_mut()[at..end].fill(b' ');
                end
            }
            (b'/', Some(b'/')) => line_end(at),
            (b'/', Some(b'*')) => at + 4 + strings::index_of(&text[at + 2..], b"*/")?,
            (b' ' | b'\t' | b'\n' | b'\r' | b'{' | b'}' | b'[' | b']' | b':' | b',', _) => at + 1,
            // `true`, `false`, `null`
            (b'a'..=b'z', _) => at + 1,
            _ => return None,
        };
    }
    parse(&cleaned)
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Notation {
    Json5,
    Toml,
    Yaml,
}

/// Parses `text` as `notation` and returns the value as `JSON.stringify` would write it. A non-finite number is `null`,
/// and a TOML date is a string with its source text. A YAML file with no document is `null`, and one with several is an
/// array. A repeated key appears once, at its first position, with its last value.
pub fn parse_as(notation: Notation, text: &[u8]) -> Result<Json, ParseError> {
    with_parsed(notation, text, from_parsed)
        .map_err(ParseError::Syntax)?
        .ok_or(ParseError::TooDeep)
}

#[derive(Clone, Debug)]
pub enum ParseError {
    Syntax(SyntaxError),
    TooDeep,
}

impl ParseError {
    pub fn message(&self) -> Vec<u8> {
        match self {
            ParseError::Syntax(error) => error.message(),
            ParseError::TooDeep => b"This file is nested too deeply".to_vec(),
        }
    }
}

/// A syntax error and its position. Lines and columns start at 1.
#[derive(Clone, Debug)]
pub struct SyntaxError {
    reason: Reason,
    pub line: i32,
    pub column: i32,
}

#[derive(Clone, Debug)]
enum Reason {
    Json5(json5::Error),
    Toml(toml::SyntaxError),
    /// The first entry in the parser's log.
    Yaml(Option<Box<[u8]>>),
}

impl SyntaxError {
    pub fn message(&self) -> Vec<u8> {
        let text = match &self.reason {
            Reason::Json5(error) => error.describe().map(|it| it.1),
            Reason::Toml(error) => return error.to_string().into_bytes(),
            Reason::Yaml(logged) => logged.as_deref(),
        };
        text.unwrap_or(b"Syntax error").to_vec()
    }
}

/// Parses `text` as `notation` with Bun's parser and calls `read` with the value, whose nodes carry their positions in
/// `text`. The value doesn't outlive the call. `Err` describes the syntax error.
pub fn with_parsed<T>(
    notation: Notation,
    text: &[u8],
    read: impl FnOnce(&Expr) -> T,
) -> Result<T, SyntaxError> {
    let arena = bun_alloc::Arena::new();
    let mut allocator = ASTMemoryAllocator::borrowing(&arena);
    let _scope = allocator.enter();
    let text = bun_core::strings::without_utf8_bom(text);
    let source = Source::init_path_string(b"".as_slice(), text);
    let fail = |reason, at| {
        let loc = usize2loc(at);
        let location = Location::init_or_null(Some(&source), Range { loc, len: 0 });
        let (line, column) = location.map_or((1, 1), |it| (it.line, it.column));
        SyntaxError {
            reason,
            line,
            column,
        }
    };
    let root = match notation {
        Notation::Json5 => JSON5Parser::parse_without_log(&source, &arena)
            .map_err(|it| fail(Reason::Json5(it), it.describe().map_or(0, |it| it.0))),
        Notation::Toml => {
            TOML::parse_without_log(&source, &arena).map_err(|(it, at)| fail(Reason::Toml(it), at))
        }
        Notation::Yaml => {
            let mut log = Log::init();
            YAML::parse(&source, &log, &arena, CyclicAliases::Reject).map_err(|_| {
                let first = log.msgs.get_mut().first().map(|it| &it.data);
                let location = first.and_then(|it| it.location.as_ref());
                let logged = first.map(|it| it.text[..].into());
                fail(Reason::Yaml(logged), location.map_or(0, |it| it.offset))
            })
        }
    }?;
    Ok(read(&root))
}

/// Converts a value from one of Bun's parsers, or part of one, the way [`parse_as`] does. Returns `None` if it's nested
/// too deeply.
pub fn from_parsed(expr: &Expr) -> Option<Json> {
    from_expr(expr, NestingLimit::new())
}

fn from_expr(expr: &Expr, room: NestingLimit) -> Option<Json> {
    if !room.has_more() {
        return None;
    }
    Some(match &expr.data {
        Data::EBoolean(it) => Json::Bool(it.value),
        // Infinity stays a number: YAML's `.inf`, TOML's `inf`, JSON5's `Infinity`. NaN becomes `null`, as in
        // `JSON.stringify`.
        Data::ENumber(it) if !it.value().is_nan() => Json::Number(it.value()),
        Data::EString(it) if it.is_utf16() => Json::String(string_from_code_points(
            it.slice16().iter().map(|unit| u32::from(*unit)),
        )),
        Data::EString(it) => Json::String(it.slice8().to_vec()),
        Data::EArray(it) => {
            let mut items = Vec::with_capacity(it.slice().len());
            for item in it.slice() {
                items.push(from_expr(item, room)?);
            }
            Json::Array(items)
        }
        Data::EObject(it) => {
            let mut entries = Vec::with_capacity(it.properties.len());
            for property in it.properties.iter() {
                let (Some(key), Some(value)) = (&property.key, &property.value) else {
                    continue;
                };
                // `String(key)`, except that a key that's an array or an object is written as JSON.
                let key = match &mut from_expr(key, room)? {
                    Json::String(key) => std::mem::take(key),
                    Json::Number(key) => number_to_string(*key),
                    key => {
                        let mut text = Vec::new();
                        write_json(&mut text, key);
                        text
                    }
                };
                entries.push((key, from_expr(value, room)?));
            }
            Json::object(entries)
        }
        _ => Json::Null,
    })
}
