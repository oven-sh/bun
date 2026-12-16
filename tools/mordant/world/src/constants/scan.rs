//! The writes and the reads of slots in one body.

use super::types::{Kind, Types};
use super::{Known, Part, Slot, number};
use crate::flow::{Origin, Origins};
use crate::ir::*;
use crate::{FieldId, World};

pub(super) enum Source {
    /// With the `const` item that names it.
    Known(Known, Option<Def>),
    Slot(Slot),
    /// `None` or an error, where a value could be.
    Absent,
    Open,
}

#[derive(Default)]
pub(super) struct Found {
    pub(super) declared: Vec<(Slot, Sym, Span)>,
    pub(super) writes: Vec<(Slot, Source)>,
    pub(super) used: Vec<Slot>,
    pub(super) tested: Vec<(Slot, Span)>,
    /// Functions that are used as values.
    pub(super) values: Vec<Def>,
    pub(super) made_from_bytes: Vec<Def>,
    /// Get numbers of another type than their own, which this is.
    pub(super) converted: Vec<(Slot, Ty)>,
}

struct Scan<'a> {
    world: &'a World,
    types: &'a Types<'a>,
    /// A borrowed constant has none, and its locals are not followed.
    owner: Option<Def>,
    body: &'a Body,
    origins: Origins<'a>,
    found: &'a mut Found,
}

fn static_at(operand: &Operand) -> Option<Def> {
    match operand.constant()?.value {
        Value::Static(it) => Some(it),
        _ => None,
    }
}

impl Source {
    fn of(slot: Option<Slot>) -> Source {
        slot.map_or(Source::Open, Source::Slot)
    }
}

impl Scan<'_> {
    fn ty(&self, operand: &Operand) -> Ty {
        self.world.operand_ty(self.body, operand)
    }

    fn field(&self, id: FieldId) -> Option<Slot> {
        let declared = self
            .world
            .field(id)
            .filter(|_| self.world.is_member(id.adt))?;
        self.types.kind(declared.ty).map(|_| Slot::Field(id))
    }

    /// The place without the references, `Option`s and the like that lead from a slot to its value.
    fn unwrapped(&self, place: &Place) -> Place {
        let mut place = self.origins.resolve(place);
        loop {
            let ty = |outer: &[Proj]| self.world.place_ty(self.body, &place.prefix(outer.len()));
            let lacks_it = |outer| self.types.inner(ty(outer)).map(|it| it.1);
            let outer = match &place.proj[..] {
                [it @ .., Proj::Deref | Proj::Field(0, _)] if lacks_it(it).is_some() => it,
                [it @ .., Proj::Downcast(to)] if lacks_it(it).is_some_and(|it| it != Some(*to)) => {
                    it
                }
                // What a `String` or a `Vec` owns.
                [it @ .., Proj::Deref, Proj::Cast(_)]
                    if self.types.kind(ty(it)) == Some(Kind::Text) =>
                {
                    it
                }
                _ => return place,
            };
            place = place.prefix(outer.len());
        }
    }

    fn slot(&self, place: &Place, part: Part) -> Option<Slot> {
        let place = self.unwrapped(place);
        match (place.proj.split_last(), part) {
            (None, _) => match self.origins.of(place.local) {
                Origin::Value(_, Rvalue::Use(it)) if let Some(it) = static_at(it) => {
                    Some(Slot::Local(it, RETURN, part))
                }
                _ => Some(Slot::Local(self.owner?, place.local, part)),
            },
            (Some((&Proj::Field(index, _), rest)), None) => {
                let outer = place.prefix(rest.len());
                match self.world.ty(self.world.place_ty(self.body, &outer)) {
                    TyKind::Tuple(_) => self.slot(&outer, Some(index)),
                    TyKind::Closure(def, ..) => Some(Slot::Capture(*def, index)),
                    _ => self.field(self.world.last_field(self.body, &place)?),
                }
            }
            _ => None,
        }
    }

    fn slots(&self, place: &Place) -> Vec<Slot> {
        let parts = self.types.parts(self.world.place_ty(self.body, place));
        parts.filter_map(|it| self.slot(place, it)).collect()
    }

    fn known(&self, value: &Value, ty: Ty, item: Option<Def>) -> Source {
        match (value, self.types.inner(ty)) {
            (&Value::Int(bits), None) => Source::Known(number(self.world, bits, ty), item),
            (Value::Bytes(start, len, hash), _) => {
                let rest = (start.len() as u64 != *len).then_some(*hash);
                Source::Known(Known::Text(start.clone(), rest), item)
            }
            (Value::Ref(it), Some((inner, _))) => self.known(it, inner, item),
            (Value::Adt(_, variant, items), Some((inner, lacks_it))) => match &items[..] {
                _ if Some(*variant) == lacks_it => Source::Absent,
                [it] => self.known(it, inner, item),
                _ => Source::Open,
            },
            _ => Source::Open,
        }
    }

    fn source(&self, operand: &Operand, part: Part) -> Source {
        match (operand, part) {
            _ if let Some(it) = static_at(operand) => Source::Slot(Slot::Local(it, RETURN, part)),
            (Operand::Const(it), None) => self.known(&it.value, it.ty, it.item),
            (Operand::Const(it), Some(index)) => match (&it.value, self.world.ty(it.ty)) {
                (Value::List(items), TyKind::Tuple(tys)) => {
                    self.known(&items[index as usize], tys[index as usize], None)
                }
                _ => Source::Open,
            },
            (Operand::Copy(it) | Operand::Move(it), _) => Source::of(self.slot(it, part)),
        }
    }

    /// Whether it is a constant, or a temporary that holds one or points to one.
    fn is_constant(&self, operand: &Operand) -> bool {
        operand
            .place()
            .is_none_or(|it| self.holds_constant(it.local))
    }

    fn holds_constant(&self, local: Local) -> bool {
        self.body.locals[local as usize].name.is_none()
            && match self.origins.of(local) {
                Origin::Value(_, Rvalue::Use(it) | Rvalue::Cast(Cast::Unsize, it, _)) => {
                    self.is_constant(it)
                }
                Origin::Value(_, Rvalue::Ref(Mutability::Not, it)) => self.holds_constant(it.local),
                Origin::Value(_, Rvalue::Aggregate(Aggregate::Adt { .. }, items)) => {
                    items.iter().all(|it| self.is_constant(it))
                }
                _ => false,
            }
    }

    fn escape(&mut self, operand: &Operand) {
        let slots = operand.place().map(|it| self.slots(it));
        self.found.used.extend(slots.into_iter().flatten());
        if self.types.lends_cell(self.ty(operand))
            && let Some(lent) = self.origins.pointee(operand)
        {
            self.open(&lent);
        }
    }

    fn open(&mut self, place: &Place) {
        // A write to a byte of a text changes the text.
        let place = self.origins.resolve(place);
        for len in 0..=place.proj.len() {
            let slots = self.slots(&place.prefix(len));
            (self.found.writes).extend(slots.into_iter().map(|it| (it, Source::Open)));
        }
    }

    fn flow(&mut self, from: &Operand, to: impl Fn(&Self, Part) -> Option<Slot>) {
        for part in self.types.parts(self.ty(from)) {
            match to(self, part) {
                Some(to) => self.found.writes.push((to, self.source(from, part))),
                None => self.escape(from),
            }
        }
    }

    /// Whether a write through the pointer at the place is known to go to what it points to.
    fn is_seen_through(&self, place: &Place) -> bool {
        (place.as_local()).is_some_and(|it| it != RETURN && self.origins.sees_through(it))
    }

    fn assign(&mut self, from: &Operand, to: &Place) {
        if self.types.lends_cell(self.world.place_ty(self.body, to)) && !self.is_seen_through(to) {
            self.escape(from);
        }
        let made = self.types.innermost(self.world.place_ty(self.body, to));
        if made != self.types.innermost(self.ty(from)) {
            (self.found.converted).extend(self.slot(to, None).map(|it| (it, made)));
        }
        self.flow(from, |this, part| this.slot(to, part));
        if self.slots(to).is_empty() {
            self.open(to);
        }
    }

    fn test(&mut self, operand: &Operand, at: Span) {
        if let Source::Slot(slot) = self.source(operand, None) {
            self.found.tested.push((slot, at));
        }
    }

    /// The two have to be of one type.
    fn link(&mut self, a: &Operand, b: &Operand) {
        for (from, to) in [(a, b), (b, a)] {
            self.flow(from, |this, part| this.slot(to.place()?, part));
        }
    }

    fn compare(&mut self, a: &Operand, b: &Operand, at: Span) {
        match (self.is_constant(a), self.is_constant(b)) {
            (false, true) => self.test(a, at),
            (true, false) => self.test(b, at),
            _ => self.link(a, b),
        }
    }

    fn statement(&mut self, to: &Place, value: &Rvalue, at: Span) {
        let made = self.world.place_ty(self.body, to);
        match value {
            Rvalue::Use(it) | Rvalue::Cast(Cast::IntToInt | Cast::Unsize, it, _)
                if self.types.is_alike(self.ty(it), made) =>
            {
                self.assign(it, to);
            }
            Rvalue::Ref(Mutability::Not, it) => {
                if self.types.lends_cell(made) && !self.is_seen_through(to) {
                    self.open(it);
                }
                for part in self.types.parts(made) {
                    let source = Source::of(self.slot(it, part));
                    (self.found.writes).extend(self.slot(to, part).map(|to| (to, source)));
                }
            }
            Rvalue::RawPtr(Mutability::Not, it)
                if !self.world.mentions(made, &|it| self.types.is_cell(it)) =>
            {
                self.found.used.extend(self.slots(it));
            }
            Rvalue::Ref(Mutability::Mut, it) | Rvalue::RawPtr(_, it) => self.open(it),
            Rvalue::Aggregate(kind, items) => self.aggregate(*kind, items, to),
            Rvalue::Binary(op, a, b)
                if *self.world.ty(made) == TyKind::Bool
                    && self.types.kind(self.ty(a)).is_some() =>
            {
                let is_order = !matches!(op, BinOp::Eq | BinOp::Ne);
                if !(is_order && (self.is_constant(a) || self.is_constant(b))) {
                    self.compare(a, b, at);
                }
            }
            _ => {
                value.operands().into_iter().for_each(|it| self.escape(it));
                self.open(to);
            }
        }
    }

    fn aggregate(&mut self, kind: Aggregate, items: &[Operand], to: &Place) {
        let wraps = self.types.inner(self.world.place_ty(self.body, to));
        for (item, index) in items.iter().zip(0..) {
            if self.types.lends_cell(self.ty(item)) {
                self.escape(item);
            }
            self.flow(item, |this, part| match (kind, wraps, part) {
                (Aggregate::Adt { variant, .. }, Some((_, lacks_it)), _) => {
                    this.slot(to, part).filter(|_| Some(variant) != lacks_it)
                }
                (
                    Aggregate::Adt {
                        def: adt,
                        variant,
                        union_field,
                    },
                    None,
                    None,
                ) => {
                    let index = union_field.unwrap_or(index);
                    this.field(FieldId {
                        adt,
                        variant,
                        index,
                    })
                }
                (Aggregate::Tuple, _, None) => this.slot(to, Some(index)),
                (Aggregate::Closure(def), _, None) => Some(Slot::Capture(def, index)),
                _ => None,
            });
        }
        if kind == Aggregate::Array {
            self.open(to);
        }
    }

    fn call(&mut self, callee: &Callee, args: &[Operand], dest: &Place, at: Span) {
        let (world, types) = (self.world, self.types);
        let made = world.place_ty(self.body, dest);
        let path = callee.named().map_or("", |it| world.path(it));
        let (home, name) = path.rsplit_once("::").unwrap_or_default();
        let first = args.first().map(|it| self.ty(it));
        let is_home = |it: Ty| types.is_cell(it) && world.adt_path(it) == home;
        let on_cell = is_home(made) || first.is_some_and(|it| is_home(world.peel_refs(it)));
        let hands_on = first.is_some_and(|it| types.is_alike(it, made));
        // What a function says about a text and a literal depends on which literal the text is.
        if let [a, b] = args
            && *world.ty(made) == TyKind::Bool
            && [a, b].map(|it| types.kind(self.ty(it))) == [Some(Kind::Text); 2]
            && self.is_constant(a) != self.is_constant(b)
        {
            self.compare(a, b, at);
        }
        let held = |this: &Self, cell| this.slot(&this.origins.pointee(cell)?, None);
        match (name, args) {
            ("new" | "get" | "load" | "into_inner", [it, ..]) if on_cell => self.assign(it, dest),
            ("set" | "store", [cell, it, ..]) if on_cell => {
                self.flow(it, |this, _| held(this, cell));
            }
            ("replace" | "swap", [cell, it, ..]) if on_cell => {
                self.flow(it, |this, _| held(this, cell));
                if types.lends_cell(self.ty(it)) {
                    self.flow(cell, |this, _| held(this, it));
                }
                self.assign(cell, dest);
            }
            ("compare_exchange" | "compare_exchange_weak", [cell, old, new, ..]) if on_cell => {
                match self.is_constant(old) {
                    true => self.test(cell, at),
                    false => self.link(cell, old),
                }
                self.flow(new, |this, _| held(this, cell));
                self.assign(cell, dest);
            }
            _ if callee.resolved().is_none_or(|it| world.is_member(it)) => {
                self.call_of_ours(callee, args, dest);
            }
            ("eq" | "ne", [a, b]) if home == "core::cmp::PartialEq" => self.compare(a, b, at),
            ("cmp", [a, b]) if home == "core::cmp::Ord" => self.link(a, b),
            ("is_some" | "is_none" | "is_ok" | "is_err" | "from_residual" | "new_debug", _) => {}
            ("default", []) => {
                let source = match types.kind(made) {
                    _ if world.adt_path(made) == "core::option::Option" => Source::Absent,
                    Some(Kind::Number) => {
                        Source::Known(number(world, 0, types.innermost(made)), None)
                    }
                    Some(Kind::Text) => Source::Known(Known::Text(Box::default(), None), None),
                    None => return self.open(dest),
                };
                (self.found.writes).extend(self.slot(dest, None).map(|it| (it, source)));
            }
            ("unwrap_or" | "or" | "max" | "min", [a, b]) if hands_on => {
                self.assign(a, dest);
                self.assign(b, dest);
            }
            (
                "unwrap" | "expect" | "branch" | "ok" | "copied" | "cloned" | "clone" | "as_ref"
                | "as_deref" | "deref" | "borrow" | "from" | "into" | "as_str" | "as_bytes"
                | "as_slice" | "to_string" | "to_owned" | "to_vec" | "into_boxed_slice",
                [it, ..],
            ) if hands_on => self.assign(it, dest),
            _ => {
                args.iter().for_each(|it| self.escape(it));
                self.open(dest);
            }
        }
    }

    /// The parameter or the result, if the signature says that it holds what is followed.
    fn in_signature(&self, func: &Func, local: Local, part: Part) -> Option<Slot> {
        let ty = match local {
            RETURN => func.output,
            _ => *func.inputs.get(local as usize - 1)?,
        };
        (!self.types.lends_cell(ty) && self.types.parts(ty).any(|it| it == part))
            .then_some(Slot::Local(func.def, local, part))
    }

    fn call_of_ours(&mut self, callee: &Callee, args: &[Operand], dest: &Place) {
        let world = self.world;
        let is_plain = |it: &&Func| it.body.is_some() && world.def(it.def).kind != DefKind::Closure;
        let func = |def: Option<Def>| world.func(def?);
        let of_trait = func(callee.named()).filter(|it| it.declared_by.is_some());
        let func = of_trait.or(func(callee.resolved()).filter(is_plain));
        for (arg, param) in args.iter().zip(1..) {
            self.flow(arg, |this, part| this.in_signature(func?, param, part));
        }
        for part in self.types.parts(world.place_ty(self.body, dest)) {
            let result = func.and_then(|it| self.in_signature(it, RETURN, part));
            match self.slot(dest, part) {
                Some(to) => self.found.writes.push((to, Source::of(result))),
                None => self.found.used.extend(result),
            }
        }
    }

    /// A method gets what is passed to the trait's, and returns for it.
    fn implements(&mut self, func: &Func, item: Def) {
        let item = self.world.func(item);
        for local in 0..=self.body.arg_count {
            for part in self.types.parts(self.body.locals[local as usize].ty) {
                let own = Slot::Local(func.def, local, part);
                match (
                    local,
                    item.and_then(|it| self.in_signature(it, local, part)),
                ) {
                    (RETURN, Some(it)) => self.found.writes.push((it, Source::Slot(own))),
                    (RETURN, None) => self.found.used.push(own),
                    (_, it) => self.found.writes.push((own, Source::of(it))),
                }
            }
        }
    }

    fn switch(&mut self, on: &Operand, at: Span) {
        match on.place().map(|it| (it, it.proj.split_last())) {
            // A pattern takes a text apart.
            Some((it, Some((Proj::ConstIndex { .. }, rest)))) => {
                let text = self.slot(&it.prefix(rest.len()), None);
                self.found.tested.extend(text.map(|it| (it, at)));
            }
            _ if self.types.kind(self.ty(on)).is_some() => self.test(on, at),
            _ => {}
        }
    }

    fn constant(&mut self, value: &Value) {
        match *value {
            Value::Fn(def) => self.found.values.push(def),
            Value::Adt(adt, variant, ref items) => {
                for (item, index) in items.iter().zip(0..) {
                    let id = FieldId {
                        adt,
                        variant,
                        index,
                    };
                    if let (Some(slot), Some(field)) = (self.field(id), self.world.field(id)) {
                        self.found
                            .writes
                            .push((slot, self.known(item, field.ty, None)));
                    }
                }
            }
            _ => {}
        }
    }

    fn block(&mut self, data: &BlockData) {
        let mut places = Vec::new();
        for stmt in &data.stmts {
            match &stmt.kind {
                StmtKind::Assign(to, value) => {
                    self.statement(to, value, stmt.span);
                    places.extend([Some(to), value.place()].into_iter().flatten());
                }
                StmtKind::SetDiscriminant(it, _) => self.open(it),
                other => other.operands().into_iter().for_each(|it| self.escape(it)),
            }
        }
        match &data.term {
            Term::Call {
                callee, args, dest, ..
            } => self.call(callee, args, dest, data.span),
            Term::Switch { on, .. } => self.switch(on, data.span),
            _ => {}
        }
        let operands = data.stmts.iter().flat_map(|it| it.kind.operands());
        for operand in operands.chain(data.term.operands()) {
            match operand {
                Operand::Const(it) => it.value.walk(&mut |it| self.constant(it)),
                Operand::Copy(it) | Operand::Move(it) => places.push(it),
            }
        }
        for proj in places.iter().flat_map(|it| &it.proj) {
            if let Proj::Index(by) = *proj {
                self.escape(&Operand::Copy(Place::local(by)));
            }
        }
    }
}

/// What `#[derive]` writes for these traits holds for an enum as well.
fn is_indifferent(world: &World, func: &Func) -> bool {
    let implements = func.implements.map_or("", |it| world.path(it));
    let modules = [
        "core::clone::",
        "core::cmp::",
        "core::hash::",
        "core::fmt::",
    ];
    world.def(func.def).flags.has(DefFlags::DERIVED)
        && modules.iter().any(|it| implements.starts_with(it))
}

pub(super) fn scan(types: &Types<'_>, func: &Func, body: &Body) -> Found {
    let (world, mut found) = (types.world, Found::default());
    if is_indifferent(world, func) {
        return found;
    }
    let promoted = body.promoted.iter().map(|it| (None, it));
    for (owner, body) in [(Some(func.def), body)].into_iter().chain(promoted) {
        found.made_from_bytes.extend(world.made_from_bytes(body));
        let (origins, found) = (Origins::new(world, body), &mut found);
        let mut scan = Scan {
            world,
            types,
            owner,
            body,
            origins,
            found,
        };
        body.blocks.iter().for_each(|it| scan.block(it));
        if let (Some(_), Some(item)) = (owner, func.implements) {
            scan.implements(func, item);
        }
    }
    // An assertion decides nothing.
    let calls = world
        .syntax(func.span.file)
        .map_or(&[][..], |it| &it.macro_calls);
    let assertions = calls
        .iter()
        .filter(|it| world.str(it.name).contains("assert"));
    (found.tested).retain(|(_, at)| !assertions.clone().any(|it| it.at.contains(at.lo)));
    for (decl, local) in body.locals.iter().zip(0..) {
        if body.is_arg(local) && types.lends_cell(decl.ty) {
            (found.writes).push((Slot::Local(func.def, local, None), Source::Open));
        }
        if let Some(name) = decl.name {
            let slots = types
                .parts(decl.ty)
                .map(|it| Slot::Local(func.def, local, it));
            found.declared.extend(slots.map(|it| (it, name, decl.span)));
        }
    }
    found
}
