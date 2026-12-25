//! Errors that stand for state that is kept somewhere else, such as the exception that an
//! embedded interpreter holds until someone takes it. The analysis assumes that a call failed,
//! and follows the paths from there, into callees and up through callers.

mod code;
mod rules;
mod value;
mod walk;

use std::cell::{Cell, RefCell};
use std::collections::VecDeque;
use std::rc::Rc;

use crate::calls::Edge;
use crate::flow::Origins;
use crate::ir::*;
use crate::{FastMap, FastSet, Patterns, World, parallel};
use code::Code;
pub use rules::PendingError;
use rules::{NEAR, Rules};
use value::{ERR, Known, OK, SOME, Val};
pub use walk::FORMATS;
use walk::Walk;

const EXITS: usize = 8;
/// How many callers up a lost error is followed.
const HEIGHT: usize = 5;
/// How many walks wait for each other.
const DEPTH: u32 = 24;
/// How many functions share what their walks learn.
const SHARE: usize = 128;

#[derive(Clone, Copy)]
pub struct Step {
    pub at: Span,
    pub callee: Def,
}

/// What happens when the function is called while the state is pending.
#[derive(Clone, PartialEq, Eq, Hash)]
struct Query {
    def: Def,
    args: Vec<Val>,
    is_taken: bool,
    budget: u8,
}

/// Where the paths from a point end.
#[derive(Default)]
struct Answer {
    /// What the function returns with the state still pending.
    exits: Vec<Val>,
    /// A path takes the state, stores the error or ends the process.
    settles: bool,
    /// The blocks that call a function that takes the state.
    taken: Vec<Block>,
    is_tested: bool,
    asks_why: bool,
    /// The first block that does not have the error any more.
    lost: Option<Block>,
    relabels: Option<Span>,
    aborts: Option<Span>,
    /// `ok` turned the error into `None`.
    is_none: bool,
    /// The calls that lead to a function that must not run in this state.
    runs: Vec<Step>,
    flags: u32,
}

impl Answer {
    fn neutral() -> Answer {
        let exits = vec![Val::Unknown];
        Answer {
            exits,
            ..Answer::default()
        }
    }

    fn add_exit(&mut self, new: Val) {
        let new = new.cut(if self.exits.len() < EXITS { 4 } else { 0 });
        if !self.exits.contains(&new) {
            self.exits.push(new);
        }
    }

    fn only_aborts(&self) -> bool {
        self.aborts.is_some() && self.exits.is_empty() && !self.settles && !self.is_none
    }

    fn looks(&self) -> bool {
        self.is_tested || !self.taken.is_empty()
    }
}

pub enum End {
    Runs(Vec<Step>),
    Replaces(Vec<Step>),
    Shows(Vec<Step>),
    Aborts(Span),
    /// The function returns a value that does not say so.
    Returns(Def),
    /// A call clears the state although the function could pass the error on.
    Clears(Span),
    /// The code writes the variant again, and never looked which one the error had.
    Relabels(Span),
    /// The function returns an error that does not stand for the state.
    Hides,
}

/// A call that can fail, and how the pending state then ends badly.
pub struct Fault {
    pub func: Def,
    pub at: Span,
    pub callee: Option<Def>,
    /// The calls that return with the state still pending, from the inside out.
    pub way: Vec<Span>,
    /// The one of them that does not look at the state, when another call of the function does.
    pub careless: Option<Span>,
    pub end: End,
}

/// A function returns the value with the state pending, or with its wrapper. That can depend on
/// the parameters in the bits.
type Exit = (Def, Val, u32);

/// A call that gets an [`Exit`].
struct User {
    func: Def,
    at: Span,
    then: Answer,
}

struct Solver<'a> {
    rules: &'a Rules<'a>,
    codes: RefCell<FastMap<Def, Option<Rc<Code>>>>,
    /// The answers that hold for any caller, with how many walks deep each went.
    whole: RefCell<FastMap<Query, (Rc<Answer>, u32)>>,
    /// The answers that `DEPTH` or a recursion cut short, with the depth from which each holds.
    /// They depend on who asked, so they are kept for one call site.
    cut: RefCell<FastMap<Query, (Rc<Answer>, u32)>>,
    users: RefCell<FastMap<Exit, Rc<Vec<User>>>>,
    depth: Cell<u32>,
    /// How deep the walk under way went: more than `DEPTH` if it was cut short.
    deepest: Cell<u32>,
}

impl<'r> Solver<'r> {
    fn new(rules: &'r Rules<'r>) -> Solver<'r> {
        Solver {
            rules,
            codes: RefCell::default(),
            whole: RefCell::default(),
            cut: RefCell::default(),
            users: RefCell::default(),
            depth: Cell::default(),
            deepest: Cell::default(),
        }
    }

    fn code(&self, def: Def) -> Option<Rc<Code>> {
        let decode = || Some(Rc::new(Code::new(self.rules.world.body(def)?)));
        self.codes
            .borrow_mut()
            .entry(def)
            .or_insert_with(decode)
            .clone()
    }

    fn walk<'a>(&'a self, func: Def, code: &'a Code, is_taken: bool) -> Walk<'a> {
        Walk {
            solver: self,
            world: self.rules.world,
            func,
            code,
            is_taken,
            site: None,
            budget: NEAR,
            out: Answer::default(),
            flags: Cell::default(),
        }
    }

    /// The paths end where a function calls itself.
    fn enter(&self, query: Query) -> Rc<Answer> {
        let depth = self.depth.get();
        if let Some((known, height)) = self.whole.borrow().get(&query)
            && depth + height <= DEPTH
        {
            self.deepest.update(|it| it.max(depth + height));
            return known.clone();
        }
        if let Some((known, from)) = self.cut.borrow().get(&query)
            && depth >= *from
        {
            self.deepest.set(u32::MAX);
            return known.clone();
        }
        let ends = Rc::new(Answer {
            settles: true,
            ..Answer::default()
        });
        let Some(code) = self.code(query.def) else {
            return ends;
        };
        if depth == DEPTH {
            self.deepest.set(u32::MAX);
            return ends;
        }
        let deeper = self.cut.borrow_mut().insert(query.clone(), (ends, depth));
        let around = self.deepest.replace(depth + 1);
        self.depth.set(depth + 1);
        let mut walk = self.walk(query.def, &code, query.is_taken);
        walk.budget = query.budget;
        let answer = Rc::new(walk.enter(&query.args));
        self.depth.set(depth);
        let deepest = self.deepest.get();
        self.deepest.set(deepest.max(around));
        let mut cut = self.cut.borrow_mut();
        if deepest > DEPTH {
            cut.insert(query, (answer.clone(), depth));
            return answer;
        }
        cut.remove(&query);
        cut.extend(deeper.map(|it| (query.clone(), it)));
        (self.whole.borrow_mut()).insert(query, (answer.clone(), deepest - depth));
        answer
    }

    /// What happens after the call that ends the block returned the value.
    fn after(
        &self,
        func: Def,
        code: &Code,
        block: Block,
        val: Val,
        is_taken: bool,
    ) -> Option<Answer> {
        let Term::Call { dest, to, .. } = &code.body.block(block).term else {
            return None;
        };
        let at_shutdown = |it, _: &[Operand]| self.rules.shutdown_tests.get(&it).copied();
        let mut known = Known::default();
        if known.set(dest, val) || code.is_after(block, at_shutdown) {
            return None;
        }
        self.cut.borrow_mut().clear();
        let mut walk = self.walk(func, code, is_taken);
        walk.site = Some(block);
        Some(walk.follow((*to)?, known))
    }

    /// What a call returns when a closure that it is given returned the value.
    fn through(&self, closure: &Func, callee: &Callee, ty: Ty, val: &Val) -> Option<Val> {
        let world = self.rules.world;
        let is_lazy = |it| matches!(world.ty(it), TyKind::Closure(it, ..) if *it == closure.def);
        match world.path(callee.named()?) {
            _ if ty == closure.output => Some(val.clone()),
            _ if world.first_arg(closure.output) == Some(ty) => {
                Some(val.project(&[Proj::Downcast(OK), Proj::Field(0, ty)]))
            }
            "core::result::Result::map_err" => Some(val.clone().wrap(ERR)),
            "core::result::Result::map" => Some(val.clone().wrap(OK)),
            "core::option::Option::map" | "bool::then" => Some(val.clone().wrap(SOME)),
            _ if val.has_proof() || world.mentions(ty, &is_lazy) => None,
            _ => self.rules.failure(ty).is_none().then_some(Val::Unknown),
        }
    }

    fn find_users(&self, (def, val, flags): &Exit) -> Option<Vec<User>> {
        let (world, mut found) = (self.rules.world, Vec::new());
        let func = world.func(*def)?;
        let callers = world.calls().callers(*def).iter().copied();
        let mut callers: Vec<_> = callers.filter(|it| it.1 != Edge::Value).collect();
        callers.extend(func.parent.map(|it| (it, Edge::Value)));
        for (caller, edge) in callers {
            let Some(code) = self.code(caller) else {
                continue;
            };
            for (block, callee, args, dest) in code.body.calls() {
                let ty = |it| world.ty(world.peel_refs(world.operand_ty(&code.body, it)));
                let is_given = |it| matches!(ty(it), TyKind::Closure(it, ..) if it == def);
                let chooses =
                    |(n, it): (u32, &Operand)| flags >> n & 1 != 0 && it.place().is_none();
                let is_other_error = |it: &Stmt| {
                    matches!(&it.kind, StmtKind::Assign(to, Rvalue::Aggregate(Aggregate::Adt { def, variant, .. }, _))
                        if self.rules.variants.get(def).is_some_and(|it| it != variant)
                        && args.iter().any(|it| it.place() == Some(to)))
                };
                let result = match (edge, callee.resolved()) {
                    _ if code.body.block(block).stmts.iter().any(is_other_error) => None,
                    _ if edge != Edge::Value && (1..32).zip(args).any(chooses) => None,
                    (Edge::Direct, Some(to)) if to == *def || world.linked(to) == Some(*def) => {
                        Some(val.clone())
                    }
                    (Edge::Virtual | Edge::Pointer, None) => {
                        let entered = world.calls().entered(caller, block);
                        entered.contains(&(*def, edge)).then(|| val.clone())
                    }
                    (Edge::Value, to) if to != Some(*def) && args.iter().any(is_given) => {
                        self.through(func, callee, world.place_ty(&code.body, dest), val)
                    }
                    _ => None,
                };
                let after = |it| self.after(caller, &code, block, it, val.has_proof());
                let Some(then) = result.and_then(after) else {
                    continue;
                };
                let (func, at) = (caller, code.body.block(block).span);
                found.push(User { func, at, then });
            }
        }
        Some(found)
    }

    fn users(&self, exit: &Exit) -> Rc<Vec<User>> {
        if let Some(known) = self.users.borrow().get(exit) {
            return known.clone();
        }
        let found = Rc::new(self.find_users(exit).unwrap_or_default());
        self.users.borrow_mut().insert(exit.clone(), found.clone());
        found
    }

    /// Whether the callers cannot tell from the value that something failed.
    fn is_lost(&self, (def, val, _): &Exit, is_first: bool) -> Option<bool> {
        let (rules, world) = (&self.rules, self.rules.world);
        let (func, info) = (world.func(*def)?, world.def(*def));
        let is_err =
            world.adt_path(func.output) == "core::result::Result" && val.variant() == Some(ERR);
        if (func.implements).is_some_and(|it| world.path(it).starts_with("core::fmt::")) {
            return Some(!is_err);
        }
        if is_first && info.kind != DefKind::Closure && rules.returns_error(*def) {
            return Some(val.variant() == Some(OK));
        }
        let is_ours = |it| !world.def(it).flags.has(DefFlags::FOREIGN);
        let has_caller =
            |edge| (world.calls().callers(*def).iter()).any(|it| it.1 == edge && is_ours(it.0));
        let is_value = |it: &Def| world.func(*it).is_some_and(|it| it.output == func.output);
        let looks_itself = func.inputs.iter().any(|&it| rules.is_owner(it))
            && !rules.wrapping.iter().any(is_value);
        Some(
            info.flags.has(DefFlags::EXTERN_ABI)
                && !(has_caller(Edge::Direct) || has_caller(Edge::Pointer))
                && !(val.is_sentinel() || is_err || looks_itself),
        )
    }

    /// Whether the value can mean that the function failed.
    fn is_signal(&self, (def, val, _): &Exit) -> bool {
        let world = self.rules.world;
        match world.func(*def).map_or("", |it| world.adt_path(it.output)) {
            "core::result::Result" => val.variant() == Some(ERR),
            "core::option::Option" | "" => val.is_sentinel(),
            _ => matches!(val, Val::Adt(_, _, fields) if fields.is_empty()),
        }
    }

    fn end(&self, then: &Answer, is_taken: bool, is_told: bool) -> Option<End> {
        match (then.runs.last(), then.aborts) {
            (Some(_), _) if is_taken => Some(End::Shows(then.runs.clone())),
            (None, _) if is_taken => None,
            (Some(last), _) if self.rules.raisers.contains(&last.callee) => {
                Some(End::Replaces(then.runs.clone()))
            }
            (Some(_), _) => Some(End::Runs(then.runs.clone())),
            (_, at) => at
                .filter(|_| then.only_aborts() && is_told)
                .map(End::Aborts),
        }
    }

    /// One end for each careless caller, or else the nearest.
    fn climb(
        &self,
        func: Def,
        then: &Answer,
        is_taken: bool,
    ) -> Vec<(Vec<Span>, Option<Span>, End)> {
        let exits = |func, then: &Answer| -> Vec<Exit> {
            let is_left = |it: &&Val| it.has_proof() == is_taken;
            let exits = then
                .exits
                .iter()
                .filter(is_left)
                .map(|it| (func, it.clone(), then.flags));
            exits
                .filter(|_| !self.rules.tolerant.contains(&func))
                .collect()
        };
        let start = exits(func, then).into_iter();
        let mut queue: VecDeque<_> = start.map(|it| (it, Vec::new(), None)).collect();
        let (mut seen, mut found) = (FastSet::default(), Vec::new());
        while let Some((exit, way, careless)) = queue.pop_front() {
            if !is_taken && self.is_lost(&exit, way.is_empty()) == Some(true) {
                found.push((way, careless, End::Returns(exit.0)));
            } else if way.len() < HEIGHT {
                let users = self.users(&exit);
                let is_contract = self.is_signal(&exit) && users.iter().any(|it| it.then.looks());
                for user in users.iter() {
                    let careless =
                        careless.or((is_contract && !user.then.looks()).then_some(user.at));
                    let way = [&way[..], &[user.at]].concat();
                    if let Some(end) = self.end(&user.then, is_taken, exit.1 != Val::Unknown) {
                        found.push((way, careless, end));
                        continue;
                    }
                    let mut next = exits(user.func, &user.then);
                    next.retain(|it| seen.insert(it.clone()));
                    queue.extend(next.into_iter().map(|it| (it, way.clone(), careless)));
                }
            }
            if let Some(at) = found.iter().position(|it| it.1.is_none()) {
                return vec![found.swap_remove(at)];
            }
        }
        found
    }

    fn reads_plain_value(&self, code: &Code, args: &[Operand]) -> bool {
        let origins = Origins::new(self.rules.world, &code.body);
        let root = |args: &[Operand]| Some(origins.copied_from(args.first()?.place()?));
        let at = code.body.calls().find(|it| std::ptr::eq(it.2, args));
        let is_test = |it, of: &_| self.rules.plain_tests.contains(&it) && root(of) == root(args);
        at.is_some_and(|it| code.is_after(it.0, |it, of| is_test(it, of).then_some(true)))
    }

    fn cleared(&self, func: Def, code: &Code, then: &Answer) -> Option<Span> {
        let callers = self.rules.world.calls().callers(func);
        let is_helper = || callers.iter().all(|it| self.rules.returns_error(it.0));
        let drops = |&block: &Block| match &code.body.block(block).term {
            Term::Call { dest, to, .. } => to.is_some_and(|to| !code.is_live(to, dest.local)),
            _ => false,
        };
        let block = then.taken.iter().copied().find(drops)?;
        let can_pass_on = self.rules.returns_error(func) || (!callers.is_empty() && is_helper());
        (can_pass_on && !then.asks_why).then_some(code.body.block(block).span)
    }

    /// Whether the function can return the error.
    fn faults(&self, func: Def, found: &mut Vec<Fault>) -> Option<bool> {
        let (rules, mut lost) = (self.rules, FastSet::default());
        let body = rules.world.body(func)?;
        let mut sites = sites(rules, func, &body);
        let mut passes_on = sites.extract_if(.., |it| it.1 == Val::Unknown).count() > 0;
        sites.first()?;
        passes_on = passes_on || returns_new_error(rules, &body);
        let code = &Code::new(body);
        for (block, val) in sites {
            let data = code.body.block(block);
            let Term::Call { callee, args, .. } = &data.term else {
                continue;
            };
            let callee = callee.resolved().or(callee.named());
            let is_taken = callee.is_some_and(|it| rules.wrapping.contains(&it));
            let is_result = !val.is_error();
            let Some(then) = self.after(func, code, block, val, is_taken) else {
                continue;
            };
            passes_on |= then.exits.iter().any(Val::has_proof);
            let mut ends = match self.end(&then, is_taken, true) {
                Some(end) => vec![(Vec::new(), None, end)],
                None => self.climb(func, &then, is_taken),
            };
            if !ends.is_empty() && !is_taken && then.lost.is_some_and(|it| !lost.insert(it)) {
                ends.clear();
            }
            let runs = rules.run.at(rules.world, func, block);
            let cleared = self.cleared(func, code, &then).filter(|_| runs);
            let relabels = then.relabels.filter(|_| is_result && !then.looks());
            let hides = |it: &Val| !is_taken && !it.has_proof() && it.variant() == Some(ERR);
            let more = (cleared.map(End::Clears).into_iter())
                .chain(relabels.map(End::Relabels))
                .chain(then.exits.iter().any(hides).then_some(End::Hides));
            ends.extend(more.map(|it| (Vec::new(), None, it)));
            if !ends.is_empty() && !self.reads_plain_value(code, args) {
                found.extend(ends.into_iter().map(|(way, careless, end)| Fault {
                    func,
                    at: data.span,
                    callee,
                    way,
                    careless,
                    end,
                }));
            }
        }
        Some(passes_on)
    }
}

/// Whether the function writes the variant into what it returns.
fn returns_new_error(rules: &Rules<'_>, body: &Body) -> bool {
    let can_hold = |it: Local| {
        let ty = body.locals[it as usize].ty;
        rules.world.mentions(ty, &|it| rules.failure(it).is_some())
    };
    let (mut returned, mut queue) = (FastSet::from_iter([RETURN]), vec![RETURN]);
    while let Some(local) = queue.pop() {
        for (_, data) in body.each_block() {
            let mut sources = Vec::new();
            for stmt in &data.stmts {
                match &stmt.kind {
                    StmtKind::Assign(to, _) if to.local != local => {}
                    StmtKind::Assign(
                        _,
                        Rvalue::Aggregate(Aggregate::Adt { def, variant, .. }, _),
                    ) if rules.variants.get(def) == Some(variant) => {
                        return true;
                    }
                    StmtKind::Assign(_, value) => {
                        sources.extend(value.operands().into_iter().filter_map(Operand::place));
                        sources.extend(value.place());
                    }
                    _ => {}
                }
            }
            if let Term::Call {
                callee, args, dest, ..
            } = &data.term
                && dest.local == local
                && !callee
                    .resolved()
                    .is_some_and(|it| rules.takers.contains(&it))
            {
                sources.extend(args.iter().filter_map(Operand::place));
            }
            let sources = sources.into_iter().map(|it| it.local);
            queue.extend(sources.filter(|&it| can_hold(it) && returned.insert(it)));
        }
    }
    false
}

/// Whether a `?` follows the call that ends the block.
pub fn is_tried(world: &World, body: &Body, block: Block, dest: &Place) -> bool {
    match body.block(block).term.successors()[..] {
        [next] => matches!(&body.block(next).term, Term::Call { callee, args, .. }
            if world.in_macro(body.block(next).span, &["?"])
            && callee.named().is_some_and(|it| world.name(it) == "branch")
            && args.first().and_then(Operand::place) == Some(dest)),
        _ => true,
    }
}

/// The calls that can fail, with what each returns then: nothing if the error is passed on at once.
fn sites(rules: &Rules<'_>, func: Def, body: &Body) -> Vec<(Block, Val)> {
    let world = rules.world;
    let can_pass_on = rules.failure(body.locals[RETURN as usize].ty).is_some();
    let site = |(block, callee, _, dest): (Block, &Callee, _, &Place)| {
        let (ty, callee) = (world.place_ty(body, dest), callee.resolved());
        if callee.is_some_and(|it| rules.wrapping.contains(&it)) {
            let is_option = world.adt_path(ty) == "core::option::Option";
            return Some((
                block,
                if is_option {
                    Val::Wrapper.wrap(SOME)
                } else {
                    Val::Wrapper
                },
            ));
        }
        let is_sure = dest.as_local() == Some(RETURN)
            || (can_pass_on && is_tried(world, body, block, dest))
            || callee.is_some_and(|it| rules.tests.contains(&it));
        let val = rules
            .failure(ty)
            .filter(|_| rules.tell.at(world, func, block))?;
        match is_sure {
            true => Some((block, Val::Unknown)),
            false => rules.fail.at(world, func, block).then_some((block, val)),
        }
    };
    body.calls().filter_map(site).collect()
}

pub fn faults(world: &World, config: &PendingError, reentry: &Patterns) -> Vec<Fault> {
    let rules = Rules::new(world, config, reentry);
    let calls = world.calls();
    let matters = |it: &(Def, Edge)| rules.wrapping.contains(&it.0) || rules.tell.from(world, it.0);
    let is_open = |it| !rules.takers.contains(&it) && !rules.named_raisers.contains(&it);
    let funcs = world.funcs().map(|it| it.def).filter(|&it| is_open(it));
    let funcs: Vec<Def> = funcs
        .filter(|&it| calls.callees(it).iter().any(matters))
        .collect();
    let each = parallel(&Vec::from_iter(funcs.chunks(SHARE)), |funcs| {
        let (solver, mut found) = (Solver::new(&rules), Vec::new());
        let keeps = funcs
            .iter()
            .filter(|&&it| solver.faults(it, &mut found) == Some(false));
        (keeps.copied().collect::<Vec<_>>(), found)
    });
    let keeps: FastSet<Def> = each.iter().flat_map(|it| &it.0).copied().collect();
    let found = each.into_iter().flat_map(|it| it.1);
    found
        .filter(|it| !it.callee.is_some_and(|it| keeps.contains(&it)))
        .collect()
}
