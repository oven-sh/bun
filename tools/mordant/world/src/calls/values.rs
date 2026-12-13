//! Follows function pointers and `dyn` values to where they are called.

use super::Edge;
use super::build::{At, Builder, Node, Step};
use super::sites::{Cell, is_fn_trait};
use super::types::{Args, Instance, parts};
use crate::ir::*;
use crate::{FastMap, FastSet};

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(super) enum Value {
    Fn(u32),
    /// Behind `dyn`.
    Ty(Ty),
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(super) enum Op {
    /// With this many arguments if they are those of the site, as this type.
    Call(Option<usize>, Ty),
    Method(Def, Args),
    /// Any method of the trait.
    Methods(Def, Args),
    /// Of `dyn` this trait.
    Drop(Option<Def>),
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(super) struct Use {
    pub at: At,
    pub op: Op,
}

struct CellData {
    name: Cell,
    values: Vec<Value>,
    to: Vec<u32>,
    from: Vec<u32>,
    uses: Vec<Use>,
    is_source: bool,
}

#[derive(Default)]
pub(super) struct Values {
    numbers: FastMap<Cell, u32>,
    cells: Vec<CellData>,
    has_flow: FastSet<(u32, u32)>,
    has_value: FastSet<(u32, Value)>,
    has_use: FastSet<(Use, Result<u32, Option<Def>>)>,
    arrived: Vec<(u32, Value)>,
    /// The types that become `dyn` the trait, and the uses of a `dyn` that came from out of sight.
    behind: FastMap<Option<Def>, (Vec<Ty>, Vec<Use>)>,
    is_behind: FastSet<(Option<Def>, Ty)>,
    /// The generic functions that make each value, and their instances that do.
    made_in: FastSet<(Value, Def)>,
    made_by: FastSet<(Value, Instance)>,
    /// The functions that become a pointer of the type.
    pub of_type: FastMap<Ty, Vec<u32>>,
}

impl Values {
    fn cell(&mut self, name: Cell) -> u32 {
        *self.numbers.entry(name).or_insert_with(|| {
            self.cells.push(CellData {
                name,
                values: Vec::new(),
                to: Vec::new(),
                from: Vec::new(),
                uses: Vec::new(),
                is_source: false,
            });
            self.cells.len() as u32 - 1
        })
    }

    fn put(&mut self, cell: u32, value: Value) {
        if self.has_value.insert((cell, value)) {
            self.cells[cell as usize].values.push(value);
            self.arrived.push((cell, value));
        }
    }

    pub fn each(&self) -> impl Iterator<Item = (Cell, Value)> {
        (self.cells.iter()).flat_map(|cell| cell.values.iter().map(|&it| (cell.name, it)))
    }

    pub fn held(&self, cell: Cell) -> &[Value] {
        (self.numbers.get(&cell)).map_or(&[], |&it| &self.cells[it as usize].values)
    }
}

impl Builder<'_> {
    /// The function that a closure is written in.
    fn root(&self, (mut def, args): Instance) -> Instance {
        while let Some(parent) = self.world.func(def).and_then(|it| it.parent) {
            def = parent;
        }
        (def, args)
    }

    /// The instances of a function share its cells, and each uses what it has made itself.
    fn is_of_sibling(&self, value: Value, node: u32) -> bool {
        let user = self.instance(node).filter(|it| it.1 != Args::default());
        user.map(|it| self.root(it)).is_some_and(|user| {
            self.flow.made_in.contains(&(value, user.0))
                && !self.flow.made_by.contains(&(value, user))
        })
    }

    pub fn make(&mut self, value: Value, into: Cell, maker: Instance) {
        if maker.1 != Args::default() {
            let maker = self.root(maker);
            self.flow.made_in.insert((value, maker.0));
            if self.flow.made_by.insert((value, maker)) {
                let cell = self.flow.cell(into);
                self.flow.arrived.push((cell, value));
            }
        }
        let cell = self.flow.cell(into);
        self.flow.cells[cell as usize].is_source = true;
        self.flow.put(cell, value);
    }

    pub fn connect(&mut self, from: Cell, to: Cell) {
        let flow = &mut self.flow;
        let (from, to) = (flow.cell(from), flow.cell(to));
        if from != to && flow.has_flow.insert((from, to)) {
            flow.cells[from as usize].to.push(to);
            flow.cells[to as usize].from.push(from);
            for n in 0..flow.cells[from as usize].values.len() {
                flow.put(to, flow.cells[from as usize].values[n]);
            }
        }
    }

    pub fn connect_as(&mut self, given: Cell, param: Cell, ty: Ty) {
        self.connect(given, param);
        if self.carriers.is_alias(self.world, ty) {
            self.connect(param, given);
        }
    }

    /// A function moves these around in a way that is not followed.
    pub fn mix(&mut self, inputs: &[(Ty, Cell)], output: Option<Cell>) {
        for &(ty, cell) in inputs {
            let is_alias = self.carriers.is_alias(self.world, ty);
            if let Some(output) = output {
                self.connect(cell, output);
                if is_alias {
                    self.connect(output, cell);
                }
            }
            if is_alias {
                inputs.iter().for_each(|it| self.connect(it.1, cell));
            }
        }
    }

    /// False if there is nothing left to pass on.
    pub fn pass_on(&mut self) -> bool {
        let Some((cell, value)) = self.flow.arrived.pop() else {
            return false;
        };
        for n in 0..self.flow.cells[cell as usize].to.len() {
            self.flow.put(self.flow.cells[cell as usize].to[n], value);
        }
        for n in 0..self.flow.cells[cell as usize].uses.len() {
            self.apply(self.flow.cells[cell as usize].uses[n], value);
        }
        true
    }

    pub fn unsize(&mut self, from: Ty, to: Ty, into: Cell, maker: Instance) {
        match (self.types.kind(from), self.types.kind(to)) {
            (TyKind::Dyn(_), TyKind::Dyn(_)) => {}
            (_, &TyKind::Dyn(principal)) => {
                self.make(Value::Ty(from), into, maker);
                if self.flow.is_behind.insert((principal, from)) {
                    let (tys, uses) = self.flow.behind.entry(principal).or_default();
                    tys.push(from);
                    for it in uses.clone() {
                        self.apply(it, Value::Ty(from));
                    }
                }
            }
            (a, b) => {
                for (from, to) in parts(a).into_iter().zip(parts(b)) {
                    if from != to {
                        self.unsize(from, to, into, maker);
                    }
                }
            }
        }
    }

    /// Does `it` with all that gets to the cell, which holds a value of the type.
    pub fn watch(&mut self, it: Use, cell: Option<Cell>, ty: Ty) {
        let Some(cell) = cell else {
            return self.watch_all(it, ty);
        };
        let cell = self.flow.cell(cell);
        if self.flow.has_use.insert((it, Ok(cell))) {
            self.flow.cells[cell as usize].uses.push(it);
            for n in 0..self.flow.cells[cell as usize].values.len() {
                self.apply(it, self.flow.cells[cell as usize].values[n]);
            }
        }
    }

    fn watch_all(&mut self, it: Use, ty: Ty) {
        let is_fn = |it: Option<Def>| it.is_some_and(|it| is_fn_trait(self.world.path(it)));
        match (self.types.kind(ty), it.op) {
            (&TyKind::Dyn(of), _) if !is_fn(of) => self.watch_behind(it, of),
            (_, Op::Call(..)) => self.blind.extend(self.def_of(it.at.node)),
            _ => {}
        }
    }

    fn watch_behind(&mut self, it: Use, principal: Option<Def>) {
        if self.flow.has_use.insert((it, Err(principal))) {
            let (tys, uses) = self.flow.behind.entry(principal).or_default();
            uses.push(it);
            for ty in tys.clone() {
                self.apply(it, Value::Ty(ty));
            }
        }
    }

    fn with_self(&mut self, args: Args, ty: Ty) -> Vec<Arg> {
        let rest = self.types.args(args).iter().skip(1).copied();
        [Arg::Ty(ty)].into_iter().chain(rest).collect()
    }

    fn apply(&mut self, Use { at, op }: Use, value: Value) {
        match (op, value) {
            _ if self.is_of_sibling(value, at.node) => {}
            (Op::Call(len, ty), Value::Fn(node)) => {
                let Some(to) = self.instance(node) else {
                    return;
                };
                let to = (self.world.linked(to.0)).map_or(to, |it| (it, Args::default()));
                match len {
                    _ if !self.fits(to.0, ty) => {}
                    None => self.call_back(at, to),
                    Some(_) => self.enter(at, to, Edge::Pointer),
                }
            }
            (Op::Call(None, pointer), Value::Ty(_))
                if matches!(self.types.kind(pointer), TyKind::FnPtr(..)) => {}
            (Op::Call(None, _), Value::Ty(ty)) => {
                for to in self.callables(self.peel(ty)) {
                    self.call_back(at, to);
                }
            }
            (Op::Method(item, args), Value::Ty(ty)) => {
                let args = self.with_self(args, ty);
                let of_trait = self.trait_of(item);
                if of_trait.is_some_and(|it| !self.types.candidates(it, &args).is_empty()) {
                    for to in self.resolve(item, &args) {
                        self.enter(at, to, Edge::Virtual);
                    }
                } else if !self.world.is_member(item) {
                    self.call_out_of_sight(at, item, &args);
                }
            }
            (Op::Methods(of_trait, args), Value::Ty(ty)) => {
                let args = self.with_self(args, ty);
                self.oblige(at, of_trait, &args, None, 0);
            }
            (Op::Drop(of), Value::Ty(ty)) if self.flow.is_behind.contains(&(of, ty)) => {
                self.drop(at, ty, None);
            }
            _ => {}
        }
    }

    /// Whether the function can be called through a pointer of the type.
    fn fits(&self, def: Def, pointer: Ty) -> bool {
        let (Some(func), TyKind::FnPtr(inputs, _)) =
            (self.world.func(def), self.types.kind(pointer))
        else {
            return true;
        };
        let skipped = usize::from(self.world.def(def).kind == DefKind::Closure);
        let is_number = |ty| match self.types.kind(ty) {
            TyKind::Bool | TyKind::Int(_, 1..) | TyKind::Float(_) => Some(true),
            TyKind::Ref(..) | TyKind::Ptr(..) => Some(false),
            _ => None,
        };
        let borrowed = |ty| match self.types.kind(ty) {
            TyKind::Ref(_, to) => match self.types.kind(*to) {
                TyKind::Adt(def, _) => Some(*def),
                _ => None,
            },
            _ => None,
        };
        let agree = |(&a, &b)| {
            is_number(a).zip(is_number(b)).is_none_or(|it| it.0 == it.1)
                && borrowed(a).zip(borrowed(b)).is_none_or(|it| it.0 == it.1)
        };
        func.inputs.len() == inputs.len() + skipped
            && func.inputs[skipped..].iter().zip(inputs).all(agree)
    }

    /// What nothing was seen to get to can be anything that becomes its type.
    pub fn fall_back(&mut self) {
        for cell in 0..self.flow.cells.len() {
            if !self.flow.cells[cell].values.is_empty() {
                continue;
            }
            for it in self.flow.cells[cell].uses.clone() {
                match it.op {
                    Op::Method(_, args) | Op::Methods(_, args) => {
                        if let Some(ty) = crate::first_ty(self.types.args(args)) {
                            self.watch_all(it, ty);
                        }
                    }
                    Op::Drop(Some(of)) if !is_fn_trait(self.world.path(of)) => {
                        self.watch_behind(it, Some(of));
                    }
                    Op::Call(len, ty)
                        if len.is_some() || matches!(self.types.kind(ty), TyKind::FnPtr(..)) =>
                    {
                        self.blind.extend(self.def_of(it.at.node));
                        let is_telling = matches!(self.types.kind(ty), TyKind::FnPtr(inputs, _)
                            if inputs.iter().any(|&it| self.carriers.is_ours(it)));
                        let same = self.flow.of_type.get(&ty).filter(|_| is_telling);
                        for node in same.cloned().unwrap_or_default() {
                            self.apply(it, Value::Fn(node));
                        }
                    }
                    Op::Call(..) | Op::Drop(_) => {}
                }
            }
        }
        self.settle();
    }

    /// The parameters and captures of `func` that the cell gets all its values from.
    fn passed_in(&self, func: Def, cell: u32) -> Option<Vec<u32>> {
        let params = 1..=self.world.func(func)?.inputs.len() as Local;
        let (mut found, mut seen, mut queue) = (Vec::new(), vec![cell], vec![cell]);
        while let Some(cell) = queue.pop() {
            let data = &self.flow.cells[cell as usize];
            match data.name {
                _ if data.is_source || seen.len() > 64 => return None,
                Cell::Local(def, local) if def == func && params.contains(&local) => {
                    found.push(cell);
                }
                Cell::Capture(def, _) if def == func => found.push(cell),
                Cell::Local(def, _) if def == func => {
                    for &from in &data.from {
                        if !seen.contains(&from) {
                            seen.push(from);
                            queue.push(from);
                        }
                    }
                }
                _ => return None,
            }
        }
        (!found.is_empty()).then_some(found)
    }

    /// A function that calls what it is given runs, for each caller, what that caller gives.
    pub fn hoist(&mut self) {
        let mut callers: Vec<Vec<(At, Edge)>> = vec![Vec::new(); self.nodes.len()];
        for (node, steps) in (0..).zip(&mut self.steps) {
            steps.sort_unstable();
            steps.dedup();
            for &Step { site, to, edge, .. } in steps.iter() {
                callers[to as usize].push((At { node, site }, edge));
            }
        }
        let mut queue: Vec<(At, u32, Vec<u32>)> = Vec::new();
        for (cell, data) in (0..).zip(&self.flow.cells) {
            let calls = |it: &&Use| matches!(it.op, Op::Call(..) | Op::Method(..));
            for Use { at, .. } in data.uses.iter().filter(calls) {
                let steps = self.steps[at.node as usize].iter();
                let steps = steps.filter(|it| it.site == at.site && it.edge != Edge::Direct);
                queue.push((*at, cell, steps.map(|it| it.to).collect()));
            }
        }
        let mut done = FastSet::default();
        while let Some((at, cell, wanted)) = queue.pop() {
            let Some(givers) = self.givers(&callers, at.node, cell) else {
                continue;
            };
            for step in &mut self.steps[at.node as usize] {
                step.is_passed_in |= step.site == at.site && wanted.contains(&step.to);
            }
            for (caller, cell) in givers {
                let is_new =
                    |&to: &u32| self.gives(caller, cell, to) && done.insert((caller, cell, to));
                let given: Vec<u32> = wanted.iter().copied().filter(is_new).collect();
                if !given.is_empty() {
                    (given.iter()).for_each(|&it| self.step(caller, it, Edge::Callback));
                    queue.push((caller, cell, given));
                }
            }
        }
    }

    /// The calls that lead to `node`, each with what it gives the cell, if that is all that the
    /// cell gets.
    fn givers(&self, callers: &[Vec<(At, Edge)>], node: u32, cell: u32) -> Option<Vec<(At, u32)>> {
        let func = self.def_of(node)?;
        let skipped = Local::from(self.world.def(func).kind == DefKind::Closure);
        let mut found = Vec::new();
        for source in self.passed_in(func, cell)? {
            let from = &self.flow.cells[source as usize].from;
            for &(caller, edge) in &callers[node as usize] {
                let inputs = self.site(caller).map_or(&[][..], |it| &it.inputs);
                let cells = inputs
                    .iter()
                    .map(|it| self.flow.numbers.get(&it.1?).copied());
                match (self.flow.cells[source as usize].name, edge) {
                    (Cell::Capture(..), Edge::Value) => {
                        for at in self.lenders(caller, func)? {
                            found.extend(from.iter().map(|&it| (at, it)));
                        }
                    }
                    (Cell::Capture(..), _) | (_, Edge::Value) => {}
                    (Cell::Local(_, param), Edge::Direct | Edge::Virtual | Edge::Pointer) => {
                        let mut cells = cells.skip(param.saturating_sub(1 + skipped) as usize);
                        found.extend(cells.next().flatten().map(|it| (caller, it)));
                    }
                    _ => found.extend(cells.flatten().map(|it| (caller, it))),
                }
            }
        }
        Some(found)
    }

    /// The calls that are given the closure which `made` makes, if it runs in those alone.
    fn lenders(&self, made: At, closure: Def) -> Option<Vec<At>> {
        let world = self.world;
        let is_it =
            |ty| matches!(world.ty(world.peel_refs(ty)), TyKind::Closure(it, _) if *it == closure);
        let sites = &self.sites[self.def_of(made.node)?.0 as usize]
            .as_ref()?
            .sites;
        let given = (0..)
            .zip(sites)
            .filter(|it| it.1.inputs.iter().any(|it| is_it(it.0)));
        let given: Vec<At> = given
            .map(|it| At {
                node: made.node,
                site: it.0,
            })
            .collect();
        (!given.is_empty() && given.iter().all(|&it| self.runs_there(it, closure))).then_some(given)
    }

    /// Whether the call gets to the closure in a few steps that the types decide.
    fn runs_there(&self, at: At, closure: Def) -> bool {
        let steps = self.steps[at.node as usize]
            .iter()
            .filter(|it| it.site == at.site);
        let mut nodes: Vec<u32> = steps.map(|it| it.to).collect();
        for _ in 0..6 {
            if nodes.iter().any(|&it| self.def_of(it) == Some(closure)) {
                return true;
            }
            let is_generic = |it: &&u32| {
                self.instance(**it)
                    .is_some_and(|it| it.1 != Args::default())
            };
            let steps = nodes
                .iter()
                .filter(is_generic)
                .flat_map(|&it| &self.steps[it as usize]);
            let steps = steps.filter(|it| !matches!(it.edge, Edge::Value | Edge::Pointer));
            nodes = steps.map(|it| it.to).take(256).collect();
        }
        false
    }

    /// Whether a use of what the cell holds can lead to the node.
    fn gives(&self, caller: At, cell: u32, node: u32) -> bool {
        let world = self.world;
        let Node::Item((def, _)) = self.nodes[node as usize] else {
            return true;
        };
        let self_ty = world.func(def).and_then(|it| it.self_ty);
        let self_ty = self_ty.map(|it| world.ty(world.peel_refs(it)));
        let gives = |&value: &Value| match value {
            _ if self.is_of_sibling(value, caller.node) => false,
            Value::Fn(it) => {
                it == node || self.def_of(it).and_then(|it| world.linked(it)) == Some(def)
            }
            Value::Ty(ty) => match (self.types.kind(self.peel(ty)), self_ty) {
                (TyKind::FnDef(it, _) | TyKind::Closure(it, _), _) => *it == def,
                (TyKind::Adt(a, _), Some(TyKind::Adt(b, _))) => a == b,
                _ => true,
            },
        };
        self.flow.cells[cell as usize].values.iter().any(gives)
    }
}
