//! The parsers of data formats without the engine, for `packages/bun-static/runtime/system/formats.js`.

use std::io::Write as _;

use bun_alloc::Arena;
use bun_ast::{E, Expr, Log, Source, expr::Data};
use bun_collections::{HashMap, VecExt};
use bun_core::{StackCheck, strings};
use bun_parsers::{json, json5, toml, xml, yaml};

use super::{Sink, Units};

/// As in `formats.js`. An operand follows each.
enum Token {
    Error,
    Json,
    Constant,
    Scalar,
    Alias,
    Sequence,
    Mapping,
}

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

    fn tokens(&mut self, expr: Expr, out: &Sink) -> Option<()> {
        self.stack.is_safe_to_recurse().then_some(())?;
        if let Some(position) = self.alias_of(expr) {
            out.numbers(&[Token::Alias as usize, position]);
            return Some(());
        }
        match expr.data {
            Data::ENull(_) => out.numbers(&[Token::Constant as usize, 2]),
            Data::EBoolean(x) => out.numbers(&[Token::Constant as usize, x.value.into()]),
            Data::ENumber(x) => {
                out.numbers(&[Token::Scalar as usize]);
                (out.number)(out.list, x.value());
            }
            Data::EString(x) if x.next.is_none() && x.toml_datetime().is_none() => {
                out.numbers(&[Token::Scalar as usize]);
                // An escape can make a lone surrogate.
                if x.is_utf8() && strings::is_valid_utf8(&x.data) {
                    out.text(x.data.slice());
                } else if x.is_utf8() {
                    out.text::<u16>(&Vec::from_iter(strings::wtf8_decoded_units(&x.data)));
                } else {
                    out.text(&x.code_units());
                }
            }
            Data::EArray(list) => {
                out.numbers(&[Token::Sequence as usize, list.slice().len()]);
                for &item in list.slice() {
                    self.tokens(item, out)?;
                }
            }
            Data::EObject(object) => {
                out.numbers(&[Token::Mapping as usize, object.properties.slice().len()]);
                for property in object.properties.slice() {
                    self.tokens(property.key?, out)?;
                    self.tokens(property.value?, out)?;
                }
            }
            _ => return None,
        }
        Some(())
    }

    // JSON.parse makes objects much faster than anything in JavaScript.

    fn number(&mut self, x: f64) -> Option<()> {
        match x {
            f64::INFINITY => write!(self.json, "1e999"),
            f64::NEG_INFINITY => write!(self.json, "-1e999"),
            _ if x.is_nan() => return None,
            _ if (x as i32 as f64).to_bits() == x.to_bits() => write!(self.json, "{}", x as i32),
            _ if (1e-6..1e21).contains(&x.abs()) => write!(self.json, "{x}"),
            _ => write!(self.json, "{x:e}"),
        }
        .ok()
    }
    fn string(&mut self, text: &[u8]) -> Option<()> {
        self.json.push(b'"');
        let mut rest = text;
        while let Some(at) = rest
            .iter()
            .position(|it| matches!(it, b'"' | b'\\' | ..b' '))
        {
            let [high, low] =
                [rest[at] >> 4, rest[at] & 15].map(|it| b"0123456789abcdef"[it as usize]);
            self.json.extend_from_slice(&rest[..at]);
            self.json.extend([b'\\', b'u', b'0', b'0', high, low]);
            rest = &rest[at + 1..];
        }
        self.json.extend_from_slice(rest);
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
            Data::EString(x) if x.is_utf8() && x.next.is_none() && x.toml_datetime().is_none() => {
                self.string(&x.data)
            }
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

fn reply(root: Expr, has_aliases: bool, out: &Sink) -> Result<(), Failure> {
    let mut writer = Writer {
        has_aliases,
        seen: HashMap::default(),
        stack: StackCheck::init(),
        json: Vec::new(),
    };
    if writer.expr(&root).is_some()
        && writer.json.len() < 1 << 27
        && strings::is_valid_utf8(&writer.json)
    {
        out.numbers(&[Token::Json as usize]);
        out.text(&writer.json);
        return Ok(());
    }
    (writer.seen, writer.json) = Default::default();
    writer.tokens(root, out).ok_or(Failure::Other)
}

type Parse = fn(&Source, &Log, &Arena, &Sink) -> Result<(), Failure>;

fn parse_yaml(source: &Source, log: &Log, arena: &Arena, out: &Sink) -> Result<(), Failure> {
    let root = yaml::YAML::parse(source, log, arena, yaml::CyclicAliases::Allow)
        .map_err(|it| Failure::new(matches!(it, yaml::YamlParseError::SyntaxError)))?;
    reply(root, true, out)
}
fn parse_toml(source: &Source, log: &Log, arena: &Arena, out: &Sink) -> Result<(), Failure> {
    reply(toml::TOML::parse(source, log, arena, false)?, false, out)
}
fn parse_json5(source: &Source, log: &Log, arena: &Arena, out: &Sink) -> Result<(), Failure> {
    let root = json5::JSON5Parser::parse(source, log, arena)
        .map_err(|it| Failure::new(matches!(it, json5::ExternalError::SyntaxError)))?;
    reply(root, false, out)
}
fn parse_jsonc(source: &Source, log: &Log, _: &Arena, out: &Sink) -> Result<(), Failure> {
    let parsed = json::ParsedJson::parse_jsonc(source, log)?;
    reply(parsed.root, false, out)
}
fn parse_xml(source: &Source, log: &Log, arena: &Arena, out: &Sink) -> Result<(), Failure> {
    let options = xml::Options {
        compact: true,
        encoding: xml::InputEncoding::Text,
    };
    reply(xml::XML::parse(source, log, arena, options)?, false, out)
}

/// The kinds are in `formats.js`. False leaves the text to the engine.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__parseData(kind: usize, text: &Units, out: &Sink) -> bool {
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
    let result = parse(&source, &log, &arena, out);
    let Err(Failure::Syntax) = result else {
        return result.is_ok();
    };
    let mut messages = log.msgs.get_mut().iter();
    let Some(message) = messages.find(|it| it.kind == bun_ast::Kind::Err) else {
        return false;
    };
    out.numbers(&[Token::Error as usize]);
    out.text::<u8>(&message.data.text);
    true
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
