//! The writes and the uses of slots in one body.

use std::cell::OnceCell;

use super::{Atom, Known, Named, Slot, Source, Test, Use};
use crate::flow::{Graph, Origin, Origins};
use crate::ir::*;
use crate::{FastSet, FieldId, World};

const MAX_DEPTH: u32 = 12;

#[derive(Default)]
pub(super) struct Found {
    pub(super) file: Sym,
    pub(super) is_generated: bool,
    pub(super) declared: Vec<(Slot, Sym, Span, Ty)>,
    pub(super) writes: Vec<(Slot, Source, Span)>,
    pub(super) changed: Vec<Slot>,
    pub(super) uses: Vec<(Slot, Use, Span)>,
    pub(super) named: Vec<(Slot, Named)>,
    /// The functions and closures that the body hands on, so that others call them.
    pub(super) values: Vec<Def>,
    pub(super) enums: Vec<Def>,
    pub(super) refers: Vec<(Sym, Sym)>,
}

impl Found {
    fn write(&mut self, to: Slot, sources: &[Source], at: Span) {
        self.writes.extend(sources.iter().map(|&it| (to, it, at)));
    }

    pub(super) fn used(&mut self, sources: &[Source], how: &Use, at: Span) {
        let slots = sources.iter().filter_map(|it| it.slot());
        self.uses.extend(slots.map(|it| (it, how.clone(), at)));
    }

    /// A body that tests a field for `None` and assigns to it fills a cache.
    fn fills(&mut self) {
        let is_tested = |slot| {
            let mut tests = self.uses.iter().filter(|it| matches!(it.1, Use::Is(None)));
            matches!(slot, Slot::Field(_)) && tests.any(|it| it.0 == slot)
        };
        let filled = self.writes.iter().filter(|it| is_tested(it.0));
        let filled = Vec::from_iter(filled.map(|it| (it.0, Use::Escapes, it.2)));
        self.uses.extend(filled);
    }

    /// What `borrower` stands for may assign to the slots among `sources`.
    fn lend(&mut self, sources: &[Source], borrower: Source, at: Span) {
        let slots = sources.iter().filter_map(|it| it.slot());
        self.changed.extend(slots.clone());
        self.writes.extend(slots.map(|it| (it, borrower, at)));
    }
}

#[derive(Clone, Copy)]
pub(super) enum Assigned<'a> {
    Value(&'a Rvalue),
    Call(&'a Callee, &'a [Operand]),
}

pub(super) struct Scan<'a> {
    pub(super) world: &'a World,
    cells: &'a FastSet<Def>,
    func: &'a Func,
    pub(super) body: &'a Body,
    pub(super) origins: Origins<'a>,
    graph: OnceCell<Graph>,
    reversed: OnceCell<Graph>,
    /// Every assignment to the whole of each local.
    pub(super) assigned: Vec<Vec<(Block, Span, Assigned<'a>)>>,
}

pub(super) fn scan(world: &World, cells: &FastSet<Def>, func: &Func, body: &Body) -> Found {
    let mut assigned = vec![Vec::new(); body.locals.len()];
    for (block, data) in body.each_block() {
        for stmt in &data.stmts {
            if let StmtKind::Assign(to, value) = &stmt.kind
                && let Some(local) = to.as_local()
            {
                assigned[local as usize].push((block, stmt.span, Assigned::Value(value)));
            }
        }
        if let Term::Call {
            callee, args, dest, ..
        } = &data.term
            && let Some(local) = dest.as_local()
        {
            assigned[local as usize].push((block, data.span, Assigned::Call(callee, args)));
        }
    }
    let scan = Scan {
        world,
        cells,
        func,
        body,
        origins: Origins::new(world, body),
        graph: OnceCell::new(),
        reversed: OnceCell::new(),
        assigned,
    };
    let mut found = Found {
        file: func.span.file,
        is_generated: world.is_generated(func.def),
        ..Found::default()
    };
    scan.run(&mut found);
    found.fills();
    if world.def(func.def).flags.has(DefFlags::DERIVED) {
        (found.uses, found.named, found.enums) = Default::default();
    }
    found
}

/// The types of the workspace that the type names.
pub(super) fn types_in(world: &World, ty: Ty, found: &mut Vec<Def>) {
    let all = std::cell::RefCell::new(found);
    world.mentions(ty, &|it| {
        let def = world.as_adt(it).map(|it| it.0);
        (all.borrow_mut()).extend(def.filter(|&it| world.is_member(it)));
        false
    });
}

fn copy_of(slot: Slot) -> Source {
    let negated = false;
    Source::Slot { slot, negated }
}

/// Functions of the standard library, and of cells, that return the `bool` they are given.
fn hands_back(name: &str) -> bool {
    matches!(
        name,
        "get" | "clone" | "branch" | "unwrap" | "expect" | "new" | "copied" | "cloned" | "ok"
    )
}

impl<'a> Scan<'a> {
    pub(super) fn graph(&self) -> &Graph {
        self.graph.get_or_init(|| Graph::new(self.body))
    }

    pub(super) fn reversed(&self) -> &Graph {
        self.reversed.get_or_init(|| Graph::reversed(self.body))
    }

    pub(super) fn is_bool(&self, ty: Ty) -> bool {
        *self.world.ty(ty) == TyKind::Bool
    }

    pub(super) fn ty(&self, operand: &Operand) -> Ty {
        self.world.operand_ty(self.body, operand)
    }

    /// What an `Option`, a `Result` or a cell holds.
    fn inner(&self, ty: Ty) -> Option<Ty> {
        let (def, args) = self.world.as_adt(ty)?;
        let at = match self.world.path(def) {
            "core::option::Option" | "core::result::Result" | "core::cell::Cell" => 0,
            "core::ops::control_flow::ControlFlow" => 1,
            _ if self.cells.contains(&def) => 0,
            _ => return None,
        };
        match args.get(at)? {
            Arg::Ty(ty) => Some(*ty),
            _ => None,
        }
    }

    /// The type without the references, `Option`s, `Result`s and cells around it.
    pub(super) fn payload(&self, ty: Ty) -> Ty {
        let ty = self.world.peel_refs(ty);
        self.inner(ty).map_or(ty, |it| self.payload(it))
    }

    fn holds_bool(&self, ty: Ty) -> bool {
        self.is_bool(self.payload(ty))
    }

    fn local_ty(&self, local: Local) -> Ty {
        self.body.locals[local as usize].ty
    }

    /// The item that declares the signature.
    pub(super) fn signature(&self, def: Def) -> Def {
        (self.world.func(def).and_then(|it| it.implements)).unwrap_or(def)
    }

    /// The function of the workspace that the call runs, unless it is a method of a cell.
    pub(super) fn member(&self, callee: &Callee) -> Option<&'a Func> {
        let func = self.world.func(callee.resolved().or(callee.named())?)?;
        let adt = func.self_ty.and_then(|it| self.world.as_adt(it));
        (!adt.is_some_and(|it| self.cells.contains(&it.0))).then_some(func)
    }

    pub(super) fn name(&self, callee: &Callee) -> &'a str {
        callee.named().map_or("", |it| self.world.name(it))
    }

    /// The slot that a local is, if it is more than a temporary.
    fn slot_of_local(&self, local: Local) -> Option<Slot> {
        let decl = &self.body.locals[local as usize];
        let signature = self.signature(self.func.def);
        if local == RETURN {
            Some(Slot::Return(signature))
        } else if self.body.is_arg(local) {
            Some(match self.world.ty(decl.ty) {
                TyKind::Ref(Mutability::Mut, _) => Slot::Out(signature, local),
                _ => Slot::Param(signature, local),
            })
        } else {
            (decl.name.is_some() && decl.span.expn == Expn::default())
                .then_some(Slot::Variable(self.func.def, local))
        }
    }

    /// The slot that a resolved place is, or is the payload of.
    fn slot_of_place(&self, place: &Place) -> Option<Slot> {
        for last in (0..place.proj.len()).rev() {
            let base = self.world.place_ty(self.body, &place.prefix(last));
            match (place.proj[last], self.world.ty(base)) {
                (Proj::Downcast(_) | Proj::Cast(_), _) | (Proj::Deref, TyKind::Ref(..)) => {}
                (Proj::Field(..) | Proj::Deref, _) if self.inner(base).is_some() => {}
                (Proj::Field(..), TyKind::Adt(..)) => {
                    let id = self.world.last_field(self.body, &place.prefix(last + 1))?;
                    return self.slot_of_field(id);
                }
                (Proj::Field(index, _), TyKind::Closure(def, _)) => {
                    return Some(Slot::Capture(*def, index));
                }
                _ => return None,
            }
        }
        self.slot_of_local(place.local)
    }

    fn slot_of_field(&self, id: FieldId) -> Option<Slot> {
        let declared = self.world.field(id)?.ty;
        (self.world.is_member(id.adt) && self.holds_bool(declared)).then_some(Slot::Field(id))
    }

    /// The sources of the `bool` that the operand holds.
    pub(super) fn operand(&self, operand: &Operand, depth: u32) -> Vec<Source> {
        match operand {
            Operand::Copy(place) | Operand::Move(place) => self.place(place, depth),
            Operand::Const(it) if it.item.is_none() => constant(&it.value, None),
            Operand::Const(_) => vec![Source::Computed],
        }
    }

    pub(super) fn place(&self, place: &Place, depth: u32) -> Vec<Source> {
        let place = self.origins.resolve(place);
        if let Some(slot) = self.slot_of_place(&place) {
            return vec![copy_of(slot)];
        }
        match self.tuple_item(&place) {
            _ if depth > MAX_DEPTH => vec![Source::Computed],
            Some((tuple, index)) => self.item(&tuple, index, depth + 1),
            None if self.holds_bool(self.local_ty(place.local)) => {
                self.local(place.local, depth + 1)
            }
            None => vec![Source::Computed],
        }
    }

    /// The last tuple that the place goes through, and which item of it.
    pub(super) fn tuple_item(&self, place: &Place) -> Option<(Place, u32)> {
        (0..place.proj.len()).rev().find_map(|n| {
            let Proj::Field(index, _) = place.proj[n] else {
                return None;
            };
            let base = place.prefix(n);
            let ty = self.world.place_ty(self.body, &base);
            matches!(self.world.ty(ty), TyKind::Tuple(_)).then_some((base, index))
        })
    }

    /// The sources of an item of the tuple that the place holds.
    pub(super) fn item(&self, place: &Place, index: u32, depth: u32) -> Vec<Source> {
        let tuple = self.payload(self.world.place_ty(self.body, place));
        let local = self.origins.resolve(place).local;
        let all = &self.assigned[local as usize];
        if depth > MAX_DEPTH || self.payload(self.local_ty(local)) != tuple || all.is_empty() {
            return vec![Source::Computed];
        }
        let each = all
            .iter()
            .map(|it| self.item_of(it.2, tuple, index, depth + 1));
        each.flatten().collect()
    }

    fn item_of(&self, from: Assigned<'a>, tuple: Ty, index: u32, depth: u32) -> Vec<Source> {
        let through = |operand: &Operand| match operand {
            _ if self.payload(self.ty(operand)) != tuple => Vec::new(),
            Operand::Copy(place) | Operand::Move(place) => self.item(place, index, depth),
            Operand::Const(it) => constant(&it.value, Some(index)),
        };
        let returned = |func: &Func| {
            (self.payload(func.output) == tuple)
                .then(|| copy_of(Slot::ReturnItem(self.signature(func.def), index)))
        };
        match from {
            Assigned::Value(Rvalue::Aggregate(Aggregate::Tuple, items)) => {
                (items.get(index as usize)).map_or(Vec::new(), |it| self.operand(it, depth))
            }
            Assigned::Value(Rvalue::Aggregate(Aggregate::Adt { .. }, items)) => {
                items.iter().flat_map(through).collect()
            }
            Assigned::Value(Rvalue::Use(operand)) => through(operand),
            Assigned::Value(Rvalue::Ref(_, place)) => self.item(place, index, depth),
            Assigned::Value(_) => vec![Source::Computed],
            Assigned::Call(callee, _) if self.name(callee) == "from_residual" => Vec::new(),
            Assigned::Call(callee, args) => {
                let of_argument = |arg| match self.world.ty(self.ty(arg)) {
                    TyKind::Closure(def, _) | TyKind::FnDef(def, _) => {
                        Vec::from_iter(self.world.func(*def).and_then(returned))
                    }
                    _ => through(arg),
                };
                let all: Vec<Source> = match self.member(callee) {
                    Some(func) => Vec::from_iter(returned(func)),
                    None => args.iter().flat_map(of_argument).collect(),
                };
                if all.is_empty() {
                    vec![Source::Computed]
                } else {
                    all
                }
            }
        }
    }

    /// The sources of what is assigned to the local.
    pub(super) fn local(&self, local: Local, depth: u32) -> Vec<Source> {
        let all = &self.assigned[local as usize];
        let each: Vec<Vec<Source>> = all
            .iter()
            .map(|it| self.assigned(it.2, it.1, depth))
            .collect();
        let literal = |(at, sources): (&(Block, _, _), &Vec<Source>)| match sources[..] {
            [Source::Literal(value)] => Some((at.0, value)),
            _ => None,
        };
        let literals: Vec<(Block, bool)> = all.iter().zip(&each).filter_map(literal).collect();
        if all.is_empty() {
            vec![Source::Computed]
        } else if all.len() == 1 || literals.is_empty() || !self.is_bool(self.local_ty(local)) {
            each.concat()
        } else if literals.len() < all.len() {
            vec![Source::Logic]
        } else {
            (self.decided(&literals, depth)).unwrap_or(vec![Source::Computed])
        }
    }

    /// The one test that decides between blocks that each assign a literal.
    fn decided(&self, blocks: &[(Block, bool)], depth: u32) -> Option<Vec<Source>> {
        let mut top = blocks.first()?.0;
        while !blocks.iter().all(|it| self.graph().dominates(top, it.0)) {
            top = self.graph().immediate_dominator(top)?;
        }
        let value_at = |block| blocks.iter().find(|it| it.0 == block).map(|it| it.1);
        let value_after = |mut block: Block| loop {
            match (value_at(block), &self.body.block(block).term) {
                (None, Term::Goto(to)) if !self.graph().closes_loop(block, *to) => block = *to,
                (value, _) => return value,
            }
        };
        let leaves = |from: Block| {
            let after = self.graph().reachable_after(&[from], |it| it == top);
            !blocks.iter().any(|it| after[it.0 as usize])
        };
        let term = &self.body.block(top).term;
        let is_plain = |to| value_after(to).is_some() || leaves(to);
        let Term::Switch {
            on,
            arms,
            otherwise,
        } = term
        else {
            return None;
        };
        if value_at(top).is_some() || !term.successors().into_iter().all(is_plain) {
            return None;
        }
        if self.is_bool(self.ty(on)) {
            let negated = !value_after(*otherwise)?;
            let sources = self.operand(on, depth + 1).into_iter();
            return Some(sources.map(|it| it.negated(negated)).collect());
        }
        let (_, adt) = self.switched_enum(on)?;
        let side = |wanted| {
            let target = |it: &Variant| arms.iter().find(|arm| arm.0 == it.discr);
            let value = |it| value_after(target(it).map_or(*otherwise, |arm| arm.1));
            let mut on_side = (0..)
                .zip(&adt.variants)
                .filter(|it| value(it.1) == Some(wanted));
            on_side
                .next()
                .filter(|_| on_side.next().is_none())
                .map(|it| it.0)
        };
        let (adt, yes, no) = (adt.def, side(true), side(false));
        let at = self.body.block(top).span;
        Some(vec![Source::Test(Test { adt, yes, no }, at)])
    }

    pub(super) fn switched_enum(&self, on: &Operand) -> Option<(&'a Place, &'a Adt)> {
        let Origin::Value(_, Rvalue::Discriminant(place)) = self.origins.of(on.as_local()?) else {
            return None;
        };
        let (def, _) = self.world.as_adt(self.world.place_ty(self.body, place))?;
        Some((place, self.world.adt(def)?))
    }

    fn assigned(&self, from: Assigned<'a>, at: Span, depth: u32) -> Vec<Source> {
        let negated = |all: Vec<Source>| all.into_iter().map(|it| it.negated(true)).collect();
        match from {
            Assigned::Value(Rvalue::Use(it)) => self.operand(it, depth),
            Assigned::Value(Rvalue::Ref(_, place)) => self.place(place, depth),
            Assigned::Value(Rvalue::Unary(UnOp::Not, it)) => negated(self.operand(it, depth)),
            Assigned::Value(Rvalue::Aggregate(Aggregate::Adt { .. }, items)) => (items.iter())
                .filter(|it| self.holds_bool(self.ty(it)))
                .flat_map(|it| self.operand(it, depth))
                .collect(),
            Assigned::Value(_) => vec![Source::Computed],
            Assigned::Call(callee, args) => match (self.name(callee), args, self.member(callee)) {
                (name @ ("eq" | "ne"), [left, right], _) => {
                    vec![self.equality(left, right, at).negated(name == "ne")]
                }
                (_, _, Some(func)) if self.holds_bool(func.output) => {
                    vec![copy_of(Slot::Return(self.signature(func.def)))]
                }
                ("from_residual", ..) => Vec::new(),
                ("and_then" | "map" | "then" | "find_map", [_, last], None) => {
                    match self.world.ty(self.ty(last)) {
                        TyKind::Closure(def, _) | TyKind::FnDef(def, _) => {
                            vec![copy_of(Slot::Return(*def))]
                        }
                        _ => vec![Source::Computed],
                    }
                }
                ("default", [], None) => vec![Source::Default],
                ("not", [it], None) => negated(self.operand(it, depth)),
                (name, [first, ..], None)
                    if (hands_back(name) || matches!(name, "replace" | "take"))
                        && self.holds_bool(self.ty(first)) =>
                {
                    self.operand(first, depth)
                }
                _ => vec![Source::Computed],
            },
        }
    }

    fn equality(&self, left: &Operand, right: &Operand, at: Span) -> Source {
        let is_compared = |adt| {
            let ty = self.world.peel_refs(self.ty(left));
            self.world.as_adt(ty).is_some_and(|it| it.0 == adt)
        };
        match (self.atom(left), self.atom(right)) {
            (Atom::Variant(..), Atom::Variant(..)) => Source::Computed,
            (Atom::Variant(adt, yes), _) | (_, Atom::Variant(adt, yes)) if is_compared(adt) => {
                let no = self.world.two_variants(adt).map(|_| 1 - yes);
                let yes = Some(yes);
                Source::Test(Test { adt, yes, no }, at)
            }
            _ => Source::Computed,
        }
    }

    fn run(&self, found: &mut Found) {
        self.locals(found);
        self.returned_items(found);
        self.callers_of_tuples(found);
        for (block, data) in self.body.each_block() {
            for stmt in &data.stmts {
                if let StmtKind::Assign(to, value) = &stmt.kind {
                    self.store(to, Assigned::Value(value), stmt.span, found);
                    let before = found.writes.len();
                    self.statement(value, stmt.span, found);
                    self.name_writer(block, before, found);
                }
            }
            match &data.term {
                Term::Call {
                    callee, args, dest, ..
                } => {
                    self.store(dest, Assigned::Call(callee, args), data.span, found);
                    let before = found.writes.len();
                    self.call(block, callee, args, found);
                    if self.member(callee).is_some() {
                        self.name_writer(block, before, found);
                    }
                }
                Term::Switch { .. } => {
                    self.switch(block, found);
                    self.switch_on_option(block, found);
                }
                _ => {}
            }
        }
        let mut types = Vec::from_iter(self.body.locals.iter().map(|it| it.ty));
        for it in (self.body.operands().into_iter()).filter_map(Operand::constant) {
            types.push(it.ty);
            it.value
                .walk(&mut |value| self.constant_parts(value, found));
        }
        types.sort_unstable();
        types.dedup();
        let mut named = Vec::new();
        (types.into_iter()).for_each(|it| types_in(self.world, it, &mut named));
        let krate = |def| self.world.def(def).krate;
        found.refers = (named.iter().map(|&it| (krate(self.func.def), krate(it)))).collect();
        found.refers.sort_unstable();
        found.refers.dedup();
        named.retain(|&it| self.world.two_variants(it).is_some());
        found.enums = named;
    }

    fn locals(&self, found: &mut Found) {
        let with_bool = (0..).zip(&self.body.locals);
        for (local, decl) in with_bool.filter(|it| self.holds_bool(it.1.ty)) {
            let slot = self.slot_of_local(local);
            let name = decl.name.unwrap_or_default();
            (found.declared).extend(slot.map(|it| (it, name, decl.span, decl.ty)));
            let all = &self.assigned[local as usize];
            let Some(first) = all.first() else { continue };
            let sources = self.local(local, 0);
            // In `a && b`, `b` is assigned to what the other path sets to a literal.
            for &(_, span, from) in all.iter().filter(|_| sources == [Source::Logic]) {
                found.used(&self.assigned(from, span, 0), &Use::Logic, span);
            }
            if let Some(slot) = slot {
                found.write(slot, &sources, first.1);
            }
        }
        for (name, place) in &self.body.captures {
            // A captured `self.flag` is called `self__flag`.
            let name = self.world.str(*name).rsplit("__").next();
            let name = name.and_then(|it| self.world.sym(it)).unwrap_or_default();
            let ty = self.world.place_ty(self.body, place);
            let slot = self.slot_of_place(place).filter(|_| self.holds_bool(ty));
            (found.declared).extend(slot.map(|it| (it, name, self.func.span, ty)));
        }
    }

    fn returned_items(&self, found: &mut Found) {
        let tuple = self.payload(self.local_ty(RETURN));
        let TyKind::Tuple(items) = self.world.ty(tuple) else {
            return;
        };
        for (index, _) in (0..).zip(items).filter(|it| self.is_bool(*it.1)) {
            let slot = Slot::ReturnItem(self.signature(self.func.def), index);
            for &(_, span, from) in &self.assigned[RETURN as usize] {
                found.write(slot, &self.item_of(from, tuple, index, 0), span);
            }
        }
    }

    fn name_writer(&self, block: Block, before: usize, found: &mut Found) {
        for &(slot, source, at) in &found.writes[before..] {
            if let Source::Literal(value) = source {
                let mut func = self.func;
                while let Some(parent) = func.parent.and_then(|it| self.world.func(it)) {
                    func = parent;
                }
                let mut atoms = self.case_of(block);
                atoms.push(Atom::Fn(func.def));
                let by = Known::Writer;
                found.named.push((
                    slot,
                    Named {
                        value,
                        by,
                        atoms,
                        at,
                    },
                ));
            }
        }
    }

    /// The blocks that a switch on a `bool` goes to when it is true and when it is false.
    pub(super) fn branch_at(&self, block: Block) -> Option<(&'a Operand, [Block; 2])> {
        match &self.body.block(block).term {
            Term::Switch {
                on,
                arms,
                otherwise,
            } if self.is_bool(self.ty(on)) => match arms[..] {
                [(0, no)] => Some((on, [*otherwise, no])),
                _ => None,
            },
            _ => None,
        }
    }

    fn switch(&self, block: Block, found: &mut Found) {
        let Some((on, [yes, no])) = self.branch_at(block) else {
            return;
        };
        let at = self.body.block(block).span;
        for source in self.operand(on, 0) {
            let Source::Slot { slot, negated } = source else {
                continue;
            };
            let (yes, no) = if negated { (no, yes) } else { (yes, no) };
            (found.uses).extend(self.branch(block, yes, no).map(|how| (slot, how, at)));
            if !matches!(slot, Slot::Return(_)) {
                for (value, head) in [(true, yes), (false, no)] {
                    let (by, atoms) = (Known::Arm, self.named_under(head));
                    found.named.push((
                        slot,
                        Named {
                            value,
                            by,
                            atoms,
                            at,
                        },
                    ));
                }
            }
        }
    }

    fn constant_parts(&self, value: &Value, found: &mut Found) {
        match *value {
            Value::Fn(def) => found.values.push(def),
            Value::Adt(adt, variant, ref values) => {
                for (index, value) in (0..).zip(values) {
                    if let Some(slot) = self.slot_of_field(FieldId {
                        adt,
                        variant,
                        index,
                    }) {
                        found.write(slot, &constant(value, None), self.func.span);
                    }
                }
            }
            _ => {}
        }
    }

    fn store(&self, to: &Place, from: Assigned<'a>, at: Span, found: &mut Found) {
        if !to.proj.is_empty() && self.holds_bool(self.world.place_ty(self.body, to)) {
            let sources = self.assigned(from, at, 0);
            match self.slot_of_place(&self.origins.resolve(to)) {
                Some(slot) => {
                    found.changed.push(slot);
                    found.write(slot, &sources, at);
                }
                None => found.used(&sources, &Use::Escapes, at),
            }
        }
    }

    fn hand_on(&self, operand: &Operand, found: &mut Found) {
        if let TyKind::Closure(def, _) = self.world.ty(self.world.peel_refs(self.ty(operand))) {
            found.values.push(*def);
        }
    }

    fn statement(&self, value: &'a Rvalue, at: Span, found: &mut Found) {
        match value {
            Rvalue::Aggregate(kind, items) => {
                for (index, item) in (0..).zip(items) {
                    self.part(*kind, index, item, at, found);
                }
            }
            Rvalue::Cast(_, it, _) if self.is_bool(self.ty(it)) => {
                found.used(&self.operand(it, 0), &Use::Number, at);
            }
            Rvalue::Cast(_, it, _) => self.hand_on(it, found),
            Rvalue::Binary(op, left, right) if self.is_bool(self.ty(left)) => {
                let how = match op {
                    BinOp::Eq | BinOp::Ne | BinOp::BitXor => Use::Compared,
                    _ => Use::Logic,
                };
                found.used(&self.operand(left, 0), &how, at);
                found.used(&self.operand(right, 0), &how, at);
            }
            _ => {}
        }
    }

    fn part(&self, of: Aggregate, index: u32, item: &Operand, at: Span, found: &mut Found) {
        if !matches!(of, Aggregate::Closure(_)) {
            self.hand_on(item, found);
        }
        if !self.holds_bool(self.ty(item)) {
            return;
        }
        let slot = match of {
            Aggregate::Adt {
                def: adt, variant, ..
            } if self.world.is_member(adt) => self.slot_of_field(FieldId {
                adt,
                variant,
                index,
            }),
            Aggregate::Closure(def) => Some(Slot::Capture(def, index)),
            Aggregate::Array => None,
            _ => return,
        };
        let sources = self.operand(item, 0);
        let Some(slot) = slot else {
            return found.used(&sources, &Use::Escapes, at);
        };
        found.write(slot, &sources, at);
        if let TyKind::Ref(Mutability::Mut, _) = self.world.ty(self.ty(item)) {
            found.lend(&sources, copy_of(slot), at);
        }
    }

    fn call(&self, block: Block, callee: &Callee, args: &'a [Operand], found: &mut Found) {
        let at = self.body.block(block).span;
        let member = self.member(callee);
        let is_closure = |it: &&Func| self.world.def(it.def).kind == DefKind::Closure;
        if let (Some(closure), [_, tuple]) = (member.filter(is_closure), args) {
            for (index, &ty) in (0..).zip(closure.inputs.iter().skip(1)) {
                if let Some(tuple) = tuple.place().filter(|_| self.is_bool(ty)) {
                    let slot = Slot::Param(closure.def, index + 2);
                    found.write(slot, &self.item(tuple, index, 0), at);
                }
            }
            return;
        }
        for (local, arg) in (1..).zip(args) {
            self.hand_on(arg, found);
            let ty = self.ty(arg);
            if !self.holds_bool(ty) {
                continue;
            }
            let is_mut = matches!(self.world.ty(ty), TyKind::Ref(Mutability::Mut, _));
            let sources = self.operand(arg, 0);
            let declares = |it: &&Func| it.inputs.get(local as usize - 1) == Some(&ty);
            match member.filter(declares).map(|it| self.signature(it.def)) {
                Some(def) if is_mut => {
                    found.lend(&sources, copy_of(Slot::Out(def, local)), at);
                    self.lent(block, &sources, Slot::Out(def, local), found);
                }
                Some(def) => found.write(Slot::Param(def, local), &sources, at),
                None => match (self.name(callee), local, args) {
                    ("set" | "replace", 1, [_, value]) => {
                        let values = self.operand(value, 0);
                        values.iter().for_each(|&it| found.lend(&sources, it, at));
                    }
                    ("take", 1, _) => found.lend(&sources, Source::Default, at),
                    ("set" | "replace", 2, _) | ("not" | "from_residual", ..) => {}
                    (name, ..) if hands_back(name) => {}
                    (name, ..) => {
                        if is_mut {
                            found.lend(&sources, Source::Computed, at);
                        }
                        found.used(&sources, &self.use_by(name, args), at);
                    }
                },
            }
        }
    }

    /// What a function that does not declare a `bool` does with one.
    fn use_by(&self, name: &str, args: &[Operand]) -> Use {
        let wanted = args.iter().find_map(|it| match self.atom(it) {
            Atom::Bool(value) => Some(value),
            _ => None,
        });
        let is_optional = args.first().is_some_and(|it| self.is_optional(self.ty(it)));
        match name {
            "is_none" | "is_some" => Use::Is(None),
            "eq" | "ne" if is_optional && wanted.is_some() => Use::Is(wanted),
            "eq" | "ne" | "cmp" => Use::Compared,
            "then" | "then_some" => Use::Skips,
            "from" | "into" => Use::Number,
            _ => Use::Escapes,
        }
    }
}

/// The `bool` in a constant, or in an item of the tuple in it.
fn constant(value: &Value, item: Option<u32>) -> Vec<Source> {
    match (value.peel_refs(), item) {
        (Value::Int(bits), None) => vec![Source::Literal(*bits != 0)],
        (Value::List(items), Some(index)) => {
            (items.get(index as usize)).map_or(Vec::new(), |it| constant(it, None))
        }
        (Value::Adt(_, _, fields), _) => {
            (fields.first()).map_or(Vec::new(), |it| constant(it, item))
        }
        (Value::Param(_), None) => vec![Source::Generic],
        _ => vec![Source::Computed],
    }
}
