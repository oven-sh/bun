//! Files with the proposals that Prettier turns on in Babel. Their HIR reuses the nodes of the language, and
//! `proposals/` in `bun_sema_parser` documents which node stands for which proposal.

mod declarations;
mod expressions;

pub use declarations::*;
pub use expressions::*;

use super::File;
use bun_sema::hir;

impl File<'_> {
    /// True if the file only parses with the proposals.
    #[inline]
    pub fn has_proposals(&self) -> bool {
        self.has_rare_syntax(hir::rare::PROPOSALS)
    }
}
