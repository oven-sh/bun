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
//! 5. If not, does 3 hold for just the paths that are exact? ([`Paths::certain`])
//! 6. If it can be slower than that, inputs that are slow for the automata are tried on the real pattern ([`measure`]).
//!
//! recheck has a genetic search for 6, and timeouts. A linter has to say the same on every machine, so here the inputs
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
use failing::Source;
use interner::Interner;
use measure::{Matcher, Runs};
use pattern::{Pattern, UNBOUNDED_FROM};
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
    /// How often to repeat, if that has to suit a count in the pattern.
    pub(crate) count: Option<usize>,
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

impl Verdict {
    pub(crate) fn is_worse_than(&self, other: &Verdict) -> bool {
        match (self, other) {
            (Verdict::Vulnerable(a), Verdict::Vulnerable(b)) => a.complexity > b.complexity,
            (Verdict::Vulnerable(_), _) | (Verdict::Unknown, Verdict::Safe) => true,
            (Verdict::Unknown | Verdict::Safe, _) => false,
        }
    }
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

    fn times(factor: usize) -> Budget {
        Budget(Cell::new(Budget::FULL * factor))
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
    /// The parser has no budget, and a short constant expression can make a string of any length.
    const MAX_LENGTH: usize = 1 << 20;
    let Ok(flags) = parse_flags(flags, Options::default()) else {
        return Verdict::Safe;
    };
    if source.len() > MAX_LENGTH {
        return Verdict::Unknown;
    }
    let mode = Mode {
        unicode: flags.unicode,
        unicode_sets: flags.unicode_sets,
    };
    let ast = match parse_pattern(source, mode, Options::default()) {
        Ok(ast) => ast,
        Err(error) if error.is_too_large() => return Verdict::Unknown,
        Err(_) => return Verdict::Safe,
    };
    if shortcut::is_linear(&ast, flags) {
        return Verdict::Safe;
    }
    let Some(pattern) = Pattern::new(&ast, flags, &Budget::new()) else {
        return Verdict::Unknown;
    };
    let mut analysis = Analysis {
        pattern: &pattern,
        reads_code_points: mode.unicode || mode.unicode_sets,
        allowed,
        runs: &RefCell::default(),
        ceiling: Complexity::Exponential,
        worst: None,
        proved: None,
        doubted: LINEAR,
    };
    let is_safe = if pattern.alphabet.characters.len() <= u64::BITS as usize {
        analysis.run::<1>()
    } else {
        analysis.run::<WIDE>()
    };
    match analysis.worst.map(|it| attack(&pattern, it)) {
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
    let (mut input, mut count) = (Vec::new(), witness.count);
    for (prefix, pump) in witness.pumps {
        let (mut prefix, pump) = (text(&prefix), text(&pump));
        // With a backreference it can matter that two runs have the same length.
        if pattern.groups.is_empty() {
            while prefix.ends_with(&pump) {
                prefix.truncate(prefix.len() - pump.len());
                count = count.map(|it| it + 1);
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
        count,
        loops,
    }
}

/// Only for leaving out a search that cannot find anything. To steer one by it would change which inputs are tried.
fn upper_bound<const N: usize>(paths: &Paths<N>, counted: Counted) -> Complexity {
    Ambiguity::new(paths, Wanted::Worst, counted, &Budget::small())
        .complexity()
        .unwrap_or(Complexity::Exponential)
}

/// What is known about one [`Model`] of the pattern.
struct Study {
    program: Program,
    /// The pattern is no slower than this.
    bound: Complexity,
    /// A witness can be steep enough for [`Matcher::explosion`].
    can_explode: bool,
}

struct Analysis<'a> {
    pattern: &'a Pattern,
    reads_code_points: bool,
    allowed: Complexity,
    runs: &'a RefCell<Runs>,
    /// No input that can be measured is slower than this.
    ceiling: Complexity,
    /// The worst that is known to happen, if that is more than allowed.
    worst: Option<Witness>,
    /// From [`Analysis::prove`], and not recorded yet.
    proved: Option<Witness>,
    /// The worst on an input that may not exist as a string.
    doubted: Complexity,
}

/// How many witnesses of one automaton are measured, and with how many letters at either end.
const MAX_SEEDS: usize = 12;
const MAX_LETTERS: usize = 8;

impl Analysis<'_> {
    fn to_beat(&self) -> Complexity {
        self.worst.as_ref().map_or(self.allowed, |it| it.complexity)
    }

    fn is_worth_measuring(&self, goal: Complexity) -> bool {
        goal.min(self.ceiling) > self.to_beat()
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
        if witness.complexity <= self.to_beat() {
            return;
        }
        if self.reads_code_points && has_both_surrogates(&attack(self.pattern, witness.clone())) {
            self.doubted = self.doubted.max(witness.complexity);
        } else {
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
        // A ceiling says nothing about such constants.
        if highest > self.to_beat()
            && !looped.can_explode
            && self.pattern.delimiters.iter().any(Option::is_some)
            && let Some(ceiling) = self.ceiling::<N>()
        {
            self.ceiling = ceiling;
        }
        let differences = looped.program.differences;
        let looks_behind = differences.in_lookbehinds;
        let flat = if looks_behind {
            self.study::<N>(Model::Flat)
        } else {
            None
        };
        let mut is_complete = true;
        for (study, goal) in [(Some(looped), highest), (unrolled, bound), (flat, bound)] {
            if self.is_worth_measuring(goal)
                && let Some(study) = study
            {
                is_complete &= self
                    .guess::<N>(study.program, goal, bound, looks_behind)
                    .is_some();
            }
        }
        if differences.in_least_counts
            && highest > Complexity::Polynomial(measure::MAX_DEGREE)
            && self.is_worth_measuring(highest)
            && let Some(padded) = Program::new(self.pattern, Model::Padded, &Budget::new())
        {
            self.guess::<N>(padded, highest, bound, looks_behind);
        }
        if bound == Complexity::Exponential && bound > self.to_beat() {
            self.exceed_lost_limits::<N>();
        }
        // These come last, since a report leaves less budget for a higher degree.
        if self.is_worth_measuring(bound) {
            if looks_behind {
                self.repeat_tails::<N>(bound);
            } else if let Some(witness) = self.proved.take() {
                self.record(witness);
            }
        }
        Some(is_complete && bound.max(self.doubted) <= self.to_beat())
    }

    fn all_paths<const N: usize>(&self, model: Model, budget: &Budget) -> Option<Paths<N>> {
        let program = Program::new(self.pattern, model, budget)?;
        Automaton::new(&program, &self.pattern.alphabet, budget)?.all_paths(budget)
    }

    /// Looks for an input on which the certain paths multiply and all paths fail.
    fn prove<const N: usize>(&self, paths: &Paths<N>) -> Option<Witness> {
        let (certain, budget) = (paths.certain(), &Budget::new());
        Ambiguity::new(&certain, Wanted::All, Counted::Any, &Budget::small())
            .witnesses(budget)
            .take_while(|it| it.complexity > self.to_beat())
            .find_map(|it| {
                let suffix = failing::confirm(paths, &it, Source::CertainPaths, budget)?;
                Some(Witness { suffix, ..it })
            })
    }

    /// `^(.|\s){1,5000}$` cannot fail without its limit, and explodes on an input that exceeds it.
    fn exceed_lost_limits<const N: usize>(&mut self) -> Option<()> {
        /// The program and the input grow with the limits, so the budget does too.
        const MAX_LIMITS: usize = 1 << 16;
        let limits = self.pattern.lost_limits as usize;
        if !(1..=MAX_LIMITS).contains(&limits) {
            return None;
        }
        let paths = self.all_paths::<N>(Model::Unrolled, &Budget::new())?;
        let budget = &Budget::times(limits.div_ceil(UNBOUNDED_FROM as usize));
        let runs = &RefCell::default();
        let mut matcher = Matcher::new(self.pattern, Model::Limited, runs, budget)?;
        for witness in Ambiguity::new(&paths, Wanted::All, Counted::Any, &Budget::new())
            .witnesses(&Budget::new())
            .take_while(|it| it.complexity == Complexity::Exponential)
        {
            if matcher.explodes_only_at(&witness, limits + 1)? {
                let count = Some(limits + 1);
                self.record(Witness { count, ..witness });
                break;
            }
        }
        Some(())
    }

    /// A lookbehind reads from its end, so the loop in `(?<=<a[^>]* b=)\w` is slow if only what follows it repeats.
    fn repeat_tails<const N: usize>(&mut self, bound: Complexity) -> Option<()> {
        // A tail ignores anchors, and engines skip the lookbehind where the rest cannot match.
        if self.pattern.has_anchor(&self.pattern.root) {
            return None;
        }
        let budget = &self.budget(bound);
        let paths = self.all_paths::<N>(Model::Flat, budget)?;
        let mut matcher = Matcher::new(self.pattern, Model::Real, self.runs, budget)?;
        for component in paths.components.iter() {
            let Some(cycle) = paths.graph.cycle_edge(component[0], &paths.components) else {
                continue;
            };
            budget.spend(paths.graph.len())?;
            if cycle.place != NOWHERE
                && let Some(tail) = paths.tail(component, budget)
            {
                let mut witness = Witness {
                    complexity: LINEAR,
                    pumps: vec![(Word::new(), tail)],
                    suffix: Word::new(),
                    count: None,
                    places: [NOWHERE, cycle.place],
                };
                witness.complexity = matcher.growth(&witness, self.to_beat(), bound)?;
                self.record(witness);
            }
        }
        Some(())
    }

    /// The pattern has no differences in lookbehinds.
    fn ceiling<const N: usize>(&self) -> Option<Complexity> {
        let paths = self.all_paths::<N>(Model::Spelled, &Budget::small())?;
        Some(upper_bound(&paths, Counted::Failing))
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
        if self.is_worth_measuring(goal)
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
        let (mut bound, mut can_explode) = (Complexity::Exponential, true);
        if model == Model::Flat || program.differences.in_lookbehinds {
            return Some(Study {
                program,
                bound,
                can_explode,
            });
        }
        let automaton = Automaton::<N>::new(&program, &self.pattern.alphabet, budget)?;
        let paths = automaton.all_paths(budget)?;
        let mut suspects = Vec::new();
        for (counted, budget) in [(Counted::Any, budget), (Counted::Failing, &Budget::small())] {
            let ambiguity = Ambiguity::new(&paths, Wanted::Worst, counted, budget);
            bound = ambiguity.complexity().map_or(bound, |it| it.min(bound));
            if counted == Counted::Any {
                can_explode = bound > Complexity::Polynomial(measure::MAX_DEGREE);
            }
            if bound > self.to_beat()
                && let Some(witness) = ambiguity.witnesses(&Budget::new()).next()
            {
                // With `Failing`, an exponential witness can stand for a chain of unknown length.
                if (counted == Counted::Any || witness.complexity != Complexity::Exponential)
                    && witness.complexity == bound
                    && let Some(suffix) =
                        failing::confirm(&paths, &witness, Source::AllPaths, &Budget::new())
                {
                    self.record(Witness {
                        suffix,
                        ..witness.clone()
                    });
                }
                suspects.push(witness);
            }
            if bound <= self.to_beat() {
                return Some(Study {
                    program,
                    bound,
                    can_explode,
                });
            }
        }
        if !program.differences.any() {
            bound = self.decide(&automaton, &paths, &suspects, bound);
        }
        if model == Model::Looped && bound > self.to_beat() {
            self.proved = self.prove(&paths);
            // At the bound there is nothing left to measure.
            if let Some(witness) = self.proved.take_if(|it| it.complexity == bound) {
                self.record(witness);
            }
        }
        Some(Study {
            program,
            bound,
            can_explode,
        })
    }

    /// Lowers `bound` to the complexity, if the budget is enough. `automaton` is exact.
    fn decide<const N: usize>(
        &mut self,
        automaton: &Automaton<N>,
        all_paths: &Paths<N>,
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
            // Lookaheads keep the alternatives of a loop apart. They seldom stop the search for the start, which is quadratic.
            if is_all
                && bound > self.to_beat().max(Complexity::Polynomial(2))
                && let Some(paths) = automaton.allowed_paths(&Budget::small())
                && upper_bound(&paths, Counted::Any) <= self.to_beat()
            {
                let (goal, most) = (bound, self.to_beat());
                // That says nothing about the constant, which can still explode.
                self.measure(all_paths, goal, most, false);
                return most;
            }
            // If a few letters make too many paths, so do all.
            if bound <= self.to_beat() || is_all && is_too_large {
                continue;
            }
            let budget = &Budget::new();
            let Some(paths) = automaton.tried_paths(letters, budget) else {
                is_too_large = true;
                continue;
            };
            let ambiguity = Ambiguity::new(&paths, Wanted::Worst, Counted::Any, budget);
            if let Some(witness) = ambiguity.witnesses(&Budget::new()).next() {
                self.record(witness);
            }
            if is_all && let Some(complexity) = ambiguity.complexity() {
                let goal = std::mem::replace(&mut bound, complexity);
                let steep = Complexity::Polynomial(measure::MAX_DEGREE);
                // `(?!.{254})` makes what follows it constant, but the constant can explode.
                if !self.pattern.counts.is_empty() && bound <= steep && steep < goal {
                    self.measure(all_paths, goal, bound, false);
                }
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
            .take_while(|it| looks_behind || it.complexity > self.to_beat())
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
        let witnesses = seeds
            .iter()
            .cloned()
            .chain(with_suffix)
            .chain(with_prefix)
            .chain(with_pump);
        let measured = self.try_growth(witnesses.clone(), goal, bound, looks_behind);
        // Measuring a degree can use up the budget before an input that explodes has its turn.
        if measured.is_none() && goal == Complexity::Exponential {
            let steep = witnesses.filter(|it| it.complexity == goal);
            self.try_growth(steep, goal, LINEAR, looks_behind);
        }
        seeds.retain(|it| it.complexity.min(goal) == Complexity::Exponential);
        if !seeds.is_empty() && !self.pattern.counts.is_empty() && self.is_worth_measuring(goal) {
            self.try_counts(&seeds, &ends);
        }
        measured
    }

    fn try_growth(
        &mut self,
        witnesses: impl Iterator<Item = Witness>,
        goal: Complexity,
        bound: Complexity,
        looks_behind: bool,
    ) -> Option<()> {
        let budget = &self.budget(goal);
        let mut matcher = Matcher::new(self.pattern, Model::Real, self.runs, budget)?;
        for mut witness in witnesses {
            if !self.is_worth_measuring(goal) {
                break;
            }
            if looks_behind || witness.complexity > self.to_beat() {
                // Only an explosion is steeper than that.
                let growth =
                    if self.to_beat() >= bound.min(Complexity::Polynomial(measure::MAX_DEGREE)) {
                        matcher.explosion(&witness)?.unwrap_or(LINEAR)
                    } else {
                        matcher.growth(&witness, self.to_beat(), bound)?
                    };
                witness.complexity = growth.min(goal);
                self.record(witness);
            }
        }
        Some(())
    }

    /// `^(.|\s){1,500}$` only explodes on more than 500 characters, and `^(?=.{1,32}$)(a+)+$` only on nearly 32.
    fn try_counts(&mut self, seeds: &[Witness], ends: &[Word]) -> Option<()> {
        let budget = &Budget::new();
        let mut matcher = Matcher::new(self.pattern, Model::Real, self.runs, budget)?;
        let pairs = ends
            .iter()
            .flat_map(|end| seeds.iter().map(move |it| (it, &it.pumps[0].1, end)));
        let vary = |seed: &Witness, pump: Word, suffix: &Word| Witness {
            pumps: vec![(seed.pumps[0].0.clone(), pump)],
            suffix: suffix.clone(),
            ..*seed
        };
        let with_suffix = pairs
            .clone()
            .map(|(seed, pump, end)| vary(seed, pump.clone(), end));
        // In `(\S+\s*){1,200}`, it takes spaces to exceed the count.
        let with_separator = pairs
            .clone()
            .map(|(seed, pump, end)| vary(seed, [&pump[..], pump, end].concat(), &seed.suffix));
        // Within a length, `(\d{1,3},?)+` is slowest without commas.
        let with_one_letter = pairs.flat_map(|(seed, pump, end)| {
            pump.iter()
                .take(MAX_LETTERS)
                .map(move |it| vary(seed, vec![*it], end))
        });
        for witness in seeds
            .iter()
            .cloned()
            .chain(with_suffix)
            .chain(with_separator)
            .chain(with_one_letter)
        {
            for &limit in &self.pattern.counts {
                if let count @ Some(_) = matcher.explosion_near(&witness, limit as usize)? {
                    self.record(Witness { count, ..witness });
                    break;
                }
            }
            if self.to_beat() == Complexity::Exponential {
                break;
            }
        }
        Some(())
    }
}
