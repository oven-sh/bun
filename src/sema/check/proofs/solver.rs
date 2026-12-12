//! Proves that a condition follows from others, by showing that they can't all hold if it doesn't: clause learning
//! (CDCL) over the conditions, with the simplex algorithm for what they say about numbers.

use super::ir::*;
use super::linear::*;
use super::term::*;
use crate::util::SharedSort;
use crate::util::{FxHashMap as HashMap, FxHashSet as HashSet};
use std::rc::Rc;

/// A condition, or that it doesn't hold if negative.
type Fact = i32;

/// `expression <= amount`, or `<` if it's strict.
#[derive(Clone)]
struct Order {
    expression: usize,
    amount: Fraction,
    is_strict: bool,
    /// What the expression can change by, if everything in it is an integer.
    step: Option<Fraction>,
    /// The conditions that everything in it is an integer.
    integers: Vec<Fact>,
}

struct Solver<'t> {
    terms: &'t mut Terms,
    facts: HashMap<(Term, bool), Fact>,
    orders: Vec<Option<Order>>,
    clauses: Vec<Vec<Fact>>,
    simplex: Simplex,
    columns: HashMap<Term, usize>,
    expressions: HashMap<Vec<(usize, Fraction)>, usize>,
    by_order: HashMap<(usize, Fraction, bool), Fact>,
    is_contradiction: bool,
}

const MAX_TERMS: usize = 2500;
const MAX_ROUNDS: u32 = 3;
const MAX_PAIRS: usize = 80;
const MAX_CONFLICTS: u32 = 1500;

/// Whether `goal` follows from `facts`. False also if that takes too long to find out.
#[optimize(size)]
pub(super) fn follows(terms: &mut Terms, facts: &[Term], goal: Term, fuel: &mut u32) -> bool {
    match terms.as_boolean(goal) {
        Some(true) => return true,
        None if facts.contains(&goal) => return true,
        _ => {}
    }
    if facts.iter().any(|&it| terms.as_boolean(it) == Some(false)) {
        return true;
    }
    if *fuel == 0 || terms.are_too_many() {
        return false;
    }
    let not = terms.not(goal);
    let mut all: Vec<Term> = facts.to_vec();
    all.push(not);
    let laws = relevant_laws(terms, &all);
    let mut solver = Solver {
        terms,
        facts: HashMap::default(),
        orders: vec![None],
        clauses: Vec::new(),
        simplex: Simplex::default(),
        columns: HashMap::default(),
        expressions: HashMap::default(),
        by_order: HashMap::default(),
        is_contradiction: false,
    };
    for it in all.into_iter().chain(laws) {
        solver.assert(it, true);
    }
    solver.is_contradiction || solver.search(fuel)
}

#[optimize(size)]
fn relevant_laws(terms: &mut Terms, of: &[Term]) -> Vec<Term> {
    let mut laws = Vec::new();
    let mut seen: HashSet<Term> = HashSet::default();
    let mut order: Vec<Term> = Vec::new();
    let mut next: Vec<Term> = of.to_vec();
    let mut paired: HashSet<(Term, Term)> = HashSet::default();
    for _ in 0..MAX_ROUNDS {
        while let Some(term) = next.pop() {
            if seen.len() > MAX_TERMS || !seen.insert(term) {
                continue;
            }
            order.push(term);
            let node = terms.node(term).clone();
            // What is inside of a condition on all elements is about none in particular.
            let is_general = matches!(node.op, Op::Every | Op::Mapped | Op::Filtered);
            let inner = if is_general {
                &node.args[..1]
            } else {
                &node.args[..]
            };
            next.extend(inner.iter().copied());
        }
        let before = laws.len();
        let mut has_laws: HashSet<Term> = HashSet::default();
        for &term in &order {
            if has_laws.insert(term) && !paired.contains(&(term, term)) {
                paired.insert((term, term));
                terms.laws_of(term, &mut laws);
            }
        }
        let every: Vec<Term> = order
            .iter()
            .copied()
            .filter(|&it| terms.node(it).op == Op::Every)
            .collect();
        let elements: Vec<(Term, Term)> = order
            .iter()
            .filter_map(|&it| match terms.node(it).op {
                Op::At => Some((terms.node(it).args[0], it)),
                _ => None,
            })
            .collect();
        for &one in &every {
            let list = terms.node(one).args[0];
            for &(of, element) in &elements {
                if of == list && paired.insert((one, element)) {
                    let index = terms.node(element).args[1];
                    let is_there = terms.is_inside(list, index);
                    terms.law_of_element(one, element, is_there, &mut laws);
                }
            }
            for &other in &every {
                if other != one && terms.node(other).args[0] == list && paired.insert((one, other))
                {
                    let witness = terms.witness(other);
                    let is_there = terms.not(other);
                    terms.law_of_element(one, witness, is_there, &mut laws);
                }
            }
        }
        congruences(terms, &order, &mut paired, &mut laws);
        next.extend(laws[before..].iter().copied());
        if next.is_empty() {
            break;
        }
    }
    // Those of the last round can have terms that no law was looked up for, which only means that less is proved.
    laws
}

/// The same function gives the same for the same arguments.
#[optimize(size)]
fn congruences(
    terms: &mut Terms,
    order: &[Term],
    paired: &mut HashSet<(Term, Term)>,
    laws: &mut Vec<Term>,
) {
    let mut by_function: Vec<(Op, Vec<Term>)> = Vec::new();
    for &it in order {
        let node = terms.node(it);
        let is_function = matches!(
            node.op,
            Op::Length | Op::At | Op::Property(_) | Op::Function(_) | Op::As(_)
        );
        if !is_function {
            continue;
        }
        match by_function.iter_mut().find(|known| known.0 == node.op) {
            Some(known) => known.1.push(it),
            None => by_function.push((node.op.clone(), vec![it])),
        }
    }
    let mut count = 0;
    for (_, all) in &by_function {
        for (index, &a) in all.iter().enumerate() {
            for &b in &all[index + 1..] {
                let (args_a, args_b) = (
                    Rc::clone(&terms.node(a).args),
                    Rc::clone(&terms.node(b).args),
                );
                if args_a.len() != args_b.len() || count >= MAX_PAIRS || !paired.insert((a, b)) {
                    continue;
                }
                count += 1;
                let mut when = Vec::new();
                for (&x, &y) in args_a.iter().zip(args_b.iter()) {
                    if x != y {
                        // Arrays and objects are the same if they're the same term.
                        match terms.kind(x) {
                            Kind::Array(_) | Kind::Object(_) => when.push(terms.boolean(false)),
                            _ => when.push(terms.same(x, y)),
                        }
                    }
                }
                let then = match terms.kind(a) == terms.kind(b) {
                    true if terms.kind(a) == Kind::Boolean => terms.equivalent(a, b),
                    true => terms.equal(a, b),
                    false => continue,
                };
                let law = terms.implies(&when, then);
                if terms.as_boolean(law).is_none() {
                    laws.push(law);
                }
            }
        }
    }
}

impl Solver<'_> {
    fn new_fact(&mut self) -> Fact {
        self.orders.push(None);
        (self.orders.len() - 1) as Fact
    }

    /// `term` holds, or doesn't if `is_true` is false.
    #[optimize(size)]
    fn assert(&mut self, term: Term, is_true: bool) {
        let node = self.terms.node(term).clone();
        match node.op {
            Op::Not => self.assert(node.args[0], !is_true),
            Op::And if is_true => node.args.iter().for_each(|&it| self.assert(it, true)),
            Op::Or if !is_true => node.args.iter().for_each(|&it| self.assert(it, false)),
            Op::And | Op::Or => {
                let clause = node.args.iter().map(|&it| self.fact(it, is_true)).collect();
                self.clause(clause);
            }
            Op::Literal(Literal::Boolean(it)) => self.is_contradiction |= it != is_true,
            _ => {
                let fact = self.fact(term, is_true);
                self.clause(vec![fact]);
            }
        }
    }

    #[optimize(size)]
    fn clause(&mut self, mut clause: Vec<Fact>) {
        clause.shared_sort_unstable();
        clause.dedup();
        if !clause.iter().any(|it| clause.binary_search(&-it).is_ok()) {
            self.clauses.push(clause);
        }
    }

    /// A fact from which follows that `term` is `is_true`.
    #[optimize(size)]
    fn fact(&mut self, term: Term, is_true: bool) -> Fact {
        if let Some(&known) = self.facts.get(&(term, is_true)) {
            return known;
        }
        let node = self.terms.node(term).clone();
        let fact = match node.op {
            Op::Not => self.fact(node.args[0], !is_true),
            Op::And | Op::Or => {
                let fact = self.new_fact();
                let parts: Vec<Fact> = node.args.iter().map(|&it| self.fact(it, is_true)).collect();
                if (node.op == Op::And) == is_true {
                    parts
                        .into_iter()
                        .for_each(|it| self.clause(vec![-fact, it]));
                } else {
                    let mut clause = parts;
                    clause.push(-fact);
                    self.clause(clause);
                }
                fact
            }
            Op::Literal(Literal::Boolean(it)) => {
                let fact = self.new_fact();
                self.clause(vec![if it == is_true { fact } else { -fact }]);
                fact
            }
            Op::AtMost => {
                let fact = self.order(node.args[0], node.args[1]);
                let fact = fact.unwrap_or_else(|| self.new_fact());
                self.facts.insert((term, true), fact);
                self.facts.insert((term, false), -fact);
                return if is_true { fact } else { -fact };
            }
            _ => {
                let fact = self.new_fact();
                self.facts.insert((term, true), fact);
                self.facts.insert((term, false), -fact);
                return if is_true { fact } else { -fact };
            }
        };
        self.facts.insert((term, is_true), fact);
        fact
    }

    #[optimize(size)]
    fn add_to(
        &mut self,
        sum: &mut Vec<(Term, Fraction)>,
        constant: &mut Fraction,
        term: Term,
        by: Fraction,
    ) -> Option<()> {
        let node = self.terms.node(term).clone();
        match &node.op {
            Op::Sum => {
                self.add_to(sum, constant, node.args[0], by)?;
                self.add_to(sum, constant, node.args[1], by)?;
            }
            Op::Negated => self.add_to(sum, constant, node.args[0], by.negate())?,
            Op::Scaled => {
                let factor = Fraction::of(self.terms.as_number(node.args[0])?)?;
                self.add_to(sum, constant, node.args[1], by.times(factor)?)?;
            }
            Op::Literal(literal) => {
                let value = match literal {
                    Literal::Number(it) => Fraction::of(f64::from_bits(*it)),
                    // Different literals are different numbers, and no number that JavaScript has.
                    _ => Fraction::new(3 * i128::from(term.0) + 1, 3),
                };
                match value {
                    Some(value) => *constant = constant.add(value.times(by)?)?,
                    None => Self::add_part(sum, term, by)?,
                }
            }
            _ => Self::add_part(sum, term, by)?,
        }
        Some(())
    }

    /// Sorted by term.
    #[optimize(size)]
    fn add_part(sum: &mut Vec<(Term, Fraction)>, term: Term, by: Fraction) -> Option<()> {
        match sum.binary_search_by_key(&term.0, |it| it.0.0) {
            Ok(at) => sum[at].1 = sum[at].1.add(by)?,
            Err(at) => sum.insert(at, (term, by)),
        }
        Some(())
    }

    /// The fact that `a <= b`.
    #[optimize(size)]
    fn order(&mut self, a: Term, b: Term) -> Option<Fact> {
        let mut sum = Vec::new();
        let mut constant = Fraction::ZERO;
        self.add_to(&mut sum, &mut constant, a, Fraction::ONE)?;
        self.add_to(&mut sum, &mut constant, b, Fraction::ONE.negate())?;
        sum.retain(|it| !it.1.is_zero());
        // sum <= amount
        let mut amount = constant.negate();
        let Some(&(_, first)) = sum.first() else {
            let fact = self.new_fact();
            self.clause(vec![if amount.is_negative() { -fact } else { fact }]);
            return Some(fact);
        };
        let scale = first.inverse()?;
        amount = amount.times(scale)?;
        let mut parts = Vec::new();
        let mut integers = Vec::new();
        let mut are_integers = true;
        let (mut bottom, mut top) = (1i128, 0i128);
        for &(term, factor) in &sum {
            let factor = factor.times(scale)?;
            let column = match self.columns.get(&term) {
                Some(&known) => known,
                None => {
                    let new = self.simplex.variable();
                    self.columns.insert(term, new);
                    new
                }
            };
            let place = parts.partition_point(|it: &(usize, Fraction)| it.0 < column);
            parts.insert(place, (column, factor));
            let is_integer = self.terms.is_integer(term);
            match self.terms.as_boolean(is_integer) {
                Some(it) => are_integers &= it,
                None => integers.push(self.fact(is_integer, true)),
            }
            bottom = least_multiple(bottom, factor.bottom())?;
            top = greatest_factor(top, factor.top());
        }
        let expression = match self.expressions.get(&parts) {
            Some(&known) => known,
            None => {
                let new = self.simplex.expression(&parts)?;
                self.expressions.insert(parts, new);
                new
            }
        };
        // Dividing by a negative number turns the order around: sum >= amount is the opposite of sum < amount.
        let is_turned = first.is_negative();
        if let Some(&known) = self.by_order.get(&(expression, amount, is_turned)) {
            return Some(if is_turned { -known } else { known });
        }
        let fact = self.new_fact();
        let step =
            are_integers.then(|| Fraction::whole(top).times(Fraction::whole(bottom).inverse()?));
        self.orders[fact as usize] = Some(Order {
            expression,
            amount,
            is_strict: is_turned,
            step: step.flatten(),
            integers,
        });
        self.by_order.insert((expression, amount, is_turned), fact);
        Some(if is_turned { -fact } else { fact })
    }
}

fn greatest_factor(a: i128, b: i128) -> i128 {
    let (mut a, mut b) = (a.abs(), b.abs());
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

fn least_multiple(a: i128, b: i128) -> Option<i128> {
    (a / greatest_factor(a, b).max(1)).checked_mul(b)
}

/// What is assumed in a search.
struct Trail {
    /// For each fact 1, -1, or 0 if it isn't known.
    known: Vec<i8>,
    order: Vec<Fact>,
    /// The number of guesses before it.
    level: Vec<u32>,
    /// The clause that it follows from.
    reason: Vec<Option<usize>>,
    guesses: Vec<usize>,
}

impl Trail {
    fn value(&self, fact: Fact) -> i8 {
        let value = self.known[fact.unsigned_abs() as usize];
        if fact < 0 { -value } else { value }
    }

    #[optimize(size)]
    fn add(&mut self, fact: Fact, reason: Option<usize>) {
        let index = fact.unsigned_abs() as usize;
        self.known[index] = if fact < 0 { -1 } else { 1 };
        self.level[index] = self.guesses.len() as u32;
        self.reason[index] = reason;
        self.order.push(fact);
    }

    fn back_to(&mut self, level: u32) {
        if let Some(&from) = self.guesses.get(level as usize) {
            for fact in self.order.drain(from..) {
                self.known[fact.unsigned_abs() as usize] = 0;
            }
            self.guesses.truncate(level as usize);
        }
    }
}

impl Solver<'_> {
    /// Whether there is no way for all clauses to hold.
    #[optimize(size)]
    fn search(mut self, fuel: &mut u32) -> bool {
        let count = self.orders.len();
        let mut trail = Trail {
            known: vec![0; count],
            order: Vec::new(),
            level: vec![0; count],
            reason: vec![None; count],
            guesses: Vec::new(),
        };
        // For each fact the clauses that its opposite shortens.
        let mut uses: Vec<Vec<usize>> = vec![Vec::new(); 2 * count];
        let place = |fact: Fact| 2 * fact.unsigned_abs() as usize + usize::from(fact < 0);
        for (index, clause) in self.clauses.iter().enumerate() {
            if clause.is_empty() {
                return true;
            }
            clause.iter().for_each(|&it| uses[place(it)].push(index));
        }
        let mut units: Vec<usize> = (0..self.clauses.len())
            .filter(|&it| self.clauses[it].len() == 1)
            .collect();
        let mut conflicts = 0;
        let mut done = 0;
        // The length of all clauses that were looked at.
        let mut looked_at = 0u32;
        loop {
            let work = std::mem::take(&mut self.simplex.work) + std::mem::take(&mut looked_at);
            *fuel = fuel.saturating_sub(1 + work / 100);
            if *fuel == 0 {
                return false;
            }
            let mut conflict = None;
            'propagate: loop {
                while let Some(index) = units.pop() {
                    let clause = &self.clauses[index];
                    looked_at = looked_at.saturating_add(clause.len() as u32);
                    let mut open = None;
                    let mut is_open_twice = false;
                    let mut holds = false;
                    for &it in clause {
                        match trail.value(it) {
                            1 => holds = true,
                            0 if open.is_some() => is_open_twice = true,
                            0 => open = Some(it),
                            _ => {}
                        }
                    }
                    if holds || is_open_twice {
                        continue;
                    }
                    match open {
                        Some(fact) => trail.add(fact, Some(index)),
                        None => {
                            conflict = Some(clause.clone());
                            break 'propagate;
                        }
                    }
                }
                let Some(&fact) = trail.order.get(done) else {
                    break;
                };
                done += 1;
                units.extend(uses[place(-fact)].iter());
            }
            if conflict.is_none() {
                conflict = self.contradiction(&trail);
            }
            let Some(conflict) = conflict else {
                looked_at = looked_at.saturating_add(self.clauses.len() as u32);
                let Some(guess) = self.guess(&trail) else {
                    return false;
                };
                trail.guesses.push(trail.order.len());
                trail.add(guess, None);
                continue;
            };
            conflicts += 1;
            // A contradiction that doesn't depend on the last guess is one of an earlier level.
            let levels = conflict
                .iter()
                .map(|it| trail.level[it.unsigned_abs() as usize]);
            let highest = levels.max().unwrap_or(0);
            if highest == 0 {
                return true;
            }
            if conflicts > MAX_CONFLICTS {
                return false;
            }
            trail.back_to(highest);
            let (learned, level) = self.learn(&trail, conflict, highest);
            trail.back_to(level);
            done = trail.order.len();
            units.clear();
            let index = self.clauses.len();
            learned.iter().for_each(|&it| uses[place(it)].push(index));
            self.clauses.push(learned);
            units.push(index);
        }
    }

    /// The clause that would have prevented `conflict`, and the level at which it says something new.
    #[optimize(size)]
    fn learn(&self, trail: &Trail, conflict: Vec<Fact>, highest: u32) -> (Vec<Fact>, u32) {
        let level = |fact: Fact| trail.level[fact.unsigned_abs() as usize];
        let mut clause = conflict;
        for &fact in trail.order.iter().rev() {
            let recent = clause.iter().filter(|&&it| level(it) == highest).count();
            if recent <= 1 {
                break;
            }
            let Some(at) = clause.iter().position(|&it| it == -fact) else {
                continue;
            };
            let Some(reason) = trail.reason[fact.unsigned_abs() as usize] else {
                continue;
            };
            clause.swap_remove(at);
            for &it in &self.clauses[reason] {
                if it != fact && !clause.contains(&it) {
                    clause.push(it);
                }
            }
        }
        let others = clause
            .iter()
            .map(|&it| level(it))
            .filter(|&it| it != highest);
        let back = others.max().unwrap_or(0);
        (clause, back)
    }

    /// A fact that would make a clause hold that doesn't yet. `None`: all do.
    #[optimize(size)]
    fn guess(&self, trail: &Trail) -> Option<Fact> {
        let mut best: Option<(usize, Fact)> = None;
        for clause in &self.clauses {
            if clause.iter().any(|&it| trail.value(it) == 1) {
                continue;
            }
            let mut open = clause.iter().filter(|&&it| trail.value(it) == 0);
            let Some(&first) = open.next() else {
                continue;
            };
            let length = 1 + open.count();
            if best.is_none_or(|it| length < it.0) {
                best = Some((length, first));
            }
        }
        best.map(|it| it.1)
    }

    /// A clause that the facts about numbers contradict.
    #[optimize(size)]
    fn contradiction(&mut self, trail: &Trail) -> Option<Vec<Fact>> {
        let mut bounds = Vec::new();
        let mut reasons: Vec<Vec<Fact>> = Vec::new();
        for &fact in &trail.order {
            let Some(order) = &self.orders[fact.unsigned_abs() as usize] else {
                continue;
            };
            let is_upper = fact > 0;
            let mut is_strict = order.is_strict == is_upper;
            let mut amount = order.amount;
            let mut reason = vec![fact];
            let are_integers = order.integers.iter().all(|&it| trail.value(it) == 1);
            if let (Some(step), true) = (order.step, are_integers)
                && let Some(rounded) = round_to(amount, step, is_upper, is_strict)
            {
                (amount, is_strict) = (rounded, false);
                reason.extend(&order.integers);
            }
            let tiny = match (is_strict, is_upper) {
                (false, _) => Fraction::ZERO,
                (true, true) => Fraction::ONE.negate(),
                (true, false) => Fraction::ONE,
            };
            bounds.push(Bound {
                expression: order.expression,
                is_upper,
                amount: Amount {
                    value: amount,
                    tiny,
                },
                reason: reasons.len() as u32,
            });
            reasons.push(reason);
        }
        match self.simplex.check(&bounds)? {
            Answer::Possible => None,
            Answer::Conflict(of) => {
                let facts = of.iter().flat_map(|&it| &reasons[it as usize]);
                let mut clause: Vec<Fact> = facts.map(|&it| -it).collect();
                clause.shared_sort_unstable();
                clause.dedup();
                Some(clause)
            }
        }
    }
}

/// The last multiple of `step` that is within the bound.
fn round_to(amount: Fraction, step: Fraction, is_upper: bool, is_strict: bool) -> Option<Fraction> {
    let steps = amount.times(step.inverse()?)?;
    let one = Fraction::ONE;
    let steps = match (is_upper, steps.is_whole()) {
        (true, true) if is_strict => steps.add(one.negate())?,
        (false, true) if is_strict => steps.add(one)?,
        (_, true) => steps,
        (true, false) => steps.floor(),
        (false, false) => steps.floor().add(one)?,
    };
    steps.times(step)
}
