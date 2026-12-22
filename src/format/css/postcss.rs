//! `postcss` 8.5 (`lib/tokenize.js`, `lib/parser.js`), `postcss-scss` 4.0 (`lib/scss-tokenize.js`,
//! `lib/scss-parser.js`) and `postcss-less` 6.0 (`lib/LessParser.js`, `lib/nodes/*.js`).
//!
//! Every string that `postcss` stores is built from consecutive tokens, so here it's a range of the text.

use super::Parser as Syntax;
use crate::syntax_error::{Message, Rejected, Rejection, SyntaxError};
use crate::text::{self, ByteSet};

/// A range of the text.
#[derive(Debug, Copy, Clone, Default, PartialEq, Eq)]
pub(crate) struct Range {
    pub(crate) start: u32,
    pub(crate) end: u32,
}

impl Range {
    pub(crate) fn new(start: u32, end: u32) -> Range {
        Range { start, end }
    }

    pub(crate) fn is_empty(self) -> bool {
        self.start >= self.end
    }

    pub(crate) fn of(self, text: &[u8]) -> &[u8] {
        text.get(self.start as usize..self.end as usize)
            .unwrap_or_default()
    }
}

/// The text, plus strings that aren't substrings of it. Those exist because `postcss-less` drops some tokens and uses
/// others twice. A range that starts past the end of the text points into `extra`.
struct Texts<'a> {
    css: &'a [u8],
    extra: Vec<u8>,
    /// Consecutive tokens in a list are also adjacent in the text. Only `postcss-less` moves tokens around.
    is_in_order: bool,
}

/// The offset where `extra`'s ranges start. The gap of one keeps a range that ends at the end of the text from looking
/// adjacent to one in `extra`.
fn extra_start(css: &[u8]) -> usize {
    css.len() + 1
}

/// Returns the text of `range`, which points into `css` or `extra`.
pub(crate) fn text_of_range<'a>(range: Range, css: &'a [u8], extra: &'a [u8]) -> &'a [u8] {
    match (range.start as usize).checked_sub(extra_start(css)) {
        Some(start) => extra
            .get(start..range.end as usize - extra_start(css))
            .unwrap_or_default(),
        None => range.of(css),
    }
}

impl Texts<'_> {
    fn of(&self, range: Range) -> &[u8] {
        text_of_range(range, self.css, &self.extra)
    }

    /// `a + b`
    #[inline]
    fn join(&mut self, a: Range, b: Range) -> Range {
        if a.is_empty() {
            b
        } else if b.is_empty() {
            a
        } else if a.end == b.start {
            Range::new(a.start, b.end)
        } else {
            self.join_non_adjacent(a, b)
        }
    }

    /// `a + b`, for non-empty ranges that aren't adjacent.
    fn join_non_adjacent(&mut self, a: Range, b: Range) -> Range {
        {
            let offset = extra_start(self.css);
            // If `a` is the last thing added to `extra`, extend it in place.
            let (start, parts) = match (a.start as usize).checked_sub(offset) {
                Some(start) if a.end as usize - offset == self.extra.len() => (start, &[b][..]),
                _ => (self.extra.len(), &[a, b][..]),
            };
            for &range in parts {
                match (range.start as usize).checked_sub(extra_start(self.css)) {
                    Some(from) => self
                        .extra
                        .extend_from_within(from..range.end as usize - extra_start(self.css)),
                    None => self.extra.extend_from_slice(range.of(self.css)),
                }
            }
            Range::new((offset + start) as u32, (offset + self.extra.len()) as u32)
        }
    }

    /// Returns a range with the concatenated texts of `tokens`.
    fn range_of(&mut self, tokens: &[Token]) -> Range {
        match tokens {
            [first, .., last] if self.is_in_order => Range::new(first.range.start, last.range.end),
            _ => tokens
                .iter()
                .fold(Range::default(), |all, token| self.join(all, token.range)),
        }
    }

    fn spaces_and_comments_from_end(&mut self, tokens: &mut Vec<Token>) -> Range {
        let keep = tokens
            .iter()
            .rposition(|token| !token.is_space_or_comment())
            .map_or(0, |at| at + 1);
        let range = self.range_of(&tokens[keep..]);
        tokens.truncate(keep);
        range
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
enum TokenKind {
    Space,
    /// `[`, `]`, `{`, `}`, `:`, `;`, `(`, `)`
    Control(u8),
    Brackets,
    String,
    AtWord,
    Word,
    Comment,
}

#[derive(Debug, Copy, Clone)]
struct Token {
    kind: TokenKind,
    /// `token[1]`
    range: Range,
    /// `token[2]`, the start offset. It differs from `range.start` once `postcss-less` has restarted its tokenizer on
    /// the rest of the text.
    start: u32,
    /// `token[3]`, roughly the offset of its last character.
    last: Option<u32>,
    /// `token[4] === "inline"`
    inline: bool,
}

impl Token {
    fn is(self, control: u8) -> bool {
        self.kind == TokenKind::Control(control)
    }

    fn is_space_or_comment(self) -> bool {
        matches!(self.kind, TokenKind::Space | TokenKind::Comment)
    }

    /// `token[3] || token[2]`. A space has no position.
    fn last_position(self) -> Option<u32> {
        match self.kind {
            TokenKind::Space => None,
            _ => Some(self.last.unwrap_or(self.start)),
        }
    }
}

struct Tokenizer<'a> {
    css: &'a [u8],
    syntax: Syntax,
    /// Why the tokenizer or the parser rejected the text.
    rejection: Rejection,
    pos: usize,
    /// Subtracted from an offset to get the offset that `postcss` reports.
    shift: usize,
    /// Words that no `(` has consumed yet.
    buffer: Vec<Range>,
    /// Tokens pushed back with `back`. `None` is a pushed-back `undefined`.
    returned: Vec<Option<Token>>,
    last_bad_paren: Option<usize>,
    /// Cached offset of the first `)` after the last `(` examined. The outer `None` means it isn't known.
    next_close: Option<Option<usize>>,
}

static AT_END: ByteSet = ByteSet::new(b"\t\n\x0C\r \"#'()/;[\\]{}");
static WORD_END: ByteSet = ByteSet::new(b"\t\n\x0C\r !\"#'():;@[\\]{}/");
static SCSS_WORD_END: ByteSet = ByteSet::new(b",\t\n\x0C\r !\"#'():;@[\\]{}/");

impl<'a> Tokenizer<'a> {
    fn end_of_file(&self) -> bool {
        self.returned.is_empty() && self.pos >= self.css.len()
    }

    fn back(&mut self, token: Option<Token>) {
        self.returned.push(token);
    }

    /// Returns the offset of the next unescaped `byte`, a quote or a `)`, after `from`.
    fn find_unescaped(&self, byte: u8, from: usize) -> Option<usize> {
        let mut next = from;
        loop {
            next = bun_core::strings::index_of_char_pos(self.css, byte, next + 1)?;
            let backslashes = self.css[..next]
                .iter()
                .rev()
                .take_while(|&&b| b == b'\\')
                .count();
            if backslashes % 2 == 0 {
                return Some(next);
            }
        }
    }

    /// `interpolation` in `postcss-scss`. `next` is the offset of the `#`. Returns the offset of the `}`.
    fn interpolation(&self, mut next: usize) -> Result<usize, Rejected> {
        let start = next as u32;
        let mut deep = 1;
        let mut string_quote = None;
        let mut string_escaped = false;
        while deep > 0 {
            next += 1;
            let &code = self
                .css
                .get(next)
                .ok_or_else(|| self.rejection.note(Message::UnclosedInterpolation, start))?;
            if let Some(quote) = string_quote {
                if !string_escaped && code == quote {
                    string_quote = None;
                } else if code == b'\\' {
                    string_escaped = !string_escaped;
                } else {
                    string_escaped = false;
                }
            } else if matches!(code, b'\'' | b'"') {
                string_quote = Some(code);
            } else if code == b'}' {
                deep -= 1;
            } else if code == b'#' && self.css.get(next + 1) == Some(&b'{') {
                deep += 1;
            }
        }
        Ok(next)
    }

    #[inline]
    fn next_token(&mut self, ignore_unclosed: bool) -> Result<Option<Token>, Rejected> {
        if let Some(token) = self.returned.pop() {
            return Ok(token);
        }
        let (css, pos) = (self.css, self.pos);
        let Some(&code) = css.get(pos) else {
            return Ok(None);
        };
        // Most tokens are whitespace, punctuation or words, so those are handled here.
        let (kind, next) = match code {
            b'\n' | b' ' | b'\t' | b'\r' | 0x0C => {
                let mut end = pos + 1;
                while css.get(end).is_some_and(u8::is_ascii_whitespace) {
                    end += 1;
                }
                (TokenKind::Space, end - 1)
            }
            b'[' | b']' | b'{' | b'}' | b':' | b';' | b')' => (TokenKind::Control(code), pos),
            b',' | b'(' | b'\'' | b'"' | b'@' | b'\\' | b'#' | b'/' => {
                return self.next_special_token(code, ignore_unclosed).map(Some);
            }
            _ => (TokenKind::Word, self.end_of_word(pos) - 1),
        };
        Ok(Some(self.token(kind, pos, next, false)))
    }

    /// Returns the end of the word that starts at `pos`.
    #[inline]
    fn end_of_word(&mut self, pos: usize) -> usize {
        let css = self.css;
        let set = if self.syntax == Syntax::Scss {
            &SCSS_WORD_END
        } else {
            &WORD_END
        };
        let mut end = pos + 1;
        loop {
            match set.find(css, end) {
                None => end = css.len(),
                Some(at) => {
                    end = at;
                    if css[end] == b'/' && css.get(end + 1) != Some(&b'*') {
                        end += 1;
                        continue;
                    }
                }
            }
            break;
        }
        self.buffer.push(Range::new(pos as u32, end as u32));
        end
    }

    /// Makes the token from `pos` through `next`, its last character, and moves the tokenizer past it.
    #[inline]
    fn token(&mut self, kind: TokenKind, pos: usize, next: usize, inline: bool) -> Token {
        self.pos = next + 1;
        let start = (pos - self.shift) as u32;
        let last = match kind {
            TokenKind::Space | TokenKind::Control(_) => None,
            // `postcss-scss` reports this for a comma.
            TokenKind::Word if self.syntax == Syntax::Scss && self.css[pos] == b',' => {
                Some(start + 1)
            }
            _ => Some((next - self.shift) as u32),
        };
        Token {
            kind,
            range: Range::new(pos as u32, (next + 1).min(self.css.len()) as u32),
            start,
            last,
            inline,
        }
    }

    /// Reads the token at `self.pos`, which starts with `code`.
    fn next_special_token(&mut self, code: u8, ignore_unclosed: bool) -> Result<Token, Rejected> {
        let (css, pos) = (self.css, self.pos);
        let is_scss = self.syntax == Syntax::Scss;
        // Offset of the token's last character.
        let next;
        let kind;
        let mut inline = false;
        match code {
            b',' if is_scss => (kind, next) = (TokenKind::Word, pos),
            b'(' => {
                let prev = self.buffer.pop().map_or(&b""[..], |range| range.of(css));
                let n = css.get(pos + 1);
                if prev == b"url" && !matches!(n, Some(b'\'' | b'"')) && is_scss {
                    let mut brackets = 1;
                    let mut at = pos + 1;
                    while let Some(&n) = css.get(at) {
                        if n == b'(' {
                            brackets += 1;
                        } else if n == b')' {
                            brackets -= 1;
                            if brackets == 0 {
                                break;
                            }
                        }
                        at += 1;
                    }
                    (kind, next) = (TokenKind::Brackets, at);
                } else if prev == b"url"
                    && !matches!(n, Some(b'\'' | b'"'))
                    && !n.is_some_and(u8::is_ascii_whitespace)
                {
                    let close = match self.find_unescaped(b')', pos) {
                        None if ignore_unclosed => pos,
                        close => close.ok_or_else(|| {
                            self.rejection.note(Message::UnclosedBracket, pos as u32)
                        })?,
                    };
                    (kind, next) = (TokenKind::Brackets, close);
                } else if !is_scss && self.last_bad_paren.is_some_and(|last| pos <= last) {
                    (kind, next) = (TokenKind::Control(b'('), pos);
                } else {
                    let close = match self.next_close {
                        Some(close) if close.is_none_or(|at| at > pos) => close,
                        _ => bun_core::strings::index_of_char_pos(css, b')', pos + 1),
                    };
                    self.next_close = Some(close);
                    // `/.[\r\n"'(/\\]/`
                    static BAD: ByteSet = ByteSet::new(b"\r\n\"'(/\\");
                    let is_bad = |content: &[u8]| {
                        let mut from = 1;
                        while let Some(at) = BAD.find(content, from) {
                            if !matches!(content[at - 1], b'\n' | b'\r') {
                                return true;
                            }
                            from = at + 1;
                        }
                        false
                    };
                    match close {
                        Some(close) if !is_bad(&css[pos..=close]) => {
                            (kind, next) = (TokenKind::Brackets, close)
                        }
                        _ => {
                            self.last_bad_paren = Some(close.unwrap_or(css.len()));
                            (kind, next) = (TokenKind::Control(b'('), pos);
                        }
                    }
                }
            }
            b'\'' | b'"' if is_scss => {
                let mut at = pos;
                let mut escaped = false;
                loop {
                    at += 1;
                    let &byte = css
                        .get(at)
                        .ok_or_else(|| self.rejection.note(Message::UnclosedString, pos as u32))?;
                    if !escaped && byte == code {
                        break;
                    } else if byte == b'\\' {
                        escaped = !escaped;
                    } else if escaped {
                        escaped = false;
                    } else if byte == b'#' && css.get(at + 1) == Some(&b'{') {
                        at = self.interpolation(at)?;
                    }
                }
                (kind, next) = (TokenKind::String, at);
            }
            b'\'' | b'"' => {
                let close = match self.find_unescaped(code, pos) {
                    None if ignore_unclosed => pos + 1,
                    close => close
                        .ok_or_else(|| self.rejection.note(Message::UnclosedString, pos as u32))?,
                };
                (kind, next) = (TokenKind::String, close);
            }
            b'@' => {
                let end = AT_END.find(css, pos + 1).unwrap_or(css.len());
                (kind, next) = (TokenKind::AtWord, end - 1);
            }
            b'\\' => {
                let mut last = pos;
                let mut escape = true;
                while css.get(last + 1) == Some(&b'\\') {
                    last += 1;
                    escape = !escape;
                }
                let after = css.get(last + 1);
                if escape
                    && after.is_some()
                    && after != Some(&b'/')
                    && !after.is_some_and(u8::is_ascii_whitespace)
                {
                    last += 1;
                    if css[last].is_ascii_hexdigit() {
                        while css.get(last + 1).is_some_and(u8::is_ascii_hexdigit) {
                            last += 1;
                        }
                        if css.get(last + 1) == Some(&b' ') {
                            last += 1;
                        }
                    }
                }
                (kind, next) = (TokenKind::Word, last);
            }
            b'#' if is_scss && css.get(pos + 1) == Some(&b'{') => {
                (kind, next) = (TokenKind::Word, self.interpolation(pos)?)
            }
            b'/' if css.get(pos + 1) == Some(&b'*') => {
                let close = match text::index_of_from(css, b"*/", pos + 2) {
                    None if ignore_unclosed => css.len(),
                    close => {
                        close.ok_or_else(|| {
                            self.rejection.note(Message::UnclosedComment, pos as u32)
                        })? + 1
                    }
                };
                (kind, next) = (TokenKind::Comment, close);
            }
            b'/' if is_scss && css.get(pos + 1) == Some(&b'/') => {
                let end = bun_core::strings::index_of_any(&css[pos + 1..], b"\n\x0C\r")
                    .map_or(css.len(), |at| pos + 1 + at);
                (kind, next) = (TokenKind::Comment, end - 1);
                inline = true;
            }
            _ => (kind, next) = (TokenKind::Word, self.end_of_word(pos) - 1),
        }
        Ok(self.token(kind, pos, next, inline))
    }
}

pub(crate) type NodeId = u32;

#[derive(Debug, Copy, Clone, Default, PartialEq, Eq)]
pub(crate) enum Kind {
    #[default]
    Root,
    Comment,
    Rule,
    Decl,
    AtRule,
}

/// A node, with the fields of every kind of node. `raws.x` is stored as `x`.
#[derive(Debug, Default)]
pub(crate) struct Node {
    pub(crate) kind: Kind,
    pub(crate) parent: NodeId,
    /// True if it has `nodes`, that is, a `{ .. }` block.
    pub(crate) has_block: bool,
    /// The first and last of `nodes`, and the next node in the parent's `nodes`. 0 means none.
    pub(crate) first_child: NodeId,
    pub(crate) last_child: NodeId,
    pub(crate) next_sibling: NodeId,
    /// `source.start.offset`
    pub(crate) start: u32,
    /// `source.end.offset`, if it has been set.
    pub(crate) end: Option<u32>,
    pub(crate) before: Range,
    pub(crate) after: Range,
    pub(crate) between: Range,
    pub(crate) semicolon: bool,
    /// Comment: the text between the delimiters, trimmed.
    pub(crate) text: Range,
    /// Comment: `inline` (Less).
    pub(crate) inline: bool,
    /// Comment: `raws.inline` (SCSS).
    pub(crate) raw_inline: bool,
    /// Rule: `raws.selector.raw`, or `selector` if that doesn't exist.
    pub(crate) selector: Range,
    /// `selector`, if it differs from `raws.selector.raw`.
    pub(crate) clean_selector: Option<Box<[u8]>>,
    pub(crate) prop: Range,
    /// Declaration: `raws.value.raw`, or `value`.
    pub(crate) value: Range,
    /// `value`, if it differs from `raws.value.raw`.
    pub(crate) clean_value: Option<Box<[u8]>>,
    pub(crate) important: bool,
    pub(crate) raw_important: Option<Range>,
    /// Set for an SCSS declaration with a block.
    pub(crate) is_nested: bool,
    /// At-rule: the name without the `@`.
    pub(crate) name: Range,
    pub(crate) after_name: Range,
    /// At-rule: `raws.params.raw`, or `params`.
    pub(crate) params: Range,
    /// `params`, if it differs from `raws.params.raw`.
    pub(crate) clean_params: Option<Box<[u8]>>,
    /// Flags added by `postcss-less`.
    pub(crate) extend: bool,
    pub(crate) mixin: bool,
    pub(crate) function: bool,
    pub(crate) variable: bool,
    /// `raws.identifier`
    pub(crate) identifier: Range,
}

pub(crate) struct Tree {
    /// Index 0 is the root.
    pub(crate) nodes: Vec<Node>,
    /// See `text_of_range`.
    pub(crate) extra: Vec<u8>,
}

impl Tree {
    /// Iterates over `node.nodes`.
    pub(crate) fn children(&self, node: &Node) -> impl Iterator<Item = NodeId> {
        std::iter::successors(Some(node.first_child), |&id| {
            Some(self.nodes[id as usize].next_sibling)
        })
        .take_while(|&id| id != 0)
    }
}

struct Parser<'a> {
    css: &'a [u8],
    texts: Texts<'a>,
    syntax: Syntax,
    tokenizer: Tokenizer<'a>,
    nodes: Vec<Node>,
    current: NodeId,
    /// `lastNode` in `postcss-less`
    last_node: NodeId,
    spaces: Range,
    semicolon: bool,
    /// The last rule whose `raws.ownSemicolon` was set. The earlier ones can't be before a `;` any more.
    rule_with_own_semicolon: Option<NodeId>,
    /// The next word isn't a custom property's name, even if it starts with `--`.
    is_custom_property_set: bool,
    /// Reused buffer for a statement's tokens.
    token_buffer: Vec<Token>,
    placeholder: Placeholder,
}

/// How to parse `@prettier-placeholder-1-id`, which replaces a `${}` of a JavaScript template, at the start of a
/// statement.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum Placeholder {
    /// As an at-rule's name, so the at-rule extends to the next `;` or `{`. This is what `postcss` does.
    AtRule,
    /// As a statement, together with any other placeholders after it on the same line. This is what oxfmt does.
    Statement,
}

/// True if `name` is exactly a placeholder's name, without the `@`.
fn is_placeholder(name: &[u8]) -> bool {
    name.strip_prefix(b"prettier-placeholder-")
        .and_then(|it| it.strip_suffix(b"-id"))
        .is_some_and(|number| !number.is_empty() && number.iter().all(u8::is_ascii_digit))
}

/// True for the at-rules whose params are media queries.
pub(crate) fn is_media_at_rule(name: &[u8]) -> bool {
    name.eq_ignore_ascii_case(b"media") || name.eq_ignore_ascii_case(b"custom-media")
}

/// `/^:(\s+)?/`: the start of a Less variable's params that isn't part of its `value`.
pub(crate) fn leading_colon_len(params: &[u8]) -> Option<usize> {
    Some(1 + text::leading_white_space_len(params.strip_prefix(b":")?))
}

/// `raw` in `postcss`. Returns the text of `tokens` without the comments that have a space next to them, or `None` if
/// that's the same as their full text.
fn clean(css: &[u8], tokens: &[Token], custom_property: bool) -> Option<Box<[u8]>> {
    let ends_with_space =
        !custom_property && tokens.last().is_some_and(|it| it.kind == TokenKind::Space);
    if !ends_with_space && !tokens.iter().any(|it| it.kind == TokenKind::Comment) {
        return None;
    }
    let is_safe_neighbor =
        |token: Option<&Token>| token.is_none_or(|it| it.kind == TokenKind::Space);
    let mut value: Vec<u8> = Vec::new();
    let mut is_clean = true;
    for (i, token) in tokens.iter().enumerate() {
        if token.kind == TokenKind::Space && i + 1 == tokens.len() && !custom_property {
            is_clean = false;
        } else if token.kind == TokenKind::Comment {
            let prev = i.checked_sub(1).and_then(|at| tokens.get(at));
            if is_safe_neighbor(prev)
                || is_safe_neighbor(tokens.get(i + 1))
                || value.ends_with(b",")
            {
                is_clean = false;
            } else {
                value.extend_from_slice(token.range.of(css));
            }
        } else {
            value.extend_from_slice(token.range.of(css));
        }
    }
    (!is_clean).then(|| value.into_boxed_slice())
}

/// `/extend\(.+\)/i.test(text)`
fn has_extend(text: &[u8], prefix: &[u8]) -> bool {
    let lower = text.to_ascii_lowercase();
    let mut from = 0;
    while let Some(at) = text::index_of_from(&lower, prefix, from) {
        let rest = &lower[at + prefix.len()..];
        let line = &rest[..bun_core::strings::index_of_any(rest, b"\n\r").unwrap_or(rest.len())];
        if bun_core::strings::last_index_of_char(line, b')').is_some_and(|close| close > 0) {
            return true;
        }
        from = at + 1;
    }
    false
}

/// Returns the offset of the first unclosed `(` or `[` in `tokens`.
#[cold]
fn unclosed_bracket(tokens: &[Token]) -> u32 {
    let mut open: Vec<(u8, Token)> = Vec::new();
    for &token in tokens {
        match token.kind {
            TokenKind::Control(b'(') => open.push((b')', token)),
            TokenKind::Control(b'[') => open.push((b']', token)),
            TokenKind::Control(control) if open.last().is_some_and(|it| it.0 == control) => {
                open.pop();
            }
            _ => {}
        }
    }
    let at = open
        .first()
        .map(|it| it.1)
        .or_else(|| tokens.first().copied());
    at.map_or(0, |it| it.range.start)
}

impl<'a> Parser<'a> {
    #[cold]
    fn reject(&self, message: Message, offset: u32) -> Rejected {
        self.tokenizer.rejection.note(message, offset)
    }

    /// The text ended where a token was expected.
    #[cold]
    fn at_end(&self) -> Rejected {
        self.reject(Message::UnexpectedEnd, self.css.len() as u32)
    }

    fn node(&mut self, id: NodeId) -> &mut Node {
        &mut self.nodes[id as usize]
    }

    fn text_of(&self, token: Token) -> &'a [u8] {
        token.range.of(self.css)
    }

    /// `init`
    fn new_node(&mut self, kind: Kind, offset: u32) -> NodeId {
        let id = self.nodes.len() as NodeId;
        let current = self.current;
        let parent = self.node(current);
        let previous = std::mem::replace(&mut parent.last_child, id);
        parent.has_block = true;
        match previous {
            0 => parent.first_child = id,
            previous => self.node(previous).next_sibling = id,
        }
        self.nodes.push(Node {
            kind,
            parent: current,
            start: offset,
            before: std::mem::take(&mut self.spaces),
            ..Node::default()
        });
        if kind != Kind::Comment {
            self.semicolon = false;
        }
        self.last_node = id;
        id
    }

    fn open(&mut self, id: NodeId) {
        self.node(id).has_block = true;
        self.current = id;
    }

    fn parse(&mut self) -> Result<(), Rejected> {
        while !self.tokenizer.end_of_file() {
            let token = self
                .tokenizer
                .next_token(false)?
                .ok_or_else(|| self.at_end())?;
            match token.kind {
                TokenKind::Space => self.spaces = self.texts.join(self.spaces, token.range),
                TokenKind::Control(b';') => self.free_semicolon(token),
                TokenKind::Control(b'}') => self.end(token)?,
                TokenKind::Comment => self.comment(token),
                TokenKind::AtWord => self.atrule(token)?,
                TokenKind::Control(b'{') => {
                    let id = self.new_node(Kind::Rule, token.start);
                    self.open(id);
                }
                _ => {
                    if self.syntax != Syntax::Less || !self.less_inline_comment(token)? {
                        self.other(token)?;
                    }
                }
            }
        }
        // `endFile`
        if self.current != 0 {
            return Err(self.reject(
                Message::UnclosedBlock,
                self.nodes[self.current as usize].start,
            ));
        }
        self.close_current();
        Ok(())
    }

    /// The shared part of `end` and `endFile`.
    fn close_current(&mut self) {
        let (current, semicolon, spaces) = (
            self.current,
            self.semicolon,
            std::mem::take(&mut self.spaces),
        );
        let node = &mut self.nodes[current as usize];
        if node.first_child != 0 {
            node.semicolon = semicolon;
        }
        node.after = self.texts.join(node.after, spaces);
        self.semicolon = false;
    }

    fn end(&mut self, token: Token) -> Result<(), Rejected> {
        self.close_current();
        if self.current == 0 {
            return Err(self.reject(Message::UnexpectedClosingBrace, token.range.start));
        }
        let current = self.current;
        let node = self.node(current);
        node.end = Some(token.start + 1);
        self.current = node.parent;
        Ok(())
    }

    fn free_semicolon(&mut self, token: Token) {
        self.spaces = self.texts.join(self.spaces, token.range);
        let current = self.current;
        let prev = self.node(current).last_child;
        if prev == 0 {
            return;
        }
        let node = &mut self.nodes[prev as usize];
        if node.kind == Kind::Rule && self.rule_with_own_semicolon != Some(prev) {
            node.end = Some(token.start + (self.spaces.end - self.spaces.start));
            self.rule_with_own_semicolon = Some(prev);
            self.spaces = Range::default();
        }
    }

    /// Returns `inner` with whitespace trimmed from both ends.
    fn trimmed(&self, inner: Range) -> Range {
        let content = inner.of(self.css);
        let trimmed = bun_core::strings::trim_js_whitespace(content);
        let left = text::leading_white_space_len(content).min(content.len() - trimmed.len()) as u32;
        Range::new(
            inner.start + left,
            inner.start + left + trimmed.len() as u32,
        )
    }

    fn comment(&mut self, token: Token) {
        let id = self.new_node(Kind::Comment, token.start);
        let start = token.range.start + 2;
        let text = self.trimmed(match token.inline {
            true => Range::new(start, token.range.end),
            false => Range::new(start, token.range.end.saturating_sub(2).max(start)),
        });
        let node = self.node(id);
        node.end = token.last_position().map(|at| at + 1);
        node.text = text;
        node.raw_inline = token.inline;
    }

    fn atrule(&mut self, token: Token) -> Result<(), Rejected> {
        let name = Range::new(token.range.start + 1, token.range.end);
        match self.syntax {
            Syntax::Css => self.base_atrule(token.start, name),
            Syntax::Scss => {
                let mut name = name;
                let mut prev = token;
                while !self.tokenizer.end_of_file() {
                    let next = self
                        .tokenizer
                        .next_token(false)?
                        .ok_or_else(|| self.at_end())?;
                    if next.kind == TokenKind::Word
                        && prev.last.is_some_and(|last| next.start == last + 1)
                    {
                        name.end = next.range.end;
                        prev = next;
                    } else {
                        self.tokenizer.back(Some(next));
                        break;
                    }
                }
                self.base_atrule(token.start, name)
            }
            Syntax::Less => self.less_atrule(token, name),
        }
    }

    /// `atrule` in `postcss`. `start` is `token[2]` and `name` is `token[1].slice(1)`.
    fn base_atrule(&mut self, start: u32, name: Range) -> Result<(), Rejected> {
        if name.is_empty() {
            return Err(self.reject(Message::AtRuleWithoutName, start));
        }
        let id = self.new_node(Kind::AtRule, start);
        self.node(id).name = name;
        let is_statement =
            self.placeholder == Placeholder::Statement && is_placeholder(self.texts.of(name));

        let mut last = false;
        let mut open = false;
        let mut params: Vec<Token> = Vec::new();
        // The byte that closes each open bracket, and the bracket's offset.
        let mut brackets: Vec<(u8, u32)> = Vec::new();
        let is_media = is_media_at_rule(self.texts.of(name));
        // In a `//` comment, which `postcss-less` reads as code: the number of brackets that were open before it.
        let mut open_before_comment: Option<usize> = None;

        while !self.tokenizer.end_of_file() {
            let token = self
                .tokenizer
                .next_token(false)?
                .ok_or_else(|| self.at_end())?;
            let (text, at) = (self.text_of(token), token.range.start);
            match token.kind {
                TokenKind::Control(b'(') => brackets.push((b')', at)),
                TokenKind::Control(b'[') => brackets.push((b']', at)),
                TokenKind::Control(b'{') if !brackets.is_empty() => brackets.push((b'}', at)),
                TokenKind::Control(control)
                    if brackets.len() > open_before_comment.unwrap_or(0)
                        && brackets.last().is_some_and(|it| it.0 == control) =>
                {
                    brackets.pop();
                }
                // `postcss-scss` ends an unclosed `url(` at the end of the file.
                TokenKind::Brackets if self.syntax == Syntax::Scss && !text.ends_with(b")") => {
                    brackets.push((b')', at))
                }
                TokenKind::Word
                    if is_media
                        && self.syntax == Syntax::Less
                        && bun_core::strings::contains(text, b"//") =>
                {
                    open_before_comment.get_or_insert(brackets.len());
                }
                TokenKind::Space
                    if open_before_comment.is_some()
                        && bun_core::strings::contains_char(text, b'\n') =>
                {
                    brackets.truncate(open_before_comment.take().unwrap_or(0));
                }
                _ => {}
            }
            if brackets.is_empty() {
                if token.is(b';') {
                    self.node(id).end = Some(token.start + 1);
                    self.semicolon = true;
                    break;
                } else if token.is(b'{') {
                    open = true;
                    break;
                } else if token.is(b'}') {
                    if let Some(prev) = params.iter().rev().find(|it| it.kind != TokenKind::Space) {
                        self.node(id).end = prev.last_position().map(|at| at + 1);
                    }
                    self.end(token)?;
                    break;
                }
            }
            if is_statement
                && token.kind == TokenKind::Space
                && bun_core::strings::contains_char(self.text_of(token), b'\n')
                && params.iter().all(|it| match it.kind {
                    TokenKind::Space => true,
                    TokenKind::AtWord => {
                        is_placeholder(self.text_of(*it).get(1..).unwrap_or_default())
                    }
                    _ => false,
                })
            {
                self.tokenizer.back(Some(token));
                self.node(id).end = Some(name.end);
                last = true;
                break;
            }
            params.push(token);
            if self.tokenizer.end_of_file() {
                last = true;
                break;
            }
        }
        brackets.truncate(open_before_comment.unwrap_or(usize::MAX));
        // `postcss` accepts the rest of the file as params, and Prettier prints `@media (a { b { c: d } }` as `@media ;`.
        if is_media && let Some(&(_, at)) = brackets.first() {
            return Err(self.reject(Message::UnclosedBracket, at));
        }

        let between = self.texts.spaces_and_comments_from_end(&mut params);
        self.node(id).between = between;
        if !params.is_empty() {
            let skip = params
                .iter()
                .position(|token| !token.is_space_or_comment())
                .unwrap_or(params.len());
            let (after_name, params) = params.split_at(skip);
            let (after_name, range) =
                (self.texts.range_of(after_name), self.texts.range_of(params));
            let clean_params = clean(self.css, params, false);
            let node = self.node(id);
            node.after_name = after_name;
            node.params = range;
            node.clean_params = clean_params;
            if last {
                node.end = params
                    .last()
                    .and_then(|token| token.last_position())
                    .map(|at| at + 1);
                node.between = Range::default();
                self.spaces = between;
            }
        }
        if open {
            self.open(id);
        }
        Ok(())
    }

    fn other(&mut self, start: Token) -> Result<(), Rejected> {
        let mut tokens = std::mem::take(&mut self.token_buffer);
        tokens.clear();
        let result = self.other_with(start, &mut tokens);
        self.token_buffer = tokens;
        result
    }

    /// `tokens` must be empty.
    fn other_with(&mut self, start: Token, tokens: &mut Vec<Token>) -> Result<(), Rejected> {
        let mut end = false;
        let mut colon = false;
        let mut brackets: Vec<u8> = Vec::new();
        let mut custom_property = !std::mem::take(&mut self.is_custom_property_set)
            && self.text_of(start).starts_with(b"--");

        let mut next = Some(start);
        while let Some(token) = next {
            tokens.push(token);
            match token.kind {
                TokenKind::Control(b'(') => brackets.push(b')'),
                TokenKind::Control(b'[') => brackets.push(b']'),
                TokenKind::Control(b'{') if custom_property && colon => brackets.push(b'}'),
                TokenKind::Control(control) if brackets.is_empty() => match control {
                    b';' if colon => return self.decl(tokens, custom_property),
                    b';' => break,
                    // `postcss-less` restarts the statement with the word it made from `@{a}`. That produces the same
                    // tokens and the same state, so this just continues. Restarting rescans everything before the
                    // interpolation, which is quadratic for a selector with many of them.
                    b'{' if self.syntax == Syntax::Less
                        && self.less_rule_interpolation(tokens)? =>
                    {
                        custom_property = self.text_of(start).starts_with(b"--");
                    }
                    b'{' => return self.rule(tokens),
                    b'}' => {
                        tokens.pop();
                        self.tokenizer.back(Some(token));
                        end = true;
                        break;
                    }
                    b':' => colon = true,
                    _ => {}
                },
                TokenKind::Control(control) if brackets.last() == Some(&control) => {
                    brackets.pop();
                }
                _ => {}
            }
            next = self.tokenizer.next_token(false)?;
        }

        if self.tokenizer.end_of_file() {
            end = true;
        }
        if !brackets.is_empty() {
            return Err(self.reject(Message::UnclosedBracket, unclosed_bracket(tokens)));
        }
        if !(end && colon) {
            return self.unknown_word(tokens);
        }
        if !custom_property {
            while let Some(&token) = tokens.last().filter(|token| token.is_space_or_comment()) {
                tokens.pop();
                self.tokenizer.back(Some(token));
            }
        }
        self.decl(tokens, custom_property)
    }

    fn rule(&mut self, tokens: &mut Vec<Token>) -> Result<(), Rejected> {
        match self.syntax {
            Syntax::Css => {
                self.base_rule(tokens);
                Ok(())
            }
            Syntax::Scss => self.scss_rule(tokens),
            Syntax::Less => {
                self.less_rule(tokens);
                Ok(())
            }
        }
    }

    fn base_rule(&mut self, tokens: &mut Vec<Token>) {
        tokens.pop();
        let start = tokens.first().map_or(0, |token| token.start);
        let id = self.new_node(Kind::Rule, start);
        let between = self.texts.spaces_and_comments_from_end(tokens);
        let clean_selector = clean(self.css, tokens, false);
        let selector = self.texts.range_of(tokens);
        let node = self.node(id);
        node.between = between;
        node.selector = selector;
        node.clean_selector = clean_selector;
        self.open(id);
    }

    /// `colon`: returns the index of the first `:` outside of parentheses. Fails if no token comes before it.
    fn colon(&self, tokens: &[Token]) -> Result<Option<usize>, Rejected> {
        let mut brackets = 0i32;
        let mut prev: Option<Token> = None;
        for (index, &token) in tokens.iter().enumerate() {
            if token.is(b'(') {
                brackets += 1;
            }
            if token.is(b')') {
                brackets -= 1;
            }
            if brackets == 0 && token.is(b':') {
                match prev {
                    None => return Err(self.reject(Message::UnexpectedColon, token.range.start)),
                    Some(prev)
                        if prev.kind == TokenKind::Word && self.text_of(prev) == b"progid" =>
                    {
                        continue;
                    }
                    Some(_) => return Ok(Some(index)),
                }
            }
            prev = Some(token);
        }
        Ok(None)
    }

    /// Removes `!important` from the end of `tokens`. Only `tokens[base..]` can be part of it, and of those only the
    /// ones from index `lowest` on are examined. `any_case` also accepts uppercase.
    fn take_important(
        &mut self,
        id: NodeId,
        tokens: &mut Vec<Token>,
        base: usize,
        lowest: usize,
        any_case: bool,
    ) {
        let is = |text: &[u8], word: &[u8]| {
            if any_case {
                text.eq_ignore_ascii_case(word)
            } else {
                text == word
            }
        };
        let mut index = tokens.len();
        while index > base + lowest {
            index -= 1;
            let token = tokens[index];
            let text = self.text_of(token);
            if is(text, b"!important") {
                let string = self.texts.range_of(&tokens[index..]);
                tokens.truncate(index);
                let keep = base
                    + tokens[base..]
                        .iter()
                        .rposition(|it| it.kind != TokenKind::Space)
                        .map_or(0, |at| at + 1);
                let spaces = self.texts.range_of(&tokens[keep..]);
                let string = self.texts.join(spaces, string);
                tokens.truncate(keep);
                let is_plain = self.texts.of(string) == b" !important";
                let node = self.node(id);
                node.important = true;
                node.raw_important = (!is_plain).then_some(string);
                break;
            } else if is(text, b"important") {
                let mut cache = tokens[base..].to_vec();
                let mut string = Range::default();
                let mut j = index - base;
                while j > 0 {
                    let starts_with_bang =
                        bun_core::strings::trim_js_whitespace(self.texts.of(string))
                            .starts_with(b"!");
                    if starts_with_bang
                        && cache.get(j).is_some_and(|it| it.kind != TokenKind::Space)
                    {
                        break;
                    }
                    if let Some(token) = cache.pop() {
                        string = self.texts.join(token.range, string);
                    }
                    j -= 1;
                }
                if bun_core::strings::trim_js_whitespace(self.texts.of(string)).starts_with(b"!") {
                    let node = self.node(id);
                    node.important = true;
                    node.raw_important = Some(string);
                    tokens.truncate(base);
                    tokens.extend_from_slice(&cache);
                }
            }
            if !token.is_space_or_comment() {
                break;
            }
        }
    }

    fn decl(&mut self, tokens: &mut Vec<Token>, custom_property: bool) -> Result<(), Rejected> {
        let Some((&first, &last)) = tokens.first().zip(tokens.last()) else {
            return Err(self.at_end());
        };
        let id = self.new_node(Kind::Decl, first.start);
        if last.is(b';') {
            self.semicolon = true;
            tokens.pop();
        }
        let end = last
            .last_position()
            .or_else(|| tokens.iter().rev().find_map(|token| token.last_position()));
        self.node(id).end = end.map(|at| at + 1);

        let start = tokens
            .iter()
            .position(|token| token.kind == TokenKind::Word)
            .ok_or_else(|| self.reject(Message::PropertyWithoutName, first.range.start))?;
        let before = self.texts.range_of(&tokens[..start]);
        let node = &mut self.nodes[id as usize];
        node.before = self.texts.join(node.before, before);
        node.start = tokens[start].start;

        let prop_len = tokens[start..]
            .iter()
            .position(|token| token.is(b':') || token.is_space_or_comment())
            .unwrap_or(tokens.len() - start);
        let mut prop = self.texts.range_of(&tokens[start..start + prop_len]);
        let mut at = start + prop_len;

        let between_start = at;
        while let Some(&token) = tokens.get(at) {
            at += 1;
            if token.is(b':') {
                break;
            }
            if token.kind == TokenKind::Word
                && self
                    .text_of(token)
                    .iter()
                    .any(|&b| bun_core::strings::is_regexp_word_byte(b))
            {
                return Err(self.reject(Message::ExpectedColon, token.range.start));
            }
        }
        let mut between = self.texts.range_of(&tokens[between_start..at]);

        if matches!(self.texts.of(prop).first(), Some(b'_' | b'*')) {
            let node = &mut self.nodes[id as usize];
            node.before = self
                .texts
                .join(node.before, Range::new(prop.start, prop.start + 1));
            prop.start += 1;
        }

        let first_spaces_start = at;
        while tokens
            .get(at)
            .is_some_and(|token| token.is_space_or_comment())
        {
            at += 1;
        }
        self.take_important(id, tokens, at, 0, true);
        let (first_spaces, tokens) = tokens[first_spaces_start..].split_at(at - first_spaces_start);

        let has_word = tokens.iter().any(|token| !token.is_space_or_comment());
        let mut value = self.texts.range_of(tokens);
        let first_spaces_range = self.texts.range_of(first_spaces);
        let clean_value;
        if has_word {
            between = self.texts.join(between, first_spaces_range);
            clean_value = clean(self.css, tokens, custom_property);
        } else {
            value = self.texts.join(first_spaces_range, value);
            clean_value = clean(self.css, &[first_spaces, tokens].concat(), custom_property);
        }
        let extend = self.syntax == Syntax::Less
            && has_extend(
                clean_value
                    .as_deref()
                    .unwrap_or_else(|| self.texts.of(value)),
                b"extend(",
            );
        let node = self.node(id);
        node.prop = prop;
        node.between = between;
        node.value = value;
        node.clean_value = clean_value;
        node.extend = extend;

        if !custom_property && let Some(colon) = self.colon(tokens)? {
            return Err(self.reject(Message::UnexpectedColon, tokens[colon].range.start));
        }
        Ok(())
    }

    fn unknown_word(&mut self, tokens: &mut Vec<Token>) -> Result<(), Rejected> {
        let (Syntax::Less, Some(&first)) = (self.syntax, tokens.first()) else {
            return Err(match tokens.first() {
                Some(first) => self.reject(Message::NeitherDeclarationNorRule, first.range.start),
                None => self.at_end(),
            });
        };
        let symbol = self.text_of(first);
        if symbol == b"each"
            && tokens
                .get(1)
                .ok_or_else(|| self.reject(Message::NeitherDeclarationNorRule, first.range.start))?
                .is(b'(')
        {
            return self.less_each(tokens);
        }
        // `isMixinToken`
        let is_hash_color = symbol.strip_prefix(b"#").is_some_and(|digits| {
            matches!(digits.len(), 3 | 6) && digits.iter().all(u8::is_ascii_hexdigit)
        });
        let has_fraction =
            (1..symbol.len()).any(|at| symbol[at - 1] == b'.' && symbol[at].is_ascii_digit());
        if matches!(symbol.first(), Some(b'.' | b'#')) && !is_hash_color && !has_fraction {
            return self.less_mixin(tokens);
        }
        Err(self.reject(Message::NeitherDeclarationNorRule, first.range.start))
    }

    // ───────────────────────────── postcss-scss ─────────────────────────────

    fn scss_rule(&mut self, tokens: &mut Vec<Token>) -> Result<(), Rejected> {
        let mut with_colon = false;
        let mut brackets = 0;
        // The first character after the colon, ignoring comments, and whether everything after the colon is whitespace.
        let mut first_byte = None;
        let mut is_blank = true;
        for &token in tokens.iter() {
            let text = self.text_of(token);
            if with_colon {
                if token.kind != TokenKind::Comment && !token.is(b'{') {
                    first_byte = first_byte.or_else(|| text.first().copied());
                    is_blank = is_blank && bun_core::strings::trim_js_whitespace(text).is_empty();
                }
            } else if token.kind == TokenKind::Space
                && bun_core::strings::contains_char(text, b'\n')
            {
                break;
            } else if token.is(b'(') {
                brackets += 1;
            } else if token.is(b')') {
                brackets -= 1;
            } else if brackets == 0 && token.is(b':') {
                with_colon = true;
            }
        }
        if !with_colon
            || is_blank
            || first_byte
                .is_some_and(|b| matches!(b, b'#' | b':' | b'-') || b.is_ascii_alphabetic())
        {
            self.base_rule(tokens);
            return Ok(());
        }

        tokens.pop();
        let id = self.new_node(
            Kind::Decl,
            tokens.first().ok_or_else(|| self.at_end())?.start,
        );
        self.node(id).is_nested = true;
        let last = tokens
            .iter()
            .rev()
            .find(|token| token.kind != TokenKind::Space)
            .ok_or_else(|| self.at_end())?;
        self.node(id).end = last.last_position().map(|at| at + 1);

        let start = tokens
            .iter()
            .position(|token| token.kind == TokenKind::Word)
            .ok_or_else(|| {
                self.reject(Message::PropertyWithoutName, self.nodes[id as usize].start)
            })?;
        let before = self.texts.range_of(&tokens[..start]);
        let node = &mut self.nodes[id as usize];
        node.before = self.texts.join(node.before, before);
        node.start = tokens[start].start;

        let prop_len = tokens[start..]
            .iter()
            .position(|token| token.is(b':') || token.is_space_or_comment())
            .unwrap_or(tokens.len() - start);
        let mut prop = self.texts.range_of(&tokens[start..start + prop_len]);
        let mut at = start + prop_len;
        let between_start = at;
        while let Some(&token) = tokens.get(at) {
            at += 1;
            if token.is(b':') {
                break;
            }
        }
        if matches!(self.texts.of(prop).first(), Some(b'_' | b'*')) {
            let node = &mut self.nodes[id as usize];
            node.before = self
                .texts
                .join(node.before, Range::new(prop.start, prop.start + 1));
            prop.start += 1;
        }
        while tokens
            .get(at)
            .is_some_and(|token| token.is_space_or_comment())
        {
            at += 1;
        }
        let between = self.texts.range_of(&tokens[between_start..at]);
        self.take_important(id, tokens, at, 1, false);
        let tokens = &tokens[at..];

        let clean_value = clean(self.css, tokens, false);
        let value = self.texts.range_of(tokens);
        let node = self.node(id);
        node.prop = prop;
        node.between = between;
        node.value = value;
        node.clean_value = clean_value;
        if let Some(colon) = self.colon(tokens)? {
            return Err(self.reject(Message::UnexpectedColon, tokens[colon].range.start));
        }
        self.open(id);
        Ok(())
    }

    // ───────────────────────────── postcss-less ─────────────────────────────

    /// `interpolation`: merges `@{a}` and whatever is attached to it into one word.
    fn less_interpolation(&mut self, token: Token) -> Result<bool, Rejected> {
        let next = self.tokenizer.next_token(false)?;
        if token.range.end - token.range.start > 1 || !next.ok_or_else(|| self.at_end())?.is(b'{') {
            self.tokenizer.back(next);
            return Ok(false);
        }
        let mut last = next.ok_or_else(|| self.at_end())?;
        let mut following = self.tokenizer.next_token(false)?;
        while let Some(token) = following.filter(|it| it.kind == TokenKind::Word || it.is(b'}')) {
            last = token;
            following = self.tokenizer.next_token(false)?;
        }
        self.tokenizer.back(following);
        self.tokenizer.back(Some(Token {
            kind: TokenKind::Word,
            range: Range::new(token.range.start, last.range.end),
            start: token.start,
            last: Some(last.start),
            inline: false,
        }));
        Ok(true)
    }

    fn less_atrule(&mut self, token: Token, name: Range) -> Result<(), Rejected> {
        if self.less_interpolation(token)? {
            return Ok(());
        }
        self.base_atrule(token.start, name)?;

        // `nodes/variable.js`
        let node = &mut self.nodes[self.last_node as usize];
        let name = self.texts.of(node.name);
        if !name.ends_with(b":") {
            return Ok(());
        }
        // `name.replace(":", "")` removes the first colon, which isn't necessarily the last.
        let first_colon = bun_core::strings::index_of_char_usize(name, b':').unwrap_or(0) as u32;
        let last_colon = Range::new(node.name.end - 1, node.name.end);
        node.name = self.texts.join(
            Range::new(node.name.start, node.name.start + first_colon),
            Range::new(node.name.start + first_colon + 1, node.name.end),
        );
        node.after_name = self.texts.join(last_colon, node.after_name);
        node.variable = true;
        let params = node
            .clean_params
            .as_deref()
            .unwrap_or_else(|| self.texts.of(node.params));
        if let Some(len) = leading_colon_len(params) {
            let skipped = Range::new(node.params.start, node.params.start + len as u32);
            node.after_name = self.texts.join(node.after_name, skipped);
        }
        Ok(())
    }

    fn less_each(&mut self, tokens: &mut Vec<Token>) -> Result<(), Rejected> {
        let first_paren = tokens
            .iter()
            .position(|token| token.is(b'('))
            .ok_or_else(|| self.at_end())?;
        let last_paren = tokens
            .iter()
            .rposition(|token| token.is(b')'))
            .ok_or_else(|| self.reject(Message::UnclosedBracket, unclosed_bracket(tokens)))?;
        let params = self
            .texts
            .range_of(&tokens[first_paren..(first_paren + last_paren).min(tokens.len())]);
        tokens.drain(first_paren..(first_paren + last_paren).min(tokens.len()));
        for &token in tokens.iter().rev() {
            self.tokenizer.back(Some(token));
        }
        let first = self
            .tokenizer
            .next_token(false)?
            .ok_or_else(|| self.at_end())?;
        // `postcss-less` prepends a space to the name, which `atrule` then strips instead of an `@`.
        self.less_atrule(first, first.range)?;
        let id = self.last_node;
        let node = self.node(id);
        node.function = true;
        node.params = params;
        node.clean_params = None;
        Ok(())
    }

    fn less_mixin(&mut self, tokens: &mut Vec<Token>) -> Result<(), Rejected> {
        let first = *tokens.first().ok_or_else(|| self.at_end())?;
        let identifier = Range::new(first.range.start, first.range.start + 1);
        let brackets_index = tokens
            .iter()
            .position(|token| token.kind == TokenKind::Brackets);
        let first_paren = tokens.iter().position(|token| token.is(b'('));

        // Rule sets as arguments: everything in the parentheses becomes one token.
        if brackets_index.is_none_or(|index| index > 3)
            && let Some(first_paren) = first_paren.filter(|&index| index > 0)
        {
            let last_paren = tokens
                .iter()
                .rposition(|token| token.is(b')'))
                .ok_or_else(|| self.reject(Message::UnclosedBracket, unclosed_bracket(tokens)))?;
            // This is the end that `postcss-less` computes. It overshoots if more than the name comes before the
            // parenthesis.
            let contents = tokens
                .get(first_paren..(last_paren + first_paren).min(tokens.len()))
                .unwrap_or_default();
            let brackets = Token {
                kind: TokenKind::Brackets,
                range: Range::new(
                    contents.first().map_or(0, |it| it.range.start),
                    contents.last().map_or(0, |it| it.range.end),
                ),
                start: tokens[first_paren].start,
                last: None,
                inline: false,
            };
            tokens.splice(first_paren..=last_paren.max(first_paren), [brackets]);
        }

        let mut important_start = None;
        let mut important_end = 0;
        for (index, &token) in tokens.iter().enumerate() {
            let text = self.text_of(token);
            if text == b"!" || important_start.is_some() {
                important_start = important_start.or(Some(index));
                important_end = index + 1;
            }
            if text == b"important" {
                break;
            }
        }
        if let Some(start) = important_start {
            let combined = Token {
                kind: TokenKind::Word,
                range: Range::new(
                    tokens[start].range.start,
                    tokens[important_end - 1].range.end,
                ),
                start: tokens[start].start,
                last: tokens[start].last,
                inline: false,
            };
            tokens.splice(start..important_end, [combined]);
        }

        // `/(!\s*important)$/i`
        let important_index = tokens.iter().position(|&token| {
            let text = self.text_of(token);
            text.split_last_chunk::<9>().is_some_and(|(before, word)| {
                word.eq_ignore_ascii_case(b"important")
                    && bun_core::strings::trim_js_whitespace_end(before).ends_with(b"!")
            })
        });
        let important = important_index
            .filter(|&index| index > 0)
            .map(|index| tokens.remove(index).range);

        for &token in tokens.iter().rev() {
            self.tokenizer.back(Some(token));
        }
        let first = self
            .tokenizer
            .next_token(false)?
            .ok_or_else(|| self.at_end())?;
        self.less_atrule(first, Range::new(first.range.start + 1, first.range.end))?;
        let id = self.last_node;
        let node = self.node(id);
        node.mixin = true;
        node.identifier = identifier;
        if let Some(important) = important {
            node.important = true;
            node.raw_important = Some(important);
        }
        Ok(())
    }

    /// The first half of `rule`. Returns true if `tokens` ends with the `@{` of an interpolation. In that case those
    /// two tokens are removed, and the tokenizer's next token is the whole interpolation.
    fn less_rule_interpolation(&mut self, tokens: &mut Vec<Token>) -> Result<bool, Rejected> {
        let [.., prev, last] = tokens[..] else {
            return Ok(false);
        };
        if prev.kind != TokenKind::AtWord || !last.is(b'{') {
            return Ok(false);
        }
        self.tokenizer.back(Some(last));
        let is_interpolation = self.less_interpolation(prev)?;
        if is_interpolation {
            tokens.truncate(tokens.len() - 2);
        }
        Ok(is_interpolation)
    }

    fn less_rule(&mut self, tokens: &mut Vec<Token>) {
        self.base_rule(tokens);
        let node = &mut self.nodes[self.last_node as usize];
        node.extend = has_extend(
            node.clean_selector
                .as_deref()
                .unwrap_or_else(|| self.texts.of(node.selector)),
            b":extend(",
        );
    }

    /// `isInlineComment`
    fn less_inline_comment(&mut self, mut token: Token) -> Result<bool, Rejected> {
        let text = self.text_of(token);
        if token.kind == TokenKind::Word && text.starts_with(b"//") {
            let mut end = token.range.start;
            let mut remaining_input = None;
            let mut current = Some(token);
            while let Some(part) = current {
                let text = self.text_of(part);
                if let Some(line_break) = bun_core::strings::index_of_char_usize(text, b'\n') {
                    // `/['"].*\r?\n/`: a string that continues on the next line.
                    let last_line_break =
                        bun_core::strings::last_index_of_char(text, b'\n').unwrap_or(line_break);
                    if bun_core::strings::index_of_any(&text[..last_line_break], b"'\"").is_some() {
                        end = part.range.start + line_break as u32;
                        remaining_input = Some(end as usize);
                    } else {
                        self.tokenizer.back(Some(part));
                    }
                    break;
                }
                end = part.range.end;
                current = self.tokenizer.next_token(true)?;
            }
            let id = self.new_node(Kind::Comment, token.start);
            let text = self.trimmed(Range::new(token.range.start + 2, end));
            let node = self.node(id);
            node.inline = true;
            node.text = text;
            // From here on, `postcss-less` counts offsets from the start of the remaining text.
            if let Some(pos) = remaining_input {
                self.tokenizer.pos = pos;
                self.tokenizer.shift = pos;
                self.tokenizer.buffer.clear();
                self.tokenizer.returned.clear();
                self.tokenizer.last_bad_paren = None;
            }
            return Ok(true);
        }
        if text == b"/" {
            let mut next = self
                .tokenizer
                .next_token(true)?
                .ok_or_else(|| self.at_end())?;
            if next.kind == TokenKind::Comment && self.text_of(next).starts_with(b"/*") {
                next.kind = TokenKind::Word;
                next.range.start += 1;
                token.range.end += 1;
                self.tokenizer.back(Some(next));
                return self.less_inline_comment(token);
            }
            // Otherwise `next` is lost, as in `postcss-less`.
        }
        Ok(false)
    }
}

/// A top-level statement in a style sheet, as `postcss-safe-parser` 7 has it.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum SafeStatement {
    /// A declaration, from its first word: its start and end (`source.start.offset`, `source.end.offset`), and the span
    /// of `prop` without a leading `_` or `*`, which then comes before it.
    Declaration {
        start: u32,
        end: u32,
        prop: (u32, u32),
    },
    Comment {
        start: u32,
        end: u32,
    },
}

/// What eslint-plugin-svelte 3's `TemplateSafeParser` produces for `css`, the value of a component's `style` attribute:
/// `postcss-safe-parser` 7 on `postcss` 8.5's tokens with `ignoreErrors`, where `templateTokenize` makes one word from
/// a `{` up to its `}`. So there are no blocks. `None` if there's an at-rule, in which case the plugin doesn't read the
/// value. Offsets are bytes of `css`. Where `postcss` would leave a position `undefined` or `0` and fall back to the
/// next one (`token[3] || token[2]`), so does this.
pub fn parse_safe_template(css: &[u8]) -> Option<Vec<SafeStatement>> {
    if css.len() >= (u32::MAX / 2) as usize {
        return None;
    }
    let mut parser = SafeParser {
        css,
        tokenizer: Tokenizer {
            css,
            syntax: Syntax::Css,
            rejection: Rejection::default(),
            pos: 0,
            shift: 0,
            buffer: Vec::new(),
            returned: Vec::new(),
            last_bad_paren: None,
            next_close: None,
        },
        statements: Vec::new(),
        has_block: false,
    };
    while !parser.tokenizer.end_of_file() {
        let token = parser.next()?;
        match token.kind {
            TokenKind::Space | TokenKind::Control(b';' | b'}') => {}
            TokenKind::Comment => parser.statements.push(SafeStatement::Comment {
                start: token.start,
                end: token.last.unwrap_or(token.start) + 1,
            }),
            TokenKind::AtWord | TokenKind::Control(b'{') => return None,
            _ => parser.other(token),
        }
        if parser.has_block {
            return None;
        }
    }
    Some(parser.statements)
}

/// JavaScript's `a || b` for two positions, where `0` also counts as no position.
fn either(a: Option<u32>, b: Option<u32>) -> Option<u32> {
    a.filter(|&it| it != 0).or(b)
}

/// `token[2]`, which a space doesn't have.
fn start_of(token: Token) -> Option<u32> {
    (token.kind != TokenKind::Space).then_some(token.start)
}

struct SafeParser<'a> {
    css: &'a [u8],
    tokenizer: Tokenizer<'a>,
    statements: Vec<SafeStatement>,
    /// True once a rule has started, which the plugin doesn't read either.
    has_block: bool,
}

impl SafeParser<'_> {
    /// `templateTokenize`'s `nextToken`.
    fn next(&mut self) -> Option<Token> {
        let mut depth = 0i32;
        let mut merged: Option<(Token, Option<u32>, u32)> = None;
        while let Some(token) = self.tokenizer.next_token(true).ok().flatten() {
            match token.kind {
                TokenKind::Control(b'{') => depth += 1,
                TokenKind::Control(b'}') => depth -= 1,
                _ => {}
            }
            if depth != 0 || merged.is_some() {
                let last = merged.as_ref().and_then(|it| it.1);
                let last = either(either(token.last, start_of(token)), last);
                let first = merged.map_or(token, |it| it.0);
                merged = Some((first, last, token.range.end));
            }
            if depth == 0 {
                match merged {
                    None => return Some(token),
                    Some(_) => break,
                }
            }
        }
        let (first, last, end) = merged?;
        Some(Token {
            kind: TokenKind::Word,
            range: Range::new(first.range.start, end),
            start: first.start,
            last,
            inline: false,
        })
    }

    /// `postcss`'s `Parser#other`.
    fn other(&mut self, start: Token) {
        let is_custom = start.range.of(self.css).starts_with(b"--");
        let (mut tokens, mut brackets, mut colon, mut end) = (Vec::new(), Vec::new(), false, false);
        let mut next = Some(start);
        while let Some(token) = next {
            tokens.push(token);
            match token.kind {
                TokenKind::Control(b'(') => brackets.push(b')'),
                TokenKind::Control(b'[') => brackets.push(b']'),
                TokenKind::Control(b'{') if is_custom && colon => brackets.push(b'}'),
                TokenKind::Control(control) if brackets.is_empty() => match control {
                    b';' if colon => return self.decl(&tokens),
                    b';' => break,
                    b'{' => {
                        self.has_block = true;
                        return;
                    }
                    b'}' => {
                        self.tokenizer.back(tokens.pop());
                        end = true;
                        break;
                    }
                    b':' => colon = true,
                    _ => {}
                },
                TokenKind::Control(control) if brackets.last() == Some(&control) => {
                    brackets.pop();
                }
                _ => {}
            }
            next = self.next();
        }
        end |= self.tokenizer.end_of_file();
        if end && colon {
            if !is_custom {
                while tokens.last().is_some_and(|it| it.is_space_or_comment()) {
                    self.tokenizer.back(tokens.pop());
                }
            }
            self.decl(&tokens);
        }
    }

    /// `postcss-safe-parser`'s `decl`: `postcss`'s, where a word spans several tokens. The safe parser's
    /// `precheckMissedSemicolon` makes a separate declaration of what follows a word before a second `:`, and so on,
    /// which is a loop here where `postcss` recurses.
    fn decl(&mut self, mut tokens: &[Token]) {
        loop {
            if tokens.len() < 2 || !tokens.iter().any(|it| it.kind == TokenKind::Word) {
                return;
            }
            let Some((&last, before)) = tokens.split_last() else {
                return;
            };
            if last.is(b';') {
                tokens = before;
            }
            let positioned = (tokens.iter().rev())
                .find_map(|it| either(it.last, start_of(*it)).filter(|&at| at != 0));
            let end = either(either(last.last, start_of(last)), positioned).unwrap_or(0) + 1;
            let Some(mut at) = tokens.iter().position(|it| it.kind == TokenKind::Word) else {
                return;
            };
            let prop_start = at;
            while tokens
                .get(at)
                .is_some_and(|it| !it.is(b':') && !it.is_space_or_comment())
            {
                at += 1;
            }
            let (first, mut prop) = (tokens[prop_start], Range::new(0, 0));
            if let Some(prop_end) = at.checked_sub(1).and_then(|it| tokens.get(it)) {
                prop = Range::new(first.range.start, prop_end.range.end);
            }
            if matches!(prop.of(self.css).first(), Some(b'_' | b'*')) {
                prop.start += 1;
            }
            self.statements.push(SafeStatement::Declaration {
                start: first.start,
                end,
                prop: (prop.start, prop.end),
            });
            while let Some(token) = tokens.get(at) {
                at += 1;
                if token.is(b':') {
                    break;
                }
            }
            while tokens.get(at).is_some_and(|it| it.is_space_or_comment()) {
                at += 1;
            }
            let value = tokens.get(at..).unwrap_or_default();
            let Some(colon) = self.colon(value) else {
                return;
            };
            let word = (0..colon)
                .rev()
                .find(|&it| value[it].kind == TokenKind::Word);
            match word.filter(|&it| it > 0) {
                Some(next_start) => tokens = &value[next_start..],
                None => return,
            }
        }
    }

    /// `postcss`'s `Parser#colon`, whose `doubleColon` the safe parser leaves alone.
    fn colon(&self, tokens: &[Token]) -> Option<usize> {
        let (mut brackets, mut prev) = (0i32, None::<Token>);
        for (i, &token) in tokens.iter().enumerate() {
            match token.kind {
                TokenKind::Control(b'(') => brackets += 1,
                TokenKind::Control(b')') => brackets -= 1,
                _ => {}
            }
            if brackets == 0 && token.is(b':') {
                match prev {
                    None => {}
                    Some(it)
                        if it.kind == TokenKind::Word && it.range.of(self.css) == b"progid" =>
                    {
                        continue;
                    }
                    Some(_) => return Some(i),
                }
            }
            prev = Some(token);
        }
        None
    }
}

pub(crate) fn parse(
    css: &[u8],
    syntax: Syntax,
    placeholder: Placeholder,
) -> Result<Tree, SyntaxError> {
    parse_from(css, syntax, 0, false, placeholder)
}

/// Parses `--a: { .. }`, which spans from `start` to the end of `css`, as if it were the rule `a: { .. }`. Prettier
/// does this by rewriting the name and replacing everything before it with spaces.
pub(crate) fn parse_custom_property_set(
    css: &[u8],
    syntax: Syntax,
    start: u32,
) -> Result<Tree, SyntaxError> {
    parse_from(css, syntax, start as usize, true, Placeholder::AtRule)
}

fn parse_from(
    css: &[u8],
    syntax: Syntax,
    pos: usize,
    is_custom_property_set: bool,
    placeholder: Placeholder,
) -> Result<Tree, SyntaxError> {
    // Half of the `u32` range is reserved for `Texts::extra`, which is never longer than the text.
    if css.len() >= (u32::MAX / 2) as usize {
        return Err(SyntaxError(Message::TooLarge, 0));
    }
    let mut parser = Parser {
        css,
        texts: Texts {
            css,
            extra: Vec::new(),
            is_in_order: syntax != Syntax::Less,
        },
        syntax,
        tokenizer: Tokenizer {
            css,
            syntax,
            rejection: Rejection::default(),
            pos,
            shift: 0,
            buffer: Vec::new(),
            returned: Vec::new(),
            last_bad_paren: None,
            next_close: None,
        },
        nodes: Vec::with_capacity((css.len() - pos.min(css.len())) / 32 + 1),
        current: 0,
        last_node: 0,
        spaces: Range::default(),
        semicolon: false,
        rule_with_own_semicolon: None,
        is_custom_property_set,
        token_buffer: Vec::new(),
        placeholder,
    };
    parser.nodes.push(Node {
        has_block: true,
        ..Node::default()
    });
    parser
        .parse()
        .map_err(|_| parser.tokenizer.rejection.reason())?;
    Ok(Tree {
        nodes: parser.nodes,
        extra: parser.texts.extra,
    })
}
