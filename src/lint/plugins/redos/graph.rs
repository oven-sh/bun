//! An automaton as a graph. Parallel edges are different ways to match.

use super::Budget;
use super::alphabet::{Letter, Letters, Word};
use std::ops::Range;

/// Whether a matcher that does not stop at a success takes an edge.
#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Reach {
    Certain,
    /// That depends on a lookahead, or on something that the automaton only approximates.
    Conditional,
    /// The edge is in a lookahead.
    Lookahead,
}

#[derive(Copy, Clone)]
pub(super) struct Edge<const N: usize> {
    pub(super) on: Letters<N>,
    pub(super) to: u32,
    /// The state of the look-ahead DFA at `to`. Paths over one input agree on it, so it is a part of the label.
    pub(super) future: u32,
    /// The loop of the pattern that reads the letter.
    pub(super) place: u32,
    pub(super) reach: Reach,
}

pub(super) struct Graph<const N: usize> {
    edges: Vec<Edge<N>>,
    /// Where the edges of each state start, and where those of the last end.
    starts: Vec<u32>,
}

/// Strongly connected components. Each comes after those that it leads to.
pub(super) struct Components {
    pub(super) of: Vec<u32>,
    states: Vec<u32>,
}

impl Components {
    pub(super) fn iter(&self) -> impl Iterator<Item = &[u32]> {
        self.states
            .chunk_by(|a, b| self.of[*a as usize] == self.of[*b as usize])
    }
}

impl<const N: usize> Graph<N> {
    pub(super) fn new() -> Graph<N> {
        Graph::with_capacity(15, 32)
    }

    pub(super) fn with_capacity(states: usize, edges: usize) -> Graph<N> {
        let mut starts = Vec::with_capacity(states + 1);
        starts.push(0);
        Graph {
            edges: Vec::with_capacity(edges),
            starts,
        }
    }

    pub(super) fn len(&self) -> usize {
        self.starts.len() - 1
    }

    /// Adds an edge to the state with the number `len()`. They come in the order of their futures.
    pub(super) fn push(&mut self, edge: Edge<N>) {
        self.edges.push(edge);
    }

    pub(super) fn extend(&mut self, edges: impl Iterator<Item = Edge<N>>) {
        self.edges.extend(edges);
    }

    pub(super) fn finish_state(&mut self) {
        self.starts.push(self.edges.len() as u32);
    }

    pub(super) fn edges(&self, state: u32) -> &[Edge<N>] {
        &self.edges[self.starts[state as usize] as usize..self.starts[state as usize + 1] as usize]
    }

    pub(super) fn edges_with(&self, state: u32, future: u32) -> &[Edge<N>] {
        let edges = self.edges(state);
        if edges.last().is_none_or(|it| it.future == 0) && future == 0 {
            return edges;
        }
        let edges = &edges[edges.partition_point(|it| it.future < future)..];
        &edges[..edges.iter().take_while(|it| it.future == future).count()]
    }

    /// The same states, with only the edges that paths from `initial` take if all of their edges are certain.
    pub(super) fn certain(&self, initial: Range<u32>) -> Graph<N> {
        let edges = |state| {
            self.edges(state)
                .iter()
                .filter(|it| it.reach == Reach::Certain)
        };
        let mut is_reached = vec![false; self.len()];
        let mut pending: Vec<u32> = initial.collect();
        while let Some(state) = pending.pop() {
            if !std::mem::replace(&mut is_reached[state as usize], true) {
                pending.extend(edges(state).map(|it| it.to));
            }
        }
        let mut graph = Graph::with_capacity(self.len(), self.edges.len());
        for (state, is_reached) in (0..).zip(is_reached) {
            graph.extend(edges(state).filter(|_| is_reached).copied());
            graph.finish_state();
        }
        graph
    }

    /// An edge from `state` that is on a cycle.
    pub(super) fn cycle_edge(&self, state: u32, components: &Components) -> Option<&Edge<N>> {
        self.edges(state)
            .iter()
            .find(|it| components.of[it.to as usize] == components.of[state as usize])
    }

    /// A shortest word that leads from `source` to `target`.
    pub(super) fn path(&self, source: u32, target: u32, budget: &Budget) -> Option<Word> {
        Search::new(self, source..source + 1).path(target, budget)
    }

    /// Tarjan's algorithm.
    pub(super) fn components(&self) -> Components {
        const NONE: u32 = u32::MAX;
        const DONE: u32 = NONE - 1;
        let mut found = Components {
            of: vec![NONE; self.len()],
            states: Vec::with_capacity(self.len()),
        };
        // The lowest position in `open` that each state is known to lead to.
        let mut lowest = vec![NONE; self.len()];
        let mut open = Vec::with_capacity(self.len());
        let mut calls = Vec::with_capacity(self.len());
        let mut count = 0;
        for root in 0..self.len() {
            if lowest[root] == NONE {
                calls.push((root, 0, self.edges(root as u32)));
            }
            while let Some(&mut (state, position, ref mut edges)) = calls.last_mut() {
                if lowest[state] == NONE {
                    lowest[state] = position;
                    open.push(state as u32);
                }
                let mut low = lowest[state];
                let unvisited = edges.iter().position(|edge| {
                    let other = lowest[edge.to as usize];
                    low = low.min(other);
                    other == NONE
                });
                lowest[state] = low;
                if let Some(index) = unvisited {
                    *edges = &edges[index..];
                    let to = edges[0].to;
                    calls.push((to as usize, open.len() as u32, self.edges(to)));
                    continue;
                }
                calls.pop();
                if lowest[state] == position {
                    for member in open.drain(position as usize..) {
                        lowest[member as usize] = DONE;
                        found.of[member as usize] = count;
                        found.states.push(member);
                    }
                    count += 1;
                }
            }
        }
        found
    }
}

#[derive(Copy, Clone)]
struct Visit {
    state: u32,
    /// The index of the visit before it, and the letter between the two.
    before: u32,
    letter: Letter,
    /// How many edges it takes to find it.
    work: u32,
}

/// A breadth-first search that goes on where the last question left it.
pub(super) struct Search<'a, const N: usize> {
    graph: &'a Graph<N>,
    visits: Vec<Visit>,
    /// Of each state, the index in `visits` plus one.
    indices: Vec<u32>,
    sources: usize,
    next: u32,
    work: u32,
}

impl<'a, const N: usize> Search<'a, N> {
    pub(super) fn new(graph: &'a Graph<N>, from: Range<u32>) -> Self {
        let (mut visits, mut indices) = (Vec::with_capacity(16), vec![0; graph.len()]);
        for state in from {
            visits.push(Visit {
                state,
                before: 0,
                letter: 0,
                work: 0,
            });
            indices[state as usize] = visits.len() as u32;
        }
        Search {
            graph,
            sources: visits.len(),
            visits,
            indices,
            next: 0,
            work: 0,
        }
    }

    /// A shortest word that leads to `to`. It spends what a new search would.
    pub(super) fn path(&mut self, to: u32, budget: &Budget) -> Option<Word> {
        budget.spend(self.graph.len() / 16 + self.sources)?;
        while self.indices[to as usize] == 0 {
            let Some(visit) = self.visits.get(self.next as usize) else {
                budget.spend(self.work as usize);
                return None;
            };
            let edges = self.graph.edges(visit.state);
            self.work += edges.len() as u32;
            for edge in edges {
                if self.indices[edge.to as usize] == 0 {
                    self.visits.push(Visit {
                        state: edge.to,
                        before: self.next,
                        letter: edge.on.first()?,
                        work: self.work,
                    });
                    self.indices[edge.to as usize] = self.visits.len() as u32;
                }
            }
            self.next += 1;
        }
        let (mut word, mut index) = (Word::new(), self.indices[to as usize] as usize - 1);
        budget.spend(self.visits[index].work as usize)?;
        while index >= self.sources {
            word.push(self.visits[index].letter);
            index = self.visits[index].before as usize;
        }
        word.reverse();
        Some(word)
    }
}
