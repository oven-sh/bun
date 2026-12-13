use super::bools::Cx;
use crate::bools::names::{Claim, Opposites, alike, contrast, share_a_term, terms, words};
use crate::bools::{Facts, Slot, Use};
use crate::ir::Span;
use crate::{FastMap, Lint};

/// An `is_x: bool` field or parameter in a file that has values of a two-variant enum with a
/// variant `X` (or `is_tall_tree` and `Tree::Tall`). The type that names both cases is already
/// at hand, and the `bool` names one.
/// The declarations that the value passes through under the same name are reported with it.
///
/// Stays quiet when the other variant only says "not" (`Yes` / `No`, `Tls` / `Plain`), when the
/// other variant has a `bool` of its own beside this one, when a branch on the value names
/// another opposite, when the value changes, when the enum is generated, and on words that
/// describe too many things, such as `first` or `done`.
pub const LINT: Lint = Lint {
    name: "bool_named_like_variant",
    group: "enums",
    summary: "a bool named after a variant of a two-variant enum that the file uses",
};

pub(super) fn check(cx: &mut Cx<'_>, clusters: &[Vec<(Slot, &Facts)>], opposites: &Opposites) {
    let (world, bools) = (cx.world, cx.bools);
    let mut claims: FastMap<_, Vec<String>> = FastMap::default();
    for (slot, facts) in bools.slots.iter().filter(|it| cx.is_flag(*it.0, it.1)) {
        let claim = Claim::of(world.str(facts.name)).joined();
        claims.entry(slot.owner()).or_default().push(claim);
    }
    for cluster in clusters {
        let flags = Vec::from_iter(cluster.iter().filter(|it| cx.is_flag(it.0, it.1)));
        let named_like = |&&(slot, facts): &&(Slot, &Facts)| {
            let claim = Claim::of(world.str(facts.name));
            (claim.is_identity && !claim.is_quality()).then_some(())?;
            let enums = bools.enums_in.get(&facts.span.file).into_iter().flatten();
            let like = enums
                .filter(|&&it| !world.is_generated(it))
                .filter_map(|&adt| {
                    let [a, b] = world.two_variants(adt)?.map(|it| world.str(it.name));
                    let mut rest = claim.words.clone();
                    rest.retain(|it| !terms(world.name(adt)).iter().any(|term| alike(it, term)));
                    let is_claimed = |variant| {
                        let spellings = [terms(variant).concat(), words(variant).concat()];
                        spellings.contains(&claim.joined())
                            || !rest.is_empty() && spellings.contains(&rest.concat())
                    };
                    let [yes, no] = if is_claimed(a) { [a, b] } else { [b, a] };
                    let has_own = claims.get(&slot.owner())?.contains(&terms(no).concat());
                    (is_claimed(yes) && !has_own).then_some(())?;
                    contrast(&terms(yes), &terms(no)).map(|_| (world.path(adt), adt, yes, no))
                });
            like.min()
        };
        let Some((_, adt, yes, no)) = flags.iter().find_map(named_like) else {
            continue;
        };
        let names_another = |it: &(Use, Span)| match &it.0 {
            Use::Picks(all) => all.iter().any(|it| {
                let [a, b] = it.each_ref().map(|it| terms(&it.name(world)));
                opposites.between(&a, &b)
                    && share_a_term(&a, &terms(yes))
                    && !share_a_term(&b, &terms(no))
            }),
            _ => false,
        };
        if (cluster.iter()).any(|it| it.1.changes || it.1.uses.iter().any(names_another)) {
            continue;
        }
        let flags = (flags.into_iter()).filter(|it| bools.knows(world, it.0.owner(), adt));
        let (note, adt) = ((world.def(adt).span, "the enum".into()), world.name(adt));
        for &(slot, facts) in flags {
            let name = cx.show(slot, facts);
            let message = format!(
                "{name} is a `bool` for what `{adt}` calls `{yes}`, and leaves `{no}` without a name"
            );
            let help = format!("carry a `{adt}`");
            cx.report(&LINT, facts, message, std::slice::from_ref(&note), help);
        }
    }
}
