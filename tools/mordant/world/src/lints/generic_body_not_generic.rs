use crate::calls::{Edge, Instance, is_fn_trait};
use crate::copies::{Copies, Size, in_loops, params, size};
use crate::ir::*;
use crate::{FastMap, FastSet, Finding, Lint, Location, Pass, Patterns, World};
use std::cell::RefCell;
use std::collections::BTreeSet;

/// A generic function whose instances repeat much code that is the same in all of them. The cost
/// is the size of that code times the copies after the first, over all crates. It has to be
/// `copied-code-min-statements` (default 1000) statements of MIR. There are two shapes:
///
/// - The function does nothing with a type parameter but call it or its trait's methods, through
///   a reference, and hand it on. With `&dyn` in its place there is one body. What it hands the
///   parameter to counts as well. Stays quiet if any of them may call it in a loop.
/// - A part of the body, with one way in and at most two ways out, names no parameter. It can be
///   a function of its own. Stays quiet on a part that is inside a loop, and if the function
///   reads a number parameter: what that folds away is not known.
///
/// A short body or part is not worth a call, and `#[inline(always)]` asks for the copies.
pub const LINT: Lint = Lint {
    name: "generic_body_not_generic",
    group: "duplication",
    summary: "a generic fn whose instances repeat much code that does not depend on the parameters",
};

const MIN_BODY: u32 = 40;
/// For a body that calls a closure in one place only.
const MIN_COPY: Size = 50;
const MAX_HANDED_ON: usize = 200;

/// What calls the closures that it is given for each item.
const LOOPS: [&str; 6] = [
    "core::iter::",
    "slice::",
    "alloc::vec::",
    "alloc::collections::",
    "std::collections::",
    "hashbrown::",
];

struct Shape {
    def: Def,
    /// The parameters that `dyn` can stand in for.
    erasable: Vec<usize>,
    /// The places that call a closure, each of which can get a copy of it.
    calls: usize,
    /// The largest part that names no parameter: its blocks, size and start.
    part: Option<(FastSet<Block>, u32, Span)>,
}

fn is_param(world: &World, ty: Ty, name: Sym) -> bool {
    *world.ty(world.peel_refs(ty)) == TyKind::Param(name)
}

fn names_param(world: &World, ty: Ty, name: Sym) -> bool {
    world.mentions(ty, &|it| match world.ty(it) {
        TyKind::FnDef(_, args) => {
            let is_named = |arg: &Arg| matches!(*arg, Arg::Ty(ty) if names_param(world, ty, name));
            args.iter().any(is_named)
        }
        TyKind::FnPtr(inputs, output) => {
            (inputs.iter().chain([output])).any(|&it| names_param(world, it, name))
        }
        // Its arguments are not recorded, and all `dyn` types of a trait share their flags.
        TyKind::Dyn(of) => {
            of.is_some_and(|it| params(world, it).len() > 1)
                || world.flags(it).has(TyFlags::GENERIC)
        }
        kind => *kind == TyKind::Param(name),
    })
}

/// Whether a `dyn` value has the method.
fn is_dispatchable(world: &World, method: Def, of_trait: Def) -> bool {
    let this = params(world, of_trait).first();
    let is_plain = |func: &Func| {
        let mut rest = func.inputs.iter().skip(1).chain([&func.output]);
        let receiver = func.inputs.first().map(|&it| world.ty(it));
        matches!(receiver, Some(TyKind::Ref(..)))
            && !rest.any(|&ty| this.is_some_and(|&this| names_param(world, ty, this)))
    };
    !(world.def(method).flags | world.def(of_trait).flags).has(DefFlags::NO_DYN)
        && params(world, method).len() == params(world, of_trait).len()
        && world.func(method).is_none_or(is_plain)
}

fn is_erasable(world: &World, func: &Func, body: &Body, name: Sym) -> bool {
    func.inputs.iter().any(|&it| is_param(world, it, name))
        && !names_param(world, func.output, name)
        && suits_dyn(world, func.def, body, name, &Asked::default())
}

type Asked = RefCell<FastSet<(Def, Sym)>>;

/// Whether `dyn` can do all that the body of `def`, its closures and its callees do with the
/// parameter.
fn suits_dyn(world: &World, def: Def, body: &Body, name: Sym, asked: &Asked) -> bool {
    if !asked.borrow_mut().insert((def, name)) {
        return true;
    }
    if asked.borrow().len() > MAX_HANDED_ON {
        return false;
    }
    let bounds = world.generics(def).map_or(&[][..], |it| &it.bounds);
    let is_bounded =
        |args: &[Arg]| crate::first_ty(args).is_some_and(|it| is_param(world, it, name));
    let mut traits = bounds.iter().filter(|it| is_bounded(&it.1));
    let is_callable = traits.any(|it| is_fn_trait(world.path(it.0)));
    let is_held_well = |ty: Ty| match *world.ty(ty) {
        TyKind::Param(it) if it == name => is_callable,
        TyKind::Closure(it, ..) => (world.func(it).filter(|it| it.parent == Some(def)))
            .and_then(|it| world.body(it.def))
            .is_none_or(|body| suits_dyn(world, it, &body, name, asked)),
        TyKind::Ref(_, to) if matches!(*world.ty(to), TyKind::Closure(it, ..) if it == def) => true,
        _ => is_param(world, ty, name) || !names_param(world, ty, name),
    };
    let is_used_well = |data: &BlockData| {
        let Term::Call {
            callee: Callee::Fn { def, args, .. },
            args: given,
            ..
        } = &data.term
        else {
            return true;
        };
        let parent = world.generics(*def).and_then(|it| it.parent);
        let is_named = |it: &Arg| matches!(*it, Arg::Ty(ty) if names_param(world, ty, name));
        let is_value = |it| names_param(world, world.operand_ty(body, it), name);
        match parent.filter(|&it| world.def(it).kind == DefKind::Trait && is_bounded(args)) {
            Some(it) if is_fn_trait(world.path(it)) => true,
            Some(it) => is_dispatchable(world, *def, it) && !given.iter().skip(1).any(is_value),
            None if !args.iter().any(is_named) => true,
            None => {
                let is_it = |ty| *world.ty(ty) == TyKind::Param(name);
                // A reference to a `dyn` closure is a closure that any callee can take.
                let is_moved = given.iter().any(|it| is_it(world.operand_ty(body, it)));
                let is_handed_well = |(at, arg): (usize, &Arg)| match *arg {
                    Arg::Ty(ty) if is_it(ty) && !is_moved => {
                        match world.body(*def).zip(params(world, *def).get(at)) {
                            Some((inner, &it)) => suits_dyn(world, *def, &inner, it, asked),
                            None => is_callable,
                        }
                    }
                    Arg::Ty(ty) => is_held_well(ty),
                    _ => true,
                };
                given.iter().any(is_value) && args.iter().enumerate().all(is_handed_well)
            }
        }
    };
    let is_named = |it: &Arg| matches!(*it, Arg::Ty(ty) if names_param(world, ty, name));
    let reads_it = |it: &Const| it.item.is_some() && it.args.iter().any(is_named);
    let tys = BTreeSet::from_iter(body.locals.iter().map(|it| it.ty));
    tys.into_iter().all(&is_held_well)
        && body.blocks.iter().all(is_used_well)
        && !(body.operands().into_iter().filter_map(Operand::constant)).any(reads_it)
}

/// The parameters that the body may call again and again: in a loop of its own, or of a function
/// from outside that it hands them to. What is `FnOnce` alone runs once, and `write_fmt` goes
/// through `dyn` as it is.
fn called_in_loops(world: &World, func: &Func, body: &Body) -> Vec<usize> {
    let (names, in_loop) = (params(world, func.def), in_loops(body));
    let bounds = world.generics(func.def).map_or(&[][..], |it| &it.bounds);
    let runs_once = |name| {
        let is_bounded = |ty| *world.ty(ty) == TyKind::Param(name);
        let traits = bounds
            .iter()
            .filter(|it| crate::first_ty(&it.1).is_some_and(is_bounded));
        let traits: Vec<&str> = traits.map(|it| world.name(it.0)).collect();
        traits.contains(&"FnOnce") && !traits.contains(&"FnMut")
    };
    let is_repeated = |name| {
        body.each_block().any(|(block, data)| match &data.term {
            Term::Call {
                callee: Callee::Fn { def, args, .. },
                ..
            } => {
                let path = world.path(*def);
                let may_loop = LOOPS.iter().any(|it| path.starts_with(it));
                let is_given =
                    |it: &Arg| matches!(*it, Arg::Ty(ty) if names_param(world, ty, name));
                (in_loop[block as usize] || may_loop)
                    && world.name(*def) != "write_fmt"
                    && args.iter().any(is_given)
            }
            _ => false,
        })
    };
    let names = names.iter().enumerate();
    let names = names.filter(|it| !runs_once(*it.1) && is_repeated(*it.1));
    names.map(|it| it.0).collect()
}

fn names_no_param(world: &World, body: &Body, data: &BlockData) -> bool {
    let is_plain = |ty| !world.flags(ty).has(TyFlags::GENERIC);
    let place = |it: &Place| is_plain(body.locals[it.local as usize].ty);
    let args = |all: &[Arg]| {
        (all.iter()).all(|it| match *it {
            Arg::Ty(ty) => is_plain(ty),
            arg => matches!(arg, Arg::Const(_)),
        })
    };
    let operand = |it: &&Operand| match it {
        Operand::Const(it) => match it.value {
            Value::Param(_) => false,
            Value::Promoted(at) => body.promoted.get(at as usize).is_some_and(|inner| {
                (inner.blocks.iter()).all(|it| names_no_param(world, inner, it))
            }),
            _ => is_plain(it.ty) && args(&it.args),
        },
        Operand::Copy(it) | Operand::Move(it) => place(it),
    };
    let stmt = |it: &Stmt| match &it.kind {
        StmtKind::StorageDead(_) => true,
        StmtKind::Assign(to, value) => {
            place(to) && value.place().is_none_or(place) && value.operands().iter().all(operand)
        }
        StmtKind::SetDiscriminant(to, _) => place(to),
        kind => kind.operands().iter().all(operand),
    };
    data.stmts.iter().all(stmt)
        && data.term.operands().iter().all(operand)
        && match &data.term {
            Term::Call { callee, dest, .. } => {
                place(dest) && !matches!(callee, Callee::Fn { args: given, .. } if !args(given))
            }
            Term::Drop { place: it, .. } => place(it),
            _ => true,
        }
}

fn largest_part(
    world: &World,
    debug_only: &Patterns,
    body: &Body,
    in_loop: &[bool],
) -> Option<(FastSet<Block>, u32, Span)> {
    let is_plain: Vec<bool> = (body.blocks.iter())
        .map(|it| names_no_param(world, body, it))
        .collect();
    let plain = body.each_block().filter(|it| is_plain[it.0 as usize]);
    let folds = |it: &Const| {
        matches!(
            (&it.value, world.ty(it.ty)),
            (Value::Param(_), TyKind::Int(..))
        )
    };
    if (body.operands().into_iter().filter_map(Operand::constant)).any(folds) {
        return None;
    }
    if plain
        .clone()
        .map(|it| size(world, debug_only, it.1))
        .sum::<u32>()
        < MIN_BODY
    {
        return None;
    }
    let mut before = vec![Vec::new(); body.blocks.len()];
    for (block, data) in body.each_block() {
        (data.term.successors().iter()).for_each(|&it| before[it as usize].push(block));
    }
    let after = |block| body.block(block).term.successors();
    let starts = |&(block, _): &(Block, &BlockData)| {
        let before = &before[block as usize];
        !in_loop[block as usize] && !matches!(before[..], [only] if is_plain[only as usize])
    };
    let mut found = FastSet::<Block>::default();
    let parts = plain.filter(starts).filter_map(|(start, data)| {
        if found.contains(&start) {
            return None;
        }
        let (mut inside, mut queue) = (FastSet::from_iter([start]), vec![start]);
        while let Some(block) = queue.pop() {
            let next = after(block).into_iter().filter(|&it| is_plain[it as usize]);
            queue.extend(next.filter(|&it| inside.insert(it)));
        }
        let is_entered = |inside: &FastSet<Block>, block: Block| {
            block != start && before[block as usize].iter().any(|it| !inside.contains(it))
        };
        queue.extend(&inside);
        while let Some(block) = queue.pop() {
            if is_entered(&inside, block) && inside.remove(&block) {
                queue.extend(after(block));
            }
        }
        let exits = inside.iter().flat_map(|&it| after(it));
        let exits: FastSet<Block> = exits.filter(|it| !inside.contains(it)).collect();
        let total = inside
            .iter()
            .map(|&it| size(world, debug_only, body.block(it)))
            .sum();
        let at = data.stmts.first().map_or(data.span, |it| it.span);
        (exits.len() <= 2 && total >= MIN_BODY).then_some(())?;
        found.extend(&inside);
        Some((inside, total, at))
    });
    parts.max_by_key(|it| it.1)
}

fn shape(world: &World, debug_only: &Patterns, func: &Func, body: &Body) -> Option<Shape> {
    let (info, names) = (world.def(func.def), params(world, func.def));
    let is_judged = matches!(info.kind, DefKind::Fn | DefKind::Method)
        && !(info.flags).has(DefFlags::DERIVED | DefFlags::INCLUDED | DefFlags::INLINE_ALWAYS)
        && info.span.expn == Expn::default()
        && world.calls().instances(func.def).len() > 1
        && body
            .blocks
            .iter()
            .map(|it| size(world, debug_only, it))
            .sum::<u32>()
            >= MIN_BODY;
    is_judged.then_some(())?;
    let in_loop = in_loops(body);
    let parent = world.generics(func.def).and_then(|it| it.parent);
    let inherited = parent.map_or(0, |it| params(world, it).len());
    let owns_signature = func.implements.is_none()
        && func.declared_by.is_none()
        && !info.flags.has(DefFlags::EXPORTED);
    let own = (names.iter().enumerate().skip(inherited)).filter(|_| owns_signature);
    let erasable = own.filter(|it| is_erasable(world, func, body, *it.1));
    let calls_closure = |it: &&BlockData| match &it.term {
        Term::Call { callee, .. } => callee.named().is_some_and(|it| is_fn_trait(world.path(it))),
        _ => false,
    };
    Some(Shape {
        def: func.def,
        erasable: erasable.map(|it| it.0).collect(),
        calls: body.blocks.iter().filter(calls_closure).count(),
        part: largest_part(world, debug_only, body, &in_loop),
    })
}

struct Cx<'a> {
    world: &'a World,
    copies: Copies<'a>,
    called_in_loops: FastMap<Def, Vec<usize>>,
}

impl Cx<'_> {
    /// `from`, and the instances that are compiled because it hands them its argument at `param`.
    /// `None` if one of them may call it in a loop, or if they are too many to tell.
    fn handed_on(&self, from: Instance, param: usize) -> Option<Vec<Instance>> {
        let calls = self.world.calls();
        let given = calls.args(from).get(param)?;
        let is_given = |ty, _: &TyKind| *given == Arg::Ty(ty);
        let takes = |it: &Arg| matches!(*it, Arg::Ty(ty) if self.copies.mentions(ty, &is_given));
        let (mut found, mut queue) = (vec![from], vec![from]);
        while let Some(instance) = queue.pop() {
            (found.len() < MAX_HANDED_ON).then_some(())?;
            let in_loops = self.called_in_loops.get(&calls.def_of(instance));
            let mut in_loops = in_loops.into_iter().flatten();
            if in_loops.any(|&it| calls.args(instance).get(it).is_some_and(takes)) {
                return None;
            }
            for (step, to) in calls.steps(instance) {
                let is_new = step.edge != Edge::Pointer && !found.contains(&to);
                if is_new && calls.args(to).iter().any(takes) {
                    found.push(to);
                    queue.push(to);
                }
            }
        }
        Some(found)
    }

    /// The copies of a closure that a generic caller writes are that caller's cost.
    fn keep_one_for_each_closure(&self, alike: &mut Vec<Instance>, erased: &[usize]) {
        let calls = self.world.calls();
        let written = |arg: &Arg| match *arg {
            Arg::Ty(ty) => match calls.ty(self.world, ty) {
                TyKind::FnDef(def, _) | TyKind::Closure(def, ..) => Ok(*def),
                _ => Err(*arg),
            },
            arg => Err(arg),
        };
        let mut seen = FastSet::default();
        alike.retain(|&it| {
            let given = erased.iter().filter_map(|&param| calls.args(it).get(param));
            seen.insert(given.map(written).collect::<Vec<_>>())
        });
    }

    fn repeated_for(&self, alike: &[Instance], erased: &[usize]) -> Size {
        let calls = self.world.calls();
        let of = |&it| {
            erased
                .iter()
                .filter_map(move |&param| self.handed_on(it, param))
        };
        let all = alike.iter().flat_map(of).flatten();
        let mut all: Vec<(Def, Instance)> = all.map(|it| (calls.def_of(it), it)).collect();
        all.sort_unstable();
        all.dedup();
        let of_one = all.chunk_by(|a, b| a.0 == b.0).map(|same| {
            let instances = same.iter().take(alike.len()).map(|it| it.1);
            let def = same.first().map_or(Def::default(), |it| it.0);
            (self.copies).repeated(def, &instances.collect::<Vec<_>>(), |_| true)
        });
        of_one.sum()
    }
}

pub struct GenericBodyNotGeneric<'a> {
    pub min: Size,
    pub debug_only: &'a Patterns,
    /// The functions that an earlier target has reported.
    pub known: BTreeSet<Location>,
}

impl GenericBodyNotGeneric<'_> {
    fn judge(&self, cx: &Cx<'_>, shape: &Shape) -> Option<Finding> {
        let (world, copies) = (cx.world, &cx.copies);
        let (def, name) = (shape.def, world.name(shape.def));
        let instances = copies.instances(def);
        let caller = world.calls().callers(def).iter().filter(|it| it.0 != def);
        let caller = caller.map(|it| world.location(world.def(it.0).span)).min();
        let caller = caller.map(|it| (it, "one of its callers".to_string()));
        let finding = |what: String, part: Option<Span>, help: String| Finding {
            lint: LINT.name,
            at: world.location(world.def(def).span),
            message: format!("`{name}` is compiled {} times, and {what}", instances.len()),
            notes: (part.map(|it| (world.location(it), "the part starts here".to_string())))
                .into_iter()
                .chain(caller.clone())
                .collect(),
            help,
        };
        let is_rare =
            |&param: &usize| (instances.iter()).all(|&it| cx.handed_on(it, param).is_some());
        let erased: Vec<usize> = shape.erasable.iter().copied().filter(is_rare).collect();
        let mut alike = copies.alike(def, |it| erased.contains(&it));
        (alike.iter_mut()).for_each(|it| cx.keep_one_for_each_closure(it, &erased));
        let whole: Size = alike.iter().map(|it| cx.repeated_for(it, &erased)).sum();
        let more: Size = alike
            .iter()
            .map(|it| it.len().saturating_sub(1) as Size)
            .sum();
        if whole >= self.min && (whole >= MIN_COPY * more || shape.calls > 1) {
            let names = erased.iter().filter_map(|&it| params(world, def).get(it));
            let names = names.filter_map(|&it| world.str(it).split('#').next());
            let names = names.map(|it| format!("`{it}`")).collect::<Vec<_>>();
            let names = names.join(" and ");
            let what = format!(
                "that repeats {whole} statements (as MIR) for {names}, which it only calls or hands on"
            );
            let help = format!(
                "take `&dyn` or `&mut dyn` in place of {names}, or move the code around its calls to functions without it"
            );
            return Some(finding(what, None, help));
        }
        let (blocks, size, start) = shape.part.as_ref()?;
        let repeated = copies.repeated(def, &instances, |it| blocks.contains(&it));
        let what = format!(
            "that repeats {repeated} statements (as MIR) for a part of {size} that names no parameter"
        );
        let help = "move the part to a function without parameters that is not inlined".to_string();
        (repeated >= self.min).then(|| finding(what, Some(*start), help))
    }
}

impl Pass for GenericBodyNotGeneric<'_> {
    fn check(&mut self, world: &World, found: &mut Vec<Finding>) {
        let called = world.each_body(|it, body| (it.def, called_in_loops(world, it, body)));
        let cx = Cx {
            world,
            copies: Copies::new(world, self.debug_only),
            called_in_loops: called.into_iter().filter(|it| !it.1.is_empty()).collect(),
        };
        let shapes = world.each_body(|func, body| shape(world, self.debug_only, func, body));
        let shapes: Vec<Shape> = shapes.into_iter().flatten().collect();
        let judged = crate::parallel(&shapes, |it| self.judge(&cx, it));
        let judged = judged.into_iter().flatten();
        found.extend(judged.filter(|it| self.known.insert(it.at.clone())));
    }
}
