//! Markdown.
//!
//! The specification is Prettier's `src/language-markdown`, which parses with micromark. The parser is Bun's own, `bun_md`.
//!
//! ```text
//! text ─ bun_md ─→ events ─ parse ─→ Tree (mdast) ─ preprocess ─→ sentences ─ printer ─→ the document of `css::doc`
//! ```

pub mod ast;
pub(crate) mod embed;
mod parse;
mod preprocess;
mod printer;
mod spans;
mod strings;
mod unicode_tables;

use crate::css::doc;
use crate::front_matter;
use crate::options::{EmbeddedLanguageFormatting, LineEnding, LineWidth, MdxBlock, ScriptLanguage};
use crate::range::{Offsets, write_with_line_ending};
use crate::stack::Stack;
use crate::text::BOM;
use crate::{FormatError, FormatOptions, css, html, json};

/// True if Prettier treats the file at `path` as Markdown.
pub fn is_markdown_path(path: &[u8]) -> bool {
    const EXTENSIONS: [&[u8]; 10] = [
        b".md",
        b".livemd",
        b".markdown",
        b".mdown",
        b".mdwn",
        b".mkd",
        b".mkdn",
        b".mkdown",
        b".ronn",
        b".scd",
    ];
    let name = bun_lint::paths::file_name(path).to_ascii_lowercase();
    matches!(&name[..], b"contents.lr" | b"readme")
        || EXTENSIONS.iter().any(|extension| name.ends_with(extension))
        || name.ends_with(b".workbook")
}

pub fn is_mdx_path(path: &[u8]) -> bool {
    path.len() >= 4 && path[path.len() - 4..].eq_ignore_ascii_case(b".mdx")
}

/// Stand-ins for a code block's language: JSX in MDX, `import` and `export` in MDX.
const MDX_JSX: &[u8] = b"\0jsx";
const MDX_ES_SYNTAX: &[u8] = b"\0es";

/// Everything that's allocated to format a text. It's reused for the next one.
#[derive(Default)]
pub struct Scratch {
    tree: ast::Tree,
}

/// Fills `tree` with the syntax tree of `text`, a description in a JSDoc comment. Returns the root.
pub(crate) fn parse_plain(text: &[u8], tree: &mut ast::Tree) -> Option<ast::NodeId> {
    parse::parse_lines(text, tree, parse::Syntax::Plain, 0)
}

/// `normalizeIdentifier(label).toLowerCase()`, with micromark's `normalizeIdentifier`. It's the `identifier` of a node
/// with that label.
pub fn identifier_of(label: &[u8]) -> Vec<u8> {
    let mut identifier = Vec::new();
    strings::push_lowercase(&strings::normalize_identifier(label), &mut identifier);
    identifier
}

/// The syntax extensions to enable on top of CommonMark.
#[derive(Copy, Clone, PartialEq, Eq, Debug, Default)]
pub struct Extensions {
    /// Tables, strikethrough, footnotes, task lists and autolink literals.
    pub gfm: bool,
    /// Inline `$a$`, and blocks fenced with `$$`.
    pub math: bool,
    /// A line with three of this character is a front matter fence.
    pub front_matter: Option<u8>,
}

/// The start and end of the front matter's content in `text`, and the end of its closing fence.
fn front_matter_between(text: &[u8], marker: u8) -> Option<(usize, usize, usize)> {
    let line_end = |from: usize| {
        let rest = text.get(from..).unwrap_or_default();
        from + bun_core::strings::index_of_char_usize(rest, b'\n').unwrap_or(rest.len())
    };
    let is_fence = |line: &[u8]| {
        line.len() >= 3
            && line[..3].iter().all(|&byte| byte == marker)
            && line[3..].iter().all(|byte| matches!(byte, b' ' | b'\t'))
    };
    let first_end = line_end(0);
    if !is_fence(&text[..first_end]) {
        return None;
    }
    let mut start = first_end + 1;
    while start <= text.len() {
        let end = line_end(start);
        if is_fence(&text[start..end]) {
            return Some((first_end + 1, (start - 1).max(first_end + 1), end));
        }
        start = end + 1;
    }
    None
}

/// The text in the form that the parser expects: every line break is `\n` and every NUL is U+FFFD.
#[derive(Default)]
struct NormalizedText {
    bytes: Vec<u8>,
    /// The offset in `bytes` of each replacement that changed the length, and how many more bytes the original text has
    /// up to the end of that replacement.
    changes: Vec<(u32, i32)>,
    /// The offsets in `bytes` of the U+FFFD that replaced a NUL.
    replaced: Vec<u32>,
}

impl NormalizedText {
    const REPLACEMENT: &[u8] = "\u{FFFD}".as_bytes();

    fn push_replacement(&mut self, bytes: &[u8], len_in_text: usize) {
        if bytes.len() != len_in_text {
            let at = self.bytes.len() as u32;
            let more = self.changes.last().map_or(0, |it| it.1);
            self.changes
                .push((at, more + len_in_text as i32 - bytes.len() as i32));
        }
        self.bytes.extend_from_slice(bytes);
    }

    fn new(mut rest: &[u8]) -> NormalizedText {
        let mut this = NormalizedText::default();
        this.bytes.reserve(rest.len());
        while let Some(at) = bun_core::strings::index_of_any(rest, b"\r\0") {
            this.bytes.extend_from_slice(&rest[..at]);
            let len = 1 + usize::from(rest[at..].starts_with(b"\r\n"));
            match rest[at] {
                0 => {
                    this.replaced.push(this.bytes.len() as u32);
                    this.push_replacement(NormalizedText::REPLACEMENT, 1);
                }
                _ => this.push_replacement(b"\n", len),
            }
            rest = &rest[at + len..];
        }
        this.bytes.extend_from_slice(rest);
        this
    }

    /// Converts an offset in `bytes` to an offset in the original text.
    fn offset_in_text(&self, offset: u32) -> u32 {
        match self.changes.partition_point(|it| it.0 < offset) {
            0 => offset,
            count => offset.wrapping_add_signed(self.changes[count - 1].1),
        }
    }

    fn has_replaced(&self, start: u32, end: u32) -> bool {
        let first = self.replaced.partition_point(|&at| at < start);
        self.replaced.get(first).is_some_and(|&at| at < end)
    }
}

/// Fills `tree` with the mdast of `text`, which can have any kind of line break, and returns the root. Offsets in the
/// tree are offsets into `text`. In a string that isn't a plain range of `text`, every line break is `\n`, except in
/// the ones that [`ast::Tree::restore_line_breaks`] handles.
pub fn parse_to_mdast(text: &[u8], with: Extensions, tree: &mut ast::Tree) -> Option<ast::NodeId> {
    let as_read = bun_core::strings::index_of_any(text, b"\r\0").map(|_| NormalizedText::new(text));
    let read: &[u8] = as_read.as_ref().map_or(text, |it| &it.bytes);

    let front_matter = (with.front_matter).and_then(|marker| front_matter_between(read, marker));
    let syntax = parse::Syntax::CommonMark {
        gfm: with.gfm,
        math: with.math,
    };
    let root = parse::parse_lines(read, tree, syntax, front_matter.map_or(0, |it| it.2 + 1))?;
    if let Some((start, end, fence_end)) = front_matter {
        let node = tree.add(ast::Kind::FrontMatter, 0, fence_end as u32);
        if let Some(node) = tree.get_mut(node) {
            node.value = ast::Str::source(start as u32, end as u32);
        }
        tree.prepend(root, node);
    }
    if let Some(as_read) = &as_read {
        tree.map_offsets(
            |offset| as_read.offset_in_text(offset),
            |start, end, out| {
                let has_replaced = as_read.has_replaced(start, end);
                if has_replaced {
                    out.extend_from_slice(&read[start as usize..end as usize]);
                }
                has_replaced
            },
        );
        tree.restore_line_breaks(text);
    }
    Some(root)
}

/// Prettier's `parser` for code in another language.
#[derive(Copy, Clone)]
pub(crate) enum EmbeddedParser {
    /// `babel`, `typescript`
    Script(ScriptLanguage),
    Flow,
    Json(json::Parser),
    Css(css::Parser),
    Html(html::Parser),
    Markdown(Parser),
    GraphQl,
    Handlebars,
    Yaml,
    Svelte,
}

/// Prettier's `inferParser(options, { language })`: the parser for code in `language`.
pub(crate) fn infer_parser(language: &[u8], options: &FormatOptions) -> Option<EmbeddedParser> {
    options.note_language(language);
    Some(match language {
        // Language names, then their aliases, then file extensions.
        b"json.stringify" | b"geojson" | b"jsonl" | b"sarif" | b"topojson" | b"importmap" => {
            EmbeddedParser::Json(json::Parser::JsonStringify)
        }
        b"json" | b"4DForm" | b"4DProject" | b"avsc" | b"gltf" | b"har" | b"ice"
        | b"JSON-tmLanguage" | b"json.example" | b"mcmeta" | b"slnlaunch" | b"tact"
        | b"tfstate" | b"tfstate.backup" | b"webapp" | b"webmanifest" | b"yy" | b"yyp" => {
            EmbeddedParser::Json(json::Parser::Json)
        }
        b"jsonc"
        | b"code-snippets"
        | b"code-workspace"
        | b"hujson"
        | b"sublime-build"
        | b"sublime-color-scheme"
        | b"sublime-commands"
        | b"sublime-completions"
        | b"sublime-keymap"
        | b"sublime-macro"
        | b"sublime-menu"
        | b"sublime-mousemap"
        | b"sublime-project"
        | b"sublime-settings"
        | b"sublime-theme"
        | b"sublime-workspace"
        | b"sublime_metrics"
        | b"sublime_session" => EmbeddedParser::Json(json::Parser::Jsonc),
        b"json5" => EmbeddedParser::Json(json::Parser::Json5),
        b"javascript" | b"jsx" | b"js" | b"node" | b"_js" | b"bones" | b"cjs" | b"es" | b"es6"
        | b"gs" | b"jake" | b"jsb" | b"jscad" | b"jsfl" | b"jslib" | b"jsm" | b"jspre" | b"jss"
        | b"mjs" | b"njs" | b"pac" | b"sjs" | b"ssjs" | b"xsjs" | b"xsjslib" | b"start.frag"
        | b"end.frag" | b"wxs" => EmbeddedParser::Script(ScriptLanguage::JavaScript),
        b"flow" | b"js.flow" => EmbeddedParser::Flow,
        b"typescript" | b"tsx" | b"ts" | b"typescriptreact" | b"cts" | b"mts" => {
            EmbeddedParser::Script(ScriptLanguage::TypeScript)
        }
        b"graphql" | b"gql" | b"graphqls" => EmbeddedParser::GraphQl,
        b"handlebars" | b"hbs" | b"htmlbars" => EmbeddedParser::Handlebars,
        b"mdx" => EmbeddedParser::Markdown(Parser::Mdx),
        b"html" | b"hta" | b"htm" | b"html.hl" | b"inc" | b"xht" => {
            EmbeddedParser::Html(html::Parser::Html)
        }
        // `xhtml` is an alias of two languages, and this is the first.
        b"angular" | b"xhtml" | b"component.html" => EmbeddedParser::Html(html::Parser::Angular),
        b"vue" => EmbeddedParser::Html(html::Parser::Vue),
        b"lightning web components" | b"LWC" | b"lwc" => EmbeddedParser::Html(html::Parser::Lwc),
        b"mjml" | b"MJML" => EmbeddedParser::Html(html::Parser::Mjml),
        b"markdown" | b"md" | b"pandoc" | b"livemd" | b"mdown" | b"mdwn" | b"mkd" | b"mkdn"
        | b"mkdown" | b"ronn" | b"scd" | b"workbook" => EmbeddedParser::Markdown(Parser::Markdown),
        b"css" | b"postcss" | b"wxss" | b"pcss" => EmbeddedParser::Css(css::Parser::Css),
        b"less" | b"less-css" => EmbeddedParser::Css(css::Parser::Less),
        b"scss" => EmbeddedParser::Css(css::Parser::Scss),
        b"yaml" | b"yml" | b"mir" | b"reek" | b"rviz" | b"sublime-syntax" | b"syntax"
        | b"yaml-tmlanguage" | b"yaml.sed" | b"yml.mysql" => EmbeddedParser::Yaml,
        _ => return None,
    })
}

/// oxfmt's `route`: the parser for a code block in `language`. The names are Shiki's. A block with any other name is
/// left as is.
pub(crate) fn oxfmt_parser_for(language: &[u8]) -> Option<EmbeddedParser> {
    Some(match language {
        b"graphql" | b"gql" => EmbeddedParser::GraphQl,
        b"css" | b"postcss" => EmbeddedParser::Css(css::Parser::Css),
        b"scss" => EmbeddedParser::Css(css::Parser::Scss),
        b"less" => EmbeddedParser::Css(css::Parser::Less),
        b"yaml" | b"yml" => EmbeddedParser::Yaml,
        b"json" => EmbeddedParser::Json(json::Parser::Json),
        b"jsonc" => EmbeddedParser::Json(json::Parser::Jsonc),
        b"json5" => EmbeddedParser::Json(json::Parser::Json5),
        b"html" => EmbeddedParser::Html(html::Parser::Html),
        b"angular" | b"angular-html" => EmbeddedParser::Html(html::Parser::Angular),
        b"vue" => EmbeddedParser::Html(html::Parser::Vue),
        b"handlebars" | b"hbs" => EmbeddedParser::Handlebars,
        b"mdx" => EmbeddedParser::Markdown(Parser::Mdx),
        b"markdown" | b"md" => EmbeddedParser::Markdown(Parser::Markdown),
        b"javascript" | b"js" | b"jsx" | b"mjs" | b"cjs" => {
            EmbeddedParser::Script(ScriptLanguage::JavaScript)
        }
        b"typescript" | b"angular-ts" | b"ts" | b"tsx" | b"mts" | b"cts" => {
            EmbeddedParser::Script(ScriptLanguage::TypeScript)
        }
        _ => return None,
    })
}

/// Formats `code`, the content of a code block in `language`, for lines of `width` columns.
fn format_embedded(
    language: &[u8],
    code: &[u8],
    width: usize,
    options: &FormatOptions,
    is_in_template: bool,
    format_block: Option<&mut FormatBlock<'_>>,
) -> Option<Vec<u8>> {
    // Nothing to format: empty front matter.
    if language.is_empty() {
        return Some(Vec::new());
    }
    let mdx = match language {
        MDX_JSX => Some(MdxBlock::Jsx),
        MDX_ES_SYNTAX => Some(MdxBlock::EsSyntax),
        _ => None,
    };
    let is_oxfmt = options.flavor.is_oxfmt();
    let parser = match language {
        _ if mdx.is_some() => EmbeddedParser::Script(ScriptLanguage::JavaScript),
        // A plugin's language, which oxfmt supports too.
        b"svelte" if options.svelte.is_on => EmbeddedParser::Svelte,
        _ if is_oxfmt => oxfmt_parser_for(language)?,
        b"angular-ts" => EmbeddedParser::Script(ScriptLanguage::TypeScript),
        b"angular-html" => EmbeddedParser::Html(html::Parser::Angular),
        _ => infer_parser(language, options)?,
    };
    let in_fragment;
    let code = match mdx {
        Some(MdxBlock::Jsx) => {
            in_fragment = [b"<$>", code, b"</$>"].concat();
            &in_fragment[..]
        }
        Some(MdxBlock::EsSyntax) | None => code,
    };
    // Prettier's parsers treat it as whitespace.
    let code = code.strip_prefix(BOM).unwrap_or(code);
    // These parsers reject empty input as a syntax error. Only an empty whole file never reaches them.
    if matches!(
        parser,
        EmbeddedParser::Json(
            json::Parser::Json | json::Parser::Json5 | json::Parser::JsonStringify
        ) | EmbeddedParser::GraphQl
    ) && bun_core::strings::trim_js_whitespace_start(code).is_empty()
    {
        return None;
    }
    // Prettier keeps the name of the Markdown file for these.
    let parser_name: Option<&[u8]> = match (parser, language) {
        (EmbeddedParser::Flow, _) => Some(b"flow"),
        (_, b"ts" | b"typescript" | b"tsx") => None,
        (EmbeddedParser::Script(ScriptLanguage::TypeScript), _) if !is_oxfmt => Some(b"typescript"),
        _ => None,
    };
    let options = FormatOptions {
        line_width: LineWidth(width.clamp(1, u32::MAX as usize) as u32),
        line_ending: LineEnding::Lf,
        parser: parser_name.map(Into::into),
        filepath: None,
        range_start: None,
        range_end: None,
        cursor_offset: None,
        insert_pragma: false,
        require_pragma: false,
        check_ignore_pragma: false,
        is_in_markdown: true,
        mdx,
        ..options.clone()
    };
    let mut out = Vec::new();
    let is_done = match parser {
        EmbeddedParser::Json(parser) => {
            json::format(code, parser, &options, &mut Default::default(), &mut out).is_ok()
        }
        EmbeddedParser::Css(parser) => {
            css::format(code, parser, &options, &mut Default::default(), &mut out).is_ok()
        }
        EmbeddedParser::Html(_) if !options.embedded_html => false,
        EmbeddedParser::Html(parser) => {
            let scratch = &mut Default::default();
            html::format(b"", code, parser, &options, scratch, &mut out).is_ok()
        }
        EmbeddedParser::GraphQl => {
            crate::graphql::format(code, &options, &mut Default::default(), &mut out).is_ok()
        }
        EmbeddedParser::Handlebars => {
            crate::handlebars::format(code, &options, None, &mut Default::default(), &mut out)
                .is_ok()
        }
        EmbeddedParser::Yaml => {
            crate::yaml::format(code, &options, &mut Default::default(), &mut out).is_ok()
        }
        EmbeddedParser::Svelte => {
            let scratch = &mut Default::default();
            crate::svelte::format(b"", code, &options, None, scratch, &mut out).is_ok()
        }
        EmbeddedParser::Markdown(parser) => {
            let mode = Mode {
                is_in_template,
                parser,
            };
            let scratch = &mut Default::default();
            format_in(code, &options, scratch, &mut out, mode, format_block).is_ok()
        }
        EmbeddedParser::Script(_) | EmbeddedParser::Flow => {
            // The file name identifies the dialect.
            let path: &[u8] = match language {
                _ if parser_name.is_some() => b"dummy.md",
                b"javascript" | b"js" if is_oxfmt => b"dummy.js",
                b"mjs" if is_oxfmt => b"dummy.mjs",
                b"cjs" if is_oxfmt => b"dummy.cjs",
                b"tsx" => b"dummy.tsx",
                b"mts" => b"dummy.mts",
                b"cts" => b"dummy.cts",
                b"ts" | b"typescript" | b"angular-ts" => b"dummy.ts",
                _ => b"dummy.jsx",
            };
            match (format_block, options.format_javascript) {
                (Some(format), _) => format(path, code, &options, &mut out),
                (None, Some(format)) => format(path, code, &options, &mut out),
                (None, None) => false,
            }
        }
    };
    is_done.then_some(out)
}

/// True if a comment with `@` and one of `pragmas` is at the start of `text`, after the front matter.
fn has_pragma(text: &[u8], pragmas: [&[u8]; 2]) -> bool {
    let content = &text[front_matter::parse(text).map_or(0, |it| it.end)..];
    let content = bun_core::strings::trim_js_whitespace_start(content);
    let strip_pragma = |text: &'_ [u8]| -> Option<usize> {
        let name = text.strip_prefix(b"@")?;
        pragmas
            .iter()
            .find(|pragma| name.starts_with(pragma))
            .map(|pragma| pragma.len() + 1)
    };
    // `<!-- @format -->`, `{/* @format */}`
    let is_between = |open: &[&[u8]], close: &[&[u8]]| {
        let mut rest = content;
        for part in open {
            let Some(after) = rest.strip_prefix(*part) else {
                return false;
            };
            rest = bun_core::strings::trim_js_whitespace_start(after);
        }
        let Some(len) = strip_pragma(rest) else {
            return false;
        };
        rest = &rest[len..];
        close.iter().all(|part| {
            match bun_core::strings::trim_js_whitespace_start(rest).strip_prefix(*part) {
                Some(after) => {
                    rest = after;
                    true
                }
                None => false,
            }
        })
    };
    if is_between(&[b"<!--"], &[b"-->"]) || is_between(&[b"{", b"/*"], &[b"*/", b"}"]) {
        return true;
    }
    // A comment with a line that's only the pragma, and that ends on a later line.
    if !content.starts_with(b"<!--") {
        return false;
    }
    let is_blank = |text: &[u8]| text.iter().all(|byte| byte.is_ascii_whitespace());
    let mut lines = bun_core::strings::split(content, b"\n").skip(1);
    let has_line = lines.any(|line| {
        let line = bun_core::strings::trim_js_whitespace_start(line);
        strip_pragma(line).is_some_and(|len| is_blank(&line[len..]))
    });
    has_line && lines.any(|line| bun_core::strings::contains(line, b"-->"))
}

/// Formats the JavaScript and TypeScript in code blocks, as [`crate::options::FormatJavaScript`] does. It can reuse its
/// allocations from one block to the next.
pub type FormatBlock<'f> = dyn FnMut(&[u8], &[u8], &FormatOptions, &mut Vec<u8>) -> bool + 'f;

/// Appends the formatted `text` to `out`.
pub fn format(
    text: &[u8],
    options: &FormatOptions,
    scratch: &mut Scratch,
    out: &mut Vec<u8>,
) -> Result<(), FormatError> {
    format_with(text, options, scratch, out, None)
}

/// The same. `format_block` replaces `FormatOptions::format_javascript`.
pub fn format_with(
    text: &[u8],
    options: &FormatOptions,
    scratch: &mut Scratch,
    out: &mut Vec<u8>,
    format_block: Option<&mut FormatBlock<'_>>,
) -> Result<(), FormatError> {
    format_in(text, options, scratch, out, Mode::default(), format_block)
}

/// The same for MDX.
pub fn format_mdx_with(
    text: &[u8],
    options: &FormatOptions,
    scratch: &mut Scratch,
    out: &mut Vec<u8>,
    format_block: Option<&mut FormatBlock<'_>>,
) -> Result<(), FormatError> {
    let mode = Mode {
        parser: Parser::Mdx,
        ..Mode::default()
    };
    format_in(text, options, scratch, out, mode, format_block)
}

/// Prettier's `parser`.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(crate) enum Parser {
    #[default]
    Markdown,
    Mdx,
}

#[derive(Copy, Clone, Default)]
struct Mode {
    /// The document is for a JavaScript template.
    is_in_template: bool,
    parser: Parser,
}

fn format_in(
    text: &[u8],
    options: &FormatOptions,
    scratch: &mut Scratch,
    out: &mut Vec<u8>,
    mode: Mode,
    format_block: Option<&mut FormatBlock<'_>>,
) -> Result<(), FormatError> {
    let original = text;
    let first = if text.starts_with(BOM) { BOM.len() } else { 0 };
    let Offsets { start, end, .. } = Offsets::new(original, first, options);
    let mut text = &original[first..];
    let mut options = FormatOptions {
        line_ending: options.line_ending.resolve(text),
        ..options.clone()
    };
    // oxfmt hands MDX to its bundled Prettier and nothing comes back to it: the code inside is also formatted by
    // Prettier, and oxfmt-only features don't apply.
    if mode.parser == Parser::Mdx && options.flavor.is_oxfmt() {
        options.flavor = crate::options::Flavor::Prettier;
        (options.sort_imports, options.jsdoc, options.tailwind) = (None, None, None);
    }
    let is_whole = start <= first && end >= original.len();
    let mut normalized = Vec::new();
    if bun_core::strings::contains_char(text, b'\r') {
        write_with_line_ending(text, LineEnding::Lf, &mut normalized);
        text = &normalized;
    }
    if (start >= end && !text.is_empty())
        || (options.require_pragma && !has_pragma(text, [b"format", b"prettier"]))
        || (options.check_ignore_pragma && has_pragma(text, [b"noformat", b"noprettier"]))
    {
        out.extend_from_slice(original);
        return Ok(());
    }
    out.extend_from_slice(&original[..first]);
    // Nothing in Markdown can be formatted on its own.
    if !is_whole {
        write_with_line_ending(text, options.line_ending, out);
        return Ok(());
    }
    let mut with_pragma = Vec::new();
    if options.insert_pragma
        && !options.require_pragma
        && !has_pragma(text, [b"format", b"prettier"])
    {
        let front_matter_end = front_matter::parse(text).map_or(0, |it| it.end);
        if front_matter_end > 0 {
            with_pragma.extend_from_slice(&text[..front_matter_end]);
            with_pragma.extend_from_slice(b"\n\n");
        }
        with_pragma.extend_from_slice(b"<!-- @format -->\n\n");
        with_pragma.extend_from_slice(&text[front_matter_end..]);
        text = &with_pragma;
    }
    // Prettier's `coreFormat` trims what JavaScript counts as whitespace, so it turns a lone no-break space into an
    // empty file. Here only ASCII whitespace counts, and the no-break space stays.
    if text.trim_ascii_start().is_empty() {
        return Ok(());
    }

    let tree = &mut scratch.tree;
    with_document(text, &options, tree, mode, format_block, |document| {
        doc::print(document, &options, text, out)
    })?
}

/// Calls `then` with the document for `text`, in which every line break is `\n`.
fn with_document<R>(
    text: &[u8],
    options: &FormatOptions,
    tree: &mut ast::Tree,
    mode: Mode,
    mut format_block: Option<&mut FormatBlock<'_>>,
    then: impl FnOnce(doc::Doc<'_>) -> R,
) -> Result<R, FormatError> {
    let blanked = parse::blank_front_matter(text);
    let original = text;
    let text = blanked.as_deref().unwrap_or(text);
    let syntax = if mode.parser == Parser::Mdx {
        parse::Syntax::Mdx
    } else if options.flavor.is_oxfmt() {
        parse::Syntax::WithDirectives
    } else {
        parse::Syntax::Markdown
    };
    let root = parse::parse(text, original, syntax, tree).ok_or(FormatError::NestedTooDeeply)?;
    let mut preprocessor = preprocess::Preprocessor {
        text,
        original,
        wraps_lines: options.prose_wrap == crate::options::ProseWrap::Always,
        syntax,
        tree,
        tab_width: options.indent_width.value() as usize,
        stack_check: crate::stack::check_for_tree(),
        is_nested_too_deeply: false,
    };
    preprocessor.run(root);
    if preprocessor.is_nested_too_deeply {
        return Err(FormatError::NestedTooDeeply);
    }

    let formats_embedded = matches!(
        options.embedded_language_formatting,
        EmbeddedLanguageFormatting::Auto
    );
    let mut embed = |embedded: &printer::Embedded<'_>| match formats_embedded {
        true => format_embedded(
            embedded.language,
            embedded.code,
            embedded.width,
            options,
            mode.is_in_template,
            format_block.as_deref_mut(),
        ),
        false => None,
    };
    let mut printer = printer::Printer {
        text,
        original,
        tree,
        options,
        embed: &mut embed,
        is_in_template: mode.is_in_template,
        parser: mode.parser,
        indentation: 0,
        is_in_label: false,
        care_of_line_breaks: printer::Care::NotNeeded,
        care_of_markers: printer::Care::NotNeeded,
        first_of_run: Vec::new(),
        stack: Stack::for_tree(),
        failure: None,
    };
    let document = printer.print(root);
    match printer.failure {
        _ if printer.stack.ran_out() => Err(FormatError::NestedTooDeeply),
        Some(failure) => Err(failure),
        None => Ok(then(document)),
    }
}
