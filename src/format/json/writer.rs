//! Tree to text, for a document without comments.
//!
//! Without comments, the documents that Prettier's JavaScript printer builds for JSON are so regular that its document
//! printer's behavior comes down to a few rules:
//!
//! - An object or an array is on one line if it's allowed to be ([`MUST_BREAK`]) and it fits, together with the comma
//!   after it. Otherwise each property or element is on its own line.
//! - An array of numbers that doesn't fit on one line gets as many per line as fit.
//!
//! The widths are known from parsing, so nothing is measured here and nothing is written twice.

use super::Config;
use super::parser::{
    BLANK_AFTER, CONCISE, Kind, MUST_BREAK, Node, QUOTED, REWRITTEN, Tree, UNQUOTED,
};
use crate::FormatError;
use crate::ir::element::PrintMode;
use crate::ir::width::string_width;
use crate::js::utils::number::format_trimmed_number;
use crate::options::{IndentStyle, LineEnding, QuoteStyle};
use crate::text::make_string;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Container {
    Object,
    Array,
    /// An array with [`CONCISE`].
    ConciseArray,
}

/// What was written last in a container.
#[derive(Clone, Copy, PartialEq, Eq)]
enum After {
    Open,
    Value,
    /// A value that an empty line follows.
    BlankLine,
    Hole,
}

/// An open container.
struct Frame {
    /// The index of the node after it.
    end: u32,
    container: Container,
    mode: PrintMode,
    after: After,
}

/// The allocations for writing a document.
#[derive(Default)]
pub(super) struct Frames {
    frames: Vec<Frame>,
    line_start: Vec<u8>,
}

struct Writer<'t, 'o> {
    text: &'t [u8],
    config: &'o Config,
    out: &'o mut Vec<u8>,
    /// How many enclosing containers aren't on one line.
    level: u32,
    /// The column of the next byte.
    column: u32,
    /// A line break and the deepest indentation so far.
    line_start: &'o mut Vec<u8>,
    /// The output got too long, and no new line has been started since.
    is_too_long: bool,
}

/// Appends `tree`, which has at least one node and no comments, to `out`.
pub(super) fn write(
    text: &[u8],
    tree: &Tree,
    config: &Config,
    frames: &mut Frames,
    out: &mut Vec<u8>,
) -> Result<(), FormatError> {
    let Frames { frames, line_start } = frames;
    frames.clear();
    line_start.clear();
    line_start.extend_from_slice(config.line_ending.as_bytes());
    out.reserve(text.len() + text.len() / 4);
    let mut writer = Writer {
        text,
        config,
        out,
        level: 0,
        column: config.alignment,
        line_start,
        is_too_long: false,
    };
    let nodes = &tree.nodes[..];
    let trailing_comma = u32::from(config.trailing_comma);
    let mut index = 0u32;

    loop {
        while let Some(frame) = frames.last()
            && frame.end == index
        {
            writer.close(frame);
            frames.pop();
        }
        let Some(node) = nodes.get(index as usize) else {
            break;
        };

        // What comes before the property or element.
        let mut mode = PrintMode::Expanded;
        let mut rest = 0;
        let mut node = node;
        if let Some(frame) = frames.last_mut() {
            mode = frame.mode;
            let after = frame.after;
            if after != After::Open {
                writer.put(b",", 1);
            }
            if mode == PrintMode::Flat {
                if after != After::Open
                    || (frame.container == Container::Object && config.bracket_spacing)
                {
                    writer.put(b" ", 1);
                }
            } else if frame.container == Container::ConciseArray
                && matches!(after, After::Value | After::Hole)
            {
                let comma = if node.next == frame.end {
                    trailing_comma
                } else {
                    1
                };
                match writer
                    .column
                    .saturating_add(1 + comma)
                    .saturating_add(node.width)
                    <= config.print_width
                {
                    true => writer.put(b" ", 1),
                    false => writer.new_line(),
                }
            } else {
                if after == After::BlankLine {
                    writer.out.extend_from_slice(config.line_ending.as_bytes());
                }
                writer.new_line();
            }
            if frame.container == Container::Object {
                writer.name(node);
                writer.put(b": ", 2);
                index += 1;
                let Some(value) = nodes.get(index as usize) else {
                    break;
                };
                node = value;
            }
            frame.after = if node.kind == Kind::Hole {
                After::Hole
            } else if node.has(BLANK_AFTER) {
                After::BlankLine
            } else {
                After::Value
            };
            rest = if node.next == frame.end {
                trailing_comma
            } else {
                1
            };
        }

        index += 1;
        if !node.is_container() {
            if node.kind == Kind::Unary {
                if !(config.is_stringify() && text.get(node.start as usize) == Some(&b'+')) {
                    writer.put(
                        text.get(node.start as usize..node.start as usize + 1)
                            .unwrap_or_default(),
                        1,
                    );
                }
                if let Some(operand) = nodes.get(index as usize) {
                    writer.scalar(operand);
                }
                index += 1;
            } else {
                writer.scalar(node);
            }
            continue;
        }
        let container = if node.kind == Kind::Object {
            Container::Object
        } else if node.has(CONCISE) {
            Container::ConciseArray
        } else {
            Container::Array
        };
        if node.count == 0 {
            match container {
                Container::Object => writer.put(b"{}", 2),
                Container::Array | Container::ConciseArray => writer.put(b"[]", 2),
            }
            continue;
        }
        let mode = if mode == PrintMode::Flat
            || (node.width != MUST_BREAK
                && writer
                    .column
                    .saturating_add(node.width)
                    .saturating_add(rest)
                    <= config.print_width)
        {
            PrintMode::Flat
        } else {
            PrintMode::Expanded
        };
        match container {
            Container::Object => writer.put(b"{", 1),
            Container::Array | Container::ConciseArray => writer.put(b"[", 1),
        }
        writer.level += u32::from(mode == PrintMode::Expanded);
        frames.push(Frame {
            end: node.next,
            container,
            mode,
            after: After::Open,
        });
    }
    writer.out.extend_from_slice(config.line_ending.as_bytes());
    match writer.is_too_long {
        true => Err(FormatError::TooLong),
        false => Ok(()),
    }
}

impl Writer<'_, '_> {
    #[inline]
    fn put(&mut self, bytes: &[u8], width: u32) {
        self.out.extend_from_slice(bytes);
        self.column = self.column.saturating_add(width);
    }

    fn new_line(&mut self) {
        if crate::is_too_long(self.out.len()) {
            self.is_too_long = true;
            return;
        }
        let Config {
            alignment,
            indent_width,
            line_ending,
            ..
        } = *self.config;
        let (byte, count) = match self.config.indent_style {
            IndentStyle::Space => {
                self.column = alignment.saturating_add(self.level.saturating_mul(indent_width));
                (b' ', self.column)
            }
            // The alignment's remainder also becomes a tab, unless no indentation follows it.
            IndentStyle::Tab => {
                let (tabs, spaces) = (
                    alignment / indent_width.max(1) + self.level,
                    alignment % indent_width.max(1),
                );
                if tabs == 0 {
                    self.out.extend_from_slice(line_ending.as_bytes());
                    self.out.resize(self.out.len() + spaces as usize, b' ');
                    self.column = spaces;
                    return;
                }
                let tabs = tabs + u32::from(spaces > 0);
                self.column = tabs.saturating_mul(indent_width);
                (b'\t', tabs)
            }
        };
        let len = line_ending.as_bytes().len() + count as usize;
        if crate::is_too_long(self.out.len() + len) {
            self.is_too_long = true;
            return;
        }
        if self.line_start.len() < len {
            self.line_start.resize(len, byte);
        }
        self.out.extend_from_slice(&self.line_start[..len]);
    }

    fn close(&mut self, frame: &Frame) {
        // The comma after a hole is what makes it an element.
        if frame.after == After::Hole && !self.config.is_stringify() {
            self.put(b",", 1);
        }
        if frame.mode == PrintMode::Flat {
            if frame.container == Container::Object && self.config.bracket_spacing {
                self.put(b" ", 1);
            }
        } else {
            if self.config.trailing_comma && frame.after != After::Hole {
                self.put(b",", 1);
            }
            self.level = self.level.saturating_sub(1);
            self.new_line();
        }
        match frame.container {
            Container::Object => self.put(b"}", 1),
            Container::Array | Container::ConciseArray => self.put(b"]", 1),
        }
    }

    fn name(&mut self, node: &Node) {
        if node.has(UNQUOTED) {
            let source = self
                .text
                .get(node.start as usize + 1..(node.end as usize).saturating_sub(1));
            self.put(source.unwrap_or_default(), node.width);
        } else if node.has(QUOTED) {
            let quote = [self.config.name_quote.as_byte()];
            self.out.extend_from_slice(&quote);
            self.scalar(node);
            self.out.extend_from_slice(&quote);
        } else {
            self.scalar(node);
        }
    }

    /// Anything but an object, an array or a sign.
    #[inline]
    fn scalar(&mut self, node: &Node) {
        self.column = self.column.saturating_add(node.width);
        let source = self
            .text
            .get(node.start as usize..node.end as usize)
            .unwrap_or_default();
        if matches!(node.kind, Kind::String | Kind::Number | Kind::Identifier)
            && !node.has(REWRITTEN)
            && node.width != MUST_BREAK
        {
            self.out.extend_from_slice(source);
        } else {
            self.rare_scalar(node, source);
        }
    }

    /// A scalar that isn't, or isn't always, copied from `source`, its source text.
    #[inline(never)]
    fn rare_scalar(&mut self, node: &Node, source: &[u8]) {
        // Whatever follows a multi-line name comes after its last line.
        if node.width == MUST_BREAK
            && let Some(line_break) = bun_core::strings::last_index_of_char(source, b'\n')
        {
            self.column = string_width(&source[line_break + 1..]);
        }
        match node.kind {
            Kind::Hole if self.config.is_stringify() => self.out.extend_from_slice(b"null"),
            Kind::Template if self.config.is_stringify() => {
                write_template_as_string(source, self.out)
            }
            Kind::String if node.has(REWRITTEN) => {
                let quote = match source.first() {
                    Some(b'"') => QuoteStyle::Single,
                    _ => QuoteStyle::Double,
                };
                let start = self.out.len();
                make_string(
                    source
                        .get(1..source.len().saturating_sub(1))
                        .unwrap_or_default(),
                    quote.as_byte(),
                    self.out,
                );
                // The line break after a `\` is written like every other one.
                let has_line_break = (self.out.get(start..))
                    .is_some_and(|quoted| bun_core::strings::contains_char(quoted, b'\n'));
                if has_line_break && self.config.line_ending != LineEnding::Lf {
                    let quoted = self.out.split_off(start);
                    crate::range::write_with_line_ending(
                        &quoted,
                        self.config.line_ending,
                        self.out,
                    );
                }
            }
            Kind::Number if node.has(REWRITTEN) => {
                self.out.extend_from_slice(&format_trimmed_number(source))
            }
            Kind::String | Kind::Template
                if node.width == MUST_BREAK && self.config.line_ending != LineEnding::Lf =>
            {
                for (index, line) in bun_core::strings::split(source, b"\n").enumerate() {
                    if index > 0 {
                        self.out
                            .extend_from_slice(self.config.line_ending.as_bytes());
                    }
                    self.out.extend_from_slice(line);
                }
            }
            _ => self.out.extend_from_slice(source),
        }
    }
}

/// `JSON.stringify` of the value of the template `source`, which has no substitutions.
#[cold]
fn write_template_as_string(source: &[u8], out: &mut Vec<u8>) {
    let raw = source
        .get(1..source.len().saturating_sub(1))
        .unwrap_or_default();
    bun_core::printer::json_stringify(&cooked(raw), out);
}

/// The value of a string or a template, as WTF-8. `raw` is the text between its quotes.
#[cold]
pub(super) fn cooked(raw: &[u8]) -> Vec<u8> {
    use bun_core::strings::push_codepoint_wtf8_joined as push_codepoint;
    let mut cooked = Vec::with_capacity(raw.len());
    let mut rest = raw;
    let hex = |digits: &[u8]| {
        digits.iter().try_fold(0u32, |value, digit| {
            Some(value.checked_mul(16)? + (*digit as char).to_digit(16)?)
        })
    };
    while let Some((&byte, tail)) = rest.split_first() {
        rest = tail;
        if byte != b'\\' {
            cooked.push(byte);
            continue;
        }
        let Some((&escaped, tail)) = rest.split_first() else {
            break;
        };
        rest = tail;
        match escaped {
            b'n' => cooked.push(b'\n'),
            b't' => cooked.push(b'\t'),
            b'r' => cooked.push(b'\r'),
            b'b' => cooked.push(0x08),
            b'f' => cooked.push(0x0C),
            b'v' => cooked.push(0x0B),
            b'0' => cooked.push(0),
            // A line continuation
            b'\n' => {}
            b'x' => {
                if let Some(value) = rest.get(..2).and_then(hex) {
                    push_codepoint(&mut cooked, value);
                    rest = &rest[2..];
                }
            }
            b'u' if rest.first() == Some(&b'{') => {
                let len = rest.iter().take_while(|b| **b != b'}').count();
                if let Some(value) = rest.get(1..len).and_then(hex) {
                    push_codepoint(&mut cooked, value);
                }
                rest = rest.get(len + 1..).unwrap_or_default();
            }
            b'u' => {
                if let Some(value) = rest.get(..4).and_then(hex) {
                    push_codepoint(&mut cooked, value);
                    rest = &rest[4..];
                }
            }
            _ => cooked.push(escaped),
        }
    }
    cooked
}
