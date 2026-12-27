use super::siblings::{Code, Facts};
use crate::exprs::{Expr, Exprs};
use crate::flow::Origin;
use crate::ir::*;
use crate::{FastMap, FastSet, Finding, Lint, World};

/// Fires on an arm of a `match` that panics, where the function that was called returns the
/// variant depending on a text or on how an operation went, which the caller does not control.
///
/// Quiet when the callee only decodes the state of its arguments, which the caller may know, when
/// an earlier test may rule the variant out, and in `debug_assert!`.
pub const LINT: Lint = Lint {
    name: "unhandled_variant",
    group: "enums",
    summary: "a match that panics on a variant that the called function returns",
};

/// What can flow into a local.
#[derive(Default, Clone)]
pub struct Flow {
    built: Vec<(Def, u32, Span)>,
    calls: Vec<Def>,
}

/// Whether the arguments of the function, apart from texts, decide the value.
fn is_up_to_caller(world: &World, exprs: &Exprs<'_>, value: &Expr, depth: u32) -> bool {
    let ty = |local: Local| exprs.body.locals[local as usize].ty;
    let is_text = |ty| {
        matches!(
            world.ty(world.peel_refs(ty)),
            TyKind::Slice(_) | TyKind::Str
        )
    };
    let is_outcome = |it| it == ty(RETURN) || world.adt_path(it) == "core::result::Result";
    let places = value.places();
    let is_given = |it: &&Place| match exprs.origins.of(it.local) {
        Origin::Arg => !is_text(ty(it.local)),
        Origin::Call(_, _, args) if args.len() < 2 || !is_outcome(ty(it.local)) => {
            (args.iter()).any(|it| is_up_to_caller(world, exprs, &exprs.deep(it), depth + 1))
        }
        _ => false,
    };
    depth > 6 || places.is_empty() || places.iter().any(is_given)
}

fn flows(code: &Code<'_>, skips: impl Fn(Block) -> bool) -> Vec<Flow> {
    let (world, body) = (code.world, code.body);
    let stores: Vec<(Local, Block, Span)> = (body.each_block())
        .flat_map(|(block, data)| data.stmts.iter().map(move |it| (block, it)))
        .filter_map(|(block, it)| match &it.kind {
            StmtKind::Assign(to, Rvalue::Use(_)) => Some((to.as_local()?, block, it.span)),
            _ => None,
        })
        .filter(|it| matches!(code.exprs.origins.of(it.0), Origin::Many))
        .collect();
    let is_overwritten = |local, block, at: Span| {
        (stores.iter())
            .any(|it| it.0 == local && it.2.lo > at.lo && code.graph().dominates(block, it.1))
    };
    let (mut of, mut copies) = (vec![Flow::default(); body.locals.len()], Vec::new());
    for (block, data) in body.each_block().filter(|it| !skips(it.0)) {
        for stmt in &data.stmts {
            let StmtKind::Assign(to, value) = &stmt.kind else {
                continue;
            };
            let built = &mut of[to.local as usize].built;
            match value {
                _ if to.is_indirect() || is_overwritten(to.local, block, stmt.span) => continue,
                Rvalue::Aggregate(Aggregate::Adt { def, variant, .. }, _)
                    if world.is_member(*def) =>
                {
                    built.push((*def, *variant, stmt.span));
                    continue;
                }
                Rvalue::Use(_) | Rvalue::Aggregate(..) => {}
                _ => continue,
            }
            for item in value.operands() {
                match item {
                    Operand::Const(it) => it.value.walk(&mut |it| {
                        if let Value::Adt(def, variant, _) = it {
                            built.push((*def, *variant, stmt.span));
                        }
                    }),
                    Operand::Copy(it) | Operand::Move(it) if !it.is_indirect() => {
                        copies.push((it.local, to.local));
                    }
                    _ => {}
                }
            }
        }
        if let Term::Call {
            callee, args, dest, ..
        } = &data.term
            && let (Some(def), false) = (callee.resolved(), dest.is_indirect())
        {
            let function = |it| match world.ty(world.operand_ty(body, it)) {
                TyKind::FnDef(def, _) => Some(*def),
                _ => None,
            };
            let calls = &mut of[dest.local as usize].calls;
            match world.name(def) {
                _ if world.is_member(def) => calls.push(def),
                "map" | "map_or" => calls.extend(args.iter().filter_map(function)),
                "branch" | "from_residual" | "unwrap" | "expect" | "unwrap_or" => {
                    let from = args.iter().filter_map(Operand::as_local);
                    copies.extend(from.map(|it| (it, dest.local)));
                }
                _ => {}
            }
        }
    }
    // What was looked at may have been sorted out.
    let looked_at = matches(world, &code.exprs);
    copies.retain(|it| !looked_at.iter().any(|test| test.place.local == it.0));
    for _ in 0..6 {
        for &(from, to) in &copies {
            let (from, to) = (of[from as usize].clone(), &mut of[to as usize]);
            let built = from.built.into_iter().filter(|it| !to.built.contains(it));
            let calls = from.calls.into_iter().filter(|it| !to.calls.contains(it));
            let (built, calls): (Vec<_>, Vec<_>) = (built.collect(), calls.collect());
            to.built.extend(built);
            to.calls.extend(calls);
        }
    }
    of
}

struct Match {
    adt: Def,
    place: Place,
    block: Block,
    /// Where each variant leads.
    to: Vec<Block>,
    named: usize,
}

/// `match`, `if let`, `==` and `!=` on the enums of the workspace.
fn matches(world: &World, exprs: &Exprs<'_>) -> Vec<Match> {
    let each = |(block, data): (Block, &BlockData)| {
        let Term::Switch {
            on,
            arms,
            otherwise,
        } = &data.term
        else {
            return None;
        };
        let (place, arms, rest) = match (exprs.of(on), &**arms) {
            (Expr::Discriminant(place), arms) => (place, arms.to_vec(), *otherwise),
            (Expr::Call(def, _, sides), &[(0, no)]) if matches!(world.name(def), "eq" | "ne") => {
                let (adt, variant) = match sides.get(1)?.peel_casts() {
                    Expr::Build(it, _) => (*it)?,
                    Expr::Const(it) => match it.value.peel_refs() {
                        Value::Adt(def, variant, _) => (*def, *variant),
                        _ => return None,
                    },
                    _ => return None,
                };
                let discr = world.adt(adt)?.variants.get(variant as usize)?.discr;
                let place = sides.first()?.peel_casts().place()?.clone();
                match world.name(def) {
                    "eq" => (place, vec![(discr, *otherwise)], no),
                    _ => (place, vec![(discr, no)], *otherwise),
                }
            }
            _ => return None,
        };
        let adt = world.as_adt(world.place_ty(exprs.body, &place))?.0;
        let arm = |it: &Variant| {
            let to = arms.iter().find(|arm| arm.0 == it.discr);
            past_matches(exprs.body, to.map_or(rest, |it| it.1))
        };
        world.is_member(adt).then_some(Match {
            adt,
            place,
            block,
            to: world.adt(adt)?.variants.iter().map(arm).collect(),
            named: arms.len(),
        })
    };
    exprs.body.each_block().filter_map(each).collect()
}

/// `matches!` stores its answer, and the next block branches on it.
fn past_matches(body: &Body, block: Block) -> Block {
    let data = body.block(block);
    if let ([stmt], Term::Goto(next, _)) = (&*data.stmts, &data.term)
        && let StmtKind::Assign(to, Rvalue::Use(answer)) = &stmt.kind
        && let Term::Switch {
            on,
            arms,
            otherwise,
        } = &body.block(*next).term
        && let (Some(answer), true) = (answer.bits(), on.place() == Some(to))
    {
        return (arms.iter().find(|it| it.0 == answer)).map_or(*otherwise, |it| it.1);
    }
    block
}

/// The panic that the block leads to without another choice.
fn panics(world: &World, body: &Body, mut block: Block) -> Option<Span> {
    for _ in 0..24 {
        let data = body.block(block);
        match (&data.term, &*data.term.successors()) {
            (
                Term::Call {
                    callee, to: None, ..
                },
                _,
            ) => {
                let path = world.path(callee.named()?);
                return path.contains("::panic").then_some(data.span);
            }
            (_, [next]) => block = *next,
            _ => break,
        }
    }
    None
}

/// The arm for a variant panics, and the value comes from one of these calls.
pub struct Arm {
    adt: Def,
    variant: u32,
    at: Span,
    calls: Vec<Def>,
}

impl Code<'_> {
    /// What the function returns whatever its caller does.
    pub fn returns(&self, func: &Func) -> Option<Flow> {
        let (world, body) = (self.world, self.body);
        let is_enum = |it| matches!(world.as_adt(it), Some((def, _)) if world.is_member(def) && world.def(def).kind == DefKind::Enum);
        let is_called = matches!(world.def(func.def).kind, DefKind::Fn | DefKind::Method);
        (is_called && world.mentions(func.output, &is_enum)).then_some(())?;
        let (graph, mut is_chosen) = (self.graph(), vec![false; body.blocks.len()]);
        for (block, data) in body.each_block() {
            if let Term::Switch { on, .. } = &data.term
                && is_up_to_caller(world, &self.exprs, &self.exprs.deep(on), 0)
            {
                let after = graph.reachable_after(&[block], |_| false);
                for &arm in &graph.successors[block as usize] {
                    let after_arm = graph.reachable_after(&[arm], |it| it == block);
                    for (n, it) in is_chosen.iter_mut().enumerate() {
                        *it |= after[n] && !after_arm[n] && n != arm as usize;
                    }
                }
            }
        }
        flows(self, |it| is_chosen[it as usize]).into_iter().next()
    }

    pub fn panicking_arms(&self) -> Vec<Arm> {
        let (world, body) = (self.world, self.body);
        let (all, mut found) = (matches(world, &self.exprs), Vec::new());
        let of_locals = std::cell::OnceCell::new();
        let is_open = |it: &&Match| match self.exprs.origins.of(it.place.local) {
            _ if it.named < 2 || it.place.is_indirect() => false,
            Origin::Call(_, _, args) => {
                (args.iter()).any(|it| !matches!(self.exprs.deep(it).peel_casts(), Expr::Const(_)))
            }
            origin => !matches!(origin, Origin::Many),
        };
        // A predicate was asked about the value, or what it is made from was compared.
        let is_vetted = |it: &Match| {
            let given = match self.exprs.origins.of(it.place.local) {
                Origin::Call(_, _, args) => args.iter().map(|it| self.exprs.of(it)).collect(),
                _ => Vec::new(),
            };
            let is_given =
                |local| (given.iter().flat_map(Expr::places)).any(|it| it.local == local);
            self.branches.iter().any(|test| {
                let Expr::Call(def, ..) = test.on else {
                    return false;
                };
                let compares = matches!(world.name(def), "eq" | "ne");
                let is_about = |at: &&Place| match at.local == it.place.local {
                    true => !compares,
                    false => compares && is_given(at.local),
                };
                test.on.places().iter().any(is_about)
                    && self.graph().dominates(test.block, it.block)
            })
        };
        for it in all.iter().filter(is_open) {
            for (variant, &arm) in (0..).zip(&it.to) {
                let rules_out = |test: &Match| {
                    let leaves = |&to: &Block| {
                        let after = self.graph().reachable_after(&[to], |it| it == test.block);
                        to != it.block && !after[it.block as usize]
                    };
                    test.block != it.block
                        && test.place == it.place
                        && self.graph().dominates(test.block, it.block)
                        && test.to.get(variant as usize).is_some_and(leaves)
                };
                if let Some(at) = panics(world, body, arm)
                    && !world.in_macro(at, &["debug_assert"])
                    && !all.iter().any(rules_out)
                    && !is_vetted(it)
                {
                    let flows = of_locals.get_or_init(|| flows(self, |_| false));
                    found.push(Arm {
                        adt: it.adt,
                        variant,
                        at,
                        calls: flows[it.place.local as usize].calls.clone(),
                    });
                }
            }
        }
        found
    }
}

pub fn check(world: &World, all: &[Box<Facts<'_>>]) -> Vec<Finding> {
    let returns = (all.iter()).filter_map(|it| Some((it.func.def, it.returns.as_ref()?)));
    let returns: FastMap<Def, &Flow> = returns.collect();
    let each = |(arm, &call): (&Arm, &Def)| {
        let (mut seen, mut queue) = (FastSet::default(), vec![call]);
        let built = loop {
            let next = queue.pop()?;
            // With the type in two places, as in `Result<E, E>`, it is not known which is meant.
            let places = std::cell::Cell::new(0);
            world.mentions(world.func(next)?.output, &|it| {
                places.set(
                    places.get() + usize::from(world.as_adt(it).is_some_and(|it| it.0 == arm.adt)),
                );
                false
            });
            if let Some(flow) =
                (returns.get(&next)).filter(|_| places.get() == 1 && seen.insert(next))
            {
                queue.extend(&flow.calls);
                let is_it = |it: &&(Def, u32, Span)| (it.0, it.1) == (arm.adt, arm.variant);
                if let Some(it) = flow.built.iter().find(is_it) {
                    break it.2;
                }
            }
        };
        let variant = world.adt(arm.adt)?.variants.get(arm.variant as usize)?;
        let (call, adt, variant) = (
            world.name(call),
            world.name(arm.adt),
            world.str(variant.name),
        );
        Some(Finding {
            lint: LINT.name,
            at: world.location(arm.at),
            message: format!("`{call}` has a way to return `{adt}::{variant}`, which panics here"),
            notes: vec![(world.location(built), "it is made here".into())],
            help: "handle the variant".into(),
        })
    };
    let calls = (all.iter().flat_map(|it| &it.arms))
        .flat_map(|arm| arm.calls.iter().map(move |call| (arm, call)));
    calls.filter_map(each).collect()
}
