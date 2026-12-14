//! Follows the program from the items without parameters to every instance that they lead to,
//! the way the compiler does.

use super::Edge;
use super::sites::{
    Action, Carriers, Cell, Site, Sites, is_address, is_fn_trait, is_pointer, is_void,
};
use super::types::{Args, Instance, Types, parts, tys_in};
use super::unseen::counts_references;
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
    /// The cell whose value leads here, if the types do not decide it.
    pub by: Option<u32>,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(super) struct At {
    pub node: u32,
    pub site: u32,
}

type Moved = (Vec<(usize, Ty, Cell)>, Option<(Ty, Cell)>);

/// Of one item. A function that calls itself with ever other types has no end of them.
const MAX_INSTANCES: u32 = 1 << 14;

pub(super) struct Builder<'a> {
    pub world: &'a World,
    pub carriers: &'a Carriers,
    /// By item.
    pub sites: &'a [Option<Sites>],
    pub types: Types<'a>,
    pub nodes: Vec<Node>,
    pub steps: Vec<Vec<Step>>,
    numbers: FastMap<Node, u32>,
    instances: Vec<u32>,
    expanded: usize,
    entered: Vec<bool>,
    pub flow: Values,
    pub values: FastMap<Instance, Option<u128>>,
    /// The foreign functions that call their arguments, and those that call named functions.
    pub runners: FastSet<Def>,
    pub foreign_calls: FastMap<Def, Vec<Def>>,
    /// What code out of sight is given to run later or elsewhere: the callee, and the argument.
    pub given: Vec<(Def, Ty, Option<Cell>)>,
    /// The blocks that can run, for the nodes whose arguments rule some out.
    pub live: FastMap<u32, Vec<bool>>,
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
            instances: vec![0; sites.len()],
            expanded: 0,
            entered: vec![false; sites.len()],
            flow: Values::default(),
            values: FastMap::default(),
            runners: world.foreign.runners.find(world),
            foreign_calls,
            given: Vec::new(),
            live: FastMap::default(),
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
        if args == Args::default() || !self.has_body(def) {
            return def.0;
        }
        if let Some(&known) = self.numbers.get(&Node::Item((def, args))) {
            return known;
        }
        self.instances[def.0 as usize] += 1;
        let instance = match self.instances[def.0 as usize] > MAX_INSTANCES {
            true => self.types.open(def),
            false => (def, args),
        };
        self.node(Node::Item(instance))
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
        let leader = self.flow.leader;
        self.flow.led.extend(leader.map(|it| (it.1, to)));
        self.steps[at.node as usize].push(Step {
            site: at.site,
            to,
            edge,
            is_passed_in: false,
            by: leader.map(|it| it.0),
        });
    }

    fn expand(&mut self, node: u32, env: Instance) {
        let Some(sites) = &self.sites[env.0.0 as usize] else {
            // The last reference drops what it counts.
            if let Some(held) = crate::first_ty(self.types.args(env.1))
                && counts_references(self.world.path(env.0))
            {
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
        if !live.is_empty() {
            self.live.insert(node, live);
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
                let def = self.world.linked(*def).unwrap_or(*def);
                for named in self.resolve(def, &args) {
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
                    let node = match callable.1 == Args::default() || self.has_body(callable.0) {
                        true => self.item(callable),
                        false => self.node(Node::Item(callable)),
                    };
                    self.make(Value::Fn(node), into, env);
                    self.flow.of_type.entry(to).or_default().push(node);
                }
            }
            &Action::Unsize { from, to, into } => {
                let (from, to) = (self.types.fill(from, env), self.types.fill(to, env));
                let is_borrowed = matches!(self.types.kind(from), TyKind::Ref(..));
                self.unsize(from, to, into, env, is_borrowed);
            }
        }
    }

    /// Whether every mention of the item is the same memory.
    pub fn is_place(&self, item: Def) -> bool {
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
        if let TyKind::Alias(..) = self.types.kind(ty) {
            let guesses = self.types.guesses(ty, false).into_iter();
            return guesses.flat_map(|it| self.callables(it)).collect();
        }
        let Some((def, args)) = self.types.callable(ty) else {
            return Vec::new();
        };
        let args = self.types.args(args).to_vec();
        self.resolve(def, &args)
    }

    /// For a type that is filled in. One that is not known can be any.
    pub fn carries(&self, ty: Ty) -> bool {
        match self.types.kind(ty) {
            _ if !self.types.is_own(ty) => self.carriers.has(ty),
            TyKind::FnPtr(..) | TyKind::Param(_) | TyKind::Alias(..) => true,
            TyKind::Closure(..) | TyKind::FnDef(..) => false,
            TyKind::Adt(def, _) if self.world.name(*def) == "LocalKey" => true,
            kind => parts(kind).into_iter().any(|it| {
                self.carries(it)
                    || is_pointer(self.world, kind) && is_void(self.world, self.types.kind(it))
            }),
        }
    }

    /// Without the references and boxes around it.
    pub fn peel(&self, mut ty: Ty) -> Ty {
        loop {
            ty = match self.types.kind(ty) {
                TyKind::Ref(_, to) => *to,
                TyKind::Adt(def, args)
                    if matches!(self.world.name(*def), "Box" | "AssertUnwindSafe")
                        && !self.world.is_member(*def) =>
                {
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
                if world.name(def) == "call_once" {
                    self.drop_called(at, self_ty, receiver);
                }
                return self.invoke(at, self.peel(self_ty), receiver, None);
            }
            if resolved.is_none() && self.is_in_vtable(of_trait, args) {
                let op = Op::Method(def, self.types.list(args), Edge::Virtual);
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

    /// Whether the first argument is `dyn`, and the value behind it implements the trait.
    fn is_in_vtable(&mut self, of_trait: Def, args: &[Arg]) -> bool {
        let is_dyn = |this: &Self, ty| matches!(this.types.kind(ty), TyKind::Dyn(_));
        crate::first_ty(args).is_some_and(|it| is_dyn(self, it))
            && !(self.types.candidates(of_trait, args).iter()).any(|it| is_dyn(self, it.0.self_ty))
    }

    /// The arguments, by position, and the result that can hold a pointer in this instance.
    pub fn moved(&mut self, at: At) -> Moved {
        let (Some(site), Some(caller)) = (self.site(at), self.instance(at.node)) else {
            return (Vec::new(), None);
        };
        let mut holds = |ty| {
            let filled = self.types.fill(ty, caller);
            filled == ty || self.carries(filled)
        };
        let inputs = site.inputs.iter().enumerate();
        let inputs =
            inputs.filter_map(|(n, &(ty, cell))| Some((n, ty, cell.filter(|_| holds(ty))?)));
        let inputs = inputs.collect();
        let output = site.output.filter(|_| holds(site.output_ty));
        (inputs, output.map(|it| (site.output_ty, it)))
    }

    /// The arguments of the site are the parameters of `to`.
    pub fn enter(&mut self, at: At, to: Instance, edge: Edge) {
        let node = self.item(to);
        self.step(at, node, edge);
        let (Some(func), (inputs, output)) = (self.world.func(to.0), self.moved(at)) else {
            return;
        };
        let skipped = usize::from(self.world.def(to.0).kind == DefKind::Closure);
        let mut opaque = Vec::new();
        for (n, ty, cell) in inputs {
            let param = Cell::Local(to.0, (n + skipped + 1) as Local);
            match func.inputs.get(n + skipped) {
                Some(&declared) if !self.is_opaque(declared) => self.connect_as(cell, param, ty),
                declared => {
                    if declared.is_some_and(|&it| self.sees(it, to)) {
                        self.connect(cell, param);
                    }
                    opaque.push((ty, cell));
                }
            }
        }
        let is_opaque = self.is_opaque(func.output);
        if let Some((_, cell)) = output.filter(|_| !is_opaque || self.is_projection(func.output)) {
            self.connect_as(Cell::Local(to.0, RETURN), cell, func.output);
        }
        if !opaque.is_empty() || (is_opaque && output.is_some()) {
            self.mix(&opaque, output);
            self.lend_to_arguments(at, to);
        }
    }

    /// Whether it is up to the arguments of a function that the type holds pointers. What it does
    /// with them is then followed for each call on its own.
    fn is_opaque(&self, declared: Ty) -> bool {
        self.world.flags(declared).has(TyFlags::GENERIC) && !self.carriers.has(declared)
    }

    fn is_projection(&self, declared: Ty) -> bool {
        let world = self.world;
        world.mentions(
            declared,
            &|it| matches!(*world.ty(it), TyKind::Alias(it, _) if world.is_member(it)),
        )
    }

    /// Whether a bound lets the function use the pointers.
    fn sees(&mut self, declared: Ty, func: Instance) -> bool {
        let kind = self.world.ty(declared);
        let named = parts(kind)
            .into_iter()
            .filter(|_| is_pointer(self.world, kind));
        let mut named = named.chain([declared]);
        if matches!(kind, TyKind::Alias(..)) || named.any(|it| self.carriers.is_bounded(func.0, it))
        {
            let filled = self.types.fill(declared, func);
            return self.carries(filled);
        }
        parts(kind).into_iter().any(|it| self.sees(it, func))
    }

    /// The pointers get to and come from what the function can call on its arguments.
    fn lend_to_arguments(&mut self, at: At, to: Instance) {
        let world = self.world;
        let mut queue = tys_in(self.types.args(to.1));
        while let Some(ty) = queue.pop() {
            match self.types.callable(ty) {
                Some(_) => (self.callables(ty).into_iter()).for_each(|it| self.lend(at, it.0)),
                None => queue.extend(parts(self.types.kind(ty))),
            }
            if let TyKind::Adt(def, _) = *self.types.kind(ty)
                && let Some(drop) = world.adt(def).and_then(|it| it.drop)
                && self.carries(ty)
            {
                self.lend(at, drop);
            }
        }
        for (of_trait, args) in world.generics(to.0).map_or(&[][..], |it| &it.bounds) {
            let args = self.types.fill_args(args, to);
            if args.first().is_some_and(|it| self.types.is_known(it)) {
                for (_, env) in self.types.candidates(*of_trait, &args) {
                    (self.types.methods_of(env).into_iter()).for_each(|it| self.take(at, it.0));
                }
            }
        }
        for (_, ty, cell) in self.moved(at).0 {
            self.watch(Use { at, op: Op::Lend }, Some(cell), ty);
        }
    }

    /// The arguments of the site get to the parameters of `to`, which something else calls.
    pub fn lend(&mut self, at: At, to: Def) {
        let params = self.world.func(to).map_or(0, |it| it.inputs.len());
        for param in (1..=params as Local).map(|it| Cell::Local(to, it)) {
            match self.world.def(to).kind {
                DefKind::Closure => self.flow.fill_lent(param),
                _ => self.flow.fill_unseen(param),
            }
        }
        self.hand(at, to);
    }

    /// The arguments of the site get to the parameters of `to` in some way.
    pub fn call_back(&mut self, at: At, to: Instance) {
        let node = self.item(to);
        self.step(at, node, Edge::Callback);
        self.hand(at, to.0);
        if to.1 != Args::default() && self.moved(at) != (Vec::new(), None) {
            self.lend_to_arguments(at, to);
        }
    }

    fn hand(&mut self, at: At, to: Def) {
        let (Some(func), Some(caller)) = (self.world.func(to), self.def_of(at.node)) else {
            return self.construct(at, to);
        };
        let (world, between) = (self.world, Cell::Site(at.node, at.site));
        let mut inputs = self.moved(at).0;
        if self.arity(at).is_some() {
            inputs.retain(|it| it.0 != 0);
        }
        // The address that is called is no argument of the call.
        let is_called = |it: &(usize, Ty, Cell)| Some(it.2) == self.flow.leading();
        if inputs.iter().filter(|it| is_called(it)).count() == 1 {
            let sites = self.sites[caller.0 as usize].as_ref();
            let is_cast = |cell| sites.is_some_and(|it| it.addresses.contains(&cell));
            inputs.retain(|it| !(is_called(it) && (is_address(world, it.1) || is_cast(it.2))));
        }
        let skipped = usize::from(world.def(to).kind == DefKind::Closure);
        for (param, &declared) in (1..).zip(&func.inputs).skip(skipped) {
            if self.carriers.has_in(world, to, declared) {
                let is_self = param == 1 && func.self_ty.is_some();
                self.connect(between, Cell::Local(to, param));
                for &(_, ty, cell) in &inputs {
                    if is_self || self.carriers.agree(world, ty, declared) {
                        self.connect_as(cell, Cell::Local(to, param), declared);
                    }
                }
            }
        }
        if self.carriers.has(func.output) {
            self.connect(Cell::Local(to, RETURN), between);
        }
        self.take(at, to);
    }

    /// What `to` returns gets to the result of the site, or to what an argument points to.
    fn take(&mut self, at: At, to: Def) {
        let (world, (inputs, output)) = (self.world, self.moved(at));
        let Some(func) = (world.func(to)).filter(|it| self.carriers.has_in(world, to, it.output))
        else {
            return;
        };
        for (_, ty, cell) in inputs {
            if self.carriers.has(func.output)
                && self.carriers.is_alias(world, ty)
                && self.carriers.agree(world, ty, func.output)
            {
                self.connect(Cell::Local(to, RETURN), cell);
            }
        }
        if let Some((_, cell)) = output.filter(|it| self.carriers.agree(world, it.0, func.output)) {
            self.connect_as(Cell::Local(to, RETURN), cell, func.output);
        }
    }

    /// The number of arguments, if the site calls a method of a `Fn` trait.
    pub fn arity(&self, at: At) -> Option<usize> {
        let site = self.site(at)?;
        match (&site.action, self.world.ty(site.inputs.get(1)?.0)) {
            (Action::Call { def, .. }, TyKind::Tuple(items))
                if is_fn_trait(self.world.path(*def)) =>
            {
                Some(items.len())
            }
            _ => None,
        }
    }

    /// A constructor that is called like a function fills the fields.
    fn construct(&mut self, at: At, ctor: Def) {
        let (world, path) = (self.world, self.world.path(ctor));
        if world.def(ctor).kind != DefKind::Ctor {
            return;
        }
        let owner = path.rsplit_once("::").map_or(path, |it| it.0);
        let adts = world.find(path).iter().chain(world.find(owner));
        for adt in adts.filter_map(|&it| world.adt(it)) {
            let variants = (0..).zip(&adt.variants);
            for (variant, data) in variants.filter(|it| it.1.name == world.def(ctor).name) {
                for (index, field) in (0..).zip(&data.fields) {
                    let id = crate::FieldId {
                        adt: adt.def,
                        variant,
                        index,
                    };
                    if self.carriers.has_field(world, adt.def, field.ty) {
                        for (.., cell) in self.moved(at).0 {
                            self.connect_as(cell, Cell::Field(id), field.ty);
                        }
                    }
                }
            }
        }
    }

    /// Calls a value of the type, with `len` arguments if they are those of the site.
    pub fn invoke(&mut self, at: At, ty: Ty, cell: Option<Cell>, len: Option<usize>) {
        let known = self.callables(ty);
        if known.is_empty() || self.types.is_unknown(ty) {
            let op = Op::Call(len, ty);
            self.watch(Use { at, op }, cell, ty);
        }
        for to in known {
            self.run_value(at, to);
        }
    }

    /// Calls back a function that was named as a value, whether or not it has a body.
    pub fn run_value(&mut self, at: At, to: Instance) {
        let args = self.types.args(to.1).to_vec();
        if (self.trait_of(to.0)).is_some_and(|it| self.is_in_vtable(it, &args))
            && let Some(ty) = crate::first_ty(&args)
        {
            let op = Op::Method(to.0, to.1, Edge::Callback);
            return self.watch(Use { at, op }, None, ty);
        }
        self.call_back(at, to);
        if let Some(linked) = self.world.linked(to.0) {
            self.call_back(at, (linked, Args::default()));
        } else if !self.has_body(to.0) {
            self.call_out_of_sight(at, to.0, &args);
        }
    }
}
