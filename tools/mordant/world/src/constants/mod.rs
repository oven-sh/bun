//! Which numbers and strings of the workspace only ever hold constants, and what reads them.

mod scan;
mod types;

use std::collections::BTreeMap;

use crate::ir::*;
use crate::{FastMap, FastSet, FieldId, Patterns, World};

/// A slot with more values than this counts as open.
const MAX_VALUES: usize = 16;

/// The item, if the value is in a tuple.
pub type Part = Option<u32>;

/// What holds a number or a string, alone or inside a reference, an `Option`, a `Result` or a cell.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum Slot {
    Field(FieldId),
    Capture(Def, u32),
    /// A parameter, a variable, a temporary or the result, which is the value for a static.
    Local(Def, Local, Part),
}

impl Slot {
    pub fn part(self) -> Part {
        match self {
            Slot::Local(.., part) => part,
            Slot::Field(_) | Slot::Capture(..) => None,
        }
    }
}

#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Known {
    Number(i128),
    Char(char),
    /// The first bytes, and a hash if there are more.
    Text(Box<[u8]>, Option<u64>),
}

fn number(world: &World, bits: u128, ty: Ty) -> Known {
    let (sign, width) = match *world.ty(ty) {
        TyKind::Char => return Known::Char(char::from_u32(bits as u32).unwrap_or_default()),
        TyKind::Int(sign, 0) => (sign, world.pointer_bits),
        TyKind::Int(sign, width) => (sign, width),
        _ => return Known::Number(bits as i128),
    };
    let unused = u128::BITS - u32::from(width);
    Known::Number(match sign {
        Sign::Signed => (bits << unused) as i128 >> unused,
        Sign::Unsigned => (bits << unused >> unused) as i128,
    })
}

#[derive(Default)]
pub struct Facts {
    pub declared: Option<(Sym, Span)>,
    /// Each with the `const` item that names it.
    pub values: BTreeMap<Known, Option<Def>>,
    /// Can hold what is not among `values`.
    pub is_open: bool,
    /// Gets a constant that no other declaration chose among several.
    pub is_origin: bool,
    /// A test against a constant, of this slot or of a copy.
    pub tested: Option<Span>,
    /// It, or a slot that it shares its values with, is computed with or handed to code that is not
    /// followed.
    pub is_used: bool,
    from: Vec<Slot>,
    to: Vec<Slot>,
    converts_to: Option<Ty>,
}

impl Facts {
    fn add(&mut self, world: &World, value: Known, item: Option<Def>) {
        let value = match (value, self.converts_to) {
            (Known::Number(it), Some(ty)) => number(world, it as u128, ty),
            (Known::Char(it), Some(ty)) => number(world, it.into(), ty),
            (value, _) => value,
        };
        self.values.insert(value, item);
    }
}

pub fn slots(world: &World, cells: &Patterns, columns: &Patterns) -> FastMap<Slot, Facts> {
    let types = types::Types::new(world, cells);
    let mut slots: FastMap<Slot, Facts> = FastMap::default();
    let mut open = world.built_out_of_sight();
    let columns = columns.find(world);
    let adt = |ty: Option<Ty>| Some(world.as_adt(ty?)?.0);
    for ty in world.tys() {
        let has_columns = adt(Some(ty)).is_some_and(|it| columns.contains(&it));
        open.extend(adt(world.first_arg(ty)).filter(|_| has_columns));
    }
    let is_foreign =
        |it: &&Func| (world.def(it.def).flags).has(DefFlags::FOREIGN | DefFlags::EXTERN_ABI);
    let foreign = world.funcs().filter(is_foreign);
    let foreign = FastSet::from_iter(foreign.flat_map(|it| it.inputs.iter().chain([&it.output])));
    let is_handed_over =
        |def| (foreign.iter()).any(|&&ty| world.mentions(ty, &|it| adt(Some(it)) == Some(def)));
    let is_laid_out = |it: &&Adt| {
        it.repr.has(Repr::C | Repr::PACKED | Repr::TRANSPARENT)
            || it.repr.has(Repr::INT) && is_handed_over(it.def)
            || world.def(it.def).kind == DefKind::Union
    };
    let mut laid_out = Vec::from_iter(world.adts().filter(is_laid_out).map(|it| it.def));
    for found in world.each_body(|func, body| scan::scan(&types, func, body)) {
        open.extend(found.values);
        laid_out.extend(found.made_from_bytes);
        for (slot, name, span) in found.declared {
            slots.entry(slot).or_default().declared = Some((name, span));
        }
        for (slot, ty) in found.converted {
            slots.entry(slot).or_default().converts_to = Some(ty);
        }
        for (to, source) in found.writes {
            let facts = slots.entry(to).or_default();
            match source {
                scan::Source::Known(value, item) => {
                    facts.add(world, value, item);
                    facts.is_origin = true;
                }
                scan::Source::Open => facts.is_open = true,
                scan::Source::Slot(from) => {
                    facts.from.push(from);
                    slots.entry(from).or_default().to.push(to);
                }
                scan::Source::Absent => {}
            }
        }
        for slot in found.used {
            slots.entry(slot).or_default().is_used = true;
        }
        for (slot, at) in found.tested {
            slots.entry(slot).or_default().tested.get_or_insert(at);
        }
    }
    open.extend(&laid_out);
    // Bytes do not make a pointer to a text.
    let laid_out = with_contents(world, laid_out);
    let is_inline = |it: &Field| {
        let ty = world.ty(types.innermost(it.ty));
        matches!(ty, TyKind::Int(..) | TyKind::Char | TyKind::Array(..))
    };
    for (slot, facts) in &mut slots {
        facts.is_open |= matches!(*slot, Slot::Field(it)
            if laid_out.contains(&it.adt) && world.field(it).is_some_and(is_inline));
    }
    for (&slot, facts) in &mut slots {
        declare(world, slot, facts, &open);
    }
    spread_values(world, &mut slots);
    slots.values_mut().for_each(|it| it.is_used |= it.is_open);
    spread_uses(&mut slots);
    spread_tests(&mut slots);
    spread_origins(&mut slots);
    slots
}

/// The types, and those whose values are in their bytes.
fn with_contents(world: &World, mut types: Vec<Def>) -> FastSet<Def> {
    let mut all = FastSet::default();
    while let Some(def) = types.pop() {
        let variants = world.adt(def).filter(|_| all.insert(def));
        let variants = variants.into_iter().flat_map(|it| &it.variants);
        let mut held = Vec::from_iter(variants.flat_map(|it| &it.fields).map(|it| it.ty));
        while let Some(ty) = held.pop() {
            match world.ty(ty) {
                TyKind::Adt(it, _) => types.push(*it),
                TyKind::Array(it, _) => held.push(*it),
                TyKind::Tuple(items) => held.extend(items),
                _ => {}
            }
        }
    }
    all
}

fn declare(world: &World, slot: Slot, facts: &mut Facts, open: &FastSet<Def>) {
    let outside =
        DefFlags::FOREIGN | DefFlags::EXTERN_ABI | DefFlags::EXPORTED | DefFlags::INCLUDED;
    facts.is_open |= facts.values.len() > MAX_VALUES;
    match slot {
        Slot::Field(id) => {
            facts.declared = world.field(id).map(|it| (it.name, it.span));
            facts.is_open |= open.contains(&id.adt) || world.def(id.adt).flags.has(outside);
        }
        Slot::Capture(..) => {}
        Slot::Local(def, local, _) => {
            let info = world.def(def);
            let is_dictated = info.flags.has(outside)
                || open.contains(&def)
                || !matches!(info.kind, DefKind::Fn | DefKind::Method | DefKind::Static);
            if local == RETURN {
                facts.declared = Some((info.name, info.span));
                facts.is_used |= is_dictated;
                let is_fixed =
                    |it: &Func| it.body.is_some() && world.flags(it.output).has(TyFlags::FREEZE);
                facts.is_open |= is_dictated
                    && info.kind == DefKind::Static
                    && !world.func(def).is_some_and(is_fixed);
            } else if world
                .func(def)
                .is_none_or(|it| local as usize <= it.inputs.len())
            {
                facts.is_open |= is_dictated;
            }
        }
    }
}

fn spread_values(world: &World, slots: &mut FastMap<Slot, Facts>) {
    let mut queue = Vec::from_iter(slots.keys().copied());
    while let Some(from) = queue.pop() {
        let facts = &slots[&from];
        let (values, is_open) = (facts.values.clone(), facts.is_open);
        for to in facts.to.clone() {
            let Some(facts) = slots.get_mut(&to).filter(|it| !it.is_open) else {
                continue;
            };
            let before = facts.values.len();
            (values.iter()).for_each(|(it, &item)| facts.add(world, it.clone(), item));
            facts.is_open = is_open || facts.values.len() > MAX_VALUES;
            if facts.is_open || facts.values.len() > before {
                queue.push(to);
            }
        }
    }
}

fn spread_uses(slots: &mut FastMap<Slot, Facts>) {
    let used = slots.iter().filter(|it| it.1.is_used);
    let mut queue = Vec::from_iter(used.map(|it| *it.0));
    while let Some(slot) = queue.pop() {
        let facts = &slots[&slot];
        for next in Vec::from_iter(facts.from.iter().chain(&facts.to).copied()) {
            if let Some(facts) = slots.get_mut(&next)
                && !std::mem::replace(&mut facts.is_used, true)
            {
                queue.push(next);
            }
        }
    }
}

fn spread_tests(slots: &mut FastMap<Slot, Facts>) {
    let mut queue = Vec::from_iter(slots.keys().copied());
    while let Some(slot) = queue.pop() {
        let facts = &slots[&slot];
        let Some(at) = facts.tested.filter(|_| !facts.is_open) else {
            continue;
        };
        for from in facts.from.clone() {
            if let Some(facts) = slots.get_mut(&from).filter(|it| it.tested.is_none()) {
                facts.tested = Some(at);
                queue.push(from);
            }
        }
    }
}

fn spread_origins(slots: &mut FastMap<Slot, Facts>) {
    let mut queue = Vec::from_iter(slots.keys().copied());
    while let Some(slot) = queue.pop() {
        let facts = &slots[&slot];
        if facts.is_origin
            && !facts.is_open
            && (facts.declared.is_none() || facts.values.len() == 1)
        {
            for to in facts.to.clone() {
                if let Some(facts) = slots.get_mut(&to)
                    && !std::mem::replace(&mut facts.is_origin, true)
                {
                    queue.push(to);
                }
            }
        }
    }
}
