//! Looks for values that satisfy what is assumed, so that no proof rests on a contradiction.
use super::{Answer, QUICK, Session, Verifier};
use crate::big::Big;
use crate::obligations::Goal;
use crate::smt::number;
use crate::term::{ListSort, Op, Sort, TRUE, Term, Terms};
use std::collections::hash_map::Entry;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::Ordering;

const MAX_ITEMS: u128 = 128;
const MAX_NESTED_ITEMS: u128 = 16;
/// The search ends after this many checks that exhaust the solver.
const MAX_FAILURES: u32 = 12;
const MAX_DEPTH: u32 = 16;
const MAX_TEXT: usize = 1 << 20;

/// A description of values that is satisfiable whatever the solver answers.
#[derive(Default)]
struct Pins {
    asserted: String,
    /// Fixes lengths and variants, and mentions each integer so that the solver assigns it a value.
    shape: String,
    /// The shape that the solver was given.
    given: String,
    /// Expressions for the opaque values, by sort.
    opaque: BTreeMap<u32, Vec<String>>,
}

struct Search<'a> {
    /// What has to hold: each claim under its conditions.
    known: Vec<(&'a [Term], Term)>,
    /// Unknowns and results of uninterpreted functions. Those that depend on an equation are last.
    free: Vec<Term>,
    /// Unknowns, or fields of unknowns, that take the value of a term over other unknowns.
    equations: HashMap<Term, Term>,
}

/// For each result of an uninterpreted function: a new unknown, and what the axioms of the function
/// require of it.
pub fn choices(terms: &mut Terms, mut todo: Vec<Term>) -> BTreeMap<Term, (Term, Term)> {
    let (mut found, mut seen) = (BTreeMap::new(), HashSet::new());
    while let Some(term) = todo.pop() {
        if !seen.insert(term) {
            continue;
        }
        let args = terms.node(term).args.clone();
        if let Op::Apply(symbol) = terms.op(term)
            && terms.symbols[symbol as usize].is_free
            && !terms.is_open(term)
        {
            let (choice, mut required) = (terms.unknown("choice", terms.sort(term)), vec![]);
            for axiom in terms.symbols[symbol as usize].axioms.clone() {
                let (&body, params) = match terms.op(axiom) {
                    Op::Forall => terms.node(axiom).args.split_first().expect("a body"),
                    _ => (&axiom, &[][..]),
                };
                // With no parameters the axiom is about the term itself, which is then not fixed.
                if params.len() != args.len() || args.is_empty() {
                    required.push(terms.bool(axiom == TRUE));
                    continue;
                }
                let params = params.to_vec();
                let any = (terms.apply(symbol, params.clone()), choice);
                let given = params.into_iter().zip(args.clone()).chain([any]);
                required.push(terms.replaced(body, &mut given.collect()));
            }
            found.insert(term, (choice, terms.all(&required)));
        }
        todo.extend(args);
    }
    found
}

impl Verifier<'_> {
    fn free_in(&self, term: Term, seen: &mut HashSet<Term>, found: &mut Vec<Term>) {
        let terms = &self.printer.terms;
        if !seen.insert(term) {
            return;
        }
        match terms.op(term) {
            Op::Unknown(_) => found.push(term),
            Op::Apply(it) if terms.symbols[it as usize].is_free && !terms.is_open(term) => {
                found.push(term)
            }
            _ => {}
        }
        for &it in &terms.node(term).args {
            self.free_in(it, seen, found);
        }
    }

    /// Whether the value depends on an uninterpreted function at arguments that don't occur in the
    /// term.
    fn hides_free_call(
        &self,
        term: Term,
        is_hidden: bool,
        equations: &HashMap<Term, Term>,
        seen: &mut HashSet<(Term, bool)>,
    ) -> bool {
        let terms = &self.printer.terms;
        if !seen.insert((term, is_hidden)) {
            return false;
        }
        let mut next: Vec<(Term, bool)> = terms
            .node(term)
            .args
            .iter()
            .map(|&it| (it, is_hidden))
            .collect();
        match terms.op(term) {
            Op::Apply(it) if terms.symbols[it as usize].is_free => {
                if is_hidden || terms.is_open(term) {
                    return true;
                }
            }
            Op::Apply(it) => {
                // The symbol for recursive calls follows the one that has the definition.
                let both = &terms.symbols[it.saturating_sub(1) as usize..=it as usize];
                let both = both
                    .iter()
                    .filter(|one| one.name == terms.symbols[it as usize].name);
                next.extend(both.flat_map(|it| &it.axioms).map(|&it| (it, true)));
            }
            Op::Unknown(_) => {
                let values = equations
                    .iter()
                    .filter(|it| self.unknown_of(*it.0) == Some(term));
                next.extend(values.map(|it| (*it.1, is_hidden)));
            }
            _ => {}
        }
        next.into_iter()
            .any(|(it, is_hidden)| self.hides_free_call(it, is_hidden, equations, seen))
    }

    fn conjuncts(&self, term: Term, found: &mut Vec<Term>) {
        match self.printer.terms.op(term) {
            Op::And => (self.printer.terms.node(term).args.iter())
                .for_each(|&it| self.conjuncts(it, found)),
            _ => found.push(term),
        }
    }

    fn unknown_of(&self, mut term: Term) -> Option<Term> {
        while let Op::Part(..) = self.printer.terms.op(term) {
            term = self.printer.terms.arg(term, 0);
        }
        matches!(self.printer.terms.op(term), Op::Unknown(_)).then_some(term)
    }

    fn search<'a>(&'a self, goal: &'a Goal) -> Search<'a> {
        let terms = &self.printer.terms;
        let facts = self.facts[..goal.facts].iter();
        let facts = facts.filter(|it| it.candidate.is_none_or(|it| self.surviving[it]));
        let path = goal.path.iter().map(|&it| (&[][..], it));
        let (mut known, mut free, mut seen) = (vec![], vec![], HashSet::new());
        for (conditions, claim) in facts.map(|it| (&it.path[..], it.claim)).chain(path) {
            for &it in conditions.iter().chain([&claim]) {
                self.free_in(it, &mut seen, &mut free);
            }
            let mut parts = vec![];
            self.conjuncts(claim, &mut parts);
            known.extend(parts.into_iter().map(|it| (conditions, it)));
        }
        // No unknown with an equation occurs in the value of an equation, so all have a solution.
        let (mut equations, mut defined, mut used) =
            (HashMap::new(), HashSet::new(), HashSet::new());
        for &(conditions, claim) in &known {
            let args = &terms.node(claim).args[..];
            let (Op::Eq | Op::SameItems, &[one, other], []) = (terms.op(claim), args, conditions)
            else {
                continue;
            };
            let mut sides = [(one, other), (other, one)];
            sides.sort_by_key(|it| std::cmp::Reverse(self.unknown_of(it.0)));
            for (place, value) in sides {
                let Some(unknown) = self.unknown_of(place) else {
                    continue;
                };
                let mut needed = vec![];
                self.free_in(value, &mut HashSet::new(), &mut needed);
                let is_free = |it: &Term| *it != unknown && !defined.contains(it);
                if !used.contains(&unknown)
                    && needed.iter().all(is_free)
                    && let Entry::Vacant(entry) = equations.entry(place)
                {
                    entry.insert(value);
                    defined.insert(unknown);
                    used.extend(needed);
                    break;
                }
            }
        }
        let hides = |it: Term| self.hides_free_call(it, false, &equations, &mut HashSet::new());
        free.retain(|&it| !terms.node(it).args.iter().any(|&it| hides(it)));
        // Each value depends on earlier ones only. A term is newer than its arguments.
        free.sort_by_cached_key(|&it| {
            let mut needed = vec![];
            self.free_in(it, &mut HashSet::new(), &mut needed);
            let is_call = matches!(terms.op(it), Op::Apply(_));
            (needed.iter().any(|it| defined.contains(it)), is_call, it)
        });
        Search {
            known,
            free,
            equations,
        }
    }

    /// Describes the value in the current model field by field.
    fn pin(
        &self,
        session: &mut Session,
        search: &Search,
        (of, term): (String, Option<Term>),
        (sort, range): (Sort, Option<(Big, Big)>),
        depth: u32,
        pins: &mut Pins,
    ) {
        if let Some(&value) = term.and_then(|it| search.equations.get(&it)) {
            pins.asserted += &format!(" (= {of} {})", self.name(value));
            return;
        }
        let depth = if pins.asserted.len() > MAX_TEXT {
            0
        } else {
            depth
        };
        // The solver may not have looked at a list element yet, so its shape is not kept.
        let is_item = of.contains("(atL");
        match sort {
            Sort::Bool => {
                let value = session.value(&of).as_deref() == Some("true");
                pins.asserted += &format!(" (= {of} {value})");
            }
            Sort::Int => {
                let reply = session.value(&of).unwrap_or_default();
                let size = reply
                    .trim_start_matches("(- ")
                    .trim_end_matches(')')
                    .parse();
                let value = Big::new(reply.starts_with('('), size.unwrap_or(0));
                let value = range.map_or(value, |(least, most)| value.clamp(least, most));
                pins.asserted += &format!(" (= {of} {})", number(value));
                pins.shape += &format!(" (seen {of})");
            }
            Sort::List(list) if depth > 0 => {
                let most = if is_item { MAX_NESTED_ITEMS } else { MAX_ITEMS };
                let length = format!("(lenL{list} {of})");
                let count: u128 = session
                    .value(&length)
                    .and_then(|it| it.parse().ok())
                    .unwrap_or(0);
                let is_seen = !is_item || pins.given.contains(&format!("(seen {length})"));
                let count = if is_seen { count } else { 0 };
                pins.asserted += &format!(" (= {length} {count})");
                pins.shape += &match is_item {
                    true => format!(" (seen {length})"),
                    false => format!(" (= {length} {count})"),
                };
                let ListSort { item, range } = self.printer.terms.lists[list as usize];
                for at in 0..count.min(most) {
                    let of = (format!("(atL{list} {of} {at})"), None);
                    self.pin(session, search, of, (item, range), depth - 1, pins);
                }
                if count > most {
                    let (item, last) = (format!("(atL{list} {of} i)"), most - 1);
                    pins.asserted += &format!(
                        " (forall ((i Int)) (! (=> (< {last} i {count}) (= {item} (atL{list} {of} {last}))) :pattern ({item})))"
                    );
                }
            }
            Sort::Data(data) if depth > 0 => {
                let cases = &self.printer.terms.data[data as usize].cases;
                let is = |case| format!("((_ is c{data}_{case}) {of})");
                let Some(case) =
                    (0..cases.len()).find(|&it| session.value(&is(it)).as_deref() == Some("true"))
                else {
                    return;
                };
                pins.asserted += &format!(" {}", is(case));
                if !is_item {
                    pins.shape += &format!(" {}", is(case));
                }
                for (at, part) in cases[case].parts.iter().enumerate() {
                    let term = term.and_then(|it| {
                        self.printer.terms.existing_part(it, case as u32, at as u32)
                    });
                    let of = (format!("(p{data}_{case}_{at} {of})"), term);
                    self.pin(session, search, of, (part.1, None), depth - 1, pins);
                }
            }
            Sort::Opaque(sort) => pins.opaque.entry(sort).or_default().push(of),
            _ => {}
        }
    }

    fn pins(&self, session: &mut Session, search: &Search, given: String) -> Pins {
        let (terms, mut pins) = (
            &self.printer.terms,
            Pins {
                given,
                ..Pins::default()
            },
        );
        for (at, &it) in search.free.iter().enumerate() {
            let (of, sort) = (self.name(it).to_string(), (terms.sort(it), None));
            if let Op::Unknown(_) = terms.op(it) {
                self.pin(session, search, (of, Some(it)), sort, MAX_DEPTH, &mut pins);
                continue;
            }
            // Not fixed if the axioms forbid the value, or if an earlier application has equal
            // arguments, because that decides the result.
            let (mut own, mut repeats) = (Pins::default(), String::new());
            self.pin(session, search, (of, None), sort, MAX_DEPTH, &mut own);
            for &earlier in search.free[..at]
                .iter()
                .filter(|&&one| terms.op(one) == terms.op(it))
            {
                let pairs = terms.node(it).args.iter().zip(&terms.node(earlier).args);
                let same: String = pairs
                    .map(|(&a, &b)| format!(" (= {} {})", self.name(a), self.name(b)))
                    .collect();
                repeats += &format!(" (and true{same})");
            }
            let (of, (choice, required)) = (self.name(it), self.choices[&it]);
            let (choice, required) = (self.name(choice), self.name(required));
            pins.asserted += &format!(
                " (let (({of} {choice})) (and true{})) (=> {required} (or (= {of} {choice}){repeats}))",
                own.asserted
            );
        }
        // Nothing limits the number of values of an opaque sort.
        for values in pins.opaque.values().filter(|it| it.len() > 1) {
            pins.asserted += &format!(" (distinct {})", values.join(" "));
        }
        pins
    }

    fn text_of(&self, known: &[(&[Term], Term)]) -> String {
        let each = known.iter().map(|&(conditions, claim)| {
            let conditions: Vec<&str> = conditions.iter().map(|&it| self.name(it)).collect();
            format!(
                " (=> (and true {}) {})",
                conditions.join(" "),
                self.name(claim)
            )
        });
        format!("(and true{})", each.collect::<String>())
    }

    fn try_check(&self, session: &mut Session, text: &str) -> Answer {
        if self.failures.load(Ordering::Relaxed) >= MAX_FAILURES {
            session.send(text);
            return Answer::ResourceLimit;
        }
        let answer = session.check(text, self.options.rlimit / 8);
        let cost = match answer {
            Answer::ResourceLimit => 1,
            Answer::SolverError(_) => MAX_FAILURES / 2,
            _ => 0,
        };
        self.failures.fetch_add(cost, Ordering::Relaxed);
        answer
    }

    /// Returns `Proved` if it finds concrete values that satisfy the goal's path and the facts
    /// before it.
    pub(super) fn find_input(&self, session: &mut Session, goal: &Goal) -> Answer {
        if let Some(error) = &session.solver_error {
            return Answer::SolverError(error.clone());
        }
        let (search, text) = (&self.search(goal), &self.printer);
        let (known, mut lengths) = (self.text_of(&search.known), vec![]);
        for &it in &search.free {
            self.lengths_in(self.name(it), text.terms.sort(it), 8, &mut lengths);
        }
        let axioms: [&str; 3] = [&text.definitions, &text.unfolding, &text.slow_axioms];
        // Unfolding may not terminate, so the first search omits it.
        let first = (Some(0), [axioms[0], "", ""]);
        let limits = [Some(0), Some(1), Some(4), Some(64), None];
        let mut tried = vec![];
        for (limit, given) in [first].into_iter().chain(limits.map(|it| (it, axioms))) {
            self.begin_pass(session, &given);
            session.send(&format!(
                "; an input\n(declare-fun seen (Int) Bool)\n(assert {known})\n"
            ));
            let limited = lengths.iter().flat_map(|it| Some(it).zip(limit));
            let mut query: String = limited
                .map(|(it, most)| format!("(assert (<= {it} {most}))\n"))
                .collect();
            let mut found = vec![];
            while found.len() < 5 && self.try_check(session, &query) == Answer::Unproved {
                let pins = self.pins(session, search, query);
                query = format!("; one of this shape\n(assert (and true{}))\n", pins.shape);
                let is_repeated = found.last().is_some_and(|it: &Pins| {
                    it.shape == pins.shape && it.asserted == pins.asserted
                });
                if is_repeated {
                    break;
                }
                found.push(pins);
            }
            self.end_pass(session);
            for Pins { asserted, .. } in found.into_iter().rev() {
                if tried.contains(&asserted) {
                    continue;
                }
                self.begin_pass(session, &axioms);
                let values = format!("; it gets here\n(assert (and true{asserted}))\n");
                let exists = self.try_check(session, &values);
                let answer = self.try_check(session, &format!("(assert (not {known}))\n"));
                self.end_pass(session);
                if exists == Answer::Unproved && answer == Answer::Proved {
                    return answer;
                }
                tried.push(asserted);
            }
            if session.solver_error.is_some() {
                self.dump(session, ".failed");
                *session = self.start(QUICK);
            }
            if lengths.is_empty() && given == axioms {
                break;
            }
        }
        match self.failures.load(Ordering::Relaxed) < MAX_FAILURES {
            true => Answer::Unproved,
            false => Answer::ResourceLimit,
        }
    }
}

#[cfg(test)]
mod tests;
