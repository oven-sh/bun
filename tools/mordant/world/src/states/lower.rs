//! A body as the few operations that can change or reveal a class.

use crate::flow::Origin;
use crate::ir::*;
use crate::states::domain::*;
use crate::states::paths::{Path, Paths};
use crate::states::record::Map;
use crate::{FastSet, World};

#[derive(Clone, Copy, Debug)]
pub enum Src {
    Set(Set),
    Path(Path, Map),
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Transfer {
    Move,
    Copy,
}

#[derive(Clone, Debug)]
pub enum Op {
    /// Gives the path a class, and forgets what is within it.
    Write(Path, Src),
    /// The class may have changed.
    Blur(Path),
    /// The class has either stayed or become one of these.
    Maybe(Path, Set),
    /// The objects within `from` are now within `to`.
    Carry {
        to: Path,
        from: Path,
        how: Transfer,
    },
    /// The writes that follow fill every field of the object.
    Build(Path),
    /// If `of` is in `when`, then `other` is in `then`.
    Implies {
        of: Path,
        when: Set,
        other: Path,
        then: Set,
    },
    /// Code out of sight gets a pointer to the path.
    Escape(Path, Mutability),
    /// The field can change at any time from here on.
    Loosen(Path),
    /// Code out of sight runs, and can get at cells.
    Reenter,
    Read(Path),
    /// A group of values that is no object: arguments, a returned tuple, a constant.
    Show(Node, Vec<Src>),
    /// `to` returns what a call of `from` returns.
    Forward {
        to: Node,
        from: Node,
    },
    /// A call hands an object to a parameter that points to such a group.
    Enter {
        func: Def,
        arg: u32,
        object: Option<Path>,
    },
}

pub enum Exit {
    Goto(Vec<Block>),
    Switch(Path, Vec<(Set, Block)>),
    Return,
}

pub struct Lowered {
    pub ops: Vec<(Op, Span)>,
    pub exit: Exit,
    /// The functions that the block calls.
    pub calls: Option<Def>,
}

pub struct Lowering<'a, 'b> {
    pub shapes: &'a Shapes<'a>,
    /// The functions that can change a cell.
    pub reentrant: &'a dyn Fn(Def) -> bool,
    pub body: &'a Body,
    pub func: &'a Func,
    pub paths: &'b mut Paths<'a>,
    pub ops: Vec<(Op, Span)>,
    pub span: Span,
    /// Its operands are not on record.
    pub has_assembly: bool,
}

const NONE: Set = 1;
const SOME: Set = 2;
const OK: Set = 1;
const ERR: Set = 2;

impl Lowering<'_, '_> {
    fn world(&self) -> &World {
        self.shapes.world
    }

    fn push(&mut self, op: Op) {
        self.ops.push((op, self.span));
    }

    pub fn block(&mut self, data: &BlockData) -> Lowered {
        for stmt in &data.stmts {
            self.span = stmt.span;
            match &stmt.kind {
                StmtKind::Assign(to, value) => self.assign(to, value),
                StmtKind::SetDiscriminant(to, variant) => {
                    let to = self.paths.of(to);
                    self.write_set(to, 1 << (variant % 64));
                }
                StmtKind::CopyNonOverlapping(src, dst, _) => {
                    self.hand_over(src);
                    self.hand_over(dst);
                }
                StmtKind::StorageDead(_) => {}
            }
        }
        self.span = data.span;
        let mut calls = None;
        let exit = match &data.term {
            Term::Return => Exit::Return,
            Term::Switch {
                on,
                arms,
                otherwise,
            } => self
                .switch(on, arms, *otherwise)
                .unwrap_or_else(|| Exit::Goto(data.term.successors())),
            Term::Drop { place, to } => {
                let ty = self.world().place_ty(self.body, place);
                let path = self.paths.of(place);
                self.push(Op::Escape(path, Mutability::Mut));
                self.dropped(ty);
                Exit::Goto(vec![*to])
            }
            Term::Call {
                callee, args, dest, ..
            } => {
                calls = callee.resolved().or(callee.named());
                self.call(callee, args, dest);
                Exit::Goto(data.term.successors())
            }
            term => Exit::Goto(term.successors()),
        };
        Lowered {
            ops: std::mem::take(&mut self.ops),
            exit,
            calls,
        }
    }

    fn switch(&mut self, on: &Operand, arms: &[(u128, Block)], otherwise: Block) -> Option<Exit> {
        let place = on.place()?;
        let (path, class): (Path, Box<dyn Fn(u128) -> Option<usize>>) =
            match self.paths.origins.of(place.local) {
                Origin::Value(_, Rvalue::Discriminant(of)) if place.proj.is_empty() => {
                    let path = self.paths.of(of);
                    let Domain::Enum(def, _) = self.paths[path].domain else {
                        return None;
                    };
                    let variants = &self.shapes.world.adt(def)?.variants;
                    (
                        path,
                        Box::new(move |n| variants.iter().position(|it| it.discr == n)),
                    )
                }
                _ => {
                    let path = self.read(place);
                    (self.paths[path].domain == Domain::Bool).then_some(())?;
                    (path, Box::new(|n| Some(n as usize & 1)))
                }
            };
        let mut rest = self.paths[path].domain.all();
        let mut exits = Vec::new();
        for &(n, to) in arms {
            let set = 1 << class(n)?;
            rest &= !set;
            exits.push((set, to));
        }
        exits.push((rest, otherwise));
        Some(Exit::Switch(path, exits))
    }

    fn read(&mut self, place: &Place) -> Path {
        let path = self.paths.of(place);
        self.note_read(path);
        path
    }

    fn note_read(&mut self, path: Path) {
        let mut at = Some(path);
        while let Some(path) = at {
            if self.paths[path].slot.is_some() {
                self.push(Op::Read(path));
            }
            at = self.paths[path].parent;
        }
    }

    fn write_set(&mut self, to: Path, set: Set) {
        let all = self.paths[to].domain.all();
        let set = if set & all == 0 { all } else { set & all };
        self.write(to, Src::Set(set));
    }

    fn write_any(&mut self, to: Path) {
        self.write_set(to, Set::MAX);
    }

    fn write(&mut self, to: Path, src: Src) {
        let info = &self.paths[to];
        // The pointer can lead to any flag that is not borrowed.
        if info.in_cell && info.domain.is_flag() && self.paths.is_deref(to) {
            self.push(Op::Reenter);
        }
        self.push(Op::Write(to, src));
        self.touch_around(to);
    }

    /// A field is no placeholder for sure once a part of it has changed.
    fn touch_around(&mut self, mut path: Path) {
        while let Some(parent) = self.paths[path]
            .parent
            .filter(|_| !self.paths.is_deref(path))
        {
            path = parent;
            let info = &self.paths[path];
            if info.slot.is_some() && info.domain == Domain::Data {
                self.push(Op::Blur(path));
            }
        }
    }

    /// The class of an operand, in the domain of what it goes to.
    fn src(&mut self, operand: &Operand, domain: Domain) -> Src {
        match operand {
            Operand::Const(it) => {
                self.show_constant(&it.value);
                Src::Set(self.shapes.classify(domain, it.item, &it.value))
            }
            Operand::Copy(place) | Operand::Move(place) => {
                let path = self.read(place);
                match self.paths[path].domain == domain {
                    true => Src::Path(path, Map::Same),
                    false => Src::Set(domain.all()),
                }
            }
        }
    }

    fn show_constant(&mut self, value: &Value) {
        let mut shown = Vec::new();
        value.walk(&mut |value| {
            if let Value::Adt(def, variant, fields) = value
                && let Some(slots) = self.shapes.node(Node::Fields(*def, *variant))
            {
                let class =
                    |(slot, it): (&Slot, _)| Src::Set(self.shapes.classify(slot.domain, None, it));
                let fields = slots.iter().zip(fields).map(class).collect();
                shown.push(Op::Show(Node::Fields(*def, *variant), fields));
            }
        });
        shown.into_iter().for_each(|it| self.push(it));
    }

    /// `to = operand`.
    fn set(&mut self, to: Path, operand: &Operand) {
        let src = self.src(operand, self.paths[to].domain);
        let from = operand.place().map(|it| self.paths.of(it));
        if let Some(from) = from.filter(|&it| self.paths.is_within(it, to)) {
            self.push(Op::Escape(from, Mutability::Mut));
        }
        self.write(to, src);
        if let Some(from) = from
            && self.shapes.carries(self.paths[from].ty)
            && !self.paths.is_within(from, to)
        {
            let how = match operand {
                Operand::Move(_) if !self.paths[from].is_indirect => Transfer::Move,
                _ => Transfer::Copy,
            };
            self.push(Op::Carry { to, from, how });
        }
    }

    fn is_resolved(&self, place: &Place) -> bool {
        place.proj.is_empty()
            && place.local != RETURN
            && !self.has_assembly
            && self.paths.origins.sees_through(place.local)
    }

    fn assign(&mut self, to: &Place, value: &Rvalue) {
        let dest = self.paths.of(to);
        let domain = self.paths[dest].domain;
        self.tamper(to, to.proj.len());
        if let Rvalue::Cast(Cast::PtrToPtr | Cast::Transmute, operand, ty) = value {
            self.reinterpret(self.world().operand_ty(self.body, operand), *ty);
        }
        match value {
            Rvalue::Use(operand) => {
                self.forward(operand);
                if !self.is_resolved(to) {
                    self.lend(operand);
                }
                self.set(dest, operand);
            }
            Rvalue::Ref(m, place) | Rvalue::RawPtr(m, place) => {
                let target = self.paths.of(place);
                if *m == Mutability::Mut {
                    self.tamper(place, place.proj.len() + 1);
                }
                if !self.is_resolved(to) {
                    self.note_read(target);
                    self.escape(target, *m);
                }
                // An empty slice is as blank as the vector that it is borrowed from.
                match self.constant_at(place) {
                    Some((item, value)) => {
                        self.write_set(dest, self.shapes.classify(domain, item, &value))
                    }
                    None => self.write_any(dest),
                }
            }
            Rvalue::Cast(Cast::Unsize | Cast::PtrToPtr | Cast::IntToInt, operand, ty)
                if domain == Domain::Data && !self.narrows(operand, *ty) =>
            {
                if !self.is_resolved(to) {
                    self.lend(operand);
                }
                let src = self.src(operand, domain);
                self.write(dest, src);
            }
            Rvalue::Cast(Cast::Transmute, operand, ty) => {
                self.hand_over(operand);
                self.show_anything(*ty, Set::MAX);
                self.write_any(dest);
            }
            Rvalue::Unary(UnOp::Not, operand) if domain == Domain::Bool => {
                let src = match self.src(operand, domain) {
                    Src::Set(set) => Src::Set(Map::In(FALSE).apply(set)),
                    Src::Path(path, _) => Src::Path(path, Map::In(FALSE)),
                };
                self.write(dest, src);
            }
            Rvalue::Binary(op, left, right) if domain == Domain::Bool => {
                self.binary(dest, *op, left, right);
            }
            Rvalue::Aggregate(Aggregate::Closure(def), args)
                if self.world().def(*def).kind != DefKind::Closure =>
            {
                self.show(Node::Params(*def), args);
            }
            Rvalue::Aggregate(kind, items) => self.aggregate(dest, *kind, items),
            Rvalue::Discriminant(place) => _ = self.read(place),
            Rvalue::Repeat(item) => {
                self.hand_over(item);
                self.write_any(dest);
            }
            value => {
                for operand in value.operands() {
                    self.lend(operand);
                    self.src(operand, Domain::Data);
                }
                self.write_any(dest);
            }
        }
    }

    fn narrows(&self, operand: &Operand, to: Ty) -> bool {
        let bits = |ty| match *self.world().ty(ty) {
            TyKind::Int(_, 0) => 64,
            TyKind::Int(_, bits) => bits,
            TyKind::Char => 32,
            _ => 0,
        };
        bits(to) < bits(self.world().operand_ty(self.body, operand))
    }

    /// Zero, null and empty are placeholders, but not the only ones.
    fn test_blank(&mut self, dest: Path, when: Set, other: Path) {
        self.write_any(dest);
        self.push(Op::Implies {
            of: dest,
            when,
            other,
            then: BLANK,
        });
    }

    fn binary(&mut self, dest: Path, op: BinOp, left: &Operand, right: &Operand) {
        let of = self.shapes.domain(self.world().operand_ty(self.body, left));
        let (a, b) = (self.src(left, of), self.src(right, of));
        let implies = |this: &mut Self, when: Set, srcs: [Src; 2]| {
            // `flag |= other` reads what it writes.
            let keeps = srcs
                .iter()
                .any(|it| matches!(it, Src::Path(path, _) if *path == dest));
            if keeps {
                return this.push(Op::Maybe(dest, (TRUE | FALSE) ^ when));
            }
            this.write_any(dest);
            for src in srcs {
                match src {
                    Src::Path(other, _) => this.push(Op::Implies {
                        of: dest,
                        when,
                        other,
                        then: when,
                    }),
                    Src::Set(set) if set & when == 0 => this.write_set(dest, set),
                    Src::Set(_) => {}
                }
            }
        };
        match (op, a, b) {
            (BinOp::BitAnd, ..) if of == Domain::Bool => implies(self, TRUE, [a, b]),
            (BinOp::BitOr, ..) if of == Domain::Bool => implies(self, FALSE, [a, b]),
            (BinOp::Eq | BinOp::Ne, Src::Path(path, _), Src::Set(set))
                if set.count_ones() == 1 && of == Domain::Bool =>
            {
                let set = if op == BinOp::Eq { set } else { !set };
                self.write(dest, Src::Path(path, Map::In(set)));
            }
            (BinOp::Eq | BinOp::Ne | BinOp::Gt, Src::Path(path, _), _)
                if of == Domain::Data && right.bits() == Some(0) =>
            {
                match (op, self.world().ty(self.paths[path].ty)) {
                    (_, TyKind::Float(_)) | (BinOp::Gt, TyKind::Int(Sign::Signed, _)) => {
                        self.write_any(dest)
                    }
                    (BinOp::Eq, _) => self.test_blank(dest, TRUE, path),
                    _ => self.test_blank(dest, FALSE, path),
                }
            }
            _ => self.write_any(dest),
        }
    }

    fn aggregate(&mut self, dest: Path, kind: Aggregate, items: &[Operand]) {
        items.iter().for_each(|it| self.lend(it));
        let ty = self.paths[dest].ty;
        let object = match kind {
            Aggregate::Adt { def, .. } if self.world().as_adt(ty).is_none_or(|it| it.0 != def) => {
                // A cell, which the path leaves out.
                return match items {
                    [inner] => self.set(dest, inner),
                    _ => self.write_any(dest),
                };
            }
            Aggregate::Adt { def, variant, .. } if self.world().def(def).kind == DefKind::Enum => {
                self.write_set(
                    dest,
                    if self.paths[dest].domain.is_flag() {
                        1 << variant
                    } else {
                        Set::MAX
                    },
                );
                self.paths.variant(dest, variant)
            }
            Aggregate::Adt {
                union_field: None, ..
            }
            | Aggregate::Tuple => {
                let is_blank = |it: &Operand| {
                    it.constant().is_some_and(|it| {
                        self.shapes.classify(Domain::Data, it.item, &it.value) == BLANK
                    })
                };
                self.write_set(
                    dest,
                    if items.iter().all(is_blank) {
                        BLANK
                    } else {
                        Set::MAX
                    },
                );
                dest
            }
            _ => {
                items.iter().for_each(|it| self.hand_over(it));
                return self.write_set(dest, if items.is_empty() { BLANK } else { Set::MAX });
            }
        };
        if self.shapes.returned(self.func.def) == Some(ty) {
            let node = Node::Returns(self.func.def);
            self.show(node, items);
        }
        if self.paths[object].node.is_some() {
            self.push(Op::Build(object));
        }
        for (index, item) in (0..).zip(items) {
            let field =
                self.paths
                    .field(object, index, self.shapes.world.operand_ty(self.body, item));
            let reads = self.ops.len();
            let src = self.src(item, self.paths[field].domain);
            // `..base` takes a field along without looking at it.
            if let Src::Path(from, _) = src
                && let Some((base, slot)) = self.paths[from].slot
                && (self.paths[base].node, slot) == (self.paths[object].node, index)
            {
                self.ops.truncate(reads);
            }
            self.push(Op::Write(field, src));
            if let Some(place) = item.place() {
                let from = self.paths.of(place);
                if self.shapes.carries(self.paths[from].ty) {
                    let how = if matches!(item, Operand::Move(_)) {
                        Transfer::Move
                    } else {
                        Transfer::Copy
                    };
                    self.push(Op::Carry {
                        to: field,
                        from,
                        how,
                    });
                }
            }
        }
    }

    fn show(&mut self, node: Node, items: &[Operand]) {
        if let Some(slots) = self.shapes.node(node).filter(|it| it.len() == items.len()) {
            let src = |(slot, item): (&Slot, _)| self.src(item, slot.domain);
            let srcs = slots.iter().zip(items).map(src).collect();
            self.push(Op::Show(node, srcs));
        }
    }

    /// The groups that the type holds, with every slot in `set`.
    fn show_anything(&mut self, ty: Ty, set: Set) {
        let (mut queue, mut seen) = (vec![self.world().peel_refs(ty)], FastSet::default());
        while let Some(ty) = queue.pop() {
            let world = self.shapes.world;
            match world.ty(ty) {
                TyKind::Array(item, _) | TyKind::Slice(item) => queue.push(*item),
                TyKind::Tuple(items) => queue.extend(items),
                TyKind::Adt(def, args) if self.shapes.carries(ty) && seen.insert(ty) => {
                    queue.extend(crate::first_ty(args).filter(|_| world.holds_argument(*def)));
                    for (n, variant) in
                        (0..).zip(world.adt(*def).iter().flat_map(|it| &it.variants))
                    {
                        queue.extend(variant.fields.iter().map(|it| it.ty));
                        if let Some(slots) = self.shapes.node(Node::Fields(*def, n)) {
                            let srcs = slots.iter().map(|it| Src::Set(it.domain.all() & set));
                            self.push(Op::Show(Node::Fields(*def, n), srcs.collect()));
                        }
                    }
                }
                _ => {}
            }
        }
    }

    /// Code that has the bytes of a value can put anything there.
    fn reinterpret(&mut self, from: Ty, to: Ty) {
        let world = self.shapes.world;
        let pointee = |ty| match world.ty(ty) {
            TyKind::Ref(_, to) | TyKind::Ptr(_, to) => Some(*to),
            _ if world.adt_path(ty) == "core::ptr::non_null::NonNull" => world.first_arg(ty),
            _ => None,
        };
        if let (Some(from), Some(to)) = (pointee(from), pointee(to)) {
            for (ty, other) in [(from, to), (to, from)] {
                if world.is_bytes(other) {
                    self.show_anything(ty, Set::MAX);
                }
            }
        }
    }

    /// A tuple that the function returns without having built it.
    fn forward(&mut self, operand: &Operand) {
        let Some(tuple) = self.shapes.returned(self.func.def) else {
            return;
        };
        let mentions = |ty| self.world().mentions(ty, &|it| it == tuple);
        let is_from_outside = |it: &Place| {
            it.is_indirect()
                || self.body.is_arg(it.local)
                || !mentions(self.body.locals[it.local as usize].ty)
        };
        if operand.place().is_none_or(is_from_outside)
            && mentions(self.world().operand_ty(self.body, operand))
        {
            self.show_unknown(Node::Returns(self.func.def));
        }
    }

    /// The first `len` projections of the place lead to something that can change in part.
    fn tamper(&mut self, place: &Place, len: usize) {
        let Some(tuple) = self.shapes.returned(self.func.def) else {
            return;
        };
        let world = self.shapes.world;
        let ty = |len| world.place_ty(self.body, &place.prefix(len));
        if (0..len).any(|it| ty(it) == tuple)
            || len > place.proj.len() && world.mentions(ty(len - 1), &|it| it == tuple)
        {
            self.show_unknown(Node::Returns(self.func.def));
        }
    }

    fn show_unknown(&mut self, node: Node) {
        let slots = self.shapes.node(node).into_iter().flatten();
        let srcs = slots.map(|it| Src::Set(it.domain.all())).collect();
        self.push(Op::Show(node, srcs));
    }

    fn escape(&mut self, path: Path, m: Mutability) {
        let (info, world) = (&self.paths[path], self.shapes.world);
        let is_frozen = world.flags(info.ty).has(TyFlags::FREEZE)
            || matches!(world.ty(info.ty), TyKind::Ref(..) | TyKind::Ptr(..));
        let changes =
            m == Mutability::Mut || info.in_cell || (!is_frozen && !info.domain.is_flag());
        self.push(Op::Escape(path, m));
        if changes {
            if self.paths[path].in_cell && self.paths[path].slot.is_some() {
                self.push(Op::Loosen(path));
            }
            self.push(Op::Blur(path));
            self.touch_around(path);
        }
    }

    /// If the operand is a pointer, what it points to is out of sight from here on.
    fn lend(&mut self, operand: &Operand) {
        let Some(place) = operand.place() else {
            return;
        };
        match *self.world().ty(self.world().place_ty(self.body, place)) {
            TyKind::Ref(m, _) | TyKind::Ptr(m, _) => {
                let target = self.read(&place.project(&[Proj::Deref]));
                self.escape(target, m);
            }
            _ => {}
        }
    }

    /// The operand goes to code out of sight.
    fn hand_over(&mut self, operand: &Operand) {
        self.lend(operand);
        match operand {
            Operand::Const(it) => self.show_constant(&it.value),
            Operand::Copy(place) | Operand::Move(place) => {
                self.read(place);
                let ty = self.world().place_ty(self.body, place);
                if matches!(
                    self.world().ty(ty),
                    TyKind::Adt(..) | TyKind::Tuple(_) | TyKind::Array(..) | TyKind::Closure(..)
                ) {
                    let source = self.paths.origins.copied_from(place);
                    for place in [place, &source] {
                        let path = self.paths.of(place);
                        self.push(Op::Escape(path, Mutability::Not));
                    }
                }
            }
        }
    }

    /// The constant that the place is known to hold.
    fn constant_at(&self, place: &Place) -> Option<(Option<Def>, Value)> {
        let place = self.paths.origins.resolve(place);
        match (self.paths.origins.of(place.local), &*place.proj) {
            (Origin::Value(_, Rvalue::Use(Operand::Const(it))), []) => {
                Some((it.item, it.value.clone()))
            }
            (Origin::Value(_, Rvalue::Use(Operand::Const(it))), [Proj::Deref, ..]) => {
                Some((it.item, it.value.peel_refs().clone()))
            }
            (
                Origin::Value(_, Rvalue::Aggregate(Aggregate::Adt { def, variant, .. }, items)),
                [],
            ) => Some((
                None,
                Value::Adt(
                    *def,
                    *variant,
                    items.iter().map(|_| Value::Unknown).collect(),
                ),
            )),
            _ => None,
        }
    }

    /// The place behind however many references.
    fn behind(&self, operand: &Operand) -> Option<Place> {
        let mut place = operand.place()?.clone();
        while let TyKind::Ref(..) | TyKind::Ptr(..) =
            self.world().ty(self.world().place_ty(self.body, &place))
        {
            place = self.paths.origins.resolve(&place.project(&[Proj::Deref]));
        }
        Some(place)
    }

    fn call(&mut self, callee: &Callee, args: &[Operand], dest: &Place) {
        let to = self.paths.of(dest);
        self.tamper(dest, dest.proj.len());
        let named = callee.named();
        let (world, target) = (self.shapes.world, callee.resolved());
        if let Some(tuple) = self.shapes.returned(self.func.def)
            && world.mentions(self.paths[to].ty, &|it| it == tuple)
        {
            let unwraps = |it: Def| {
                !world.is_member(it)
                    && matches!(
                        world.name(it),
                        "branch" | "unwrap" | "expect" | "ok" | "ok_or" | "ok_or_else" | "map_err"
                    )
            };
            let has_body = |it: Def| world.func(it).is_some_and(|it| it.body.is_some());
            match target {
                Some(from) if self.shapes.returned(from) == Some(tuple) && has_body(from) => self
                    .push(Op::Forward {
                        to: Node::Returns(self.func.def),
                        from: Node::Returns(from),
                    }),
                Some(it) if unwraps(it) => args.iter().for_each(|it| self.forward(it)),
                _ => self.show_unknown(Node::Returns(self.func.def)),
            }
        }
        if self.model(callee, args, to, dest).is_some() {
            return;
        }
        if let Some(func) = named {
            self.show(Node::Params(func), args);
        }
        for (arg, operand) in (1..).zip(args) {
            if let Some((func, node)) =
                target.and_then(|it| Some((it, self.shapes.entry(it, arg)?)))
            {
                let object = operand
                    .place()
                    .map(|it| self.paths.of(&it.project(&[Proj::Deref])));
                let object = object.filter(|&it| self.paths[it].node == Some(node));
                self.push(Op::Enter { func, arg, object });
            }
        }
        args.iter().for_each(|it| self.hand_over(it));
        if self.reenters(callee, args) {
            self.push(Op::Reenter);
        }
        if let Callee::Fn { def, args: tys, .. } = callee {
            let made = crate::first_ty(tys).unwrap_or(self.paths[to].ty);
            match world.name(*def) {
                name if name.contains("zeroed") => self.show_anything(made, 1),
                "write_bytes" => self.show_anything(made, Set::MAX),
                "transmute_copy" => self.show_anything(self.paths[to].ty, Set::MAX),
                "cast" if let [from] = args => self.reinterpret(
                    world.operand_ty(self.body, from),
                    world.place_ty(self.body, dest),
                ),
                _ => {}
            }
        }
        let is_blank = args.is_empty()
            && named.is_some_and(|it| {
                names_blank(world.name(it)) || (world.name(it) == "new" && !world.is_member(it))
            });
        match self.paths[to].domain {
            Domain::Data if is_blank => self.write_set(to, BLANK),
            _ => self.write_any(to),
        }
    }

    fn dropped(&mut self, ty: Ty) {
        let drops = self.world().may_call().drops(ty);
        if self.world().hides_code(ty) || drops.iter().any(|&it| (self.reentrant)(it)) {
            self.push(Op::Reenter);
        }
    }

    fn reenters(&self, callee: &Callee, args: &[Operand]) -> bool {
        let world = self.world();
        let is_callback = |it: &Operand| {
            let ty = world.operand_ty(self.body, it);
            let runs = |ty| matches!(world.ty(ty), TyKind::Closure(..) | TyKind::FnDef(..));
            world.hides_code(ty)
                || world.mentions(ty, &runs)
                || (world.may_call().hooks(ty).iter()).any(|&it| (self.reentrant)(it))
        };
        match callee.resolved() {
            Some(func) if world.is_member(func) => (self.reentrant)(func),
            Some(_) => args.iter().any(is_callback),
            None => true,
        }
    }

    /// What `Default::default()` gives.
    fn default_of(&self, path: Path) -> Set {
        let world = self.world();
        match self.paths[path].domain {
            Domain::Bool | Domain::Data => 1,
            Domain::Enum(def, _) if world.path(def) == "core::option::Option" => NONE,
            Domain::Enum(def, _) => {
                let path = format!("<{} as core::default::Default>::default", world.path(def));
                let body = world.find(&path).first().and_then(|&it| world.body(it));
                match body
                    .as_ref()
                    .map(|it| (&*it.blocks, it.blocks[0].stmts.last()))
                {
                    Some((
                        [_],
                        Some(Stmt {
                            kind:
                                StmtKind::Assign(
                                    _,
                                    Rvalue::Aggregate(Aggregate::Adt { variant, .. }, _),
                                ),
                            ..
                        }),
                    )) => 1 << variant,
                    _ => Set::MAX,
                }
            }
        }
    }

    /// The functions of the standard library whose effect on a class is known.
    fn model(&mut self, callee: &Callee, args: &[Operand], to: Path, dest: &Place) -> Option<()> {
        let (world, def) = (self.shapes.world, callee.named()?);
        let (owner, name) = world.path(def).rsplit_once("::")?;
        let domain = self.paths[to].domain;
        if (owner, name) == ("core::default::Default", "default") && domain.is_flag() {
            self.write_set(to, self.default_of(to));
            return Some(());
        }
        let first = args.first()?;
        let raw = world.place_ty(self.body, dest);
        if name == "new" && self.shapes.is_cell(raw) && world.adt_path(raw) == owner {
            self.lend(first);
            self.set(to, first);
            return Some(());
        }
        if world.is_member(def) && !matches!(name, "is_empty" | "is_null") {
            return None;
        }
        if self.is_resolved(dest) {
            self.write_any(to);
            return Some(());
        }
        if let ("core::convert::From", "from") | ("core::convert::Into", "into") = (owner, name) {
            (world.operand_ty(self.body, first) == raw).then_some(())?;
            self.set(to, first);
            return Some(());
        }
        let place = match (owner, name) {
            ("ptr", "is_null") => first.place()?.clone(),
            _ => self.behind(first)?,
        };
        let of = self.paths.of(&place);
        let from = self.paths[of].domain;
        let is_option = owner == "core::option::Option";
        let is_result = owner == "core::result::Result";
        let derive = |this: &mut Self, map: Map| {
            this.note_read(of);
            args[1..].iter().for_each(|it| this.hand_over(it));
            this.write(to, Src::Path(of, map));
        };
        let implies = |this: &mut Self, when: Set, then: Set| {
            args.iter().for_each(|it| this.hand_over(it));
            this.push(Op::Reenter);
            this.write_any(to);
            this.push(Op::Implies {
                of: to,
                when,
                other: of,
                then,
            });
        };
        let exchange = |this: &mut Self| {
            this.note_read(of);
            let src = if from == domain {
                Src::Path(of, Map::Same)
            } else {
                Src::Set(domain.all())
            };
            this.write(to, src);
            this.push(Op::Carry {
                to,
                from: of,
                how: Transfer::Copy,
            });
        };
        match name {
            "is_some" | "is_err" if is_option || is_result => derive(self, Map::In(SOME)),
            "is_none" | "is_ok" if is_option || is_result => derive(self, Map::In(NONE)),
            "is_empty" | "is_null" if from == Domain::Data && domain == Domain::Bool => {
                self.note_read(of);
                self.test_blank(to, TRUE, of);
            }
            "as_ref" | "as_deref" | "copied" | "cloned" if is_option || is_result => {
                derive(self, Map::Same)
            }
            "as_mut" | "as_deref_mut" if is_option || is_result => {
                for variant in 0..2 {
                    let payload = self.paths.variant(of, variant);
                    self.push(Op::Escape(payload, Mutability::Mut));
                }
                derive(self, Map::Same);
            }
            "map" | "map_err" | "inspect" if is_option || is_result => {
                self.hand_over(first);
                self.push(Op::Reenter);
                derive(self, Map::Same);
            }
            "ok" if is_result => derive(self, Map::In(OK)),
            "err" if is_result => derive(self, Map::In(ERR)),
            "ok_or" if is_option => derive(self, Map::In(NONE)),
            "ok_or_else" if is_option => {
                self.push(Op::Reenter);
                derive(self, Map::In(NONE));
            }
            "then" | "then_some" if owner == "bool" => {
                self.push(Op::Reenter);
                derive(self, Map::Same);
            }
            "is_some_and" | "filter" | "and_then" | "and" | "zip" if is_option => {
                implies(self, SOME, SOME)
            }
            "is_none_or" if is_option => implies(self, FALSE, SOME),
            "or" | "or_else" if is_option => implies(self, NONE, NONE),
            "is_ok_and" if is_result => implies(self, TRUE, OK),
            "unwrap" | "expect" | "unwrap_unchecked" if is_option || is_result => {
                let variant = u32::from(is_option);
                self.push(Op::Implies {
                    of,
                    when: Set::MAX,
                    other: of,
                    then: 1 << variant,
                });
                self.unwrap(of, variant, to);
            }
            "branch" if owner == "core::ops::try_trait::Try" => {
                let variant = match world.adt_path(self.paths[of].ty) {
                    "core::result::Result" => 0,
                    "core::option::Option" => 1,
                    _ => return None,
                };
                derive(
                    self,
                    if variant == 1 {
                        Map::In(NONE)
                    } else {
                        Map::Same
                    },
                );
                let go_on = self.paths.variant(to, 0);
                let ty = world.first_arg(self.paths[of].ty)?;
                let value = self.paths.field(go_on, 0, ty);
                self.unwrap(of, variant, value);
            }
            "take" if is_option || owner == "core::mem" || owner == "core::cell::Cell" => {
                exchange(self);
                self.write_set(of, self.default_of(of));
            }
            "replace"
            | "insert"
            | "get_or_insert"
            | "get_or_insert_with"
            | "get_or_insert_default"
                if is_option =>
            {
                if name == "replace" {
                    exchange(self);
                } else {
                    self.write_any(to);
                }
                args.iter().skip(1).for_each(|it| self.hand_over(it));
                self.push(Op::Escape(of, Mutability::Mut));
                self.push(Op::Reenter);
                self.write_set(of, SOME);
            }
            "replace"
                if matches!(
                    owner,
                    "core::mem" | "core::cell::Cell" | "core::ptr" | "ptr"
                ) =>
            {
                exchange(self);
                self.lend(&args[1]);
                self.set(of, &args[1]);
            }
            "set" | "write"
                if matches!(
                    owner,
                    "core::cell::Cell"
                        | "core::ptr"
                        | "ptr"
                        | "core::mem::maybe_uninit::MaybeUninit"
                        | "core::ptr::non_null::NonNull"
                ) =>
            {
                let target = self.paths.origins.pointee(first)?;
                let of = self.paths.of(&target);
                self.lend(&args[1]);
                self.set(of, &args[1]);
                self.write_any(to);
                if name == "set" {
                    self.dropped(self.paths[of].ty);
                }
            }
            "get" | "into_inner" if owner == "core::cell::Cell" => exchange(self),
            "clone" if owner == "core::clone::Clone" && from == domain => {
                let runs = callee.resolved()?;
                (!world.is_member(runs) || world.def(runs).flags.has(DefFlags::DERIVED))
                    .then_some(())?;
                self.push(Op::Escape(of, Mutability::Not));
                derive(self, Map::Same);
                if self.reenters(callee, args) {
                    self.push(Op::Reenter);
                }
            }
            "eq" | "ne" if owner == "core::cmp::PartialEq" => {
                let other = self.behind(&args[1]);
                let known = match &args[1] {
                    Operand::Const(it) => Some(it.value.peel_refs().clone()),
                    _ => other.and_then(|it| self.constant_at(&it)).map(|it| it.1),
                };
                let (Domain::Enum(of_enum, _), Value::Adt(known, variant, fields)) = (from, known?)
                else {
                    return None;
                };
                (of_enum == known && self.shapes.compared.contains(&known)).then_some(())?;
                let (set, equal) = (1 << variant, if name == "eq" { TRUE } else { FALSE });
                self.note_read(of);
                if fields.is_empty() {
                    self.write(
                        to,
                        Src::Path(of, Map::In(if name == "eq" { set } else { !set })),
                    );
                } else {
                    self.write_any(to);
                    self.push(Op::Implies {
                        of: to,
                        when: equal,
                        other: of,
                        then: set,
                    });
                }
            }
            _ => return None,
        }
        Some(())
    }

    /// `to` is what the variant holds.
    fn unwrap(&mut self, of: Path, variant: u32, to: Path) {
        let payload = self.paths.variant(of, variant);
        let from = self.paths.field(payload, 0, self.paths[to].ty);
        let domain = self.paths[to].domain;
        let src = if self.paths[from].domain == domain {
            Src::Path(from, Map::Same)
        } else {
            Src::Set(domain.all())
        };
        self.write(to, src);
        if self.shapes.carries(self.paths[to].ty) {
            let how = if self.paths[of].is_indirect {
                Transfer::Copy
            } else {
                Transfer::Move
            };
            self.push(Op::Carry { to, from, how });
        }
    }
}
