//! The comments between rules that a build cares about.

use bun_ast::trivia::{
    LegalComments, comment_text_without_indent, is_legal_comment, is_marked_comment,
    source_map_url_in_comment,
};
use bun_ast::{Loc, Range};

use crate::SourceLocation;
use crate::css_parser::ParserFlags;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum CommentPosition {
    /// Only comments are before it.
    Leading,
    AmongRules,
}

pub(crate) struct LegalComment<'bump> {
    pub(crate) text: &'bump [u8],
    /// Where it ends.
    pub(crate) loc: SourceLocation,
    pub(crate) position: CommentPosition,
}

impl LegalComment<'_> {
    pub(crate) fn is_marked(&self) -> bool {
        self.position == CommentPosition::Leading && is_marked_comment(self.text)
    }
}

#[derive(Default)]
pub struct Comments<'bump> {
    /// The URL in the last `sourceMappingURL` comment.
    pub source_map_comment: Option<Range>,
    /// Unless `keeps_all`, the marked ones of the whole file, which go before the rules.
    pub(crate) legal_comments: Vec<LegalComment<'bump>>,
    last_comment_end: usize,
    has_seen_rule: bool,
    pub(crate) keeps_all: bool,
}

impl crate::ParserOptions<'_> {
    pub fn keep_comments_for(&mut self, mode: LegalComments) {
        let keeps_all = !matches!(mode, LegalComments::MarkedInline | LegalComments::None);
        self.flags.set(ParserFlags::ALL_LEGAL_COMMENTS, keeps_all);
    }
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
        if !self.keeps_all && is_marked_comment(text) {
            self.last_comment_end = source.len();
            let text = comment_text_without_indent(arena, before, text);
            if self.legal_comments.last().is_none_or(|it| it.text != text) {
                self.legal_comments.push(LegalComment {
                    text,
                    loc: end_loc,
                    position: CommentPosition::Leading,
                });
            }
            return;
        }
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
        } else if self.keeps_all && is_legal_comment(text) {
            self.legal_comments.push(LegalComment {
                text: comment_text_without_indent(arena, before, text),
                loc: end_loc,
                position: match self.has_seen_rule {
                    true => CommentPosition::AmongRules,
                    false => CommentPosition::Leading,
                },
            });
        }
    }

    pub fn extracted_legal_comments(
        &self,
        mode: LegalComments,
    ) -> impl Iterator<Item = &'bump [u8]> {
        (self.legal_comments.iter())
            .filter(move |_| mode.is_extracted())
            .map(|comment| comment.text)
    }
}
