//! Values and conditions as the prover sees them. Each is stored once, so equal ones have the same id.
//!
//! Numbers are doubles. A comparison of two that aren't `NaN` is the comparison of real numbers, with the infinities
//! beyond all others ([`Op::AtMost`]). [`Op::Sum`] and the like are exact, and what JavaScript computes is
//! [`Op::Rounded`], about which `laws.rs` says what holds in spite of the rounding.

use super::ir::*;
use crate::util::FxHashMap as HashMap;
use crate::util::SharedSort;
use std::rc::Rc;

#[derive(Copy, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Debug)]
pub(super) struct Term(pub(super) u32);

#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub(super) enum Op {
    Literal(Literal),
    /// A value that nothing is known about but its kind.
    Unknown(u32),
    /// The element that a condition on all elements is about. Those of a condition around it have a lower number.
    Element(u32),

    // Conditions
    Not,
    And,
    Or,
    /// On reals: `a <= b`.
    AtMost,
    IsNaN,
    IsInteger,
    IsFinite,
    /// Of a value that is neither a number nor a string nor a boolean.
    IsTruthy,
    /// The second argument holds for each element of the first.
    Every,

    // Exact numbers
    Sum,
    Negated,
    /// By the literal that is the first argument.
    Scaled,

    // Numbers as JavaScript computes them
    Rounded(Binary),
    Applied(Library),

    // Parts
    /// What an array holds at some time. The second argument is the time.
    Contents,
    /// An array that holds the first argument until the time isn't the second one any more.
    Fresh,
    /// An array with these elements.
    List,
    /// An array and one more element.
    Append,
    Join,
    /// Some of the elements of the first argument.
    Slice,
    /// The elements before an index.
    Prefix,
    /// An array in which the element at an index is another one.
    Updated,
    /// An array, and what the new elements are made of `Element`.
    Mapped,
    Filtered,
    Length,
    At,
    Property(Rc<str>),
    /// An element for which a condition on all elements doesn't hold, if there is one.
    Witness,
    /// `condition ? a : b`
    If,
    /// The first argument, which is of this kind here.
    As(Kind),
    /// A function that gives the same for the same arguments.
    Function(Rc<str>),
}

#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub(super) struct Node {
    pub(super) op: Op,
    pub(super) args: Rc<[Term]>,
    pub(super) kind: Kind,
}

#[derive(Default)]
pub(super) struct Terms {
    nodes: Vec<Node>,
    ids: HashMap<Node, Term>,
    unknowns: u32,
    /// What `is_nan` and `is_integer` gave.
    tests: HashMap<(Term, bool), Term>,
}

pub(super) const EXACT: f64 = 9007199254740992.0;
/// Far from what isn't finite.
pub(super) const SMALL: f64 = 1152921504606846976.0;

impl Terms {
    pub(super) fn node(&self, term: Term) -> &Node {
        &self.nodes[term.0 as usize]
    }

    #[optimize(size)]
    pub(super) fn kind(&self, term: Term) -> Kind {
        self.node(term).kind.clone()
    }

    pub(super) fn is_number(&self, term: Term) -> bool {
        self.node(term).kind == Kind::Number
    }

    #[optimize(size)]
    pub(super) fn add(&mut self, op: Op, args: &[Term], kind: Kind) -> Term {
        let node = Node {
            op,
            args: args.into(),
            kind,
        };
        if let Some(&known) = self.ids.get(&node) {
            return known;
        }
        let id = Term(self.nodes.len() as u32);
        self.nodes.push(node.clone());
        self.ids.insert(node, id);
        id
    }

    pub(super) fn count_of_unknowns(&self) -> u32 {
        self.unknowns
    }

    /// Whether `term` has an unknown value that was made after the first `count`.
    pub(super) fn has_unknown_after(&self, term: Term, count: u32) -> bool {
        let (mut open, mut seen) = (vec![term], HashMap::default());
        while let Some(next) = open.pop() {
            if seen.insert(next, ()).is_some() {
                continue;
            }
            let node = self.node(next);
            if matches!(node.op, Op::Unknown(it) if it > count) {
                return true;
            }
            open.extend(node.args.iter());
        }
        false
    }

    /// There are so many that going on would take too long.
    pub(super) fn are_too_many(&self) -> bool {
        self.nodes.len() > 100_000
    }

    #[optimize(size)]
    pub(super) fn unknown(&mut self, kind: &Kind) -> Term {
        self.unknowns += 1;
        self.add(Op::Unknown(self.unknowns), &[], kind.base())
    }

    #[inline(never)]
    pub(super) fn literal(&mut self, literal: &Literal) -> Term {
        let kind = Kind::Literal(literal.clone()).base();
        // `-0 === 0`, and nothing here tells them apart.
        let literal = match literal {
            Literal::Number(bits) if f64::from_bits(*bits) == 0.0 => Literal::number(0.0),
            other => other.clone(),
        };
        self.add(Op::Literal(literal), &[], kind)
    }

    #[inline(never)]
    pub(super) fn number(&mut self, value: f64) -> Term {
        self.literal(&Literal::number(value))
    }

    pub(super) fn boolean(&mut self, value: bool) -> Term {
        self.literal(&Literal::Boolean(value))
    }

    #[inline(never)]
    pub(super) fn as_number(&self, term: Term) -> Option<f64> {
        match self.node(term).op {
            Op::Literal(Literal::Number(it)) => Some(f64::from_bits(it)),
            _ => None,
        }
    }

    #[inline(never)]
    pub(super) fn as_boolean(&self, term: Term) -> Option<bool> {
        match self.node(term).op {
            Op::Literal(Literal::Boolean(it)) => Some(it),
            _ => None,
        }
    }

    // ───────────────────────────── conditions ─────────────────────────────

    #[inline(never)]
    pub(super) fn not(&mut self, term: Term) -> Term {
        match (&self.node(term).op, self.as_boolean(term)) {
            (_, Some(it)) => self.boolean(!it),
            (Op::Not, _) => self.node(term).args[0],
            _ => self.add(Op::Not, &[term], Kind::Boolean),
        }
    }

    #[inline(never)]
    pub(super) fn all(&mut self, parts: &[Term]) -> Term {
        self.joined(Op::And, parts, false)
    }

    #[inline(never)]
    pub(super) fn any(&mut self, parts: &[Term]) -> Term {
        self.joined(Op::Or, parts, true)
    }

    /// `decides`: the part that decides about the whole.
    #[optimize(size)]
    fn joined(&mut self, op: Op, parts: &[Term], decides: bool) -> Term {
        let mut all: Vec<Term> = Vec::new();
        for &part in parts {
            match self.as_boolean(part) {
                Some(it) if it == decides => return part,
                Some(_) => {}
                None if self.node(part).op == op => all.extend(self.node(part).args.iter()),
                None => all.push(part),
            }
        }
        all.shared_sort_unstable();
        all.dedup();
        for &part in &all {
            if self.node(part).op == Op::Not && all.binary_search(&self.node(part).args[0]).is_ok()
            {
                return self.boolean(decides);
            }
        }
        match all[..] {
            [] => self.boolean(!decides),
            [only] => only,
            _ => self.add(op, &all, Kind::Boolean),
        }
    }

    #[inline(never)]
    pub(super) fn implies(&mut self, when: &[Term], then: Term) -> Term {
        let when = self.all(when);
        let not = self.not(when);
        self.any(&[not, then])
    }

    pub(super) fn equivalent(&mut self, a: Term, b: Term) -> Term {
        let there = self.implies(&[a], b);
        let back = self.implies(&[b], a);
        self.all(&[there, back])
    }

    // ───────────────────────────── numbers ─────────────────────────────

    #[inline(never)]
    pub(super) fn at_most(&mut self, a: Term, b: Term) -> Term {
        if a == b {
            return self.boolean(true);
        }
        match (self.as_number(a), self.as_number(b)) {
            (Some(a), Some(b)) if !a.is_nan() && !b.is_nan() => return self.boolean(a <= b),
            (Some(f64::NEG_INFINITY), _) | (_, Some(f64::INFINITY)) => return self.boolean(true),
            _ => {}
        }
        self.add(Op::AtMost, &[a, b], Kind::Boolean)
    }

    #[inline(never)]
    pub(super) fn below(&mut self, a: Term, b: Term) -> Term {
        let back = self.at_most(b, a);
        self.not(back)
    }

    /// Equal as reals, or as whatever else they are.
    #[inline(never)]
    pub(super) fn equal(&mut self, a: Term, b: Term) -> Term {
        let there = self.at_most(a, b);
        let back = self.at_most(b, a);
        self.all(&[there, back])
    }

    #[optimize(size)]
    #[inline(never)]
    pub(super) fn is_nan(&mut self, term: Term) -> Term {
        if let Some(&known) = self.tests.get(&(term, false)) {
            return known;
        }
        let result = self.new_is_nan(term);
        self.tests.insert((term, false), result);
        result
    }

    #[optimize(size)]
    fn new_is_nan(&mut self, term: Term) -> Term {
        let node = self.node(term);
        let known = match &node.op {
            Op::Literal(Literal::Number(it)) => Some(f64::from_bits(*it).is_nan()),
            Op::Length | Op::Sum | Op::Scaled => Some(false),
            Op::Negated => {
                let inner = node.args[0];
                return self.is_nan(inner);
            }
            Op::If => {
                let args = Rc::clone(&node.args);
                let (a, b) = (self.is_nan(args[1]), self.is_nan(args[2]));
                return self.choose(args[0], a, b);
            }
            _ if node.kind != Kind::Number => Some(false),
            _ => None,
        };
        match known {
            Some(known) => self.boolean(known),
            None => self.add(Op::IsNaN, &[term], Kind::Boolean),
        }
    }

    #[optimize(size)]
    #[inline(never)]
    pub(super) fn is_integer(&mut self, term: Term) -> Term {
        if let Some(&known) = self.tests.get(&(term, true)) {
            return known;
        }
        let result = self.new_is_integer(term);
        self.tests.insert((term, true), result);
        result
    }

    #[optimize(size)]
    fn new_is_integer(&mut self, term: Term) -> Term {
        let node = self.node(term);
        let known = match &node.op {
            Op::Literal(Literal::Number(it)) => {
                let it = f64::from_bits(*it);
                Some(it.is_finite() && it.fract() == 0.0)
            }
            Op::Length => Some(true),
            Op::Sum => {
                // Code that can't be reached can add up anything.
                let args = Rc::clone(&node.args);
                let (a, b) = (self.is_integer(args[0]), self.is_integer(args[1]));
                let both = self.all(&[a, b]);
                let other = self.add(Op::IsInteger, &[term], Kind::Boolean);
                return self.any(&[both, other]);
            }
            Op::Negated => {
                let inner = node.args[0];
                return self.is_integer(inner);
            }
            Op::If => {
                let args = Rc::clone(&node.args);
                let (a, b) = (self.is_integer(args[1]), self.is_integer(args[2]));
                return self.choose(args[0], a, b);
            }
            _ if node.kind != Kind::Number => Some(false),
            _ => None,
        };
        match known {
            Some(known) => self.boolean(known),
            None => self.add(Op::IsInteger, &[term], Kind::Boolean),
        }
    }

    #[optimize(size)]
    #[inline(never)]
    pub(super) fn is_finite(&mut self, term: Term) -> Term {
        let node = self.node(term);
        match &node.op {
            Op::Literal(Literal::Number(it)) => {
                let is_finite = f64::from_bits(*it).is_finite();
                self.boolean(is_finite)
            }
            Op::Length => self.boolean(true),
            Op::Sum => {
                let args = Rc::clone(&node.args);
                let (a, b) = (self.is_finite(args[0]), self.is_finite(args[1]));
                self.all(&[a, b])
            }
            Op::Negated => {
                let inner = node.args[0];
                self.is_finite(inner)
            }
            _ if node.kind != Kind::Number => self.boolean(false),
            _ => self.add(Op::IsFinite, &[term], Kind::Boolean),
        }
    }

    /// An integer that a sum with another one is exact for, if that is one too.
    pub(super) fn is_exact(&mut self, term: Term) -> Term {
        let (low, high) = (self.number(-EXACT), self.number(EXACT));
        let is_integer = self.is_integer(term);
        let is_above = self.at_most(low, term);
        let is_below = self.at_most(term, high);
        self.all(&[is_integer, is_above, is_below])
    }

    #[optimize(size)]
    #[inline(never)]
    pub(super) fn sum(&mut self, a: Term, b: Term) -> Term {
        match (self.as_number(a), self.as_number(b)) {
            (Some(0.0), _) => return b,
            (_, Some(0.0)) => return a,
            (Some(a), Some(b))
                if a.abs() + b.abs() <= EXACT && (a.fract(), b.fract()) == (0.0, 0.0) =>
            {
                return self.number(a + b);
            }
            _ => {}
        }
        // `(a + 1) + 1`
        if let (Op::Sum, Some(more)) = (&self.node(a).op, self.as_number(b)) {
            let args = Rc::clone(&self.node(a).args);
            if let Some(known) = self.as_number(args[1])
                && (known.abs() + more.abs()) < EXACT
                && (known.fract(), more.fract()) == (0.0, 0.0)
            {
                let more = self.number(known + more);
                return self.sum(args[0], more);
            }
        }
        let (a, b) = match self.as_number(a) {
            Some(_) => (b, a),
            None => (a, b),
        };
        self.add(Op::Sum, &[a, b], Kind::Number)
    }

    pub(super) fn negated(&mut self, term: Term) -> Term {
        match (self.as_number(term), &self.node(term).op) {
            (Some(it), _) => self.number(-it),
            (_, Op::Negated) => self.node(term).args[0],
            _ => self.add(Op::Negated, &[term], Kind::Number),
        }
    }

    pub(super) fn difference(&mut self, a: Term, b: Term) -> Term {
        let b = self.negated(b);
        self.sum(a, b)
    }

    pub(super) fn scaled(&mut self, by: f64, term: Term) -> Term {
        let by = self.number(by);
        self.add(Op::Scaled, &[by, term], Kind::Number)
    }

    #[optimize(size)]
    pub(super) fn choose(&mut self, test: Term, yes: Term, no: Term) -> Term {
        match self.as_boolean(test) {
            Some(true) => return yes,
            Some(false) => return no,
            None if yes == no => return yes,
            None => {}
        }
        if self.kind(yes) == Kind::Boolean && self.kind(no) == Kind::Boolean {
            let not = self.not(test);
            let there = self.all(&[test, yes]);
            let back = self.all(&[not, no]);
            return self.any(&[there, back]);
        }
        // `[]` can be any array.
        let (yes, no) = (self.like(yes, no), self.like(no, yes));
        let kind = match self.kind(yes) == self.kind(no) {
            true => self.kind(yes),
            false => Kind::Other,
        };
        self.add(Op::If, &[test, yes, no], kind)
    }

    /// `value`, which is of `kind`.
    #[optimize(size)]
    pub(super) fn narrowed(&mut self, value: Term, kind: &Kind) -> Term {
        if self.kind(value) == *kind || *kind == Kind::Other {
            return value;
        }
        if self.node(value).op == Op::If {
            let args = Rc::clone(&self.node(value).args);
            let (yes, no) = (self.narrowed(args[1], kind), self.narrowed(args[2], kind));
            return self.choose(args[0], yes, no);
        }
        self.add(Op::As(kind.clone()), &[value], kind.clone())
    }

    /// `[]` as an array of the kind that `other` is.
    fn like(&mut self, term: Term, other: Term) -> Term {
        let node = self.node(term);
        let kind = self.kind(other);
        match node.op {
            Op::List if node.args.is_empty() && matches!(kind, Kind::Array(_)) => {
                self.add(Op::List, &[], kind)
            }
            _ => term,
        }
    }

    // ───────────────────────────── operators ─────────────────────────────

    /// `a < b`, and `a <= b` if `or_equal`.
    #[optimize(size)]
    pub(super) fn compared(&mut self, a: Term, b: Term, or_equal: bool) -> Term {
        if !self.is_number(a) || !self.is_number(b) {
            let name = if or_equal { "<=" } else { "<" };
            return self.add(Op::Function(name.into()), &[a, b], Kind::Boolean);
        }
        let (nan_a, nan_b) = (self.is_nan(a), self.is_nan(b));
        let (ok_a, ok_b) = (self.not(nan_a), self.not(nan_b));
        let order = match or_equal {
            true => self.at_most(a, b),
            false => self.below(a, b),
        };
        self.all(&[ok_a, ok_b, order])
    }

    /// `a === b`
    #[optimize(size)]
    pub(super) fn same(&mut self, a: Term, b: Term) -> Term {
        let (kind_a, kind_b) = (self.kind(a), self.kind(b));
        match (&kind_a, &kind_b) {
            (Kind::Number, Kind::Number) => {
                let nan = self.is_nan(a);
                let is_number = self.not(nan);
                let nan = self.is_nan(b);
                let is_number_too = self.not(nan);
                let equal = self.equal(a, b);
                self.all(&[is_number, is_number_too, equal])
            }
            (Kind::Boolean, Kind::Boolean) => self.equivalent(a, b),
            (Kind::String | Kind::Other, Kind::String | Kind::Other) => {
                let literals = (&self.node(a).op, &self.node(b).op);
                if let (Op::Literal(a), Op::Literal(b)) = literals {
                    let is_same = a == b;
                    return self.boolean(is_same);
                }
                let is_literal =
                    matches!(literals.0, Op::Literal(_)) || matches!(literals.1, Op::Literal(_));
                let equal = self.equal(a, b);
                if is_literal || kind_a == Kind::String || kind_b == Kind::String {
                    return equal;
                }
                // It can be `NaN`, which isn't the same as itself.
                let nan = self.add(Op::Function("is NaN".into()), &[a.min(b)], Kind::Boolean);
                let is_other = self.not(nan);
                self.all(&[equal, is_other])
            }
            (
                Kind::Number | Kind::String | Kind::Boolean,
                Kind::Number | Kind::String | Kind::Boolean,
            ) => self.boolean(false),
            _ => {
                let (a, b) = (a.min(b), a.max(b));
                self.add(Op::Function("===".into()), &[a, b], Kind::Boolean)
            }
        }
    }

    #[optimize(size)]
    pub(super) fn is_truthy(&mut self, term: Term) -> Term {
        match self.kind(term) {
            Kind::Boolean => term,
            Kind::Number => {
                let nan = self.is_nan(term);
                let zero = self.number(0.0);
                let is_zero = self.equal(term, zero);
                let either = self.any(&[nan, is_zero]);
                self.not(either)
            }
            Kind::String => {
                let empty = self.literal(&Literal::String("".into()));
                let is_empty = self.same(term, empty);
                self.not(is_empty)
            }
            Kind::Array(_) | Kind::Object(_) => self.boolean(true),
            _ => match &self.node(term).op {
                Op::Literal(Literal::Undefined | Literal::Null) => self.boolean(false),
                _ => self.add(Op::IsTruthy, &[term], Kind::Boolean),
            },
        }
    }

    // ───────────────────────────── arrays and strings ─────────────────────────────

    #[optimize(size)]
    pub(super) fn length(&mut self, of: Term) -> Term {
        let args = Rc::clone(&self.node(of).args);
        match &self.node(of).op {
            Op::Literal(Literal::String(it)) => {
                let length = it.encode_utf16().count();
                self.number(length as f64)
            }
            Op::List => self.number(args.len() as f64),
            Op::Append => {
                let before = self.length(args[0]);
                let one = self.number(1.0);
                self.sum(before, one)
            }
            Op::Mapped | Op::Updated => self.length(args[0]),
            Op::If => {
                let (yes, no) = (self.length(args[1]), self.length(args[2]));
                self.choose(args[0], yes, no)
            }
            Op::Join => {
                let (a, b) = (self.length(args[0]), self.length(args[1]));
                self.sum(a, b)
            }
            _ => self.add(Op::Length, &[of], Kind::Number),
        }
    }

    /// `condition`, which is about `Element(level)`, holds for each element of `of`.
    #[optimize(size)]
    pub(super) fn every(&mut self, of: Term, condition: Term, level: u32) -> Term {
        if self.as_boolean(condition) == Some(true) {
            return condition;
        }
        let args = Rc::clone(&self.node(of).args);
        // A condition on numbers says nothing about something else.
        let kind = self.element_kind(of);
        let is_alike = |terms: &Terms, it: Term| terms.kind(it) == kind;
        match &self.node(of).op {
            Op::List if args.iter().all(|&it| is_alike(self, it)) => {
                let each: Vec<Term> = args
                    .iter()
                    .map(|&it| self.replaced(condition, level, it))
                    .collect();
                self.all(&each)
            }
            Op::Append if is_alike(self, args[1]) => {
                let before = self.every(args[0], condition, level);
                let last = self.replaced(condition, level, args[1]);
                self.all(&[before, last])
            }
            Op::Join if self.element_kind(args[0]) == self.element_kind(args[1]) => {
                let (a, b) = (
                    self.every(args[0], condition, level),
                    self.every(args[1], condition, level),
                );
                self.all(&[a, b])
            }
            Op::If => {
                let (yes, no) = (
                    self.every(args[1], condition, level),
                    self.every(args[2], condition, level),
                );
                self.choose(args[0], yes, no)
            }
            // `args[1]` is about an element of the list that it was made of.
            Op::Filtered if self.level_of(of) == Some(level) => {
                let condition = self.implies(&[args[1]], condition);
                self.every(args[0], condition, level)
            }
            Op::Mapped if self.level_of(of) == Some(level) && is_alike(self, args[1]) => {
                let condition = self.replaced(condition, level, args[1]);
                self.every(args[0], condition, level)
            }
            _ => {
                let level = self.number(f64::from(level));
                self.add(Op::Every, &[of, condition, level], Kind::Boolean)
            }
        }
    }

    pub(super) fn is_inside(&mut self, list: Term, index: Term) -> Term {
        let zero = self.number(0.0);
        let length = self.length(list);
        let is_integer = self.is_integer(index);
        let above = self.at_most(zero, index);
        let below = self.below(index, length);
        self.all(&[is_integer, above, below])
    }

    /// The element at an index that is inside of the array.
    #[optimize(size)]
    pub(super) fn at(&mut self, list: Term, index: Term) -> Term {
        let args = Rc::clone(&self.node(list).args);
        match &self.node(list).op {
            Op::List => {
                let place = self.as_number(index).map(|it| it as usize);
                if let Some(&known) = place.and_then(|it| args.get(it)) {
                    return known;
                }
            }
            Op::Append => {
                let before = self.length(args[0]);
                let is_last = self.equal(index, before);
                let other = self.at(args[0], index);
                return self.choose(is_last, args[1], other);
            }
            Op::Updated => {
                let is_new = self.equal(index, args[1]);
                let other = self.at(args[0], index);
                return self.choose(is_new, args[2], other);
            }
            Op::Prefix => return self.at(args[0], index),
            Op::Mapped => {
                let of = self.at(args[0], index);
                let level = self.level_of(list).unwrap_or_default();
                return self.replaced(args[1], level, of);
            }
            _ => {}
        }
        let kind = match self.kind(list) {
            Kind::Array(of) => of.base(),
            Kind::String => Kind::String,
            _ => Kind::Other,
        };
        self.add(Op::At, &[list, index], kind)
    }

    /// The same value, also if it's `NaN`.
    #[optimize(size)]
    pub(super) fn identical(&mut self, a: Term, b: Term) -> Term {
        match (self.kind(a), self.kind(b)) {
            (Kind::Number, Kind::Number) => {
                let equal = self.equal(a, b);
                let (nan_a, nan_b) = (self.is_nan(a), self.is_nan(b));
                let nan = self.equivalent(nan_a, nan_b);
                let (whole_a, whole_b) = (self.is_integer(a), self.is_integer(b));
                let whole = self.equivalent(whole_a, whole_b);
                self.all(&[equal, nan, whole])
            }
            (Kind::Boolean, Kind::Boolean) => self.equivalent(a, b),
            (a_kind, b_kind) if a_kind == b_kind => self.equal(a, b),
            _ => self.boolean(true),
        }
    }

    /// The level of the element that `Filtered` and `Mapped` are about.
    /// Whether `term` depends on the element of a condition around it.
    #[optimize(size)]
    fn has_element(&self, term: Term, level: u32) -> bool {
        let (mut open, mut seen) = (vec![term], HashMap::default());
        while let Some(next) = open.pop() {
            if seen.insert(next, ()).is_some() {
                continue;
            }
            let node = self.node(next);
            if node.op == Op::Element(level) {
                return true;
            }
            let has_own = matches!(node.op, Op::Every | Op::Mapped | Op::Filtered)
                && self.level_of(next) == Some(level);
            let args = node.args.iter().enumerate();
            open.extend(args.filter(|it| !has_own || it.0 != 1).map(|it| *it.1));
        }
        false
    }

    fn level_of(&self, term: Term) -> Option<u32> {
        let level = *self.node(term).args.get(2)?;
        self.as_number(level).map(|it| it as u32)
    }

    pub(super) fn element_kind(&self, list: Term) -> Kind {
        match &self.node(list).kind {
            Kind::Array(of) => of.base(),
            _ => Kind::Other,
        }
    }

    /// `term` with `by` in the place of `Element(level)`.
    pub(super) fn replaced(&mut self, term: Term, level: u32, by: Term) -> Term {
        self.replaced_in(term, level, by, &mut HashMap::default())
    }

    #[optimize(size)]
    fn replaced_in(
        &mut self,
        term: Term,
        level: u32,
        by: Term,
        known: &mut HashMap<Term, Term>,
    ) -> Term {
        if let Some(&known) = known.get(&term) {
            return known;
        }
        let Node { op, args, kind } = self.node(term).clone();
        if op == Op::Element(level) {
            return by;
        }
        if args.is_empty() {
            return term;
        }
        // A condition on all elements of another array has an `Element` of its own.
        let own = match op {
            Op::Every | Op::Mapped | Op::Filtered => self.level_of(term),
            _ => None,
        };
        let has_own = own == Some(level);
        // The element in `by` would become that of this condition.
        if let Some(own) = own.filter(|it| *it != level)
            && self.has_element(by, own)
            && self.has_element(args[1], level)
        {
            let new = self.unknown(&kind);
            known.insert(term, new);
            return new;
        }
        let new: Vec<Term> = (args.iter().enumerate())
            .map(|(index, &it)| match has_own && index == 1 {
                true => it,
                false => self.replaced_in(it, level, by, known),
            })
            .collect();
        let new = match *new == *args {
            true => term,
            false => self.rebuilt(op, &new, kind),
        };
        known.insert(term, new);
        new
    }

    #[optimize(size)]
    fn rebuilt(&mut self, op: Op, args: &[Term], kind: Kind) -> Term {
        match op {
            Op::Not => self.not(args[0]),
            Op::And => self.all(args),
            Op::Or => self.any(args),
            Op::AtMost => self.at_most(args[0], args[1]),
            Op::IsNaN => self.is_nan(args[0]),
            Op::IsInteger => self.is_integer(args[0]),
            Op::IsFinite => self.is_finite(args[0]),
            Op::IsTruthy => self.is_truthy(args[0]),
            Op::Sum => self.sum(args[0], args[1]),
            Op::Negated => self.negated(args[0]),
            Op::If => self.choose(args[0], args[1], args[2]),
            Op::Length => self.length(args[0]),
            Op::Every => {
                let level = self.as_number(args[2]).unwrap_or_default() as u32;
                self.every(args[0], args[1], level)
            }
            op => self.add(op, args, kind),
        }
    }
}
