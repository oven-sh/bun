//! How the steps of the real pattern grow on the input of a witness.

use super::alphabet::Word;
use super::ambiguity::Witness;
use super::machine::{Machine, Run};
use super::pattern::Pattern;
use super::program::{Model, Program};
use super::{Budget, Complexity, LINEAR};
use rustc_hash::FxHashMap;
use std::cell::RefCell;

/// recheck's `attackLimit`: seconds of matching.
const TOO_MANY_STEPS: u64 = 1_500_000_000;
const MAX_STEPS: u64 = TOO_MANY_STEPS * TOO_MANY_STEPS;
/// Repeat counts differ by multiples of this, so that loops over 2, 3, 4 or 6 pumps are in the same phase at each.
const STRIDE: usize = 12;
/// Steps that double with each pump are too many after this many pumps.
const DOUBLINGS: usize = 32;
/// recheck's `maxDegree`. What is steeper takes too many steps on a short input.
pub(super) const MAX_DEGREE: u32 = 4;

/// The runs of a pattern, by their input without its last letter. The work is spent again each time, so this has no
/// effect on a verdict.
pub(super) type Runs = FxHashMap<Word, Vec<Run>>;

pub(super) struct Matcher<'a> {
    machine: Machine<'a>,
    width: usize,
    runs: &'a RefCell<Runs>,
    budget: &'a Budget,
}

impl<'a> Matcher<'a> {
    pub(super) fn new(
        pattern: &'a Pattern,
        runs: &'a RefCell<Runs>,
        budget: &'a Budget,
    ) -> Option<Matcher<'a>> {
        Some(Matcher {
            machine: Machine::new(pattern, &Program::new(pattern, Model::Real, budget)?),
            width: pattern.width() as usize,
            runs,
            budget,
        })
    }

    /// How the steps grow with the repetitions of the pumps, if that is at most `bound`. `None`: out of budget.
    pub(super) fn growth(&mut self, witness: &Witness, bound: Complexity) -> Option<Complexity> {
        if let Some(complexity) = self.explosion(witness)? {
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
    pub(super) fn explosion(&mut self, witness: &Witness) -> Option<Option<Complexity>> {
        if witness.complexity <= Complexity::Polynomial(MAX_DEGREE) {
            return Some(None);
        }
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
                    // A limit in the pattern can flatten the last doubling, but the steps exceed `count` cubed.
                    Complexity::Polynomial(degree.max(3))
                }));
            }
            if degree == 0 || count >= DOUBLINGS && degree < MAX_DEGREE {
                break;
            }
            before = steps;
        }
        Some(None)
    }

    /// A number of repetitions that explodes: one that fits in a length `limit`, or that exceeds a count `limit`.
    pub(super) fn explosion_near(
        &mut self,
        witness: &Witness,
        limit: usize,
    ) -> Option<Option<usize>> {
        let (prefix, pump) = witness.pumps.first()?;
        let fitting =
            |length: usize| length.saturating_sub(prefix.len() + witness.suffix.len()) / pump.len();
        for count in [fitting(limit), fitting(limit - 1), limit + 1] {
            // About the steps of `2 * MAX_DEGREE` loops in a row. A long input is slow with fewer too.
            let polynomial = ((count * pump.len()) as u64 / 4).saturating_pow(2 * MAX_DEGREE);
            if count > 0
                && self.steps(witness, count)? >= polynomial.clamp(TOO_MANY_STEPS, MAX_STEPS)
            {
                return Some(Some(count));
            }
        }
        Some(None)
    }

    /// At least 1. It stops counting at [`MAX_STEPS`].
    fn steps(&mut self, witness: &Witness, count: usize) -> Option<u64> {
        let mut input = Word::new();
        for (prefix, pump) in &witness.pumps {
            let length = prefix.len() + pump.len().saturating_mul(count);
            self.budget.spend(length)?;
            input.reserve(length + witness.suffix.len());
            input.extend_from_slice(prefix);
            input.extend_from_slice(&pump.repeat(count));
        }
        input.extend_from_slice(&witness.suffix);
        let (&last, rest) = input.split_last()?;
        let mut runs = self.runs.borrow_mut();
        if let Some(run) = runs
            .get(rest)
            .and_then(|it| it.iter().find(|it| it.last_letters.has(last)))
        {
            self.budget.spend(run.work)?;
            return Some(run.steps);
        }
        let run = self.machine.run(&input, MAX_STEPS, self.budget)?;
        input.pop();
        runs.entry(input).or_default().push(run);
        Some(run.steps)
    }
}
