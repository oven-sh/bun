//! `@babel/generator` 7.29 for the nodes in `babel.rs`: `printer.js`, `buffer.js`, and the parts of `generators/` that
//! print a program of directives and imports.
//!
//! Functions keep their upstream names. Anything that depends on options the plugins don't set (`retainLines`,
//! `compact`, `concise`, source maps, ..) is omitted.

use super::babel::{
    CommentId, ImportKind, List, Model, Node, SpecifierKind, Which, attribute_key_span,
};
use crate::text::CommentKind;
use bun_core::strings;
use bun_lint::ast::import_phase_text;

/// `_buf._last` after a string has been appended.
const LAST_IS_TEXT: i32 = -1;
/// `_buf._last` after a word.
const LAST_IS_WORD: i32 = -3;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum PieceKind {
    Interpreter,
    Directive(u32),
    Import(u32),
    Comment(CommentId),
}

/// Where a statement, or a comment between statements, is in the output.
#[derive(Copy, Clone, Debug)]
pub(super) struct Piece {
    pub(super) kind: PieceKind,
    pub(super) start: u32,
    pub(super) end: u32,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum SkipNewLines {
    /// `COMMENT_SKIP_NEWLINE.DEFAULT`
    Default,
    All,
    Leading,
    Trailing,
}

/// `PRINT_COMMENT_HINT`
enum PrintCommentHint {
    Skip,
    Allow,
    Defer,
}

/// How much of a list of comments was handled before one was deferred.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Printed {
    Nothing,
    Some,
    All,
}

/// Whether the inner comments of the current node can be printed before the next token.
#[derive(Copy, Clone, PartialEq, Eq)]
enum InnerCommentsState {
    Disallowed,
    Allowed,
    AllowedWithIndent,
    Printed,
}

/// `importAttributesKeyword`
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) enum AttributesKeyword {
    With,
    Assert,
    /// `with`, without braces
    WithLegacy,
}

impl AttributesKeyword {
    fn word(self) -> &'static [u8] {
        match self {
            AttributesKeyword::With | AttributesKeyword::WithLegacy => b"with",
            AttributesKeyword::Assert => b"assert",
        }
    }
}

/// Controls whether the file's interpreter line and directives are printed as part of the program.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Prologue {
    Included,
    Omitted,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum Join {
    /// `printSequence`: statements.
    Sequence,
    /// `printList`: separated by commas.
    List,
}

/// The character that is written before whatever comes next.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Queued {
    Nothing,
    Space,
    Semicolon,
    /// It belongs to a statement that's already an empty line.
    HiddenSemicolon,
}

impl Queued {
    fn char(self) -> Option<u8> {
        match self {
            Queued::Nothing => None,
            Queued::Space => Some(b' '),
            Queued::Semicolon | Queued::HiddenSemicolon => Some(b';'),
        }
    }
}

pub(super) struct Printer<'m, 'a> {
    model: &'m Model<'a>,
    attributes_keyword: AttributesKeyword,
    /// The line ending.
    end_of_line: &'static [u8],

    // `Buffer`
    out: Vec<u8>,
    last: i32,
    queued: Queued,
    /// The end of the last empty line. Nothing before it is trimmed.
    protected_len: usize,

    current: Option<Node>,
    indent: u32,
    no_line_terminator: bool,
    printed_comments: Vec<bool>,
    last_comment_line: i32,
    inner_comments_state: InnerCommentsState,

    pub(super) pieces: Vec<Piece>,
    /// A comment isn't printed verbatim, or isn't between statements.
    pub(super) has_changed_comment: bool,
    /// Babel's output can't be parsed.
    pub(super) has_failed: bool,
}

impl<'m, 'a> Printer<'m, 'a> {
    pub(super) fn new(
        model: &'m Model<'a>,
        attributes_keyword: AttributesKeyword,
        end_of_line: &'static [u8],
    ) -> Self {
        Printer {
            model,
            attributes_keyword,
            end_of_line,
            out: Vec::with_capacity(1024),
            last: 0,
            queued: Queued::Nothing,
            protected_len: 0,
            current: None,
            indent: 0,
            no_line_terminator: false,
            printed_comments: vec![false; model.comments.len()],
            last_comment_line: 0,
            inner_comments_state: InnerCommentsState::Disallowed,
            pieces: Vec::new(),
            has_changed_comment: false,
            has_failed: false,
        }
    }

    /// `generate(file(program(body, directives, "module", interpreter))).code`, with the statements that represent
    /// empty lines replaced.
    pub(super) fn generate(mut self, prologue: Prologue, body: &[Node]) -> Self {
        if prologue == Prologue::Included && self.model.interpreter.is_some() {
            self.print(Node::Interpreter, false, 0);
        }
        // `Program`
        let directives = match prologue {
            Prologue::Included => self.model.directives.len() as u32,
            Prologue::Omitted => 0,
        };
        if directives > 0 {
            let newline = if body.is_empty() { 1 } else { 2 };
            let nodes: Vec<Node> = (0..directives).map(Node::Directive).collect();
            self.print_sequence(&nodes, newline);
            if self
                .model
                .comments_of(Node::Directive(directives - 1), Which::Trailing)
                .is_empty()
            {
                self.newline(newline);
            }
        }
        self.print_sequence(body, 0);
        self.last_comment_line = 0;

        // `Buffer.get`
        let last = self.last;
        if self.queued != Queued::Space {
            self.flush();
        }
        if last == i32::from(b'\n') {
            let trimmed = self.out.trim_ascii_end().len();
            self.out.truncate(trimmed.max(self.protected_len));
        }
        self
    }

    pub(super) fn code(&self) -> &[u8] {
        &self.out
    }

    // ───────────────────────────── buffer.js ─────────────────────────────

    fn flush(&mut self) {
        if let Some(char) = self.queued.char() {
            if self.queued != Queued::HiddenSemicolon {
                self.out.push(char);
            }
            self.last = i32::from(char);
            self.queued = Queued::Nothing;
        }
    }

    fn buffer_append(&mut self, text: &[u8]) {
        self.flush();
        self.out.extend_from_slice(text);
        self.last = LAST_IS_TEXT;
    }

    fn buffer_append_char(&mut self, char: u8) {
        self.flush();
        match char {
            b'\n' => self.out.extend_from_slice(self.end_of_line),
            _ => self.out.push(char),
        }
        self.last = i32::from(char);
    }

    fn get_last_char(&self, checks_queue: bool) -> i32 {
        match self.queued.char() {
            Some(char) if checks_queue => i32::from(char),
            _ => self.last,
        }
    }

    fn get_newline_count(&self) -> i32 {
        i32::from(self.queued == Queued::Nothing && self.last == i32::from(b'\n'))
    }

    fn has_content(&self) -> bool {
        self.last != 0
    }

    fn get_current_column(&self) -> u32 {
        let line = strings::last_index_of_char(&self.out, b'\n')
            .map_or(&self.out[..], |at| &self.out[at + 1..]);
        strings::wtf8_len_utf16(line) + u32::from(self.queued != Queued::Nothing)
    }

    // ───────────────────────────── printer.js ─────────────────────────────

    fn semicolon(&mut self, is_forced: bool) {
        match is_forced {
            true => self.append_char(b';', false),
            false => self.queue(Queued::Semicolon),
        }
        self.no_line_terminator = false;
    }

    fn space(&mut self) {
        let last = self.get_last_char(true);
        if last != 0 && last != i32::from(b' ') && last != i32::from(b'\n') {
            self.queue(Queued::Space);
        }
    }

    fn word(&mut self, text: &[u8]) {
        self.maybe_print_inner_comments();
        let last = self.get_last_char(false);
        if last == LAST_IS_WORD || (last == i32::from(b'/') && text.first() == Some(&b'/')) {
            self.queue(Queued::Space);
        }
        self.append(text);
        self.last = LAST_IS_WORD;
        self.no_line_terminator = false;
    }

    fn token(&mut self, text: &[u8]) {
        self.maybe_print_inner_comments();
        self.append(text);
        self.no_line_terminator = false;
    }

    fn token_char(&mut self, char: u8) {
        self.maybe_print_inner_comments();
        self.append_char(char, false);
        self.no_line_terminator = false;
    }

    fn newline(&mut self, count: i32) {
        for _ in 0..count.min(2) - self.get_newline_count() {
            self.newline_char();
        }
    }

    /// `_newline`
    fn newline_char(&mut self) {
        if self.queued == Queued::Space {
            self.queued = Queued::Nothing;
        }
        self.append_char(b'\n', true);
    }

    fn append(&mut self, text: &[u8]) {
        self.maybe_indent();
        self.buffer_append(text);
    }

    fn append_char(&mut self, char: u8, is_without_indent: bool) {
        if !is_without_indent {
            self.maybe_indent();
        }
        self.buffer_append_char(char);
    }

    fn queue(&mut self, queued: Queued) {
        self.flush();
        self.queued = queued;
        self.last = LAST_IS_TEXT;
    }

    fn should_indent(&self) -> u32 {
        if self.get_last_char(true) == i32::from(b'\n') {
            self.indent
        } else {
            0
        }
    }

    fn maybe_indent(&mut self) {
        let indent = self.should_indent();
        if indent > 0 {
            self.out.resize(self.out.len() + indent as usize, b' ');
            self.last = LAST_IS_TEXT;
        }
    }

    fn print(
        &mut self,
        node: Node,
        no_line_terminator_after: bool,
        trailing_comments_line_offset: i32,
    ) {
        self.inner_comments_state = InnerCommentsState::Disallowed;
        let parent = self.current.replace(node);

        let leading = self.model.comments_of(node, Which::Leading);
        self.print_comments(Which::Leading, leading, node, 0);
        let start =
            self.out.len() + usize::from(matches!(self.queued, Queued::Space | Queued::Semicolon));
        self.print_node(node);
        let kind = match node {
            Node::Interpreter => Some(PieceKind::Interpreter),
            Node::Directive(index) => Some(PieceKind::Directive(index)),
            Node::Import(index) => Some(PieceKind::Import(index)),
            _ => None,
        };
        if let Some(kind) = kind {
            self.pieces.push(Piece {
                kind,
                start: start as u32,
                end: match node {
                    Node::Interpreter => {
                        start + self.model.span(node).map_or(0, |span| span.len() as usize)
                    }
                    _ => self.out.len() + usize::from(self.queued.char() == Some(b';')),
                } as u32,
            });
        }
        if no_line_terminator_after && !self.no_line_terminator {
            // Babel wraps the node in parentheses, which isn't valid for an import's source.
            let trailing = self
                .model
                .list(self.model.comments_of(node, Which::Trailing));
            self.has_failed |= trailing.iter().any(|it| {
                self.model.comments[*it as usize].kind == CommentKind::Line
                    || strings::contains_js_line_break(self.model.comment_value(*it))
            });
            self.no_line_terminator = true;
            self.print_trailing_comments(node, 0);
        } else {
            self.print_trailing_comments(node, trailing_comments_line_offset);
        }

        self.current = parent;
        self.inner_comments_state = InnerCommentsState::Disallowed;
    }

    fn print_join(&mut self, nodes: &[Node], join: Join, trailing_comments_line_offset: i32) {
        for (index, &node) in nodes.iter().enumerate() {
            if join == Join::Sequence && index == 0 && self.has_content() {
                self.newline(1);
            }
            self.print(node, false, trailing_comments_line_offset);
            if join == Join::List {
                if index + 1 < nodes.len() {
                    self.token_char(b',');
                    self.space();
                }
                continue;
            }
            let next_line = nodes
                .get(index + 1)
                .map(|next| self.model.lines(*next).map_or(0, |lines| lines.start));
            match next_line {
                Some(next_line)
                    if self.last_comment_line > 0 && next_line >= self.last_comment_line =>
                {
                    self.newline((next_line - self.last_comment_line).max(1));
                }
                _ => self.newline(1),
            }
        }
    }

    fn print_sequence(&mut self, nodes: &[Node], trailing_comments_line_offset: i32) {
        self.print_join(nodes, Join::Sequence, trailing_comments_line_offset);
    }

    fn print_list(&mut self, nodes: &[Node]) {
        self.print_join(nodes, Join::List, 0);
    }

    fn print_trailing_comments(&mut self, node: Node, line_offset: i32) {
        let inner = self.model.comments_of(node, Which::Inner);
        self.print_comments(Which::Trailing, inner, node, line_offset);
        let trailing = self.model.comments_of(node, Which::Trailing);
        if trailing.is_empty() {
            self.last_comment_line = 0;
        } else {
            self.print_comments(Which::Trailing, trailing, node, line_offset);
        }
    }

    fn maybe_print_inner_comments(&mut self) {
        match self.inner_comments_state {
            InnerCommentsState::Disallowed => {
                self.inner_comments_state = InnerCommentsState::AllowedWithIndent;
            }
            InnerCommentsState::Allowed | InnerCommentsState::AllowedWithIndent => {
                self.print_inner_comments();
            }
            InnerCommentsState::Printed => {}
        }
    }

    fn print_inner_comments(&mut self) {
        let Some((node, inner)) = (self.current)
            .map(|node| (node, self.model.comments_of(node, Which::Inner)))
            .filter(|(_, inner)| !inner.is_empty())
        else {
            self.inner_comments_state = InnerCommentsState::Printed;
            return;
        };
        let has_space = self.get_last_char(true) == i32::from(b' ');
        let is_indented = self.inner_comments_state == InnerCommentsState::AllowedWithIndent;
        if is_indented {
            self.indent += 2;
        }
        let printed = self.print_comments(Which::Inner, inner, node, 0);
        if printed == Printed::All {
            self.inner_comments_state = InnerCommentsState::Printed;
        }
        if printed != Printed::Nothing && has_space {
            self.space();
        }
        if is_indented {
            self.indent -= 2;
        }
    }

    fn no_indent_inner_comments_here(&mut self) {
        if self.inner_comments_state == InnerCommentsState::AllowedWithIndent {
            self.inner_comments_state = InnerCommentsState::Allowed;
        }
    }

    fn should_print_comment(&mut self, comment: CommentId) -> PrintCommentHint {
        if self.printed_comments[comment as usize] {
            return PrintCommentHint::Skip;
        }
        let value = self.model.comment_value(comment);
        if self.no_line_terminator
            && (strings::contains_js_line_break(value) || strings::contains(value, b"*/"))
        {
            return PrintCommentHint::Defer;
        }
        self.printed_comments[comment as usize] = true;
        PrintCommentHint::Allow
    }

    fn print_comment(&mut self, id: CommentId, skip_new_lines: SkipNewLines) {
        let comment = self.model.comments[id as usize];
        let no_line_terminator = self.no_line_terminator;
        let prints_new_lines = comment.kind == CommentKind::Block
            && skip_new_lines != SkipNewLines::All
            && !no_line_terminator;
        if prints_new_lines && self.has_content() && skip_new_lines != SkipNewLines::Leading {
            self.newline(1);
        }
        match u8::try_from(self.get_last_char(true)) {
            Ok(b'/') => self.queue(Queued::Space),
            Ok(b'[' | b'{' | b'(') => {}
            _ => self.space(),
        }

        let source_text = self.model.file.slice(comment.span);
        let is_between_statements = matches!(
            self.current,
            Some(Node::Interpreter | Node::Directive(_) | Node::Import(_) | Node::Empty)
        );
        let adjusted = match comment.kind == CommentKind::Block
            && strings::contains_js_line_break(source_text)
        {
            true => {
                let mut indent_size = self.get_current_column();
                if self.should_indent() > 0 {
                    indent_size += self.indent;
                }
                Some(adjust_multiline_comment(
                    source_text,
                    if comment.has_loc {
                        comment.start_column
                    } else {
                        0
                    },
                    indent_size,
                ))
            }
            false if comment.kind == CommentKind::Line && no_line_terminator => {
                Some([b"/*", self.model.comment_value(id), b"*/"].concat())
            }
            false => None,
        };
        let value = adjusted.as_deref().unwrap_or(source_text);
        self.has_changed_comment |= !is_between_statements || value != source_text;
        self.maybe_indent();
        self.flush();
        let start = self.out.len() as u32;
        self.buffer_append(value);
        self.pieces.push(Piece {
            kind: PieceKind::Comment(id),
            start,
            end: self.out.len() as u32,
        });

        if comment.kind == CommentKind::Line && !no_line_terminator {
            self.newline_char();
        }
        if prints_new_lines && skip_new_lines != SkipNewLines::Trailing {
            self.newline(1);
        }
    }

    /// `_printComments`. `kind` is `COMMENT_TYPE`.
    fn print_comments(
        &mut self,
        kind: Which,
        comments: List,
        node: Node,
        line_offset: i32,
    ) -> Printed {
        let model = self.model;
        let comments = model.list(comments);
        if comments.is_empty() {
            return Printed::All;
        }
        let node_lines = model.lines(node);
        let mut has_loc = node_lines.is_some();
        let node_lines = node_lines.unwrap_or_default();
        let (mut last_line, mut leading_comment_newline) = (0, 0);
        let no_line_terminator = self.no_line_terminator;
        let len = comments.len();

        for (index, &id) in comments.iter().enumerate() {
            let comment = model.comments[id as usize];
            match self.should_print_comment(id) {
                PrintCommentHint::Skip => {
                    has_loc = false;
                    continue;
                }
                PrintCommentHint::Allow => {}
                PrintCommentHint::Defer if index == 0 => return Printed::Nothing,
                PrintCommentHint::Defer => return Printed::Some,
            }
            if has_loc && comment.has_loc {
                let offset = match kind {
                    _ if index > 0 => comment.start_line - last_line,
                    Which::Leading => {
                        if self.has_content()
                            && (comment.kind == CommentKind::Line
                                || comment.start_line != comment.end_line)
                        {
                            leading_comment_newline = 1;
                        }
                        leading_comment_newline
                    }
                    Which::Inner => comment.start_line - node_lines.start,
                    Which::Trailing => comment.start_line - (node_lines.end - line_offset),
                };
                last_line = comment.end_line;
                if offset > 0 && !no_line_terminator {
                    self.newline(offset);
                }
                self.print_comment(id, SkipNewLines::All);
                if index + 1 == len {
                    let count = match kind {
                        Which::Leading => {
                            (node_lines.start - last_line).max(leading_comment_newline)
                        }
                        Which::Inner => (node_lines.end - last_line).min(1),
                        Which::Trailing => 0,
                    };
                    if count > 0 && !no_line_terminator {
                        self.newline(count);
                    }
                }
                continue;
            }
            has_loc = false;
            let skip = if len == 1 {
                let is_single_line = match comment.has_loc {
                    true => comment.start_line == comment.end_line,
                    false => !strings::contains_js_line_break(model.comment_value(id)),
                };
                let is_statement = matches!(node, Node::Import(_) | Node::Empty | Node::NewLine);
                match is_single_line && !is_statement && kind != Which::Inner {
                    true => SkipNewLines::All,
                    false => SkipNewLines::Default,
                }
            } else if kind == Which::Inner {
                match index {
                    0 => SkipNewLines::Leading,
                    _ if index == len - 1 => SkipNewLines::Trailing,
                    _ => SkipNewLines::Default,
                }
            } else {
                SkipNewLines::Default
            };
            self.print_comment(id, skip);
        }
        if kind == Which::Trailing && has_loc && last_line != 0 {
            self.last_comment_line = last_line;
        }
        Printed::All
    }

    // ───────────────────────────── generators/ ─────────────────────────────

    fn print_node(&mut self, node: Node) {
        let model = self.model;
        match node {
            Node::Interpreter => {
                let span = model.interpreter.map(|it| it.0).unwrap_or_default();
                self.token(model.file.slice(span));
                self.newline_char();
            }
            Node::Directive(index) => {
                self.print(Node::DirectiveLiteral(index), false, 0);
                self.semicolon(false);
            }
            Node::DirectiveLiteral(index) => {
                self.token(model.file.slice(model.directives[index as usize].literal))
            }
            Node::Import(index) => self.import_declaration(index),
            Node::Specifier(index) => self.import_specifier(index),
            Node::Imported(index) => {
                self.module_export_name(model.specifiers[index as usize].imported)
            }
            Node::Local(index) => self.module_export_name(model.specifiers[index as usize].local),
            Node::Source(_) | Node::AttributeKey(_) | Node::AttributeValue(_) => {
                let text = model.file.slice(model.span(node).unwrap_or_default());
                match matches!(text.first(), Some(b'"' | b'\'')) {
                    true => self.token(text),
                    false => self.word(text),
                }
            }
            Node::Attribute(start) => {
                self.print(Node::AttributeKey(start), false, 0);
                self.token_char(b':');
                self.space();
                self.print(Node::AttributeValue(start), false, 0);
            }
            Node::Empty => self.semicolon(true),
            Node::NewLine => {
                self.print(Node::NewLineLiteral, false, 0);
                self.semicolon(false);
                self.queued = Queued::HiddenSemicolon;
            }
            Node::NewLineLiteral => {
                self.maybe_print_inner_comments();
                self.flush();
                self.out.extend_from_slice(self.end_of_line);
                self.out.extend_from_slice(self.end_of_line);
                self.protected_len = self.out.len();
                self.last = LAST_IS_TEXT;
                self.no_line_terminator = false;
            }
        }
    }

    /// An `Identifier`, or a `StringLiteral`.
    fn module_export_name(&mut self, name: bun_lint::ast::Ident<'a>) {
        match name.is_string() {
            true => self.token(self.model.file.slice(name.span())),
            false => self.word(name.bytes()),
        }
    }

    fn import_specifier(&mut self, index: u32) {
        let specifier = self.model.specifiers[index as usize];
        match specifier.kind {
            SpecifierKind::Default => self.print(Node::Local(index), false, 0),
            SpecifierKind::Namespace => {
                self.token_char(b'*');
                self.space();
                self.word(b"as");
                self.space();
                self.print(Node::Local(index), false, 0);
            }
            SpecifierKind::Named(kind) => {
                if kind == ImportKind::Type {
                    self.word(b"type");
                    self.space();
                }
                self.print(Node::Imported(index), false, 0);
                // `imported.name` of a string is undefined.
                if specifier.imported.is_string()
                    || specifier.local.bytes() != specifier.imported.bytes()
                {
                    self.space();
                    self.word(b"as");
                    self.space();
                    self.print(Node::Local(index), false, 0);
                }
            }
        }
    }

    /// Same as `import_declaration`, for when no import has a comment in it.
    fn import_declaration_without_comments(&mut self, index: u32) {
        let model = self.model;
        let declaration = model.declarations[index as usize];
        self.flush();
        let out = &mut self.out;
        out.extend_from_slice(b"import ");
        if declaration.import_kind == ImportKind::Type {
            out.extend_from_slice(b"type ");
        } else if let Some(phase) = import_phase_text(declaration.import.phase())
            && declaration.span.is_some()
        {
            out.extend_from_slice(phase.as_bytes());
            out.push(b' ');
        }
        let specifiers = model.specifiers_of(&declaration);
        let mut is_in_braces = false;
        for (at, &specifier) in specifiers.iter().enumerate() {
            let specifier = &model.specifiers[specifier as usize];
            if at > 0 {
                out.extend_from_slice(b", ");
            }
            match specifier.kind {
                SpecifierKind::Default => {}
                SpecifierKind::Namespace => out.extend_from_slice(b"* as "),
                SpecifierKind::Named(kind) => {
                    if !std::mem::replace(&mut is_in_braces, true) {
                        out.extend_from_slice(b"{ ");
                    }
                    if kind == ImportKind::Type {
                        out.extend_from_slice(b"type ");
                    }
                    let is_string = specifier.imported.is_string();
                    if is_string || specifier.local.bytes() != specifier.imported.bytes() {
                        out.extend_from_slice(if is_string {
                            model.file.slice(specifier.imported.span())
                        } else {
                            specifier.imported.bytes()
                        });
                        out.extend_from_slice(b" as ");
                    }
                }
            }
            out.extend_from_slice(specifier.local.bytes());
        }
        if is_in_braces {
            out.extend_from_slice(b" }");
        } else if declaration.import_kind == ImportKind::Type && specifiers.is_empty() {
            out.extend_from_slice(b"{}");
        }
        if !specifiers.is_empty() || declaration.import_kind == ImportKind::Type {
            out.extend_from_slice(b" from ");
        }
        out.extend_from_slice(model.file.slice(model.source_span(&declaration)));
        if let Some(attributes) = declaration
            .import
            .attributes()
            .filter(|_| declaration.has_attributes)
        {
            let is_legacy = self.attributes_keyword == AttributesKeyword::WithLegacy;
            out.push(b' ');
            out.extend_from_slice(self.attributes_keyword.word());
            out.extend_from_slice(if is_legacy { b" " } else { b" { " });
            let mut is_first = true;
            for attribute in attributes.entries().iter() {
                let (Some(key), Some(value)) =
                    (attribute_key_span(model.file, attribute), attribute.value())
                else {
                    continue;
                };
                if !std::mem::replace(&mut is_first, false) {
                    out.extend_from_slice(b", ");
                }
                out.extend_from_slice(model.file.slice(key));
                out.extend_from_slice(b": ");
                out.extend_from_slice(model.file.slice(value.span()));
            }
            if !is_legacy {
                out.extend_from_slice(b" }");
            }
        }
        self.last = LAST_IS_TEXT;
        self.semicolon(false);
    }

    fn import_declaration(&mut self, index: u32) {
        let model = self.model;
        if !model.has_comments_in_imports {
            return self.import_declaration_without_comments(index);
        }
        let declaration = model.declarations[index as usize];
        self.word(b"import");
        self.space();
        if declaration.import_kind == ImportKind::Type {
            self.no_indent_inner_comments_here();
            self.word(b"type");
            self.space();
        } else if let Some(phase) = import_phase_text(declaration.import.phase())
            && declaration.span.is_some()
        {
            self.no_indent_inner_comments_here();
            self.word(phase.as_bytes());
            self.space();
        }

        let specifiers = model.specifiers_of(&declaration);
        let has_specifiers = !specifiers.is_empty();
        let special = specifiers
            .iter()
            .take_while(|it| {
                !matches!(
                    model.specifiers[**it as usize].kind,
                    SpecifierKind::Named(_)
                )
            })
            .count();
        for (at, &specifier) in specifiers[..special].iter().enumerate() {
            self.print(Node::Specifier(specifier), false, 0);
            if at + 1 < specifiers.len() {
                self.token_char(b',');
                self.space();
            }
        }
        if special < specifiers.len() {
            self.token_char(b'{');
            self.space();
            let nodes: Vec<Node> = specifiers[special..]
                .iter()
                .map(|it| Node::Specifier(*it))
                .collect();
            self.print_list(&nodes);
            self.space();
            self.token_char(b'}');
        } else if declaration.import_kind == ImportKind::Type && !has_specifiers {
            self.token_char(b'{');
            self.token_char(b'}');
        }
        if has_specifiers || declaration.import_kind == ImportKind::Type {
            self.space();
            self.word(b"from");
            self.space();
        }

        let source = Node::Source(model.source_span(&declaration).start);
        let attributes = declaration
            .import
            .attributes()
            .filter(|_| declaration.has_attributes);
        match attributes {
            Some(attributes) => {
                self.print(source, true, 0);
                self.space();
                // `_printAttributes`
                self.word(self.attributes_keyword.word());
                self.space();
                let nodes: Vec<Node> = (attributes.entries().iter())
                    .filter(|it| attribute_key_span(model.file, *it).is_some())
                    .map(|it| Node::Attribute(it.span().start))
                    .collect();
                if self.attributes_keyword == AttributesKeyword::WithLegacy {
                    self.print_list(&nodes);
                } else {
                    self.token(b"{");
                    self.space();
                    self.print_list(&nodes);
                    self.space();
                    self.token(b"}");
                }
            }
            None => self.print(source, false, 0),
        }
        self.semicolon(false);
    }
}

/// `adjustMultilineComment`: strips up to `offset` whitespace characters from the start of every line of `comment` but
/// the first, and puts `indent_size` spaces there.
fn adjust_multiline_comment(comment: &[u8], offset: u32, indent_size: u32) -> Vec<u8> {
    let mut out = Vec::with_capacity(comment.len());
    let mut rest = comment;
    while let Some(at) = strings::index_of_char_usize(rest, b'\n') {
        out.extend_from_slice(&rest[..=at]);
        out.resize(out.len() + indent_size as usize, b' ');
        rest = &rest[at + 1..];
        // `\n\s{1,offset}`, which can also match line breaks.
        for _ in 0..offset {
            match strings::js_whitespace_len(rest) {
                0 => break,
                len => rest = &rest[len..],
            }
        }
    }
    out.extend_from_slice(rest);
    out
}
