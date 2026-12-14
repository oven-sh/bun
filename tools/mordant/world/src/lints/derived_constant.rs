//! The part of [`DERIVED_FIELD`] that is about constants: numbers and strings.

use std::collections::{BTreeMap, BTreeSet};

use crate::flow::{Origin, Origins};
use crate::ir::*;
use crate::lints::impossible_state::DERIVED_FIELD;
use crate::{FieldId, Finding, Location, Pass, World};

#[derive(Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Known {
    Variant(String),
    Number(u128),
    Text(Box<[u8]>, u64),
}

#[derive(Default)]
struct Built {
    name: String,
    /// For each place that builds the type, what it puts in each field.
    places: BTreeMap<Location, BTreeMap<String, Option<Known>>>,
    fields: BTreeMap<String, Location>,
    changed: BTreeSet<String>,
}

#[derive(Default)]
pub struct DerivedConstant(BTreeMap<Location, Built>);

fn known(world: &World, origins: &Origins<'_>, operand: &Operand) -> Option<Known> {
    let variant = |def, variant: u32| {
        let is_ours = world.is_member(def) && world.def(def).kind == DefKind::Enum;
        let variant = world
            .adt(def)
            .filter(|_| is_ours)?
            .variants
            .get(variant as usize)?;
        Some(Known::Variant(world.str(variant.name).to_string()))
    };
    match operand {
        Operand::Const(it) => match (it.value.peel_refs(), world.ty(it.ty)) {
            (Value::Int(bits), TyKind::Int(..) | TyKind::Char) => Some(Known::Number(*bits)),
            (Value::Bytes(start, len, _), _) => Some(Known::Text(start.clone(), *len)),
            (Value::Adt(def, n, _), _) => variant(*def, *n),
            _ => None,
        },
        _ => match origins.of(operand.as_local()?) {
            Origin::Value(_, Rvalue::Use(it) | Rvalue::Cast(Cast::Unsize, it, _)) => {
                known(world, origins, it)
            }
            Origin::Value(
                _,
                Rvalue::Aggregate(
                    Aggregate::Adt {
                        def, variant: n, ..
                    },
                    _,
                ),
            ) => variant(*def, *n),
            _ => None,
        },
    }
}

type Seen = (Vec<(Def, Span, Vec<Option<Known>>)>, Vec<FieldId>, Vec<Ty>);

fn scan(world: &World, body: &Body, seen: &mut Seen) {
    let origins = Origins::new(world, body);
    for block in &body.blocks {
        for stmt in &block.stmts {
            let StmtKind::Assign(to, value) = &stmt.kind else {
                continue;
            };
            seen.1.extend(world.last_field(body, to));
            match value {
                Rvalue::Ref(Mutability::Mut, it) | Rvalue::RawPtr(Mutability::Mut, it) => {
                    seen.1.extend(world.last_field(body, it));
                }
                Rvalue::Aggregate(Aggregate::Adt { def, .. }, items) => {
                    let items = items.iter().map(|it| known(world, &origins, it));
                    seen.0.push((*def, stmt.span, items.collect()));
                }
                Rvalue::Cast(Cast::Transmute | Cast::PtrToPtr, from, to) => {
                    let from = world.operand_ty(body, from);
                    seen.2.extend((from != *to).then_some(*to));
                }
                _ => {}
            }
        }
        if let Term::Call { callee, dest, .. } = &block.term {
            seen.1.extend(world.last_field(body, dest));
            let name = callee.named().map_or("", |it| world.name(it));
            if name.contains("zeroed") || matches!(name, "cast" | "transmute_copy") {
                seen.2.push(world.place_ty(body, dest));
            }
        }
    }
    body.promoted.iter().for_each(|it| scan(world, it, seen));
}

impl Pass for DerivedConstant {
    fn check(&mut self, world: &World, _found: &mut Vec<Finding>) {
        let seen = world.each_body(|func, body| {
            let mut seen = Seen::default();
            let implements = func.implements.map_or("", |it| world.path(it));
            let is_derived = world.def(func.def).flags.has(DefFlags::DERIVED);
            if !(is_derived && implements == "core::clone::Clone::clone") {
                scan(world, body, &mut seen);
            }
            seen
        });
        let mut open = world.built_out_of_sight();
        for &ty in seen.iter().flat_map(|it| &it.2) {
            open.extend(world.as_adt(ty).map(|it| it.0));
            open.extend(world.pointee(ty).and_then(|it| Some(world.as_adt(it)?.0)));
        }
        let fields = |def: Def| {
            let (info, adt) = (world.def(def), world.adt(def)?);
            let is_judged = info.kind == DefKind::Struct
                && adt.repr == Repr::default()
                && info.span.expn == Expn::default()
                && !info.flags.has(DefFlags::INCLUDED)
                && !open.contains(&def);
            Some(&adt.variants.first().filter(|_| is_judged)?.fields)
        };
        for (places, changed, _) in seen {
            for (def, span, items) in places {
                let Some(fields) = fields(def) else { continue };
                let built = self
                    .0
                    .entry(world.location(world.def(def).span))
                    .or_default();
                built.name = world.name(def).to_string();
                let place = built.places.entry(world.location(span)).or_default();
                for (field, item) in fields.iter().zip(items) {
                    let name = world.str(field.name).to_string();
                    built
                        .fields
                        .insert(name.clone(), world.location(field.span));
                    // A macro or another target can put something else at the same place.
                    let known = place.entry(name).or_insert_with(|| item.clone());
                    known.take_if(|it| Some(&*it) != item.as_ref());
                }
            }
            for id in changed {
                if let Some(field) = fields(id.adt).and_then(|it| it.get(id.index as usize)) {
                    let built = self
                        .0
                        .entry(world.location(world.def(id.adt).span))
                        .or_default();
                    built.changed.insert(world.str(field.name).to_string());
                }
            }
        }
    }

    fn finish(&mut self, found: &mut Vec<Finding>) {
        for built in self.0.values() {
            let column = |name: &String| -> Option<Vec<&Known>> {
                (!built.changed.contains(name)).then_some(())?;
                built
                    .places
                    .values()
                    .map(|it| it.get(name)?.as_ref())
                    .collect()
            };
            let columns = built.fields.keys().filter_map(|it| Some((it, column(it)?)));
            let (enums, constants): (Vec<_>, Vec<_>) =
                columns.partition(|it| matches!(it.1[..], [Known::Variant(_), ..]));
            for (name, values) in &constants {
                let decides = |(_, variants): &&(&String, Vec<&Known>)| {
                    let pairs: BTreeSet<_> = variants.iter().zip(values).collect();
                    pairs.len() == BTreeSet::from_iter(variants).len()
                };
                // In a table whose rows differ everywhere, every column decides every other.
                let ([(flag, _)], true) = (
                    &enums.iter().filter(decides).collect::<Vec<_>>()[..],
                    BTreeSet::from_iter(values).len() > 1,
                ) else {
                    continue;
                };
                let place = built.places.keys().next().cloned();
                found.push(Finding {
                    lint: DERIVED_FIELD.name,
                    at: built.fields[*name].clone(),
                    message: format!(
                        "`{name}` of `{}` always has the same value for a given `{flag}`",
                        built.name
                    ),
                    notes: Vec::from_iter(place.map(|it| (it, "one of the places".to_string()))),
                    help: format!("delete `{name}` and ask the type of `{flag}`"),
                });
            }
        }
    }
}
