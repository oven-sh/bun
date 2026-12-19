//! What a build keeps of the source text beside the syntax tree. `bun run` collects none of it.

use bun_core::strings;

use crate::{Loc, Range};

/// What happens to the comments that [`is_legal_comment`] accepts.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub enum LegalComments {
    /// The marked ones (`/*!` and `//!`) stay in place and the rest are dropped.
    #[default]
    MarkedInline,
    Inline,
    None,
    EndOfFile,
    LinkedWithComment,
    ExternalWithoutComment,
}

impl LegalComments {
    #[inline]
    pub fn is_inline(self, is_marked: bool) -> bool {
        self == Self::Inline || (is_marked && self == Self::MarkedInline)
    }

    pub fn is_extracted(self) -> bool {
        self == Self::EndOfFile || self.has_external_file()
    }

    pub fn has_external_file(self) -> bool {
        matches!(self, Self::LinkedWithComment | Self::ExternalWithoutComment)
    }
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub struct TriviaOptions {
    /// Collect `source_map_comment` and `close_brace_locs`.
    pub source_map: bool,
    pub legal_comments: LegalComments,
    /// Collect `import_comments` and `expr_comments`.
    pub magic_comments: bool,
}

impl TriviaOptions {
    pub fn collects_anything(self) -> bool {
        self != Self::default()
    }
}

/// Sorted by location.
#[derive(Clone, Copy)]
pub struct ExprComments<'a>(pub &'a [ExprComment<'a>]);

pub type ExprComment<'a> = (Loc, &'a [u8]);

impl<'a> ExprComments<'a> {
    pub fn at(self, loc: Loc) -> &'a [ExprComment<'a>] {
        let (_, rest) = self
            .0
            .split_at(self.0.partition_point(|it| it.0.start < loc.start));
        rest.split_at(rest.partition_point(|it| it.0.start == loc.start))
            .0
    }
}

/// A read of `this.name` in a top-level function that uses `this` for nothing else. Only recorded when bundling.
#[derive(Clone, Copy)]
pub struct ThisMember {
    /// Its `open_parens_loc`.
    pub function: Loc,
    pub name: crate::StoreStr,
    pub is_called: bool,
}

pub struct Trivia<'a> {
    /// The URL in the last `sourceMappingURL` comment.
    pub source_map_comment: Option<Range>,
    /// The `{` and `}` of the bodies whose node has no `close_brace_loc`, sorted.
    pub close_brace_locs: &'a [(Loc, Loc)],
    /// Where each immediately called function starts, and the `(` or the template of its call, sorted.
    pub called_function_locs: &'a [(Loc, Loc)],
    /// Sorted by function.
    pub this_members: &'a [ThisMember],
    /// The extracted ones. As statements, they would keep the parser and the linker from seeing
    /// that a file only re-exports or has no side effects.
    pub legal_comments: &'a [&'a [u8]],
    /// The comments around the first argument of `import()`, by the location of `import`. They mean
    /// something to other bundlers: https://webpack.js.org/api/module-methods/#magic-comments
    pub import_comments: ExprComments<'a>,
    /// The comments that [`is_magic_comment`] accepts, by the location of the next token.
    pub expr_comments: ExprComments<'a>,
}

impl Trivia<'_> {
    pub const EMPTY: Trivia<'static> = Trivia {
        source_map_comment: None,
        close_brace_locs: &[],
        called_function_locs: &[],
        this_members: &[],
        legal_comments: &[],
        import_comments: ExprComments(&[]),
        expr_comments: ExprComments(&[]),
    };

    pub fn this_members_of(&self, function: Loc) -> &[ThisMember] {
        let all = self.this_members;
        let (_, rest) = all.split_at(all.partition_point(|it| it.function.start < function.start));
        rest.split_at(rest.partition_point(|it| it.function == function))
            .0
    }

    #[inline]
    pub fn close_brace_loc(&self, open_brace_loc: Loc) -> Option<Loc> {
        find_loc(self.close_brace_locs, open_brace_loc)
    }

    #[inline]
    pub fn loc_of_call(&self, function_loc: Loc) -> Option<Loc> {
        find_loc(self.called_function_locs, function_loc)
    }
}

fn find_loc(locs: &[(Loc, Loc)], loc: Loc) -> Option<Loc> {
    let index = locs.binary_search_by_key(&loc.start, |(it, _)| it.start);
    Some(locs.get(index.ok()?)?.1)
}

/// The range of the URL, if the `comment` at `loc` is `//# sourceMappingURL=` or another form of it.
pub fn source_map_url_in_comment(comment: &[u8], loc: Loc) -> Option<Range> {
    let [b'/', kind, b'#' | b'@', rest @ ..] = comment else {
        return None;
    };
    let rest = rest.strip_prefix(b" sourceMappingURL=")?;
    let start = loc.start + (comment.len() - rest.len()) as i32;
    let url = match kind {
        b'*' => rest.strip_suffix(b"*/")?,
        _ => rest,
    };
    let len = strings::index_of_any(url, b" \t\r\n").unwrap_or(url.len());
    (len > 0).then_some(Range {
        loc: Loc { start },
        len: len as i32,
    })
}

#[inline]
pub fn is_marked_comment(comment: &[u8]) -> bool {
    matches!(comment, [_, _, b'!', ..])
}

pub fn is_legal_comment(comment: &[u8]) -> bool {
    let is_annotation = |rest: &[u8]| {
        strings::has_prefix_with_word_boundary(rest, b"license")
            || strings::has_prefix_with_word_boundary(rest, b"preserve")
    };
    is_marked_comment(comment)
        || (strings::split(comment, b"@").skip(1).any(is_annotation)
            && source_map_url_in_comment(comment, Loc::EMPTY).is_none())
}

/// `/* @vite-ignore */`, `/* webpackIgnore: true */` and the like.
pub fn is_magic_comment(comment: &[u8]) -> bool {
    let mut text = comment;
    while let [b'/' | b'*' | b' ' | b'\t' | b'\r' | b'\n', rest @ ..] = text {
        text = rest;
    }
    let is_option_of = |tool: &[u8]| {
        matches!(text.strip_prefix(tool), Some([b'A'..=b'Z', ..]))
            && strings::contains_char(text, b':')
    };
    text.starts_with(b"@vite-ignore")
        || is_option_of(b"webpack")
        || is_option_of(b"rspack")
        || is_option_of(b"turbopack")
}

/// Removes the indentation that all lines of `comment` share. `before` is the source up to it.
pub fn comment_text_without_indent<'a>(
    arena: &'a bun_alloc::Arena,
    before: &[u8],
    comment: &'a [u8],
) -> &'a [u8] {
    let mut lines =
        strings::split(comment, b"\n").map(|line| line.strip_suffix(b"\r").unwrap_or(line));
    let first_line = lines.next().unwrap_or_default();
    let lines: Vec<&[u8]> = lines.collect();
    if lines.is_empty() {
        return comment;
    }

    let column = before.len() - strings::last_index_of_char(before, b'\n').map_or(0, |i| i + 1);
    let indent_of = |line: &&[u8]| line.len() - strings::trim_left(line, b" \t").len();
    let indent = lines.iter().map(indent_of).fold(column, usize::min);
    let mut text = first_line.to_vec();
    for line in lines {
        text.push(b'\n');
        text.extend_from_slice(&line[indent..]);
    }
    arena.alloc_slice_copy(&text)
}
