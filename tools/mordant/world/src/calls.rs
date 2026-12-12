//! Which function can run which.

use crate::ir::*;
use crate::{FastMap, FastSet, World};

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum Edge {
    /// The types decide the callee. A call of an `extern` declaration leads to the workspace's
    /// definition of it too.
    Direct,
    /// To an implementation of the workspace's trait method that `dyn` or generic code calls.
    Virtual,
    /// To a closure or a function that the body hands on as a value.
    Value,
    /// To a `Drop::drop` that dropping a value can run.
    Drop,
    /// To a method that a function outside the workspace can call on what it is given.
    Hook,
}

#[derive(Default)]
pub struct Calls {
    callees: FastMap<Def, Vec<(Def, Edge)>>,
    callers: FastMap<Def, Vec<(Def, Edge)>>,
    /// The bodies that call a function pointer, or a closure of a type that they do not know.
    indirect: FastSet<Def>,
    drops: Vec<Vec<Def>>,
    hooks: Vec<Vec<Def>>,
}

impl Calls {
    pub(crate) fn new(world: &World) -> Calls {
        let mut calls = Calls::default();
        let mut of_adt = FastMap::default();
        let mut methods: FastMap<Def, Vec<Def>> = FastMap::default();
        for func in world.funcs() {
            if let Some(item) = func.implements.filter(|&it| !world.is_member(it))
                && world.path(item) != "core::ops::drop::Drop::drop"
                && let Some((of, _)) = func
                    .self_ty
                    .and_then(|it| world.as_adt(world.peel_refs(it)))
            {
                methods.entry(of).or_default().push(func.def);
            }
        }
        for ty in world.tys() {
            let drops = calls.drop_glue(world, ty, &mut of_adt);
            calls.drops.push(drops);
            let hooks = calls.find_hooks(world, ty, &methods);
            calls.hooks.push(hooks);
        }
        let edges = world.each_body(|func, body| {
            let (mut edges, mut is_indirect) = (Vec::new(), false);
            calls.scan(world, body, &mut edges, &mut is_indirect);
            edges.sort_unstable();
            edges.dedup();
            (func.def, edges, is_indirect)
        });
        for (from, edges, is_indirect) in edges {
            for &(to, edge) in &edges {
                calls.callers.entry(to).or_default().push((from, edge));
            }
            calls.callees.insert(from, edges);
            if is_indirect {
                calls.indirect.insert(from);
            }
        }
        calls
    }

    fn scan(&self, world: &World, body: &Body, out: &mut Vec<(Def, Edge)>, indirect: &mut bool) {
        for data in &body.blocks {
            for stmt in &data.stmts {
                if let StmtKind::Assign(_, Rvalue::Aggregate(Aggregate::Closure(def), _)) =
                    stmt.kind
                {
                    out.push((def, Edge::Value));
                }
            }
            match &data.term {
                Term::Drop { place, .. } => {
                    let ty = world.place_ty(body, place);
                    *indirect |= world.hides_code(ty);
                    out.extend(self.drops(ty).iter().map(|&it| (it, Edge::Drop)));
                }
                Term::Call { callee, args, .. } => {
                    let targets = world.targets(callee);
                    *indirect |= world.is_indirect(callee);
                    out.extend(targets);
                    if callee.resolved().is_some_and(|it| !world.is_member(it)) {
                        for ty in args.iter().map(|it| world.operand_ty(body, it)) {
                            *indirect |= world.hides_code(ty);
                            out.extend(self.hooks(ty).iter().map(|&it| (it, Edge::Hook)));
                        }
                    }
                }
                _ => {}
            }
        }
        for constant in body.operands().into_iter().filter_map(Operand::constant) {
            constant.value.walk(&mut |value| match value {
                Value::Fn(def) | Value::Static(def) => out.push((*def, Edge::Value)),
                _ => {}
            });
            out.extend(constant.item.map(|it| (it, Edge::Value)));
        }
        (body.promoted.iter()).for_each(|it| self.scan(world, it, out, indirect));
    }

    /// The types before `ty`, which include what it is made of, are done.
    fn drop_glue(&self, world: &World, ty: Ty, of_adt: &mut FastMap<Def, Vec<Def>>) -> Vec<Def> {
        let flags = world.flags(ty);
        if !flags.has(TyFlags::NEEDS_DROP | TyFlags::GENERIC) {
            return Vec::new();
        }
        let mut all: Vec<Def> = match world.ty(ty) {
            TyKind::Adt(def, args) if !never_drops(world.path(*def)) => {
                let held = args.iter().filter_map(|arg| match arg {
                    Arg::Ty(it) => Some(self.drops(*it)),
                    _ => None,
                });
                let own = (of_adt.entry(*def)).or_insert_with(|| declared_drops(world, *def));
                held.flatten().chain(own.iter()).copied().collect()
            }
            TyKind::Tuple(items) | TyKind::Closure(_, items) => {
                let held = items.iter().flat_map(|&it| self.drops(it));
                held.copied().collect()
            }
            TyKind::Array(item, _) | TyKind::Slice(item) => self.drops(*item).to_vec(),
            _ => Vec::new(),
        };
        all.sort_unstable();
        all.dedup();
        all
    }

    fn find_hooks(&self, world: &World, ty: Ty, methods: &FastMap<Def, Vec<Def>>) -> Vec<Def> {
        let mut all: Vec<Def> = match world.ty(ty) {
            TyKind::Ref(Mutability::Not, to) | TyKind::Ptr(Mutability::Not, to) => {
                let is_drop = |it: &Def| world.name(*it) == "drop";
                let hooks = self.hooks(*to).iter().filter(|it| !is_drop(it));
                hooks.copied().collect()
            }
            TyKind::Ref(_, it) | TyKind::Ptr(_, it) | TyKind::Array(it, _) | TyKind::Slice(it) => {
                self.hooks(*it).to_vec()
            }
            TyKind::Adt(def, args) => {
                let held = args.iter().filter_map(|arg| match arg {
                    Arg::Ty(it) => Some(self.hooks(*it)),
                    _ => None,
                });
                let own = methods.get(def).into_iter().flatten();
                (held.flatten().chain(own).chain(self.drops(ty)).copied()).collect()
            }
            TyKind::Tuple(items) => {
                let held = items.iter().flat_map(|&it| self.hooks(it));
                held.copied().collect()
            }
            _ => Vec::new(),
        };
        all.sort_unstable();
        all.dedup();
        all
    }

    /// The workspace's functions that other crates can run when they get a value of the type.
    pub fn hooks(&self, ty: Ty) -> &[Def] {
        &self.hooks[ty.0 as usize]
    }

    /// The workspace's `Drop::drop` functions that dropping a value of the type can run.
    pub fn drops(&self, ty: Ty) -> &[Def] {
        &self.drops[ty.0 as usize]
    }

    pub fn callees(&self, from: Def) -> &[(Def, Edge)] {
        self.callees.get(&from).map_or(&[], Vec::as_slice)
    }

    pub fn callers(&self, to: Def) -> &[(Def, Edge)] {
        self.callers.get(&to).map_or(&[], Vec::as_slice)
    }

    pub fn calls_indirectly(&self, from: Def) -> bool {
        self.indirect.contains(&from)
    }

    /// The functions that can get to one of `goals`, each with the next step on a shortest way.
    /// A goal's next step is itself. `follows` is given the caller, the callee and the edge.
    pub fn reaching(
        &self,
        goals: impl IntoIterator<Item = Def>,
        follows: impl Fn(Def, Def, Edge) -> bool,
    ) -> FastMap<Def, Def> {
        let mut queue: std::collections::VecDeque<Def> = goals.into_iter().collect();
        let mut next: FastMap<Def, Def> = queue.iter().map(|&it| (it, it)).collect();
        while let Some(to) = queue.pop_front() {
            for &(from, edge) in self.callers(to) {
                if !next.contains_key(&from) && follows(from, to, edge) {
                    next.insert(from, to);
                    queue.push_back(from);
                }
            }
        }
        next
    }
}

fn never_drops(path: &str) -> bool {
    matches!(
        path,
        "core::mem::manually_drop::ManuallyDrop"
            | "core::mem::maybe_uninit::MaybeUninit"
            | "core::marker::PhantomData"
            | "core::ptr::non_null::NonNull"
            | "alloc::rc::Weak"
            | "alloc::sync::Weak"
    )
}

/// What dropping the type runs whatever its parameters are.
fn declared_drops(world: &World, start: Def) -> Vec<Def> {
    let (mut found, mut seen, mut queue) = (Vec::new(), FastSet::default(), vec![start]);
    while let Some(def) = queue.pop() {
        let Some(adt) = world.adt(def).filter(|_| seen.insert(def)) else {
            continue;
        };
        found.extend(adt.drop);
        let mut tys: Vec<Ty> = (adt.variants.iter().flat_map(|it| &it.fields))
            .map(|it| it.ty)
            .collect();
        while let Some(ty) = tys.pop() {
            if !world.flags(ty).has(TyFlags::NEEDS_DROP | TyFlags::GENERIC) {
                continue;
            }
            match world.ty(ty) {
                TyKind::Adt(def, args) if !never_drops(world.path(*def)) => {
                    queue.push(*def);
                    tys.extend(args.iter().filter_map(|arg| match arg {
                        Arg::Ty(it) => Some(*it),
                        _ => None,
                    }));
                }
                TyKind::Tuple(items) => tys.extend(items),
                TyKind::Array(item, _) | TyKind::Slice(item) => tys.push(*item),
                _ => {}
            }
        }
    }
    found
}

impl World {
    /// The functions that a call can enter, as far as they are known.
    pub fn targets(&self, callee: &Callee) -> Vec<(Def, Edge)> {
        match *callee {
            Callee::Pointer(_) => Vec::new(),
            Callee::Fn {
                resolved: Some(to), ..
            } => [Some(to), self.linked(to)]
                .into_iter()
                .flatten()
                .map(|it| (it, Edge::Direct))
                .collect(),
            Callee::Fn { def, .. } if self.is_member(def) => (self.implementors(def).iter())
                .chain([&def])
                .map(|&it| (it, Edge::Virtual))
                .collect(),
            Callee::Fn { def, .. } => vec![(def, Edge::Direct)],
        }
    }

    pub fn is_indirect(&self, callee: &Callee) -> bool {
        match callee {
            Callee::Pointer(_) => true,
            Callee::Fn { def, resolved, .. } => resolved.is_none() && !self.is_member(*def),
        }
    }

    /// Whether the type does not say which code comes with a value.
    pub fn hides_code(&self, ty: Ty) -> bool {
        self.mentions(ty, &|it| {
            matches!(
                self.ty(it),
                TyKind::FnPtr(..) | TyKind::Dyn(_) | TyKind::Param(_) | TyKind::Alias(..)
            )
        })
    }

    /// Whether every call of the function is a call by name in the workspace's Rust code.
    pub fn callers_are_known(&self, def: Def) -> bool {
        let info = self.def(def);
        let outside = DefFlags::EXPORTED | DefFlags::EXTERN_ABI | DefFlags::FOREIGN;
        matches!(info.kind, DefKind::Fn | DefKind::Method)
            && !info.flags.has(outside)
            && self.func(def).is_some_and(|it| it.implements.is_none())
            && !(self.calls().callers(def).iter()).any(|it| it.1 == Edge::Value)
    }
}
