use std::collections::{BTreeMap, BTreeSet};

use crate::calls::parts;
use crate::flow::{Graph, Origin, Origins, Site};
use crate::ir::*;
use crate::{Config, FastMap, FastSet, FieldId, Finding, Lint, Location, Pass, World};

/// A raw pointer in a field, a parameter, a result or a static, which the workspace both sets to
/// null and tests for null, there or in a declaration that the value is copied from or to. Null
/// stands for "there is none", and only some readers may know. `Option<NonNull<T>>` has the same
/// size and makes every reader handle the empty case.
///
/// Stays quiet when something else dictates the type (foreign code that calls the function, finds
/// the field or writes to it, a caller or a trait outside the workspace, a use as a value, a macro,
/// a generator, a twin for another platform), on unions and atomics, on the start of a slice whose
/// length is beside it, and when only debug code tests the pointer.
pub const LINT: Lint = Lint {
    name: "null_means_absent",
    group: "state",
    summary: "a raw pointer whose null stands for \"there is none\"",
};

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Slot {
    Field(FieldId),
    /// Of the trait's method, for a method that implements one.
    Param(Def, Local),
    /// Of a function or a static.
    Value(Def),
}

#[derive(Clone, Copy, PartialEq)]
enum Source {
    Null(Span),
    Slot(Slot),
}

#[derive(Clone, Copy)]
enum Fact {
    /// Written to or, for the result of a function, asked for.
    Used,
    GetsNull,
    Gets(Slot),
    /// Where that slot cannot be null.
    GetsChecked(Slot),
    Tested,
    StartsSlice,
    /// To code that takes it for a raw pointer.
    Lent,
}

#[derive(Default)]
struct Found {
    facts: Vec<(Slot, Fact, Span)>,
    given_to_foreign: Vec<Ty>,
    built: Vec<Def>,
    /// The functions whose signature has to fit more than the calls that someone wrote.
    pinned: Vec<Def>,
}

type At = (Site, Span);
type Seen = FastSet<(Local, Site)>;

struct Scan<'a> {
    world: &'a World,
    cells: &'a FastSet<Def>,
    func: &'a Func,
    body: &'a Body,
    origins: Origins<'a>,
    graph: Graph,
    /// For each local, the first site that sees each assignment. A mutable borrow counts as one.
    assigned: Vec<Vec<(At, Origin<'a>)>>,
}

fn signature(func: &Func) -> Def {
    func.implements.unwrap_or(func.def)
}

fn is_pointer(world: &World, ty: Ty) -> bool {
    matches!(world.ty(ty), TyKind::Ptr(..))
}

fn field(adt: Def, variant: u32, index: u32) -> FieldId {
    FieldId {
        adt,
        variant,
        index,
    }
}

/// The assignments and the calls, with what they assign to.
fn steps(body: &Body) -> Vec<(At, &Place, Origin<'_>)> {
    let mut all = Vec::new();
    for (block, data) in body.each_block() {
        let site = |index: usize| Site {
            block,
            index: index as u32,
        };
        for (index, stmt) in data.stmts.iter().enumerate() {
            if let StmtKind::Assign(to, value) = &stmt.kind {
                all.push((
                    (site(index), stmt.span),
                    to,
                    Origin::Value(site(index), value),
                ));
            }
        }
        if let Term::Call {
            callee, args, dest, ..
        } = &data.term
        {
            let site = site(data.stmts.len());
            all.push(((site, data.span), dest, Origin::Call(site, callee, args)));
        }
    }
    all
}

fn assignments(body: &Body) -> Vec<Vec<(At, Origin<'_>)>> {
    let start = (Site { block: 0, index: 0 }, Span::default());
    let args = |local| Vec::from_iter(body.is_arg(local).then_some((start, Origin::Arg)));
    let mut assigned = Vec::from_iter((0..body.locals.len() as Local).map(args));
    for ((Site { block, index }, span), to, origin) in steps(body) {
        let borrowed = match origin {
            Origin::Value(
                _,
                Rvalue::Ref(Mutability::Mut, it) | Rvalue::RawPtr(Mutability::Mut, it),
            ) => Some((it, Origin::Many)),
            _ => None,
        };
        let index = index + 1;
        for (to, origin) in borrowed.into_iter().chain([(to, origin)]) {
            let seen_from = (!to.is_indirect()).then_some(((Site { block, index }, span), origin));
            assigned[to.local as usize].extend(seen_from);
        }
    }
    assigned
}

impl<'a> Scan<'a> {
    fn is_cell(&self, ty: Ty) -> bool {
        (self.world.as_adt(ty)).is_some_and(|it| self.cells.contains(&it.0))
    }

    fn holds_pointer(&self, ty: Ty) -> bool {
        let held = self.world.first_arg(ty).filter(|_| self.is_cell(ty));
        is_pointer(self.world, held.unwrap_or(ty))
    }

    fn field(&self, id: FieldId) -> Option<Slot> {
        let is_union = self.world.def(id.adt).kind == DefKind::Union;
        (!is_union && self.holds_pointer(self.world.field(id)?.ty)).then_some(Slot::Field(id))
    }

    fn value(&self, of: Def) -> Option<Slot> {
        let func = self.world.func(of)?;
        (self.holds_pointer(func.output)).then_some(Slot::Value(signature(func)))
    }

    /// The name of a method of a cell, or of a function from outside the workspace.
    fn known(&self, callee: &Callee) -> &'a str {
        let on_cell = |it: &Func| it.self_ty.is_some_and(|it| self.is_cell(it));
        let is_known = |&it: &Def| self.world.func(it).is_none_or(on_cell);
        let def = callee.resolved().or(callee.named()).filter(is_known);
        def.map_or("", |it| self.world.name(it))
    }

    /// The assignments to the local that can be the last one before `at`.
    fn reaching(&self, local: Local, at: Site) -> Vec<(At, Origin<'a>)> {
        let all = &self.assigned[local as usize];
        let sites = || all.iter().map(|it| it.0.0);
        let is_above = |it: Site| it.block == at.block && it <= at;
        if let Some(&last) = all.iter().rfind(|it| is_above(it.0.0)) {
            return vec![last];
        }
        let gets_there = |from: Site| {
            let assigns = |block| sites().any(|it| it.block == block);
            !sites().any(|it| it.block == from.block && it > from)
                && self.graph.reachable_after(&[from.block], assigns)[at.block as usize]
        };
        let reaching = all.iter().filter(|it| all.len() == 1 || gets_there(it.0.0));
        reaching.copied().collect()
    }

    /// A reference or a cell stands for the pointer in it.
    fn place(&self, place: &Place, at: Site, seen: &mut Seen) -> Vec<Source> {
        let place = self.origins.resolve(place);
        let (local, ty) = (place.local, self.body.locals[place.local as usize].ty);
        let item = match (&*place.proj, self.world.ty(ty)) {
            ([], _) | ([Proj::Deref], TyKind::Ref(..)) => None,
            (&[Proj::Field(index, _)], TyKind::Tuple(_)) => Some(index as usize),
            _ => return Vec::from_iter(self.target(&place).map(Source::Slot)),
        };
        let from = |((site, span), origin): (At, Origin<'a>)| match (origin, item) {
            (Origin::Value(at, Rvalue::Aggregate(_, items)), Some(index)) => {
                (items.get(index)).map_or(Vec::new(), |it| self.operand(it, (at, span), seen))
            }
            (Origin::Arg, None) if is_pointer(self.world, ty) => {
                vec![Source::Slot(Slot::Param(signature(self.func), local))]
            }
            (origin, None) if seen.insert((local, site)) => self.origin(origin, ty, span, seen),
            _ => Vec::new(),
        };
        self.reaching(local, at)
            .into_iter()
            .flat_map(from)
            .collect()
    }

    fn operand(&self, operand: &Operand, (at, span): At, seen: &mut Seen) -> Vec<Source> {
        let is_null = |def| {
            matches!(
                self.world.path(def),
                "core::ptr::null" | "core::ptr::null_mut"
            )
        };
        match operand {
            Operand::Copy(place) | Operand::Move(place) => self.place(place, at, seen),
            Operand::Const(it) => Vec::from_iter(match it.value {
                Value::Int(0) => Some(Source::Null(span)),
                Value::Fn(def) => is_null(def).then_some(Source::Null(span)),
                Value::Static(def) => self.value(def).map(Source::Slot),
                _ => None,
            }),
        }
    }

    fn origin(&self, origin: Origin<'a>, ty: Ty, span: Span, seen: &mut Seen) -> Vec<Source> {
        let value = |of: Option<Def>| Some(Source::Slot(self.value(of?)?));
        match origin {
            Origin::Value(at, Rvalue::Use(it) | Rvalue::Cast(_, it, _)) => {
                self.operand(it, (at, span), seen)
            }
            Origin::Value(at, Rvalue::Ref(_, it)) => self.place(it, at, seen),
            Origin::Value(_, &Rvalue::ThreadLocal(def)) => Vec::from_iter(value(Some(def))),
            Origin::Call(at, callee, args) => match (self.known(callee), args) {
                ("null" | "null_mut" | "default", []) | ("unwrap_or_default", _) => {
                    Vec::from_iter(self.holds_pointer(ty).then_some(Source::Null(span)))
                }
                ("unwrap_or" | "unwrap_or_else" | "map_or" | "map_or_else", [_, it, ..])
                | ("cast" | "cast_mut" | "cast_const" | "addr" | "get" | "take", [it]) => {
                    self.operand(it, (at, span), seen)
                }
                ("replace", [it, _]) => {
                    (self.origins.pointee(it)).map_or(Vec::new(), |it| self.place(&it, at, seen))
                }
                ("new", [it]) if self.is_cell(ty) => self.operand(it, (at, span), seen),
                _ => Vec::from_iter(value(callee.resolved().or(callee.named()))),
            },
            _ => Vec::new(),
        }
    }

    fn sources(&self, operand: &Operand, at: At) -> Vec<Source> {
        self.operand(operand, at, &mut Seen::default())
    }

    /// The slot that a write to the place sets.
    fn target(&self, place: &Place) -> Option<Slot> {
        let place = self.origins.resolve(place);
        match (place.local, &*place.proj, self.origins.of(place.local)) {
            (RETURN, [], _) => self.value(self.func.def),
            (_, [Proj::Deref], Origin::Value(_, &Rvalue::ThreadLocal(def))) => self.value(def),
            (_, [Proj::Deref], Origin::Value(_, Rvalue::Use(it))) => match it.constant()?.value {
                Value::Static(def) => self.value(def),
                _ => None,
            },
            _ => self.field(self.world.last_field(self.body, &place)?),
        }
    }

    fn uncast(&self, pointer: &'a Operand) -> &'a Operand {
        match pointer.as_local().map(|it| self.origins.of(it)) {
            Some(Origin::Value(_, Rvalue::Use(it) | Rvalue::Cast(_, it, _))) => self.uncast(it),
            Some(Origin::Call(_, callee, [it])) if self.known(callee) == "cast" => self.uncast(it),
            _ => pointer,
        }
    }

    /// What is compared with null, if that is the other side.
    fn beside_null(&self, a: &'a Operand, b: &'a Operand) -> Option<&'a Operand> {
        let is_null = |it: &Operand| match it.as_local().map(|it| self.origins.of(it)) {
            Some(Origin::Call(_, it, [])) => matches!(self.known(it), "null" | "null_mut"),
            _ => it.bits() == Some(0),
        };
        let mut sides = [(a, b), (b, a)].into_iter();
        Some(sides.find(|it| is_null(self.uncast(it.1)))?.0)
    }

    /// Whether the place holds the outcome of the test, in some form.
    fn tells(&self, place: Option<&Place>, test: Site) -> bool {
        match place.map(|it| self.origins.of(it.local)) {
            Some(Origin::Value(at, _) | Origin::Call(at, ..)) if at == test => true,
            Some(Origin::Value(_, Rvalue::Use(it) | Rvalue::Unary(_, it)))
            | Some(Origin::Call(_, _, [it, ..])) => self.tells(it.place(), test),
            Some(Origin::Value(_, it)) => self.tells(it.place(), test),
            _ => false,
        }
    }

    /// Whether the code branches on the test, and gets to `at` whatever the outcome is.
    fn joins_before(&self, test: Site, at: Site) -> bool {
        let gets_there = |from: Block| {
            from == at.block
                || matches!(self.body.block(from).term, Term::Unreachable)
                || self.graph.reachable_after(&[from], |it| it == test.block)[at.block as usize]
        };
        let terms = self.body.blocks.iter().map(|it| &it.term);
        let on_test =
            |it: &&Term| matches!(it, Term::Switch { on, .. } if self.tells(on.place(), test));
        let arms = Vec::from_iter(terms.filter(on_test).flat_map(Term::successors));
        !arms.is_empty() && arms.into_iter().all(gets_there)
    }

    fn precedes(&self, a: Site, b: Site) -> bool {
        match a.block == b.block {
            true => a < b,
            false => self.graph.dominates(a.block, b.block),
        }
    }

    fn run(&self, found: &mut Found) {
        let (world, body) = (self.world, self.body);
        let (mut stores, mut tests, mut followed) = (Vec::new(), Vec::new(), Vec::new());
        let is_raw = |it| is_pointer(world, world.operand_ty(body, it));
        let behind = |it| self.target(&self.origins.pointee(self.uncast(it))?);
        for (at, to, origin) in steps(body) {
            let from = || self.origin(origin, world.place_ty(body, to), at.1, &mut Seen::default());
            stores.extend(self.target(to).map(|it| (it, from(), at)));
            let mut store =
                |to: Option<Slot>, it| stores.extend(to.map(|to| (to, self.sources(it, at), at)));
            let mut test = |it: Option<_>| tests.extend(it.map(|it| (self.sources(it, at), at)));
            let (callee, args) = match origin {
                Origin::Call(_, callee, args) => (callee, args),
                Origin::Value(_, value) => {
                    let read = value.operands().into_iter().filter_map(Operand::place);
                    let through = read
                        .chain(value.place())
                        .chain([to])
                        .filter(|it| it.is_indirect());
                    for it in
                        through.filter(|it| is_pointer(world, body.locals[it.local as usize].ty))
                    {
                        followed.push((self.place(&it.prefix(0), at.0, &mut Seen::default()), at));
                    }
                    if let Rvalue::Binary(BinOp::Eq | BinOp::Ne, a, b) = value {
                        test(self.beside_null(a, b));
                    } else if let Rvalue::Aggregate(Aggregate::Adt { def, variant, .. }, items) =
                        value
                    {
                        found.built.push(*def);
                        for (index, item) in (0..).zip(items) {
                            store(self.field(field(*def, *variant, index)), item);
                        }
                    }
                    continue;
                }
                _ => continue,
            };
            let named = callee.named();
            let is_non_null = |it| world.path(it) == "core::ptr::non_null::NonNull::new";
            let is_foreign =
                |it| (world.def(it).flags).has(DefFlags::FOREIGN | DefFlags::EXTERN_ABI);
            let mut add =
                |slot: Option<Slot>, fact| found.facts.extend(slot.map(|it| (it, fact, at.1)));
            if let Some(func) = callee.resolved().or(named).and_then(|it| world.func(it)) {
                add(self.value(func.def), Fact::Used);
                for (local, (arg, &declared)) in (1..).zip(args.iter().zip(&func.inputs)) {
                    let slot = Slot::Param(signature(func), local);
                    store(is_pointer(world, declared).then_some(slot), arg);
                }
            }
            match (self.known(callee), args) {
                ("is_null" | "as_ref" | "as_mut", [it]) if is_raw(it) => test(Some(it)),
                ("new", [it]) if named.is_some_and(is_non_null) => test(Some(it)),
                ("eq" | "addr_eq", [a, b]) if is_raw(a) => test(self.beside_null(a, b)),
                ("set" | "replace" | "write", [to, it]) => store(behind(to), it),
                ("take", [to]) => {
                    stores.extend(behind(to).map(|to| (to, vec![Source::Null(at.1)], at)));
                }
                ("from_ptr", [it]) => add(behind(it), Fact::Lent),
                (name, [start, len, ..])
                    if name.contains("from_raw_parts") && len.constant().is_none() =>
                {
                    for it in self.sources(start, at) {
                        if let Source::Slot(slot) = it {
                            add(Some(slot), Fact::StartsSlice);
                        }
                    }
                }
                _ => {}
            }
            if named.is_none_or(is_foreign) {
                args.iter().for_each(|it| add(behind(it), Fact::Lent));
            }
            let given = args.iter().filter(|_| named.is_some_and(is_foreign));
            (found.given_to_foreign)
                .extend(given.map(|it| world.operand_ty(body, self.uncast(it))));
        }
        let is_function = world.def(self.func.def).kind != DefKind::Static;
        for (to, sources, (site, span)) in stores {
            let is_result = is_function && to == Slot::Value(signature(self.func));
            found
                .facts
                .extend((!is_result).then_some((to, Fact::Used, span)));
            for it in sources {
                let before =
                    |(of, at): &&(Vec<Source>, At)| of.contains(&it) && self.precedes(at.0, site);
                let is_checked = followed.iter().any(|it| before(&it))
                    || (tests.iter().filter(before)).any(|it| !self.joins_before(it.1.0, site));
                let fact = match it {
                    Source::Null(_) if is_checked => continue,
                    Source::Null(_) => Fact::GetsNull,
                    // What such a function returns depends on who calls it.
                    Source::Slot(from @ Slot::Param(..)) if is_result => Fact::GetsChecked(from),
                    Source::Slot(from) if is_checked => Fact::GetsChecked(from),
                    Source::Slot(from) => Fact::Gets(from),
                };
                found.facts.push((to, fact, span));
            }
        }
        for (it, span) in tests
            .iter()
            .flat_map(|(of, at)| of.iter().map(|it| (it, at.1)))
        {
            if let &Source::Slot(slot) = it {
                found.facts.push((slot, Fact::Tested, span));
            }
        }
    }
}

fn scan(world: &World, cells: &FastSet<Def>, func: &Func, body: &Body) -> Found {
    let mut found = Found::default();
    for it in body.operands().into_iter().filter_map(Operand::constant) {
        it.value.walk(&mut |it| {
            if let Value::Fn(def) = it {
                found.pinned.push(*def);
            }
        });
    }
    let is_generated = (world.def(world.root(func.def)).flags).has(DefFlags::INCLUDED);
    for block in &body.blocks {
        if let Term::Call { callee, .. } = &block.term
            && (is_generated || block.span.expn != Expn::default())
        {
            found.pinned.extend(callee.resolved().or(callee.named()));
        }
    }
    if (body.locals.iter()).any(|it| world.mentions(it.ty, &|it| is_pointer(world, it))) {
        let (origins, graph) = (Origins::new(world, body), Graph::new(body));
        let assigned = assignments(body);
        Scan {
            world,
            cells,
            func,
            body,
            origins,
            graph,
            assigned,
        }
        .run(&mut found);
    }
    found
}

/// The fields that foreign code can find from values of these types: those of a type with a fixed
/// layout, up to the first whose own layout is not fixed.
fn within_reach(world: &World, mut queue: Vec<Ty>) -> Vec<Slot> {
    let adt = |ty| world.adt(world.as_adt(ty)?.0);
    let has_layout = |it: &Adt| it.repr.has(Repr::C | Repr::TRANSPARENT | Repr::PACKED);
    let is_opaque = |it: &Adt| world.def(it.def).kind == DefKind::Struct && !has_layout(it);
    let (mut seen, mut found) = (FastSet::default(), Vec::new());
    while let Some(ty) = queue.pop() {
        if !seen.insert(ty) {
            continue;
        }
        queue.extend(parts(world.ty(ty)));
        if let TyKind::FnPtr(inputs, output) = world.ty(ty) {
            queue.extend(inputs.iter().chain([output]));
        }
        for of in adt(ty).filter(|it| has_layout(it)).iter() {
            for (variant, it) in (0..).zip(&of.variants) {
                let known = (it.fields.iter()).take_while(|it| !adt(it.ty).is_some_and(is_opaque));
                found.extend(
                    (0..)
                        .zip(known.clone())
                        .map(|it| Slot::Field(field(of.def, variant, it.0))),
                );
                queue.extend(known.map(|it| it.ty));
            }
        }
    }
    found
}

type Notes = FastMap<Slot, (Span, &'static str)>;

/// Spreads what is known of the slots along the steps, the shortest way first.
fn spread(known: &mut Notes, steps: &[(Slot, Slot, Span)], note: &'static str) {
    loop {
        let is_new = |from, to| known.contains_key(from) && !known.contains_key(to);
        let new = Vec::from_iter(steps.iter().filter(|it| is_new(&it.0, &it.1)));
        if new.is_empty() {
            return;
        }
        for &(_, to, at) in new {
            known.entry(to).or_insert((at, note));
        }
    }
}

fn has_number_beside(world: &World, slot: Slot) -> bool {
    let is_number = |it: Ty| matches!(world.ty(it), TyKind::Int(..));
    match slot {
        Slot::Field(id) => (world.adt(id.adt).into_iter().flat_map(|it| &it.variants))
            .any(|it| it.fields.iter().any(|it| world.mentions(it.ty, &is_number))),
        Slot::Param(def, _) => {
            (world.func(def)).is_some_and(|it| it.inputs.iter().copied().any(is_number))
        }
        Slot::Value(_) => false,
    }
}

/// How a message names the slot, and where it is declared.
fn declaration(world: &World, slot: Slot) -> Option<(String, Span)> {
    let (name, span, before) = match slot {
        Slot::Field(id) => world.field(id).map(|it| (it.name, it.span, ""))?,
        Slot::Param(def, local) => {
            let own = world.body(def);
            let at = own.is_none().then_some(world.def(def).span);
            let body = own.or_else(|| world.body(*world.implementors(def).first()?))?;
            let decl = body.locals.get(local as usize)?;
            (decl.name?, at.unwrap_or(decl.span), "")
        }
        Slot::Value(def) => {
            let DefInfo {
                name, span, kind, ..
            } = *world.def(def);
            (
                name,
                span,
                if kind == DefKind::Static {
                    ""
                } else {
                    "the result of "
                },
            )
        }
    };
    (span.expn == Expn::default()).then(|| (format!("{before}`{}`", world.str(name)), span))
}

pub struct NullMeansAbsent<'a> {
    pub config: &'a Config,
    /// By the item and the part of it. `None` if a target uses it and has no finding.
    pub verdicts: BTreeMap<(Location, String), Option<Finding>>,
    /// The items that a piece of code uses, which need not be the same on every target.
    pub users: BTreeMap<(Location, String), BTreeSet<Location>>,
}

impl Pass for NullMeansAbsent<'_> {
    fn check(&mut self, world: &World, _found: &mut Vec<Finding>) {
        let mut cells = self.config.cell_types.find(world);
        cells.extend(world.find("core::cell::Cell"));
        let all = world.each_body(|func, body| scan(world, &cells, func, body));
        let facts = || all.iter().flat_map(|it| &it.facts).copied();
        let is_debug = |at: Span, call: &MacroCall| {
            let name = world.str(call.name);
            call.at.contains(at.lo)
                && (name.starts_with("debug_assert") || self.config.debug_only_code.matches(name))
        };
        let always_runs = |at: Span| {
            !(world.syntax(at.file))
                .is_some_and(|it| it.macro_calls.iter().any(|it| is_debug(at, it)))
        };
        let outside = DefFlags::FOREIGN | DefFlags::EXTERN_ABI | DefFlags::EXPORTED;
        let open = (world.funcs()).filter(|it| world.def(it.def).flags.has(outside));
        let crossing = (open.flat_map(|it| it.inputs.iter().chain([&it.output])))
            .chain(all.iter().flat_map(|it| &it.given_to_foreign));
        let mut dictated = FastSet::from_iter(within_reach(world, crossing.copied().collect()));
        let [mut nulls, mut tests, mut starts] = <[Notes; 3]>::default();
        let (mut copies, mut unchecked) = (Vec::new(), Vec::new());
        for (slot, fact, at) in facts() {
            match fact {
                Fact::Used => {}
                Fact::GetsNull => _ = nulls.entry(slot).or_insert((at, "null here")),
                Fact::Gets(from) => unchecked.push((slot, from, at)),
                Fact::GetsChecked(from) => copies.push((slot, from, at)),
                Fact::Tested if !always_runs(at) => {}
                Fact::Tested => _ = tests.entry(slot).or_insert((at, "tested here")),
                Fact::StartsSlice => _ = starts.insert(slot, (at, "starts a slice here")),
                Fact::Lent => _ = dictated.insert(slot),
            }
        }
        copies.extend(&unchecked);
        spread(
            &mut starts,
            &copies,
            "handed to code that makes a slice of it here",
        );
        starts.retain(|&it, _| has_number_beside(world, it));
        nulls.retain(|it, _| !starts.contains_key(it));
        unchecked.retain(|it| !starts.contains_key(&it.0));
        let always = Vec::from_iter(unchecked.iter().copied().filter(|it| always_runs(it.2)));
        spread(&mut tests, &always, "handed to code that tests it here");
        let forth = Vec::from_iter(unchecked.iter().map(|&(to, from, at)| (from, to, at)));
        spread(
            &mut nulls,
            &forth,
            "a copy of a pointer that can be null here",
        );
        let built: FastSet<Def> = all.iter().flat_map(|it| &it.built).copied().collect();
        let is_only_viewed = |it: &Adt| it.repr.has(Repr::C) && !built.contains(&it.def);
        let pinned = all
            .iter()
            .flat_map(|it| &it.pinned)
            .filter_map(|&it| world.func(it));
        let pinned: FastSet<Def> = pinned.map(signature).collect();
        let judge = |slot: Slot, owner: Def| {
            let evidence = [nulls.get(&slot)?, tests.get(&slot)?];
            let info = world.def(owner);
            let is_open = !(info.flags).has(outside | DefFlags::DERIVED | DefFlags::INCLUDED)
                && info.kind != DefKind::Closure
                && info.span.expn == Expn::default()
                && world.is_member(owner)
                && !pinned.contains(&owner)
                && !dictated.contains(&slot)
                && !world.adt(owner).is_some_and(is_only_viewed);
            let (what, span) = declaration(world, slot).filter(|_| is_open)?;
            Some(Finding {
                lint: LINT.name,
                at: world.location(span),
                message: format!("{what} is null when there is none, and its type does not say so"),
                notes: (evidence.map(|it| (world.location(it.0), it.1.to_string()))).into(),
                help: "make it an `Option<NonNull<_>>`, which has the same size".into(),
            })
        };
        for (slot, _, user) in facts().filter(|it| matches!(it.1, Fact::Used)) {
            let (owner, part) = match slot {
                Slot::Field(id) => (id.adt, format!("{}.{}", id.variant, world.field_path(id))),
                Slot::Param(def, local) => (def, local.to_string()),
                Slot::Value(def) => (def, RETURN.to_string()),
            };
            let (finding, owner) = (judge(slot, owner), world.location(world.def(owner).span));
            let users = self.users.entry((world.location(user), part.clone()));
            users.or_default().insert(owner.clone());
            let holds = finding.is_some();
            let known = self.verdicts.entry((owner, part)).or_insert(finding);
            known.take_if(|_| !holds);
        }
    }

    fn finish(&mut self, found: &mut Vec<Finding>) {
        for ((_, part), twins) in self.users.iter().filter(|it| it.1.len() > 1) {
            let keys = twins.iter().map(|it| (it.clone(), part.clone()));
            if !(keys.clone()).all(|it| matches!(self.verdicts.get(&it), Some(Some(_)))) {
                keys.for_each(|it| _ = self.verdicts.remove(&it));
            }
        }
        found.extend(std::mem::take(&mut self.verdicts).into_values().flatten());
    }
}
