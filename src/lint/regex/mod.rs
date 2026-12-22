//! JavaScript regular expressions.
//!
//! - [`Regex`] does the matching. It's JavaScriptCore's `RegExp` without a VM (`bun_yarr`). Use it
//!   for the patterns that users write in rule options, and for the regular expressions that
//!   ESLint's and typescript-eslint's rules use themselves:
//!   `static PATTERN: LazyLock<Regex> = LazyLock::new(|| Regex::literal("/^_/u"));`
//! - [`parse_pattern`], [`parse_literal`], [`validate_pattern`], .. are `@eslint-community/regexpp`, for
//!   the rules about regular expressions. See [`ast`].
//!
//! # Matching
//!
//! All of ECMAScript 2025: the flags `dgimsuvy`, lookbehind, named groups including duplicates,
//! backreferences, modifiers, `\p{..}`, classes with the `v` flag, Annex B. A pattern is validated
//! here first, so error messages have regexpp's and V8's wording.
//!
//! | JavaScript | Here |
//! | --- | --- |
//! | `new RegExp(pattern, flags)` | [`Regex::new`], [`Regex::from_bytes`] |
//! | the same, for a pattern in a rule's options | [`Regex::from_option`], and [`Options::validate_patterns`](crate::options::Options::validate_patterns) |
//! | `/pattern/flags` | [`Regex::literal`] |
//! | `re.test(s)` | [`re.test(s)`](Regex::test) |
//! | `re.exec(s)`, `s.match(re)` without `g` | [`re.exec_at(s, 0)`](Regex::exec_at): `m[1]` is `m.get(1)`, `m.groups.name` is `m.name("name")`, `m.index` is `m.start()` |
//! | the same when only `m[0]` and `m.index` are used | [`re.find(s)`](Regex::find) |
//! | `re.lastIndex = i; re.exec(s)` with `g` or `y` | [`re.exec_at(s, i)`](Regex::exec_at), [`re.find_at(s, i)`](Regex::find_at). `lastIndex` is then `m.end()` |
//! | `while ((m = re.exec(s)))` with `g`, `s.matchAll(re)` | [`re.exec_iter(s)`](Regex::exec_iter) |
//! | `s.match(re)` with `g` | [`re.find_iter(s)`](Regex::find_iter) |
//! | `s.search(re)` | [`re.search(s)`](Regex::search), `None` for -1 |
//! | `s.replace(re, "$1")` | [`re.replace(s, b"$1")`](Regex::replace): all matches with `g`, otherwise the first |
//! | `s.replaceAll(re, "$1")` | the same: it requires `g` |
//! | `s.replace(re, (m, p1) => ..)` | [`re.replace_with(s, \|m, out\| ..)`](Regex::replace_with) |
//! | `s.split(re)` | [`re.split(s)`](Regex::split) |
//! | `re.source`, `re.flags`, `re.global`, .. | [`Regex::source`], [`Regex::flags`]: `re.flags().global`, `re.flags().to_string()` |
//! | `String(re)`, `` `${re}` `` | `re.to_string()`, `format!("{re}")` |
//! | `escapeRegExp(s)` of `escape-string-regexp` | [`bun_core::strings::escape_reg_exp`] |
//!
//! A [`Regex`] has no `lastIndex`. It's immutable, so all threads can share it. [`Regex::test`] and
//! [`Regex::find`] start at 0 regardless of the flags.
//!
//! # Text and positions
//!
//! Text is bytes: UTF-8, or WTF-8 if the JavaScript string has lone surrogates. Positions are byte
//! offsets. [`utf16_index`] and [`byte_offset`] convert. ASCII text is searched in place. Other
//! text is copied to UTF-16 once per call, so use [`Regex::exec_iter`] rather than
//! [`Regex::exec_at`] in a loop.
//!
//! With the `u` or `v` flag a character is a code point. Without them JavaScript matches UTF-16
//! code units, and so does this: a character outside the BMP, four bytes here, counts as two
//! characters, its lead and trail surrogates. The position between the two is the character's
//! offset plus 2. So `/^.$/` doesn't match `"💩"`, `/^..$/` does, and `/./` finds `0..2`, which
//! isn't valid UTF-8 by itself, just as `"\ud83d"` isn't a valid string in JavaScript. Use the `u`
//! flag, as upstream mostly does, and none of this matters.
//!
//! # Limits
//!
//! The engine backtracks, so some patterns take exponential time, and there's no timeout:
//! `/.*.*.*.*x/` on 3,000 characters takes hours at least, here as in ESLint. A pattern is part of
//! the configuration, which is trusted.
//!
//! JavaScriptCore gives up on a search after 10^8 attempts at quantified groups, which takes
//! seconds, or when its backtracking state reaches 192 MB. That counts as no match, and can't be
//! distinguished from one.
//!
//! It rejects a pattern with more than 2^20 characters or 2^15 groups, and `\p{Script=Hrkt}`. Its
//! strings have fewer than 2^31 characters, so nothing is found in a longer text.

pub mod ast;
mod parser;
mod subject;
mod unicode;
mod unicode_tables;
mod validator;
mod wtf8;

pub use ast::{Ast, Flags, Node};
pub use parser::{parse_flags, parse_literal, parse_pattern};
pub use validator::{
    Handler, Ignore, Mode, Options, Oxc, SyntaxError, validate_flags, validate_literal,
    validate_pattern,
};
pub use wtf8::utf16_index;

use bun_core::strings;
use bun_yarr::{Compiled, NO_MATCH as NONE};
use smallvec::SmallVec;
use std::borrow::Cow;
use subject::Subject;

/// Start and end of the match and of each group.
type Slots = SmallVec<[u32; 16]>;

/// V8's `EscapeRegExpPattern`: the `regex.source` for the pattern `text`.
pub(crate) fn escape_source(text: Cow<'_, [u8]>) -> Cow<'_, [u8]> {
    if text.is_empty() {
        return Cow::Borrowed(b"(?:)");
    }
    if strings::index_of_any(&text, b"/\n\r\xE2").is_none() {
        return text;
    }
    let mut source = Vec::with_capacity(text.len() + 4);
    let (mut is_escaped, mut is_in_class) = (false, false);
    let mut rest = &text[..];
    while let [byte, after @ ..] = rest {
        let line_terminator: Option<(&[u8], usize)> = match rest {
            [b'\n', ..] => Some((b"n", 1)),
            [b'\r', ..] => Some((b"r", 1)),
            [0xE2, 0x80, 0xA8, ..] => Some((b"u2028", 3)),
            [0xE2, 0x80, 0xA9, ..] => Some((b"u2029", 3)),
            _ => None,
        };
        if let Some((escape, len)) = line_terminator {
            if !is_escaped {
                source.push(b'\\');
            }
            source.extend_from_slice(escape);
            is_escaped = false;
            rest = &rest[len..];
            continue;
        }
        if !is_escaped {
            match byte {
                b'/' if !is_in_class => source.push(b'\\'),
                b'[' => is_in_class = true,
                b']' => is_in_class = false,
                _ => {}
            }
        }
        is_escaped = !is_escaped && *byte == b'\\';
        source.push(*byte);
        rest = after;
    }
    Cow::Owned(source)
}

/// The pattern and the flags to try if [`Regex::new`] rejects a pattern in a rule's options. oxlint's engine takes a
/// leading `(?i)` and escapes such as `\-`, and always knows Unicode. `\<` and `\>` are word boundaries there, and stay
/// errors. V8 knows `WSpace`, regexpp doesn't.
fn second_try(pattern: &[u8], flags: &str) -> (Vec<u8>, &'static [u8]) {
    let after_flag = pattern.strip_prefix(b"(?i)");
    let ignores_case = after_flag.is_some() || flags.starts_with('i');
    let (mut out, mut rest) = (Vec::new(), after_flag.unwrap_or(pattern));
    while let [byte, ..] = *rest {
        let piece;
        (piece, rest) = rest.split_at(if byte == b'\\' { rest.len().min(2) } else { 1 });
        match *piece {
            [_, it] if strings::contains_char(b" !\"#%&',-:;=@_`~", it) => {
                out.extend_from_slice(format!("\\x{it:02x}").as_bytes());
            }
            [_, b'p' | b'P'] if let Some(after) = rest.strip_prefix(b"{WSpace}") => {
                out.extend_from_slice(&[piece, b"{space}"].concat());
                rest = after;
            }
            _ => out.extend_from_slice(piece),
        }
    }
    (out, if ignores_case { b"iu" } else { b"u" })
}

/// Each group name with the indexes of its groups, ordered by the names' first appearance.
fn group_names(ast: &Ast<'_>) -> Vec<(Box<[u8]>, Vec<u32>)> {
    let mut names: Vec<(Box<[u8]>, Vec<u32>)> = Vec::new();
    for (index, group) in ast.capturing_groups().enumerate() {
        let ast::Kind::CapturingGroup {
            name: Some(name), ..
        } = group.kind()
        else {
            continue;
        };
        let index = index as u32 + 1;
        match names.iter_mut().find(|known| *known.0 == *name) {
            Some(known) => known.1.push(index),
            None => names.push((name.into(), vec![index])),
        }
    }
    names
}

/// `pattern` must be valid.
fn compile(pattern: &[u8], flags: Flags) -> Result<Compiled, SyntaxError> {
    use bun_yarr::flags as bit;
    let bits = [
        (flags.has_indices, bit::HAS_INDICES),
        (flags.global, bit::GLOBAL),
        (flags.ignore_case, bit::IGNORE_CASE),
        (flags.multiline, bit::MULTILINE),
        (flags.dot_all, bit::DOT_ALL),
        (flags.unicode, bit::UNICODE),
        (flags.unicode_sets, bit::UNICODE_SETS),
        (flags.sticky, bit::STICKY),
    ];
    let bits = bits
        .iter()
        .filter(|it| it.0)
        .fold(0u16, |all, it| all | it.1);
    Compiled::new(Subject::new(pattern, false).text(), bits).map_err(|error| {
        let reason = match error {
            bun_yarr::Error::TooLarge => "Regular expression too large",
            bun_yarr::Error::UnknownProperty => "Invalid property name",
            bun_yarr::Error::Syntax => "JavaScriptCore does not accept it",
        };
        SyntaxError::unsupported(pattern, flags, reason)
    })
}

/// `String(regex)`: `/source/flags`
impl std::fmt::Display for Regex {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "/{}/{}", bstr::BStr::new(&self.source), self.flags)
    }
}

const _: fn() = || {
    fn shared_by_threads<T: Send + Sync>() {}
    shared_by_threads::<Regex>();
};

/// `new RegExp(pattern, flags)`
#[derive(Debug)]
pub struct Regex {
    compiled: Compiled,
    flags: Flags,
    source: Box<[u8]>,
    /// Number of groups, counting the whole match as the first.
    group_count: u32,
    /// Each group name and the groups that have it.
    names: Vec<(Box<[u8]>, Vec<u32>)>,
}

impl Regex {
    /// `new RegExp(pattern, flags)`
    pub fn new(pattern: &str, flags: &str) -> Result<Regex, SyntaxError> {
        Regex::from_bytes(pattern.as_bytes(), flags.as_bytes())
    }

    /// `new RegExp(pattern, flags)`
    pub fn from_bytes(pattern: &[u8], flags: &[u8]) -> Result<Regex, SyntaxError> {
        let flags = parse_flags(flags, Options::default())?;
        let mode = Mode {
            unicode: flags.unicode,
            unicode_sets: flags.unicode_sets,
        };
        let ast = parse_pattern(pattern, mode, Options::default())?;
        Ok(Regex {
            compiled: compile(pattern, flags)?,
            flags,
            source: escape_source(Cow::Borrowed(pattern)).into_owned().into(),
            group_count: ast.capturing_groups().count() as u32 + 1,
            names: group_names(&ast),
        })
    }

    /// `new RegExp(pattern, flags)` for a pattern in a rule's options, which can have a leading `(?i)` and escapes such as
    /// `\-`, as in oxlint. `flags` is `""`, `"u"` or `"iu"`. It prints as written, and the error is the first try's.
    pub fn from_option(pattern: &[u8], flags: &str) -> Result<Regex, SyntaxError> {
        Regex::from_bytes(pattern, flags.as_bytes()).or_else(|error| {
            let (other_pattern, other_flags) = second_try(pattern, flags);
            let regex = Regex::from_bytes(&other_pattern, other_flags).map_err(|_| error)?;
            Ok(Regex {
                flags: Flags {
                    ignore_case: flags.starts_with('i'),
                    ..regex.flags
                },
                source: escape_source(Cow::Borrowed(pattern)).into(),
                ..regex
            })
        })
    }

    /// `/pattern/flags`, for a regular expression in a rule's source.
    ///
    /// # Panics
    /// If it's invalid.
    pub fn literal(literal: &str) -> Regex {
        let bytes = literal.as_bytes();
        let end = strings::last_index_of_char(bytes, b'/').unwrap_or(0);
        let pattern = bytes.get(1..end).unwrap_or_default();
        match Regex::from_bytes(pattern, bytes.get(end + 1..).unwrap_or_default()) {
            Ok(regex) if bytes.first() == Some(&b'/') => regex,
            Ok(_) => panic!("{literal}: not a regular expression literal"),
            Err(error) => panic!("{error}"),
        }
    }

    /// `regex.source`: the pattern with `/` and line terminators escaped, as V8 does it. `(?:)` if it's empty.
    #[inline]
    pub fn source(&self) -> &[u8] {
        &self.source
    }

    /// True if a character is a code point, i.e. with the `u` or `v` flag.
    #[inline]
    fn is_unicode(&self) -> bool {
        self.flags.unicode || self.flags.unicode_sets
    }

    /// True if `compiled` matches at or after the byte offset `start`. On a match, `slots` has
    /// indices into `subject.text()`.
    fn matches(
        &self,
        compiled: &Compiled,
        subject: &Subject<'_>,
        start: usize,
        slots: &mut Slots,
    ) -> bool {
        if subject.is_too_long() || start > subject.bytes().len() {
            return false;
        }
        slots.resize(compiled.offsets_len(), NONE);
        if !self.is_unicode() {
            return compiled.exec(subject.text(), subject.index_of(start), slots);
        }
        // JavaScriptCore's `RegExp::matchInlineAtCodePointBoundaries`: Yarr also tries between the halves of a surrogate pair.
        let mut from = subject.index_of(subject.code_point_start(start));
        while compiled.exec(subject.text(), from, slots) {
            match slots.first() {
                Some(&found) if found > from && subject.splits_pair(found) => from = found + 1,
                _ => return true,
            }
        }
        false
    }

    /// Byte offsets of `compiled`'s first match at or after `start`.
    fn run(&self, compiled: &Compiled, subject: &Subject<'_>, start: usize) -> Option<Slots> {
        let mut slots = Slots::new();
        if !self.matches(compiled, subject, start, &mut slots) {
            return None;
        }
        slots.truncate(self.group_count as usize * 2);
        subject.to_offsets(&mut slots);
        Some(slots)
    }

    fn find_in<'t>(&self, subject: &Subject<'t>, start: usize) -> Option<Match<'t>> {
        let slots = self.run(&self.compiled, subject, start)?;
        Some(Match {
            text: subject.bytes(),
            start: *slots.first()?,
            end: *slots.get(1)?,
        })
    }

    fn exec_in<'t>(
        &self,
        compiled: &Compiled,
        subject: &Subject<'t>,
        start: usize,
    ) -> Option<Captures<'_, 't>> {
        Some(Captures {
            regex: self,
            text: subject.bytes(),
            slots: self.run(compiled, subject, start)?,
        })
    }

    /// `regex.test(text)`, from the start of the text.
    #[inline]
    pub fn test(&self, text: &[u8]) -> bool {
        let subject = Subject::new(text, false);
        self.matches(&self.compiled, &subject, 0, &mut Slots::new())
    }

    /// `regex.exec(text)`, from the start of the text, when the groups aren't needed.
    #[inline]
    pub fn find<'t>(&self, text: &'t [u8]) -> Option<Match<'t>> {
        self.find_at(text, 0)
    }

    /// The first match that starts at or after `start`. With the `y` flag, only at `start`.
    pub fn find_at<'t>(&self, text: &'t [u8], start: usize) -> Option<Match<'t>> {
        self.find_in(&Subject::new(text, true), start)
    }

    /// `regex.lastIndex = start; regex.exec(text)` for a regular expression with the `g` or `y` flag.
    /// Without them JavaScript starts at 0.
    pub fn exec_at<'t>(&self, text: &'t [u8], start: usize) -> Option<Captures<'_, 't>> {
        self.exec_in(&self.compiled, &Subject::new(text, true), start)
    }

    /// The specification's `AdvanceStringIndex`.
    fn advance(&self, text: &[u8], index: usize) -> usize {
        if index >= text.len() {
            return index + 1;
        }
        index
            + if self.is_unicode() {
                wtf8::code_point_at(text, index).1
            } else {
                wtf8::unit_at(text, index).1
            }
    }

    /// `text.match(regex)` with the `g` flag: all matches, whether or not the regex has the flag.
    pub fn find_iter<'r, 't>(&'r self, text: &'t [u8]) -> impl Iterator<Item = Match<'t>> {
        let subject = Subject::new(text, true);
        let mut next = Some(0);
        std::iter::from_fn(move || {
            let found = self.find_in(&subject, next?);
            next = found.map(|m| {
                if m.is_empty() {
                    self.advance(text, m.end())
                } else {
                    m.end()
                }
            });
            found
        })
    }

    /// `text.matchAll(regex)`: all matches, whether or not the regex has the `g` flag.
    pub fn exec_iter<'r, 't>(&'r self, text: &'t [u8]) -> impl Iterator<Item = Captures<'r, 't>> {
        let subject = Subject::new(text, true);
        let mut next = Some(0);
        std::iter::from_fn(move || {
            let found = self.exec_in(&self.compiled, &subject, next?);
            next = found.as_ref().map(|m| {
                if m.start() == m.end() {
                    self.advance(text, m.end())
                } else {
                    m.end()
                }
            });
            found
        })
    }

    /// `text.replace(regex, replacement)`. `$1`, `$&`, `$<name>`, .. in `replacement` mean what
    /// they mean in JavaScript.
    pub fn replace<'t>(&self, text: &'t [u8], replacement: &[u8]) -> Cow<'t, [u8]> {
        if !strings::contains_char(replacement, b'$') {
            return self.replace_with(text, |_, out| out.extend_from_slice(replacement));
        }
        self.replace_with(text, |captures, out| captures.expand(replacement, out))
    }

    /// `text.replace(regex, (...) => ..)`. `replacer` appends the replacement for the match.
    pub fn replace_with<'t>(
        &self,
        text: &'t [u8],
        mut replacer: impl FnMut(&Captures<'_, 't>, &mut Vec<u8>),
    ) -> Cow<'t, [u8]> {
        let mut out = Vec::new();
        let mut copied = 0;
        for captures in self
            .exec_iter(text)
            .take(if self.flags.global { usize::MAX } else { 1 })
        {
            out.extend_from_slice(text.get(copied..captures.start()).unwrap_or_default());
            replacer(&captures, &mut out);
            copied = captures.end();
        }
        if copied == 0 && out.is_empty() {
            return Cow::Borrowed(text);
        }
        out.extend_from_slice(text.get(copied..).unwrap_or_default());
        Cow::Owned(out)
    }
}

/// The range that a regular expression, or one of its groups, matched.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct Match<'t> {
    text: &'t [u8],
    start: u32,
    end: u32,
}

impl<'t> Match<'t> {
    /// `match.index`, in bytes.
    #[inline]
    pub fn start(self) -> usize {
        self.start as usize
    }

    #[inline]
    pub fn end(self) -> usize {
        self.end as usize
    }

    #[inline]
    pub fn range(self) -> std::ops::Range<usize> {
        self.start()..self.end()
    }

    #[inline]
    pub fn is_empty(self) -> bool {
        self.start == self.end
    }

    /// `match[0]`
    #[inline]
    pub fn as_bytes(self) -> &'t [u8] {
        self.text.get(self.range()).unwrap_or_default()
    }
}

/// The result of `regex.exec(text)`.
#[derive(Debug)]
pub struct Captures<'r, 't> {
    regex: &'r Regex,
    text: &'t [u8],
    slots: Slots,
}

impl<'t> Captures<'_, 't> {
    /// `match[index]`. `None` is `undefined`: there's no such group, or it didn't participate in the match.
    pub fn get(&self, index: usize) -> Option<Match<'t>> {
        if index >= self.len() {
            return None;
        }
        let (start, end) = (*self.slots.get(index * 2)?, *self.slots.get(index * 2 + 1)?);
        (start != NONE && end != NONE).then_some(Match {
            text: self.text,
            start,
            end,
        })
    }

    /// `match.groups[name]`
    pub fn name(&self, name: impl AsRef<[u8]>) -> Option<Match<'t>> {
        let (_, groups) = self
            .regex
            .names
            .iter()
            .find(|(known, _)| **known == *name.as_ref())?;
        groups.iter().find_map(|group| self.get(*group as usize))
    }

    /// `match.length`: the number of groups plus one.
    #[inline]
    pub fn len(&self) -> usize {
        self.regex.group_count as usize
    }

    /// `match.index`, in bytes.
    #[inline]
    pub fn start(&self) -> usize {
        self.slots.first().copied().unwrap_or(0) as usize
    }

    /// End of the match. With the `g` or `y` flag, that's `regex.lastIndex` afterwards.
    #[inline]
    pub fn end(&self) -> usize {
        self.slots.get(1).copied().unwrap_or(0) as usize
    }

    /// `match[0]`
    #[inline]
    pub fn as_bytes(&self) -> &'t [u8] {
        self.text.get(self.start()..self.end()).unwrap_or_default()
    }

    /// `match[index] ?? ""`
    pub fn bytes(&self, index: usize) -> &'t [u8] {
        self.get(index).map_or(&[][..], Match::as_bytes)
    }

    /// The specification's `GetSubstitution`: appends `template` with `$1`, `$&`, .. replaced.
    pub fn expand(&self, template: &[u8], out: &mut Vec<u8>) {
        let mut rest = template;
        while let Some(dollar) = strings::index_of_char_usize(rest, b'$') {
            out.extend_from_slice(rest.get(..dollar).unwrap_or_default());
            rest = rest.get(dollar..).unwrap_or_default();
            let digit = |i: usize| {
                rest.get(i)
                    .filter(|b| b.is_ascii_digit())
                    .map(|b| usize::from(b - b'0'))
            };
            let mut used = 2;
            match rest.get(1) {
                Some(b'$') => out.push(b'$'),
                Some(b'&') => out.extend_from_slice(self.as_bytes()),
                Some(b'`') => {
                    out.extend_from_slice(self.text.get(..self.start()).unwrap_or_default())
                }
                Some(b'\'') => {
                    out.extend_from_slice(self.text.get(self.end()..).unwrap_or_default())
                }
                Some(b'0'..=b'9') => {
                    let one = digit(1).unwrap_or(0);
                    let two = digit(2).map(|second| one * 10 + second);
                    if let Some(index) = two.filter(|index| (1..self.len()).contains(index)) {
                        used = 3;
                        out.extend_from_slice(self.bytes(index));
                    } else if (1..self.len()).contains(&one) {
                        out.extend_from_slice(self.bytes(one));
                    } else {
                        used = 1;
                        out.push(b'$');
                    }
                }
                Some(b'<') if !self.regex.names.is_empty() => {
                    match strings::index_of_char_usize(rest, b'>') {
                        Some(close) => {
                            let name = rest.get(2..close).unwrap_or_default();
                            out.extend_from_slice(self.name(name).map_or(&[][..], Match::as_bytes));
                            used = close + 1;
                        }
                        None => out.extend_from_slice(b"$<"),
                    }
                }
                _ => {
                    used = 1;
                    out.push(b'$');
                }
            }
            rest = rest.get(used..).unwrap_or_default();
        }
        out.extend_from_slice(rest);
    }
}
