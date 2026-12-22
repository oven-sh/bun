//! ESLint's `lib/rules/utils/ast-utils.js`.
//!
//! Every export is here under its name in snake case. General differences:
//!
//! - No function takes `sourceCode` or a scope, because a handle knows its file. Functions without a handle argument
//!   take the `&File` first.
//! - A function is a [`Func`], whatever owns it. Where ESLint looks at a function's `node.parent` to find the
//!   `MethodDefinition`, the `PropertyDefinition` or the `Property`, these functions do that themselves.
//! - `ChainExpression` isn't a node, so `skipChainExpression` is the identity, and everything that calls it upstream
//!   takes the member access or the call itself.
//! - A name or a pattern that upstream takes as `string | RegExp` is an `Option<&str>` here, with a
//!   `_with` variant that takes functions.
//! - Token predicates take `&Token`, which is what `Iterator::find`, `filter`, `take_while` and `skip_while` pass:
//!   `file.tokens_after(node).find(is_comma_token)`.
//! - A location is a [`Span`], which is what `cx.report` takes.

use super::ancestor_memo::AncestorMemo;
use super::estree_compat::{
    estree_parent, estree_span, get_node_by_range_index, is_assignment_target, is_chain_root,
    is_expression_statement, is_in_type_query, type_annotation_span,
};
use super::text;
use crate::ast::{
    BinOp, Chain, Expr, ExprKind, ExprTag, File, Flags, FnBody, FnKind, Func, Key, KeyKind, Member,
    MemberKind, Name, Node, PatKind, PatProp, Prop, PropKind, Stmt, StmtKind, StmtTag, UnOp,
    VarKind,
};
use crate::fix::Fix;
use crate::linter::globals::Meaning;
use crate::semantic::{Reference, Scope, Symbol};
use crate::span::{Span, Spanned};
use crate::tokens::{Token, TokenKind, skip_trivia, skip_trivia_back, token_len};
use bun_core::strings;
use bun_sema::hir;
use rustc_hash::FxHashMap;
use smallvec::SmallVec;
use std::borrow::Cow;

// ───────────────────────────── constants ─────────────────────────────

/// ESLint's `COMMENTS_IGNORE_PATTERN.test(value)`, for a comment's value.
pub fn matches_comments_ignore_pattern(value: &[u8]) -> bool {
    let rest = strings::trim_js_whitespace_start(value);
    if rest.starts_with(b"eslint") || rest.starts_with(b"jscs") {
        return true;
    }
    [
        "jshint", "jslint", "istanbul", "globals", "global", "exported",
    ]
    .iter()
    .filter_map(|word| rest.strip_prefix(word.as_bytes()))
    .any(|after| strings::wtf8_first_codepoint(after).is_some_and(strings::is_js_whitespace))
}

/// ESLint's `STATEMENT_LIST_PARENTS.has(node.type)`, for a statement's parent: a `Program`, a `BlockStatement`, a
/// `StaticBlock` or a `SwitchCase`. A function's body is a `BlockStatement`, and the parent of a statement in it is the
/// `Func`.
pub fn is_statement_list_parent(parent: Node<'_>) -> bool {
    match parent {
        Node::File(_) | Node::Func(_) | Node::Case(_) => true,
        Node::Stmt(statement) => matches!(
            statement.kind(),
            StmtKind::Block(_) | StmtKind::Switch { .. }
        ),
        _ => false,
    }
}

/// The ECMAScript version that defines the global variable `name`, numbered like `LanguageOptions::ecma_version`.
/// ESLint's `conf/globals.js`.
pub fn ecmascript_global_since(name: &[u8]) -> Option<u32> {
    Some(match name {
        b"Array"
        | b"Boolean"
        | b"constructor"
        | b"Date"
        | b"decodeURI"
        | b"decodeURIComponent"
        | b"encodeURI"
        | b"encodeURIComponent"
        | b"Error"
        | b"escape"
        | b"eval"
        | b"EvalError"
        | b"Function"
        | b"hasOwnProperty"
        | b"Infinity"
        | b"isFinite"
        | b"isNaN"
        | b"isPrototypeOf"
        | b"Math"
        | b"NaN"
        | b"Number"
        | b"Object"
        | b"parseFloat"
        | b"parseInt"
        | b"propertyIsEnumerable"
        | b"RangeError"
        | b"ReferenceError"
        | b"RegExp"
        | b"String"
        | b"SyntaxError"
        | b"toLocaleString"
        | b"toString"
        | b"TypeError"
        | b"undefined"
        | b"unescape"
        | b"URIError"
        | b"valueOf" => 3,
        b"JSON" => 5,
        b"ArrayBuffer" | b"DataView" | b"Float32Array" | b"Float64Array" | b"Int16Array"
        | b"Int32Array" | b"Int8Array" | b"Intl" | b"Map" | b"Promise" | b"Proxy" | b"Reflect"
        | b"Set" | b"Symbol" | b"Uint16Array" | b"Uint32Array" | b"Uint8Array"
        | b"Uint8ClampedArray" | b"WeakMap" | b"WeakSet" => 2015,
        b"Atomics" | b"SharedArrayBuffer" => 2017,
        b"BigInt" | b"BigInt64Array" | b"BigUint64Array" | b"globalThis" => 2020,
        b"AggregateError" | b"FinalizationRegistry" | b"WeakRef" => 2021,
        b"Float16Array" | b"Iterator" => 2025,
        b"AsyncDisposableStack" | b"DisposableStack" | b"SuppressedError" | b"Temporal" => 2026,
        _ => return None,
    })
}

/// ESLint's `name in ECMASCRIPT_GLOBALS`: the latest ECMAScript version defines the global variable `name`.
#[inline]
pub fn is_ecmascript_global(name: &[u8]) -> bool {
    ecmascript_global_since(name).is_some()
}

/// True if `name` is in oxlint's list of built-in globals, which has neither `Temporal` nor what the global object
/// inherits from `Object.prototype`.
pub fn is_builtin_global_of_oxlint(name: &[u8]) -> bool {
    !matches!(
        name,
        b"constructor"
            | b"hasOwnProperty"
            | b"isPrototypeOf"
            | b"propertyIsEnumerable"
            | b"Temporal"
            | b"toLocaleString"
            | b"toString"
            | b"valueOf"
    ) && is_ecmascript_global(name)
}

// ───────────────────────────── tokens ─────────────────────────────

pub use super::eslint_utils::{
    is_arrow_token, is_closing_brace_token, is_closing_paren_token, is_colon_token, is_comma_token,
    is_not_closing_paren_token, is_not_semicolon_token, is_opening_brace_token,
    is_opening_bracket_token, is_opening_paren_token, is_semicolon_token,
};

/// ESLint's `isTokenOnSameLine`: `left` ends on the line where `right` starts. Each is a token, a comment or a node.
pub fn is_token_on_same_line(file: &File<'_>, left: impl Spanned, right: impl Spanned) -> bool {
    let between = left.span().between(right.span());
    match between.start <= between.end {
        true => is_on_one_line(file, between),
        false => file.line_of(between.start) == file.line_of(between.end),
    }
}

/// True if `span` has no line break. It scans the start of the span, where most spans with a line break have their
/// first one. For the rest of a long span, such as many comments between two tokens, it uses the file's line table,
/// which doesn't take time proportional to the length.
#[inline(never)]
pub fn is_on_one_line(file: &File<'_>, span: Span) -> bool {
    const SCANNED_PREFIX_LEN: u32 = 512;
    if span.len() <= SCANNED_PREFIX_LEN {
        return !strings::contains_js_line_break(file.slice(span));
    }
    let middle = span.start + SCANNED_PREFIX_LEN;
    !strings::contains_js_line_break(file.slice(Span::new(span.start, middle)))
        && file.is_on_same_line(middle, span.end)
}

/// True if a `/` follows a `yield` or an `await` in `text`. Whether that `/` divides depends on the enclosing function.
fn has_slash_after_yield_or_await(text: &[u8]) -> bool {
    [&b"yield"[..], b"await"].into_iter().any(|word| {
        let mut rest = text;
        while let Some(found) = strings::index_of(rest, word) {
            rest = rest.get(found + word.len()..).unwrap_or_default();
            if rest.get(skip_trivia(rest, 0) as usize) == Some(&b'/') {
                return true;
            }
        }
        false
    })
}

/// Returns `equal_tokens` for `left` and `right`, which follow the same tokens, no matter what both start in: code, a
/// regular expression or a template. Up to the first difference they're in the same context. `None` if a comment may
/// have started before that, or if the difference may be whitespace, a comment or an escape in a name.
fn equal_tokens_in_any_context(left: &[u8], right: &[u8]) -> Option<bool> {
    let same = left.iter().zip(right).take_while(|(a, b)| a == b).count();
    let (common, a, b) = (left.get(..same)?, left.get(same), right.get(same));
    if a.is_none() && b.is_none() {
        return Some(true);
    }
    let may_start_trivia_or_escape = |byte: Option<&u8>| {
        matches!(
            byte,
            Some(..=b' ' | b'/' | b'*' | b'\\' | b'<' | b'!' | b'-' | 0x80..)
        )
    };
    if may_start_trivia_or_escape(a)
        || may_start_trivia_or_escape(b)
        || [&b"//"[..], b"/*", b"--"]
            .into_iter()
            .any(|it| strings::contains(common, it))
    {
        return None;
    }
    // `\u0061` and `\u{61}`
    let digits = common
        .iter()
        .rev()
        .take_while(|it| it.is_ascii_hexdigit() || **it == b'{')
        .count();
    (!common.get(..same - digits)?.ends_with(b"\\u")).then_some(false)
}

/// Returns `equal_tokens` for the texts `left` and `right`, if it can tell without tokenizing them. It compares them
/// byte by byte, and whitespace and comments against whitespace and comments. Starting at a `/` that isn't a comment, a
/// template substitution, an escape in a name or a non-ASCII character outside a string, it defers to
/// [`equal_tokens_in_any_context`]. `None` if that isn't enough, for example where only one of the two has
/// whitespace, which may or may not separate two tokens.
fn equal_tokens_of_plain_text(left: &[u8], right: &[u8]) -> Option<bool> {
    let can_start_trivia = |byte: Option<&u8>| matches!(byte, Some(b'\t'..=b'\r' | b' ' | b'/'));
    let is_word_byte = |byte: Option<&u8>| {
        byte.is_some_and(|it| it.is_ascii_alphanumeric() || matches!(it, b'_' | b'$'))
    };
    // `<!--` and `-->` can start a comment.
    let is_in_html_comment_mark = |text: &[u8], at: usize| {
        let (before, rest) = text.split_at(at);
        rest.starts_with(b"-->") || rest.starts_with(b"--") && before.ends_with(b"<!")
    };
    let in_any_context =
        |l: usize, r: usize| match equal_tokens_in_any_context(left.get(l..)?, right.get(r..)?)? {
            true => (!has_slash_after_yield_or_await(left)).then_some(true),
            false => Some(false),
        };
    let (mut l, mut r) = (0, 0);
    // The quote of the string, or of the template before its first substitution, that both are in. It's one token that
    // starts at the same position in both.
    let mut quote = None;
    loop {
        if let Some(open) = quote {
            let (a, b) = (*left.get(l)?, *right.get(r)?);
            if a != b {
                return Some(false);
            }
            match a {
                b'$' if open == b'`' && left.get(l + 1) == Some(&b'{') => {
                    return in_any_context(l, r);
                }
                b'\\' => {
                    if *left.get(l + 1)? != *right.get(r + 1)? {
                        return Some(false);
                    }
                    (l, r) = (l + 1, r + 1);
                }
                _ if a == open => quote = None,
                _ => {}
            }
            (l, r) = (l + 1, r + 1);
            continue;
        }
        if can_start_trivia(left.get(l)) || can_start_trivia(right.get(r)) {
            let after = (
                skip_trivia(left, l as u32) as usize,
                skip_trivia(right, r as u32) as usize,
            );
            if (after.0 > l) != (after.1 > r) {
                // A word that ends in one text continues in the other.
                let word_continues = is_word_byte(left.get(l)) || is_word_byte(right.get(r));
                return (word_continues && l > 0 && is_word_byte(left.get(l - 1))).then_some(false);
            }
            (l, r) = after;
        }
        let (a, b) = match (left.get(l), right.get(r)) {
            (None, None) => return Some(true),
            (Some(&a), Some(&b)) => (a, b),
            _ => return Some(false),
        };
        if a == b'-' && is_in_html_comment_mark(left, l)
            || b == b'-' && is_in_html_comment_mark(right, r)
        {
            return None;
        }
        if matches!(a, b'/' | b'\\' | 0x80..) || matches!(b, b'/' | b'\\' | 0x80..) {
            return if a == b { in_any_context(l, r) } else { None };
        }
        if a != b {
            return Some(false);
        }
        if matches!(a, b'"' | b'\'' | b'`') {
            quote = Some(a);
        }
        (l, r) = (l + 1, r + 1);
    }
}

/// ESLint's `equalTokens`: `left` and `right` consist of the same tokens.
#[inline]
pub fn equal_tokens<'a>(file: &'a File<'a>, left: impl Spanned, right: impl Spanned) -> bool {
    equal_tokens_in(file, left.span(), right.span())
}

fn equal_tokens_in<'a>(file: &'a File<'a>, left: Span, right: Span) -> bool {
    let compare_all_tokens = || {
        let (left, right) = (file.tokens_in(left), file.tokens_in(right));
        left.len() == right.len()
            && left
                .zip(right)
                .all(|(l, r)| l.kind() == r.kind() && l.has_same_value(r))
    };
    // In JSX, whitespace can be text, and what counts as a name depends on the position.
    if file.hir.jsx.is_empty()
        && let Some(answer) = equal_tokens_of_plain_text(file.slice(left), file.slice(right))
    {
        debug_assert_eq!(answer, compare_all_tokens());
        return answer;
    }
    compare_all_tokens()
}

/// ESLint's `canContinueExpressionInClassBody`.
pub fn can_continue_expression_in_class_body(token: &Token<'_>) -> bool {
    match token.kind() {
        TokenKind::Punctuator => token.is("[") || token.is("*"),
        TokenKind::Identifier | TokenKind::Keyword => token.is("in") || token.is("instanceof"),
        _ => false,
    }
}

/// `/^(?:0|0[0-7]*[89]\d*|[1-9](?:_?\d)*)$/u`
fn is_decimal_integer_text(raw: &[u8]) -> bool {
    match raw {
        [b'0'] => true,
        [b'0', rest @ ..] => {
            rest.iter().all(u8::is_ascii_digit) && strings::index_of_any(rest, b"89").is_some()
        }
        [b'1'..=b'9', rest @ ..] => {
            let mut after_separator = false;
            for &c in rest {
                match c {
                    b'_' if !after_separator => after_separator = true,
                    b'0'..=b'9' => after_separator = false,
                    _ => return false,
                }
            }
            !after_separator
        }
        _ => false,
    }
}

/// ESLint's `isDirectiveComment`.
pub fn is_directive_comment(comment: &Token<'_>) -> bool {
    let value = strings::trim_js_whitespace(comment.comment_value());
    match comment.kind() {
        TokenKind::Line => value.starts_with(b"eslint-"),
        TokenKind::Block => ["eslint-", "eslint ", "globals ", "global ", "exported "]
            .iter()
            .any(|prefix| value.starts_with(prefix.as_bytes())),
        _ => false,
    }
}

/// The argument of [`can_tokens_be_adjacent`]: a token, or source text to tokenize.
#[derive(Copy, Clone)]
pub enum TokenOrText<'t> {
    Token(TokenKind, &'t [u8]),
    Text(&'t [u8]),
}

impl<'t, 'a: 't> From<Token<'a>> for TokenOrText<'t> {
    #[inline]
    fn from(token: Token<'a>) -> Self {
        TokenOrText::Token(token.kind(), token.text())
    }
}
impl<'t, 'a: 't> From<&Token<'a>> for TokenOrText<'t> {
    #[inline]
    fn from(token: &Token<'a>) -> Self {
        TokenOrText::Token(token.kind(), token.text())
    }
}
impl<'t> From<&'t str> for TokenOrText<'t> {
    #[inline]
    fn from(text: &'t str) -> Self {
        TokenOrText::Text(text.as_bytes())
    }
}
impl<'t> From<&'t [u8]> for TokenOrText<'t> {
    #[inline]
    fn from(text: &'t [u8]) -> Self {
        TokenOrText::Text(text)
    }
}
impl<'t> From<&'t Vec<u8>> for TokenOrText<'t> {
    #[inline]
    fn from(text: &'t Vec<u8>) -> Self {
        TokenOrText::Text(text)
    }
}

type Piece<'t> = (TokenKind, &'t [u8]);

/// The end of the template piece that starts at `at`, after its `` ` `` or `}`, and whether a substitution follows.
fn end_of_template_piece(text: &[u8], mut at: usize) -> Option<(usize, bool)> {
    loop {
        at += strings::index_of_any(text.get(at..)?, b"`$\\")?;
        match text[at] {
            b'`' => return Some((at + 1, false)),
            b'$' if text.get(at + 1) == Some(&b'{') => return Some((at + 2, true)),
            b'$' => at += 1,
            _ => at += 2,
        }
    }
}

fn end_of_string(text: &[u8], start: usize) -> Option<usize> {
    let quote = text[start];
    let mut at = start + 1;
    loop {
        match *text.get(at)? {
            b'\\' => {
                at += if text.get(at + 1..at + 3) == Some(b"\r\n") {
                    3
                } else {
                    2
                }
            }
            b'\n' | b'\r' => return None,
            c if c == quote => return Some(at + 1),
            _ => at += 1,
        }
    }
}

fn end_of_regex(text: &[u8], start: usize) -> Option<usize> {
    let (mut at, mut in_class) = (start + 1, false);
    loop {
        if strings::js_line_break_len(text.get(at..)?) != 0 {
            return None;
        }
        match *text.get(at)? {
            b'\\' => at += 1,
            b'[' => in_class = true,
            b']' => in_class = false,
            b'/' if !in_class => break,
            _ => {}
        }
        at += 1;
    }
    Some(bun_core::lexer::end_of_run(
        text,
        at + 1,
        bun_core::lexer::is_type_script_identifier_part,
    ))
}

/// A word after which a `/` starts a regular expression.
fn is_keyword_before_expression(word: &[u8]) -> bool {
    matches!(
        word,
        b"await"
            | b"case"
            | b"delete"
            | b"do"
            | b"else"
            | b"in"
            | b"instanceof"
            | b"new"
            | b"of"
            | b"return"
            | b"throw"
            | b"typeof"
            | b"void"
            | b"yield"
    )
}

/// The first and last of `text`'s tokens and comments. `None` if there are none, or if `text` can't be tokenized.
fn first_and_last_token(text: &[u8]) -> Option<(Piece<'_>, Piece<'_>)> {
    let mut first = None;
    let mut last = None;
    // True if a `/` here starts a regular expression instead of dividing.
    let mut is_regex_allowed = true;
    // For each open `{`, whether it's the `${` of a template.
    let mut braces: SmallVec<[bool; 8]> = SmallVec::new();
    let mut at = 0;
    loop {
        at = bun_core::lexer::end_of_run(text, at, |c| strings::is_js_whitespace(c as u32));
        let Some(&c) = text.get(at) else {
            break;
        };
        let next = text.get(at + 1).copied();
        let (kind, end) = match c {
            b'/' if next == Some(b'/') => {
                let rest = &text[at..];
                (
                    TokenKind::Line,
                    at + strings::find_js_line_break(rest).map_or(rest.len(), |it| it.0),
                )
            }
            b'/' if next == Some(b'*') => (
                TokenKind::Block,
                at + 4 + strings::index_of(text.get(at + 2..)?, b"*/")?,
            ),
            b'/' if is_regex_allowed => (TokenKind::RegularExpression, end_of_regex(text, at)?),
            b'"' | b'\'' => (TokenKind::String, end_of_string(text, at)?),
            b'`' => {
                let (end, opens) = end_of_template_piece(text, at + 1)?;
                if opens {
                    braces.push(true);
                }
                (TokenKind::Template, end)
            }
            b'}' if braces.last() == Some(&true) => {
                let (end, opens) = end_of_template_piece(text, at + 1)?;
                if !opens {
                    braces.pop();
                }
                (TokenKind::Template, end)
            }
            b'#' if at == 0 && next == Some(b'!') => (
                TokenKind::Shebang,
                strings::find_js_line_break(text).map_or(text.len(), |it| it.0),
            ),
            b'#' => (
                TokenKind::PrivateIdentifier,
                at + 1 + token_len(&text[at + 1..]),
            ),
            b'0'..=b'9' => (TokenKind::Numeric, at + token_len(&text[at..])),
            b'.' if next.is_some_and(|c| c.is_ascii_digit()) => {
                (TokenKind::Numeric, at + token_len(&text[at..]))
            }
            _ => {
                let end = at + token_len(&text[at..]).max(1);
                let is_word = c == b'\\'
                    || strings::wtf8_first_codepoint(&text[at..])
                        .is_some_and(bun_core::lexer::is_identifier_start);
                match is_word {
                    true if is_keyword_before_expression(&text[at..end]) => {
                        (TokenKind::Keyword, end)
                    }
                    true => (TokenKind::Identifier, end),
                    false => {
                        match c {
                            b'{' => braces.push(false),
                            b'}' => _ = braces.pop(),
                            _ => {}
                        }
                        (TokenKind::Punctuator, end)
                    }
                }
            }
        };
        let piece = (kind, text.get(at..end)?);
        first = first.or(Some(piece));
        last = Some(piece);
        is_regex_allowed = match piece {
            (TokenKind::Punctuator, b"++" | b"--") => is_regex_allowed,
            (TokenKind::Punctuator, text) => !matches!(text, b")" | b"]" | b"}"),
            (TokenKind::Keyword, _) => true,
            (kind, _) => kind.is_comment() && is_regex_allowed,
        };
        at = end;
    }
    Some((first?, last?))
}

/// ESLint's `canTokensBeAdjacent`: true if `left` directly followed by `right` still lexes as these two tokens. Each is
/// a [`Token`] or text. For text, `left`'s last token or `right`'s first token counts.
pub fn can_tokens_be_adjacent<'t>(
    left: impl Into<TokenOrText<'t>>,
    right: impl Into<TokenOrText<'t>>,
) -> bool {
    use TokenKind::{
        Block, Line, Numeric, PrivateIdentifier, Punctuator, RegularExpression, Shebang, String,
        Template,
    };
    let left = match left.into() {
        TokenOrText::Token(kind, text) => Some((kind, text)),
        TokenOrText::Text(text) => first_and_last_token(text).map(|it| it.1),
    };
    let right = match right.into() {
        TokenOrText::Token(kind, text) => Some((kind, text)),
        TokenOrText::Text(text) => first_and_last_token(text).map(|it| it.0),
    };
    let (Some((left, left_text)), Some((right, right_text))) = (left, right) else {
        return false;
    };
    if left == Shebang {
        return false;
    }
    if left == Punctuator || right == Punctuator {
        if left == Punctuator && right == Punctuator {
            let both = |a: &[u8], b: &[u8]| {
                (left_text == a || left_text == b) && (right_text == a || right_text == b)
            };
            return !(both(b"+", b"++") || both(b"-", b"--"));
        }
        if left == Punctuator && left_text == b"/" {
            return !matches!(right, Block | Line | RegularExpression);
        }
        return true;
    }
    matches!(left, String | Template | Block)
        || matches!(right, String | Template | Block | Line | PrivateIdentifier)
        || (left != Numeric && right == Numeric && right_text.starts_with(b"."))
}

/// True if `first`, at the start of `node`, would continue the token before it: `-` and `-a`, `typeof` and `a`.
pub fn joins_token_before<'a: 't, 't>(node: Expr<'a>, first: impl Into<TokenOrText<'t>>) -> bool {
    let before = node.file().token_before(node);
    before.is_some_and(|it| it.end() == node.span().start && !can_tokens_be_adjacent(it, first))
}

// ───────────────────────────── kinds of nodes ─────────────────────────────

/// True if `func` is an ESTree `FunctionDeclaration`, `FunctionExpression` or `ArrowFunctionExpression`: it has a body
/// and isn't a static block.
#[inline]
pub fn is_function_with_body(func: Func<'_>) -> bool {
    func.has_body() && func.kind() != FnKind::StaticBlock
}

/// True if ESTree calls `member` a `PropertyDefinition`.
pub fn is_property_definition(member: Member<'_>) -> bool {
    member.kind() == MemberKind::Property
        && !member.flags().intersects(Flags::ACCESSOR | Flags::ABSTRACT)
        && matches!(member.parent(), Node::Class(_))
}

/// Returns `node` as a function if ESLint's `isFunction` is true for it: a `Func`, or the `Expr` or `Stmt` that owns
/// one.
#[inline]
pub fn as_function<'a>(node: impl Into<Node<'a>>) -> Option<Func<'a>> {
    function_of(node.into())
}

fn function_of(node: Node<'_>) -> Option<Func<'_>> {
    let func = match node {
        Node::Func(func) => func,
        Node::Expr(e) => e.as_fn()?,
        Node::Stmt(statement) => statement.as_fn()?,
        _ => return None,
    };
    is_function_with_body(func).then_some(func)
}

/// ESLint's `isFunction`. An overload, a signature, a function type and a static block aren't functions, because ESTree
/// has other nodes for them.
#[inline]
pub fn is_function<'a>(node: impl Into<Node<'a>>) -> bool {
    as_function(node).is_some()
}

/// ESLint's `isLoop`.
#[inline]
pub fn is_loop<'a>(node: impl Into<Node<'a>>) -> bool {
    matches!(node.into(), Node::Stmt(statement) if statement.is_loop())
}

/// ESLint's `getUpperFunction`: `node` if it's a function, otherwise the innermost function around it.
pub fn get_upper_function<'a>(node: impl Into<Node<'a>>) -> Option<Func<'a>> {
    let node = node.into();
    std::iter::once(node)
        .chain(node.ancestors())
        .find_map(as_function)
}

/// ESLint's `isBreakableStatement`: a loop or a `switch`.
#[inline]
pub fn is_breakable_statement(statement: Stmt<'_>) -> bool {
    statement.is_loop() || statement.tag() == StmtTag::Switch
}

/// `node.type === "Literal"`
#[inline]
pub fn is_literal(e: Expr<'_>) -> bool {
    matches!(
        e.tag(),
        ExprTag::Null
            | ExprTag::True
            | ExprTag::False
            | ExprTag::Number
            | ExprTag::String
            | ExprTag::BigInt
            | ExprTag::Regex
    )
}

/// `node.type === "MemberExpression"`: an `ExprKind::Dot` or an `ExprKind::Index`, but not the `a.b` in `<a.b />`,
/// which is a `JSXMemberExpression`, or in the type `typeof a.b`, which is a `TSQualifiedName`.
pub fn is_member_expression(e: Expr<'_>) -> bool {
    match e.tag() {
        ExprTag::Index => true,
        ExprTag::Dot => !e.is_jsx_tag_name() && !is_in_type_query(e),
        _ => false,
    }
}

/// ESLint's `isNullLiteral`.
#[inline]
pub fn is_null_literal(e: Expr<'_>) -> bool {
    e.tag() == ExprTag::Null
}

/// ESLint's `isNullOrUndefined`: `null`, `undefined` or `void something`.
pub fn is_null_or_undefined(e: Expr<'_>) -> bool {
    e.tag() == ExprTag::Null || e.unary_op() == Some(UnOp::Void) || e.is_ident("undefined")
}

/// ESLint's `isStringLiteral`: a string literal or a template literal.
#[inline]
pub fn is_string_literal(e: Expr<'_>) -> bool {
    matches!(e.tag(), ExprTag::String | ExprTag::Template)
}

/// ESLint's `isNumericLiteral`: a number or a bigint.
#[inline]
pub fn is_numeric_literal(e: Expr<'_>) -> bool {
    matches!(e.tag(), ExprTag::Number | ExprTag::BigInt)
}

/// ESLint's `isStaticTemplateLiteral`: a template literal without substitutions.
#[inline]
pub fn is_static_template_literal(e: Expr<'_>) -> bool {
    e.as_template()
        .is_some_and(|template| template.exprs().is_empty())
}

/// ESLint's `isDecimalInteger`: `5`, `1_000`, `089`, but not `5.0`, `0x5`, `05`, `5e0` or `5n`.
#[inline]
pub fn is_decimal_integer(e: Expr<'_>) -> bool {
    e.tag() == ExprTag::Number && is_decimal_integer_text(e.text())
}

/// ESLint's `isLogicalExpression`: `&&` or `||`, not `??`.
#[inline]
pub fn is_logical_expression(e: Expr<'_>) -> bool {
    matches!(e.binary_op(), Some(BinOp::And | BinOp::Or))
}

/// ESLint's `isCoalesceExpression`: `??`.
#[inline]
pub fn is_coalesce_expression(e: Expr<'_>) -> bool {
    e.binary_op() == Some(BinOp::Nullish)
}

/// ESLint's `isMixedLogicalAndCoalesceExpressions`.
pub fn is_mixed_logical_and_coalesce_expressions(left: Expr<'_>, right: Expr<'_>) -> bool {
    (is_logical_expression(left) && is_coalesce_expression(right))
        || (is_coalesce_expression(left) && is_logical_expression(right))
}

/// ESLint's `isLogicalAssignmentOperator`, for the `op` of an `ExprKind::Assign`: `&&=`, `||=` or
/// `??=`.
#[inline]
pub fn is_logical_assignment_operator(op: Option<BinOp>) -> bool {
    matches!(op, Some(BinOp::And | BinOp::Or | BinOp::Nullish))
}

/// ESLint's `isCallee`: `e` is a call's callee, but not a `new` expression's.
#[inline]
pub fn is_callee(e: Expr<'_>) -> bool {
    (e.parent().as_expr().and_then(Expr::as_call)).is_some_and(|call| call.callee() == e)
}

/// `CallExpression > MemberExpression.callee[object.name="process"][property.name="exit"]`, which is what
/// `no-process-exit` reports in ESLint and in eslint-plugin-n.
pub fn is_process_exit_call(e: Expr<'_>) -> bool {
    let Some(call) = e.as_call() else {
        return false;
    };
    let callee = call.callee();
    // `[property.name = 'exit']` also matches `process[exit]` and `process.#exit`.
    let obj = match callee.kind() {
        ExprKind::Dot { obj, name, .. } if name.name().is_any(&["exit", "#exit"]) => obj,
        ExprKind::Index { obj, index, .. } if index.is_ident("exit") => obj,
        _ => return false,
    };
    // In `(process?.exit)()` the callee is a `ChainExpression`.
    obj.is_ident("process") && !callee.is_chain_root()
}

/// ESLint's `isEmptyFunction`: its body is a block without statements.
#[inline]
pub fn is_empty_function(func: Func<'_>) -> bool {
    is_function_with_body(func) && func.body_statements().is_some_and(|body| body.is_empty())
}

/// ESLint's `isDirective`: the parser gave the statement a `directive`. espree doesn't in ES3. typescript-estree
/// ignores the version, and also gives one to the strings at the start of a static block.
pub fn is_directive(statement: Stmt<'_>) -> bool {
    let file = statement.file();
    if !file.uses_typescript_parser() {
        return file.language().ecma_version >= 5 && statement.directive().is_some();
    }
    let is_string = |it: &Stmt<'_>| matches!(it.as_expr(), Some(e) if e.as_string().is_some() && !e.is_parenthesized());
    match statement.parent() {
        Node::Func(block) if block.kind() == FnKind::StaticBlock => {
            let statements = block.body_statements().into_iter().flatten();
            statements.take_while(is_string).any(|it| it == statement)
        }
        _ => statement.directive().is_some(),
    }
}

/// ESLint's `isTopLevelExpressionStatement`: an expression statement directly in the file, a namespace or a function's
/// body.
pub fn is_top_level_expression_statement(statement: Stmt<'_>) -> bool {
    is_expression_statement(statement)
        && match statement.parent() {
            Node::File(_) => true,
            Node::Func(func) => func.kind() != FnKind::StaticBlock,
            Node::Stmt(parent) => matches!(parent.tag(), StmtTag::Module),
            _ => false,
        }
}

/// ESLint's `isStartOfExpressionStatement`: `node`'s first token starts an expression statement.
pub fn is_start_of_expression_statement<'a>(node: impl Into<Node<'a>>) -> bool {
    let node = node.into();
    let start = node.span().start;
    node.ancestors()
        .take_while(|ancestor| !matches!(ancestor, Node::File(_)) && ancestor.span().start == start)
        .any(|it| matches!(it, Node::Stmt(statement) if is_expression_statement(statement)))
}

/// ESLint's `areBracesNecessary`, for a block with one statement: without the braces, the
/// statement would be a declaration where none is allowed, or an `else` after the block would
/// belong to an `if` in it.
pub fn are_braces_necessary(block: Stmt<'_>) -> bool {
    are_braces_necessary_if(block, || {
        let text = block.file().text();
        let next = text
            .get(skip_trivia(text, block.span().end) as usize..)
            .unwrap_or_default();
        next.starts_with(b"else") && token_len(next) == 4
    })
}

/// [`are_braces_necessary`], where `is_followed_by_else` returns whether an `else` follows the block.
pub fn are_braces_necessary_if(
    block: Stmt<'_>,
    is_followed_by_else: impl FnOnce() -> bool,
) -> bool {
    fn has_unsafe_if(statement: Stmt<'_>) -> bool {
        let mut at = statement;
        loop {
            at = match at.kind() {
                StmtKind::If { no: None, .. } => return true,
                StmtKind::If { no: Some(no), .. } => no,
                StmtKind::For { body, .. }
                | StmtKind::ForIn { body, .. }
                | StmtKind::ForOf { body, .. }
                | StmtKind::Labeled { body, .. }
                | StmtKind::With { body, .. }
                | StmtKind::While { body, .. } => body,
                _ => return false,
            }
        }
    }
    let Some(statement) = block.as_block().and_then(|body| body.first()) else {
        return false;
    };
    let is_lexical_declaration = match statement.kind() {
        StmtKind::Var(declarations) => declarations
            .first()
            .is_some_and(|it| it.var_kind() != VarKind::Var),
        StmtKind::Fn(func) => func.has_body(),
        StmtKind::Class(_) => true,
        _ => false,
    };
    is_lexical_declaration || has_unsafe_if(statement) && is_followed_by_else()
}

// ───────────────────────────── values and names ─────────────────────────────

/// ESTree's `Literal.bigint`: the source digits without the `n` and the `_`.
pub fn get_bigint_text(e: Expr<'_>) -> Cow<'_, [u8]> {
    let raw = e.text();
    let digits = raw.strip_suffix(b"n").unwrap_or(raw);
    match strings::contains_char(digits, b'_') {
        false => Cow::Borrowed(digits),
        true => Cow::Owned(digits.iter().copied().filter(|&c| c != b'_').collect()),
    }
}

/// ESLint's `getStaticStringValue`: `String(value)` of a literal or a template literal without substitutions.
pub fn get_static_string_value(e: Expr<'_>) -> Option<Cow<'_, [u8]>> {
    Some(match e.kind() {
        ExprKind::String(value) => Cow::Borrowed(value.bytes()),
        ExprKind::Number(value) => Cow::Owned(text::number_to_string(value)),
        ExprKind::True => Cow::Borrowed(b"true"),
        ExprKind::False => Cow::Borrowed(b"false"),
        ExprKind::Null => Cow::Borrowed(b"null"),
        ExprKind::Regex(regex) => {
            // `String(regex)` prints the flags in the order of `RegExp.prototype.flags`.
            let flags = regex.flags();
            match flags.is_sorted() {
                true => Cow::Borrowed(e.text()),
                false => {
                    let mut text = e.text().to_vec();
                    let at = text.len() - flags.len();
                    crate::utils::sort::sort_unstable(&mut text[at..]);
                    Cow::Owned(text)
                }
            }
        }
        // In decimal notation.
        ExprKind::BigInt(value) => Cow::Borrowed(value.bytes()),
        ExprKind::Template(template) => Cow::Borrowed(template.as_static()?.bytes()),
        _ => return None,
    })
}

/// ESLint's `getStaticPropertyName`, for a [`Key`]. `None` for a private name and for a computed key that isn't a
/// literal.
pub fn get_static_key_name(key: Key<'_>) -> Option<Cow<'_, [u8]>> {
    match key.kind() {
        KeyKind::Ident(name)
        | KeyKind::String(name)
        | KeyKind::Number(name)
        | KeyKind::ComputedString(name)
        | KeyKind::ComputedNumber(name) => Some(Cow::Borrowed(name.bytes())),
        KeyKind::Private(_) => None,
        KeyKind::Computed(e) => get_static_string_value(e),
    }
}

/// ESLint's `getStaticPropertyName`: the name of the property that a member access (`Expr`) reads, or that a `Prop`, a
/// `Member` or a `PatProp` defines, if it's known without evaluating anything. `None` for a private name.
#[inline]
pub fn get_static_property_name<'a>(node: impl Into<Node<'a>>) -> Option<Cow<'a, [u8]>> {
    static_property_name_of(node.into())
}

fn static_property_name_of(node: Node<'_>) -> Option<Cow<'_, [u8]>> {
    match node {
        Node::Expr(e) => match e.member_name() {
            Some(name) => Some(Cow::Borrowed(name.bytes())).filter(|it| !it.starts_with(b"#")),
            None => get_static_string_value(e.index()?),
        },
        Node::Prop(prop) => get_static_key_name(prop.key()?),
        Node::PatProp(prop) => get_static_key_name(prop.key()?),
        Node::Member(member) if member.kind() == MemberKind::Constructor => {
            Some(Cow::Borrowed(b"constructor"))
        }
        Node::Member(member) => get_static_key_name(member.key()?),
        _ => None,
    }
}

/// ESLint's `isSpecificId`.
#[inline]
pub fn is_specific_id(e: Expr<'_>, name: &str) -> bool {
    e.is_ident(name)
}

/// ESLint's `isSpecificId` with a `RegExp`.
#[inline]
pub fn is_specific_id_with(e: Expr<'_>, name: impl FnOnce(&[u8]) -> bool) -> bool {
    e.as_ident().is_some_and(|it| name(it.bytes()))
}

/// The object of a member access.
#[inline]
pub fn member_object(e: Expr<'_>) -> Option<Expr<'_>> {
    e.object()
}

/// ESLint's `isSpecificMemberAccess`: `e` is `objectName.propertyName`,
/// `objectName["propertyName"]` or the same with `?.`. `None` allows anything.
pub fn is_specific_member_access(
    e: Expr<'_>,
    object_name: Option<&str>,
    property_name: Option<&str>,
) -> bool {
    let Some(object) = member_object(e) else {
        return false;
    };
    object_name.is_none_or(|name| object.is_ident(name))
        && property_name.is_none_or(|name| match e.member_name() {
            Some(property) => property.name().is(name),
            None => get_static_property_name(e).is_some_and(|it| *it == *name.as_bytes()),
        })
}

/// True if `e` is a member access whose property is one of `names`, on any object.
pub fn is_member_access_of_any(e: Expr<'_>, names: &[&str]) -> bool {
    match e.member_name() {
        Some(name) => name.name().is_any(names),
        None => get_static_property_name(e)
            .is_some_and(|it| names.iter().any(|name| *it == *name.as_bytes())),
    }
}

/// ESLint's `equalLiteralValue`, for two literals.
pub fn equal_literal_value<'a>(left: Expr<'a>, right: Expr<'a>) -> bool {
    match (left.kind(), right.kind()) {
        (ExprKind::Regex(l), ExprKind::Regex(r)) => {
            l.pattern() == r.pattern() && l.flags() == r.flags()
        }
        (ExprKind::BigInt(_), ExprKind::BigInt(_)) => {
            get_bigint_text(left) == get_bigint_text(right)
        }
        (ExprKind::String(l), ExprKind::String(r)) => l == r,
        (ExprKind::Number(l), ExprKind::Number(r)) => l == r,
        (ExprKind::True, ExprKind::True)
        | (ExprKind::False, ExprKind::False)
        | (ExprKind::Null, ExprKind::Null) => true,
        _ => false,
    }
}

/// ESLint's `isSameReference`: `a` and `b` are the same variable or the same chain of member accesses, like `a.b.c` and
/// `a["b"]?.c`. With `disable_static_computed_key`, `a.b` and `a["b"]` aren't the same.
pub fn is_same_reference<'a>(a: Expr<'a>, b: Expr<'a>, disable_static_computed_key: bool) -> bool {
    let (mut left, mut right) = (a, b);
    loop {
        let (left_object, right_object) = match (left.kind(), right.kind()) {
            (ExprKind::Super, ExprKind::Super) | (ExprKind::This, ExprKind::This) => return true,
            (ExprKind::Ident(l), ExprKind::Ident(r))
            | (ExprKind::PrivateIdentifier(l), ExprKind::PrivateIdentifier(r)) => return l == r,
            (
                ExprKind::Dot {
                    obj: l, name: a, ..
                },
                ExprKind::Dot {
                    obj: r, name: b, ..
                },
            ) => {
                if a.name() != b.name() {
                    return false;
                }
                (l, r)
            }
            (
                ExprKind::Dot { obj: l, .. } | ExprKind::Index { obj: l, .. },
                ExprKind::Dot { obj: r, .. } | ExprKind::Index { obj: r, .. },
            ) => {
                let name = match disable_static_computed_key {
                    true => None,
                    false => get_static_property_name(left),
                };
                let is_same_property = match (name, left.kind(), right.kind()) {
                    (Some(name), ..) => Some(name) == get_static_property_name(right),
                    (None, ExprKind::Index { index: a, .. }, ExprKind::Index { index: b, .. }) => {
                        is_same_reference(a, b, disable_static_computed_key)
                    }
                    _ => false,
                };
                if !is_same_property {
                    return false;
                }
                (l, r)
            }
            _ => return is_literal(left) && is_literal(right) && equal_literal_value(left, right),
        };
        (left, right) = (left_object, right_object);
    }
}

/// ESLint's `getBooleanValue`, for a literal: whether it's truthy.
pub fn get_boolean_value(e: Expr<'_>) -> Option<bool> {
    Some(match e.kind() {
        ExprKind::Null | ExprKind::False => false,
        ExprKind::True | ExprKind::Regex(_) => true,
        ExprKind::String(value) => !value.bytes().is_empty(),
        ExprKind::Number(value) => value != 0.0 && !value.is_nan(),
        ExprKind::BigInt(_) => {
            let digits = get_bigint_text(e);
            let digits = match digits.get(..2) {
                Some([b'0', b'x' | b'X' | b'o' | b'O' | b'b' | b'B']) => &digits[2..],
                _ => &digits[..],
            };
            digits.iter().any(|&c| c != b'0')
        }
        _ => return None,
    })
}

/// ESLint's `hasOctalOrNonOctalDecimalEscapeSequence`, for the raw text of a string: it has `\1` to
/// `\9`, or `\0` before a digit.
pub fn has_octal_or_non_octal_decimal_escape_sequence(raw: &[u8]) -> bool {
    let mut at = 0;
    while let Some(found) = raw
        .get(at..)
        .and_then(|rest| strings::index_of_char_usize(rest, b'\\'))
    {
        at += found + 1;
        match raw.get(at) {
            Some(b'1'..=b'9') => return true,
            Some(b'0') if raw.get(at + 1).is_some_and(u8::is_ascii_digit) => return true,
            _ => at += 1,
        }
    }
    false
}

/// ESLint's `startsWithUpperCase`.
pub fn starts_with_upper_case(name: &[u8]) -> bool {
    match name.first() {
        None => false,
        Some(first) if first.is_ascii() => first.is_ascii_uppercase(),
        Some(_) => {
            let size = bun_core::lexer::char_and_size(name, 0).1;
            !text::is_lower_case(&name[..size])
        }
    }
}

// ───────────────────────────── precedence and parentheses ─────────────────────────────

/// ESLint's `getPrecedence({ type: "BinaryExpression", operator })`, or with `"LogicalExpression"` or
/// `"SequenceExpression"`: the precedence of an `ExprKind::Binary` with the operator `op`.
pub fn get_binary_operator_precedence(op: BinOp) -> i32 {
    match op {
        BinOp::Comma => 0,
        BinOp::Or | BinOp::Nullish => 4,
        BinOp::And => 5,
        BinOp::BitOr => 6,
        BinOp::BitXor => 7,
        BinOp::BitAnd => 8,
        BinOp::EqEq | BinOp::NotEq | BinOp::EqEqEq | BinOp::NotEqEq => 9,
        BinOp::Lt | BinOp::Le | BinOp::Gt | BinOp::Ge | BinOp::In | BinOp::Instanceof => 10,
        BinOp::Shl | BinOp::Shr | BinOp::UShr => 11,
        BinOp::Add | BinOp::Sub => 12,
        BinOp::Mul | BinOp::Div | BinOp::Rem => 13,
        BinOp::Pow => 15,
    }
}

/// [`get_precedence`] of `-a` and `await a`
pub const UNARY_PRECEDENCE: i32 = 16;

/// ESLint's `getPrecedence`. The root of an optional chain is a `ChainExpression`, 18. TypeScript's expressions, which
/// ESLint doesn't know, are -1.
pub fn get_precedence(e: Expr<'_>) -> i32 {
    match e.kind() {
        ExprKind::Binary { op, .. } => get_binary_operator_precedence(op),
        ExprKind::Assign { op: None, .. } if is_assignment_target(e) => 20,
        ExprKind::Assign { .. } | ExprKind::Yield { .. } => 1,
        ExprKind::Fn(func) if func.is_arrow() => 1,
        ExprKind::Cond { .. } => 3,
        ExprKind::Unary {
            op: UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec,
            ..
        } => 17,
        ExprKind::Unary { .. } | ExprKind::Await(_) => UNARY_PRECEDENCE,
        ExprKind::Call(_) | ExprKind::ImportCall { .. } => 18,
        ExprKind::Dot { .. } | ExprKind::Index { .. } | ExprKind::NonNull(_)
            if is_chain_root(e) =>
        {
            18
        }
        ExprKind::New(_) => 19,
        ExprKind::As { .. }
        | ExprKind::AsConst(_)
        | ExprKind::Satisfies { .. }
        | ExprKind::NonNull(_)
        | ExprKind::Instantiation { .. } => -1,
        _ => 20,
    }
}

/// The `(` directly before `span` and the `)` directly after it, if both exist.
fn parentheses_around(text: &[u8], span: Span) -> Option<Span> {
    let before = skip_trivia_back(text, span.start).checked_sub(1)?;
    let after = skip_trivia(text, span.end);
    (text.get(before as usize) == Some(&b'(') && text.get(after as usize) == Some(&b')'))
        .then(|| Span::new(before, after + 1))
}

/// ESLint's `isParenthesised`: the token before `node` is a `(` and the token after it a `)`.
///
/// This is also true for the `a` in `f(a)`, `if (a)` and `new (a)`, whose parentheses aren't around the expression but
/// part of the parent's syntax. [`Expr::is_parenthesized`] excludes those, like `eslint-utils`' `isParenthesized`.
pub fn is_parenthesised<'a>(node: impl Into<Node<'a>>) -> bool {
    let node = node.into();
    parentheses_around(node.file().text(), node.span()).is_some()
}

/// ESLint's `getParenthesisedText`: `node`'s text with every pair of parentheses directly around it, in the sense of
/// [`is_parenthesised`].
pub fn get_parenthesised_text<'a>(node: impl Into<Node<'a>>) -> &'a [u8] {
    let node = node.into();
    let (file, mut span) = (node.file(), node.span());
    while let Some(outer) = parentheses_around(file.text(), span) {
        span = outer;
    }
    file.slice(span)
}

// ───────────────────────────── scopes ─────────────────────────────

/// True if something other than the file's code defines the global variable `name` as a value: [`File::global`].
#[inline]
pub fn is_configured_global<'a>(file: &'a File<'a>, name: &[u8]) -> bool {
    file.global(name)
        .is_some_and(|global| global.accepts(Meaning::Value))
}

/// ESLint's `sourceCode.isGlobalReference`: `e` is an identifier that refers to a global variable that the file doesn't
/// declare, but that the configuration, a `/* global */` comment or a TypeScript library does.
///
/// It uses ESLint's scopes, not [`Expr::symbol`]. `namespace Promise {}` hides the global although it has no value, an
/// export of another block of a merged namespace doesn't, and `interface Object {}` in a script is a definition of the
/// global variable itself.
pub fn is_global_reference(e: Expr<'_>) -> bool {
    let (Some(name), file) = (e.as_ident(), e.file()) else {
        return false;
    };
    file.global_named(name).is_some()
        && e.reference().is_some_and(|it| it.global().is_some())
        && file.scope().get_name(name).is_none()
}

/// ESLint's `isReferenceToGlobalVariable(sourceCode.getScope(node), e)`, for a `node` that is or contains `e`, with no
/// function or class between them. It's [`is_global_reference`], except that upstream searches that scope's references,
/// which don't include `e` if it's in the discriminant of a `switch`, the object of a `with`, or a decorator of a class
/// or a parameter.
pub fn is_reference_to_global_variable(e: Expr<'_>) -> bool {
    is_global_reference(e)
        && e.reference()
            .is_some_and(|it| it.scope() == Node::Expr(e).scope())
}

/// ESLint's `getVariableByName`. A global variable that the file doesn't declare isn't a [`Symbol`]: see
/// [`is_configured_global`].
#[inline]
pub fn get_variable_by_name<'a>(scope: Scope<'a>, name: &str) -> Option<Symbol<'a>> {
    scope.resolve(name)
}

/// ESLint's `getModifyingReferences`: the references that write to a variable, other than its declaration's
/// initializer.
pub fn get_modifying_references<'a>(
    references: impl IntoIterator<Item = Reference<'a>>,
) -> impl Iterator<Item = Reference<'a>> {
    let mut previous = None;
    references.into_iter().filter(move |reference| {
        let span = reference.span();
        let is_other_identifier = previous.replace(span) != Some(span);
        !reference.is_init() && reference.is_write() && is_other_identifier
    })
}

// ───────────────────────────── well-known calls ─────────────────────────────

/// ESLint's `isReflectApply`, for a callee.
#[inline]
pub fn is_reflect_apply(e: Expr<'_>) -> bool {
    is_specific_member_access(e, Some("Reflect"), Some("apply"))
}

/// ESLint's `isArrayFromMethod`, for a callee: `Array.from`, `Int8Array.from`, ..
pub fn is_array_from_method(e: Expr<'_>) -> bool {
    is_specific_member_access(e, None, Some("from"))
        && member_object(e)
            .is_some_and(|it| is_specific_id_with(it, |name| name.ends_with(b"Array")))
}

/// ESLint's `isArrayFromAsyncMethod`, for a callee.
#[inline]
pub fn is_array_from_async_method(e: Expr<'_>) -> bool {
    is_specific_member_access(e, Some("Array"), Some("fromAsync"))
}

/// ESLint's `isMethodWhichHasThisArg`, for a callee: an array method whose second argument is the callback's `this`.
pub fn is_method_which_has_this_arg(e: Expr<'_>) -> bool {
    is_member_access_of_any(
        e,
        &[
            "every",
            "filter",
            "find",
            "findIndex",
            "findLast",
            "findLastIndex",
            "flatMap",
            "forEach",
            "map",
            "some",
        ],
    )
}

/// ESLint's `isArgumentOfGlobalMethodCall`: `e` is the argument at `index` of a call of
/// `objectName.methodName`, where `objectName` is the global variable.
pub fn is_argument_of_global_method_call(
    e: Expr<'_>,
    object_name: &str,
    method_name: &str,
    index: usize,
) -> bool {
    let Some(ExprKind::Call(call)) = e.parent().as_expr().map(Expr::kind) else {
        return false;
    };
    call.args().get(index) == Some(e)
        && is_specific_member_access(call.callee(), Some(object_name), Some(method_name))
        && member_object(call.callee()).is_some_and(is_global_reference)
}

/// ESLint's `isPropertyDescriptor`: `e` is passed as a property descriptor to `Object.defineProperty`,
/// `Reflect.defineProperty`, `Object.create` or `Object.defineProperties`.
pub fn is_property_descriptor(e: Expr<'_>) -> bool {
    if is_argument_of_global_method_call(e, "Object", "defineProperty", 2)
        || is_argument_of_global_method_call(e, "Reflect", "defineProperty", 2)
    {
        return true;
    }
    let Node::Prop(prop) = e.parent() else {
        return false;
    };
    let Node::Expr(object) = prop.parent() else {
        return false;
    };
    prop.value() == Some(e)
        && prop.kind() != PropKind::Spread
        && matches!(object.tag(), ExprTag::Object)
        && !is_assignment_target(object)
        && (is_argument_of_global_method_call(object, "Object", "create", 1)
            || is_argument_of_global_method_call(object, "Object", "defineProperties", 1))
}

/// ESLint's `isImportAttributeKey`, for the property that has the key: a key in the `with { type: "json" }` of an
/// import or an export, or in the options of `import()`.
pub fn is_import_attribute_key(prop: Prop<'_>) -> bool {
    let mut prop = prop;
    loop {
        if prop.key().is_none_or(Key::is_computed) {
            return false;
        }
        let Node::Expr(object) = prop.parent() else {
            return false;
        };
        if !matches!(object.tag(), ExprTag::Object) {
            return false;
        }
        match object.parent() {
            Node::Expr(parent) => {
                return matches!(parent.as_import_call(), Some(args) if args.get(1) == Some(object));
            }
            Node::Prop(outer) if outer.value() == Some(object) => prop = outer,
            _ => {
                return object.file().is_import_attributes(object.id());
            }
        }
    }
}

// ───────────────────────────── constant expressions ─────────────────────────────

/// ESLint's `isLogicalIdentity`: `e` decides the result of `e operator anything`. `operator` is
/// `BinOp::Or` or `BinOp::And`.
pub fn is_logical_identity(mut e: Expr<'_>, operator: BinOp) -> bool {
    loop {
        e = match e.kind() {
            ExprKind::Unary { op: UnOp::Void, .. } => return operator == BinOp::And,
            ExprKind::Binary {
                op: op @ (BinOp::And | BinOp::Or | BinOp::Nullish),
                left,
                right,
            } => {
                if op != operator || is_logical_identity(right, operator) {
                    return op == operator;
                }
                left
            }
            ExprKind::Assign {
                op: Some(op @ (BinOp::Or | BinOp::And)),
                value,
                ..
            } if op == operator => value,
            ExprKind::Assign {
                op: Some(BinOp::Or | BinOp::And),
                ..
            } => return false,
            _ if is_literal(e) => {
                return match operator {
                    BinOp::Or => get_boolean_value(e) == Some(true),
                    BinOp::And => get_boolean_value(e) == Some(false),
                    _ => false,
                };
            }
            _ => return false,
        }
    }
}

/// [`is_constant_in`]'s cache for the links of long chains of binary operators, for a rule that checks each link of a
/// chain: `a && b`, `a && b && c`, ..
#[derive(Default)]
pub struct Constants {
    /// Keyed by the expression and `in_boolean_position`.
    known: FxHashMap<(hir::ExprId, bool), Constant>,
}

#[derive(Copy, Clone)]
struct Constant {
    is_constant: bool,
    /// The operator, `&&` or `||`, for which it's a logical identity. See [`is_logical_identity`].
    identity_of: Option<BinOp>,
}

/// ESLint's `isConstant`: `e`'s value, or with `in_boolean_position` its truthiness, is the same each time it's
/// evaluated.
#[inline]
pub fn is_constant(e: Expr<'_>, in_boolean_position: bool) -> bool {
    !is_variable(e) && may_be_constant(e, in_boolean_position)
}

fn may_be_constant(e: Expr<'_>, in_boolean_position: bool) -> bool {
    match e.tag() {
        ExprTag::Binary => is_constant_in(e, in_boolean_position, &mut Constants::default()),
        _ => is_constant_unless_binary(e, in_boolean_position),
    }
}

/// Fast path: true if [`is_constant`] is obviously false for `e` in any position, judging only by its kind. Never true
/// for a `Binary`. Most expressions that get checked are like this. It must not return true where
/// [`is_constant_unless_binary`] would.
fn is_variable_operand(mut e: Expr<'_>) -> bool {
    while e.unary_op() == Some(UnOp::Not)
        && let Some(operand) = e.operand()
    {
        e = operand;
    }
    match e.tag() {
        ExprTag::Dot | ExprTag::Index | ExprTag::This => true,
        ExprTag::Ident => !e.is_ident("undefined"),
        ExprTag::Call => !e.callee().is_some_and(|it| it.is_ident("Boolean")),
        _ => false,
    }
}

/// The same, but it also looks at the operands of an arithmetic, comparison or bitwise operator.
fn is_variable_result(e: Expr<'_>) -> bool {
    match e.as_binary() {
        None => is_variable_operand(e),
        Some((BinOp::And | BinOp::Or | BinOp::Nullish | BinOp::Comma, ..)) => false,
        Some((_, left, right)) => is_variable_operand(left) || is_variable_operand(right),
    }
}

/// The same, but it also looks at both operands of a logical operator, all the way down the left operands.
fn is_variable(mut e: Expr<'_>) -> bool {
    while let Some((op, left, right)) = e.as_binary() {
        match op {
            BinOp::Comma => return false,
            BinOp::And | BinOp::Or | BinOp::Nullish if !is_variable_result(right) => return false,
            BinOp::And | BinOp::Or | BinOp::Nullish => {}
            _ if is_variable_operand(right) => return true,
            _ => {}
        }
        e = left;
    }
    is_variable_operand(e)
}

/// The same for a caller that checks each link of a chain, so it doesn't walk down the whole chain.
fn is_variable_link(e: Expr<'_>) -> bool {
    match e.as_binary() {
        Some((BinOp::And | BinOp::Or | BinOp::Nullish, left, right)) => {
            is_variable_result(left) && is_variable_result(right)
        }
        _ => is_variable_result(e),
    }
}

/// [`is_constant`] with a cache, so that a binary operator's left operand is only evaluated once across all calls.
#[inline]
pub fn is_constant_in(e: Expr<'_>, in_boolean_position: bool, constants: &mut Constants) -> bool {
    !is_variable_link(e) && is_constant_chain(e, in_boolean_position, constants)
}

fn is_constant_chain(e: Expr<'_>, in_boolean_position: bool, constants: &mut Constants) -> bool {
    /// The links of a shorter chain aren't worth caching.
    const LONG: usize = 16;
    // `a + b + c` is `(a + b) + c`, which is as deep as it's long. So this walks down the left operands and back up
    // instead of recursing.
    let mut chain: SmallVec<[(Expr<'_>, bool); 8]> = SmallVec::new();
    let (mut at, mut in_boolean) = (e, in_boolean_position);
    let mut found = loop {
        match at.as_binary() {
            Some((op, left, _)) if op != BinOp::Comma => {
                if let Some(&known) = constants.known.get(&(at.id(), in_boolean)) {
                    break known;
                }
                chain.push((at, in_boolean));
                in_boolean &= matches!(op, BinOp::And | BinOp::Or | BinOp::Nullish);
                at = left;
            }
            _ => {
                // Only a parent with the same operator reads this.
                let above = chain.last().and_then(|it| it.0.binary_op());
                break Constant {
                    is_constant: is_constant_unless_binary(at, in_boolean),
                    identity_of: above.filter(|&op| {
                        matches!(op, BinOp::And | BinOp::Or) && is_logical_identity(at, op)
                    }),
                };
            }
        }
    };
    let is_long = chain.len() >= LONG;
    for (link, in_boolean) in chain.into_iter().rev() {
        let Some((op, _, right)) = link.as_binary() else {
            continue;
        };
        let left = found;
        found = match op {
            BinOp::And | BinOp::Or | BinOp::Nullish => {
                let is_left_identity = left.identity_of == Some(op);
                let is_right_constant = is_constant(right, in_boolean);
                Constant {
                    is_constant: left.is_constant && (is_right_constant || is_left_identity)
                        || in_boolean && is_right_constant && is_logical_identity(right, op),
                    identity_of: (op != BinOp::Nullish
                        && (is_left_identity || is_logical_identity(right, op)))
                    .then_some(op),
                }
            }
            _ => Constant {
                is_constant: left.is_constant && op != BinOp::In && is_constant(right, false),
                identity_of: None,
            },
        };
        if is_long {
            constants.known.insert((link.id(), in_boolean), found);
        }
    }
    found.is_constant
}

fn is_constant_unless_binary(mut e: Expr<'_>, mut in_boolean_position: bool) -> bool {
    // Loops instead of recursing where the answer is the same as for one operand, because `a = a = ..` and `!!..a` can
    // be nested tens of thousands deep.
    loop {
        (e, in_boolean_position) = match e.kind() {
            // A hole in an array.
            ExprKind::Missing => return true,
            ExprKind::Object(_)
            | ExprKind::Array(_)
            | ExprKind::Assign { op: None, .. }
            | ExprKind::Spread(_)
                if is_assignment_target(e) =>
            {
                return false;
            }
            ExprKind::Fn(_) | ExprKind::Class(_) | ExprKind::Object(_) => return true,
            ExprKind::Template(template) => {
                let has_text = || {
                    (0..template.quasi_count())
                        .any(|i| template.cooked(i).is_some_and(|it| !it.bytes().is_empty()))
                };
                return (in_boolean_position && has_text())
                    || template.exprs().iter().all(|it| is_constant(it, false));
            }
            ExprKind::Array(elements) => {
                return in_boolean_position || elements.iter().all(|it| is_constant(it, false));
            }
            ExprKind::Unary { op, operand } => match op {
                UnOp::Void => return true,
                UnOp::Typeof if in_boolean_position => return true,
                UnOp::Not => (operand, true),
                UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec => return false,
                _ => (operand, false),
            },
            ExprKind::Binary {
                op: BinOp::Comma,
                right,
                ..
            } => (right, in_boolean_position),
            ExprKind::Binary { .. } => return is_constant(e, in_boolean_position),
            ExprKind::New(_) => return in_boolean_position,
            ExprKind::Assign { op, value, .. } => match op {
                None => (value, in_boolean_position),
                Some(op @ (BinOp::Or | BinOp::And)) if in_boolean_position => {
                    return is_logical_identity(value, op);
                }
                Some(_) => return false,
            },
            ExprKind::Spread(operand) => (operand, in_boolean_position),
            ExprKind::Call(call) => {
                return call.chain() == Chain::No
                    && call.callee().is_ident("Boolean")
                    && call.args().first().is_none_or(|it| is_constant(it, true))
                    && is_reference_to_global_variable(call.callee());
            }
            ExprKind::Ident(name) => {
                return name.is("undefined") && is_reference_to_global_variable(e);
            }
            _ => return is_literal(e),
        };
    }
}

/// ESLint's `couldBeError`: `e`'s value can be an `Error` object, as far as the syntax tells.
pub fn could_be_error(e: Expr<'_>) -> bool {
    // The expressions whose value `e` can have. A stack instead of recursion, because `a ? a ? .. : b : b` can be
    // nested tens of thousands deep.
    let mut open: SmallVec<[Expr<'_>; 8]> = SmallVec::new();
    open.push(e);
    while let Some(e) = open.pop() {
        match e.kind() {
            ExprKind::Assign { op: None, .. } if is_assignment_target(e) => {}
            ExprKind::NonNull(_) => {
                if is_chain_root(e) {
                    return true;
                }
            }
            ExprKind::Ident(_)
            | ExprKind::Call(_)
            | ExprKind::New(_)
            | ExprKind::Dot { .. }
            | ExprKind::Index { .. }
            | ExprKind::TaggedTemplate(_)
            | ExprKind::Yield { .. }
            | ExprKind::Await(_) => return true,
            ExprKind::Assign { op, target, value } => match op {
                None | Some(BinOp::And) => open.push(value),
                Some(BinOp::Or | BinOp::Nullish) => open.extend([value, target]),
                Some(_) => {}
            },
            ExprKind::Binary { op, left, right } => match op {
                BinOp::Comma | BinOp::And => open.push(right),
                BinOp::Or | BinOp::Nullish => open.extend([left, right]),
                _ => {}
            },
            ExprKind::Cond { yes, no, .. } => open.extend([no, yes]),
            _ => {}
        }
    }
    false
}

// ───────────────────────────── functions ─────────────────────────────

/// ESLint's `isES5Constructor`: the function's name starts with a capital letter.
#[inline]
pub fn is_es5_constructor(func: Func<'_>) -> bool {
    func.name()
        .is_some_and(|name| starts_with_upper_case(name.bytes()))
}

/// A function's `parent` in ESLint.
#[derive(Copy, Clone)]
enum FunctionParent<'a> {
    /// `MethodDefinition`
    Method(Member<'a>),
    /// `PropertyDefinition` whose value is the function.
    Field(Member<'a>),
    /// `Property` of an object literal.
    Prop(Prop<'a>),
    /// `Property` of an object pattern whose computed key contains the function.
    PatProp(PatProp<'a>),
    /// The function is itself a `TSMethodSignature`.
    Signature(Member<'a>),
    /// `TSMethodSignature` or `TSPropertySignature` whose computed key contains the function.
    SignatureKey(Member<'a>),
    Other,
}

impl<'a> FunctionParent<'a> {
    fn of(func: Func<'a>) -> Self {
        // A function type's parent is a `TSTypeAnnotation` or another type.
        if matches!(func.owner(), Node::Type(_)) {
            return FunctionParent::Other;
        }
        match estree_parent(Node::Func(func)) {
            Node::Member(member) if member.flags().contains(Flags::ABSTRACT) => {
                FunctionParent::Other
            }
            // The parent of a decorator's expression is the `Decorator`.
            Node::Member(member) if member.decorators().any(|it| it.as_fn() == Some(func)) => {
                FunctionParent::Other
            }
            Node::Member(member) if member.is_signature() && member.func() != Some(func) => {
                FunctionParent::SignatureKey(member)
            }
            Node::Member(member) => {
                let in_class = matches!(member.parent(), Node::Class(_));
                match member.kind() {
                    MemberKind::Method
                    | MemberKind::Getter
                    | MemberKind::Setter
                    | MemberKind::Constructor => match in_class {
                        true => FunctionParent::Method(member),
                        false => FunctionParent::Signature(member),
                    },
                    MemberKind::Property
                        if in_class && !member.flags().contains(Flags::ACCESSOR) =>
                    {
                        FunctionParent::Field(member)
                    }
                    _ => FunctionParent::Other,
                }
            }
            Node::Prop(prop) if !prop.is_jsx_attribute() && prop.kind() != PropKind::Spread => {
                FunctionParent::Prop(prop)
            }
            // The default value is in an `AssignmentPattern`.
            Node::PatProp(prop) if prop.default().and_then(Expr::as_fn) != Some(func) => {
                FunctionParent::PatProp(prop)
            }
            _ => FunctionParent::Other,
        }
    }

    fn node(self) -> Option<Node<'a>> {
        match self {
            FunctionParent::Method(member)
            | FunctionParent::Field(member)
            | FunctionParent::Signature(member)
            | FunctionParent::SignatureKey(member) => Some(Node::Member(member)),
            FunctionParent::Prop(prop) => Some(Node::Prop(prop)),
            FunctionParent::PatProp(prop) => Some(Node::PatProp(prop)),
            FunctionParent::Other => None,
        }
    }

    /// A class member's `#name`.
    fn private_name(self) -> Option<Name<'a>> {
        match self {
            FunctionParent::Method(member) | FunctionParent::Field(member) => {
                match member.key()?.kind() {
                    KeyKind::Private(name) => Some(name),
                    _ => None,
                }
            }
            _ => None,
        }
    }
}

/// ESLint's `getFunctionNameWithKind`: `"function 'foo'"`, `"arrow function"`,
/// `"static async method 'foo'"`, `"private getter #foo"`, `"constructor"`.
pub fn get_function_name_with_kind(func: Func<'_>) -> Vec<u8> {
    let parent = FunctionParent::of(func);
    let private_name = parent.private_name();
    let mut tokens: SmallVec<[&[u8]; 6]> = SmallVec::new();
    if let FunctionParent::Method(member) | FunctionParent::Field(member) = parent {
        if member.is_static() {
            tokens.push(b"static");
        }
        if private_name.is_some() {
            tokens.push(b"private");
        }
    }
    if func.is_async() {
        tokens.push(b"async");
    }
    if func.is_generator() {
        tokens.push(b"generator");
    }
    match parent {
        FunctionParent::Method(member) | FunctionParent::Signature(member) => {
            tokens.push(match member.kind() {
                _ if member.is_constructor() => return b"constructor".to_vec(),
                MemberKind::Getter => b"getter",
                MemberKind::Setter => b"setter",
                _ => b"method",
            });
        }
        FunctionParent::Prop(prop) => tokens.push(match prop.kind() {
            PropKind::Getter => b"getter",
            PropKind::Setter => b"setter",
            _ => b"method",
        }),
        FunctionParent::PatProp(_) | FunctionParent::Field(_) => tokens.push(b"method"),
        FunctionParent::SignatureKey(_) | FunctionParent::Other => {
            if func.is_arrow() {
                tokens.push(b"arrow");
            }
            tokens.push(b"function");
        }
    }
    let mut out = tokens.join(&b' ');
    let name = match (
        private_name,
        parent.node().and_then(get_static_property_name),
    ) {
        (Some(name), _) => {
            out.push(b' ');
            out.extend_from_slice(name.bytes());
            return out;
        }
        (None, Some(name)) => Some(name),
        (None, None) if matches!(parent, FunctionParent::Signature(_)) => {
            Some(Cow::Borrowed(&b"null"[..]))
        }
        (None, None) => func.name().map(|name| Cow::Borrowed(name.bytes())),
    };
    if let Some(name) = name {
        out.extend_from_slice(b" '");
        out.extend_from_slice(&name);
        out.push(b'\'');
    }
    out
}

/// ESLint's `getOpeningParenOfParams`: the `(` of the parameters, or the parameter's first token for an arrow function
/// with one parameter and no parentheses.
///
/// Like upstream, it returns the first `(` after the name, which is the wrong one if the type parameters contain one.
pub fn get_opening_paren_of_params(func: Func<'_>) -> Option<Span> {
    let (file, text) = (func.file(), func.file().text());
    let mut params = func.params_with_this();
    if func.is_arrow()
        && let (Some(only), None) = (params.next(), params.next())
    {
        let start = only.span().start;
        let before = skip_trivia_back(text, start);
        return Some(
            match before.checked_sub(1).map(|at| (at, text.get(at as usize))) {
                Some((at, Some(b'('))) => Span::new(at, before),
                _ => Span::new(start, start + token_len(text.get(start as usize..)?) as u32),
            },
        );
    }
    if func.type_params().is_empty()
        && let Some(at) = func.open_paren()
    {
        return Some(Span::new(at, at + 1));
    }
    let whole = estree_span(Node::Func(func));
    let from = func.name().map_or(whole.start, |name| name.span().end);
    if let Some(at) = first_opening_paren_nearby(func, from) {
        return Some(Span::new(at, at + 1));
    }
    file.tokens_in(Span::new(from, whole.end))
        .find(is_opening_paren_token)
        .map(Token::span)
}

/// The offset of `func`'s first `(` at or after `from`, if it can be found without the file's tokens. `from` is the end
/// of the function's name, or the function's start if it has none.
pub(crate) fn first_opening_paren_nearby(func: Func<'_>, from: u32) -> Option<u32> {
    let text = func.file().text();
    let at = match func.open_paren() {
        // There's no other `(` before it, not even in a comment.
        Some(paren) => {
            let before = text.get(from as usize..paren as usize)?;
            (!strings::contains_char(before, b'(')).then_some(paren)?
        }
        // Only `async` can come before an arrow function's `(`.
        None if func.is_arrow() && func.type_params().is_empty() => {
            match func.is_async() && text.get(from as usize..)?.starts_with(b"async") {
                true => skip_trivia(text, from + "async".len() as u32),
                false => from,
            }
        }
        None => return None,
    };
    (text.get(at as usize) == Some(&b'(')).then_some(at)
}

/// ESLint's `getFunctionHeadLoc`: the span to report for a function, so that the whole function isn't underlined. It's
/// the `=>` of an arrow function. Otherwise it runs from the start of the function, or of the method or property whose
/// value it is, to the `(` of the parameters.
pub fn get_function_head_loc(func: Func<'_>) -> Span {
    let to_paren = |start: u32| {
        Span::new(
            start,
            get_opening_paren_of_params(func).map_or(start, |paren| paren.start),
        )
    };
    match FunctionParent::of(func).node() {
        Some(parent) => to_paren(parent.span().start),
        None => match (func.arrow_span(), func.kind(), func.return_type()) {
            (Some(arrow), ..) => arrow,
            (None, FnKind::FunctionType, Some(ty)) => {
                let start = type_annotation_span(ty).start;
                Span::new(start, start + 2)
            }
            _ => to_paren(estree_span(Node::Func(func)).start),
        },
    }
}

/// `/^[\s*]*@this/mu.test(value)`
fn has_this_tag(value: &[u8]) -> bool {
    let mut from = 0;
    while let Some(found) = value
        .get(from..)
        .and_then(|rest| strings::index_of(rest, b"@this"))
    {
        let at = from + found;
        let mut before = &value[..at];
        loop {
            let Some(c) = text::last_code_point(before) else {
                return true;
            };
            if strings::is_js_line_terminator(c) {
                return true;
            }
            if !strings::is_js_whitespace(c) && c != u32::from(b'*') {
                break;
            }
            before = &before[..bun_core::lexer::last_char(before).1];
        }
        from = at + 1;
    }
    false
}

fn find_jsdoc_comment<'a>(file: &'a File<'a>, start: u32) -> Option<Token<'a>> {
    let before = file
        .tokens_before(Span::empty(start))
        .with_comments()
        .next()?;
    (before.kind() == TokenKind::Block
        && before.comment_value().starts_with(b"*")
        && file
            .line_of(start)
            .saturating_sub(file.line_of(before.end()))
            <= 1)
        .then_some(before)
}

/// The braces of the `JSXExpressionContainer` that's `node`'s parent in ESLint.
fn jsx_container_of(node: Node<'_>) -> Option<Span> {
    node.owner_or_self().as_expr()?.jsx_container_span()
}

/// ESLint's `getJSDocComment`, for a function or a class: the `/** .. */` comment that documents it. `documented_at` is
/// a [`ThisBindingMemo`]'s field.
fn get_jsdoc_comment<'a>(
    node: Node<'a>,
    documented_at: &mut AncestorMemo<'a, Option<u32>>,
) -> Option<Token<'a>> {
    let node = super::estree_compat::normalize(node);
    let file = node.file();
    match node {
        Node::Class(class) => match class.owner() {
            Node::Expr(e) => {
                find_jsdoc_comment(file, estree_parent(estree_parent(e.into())).span().start)
            }
            owner => find_jsdoc_comment(file, owner.span().start),
        },
        Node::Func(func) if func.kind() == FnKind::Decl => func
            .has_body()
            .then(|| find_jsdoc_comment(file, func.owner().span().start))?,
        Node::Func(func) if is_function_with_body(func) => {
            let is_argument = matches!(
                estree_parent(node).as_expr().map(Expr::kind),
                Some(ExprKind::Call(_) | ExprKind::New(_))
            );
            let decide_at_ancestor = |child: Node<'a>, parent: Node<'a>| {
                if let Some(braces) = jsx_container_of(child)
                    && file.comments_before(braces).next().is_some()
                {
                    return Some(Some(braces.start));
                }
                match parent {
                    Node::File(_) => Some(None),
                    Node::Func(outer) if outer.kind() == FnKind::Decl => Some(None),
                    Node::Func(outer) if outer.kind() != FnKind::StaticBlock => {
                        Some(Some(estree_span(parent).start))
                    }
                    Node::Member(member)
                        if !matches!(
                            member.kind(),
                            MemberKind::Property | MemberKind::StaticBlock
                        ) =>
                    {
                        Some(Some(member.span().start))
                    }
                    // A `SpreadElement` or a `JSXAttribute` isn't a `Property`.
                    Node::Prop(prop)
                        if prop.kind() != PropKind::Spread && !prop.is_jsx_attribute() =>
                    {
                        Some(Some(parent.span().start))
                    }
                    Node::PatProp(_) => Some(Some(parent.span().start)),
                    _ if file.comments_before(parent).next().is_some() => {
                        Some(Some(parent.span().start))
                    }
                    _ => None,
                }
            };
            let start = match is_argument {
                true => None,
                false => documented_at
                    .find_with(node, estree_parent, decide_at_ancestor)
                    .flatten(),
            };
            find_jsdoc_comment(file, start.unwrap_or_else(|| estree_span(node).start))
        }
        _ => None,
    }
}

/// ESLint's `getJSDocComment`, for a function. Pass the same `documented_at` for all of a file's functions.
pub fn get_jsdoc_comment_of_function<'a>(
    func: Func<'a>,
    documented_at: &mut AncestorMemo<'a, Option<u32>>,
) -> Option<Token<'a>> {
    get_jsdoc_comment(Node::Func(func), documented_at)
}

/// ESLint's `hasJSDocThisTag`: the function's JSDoc comment, or a comment directly before the function, has `@this`.
fn has_jsdoc_this_tag<'a>(
    func: Func<'a>,
    documented_at: &mut AncestorMemo<'a, Option<u32>>,
) -> bool {
    get_jsdoc_comment(Node::Func(func), documented_at)
        .is_some_and(|comment| has_this_tag(comment.comment_value()))
        || (func.file())
            .comments_before(estree_span(Node::Func(func)))
            .any(|comment| has_this_tag(comment.comment_value()))
}

/// Caches for the walks up from a function in [`is_default_this_binding`]. Functions that are operands in the same
/// chain of operators, or are returned in the same chain of `else if`, all walk up that chain.
#[derive(Default)]
pub struct ThisBindingMemo<'a> {
    /// The offset before which a function expression's JSDoc comment is searched, if that's the start of an ancestor.
    documented_at: AncestorMemo<'a, Option<u32>>,
    /// The outermost `||`, `&&`, `??` or `?:` that an expression is an operand of, or the expression itself.
    outermost_operand: AncestorMemo<'a, Expr<'a>>,
    /// [`get_upper_function`]
    upper_function: AncestorMemo<'a, Func<'a>>,
}

/// [`is_default_this_binding`] for a rule that checks many of a file's functions, with one `memo` for all of them.
pub fn is_default_this_binding_with<'a>(
    func: Func<'a>,
    cap_is_constructor: bool,
    memo: &mut ThisBindingMemo<'a>,
) -> bool {
    let is_capitalized = |name: Option<Name<'_>>| {
        cap_is_constructor
            && func.name().is_none()
            && name.is_some_and(|it| starts_with_upper_case(it.bytes()))
    };
    if func.kind() == FnKind::StaticBlock
        || func.this_param().is_some()
        || func
            .params()
            .iter()
            .any(|param| param.pat().as_ident().is_some_and(|name| name.is("this")))
    {
        return false;
    }
    let mut current = match func.owner() {
        Node::Expr(e) => e,
        // The value of a `MethodDefinition`.
        Node::Member(_) => return false,
        _ => {
            return !((cap_is_constructor && is_es5_constructor(func))
                || has_jsdoc_this_tag(func, &mut memo.documented_at));
        }
    };
    let is_value_of = |member: Member<'_>, value: Expr<'_>| {
        member.init().is_some_and(|init| init.id() == value.id())
            && !member.flags().contains(Flags::ACCESSOR)
    };
    if matches!(current.parent(), Node::Member(member) if is_value_of(member, current)) {
        return false;
    }
    if (cap_is_constructor && is_es5_constructor(func))
        || has_jsdoc_this_tag(func, &mut memo.documented_at)
    {
        return false;
    }
    /// The call whose callee is the function `inner`: `(function() { return current; })()`.
    fn call_of(inner: Func<'_>) -> Option<Expr<'_>> {
        match inner.owner() {
            Node::Expr(callee) if is_callee(callee) => callee.parent().as_expr(),
            _ => None,
        }
    }
    let outermost_operand =
        |child: Node<'a>, parent: Node<'a>| match parent.as_expr().map(Expr::kind) {
            Some(
                ExprKind::Binary {
                    op: BinOp::And | BinOp::Or | BinOp::Nullish,
                    ..
                }
                | ExprKind::Cond { .. },
            ) => None,
            _ => child.as_expr(),
        };
    loop {
        current = (memo.outermost_operand)
            .find(Node::Expr(current), outermost_operand)
            .unwrap_or(current);
        match current.parent() {
            Node::Expr(parent) => match parent.kind() {
                ExprKind::Assign { target, .. } => {
                    return !is_member_expression(target) && !is_capitalized(target.as_ident());
                }
                ExprKind::Dot { obj, .. } | ExprKind::Index { obj, .. } => {
                    if obj != current
                        || !is_member_access_of_any(parent, &["bind", "call", "apply"])
                    {
                        return true;
                    }
                    return match parent.parent().as_expr().map(Expr::kind) {
                        Some(ExprKind::Call(call)) if call.callee() == parent => {
                            call.args().first().is_none_or(is_null_or_undefined)
                        }
                        _ => true,
                    };
                }
                ExprKind::Call(call) => {
                    let (callee, args) = (call.callee(), call.args());
                    // The number of arguments, the function's index and the index of its `this`.
                    let (count, callback, this_arg) = if is_reflect_apply(callee) {
                        (3, 0, 1)
                    } else if is_array_from_method(callee) || is_array_from_async_method(callee) {
                        (3, 1, 2)
                    } else if is_method_which_has_this_arg(callee) {
                        (2, 0, 1)
                    } else {
                        return true;
                    };
                    return args.len() != count
                        || args.get(callback) != Some(current)
                        || args.get(this_arg).is_none_or(is_null_or_undefined);
                }
                _ => return true,
            },
            Node::Stmt(statement) if matches!(statement.tag(), StmtTag::Return) => {
                let upper_function = (memo.upper_function)
                    .find(Node::Stmt(statement), |_, parent| as_function(parent));
                match upper_function.and_then(call_of) {
                    Some(call) => current = call,
                    None => return true,
                }
            }
            Node::Func(arrow) => {
                let is_body = matches!(arrow.body(), FnBody::Expr(body) if body == current);
                match call_of(arrow).filter(|_| is_body) {
                    Some(call) => current = call,
                    None => return true,
                }
            }
            // A `SpreadElement` or a `JSXAttribute` isn't a `Property`.
            Node::Prop(prop) => {
                return prop.is_jsx_attribute()
                    || prop.kind() == PropKind::Spread
                    || prop.value() != Some(current);
            }
            Node::Member(member) => return !is_value_of(member, current),
            Node::VarDecl(declaration) => {
                return !(declaration.init() == Some(current)
                    && is_capitalized(declaration.pat().as_ident()));
            }
            // An `AssignmentPattern`.
            Node::Param(param) => return !is_capitalized(param.pat().as_ident()),
            Node::PatProp(prop) => {
                return prop.default() != Some(current) || !is_capitalized(prop.value().as_ident());
            }
            Node::PatElem(element) => {
                return !is_capitalized(element.pat().and_then(|pat| match pat.kind() {
                    PatKind::Ident(name) => Some(name),
                    _ => None,
                }));
            }
            _ => return true,
        }
    }
}

// ───────────────────────────── positions ─────────────────────────────

/// True if `node` is in the type of a type annotation, an `as` or `satisfies` expression or a type alias.
fn is_in_type(node: Node<'_>) -> bool {
    let mut child = node;
    for parent in node.ancestors() {
        if matches!(child, Node::Type(_))
            && match parent {
                Node::VarDecl(_) | Node::Param(_) | Node::Member(_) | Node::Func(_) => true,
                Node::Expr(e) => {
                    matches!(e.tag(), ExprTag::As | ExprTag::Satisfies)
                }
                Node::Stmt(statement) => matches!(statement.tag(), StmtTag::TypeAlias),
                Node::Type(ty) => matches!(ty.kind(), crate::ast::TypeKind::Predicate { .. }),
                _ => false,
            }
        {
            return true;
        }
        child = parent;
    }
    false
}

/// ESLint's `needsPrecedingSemicolon`: true if a `;` is needed before `node`, which starts an expression statement,
/// once it's replaced with something that starts with `(`, `[`, `` ` ``, `/`, `+` or `-` and could continue the
/// preceding code.
pub fn needs_preceding_semicolon<'a>(node: impl Into<Node<'a>>) -> bool {
    let node = node.into();
    let file = node.file();
    let previous = file.tokens_before(node).next();
    previous.is_some_and(|it| needs_semicolon_after(file, it, false))
}

/// What to write after `node`, an `a as T`, when a fix removes the type at its end: a `;` if the next line would then
/// continue the statement, like `(b)` after `a as T`.
pub fn semicolon_in_place_of_type(node: Expr) -> &'static str {
    let next = node.file().token_after(node);
    match next.and_then(|it| it.text().first()) {
        Some(b'(' | b'[' | b'`') if !node.is_angle_bracket_assertion() => ";",
        _ => "",
    }
}

/// True if `next` would continue the statement that ends at `previous` once only whitespace and comments separate them,
/// like `a()` and `[b].map(c)`. `next` starts a statement on a later line than `previous`.
pub fn continues_statement<'a>(file: &'a File<'a>, previous: Token<'a>, next: Token<'a>) -> bool {
    would_continue_statement(file, previous, next.text())
}

/// [`continues_statement`] for text that starts with the next statement.
fn would_continue_statement<'a>(file: &'a File<'a>, previous: Token<'a>, next: &[u8]) -> bool {
    let is_operator = match next.first() {
        Some(b'(' | b'[' | b'`') => false,
        Some(b'/' | b'+' | b'-' | b'<') => true,
        _ => return false,
    };
    !next.starts_with(b"++")
        && !next.starts_with(b"--")
        && needs_semicolon_after(file, previous, is_operator)
}

/// Adds what's missing where `fix` would join the code around it. ESLint leaves that to each rule.
///
/// That's a space between two words, like `return` and `a` if `a` replaces the `(a)` in `return(a)`. At the start of a
/// statement it's a `;`, if what comes first now would continue the line before.
pub fn keep_apart<'a>(file: &'a File<'a>, mut fix: Fix) -> Fix {
    let (text, Span { start, end }) = (file.text(), fix.span);
    if start > end || end as usize > text.len() {
        return fix;
    }
    let was = file.slice(fix.span);
    let before = file.token_before(Span::empty(start));
    let after = file.token_after(Span::empty(end));

    if start < end
        && let Some(previous) = before
        && let Some(first) = file.first_token(fix.span).filter(|it| it.start() < end)
        && strings::contains_char(file.slice(Span::new(previous.end(), first.start())), b'\n')
        && starts_statement(file, first.start())
        && !continues_statement(file, previous, first)
    {
        let at = skip_trivia(&fix.text, 0) as usize;
        let next = match fix.text.get(at..) {
            Some(rest) if !rest.is_empty() => rest,
            _ => after.map_or(&b""[..], |it| it.text()),
        };
        if would_continue_statement(file, previous, next) {
            fix.text.insert(0, b';');
        }
    }

    let is_word = |it: Option<&u8>| it.is_some_and(|it| is_word_byte(*it));
    let joins = |left: Option<&u8>, right: Option<&u8>| {
        is_word(left) && is_word(right)
            || matches!(
                (left, right),
                (Some(b'+'), Some(b'+')) | (Some(b'-'), Some(b'-'))
            )
    };
    // `a /` and `/b/`. A `/` at the end of the fix ends a regular expression, so what comes after it can't make a comment.
    let makes_comment =
        |right: Option<&u8>| left_is_slash(before, start) && matches!(right, Some(b'/' | b'*'));
    // Only between tokens. In a string or JSX text, `a` in front of the fix isn't a word of its own.
    let left = before
        .filter(|it| it.end() == start && is_word_or_punctuator(*it))
        .and_then(|it| it.text().last());
    let right = after
        .filter(|it| it.start() == end && is_word_or_punctuator(*it))
        .and_then(|it| it.text().first());
    // `new ` in front of `(a)` is a word of its own, but an `n` after `1` belongs to it.
    let is_own_word = |it: Option<&u8>| start < end || it == Some(&b' ');
    let first = fix.text.first().or(right);
    if (joins(left, first) || makes_comment(first))
        && !joins(left, was.first().or(right))
        && is_own_word(fix.text.last())
    {
        fix.text.insert(0, b' ');
    }
    if joins(fix.text.last(), right)
        && !joins(was.last().or(left), right)
        && is_own_word(fix.text.first())
    {
        fix.text.push(b' ');
    }
    fix
}

/// True if `before` is a `/` that ends at `at`.
fn left_is_slash(before: Option<Token>, at: u32) -> bool {
    before.is_some_and(|it| it.end() == at && it.is_punctuator("/"))
}

fn is_word_byte(it: u8) -> bool {
    it.is_ascii_alphanumeric() || matches!(it, b'_' | b'$' | b'\\') || it >= 0x80
}

fn is_word_or_punctuator(token: Token) -> bool {
    use TokenKind::{Boolean, Identifier, Keyword, Null, Numeric, PrivateIdentifier, Punctuator};
    matches!(
        token.kind(),
        Boolean | Identifier | Keyword | Null | Numeric | PrivateIdentifier | Punctuator
    )
}

/// True if a statement starts at `at`.
fn starts_statement<'a>(file: &'a File<'a>, at: u32) -> bool {
    let node = get_node_by_range_index(file, at);
    std::iter::once(node)
        .chain(node.ancestors())
        .take_while(|it| it.span().start == at)
        .any(|it| matches!(it, Node::Stmt(_)))
}

/// [`needs_preceding_semicolon`] for the token after `previous`. ESLint has no `is_before_operator`. A `(` on the next
/// line doesn't continue `a++` or `a as T`, but a `+`, `-`, `/` or `<` does.
fn needs_semicolon_after<'a>(
    file: &'a File<'a>,
    previous: Token<'a>,
    is_before_operator: bool,
) -> bool {
    let kind = previous.kind();
    if kind == TokenKind::Punctuator {
        match previous.text() {
            b":" | b";" | b"{" | b"=>" => return false,
            b"++" | b"--" => return is_before_operator,
            _ => {}
        }
    }
    let at = get_node_by_range_index(file, previous.start());

    // The key of a class field without a value.
    if let Node::Member(member) = at
        && member.kind() == MemberKind::Property
        && !member.flags().intersects(Flags::ACCESSOR | Flags::ABSTRACT)
        && matches!(member.parent(), Node::Class(_))
        && member
            .key()
            .is_some_and(|key| key.span(file).contains(previous.span()))
    {
        return false;
    }
    let is_type_syntax = match at {
        Node::Type(_) | Node::TypeParam(_) | Node::TupleElem(_) => is_in_type(at),
        Node::Func(func) => func.kind() == FnKind::Decl && !func.has_body(),
        Node::Expr(e) => matches!(e.tag(), ExprTag::As | ExprTag::AsConst | ExprTag::Satisfies),
        Node::Stmt(statement) => {
            matches!(statement.tag(), StmtTag::ImportEquals | StmtTag::TypeAlias)
        }
        _ => false,
    };
    if is_type_syntax || is_in_type(at) {
        return is_before_operator;
    }
    if is_closing_paren_token(&previous) {
        return !matches!(
            at.as_stmt().map(Stmt::kind),
            Some(
                StmtKind::DoWhile { .. }
                    | StmtKind::ForIn { .. }
                    | StmtKind::ForOf { .. }
                    | StmtKind::For { .. }
                    | StmtKind::If { .. }
                    | StmtKind::While { .. }
                    | StmtKind::With { .. }
            )
        );
    }
    if is_closing_brace_token(&previous) {
        return match at {
            Node::Func(func) => match func.kind() {
                FnKind::Expr => true,
                FnKind::Method | FnKind::Getter | FnKind::Setter => {
                    matches!(func.owner(), Node::Expr(_))
                }
                _ => false,
            },
            Node::Class(class) => matches!(class.owner(), Node::Expr(_)),
            Node::Expr(e) => matches!(e.tag(), ExprTag::Object) && !is_assignment_target(e),
            _ => false,
        };
    }
    if matches!(kind, TokenKind::Identifier | TokenKind::Keyword) {
        return match at {
            Node::Pat(pat) => {
                !matches!(pat.parent(), Node::VarDecl(declaration) if declaration.init().is_none())
            }
            Node::Stmt(statement) => !matches!(
                (statement.kind(), previous.text()),
                (StmtKind::Break(_) | StmtKind::Continue(_), _)
                    | (StmtKind::Debugger, b"debugger")
                    | (StmtKind::DoWhile { .. }, b"do")
                    | (StmtKind::If { .. }, b"else")
                    | (StmtKind::Return(_), b"return")
            ),
            Node::Expr(e) => !(matches!(e.tag(), ExprTag::Yield) && previous.is("yield")),
            _ => true,
        };
    }
    if kind == TokenKind::String {
        return !matches!(
            at.as_stmt().map(Stmt::kind),
            Some(StmtKind::Import(_) | StmtKind::ExportNamed(_) | StmtKind::ExportStar { .. })
        );
    }
    true
}
