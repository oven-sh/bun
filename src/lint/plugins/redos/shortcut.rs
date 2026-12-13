//! Recognizes the simplest linear patterns by their syntax, so that most need no automaton.

use super::pattern::{MAX_DEPTH, SMALL_COUNT, UNBOUNDED_FROM};
use bun_lint::regex::ast::{Assertion, CharacterSet, Kind, Node, Nodes};
use bun_lint::regex::{Ast, Flags};

/// Each loop over one character multiplies the time by at most the length of the input. So does searching for the start.
pub(super) fn is_linear(ast: &Ast, flags: Flags) -> bool {
    let Kind::Pattern { alternatives } = ast.pattern().kind() else {
        return false;
    };
    let is_start = |it: Node| matches!(it.kind(), Kind::Assertion(Assertion::Start));
    alternatives.iter().all(|it| {
        let is_anchored =
            flags.sticky || !flags.multiline && it.elements().first().is_some_and(is_start);
        loops(it, flags, true, 0).is_some_and(|count| count <= u32::from(is_anchored))
    })
}

/// How many loops a path through `node` can backtrack into. `is_last`: nothing after it can fail.
fn loops(node: Node, flags: Flags, mut is_last: bool, depth: u32) -> Option<u32> {
    if depth > MAX_DEPTH {
        return None;
    }
    let most = |nodes: Nodes, is_last| {
        nodes.iter().try_fold(0, |most, it| {
            Some(loops(it, flags, is_last, depth + 1)?.max(most))
        })
    };
    match node.kind() {
        Kind::Alternative { elements } => elements.iter().rev().try_fold(0, |sum, it| {
            let count = loops(it, flags, is_last, depth + 1)?;
            is_last = is_last && matches!(it.kind(), Kind::Quantifier { min: 0, .. });
            Some(sum + count)
        }),
        Kind::Group { alternatives, .. } | Kind::CapturingGroup { alternatives, .. } => {
            most(alternatives, is_last)
        }
        Kind::Assertion(
            Assertion::Lookahead { alternatives, .. } | Assertion::Lookbehind { alternatives, .. },
        ) => most(alternatives, false),
        Kind::Quantifier {
            max: ..=1, element, ..
        } => loops(element, flags, is_last, depth + 1),
        Kind::Quantifier {
            min, max, element, ..
        } => {
            let is_one = match element.kind() {
                // With `v` these can match strings.
                Kind::CharacterClass { .. } | Kind::CharacterSet(CharacterSet::Property { .. }) => {
                    !flags.unicode_sets
                }
                Kind::Character { .. } | Kind::CharacterSet(_) => true,
                _ => false,
            };
            (is_one && min < UNBOUNDED_FROM)
                .then(|| u32::from(!is_last && max.saturating_sub(min) > SMALL_COUNT))
        }
        Kind::Backreference { .. } => None,
        _ => Some(0),
    }
}
