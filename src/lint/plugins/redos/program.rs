//! A pattern as instructions for a backtracking matcher: an NFA whose ε-transitions have an order.

use super::Budget;
use super::pattern::{ANY, Direction, MAX_DEPTH, Pattern, Repeat, SMALL_COUNT, Set, Term};
use bun_lint::regex::ast::INFINITY;

/// An index into [`Program::instructions`].
pub(super) type Pc = u32;
const FAIL: Pc = 0;
const ACCEPT: Pc = 1;

/// The place of what is in no quantifier, like the loop that searches for the start of the match.
pub(super) const NOWHERE: u32 = u32::MAX;

#[derive(Copy, Clone)]
pub(super) enum Instruction {
    Fail,
    /// The end of the pattern, or of a lookaround.
    Accept,
    /// `place`: the outermost loop that it is in.
    Read {
        direction: Direction,
        set: Set,
        place: u32,
        next: Pc,
    },
    /// The second is tried if the first fails.
    Split(Pc, Pc),
    /// `is_peek`: the body is one character in the pattern itself, so no model is wrong about it.
    Look {
        body: Pc,
        yes: Pc,
        no: Pc,
        is_peek: bool,
    },
    /// The model goes on here where the pattern may not.
    Unsure(Pc),
    /// Starts an iteration that must not be empty.
    Enter(Pc),
    /// Fails if nothing was read since the last `Enter`. Iterations nest, so that is one bit of state for all loops.
    Leave(Pc),
    /// A group has two slots: its start and its end.
    Save {
        slot: u32,
        next: Pc,
    },
    Clear {
        group: u32,
        next: Pc,
    },
    Reference {
        direction: Direction,
        group: u32,
        next: Pc,
    },
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Model {
    /// What the pattern means. No automaton can do that for a backreference.
    Real,
    /// Like `Real`, but a loop also stops at its [`Repeat::lost_limit`].
    Limited,
    /// A backreference matches whatever its group can match.
    Unrolled,
    /// Also, a large count is a loop. That is smaller, and shows the ambiguity of `(a|a){40}`, which is finite.
    Looped,
    /// Like `Looped`, but the required iterations that it leaves out follow the loop. Only good for guessing inputs.
    Padded,
    /// Like `Looped`, but `(.)x\1` is `axa|bxb|..`. That holds for inputs with one character for each letter, like all that are measured.
    Spelled,
    /// Like `Looped`, but a lookbehind is read like other text, and other assertions are left out. Only good for guessing inputs.
    Flat,
}

impl Model {
    fn is_real(self) -> bool {
        matches!(self, Model::Real | Model::Limited)
    }
}

/// Where an automaton of the program differs from the pattern.
#[derive(Copy, Clone, Default)]
pub(super) struct Differences {
    pub(super) in_counts: bool,
    /// It requires fewer iterations, so the pattern fails early on its witnesses. Implies `in_counts`.
    pub(super) in_least_counts: bool,
    pub(super) in_references: bool,
    /// It may be wrong about a lookbehind, or miss the time spent in one. So it is no upper bound.
    pub(super) in_lookbehinds: bool,
}

impl Differences {
    pub(super) fn any(self) -> bool {
        self.in_counts || self.in_references || self.in_lookbehinds
    }
}

pub(super) struct Program {
    pub(super) instructions: Vec<Instruction>,
    pub(super) start: Pc,
    pub(super) differences: Differences,
}

#[derive(Copy, Clone)]
struct Context {
    direction: Direction,
    /// In what stands in for a backreference.
    is_copy: bool,
    /// The product of the counts around it.
    copies: u32,
    place: u32,
    depth: u32,
}

impl Program {
    /// For guessing inputs. [`Instruction::Unsure`] splits states, which makes the witnesses worse.
    pub(super) fn assume_sure(&mut self) {
        for instruction in &mut self.instructions {
            if let Instruction::Unsure(next) = *instruction {
                *instruction = Instruction::Split(next, FAIL);
            }
        }
    }

    pub(super) fn new(pattern: &Pattern, model: Model, budget: &Budget) -> Option<Program> {
        let mut instructions = Vec::with_capacity(64);
        instructions.extend([Instruction::Fail, Instruction::Accept]);
        let mut compiler = Compiler {
            pattern,
            model,
            instructions,
            differences: Differences::default(),
            captured: vec![None; pattern.groups.len()],
            budget,
        };
        let cx = Context {
            direction: Direction::Forward,
            is_copy: false,
            copies: 1,
            place: NOWHERE,
            depth: 0,
        };
        let mut start = compiler.term(&pattern.root, ACCEPT, cx)?;
        if !pattern.is_sticky {
            let search = compiler.push(Instruction::Fail);
            let skip = compiler.term(&Term::Read(ANY), search, cx)?;
            compiler.instructions[search as usize] = Instruction::Split(start, skip);
            start = search;
        }
        Some(Program {
            instructions: compiler.instructions,
            start,
            differences: compiler.differences,
        })
    }
}

struct Compiler<'a> {
    pattern: &'a Pattern,
    model: Model,
    instructions: Vec<Instruction>,
    differences: Differences,
    /// For [`Model::Spelled`], the letter of each group in the copy that is being made.
    captured: Vec<Option<Set>>,
    budget: &'a Budget,
}

impl Compiler<'_> {
    fn push(&mut self, instruction: Instruction) -> Pc {
        self.instructions.push(instruction);
        self.instructions.len() as Pc - 1
    }

    /// What `term` reads, if that is one letter.
    fn as_read(&self, term: &Term, cx: Context) -> Option<Set> {
        match term {
            Term::Read(set) => Some(*set),
            Term::Reference { group, .. } if !cx.is_copy => self.captured[*group as usize],
            Term::Sequence(terms) if let [only @ Term::Reference { .. }] = &terms[..] => {
                self.as_read(only, cx)
            }
            _ => None,
        }
    }

    fn sequence(&mut self, mut terms: &[Term], mut next: Pc, cx: Context) -> Option<Pc> {
        let pattern = self.pattern;
        let delimiter = |(index, term): (usize, &Term)| match *term {
            Term::Capture(group) => {
                Some((index, group as usize, pattern.delimiters[group as usize]?))
            }
            _ => None,
        };
        if self.model == Model::Spelled
            && !cx.is_copy
            && cx.depth < MAX_DEPTH
            && let Some((index, group, set)) = terms.iter().enumerate().find_map(delimiter)
        {
            next = pattern
                .alphabet
                .singletons(set)
                .try_rfold(FAIL, |others, letter| {
                    self.captured[group] = Some(letter);
                    let rest = self.sequence(
                        &terms[index + 1..],
                        next,
                        Context {
                            depth: cx.depth + 1,
                            ..cx
                        },
                    )?;
                    let copy = self.term(&Term::Read(letter), rest, cx)?;
                    Some(self.push(Instruction::Split(copy, others)))
                })?;
            self.captured[group] = None;
            terms = &terms[..index];
        }
        terms
            .iter()
            .try_rfold(next, |next, it| self.term(it, next, cx))
    }

    /// Where to start to match `term` and go on at `next`.
    fn term(&mut self, term: &Term, next: Pc, mut cx: Context) -> Option<Pc> {
        self.budget.spend(8)?;
        cx.depth += 1;
        if cx.depth > MAX_DEPTH {
            return None;
        }
        let (pattern, direction) = (self.pattern, cx.direction);
        let is_backward = direction == Direction::Backward;
        let is_real = self.model.is_real();
        let outcomes = |negate| if negate { (FAIL, next) } else { (next, FAIL) };
        Some(match *term {
            Term::Read(set) => self.push(Instruction::Read {
                direction,
                set,
                place: cx.place,
                next,
            }),
            Term::Sequence(ref terms) if is_backward => terms
                .iter()
                .try_fold(next, |next, it| self.term(it, next, cx))?,
            Term::Sequence(ref terms) => self.sequence(terms, next, cx)?,
            Term::Choice(ref terms) => terms.iter().try_rfold(FAIL, |rest, it| {
                let first = self.term(it, next, cx)?;
                Some(if rest == FAIL {
                    first
                } else {
                    self.push(Instruction::Split(first, rest))
                })
            })?,
            Term::Repeat(ref repeat) => self.repeat(repeat, next, cx)?,
            Term::Look {
                direction: Direction::Backward,
                ref body,
                ..
            } if self.model == Model::Flat && !matches!(**body, Term::Read(_)) => self.term(
                body,
                next,
                Context {
                    place: NOWHERE,
                    ..cx
                },
            )?,
            Term::Look {
                direction: Direction::Forward,
                ref body,
                ..
            } if self.model == Model::Flat && !matches!(**body, Term::Read(_)) => {
                let body = self.term(body, ACCEPT, cx)?;
                self.push(Instruction::Split(body, next))
            }
            Term::Look { .. } | Term::Boundary { .. }
                if cx.is_copy || self.model == Model::Flat =>
            {
                next
            }
            Term::Look {
                direction,
                negate,
                ref body,
            } => {
                let is_peek = self.as_read(body, cx).is_some();
                // While it decides a lookbehind, the automaton sees one character ahead.
                self.differences.in_lookbehinds |=
                    is_backward && direction == Direction::Forward && !is_peek;
                let body = self.term(
                    body,
                    ACCEPT,
                    Context {
                        direction,
                        place: NOWHERE,
                        ..cx
                    },
                )?;
                let (yes, no) = outcomes(negate);
                self.push(Instruction::Look {
                    body,
                    yes,
                    no,
                    is_peek,
                })
            }
            Term::Boundary { word, negate } => {
                let [before, after] = [Direction::Backward, Direction::Forward].map(|direction| {
                    self.push(Instruction::Read {
                        direction,
                        set: word,
                        place: NOWHERE,
                        next: ACCEPT,
                    })
                });
                let (differs, same) = outcomes(negate);
                let mut peek = |body, yes, no| {
                    self.push(Instruction::Look {
                        body,
                        yes,
                        no,
                        is_peek: true,
                    })
                };
                let (yes, no) = (peek(after, same, differs), peek(after, differs, same));
                peek(before, yes, no)
            }
            Term::Capture(group) if is_real => {
                let first = group * 2 + u32::from(is_backward);
                let next = self.push(Instruction::Save {
                    slot: first ^ 1,
                    next,
                });
                let next = self.term(&pattern.groups[group as usize], next, cx)?;
                self.push(Instruction::Save { slot: first, next })
            }
            Term::Capture(group) => self.term(&pattern.groups[group as usize], next, cx)?,
            Term::Reference { group, .. } if is_real => self.push(Instruction::Reference {
                direction,
                group,
                next,
            }),
            Term::Reference { .. } if let Some(set) = self.as_read(term, cx) => {
                self.term(&Term::Read(set), next, cx)?
            }
            Term::Reference {
                group,
                can_be_unset,
            } => {
                self.differences.in_references = true;
                self.differences.in_lookbehinds |= is_backward;
                let next = self.push(Instruction::Unsure(next));
                let copy = self.term(
                    &pattern.groups[group as usize],
                    next,
                    Context {
                        is_copy: true,
                        ..cx
                    },
                )?;
                let copy = if can_be_unset {
                    self.push(Instruction::Split(copy, next))
                } else {
                    copy
                };
                self.push(Instruction::Unsure(copy))
            }
        })
    }

    fn repeat(&mut self, repeat: &Repeat, next: Pc, mut cx: Context) -> Option<Pc> {
        let (mut min, mut max) = (repeat.min, repeat.max);
        let mut can_skip = false;
        self.differences.in_counts |= repeat.lost_limit.is_some();
        if self.model == Model::Limited {
            max = repeat.lost_limit.unwrap_or(max);
        } else if !matches!(self.model, Model::Real | Model::Unrolled) {
            let is_large = |count: u32| count > 1 && count.saturating_mul(cx.copies) > SMALL_COUNT;
            if matches!(repeat.body, Term::Read(_)) {
                if is_large(max - min) {
                    max = INFINITY;
                }
            } else if is_large(if max == INFINITY { min } else { max }) {
                can_skip = is_large(min) && self.pattern.can_be_empty(&repeat.body);
                (min, max) = (min.min(2), INFINITY);
            }
            self.differences.in_counts |= can_skip || (min, max) != (repeat.min, repeat.max);
        }
        let next = if self.model == Model::Padded {
            (min..repeat.min).try_fold(next, |next, _| self.iteration(repeat, next, cx))?
        } else if min < repeat.min || can_skip {
            self.differences.in_least_counts |= min < repeat.min;
            let exit = self.push(Instruction::Unsure(next));
            // In `(a|(?<=aa)){4,9}`, only the iterations that are left out are ambiguous. An outer loop multiplies that.
            if min < repeat.min
                && cx.place != NOWHERE
                && self.pattern.can_be_empty(&repeat.body)
                && self.pattern.has_assertion(&repeat.body)
            {
                self.push(Instruction::Split(exit, exit))
            } else {
                exit
            }
        } else {
            next
        };
        let split = |body| {
            if repeat.is_greedy {
                Instruction::Split(body, next)
            } else {
                Instruction::Split(next, body)
            }
        };
        let mut start = next;
        if max == INFINITY {
            self.differences.in_lookbehinds |= cx.direction == Direction::Backward;
            cx.copies = cx.copies.saturating_mul(min.max(1));
            if cx.place == NOWHERE {
                cx.place = repeat.place;
            }
            start = self.push(Instruction::Fail);
            let leave = self.push(Instruction::Leave(start));
            let body = self.iteration(repeat, leave, cx)?;
            let mut enter = self.push(Instruction::Enter(body));
            if !self.model.is_real()
                && (repeat.max != INFINITY || repeat.lost_limit.is_some() || can_skip)
            {
                enter = self.push(Instruction::Unsure(enter));
            }
            // Required iterations may be empty, so in `(a?){50}` this one or the next can read an `a`.
            if can_skip {
                enter = self.push(Instruction::Split(enter, enter));
            }
            self.instructions[start as usize] = split(enter);
            if min > 0 && !self.pattern.can_be_empty(&repeat.body) {
                (start, min) = (body, min - 1);
            }
        } else {
            cx.copies = cx.copies.saturating_mul(max);
            for _ in min..max {
                let leave = self.push(Instruction::Leave(start));
                let body = self.iteration(repeat, leave, cx)?;
                let enter = self.push(Instruction::Enter(body));
                start = self.push(split(enter));
            }
        }
        (0..min).try_fold(start, |next, _| self.iteration(repeat, next, cx))
    }

    fn iteration(&mut self, repeat: &Repeat, next: Pc, cx: Context) -> Option<Pc> {
        let mut next = self.term(&repeat.body, next, cx)?;
        if self.model.is_real() {
            self.budget.spend(repeat.groups.len())?;
            for group in repeat.groups.clone() {
                next = self.push(Instruction::Clear { group, next });
            }
        }
        Some(next)
    }
}
