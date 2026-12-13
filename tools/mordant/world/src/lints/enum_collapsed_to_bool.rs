use super::bools::Cx;
use crate::bools::names::{share_a_term, terms};
use crate::bools::{Ends, Slot};
use crate::{FastMap, Lint};

/// A `bool` field or parameter that is a two-variant enum of the workspace under another type:
/// every value that it gets is a test of that enum, or all that it ever does is to choose
/// between the enum's two variants. The `bool` says no more than the enum, loses the name of
/// the second variant, and goes on compiling when a third is added.
///
/// Stays quiet when the name has nothing of the enum's in it (`keeps_comments` is a decision
/// that follows from a `Dialect`, not a copy of it), when the crate does not know the enum, and
/// on signatures and layouts that the workspace does not choose.
pub const LINT: Lint = Lint {
    name: "enum_collapsed_to_bool",
    group: "enums",
    summary: "a bool that is made from, or turned into, a two-variant enum and nothing else",
};

pub(super) fn check(cx: &mut Cx<'_>, origins: &FastMap<Slot, Ends>) {
    let (world, bools) = (cx.world, cx.bools);
    let fates = bools.fates();
    for (&slot, facts) in &bools.slots {
        let copied = |ends: Option<&Ends>| {
            let (test, at) = ends?.only_test()?;
            let variants = world.two_variants(test.adt)?.map(|it| world.str(it.name));
            let [yes, no] = [test.yes?, test.no?].map(|it| variants[it as usize]);
            // A literal can mean that the question does not arise.
            let named = match ends?.literals {
                [false, false] => format!("{} {yes} {no}", world.name(test.adt)),
                _ => yes.to_string(),
            };
            (bools.knows(world, slot.owner(), test.adt)
                && share_a_term(&terms(world.str(facts.name)), &terms(&named)))
            .then_some((test.adt, yes, no, at))
        };
        if !cx.is_flag(slot, facts) {
            continue;
        }
        let (does, note, (adt, yes, no, at)) = if let Some(it) = copied(origins.get(&slot)) {
            let does = match origins[&slot].literals {
                [false, false] => "is only ever set by telling",
                _ => "is only ever set to a literal or by telling",
            };
            (does, "the enum is tested here", it)
        } else if let Some(it) = copied(fates.get(&slot)) {
            ("is only ever used to tell", "the enum is made here", it)
        } else {
            continue;
        };
        let (shown, adt) = (cx.show(slot, facts), world.name(adt));
        let message = format!(
            "{shown} {does} `{adt}::{yes}` from `{adt}::{no}`, the two variants of `{adt}`"
        );
        let help = format!("carry the `{adt}` itself");
        cx.report(&LINT, facts, message, &[(at, note.into())], help);
    }
}
