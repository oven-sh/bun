use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use crate::flow::{Graph, Origin, Origins};
use crate::ir::*;
use crate::{FastMap, FastSet, Finding, Lint, Location, Pass, World, parallel};

/// A function that returns a `Result` and never `Err`: on every target it builds only `Ok`, or
/// hands on the errors of functions like itself. Each caller handles an error that does not come,
/// and one that cannot hand it on unwraps it.
///
/// A whole chain is reported at once, so fixing one function does not make a finding of the next.
///
/// Stays quiet when something else dictates the signature (a trait, a use as a value, a caller
/// outside the workspace, a call or a function that a macro or a generator wrote, a twin for
/// another feature, or for another platform if that can fail) and on what depends on such a
/// function, when the error type has no values, when nothing calls the function or it does not
/// return, and when it has code that no target compiles.
pub const LINT: Lint = Lint {
    name: "error_never_returned",
    group: "errors",
    summary: "a function that returns a Result and never an Err",
};

const RESULT: &str = "core::result::Result";

/// What a body that has no error of its own hands on.
#[derive(Default)]
struct Returns {
    builds_ok: bool,
    errors_of: Vec<Def>,
}

struct Scan<'a> {
    world: &'a World,
    body: &'a Body,
    origins: Origins<'a>,
    graph: Graph,
    seen: FastSet<Local>,
    failing: FastSet<Local>,
    returns: Returns,
}

fn has_gated_variant(world: &World, item: Def) -> bool {
    let at = world.def(item).span;
    world.syntax(at.file).is_some_and(|syntax| {
        let mut calls = syntax.macro_calls.iter().filter(|it| it.at.contains(at.lo));
        let tokens = syntax
            .gated
            .iter()
            .filter(|it| it.what == GatedCode::Tokens);
        syntax.open_enums.contains(&at.lo)
            || calls.any(|call| tokens.clone().any(|it| call.at.contains(it.at.lo)))
    })
}

fn has_no_values(world: &World, ty: Ty, in_every_build: bool, depth: u32) -> bool {
    let any = |mut tys: &mut dyn Iterator<Item = Ty>| {
        depth > 0 && (&mut tys).any(|it| has_no_values(world, it, in_every_build, depth - 1))
    };
    match world.ty(ty) {
        TyKind::Never => true,
        TyKind::Ref(_, to) | TyKind::Array(to, Some(1..)) => any(&mut [*to].into_iter()),
        TyKind::Tuple(items) => any(&mut items.iter().copied()),
        TyKind::Adt(def, args) => world.adt(*def).is_some_and(|adt| {
            let params = world.generics(*def).map_or(&[][..], |it| &it.params);
            let given = |ty: Ty| match params
                .iter()
                .zip(args)
                .find(|it| matches!(world.ty(ty), TyKind::Param(name) if name == it.0))
            {
                Some((_, Arg::Ty(it))) => *it,
                _ => ty,
            };
            world.def(*def).kind != DefKind::Union
                && !(in_every_build && adt.variants.is_empty() && has_gated_variant(world, *def))
                && (adt.variants.iter()).all(|it| any(&mut it.fields.iter().map(|it| given(it.ty))))
        }),
        _ => false,
    }
}

fn cannot_hold_error(world: &World, result: Ty, in_every_build: bool) -> bool {
    matches!(
        world.as_adt(result),
        Some((_, [_, Arg::Ty(it)])) if has_no_values(world, *it, in_every_build, 4)
    )
}

impl<'a> Scan<'a> {
    /// `None` if the local can hold an error that the body makes or gets from elsewhere.
    fn local(&mut self, local: Local) -> Option<()> {
        let holds = !self.failing.contains(&local) && self.scan(local).is_some();
        self.failing.extend((!holds).then_some(local));
        holds.then_some(())
    }

    fn scan(&mut self, local: Local) -> Option<()> {
        let (world, body) = (self.world, self.body);
        let ty = body.locals[local as usize].ty;
        let varies = |it: &Callee| it.resolved().is_some_and(|it| world.has_twin(it));
        let cannot_fail = cannot_hold_error(world, ty, true)
            && !matches!(self.origins.of(local), Origin::Call(_, it, _) if varies(it));
        self.returns.builds_ok |= cannot_fail;
        if cannot_fail || !self.seen.insert(local) {
            return Some(());
        }
        (!body.is_arg(local) && world.adt_path(ty) == RESULT).then_some(())?;
        let is_whole = |it: &Place| it.local == local && it.proj.is_empty();
        let mut is_set = false;
        for (block, data) in body.each_block() {
            for stmt in &data.stmts {
                match &stmt.kind {
                    StmtKind::Assign(
                        _,
                        Rvalue::Ref(Mutability::Mut, it) | Rvalue::RawPtr(_, it),
                    )
                    | StmtKind::SetDiscriminant(it, _)
                        if is_whole(it) || is_whole(&self.origins.resolve(it)) =>
                    {
                        return None;
                    }
                    StmtKind::Assign(to, value) if is_whole(to) => {
                        is_set = true;
                        self.either(|it| it.value(value), block)?;
                    }
                    _ => {}
                }
            }
            if let Term::Call {
                callee, args, dest, ..
            } = &data.term
                && is_whole(dest)
            {
                is_set = true;
                self.either(|it| it.call(callee, args), block)?;
            }
        }
        is_set.then_some(())
    }

    /// The value is `Ok`, or the block only runs for the `Err` of a value that is.
    fn either(&mut self, value: impl Fn(&mut Self) -> Option<()>, block: Block) -> Option<()> {
        let before = (self.seen.clone(), self.returns.errors_of.len());
        value(self).or_else(|| {
            self.seen = before.0;
            self.returns.errors_of.truncate(before.1);
            self.local(self.failed_before(block)?)
        })
    }

    fn failed_before(&self, mut block: Block) -> Option<Local> {
        loop {
            let test = self.graph.immediate_dominator(block)?;
            if let Term::Switch { on, arms, .. } = &self.body.block(test).term
                && self.graph.predecessors[block as usize] == [test]
                && !arms.contains(&(0, block))
                && (arms.contains(&(1, block)) || arms.iter().any(|it| it.0 == 0))
                && let Some(result) = self.one_for_error(on)
            {
                return Some(result);
            }
            block = test;
        }
    }

    /// The `Result` for whose `Err` the operand is 1, and for whose `Ok` it is 0.
    fn one_for_error(&self, on: &Operand) -> Option<Local> {
        let is_result =
            |it: &Local| self.world.adt_path(self.body.locals[*it as usize].ty) == RESULT;
        match self.origins.of(on.as_local()?) {
            Origin::Value(_, Rvalue::Discriminant(of)) => match self.origins.of(of.as_local()?) {
                Origin::Call(_, it, [from])
                    if self.of_std(it) == "core::ops::try_trait::Try::branch" =>
                {
                    from.as_local().filter(is_result)
                }
                _ => of.as_local().filter(is_result),
            },
            Origin::Call(_, it, [of]) if self.of_std(it) == "core::result::Result::is_err" => {
                self.origins.pointee(of)?.as_local()
            }
            _ => None,
        }
    }

    fn of_std(&self, callee: &Callee) -> &'a str {
        let is_std = (callee.resolved()).is_some_and(|it| !self.world.is_member(it));
        let named = callee.named().filter(|_| is_std);
        named.map_or("", |it| self.world.path(it))
    }

    fn value(&mut self, value: &Rvalue) -> Option<()> {
        match value {
            Rvalue::Aggregate(Aggregate::Adt { variant: 0, .. }, _) => {
                self.returns.builds_ok = true;
                Some(())
            }
            Rvalue::Use(it) => self.operand(it),
            _ => None,
        }
    }

    fn operand(&mut self, operand: &Operand) -> Option<()> {
        match operand.constant() {
            // Another build can give a `const` item another value.
            Some(it) => {
                let is_ok = it.item.is_none() && matches!(it.value, Value::Adt(_, 0, _));
                self.returns.builds_ok |= is_ok;
                is_ok.then_some(())
            }
            None => self.local(operand.as_local()?),
        }
    }

    fn call(&mut self, callee: &Callee, args: &[Operand]) -> Option<()> {
        let method = self.of_std(callee).strip_prefix("core::result::Result::");
        match (method, args) {
            (Some("Ok"), _) => self.returns.builds_ok = true,
            (
                Some("map" | "map_err" | "inspect" | "inspect_err" | "or_else" | "or" | "copied")
                | Some("cloned" | "as_ref" | "as_deref"),
                [first, ..],
            ) => match self.world.ty(self.world.operand_ty(self.body, first)) {
                TyKind::Ref(..) => self.local(self.origins.pointee(first)?.as_local()?)?,
                _ => self.operand(first)?,
            },
            (Some("and"), [first, second]) => {
                self.operand(first)?;
                self.operand(second)?;
            }
            (Some("and_then"), [first, then]) => {
                self.operand(first)?;
                match self.world.ty(self.world.operand_ty(self.body, then)) {
                    TyKind::Closure(def, ..) => self.returns.errors_of.push(*def),
                    _ => return None,
                }
            }
            _ => {
                let callee = self.world.func(callee.resolved()?)?;
                (self.world.adt_path(callee.output) == RESULT).then_some(())?;
                self.returns.errors_of.push(callee.def);
            }
        }
        Some(())
    }
}

/// The functions at one path, on every target.
#[derive(Default)]
struct Judged {
    is_quiet: bool,
    builds_ok: bool,
    errors_of: BTreeSet<String>,
    /// For each name, the whole function.
    places: BTreeMap<Location, Location>,
    callers: BTreeMap<String, Location>,
    called: BTreeSet<Location>,
}

/// Where the statements of a function and its closures start, and its branches on constants.
#[derive(Default)]
struct Compiled {
    starts: BTreeSet<u32>,
    constants: BTreeMap<(u32, u32), BTreeSet<u128>>,
}

type Paths = Vec<Arc<str>>;

#[derive(Default)]
pub struct ErrorNeverReturned {
    judged: BTreeMap<String, Judged>,
    compiled: BTreeMap<Location, Compiled>,
    /// What a call calls, which is not the same function on every target.
    sites: FastMap<String, FastMap<(u32, u32), Paths>>,
    names: FastMap<String, FastSet<u32>>,
    syntax: FastMap<String, Arc<Syntax>>,
}

fn returns(world: &World, func: &Func, body: &Body) -> Option<Returns> {
    (world.adt_path(func.output) == RESULT && !cannot_hold_error(world, func.output, false))
        .then_some(())?;
    let mut scan = Scan {
        world,
        body,
        origins: Origins::new(world, body),
        graph: Graph::new(body),
        seen: FastSet::default(),
        failing: FastSet::default(),
        returns: Returns::default(),
    };
    scan.local(RETURN)?;
    let is_left = body.blocks.iter().any(|it| matches!(it.term, Term::Return));
    (is_left && !world.has_twin(func.def)).then_some(scan.returns)
}

fn is_written(world: &World, span: Span) -> bool {
    (world.macros(span)).all(|it| matches!(it, "?" | "for" | "while" | "await"))
}

impl Pass for ErrorNeverReturned {
    fn check(&mut self, world: &World, _found: &mut Vec<Finding>) {
        let seen = world.each_body(|func, body| {
            let calls = body.blocks.iter().filter_map(|it| match &it.term {
                Term::Call { callee, dest, .. } => {
                    let is_result = world.adt_path(world.place_ty(body, dest)) == RESULT;
                    is_result.then_some((callee.resolved().or(callee.named()), it.span))
                }
                _ => None,
            });
            let mut values = Vec::new();
            for it in body.operands().into_iter().filter_map(Operand::constant) {
                it.value.walk(&mut |it| {
                    if let Value::Fn(def) = it {
                        values.push(*def);
                    }
                });
            }
            let returns = returns(world, func, body);
            (func.def, returns, Vec::from_iter(calls), values)
        });
        let all: FastMap<Def, &Returns> = (seen.iter())
            .filter_map(|it| Some((it.0, it.1.as_ref()?)))
            .collect();
        let values: FastSet<Def> = seen.iter().flat_map(|it| &it.3).copied().collect();
        let outside = DefFlags::EXPORTED | DefFlags::EXTERN_ABI | DefFlags::FOREIGN;
        let mut names: FastMap<Sym, Vec<u32>> = FastMap::default();
        let mut files = FastSet::default();
        let gated = world.gated_macros();
        let calls_gated = |func: &Func| {
            let syntax = world.syntax(func.span.file);
            let mut calls = syntax.into_iter().flat_map(|it| &it.macro_calls);
            calls.any(|it| it.at.is_within(func.span.lo, func.span.hi) && gated.contains(&it.name))
        };
        for func in world.funcs() {
            let (info, path) = (world.def(func.def), world.path(func.def));
            names.entry(info.span.file).or_default().push(info.span.lo);
            if world.adt_path(func.output) != RESULT || info.kind == DefKind::Closure {
                continue;
            }
            let judged = self.judged.entry(path.to_string()).or_default();
            judged.is_quiet |= func.declared_by.or(func.implements).is_some()
                || !matches!(info.kind, DefKind::Fn | DefKind::Method)
                || func.span.expn != Expn::default()
                || info.span.expn != Expn::default()
                || info.flags.has(DefFlags::INCLUDED | outside)
                || !all.contains_key(&func.def)
                || values.contains(&func.def)
                || calls_gated(func);
            let (mut queue, mut done) = (vec![func.def], FastSet::default());
            while let Some(def) = queue.pop().filter(|_| !judged.is_quiet) {
                let Some(returns) = all.get(&def) else {
                    judged.is_quiet = true;
                    break;
                };
                judged.builds_ok |= returns.builds_ok;
                for &of in returns.errors_of.iter().filter(|&&it| done.insert(it)) {
                    match world.def(of).kind {
                        DefKind::Closure if world.root(of) == func.def => queue.push(of),
                        _ => _ = judged.errors_of.insert(world.path(of).to_string()),
                    }
                }
            }
            if !judged.is_quiet {
                files.insert(func.span.file);
                (judged.places).insert(world.location(info.span), world.location(func.span));
            }
        }
        for (file, names) in names {
            let known = self.names.entry(world.str(file).to_string());
            known.or_default().extend(names);
        }
        let mut sites: FastMap<Sym, Vec<(Span, Arc<str>)>> = FastMap::default();
        let mut paths: FastMap<Option<Def>, Arc<str>> = FastMap::default();
        for (caller, _, calls, _) in &seen {
            let caller = world.root(*caller);
            for &(callee, span) in calls {
                let path = callee.map_or("", |it| world.path(it));
                let is_dictated = !is_written(world, span)
                    || world.def(caller).flags.has(DefFlags::INCLUDED)
                    || world.is_chosen(path, span.file);
                if !is_dictated {
                    let path = paths.entry(callee).or_insert_with(|| path.into());
                    sites
                        .entry(span.file)
                        .or_default()
                        .push((span, path.clone()));
                }
                if let Some(judged) = self.judged.get_mut(path).filter(|it| !it.is_quiet) {
                    judged.is_quiet = is_dictated;
                    files.insert(span.file);
                    let other = callee.filter(|&it| it != caller);
                    let name = other.map(|it| world.location(world.def(it).span));
                    if let Some(name) = name.filter(|it| judged.places.contains_key(it)) {
                        judged.called.insert(name);
                        let caller = world.path(caller).to_string();
                        judged.callers.entry(caller).or_insert(world.location(span));
                    }
                }
            }
        }
        for file in files {
            if let Some(syntax) = world.syntax(file) {
                (self.syntax).insert(world.str(file).to_string(), Arc::clone(syntax));
            }
        }
        for (file, sites) in sites {
            let known = self.sites.entry(world.str(file).to_string()).or_default();
            for (span, path) in sites {
                let paths = known.entry((span.lo, span.hi)).or_default();
                paths.extend((!paths.contains(&path)).then_some(path));
            }
        }
        let compiled = parallel(&Vec::from_iter(world.funcs()), |func| {
            let owner = world.func(world.root(func.def))?;
            (!self.judged.get(world.path(owner.def))?.is_quiet).then_some(())?;
            let body = &world.body(func.def)?;
            let spans = (body.blocks.iter())
                .flat_map(|it| it.stmts.iter().map(|it| it.span).chain([it.span]));
            let is_checked = |it| world.macros(it).any(|it| it.starts_with("debug_assert"));
            let decided = body.blocks.iter().filter_map(|it| it.term.decided_by());
            let constants = decided.filter(|it| !is_checked(it.condition));
            let starts = Vec::from_iter(spans.map(|it| it.lo));
            Some((owner.span, starts, Vec::from_iter(constants)))
        });
        for (owner, starts, constants) in compiled.into_iter().flatten() {
            let compiled = self.compiled.entry(world.location(owner)).or_default();
            compiled.starts.extend(starts);
            for Decided { condition, value } in constants {
                let values = compiled.constants.entry((condition.lo, condition.hi));
                values.or_default().insert(value);
            }
        }
    }

    fn finish(&mut self, found: &mut Vec<Finding>) {
        let open = Vec::from_iter(self.judged.iter().filter(|it| !it.1.is_quiet));
        let seen = parallel(&open, |it| {
            it.1.places.iter().all(|it| self.is_all_seen(it))
        });
        let mut needs: BTreeMap<&str, Vec<&str>> = (open.iter().zip(seen).filter(|it| it.1))
            .map(|((path, it), _)| (&***path, it.errors_of.iter().map(|it| &**it).collect()))
            .collect();
        for twins in (self.sites.values().flat_map(|it| it.values())).filter(|it| it.len() > 1) {
            for twin in twins {
                let others = twins.iter().map(|it| &**it);
                needs.entry(twin).and_modify(|it| it.extend(others));
            }
        }
        for (file, sites) in &self.sites {
            let chosen = self.syntax.get(file).map_or(&[][..], |it| &it.chosen_names);
            for (_, paths) in sites.iter().filter(|it| chosen.contains(&it.0.0)) {
                paths.iter().for_each(|it| _ = needs.remove(&**it));
            }
        }
        let mut returning: BTreeSet<&str> = BTreeSet::new();
        let mut users: FastMap<&str, Vec<&str>> = FastMap::default();
        for (path, of) in &needs {
            of.iter()
                .for_each(|it| users.entry(it).or_default().push(path));
        }
        let users = |of: &str| users.get(of).into_iter().flatten().copied();
        let mut queue = Vec::from_iter(needs.keys().copied());
        queue.retain(|&it| self.judged[it].builds_ok);
        while let Some(path) = queue.pop() {
            if returning.insert(path) {
                queue.extend(users(path).filter(|&it| self.judged[it].errors_of.contains(path)));
            }
        }
        let needed = needs.values().flatten().copied();
        queue.extend(needed.filter(|it| !returning.contains(it)));
        while let Some(path) = queue.pop() {
            queue.extend(users(path).filter(|it| returning.remove(it)));
        }
        let name = |path: &str| path.rsplit("::").next().unwrap_or(path).to_string();
        for (path, judged) in &self.judged {
            if !returning.contains(&**path) || judged.callers.is_empty() {
                continue;
            }
            let callers = match judged.callers.len() {
                1 => "its caller still handles".to_string(),
                count => format!("its {count} callers still handle"),
            };
            let notes = judged.callers.values().take(2);
            let help = match judged.errors_of.iter().find(|&it| it != path) {
                Some(of) => format!("return the value itself, and do so in `{}` too", name(of)),
                None => "return the value itself".to_string(),
            };
            let called = judged.places.keys().filter(|it| judged.called.contains(it));
            found.extend(called.map(|at| {
                Finding {
                    lint: LINT.name,
                    at: at.clone(),
                    message: format!("`{}` never returns `Err`, and {callers} one", name(path)),
                    notes: (notes
                        .clone()
                        .map(|it| (it.clone(), "called here".to_string())))
                    .collect(),
                    help: help.clone(),
                }
            }));
        }
    }
}

impl ErrorNeverReturned {
    /// Whether a target compiles each part of the function, and each function of its name in the file.
    fn is_all_seen(&self, (name, whole): (&Location, &Location)) -> bool {
        let (Some(syntax), Some(compiled)) =
            (self.syntax.get(&whole.file), self.compiled.get(whole))
        else {
            return false;
        };
        let is_compiled = |it: Span| compiled.starts.range(it.lo..it.hi).next().is_some();
        let inside = |it: Span| it.is_within(whole.lo, whole.hi);
        let mut namesakes = syntax.namesakes.iter().filter(|it| it.contains(&name.lo));
        let is_declared = |at: u32| self.names[&name.file].contains(&at);
        // What a macro declares is where the macro is called.
        let is_seen = |&at: &u32| match syntax.macros.iter().find(|it| it.body.contains(at)) {
            Some(by) => {
                !(syntax.gated.iter()).any(|it| it.at.contains(at) || it.at.contains(name.lo))
                    && (syntax.macro_calls.iter())
                        .all(|it| it.name != by.name || is_declared(it.at.lo))
            }
            None => is_declared(at),
        };
        compiled.constants.values().all(|it| it.len() > 1)
            && (syntax.gated.iter().filter(|it| inside(it.at))).all(|it| match it.what {
                GatedCode::Import => true,
                GatedCode::Tokens => false,
                GatedCode::Module | GatedCode::Other => is_compiled(it.at),
            })
            && (syntax.macro_calls.iter()).all(|it| !inside(it.at) || is_compiled(it.at))
            && namesakes.all(|it| it.iter().all(is_seen))
    }
}
