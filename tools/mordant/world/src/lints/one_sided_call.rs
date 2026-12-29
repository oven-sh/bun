use std::hash::{BuildHasher, BuildHasherDefault, DefaultHasher};

use super::siblings::Code;
use crate::exprs::Expr;
use crate::ir::*;
use crate::{FastMap, Finding, Lint, Location, World};

/// Fires on a call that `cfg` keeps for some targets only, where another target compiles the same
/// function, has nothing in the place of the call, and has a working version of the callee: a
/// method of the same name on the type that the receiver has there, or a method of `self` that
/// nothing calls there. The step was left out when the other target could not take it yet.
///
/// Quiet when either target has more code of its own in the function, and when the callee does
/// nothing on the other target. Needs the facts of two targets.
pub const LINT: Lint = Lint {
    name: "one_sided_call",
    group: "duplication",
    summary: "a step that one target takes and another skips, though it has the function for it",
};

/// A path, which is the same for every target.
type Key = u64;

type Range = (u32, u32);

fn key(path: &str) -> Key {
    BuildHasherDefault::<DefaultHasher>::default().hash_one(path)
}

/// The type, and the name with the number of parameters.
fn method(world: &World, func: &Func) -> (Key, Key) {
    let (owner, name) = world.path(func.def).rsplit_once("::").unwrap_or_default();
    (key(owner), key(name) ^ func.inputs.len() as Key)
}

/// Without the pointers and the generic wrappers around it.
fn core_type(world: &World, ty: Ty) -> Option<Key> {
    let ty = world.peel_pointers(ty);
    match world.first_arg(ty) {
        Some(it) if world.as_adt(world.peel_pointers(it)).is_some() => core_type(world, it),
        _ => (world.as_adt(ty).filter(|it| world.is_member(it.0))).map(|it| key(world.path(it.0))),
    }
}

fn is_unit(world: &World, ty: Ty) -> bool {
    matches!(world.ty(ty), TyKind::Tuple(it) if it.is_empty())
}

struct Step {
    at: Range,
    /// The test of a `bool` that leads straight to the call.
    guard: Option<Range>,
    callee: (Key, Key),
    /// The function or the field that the receiver comes from and its type, unless it is `self`.
    from: Option<(Key, Key)>,
}

#[derive(Default)]
pub struct Sites {
    /// Of the calls, the branches and the stores.
    at: Vec<Range>,
    steps: Vec<Step>,
    works: bool,
}

pub struct Target {
    name: String,
    /// By the file and the start of the function.
    functions: FastMap<String, FastMap<u32, Sites>>,
    /// What a function returns or a field holds.
    types: FastMap<Key, Key>,
    /// The methods that do something, and whether they are called.
    works: FastMap<(Key, Key), (Location, bool)>,
}

impl Code<'_> {
    pub fn sites(&self) -> Sites {
        let mut sites = Sites::default();
        let returns = !is_unit(self.world, self.body.locals[RETURN as usize].ty);
        for (block, data) in self.body.each_block() {
            let stores = |it: &&Stmt| matches!(&it.kind, StmtKind::Assign(to, _) if to.is_indirect() || returns && to.local == RETURN);
            let stores = data.stmts.iter().filter(stores);
            sites.works |= stores.clone().next().is_some();
            sites.at.extend(stores.map(|it| (it.span.lo, it.span.hi)));
            if matches!(data.term, Term::Call { .. } | Term::Switch { .. }) {
                sites.at.push((data.span.lo, data.span.hi));
            }
            if let Term::Call {
                callee,
                args,
                to: Some(_),
                ..
            } = &data.term
                && data.span.expn == Expn::default()
            {
                sites.works = true;
                sites.steps.extend(self.step(block, callee, args.first()));
            }
        }
        sites.at.sort_unstable();
        sites.at.dedup();
        sites
    }

    fn step(&self, block: Block, callee: &Callee, receiver: Option<&Operand>) -> Option<Step> {
        let (world, span) = (self.world, self.body.block(block).span);
        let callee = (world.func(callee.resolved()?))
            .filter(|it| it.self_ty.is_some() && is_unit(world, it.output))?;
        let from = match self.exprs.deep(receiver?).peel_casts() {
            Expr::Call(def, ..) => Some((key(world.path(*def)), world.func(*def)?.output)),
            it => match world.fields_in(self.body, it.place()?).last() {
                Some(&(_, id)) => Some((key(&world.field_path(id)), world.field(id)?.ty)),
                None => (it.place()?.local == 1).then_some(None)?,
            },
        };
        let starts_call = |&it: &Block| {
            let end = self.body.block(it).span;
            span.lo <= end.lo && end.hi <= span.hi
        };
        let guard = (self.branches.iter()).find(|it| it.to.iter().any(starts_call));
        Some(Step {
            at: (span.lo, span.hi),
            guard: guard.map(|it| (it.span.lo, it.span.hi)),
            callee: method(world, callee),
            from: match from {
                Some((from, ty)) => Some((from, core_type(world, ty)?)),
                None => None,
            },
        })
    }
}

impl Target {
    pub fn new(world: &World, all: Vec<(&Func, Sites)>) -> Target {
        let mut works = FastMap::default();
        let mut files: FastMap<Sym, FastMap<u32, Sites>> = FastMap::default();
        for (func, sites) in all {
            if sites.works && func.self_ty.is_some() && is_unit(world, func.output) {
                let is_called = !world.callers_are_known(func.def)
                    || !world.may_call().callers(func.def).is_empty();
                let at = world.location(world.def(func.def).span);
                works.insert(method(world, func), (at, is_called));
            }
            (files.entry(func.span.file).or_default()).insert(func.span.lo, sites);
        }
        let fields = (world.adts().flat_map(|it| world.fields_of(it.def)))
            .filter_map(|it| Some((core_type(world, it.1.ty)?, key(&world.field_path(it.0)))));
        let outputs = (world.funcs().filter(|it| it.inputs.len() < 2))
            .filter_map(|it| Some((core_type(world, it.output)?, key(world.path(it.def)))));
        Target {
            name: world.target.clone(),
            functions: (files.into_iter().map(|it| (world.str(it.0).into(), it.1))).collect(),
            types: fields.chain(outputs).map(|it| (it.1, it.0)).collect(),
            works,
        }
    }

    pub fn function(&self, file: &str, start: u32) -> Option<&Sites> {
        self.functions.get(file)?.get(&start)
    }
}

pub fn check(targets: &[Target], found: &mut Vec<Finding>) {
    let pairs = (targets.iter()).flat_map(|with| targets.iter().map(move |it| (with, it)));
    for (with, without) in pairs.filter(|it| it.0.name != it.1.name) {
        let functions = (with.functions.iter()).flat_map(|it| it.1.iter().map(move |f| (it.0, f)));
        for (file, (&start, function)) in functions.filter(|it| !it.1.1.steps.is_empty()) {
            let Some(other) = without.function(file, start) else {
                continue;
            };
            let extra = || (function.at.iter()).filter(|it| other.at.binary_search(it).is_err());
            if other.at == function.at || extra().count() + other.at.len() != function.at.len() {
                continue;
            }
            for step in (function.steps.iter()).filter(|it| extra().any(|&at| at == it.at)) {
                let (lo, hi) = step.at;
                let mut around = extra().filter(|it| it.0 < lo || hi < it.1);
                let twin = match step.from {
                    Some((from, ty)) => (without.types.get(&from))
                        .filter(|&&it| it != ty && around.all(|&it| Some(it) == step.guard))
                        .and_then(|&it| without.works.get(&(it, step.callee.1))),
                    None => (without.works.get(&step.callee))
                        .filter(|it| !it.1 && around.next().is_none()),
                };
                if let Some((twin, _)) = twin {
                    let (target, file) = (&without.name, file.clone());
                    found.push(Finding {
                        lint: LINT.name,
                        at: Location { file, lo, hi },
                        message: format!("this call is left out on {target}, which has no call, branch or store in its place"),
                        notes: vec![(twin.clone(), format!("the method on {target}"))],
                        help: "make the call on every target".into(),
                    });
                }
            }
        }
    }
}
