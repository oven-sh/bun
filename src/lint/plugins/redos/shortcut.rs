//! Shows in one pass over the syntax that a pattern has no EDA and no IDA (see `ambiguity.rs`), so that most need no automaton.
//!
//! - A loop has no EDA if the next character decides every choice in it.
//! - Two loops have no IDA if one of them cannot read a character that has to come between them.

use super::pattern::{MAX_DEPTH, SMALL_COUNT, UNBOUNDED_FROM};
use bun_lint::regex::ast::{Assertion, CharacterSet, Kind, Node, Nodes};
use bun_lint::regex::{Ast, Flags};

/// A bit for each ASCII character. The last also stands for all the others. It may have too many.
type Chars = u128;

const fn range(first: u8, last: u8) -> Chars {
    (Chars::MAX >> (127 - last)) & (Chars::MAX << first)
}

const ANY: Chars = Chars::MAX;
const OTHER: Chars = 1 << 127;
const UPPER: Chars = range(b'A', b'Z');
const DIGITS: Chars = range(b'0', b'9');
const WORD: Chars = DIGITS | UPPER | range(b'a', b'z') | (1 << b'_');
const SPACES: Chars = range(b'\t', b'\r') | (1 << b' ') | OTHER;
const LINE_TERMINATORS: Chars = (1 << b'\n') | (1 << b'\r') | OTHER;

fn negated_if(negate: bool, chars: Chars) -> Chars {
    if negate { !chars | OTHER } else { chars }
}

/// What is known about a word that an earlier loop reads and that leads from that loop to here. Empty if there is none.
#[derive(Copy, Clone, Default)]
struct Pump {
    consists_of: Chars,
    /// It has a character of each of these three.
    rarest: Chars,
    separator: Chars,
    latest: Chars,
}

impl Pump {
    fn of_loop(chars: Chars) -> Pump {
        Pump {
            consists_of: chars,
            rarest: chars,
            separator: chars,
            latest: chars,
        }
    }

    fn or(self, other: Pump) -> Pump {
        Pump {
            consists_of: self.consists_of | other.consists_of,
            rarest: self.rarest | other.rarest,
            separator: self.separator | other.separator,
            latest: self.latest | other.latest,
        }
    }

    fn require(&mut self, chars: Chars) {
        self.latest = chars & self.consists_of;
        if self.latest == 0 {
            *self = Pump::default();
        } else if self.latest.count_ones() < self.rarest.count_ones() {
            self.rarest = self.latest;
        }
        if self.latest & WORD == 0 {
            self.separator = self.latest;
        }
    }

    fn fits(self, chars: Chars) -> bool {
        self.rarest & chars != 0 && self.separator & chars != 0 && self.latest & chars != 0
    }
}

#[derive(Copy, Clone)]
struct Shape {
    all: Chars,
    first: Chars,
    /// What it can go on with where it can also end.
    more: Chars,
    can_be_empty: bool,
    is_deterministic: bool,
    has_loop: bool,
}

const EMPTY: Shape = Shape {
    all: 0,
    first: 0,
    more: 0,
    can_be_empty: true,
    is_deterministic: true,
    has_loop: false,
};

#[derive(Copy, Clone)]
struct Context {
    flags: Flags,
    /// Nothing after it can fail.
    is_last: bool,
    /// In a lookbehind or with other flags. Everything there counts as any character.
    is_opaque: bool,
    /// The product of the least counts around it.
    copies: u32,
    depth: u32,
}

pub(super) fn is_linear(ast: &Ast, flags: Flags) -> bool {
    let mut search = Pump::of_loop(if flags.sticky { 0 } else { ANY });
    let cx = Context {
        flags,
        is_last: true,
        is_opaque: false,
        copies: 1,
        depth: 0,
    };
    shape(ast.pattern(), &mut search, cx).is_some()
}

/// `None` if that takes Unicode's tables.
fn chars(node: Node, flags: Flags) -> Option<Chars> {
    let folded = |first: u32, last: u32| {
        let chars = range(first.min(127) as u8, last.min(127) as u8);
        if !flags.ignore_case {
            return Some(chars);
        }
        let letters = (chars | (chars >> 32)) & UPPER;
        (last < 128 || !(flags.unicode || flags.unicode_sets))
            .then_some(chars | letters | (letters << 32))
    };
    Some(match node.kind() {
        Kind::Character { value } => folded(value, value)?,
        Kind::CharacterClassRange { min, max } => folded(min.character()?, max.character()?)?,
        Kind::CharacterSet(CharacterSet::Any) if flags.dot_all => ANY,
        Kind::CharacterSet(CharacterSet::Any) => negated_if(true, LINE_TERMINATORS),
        Kind::CharacterSet(CharacterSet::Digit { negate }) => negated_if(negate, DIGITS),
        Kind::CharacterSet(CharacterSet::Space { negate }) => negated_if(negate, SPACES),
        Kind::CharacterSet(CharacterSet::Word { negate }) => negated_if(negate, WORD),
        Kind::CharacterClass {
            unicode_sets: false,
            negate,
            elements,
        } => negated_if(
            negate,
            elements
                .iter()
                .try_fold(0, |all, it| Some(all | chars(it, flags)?))?,
        ),
        _ => return None,
    })
}

fn choice(alternatives: Nodes, pump: &mut Pump, mut cx: Context) -> Option<Shape> {
    cx.depth += 1;
    if cx.depth > MAX_DEPTH {
        return None;
    }
    let before = std::mem::take(pump);
    let mut all = Shape {
        can_be_empty: false,
        ..EMPTY
    };
    for alternative in alternatives {
        let mut after = before;
        let it = sequence(alternative.elements(), &mut after, cx)?;
        *pump = pump.or(after);
        all.is_deterministic &= it.is_deterministic
            && all.first & it.first == 0
            && !(all.can_be_empty && it.can_be_empty);
        all.all |= it.all;
        all.first |= it.first;
        all.more |= it.more;
        all.can_be_empty |= it.can_be_empty;
        all.has_loop |= it.has_loop;
    }
    if all.can_be_empty {
        all.more |= all.first;
    }
    Some(all)
}

fn sequence(elements: Nodes, pump: &mut Pump, cx: Context) -> Option<Shape> {
    let is_optional =
        |it: &Node| cx.is_last && matches!(it.kind(), Kind::Quantifier { min: 0, .. });
    let required = elements.len() - elements.iter().rev().take_while(is_optional).count();
    let mut all = EMPTY;
    for (index, element) in elements.iter().enumerate() {
        // The matcher gets only once to where the match cannot fail any more.
        if index >= required {
            *pump = Pump::default();
        }
        let it = shape(
            element,
            pump,
            Context {
                is_last: cx.is_last && index + 1 >= required,
                ..cx
            },
        )?;
        all.is_deterministic &= it.is_deterministic && all.more & it.first == 0;
        all.all |= it.all;
        all.first |= if all.can_be_empty { it.first } else { 0 };
        all.more = it.more | if it.can_be_empty { all.more } else { 0 };
        all.can_be_empty &= it.can_be_empty;
        all.has_loop |= it.has_loop;
    }
    Some(all)
}

/// `None` if it may have an EDA or end an IDA.
fn shape(node: Node, pump: &mut Pump, cx: Context) -> Option<Shape> {
    Some(match node.kind() {
        Kind::Pattern { alternatives }
        | Kind::CapturingGroup { alternatives, .. }
        | Kind::Group {
            modifiers: None,
            alternatives,
        } => choice(alternatives, pump, cx)?,
        Kind::Group { alternatives, .. } => choice(
            alternatives,
            pump,
            Context {
                is_opaque: true,
                ..cx
            },
        )?,
        Kind::Backreference { .. } => return None,
        Kind::Assertion(
            look @ (Assertion::Lookahead { alternatives, .. }
            | Assertion::Lookbehind { alternatives, .. }),
        ) => {
            let is_opaque = cx.is_opaque || matches!(look, Assertion::Lookbehind { .. });
            let mut inside = *pump;
            let body = choice(
                alternatives,
                &mut inside,
                Context {
                    is_last: false,
                    is_opaque,
                    ..cx
                },
            )?;
            if cx.is_opaque {
                *pump = inside;
            }
            Shape {
                is_deterministic: !body.has_loop,
                has_loop: body.has_loop,
                ..EMPTY
            }
        }
        Kind::Assertion(assertion) => {
            match assertion {
                _ if cx.is_opaque => {}
                Assertion::Start if cx.flags.multiline => pump.require(LINE_TERMINATORS),
                Assertion::Start => *pump = Pump::default(),
                Assertion::Word { negate: false } => pump.require(!WORD),
                _ => {}
            }
            EMPTY
        }
        Kind::Quantifier {
            min, max, element, ..
        } => repeat(element, min, max, pump, cx)?,
        _ => {
            let chars = match chars(node, cx.flags) {
                Some(chars) if !cx.is_opaque => chars,
                // It may match strings.
                None if cx.flags.unicode_sets => {
                    return Some(Shape {
                        all: ANY,
                        is_deterministic: false,
                        ..EMPTY
                    });
                }
                _ => ANY,
            };
            pump.require(chars);
            Shape {
                all: chars,
                first: chars,
                can_be_empty: false,
                ..EMPTY
            }
        }
    })
}

fn repeat(element: Node, min: u32, max: u32, pump: &mut Pump, mut cx: Context) -> Option<Shape> {
    cx.copies = cx.copies.saturating_mul(min.max(1));
    let before = *pump;
    let mut body;
    if max <= 1 {
        body = shape(element, pump, cx)?;
    } else {
        body = shape(
            element,
            &mut Pump::default(),
            Context {
                is_last: false,
                ..cx
            },
        )?;
        if !body.is_deterministic
            || body.can_be_empty
            || body.more & body.first != 0
            || cx.copies >= UNBOUNDED_FROM
        {
            return None;
        }
        pump.require(body.first);
        // As for `Model::Looped`.
        let is_group = matches!(
            element.kind(),
            Kind::Group { .. } | Kind::CapturingGroup { .. }
        );
        let count = if is_group { max } else { max - min };
        if body.has_loop || count > SMALL_COUNT {
            // At the end, a loop without loops in it fails in constant time or not at all.
            if before.fits(body.all) && (body.has_loop || !cx.is_last) {
                return None;
            }
            *pump = pump.or(Pump::of_loop(body.all));
            body.has_loop = true;
        }
    }
    if min < max {
        body.is_deterministic &= !body.can_be_empty;
        body.more |= body.first;
    }
    if min == 0 {
        *pump = pump.or(before);
        body.can_be_empty = true;
    }
    Some(body)
}
