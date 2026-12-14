//! What a body does that runs other code, and where it moves function pointers and `dyn` values.

use super::types::{parts, tys_in};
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
    /// What the callbacks of a call pass to each other, by node and site.
    Site(u32, u32),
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
    /// The temporaries that only a function pointer is cast to.
    pub addresses: Vec<Cell>,
    /// The blocks that branch on a constant which depends on a parameter.
    pub decided: Vec<(Block, BlockData)>,
    /// Of each block, if `decided` has any.
    pub successors: Vec<Vec<Block>>,
}

pub(super) struct Carriers {
    /// For each type, a bit for each kind of function pointer or `dyn` value that a value of it
    /// can be or hold. Kinds can share a bit.
    kinds: Vec<u64>,
    /// For each type, whether code that is given it can get to code of the workspace.
    is_ours: Vec<bool>,
    /// For each type, whether what it holds can change behind a shared reference.
    is_shared: Vec<bool>,
    /// For each function, the parameters that a bound names. It only moves and drops the others.
    bounded: FastMap<Def, Vec<Ty>>,
}

pub(crate) fn is_fn_trait(path: &str) -> bool {
    path.starts_with("core::ops::function::Fn") || path.starts_with("core::ops::async_function::")
}

pub(super) fn is_pointer(world: &World, kind: &TyKind) -> bool {
    match kind {
        TyKind::Adt(def, args) => {
            matches!(world.name(*def), "AtomicPtr" | "NonNull") && crate::first_ty(args).is_some()
        }
        kind => matches!(kind, TyKind::Ptr(..)),
    }
}

pub(super) fn is_void(world: &World, kind: &TyKind) -> bool {
    match kind {
        TyKind::Adt(def, _) => world.path(*def) == "core::ffi::c_void",
        kind => matches!(kind, TyKind::Tuple(items) if items.is_empty()),
    }
}

pub(super) fn is_address(world: &World, ty: Ty) -> bool {
    match world.ty(ty) {
        TyKind::Adt(def, args) if world.name(*def) == "Option" => {
            crate::first_ty(args).is_some_and(|it| is_address(world, it))
        }
        kind => matches!(kind, TyKind::FnPtr(..)),
    }
}

impl Carriers {
    pub fn new(world: &World) -> Self {
        let (mut kinds, mut is_ours) = (Vec::<u64>::new(), Vec::<bool>::new());
        let mut is_shared = Vec::<bool>::new();
        for ty in world.tys() {
            let (kind, parts) = (world.ty(ty), parts(world.ty(ty)));
            let any = |known: &[bool]| parts.iter().any(|it| known[it.0 as usize]);
            kinds.push(match kind {
                TyKind::FnPtr(inputs, _) => 1 << inputs.len().min(15),
                TyKind::Dyn(Some(it)) if world.path(*it) == "core::any::Any" => u64::MAX,
                TyKind::Dyn(Some(it)) if !is_fn_trait(world.path(*it)) => 1 << (17 + it.0 % 47),
                TyKind::Dyn(_) => 1 << 16,
                _ if is_pointer(world, kind) && is_void(world, world.ty(parts[0])) => u64::MAX,
                TyKind::Closure(..) | TyKind::FnDef(..) => 0,
                _ => {
                    let has_init =
                        matches!(kind, TyKind::Adt(it, _) if world.name(*it) == "LocalKey");
                    let own = u64::from(has_init) << 1;
                    (parts.iter()).fold(own, |all, it| all | kinds[it.0 as usize])
                }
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
            is_shared.push(match kind {
                TyKind::Dyn(_) => false,
                TyKind::Ptr(Mutability::Mut, _) => true,
                TyKind::Adt(def, _) if matches!(world.name(*def), "NonNull" | "Sender") => true,
                _ => !world.flags(ty).has(TyFlags::FREEZE) || any(&is_shared),
            });
        }
        let mut bounded: FastMap<Def, Vec<Ty>> = FastMap::default();
        for func in world.funcs() {
            let generics = world.generics(world.root(func.def));
            let mut own = Vec::new();
            for (of_trait, args) in generics.map_or(&[][..], |it| &it.bounds) {
                if !world.path(*of_trait).starts_with("core::marker::") {
                    own.extend(tys_in(args));
                    let mut on = Vec::from_iter(crate::first_ty(args));
                    while let Some(ty) = on.pop() {
                        own.push(ty);
                        if !matches!(world.ty(ty), TyKind::Alias(..)) {
                            on.extend(parts(world.ty(ty)));
                        }
                    }
                }
            }
            // A `drop` gives what it holds to the callable that it holds.
            if world.name(world.root(func.def)) == "drop" {
                (own.clone().into_iter()).for_each(|it| own.extend(parts(world.ty(it))));
            }
            own.retain(|&it| matches!(world.ty(it), TyKind::Param(_) | TyKind::Alias(..)));
            if !own.is_empty() {
                bounded.insert(func.def, own);
            }
        }
        Carriers {
            kinds,
            is_ours,
            is_shared,
            bounded,
        }
    }

    pub fn is_ours(&self, ty: Ty) -> bool {
        self.is_ours.get(ty.0 as usize).is_none_or(|&it| it)
    }

    /// For a type as `func` writes it.
    pub fn has_in(&self, world: &World, func: Def, ty: Ty) -> bool {
        self.has(ty)
            || world.flags(ty).has(TyFlags::GENERIC)
                && (self.bounded.get(&func))
                    .is_some_and(|all| world.mentions(ty, &|it| all.contains(&it)))
    }

    pub fn is_bounded(&self, func: Def, param: Ty) -> bool {
        (self.bounded.get(&func)).is_some_and(|it| it.contains(&param))
    }

    /// Whether a field that is declared so has a cell of its own.
    pub fn has_field(&self, world: &World, adt: Def, ty: Ty) -> bool {
        let is_alias = |it| matches!(world.ty(it), TyKind::Alias(..));
        self.has(ty) || world.is_member(adt) && world.mentions(ty, &is_alias)
    }

    pub fn has(&self, ty: Ty) -> bool {
        self.kinds.get(ty.0 as usize).is_some_and(|&it| it != 0)
    }

    /// Whether what a cell of one type holds can get to a cell of the other without a cast.
    pub fn agree(&self, world: &World, a: Ty, b: Ty) -> bool {
        let kinds = |ty: Ty| match self.kinds[ty.0 as usize] {
            kinds if kinds != 0 && !world.flags(ty).has(TyFlags::GENERIC) => kinds,
            _ => u64::MAX,
        };
        kinds(a) & kinds(b) != 0
    }

    /// Whether writing through a value of the type changes what another cell holds. What is
    /// written through a `void` pointer is not followed back.
    pub fn is_alias(&self, world: &World, ty: Ty) -> bool {
        match *world.ty(ty) {
            TyKind::Ref(Mutability::Not, to) if !self.is_shared[to.0 as usize] => false,
            TyKind::Ref(_, to) | TyKind::Ptr(_, to) => {
                self.has(to) && !matches!(world.ty(to), TyKind::Dyn(_))
            }
            TyKind::Adt(def, _) if matches!(world.name(def), "Option" | "Result" | "Box") => {
                (parts(world.ty(ty)).iter()).any(|&it| self.is_alias(world, it))
            }
            TyKind::Tuple(_) | TyKind::Array(..) => {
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
    /// The integers and pointers to bytes that the body casts to or from a function pointer.
    /// They are not followed through code out of sight, such as `AtomicUsize`.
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
        while self.find_erased() {}
        self.find_addresses();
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

    /// False if there are no more.
    fn find_erased(&mut self) -> bool {
        let (world, body, mut found) = (self.world, self.body, false);
        for stmt in body.blocks.iter().flat_map(|it| &it.stmts) {
            let StmtKind::Assign(to, Rvalue::Cast(_, from, _) | Rvalue::Use(from)) = &stmt.kind
            else {
                continue;
            };
            let from = (world.operand_ty(body, from), from.as_local());
            let to = (world.place_ty(body, to), to.as_local());
            for ((ty, local), (other, other_local)) in [(from, to), (to, from)] {
                let hides = match *world.ty(ty) {
                    TyKind::Int(_, 0 | 64) => self.carriers.has(other),
                    TyKind::Ptr(_, it) if world.is_bytes(it) => {
                        matches!(world.ty(other), TyKind::FnPtr(..))
                    }
                    _ => continue,
                };
                let is_erased = other_local.is_some_and(|it| self.erased[it as usize]);
                if let Some(local) = local.filter(|_| hides || is_erased) {
                    found |= !std::mem::replace(&mut self.erased[local as usize], true);
                }
            }
        }
        found
    }

    fn find_addresses(&mut self) {
        let (world, body) = (self.world, self.body);
        let mut is_address = vec![None; body.locals.len()];
        for data in &body.blocks {
            for stmt in &data.stmts {
                if let StmtKind::Assign(to, value) = &stmt.kind {
                    let is_cast = matches!(value, Rvalue::Cast(_, from, _)
                        if self::is_address(world, world.operand_ty(body, from)));
                    *is_address[to.local as usize].get_or_insert(true) &= is_cast;
                }
            }
            if let Term::Call { dest, .. } = &data.term {
                is_address[dest.local as usize] = Some(false);
            }
        }
        for (local, (decl, is_address)) in (0..).zip(body.locals.iter().zip(is_address)) {
            if is_address == Some(true) && decl.name.is_none() && !body.is_arg(local) {
                self.out.addresses.push(self.local(local));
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
            _ if self.world.def(callee).flags.has(DefFlags::FOREIGN) => false,
            true => args.is_empty(),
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
                (Proj::Field(index, _), &TyKind::Closure(def, ..)) => {
                    (cell, variant) = (Cell::Capture(def, index), 0);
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
        let is_union = self.world.def(adt).kind == DefKind::Union;
        let id = FieldId {
            adt,
            variant,
            index: if is_union { 0 } else { index },
        };
        let is_fixed = self.world.generics(adt).is_none();
        let carries = || {
            (self.world.field(id)).is_some_and(|it| self.carriers.has_field(self.world, adt, it.ty))
        };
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
                cell.inspect(|&it| self.flow(it, into, from));
                self.add(Action::Unsize {
                    from,
                    to: *ty,
                    into,
                });
            }
            Rvalue::Use(from) | Rvalue::Repeat(from) | Rvalue::Cast(_, from, _) => {
                let is_copy = matches!(value, Rvalue::Use(_) | Rvalue::Cast(Cast::PtrToInt, ..));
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
