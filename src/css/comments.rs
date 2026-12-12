//! The comments between rules that a build cares about.

use bun_ast::trivia::{
    LegalComments, comment_text_without_indent, is_legal_comment, is_marked_comment,
    source_map_url_in_comment,
};
use bun_ast::{Loc, Range};

use crate::SourceLocation;

pub(crate) struct LegalComment<'bump> {
    pub(crate) text: &'bump [u8],
    /// Where it ends.
    pub(crate) loc: SourceLocation,
    /// Only comments are before it.
    pub(crate) is_leading: bool,
}

impl LegalComment<'_> {
    pub(crate) fn is_marked(&self) -> bool {
        self.is_leading && is_marked_comment(self.text)
    }
}

#[derive(Default)]
pub struct Comments<'bump> {
    /// The URL in the last `sourceMappingURL` comment.
    pub source_map_comment: Option<Range>,
    pub(crate) legal_comments: Vec<LegalComment<'bump>>,
    last_comment_end: usize,
    has_seen_rule: bool,
}

impl<'bump> Comments<'bump> {
    /// `source` ends with the comment, which begins at `start`.
    pub(crate) fn add(
        &mut self,
        arena: &'bump bun_alloc::Arena,
        source: &'bump [u8],
        start: usize,
        end_loc: SourceLocation,
    ) {
        // The parser backtracks.
        if start < self.last_comment_end {
            return;
        }
        let (before, text) = source.split_at(start);
        let previous = before.trim_ascii_end();
        let follows_comment = previous.len() == self.last_comment_end;
        if !follows_comment && !matches!(previous, [.., b'{' | b'}' | b';']) {
            return;
        }
        self.last_comment_end = source.len();
        self.has_seen_rule |= !follows_comment;

        let loc = Loc {
            start: start as i32,
        };
        if let Some(url) = source_map_url_in_comment(text, loc) {
            self.source_map_comment = Some(url);
        } else if is_legal_comment(text) {
            self.legal_comments.push(LegalComment {
                text: comment_text_without_indent(arena, before, text),
                loc: end_loc,
                is_leading: !self.has_seen_rule,
            });
        }
    }

    pub fn extracted_legal_comments(
        &self,
        mode: LegalComments,
    ) -> impl Iterator<Item = &'bump [u8]> {
        (self.legal_comments.iter())
            .filter(move |comment| mode.is_extracted(comment.is_marked()))
            .map(|comment| comment.text)
    }
}
