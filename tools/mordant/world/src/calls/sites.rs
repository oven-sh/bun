//! What a body does that runs other code, and where it moves function pointers and `dyn` values.

use super::types::parts;
use crate::ir::*;
use crate::{FastMap, FieldId, World};

/// Where a function pointer or a `dyn` value is kept. All values of a struct share its fields. A
/// reference, a container or a wrapper is one with what it holds.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub(super) enum Cell {
    /// What a constant or a static holds is what its body returns.
    Local(Def, Local),
    Field(FieldId),
    Capture(Def, u32),
}

pub(super) type Held = (Ty, Option<Cell>);

pub(super) enum Action {
    /// A call of a function without parameters that moves no pointers, or of one that knows
    /// nothing of the workspace.
    Plain(Def),
    Call {
        def: Def,
        args: Box<[Arg]>,
        resolved: Option<Def>,
    },
    Pointer(Held),
    Drop(Held),
    /// Names a function, a closure, a constant or a static as a value.
    Name(Def, Box<[Arg]>, Option<Cell>),
    /// Makes a pointer of a function or a closure.
    Reify {
        from: Ty,
        to: Ty,
        into: Cell,
    },
    Unsize {
        from: Ty,
        to: Ty,
        into: Cell,
    },
}

pub(super) struct Site {
    pub block: Block,
    /// Whether the body can return after it.
    pub returns: bool,
    /// Whether it can return something else than an `Err`.
    pub succeeds: bool,
    pub is_doomed: bool,
    pub action: Action,
    /// The arguments of a call.
    pub inputs: Box<[Held]>,
    pub output: Option<Cell>,
    pub output_ty: Ty,
}

#[derive(Default)]
pub(super) struct Sites {
    pub sites: Vec<Site>,
    /// From the first to the second.
    pub flows: Vec<(Cell, Cell)>,
    /// Functions in the values of constants.
    pub stored: Vec<(Def, Cell)>,
    /// The blocks that branch on a constant which depends on a parameter.
    pub decided: Vec<(Block, BlockData)>,
    /// Of each block, if `decided` has any.
    pub successors: Vec<Vec<Block>>,
}

pub(super) struct Carriers {
    /// For each type, whether a value of it can be or hold a function pointer or a `dyn` value.
    carries: Vec<bool>,
    /// For each type, whether code that is given it can get to code of the workspace.
    is_ours: Vec<bool>,
    /// The parameters that have to be callable, for each function.
    callable: FastMap<Def, Vec<Ty>>,
}

pub(super) fn is_fn_trait(path: &str) -> bool {
    path.starts_with("core::ops::function::Fn") || path.starts_with("core::ops::async_function::")
}

impl Carriers {
    pub fn new(world: &World) -> Self {
        let (mut carries, mut is_ours) = (Vec::<bool>::new(), Vec::<bool>::new());
        let is_void = |ty| {
            matches!(world.ty(ty), TyKind::Tuple(items) if items.is_empty())
                || world.adt_path(ty) == "core::ffi::c_void"
        };
        for ty in world.tys() {
            let (kind, parts) = (world.ty(ty), parts(world.ty(ty)));
            let any = |known: &[bool]| parts.iter().any(|it| known[it.0 as usize]);
            carries.push(match kind {
                TyKind::FnPtr(..) | TyKind::Dyn(_) => true,
                TyKind::Ptr(_, to) if is_void(*to) => true,
                TyKind::Adt(def, _) if matches!(world.name(*def), "AtomicPtr" | "NonNull") => {
                    parts.iter().any(|&it| is_void(it)) || any(&carries)
                }
                TyKind::Closure(..) | TyKind::FnDef(..) => false,
                _ => any(&carries),
            });
            is_ours.push(match kind {
                TyKind::Adt(def, _) | TyKind::Foreign(def) => {
                    world.is_member(*def) || any(&is_ours)
                }
                TyKind::Closure(..) | TyKind::FnDef(..) | TyKind::FnPtr(..) | TyKind::Dyn(_) => {
                    true
                }
                _ => world.flags(ty).has(TyFlags::GENERIC) || any(&is_ours),
            });
        }
        let mut callable: FastMap<Def, Vec<Ty>> = FastMap::default();
        for func in world.funcs() {
            let bounds = world.generics(func.def).map_or(&[][..], |it| &it.bounds);
            let bounds = bounds.iter().filter(|it| is_fn_trait(world.path(it.0)));
            let mut own: Vec<Ty> = bounds.filter_map(|it| crate::first_ty(&it.1)).collect();
            let mut around = func.parent;
            while let Some(parent) = around {
                let bounds = world.generics(parent).map_or(&[][..], |it| &it.bounds);
                let bounds = bounds.iter().filter(|it| is_fn_trait(world.path(it.0)));
                own.extend(bounds.filter_map(|it| crate::first_ty(&it.1)));
                around = world.func(parent).and_then(|it| it.parent);
            }
            if !own.is_empty() {
                callable.insert(func.def, own);
            }
        }
        Carriers {
            carries,
            is_ours,
            callable,
        }
    }

    pub fn is_ours(&self, ty: Ty) -> bool {
        self.is_ours.get(ty.0 as usize).is_none_or(|&it| it)
    }

    /// For a type as `func` writes it.
    pub fn has_in(&self, world: &World, func: Def, ty: Ty) -> bool {
        self.has(ty)
            || world.flags(ty).has(TyFlags::GENERIC)
                && (self.callable.get(&func)).is_some_and(|callable| {
                    let held = world
                        .first_arg(ty)
                        .filter(|_| world.adt_path(ty) == "core::option::Option");
                    callable.contains(&world.peel_refs(held.unwrap_or(ty)))
                })
    }

    pub fn has(&self, ty: Ty) -> bool {
        self.carries.get(ty.0 as usize).is_some_and(|&it| it)
    }

    /// Whether writing through a value of the type changes what another cell holds.
    pub fn is_alias(&self, world: &World, ty: Ty) -> bool {
        match *world.ty(ty) {
            TyKind::Ref(m, to) | TyKind::Ptr(m, to) => {
                let is_fixed = m == Mutability::Not && world.flags(to).has(TyFlags::FREEZE);
                self.has(to) && !is_fixed && !matches!(world.ty(to), TyKind::Dyn(_))
            }
            TyKind::Adt(def, _) if matches!(world.name(def), "Option" | "Result" | "Box") => {
                (parts(world.ty(ty)).iter()).any(|&it| self.is_alias(world, it))
            }
            // A guard, an entry or a shared pointer.
            TyKind::Adt(..) => (parts(world.ty(ty)).iter())
                .any(|&it| self.has(it) && !matches!(world.ty(it), TyKind::Dyn(_))),
            _ => false,
        }
    }
}

struct Scan<'a> {
    world: &'a World,
    carriers: &'a Carriers,
    def: Def,
    body: &'a Body,
    /// The locals of borrowed constants are numbered after those of the body.
    first_local: Local,
    promoted: Vec<Local>,
    /// The integers that are function pointers.
    erased: Vec<bool>,
    out: &'a mut Sites,
}

impl Sites {
    pub fn new(world: &World, carriers: &Carriers, def: Def, body: &Body) -> Sites {
        let mut sites = Sites::default();
        let mut next = body.locals.len() as Local;
        let mut first_local = |it: &Body| {
            next += it.locals.len() as Local;
            next - it.locals.len() as Local
        };
        let promoted: Vec<Local> = body.promoted.iter().map(&mut first_local).collect();
        let bodies = body.promoted.iter().zip(promoted.clone());
        for (body, first_local) in [(body, 0)].into_iter().chain(bodies) {
            let mut scan = Scan {
                world,
                carriers,
                def,
                body,
                first_local,
                promoted: promoted.clone(),
                erased: vec![false; body.locals.len()],
                out: &mut sites,
            };
            scan.run();
        }
        sites.sites.sort_by_key(|it| it.block);
        if world.generics(def).is_some_and(|it| !it.params.is_empty()) {
            let is_open = |it: &Const| match it.value {
                Value::Param(_) => true,
                Value::Unknown => it.item.is_some(),
                _ => false,
            };
            let reads_one = |data: &BlockData| {
                let operands = data.stmts.iter().flat_map(|it| it.kind.operands());
                (operands
                    .chain(data.term.operands())
                    .filter_map(Operand::constant))
                .any(is_open)
            };
            let decided = (body.each_block())
                .filter(|it| matches!(it.1.term, Term::Switch { .. }) && reads_one(it.1));
            sites.decided = decided.map(|it| (it.0, it.1.clone())).collect();
        }
        if !sites.decided.is_empty() {
            sites.successors = body.blocks.iter().map(|it| it.term.successors()).collect();
        }
        sites
    }
}

/// By way of blocks that `passes` accepts.
fn can_return(body: &Body, passes: impl Fn(&BlockData) -> bool) -> Vec<bool> {
    let mut returns = vec![false; body.blocks.len()];
    let mut changed = true;
    while std::mem::take(&mut changed) {
        for (n, data) in body.blocks.iter().enumerate().rev() {
            if !returns[n] && passes(data) {
                returns[n] = matches!(data.term, Term::Return)
                    || (data.term.successors().iter()).any(|&it| returns[it as usize]);
                changed |= returns[n];
            }
        }
    }
    returns
}

/// The blocks that get neither to a `return` nor to a loop, in a function that can.
fn doomed(body: &Body) -> Vec<bool> {
    let mut doomed = vec![false; body.blocks.len()];
    let mut changed = true;
    while std::mem::take(&mut changed) {
        for (n, data) in body.blocks.iter().enumerate().rev() {
            if !doomed[n] && !matches!(data.term, Term::Return) {
                doomed[n] = (data.term.successors().iter()).all(|&it| doomed[it as usize]);
                changed |= doomed[n];
            }
        }
    }
    if doomed.first() == Some(&true) {
        doomed.fill(false);
    }
    doomed
}

impl Scan<'_> {
    fn run(&mut self) {
        let (world, body) = (self.world, self.body);
        for stmt in body.blocks.iter().flat_map(|it| &it.stmts) {
            if let StmtKind::Assign(to, Rvalue::Cast(Cast::PtrToInt | Cast::Transmute, from, ty)) =
                &stmt.kind
            {
                let is_int = |ty| matches!(world.ty(ty), TyKind::Int(_, 0));
                let from_ty = world.operand_ty(body, from);
                if is_int(*ty) && self.carriers.has(from_ty) {
                    self.erased[to.local as usize] = true;
                } else if let Some(from) = from.as_local().filter(|_| is_int(from_ty)) {
                    self.erased[from as usize] |= self.carriers.has(*ty);
                }
            }
        }
        let (returns, doomed) = (can_return(body, |_| true), doomed(body));
        let succeeds = match world.adt_path(body.locals[0].ty) {
            "core::result::Result" => self.can_succeed(),
            _ => returns.clone(),
        };
        for (block, data) in body.each_block() {
            let before = self.out.sites.len();
            for stmt in &data.stmts {
                match &stmt.kind {
                    StmtKind::Assign(to, value) => self.assign(to, value),
                    kind => kind.operands().iter().for_each(|it| _ = self.operand(it)),
                }
            }
            match &data.term {
                Term::Drop { place, .. } => {
                    let held = (world.place_ty(body, place), self.place(place));
                    self.add(Action::Drop(held));
                }
                Term::Call {
                    callee, args, dest, ..
                } => {
                    let inputs: Box<[Held]> = args.iter().map(|it| self.held(it)).collect();
                    let output = self.place(dest);
                    let moves = output.is_some() || inputs.iter().any(|it| it.1.is_some());
                    let action = match callee {
                        Callee::Pointer(to) => Action::Pointer(self.held(to)),
                        &Callee::Fn {
                            resolved: Some(to),
                            ref args,
                            ..
                        } if !moves && self.is_plain(to, args) => Action::Plain(to),
                        Callee::Fn {
                            def,
                            args,
                            resolved,
                        } => Action::Call {
                            def: *def,
                            args: args.clone(),
                            resolved: *resolved,
                        },
                    };
                    let site = self.add(action);
                    (site.inputs, site.output) = (inputs, output);
                    site.output_ty = world.place_ty(body, dest);
                }
                _ => {}
            }
            for site in &mut self.out.sites[before..] {
                site.block = if self.first_local == 0 { block } else { 0 };
                site.returns = returns[block as usize];
                site.succeeds = succeeds[block as usize];
                site.is_doomed = doomed[block as usize] && !data.term.successors().is_empty();
            }
        }
    }

    /// For each block, whether it is on a way to a `return` that makes no `Err`.
    fn can_succeed(&self) -> Vec<bool> {
        let (world, body) = (self.world, self.body);
        let makes_err = |it: &Stmt| {
            matches!(&it.kind, StmtKind::Assign(to, Rvalue::Aggregate(Aggregate::Adt { variant: 1, .. }, _))
                if to.as_local() == Some(RETURN))
        };
        let passes = |data: &BlockData| {
            !data.stmts.iter().any(makes_err)
                && !matches!(&data.term, Term::Call { callee: Callee::Fn { def, .. }, .. }
                    if world.name(*def) == "from_residual")
        };
        let mut succeeds = can_return(body, passes);
        let (mut seen, mut queue) = (vec![false; succeeds.len()], vec![0]);
        while let Some(block) = queue.pop() {
            if passes(body.block(block)) && !std::mem::replace(&mut seen[block as usize], true) {
                queue.extend(body.block(block).term.successors());
            }
        }
        (succeeds.iter_mut().zip(seen)).for_each(|(it, seen)| *it &= seen);
        succeeds
    }

    fn is_plain(&self, callee: Def, args: &[Arg]) -> bool {
        let is_ours = |it: &Arg| matches!(it, Arg::Ty(ty) if self.carriers.is_ours[ty.0 as usize]);
        match self.world.is_member(callee) {
            true => args.is_empty() && !self.world.def(callee).flags.has(DefFlags::FOREIGN),
            false => !args.iter().any(is_ours),
        }
    }

    fn add(&mut self, action: Action) -> &mut Site {
        self.out.sites.push_mut(Site {
            block: 0,
            returns: true,
            succeeds: true,
            is_doomed: false,
            action,
            inputs: Box::default(),
            output: None,
            output_ty: Ty::default(),
        })
    }

    fn local(&self, local: Local) -> Cell {
        Cell::Local(self.def, self.first_local + local)
    }

    fn place(&self, place: &Place) -> Option<Cell> {
        let ty = self.world.place_ty(self.body, place);
        let carries = self.carriers.has_in(self.world, self.def, ty)
            || place.proj.is_empty() && self.erased[place.local as usize];
        carries.then(|| self.cell(place))
    }

    fn cell(&self, place: &Place) -> Cell {
        let (mut cell, mut variant) = (self.local(place.local), 0);
        let mut ty = self.body.locals[place.local as usize].ty;
        for &proj in &place.proj {
            match (proj, self.world.ty(ty)) {
                (Proj::Downcast(it), _) => variant = it,
                (Proj::Field(index, _), &TyKind::Closure(def, _)) => {
                    cell = Cell::Capture(def, index)
                }
                (Proj::Field(index, _), TyKind::Adt(def, _)) => {
                    cell = self.field(*def, variant, index).unwrap_or(cell);
                    variant = 0;
                }
                _ => {}
            }
            ty = self.world.project(ty, proj);
        }
        cell
    }

    /// None if what the field holds is up to an argument of the type.
    fn field(&self, adt: Def, variant: u32, index: u32) -> Option<Cell> {
        let id = FieldId {
            adt,
            variant,
            index,
        };
        let is_fixed = self.world.generics(adt).is_none();
        let carries = || (self.world.field(id)).is_some_and(|it| self.carriers.has(it.ty));
        (is_fixed || carries()).then_some(Cell::Field(id))
    }

    fn held(&mut self, operand: &Operand) -> Held {
        let ty = self.world.operand_ty(self.body, operand);
        (ty, self.operand(operand))
    }

    fn operand(&mut self, operand: &Operand) -> Option<Cell> {
        let constant = match operand {
            Operand::Copy(place) | Operand::Move(place) => return self.place(place),
            Operand::Const(it) => it,
        };
        if let TyKind::FnDef(def, args) = self.world.ty(constant.ty) {
            self.add(Action::Name(*def, args.clone(), None));
            return None;
        }
        // A cell for this use of the constant.
        let fresh = Cell::Local(self.def, Local::MAX - self.out.sites.len() as Local);
        let cell = self.carriers.has(constant.ty).then_some(fresh);
        match (constant.item, &constant.value) {
            (Some(item), value) => {
                self.add(Action::Name(item, constant.args.clone(), cell));
                if self.world.func(item).is_none_or(|it| it.body.is_none()) {
                    self.value(value, fresh);
                }
            }
            (None, &Value::Promoted(n)) => {
                let first_local = self.promoted.get(n as usize).filter(|_| cell.is_some());
                return first_local.map(|&it| Cell::Local(self.def, it));
            }
            (None, Value::Int(_) | Value::Bytes(..) | Value::Unknown | Value::Param(_)) => {
                return None;
            }
            (None, value) => self.value(value, fresh),
        }
        cell
    }

    fn value(&mut self, value: &Value, into: Cell) {
        match value {
            Value::Fn(def) => {
                self.add(Action::Name(*def, Box::default(), None));
                self.out.stored.push((*def, into));
            }
            Value::Static(def) => {
                self.add(Action::Name(*def, Box::default(), Some(into)));
            }
            Value::Ref(to) => self.value(to, into),
            Value::List(items) => items.iter().for_each(|it| self.value(it, into)),
            Value::Adt(def, variant, fields) => {
                for (index, field) in (0..).zip(fields) {
                    self.value(field, self.field(*def, *variant, index).unwrap_or(into));
                }
            }
            _ => {}
        }
    }

    fn flow(&mut self, from: Cell, to: Cell, ty: Ty) {
        self.out.flows.push((from, to));
        if self.carriers.is_alias(self.world, ty) {
            self.out.flows.push((to, from));
        }
    }

    fn assign(&mut self, to: &Place, value: &Rvalue) {
        let (world, body) = (self.world, self.body);
        match value {
            Rvalue::Cast(Cast::ToFnPointer, from, pointer) => {
                let (ty, cell) = self.held(from);
                let into = self.cell(to);
                self.out.flows.extend(cell.map(|it| (it, into)));
                self.add(Action::Reify {
                    from: ty,
                    to: *pointer,
                    into,
                });
            }
            Rvalue::Cast(Cast::Unsize, from, ty) if self.carriers.has(*ty) => {
                let ((from, cell), into) = (self.held(from), self.cell(to));
                self.out.flows.extend(cell.map(|it| (it, into)));
                self.add(Action::Unsize {
                    from,
                    to: *ty,
                    into,
                });
            }
            Rvalue::Use(from) | Rvalue::Repeat(from) | Rvalue::Cast(_, from, _) => {
                let is_copy = matches!(value, Rvalue::Use(_));
                match (self.held(from), self.place(to), from.place()) {
                    ((ty, Some(from)), Some(to), _) => self.flow(from, to, ty),
                    ((ty, Some(from)), None, _) if is_copy => self.flow(from, self.cell(to), ty),
                    ((ty, None), Some(to), Some(from)) if is_copy => {
                        self.flow(self.cell(from), to, ty);
                    }
                    _ => {}
                }
            }
            Rvalue::Ref(_, from) | Rvalue::RawPtr(_, from) => {
                if let (Some(from), Some(into)) = (self.place(from), self.place(to)) {
                    self.flow(from, into, world.place_ty(body, to));
                }
            }
            Rvalue::ThreadLocal(def) => {
                let into = self.place(to);
                self.add(Action::Name(*def, Box::default(), into));
            }
            Rvalue::Aggregate(kind, items) => {
                if let Aggregate::Closure(def) = *kind {
                    let own = world.generics(def).map_or(0, |it| it.params.len());
                    self.add(Action::Name(def, vec![Arg::Unknown; own].into(), None));
                }
                for (index, item) in (0..).zip(items) {
                    if let (ty, Some(from)) = self.held(item) {
                        let into = match *kind {
                            Aggregate::Closure(def) => Some(Cell::Capture(def, index)),
                            Aggregate::Adt {
                                def,
                                variant,
                                union_field,
                            } => self.field(def, variant, union_field.unwrap_or(index)),
                            _ => None,
                        };
                        self.flow(from, into.unwrap_or(self.cell(to)), ty);
                    }
                }
            }
            value => value.operands().iter().for_each(|it| _ = self.operand(it)),
        }
    }
}
