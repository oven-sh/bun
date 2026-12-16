//! CSS custom properties / `var()` / `env()` / unparsed token lists.
//
// `TokenList::{parse, parse_into, to_css, to_css_raw}`,
// `UnresolvedColor::{parse, to_css}`, `Variable::{parse, to_css}`,
// `EnvironmentVariable::{parse, parse_nested, to_css}`,
// `EnvironmentVariableName::{parse, to_css}`, `Function::to_css`,
// `CustomProperty::parse`, `UnparsedProperty::parse` are now real.

use crate as css;
use crate::PrintResult;
use crate::Token;
use crate::css_parser::{
    self, Delimiters, EnumProperty, Parser, ParserOptions, ParserOpts, ParserState,
};
use crate::error::{BasicParseErrorKind, ParseError, ParserError, ParserErrorKind};
use crate::printer::Printer;

use crate::values as css_values;
use css_values::angle::Angle;
use css_values::color::{ColorFallbackKind, CssColor};
use css_values::ident::{
    CustomIdent, CustomIdentFns, DashedIdent, DashedIdentReference, Ident, IdentFns,
};
use css_values::length::LengthValue;
use css_values::number::{CSSInteger, CSSIntegerFns, CSSNumberFns};
use css_values::percentage::Percentage;
use css_values::time::Time;
use css_values::url::Url;

use crate::properties::animation::AnimationName;

use bun_core::strings;
use bun_wyhash::Wyhash;

use crate::generics::{CssEql, CssHash, DeepClone};
use bun_alloc::Arena;

// ─── leaf fn inlines ───────────────────────────────────────────────────────
// `TokenList::{parse,to_css}` bottom out on a handful of leaf fns from
// `values/ident.rs` / `css_modules.rs`; inlined here so the hub does
// not circularly depend on those modules.
mod ext {
    use super::*;

    /// Forwarder to `DashedIdentReference::parse_with_options`. Honors
    /// `options.css_modules.dashed_idents` and parses the
    /// `from <specifier>` suffix when enabled.
    #[inline]
    pub(super) fn dashed_ident_ref_parse<'bump>(
        input: &mut Parser<'_, 'bump>,
        options: &ParserOptions,
    ) -> Result<'bump, DashedIdentReference<'bump>> {
        DashedIdentReference::parse_with_options(input, options)
    }

    /// Forwarder to `DashedIdentReference::to_css`.
    #[inline]
    pub(super) fn dashed_ident_ref_to_css(
        this: &DashedIdentReference,
        dest: &mut Printer,
    ) -> PrintResult<()> {
        this.to_css(dest)
    }
}

// ─── Token protocol impls ──────────────────────────────────────────────────
// `Token` / `Num` / `Dimension` are defined data-only at crate root (lib.rs);
// their `hash` bodies in css_parser.rs forward to `generic::implement_*`
// which bound on these traits — provide them here so the cycle closes and
// `#[derive(CssEql/CssHash/DeepClone)]` on `TokenOrValue` resolves the
// `Token(Token)` arm.
impl CssEql for crate::Num {
    #[inline]
    fn eql(&self, other: &Self) -> bool {
        self.has_sign == other.has_sign
            && self.value == other.value
            && self.int_value == other.int_value
    }
}
impl CssHash for crate::Num {
    #[inline]
    fn hash(&self, hasher: &mut Wyhash) {
        hasher.update(&[self.has_sign as u8]);
        hasher.update(&self.value.to_ne_bytes());
        if let Some(iv) = self.int_value {
            hasher.update(&iv.to_ne_bytes());
        }
    }
}
impl CssEql for crate::Dimension<'_> {
    #[inline]
    fn eql(&self, other: &Self) -> bool {
        self.num.eql(&other.num) && strings::eql(self.unit, other.unit)
    }
}
impl CssHash for crate::Dimension<'_> {
    #[inline]
    fn hash(&self, hasher: &mut Wyhash) {
        self.num.hash(hasher);
        hasher.update(self.unit);
    }
}
impl CssEql for Token<'_> {
    fn eql(&self, other: &Self) -> bool {
        use Token::*;
        match (self, other) {
            (Ident(a), Ident(b))
            | (Function(a), Function(b))
            | (AtKeyword(a), AtKeyword(b))
            | (UnrestrictedHash(a), UnrestrictedHash(b))
            | (IdHash(a), IdHash(b))
            | (QuotedString(a), QuotedString(b))
            | (BadString(a), BadString(b))
            | (UnquotedUrl(a), UnquotedUrl(b))
            | (BadUrl(a), BadUrl(b))
            | (Whitespace(a), Whitespace(b))
            | (Comment(a), Comment(b)) => strings::eql(a, b),
            (Delim(a), Delim(b)) => a == b,
            (Number(a), Number(b)) => a.eql(b),
            (Dimension(a), Dimension(b)) => a.eql(b),
            (
                Percentage {
                    has_sign: a0,
                    unit_value: a1,
                    int_value: a2,
                },
                Percentage {
                    has_sign: b0,
                    unit_value: b1,
                    int_value: b2,
                },
            ) => a0 == b0 && a1 == b1 && a2 == b2,
            (Cdo, Cdo)
            | (Cdc, Cdc)
            | (IncludeMatch, IncludeMatch)
            | (DashMatch, DashMatch)
            | (PrefixMatch, PrefixMatch)
            | (SuffixMatch, SuffixMatch)
            | (SubstringMatch, SubstringMatch)
            | (Colon, Colon)
            | (Semicolon, Semicolon)
            | (Comma, Comma)
            | (OpenSquare, OpenSquare)
            | (CloseSquare, CloseSquare)
            | (OpenParen, OpenParen)
            | (CloseParen, CloseParen)
            | (OpenCurly, OpenCurly)
            | (CloseCurly, CloseCurly) => true,
            _ => false,
        }
    }
}
impl CssHash for Token<'_> {
    fn hash(&self, hasher: &mut Wyhash) {
        use Token::*;
        // `Token::kind() as u32` gives a stable per-variant discriminant.
        hasher.update(&(self.kind() as u32).to_ne_bytes());
        match self {
            Ident(v) | Function(v) | AtKeyword(v) | UnrestrictedHash(v) | IdHash(v)
            | QuotedString(v) | BadString(v) | UnquotedUrl(v) | BadUrl(v) | Whitespace(v)
            | Comment(v) => hasher.update(v),
            Delim(d) => hasher.update(&d.to_ne_bytes()),
            Number(n) => n.hash(hasher),
            Dimension(d) => d.hash(hasher),
            Percentage {
                has_sign,
                unit_value,
                int_value,
            } => {
                hasher.update(&[*has_sign as u8]);
                hasher.update(&unit_value.to_ne_bytes());
                if let Some(iv) = int_value {
                    hasher.update(&iv.to_ne_bytes());
                }
            }
            _ => {}
        }
    }
}
impl<'bump> DeepClone<'bump> for Token<'bump> {
    #[inline]
    fn deep_clone(&self, _bump: &'bump Arena) -> Self {
        *self
    }
}

// PERF: the token vecs here are plain global-alloc `Vec<TokenOrValue>`;
// Thread `&'bump Bump` if profiling shows it.

pub use css_parser::CssResult as Result;

/// PERF: nullable optimization
#[derive(Default, CssEql, CssHash, DeepClone)]
pub struct TokenList<'bump> {
    pub(crate) v: Vec<TokenOrValue<'bump>>,
}

impl<'bump> TokenList<'bump> {
    // deinit(): body only freed owned `Vec` fields — handled by `Drop` on `Vec`.

    pub fn to_css(&self, dest: &mut Printer) -> PrintResult<()> {
        if !dest.minify && self.v.len() == 1 && self.v[0].is_whitespace() {
            return Ok(());
        }

        // A blank can mean something (`.a .b`, `type(<number>)`): only the stored ones print.
        for (i, token_or_value) in self.v.iter().enumerate() {
            match token_or_value {
                TokenOrValue::Color(color) => color.to_css(dest)?,
                TokenOrValue::UnresolvedColor(color) => color.to_css(dest)?,
                TokenOrValue::Url(url) => url.to_css(dest)?,
                TokenOrValue::Var(var) => var.to_css(dest)?,
                TokenOrValue::Env(env) => env.to_css(dest)?,
                TokenOrValue::Function(f) => f.to_css(dest)?,
                TokenOrValue::Length(v) => {
                    // Do not serialize unitless zero lengths in custom properties as it may break calc().
                    let (value, unit) = v.to_unit_value();
                    css_parser::serializer::serialize_dimension(value, unit, dest)?;
                }
                TokenOrValue::Angle(v) => v.to_css(dest)?,
                TokenOrValue::Time(v) => v.to_css(dest)?,
                TokenOrValue::DashedIdent(v) => dest.write_dashed_ident(v)?,
                TokenOrValue::AnimationName(v) => v.to_css(dest)?,
                TokenOrValue::RawNumber(number) => number.to_css(dest)?,
                TokenOrValue::Text(text) => dest.write_bytes(text)?,
                TokenOrValue::Token(token) => match token {
                    Token::Whitespace(_)
                        if dest.minify && self.can_omit_whitespace(i, dest.in_unknown_rule) => {}
                    Token::Ident(name) if self.ends_closing_style_tag(i, name) => {
                        dest.write_char(b' ')?;
                        token.to_css(dest)?;
                    }
                    Token::Comma => dest.delim(b',', false)?,
                    // It escapes anything else.
                    Token::Delim(d) if *d == u32::from(b'\\') => dest.write_bytes(b"\\\n")?,
                    Token::Dimension(dim) => {
                        css_parser::serializer::serialize_dimension(dim.num.value, dim.unit, dest)?;
                    }
                    Token::Number(v) => CSSNumberFns::to_css(v.value, dest)?,
                    _ => token.to_css(dest)?,
                },
            }
        }
        Ok(())
    }

    /// Whether the items around the blank at `i` read the same without it.
    fn can_omit_whitespace(&self, i: usize, in_unknown_rule: bool) -> bool {
        use TokenOrValue as Item;
        let (before, after) = (&self.v[..i], &self.v[i + 1..]);
        let (Some(prev), Some(next)) = (before.last(), after.first()) else {
            return false;
        };
        let delim = |item: &Item| match item {
            Item::Token(Token::Delim(d)) => char::from_u32(*d),
            _ => None,
        };
        match (delim(prev), delim(next)) {
            // calc() needs the blanks around `+` and `-`.
            (Some('+' | '-'), _) | (_, Some('+' | '-')) => return false,
            // `/*` and `*/` delimit a comment, `*=` is one token.
            (Some('/'), Some('*')) | (Some('*'), Some('/' | '=')) => return false,
            (Some('/'), _) if matches!(next, Item::Token(Token::SubstringMatch)) => return false,
            _ => {}
        }
        if matches!(
            prev,
            Item::Token(
                Token::OpenParen | Token::OpenSquare | Token::OpenCurly | Token::CloseCurly
            )
        ) || matches!(
            next,
            Item::Token(Token::CloseParen | Token::CloseSquare | Token::CloseCurly)
        ) {
            return true;
        }
        if in_unknown_rule {
            return false;
        }

        // What is left is a blank that can be the descendant combinator of a selector.
        let starts_compound = |items: &[Item]| match items.first() {
            Some(item @ Item::Token(Token::Delim(_))) => {
                matches!(delim(item), Some('.' | '*' | '&'))
            }
            Some(Item::Token(token)) => matches!(
                token,
                Token::Ident(_) | Token::UnrestrictedHash(_) | Token::OpenSquare | Token::Colon
            ),
            item => matches!(item, Some(Item::Text(_))),
        };
        let is_operand = |items: &[Item]| match items {
            [.., Item::Token(Token::Colon), Item::Function(_)] => false,
            [.., Item::Token(token)] => matches!(
                token,
                Token::Number(_) | Token::Percentage { .. } | Token::CloseParen
            ),
            [.., last] => !matches!(last, Item::Color(_) | Item::Text(_)),
            [] => false,
        };
        match (delim(prev), delim(next)) {
            (Some('/'), _) | (_, Some('/')) => true,
            (Some('*'), _) => {
                let before = &before[..i - 1];
                !starts_compound(after)
                    || is_operand(match before {
                        [before @ .., blank] if blank.is_whitespace() => before,
                        _ => before,
                    })
            }
            (_, Some('*')) => {
                is_operand(before)
                    || match &after[1..] {
                        [blank, after @ ..] if blank.is_whitespace() => {
                            !starts_compound(after)
                                && after.first().is_some_and(|item| delim(item).is_none())
                        }
                        _ => false,
                    }
            }
            _ => match prev {
                Item::Var(_) | Item::Env(_) | Item::Token(Token::CloseParen) => true,
                Item::Function(_) => is_operand(before) || !starts_compound(after),
                Item::Token(Token::CloseSquare) => !starts_compound(after),
                _ => false,
            },
        }
    }

    /// Whether the identifier `name` at `i` may print as the end of `</style`.
    fn ends_closing_style_tag(&self, i: usize, name: &[u8]) -> bool {
        let mut before = self.v[..i].iter().rev().filter(|t| !t.is_whitespace());
        name.eq_ignore_ascii_case(b"style")
            && ['/', '<'].into_iter().all(|delim| {
                matches!(before.next(), Some(TokenOrValue::Token(Token::Delim(d))) if *d == delim as u32)
            })
    }

    pub(crate) fn to_css_raw(&self, dest: &mut Printer) -> PrintResult<()> {
        for token_or_value in self.v.iter() {
            match token_or_value {
                TokenOrValue::Token(token) => token.to_css(dest)?,
                TokenOrValue::RawNumber(number) => number.to_css(dest)?,
                _ => return Err(dest.add_fmt_error()),
            }
        }
        Ok(())
    }

    pub fn parse(
        input: &mut Parser<'_, 'bump>,
        options: &ParserOptions,
        depth: usize,
    ) -> Result<'bump, TokenList<'bump>> {
        let mut tokens: Vec<TokenOrValue> = Vec::new();
        TokenListFns::parse_into(input, &mut tokens, options, depth)?;

        // Slice off leading and trailing whitespace if there are at least two tokens.
        // If there is only one token, we must preserve it. e.g. `--foo: ;` is valid.
        if tokens.len() >= 2 {
            if tokens[tokens.len() - 1].is_whitespace() {
                tokens.pop();
            }
            if tokens[0].is_whitespace() {
                tokens.remove(0);
            }
        }

        Ok(TokenList { v: tokens })
    }

    pub(crate) fn parse_unknown_grammar(
        input: &mut Parser<'_, 'bump>,
        options: &ParserOptions,
    ) -> Result<'bump, TokenList<'bump>> {
        input.parse_with_flags(input.flags | ParserOpts::UNKNOWN_GRAMMAR, |i| {
            Self::parse(i, options, 0)
        })
    }

    pub(crate) fn parse_custom_property_value(
        input: &mut Parser<'_, 'bump>,
        options: &ParserOptions,
    ) -> Result<'bump, TokenList<'bump>> {
        input.parse_with_flags(input.flags | ParserOpts::READ_AS_TEXT, |i| {
            Self::parse(i, options, 0)
        })
    }

    pub(crate) fn parse_raw(
        input: &mut Parser<'_, 'bump>,
        tokens: &mut Vec<TokenOrValue<'bump>>,
        options: &ParserOptions,
        depth: usize,
    ) -> Result<'bump, ()> {
        if depth > 500 {
            return Err(input.new_custom_error(ParserError::maximum_nesting_depth));
        }

        loop {
            let state = input.state();
            let Ok(token) = input.next_including_whitespace() else {
                break;
            };
            match token {
                Token::OpenParen | Token::OpenSquare | Token::OpenCurly => {
                    let tok = *token;
                    let closing_delimiter = match tok {
                        Token::OpenParen => Token::CloseParen,
                        Token::OpenSquare => Token::CloseSquare,
                        Token::OpenCurly => Token::CloseCurly,
                        _ => unreachable!(),
                    };
                    tokens.push(TokenOrValue::Token(tok));
                    input.parse_nested_block(|input2| {
                        TokenListFns::parse_raw(input2, tokens, options, depth + 1)
                    })?;
                    tokens.push(TokenOrValue::Token(closing_delimiter));
                }
                Token::Function(_) => {
                    tokens.push(TokenOrValue::Token(*token));
                    input.parse_nested_block(|input2| {
                        TokenListFns::parse_raw(input2, tokens, options, depth + 1)
                    })?;
                    tokens.push(TokenOrValue::Token(Token::CloseParen));
                }
                _ => {
                    if token.is_parse_error() {
                        return Err(ParseError {
                            kind: ParserErrorKind::basic(BasicParseErrorKind::unexpected_token(
                                *token,
                            )),
                            location: state.source_location(),
                        });
                    }
                    let token = *token;
                    tokens.push(match input.raw_number_text() {
                        Some(text) => TokenOrValue::RawNumber(RawNumber(text)),
                        None => TokenOrValue::Token(token),
                    });
                }
            }
        }

        Ok(())
    }

    pub(crate) fn parse_into(
        input: &mut Parser<'_, 'bump>,
        tokens: &mut Vec<TokenOrValue<'bump>>,
        options: &ParserOptions,
        depth: usize,
    ) -> Result<'bump, ()> {
        let result = Self::parse_into_impl(input, tokens, options, depth);
        if result.is_err() {
            // See `ParserInput::token_list_parse_failures`.
            input.note_token_list_parse_failure();
        }
        result
    }

    /// False if the function `f`, which starts at `state`, is not a color.
    fn parse_color_into(
        input: &mut Parser<'_, 'bump>,
        tokens: &mut Vec<TokenOrValue<'bump>>,
        f: &'bump [u8],
        state: &ParserState,
        options: &ParserOptions,
        depth: usize,
    ) -> Result<'bump, bool> {
        if let Some(color) = try_parse_color_token(f, state, input) {
            // All but `light-dark()` can print as a name or a hash, which no `)` ends.
            let may_join = !matches!(color, CssColor::LightDark { .. })
                && input.next_byte().is_some_and(|byte| {
                    // `#808080` prints as `gray`, `.0` as `0`.
                    matches!(byte, b'(' | b'#' | b'.') || css_parser::is_name_byte(byte)
                });
            tokens.push(TokenOrValue::Color(color));
            if may_join {
                tokens.push(TokenOrValue::Token(Token::Whitespace(b" ")));
            }
            return Ok(true);
        }
        let failures_before = input.token_list_parse_failures();
        match input.try_parse(|i| UnresolvedColor::parse(i, f, options, depth)) {
            Ok(color) => {
                tokens.push(TokenOrValue::UnresolvedColor(color));
                Ok(true)
            }
            // The attempt failed inside one of its token-list arguments (an rgb()/hsl() alpha or a
            // light-dark() half). Those tokens fail the same way as the arguments of a plain
            // function, and parsing them again is exponential in the nesting depth.
            Err(err) if input.token_list_parse_failures() != failures_before => Err(err),
            Err(_) => Ok(false),
        }
    }

    fn parse_into_impl(
        input: &mut Parser<'_, 'bump>,
        tokens: &mut Vec<TokenOrValue<'bump>>,
        options: &ParserOptions,
        depth: usize,
    ) -> Result<'bump, ()> {
        if depth > 500 {
            return Err(input.new_custom_error(ParserError::maximum_nesting_depth));
        }
        let has_colors = !input.flags.contains(ParserOpts::UNKNOWN_GRAMMAR);

        loop {
            let state = input.state();
            let Ok(tok) = input.next_including_whitespace_and_comments() else {
                break;
            };
            // Clone the token so we can call &mut methods on `input` below.
            let tok = *tok;
            if let Some(text) = input.non_ascii_text() {
                tokens.push(TokenOrValue::Text(text));
                continue;
            }
            match &tok {
                Token::Whitespace(_) | Token::Comment(_) => {
                    // A run of whitespace and comments is one space, or nothing next to a comma.
                    if !matches!(
                        tokens.last(),
                        Some(TokenOrValue::Token(Token::Whitespace(_) | Token::Comma))
                    ) {
                        tokens.push(TokenOrValue::Token(Token::Whitespace(b" ")));
                    }
                    continue;
                }
                Token::Comma => {
                    if tokens.last().is_some_and(TokenOrValue::is_whitespace) {
                        tokens.pop();
                    }
                }
                Token::Function(f) => {
                    if f.eq_ignore_ascii_case(b"var") {
                        let var = input.parse_nested_block(|input2| {
                            let thevar = Variable::parse(input2, options, depth + 1)?;
                            Ok(TokenOrValue::Var(thevar))
                        })?;
                        tokens.push(var);
                        continue;
                    }
                    if has_colors
                        && Self::parse_color_into(input, tokens, f, &state, options, depth)?
                    {
                        continue;
                    }
                    let is =
                        |name: &[u8]| strings::eql_case_insensitive_ascii_check_length(f, name);
                    if is(b"url") && !input.flags.raw_url_tokens() {
                        input.reset(&state);
                        tokens.push(TokenOrValue::Url(Url::parse(input)?));
                    } else if is(b"env") {
                        let env = input.parse_nested_block(|input2| {
                            let env =
                                EnvironmentVariable::parse_nested(input2, options, depth + 1)?;
                            Ok(TokenOrValue::Env(env))
                        })?;
                        tokens.push(env);
                    } else {
                        let mut flags = input.flags;
                        if f.last_chunk::<9>()
                            .is_some_and(|end| end.eq_ignore_ascii_case(b"-gradient"))
                        {
                            flags |= ParserOpts::IN_GRADIENT;
                        } else if is(b"style") {
                            flags |= ParserOpts::READ_AS_TEXT;
                        }
                        let arguments = input.parse_nested_block(|input2| {
                            input2.parse_with_flags(flags, |i| {
                                TokenListFns::parse(i, options, depth + 1)
                            })
                        })?;
                        tokens.push(TokenOrValue::Function(Function {
                            name: Ident { v: *f },
                            arguments,
                        }));
                    }
                    continue;
                }
                Token::UnrestrictedHash(h) | Token::IdHash(h) => {
                    tokens.push(match css_parser::color::parse_hash_color(h) {
                        Some(rgba)
                            if has_colors
                                && !input.touches_previous_token()
                                && input.next_byte() != Some(b'(') =>
                        {
                            TokenOrValue::Color(CssColor::Rgba(rgba))
                        }
                        _ => TokenOrValue::Token(Token::UnrestrictedHash(*h)),
                    });
                    continue;
                }
                Token::UnquotedUrl(_) if !input.flags.raw_url_tokens() => {
                    input.reset(&state);
                    tokens.push(TokenOrValue::Url(Url::parse(input)?));
                    continue;
                }
                Token::Ident(name) => {
                    if let Some(ident) = DashedIdent::new(name) {
                        tokens.push(TokenOrValue::DashedIdent(ident));
                        continue;
                    }
                    if strings::eql_case_insensitive_ascii_check_length(name, b"revert-rule") {
                        input.note_may_revert_rule();
                    }
                }
                Token::OpenParen | Token::OpenSquare | Token::OpenCurly => {
                    let closing_delimiter = match &tok {
                        Token::OpenParen => Token::CloseParen,
                        Token::OpenSquare => Token::CloseSquare,
                        Token::OpenCurly => Token::CloseCurly,
                        _ => unreachable!(),
                    };
                    tokens.push(TokenOrValue::Token(tok));
                    let (start, len) = (input.state(), tokens.len());
                    input.parse_nested_block(|input2| {
                        TokenListFns::parse_into(input2, tokens, options, depth + 1)
                    })?;
                    if let Some(text) = input.bracketed_word(&start) {
                        tokens.truncate(len);
                        tokens.push(TokenOrValue::Text(text));
                    }
                    tokens.push(TokenOrValue::Token(closing_delimiter));
                    continue;
                }
                Token::Number(_) | Token::Percentage { .. } => {
                    if let Some(text) = input.raw_number_text() {
                        tokens.push(TokenOrValue::RawNumber(RawNumber(text)));
                        continue;
                    }
                }
                Token::Dimension(_) => {
                    let value = if let Some(text) = input.raw_number_text() {
                        TokenOrValue::RawNumber(RawNumber(text))
                    } else if let Ok(length) = LengthValue::try_from_token(&tok) {
                        TokenOrValue::Length(length)
                    } else if let Ok(angle) = Angle::try_from_token(&tok) {
                        TokenOrValue::Angle(angle)
                    } else if let Ok(time) = Time::try_from_token(&tok) {
                        TokenOrValue::Time(time)
                    } else {
                        // A resolution stays a token: -webkit-image-set() reads `1x`, not `1dppx`.
                        TokenOrValue::Token(tok)
                    };

                    tokens.push(value);
                    continue;
                }
                _ => {}
            }

            if tok.is_parse_error() {
                return Err(ParseError {
                    kind: ParserErrorKind::basic(BasicParseErrorKind::unexpected_token(tok)),
                    location: state.source_location(),
                });
            }
            tokens.push(TokenOrValue::Token(tok));
        }

        Ok(())
    }

    pub(crate) fn get_fallback(&self, bump: &'bump Arena, kind: ColorFallbackKind) -> Self {
        let mut tokens = TokenList::default();
        tokens.v.reserve_exact(self.v.len());
        for old in self.v.iter() {
            let new = match old {
                TokenOrValue::Color(color) => TokenOrValue::Color(color.get_fallback(bump, kind)),
                TokenOrValue::Function(f) => TokenOrValue::Function(f.get_fallback(bump, kind)),
                TokenOrValue::Var(v) => TokenOrValue::Var(v.get_fallback(bump, kind)),
                TokenOrValue::Env(e) => TokenOrValue::Env(e.get_fallback(bump, kind)),
                _ => old.deep_clone(bump),
            };
            tokens.v.push(new);
        }
        tokens
    }

    pub(crate) fn get_fallbacks(
        &mut self,
        bump: &'bump Arena,
        targets: &css::targets::Targets,
    ) -> ColorFallbacks<'bump> {
        // Get the full list of possible fallbacks, and remove the lowest one, which will replace
        // the original declaration. The remaining fallbacks need to be added as @supports rules.
        let mut fallbacks = self.get_necessary_fallbacks(targets);
        let lowest_fallback = fallbacks.lowest();
        fallbacks.remove(lowest_fallback);

        let res = [ColorFallbackKind::P3, ColorFallbackKind::LAB].map(|kind| {
            fallbacks
                .contains(kind)
                .then(|| self.get_fallback(bump, kind))
        });

        if !lowest_fallback.is_empty() {
            for token_or_value in self.v.iter_mut() {
                match token_or_value {
                    TokenOrValue::Color(color) => {
                        *color = color.get_fallback(bump, lowest_fallback);
                    }
                    TokenOrValue::Function(f) => {
                        *f = f.get_fallback(bump, lowest_fallback);
                    }
                    TokenOrValue::Var(v) => {
                        if let Some(fallback) = &mut v.fallback {
                            *fallback = fallback.get_fallback(bump, lowest_fallback);
                        }
                    }
                    TokenOrValue::Env(v) => {
                        if let Some(fallback) = &mut v.fallback {
                            *fallback = fallback.get_fallback(bump, lowest_fallback);
                        }
                    }
                    _ => {}
                }
            }
        }

        res
    }

    pub(crate) fn get_necessary_fallbacks(
        &self,
        targets: &css::targets::Targets,
    ) -> ColorFallbackKind {
        let mut fallbacks = ColorFallbackKind::empty();
        for token_or_value in self.v.iter() {
            match token_or_value {
                TokenOrValue::Color(color) => {
                    fallbacks.insert(color.get_possible_fallbacks(targets));
                }
                TokenOrValue::Function(f) if !f.is_relative_color() => {
                    fallbacks.insert(f.arguments.get_necessary_fallbacks(targets));
                }
                TokenOrValue::Var(v) => {
                    if let Some(fallback) = &v.fallback {
                        fallbacks.insert(fallback.get_necessary_fallbacks(targets));
                    }
                }
                TokenOrValue::Env(v) => {
                    if let Some(fallback) = &v.fallback {
                        fallbacks.insert(fallback.get_necessary_fallbacks(targets));
                    }
                }
                _ => {}
            }
        }

        fallbacks
    }

    pub(crate) fn is_any_keyword(&self, keywords: &[&[u8]]) -> bool {
        matches!(
            self.v.as_slice(),
            [TokenOrValue::Token(Token::Ident(ident))]
                if strings::eql_any_case_insensitive_ascii(ident, keywords)
        )
    }

    pub(crate) fn has_var_or_env(&self) -> bool {
        self.v.iter().any(|token_or_value| match token_or_value {
            TokenOrValue::Var(_) | TokenOrValue::Env(_) => true,
            TokenOrValue::Function(f) => f.arguments.has_var_or_env(),
            TokenOrValue::UnresolvedColor(
                UnresolvedColor::RGB { alpha, .. } | UnresolvedColor::HSL { alpha, .. },
            ) => alpha.has_var_or_env(),
            TokenOrValue::UnresolvedColor(UnresolvedColor::LightDark { light, dark }) => {
                light.has_var_or_env() || dark.has_var_or_env()
            }
            _ => false,
        })
    }

    // eql / hash / deep_clone — provided by `#[derive(CssEql, CssHash, DeepClone)]`.
}

pub type TokenListFns<'bump> = TokenList<'bump>;

/// The value for browsers with P3, then for browsers with `lab()`.
pub(crate) type ColorFallbacks<'bump> = [Option<TokenList<'bump>>; 2];

/// A color value with an unresolved alpha value (e.g. a variable).
/// These can be converted from the modern slash syntax to older comma syntax.
/// This can only be done when the only unresolved component is the alpha
/// since variables can resolve to multiple tokens.
#[derive(CssEql, CssHash, DeepClone)]
pub enum UnresolvedColor<'bump> {
    /// An rgb() color.
    RGB {
        /// The red component.
        r: f32,
        /// The green component.
        g: f32,
        /// The blue component.
        b: f32,
        /// The unresolved alpha component.
        alpha: TokenList<'bump>,
    },
    /// An hsl() color.
    HSL {
        /// The hue component.
        h: f32,
        /// The saturation component.
        s: f32,
        /// The lightness component.
        l: f32,
        /// The unresolved alpha component.
        alpha: TokenList<'bump>,
    },
    /// The light-dark() function.
    LightDark {
        /// The light value.
        light: TokenList<'bump>,
        /// The dark value.
        dark: TokenList<'bump>,
    },
}

impl<'bump> UnresolvedColor<'bump> {
    // eql / hash / deep_clone — provided by `#[derive(CssEql, CssHash, DeepClone)]`.

    // deinit(): body only freed owned `TokenList` fields — handled by `Drop`.

    fn to_css(&self, dest: &mut Printer) -> PrintResult<()> {
        fn conv(c: f32) -> i32 {
            css_values::color::clamp_unit_f32(c) as i32
        }

        match self {
            UnresolvedColor::RGB { r, g, b, alpha } => {
                if dest
                    .targets
                    .should_compile_same(css::compat::Feature::SpaceSeparatedColorNotation)
                {
                    dest.write_str("rgba(")?;
                    css_parser::to_css::integer(conv(*r), dest)?;
                    dest.delim(b',', false)?;
                    css_parser::to_css::integer(conv(*g), dest)?;
                    dest.delim(b',', false)?;
                    css_parser::to_css::integer(conv(*b), dest)?;
                    dest.delim(b',', false)?;
                    alpha.to_css(dest)?;
                    dest.write_char(b')')?;
                    return Ok(());
                }

                dest.write_str("rgb(")?;
                css_parser::to_css::integer(conv(*r), dest)?;
                dest.write_char(b' ')?;
                css_parser::to_css::integer(conv(*g), dest)?;
                dest.write_char(b' ')?;
                css_parser::to_css::integer(conv(*b), dest)?;
                dest.delim(b'/', true)?;
                alpha.to_css(dest)?;
                dest.write_char(b')')
            }
            UnresolvedColor::HSL { h, s, l, alpha } => {
                if dest
                    .targets
                    .should_compile_same(css::compat::Feature::SpaceSeparatedColorNotation)
                {
                    dest.write_str("hsla(")?;
                    CSSNumberFns::to_css(*h, dest)?;
                    dest.delim(b',', false)?;
                    Percentage { v: *s }.to_css(dest)?;
                    dest.delim(b',', false)?;
                    Percentage { v: *l }.to_css(dest)?;
                    dest.delim(b',', false)?;
                    alpha.to_css(dest)?;
                    dest.write_char(b')')?;
                    return Ok(());
                }

                dest.write_str("hsl(")?;
                CSSNumberFns::to_css(*h, dest)?;
                dest.write_char(b' ')?;
                Percentage { v: *s }.to_css(dest)?;
                dest.write_char(b' ')?;
                Percentage { v: *l }.to_css(dest)?;
                dest.delim(b'/', true)?;
                alpha.to_css(dest)?;
                dest.write_char(b')')
            }
            UnresolvedColor::LightDark { light, dark } => {
                if dest
                    .targets
                    .should_compile_same(css::compat::Feature::LightDark)
                {
                    dest.write_str("var(--buncss-light")?;
                    dest.delim(b',', false)?;
                    light.to_css(dest)?;
                    dest.write_char(b')')?;
                    dest.whitespace()?;
                    dest.write_str("var(--buncss-dark")?;
                    dest.delim(b',', false)?;
                    dark.to_css(dest)?;
                    return dest.write_char(b')');
                }

                dest.write_str("light-dark(")?;
                light.to_css(dest)?;
                dest.delim(b',', false)?;
                dark.to_css(dest)?;
                dest.write_char(b')')
            }
        }
    }

    fn parse(
        input: &mut Parser<'_, 'bump>,
        f: &[u8],
        options: &ParserOptions,
        depth: usize,
    ) -> Result<'bump, UnresolvedColor<'bump>> {
        use css_values::color::{
            ColorSyntax, ComponentParser, HSL, RgbComponents, SRGB, parse_hsl_hwb_components,
            parse_rgb_components,
        };
        let mut parser = ComponentParser::new(false);
        crate::match_ignore_ascii_case! { f, {
            b"rgb" => return input.parse_nested_block(|input2| {
                parser.parse_relative::<SRGB, UnresolvedColor, _>(input2, |i, p| {
                    let RgbComponents { r, g, b, syntax } = parse_rgb_components(i, p)?;
                    if syntax == ColorSyntax::Legacy {
                        return Err(i.new_custom_error(ParserError::invalid_value));
                    }
                    i.expect_delim(b'/')?;
                    let alpha = TokenListFns::parse(i, options, depth + 1)?;
                    Ok(UnresolvedColor::RGB { r, g, b, alpha })
                })
            }),
            b"hsl" => return input.parse_nested_block(|input2| {
                parser.parse_relative::<HSL, UnresolvedColor, _>(input2, |i, p| {
                    let (h, s, l, syntax) = parse_hsl_hwb_components(i, p, false)?;
                    if syntax == ColorSyntax::Legacy {
                        return Err(i.new_custom_error(ParserError::invalid_value));
                    }
                    i.expect_delim(b'/')?;
                    let alpha = TokenListFns::parse(i, options, depth + 1)?;
                    Ok(UnresolvedColor::HSL { h, s, l, alpha })
                })
            }),
            b"light-dark" => return input.parse_nested_block(|input2| {
                // light-dark() requires a top-level comma between its halves.
                // Check with a raw scan before parsing: buffering the first
                // half as a token list only to fail on the missing comma makes
                // the caller re-parse the arguments as a plain function, which
                // compounds exponentially when light-dark() calls are nested.
                let scan_start = input2.state();
                let mut found_comma = false;
                while let Ok(tok) = input2.next() {
                    if matches!(tok, Token::Comma) {
                        found_comma = true;
                        break;
                    }
                }
                input2.reset(&scan_start);
                if !found_comma {
                    return Err(input2.new_error(BasicParseErrorKind::end_of_input));
                }
                // `?` drops `light` automatically on the error path.
                let light = input2.parse_until_before(Delimiters::COMMA, |i| {
                    TokenListFns::parse(i, options, depth + 1)
                })?;
                input2.expect_comma()?;
                let dark = TokenListFns::parse(input2, options, depth + 1)?;
                Ok(UnresolvedColor::LightDark { light, dark })
            }),
            _ => {},
        }}
        Err(input.new_custom_error(ParserError::invalid_value))
    }

    fn light_dark_owned(
        light: UnresolvedColor<'bump>,
        dark: UnresolvedColor<'bump>,
    ) -> UnresolvedColor<'bump> {
        UnresolvedColor::LightDark {
            light: TokenList {
                v: vec![TokenOrValue::UnresolvedColor(light)],
            },
            dark: TokenList {
                v: vec![TokenOrValue::UnresolvedColor(dark)],
            },
        }
    }
}

// `ComponentParser::parse_relative` is generic over `C: LightDarkOwned` so the
// `from light-dark(...)` relative-color path can rebuild a `light-dark()` of
// whatever output type the caller is producing. The trait lives in
// `values::color` and we wire `UnresolvedColor` into it here.
impl css_values::color::LightDarkOwned for UnresolvedColor<'_> {
    #[inline]
    fn light_dark_owned(light: Self, dark: Self) -> Self {
        UnresolvedColor::light_dark_owned(light, dark)
    }
}

/// A CSS variable reference.
#[derive(CssEql, CssHash, DeepClone)]
pub struct Variable<'bump> {
    /// The variable name.
    pub name: DashedIdentReference<'bump>,
    /// A fallback value in case the variable is not defined.
    pub fallback: Option<TokenList<'bump>>,
}

impl<'bump> Variable<'bump> {
    // deinit(): body only freed owned `TokenList` field — handled by `Drop`.

    fn parse(
        input: &mut Parser<'_, 'bump>,
        options: &ParserOptions,
        depth: usize,
    ) -> Result<'bump, Self> {
        let name = ext::dashed_ident_ref_parse(input, options)?;

        let fallback = if input.try_parse(|i| i.expect_comma()).is_ok() {
            Some(TokenList::parse(input, options, depth)?)
        } else {
            None
        };

        Ok(Variable { name, fallback })
    }

    fn to_css(&self, dest: &mut Printer) -> PrintResult<()> {
        dest.write_str("var(")?;
        ext::dashed_ident_ref_to_css(&self.name, dest)?;
        if let Some(fallback) = &self.fallback {
            dest.delim(b',', false)?;
            fallback.to_css(dest)?;
        }
        dest.write_char(b')')
    }

    fn get_fallback(&self, bump: &'bump Arena, kind: ColorFallbackKind) -> Self {
        Variable {
            name: self.name,
            fallback: self
                .fallback
                .as_ref()
                .map(|fallback| fallback.get_fallback(bump, kind)),
        }
    }

    // eql / hash / deep_clone — provided by `#[derive(CssEql, CssHash, DeepClone)]`.
}

/// A CSS environment variable reference.
#[derive(CssEql, CssHash, DeepClone)]
pub struct EnvironmentVariable<'bump> {
    /// The environment variable name.
    pub name: EnvironmentVariableName<'bump>,
    /// Optional indices into the dimensions of the environment variable.
    /// TODO(zack): this could totally be a smallvec, why isn't it?
    pub(crate) indices: Vec<CSSInteger>,
    /// A fallback value in case the variable is not defined.
    pub fallback: Option<TokenList<'bump>>,
}

impl<'bump> EnvironmentVariable<'bump> {
    // deinit(): body only freed owned `Vec`/`TokenList` fields — handled by `Drop`.

    pub(crate) fn parse(
        input: &mut Parser<'_, 'bump>,
        options: &ParserOptions,
        depth: usize,
    ) -> Result<'bump, EnvironmentVariable<'bump>> {
        input.expect_function_matching(b"env")?;
        input.parse_nested_block(|i| EnvironmentVariable::parse_nested(i, options, depth))
    }

    fn parse_nested(
        input: &mut Parser<'_, 'bump>,
        options: &ParserOptions,
        depth: usize,
    ) -> Result<'bump, EnvironmentVariable<'bump>> {
        let name = EnvironmentVariableName::parse(input)?;
        let mut indices: Vec<i32> = Vec::new();
        while let Ok(idx) = input.try_parse(CSSIntegerFns::parse) {
            indices.push(idx);
        }

        let fallback = if input.try_parse(|i| i.expect_comma()).is_ok() {
            Some(TokenListFns::parse(input, options, depth + 1)?)
        } else {
            None
        };

        Ok(EnvironmentVariable {
            name,
            indices,
            fallback,
        })
    }

    pub(crate) fn to_css(&self, dest: &mut Printer) -> PrintResult<()> {
        dest.write_str("env(")?;
        self.name.to_css(dest)?;

        for index in self.indices.iter() {
            dest.write_char(b' ')?;
            css_parser::to_css::integer(*index, dest)?;
        }

        if let Some(fallback) = &self.fallback {
            dest.delim(b',', false)?;
            fallback.to_css(dest)?;
        }

        dest.write_char(b')')
    }

    fn get_fallback(&self, bump: &'bump Arena, kind: ColorFallbackKind) -> Self {
        EnvironmentVariable {
            name: self.name,
            indices: self.indices.clone(),
            fallback: self
                .fallback
                .as_ref()
                .map(|fallback| fallback.get_fallback(bump, kind)),
        }
    }

    // eql / hash / deep_clone — provided by `#[derive(CssEql, CssHash, DeepClone)]`.
}

/// A CSS environment variable name.
#[derive(Clone, Copy, CssEql, CssHash, DeepClone)]
pub enum EnvironmentVariableName<'bump> {
    /// A UA-defined environment variable.
    Ua(UAEnvironmentVariable),
    /// A custom author-defined environment variable.
    Custom(DashedIdentReference<'bump>),
    /// An unknown environment variable.
    Unknown(CustomIdent<'bump>),
}

impl<'bump> EnvironmentVariableName<'bump> {
    // eql / hash — provided by `#[derive(CssEql, CssHash)]`.

    fn parse(input: &mut Parser<'_, 'bump>) -> Result<'bump, EnvironmentVariableName<'bump>> {
        if let Ok(ua) = input.try_parse(UAEnvironmentVariable::parse) {
            return Ok(EnvironmentVariableName::Ua(ua));
        }

        if let Ok(dashed) =
            input.try_parse(|i| ext::dashed_ident_ref_parse(i, &ParserOptions::default(None)))
        {
            return Ok(EnvironmentVariableName::Custom(dashed));
        }

        let ident = CustomIdentFns::parse(input)?;
        Ok(EnvironmentVariableName::Unknown(ident))
    }

    fn to_css(&self, dest: &mut Printer) -> PrintResult<()> {
        match self {
            EnvironmentVariableName::Ua(ua) => ua.to_css(dest),
            EnvironmentVariableName::Custom(custom) => ext::dashed_ident_ref_to_css(custom, dest),
            EnvironmentVariableName::Unknown(unknown) => dest.serialize_identifier(unknown.v),
        }
    }
}

/// A UA-defined environment variable name.
// The `EnumProperty` impl below provides parse/to_css via a kebab-case match.
#[derive(Clone, Copy, PartialEq, Eq, strum::IntoStaticStr, CssHash)]
pub enum UAEnvironmentVariable {
    /// The safe area inset from the top of the viewport.
    #[strum(serialize = "safe-area-inset-top")]
    SafeAreaInsetTop,
    /// The safe area inset from the right of the viewport.
    #[strum(serialize = "safe-area-inset-right")]
    SafeAreaInsetRight,
    /// The safe area inset from the bottom of the viewport.
    #[strum(serialize = "safe-area-inset-bottom")]
    SafeAreaInsetBottom,
    /// The safe area inset from the left of the viewport.
    #[strum(serialize = "safe-area-inset-left")]
    SafeAreaInsetLeft,
    /// The viewport segment width.
    #[strum(serialize = "viewport-segment-width")]
    ViewportSegmentWidth,
    /// The viewport segment height.
    #[strum(serialize = "viewport-segment-height")]
    ViewportSegmentHeight,
    /// The viewport segment top position.
    #[strum(serialize = "viewport-segment-top")]
    ViewportSegmentTop,
    /// The viewport segment left position.
    #[strum(serialize = "viewport-segment-left")]
    ViewportSegmentLeft,
    /// The viewport segment bottom position.
    #[strum(serialize = "viewport-segment-bottom")]
    ViewportSegmentBottom,
    /// The viewport segment right position.
    #[strum(serialize = "viewport-segment-right")]
    ViewportSegmentRight,
}

// hash — via `#[derive(CssHash)]` (the derive emits UFCS, so no inherent shim needed).
impl UAEnvironmentVariable {
    #[inline]
    pub(crate) fn eql(self, other: Self) -> bool {
        self == other
    }
}

impl EnumProperty for UAEnvironmentVariable {
    fn from_ascii_case_insensitive(ident: &[u8]) -> Option<Self> {
        // TODO(perf): css.todo_stuff.match_ignore_ascii_case — replace the
        // linear scan with a length-gated match.
        use UAEnvironmentVariable::*;
        const TABLE: &[(&[u8], UAEnvironmentVariable)] = &[
            (b"safe-area-inset-top", SafeAreaInsetTop),
            (b"safe-area-inset-right", SafeAreaInsetRight),
            (b"safe-area-inset-bottom", SafeAreaInsetBottom),
            (b"safe-area-inset-left", SafeAreaInsetLeft),
            (b"viewport-segment-width", ViewportSegmentWidth),
            (b"viewport-segment-height", ViewportSegmentHeight),
            (b"viewport-segment-top", ViewportSegmentTop),
            (b"viewport-segment-left", ViewportSegmentLeft),
            (b"viewport-segment-bottom", ViewportSegmentBottom),
            (b"viewport-segment-right", ViewportSegmentRight),
        ];
        for (k, v) in TABLE {
            if strings::eql_case_insensitive_ascii_check_length(ident, k) {
                return Some(*v);
            }
        }
        None
    }
}

/// A custom CSS function.
#[derive(CssEql, CssHash, DeepClone)]
pub struct Function<'bump> {
    /// The function name.
    pub name: Ident<'bump>,
    /// The function arguments.
    pub(crate) arguments: TokenList<'bump>,
}

impl<'bump> Function<'bump> {
    // deinit(): body only freed owned `TokenList` field — handled by `Drop`.

    fn to_css(&self, dest: &mut Printer) -> PrintResult<()> {
        IdentFns::to_css(&self.name, dest)?;
        dest.write_char(b'(')?;
        self.arguments.to_css(dest)?;
        dest.write_char(b')')
    }

    // eql / hash / deep_clone — provided by `#[derive(CssEql, CssHash, DeepClone)]`.

    /// Whether this is a relative color, as `rgb(from ...)`. A browser that reads one reads every
    /// color space, so its origin needs no fallback.
    fn is_relative_color(&self) -> bool {
        matches!(
            self.arguments.v.first(),
            Some(TokenOrValue::Token(Token::Ident(ident)))
                if strings::eql_case_insensitive_ascii_check_length(ident, b"from")
        ) && strings::eql_any_case_insensitive_ascii(
            self.name.v,
            &[
                b"rgb", b"rgba", b"hsl", b"hsla", b"hwb", b"lab", b"lch", b"oklab", b"oklch",
                b"color",
            ],
        )
    }

    fn get_fallback(&self, bump: &'bump Arena, kind: ColorFallbackKind) -> Self {
        Function {
            name: self.name,
            arguments: self.arguments.get_fallback(bump, kind),
        }
    }
}

/// The source text of a number, percentage or dimension token.
#[derive(Clone, Copy, CssEql, CssHash, DeepClone)]
pub struct RawNumber<'bump>(&'bump [u8]);

impl RawNumber<'_> {
    fn to_css(self, dest: &mut Printer) -> PrintResult<()> {
        css_parser::serializer::serialize_source(self.0, dest)
    }
}

/// A raw CSS token, or a parsed value.
#[derive(CssEql, CssHash, DeepClone)]
pub enum TokenOrValue<'bump> {
    /// A token.
    Token(Token<'bump>),
    /// A parsed CSS color.
    Color(CssColor),
    /// A color with unresolved components.
    UnresolvedColor(UnresolvedColor<'bump>),
    /// A parsed CSS url.
    Url(Url<'bump>),
    /// A CSS variable reference.
    Var(Variable<'bump>),
    /// A CSS environment variable reference.
    Env(EnvironmentVariable<'bump>),
    /// A custom CSS function.
    Function(Function<'bump>),
    /// A length.
    Length(LengthValue),
    /// An angle.
    Angle(Angle),
    /// A time.
    Time(Time),
    /// A dashed ident.
    DashedIdent(DashedIdent<'bump>),
    /// An animation name.
    AnimationName(AnimationName<'bump>),
    /// A numeric token that prints as written. See `Parser::raw_number_text`.
    RawNumber(RawNumber<'bump>),
    /// Prints as written. See `Parser::non_ascii_text` and `Parser::bracketed_word`.
    Text(&'bump [u8]),
}

impl TokenOrValue<'_> {
    // eql / hash / deep_clone — provided by `#[derive(CssEql, CssHash, DeepClone)]`.

    // deinit(): all arms only freed owned fields — handled by `Drop`.

    fn is_whitespace(&self) -> bool {
        matches!(self, TokenOrValue::Token(Token::Whitespace(_)))
    }
}

// ─── Clone / Debug shims ───────────────────────────────────────────────────
// `selectors::parser::PseudoElement` / `PseudoClass` derive `Clone` over a
// `TokenList` payload, and `media_query::MediaFeatureValue` derives
// `Debug + Clone` over an `EnvironmentVariable` payload. The leaf value types
// (`Url`, `CustomIdent`, …) don't all `#[derive(Clone)]` yet, so hand-roll
// the structural clone here. Arena-slice payloads are
// `Copy`, and the only owning fields are `Vec<TokenOrValue>` / `Vec<i32>`.

impl Clone for TokenList<'_> {
    fn clone(&self) -> Self {
        TokenList { v: self.v.clone() }
    }
}

impl Clone for TokenOrValue<'_> {
    fn clone(&self) -> Self {
        match self {
            TokenOrValue::Token(t) => TokenOrValue::Token(*t),
            TokenOrValue::Color(c) => TokenOrValue::Color(c.clone()),
            TokenOrValue::UnresolvedColor(c) => TokenOrValue::UnresolvedColor(c.clone()),
            TokenOrValue::Url(u) => TokenOrValue::Url(u.clone()),
            TokenOrValue::Var(v) => TokenOrValue::Var(v.clone()),
            TokenOrValue::Env(e) => TokenOrValue::Env(e.clone()),
            TokenOrValue::Function(f) => TokenOrValue::Function(f.clone()),
            TokenOrValue::Length(v) => TokenOrValue::Length(*v),
            TokenOrValue::Angle(v) => TokenOrValue::Angle(*v),
            TokenOrValue::Time(v) => TokenOrValue::Time(*v),
            TokenOrValue::DashedIdent(v) => TokenOrValue::DashedIdent(*v),
            TokenOrValue::AnimationName(v) => TokenOrValue::AnimationName(*v),
            TokenOrValue::RawNumber(v) => TokenOrValue::RawNumber(*v),
            TokenOrValue::Text(v) => TokenOrValue::Text(v),
        }
    }
}

impl Clone for UnresolvedColor<'_> {
    fn clone(&self) -> Self {
        match self {
            UnresolvedColor::RGB { r, g, b, alpha } => UnresolvedColor::RGB {
                r: *r,
                g: *g,
                b: *b,
                alpha: alpha.clone(),
            },
            UnresolvedColor::HSL { h, s, l, alpha } => UnresolvedColor::HSL {
                h: *h,
                s: *s,
                l: *l,
                alpha: alpha.clone(),
            },
            UnresolvedColor::LightDark { light, dark } => UnresolvedColor::LightDark {
                light: light.clone(),
                dark: dark.clone(),
            },
        }
    }
}

impl Clone for Variable<'_> {
    fn clone(&self) -> Self {
        Variable {
            name: self.name,
            fallback: self.fallback.clone(),
        }
    }
}

impl Clone for EnvironmentVariable<'_> {
    fn clone(&self) -> Self {
        EnvironmentVariable {
            name: self.name,
            indices: self.indices.clone(),
            fallback: self.fallback.clone(),
        }
    }
}

impl Clone for Function<'_> {
    fn clone(&self) -> Self {
        Function {
            name: self.name,
            arguments: self.arguments.clone(),
        }
    }
}

impl core::fmt::Debug for EnvironmentVariable<'_> {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        // Minimal — `media_query::MediaFeatureValue` derives `Debug`.
        f.debug_struct("EnvironmentVariable")
            .field("indices", &self.indices)
            .finish_non_exhaustive()
    }
}

/// A known property with an unparsed value.
///
/// This type is used when the value of a known property could not
/// be parsed, e.g. in the case css `var()` references are encountered.
/// In this case, the raw tokens are stored instead.
pub struct UnparsedProperty<'bump> {
    /// The id of the property.
    pub(crate) property_id: css::properties::PropertyId<'bump>,
    /// The property value, stored as a raw token list.
    pub(crate) value: TokenList<'bump>,
}

impl<'bump> UnparsedProperty<'bump> {
    /// A browser drops a value that it cannot parse, and uses the declaration before it.
    pub(crate) fn is_always_valid(&self) -> bool {
        use css::css_properties::PropertyId;
        self.value.has_var_or_env()
            || self
                .value
                .is_any_keyword(&[b"initial", b"inherit", b"unset"])
            || (matches!(
                self.property_id,
                PropertyId::TextShadow | PropertyId::BoxShadow(_)
            ) && self.value.is_any_keyword(&[b"none"]))
    }

    pub(crate) fn parse(
        property_id: css::properties::PropertyId<'bump>,
        input: &mut Parser<'_, 'bump>,
        options: &ParserOptions,
    ) -> Result<'bump, UnparsedProperty<'bump>> {
        let value = input.parse_until_before(Delimiters::BANG | Delimiters::SEMICOLON, |i| {
            TokenList::parse(i, options, 0)
        })?;

        Ok(UnparsedProperty { property_id, value })
    }

    pub(crate) fn get_prefixed(
        &self,
        bump: &'bump Arena,
        targets: &css::targets::Targets,
        feature: css::prefixes::Feature,
    ) -> UnparsedProperty<'bump> {
        let mut clone = self.deep_clone(bump);
        let prefix = self.property_id.prefix();
        clone.property_id = clone
            .property_id
            .with_prefix(targets.prefixes(prefix.or_none(), feature));
        clone
    }

    /// Returns a new UnparsedProperty with the same value and the given property id.
    pub(crate) fn with_property_id(
        &self,
        bump: &'bump Arena,
        property_id: css::properties::PropertyId<'bump>,
    ) -> UnparsedProperty<'bump> {
        UnparsedProperty {
            property_id,
            value: self.value.deep_clone(bump),
        }
    }

    pub(crate) fn deep_clone(&self, bump: &'bump Arena) -> Self {
        UnparsedProperty {
            property_id: self.property_id.deep_clone(bump),
            value: self.value.deep_clone(bump),
        }
    }

    pub(crate) fn eql(&self, rhs: &Self) -> bool {
        self.property_id == rhs.property_id && self.value.eql(&rhs.value)
    }
}

/// A CSS custom property, representing any unknown property.
pub struct CustomProperty<'bump> {
    /// The name of the property.
    pub name: CustomPropertyName<'bump>,
    /// The property value, stored as a raw token list.
    pub(crate) value: TokenList<'bump>,
}

impl<'bump> CustomProperty<'bump> {
    pub(crate) fn parse(
        name: CustomPropertyName<'bump>,
        input: &mut Parser<'_, 'bump>,
        options: &ParserOptions,
    ) -> Result<'bump, CustomProperty<'bump>> {
        let value =
            input.parse_until_before(Delimiters::BANG | Delimiters::SEMICOLON, |i| match name {
                _ if name.is_apply() => i
                    .parse_with_flags(i.flags | ParserOpts::UNKNOWN_GRAMMAR, |i| {
                        TokenList::parse_custom_property_value(i, options)
                    }),
                CustomPropertyName::Custom(_) => TokenList::parse_custom_property_value(i, options),
                CustomPropertyName::Unknown(_) => TokenList::parse(i, options, 0),
            })?;

        Ok(CustomProperty { name, value })
    }

    pub(crate) fn value_to_css(&self, dest: &mut Printer) -> PrintResult<()> {
        dest.in_unknown_rule = self.name.is_apply();
        let result = self.value.to_css(dest);
        dest.in_unknown_rule = false;
        result
    }

    pub(crate) fn deep_clone(&self, bump: &'bump Arena) -> Self {
        CustomProperty {
            name: self.name.deep_clone(bump),
            value: self.value.deep_clone(bump),
        }
    }

    pub(crate) fn eql(&self, rhs: &Self) -> bool {
        self.name.eql(&rhs.name) && self.value.eql(&rhs.value)
    }
}

/// A CSS custom property name.
#[derive(Debug, Clone, Copy, CssEql, CssHash, DeepClone)]
pub enum CustomPropertyName<'bump> {
    /// An author-defined CSS custom property.
    Custom(DashedIdent<'bump>),
    /// An unknown CSS property.
    Unknown(Ident<'bump>),
}

impl<'bump> CustomPropertyName<'bump> {
    pub fn to_css(&self, dest: &mut Printer) -> PrintResult<()> {
        match self {
            CustomPropertyName::Custom(custom) => {
                // DashedIdent.toCss → dest.writeDashedIdent(ident),
                // which applies CSS-Modules dashed-ident renaming.
                dest.write_dashed_ident(custom)
            }
            CustomPropertyName::Unknown(unknown) => dest.serialize_identifier(unknown.v),
        }
    }

    pub(crate) fn from_str(name: &'bump [u8]) -> Self {
        match DashedIdent::new(name) {
            Some(custom) => CustomPropertyName::Custom(custom),
            None => CustomPropertyName::Unknown(Ident { v: name }),
        }
    }

    #[inline]
    pub(crate) fn as_str(&self) -> &'bump [u8] {
        match self {
            CustomPropertyName::Custom(custom) => custom.v,
            CustomPropertyName::Unknown(unknown) => unknown.v,
        }
    }

    /// How UnoCSS spells `@apply` as a declaration.
    fn is_apply(&self) -> bool {
        matches!(self.as_str(), b"--at-apply" | b"--uno-apply" | b"--uno")
    }

    // deep_clone / eql — provided by `#[derive(DeepClone, CssEql)]`.
}

fn try_parse_color_token(f: &[u8], state: &ParserState, input: &mut Parser) -> Option<CssColor> {
    if strings::eql_any_case_insensitive_ascii(
        f,
        &[
            b"rgb",
            b"rgba",
            b"hsl",
            b"hsla",
            b"hwb",
            b"lab",
            b"lch",
            b"oklab",
            b"oklch",
            b"color",
            b"color-mix",
            b"light-dark",
        ],
    ) {
        let s = input.state();
        input.reset(state);
        if let Ok(color) = CssColor::parse(input) {
            return Some(color);
        }
        input.reset(&s);
    }

    None
}
