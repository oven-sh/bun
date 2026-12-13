//! Runs the lints about `bool`s on one analysis. A declaration gets the finding of the first
//! lint that has one and is not silenced there, if it has one on every target that compiles it.

use std::collections::{BTreeMap, BTreeSet};

use super::{
    bare_bool_args, bool_named_like_variant, bool_picks_one_of_two, bool_tags_result,
    enum_collapsed_to_bool, option_bool_as_enum,
};
use crate::bools::names::Opposites;
use crate::bools::{Atom, Bools, Facts, Slot, Source, Use};
use crate::ir::*;
use crate::{Config, Finding, Lint, Location, Pass, World};

pub const LINTS: [Lint; 6] = [
    enum_collapsed_to_bool::LINT,
    bool_named_like_variant::LINT,
    bool_picks_one_of_two::LINT,
    option_bool_as_enum::LINT,
    bool_tags_result::LINT,
    bare_bool_args::LINT,
];

type Allowed = BTreeMap<Location, BTreeSet<&'static str>>;

pub struct BoolLints<'a> {
    config: &'a Config,
    on: Vec<&'static str>,
    /// Nothing for a declaration that a target has no finding for.
    verdicts: BTreeMap<Location, Option<Finding>>,
    /// The lints that have a silenced finding on every target that has no other.
    abstained: Allowed,
    /// Each target counts other calls.
    about_calls: BTreeMap<Location, Finding>,
}

pub(super) struct Cx<'a> {
    pub(super) world: &'a World,
    pub(super) bools: &'a Bools,
    on: &'a [&'static str],
    found: BTreeMap<Location, Finding>,
    /// What this target silences, which another target may not.
    allowed: Allowed,
}

impl Cx<'_> {
    pub(super) fn report(
        &mut self,
        lint: &Lint,
        facts: &Facts,
        message: String,
        notes: &[(Span, String)],
        help: String,
    ) {
        let at = self.world.location(facts.span);
        if !self.on.contains(&lint.name) {
            return;
        }
        if (self.world.levels(lint.name, &at).iter()).all(|it| it.2 == Level::Allow) {
            self.allowed.entry(at).or_default().insert(lint.name);
            return;
        }
        let note = |(span, text): &(Span, String)| (self.world.location(*span), text.clone());
        self.found.entry(at.clone()).or_insert(Finding {
            lint: lint.name,
            notes: notes.iter().map(note).collect(),
            at,
            message,
            help,
        });
    }

    /// How a message names the slot.
    pub(super) fn show(&self, slot: Slot, facts: &Facts) -> String {
        let (name, owner) = (self.world.str(facts.name), self.world.name(slot.owner()));
        match slot {
            Slot::ReturnItem(..) => format!("the `{name}` in the tuple that `{owner}` returns"),
            _ => format!("`{name}`"),
        }
    }

    /// Whether it is a `bool` in a type or a signature that the workspace can change, and not
    /// what a function converts to an enum.
    pub(super) fn is_flag(&self, slot: Slot, facts: &Facts) -> bool {
        if let Slot::ReturnItem(def, _) = slot {
            return !facts.is_dictated && self.world.def(def).kind != DefKind::Closure;
        }
        let is_bool = |ty| *self.world.ty(ty) == TyKind::Bool;
        let is_cell = |ty| !self.world.adt_path(ty).ends_with("::Option");
        let held = self.world.first_arg(facts.ty).filter(|_| is_cell(facts.ty));
        let converts = |func: &Func| {
            let made = self.world.as_adt(func.output).map(|it| it.0);
            let made = made
                .filter(|&it| self.world.def(it).kind == DefKind::Enum && self.world.is_member(it));
            let is_plain = |it: &Adt| it.variants.iter().all(|it| it.fields.is_empty());
            let plain = made.filter(|&it| self.world.adt(it).is_some_and(is_plain));
            let is_made = |it: &Atom| matches!(it, Atom::Variant(of, _) if Some(*of) == plain);
            let picks_it = |it: &(Use, Span)| match &it.0 {
                Use::Picks(all) => all.iter().any(|it| it.iter().all(is_made)),
                _ => false,
            };
            let is_literal = |it: &(Source, Span)| matches!(it.0, Source::Literal(_));
            let is_closure = self.world.def(func.def).kind == DefKind::Closure;
            let mut given = func.inputs.iter().skip(usize::from(is_closure));
            made.is_some() && given.all(|&it| is_bool(it))
                || facts.uses.iter().any(picks_it) && !facts.sources.iter().any(is_literal)
        };
        if self.world.func(slot.owner()).is_some_and(converts) {
            return false;
        }
        matches!(slot, Slot::Field(_) | Slot::Param(..))
            && !facts.is_dictated
            && !facts.sources.is_empty()
            && is_bool(held.unwrap_or(facts.ty))
    }
}

impl<'a> BoolLints<'a> {
    pub fn new(config: &'a Config, is_on: &dyn Fn(&Lint) -> bool) -> Self {
        BoolLints {
            config,
            on: Vec::from_iter(LINTS.iter().filter(|it| is_on(it)).map(|it| it.name)),
            verdicts: BTreeMap::new(),
            abstained: Allowed::new(),
            about_calls: BTreeMap::new(),
        }
    }
}

impl Pass for BoolLints<'_> {
    fn check(&mut self, world: &World, _found: &mut Vec<Finding>) {
        let bools = &Bools::new(world, &self.config.cell_types);
        let clusters = bools.clusters(world);
        let mut cx = Cx {
            world,
            bools,
            on: &self.on,
            found: BTreeMap::new(),
            allowed: Allowed::new(),
        };
        bare_bool_args::check(&cx, &mut self.about_calls);
        let origins = bools.origins();
        enum_collapsed_to_bool::check(&mut cx, &origins);
        let opposites = Opposites::new(&self.config.opposite_names);
        bool_named_like_variant::check(&mut cx, &clusters, &opposites);
        bool_picks_one_of_two::check(&mut cx, &clusters, &opposites, &origins);
        option_bool_as_enum::check(&mut cx, &opposites);
        bool_tags_result::check(&mut cx, &origins);
        let is_plain = |slot: Slot, ty| {
            slot.is_local() || matches!((slot, world.ty(ty)), (Slot::Return(_), TyKind::Bool))
        };
        for (_, facts) in bools.slots.iter().filter(|it| !is_plain(*it.0, it.1.ty)) {
            let at = world.location(facts.span);
            if cx.found.contains_key(&at) {
                continue;
            }
            match cx.allowed.get(&at) {
                Some(lints) => (self.abstained.entry(at).or_insert_with(|| lints.clone()))
                    .retain(|it| lints.contains(it)),
                None => drop(self.verdicts.insert(at, None)),
            }
        }
        for (at, finding) in cx.found {
            self.verdicts.entry(at).or_insert(Some(finding));
        }
    }

    fn finish(&mut self, found: &mut Vec<Finding>) {
        let holds =
            |it: &Finding| (self.abstained.get(&it.at)).is_none_or(|of| of.contains(it.lint));
        let verdicts = std::mem::take(&mut self.verdicts).into_values();
        found.extend(verdicts.flatten().filter(holds));
        found.extend(std::mem::take(&mut self.about_calls).into_values());
    }
}
