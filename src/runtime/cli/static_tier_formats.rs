//! The parsers of data formats without the engine, for `packages/bun-static/runtime/system/formats.js`.

use core::ptr::NonNull;
use std::io::Write as _;

use bun_alloc::Arena;
use bun_ast::{E, Expr, Log, Source, expr::Data};
use bun_collections::{HashMap, VecExt};
use bun_core::{StackCheck, strings};
use bun_parsers::{json, json5, toml, xml, yaml};

use super::{Sink, Units};

/// As in `formats.js`. It is the first byte of a reply.
enum Reply {
    Error,
    Json,
    /// A flat list in JSON, for what that cannot express otherwise.
    Tokens,
}
/// Likewise. Each follows a null, and other scalars stand for themselves.
enum Token {
    Constant,
    Alias,
    Sequence,
    Mapping,
}
/// It has to fit a string, and its tokens an array.
const MAX_REPLY: usize = 1 << 30;

/// Each method returns `None` for what it cannot write.
struct Writer {
    has_aliases: bool,
    /// The position of each collection by its address.
    seen: HashMap<usize, usize>,
    stack: StackCheck,
    json: Vec<u8>,
}

impl Writer {
    fn alias_of(&mut self, expr: Expr) -> Option<usize> {
        let address = match expr.data {
            _ if !self.has_aliases => return None,
            Data::EArray(list) => list.as_ptr().addr(),
            Data::EObject(object) => object.as_ptr().addr(),
            _ => return None,
        };
        let position = self.seen.get(&address).copied();
        if position.is_none() {
            self.seen.put(address, self.seen.len());
        }
        position
    }

    fn token(&mut self, token: Token, operand: usize) -> Option<()> {
        write!(self.json, "null,{}", 4 * operand + token as usize).ok()
    }
    fn tokens(&mut self, expr: Expr) -> Option<()> {
        self.stack.is_safe_to_recurse().then_some(())?;
        if let Some(position) = self.alias_of(expr) {
            return self.token(Token::Alias, position);
        }
        match expr.data {
            Data::ENull(_) => self.token(Token::Constant, 0),
            Data::ENumber(x) if x.value().is_nan() => self.token(Token::Constant, 1),
            Data::EBoolean(_) | Data::ENumber(_) => self.expr(&expr),
            Data::EString(x) if x.next.is_none() && x.toml_datetime().is_none() => {
                // An escape can make a lone surrogate.
                if x.is_utf8() && strings::is_valid_utf8(&x.data) {
                    self.string(&x.data)
                } else if x.is_utf8() {
                    self.units(strings::wtf8_decoded_units(&x.data))
                } else {
                    self.units(x.code_units().iter().copied())
                }
            }
            Data::EArray(list) => {
                self.token(Token::Sequence, list.slice().len())?;
                list.slice().iter().try_for_each(|&it| self.more_tokens(it))
            }
            Data::EObject(object) => {
                self.token(Token::Mapping, object.properties.slice().len())?;
                object.properties.slice().iter().try_for_each(|it| {
                    self.more_tokens(it.key?)?;
                    self.more_tokens(it.value?)
                })
            }
            _ => None,
        }
    }
    fn more_tokens(&mut self, expr: Expr) -> Option<()> {
        self.json.push(b',');
        self.tokens(expr)
    }
    fn units(&mut self, units: impl Iterator<Item = u16>) -> Option<()> {
        self.json.push(b'"');
        for decoded in char::decode_utf16(units) {
            match decoded {
                Ok(c) => self.characters(c.encode_utf8(&mut [0; 4]).as_bytes()),
                Err(it) => write!(self.json, "\\u{:x}", it.unpaired_surrogate()).ok(),
            }?;
        }
        self.json.push(b'"');
        Some(())
    }

    // JSON.parse makes objects much faster than anything in JavaScript.

    fn number(&mut self, x: f64) -> Option<()> {
        match x {
            f64::INFINITY => write!(self.json, "1e999"),
            f64::NEG_INFINITY => write!(self.json, "-1e999"),
            _ if x.is_nan() => return None,
            _ if (x as i32 as f64).to_bits() == x.to_bits() => write!(self.json, "{}", x as i32),
            _ if (1e-6..1e15).contains(&x.abs()) => write!(self.json, "{x}"),
            _ => write!(self.json, "{x:e}"),
        }
        .ok()
    }
    fn characters(&mut self, text: &[u8]) -> Option<()> {
        (self.json.len() + text.len() < MAX_REPLY).then_some(())?;
        let mut rest = text;
        while let Some(at) = rest
            .iter()
            .position(|it| matches!(it, b'"' | b'\\' | ..b' '))
        {
            self.json.extend_from_slice(&rest[..at]);
            match rest[at] {
                c @ (b'"' | b'\\') => self.json.extend([b'\\', c]),
                b'\n' => self.json.extend(*b"\\n"),
                b'\t' => self.json.extend(*b"\\t"),
                c => {
                    let [high, low] = [c >> 4, c & 15].map(|it| b"0123456789abcdef"[it as usize]);
                    self.json.extend([b'\\', b'u', b'0', b'0', high, low]);
                }
            }
            rest = &rest[at + 1..];
        }
        self.json.extend_from_slice(rest);
        Some(())
    }
    fn string(&mut self, text: &[u8]) -> Option<()> {
        self.json.push(b'"');
        self.characters(text)?;
        self.json.push(b'"');
        Some(())
    }
    fn list<T>(
        &mut self,
        [open, close]: [u8; 2],
        items: &[T],
        write: impl Fn(&mut Self, &T) -> Option<()>,
    ) -> Option<()> {
        self.stack.is_safe_to_recurse().then_some(())?;
        self.json.push(open);
        for (n, item) in items.iter().enumerate() {
            self.json.extend((n > 0).then_some(b','));
            write(self, item)?;
        }
        self.json.push(close);
        Some(())
    }
    fn members(&mut self, object: &E::ObjectJSON) -> Option<()> {
        self.list(*b"{}", object.properties(), |this, property| {
            this.string(&property.key)?;
            this.json.push(b':');
            this.value(&property.value)
        })
    }
    fn value(&mut self, value: &E::JsonValue) -> Option<()> {
        match value {
            E::JsonValue::Null => write!(self.json, "null").ok(),
            E::JsonValue::Boolean(x) => write!(self.json, "{x}").ok(),
            E::JsonValue::Number(x) => self.number(x.value()),
            E::JsonValue::String(x) => self.string(x),
            E::JsonValue::Object(object) => self.members(object),
            E::JsonValue::Array(list) => self.list(*b"[]", list.items(), Self::value),
        }
    }
    fn expr(&mut self, expr: &Expr) -> Option<()> {
        match expr.data {
            _ if self.alias_of(*expr).is_some() => None,
            Data::ENull(_) => self.value(&E::JsonValue::Null),
            Data::EBoolean(x) => self.value(&E::JsonValue::Boolean(x.value)),
            Data::ENumber(x) => self.number(x.value()),
            Data::EString(x) if x.next.is_some() || x.toml_datetime().is_some() => None,
            Data::EString(x) if x.is_utf8() => self.string(&x.data),
            Data::EString(x) => self.units(x.code_units().iter().copied()),
            Data::EArray(list) => self.list(*b"[]", list.slice(), Self::expr),
            Data::EObject(object) => self.list(*b"{}", object.properties.slice(), |this, it| {
                this.expr(&it.key.filter(|key| matches!(key.data, Data::EString(_)))?)?;
                this.json.push(b':');
                this.expr(&it.value?)
            }),
            Data::EArrayJSON(list) => self.list(*b"[]", list.items(), Self::value),
            Data::EObjectJSON(object) => self.members(&object),
            _ => None,
        }
    }
}

enum Failure {
    /// The log has the message.
    Syntax,
    Other,
}
impl Failure {
    fn new(is_syntax: bool) -> Self {
        if is_syntax { Self::Syntax } else { Self::Other }
    }
}
impl From<bun_parsers::Error> for Failure {
    fn from(error: bun_parsers::Error) -> Self {
        use bun_parsers::Error::{Alloc, StackOverflow};
        Self::new(!matches!(error, StackOverflow | Alloc(_)))
    }
}

type Outcome = Result<Vec<u8>, Failure>;

fn reply(root: Expr, has_aliases: bool, source: &Source) -> Outcome {
    let mut writer = Writer {
        has_aliases,
        seen: HashMap::default(),
        stack: StackCheck::init(),
        // Room takes no memory until it is used, but growing does.
        json: Vec::with_capacity(MAX_REPLY.min(source.contents().len() / 2 * 3 + 16)),
    };
    writer.json.push(Reply::Json as u8);
    if writer.expr(&root).is_none() || !strings::is_valid_utf8(&writer.json) {
        writer.seen = HashMap::default();
        writer.json.clear();
        writer.json.extend([Reply::Tokens as u8, b'[']);
        writer.tokens(root).ok_or(Failure::Other)?;
        writer.json.push(b']');
    }
    let fits = writer.json.len() < MAX_REPLY;
    fits.then_some(writer.json).ok_or(Failure::Other)
}

type Parse = fn(&Source, &Log, &Arena) -> Outcome;

fn parse_yaml(source: &Source, log: &Log, arena: &Arena) -> Outcome {
    let root = yaml::YAML::parse(source, log, arena, yaml::CyclicAliases::Allow)
        .map_err(|it| Failure::new(matches!(it, yaml::YamlParseError::SyntaxError)))?;
    reply(
        root,
        strings::contains_char(source.contents(), b'*'),
        source,
    )
}
fn parse_toml(source: &Source, log: &Log, arena: &Arena) -> Outcome {
    reply(toml::TOML::parse(source, log, arena, false)?, false, source)
}
fn parse_json5(source: &Source, log: &Log, arena: &Arena) -> Outcome {
    let root = json5::JSON5Parser::parse(source, log, arena)
        .map_err(|it| Failure::new(matches!(it, json5::ExternalError::SyntaxError)))?;
    reply(root, false, source)
}
fn parse_jsonc(source: &Source, log: &Log, _: &Arena) -> Outcome {
    let parsed = json::ParsedJson::parse_jsonc(source, log)?;
    reply(parsed.root, false, source)
}
fn parse_xml(source: &Source, log: &Log, arena: &Arena) -> Outcome {
    let options = xml::Options {
        compact: true,
        encoding: xml::InputEncoding::Text,
    };
    reply(xml::XML::parse(source, log, arena, options)?, false, source)
}

struct OwnedReply(Vec<u8>);

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__freeReply(_: Box<OwnedReply>) {}

/// The kinds are in `formats.js`. The result owns the bytes in `out`, and `None` leaves the text to the engine.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__parseData(
    kind: usize,
    text: &Units,
    out: &mut Units,
) -> Option<Box<OwnedReply>> {
    let parse: Parse = match kind {
        0 => parse_yaml,
        1 => parse_toml,
        2 => parse_json5,
        3 => parse_jsonc,
        _ => parse_xml,
    };
    let arena = Arena::default();
    let mut allocator = bun_ast::ASTMemoryAllocator::borrowing(&arena);
    let _scope = allocator.enter();
    let mut log = Log::init();
    let source = Source::init_path_string(&b"input"[..], text.bytes());
    let mut owner = Box::new(OwnedReply(match parse(&source, &log, &arena) {
        Ok(reply) => reply,
        Err(Failure::Other) => return None,
        Err(Failure::Syntax) => {
            let mut messages = log.msgs.get_mut().iter();
            let message = messages.find(|it| it.kind == bun_ast::Kind::Err)?;
            [&[Reply::Error as u8], &message.data.text[..]].concat()
        }
    }));
    (out.length, out.data) = (owner.0.len(), NonNull::from(&mut owner.0[..]).cast());
    Some(owner)
}

/// The bits are in `markdown.js`. No reply leaves the text to the engine.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__markdownToHTML(text: &Units, given: u32, on: u32, out: &Sink) {
    use bun_md::root as md;
    let mut options = md::Options::default();
    let mut strikethrough = true;
    let flags = [
        &mut options.permissive_autolinks,
        &mut options.permissive_url_autolinks,
        &mut options.permissive_www_autolinks,
        &mut options.permissive_email_autolinks,
        &mut options.heading_ids,
        &mut options.autolink_headings,
        &mut options.tables,
        &mut strikethrough,
        &mut options.tasklists,
        &mut options.hard_soft_breaks,
        &mut options.wiki_links,
        &mut options.underline,
        &mut options.latex_math,
        &mut options.collapse_whitespace,
        &mut options.permissive_atx_headers,
        &mut options.no_indented_code_blocks,
        &mut options.no_html_blocks,
        &mut options.no_html_spans,
        &mut options.tag_filter,
    ];
    for (bit, flag) in flags.into_iter().enumerate() {
        if given >> bit & 1 != 0 {
            *flag = on >> bit & 1 != 0;
        }
    }
    if !strikethrough {
        options.strikethrough = md::Strikethrough::Off;
    }
    if let Ok(html) = md::render_to_html_with_options(text.bytes(), options) {
        out.text::<u8>(&html);
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__isNameInJSON5(text: &Units) -> bool {
    use bun_parsers::json5::identifier::{is_identifier_part, is_identifier_start};
    fn is_name<T: Copy + Into<u32>>(text: &[T]) -> bool {
        text.split_first().is_some_and(|(&first, rest)| {
            is_identifier_start(first.into())
                && rest.iter().all(|&it| is_identifier_part(it.into()))
        })
    }
    match text.units() {
        strings::CodeUnits::U8(text) => is_name(text),
        strings::CodeUnits::U16(text) => is_name(text),
    }
}
