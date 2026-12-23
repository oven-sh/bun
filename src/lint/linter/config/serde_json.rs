//! oxlint's errors for a config file that isn't JSON. It strips the comments with `json-strip-comments` and parses the
//! rest with `serde_json`, so the messages and positions are theirs.

use bun_core::strings;

/// The output of `json_strip_comments::strip`: every byte of a comment becomes a space, except the line break that ends
/// one, and so does a comma before a `}` or a `]`. `None` if a `/` doesn't start a comment.
fn without_comments(text: &[u8]) -> Option<Vec<u8>> {
    enum State {
        Top,
        String,
        Escape,
        Slash,
        Block,
        /// After a `*` in a block comment.
        BlockEnd,
        Line,
    }
    let mut out = text.to_vec();
    let mut state = State::Top;
    // The last comma, if only whitespace and comments have followed it.
    let mut comma = None;
    for (at, &byte) in text.iter().enumerate() {
        let is_in_comment = !matches!(state, State::Top | State::String | State::Escape);
        state = match (state, byte) {
            (State::Top, b' ' | b'\t' | b'\n' | b'\r') => State::Top,
            (State::Top, b'/') => State::Slash,
            (State::Top, b'#') => State::Line,
            (State::Top, _) => {
                let before = comma.take();
                match (before, byte) {
                    (Some(comma), b'}' | b']') => out[comma] = b' ',
                    (None, b',') => comma = Some(at),
                    _ => {}
                }
                match byte {
                    b'"' => State::String,
                    _ => State::Top,
                }
            }
            (State::String, b'"') => State::Top,
            (State::String, b'\\') => State::Escape,
            (State::String | State::Escape, _) => State::String,
            (State::Slash, b'*') => State::Block,
            (State::Slash, b'/') => State::Line,
            (State::Slash, _) => return None,
            (State::Block | State::BlockEnd, b'*') => State::BlockEnd,
            (State::BlockEnd, b'/') => State::Top,
            (State::Block | State::BlockEnd, _) => State::Block,
            (State::Line, b'\n') => {
                state = State::Top;
                continue;
            }
            (State::Line, _) => State::Line,
        };
        if is_in_comment || matches!(state, State::Slash | State::Line) {
            out[at] = b' ';
        }
    }
    Some(out)
}

/// The error, and how much of the text was read.
type Failure = (ErrorCode, usize);

#[derive(Copy, Clone, PartialEq, Eq, Debug, thiserror::Error)]
pub enum ErrorCode {
    #[error("control character (\\u0000-\\u001F) found while parsing a string")]
    ControlCharacterWhileParsingString,
    #[error("EOF while parsing a list")]
    EofWhileParsingList,
    #[error("EOF while parsing an object")]
    EofWhileParsingObject,
    #[error("EOF while parsing a string")]
    EofWhileParsingString,
    #[error("EOF while parsing a value")]
    EofWhileParsingValue,
    #[error("expected `:`")]
    ExpectedColon,
    #[error("expected `,` or `]`")]
    ExpectedListCommaOrEnd,
    #[error("expected `,` or `}}`")]
    ExpectedObjectCommaOrEnd,
    #[error("expected ident")]
    ExpectedSomeIdent,
    #[error("expected value")]
    ExpectedSomeValue,
    #[error("invalid escape")]
    InvalidEscape,
    #[error("invalid number")]
    InvalidNumber,
    #[error("key must be a string")]
    KeyMustBeAString,
    #[error("lone leading surrogate in hex escape")]
    LoneLeadingSurrogateInHexEscape,
    #[error("number out of range")]
    NumberOutOfRange,
    #[error("recursion limit exceeded")]
    RecursionLimitExceeded,
    #[error("trailing characters")]
    TrailingCharacters,
    #[error("trailing comma")]
    TrailingComma,
    #[error("unexpected end of hex escape")]
    UnexpectedEndOfHexEscape,
}

/// `serde_json::Deserializer`, reduced to the parts that reject input.
struct Reader<'t> {
    text: &'t [u8],
    at: usize,
    remaining_depth: u8,
}

impl Reader<'_> {
    fn peek(&self) -> Option<u8> {
        self.text.get(self.at).copied()
    }

    fn next(&mut self) -> Option<u8> {
        let byte = self.peek()?;
        self.at += 1;
        Some(byte)
    }

    /// An error about the next byte.
    fn peek_error<T>(&self, why: ErrorCode) -> Result<T, Failure> {
        Err((why, self.text.len().min(self.at + 1)))
    }

    /// An error about the last byte read.
    fn error<T>(&self, why: ErrorCode) -> Result<T, Failure> {
        Err((why, self.at))
    }

    /// Skips whitespace and returns the next byte.
    fn parse_whitespace(&mut self) -> Option<u8> {
        while matches!(self.peek(), Some(b' ' | b'\n' | b'\t' | b'\r')) {
            self.at += 1;
        }
        self.peek()
    }

    fn value(&mut self) -> Result<(), Failure> {
        let Some(first) = self.parse_whitespace() else {
            return self.peek_error(ErrorCode::EofWhileParsingValue);
        };
        match first {
            b'n' => self.ident(b"ull"),
            b't' => self.ident(b"rue"),
            b'f' => self.ident(b"alse"),
            b'-' => {
                self.at += 1;
                self.number()
            }
            b'0'..=b'9' => self.number(),
            b'"' => {
                self.at += 1;
                self.string()
            }
            b'[' | b'{' => {
                self.remaining_depth -= 1;
                if self.remaining_depth == 0 {
                    return self.peek_error(ErrorCode::RecursionLimitExceeded);
                }
                self.at += 1;
                match first {
                    b'[' => self.list()?,
                    _ => self.map()?,
                }
                self.remaining_depth += 1;
                Ok(())
            }
            _ => self.peek_error(ErrorCode::ExpectedSomeValue),
        }
    }

    /// `rest` is the keyword without its first letter, which the caller has already matched.
    fn ident(&mut self, rest: &[u8]) -> Result<(), Failure> {
        self.at += 1;
        for &expected in rest {
            match self.next() {
                None => return self.error(ErrorCode::EofWhileParsingValue),
                Some(byte) if byte != expected => return self.error(ErrorCode::ExpectedSomeIdent),
                Some(_) => {}
            }
        }
        Ok(())
    }

    /// Skips digits and returns how many there were.
    fn digits(&mut self) -> usize {
        let start = self.at;
        while self.peek().is_some_and(|it| it.is_ascii_digit()) {
            self.at += 1;
        }
        self.at - start
    }

    /// Starts after the sign.
    fn number(&mut self) -> Result<(), Failure> {
        let start = self.at;
        match self.next() {
            None => return self.error(ErrorCode::EofWhileParsingValue),
            Some(b'0') if self.peek().is_some_and(|it| it.is_ascii_digit()) => {
                return self.peek_error(ErrorCode::InvalidNumber);
            }
            Some(b'0') => {}
            Some(b'1'..=b'9') => _ = self.digits(),
            Some(_) => return self.error(ErrorCode::InvalidNumber),
        }
        if self.peek() == Some(b'.') {
            self.at += 1;
            if self.digits() == 0 {
                return self.peek_error(match self.peek() {
                    Some(_) => ErrorCode::InvalidNumber,
                    None => ErrorCode::EofWhileParsingValue,
                });
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.at += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.at += 1;
            }
            match self.next() {
                None => return self.error(ErrorCode::EofWhileParsingValue),
                Some(byte) if !byte.is_ascii_digit() => {
                    return self.error(ErrorCode::InvalidNumber);
                }
                Some(_) => _ = self.digits(),
            }
        }
        let number_text = self.text.get(start..self.at).unwrap_or_default();
        let number = std::str::from_utf8(number_text)
            .ok()
            .and_then(|it| it.parse::<f64>().ok());
        match number {
            Some(it) if it.is_infinite() => self.error(ErrorCode::NumberOutOfRange),
            _ => Ok(()),
        }
    }

    /// Starts after the quote.
    fn string(&mut self) -> Result<(), Failure> {
        loop {
            match self.next() {
                None => return self.error(ErrorCode::EofWhileParsingString),
                Some(b'"') => return Ok(()),
                Some(b'\\') => self.escape()?,
                Some(0..=0x1F) => {
                    return self.error(ErrorCode::ControlCharacterWhileParsingString);
                }
                Some(_) => {}
            }
        }
    }

    /// Starts after the backslash.
    fn escape(&mut self) -> Result<(), Failure> {
        match self.next() {
            None => self.error(ErrorCode::EofWhileParsingString),
            Some(b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't') => Ok(()),
            Some(b'u') => match self.hex()? {
                0xDC00..=0xDFFF => self.error(ErrorCode::LoneLeadingSurrogateInHexEscape),
                0xD800..=0xDBFF => {
                    for expected in *b"\\u" {
                        match self.next() {
                            None => return self.error(ErrorCode::EofWhileParsingString),
                            Some(byte) if byte != expected => {
                                return self.error(ErrorCode::UnexpectedEndOfHexEscape);
                            }
                            Some(_) => {}
                        }
                    }
                    match self.hex()? {
                        0xDC00..=0xDFFF => Ok(()),
                        _ => self.error(ErrorCode::LoneLeadingSurrogateInHexEscape),
                    }
                }
                _ => Ok(()),
            },
            Some(_) => self.error(ErrorCode::InvalidEscape),
        }
    }

    /// The four digits after `\u`.
    fn hex(&mut self) -> Result<u16, Failure> {
        let Some(digits) = self.text.get(self.at..self.at + 4) else {
            self.at = self.text.len();
            return self.error(ErrorCode::EofWhileParsingString);
        };
        self.at += 4;
        let text = std::str::from_utf8(digits).ok();
        let text = text.filter(|_| digits.iter().all(u8::is_ascii_hexdigit));
        match text.and_then(|it| u16::from_str_radix(it, 16).ok()) {
            Some(unit) => Ok(unit),
            None => self.error(ErrorCode::InvalidEscape),
        }
    }

    /// Starts after the `[`.
    fn list(&mut self) -> Result<(), Failure> {
        let mut is_first = true;
        loop {
            match self.parse_whitespace() {
                None => return self.peek_error(ErrorCode::EofWhileParsingList),
                Some(b']') => {
                    self.at += 1;
                    return Ok(());
                }
                Some(_) if is_first => {}
                Some(b',') => {
                    self.at += 1;
                    match self.parse_whitespace() {
                        None => return self.peek_error(ErrorCode::EofWhileParsingValue),
                        Some(b']') => return self.peek_error(ErrorCode::TrailingComma),
                        Some(_) => {}
                    }
                }
                Some(_) => return self.peek_error(ErrorCode::ExpectedListCommaOrEnd),
            }
            is_first = false;
            self.value()?;
        }
    }

    /// Starts after the `{`.
    fn map(&mut self) -> Result<(), Failure> {
        let mut is_first = true;
        loop {
            match self.parse_whitespace() {
                None => return self.peek_error(ErrorCode::EofWhileParsingObject),
                Some(b'}') => {
                    self.at += 1;
                    return Ok(());
                }
                Some(b'"') if is_first => {}
                Some(_) if is_first => return self.peek_error(ErrorCode::KeyMustBeAString),
                Some(b',') => {
                    self.at += 1;
                    match self.parse_whitespace() {
                        None => return self.peek_error(ErrorCode::EofWhileParsingValue),
                        Some(b'"') => {}
                        Some(b'}') => return self.peek_error(ErrorCode::TrailingComma),
                        Some(_) => return self.peek_error(ErrorCode::KeyMustBeAString),
                    }
                }
                Some(_) => return self.peek_error(ErrorCode::ExpectedObjectCommaOrEnd),
            }
            is_first = false;
            self.at += 1;
            self.string()?;
            match self.parse_whitespace() {
                None => return self.peek_error(ErrorCode::EofWhileParsingObject),
                Some(b':') => self.at += 1,
                Some(_) => return self.peek_error(ErrorCode::ExpectedColon),
            }
            self.value()?;
        }
    }
}

/// Why oxlint can't parse a config file.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum OxlintJsonError {
    NotUtf8,
    InvalidComment,
    Syntax {
        code: ErrorCode,
        line: usize,
        column: usize,
    },
}

impl OxlintJsonError {
    pub fn message(&self, path: &[u8]) -> Vec<u8> {
        match self {
            OxlintJsonError::NotUtf8 => {
                let why = br#" with error Custom { kind: InvalidData, error: "stream did not contain valid UTF-8" }"#;
                [b"Failed to parse config ", path, why].concat()
            }
            OxlintJsonError::InvalidComment => {
                [b"Failed to parse jsonc file ", path, b": Kind(InvalidData)"].concat()
            }
            OxlintJsonError::Syntax { code, line, column } => {
                let why = format!(".\n{code} at line {line} column {column}");
                [b"Failed to parse oxlint config ", path, why.as_bytes()].concat()
            }
        }
    }
}

/// Returns the JSON in `text`, the contents of a config file.
pub fn json_for_oxlint(text: &[u8]) -> Result<Vec<u8>, OxlintJsonError> {
    if std::str::from_utf8(text).is_err() {
        return Err(OxlintJsonError::NotUtf8);
    }
    let text = without_comments(text).ok_or(OxlintJsonError::InvalidComment)?;
    let mut reader = Reader {
        text: &text,
        at: 0,
        remaining_depth: 128,
    };
    let read = reader
        .value()
        .and_then(|()| match reader.parse_whitespace() {
            Some(_) => reader.peek_error(ErrorCode::TrailingCharacters),
            None => Ok(()),
        });
    let Err((code, end)) = read else {
        return Ok(text);
    };
    let before = text.get(..end).unwrap_or_default();
    let line_start = strings::last_index_of_char(before, b'\n').map_or(0, |it| it + 1);
    Err(OxlintJsonError::Syntax {
        code,
        line: 1 + strings::count_char(before, b'\n'),
        column: end - line_start,
    })
}
