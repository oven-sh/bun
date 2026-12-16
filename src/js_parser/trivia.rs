//! Collects the [`Trivia`] of a file.

use bun_ast::trivia::{
    ExprComments, Trivia, comment_text_without_indent, is_legal_comment, is_magic_comment,
    source_map_url_in_comment,
};
use bun_ast::{Expr, ExprData, Loc, Range};
use bun_core::strings;
use bun_sort::SortByNumber;

use crate::p::P;

/// Backtracking can record an entry twice.
#[derive(Default)]
pub(crate) struct TriviaBuilder {
    close_brace_locs: Vec<(Loc, Loc)>,
    called_function_locs: Vec<(Loc, Loc)>,
    import_comments: Vec<(Loc, Range)>,
}

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    /// Call this when the current token is the `}`.
    #[inline]
    pub(crate) fn save_close_brace_loc(&mut self, open_brace_loc: Loc) {
        if self.options.trivia.source_map {
            let locs = (open_brace_loc, self.lexer.loc());
            self.trivia.close_brace_locs.push(locs);
        }
    }

    /// Call this when the current token is the `(` or the template of a call.
    #[inline]
    pub(crate) fn save_loc_of_called_function(&mut self, target: &Expr) {
        if matches!(target.data, ExprData::EFunction(_) | ExprData::EArrow(_)) {
            let locs = (target.loc, self.lexer.loc());
            self.trivia.called_function_locs.push(locs);
        }
    }

    /// Where the next comment or token starts.
    fn loc_after_comment(&self, comment: Range) -> Loc {
        let rest = self
            .source
            .contents
            .get(comment.end_i()..)
            .unwrap_or_default();
        Loc {
            start: (self.source.contents.len() - rest.trim_ascii_start().len()) as i32,
        }
    }

    /// Saves the comments right before the current token.
    pub(crate) fn save_import_comments_here(&mut self, import_loc: Loc) {
        if !self.options.trivia.magic_comments {
            return;
        }
        let mut next = self.lexer.loc();
        for &comment in self.lexer.all_comments.iter().rev() {
            if !self.loc_after_comment(comment).eql(next) {
                break;
            }
            self.trivia.import_comments.push((import_loc, comment));
            next = comment.loc;
        }
    }

    fn find_magic_comments(&self) -> Vec<(Loc, Range)> {
        let mut found = Vec::new();
        if self.options.trivia.magic_comments {
            let (mut next_comment, mut next_token) = (Loc::EMPTY, Loc::EMPTY);
            for &comment in self.lexer.all_comments.iter().rev() {
                let next = self.loc_after_comment(comment);
                if !next.eql(next_comment) {
                    next_token = next;
                }
                next_comment = comment.loc;
                if is_magic_comment(self.source.text_for_range(comment)) {
                    found.push((next_token, comment));
                }
            }
        }
        found
    }

    fn to_expr_comments(&self, mut comments: Vec<(Loc, Range)>) -> ExprComments<'a> {
        let key = |(loc, range): &(Loc, Range)| ((loc.start as u64) << 32) | range.loc.start as u64;
        comments.sort_by_number(key);
        comments.dedup_by_key(|comment| key(comment));
        let comments: Vec<_> = (comments.into_iter())
            .filter_map(|(loc, range)| {
                let text = self.source.text_for_range(range);
                let has_other_meaning = is_legal_comment(text)
                    || strings::contains(text, b"__PURE__")
                    || strings::contains(text, b"URL=");
                (!has_other_meaning).then(|| (loc, self.comment_text(range.loc, text)))
            })
            .collect();
        ExprComments(self.arena.alloc_slice_copy(&comments))
    }

    /// The runtime prints a comment as it is.
    pub(crate) fn comment_text(&self, loc: Loc, text: &'a [u8]) -> &'a [u8] {
        if !self.options.trivia.collects_anything() {
            return text;
        }
        let before = self.source.contents.get(..loc.i()).unwrap_or_default();
        comment_text_without_indent(self.arena, before, text)
    }

    pub(crate) fn take_trivia(&mut self) -> &'a Trivia<'a> {
        let options = self.options.trivia;
        let TriviaBuilder {
            mut close_brace_locs,
            mut called_function_locs,
            import_comments,
        } = core::mem::take(&mut self.trivia);
        called_function_locs.sort_by_number(|(function, _)| function.start as u32);
        let called_function_locs = self.arena.alloc_slice_copy(&called_function_locs);
        if !options.collects_anything() {
            return match called_function_locs.is_empty() {
                true => &Trivia::EMPTY,
                false => self.arena.alloc(Trivia {
                    called_function_locs,
                    ..Trivia::EMPTY
                }),
            };
        }

        close_brace_locs.sort_by_number(|(open, _)| open.start as u32);

        let mut source_map_comment = None;
        let mut legal_comments = Vec::new();
        for &range in &self.lexer.all_comments {
            let text = self.source.text_for_range(range);
            if let Some(url) = source_map_url_in_comment(text, range.loc) {
                source_map_comment = options.source_map.then_some(url);
            } else if options.legal_comments.is_extracted() && is_legal_comment(text) {
                legal_comments.push(self.comment_text(range.loc, text));
            }
        }

        self.arena.alloc(Trivia {
            source_map_comment,
            close_brace_locs: self.arena.alloc_slice_copy(&close_brace_locs),
            called_function_locs,
            legal_comments: self.arena.alloc_slice_copy(&legal_comments),
            import_comments: self.to_expr_comments(import_comments),
            expr_comments: self.to_expr_comments(self.find_magic_comments()),
        })
    }
}
