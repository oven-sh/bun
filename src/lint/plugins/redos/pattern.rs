//! The syntax tree with the flags applied and the character classes resolved.

use super::alphabet::{Alphabet, Ranges, complement, normalize};
use super::{Budget, Interner};
use bun_core::strings;
use bun_lint::regex::ast::{Assertion, CharacterSet, INFINITY, Kind, Node, Nodes};
use bun_lint::regex::{Ast, Flags, characters_of_class};
use bun_sort::SortByNumber;
use smallvec::{SmallVec, smallvec};
use std::ops::Range;
use std::sync::LazyLock;

/// Bounds the recursion over the tree.
pub(super) const MAX_DEPTH: u32 = 150;
/// So few repetitions seldom multiply the ways to match into a problem.
pub(super) const SMALL_COUNT: u32 = 8;
/// A limit this high protects from nothing: recheck's `attackLimit` divided by its `maxAttackStringSize`.
pub(super) const UNBOUNDED_FROM: u32 = 5000;

/// How many combinations of captured texts are spelled out.
const MAX_TEXTS: usize = 32;

/// An index into [`Alphabet::sets`].
pub(super) type Set = u32;
pub(super) const ANY: Set = 0;

const DIGITS: &[(u32, u32)] = &[(0x30, 0x3A)];
const WORD: &[(u32, u32)] = &[(0x30, 0x3A), (0x41, 0x5B), (0x5F, 0x60), (0x61, 0x7B)];
static LINE_TERMINATORS: LazyLock<Ranges> =
    LazyLock::new(|| ranges_in_bmp(strings::is_js_line_terminator));
static SPACES: LazyLock<Ranges> = LazyLock::new(|| ranges_in_bmp(strings::is_js_whitespace));

fn ranges_in_bmp(has: impl Fn(u32) -> bool) -> Ranges {
    let mut ranges = (0..0x1_0000)
        .filter(|it| has(*it))
        .map(|it| (it, it + 1))
        .collect();
    normalize(&mut ranges);
    ranges
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Direction {
    Forward,
    Backward,
}

pub(super) struct Repeat {
    pub(super) body: Term,
    pub(super) min: u32,
    pub(super) max: u32,
    /// The limit in the source, if `max` is infinite only because of [`UNBOUNDED_FROM`].
    pub(super) lost_limit: Option<u32>,
    pub(super) is_greedy: bool,
    /// The groups in it, which each iteration resets.
    pub(super) groups: Range<u32>,
    /// An index into [`Pattern::places`].
    pub(super) place: u32,
}

pub(super) enum Term {
    Read(Set),
    Sequence(Vec<Term>),
    Choice(Vec<Term>),
    Repeat(Box<Repeat>),
    /// Also `^` and `$`: `(?<![^])` and `(?![^])`.
    Look {
        direction: Direction,
        negate: bool,
        body: Box<Term>,
    },
    Boundary {
        word: Set,
        negate: bool,
    },
    /// An index into [`Pattern::groups`].
    Capture(u32),
    Reference {
        group: u32,
        can_be_unset: bool,
    },
}

pub(super) struct Pattern {
    pub(super) root: Term,
    /// What is in the groups that a backreference refers to.
    pub(super) groups: Vec<Term>,
    /// Of each group, what it reads if that is one character and the group [`is_local`].
    pub(super) delimiters: Vec<Option<Set>>,
    /// Where each quantified element is in the source.
    pub(super) places: Vec<Range<u32>>,
    /// The different counts between [`SMALL_COUNT`] and [`UNBOUNDED_FROM`], in ascending order.
    pub(super) counts: Vec<u32>,
    /// The sum of each [`Repeat::lost_limit`].
    pub(super) lost_limits: u32,
    pub(super) alphabet: Alphabet,
    pub(super) is_sticky: bool,
}

impl Pattern {
    pub(super) fn new(ast: &Ast, flags: Flags, budget: &Budget) -> Option<Pattern> {
        let end = if flags.unicode || flags.unicode_sets {
            0x11_0000
        } else {
            0x1_0000
        };
        let referenced: Vec<Node> = ast
            .capturing_groups()
            .filter(|it| is_referenced(*it))
            .collect();
        // `is_local` walks the ancestors of a group for each reference.
        if referenced
            .iter()
            .any(|it| it.ancestors().nth(MAX_DEPTH as usize).is_some())
        {
            return None;
        }
        let copies = referenced.iter().try_fold(1usize, |all, it| {
            Some(all * texts_of(*it)?.len()).filter(|it| *it <= MAX_TEXTS)
        });
        let mut lowering = Lowering {
            captured: copies.map(|_| vec![Vec::new(); referenced.len()]),
            referenced,
            groups: Vec::new(),
            places: Vec::new(),
            counts: Vec::new(),
            lost_limits: 0,
            sets: Interner::new(),
            ascii_sets: [ANY; 256],
            end,
            budget,
        };
        lowering.sets.intern(smallvec![(0, end)]);
        let root = lowering.term(ast.pattern(), flags, 0)?;
        // A backreference tells the characters of a class apart, so the usual classes get a second letter.
        if !lowering.groups.is_empty() {
            for character in ['a', '0', ' '].map(u32::from) {
                let mut ranges = smallvec![(character, character + 1)];
                fold_ascii(&mut ranges, flags);
                lowering.sets.intern(ranges);
            }
        }
        lowering.counts.sort_numbers();
        lowering.counts.dedup();
        Some(Pattern {
            root,
            alphabet: Alphabet::new(&lowering.sets.items, budget)?,
            delimiters: lowering
                .groups
                .iter()
                .zip(&lowering.referenced)
                .map(|(term, node)| match *term {
                    Term::Read(set) if is_local(*node) => Some(set),
                    _ => None,
                })
                .collect(),
            groups: lowering.groups,
            places: lowering.places,
            counts: lowering.counts,
            lost_limits: lowering.lost_limits,
            is_sticky: flags.sticky,
        })
    }

    pub(super) fn can_be_empty(&self, term: &Term) -> bool {
        match term {
            Term::Read(_) => false,
            Term::Sequence(terms) => terms.iter().all(|it| self.can_be_empty(it)),
            Term::Choice(terms) => terms.iter().any(|it| self.can_be_empty(it)),
            Term::Repeat(repeat) => repeat.min == 0 || self.can_be_empty(&repeat.body),
            Term::Capture(group) => self.can_be_empty(&self.groups[*group as usize]),
            Term::Look { .. } | Term::Boundary { .. } | Term::Reference { .. } => true,
        }
    }

    /// Whether there is a `^`, `$`, `\b` or the like outside of a lookaround.
    pub(super) fn has_anchor(&self, term: &Term) -> bool {
        self.any_assertion(term, |it| match it {
            Term::Look { negate, body, .. } => *negate && matches!(**body, Term::Read(_)),
            _ => true,
        })
    }

    pub(super) fn has_assertion(&self, term: &Term) -> bool {
        self.any_assertion(term, |_| true)
    }

    fn any_assertion(&self, term: &Term, test: fn(&Term) -> bool) -> bool {
        match term {
            Term::Read(_) | Term::Reference { .. } => false,
            Term::Sequence(terms) | Term::Choice(terms) => {
                terms.iter().any(|it| self.any_assertion(it, test))
            }
            Term::Repeat(repeat) => repeat.max > 0 && self.any_assertion(&repeat.body, test),
            Term::Capture(group) => self.any_assertion(&self.groups[*group as usize], test),
            Term::Look { .. } | Term::Boundary { .. } => test(term),
        }
    }

    /// The most that the pattern reads without going around an unbounded loop more often than it has to.
    pub(super) fn width(&self) -> u32 {
        let mut groups = vec![0; self.groups.len()];
        // In a lookbehind, a backreference is before its group.
        self.width_of(&self.root, &mut groups);
        self.width_of(&self.root, &mut groups)
    }

    fn width_of(&self, term: &Term, groups: &mut [u32]) -> u32 {
        match term {
            Term::Read(_) => 1,
            Term::Sequence(terms) => terms
                .iter()
                .fold(0, |sum, it| sum.saturating_add(self.width_of(it, groups))),
            Term::Choice(terms) => terms
                .iter()
                .fold(0, |most, it| most.max(self.width_of(it, groups))),
            Term::Repeat(it) => {
                let count = if it.max == INFINITY {
                    it.min.max(1)
                } else {
                    it.max
                };
                self.width_of(&it.body, groups).saturating_mul(count)
            }
            Term::Capture(group) => {
                groups[*group as usize] = self.width_of(&self.groups[*group as usize], groups);
                groups[*group as usize]
            }
            Term::Reference { group, .. } => groups[*group as usize],
            Term::Look { body, .. } => self.width_of(body, groups),
            Term::Boundary { .. } => 0,
        }
    }
}

fn is_referenced(node: Node) -> bool {
    matches!(node.kind(), Kind::CapturingGroup { references, .. } if !references.is_empty())
}

fn encloses(outer: Node, inner: Node) -> bool {
    outer.start() <= inner.start() && inner.end() <= outer.end()
}

/// Whether every way to `reference` leads through `group`.
fn is_always_set(group: Node, reference: Node) -> bool {
    group.end() <= reference.start()
        && group.ancestors().all(|it| match it.kind() {
            Kind::Assertion(Assertion::Lookbehind { .. }) => false,
            _ if encloses(it, reference) => true,
            Kind::Alternative { .. } => matches!(
                it.parent().map(Node::kind),
                Some(Kind::Group { alternatives, .. }
                    | Kind::CapturingGroup { alternatives, .. }
                    | Kind::Assertion(Assertion::Lookahead { negate: false, alternatives })) if alternatives.len() == 1
            ),
            Kind::Quantifier { min, .. } => min > 0,
            _ => true,
        })
}

/// Whether all references to `group` follow it in its alternative.
fn is_local(group: Node) -> bool {
    let (Kind::CapturingGroup { references, .. }, Some(parent)) = (group.kind(), group.parent())
    else {
        return false;
    };
    references.iter().all(|it| {
        matches!(
            it.kind(),
            Kind::Backreference {
                ambiguous: false,
                ..
            }
        ) && encloses(parent, it)
            && is_always_set(group, it)
    })
}

/// The characters of each text that a group like `("|')` or `(["'])` captures, if it [`is_local`].
fn texts_of(group: Node<'_>) -> Option<Vec<Vec<Node<'_>>>> {
    let Kind::CapturingGroup { alternatives, .. } = group.kind() else {
        return None;
    };
    let texts: Vec<Vec<Node>> = alternatives
        .iter()
        .map(|it| it.elements().iter().collect())
        .collect();
    let texts = match &texts[..] {
        [text]
            if let [class] = text[..]
                && let Kind::CharacterClass {
                    negate: false,
                    elements,
                    ..
                } = class.kind() =>
        {
            // `[aa]`, and `[aA]` with `i`, have only one way to match.
            let mut seen = 0u128;
            for element in elements {
                seen |= 1u128.checked_shl(
                    u8::try_from(element.character()?)
                        .ok()?
                        .to_ascii_lowercase()
                        .into(),
                )?;
            }
            (seen.count_ones() as usize == elements.len())
                .then(|| elements.iter().map(|it| vec![it]).collect())?
        }
        _ => texts,
    };
    let is_literal = !texts.is_empty() && texts.iter().flatten().all(|it| it.character().is_some());
    (is_literal && is_local(group)).then_some(texts)
}

/// Adds the other cases of the ASCII letters, and normalizes.
fn fold_ascii(ranges: &mut Ranges, flags: Flags) {
    if flags.ignore_case {
        for index in 0..ranges.len() {
            for a in [0x41, 0x61] {
                let (start, end) = (ranges[index].0.max(a), ranges[index].1.min(a + 26));
                if start < end {
                    ranges.push((start ^ 0x20, end ^ 0x20));
                }
            }
        }
        if flags.unicode || flags.unicode_sets {
            for (letter, other) in [('s' as u32, 0x17F), ('k' as u32, 0x212A)] {
                if ranges.iter().any(|it| it.0 <= letter && letter < it.1) {
                    ranges.push((other, other + 1));
                }
            }
        }
    }
    normalize(ranges);
}

/// About how many ranges it takes to resolve an element of a class.
fn work_to_resolve(element: Node, flags: Flags) -> usize {
    match element.kind() {
        Kind::CharacterSet(CharacterSet::Property(_)) => 1000,
        Kind::CharacterSet(_) => 10,
        Kind::CharacterClassRange { .. } if flags.ignore_case => 10,
        _ => 1,
    }
}

struct Lowering<'a> {
    referenced: Vec<Node<'a>>,
    /// If all of them have [`texts_of`], the text of each in the copy that is being made.
    captured: Option<Vec<Vec<Node<'a>>>>,
    groups: Vec<Term>,
    places: Vec<Range<u32>>,
    counts: Vec<u32>,
    lost_limits: u32,
    sets: Interner<Ranges>,
    /// The set of each ASCII character without and with the `i` flag, or [`ANY`] if there is none yet.
    ascii_sets: [Set; 256],
    /// One more than the last character.
    end: u32,
    budget: &'a Budget,
}

impl<'a> Lowering<'a> {
    fn number_of(&self, group: Node) -> usize {
        self.referenced
            .partition_point(|it| it.start() < group.start())
    }

    fn choice(&mut self, nodes: Nodes<'a>, flags: Flags, depth: u32) -> Option<Term> {
        if nodes.len() == 1 {
            return self.term(nodes.first()?, flags, depth + 1);
        }
        nodes
            .iter()
            .map(|it| self.term(it, flags, depth + 1))
            .collect::<Option<_>>()
            .map(Term::Choice)
    }

    fn sequence(&mut self, nodes: &[Node<'a>], flags: Flags, depth: u32) -> Option<Term> {
        if depth > MAX_DEPTH {
            return None;
        }
        if let [only] = *nodes {
            return self.term(only, flags, depth + 1);
        }
        let mut terms = Vec::with_capacity(nodes.len());
        for (index, &node) in nodes.iter().enumerate() {
            // `("|').*\1` is `".*"|'.*'`, which an automaton can express.
            if self.captured.is_some() && is_referenced(node) {
                let (group, mut copies) = (self.number_of(node), Vec::new());
                for text in texts_of(node)? {
                    let first = self.sequence(&text, flags, depth)?;
                    self.captured.as_mut()?[group] = text;
                    copies.push(Term::Sequence(vec![
                        first,
                        self.sequence(&nodes[index + 1..], flags, depth + 3)?,
                    ]));
                }
                terms.push(Term::Choice(copies));
                break;
            }
            terms.push(self.term(node, flags, depth + 1)?);
        }
        Some(Term::Sequence(terms))
    }

    fn term(&mut self, node: Node<'a>, mut flags: Flags, depth: u32) -> Option<Term> {
        self.budget.spend(1 + depth as usize)?;
        Some(match node.kind() {
            Kind::Alternative { elements } => {
                self.sequence(&elements.iter().collect::<SmallVec<[_; 8]>>(), flags, depth)?
            }
            Kind::CapturingGroup {
                alternatives,
                references,
                ..
            } if !references.is_empty() => {
                let group = self.groups.len();
                self.groups.push(Term::Sequence(Vec::new()));
                self.groups[group] = self.choice(alternatives, flags, depth)?;
                Term::Capture(group as u32)
            }
            Kind::Pattern { alternatives } | Kind::CapturingGroup { alternatives, .. } => {
                self.choice(alternatives, flags, depth)?
            }
            Kind::Group {
                modifiers,
                alternatives,
            } => {
                if let Some(Kind::Modifiers { add, remove }) = modifiers.map(Node::kind) {
                    for (named, value) in [(Some(add), true), (remove, false)] {
                        let Some(Kind::ModifierFlags(named)) = named.map(Node::kind) else {
                            continue;
                        };
                        // Backreferences compare letters, which only works if case counts everywhere or nowhere.
                        if named.ignore_case && !self.referenced.is_empty() {
                            return None;
                        }
                        let set = |is_named, old| if is_named { value } else { old };
                        flags.ignore_case = set(named.ignore_case, flags.ignore_case);
                        flags.multiline = set(named.multiline, flags.multiline);
                        flags.dot_all = set(named.dot_all, flags.dot_all);
                    }
                }
                self.choice(alternatives, flags, depth)?
            }
            Kind::Quantifier {
                min,
                max,
                greedy,
                element,
            } => {
                let first_group = self.groups.len() as u32;
                let body = self.term(element, flags, depth + 1)?;
                self.places.push(node.start()..node.end());
                for count in [min, max] {
                    if SMALL_COUNT < count && count < UNBOUNDED_FROM {
                        self.counts.push(count);
                    }
                }
                let has_lost_limit =
                    (UNBOUNDED_FROM..INFINITY).contains(&max) && max - min > SMALL_COUNT;
                if has_lost_limit {
                    self.lost_limits = self.lost_limits.saturating_add(max);
                }
                Term::Repeat(Box::new(Repeat {
                    body,
                    min,
                    max: if has_lost_limit { INFINITY } else { max },
                    lost_limit: has_lost_limit.then_some(max),
                    is_greedy: greedy,
                    groups: first_group..self.groups.len() as u32,
                    place: self.places.len() as u32 - 1,
                }))
            }
            Kind::Assertion(assertion) => {
                let direction = match assertion {
                    Assertion::Start | Assertion::Lookbehind { .. } => Direction::Backward,
                    _ => Direction::Forward,
                };
                let (negate, body) = match assertion {
                    Assertion::Start | Assertion::End if flags.multiline => (
                        true,
                        Term::Read(self.sets.intern(complement(&LINE_TERMINATORS, self.end))),
                    ),
                    Assertion::Start | Assertion::End => (true, Term::Read(ANY)),
                    Assertion::Lookahead {
                        negate,
                        alternatives,
                    }
                    | Assertion::Lookbehind {
                        negate,
                        alternatives,
                    } => (negate, self.choice(alternatives, flags, depth)?),
                    Assertion::Word { negate } => {
                        let mut word = Ranges::from_slice(WORD);
                        fold_ascii(&mut word, flags);
                        return Some(Term::Boundary {
                            word: self.sets.intern(word),
                            negate,
                        });
                    }
                };
                Term::Look {
                    direction,
                    negate,
                    body: Box::new(body),
                }
            }
            Kind::Backreference { resolved, .. } if let Some(captured) = &self.captured => {
                let text = captured[self.number_of(resolved.first()?)].clone();
                self.sequence(&text, flags, depth)?
            }
            // At most one of the groups with one name is set, and the others match the empty string.
            Kind::Backreference { resolved, .. } => {
                self.budget.spend(resolved.len() * MAX_DEPTH as usize)?;
                let references = resolved
                    .iter()
                    .filter(|it| !encloses(*it, node))
                    .map(|group| Term::Reference {
                        group: self.number_of(group) as u32,
                        can_be_unset: !is_always_set(group, node),
                    });
                Term::Sequence(references.collect())
            }
            Kind::Character {
                value: value @ ..0x80,
            } => {
                let slot = value as usize * 2 + usize::from(flags.ignore_case);
                if self.ascii_sets[slot] == ANY {
                    self.ascii_sets[slot] = self.sets.intern(self.plain_set(node, flags)?);
                }
                Term::Read(self.ascii_sets[slot])
            }
            _ => Term::Read(self.sets.intern(self.set(node, flags, 0)?)),
        })
    }

    /// `None` for a class with strings in it. Yarr only gets the elements: its set operations visit every code point.
    fn set(&self, node: Node, flags: Flags, depth: u32) -> Option<Ranges> {
        if depth > MAX_DEPTH {
            return None;
        }
        let set = |node: Node| self.set(node, flags, depth + 1);
        let others = |node: Node| Some(complement(&set(node)?, self.end));
        let union = |mut a: Ranges, b: Ranges| {
            a.extend_from_slice(&b);
            a
        };
        let any_of = |nodes: Nodes| {
            nodes
                .iter()
                .try_fold(Ranges::new(), |all, it| Some(union(all, set(it)?)))
        };
        let (mut ranges, negate) = match node.kind() {
            Kind::CharacterClass {
                negate, elements, ..
            } => (any_of(elements)?, negate),
            Kind::ExpressionCharacterClass { negate, expression } => (set(expression)?, negate),
            Kind::ClassIntersection { left, right } => (union(others(left)?, others(right)?), true),
            Kind::ClassSubtraction { left, right } => (union(others(left)?, set(right)?), true),
            Kind::ClassStringDisjunction { alternatives } => (any_of(alternatives)?, false),
            Kind::StringAlternative { elements } if elements.len() == 1 => {
                (any_of(elements)?, false)
            }
            Kind::StringAlternative { .. } => return None,
            _ => {
                self.budget.spend(work_to_resolve(node, flags))?;
                return self
                    .plain_set(node, flags)
                    .or_else(|| self.unicode_set(node, flags));
            }
        };
        self.budget.spend(1 + ranges.len() / 4)?;
        normalize(&mut ranges);
        Some(self.negated_if(negate, ranges))
    }

    fn negated_if(&self, negate: bool, ranges: Ranges) -> Ranges {
        if negate {
            complement(&ranges, self.end)
        } else {
            ranges
        }
    }

    /// `None` if it takes Unicode's tables.
    fn plain_set(&self, node: Node, flags: Flags) -> Option<Ranges> {
        let range = |first, last: u32| {
            (last < 0x80 || !flags.ignore_case).then(|| smallvec![(first, last + 1)])
        };
        let (mut ranges, negate) = match node.kind() {
            Kind::Character { value } => (range(value, value)?, false),
            Kind::CharacterClassRange { min, max } => {
                (range(min.character()?, max.character()?)?, false)
            }
            Kind::CharacterSet(CharacterSet::Any) if flags.dot_all => (Ranges::new(), true),
            Kind::CharacterSet(CharacterSet::Any) => (Ranges::from_slice(&LINE_TERMINATORS), true),
            Kind::CharacterSet(CharacterSet::Digit { negate }) => {
                (Ranges::from_slice(DIGITS), negate)
            }
            Kind::CharacterSet(CharacterSet::Space { negate }) => {
                (Ranges::from_slice(&SPACES), negate)
            }
            Kind::CharacterSet(CharacterSet::Word { negate }) => (Ranges::from_slice(WORD), negate),
            _ => return None,
        };
        fold_ascii(&mut ranges, flags);
        Some(self.negated_if(negate, ranges))
    }

    /// `None` for a property of strings.
    fn unicode_set(&self, node: Node, flags: Flags) -> Option<Ranges> {
        let escape = |value: u32| match value {
            ..0x1_0000 => format!("\\u{value:04X}"),
            _ => format!("\\u{{{value:X}}}"),
        };
        let source = match node.kind() {
            Kind::Character { value } => format!("[{}]", escape(value)).into_bytes(),
            Kind::CharacterClassRange { min, max } => format!(
                "[{}-{}]",
                escape(min.character()?),
                escape(max.character()?)
            )
            .into_bytes(),
            _ => node.raw().to_vec(),
        };
        let class = characters_of_class(&source, flags)?;
        let ranges = class
            .ranges
            .iter()
            .map(|&(first, last)| (first, self.end.min(last + 1)));
        let mut ranges: Ranges = ranges.filter(|it| it.0 < it.1).collect();
        normalize(&mut ranges);
        Some(self.negated_if(class.is_inverted, ranges))
    }
}
