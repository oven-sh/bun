//! JSON5 Token-Based Scanner/Parser
//!
//! Parses JSON5 text into Expr AST values. JSON5 is a superset of JSON
//! based on ECMAScript 5.1 that supports comments, trailing commas,
//! unquoted keys, single-quoted strings, hex numbers, Infinity, NaN, etc.
//!
//! Architecture: a scanner reads source bytes and produces typed tokens;
//! the parser only consumes tokens and never touches source/pos directly.
//!
//! Reference: https://spec.json5.org/

use bun_alloc::Arena as Bump;
use bun_core::StackCheck;
// `is_identifier_start/_part` landed in `bun_core::lexer`; route through there.
use bun_alloc::{ArenaVec as BumpVec, ArenaVecExt as _};
use bun_ast::{E, Expr, G};
use bun_ast::{Loc, Log, Source};
use bun_core::lexer as identifier;
use bun_core::strings;

pub struct JSON5Parser<'a> {
    source: &'a [u8],
    pos: usize,
    bump: &'a Bump,
    stack_check: StackCheck,
    token: Token<'a>,
    /// Set for [`SourceTokens`]: comments become tokens, and a string without escapes is a slice of the source.
    as_written: bool,
    /// [`SourceTokens::new`]
    is_jsonc: bool,
    /// [`SourceTokens::not_in_json`]
    not_in_json: Option<usize>,
    strings: Strings,
}

/// What a quoted string of the text becomes.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Strings {
    /// A copy that has its escapes decoded.
    Copied,
    /// The same, and a slice of the source if it has no escapes: with `as_written`.
    AsWritten,
    /// What a UTF-8 decoder reads in it, with its escapes decoded: [`JSON5Parser::parse_import`] of a file that is
    /// not UTF-8.
    Decoded,
}

struct Token<'a> {
    loc: Loc,
    data: TokenData<'a>,
}

enum TokenData<'a> {
    Eof,
    // Structural
    LeftBrace,
    RightBrace,
    LeftBracket,
    RightBracket,
    Colon,
    Comma,
    // Values
    String(&'a [u8]),
    Number(f64),
    Boolean(bool),
    Null,
    // Identifiers (for unquoted keys that aren't keywords)
    Identifier(&'a [u8]),
    // Only with `as_written`
    LineComment,
    BlockComment,
}

impl<'a> TokenData<'a> {
    fn can_start_value(&self) -> bool {
        match self {
            TokenData::String(_)
            | TokenData::Number(_)
            | TokenData::Boolean(_)
            | TokenData::Identifier(_)
            | TokenData::Null
            | TokenData::LeftBrace
            | TokenData::LeftBracket => true,
            TokenData::Eof
            | TokenData::RightBrace
            | TokenData::RightBracket
            | TokenData::Colon
            | TokenData::Comma
            | TokenData::LineComment
            | TokenData::BlockComment => false,
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum SourceTokenKind {
    LeftBrace,
    RightBrace,
    LeftBracket,
    RightBracket,
    Colon,
    Comma,
    String,
    /// Includes the sign. `Infinity` and `NaN` without a sign are identifiers.
    Number,
    Boolean,
    Null,
    Identifier,
    LineComment,
    BlockComment,
}

#[derive(Copy, Clone, Debug)]
pub struct SourceToken<'a> {
    pub kind: SourceTokenKind,
    pub start: usize,
    pub end: usize,
    /// The value of a string or an identifier, with its escapes resolved. Empty for the other kinds.
    pub value: &'a [u8],
}

/// Iterates over the tokens and comments of a text, for callers that need the document as written. These are the same
/// tokens that [`JSON5Parser::parse`] reads. It doesn't check that they come in a valid order.
pub struct SourceTokens<'a>(JSON5Parser<'a>);

impl<'a> SourceTokens<'a> {
    /// With `is_jsonc`, only `\n` and `\r` end a `//` comment, as in Microsoft's `jsonc-parser`. In JSON5, U+2028 and
    /// U+2029 end one too. Returns `None` if the text is too long.
    pub fn new(text: &'a [u8], bump: &'a Bump, is_jsonc: bool) -> Option<SourceTokens<'a>> {
        i32::try_from(text.len()).ok()?;
        Some(SourceTokens(JSON5Parser {
            source: text,
            pos: 0,
            bump,
            stack_check: StackCheck::init(),
            token: Token {
                loc: Loc::default(),
                data: TokenData::Eof,
            },
            as_written: true,
            is_jsonc,
            not_in_json: None,
            strings: Strings::AsWritten,
        }))
    }

    /// The offset of the first character, in the last token or in the whitespace before it, that JSON doesn't allow
    /// there and that the token's kind doesn't reveal. That's whitespace other than a space, a tab or a line break, or
    /// a control character in a string.
    pub fn not_in_json(&self) -> Option<usize> {
        self.0.not_in_json
    }

    /// Returns `Ok(None)` at the end of the text, and `Err` if there's no valid token at this position.
    pub fn next(&mut self) -> Result<Option<SourceToken<'a>>, Error> {
        self.0.not_in_json = None;
        if let Err(error) = self.0.scan() {
            return Err(JSON5Parser::to_error(error, &self.0));
        }
        let (kind, value): (_, &[u8]) = match self.0.token.data {
            TokenData::Eof => return Ok(None),
            TokenData::LeftBrace => (SourceTokenKind::LeftBrace, b""),
            TokenData::RightBrace => (SourceTokenKind::RightBrace, b""),
            TokenData::LeftBracket => (SourceTokenKind::LeftBracket, b""),
            TokenData::RightBracket => (SourceTokenKind::RightBracket, b""),
            TokenData::Colon => (SourceTokenKind::Colon, b""),
            TokenData::Comma => (SourceTokenKind::Comma, b""),
            TokenData::String(value) => (SourceTokenKind::String, value),
            TokenData::Number(_) => (SourceTokenKind::Number, b""),
            TokenData::Boolean(_) => (SourceTokenKind::Boolean, b""),
            TokenData::Null => (SourceTokenKind::Null, b""),
            TokenData::Identifier(value) => (SourceTokenKind::Identifier, value),
            TokenData::LineComment => (SourceTokenKind::LineComment, b""),
            TokenData::BlockComment => (SourceTokenKind::BlockComment, b""),
        };
        Ok(Some(SourceToken {
            kind,
            start: self.0.token.loc.to_usize(),
            end: self.0.pos,
            value,
        }))
    }
}

#[derive(Copy, Clone, PartialEq, Eq, strum::IntoStaticStr, Debug)]
pub enum ParseError {
    OutOfMemory,
    UnexpectedCharacter,
    UnexpectedToken,
    UnexpectedEof,
    UnterminatedString,
    UnterminatedComment,
    UnterminatedObject,
    UnterminatedArray,
    UnterminatedEscape,
    InvalidNumber,
    LeadingZeros,
    InvalidHexNumber,
    InvalidHexEscape,
    InvalidUnicodeEscape,
    OctalEscape,
    ExpectedColon,
    ExpectedComma,
    ExpectedClosingBrace,
    ExpectedClosingBracket,
    InvalidIdentifier,
    TrailingData,
    StackOverflow,
}

bun_core::impl_tag_error!(ParseError);

bun_core::oom_from_alloc!(ParseError);

#[derive(Clone, Copy)]
pub enum Error {
    Oom,
    StackOverflow,
    UnexpectedCharacter { pos: usize },
    UnexpectedToken { pos: usize },
    UnexpectedEof { pos: usize },
    UnterminatedString { pos: usize },
    UnterminatedComment { pos: usize },
    UnterminatedObject { pos: usize },
    UnterminatedArray { pos: usize },
    UnterminatedEscape { pos: usize },
    InvalidNumber { pos: usize },
    LeadingZeros { pos: usize },
    InvalidHexNumber { pos: usize },
    InvalidHexEscape { pos: usize },
    InvalidUnicodeEscape { pos: usize },
    OctalEscape { pos: usize },
    ExpectedColon { pos: usize },
    ExpectedComma { pos: usize },
    ExpectedClosingBrace { pos: usize },
    ExpectedClosingBracket { pos: usize },
    InvalidIdentifier { pos: usize },
    TrailingData { pos: usize },
}

#[derive(Copy, Clone, PartialEq, Eq, strum::IntoStaticStr, Debug)]
pub enum AddToLogError {
    OutOfMemory,
    StackOverflow,
}
bun_core::impl_tag_error!(AddToLogError);

impl Error {
    /// The error's offset in the text and its message. Returns `None` for an error that isn't about the text.
    pub fn describe(&self) -> Option<(usize, &'static [u8])> {
        let pos = match *self {
            Error::Oom | Error::StackOverflow => return None,
            Error::UnexpectedCharacter { pos }
            | Error::UnexpectedToken { pos }
            | Error::UnexpectedEof { pos }
            | Error::UnterminatedString { pos }
            | Error::UnterminatedComment { pos }
            | Error::UnterminatedObject { pos }
            | Error::UnterminatedArray { pos }
            | Error::UnterminatedEscape { pos }
            | Error::InvalidNumber { pos }
            | Error::LeadingZeros { pos }
            | Error::InvalidHexNumber { pos }
            | Error::InvalidHexEscape { pos }
            | Error::InvalidUnicodeEscape { pos }
            | Error::OctalEscape { pos }
            | Error::ExpectedColon { pos }
            | Error::ExpectedComma { pos }
            | Error::ExpectedClosingBrace { pos }
            | Error::ExpectedClosingBracket { pos }
            | Error::InvalidIdentifier { pos }
            | Error::TrailingData { pos } => pos,
        };
        let msg: &'static [u8] = match *self {
            Error::Oom | Error::StackOverflow => return None,
            Error::UnexpectedCharacter { .. } => b"Unexpected character",
            Error::UnexpectedToken { .. } => b"Unexpected token",
            Error::UnexpectedEof { .. } => b"Unexpected end of input",
            Error::UnterminatedString { .. } => b"Unterminated string",
            Error::UnterminatedComment { .. } => b"Unterminated multi-line comment",
            Error::UnterminatedObject { .. } => b"Unterminated object",
            Error::UnterminatedArray { .. } => b"Unterminated array",
            Error::UnterminatedEscape { .. } => b"Unexpected end of input in escape sequence",
            Error::InvalidNumber { .. } => b"Invalid number",
            Error::LeadingZeros { .. } => b"Leading zeros are not allowed in JSON5",
            Error::InvalidHexNumber { .. } => b"Invalid hex number",
            Error::InvalidHexEscape { .. } => b"Invalid hex escape",
            Error::InvalidUnicodeEscape { .. } => b"Invalid unicode escape: expected 4 hex digits",
            Error::OctalEscape { .. } => b"Octal escape sequences are not allowed in JSON5",
            Error::ExpectedColon { .. } => b"Expected ':' after object key",
            Error::ExpectedComma { .. } => b"Expected ','",
            Error::ExpectedClosingBrace { .. } => b"Expected '}'",
            Error::ExpectedClosingBracket { .. } => b"Expected ']'",
            Error::InvalidIdentifier { .. } => b"Invalid identifier start character",
            Error::TrailingData { .. } => b"Unexpected token after JSON5 value",
        };
        Some((pos, msg))
    }

    pub(crate) fn add_to_log(&self, source: &Source, log: &Log) -> Result<(), AddToLogError> {
        let Some((pos, msg)) = self.describe() else {
            return Err(match self {
                Error::Oom => AddToLogError::OutOfMemory,
                _ => AddToLogError::StackOverflow,
            });
        };
        let loc = Loc {
            start: i32::try_from(pos).expect("int cast"),
        };
        log.add_error(Some(source), loc, msg);
        Ok(())
    }
}

#[derive(Copy, Clone, PartialEq, Eq, strum::IntoStaticStr, Debug)]
pub enum ExternalError {
    OutOfMemory,
    SyntaxError,
    StackOverflow,
}
bun_core::impl_tag_error!(ExternalError);

/// The parser already logged the error, like every other `SyntaxError`.
impl From<bun_ast::SourceTooLarge> for ExternalError {
    fn from(_: bun_ast::SourceTooLarge) -> Self {
        ExternalError::SyntaxError
    }
}

impl From<ExternalError> for crate::Error {
    fn from(e: ExternalError) -> Self {
        match e {
            ExternalError::OutOfMemory => crate::Error::Alloc(bun_alloc::AllocError),
            ExternalError::SyntaxError => crate::Error::SyntaxError,
            ExternalError::StackOverflow => crate::Error::StackOverflow,
        }
    }
}

impl<'a> JSON5Parser<'a> {
    fn to_error(err: ParseError, parser: &JSON5Parser<'_>) -> Error {
        let token_pos = parser.token.loc.to_usize();
        let scan_pos = parser.pos;
        match err {
            ParseError::OutOfMemory => Error::Oom,
            ParseError::StackOverflow => Error::StackOverflow,
            // Scanner errors use scan position
            ParseError::UnexpectedCharacter => Error::UnexpectedCharacter { pos: scan_pos },
            ParseError::UnterminatedString => Error::UnterminatedString { pos: scan_pos },
            ParseError::UnterminatedComment => Error::UnterminatedComment { pos: scan_pos },
            ParseError::UnterminatedEscape => Error::UnterminatedEscape { pos: scan_pos },
            ParseError::InvalidNumber => Error::InvalidNumber { pos: scan_pos },
            ParseError::LeadingZeros => Error::LeadingZeros { pos: scan_pos },
            ParseError::InvalidHexNumber => Error::InvalidHexNumber { pos: scan_pos },
            ParseError::InvalidHexEscape => Error::InvalidHexEscape { pos: scan_pos },
            ParseError::InvalidUnicodeEscape => Error::InvalidUnicodeEscape { pos: scan_pos },
            ParseError::OctalEscape => Error::OctalEscape { pos: scan_pos },
            ParseError::InvalidIdentifier => Error::InvalidIdentifier { pos: scan_pos },
            // Parser errors use token position
            ParseError::UnexpectedToken => Error::UnexpectedToken { pos: token_pos },
            ParseError::UnexpectedEof => {
                if matches!(parser.token.data, TokenData::Eof) {
                    Error::UnexpectedEof { pos: token_pos }
                } else {
                    Error::UnexpectedToken { pos: token_pos }
                }
            }
            ParseError::TrailingData => Error::TrailingData { pos: token_pos },
            ParseError::ExpectedColon => Error::ExpectedColon { pos: token_pos },
            ParseError::UnterminatedObject => Error::UnterminatedObject { pos: token_pos },
            ParseError::ExpectedComma => Error::ExpectedComma { pos: token_pos },
            ParseError::ExpectedClosingBrace => Error::ExpectedClosingBrace { pos: token_pos },
            ParseError::UnterminatedArray => Error::UnterminatedArray { pos: token_pos },
            ParseError::ExpectedClosingBracket => Error::ExpectedClosingBracket { pos: token_pos },
        }
    }

    pub fn parse(source: &'a Source<'a>, log: &Log, bump: &'a Bump) -> Result<Expr, ExternalError> {
        Self::parse_with(source, log, bump, Strings::Copied)
    }

    /// [`JSON5Parser::parse`] for a file that a program imports. A quoted string is then what a parser has for the
    /// text of the file, where a UTF-8 decoder puts U+FFFD for bytes that are not UTF-8.
    pub fn parse_import(
        source: &'a Source<'a>,
        log: &Log,
        bump: &'a Bump,
    ) -> Result<Expr, ExternalError> {
        let strings = match strings::is_valid_utf8(&source.contents) {
            true => Strings::Copied,
            false => Strings::Decoded,
        };
        Self::parse_with(source, log, bump, strings)
    }

    fn parse_with(
        source: &'a Source<'a>,
        log: &Log,
        bump: &'a Bump,
        strings: Strings,
    ) -> Result<Expr, ExternalError> {
        source.check_parseable_len(log, "JSON5 document")?;
        let mut parser = JSON5Parser {
            source: source.contents.as_ref(),
            pos: 0,
            bump,
            stack_check: StackCheck::init(),
            token: Token {
                loc: Loc::default(),
                data: TokenData::Eof,
            },
            as_written: false,
            is_jsonc: false,
            not_in_json: None,
            strings,
        };
        match parser.parse_root() {
            Ok(result) => Ok(result),
            Err(err) => {
                let e = Self::to_error(err, &parser);
                e.add_to_log(source, log).map_err(|e| match e {
                    AddToLogError::OutOfMemory => ExternalError::OutOfMemory,
                    AddToLogError::StackOverflow => ExternalError::StackOverflow,
                })?;
                Err(ExternalError::SyntaxError)
            }
        }
    }

    // ── Scanner ──

    /// Returns the byte at the current position, or 0 if at EOF.
    /// All source access in scan() goes through this to avoid bounds checks.
    fn peek(&self) -> u8 {
        if self.pos < self.source.len() {
            return self.source[self.pos];
        }
        0
    }

    fn scan(&mut self) -> Result<(), ParseError> {
        self.token.data = 'next: loop {
            match self.peek() {
                0 => {
                    if self.pos < self.source.len() {
                        return Err(ParseError::UnexpectedCharacter);
                    }
                    self.token.loc = Loc {
                        start: i32::try_from(self.pos).expect("int cast"),
                    };
                    break 'next TokenData::Eof;
                }
                // Whitespace — skip without setting loc
                0x0B | 0x0C => {
                    self.not_in_json = self.not_in_json.or(Some(self.pos));
                    self.pos += 1;
                    continue 'next;
                }
                b'\t' | b'\n' | b'\r' | b' ' => {
                    self.pos += 1;
                    while let Some(b' ' | b'\n' | b'\t' | b'\r') = self.source.get(self.pos) {
                        self.pos += 1;
                    }
                    continue 'next;
                }
                // Structural
                b'{' => {
                    self.token.loc = Loc {
                        start: i32::try_from(self.pos).expect("int cast"),
                    };
                    self.pos += 1;
                    break 'next TokenData::LeftBrace;
                }
                b'}' => {
                    self.token.loc = Loc {
                        start: i32::try_from(self.pos).expect("int cast"),
                    };
                    self.pos += 1;
                    break 'next TokenData::RightBrace;
                }
                b'[' => {
                    self.token.loc = Loc {
                        start: i32::try_from(self.pos).expect("int cast"),
                    };
                    self.pos += 1;
                    break 'next TokenData::LeftBracket;
                }
                b']' => {
                    self.token.loc = Loc {
                        start: i32::try_from(self.pos).expect("int cast"),
                    };
                    self.pos += 1;
                    break 'next TokenData::RightBracket;
                }
                b':' => {
                    self.token.loc = Loc {
                        start: i32::try_from(self.pos).expect("int cast"),
                    };
                    self.pos += 1;
                    break 'next TokenData::Colon;
                }
                b',' => {
                    self.token.loc = Loc {
                        start: i32::try_from(self.pos).expect("int cast"),
                    };
                    self.pos += 1;
                    break 'next TokenData::Comma;
                }
                b'+' => {
                    self.token.loc = Loc {
                        start: i32::try_from(self.pos).expect("int cast"),
                    };
                    self.pos += 1;
                    break 'next TokenData::Number(self.scan_signed_value(false)?);
                }
                b'-' => {
                    self.token.loc = Loc {
                        start: i32::try_from(self.pos).expect("int cast"),
                    };
                    self.pos += 1;
                    break 'next TokenData::Number(self.scan_signed_value(true)?);
                }
                // Strings
                b'"' | b'\'' => {
                    self.token.loc = Loc {
                        start: i32::try_from(self.pos).expect("int cast"),
                    };
                    break 'next TokenData::String(self.scan_string()?);
                }
                // Numbers
                b'0'..=b'9' | b'.' => {
                    self.token.loc = Loc {
                        start: i32::try_from(self.pos).expect("int cast"),
                    };
                    break 'next TokenData::Number(self.scan_number()?);
                }
                // Comments — skipped, unless `as_written` makes them tokens
                b'/' => {
                    let n = if self.pos + 1 < self.source.len() {
                        self.source[self.pos + 1]
                    } else {
                        0
                    };
                    if self.as_written {
                        self.token.loc = Loc {
                            start: i32::try_from(self.pos).expect("int cast"),
                        };
                    }
                    if n == b'/' {
                        self.pos += 2;
                        self.skip_to_end_of_line();
                        if self.as_written {
                            break 'next TokenData::LineComment;
                        }
                        continue 'next;
                    } else if n == b'*' {
                        self.pos += 2;
                        self.skip_block_comment()?;
                        if self.as_written {
                            break 'next TokenData::BlockComment;
                        }
                        continue 'next;
                    }
                    return Err(ParseError::UnexpectedCharacter);
                }
                c => {
                    if c == b't' {
                        self.token.loc = Loc {
                            start: i32::try_from(self.pos).expect("int cast"),
                        };
                        break 'next if self.scan_keyword(b"true") {
                            TokenData::Boolean(true)
                        } else {
                            TokenData::Identifier(self.scan_identifier()?)
                        };
                    } else if c == b'f' {
                        self.token.loc = Loc {
                            start: i32::try_from(self.pos).expect("int cast"),
                        };
                        break 'next if self.scan_keyword(b"false") {
                            TokenData::Boolean(false)
                        } else {
                            TokenData::Identifier(self.scan_identifier()?)
                        };
                    } else if c == b'n' {
                        self.token.loc = Loc {
                            start: i32::try_from(self.pos).expect("int cast"),
                        };
                        break 'next if self.scan_keyword(b"null") {
                            TokenData::Null
                        } else {
                            TokenData::Identifier(self.scan_identifier()?)
                        };
                    } else if (c >= b'a' && c <= b'z')
                        || (c >= b'A' && c <= b'Z')
                        || c == b'_'
                        || c == b'$'
                        || c == b'\\'
                    {
                        self.token.loc = Loc {
                            start: i32::try_from(self.pos).expect("int cast"),
                        };
                        break 'next TokenData::Identifier(self.scan_identifier()?);
                    } else if c >= 0x80 {
                        // Multi-byte: check whitespace first, then identifier
                        let mb = self.multi_byte_whitespace();
                        if mb > 0 {
                            self.not_in_json = self.not_in_json.or(Some(self.pos));
                            self.pos += usize::from(mb);
                            continue 'next;
                        }
                        self.token.loc = Loc {
                            start: i32::try_from(self.pos).expect("int cast"),
                        };
                        let Some(cp) = self.read_codepoint() else {
                            return Err(ParseError::UnexpectedCharacter);
                        };
                        if identifier::is_identifier_start(cp.cp as u32) {
                            break 'next TokenData::Identifier(self.scan_identifier()?);
                        } else {
                            return Err(ParseError::UnexpectedCharacter);
                        }
                    } else {
                        return Err(ParseError::UnexpectedCharacter);
                    }
                }
            }
        };
        Ok(())
    }

    fn scan_keyword(&mut self, keyword: &'static [u8]) -> bool {
        if self.pos + keyword.len() > self.source.len() {
            return false;
        }
        if &self.source[self.pos..][..keyword.len()] != keyword {
            return false;
        }
        // Check word boundary
        if self.pos + keyword.len() < self.source.len() {
            let next = self.source[self.pos + keyword.len()];
            if is_ident_continue_ascii(next) || next == b'\\' || next >= 0x80 {
                return false;
            }
        }
        self.pos += keyword.len();
        true
    }

    fn scan_signed_value(&mut self, is_negative: bool) -> Result<f64, ParseError> {
        match self.peek() {
            b'0'..=b'9' | b'.' => {
                let n = self.scan_number()?;
                Ok(if is_negative { -n } else { n })
            }
            b'I' => {
                if self.scan_keyword(b"Infinity") {
                    return Ok(if is_negative {
                        f64::NEG_INFINITY
                    } else {
                        f64::INFINITY
                    });
                }
                Err(ParseError::UnexpectedCharacter)
            }
            b'N' => {
                if self.scan_keyword(b"NaN") {
                    let nan = f64::NAN;
                    return Ok(if is_negative { -nan } else { nan });
                }
                Err(ParseError::UnexpectedCharacter)
            }
            0 => Err(ParseError::UnexpectedEof),
            _ => Err(ParseError::UnexpectedCharacter),
        }
    }

    // ── Parser ──

    fn parse_root(&mut self) -> Result<Expr, ParseError> {
        self.scan()?;
        let result = self.parse_value()?;
        if !matches!(self.token.data, TokenData::Eof) {
            return Err(ParseError::TrailingData);
        }
        Ok(result)
    }

    fn parse_value(&mut self) -> Result<Expr, ParseError> {
        if !self.stack_check.is_safe_to_recurse() {
            return Err(ParseError::StackOverflow);
        }

        let loc = self.token.loc;

        match self.token.data {
            TokenData::LeftBrace => self.parse_object(),
            TokenData::LeftBracket => self.parse_array(),
            TokenData::String(s) => {
                self.scan()?;
                Ok(Expr::init(E::String::init(s), loc))
            }
            TokenData::Number(n) => {
                self.scan()?;
                Ok(Expr::init(E::Number::new(n), loc))
            }
            TokenData::Boolean(b) => {
                self.scan()?;
                Ok(Expr::init(E::Boolean { value: b }, loc))
            }
            TokenData::Null => {
                self.scan()?;
                Ok(Expr::init(E::Null {}, loc))
            }
            TokenData::Identifier(s) => {
                if s == b"NaN" {
                    self.scan()?;
                    return Ok(Expr::init(E::Number::new(f64::NAN), loc));
                } else if s == b"Infinity" {
                    self.scan()?;
                    return Ok(Expr::init(E::Number::new(f64::INFINITY), loc));
                }
                Err(ParseError::UnexpectedToken)
            }
            TokenData::Eof => Err(ParseError::UnexpectedEof),
            _ => Err(ParseError::UnexpectedToken),
        }
    }

    fn parse_object(&mut self) -> Result<Expr, ParseError> {
        let loc = self.token.loc;
        self.scan()?; // advance past '{'

        let mut properties: Vec<G::Property> = Vec::new();

        while !matches!(self.token.data, TokenData::RightBrace) {
            let key = self.parse_object_key()?;

            if !matches!(self.token.data, TokenData::Colon) {
                return Err(ParseError::ExpectedColon);
            }
            self.scan()?; // advance past ':'

            let value = self.parse_value()?;

            properties.push(G::Property {
                flags: E::own_key_property_flags(&key),
                key: Some(key),
                value: Some(value),
                ..Default::default()
            });

            match self.token.data {
                TokenData::Comma => self.scan()?,
                TokenData::RightBrace => {}
                TokenData::Eof => return Err(ParseError::UnterminatedObject),
                _ => {
                    return if self.token.data.can_start_value() {
                        Err(ParseError::ExpectedComma)
                    } else {
                        Err(ParseError::ExpectedClosingBrace)
                    };
                }
            }
        }

        self.scan()?; // advance past '}'
        Ok(Expr::init(
            E::Object {
                properties: bun_alloc::AstAlloc::vec_from_iter(properties),
                ..Default::default()
            },
            loc,
        ))
    }

    fn parse_object_key(&mut self) -> Result<Expr, ParseError> {
        let loc = self.token.loc;
        match self.token.data {
            TokenData::String(s) => {
                self.scan()?;
                Ok(Expr::init(E::String::init(s), loc))
            }
            TokenData::Identifier(s) => {
                self.scan()?;
                Ok(Expr::init(E::String::init(s), loc))
            }
            TokenData::Number(_) => Err(ParseError::InvalidIdentifier),
            TokenData::Boolean(b) => {
                self.scan()?;
                Ok(Expr::init(E::Boolean { value: b }, loc))
            }
            TokenData::Null => {
                self.scan()?;
                Ok(Expr::init(E::Null {}, loc))
            }
            TokenData::Eof => Err(ParseError::UnexpectedEof),
            _ => Err(ParseError::InvalidIdentifier),
        }
    }

    fn parse_array(&mut self) -> Result<Expr, ParseError> {
        let loc = self.token.loc;
        self.scan()?; // advance past '['

        let mut items: Vec<Expr> = Vec::new();

        while !matches!(self.token.data, TokenData::RightBracket) {
            let value = self.parse_value()?;
            items.push(value);

            match self.token.data {
                TokenData::Comma => self.scan()?,
                TokenData::RightBracket => {}
                TokenData::Eof => return Err(ParseError::UnterminatedArray),
                _ => {
                    return if self.token.data.can_start_value() {
                        Err(ParseError::ExpectedComma)
                    } else {
                        Err(ParseError::ExpectedClosingBracket)
                    };
                }
            }
        }

        self.scan()?; // advance past ']'
        Ok(Expr::init(
            E::Array {
                items: bun_alloc::AstAlloc::vec_from_iter(items),
                ..Default::default()
            },
            loc,
        ))
    }

    // ── Scan Helpers ──

    fn scan_string(&mut self) -> Result<&'a [u8], ParseError> {
        let source: &'a [u8] = self.source;
        let quote = source[self.pos];
        self.pos += 1; // skip opening quote

        let start = self.pos;
        let mut buf: BumpVec<'a, u8> = BumpVec::new_in(self.bump);
        // Everything except escape sequences is copied verbatim, a run at a time. This is the start of the run that
        // hasn't been copied yet.
        let mut uncopied = start;

        while let Some(&c) = source.get(self.pos) {
            if c == quote {
                let rest = &source[uncopied..self.pos];
                self.pos += 1;
                match self.strings {
                    Strings::Copied => {}
                    Strings::AsWritten if uncopied == start => return Ok(rest),
                    Strings::AsWritten => {}
                    Strings::Decoded => {
                        self.pos = start;
                        return self.scan_decoded_string(quote);
                    }
                }
                buf.extend_from_slice(rest);
                return Ok(buf.into_bump_slice());
            }

            match c {
                b'\\' => {
                    buf.extend_from_slice(&source[uncopied..self.pos]);
                    self.pos += 1;
                    self.parse_escape_sequence(&mut buf)?;
                    uncopied = self.pos;
                }
                // Line terminators are not allowed unescaped in strings. U+2028 and U+2029 are.
                b'\n' | b'\r' => return Err(ParseError::UnterminatedString),
                0x20..=0x7E => {
                    let rest = &source[self.pos + 1..];
                    self.pos += 1 + bun_highway::index_of_interesting_character_in_string_literal(
                        rest, quote,
                    )
                    .unwrap_or(rest.len());
                }
                _ => {
                    if c < 0x20 {
                        self.not_in_json = self.not_in_json.or(Some(self.pos));
                    }
                    self.pos += 1;
                }
            }
        }

        Err(ParseError::UnterminatedString)
    }

    /// The body of a string that [`Self::scan_string`] found valid, again from its start: each run between
    /// two escapes is what a UTF-8 decoder reads.
    #[cold]
    fn scan_decoded_string(&mut self, quote: u8) -> Result<&'a [u8], ParseError> {
        let source: &'a [u8] = self.source;
        let mut buf: BumpVec<'a, u8> = BumpVec::new_in(self.bump);
        let mut uncopied = self.pos;
        while let Some(&c) = source.get(self.pos) {
            if c != quote && c != b'\\' {
                self.pos += 1;
                continue;
            }
            buf.extend_from_slice(&strings::utf8_decoded(&source[uncopied..self.pos]));
            self.pos += 1;
            if c == quote {
                return Ok(buf.into_bump_slice());
            }
            // A character that is not ASCII and ends no line is itself. It starts the next run, to be
            // decoded whole.
            let escaped = source.get(self.pos).copied().unwrap_or(0);
            if escaped >= 0x80 && !crate::json_index::is_ls_ps(source, self.pos) {
                uncopied = self.pos;
                self.pos += 1;
                continue;
            }
            self.parse_escape_sequence(&mut buf)?;
            uncopied = self.pos;
        }
        Err(ParseError::UnterminatedString)
    }

    fn parse_escape_sequence(&mut self, buf: &mut BumpVec<'a, u8>) -> Result<(), ParseError> {
        if self.pos >= self.source.len() {
            return Err(ParseError::UnterminatedEscape);
        }

        let c = self.source[self.pos];
        self.pos += 1;

        match c {
            b'\'' => buf.push(b'\''),
            b'"' => buf.push(b'"'),
            b'\\' => buf.push(b'\\'),
            b'b' => buf.push(0x08),
            b'f' => buf.push(0x0C),
            b'n' => buf.push(b'\n'),
            b'r' => buf.push(b'\r'),
            b't' => buf.push(b'\t'),
            b'v' => buf.push(0x0B),
            b'0' => {
                // \0 null escape - must NOT be followed by a digit
                if self.pos < self.source.len() {
                    let next = self.source[self.pos];
                    if next >= b'0' && next <= b'9' {
                        return Err(ParseError::OctalEscape);
                    }
                }
                buf.push(0);
            }
            b'x' => {
                // \xHH hex escape (2 hex digits fit in 8 bits, cast is lossless)
                let value = self.read_hex_digits(2, ParseError::InvalidHexEscape)?;
                append_codepoint_to_utf8(buf, value as i32)?;
            }
            b'u' => {
                // \uHHHH unicode escape
                let cp = self.read_hex4()?;
                // Check for surrogate pair (read_hex4 returns 0..=0xFFFF, cast is lossless)
                if bun_core::strings::u16_is_lead(cp as u16) {
                    // High surrogate - expect \uDCxx low surrogate
                    if self.pos + 1 < self.source.len()
                        && self.source[self.pos] == b'\\'
                        && self.source[self.pos + 1] == b'u'
                    {
                        self.pos += 2;
                        let low = self.read_hex4()?;
                        if let Some(full) =
                            bun_core::strings::decode_surrogate_pair(cp as u16, low as u16)
                        {
                            append_codepoint_to_utf8(buf, full as i32)?;
                        } else {
                            // Invalid low surrogate - just encode both independently
                            append_codepoint_to_utf8(buf, cp)?;
                            append_codepoint_to_utf8(buf, low)?;
                        }
                    } else {
                        append_codepoint_to_utf8(buf, cp)?;
                    }
                } else {
                    append_codepoint_to_utf8(buf, cp)?;
                }
            }
            b'\r' => {
                // Line continuation: \CR or \CRLF
                if self.pos < self.source.len() && self.source[self.pos] == b'\n' {
                    self.pos += 1;
                }
            }
            b'\n' => {
                // Line continuation: \LF
            }
            b'1'..=b'9' => {
                return Err(ParseError::OctalEscape);
            }
            0xE2 => {
                // Check for U+2028/U+2029 line continuation
                if self.pos + 1 < self.source.len()
                    && self.source[self.pos] == 0x80
                    && (self.source[self.pos + 1] == 0xA8 || self.source[self.pos + 1] == 0xA9)
                {
                    // Line continuation with U+2028 or U+2029
                    self.pos += 2;
                } else {
                    // Identity escape for the byte 0xE2
                    buf.push(0xE2);
                }
            }
            _ => {
                // Identity escape
                buf.push(c);
            }
        }
        Ok(())
    }

    fn scan_number(&mut self) -> Result<f64, ParseError> {
        let start = self.pos;

        // Leading zero: check for hex prefix or invalid leading zeros
        if self.peek() == b'0' && self.pos + 1 < self.source.len() {
            match self.source[self.pos + 1] {
                b'x' | b'X' => return self.scan_hex_number(),
                b'0'..=b'9' => return Err(ParseError::LeadingZeros),
                _ => {}
            }
        }

        // Integer part
        let mut has_digits = false;
        while self.pos < self.source.len() {
            match self.source[self.pos] {
                b'0'..=b'9' => {
                    self.pos += 1;
                    has_digits = true;
                }
                _ => break,
            }
        }

        // Fractional part
        if self.peek() == b'.' {
            self.pos += 1;
            let mut has_frac_digits = false;
            while self.pos < self.source.len() {
                match self.source[self.pos] {
                    b'0'..=b'9' => {
                        self.pos += 1;
                        has_frac_digits = true;
                    }
                    _ => break,
                }
            }
            if !has_digits && !has_frac_digits {
                return Err(ParseError::InvalidNumber);
            }
            has_digits = true;
        }

        if !has_digits {
            return Err(ParseError::InvalidNumber);
        }

        // Exponent part
        match self.peek() {
            b'e' | b'E' => {
                self.pos += 1;
                match self.peek() {
                    b'+' | b'-' => self.pos += 1,
                    _ => {}
                }
                match self.peek() {
                    b'0'..=b'9' => self.pos += 1,
                    _ => return Err(ParseError::InvalidNumber),
                }
                while self.pos < self.source.len() {
                    match self.source[self.pos] {
                        b'0'..=b'9' => self.pos += 1,
                        _ => break,
                    }
                }
            }
            _ => {}
        }

        // Nothing reads the numeric value of a `SourceToken`.
        if self.as_written {
            return Ok(0.0);
        }
        bun_core::wtf::parse_double(&self.source[start..self.pos])
            .map_err(|_| ParseError::InvalidNumber)
    }

    fn scan_hex_number(&mut self) -> Result<f64, ParseError> {
        self.pos += 2; // skip '0x' or '0X'
        let hex_start = self.pos;

        while self.pos < self.source.len() && self.source[self.pos].is_ascii_hexdigit() {
            self.pos += 1;
        }

        if self.pos == hex_start {
            return Err(ParseError::InvalidHexNumber);
        }

        // Nothing reads the numeric value of a `SourceToken`.
        if self.as_written {
            return Ok(0.0);
        }
        // scanner pre-filters to is_ascii_hexdigit → `_`/sign unreachable
        let value = bun_core::fmt::parse_int::<u64>(&self.source[hex_start..self.pos], 16)
            .map_err(|_| ParseError::InvalidHexNumber)?;
        Ok(value as f64)
    }

    fn scan_identifier(&mut self) -> Result<&'a [u8], ParseError> {
        let mut buf: BumpVec<'a, u8> = BumpVec::new_in(self.bump);

        // Fast path: nearly every identifier is all ASCII and has no escapes.
        let source: &'a [u8] = self.source;
        let rest = &source[self.pos..];
        let plain = (rest.iter())
            .take_while(|c| is_ident_continue_ascii(**c))
            .count();
        if plain > 0
            && !rest[0].is_ascii_digit()
            && !matches!(rest.get(plain), Some(b'\\' | 0x80..))
        {
            self.pos += plain;
            if self.as_written {
                return Ok(&rest[..plain]);
            }
            buf.extend_from_slice(&rest[..plain]);
            return Ok(buf.into_bump_slice());
        }

        // First character must be IdentifierStart
        let Some(start_cp) = self.read_codepoint() else {
            return Err(ParseError::InvalidIdentifier);
        };

        if start_cp.cp == i32::from(b'\\') {
            // Unicode escape in identifier
            let escaped_cp = self.parse_identifier_unicode_escape()?;
            if !identifier::is_identifier_start(escaped_cp as u32) {
                return Err(ParseError::InvalidIdentifier);
            }
            append_codepoint_to_utf8(&mut buf, escaped_cp)?;
        } else if identifier::is_identifier_start(start_cp.cp as u32) {
            self.pos += usize::from(start_cp.len);
            append_codepoint_to_utf8(&mut buf, start_cp.cp)?;
        } else {
            return Err(ParseError::InvalidIdentifier);
        }

        // Continue characters
        while self.pos < self.source.len() {
            let Some(cont_cp) = self.read_codepoint() else {
                break;
            };

            if cont_cp.cp == i32::from(b'\\') {
                let escaped_cp = self.parse_identifier_unicode_escape()?;
                if !identifier::is_identifier_part(escaped_cp as u32) {
                    return Err(ParseError::InvalidIdentifier);
                }
                append_codepoint_to_utf8(&mut buf, escaped_cp)?;
            } else if identifier::is_identifier_part(cont_cp.cp as u32) {
                self.pos += usize::from(cont_cp.len);
                append_codepoint_to_utf8(&mut buf, cont_cp.cp)?;
            } else {
                break;
            }
        }

        Ok(buf.into_bump_slice())
    }

    fn parse_identifier_unicode_escape(&mut self) -> Result<i32, ParseError> {
        // We already consumed the '\', now expect 'u' + 4 hex digits
        self.pos += 1; // skip '\'
        if self.pos >= self.source.len() || self.source[self.pos] != b'u' {
            return Err(ParseError::InvalidUnicodeEscape);
        }
        self.pos += 1;
        self.read_hex4()
    }

    // ── Comment Helpers ──

    fn skip_to_end_of_line(&mut self) {
        while self.pos < self.source.len() {
            let cc = self.source[self.pos];
            if cc == b'\n' || cc == b'\r' {
                break;
            }
            // Check for U+2028/U+2029 line terminators
            if cc == 0xE2
                && !self.is_jsonc
                && self.pos + 2 < self.source.len()
                && self.source[self.pos + 1] == 0x80
                && (self.source[self.pos + 2] == 0xA8 || self.source[self.pos + 2] == 0xA9)
            {
                break;
            }
            self.pos += 1;
        }
    }

    fn skip_block_comment(&mut self) -> Result<(), ParseError> {
        while self.pos < self.source.len() {
            if self.source[self.pos] == b'*'
                && self.pos + 1 < self.source.len()
                && self.source[self.pos + 1] == b'/'
            {
                self.pos += 2;
                return Ok(());
            }
            self.pos += 1;
        }
        Err(ParseError::UnterminatedComment)
    }

    /// Check if the current position has a multi-byte whitespace character.
    /// Returns the number of bytes consumed, or 0 if not whitespace.
    fn multi_byte_whitespace(&self) -> u8 {
        if self.pos + 1 >= self.source.len() {
            return 0;
        }
        let b0 = self.source[self.pos];
        let b1 = self.source[self.pos + 1];

        // U+00A0 NBSP: C2 A0
        if b0 == 0xC2 && b1 == 0xA0 {
            return 2;
        }

        if self.pos + 2 >= self.source.len() {
            return 0;
        }
        let b2 = self.source[self.pos + 2];

        // U+FEFF BOM: EF BB BF
        if b0 == 0xEF && b1 == 0xBB && b2 == 0xBF {
            return 3;
        }

        // U+2028 LS: E2 80 A8
        // U+2029 PS: E2 80 A9
        if b0 == 0xE2 && b1 == 0x80 && (b2 == 0xA8 || b2 == 0xA9) {
            return 3;
        }

        // U+1680: E1 9A 80
        if b0 == 0xE1 && b1 == 0x9A && b2 == 0x80 {
            return 3;
        }

        // U+2000-U+200A: E2 80 80-8A
        if b0 == 0xE2 && b1 == 0x80 && b2 >= 0x80 && b2 <= 0x8A {
            return 3;
        }

        // U+202F: E2 80 AF
        if b0 == 0xE2 && b1 == 0x80 && b2 == 0xAF {
            return 3;
        }

        // U+205F: E2 81 9F
        if b0 == 0xE2 && b1 == 0x81 && b2 == 0x9F {
            return 3;
        }

        // U+3000: E3 80 80
        if b0 == 0xE3 && b1 == 0x80 && b2 == 0x80 {
            return 3;
        }

        0
    }

    // ── Helper Functions ──

    fn read_hex4(&mut self) -> Result<i32, ParseError> {
        // 4 hex digits fit in 16 bits, cast is lossless
        let v = self.read_hex_digits(4, ParseError::InvalidUnicodeEscape)?;
        Ok(v as i32)
    }

    /// Reads exactly `count` hex digits at `pos`. On failure `pos` is left on
    /// the first byte that is not a hex digit (or at EOF), so the reported
    /// error location points at the offending character.
    fn read_hex_digits(&mut self, count: usize, err: ParseError) -> Result<u32, ParseError> {
        let (value, consumed) = bun_core::fmt::parse_hex_prefix(&self.source[self.pos..], count);
        self.pos += consumed;
        if consumed < count {
            return Err(err);
        }
        Ok(value)
    }

    fn read_codepoint(&self) -> Option<Codepoint> {
        if self.pos >= self.source.len() {
            return None;
        }
        let first = self.source[self.pos];
        if first < 0x80 {
            return Some(Codepoint {
                cp: i32::from(first),
                len: 1,
            });
        }
        let seq_len = strings::wtf8_byte_sequence_length(first);
        if self.pos + usize::from(seq_len) > self.source.len() {
            return Some(Codepoint {
                cp: i32::from(first),
                len: 1,
            });
        }
        let seq_len_usize = usize::from(seq_len);
        let mut bytes = [0u8; 4];
        bytes[..seq_len_usize].copy_from_slice(&self.source[self.pos..self.pos + seq_len_usize]);
        let decoded = strings::decode_wtf8_rune_t(bytes, seq_len, -1i32);
        if decoded < 0 {
            return Some(Codepoint {
                cp: i32::from(first),
                len: 1,
            });
        }
        Some(Codepoint {
            cp: decoded,
            len: seq_len,
        })
    }
}

#[derive(Copy, Clone)]
struct Codepoint {
    cp: i32,
    len: u8,
}

fn append_codepoint_to_utf8(buf: &mut BumpVec<'_, u8>, cp: i32) -> Result<(), ParseError> {
    if cp < 0 || cp > 0x10FFFF {
        return Err(ParseError::InvalidUnicodeEscape);
    }
    let mut encoded = [0u8; 4];
    let len = strings::encode_wtf8_rune(&mut encoded, cp as u32);
    buf.extend_from_slice(&encoded[..len]);
    Ok(())
}

fn is_ident_continue_ascii(c: u8) -> bool {
    matches!(c, b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_' | b'$')
}
