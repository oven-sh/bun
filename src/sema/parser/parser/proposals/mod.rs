//! The proposals that Prettier turns on in Babel (`Dialect::proposals`), parsed the way `@babel/parser` parses them.
//!
//! `bun fmt` only asks for them after every way to read a text without them has failed. So a text that is valid
//! without them means what it has always meant, and one that is invalid either way is reported as if there were none.
//!
//! The HIR has no nodes for proposals. Only a formatter ever gets such a file (`rare::PROPOSALS`). The header of each
//! file here says which node stands for what.

mod declarations;
mod expressions;

use super::Parser;
use bun_core::strings;
use bun_sema::resolve::Dialect;
pub(crate) use expressions::Topic;

/// The plugins of one attempt.
#[derive(Copy, Clone, Default, PartialEq, Eq)]
pub(crate) enum Proposals {
    #[default]
    Off,
    /// Those that are always on. The following add one that conflicts with the other two.
    Common,
    HackPipelines,
    FSharpPipelines,
    V8Intrinsics,
}

impl Proposals {
    /// The `combinations` of Prettier's `createParse`: the first one, and the others.
    pub(crate) fn to_try(dialect: Dialect, text: &[u8]) -> (&'static Self, &'static [Self]) {
        use Proposals::*;
        if !dialect.proposals {
            return (&Off, &[]);
        }
        let may_have_intrinsics =
            (strings::split(text, b"%").skip(1)).any(|it| matches!(it, [b'A'..=b'Z', ..]));
        match (strings::contains(text, b"|>"), may_have_intrinsics) {
            (true, true) => (&HackPipelines, &[FSharpPipelines, V8Intrinsics]),
            (true, false) => (&HackPipelines, &[FSharpPipelines]),
            (false, true) => (&V8Intrinsics, &[]),
            (false, false) => (&Common, &[]),
        }
    }
}

impl<const GENERAL: bool> Parser<'_, GENERAL> {
    /// Only the general parser reads proposals, and never while it recovers.
    #[inline(always)]
    pub(crate) fn has_proposals(&self) -> bool {
        GENERAL && self.options.proposals != Proposals::Off
    }
}
