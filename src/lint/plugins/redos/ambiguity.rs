//! How the number of paths over one input grows with its length (Weber and Seidl, 1991).
//!
//! - EDA: a word leads from a state back to it in two ways. Each repetition of the word doubles the paths.
//! - IDA: a word leads from `p` to `p`, from `p` to `q`, and from `q` to `q`. A path can cross in any of `n` repetitions.
//!
//! Without EDA, a chain of `d` IDAs makes `n^d` paths, so `n^(d+1)` steps.

use super::alphabet::{Letter, Letters, Word};
use super::automaton::Paths;
use super::failing::Failing;
use super::graph::{Components, Edge, Graph, Search};
use super::{Budget, Complexity, Interner, LINEAR};
use bun_lint::utils::sort;
use std::cmp::Reverse;

/// `pumps[0].0 + pumps[0].1.repeat(n) + pumps[1].0 + .. + suffix`
#[derive(Clone)]
pub(super) struct Witness {
    pub(super) complexity: Complexity,
    pub(super) pumps: Vec<(Word, Word)>,
    pub(super) suffix: Word,
    /// `n`, if only that one is known to be slow. There is one pump then.
    pub(super) count: Option<usize>,
    /// The loops that read the last pump.
    pub(super) places: [u32; 2],
}

/// The longest chain of pumps from a component on. It is one number, since it is compared for every edge.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct Chain(u64);

impl Chain {
    fn new(degree: u32, first_pump: Option<usize>) -> Chain {
        Chain((u64::from(degree) << 32) | first_pump.map_or(0, |it| it as u64 + 1))
    }

    /// 0 without any cycle.
    fn degree(self) -> u32 {
        (self.0 >> 32) as u32
    }

    fn first_pump(self) -> Option<usize> {
        (self.0 as u32 as usize).checked_sub(1)
    }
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

pub(super) struct Ambiguity<'a, const N: usize> {
    paths: &'a Paths<N>,
    components: &'a Components,
    pumps: Vec<Pump>,
    is_complete: bool,
}

/// Two paths over one input that start at the same state of a component. The first stays in it.
struct Pairs<const N: usize> {
    graph: Graph<N>,
    /// With the set of [`Failing`] of the second path, once the two have parted.
    states: Vec<(u32, u32, Option<u32>)>,
    components: Components,
    /// Where two different edges join the paths again: from which pair, with which letter, to which state, in which loop.
    join: Option<(u32, Letter, u32, u32)>,
}

impl<'a, const N: usize> Ambiguity<'a, N> {
    pub(super) fn new(
        paths: &'a Paths<N>,
        wanted: Wanted,
        counted: Counted,
        budget: &Budget,
    ) -> Ambiguity<'a, N> {
        let mut found = Ambiguity {
            paths,
            components: &paths.components,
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
        let mut from_start = Search::new(&self.paths.graph, self.paths.initial.clone());
        pumps.into_iter().map_while(move |first| {
            let mut pumps = vec![(from_start.path(first.from, budget)?, first.word.clone())];
            let mut last = first;
            while let Some(pump) = last.next.and_then(|it| self.pumps.get(it)) {
                pumps.push((
                    self.paths.graph.path(last.to, pump.from, budget)?,
                    pump.word.clone(),
                ));
                last = pump;
            }
            let suffix = self.paths.suffix(last.to, budget)?;
            Some(Witness {
                complexity: first.complexity,
                pumps,
                suffix,
                count: None,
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
        let mut chains = vec![Chain::new(0, None); graph.len()];
        for (component, states) in self.components.iter().enumerate() {
            let edges = states.iter().flat_map(|it| graph.edges(*it));
            chains[component] = edges.fold(chains[component], |longest, it| {
                longest.max(chains[component_of(it.to)])
            });
            let Some(cycle) = graph.cycle_edge(states[0], self.components) else {
                continue;
            };
            chains[component] = chains[component].max(Chain::new(1, None));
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
                    graph.path(cycle.to, states[0], budget)?,
                ]
                .concat();
                pumps.push(pump_at(states[0], LINEAR, word, cycle.place));
            }
            let leads_to_cycle = |state| chains[component_of(state)].degree() > 0;
            if !states.iter().any(|it| self.can_fork(*it, &leads_to_cycle)) {
                continue;
            }
            let pairs = self.pairs(states, wanted, &leads_to_cycle, &mut failing, budget)?;
            if let Some((pair, letter, state, place)) = pairs.join {
                // Two paths that have not parted get from any state of the component to any other.
                let start = states.iter().position(|it| *it == state)?;
                let mut word = pairs.graph.path(start as u32, pair, budget)?;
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
                let rest = chains[component_of(to)];
                let (degree, next) = (rest.degree(), rest.first_pump());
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
                    && (wanted == Wanted::All || degree >= chains[component].degree())
                    && let Some(second) = pairs.graph.cycle_edge(pair, &pairs.components)
                    && let Some(word) = self.crossing(&pairs, pair, budget)?
                {
                    chains[component] =
                        chains[component].max(Chain::new(degree + 1, Some(pumps.len())));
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
    fn can_fork(&self, state: u32, matters: &impl Fn(u32) -> bool) -> bool {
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
        wanted: Wanted,
        matters: &impl Fn(u32) -> bool,
        failing: &mut Option<Failing<N>>,
        budget: &Budget,
    ) -> Option<Pairs<N>> {
        let (single, of) = (&self.paths.graph, &self.components.of);
        let expected = 16 + component.len() * 2;
        let (mut graph, mut states, mut join) = (
            Graph::with_capacity(expected, expected * 2),
            Interner::with_capacity(expected),
            None,
        );
        for &state in component {
            states.intern((state, state, None));
        }
        while let Some(&(p, q, set)) = states.items.get(graph.len()) {
            // Nothing is worse than an EDA. Its pump only needs the pairs so far, and those that have not parted.
            if wanted == Wanted::Worst && join.is_some() && graph.len() >= component.len() {
                graph.finish_state();
                continue;
            }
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
                    let mut add = |on: Letters<N>, set| {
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
                                set.unwrap_or(Failing::<N>::EMPTY),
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
    fn crossing(&self, pairs: &Pairs<N>, start: u32, budget: &Budget) -> Option<Option<Word>> {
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
                graph.path(0, state, budget)?,
                pairs.graph.path(pair, start, budget)?,
            ]
            .concat(),
        ))
    }
}
