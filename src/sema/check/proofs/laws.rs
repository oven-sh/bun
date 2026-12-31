//! What holds of each term besides what it's made of. The solver is told about the terms that a question is about.

use super::ir::*;
use super::term::*;
use std::rc::Rc;

impl Terms {
    /// `when` implies `then`.
    #[inline(never)]
    fn law(&mut self, laws: &mut Vec<Term>, when: &[Term], then: &[Term]) {
        let then = self.all(then);
        let law = self.implies(when, then);
        if self.as_boolean(law) != Some(true) {
            laws.push(law);
        }
    }

    #[optimize(size)]
    pub(super) fn laws_of(&mut self, term: Term, laws: &mut Vec<Term>) {
        let Node { op, args, kind } = self.node(term).clone();
        if kind == Kind::Number
            && !matches!(op, Op::Literal(_) | Op::Sum | Op::Negated | Op::Scaled)
        {
            self.laws_of_number(term, laws);
        }
        match op {
            Op::Rounded(op) => self.laws_of_operator(term, op, args[0], args[1], laws),
            Op::Applied(function) => self.laws_of_function(term, function, &args, laws),
            Op::Length => {
                let zero = self.number(0.0);
                let most = self.number(4294967295.0);
                let is_above = self.at_most(zero, term);
                let is_below = self.at_most(term, most);
                self.law(laws, &[], &[is_above, is_below]);
                if self.kind(args[0]) == Kind::String {
                    let is_empty = self.literal(&Literal::String("".into()));
                    let is_empty = self.same(args[0], is_empty);
                    let is_zero = self.equal(term, zero);
                    let law = self.equivalent(is_empty, is_zero);
                    laws.push(law);
                }
                let of = self.node(args[0]).clone();
                if matches!(of.op, Op::Filtered | Op::Slice) {
                    let whole = self.length(of.args[0]);
                    let is_part = self.at_most(term, whole);
                    self.law(laws, &[], &[is_part]);
                }
                if of.op == Op::Prefix {
                    let whole = self.length(of.args[0]);
                    let (above, below) = (
                        self.at_most(zero, of.args[1]),
                        self.at_most(of.args[1], whole),
                    );
                    let same = self.equal(term, of.args[1]);
                    let is_whole = self.is_integer(of.args[1]);
                    self.law(laws, &[is_whole, above, below], &[same]);
                }
            }
            // `x === 0`
            Op::AtMost => {
                let (value, literal) = (args[0], args[1]);
                let is_whole = self.as_number(literal).is_some_and(|it| it.fract() == 0.0);
                if is_whole
                    && matches!(
                        self.node(value).op,
                        Op::Unknown(_) | Op::As(_) | Op::Property(_)
                    )
                    && self.is_number(value)
                {
                    let (nan, integer) = (self.is_nan(value), self.is_integer(value));
                    let is_number = self.not(nan);
                    let above = self.at_most(literal, value);
                    self.law(laws, &[is_number, term, above], &[integer]);
                }
            }
            Op::IsTruthy => {
                for nothing in [Literal::Undefined, Literal::Null] {
                    let nothing = self.literal(&nothing);
                    let is_nothing = self.same(args[0], nothing);
                    let is_something = self.not(is_nothing);
                    self.law(laws, &[term], &[is_something]);
                }
            }
            Op::If => {
                let not = self.not(args[0]);
                let same = self.equal(term, args[1]);
                self.law(laws, &[args[0]], &[same]);
                let same = self.equal(term, args[2]);
                self.law(laws, &[not], &[same]);
            }
            Op::Every => {
                let level = self.as_number(args[2]).unwrap_or_default() as u32;
                let zero = self.number(0.0);
                let length = self.length(args[0]);
                let is_empty = self.at_most(length, zero);
                self.law(laws, &[is_empty], &[term]);
                let witness = self.witness(term);
                let holds = self.replaced(args[1], level, witness);
                let fails = self.not(holds);
                let not = self.not(term);
                self.law(laws, &[not], &[fails]);
                self.laws_of_part(term, args[0], args[1], level, laws);
            }
            _ => {}
        }
    }

    /// `every` is about `list`, which is a part of another one or made of it.
    #[optimize(size)]
    fn laws_of_part(
        &mut self,
        every: Term,
        list: Term,
        condition: Term,
        level: u32,
        laws: &mut Vec<Term>,
    ) {
        let Node { op, args, .. } = self.node(list).clone();
        match op {
            Op::Slice => {
                let whole = self.every(args[0], condition, level);
                self.law(laws, &[whole], &[every]);
            }
            Op::Updated => {
                let whole = self.every(args[0], condition, level);
                let new = self.replaced(condition, level, args[2]);
                self.law(laws, &[whole, new], &[every]);
            }
            Op::Prefix => {
                let zero = self.number(0.0);
                let (of, end) = (args[0], args[1]);
                let length = self.length(of);
                let whole = self.every(of, condition, level);
                let is_all = self.at_most(length, end);
                let same = self.equivalent(every, whole);
                self.law(laws, &[is_all], &[same]);
                let is_none = self.at_most(end, zero);
                self.law(laws, &[is_none], &[every]);
                self.law(laws, &[whole], &[every]);
                let Node {
                    op: Op::Sum,
                    args: parts,
                    ..
                } = self.node(end).clone()
                else {
                    return;
                };
                if self
                    .as_number(parts[1])
                    .is_none_or(|it| it < 1.0 || it.fract() != 0.0)
                {
                    return;
                }
                let one = self.number(-1.0);
                let last = self.sum(end, one);
                let (above, below) = (self.at_most(zero, last), self.below(last, length));
                let is_integer = self.is_integer(last);
                let shorter = self.add(Op::Prefix, &[of, last], self.kind(of));
                let before = self.every(shorter, condition, level);
                let element = self.at(of, last);
                let holds = self.replaced(condition, level, element);
                let both = self.all(&[before, holds]);
                let same = self.equivalent(every, both);
                self.law(laws, &[above, below, is_integer], &[same]);
            }
            _ => {}
        }
    }

    pub(super) fn witness(&mut self, every: Term) -> Term {
        let list = self.node(every).args[0];
        let kind = match self.kind(list) {
            Kind::Array(of) => of.base(),
            _ => Kind::Other,
        };
        self.add(Op::Witness, &[every], kind)
    }

    /// `every` holds, so it holds for `element`, if `is_there`.
    #[optimize(size)]
    pub(super) fn law_of_element(
        &mut self,
        every: Term,
        element: Term,
        is_there: Term,
        laws: &mut Vec<Term>,
    ) {
        let args = Rc::clone(&self.node(every).args);
        let level = self.as_number(args[2]).unwrap_or_default() as u32;
        let holds = self.replaced(args[1], level, element);
        self.law(laws, &[every, is_there], &[holds]);
    }

    #[optimize(size)]
    fn laws_of_number(&mut self, term: Term, laws: &mut Vec<Term>) {
        let (is_nan, is_integer) = (self.is_nan(term), self.is_integer(term));
        let is_finite = self.is_finite(term);
        let is_number = self.not(is_nan);
        self.law(laws, &[is_integer], &[is_finite]);
        self.law(laws, &[is_finite], &[is_number]);
        let (low, high) = (self.number(-SMALL), self.number(SMALL));
        let (above, below) = (self.at_most(low, term), self.at_most(term, high));
        self.law(laws, &[is_number, above, below], &[is_finite]);
    }

    #[optimize(size)]
    fn laws_of_operator(&mut self, t: Term, op: Binary, x: Term, y: Term, laws: &mut Vec<Term>) {
        let zero = self.number(0.0);
        let one = self.number(1.0);
        let (finite_x, finite_y) = (self.is_finite(x), self.is_finite(y));
        let (whole_x, whole_y) = (self.is_integer(x), self.is_integer(y));
        let (nan_x, nan_y, nan) = (self.is_nan(x), self.is_nan(y), self.is_nan(t));
        let (number_x, number_y) = (self.not(nan_x), self.not(nan_y));
        let is_number = self.not(nan);
        let (is_finite, is_whole) = (self.is_finite(t), self.is_integer(t));
        let (x_up, x_down) = (self.at_most(zero, x), self.at_most(x, zero));
        let (y_up, y_down) = (self.at_most(zero, y), self.at_most(y, zero));
        let (t_up, t_down) = (self.at_most(zero, t), self.at_most(t, zero));
        // What lies between 0 and a finite number is finite.
        let (under, over) = (self.at_most(t, x), self.at_most(x, t));
        self.law(laws, &[is_number, finite_x, t_up, under], &[is_finite]);
        self.law(laws, &[is_number, finite_x, t_down, over], &[is_finite]);
        match op {
            Binary::Add | Binary::Sub => {
                self.law(laws, &[nan_x], &[nan]);
                self.law(laws, &[nan_y], &[nan]);
                self.law(laws, &[finite_x, finite_y], &[is_number]);
                self.law(laws, &[whole_x, whole_y, is_finite], &[is_whole]);
                let (more, less) = match op {
                    Binary::Add => (y_up, y_down),
                    _ => (y_down, y_up),
                };
                // Adding to something doesn't make it smaller, whatever the rounding does.
                let (grows, shrinks) = (self.at_most(x, t), self.at_most(t, x));
                self.law(laws, &[finite_x, finite_y, more], &[grows]);
                self.law(laws, &[finite_x, finite_y, less], &[shrinks]);
                self.law(
                    laws,
                    &[number_x, number_y, x_up, more],
                    &[is_number, grows, t_up],
                );
                self.law(
                    laws,
                    &[number_x, number_y, x_down, less],
                    &[is_number, shrinks, t_down],
                );
                if op == Binary::Add {
                    let (grows, shrinks) = (self.at_most(y, t), self.at_most(t, y));
                    self.law(laws, &[finite_x, finite_y, x_up], &[grows]);
                    self.law(laws, &[finite_x, finite_y, x_down], &[shrinks]);
                    self.law(laws, &[number_x, number_y, x_up, y_up], &[grows]);
                    self.law(laws, &[number_x, number_y, x_down, y_down], &[shrinks]);
                    let other = self.negated(y);
                    let (is_more, is_less) = (self.at_most(other, x), self.at_most(x, other));
                    self.law(laws, &[finite_x, finite_y, is_more], &[t_up]);
                    self.law(laws, &[finite_x, finite_y, is_less], &[t_down]);
                    for (factor, by) in [(1.0, EXACT), (-1.0, EXACT)] {
                        let (limit, twice) =
                            (self.number(factor * by), self.number(2.0 * factor * by));
                        let within = |terms: &mut Terms, it: Term, limit: Term| match factor > 0.0 {
                            true => terms.at_most(it, limit),
                            false => terms.at_most(limit, it),
                        };
                        let are_small = [within(self, x, limit), within(self, y, limit)];
                        let is_small = within(self, t, twice);
                        let when = [finite_x, finite_y, are_small[0], are_small[1]];
                        self.law(laws, &when, &[is_small]);
                    }
                } else {
                    let (is_less, is_more) = (self.at_most(x, y), self.at_most(y, x));
                    self.law(laws, &[finite_x, finite_y, is_less], &[t_down]);
                    self.law(laws, &[finite_x, finite_y, is_more], &[t_up]);
                }
                // What is added is less than half of what the largest number would be rounded by.
                for (value, other) in [(x, finite_y), (y, finite_x)] {
                    if self.as_number(value).is_some_and(|it| it.abs() <= EXACT) {
                        self.law(laws, &[other], &[is_finite]);
                    }
                }
                let exact = match op {
                    Binary::Add => self.sum(x, y),
                    _ => self.difference(x, y),
                };
                let (low, high) = (self.number(-EXACT), self.number(EXACT));
                let (above, below) = (self.at_most(low, exact), self.at_most(exact, high));
                let same = self.equal(t, exact);
                self.law(laws, &[whole_x, whole_y, above, below], &[same, is_whole]);
            }
            Binary::Mul => {
                self.law(laws, &[nan_x], &[nan]);
                self.law(laws, &[nan_y], &[nan]);
                self.law(laws, &[finite_x, finite_y], &[is_number]);
                self.law(laws, &[whole_x, whole_y, is_finite], &[is_whole]);
                if x == y {
                    self.law(laws, &[number_x], &[is_number, t_up]);
                }
                self.law(laws, &[finite_x, finite_y, x_up, y_up], &[t_up]);
                self.law(laws, &[finite_x, finite_y, x_down, y_down], &[t_up]);
                self.law(laws, &[finite_x, finite_y, x_up, y_down], &[t_down]);
                self.law(laws, &[finite_x, finite_y, x_down, y_up], &[t_down]);
                let (large_x, large_y) = (self.at_most(one, x), self.at_most(one, y));
                let (above_x, above_y) = (self.at_most(x, t), self.at_most(y, t));
                let are_numbers = [number_x, number_y, large_x, large_y];
                self.law(laws, &are_numbers, &[is_number, above_x, above_y]);
                for (a, b, b_up) in [(x, y, y_up), (y, x, x_up)] {
                    let a_up = self.at_most(zero, a);
                    let (small, large) = (self.at_most(a, one), self.at_most(one, a));
                    let (shrinks, grows) = (self.at_most(t, b), self.at_most(b, t));
                    self.law(laws, &[finite_x, finite_y, b_up, a_up, small], &[shrinks]);
                    self.law(laws, &[finite_x, finite_y, b_up, large], &[grows]);
                    if let Some(factor) = self.as_number(a)
                        && factor.fract() == 0.0
                        && factor.abs() <= EXACT
                        && factor != 0.0
                    {
                        let exact = self.scaled(factor, b);
                        let (low, high) = (self.number(-EXACT), self.number(EXACT));
                        let (above, below) = (self.at_most(low, exact), self.at_most(exact, high));
                        let is_whole_too = self.is_integer(b);
                        let same = self.equal(t, exact);
                        self.law(laws, &[is_whole_too, above, below], &[same, is_whole]);
                    }
                }
            }
            Binary::Div => {
                let (y_above, y_below) = (self.below(zero, y), self.below(y, zero));
                self.law(laws, &[nan_x], &[nan]);
                self.law(laws, &[nan_y], &[nan]);
                for is_not_zero in [y_above, y_below] {
                    self.law(laws, &[finite_x, finite_y, is_not_zero], &[is_number]);
                }
                self.law(laws, &[finite_x, finite_y, x_up, y_above], &[t_up]);
                self.law(laws, &[finite_x, finite_y, x_down, y_above], &[t_down]);
                self.law(laws, &[finite_x, finite_y, x_up, y_below], &[t_down]);
                self.law(laws, &[finite_x, finite_y, x_down, y_below], &[t_up]);
                self.law(
                    laws,
                    &[number_x, finite_y, x_up, y_above],
                    &[is_number, t_up],
                );
                let is_large = self.at_most(one, y);
                let shrinks = self.at_most(t, x);
                self.law(laws, &[finite_x, finite_y, x_up, is_large], &[shrinks]);
                let grows = self.at_most(x, t);
                self.law(laws, &[finite_x, finite_y, x_down, is_large], &[grows]);
                let is_less = self.at_most(x, y);
                let is_small = self.at_most(t, one);
                self.law(
                    laws,
                    &[finite_x, finite_y, x_up, y_above, is_less],
                    &[is_small],
                );
                let is_less = self.below(x, y);
                let is_small = self.below(t, one);
                self.law(
                    laws,
                    &[finite_x, finite_y, x_up, y_above, is_less],
                    &[is_small],
                );
                if let Some(by) = self.as_number(y)
                    && by >= 1.0
                    && by <= 1073741824.0
                    && (by as u64).is_power_of_two()
                    && by.fract() == 0.0
                {
                    let exact = self.scaled(by, t);
                    let same = self.equal(exact, x);
                    let is_exact = self.is_exact(x);
                    self.law(laws, &[is_exact], &[same]);
                }
            }
            Binary::Rem => {
                let (y_above, y_below) = (self.below(zero, y), self.below(y, zero));
                self.law(laws, &[nan_x], &[nan]);
                self.law(laws, &[nan_y], &[nan]);
                for is_not_zero in [y_above, y_below] {
                    self.law(laws, &[finite_x, number_y, is_not_zero], &[is_number]);
                }
                let is_zero = self.equal(y, zero);
                self.law(laws, &[is_zero], &[nan]);
                self.law(laws, &[is_number, x_up], &[t_up]);
                self.law(laws, &[is_number, x_down], &[t_down]);
                let other = self.negated(y);
                let (under, over) = (self.below(t, y), self.below(other, t));
                self.law(laws, &[is_number, y_above], &[under, over]);
                let (under, over) = (self.below(t, other), self.below(y, t));
                self.law(laws, &[is_number, y_below], &[under, over]);
                let shrinks = self.at_most(t, x);
                self.law(laws, &[is_number, x_up], &[shrinks]);
                self.law(laws, &[is_number, whole_x, whole_y], &[is_whole]);
                if self.as_number(y) == Some(1.0) {
                    let is_zero = self.equal(t, zero);
                    self.law(laws, &[is_number, is_zero], &[whole_x]);
                    self.law(laws, &[whole_x], &[is_zero]);
                }
                let is_less = self.below(x, y);
                let same = self.equal(t, x);
                self.law(laws, &[finite_x, number_y, x_up, is_less], &[same]);
            }
            _ => {
                let (low, high) = match op {
                    Binary::UShr => (0.0, 4294967295.0),
                    _ => (-2147483648.0, 2147483647.0),
                };
                let (low, high) = (self.number(low), self.number(high));
                let (above, below) = (self.at_most(low, t), self.at_most(t, high));
                self.law(laws, &[], &[is_whole, above, below]);
                let (above, below) = (self.at_most(low, x), self.at_most(x, high));
                let is_kept = [whole_x, above, below];
                match (op, self.as_number(y)) {
                    (Binary::BitOr | Binary::Shl | Binary::Shr | Binary::UShr, Some(0.0)) => {
                        let same = self.equal(t, x);
                        self.law(laws, &is_kept, &[same]);
                    }
                    (Binary::Shr | Binary::UShr, Some(by))
                        if (1.0..=31.0).contains(&by) && by.fract() == 0.0 =>
                    {
                        let factor = f64::from(1u32 << by as u32);
                        let back = self.scaled(factor, t);
                        let factor = self.number(factor);
                        let next = self.sum(back, factor);
                        let (under, over) = (self.at_most(back, x), self.below(x, next));
                        self.law(laws, &is_kept, &[under, over]);
                    }
                    (Binary::BitAnd, Some(mask)) if (0.0..=2147483647.0).contains(&mask) => {
                        let under = self.at_most(t, y);
                        self.law(laws, &[], &[t_up, under]);
                        let shrinks = self.at_most(t, x);
                        self.law(laws, &[whole_x, above, below, x_up], &[shrinks]);
                    }
                    _ => {}
                }
            }
        }
    }

    #[optimize(size)]
    fn laws_of_function(
        &mut self,
        t: Term,
        function: Library,
        args: &[Term],
        laws: &mut Vec<Term>,
    ) {
        let Some(&x) = args.first() else {
            return;
        };
        let zero = self.number(0.0);
        let (nan_x, nan) = (self.is_nan(x), self.is_nan(t));
        let (number_x, is_number) = (self.not(nan_x), self.not(nan));
        let (finite_x, is_whole) = (self.is_finite(x), self.is_integer(t));
        let whole_x = self.is_integer(x);
        let (x_up, x_down) = (self.at_most(zero, x), self.at_most(x, zero));
        let same = self.equal(t, x);
        match function {
            Library::Floor | Library::Ceil | Library::Trunc | Library::Round => {
                self.law(laws, &[nan_x], &[nan]);
                self.law(laws, &[number_x], &[is_number]);
                self.law(laws, &[finite_x], &[is_whole]);
                self.law(laws, &[whole_x], &[same]);
                let one = self.number(1.0);
                let (next, before) = (self.sum(t, one), self.difference(t, one));
                let (under, over) = (self.at_most(t, x), self.at_most(x, t));
                let (near, near_too) = (self.below(x, next), self.below(before, x));
                match function {
                    Library::Floor => self.law(laws, &[finite_x], &[under, near]),
                    Library::Ceil => self.law(laws, &[finite_x], &[over, near_too]),
                    Library::Trunc => {
                        let t_up = self.at_most(zero, t);
                        let t_down = self.at_most(t, zero);
                        self.law(laws, &[finite_x, x_up], &[under, near, t_up]);
                        self.law(laws, &[finite_x, x_down], &[over, near_too, t_down]);
                    }
                    _ => self.law(laws, &[finite_x], &[near, near_too]),
                }
            }
            Library::Abs => {
                self.law(laws, &[nan_x], &[nan]);
                self.law(laws, &[number_x], &[is_number]);
                let other = self.negated(x);
                let flipped = self.equal(t, other);
                self.law(laws, &[x_up], &[same]);
                self.law(laws, &[x_down], &[flipped]);
                self.law(laws, &[whole_x], &[is_whole]);
            }
            Library::Min | Library::Max if args.len() == 2 => {
                let y = args[1];
                let nan_y = self.is_nan(y);
                let number_y = self.not(nan_y);
                self.law(laws, &[nan_x], &[nan]);
                self.law(laws, &[nan_y], &[nan]);
                self.law(laws, &[number_x, number_y], &[is_number]);
                let order = match function {
                    Library::Min => self.at_most(x, y),
                    _ => self.at_most(y, x),
                };
                let not = self.not(order);
                let same_too = self.equal(t, y);
                let whole_y = self.is_integer(y);
                let (is_x, is_y) = (
                    self.equivalent(is_whole, whole_x),
                    self.equivalent(is_whole, whole_y),
                );
                self.law(laws, &[number_x, number_y, order], &[same, is_x]);
                self.law(laws, &[number_x, number_y, not], &[same_too, is_y]);
            }
            Library::IndexOf => {
                let minus_one = self.number(-1.0);
                let is_above = self.at_most(minus_one, t);
                let length = self.length(x);
                // `"".indexOf("")` is 0.
                let is_below = match self.kind(x) {
                    Kind::String => self.at_most(t, length),
                    _ => self.below(t, length),
                };
                self.law(laws, &[], &[is_whole, is_above, is_below]);
            }
            Library::CharCodeAt => {
                let high = self.number(65535.0);
                let (above, below) = (self.at_most(zero, t), self.at_most(t, high));
                self.law(laws, &[is_number], &[is_whole, above, below]);
            }
            _ => {}
        }
    }
}
