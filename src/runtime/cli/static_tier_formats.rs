//! The parsers of data formats without the engine, for `packages/bun-static/runtime/system/formats.js`.

use bun_alloc::Arena;
use bun_alloc::ast_alloc::{self, AstAllocState};
use bun_ast::{E, Expr, Log, Source, StoreRef, expr::Data};
use bun_collections::{HashMap, VecExt};
use bun_core::strings;
use bun_parsers::{json, json5, toml, xml, yaml};

use super::{Sink, Units};

/// As in `Natives.h`. The members of a collection follow it, each key before its value.
#[repr(C)]
struct Node {
    kind: Kind,
    /// Of a text or a collection. An alias has the position of its collection among all of them, and a number its bits.
    size: u64,
    /// Until the next node is asked for.
    text: *const u8,
}
#[repr(u8)]
enum Kind {
    /// Only the engine can make it.
    Unknown,
    Error,
    Null,
    Boolean,
    Number,
    Latin1,
    Utf8,
    Utf16,
    Alias,
    Sequence,
    Mapping,
}
impl Kind {
    fn with(self, size: usize) -> Node {
        Node {
            kind: self,
            size: size as u64,
            text: core::ptr::null(),
        }
    }
    fn of<T>(self, text: &[T]) -> Node {
        Node {
            text: text.as_ptr().cast(),
            ..self.with(text.len())
        }
    }
}

#[derive(Clone, Copy)]
enum Collection {
    Array(StoreRef<E::Array>),
    Object(StoreRef<E::Object>),
    ArrayOfRows(StoreRef<E::ArrayJSON>),
    ObjectOfRows(StoreRef<E::ObjectJSON>),
}

/// A tree, which points into its text, and how far it has been read.
#[derive(Default)]
struct Document {
    root: Option<Expr>,
    message: Option<Vec<u8>>,
    /// Each with the members that are left. A property counts as two.
    open: Vec<(Collection, core::ops::Range<usize>)>,
    /// The position of each collection by its address, if there may be aliases.
    seen: Option<HashMap<usize, usize>>,
    units: Vec<u16>,
    // These own the tree.
    texts: Texts,
    state: Option<Box<AstAllocState>>,
    arena: Arena,
}

/// What the texts of a tree may point into, besides the source and the arena.
#[derive(Default)]
struct Texts {
    /// Unless it is UTF-8.
    encoding: Option<E::StrEncoding>,
    rows: Option<json::ParsedJson>,
    copy: Vec<u8>,
}

impl Drop for Document {
    fn drop(&mut self) {
        if let Some(state) = self.state.take() {
            ast_alloc::release_state(state);
        }
    }
}

impl Document {
    #[inline(always)]
    fn text(&mut self, text: &[u8]) -> Node {
        if matches!(self.texts.encoding, Some(E::StrEncoding::Utf16)) {
            return Node {
                text: text.as_ptr(),
                ..Kind::Utf16.with(text.len() / 2)
            };
        }
        if self.texts.encoding.is_some() || strings::is_all_ascii(text) {
            return Kind::Latin1.of(text);
        }
        if strings::is_valid_utf8(text) {
            return Kind::Utf8.of(text);
        }
        // An escape can make a lone surrogate.
        self.units.clear();
        self.units.reserve(text.len());
        self.units.extend(strings::wtf8_decoded_units(text));
        Kind::Utf16.of(&self.units)
    }
    fn collection(&mut self, collection: Collection) -> Node {
        use Collection::{Array, ArrayOfRows, Object, ObjectOfRows};
        use Kind::{Mapping, Sequence};
        let (kind, count, address) = match collection {
            Array(it) => (Sequence, it.slice().len(), it.as_ptr().addr()),
            Object(it) => (Mapping, 2 * it.properties.slice().len(), it.as_ptr().addr()),
            ArrayOfRows(it) => (Sequence, it.items().len(), it.as_ptr().addr()),
            ObjectOfRows(it) => (Mapping, 2 * it.properties().len(), it.as_ptr().addr()),
        };
        if let Some(seen) = &mut self.seen {
            if let Some(&position) = seen.get(&address) {
                return Kind::Alias.with(position);
            }
            seen.put(address, seen.len());
        }
        self.open.push((collection, 0..count));
        kind.with(count)
    }
    fn value(&mut self, value: &E::JsonValue) -> Node {
        match value {
            E::JsonValue::Null => Kind::Null.with(0),
            E::JsonValue::Boolean(x) => Kind::Boolean.with(usize::from(*x)),
            E::JsonValue::Number(x) => Kind::Number.with(x.value().to_bits() as usize),
            E::JsonValue::String(x) => self.text(x),
            E::JsonValue::Array(it) => self.collection(Collection::ArrayOfRows(*it)),
            E::JsonValue::Object(it) => self.collection(Collection::ObjectOfRows(*it)),
        }
    }
    #[inline(always)]
    fn expr(&mut self, expr: &Expr) -> Option<Node> {
        Some(match expr.data {
            Data::ENull(_) => self.value(&E::JsonValue::Null),
            Data::EBoolean(x) => self.value(&E::JsonValue::Boolean(x.value)),
            Data::ENumber(x) => self.value(&E::JsonValue::Number(x)),
            Data::EString(x) if x.next.is_some() || x.toml_datetime().is_some() => return None,
            Data::EString(x) if x.is_utf8() => self.text(&x.data),
            Data::EString(x) => Kind::Utf16.of(x.slice16()),
            Data::EArray(it) => self.collection(Collection::Array(it)),
            Data::EObject(it) => self.collection(Collection::Object(it)),
            Data::EArrayJSON(it) => self.collection(Collection::ArrayOfRows(it)),
            Data::EObjectJSON(it) => self.collection(Collection::ObjectOfRows(it)),
            _ => return None,
        })
    }
    fn next(&mut self) -> Option<Node> {
        while let Some((collection, left)) = self.open.last_mut() {
            let Some(n) = left.next() else {
                self.open.pop();
                continue;
            };
            let is_key = n % 2 == 0;
            return match *collection {
                Collection::Array(it) => self.expr(&it.slice()[n]),
                Collection::Object(it) if is_key => {
                    self.expr(it.properties.slice()[n / 2].key.as_ref()?)
                }
                Collection::Object(it) => self.expr(it.properties.slice()[n / 2].value.as_ref()?),
                Collection::ArrayOfRows(it) => Some(self.value(&it.items()[n])),
                Collection::ObjectOfRows(it) if is_key => {
                    Some(self.text(&it.properties()[n / 2].key))
                }
                Collection::ObjectOfRows(it) => Some(self.value(&it.properties()[n / 2].value)),
            };
        }
        match self.root.take() {
            Some(root) => self.expr(&root),
            None => Some(Kind::Error.of(self.message.as_ref()?)),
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

/// This parser reads a string as it is, and its tree has the same encoding. As in `XMLObject.rs`.
fn parse_xml(
    text: &Units,
    log: &mut Log,
    arena: &Arena,
    texts: &mut Texts,
) -> Result<Expr, bun_parsers::Error> {
    use xml::InputEncoding::{Latin1, Text};
    let options = |encoding| xml::Options {
        compact: true,
        encoding,
    };
    if let strings::CodeUnits::U16(units) = text.units() {
        texts.encoding = Some(E::StrEncoding::Utf16);
        let source = source_of(bun_core::slice_as_bytes(units));
        return xml::XML::parse_utf16(&source, units, log, arena, options(Text));
    }
    let result = xml::XML::parse(&source_of(text.bytes()), log, arena, options(Latin1));
    if !matches!(result, Err(bun_parsers::Error::NeedsWiderEncoding)) {
        texts.encoding = Some(E::StrEncoding::Latin1);
        return result;
    }
    texts.copy = strings::allocate_latin1_into_utf8(text.bytes());
    *log = Log::init();
    xml::XML::parse(&source_of(&texts.copy), log, arena, options(Text))
}

fn source_of(text: &[u8]) -> Source<'_> {
    Source::init_path_string(&b"input"[..], text)
}

/// The formats are in `formats.js`.
fn parse(
    format: usize,
    text: &Units,
    log: &mut Log,
    arena: &Arena,
    texts: &mut Texts,
) -> Result<Expr, Failure> {
    let source = &source_of(text.bytes());
    Ok(match format {
        0 => yaml::YAML::parse(source, log, arena, yaml::CyclicAliases::Allow)
            .map_err(|it| Failure::new(matches!(it, yaml::YamlParseError::SyntaxError)))?,
        1 => toml::TOML::parse(source, log, arena, false)?,
        2 => json5::JSON5Parser::parse(source, log, arena)
            .map_err(|it| Failure::new(matches!(it, json5::ExternalError::SyntaxError)))?,
        3 => {
            texts
                .rows
                .insert(json::ParsedJson::parse_jsonc(source, log)?)
                .root
        }
        _ => parse_xml(text, log, arena, texts)?,
    })
}

/// The text has to outlast the result.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__parseDocument(
    format: usize,
    text: &Units,
    has_aliases: bool,
) -> Box<Document> {
    let mut document = Box::<Document>::default();
    let it = &mut *document;
    it.seen = has_aliases.then(HashMap::default);
    let mut allocator = bun_ast::ASTMemoryAllocator::borrowing(&it.arena);
    {
        let _scope = allocator.enter();
        let mut log = Log::init();
        match parse(format, text, &mut log, &it.arena, &mut it.texts) {
            Ok(root) => it.root = Some(root),
            Err(Failure::Other) => {}
            Err(Failure::Syntax) => {
                let mut messages = log.msgs.get_mut().iter();
                let message = messages.find(|it| it.kind == bun_ast::Kind::Err);
                it.message = message.map(|it| it.data.text.to_vec());
            }
        }
    }
    it.state = allocator.into_ast_state();
    document
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__nextNode(document: &mut Document) -> Node {
    document.next().unwrap_or_else(|| Kind::Unknown.with(0))
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__freeDocument(_: Box<Document>) {}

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
