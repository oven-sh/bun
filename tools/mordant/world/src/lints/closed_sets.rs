use std::collections::BTreeMap;

use crate::constants::{Known, Part, slots};
use crate::ir::*;
use crate::{Config, FastMap, FastSet, Finding, Lint, Location, Pass, World};

/// A string that only ever holds one of a few literals, and that is tested against a literal. It
/// is an enum in all but its type: a typo compiles, a `match` needs an arm for what cannot come,
/// and nothing lists the cases.
///
/// Follows the value through fields, parameters, results, tuples, closures, `Option`s and cells,
/// and points at where the literals come in. Stays quiet if code outside the workspace can give it
/// a value, and on a string that is only written out.
pub const STRINGLY_STATE: Lint = Lint {
    name: "stringly_state",
    group: "state",
    summary: "a string that only holds a few literals and is tested against them",
};

/// The same as [`STRINGLY_STATE`] for an integer or a `char`, in an atomic too. Stays quiet on a
/// number that is computed with, or handed to code that takes any number.
pub const NUMBER_AS_ENUM: Lint = Lint {
    name: "number_as_enum",
    group: "state",
    summary: "a number that only holds a few constants and is only tested against them",
};

pub const LINTS: &[Lint] = &[STRINGLY_STATE, NUMBER_AS_ENUM];

#[derive(Default)]
struct Seen {
    name: String,
    values: BTreeMap<Known, String>,
    /// For the path of a `const` item, its value on the first target.
    items: FastMap<String, Known>,
    tested: Option<Location>,
    is_used: bool,
}

pub struct ClosedSets<'a> {
    config: &'a Config,
    seen: BTreeMap<(Location, Part), Seen>,
    /// For each file, where the declarations start that a target rules out.
    ruled_out: FastMap<String, FastSet<(u32, Part)>>,
}

impl<'a> ClosedSets<'a> {
    pub fn new(config: &'a Config) -> Self {
        let (seen, ruled_out) = Default::default();
        ClosedSets {
            config,
            seen,
            ruled_out,
        }
    }
}

fn show(world: &World, value: &Known, item: Option<Def>) -> String {
    match (value, item) {
        (Known::Text(start, ..), _) => format!("\"{}\"", start.escape_ascii()),
        (_, Some(item)) => format!("`{}`", world.name(item)),
        (Known::Number(it), None) => it.to_string(),
        (Known::Char(it), None) => format!("{it:?}"),
    }
}

impl Pass for ClosedSets<'_> {
    fn check(&mut self, world: &World, _found: &mut Vec<Finding>) {
        let config = self.config;
        let mut ruled_out: FastMap<Sym, Vec<(u32, Part)>> = FastMap::default();
        for (slot, facts) in slots(world, &config.cell_types, &config.column_types) {
            let Some((name, span)) = facts.declared else {
                continue;
            };
            let is_number = matches!(
                facts.values.keys().next(),
                Some(Known::Number(_) | Known::Char(_))
            );
            if facts.is_open || facts.is_used && is_number || span.expn != Expn::default() {
                ruled_out
                    .entry(span.file)
                    .or_default()
                    .push((span.lo, slot.part()));
                continue;
            }
            let seen = self
                .seen
                .entry((world.location(span), slot.part()))
                .or_default();
            seen.name = world.str(name).to_string();
            let tested = facts.tested.filter(|_| facts.is_origin);
            seen.tested = seen.tested.take().or(tested.map(|it| world.location(it)));
            seen.is_used |= facts.is_used;
            for (value, &item) in &facts.values {
                let path = item.map(|it| world.path(it).to_string());
                let first = path.map(|it| seen.items.entry(it).or_insert_with(|| value.clone()));
                if first.is_none_or(|it| facts.values.contains_key(it)) {
                    seen.values.insert(value.clone(), show(world, value, item));
                }
            }
        }
        for (file, starts) in ruled_out {
            let known = self.ruled_out.entry(world.str(file).to_string());
            known.or_default().extend(starts);
        }
    }

    fn finish(&mut self, found: &mut Vec<Finding>) {
        for ((at, part), seen) in &self.seen {
            let (name, values) = (&seen.name, &seen.values);
            let ruled_out = self.ruled_out.get(&at.file);
            let holds =
                values.len() > 1 && !ruled_out.is_some_and(|it| it.contains(&(at.lo, *part)));
            let Some(tested) = seen.tested.as_ref().filter(|_| holds) else {
                continue;
            };
            let lint = match values.keys().next() {
                Some(Known::Text(..)) => STRINGLY_STATE.name,
                _ if seen.is_used => continue,
                _ => NUMBER_AS_ENUM.name,
            };
            let item = part.map_or(String::new(), |it| format!("item {it} of "));
            let values = Vec::from_iter(values.values().map(String::as_str)).join(", ");
            found.push(Finding {
                lint,
                at: at.clone(),
                message: format!("{item}`{name}` is only ever one of {values}"),
                notes: vec![(tested.clone(), "tested here".into())],
                help: "make it an enum".into(),
            });
        }
    }
}
