//! Parses regular expression literals the way an engine does and reports errors 1499 to 1538, plus
//! the scanner's errors about escapes and missing syntax (1005, 1125, 1126, 1198, 1199, 1487, 1488).
//!
//! Ported from TypeScript 7.1:
//! - regexp.go and unicodeproperties.go from the scanner
//! - `ReScanSlashToken`, `scanEscapeSequence`, `scanUnicodeEscape`, `scanIdentifier` and
//!   `scanIdentifierParts` from scanner.go, as far as regular expressions use them
//! - `checkGrammarRegularExpressionLiteral` from grammarchecks.go, which decides which of those errors are reported
//!
//! tsgo always enables Annex B, so its `anyUnicodeModeOrNonAnnexB` is `anyUnicodeMode`.

use super::errors_operators::language_version;
use super::explain::NOWHERE;
use super::sink::held;
use super::*;
use crate::resolve::ScriptTarget;
use bun_core::lexer::{is_identifier_part, is_identifier_start};
use std::borrow::Cow;

impl Checker<'_, '_> {
    /// `checkRegularExpressionLiteral`, `checkGrammarRegularExpressionLiteral`
    pub(super) fn check_grammar_regular_expression_literal(&mut self, file: FileId, e: ExprId) {
        let hir = self.hir(file);
        if has_parse_diagnostics(hir) {
            return;
        }
        let target = language_version(self);
        let mut scan_errors: Vec<RegExpError> = Vec::new();
        check_regular_expression_literal(&hir.text, hir[e].pos as usize, target, &mut scan_errors);
        for (start, end, code, args) in scan_errors {
            // `Did_you_mean_0` is attached to the previous error and has no file.
            match self.reported.last_mut() {
                Some(last) if code == 1369 => {
                    last.add_related_info(Reported::new(NOWHERE, code, held(args)));
                }
                _ => {
                    let diagnostic = Reported::new((file, start, end), code, held(args));
                    self.add_diagnostic(diagnostic.with_class(DiagnosticClass::TypeScriptGrammar));
                }
            }
        }
    }
}

/// An error's start, end, code and message arguments.
type RegExpError = (u32, u32, u32, Vec<Vec<u8>>);

const HAS_INDICES: u8 = 1 << 0; // d
const GLOBAL: u8 = 1 << 1; // g
const IGNORE_CASE: u8 = 1 << 2; // i
const MULTILINE: u8 = 1 << 3; // m
const DOT_ALL: u8 = 1 << 4; // s
const UNICODE: u8 = 1 << 5; // u
const UNICODE_SETS: u8 = 1 << 6; // v
const STICKY: u8 = 1 << 7; // y
const ANY_UNICODE_MODE: u8 = UNICODE | UNICODE_SETS;
const MODIFIERS: u8 = IGNORE_CASE | MULTILINE | DOT_ALL;

/// `charCodeToRegExpFlag`
fn regexp_flag(ch: u32) -> Option<u8> {
    Some(match u8::try_from(ch).ok()? {
        b'd' => HAS_INDICES,
        b'g' => GLOBAL,
        b'i' => IGNORE_CASE,
        b'm' => MULTILINE,
        b's' => DOT_ALL,
        b'u' => UNICODE,
        b'v' => UNICODE_SETS,
        b'y' => STICKY,
        _ => return None,
    })
}

/// `utf8.RuneError`
const RUNE_ERROR: u32 = 0xFFFD;
const BACKSLASH: u32 = b'\\' as u32;

/// The value of a character class member. tsgo uses a string.
#[derive(Copy, Clone, PartialEq, Eq)]
enum ClassAtom {
    /// tsgo's `""`. The member is itself a class, such as `\d`.
    None,
    /// One character. Half of a surrogate pair counts as one.
    Char(u32),
    /// More than one character.
    Text,
}

/// Where an escape is. `Atom` is tsgo's `atomEscape`.
#[derive(Copy, Clone, PartialEq, Eq)]
enum EscapePlace {
    Atom,
    Class,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum ClassSetExpressionType {
    ClassIntersection,
    ClassSubtraction,
}

/// Which `scanClassSetOperand` call a `scanClassSetExpression` resumes after.
#[derive(Copy, Clone)]
enum ClassSetOperand {
    /// The first operand.
    First,
    /// The end of a range that starts at this position.
    RangeEnd(usize),
    /// Another operand of a union.
    Union,
    /// An operand of `scanClassSetSubExpression`.
    SubExpression(ClassSetExpressionType),
}

/// The locals of a `scanClassSetExpression` call and of the `scanClassSetSubExpression` it calls.
struct ClassSetExpression {
    is_character_complement: bool,
    expression_may_contain_strings: bool,
    /// `expressionMayContainStrings` of `scanClassSetSubExpression`.
    sub_expression_may_contain_strings: bool,
    start: usize,
    operand: ClassAtom,
    continues_after: ClassSetOperand,
}

/// `ReScanSlashToken` in its error-reporting mode. The first `/` is at `token_start`.
fn check_regular_expression_literal(
    text: &[u8],
    token_start: usize,
    target: ScriptTarget,
    scan_errors: &mut Vec<RegExpError>,
) {
    if text.get(token_start) != Some(&b'/') {
        return;
    }
    // Scan to the end first to read the flags. Here a `[` inside a class is ignored and a `]`
    // always closes the class, even with `v`.
    let start_of_body = token_start + 1;
    let mut p = start_of_body;
    let (mut in_escape, mut in_character_class, mut named_capture_groups) = (false, false, false);
    loop {
        // The parser reports an unterminated literal.
        let Some(&ch) = text.get(p) else { return };
        match ch {
            b'\n' | b'\r' => return,
            _ if in_escape => in_escape = false,
            b'/' if !in_character_class => break,
            b'[' => in_character_class = true,
            b'\\' => in_escape = true,
            b']' => in_character_class = false,
            b'(' if !in_character_class
                && text.get(p + 1) == Some(&b'?')
                && text.get(p + 2) == Some(&b'<')
                && !matches!(text.get(p + 3), Some(b'=' | b'!')) =>
            {
                named_capture_groups = true;
            }
            _ => {}
        }
        p += 1;
    }
    let mut parser = RegExpParser {
        text,
        pos: start_of_body,
        end: p,
        target,
        any_unicode_mode: false,
        unicode_sets_mode: false,
        named_capture_groups,
        may_contain_strings: false,
        number_of_capturing_groups: 0,
        group_specifiers: Vec::new(),
        group_name_references: Vec::new(),
        decimal_escapes: Vec::new(),
        named_capturing_groups: Vec::new(),
        pending_low_surrogate: 0,
        last_error: None,
        scan_errors,
    };
    p += 1;
    let mut flags = 0u8;
    while p < text.len() {
        let (ch, size) = decode_rune(&text[p..]);
        if ch == RUNE_ERROR || !is_identifier_part(ch) {
            break;
        }
        match regexp_flag(ch) {
            None => parser.error(1499, p, size),
            Some(flag) if flags & flag != 0 => parser.error(1500, p, size),
            Some(flag) if (flags | flag) & ANY_UNICODE_MODE == ANY_UNICODE_MODE => {
                parser.error(1502, p, size)
            }
            Some(flag) => {
                flags |= flag;
                parser.check_flag_availability(flag, p, size);
            }
        }
        p += size;
    }
    parser.any_unicode_mode = flags & ANY_UNICODE_MODE != 0;
    parser.unicode_sets_mode = flags & UNICODE_SETS != 0;
    parser.run();
}

/// The state of the alternative that contains a group, while the group's disjunction is scanned.
struct OpenGroup {
    /// `isPreviousTermQuantifiable` after the group.
    is_quantifiable: bool,
    /// Length of `named_capturing_groups` at the start of the alternative.
    alternative_names: usize,
    /// Number of names that earlier alternatives of the enclosing disjunctions defined.
    disjunction_names: usize,
}

/// `regExpParser`, plus the parts of its underlying `Scanner` that it uses.
struct RegExpParser<'a> {
    text: &'a [u8],
    pos: usize,
    /// Position of the `/` that ends the body.
    end: usize,
    target: ScriptTarget,
    any_unicode_mode: bool,
    unicode_sets_mode: bool,
    /// True if the pattern contains a `(?<name>`.
    named_capture_groups: bool,
    /// See `scan_class_set_expression`.
    may_contain_strings: bool,
    /// Counts both named and unnamed groups.
    number_of_capturing_groups: usize,
    /// The names of all named capturing groups.
    group_specifiers: Vec<Cow<'a, [u8]>>,
    /// For each `\k<name>`: the name's span and the name.
    group_name_references: Vec<(usize, usize, Cow<'a, [u8]>)>,
    /// For each `\1`: the number's span and the number.
    decimal_escapes: Vec<(usize, usize, usize)>,
    /// Indexes into `group_specifiers` of the groups in the alternatives being parsed. tsgo has a
    /// stack of sets, one per alternative.
    named_capturing_groups: Vec<usize>,
    /// Without `u` or `v`, a character above U+FFFF counts as two. This is the second half, set
    /// when the first half was returned without advancing.
    pending_low_surrogate: u32,
    /// Position of the most recently reported error.
    last_error: Option<usize>,
    scan_errors: &'a mut Vec<RegExpError>,
}

impl<'a> RegExpParser<'a> {
    /// Reports an error, with the filter that `checkGrammarRegularExpressionLiteral` applies to the
    /// scanner's errors: an error at the same position as the previous one is dropped.
    fn error(&mut self, code: u32, start: usize, length: usize) {
        self.error_with(code, start, length, Vec::new);
    }

    /// Same as `error`, for a message with arguments.
    fn error_with(
        &mut self,
        code: u32,
        start: usize,
        length: usize,
        args: impl FnOnce() -> Vec<Vec<u8>>,
    ) {
        if self.last_error != Some(start) {
            self.last_error = Some(start);
            let end = match length {
                0 => super::explain::NO_LENGTH,
                _ => (start + length) as u32,
            };
            self.scan_errors.push((start as u32, end, code, args()));
        }
    }

    /// Adds `Did_you_mean_0` with the entry of `candidates` that `name` may be a misspelling of.
    /// `checkGrammarRegularExpressionLiteral` attaches it to the previous error, and only if that
    /// error covers the same text.
    fn suggest<'c>(
        &mut self,
        start: usize,
        length: usize,
        name: &[u8],
        candidates: impl Iterator<Item = &'c [u8]>,
    ) {
        let (start, end) = (start as u32, (start + length) as u32);
        if self
            .scan_errors
            .last()
            .is_some_and(|last| (last.0, last.1) == (start, end))
            && let Some(suggestion) = spelling_suggestion(name, candidates)
        {
            self.scan_errors.push((start, end, 1369, vec![suggestion]));
        }
    }

    /// Reports 1508 for the character `ch` at `start`.
    fn error_unexpected(&mut self, start: usize, ch: u8) {
        self.error_with(1508, start, 1, || vec![vec![ch]]);
    }

    /// `char`. Returns `None` where tsgo returns -1, at the end of the body.
    #[inline]
    fn peek(&self) -> Option<u8> {
        self.peek_at(0)
    }

    /// `charAt`
    #[inline]
    fn peek_at(&self, offset: usize) -> Option<u8> {
        if self.pos + offset < self.end {
            Some(self.text[self.pos + offset])
        } else {
            None
        }
    }

    /// `checkRegularExpressionFlagAvailability`
    fn check_flag_availability(&mut self, flag: u8, pos: usize, size: usize) {
        let (available_from, name) = match flag {
            HAS_INDICES => (ScriptTarget::ES2022, "es2022"),
            DOT_ALL => (ScriptTarget::ES2018, "es2018"),
            UNICODE_SETS => (ScriptTarget::ES2024, "es2024"),
            _ => return,
        };
        if self.target < available_from {
            self.error_with(1501, pos, size, || vec![name.as_bytes().to_vec()]);
        }
    }

    /// `run`
    fn run(&mut self) {
        self.scan_disjunction();
        let group_specifiers = std::mem::take(&mut self.group_specifiers);
        for (pos, end, name) in &std::mem::take(&mut self.group_name_references) {
            if !group_specifiers.contains(name) {
                self.error_with(1532, *pos, *end - *pos, || vec![name.to_vec()]);
                let names = group_specifiers.iter().map(|specifier| &specifier[..]);
                self.suggest(*pos, *end - *pos, name, names);
            }
        }
        // With Annex B, a number greater than the number of groups is an octal escape or literal
        // digits. It's most likely a mistake anyway.
        for (pos, end, value) in std::mem::take(&mut self.decimal_escapes) {
            if value > self.number_of_capturing_groups {
                let groups = self.number_of_capturing_groups;
                self.error_with(
                    if self.number_of_capturing_groups > 0 {
                        1533
                    } else {
                        1534
                    },
                    pos,
                    end - pos,
                    || vec![super::sink::number_text(groups)],
                );
            }
        }
    }

    /// `scanDisjunction`: `Alternative ('|' Alternative)*`. A group's disjunction is scanned by the
    /// same loop. tsgo recurses instead, on a stack that grows.
    fn scan_disjunction(&mut self) {
        let mut open_groups: Vec<OpenGroup> = Vec::new();
        // `disjunctionNames` of every open disjunction, innermost last.
        let mut disjunction_names: Vec<usize> = Vec::new();
        let mut is_previous_term_quantifiable = false;
        let mut outer = self.named_capturing_groups.len();
        loop {
            let is_in_group = !open_groups.is_empty();
            let opened = self.scan_alternative(is_in_group, is_previous_term_quantifiable);
            is_previous_term_quantifiable = false;
            if let Some(is_quantifiable) = opened {
                open_groups.push(OpenGroup {
                    is_quantifiable,
                    alternative_names: outer,
                    disjunction_names: disjunction_names.len(),
                });
                outer = self.named_capturing_groups.len();
                continue;
            }
            disjunction_names.extend(self.named_capturing_groups.drain(outer..));
            if self.peek() == Some(b'|') {
                self.pos += 1;
                continue;
            }
            let Some(group) = open_groups.pop() else {
                return;
            };
            // One of the group's alternatives matches, so the rest of the enclosing alternative sees all their names.
            self.named_capturing_groups
                .extend(disjunction_names.drain(group.disjunction_names..));
            self.scan_expected_char(b')');
            is_previous_term_quantifiable = group.is_quantifiable;
            outer = group.alternative_names;
        }
    }

    /// `scanAlternative`: `Term*`, where a term is an assertion, or an atom with an optional quantifier.
    /// Returns `Some` if a group's disjunction is next. The value is `isPreviousTermQuantifiable` after the
    /// group, to pass back in when the alternative resumes. Returns `None` at the end of the alternative.
    fn scan_alternative(
        &mut self,
        is_in_group: bool,
        mut is_previous_term_quantifiable: bool,
    ) -> Option<bool> {
        while let Some(ch) = self.peek() {
            let start = self.pos;
            match ch {
                b'^' | b'$' => {
                    self.pos += 1;
                    is_previous_term_quantifiable = false;
                }
                b'\\' => {
                    self.pos += 1;
                    if matches!(self.peek(), Some(b'b' | b'B')) {
                        self.pos += 1;
                        is_previous_term_quantifiable = false;
                    } else {
                        self.scan_atom_escape();
                        is_previous_term_quantifiable = true;
                    }
                }
                b'(' => {
                    self.pos += 1;
                    if self.peek() == Some(b'?') {
                        self.pos += 1;
                        match self.peek() {
                            Some(b'=' | b'!') => {
                                self.pos += 1;
                                // In Annex B, `(?=Disjunction)` and `(?!Disjunction)` are quantifiable.
                                is_previous_term_quantifiable = !self.any_unicode_mode;
                            }
                            Some(b'<') => {
                                let group_name_start = self.pos;
                                self.pos += 1;
                                if matches!(self.peek(), Some(b'=' | b'!')) {
                                    self.pos += 1;
                                    is_previous_term_quantifiable = false;
                                } else {
                                    self.scan_group_name(false);
                                    self.scan_expected_char(b'>');
                                    if self.target < ScriptTarget::ES2018 {
                                        self.error(
                                            1503,
                                            group_name_start,
                                            self.pos - group_name_start,
                                        );
                                    }
                                    self.number_of_capturing_groups += 1;
                                    is_previous_term_quantifiable = true;
                                }
                            }
                            _ => {
                                let flags_start = self.pos;
                                let set_flags = self.scan_pattern_modifiers(0);
                                if self.peek() == Some(b'-') {
                                    self.pos += 1;
                                    self.scan_pattern_modifiers(set_flags);
                                    if self.pos == flags_start + 1 {
                                        self.error(1504, flags_start, self.pos - flags_start);
                                    }
                                }
                                if self.pos != flags_start && self.target < ScriptTarget::ES2025 {
                                    self.error_with(
                                        18062,
                                        flags_start,
                                        self.pos - flags_start,
                                        || vec![b"es2025".to_vec()],
                                    );
                                }
                                self.scan_expected_char(b':');
                                is_previous_term_quantifiable = true;
                            }
                        }
                    } else {
                        self.number_of_capturing_groups += 1;
                        is_previous_term_quantifiable = true;
                    }
                    return Some(is_previous_term_quantifiable);
                }
                b'{' | b'*' | b'+' | b'?' => {
                    if ch == b'{' && !self.scan_braced_quantifier() {
                        is_previous_term_quantifiable = true;
                        continue;
                    }
                    self.pos += 1;
                    if self.peek() == Some(b'?') {
                        // Non-greedy
                        self.pos += 1;
                    }
                    if !is_previous_term_quantifiable {
                        self.error(1507, start, self.pos - start);
                    }
                    is_previous_term_quantifiable = false;
                }
                b'.' => {
                    self.pos += 1;
                    is_previous_term_quantifiable = true;
                }
                b'[' => {
                    self.pos += 1;
                    if self.unicode_sets_mode {
                        self.scan_class_set_expression();
                    } else {
                        self.scan_class_ranges();
                        self.pending_low_surrogate = 0;
                    }
                    self.scan_expected_char(b']');
                    is_previous_term_quantifiable = true;
                }
                b')' if is_in_group => return None,
                b')' | b']' | b'}' => {
                    if self.any_unicode_mode || ch == b')' {
                        self.error_unexpected(self.pos, ch);
                    }
                    self.pos += 1;
                    is_previous_term_quantifiable = true;
                }
                b'/' | b'|' => return None,
                _ => {
                    self.scan_source_character();
                    is_previous_term_quantifiable = true;
                }
            }
        }
        None
    }

    /// The `{` case of `scanAlternative`. Returns true if the `{` opens a quantifier, with the closing
    /// token next. Returns false if it's an ordinary character, as are the characters consumed after it.
    fn scan_braced_quantifier(&mut self) -> bool {
        let start = self.pos;
        self.pos += 1;
        let digits_start = self.pos;
        let min = self.scan_digits();
        if !self.any_unicode_mode && min.is_empty() {
            return false;
        }
        if self.peek() == Some(b',') {
            self.pos += 1;
            let max = self.scan_digits();
            if min.is_empty() {
                if !max.is_empty() || self.peek() == Some(b'}') {
                    self.error(1505, digits_start, 0);
                } else {
                    self.error_unexpected(start, b'{');
                    return false;
                }
            } else if !max.is_empty()
                && compare_decimal_strings(min, max).is_gt()
                && (self.any_unicode_mode || self.peek() == Some(b'}'))
            {
                self.error(1506, digits_start, self.pos - digits_start);
            }
        } else if min.is_empty() {
            if self.any_unicode_mode {
                self.error_unexpected(start, b'{');
            }
            return false;
        }
        if self.peek() != Some(b'}') {
            if !self.any_unicode_mode {
                return false;
            }
            self.error_with(1005, self.pos, 0, || vec![b"}".to_vec()]);
            self.pos -= 1;
        }
        true
    }

    /// `scanPatternModifiers`: the flags in `(?ims-ims:`
    fn scan_pattern_modifiers(&mut self, mut curr_flags: u8) -> u8 {
        while self.pos < self.end {
            let (ch, size) = decode_rune(&self.text[self.pos..]);
            if ch == RUNE_ERROR || !is_identifier_part(ch) {
                break;
            }
            match regexp_flag(ch) {
                None => self.error(1499, self.pos, size),
                Some(flag) if curr_flags & flag != 0 => self.error(1500, self.pos, size),
                Some(flag) if flag & MODIFIERS == 0 => self.error(1509, self.pos, size),
                Some(flag) => curr_flags |= flag,
            }
            self.pos += size;
        }
        curr_flags
    }

    /// `scanAtomEscape`: after the backslash, a number, a class, a character, or `k<name>`.
    fn scan_atom_escape(&mut self) {
        match self.peek() {
            Some(b'k') => {
                self.pos += 1;
                if self.peek() == Some(b'<') {
                    self.pos += 1;
                    self.scan_group_name(true);
                    self.scan_expected_char(b'>');
                } else if self.any_unicode_mode || self.named_capture_groups {
                    self.error(1510, self.pos - 2, 2);
                }
            }
            Some(b'q') if self.unicode_sets_mode => {
                self.pos += 1;
                self.error(1511, self.pos - 2, 2);
            }
            _ => {
                if !self.scan_character_class_escape() && !self.scan_decimal_escape() {
                    self.scan_character_escape(EscapePlace::Atom);
                }
            }
        }
    }

    /// `scanDecimalEscape`: `[1-9] [0-9]*`
    fn scan_decimal_escape(&mut self) -> bool {
        if !matches!(self.peek(), Some(b'1'..=b'9')) {
            return false;
        }
        let start = self.pos;
        let digits = self.scan_digits();
        let value = digits.iter().fold(0usize, |value, &digit| {
            value
                .saturating_mul(10)
                .saturating_add(usize::from(digit - b'0'))
        });
        self.decimal_escapes.push((start, self.pos, value));
        true
    }

    /// `scanCharacterEscape`: after the backslash, `c` and a letter, a syntax character, or an
    /// escape that `scan_escape_sequence` handles.
    fn scan_character_escape(&mut self, place: EscapePlace) -> ClassAtom {
        let Some(ch) = self.peek() else {
            self.error(1513, self.pos - 1, 1);
            return ClassAtom::Char(BACKSLASH);
        };
        match ch {
            b'c' => {
                self.pos += 1;
                let ch = self.peek();
                if let Some(letter) = ch
                    && letter.is_ascii_alphabetic()
                {
                    self.pos += 1;
                    return ClassAtom::Char(u32::from(letter & 0x1f));
                }
                if self.any_unicode_mode {
                    self.error(1512, self.pos - 2, 2);
                } else if place == EscapePlace::Atom {
                    self.pos -= 1;
                    return ClassAtom::Char(BACKSLASH);
                }
                ClassAtom::Char(ch.map_or(RUNE_ERROR, u32::from))
            }
            b'^' | b'$' | b'/' | b'\\' | b'.' | b'*' | b'+' | b'?' | b'(' | b')' | b'[' | b']'
            | b'{' | b'}' | b'|' => {
                self.pos += 1;
                ClassAtom::Char(u32::from(ch))
            }
            _ => {
                // Back up to the backslash.
                self.pos -= 1;
                self.scan_escape_sequence(place)
            }
        }
    }

    /// `scanEscapeSequence`, at the backslash, with the flags that `scanCharacterEscape` passes it:
    /// `RegularExpression`, `AnnexB`, `AnyUnicodeMode` in that mode, and `AtomEscape` outside a class.
    fn scan_escape_sequence(&mut self, place: EscapePlace) -> ClassAtom {
        let start = self.pos;
        self.pos += 1;
        let Some(ch) = self.peek() else {
            self.error(1126, self.pos, 0);
            return ClassAtom::None;
        };
        self.pos += 1;
        let is_octal_digit = |ch: Option<u8>| matches!(ch, Some(b'0'..=b'7'));
        match ch {
            b'0'..=b'7' => {
                // `\08` is `\0` then `8`, but a zero before any digit still counts as an octal escape.
                if ch == b'0' && !self.peek().is_some_and(|next| next.is_ascii_digit()) {
                    return ClassAtom::Char(0);
                }
                // `\1`, `\17`, `\177`; `\4`, `\47`, but not `\477`.
                if ch <= b'3' && is_octal_digit(self.peek()) {
                    self.pos += 1;
                }
                if is_octal_digit(self.peek()) {
                    self.pos += 1;
                }
                let code = self.text[start + 1..self.pos]
                    .iter()
                    .fold(0u32, |code, &digit| code * 8 + u32::from(digit - b'0'));
                self.error_with(
                    if place == EscapePlace::Class && ch != b'0' {
                        1536
                    } else {
                        1487
                    },
                    start,
                    self.pos - start,
                    || {
                        let digit = |nibble: u32| b"0123456789abcdef"[nibble as usize & 15];
                        vec![vec![b'\\', b'x', digit(code >> 4), digit(code)]]
                    },
                );
                ClassAtom::Char(code)
            }
            b'8' | b'9' => {
                let text = self.text;
                let end = self.pos;
                self.error_with(
                    match place {
                        EscapePlace::Atom => 1488,
                        EscapePlace::Class => 1537,
                    },
                    start,
                    end - start,
                    || vec![text[start..end].to_vec()],
                );
                ClassAtom::Char(u32::from(ch))
            }
            b'b' => ClassAtom::Char(0x08),
            b't' => ClassAtom::Char(0x09),
            b'n' => ClassAtom::Char(0x0A),
            b'v' => ClassAtom::Char(0x0B),
            b'f' => ClassAtom::Char(0x0C),
            b'r' => ClassAtom::Char(0x0D),
            b'\'' | b'"' => ClassAtom::Char(u32::from(ch)),
            b'u' => {
                let extended = self.peek() == Some(b'{');
                self.pos -= 2;
                let code_point = self.scan_unicode_escape(true);
                if extended {
                    if !self.any_unicode_mode {
                        self.error(1538, start, self.pos - start);
                    }
                    return code_point.map_or(ClassAtom::Text, ClassAtom::Char);
                }
                let Some(code_point) = code_point else {
                    return ClassAtom::Text;
                };
                // With `u` or `v`, two four-digit escapes that form a surrogate pair are one
                // character. Braced escapes never pair up, and nothing pairs up without those flags.
                if (0xD800..=0xDBFF).contains(&code_point)
                    && self.any_unicode_mode
                    && self.peek() == Some(b'\\')
                    && self.peek_at(1) == Some(b'u')
                    && self.peek_at(2) != Some(b'{')
                {
                    let saved_pos = self.pos;
                    if let Some(next) = self.scan_unicode_escape(true)
                        && (0xDC00..=0xDFFF).contains(&next)
                    {
                        return ClassAtom::Char(
                            0x10000 + ((code_point - 0xD800) << 10) + (next - 0xDC00),
                        );
                    }
                    self.pos = saved_pos;
                }
                ClassAtom::Char(code_point)
            }
            b'x' => {
                while self.pos < start + 4 {
                    if !self.peek().is_some_and(|digit| digit.is_ascii_hexdigit()) {
                        self.error(1125, self.pos, 0);
                        return ClassAtom::Text;
                    }
                    self.pos += 1;
                }
                ClassAtom::Char(parse_hex(&self.text[start + 2..self.pos]))
            }
            b'\r' => {
                if self.peek() == Some(b'\n') {
                    self.pos += 1;
                }
                ClassAtom::None
            }
            b'\n' => ClassAtom::None,
            _ => {
                let mut ch = u32::from(ch);
                if ch >= 0x80 {
                    self.pos -= 1;
                    let (decoded, size) = decode_rune(&self.text[self.pos..]);
                    ch = decoded;
                    self.pos += size;
                }
                if ch == 0x2028 || ch == 0x2029 {
                    return ClassAtom::None;
                }
                if self.any_unicode_mode {
                    self.error(1535, start, self.pos - start);
                }
                ClassAtom::Char(ch)
            }
        }
    }

    /// `scanUnicodeEscape`, at the backslash of a `\u`. Returns `None` where tsgo returns -1.
    fn scan_unicode_escape(&mut self, should_emit_invalid_escape_error: bool) -> Option<u32> {
        self.pos += 2;
        let start = self.pos;
        let extended = self.peek() == Some(b'{');
        if extended {
            self.pos += 1;
        }
        // `scanHexDigits`: exactly four digits, or one or more in braces.
        let digits_start = self.pos;
        while (extended || self.pos < digits_start + 4)
            && self.peek().is_some_and(|digit| digit.is_ascii_hexdigit())
        {
            self.pos += 1;
        }
        let min_count = if extended { 1 } else { 4 };
        if self.pos - digits_start < min_count {
            if should_emit_invalid_escape_error {
                self.error(1125, self.pos, 0);
            }
            return None;
        }
        let value = parse_hex(&self.text[digits_start..self.pos]);
        if extended {
            let mut is_invalid_extended_escape = false;
            if value > 0x10FFFF {
                if should_emit_invalid_escape_error {
                    self.error(1198, start + 1, self.pos - start - 1);
                }
                is_invalid_extended_escape = true;
            }
            match self.peek() {
                Some(b'}') => self.pos += 1,
                next => {
                    if should_emit_invalid_escape_error {
                        self.error(if next.is_none() { 1126 } else { 1199 }, self.pos, 0);
                    }
                    is_invalid_extended_escape = true;
                }
            }
            if is_invalid_extended_escape {
                return None;
            }
        }
        Some(value)
    }

    /// `peekUnicodeEscape`, at a backslash.
    fn peek_unicode_escape(&mut self) -> Option<u32> {
        if self.peek_at(1) != Some(b'u') {
            return None;
        }
        let save_pos = self.pos;
        let code_point = self.scan_unicode_escape(false);
        self.pos = save_pos;
        code_point
    }

    /// `scanGroupName`, past the `<`.
    fn scan_group_name(&mut self, is_reference: bool) {
        let start = self.pos;
        let Some(name) = self.scan_identifier() else {
            self.error(1514, self.pos, 0);
            return;
        };
        if is_reference {
            self.group_name_references.push((start, self.pos, name));
        } else if self
            .named_capturing_groups
            .iter()
            .any(|&group| self.group_specifiers[group] == name)
        {
            self.error(1515, start, self.pos - start);
        } else {
            // An earlier group of this name can only be in another alternative. Below ES2018 the group is an error already.
            if (ScriptTarget::ES2018..ScriptTarget::ES2025).contains(&self.target)
                && self.group_specifiers.contains(&name)
            {
                self.error_with(18063, start, self.pos - start, || vec![b"es2025".to_vec()]);
            }
            self.named_capturing_groups
                .push(self.group_specifiers.len());
            self.group_specifiers.push(name);
        }
    }

    /// `scanIdentifier`, `scanIdentifierParts` for a group name. Returns the name with its escapes decoded.
    fn scan_identifier(&mut self) -> Option<Cow<'a, [u8]>> {
        let text = self.text;
        let start = self.pos;
        let (mut ch, mut size) = decode_rune(&text[self.pos..]);
        let mut name = Vec::new();
        if is_identifier_start(ch) {
            loop {
                self.pos += size;
                (ch, size) = decode_rune(&text[self.pos..]);
                if !is_identifier_part(ch) {
                    break;
                }
            }
            if ch != BACKSLASH {
                return Some(Cow::Borrowed(&text[start..self.pos]));
            }
            name.extend_from_slice(&text[start..self.pos]);
        } else if ch == BACKSLASH {
            let escaped = self.scan_identifier_escape(is_identifier_start)?;
            name.extend_from_slice(escaped.encode_utf8(&mut [0; 4]).as_bytes());
        } else {
            return None;
        }
        let mut start = self.pos;
        loop {
            let (ch, size) = decode_rune(&text[self.pos..]);
            if is_identifier_part(ch) {
                self.pos += size;
                continue;
            }
            let escape_start = self.pos;
            if ch == BACKSLASH
                && let Some(escaped) = self.scan_identifier_escape(is_identifier_part)
            {
                name.extend_from_slice(&text[start..escape_start]);
                name.extend_from_slice(escaped.encode_utf8(&mut [0; 4]).as_bytes());
                start = self.pos;
                continue;
            }
            break;
        }
        name.extend_from_slice(&text[start..self.pos]);
        Some(Cow::Owned(name))
    }

    /// `scanIdentifierEscape`, at a backslash. A group name may also spell a character as two `\uXXXX` surrogates,
    /// with or without `u` or `v`.
    fn scan_identifier_escape(&mut self, is_valid: fn(u32) -> bool) -> Option<char> {
        let escaped = self.peek_unicode_escape()?;
        if is_valid(escaped) {
            self.scan_unicode_escape(true);
            return char::from_u32(escaped);
        }
        if self.peek_at(2) == Some(b'{') || !(0xD800..=0xDBFF).contains(&escaped) {
            return None;
        }
        let save_pos = self.pos;
        self.scan_unicode_escape(false);
        if self.peek() == Some(b'\\')
            && self.peek_at(2) != Some(b'{')
            && let Some(low @ 0xDC00..=0xDFFF) = self.peek_unicode_escape()
        {
            let code_point = 0x10000 + ((escaped - 0xD800) << 10) + (low - 0xDC00);
            if is_valid(code_point) {
                self.scan_unicode_escape(false);
                return char::from_u32(code_point);
            }
        }
        self.pos = save_pos;
        None
    }

    /// `isClassContentExit` for the next character.
    fn is_class_content_exit(&self) -> bool {
        matches!(self.peek(), None | Some(b']'))
    }

    /// `scanClassRanges`: `'^'? (ClassAtom ('-' ClassAtom)?)*`
    fn scan_class_ranges(&mut self) {
        self.pending_low_surrogate = 0;
        if self.peek() == Some(b'^') {
            self.pos += 1;
        }
        while !self.is_class_content_exit() {
            let min_start = self.pos;
            let min_character = self.scan_class_atom();
            if self.peek() != Some(b'-') {
                continue;
            }
            self.pos += 1;
            if self.is_class_content_exit() {
                return;
            }
            if min_character == ClassAtom::None && self.any_unicode_mode {
                self.error(1516, min_start, self.pos - 1 - min_start);
            }
            let max_start = self.pos;
            let max_character = self.scan_class_atom();
            if max_character == ClassAtom::None && self.any_unicode_mode {
                self.error(1516, max_start, self.pos - max_start);
                continue;
            }
            // tsgo decodes the empty string as U+FFFD with length 0, which equals the string's
            // length, so it's compared like a single character.
            let max_character = if max_character == ClassAtom::None {
                ClassAtom::Char(RUNE_ERROR)
            } else {
                max_character
            };
            if let (ClassAtom::Char(min), ClassAtom::Char(max)) = (min_character, max_character)
                && min > max
            {
                self.error(1517, min_start, self.pos - min_start);
            }
        }
    }

    /// True if `--` or `&&` is next.
    fn is_at_class_set_operator(&self) -> bool {
        matches!(
            (self.peek(), self.peek_at(1)),
            (Some(b'-'), Some(b'-')) | (Some(b'&'), Some(b'&'))
        )
    }

    /// `scanClassSetExpression`: `'^'? (ClassUnion | ClassIntersection | ClassSubtraction)`, the contents of
    /// brackets with `v`. A nested class is scanned by the same loop. tsgo recurses instead, on a stack that grows.
    ///
    /// Sets `may_contain_strings` to true if the expression can match more than one character at a time:
    /// - a union, if any operand can
    /// - an intersection, if all operands can
    /// - a subtraction, if the first operand can
    /// - `\q{..}`, unless every alternative is one character
    /// - `\p{..}`, if it's a property of strings
    fn scan_class_set_expression(&mut self) {
        let mut enclosing: Vec<ClassSetExpression> = Vec::new();
        let (mut class, mut calls_operand) = self.start_class_set_expression();
        loop {
            let operand = if calls_operand {
                self.scan_class_set_operand()
            } else {
                // Finish the `scanClassSetOperand` that called this expression.
                let Some(outer) = enclosing.pop() else {
                    return;
                };
                class = outer;
                self.scan_expected_char(b']');
                Some(ClassAtom::None)
            };
            match operand {
                Some(operand) => {
                    calls_operand = self.continue_class_set_expression(&mut class, operand);
                }
                None => {
                    let (nested, nested_calls_operand) = self.start_class_set_expression();
                    enclosing.push(std::mem::replace(&mut class, nested));
                    calls_operand = nested_calls_operand;
                }
            }
        }
    }

    /// `scanClassSetExpression` up to its first `scanClassSetOperand` call. The flag is false if it
    /// returned without making that call.
    fn start_class_set_expression(&mut self) -> (ClassSetExpression, bool) {
        let is_character_complement = self.peek() == Some(b'^');
        if is_character_complement {
            self.pos += 1;
        }
        let mut class = ClassSetExpression {
            is_character_complement,
            expression_may_contain_strings: false,
            sub_expression_may_contain_strings: false,
            start: self.pos,
            operand: ClassAtom::None,
            continues_after: ClassSetOperand::First,
        };
        if self.is_class_content_exit() {
            return (class, false);
        }
        if self.is_at_class_set_operator() {
            self.error(1520, self.pos, 0);
            self.may_contain_strings = false;
            let calls_operand = self.continue_class_set_expression(&mut class, ClassAtom::None);
            return (class, calls_operand);
        }
        (class, true)
    }

    /// `scanClassSetExpression` from where `scanClassSetOperand` returned `operand` up to the next
    /// call. Returns false if it returned without another call.
    fn continue_class_set_expression(
        &mut self,
        class: &mut ClassSetExpression,
        operand: ClassAtom,
    ) -> bool {
        let is_character_complement = class.is_character_complement;
        match class.continues_after {
            ClassSetOperand::First => {
                class.operand = operand;
                match self.peek() {
                    Some(b'-') => {
                        if self.peek_at(1) == Some(b'-') {
                            if is_character_complement && self.may_contain_strings {
                                self.error(1518, class.start, self.pos - class.start);
                            }
                            class.expression_may_contain_strings = self.may_contain_strings;
                            class.sub_expression_may_contain_strings = self.may_contain_strings;
                            return self.scan_class_set_sub_expression(
                                class,
                                ClassSetExpressionType::ClassSubtraction,
                            );
                        }
                    }
                    Some(b'&') => {
                        if self.peek_at(1) == Some(b'&') {
                            class.sub_expression_may_contain_strings = self.may_contain_strings;
                            return self.scan_class_set_sub_expression(
                                class,
                                ClassSetExpressionType::ClassIntersection,
                            );
                        }
                    }
                    _ => {
                        if is_character_complement && self.may_contain_strings {
                            self.error(1518, class.start, self.pos - class.start);
                        }
                        class.expression_may_contain_strings = self.may_contain_strings;
                    }
                }
                self.scan_class_union(class, false)
            }
            ClassSetOperand::RangeEnd(second_start) => {
                if is_character_complement && self.may_contain_strings {
                    self.error(1518, second_start, self.pos - second_start);
                }
                class.expression_may_contain_strings |= self.may_contain_strings;
                if operand == ClassAtom::None {
                    self.error(1516, second_start, self.pos - second_start);
                } else if let (ClassAtom::Char(min), ClassAtom::Char(max)) =
                    (class.operand, operand)
                    && min > max
                {
                    self.error(1517, class.start, self.pos - class.start);
                }
                self.scan_class_union(class, true)
            }
            ClassSetOperand::Union => {
                class.operand = operand;
                if is_character_complement && self.may_contain_strings {
                    self.error(1518, class.start, self.pos - class.start);
                }
                class.expression_may_contain_strings |= self.may_contain_strings;
                self.scan_class_union(class, false)
            }
            ClassSetOperand::SubExpression(expression_type) => {
                if expression_type == ClassSetExpressionType::ClassIntersection {
                    class.sub_expression_may_contain_strings &= self.may_contain_strings;
                }
                self.scan_class_set_sub_expression(class, expression_type)
            }
        }
    }

    /// `scanClassSetExpression`'s loop up to the next `scanClassSetOperand` call. Returns false if it
    /// returned without another call. With `is_after_range`, the loop resumes after its `switch`.
    fn scan_class_union(
        &mut self,
        class: &mut ClassSetExpression,
        mut is_after_range: bool,
    ) -> bool {
        while let Some(ch) = self.peek() {
            let is_at_switch = !std::mem::take(&mut is_after_range);
            match ch {
                b'-' if is_at_switch => {
                    self.pos += 1;
                    if self.is_class_content_exit() {
                        break;
                    }
                    if self.peek() == Some(b'-') {
                        self.pos += 1;
                        self.error(1519, self.pos - 2, 2);
                        class.start = self.pos - 2;
                        class.operand = ClassAtom::Text;
                        continue;
                    }
                    if class.operand == ClassAtom::None {
                        self.error(1516, class.start, self.pos - 1 - class.start);
                    }
                    class.continues_after = ClassSetOperand::RangeEnd(self.pos);
                    return true;
                }
                b'&' if is_at_switch && self.peek_at(1) == Some(b'&') => {
                    class.start = self.pos;
                    self.pos += 2;
                    self.error(1519, self.pos - 2, 2);
                    if self.peek() == Some(b'&') {
                        self.error_unexpected(self.pos, ch);
                        self.pos += 1;
                    }
                    class.operand = ClassAtom::Text;
                    continue;
                }
                _ => {}
            }
            if self.is_class_content_exit() {
                break;
            }
            class.start = self.pos;
            if !self.is_at_class_set_operator() {
                class.continues_after = ClassSetOperand::Union;
                return true;
            }
            self.error(1519, self.pos, 2);
            self.pos += 2;
            class.operand = ClassAtom::Text;
        }
        self.may_contain_strings =
            !class.is_character_complement && class.expression_may_contain_strings;
        false
    }

    /// `scanClassSetSubExpression`: `('&&' ClassSetOperand)+` or `('--' ClassSetOperand)+`, after
    /// an operand and up to the next `scanClassSetOperand` call. Returns false if it returned
    /// without another call, and so did the `scanClassSetExpression` that called it.
    fn scan_class_set_sub_expression(
        &mut self,
        class: &mut ClassSetExpression,
        expression_type: ClassSetExpressionType,
    ) -> bool {
        if !self.is_class_content_exit() {
            match self.peek() {
                Some(b'-') => {
                    self.pos += 1;
                    if self.peek() == Some(b'-') {
                        self.pos += 1;
                        if expression_type != ClassSetExpressionType::ClassSubtraction {
                            self.error(1519, self.pos - 2, 2);
                        }
                    } else {
                        self.error(1519, self.pos - 1, 1);
                    }
                }
                Some(b'&') => {
                    self.pos += 1;
                    if self.peek() == Some(b'&') {
                        self.pos += 1;
                        if expression_type != ClassSetExpressionType::ClassIntersection {
                            self.error(1519, self.pos - 2, 2);
                        }
                        if self.peek() == Some(b'&') {
                            self.error_unexpected(self.pos, b'&');
                            self.pos += 1;
                        }
                    } else {
                        self.error_unexpected(self.pos - 1, b'&');
                    }
                }
                // Expected the operator.
                _ => self.error_with(1005, self.pos, 0, || {
                    vec![
                        match expression_type {
                            ClassSetExpressionType::ClassSubtraction => b"--",
                            ClassSetExpressionType::ClassIntersection => b"&&",
                        }
                        .to_vec(),
                    ]
                }),
            }
            if !self.is_class_content_exit() {
                class.continues_after = ClassSetOperand::SubExpression(expression_type);
                return true;
            }
            self.error(1520, self.pos, 0);
        }
        self.may_contain_strings = class.sub_expression_may_contain_strings;
        if expression_type == ClassSetExpressionType::ClassIntersection {
            if class.is_character_complement && self.may_contain_strings {
                self.error(1518, class.start, self.pos - class.start);
            }
            class.expression_may_contain_strings = self.may_contain_strings;
        }
        self.may_contain_strings =
            !class.is_character_complement && class.expression_may_contain_strings;
        false
    }

    /// `scanClassSetOperand`: a class in brackets, a class escape, `\q{..}`, or a character.
    /// Returns `None` if the contents of a class in brackets are next.
    fn scan_class_set_operand(&mut self) -> Option<ClassAtom> {
        self.may_contain_strings = false;
        Some(match self.peek() {
            Some(b'[') => {
                self.pos += 1;
                return None;
            }
            Some(b'\\') => {
                self.pos += 1;
                if self.scan_character_class_escape() {
                    return Some(ClassAtom::None);
                }
                if self.peek() == Some(b'q') {
                    self.pos += 1;
                    if self.peek() == Some(b'{') {
                        self.pos += 1;
                        self.scan_class_string_disjunction_contents();
                        self.scan_expected_char(b'}');
                        return Some(ClassAtom::None);
                    }
                    self.error(1521, self.pos - 2, 2);
                    return Some(ClassAtom::Char(u32::from(b'q')));
                }
                self.pos -= 1;
                self.scan_class_set_character()
            }
            _ => self.scan_class_set_character(),
        })
    }

    /// `scanClassStringDisjunctionContents`: `ClassSetCharacter* ('|' ClassSetCharacter*)*`, past the `{` of `\q{`.
    fn scan_class_string_disjunction_contents(&mut self) {
        let mut character_count = 0;
        while let Some(ch) = self.peek() {
            match ch {
                b'}' => {
                    if character_count != 1 {
                        self.may_contain_strings = true;
                    }
                    return;
                }
                b'|' => {
                    if character_count != 1 {
                        self.may_contain_strings = true;
                    }
                    self.pos += 1;
                    character_count = 0;
                }
                _ => {
                    self.scan_class_set_character();
                    character_count += 1;
                }
            }
        }
    }

    /// `scanClassSetCharacter`: an escape, or a character that's neither a class syntax character
    /// nor a doubled punctuator.
    fn scan_class_set_character(&mut self) -> ClassAtom {
        let Some(ch) = self.peek() else {
            return ClassAtom::None;
        };
        if ch == b'\\' {
            self.pos += 1;
            return match self.peek() {
                Some(b'b') => {
                    self.pos += 1;
                    ClassAtom::Char(0x08)
                }
                Some(
                    inner @ (b'&' | b'-' | b'!' | b'#' | b'%' | b',' | b':' | b';' | b'<' | b'='
                    | b'>' | b'@' | b'`' | b'~'),
                ) => {
                    self.pos += 1;
                    ClassAtom::Char(u32::from(inner))
                }
                _ => self.scan_character_escape(EscapePlace::Class),
            };
        }
        if self.peek_at(1) == Some(ch)
            && matches!(
                ch,
                b'&' | b'!'
                    | b'#'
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
                    | b'`'
                    | b'~'
            )
        {
            self.error(1522, self.pos, 2);
            self.pos += 2;
            return ClassAtom::Text;
        }
        if matches!(
            ch,
            b'/' | b'(' | b')' | b'[' | b']' | b'{' | b'}' | b'-' | b'|'
        ) {
            self.error_unexpected(self.pos, ch);
            self.pos += 1;
            return ClassAtom::Char(u32::from(ch));
        }
        self.scan_source_character()
    }

    /// `scanClassAtom`: any character but `\` and `]`, or an escape: `\b`, `\-`, a class, a character.
    fn scan_class_atom(&mut self) -> ClassAtom {
        if self.peek() != Some(b'\\') {
            return self.scan_source_character();
        }
        self.pos += 1;
        match self.peek() {
            Some(b'b') => {
                self.pos += 1;
                ClassAtom::Char(0x08)
            }
            Some(b'-') => {
                self.pos += 1;
                ClassAtom::Char(u32::from(b'-'))
            }
            _ if self.scan_character_class_escape() => ClassAtom::None,
            _ => self.scan_character_escape(EscapePlace::Class),
        }
    }

    /// `scanCharacterClassEscape`: after the backslash, one of `dDsSwW`, or `p` or `P` and a
    /// property in braces.
    fn scan_character_class_escape(&mut self) -> bool {
        let start = self.pos - 1;
        let is_character_complement = match self.peek() {
            Some(b'd' | b'D' | b's' | b'S' | b'w' | b'W') => {
                self.pos += 1;
                return true;
            }
            Some(b'P') => true,
            Some(b'p') => false,
            _ => return false,
        };
        self.pos += 1;
        if self.peek() == Some(b'{') {
            self.pos += 1;
            let property_name_or_value_start = self.pos;
            let property_name_or_value = self.scan_word_characters();
            if self.peek() == Some(b'=') {
                let values = NON_BINARY_UNICODE_PROPERTIES.get(property_name_or_value);
                if self.pos == property_name_or_value_start {
                    self.error(1523, self.pos, 0);
                } else if values.is_none() {
                    self.error(
                        1524,
                        property_name_or_value_start,
                        property_name_or_value.len(),
                    );
                    // `getSpellingSuggestionForUnicodePropertyName`
                    self.suggest(
                        property_name_or_value_start,
                        property_name_or_value.len(),
                        property_name_or_value,
                        NON_BINARY_UNICODE_PROPERTIES.keys(),
                    );
                }
                self.pos += 1;
                let property_value_start = self.pos;
                let property_value = self.scan_word_characters();
                if self.pos == property_value_start {
                    self.error(1525, self.pos, 0);
                } else if let Some(&value_set) = values
                    && !match value_set {
                        UnicodeValueSet::GeneralCategory => {
                            GENERAL_CATEGORY_VALUES.contains(property_value)
                        }
                        UnicodeValueSet::Script => SCRIPT_VALUES.contains(property_value),
                    }
                {
                    let (start, length) = (property_value_start, property_value.len());
                    self.error(1526, start, length);
                    // `getSpellingSuggestionForUnicodePropertyValue`
                    match value_set {
                        UnicodeValueSet::GeneralCategory => self.suggest(
                            start,
                            length,
                            property_value,
                            GENERAL_CATEGORY_VALUES.iter(),
                        ),
                        UnicodeValueSet::Script => {
                            self.suggest(start, length, property_value, SCRIPT_VALUES.iter())
                        }
                    }
                }
            } else if self.pos == property_name_or_value_start {
                self.error(1527, self.pos, 0);
            } else if BINARY_UNICODE_PROPERTIES_OF_STRINGS.contains(property_name_or_value) {
                if !self.unicode_sets_mode {
                    self.error(
                        1528,
                        property_name_or_value_start,
                        property_name_or_value.len(),
                    );
                } else if is_character_complement {
                    self.error(
                        1518,
                        property_name_or_value_start,
                        property_name_or_value.len(),
                    );
                } else {
                    self.may_contain_strings = true;
                }
            } else if !GENERAL_CATEGORY_VALUES.contains(property_name_or_value)
                && !BINARY_UNICODE_PROPERTIES.contains(property_name_or_value)
            {
                self.error(
                    1529,
                    property_name_or_value_start,
                    property_name_or_value.len(),
                );
                // `getSpellingSuggestionForUnicodePropertyNameOrValue`
                self.suggest(
                    property_name_or_value_start,
                    property_name_or_value.len(),
                    property_name_or_value,
                    GENERAL_CATEGORY_VALUES
                        .iter()
                        .chain(BINARY_UNICODE_PROPERTIES.iter())
                        .chain(BINARY_UNICODE_PROPERTIES_OF_STRINGS.iter()),
                );
            }
            self.scan_expected_char(b'}');
            if !self.any_unicode_mode {
                self.error(1530, start, self.pos - start);
            }
        } else if self.any_unicode_mode {
            self.error_with(1531, self.pos - 2, 2, || {
                vec![vec![if is_character_complement { b'P' } else { b'p' }]]
            });
        } else {
            self.pos -= 1;
            return false;
        }
        true
    }

    /// `scanWordCharacters`
    fn scan_word_characters(&mut self) -> &'a [u8] {
        let text = self.text;
        let start = self.pos;
        while self
            .peek()
            .is_some_and(|ch| ch.is_ascii_alphanumeric() || ch == b'_')
        {
            self.pos += 1;
        }
        &text[start..self.pos]
    }

    /// `scanSourceCharacter`
    fn scan_source_character(&mut self) -> ClassAtom {
        if self.pos >= self.end {
            return ClassAtom::None;
        }
        let (ch, size) = decode_rune(&self.text[self.pos..]);
        // A U+FFFD in the text has length 3. Only the one of length 1 stands for invalid UTF-8.
        let is_invalid = ch == RUNE_ERROR && size == 1;
        if self.any_unicode_mode {
            self.pos += size;
            return if is_invalid {
                ClassAtom::None
            } else {
                ClassAtom::Char(ch)
            };
        }
        if self.pending_low_surrogate != 0 {
            self.pos += size;
            return ClassAtom::Char(std::mem::take(&mut self.pending_low_surrogate));
        }
        if is_invalid {
            // Invalid UTF-8: consume one byte.
            self.pos += 1;
            return ClassAtom::Char(u32::from(self.text[self.pos - 1]));
        }
        if ch > 0xFFFF {
            self.pending_low_surrogate = 0xDC00 + ((ch - 0x10000) & 0x3FF);
            return ClassAtom::Char(0xD800 + ((ch - 0x10000) >> 10));
        }
        self.pos += size;
        ClassAtom::Char(ch)
    }

    /// `scanExpectedChar`
    fn scan_expected_char(&mut self, ch: u8) {
        if self.peek() == Some(ch) {
            self.pos += 1;
        } else {
            self.error_with(1005, self.pos, 0, || vec![vec![ch]]);
        }
    }

    /// `scanDigits`
    fn scan_digits(&mut self) -> &'a [u8] {
        let text = self.text;
        let start = self.pos;
        while self.peek().is_some_and(|ch| ch.is_ascii_digit()) {
            self.pos += 1;
        }
        &text[start..self.pos]
    }
}

/// `compareDecimalStrings`. Handles numbers of any length.
fn compare_decimal_strings(a: &[u8], b: &[u8]) -> std::cmp::Ordering {
    fn without_leading_zeros(digits: &[u8]) -> &[u8] {
        &digits[digits
            .iter()
            .position(|&digit| digit != b'0')
            .unwrap_or(digits.len())..]
    }
    let (a, b) = (without_leading_zeros(a), without_leading_zeros(b));
    a.len().cmp(&b.len()).then_with(|| a.cmp(b))
}

/// `strconv.ParseInt(digits, 16, 32)`. Saturates, so an overflowing value is only known to be large.
fn parse_hex(digits: &[u8]) -> u32 {
    digits.iter().fold(0u32, |value, &digit| {
        value
            .saturating_mul(16)
            .saturating_add(char::from(digit).to_digit(16).unwrap_or(0))
    })
}

/// `utf8.DecodeRuneInString`: the first character and its length in bytes. Invalid UTF-8 yields
/// U+FFFD with length 1. Empty input yields U+FFFD with length 0.
fn decode_rune(text: &[u8]) -> (u32, usize) {
    let Some(&first) = text.first() else {
        return (RUNE_ERROR, 0);
    };
    let (size, least, bits) = match first {
        0x00..=0x7F => return (u32::from(first), 1),
        0xC2..=0xDF => (2, 0x80, first & 0x1F),
        0xE0..=0xEF => (3, 0x800, first & 0x0F),
        0xF0..=0xF4 => (4, 0x10000, first & 0x07),
        _ => return (RUNE_ERROR, 1),
    };
    let Some(rest) = text.get(1..size) else {
        return (RUNE_ERROR, 1);
    };
    let mut ch = u32::from(bits);
    for &byte in rest {
        if byte & 0xC0 != 0x80 {
            return (RUNE_ERROR, 1);
        }
        ch = (ch << 6) | u32::from(byte & 0x3F);
    }
    if ch < least || char::from_u32(ch).is_none() {
        return (RUNE_ERROR, 1);
    }
    (ch, size)
}

#[inline(never)]
fn runes_of(text: &[u8]) -> Vec<char> {
    if text.is_ascii() {
        return text.iter().map(|&byte| char::from(byte)).collect();
    }
    let invalid = |chunk: &std::str::Utf8Chunk| !chunk.invalid().is_empty();
    text.utf8_chunks()
        .flat_map(|c| c.valid().chars().chain(invalid(&c).then_some('\u{FFFD}')))
        .collect()
}

/// `GetSpellingSuggestion`
pub fn get_spelling_suggestion<'c, T: Copy>(
    name: &[u8],
    candidates: impl Iterator<Item = T>,
    get_name: impl Fn(T) -> &'c [u8],
    compare: impl Fn(T, T) -> std::cmp::Ordering,
) -> Option<T> {
    let mut closest = Closest::to(name);
    let mut best: Option<T> = None;
    for candidate in candidates {
        let is_better = match closest.compare_with(get_name(candidate)) {
            None => false,
            Some(std::cmp::Ordering::Less) => true,
            Some(_) => best.is_none_or(|best| compare(candidate, best).is_lt()),
        };
        if is_better {
            best = Some(candidate);
        }
    }
    best
}

/// The same for both cases of a letter.
fn class_of(byte: u8) -> usize {
    usize::from(byte.to_ascii_lowercase() & 63)
}

/// The part of `GetSpellingSuggestion` that only looks at the names.
struct Closest<'n> {
    name: &'n [u8],
    name_runes: Vec<char>,
    maximum_length_difference: usize,
    /// For each [`class_of`] a character, the positions in the name that hold one. Only for up to 64 ASCII characters.
    positions: Option<[u64; 64]>,
    /// The distance of the closest candidate so far. Candidates farther away than this aren't suggested.
    best_distance: f64,
}

impl<'n> Closest<'n> {
    fn to(name: &'n [u8]) -> Self {
        let name_runes = runes_of(name);
        let positions = (name.len() <= 64 && name.is_ascii()).then(|| {
            let mut positions = [0; 64];
            for (at, &byte) in name.iter().enumerate() {
                positions[class_of(byte)] |= 1 << at;
            }
            positions
        });
        Closest {
            name,
            maximum_length_difference: 2.max((name_runes.len() as f64 * 0.34) as usize),
            positions,
            best_distance: (name_runes.len() as f64 * 0.4).floor() + 0.9,
            name_runes,
        }
    }

    /// How far `candidate_name` is from the name, unless it's farther away than `best_distance` or isn't compared at all.
    #[inline(never)]
    fn distance_of(&self, candidate_name: &[u8]) -> Option<f64> {
        let name_runes = &self.name_runes[..];
        if candidate_name.is_empty()
            || candidate_name.len().abs_diff(name_runes.len()) > self.maximum_length_difference
            || candidate_name == self.name
        {
            return None;
        }
        // FOR SPEED: a character outside the longest common subsequence, whatever its case, is inserted or deleted on the
        // way from one name to the other, which costs 1. Most names of a like length hold too many of them.
        if let Some(positions) = &self.positions
            && candidate_name.is_ascii()
        {
            let unmatched = candidate_name.iter().fold(u64::MAX, |unmatched, &byte| {
                let matched = unmatched & positions[class_of(byte)];
                unmatched.wrapping_add(matched) | (unmatched - matched)
            });
            let common = unmatched.count_zeros() as usize;
            if (name_runes.len() + candidate_name.len() - 2 * common) as f64 > self.best_distance {
                return None;
            }
        }
        let candidate_runes = runes_of(candidate_name);
        // Two-letter names are easy to distinguish, unless they differ only by case.
        let lower = |runes: &[char]| {
            runes
                .iter()
                .flat_map(|c| c.to_lowercase())
                .collect::<Vec<_>>()
        };
        if candidate_name.len() < 3 && lower(&candidate_runes) != lower(name_runes) {
            return None;
        }
        levenshtein_with_max(name_runes, &candidate_runes, self.best_distance)
    }

    /// Returns `Less` if `candidate_name` is closer to the name than every candidate before it, and `None` if it can't
    /// be suggested.
    fn compare_with(&mut self, candidate_name: &[u8]) -> Option<std::cmp::Ordering> {
        let distance = self.distance_of(candidate_name)?;
        if distance < self.best_distance {
            self.best_distance = distance;
            return Some(std::cmp::Ordering::Less);
        }
        Some(std::cmp::Ordering::Equal)
    }
}

/// `GetSpellingSuggestionForStrings`
pub(super) fn spelling_suggestion<'c>(
    name: &[u8],
    candidates: impl Iterator<Item = &'c [u8]>,
) -> Option<Vec<u8>> {
    get_spelling_suggestion(name, candidates, |c| c, |a, b| a.cmp(b)).map(|best| best.to_vec())
}

/// `levenshteinWithMax`: a substitution costs 2, and a case change costs almost nothing. Returns
/// `None` where tsgo returns -1, when the distance exceeds `max_value`.
fn levenshtein_with_max(s1: &[char], s2: &[char], max_value: f64) -> Option<f64> {
    let mut previous: Vec<f64> = (0..=s2.len()).map(|j| j as f64).collect();
    let mut current = vec![0.0; s2.len() + 1];
    let big = max_value + 0.01;
    for (i, &c1) in s1.iter().enumerate() {
        let row = (i + 1) as f64;
        let min_j = if row > max_value {
            (row - max_value).ceil() as usize
        } else {
            1
        };
        let max_j = ((max_value + row).floor() as usize).min(s2.len());
        let mut col_min = row;
        current[0] = row;
        for cell in &mut current[1..min_j.min(s2.len() + 1)] {
            *cell = big;
        }
        for j in min_j..=max_j {
            let c2 = s2[j - 1];
            let distance = if c1 == c2 {
                previous[j - 1]
            } else {
                let differs_by_case = match c1.is_ascii() && c2.is_ascii() {
                    true => c1.eq_ignore_ascii_case(&c2),
                    false => c1.to_lowercase().eq(c2.to_lowercase()),
                };
                let substitution = previous[j - 1] + if differs_by_case { 0.1 } else { 2.0 };
                (previous[j] + 1.0)
                    .min(current[j - 1] + 1.0)
                    .min(substitution)
            };
            current[j] = distance;
            col_min = col_min.min(distance);
        }
        for cell in &mut current[(max_j + 1).min(s2.len() + 1)..] {
            *cell = big;
        }
        if col_min > max_value {
            return None;
        }
        std::mem::swap(&mut previous, &mut current);
    }
    let distance = previous[s2.len()];
    (distance <= max_value).then_some(distance)
}

#[derive(Clone, Copy)]
enum UnicodeValueSet {
    GeneralCategory,
    Script,
}

bun_core::comptime_string_map! {
    /// `nonBinaryUnicodeProperties`: maps a property name or alias to its value set.
    static NON_BINARY_UNICODE_PROPERTIES: UnicodeValueSet = {
        b"General_Category" => UnicodeValueSet::GeneralCategory, b"gc" => UnicodeValueSet::GeneralCategory,
        b"Script" => UnicodeValueSet::Script, b"sc" => UnicodeValueSet::Script,
        b"Script_Extensions" => UnicodeValueSet::Script, b"scx" => UnicodeValueSet::Script,
    };
}

bun_core::comptime_string_set! {
    /// `binaryUnicodeProperties`: https://tc39.es/ecma262/#table-binary-unicode-properties
    static BINARY_UNICODE_PROPERTIES = {
        "ASCII", "ASCII_Hex_Digit", "AHex", "Alphabetic", "Alpha", "Any", "Assigned", "Bidi_Control", "Bidi_C", "Bidi_Mirrored",
        "Bidi_M", "Case_Ignorable", "CI", "Cased", "Changes_When_Casefolded", "CWCF", "Changes_When_Casemapped", "CWCM",
        "Changes_When_Lowercased", "CWL", "Changes_When_NFKC_Casefolded", "CWKCF", "Changes_When_Titlecased", "CWT",
        "Changes_When_Uppercased", "CWU", "Dash", "Default_Ignorable_Code_Point", "DI", "Deprecated", "Dep", "Diacritic", "Dia",
        "Emoji", "Emoji_Component", "EComp", "Emoji_Modifier", "EMod", "Emoji_Modifier_Base", "EBase", "Emoji_Presentation",
        "EPres", "Extended_Pictographic", "ExtPict", "Extender", "Ext", "Grapheme_Base", "Gr_Base", "Grapheme_Extend", "Gr_Ext",
        "Hex_Digit", "Hex", "IDS_Binary_Operator", "IDSB", "IDS_Trinary_Operator", "IDST", "ID_Continue", "IDC", "ID_Start", "IDS",
        "Ideographic", "Ideo", "Join_Control", "Join_C", "Logical_Order_Exception", "LOE", "Lowercase", "Lower", "Math",
        "Noncharacter_Code_Point", "NChar", "Pattern_Syntax", "Pat_Syn", "Pattern_White_Space", "Pat_WS", "Quotation_Mark", "QMark",
        "Radical", "Regional_Indicator", "RI", "Sentence_Terminal", "STerm", "Soft_Dotted", "SD", "Terminal_Punctuation", "Term",
        "Unified_Ideograph", "UIdeo", "Uppercase", "Upper", "Variation_Selector", "VS", "White_Space", "space", "XID_Continue",
        "XIDC", "XID_Start", "XIDS",
    };
}

bun_core::comptime_string_set! {
    /// `binaryUnicodePropertiesOfStrings`: https://tc39.es/ecma262/#table-binary-unicode-properties-of-strings
    static BINARY_UNICODE_PROPERTIES_OF_STRINGS = {
        "Basic_Emoji", "Emoji_Keycap_Sequence", "RGI_Emoji_Modifier_Sequence", "RGI_Emoji_Flag_Sequence", "RGI_Emoji_Tag_Sequence",
        "RGI_Emoji_ZWJ_Sequence", "RGI_Emoji",
    };
}

bun_core::comptime_string_set! {
    /// `valuesOfNonBinaryUnicodeProperties["General_Category"]`
    static GENERAL_CATEGORY_VALUES = {
        "C", "Other", "Cc", "Control", "cntrl", "Cf", "Format", "Cn", "Unassigned", "Co", "Private_Use", "Cs", "Surrogate", "L",
        "Letter", "LC", "Cased_Letter", "Ll", "Lowercase_Letter", "Lm", "Modifier_Letter", "Lo", "Other_Letter", "Lt",
        "Titlecase_Letter", "Lu", "Uppercase_Letter", "M", "Mark", "Combining_Mark", "Mc", "Spacing_Mark", "Me", "Enclosing_Mark",
        "Mn", "Nonspacing_Mark", "N", "Number", "Nd", "Decimal_Number", "digit", "Nl", "Letter_Number", "No", "Other_Number", "P",
        "Punctuation", "punct", "Pc", "Connector_Punctuation", "Pd", "Dash_Punctuation", "Pe", "Close_Punctuation", "Pf",
        "Final_Punctuation", "Pi", "Initial_Punctuation", "Po", "Other_Punctuation", "Ps", "Open_Punctuation", "S", "Symbol", "Sc",
        "Currency_Symbol", "Sk", "Modifier_Symbol", "Sm", "Math_Symbol", "So", "Other_Symbol", "Z", "Separator", "Zl",
        "Line_Separator", "Zp", "Paragraph_Separator", "Zs", "Space_Separator",
    };
}

bun_core::comptime_string_set! {
    /// `scriptValues`: Unicode 15.1
    static SCRIPT_VALUES = {
        "Adlm", "Adlam", "Aghb", "Caucasian_Albanian", "Ahom", "Arab", "Arabic", "Armi", "Imperial_Aramaic", "Armn", "Armenian",
        "Avst", "Avestan", "Bali", "Balinese", "Bamu", "Bamum", "Bass", "Bassa_Vah", "Batk", "Batak", "Beng", "Bengali", "Bhks",
        "Bhaiksuki", "Bopo", "Bopomofo", "Brah", "Brahmi", "Brai", "Braille", "Bugi", "Buginese", "Buhd", "Buhid", "Cakm", "Chakma",
        "Cans", "Canadian_Aboriginal", "Cari", "Carian", "Cham", "Cher", "Cherokee", "Chrs", "Chorasmian", "Copt", "Coptic", "Qaac",
        "Cpmn", "Cypro_Minoan", "Cprt", "Cypriot", "Cyrl", "Cyrillic", "Deva", "Devanagari", "Diak", "Dives_Akuru", "Dogr", "Dogra",
        "Dsrt", "Deseret", "Dupl", "Duployan", "Egyp", "Egyptian_Hieroglyphs", "Elba", "Elbasan", "Elym", "Elymaic", "Ethi",
        "Ethiopic", "Geor", "Georgian", "Glag", "Glagolitic", "Gong", "Gunjala_Gondi", "Gonm", "Masaram_Gondi", "Goth", "Gothic",
        "Gran", "Grantha", "Grek", "Greek", "Gujr", "Gujarati", "Guru", "Gurmukhi", "Hang", "Hangul", "Hani", "Han", "Hano",
        "Hanunoo", "Hatr", "Hatran", "Hebr", "Hebrew", "Hira", "Hiragana", "Hluw", "Anatolian_Hieroglyphs", "Hmng", "Pahawh_Hmong",
        "Hmnp", "Nyiakeng_Puachue_Hmong", "Hrkt", "Katakana_Or_Hiragana", "Hung", "Old_Hungarian", "Ital", "Old_Italic", "Java",
        "Javanese", "Kali", "Kayah_Li", "Kana", "Katakana", "Kawi", "Khar", "Kharoshthi", "Khmr", "Khmer", "Khoj", "Khojki", "Kits",
        "Khitan_Small_Script", "Knda", "Kannada", "Kthi", "Kaithi", "Lana", "Tai_Tham", "Laoo", "Lao", "Latn", "Latin", "Lepc",
        "Lepcha", "Limb", "Limbu", "Lina", "Linear_A", "Linb", "Linear_B", "Lisu", "Lyci", "Lycian", "Lydi", "Lydian", "Mahj",
        "Mahajani", "Maka", "Makasar", "Mand", "Mandaic", "Mani", "Manichaean", "Marc", "Marchen", "Medf", "Medefaidrin", "Mend",
        "Mende_Kikakui", "Merc", "Meroitic_Cursive", "Mero", "Meroitic_Hieroglyphs", "Mlym", "Malayalam", "Modi", "Mong",
        "Mongolian", "Mroo", "Mro", "Mtei", "Meetei_Mayek", "Mult", "Multani", "Mymr", "Myanmar", "Nagm", "Nag_Mundari", "Nand",
        "Nandinagari", "Narb", "Old_North_Arabian", "Nbat", "Nabataean", "Newa", "Nkoo", "Nko", "Nshu", "Nushu", "Ogam", "Ogham",
        "Olck", "Ol_Chiki", "Orkh", "Old_Turkic", "Orya", "Oriya", "Osge", "Osage", "Osma", "Osmanya", "Ougr", "Old_Uyghur", "Palm",
        "Palmyrene", "Pauc", "Pau_Cin_Hau", "Perm", "Old_Permic", "Phag", "Phags_Pa", "Phli", "Inscriptional_Pahlavi", "Phlp",
        "Psalter_Pahlavi", "Phnx", "Phoenician", "Plrd", "Miao", "Prti", "Inscriptional_Parthian", "Rjng", "Rejang", "Rohg",
        "Hanifi_Rohingya", "Runr", "Runic", "Samr", "Samaritan", "Sarb", "Old_South_Arabian", "Saur", "Saurashtra", "Sgnw",
        "SignWriting", "Shaw", "Shavian", "Shrd", "Sharada", "Sidd", "Siddham", "Sind", "Khudawadi", "Sinh", "Sinhala", "Sogd",
        "Sogdian", "Sogo", "Old_Sogdian", "Sora", "Sora_Sompeng", "Soyo", "Soyombo", "Sund", "Sundanese", "Sylo", "Syloti_Nagri",
        "Syrc", "Syriac", "Tagb", "Tagbanwa", "Takr", "Takri", "Tale", "Tai_Le", "Talu", "New_Tai_Lue", "Taml", "Tamil", "Tang",
        "Tangut", "Tavt", "Tai_Viet", "Telu", "Telugu", "Tfng", "Tifinagh", "Tglg", "Tagalog", "Thaa", "Thaana", "Thai", "Tibt",
        "Tibetan", "Tirh", "Tirhuta", "Tnsa", "Tangsa", "Toto", "Ugar", "Ugaritic", "Vaii", "Vai", "Vith", "Vithkuqi", "Wara",
        "Warang_Citi", "Wcho", "Wancho", "Xpeo", "Old_Persian", "Xsux", "Cuneiform", "Yezi", "Yezidi", "Yiii", "Yi", "Zanb",
        "Zanabazar_Square", "Zinh", "Inherited", "Qaai", "Zyyy", "Common", "Zzzz", "Unknown",
    };
}

#[cfg(test)]
mod spelling_tests {
    use super::{Closest, levenshtein_with_max, runes_of};

    fn names() -> Vec<Vec<u8>> {
        let written: [&[u8]; 12] = [
            b"parseInt",
            b"parseFloat",
            b"queueMicrotask",
            b"Promise",
            b"promises",
            b"total_sum",
            b"$total",
            b"ab",
            b"Ab",
            b"x1",
            b"lastIndexOf",
            "na\u{ef}ve".as_bytes(),
        ];
        let mut names: Vec<Vec<u8>> = written.iter().map(|name| name.to_vec()).collect();
        let mut state = 1u32;
        for name in written.iter().filter(|name| name.is_ascii()) {
            for _ in 0..24 {
                let mut changed = name.to_vec();
                for _ in 0..1 + state % 3 {
                    state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                    let at = (state >> 8) as usize % changed.len();
                    match state >> 28 {
                        0..=4 => changed.insert(at, b'a' + (state >> 16) as u8 % 26),
                        5..=8 if changed.len() > 1 => drop(changed.remove(at)),
                        9..=12 => changed[at] = b'A' + (state >> 16) as u8 % 26,
                        _ => changed[at] ^= 0x20 * u8::from(changed[at].is_ascii_alphabetic()),
                    }
                }
                names.push(changed);
            }
        }
        names
    }

    #[test]
    #[cfg_attr(miri, ignore = "no unsafe code, 76,000 pairs of names five times")]
    fn characters_refuse_only_names_that_are_too_far_apart() {
        let names = names();
        let mut accepted = 0;
        for name in &names {
            let runes = runes_of(name);
            let most = 2.max((runes.len() as f64 * 0.34) as usize);
            for candidate in &names {
                let is_compared = candidate.len().abs_diff(runes.len()) <= most
                    && candidate != name
                    && (candidate.len() >= 3 || candidate.eq_ignore_ascii_case(name));
                for best_distance in [0.9, 1.9, 2.9, 4.9, 6.9] {
                    let distance =
                        || levenshtein_with_max(&runes, &runes_of(candidate), best_distance);
                    let expected = is_compared.then(distance).flatten();
                    let closest = Closest {
                        best_distance,
                        ..Closest::to(name)
                    };
                    let found = closest.distance_of(candidate);
                    assert_eq!(found, expected, "{name:?} {candidate:?} {best_distance}");
                    accepted += usize::from(found.is_some());
                }
            }
        }
        assert!(accepted > 1000);
    }
}
