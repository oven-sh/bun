//! Follows function pointers and `dyn` values to where they are called.

use super::Edge;
use super::build::{At, Builder, Step};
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
    Method(Def, Args, Edge),
    /// Any method of the trait.
    Methods(Def, Args),
    /// Of `dyn` this trait.
    Drop(Option<Def>),
    /// See [`Builder::lend`].
    Lend,
    /// Of a `thread_local!`.
    Init,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(super) struct Use {
    pub at: At,
    pub op: Op,
}

/// With [`Step::by`].
type Callers = Vec<Vec<(At, Edge, Option<u32>)>>;

type Givers = (Vec<(At, u32)>, Vec<At>);

/// With the cell.
type UseOf = (Use, Option<u32>);

struct CellData {
    name: Cell,
    values: Vec<Value>,
    to: Vec<u32>,
    from: Vec<u32>,
    uses: Vec<Use>,
    /// Whether it gets more than what the callers' arguments and the body's own cells hold.
    is_source: bool,
    /// Whether it gets what a call further up passes to generic code.
    is_lent: bool,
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
    /// With whether that is only for a borrow.
    is_behind: FastMap<(Option<Def>, Ty), bool>,
    /// What `dyn` the trait is cast to, and whether only for a borrow.
    upcasts: FastMap<Option<Def>, Vec<(Option<Def>, bool)>>,
    /// The drops of a `dyn` that the type is not known to be behind yet.
    waiting: FastMap<(Option<Def>, Ty), Vec<UseOf>>,
    /// The uses that a value of the right kind got to.
    served: FastSet<UseOf>,
    /// The generic functions that make each value, and their instances that do.
    makers: FastMap<Value, Vec<Def>>,
    made_in: FastSet<(Value, Def)>,
    made_by: FastSet<(Value, Instance)>,
    /// The uses that leave a value to the instance that made it.
    skipped: FastMap<(Value, Def), Vec<UseOf>>,
    /// The cell and the value in it whose use is being followed.
    pub leader: Option<(u32, Value)>,
    /// The nodes that a use of the value leads to.
    pub led: FastSet<(Value, u32)>,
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
                is_lent: false,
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

    pub fn fill_unseen(&mut self, name: Cell) {
        let cell = self.cell(name);
        self.cells[cell as usize].is_source = true;
    }

    pub fn fill_lent(&mut self, name: Cell) {
        let cell = self.cell(name);
        self.cells[cell as usize].is_lent = true;
    }

    pub fn leading(&self) -> Option<Cell> {
        Some(self.cells[self.leader?.0 as usize].name)
    }

    pub fn size(&self) -> [usize; 3] {
        [
            self.has_use.len(),
            self.has_flow.len(),
            self.has_value.len(),
        ]
    }

    pub fn each(&self) -> impl Iterator<Item = (Cell, Value)> {
        (self.cells.iter()).flat_map(|cell| cell.values.iter().map(|&it| (cell.name, it)))
    }

    pub fn held(&self, cell: Cell) -> &[Value] {
        (self.numbers.get(&cell)).map_or(&[], |&it| &self.cells[it as usize].values)
    }
}

impl Builder<'_> {
    fn root(&self, (def, args): Instance) -> Instance {
        (self.world.root(def), self.types.alike(args))
    }

    /// The instances of a function share its cells, and each uses what it has made itself, unless
    /// that comes back by way of a parameter, a field, a static or a call.
    fn is_of_sibling(&self, value: Value, node: u32) -> bool {
        let user = self.instance(node).filter(|it| it.1 != Args::default());
        user.map(|it| self.root(it)).is_some_and(|user| {
            self.flow.made_in.contains(&(value, user.0))
                && !self.flow.made_by.contains(&(value, user))
        })
    }

    fn share(&mut self, value: Value, cell: u32) {
        let makers = match self.flow.cells[cell as usize].name {
            _ if !self.flow.makers.contains_key(&value) => return,
            Cell::Capture(..) | Cell::Site(..) => return,
            Cell::Local(def, RETURN) if self.is_place(def) => self.flow.makers[&value].clone(),
            Cell::Local(def, local) => {
                let params = self.world.func(def).map_or(0, |it| it.inputs.len());
                let root = self.world.root(def);
                // Another instance can call a closure and get what it returns.
                let first = if root == def { 1 } else { RETURN };
                let is_open = (first..=params as Local).contains(&local);
                is_open.then_some(root).into_iter().collect()
            }
            Cell::Field(_) => self.flow.makers[&value].clone(),
        };
        makers.into_iter().for_each(|it| self.share_in(value, it));
    }

    fn share_in(&mut self, value: Value, maker: Def) {
        if self.flow.made_in.remove(&(value, maker)) {
            for (it, cell) in self
                .flow
                .skipped
                .remove(&(value, maker))
                .unwrap_or_default()
            {
                self.apply(it, cell, value);
            }
        }
    }

    /// For the functions that can get back what they return.
    fn share_returned(&mut self) {
        let mut comes_back = FastMap::default();
        for (value, maker) in self.flow.skipped.keys().copied().collect::<Vec<_>>() {
            if self.flow.held(Cell::Local(maker, RETURN)).contains(&value)
                && *(comes_back.entry(maker)).or_insert_with(|| self.comes_back(maker))
            {
                self.share_in(value, maker);
            }
        }
    }

    fn comes_back(&self, func: Def) -> bool {
        let start = self.flow.numbers[&Cell::Local(func, RETURN)];
        let (mut seen, mut queue) = (FastSet::default(), vec![start]);
        while let Some(cell) = queue.pop() {
            let data = &self.flow.cells[cell as usize];
            match data.name {
                Cell::Local(def, _) if cell != start && self.world.root(def) == func => {
                    return true;
                }
                _ => queue.extend(data.to.iter().filter(|&&it| seen.insert(it))),
            }
        }
        false
    }

    pub fn make(&mut self, value: Value, into: Cell, maker: Instance) {
        if maker.1 != Args::default() {
            let maker = self.root(maker);
            let makers = self.flow.makers.entry(value).or_default();
            if !makers.contains(&maker.0) {
                makers.push(maker.0);
                self.flow.made_in.insert((value, maker.0));
            }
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
    pub fn mix(&mut self, inputs: &[(Ty, Cell)], output: Option<(Ty, Cell)>) {
        let (world, carriers) = (self.world, self.carriers);
        for &(ty, cell) in inputs {
            let agrees = |it: &(Ty, Cell)| carriers.agree(world, ty, it.0);
            if let Some((_, output)) = output.filter(agrees) {
                self.connect_as(cell, output, ty);
            }
            if carriers.is_alias(world, ty) {
                (inputs.iter().filter(|it| agrees(it))).for_each(|it| self.connect(it.1, cell));
            }
        }
    }

    /// False if there is nothing left to pass on.
    pub fn pass_on(&mut self) -> bool {
        let Some((cell, value)) = self.flow.arrived.pop() else {
            return false;
        };
        self.share(value, cell);
        for n in 0..self.flow.cells[cell as usize].to.len() {
            self.flow.put(self.flow.cells[cell as usize].to[n], value);
        }
        for n in 0..self.flow.cells[cell as usize].uses.len() {
            self.apply(self.flow.cells[cell as usize].uses[n], Some(cell), value);
        }
        true
    }

    pub fn unsize(&mut self, from: Ty, to: Ty, into: Cell, maker: Instance, is_borrowed: bool) {
        match (self.types.kind(from), self.types.kind(to)) {
            (&TyKind::Dyn(from), &TyKind::Dyn(to)) => {
                let known = self.flow.upcasts.entry(from).or_default();
                if !known.contains(&(to, is_borrowed)) {
                    known.push((to, is_borrowed));
                    let tys = self.flow.behind.get(&from).map(|it| it.0.clone());
                    for ty in tys.into_iter().flatten() {
                        self.put_behind(to, ty, is_borrowed || self.flow.is_behind[&(from, ty)]);
                    }
                }
            }
            (_, &TyKind::Dyn(principal)) => {
                self.make(Value::Ty(from), into, maker);
                self.put_behind(principal, from, is_borrowed);
            }
            (a, b) => {
                for (from, to) in parts(a).into_iter().zip(parts(b)) {
                    if from != to {
                        self.unsize(from, to, into, maker, is_borrowed);
                    }
                }
            }
        }
    }

    pub fn put_behind(&mut self, principal: Option<Def>, ty: Ty, is_borrowed: bool) {
        let before = self.flow.is_behind.get(&(principal, ty)).copied();
        if before.is_none_or(|it| it && !is_borrowed) {
            self.flow.is_behind.insert((principal, ty), is_borrowed);
            let (tys, uses) = self.flow.behind.entry(principal).or_default();
            tys.extend(before.is_none().then_some(ty));
            for it in uses.clone() {
                self.apply(it, None, Value::Ty(ty));
            }
            for (it, cell) in self
                .flow
                .waiting
                .remove(&(principal, ty))
                .unwrap_or_default()
            {
                self.apply(it, cell, Value::Ty(ty));
            }
            for (up, borrows) in self
                .flow
                .upcasts
                .get(&principal)
                .cloned()
                .unwrap_or_default()
            {
                self.put_behind(up, ty, is_borrowed || borrows);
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
                self.apply(it, Some(cell), self.flow.cells[cell as usize].values[n]);
            }
        }
    }

    fn watch_all(&mut self, it: Use, ty: Ty) {
        let is_fn = |it: Option<Def>| it.is_some_and(|it| is_fn_trait(self.world.path(it)));
        if let &TyKind::Dyn(of) = self.types.kind(ty)
            && (!is_fn(of) || matches!(it.op, Op::Drop(_)))
        {
            self.watch_behind(it, of);
        }
    }

    fn watch_behind(&mut self, it: Use, principal: Option<Def>) {
        if self.flow.has_use.insert((it, Err(principal))) {
            let (tys, uses) = self.flow.behind.entry(principal).or_default();
            uses.push(it);
            for ty in tys.clone() {
                self.apply(it, None, Value::Ty(ty));
            }
        }
    }

    fn with_self(&mut self, args: Args, ty: Ty) -> Vec<Arg> {
        let rest = self.types.args(args).iter().skip(1).copied();
        [Arg::Ty(ty)].into_iter().chain(rest).collect()
    }

    fn apply(&mut self, it: Use, cell: Option<u32>, value: Value) {
        if self.is_of_sibling(value, it.at.node) {
            let user = self.def_of(it.at.node).unwrap_or_default();
            let key = (value, self.world.root(user));
            return self.flow.skipped.entry(key).or_default().push((it, cell));
        }
        let leader = std::mem::replace(&mut self.flow.leader, cell.map(|it| (it, value)));
        if self.follow(it, cell, value) {
            self.flow.served.insert((it, cell));
        }
        self.flow.leader = leader;
    }

    /// False if the value is of another kind, or only points to another `dyn`.
    fn follow(&mut self, Use { at, op }: Use, cell: Option<u32>, value: Value) -> bool {
        let name = cell.map(|it| self.flow.cells[it as usize].name);
        match (op, value) {
            (Op::Call(len, ty), Value::Fn(node)) => {
                let Some(to) = self.instance(node) else {
                    return false;
                };
                let to = (self.world.linked(to.0)).map_or(to, |it| (it, Args::default()));
                let is_plain = self.has_body(to.0) && self.trait_of(to.0).is_none();
                match len {
                    _ if !self.fits(to.0, ty) => return false,
                    Some(_) if is_plain => self.enter(at, to, Edge::Pointer),
                    _ => self.run_value(at, to),
                }
            }
            (Op::Init, Value::Fn(node)) => {
                let is_init = |it: &Instance| self.is_place(self.world.root(it.0));
                if let Some(to) = self.instance(node).filter(is_init) {
                    self.call_back(at, to);
                }
            }
            (Op::Lend, Value::Fn(node)) => {
                self.def_of(node).inspect(|&it| self.lend(at, it));
            }
            (Op::Lend, Value::Ty(ty)) => {
                (self.callables(self.peel(ty)).iter()).for_each(|it| self.lend(at, it.0));
            }
            (Op::Call(None, pointer), Value::Ty(_))
                if matches!(self.types.kind(pointer), TyKind::FnPtr(..)) =>
            {
                return false;
            }
            (Op::Call(None, _), Value::Ty(ty)) => {
                for to in self.callables(self.peel(ty)) {
                    let skipped = usize::from(self.world.def(to.0).kind == DefKind::Closure);
                    let takes = self
                        .world
                        .func(to.0)
                        .map(|it| it.inputs.len().saturating_sub(skipped));
                    if takes.zip(self.arity(at)).is_none_or(|it| it.0 == it.1) {
                        self.run_value(at, to);
                    }
                }
            }
            (Op::Method(item, args, edge), Value::Ty(ty)) => {
                let args = self.with_self(args, ty);
                let of_trait = self.trait_of(item);
                if of_trait.is_some_and(|it| !self.types.candidates(it, &args).is_empty()) {
                    for to in self.resolve(item, &args) {
                        match edge {
                            Edge::Virtual => self.enter(at, to, edge),
                            _ => self.call_back(at, to),
                        }
                        if !self.has_body(to.0) {
                            self.call_out_of_sight(at, item, &args);
                        }
                    }
                } else if !self.world.is_member(item) {
                    self.call_out_of_sight(at, item, &args);
                } else {
                    return false;
                }
            }
            (Op::Methods(of_trait, args), Value::Ty(ty)) => {
                let args = self.with_self(args, ty);
                self.oblige(at, of_trait, &args, name, 0);
            }
            (Op::Drop(of), Value::Ty(ty)) => match (self.flow.is_behind.get(&(of, ty)), cell) {
                (Some(false), _) | (Some(true), Some(_)) => self.drop(at, ty, name),
                (Some(true) | None, None) => return false,
                (None, Some(_)) => {
                    let waiting = self.flow.waiting.entry((of, ty)).or_default();
                    waiting.push((Use { at, op }, cell));
                    return false;
                }
            },
            _ => return false,
        }
        !matches!(value, Value::Ty(ty) if matches!(self.types.kind(self.peel(ty)), TyKind::Dyn(_)))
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
        let is_transparent =
            |it| (self.world.adt(it)).is_some_and(|it| it.repr.has(Repr::TRANSPARENT));
        let borrowed = |ty| match self.types.kind(ty) {
            TyKind::Ref(_, to) => match self.types.kind(*to) {
                TyKind::Adt(def, _) => Some(*def).filter(|&it| !is_transparent(it)),
                _ => None,
            },
            _ => None,
        };
        let agree = |(&a, &b)| {
            is_number(a).zip(is_number(b)).is_none_or(|it| it.0 == it.1)
                && borrowed(a).zip(borrowed(b)).is_none_or(|it| it.0 == it.1)
        };
        let last = func.inputs.last().map(|&it| self.world.adt_path(it));
        let rest = usize::from(last == Some("core::ffi::va_list::VaList"));
        (func.inputs.len() - rest..=func.inputs.len()).contains(&(inputs.len() + skipped))
            && func.inputs[skipped..].iter().zip(inputs).all(agree)
    }

    /// What nothing was seen to get to can be anything that becomes its type. What gets a value
    /// in sight is taken to get none out of sight.
    pub fn fall_back(&mut self) {
        self.share_returned();
        self.settle();
        for cell in 0..self.flow.cells.len() {
            for it in self.flow.cells[cell].uses.clone() {
                match it.op {
                    _ if self.flow.served.contains(&(it, Some(cell as u32))) => {}
                    Op::Method(_, args, _) | Op::Methods(_, args) => {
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
                        let is_telling = matches!(self.types.kind(ty), TyKind::FnPtr(inputs, _)
                            if inputs.iter().any(|&it| self.carriers.is_ours(it)));
                        let same = self.flow.of_type.get(&ty).filter(|_| is_telling);
                        for node in same.cloned().unwrap_or_default() {
                            self.apply(it, None, Value::Fn(node));
                        }
                    }
                    Op::Call(..) | Op::Drop(_) | Op::Lend | Op::Init => {}
                }
            }
        }
        self.settle();
    }

    /// The parameters and captures of `func` that the cell gets all its values from.
    fn passed_in(&self, func: Def, cell: u32) -> Option<Vec<u32>> {
        let params = 1..=self.world.func(func)?.inputs.len() as Local;
        let sites = self.sites[func.0 as usize].as_ref()?;
        let (mut found, mut seen, mut queue) = (Vec::new(), vec![cell], vec![cell]);
        while let Some(cell) = queue.pop() {
            let data = &self.flow.cells[cell as usize];
            let is_given = match data.name {
                _ if data.is_source || seen.len() > 64 => return None,
                Cell::Local(def, local) if def == func => params.contains(&local),
                Cell::Capture(def, _) if def == func => true,
                _ => return None,
            };
            if is_given {
                if sites.sites.iter().any(|it| it.output == Some(data.name)) {
                    return None;
                }
                found.push(cell);
            }
            for &from in &data.from {
                let flow = (self.flow.cells[from as usize].name, data.name);
                if !seen.contains(&from) && (!is_given || sites.flows.contains(&flow)) {
                    seen.push(from);
                    queue.push(from);
                }
            }
        }
        (!found.is_empty()).then_some(found)
    }

    /// A function that calls what it is given runs, for each caller, what that caller gives.
    pub fn hoist(&mut self) {
        let mut callers: Callers = vec![Vec::new(); self.nodes.len()];
        for (node, steps) in (0..).zip(&mut self.steps) {
            steps.sort_unstable();
            steps.dedup();
            for &Step {
                site, to, edge, by, ..
            } in steps.iter()
            {
                callers[to as usize].push((At { node, site }, edge, by));
            }
        }
        let mut queue: Vec<(At, u32, Vec<u32>)> = Vec::new();
        for (cell, data) in (0..).zip(&self.flow.cells) {
            let calls = |it: &&Use| matches!(it.op, Op::Call(..) | Op::Method(..) | Op::Init);
            for Use { at, .. } in data.uses.iter().filter(calls) {
                let steps = self.steps[at.node as usize].iter();
                let steps = steps.filter(|it| it.site == at.site && it.by == Some(cell));
                queue.push((*at, cell, steps.map(|it| it.to).collect()));
            }
        }
        let mut done = FastSet::default();
        while let Some((at, cell, wanted)) = queue.pop() {
            let Some((givers, between)) = self.givers(&callers, at.node, cell, 0) else {
                continue;
            };
            for step in &mut self.steps[at.node as usize] {
                step.is_passed_in |=
                    (step.site, step.by) == (at.site, Some(cell)) && wanted.contains(&step.to);
            }
            let step = |at: At, to, by: Option<u32>| Step {
                site: at.site,
                to,
                edge: Edge::Callback,
                is_passed_in: by.is_none(),
                by,
            };
            for at in between {
                let steps = wanted.iter().map(|&it| step(at, it, None));
                self.steps[at.node as usize].extend(steps);
            }
            for (caller, cell) in givers {
                let is_new =
                    |&to: &u32| self.gives(caller, cell, to) && done.insert((caller, cell, to));
                let given: Vec<u32> = wanted.iter().copied().filter(is_new).collect();
                if !given.is_empty() {
                    let steps = given.iter().map(|&it| step(caller, it, Some(cell)));
                    self.steps[caller.node as usize].extend(steps);
                    queue.push((caller, cell, given));
                }
            }
        }
    }

    /// The calls that lead to `node`, each with what it gives the cell, if that is all that the
    /// cell gets. For a closure, also the calls between it and the body that makes it.
    fn givers(&self, callers: &Callers, node: u32, cell: u32, depth: u8) -> Option<Givers> {
        let func = self.def_of(node).filter(|_| depth < 3)?;
        let skipped = Local::from(self.world.def(func).kind == DefKind::Closure);
        let (mut found, mut between) = (Vec::new(), Vec::new());
        for source in self.passed_in(func, cell)? {
            let data = &self.flow.cells[source as usize];
            let (Cell::Local(_, param), false) = (data.name, data.is_lent) else {
                let (lenders, way) = self.lenders(callers, node, depth)?;
                for &from in &data.from {
                    let owns = |it: &&At| match self.flow.cells[from as usize].name {
                        Cell::Local(def, _) | Cell::Capture(def, _) => {
                            self.def_of(it.node) == Some(def)
                        }
                        Cell::Site(node, _) => it.node == node,
                        Cell::Field(_) => false,
                    };
                    let mut givers = Vec::from_iter(way.iter().chain(&lenders).filter(owns));
                    if givers.is_empty() || !data.is_lent {
                        givers = Vec::from_iter(&lenders);
                    }
                    found.extend(givers.into_iter().map(|&it| (it, from)));
                }
                between.extend(way);
                between.extend(lenders.into_iter().filter(|_| data.is_lent));
                continue;
            };
            for &(caller, edge, _) in &callers[node as usize] {
                let inputs = self.site(caller).map_or(&[][..], |it| &it.inputs);
                let cells = inputs
                    .iter()
                    .map(|it| self.flow.numbers.get(&it.1?).copied());
                match edge {
                    Edge::Value => {}
                    Edge::Direct | Edge::Virtual | Edge::Pointer => {
                        let mut cells = cells.skip(param.saturating_sub(1 + skipped) as usize);
                        found.extend(cells.next().flatten().map(|it| (caller, it)));
                    }
                    _ => {
                        let between = Cell::Site(caller.node, caller.site);
                        let cells = cells.chain([self.flow.numbers.get(&between).copied()]);
                        found.extend(cells.flatten().map(|it| (caller, it)));
                    }
                }
            }
        }
        Some((found, between))
    }

    /// The calls that run the closure in the body that makes it, and those on the way from there,
    /// if nothing else runs it.
    fn lenders(&self, callers: &Callers, closure: u32, depth: u8) -> Option<(Vec<At>, Vec<At>)> {
        let mut made = callers[closure as usize].iter();
        let maker = made.find(|it| it.1 == Edge::Value)?.0.node;
        let root = self.world.root(self.def_of(maker)?);
        let calls_of = |node: u32| {
            let calls = callers[node as usize]
                .iter()
                .filter(|it| it.1 != Edge::Value);
            calls.map(move |&(at, _, by)| (at, by, node))
        };
        let (mut found, mut between, mut seen) = (Vec::new(), Vec::new(), FastSet::default());
        let mut queue: Vec<_> = calls_of(closure).collect();
        while let Some((at, by, to)) = queue.pop() {
            let (def, args) = self.instance(at.node)?;
            let given = by.filter(|&it| !self.is_made_in(def, it));
            if between.len() > 64 || at.node == maker && given.is_some() {
                return None;
            } else if at.node == maker {
                found.push(at);
            } else if !seen.insert((at, by, to)) {
                continue;
            } else if let Some(given) = given {
                let (mut givers, more) = self.givers(callers, at.node, given, depth + 1)?;
                givers.retain(|it| self.gives(it.0, it.1, to));
                if !givers.is_empty() {
                    between.extend(more.into_iter().chain([at]));
                }
                queue.extend(givers.into_iter().map(|it| (it.0, Some(it.1), to)));
            } else if args != Args::default() || self.world.root(def) == root {
                between.push(at);
                queue.extend(calls_of(at.node));
            } else {
                return None;
            }
        }
        Some((found, between))
    }

    /// Whether all that the cell holds is what this run of the body has made.
    fn is_made_in(&self, func: Def, cell: u32) -> bool {
        let params = 1..=self.world.func(func).map_or(0, |it| it.inputs.len()) as Local;
        let (mut seen, mut queue) = (vec![cell], vec![cell]);
        while let Some(cell) = queue.pop() {
            let data = &self.flow.cells[cell as usize];
            match data.name {
                _ if data.values.is_empty() => continue,
                Cell::Local(def, local) if def == func && !params.contains(&local) => {}
                _ => return false,
            }
            for &from in &data.from {
                if !seen.contains(&from) {
                    seen.push(from);
                    queue.push(from);
                }
            }
        }
        true
    }

    /// Whether a use of what the cell holds can lead to the node.
    fn gives(&self, caller: At, cell: u32, node: u32) -> bool {
        let gives = |&it: &Value| {
            self.flow.led.contains(&(it, node)) && !self.is_of_sibling(it, caller.node)
        };
        self.flow.cells[cell as usize].values.iter().any(gives)
    }
}
