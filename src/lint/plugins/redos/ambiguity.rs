//! How the number of paths over one input grows with its length (Weber and Seidl, 1991).
//!
//! - EDA: a word leads from a state back to it in two ways. Each repetition of the word doubles the paths.
//! - IDA: a word leads from `p` to `p`, from `p` to `q`, and from `q` to `q`. A path can cross in any of `n` repetitions.
//!
//! Without EDA, a chain of `d` IDAs makes `n^d` paths, so `n^(d+1)` steps.

use super::alphabet::{Letter, Letters, Word};
use super::automaton::Paths;
use super::failing::Failing;
use super::graph::{Components, Edge, Graph};
use super::{Budget, Complexity, Interner, LINEAR};
use bun_lint::utils::sort;
use std::cmp::Reverse;

/// `pumps[0].0 + pumps[0].1.repeat(n) + pumps[1].0 + .. + suffix`
#[derive(Clone)]
pub(super) struct Witness {
    pub(super) complexity: Complexity,
    pub(super) pumps: Vec<(Word, Word)>,
    pub(super) suffix: Word,
    /// The loops that read the last pump.
    pub(super) places: [u32; 2],
}

/// A word to repeat, and where it leads.
struct Pump {
    complexity: Complexity,
    from: u32,
    to: u32,
    word: Word,
    places: [u32; 2],
    /// The rest of the chain.
    next: Option<usize>,
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Wanted {
    Worst,
    /// Every EDA, IDA and cycle.
    All,
}

/// Which paths count as more ways to match.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Counted {
    Any,
    /// See [`Failing`].
    Failing,
}

pub(super) struct Ambiguity<'a> {
    paths: &'a Paths,
    components: Components,
    pumps: Vec<Pump>,
    is_complete: bool,
}

/// Two paths over one input that start at the same state of a component. The first stays in it.
struct Pairs {
    graph: Graph,
    /// With the set of [`Failing`] of the second path, once the two have parted.
    states: Vec<(u32, u32, Option<u32>)>,
    components: Components,
    /// Where two different edges join the paths again: from which pair, with which letter, to which state, in which loop.
    join: Option<(u32, Letter, u32, u32)>,
}

impl<'a> Ambiguity<'a> {
    pub(super) fn new(
        paths: &'a Paths,
        wanted: Wanted,
        counted: Counted,
        budget: &Budget,
    ) -> Ambiguity<'a> {
        let mut found = Ambiguity {
            paths,
            components: paths.graph.components(),
            pumps: Vec::new(),
            is_complete: false,
        };
        let mut pumps = Vec::new();
        found.is_complete = found.search(&mut pumps, wanted, counted, budget).is_some();
        found.pumps = pumps;
        found
    }

    /// `None` if the budget ended the search.
    pub(super) fn complexity(&self) -> Option<Complexity> {
        self.is_complete.then(|| {
            self.pumps
                .iter()
                .fold(LINEAR, |worst, it| worst.max(it.complexity))
        })
    }

    /// The worst first, and of those the one with the shortest pump.
    pub(super) fn witnesses(&self, budget: &Budget) -> impl Iterator<Item = Witness> {
        let mut pumps: Vec<&Pump> = self.pumps.iter().collect();
        sort::sort_by_key(&mut pumps, |it| {
            (Reverse(it.complexity), it.word.len(), it.from)
        });
        pumps.into_iter().map_while(|first| {
            let mut at: Vec<u32> = self.paths.initial.clone().collect();
            let (mut pumps, mut last) = (Vec::new(), first);
            for pump in std::iter::successors(Some(first), |it| self.pumps.get(it.next?)) {
                pumps.push((
                    self.paths.graph.path(&at, pump.from, budget)?,
                    pump.word.clone(),
                ));
                (at, last) = (vec![pump.to], pump);
            }
            let suffix = self.paths.suffix(last.to, budget)?;
            Some(Witness {
                complexity: first.complexity,
                pumps,
                suffix,
                places: last.places,
            })
        })
    }

    fn search(
        &self,
        pumps: &mut Vec<Pump>,
        wanted: Wanted,
        counted: Counted,
        budget: &Budget,
    ) -> Option<()> {
        let mut failing = (counted == Counted::Failing).then(|| Failing::new(self.paths));
        let (graph, component_of) = (&self.paths.graph, |state: u32| {
            self.components.of[state as usize] as usize
        });
        // The longest chain from each component on: its degree, which is 0 without any cycle, and its first pump.
        let mut chains: Vec<(u32, Option<usize>)> = Vec::with_capacity(graph.len());
        for (component, states) in self.components.iter().enumerate() {
            let edges = states.iter().flat_map(|it| graph.edges(*it));
            let after = edges.filter_map(|it| chains.get(component_of(it.to)));
            chains.push(after.copied().max().unwrap_or_default());
            let Some(cycle) = graph.cycle_edge(states[0], &self.components) else {
                continue;
            };
            chains[component].0 = chains[component].0.max(1);
            let pump_at = |state, complexity, word, place| Pump {
                complexity,
                from: state,
                to: state,
                word,
                places: [place; 2],
                next: None,
            };
            if wanted == Wanted::All {
                let word = [
                    vec![cycle.on.first()?],
                    graph.path(&[cycle.to], states[0], budget)?,
                ]
                .concat();
                pumps.push(pump_at(states[0], LINEAR, word, cycle.place));
            }
            let leads_to_cycle = |state| chains[component_of(state)].0 > 0;
            if !states.iter().any(|it| self.can_fork(*it, &leads_to_cycle)) {
                continue;
            }
            let pairs = self.pairs(states, &leads_to_cycle, &mut failing, budget)?;
            if let Some((pair, letter, state, place)) = pairs.join {
                // Two paths that have not parted get from any state of the component to any other.
                let start = states.iter().position(|it| *it == state)?;
                let mut word = pairs.graph.path(&[start as u32], pair, budget)?;
                word.push(letter);
                pumps.push(pump_at(state, Complexity::Exponential, word, place));
                if wanted == Wanted::Worst {
                    break;
                }
            }
            // If one pair of a component is an IDA, all are: a third path can follow the first to that pair, and the second back.
            for pair in pairs
                .components
                .iter()
                .filter_map(|it| it.iter().copied().min())
            {
                let (from, to, set) = pairs.states[pair as usize];
                let (degree, next) = chains[component_of(to)];
                // A path that succeeds can keep starting failing paths in its own component. That chain has no known length.
                if component_of(to) == component
                    && set.is_some()
                    && pairs.join.is_none()
                    && pairs.graph.cycle_edge(pair, &pairs.components).is_some()
                    && let Some(word) = self.crossing(&pairs, pair, budget)?
                {
                    pumps.push(Pump {
                        to,
                        ..pump_at(from, Complexity::Exponential, word, cycle.place)
                    });
                }
                if component_of(to) != component
                    && (wanted == Wanted::All || degree >= chains[component].0)
                    && let Some(second) = pairs.graph.cycle_edge(pair, &pairs.components)
                    && let Some(word) = self.crossing(&pairs, pair, budget)?
                {
                    chains[component] = chains[component].max((degree + 1, Some(pumps.len())));
                    let complexity = Complexity::Polynomial(degree + 1);
                    pumps.push(Pump {
                        complexity,
                        from,
                        to,
                        word,
                        places: [cycle.place, second.place],
                        next,
                    });
                }
            }
        }
        Some(())
    }

    /// Whether two edges from `state` that matter have a label in common.
    fn can_fork(&self, state: u32, matters: &dyn Fn(u32) -> bool) -> bool {
        self.paths
            .graph
            .edges(state)
            .chunk_by(|a, b| a.future == b.future)
            .any(|edges| {
                let mut seen = Letters::NONE;
                edges.iter().filter(|it| matters(it.to)).any(|it| {
                    let is_shared = !(seen & it.on).is_empty();
                    seen = seen | it.on;
                    is_shared
                })
            })
    }

    fn pairs(
        &self,
        component: &[u32],
        matters: &dyn Fn(u32) -> bool,
        failing: &mut Option<Failing>,
        budget: &Budget,
    ) -> Option<Pairs> {
        let (single, of) = (&self.paths.graph, &self.components.of);
        let (mut graph, mut states, mut join) = (Graph::new(), Interner::new(), None);
        for &state in component {
            states.intern((state, state, None));
        }
        while let Some(&(p, q, set)) = states.items.get(graph.len()) {
            budget.spend(1 + single.edges(p).len() / 4)?;
            for first in single
                .edges(p)
                .iter()
                .filter(|it| of[it.to as usize] == of[p as usize])
            {
                let seconds = single.edges_with(q, first.future);
                budget.spend(1 + seconds.len() / 4)?;
                for second in seconds {
                    let on = first.on & second.on;
                    if on.is_empty() || !matters(second.to) {
                        continue;
                    }
                    let is_apart = !std::ptr::eq(first, second);
                    let mut add = |on: Letters, set| {
                        if first.to == second.to && is_apart && join.is_none() {
                            join = on
                                .first()
                                .map(|it| (graph.len() as u32, it, first.to, first.place));
                        }
                        graph.push(Edge {
                            on,
                            to: states.intern((first.to, second.to, set)),
                            ..*second
                        });
                    };
                    budget.spend(3)?;
                    match failing {
                        Some(failing) if is_apart || set.is_some() => {
                            failing.follow(
                                set.unwrap_or(Failing::EMPTY),
                                second,
                                on,
                                budget,
                                |on, set| add(on, Some(set)),
                            )?;
                        }
                        _ => add(on, None),
                    }
                }
            }
            graph.finish_state();
        }
        Some(Pairs {
            components: graph.components(),
            graph,
            states: states.items,
            join,
        })
    }

    /// A word that leads from the pair `(p, q)` back to it, and from `p` to `q`.
    fn crossing(&self, pairs: &Pairs, start: u32, budget: &Budget) -> Option<Option<Word>> {
        let (p, q, _) = pairs.states[start as usize];
        let (of, pair_of) = (&self.components.of, &pairs.components.of);
        let (mut graph, mut states) = (Graph::new(), Interner::new());
        states.intern((start, p));
        let mut crossed = None;
        while let Some(&(pair, third)) = states.items.get(graph.len()) {
            if crossed.is_none() && third == pairs.states[pair as usize].1 {
                crossed = Some((graph.len() as u32, pair));
            }
            let edges = if crossed.is_some() {
                &[]
            } else {
                pairs.graph.edges(pair)
            };
            budget.spend(1 + edges.len() / 4)?;
            for both in edges
                .iter()
                .filter(|it| pair_of[it.to as usize] == pair_of[start as usize])
            {
                let thirds = self.paths.graph.edges_with(third, both.future);
                budget.spend(1 + thirds.len() / 4)?;
                for edge in thirds {
                    let on = both.on & edge.on;
                    if !on.is_empty() && of[edge.to as usize] >= of[q as usize] {
                        budget.spend(3)?;
                        graph.push(Edge {
                            on,
                            to: states.intern((both.to, edge.to)),
                            ..*edge
                        });
                    }
                }
            }
            graph.finish_state();
        }
        let Some((state, pair)) = crossed else {
            return Some(None);
        };
        Some(Some(
            [
                graph.path(&[0], state, budget)?,
                pairs.graph.path(&[pair], start, budget)?,
            ]
            .concat(),
        ))
    }
}
