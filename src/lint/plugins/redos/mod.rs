//! How long a backtracking matcher can take for a regular expression. The method is that of
//! https://github.com/makenowjust-labs/recheck (Copyright TSUYUSATO "MakeNowJust" Kitsune, MIT License).
//!
//! The time is the number of paths that the matcher tries. The cheapest question comes first:
//!
//! 1. Does the syntax show that it is linear? ([`shortcut`])
//! 2. Is it fast enough even if the matcher tries every path? ([`Automaton::all_paths`], [`ambiguity`])
//! 3. Does the whole match fail on the slowest input of 2, or can the paths that multiply not fail at all? ([`failing`])
//! 4. What about the paths that it does try? It stops at the first success, so `(a|a)*` is linear and `(a|a)*$` is not
//!    ([`Automaton::tried_paths`]; Sugiyama and Minamide, 2014). If the automaton is exact, so is the answer.
//! 5. If not, inputs that are slow for the automata are tried on the real pattern ([`measure`]).
//!
//! recheck has a genetic search for 5, and timeouts. A linter has to say the same on every machine, so here the inputs
//! are a fixed list, and the limit is a [`Budget`] of work.

mod alphabet;
mod ambiguity;
mod automaton;
mod cache;
mod failing;
mod graph;
mod interner;
mod machine;
mod measure;
mod pattern;
mod program;
mod shortcut;

use alphabet::{Letters, WIDE, Word};
use ambiguity::{Ambiguity, Counted, Wanted, Witness};
use automaton::{Automaton, Paths};
use bun_core::strings;
use bun_lint::regex::{Mode, Options, parse_flags, parse_pattern};
use interner::Interner;
use measure::{Matcher, Runs};
use pattern::Pattern;
use program::{Model, NOWHERE, Program};
use std::borrow::Cow;
use std::cell::{Cell, RefCell};
use std::ops::Range;

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Complexity {
    Polynomial(u32),
    Exponential,
}

pub(crate) const LINEAR: Complexity = Complexity::Polynomial(1);

/// A part of an input, in code points.
#[derive(Clone)]
pub(crate) enum Part {
    Once(Vec<u32>),
    Repeated(Vec<u32>),
}

#[derive(Clone)]
pub(crate) struct Attack {
    /// The pattern is at least this slow.
    pub(crate) complexity: Complexity,
    pub(crate) input: Vec<Part>,
    /// Where the two loops that compete for the input are in the pattern. `None`: the search for the start of the match.
    pub(crate) loops: [Option<Range<u32>>; 2],
}

#[derive(Clone)]
pub(crate) enum Verdict {
    /// Also for an invalid pattern, which never runs.
    Safe,
    Vulnerable(Attack),
    Unknown,
}

/// How much work a stage may still do. A unit is about one edge of a graph, so this bounds the memory too.
struct Budget(Cell<usize>);

impl Budget {
    /// A few milliseconds.
    const FULL: usize = 400_000;

    fn new() -> Budget {
        Budget(Cell::new(Budget::FULL))
    }

    fn small() -> Budget {
        Budget(Cell::new(Budget::FULL / 8))
    }

    fn left(&self) -> usize {
        self.0.get()
    }

    fn spend(&self, work: usize) -> Option<()> {
        let left = self.0.get().checked_sub(work);
        self.0.set(left.unwrap_or(0));
        left.map(drop)
    }
}

/// Whether one search with `new RegExp(source, flags)` can be slower than `allowed`.
pub(crate) fn check(source: &[u8], flags: &[u8], allowed: Complexity) -> Cow<'static, Verdict> {
    if !may_repeat(source) {
        return Cow::Owned(Verdict::Safe);
    }
    cache::get_or_insert_with(source, flags, allowed, || analyze(source, flags, allowed))
}

/// Whether there is a `*`, `+` or `{` that is neither escaped nor in a class. A nested class only ends one too early.
fn may_repeat(source: &[u8]) -> bool {
    if strings::index_of_any(source, b"*+{").is_none() {
        return false;
    }
    let (mut bytes, mut is_in_class) = (source.iter(), false);
    while let Some(byte) = bytes.next() {
        match byte {
            b'\\' => _ = bytes.next(),
            b'[' => is_in_class = true,
            b']' => is_in_class = false,
            b'*' | b'+' | b'{' if !is_in_class => return true,
            _ => {}
        }
    }
    false
}

fn analyze(source: &[u8], flags: &[u8], allowed: Complexity) -> Verdict {
    let Ok(flags) = parse_flags(flags, Options::default()) else {
        return Verdict::Safe;
    };
    let mode = Mode {
        unicode: flags.unicode,
        unicode_sets: flags.unicode_sets,
    };
    let Ok(ast) = parse_pattern(source, mode, Options::default()) else {
        return Verdict::Safe;
    };
    if shortcut::is_linear(&ast, flags) {
        return Verdict::Safe;
    }
    let Some(pattern) = Pattern::new(&ast, flags, &Budget::new()) else {
        return Verdict::Unknown;
    };
    let mut analysis = Analysis {
        pattern: &pattern,
        allowed,
        runs: &RefCell::default(),
        worst: None,
    };
    let is_safe = if pattern.alphabet.characters.len() <= u64::BITS as usize {
        analysis.run::<1>()
    } else {
        analysis.run::<WIDE>()
    };
    match analysis.worst.map(|it| attack(&pattern, it)) {
        Some(attack) if (mode.unicode || mode.unicode_sets) && has_both_surrogates(&attack) => {
            Verdict::Unknown
        }
        Some(attack) => Verdict::Vulnerable(attack),
        None if is_safe == Some(true) => Verdict::Safe,
        None => Verdict::Unknown,
    }
}

/// The automata take them for two characters even next to each other, where they are one code point.
fn has_both_surrogates(attack: &Attack) -> bool {
    [0xD800..0xDC00, 0xDC00..0xE000].iter().all(|half| {
        attack
            .input
            .iter()
            .any(|(Part::Once(text) | Part::Repeated(text))| {
                text.iter().any(|it| half.contains(it))
            })
    })
}

fn attack(pattern: &Pattern, witness: Witness) -> Attack {
    let text = |word: &[u8]| -> Vec<u32> {
        word.iter()
            .map(|it| pattern.alphabet.characters[usize::from(*it)])
            .collect()
    };
    let mut input = Vec::new();
    for (prefix, pump) in witness.pumps {
        let (mut prefix, pump) = (text(&prefix), text(&pump));
        // With a backreference it can matter that two runs have the same length.
        if pattern.groups.is_empty() {
            while prefix.ends_with(&pump) {
                prefix.truncate(prefix.len() - pump.len());
            }
            if prefix.is_empty()
                && matches!(input.last(), Some(Part::Repeated(last)) if *last == pump)
            {
                continue;
            }
        }
        input.extend([Part::Once(prefix), Part::Repeated(pump)]);
    }
    input.push(Part::Once(text(&witness.suffix)));
    input.retain(|it| !matches!(it, Part::Once(text) if text.is_empty()));
    let loops = witness
        .places
        .map(|it| pattern.places.get(it as usize).cloned());
    Attack {
        complexity: witness.complexity,
        input,
        loops,
    }
}

/// What is known about one [`Model`] of the pattern.
struct Study {
    program: Program,
    /// The pattern is no slower than this.
    bound: Complexity,
}

struct Analysis<'a> {
    pattern: &'a Pattern,
    allowed: Complexity,
    runs: &'a RefCell<Runs>,
    /// The worst that is known to happen, if that is more than allowed.
    worst: Option<Witness>,
}

/// How many witnesses of one automaton are measured, and with how many letters at either end.
const MAX_SEEDS: usize = 12;
const MAX_LETTERS: usize = 8;

impl Analysis<'_> {
    fn to_beat(&self) -> Complexity {
        self.worst.as_ref().map_or(self.allowed, |it| it.complexity)
    }

    /// Once there is something to report, a higher degree is worth less work.
    fn budget(&self, goal: Complexity) -> Budget {
        if self.worst.is_some() && goal != Complexity::Exponential {
            Budget::small()
        } else {
            Budget::new()
        }
    }

    fn record(&mut self, witness: Witness) {
        if witness.complexity > self.to_beat() {
            self.worst = Some(witness);
        }
    }

    /// Whether the pattern is certain not to grow faster than `to_beat()`.
    fn run<const N: usize>(&mut self) -> Option<bool> {
        let looped = self.study::<N>(Model::Looped)?;
        let is_open = looped.program.differences.in_counts && looped.bound > self.to_beat();
        let unrolled = if is_open {
            self.study::<N>(Model::Unrolled)
        } else {
            None
        };
        let bound = unrolled
            .as_ref()
            .map_or(looped.bound, |it| it.bound.min(looped.bound));
        // Counts make `(a|a){40}` constant, but the constant is 2^40.
        let highest = if looped.bound > Complexity::Polynomial(measure::MAX_DEGREE) {
            looped.bound
        } else {
            bound
        };
        let looks_behind = looped.program.differences.in_lookbehinds;
        let flat = if looks_behind {
            self.study::<N>(Model::Flat)
        } else {
            None
        };
        let mut is_complete = true;
        for (study, goal) in [(Some(looped), highest), (unrolled, bound), (flat, bound)] {
            if goal > self.to_beat()
                && let Some(study) = study
            {
                is_complete &= self
                    .guess::<N>(study.program, goal, bound, looks_behind)
                    .is_some();
            }
        }
        Some(is_complete && bound <= self.to_beat())
    }

    /// Measures the witnesses of `program`. `None`: out of budget.
    fn guess<const N: usize>(
        &mut self,
        mut program: Program,
        goal: Complexity,
        bound: Complexity,
        looks_behind: bool,
    ) -> Option<()> {
        let budget = &Budget::new();
        program.assume_sure();
        let automaton = Automaton::<N>::new(&program, &self.pattern.alphabet, budget)?;
        let measured = self.measure(&automaton.all_paths(budget)?, goal, bound, looks_behind);
        // For an exact automaton, `study` has already run out of budget on these paths.
        if goal > self.to_beat()
            && program.differences.any()
            && let Some(tried) = automaton.tried_paths(automaton.letters, &self.budget(goal))
        {
            self.measure(&tried, goal, bound, looks_behind);
        }
        measured
    }

    fn study<const N: usize>(&mut self, model: Model) -> Option<Study> {
        let budget = &Budget::new();
        let program = Program::new(self.pattern, model, budget)?;
        let mut bound = Complexity::Exponential;
        if model == Model::Flat || program.differences.in_lookbehinds {
            return Some(Study { program, bound });
        }
        let automaton = Automaton::<N>::new(&program, &self.pattern.alphabet, budget)?;
        let paths = automaton.all_paths(budget)?;
        let letter_count = self.pattern.alphabet.characters.len();
        let mut suspects = Vec::new();
        for (counted, budget) in [(Counted::Any, budget), (Counted::Failing, &Budget::small())] {
            let ambiguity = Ambiguity::new(&paths, Wanted::Worst, counted, budget);
            bound = ambiguity.complexity().map_or(bound, |it| it.min(bound));
            if bound > self.to_beat()
                && let Some(witness) = ambiguity.witnesses(&Budget::new()).next()
            {
                // With `Failing`, an exponential witness can stand for a chain of unknown length.
                if (counted == Counted::Any || witness.complexity != Complexity::Exponential)
                    && witness.complexity == bound
                    && let Some(suffix) =
                        failing::confirm(&paths, &witness, letter_count, &Budget::new())
                {
                    self.record(Witness {
                        suffix,
                        ..witness.clone()
                    });
                }
                suspects.push(witness);
            }
            if bound <= self.to_beat() {
                return Some(Study { program, bound });
            }
        }
        if !program.differences.any() {
            bound = self.decide(&automaton, &suspects, bound);
        }
        Some(Study { program, bound })
    }

    /// Lowers `bound` to the complexity, if the budget is enough. `automaton` is exact.
    fn decide<const N: usize>(
        &mut self,
        automaton: &Automaton<N>,
        suspects: &[Witness],
        mut bound: Complexity,
    ) -> Complexity {
        // The look-ahead DFA is far smaller over a few letters, and the bound is usually reached with those of a witness.
        let [best, spare] = [suspects.last(), suspects.first()]
            .map(|it| Some(self.letters_to_try(it?)).filter(|it| *it != automaton.letters));
        let mut is_too_large = false;
        for letters in [
            best,
            Some(automaton.letters),
            spare.filter(|_| spare != best),
        ]
        .into_iter()
        .flatten()
        {
            let is_all = letters == automaton.letters;
            // If a few letters make too many paths, so do all.
            if bound <= self.to_beat() || is_all && is_too_large {
                continue;
            }
            let budget = &if is_all {
                self.budget(bound)
            } else {
                Budget::new()
            };
            let Some(paths) = automaton.tried_paths(letters, budget) else {
                is_too_large = true;
                continue;
            };
            let ambiguity = Ambiguity::new(&paths, Wanted::Worst, Counted::Any, budget);
            if let Some(witness) = ambiguity.witnesses(&Budget::new()).next() {
                self.record(witness);
            }
            if is_all {
                bound = ambiguity.complexity().unwrap_or(bound);
            }
        }
        bound
    }

    fn letters_to_try<const N: usize>(&self, witness: &Witness) -> Letters<N> {
        let mut letters = Letters::NONE;
        let used = witness
            .pumps
            .iter()
            .flat_map(|(prefix, pump)| prefix.iter().chain(pump));
        for &letter in self
            .pattern
            .alphabet
            .rarest_first()
            .iter()
            .take(2)
            .chain(used)
        {
            letters.insert(letter);
        }
        letters
    }

    /// Tries the witnesses of `paths` and variations of them, until one is as slow as `goal`.
    fn measure<const N: usize>(
        &mut self,
        paths: &Paths<N>,
        goal: Complexity,
        bound: Complexity,
        looks_behind: bool,
    ) -> Option<()> {
        let mut seeds: Vec<Witness> = Vec::new();
        for seed in Ambiguity::new(paths, Wanted::All, Counted::Any, &self.budget(goal))
            .witnesses(&Budget::new())
            .take(MAX_SEEDS * 4)
        {
            if !seeds
                .iter()
                .any(|it| it.pumps == seed.pumps && it.suffix == seed.suffix)
            {
                seeds.push(seed);
            }
            if seeds.len() == MAX_SEEDS {
                break;
            }
        }
        let budget = &self.budget(goal);
        let mut matcher = Matcher::new(self.pattern, self.runs, budget)?;
        let letters = self.pattern.alphabet.rarest_first();
        let mut ends = vec![Word::new()];
        ends.extend(letters.iter().take(MAX_LETTERS).map(|it| vec![*it]));
        // `.+\s*$` only fails on a line break with something after it.
        if let [a, b, ..] = letters[..] {
            ends.extend([vec![a, b], vec![b, a]]);
        }
        let with_suffix = ends.iter().flat_map(|end| {
            seeds.iter().map(|it| Witness {
                suffix: end.clone(),
                ..it.clone()
            })
        });
        let with_prefix = ends.iter().flat_map(|end| {
            seeds.iter().cloned().map(|mut it| {
                if looks_behind {
                    // A lookbehind fails on what is before the pump.
                    it.pumps[0].0.clone_from(end);
                } else {
                    // Without a prefix, a group captures the pump, so a backreference matches it.
                    it.pumps[0].0.clear();
                    it.suffix.clone_from(end);
                }
                it
            })
        });
        let with_pump = ends[1..].iter().filter_map(|pump| {
            let suffix = ends[1..].iter().find(|it| *it != pump)?.clone();
            Some(Witness {
                pumps: vec![(Word::new(), pump.clone())],
                suffix,
                places: [NOWHERE; 2],
                ..*seeds.first()?
            })
        });
        for mut witness in seeds
            .iter()
            .cloned()
            .chain(with_suffix)
            .chain(with_prefix)
            .chain(with_pump)
        {
            if goal <= self.to_beat() {
                break;
            }
            if looks_behind || witness.complexity > self.to_beat() {
                witness.complexity = matcher.growth(&witness, bound)?.min(goal);
                self.record(witness);
            }
        }
        Some(())
    }
}
