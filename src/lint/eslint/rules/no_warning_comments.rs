use bun_core::strings;
use bun_lint::prelude::*;

/// Disallow specified warning terms in comments.
pub struct NoWarningComments {
    terms: Vec<Term>,
    location: Location,
}

/// Where in a comment the terms match.
enum Location {
    Start {
        /// The characters, lowercased, that may precede a term, in addition to whitespace.
        decoration: Vec<u8>,
        /// Each term's first byte, lowercased. `None` if a term needs a regular expression.
        first_bytes: Option<Vec<u8>>,
    },
    Anywhere,
}

struct Term {
    text: Vec<u8>,
    matcher: Matcher,
}

/// Tests whether a comment has a term in the configured location.
enum Matcher {
    /// The lowercased term. It and the decoration are ASCII, so no regular expression is needed.
    Ascii(Vec<u8>),
    Pattern(Box<Regex>),
}

const UNEXPECTED_COMMENT: &Message = &Message::new(
    "unexpectedComment",
    "Unexpected '{{matchedTerm}}' comment: '{{comment}}'.",
);

const CHAR_LIMIT: u32 = 40;

fn is_word_character(byte: Option<&u8>) -> bool {
    byte.is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'_')
}

/// `/\bno-warning-comments\b/u`
fn is_self_config(value: &[u8]) -> bool {
    const NAME: &[u8] = b"no-warning-comments";
    let mut at = 0;
    while let Some(found) = strings::index_of(value.get(at..).unwrap_or_default(), NAME) {
        at += found;
        let before = at.checked_sub(1).and_then(|it| value.get(it));
        if !is_word_character(before) && !is_word_character(value.get(at + NAME.len())) {
            return true;
        }
        at += 1;
    }
    false
}

/// Returns the words of `comment` joined by single spaces, as many as fit in `CHAR_LIMIT`.
fn comment_to_display(comment: &[u8]) -> Vec<u8> {
    let mut display = Vec::new();
    let mut display_len = 0;
    let mut rest = strings::trim_js_whitespace(comment);
    while !rest.is_empty() {
        let mut characters = strings::wtf8_codepoints(rest);
        let end = characters.find(|it| strings::is_js_whitespace(it.1)).map_or(rest.len(), |it| it.0);
        let (word, after) = rest.split_at(end);
        let len = display_len + u32::from(!display.is_empty()) + strings::wtf8_len_utf16(word);
        if len > CHAR_LIMIT {
            display.extend_from_slice(b"...");
            break;
        }
        if !display.is_empty() {
            display.push(b' ');
        }
        display.extend_from_slice(word);
        display_len = len;
        rest = strings::trim_js_whitespace_start(after);
    }
    display
}

/// `/^term\b/iu`, with the `\b` if `term` ends with a `\w`.
fn starts_with_term(term: &[u8], rest: &[u8]) -> bool {
    text::strip_prefix_ignoring_case(rest, term)
        .is_some_and(|after| !(is_word_character(term.last()) && text::starts_with_word_ignoring_case(after)))
}

/// `/\bterm\b/iu`, each `\b` if there is a `\w` on that side of `term`.
fn contains_term(term: &[u8], value: &[u8]) -> bool {
    let Some(first) = term.first() else {
        return true;
    };
    // The first bytes of the characters that equal `first` ignoring case.
    let starts = [*first, first.to_ascii_uppercase(), text::first_byte_of_other_case(*first)];
    let mut at = 0;
    while let Some(found) = strings::index_of_any(value.get(at..).unwrap_or_default(), &starts) {
        at += found;
        let Some((before, rest)) = value.split_at_checked(at) else {
            return false;
        };
        if !(is_word_character(Some(first)) && text::ends_with_word_ignoring_case(before)) && starts_with_term(term, rest) {
            return true;
        }
        at += 1;
    }
    false
}

impl NoWarningComments {
    /// Strips one leading `/[\s<decoration>]/iu` from `rest`.
    fn after_space_or_decoration<'t>(decoration: &[u8], rest: &'t [u8]) -> Option<&'t [u8]> {
        match strings::js_whitespace_len(rest) {
            0 => (decoration.iter()).find_map(|c| text::strip_prefix_ignoring_case(rest, std::slice::from_ref(c))),
            len => rest.get(len..),
        }
    }

    /// `/^[\s<decoration>]*term\b/iu`
    fn starts_with(decoration: &[u8], term: &[u8], value: &[u8]) -> bool {
        let mut rest = value;
        while !starts_with_term(term, rest) {
            rest = match Self::after_space_or_decoration(decoration, rest) {
                Some(rest) => rest,
                None => return false,
            };
        }
        true
    }

    /// Fast check: true if, judging by the first byte, a term may follow `/^[\s<decoration>]*/iu` in `value`.
    fn may_start_with_a_term(decoration: &[u8], first_bytes: &[u8], value: &[u8]) -> bool {
        let mut rest = value;
        while let Some(first) = rest.first() {
            if !first.is_ascii() || first_bytes.contains(&first.to_ascii_lowercase()) {
                return true;
            }
            rest = match Self::after_space_or_decoration(decoration, rest) {
                Some(rest) => rest,
                None => return false,
            };
        }
        false
    }

    fn has(&self, term: &Term, value: &[u8]) -> bool {
        match (&term.matcher, &self.location) {
            (Matcher::Ascii(term), Location::Start { decoration, .. }) => Self::starts_with(decoration, term, value),
            (Matcher::Ascii(term), Location::Anywhere) => contains_term(term, value),
            (Matcher::Pattern(pattern), _) => pattern.test(value),
        }
    }
}

impl Rule for NoWarningComments {
    const META: Meta = Meta::eslint("no-warning-comments", Kind::Suggestion);
    const ON: On = On::new().finish();
    no_state!();

    fn new(options: &Options) -> Self {
        let object = options.object(0);
        // Only `location: "start"` has one.
        let decoration = (object.str("location") != Some("anywhere"))
            .then(|| object.strings("decoration").concat().into_bytes());
        let terms = match object.has("terms") {
            true => object.strings("terms"),
            false => vec!["todo", "fixme", "xxx"],
        };
        let convert_to_reg_exp = |term: &[u8]| {
            let mut pattern = Vec::new();
            if let Some(decoration) = &decoration {
                pattern.extend_from_slice(b"^[\\s");
                let _ = strings::escape_reg_exp(decoration, &mut pattern);
                pattern.extend_from_slice(b"]*");
            } else if is_word_character(term.first()) {
                pattern.extend_from_slice(b"\\b");
            }
            let _ = strings::escape_reg_exp(term, &mut pattern);
            if is_word_character(term.last()) {
                pattern.extend_from_slice(b"\\b");
            }
            Regex::from_bytes(&pattern, b"iu").ok()
        };
        let matcher = |term: &[u8]| match term.is_ascii() && decoration.as_ref().is_none_or(|it| it.is_ascii()) {
            true => Some(Matcher::Ascii(term.to_ascii_lowercase())),
            false => Some(Matcher::Pattern(Box::new(convert_to_reg_exp(term)?))),
        };
        let terms: Vec<Term> = (terms.iter().map(|term| term.as_bytes()))
            .filter_map(|term| Some(Term { text: term.to_vec(), matcher: matcher(term)? }))
            .collect();
        let first_byte = |term: &Term| match &term.matcher {
            Matcher::Ascii(term) => term.first().copied(),
            Matcher::Pattern(_) => None,
        };
        NoWarningComments {
            location: match decoration {
                Some(decoration) => Location::Start {
                    decoration: decoration.to_ascii_lowercase(),
                    first_bytes: terms.iter().map(first_byte).collect(),
                },
                None => Location::Anywhere,
            },
            terms,
        }
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        for comment in cx.file().comments() {
            if comment.kind() == TokenKind::Shebang {
                continue;
            }
            // `rest` includes a block comment's `*/`, which can only cause a false positive here.
            if let Location::Start { decoration, first_bytes: Some(first_bytes) } = &self.location
                && let [b'/', b'/' | b'*', rest @ ..] = comment.text()
                && !Self::may_start_with_a_term(decoration, first_bytes, rest)
            {
                continue;
            }
            let value = comment.comment_value();
            let mut matches = self.terms.iter().filter(|term| self.has(term, value)).peekable();
            if matches.peek().is_none() || ast_utils::is_directive_comment(&comment) && is_self_config(value) {
                continue;
            }
            let display = comment_to_display(value);
            // oxlint reports a comment only once.
            let count = if cx.language().is_oxlint() { 1 } else { usize::MAX };
            for term in matches.take(count) {
                cx.report(comment, UNEXPECTED_COMMENT)
                    .data("matchedTerm", term.text.clone())
                    .data("comment", display.clone());
            }
        }
    }
}
