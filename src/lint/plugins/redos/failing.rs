//! Follows the input forward with the set of states that must all fail. That decides most patterns without a look-ahead DFA.
//!
//! - Only one path of a match succeeds, so only failing paths multiply, and a state fails only if all that follow it do.
//!   In `".*?"`, `.*?` cannot fail on the `"` that starts the next attempt ([`Failing`]).
//! - If the whole match fails, the matcher has tried every path ([`confirm`]).

use super::alphabet::{Letter, Letters, Word};
use super::ambiguity::Witness;
use super::automaton::{Parts, Paths, refine};
use super::graph::{Edge, Reach};
use super::{Budget, Interner};
use smallvec::{SmallVec, smallvec};
use std::ops::Range;

/// Sorted.
type States = SmallVec<[u32; 6]>;

/// Whether it is new.
fn insert(states: &mut States, state: u32) -> bool {
    states
        .binary_search(&state)
        .map_err(|at| states.insert(at, state))
        .is_err()
}

/// A DFA that is built on demand. It has no edge for a letter before which a state of the set is certain to succeed.
pub(super) struct Failing<'a, const N: usize> {
    paths: &'a Paths<N>,
    sets: Interner<States>,
    edges: Vec<(Letters<N>, u32)>,
    edges_of: Vec<Option<Range<usize>>>,
}

impl<'a, const N: usize> Failing<'a, N> {
    pub(super) const EMPTY: u32 = 0;

    pub(super) fn new(paths: &'a Paths<N>) -> Failing<'a, N> {
        let mut sets = Interner::new();
        sets.intern(States::new());
        Failing {
            paths,
            sets,
            edges: Vec::new(),
            edges_of: Vec::new(),
        }
    }

    fn can_fail_before(&self, states: &[u32]) -> Letters<N> {
        states.iter().fold(self.paths.letters, |left, it| {
            left & !self.paths.outcomes[*it as usize].succeeds_before
        })
    }

    /// Calls `visit` with what has to fail after a failing path takes `edge` on one of `on`, if `set` had to before.
    pub(super) fn follow(
        &mut self,
        set: u32,
        edge: &Edge<N>,
        on: Letters<N>,
        budget: &Budget,
        mut visit: impl FnMut(Letters<N>, u32),
    ) -> Option<()> {
        // A lookahead can succeed any number of times.
        let has_to_fail = edge.reach != Reach::Lookahead;
        if has_to_fail && self.can_fail_before(&[edge.to]).is_empty() {
            return Some(());
        }
        let edges = self.edges(set, budget)?;
        budget.spend(edges.len() / 4)?;
        for index in edges {
            let (letters, mut next) = self.edges[index];
            if (letters & on).is_empty() {
                continue;
            }
            budget.spend(3)?;
            let states = &self.sets.items[next as usize];
            if has_to_fail && states.binary_search(&edge.to).is_err() {
                budget.spend(states.len() / 4)?;
                let mut states = States::from_slice(states);
                insert(&mut states, edge.to);
                next = self.sets.intern(states);
            }
            visit(letters & on, next);
        }
        Some(())
    }

    fn edges(&mut self, set: u32, budget: &Budget) -> Option<Range<usize>> {
        self.edges_of.resize(self.sets.items.len(), None);
        if let Some(known) = &self.edges_of[set as usize] {
            return Some(known.clone());
        }
        let states = &self.sets.items[set as usize];
        let mut parts: Parts<N, States> = smallvec![(self.can_fail_before(states), States::new())];
        for edge in states.iter().flat_map(|it| self.paths.graph.edges(*it)) {
            budget.spend(1 + parts.len())?;
            if edge.reach == Reach::Certain {
                refine(&mut parts, edge.on, |next| _ = insert(next, edge.to));
            }
        }
        let start = self.edges.len();
        for (on, next) in parts {
            if !self.can_fail_before(&next).is_empty() {
                self.edges.push((on, self.sets.intern(next)));
            }
        }
        self.edges_of[set as usize] = Some(start..self.edges.len());
        Some(start..self.edges.len())
    }
}

/// Where a witness is from.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Source {
    /// It may rely on an edge that the matcher doesn't take, so its input must not get to an uncertain one.
    AllPaths,
    /// [`Paths::certain`]. The other paths only have to fail.
    CertainPaths,
}

/// The states after `word`. `None` if the match can succeed on the way, or `source` rules the word out.
fn after<const N: usize>(
    paths: &Paths<N>,
    states: &[u32],
    word: &[Letter],
    source: Source,
    budget: &Budget,
) -> Option<States> {
    let mut states = States::from_slice(states);
    for &letter in word {
        let mut next = States::new();
        for &state in &states {
            if paths.outcomes[state as usize]
                .may_succeed_before
                .has(letter)
            {
                return None;
            }
            budget.spend(1 + paths.graph.edges(state).len() / 4)?;
            for edge in paths
                .graph
                .edges(state)
                .iter()
                .filter(|it| it.on.has(letter))
            {
                if edge.reach != Reach::Certain && source == Source::AllPaths {
                    return None;
                }
                // The paths after a lookahead are there for both of its results.
                if edge.reach != Reach::Lookahead {
                    insert(&mut next, edge.to);
                }
            }
        }
        states = next;
    }
    Some(states)
}

/// A suffix with which the match fails however often the pumps of `witness` repeat.
pub(super) fn confirm<const N: usize>(
    paths: &Paths<N>,
    witness: &Witness,
    source: Source,
    budget: &Budget,
) -> Option<Word> {
    let after = |states: &[u32], word: &[Letter]| after(paths, states, word, source, budget);
    let mut states: States = paths.initial.clone().collect();
    for (prefix, pump) in &witness.pumps {
        states = after(&after(&states, prefix)?, pump)?;
        let mut new = States::from_slice(&states);
        while !new.is_empty() {
            new = after(&new, pump)?;
            new.retain(|it| insert(&mut states, *it));
        }
    }
    let fails_at_end = |states: &[u32]| {
        !states
            .iter()
            .any(|it| paths.outcomes[*it as usize].may_succeed_at_end)
    };
    if fails_at_end(&states) {
        return Some(Word::new());
    }
    const MAX_SETS: usize = 8;
    let mut queue = vec![(states, Word::new())];
    for index in 0..MAX_SETS {
        for letter in (0..paths.letters.count()).map(|it| it as Letter) {
            let (states, word) = queue.get(index)?;
            if let Some(next) = after(states, &[letter])
                && queue.iter().take(MAX_SETS).all(|it| it.0 != next)
            {
                let word = [word, &[letter][..]].concat();
                if fails_at_end(&next) {
                    return Some(word);
                }
                queue.push((next, word));
            }
        }
    }
    None
}
