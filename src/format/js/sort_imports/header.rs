//! Which comments above the file's first import stay at the top of the file when sorting moves that import.
//!
//! oxfmt moves every comment directly above the first import along with it. `sortImports` from `.oxfmtrc.json` does the
//! same, except for comments that are about the file by their text ([`end_about_the_file`]): a moved `// @ts-nocheck`
//! no longer works. `sortImports` from bunfig.toml or `--sort-imports` goes by position instead ([`end_of_header`]),
//! like TypeScript's `organizeImports` and the Prettier plugins: what's written above the first import is the file's
//! header far more often than a note about that import. No empty line is added after the header, so the comments of the
//! import that comes first are part of it the next time.

use crate::pragma::{has_ignore_pragma, has_pragma};
use bun_core::strings;
use bun_lint::ast::comments::Comment;
use bun_lint::ast::{File, StmtKind};
use bun_lint::fix::{is_file_level_comment, starts_license, starts_next_line_directive};
use bun_lint::linter::is_flow_file;

/// Wraps [`is_file_level_comment`]. `// eslint-disable-next-line`, `// @ts-ignore` and `// @ts-expect-error` apply
/// to the next statement, so they don't count.
fn is_about_the_file(comment: Comment<'_>) -> bool {
    let text = comment.text();
    is_file_level_comment(text, comment.content())
        // These pragmas decide how Prettier parses the file. It matches them loosely: `// @flow.` counts too.
        || (strings::contains_char(text, b'@')
            && (is_flow_file(text, b"") || has_pragma(text) || has_ignore_pragma(text)))
}

/// Returns where the last of `comments`, those before the file's first import, that's about the file ends. 0 if none
/// is. Everything up to there stays above the imports. A license that's written as `//` lines goes on up to the last
/// of them, or up to a comment that `is_for_next_line`.
fn end_about_the_file_until<'a>(
    comments: impl Iterator<Item = Comment<'a>>,
    file: &File<'a>,
    is_for_next_line: fn(Comment<'a>) -> bool,
) -> u32 {
    let mut end = 0;
    let mut license_end = None;
    for comment in comments {
        let line_of = |offset: u32| file.line_of(offset);
        let continues_license = license_end
            .is_some_and(|end| line_of(end) + 1 == line_of(comment.span().start))
            && !is_for_next_line(comment);
        let is_in_license =
            comment.is_line() && (continues_license || starts_license(comment.content()));
        license_end = is_in_license.then(|| comment.span().end);
        if is_in_license || is_about_the_file(comment) {
            end = comment.span().end;
        }
    }
    end
}

/// [`end_about_the_file_until`] a directive for the next line that `--fix` knows.
pub(super) fn end_about_the_file<'a>(
    comments: impl Iterator<Item = Comment<'a>>,
    file: &File<'a>,
) -> u32 {
    end_about_the_file_until(comments, file, |it| starts_next_line_directive(it.text()))
}

/// True if `comment` is a directive for the line or the statement after it, so it goes where that goes. Beyond the
/// directives that [`starts_next_line_directive`] lists, this goes by how tools name them, in any case:
/// `// cSpell:disable-next-line`, `// Stryker disable next-line all`, `// trunk-ignore(eslint)`. A comment that's taken
/// for one by mistake moves with its import, as every comment did before there was a header.
fn is_for_next_line(comment: Comment<'_>) -> bool {
    let text = comment.text();
    if starts_next_line_directive(text) {
        return true;
    }
    fn content(text: &[u8]) -> &[u8] {
        let is_before = |byte: &&u8| matches!(byte, b'/' | b'*') || byte.is_ascii_whitespace();
        let start = text.iter().take_while(is_before).count();
        text.get(start..).unwrap_or_default()
    }
    let mut words = strings::tokenize_any(content(text), b" \t\r\n");
    let mut word = || words.next().unwrap_or_default();
    let (first, second, third) = (word(), word(), word());
    let contains = strings::contains_case_insensitive_ascii;
    let starts_with = strings::starts_with_case_insensitive_ascii;
    let names_next_line = |word: &[u8]| {
        [
            &b"next-line"[..],
            b"nextline",
            b"disable-next",
            b"ignore-next",
        ]
        .iter()
        .any(|part| contains(word, part))
    };
    // `// trunk-ignore(eslint)`, `// deno-coverage-ignore`, but not `// deno-coverage-ignore-file`
    let tool = first
        .iter()
        .take_while(|byte| !matches!(byte, b'(' | b'[' | b':'));
    let tool = first.get(..tool.count()).unwrap_or_default();
    let suffix = tool.len().checked_sub("-ignore".len());
    let ends_in_ignore = suffix
        .filter(|start| *start > 0)
        .and_then(|start| tool.get(start..))
        .is_some_and(|end| strings::eql_case_insensitive_ascii(end, b"-ignore", true));
    names_next_line(first)
        || ends_in_ignore
        // `// spell-checker: disable-next-line`
        || (first.ends_with(b":") && names_next_line(second))
        // `// Stryker disable next-line all`
        || ((contains(second, b"disable") || contains(second, b"ignore")) && starts_with(third, b"next"))
        // Deno's. Semgrep's applies to the next line if it's on a line of its own, which it is above an import.
        || first.starts_with(b"@ts-types")
        || starts_with(first, b"nosem")
        // TypeScript also reads a directive on the last line of a block comment.
        || (comment.is_multiline_block() && {
            let last_line = strings::split(comment.content(), b"\n").last().unwrap_or_default();
            let last_line = content(last_line);
            last_line.starts_with(b"@ts-expect-error") || last_line.starts_with(b"@ts-ignore")
        })
}

/// Returns where the comments that stay at the top of `file` end, for `sortImports` from bunfig.toml. 0 if there are
/// none. They are the comments above the first import, up to a directive for the next line (`// @ts-ignore`) or a
/// comment on the import's own line: those go where the import goes. Comments about the file by their text stay even
/// after one of these.
///
/// An import that comes after other code has no header above it, so only the text counts there.
pub(super) fn end_of_header<'a>(file: &'a File<'a>) -> u32 {
    let (mut previous_end, mut is_after_code) = (0, false);
    for statement in file.body().iter() {
        let span = statement.span();
        if !matches!(statement.kind(), StmtKind::Import(_)) {
            is_after_code |= statement.directive().is_none();
            previous_end = span.end;
            continue;
        }
        // A comment on the line where the previous statement ends belongs to that statement, unless the import is on
        // that line too.
        let import_line = file.line_of(span.start);
        let previous_line = (previous_end > 0)
            .then(|| file.line_of(previous_end))
            .filter(|line| *line < import_line);
        let above = (0..file.comment_count() as u32)
            .map(|id| file.comment(id))
            .skip_while(|it| {
                it.span().start < previous_end
                    || Some(file.line_of(it.span().start)) == previous_line
            })
            .take_while(|it| it.span().end <= span.start);
        let about_the_file = end_about_the_file_until(above.clone(), file, is_for_next_line);
        if is_after_code {
            return about_the_file;
        }
        let by_position = above
            .take_while(|it| !is_for_next_line(*it) && file.line_of(it.span().end) < import_line)
            .last()
            .map_or(0, |it| it.span().end);
        return about_the_file.max(by_position);
    }
    0
}
