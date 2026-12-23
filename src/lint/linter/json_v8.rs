//! `JSON.parse` as V8 implements it. ESLint quotes V8's error messages when it can't read an `/* eslint .. */` comment, and
//! rules ported from JavaScript read `package.json` and other files with it. Like V8, it has no limit on nesting.

use crate::options::Json;

/// `kMaxContextCharacters`
const CONTEXT: usize = 10;

#[derive(Copy, Clone, PartialEq, Eq)]
enum Token {
    String,
    Number,
    LBrace,
    RBrace,
    LBrack,
    RBrack,
    True,
    False,
    Null,
    Colon,
    Comma,
    Illegal,
    Eos,
}

struct Parser<'t> {
    text: &'t [u16],
    at: usize,
}

/// A container whose end the parser hasn't reached yet.
enum Open {
    Array(Vec<Json>),
    /// With the name of the property whose value comes next.
    Object(Vec<(Vec<u8>, Json)>, Vec<u8>),
}

/// The `SyntaxError` that `JSON.parse` throws.
#[derive(Clone, PartialEq, Eq, Debug, thiserror::Error)]
pub enum Error {
    #[error("Unexpected end of JSON input")]
    UnexpectedEnd,
    #[error("\"{0}\" is not valid JSON")]
    SpecialString(String),
    #[error("Unexpected token '{token}', {}\"{context}\"{} is not valid JSON", dots(*.is_cut_before), dots(*.is_cut_after))]
    UnexpectedToken {
        token: char,
        /// The text around it.
        context: String,
        is_cut_before: bool,
        is_cut_after: bool,
    },
    #[error("{reason} at position {position} (line {line} column {column})")]
    At {
        reason: Reason,
        position: usize,
        line: usize,
        column: usize,
    },
}

#[derive(Copy, Clone, PartialEq, Eq, Debug, thiserror::Error)]
pub enum Reason {
    #[error("Unexpected number in JSON")]
    UnexpectedNumber,
    #[error("Unexpected string in JSON")]
    UnexpectedString,
    #[error("No number after minus sign in JSON")]
    NoNumberAfterMinusSign,
    #[error("Unterminated fractional number in JSON")]
    UnterminatedFractionalNumber,
    #[error("Exponent part is missing a number in JSON")]
    ExponentPartMissingNumber,
    #[error("Unterminated string in JSON")]
    UnterminatedString,
    #[error("Bad Unicode escape in JSON")]
    BadUnicodeEscape,
    #[error("Bad escaped character in JSON")]
    BadEscapedCharacter,
    #[error("Bad control character in string literal in JSON")]
    BadControlCharacter,
    #[error("Expected ':' after property name in JSON")]
    ExpectedColon,
    #[error("Expected property name or '}}' in JSON")]
    ExpectedNameOrRBrace,
    #[error("Expected ',' or ']' after array element in JSON")]
    ExpectedCommaOrRBrack,
    #[error("Expected double-quoted property name in JSON")]
    ExpectedQuotedName,
    #[error("Expected ',' or '}}' after property value in JSON")]
    ExpectedCommaOrRBrace,
    #[error("Unexpected non-whitespace character after JSON")]
    TrailingCharacter,
}

fn dots(is_cut: bool) -> &'static str {
    if is_cut { "..." } else { "" }
}

type Parsed<T> = Result<T, Error>;

impl Parser<'_> {
    fn current(&self) -> Option<u16> {
        self.text.get(self.at).copied()
    }

    fn next(&mut self) -> Option<u16> {
        self.at += 1;
        self.current()
    }

    fn is_digit(c: Option<u16>) -> bool {
        c.is_some_and(|c| (0x30..=0x39).contains(&c))
    }

    fn skip_whitespace(&mut self) {
        while matches!(self.current(), Some(0x20 | 0x09 | 0x0A | 0x0D)) {
            self.at += 1;
        }
    }

    fn peek(&self) -> Token {
        let Some(c) = self.current() else {
            return Token::Eos;
        };
        match u8::try_from(c).unwrap_or(0) {
            b'"' => Token::String,
            b'-' | b'0'..=b'9' => Token::Number,
            b'{' => Token::LBrace,
            b'}' => Token::RBrace,
            b'[' => Token::LBrack,
            b']' => Token::RBrack,
            b't' => Token::True,
            b'f' => Token::False,
            b'n' => Token::Null,
            b':' => Token::Colon,
            b',' => Token::Comma,
            _ => Token::Illegal,
        }
    }

    fn error_at(&self, reason: Reason) -> Error {
        let at = self.at.min(self.text.len());
        let (mut line, mut line_start, mut i) = (1, 0, 0);
        while i < at {
            if self.text[i] == 0x0D && i + 1 < at && self.text[i + 1] == 0x0A {
                i += 1;
            }
            if matches!(self.text[i], 0x0D | 0x0A) {
                line += 1;
                line_start = i + 1;
            }
            i += 1;
        }
        Error::At {
            reason,
            position: at,
            line,
            column: 1 + at - line_start,
        }
    }

    /// `ReportUnexpectedToken` called without a custom message.
    fn unexpected(&self) -> Error {
        match self.peek() {
            Token::Eos => return Error::UnexpectedEnd,
            Token::Number => return self.error_at(Reason::UnexpectedNumber),
            Token::String => return self.error_at(Reason::UnexpectedString),
            _ => {}
        }
        let (at, len) = (self.at, self.text.len());
        // `IsSpecialString`
        let is = |special: &str| special.encode_utf16().eq(self.text.iter().copied());
        if ["NaN", "Infinity", "undefined", "[object Object]"]
            .into_iter()
            .any(is)
        {
            return Error::SpecialString(String::from_utf16_lossy(self.text));
        }
        let (is_cut_before, start, end, is_cut_after) = if len < CONTEXT * 2 + 1 {
            (false, 0, len, false)
        } else if at < CONTEXT {
            (false, 0, at + CONTEXT, true)
        } else if at < len - CONTEXT {
            (true, at - CONTEXT, at + CONTEXT, true)
        } else {
            (true, at - CONTEXT, len, false)
        };
        Error::UnexpectedToken {
            token: char::from_u32(self.text[at].into()).unwrap_or(char::REPLACEMENT_CHARACTER),
            context: String::from_utf16_lossy(&self.text[start..end]),
            is_cut_before,
            is_cut_after,
        }
    }

    fn check(&mut self, token: Token) -> bool {
        self.skip_whitespace();
        let found = self.peek() == token;
        self.at += usize::from(found);
        found
    }

    fn literal(&mut self, word: &[u8], value: Json) -> Parsed<Json> {
        for &expected in word {
            if self.current() != Some(u16::from(expected)) {
                return Err(self.unexpected());
            }
            self.at += 1;
        }
        Ok(value)
    }

    fn number(&mut self) -> Parsed<Json> {
        let start = self.at;
        let mut c = self.current();
        if c == Some(0x2D) {
            c = self.next();
        }
        if c == Some(0x30) {
            if Self::is_digit(self.next()) {
                return Err(self.error_at(Reason::UnexpectedNumber));
            }
        } else {
            let digits = self.at;
            while Self::is_digit(self.current()) {
                self.at += 1;
            }
            if digits == self.at {
                return Err(self.error_at(Reason::NoNumberAfterMinusSign));
            }
        }
        if self.current() == Some(0x2E) {
            if !Self::is_digit(self.next()) {
                return Err(self.error_at(Reason::UnterminatedFractionalNumber));
            }
            while Self::is_digit(self.current()) {
                self.at += 1;
            }
        }
        if matches!(self.current(), Some(0x45 | 0x65)) {
            let mut c = self.next();
            if matches!(c, Some(0x2B | 0x2D)) {
                c = self.next();
            }
            if !Self::is_digit(c) {
                return Err(self.error_at(Reason::ExponentPartMissingNumber));
            }
            while Self::is_digit(self.current()) {
                self.at += 1;
            }
        }
        let number_text: String = self.text[start..self.at]
            .iter()
            .map(|&c| c as u8 as char)
            .collect();
        Ok(Json::Number(number_text.parse().unwrap_or(f64::NAN)))
    }

    /// Starts after the opening quote.
    fn string(&mut self) -> Parsed<Vec<u8>> {
        let start = self.at;
        let is_plain = |c: u16| c >= 0x20 && c != 0x22 && c != 0x5C;
        while self.current().is_some_and(is_plain) {
            self.at += 1;
        }
        let plain = &self.text[start..self.at];
        if self.current() == Some(0x22) {
            self.at += 1;
            let mut out = Vec::with_capacity(plain.len());
            bun_core::strings::to_utf8_append_to_list(&mut out, plain);
            return Ok(out);
        }
        let mut units = plain.to_vec();
        loop {
            let Some(c) = self.current() else {
                return Err(self.error_at(Reason::UnterminatedString));
            };
            match c {
                0x22 => {
                    self.at += 1;
                    let mut out = Vec::with_capacity(units.len());
                    bun_core::strings::to_utf8_append_to_list(&mut out, &units);
                    return Ok(out);
                }
                0x5C => {
                    let Some(escaped) = self.next().and_then(|c| u8::try_from(c).ok()) else {
                        return Err(self.unexpected());
                    };
                    units.push(match Some(escaped) {
                        Some(c @ (b'"' | b'\\' | b'/')) => u16::from(c),
                        Some(b'b') => 0x08,
                        Some(b'f') => 0x0C,
                        Some(b'n') => 0x0A,
                        Some(b'r') => 0x0D,
                        Some(b't') => 0x09,
                        Some(b'u') => {
                            let mut value = 0;
                            for _ in 0..4 {
                                let digit = self
                                    .next()
                                    .and_then(|c| char::from_u32(u32::from(c))?.to_digit(16));
                                let Some(digit) = digit else {
                                    return Err(self.error_at(Reason::BadUnicodeEscape));
                                };
                                value = value * 16 + digit as u16;
                            }
                            value
                        }
                        _ => return Err(self.error_at(Reason::BadEscapedCharacter)),
                    });
                    self.at += 1;
                }
                0..0x20 => {
                    return Err(self.error_at(Reason::BadControlCharacter));
                }
                _ => {
                    units.push(c);
                    self.at += 1;
                }
            }
        }
    }

    /// Starts after a property name's opening quote. Reads the name and the colon after it.
    fn property_name(&mut self) -> Parsed<Vec<u8>> {
        let name = self.string()?;
        if !self.check(Token::Colon) {
            return Err(self.error_at(Reason::ExpectedColon));
        }
        Ok(name)
    }

    /// Like V8's `ParseJsonValue`, this keeps the enclosing containers in a list, so nesting uses heap instead of
    /// stack.
    fn value(&mut self) -> Parsed<Json> {
        let mut open: Vec<Open> = Vec::new();
        loop {
            self.skip_whitespace();
            let mut value = match self.peek() {
                Token::String => {
                    self.at += 1;
                    Json::String(self.string()?)
                }
                Token::Number => self.number()?,
                Token::True => self.literal(b"true", Json::Bool(true))?,
                Token::False => self.literal(b"false", Json::Bool(false))?,
                Token::Null => self.literal(b"null", Json::Null)?,
                Token::LBrace => {
                    self.at += 1;
                    if !self.check(Token::RBrace) {
                        if !self.check(Token::String) {
                            return Err(self.error_at(Reason::ExpectedNameOrRBrace));
                        }
                        let name = self.property_name()?;
                        open.push(Open::Object(Vec::new(), name));
                        continue;
                    }
                    Json::Object(Vec::new())
                }
                Token::LBrack => {
                    self.at += 1;
                    if !self.check(Token::RBrack) {
                        open.push(Open::Array(Vec::new()));
                        continue;
                    }
                    Json::Array(Vec::new())
                }
                Token::Colon
                | Token::Comma
                | Token::Illegal
                | Token::RBrace
                | Token::RBrack
                | Token::Eos => return Err(self.unexpected()),
            };
            // `value` goes into the innermost open container. If that closes it, the container is the next `value`.
            loop {
                match open.last_mut() {
                    None => return Ok(value),
                    Some(Open::Array(items)) => {
                        items.push(value);
                        if self.check(Token::Comma) {
                            break;
                        }
                        if !self.check(Token::RBrack) {
                            return Err(self.error_at(Reason::ExpectedCommaOrRBrack));
                        }
                        value = Json::Array(std::mem::take(items));
                    }
                    Some(Open::Object(entries, name)) => {
                        entries.push((std::mem::take(name), value));
                        if self.check(Token::Comma) {
                            if !self.check(Token::String) {
                                return Err(self.error_at(Reason::ExpectedQuotedName));
                            }
                            *name = self.property_name()?;
                            break;
                        }
                        if !self.check(Token::RBrace) {
                            return Err(self.error_at(Reason::ExpectedCommaOrRBrace));
                        }
                        value = Json::object(std::mem::take(entries));
                    }
                }
                open.pop();
            }
        }
    }
}

pub fn parse(text: &[u8]) -> Result<Json, Error> {
    let mut units: Vec<u16> = Vec::with_capacity(text.len());
    for chunk in text.utf8_chunks() {
        units.extend(chunk.valid().encode_utf16());
        if !chunk.invalid().is_empty() {
            units.push(0xFFFD);
        }
    }
    let mut parser = Parser {
        text: &units,
        at: 0,
    };
    let value = parser.value()?;
    match parser.check(Token::Eos) {
        true => Ok(value),
        false => Err(parser.error_at(Reason::TrailingCharacter)),
    }
}
