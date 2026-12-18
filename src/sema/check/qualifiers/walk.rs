//! Walks a function, or the top level of a file, from top to bottom.

use super::super::*;
use super::annotations::{Held, Place, is_never};
use super::state::Variable;
use super::value::{Promise, Source, Value, is_name, join_sources};
use super::vocabulary::{compact, operand_text, qualifier_of, qualifiers_of};
use super::{Analysis, Decision, Need, Sink, Sources, State, Subject, Summaries, Summary};
use crate::bind::{Decl, FnOwner, MemberOwner, Parent, PatParent, SymbolId};
use crate::check::sink::Arg;
use crate::check::symbols::AliasTarget;
use crate::hir::*;
use crate::types::{ElemFlags, PropFlags, PropSource, TypeData, tf};
use smallvec::SmallVec;
use std::rc::Rc;

mod calls;
mod expr;
mod places;

/// What `break` and `continue` leave.
struct Jumps {
    label: Atom,
    /// A `continue` ends here.
    is_loop: bool,
    /// A `break` without a label ends here.
    takes_break: bool,
    left: Vec<State>,
    continued: Vec<State>,
}

/// A `try` block.
struct Try {
    thrown: Option<Value>,
    /// How many ways out of the block end here.
    caught: u32,
    /// The states where an exception can leave the block.
    leaves: State,
}

/// Where a function's own code ends up, as opposed to the code of functions in it.
#[derive(Default)]
struct Frame {
    result: Option<Value>,
    exits: Vec<State>,
    jumps: Vec<Jumps>,
    tries: Vec<Try>,
    /// What the function throws.
    thrown: Option<Value>,
    /// The facts that hold at its end.
    gives: Vec<Box<[u8]>>,
    throws_never: bool,
    /// The annotation of what a `return` takes.
    ret: Option<Place>,
    /// The same in the function type that the function is for.
    expected_ret: Option<Place>,
    is_async: bool,
    is_generator: bool,
    /// How many ways out of the function there have been so far.
    ways_out: u32,
}

/// Functions that call each other rarely need more than three.
const MAX_PASSES: usize = 16;

/// Each pass over a loop adds an origin or removes a fact, so few are needed.
const PASSES_OF_LOOP: usize = 16;

/// `when C` and `needs F` are different facts even if `C` and `F` are the same word.
fn existence(condition: &[u8]) -> Box<[u8]> {
    [b"when ", condition].concat().into()
}

fn is_existence(fact: &[u8]) -> bool {
    fact.starts_with(b"when ")
}

/// How a function in the code being walked is used.
#[derive(Clone, Default)]
struct Use {
    /// The function type that it's for.
    expected: Option<(FileId, FnId)>,
    /// What its parameters get if nothing says what they get.
    passed: Value,
    /// It's called right where it is.
    is_called: bool,
}

/// What calling a function does.
#[derive(Clone, Default)]
struct Outcome {
    result: Value,
    thrown: Option<Value>,
    gives: Vec<Box<[u8]>>,
}

/// What `Walk` goes back to after the code of a function.
struct Outer {
    is_called: bool,
    state: State,
    frame: Frame,
    is_top_level: bool,
    needs: Vec<Need>,
    decisions: Vec<Decision>,
}

/// What a name refers to: a variable and a path of properties.
type Reference = (Sym, Vec<Atom>);

pub(super) struct Walk<'a, 'v, 'p, 's> {
    c: &'a mut Checker<'p, 's>,
    analysis: &'a mut Analysis<'v>,
    file: FileId,
    state: State,
    frame: Frame,
    summary: Summary,
    /// False for a function of another file, and while a loop is run ahead.
    reports: bool,
    /// Nothing calls this code, so what it needs has to hold already.
    is_top_level: bool,
    /// The variables that nothing assigns to. Most are like that, and `state` is copied often.
    constants: FxHashMap<Sym, Value>,
    values: FxHashMap<ExprId, Value>,
}

impl<'a, 'v, 'p, 's> Walk<'a, 'v, 'p, 's> {
    #[optimize(size)]
    pub(super) fn new(
        c: &'a mut Checker<'p, 's>,
        analysis: &'a mut Analysis<'v>,
        file: FileId,
        reports: bool,
    ) -> Self {
        Walk {
            c,
            analysis,
            file,
            state: State::default(),
            frame: Frame::default(),
            summary: Summary::default(),
            reports,
            is_top_level: false,
            constants: FxHashMap::default(),
            values: FxHashMap::default(),
        }
    }

    fn hir(&self) -> &'p File<'s> {
        self.c.hir(self.file)
    }

    fn text(&self, atom: Atom) -> Vec<u8> {
        self.c.files().atoms.bytes(atom).to_vec()
    }

    fn range(&self, e: ExprId) -> (u32, u32) {
        let hir = self.hir();
        (start_of(hir, e), end_of_expr(hir, e))
    }

    #[optimize(size)]
    fn value_of(&self, e: ExprId) -> Value {
        self.values.get(&e).cloned().unwrap_or_default()
    }

    fn declared_value(&mut self, place: Place) -> Option<Value> {
        self.c.declared_value(self.analysis.vocabulary, place)
    }

    #[optimize(size)]
    fn report(&mut self, at: (u32, u32), code: u32, args: &[Arg<'_>]) {
        if self.reports && !self.state.is_dead && self.analysis.reported.insert((at.0, code)) {
            self.c.error_at((self.file, at.0, at.1), code, args);
        }
    }

    pub(super) fn file_body(&mut self) {
        self.is_top_level = true;
        self.top_statements(self.hir().body);
    }

    #[optimize(size)]
    pub(super) fn function(&mut self, function: FnId) -> Summary {
        let hir = self.hir();
        for (index, param) in hir[function].params.iter().enumerate() {
            self.param(param, Value::of_param(index), None);
        }
        self.instance_fields(function);
        self.function_body(function);
        let mut summary = std::mem::take(&mut self.summary);
        let mut at_exit = State::unreachable();
        at_exit.merge(std::mem::take(&mut self.state));
        for exit in self.frame.exits.drain(..) {
            at_exit.merge(exit);
        }
        let mut gives = match at_exit.is_dead {
            true => Vec::new(),
            false => at_exit.facts,
        };
        // What it needs isn't what it gives.
        let needs = qualifiers_of(hir, hir[function].ret).iter();
        let needs = needs.filter(|it| it.kind == QualifierKind::Needs);
        let needs: Vec<Box<[u8]>> = needs.map(|it| operand_text(hir, it)).collect();
        gives.retain(|fact| !is_existence(fact) && !needs.contains(fact));
        let result = self.frame.result.take().unwrap_or_default();
        let thrown = self.frame.thrown.take();
        let flags = hir[function].flags;
        if flags.contains(Flags::GENERATOR) {
            summary.result = Value::of_parts(Vec::new(), result);
        } else if flags.contains(Flags::ASYNC) {
            summary.result = Value::of_promise(Promise {
                value: result,
                rejects: thrown.map(|it| it.whole().origins),
                gives,
            });
        } else {
            summary.result = result;
            summary.thrown = thrown;
            summary.gives = gives;
        }
        summary
    }

    /// `expected`: the annotation that the parameter has in the function type it's for.
    #[optimize(size)]
    fn param(&mut self, param: ParamId, mut passed: Value, expected: Option<Place>) {
        let hir = self.hir();
        let Param {
            pat, ty, default, ..
        } = hir[param];
        let own = ty.some().map(|ty| (self.file, ty));
        if let (Some(own), Some(given)) = (own, expected.and_then(|it| self.declared_value(it))) {
            let at = (hir[pat].pos, hir[pat].end);
            self.check_value(&given, None, own, at, places::MAX_DEPTH);
            passed = given;
        }
        let place = own.or(expected);
        if default.is_some() {
            passed.join(&self.expr(default));
            if let Some(place) = place {
                self.check_against(default, place);
            }
        }
        let declared = place.and_then(|it| self.declared_value(it));
        let value = match declared {
            Some(declared) => passed.declared_as(declared),
            None => passed,
        };
        self.bind(pat, value);
    }

    #[optimize(size)]
    fn function_body(&mut self, function: FnId) {
        let hir = self.hir();
        let func = hir[function];
        if let Some(ret) = func.ret.some() {
            self.frame.ret = Some((self.file, ret));
        }
        self.frame.is_async = func.flags.contains(Flags::ASYNC);
        self.frame.is_generator = func.flags.contains(Flags::GENERATOR);
        if self.frame.is_async {
            let promised = self.frame.ret.and_then(|it| self.c.promised_place(it));
            self.frame.ret = promised.or(self.frame.ret);
            let expected = self.frame.expected_ret;
            let promised = expected.and_then(|it| self.c.promised_place(it));
            self.frame.expected_ret = promised.or(expected);
        }
        for it in qualifiers_of(hir, func.ret) {
            match it.kind {
                QualifierKind::Needs => self.state.add_fact(&operand_text(hir, it)),
                QualifierKind::Throws | QualifierKind::Rejects => {
                    self.frame.throws_never |= is_never(hir, it.operand_ty);
                }
                QualifierKind::By
                | QualifierKind::Gives
                | QualifierKind::When
                | QualifierKind::That
                | QualifierKind::Refines => {}
            }
        }
        match func.body {
            FnBody::None => {}
            FnBody::Block(list) => {
                self.statements(list);
                if let Some(result) = self.frame.result.as_mut().filter(|_| !self.state.is_dead) {
                    result.join_path(&Value::default());
                }
            }
            FnBody::Expr(e) => {
                let value = self.expr(e);
                self.returned(&value, e);
            }
        }
    }

    /// Starts code that runs at some other time: what it needs isn't needed here, and what it does isn't done yet.
    #[optimize(size)]
    fn enter(&mut self, is_called: bool) -> Outer {
        let inside = self.state.inside(!is_called);
        Outer {
            is_called,
            state: std::mem::replace(&mut self.state, inside),
            frame: std::mem::take(&mut self.frame),
            is_top_level: std::mem::replace(&mut self.is_top_level, false),
            needs: self.summary.needs.clone(),
            decisions: self.summary.decisions.clone(),
        }
    }

    /// Returns where that code ends up, and what it needs if it's called at once and nothing calls the code around it.
    #[optimize(size)]
    fn exit(&mut self, outer: Outer, sees_this: bool) -> (Frame, Vec<Need>) {
        let mut ends = std::mem::replace(&mut self.state, outer.state);
        for exit in std::mem::take(&mut self.frame.exits) {
            ends.merge(exit);
        }
        if !ends.is_dead {
            self.frame.gives = std::mem::take(&mut ends.facts);
            self.frame.gives.retain(|fact| !is_existence(fact));
        }
        // It can have assigned to the variables around it.
        for (&symbol, end) in &*ends.variables {
            if symbol.id.is_none() && !sees_this {
                continue;
            }
            let mut variable = self.state.get(symbol).unwrap_or_else(|| Variable {
                or_unchanged: true,
                can_change: end.can_change,
                ..Variable::default()
            });
            variable.value.join(&end.value);
            self.state.set(symbol, variable);
        }
        self.is_top_level = outer.is_top_level;
        let mut needed = Vec::new();
        if !outer.is_called || outer.is_top_level {
            needed = std::mem::replace(&mut self.summary.needs, outer.needs);
        }
        if !outer.is_called {
            needed.clear();
            // Those that a parameter of the function around it decides about stay.
            let is_outer = |it: &Decision| {
                let mut known = outer.decisions.iter();
                known.any(|outer| outer.least == it.least && outer.function == it.function)
            };
            let decisions = &mut self.summary.decisions;
            decisions.retain(|it| !it.sources.is_empty() || is_outer(it));
        }
        (std::mem::replace(&mut self.frame, outer.frame), needed)
    }

    /// A function in the code being walked. It sees the variables around it.
    #[optimize(size)]
    fn closure(&mut self, function: FnId, how: &Use) -> Outcome {
        let hir = self.hir();
        let start = (hir[function].start, hir[function].start + 1);
        let is_async = hir[function].flags.contains(Flags::ASYNC);
        let expected = how.expected.or_else(|| {
            let signature = self.c.contextual_signature(self.file, function)?;
            self.c.sig_decl(signature).map(|it| (it.0, it.1))
        });
        let outer = self.enter(how.is_called);
        let is_arrow = hir[function].kind == FnKind::Arrow;
        if !is_arrow {
            self.state.set(self.this(), Variable::default());
        }
        if let Some((file, of)) = expected {
            let ret = self.c.hir(file)[of].ret;
            self.frame.throws_never = self.c.says_never(file, ret);
            self.frame.expected_ret = ret.some().map(|ret| (file, ret));
        }
        for (index, param) in hir[function].params.iter().enumerate() {
            let expected = expected.and_then(|(file, of)| {
                let hir = self.c.hir(file);
                let param = hir[of].params.iter().nth(index)?;
                hir[param].ty.some().map(|ty| (file, ty))
            });
            let is_index = index > 0
                && expected.is_some_and(|(file, ty)| {
                    let kind = self.c.hir(file)[ty].kind;
                    self.c.files().module(file).is_lib()
                        && matches!(
                            kind,
                            TypeNodeKind::Keyword(Keyword::Number | Keyword::Boolean)
                        )
                });
            // `files.forEach((file, index) => ..)`
            let passed = match is_index {
                true => Value::default(),
                false => how.passed.clone(),
            };
            self.param(param, passed, expected);
        }
        self.function_body(function);
        let (frame, needed) = self.exit(outer, is_arrow);
        for (fact, through) in needed {
            if !self.state.has_fact(&fact) {
                self.report_need(start, &fact, &through);
            }
        }
        if let Some(thrown) = frame.thrown.as_ref().filter(|_| how.is_called && !is_async) {
            self.throw(thrown, start);
        }
        Outcome {
            result: frame.result.unwrap_or_default(),
            thrown: frame.thrown,
            gives: frame.gives,
        }
    }

    /// Gives each name that `pat` binds the value of what it's taken from.
    #[optimize(size)]
    fn bind(&mut self, pat: PatId, value: Value) {
        if pat.is_none() {
            return;
        }
        let hir = self.hir();
        match hir[pat].kind {
            PatKind::Missing => {}
            PatKind::Ident(_) => {
                let bound = self.c.bound(self.file);
                let id = bound.pat_symbol[pat.idx()];
                if id.is_none() {
                    return;
                }
                let symbol = self.c.files().sym(self.file, id);
                if bound.assignments_to(id).is_empty() {
                    self.state.remove(symbol);
                    self.constants.entry(symbol).or_default().join(&value);
                } else {
                    let mut value = value;
                    value.join(&self.assigned_elsewhere(symbol));
                    let variable = Variable {
                        value,
                        or_unchanged: false,
                        can_change: true,
                    };
                    self.state.set(symbol, variable);
                }
            }
            PatKind::Object(props) => {
                let parent = pat;
                self.touch(&value, (hir[pat].pos, hir[pat].end), "a property read");
                for prop in props.iter() {
                    let PatProp {
                        key,
                        value: part_pat,
                        default,
                        is_rest,
                        ..
                    } = hir[prop];
                    let mut part = match key.name() {
                        _ if is_rest => value.clone(),
                        Some(name) if !value.knows_property(name) => {
                            let ty = (self.c)
                                .type_for_binding_element_parent(self.file, part_pat, parent);
                            let place = self.place_of_property_of_type(ty, name);
                            let declared = place.and_then(|it| self.declared_value(it));
                            declared.unwrap_or_else(|| value.property(Some(name)))
                        }
                        name => value.property(name),
                    };
                    part.join(&self.optional_expr(default));
                    self.bind(part_pat, part);
                }
            }
            PatKind::Array(elems) => {
                self.touch(&value, (hir[pat].pos, hir[pat].end), "a property read");
                for (index, elem) in elems.iter().enumerate() {
                    let mut part = match hir[elem].is_rest {
                        true => value.elements(),
                        false => value.property(Some(self.c.name_of_element(index))),
                    };
                    part.join(&self.optional_expr(hir[elem].default));
                    self.bind(hir[elem].pat, part);
                }
            }
        }
    }

    // ───────────────────────────── statements ─────────────────────────────

    fn statements(&mut self, list: IdList<StmtId>) {
        for s in self.hir().ids(list) {
            self.stmt(s);
        }
    }

    /// Those that aren't in a function or a block. The functions among them are walked on their own.
    fn top_statements(&mut self, list: IdList<StmtId>) {
        let hir = self.hir();
        for s in hir.ids(list) {
            match hir[s].kind {
                StmtKind::Fn(_) => {}
                StmtKind::Module(module) => self.top_statements(hir[module].body),
                _ => self.stmt(s),
            }
        }
    }

    #[optimize(size)]
    fn stmt(&mut self, s: StmtId) {
        if s.is_none() || self.c.is_stack_low() {
            return;
        }
        let hir = self.hir();
        match hir[s].kind {
            StmtKind::Expr(e) | StmtKind::ExportDefault(e) | StmtKind::ExportAssign(e) => {
                self.expr(e);
            }
            StmtKind::Var(list) => list.iter().for_each(|decl| self.var_decl(decl)),
            StmtKind::Block(list) => self.statements(list),
            StmtKind::Return(e) => {
                let value = self.optional_expr(e);
                self.returned(&value, e);
                self.frame.ways_out += 1;
                self.frame.exits.push(self.state.clone());
                self.state.is_dead = true;
            }
            StmtKind::Throw(e) => {
                let value = self.expr(e);
                self.throw(&value, (hir[s].start, end_of_expr(hir, e)));
                self.state.is_dead = true;
            }
            StmtKind::If { test, yes, no } => {
                // So can a chain of `else if`.
                let mut open = Vec::new();
                let (mut test, mut yes, mut no) = (test, yes, no);
                loop {
                    let outer = self.state.condition.clone();
                    let ways_out = self.frame.ways_out;
                    let (when_true, when_false) = self.branch(test);
                    self.state = when_true;
                    self.stmt(yes);
                    let after_yes = std::mem::replace(&mut self.state, when_false);
                    open.push((outer, ways_out, after_yes));
                    let Some(next) = no.some() else {
                        break;
                    };
                    let StmtKind::If {
                        test: a,
                        yes: b,
                        no: c,
                    } = hir[next].kind
                    else {
                        self.stmt(next);
                        break;
                    };
                    (test, yes, no) = (a, b, c);
                }
                for (outer, ways_out, after_yes) in open.into_iter().rev() {
                    self.join_branches(&outer, ways_out, after_yes);
                }
            }
            StmtKind::While { test, body } => self.loops(&mut |w| {
                let (inside, outside) = w.branch(test);
                w.state = inside;
                w.stmt(body);
                outside
            }),
            StmtKind::DoWhile { body, test } => self.loops(&mut |w| {
                w.stmt(body);
                w.continue_here();
                let (again, outside) = w.branch(test);
                w.state = again;
                outside
            }),
            StmtKind::For {
                init,
                test,
                update,
                body,
            } => {
                self.stmt(init);
                self.loops(&mut |w| {
                    let outside = match test.some() {
                        Some(test) => {
                            let (inside, outside) = w.branch(test);
                            w.state = inside;
                            outside
                        }
                        None => State::unreachable(),
                    };
                    w.stmt(body);
                    w.continue_here();
                    w.optional_expr(update);
                    outside
                });
            }
            StmtKind::ForIn { left, expr, body }
            | StmtKind::ForOf {
                left, expr, body, ..
            } => {
                let value = self.expr(expr);
                self.touch_expr(&value, expr, "iteration");
                let is_await = matches!(hir[s].kind, StmtKind::ForOf { is_await: true, .. });
                let mut element = match hir[s].kind {
                    StmtKind::ForIn { .. } => value.names(),
                    _ => value.property(None),
                };
                if is_await {
                    let rejects = element.promise.as_ref().and_then(|it| it.rejects);
                    if let Some(rejects) = rejects {
                        self.throw(&Value::of(rejects), self.range(expr));
                    }
                    element = element.awaited();
                }
                self.loops(&mut |w| {
                    let outside = w.state.clone();
                    w.loop_variable(left, &element);
                    w.stmt(body);
                    outside
                });
            }
            StmtKind::Switch { expr, cases } => {
                let outer = self.state.condition.clone();
                let ways_out = self.frame.ways_out;
                let tested = self.expr(expr).whole();
                self.state.condition.join(&tested);
                let is_exhaustive = self.c.is_exhaustive_switch(self.file, s);
                self.switch(expr, cases, is_exhaustive);
                if self.frame.ways_out == ways_out {
                    self.state.condition = outer;
                }
            }
            StmtKind::Try {
                block,
                param,
                handler,
                finalizer,
            } => self.try_statement(block, param, handler, finalizer),
            StmtKind::Labeled { label, body } => {
                let outer = self.state.condition.clone();
                let ways_out = self.frame.ways_out;
                self.frame.jumps.push(Jumps {
                    label,
                    is_loop: false,
                    takes_break: false,
                    left: Vec::new(),
                    continued: Vec::new(),
                });
                self.stmt(body);
                let left = self.end_of_jumps();
                for state in left {
                    self.state.merge(state);
                }
                if self.frame.ways_out == ways_out {
                    self.state.condition = outer;
                }
            }
            StmtKind::Break(label) => {
                let state = std::mem::replace(&mut self.state, State::unreachable());
                let mut open = self.frame.jumps.iter_mut().rev();
                let target = open.find(|it| match label.is_none() {
                    true => it.takes_break,
                    false => it.label == label,
                });
                if let Some(target) = target {
                    target.left.push(state);
                    self.frame.ways_out += 1;
                }
            }
            StmtKind::Continue(label) => {
                let state = std::mem::replace(&mut self.state, State::unreachable());
                let jumps = &mut self.frame.jumps;
                let target = match label.is_none() {
                    true => jumps.iter_mut().rev().find(|it| it.is_loop),
                    false => {
                        let labeled = jumps.iter().rposition(|it| it.label == label);
                        let inside = jumps.iter_mut().skip(labeled.unwrap_or(usize::MAX));
                        inside.into_iter().find(|it| it.is_loop)
                    }
                };
                if let Some(target) = target {
                    target.continued.push(state);
                    self.frame.ways_out += 1;
                }
            }
            StmtKind::With { object, body } => {
                self.expr(object);
                self.stmt(body);
            }
            StmtKind::Class(class) => self.class(class),
            StmtKind::Fn(function) => {
                // It exists from the start of the block.
                let is_dead = std::mem::replace(&mut self.state.is_dead, false);
                self.closure(function, &Use::default());
                self.state.is_dead = is_dead;
            }
            StmtKind::Module(module) => self.statements(hir[module].body),
            _ => {}
        }
    }

    fn optional_expr(&mut self, e: ExprId) -> Value {
        e.some().map_or_else(Value::default, |e| self.expr(e))
    }

    /// `self.state` is that after the other branch. A condition only matters for what follows if one branch doesn't
    /// get there.
    #[optimize(size)]
    fn join_branches(&mut self, outer: &Value, ways_out: u32, mut after_yes: State) {
        after_yes.merge(std::mem::take(&mut self.state));
        self.state = after_yes;
        if self.frame.ways_out == ways_out {
            self.state.condition = outer.clone();
        }
    }

    #[optimize(size)]
    fn try_statement(
        &mut self,
        block: StmtId,
        param: VarDeclId,
        handler: StmtId,
        finalizer: StmtId,
    ) {
        let hir = self.hir();
        let exits = self.frame.exits.len();
        let jumps = self.frame.jumps.iter();
        let jumps: Vec<(usize, usize)> = jumps
            .map(|it| (it.left.len(), it.continued.len()))
            .collect();
        let outer = self.state.condition.clone();
        let ways_out = self.frame.ways_out;
        self.frame.tries.push(Try {
            thrown: None,
            caught: 0,
            leaves: self.state.clone(),
        });
        self.stmt(block);
        let Some(around) = self.frame.tries.pop() else {
            return;
        };
        let Try {
            thrown,
            caught,
            mut leaves,
        } = around;
        if handler.is_some() {
            self.frame.ways_out = self.frame.ways_out.saturating_sub(caught);
        } else if let Some(around) = self.frame.tries.last_mut() {
            around.caught += caught;
        }
        if handler.is_some() {
            let after = std::mem::replace(&mut self.state, leaves.clone());
            if param.is_some() {
                let mut thrown = thrown.clone().unwrap_or_default();
                if let Some(ty) = hir[param].ty.some() {
                    let declared = self.declared_value((self.file, ty));
                    thrown.join(&declared.unwrap_or_default());
                }
                self.bind(hir[param].pat, thrown);
            }
            self.stmt(handler);
            leaves.merge(self.state.clone());
            self.state.merge(after);
            if self.frame.ways_out == ways_out {
                self.state.condition = outer.clone();
            }
        }
        if finalizer.is_some() {
            // It also runs on the way of a `return` and of an exception.
            let normal = std::mem::take(&mut self.state);
            let mut entry = normal.clone();
            entry.merge(leaves.clone());
            let returned = self.frame.exits.get(exits..).unwrap_or_default().to_vec();
            returned.into_iter().for_each(|exit| entry.merge(exit));
            // Nothing in the block decides whether it runs.
            entry.condition = outer;
            self.state = entry.clone();
            self.stmt(finalizer);
            let exits = self.frame.exits.get_mut(exits..).unwrap_or_default();
            for exit in exits {
                for fact in self.state.facts.iter().filter(|it| !entry.has_fact(it)) {
                    exit.add_fact(fact);
                }
            }
            for (jumps, (left, continued)) in self.frame.jumps.iter_mut().zip(jumps) {
                let left = jumps.left.iter_mut().skip(left);
                let continued = jumps.continued.iter_mut().skip(continued);
                for state in left.chain(continued) {
                    for fact in self.state.facts.iter().filter(|it| !entry.has_fact(it)) {
                        state.add_fact(fact);
                    }
                }
            }
            // What follows comes from the end of the block, with what the finalizer has changed.
            let after = std::mem::replace(&mut self.state, normal);
            self.state.is_dead |= after.is_dead;
            for (&symbol, variable) in &*after.variables {
                if entry.variables.get(&symbol) != Some(variable) {
                    self.state.set(symbol, variable.clone());
                }
            }
            for fact in after.facts.iter().filter(|it| !entry.has_fact(it)) {
                self.state.add_fact(fact);
            }
        }
        if handler.is_none()
            && let Some(thrown) = thrown
        {
            // Whether the end of the block is reached says nothing about the exception.
            let is_dead = std::mem::replace(&mut self.state.is_dead, leaves.is_dead);
            self.throw(&thrown, (hir[block].start, hir[block].start + 1));
            self.state.is_dead = is_dead;
        }
    }

    /// `once` runs the loop once and returns the state where its test fails.
    #[optimize(size)]
    fn loops(&mut self, once: &mut dyn FnMut(&mut Self) -> State) {
        let outer = self.state.condition.clone();
        let ways_out = self.frame.ways_out;
        let mut entry = self.state.clone();
        for _ in 0..PASSES_OF_LOOP {
            self.state = entry.clone();
            self.frame.jumps.push(Jumps {
                label: Atom::NONE,
                is_loop: true,
                takes_break: true,
                left: Vec::new(),
                continued: Vec::new(),
            });
            let at_start = self.frame.ways_out;
            let mut outside = once(self);
            self.continue_here();
            let mut again = std::mem::take(&mut self.state);
            if self.frame.ways_out == at_start {
                again.condition = entry.condition.clone();
            }
            for state in self.end_of_jumps() {
                outside.merge(state);
            }
            self.state = outside;
            // What is reported stays an error: each pass adds origins and removes facts.
            let mut merged = entry.clone();
            merged.merge(again);
            if merged.is_same(&entry) {
                break;
            }
            entry = merged;
        }
        if self.frame.ways_out == ways_out {
            self.state.condition = outer;
        }
    }

    /// The states that `break` leaves. Behind what it leaves it's no way out any more.
    fn end_of_jumps(&mut self) -> Vec<State> {
        let left = self.frame.jumps.pop().map_or_else(Vec::new, |it| it.left);
        self.frame.ways_out = self.frame.ways_out.saturating_sub(left.len() as u32);
        left
    }

    #[optimize(size)]
    fn continue_here(&mut self) {
        let Some(innermost) = self.frame.jumps.last_mut() else {
            return;
        };
        let continued = std::mem::take(&mut innermost.continued);
        // Here it's no way out any more.
        self.frame.ways_out = self.frame.ways_out.saturating_sub(continued.len() as u32);
        for state in continued {
            self.state.merge(state);
        }
    }

    fn loop_variable(&mut self, left: StmtId, value: &Value) {
        let hir = self.hir();
        match hir[left].kind {
            StmtKind::Var(list) => {
                for decl in list.iter() {
                    self.bind(hir[decl].pat, value.clone());
                }
            }
            StmtKind::Expr(e) => self.assign(e, value),
            _ => {}
        }
    }

    #[optimize(size)]
    fn switch(&mut self, subject: ExprId, cases: Span<CaseId>, is_exhaustive: bool) {
        let hir = self.hir();
        let mut entry = self.state.clone();
        self.frame.jumps.push(Jumps {
            label: Atom::NONE,
            is_loop: false,
            takes_break: true,
            left: Vec::new(),
            continued: Vec::new(),
        });
        self.state.is_dead = true;
        let mut has_default = false;
        for case in cases.iter() {
            let fallen = std::mem::replace(&mut self.state, entry.clone());
            match hir[case].test.some() {
                Some(test) => {
                    let tested = self.expr(test).whole();
                    self.state.condition.join(&tested);
                    entry.condition.join(&tested);
                    let mut state = std::mem::take(&mut self.state);
                    self.learn_equal(&mut state, subject, test);
                    self.state = state;
                }
                None => has_default = true,
            }
            self.state.merge(fallen);
            self.statements(hir[case].body);
        }
        if !has_default && !is_exhaustive {
            self.state.merge(entry);
        }
        for state in self.end_of_jumps() {
            self.state.merge(state);
        }
    }

    #[optimize(size)]
    fn var_decl(&mut self, decl: VarDeclId) {
        let hir = self.hir();
        let VarDecl { pat, ty, init, .. } = hir[decl];
        let place = ty.some().map(|ty| (self.file, ty));
        let value = self.optional_expr(init);
        if let Some(place) = place
            && init.is_some()
        {
            self.check_against(init, place);
        }
        let declared = place.and_then(|it| self.declared_value(it));
        let value = match declared {
            Some(declared) => value.declared_as(declared),
            None => value,
        };
        self.bind(pat, value);
    }

    #[optimize(size)]
    fn returned(&mut self, value: &Value, e: ExprId) {
        if self.state.is_dead {
            return;
        }
        if self.frame.is_async && e.is_some() {
            self.touch_expr(value, e, "a return from an async function");
        }
        // What a generator returns isn't one of its elements.
        if self.frame.is_generator {
            return;
        }
        let value_returned = match self.frame.is_async {
            true => value.awaited(),
            false => value.clone(),
        };
        match &mut self.frame.result {
            Some(result) => result.join_path(&value_returned),
            None => self.frame.result = Some(value_returned),
        }
        let Some(e) = e.some() else {
            return;
        };
        // It's fulfilled once the returned promise is.
        if self.frame.is_async
            && let Some(promise) = &value.promise
        {
            promise.gives.iter().for_each(|it| self.state.add_fact(it));
        }
        if let Some(rejects) = value.promise.as_ref().and_then(|it| it.rejects) {
            if self.frame.throws_never {
                self.report(self.range(e), 100804, &[]);
            }
            if self.frame.is_async {
                let thrown = self.frame.thrown.get_or_insert_default();
                thrown.join(&Value::of(rejects));
            }
        }
        let (own, expected) = (self.frame.ret, self.frame.expected_ret);
        for place in own.into_iter().chain(expected) {
            self.check_against(e, place);
        }
    }

    /// A call that never returns. It can end in a `catch` too.
    fn leave(&mut self) {
        self.frame.ways_out += 1;
        if let Some(around) = self.frame.tries.last_mut() {
            around.caught += 1;
        }
        self.state.is_dead = true;
    }

    /// Notes that an exception can leave the block around here.
    #[optimize(size)]
    fn note_exception(&mut self) {
        let state = &self.state;
        if let Some(around) = self.frame.tries.last_mut() {
            around.leaves.merge(state.clone());
        }
    }

    #[optimize(size)]
    fn throw(&mut self, value: &Value, at: (u32, u32)) {
        if self.state.is_dead {
            return;
        }
        self.note_exception();
        self.frame.ways_out += 1;
        let place = match self.frame.tries.last_mut() {
            Some(around) => {
                around.caught += 1;
                &mut around.thrown
            }
            None => {
                if self.frame.throws_never {
                    self.report(at, 100804, &[]);
                }
                &mut self.frame.thrown
            }
        };
        place.get_or_insert_default().join(value);
    }

    #[optimize(size)]
    fn class(&mut self, class: ClassId) {
        let hir = self.hir();
        self.optional_expr(hir[class].extends);
        for member in hir[class].members.iter() {
            let is_static = hir[member].flags.contains(Flags::STATIC);
            if hir[member].init.is_some() && is_static {
                self.field(member);
            } else if hir[member].init.is_some() {
                let outer = self.enter(false);
                self.field(member);
                self.exit(outer, false);
            }
            let Some(func) = hir[member].func.some() else {
                continue;
            };
            match hir[func].body {
                FnBody::Block(body) if hir[member].kind == MemberKind::StaticBlock => {
                    self.statements(body);
                }
                FnBody::None => {}
                _ => {
                    self.closure(func, &Use::default());
                }
            }
        }
    }

    fn field(&mut self, member: MemberId) {
        let Member { ty, init, .. } = self.hir()[member];
        self.expr(init);
        if let Some(ty) = ty.some() {
            self.check_against(init, (self.file, ty));
        }
    }

    /// What `new C()` does if the class has no constructor.
    fn initializers(&mut self, class: ClassId) -> Summary {
        let hir = self.hir();
        for member in hir[class].members.iter() {
            if hir[member].init.is_some() && !hir[member].flags.contains(Flags::STATIC) {
                self.field(member);
            }
        }
        let mut summary = std::mem::take(&mut self.summary);
        summary.gives = std::mem::take(&mut self.state.facts);
        summary.gives.retain(|fact| !is_existence(fact));
        summary.thrown = self.frame.thrown.take();
        summary
    }

    /// A constructor runs the initializers of the fields first.
    #[optimize(size)]
    fn instance_fields(&mut self, function: FnId) {
        let (hir, bound) = (self.hir(), self.c.bound(self.file));
        if hir[function].kind != FnKind::Constructor {
            return;
        }
        let FnOwner::Member(constructor) = bound.fns[function.idx()].owner else {
            return;
        };
        let MemberOwner::Class(class) = bound.member_owner[constructor.idx()] else {
            return;
        };
        for member in hir[class].members.iter() {
            if hir[member].init.is_some() && !hir[member].flags.contains(Flags::STATIC) {
                self.field(member);
            }
        }
    }

    // ───────────────────────────── conditions ─────────────────────────────

    /// The state if `test` is true, and if it's false.
    #[optimize(size)]
    fn branch(&mut self, test: ExprId) -> (State, State) {
        let hir = self.hir();
        // A chain of operators can be too long to recurse into.
        let (mut first, mut chain) = (test, Vec::new());
        while let ExprKind::Binary {
            op: op @ (BinOp::And | BinOp::Or),
            left,
            right,
        } = hir[first].kind
        {
            chain.push((first, op, left, right));
            first = left;
        }
        let (mut when_true, mut when_false) = self.branch_on_operand(first);
        for (e, op, left, right) in chain.into_iter().rev() {
            if op == BinOp::And {
                self.state = when_true;
                let (both, not_both) = self.branch(right);
                when_true = both;
                when_false.merge(not_both);
            } else {
                self.state = when_false;
                let (either, neither) = self.branch(right);
                when_true.merge(either);
                when_false = neither;
            }
            self.note_value_of_test(e, left, right);
        }
        (when_true, when_false)
    }

    #[optimize(size)]
    fn branch_on_operand(&mut self, test: ExprId) -> (State, State) {
        match self.hir()[test].kind {
            ExprKind::Unary {
                op: UnOp::Not,
                operand,
            } if !self.c.is_stack_low() => {
                let (when_true, when_false) = self.branch(operand);
                self.note_value_of_test(test, operand, operand);
                (when_false, when_true)
            }
            ExprKind::True => {
                self.expr(test);
                (std::mem::take(&mut self.state), State::unreachable())
            }
            ExprKind::False => {
                self.expr(test);
                (State::unreachable(), std::mem::take(&mut self.state))
            }
            _ => {
                let value = self.expr(test);
                self.state.condition.join(&value.whole());
                let mut when_true = self.state.clone();
                let mut when_false = std::mem::take(&mut self.state);
                self.learn(&mut when_true, test, true);
                self.learn(&mut when_false, test, false);
                (when_true, when_false)
            }
        }
    }

    fn note_value_of_test(&mut self, test: ExprId, left: ExprId, right: ExprId) {
        let mut value = self.value_of(left);
        value.join(&self.value_of(right));
        self.values.insert(test, value);
    }

    /// Adds to `state` what follows from `test` being true, or false.
    #[optimize(size)]
    fn learn(&mut self, state: &mut State, test: ExprId, is_true: bool) {
        let hir = self.hir();
        match hir[test].kind {
            ExprKind::Binary {
                op: BinOp::EqEqEq | BinOp::EqEq,
                left,
                right,
            } if is_true => {
                self.learn_equal(state, left, right);
                self.learn_equal(state, right, left);
            }
            ExprKind::Binary {
                op: BinOp::NotEqEq | BinOp::NotEq,
                left,
                right,
            } if !is_true => {
                self.learn_equal(state, left, right);
                self.learn_equal(state, right, left);
            }
            ExprKind::Ident(name) if is_true => {
                state.add_fact(&existence(&self.text(name)));
            }
            ExprKind::Call(call) if is_true => {
                let (start, end) = self.range(test);
                let text = compact(&hir.text[start as usize..end as usize]);
                state.add_fact(&existence(&text));
                if let (ExprKind::Ident(name), true) =
                    (hir[hir[call].callee].kind, hir[call].args.is_empty())
                {
                    state.add_fact(&existence(&self.text(name)));
                }
                self.learn_endorsed(state, test, call, false);
            }
            _ => {}
        }
    }

    /// `subject === "a"` says that `when a` holds if `"a"` is one of the values that `subject` can have.
    #[optimize(size)]
    fn learn_equal(&mut self, state: &mut State, subject: ExprId, value: ExprId) {
        if let ExprKind::String(value) = self.hir()[value].kind {
            let ty = self.c.type_of_expr(self.file, subject);
            if matches!(self.c.data(ty), TypeData::Union(_)) {
                state.add_fact(&existence(&self.text(value)));
            }
        }
    }

    /// `isTrusted(x)`, where `isTrusted` returns `x is T by P`.
    #[optimize(size)]
    fn learn_endorsed(
        &mut self,
        state: &mut State,
        test: ExprId,
        call: CallId,
        is_assertion: bool,
    ) {
        let signature = self.c.resolved_signature(self.file, test).sig;
        let Some((file, func, _)) = signature.and_then(|it| self.c.sig_decl(it)) else {
            return;
        };
        let hir = self.c.hir(file);
        let Some(TypeNodeKind::Predicate { param, ty, asserts }) =
            hir[func].ret.some().map(|ret| hir[ret].kind)
        else {
            return;
        };
        if asserts != is_assertion || ty.is_none() {
            return;
        }
        let accepted = self.c.accepted_origin(self.analysis.vocabulary, (file, ty));
        let Some((origin, _)) = accepted else {
            return;
        };
        let is_named =
            |it: &ParamId| matches!(hir[hir[*it].pat].kind, PatKind::Ident(name) if name == param);
        let Some(index) = hir[func].params.iter().position(|it| is_named(&it)) else {
            return;
        };
        let own = self.hir();
        let Some(argument) = own.ids(own[call].args).nth(index) else {
            return;
        };
        if let Some(reference) = self.reference_of(argument) {
            self.assign_in(state, reference, Value::of(origin));
        }
    }
}
