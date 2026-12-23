use crate::flow::{Graph, Origin, Origins};
use crate::ir::*;
use crate::{FastSet, Finding, Lint, Pass, World, first_ty, parallel};

/// A failure takes the way of a success, and nothing looks at what went wrong.
///
/// - `Err(_)` shares its arm with `Ok(None)` in a function that returns the same error type, and
///   the arm can go on without an `Err`.
/// - A variant such as `Err` or `Failed` shares its arm with another variant, while another
///   method of the same type reads what it carries. Quiet if the arm closes, kills or aborts.
/// - The `Success` or `Ok` variant of an error code is the argument of `Option::unwrap_or`, or of
///   a function without branches that makes an error.
/// - A `static` keeps an `Err` that a call of the operating system can cause.
pub const LINT: Lint = Lint {
    name: "failure_as_success",
    group: "errors",
    summary: "a failure takes the way of a success",
};

const FAILURES: &[&str] = &["err", "error", "failed", "failure", "rejected"];
const GIVES_UP: &[&str] = &[
    "abort",
    "cancel",
    "close",
    "fail",
    "kill",
    "panic",
    "terminate",
];

pub struct FailureAsSuccess;

fn is_named(world: &World, variant: &Variant, names: &[&str]) -> bool {
    (names.iter()).any(|it| world.str(variant.name).eq_ignore_ascii_case(it))
}

fn is_failure(world: &World, variant: &Variant) -> bool {
    variant.fields.len() == 1 && is_named(world, variant, FAILURES)
}

pub(super) fn error_of(world: &World, ty: Ty) -> Option<Ty> {
    let (def, args) = world.as_adt(ty)?;
    first_ty(args.get(1..)?).filter(|_| world.path(def) == "core::result::Result")
}

struct Look<'a> {
    world: &'a World,
    /// The types that functions fail with.
    errors: &'a FastSet<Def>,
    func: &'a Func,
    body: &'a Body,
    origins: Origins<'a>,
}

impl Look<'_> {
    fn finding(&self, block: Block, message: String, help: &str) -> Finding {
        Finding {
            lint: LINT.name,
            at: self.world.location(self.body.block(block).span),
            message,
            notes: Vec::new(),
            help: help.into(),
        }
    }

    /// The last block of a chain of at most eight.
    fn last(&self, start: Block, next: impl Fn(&BlockData) -> Option<Block>) -> Block {
        let chain = std::iter::successors(Some(start), |&it| next(self.body.block(it)));
        chain.take(8).last().unwrap_or(start)
    }

    fn landing(&self, block: Block) -> Block {
        let is_empty = |it: &Stmt| matches!(it.kind, StmtKind::StorageDead(_));
        self.last(block, |it| match it.term {
            Term::Goto(to, _) if it.stmts.iter().all(is_empty) => Some(to),
            _ => None,
        })
    }

    /// The place whose variant the block tests, with where each listed discriminant leads.
    fn tested(&self, block: Block) -> Option<(&Place, impl Fn(u128) -> Option<Block>)> {
        let data = self.body.block(block);
        match (&data.stmts.last()?.kind, &data.term) {
            (StmtKind::Assign(to, Rvalue::Discriminant(place)), Term::Switch { on, arms, .. })
                if on.place() == Some(to) =>
            {
                let arm = |discr| Some(self.landing(arms.iter().find(|it| it.0 == discr)?.1));
                Some((place, arm))
            }
            _ => None,
        }
    }

    /// Whether the arm is `to`, or starts with a guard that leads there.
    fn falls_to(&self, arm: Block, to: Block) -> bool {
        let guard = self.last(arm, |it| match it.term {
            Term::Call { to, .. } => to,
            _ => None,
        });
        arm == to
            || matches!(&self.body.block(guard).term, Term::Switch { arms, .. }
                if guard != arm && matches!(arms[..], [(0, it)] if self.landing(it) == to))
    }

    fn goes_on_from(&self, start: Block) -> bool {
        let is_ok =
            |it: &Rvalue| matches!(it, Rvalue::Aggregate(Aggregate::Adt { variant: 0, .. }, _));
        let after =
            Graph::new(self.body).reachable_after(&[start], |it| self.returns(it, |_| true));
        let mut blocks = self.body.each_block().map(|it| it.0);
        self.returns(start, is_ok)
            || (!self.returns(start, |_| true)
                && blocks.any(|it| after[it as usize] && self.returns(it, is_ok)))
    }

    fn returns(&self, block: Block, test: impl Fn(&Rvalue) -> bool) -> bool {
        (self.body.block(block).stmts.iter()).any(|it| {
            matches!(&it.kind, StmtKind::Assign(to, it) if to.as_local() == Some(RETURN) && test(it))
        })
    }

    /// Whether a path from `start` reads what `call` returned.
    fn is_read_again(&self, call: Block, start: Block, local: Local) -> bool {
        let after = Graph::new(self.body).reachable_after(&[start], |it| it == call);
        let mut blocks = self
            .body
            .each_block()
            .filter(|it| it.0 == start || after[it.0 as usize]);
        blocks.any(|(_, data)| {
            let borrows = |it: &Stmt| matches!(&it.kind, StmtKind::Assign(_, Rvalue::Ref(_, it)) if it.local == local);
            let operands = data.stmts.iter().flat_map(|it| it.kind.operands());
            let mut operands = operands.chain(data.term.operands());
            data.stmts.iter().any(borrows) || operands.any(|it| it.place().is_some_and(|it| it.local == local))
        })
    }

    /// Where another method of the type reads what the variant carries.
    fn read_by_sibling(&self, of: Def, variant: u32) -> Option<Span> {
        let world = self.world;
        let owner = |it: &Func| Some(world.as_adt(it.self_ty?)?.0);
        let is_sibling = |it: &&Func| owner(it) == owner(self.func) && it.def != self.func.def;
        owner(self.func)?;
        let mut bodies = (world.funcs().filter(is_sibling)).filter_map(|it| world.body(it.def));
        bodies.find_map(|body| {
            let reads = |place: &Place| {
                matches!(place.proj[..], [Proj::Downcast(it), Proj::Field(..)] if it == variant)
                    && world
                        .as_adt(body.locals[place.local as usize].ty)
                        .map(|it| it.0)
                        == Some(of)
            };
            let mut stmts = body.blocks.iter().flat_map(|it| &it.stmts);
            let is_read =
                |it: &&Stmt| (it.kind.operands().iter()).any(|it| it.place().is_some_and(reads));
            Some(stmts.find(is_read)?.span)
        })
    }

    fn shared_arm(&self, block: Block) -> Option<Finding> {
        let (world, (place, arm)) = (self.world, self.tested(block)?);
        let Origin::Call(call, ..) = self.origins.of(place.as_local()?) else {
            return None;
        };
        let (ty, help) = (
            world.place_ty(self.body, place),
            "give the failure an arm of its own",
        );
        if let Some(error) = error_of(world, ty) {
            let ((inner, inner_arm), failed) = (self.tested(arm(0)?)?, arm(1)?);
            let message = "an `Err` of this call is treated like `Ok(None)`, although the function returns that error type";
            return (world.adt_path(world.place_ty(self.body, inner)) == "core::option::Option"
                && inner_arm(0) == Some(failed)
                && error_of(world, self.func.output) == Some(error)
                && self.goes_on_from(failed)
                && !self.is_read_again(call.block, failed, place.local))
            .then(|| self.finding(call.block, message.into(), help));
        }
        let adt = world.adt(world.as_adt(ty)?.0)?;
        let (n, failure) = (0..)
            .zip(&adt.variants)
            .find(|it| is_failure(world, it.1))?;
        let failed = arm(failure.discr)?;
        let is_twin = |it: &&Variant| {
            !is_named(world, it, FAILURES)
                && arm(it.discr).is_some_and(|it| self.falls_to(it, failed))
        };
        let twin = world.str(adt.variants.iter().find(is_twin)?.name);
        if let Term::Call { callee, .. } = &self.body.block(failed).term
            && (GIVES_UP.iter()).any(|it| {
                callee
                    .named()
                    .is_some_and(|f| world.name(f).starts_with(it))
            })
        {
            return None;
        }
        if self.is_read_again(call.block, failed, place.local) {
            return None;
        }
        let name = world.str(failure.name);
        let message = format!(
            "`{name}` from this call is treated like `{twin}`, and what it carries is not read"
        );
        let mut finding = self.finding(call.block, message, help);
        let read = world.location(self.read_by_sibling(adt.def, n)?);
        finding.notes.push((read, "this method reads it".into()));
        Some(finding)
    }

    fn is_error(&self, ty: Ty) -> bool {
        (self.world.as_adt(ty)).is_some_and(|it| self.errors.contains(&it.0))
    }

    /// The variant of an error code that means that there is no error.
    fn success(&self, operand: &Operand) -> Option<&str> {
        let world = self.world;
        let (def, variant) = match self.origins.of(operand.as_local()?) {
            Origin::Value(_, Rvalue::Aggregate(Aggregate::Adt { def, variant, .. }, _)) => {
                (def, variant)
            }
            _ => return None,
        };
        let variant = world.adt(*def)?.variants.get(*variant as usize)?;
        (self.errors.contains(def) && is_named(world, variant, &["success", "ok"]))
            .then(|| world.str(variant.name))
    }

    fn call(
        &self,
        (block, callee, args, dest): (Block, &Callee, &[Operand], &Place),
    ) -> Option<Finding> {
        let (world, named) = (self.world, callee.named()?);
        let ty = world.place_ty(self.body, dest);
        let origin = |it: &Operand| it.as_local().map(|it| self.origins.of(it));
        if let Some(name) = args.iter().find_map(|it| self.success(it)) {
            let is_member = |it: &Callee| it.named().is_some_and(|it| world.is_member(it));
            let is_lookup = matches!(origin(args.first()?), Some(Origin::Call(_, it, [_, ..])) if is_member(it));
            let message = match world.path(named) {
                "core::option::Option::unwrap_or" if is_lookup => {
                    format!("a `None` becomes the error code `{name}`")
                }
                _ if world.is_member(named)
                    && args.iter().all(|it| world.operand_ty(self.body, it) != ty)
                    && self.is_error(ty)
                    && is_straight(world, named) =>
                {
                    format!("this makes an error whose code is `{name}`")
                }
                _ => return None,
            };
            return Some(self.finding(block, message, "use a code that is an error"));
        }
        let cell = self.origins.pointee(args.first()?)?;
        let Origin::Value(_, Rvalue::Use(Operand::Const(cell))) = self.origins.of(cell.local)
        else {
            return None;
        };
        let TyKind::Closure(init, ..) = *world.ty(world.operand_ty(self.body, args.get(1)?)) else {
            return None;
        };
        let message = "this keeps an `Err` like a result, so a failed attempt is never made again";
        (world.name(named) == "get_or_init"
            && matches!(cell.value.peel_refs(), Value::Static(_))
            && error_of(world, world.peel_refs(ty)).is_some()
            && can_fail(world, init)
            && asks_system(world, init))
        .then(|| self.finding(block, message.into(), "keep only the `Ok` value"))
    }
}

fn is_straight(world: &World, def: Def) -> bool {
    let is_switch = |it: &BlockData| matches!(it.term, Term::Switch { .. });
    world
        .body(def)
        .is_some_and(|it| !it.blocks.iter().any(is_switch))
}

/// Whether the function returns anything but an `Ok` that it writes.
pub(super) fn can_fail(world: &World, def: Def) -> bool {
    world.body(def).is_some_and(|body| {
        let is_other = |it: &Stmt| {
            matches!(&it.kind, StmtKind::Assign(to, it) if to.local == RETURN
            && !matches!(it, Rvalue::Aggregate(Aggregate::Adt { variant: 0, .. }, _)))
        };
        body.calls().any(|it| it.3.local == RETURN)
            || body.blocks.iter().flat_map(|it| &it.stmts).any(is_other)
    })
}

fn asks_system(world: &World, start: Def) -> bool {
    const MODULES: &[&str] = &[
        "std::fs::",
        "std::env::",
        "std::net::",
        "std::process::",
        "std::thread::",
    ];
    let is_system = |it| {
        world.def(it).flags.has(DefFlags::FOREIGN)
            || (MODULES.iter()).any(|start| world.path(it).starts_with(start))
    };
    let (mut queue, mut seen) = (vec![start], FastSet::default());
    while let Some(next) = queue.pop().filter(|&it| !is_system(it)) {
        let callees = world.calls().callees(next).iter().map(|it| it.0);
        queue.extend(callees.filter(|&it| seen.insert(it)));
        if queue.is_empty() {
            return false;
        }
    }
    true
}

impl Pass for FailureAsSuccess {
    fn check(&mut self, world: &World, found: &mut Vec<Finding>) {
        let errors = world.funcs().filter_map(|it| error_of(world, it.output));
        let errors: &FastSet<Def> = &errors.filter_map(|it| Some(world.as_adt(it)?.0)).collect();
        let has = |ty, test: &dyn Fn(&Variant) -> bool| {
            let adt = world.as_adt(ty).and_then(|it| world.adt(it.0));
            adt.is_some_and(|it| world.is_member(it.def) && it.variants.iter().any(test))
        };
        let is_code = |&it: &Ty| has(it, &|it| is_named(world, it, &["success", "ok"]));
        let matters = |it: &&Func| {
            let ok = error_of(world, it.output).and(world.first_arg(it.output));
            ok.is_some_and(|it| world.adt_path(it) == "core::option::Option")
                || has(it.output, &|it| is_failure(world, it))
                || (it.inputs.iter().chain(&world.first_arg(it.output))).any(is_code)
        };
        let inits = world.defs().filter(|&it| world.name(it) == "get_or_init");
        let callees = world.funcs().filter(matters).map(|it| it.def).chain(inits);
        let callers = callees.flat_map(|it| world.calls().callers(it));
        let mut callers: Vec<Def> = callers.map(|it| it.0).collect();
        callers.sort_unstable();
        callers.dedup();
        let each = parallel(&callers, |&def| {
            let (func, body) = (world.func(def)?, &world.body(def)?);
            let origins = Origins::new(world, body);
            let look = Look {
                world,
                errors,
                func,
                body,
                origins,
            };
            let arms = body.each_block().filter_map(|it| look.shared_arm(it.0));
            let all = arms.chain(body.calls().filter_map(|it| look.call(it)));
            (!world.def(def).flags.has(DefFlags::DERIVED)).then(|| all.collect::<Vec<_>>())
        });
        found.extend(each.into_iter().flatten().flatten());
    }
}
