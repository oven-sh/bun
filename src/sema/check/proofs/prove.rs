//! Proves what a function says about its result and what it passes on, by going through its code with unknown
//! arguments. Loops are cut at conditions that are found by trying: those that hold at first and after each turn.

use super::ir::*;
use super::solver::follows;
use super::term::*;
use crate::util::SharedSort;
use std::rc::Rc;

/// What couldn't be proved.
#[derive(Clone, Debug)]
pub(super) struct Unproved {
    pub(super) predicate: Rc<str>,
    /// The result if there is none.
    pub(super) at: Option<(u32, u32)>,
}

#[derive(Clone)]
struct State {
    /// The value of each variable of the function.
    variables: Vec<Option<Term>>,
    facts: Vec<Term>,
    /// Those of the facts that decided which way the code went.
    path: Vec<Term>,
    /// Changes whenever something that is shared can have changed.
    time: Term,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum Exit {
    Next,
    Break,
    Continue,
}

pub(super) struct Prover<'a> {
    program: &'a Program,
    terms: Terms,
    fuel: u32,
    unproved: Vec<Unproved>,
    /// More than 0: this is only to find something out.
    quiet: u32,
    /// More than 0: this is in a condition. The code doesn't run it, so a call in it needn't return.
    in_condition: u32,
    /// The functions whose code is being used in place of a call.
    inside: Vec<usize>,
    level: u32,
    /// The arguments.
    entry: Vec<Option<Term>>,
    /// There is code that can return something else than what was looked at.
    is_incomplete: bool,
    steps: u32,
    /// The calls, assignments and declarations that have been looked at.
    looked_at: Vec<(u32, u32)>,
    /// What the calls return whose code is being used in place of them.
    returns: Vec<Vec<(State, Term)>>,
}

const FUEL: u32 = 500_000;
const FUEL_OF_QUESTION: u32 = 20_000;
const MAX_STATES: usize = 64;
/// How many statements are gone through.
const MAX_STEPS: u32 = 100_000;
/// The elements of a longer list aren't known.
const MAX_ELEMENTS: usize = 64;
const MAX_INSIDE: usize = 4;
const MAX_RETURNS: usize = 16;
const MAX_TURNS: u32 = 10;

/// Something that can hold at the start of every turn of a loop.
#[derive(Clone)]
enum Guess {
    IsInteger(Part),
    IsExact(Part),
    IsNumber(Part),
    AtMost(Part, Part),
    Same(Part, Part),
    /// A predicate on the result with this variable in its place, and with only the elements before an index of each
    /// array that was passed.
    Holds(Predicate, Part, Option<usize>),
}

#[derive(Copy, Clone)]
enum Part {
    Variable(usize),
    Length(usize),
    Term(Term),
}

/// `a && b` as `a` and `b`.
#[optimize(size)]
pub(super) fn split(predicate: &Predicate) -> Vec<Predicate> {
    match &predicate.body {
        Expr::And(a, b) => [a, b]
            .into_iter()
            .flat_map(|it| {
                split(&Predicate {
                    body: (**it).clone(),
                    ..predicate.clone()
                })
            })
            .collect(),
        _ => vec![predicate.clone()],
    }
}

/// `None`: the function isn't understood.
#[optimize(size)]
pub(super) fn prove(program: &Program, index: usize) -> Option<Vec<Unproved>> {
    let function = &program.functions[index];
    let body = function.body.as_ref()?;
    let mut terms = Terms::default();
    let time = terms.unknown(&Kind::Other);
    let mut prover = Prover {
        program,
        terms,
        fuel: FUEL,
        unproved: Vec::new(),
        quiet: 0,
        in_condition: 0,
        inside: vec![index],
        level: 0,
        entry: Vec::new(),
        is_incomplete: false,
        steps: 0,
        looked_at: Vec::new(),
        returns: Vec::new(),
    };
    let mut state = State {
        variables: vec![None; function.variables.len()],
        facts: Vec::new(),
        path: Vec::new(),
        time,
    };
    for &param in &function.params {
        let value = prover.unknown_of(function, param, &state);
        state.variables[param] = Some(value);
    }
    prover.entry = state.variables.clone();
    for &param in &function.params {
        for predicate in &function.variables[param].predicates {
            let value = state.variables[param]?;
            let holds = prover.meets(function, &mut state, param, predicate, value);
            state.facts.push(holds);
        }
    }
    let ends = prover.block(function, body, state);
    for (_, mut state) in ends {
        let nothing = prover.terms.literal(&Literal::Undefined);
        prover.returned(function, &mut state, nothing);
    }
    let is_cut_short = prover.steps >= MAX_STEPS;
    if is_cut_short {
        prover.looked_at.clear();
    }
    if (prover.is_incomplete || is_cut_short) && !function.ensures.is_empty() {
        prover
            .unproved
            .extend(function.ensures.iter().map(|it| Unproved {
                predicate: Rc::clone(&it.text),
                at: None,
            }));
    }
    // Code that nothing gets to isn't looked at.
    let missed = std::cell::RefCell::new(Vec::new());
    let miss = |variable: &Variable, at: (u32, u32)| {
        if !prover.looked_at.contains(&at) {
            let predicates = variable.predicates.iter();
            missed.borrow_mut().extend(predicates.map(|it| Unproved {
                predicate: Rc::clone(&it.text),
                at: Some(at),
            }));
        }
    };
    let mut see = |e: &Expr| match e {
        Expr::Call { callee, at, .. } => {
            let callee = &program.functions[*callee];
            let params = callee.params.iter();
            params.for_each(|&it| miss(&callee.variables[it], *at));
        }
        Expr::Assign { target, at, .. } => miss(&function.variables[*target], *at),
        _ => {}
    };
    let mut stmt = |s: &Stmt| {
        if let Stmt::Declare(variable, Some(_), at) = s {
            miss(&function.variables[*variable], *at);
        }
    };
    body.iter().for_each(|it| it.visit(&mut see, &mut stmt));
    prover.unproved.extend(missed.into_inner());
    Some(prover.unproved)
}

impl Prover<'_> {
    #[optimize(size)]
    fn follows(&mut self, state: &State, goal: Term) -> bool {
        let mut fuel = self.fuel.min(FUEL_OF_QUESTION);
        let before = fuel;
        let result = follows(&mut self.terms, &state.facts, goal, &mut fuel);
        self.fuel -= before - fuel;
        result
    }

    fn unknown_of(&mut self, of: &Function, variable: usize, state: &State) -> Term {
        let variable = &of.variables[variable];
        let value = self.terms.unknown(&variable.kind);
        match variable.is_owned {
            true => self.contents(value, state),
            false => value,
        }
    }

    /// What the array `value` holds now.
    #[optimize(size)]
    fn contents(&mut self, value: Term, state: &State) -> Term {
        match self.terms.node(value).op {
            Op::Contents
            | Op::List
            | Op::Append
            | Op::Join
            | Op::Slice
            | Op::Prefix
            | Op::Updated
            | Op::Mapped
            | Op::Filtered => value,
            Op::If => {
                let args = Rc::clone(&self.terms.node(value).args);
                let (yes, no) = (self.contents(args[1], state), self.contents(args[2], state));
                self.terms.choose(args[0], yes, no)
            }
            Op::Fresh if self.terms.node(value).args[1] == state.time => {
                self.terms.node(value).args[0]
            }
            _ => {
                let kind = self.terms.kind(value);
                self.terms.add(Op::Contents, &[value, state.time], kind)
            }
        }
    }

    /// Whether `value` is what an array holds, and not the array.
    fn is_contents(&mut self, value: Term, state: &State) -> bool {
        matches!(self.terms.kind(value), Kind::Array(_)) && self.contents(value, state) == value
    }

    /// `value` where something else can get at it too.
    fn shared(&mut self, value: Term, state: &State) -> Term {
        if !self.is_contents(value, state) {
            return value;
        }
        let kind = self.terms.kind(value);
        let own = self.terms.unknown(&Kind::Other);
        self.terms.add(Op::Fresh, &[value, state.time, own], kind)
    }

    /// What `e` gave, after other code has run that can have changed it.
    fn after(&mut self, state: &State, e: &Expr, value: Term, time: Term) -> Term {
        let is_assigned = e
            .variable()
            .is_some_and(|it| state.variables[it] != Some(value));
        if (is_assigned || state.time != time) && self.is_contents(value, state) {
            let kind = self.terms.kind(value);
            return self.terms.unknown(&kind);
        }
        value
    }

    /// `predicate` for `value`, with the variables of `state`.
    #[optimize(size)]
    fn holds(
        &mut self,
        of: &Function,
        state: &mut State,
        predicate: &Predicate,
        value: Term,
    ) -> Term {
        let before = state.variables[predicate.binder].replace(value);
        self.quiet += 1;
        self.in_condition += 1;
        let result = self.expr(of, state, &predicate.body);
        self.in_condition -= 1;
        self.quiet -= 1;
        state.variables[predicate.binder] = before;
        self.terms.is_truthy(result)
    }

    /// `predicate`, which is one of those of `variable`, for `value`.
    #[optimize(size)]
    fn meets(
        &mut self,
        of: &Function,
        state: &mut State,
        variable: usize,
        predicate: &Predicate,
        value: Term,
    ) -> Term {
        let variable = &of.variables[variable];
        if !variable.can_miss {
            return self.holds(of, state, predicate, value);
        }
        let kind = variable.kind_if_given();
        let undefined = self.terms.literal(&Literal::Undefined);
        let is_missing = self.terms.same(value, undefined);
        let given = self.terms.narrowed(value, &kind);
        let holds = self.holds(of, state, predicate, given);
        self.terms.any(&[is_missing, holds])
    }

    fn require(&mut self, state: &State, goal: Term, unproved: impl FnOnce() -> Unproved) {
        if self.quiet == 0 && !self.follows(state, goal) {
            self.unproved.push(unproved());
        }
    }

    #[optimize(size)]
    fn returned(&mut self, of: &Function, state: &mut State, value: Term) {
        if self.quiet > 0 {
            return;
        }
        let variables = std::mem::replace(&mut state.variables, self.entry.clone());
        for predicate in &of.ensures {
            for part in split(predicate) {
                let goal = self.holds(of, state, &part, value);
                self.require(state, goal, || Unproved {
                    predicate: Rc::clone(&predicate.text),
                    at: None,
                });
            }
        }
        state.variables = variables;
    }

    // ───────────────────────────── statements ─────────────────────────────

    /// How the code can end other than by returning.
    #[optimize(size)]
    fn block(&mut self, of: &Function, list: &[Stmt], state: State) -> Vec<(Exit, State)> {
        let mut live = vec![state];
        let mut ends = Vec::new();
        for stmt in list {
            // Each of them goes through the loop several times.
            if matches!(stmt, Stmt::Loop { .. }) && live.len() > 4 && self.returns.is_empty() {
                live = vec![self.merged(of, &live)];
            }
            let mut next = Vec::new();
            for state in live {
                for (exit, state) in self.stmt(of, stmt, state) {
                    match exit {
                        Exit::Next => next.push(state),
                        exit => ends.push((exit, state)),
                    }
                }
            }
            if next.len() > MAX_STATES && !self.returns.is_empty() {
                self.is_incomplete = true;
                return ends;
            }
            if next.len() > MAX_STATES {
                next = vec![self.merged(of, &next)];
            }
            live = next;
        }
        ends.extend(live.into_iter().map(|it| (Exit::Next, it)));
        ends
    }

    /// What holds in all of `states`.
    #[optimize(size)]
    fn merged(&mut self, of: &Function, states: &[State]) -> State {
        let mut all = states[0].clone();
        let others = &states[1..];
        all.facts
            .retain(|fact| others.iter().all(|it| it.facts.contains(fact)));
        all.path
            .retain(|fact| others.iter().all(|it| it.path.contains(fact)));
        if others.iter().any(|it| it.time != all.time) {
            all.time = self.terms.unknown(&Kind::Other);
        }
        for variable in 0..all.variables.len() {
            let Some(value) = all.variables[variable] else {
                continue;
            };
            let values = || others.iter().map(|it| it.variables[variable]);
            if values().all(|it| it == Some(value)) {
                continue;
            }
            let kind = self.terms.kind(value);
            let is_alike = values().all(|it| it.is_some_and(|it| self.terms.kind(it) == kind));
            all.variables[variable] = Some(match is_alike {
                true if kind == of.variables[variable].kind.base() => {
                    self.unknown_of(of, variable, &all)
                }
                _ => self.odd_value(of, variable, &all),
            });
        }
        all
    }

    /// A value that isn't what the variable is declared to be.
    #[optimize(size)]
    fn odd_value(&mut self, of: &Function, variable: usize, state: &State) -> Term {
        match of.variables[variable].is_owned {
            true => {
                let list = self.terms.unknown(&Kind::Array(Rc::new(Kind::Other)));
                self.contents(list, state)
            }
            false => self.terms.unknown(&Kind::Other),
        }
    }

    /// What `variable` holds if other code can have changed it.
    #[optimize(size)]
    fn given(&mut self, of: &Function, state: &mut State, variable: usize) -> Term {
        let value = self.unknown_of(of, variable, state);
        // What an object or an array holds can have changed since the conditions were checked.
        let is_plain = of.variables[variable].kind.is_primitive();
        let predicates = of.variables[variable].predicates.iter();
        for predicate in predicates.filter(|it| is_plain && is_about_value(it)) {
            let holds = self.meets(of, state, variable, predicate, value);
            state.facts.push(holds);
        }
        value
    }

    #[optimize(size)]
    fn stmt(&mut self, of: &Function, stmt: &Stmt, mut state: State) -> Vec<(Exit, State)> {
        if self.steps >= MAX_STEPS {
            return Vec::new();
        }
        self.steps += 1;
        match stmt {
            Stmt::Expr(e) => {
                self.expr(of, &mut state, e);
            }
            Stmt::Declare(variable, value, at) => match value {
                // `declare const limit: Nat`
                Some(Expr::Given(it)) if it == variable => {
                    self.looked_at.push(*at);
                    state.variables[*variable] = Some(self.given(of, &mut state, *variable));
                }
                None => {
                    self.looked_at.push(*at);
                    state.variables[*variable] = Some(self.given(of, &mut state, *variable));
                }
                Some(value) => {
                    let value = self.expr(of, &mut state, value);
                    self.assign(of, &mut state, *variable, value, *at);
                }
            },
            Stmt::Return(value) => {
                let value = match value {
                    Some(value) => self.expr(of, &mut state, value),
                    None => self.terms.literal(&Literal::Undefined),
                };
                match self.returns.last_mut() {
                    Some(returns) => returns.push((state, value)),
                    None => self.returned(of, &mut state, value),
                }
                return Vec::new();
            }
            Stmt::If(test, yes, no) => {
                let test = self.expr(of, &mut state, test);
                let test = self.terms.is_truthy(test);
                let not = self.terms.not(test);
                let mut ends = Vec::new();
                for (fact, list) in [(test, yes), (not, no)] {
                    if self.terms.as_boolean(fact) == Some(false) {
                        let looked_at = std::cell::RefCell::new(&mut self.looked_at);
                        let mut see = |e: &Expr| {
                            if let Expr::Call { at, .. } | Expr::Assign { at, .. } = e {
                                looked_at.borrow_mut().push(*at);
                            }
                        };
                        let mut stmt = |s: &Stmt| {
                            if let Stmt::Declare(_, _, at) = s {
                                looked_at.borrow_mut().push(*at);
                            }
                        };
                        list.iter().for_each(|it| it.visit(&mut see, &mut stmt));
                        continue;
                    }
                    let mut state = state.clone();
                    state.facts.push(fact);
                    state.path.push(fact);
                    ends.extend(self.block(of, list, state));
                }
                return ends;
            }
            Stmt::Loop {
                runs_first,
                test,
                update,
                body,
            } => {
                let mut ends = Vec::new();
                let starts = match runs_first {
                    false => vec![state],
                    true => self.turn(of, body, update.as_ref(), state, &mut ends),
                };
                for state in starts {
                    self.repeat(of, test.as_ref(), update.as_ref(), body, &state, &mut ends);
                }
                return ends.into_iter().map(|it| (Exit::Next, it)).collect();
            }
            Stmt::Break => return vec![(Exit::Break, state)],
            Stmt::Continue => return vec![(Exit::Continue, state)],
            Stmt::Throw => return Vec::new(),
            Stmt::Try(block, handler, finalizer) => {
                let mut ends = Vec::new();
                if !finalizer.is_empty() {
                    self.finalizer_of_exits(of, &state, block, handler.as_ref(), finalizer);
                }
                if let Some((variable, handler)) = handler {
                    let mut assigned = assigned_in(block, &[]);
                    assigned.extend(variable);
                    // It can have thrown anywhere.
                    let mut start = state.clone();
                    self.forget(of, &mut start, &assigned, true);
                    for &it in &assigned {
                        if !of.variables[it].is_owned {
                            start.variables[it] = Some(self.terms.unknown(&Kind::Other));
                        }
                    }
                    ends = self.block(of, handler, start);
                }
                ends.extend(self.block(of, block, state));
                let mut all = Vec::new();
                for (exit, state) in ends {
                    let after = self.block(of, finalizer, state);
                    all.extend(after.into_iter().map(|it| match it.0 {
                        Exit::Next => (exit, it.1),
                        _ => it,
                    }));
                }
                return all;
            }
        }
        vec![(Exit::Next, state)]
    }

    /// `finally` also runs on the way of a `return` and of an exception.
    #[optimize(size)]
    fn finalizer_of_exits(
        &mut self,
        of: &Function,
        state: &State,
        block: &[Stmt],
        handler: Option<&(Option<usize>, Vec<Stmt>)>,
        finalizer: &[Stmt],
    ) {
        let mut assigned = assigned_in(block, &[]);
        let mut all: Vec<&Stmt> = block.iter().collect();
        if let Some((variable, handler)) = handler {
            assigned.extend(variable);
            assigned.extend(assigned_in(handler, &[]));
            all.extend(handler);
        }
        let mut start = state.clone();
        start.time = self.terms.unknown(&Kind::Other);
        for &it in &assigned {
            start.variables[it] = Some(self.odd_value(of, it, &start));
        }
        self.block(of, finalizer, start);
        // It can change the array that is being returned.
        let returns = std::cell::Cell::new(false);
        let mut see = |s: &Stmt| returns.set(returns.get() || matches!(s, Stmt::Return(_)));
        all.iter().for_each(|it| it.visit(&mut |_| {}, &mut see));
        let is_list = |it: usize| matches!(of.variables[it].kind, Kind::Array(_));
        let changes = self.has_effects(of, finalizer, &[], &mut Vec::new())
            || assigned_in(finalizer, &[]).into_iter().any(is_list);
        let is_plain = |it: &Kind| matches!(it.base(), Kind::Number | Kind::String | Kind::Boolean);
        let mut kinds = of.params.iter().map(|&it| &of.variables[it].kind);
        let are_plain = of.result.as_ref().is_some_and(is_plain) && kinds.all(is_plain);
        self.is_incomplete |= returns.get() && changes && !are_plain;
    }

    #[optimize(size)]
    fn assign(
        &mut self,
        of: &Function,
        state: &mut State,
        variable: usize,
        value: Term,
        at: (u32, u32),
    ) {
        if self.quiet == 0 && self.inside.len() == 1 {
            self.looked_at.push(at);
        }
        let mut value = value;
        let declared = of.variables[variable].kind.base();
        if self.terms.node(value).op == Op::List
            && self.terms.node(value).args.is_empty()
            && matches!(declared, Kind::Array(_))
        {
            value = self.terms.add(Op::List, &[], declared);
        }
        for predicate in &of.variables[variable].predicates {
            let goal = self.meets(of, state, variable, predicate, value);
            self.require(state, goal, || Unproved {
                predicate: Rc::clone(&predicate.text),
                at: Some(at),
            });
        }
        let value = match of.variables[variable].is_owned {
            true => value,
            false => self.shared(value, state),
        };
        if of.variables[variable].is_shared {
            state.time = self.terms.unknown(&Kind::Other);
        }
        state.variables[variable] = Some(value);
    }

    #[optimize(size)]
    fn forget(
        &mut self,
        of: &Function,
        state: &mut State,
        variables: &[usize],
        forgets_shared: bool,
    ) {
        if forgets_shared {
            state.time = self.terms.unknown(&Kind::Other);
        }
        for &it in variables {
            let value = self.unknown_of(of, it, state);
            state.variables[it] = Some(value);
        }
    }

    // ───────────────────────────── loops ─────────────────────────────

    /// One turn after the test. Returns the states in which the next one starts, and adds those that leave the loop.
    #[optimize(size)]
    fn turn(
        &mut self,
        of: &Function,
        body: &[Stmt],
        update: Option<&Expr>,
        state: State,
        left: &mut Vec<State>,
    ) -> Vec<State> {
        let mut next = Vec::new();
        for (exit, mut state) in self.block(of, body, state) {
            if exit == Exit::Break {
                left.push(state);
                continue;
            }
            if let Some(update) = update {
                self.expr(of, &mut state, update);
            }
            next.push(state);
        }
        next
    }

    #[optimize(size)]
    fn repeat(
        &mut self,
        of: &Function,
        test: Option<&Expr>,
        update: Option<&Expr>,
        body: &[Stmt],
        state: &State,
        ends: &mut Vec<State>,
    ) {
        let more: Vec<&Expr> = test.into_iter().chain(update).collect();
        let assigned = assigned_in(body, &more);
        let has_effects = self.has_effects(of, body, &more, &mut Vec::new());
        let mut first = state.clone();
        let mut guesses = Vec::new();
        for guess in self.guesses(of, state, &assigned, body, &more) {
            if let Some(holds) = self.guessed(of, &mut first, &guess)
                && self.follows(&first, holds)
            {
                guesses.push(guess);
            }
        }
        // What isn't what it's declared to be, such as an element behind the end of an array.
        let mut odd: Vec<usize> = Vec::new();
        self.find_odd(of, state, &assigned, &mut odd);
        for turn in 0.. {
            let is_done = turn >= MAX_TURNS;
            if is_done {
                guesses.clear();
            }
            let mut start = state.clone();
            self.forget(of, &mut start, &assigned, has_effects);
            for &it in &odd {
                start.variables[it] = Some(self.odd_value(of, it, &start));
            }
            for guess in &guesses {
                if let Some(holds) = self.guessed(of, &mut start, guess) {
                    start.facts.push(holds);
                }
            }
            self.quiet += 1;
            let mut inside = start.clone();
            if let Some(test) = test {
                let holds = self.expr(of, &mut inside, test);
                let holds = self.terms.is_truthy(holds);
                inside.facts.push(holds);
            }
            let before = (guesses.len(), odd.len());
            let was_incomplete = self.is_incomplete;
            for mut end in self.turn(of, body, update, inside, &mut Vec::new()) {
                self.find_odd(of, &end, &assigned, &mut odd);
                let mut kept = Vec::new();
                for guess in guesses {
                    if let Some(holds) = self.guessed(of, &mut end, &guess)
                        && self.follows(&end, holds)
                    {
                        kept.push(guess);
                    }
                }
                guesses = kept;
            }
            self.is_incomplete = was_incomplete;
            self.quiet -= 1;
            if (guesses.len(), odd.len()) != before {
                continue;
            }
            // They hold at the start of every turn. Now for what the code does with that.
            let mut inside = start;
            let mut after = None;
            if let Some(test) = test {
                let holds = self.expr(of, &mut inside, test);
                let holds = self.terms.is_truthy(holds);
                let not = self.terms.not(holds);
                let mut end = inside.clone();
                end.facts.push(not);
                after = Some(end);
                inside.facts.push(holds);
            }
            self.turn(of, body, update, inside, ends);
            ends.extend(after);
            return;
        }
    }

    #[optimize(size)]
    fn find_odd(&self, of: &Function, state: &State, assigned: &[usize], odd: &mut Vec<usize>) {
        for &it in assigned {
            let variable = &of.variables[it];
            if let Some(value) = state.variables[it]
                && self.terms.kind(value) != variable.kind.base()
                && !odd.contains(&it)
            {
                odd.push(it);
            }
        }
    }

    #[optimize(size)]
    fn guesses(
        &mut self,
        of: &Function,
        state: &State,
        assigned: &[usize],
        body: &[Stmt],
        more: &[&Expr],
    ) -> Vec<Guess> {
        let mut parts = Vec::new();
        let mut guesses = Vec::new();
        let mut indexes = Vec::new();
        for &it in assigned {
            let Some(value) = state.variables[it] else {
                continue;
            };
            match of.variables[it].kind.base() {
                Kind::Number if self.terms.is_number(value) => {
                    parts.push((Part::Variable(it), value));
                    indexes.push(it);
                }
                Kind::Array(_) if of.variables[it].is_owned => {
                    let length = self.terms.length(value);
                    parts.push((Part::Length(it), length));
                }
                _ => {}
            }
        }
        let mut others: Vec<Part> = vec![Part::Term(self.terms.number(0.0))];
        let bounds = std::cell::RefCell::new(Vec::new());
        let mut see = |e: &Expr| {
            if let Expr::Binary(
                Binary::Lt | Binary::Le | Binary::Gt | Binary::Ge | Binary::Ne | Binary::Eq,
                a,
                b,
            ) = e
            {
                bounds.borrow_mut().extend([(**a).clone(), (**b).clone()]);
            }
        };
        body.iter().for_each(|it| it.visit(&mut see, &mut |_| {}));
        more.iter().for_each(|it| it.visit(&mut see));
        for bound in bounds.into_inner() {
            let mut depends = false;
            bound.visit(&mut |e| match e {
                Expr::Variable(it) => {
                    depends |= assigned.contains(it) || state.variables[*it].is_none()
                }
                Expr::Assign { .. }
                | Expr::Unknown { .. }
                | Expr::Await(..)
                | Expr::SetIndex(_)
                | Expr::Call { .. } => depends = true,
                _ => {}
            });
            if depends {
                continue;
            }
            self.quiet += 1;
            let value = self.expr(of, &mut state.clone(), &bound);
            self.quiet -= 1;
            let is_known = others
                .iter()
                .any(|it| matches!(it, Part::Term(it) if *it == value));
            if self.terms.is_number(value) && !is_known && others.len() < 8 {
                others.push(Part::Term(value));
            }
        }
        for (index, &(part, first)) in parts.iter().enumerate() {
            guesses.extend([
                Guess::IsInteger(part),
                Guess::IsExact(part),
                Guess::IsNumber(part),
            ]);
            let first = Part::Term(first);
            let after = parts[index + 1..].iter().map(|it| it.0);
            for other in std::iter::once(first)
                .chain(others.iter().copied())
                .chain(after)
            {
                guesses.extend([
                    Guess::AtMost(part, other),
                    Guess::AtMost(other, part),
                    Guess::Same(part, other),
                ]);
            }
        }
        for &it in assigned {
            let variable = &of.variables[it];
            let own = variable.predicates.iter();
            let subject = Part::Variable(it);
            guesses.extend(own.map(|predicate| Guess::Holds(predicate.clone(), subject, None)));
        }
        let subjects = assigned.iter().map(|&it| Part::Variable(it));
        let mut subjects: Vec<Part> = subjects.collect();
        // `return true` behind the loop
        let literals = std::cell::RefCell::new(Vec::new());
        let mut stmt = |s: &Stmt| {
            if let Stmt::Return(Some(Expr::Literal(it))) = s
                && !literals.borrow().contains(it)
            {
                literals.borrow_mut().push(it.clone());
            }
        };
        let whole = of.body.iter().flatten();
        whole.for_each(|it| it.visit(&mut |_| {}, &mut stmt));
        for it in literals.into_inner().iter().take(3) {
            subjects.push(Part::Term(self.terms.literal(it)));
        }
        for predicate in of.ensures.iter().flat_map(split) {
            for &subject in &subjects {
                guesses.push(Guess::Holds(predicate.clone(), subject, None));
                let is_it = |index: usize| matches!(subject, Part::Variable(it) if it == index);
                let indexes = indexes.iter().filter(|&&index| !is_it(index));
                let guess = |&index: &usize| Guess::Holds(predicate.clone(), subject, Some(index));
                guesses.extend(indexes.map(guess));
            }
        }
        guesses
    }

    fn part(&mut self, state: &State, part: Part) -> Option<Term> {
        Some(match part {
            Part::Variable(it) => state.variables[it]?,
            Part::Length(it) => {
                let value = self.contents(state.variables[it]?, state);
                self.terms.length(value)
            }
            Part::Term(it) => it,
        })
    }

    #[optimize(size)]
    fn guessed(&mut self, of: &Function, state: &mut State, guess: &Guess) -> Option<Term> {
        Some(match guess {
            Guess::IsInteger(part) | Guess::IsExact(part) | Guess::IsNumber(part) => {
                let value = self.part(state, *part)?;
                if !self.terms.is_number(value) {
                    return None;
                }
                match guess {
                    Guess::IsInteger(_) => self.terms.is_integer(value),
                    Guess::IsExact(_) => self.terms.is_exact(value),
                    _ => {
                        let nan = self.terms.is_nan(value);
                        self.terms.not(nan)
                    }
                }
            }
            Guess::AtMost(a, b) | Guess::Same(a, b) => {
                let (a, b) = (self.part(state, *a)?, self.part(state, *b)?);
                if !self.terms.is_number(a) || !self.terms.is_number(b) {
                    return None;
                }
                match guess {
                    Guess::AtMost(..) => self.terms.compared(a, b, true),
                    _ => self.terms.identical(a, b),
                }
            }
            Guess::Holds(predicate, subject, index) => {
                let value = self.part(state, *subject)?;
                let mut params = self.entry.clone();
                if let Some(index) = index {
                    let index = state.variables[*index]?;
                    for param in params.iter_mut().flatten() {
                        if matches!(self.terms.kind(*param), Kind::Array(_)) {
                            let all = self.contents(*param, state);
                            let kind = self.terms.kind(all);
                            *param = self.terms.add(Op::Prefix, &[all, index], kind);
                        }
                    }
                }
                if let Part::Variable(variable) = subject
                    && (of.variables[*variable].predicates.iter())
                        .any(|it| it.binder == predicate.binder)
                {
                    params.clone_from(&state.variables);
                }
                let variables = std::mem::replace(&mut state.variables, params);
                let holds = self.holds(of, state, predicate, value);
                state.variables = variables;
                holds
            }
        })
    }

    // ───────────────────────────── effects ─────────────────────────────

    /// Whether code can change something that others can see.
    #[optimize(size)]
    fn has_effects(
        &self,
        of: &Function,
        list: &[Stmt],
        more: &[&Expr],
        seen: &mut Vec<usize>,
    ) -> bool {
        let found = std::cell::Cell::new(false);
        let seen = std::cell::RefCell::new(seen);
        let mut see = |e: &Expr| match e {
            Expr::Unknown { .. } | Expr::Await(..) => found.set(true),
            Expr::Library(Library::Push | Library::Pop, args) => {
                found.set(found.get() || !is_owned(of, args.first()));
            }
            Expr::SetIndex(parts) => found.set(found.get() || !is_owned(of, Some(&parts.0))),
            Expr::Library(function, args) if function.takes_callback() => {
                found.set(found.get() || !matches!(args.get(1), Some(Expr::Lambda(_))));
            }
            Expr::Assign { target, .. } => {
                found.set(found.get() || of.variables[*target].is_shared);
            }
            Expr::Call { callee, .. } => {
                let callee = *callee;
                if seen.borrow().contains(&callee) {
                    return;
                }
                seen.borrow_mut().push(callee);
                let function = &self.program.functions[callee];
                let has_effects = match &function.body {
                    Some(body) => self.has_effects(function, body, &[], &mut seen.borrow_mut()),
                    None => true,
                };
                found.set(found.get() || has_effects);
            }
            _ => {}
        };
        list.iter().for_each(|it| it.visit(&mut see, &mut |_| {}));
        more.iter().for_each(|it| it.visit(&mut see));
        found.get()
    }

    // ───────────────────────────── expressions ─────────────────────────────

    /// Evaluates code that only runs if `test` holds. What it finds out holds only then.
    #[optimize(size)]
    fn under(&mut self, of: &Function, state: &mut State, test: Term, e: &Expr) -> Term {
        let mut inside = state.clone();
        inside.facts.push(test);
        let from = inside.facts.len();
        let value = self.expr(of, &mut inside, e);
        for &fact in &inside.facts[from..] {
            let fact = self.terms.implies(&[test], fact);
            state.facts.push(fact);
        }
        if inside.time != state.time {
            state.time = self.terms.unknown(&Kind::Other);
        }
        for (variable, after) in inside.variables.into_iter().enumerate() {
            let before = state.variables[variable];
            if let (Some(before), Some(after)) = (before, after)
                && before != after
            {
                let is_owned = of.variables[variable].is_owned;
                let both = match self.terms.kind(before) == self.terms.kind(after) {
                    _ if is_owned => self.unknown_of(of, variable, state),
                    true => self.terms.choose(test, after, before),
                    false => self.terms.unknown(&Kind::Other),
                };
                state.variables[variable] = Some(both);
            }
        }
        value
    }

    #[optimize(size)]
    fn expr(&mut self, of: &Function, state: &mut State, e: &Expr) -> Term {
        match e {
            Expr::Literal(it) => self.terms.literal(it),
            Expr::Variable(it) => match state.variables[*it] {
                Some(value) => value,
                None => self.terms.unknown(&Kind::Other),
            },
            Expr::Narrow(kind, e) => {
                let value = self.expr(of, state, e);
                let kind = kind.base();
                match self.is_contents(value, state) {
                    true => value,
                    false => self.terms.narrowed(value, &kind),
                }
            }
            Expr::Minus(e) => {
                let value = self.expr(of, state, e);
                self.converted(state, &[value]);
                match self.terms.is_number(value) {
                    true => self.terms.negated(value),
                    false => self.terms.unknown(&Kind::Other),
                }
            }
            Expr::Not(e) => {
                let value = self.expr(of, state, e);
                let value = self.terms.is_truthy(value);
                self.terms.not(value)
            }
            Expr::And(a, b) => {
                let a = self.expr(of, state, a);
                let test = self.terms.is_truthy(a);
                let b = self.under(of, state, test, b);
                self.chosen(test, b, a)
            }
            Expr::Or(a, b) => {
                let a = self.expr(of, state, a);
                let test = self.terms.is_truthy(a);
                let not = self.terms.not(test);
                let b = self.under(of, state, not, b);
                self.chosen(test, a, b)
            }
            Expr::Conditional(parts) => {
                let test = self.expr(of, state, &parts.0);
                let test = self.terms.is_truthy(test);
                let not = self.terms.not(test);
                let yes = self.under(of, state, test, &parts.1);
                let no = self.under(of, state, not, &parts.2);
                self.chosen(test, yes, no)
            }
            Expr::Binary(op, a, b) => {
                let a = self.expr(of, state, a);
                let b = self.expr(of, state, b);
                self.binary(state, *op, a, b)
            }
            Expr::Index(list, index) => {
                let value = self.expr(of, state, list);
                let time = state.time;
                let index = self.expr(of, state, index);
                let value = self.after(state, list, value, time);
                self.element(state, value, index)
            }
            Expr::Property(object, name) => {
                let object = self.expr(of, state, object);
                let kind = match self.terms.kind(object) {
                    Kind::Object(all) => {
                        let found = all.iter().find(|it| it.0 == *name && !it.2);
                        found.map_or(Kind::Other, |it| it.1.base())
                    }
                    _ => Kind::Other,
                };
                (self.terms).add(Op::Property(Rc::clone(name)), &[object, state.time], kind)
            }
            Expr::Array(parts) if parts.len() > MAX_ELEMENTS => {
                for (part, _) in parts {
                    self.expr(of, state, part);
                }
                let list = self.terms.unknown(&Kind::Array(Rc::new(Kind::Other)));
                if parts.iter().all(|it| !it.1) {
                    let held = self.contents(list, state);
                    let length = self.terms.length(held);
                    let count = self.terms.number(parts.len() as f64);
                    let same = self.terms.equal(length, count);
                    state.facts.push(same);
                }
                list
            }
            Expr::Array(parts) => {
                let mut list = None;
                let mut kind = None;
                for (part, is_spread) in parts {
                    let mut value = self.expr(of, state, part);
                    if !is_spread {
                        value = self.shared(value, state);
                    }
                    let value_kind = self.terms.kind(value);
                    let element = match (&value_kind, is_spread) {
                        (Kind::Array(of), true) => of.base(),
                        (_, true) => Kind::Other,
                        (other, false) => other.clone(),
                    };
                    let known = kind.get_or_insert_with(|| element.clone());
                    if *known != element {
                        *known = Kind::Other;
                    }
                    let kind = Kind::Array(Rc::new(known.clone()));
                    let before =
                        list.unwrap_or_else(|| self.terms.add(Op::List, &[], kind.clone()));
                    list = Some(match is_spread {
                        false => self.terms.add(Op::Append, &[before, value], kind),
                        true => {
                            let value = self.contents(value, state);
                            self.terms.add(Op::Join, &[before, value], kind)
                        }
                    });
                }
                let empty = Kind::Array(Rc::new(Kind::Other));
                list.unwrap_or_else(|| self.terms.add(Op::List, &[], empty))
            }
            Expr::Object(parts) => {
                let mut properties = Vec::new();
                for (name, part) in parts {
                    let value = self.expr(of, state, part);
                    let value = self.shared(value, state);
                    properties.push((Rc::clone(name), value));
                }
                let kinds = properties.iter();
                let kinds = kinds.map(|it| (Rc::clone(&it.0), self.terms.kind(it.1), false));
                let object = Kind::Object(kinds.collect());
                let object = self.terms.unknown(&object);
                for (name, value) in properties {
                    let kind = self.terms.kind(value);
                    let property = self
                        .terms
                        .add(Op::Property(name), &[object, state.time], kind);
                    let same = self.terms.identical(property, value);
                    state.facts.push(same);
                }
                object
            }
            Expr::Lambda(lambda) => {
                self.calls_in(of, state, lambda, None);
                self.terms.unknown(&Kind::Other)
            }
            Expr::Assign {
                target,
                value,
                gives_old,
                at,
            } => {
                let before = state.variables[*target];
                let value = self.expr(of, state, value);
                self.assign(of, state, *target, value, *at);
                match before {
                    Some(before) if *gives_old => before,
                    _ => value,
                }
            }
            Expr::SetIndex(parts) => {
                let list = self.expr(of, state, &parts.0);
                let time = state.time;
                let index = self.expr(of, state, &parts.1);
                let value = self.expr(of, state, &parts.2);
                let value = self.shared(value, state);
                let list = self.after(state, &parts.0, list, time);
                match parts.0.variable() {
                    Some(variable) if of.variables[variable].is_owned => {
                        let inside = self.terms.is_inside(list, index);
                        let kind = self.terms.kind(list);
                        let kind = self.kind_with(&kind, value);
                        let new = match self.follows(state, inside) {
                            true => self.terms.add(Op::Updated, &[list, index, value], kind),
                            false => self.unknown_of(of, variable, state),
                        };
                        state.variables[variable] = Some(new);
                    }
                    _ => state.time = self.terms.unknown(&Kind::Other),
                }
                value
            }
            Expr::Library(function, args) => self.library(of, state, *function, args),
            Expr::Call { callee, args, at } => self.call(of, state, *callee, args, *at),
            Expr::Given(variable) => self.given(of, state, *variable),
            Expr::Constant(id, kind) => {
                let name = Op::Function(format!("const {id}").into());
                self.terms.add(name, &[], kind.base())
            }
            Expr::Opaque(kind) => self.terms.unknown(kind),
            Expr::Await(kind, e) => {
                self.expr(of, state, e);
                state.time = self.terms.unknown(&Kind::Other);
                self.terms.unknown(kind)
            }
            Expr::Never(e) => {
                self.expr(of, state, e);
                if self.in_condition == 0 {
                    let no = self.terms.boolean(false);
                    state.facts.push(no);
                }
                self.terms.unknown(&Kind::Other)
            }
            Expr::Shown(parts) => {
                for part in parts {
                    self.expr(of, state, part);
                }
                self.terms.literal(&Literal::Undefined)
            }
            Expr::Unknown {
                kind,
                parts,
                assigned,
            } => {
                for part in parts {
                    self.expr(of, state, part);
                }
                self.forget(of, state, assigned, true);
                self.terms.unknown(kind)
            }
        }
    }

    fn chosen(&mut self, test: Term, yes: Term, no: Term) -> Term {
        self.terms.choose(test, yes, no)
    }

    fn is_primitive(&self, value: Term) -> bool {
        matches!(
            self.terms.kind(value),
            Kind::Number | Kind::String | Kind::Boolean
        )
    }

    /// `valueOf` and `toString` of an object can do anything.
    fn converted(&mut self, state: &mut State, values: &[Term]) {
        if self.in_condition == 0 && !values.iter().all(|it| self.is_primitive(*it)) {
            state.time = self.terms.unknown(&Kind::Other);
        }
    }

    /// The number or the text that an object stands for can change.
    #[optimize(size)]
    fn compared(&mut self, state: &mut State, a: Term, b: Term, or_equal: bool) -> Term {
        if self.is_primitive(a) && self.is_primitive(b) {
            return self.terms.compared(a, b, or_equal);
        }
        self.converted(state, &[a, b]);
        let name = if or_equal { "<= at" } else { "< at" };
        let args = [a, b, state.time];
        self.terms
            .add(Op::Function(name.into()), &args, Kind::Boolean)
    }

    #[optimize(size)]
    fn binary(&mut self, state: &mut State, op: Binary, a: Term, b: Term) -> Term {
        match op {
            Binary::Lt => return self.compared(state, a, b, false),
            Binary::Le => return self.compared(state, a, b, true),
            Binary::Gt => return self.compared(state, b, a, false),
            Binary::Ge => return self.compared(state, b, a, true),
            // `[] === []`
            Binary::Eq | Binary::Ne if self.is_contents(a, state) || self.is_contents(b, state) => {
                return self.terms.unknown(&Kind::Boolean);
            }
            Binary::Eq => return self.terms.same(a, b),
            Binary::Ne => {
                let same = self.terms.same(a, b);
                return self.terms.not(same);
            }
            _ => {}
        }
        self.converted(state, &[a, b]);
        if !self.terms.is_number(a) || !self.terms.is_number(b) {
            let is_text = self.terms.kind(a) == Kind::String || self.terms.kind(b) == Kind::String;
            if op != Binary::Add || !is_text {
                return self.terms.unknown(&Kind::Other);
            }
            let time = match self.is_primitive(a) && self.is_primitive(b) {
                true => self.terms.literal(&Literal::Undefined),
                false => state.time,
            };
            let text = self
                .terms
                .add(Op::Function("+".into()), &[a, b, time], Kind::String);
            if self.terms.kind(a) == self.terms.kind(b) {
                let length = self.terms.length(text);
                let (a, b) = (self.terms.length(a), self.terms.length(b));
                let sum = self.terms.sum(a, b);
                let same = self.terms.equal(length, sum);
                state.facts.push(same);
            }
            return text;
        }
        if matches!(op, Binary::Add | Binary::Sub) {
            let exact = match op {
                Binary::Add => self.terms.sum(a, b),
                _ => self.terms.difference(a, b),
            };
            let (low, high) = (self.terms.number(-EXACT), self.terms.number(EXACT));
            let (exact_a, exact_b) = (self.terms.is_exact(a), self.terms.is_exact(b));
            let above = self.terms.at_most(low, exact);
            let below = self.terms.at_most(exact, high);
            let is_exact = self.terms.all(&[exact_a, exact_b, above, below]);
            if self.follows(state, is_exact) {
                return exact;
            }
        }
        // `1 / -0` isn't `1 / 0`.
        if op == Binary::Div && self.terms.as_number(b) == Some(0.0) {
            return self.terms.unknown(&Kind::Number);
        }
        self.terms.add(Op::Rounded(op), &[a, b], Kind::Number)
    }

    #[optimize(size)]
    fn element(&mut self, state: &mut State, list: Term, index: Term) -> Term {
        let kind = self.terms.kind(list);
        if matches!(kind, Kind::Array(_) | Kind::String) && self.terms.is_number(index) {
            let list = match kind {
                Kind::String => list,
                _ => self.contents(list, state),
            };
            let inside = self.terms.is_inside(list, index);
            if self.follows(state, inside) {
                let element = self.terms.at(list, index);
                if kind == Kind::String {
                    let length = self.terms.length(element);
                    let one = self.terms.number(1.0);
                    let is_one = self.terms.equal(length, one);
                    state.facts.push(is_one);
                }
                return element;
            }
            return self
                .terms
                .add(Op::Function("[]".into()), &[list, index], Kind::Other);
        }
        self.terms.unknown(&Kind::Other)
    }

    /// The kind of a list of the kind `list` that holds `value` too.
    fn kind_with(&self, list: &Kind, value: Term) -> Kind {
        match list {
            Kind::Array(of) if of.base() == self.terms.kind(value) => list.clone(),
            _ => Kind::Array(Rc::new(Kind::Other)),
        }
    }

    /// Checks the calls in a function that gets an element of `list`. Without one it can be called at any time.
    #[optimize(size)]
    fn calls_in(&mut self, of: &Function, state: &State, lambda: &Lambda, list: Option<Term>) {
        let has_call = std::cell::Cell::new(false);
        lambda.body.visit(&mut |it| {
            has_call.set(has_call.get() || matches!(it, Expr::Call { .. }));
        });
        if self.quiet > 0 || !has_call.get() {
            return;
        }
        let mut inside = state.clone();
        if list.is_none() {
            inside.time = self.terms.unknown(&Kind::Other);
            for it in reassigned(of) {
                inside.variables[it] = Some(self.given(of, &mut inside, it));
            }
        }
        for &param in &lambda.params {
            inside.variables[param] = Some(self.terms.unknown(&Kind::Other));
        }
        let list = list.filter(|&it| matches!(self.terms.kind(it), Kind::Array(_)));
        if let (Some(list), Some(&param)) = (list, lambda.params.first()) {
            let index = self.terms.unknown(&Kind::Number);
            let is_inside = self.terms.is_inside(list, index);
            inside.facts.push(is_inside);
            inside.variables[param] = Some(self.terms.at(list, index));
            if let Some(&second) = lambda.params.get(1) {
                inside.variables[second] = Some(index);
            }
        }
        self.expr(of, &mut inside, &lambda.body);
    }

    /// What `lambda` gives for an element of `list`.
    #[optimize(size)]
    fn of_element(
        &mut self,
        of: &Function,
        state: &State,
        list: Term,
        lambda: &Expr,
    ) -> Option<(Term, u32)> {
        let Expr::Lambda(lambda) = lambda else {
            return None;
        };
        self.calls_in(of, state, lambda, Some(list));
        let &[param] = &lambda.params[..] else {
            return None;
        };
        let kind = match self.terms.kind(list) {
            Kind::Array(of) => of.base(),
            _ => return None,
        };
        let level = self.level;
        let element = self.terms.add(Op::Element(level), &[], kind);
        let mut inside = state.clone();
        inside.variables[param] = Some(element);
        self.level += 1;
        self.quiet += 1;
        let count = self.terms.count_of_unknowns();
        let result = self.expr(of, &mut inside, &lambda.body);
        self.quiet -= 1;
        self.level -= 1;
        // That would be the same for all elements.
        if self.terms.has_unknown_after(result, count) {
            return None;
        }
        // What is only known about this call can't be used for all elements.
        let is_plain = inside.time == state.time && inside.facts.len() == state.facts.len();
        (is_plain && !self.is_contents(result, state)).then_some((result, level))
    }

    #[optimize(size)]
    fn library(
        &mut self,
        of: &Function,
        state: &mut State,
        function: Library,
        args: &[Expr],
    ) -> Term {
        let Some((first, rest)) = args.split_first() else {
            return self.terms.unknown(&Kind::Other);
        };
        let first_value = self.expr(of, state, first);
        let first_kind = self.terms.kind(first_value);
        let list = match first_kind {
            Kind::Array(_) => self.contents(first_value, state),
            _ => first_value,
        };
        if matches!(
            function,
            Library::Every | Library::Some | Library::Filter | Library::Map
        ) {
            let found = rest
                .first()
                .and_then(|it| self.of_element(of, state, list, it));
            let Some((value, level)) = found else {
                state.time = self.terms.unknown(&Kind::Other);
                let kind = match function {
                    Library::Every | Library::Some => Kind::Boolean,
                    Library::Filter => first_kind,
                    _ => Kind::Array(Rc::new(Kind::Other)),
                };
                return self.terms.unknown(&kind);
            };
            let number = self.terms.number(f64::from(level));
            return match function {
                Library::Map => {
                    let kind = Kind::Array(Rc::new(self.terms.kind(value)));
                    self.terms.add(Op::Mapped, &[list, value, number], kind)
                }
                Library::Filter => {
                    let holds = self.terms.is_truthy(value);
                    self.terms
                        .add(Op::Filtered, &[list, holds, number], first_kind)
                }
                Library::Every => {
                    let holds = self.terms.is_truthy(value);
                    self.terms.every(list, holds, level)
                }
                _ => {
                    let holds = self.terms.is_truthy(value);
                    let fails = self.terms.not(holds);
                    let none = self.terms.every(list, fails, level);
                    self.terms.not(none)
                }
            };
        }
        let time = state.time;
        let mut values = vec![first_value];
        for arg in rest {
            let value = self.expr(of, state, arg);
            values.push(match function {
                Library::Push => self.shared(value, state),
                _ => value,
            });
        }
        let first_value = self.after(state, first, first_value, time);
        let list = match first_kind {
            Kind::Array(_) => self.contents(first_value, state),
            _ => first_value,
        };
        values[0] = list;
        let second = values.get(1).copied();
        let are_numbers = values.iter().all(|&it| self.terms.is_number(it));
        let name = || Op::Function(format!("{function:?}").into());
        match (function, &first_kind) {
            (Library::Length, Kind::Array(_) | Kind::String) => self.terms.length(list),
            (Library::Includes, Kind::Array(kind)) if values.len() == 2 => {
                let level = self.level;
                let element = self.terms.add(Op::Element(level), &[], kind.base());
                let value = values[1];
                let same = self.terms.same(element, value);
                let (nan, nan_too) = (self.terms.is_nan(element), self.terms.is_nan(value));
                let are_nan = self.terms.all(&[nan, nan_too]);
                let is_it = self.terms.any(&[same, are_nan]);
                let is_other = self.terms.not(is_it);
                let none = self.terms.every(list, is_other, level);
                self.terms.not(none)
            }
            (Library::Includes | Library::StartsWith | Library::EndsWith, Kind::String) => {
                self.terms.add(name(), &values, Kind::Boolean)
            }
            (Library::IndexOf | Library::CharCodeAt, Kind::Array(_) | Kind::String) => {
                self.terms.add(Op::Applied(function), &values, Kind::Number)
            }
            (Library::Slice, Kind::Array(_)) => self.terms.add(Op::Slice, &values, first_kind),
            (Library::Slice, Kind::String) => {
                let part = self.terms.add(name(), &values, Kind::String);
                let (length, whole) = (self.terms.length(part), self.terms.length(list));
                let is_part = self.terms.at_most(length, whole);
                state.facts.push(is_part);
                part
            }
            (Library::Concat, Kind::Array(_)) if values.len() == 2 => {
                match self.terms.kind(values[1]) == first_kind {
                    true => {
                        let more = self.contents(values[1], state);
                        self.terms.add(Op::Join, &[list, more], first_kind)
                    }
                    false => self.terms.unknown(&Kind::Array(Rc::new(Kind::Other))),
                }
            }
            (Library::Push, Kind::Array(_)) => match first.variable() {
                Some(variable) if of.variables[variable].is_owned => {
                    let mut list = list;
                    let declared = of.variables[variable].kind.base();
                    for &value in &values[1..] {
                        let kind = self.terms.kind(list);
                        let kind = match kind == declared {
                            true => self.kind_with(&declared, value),
                            false => kind,
                        };
                        list = self.terms.add(Op::Append, &[list, value], kind);
                    }
                    state.variables[variable] = Some(list);
                    self.terms.length(list)
                }
                _ => {
                    state.time = self.terms.unknown(&Kind::Other);
                    self.terms.unknown(&Kind::Number)
                }
            },
            (Library::Pop, Kind::Array(_)) => {
                match first.variable() {
                    Some(variable) if of.variables[variable].is_owned => {
                        let part = self.terms.unknown(&Kind::Other);
                        let part = self.terms.add(Op::Slice, &[list, part], first_kind);
                        state.variables[variable] = Some(part);
                    }
                    _ => state.time = self.terms.unknown(&Kind::Other),
                }
                self.terms.unknown(&Kind::Other)
            }
            (Library::IsInteger, Kind::Number) => self.terms.is_integer(list),
            (Library::IsSafeInteger, Kind::Number) => {
                let (low, high) = (
                    self.terms.number(1.0 - EXACT),
                    self.terms.number(EXACT - 1.0),
                );
                let is_integer = self.terms.is_integer(list);
                let (above, below) = (
                    self.terms.at_most(low, list),
                    self.terms.at_most(list, high),
                );
                self.terms.all(&[is_integer, above, below])
            }
            (Library::IsFinite, Kind::Number) => self.terms.is_finite(list),
            (Library::IsNaN, Kind::Number) => self.terms.is_nan(list),
            (
                Library::Floor
                | Library::Ceil
                | Library::Trunc
                | Library::Round
                | Library::Abs
                | Library::Sign
                | Library::Min
                | Library::Max,
                _,
            ) if are_numbers => match second {
                // `Math.max(a, b, c)` is `Math.max(Math.max(a, b), c)`.
                Some(second) => {
                    let mut result = list;
                    for &value in std::iter::once(&second).chain(&values[2..]) {
                        let both = [result, value];
                        result = self.terms.add(Op::Applied(function), &both, Kind::Number);
                    }
                    result
                }
                None if matches!(function, Library::Min | Library::Max) => list,
                None => self.terms.add(Op::Applied(function), &[list], Kind::Number),
            },
            _ => {
                state.time = self.terms.unknown(&Kind::Other);
                self.terms.unknown(&Kind::Other)
            }
        }
    }

    /// What code returns that changes nothing. `state` has the variables of `of`.
    #[optimize(size)]
    fn unfold(&mut self, of: &Function, state: &mut State, body: &[Stmt]) -> Option<Term> {
        self.quiet += 1;
        self.returns.push(Vec::new());
        let was_incomplete = std::mem::replace(&mut self.is_incomplete, false);
        let mut start = state.clone();
        start.path.clear();
        let ends = self.block(of, body, start);
        let mut returns = self.returns.pop().unwrap_or_default();
        let is_complete = !std::mem::replace(&mut self.is_incomplete, was_incomplete);
        self.quiet -= 1;
        for (_, end) in ends {
            returns.push((end, self.terms.literal(&Literal::Undefined)));
        }
        if !is_complete || returns.is_empty() || returns.len() > MAX_RETURNS {
            return None;
        }
        let mut ways = Vec::new();
        let taken: Vec<Term> = returns
            .iter()
            .map(|it| self.terms.all(&it.0.path))
            .collect();
        let taken = self.terms.any(&taken);
        let mut result: Option<Term> = None;
        match self.in_condition {
            0 => ways.push(taken),
            _ if self.terms.as_boolean(taken) == Some(true) => {}
            // Whatever it is if it throws.
            _ => result = Some(self.terms.unknown(&Kind::Other)),
        }
        for (end, value) in returns.into_iter().rev() {
            let way = self.terms.all(&end.path);
            for &fact in &end.facts[state.facts.len()..] {
                if !end.path.contains(&fact) {
                    ways.push(self.terms.implies(&[way], fact));
                }
            }
            result = Some(match result {
                None => value,
                Some(other) => self.terms.choose(way, value, other),
            });
        }
        state.facts.extend(ways);
        result
    }

    #[optimize(size)]
    fn call(
        &mut self,
        of: &Function,
        state: &mut State,
        callee: usize,
        args: &[Expr],
        at: (u32, u32),
    ) -> Term {
        let mut values = Vec::new();
        for arg in args {
            values.push(self.expr(of, state, arg));
        }
        if self.quiet == 0 && self.inside.len() == 1 {
            self.looked_at.push(at);
        }
        let program = self.program;
        let function = &program.functions[callee];
        let mut frame = vec![None; function.variables.len()];
        for (index, &param) in function.params.iter().enumerate() {
            let value = values.get(index).copied();
            frame[param] = Some(value.unwrap_or_else(|| self.terms.literal(&Literal::Undefined)));
        }
        let own = std::mem::replace(&mut state.variables, frame.clone());
        for &param in &function.params {
            let Some(value) = frame[param] else { continue };
            for predicate in &function.variables[param].predicates {
                let goal = self.meets(function, state, param, predicate, value);
                self.require(state, goal, || Unproved {
                    predicate: Rc::clone(&predicate.text),
                    at: Some(at),
                });
            }
        }
        if let Some(body) = &function.body
            && function.is_plain
            && self.inside.len() < MAX_INSIDE
            && !self.inside.contains(&callee)
            && is_simple(body)
            && !self.has_effects(function, body, &[], &mut vec![callee])
        {
            self.inside.push(callee);
            let result = self.unfold(function, state, body);
            self.inside.pop();
            if let Some(result) = result {
                state.variables = own;
                return result;
            }
            state.variables = frame.clone();
        }
        let has_effects = match &function.body {
            Some(body) => self.has_effects(function, body, &[], &mut vec![callee]),
            None => true,
        };
        if self.in_condition > 0 {
            let args: Vec<Term> = values.into_iter().chain([state.time]).collect();
            let name = format!("{callee}()");
            let kind = function.result.as_ref().map_or(Kind::Other, Kind::base);
            state.variables = own;
            return match has_effects {
                true => self.terms.unknown(&kind),
                false => self.terms.add(Op::Function(name.into()), &args, kind),
            };
        }
        if has_effects {
            state.time = self.terms.unknown(&Kind::Other);
            for value in frame.iter_mut().flatten() {
                if self.is_contents(*value, state) {
                    let kind = self.terms.kind(*value);
                    *value = self.terms.unknown(&kind);
                }
            }
            state.variables = frame;
        }
        let result = self
            .terms
            .unknown(&function.result.clone().unwrap_or(Kind::Other));
        for predicate in &function.ensures {
            let holds = self.holds(function, state, predicate, result);
            state.facts.push(holds);
        }
        state.variables = own;
        result
    }
}

/// Whether what `predicate` says about a value stays true.
#[optimize(size)]
fn is_about_value(predicate: &Predicate) -> bool {
    let depends = std::cell::Cell::new(false);
    predicate.body.visit(&mut |it| {
        let is_fixed = match it {
            Expr::Variable(it) => *it == predicate.binder,
            Expr::Library(function, _) => !function.takes_callback(),
            Expr::Literal(_)
            | Expr::Constant(..)
            | Expr::Minus(_)
            | Expr::Not(_)
            | Expr::Narrow(..)
            | Expr::Binary(..)
            | Expr::And(..)
            | Expr::Or(..)
            | Expr::Conditional(_) => true,
            _ => false,
        };
        depends.set(depends.get() || !is_fixed);
    });
    !depends.get()
}

/// The variables that get another value after their first one.
#[optimize(size)]
fn reassigned(of: &Function) -> Vec<usize> {
    let all = std::cell::RefCell::new(Vec::new());
    let mut see = |e: &Expr| match e {
        Expr::Assign { target, .. } => all.borrow_mut().push(*target),
        Expr::Unknown { assigned, .. } => all.borrow_mut().extend(assigned),
        _ => {}
    };
    let body = of.body.iter().flatten();
    body.for_each(|it| it.visit(&mut see, &mut |_| {}));
    let mut all = all.into_inner();
    // An array of the function's own can be changed too.
    let owned = of.variables.iter().enumerate();
    let owned = owned.filter(|it| it.1.is_owned || it.1.is_var);
    all.extend(owned.map(|it| it.0));
    all.shared_sort_unstable();
    all.dedup();
    all
}

fn is_owned(of: &Function, list: Option<&Expr>) -> bool {
    let variable = list.and_then(Expr::variable);
    variable.is_some_and(|it| of.variables[it].is_owned)
}

/// Whether code is short enough to be looked at for each call.
fn is_simple(body: &[Stmt]) -> bool {
    let count = std::cell::Cell::new(0);
    let is_odd = std::cell::Cell::new(false);
    let mut stmt = |s: &Stmt| {
        is_odd.set(is_odd.get() || matches!(s, Stmt::Loop { .. } | Stmt::Try(..)));
        count.set(count.get() + 1);
    };
    body.iter().for_each(|it| it.visit(&mut |_| {}, &mut stmt));
    !is_odd.get() && count.get() <= 24
}
