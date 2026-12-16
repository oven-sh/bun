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
    let is_laid_out = |it: &&Adt| {
        it.repr.has(Repr::C | Repr::PACKED | Repr::TRANSPARENT)
            || world.def(it.def).kind == DefKind::Union
    };
    let mut laid_out = Vec::from_iter(world.adts().filter(is_laid_out).map(|it| it.def));
    for found in world.each_body(|func, body| scan::scan(&types, func, body)) {
        open.extend(found.values);
        laid_out.extend(found.made_from_bytes);
        for (slot, name, span) in found.declared {
            slots.entry(slot).or_default().declared = Some((name, span));
        }
        for (to, source) in found.writes {
            let facts = slots.entry(to).or_default();
            match source {
                scan::Source::Known(value, item) => {
                    facts.values.insert(value, item);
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
    for (slot, facts) in &mut slots {
        let is_text = matches!(facts.values.keys().next(), Some(Known::Text(..)));
        facts.is_open |= !is_text && matches!(slot, Slot::Field(it) if laid_out.contains(&it.adt));
    }
    for (&slot, facts) in &mut slots {
        declare(world, slot, facts, &open);
    }
    spread_values(&mut slots);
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
            } else if world
                .func(def)
                .is_none_or(|it| local as usize <= it.inputs.len())
            {
                facts.is_open |= is_dictated;
            }
        }
    }
}

fn spread_values(slots: &mut FastMap<Slot, Facts>) {
    let mut queue = Vec::from_iter(slots.keys().copied());
    while let Some(from) = queue.pop() {
        let facts = &slots[&from];
        let (values, is_open) = (facts.values.clone(), facts.is_open);
        for to in facts.to.clone() {
            let Some(facts) = slots.get_mut(&to).filter(|it| !it.is_open) else {
                continue;
            };
            let before = facts.values.len();
            facts.values.extend(values.clone());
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
