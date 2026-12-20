//! Where the pointers and handles of one body can go, whatever the order of its statements.

use super::known::{Known, OPTION, RESULT, Role, carries};
use crate::flow::{Origins, Site};
use crate::ir::*;
use crate::{FastSet, FieldId, World};

/// Each local has three: its value, what a read through it gives, where a write through it goes.
pub type Node = u32;

pub fn value(local: Local) -> Node {
    local * 3
}
pub fn read(local: Local) -> Node {
    local * 3 + 1
}
pub fn written(local: Local) -> Node {
    local * 3 + 2
}
pub fn is_written(node: Node) -> bool {
    node % 3 == 2
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Link {
    Same,
    /// To a part of what `from` points to.
    Part,
    /// To a value that has `from` in a field, or from such a value to one of its fields.
    Wrapped,
}
use Link::{Part, Same, Wrapped};

#[derive(Clone, Copy)]
pub struct Edge {
    pub from: Node,
    pub to: Node,
    pub link: Link,
    pub at: Site,
}

#[derive(Clone, Copy)]
pub enum End {
    Release,
    /// Code or memory that the workspace does not describe.
    Unknown,
    /// A field of a value that has this destructor.
    Guard(Def),
}

pub struct Call {
    pub at: Site,
    pub targets: Vec<Def>,
    /// `args[0]` is bound to this slot of the target. Its captures follow its parameters.
    pub first_slot: usize,
    pub args: Vec<Option<Local>>,
    pub dest: Local,
}

#[derive(Default)]
pub struct Flow {
    /// The body's locals, and the ones that the graph adds.
    pub locals: Local,
    /// The local of each parameter and capture.
    pub slots: Vec<Local>,
    pub edges: Vec<Edge>,
    pub ends: Vec<(Node, End, Site)>,
    pub calls: Vec<Call>,
}

struct Builder<'a> {
    world: &'a World,
    known: &'a Known,
    body: &'a Body,
    is_closure: bool,
    /// The locals whose destructor is disarmed.
    forgotten: FastSet<Local>,
    flow: Flow,
    at: Site,
}

/// A place, as far as the graph tells places apart.
struct Spot {
    local: Local,
    is_indirect: bool,
    is_whole: bool,
    field: Option<FieldId>,
}

impl Flow {
    pub fn new(world: &World, known: &Known, func: &Func, body: &Body) -> Flow {
        let mut builder = Builder {
            world,
            known,
            body,
            is_closure: world.def(func.def).kind == DefKind::Closure,
            forgotten: FastSet::default(),
            flow: Flow::default(),
            at: Site { block: 0, index: 0 },
        };
        builder.flow.locals = body.locals.len() as Local;
        builder.flow.slots = (1..=body.arg_count).collect();
        let origins = Origins::new(world, body);
        for data in &body.blocks {
            if let Term::Call { callee, args, .. } = &data.term
                && let Some(Role::Forget | Role::Acquire) = known.role(callee)
                && let Some(local) = args.first().and_then(Operand::as_local)
            {
                let first = origins.copied_from(&Place::local(local)).local;
                builder.forgotten.extend([local, first]);
            }
        }
        for (block, data) in body.each_block() {
            for (index, stmt) in (0..).zip(&data.stmts) {
                builder.at = Site { block, index };
                match &stmt.kind {
                    StmtKind::Assign(to, from) => builder.assign(to, from),
                    StmtKind::CopyNonOverlapping(from, to, _) => {
                        if let (Some(from), Some(to)) = (builder.local(from), builder.local(to)) {
                            builder.edge(read(from), written(to), Same);
                        }
                    }
                    _ => {}
                }
            }
            builder.at.index = data.stmts.len() as u32;
            builder.at.block = block;
            match &data.term {
                Term::Call {
                    callee, args, dest, ..
                } => builder.call(callee, args, dest),
                Term::Drop { place, .. } => builder.drop(place),
                _ => {}
            }
        }
        for arg in 1..=body.arg_count {
            if is_ignored(body, arg) {
                builder.end(value(arg), End::Unknown);
            }
        }
        builder.flow
    }
}

/// A function that does not look at a parameter is a stub, and does its work in another build.
fn is_ignored(body: &Body, arg: Local) -> bool {
    let is_borrowed = |it: &Stmt| match &it.kind {
        StmtKind::Assign(to, from) => {
            to.local == arg || from.place().is_some_and(|it| it.local == arg)
        }
        _ => false,
    };
    body.blocks.len() == 1
        && !body.blocks.iter().flat_map(|it| &it.stmts).any(is_borrowed)
        && !(body.operands().iter()).any(|it| it.place().is_some_and(|it| it.local == arg))
}

impl Builder<'_> {
    fn edge(&mut self, from: Node, to: Node, link: Link) {
        let at = self.at;
        if from != to {
            self.flow.edges.push(Edge { from, to, link, at });
        }
    }

    fn end(&mut self, node: Node, end: End) {
        self.flow.ends.push((node, end, self.at));
    }

    fn temp(&mut self) -> Local {
        self.flow.locals += 1;
        self.flow.locals - 1
    }

    fn capture(&mut self, index: u32) -> Local {
        let slot = (self.body.arg_count + index) as usize;
        while self.flow.slots.len() <= slot {
            let local = self.temp();
            self.flow.slots.push(local);
        }
        self.flow.slots[slot]
    }

    fn spot(&mut self, place: &Place) -> Spot {
        let (mut local, mut start) = (place.local, 0);
        if self.is_closure && place.local == 1 {
            match *place.proj {
                [Proj::Field(n, _), ..] => (local, start) = (self.capture(n), 1),
                [Proj::Deref, Proj::Field(n, _), ..] => (local, start) = (self.capture(n), 2),
                _ => {}
            }
        }
        let (mut ty, mut variant, mut field) = (self.body.locals[place.local as usize].ty, 0, None);
        for &proj in &place.proj {
            if let (Proj::Field(index, _), Some((adt, _))) = (proj, self.world.as_adt(ty)) {
                let id = FieldId {
                    adt,
                    variant,
                    index,
                };
                field = Some(id)
                    .filter(|&it| !self.known.is_wrapping(self.world, it))
                    .or(field);
            }
            variant = if let Proj::Downcast(n) = proj { n } else { 0 };
            ty = self.world.project(ty, proj);
        }
        let rest = &place.proj[start..];
        Spot {
            local,
            is_indirect: rest.contains(&Proj::Deref),
            is_whole: matches!(rest, [] | [Proj::Deref]),
            field,
        }
    }

    /// `to = from`, for two locals.
    fn copy(&mut self, from: Local, to: Local, link: Link) {
        self.edge(value(from), value(to), link);
        self.edge(read(from), read(to), link);
        self.edge(written(to), written(from), link);
    }

    /// What is in the field is in the value that has the field.
    fn unwrap(&mut self, field: FieldId, from: &Spot, to: Node) {
        let is_only = (self.world.adt(field.adt))
            .is_some_and(|it| matches!(&*it.variants, [only] if only.fields.len() == 1));
        let level = if from.is_indirect { read } else { value };
        self.edge(level(from.local), to, if is_only { Same } else { Wrapped });
        if is_only {
            self.edge(level(from.local), read(to / 3), Same);
        }
    }

    fn load(&mut self, place: &Place, to: Local) {
        let from = self.spot(place);
        match from.field {
            Some(field) => {
                self.unwrap(field, &from, value(to));
                self.end(written(to), End::Unknown);
            }
            None if from.is_indirect => {
                self.edge(read(from.local), value(to), Same);
                self.edge(read(from.local), read(to), Same);
                self.edge(written(to), written(from.local), Same);
            }
            None => self.copy(from.local, to, Same),
        }
    }

    /// What arrives at `from` gets into a field of the value at `to`.
    fn wrap(&mut self, from: Node, field: FieldId, to: Node) {
        if !self.known.is_error(field.adt) {
            let drop = self.world.adt(field.adt).and_then(|it| it.drop);
            if let Some(drop) = drop.filter(|_| !is_written(to)) {
                self.end(from, End::Guard(drop));
            }
            self.edge(from, to, Wrapped);
        }
    }

    /// What arrives at `from` is stored in the place.
    fn store(&mut self, from: Node, to: &Spot) {
        let level = if to.is_indirect { written } else { value };
        match to.field {
            Some(field) => self.wrap(from, field, level(to.local)),
            None => self.edge(from, level(to.local), Same),
        }
    }

    fn address(&mut self, place: &Place, to: Local) {
        let of = self.spot(place);
        let is_reborrow = of.is_indirect && of.is_whole;
        let link = if is_reborrow { Same } else { Part };
        self.edge(value(of.local), value(to), link);
        match of.field {
            Some(field) => self.unwrap(field, &of, read(to)),
            None => {
                self.edge(read(of.local), read(to), Same);
                if !of.is_indirect {
                    self.edge(value(of.local), read(to), Same);
                    self.edge(written(to), written(of.local), Same);
                }
            }
        }
        self.store(written(to), &of);
    }

    /// A local with the operand's value, if it can be a pointer or a handle.
    fn local(&mut self, operand: &Operand) -> Option<Local> {
        let ty = self.world.operand_ty(self.body, operand);
        if !carries(self.world, ty) {
            return None;
        }
        match operand {
            Operand::Const(constant) => {
                let is_static = matches!(constant.value, Value::Static(_));
                is_static.then(|| {
                    let temp = self.temp();
                    self.end(written(temp), End::Unknown);
                    temp
                })
            }
            Operand::Copy(place) | Operand::Move(place) => Some(match place.as_local() {
                Some(local) => local,
                None => {
                    let temp = self.temp();
                    self.load(place, temp);
                    temp
                }
            }),
        }
    }

    /// A local whose value ends up in the place.
    fn dest(&mut self, place: &Place) -> Local {
        place.as_local().unwrap_or_else(|| {
            let temp = self.temp();
            let spot = self.spot(place);
            self.store(value(temp), &spot);
            if spot.is_indirect || spot.field.is_some() {
                self.store(read(temp), &spot);
            } else {
                self.edge(read(temp), read(spot.local), Same);
                self.edge(written(spot.local), written(temp), Same);
            }
            temp
        })
    }

    fn assign(&mut self, to: &Place, from: &Rvalue) {
        if !carries(self.world, self.world.place_ty(self.body, to)) {
            if let Rvalue::Cast(_, it, _) = from
                && let Some(local) = self.local(it)
            {
                self.end(value(local), End::Unknown);
            }
            return;
        }
        let to = self.dest(to);
        match from {
            Rvalue::Cast(Cast::BoxDeref, it, _) => {
                let the_box = it.place().map(|it| self.spot(it));
                let direct = the_box.filter(|it| !it.is_indirect && it.field.is_none());
                if let Some(from) = direct.map(|it| it.local).or_else(|| self.local(it)) {
                    self.edge(value(from), value(to), Part);
                    self.edge(value(from), read(to), Same);
                    self.edge(written(to), value(from), Same);
                    self.edge(written(to), written(from), Same);
                }
            }
            Rvalue::Use(it) | Rvalue::Repeat(it) | Rvalue::Cast(_, it, _) => {
                if let Some(from) = self.local(it) {
                    self.copy(from, to, Same);
                }
            }
            Rvalue::Binary(_, left, right) => {
                for it in [left, right] {
                    if let Some(from) = self.local(it) {
                        self.copy(from, to, Part);
                    }
                }
            }
            Rvalue::Ref(_, place) | Rvalue::RawPtr(_, place) => self.address(place, to),
            Rvalue::ThreadLocal(_) => self.end(written(to), End::Unknown),
            Rvalue::Aggregate(kind, items) => self.aggregate(*kind, items, to),
            Rvalue::Unary(..) | Rvalue::Discriminant(_) => {}
        }
    }

    fn aggregate(&mut self, kind: Aggregate, items: &[Operand], to: Local) {
        if let Aggregate::Closure(def) = kind {
            let call = Call {
                targets: vec![def],
                first_slot: self.world.func(def).map_or(0, |it| it.inputs.len()),
                args: items.iter().map(|it| self.local(it)).collect(),
                ..self.plain(to)
            };
            return self.flow.calls.push(call);
        }
        for (n, item) in (0..).zip(items) {
            let Some(from) = self.local(item) else {
                continue;
            };
            let field = match kind {
                Aggregate::Adt {
                    def: adt,
                    variant,
                    union_field,
                } => Some(FieldId {
                    adt,
                    variant,
                    index: union_field.unwrap_or(n),
                }),
                _ => None,
            };
            match field.filter(|&it| !self.known.is_wrapping(self.world, it)) {
                Some(field) if self.known.is_error(field.adt) => {}
                Some(field) => {
                    self.wrap(value(from), field, value(to));
                    self.edge(read(from), value(to), Wrapped);
                }
                None => self.copy(from, to, Same),
            }
        }
    }

    fn drop(&mut self, place: &Place) {
        let ty = self.world.place_ty(self.body, place);
        let drops = self.world.calls().drops(ty);
        if drops.is_empty() || place.is_indirect() {
            return;
        }
        let (borrow, dest) = (self.temp(), self.temp());
        self.address(place, borrow);
        if drops.len() > 8 {
            return self.end(read(borrow), End::Unknown);
        }
        self.flow.calls.push(Call {
            targets: drops.to_vec(),
            args: vec![Some(borrow)],
            ..self.plain(dest)
        });
    }

    fn call(&mut self, callee: &Callee, operands: &[Operand], dest: &Place) {
        let world = self.world;
        let ty = |it| world.operand_ty(self.body, it);
        let tys: Vec<Ty> = operands.iter().map(ty).collect();
        let args = operands.iter().map(|it| self.local(it)).collect();
        let (dest_ty, dest) = (world.place_ty(self.body, dest), self.dest(dest));
        let mut call = Call {
            args,
            ..self.plain(dest)
        };
        match self.known.role(callee) {
            Some(Role::Release) => {
                let raw = tys.iter().position(|&it| self.known.is_raw(world, it));
                let n = raw.unwrap_or(0);
                if let (Some(&Some(arg)), Some(&ty)) = (call.args.get(n), tys.get(n)) {
                    let behind = world.peel_refs(ty);
                    let is_lent = ty != behind && self.known.is_raw(world, behind);
                    let end = match self.forgotten.contains(&dest) {
                        true => End::Unknown,
                        false => End::Release,
                    };
                    self.end(if is_lent { read(arg) } else { value(arg) }, end);
                }
                return self.end(written(dest), End::Unknown);
            }
            Some(Role::Borrow | Role::Observe | Role::Promise) => return,
            Some(Role::Acquire) => {
                if let (Some(&Some(arg)), Some(&ty)) = (call.args.first(), tys.first())
                    && world.flags(ty).has(TyFlags::NEEDS_DROP | TyFlags::GENERIC)
                {
                    self.end(value(arg), End::Unknown);
                    self.edge(value(arg), value(dest), Part);
                    self.edge(value(arg), read(dest), Same);
                }
                return self.end(written(dest), End::Unknown);
            }
            Some(Role::Forget) => {
                (call.args.iter().flatten()).for_each(|&it| self.end(value(it), End::Unknown));
            }
            Some(Role::Settle) | None => {}
        }
        let targets = world.targets(callee).into_iter().map(|it| it.0);
        call.targets =
            (targets.filter(|&it| world.func(it).is_some_and(|it| it.body.is_some()))).collect();
        let named = callee.named();
        let is_fn_trait =
            named.is_some_and(|it| world.path(it).starts_with("core::ops::function::"));
        if is_fn_trait && let [closure, args] = call.args[..] {
            if let (Some(closure), true) = (closure, carries(self.world, dest_ty)) {
                self.edge(value(closure), value(dest), Same);
                self.edge(read(closure), value(dest), Same);
            }
            match call.targets.first().and_then(|&it| world.func(it)) {
                Some(target) => {
                    call.first_slot = usize::from(world.def(target.def).kind == DefKind::Closure);
                    call.args = vec![args; target.inputs.len().saturating_sub(call.first_slot)];
                }
                None => {
                    args.into_iter().for_each(|it| self.lose(it));
                    return self.end(written(dest), End::Unknown);
                }
            }
        } else if call.targets.is_empty() {
            let name = named.map_or("", |it| world.name(it));
            let from = (callee.resolved()).map(|it| world.str(world.def(it).krate));
            if matches!(from, Some("core" | "alloc")) || name.starts_with("deref") {
                return self.library(name, &call, &tys, dest_ty);
            }
            call.args.iter().flatten().for_each(|&it| self.lose(it));
        }
        self.end(written(dest), End::Unknown);
        self.flow.calls.push(call);
    }

    fn plain(&self, dest: Local) -> Call {
        Call {
            at: self.at,
            targets: Vec::new(),
            first_slot: 0,
            args: Vec::new(),
            dest,
        }
    }

    fn lose(&mut self, local: Local) {
        self.end(value(local), End::Unknown);
        self.end(read(local), End::Unknown);
    }

    /// The standard library moves values between the arguments and the result.
    fn library(&mut self, name: &str, call: &Call, tys: &[Ty], dest_ty: Ty) {
        let (world, dest) = (self.world, call.dest);
        if name == "from_residual" {
            return;
        }
        let is_around = |it| matches!(world.adt_path(it), OPTION | RESULT);
        let inward = |&it: &Ty| world.first_arg(it).filter(|_| is_around(it));
        let inner = (std::iter::successors(Some(dest_ty), inward).last()).unwrap_or(dest_ty);
        let is_in = |names: &str| names.split(' ').any(|it| it == name);
        let is_code = |&it| match world.ty(world.peel_refs(it)) {
            TyKind::Closure(..) | TyKind::FnDef(..) | TyKind::FnPtr(..) | TyKind::Dyn(_) => true,
            TyKind::Param(_) => is_in("map and_then for_each inspect map_or map_or_else"),
            _ => false,
        };
        if tys.iter().any(is_code) && !is_in("map_err inspect_err ok_or_else or_else then") {
            call.args.iter().flatten().for_each(|&it| self.lose(it));
        }
        let is_shared = |ty| matches!(world.ty(ty), TyKind::Ref(Mutability::Not, _));
        let target = (call.args.first().copied().flatten()).filter(|_| match world.ty(tys[0]) {
            TyKind::Ref(Mutability::Not, to) => !world.flags(*to).has(TyFlags::FREEZE),
            TyKind::Ref(..) | TyKind::Ptr(..) => true,
            _ => false,
        });
        for (n, (&arg, &ty)) in call.args.iter().zip(tys).enumerate() {
            let Some(arg) = arg else { continue };
            if is_in("fetch_sub from_bits") || name.ends_with("e_bytes") {
                self.end(value(arg), End::Unknown);
            }
            if let Some(target) = target.filter(|_| n > 0) {
                let is_copied = name.starts_with("extend") || name.ends_with("from_slice");
                if is_copied || is_in("swap append") {
                    self.edge(read(arg), written(target), Same);
                    self.edge(read(target), written(arg), Same);
                }
                if !is_shared(ty) || is_in("push push_back insert set replace") {
                    self.edge(value(arg), written(target), Same);
                }
            }
            if !carries(self.world, dest_ty) {
                continue;
            }
            let TyKind::Ref(_, to) = *world.ty(ty) else {
                let moves = name.contains("add") || name.contains("offset");
                self.copy(arg, dest, if moves { Part } else { Same });
                if is_in("read read_unaligned read_volatile replace") {
                    self.edge(read(arg), value(dest), Same);
                }
                continue;
            };
            let is_smart = matches!(
                world.adt_path(to).rsplit("::").next(),
                Some("NonNull" | "Atomic" | "AtomicPtr" | "Box" | "Rc" | "Arc")
            );
            self.edge(read(arg), read(dest), Same);
            self.edge(written(dest), written(arg), Same);
            if is_smart || world.mentions(to, &|it| it == inner) {
                self.edge(read(arg), value(dest), Same);
            } else if !matches!(world.ty(inner), TyKind::Int(..)) {
                let is_pointer = inner != world.peel_refs(inner) || self.known.is_raw(world, inner);
                let link = if is_pointer { Part } else { Wrapped };
                let is_same = world.pointee(inner) == Some(to);
                self.edge(value(arg), value(dest), if is_same { Same } else { link });
            }
        }
    }
}
