//! What holds at a point of a function.

use super::value::Value;
use crate::program::Sym;
use crate::util::FxHashMap;
use std::rc::Rc;

/// The value of a variable.
#[derive(Clone, Default, PartialEq)]
pub(super) struct Variable {
    pub(super) value: Value,
    /// On some path it still has the value that it had before the function.
    pub(super) or_unchanged: bool,
    /// Something assigns to it, so code that runs later can find another value.
    pub(super) can_change: bool,
}

type Variables = FxHashMap<Sym, Variable>;

/// The variables around a function.
struct Around {
    variables: Rc<Variables>,
    around: Option<Rc<Around>>,
    /// The function isn't called where it's written.
    is_later: bool,
}

#[derive(Clone, Default)]
pub(super) struct State {
    /// Those that have been set in this function and can change. The others are in `Walk::constants`.
    pub(super) variables: Rc<Variables>,
    around: Option<Rc<Around>>,
    /// Sorted.
    pub(super) facts: Vec<Box<[u8]>>,
    /// What the conditions around this point have read.
    pub(super) condition: Value,
    /// No path leads here.
    pub(super) is_dead: bool,
}

impl State {
    pub(super) fn unreachable() -> State {
        State {
            is_dead: true,
            ..State::default()
        }
    }

    /// The state at the start of a function that is written here.
    pub(super) fn inside(&self, is_later: bool) -> State {
        State {
            variables: Rc::default(),
            around: Some(Rc::new(Around {
                variables: Rc::clone(&self.variables),
                around: self.around.clone(),
                is_later,
            })),
            ..self.clone()
        }
    }

    #[optimize(size)]
    pub(super) fn get(&self, symbol: Sym) -> Option<Variable> {
        match self.variables.get(&symbol) {
            Some(variable) => Some(variable.clone()),
            None => self.get_around(symbol),
        }
    }

    #[optimize(size)]
    fn get_around(&self, symbol: Sym) -> Option<Variable> {
        let mut next = self.around.as_deref();
        let mut is_later = false;
        while let Some(around) = next {
            is_later |= around.is_later;
            if let Some(variable) = around.variables.get(&symbol) {
                let mut variable = variable.clone();
                variable.or_unchanged |= is_later && variable.can_change;
                return Some(variable);
            }
            next = around.around.as_deref();
        }
        None
    }

    #[optimize(size)]
    pub(super) fn set(&mut self, symbol: Sym, variable: Variable) {
        Rc::make_mut(&mut self.variables).insert(symbol, variable);
    }

    pub(super) fn remove(&mut self, symbol: Sym) {
        if self.variables.contains_key(&symbol) {
            Rc::make_mut(&mut self.variables).remove(&symbol);
        }
    }

    #[optimize(size)]
    pub(super) fn add_fact(&mut self, fact: &[u8]) {
        if let Err(at) = self.facts.binary_search_by(|it| (**it).cmp(fact)) {
            self.facts.insert(at, fact.into());
        }
    }

    pub(super) fn has_fact(&self, fact: &[u8]) -> bool {
        self.is_dead || self.facts.binary_search_by(|it| (**it).cmp(fact)).is_ok()
    }

    /// True if code that starts from either does the same.
    #[optimize(size)]
    pub(super) fn is_same(&self, other: &State) -> bool {
        self.is_dead == other.is_dead
            && self.facts == other.facts
            && self.condition == other.condition
            && (Rc::ptr_eq(&self.variables, &other.variables) || self.variables == other.variables)
    }

    /// The state where two paths meet.
    #[optimize(size)]
    pub(super) fn merge(&mut self, other: State) {
        if other.is_dead {
            return;
        }
        if self.is_dead {
            *self = other;
            return;
        }
        if !Rc::ptr_eq(&self.variables, &other.variables) {
            let missing = |variables: &Variables, symbol: &Sym| !variables.contains_key(symbol);
            let ours = self
                .variables
                .keys()
                .filter(|it| missing(&other.variables, it));
            let only_ours: Vec<Sym> = ours.copied().collect();
            for symbol in only_ours {
                let theirs = other.get_around(symbol);
                self.join(symbol, theirs.as_ref());
            }
            for (&symbol, theirs) in &*other.variables {
                if missing(&self.variables, &symbol) {
                    let ours = self.get_around(symbol).unwrap_or_else(|| Variable {
                        or_unchanged: true,
                        can_change: theirs.can_change,
                        ..Variable::default()
                    });
                    self.set(symbol, ours);
                }
                if self.variables.get(&symbol) != Some(theirs) {
                    self.join(symbol, Some(theirs));
                }
            }
        }
        self.facts
            .retain(|fact| other.facts.binary_search(fact).is_ok());
        self.condition.join(&other.condition);
    }

    /// `other`: the value on another path. `None`: the one before the function.
    #[optimize(size)]
    fn join(&mut self, symbol: Sym, other: Option<&Variable>) {
        if let Some(variable) = Rc::make_mut(&mut self.variables).get_mut(&symbol) {
            match other {
                Some(other) => {
                    variable.value.join_path(&other.value);
                    variable.or_unchanged |= other.or_unchanged;
                }
                None => variable.or_unchanged = true,
            }
        }
    }
}
