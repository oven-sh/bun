use super::bools::Cx;
use crate::Lint;
use crate::bools::names::{Opposites, asked, is_about_truth};
use crate::bools::{Facts, Slot, Use};
use crate::ir::{DefKind, TyKind};

/// An `Option<bool>` field, parameter or result that no code reads as a `bool` that may be
/// missing: every reader compares it with `None`, `Some(true)` or `Some(false)`, and between
/// them they tell all three apart. These are three cases, and none has a name.
///
/// Stays quiet on a cache or a setting (the `bool` is taken out, filled in when it is `None`,
/// or a copy of a `bool` from elsewhere), and on the answer to a question (`is_`, `has_`), for
/// which `None` says "not known", unless the question is about one of two opposites.
pub const LINT: Lint = Lint {
    name: "option_bool_as_enum",
    group: "state",
    summary: "an Option<bool> whose three values are three cases",
};

pub(super) fn check(cx: &mut Cx<'_>, opposites: &Opposites) {
    let (world, bools) = (cx.world, cx.bools);
    let is_optional = |ty| {
        world.adt_path(ty) == "core::option::Option"
            && (world.first_arg(ty)).is_some_and(|it| *world.ty(it) == TyKind::Bool)
    };
    for (&slot, facts) in &bools.slots {
        let name = world.str(facts.name);
        if !matches!(slot, Slot::Field(_) | Slot::Param(..) | Slot::Return(_))
            || facts.is_dictated
            || !is_optional(facts.ty)
            || world.def(slot.owner()).kind == DefKind::Closure
            || is_about_truth(name)
            || asked(name).is_some_and(|it| opposites.of(&it).is_empty())
        {
            continue;
        }
        let is_kept = |it: &(Slot, &Facts)| {
            matches!(it.0, Slot::Capture(..)) || is_optional(it.1.ty) && !it.1.is_dictated
        };
        let is_copied = |it: &(Slot, &Facts)| {
            matches!(it.0, Slot::Field(_) | Slot::Param(..)) && !is_optional(it.1.ty)
        };
        let passes =
            |it: Slot| it.is_local() || bools.slots.get(&it).is_some_and(|it| is_optional(it.ty));
        let downstream = bools.downstream(slot, |_| true);
        let uses = || downstream.iter().flat_map(|it| &it.1.uses);
        if !downstream.iter().all(is_kept)
            || bools.upstream(slot, passes).iter().any(is_copied)
            || uses().any(|it| matches!(it.0, Use::Escapes | Use::Number | Use::Compared))
        {
            continue;
        }
        let notes = Vec::from_iter([Some(true), Some(false), None].iter().filter_map(|value| {
            let test = uses().find(|it| matches!(it.0, Use::Is(it) if it == *value));
            test.map(|it| (it.1, format!("tested for `{value:?}` here")))
        }));
        if notes.len() >= 2 {
            let message = format!(
                "the `Option<bool>` of `{name}` is three cases to the code that reads it, and none has a name"
            );
            let help = "give it an enum with three variants".into();
            cx.report(&LINT, facts, message, &notes, help);
        }
    }
}
