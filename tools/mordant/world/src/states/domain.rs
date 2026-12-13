//! The few classes that a value can be in, and the groups of values that live side by side.

use crate::ir::*;
use crate::{FastMap, FastSet, Patterns, World};

/// A set of classes, one bit each.
pub type Set = u64;

pub const FALSE: Set = 1;
pub const TRUE: Set = 2;
pub const BLANK: Set = 1;
pub const FILLED: Set = 2;

const MAX_VARIANTS: usize = 40;
const MAX_SLOTS: usize = 256;

/// A set of the slots of one group.
#[derive(Clone, Copy, Default, PartialEq, Eq, Hash, Debug)]
pub struct Slots([u64; MAX_SLOTS / 64]);

impl Slots {
    pub const ALL: Slots = Slots([u64::MAX; MAX_SLOTS / 64]);

    pub fn add(&mut self, slot: u32) {
        self.0[slot as usize / 64] |= 1 << (slot % 64);
    }

    pub fn add_all(&mut self, other: Slots) {
        self.0.iter_mut().zip(other.0).for_each(|(a, b)| *a |= b);
    }

    pub fn has(self, slot: u32) -> bool {
        self.0[slot as usize / 64] >> (slot % 64) & 1 == 1
    }

    pub fn has_all(self, other: Slots) -> bool {
        self.0.iter().zip(other.0).all(|(a, b)| b & !a == 0)
    }

    pub fn len(self) -> u32 {
        self.0.iter().map(|it| it.count_ones()).sum()
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Domain {
    Bool,
    /// One class for each variant.
    Enum(Def, u8),
    /// [`BLANK`] is a placeholder: zero, null, empty, a default or a sentinel.
    Data,
}

impl Domain {
    pub fn len(self) -> u32 {
        match self {
            Domain::Bool | Domain::Data => 2,
            Domain::Enum(_, len) => len.into(),
        }
    }

    pub fn all(self) -> Set {
        (1 << self.len()) - 1
    }

    /// Code can ask which class the value is in.
    pub fn is_flag(self) -> bool {
        self != Domain::Data
    }
}

pub fn classes(set: Set) -> impl Iterator<Item = u32> {
    (0..Set::BITS - set.leading_zeros()).filter(move |it| set >> it & 1 == 1)
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum Node {
    /// The fields of a struct or of a variant.
    Fields(Def, u32),
    Params(Def),
    /// The items of the tuple that a function returns, bare or in an `Option` or a `Result`.
    Returns(Def),
}

#[derive(Clone, Copy, Debug)]
pub struct Slot {
    pub domain: Domain,
    /// Can change behind a shared reference.
    pub is_cell: bool,
}

pub struct Shapes<'a> {
    pub world: &'a World,
    /// For each type, its domain and whether it is in a cell.
    slots: Vec<Slot>,
    /// For each type, what is in it if it is a cell, or else itself.
    peeled: Vec<Ty>,
    /// The types that can hold an object by value or in a box.
    carriers: FastSet<Def>,
    /// The enums whose `==` compares the variants.
    pub compared: FastSet<Def>,
    nodes: FastMap<Node, Box<[Slot]>>,
    returned: FastMap<Def, Ty>,
    entries: FastMap<(Def, u32), Node>,
}

impl<'a> Shapes<'a> {
    pub fn new(world: &'a World, cells: &Patterns) -> Self {
        let (mut slots, mut peeled) = (Vec::new(), Vec::<Ty>::new());
        for ty in world.tys() {
            let path = world.adt_path(ty);
            let is_cell = matches!(path, "core::cell::Cell" | "core::cell::UnsafeCell")
                || cells.matches(path);
            let inner = world.first_arg(ty).filter(|_| is_cell);
            let inner = inner.map_or(ty, |it| peeled[it.0 as usize]);
            peeled.push(inner);
            slots.push(Slot {
                domain: domain_of(world, inner),
                is_cell,
            });
        }
        let (mut nodes, mut returned) = (FastMap::default(), FastMap::default());
        let mut add = |node, tys: &mut dyn Iterator<Item = Ty>| {
            let group: Box<[Slot]> = tys.map(|it| slots[it.0 as usize]).collect();
            if (2..=MAX_SLOTS).contains(&group.len()) && group.iter().any(|it| it.domain.is_flag())
            {
                nodes.insert(node, group);
            }
        };
        for adt in world.adts().filter(|it| world.is_member(it.def)) {
            if world.def(adt.def).kind != DefKind::Union {
                for (n, variant) in (0..).zip(&adt.variants) {
                    add(
                        Node::Fields(adt.def, n),
                        &mut variant.fields.iter().map(|it| it.ty),
                    );
                }
            }
        }
        for func in world.funcs() {
            if is_only_called(world, func.def) {
                add(Node::Params(func.def), &mut func.inputs.iter().copied());
            }
            if let Some((ty, items)) = returned_tuple(world, func.output) {
                add(Node::Returns(func.def), &mut items.iter().copied());
                returned.insert(func.def, ty);
            }
        }
        let mut entries = FastMap::default();
        for func in world
            .funcs()
            .filter(|it| it.declared_by.is_none() && is_only_called(world, it.def))
        {
            for (arg, &ty) in (1..).zip(&func.inputs) {
                if let TyKind::Ref(_, to) | TyKind::Ptr(_, to) = world.ty(ty)
                    && let Some((def, _)) = world.as_adt(*to)
                    && world.def(def).kind == DefKind::Struct
                    && nodes.contains_key(&Node::Fields(def, 0))
                {
                    entries.insert((func.def, arg), Node::Fields(def, 0));
                }
            }
        }
        let is_derived_eq = |it: &&Impl| {
            world.path(it.of_trait) == "core::cmp::PartialEq"
                && world.def(it.def).flags.has(DefFlags::DERIVED)
        };
        let compared = world.impls.iter().filter(is_derived_eq);
        let mut shapes = Shapes {
            world,
            slots,
            peeled,
            carriers: FastSet::default(),
            compared: (compared.filter_map(|it| Some(world.as_adt(it.self_ty)?.0)))
                .chain(world.find("core::option::Option").iter().copied())
                .chain(world.find("core::cmp::Ordering").iter().copied())
                .collect(),
            nodes,
            returned,
            entries,
        };
        loop {
            let carries = |adt: &&Adt| {
                !shapes.carriers.contains(&adt.def)
                    && (0..).zip(&adt.variants).any(|(n, variant)| {
                        shapes.nodes.contains_key(&Node::Fields(adt.def, n))
                            || variant.fields.iter().any(|it| shapes.carries(it.ty))
                    })
            };
            let more: Vec<Def> = world.adts().filter(carries).map(|it| it.def).collect();
            if more.is_empty() {
                return shapes;
            }
            shapes.carriers.extend(more);
        }
    }

    pub fn is_cell(&self, ty: Ty) -> bool {
        self.slot(ty).is_cell
    }

    pub fn peel_cells(&self, ty: Ty) -> Ty {
        self.peeled[ty.0 as usize]
    }

    pub fn carries(&self, ty: Ty) -> bool {
        match self.world.ty(ty) {
            TyKind::Adt(def, args) => {
                self.carriers.contains(def)
                    || args
                        .iter()
                        .any(|arg| matches!(arg, Arg::Ty(it) if self.carries(*it)))
            }
            TyKind::Tuple(items) | TyKind::Closure(_, items, _) => {
                items.iter().any(|&it| self.carries(it))
            }
            TyKind::Array(item, _) | TyKind::Slice(item) => self.carries(*item),
            _ => false,
        }
    }

    pub fn slot(&self, ty: Ty) -> Slot {
        self.slots[ty.0 as usize]
    }

    pub fn domain(&self, ty: Ty) -> Domain {
        self.slot(ty).domain
    }

    /// The slots of a group that holds a flag and something else.
    pub fn node(&self, node: Node) -> Option<&[Slot]> {
        self.nodes.get(&node).map(|it| &**it)
    }

    pub fn nodes(&self) -> impl Iterator<Item = (Node, &[Slot])> {
        self.nodes.iter().map(|(node, slots)| (*node, &**slots))
    }

    /// The group that a parameter points to, if every caller can say what it hands over.
    pub fn entry(&self, func: Def, arg: u32) -> Option<Node> {
        self.entries.get(&(func, arg)).copied()
    }

    /// The type of the tuple that [`Node::Returns`] stands for.
    pub fn returned(&self, func: Def) -> Option<Ty> {
        let ty = self.returned.get(&func).copied();
        ty.filter(|_| self.nodes.contains_key(&Node::Returns(func)))
    }

    /// The classes that a constant can be in.
    pub fn classify(&self, domain: Domain, item: Option<Def>, value: &Value) -> Set {
        let value = match value {
            Value::Adt(def, _, inner) if self.is_wrapper(*def, domain) => unwrapped(inner, domain),
            value => value,
        };
        match (domain, value) {
            (Domain::Bool, Value::Int(bits)) => 1 << (bits & 1),
            (Domain::Enum(of, _), Value::Adt(def, variant, _)) if of == *def => 1 << variant,
            (Domain::Data, _) if item.is_some_and(|it| names_blank(self.world.name(it))) => BLANK,
            (Domain::Data, value) => blank_or_filled(value),
            _ => domain.all(),
        }
    }

    fn is_wrapper(&self, def: Def, domain: Domain) -> bool {
        domain.is_flag() && !matches!(domain, Domain::Enum(of, _) if of == def)
    }
}

/// Whether the calls in the workspace say all there is about the arguments.
pub fn is_only_called(world: &World, func: Def) -> bool {
    let is_declared = world.func(func).is_some_and(|it| it.declared_by.is_some());
    world.callers_are_known(func) && (is_declared || !world.may_call().callers(func).is_empty())
}

/// What is in a cell.
fn unwrapped(fields: &[Value], domain: Domain) -> &Value {
    match fields {
        [Value::Adt(def, ..)] if matches!(domain, Domain::Enum(of, _) if of == *def) => &fields[0],
        [Value::Adt(_, _, inner)] => unwrapped(inner, domain),
        [value] => value,
        _ => &Value::Unknown,
    }
}

fn blank_or_filled(value: &Value) -> Set {
    const MAX: [u128; 5] = [
        0xffff,
        0x7fff_ffff,
        0xffff_ffff,
        u64::MAX as u128 >> 1,
        u64::MAX as u128,
    ];
    match value {
        Value::Int(bits) if *bits == 0 || MAX.contains(bits) => BLANK,
        Value::Bytes(_, 0, _) => BLANK,
        Value::Int(_) | Value::Bytes(..) | Value::Fn(_) | Value::Static(_) => FILLED,
        Value::Ref(to) => blank_or_filled(to),
        Value::Adt(_, 0, items) | Value::List(items)
            if items.iter().all(|it| blank_or_filled(it) == BLANK) =>
        {
            BLANK
        }
        _ => BLANK | FILLED,
    }
}

pub fn names_blank(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    [
        "empty",
        "none",
        "zero",
        "null",
        "invalid",
        "default",
        "undefined",
        "dangling",
    ]
    .iter()
    .any(|it| name == *it || name.starts_with("invalid_") || name == "null_mut")
}

fn domain_of(world: &World, ty: Ty) -> Domain {
    match world.ty(ty) {
        TyKind::Bool => Domain::Bool,
        TyKind::Adt(def, _) if world.def(*def).kind == DefKind::Enum => {
            match world.adt(*def).map_or(0, |it| it.variants.len()) {
                len @ 2..=MAX_VARIANTS => Domain::Enum(*def, len as u8),
                _ => Domain::Data,
            }
        }
        _ => Domain::Data,
    }
}

fn returned_tuple(world: &World, ty: Ty) -> Option<(Ty, &[Ty])> {
    match world.ty(ty) {
        TyKind::Tuple(items) => Some((ty, items)),
        _ if matches!(
            world.adt_path(ty),
            "core::option::Option" | "core::result::Result"
        ) =>
        {
            returned_tuple(world, world.first_arg(ty)?)
        }
        _ => None,
    }
}
