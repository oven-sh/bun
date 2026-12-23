//! oxlint's errors for invalid rule options, in its wording.
//!
//! Each oxlint rule deserializes its options with serde from a `serde_json::Value` into its own struct.
//! `oxlint_fields.rs` describes those structs in a notation that [`Reader`] parses, and [`check`] does to a value what
//! serde does. The messages are those of serde, of serde_json and of the few rules that have their own.
//!
//! One thing can't be detected here: serde_json doesn't treat `1.0` as an integer.

use super::{rust_regex, shape};
use crate::options::Json;
use bun_core::strings;
use std::io::Write;

/// The Rust type's name, minimum and maximum.
const INTEGERS: [(&str, f64, f64); 7] = [
    ("u8", 0.0, u8::MAX as f64),
    ("u16", 0.0, u16::MAX as f64),
    ("u32", 0.0, u32::MAX as f64),
    ("u64", 0.0, u64::MAX as f64),
    ("usize", 0.0, u64::MAX as f64),
    ("i32", i32::MIN as f64, i32::MAX as f64),
    ("i64", i64::MIN as f64, i64::MAX as f64),
];

enum Type {
    Any,
    Bool,
    /// Only this value. It's in an untagged enum, so there's no message for the other value.
    Only(bool),
    Null,
    Str,
    Char,
    Float,
    /// Its index in [`INTEGERS`].
    Integer(usize),
    /// A pattern for Rust's `regex`, with what the rule puts before and after it.
    Regex(Vec<u8>, Vec<u8>),
    Optional(Box<Type>),
    Seq(Box<Type>, Expected),
    Map(Box<Type>, Expected),
    /// An enum whose variants have no fields.
    Enum(Vec<&'static [u8]>),
    /// A string that's one of these. Any other string fails with the text, where `$` is replaced by the string.
    Words(Vec<&'static [u8]>, Vec<u8>),
    Struct(Struct),
    /// Trailing elements can be missing.
    Tuple(Vec<Type>),
    /// With the error for when no variant matches.
    Untagged(SerdeError, Vec<Type>),
    /// The first type that matches, or else the last type's error.
    OneOf(Vec<Type>),
    /// The type chosen by the value's kind. A map gets the struct's error, and anything else fails with the text.
    ByKind(Vec<u8>, Vec<Type>),
    /// `memberSyntaxSortOrder` in `sort-imports`
    SortOrder,
    /// `AllowWarnDeny`, where it isn't a rule's severity.
    Severity,
    /// `true` matches the type but is rejected with the text.
    NotTrue(Vec<u8>, Box<Type>),
    /// Checks the first type, then the second.
    Both(Box<Type>, Box<Type>),
    /// A number outside the range from the first to the second is rejected with the text. Anything that isn't a number
    /// passes.
    Range(f64, f64, Vec<u8>),
    /// The strings in a list are function names with `*` and `**`, which Jest's rules turn into patterns. An invalid
    /// pattern fails with the text, where `$` is replaced by the string, followed by the pattern's error. Everything
    /// else passes.
    FunctionNames(Vec<u8>),
}

/// Whether a map that the struct is read from has to have the field.
#[derive(PartialEq, Eq)]
enum Presence {
    Optional,
    Required,
}

struct Field {
    name: &'static [u8],
    ty: Type,
    presence: Presence,
    /// It's a field of a struct that's flattened into this one.
    is_flattened: bool,
    /// A sequence that the struct is read from has to have an element for it.
    is_needed_in_sequence: bool,
    /// It's an alias of the field this many positions further on.
    alias_of: isize,
}

struct Struct {
    name: Vec<u8>,
    fields: Vec<Field>,
    ignores_unknown_fields: bool,
    /// When read from a sequence, it needs an element for every field.
    has_no_defaults: bool,
    /// Another struct is flattened into it. So it can't be read from a sequence, the other struct's fields are read
    /// after its own, and a field only counts as unknown after that.
    has_flattened: bool,
}

/// The text after `key` and a space in `oxlint_fields.txt`. It has a line per oxlint rule that takes options: the rule as
/// `oxlint_rule_key` writes it, a space, and the shape of its options. `generate-oxlint-fields.mjs` documents the notation.
/// An oxlint rule that isn't listed takes no options. Release builds embed the file compressed and inflate it on first use.
fn row(key: &[u8]) -> Option<&'static [u8]> {
    let table = bun_zstd::embed_compressed!(
        "src/lint/linter/config/oxlint_fields.txt",
        include_bytes!("oxlint_fields.txt")
    );
    let start = [b"\n", key, b" "].concat();
    let rest = table.get(strings::index_of(table, &start)? + start.len()..)?;
    rest.get(..strings::index_of_char_usize(rest, b'\n')?)
}

/// Returns `MaxLines` for `max-lines` and for `eslint/max-lines`.
fn in_pascal_case(key: &[u8]) -> Vec<u8> {
    let name = strings::last_index_of_char(key, b'/').map_or(key, |slash| &key[slash + 1..]);
    let mut out = Vec::with_capacity(name.len());
    for word in strings::split(name, b"-") {
        out.extend(word.first().map(u8::to_ascii_uppercase));
        out.extend_from_slice(word.get(1..).unwrap_or_default());
    }
    out
}

/// Parses the table's notation. See `generate-oxlint-fields.mjs`.
struct Reader<'r> {
    text: &'static [u8],
    at: usize,
    /// The expansion of `&` in a struct's name.
    rule: &'r [u8],
}

impl Reader<'_> {
    fn peek(&self) -> u8 {
        self.text.get(self.at).copied().unwrap_or_default()
    }

    fn next(&mut self) -> u8 {
        self.at += 1;
        self.text.get(self.at - 1).copied().unwrap_or_default()
    }

    /// Reads up to the first byte that's in `ends`.
    fn until(&mut self, ends: &[u8]) -> &'static [u8] {
        let rest = self.text.get(self.at..).unwrap_or_default();
        let len = strings::index_of_any(rest, ends).unwrap_or(rest.len());
        self.at += len;
        &rest[..len]
    }

    /// Reads the number before `end`.
    fn number(&mut self, end: &[u8]) -> f64 {
        f64::from(bun_core::fmt::parse_decimal::<u32>(self.until(end)).unwrap_or(0))
    }

    /// Reads `"text"`, if that's next. Quotes and backslashes are escaped with a backslash.
    fn quoted(&mut self) -> Option<Vec<u8>> {
        if self.peek() != b'"' {
            return None;
        }
        self.at += 1;
        let mut text = Vec::new();
        while self.at < self.text.len() {
            match self.next() {
                b'"' => break,
                b'\\' => text.push(self.next()),
                byte => text.push(byte),
            }
        }
        Some(text)
    }

    /// Reads types up to a `;`.
    fn list(&mut self) -> Vec<Type> {
        let mut all = Vec::new();
        while self.at < self.text.len() && self.peek() != b';' {
            all.push(self.ty());
        }
        self.at += 1;
        all
    }

    fn words(&mut self) -> Vec<&'static [u8]> {
        let inside = self.until(b">");
        self.at += 1;
        (strings::split(inside, b",").filter(|it| !it.is_empty())).collect()
    }

    fn structure(&mut self) -> Struct {
        let struct_name = self.until(b"~!^ )");
        let mut it = Struct {
            name: match struct_name.strip_prefix(b"&") {
                Some(rest) => [self.rule, rest].concat(),
                None => struct_name.to_vec(),
            },
            fields: Vec::new(),
            ignores_unknown_fields: false,
            has_no_defaults: false,
            has_flattened: false,
        };
        loop {
            match self.next() {
                b'~' => it.ignores_unknown_fields = true,
                b'!' => it.has_no_defaults = true,
                b'^' => it.has_flattened = true,
                b' ' => {
                    let mut field = Field {
                        name: self.until(b"!^+@$:"),
                        ty: Type::Any,
                        presence: Presence::Optional,
                        is_flattened: false,
                        is_needed_in_sequence: false,
                        alias_of: 0,
                    };
                    loop {
                        match self.next() {
                            b'!' => field.presence = Presence::Required,
                            b'^' => field.is_flattened = true,
                            b'+' => field.is_needed_in_sequence = true,
                            b'@' => field.alias_of -= 1,
                            b'$' => field.alias_of += 1,
                            _ => break,
                        }
                    }
                    field.ty = self.ty();
                    it.fields.push(field);
                }
                _ => return it,
            }
        }
    }

    fn ty(&mut self) -> Type {
        match self.next() {
            b'b' => Type::Bool,
            b'T' => Type::Only(true),
            b'F' => Type::Only(false),
            b'_' => Type::Null,
            b's' => Type::Str,
            b'c' => Type::Char,
            b'f' => Type::Float,
            b'n' => Type::Integer(usize::from(self.next().wrapping_sub(b'0'))),
            b'r' => {
                let before = self.quoted().unwrap_or_default();
                Type::Regex(before, self.quoted().unwrap_or_default())
            }
            b'?' => Type::Optional(Box::new(self.ty())),
            b'[' => {
                let item = Box::new(self.ty());
                self.at += 1;
                let expected = self.quoted().map(Expected::Custom);
                Type::Seq(item, expected.unwrap_or(Expected::Sequence))
            }
            b'{' => {
                let value = Box::new(self.ty());
                self.at += 1;
                Type::Map(value, self.quoted().map_or(Expected::Map, Expected::Custom))
            }
            b'<' => {
                let words = self.words();
                match self.quoted() {
                    Some(text) => Type::Words(words, text),
                    None => Type::Enum(words),
                }
            }
            b'(' => Type::Struct(self.structure()),
            b'#' => Type::Tuple(self.list()),
            b'|' => {
                let error = self.quoted().map(SerdeError::Custom).unwrap_or_else(|| {
                    let name = self.until(b" ");
                    self.at += 1;
                    SerdeError::NoVariantMatches(name)
                });
                Type::Untagged(error, self.list())
            }
            b'/' => Type::OneOf(self.list()),
            b'%' => Type::ByKind(self.quoted().unwrap_or_default(), self.list()),
            b'+' => {
                let first = Box::new(self.ty());
                Type::Both(first, Box::new(self.ty()))
            }
            b'R' => {
                let least = self.number(b",");
                self.at += 1;
                let greatest = self.number(b"\"");
                Type::Range(least, greatest, self.quoted().unwrap_or_default())
            }
            b'J' => Type::FunctionNames(self.quoted().unwrap_or_default()),
            b'Q' => Type::SortOrder,
            b'A' => Type::Severity,
            b'!' => {
                let text = self.quoted().unwrap_or_default();
                Type::NotTrue(text, Box::new(self.ty()))
            }
            // A type shared by several rows.
            b'=' => {
                let name = self.until(b";");
                self.at += 1;
                let shared = row(&[b"=", name].concat()).unwrap_or(b"*");
                let (text, at, rule) = (shared, 0, self.rule);
                Reader { text, at, rule }.ty()
            }
            _ => Type::Any,
        }
    }
}

/// True if serde_json stores it as an integer: it's written without a decimal point or an exponent, and fits in 64
/// bits.
pub(super) fn is_integer(value: f64) -> bool {
    value.fract() == 0.0
        && !(value == 0.0 && value.is_sign_negative())
        && (i64::MIN as f64..u64::MAX as f64).contains(&value)
}

/// Writes it the way serde_json prints it.
#[optimize(size)]
pub(super) fn write_number(out: &mut Vec<u8>, value: f64) {
    if is_integer(value) {
        let _ = match value < 0.0 {
            true => write!(out, "{}", value as i64),
            false => write!(out, "{}", value as u64),
        };
        return;
    }
    let scientific = format!("{value:e}");
    let (mantissa, exponent) =
        strings::split_once_char(scientific.as_bytes(), b'e').unwrap_or((b"0", b"0"));
    let is_small = exponent.starts_with(b"-");
    let digits = exponent.strip_prefix(b"-").unwrap_or(exponent);
    let size = bun_core::fmt::parse_decimal::<u32>(digits).unwrap_or(0);
    if (is_small && size <= 5) || (!is_small && size < 16) {
        let start = out.len();
        let _ = write!(out, "{value}");
        if !strings::contains_char(&out[start..], b'.') {
            out.extend_from_slice(b".0");
        }
        return;
    }
    let sign: &[u8] = if is_small { b"e-" } else { b"e+" };
    out.extend_from_slice(&[mantissa, sign, digits].concat());
}

/// `{:?}` for a `str`.
#[optimize(size)]
pub(super) fn write_debug(out: &mut Vec<u8>, text: &[u8]) {
    let _ = match std::str::from_utf8(text) {
        Ok(text) => write!(out, "{text:?}"),
        Err(_) => write!(out, "{:?}", bstr::BStr::new(text)),
    };
}

/// Writes a string the way serde_json prints it.
#[optimize(size)]
fn write_string(out: &mut Vec<u8>, text: &[u8]) {
    out.push(b'"');
    for &byte in text {
        match byte {
            b'"' => out.extend_from_slice(b"\\\""),
            b'\\' => out.extend_from_slice(b"\\\\"),
            0x08 => out.extend_from_slice(b"\\b"),
            0x0C => out.extend_from_slice(b"\\f"),
            b'\n' => out.extend_from_slice(b"\\n"),
            b'\r' => out.extend_from_slice(b"\\r"),
            b'\t' => out.extend_from_slice(b"\\t"),
            0..0x20 => _ = write!(out, "\\u{byte:04x}"),
            _ => out.push(byte),
        }
    }
    out.push(b'"');
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Layout {
    /// `serde_json::to_string`
    Compact,
    /// `serde_json::to_string_pretty`, with spaces for its line breaks.
    Pretty,
}

#[optimize(size)]
fn write_value(out: &mut Vec<u8>, value: &Json, layout: Layout) {
    if !bun_core::StackCheck::init().is_safe_to_recurse() {
        return;
    }
    let (open, comma, colon): (&[u8], &[u8], &[u8]) = match layout {
        Layout::Pretty => (b" ", b", ", b": "),
        Layout::Compact => (b"", b",", b":"),
    };
    match value {
        Json::Null => out.extend_from_slice(b"null"),
        Json::Bool(true) => out.extend_from_slice(b"true"),
        Json::Bool(false) => out.extend_from_slice(b"false"),
        Json::Number(it) => write_number(out, *it),
        Json::String(it) => write_string(out, it),
        Json::Array(items) if items.is_empty() => out.extend_from_slice(b"[]"),
        Json::Object(entries) if entries.is_empty() => out.extend_from_slice(b"{}"),
        Json::Array(items) => {
            out.push(b'[');
            for (at, item) in items.iter().enumerate() {
                out.extend_from_slice(if at == 0 { open } else { comma });
                write_value(out, item, layout);
            }
            out.extend_from_slice(open);
            out.push(b']');
        }
        Json::Object(entries) => {
            out.push(b'{');
            for (at, (key, item)) in entries.iter().enumerate() {
                out.extend_from_slice(if at == 0 { open } else { comma });
                write_string(out, key);
                out.extend_from_slice(colon);
                write_value(out, item, layout);
            }
            out.extend_from_slice(open);
            out.push(b'}');
        }
    }
}

/// `value` the way oxlint shows what it received: pretty-printed, then with every run of whitespace collapsed to one
/// space, even inside strings.
#[optimize(size)]
fn displayed_value(value: &Json) -> Vec<u8> {
    let mut printed = Vec::new();
    write_value(&mut printed, value, Layout::Pretty);
    let Ok(text) = std::str::from_utf8(&printed) else {
        return printed;
    };
    let words: Vec<&[u8]> = text.split_whitespace().map(str::as_bytes).collect();
    words.join(&b" "[..])
}

/// `value` as serde_json prints it on one line.
pub(super) fn compact(value: &Json) -> Vec<u8> {
    let mut printed = Vec::new();
    write_value(&mut printed, value, Layout::Compact);
    printed
}

/// serde's `Unexpected`, as serde_json prints it.
fn unexpected(value: &Json) -> Vec<u8> {
    let mut out = Vec::new();
    match value {
        Json::Null => out.extend_from_slice(b"null"),
        Json::Bool(it) => _ = write!(out, "boolean `{it}`"),
        Json::Number(it) => {
            out.extend_from_slice(match is_integer(*it) {
                true => b"integer `",
                false => b"floating point `",
            });
            write_number(&mut out, *it);
            out.push(b'`');
        }
        Json::String(it) => {
            out.extend_from_slice(b"string ");
            write_debug(&mut out, it);
        }
        Json::Array(_) => out.extend_from_slice(b"sequence"),
        Json::Object(_) => out.extend_from_slice(b"map"),
    }
    out
}

/// serde's `Expected`
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Expected {
    Boolean,
    Character,
    String,
    Float,
    /// The Rust type's name.
    Integer(&'static str),
    Unit,
    Sequence,
    Tuple,
    Map,
    SingleKey,
    StringOrMap,
    Struct(Vec<u8>),
    SeverityName,
    SeverityNumber,
    Global,
    Rules,
    Path,
    JestVersion,
    ReactVersion,
    /// What oxlint printed for the rule, from `oxlint_fields.txt`.
    Custom(Vec<u8>),
}

impl Expected {
    fn message(&self) -> Vec<u8> {
        let text: &[u8] = match self {
            Expected::Boolean => b"a boolean",
            Expected::Character => b"a character",
            Expected::String => b"a string",
            Expected::Float => b"f64",
            Expected::Integer(name) => name.as_bytes(),
            Expected::Unit => b"unit",
            Expected::Sequence => b"a sequence",
            Expected::Tuple => b"a tuple",
            Expected::Map => b"a map",
            Expected::SingleKey => b"map with a single key",
            Expected::StringOrMap => b"string or map",
            Expected::Struct(name) => &[b"struct ", &name[..]].concat(),
            Expected::SeverityName => b"`allow`, `off`, `warn`, `deny` or `error`",
            Expected::SeverityNumber => b"`0`, `1` or `2`",
            Expected::Global => b"'readonly', 'writable', 'off', or a boolean",
            Expected::Rules => b"Record<string, SeverityConf | [SeverityConf, ...any[]]>",
            Expected::Path => b"path string",
            Expected::JestVersion => b"Expected Jest version as a number or string",
            Expected::ReactVersion => br#"a version string like "18.2.0" or "17.0""#,
            Expected::Custom(text) => text,
        };
        text.to_vec()
    }
}

/// Why oxlint's deserializer rejects a value.
#[derive(Clone, Debug)]
pub enum SerdeError {
    InvalidType(Json, Expected),
    InvalidValue(Json, Expected),
    TooLong(usize),
    /// A sequence of `len` elements for the struct `name`, which has `count` fields.
    TooShort {
        len: usize,
        name: Vec<u8>,
        count: usize,
    },
    /// With the known ones.
    UnknownVariant(Vec<u8>, Vec<&'static [u8]>),
    /// With the known ones.
    UnknownField(Vec<u8>, Vec<&'static [u8]>),
    /// In a struct that another one is flattened into.
    UnusedField(Vec<u8>),
    DuplicateField(&'static [u8]),
    MissingField(&'static [u8]),
    /// With the untagged enum's name.
    NoVariantMatches(&'static [u8]),
    /// What oxlint printed for the rule, from `oxlint_fields.txt`.
    Custom(Vec<u8>),
    /// [`Type::Words`]
    UnknownWord {
        custom: Vec<u8>,
        word: Vec<u8>,
    },
    /// [`Type::FunctionNames`]
    InvalidFunctionName {
        custom: Vec<u8>,
        name: Vec<u8>,
        why: Vec<u8>,
    },
    /// [`rust_regex::syntax_error`]
    InvalidRegex(Vec<u8>),

    // A rule's options as a whole
    TakesNoOptions,
    InFirstOption(Box<SerdeError>, Json),
    InOptions(Box<SerdeError>, Json),
    InFirstElement(Box<SerdeError>),
    InSecondElement(Box<SerdeError>),
    NeitherElement,
    MoreThanTwoElements,

    // Rules that have their own checks
    SortOrderLength(usize),
    SortOrderRepeats,
    LogicalAssignmentShape,
    OptionsWithoutAlways,
    /// With the option's name.
    InNoUnusedVars(&'static str, Box<SerdeError>),
    NotOneOf(&'static [&'static [u8]], Vec<u8>),
    NotAString(Json),
    NotAStringOrObject(Json),
    NotABooleanOrString(Json),
    NoObjectOrProperty,
    AllowObjectsWithoutProperty,
    AllowObjectsWithObject,
    AllowPropertiesWithoutObject,
    AllowPropertiesWithProperty,

    // The rest of the config file
    UnknownPlugin(Vec<u8>),
    InvalidGlobal,
    /// [`shape::glob_error`]
    InvalidGlob(Vec<u8>),
    UnknownSeverityName(Vec<u8>),
    UnknownSeverityNumber(f64),
    NotASeverity(Json),
    EmptyRuleSetting,
    NotARuleSetting(Json),
    NegativeJestVersion(f64),
    InvalidJestVersion(Vec<u8>),
    EmptyReactVersion,
    InvalidReactMajor,
    InvalidReactMinor,
    InvalidReactPatch,
    LongReactVersion,
}

impl SerdeError {
    #[optimize(size)]
    pub(super) fn message(&self) -> Vec<u8> {
        use SerdeError::*;
        let digits = |it: &usize| it.to_string().into_bytes();
        let number = |it: &f64| compact(&Json::Number(*it));
        let debug = |text: &[u8]| {
            let mut out = Vec::new();
            write_debug(&mut out, text);
            out
        };
        let severity: &[u8] = b"Failed to parse rule severity, expected ";
        let parts: &[&[u8]] = match self {
            InvalidType(found, expected) => &[
                b"invalid type: ",
                &unexpected(found),
                b", expected ",
                &expected.message(),
            ],
            InvalidValue(found, expected) => &[
                b"invalid value: ",
                &unexpected(found),
                b", expected ",
                &expected.message(),
            ],
            TooLong(len) => &[
                b"invalid length ",
                &digits(len),
                b", expected fewer elements in array",
            ],
            TooShort { len, name, count } => &[
                b"invalid length ",
                &digits(len),
                b", expected struct ",
                name,
                b" with ",
                &digits(count),
                if *count == 1 { b" element" } else { b" elements" },
            ],
            UnknownVariant(name, known) => &[
                b"unknown variant `",
                name,
                b"`, ",
                &expected_one_of(known, "there are no variants"),
            ],
            UnknownField(key, known) => &[
                b"unknown field `",
                key,
                b"`, ",
                &expected_one_of(known, "there are no fields"),
            ],
            UnusedField(key) => &[b"unknown field `", key, b"`"],
            DuplicateField(name) => &[b"duplicate field `", name, b"`"],
            MissingField(name) => &[b"missing field `", name, b"`"],
            NoVariantMatches(name) => &[b"data did not match any variant of untagged enum ", name],
            Custom(text) => &[text],
            UnknownWord { custom, word } => &[&strings::replace_owned(custom, b"$", word)],
            InvalidFunctionName { custom, name, why } => {
                &[&strings::replace_owned(custom, b"$", name), why]
            }
            InvalidRegex(why) | InvalidGlob(why) => &[why],
            TakesNoOptions => &[b"This rule does not accept configuration options."],
            InFirstOption(why, first) => &[
                &why.message(),
                b"\n  received config: `",
                &displayed_value(first),
                b"`",
            ],
            InOptions(why, all) => &[&why.message(), b", received `", &displayed_value(all), b"`"],
            InFirstElement(why) => &[b"Error deserializing first tuple element: ", &why.message()],
            InSecondElement(why) => &[b"Error deserializing second tuple element: ", &why.message()],
            NeitherElement => {
                &[b"Expected configuration to match either the first or second tuple type"]
            }
            MoreThanTwoElements => &[b"Expected at most 2 elements in the configuration array"],
            SortOrderLength(len) => &[
                b"memberSyntaxSortOrder must contain exactly 4 kinds, got ",
                &digits(len),
            ],
            SortOrderRepeats => {
                &[b"memberSyntaxSortOrder must contain 4 unique kinds, but duplicates were found"]
            }
            LogicalAssignmentShape => {
                &[br#"expected [], ["always"], ["never"], or ["always", options]"#]
            }
            OptionsWithoutAlways => &[br#"options object is only valid with "always""#],
            InNoUnusedVars(name, why) => &[
                b"Invalid '",
                name.as_bytes(),
                b"' option for no-unused-vars: ",
                &why.message(),
            ],
            NotOneOf(known, text) => &[b"Expected  or ", &known.join(&b" or "[..]), b", got ", text],
            NotAString(it) => &[b"Expected a string, got ", &compact(it)],
            NotAStringOrObject(it) => &[b"Expected a string or an object, got ", &compact(it)],
            NotABooleanOrString(it) => &[b"Expected a boolean or string, got ", &compact(it)],
            NoObjectOrProperty => &[b"expected either `object` or `property`"],
            AllowObjectsWithoutProperty => &[b"`allowObjects` requires `property`"],
            AllowObjectsWithObject => &[b"`allowObjects` cannot be used with `object`"],
            AllowPropertiesWithoutObject => &[b"`allowProperties` requires `object`"],
            AllowPropertiesWithProperty => &[b"`allowProperties` cannot be used with `property`"],
            UnknownPlugin(name) => &[b"Unknown plugin: '", name, b"'."],
            InvalidGlobal => &[b"Invalid global value"],
            UnknownSeverityName(name) => &[
                severity,
                br#"one of "allow", "off", "deny", "error" or "warn", but got "#,
                &debug(name),
            ],
            UnknownSeverityNumber(it) if is_integer(*it) && *it < 0.0 => {
                &[severity, b"one of `0`, `1` or `2`, but got a negative number"]
            }
            UnknownSeverityNumber(it) => {
                &[severity, b"one of `0`, `1` or `2`, but got ", &number(it)]
            }
            NotASeverity(it) => {
                let mut text = [severity, b"a string or a number, but got "].concat();
                shape::write_debug_of_value(&mut text, it);
                return text;
            }
            EmptyRuleSetting => &[
                br#"Failed to rule value "[]" with error "Type should be `[SeverityConf, ...any[]`""#,
            ],
            NotARuleSetting(it) => &[
                b"Failed to rule value ",
                &debug(&compact(it)),
                b" with error \"Type should be `SeverityConf | [SeverityConf, ...any[]]`\"",
            ],
            NegativeJestVersion(it) => &[b"Jest version cannot be negative: ", &number(it)],
            InvalidJestVersion(text) => &[b"Invalid Jest version string: ", &debug(text)],
            EmptyReactVersion => &[b"version string cannot be empty for settings.react.version"],
            InvalidReactMajor => &[b"invalid major version in settings.react.version"],
            InvalidReactMinor => &[b"invalid minor version in settings.react.version"],
            InvalidReactPatch => &[b"invalid patch version in settings.react.version"],
            LongReactVersion => &[
                b"version string in settings.react.version has too many components, expected major.minor.patch",
            ],
        };
        parts.concat()
    }
}

pub(super) type Checked = Result<(), SerdeError>;

/// serde's `invalid_type`
pub(super) fn wrong_type(value: &Json, expected: Expected) -> SerdeError {
    // Of these, only the kind is shown.
    let found = match value {
        Json::Array(_) => Json::Array(Vec::new()),
        Json::Object(_) => Json::Object(Vec::new()),
        value => value.clone(),
    };
    SerdeError::InvalidType(found, expected)
}

pub(super) fn invalid_type(value: &Json, expected: Expected) -> Checked {
    Err(wrong_type(value, expected))
}

fn invalid_value(value: &Json, expected: Expected) -> Checked {
    Err(SerdeError::InvalidValue(value.clone(), expected))
}

/// serde's `OneOf`. `none` is the text for an empty list of names.
#[optimize(size)]
fn expected_one_of(names: &[&[u8]], none: &str) -> Vec<u8> {
    let names: Vec<Vec<u8>> = (names.iter().map(|it| [b"`", *it, b"`"].concat())).collect();
    match &names[..] {
        [] => none.as_bytes().to_vec(),
        [one] => [b"expected ", &one[..]].concat(),
        [one, other] => [b"expected ", &one[..], b" or ", other].concat(),
        all => [&b"expected one of "[..], &all.join(&b", "[..])].concat(),
    }
}

/// Checks the variant that `value` selects. `value` has to be a string, or a map with one key whose value is `null`.
fn check_enum(variants: &[&'static [u8]], value: &Json) -> Checked {
    let (name, content) = match value {
        Json::String(name) => (&name[..], None),
        Json::Object(entries) => match &entries[..] {
            [(name, content)] => (&name[..], Some(content)),
            _ => return invalid_value(&Json::Object(Vec::new()), Expected::SingleKey),
        },
        _ => return invalid_type(value, Expected::StringOrMap),
    };
    if !variants.contains(&name) {
        return Err(SerdeError::UnknownVariant(name.to_vec(), variants.to_vec()));
    }
    match content {
        None | Some(Json::Null) => Ok(()),
        Some(content) => invalid_type(content, Expected::Unit),
    }
}

fn check_struct(it: &Struct, value: &Json) -> Checked {
    let entries = match value {
        // A sequence is read field by field.
        Json::Array(items) if !it.has_flattened => {
            let own = || it.fields.iter().filter(|field| field.alias_of == 0);
            for (at, field) in own().enumerate() {
                match items.get(at) {
                    Some(item) => check(&field.ty, item)?,
                    None if it.has_no_defaults || field.is_needed_in_sequence => {
                        return Err(SerdeError::TooShort {
                            len: at,
                            name: it.name.clone(),
                            count: own().count(),
                        });
                    }
                    None => {}
                }
            }
            return match items.len() > own().count() {
                true => Err(SerdeError::TooLong(items.len())),
                false => Ok(()),
            };
        }
        Json::Object(entries) => entries,
        _ => return invalid_type(value, Expected::Struct(it.name.clone())),
    };
    let place_of = |key: &[u8]| it.fields.iter().position(|field| field.name == key);
    let mut seen: Vec<usize> = Vec::new();
    for is_flattened in [false, true] {
        for (key, item) in entries {
            let Some(at) = place_of(key) else {
                if it.ignores_unknown_fields || it.has_flattened {
                    continue;
                }
                let names = it.fields.iter().map(|field| field.name).collect();
                return Err(SerdeError::UnknownField(key.clone(), names));
            };
            let field = &it.fields[at];
            if field.is_flattened != is_flattened {
                continue;
            }
            let at = at.saturating_add_signed(field.alias_of);
            if seen.contains(&at) {
                let name = it.fields.get(at).map_or(field.name, |field| field.name);
                return Err(SerdeError::DuplicateField(name));
            }
            seen.push(at);
            check(&field.ty, item)?;
        }
        if !it.has_flattened {
            break;
        }
    }
    if it.has_flattened
        && !it.ignores_unknown_fields
        && let Some((key, _)) = entries.iter().find(|entry| place_of(&entry.0).is_none())
    {
        return Err(SerdeError::UnusedField(key.clone()));
    }
    let mut fields = it.fields.iter().enumerate();
    match fields.find(|(at, field)| field.presence == Presence::Required && !seen.contains(at)) {
        Some((_, field)) => Err(SerdeError::MissingField(field.name)),
        None => Ok(()),
    }
}

const SORT_ORDER: [&[u8]; 4] = [b"none", b"all", b"multiple", b"single"];

fn check_sort_order(value: &Json) -> Checked {
    let Json::Array(items) = value else {
        return invalid_type(value, Expected::Sequence);
    };
    items
        .iter()
        .try_for_each(|it| check_enum(&SORT_ORDER, it))?;
    if items.len() != SORT_ORDER.len() {
        return Err(SerdeError::SortOrderLength(items.len()));
    }
    let name_of = |it: &Json| match it {
        Json::Object(entries) => entries.first().map(|it| it.0.clone()),
        it => it.as_str().map(<[u8]>::to_vec),
    };
    let is_listed = |name: &[u8]| items.iter().any(|it| name_of(it).as_deref() == Some(name));
    match SORT_ORDER.iter().all(|name| is_listed(name)) {
        true => Ok(()),
        false => Err(SerdeError::SortOrderRepeats),
    }
}

/// oxlint's `convert_pattern`: `a.*.b*` is `a`, any name, and a name that starts with `b`. `**` matches any number of
/// names.
fn pattern_of_function_name(name: &[u8]) -> Vec<u8> {
    let parts: Vec<Vec<u8>> = strings::split(name, b".")
        .map(|part| match part {
            b"**" => br"[a-z\d\.]*".to_vec(),
            part => strings::replace_owned(part, b"*", br"[a-z\d]*"),
        })
        .collect();
    [&b"(?ui)^"[..], &parts.join(&br"\."[..]), br"(\.|$)"].concat()
}

/// Returns serde's error if `value` isn't a `ty`.
fn check(ty: &Type, value: &Json) -> Checked {
    let matches_type = |ty: &Type| check(ty, value).is_ok();
    match (ty, value) {
        (Type::Any, _)
        | (Type::Bool, Json::Bool(_))
        | (Type::Null | Type::Optional(_), Json::Null)
        | (Type::Str, Json::String(_))
        | (Type::Float, Json::Number(_)) => Ok(()),
        (Type::Bool, _) => invalid_type(value, Expected::Boolean),
        (Type::Null, _) => invalid_type(value, Expected::Unit),
        (Type::Float, _) => invalid_type(value, Expected::Float),
        (Type::Only(wanted), _) => match value.as_bool() == Some(*wanted) {
            true => Ok(()),
            false => invalid_type(value, Expected::Boolean),
        },
        (Type::Char, Json::String(text)) => {
            if std::str::from_utf8(text).is_ok_and(|it| it.chars().count() == 1) {
                return Ok(());
            }
            invalid_value(value, Expected::Character)
        }
        (Type::Char, _) => invalid_type(value, Expected::Character),
        (Type::Integer(at), _) => {
            let (name, least, greatest) = INTEGERS.get(*at).copied().unwrap_or(INTEGERS[3]);
            match value {
                Json::Number(it) if is_integer(*it) && (least..=greatest).contains(it) => Ok(()),
                Json::Number(it) if is_integer(*it) => {
                    invalid_value(value, Expected::Integer(name))
                }
                _ => invalid_type(value, Expected::Integer(name)),
            }
        }
        (Type::Regex(prefix, suffix), Json::String(pattern_text)) => {
            let pattern = [&prefix[..], pattern_text, suffix].concat();
            let why = rust_regex::syntax_error(&pattern);
            why.map(SerdeError::InvalidRegex).map_or(Ok(()), Err)
        }
        (Type::Words(words, text), Json::String(word)) => match words.contains(&&word[..]) {
            true => Ok(()),
            false => Err(SerdeError::UnknownWord {
                custom: text.clone(),
                word: word.clone(),
            }),
        },
        (Type::Str | Type::Regex(..) | Type::Words(..), _) => invalid_type(value, Expected::String),
        (Type::Optional(inner), _) => check(inner, value),
        (Type::Seq(item, _), Json::Array(items)) => items.iter().try_for_each(|it| check(item, it)),
        (Type::Map(item, _), Json::Object(entries)) => {
            entries.iter().try_for_each(|it| check(item, &it.1))
        }
        (Type::Seq(_, expected) | Type::Map(_, expected), _) => {
            invalid_type(value, expected.clone())
        }
        (Type::Enum(variants), _) => check_enum(variants, value),
        (Type::Struct(it), _) => check_struct(it, value),
        (Type::Tuple(types), Json::Array(items)) => {
            (types.iter().zip(items)).try_for_each(|(ty, item)| check(ty, item))?;
            match items.len() > types.len() {
                true => Err(SerdeError::TooLong(items.len())),
                false => Ok(()),
            }
        }
        (Type::Tuple(_), _) => invalid_type(value, Expected::Tuple),
        (Type::Untagged(error, variants), _) => match variants.iter().any(matches_type) {
            true => Ok(()),
            false => Err(error.clone()),
        },
        (Type::OneOf(types), _) => {
            let mut last = Ok(());
            for ty in types {
                last = check(ty, value);
                if last.is_ok() {
                    break;
                }
            }
            last
        }
        (Type::ByKind(text, types), _) => {
            for ty in types {
                match ty {
                    Type::Struct(_) if matches!(value, Json::Object(_)) => return check(ty, value),
                    Type::Struct(_) => {}
                    ty if matches_type(ty) => return Ok(()),
                    _ => {}
                }
            }
            Err(SerdeError::Custom(text.clone()))
        }
        (Type::SortOrder, _) => check_sort_order(value),
        (Type::Severity, Json::String(it)) => {
            if matches!(&it[..], b"allow" | b"off" | b"warn" | b"deny" | b"error") {
                return Ok(());
            }
            invalid_value(value, Expected::SeverityName)
        }
        (Type::Severity, Json::Number(it)) if is_integer(*it) && *it >= 0.0 => {
            if *it <= 2.0 {
                return Ok(());
            }
            invalid_value(value, Expected::SeverityNumber)
        }
        (Type::Severity, _) => Err(SerdeError::NoVariantMatches(b"Repr")),
        (Type::Both(first, second), _) => check(first, value).and_then(|()| check(second, value)),
        (Type::Range(least, greatest, text), Json::Number(it))
            if !(*least..=*greatest).contains(it) =>
        {
            Err(SerdeError::Custom(text.clone()))
        }
        (Type::FunctionNames(text), Json::Array(items)) => (items.iter().filter_map(Json::as_str))
            .try_for_each(|name| {
                let why = rust_regex::syntax_error(&pattern_of_function_name(name));
                why.map_or(Ok(()), |why| {
                    let (custom, name) = (text.clone(), name.to_vec());
                    Err(SerdeError::InvalidFunctionName { custom, name, why })
                })
            }),
        (Type::Range(..) | Type::FunctionNames(_), _) => Ok(()),
        (Type::NotTrue(text, inner), _) => {
            check(inner, value)?;
            match value {
                Json::Bool(true) => Err(SerdeError::Custom(text.clone())),
                _ => Ok(()),
            }
        }
    }
}

/// Returns serde's error if `value` doesn't match `notation`, which is written like a type in the table.
pub(super) fn check_as(notation: &'static [u8], value: &Json) -> Checked {
    let (text, at, rule) = (notation, 0, &b""[..]);
    check(&Reader { text, at, rule }.ty(), value)
}

/// `logical-assignment-operators` checks the shape of its options itself.
fn check_logical_assignment_operators(options: &[Json]) -> Checked {
    let (mode, more) = match options {
        [mode @ Json::String(_)] => (mode, None),
        [mode @ Json::String(_), more @ Json::Object(_)] => (mode, Some(more)),
        _ => return Err(SerdeError::LogicalAssignmentShape),
    };
    check_enum(&[b"always", b"never"], mode)?;
    match more {
        None => Ok(()),
        Some(_) if mode.as_str() == Some(b"never") => Err(SerdeError::OptionsWithoutAlways),
        Some(more) => check_as(b"(L enforceForIfStatements:b)", more),
    }
}

/// `no-unused-vars` reads its options by hand, in this order.
fn check_no_unused_vars(option: &Json) -> Checked {
    type Words = &'static [&'static [u8]];
    let invalid_option = |name, why| Err(SerdeError::InNoUnusedVars(name, Box::new(why)));
    let word = |name, value: &Json, known: Words, takes_booleans: bool| match value {
        Json::String(text) if known.contains(&&text[..]) => Ok(()),
        Json::String(text) => invalid_option(name, SerdeError::NotOneOf(known, text.clone())),
        Json::Bool(_) if takes_booleans => Ok(()),
        other => invalid_option(name, SerdeError::NotAString(other.clone())),
    };
    let vars: Words = &[b"all", b"local"];
    match option {
        Json::Null => return Ok(()),
        Json::String(_) => return word("vars", option, vars, false),
        Json::Object(_) => {}
        other => return invalid_option("vars", SerdeError::NotAStringOrObject(other.clone())),
    }
    let steps: [(&str, Words, bool); 7] = [
        ("vars", vars, false),
        ("varsIgnorePattern", &[], false),
        ("args", &[b"after-used", b"all", b"none"], false),
        ("argsIgnorePattern", &[], false),
        ("caughtErrors", &[b"all", b"none"], true),
        ("caughtErrorsIgnorePattern", &[], false),
        ("destructuredArrayIgnorePattern", &[], false),
    ];
    for (name, known, takes_booleans) in steps {
        match (option.get(name.as_bytes()), known) {
            (None, _) => {}
            (Some(value), []) => {
                if let Some(why) = value.as_str().and_then(rust_regex::syntax_error) {
                    return invalid_option(name, SerdeError::InvalidRegex(why));
                }
            }
            (Some(value), known) => word(name, value, known, takes_booleans)?,
        }
    }
    let fixes: Words = &[b"off", b"suggestion", b"fix", b"safe-fix"];
    for name in ["fix.imports", "fix.variables"] {
        let key = name.as_bytes().get(4..).unwrap_or_default();
        match option.get(b"fix").and_then(|it| it.get(key)) {
            None => {}
            Some(value @ Json::String(_)) => word(name, value, fixes, false)?,
            Some(other) => {
                return invalid_option(name, SerdeError::NotABooleanOrString(other.clone()));
            }
        }
    }
    Ok(())
}

/// The extra checks that `no-restricted-properties` runs on an entry after deserializing it.
fn check_restricted_property(entry: &Json) -> Checked {
    const NAMES: [&[u8]; 5] = [
        b"object",
        b"property",
        b"message",
        b"allowObjects",
        b"allowProperties",
    ];
    let has = |at: usize| {
        let value = match entry {
            Json::Array(items) => items.get(at),
            _ => entry.get(NAMES[at]),
        };
        value.is_some_and(|it| *it != Json::Null)
    };
    let (object, property, allow_objects, allow_properties) = (has(0), has(1), has(3), has(4));
    Err(match (object, property) {
        (false, false) => SerdeError::NoObjectOrProperty,
        (true, false) if allow_objects => SerdeError::AllowObjectsWithoutProperty,
        (true, true) if allow_objects => SerdeError::AllowObjectsWithObject,
        (false, true) if allow_properties => SerdeError::AllowPropertiesWithoutObject,
        (true, true) if allow_properties => SerdeError::AllowPropertiesWithProperty,
        _ => return Ok(()),
    })
}

/// oxlint's error for the `options` of the rule that `oxlint_rule_key` writes as `key`. `None` if it accepts them.
pub(super) fn options_error(key: &[u8], options: &[Json]) -> Option<SerdeError> {
    let first = options.first()?;
    let Some((&how, text)) = row(key).and_then(<[u8]>::split_first) else {
        return Some(SerdeError::TakesNoOptions);
    };
    let rule = in_pascal_case(key);
    let (at, rule) = (0, &rule[..]);
    let ty = Reader { text, at, rule }.ty();
    let all = || Json::Array(options.to_vec());
    let checked = match how {
        // The first option.
        b'f' | b'F' => check(&ty, first),
        // The second.
        b'S' => options.get(1).map_or(Ok(()), |it| check(&ty, it)),
        // All of them.
        b'w' | b'W' => check(&ty, &all()),
        b'P' => {
            let Type::Seq(item, _) = &ty else {
                return None;
            };
            let mut entries = options.iter();
            entries.try_for_each(|it| check(item, it).and_then(|()| check_restricted_property(it)))
        }
        // One of two, or both.
        b'E' => {
            let Type::Tuple(types) = &ty else {
                return None;
            };
            let [one, other] = &types[..] else {
                return None;
            };
            let in_first = |why| SerdeError::InFirstElement(Box::new(why));
            let in_second = |why| SerdeError::InSecondElement(Box::new(why));
            match options {
                [only] if check(one, only).is_ok() || check(other, only).is_ok() => Ok(()),
                [_] => Err(SerdeError::NeitherElement),
                [first, second] => (check(one, first).map_err(in_first))
                    .and_then(|()| check(other, second).map_err(in_second)),
                _ => Err(SerdeError::MoreThanTwoElements),
            }
        }
        b'L' => check_logical_assignment_operators(options),
        b'U' => check_no_unused_vars(first),
        _ => return None,
    };
    let why = checked.err()?;
    Some(match how {
        b'f' => SerdeError::InFirstOption(Box::new(why), first.clone()),
        b'w' | b'L' => SerdeError::InOptions(Box::new(why), all()),
        _ => why,
    })
}
