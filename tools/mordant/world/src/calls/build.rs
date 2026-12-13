//! Follows the program from the items without parameters to every instance that they lead to,
//! the way the compiler does.

use super::Edge;
use super::sites::{Action, Carriers, Cell, Site, Sites, is_fn_trait};
use super::types::{Args, Instance, Types};
use super::values::{Op, Use, Value, Values};
use crate::ir::*;
use crate::{FastMap, FastSet, World};

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub(super) enum Node {
    /// `Rc` and `Arc` stand for the release of their last reference.
    Item(Instance),
    /// What dropping a value of the type runs.
    Glue(Ty),
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub(super) struct Step {
    pub site: u32,
    pub to: u32,
    pub edge: Edge,
    /// To what a parameter holds. The callers have this step too, each to what it passes.
    pub is_passed_in: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(super) struct At {
    pub node: u32,
    pub site: u32,
}

pub(super) struct Builder<'a> {
    pub world: &'a World,
    pub carriers: &'a Carriers,
    /// By item.
    pub sites: &'a [Option<Sites>],
    pub types: Types<'a>,
    pub nodes: Vec<Node>,
    pub steps: Vec<Vec<Step>>,
    numbers: FastMap<Node, u32>,
    expanded: usize,
    entered: Vec<bool>,
    linked: FastSet<(Def, u32, Def)>,
    pub flow: Values,
    pub values: FastMap<Instance, Option<u128>>,
    /// The foreign functions that call their arguments, and those that call named functions.
    pub runners: FastSet<Def>,
    pub foreign_calls: FastMap<Def, Vec<Def>>,
    /// What code out of sight is given to run later or elsewhere: the callee, and the argument.
    pub given: Vec<(Def, Ty, Option<Cell>)>,
    /// The bodies that call something of which nothing is known.
    pub blind: FastSet<Def>,
}

impl<'a> Builder<'a> {
    pub fn run(world: &'a World, carriers: &'a Carriers, sites: &'a [Option<Sites>]) -> Self {
        let mut foreign_calls: FastMap<Def, Vec<Def>> = FastMap::default();
        for row in &world.foreign.calls {
            let mut to: Vec<Def> = row.to.find(world).into_iter().collect();
            to.sort_unstable();
            for from in row.from.find(world) {
                foreign_calls.entry(from).or_default().extend(&to);
            }
        }
        let mut this = Builder {
            world,
            carriers,
            sites,
            types: Types::new(world),
            nodes: Vec::new(),
            steps: Vec::new(),
            numbers: FastMap::default(),
            expanded: 0,
            entered: vec![false; sites.len()],
            linked: FastSet::default(),
            flow: Values::default(),
            values: FastMap::default(),
            runners: world.foreign.runners.find(world),
            foreign_calls,
            given: Vec::new(),
            blind: FastSet::default(),
        };
        // The node of an item without arguments has the number of the item.
        for def in world.defs() {
            this.nodes.push(Node::Item((def, Args::default())));
            this.steps.push(Vec::new());
        }
        this.settle();
        for func in world.funcs().filter(|it| it.parent.is_none()) {
            if !this.entered[func.def.0 as usize] {
                let open = this.types.open(func.def);
                this.item(open);
                this.settle();
            }
        }
        this.fall_back();
        this.hoist();
        this
    }

    pub fn settle(&mut self) {
        loop {
            if let Some(&node) = self.nodes.get(self.expanded) {
                let number = self.expanded as u32;
                self.expanded += 1;
                match node {
                    Node::Item(instance) => self.expand(number, instance),
                    Node::Glue(ty) => self.expand_glue(number, ty),
                }
            } else if !self.pass_on() {
                return;
            }
        }
    }

    pub fn node(&mut self, node: Node) -> u32 {
        *self.numbers.entry(node).or_insert_with(|| {
            self.nodes.push(node);
            self.steps.push(Vec::new());
            self.nodes.len() as u32 - 1
        })
    }

    pub fn item(&mut self, (def, args): Instance) -> u32 {
        match args != Args::default() && self.has_body(def) {
            true => self.node(Node::Item((def, args))),
            false => def.0,
        }
    }

    pub fn has_body(&self, def: Def) -> bool {
        self.sites[def.0 as usize].is_some()
    }

    pub fn instance(&self, node: u32) -> Option<Instance> {
        match self.nodes[node as usize] {
            Node::Item(it) => Some(it),
            Node::Glue(_) => None,
        }
    }

    pub fn def_of(&self, node: u32) -> Option<Def> {
        Some(self.instance(node)?.0)
    }

    pub fn site(&self, at: At) -> Option<&'a Site> {
        let sites = self.sites[self.def_of(at.node)?.0 as usize].as_ref()?;
        sites.sites.get(at.site as usize)
    }

    pub fn step(&mut self, at: At, to: u32, edge: Edge) {
        self.steps[at.node as usize].push(Step {
            site: at.site,
            to,
            edge,
            is_passed_in: false,
        });
    }

    fn expand(&mut self, node: u32, env: Instance) {
        let Some(sites) = &self.sites[env.0.0 as usize] else {
            // The last reference drops what it counts.
            if let Some(held) = crate::first_ty(self.types.args(env.1)) {
                self.drop(At { node, site: 0 }, held, None);
            }
            return;
        };
        if env.1 == Args::default() && !self.types.params(env.0).is_empty() {
            return;
        }
        if !std::mem::replace(&mut self.entered[env.0.0 as usize], true) {
            (sites.flows.iter()).for_each(|&(from, to)| self.connect(from, to));
            for &(def, into) in &sites.stored {
                let open = self.types.open(def);
                let value = Value::Fn(self.item(open));
                self.make(value, into, (env.0, Args::default()));
            }
        }
        let live = self.live_blocks(sites, env);
        for (site, data) in (0..).zip(&sites.sites) {
            if live.get(data.block as usize) != Some(&false) {
                self.act(At { node, site }, data, env);
            }
        }
    }

    fn act(&mut self, at: At, site: &'a Site, env: Instance) {
        match &site.action {
            Action::Plain(to) => self.step(at, to.0, Edge::Direct),
            Action::Call {
                def,
                args,
                resolved,
            } if env.1 == Args::default() => self.call(at, *def, args, *resolved),
            Action::Call {
                def,
                args,
                resolved,
            } => {
                let args = self.types.fill_args(args, env);
                self.call(at, *def, &args, *resolved);
            }
            &Action::Pointer((ty, cell)) => {
                let ty = self.types.fill(ty, env);
                self.invoke(at, ty, cell, Some(site.inputs.len()));
            }
            &Action::Drop((ty, cell)) => {
                let ty = self.types.fill(ty, env);
                self.drop(at, ty, cell);
            }
            Action::Name(def, args, None) if args.is_empty() => self.step(at, def.0, Edge::Value),
            Action::Name(def, args, into) => {
                let args = match self.world.def(*def).kind {
                    DefKind::Closure => self.types.args(env.1).into(),
                    _ => self.types.fill_args(args, env),
                };
                for named in self.resolve(*def, &args) {
                    let to = self.item(named);
                    self.step(at, to, Edge::Value);
                    if let Some(into) = *into {
                        self.connect(Cell::Local(named.0, RETURN), into);
                        if self.is_place(named.0) {
                            self.connect(into, Cell::Local(named.0, RETURN));
                        }
                    }
                }
            }
            &Action::Reify { from, to, into } => {
                let (from, to) = (self.types.fill(from, env), self.types.fill(to, env));
                for callable in self.callables(from) {
                    let node = self.item(callable);
                    self.make(Value::Fn(node), into, env);
                    self.flow.of_type.entry(to).or_default().push(node);
                }
            }
            &Action::Unsize { from, to, into } => {
                let (from, to) = (self.types.fill(from, env), self.types.fill(to, env));
                self.unsize(from, to, into, env);
            }
        }
    }

    /// Whether every mention of the item is the same memory.
    fn is_place(&self, item: Def) -> bool {
        let ty = self.world.func(item).map(|it| it.output);
        self.world.def(item).kind == DefKind::Static
            || ty.is_some_and(|it| self.world.adt_path(it) == "std::thread::local::LocalKey")
    }

    pub fn trait_of(&self, item: Def) -> Option<Def> {
        let parent = self.world.generics(item)?.parent?;
        (self.world.def(parent).kind == DefKind::Trait).then_some(parent)
    }

    /// What the item stands for with these arguments.
    pub fn resolve(&mut self, item: Def, args: &[Arg]) -> Vec<Instance> {
        let args = &args[..args.len().min(self.types.params(item).len())];
        let plain = (item, self.types.list(args));
        let (Some(of_trait), Some(&Arg::Ty(self_ty))) = (self.trait_of(item), args.first()) else {
            return vec![plain];
        };
        if self.types.is_unknown(self_ty) {
            let all = self.world.implementors(item).iter();
            let all = all.filter(|_| self.world.is_member(item)).chain([&item]);
            return all.map(|&it| self.types.open(it)).collect();
        }
        let candidates = self.types.candidates(of_trait, args);
        let found = |(imp, env)| self.types.item_of(imp, env, item, args).unwrap_or(plain);
        let found: Vec<Instance> = candidates.into_iter().map(found).collect();
        if found.is_empty() { vec![plain] } else { found }
    }

    pub fn callables(&mut self, ty: Ty) -> Vec<Instance> {
        let Some((def, args)) = self.types.callable(ty) else {
            return Vec::new();
        };
        let args = self.types.args(args).to_vec();
        self.resolve(def, &args)
    }

    /// Without the references and boxes around it.
    pub fn peel(&self, mut ty: Ty) -> Ty {
        loop {
            ty = match self.types.kind(ty) {
                TyKind::Ref(_, to) => *to,
                TyKind::Adt(def, args) if self.world.path(*def) == "alloc::boxed::Box" => {
                    match crate::first_ty(args) {
                        Some(to) => to,
                        None => return ty,
                    }
                }
                _ => return ty,
            }
        }
    }

    fn call(&mut self, at: At, def: Def, args: &[Arg], resolved: Option<Def>) {
        let world = self.world;
        if resolved != Some(def)
            && let (Some(of_trait), Some(&Arg::Ty(self_ty))) = (self.trait_of(def), args.first())
        {
            let receiver = self.site(at).and_then(|it| it.inputs.first()?.1);
            if is_fn_trait(world.path(of_trait)) {
                return self.invoke(at, self.peel(self_ty), receiver, None);
            }
            if matches!(self.types.kind(self_ty), TyKind::Dyn(_)) && resolved.is_none() {
                let op = Op::Method(def, self.types.list(args));
                if !self.has_body(def) {
                    self.step(at, def.0, Edge::Virtual);
                }
                return self.watch(Use { at, op }, receiver, self_ty);
            }
        }
        let found = match resolved {
            Some(to) if self.types.params(to).is_empty() => vec![(to, Args::default())],
            Some(to) if !world.is_member(to) => vec![(to, Args::default())],
            _ => self.resolve(def, args),
        };
        let edge = match resolved {
            Some(_) => Edge::Direct,
            None => Edge::Virtual,
        };
        for to in found {
            if self.has_body(to.0) {
                self.enter(at, to, edge);
                continue;
            }
            self.step(at, to.0.0, edge);
            match world.linked(to.0) {
                Some(linked) => self.enter(at, (linked, Args::default()), edge),
                None => self.call_out_of_sight(at, def, args),
            }
        }
    }

    /// The site, the first time that it is found to enter `to`, if it moves pointers.
    pub fn link(&mut self, at: At, to: Def) -> Option<&'a Site> {
        let site = self.site(at)?;
        let moves = site.output.is_some() || site.inputs.iter().any(|it| it.1.is_some());
        (moves && self.linked.insert((self.def_of(at.node)?, at.site, to))).then_some(site)
    }

    /// The arguments of the site are the parameters of `to`.
    pub fn enter(&mut self, at: At, to: Instance, edge: Edge) {
        let node = self.item(to);
        self.step(at, node, edge);
        let (Some(site), Some(func)) = (self.link(at, to.0), self.world.func(to.0)) else {
            return;
        };
        let skipped = usize::from(self.world.def(to.0).kind == DefKind::Closure);
        let mut opaque = Vec::new();
        for (n, &(ty, cell)) in (skipped..).zip(&site.inputs) {
            match (cell, func.inputs.get(n)) {
                (Some(cell), Some(&declared)) if !self.is_opaque(to.0, declared) => {
                    self.connect_as(cell, Cell::Local(to.0, n as Local + 1), ty);
                }
                (Some(cell), _) => opaque.push((ty, cell)),
                (None, _) => {}
            }
        }
        match site.output {
            Some(cell) if !self.is_opaque(to.0, func.output) => {
                self.connect_as(Cell::Local(to.0, RETURN), cell, func.output);
                self.mix(&opaque, None);
            }
            output => self.mix(&opaque, output),
        }
    }

    /// Whether a function that declares the type does not see the pointers in what it is given.
    fn is_opaque(&self, func: Def, declared: Ty) -> bool {
        self.world.flags(declared).has(TyFlags::GENERIC)
            && !self.carriers.has_in(self.world, func, declared)
    }

    /// The arguments of the site get to the parameters of `to` in some way.
    pub fn call_back(&mut self, at: At, to: Instance) {
        let node = self.item(to);
        self.step(at, node, Edge::Callback);
        let (Some(site), Some(func)) = (self.link(at, to.0), self.world.func(to.0)) else {
            return;
        };
        for &(ty, cell) in &site.inputs {
            let Some(cell) = cell else { continue };
            for (param, &declared) in (1..).zip(&func.inputs) {
                if self.carriers.has_in(self.world, to.0, declared) {
                    self.connect_as(cell, Cell::Local(to.0, param), declared);
                }
            }
            if self.carriers.has(func.output) && self.carriers.is_alias(self.world, ty) {
                self.connect(Cell::Local(to.0, RETURN), cell);
            }
        }
        if let Some(output) = site.output {
            self.connect_as(Cell::Local(to.0, RETURN), output, func.output);
        }
    }

    /// Calls a value of the type, with `len` arguments if they are those of the site.
    pub fn invoke(&mut self, at: At, ty: Ty, cell: Option<Cell>, len: Option<usize>) {
        let known = self.callables(ty);
        if known.is_empty() {
            let op = Op::Call(len, ty);
            return self.watch(Use { at, op }, cell, ty);
        }
        for to in known {
            self.call_back(at, to);
            if !self.has_body(to.0) {
                let args = self.types.args(to.1).to_vec();
                match self.world.linked(to.0) {
                    Some(linked) => self.call_back(at, (linked, Args::default())),
                    None => self.call_out_of_sight(at, to.0, &args),
                }
            }
        }
    }
}
