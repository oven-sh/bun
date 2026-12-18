//! What `mordant.toml` says about a pending error, and what follows from the call graph.

use std::collections::VecDeque;

use super::value::{ERR, SOME, Val};
use crate::calls::{Edge, Reach, Step};
use crate::flow::Graph;
use crate::ir::*;
use crate::{FastMap, FastSet, Patterns, World, first_ty};

/// How many calls away from the state a function is still followed into. Thin ones do not count.
pub const NEAR: u8 = 3;
const THIN: usize = 4;

#[derive(Clone, Default, Debug, PartialEq, serde::Deserialize)]
#[serde(rename_all = "kebab-case", default, deny_unknown_fields)]
pub struct PendingError {
    /// The variants, as `Enum::Variant`, that say that the state is pending.
    pub variants: Patterns,
    /// The variants without fields that other errors have for them.
    pub converted_to: Patterns,
    /// Functions that take or clear the state.
    pub taken_by: Patterns,
    /// Functions that return `true` or `Some` when the state is pending.
    pub tested_by: Patterns,
    /// Functions that overwrite the state.
    pub raised_by: Patterns,
    /// Functions that are fine to call while the state is pending.
    pub tolerated_by: Patterns,
    /// Types that a foreign caller passes when it looks at the state itself.
    pub known_to: Patterns,
    /// Functions that return `true` for a value that can be read without running outside code.
    pub plain_tested_by: Patterns,
    /// Functions that fail only when everything is being shut down.
    pub shutdown_fails: Patterns,
    /// Functions that return `true` then or, after a `!`, `false`.
    pub shutdown_tested_by: Patterns,
    /// Functions that return the state in a wrapper that is for the runtime only.
    pub wrapper_from: Patterns,
    /// Functions that take the error out of the wrapper and, after a `!`, those that return
    /// `None` or `false` for a wrapper.
    pub wrapper_opened_by: Patterns,
    /// Functions that show their arguments after the first to outside code and, after a `!`,
    /// those that accept a wrapper, whatever they call.
    pub wrapper_hidden_from: Patterns,
}

pub struct Rules<'a> {
    pub world: &'a World,
    own: FastMap<Def, u32>,
    pub variants: FastMap<Def, u32>,
    pub takers: FastSet<Def>,
    pub tests: FastSet<Def>,
    pub reentry: FastSet<Def>,
    pub named_raisers: FastSet<Def>,
    /// With the functions that call one of them on every path.
    pub raisers: FastSet<Def>,
    pub tolerant: FastSet<Def>,
    owners: FastSet<Def>,
    pub plain_tests: FastSet<Def>,
    /// With what each returns at shutdown.
    pub shutdown_tests: FastMap<Def, bool>,
    pub wrapping: FastSet<Def>,
    /// With whether each finds something in a wrapper.
    pub opening: FastMap<Def, bool>,
    /// With whether each shows a wrapper to outside code.
    pub showing: FastMap<Def, bool>,
    pub exiting: FastSet<Def>,
    /// How many calls it takes to get to the state.
    pub far: FastMap<Def, u8>,
    pub touch: Reach,
    pub run: Reach,
    /// To outside code or to a raiser, other than at shutdown.
    pub fail: Reach,
    /// To where an error is made, through functions that can return it.
    pub tell: Reach,
}

fn variants(world: &World, patterns: &Patterns) -> FastMap<Def, u32> {
    let path = |adt: &Adt, it: &Variant| format!("{}::{}", world.path(adt.def), world.str(it.name));
    let is_named =
        |adt: &Adt, it: &Variant| it.fields.is_empty() && patterns.matches(&path(adt, it));
    let find = |adt: &Adt| {
        Some((
            adt.def,
            adt.variants.iter().position(|it| is_named(adt, it))?,
        ))
    };
    let enums = (world.adts()).filter(|it| world.def(it.def).kind == DefKind::Enum);
    enums
        .filter_map(find)
        .map(|it| (it.0, it.1 as u32))
        .collect()
}

/// `start`, and the callers by name of what is in the result that `joins` accepts.
fn with_callers(
    world: &World,
    start: FastSet<Def>,
    joins: impl Fn(Def, Def, &FastSet<Def>) -> bool,
) -> FastSet<Def> {
    let (mut queue, mut all): (Vec<Def>, _) = (start.iter().copied().collect(), start);
    while let Some(callee) = queue.pop() {
        for &(caller, edge) in world.calls().callers(callee) {
            if edge == Edge::Direct && !all.contains(&caller) && joins(caller, callee, &all) {
                all.insert(caller);
                queue.push(caller);
            }
        }
    }
    all
}

fn always_calls(world: &World, caller: Def, callee: Def) -> bool {
    world.body(caller).is_some_and(|body| {
        let graph = Graph::new(&body);
        let returns = || (body.each_block()).filter(|it| matches!(it.1.term, Term::Return));
        let mut calls = body.calls().filter(|it| it.1.resolved() == Some(callee));
        calls.any(|call| returns().all(|it| graph.dominates(call.0, it.0)))
    })
}

fn exiting(world: &World) -> FastSet<Def> {
    let never_returns = |it: &Func| *world.ty(it.output) == TyKind::Never;
    let is_exit = |it: &&Func| {
        let symbol = it.symbol.map_or("", |it| world.str(it));
        never_returns(it) && matches!(symbol, "exit" | "_exit" | "quick_exit" | "ExitProcess")
    };
    let exits = world.funcs().filter(is_exit).map(|it| it.def);
    let exits = exits.chain(world.find("std::process::exit").iter().copied());
    let ends = |it| world.func(it).is_some_and(never_returns);
    with_callers(world, exits.collect(), |it, _, exits| {
        let mut callees = world.calls().callees(it).iter();
        ends(it) && callees.all(|it| !ends(it.0) || exits.contains(&it.0))
    })
}

impl<'a> Rules<'a> {
    pub fn new(world: &'a World, config: &PendingError, reentry: &Patterns) -> Rules<'a> {
        let (calls, c) = (world.calls(), config);
        let signed = [
            &c.shutdown_tested_by,
            &c.wrapper_opened_by,
            &c.wrapper_hidden_from,
        ];
        let [a, b, d] = signed.map(Patterns::negated);
        let plain = [
            &c.taken_by,
            &c.tested_by,
            &c.raised_by,
            &c.tolerated_by,
            &c.known_to,
        ];
        let more = [
            &c.plain_tested_by,
            &c.shutdown_fails,
            &c.wrapper_from,
            reentry,
        ];
        let never = reentry.negated();
        let all = [&plain[..], &more, &[&never], &signed, &[&a, &b, &d]].concat();
        let mut found = all.iter().map(|it| it.find(world));
        let mut next = || found.next().unwrap_or_default();
        let [takers, tests, raisers, mut tolerant, mut owners] = [(); 5].map(|()| next());
        let [plain_tests, shutdown_fails, wrapping, mut reentry, never] = [(); 5].map(|()| next());
        let signed = [(); 3].map(|()| next());
        let [shutdown_tests, opening, showing] = signed.map(|yes| -> FastMap<Def, bool> {
            let yes = yes.into_iter().map(|it| (it, true));
            yes.chain(next().into_iter().map(|it| (it, false)))
                .collect()
        });
        tolerant.extend(never.iter().chain(calls.counts()));
        reentry.retain(|it| !tolerant.contains(it) && !takers.contains(it));
        let owner = |&it: &Def| Some(world.as_adt(world.func(it)?.self_ty?)?.0);
        owners.extend(takers.iter().filter_map(owner));
        let named_raisers = raisers.clone();
        let raisers = with_callers(world, raisers, |a, b, _| always_calls(world, a, b));
        let follows = |it: &Step| it.edge != Edge::Value && !tolerant.contains(&it.from);
        let is_sure = |it: &Step| it.returns && it.edge != Edge::Virtual;
        let fails = |it: &Step| is_sure(it) && follows(it) && !shutdown_fails.contains(&it.from);
        let touched = takers.iter().chain(&tests).chain(&reentry).chain(&raisers);
        let touched: Vec<Def> = touched.chain(shutdown_tests.keys()).copied().collect();
        let own = variants(world, &c.variants);
        let mut rules = Rules {
            world,
            variants: (variants(world, &c.converted_to).into_iter())
                .chain(own.clone())
                .collect(),
            own,
            touch: calls.reach(touched.iter().copied(), follows),
            run: calls.reach(reentry.iter().copied(), follows),
            fail: calls.reach(
                reentry.difference(&shutdown_fails).chain(&raisers).copied(),
                fails,
            ),
            tell: calls.reach([], follows),
            exiting: exiting(world),
            far: touched.iter().map(|&it| (it, 0)).collect(),
            takers,
            tests,
            reentry,
            raisers,
            named_raisers,
            tolerant,
            owners,
            plain_tests,
            shutdown_tests,
            wrapping,
            opening,
            showing,
        };
        let passes_on = |it: &Func| {
            it.parent.is_some()
                || world.flags(it.output).has(TyFlags::GENERIC)
                || rules.failure(it.output).is_some()
        };
        let goals = rules
            .reentry
            .iter()
            .chain(&rules.raisers)
            .chain(&rules.tests);
        rules.tell = calls.reach(goals.copied(), |it| {
            it.edge != Edge::Value
                && !shutdown_fails.contains(&it.from)
                && world.func(it.from).is_none_or(passes_on)
        });
        rules.measure(touched.into_iter().map(|it| (it, 0)).collect());
        rules
    }

    fn measure(&mut self, mut queue: VecDeque<(Def, u8)>) {
        while let Some((callee, far)) = queue.pop_front() {
            for &(caller, edge) in self.world.calls().callers(callee) {
                if edge == Edge::Value || self.far.contains_key(&caller) {
                    continue;
                }
                let is_open = !self.tolerant.contains(&caller);
                let new = if is_open {
                    far + self.cost(caller)
                } else {
                    u8::MAX
                };
                self.far.insert(caller, new);
                if new == far {
                    queue.push_front((caller, new));
                } else if new <= NEAR {
                    queue.push_back((caller, new));
                }
            }
        }
        self.far.retain(|_, it| *it <= NEAR);
    }

    pub fn cost(&self, def: Def) -> u8 {
        let callees = self.world.calls().callees(def).iter();
        let mut callees = callees.filter(|it| it.1 == Edge::Direct && self.world.is_member(it.0));
        callees.nth(THIN).is_some().into()
    }

    pub fn build(&self, adt: Def, variant: u32, fields: Vec<Val>) -> Val {
        match self.variants.get(&adt) {
            Some(&it) if it == variant => Val::Proof(adt, variant),
            _ => Val::Adt(self.world.is_member(adt).then_some(adt), variant, fields),
        }
    }

    pub fn is_owner(&self, ty: Ty) -> bool {
        let is_named = |it| (self.world.as_adt(it)).is_some_and(|it| self.owners.contains(&it.0));
        self.world.mentions(ty, &is_named)
    }

    /// Where the state is pending, what keeps it exists.
    pub fn is_optional_owner(&self, ty: Ty) -> bool {
        self.world.adt_path(ty) == "core::option::Option" && self.is_owner(ty)
    }

    pub fn returns_error(&self, def: Def) -> bool {
        let output = self.world.func(def).map(|it| it.output);
        output.is_some_and(|it| self.failure_in(it, &self.own, 1).is_some())
    }

    /// The value of the type that says that the state is pending.
    pub fn failure(&self, ty: Ty) -> Option<Val> {
        self.failure_in(ty, &self.variants, 3)
    }

    fn failure_in(&self, ty: Ty, variants: &FastMap<Def, u32>, depth: u32) -> Option<Val> {
        let (def, args) = self.world.as_adt(ty)?;
        if let Some(&variant) = variants.get(&def) {
            return Some(Val::Proof(def, variant));
        }
        let inside = |ty| self.failure_in(ty, variants, depth.checked_sub(1)?);
        match self.world.path(def) {
            "core::result::Result" => Some(inside(first_ty(args.get(1..)?)?)?.wrap(ERR)),
            "core::option::Option" => Some(inside(first_ty(args)?)?.wrap(SOME)),
            _ => (0..)
                .zip(&self.world.adt(def)?.variants)
                .find_map(|(n, variant)| {
                    let fields = variant.fields.iter();
                    let fields = fields.map(|it| inside(it.ty).unwrap_or_default());
                    Some(Val::Adt(Some(def), n, fields.collect())).filter(Val::has_proof)
                }),
        }
    }
}
