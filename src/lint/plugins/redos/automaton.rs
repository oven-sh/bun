//! From a program to a graph whose paths are the paths that a backtracking matcher tries.
//!
//! All that matters about the input before a position is its *past*: which backward reads lead to a success there.
//! All that matters about the input after it is its *future*: which branches do.

use super::Budget;
use super::alphabet::{Alphabet, Letter, Letters, Word};
use super::graph::{Components, Edge, Graph, Reach, Search};
use super::interner::{Interner, Rows};
use super::pattern::{ANY, Direction};
use super::program::{Instruction, NOWHERE, Pc, Program};
use smallvec::{SmallVec, smallvec};
use std::ops::Range;

/// What the matcher tries at one position. It refers to branches with lower numbers.
#[derive(Copy, Clone, PartialEq, Eq, Hash)]
enum Branch {
    Fail,
    Accept,
    Read {
        pc: Pc,
        past: u32,
    },
    Either(u32, u32),
    Look {
        body: u32,
        yes: u32,
        no: u32,
        is_peek: bool,
    },
}

const FAIL: u32 = 0;
const ACCEPT: u32 = 1;
const UNKNOWN: u32 = u32::MAX;
const MAX_REMEMBERED_EDGES: usize = 1 << 15;

fn has(bits: &[u64], index: u32) -> bool {
    bits[index as usize / 64] & (1 << (index % 64)) != 0
}

/// A partition of the letters.
pub(super) type Parts<const N: usize, T> = SmallVec<[(Letters<N>, T); 8]>;

/// Splits the parts along `set`, and marks those inside it.
pub(super) fn refine<const N: usize, T: Clone>(
    parts: &mut Parts<N, T>,
    set: Letters<N>,
    mark: impl Fn(&mut T),
) {
    for index in 0..parts.len() {
        let (inside, outside) = (parts[index].0 & set, parts[index].0 & !set);
        if inside.is_empty() {
            continue;
        }
        if !outside.is_empty() {
            parts.push((outside, parts[index].1.clone()));
        }
        parts[index].0 = inside;
        mark(&mut parts[index].1);
    }
}

struct Builder<'a, const N: usize> {
    program: &'a Program,
    alphabet: &'a Alphabet,
    branches: Interner<Branch>,
    /// The letters before which each branch succeeds, if it reads no more than one.
    succeeds_before: Vec<Letters<N>>,
    pasts: Interner<SmallVec<[Pc; 4]>>,
    /// Each backward read, its letters, and where it goes on.
    backward_reads: Vec<(Pc, Letters<N>, Pc)>,
    /// The branch for each past, instruction, and whether the iteration is still empty.
    known: Vec<u32>,
    budget: &'a Budget,
}

impl<const N: usize> Builder<'_, N> {
    fn add(&mut self, branch: Branch, succeeds_before: Letters<N>) -> u32 {
        let id = self.branches.intern(branch);
        if id as usize == self.succeeds_before.len() {
            self.succeeds_before.push(succeeds_before);
        }
        id
    }

    /// Follows the ε-transitions from `start`.
    fn branch(&mut self, start: Pc, past: u32) -> Option<u32> {
        let size = self.program.instructions.len() * 2;
        let slot =
            |pc: Pc, is_empty: bool| past as usize * size + pc as usize * 2 + usize::from(is_empty);
        let needed = self.pasts.items.len() * size;
        self.budget.spend(1 + (needed - self.known.len()) / 8)?;
        self.known.resize(needed, UNKNOWN);
        if self.known[slot(start, false)] != UNKNOWN {
            return Some(self.known[slot(start, false)]);
        }
        let mut pending: SmallVec<[(Pc, bool); 16]> = smallvec![(start, false)];
        while self.known[slot(start, false)] == UNKNOWN {
            self.budget.spend(1)?;
            let (pc, is_empty) = *pending.last()?;
            macro_rules! branch_of {
                ($pc:expr, $is_empty:expr) => {
                    match self.known[slot($pc, $is_empty)] {
                        UNKNOWN => {
                            pending.push(($pc, $is_empty));
                            continue;
                        }
                        known => known,
                    }
                };
            }
            self.known[slot(pc, is_empty)] = match self.program.instructions[pc as usize] {
                Instruction::Fail => FAIL,
                Instruction::Accept => ACCEPT,
                Instruction::Read {
                    direction: Direction::Forward,
                    set,
                    ..
                } => self.add(Branch::Read { pc, past }, self.alphabet.set(set)),
                Instruction::Read { .. } => self.pasts.items[past as usize]
                    .binary_search(&pc)
                    .map_or(FAIL, |_| ACCEPT),
                Instruction::Split(first, second) => {
                    match (branch_of!(first, is_empty), branch_of!(second, is_empty)) {
                        (FAIL, only) | (only, FAIL) => only,
                        (ACCEPT, ACCEPT) => ACCEPT,
                        (a, b) => self.add(
                            Branch::Either(a, b),
                            self.succeeds_before[a as usize] | self.succeeds_before[b as usize],
                        ),
                    }
                }
                Instruction::Look {
                    body,
                    yes,
                    no,
                    is_peek,
                } => match branch_of!(body, false) {
                    ACCEPT => branch_of!(yes, is_empty),
                    FAIL => branch_of!(no, is_empty),
                    body => {
                        let (yes, no) = (branch_of!(yes, is_empty), branch_of!(no, is_empty));
                        let [test, then, otherwise] =
                            [body, yes, no].map(|it| self.succeeds_before[it as usize]);
                        self.add(
                            Branch::Look {
                                body,
                                yes,
                                no,
                                is_peek,
                            },
                            test.select(then, otherwise),
                        )
                    }
                },
                Instruction::Unsure(next) => match branch_of!(next, is_empty) {
                    FAIL => FAIL,
                    yes => self.add(
                        Branch::Look {
                            body: ACCEPT,
                            yes,
                            no: FAIL,
                            is_peek: false,
                        },
                        self.succeeds_before[yes as usize],
                    ),
                },
                Instruction::Enter(next) => branch_of!(next, true),
                Instruction::Leave(_) if is_empty => FAIL,
                Instruction::Leave(next) => branch_of!(next, false),
                Instruction::Save { .. }
                | Instruction::Clear { .. }
                | Instruction::Reference { .. } => return None,
            };
            pending.pop();
        }
        Some(self.known[slot(start, false)])
    }

    /// The pasts after one more letter.
    fn next_pasts(&mut self, past: u32) -> Option<SmallVec<[(Letters<N>, u32); 2]>> {
        let mut parts: Parts<N, SmallVec<_>> = smallvec![(self.alphabet.set(ANY), SmallVec::new())];
        self.budget.spend(self.program.instructions.len() / 8)?;
        for index in 0..self.backward_reads.len() {
            let (pc, letters, next) = self.backward_reads[index];
            let rest = self.branch(next, past)?;
            let succeeds = letters & self.succeeds_before[rest as usize];
            self.budget.spend(parts.len())?;
            refine(&mut parts, succeeds, |reads| reads.push(pc));
        }
        Some(
            parts
                .into_iter()
                .map(|(on, reads)| (on, self.pasts.intern(reads)))
                .collect(),
        )
    }
}

/// An NFA without ε-transitions. Its states are branches.
pub(super) struct Automaton<const N: usize> {
    branches: Vec<Branch>,
    /// Where each `Branch::Read` goes. The other branches have an edge without letters to each of their parts.
    next: Graph<N>,
    succeeds_before: Vec<Letters<N>>,
    may_succeed_at_end: Vec<bool>,
    start: u32,
    pub(super) letters: Letters<N>,
}

/// The look-ahead DFA.
struct Futures<const N: usize> {
    edges: Vec<(Letters<N>, u32)>,
    starts: Vec<u32>,
}

impl<const N: usize> Futures<N> {
    /// `found`: the future that each edge belongs to is last.
    fn new(count: u32, found: &[(Letters<N>, u32, u32)]) -> Self {
        let mut starts = vec![0; count as usize + 1];
        for edge in found {
            starts[edge.2 as usize] += 1;
        }
        for index in 1..starts.len() {
            starts[index] += starts[index - 1];
        }
        let mut edges = vec![(Letters::NONE, 0); found.len()];
        for &(on, next, future) in found.iter().rev() {
            starts[future as usize] -= 1;
            edges[starts[future as usize] as usize] = (on, next);
        }
        Futures { edges, starts }
    }

    fn len(&self) -> usize {
        self.starts.len() - 1
    }

    /// The letters that `future` can start with, and the future after them. The first is on a shortest way to the end
    /// of the input.
    fn edges(&self, future: u32) -> &[(Letters<N>, u32)] {
        &self.edges
            [self.starts[future as usize] as usize..self.starts[future as usize + 1] as usize]
    }
}

/// One step of the look-ahead DFA, as loops without a dispatch on the kind of branch.
struct Circuit<const N: usize> {
    letters: Letters<N>,
    /// The letters of an edge, the bit of where it goes, and its `Branch::Read`.
    reads: Vec<(Letters<N>, u32, u32)>,
    /// A branch, and its `body`, `yes` and `no`.
    gates: Vec<[u32; 4]>,
    /// The branch of each bit.
    known: Vec<u32>,
    /// For each branch, the letters on which it succeeds.
    on: Vec<Letters<N>>,
    /// The letters, grouped by what succeeds on them.
    parts: Vec<Letters<N>>,
    /// For every eight letters, a byte of `on` for each of `known`.
    planes: Vec<Vec<[u8; 8]>>,
}

impl<const N: usize> Circuit<N> {
    /// Looks at the letter before the future `rest`, and returns how much work that counts as.
    fn evaluate(&mut self, rest: &[u64]) -> usize {
        let (on, parts) = (&mut self.on[..], &mut self.parts);
        let (mut sum, mut last) = (Letters::NONE, FAIL);
        for &(letters, bit, branch) in &self.reads {
            sum = sum.only_if(branch == last) | letters.only_if(has(rest, bit));
            (on[branch as usize], last) = (sum, branch);
        }
        for &[branch, body, yes, no] in &self.gates {
            on[branch as usize] = on[body as usize].select(on[yes as usize], on[no as usize]);
        }
        for (index, plane) in self.planes.iter_mut().enumerate() {
            for (byte, &branch) in plane.as_flattened_mut().iter_mut().zip(&self.known) {
                *byte = on[branch as usize].byte(index);
            }
        }
        parts.clear();
        parts.push(self.letters);
        // A letter that is alone in its part cannot be split off again.
        let mut together = self.letters;
        let mut work = 0;
        for &branch in &self.known {
            let set = on[branch as usize];
            work += usize::from(!set.is_empty()) * (1 + parts.len() / 4);
            if !set.splits(together) {
                continue;
            }
            for index in 0..parts.len() {
                if set.splits(parts[index]) {
                    let (inside, outside) = (parts[index] & set, parts[index] & !set);
                    parts[index] = inside;
                    parts.push(outside);
                    together = together
                        & !(inside.only_if(inside.count() == 1)
                            | outside.only_if(outside.count() == 1));
                }
            }
        }
        work + parts.len() * (rest.len() + 4)
    }

    /// What succeeds on `letter`.
    fn succeeds_on(&self, letter: Letter, bits: &mut [u64]) {
        for (word, chunks) in bits
            .iter_mut()
            .zip(self.planes[usize::from(letter / 8)].chunks(8))
        {
            *word = chunks.iter().rfold(0, |word, bytes| {
                let ones = (u64::from_le_bytes(*bytes) >> (letter % 8)) & 0x0101_0101_0101_0101;
                // The product has the eight bits next to each other in its highest byte.
                (word << 8) | (ones.wrapping_mul(0x0102_0408_1020_4080) >> 56)
            });
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum PrunedBy {
    Lookaheads,
    LookaheadsAndSuccess,
}

/// What decides which paths the matcher tries.
struct Pruning {
    by: PrunedBy,
    /// The other branches take constant time, so it does not matter whether they are tried.
    leads_to_cycle: Vec<bool>,
    /// The bit of each branch that futures know about. The fewer, the fewer futures there are.
    bit_of: Vec<u32>,
    /// What succeeds in each future.
    succeeds: Rows,
}

/// Whether the match succeeds in a state without reading more.
pub(super) struct Outcome<const N: usize> {
    pub(super) succeeds_before: Letters<N>,
    pub(super) may_succeed_before: Letters<N>,
    pub(super) may_succeed_at_end: bool,
}

/// The paths of an automaton.
pub(super) struct Paths<const N: usize> {
    pub(super) graph: Graph<N>,
    pub(super) components: Components,
    pub(super) initial: Range<u32>,
    pub(super) letters: Letters<N>,
    /// Of each state. Only for [`Automaton::all_paths`].
    pub(super) outcomes: Vec<Outcome<N>>,
    /// The branch and the future of each state, and whether it is in a lookahead.
    states: Vec<(u32, u32, bool)>,
    futures: Futures<N>,
    is_pruned: bool,
}

impl<const N: usize> Paths<N> {
    /// Of [`Automaton::all_paths`], those that no backreference, count or lookahead can rule out.
    pub(super) fn certain(&self) -> Paths<N> {
        let graph = self.graph.certain(self.initial.clone());
        Paths {
            components: graph.components(),
            graph,
            initial: self.initial.clone(),
            letters: self.letters,
            outcomes: Vec::new(),
            states: self.states.clone(),
            futures: Futures::new(1, &[(self.letters, 0, 0)]),
            is_pruned: false,
        }
    }

    /// A word that leads from a loop to the end of a match, if the loop reads each of its letters too.
    pub(super) fn tail(&self, component: &[u32], budget: &Budget) -> Option<Word> {
        let (state, of) = (component[0], &self.components.of);
        let reads = component
            .iter()
            .flat_map(|it| self.graph.edges(*it))
            .filter(|it| of[it.to as usize] == of[state as usize])
            .fold(Letters::NONE, |all, it| all | it.on);
        let mut search = Search::new(&self.graph, state..state + 1);
        (0..)
            .zip(&self.outcomes)
            .filter(|(_, outcome)| outcome.may_succeed_at_end)
            .find_map(|(end, _)| search.path(end, budget))
            .filter(|word| !word.is_empty() && word.iter().all(|it| reads.has(*it)))
    }

    /// How the input has to end for the matcher to try the paths to `state`. If that is not known, how a match ends.
    pub(super) fn suffix(&self, state: u32, budget: &Budget) -> Option<Word> {
        if !self.is_pruned {
            let accept = self.states.iter().position(|it| it.0 == ACCEPT);
            return Some(
                accept
                    .and_then(|it| self.graph.path(state, it as u32, budget))
                    .unwrap_or_default(),
            );
        }
        let (mut word, mut future) = (Word::new(), self.states[state as usize].1);
        while future != 0 {
            let (on, next) = *self.futures.edges(future).first()?;
            word.push(on.first()?);
            future = next;
        }
        Some(word)
    }
}

impl<const N: usize> Automaton<N> {
    pub(super) fn new(
        program: &Program,
        alphabet: &Alphabet,
        budget: &Budget,
    ) -> Option<Automaton<N>> {
        let letters = alphabet.set(ANY);
        let mut builder = Builder {
            program,
            alphabet,
            branches: Interner::with_capacity(program.instructions.len()),
            succeeds_before: Vec::with_capacity(program.instructions.len()),
            pasts: Interner::with_capacity(4),
            backward_reads: (0..)
                .zip(&program.instructions)
                .filter_map(|(pc, instruction)| match *instruction {
                    Instruction::Read {
                        direction: Direction::Backward,
                        set,
                        next,
                        ..
                    } => Some((pc, alphabet.set(set), next)),
                    _ => None,
                })
                .collect(),
            known: Vec::new(),
            budget,
        };
        builder.add(Branch::Fail, Letters::NONE);
        builder.add(Branch::Accept, letters);
        let nothing = builder.pasts.intern(SmallVec::new());
        let start = builder.branch(program.start, nothing)?;
        let (mut reads, mut next_pasts) = (
            Graph::with_capacity(program.instructions.len(), program.instructions.len() * 2),
            Vec::new(),
        );
        while let Some(&branch) = builder.branches.items.get(reads.len()) {
            if let Branch::Read { pc, past } = branch
                && let Instruction::Read {
                    set, place, next, ..
                } = program.instructions[pc as usize]
            {
                while next_pasts.len() <= past as usize {
                    next_pasts.push(builder.next_pasts(next_pasts.len() as u32)?);
                }
                budget.spend(next_pasts[past as usize].len())?;
                for &(on, past) in &next_pasts[past as usize] {
                    let on = on & alphabet.set(set);
                    if !on.is_empty() {
                        reads.push(Edge {
                            on,
                            to: builder.branch(next, past)?,
                            future: 0,
                            place,
                            reach: Reach::Certain,
                        });
                    }
                }
            }
            let parts: &[u32] = match branch {
                Branch::Either(first, second) => &[first, second],
                Branch::Look { body, yes, no, .. } => &[body, yes, no],
                Branch::Fail | Branch::Accept | Branch::Read { .. } => &[],
            };
            for &to in parts {
                reads.push(Edge {
                    on: Letters::NONE,
                    to,
                    future: 0,
                    place: NOWHERE,
                    reach: Reach::Certain,
                });
            }
            reads.finish_state();
        }
        let mut may_succeed_at_end: Vec<bool> = Vec::with_capacity(reads.len());
        for &branch in &builder.branches.items {
            may_succeed_at_end.push(match branch {
                Branch::Fail | Branch::Read { .. } => false,
                Branch::Accept => true,
                Branch::Look {
                    no, is_peek: true, ..
                } => may_succeed_at_end[no as usize],
                Branch::Either(a, b) | Branch::Look { yes: a, no: b, .. } => {
                    may_succeed_at_end[a as usize] || may_succeed_at_end[b as usize]
                }
            });
        }
        Some(Automaton {
            may_succeed_at_end,
            branches: builder.branches.items,
            next: reads,
            succeeds_before: builder.succeeds_before,
            start,
            letters,
        })
    }

    /// Every path, as if the matcher never stopped at a success.
    pub(super) fn all_paths(&self, budget: &Budget) -> Option<Paths<N>> {
        self.paths(Futures::new(1, &[(self.letters, 0, 0)]), None, budget)
    }

    /// Only the paths that the matcher gets to, because all before them fail, on inputs that consist of `letters`.
    pub(super) fn tried_paths(&self, letters: Letters<N>, budget: &Budget) -> Option<Paths<N>> {
        self.pruned_paths(PrunedBy::LookaheadsAndSuccess, letters, budget)
    }

    /// [`Automaton::all_paths`] without those that a lookahead rules out, if there is one. That takes far fewer futures.
    pub(super) fn allowed_paths(&self, budget: &Budget) -> Option<Paths<N>> {
        self.branches
            .iter()
            .find(|it| matches!(it, Branch::Look { is_peek: false, .. }))?;
        self.pruned_paths(PrunedBy::Lookaheads, self.letters, budget)
    }

    fn pruned_paths(&self, by: PrunedBy, letters: Letters<N>, budget: &Budget) -> Option<Paths<N>> {
        let mut leads_to_cycle = vec![false; self.branches.len()];
        let components = self.next.components();
        for &branch in components.iter().flatten() {
            leads_to_cycle[branch as usize] = self.next.cycle_edge(branch, &components).is_some()
                || self
                    .next
                    .edges(branch)
                    .iter()
                    .any(|it| leads_to_cycle[it.to as usize]);
        }
        let mut pruning = Pruning {
            by,
            leads_to_cycle,
            bit_of: vec![UNKNOWN; self.branches.len()],
            succeeds: Rows::new(0),
        };
        let futures = self.futures(&mut pruning, letters, budget)?;
        self.paths(futures, Some(&pruning), budget)
    }

    /// The branches that futures have to know about, and in ascending order all that it takes to evaluate them.
    fn relevant(&self, pruning: &mut Pruning) -> (Vec<u32>, Vec<u32>) {
        let mut known = Vec::new();
        let mut know = |branch: u32| {
            if pruning.bit_of[branch as usize] == UNKNOWN {
                pruning.bit_of[branch as usize] = known.len() as u32;
                known.push(branch);
            }
        };
        let mut pending = Vec::new();
        let mut never_fails: Vec<bool> = Vec::with_capacity(self.branches.len());
        for (index, &branch) in self.branches.iter().enumerate() {
            never_fails.push(match branch {
                Branch::Either(a, b) => never_fails[a as usize] || never_fails[b as usize],
                _ => branch == Branch::Accept,
            });
            if let Branch::Either(test, _)
            | Branch::Look {
                body: test,
                is_peek: false,
                ..
            } = branch
                && (pruning.by == PrunedBy::LookaheadsAndSuccess
                    || matches!(branch, Branch::Look { .. }))
                && self.next.edges(index as u32)[1..]
                    .iter()
                    .any(|it| pruning.leads_to_cycle[it.to as usize])
            {
                know(test);
                pending.push(test);
            }
        }
        let mut is_needed = vec![false; self.branches.len()];
        while let Some(branch) = pending.pop() {
            if std::mem::replace(&mut is_needed[branch as usize], true) {
                continue;
            }
            for edge in self.next.edges(branch) {
                if !edge.on.is_empty() {
                    know(edge.to);
                }
                if !never_fails[branch as usize] || never_fails[edge.to as usize] {
                    pending.push(edge.to);
                }
            }
        }
        (
            known,
            (0..is_needed.len() as u32)
                .filter(|it| is_needed[*it as usize])
                .collect(),
        )
    }

    /// The look-ahead DFA, which reads the input from its end. The first future is the end.
    fn futures(
        &self,
        pruning: &mut Pruning,
        letters: Letters<N>,
        budget: &Budget,
    ) -> Option<Futures<N>> {
        let (known, needed) = self.relevant(pruning);
        let cost = needed
            .iter()
            .map(|it| self.next.edges(*it).len())
            .sum::<usize>()
            / 4;
        let mut bits = vec![0; known.len().div_ceil(64)];
        let mut circuit = Circuit {
            letters,
            reads: Vec::with_capacity(needed.len()),
            gates: Vec::with_capacity(needed.len()),
            on: vec![Letters::NONE; self.branches.len()],
            parts: Vec::with_capacity(letters.count() as usize),
            planes: vec![
                vec![[0; 8]; known.len().div_ceil(8)];
                self.letters.count().div_ceil(8) as usize
            ],
            known,
        };
        for branch in needed {
            match self.branches[branch as usize] {
                Branch::Fail => {}
                Branch::Accept => circuit.on[branch as usize] = letters,
                Branch::Read { .. } => {
                    let edges = self.next.edges(branch).iter();
                    circuit.reads.extend(
                        edges.map(|it| (it.on & letters, pruning.bit_of[it.to as usize], branch)),
                    );
                }
                Branch::Either(a, b) => circuit.gates.push([branch, a, a, b]),
                Branch::Look { body, yes, no, .. } => circuit.gates.push([branch, body, yes, no]),
            }
        }
        let mut sets = Rows::new(bits.len());
        // At the end every read fails, as it does if nothing succeeds after it.
        budget.spend(cost + circuit.evaluate(&bits))?;
        circuit.succeeds_on(letters.first()?, &mut bits);
        sets.intern(&bits);
        let (mut edges, mut current) = (Vec::new(), 0);
        while current < sets.len() {
            budget.spend(cost + circuit.evaluate(sets.get(current)))?;
            for &on in &circuit.parts {
                circuit.succeeds_on(on.first()?, &mut bits);
                edges.push((on, current, sets.intern(&bits)));
            }
            current += 1;
            // `paths` starts by spending this.
            if self.table_cost(sets.len() as usize) > budget.left() {
                return None;
            }
        }
        pruning.succeeds = sets;
        Some(Futures::new(current, &edges))
    }

    fn table_cost(&self, futures: usize) -> usize {
        self.branches.len().saturating_mul(futures) / 8
    }

    fn paths(
        &self,
        futures: Futures<N>,
        pruning: Option<&Pruning>,
        budget: &Budget,
    ) -> Option<Paths<N>> {
        budget.spend(self.table_cost(futures.len()))?;
        let (initial, width) = (0..futures.len() as u32, self.branches.len());
        let mut numbers = vec![UNKNOWN; width * futures.len()];
        let mut states = Vec::with_capacity(width + futures.len());
        for future in initial.clone() {
            numbers[future as usize * width + self.start as usize] = future;
            states.push((self.start, future, false));
        }
        let mut closures = Closures::new(self, pruning);
        let (mut graph, mut outcomes) = (
            Graph::with_capacity(width, width + futures.edges.len() * 4),
            Vec::new(),
        );
        let mut matches: Vec<(u32, u32)> = Vec::new();
        while let Some(&(branch, future, is_in_lookahead)) = states.get(graph.len()) {
            let closure = match pruning {
                Some(pruning) => {
                    closures.recall(branch, is_in_lookahead, pruning.succeeds.get(future))
                }
                None => {
                    closures.tried.clear();
                    let (closure, outcome) = closures.walk(branch, is_in_lookahead, &[]);
                    outcomes.push(outcome);
                    closure
                }
            };
            let (tried, future) = (
                &closures.tried[closure.start as usize..closure.end as usize],
                futures.edges(future),
            );
            budget.spend(closure.work as usize + (tried.len() + 1) * future.len() / 4)?;
            // Whether two edges have a letter in common cannot be predicted, so each pair is written, and few are kept.
            matches.resize(matches.len().max(tried.len() * future.len()), (0, 0));
            let mut count = 0;
            for (a, &(on, _)) in future.iter().enumerate() {
                for (b, edge) in tried.iter().enumerate() {
                    matches[count] = (a as u32, b as u32);
                    count += usize::from(!(on & edge.on).is_empty());
                }
            }
            budget.spend(2 * count)?;
            graph.extend(matches[..count].iter().map(|&(a, b)| {
                let ((on, future), edge) = (future[a as usize], &tried[b as usize]);
                let number = &mut numbers[future as usize * width + edge.to as usize];
                if *number == UNKNOWN {
                    *number = states.len() as u32;
                    states.push((
                        edge.to,
                        future,
                        edge.reach == Reach::Lookahead && edge.to != ACCEPT,
                    ));
                }
                Edge {
                    on: on & edge.on,
                    to: *number,
                    future,
                    ..*edge
                }
            }));
            graph.finish_state();
        }
        Some(Paths {
            letters: self.letters,
            outcomes,
            components: graph.components(),
            graph,
            initial,
            states,
            futures,
            is_pruned: pruning.is_some(),
        })
    }
}

/// The edges that the matcher tries from a state, as a range of [`Closures::tried`].
#[derive(Copy, Clone)]
struct Closure {
    start: u32,
    end: u32,
    work: u32,
}

#[derive(Copy, Clone)]
enum Decision {
    Unknown,
    /// Go on at `next` plus this bit of the future.
    Ask {
        bit: u32,
        next: u32,
    },
    Known(Closure),
}

/// A branch is a state with each of many futures, but what it tries depends on only a few of their bits.
struct Closures<'a, const N: usize> {
    automaton: &'a Automaton<N>,
    pruning: Option<&'a Pruning>,
    /// Decision trees. The roots come first: for each branch, one outside of a lookahead and one inside.
    decisions: Vec<Decision>,
    tried: Vec<Edge<N>>,
    /// The bits that the last walk looked at.
    asked: Vec<u32>,
    pending: Vec<(u32, Letters<N>, Reach)>,
    /// In which walk a branch was last visited, and before which letters once and twice.
    visits: Vec<(u32, Letters<N>, Letters<N>)>,
    walks: u32,
}

impl<'a, const N: usize> Closures<'a, N> {
    fn new(automaton: &'a Automaton<N>, pruning: Option<&'a Pruning>) -> Self {
        Closures {
            automaton,
            pruning,
            decisions: vec![Decision::Unknown; pruning.map_or(0, |_| automaton.branches.len() * 2)],
            tried: Vec::with_capacity(16),
            asked: Vec::new(),
            pending: Vec::with_capacity(16),
            visits: vec![(0, Letters::NONE, Letters::NONE); automaton.branches.len()],
            walks: 0,
        }
    }

    fn recall(&mut self, branch: u32, is_in_lookahead: bool, succeeds: &[u64]) -> Closure {
        // The budget doesn't count what is tried at the end of the input.
        if self.tried.len() > MAX_REMEMBERED_EDGES {
            *self = Closures::new(self.automaton, self.pruning);
        }
        let (mut at, mut depth) = (branch as usize * 2 + usize::from(is_in_lookahead), 0);
        while let Decision::Ask { bit, next } = self.decisions[at] {
            (at, depth) = (next as usize + usize::from(has(succeeds, bit)), depth + 1);
        }
        if let Decision::Known(closure) = self.decisions[at] {
            return closure;
        }
        let (closure, _) = self.walk(branch, is_in_lookahead, succeeds);
        for &bit in &self.asked[depth..] {
            let next = self.decisions.len();
            self.decisions[at] = Decision::Ask {
                bit,
                next: next as u32,
            };
            self.decisions.extend([Decision::Unknown; 2]);
            at = next + usize::from(has(succeeds, bit));
        }
        self.decisions[at] = Decision::Known(closure);
        closure
    }

    fn walk(
        &mut self,
        branch: u32,
        is_in_lookahead: bool,
        succeeds: &[u64],
    ) -> (Closure, Outcome<N>) {
        let (automaton, pruning, tried, pending) = (
            self.automaton,
            self.pruning,
            &mut self.tried,
            &mut self.pending,
        );
        let stops_at_success = pruning.is_some_and(|it| it.by == PrunedBy::LookaheadsAndSuccess);
        self.walks += 1;
        self.asked.clear();
        let matters = |branch: u32| pruning.is_none_or(|it| it.leads_to_cycle[branch as usize]);
        let mut can_be = |branch: u32, success| {
            pruning.is_none_or(|it| {
                self.asked.push(it.bit_of[branch as usize]);
                has(succeeds, it.bit_of[branch as usize]) == success
            })
        };
        let mut outcome = Outcome {
            succeeds_before: Letters::NONE,
            may_succeed_before: Letters::NONE,
            may_succeed_at_end: automaton.may_succeed_at_end[branch as usize],
        };
        let (start, mut work) = (tried.len() as u32, 0);
        pending.push((
            branch,
            automaton.letters,
            if is_in_lookahead {
                Reach::Lookahead
            } else {
                Reach::Certain
            },
        ));
        // After more work than any budget has, the result is not used.
        while let Some((branch, on, reach)) = pending.pop()
            && work as usize <= Budget::FULL
        {
            work += 1;
            if branch <= ACCEPT {
                if branch == ACCEPT {
                    outcome.may_succeed_before = outcome.may_succeed_before | on;
                    if reach == Reach::Certain {
                        outcome.succeeds_before = outcome.succeeds_before | on;
                    }
                }
                continue;
            }
            let (walk, once, twice) = &mut self.visits[branch as usize];
            if *walk != self.walks {
                (*walk, *once, *twice) = (self.walks, Letters::NONE, Letters::NONE);
            }
            // There can be exponentially many ways to a branch. Two are as ambiguous as more.
            let on = on & !*twice;
            if on.is_empty() || !matters(branch) {
                continue;
            }
            (*once, *twice) = (*once | on, *twice | (*once & on));
            match automaton.branches[branch as usize] {
                Branch::Fail | Branch::Accept => {}
                Branch::Read { .. } => {
                    for edge in automaton
                        .next
                        .edges(branch)
                        .iter()
                        .filter(|it| matters(it.to))
                    {
                        tried.push(Edge {
                            on: edge.on & on,
                            reach,
                            ..*edge
                        });
                    }
                }
                Branch::Either(first, second) => {
                    if matters(second) && (!stops_at_success || can_be(first, false)) {
                        pending.push((second, on, reach));
                    }
                    pending.push((first, on, reach));
                }
                Branch::Look {
                    body,
                    yes,
                    no,
                    is_peek: true,
                } => {
                    let test = automaton.succeeds_before[body as usize];
                    pending.push((yes, on & test, reach));
                    pending.push((no, on & !test, reach));
                }
                Branch::Look {
                    body,
                    yes,
                    no,
                    is_peek: false,
                } => {
                    for (next, success) in [(yes, true), (no, false)] {
                        if matters(next) && can_be(body, success) {
                            pending.push((next, on, reach.max(Reach::Conditional)));
                        }
                    }
                    if body != ACCEPT {
                        pending.push((body, on, Reach::Lookahead));
                    }
                }
            }
        }
        (
            Closure {
                start,
                end: tried.len() as u32,
                work,
            },
            outcome,
        )
    }
}
