//! What the workspace does with each field and static. A value is followed inside one
//! body only: what leaves the body counts as used, and what comes in as anything.

mod scan;

use crate::ir::*;
use crate::types::type_args;
use crate::{Config, FastMap, FastSet, FieldId, Patterns, World, parallel};

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum Slot {
    Field(FieldId),
    Static(Def),
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Source {
    /// `false`, `None` or zero.
    Unset,
    Constant,
    Copied(Slot),
    Decoded,
    /// A result that nothing else has seen.
    New,
    Other,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Event {
    Written(Slot, Source, Span),
    /// A pointer that can change it goes out of sight.
    Lent(Slot),
    Used(Slot),
    Tested(Slot, Span),
    Copied(Slot, Slot),
    Encoded(Slot),
    Handled(Def, Def, u32, Span),
    Cast(Ty, Ty),
    /// What runs, the parameter if the code names what runs, and the type that is given for it.
    Given(Def, Option<Sym>, Ty),
    Allocated(Span),
    Filled(Sym, Span),
    /// Written other than where the value that has it is built.
    Assigned(Slot),
    /// Given to `{:?}`, or made a trait object.
    Shown(Ty),
}

#[derive(Default)]
struct Found {
    events: Vec<Event>,
    touched: Vec<(Slot, Span)>,
}

/// A type parameter, a caller, and what it gives for the parameter.
type Given = ((Def, Option<Sym>), Def, Ty);

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Seen {
    AsBytes,
    AsBytesIfPlain,
    Printed,
}

struct Names {
    cells: FastSet<Def>,
    encoders: FastSet<Def>,
    decoders: FastSet<Def>,
}

/// Whether the function can treat a value of a type argument as bytes.
fn sees_bytes(world: &World, func: Def) -> bool {
    let (krate, name) = (world.str(world.def(func).krate), world.name(func));
    match matches!(krate, "core" | "alloc" | "std") {
        true => {
            matches!(name, "transmute_copy" | "write_bytes" | "read_unaligned")
                || name.starts_with("align_to")
        }
        false => world.is_member(func) || name.contains("bytes") || name.contains("cast"),
    }
}

#[derive(Default)]
pub struct Use {
    /// Something other than a copy to an unread slot depends on the value.
    pub is_read: bool,
    /// It can be something other than `false`, `None` or zero.
    pub is_set: bool,
    pub is_assigned: bool,
    pub is_decoded: bool,
    /// The value can have been borrowed before it got here.
    pub may_own: bool,
    /// A write of something that is computed.
    pub computed: Option<Span>,
    /// A write of a constant other than the unset value.
    pub constant: Option<Span>,
    pub tested: Option<Span>,
    /// How many writes spell out the unset value.
    pub unset: usize,
    pub copied_to: Vec<Slot>,
    is_encoded: bool,
    copied_from: Vec<Slot>,
}

#[derive(Default)]
pub struct Uses {
    pub of: FastMap<Slot, Use>,
    /// The types whose values are made or read without naming their fields.
    exposed: FastSet<Def>,
    /// The types whose fields a derived comparison, hash or `Debug` reads.
    pub compared: FastSet<Def>,
    /// A function, and a variant of its error that a caller has an arm for.
    pub handled: Vec<(Def, Def, u32, Span)>,
    /// The locals that hold new memory.
    pub allocated: Vec<Span>,
    /// New memory that is only written.
    pub filled: Vec<(Def, Sym, Span)>,
    /// For each body, where it names a slot.
    pub touched: Vec<Vec<(Slot, Span)>>,
    cells: FastSet<Def>,
}

fn has_cell(world: &World, ty: Ty) -> bool {
    let is_sized = |it| !matches!(world.ty(it), TyKind::Never | TyKind::Other);
    world.mentions(ty, &|it| {
        is_sized(it) && !world.flags(it).has(TyFlags::FREEZE)
    })
}

fn is_switch(world: &World, cells: &FastSet<Def>, ty: Ty) -> bool {
    match *world.ty(ty) {
        TyKind::Bool => true,
        TyKind::Adt(def, _) if world.path(def) == "core::option::Option" => true,
        TyKind::Adt(def, _) => {
            let is_std = matches!(
                world.path(def),
                "core::cell::Cell" | "core::sync::atomic::Atomic"
            );
            (is_std || cells.contains(&def))
                && (world.first_arg(ty)).is_some_and(|it| is_switch(world, cells, it))
        }
        _ => false,
    }
}

impl Uses {
    pub fn new(world: &World, config: &Config) -> Uses {
        let is_fn = |&it: &Def| matches!(world.def(it).kind, DefKind::Fn | DefKind::Method);
        let (funcs, others): (Vec<_>, Vec<_>) = world.defs().partition(is_fn);
        let find = |patterns: &Patterns, defs: &[Def]| {
            let found = parallel(defs, |&it| patterns.matches(world.path(it)).then_some(it));
            FastSet::from_iter(found.into_iter().flatten())
        };
        let names = Names {
            cells: find(&config.cell_types, &others),
            encoders: find(&config.encoders, &funcs),
            decoders: find(&config.decoders, &funcs),
        };
        world.may_call();
        let events = world.each_body(|func, body| {
            let of = func.implements.map_or("", |it| world.path(it));
            let is_derived = world.def(func.def).flags.has(DefFlags::DERIVED);
            let reads_all = [
                "core::clone::",
                "core::cmp::",
                "core::hash::",
                "core::fmt::Debug",
            ];
            match is_derived && reads_all.iter().any(|it| of.starts_with(it)) {
                true => (func.def, Found::default()),
                false => (func.def, scan::scan(world, &names, body, Found::default())),
            }
        });
        let mut it = Uses::default();
        let (mut raw, mut given) = (Vec::new(), Vec::new());
        for (func, found) in events {
            it.touched.push(found.touched);
            for event in found.events {
                match event {
                    Event::Handled(by, of, variant, at) => it.handled.push((by, of, variant, at)),
                    Event::Allocated(span) => it.allocated.push(span),
                    Event::Filled(name, span) => it.filled.push((func, name, span)),
                    Event::Shown(ty) => raw.push((func, (world.peel_refs(ty), Seen::Printed))),
                    Event::Cast(from, to) => {
                        raw.extend(seen_anew(world, from, to).map(|it| (func, it)))
                    }
                    Event::Given(runs, _, ty) if !world.is_member(runs) => {
                        raw.push((func, (ty, Seen::AsBytes)));
                    }
                    Event::Given(runs, param, ty) => given.push(((runs, param), func, ty)),
                    event => it.add(event),
                }
            }
        }
        it.expose(world, &find(&config.column_types, &others), raw, given);
        it.spread();
        it.cells = names.cells;
        it
    }

    fn of(&mut self, slot: Slot) -> &mut Use {
        self.of.entry(slot).or_default()
    }

    fn add(&mut self, event: Event) {
        match event {
            Event::Lent(slot) => (self.of(slot).is_set, self.of(slot).is_read) = (true, true),
            Event::Used(slot) => self.of(slot).is_read = true,
            Event::Assigned(slot) => self.of(slot).is_assigned = true,
            Event::Tested(slot, span) => {
                let it = self.of(slot);
                (it.is_read, it.tested) = (true, it.tested.or(Some(span)));
            }
            Event::Copied(from, to) if from != to => self.of(from).copied_to.push(to),
            Event::Encoded(slot) => self.of(slot).is_encoded = true,
            Event::Written(slot, source, span) => {
                let it = self.of(slot);
                match source {
                    Source::Unset => return it.unset += 1,
                    Source::Copied(from) if from == slot => return,
                    Source::Copied(from) => it.copied_from.push(from),
                    _ => it.is_set = true,
                }
                it.is_decoded |= source == Source::Decoded;
                it.may_own |= source == Source::Other;
                match source {
                    Source::Constant => it.constant = it.constant.or(Some(span)),
                    _ => it.computed = it.computed.or(Some(span)),
                }
            }
            _ => {}
        }
    }

    fn expose(
        &mut self,
        world: &World,
        columns: &FastSet<Def>,
        mut raw: Vec<(Def, (Ty, Seen))>,
        mut given: Vec<Given>,
    ) {
        given.sort_unstable_by_key(|it| it.0);
        let arguments = given.iter().map(|it| world.peel_refs(it.2));
        let arguments = FastSet::from_iter(arguments.filter_map(|it| Some(world.as_adt(it)?.0)));
        let (mut tys, mut shown, mut followed) = (Vec::new(), Vec::new(), FastSet::default());
        while let Some((mut func, (ty, seen))) = raw.pop() {
            match seen {
                Seen::Printed => shown.push(world.peel_refs(ty)),
                Seen::AsBytesIfPlain if world.flags(ty).has(TyFlags::NEEDS_DROP) => {}
                _ => tys.push(ty),
            }
            if world.flags(ty).has(TyFlags::GENERIC) {
                while let Some(parent) = world.func(func).and_then(|it| it.parent) {
                    func = parent;
                }
                let declared = world.func(func).and_then(|it| it.implements);
                let params = world.generics(func).into_iter().flat_map(|it| &it.params);
                let held = params.filter(|&&it| holds(world, ty, it));
                let unnamed = [Some(func), declared].into_iter().flatten();
                let of = (held.map(|&it| (func, Some(it)))).chain(unnamed.map(|it| (it, None)));
                for of in of.filter(|&it| followed.insert((it, seen))) {
                    let rest = &given[given.partition_point(|it| it.0 < of)..];
                    let given = rest.iter().take_while(|it| it.0 == of);
                    raw.extend(given.map(|it| (it.1, (it.2, seen))));
                }
            }
        }
        let is_in_columns = |&ty: &Ty| world.as_adt(ty).is_some_and(|it| columns.contains(&it.0));
        let rows = world.tys().filter(is_in_columns);
        self.exposed = world.built_out_of_sight();
        (self.exposed).extend(rows.filter_map(|it| Some(world.as_adt(world.first_arg(it)?)?.0)));
        for func in world.funcs() {
            if world.def(func.def).flags.has(DefFlags::DERIVED)
                && matches!(world.name(func.def), "eq" | "partial_cmp" | "cmp" | "hash")
                && let Some((of, _)) = func.self_ty.and_then(|it| world.as_adt(it))
                && (arguments.contains(&of) || !world.may_call().callers(func.def).is_empty())
            {
                self.compared.insert(of);
            }
        }
        let errors = world.tys().filter_map(|it| match world.as_adt(it)? {
            (of, [_, Arg::Ty(it)]) if world.path(of) == "core::result::Result" => Some(*it),
            _ => None,
        });
        shown.extend(errors);
        let is_debug = |it: &&Impl| {
            world.def(it.def).flags.has(DefFlags::DERIVED)
                && world.path(it.of_trait) == "core::fmt::Debug"
        };
        let prints = world.impls.iter().filter(is_debug);
        let prints = FastSet::from_iter(prints.filter_map(|it| Some(world.as_adt(it.self_ty)?.0)));
        let enters = |it| prints.contains(&it) || !world.is_member(it);
        self.compared.extend(parts(world, shown, enters, |_| true));
        let is_fixed = |it: &&Adt| {
            (it.repr).has(Repr::C | Repr::PACKED | Repr::SIMD | Repr::TRANSPARENT)
                || world.def(it.def).kind == DefKind::Union
        };
        (self.exposed).extend(world.adts().filter(is_fixed).map(|it| it.def));
        (self.exposed).extend(parts(world, tys, |_| true, |it| world.holds_argument(it)));
        let outside = DefFlags::FOREIGN | DefFlags::EXPORTED;
        for (slot, it) in &mut self.of {
            let is_open = match *slot {
                Slot::Field(id) => self.exposed.contains(&id.adt) || !world.is_member(id.adt),
                Slot::Static(def) => world.def(def).flags.has(outside) || !world.is_member(def),
            };
            (it.is_read, it.is_set) = (it.is_read || is_open, it.is_set || is_open);
            it.is_read |= it.is_encoded && !it.is_decoded;
        }
    }

    /// A slot is read if one that it is copied to is, and set if one that it is copied from is.
    fn spread(&mut self) {
        let mut changed = true;
        while std::mem::take(&mut changed) {
            let is = |slots: &[Slot], what: fn(&Use) -> bool| {
                slots.iter().any(|it| self.of.get(it).is_none_or(what))
            };
            let more = self.of.iter().filter_map(|(&slot, it)| {
                let is_read = it.is_read || is(&it.copied_to, |it| it.is_read);
                let is_set = it.is_set || is(&it.copied_from, |it| it.is_set);
                ((is_read, is_set) != (it.is_read, it.is_set)).then_some((slot, is_read, is_set))
            });
            for (slot, is_read, is_set) in Vec::from_iter(more) {
                let it = self.of.entry(slot).or_default();
                (it.is_read, it.is_set, changed) = (is_read, is_set, true);
            }
        }
    }

    /// Whether the type is `bool`, an `Option`, or a cell of these.
    pub fn is_switch(&self, world: &World, ty: Ty) -> bool {
        is_switch(world, &self.cells, ty)
    }
}

/// The types that `enters` accepts, their fields, and the arguments of those that `opens` accepts.
fn parts(
    world: &World,
    mut tys: Vec<Ty>,
    enters: impl Fn(Def) -> bool,
    opens: impl Fn(Def) -> bool,
) -> FastSet<Def> {
    let (mut found, mut seen) = (FastSet::default(), FastSet::default());
    while let Some(ty) = tys.pop() {
        match world.ty(ty) {
            _ if !seen.insert(ty) => {}
            TyKind::Array(it, _) | TyKind::Slice(it) => tys.push(*it),
            TyKind::Tuple(items) => tys.extend(items),
            TyKind::Adt(def, args) if enters(*def) => {
                found.insert(*def);
                let variants = world.adt(*def).into_iter().flat_map(|it| &it.variants);
                tys.extend(variants.flat_map(|it| &it.fields).map(|it| it.ty));
                tys.extend(type_args(args).filter(|_| opens(*def)));
            }
            _ => {}
        }
    }
    found
}

/// Whether a value of the type has a value of the parameter in its own bytes.
fn holds(world: &World, ty: Ty, param: Sym) -> bool {
    match world.ty(ty) {
        TyKind::Param(it) => *it == param,
        TyKind::Array(it, _) | TyKind::Slice(it) => holds(world, *it, param),
        TyKind::Tuple(items) => items.iter().any(|&it| holds(world, it, param)),
        TyKind::Adt(def, args) => {
            world.holds_argument(*def) && type_args(args).any(|it| holds(world, it, param))
        }
        _ => false,
    }
}

/// The types whose bytes the cast lets the code see as something else. To make `*mut T` of bytes
/// is also what an allocator does, and what finds a struct from the address of its field.
fn seen_anew(world: &World, from: Ty, to: Ty) -> impl Iterator<Item = (Ty, Seen)> {
    let target = |ty| match world.ty(ty) {
        TyKind::Ref(..) => world.pointee(ty),
        _ => world.pointee(ty).filter(|_| world.is_raw_pointer(ty)),
    };
    let is_plain = |ty| world.is_bytes(ty) || matches!(world.ty(ty), TyKind::Int(..));
    let made = match world.ty(to) {
        TyKind::Ptr(Mutability::Not, _) | TyKind::Ref(..) => Seen::AsBytes,
        _ => Seen::AsBytesIfPlain,
    };
    let member = |ty| Some(world.as_adt(ty)?.0).filter(|&it| world.is_member(it));
    let seen = match target(from).zip(target(to)) {
        Some((a, b)) if member(a).zip(member(b)).is_some_and(|it| it.0 != it.1) => {
            [a, b].map(|it| Some((it, Seen::AsBytes)))
        }
        None if target(to).is_some() => [None; 2],
        Some((a, b)) => [
            is_plain(b).then_some((a, Seen::AsBytes)),
            is_plain(a).then_some((b, made)),
        ],
        None if from == to => [None; 2],
        None => [from, to].map(|it| Some((it, Seen::AsBytes))),
    };
    seen.into_iter().flatten()
}
