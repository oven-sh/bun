//! From a program to a graph whose paths are the paths that a backtracking matcher tries.
//!
//! All that matters about the input before a position is its *past*: which backward reads lead to a success there.
//! All that matters about the input after it is its *future*: which branches do.

use super::alphabet::{Alphabet, Letters, Word};
use super::graph::{Edge, Graph, Reach};
use super::pattern::{ANY, Direction};
use super::program::{Instruction, NOWHERE, Pc, Program};
use super::{Budget, Interner};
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
/// With more than both, the analysis hardly ever ends within the budget.
const MANY_FUTURES: usize = 512;
const MANY_BRANCHES: usize = 100;

type Bits = SmallVec<[u64; 2]>;

fn has(bits: &[u64], index: u32) -> bool {
    bits[index as usize / 64] & (1 << (index % 64)) != 0
}

fn insert(bits: &mut [u64], index: usize) {
    bits[index / 64] |= 1 << (index % 64);
}

/// A partition of the letters.
pub(super) type Parts<T> = SmallVec<[(Letters, T); 8]>;

/// Splits the parts along `set`, and marks those inside it.
pub(super) fn refine<T: Clone>(parts: &mut Parts<T>, set: Letters, mark: impl Fn(&mut T)) {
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

struct Builder<'a> {
    program: &'a Program,
    alphabet: &'a Alphabet,
    branches: Interner<Branch>,
    /// The letters before which each branch succeeds, if it reads no more than one.
    succeeds_before: Vec<Letters>,
    pasts: Interner<SmallVec<[Pc; 4]>>,
    /// The branch for each past, instruction, and whether the iteration is still empty.
    known: Vec<u32>,
    budget: &'a Budget,
}

impl Builder<'_> {
    fn add(&mut self, branch: Branch, succeeds_before: Letters) -> u32 {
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
                } => self.add(Branch::Read { pc, past }, self.alphabet.sets[set as usize]),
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
    fn next_pasts(&mut self, past: u32) -> Option<SmallVec<[(Letters, u32); 2]>> {
        let mut parts: Parts<SmallVec<_>> =
            smallvec![(self.alphabet.sets[ANY as usize], SmallVec::new())];
        self.budget.spend(self.program.instructions.len() / 8)?;
        for (pc, &instruction) in self.program.instructions.iter().enumerate() {
            let Instruction::Read {
                direction: Direction::Backward,
                set,
                next,
                ..
            } = instruction
            else {
                continue;
            };
            let rest = self.branch(next, past)?;
            let succeeds = self.alphabet.sets[set as usize] & self.succeeds_before[rest as usize];
            self.budget.spend(parts.len())?;
            refine(&mut parts, succeeds, |reads| reads.push(pc as Pc));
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
pub(super) struct Automaton {
    branches: Vec<Branch>,
    /// Where each `Branch::Read` goes. The other branches have an edge without letters to each of their parts.
    next: Graph,
    succeeds_before: Vec<Letters>,
    may_succeed_at_end: Vec<bool>,
    start: u32,
    pub(super) letters: Letters,
}

/// A state of the look-ahead DFA: the letters that it can start with, and the future after them. The first is on a
/// shortest way to the end of the input.
type Future = SmallVec<[(Letters, u32); 2]>;

/// What decides which paths the matcher tries.
struct Pruning {
    /// The other branches take constant time, so it does not matter whether they are tried.
    leads_to_cycle: Vec<bool>,
    /// The bit of each branch that futures know about. The fewer, the fewer futures there are.
    bit_of: Vec<u32>,
    /// What succeeds in each future.
    succeeds: Vec<Bits>,
}

/// Whether the match succeeds in a state without reading more.
pub(super) struct Outcome {
    pub(super) succeeds_before: Letters,
    pub(super) may_succeed_before: Letters,
    pub(super) may_succeed_at_end: bool,
}

/// The paths of an automaton.
pub(super) struct Paths {
    pub(super) graph: Graph,
    pub(super) initial: Range<u32>,
    pub(super) letters: Letters,
    /// Of each state. Only for [`Automaton::all_paths`].
    pub(super) outcomes: Vec<Outcome>,
    /// The branch and the future of each state, and whether it is in a lookahead.
    states: Vec<(u32, u32, bool)>,
    futures: Vec<Future>,
    is_pruned: bool,
}

impl Paths {
    /// How the input has to end for the matcher to try the paths to `state`. If that is not known, how a match ends.
    pub(super) fn suffix(&self, state: u32, budget: &Budget) -> Option<Word> {
        if !self.is_pruned {
            let accept = self.states.iter().position(|it| it.0 == ACCEPT);
            return Some(
                accept
                    .and_then(|it| self.graph.path(&[state], it as u32, budget))
                    .unwrap_or_default(),
            );
        }
        let (mut word, mut future) = (Word::new(), self.states[state as usize].1);
        while future != 0 {
            let (on, next) = *self.futures[future as usize].first()?;
            word.push(on.first()?);
            future = next;
        }
        Some(word)
    }
}

impl Automaton {
    pub(super) fn new(
        program: &Program,
        alphabet: &Alphabet,
        budget: &Budget,
    ) -> Option<Automaton> {
        let letters = alphabet.sets[ANY as usize];
        let mut builder = Builder {
            program,
            alphabet,
            branches: Interner::new(),
            succeeds_before: Vec::with_capacity(program.instructions.len()),
            pasts: Interner::new(),
            known: Vec::new(),
            budget,
        };
        builder.add(Branch::Fail, Letters::NONE);
        builder.add(Branch::Accept, letters);
        let nothing = builder.pasts.intern(SmallVec::new());
        let start = builder.branch(program.start, nothing)?;
        let (mut reads, mut next_pasts) = (Graph::new(), Vec::new());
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
                    let on = on & alphabet.sets[set as usize];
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
    pub(super) fn all_paths(&self, budget: &Budget) -> Option<Paths> {
        self.paths(vec![smallvec![(self.letters, 0)]], None, budget)
    }

    /// Only the paths that the matcher gets to, because all before them fail, on inputs that consist of `letters`.
    pub(super) fn tried_paths(&self, letters: Letters, budget: &Budget) -> Option<Paths> {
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
            leads_to_cycle,
            bit_of: vec![UNKNOWN; self.branches.len()],
            succeeds: Vec::new(),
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
        letters: Letters,
        budget: &Budget,
    ) -> Option<Vec<Future>> {
        let (known, needed) = self.relevant(pruning);
        let cost = needed
            .iter()
            .map(|it| self.next.edges(*it).len())
            .sum::<usize>()
            / 4;
        // For each branch, the letters on which it succeeds if `rest` comes after them.
        let mut on = vec![Letters::NONE; self.branches.len()];
        // The letters, grouped by what succeeds on them.
        let mut before = |rest: &[u64]| {
            for &branch in &needed {
                on[branch as usize] = match self.branches[branch as usize] {
                    Branch::Fail => Letters::NONE,
                    Branch::Accept => letters,
                    Branch::Read { .. } => {
                        let edges = self
                            .next
                            .edges(branch)
                            .iter()
                            .filter(|it| has(rest, pruning.bit_of[it.to as usize]));
                        edges.fold(Letters::NONE, |all, it| all | it.on) & letters
                    }
                    Branch::Either(a, b) => on[a as usize] | on[b as usize],
                    Branch::Look { body, yes, no, .. } => {
                        on[body as usize].select(on[yes as usize], on[no as usize])
                    }
                };
            }
            let mut parts: Parts<Bits> = smallvec![(letters, smallvec![0; rest.len()])];
            for (bit, &branch) in known.iter().enumerate() {
                if !on[branch as usize].is_empty() {
                    budget.spend(1 + parts.len() / 4)?;
                    refine(&mut parts, on[branch as usize], |bits| insert(bits, bit));
                }
            }
            budget.spend(cost + parts.len() * (rest.len() + 4))?;
            Some(parts)
        };
        let mut sets = Interner::new();
        // At the end every read fails, as it does if nothing succeeds after it.
        sets.intern(before(&vec![0; known.len().div_ceil(64)])?.pop()?.1);
        let mut futures = vec![Future::new()];
        let mut current = 0;
        while let Some(rest) = sets.items.get(current as usize) {
            for (on, succeeds) in before(rest)? {
                let future = sets.intern(succeeds) as usize;
                futures.resize_with(sets.items.len(), Future::new);
                futures[future].push((on, current));
            }
            if futures.len() > MANY_FUTURES && self.branches.len() > MANY_BRANCHES {
                return None;
            }
            current += 1;
        }
        pruning.succeeds = sets.items;
        Some(futures)
    }

    fn paths(
        &self,
        futures: Vec<Future>,
        pruning: Option<&Pruning>,
        budget: &Budget,
    ) -> Option<Paths> {
        budget.spend(self.branches.len().saturating_mul(futures.len()) / 8)?;
        let initial = 0..futures.len() as u32;
        let mut states = Vec::with_capacity(self.branches.len());
        let mut numbers = vec![UNKNOWN; self.branches.len() * futures.len()];
        let mut number = |states: &mut Vec<_>, branch: u32, future: u32, reach| {
            let number = &mut numbers[future as usize * self.branches.len() + branch as usize];
            if *number == UNKNOWN {
                *number = states.len() as u32;
                states.push((
                    branch,
                    future,
                    reach == Reach::Lookahead && branch != ACCEPT,
                ));
            }
            *number
        };
        for future in initial.clone() {
            number(&mut states, self.start, future, Reach::Certain);
        }
        let mut graph = Graph::new();
        let matters = |branch: u32| pruning.is_none_or(|it| it.leads_to_cycle[branch as usize]);
        let mut pending: SmallVec<[(u32, Letters, Reach); 16]> = SmallVec::new();
        let mut tried: SmallVec<[Edge; 16]> = SmallVec::new();
        // From which state a branch was last visited, and before which letters once and twice.
        let mut visits = vec![(usize::MAX, Letters::NONE, Letters::NONE); self.branches.len()];
        let mut outcomes = Vec::with_capacity(if pruning.is_none() {
            self.branches.len()
        } else {
            0
        });
        while let Some(&(branch, future, is_in_lookahead)) = states.get(graph.len()) {
            let can_be = |branch: u32, success| {
                pruning.is_none_or(|it| {
                    has(&it.succeeds[future as usize], it.bit_of[branch as usize]) == success
                })
            };
            let future = &futures[future as usize];
            tried.clear();
            let mut outcome = Outcome {
                succeeds_before: Letters::NONE,
                may_succeed_before: Letters::NONE,
                may_succeed_at_end: self.may_succeed_at_end[branch as usize],
            };
            pending.push((
                branch,
                self.letters,
                if is_in_lookahead {
                    Reach::Lookahead
                } else {
                    Reach::Certain
                },
            ));
            while let Some((branch, on, reach)) = pending.pop() {
                budget.spend(1)?;
                if branch <= ACCEPT {
                    if branch == ACCEPT {
                        outcome.may_succeed_before = outcome.may_succeed_before | on;
                        if reach == Reach::Certain {
                            outcome.succeeds_before = outcome.succeeds_before | on;
                        }
                    }
                    continue;
                }
                let (state, once, twice) = &mut visits[branch as usize];
                if *state != graph.len() {
                    (*state, *once, *twice) = (graph.len(), Letters::NONE, Letters::NONE);
                }
                // There can be exponentially many ways to a branch. Two are as ambiguous as more.
                let on = on & !*twice;
                if on.is_empty() || !matters(branch) {
                    continue;
                }
                (*once, *twice) = (*once | on, *twice | (*once & on));
                match self.branches[branch as usize] {
                    Branch::Fail | Branch::Accept => {}
                    Branch::Read { .. } => {
                        for edge in self.next.edges(branch).iter().filter(|it| matters(it.to)) {
                            tried.push(Edge {
                                on: edge.on & on,
                                reach,
                                ..*edge
                            });
                        }
                    }
                    Branch::Either(first, second) => {
                        if matters(second) && can_be(first, false) {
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
                        let test = self.succeeds_before[body as usize];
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
            budget.spend((tried.len() + 1) * future.len() / 4)?;
            for &(on, future) in future {
                for edge in &tried {
                    let on = on & edge.on;
                    if !on.is_empty() {
                        budget.spend(2)?;
                        graph.push(Edge {
                            on,
                            to: number(&mut states, edge.to, future, edge.reach),
                            future,
                            ..*edge
                        });
                    }
                }
            }
            if pruning.is_none() {
                outcomes.push(outcome);
            }
            graph.finish_state();
        }
        Some(Paths {
            letters: self.letters,
            outcomes,
            graph,
            initial,
            states,
            futures,
            is_pruned: pruning.is_some(),
        })
    }
}
