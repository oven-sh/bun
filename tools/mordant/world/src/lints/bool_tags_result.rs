use super::bools::Cx;
use crate::bools::names::is_about_truth;
use crate::bools::{Ends, Facts, Slot, Use};
use crate::ir::{DefKind, TyKind};
use crate::{FastMap, Lint};

/// A `bool` without a name of its own that says which kind of value it comes with:
///
/// - in a returned tuple, when no caller touches the rest before it has branched on the `bool`;
/// - behind a `&mut bool` parameter, when the function only writes it and each caller declares
///   a variable for that call and then branches on it;
/// - in a tuple variant, when it is always a literal and readers only branch on it.
///
/// Nothing makes a caller look at the `bool` first. With an enum, the value is not to be had
/// without its kind.
///
/// Stays quiet when the `bool` is stored or passed on, collects the results of several calls,
/// or is the value that the variant stands for (`Json::Bool`).
pub const LINT: Lint = Lint {
    name: "bool_tags_result",
    group: "state",
    summary: "an unnamed bool that says which kind of result it comes with",
};

pub(super) fn check(cx: &mut Cx<'_>, origins: &FastMap<Slot, Ends>) {
    let (world, bools) = (cx.world, cx.bools);
    for (&slot, facts) in bools.slots.iter().filter(|it| !it.1.is_dictated) {
        let is_position = |name| world.str(name).parse::<u32>().is_ok();
        match slot {
            Slot::ReturnItem(..) | Slot::Out(..) => {}
            Slot::Field(_) if is_position(facts.name) => {}
            _ => continue,
        }
        let is_same = |it: Slot| std::mem::discriminant(&it) == std::mem::discriminant(&slot);
        let downstream = bools.downstream(slot, |it| it.is_local() || is_same(it));
        let uses = || downstream.iter().flat_map(|it| &it.1.uses);
        let stays = |it: &(Slot, &Facts)| it.0.is_local() || is_same(it.0) && !it.1.is_dictated;
        let is_branch = |it: &Use| matches!(it, Use::Picks(_) | Use::Forks | Use::Skips);
        let is_value = |it: &Use| {
            matches!(
                it,
                Use::Escapes | Use::Number | Use::Compared | Use::Accompanies
            )
        };
        let branch = uses().find(|it| is_branch(&it.0));
        let Some(&(_, at)) = branch.filter(|_| !uses().any(|it| is_value(&it.0))) else {
            continue;
        };
        let name = world.str(facts.name);
        let (message, help) = match slot {
            Slot::ReturnItem(def, _) if downstream.iter().all(stays) => {
                if world.def(def).kind == DefKind::Closure
                    || !uses().any(|it| matches!(it.0, Use::Governs))
                {
                    continue;
                }
                (
                    format!(
                        "`{}` returns a `bool` in a tuple, and every caller branches on it before it can use the rest",
                        world.name(def)
                    ),
                    "return an enum with the rest in its variants",
                )
            }
            Slot::Out(..) if downstream.iter().all(stays) => {
                let is_read = |it: &(Slot, &Facts)| {
                    is_same(it.0) && it.1.uses.iter().any(|it| !matches!(it.0, Use::Fresh))
                };
                if *world.ty(world.peel_refs(facts.ty)) != TyKind::Bool
                    || downstream.iter().any(is_read)
                {
                    continue;
                }
                (
                    format!(
                        "`{name}` is a second result: the function only writes it, and every caller declares a variable for the call and branches on it"
                    ),
                    "return it, as part of an enum if it says which kind of result this is",
                )
            }
            Slot::Field(id) => {
                let variant = world
                    .adt(id.adt)
                    .and_then(|it| it.variants.get(id.variant as usize));
                let Some(variant) = variant.filter(|_| world.def(id.adt).kind == DefKind::Enum)
                else {
                    continue;
                };
                let flags = variant
                    .fields
                    .iter()
                    .filter(|it| *world.ty(it.ty) == TyKind::Bool);
                let (adt, name) = (world.name(id.adt), world.str(variant.name));
                if flags.count() != 1
                    || is_about_truth(name)
                    || !origins.get(&slot).is_some_and(|it| it.are_both_literals())
                {
                    continue;
                }
                (
                    format!(
                        "the `bool` in `{adt}::{name}` is always a literal, so the variant is two variants under one name"
                    ),
                    "split the variant, or give it an enum that names the two",
                )
            }
            _ => continue,
        };
        cx.report(
            &LINT,
            facts,
            message,
            &[(at, "a branch on it".into())],
            help.into(),
        );
    }
}
