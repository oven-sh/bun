//! An automaton as a graph. Parallel edges are different ways to match.

use super::Budget;
use super::alphabet::{Letters, Word};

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
pub(super) struct Edge {
    pub(super) on: Letters,
    pub(super) to: u32,
    /// The state of the look-ahead DFA at `to`. Paths over one input agree on it, so it is a part of the label.
    pub(super) future: u32,
    /// The loop of the pattern that reads the letter.
    pub(super) place: u32,
    pub(super) reach: Reach,
}

pub(super) struct Graph {
    edges: Vec<Edge>,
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

impl Graph {
    pub(super) fn new() -> Graph {
        let mut starts = Vec::with_capacity(16);
        starts.push(0);
        Graph {
            edges: Vec::with_capacity(16),
            starts,
        }
    }

    pub(super) fn len(&self) -> usize {
        self.starts.len() - 1
    }

    /// Adds an edge to the state with the number `len()`. They come in the order of their futures.
    pub(super) fn push(&mut self, edge: Edge) {
        self.edges.push(edge);
    }

    pub(super) fn finish_state(&mut self) {
        self.starts.push(self.edges.len() as u32);
    }

    pub(super) fn edges(&self, state: u32) -> &[Edge] {
        &self.edges[self.starts[state as usize] as usize..self.starts[state as usize + 1] as usize]
    }

    pub(super) fn edges_with(&self, state: u32, future: u32) -> &[Edge] {
        let edges = self.edges(state);
        if edges.last().is_none_or(|it| it.future == 0) && future == 0 {
            return edges;
        }
        let edges = &edges[edges.partition_point(|it| it.future < future)..];
        &edges[..edges.partition_point(|it| it.future == future)]
    }

    /// An edge from `state` that is on a cycle.
    pub(super) fn cycle_edge(&self, state: u32, components: &Components) -> Option<&Edge> {
        self.edges(state)
            .iter()
            .find(|it| components.of[it.to as usize] == components.of[state as usize])
    }

    /// A shortest word that leads from one of `from` to `to`.
    pub(super) fn path(&self, from: &[u32], to: u32, budget: &Budget) -> Option<Word> {
        budget.spend(self.len() / 16 + from.len())?;
        let mut came_from = vec![None; self.len()];
        let mut queue = from.to_vec();
        for &state in from {
            came_from[state as usize] = Some((state, 0));
        }
        let mut next = 0;
        while came_from[to as usize].is_none() {
            let state = *queue.get(next)?;
            next += 1;
            budget.spend(self.edges(state).len())?;
            for edge in self.edges(state) {
                if came_from[edge.to as usize].is_none() {
                    came_from[edge.to as usize] = Some((state, edge.on.first()?));
                    queue.push(edge.to);
                }
            }
        }
        let (mut word, mut state) = (Word::new(), to);
        while let Some((before, letter)) = came_from[state as usize]
            && before != state
        {
            word.push(letter);
            state = before;
        }
        word.reverse();
        Some(word)
    }

    /// Tarjan's algorithm.
    pub(super) fn components(&self) -> Components {
        const NONE: u32 = u32::MAX;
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
                if let Some((edge, rest)) = edges.split_first() {
                    let to = edge.to as usize;
                    if lowest[to] == NONE {
                        calls.push((to, open.len() as u32, self.edges(edge.to)));
                        continue;
                    }
                    if found.of[to] == NONE {
                        lowest[state] = lowest[state].min(lowest[to]);
                    }
                    *edges = rest;
                    continue;
                }
                calls.pop();
                if lowest[state] == position {
                    for member in open.drain(position as usize..) {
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
