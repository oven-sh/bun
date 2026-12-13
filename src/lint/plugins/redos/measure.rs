//! Counts the steps of a backtracking matcher without taking them all: what a choice costs at a position is remembered
//! (Davis, Servant and Lee, 2021).

use super::alphabet::{Letter, Word};
use super::ambiguity::Witness;
use super::pattern::{Direction, Pattern};
use super::program::{Instruction, Model, Pc, Program};
use super::{Budget, Complexity, Interner, LINEAR};
use rustc_hash::FxHashMap;
use smallvec::{SmallVec, smallvec};

/// recheck's `attackLimit`: seconds of matching.
const TOO_MANY_STEPS: u64 = 1_500_000_000;
/// Repeat counts differ by multiples of this, so that loops over 2, 3, 4 or 6 pumps are in the same phase at each.
const STRIDE: usize = 12;
/// Steps that double with each pump are too many after this many pumps.
const DOUBLINGS: usize = 32;
/// recheck's `maxDegree`. What is steeper takes too many steps on a short input.
pub(super) const MAX_DEGREE: u32 = 4;
const UNSET: u32 = u32::MAX;

#[derive(Copy, Clone, PartialEq, Eq, Hash)]
struct Thread {
    pc: Pc,
    at: u32,
    captures: u32,
    /// See [`Instruction::Leave`].
    is_empty: bool,
}

/// What to do with the result of a thread.
enum Frame {
    OrElse(Thread),
    Look { thread: Thread, yes: Pc, no: Pc },
    Remember { thread: Thread, steps_before: u64 },
}

pub(super) struct Matcher<'a> {
    pattern: &'a Pattern,
    program: Program,
    width: usize,
    /// The steps from a thread on, and the captures if it succeeds.
    known: FxHashMap<Thread, (u64, Option<u32>)>,
    stack: Vec<Frame>,
    budget: &'a Budget,
}

impl<'a> Matcher<'a> {
    pub(super) fn new(pattern: &'a Pattern, budget: &'a Budget) -> Option<Matcher<'a>> {
        Some(Matcher {
            pattern,
            program: Program::new(pattern, Model::Real, budget)?,
            width: pattern.width() as usize,
            known: FxHashMap::default(),
            stack: Vec::new(),
            budget,
        })
    }

    /// How the steps grow with the repetitions of the pumps, if that is at most `bound`. `None`: out of budget.
    pub(super) fn growth(&mut self, witness: &Witness, bound: Complexity) -> Option<Complexity> {
        if witness.complexity > Complexity::Polynomial(MAX_DEGREE)
            && let Some(complexity) = self.explosion(witness)?
        {
            return Some(complexity);
        }
        let [a, b, c] = [
            self.steps(witness, 4)?,
            self.steps(witness, 10)?,
            self.steps(witness, 16)?,
        ];
        if a + c <= 2 * b {
            return Some(LINEAR);
        }
        // `\d{1,50}x` looks quadratic until the input is longer than 50.
        let shortest = witness.pumps.iter().map(|it| it.1.len()).min()?;
        let first = self.width / shortest + 1;
        // The samples span two turns of the longest loop.
        let stride = first.div_ceil(2).next_multiple_of(STRIDE);
        let mut samples = Vec::new();
        let mut complexity = LINEAR;
        for degree in (2..=MAX_DEGREE).take_while(|it| Complexity::Polynomial(*it) <= bound) {
            while samples.len() < degree as usize + 3 {
                let Some(steps) = self.steps(witness, first + stride * samples.len()) else {
                    return Some(complexity);
                };
                samples.push(i128::from(steps));
            }
            let mut differences = samples.clone();
            for _ in 0..degree {
                differences = differences
                    .iter()
                    .zip(&differences[1..])
                    .map(|(a, b)| b - a)
                    .collect();
            }
            // The differences of a polynomial's own order are constant. Those of a lower order rise.
            let [a, b, c] = differences[..] else { break };
            if a <= 0 || b * 4 < a * 3 || c * 4 < b * 3 {
                break;
            }
            complexity = Complexity::Polynomial(degree);
            if c * 4 <= a * 5 {
                break;
            }
        }
        Some(complexity)
    }

    /// How steep the growth is if a short input takes too many steps, even if a count ends the growth later.
    fn explosion(&mut self, witness: &Witness) -> Option<Option<Complexity>> {
        let mut before = self.steps(witness, 4)?;
        for count in [8, 16, 32, 64, 128, 256] {
            let steps = self.steps(witness, count)?;
            let degree = (steps / before).max(1).ilog2();
            if steps >= TOO_MANY_STEPS {
                let is_exponential = witness.complexity == Complexity::Exponential
                    && (count <= DOUBLINGS || degree > 2 * MAX_DEGREE);
                return Some(Some(if is_exponential {
                    Complexity::Exponential
                } else {
                    Complexity::Polynomial(degree.max(2))
                }));
            }
            if degree == 0 || count >= DOUBLINGS && degree < MAX_DEGREE {
                break;
            }
            before = steps;
        }
        Some(None)
    }

    fn steps(&mut self, witness: &Witness, count: usize) -> Option<u64> {
        let mut input = Word::new();
        for (prefix, pump) in &witness.pumps {
            self.budget
                .spend(prefix.len() + pump.len().saturating_mul(count))?;
            input.extend_from_slice(prefix);
            input.extend(pump.iter().cycle().take(pump.len() * count));
        }
        input.extend_from_slice(&witness.suffix);
        self.run(&input)
    }

    /// At least 1. It stops counting far above [`TOO_MANY_STEPS`].
    fn run(&mut self, input: &[Letter]) -> Option<u64> {
        self.known.clear();
        self.stack.clear();
        let mut captures: Interner<SmallVec<[u32; 8]>> = Interner::new();
        let unset = captures.intern(smallvec![UNSET; self.pattern.groups.len() * 2]);
        let mut thread = Thread {
            pc: self.program.start,
            at: 0,
            captures: unset,
            is_empty: false,
        };
        // Threads that captured the same text in different places go on alike.
        let mut first_capture = FxHashMap::default();
        let mut steps = 0u64;
        // The next `length` letters, and the position after them.
        let take = |at: u32, length: u32, direction| {
            let to = match direction {
                Direction::Forward => at + length,
                Direction::Backward => at.checked_sub(length)?,
            };
            Some((input.get(at.min(to) as usize..at.max(to) as usize)?, to))
        };
        while steps < TOO_MANY_STEPS * TOO_MANY_STEPS {
            let result = loop {
                self.budget.spend(1)?;
                steps += 1;
                let mut write = |slots: std::ops::Range<u32>, value| {
                    let mut all = SmallVec::from_slice(&captures.items[thread.captures as usize]);
                    self.budget.spend(all.len())?;
                    all[slots.start as usize..slots.end as usize].fill(value);
                    let group = slots.start as usize & !1;
                    if let Some(text) = input.get(all[group] as usize..all[group + 1] as usize) {
                        self.budget.spend(text.len() / 32)?;
                        (all[group], all[group + 1]) = *first_capture
                            .entry(text)
                            .or_insert_with(|| (all[group], all[group + 1]));
                    }
                    Some(captures.intern(all))
                };
                thread = match self.program.instructions[thread.pc as usize] {
                    Instruction::Fail => break None,
                    Instruction::Accept => break Some(thread.captures),
                    Instruction::Read {
                        direction,
                        set,
                        next,
                        ..
                    } => match take(thread.at, 1, direction) {
                        Some((&[letter], at))
                            if self.pattern.alphabet.sets[set as usize].has(letter) =>
                        {
                            Thread {
                                pc: next,
                                at,
                                is_empty: false,
                                ..thread
                            }
                        }
                        _ => break None,
                    },
                    Instruction::Split(first, second) => {
                        if let Some(&(more, result)) = self.known.get(&thread) {
                            steps += more;
                            break result;
                        }
                        self.stack.push(Frame::Remember {
                            thread,
                            steps_before: steps,
                        });
                        self.stack.push(Frame::OrElse(Thread {
                            pc: second,
                            ..thread
                        }));
                        Thread {
                            pc: first,
                            ..thread
                        }
                    }
                    Instruction::Look { body, yes, no, .. } => {
                        self.stack.push(Frame::Look { thread, yes, no });
                        Thread {
                            pc: body,
                            is_empty: false,
                            ..thread
                        }
                    }
                    Instruction::Enter(pc) => Thread {
                        pc,
                        is_empty: true,
                        ..thread
                    },
                    Instruction::Leave(_) if thread.is_empty => break None,
                    Instruction::Leave(pc) | Instruction::Unsure(pc) => Thread { pc, ..thread },
                    Instruction::Save { slot, next } => Thread {
                        pc: next,
                        captures: write(slot..slot + 1, thread.at)?,
                        ..thread
                    },
                    Instruction::Clear { group, next } => Thread {
                        pc: next,
                        captures: write(group * 2..group * 2 + 2, UNSET)?,
                        ..thread
                    },
                    Instruction::Reference {
                        direction,
                        group,
                        next,
                    } => {
                        let slots = &captures.items[thread.captures as usize][group as usize * 2..];
                        let captured = input
                            .get(slots[0] as usize..slots[1] as usize)
                            .unwrap_or_default();
                        let Some((text, at)) = take(thread.at, captured.len() as u32, direction)
                        else {
                            break None;
                        };
                        let same = text
                            .iter()
                            .zip(captured)
                            .take_while(|(a, b)| a == b)
                            .count();
                        self.budget.spend(same / 8)?;
                        steps += same as u64;
                        if same < captured.len() {
                            break None;
                        }
                        Thread {
                            pc: next,
                            at,
                            is_empty: thread.is_empty && same == 0,
                            ..thread
                        }
                    }
                };
            };
            thread = loop {
                match (self.stack.pop(), result) {
                    (None, _) => return Some(steps),
                    (Some(Frame::OrElse(other)), None) => break other,
                    (Some(Frame::OrElse(_)), Some(_)) => {}
                    (Some(Frame::Look { thread, yes, .. }), Some(captures)) => {
                        break Thread {
                            pc: yes,
                            captures,
                            ..thread
                        };
                    }
                    (Some(Frame::Look { thread, no, .. }), None) => {
                        break Thread { pc: no, ..thread };
                    }
                    (
                        Some(Frame::Remember {
                            thread,
                            steps_before,
                        }),
                        _,
                    ) => {
                        self.known.insert(thread, (steps - steps_before, result));
                    }
                }
            };
        }
        Some(steps)
    }
}
