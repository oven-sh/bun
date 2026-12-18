//! The part of Python that .gyp files and their conditions are written in.

use core::cmp::Ordering;

use bstr::BStr;
use bun_core::fmt::parse_int;
use bun_core::strings;

use crate::error::{Error, Result, check_limits, gyp_error, unsupported};
use crate::value::{Dict, List, Text, Value};

enum Token<'a> {
    Str(Vec<u8>),
    Number(&'a [u8]),
    Name(&'a [u8]),
    Symbol(&'a [u8]),
}

pub(crate) fn is_word(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

/// How many bytes at the start of `text` match.
pub(crate) fn span(text: &[u8], matches: impl Fn(&u8) -> bool) -> usize {
    text.iter().take_while(|byte| matches(byte)).count()
}

fn unescape(mut text: &[u8]) -> Result<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len());
    while let Some((plain, rest)) = strings::split_once_char(text, b'\\') {
        out.extend_from_slice(plain);
        let (start, end, radix) = match rest {
            [b'0'..=b'7', ..] => (0, span(rest, |it| matches!(it, b'0'..=b'7')).min(3), 8),
            [b'x', ..] => (1, 3, 16),
            [b'u', ..] => (1, 5, 16),
            [b'U', ..] => (1, 9, 16),
            [b'N', ..] => return Err(unsupported!("a \\N{{...}} escape")),
            &[byte, ref after @ ..] => {
                match byte {
                    b'\n' => {}
                    b'\\' | b'\'' | b'"' => out.push(byte),
                    b'a' => out.push(0x07),
                    b'b' => out.push(0x08),
                    b'f' => out.push(0x0C),
                    b'n' => out.push(b'\n'),
                    b'r' => out.push(b'\r'),
                    b't' => out.push(b'\t'),
                    b'v' => out.push(0x0B),
                    _ => out.extend_from_slice(&[b'\\', byte]),
                }
                text = after;
                continue;
            }
            [] => unreachable!("a backslash escapes the closing quote"),
        };
        let character = (rest.get(start..end))
            .filter(|digits| digits.iter().all(u8::is_ascii_hexdigit))
            .and_then(|digits| parse_int::<u32>(digits, radix).ok())
            .and_then(char::from_u32)
            .ok_or_else(|| {
                unsupported!("the escape \\{}", BStr::new(&rest[..end.min(rest.len())]))
            })?;
        out.extend_from_slice(character.encode_utf8(&mut [0; 4]).as_bytes());
        text = &rest[end..];
    }
    out.extend_from_slice(text);
    Ok(out)
}

/// The token and its length, if `source` starts with a string that ends.
fn string_literal(source: &[u8]) -> Result<Option<(Token<'static>, usize)>> {
    let prefix = usize::from(matches!(source[0], b'r' | b'R' | b'u' | b'U'));
    let Some(&quote @ (b'"' | b'\'')) = source.get(prefix) else {
        return Ok(None);
    };
    let is_triple = source[prefix..].starts_with(&[quote; 3]);
    let closing = &[quote; 3][..if is_triple { 3 } else { 1 }];
    let start = prefix + closing.len();
    let mut at = start;
    loop {
        let Some(found) = strings::index_of_any_pos(source, &[quote, b'\\', b'\n'], at) else {
            return Ok(None);
        };
        if source[found..].starts_with(closing) {
            let text = match source[0] {
                b'r' | b'R' => source[start..found].to_vec(),
                _ => unescape(&source[start..found])?,
            };
            if strings::contains_char(&text, 0) {
                return Err(unsupported!("a null byte in a string"));
            }
            return Ok(Some((Token::Str(text), found + closing.len())));
        }
        at = match source[found] {
            b'\\' => (found + 2).min(source.len()),
            b'\n' if !is_triple => return Ok(None),
            _ => found + 1,
        };
    }
}

fn tokenize(mut source: &[u8]) -> Result<Vec<Token<'_>>> {
    let mut tokens = Vec::new();
    while let Some(&first) = source.first() {
        let unknown = || {
            unsupported!(
                "the syntax at \"{}\"",
                BStr::new(&source[..source.len().min(40)])
            )
        };
        let length = if first.is_ascii_whitespace() {
            1
        } else if source.starts_with(b"\\\n") {
            2
        } else if first == b'#' {
            strings::index_of_char_usize(source, b'\n').unwrap_or(source.len())
        } else if let Some((token, length)) = string_literal(source)? {
            tokens.push(token);
            length
        } else if first.is_ascii_digit() {
            let length = span(source, u8::is_ascii_digit);
            if (source.get(length)).is_some_and(|next| is_word(*next) || *next == b'.') {
                return Err(unknown());
            }
            tokens.push(Token::Number(&source[..length]));
            length
        } else if is_word(first) {
            let length = span(source, |it| is_word(*it));
            tokens.push(Token::Name(&source[..length]));
            length
        } else {
            let length = match source {
                [b'=' | b'!' | b'<' | b'>', b'=', ..] => 2,
                _ if strings::contains_char(b"-+<>{}[]():,.", first) => 1,
                _ => return Err(unknown()),
            };
            tokens.push(Token::Symbol(&source[..length]));
            length
        };
        source = &source[length..];
    }
    Ok(tokens)
}

fn number(value: &Value) -> Option<i64> {
    match value {
        Value::Int(int) => Some(*int),
        Value::Bool(bool) => Some(i64::from(*bool)),
        _ => None,
    }
}

fn order(a: &Value, b: &Value) -> Result<Ordering> {
    match (a, b, number(a).zip(number(b))) {
        (_, _, Some((a, b))) => Ok(a.cmp(&b)),
        (Value::Str(a), Value::Str(b), _) => Ok((**a).cmp(&**b)),
        (Value::Version(a), Value::Version(b), _) => Ok(a.cmp(b)),
        _ => Err(unsupported!("ordering {a} and {b}")),
    }
}

fn equals(a: &Value, b: &Value) -> Result<bool> {
    check_limits()?;
    match (a, b) {
        (Value::None, Value::None) => Ok(true),
        (Value::Dict(_), Value::Dict(_)) => Err(unsupported!("comparing dictionaries")),
        (Value::List(a), Value::List(b)) => {
            for (a, b) in a.items().iter().zip(&b.items()) {
                if !equals(a, b)? {
                    return Ok(false);
                }
            }
            Ok(a.len() == b.len())
        }
        _ => Ok(order(a, b).is_ok_and(Ordering::is_eq)),
    }
}

fn contains(container: &Value, item: &Value) -> Result<bool> {
    match (container, item) {
        (Value::List(list), _) => {
            for it in list.items() {
                if equals(&it, item)? {
                    return Ok(true);
                }
            }
            Ok(false)
        }
        (Value::Str(text), Value::Str(part)) => {
            Ok(part.is_empty() || strings::contains(text, part))
        }
        _ => Err(unsupported!("looking for {item} in {container}")),
    }
}

fn call_method(name: &[u8], this: &[u8], arguments: &[Text]) -> Option<Value> {
    Some(match (name, arguments) {
        (b"startswith", [prefix]) => Value::Bool(this.starts_with(prefix)),
        (b"endswith", [suffix]) => Value::Bool(this.ends_with(suffix)),
        (b"find", [part]) if this.is_ascii() && !part.is_empty() => {
            Value::Int(strings::index_of(this, part).map_or(-1, |index| index as i64))
        }
        (b"split", [separator]) if !separator.is_empty() => {
            Value::List(strings::split(this, separator).collect())
        }
        (b"lower", []) if this.is_ascii() => this.to_ascii_lowercase().into(),
        _ => return None,
    })
}

fn index(container: &Value, index: &Value) -> Option<Value> {
    let Value::Int(index) = *index else {
        return None;
    };
    let from_start =
        |len: usize| usize::try_from(index + if index < 0 { len as i64 } else { 0 }).ok();
    match container {
        Value::List(list) => list.get(from_start(list.len())?),
        Value::Str(text) if text.is_ascii() => Some([*text.get(from_start(text.len())?)?].into()),
        _ => None,
    }
}

type Variables<'a> = &'a dyn Fn(&[u8]) -> Result<Option<Value>>;

/// Evaluates while it parses. Where `live` is false it only parses, and the values mean nothing.
struct Interpreter<'a> {
    tokens: &'a [Token<'a>],
    at: usize,
    variables: Variables<'a>,
    place: &'a str,
}

impl Interpreter<'_> {
    fn unexpected(&self) -> Error {
        let text: &[u8] = match self.tokens.get(self.at) {
            Some(Token::Str(text)) => text,
            Some(Token::Number(text) | Token::Name(text) | Token::Symbol(text)) => text,
            None => b"the end",
        };
        unsupported!("the syntax at \"{}\" {}", BStr::new(text), self.place)
    }

    fn sees_at(&self, at: usize, text: &[u8]) -> bool {
        matches!(self.tokens.get(at), Some(Token::Name(it) | Token::Symbol(it)) if *it == text)
    }

    fn skips(&mut self, text: &[u8]) -> bool {
        let sees = self.sees_at(self.at, text);
        self.at += usize::from(sees);
        sees
    }

    fn expect(&mut self, text: &[u8]) -> Result<()> {
        if self.skips(text) {
            return Ok(());
        }
        Err(self.unexpected())
    }

    fn until(&mut self, end: &[u8], mut item: impl FnMut(&mut Self) -> Result<()>) -> Result<()> {
        while !self.skips(end) {
            item(self)?;
            if !self.sees_at(self.at, end) {
                self.expect(b",")?;
            }
        }
        Ok(())
    }

    fn items_until(&mut self, end: &[u8], live: bool) -> Result<Vec<Value>> {
        let mut items = Vec::new();
        self.until(end, |this| this.or(live).map(|item| items.push(item)))?;
        Ok(items)
    }

    fn atom(&mut self, live: bool) -> Result<Value> {
        match self.tokens.get(self.at) {
            Some(Token::Str(_)) => {
                let mut text = Vec::new();
                while let Some(Token::Str(part)) = self.tokens.get(self.at) {
                    text.extend_from_slice(part);
                    self.at += 1;
                }
                Ok(text.into())
            }
            Some(Token::Number(digits)) => {
                let int = parse_int(digits, 10).map_err(|_| self.unexpected())?;
                self.at += 1;
                Ok(Value::Int(int))
            }
            Some(Token::Name(name)) => {
                self.at += 1;
                self.name(name, live)
            }
            _ if self.skips(b"[") => {
                Ok(Value::List(List::from_iter(self.items_until(b"]", live)?)))
            }
            _ if self.skips(b"(") => {
                let mut items = self.items_until(b")", live)?;
                if items.len() == 1 && !self.sees_at(self.at - 2, b",") {
                    return Ok(items.remove(0));
                }
                Ok(Value::List(List::from_iter(items)))
            }
            _ if self.skips(b"{") => {
                let dict = Dict::default();
                self.until(b"}", |this| {
                    let key = this.or(live)?;
                    this.expect(b":")?;
                    let value = this.or(live)?;
                    if live {
                        dict.set(&key.expect_scalar()?, value);
                    }
                    Ok(())
                })?;
                Ok(Value::Dict(dict))
            }
            _ => Err(self.unexpected()),
        }
    }

    fn name(&mut self, name: &[u8], live: bool) -> Result<Value> {
        match name {
            b"v" if self.skips(b"(") => {
                let version = self.or(live)?;
                self.expect(b")")?;
                if !live {
                    return Ok(Value::None);
                }
                let text = version.expect_scalar()?;
                let mut parts = strings::split(&text, b".")
                    .map(|part| part.iter().all(u8::is_ascii_digit).then_some(part))
                    .map(|part| parse_int::<u64>(part?, 10).ok())
                    .collect::<Option<Vec<_>>>()
                    .ok_or_else(|| unsupported!("the version {version} {}", self.place))?;
                while parts.pop_if(|part| *part == 0).is_some() {}
                Ok(Value::Version(parts))
            }
            b"True" => Ok(Value::Bool(true)),
            b"False" => Ok(Value::Bool(false)),
            b"None" => Ok(Value::None),
            _ if !live => Ok(Value::None),
            _ => (self.variables)(name)?.ok_or_else(|| {
                gyp_error!("name '{}' is not defined {}", BStr::new(name), self.place)
            }),
        }
    }

    fn postfix(&mut self, live: bool) -> Result<Value> {
        let mut value = self.atom(live)?;
        loop {
            if self.skips(b"[") {
                let at = self.or(live)?;
                self.expect(b"]")?;
                if live {
                    value = index(&value, &at)
                        .ok_or_else(|| unsupported!("the index {at} {}", self.place))?;
                }
            } else if self.skips(b".") {
                let Some(Token::Name(name)) = self.tokens.get(self.at) else {
                    return Err(self.unexpected());
                };
                self.at += 1;
                self.expect(b"(")?;
                let arguments = self.items_until(b")", live)?;
                if live {
                    let text = |value: &Value| match value {
                        Value::Str(text) => Some(text.clone()),
                        _ => None,
                    };
                    let arguments: Option<Vec<_>> = arguments.iter().map(text).collect();
                    value = (text(&value).zip(arguments))
                        .and_then(|(this, arguments)| call_method(name, &this, &arguments))
                        .ok_or_else(|| unsupported!(".{}() {}", BStr::new(name), self.place))?;
                }
            } else {
                return Ok(value);
            }
        }
    }

    fn negative(&mut self, live: bool) -> Result<Value> {
        let mut value_is_negated = None;
        while self.skips(b"-") {
            value_is_negated = Some(!value_is_negated.unwrap_or(false));
        }
        let value = self.postfix(live)?;
        let Some(is_negated) = value_is_negated.filter(|_| live) else {
            return Ok(value);
        };
        (number(&value).and_then(|it| it.checked_mul(if is_negated { -1 } else { 1 })))
            .map(Value::Int)
            .ok_or_else(|| unsupported!("negating {value} {}", self.place))
    }

    fn sum(&mut self, live: bool) -> Result<Value> {
        let mut left = self.negative(live)?;
        while self.skips(b"+") {
            check_limits()?;
            let right = self.negative(live)?;
            left = match (&left, &right) {
                (Value::List(a), Value::List(b)) => {
                    Value::List(a.items().into_iter().chain(b.items()).collect())
                }
                (Value::Str(a), Value::Str(b)) => [&**a, &**b].concat().into(),
                _ if live => return Err(unsupported!("adding {left} and {right} {}", self.place)),
                _ => left,
            };
        }
        Ok(left)
    }

    fn comparison(&mut self, live: bool) -> Result<Value> {
        let left = self.sum(live)?;
        let operator = match self.tokens.get(self.at) {
            Some(Token::Name(b"not")) if self.sees_at(self.at + 1, b"in") => {
                self.at += 1;
                b"not in".as_slice()
            }
            Some(Token::Name(it @ b"in")) => it,
            Some(Token::Symbol(it @ (b"==" | b"!=" | b"<" | b"<=" | b">" | b">="))) => it,
            _ => return Ok(left),
        };
        self.at += 1;
        let right = self.sum(live)?;
        if !live {
            return Ok(Value::None);
        }
        Ok(Value::Bool(match operator {
            b"==" => equals(&left, &right)?,
            b"!=" => !equals(&left, &right)?,
            b"<" => order(&left, &right)?.is_lt(),
            b"<=" => order(&left, &right)?.is_le(),
            b">" => order(&left, &right)?.is_gt(),
            b">=" => order(&left, &right)?.is_ge(),
            b"in" => contains(&right, &left)?,
            _ => !contains(&right, &left)?,
        }))
    }

    fn not(&mut self, live: bool) -> Result<Value> {
        let mut value_is_inverted = None;
        while self.skips(b"not") {
            value_is_inverted = Some(!value_is_inverted.unwrap_or(false));
        }
        let value = self.comparison(live)?;
        Ok(match value_is_inverted {
            Some(is_inverted) => Value::Bool(value.is_truthy() != is_inverted),
            None => value,
        })
    }

    fn chain(
        &mut self,
        keyword: &[u8],
        operand: fn(&mut Self, bool) -> Result<Value>,
        stops_at: bool,
        live: bool,
    ) -> Result<Value> {
        let mut value = operand(self, live)?;
        while self.skips(keyword) {
            let goes_on = live && value.is_truthy() != stops_at;
            let right = operand(self, goes_on)?;
            if goes_on {
                value = right;
            }
        }
        Ok(value)
    }

    fn or(&mut self, live: bool) -> Result<Value> {
        check_limits()?;
        let and = |this: &mut Self, live| this.chain(b"and", Self::not, false, live);
        self.chain(b"or", and, true, live)
    }

    fn run(&mut self, live: bool) -> Result<Value> {
        self.at = 0;
        let value = self.or(live)?;
        if self.at < self.tokens.len() {
            return Err(self.unexpected());
        }
        Ok(value)
    }
}

/// `place` ends a message, as in "in binding.gyp".
pub(crate) fn leading_number(text: &[u8]) -> Option<usize> {
    bun_core::fmt::parse_decimal(&text[..span(text, u8::is_ascii_digit)]).filter(|it| *it > 0)
}

pub(crate) fn evaluate(source: &[u8], variables: Variables<'_>, place: &str) -> Result<Value> {
    let tokens = tokenize(source)?;
    let mut interpreter = Interpreter {
        tokens: &tokens,
        at: 0,
        variables,
        place,
    };
    interpreter.run(true).or_else(|error| {
        // Syntax that is not known here can define the name, or not get to it.
        interpreter.run(false)?;
        Err(error)
    })
}

pub(crate) fn evaluate_literal(source: &[u8], place: &str) -> Result<Value> {
    evaluate(source, &|_| Ok(None), place)
}

/// JSON is Python with three other names.
pub(crate) fn parse_json(source: &[u8], place: &str) -> Result<Dict> {
    let names = |name: &[u8]| {
        Ok(match name {
            b"true" => Some(Value::Bool(true)),
            b"false" => Some(Value::Bool(false)),
            b"null" => Some(Value::None),
            _ => None,
        })
    };
    evaluate(source, &names, place)?.expect_dict()
}
