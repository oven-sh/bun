//! `rangeStart` and `rangeEnd`: formats only the statements that the range touches.
//!
//! This is Prettier's `formatRange` (`src/main/core.js`) and `calculateRange`
//! (`src/main/range.js`). The range is widened to whole statements. Their text is parsed and
//! formatted as a separate file, indented like the line it starts on, and spliced back in.

use crate::cursor::format_with;
use crate::ir::element::{Align, FormatElement, Tag};
use crate::ir::prelude::{Format, Formatter, hard_line_break};
use crate::js::ast_nodes::{AstNodes, ExpressionStatement, Program, node_as_ast_nodes};
use crate::js::format::is_in_head_of_for;
use crate::js::print::flow::is_content_of_declare_export;
use crate::js::print::program::ends_before_semicolon;
use crate::options::{LineEnding, MdxBlock};
use crate::text::BOM;
use crate::{FormatError, FormatOptions, Scratch};
use bun_lint::ast::{Expr, ExprTag, File, FnBody, FnKind, Node, Stmt, StmtKind};
use bun_lint::span::Span;
use smallvec::SmallVec;

/// True if `range` has an `await` or a `yield`, but not the function that it belongs to.
fn has_at_top_level<'a>(tag: ExprTag, range: Span, file: &'a File<'a>) -> bool {
    (file.exprs_of_kind(tag))
        .filter(|it| range.contains(it.span()))
        .filter_map(|it| {
            let mut funcs = Node::Expr(it).ancestors().filter_map(Node::as_func);
            funcs.find(|it| !it.inherits_await_and_yield())
        })
        .map(|it| it.proposal_of_block().map_or_else(|| it.span(), Expr::span))
        .any(|it| !range.contains(it))
}

fn has_html_comment<'a>(range: Span, file: &'a File<'a>) -> bool {
    (file.comments_by_id()).any(|it| range.contains(it.span()) && !it.text().starts_with(b"/"))
}

/// How to parse the text of a range.
#[derive(Copy, Clone)]
pub struct ParseRange {
    pub kind: RangeKind,
    /// Prettier turns `yield [a, b];` into `yield[(a, b)];`.
    pub is_in_generator: bool,
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub enum RangeKind {
    LikeFile,
    /// For a part of an async function. Prettier turns its `await [a, b];` into `await[(a, b)];` in a CommonJS file.
    WithTopLevelAwait,
}

/// Appends `file`'s text to `out`, with the part selected by `options.range_start` and
/// `options.range_end` formatted. If neither is set, the whole file is formatted.
///
/// `parse` is called with a slice of the text. It must parse the slice the way `file`
/// was parsed, as a file with the same name, and pass the result to its last argument.
///
/// Returns the new position, within the appended text, of the cursor at `options.cursor_offset` in
/// `file`'s text. It's in UTF-16 code units like the option. Returns `None` if there's no cursor.
pub fn format_with_cursor<'a>(
    file: &'a File<'a>,
    options: &FormatOptions,
    scratch: &mut Scratch,
    out: &mut Vec<u8>,
    parse: impl Fn(&[u8], ParseRange, &mut dyn for<'b> FnMut(&'b File<'b>)),
) -> Result<Option<u32>, FormatError> {
    let text = file.text();
    let is_import_or_export = |statement: Stmt<'a>| {
        statement.is_exported()
            || matches!(
                statement.kind(),
                StmtKind::Import(_)
                    | StmtKind::ExportNamed(_)
                    | StmtKind::ExportDefault(_)
                    | StmtKind::ExportStar { alias: Some(_), .. }
            )
    };
    if options.mdx == Some(MdxBlock::EsSyntax) && !file.body().iter().all(is_import_or_export) {
        return Err(FormatError::SyntaxError);
    }
    let first = if text.starts_with(BOM) { BOM.len() } else { 0 };
    let Offsets { start, end, cursor } = Offsets::new(text, first, options);
    if start >= end && text.len() > first {
        out.extend_from_slice(text);
        return Ok(options.cursor_offset);
    }
    if start <= first && end >= text.len() {
        return crate::cursor::format_with_cursor(file, options, scratch, out);
    }
    if file.has_parse_errors() {
        return Err(FormatError::SyntaxError);
    }

    let range = calculate_range(file, start as u32, end as u32)
        .unwrap_or_else(|| Span::empty(first as u32));
    let (start, end) = (range.start as usize, range.end as usize);
    let (Some(before), Some(slice), Some(after)) =
        (text.get(..start), text.get(start..end), text.get(end..))
    else {
        return Err(FormatError::InvalidDocument);
    };

    let mut formatted = Vec::new();
    // The cursor's offset in `formatted`, if it's inside the range.
    let mut cursor_in_formatted = None;
    if !bun_core::strings::trim_js_whitespace_start(slice).is_empty() {
        let alignment = alignment_size(
            before.get(first..).unwrap_or_default(),
            options.indent_width.value(),
        );
        let cursor_in_slice = cursor
            .filter(|&cursor| start < cursor && cursor <= end)
            .map(|cursor| cursor - start);
        let slice_options = FormatOptions {
            range_start: None,
            range_end: None,
            cursor_offset: cursor_in_slice.map(|cursor| {
                bun_core::strings::wtf8_len_utf16(slice.get(..cursor).unwrap_or(slice))
            }),
            line_ending: LineEnding::Lf,
            ..options.clone()
        };
        let mut result = Err(FormatError::SyntaxError);
        // A script takes `await` for a name, and a module takes `<!--` for operators.
        let keeps_meaning = |kind: &RangeKind| match kind {
            RangeKind::LikeFile => !has_at_top_level(ExprTag::Await, range, file),
            RangeKind::WithTopLevelAwait => !has_html_comment(range, file),
        };
        let is_in_generator = has_at_top_level(ExprTag::Yield, range, file);
        let both = [RangeKind::LikeFile, RangeKind::WithTopLevelAwait];
        for kind in both.into_iter().filter(keeps_meaning) {
            let how = ParseRange {
                kind,
                is_in_generator,
            };
            parse(slice, how, &mut |slice_file| {
                result = format_with(
                    slice_file,
                    &slice_options,
                    scratch,
                    &mut formatted,
                    alignment > 0,
                    |file, f| {
                        write_aligned(file, alignment, f);
                    },
                );
            });
            if result != Err(FormatError::SyntaxError) {
                break;
            }
        }
        cursor_in_formatted = result?.and_then(|cursor| offset_of_utf16_index(&formatted, cursor));
        formatted.truncate(bun_core::strings::trim_js_whitespace_end(&formatted).len());
    }

    // Assemble everything with `\n`, and convert the line endings at the end.
    let mut whole = Vec::with_capacity(text.len() + formatted.len());
    let mut cursor_in_whole = None;
    write_with_line_ending(before, LineEnding::Lf, &mut whole);
    if let Some(cursor) = cursor.filter(|&cursor| cursor <= start) {
        cursor_in_whole =
            Some(whole.len() - normalized_len(before.get(cursor..).unwrap_or_default()));
    }
    if let Some(cursor) = cursor_in_formatted {
        cursor_in_whole = Some(whole.len() + cursor);
    }
    whole.extend_from_slice(&formatted);
    if let Some(cursor) = cursor.filter(|&cursor| cursor > end) {
        cursor_in_whole =
            Some(whole.len() + normalized_len(text.get(end..cursor).unwrap_or_default()));
    }
    write_with_line_ending(after, LineEnding::Lf, &mut whole);

    let line_ending = options.line_ending.resolve(&text[first..]);
    let out_start = out.len();
    let cursor_in_whole = cursor_in_whole.map(|cursor| cursor.min(whole.len()));
    let (up_to_cursor, rest) = whole.split_at(cursor_in_whole.unwrap_or(0));
    write_with_line_ending(up_to_cursor, line_ending, out);
    let cursor_in_out =
        cursor_in_whole.map(|_| bun_core::strings::wtf8_len_utf16(&out[out_start..]));
    write_with_line_ending(rest, line_ending, out);
    Ok(cursor_in_out)
}

/// Length of `text` once every `\r\n` is replaced with `\n`.
pub(crate) fn normalized_len(text: &[u8]) -> usize {
    text.len() - bun_core::strings::count(text, b"\r\n")
}

/// `rangeStart`, `rangeEnd` and `cursorOffset`, converted from UTF-16 code units to byte offsets.
pub(crate) struct Offsets {
    pub(crate) start: usize,
    pub(crate) end: usize,
    pub(crate) cursor: Option<usize>,
}

impl Offsets {
    /// Prettier's `normalizeInputAndOptions`. `first` is the offset just past `text`'s byte order
    /// mark.
    pub(crate) fn new(text: &[u8], first: usize, options: &FormatOptions) -> Offsets {
        // Once `\r\n` becomes `\n`, an offset between the two bytes lands after the line break.
        let after_line_break = |at: usize| match text.get(at.wrapping_sub(1)..=at) {
            Some(b"\r\n") => at + 1,
            _ => at,
        };
        // An offset inside the byte order mark or past the end of the text counts as unset.
        let offset_of = |index: Option<u32>| {
            offset_of_utf16_index(text, index?)
                .map(after_line_break)
                .filter(|&offset| offset >= first)
        };
        Offsets {
            start: offset_of(options.range_start).unwrap_or(first),
            end: offset_of(options.range_end).unwrap_or(text.len()),
            cursor: offset_of(options.cursor_offset),
        }
    }
}

/// Returns `None` if `index` is past the end of `text`.
fn offset_of_utf16_index(text: &[u8], index: u32) -> Option<usize> {
    use bun_core::strings::{wtf8_len_utf16, wtf8_offset_of_utf16_index};
    (index <= wtf8_len_utf16(text)).then(|| wtf8_offset_of_utf16_index(text, index))
}

/// Prettier's `getAlignmentSize` for the leading whitespace of `before`'s last line.
pub(crate) fn alignment_size(before: &[u8], tab_width: u32) -> usize {
    let last = |line_break| {
        bun_core::strings::last_index_of_char(before, line_break).map_or(0, |at| at + 1)
    };
    let line_start = last(b'\n').max(last(b'\r'));
    let (mut rest, mut size, tab_width) = (&before[line_start..], 0, tab_width.max(1) as usize);
    loop {
        match bun_core::strings::js_whitespace_len(rest) {
            0 => return size,
            len => {
                size = if rest[0] == b'\t' {
                    size + tab_width - size % tab_width
                } else {
                    size + 1
                };
                rest = &rest[len..];
            }
        }
    }
}

/// Appends `text` with each `\r\n`, `\r` and `\n` replaced by `line_ending`.
pub(crate) fn write_with_line_ending(mut text: &[u8], line_ending: LineEnding, out: &mut Vec<u8>) {
    while let Some(at) = bun_core::strings::index_of_any(text, b"\r\n") {
        out.extend_from_slice(&text[..at]);
        out.extend_from_slice(line_ending.as_bytes());
        let len = if text[at..].starts_with(b"\r\n") {
            2
        } else {
            1
        };
        text = &text[at + len..];
    }
    out.extend_from_slice(text);
}

/// Writes `file`'s document with every line indented by `alignment` extra columns. Prettier's
/// `addAlignmentToDoc`.
fn write_aligned<'a>(file: &'a File<'a>, alignment: usize, f: &mut Formatter<'a>) {
    let tab_width = f.options().indent_width.value().max(1) as usize;
    let (levels, spaces) = (alignment / tab_width, (alignment % tab_width) as u32);
    if spaces > 0 {
        f.write_element(FormatElement::Tag(Tag::StartAlign(Align(spaces))));
    }
    for _ in 0..levels {
        f.write_element(FormatElement::Tag(Tag::StartIndent));
    }
    // This line break makes the indentation apply to the first line too. It's trimmed from the
    // result.
    if alignment > 0 {
        hard_line_break().fmt(f);
    }
    crate::js::format_file(file, f);
    for _ in 0..levels {
        f.write_element(FormatElement::Tag(Tag::EndIndent));
    }
    if spaces > 0 {
        f.write_element(FormatElement::Tag(Tag::EndAlign));
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum Edge {
    Start,
    End,
}

impl Edge {
    pub(crate) fn byte_of(self, text: &[u8]) -> Option<&u8> {
        match self {
            Edge::Start => text.first(),
            Edge::End => text.last(),
        }
    }

    /// True if a node at `span` is a candidate for `offset`. A range doesn't start in a node that
    /// ends at its start, and doesn't end in a node that starts at its end.
    fn is_in(self, offset: u32, span: Span) -> bool {
        match self {
            Edge::Start => span.start <= offset && offset < span.end,
            Edge::End => span.start < offset && offset <= span.end,
        }
    }
}

type Path<'a> = SmallVec<[AstNodes<'a>; 16]>;

/// Prettier's `locStart`, which includes leading decorators.
fn loc_start(node: AstNodes<'_>) -> u32 {
    let class = match node {
        AstNodes::Program(Program(file)) => {
            return if file.has_bom() { BOM.len() as u32 } else { 0 };
        }
        AstNodes::Class(class) => Some(class),
        AstNodes::ExportNamedDeclaration(statement)
        | AstNodes::ExportDefaultDeclaration(statement) => match statement.kind() {
            StmtKind::Class(class) => Some(class),
            _ => None,
        },
        _ => None,
    };
    let start = node.span().start;
    match class.and_then(|class| class.decorators().next()) {
        Some(decorator) => start.min(AstNodes::Decorator(decorator).span().start),
        None => start,
    }
}

fn full_span(node: AstNodes<'_>) -> Span {
    Span::new(loc_start(node), node.span().end)
}

/// Prettier's `locEnd`, where a statement ends before its `;`.
fn loc_end<'a>(node: AstNodes<'a>) -> u32 {
    let span = node.span();
    match ends_before_semicolon(node) {
        true => node.raw().file().without_semicolon(span).end,
        false => span.end,
    }
}

/// The part of Prettier's `isJsSourceElement` that looks at the parent, which it's only given for
/// the start of the range.
fn is_part_of_parent(node: AstNodes<'_>) -> bool {
    matches!(node, AstNodes::VariableDeclaration(statement) if is_in_head_of_for(statement))
        || is_content_of_declare_export(node)
}

/// The rest of it. True if the node's ESTree type is `Directive` or `TSExportAssignment`, starts
/// with `TSDeclare`, or ends with `Statement` or `Declaration`.
fn is_source_element(node: AstNodes<'_>) -> bool {
    use AstNodes as N;
    match node {
        N::Directive(_)
        | N::BlockStatement(_)
        | N::EmptyStatement(_)
        | N::DebuggerStatement(_)
        | N::VariableDeclaration(_)
        | N::ReturnStatement(_)
        | N::IfStatement(_)
        | N::ForStatement(_)
        | N::ForInStatement(_)
        | N::ForOfStatement(_)
        | N::WhileStatement(_)
        | N::DoWhileStatement(_)
        | N::WithStatement(_)
        | N::SwitchStatement(_)
        | N::TryStatement(_)
        | N::ThrowStatement(_)
        | N::BreakStatement(_)
        | N::ContinueStatement(_)
        | N::LabeledStatement(_)
        | N::ImportDeclaration(_)
        | N::ExportAllDeclaration(_)
        | N::ExportNamedDeclaration(_)
        | N::ExportDefaultDeclaration(_)
        | N::TSInterfaceDeclaration(_)
        | N::TSTypeAliasDeclaration(_)
        | N::TSEnumDeclaration(_)
        | N::TSModuleDeclaration(_)
        | N::TSGlobalDeclaration(_)
        | N::TSImportEqualsDeclaration(_)
        | N::TSExportAssignment(_)
        | N::TSNamespaceExportDeclaration(_)
        | N::TSCallSignatureDeclaration(_)
        | N::TSConstructSignatureDeclaration(_)
        | N::ExpressionStatement(ExpressionStatement::Stmt(_)) => true,
        // A `BlockStatement` in Flow.
        N::TSModuleBlock(statement) => statement.file().is_flow(),
        N::Function(func) => matches!(func.owner(), Node::Stmt(_)),
        N::Class(class) => matches!(class.owner(), Node::Stmt(_)),
        // A function body's `BlockStatement`.
        N::FunctionBody(func) if func.kind() == FnKind::StaticBlock => {
            matches!(node.parent(), N::DoExpression(_))
        }
        N::FunctionBody(func) => matches!(func.body(), FnBody::Block(_)),
        _ => false,
    }
}

/// True if the node exists in ESTree and Prettier attaches comments to it.
fn is_in_estree(node: AstNodes<'_>) -> bool {
    use AstNodes as N;
    match node {
        N::Program(_)
        | N::FormalParameters(_)
        | N::ChainExpression(_)
        | N::ExpressionStatement(ExpressionStatement::ArrowBody(_)) => false,
        N::FunctionBody(func) => matches!(func.body(), FnBody::Block(_)),
        _ => true,
    }
}

/// The declaration inside `statement`, if `statement` is `export` followed by a declaration.
fn exported_declaration(statement: Stmt<'_>) -> Option<AstNodes<'_>> {
    use AstNodes as N;
    if !statement.is_exported() {
        return None;
    }
    match statement.kind() {
        StmtKind::Var(_) => Some(N::VariableDeclaration(statement)),
        StmtKind::Interface(_) => Some(N::TSInterfaceDeclaration(statement)),
        StmtKind::TypeAlias(_) => Some(N::TSTypeAliasDeclaration(statement)),
        StmtKind::Enum(_) => Some(N::TSEnumDeclaration(statement)),
        StmtKind::Module(_) => Some(N::TSModuleDeclaration(statement)),
        StmtKind::ImportEquals(_) => Some(N::TSImportEqualsDeclaration(statement)),
        _ => None,
    }
}

/// Prettier's `findNodeAtOffset`. Returns the innermost statement or declaration that contains
/// `offset`, followed by its ancestors from the inside out, excluding the file.
fn find_node_at_offset<'a>(file: &'a File<'a>, offset: u32, edge: Edge) -> Option<Path<'a>> {
    // Siblings don't overlap, so there's only one path down.
    let mut innermost = Node::File(file);
    loop {
        let mut next = None;
        innermost.for_each_child(|child| {
            let (span, estree) = (child.span(), full_span(node_as_ast_nodes(child)));
            if next.is_none()
                && edge.is_in(
                    offset,
                    Span::new(span.start.min(estree.start), span.end.max(estree.end)),
                )
            {
                next = Some(child);
            }
        });
        match next {
            Some(child) => innermost = child,
            None => break,
        }
    }

    // ESTree nodes that don't have a separate node in this AST.
    let inner = match innermost {
        Node::Func(func) => Some(AstNodes::FunctionBody(func)),
        Node::Stmt(statement) => exported_declaration(statement),
        _ => None,
    };
    let module_block = (innermost.as_stmt())
        .filter(|statement| matches!(statement.kind(), StmtKind::Module(_)))
        .map(AstNodes::TSModuleBlock);
    let path = (module_block.into_iter())
        .chain(inner)
        .chain(node_as_ast_nodes(innermost).ancestors());
    let mut path = path.filter(|&node| is_in_estree(node) && edge.is_in(offset, full_span(node)));
    let first = path.find(|&node| {
        is_source_element(node) && !(edge == Edge::Start && is_part_of_parent(node))
    })?;
    Some(std::iter::once(first).chain(path).collect())
}

/// Prettier's `findSiblingAncestors`. Widens each node to an ancestor as long as it stays within
/// the other's side of the range.
fn find_sibling_ancestors<'a>(
    file: AstNodes<'a>,
    start_path: &[AstNodes<'a>],
    end_path: &[AstNodes<'a>],
) -> Option<(AstNodes<'a>, AstNodes<'a>)> {
    let (&(mut start_node), start_ancestors) = start_path.split_first()?;
    let (&(mut end_node), end_ancestors) = end_path.split_first()?;
    if start_node == end_node {
        return Some((start_node, end_node));
    }
    // Prettier's `dropRootParents` only drops the file if other ancestors remain.
    let root = [file];
    let end_ancestors = if end_ancestors.is_empty() {
        &root[..]
    } else {
        end_ancestors
    };

    let start = loc_start(start_node);
    if let Some(&ancestor) = end_ancestors
        .iter()
        .take_while(|&&it| loc_start(it) >= start)
        .last()
    {
        end_node = ancestor;
    }
    let end = loc_end(end_node);
    for &ancestor in start_ancestors.iter().take_while(|&&it| loc_end(it) <= end) {
        if is_source_element(ancestor) {
            start_node = ancestor;
        }
        if start_node == end_node {
            break;
        }
    }
    Some((start_node, end_node))
}

/// Prettier's `calculateRange`. Returns the span to format so that `start..end` is covered.
fn calculate_range<'a>(file: &'a File<'a>, mut start: u32, mut end: u32) -> Option<Span> {
    let text = file.text();
    // Trim whitespace from both ends of the range.
    let selected = text.get(start as usize..end as usize)?;
    let trimmed = bun_core::strings::trim_js_whitespace_start(selected);
    let is_all_white_space = trimmed.is_empty();
    if !is_all_white_space {
        start += (selected.len() - trimmed.len()) as u32;
        end = start + bun_core::strings::trim_js_whitespace_end(trimmed).len() as u32;
    }

    let start_path = find_node_at_offset(file, start, Edge::Start)?;
    let end_path = match is_all_white_space {
        true => start_path.clone(),
        false => find_node_at_offset(file, end, Edge::End)?,
    };
    let root = AstNodes::Program(Program(file));
    let (mut start_node, end_node) = find_sibling_ancestors(root, &start_path, &end_path)?;
    // By itself a function body is a block: Prettier turns its `"use strict";` into `("use strict");`.
    if let AstNodes::FunctionBody(func) = start_node
        && let Some(first) = func.body_statements().and_then(|body| body.first())
        && first.directive().is_some()
    {
        start_node = *start_path.iter().find(|&&node| {
            loc_start(node) < loc_start(start_node)
                && is_source_element(node)
                && !is_part_of_parent(node)
        })?;
    }
    Some(Span::new(
        loc_start(start_node).min(loc_start(end_node)),
        start_node.span().end.max(end_node.span().end),
    ))
}
