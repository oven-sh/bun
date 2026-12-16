//! The lints about what has no effect in any target.

use std::collections::BTreeMap;

use super::{never_read, never_set, variant_never_arrives};
use crate::ir::*;
use crate::text::{Form, Subject, Text};
use crate::uses::{Slot, Uses};
use crate::{Config, FastMap, FastSet, FieldId, Finding, Lint, Location, Pass, World, parallel};

pub const LINTS: [Lint; 3] = [
    never_read::LINT,
    never_set::LINT,
    variant_never_arrives::LINT,
];

/// A finding that only stands if no target that compiles the code disagrees.
pub struct Claim {
    /// What the targets have to agree on.
    pub about: Location,
    pub finding: Finding,
    pub subject: Option<Subject>,
}

pub struct Dead<'a> {
    config: &'a Config,
    /// With the targets that agree.
    claims: BTreeMap<(&'static str, Location), (Claim, FastSet<usize>)>,
    /// For each target, where the code starts that it has a say about.
    judged: Vec<FastMap<String, FastSet<u32>>>,
    text: Text,
}

/// `Struct.field` or `Enum::Variant.field`, and what stands for it in the text.
pub fn describe(world: &World, id: FieldId) -> Option<(String, Subject)> {
    let variant = world.adt(id.adt)?.variants.get(id.variant as usize)?;
    let (field, of) = (world.field(id)?, world.name(id.adt));
    let (case, name) = (world.str(variant.name), world.str(field.name));
    let is_enum = world.def(id.adt).kind == DefKind::Enum;
    let subject = match name.parse::<u32>() {
        Ok(_) if is_enum => subject(world, Form::Payload, of, case, variant.span),
        Ok(_) => return None,
        Err(_) => subject(world, Form::Field, case, name, field.span),
    };
    match is_enum {
        true => Some((format!("{of}::{case}.{name}"), subject)),
        false => Some((format!("{of}.{name}"), subject)),
    }
}

pub fn subject(world: &World, form: Form, owner: &str, name: &str, declared: Span) -> Subject {
    Subject {
        form,
        owner: owner.to_string(),
        name: name.to_string(),
        declared: world.location(declared),
        home: world.str(declared.file).to_string(),
    }
}

/// Whether a person wrote the item.
pub fn is_written(world: &World, def: Def) -> bool {
    let info = world.def(def);
    world.is_member(def) && !info.flags.has(DefFlags::INCLUDED) && info.span.expn == Expn::default()
}

impl<'a> Dead<'a> {
    pub fn new(config: &'a Config) -> Self {
        Dead {
            config,
            claims: BTreeMap::new(),
            judged: Vec::new(),
            text: Text::default(),
        }
    }

    fn add_touches(&mut self, world: &World, uses: &Uses) {
        let subjects = self.claims.values().flat_map(|it| &it.0.subject);
        let mut names = FastSet::from_iter(subjects.filter_map(|it| world.sym(&it.name)));
        // What other crates declare is not recorded, and can have any name.
        names.insert(Sym::default());
        let named = |slot| match slot {
            Slot::Static(def) => [Some(world.def(def).name), None],
            Slot::Field(id) => match world.adt(id.adt) {
                Some(adt) => [
                    world.field(id).map(|it| it.name),
                    (adt.variants.get(id.variant as usize)).map(|it| it.name),
                ],
                None => [Some(Sym::default()), None],
            },
        };
        let touches = parallel(&uses.touched, |touched| {
            let all = (touched.iter()).flat_map(|it| named(it.0).map(|name| Some((name?, it.1))));
            Vec::from_iter(all.flatten().filter(|it| names.contains(&it.0)))
        });
        let mut spans: FastMap<_, Vec<_>> = FastMap::default();
        for (name, span) in touches.into_iter().flatten() {
            spans.entry((name, span.file)).or_default().push(span);
        }
        for ((name, file), spans) in spans {
            (self.text).touch(world, world.str(name), world.str(file), &spans);
        }
    }
}

impl Pass for Dead<'_> {
    fn check(&mut self, world: &World, _: &mut Vec<Finding>) {
        let uses = Uses::new(world, self.config);
        let fields = (world.adts().flat_map(|it| &it.variants)).flat_map(|it| &it.fields);
        let items = world.funcs().map(|it| world.def(it.def));
        let statics = (items.filter(|it| it.kind == DefKind::Static)).map(|it| it.span);
        let local = (uses.handled.iter().map(|it| it.3)).chain(uses.filled.iter().map(|it| it.2));
        let mut files: FastMap<Sym, FastSet<u32>> = FastMap::default();
        for span in fields.map(|it| it.span).chain(statics).chain(local) {
            files.entry(span.file).or_default().insert(span.lo);
        }
        let files = (files.into_iter()).map(|it| (world.str(it.0).to_string(), it.1));
        self.judged.push(files.collect());
        let mut all = never_read::check(world, &uses);
        all.extend(never_set::check(world, &uses));
        all.extend(variant_never_arrives::check(world, &uses));
        for claim in all {
            let known = self.claims.entry((claim.finding.lint, claim.about.clone()));
            let known = known.or_insert((claim, FastSet::default()));
            known.1.insert(self.judged.len() - 1);
        }
        self.add_touches(world, &uses);
        self.text.add(world);
    }

    fn finish(&mut self, found: &mut Vec<Finding>) {
        let stands = |(Claim { about, .. }, agree): &(Claim, FastSet<usize>)| {
            (self.judged.iter().enumerate()).all(|(n, files)| {
                agree.contains(&n)
                    || !files
                        .get(&about.file)
                        .is_some_and(|it| it.contains(&about.lo))
            })
        };
        let all = std::mem::take(&mut self.claims).into_values();
        let mut all = Vec::from_iter(all.filter(stands).map(|it| it.0));
        let subjects = Vec::from_iter(all.iter().flat_map(|it| &it.subject));
        let mut in_doubt = self.text.in_doubt(&subjects).into_iter();
        all.retain(|it| it.subject.is_none() || in_doubt.next() == Some(false));
        never_read::leave_out_mirrors(&mut all);
        found.extend(all.into_iter().map(|it| it.finding));
    }
}
