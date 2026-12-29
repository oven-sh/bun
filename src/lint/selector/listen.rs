//! The order in which ESLint visits the nodes that selectors match.

use super::matcher::Children;
use super::{EsNode, Phase};
use crate::ast::File;
use crate::estree::{Dialect, VNode};
use smallvec::SmallVec;
use std::cmp::{Ordering, Reverse};

impl<'a> EsNode<'a> {
    /// Calls `visit` with each node of the tree that svelte-eslint-parser has for the component that `file` is the
    /// program of, whenever ESLint calls listeners for the node: on entering it, and on leaving it after its children.
    ///
    /// [`EsNode::for_each_at`] only knows the program, which has neither the markup nor the component's `Program`, and
    /// has nodes for a component's name and a spread attribute that aren't in the tree.
    pub fn for_each_in_component(file: &'a File<'a>, mut visit: impl FnMut(EsNode<'a>, Phase)) {
        let dialect = Dialect::of(file);
        let mut open: SmallVec<[(EsNode<'a>, Children<'a>); 16]> = SmallVec::new();
        let mut entered = Some(VNode::svelte_program(file));
        loop {
            if let Some(node) = entered {
                let node_type = node.node_type();
                let found = EsNode {
                    node,
                    node_type,
                    dialect,
                };
                visit(found, Phase::Enter);
                open.push((found, Children::new(node, node_type, dialect)));
            }
            let Some((innermost, children)) = open.last_mut() else {
                return;
            };
            entered = children.next();
            if entered.is_none() {
                visit(*innermost, Phase::Exit);
                open.pop();
            }
        }
    }
}

/// Where `a` is in the tree relative to `b`.
enum Relation {
    Same,
    Above,
    Below,
    Before,
    After,
}

fn relation<'a>(a: VNode<'a>, b: VNode<'a>) -> Relation {
    if a == b {
        return Relation::Same;
    }
    let from_a: SmallVec<[VNode<'a>; 32]> =
        std::iter::successors(Some(a), |it| it.parent()).collect();
    let mut below: Option<VNode<'a>> = None;
    for at in std::iter::successors(Some(b), |it| it.parent()) {
        let Some(i) = from_a.iter().position(|it| *it == at) else {
            below = Some(at);
            continue;
        };
        // `at` is the innermost node that contains both.
        let (Some(towards_a), Some(towards_b)) =
            (i.checked_sub(1).and_then(|i| from_a.get(i)), below)
        else {
            return if i == 0 {
                Relation::Above
            } else {
                Relation::Below
            };
        };
        let mut first = None;
        at.for_each_child(|it| {
            if first.is_none() && (it == *towards_a || it == towards_b) {
                first = Some(it);
            }
        });
        return if first == Some(towards_b) {
            Relation::After
        } else {
            Relation::Before
        };
    }
    Relation::Same
}

/// Sorts matches that listeners found in no particular order the way ESLint's reports would be
/// sorted if each listener reported the node it's called with.
///
/// An element of `matches` is a node and the index of the selector it matches, in a list sorted by
/// [`Selector::compare`]. `phase` returns [`Selector::phase`] for the selector at an index.
///
/// Reports are sorted by start position anyway. This adds the order of reports for the same range:
/// the source `a` is a `Program`, an `ExpressionStatement` and an `Identifier`.
///
/// [`Selector::compare`]: super::Selector::compare
/// [`Selector::phase`]: super::Selector::phase
pub fn sort_as_called(matches: &mut [(EsNode<'_>, usize)], phase: impl Fn(usize) -> Phase) {
    crate::utils::sort::sort_by_cached_key(matches, |it| {
        let span = it.0.span();
        (span.start, Reverse(span.end))
    });
    for same in matches
        .chunk_by_mut(|a, b| a.0.span() == b.0.span())
        .filter(|it| it.len() > 1)
    {
        crate::utils::sort::sort_by(same, |a, b| {
            match (relation(a.0.node, b.0.node), phase(a.1), phase(b.1)) {
                (Relation::Same, a_phase, b_phase) => a_phase.cmp(&b_phase).then(a.1.cmp(&b.1)),
                (Relation::Above, Phase::Enter, _)
                | (Relation::Below, _, Phase::Exit)
                | (Relation::Before, ..) => Ordering::Less,
                (Relation::Above, Phase::Exit, _)
                | (Relation::Below, _, Phase::Enter)
                | (Relation::After, ..) => Ordering::Greater,
            }
        });
        // For espree both names in `import { a }` are the same node, which is visited twice. All
        // listeners are called for the first visit, then all for the second.
        for visits in same.chunk_by_mut(|a, b| a.0 == b.0) {
            let mut visit = 0;
            let numbered = (0..visits.len()).map(|i| {
                visit = if i > 0 && visits[i].1 == visits[i - 1].1 {
                    visit + 1
                } else {
                    0
                };
                (visit, visits[i])
            });
            let mut numbered: SmallVec<[(u32, (EsNode<'_>, usize)); 8]> = numbered.collect();
            if numbered.iter().any(|it| it.0 > 0) {
                crate::utils::sort::sort_by_key(&mut numbered, |it| it.0);
                visits
                    .iter_mut()
                    .zip(numbered)
                    .for_each(|(to, from)| *to = from.1);
            }
        }
    }
}
