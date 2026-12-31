use super::dead::{Claim, describe, is_written, subject};
use crate::ir::*;
use crate::text::Form;
use crate::uses::{Slot, Uses};
use crate::{FastMap, Finding, Lint, World};

/// Flags what code acts on and no target ever sets: a field that is tested and is only given
/// `false` or `None`, in a type whose other fields are assigned one by one, and a static that can
/// change, is read, and is never written. What depends on another value never runs, and as a rule
/// the write that was meant to happen is missing.
///
/// Quiet about a field for which many places spell the value out, types that are only built
/// whole, are made from bytes or have a fixed layout, and a name that tests or other code that the
/// run did not compile mention.
pub const LINT: Lint = Lint {
    name: "never_set",
    group: "unused",
    summary: "code acts on what nothing sets",
};

/// This many places that spell the value out have made a choice.
const MANY_PLACES: usize = 4;
const OTHER_FIELDS: usize = 2;

pub fn check(world: &World, uses: &Uses) -> Vec<Claim> {
    let mut found = Vec::new();
    let mut add = |at: Span, message: String, test: Option<Span>, subject| {
        found.push(Claim {
            about: world.location(at),
            subject: Some(subject),
            finding: Finding {
                lint: LINT.name,
                at: world.location(at),
                message,
                notes: Vec::from_iter(test.map(|it| (world.location(it), "tested here".into()))),
                help: "add the write that is missing, or delete it and what depends on it".into(),
            },
        });
    };
    let mut assigned = FastMap::default();
    for (slot, _) in uses.of.iter().filter(|it| it.1.is_assigned && it.1.is_set) {
        if let Slot::Field(id) = slot {
            *assigned.entry(id.adt).or_insert(0) += 1;
        }
    }
    for (&slot, it) in uses.of.iter().filter(|it| it.1.is_read && !it.1.is_set) {
        match slot {
            Slot::Field(id) if it.tested.is_some() && (1..MANY_PLACES).contains(&it.unset) => {
                if let (Some(field), Some((name, subject))) = (world.field(id), describe(world, id))
                    && is_written(world, id.adt)
                    && uses.is_switch(world, field.ty)
                    && assigned.get(&id.adt).is_some_and(|&it| it >= OTHER_FIELDS)
                {
                    let is_option = |it| world.adt_path(it) == "core::option::Option";
                    let is_option = world.mentions(field.ty, &is_option);
                    let value = if is_option { "`None`" } else { "`false`" };
                    let message = format!("`{name}` is tested, and is only ever given {value}");
                    add(field.span, message, it.tested, subject);
                }
            }
            Slot::Static(def) if it.unset == 0 => {
                let (info, name) = (world.def(def), world.name(def));
                let is_cell = |it: &Func| !world.flags(it.output).has(TyFlags::FREEZE);
                let is_mut = info.flags.has(DefFlags::MUTABLE_STATIC);
                if is_mut || world.func(def).is_some_and(is_cell) {
                    let message = format!("`{name}` can change and is read, and nothing writes it");
                    let subject = subject(world, Form::Item, "", name, info.span);
                    add(info.span, message, it.tested, subject);
                }
            }
            _ => {}
        }
    }
    found
}
