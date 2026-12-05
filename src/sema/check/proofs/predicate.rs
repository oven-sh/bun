//! Reads the text of a predicate: the expressions of TypeScript that the prover understands.

use super::ir::*;
use std::rc::Rc;

/// What a name in a predicate refers to.
pub(super) enum Named {
    Variable(usize),
    Narrowed(usize, Kind),
    /// One that other code can have changed.
    Given(usize),
    Constant(u32, Kind),
    /// An index into [`Program::functions`].
    Function(usize),
    Value(Literal),
}

pub(super) trait Scope {
    fn name(&mut self, name: &str) -> Option<Named>;
    /// Declares the parameter of an arrow function, and returns the variable.
    fn enter(&mut self, name: &str) -> usize;
    fn leave(&mut self);
}

#[derive(Clone, PartialEq, Debug)]
enum Token<'a> {
    Name(&'a str),
    Number(f64),
    Text(Rc<str>),
    Sign(&'static str),
    End,
}

/// Longer ones first.
const SIGNS: [&str; 23] = [
    "===", "!==", "=>", "<=", ">=", "&&", "||", "<", ">", "+", "-", "*", "/", "%", "!", "?", ":",
    "(", ")", "[", "]", ".", ",",
];

pub(super) struct Reader<'a, 's> {
    text: &'a str,
    at: usize,
    token: Token<'a>,
    count: u32,
    depth: u32,
    scope: &'s mut dyn Scope,
}

/// `None`: it isn't an expression that the prover understands. The string says where.
#[optimize(size)]
pub(super) fn read(text: &str, scope: &mut dyn Scope) -> Result<Expr, String> {
    let mut reader = Reader {
        text,
        at: 0,
        token: Token::End,
        count: 0,
        depth: 0,
        scope,
    };
    reader.next()?;
    let body = reader.conditional()?;
    match reader.token {
        Token::End => Ok(body),
        _ => Err(reader.unexpected()),
    }
}

type Read = Result<Expr, String>;

/// `a || b || ..` is as deep as it's long.
const MAX_TOKENS: u32 = 1000;
const MAX_DEPTH: u32 = 100;

pub(super) fn is_in_name(c: char) -> bool {
    match c.is_ascii() {
        true => c.is_ascii_alphanumeric() || c == '_' || c == '$',
        false => !c.is_whitespace(),
    }
}

fn boxed(e: Expr) -> Box<Expr> {
    Box::new(e)
}

impl<'a> Reader<'a, '_> {
    #[optimize(size)]
    fn unexpected(&self) -> String {
        match &self.token {
            Token::Name(it) => (*it).to_string(),
            Token::Number(it) => it.to_string(),
            Token::Text(it) => format!("'{it}'"),
            Token::Sign(it) => (*it).to_string(),
            Token::End => "the end".to_string(),
        }
    }

    #[optimize(size)]
    fn next(&mut self) -> Result<(), String> {
        self.count += 1;
        if self.count > MAX_TOKENS {
            return Err("more than 1000 words and signs".to_string());
        }
        let rest = &self.text[self.at..];
        let rest = rest.trim_start();
        self.at = self.text.len() - rest.len();
        let Some(first) = rest.chars().next() else {
            self.token = Token::End;
            return Ok(());
        };
        let length;
        if is_in_name(first) && !first.is_ascii_digit() {
            length = rest
                .chars()
                .take_while(|c| is_in_name(*c))
                .map(char::len_utf8)
                .sum();
            self.token = Token::Name(&rest[..length]);
        } else if first.is_ascii_digit() {
            let is_part = |c: char| c.is_ascii_alphanumeric() || c == '.' || c == '_';
            length = rest
                .chars()
                .take_while(|c| is_part(*c))
                .map(char::len_utf8)
                .sum();
            let digits: String = rest[..length].chars().filter(|c| *c != '_').collect();
            let value = match digits.strip_prefix("0x") {
                Some(digits) => u64::from_str_radix(digits, 16).ok().map(|it| it as f64),
                None => digits.parse().ok(),
            };
            self.token = Token::Number(value.ok_or_else(|| rest[..length].to_string())?);
        } else if first == '"' || first == '\'' {
            let end = rest[1..]
                .chars()
                .take_while(|c| *c != first)
                .map(char::len_utf8)
                .sum::<usize>();
            if end + 1 >= rest.len() {
                return Err("a string without an end".into());
            }
            let inner = &rest[1..=end];
            if inner.chars().any(|it| it == '\\') {
                return Err("an escape in a string".to_string());
            }
            length = end + 2;
            self.token = Token::Text(inner.into());
        } else {
            let sign = SIGNS.iter().find(|it| rest.starts_with(**it));
            let sign = sign.ok_or_else(|| first.to_string())?;
            length = sign.len();
            self.token = Token::Sign(sign);
        }
        self.at += length;
        Ok(())
    }

    fn eat(&mut self, sign: &str) -> Result<bool, String> {
        let is_next = matches!(self.token, Token::Sign(it) if it == sign);
        if is_next {
            self.next()?;
        }
        Ok(is_next)
    }

    fn expect(&mut self, sign: &str) -> Result<(), String> {
        match self.eat(sign)? {
            true => Ok(()),
            false => Err(self.unexpected()),
        }
    }

    #[optimize(size)]
    fn conditional(&mut self) -> Read {
        self.deeper()?;
        let result = self.conditional_inside();
        self.depth -= 1;
        result
    }

    fn deeper(&mut self) -> Result<(), String> {
        self.depth += 1;
        match self.depth > MAX_DEPTH {
            true => Err("more than 100 levels".to_string()),
            false => Ok(()),
        }
    }

    #[optimize(size)]
    fn conditional_inside(&mut self) -> Read {
        let test = self.binary(0)?;
        if !self.eat("?")? {
            return Ok(test);
        }
        let yes = self.conditional()?;
        self.expect(":")?;
        let no = self.conditional()?;
        Ok(Expr::Conditional(Box::new((test, yes, no))))
    }

    #[optimize(size)]
    fn binary(&mut self, least: u32) -> Read {
        let mut left = self.unary()?;
        loop {
            let Token::Sign(sign) = self.token else {
                return Ok(left);
            };
            let (level, op) = match sign {
                "||" => (1, None),
                "&&" => (2, None),
                "===" => (4, Some(Binary::Eq)),
                "!==" => (4, Some(Binary::Ne)),
                "<" => (5, Some(Binary::Lt)),
                "<=" => (5, Some(Binary::Le)),
                ">" => (5, Some(Binary::Gt)),
                ">=" => (5, Some(Binary::Ge)),
                "+" => (7, Some(Binary::Add)),
                "-" => (7, Some(Binary::Sub)),
                "*" => (8, Some(Binary::Mul)),
                "/" => (8, Some(Binary::Div)),
                "%" => (8, Some(Binary::Rem)),
                _ => return Ok(left),
            };
            if level <= least {
                return Ok(left);
            }
            self.next()?;
            let right = self.binary(level)?;
            left = match (op, sign) {
                (Some(op), _) => Expr::Binary(op, boxed(left), boxed(right)),
                (None, "||") => Expr::Or(boxed(left), boxed(right)),
                (None, _) => Expr::And(boxed(left), boxed(right)),
            };
        }
    }

    #[optimize(size)]
    fn unary(&mut self) -> Read {
        self.deeper()?;
        let result = self.unary_inside();
        self.depth -= 1;
        result
    }

    #[optimize(size)]
    fn unary_inside(&mut self) -> Read {
        if self.eat("!")? {
            return Ok(Expr::Not(boxed(self.unary()?)));
        }
        if self.eat("-")? {
            return Ok(match self.unary()? {
                Expr::Literal(Literal::Number(it)) => {
                    Expr::Literal(Literal::number(-f64::from_bits(it)))
                }
                other => Expr::Minus(boxed(other)),
            });
        }
        let mut e = self.primary()?;
        loop {
            if self.eat(".")? {
                let Token::Name(name) = self.token else {
                    return Err(self.unexpected());
                };
                self.next()?;
                e = match self.eat("(")? {
                    true => {
                        let mut args = vec![e];
                        args.extend(self.arguments()?);
                        let method = method(name).ok_or_else(|| format!("{name}()"))?;
                        Expr::Library(method, args)
                    }
                    false if name == "length" => Expr::Library(Library::Length, vec![e]),
                    false => Expr::Property(boxed(e), name.into()),
                };
            } else if self.eat("[")? {
                let index = self.conditional()?;
                self.expect("]")?;
                e = Expr::Index(boxed(e), boxed(index));
            } else {
                return Ok(e);
            }
        }
    }

    #[optimize(size)]
    fn arguments(&mut self) -> Result<Vec<Expr>, String> {
        let mut all = Vec::new();
        while !self.eat(")")? {
            all.push(self.argument()?);
            if !self.eat(",")? {
                self.expect(")")?;
                break;
            }
        }
        Ok(all)
    }

    /// An expression, or `x => ..`
    #[optimize(size)]
    fn argument(&mut self) -> Read {
        let (at, token, count) = (self.at, self.token.clone(), self.count);
        if let Token::Name(name) = token {
            self.next()?;
            if self.eat("=>")? {
                let param = self.scope.enter(name);
                let body = self.conditional();
                self.scope.leave();
                let params = vec![param];
                return Ok(Expr::Lambda(Rc::new(Lambda {
                    id: u32::MAX,
                    params,
                    body: body?,
                })));
            }
            (self.at, self.token, self.count) = (at, token, count);
        }
        self.conditional()
    }

    #[optimize(size)]
    fn primary(&mut self) -> Read {
        let token = std::mem::replace(&mut self.token, Token::End);
        self.next()?;
        let literal = match token {
            Token::Number(it) => Literal::number(it),
            Token::Text(it) => Literal::String(it),
            Token::Name("true") => Literal::Boolean(true),
            Token::Name("false") => Literal::Boolean(false),
            Token::Name("undefined") => Literal::Undefined,
            Token::Name("null") => Literal::Null,
            Token::Name("NaN") => Literal::number(f64::NAN),
            Token::Name("Infinity") => Literal::number(f64::INFINITY),
            Token::Sign("(") => {
                let e = self.conditional()?;
                self.expect(")")?;
                return Ok(e);
            }
            Token::Name(object @ ("Math" | "Number")) => {
                self.expect(".")?;
                let Token::Name(name) = self.token else {
                    return Err(self.unexpected());
                };
                self.next()?;
                if let Some(value) = constant(object, name) {
                    return Ok(Expr::Literal(Literal::number(value)));
                }
                let function = function(object, name);
                let function = function.ok_or_else(|| format!("{object}.{name}"))?;
                self.expect("(")?;
                return Ok(Expr::Library(function, self.arguments()?));
            }
            Token::Name(name) => {
                return match self.scope.name(name) {
                    Some(Named::Variable(it)) => Ok(Expr::Variable(it)),
                    Some(Named::Narrowed(it, kind)) => {
                        Ok(Expr::Narrow(kind, boxed(Expr::Variable(it))))
                    }
                    Some(Named::Given(it)) => Ok(Expr::Given(it)),
                    Some(Named::Constant(id, kind)) => Ok(Expr::Constant(id, kind)),
                    Some(Named::Value(it)) => Ok(Expr::Literal(it)),
                    Some(Named::Function(callee)) => {
                        self.expect("(")?;
                        let args = self.arguments()?;
                        Ok(Expr::Call {
                            callee,
                            args,
                            at: (0, 0),
                        })
                    }
                    None => Err(name.to_string()),
                };
            }
            other => {
                self.token = other;
                return Err(self.unexpected());
            }
        };
        Ok(Expr::Literal(literal))
    }
}

#[optimize(size)]
pub(super) fn constant(object: &str, name: &str) -> Option<f64> {
    Some(match (object, name) {
        ("Number", "MAX_SAFE_INTEGER") => 9007199254740991.0,
        ("Number", "MIN_SAFE_INTEGER") => -9007199254740991.0,
        ("Number", "POSITIVE_INFINITY") => f64::INFINITY,
        ("Number", "NEGATIVE_INFINITY") => f64::NEG_INFINITY,
        ("Number", "NaN") => f64::NAN,
        ("Math", "PI") => std::f64::consts::PI,
        _ => return None,
    })
}

#[optimize(size)]
pub(super) fn function(object: &str, name: &str) -> Option<Library> {
    Some(match (object, name) {
        ("Math", "floor") => Library::Floor,
        ("Math", "ceil") => Library::Ceil,
        ("Math", "trunc") => Library::Trunc,
        ("Math", "round") => Library::Round,
        ("Math", "abs") => Library::Abs,
        ("Math", "min") => Library::Min,
        ("Math", "max") => Library::Max,
        ("Math", "sign") => Library::Sign,
        ("Number", "isInteger") => Library::IsInteger,
        ("Number", "isSafeInteger") => Library::IsSafeInteger,
        ("Number", "isFinite") => Library::IsFinite,
        ("Number", "isNaN") => Library::IsNaN,
        _ => return None,
    })
}

#[optimize(size)]
pub(super) fn method(name: &str) -> Option<Library> {
    Some(match name {
        "includes" => Library::Includes,
        "indexOf" => Library::IndexOf,
        "every" => Library::Every,
        "some" => Library::Some,
        "filter" => Library::Filter,
        "map" => Library::Map,
        "slice" => Library::Slice,
        "concat" => Library::Concat,
        "startsWith" => Library::StartsWith,
        "endsWith" => Library::EndsWith,
        "charCodeAt" => Library::CharCodeAt,
        _ => return None,
    })
}
