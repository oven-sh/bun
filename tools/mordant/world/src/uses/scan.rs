//! What one body does with fields and statics.

use super::{Event, Found, Names, Slot, Source};
use crate::flow::{Graph, Origin, Origins};
use crate::ir::*;
use crate::{FastSet, FieldId, World};

#[derive(Clone, Copy, PartialEq)]
enum Known {
    /// Returns what its first argument points to, or something that tells about it.
    Loads,
    /// Puts its second argument where the first points.
    Stores,
    /// Returns its argument in a cell.
    Wraps,
    Default,
}

#[derive(Clone, Copy)]
enum Sink {
    Local(Local),
    Slot(Slot),
    Used,
    Tested(Span),
    Encoded,
}

struct Scan<'a> {
    world: &'a World,
    names: &'a Names,
    body: &'a Body,
    origins: Origins<'a>,
    /// Where the value of each local goes.
    sinks: Vec<Vec<Sink>>,
    reads: Vec<(Slot, Sink)>,
    /// The pointers through which a slot can change.
    lent: Vec<(Slot, Local)>,
    span: Span,
    out: Vec<Event>,
    touched: Vec<(Slot, Span)>,
}

pub(super) fn scan(world: &World, names: &Names, body: &Body, out: Found) -> Found {
    let out = (body.promoted.iter()).fold(out, |out, it| scan(world, names, it, out));
    let mut it = Scan {
        world,
        names,
        body,
        origins: Origins::new(world, body),
        sinks: vec![Vec::new(); body.locals.len()],
        reads: Vec::new(),
        lent: Vec::new(),
        span: Span::default(),
        out: out.events,
        touched: out.touched,
    };
    it.sinks[RETURN as usize].push(Sink::Used);
    for data in &body.blocks {
        for stmt in &data.stmts {
            it.span = stmt.span;
            it.stmt(&stmt.kind);
        }
        it.span = data.span;
        it.term(&data.term);
    }
    it.finish()
}

fn field(adt: Def, variant: u32, index: u32) -> Slot {
    Slot::Field(FieldId {
        adt,
        variant,
        index,
    })
}

impl<'a> Scan<'a> {
    fn known(&self, callee: &Callee) -> Option<Known> {
        let (world, runs) = (self.world, callee.resolved()?);
        let (owner, name) = world.path(callee.named()?).rsplit_once("::")?;
        let of = || Some(world.as_adt(world.func(runs)?.self_ty?)?.0);
        let owner = match world.is_member(runs) {
            false => owner.rsplit("::").next()?,
            true if world.def(runs).flags.has(DefFlags::DERIVED) => owner.rsplit("::").next()?,
            true if of().is_some_and(|it| self.names.cells.contains(&it)) => "Cell",
            true => return None,
        };
        Some(match (owner, name) {
            ("Cell" | "Atomic", "get" | "load")
            | ("Option", "is_some" | "is_none" | "as_ref" | "as_deref")
            | ("Clone", "clone") => Known::Loads,
            ("Cell" | "Atomic", "set" | "store") => Known::Stores,
            ("Cell" | "Atomic", "new") => Known::Wraps,
            ("Default", "default") if !world.is_member(runs) => Known::Default,
            _ => return None,
        })
    }

    fn static_at(&self, local: Local) -> Option<Slot> {
        match self.origins.of(local) {
            Origin::Value(_, Rvalue::Use(Operand::Const(it))) => match *it.value.peel_refs() {
                Value::Static(def) => Some(Slot::Static(def)),
                _ => None,
            },
            _ => None,
        }
    }

    /// The slots on the way to the place, each with the number of projections that lead to it.
    fn slots(&mut self, place: &Place) -> Vec<(Slot, usize)> {
        let (mut ty, mut variant) = (self.body.locals[place.local as usize].ty, 0);
        let start = (self.static_at(place.local)).filter(|_| place.is_indirect());
        let mut found = Vec::from_iter(start.map(|it| (it, 1)));
        for (n, &proj) in place.proj.iter().enumerate() {
            match (proj, self.world.ty(ty)) {
                (Proj::Downcast(it), _) => variant = it,
                (Proj::Index(by), _) => self.sinks[by as usize].push(Sink::Used),
                (Proj::Field(index, _), of) => {
                    let variant = std::mem::take(&mut variant);
                    if let &TyKind::Adt(adt, _) = of
                        && !matches!(self.world.str(self.world.def(adt).krate), "core" | "alloc")
                    {
                        found.push((field(adt, variant, index), n + 1));
                    }
                }
                _ => {}
            }
            ty = self.world.project(ty, proj);
        }
        (self.touched).extend(found.iter().map(|it| (it.0, self.span)));
        found
    }

    fn read(&mut self, place: &Place, to: Sink) -> Vec<(Slot, usize)> {
        let slots = self.slots(place);
        self.reads.extend(slots.iter().map(|it| (it.0, to)));
        if !place.is_indirect() || self.static_at(place.local).is_none() {
            self.sinks[place.local as usize].push(to);
        }
        slots
    }

    fn operand(&mut self, operand: &Operand, to: Sink) {
        match operand {
            Operand::Copy(place) | Operand::Move(place) => {
                self.read(&self.origins.resolve(place), to);
            }
            Operand::Const(it) => self.value(&it.value),
        }
    }

    fn value(&mut self, value: &Value) {
        value.walk(&mut |it| match *it {
            Value::Static(def) => self.out.push(Event::Lent(Slot::Static(def))),
            Value::Adt(adt, variant, ref items) if self.world.is_member(adt) => {
                for (index, item) in (0..).zip(items) {
                    let (slot, source) = (field(adt, variant, index), self.constant_source(item));
                    (self.out).push(Event::Written(slot, source, Span::default()));
                }
            }
            _ => {}
        });
    }

    fn constant_source(&self, value: &Value) -> Source {
        match value {
            Value::Int(0) => Source::Unset,
            Value::Adt(of, 0, items) if !self.world.is_member(*of) => match &items[..] {
                [] if self.world.name(*of) == "Option" => Source::Unset,
                [only] => self.constant_source(only),
                _ => Source::Constant,
            },
            _ => Source::Constant,
        }
    }

    fn source(&mut self, operand: &'a Operand) -> Source {
        let place = match operand {
            Operand::Const(it) if it.item.is_some() => return Source::Constant,
            Operand::Const(it) => return self.constant_source(&it.value),
            Operand::Copy(place) | Operand::Move(place) => place,
        };
        let Some(local) = place.as_local() else {
            return self.source_at(&self.origins.resolve(place));
        };
        let is_temporary = self.body.locals[local as usize].name.is_none();
        match self.origins.of(local) {
            Origin::Value(_, Rvalue::Use(from)) => match self.source(from) {
                Source::New | Source::Unset if !is_temporary => Source::Other,
                source => source,
            },
            Origin::Value(_, Rvalue::Aggregate(Aggregate::Adt { def, variant, .. }, items))
                if self.world.path(*def) == "core::option::Option" =>
            {
                match (variant, items.first().map(|it| self.source(it))) {
                    (0, _) => Source::Unset,
                    (_, Some(Source::New)) => Source::New,
                    _ => Source::Other,
                }
            }
            Origin::Call(_, callee, args) => match (self.known(callee), args) {
                (Some(Known::Default), _) => self.default_source(local),
                (Some(Known::Wraps), [it]) => self.source(it),
                (Some(Known::Loads), [it, ..]) => match self.origins.pointee(it) {
                    Some(place) if self.has_type(&place, local) => self.source_at(&place),
                    _ => Source::Other,
                },
                _ if is_temporary => Source::New,
                _ => Source::Other,
            },
            _ => Source::Other,
        }
    }

    fn has_type(&self, place: &Place, of: Local) -> bool {
        let (ty, wanted) = (
            self.world.place_ty(self.body, place),
            self.body.locals[of as usize].ty,
        );
        ty == wanted || self.world.first_arg(ty) == Some(wanted)
    }

    fn default_source(&self, local: Local) -> Source {
        match super::is_switch(
            self.world,
            &self.names.cells,
            self.body.locals[local as usize].ty,
        ) {
            true => Source::Unset,
            false => Source::Constant,
        }
    }

    fn source_at(&mut self, place: &Place) -> Source {
        if let Origin::Call(_, callee, [result]) = self.origins.of(place.local)
            && callee
                .named()
                .is_some_and(|it| self.world.name(it) == "branch")
            && let Some(Origin::Call(_, callee, _)) =
                result.as_local().map(|it| self.origins.of(it))
            && (callee.named()).is_some_and(|it| self.names.decoders.contains(&it))
        {
            return Source::Decoded;
        }
        match self.slots(place).last() {
            Some(&(slot, len)) if len == place.proj.len() => Source::Copied(slot),
            _ => Source::Other,
        }
    }

    /// Returns where a value goes that is put in the place.
    fn write(&mut self, place: &Place, source: Source) -> Sink {
        let slots = self.slots(place);
        let pointer = place.proj.iter().rposition(|it| *it == Proj::Deref);
        let mut sink = match pointer {
            Some(0) if self.is_new_memory(place.local) => Sink::Local(place.local),
            Some(_) => Sink::Used,
            None => Sink::Local(place.local),
        };
        for &(slot, len) in &slots {
            if pointer.is_some_and(|it| len <= it) {
                self.reads.push((slot, Sink::Used));
                continue;
            }
            sink = Sink::Slot(slot);
            match place.proj.get(len) {
                None => {
                    self.out.push(Event::Written(slot, source, self.span));
                    self.out.push(Event::Assigned(slot));
                }
                Some(Proj::Downcast(_)) => {}
                Some(_) => self.out.push(Event::Written(slot, Source::New, self.span)),
            }
        }
        if let (Sink::Used, None) = (sink, self.static_at(place.local)) {
            self.sinks[place.local as usize].push(Sink::Used);
        }
        sink
    }

    /// Only an allocator can turn `&self` into `&mut`.
    fn is_new_memory(&self, local: Local) -> bool {
        let is = |m, ty| matches!(*self.world.ty(ty), TyKind::Ref(it, _) if it == m);
        let is_closed = |it| {
            let ty = self.world.operand_ty(self.body, it);
            is(Mutability::Not, ty) || matches!(self.world.ty(ty), TyKind::Int(..))
        };
        is(Mutability::Mut, self.body.locals[local as usize].ty)
            && matches!(self.origins.of(local), Origin::Call(_, callee, args @ [_, _, ..])
                if args.iter().all(is_closed)
                    && callee.named().is_some_and(|it| self.world.name(it).starts_with("alloc")))
    }

    fn stmt(&mut self, stmt: &'a StmtKind) {
        let (to, value) = match stmt {
            StmtKind::Assign(to, value) => (to, value),
            StmtKind::SetDiscriminant(place, _) => {
                self.write(&self.origins.resolve(place), Source::Other);
                return;
            }
            _ => return (stmt.operands().iter()).for_each(|it| self.operand(it, Sink::Used)),
        };
        let local = to.as_local();
        if let Some((slot, local)) = local.and_then(|it| Some((self.static_at(it)?, it))) {
            self.touched.push((slot, self.span));
            return self.lent.push((slot, local));
        }
        let sink = match (local, value) {
            (Some(local), _) => Sink::Local(local),
            (None, Rvalue::Use(it)) => {
                let source = self.source(it);
                self.write(&self.origins.resolve(to), source)
            }
            _ => self.write(&self.origins.resolve(to), Source::Other),
        };
        match value {
            Rvalue::Ref(m, place) | Rvalue::RawPtr(m, place) => {
                let place = self.origins.resolve(place);
                let ty = self.world.place_ty(self.body, &place);
                let is_raw = matches!(value, Rvalue::RawPtr(..));
                let can_change = is_raw || *m == Mutability::Mut || super::has_cell(self.world, ty);
                for (slot, len) in self.read(&place, sink) {
                    let rest = &place.proj[len..];
                    let is_inside = matches!(rest.first(), Some(Proj::Downcast(_)));
                    if can_change && !is_inside && !rest.contains(&Proj::Deref) {
                        match local {
                            Some(local) => self.lent.push((slot, local)),
                            None => self.out.push(Event::Lent(slot)),
                        }
                    }
                }
            }
            Rvalue::Discriminant(place) => {
                self.read(&self.origins.resolve(place), sink);
            }
            &Rvalue::Aggregate(Aggregate::Adt { def, variant, .. }, ref items)
                if self.world.is_member(def) && self.world.def(def).kind != DefKind::Union =>
            {
                for (index, item) in (0..).zip(items) {
                    let (slot, source) = (field(def, variant, index), self.source(item));
                    self.out.push(Event::Written(slot, source, self.span));
                    self.touched.push((slot, self.span));
                    self.operand(item, Sink::Slot(slot));
                }
            }
            Rvalue::Aggregate(Aggregate::Closure(_), items) => {
                items.iter().for_each(|it| self.operand(it, Sink::Used));
            }
            Rvalue::Cast(kind, from, ty) => {
                let was = self.world.operand_ty(self.body, self.before_casts(from));
                match kind {
                    Cast::Transmute | Cast::PtrToPtr | Cast::IntToPtr => self.cast(was, *ty),
                    Cast::Unsize => (self.out).extend(self.world.pointee(was).map(Event::Shown)),
                    _ => {}
                }
                let keeps = matches!(kind, Cast::IntToInt | Cast::Unsize | Cast::BoxDeref);
                self.operand(from, if keeps { sink } else { Sink::Used });
            }
            Rvalue::Binary(BinOp::Div | BinOp::Rem | BinOp::Offset, a, b) => {
                [a, b].iter().for_each(|it| self.operand(it, Sink::Used));
            }
            value => (value.operands().iter()).for_each(|it| self.operand(it, sink)),
        }
    }

    fn term(&mut self, term: &'a Term) {
        match term {
            Term::Switch {
                on,
                arms,
                otherwise,
            } => {
                self.operand(on, Sink::Tested(self.span));
                self.arms(on, arms, *otherwise);
            }
            Term::Call {
                callee, args, dest, ..
            } => self.call(callee, args, dest),
            Term::Opaque(_) => self.sinks.iter_mut().for_each(|it| it.push(Sink::Used)),
            _ => {}
        }
    }

    /// The arms for a variant of an error that stand beside a `_` arm, and do not panic.
    fn arms(&mut self, on: &Operand, arms: &[(u128, Block)], otherwise: Block) -> Option<()> {
        let Origin::Value(_, Rvalue::Discriminant(place)) = self.origins.of(on.as_local()?) else {
            return None;
        };
        let (world, body, from) = (self.world, self.body, self.failed_call(place)?);
        let adt = world.adt(world.as_adt(world.place_ty(body, place))?.0)?;
        if matches!(body.block(otherwise).term, Term::Unreachable) {
            return None;
        }
        let returns = Graph::reversed(body);
        for (variant, declared) in (0..).zip(&adt.variants) {
            if let Some(&(_, to)) = arms.iter().find(|it| it.0 == declared.discr)
                && returns.rank[to as usize] != u32::MAX
            {
                let data = body.block(to);
                let mut spans = data.stmts.iter().map(|it| it.span).chain([data.span]);
                let span = spans.find(|it| it.lo >= self.span.lo).unwrap_or(self.span);
                self.out.push(Event::Handled(from, adt.def, variant, span));
            }
        }
        None
    }

    /// The function of which the place holds the error.
    fn failed_call(&self, place: &Place) -> Option<Def> {
        match (self.origins.of(place.local), &place.proj[..]) {
            (Origin::Value(_, Rvalue::Use(from)), []) => self.failed_call(from.place()?),
            (Origin::Call(_, callee, _), [Proj::Downcast(1), Proj::Field(0, _)]) => {
                let ty = self.body.locals[place.local as usize].ty;
                let is_result = self.world.adt_path(ty) == "core::result::Result";
                callee.resolved().filter(|_| is_result)
            }
            _ => None,
        }
    }

    fn before_casts(&self, operand: &'a Operand) -> &'a Operand {
        match operand.as_local().map(|it| self.origins.of(it)) {
            Some(Origin::Value(_, Rvalue::Cast(Cast::PtrToPtr | Cast::PtrToInt, from, _))) => {
                self.before_casts(from)
            }
            _ => operand,
        }
    }

    /// A pointer to bytes says nothing if it is only used to compute an address or to free it.
    fn cast(&mut self, from: Ty, to: Ty) {
        let (world, body) = (self.world, self.body);
        let is_bytes = |ty| world.pointee(ty).is_some_and(|it| world.is_bytes(it));
        let is_raw = |ty| world.is_raw_pointer(ty) && is_bytes(ty);
        let is_access = |it: &Place| it.is_indirect() && is_raw(body.locals[it.local as usize].ty);
        let accesses = |it: &Stmt| {
            let StmtKind::Assign(to, value) = &it.kind else {
                return false;
            };
            let keeps = to.as_local().is_none() || matches!(value, Rvalue::Aggregate(..));
            let read = || value.operands().into_iter().filter_map(Operand::place);
            read().chain(value.place()).chain([to]).any(is_access)
                || (keeps && read().any(|it| is_raw(world.place_ty(body, it))))
        };
        let takes_bytes = |it: &Term| {
            let Term::Call { callee, args, .. } = it else {
                return false;
            };
            let path = callee.named().map_or("", |it| world.path(it));
            let name = path.rsplit("::").next().unwrap_or(path);
            let frees = ["free", "dealloc", "realloc", "grow", "shrink"];
            let moves = ["copy", "read", "write", "swap", "replace", "as_"];
            let is_address = path.starts_with("ptr::") || path.contains("::NonNull::");
            args.iter().any(|it| is_bytes(world.operand_ty(body, it)))
                && !frees.iter().any(|it| name.contains(it))
                && (!is_address || moves.iter().any(|it| name.starts_with(it)))
        };
        let touches = |it: &BlockData| it.stmts.iter().any(accesses) || takes_bytes(&it.term);
        if !is_bytes(to) || is_bytes(body.locals[0].ty) || body.blocks.iter().any(touches) {
            self.out.push(Event::Cast(from, to));
        }
    }

    /// What the call can learn about the bytes of a type.
    fn types(&mut self, callee: &Callee, args: &[Operand], dest: &Place) -> Option<()> {
        let (world, Callee::Fn { def, args: tys, .. }) = (self.world, callee) else {
            return None;
        };
        let runs = callee.resolved().unwrap_or(*def);
        let own = (world.generics(runs)).filter(|_| callee.resolved() == Some(*def));
        let is_open = |it| match *world.ty(it) {
            TyKind::Adt(def, _) => world.is_member(def),
            _ => world.flags(it).has(TyFlags::GENERIC),
        };
        let given = tys.iter().enumerate().filter_map(|(n, it)| match *it {
            Arg::Ty(ty) if world.mentions(ty, &is_open) => {
                let param = own.and_then(|it| it.params.get(n).copied());
                Some(Event::Given(runs, param, ty))
            }
            _ => None,
        });
        if let ("core::intrinsics::offset_of", [case, index]) = (world.path(runs), args) {
            let of = world.as_adt(crate::first_ty(tys)?)?.0;
            let slot = field(of, case.bits()? as u32, index.bits()? as u32);
            self.out.push(Event::Lent(slot));
        } else if world.name(runs) == "new_debug" {
            self.out.push(Event::Shown(crate::first_ty(tys)?));
        } else if super::sees_bytes(world, runs) {
            self.out.extend(given);
        } else if let ("cast", [from]) = (world.name(runs), args) {
            let from = world.operand_ty(self.body, from);
            self.cast(from, world.place_ty(self.body, dest));
        }
        None
    }

    fn call(&mut self, callee: &'a Callee, args: &'a [Operand], dest: &Place) {
        let result = match dest.as_local() {
            Some(local) => Sink::Local(local),
            None => self.write(&self.origins.resolve(dest), Source::New),
        };
        self.types(callee, args, dest);
        let at = args.first().and_then(|it| self.origins.pointee(it));
        let returns = self.world.ty(self.world.place_ty(self.body, dest));
        let returns_pointer = matches!(returns, TyKind::Ptr(..) | TyKind::Ref(..));
        match (self.known(callee), at, args) {
            (Some(Known::Loads), Some(at), [_, rest @ ..]) if !returns_pointer => {
                let ty = self.world.place_ty(self.body, &at);
                let runs_code =
                    !self.world.may_call().hooks(ty).is_empty() || self.world.hides_code(ty);
                let is_derived = callee.resolved().is_some_and(|it| self.world.is_member(it));
                self.read(
                    &at,
                    if runs_code && !is_derived {
                        Sink::Used
                    } else {
                        result
                    },
                );
                rest.iter().for_each(|it| self.operand(it, Sink::Used));
            }
            (Some(Known::Stores), Some(at), [_, value, ..]) => {
                let source = self.source(value);
                let sink = self.write(&at, source);
                self.operand(value, sink);
            }
            (Some(Known::Wraps), _, [value]) => self.operand(value, result),
            (_, _, [rest @ .., last])
                if (callee.named()).is_some_and(|it| self.names.encoders.contains(&it)) =>
            {
                self.operand(last, Sink::Encoded);
                rest.iter().for_each(|it| self.operand(it, Sink::Used));
            }
            _ => {
                let pointer = match callee {
                    Callee::Pointer(it) => Some(it),
                    Callee::Fn { .. } => None,
                };
                (args.iter().chain(pointer)).for_each(|it| self.operand(it, Sink::Used));
            }
        }
    }

    fn finish(mut self) -> Found {
        let len = self.sinks.len();
        let (mut before, mut used, mut tested) = (vec![Vec::new(); len], Vec::new(), Vec::new());
        for (local, sinks) in (0..).zip(&self.sinks) {
            for sink in sinks {
                match *sink {
                    Sink::Local(to) => before[to as usize].push(local),
                    Sink::Used => used.push((local, Span::default())),
                    Sink::Tested(span) => tested.push((local, span)),
                    Sink::Slot(_) | Sink::Encoded => {}
                }
            }
        }
        let [used, tested] = [used, tested].map(|mut queue: Vec<(Local, Span)>| {
            let mut found = vec![None; len];
            while let Some((local, span)) = queue.pop() {
                if found[local as usize].replace(span).is_none() {
                    queue.extend(before[local as usize].iter().map(|&it| (it, span)));
                }
            }
            found
        });
        for (slot, sink) in std::mem::take(&mut self.reads) {
            let (mut queue, mut seen) = (vec![sink], Vec::new());
            while let Some(sink) = queue.pop() {
                self.out.push(match sink {
                    Sink::Local(it) => match (tested[it as usize], used[it as usize]) {
                        (Some(span), _) => Event::Tested(slot, span),
                        (_, Some(_)) => Event::Used(slot),
                        _ if seen.contains(&it) => continue,
                        _ => {
                            seen.push(it);
                            queue.extend(&self.sinks[it as usize]);
                            continue;
                        }
                    },
                    Sink::Slot(to) => Event::Copied(slot, to),
                    Sink::Used => Event::Used(slot),
                    Sink::Tested(span) => Event::Tested(slot, span),
                    Sink::Encoded => Event::Encoded(slot),
                });
            }
        }
        let is_kept = |it: &Sink| matches!(it, Sink::Slot(_));
        let mut escapes = Vec::from_iter((0..len).map(|n| used[n].is_some()));
        let mut queue = Vec::from_iter((0..len).filter(|&n| self.sinks[n].iter().any(is_kept)));
        while let Some(local) = queue.pop() {
            if !std::mem::replace(&mut escapes[local], true) {
                queue.extend(before[local].iter().map(|&it| it as usize));
            }
        }
        let lent = self.lent.iter().filter(|it| escapes[it.1 as usize]);
        self.out.extend(lent.map(|it| Event::Lent(it.0)));
        for (local, decl) in (0..).zip(&self.body.locals) {
            if let Some(name) = decl.name.filter(|_| self.is_new_memory(local)) {
                self.out.push(Event::Allocated(decl.span));
                if !escapes[local as usize] && tested[local as usize].is_none() {
                    self.out.push(Event::Filled(name, decl.span));
                }
            }
        }
        let (mut known, nowhere) = (FastSet::default(), Span::default());
        self.out.retain(|&it| match it {
            Event::Written(_, Source::Unset, _) => true,
            Event::Written(to, source, _) => known.insert(Event::Written(to, source, nowhere)),
            Event::Tested(slot, _) => known.insert(Event::Tested(slot, nowhere)),
            it => known.insert(it),
        });
        Found {
            events: self.out,
            touched: self.touched,
        }
    }
}
