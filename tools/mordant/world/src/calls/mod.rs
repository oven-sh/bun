//! Which function can run which. The graph has a node for each instance of a generic function,
//! so what a caller gets to through one depends on the types that it passes.
//! Inline assembly, specialization and `Fn` impls that are written by hand are not followed.

mod build;
mod consts;
mod reach;
mod sites;
mod types;
mod unseen;
mod values;

use std::hash::BuildHasher;

use crate::ir::*;
use crate::{FastMap, FastSet, FieldId, Patterns, World};
use build::Builder;
pub use reach::Reach;
pub(crate) use sites::is_fn_trait;
use sites::{Action, Carriers, Cell, Site, Sites};
pub(crate) use types::{parts, tys_in};
pub(crate) use unseen::borrows;
use values::Value;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum Edge {
    /// The types decide the callee. A call of an `extern` declaration leads to the workspace's
    /// definition of it too.
    Direct,
    /// To an implementation of the trait method that `dyn` or generic code calls.
    Virtual,
    /// To a closure or a function that the body names as a value, which does not run it.
    Value,
    /// To a `Drop::drop` that dropping a value can run.
    Drop,
    /// To a function whose pointer gets to the call.
    Pointer,
    /// To a closure, a function or a trait method that runs during the call, and whose parameters
    /// are not the arguments of the call.
    Callback,
    /// To a method that a function outside the workspace can call on what it is given. Only
    /// [`World::may_call`] has these.
    Hook,
}

/// What the workspace says about foreign code.
#[derive(Clone, Default)]
pub struct Foreign {
    pub runners: Patterns,
    pub calls: Vec<ForeignCall>,
}

#[derive(Clone, Default, Debug, PartialEq, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ForeignCall {
    pub from: Patterns,
    pub to: Patterns,
}

/// An item with the arguments that it is compiled for.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub struct Instance(u32);

/// One instance runs another. The release of the last `Rc` or `Arc` is a step to that type, and
/// from there to what it drops.
#[derive(Clone, Copy, Debug)]
pub struct Step {
    pub from: Def,
    pub to: Def,
    pub edge: Edge,
    /// The block of `from` that does it.
    pub block: Block,
    /// Whether `from` can return after the block.
    pub returns: bool,
    /// Whether it can return something else than an `Err`.
    pub succeeds: bool,
    /// Whether all that follows the block is a call that does not return, such as a panic.
    pub is_doomed: bool,
    /// Whether `to` is what a caller passed in. That caller has a step of its own to it.
    pub is_passed_in: bool,
}

#[derive(Clone, Copy)]
struct Link {
    other: u32,
    block: Block,
    edge: Edge,
    returns: bool,
    succeeds: bool,
    is_doomed: bool,
    is_passed_in: bool,
}

struct Node {
    /// What dropping a type runs has a node without one.
    item: Option<Def>,
    /// In the order of the blocks.
    out: Vec<Link>,
    into: Vec<Link>,
}

#[derive(Default)]
pub struct Calls {
    callees: Vec<Vec<(Def, Edge)>>,
    callers: Vec<Vec<(Def, Edge)>>,
    indirect: FastSet<Def>,
    drops: Vec<Vec<Def>>,
    /// `Rc` and `Arc`.
    counts: Vec<Def>,
    nodes: Vec<Node>,
    instances: Vec<Vec<Instance>>,
    /// For a node without an item, the nodes with one that it leads to.
    glued: Vec<Vec<u32>>,
    glues_of: Vec<Vec<u32>>,
    glue_of_ty: Vec<Option<u32>>,
    /// By the hash of what a call names, the bodies and blocks that make such a call.
    by_callee: FastMap<u64, Vec<(Def, Block)>>,
    in_fields: FastMap<FieldId, Vec<Instance>>,
    given_to: FastMap<Def, Vec<Instance>>,
    /// Of each node.
    args: Vec<Box<[Arg]>>,
    filled_tys: Vec<TyKind>,
    live: FastMap<u32, Vec<bool>>,
}

fn hash_of(def: Def, args: &[Arg]) -> u64 {
    std::hash::BuildHasherDefault::<crate::FastHasher>::default().hash_one((def, args))
}

fn sorted<T: Ord>(items: impl Iterator<Item = T>) -> Vec<T> {
    let mut items: Vec<T> = items.collect();
    items.sort_unstable();
    items.dedup();
    items
}

impl Calls {
    pub(crate) fn new(world: &World) -> Calls {
        let carriers = Carriers::new(world);
        let mut sites: Vec<Option<Sites>> = world.defs().map(|_| None).collect();
        let scan = |it: &Func, body: &Body| (it.def, Sites::new(world, &carriers, it.def, body));
        for (def, found) in world.each_body(scan) {
            sites[def.0 as usize] = Some(found);
        }
        let mut built = Builder::run(world, &carriers, &sites);
        let counts = world
            .defs()
            .filter(|&it| unseen::counts_references(world.path(it)));
        let mut calls = Calls {
            counts: counts.collect(),
            ..Calls::default()
        };
        for ty in world.tys() {
            let drops = world.flags(ty).has(TyFlags::NEEDS_DROP);
            (calls.glue_of_ty).push(drops.then(|| built.node(build::Node::Glue(ty))));
        }
        let mut handed_over;
        loop {
            built.settle();
            let before = (built.nodes.len(), built.flow.size());
            built.fall_back();
            handed_over = built.handed_over();
            if before == (built.nodes.len(), built.flow.size()) {
                break;
            }
        }
        built.hoist();
        for (callee, node) in handed_over {
            (calls.given_to.entry(callee).or_default()).push(Instance(node));
        }
        for (cell, value) in built.flow.each() {
            if let (Cell::Field(id), Value::Fn(it)) = (cell, value) {
                calls.in_fields.entry(id).or_default().push(Instance(it));
            }
        }
        for list in (calls.in_fields.values_mut()).chain(calls.given_to.values_mut()) {
            *list = sorted(list.drain(..));
        }
        calls.link(world, &built);
        calls.flatten_glue();
        calls.project(world, &sites);
        calls.live = std::mem::take(&mut built.live);
        calls.filled_tys = built.types.own().cloned().collect();
        let args = |node| Some(built.types.args(built.instance(node)?.1).into());
        let nodes = 0..built.nodes.len() as u32;
        calls.args = nodes.map(|it| args(it).unwrap_or_default()).collect();
        calls
    }

    fn link(&mut self, world: &World, built: &Builder<'_>) {
        let nodes: Vec<u32> = (0..built.nodes.len() as u32).collect();
        let (sites, steps) = (built.sites, &built.steps);
        let items: Vec<(u32, Option<Def>)> =
            nodes.iter().map(|&it| (it, built.def_of(it))).collect();
        self.nodes = crate::parallel(&items, |&(node, item)| {
            let sites = item.and_then(|it| sites[it.0 as usize].as_ref());
            let link = |step: build::Step| {
                let site = sites.map(|it| &it.sites[step.site as usize]);
                Link {
                    other: step.to,
                    block: site.map_or(0, |it| it.block),
                    edge: step.edge,
                    returns: site.is_none_or(|it| it.returns),
                    succeeds: site.is_none_or(|it| it.succeeds),
                    is_doomed: site.is_some_and(|it| it.is_doomed),
                    is_passed_in: step.is_passed_in,
                }
            };
            let steps = steps[node as usize].iter();
            let steps = sorted(steps.map(|&it| build::Step { by: None, ..it }));
            Node {
                item,
                out: steps.into_iter().map(link).collect(),
                into: Vec::new(),
            }
        });
        for &other in &nodes {
            for n in 0..self.nodes[other as usize].out.len() {
                let link = self.nodes[other as usize].out[n];
                (self.nodes[link.other as usize].into).push(Link { other, ..link });
            }
        }
        self.instances = world.defs().map(|_| Vec::new()).collect();
        for (n, node) in (0..).zip(&self.nodes) {
            // A generic function has a node without arguments, which stands for no instance.
            let is_used = !(node.out.is_empty() && node.into.is_empty());
            let is_whole = |it: &Def| is_used || built.types.params(*it).is_empty();
            if let Some(item) = node.item.filter(is_whole) {
                self.instances[item.0 as usize].push(Instance(n));
            }
        }
    }

    fn flatten_glue(&mut self) {
        let nodes: Vec<u32> = (0..self.nodes.len() as u32).collect();
        self.glued = crate::parallel(&nodes, |&node| match self.item(node) {
            Some(_) => Vec::new(),
            None => self.beyond(node, |it| self.item(it).is_none()),
        });
        self.glues_of = vec![Vec::new(); nodes.len()];
        for (glue, drops) in (0..).zip(&self.glued) {
            (drops.iter()).for_each(|&it| self.glues_of[it as usize].push(glue));
        }
    }

    /// The first nodes after `start` that `skips` does not accept.
    fn beyond(&self, start: u32, skips: impl Fn(u32) -> bool) -> Vec<u32> {
        let (mut found, mut seen, mut queue) = (Vec::new(), FastSet::default(), vec![start]);
        while let Some(node) = queue.pop() {
            for link in &self.nodes[node as usize].out {
                if seen.insert(link.other) {
                    (if skips(link.other) {
                        &mut queue
                    } else {
                        &mut found
                    })
                    .push(link.other);
                }
            }
        }
        found
    }

    /// From instances to items.
    fn project(&mut self, world: &World, sites: &[Option<Sites>]) {
        let is_fn = |node| (self.item(node)).is_some_and(|it| !self.counts.contains(&it));
        let nodes: Vec<u32> = (0..self.nodes.len() as u32).collect();
        let drops: Vec<Vec<Def>> = crate::parallel(&nodes, |&node| match is_fn(node) {
            true => Vec::new(),
            false => {
                let found = self.beyond(node, |it| !is_fn(it));
                sorted(found.into_iter().filter_map(|it| self.item(it)))
            }
        });
        let defs: Vec<Def> = world.defs().collect();
        self.callees = crate::parallel(&defs, |&from| {
            let nodes = self.instances(from).iter().filter(|it| is_fn(it.0));
            let links = nodes.flat_map(|it| &self.nodes[it.0 as usize].out);
            sorted(links.flat_map(|link| {
                let callee = self.item(link.other).filter(|_| is_fn(link.other));
                let dropped = drops[link.other as usize].iter().copied();
                dropped.chain(callee).map(|it| (it, link.edge))
            }))
        });
        let tys: Vec<Ty> = world.tys().collect();
        self.drops = crate::parallel(&tys, |&ty| match world.flags(ty).has(TyFlags::GENERIC) {
            true => self.declared_drops(world, ty, &drops),
            false => {
                (self.glue_of_ty[ty.0 as usize]).map_or(Vec::new(), |it| drops[it as usize].clone())
            }
        });
        self.callers = vec![Vec::new(); defs.len()];
        for (from, edges) in (0..).map(Def).zip(&self.callees) {
            (edges.iter()).for_each(|&(to, edge)| self.callers[to.0 as usize].push((from, edge)));
        }
        for (from, sites) in (0..).map(Def).zip(sites) {
            for Site { action, block, .. } in sites.iter().flat_map(|it| &it.sites) {
                let is_indirect = match action {
                    Action::Call {
                        def,
                        args,
                        resolved,
                    } => {
                        if !args.is_empty() {
                            let made = self.by_callee.entry(hash_of(*def, args)).or_default();
                            made.push((from, *block));
                        }
                        resolved.is_none() && sites::is_fn_trait(world.path(*def))
                    }
                    action => matches!(action, Action::Pointer(_)),
                };
                if is_indirect {
                    self.indirect.insert(from);
                }
            }
        }
    }

    /// What dropping the type runs whatever its parameters are.
    fn declared_drops(&self, world: &World, ty: Ty, drops: &[Vec<Def>]) -> Vec<Def> {
        let (mut found, mut seen, mut queue) = (Vec::new(), FastSet::default(), vec![ty]);
        while let Some(ty) = queue.pop() {
            match (world.ty(ty), self.glue_of_ty[ty.0 as usize]) {
                _ if !seen.insert(ty) => {}
                (_, Some(glue)) => found.extend(&drops[glue as usize]),
                (TyKind::Ref(..) | TyKind::Ptr(..) | TyKind::FnDef(..) | TyKind::Alias(..), _) => {}
                (TyKind::Adt(def, _), _) if crate::may_call::never_drops(world.path(*def)) => {}
                _ if !world.flags(ty).has(TyFlags::GENERIC) => {}
                (kind, _) => {
                    let adt = world.as_adt(ty).and_then(|it| world.adt(it.0));
                    found.extend(adt.and_then(|it| it.drop));
                    let fields = adt
                        .iter()
                        .flat_map(|it| &it.variants)
                        .flat_map(|it| &it.fields);
                    queue.extend(fields.map(|it| it.ty).chain(types::parts(kind)));
                }
            }
        }
        sorted(found.into_iter())
    }

    fn item(&self, node: u32) -> Option<Def> {
        self.nodes[node as usize].item
    }

    fn step(&self, from: u32, link: &Link, to: u32) -> Option<Step> {
        Some(Step {
            from: self.item(from)?,
            to: self.item(to)?,
            edge: link.edge,
            block: link.block,
            returns: link.returns,
            succeeds: link.succeeds,
            is_doomed: link.is_doomed,
            is_passed_in: link.is_passed_in,
        })
    }

    fn steps_in(
        &self,
        from: Instance,
        block: Option<Block>,
    ) -> impl Iterator<Item = (Step, Instance)> {
        let links = &self.nodes[from.0 as usize].out;
        let start = block.map_or(0, |block| links.partition_point(|it| it.block < block));
        let links =
            (links[start..].iter()).take_while(move |it| block.is_none_or(|b| b == it.block));
        links.flat_map(move |link| {
            let ends = match self.item(link.other) {
                Some(_) => std::slice::from_ref(&link.other),
                None => &self.glued[link.other as usize],
            };
            (ends.iter()).filter_map(move |&to| Some((self.step(from.0, link, to)?, Instance(to))))
        })
    }

    /// What ends the block runs these, in one instance of the function or another.
    fn steps_at(&self, func: Def, block: Block) -> impl Iterator<Item = (Step, Instance)> {
        let steps =
            (self.instances(func).iter()).flat_map(move |&it| self.steps_in(it, Some(block)));
        steps.filter(|it| it.0.edge != Edge::Value)
    }

    /// The bodies and blocks with a call that is written like this one, if it has arguments.
    fn made_at(&self, callee: &Callee) -> Option<&[(Def, Block)]> {
        match callee {
            Callee::Fn { def, args, .. } => Some(self.by_callee.get(&hash_of(*def, args))?),
            Callee::Pointer(_) => None,
        }
    }

    pub fn instances(&self, def: Def) -> &[Instance] {
        &self.instances[def.0 as usize]
    }

    /// For going through all instances.
    pub fn all_instances(&self) -> impl Iterator<Item = Instance> {
        self.instances.iter().flatten().copied()
    }

    pub fn def_of(&self, instance: Instance) -> Def {
        self.item(instance.0).unwrap_or_default()
    }

    /// In the order of [`Generics::params`]. Look their types up with [`Calls::ty`].
    pub fn args(&self, instance: Instance) -> &[Arg] {
        &self.args[instance.0 as usize]
    }

    /// [`World::ty`], for the types in [`Calls::args`] too.
    pub fn ty<'a>(&'a self, world: &'a World, ty: Ty) -> &'a TyKind {
        match (ty.0 as usize).checked_sub(self.glue_of_ty.len()) {
            Some(n) => &self.filled_tys[n],
            None => world.ty(ty),
        }
    }

    /// Whether the arguments of the instance leave a way to the block.
    pub fn is_live(&self, instance: Instance, block: Block) -> bool {
        (self.live.get(&instance.0)).is_none_or(|it| it.get(block as usize) != Some(&false))
    }

    pub fn steps(&self, from: Instance) -> impl Iterator<Item = (Step, Instance)> {
        self.steps_in(from, None)
    }

    /// The workspace's `Drop::drop` functions that dropping a value of the type can run.
    pub fn drops(&self, ty: Ty) -> &[Def] {
        &self.drops[ty.0 as usize]
    }

    /// `Rc` and `Arc`, which a [`Step`] names for the release of the last reference.
    pub fn counts(&self) -> &[Def] {
        &self.counts
    }

    /// What any instance of the function runs or names.
    pub fn callees(&self, from: Def) -> &[(Def, Edge)] {
        &self.callees[from.0 as usize]
    }

    pub fn callers(&self, to: Def) -> &[(Def, Edge)] {
        &self.callers[to.0 as usize]
    }

    /// What the call or the drop that ends the block can run, in any instance of the function.
    pub fn entered(&self, func: Def, block: Block) -> Vec<(Def, Edge)> {
        let is_count = |it| self.counts.contains(&self.def_of(Instance(it)));
        sorted(self.steps_at(func, block).flat_map(|(step, to)| {
            let ends = match is_count(to.0) {
                true => self.beyond(to.0, |it| self.item(it).is_none() || is_count(it)),
                false => vec![to.0],
            };
            (ends.into_iter()).filter_map(move |it| Some((self.item(it)?, step.edge)))
        }))
    }

    /// Whether the body calls a function pointer, or a closure of a type that it does not know.
    pub fn calls_indirectly(&self, from: Def) -> bool {
        self.indirect.contains(&from)
    }

    /// The functions whose pointers each field can hold.
    pub fn in_fields(&self) -> impl Iterator<Item = (FieldId, &[Instance])> {
        self.in_fields.iter().map(|it| (*it.0, &it.1[..]))
    }

    /// What a foreign function, or one that starts a thread, is given to run later.
    pub fn given_to(&self, def: Def) -> &[Instance] {
        self.given_to.get(&def).map_or(&[], Vec::as_slice)
    }
}

impl World {
    /// The function that a closure is written in.
    pub(crate) fn root(&self, mut def: Def) -> Def {
        while let Some(parent) = self.func(def).and_then(|it| it.parent) {
            def = parent;
        }
        def
    }

    /// The functions that a call can enter with its arguments, as far as they are known.
    pub fn targets(&self, callee: &Callee) -> Vec<(Def, Edge)> {
        match *callee {
            Callee::Fn {
                def,
                resolved: None,
                ..
            } if self.is_member(def) => {
                let calls = self.calls();
                let made = calls.made_at(callee).unwrap_or_default().iter();
                let steps = made.flat_map(|&(func, block)| calls.steps_at(func, block));
                let entered = steps
                    .filter(|it| it.0.edge == Edge::Virtual)
                    .map(|it| it.0.to);
                sorted(entered.chain([def]).map(|it| (it, Edge::Virtual)))
            }
            _ => crate::may_call::targets(self, callee),
        }
    }

    /// `a` → `b` → `c`
    pub fn show_path(&self, way: &[Def]) -> String {
        let names = way.iter().map(|&it| format!("`{}`", self.path(it)));
        names.collect::<Vec<_>>().join(" → ")
    }
}
