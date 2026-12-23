//! The values and the state of symbolic execution.
use crate::cells::Memory;
use crate::ir::TyId;
use crate::term::{FALSE, Op, Sort, TRUE, Term, Terms};
use std::collections::HashSet;
use std::rc::Rc;

/// Plain data is a term, also behind a shared reference. A value that contains a `&mut` is split
/// into its fields.
#[derive(Clone, PartialEq)]
pub enum Val {
    /// No execution reads it.
    Uninit,
    /// It may be initialized, but the value is not tracked.
    Untracked,
    Term(Term),
    Borrow(Rc<Borrow>),
    Parts(Rc<Vec<Val>>),
    /// The variant index, and the fields of each possible variant.
    Cases(Term, Rc<Vec<Option<Vec<Val>>>>),
    /// One of two borrows, chosen by the condition.
    Either(Term, Rc<Val>, Rc<Val>),
}

#[derive(Clone, PartialEq)]
pub struct Borrow {
    pub slot: usize,
    pub selectors: Vec<Selector>,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Selector {
    Part(u32, u32),
    At(Term),
    Slice(Term, Term),
}

/// A slot, with its values outside and inside `old(..)`.
pub type Changed = (usize, Val, Val);

#[derive(Clone, Default)]
pub struct State {
    pub cells: Memory,
    /// The cells as `old(..)` reads them.
    pub then: Memory,
    /// What to restore at the end of each `old(..)` that is being evaluated.
    pub now: Vec<(Memory, Vec<Changed>)>,
    pub slots: Vec<(TyId, Val)>,
    /// The path condition.
    pub path: Vec<Term>,
    /// Claims already required on this path.
    pub known: Vec<Term>,
}

const UNSET: &str = " unset";

/// Whether the value isn't initialized on some paths.
pub fn may_be_unset(terms: &Terms, value: Term) -> bool {
    let (mut seen, mut todo) = (HashSet::new(), vec![value]);
    while let Some(it) = todo.pop() {
        match terms.op(it) {
            Op::Unknown(name) if terms.unknowns[name as usize] == UNSET => return true,
            Op::Ite if seen.insert(it) => todo.extend(&terms.node(it).args[1..]),
            _ => {}
        }
    }
    false
}

impl Val {
    pub fn borrow(slot: usize) -> Val {
        Val::Borrow(Rc::new(Borrow {
            slot,
            selectors: vec![],
        }))
    }

    pub fn borrows(&self) -> Vec<&Borrow> {
        match self {
            Val::Borrow(it) => vec![it],
            Val::Either(_, one, other) => [one.borrows(), other.borrows()].concat(),
            Val::Parts(parts) => parts.iter().flat_map(Val::borrows).collect(),
            Val::Cases(_, cases) => (cases.iter().flatten().flatten())
                .flat_map(Val::borrows)
                .collect(),
            _ => vec![],
        }
    }

    /// Whether it contains a borrow of this slot or a later one.
    pub fn borrows_from(&self, slot: usize) -> bool {
        match self {
            Val::Uninit | Val::Untracked | Val::Term(_) => false,
            Val::Borrow(borrow) => borrow.slot >= slot,
            Val::Parts(parts) => parts.iter().any(|it| it.borrows_from(slot)),
            Val::Cases(_, cases) => cases
                .iter()
                .flatten()
                .flatten()
                .any(|it| it.borrows_from(slot)),
            Val::Either(_, one, other) => one.borrows_from(slot) || other.borrows_from(slot),
        }
    }

    pub fn project_borrow(&self, terms: &mut Terms, selector: Selector) -> Option<Val> {
        match self {
            Val::Borrow(borrow) => {
                let mut borrow = Borrow::clone(borrow);
                match (borrow.selectors.last().copied(), selector) {
                    (Some(Selector::Slice(from, _)), Selector::At(at)) => {
                        *borrow.selectors.last_mut()? = Selector::At(terms.add(from, at))
                    }
                    (Some(Selector::Slice(from, _)), Selector::Slice(a, b)) => {
                        *borrow.selectors.last_mut()? =
                            Selector::Slice(terms.add(from, a), terms.add(from, b))
                    }
                    _ => borrow.selectors.push(selector),
                }
                Some(Val::Borrow(Rc::new(borrow)))
            }
            Val::Either(test, one, other) => Some(Val::Either(
                *test,
                Rc::new(one.project_borrow(terms, selector)?),
                Rc::new(other.project_borrow(terms, selector)?),
            )),
            _ => None,
        }
    }

    pub fn inner(&self, terms: &mut Terms, selector: Selector) -> Option<Val> {
        match (self, selector) {
            (Val::Term(it), Selector::Part(..)) if !matches!(terms.sort(*it), Sort::Data(_)) => {
                None
            }
            (Val::Term(it), Selector::At(_) | Selector::Slice(..))
                if !matches!(terms.sort(*it), Sort::List(_)) =>
            {
                None
            }
            (Val::Term(it), Selector::Part(case, at)) => Some(Val::Term(terms.part(*it, case, at))),
            (Val::Term(it), Selector::At(at)) => Some(Val::Term(terms.at(*it, at))),
            (Val::Term(it), Selector::Slice(from, to)) => {
                Some(Val::Term(terms.slice(*it, from, to)))
            }
            (Val::Parts(parts), Selector::Part(0, at)) => parts.get(at as usize).cloned(),
            (Val::Cases(_, cases), Selector::Part(case, at)) => {
                cases[case as usize].as_ref()?.get(at as usize).cloned()
            }
            _ => None,
        }
    }

    pub fn with(&self, terms: &mut Terms, selectors: &[Selector], new: Val) -> Option<Val> {
        let Some((&selector, rest)) = selectors.split_first() else {
            return Some(new);
        };
        let new = self.inner(terms, selector)?.with(terms, rest, new)?;
        match (self, selector, new) {
            (&Val::Term(it), Selector::Part(case, at), Val::Term(new)) => {
                let count = terms.cases(it)[case as usize].parts.len() as u32;
                let parts = (0..count)
                    .map(|other| {
                        if other == at {
                            new
                        } else {
                            terms.part(it, case, other)
                        }
                    })
                    .collect();
                Some(Val::Term(terms.build(terms.sort(it), case, parts)))
            }
            (&Val::Term(it), Selector::At(at), Val::Term(new)) => {
                Some(Val::Term(terms.update(it, at, new)))
            }
            (&Val::Term(it), Selector::Slice(from, to), Val::Term(new)) => {
                let (zero, length) = (terms.int(0), terms.length(it));
                let (before, behind) = (terms.slice(it, zero, from), terms.slice(it, to, length));
                let front = terms.join(before, new);
                Some(Val::Term(terms.join(front, behind)))
            }
            (Val::Parts(parts), Selector::Part(_, at), new) => {
                let mut parts = Vec::clone(parts);
                parts[at as usize] = new;
                Some(Val::Parts(Rc::new(parts)))
            }
            (Val::Cases(tag, cases), Selector::Part(case, at), new) => {
                let mut cases = Vec::clone(cases);
                cases[case as usize].as_mut()?[at as usize] = new;
                Some(Val::Cases(*tag, Rc::new(cases)))
            }
            _ => None,
        }
    }

    /// How many borrows a read or a write through it visits.
    fn targets(&self) -> usize {
        match self {
            Val::Either(_, one, other) => one.targets() + other.targets(),
            _ => 1,
        }
    }

    /// Stands for a value that isn't initialized. The value of another path may be out of range here.
    fn arbitrary_like(&self, terms: &mut Terms) -> Val {
        let mut each = |all: &Vec<Val>| all.iter().map(|it| it.arbitrary_like(terms)).collect();
        match self {
            &Val::Term(it) => Val::Term(terms.unknown(UNSET, terms.sort(it))),
            Val::Parts(parts) => Val::Parts(Rc::new(each(parts))),
            Val::Cases(tag, cases) => Val::Cases(
                *tag,
                Rc::new(cases.iter().map(|it| it.as_ref().map(&mut each)).collect()),
            ),
            _ => self.clone(),
        }
    }

    pub fn chosen(terms: &mut Terms, test: Term, one: &Val, other: &Val) -> Val {
        let each = |terms: &mut Terms, a: &[Val], b: &[Val]| {
            a.iter()
                .zip(b)
                .map(|(a, b)| Val::chosen(terms, test, a, b))
                .collect::<Vec<Val>>()
        };
        match (one, other) {
            _ if one == other => one.clone(),
            (Val::Term(a), Val::Term(b)) if terms.sort(*a) == terms.sort(*b) => {
                Val::Term(terms.ite(test, *a, *b))
            }
            (Val::Parts(a), Val::Parts(b)) => Val::Parts(Rc::new(each(terms, a, b))),
            (Val::Cases(tag, a), Val::Cases(other_tag, b)) => {
                let cases = a.iter().zip(b.iter()).map(|pair| match pair {
                    (Some(a), Some(b)) => Some(each(terms, a, b)),
                    (Some(a), None) => Some(each(terms, a, &vec![Val::Uninit; a.len()])),
                    (None, Some(b)) => Some(each(terms, &vec![Val::Uninit; b.len()], b)),
                    (None, None) => None,
                });
                let cases = Rc::new(cases.collect());
                Val::Cases(terms.ite(test, *tag, *other_tag), cases)
            }
            (Val::Borrow(_) | Val::Either(..), Val::Borrow(_) | Val::Either(..))
                if one.targets() + other.targets() <= 64 =>
            {
                Val::Either(test, Rc::new(one.clone()), Rc::new(other.clone()))
            }
            (Val::Uninit, set) | (set, Val::Uninit) => {
                let any = set.arbitrary_like(terms);
                let [one, other] = [one, other].map(|it| if it == set { it } else { &any });
                Val::chosen(terms, test, one, other)
            }
            _ => Val::Untracked,
        }
    }
}

impl State {
    pub fn load(&self, terms: &mut Terms, borrow: &Val) -> Option<Val> {
        match borrow {
            Val::Borrow(borrow) => borrow
                .selectors
                .iter()
                .try_fold(self.slots.get(borrow.slot)?.1.clone(), |it, &selector| {
                    it.inner(terms, selector)
                }),
            Val::Either(test, one, other) => {
                let (one, other) = (self.load(terms, one)?, self.load(terms, other)?);
                Some(Val::chosen(terms, *test, &one, &other))
            }
            _ => None,
        }
    }

    pub fn store(&mut self, terms: &mut Terms, borrow: &Val, new: Val) -> Option<()> {
        match borrow {
            Val::Borrow(borrow) => {
                let slot = &mut self.slots.get_mut(borrow.slot)?.1;
                *slot = slot.with(terms, &borrow.selectors, new)?;
            }
            Val::Either(test, one, other) => {
                let mut otherwise = self.clone();
                self.store(terms, one, new.clone())?;
                otherwise.store(terms, other, new)?;
                for (slot, other) in self.slots.iter_mut().zip(&otherwise.slots) {
                    slot.1 = Val::chosen(terms, *test, &slot.1, &other.1);
                }
            }
            _ => return None,
        }
        Some(())
    }

    pub fn holds(&self, test: Term) -> bool {
        self.path.contains(&test) || self.known.contains(&test)
    }

    /// Resolves each outer if-then-else whose condition is decided in this state.
    pub fn decided(&self, terms: &mut Terms, mut term: Term) -> Term {
        while terms.op(term) == Op::Ite {
            let test = terms.arg(term, 0);
            let not = terms.not(test);
            term = match (self.holds(test), self.holds(not)) {
                (true, _) => terms.arg(term, 1),
                (_, true) => terms.arg(term, 2),
                _ => break,
            };
        }
        term
    }

    /// Adds the test to the path condition. Returns false if it is known to contradict the state.
    pub fn enter(&mut self, terms: &mut Terms, test: Term) -> bool {
        let parts = if terms.op(test) == Op::And {
            terms.node(test).args.clone()
        } else {
            vec![test]
        };
        for part in parts {
            let not = terms.not(part);
            if not == TRUE || self.holds(not) {
                self.path.push(FALSE);
                return false;
            }
            if part != TRUE && !self.path.contains(&part) {
                self.path.push(part);
            }
        }
        true
    }

    fn shared(&self, other: &State) -> usize {
        self.path
            .iter()
            .zip(&other.path)
            .take_while(|(a, b)| a == b)
            .count()
    }

    /// The states are mutually exclusive, because their paths diverged at a branch.
    pub fn merged(terms: &mut Terms, mut states: Vec<State>) -> Option<State> {
        while states.len() > 1 {
            states.sort_by(|a, b| a.path.cmp(&b.path));
            let at = (1..states.len()).max_by_key(|&at| states[at - 1].shared(&states[at]))?;
            let other = states.remove(at);
            states[at - 1].merge(terms, &other);
        }
        states.pop()
    }

    fn merge(&mut self, terms: &mut Terms, other: &State) {
        let shared = self.shared(other);
        let (mine, theirs) = (&self.path[shared..], &other.path[shared..]);
        let (all_mine, all_theirs) = (terms.all(mine), terms.all(theirs));
        let parting = mine
            .iter()
            .copied()
            .find(|&it| theirs.contains(&terms.not(it)));
        let test = parting.unwrap_or(all_mine);
        let either = terms.or(all_mine, all_theirs);
        self.path.truncate(shared);
        if either != TRUE {
            self.path.push(either);
        }
        self.cells.merge(test, &other.cells);
        if self.now.len() < other.now.len() {
            self.now.clone_from(&other.now);
        }
        self.known.retain(|it| other.known.contains(it));
        for (slot, other) in self.slots.iter_mut().zip(&other.slots) {
            slot.1 = Val::chosen(terms, test, &slot.1, &other.1);
        }
    }
}
