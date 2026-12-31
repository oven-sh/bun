//! `@eslint-community/regexpp`'s `RegExpValidator`: the regular expression grammar, the syntax
//! errors with regexpp's messages, and a [`Handler`] that gets a callback for everything that's
//! parsed.
//!
//! A [`SyntaxError`] also carries `oxc_regular_expression`'s diagnostic for the pattern, for
//! oxlint's `no-invalid-regexp`.

use super::ast::{
    EdgeKind, EscapeSet, Flags, INFINITY, LookaroundKind, ModifierFlags, Reference, UnicodeProperty,
};
use super::{unicode, wtf8};
use bun_core::strings;
use rustc_hash::FxHashMap;
use std::borrow::Cow;

/// `RegExpValidator`'s and `RegExpParser`'s options.
#[derive(Copy, Clone, Debug)]
pub struct Options {
    /// Disables Annex B syntax.
    pub strict: bool,
    /// 5, or 2015 to 2025.
    pub ecma_version: u32,
    /// V8 and JavaScriptCore know `\p{WSpace}` and not `\p{Script=Hrkt}`. With regexpp it's the other way round.
    follows_engines: bool,
}

impl Default for Options {
    fn default() -> Self {
        Options::ecma_version(2025)
    }
}

impl Options {
    pub fn ecma_version(ecma_version: u32) -> Self {
        Options {
            strict: false,
            ecma_version,
            follows_engines: false,
        }
    }

    /// What `new RegExp()` accepts.
    pub(crate) fn of_engines() -> Self {
        Options {
            follows_engines: true,
            ..Options::default()
        }
    }
}

/// The flags that change how a pattern is parsed.
#[derive(Copy, Clone, Default, Debug)]
pub struct Mode {
    /// The `u` flag.
    pub unicode: bool,
    /// The `v` flag.
    pub unicode_sets: bool,
}

impl Mode {
    /// `{ unicode: flags.includes("u"), unicodeSets: flags.includes("v") }`
    pub fn from_flags(flags: &[u8]) -> Self {
        Mode {
            unicode: strings::contains_char(flags, b'u'),
            unicode_sets: strings::contains_char(flags, b'v'),
        }
    }
}

/// regexpp's `RegExpSyntaxError`.
#[derive(Clone, Debug)]
pub struct SyntaxError {
    /// `Invalid regular expression: /(/: Unterminated group`
    pub message: String,
    /// Location of the error, as a byte offset into the source.
    pub offset: u32,
    /// regexpp's `index`: the same location as an index into the source's UTF-16 form.
    pub index: u32,
    /// `None` if `oxc_regular_expression` accepts what's rejected here.
    pub oxc: Option<Oxc>,
    /// The syntax is right, so V8 may accept the pattern.
    pub(crate) is_unsupported: bool,
    reason: u32,
}

/// An `oxc_regular_expression` diagnostic, as of oxlint 1.87.
#[derive(Clone, Debug)]
pub struct Oxc {
    /// Without `Invalid regular expression: `.
    pub message: Cow<'static, str>,
    pub help: Cow<'static, str>,
    /// The range it marks, as byte offsets into the source.
    pub start: u32,
    pub end: u32,
    /// A second range it marks.
    pub also: Option<(u32, u32)>,
}

/// An [`Oxc`]'s message and help.
type OxcText = (&'static str, &'static str);

impl Oxc {
    fn new(oxc_text: OxcText, start: usize, end: usize) -> Oxc {
        Oxc {
            message: Cow::Borrowed(oxc_text.0),
            help: Cow::Borrowed(oxc_text.1),
            start: start as u32,
            end: end as u32,
            also: None,
        }
    }
}

mod oxc_text {
    use super::OxcText;

    const CLOSE_IT: &str = "Add the missing closing delimiter";
    const NOTHING_TO_REPEAT: &str =
        "Quantifiers must follow an expression. To match literally, escape it with `\\`";
    const OUT_OF_ORDER: &str = "In a character range `[a-z]`, the first character must have a smaller code point than the second";
    const ESCAPE_IT: &str = "Escape this character with `\\` or remove it";
    const PROPERTY: &str = "Check the property name spelling or use a valid Unicode property";

    pub(super) const DUPLICATED_NAMES: OxcText = (
        "Duplicated capturing group names",
        "Duplicate names must be in different alternatives",
    );
    pub(super) const INCOMPLETE: OxcText = (
        "Could not parse the entire pattern",
        "Check for unbalanced brackets or invalid escape sequences",
    );
    pub(super) const LONE_QUANTIFIER: OxcText = (
        "Lone quantifier found, expected with `Atom`",
        NOTHING_TO_REPEAT,
    );
    pub(super) const INVALID_BRACED_QUANTIFIER: OxcText =
        ("Invalid braced quantifier", NOTHING_TO_REPEAT);
    pub(super) const CAPTURING_GROUP: OxcText = ("Unterminated capturing group", CLOSE_IT);
    pub(super) const IGNORE_GROUP: OxcText = ("Unterminated ignore group", CLOSE_IT);
    pub(super) const LOOKAROUND: OxcText = ("Unterminated lookaround assertion", CLOSE_IT);
    pub(super) const CLASS: OxcText = ("Unterminated character class", CLOSE_IT);
    pub(super) const NESTED_CLASS: OxcText = ("Unterminated nested class", CLOSE_IT);
    pub(super) const STRING_DISJUNCTION: OxcText =
        ("Unterminated class string disjunction", CLOSE_IT);
    pub(super) const PROPERTY_ESCAPE: OxcText = ("Unterminated unicode property escape", CLOSE_IT);
    pub(super) const GROUP_NAME: OxcText = ("Unterminated capturing group name", CLOSE_IT);
    pub(super) const EXTENDED_ATOM_ESCAPE: OxcText = (
        "Invalid extended atom escape",
        "Use a valid escape sequence or remove the backslash",
    );
    pub(super) const INDEXED_REFERENCE: &str = "Invalid indexed reference";
    pub(super) const EMPTY_GROUP_SPECIFIER: OxcText = (
        "Group specifier is empty",
        "Provide a name for the capturing group: `(?<name>...)`",
    );
    pub(super) const NAMED_REFERENCE: &str = "Invalid named reference";
    pub(super) const NEGATED_PROPERTY_OF_STRINGS: &str = "Negated character classes cannot contain properties that match string related unicode properties";
    pub(super) const NEGATED_CLASS_WITH_STRINGS: OxcText = (
        "Invalid character class with strings unicode property",
        "Properties that match string related unicode properties require the `v` flag",
    );
    pub(super) const NEGATED_NESTED_CLASS_WITH_STRINGS: OxcText = (
        "Invalid class operands inside of character class contents",
        "Negated character classes cannot contain string related unicode properties",
    );
    pub(super) const ATOM_RANGE_OUT_OF_ORDER: OxcText =
        ("Character class atom range out of order", OUT_OF_ORDER);
    pub(super) const SET_RANGE_OUT_OF_ORDER: OxcText =
        ("Character class set range out of order", OUT_OF_ORDER);
    pub(super) const RANGE_TO_DASH: OxcText = (
        "Character class range out of order",
        "If you meant to use set subtraction `--`, enable the `v` flag",
    );
    pub(super) const RANGE_OF_SETS: OxcText = (
        "Character class range with invalid atom",
        "Character class ranges must use single characters, not character classes or escape sequences like `\\d`",
    );
    pub(super) const CLASS_ATOM: OxcText = (
        "Invalid class atom",
        "This character or escape sequence is not valid inside a character class",
    );
    pub(super) const EMPTY_CLASS_SET_EXPRESSION: OxcText = (
        "Expected nonempty class set expression",
        "Add characters or properties to the class set expression",
    );
    pub(super) const THIRD_AMPERSAND: OxcText = (
        "Unexpected `&` inside of class intersection",
        "A third `&` is not allowed after `&&`. Did you mean `[a&&[b]]`?",
    );
    pub(super) const IN_INTERSECTION: OxcText = (
        "Unexpected character inside of class intersection",
        ESCAPE_IT,
    );
    pub(super) const IN_SUBTRACTION: OxcText = (
        "Unexpected character inside of class subtraction",
        ESCAPE_IT,
    );
    pub(super) const BRACED_OUT_OF_ORDER: OxcText = (
        "Numbers out of order in braced quantifier",
        "In `{n,m}`, the minimum `n` must be less than or equal to the maximum `m`",
    );
    pub(super) const PROPERTY_NAME: OxcText = ("Invalid unicode property name", PROPERTY);
    pub(super) const PROPERTY_NAME_OR_VALUE: OxcText =
        ("Invalid unicode property name and/or value", PROPERTY);
    pub(super) const PROPERTY_OF_STRINGS: &str = "Enable `UnicodeSetsMode` to use this property";
    pub(super) const UNICODE_ESCAPE: OxcText = (
        "Invalid unicode escape sequence",
        "Use `\\uXXXX` or `\\u{XXXXX}` format for unicode escapes",
    );
    pub(super) const SURROGATE_PAIR: OxcText = (
        "Invalid surrogate pair",
        "A high surrogate (0xD800-0xDBFF) must be followed by a low surrogate (0xDC00-0xDFFF)",
    );
    pub(super) const DUPLICATED_MODIFIER: OxcText =
        ("Duplicated modifier", "Each modifier can only appear once");
    pub(super) const MODIFIER_ON_AND_OFF: OxcText = (
        "Invalid modifiers",
        "A modifier cannot be both enabled and disabled",
    );
    pub(super) const EMPTY_MODIFIERS: OxcText = (
        "Empty modifiers",
        "Use `(?:...)` for non-capturing groups or add modifiers",
    );
    pub(super) const UNKNOWN_MODIFIERS: OxcText =
        ("Unknown modifiers", "Valid modifiers are: i, m, s");
}

impl SyntaxError {
    /// The message without the regular expression: `Unterminated group`.
    pub(crate) fn reason(&self) -> &str {
        self.message.get(self.reason as usize..).unwrap_or_default()
    }

    pub(super) fn unsupported(reason: &str) -> SyntaxError {
        let mut message = String::from("Invalid regular expression: ");
        let start = message.len() as u32;
        message.push_str(reason);
        SyntaxError {
            message,
            offset: 0,
            index: 0,
            oxc: None,
            is_unsupported: true,
            reason: start,
        }
    }
}

impl std::fmt::Display for SyntaxError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for SyntaxError {}

/// The callbacks in `RegExpValidator`'s options, with the same names and arguments. `start` and
/// `end` are byte offsets.
///
/// Without the `u` and `v` flags, a pattern with named groups is parsed twice, so
/// [`on_pattern_enter`](Handler::on_pattern_enter) is called a second time. If the pattern has a
/// syntax error, everything before the error has already been reported.
#[allow(unused_variables)]
pub trait Handler {
    fn on_literal_enter(&mut self, start: u32) {}
    fn on_literal_leave(&mut self, start: u32, end: u32) {}
    fn on_regexp_flags(&mut self, start: u32, end: u32, flags: Flags) {}
    fn on_pattern_enter(&mut self, start: u32) {}
    fn on_pattern_leave(&mut self, start: u32, end: u32) {}
    fn on_disjunction_enter(&mut self, start: u32) {}
    fn on_disjunction_leave(&mut self, start: u32, end: u32) {}
    fn on_alternative_enter(&mut self, start: u32, index: u32) {}
    fn on_alternative_leave(&mut self, start: u32, end: u32, index: u32) {}
    fn on_group_enter(&mut self, start: u32) {}
    fn on_group_leave(&mut self, start: u32, end: u32) {}
    fn on_modifiers_enter(&mut self, start: u32) {}
    fn on_modifiers_leave(&mut self, start: u32, end: u32) {}
    fn on_add_modifiers(&mut self, start: u32, end: u32, flags: ModifierFlags) {}
    fn on_remove_modifiers(&mut self, start: u32, end: u32, flags: ModifierFlags) {}
    fn on_capturing_group_enter(&mut self, start: u32, name: Option<&[u8]>) {}
    fn on_capturing_group_leave(&mut self, start: u32, end: u32, name: Option<&[u8]>) {}
    /// `max` is [`INFINITY`] if there's no upper bound.
    fn on_quantifier(&mut self, start: u32, end: u32, min: u32, max: u32, greedy: bool) {}
    fn on_lookaround_assertion_enter(&mut self, start: u32, kind: LookaroundKind, negate: bool) {}
    fn on_lookaround_assertion_leave(
        &mut self,
        start: u32,
        end: u32,
        kind: LookaroundKind,
        negate: bool,
    ) {
    }
    fn on_edge_assertion(&mut self, start: u32, end: u32, kind: EdgeKind) {}
    fn on_word_boundary_assertion(&mut self, start: u32, end: u32, negate: bool) {}
    fn on_any_character_set(&mut self, start: u32, end: u32) {}
    fn on_escape_character_set(&mut self, start: u32, end: u32, set: EscapeSet, negate: bool) {}
    fn on_unicode_property_character_set(
        &mut self,
        start: u32,
        end: u32,
        property: UnicodeProperty<'_>,
    ) {
    }
    fn on_character(&mut self, start: u32, end: u32, value: u32) {}
    fn on_backreference(&mut self, start: u32, end: u32, reference: Reference<'_>) {}
    fn on_character_class_enter(&mut self, start: u32, negate: bool, unicode_sets: bool) {}
    fn on_character_class_leave(&mut self, start: u32, end: u32, negate: bool) {}
    fn on_character_class_range(&mut self, start: u32, end: u32, min: u32, max: u32) {}
    fn on_class_intersection(&mut self, start: u32, end: u32) {}
    fn on_class_subtraction(&mut self, start: u32, end: u32) {}
    fn on_class_string_disjunction_enter(&mut self, start: u32) {}
    fn on_class_string_disjunction_leave(&mut self, start: u32, end: u32) {}
    fn on_string_alternative_enter(&mut self, start: u32, index: u32) {}
    fn on_string_alternative_leave(&mut self, start: u32, end: u32, index: u32) {}
}

/// A [`Handler`] that ignores everything.
pub struct Ignore;

impl Handler for Ignore {}

/// `new RegExpValidator({ ...options, ...handler }).validateLiteral(source)`
pub fn validate_literal(
    source: &[u8],
    options: Options,
    handler: &mut dyn Handler,
) -> Result<(), SyntaxError> {
    let mut validator = Validator::new(source, SourceKind::Literal, options, handler);
    let result = validator
        .check_size()
        .and_then(|()| validator.validate_literal());
    validator.finish(result)
}

/// `new RegExpValidator({ ...options, ...handler }).validatePattern(source, 0, source.length, mode)`
pub fn validate_pattern(
    source: &[u8],
    mode: Mode,
    options: Options,
    handler: &mut dyn Handler,
) -> Result<(), SyntaxError> {
    let mut validator = Validator::new(source, SourceKind::Pattern, options, handler);
    let result = validator
        .check_size()
        .and_then(|()| validator.validate_pattern(0, source.len(), mode));
    validator.finish(result)
}

/// `new RegExpValidator({ ...options, ...handler }).validateFlags(source)`
pub fn validate_flags(
    source: &[u8],
    options: Options,
    handler: &mut dyn Handler,
) -> Result<(), SyntaxError> {
    let mut validator = Validator::new(source, SourceKind::Flags, options, handler);
    let result = validator
        .check_size()
        .and_then(|()| validator.validate_flags(0, source.len()));
    validator.finish(result)
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum SourceKind {
    Flags,
    Literal,
    Pattern,
}

/// The error is in `Validator::error`.
struct Raised;

type Consumed<T = bool> = Result<T, Raised>;

const EOF: i32 = -1;

/// A disjunction being parsed. It's used to tell whether two groups with the same name can both
/// participate in a match: they can't if they're in different alternatives of it.
#[derive(Copy, Clone)]
struct Disjunction {
    /// Number of named groups before it, and before its current alternative.
    groups_before: u32,
    groups_before_alternative: u32,
}

#[derive(Copy, Clone)]
struct GroupName {
    start: u32,
    len: u32,
    /// Its range in the source.
    name_range: (u32, u32),
}

/// The name in a `\k<name>`, and the range of the whole `\k<name>`.
#[derive(Copy, Clone)]
struct BackreferenceName {
    start: u32,
    len: u32,
    reference_range: (u32, u32),
}

/// Above this many names, lookups use a map.
const FEW_NAMES: usize = 16;

/// `{ mayContainStrings }`
#[derive(Copy, Clone, Default)]
struct SetResult {
    may_contain_strings: bool,
    /// oxc's message if something follows class contents built with `&&` or `--`.
    after_operation: Option<OxcText>,
}

impl SetResult {
    fn new(may_contain_strings: bool) -> SetResult {
        SetResult {
            may_contain_strings,
            after_operation: None,
        }
    }
}

/// Which of the `u` and `v` flags the pattern is parsed with.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Unicode {
    Neither,
    U,
    V,
}

struct Validator<'s, 'h> {
    source: &'s [u8],
    kind: SourceKind,
    options: Options,
    handler: &'h mut dyn Handler,
    error: Option<SyntaxError>,

    // The reader.
    start: usize,
    end: usize,
    index: usize,
    cp: i32,
    width: usize,

    unicode: Unicode,
    n_flag: bool,
    last_int_value: i32,
    last_number: f64,
    last_range: (f64, f64),
    last_str_value: Vec<u8>,
    last_assertion_is_quantifiable: bool,
    num_capturing_parens: i32,

    /// Outermost first.
    disjunctions: Vec<Disjunction>,
    names: Vec<u8>,
    group_names: Vec<GroupName>,
    /// The last group with each name, as an index into `group_names`. Only filled with more than `FEW_NAMES` groups.
    last_group_of_name: FxHashMap<Box<[u8]>, u32>,
    backreference_names: Vec<BackreferenceName>,
}

fn is_class(unterminated: OxcText) -> bool {
    [oxc_text::CLASS.0, oxc_text::NESTED_CLASS.0].contains(&unterminated.0)
}

fn is_syntax_character(cp: i32) -> bool {
    matches!(
        u8::try_from(cp),
        Ok(b'^'
            | b'$'
            | b'\\'
            | b'.'
            | b'*'
            | b'+'
            | b'?'
            | b'('
            | b')'
            | b'['
            | b']'
            | b'{'
            | b'}'
            | b'|')
    )
}

fn is_class_set_reserved_double_punctuator_character(cp: i32) -> bool {
    matches!(
        u8::try_from(cp),
        Ok(b'&'
            | b'!'
            | b'#'
            | b'$'
            | b'%'
            | b'*'
            | b'+'
            | b','
            | b'.'
            | b':'
            | b';'
            | b'<'
            | b'='
            | b'>'
            | b'?'
            | b'@'
            | b'^'
            | b'`'
            | b'~')
    )
}

fn is_class_set_syntax_character(cp: i32) -> bool {
    matches!(
        u8::try_from(cp),
        Ok(b'(' | b')' | b'[' | b']' | b'{' | b'}' | b'/' | b'-' | b'\\' | b'|')
    )
}

fn is_class_set_reserved_punctuator(cp: i32) -> bool {
    matches!(
        u8::try_from(cp),
        Ok(b'&'
            | b'-'
            | b'!'
            | b'#'
            | b'%'
            | b','
            | b':'
            | b';'
            | b'<'
            | b'='
            | b'>'
            | b'@'
            | b'`'
            | b'~')
    )
}

fn is_id_continue(cp: i32) -> bool {
    cp >= 0
        && cp != i32::from(b'$')
        && cp != 0x200C
        && cp != 0x200D
        && bun_core::lexer::is_identifier_part(cp as u32)
}

fn is_identifier_start_char(cp: i32) -> bool {
    cp >= 0 && bun_core::lexer::is_identifier_start(cp as u32)
}

fn is_identifier_part_char(cp: i32) -> bool {
    cp >= 0 && (bun_core::lexer::is_identifier_part(cp as u32) || cp == 0x200C || cp == 0x200D)
}

fn is_latin_letter(cp: i32) -> bool {
    u8::try_from(cp).is_ok_and(|b| b.is_ascii_alphabetic())
}

fn is_decimal_digit(cp: i32) -> bool {
    u8::try_from(cp).is_ok_and(|b| b.is_ascii_digit())
}

fn is_octal_digit(cp: i32) -> bool {
    (i32::from(b'0')..=i32::from(b'7')).contains(&cp)
}

fn is_hex_digit(cp: i32) -> bool {
    u8::try_from(cp).is_ok_and(|b| b.is_ascii_hexdigit())
}

fn digit_to_int(cp: i32) -> i32 {
    char::from_u32(cp as u32)
        .and_then(|c| c.to_digit(16))
        .unwrap_or(0) as i32
}

fn is_lead_surrogate(cp: i32) -> bool {
    (0xD800..=0xDBFF).contains(&cp)
}

fn is_trail_surrogate(cp: i32) -> bool {
    (0xDC00..=0xDFFF).contains(&cp)
}

fn combine_surrogate_pair(lead: i32, trail: i32) -> i32 {
    (lead - 0xD800) * 0x400 + (trail - 0xDC00) + 0x10000
}

fn is_unicode_property_name_character(cp: i32) -> bool {
    is_latin_letter(cp) || cp == i32::from(b'_')
}

fn is_unicode_property_value_character(cp: i32) -> bool {
    is_unicode_property_name_character(cp) || is_decimal_digit(cp)
}

fn is_regular_expression_modifier(cp: i32) -> bool {
    matches!(u8::try_from(cp), Ok(b'i' | b'm' | b's'))
}

fn count(number: f64) -> u32 {
    if number.is_infinite() {
        INFINITY
    } else {
        number.min(f64::from(INFINITY - 1)) as u32
    }
}

fn push_char(out: &mut String, cp: i32) {
    out.push(
        u32::try_from(cp)
            .ok()
            .and_then(char::from_u32)
            .unwrap_or(char::REPLACEMENT_CHARACTER),
    );
}

impl<'s, 'h> Validator<'s, 'h> {
    fn new(
        source: &'s [u8],
        kind: SourceKind,
        options: Options,
        handler: &'h mut dyn Handler,
    ) -> Self {
        Validator {
            source,
            kind,
            options,
            handler,
            error: None,
            start: 0,
            end: 0,
            index: 0,
            cp: EOF,
            width: 1,
            unicode: Unicode::Neither,
            n_flag: false,
            last_int_value: 0,
            last_number: 0.0,
            last_range: (0.0, f64::INFINITY),
            last_str_value: Vec::new(),
            last_assertion_is_quantifiable: false,
            num_capturing_parens: 0,
            disjunctions: Vec::new(),
            names: Vec::new(),
            group_names: Vec::new(),
            last_group_of_name: FxHashMap::default(),
            backreference_names: Vec::new(),
        }
    }

    /// Offsets are `u32`, which limits the size of the source.
    fn check_size(&mut self) -> Consumed<()> {
        if self.source.len() >= u32::MAX as usize / 2 {
            self.source = &[];
            return self.raise("Regular expression too large");
        }
        Ok(())
    }

    fn finish(self, result: Consumed<()>) -> Result<(), SyntaxError> {
        match (result, self.error) {
            (Ok(()), _) => Ok(()),
            (Err(Raised), Some(error)) => Err(error),
            (Err(Raised), None) => Err(SyntaxError::unsupported("Unknown error")),
        }
    }

    fn validate_literal(&mut self) -> Consumed<()> {
        let end = self.source.len();
        self.unicode = Unicode::Neither;
        self.n_flag = false;
        self.reset(0, end);

        self.handler.on_literal_enter(0);
        if self.eat(b'/') && self.eat_regexp_body()? && self.eat(b'/') {
            let flag_start = self.index;
            let mode = Mode::from_flags(self.source.get(flag_start..).unwrap_or_default());
            self.validate_flags(flag_start, end)?;
            self.validate_pattern(1, flag_start - 1, mode)?;
        } else if end == 0 {
            return self.raise("Empty");
        } else {
            return self.raise_unexpected_character();
        }
        self.handler.on_literal_leave(0, end as u32);
        Ok(())
    }

    fn validate_pattern(&mut self, start: usize, end: usize, mode: Mode) -> Consumed<()> {
        let mut unicode = false;
        let mut unicode_sets = false;
        if self.ecma_version() >= 2015 {
            unicode = mode.unicode;
            if self.ecma_version() >= 2024 {
                unicode_sets = mode.unicode_sets;
            }
        }
        if unicode && unicode_sets {
            return self.raise_at(
                "Invalid regular expression flags",
                end + 1,
                Some((true, true)),
            );
        }

        self.unicode = match (unicode, unicode_sets) {
            (_, true) => Unicode::V,
            (true, false) => Unicode::U,
            (false, false) => Unicode::Neither,
        };
        self.n_flag = (unicode && self.ecma_version() >= 2018)
            || unicode_sets
            || (self.options.strict && self.ecma_version() >= 2023);
        self.reset(start, end);
        self.consume_pattern()?;

        if !self.n_flag && self.ecma_version() >= 2018 && !self.group_names.is_empty() {
            self.n_flag = true;
            self.rewind(start);
            self.consume_pattern()?;
        }
        Ok(())
    }

    fn validate_flags(&mut self, start: usize, end: usize) -> Consumed<()> {
        let flags = self.parse_flags(start, end)?;
        self.handler
            .on_regexp_flags(start as u32, end as u32, flags);
        Ok(())
    }

    #[inline]
    fn unicode_mode(&self) -> bool {
        self.unicode != Unicode::Neither
    }

    #[inline]
    fn unicode_sets_mode(&self) -> bool {
        self.unicode == Unicode::V
    }

    #[inline]
    fn strict(&self) -> bool {
        self.options.strict || self.unicode_mode()
    }

    #[inline]
    fn ecma_version(&self) -> u32 {
        self.options.ecma_version
    }

    // == the reader ==

    #[inline]
    fn at(&self, index: usize) -> (i32, usize) {
        if index >= self.end {
            return (EOF, 1);
        }
        let (cp, width) = if self.unicode_mode() {
            wtf8::code_point_at(self.source, index)
        } else {
            wtf8::unit_at(self.source, index)
        };
        (cp as i32, width)
    }

    fn reset(&mut self, start: usize, end: usize) {
        self.start = start;
        self.end = end.min(self.source.len());
        self.rewind(start);
    }

    #[inline]
    fn rewind(&mut self, index: usize) {
        self.index = index;
        (self.cp, self.width) = self.at(index);
    }

    #[inline]
    fn advance(&mut self) {
        if self.cp != EOF {
            self.rewind(self.index + self.width);
        }
    }

    #[inline]
    fn pos(&self) -> u32 {
        self.index as u32
    }

    #[inline]
    fn next_code_point(&self) -> i32 {
        self.at(self.index + self.width).0
    }

    fn next_code_points(&self) -> (i32, i32, i32) {
        let (cp2, w2) = self.at(self.index + self.width);
        let (cp3, w3) = self.at(self.index + self.width + w2);
        let (cp4, _) = self.at(self.index + self.width + w2 + w3);
        (cp2, cp3, cp4)
    }

    #[inline]
    fn is(&self, byte: u8) -> bool {
        self.cp == i32::from(byte)
    }

    #[inline]
    fn eat(&mut self, byte: u8) -> bool {
        if self.is(byte) {
            self.advance();
            return true;
        }
        false
    }

    fn eat2(&mut self, a: u8, b: u8) -> bool {
        if self.is(a) && self.next_code_point() == i32::from(b) {
            self.advance();
            self.advance();
            return true;
        }
        false
    }

    fn eat3(&mut self, a: u8, b: u8, c: u8) -> bool {
        if self.is(a) {
            let (cp2, cp3, _) = self.next_code_points();
            if cp2 == i32::from(b) && cp3 == i32::from(c) {
                self.advance();
                self.advance();
                self.advance();
                return true;
            }
        }
        false
    }

    // == errors ==

    /// For an error where oxc's parser also gets stuck at the current position.
    fn raise<T>(&mut self, message: &str) -> Consumed<T> {
        self.raise_where_oxc_stops(message, self.index)
    }

    /// For an error where oxc's parser gets stuck at `at`.
    fn raise_where_oxc_stops<T>(&mut self, message: &str, at: usize) -> Consumed<T> {
        let oxc = self.oxc_stops(at);
        self.raise_with(message, oxc)
    }

    /// For an error where oxc reports `oxc_text` for the range from `start` to the current position.
    fn raise_as<T>(&mut self, message: &str, oxc_text: OxcText, start: usize) -> Consumed<T> {
        self.raise_with(message, Some(Oxc::new(oxc_text, start, self.index)))
    }

    fn raise_with<T>(&mut self, message: &str, oxc: Option<Oxc>) -> Consumed<T> {
        let raised = self.raised_at(message, self.index, None);
        Err(self.with_oxc(raised, oxc))
    }

    fn with_oxc(&mut self, raised: Raised, oxc: Option<Oxc>) -> Raised {
        if let Some(error) = &mut self.error {
            error.oxc = oxc;
        }
        raised
    }

    /// oxc's diagnostic if nothing matches at `at`: whatever is open there isn't closed. The
    /// pattern is valid up to `at`.
    #[cold]
    fn oxc_stops(&self, at: usize) -> Option<Oxc> {
        let open = self.open_at(at);
        let innermost = open.last().copied();
        let is_in_class = innermost.is_some_and(|it| is_class(it.0));
        // Without the flags, the only backslash that isn't an escape is one that ends the pattern.
        if !self.unicode_mode() && at < self.end && self.source.get(at) == Some(&b'\\') {
            let oxc_text = match is_in_class {
                true => oxc_text::CLASS_ATOM,
                false => oxc_text::EXTENDED_ATOM_ESCAPE,
            };
            return Some(Oxc::new(oxc_text, at, at + 1));
        }
        match innermost {
            Some((oxc_text, start)) => Some(Oxc::new(oxc_text, start, at)),
            None if at >= self.end => None,
            None => Some(Oxc::new(oxc_text::INCOMPLETE, at, at)),
        }
    }

    /// oxc's diagnostic for `\x` without two digits, with a flag. `backslash` is its start.
    #[cold]
    fn oxc_has_no_escape(&self, backslash: usize) -> Option<Oxc> {
        match self.open_at(backslash).last() {
            Some(&(oxc_text, _)) if is_class(oxc_text) && !self.unicode_sets_mode() => {
                Some(Oxc::new(oxc_text::CLASS_ATOM, backslash, backslash + 1))
            }
            Some(&(oxc_text, start)) if is_class(oxc_text) => {
                let negated = usize::from(self.source.get(start + 1) == Some(&b'^'));
                match backslash == start + 1 + negated {
                    true => Some(Oxc::new(
                        oxc_text::EMPTY_CLASS_SET_EXPRESSION,
                        backslash,
                        backslash,
                    )),
                    false => self.oxc_stops(backslash),
                }
            }
            // oxc has consumed the backslash.
            _ => self.oxc_stops(backslash + 1),
        }
    }

    /// The groups and classes that enclose `at`, outermost first. Each has oxc's message for
    /// leaving it unclosed, and its start.
    fn open_at(&self, at: usize) -> Vec<(OxcText, usize)> {
        let mut open: Vec<(OxcText, usize)> = Vec::new();
        let mut i = self.start;
        while i < at {
            let is_in_class = open.last().is_some_and(|it| is_class(it.0));
            let rest = self.source.get(i + 1..self.end).unwrap_or_default();
            match self.source.get(i) {
                Some(b'\\') => i += 1,
                Some(b'[') if !is_in_class => open.push((oxc_text::CLASS, i)),
                Some(b'[') if self.unicode_sets_mode() => open.push((oxc_text::NESTED_CLASS, i)),
                Some(b']') if is_in_class => {
                    open.pop();
                }
                Some(b'(') if !is_in_class => {
                    let is_lookaround = [&b"?="[..], b"?!", b"?<=", b"?<!"]
                        .iter()
                        .any(|it| rest.starts_with(it));
                    let oxc_text = match is_lookaround {
                        true => oxc_text::LOOKAROUND,
                        false if rest.starts_with(b"?") && !rest.starts_with(b"?<") => {
                            oxc_text::IGNORE_GROUP
                        }
                        false => oxc_text::CAPTURING_GROUP,
                    };
                    open.push((oxc_text, i));
                }
                Some(b')') if !is_in_class => {
                    open.pop();
                }
                _ => {}
            }
            i += 1;
        }
        open
    }

    fn raise_at<T>(
        &mut self,
        reason: &str,
        index: usize,
        flags: Option<(bool, bool)>,
    ) -> Consumed<T> {
        Err(self.raised_at(reason, index, flags))
    }

    #[cold]
    fn raised_at(&mut self, reason: &str, index: usize, flags: Option<(bool, bool)>) -> Raised {
        let (unicode, unicode_sets) =
            flags.unwrap_or((self.unicode == Unicode::U, self.unicode == Unicode::V));
        let mut message = String::from("Invalid regular expression");
        match self.kind {
            SourceKind::Literal if !self.source.is_empty() => {
                message.push_str(": ");
                wtf8::push_lossy(&mut message, self.source);
            }
            SourceKind::Pattern => {
                message.push_str(": /");
                wtf8::push_lossy(&mut message, self.source);
                message.push('/');
                if unicode {
                    message.push('u');
                }
                if unicode_sets {
                    message.push('v');
                }
            }
            _ => {}
        }
        message.push_str(": ");
        let start = message.len() as u32;
        message.push_str(reason);
        // An index can be past the end, e.g. the index of the flags of a pattern that has none.
        let past = index.saturating_sub(self.source.len());
        self.error = Some(SyntaxError {
            message,
            offset: index as u32,
            index: (wtf8::utf16_index(self.source, index) + past) as u32,
            oxc: None,
            is_unsupported: false,
            reason: start,
        });
        Raised
    }

    fn raise_unexpected_character<T>(&mut self) -> Consumed<T> {
        let mut message = String::from("Unexpected character '");
        push_char(&mut message, self.cp);
        message.push('\'');
        self.raise(&message)
    }

    /// Call on entering a group or a class. regexpp overflows its stack instead.
    fn enter(&mut self) -> Consumed<()> {
        if !bun_core::StackCheck::init().is_safe_to_recurse() {
            return self.raise("Regular expression too large");
        }
        Ok(())
    }

    // == group names ==

    fn clear_group_specifiers(&mut self) {
        self.disjunctions.clear();
        self.names.clear();
        self.group_names.clear();
        self.last_group_of_name.clear();
        self.backreference_names.clear();
    }

    fn tracks_branches(&self) -> bool {
        self.ecma_version() >= 2025
    }

    fn enter_disjunction(&mut self) {
        if self.tracks_branches() {
            let groups = self.group_names.len() as u32;
            self.disjunctions.push(Disjunction {
                groups_before: groups,
                groups_before_alternative: groups,
            });
        }
    }

    fn enter_alternative(&mut self, index: u32) {
        if index != 0
            && let Some(current) = self.disjunctions.last_mut()
        {
            current.groups_before_alternative = self.group_names.len() as u32;
        }
    }

    fn leave_disjunction(&mut self) {
        self.disjunctions.pop();
    }

    fn name(&self, start: u32, len: u32) -> &[u8] {
        self.names
            .get(start as usize..(start + len) as usize)
            .unwrap_or_default()
    }

    /// The last group so far named `name`.
    fn last_group_named(&self, name: &[u8]) -> Option<u32> {
        if self.group_names.len() > FEW_NAMES {
            return self.last_group_of_name.get(name).copied();
        }
        let has_name = |group: &GroupName| self.name(group.start, group.len) == name;
        self.group_names
            .iter()
            .rposition(has_name)
            .map(|it| it as u32)
    }

    fn add_group_name(&mut self, name_range: (u32, u32)) {
        let (start, len) = self.intern_last_str();
        self.group_names.push(GroupName {
            start,
            len,
            name_range,
        });
        let count = self.group_names.len();
        let newly_mapped = match count {
            _ if count <= FEW_NAMES => return,
            _ if count == FEW_NAMES + 1 => 0,
            _ => count - 1,
        };
        for (i, group) in self.group_names.iter().enumerate().skip(newly_mapped) {
            let name = self
                .names
                .get(group.start as usize..(group.start + group.len) as usize);
            self.last_group_of_name
                .insert(name.unwrap_or_default().into(), i as u32);
        }
    }

    fn has_in_pattern(&self, name: &[u8]) -> bool {
        self.last_group_named(name).is_some()
    }

    /// True if a group named `name` can participate in a match together with what's being parsed.
    /// If the last one can't, none can: it was accepted, so the earlier ones are in different
    /// alternatives than it is, in disjunctions that are still being parsed.
    fn has_in_scope(&self, name: &[u8]) -> bool {
        self.last_group_named(name)
            .is_some_and(|group| self.is_in_scope(group))
    }

    /// True if the group can participate in a match together with what's being parsed.
    fn is_in_scope(&self, group: u32) -> bool {
        // Only the innermost disjunction that contains the group matters: each one's
        // `groups_before_alternative` is at most the next inner one's `groups_before`.
        let inner = self
            .disjunctions
            .partition_point(|it| it.groups_before <= group);
        let enclosing = inner
            .checked_sub(1)
            .and_then(|it| self.disjunctions.get(it));
        !enclosing.is_some_and(|it| group < it.groups_before_alternative)
    }

    /// oxc marks the first conflicting group named `last_str_value`, and the one at `name_range`.
    #[cold]
    fn oxc_has_duplicate(&self, name_range: (u32, u32)) -> Oxc {
        let conflicts = |(i, group): &(usize, &GroupName)| {
            self.name(group.start, group.len) == self.last_str_value && self.is_in_scope(*i as u32)
        };
        let first = self.group_names.iter().enumerate().find(conflicts);
        let (start, end) = first.map_or(name_range, |it| it.1.name_range);
        Oxc {
            also: Some(name_range),
            ..Oxc::new(oxc_text::DUPLICATED_NAMES, start as usize, end as usize)
        }
    }

    fn intern_last_str(&mut self) -> (u32, u32) {
        let start = self.names.len() as u32;
        self.names.extend_from_slice(&self.last_str_value);
        (start, self.last_str_value.len() as u32)
    }

    // == the grammar ==

    fn eat_regexp_body(&mut self) -> Consumed {
        let start = self.index;
        let mut in_class = false;
        let mut escaped = false;
        loop {
            let cp = self.cp;
            if cp == EOF || bun_core::strings::is_js_line_terminator(cp as u32) {
                return self.raise(if in_class {
                    "Unterminated character class"
                } else {
                    "Unterminated regular expression"
                });
            }
            if escaped {
                escaped = false;
            } else if self.is(b'\\') {
                escaped = true;
            } else if self.is(b'[') {
                in_class = true;
            } else if self.is(b']') {
                in_class = false;
            } else if (self.is(b'/') && !in_class) || (self.is(b'*') && self.index == start) {
                break;
            }
            self.advance();
        }
        Ok(self.index != start)
    }

    fn consume_pattern(&mut self) -> Consumed<()> {
        let start = self.pos();
        self.num_capturing_parens = self.count_capturing_parens();
        self.clear_group_specifiers();

        self.handler.on_pattern_enter(start);
        self.consume_disjunction()?;

        if self.cp != EOF {
            if self.is(b')') {
                return self.raise("Unmatched ')'");
            }
            if self.is(b'\\') {
                return self.raise("\\ at end of pattern");
            }
            if self.is(b']') || self.is(b'}') {
                return self.raise("Lone quantifier brackets");
            }
            return self.raise_unexpected_character();
        }
        for i in 0..self.backreference_names.len() {
            let name = self.backreference_names[i];
            if !self.has_in_pattern(self.name(name.start, name.len)) {
                let oxc = self.oxc_unknown_group(name.reference_range);
                return self.raise_with("Invalid named capture referenced", Some(oxc));
            }
        }
        self.handler.on_pattern_leave(start, self.pos());
        Ok(())
    }

    /// `reference_range` is the range of a `\k<name>`.
    #[cold]
    fn oxc_unknown_group(&self, reference_range: (u32, u32)) -> Oxc {
        let mut names: Vec<&[u8]> = Vec::new();
        for group in &self.group_names {
            let name = self.name(group.start, group.len);
            if !names.contains(&name) {
                names.push(name);
            }
        }
        let help = match names.is_empty() {
            true => Cow::Borrowed("There are no named capturing groups defined in this pattern"),
            false => {
                let mut help = String::from("Valid group names are: ");
                wtf8::push_lossy(&mut help, &names.join(&b", "[..]));
                Cow::Owned(help)
            }
        };
        Oxc {
            help,
            ..Oxc::new(
                (oxc_text::NAMED_REFERENCE, ""),
                reference_range.0 as usize,
                reference_range.1 as usize,
            )
        }
    }

    fn count_capturing_parens(&mut self) -> i32 {
        let start = self.index;
        let mut in_class = false;
        let mut escaped = false;
        let mut count = 0i32;
        while self.cp != EOF {
            if escaped {
                escaped = false;
            } else if self.is(b'\\') {
                escaped = true;
            } else if self.is(b'[') {
                in_class = true;
            } else if self.is(b']') {
                in_class = false;
            } else if self.is(b'(') && !in_class {
                let (cp2, cp3, cp4) = self.next_code_points();
                if cp2 != i32::from(b'?')
                    || (cp3 == i32::from(b'<') && cp4 != i32::from(b'=') && cp4 != i32::from(b'!'))
                {
                    count = count.saturating_add(1);
                }
            }
            self.advance();
        }
        self.rewind(start);
        count
    }

    fn consume_disjunction(&mut self) -> Consumed<()> {
        let start = self.pos();
        let mut i = 0;

        self.enter()?;
        self.enter_disjunction();
        self.handler.on_disjunction_enter(start);
        loop {
            self.consume_alternative(i)?;
            i += 1;
            if !self.eat(b'|') {
                break;
            }
        }

        let after = self.index;
        if self.consume_quantifier(true)? {
            return Err(self.nothing_to_repeat(after));
        }
        if self.eat(b'{') {
            return self.raise_where_oxc_stops("Lone quantifier brackets", after);
        }
        self.handler.on_disjunction_leave(start, self.pos());
        self.leave_disjunction();
        Ok(())
    }

    /// The text from `start` to the current position is a quantifier, with or without a lazy `?`.
    #[cold]
    fn nothing_to_repeat(&mut self, start: usize) -> Raised {
        let is = |i: usize, byte: u8| i < self.end && self.source.get(i) == Some(&byte);
        let here = self.index;
        // Its end without the `?`, and with it.
        let (eager_end, end) = match is(start, b'{') {
            true if is(here - 1, b'?') => (here - 1, here),
            true => (here, here + usize::from(is(here, b'?'))),
            false => (here, here),
        };
        let oxc = match is(start, b'{') && self.last_range.1 < self.last_range.0 {
            true => Oxc::new(oxc_text::BRACED_OUT_OF_ORDER, start, eager_end),
            false if self.unicode_mode() => Oxc::new(oxc_text::LONE_QUANTIFIER, start, end),
            false => Oxc::new(oxc_text::INVALID_BRACED_QUANTIFIER, start, end),
        };
        let raised = self.raised_at("Nothing to repeat", here, None);
        self.with_oxc(raised, Some(oxc))
    }

    fn consume_alternative(&mut self, i: u32) -> Consumed<()> {
        let start = self.pos();
        self.enter_alternative(i);
        self.handler.on_alternative_enter(start, i);
        while self.cp != EOF && self.consume_term()? {}
        self.handler.on_alternative_leave(start, self.pos(), i);
        Ok(())
    }

    fn consume_term(&mut self) -> Consumed {
        if self.strict() {
            return Ok(self.consume_assertion()?
                || (self.consume_atom()? && self.consume_optional_quantifier()?));
        }
        Ok((self.consume_assertion()?
            && (!self.last_assertion_is_quantifiable || self.consume_optional_quantifier()?))
            || (self.consume_extended_atom()? && self.consume_optional_quantifier()?))
    }

    fn consume_optional_quantifier(&mut self) -> Consumed {
        self.consume_quantifier(false)?;
        Ok(true)
    }

    fn consume_assertion(&mut self) -> Consumed {
        let start = self.index;
        self.last_assertion_is_quantifiable = false;

        if self.eat(b'^') {
            self.handler
                .on_edge_assertion(start as u32, self.pos(), EdgeKind::Start);
            return Ok(true);
        }
        if self.eat(b'$') {
            self.handler
                .on_edge_assertion(start as u32, self.pos(), EdgeKind::End);
            return Ok(true);
        }
        if self.eat2(b'\\', b'B') {
            self.handler
                .on_word_boundary_assertion(start as u32, self.pos(), true);
            return Ok(true);
        }
        if self.eat2(b'\\', b'b') {
            self.handler
                .on_word_boundary_assertion(start as u32, self.pos(), false);
            return Ok(true);
        }

        if self.eat2(b'(', b'?') {
            let kind = if self.ecma_version() >= 2018 && self.eat(b'<') {
                LookaroundKind::Lookbehind
            } else {
                LookaroundKind::Lookahead
            };
            let mut negate = false;
            if self.eat(b'=') || {
                negate = self.eat(b'!');
                negate
            } {
                self.handler
                    .on_lookaround_assertion_enter(start as u32, kind, negate);
                self.consume_disjunction()?;
                if !self.eat(b')') {
                    return self.raise("Unterminated group");
                }
                self.last_assertion_is_quantifiable =
                    kind == LookaroundKind::Lookahead && !self.strict();
                self.handler
                    .on_lookaround_assertion_leave(start as u32, self.pos(), kind, negate);
                return Ok(true);
            }
            self.rewind(start);
        }
        Ok(false)
    }

    fn consume_quantifier(&mut self, no_consume: bool) -> Consumed {
        let start = self.pos();
        let (min, max);
        if self.eat(b'*') {
            (min, max) = (0.0, f64::INFINITY);
        } else if self.eat(b'+') {
            (min, max) = (1.0, f64::INFINITY);
        } else if self.eat(b'?') {
            (min, max) = (0.0, 1.0);
        } else if self.eat_braced_quantifier(no_consume)? {
            (min, max) = self.last_range;
        } else {
            return Ok(false);
        }

        let greedy = !self.eat(b'?');
        if !no_consume {
            self.handler
                .on_quantifier(start, self.pos(), count(min), count(max), greedy);
        }
        Ok(true)
    }

    fn eat_braced_quantifier(&mut self, no_error: bool) -> Consumed {
        let start = self.index;
        if self.eat(b'{') {
            if self.eat_decimal_digits() {
                let min = self.last_number;
                let mut max = min;
                if self.eat(b',') {
                    max = if self.eat_decimal_digits() {
                        self.last_number
                    } else {
                        f64::INFINITY
                    };
                }
                if self.eat(b'}') {
                    if !no_error && max < min {
                        return self.raise_as(
                            "numbers out of order in {} quantifier",
                            oxc_text::BRACED_OUT_OF_ORDER,
                            start,
                        );
                    }
                    self.last_range = (min, max);
                    return Ok(true);
                }
            }
            if !no_error && self.strict() {
                return self.raise_where_oxc_stops("Incomplete quantifier", start);
            }
            self.rewind(start);
        }
        Ok(false)
    }

    fn consume_atom(&mut self) -> Consumed {
        Ok(self.consume_pattern_character()
            || self.consume_dot()
            || self.consume_reverse_solidus_atom_escape()?
            || self.consume_character_class()?.is_some()
            || self.consume_capturing_group()?
            || self.consume_uncapturing_group()?)
    }

    fn consume_dot(&mut self) -> bool {
        if self.eat(b'.') {
            self.handler
                .on_any_character_set(self.pos() - 1, self.pos());
            return true;
        }
        false
    }

    fn consume_reverse_solidus_atom_escape(&mut self) -> Consumed {
        let start = self.index;
        if self.eat(b'\\') {
            if self.consume_atom_escape()? {
                return Ok(true);
            }
            self.rewind(start);
        }
        Ok(false)
    }

    fn consume_uncapturing_group(&mut self) -> Consumed {
        let start = self.index;
        if self.eat2(b'(', b'?') {
            self.handler.on_group_enter(start as u32);
            if self.ecma_version() >= 2025
                && let Err(raised) = self.consume_modifiers()
            {
                let oxc = self.oxc_rejects_modifiers(start + 2);
                return Err(self.with_oxc(raised, Some(oxc)));
            }
            if !self.eat(b':') {
                self.rewind(start + 1);
                let oxc = self.oxc_rejects_modifiers(start + 2);
                return self.raise_with("Invalid group", Some(oxc));
            }
            self.consume_disjunction()?;
            if !self.eat(b')') {
                return self.raise("Unterminated group");
            }
            self.handler.on_group_leave(start as u32, self.pos());
            return Ok(true);
        }
        Ok(false)
    }

    /// oxc's diagnostic for the modifiers that start at `start`, which were rejected here.
    #[cold]
    fn oxc_rejects_modifiers(&self, start: usize) -> Oxc {
        // The modifiers turned on, and those turned off.
        let mut seen = [[false; 3]; 2];
        let (mut side, mut has_duplicate, mut i) = (0, false, start);
        loop {
            let modifier = match self.source.get(i).filter(|_| i < self.end) {
                Some(b':') => break,
                Some(b'-') if side == 0 => {
                    side = 1;
                    i += 1;
                    continue;
                }
                Some(b'i') => 0,
                Some(b'm') => 1,
                Some(b's') => 2,
                _ => return Oxc::new(oxc_text::UNKNOWN_MODIFIERS, start, i),
            };
            has_duplicate |= std::mem::replace(&mut seen[side][modifier], true);
            i += 1;
        }
        let oxc_text = match seen == [[false; 3]; 2] {
            _ if has_duplicate => oxc_text::DUPLICATED_MODIFIER,
            true => oxc_text::EMPTY_MODIFIERS,
            false => oxc_text::MODIFIER_ON_AND_OFF,
        };
        Oxc::new(oxc_text, start, i)
    }

    fn consume_modifiers(&mut self) -> Consumed {
        let start = self.index;
        let has_add_modifiers = self.eat_modifiers();
        let add_modifiers_end = self.index;
        let has_hyphen = self.eat(b'-');
        if !has_add_modifiers && !has_hyphen {
            return Ok(false);
        }
        self.handler.on_modifiers_enter(start as u32);
        let add = self.parse_modifiers(start, add_modifiers_end)?;
        self.handler
            .on_add_modifiers(start as u32, add_modifiers_end as u32, add);

        if has_hyphen {
            let modifiers_start = self.index;
            if !self.eat_modifiers() && !has_add_modifiers && self.is(b':') {
                return self.raise("Invalid empty flags");
            }
            let remove = self.parse_modifiers(modifiers_start, self.index)?;
            for (removed, added, flag) in [
                (remove.ignore_case, add.ignore_case, "Duplicated flag 'i'"),
                (remove.multiline, add.multiline, "Duplicated flag 'm'"),
                (remove.dot_all, add.dot_all, "Duplicated flag 's'"),
            ] {
                if removed && added {
                    return self.raise(flag);
                }
            }
            self.handler
                .on_remove_modifiers(modifiers_start as u32, self.pos(), remove);
        }

        self.handler.on_modifiers_leave(start as u32, self.pos());
        Ok(true)
    }

    fn consume_capturing_group(&mut self) -> Consumed {
        let start = self.index;
        if self.eat(b'(') {
            let mut named = false;
            if self.ecma_version() >= 2018 {
                if self.consume_group_specifier()? {
                    named = true;
                } else if self.is(b'?') {
                    self.rewind(start);
                    return Ok(false);
                }
            } else if self.is(b'?') {
                self.rewind(start);
                return Ok(false);
            }

            // The name outlives the groups inside, which overwrite `last_str_value`.
            let name = named.then(|| self.group_names.last().map_or((0, 0), |g| (g.start, g.len)));
            {
                let text = name.map(|(s, l)| {
                    self.names
                        .get(s as usize..(s + l) as usize)
                        .unwrap_or_default()
                });
                self.handler.on_capturing_group_enter(start as u32, text);
            }
            self.consume_disjunction()?;
            if !self.eat(b')') {
                return self.raise("Unterminated group");
            }
            let text = name.map(|(s, l)| {
                self.names
                    .get(s as usize..(s + l) as usize)
                    .unwrap_or_default()
            });
            self.handler
                .on_capturing_group_leave(start as u32, self.index as u32, text);
            return Ok(true);
        }
        Ok(false)
    }

    fn consume_extended_atom(&mut self) -> Consumed {
        Ok(self.consume_dot()
            || self.consume_reverse_solidus_atom_escape()?
            || self.consume_reverse_solidus_followed_by_c()
            || self.consume_character_class()?.is_some()
            || self.consume_capturing_group()?
            || self.consume_uncapturing_group()?
            || self.consume_invalid_braced_quantifier()?
            || self.consume_extended_pattern_character())
    }

    fn consume_reverse_solidus_followed_by_c(&mut self) -> bool {
        let start = self.pos();
        if self.is(b'\\') && self.next_code_point() == i32::from(b'c') {
            self.last_int_value = self.cp;
            self.advance();
            self.handler
                .on_character(start, self.pos(), u32::from(b'\\'));
            return true;
        }
        false
    }

    fn consume_invalid_braced_quantifier(&mut self) -> Consumed {
        let start = self.index;
        if self.eat_braced_quantifier(true)? {
            return Err(self.nothing_to_repeat(start));
        }
        Ok(false)
    }

    fn consume_pattern_character(&mut self) -> bool {
        let start = self.pos();
        let cp = self.cp;
        if cp != EOF && !is_syntax_character(cp) {
            self.advance();
            self.handler.on_character(start, self.pos(), cp as u32);
            return true;
        }
        false
    }

    fn consume_extended_pattern_character(&mut self) -> bool {
        let start = self.pos();
        let cp = self.cp;
        if cp != EOF
            && !matches!(
                u8::try_from(cp),
                Ok(b'^' | b'$' | b'\\' | b'.' | b'*' | b'+' | b'?' | b'(' | b')' | b'[' | b'|')
            )
        {
            self.advance();
            self.handler.on_character(start, self.pos(), cp as u32);
            return true;
        }
        false
    }

    fn consume_group_specifier(&mut self) -> Consumed {
        let start = self.index;
        if self.eat(b'?') {
            if self.eat_group_name()? {
                let name_range = (start as u32 + 2, self.pos() - 1);
                if !self.has_in_scope(&self.last_str_value) {
                    self.add_group_name(name_range);
                    return Ok(true);
                }
                let oxc = self.oxc_has_duplicate(name_range);
                return self.raise_with("Duplicate capture group name", Some(oxc));
            }
            self.rewind(start);
        }
        Ok(false)
    }

    fn consume_atom_escape(&mut self) -> Consumed {
        if self.consume_backreference()?
            || self.consume_character_class_escape()?.is_some()
            || self.consume_character_escape()?
            || (self.n_flag && self.consume_k_group_name()?)
        {
            return Ok(true);
        }
        if self.strict() {
            let oxc = self.oxc_has_no_atom_escape();
            return self.raise_with("Invalid escape", oxc);
        }
        Ok(false)
    }

    /// Called after a backslash, with a flag.
    #[cold]
    fn oxc_has_no_atom_escape(&self) -> Option<Oxc> {
        // oxc supports `\A`, `\z` and `\Z`.
        if matches!(u8::try_from(self.cp), Ok(b'A' | b'z' | b'Z')) {
            return None;
        }
        // A reference can start with zeros.
        let digits = self.source.get(self.index..self.end).unwrap_or_default();
        let digits = digits
            .get(..digits.iter().take_while(|it| it.is_ascii_digit()).count())
            .unwrap_or_default();
        let number = digits.iter().fold(0i32, |number, digit| {
            number
                .saturating_mul(10)
                .saturating_add(i32::from(digit - b'0'))
        });
        match number {
            0 => self.oxc_stops(self.index),
            _ if number <= self.num_capturing_parens => None,
            _ => Some(self.oxc_unknown_group_number(self.index - 1, self.index + digits.len())),
        }
    }

    #[cold]
    fn oxc_unknown_group_number(&self, start: usize, end: usize) -> Oxc {
        let help = match self.num_capturing_parens {
            0 => Cow::Borrowed("There are no capturing groups defined in this pattern"),
            1 => Cow::Borrowed("This pattern only has 1 capturing group"),
            count => Cow::Owned(format!("This pattern only has {count} capturing groups")),
        };
        Oxc {
            help,
            ..Oxc::new((oxc_text::INDEXED_REFERENCE, ""), start, end)
        }
    }

    fn consume_backreference(&mut self) -> Consumed {
        let start = self.index;
        if self.eat_decimal_escape() {
            let n = self.last_int_value;
            if n <= self.num_capturing_parens {
                self.handler.on_backreference(
                    start as u32 - 1,
                    self.index as u32,
                    Reference::Number(n as u32),
                );
                return Ok(true);
            }
            if self.strict() {
                let oxc = self.oxc_unknown_group_number(start - 1, self.index);
                return self.raise_with("Invalid escape", Some(oxc));
            }
            self.rewind(start);
        }
        Ok(false)
    }

    fn consume_character_class_escape(&mut self) -> Consumed<Option<SetResult>> {
        let start = self.pos();

        for (byte, set, negate) in [
            (b'd', EscapeSet::Digit, false),
            (b'D', EscapeSet::Digit, true),
            (b's', EscapeSet::Space, false),
            (b'S', EscapeSet::Space, true),
            (b'w', EscapeSet::Word, false),
            (b'W', EscapeSet::Word, true),
        ] {
            if self.eat(byte) {
                self.last_int_value = -1;
                self.handler
                    .on_escape_character_set(start - 1, self.pos(), set, negate);
                return Ok(Some(SetResult::default()));
            }
        }

        let mut negate = false;
        if self.unicode_mode()
            && self.ecma_version() >= 2018
            && (self.eat(b'p') || {
                negate = self.eat(b'P');
                negate
            })
        {
            self.last_int_value = -1;
            if self.eat(b'{')
                && let Some(property) = self.eat_unicode_property_value_expression(negate)?
                && self.eat(b'}')
            {
                if negate && let UnicodeProperty::OfStrings { key } = property {
                    let mut message = String::from("Property name `");
                    wtf8::push_lossy(&mut message, key);
                    message.push_str("` is not allowed here");
                    let oxc = Oxc {
                        message: Cow::Owned(message),
                        ..Oxc::new(
                            ("", oxc_text::NEGATED_PROPERTY_OF_STRINGS),
                            start as usize - 1,
                            self.index,
                        )
                    };
                    return self.raise_with("Invalid property name", Some(oxc));
                }
                self.handler.on_unicode_property_character_set(
                    start - 1,
                    self.index as u32,
                    property,
                );
                let strings = matches!(property, UnicodeProperty::OfStrings { .. });
                return Ok(Some(SetResult::new(strings)));
            }
            return self.raise_as(
                "Invalid property name",
                oxc_text::PROPERTY_ESCAPE,
                start as usize - 1,
            );
        }
        Ok(None)
    }

    fn consume_character_escape(&mut self) -> Consumed {
        let start = self.pos();
        if self.eat_control_escape()
            || self.eat_c_control_letter()
            || self.eat_zero()
            || self.eat_hex_escape_sequence()?
            || self.eat_regexp_unicode_escape_sequence(false)?
            || (!self.strict() && self.eat_legacy_octal_escape_sequence())
            || self.eat_identity_escape()
        {
            self.handler
                .on_character(start - 1, self.pos(), self.last_int_value as u32);
            return Ok(true);
        }
        Ok(false)
    }

    fn consume_k_group_name(&mut self) -> Consumed {
        let start = self.pos();
        if self.eat(b'k') {
            if self.eat_group_name()? {
                let (name_start, len) = self.intern_last_str();
                self.backreference_names.push(BackreferenceName {
                    start: name_start,
                    len,
                    reference_range: (start - 1, self.pos()),
                });
                self.handler.on_backreference(
                    start - 1,
                    self.index as u32,
                    Reference::Name(&self.last_str_value),
                );
                return Ok(true);
            }
            return self.raise_as(
                "Invalid named reference",
                oxc_text::EMPTY_GROUP_SPECIFIER,
                start as usize - 1,
            );
        }
        Ok(false)
    }

    fn consume_character_class(&mut self) -> Consumed<Option<SetResult>> {
        let start = self.pos();
        if self.eat(b'[') {
            let negate = self.eat(b'^');
            self.handler
                .on_character_class_enter(start, negate, self.unicode_sets_mode());
            let result = self.consume_class_contents()?;
            if !self.eat(b']') {
                let message = match self.cp {
                    EOF => "Unterminated character class",
                    _ => "Invalid character in character class",
                };
                return self.raise_unclosed_class(message, result);
            }
            if negate && result.may_contain_strings {
                return self.raise_as(
                    "Negated character class may contain strings",
                    oxc_text::NEGATED_CLASS_WITH_STRINGS,
                    start as usize,
                );
            }
            self.handler
                .on_character_class_leave(start, self.pos(), negate);
            return Ok(Some(result));
        }
        Ok(None)
    }

    fn raise_unclosed_class<T>(&mut self, message: &str, contents: SetResult) -> Consumed<T> {
        match contents.after_operation {
            Some(oxc_text) => self.raise_as(message, oxc_text, self.index),
            None => self.raise(message),
        }
    }

    fn consume_class_contents(&mut self) -> Consumed<SetResult> {
        if self.unicode_sets_mode() {
            if self.is(b']') {
                return Ok(SetResult::default());
            }
            return self.consume_class_set_expression();
        }
        let strict = self.strict();
        loop {
            let range_start = self.pos();
            if !self.consume_class_atom()? {
                break;
            }
            let min = self.last_int_value;

            let dash = self.index;
            if !self.eat(b'-') {
                continue;
            }
            self.handler
                .on_character(self.pos() - 1, self.pos(), u32::from(b'-'));

            if !self.consume_class_atom()? {
                break;
            }
            let max = self.last_int_value;

            if min == -1 || max == -1 {
                if strict {
                    return self.raise_as(
                        "Invalid character class",
                        oxc_text::RANGE_OF_SETS,
                        range_start as usize,
                    );
                }
                continue;
            }
            if min > max {
                let oxc_text = match max == i32::from(b'-') {
                    true => oxc_text::RANGE_TO_DASH,
                    false => oxc_text::ATOM_RANGE_OUT_OF_ORDER,
                };
                return self.raise_as("Range out of order in character class", oxc_text, dash);
            }
            self.handler
                .on_character_class_range(range_start, self.pos(), min as u32, max as u32);
        }
        Ok(SetResult::default())
    }

    fn consume_class_atom(&mut self) -> Consumed {
        let start = self.index;
        let cp = self.cp;

        if cp != EOF && !self.is(b'\\') && !self.is(b']') {
            self.advance();
            self.last_int_value = cp;
            self.handler
                .on_character(start as u32, self.pos(), cp as u32);
            return Ok(true);
        }

        if self.eat(b'\\') {
            if self.consume_class_escape()? {
                return Ok(true);
            }
            if !self.strict() && self.is(b'c') {
                self.last_int_value = i32::from(b'\\');
                self.handler
                    .on_character(start as u32, self.pos(), u32::from(b'\\'));
                return Ok(true);
            }
            if self.strict() {
                // For oxc, a backslash before a `c` is a literal backslash even with the flags.
                let oxc =
                    (!self.is(b'c')).then(|| Oxc::new(oxc_text::CLASS_ATOM, start, start + 1));
                return self.raise_with("Invalid escape", oxc);
            }
            self.rewind(start);
        }
        Ok(false)
    }

    fn consume_class_escape(&mut self) -> Consumed {
        let start = self.pos();

        if self.eat(b'b') {
            self.last_int_value = 0x08;
            self.handler.on_character(start - 1, self.pos(), 0x08);
            return Ok(true);
        }

        if self.unicode_mode() && self.eat(b'-') {
            self.last_int_value = i32::from(b'-');
            self.handler
                .on_character(start - 1, self.pos(), u32::from(b'-'));
            return Ok(true);
        }

        if !self.strict() && self.is(b'c') {
            let cp = self.next_code_point();
            if is_decimal_digit(cp) || cp == i32::from(b'_') {
                self.advance();
                self.advance();
                self.last_int_value = cp % 0x20;
                self.handler
                    .on_character(start - 1, self.pos(), self.last_int_value as u32);
                return Ok(true);
            }
        }

        Ok(self.consume_character_class_escape()?.is_some() || self.consume_character_escape()?)
    }

    fn consume_class_set_expression(&mut self) -> Consumed<SetResult> {
        let start = self.pos();
        let mut may_contain_strings;
        if self.consume_class_set_character()? {
            if self.consume_class_set_range_from_operator(start)? {
                self.consume_class_union_right(SetResult::default())?;
                return Ok(SetResult::default());
            }
            may_contain_strings = false;
        } else if let Some(result) = self.consume_class_set_operand()? {
            may_contain_strings = result.may_contain_strings;
        } else {
            let cp = self.cp;
            let empty = Some(Oxc::new(
                oxc_text::EMPTY_CLASS_SET_EXPRESSION,
                self.index,
                self.index,
            ));
            if self.is(b'\\') {
                self.advance();
                return self.raise_with("Invalid escape", empty);
            }
            if cp == self.next_code_point() && is_class_set_reserved_double_punctuator_character(cp)
            {
                return self.raise_with("Invalid set operation in character class", empty);
            }
            if cp == EOF {
                return self.raise("Invalid character in character class");
            }
            return self.raise_with("Invalid character in character class", empty);
        }

        if self.eat2(b'&', b'&') {
            while !self.is(b'&')
                && let Some(result) = self.consume_class_set_operand()?
            {
                self.handler.on_class_intersection(start, self.pos());
                if !result.may_contain_strings {
                    may_contain_strings = false;
                }
                if self.eat2(b'&', b'&') {
                    continue;
                }
                return Ok(SetResult {
                    may_contain_strings,
                    after_operation: Some(oxc_text::IN_INTERSECTION),
                });
            }
            let oxc = match self.is(b'&') {
                true => Oxc::new(oxc_text::THIRD_AMPERSAND, self.index, self.index + 1),
                false => Oxc::new(oxc_text::IN_INTERSECTION, self.index, self.index),
            };
            return self.raise_with("Invalid character in character class", Some(oxc));
        }
        if self.eat2(b'-', b'-') {
            while self.consume_class_set_operand()?.is_some() {
                self.handler.on_class_subtraction(start, self.pos());
                if self.eat2(b'-', b'-') {
                    continue;
                }
                return Ok(SetResult {
                    may_contain_strings,
                    after_operation: Some(oxc_text::IN_SUBTRACTION),
                });
            }
            return self.raise_as(
                "Invalid character in character class",
                oxc_text::IN_SUBTRACTION,
                self.index,
            );
        }
        self.consume_class_union_right(SetResult::new(may_contain_strings))
    }

    fn consume_class_union_right(&mut self, left: SetResult) -> Consumed<SetResult> {
        let mut may_contain_strings = left.may_contain_strings;
        loop {
            let start = self.pos();
            if self.consume_class_set_character()? {
                self.consume_class_set_range_from_operator(start)?;
                continue;
            }
            if let Some(result) = self.consume_class_set_operand()? {
                if result.may_contain_strings {
                    may_contain_strings = true;
                }
                continue;
            }
            break;
        }
        Ok(SetResult::new(may_contain_strings))
    }

    fn consume_class_set_range_from_operator(&mut self, start: u32) -> Consumed {
        let current_start = self.index;
        let min = self.last_int_value;
        if self.eat(b'-') {
            if self.consume_class_set_character()? {
                let max = self.last_int_value;
                if min == -1 || max == -1 {
                    return self.raise("Invalid character class");
                }
                if min > max {
                    return self.raise_as(
                        "Range out of order in character class",
                        oxc_text::SET_RANGE_OUT_OF_ORDER,
                        start as usize,
                    );
                }
                self.handler
                    .on_character_class_range(start, self.pos(), min as u32, max as u32);
                return Ok(true);
            }
            self.rewind(current_start);
        }
        Ok(false)
    }

    fn consume_class_set_operand(&mut self) -> Consumed<Option<SetResult>> {
        if let Some(result) = self.consume_nested_class()? {
            return Ok(Some(result));
        }
        if let Some(result) = self.consume_class_string_disjunction()? {
            return Ok(Some(result));
        }
        if self.consume_class_set_character()? {
            return Ok(Some(SetResult::default()));
        }
        Ok(None)
    }

    fn consume_nested_class(&mut self) -> Consumed<Option<SetResult>> {
        let start = self.index;
        if self.eat(b'[') {
            let negate = self.eat(b'^');
            self.enter()?;
            self.handler
                .on_character_class_enter(start as u32, negate, true);
            let result = self.consume_class_contents()?;
            if !self.eat(b']') {
                return self.raise_unclosed_class("Unterminated character class", result);
            }
            if negate && result.may_contain_strings {
                return self.raise_as(
                    "Negated character class may contain strings",
                    oxc_text::NEGATED_NESTED_CLASS_WITH_STRINGS,
                    start,
                );
            }
            self.handler
                .on_character_class_leave(start as u32, self.pos(), negate);
            return Ok(Some(result));
        }
        if self.eat(b'\\') {
            if let Some(result) = self.consume_character_class_escape()? {
                return Ok(Some(result));
            }
            self.rewind(start);
        }
        Ok(None)
    }

    fn consume_class_string_disjunction(&mut self) -> Consumed<Option<SetResult>> {
        let start = self.pos();
        if self.eat3(b'\\', b'q', b'{') {
            self.handler.on_class_string_disjunction_enter(start);

            let mut i = 0;
            let mut may_contain_strings = false;
            loop {
                if self.consume_class_string(i)?.may_contain_strings {
                    may_contain_strings = true;
                }
                i += 1;
                if !self.eat(b'|') {
                    break;
                }
            }

            if self.eat(b'}') {
                self.handler
                    .on_class_string_disjunction_leave(start, self.pos());
                return Ok(Some(SetResult::new(may_contain_strings)));
            }
            return self.raise_as(
                "Unterminated class string disjunction",
                oxc_text::STRING_DISJUNCTION,
                start as usize,
            );
        }
        Ok(None)
    }

    fn consume_class_string(&mut self, i: u32) -> Consumed<SetResult> {
        let start = self.pos();
        let mut count = 0u32;
        self.handler.on_string_alternative_enter(start, i);
        while self.cp != EOF && self.consume_class_set_character()? {
            count = count.saturating_add(1);
        }
        self.handler
            .on_string_alternative_leave(start, self.pos(), i);
        Ok(SetResult::new(count != 1))
    }

    fn consume_class_set_character(&mut self) -> Consumed {
        let start = self.index;
        let cp = self.cp;
        if (cp != self.next_code_point() || !is_class_set_reserved_double_punctuator_character(cp))
            && cp != EOF
            && !is_class_set_syntax_character(cp)
        {
            self.last_int_value = cp;
            self.advance();
            self.handler
                .on_character(start as u32, self.pos(), cp as u32);
            return Ok(true);
        }
        if self.eat(b'\\') {
            if self.consume_character_escape()? {
                return Ok(true);
            }
            if is_class_set_reserved_punctuator(self.cp) {
                self.last_int_value = self.cp;
                self.advance();
                self.handler
                    .on_character(start as u32, self.pos(), self.last_int_value as u32);
                return Ok(true);
            }
            if self.eat(b'b') {
                self.last_int_value = 0x08;
                self.handler.on_character(start as u32, self.pos(), 0x08);
                return Ok(true);
            }
            self.rewind(start);
        }
        Ok(false)
    }

    fn eat_group_name(&mut self) -> Consumed {
        let start = self.index;
        if self.eat(b'<') {
            if self.eat_regexp_identifier_name()? && self.eat(b'>') {
                return Ok(true);
            }
            let oxc = self.oxc_rejects_group_name(start);
            return self.raise_with("Invalid capture group name", Some(oxc));
        }
        Ok(false)
    }

    /// `start` is the position of the `<`. The current character can't be part of a name, or isn't
    /// the expected `>`.
    #[cold]
    fn oxc_rejects_group_name(&mut self, start: usize) -> Oxc {
        let here = self.index;
        if self.is(b'\\') {
            // If it's a valid escape, it's for a character that isn't allowed in a name.
            self.advance();
            let is_escape = matches!(self.eat_regexp_unicode_escape_sequence(true), Ok(true));
            let end = if is_escape { self.index } else { here + 1 };
            self.rewind(here);
            return Oxc::new(oxc_text::UNICODE_ESCAPE, here, end);
        }
        if !self.unicode_mode()
            && is_lead_surrogate(self.cp)
            && is_trail_surrogate(self.next_code_point())
        {
            return Oxc::new(oxc_text::SURROGATE_PAIR, here, here + 4);
        }
        Oxc::new(oxc_text::GROUP_NAME, start, here)
    }

    fn eat_regexp_identifier_name(&mut self) -> Consumed {
        if self.eat_regexp_identifier_char(true)? {
            self.last_str_value.clear();
            strings::push_codepoint_wtf8(&mut self.last_str_value, self.last_int_value as u32);
            while self.eat_regexp_identifier_char(false)? {
                strings::push_codepoint_wtf8(&mut self.last_str_value, self.last_int_value as u32);
            }
            return Ok(true);
        }
        Ok(false)
    }

    /// `eatRegExpIdentifierStart` and `eatRegExpIdentifierPart`
    fn eat_regexp_identifier_char(&mut self, first: bool) -> Consumed {
        let start = self.index;
        let force_u_flag = !self.unicode_mode() && self.ecma_version() >= 2020;
        let mut cp = self.cp;
        self.advance();

        if cp == i32::from(b'\\') && self.eat_regexp_unicode_escape_sequence(force_u_flag)? {
            cp = self.last_int_value;
        } else if force_u_flag && is_lead_surrogate(cp) && is_trail_surrogate(self.cp) {
            cp = combine_surrogate_pair(cp, self.cp);
            self.advance();
        }

        if if first {
            is_identifier_start_char(cp)
        } else {
            is_identifier_part_char(cp)
        } {
            self.last_int_value = cp;
            return Ok(true);
        }

        if self.index != start {
            self.rewind(start);
        }
        Ok(false)
    }

    fn eat_c_control_letter(&mut self) -> bool {
        let start = self.index;
        if self.eat(b'c') {
            if self.eat_control_letter() {
                return true;
            }
            self.rewind(start);
        }
        false
    }

    fn eat_zero(&mut self) -> bool {
        if self.is(b'0') && !is_decimal_digit(self.next_code_point()) {
            self.last_int_value = 0;
            self.advance();
            return true;
        }
        false
    }

    fn eat_control_escape(&mut self) -> bool {
        for (byte, value) in [
            (b'f', 0x0C),
            (b'n', 0x0A),
            (b'r', 0x0D),
            (b't', 0x09),
            (b'v', 0x0B),
        ] {
            if self.eat(byte) {
                self.last_int_value = value;
                return true;
            }
        }
        false
    }

    fn eat_control_letter(&mut self) -> bool {
        let cp = self.cp;
        if is_latin_letter(cp) {
            self.advance();
            self.last_int_value = cp % 0x20;
            return true;
        }
        false
    }

    fn eat_regexp_unicode_escape_sequence(&mut self, force_u_flag: bool) -> Consumed {
        let start = self.index;
        let u_flag = force_u_flag || self.unicode_mode();

        if self.eat(b'u') {
            if (u_flag && self.eat_regexp_unicode_surrogate_pair_escape())
                || self.eat_fixed_hex_digits(4)
                || (u_flag && self.eat_regexp_unicode_code_point_escape())
            {
                return Ok(true);
            }
            if self.strict() || u_flag {
                // Without a flag this is inside a group name, and oxc hasn't consumed the `u` yet.
                let read = usize::from(self.unicode_mode());
                let oxc = Oxc::new(oxc_text::UNICODE_ESCAPE, start - 1 + read, start + read);
                return self.raise_with("Invalid unicode escape", Some(oxc));
            }
            self.rewind(start);
        }
        Ok(false)
    }

    fn eat_regexp_unicode_surrogate_pair_escape(&mut self) -> bool {
        let start = self.index;
        if self.eat_fixed_hex_digits(4) {
            let lead = self.last_int_value;
            if is_lead_surrogate(lead)
                && self.eat(b'\\')
                && self.eat(b'u')
                && self.eat_fixed_hex_digits(4)
            {
                let trail = self.last_int_value;
                if is_trail_surrogate(trail) {
                    self.last_int_value = combine_surrogate_pair(lead, trail);
                    return true;
                }
            }
            self.rewind(start);
        }
        false
    }

    fn eat_regexp_unicode_code_point_escape(&mut self) -> bool {
        let start = self.index;
        if self.eat(b'{')
            && self.eat_hex_digits()
            && self.eat(b'}')
            && (0..=0x10FFFF).contains(&self.last_int_value)
        {
            return true;
        }
        self.rewind(start);
        false
    }

    fn eat_identity_escape(&mut self) -> bool {
        let cp = self.cp;
        if self.is_valid_identity_escape(cp) {
            self.last_int_value = cp;
            self.advance();
            return true;
        }
        false
    }

    fn is_valid_identity_escape(&self, cp: i32) -> bool {
        if cp == EOF {
            return false;
        }
        if self.unicode_mode() {
            return is_syntax_character(cp) || cp == i32::from(b'/');
        }
        if self.strict() {
            return !is_id_continue(cp);
        }
        if self.n_flag {
            return !(cp == i32::from(b'c') || cp == i32::from(b'k'));
        }
        cp != i32::from(b'c')
    }

    fn eat_decimal_escape(&mut self) -> bool {
        self.last_int_value = 0;
        if (i32::from(b'1')..=i32::from(b'9')).contains(&self.cp) {
            while is_decimal_digit(self.cp) {
                self.last_int_value = self
                    .last_int_value
                    .saturating_mul(10)
                    .saturating_add(self.cp - i32::from(b'0'));
                self.advance();
            }
            return true;
        }
        false
    }

    fn eat_unicode_property_value_expression(
        &mut self,
        negate: bool,
    ) -> Consumed<Option<UnicodeProperty<'s>>> {
        let start = self.index;
        let version = self.ecma_version();

        if self.eat_while(is_unicode_property_name_character) && self.is(b'=') {
            let key = self.source.get(start..self.index).unwrap_or_default();
            self.advance();
            let value_start = self.index;
            if self.eat_while(is_unicode_property_value_character) {
                let value = self.source.get(value_start..self.index).unwrap_or_default();
                if unicode::is_valid_unicode_property(version, key, value)
                    && !(self.options.follows_engines
                        && matches!(value, b"Hrkt" | b"Katakana_Or_Hiragana"))
                {
                    return Ok(Some(UnicodeProperty::OfCharacters {
                        key,
                        value: Some(value),
                        negate,
                    }));
                }
                return self.raise_as(
                    "Invalid property name",
                    oxc_text::PROPERTY_NAME,
                    value_start,
                );
            }
        }
        self.rewind(start);

        if self.eat_while(is_unicode_property_value_character) {
            let name_or_value = self.source.get(start..self.index).unwrap_or_default();
            if unicode::is_valid_unicode_property(version, b"General_Category", name_or_value) {
                return Ok(Some(UnicodeProperty::OfCharacters {
                    key: b"General_Category",
                    value: Some(name_or_value),
                    negate,
                }));
            }
            if unicode::is_valid_lone_unicode_property(version, name_or_value)
                || self.options.follows_engines && name_or_value == b"WSpace"
            {
                return Ok(Some(UnicodeProperty::OfCharacters {
                    key: name_or_value,
                    value: None,
                    negate,
                }));
            }
            if self.unicode_sets_mode()
                && unicode::is_valid_lone_unicode_property_of_string(version, name_or_value)
            {
                return Ok(Some(UnicodeProperty::OfStrings { key: name_or_value }));
            }
            let oxc = if self.cp == EOF {
                Oxc::new(oxc_text::PROPERTY_ESCAPE, start - 3, self.index)
            } else if unicode::is_valid_lone_unicode_property_of_string(version, name_or_value) {
                let mut message = String::from("Invalid unicode property `");
                wtf8::push_lossy(&mut message, name_or_value);
                message.push('`');
                Oxc {
                    message: Cow::Owned(message),
                    ..Oxc::new(("", oxc_text::PROPERTY_OF_STRINGS), start, self.index)
                }
            } else {
                Oxc::new(oxc_text::PROPERTY_NAME_OR_VALUE, start, self.index)
            };
            return self.raise_with("Invalid property name", Some(oxc));
        }
        Ok(None)
    }

    /// Returns true if it ate any character.
    fn eat_while(&mut self, accept: fn(i32) -> bool) -> bool {
        let start = self.index;
        while accept(self.cp) {
            self.advance();
        }
        self.index != start
    }

    fn eat_hex_escape_sequence(&mut self) -> Consumed {
        let start = self.index;
        if self.eat(b'x') {
            if self.eat_fixed_hex_digits(2) {
                return Ok(true);
            }
            if self.strict() {
                let oxc = self.oxc_has_no_escape(start - 1);
                return self.raise_with("Invalid escape", oxc);
            }
            self.rewind(start);
        }
        Ok(false)
    }

    fn eat_decimal_digits(&mut self) -> bool {
        let start = self.index;
        self.last_number = 0.0;
        while is_decimal_digit(self.cp) {
            self.last_number = 10.0 * self.last_number + f64::from(digit_to_int(self.cp));
            self.advance();
        }
        self.index != start
    }

    fn eat_hex_digits(&mut self) -> bool {
        let start = self.index;
        self.last_int_value = 0;
        while is_hex_digit(self.cp) {
            self.last_int_value = self
                .last_int_value
                .saturating_mul(16)
                .saturating_add(digit_to_int(self.cp));
            self.advance();
        }
        self.index != start
    }

    fn eat_legacy_octal_escape_sequence(&mut self) -> bool {
        if self.eat_octal_digit() {
            let n1 = self.last_int_value;
            if self.eat_octal_digit() {
                let n2 = self.last_int_value;
                if n1 <= 3 && self.eat_octal_digit() {
                    self.last_int_value += n1 * 64 + n2 * 8;
                } else {
                    self.last_int_value = n1 * 8 + n2;
                }
            } else {
                self.last_int_value = n1;
            }
            return true;
        }
        false
    }

    fn eat_octal_digit(&mut self) -> bool {
        let cp = self.cp;
        if is_octal_digit(cp) {
            self.advance();
            self.last_int_value = cp - i32::from(b'0');
            return true;
        }
        self.last_int_value = 0;
        false
    }

    fn eat_fixed_hex_digits(&mut self, length: u32) -> bool {
        let start = self.index;
        self.last_int_value = 0;
        for _ in 0..length {
            let cp = self.cp;
            if !is_hex_digit(cp) {
                self.rewind(start);
                return false;
            }
            self.last_int_value = 16 * self.last_int_value + digit_to_int(cp);
            self.advance();
        }
        true
    }

    fn eat_modifiers(&mut self) -> bool {
        self.eat_while(is_regular_expression_modifier)
    }

    fn parse_modifiers(&mut self, start: usize, end: usize) -> Consumed<ModifierFlags> {
        let flags = self.parse_flags(start, end)?;
        Ok(ModifierFlags {
            ignore_case: flags.ignore_case,
            multiline: flags.multiline,
            dot_all: flags.dot_all,
        })
    }

    fn parse_flags(&mut self, start: usize, end: usize) -> Consumed<Flags> {
        let mut flags = Flags::default();
        let version = self.ecma_version();
        let mut i = start;
        while i < end {
            let (unit, width) = wtf8::unit_at(self.source, i);
            i += width;
            let flag = match u8::try_from(unit) {
                Ok(b'g') => Some(&mut flags.global),
                Ok(b'i') => Some(&mut flags.ignore_case),
                Ok(b'm') => Some(&mut flags.multiline),
                Ok(b'u') if version >= 2015 => Some(&mut flags.unicode),
                Ok(b'y') if version >= 2015 => Some(&mut flags.sticky),
                Ok(b's') if version >= 2018 => Some(&mut flags.dot_all),
                Ok(b'd') if version >= 2022 => Some(&mut flags.has_indices),
                Ok(b'v') if version >= 2024 => Some(&mut flags.unicode_sets),
                _ => None,
            };
            let mut message = match flag {
                Some(flag) if !*flag => {
                    *flag = true;
                    continue;
                }
                Some(_) => String::from("Duplicated flag '"),
                None => String::from("Invalid flag '"),
            };
            push_char(&mut message, unit as i32);
            message.push('\'');
            return self.raise_at(&message, start, None);
        }
        Ok(flags)
    }
}
