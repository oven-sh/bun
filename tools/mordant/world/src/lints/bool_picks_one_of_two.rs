use super::bools::Cx;
use crate::bools::names::{Claim, Opposites, alike, contrast, share_a_term, terms, words};
use crate::bools::{Atom, Ends, Facts, Known, Named, Slot, Use};
use crate::ir::Span;
use crate::{FastMap, Lint, World};

/// A `bool` field or parameter whose `false` is not "no" but the other of two named things.
/// A call with `true` or `false` does not say which, and neither does `!is_server`. It takes one
/// of these:
///
/// - a branch on it picks between two siblings (variants, fields, functions, constants,
///   strings) of which one has the flag's name and the other a name of its own, or which are
///   opposites, built in (`client` and `server`) or from `opposite-names`;
/// - its name is one of two opposites, and the code names the other where the flag is false;
/// - it only gets literals, from callers whose names differ in the flag's word alone;
/// - its name is a word with one opposite only, or `is_<word>` only gets literals, always has two
///   arms, and the word has an opposite. The message then says that it goes by the name.
///
/// What other code does with the result of a function that computes the value does not count.
///
/// Stays quiet when the other thing has a `bool` of its own beside this one, on names that ask
/// for or describe something (`should_`, `has_`), on what a function turns into the enum that
/// it returns, on what is only a part of larger conditions, and on signatures and
/// layouts that the workspace does not choose.
pub const LINT: Lint = Lint {
    name: "bool_picks_one_of_two",
    group: "naming",
    summary: "a bool that stands for one of two named alternatives",
};

/// Anything longer is a sentence, in which any word turns up.
const MAX_TERMS_PICKED: usize = 6;
const MAX_WORDS_NAMED: usize = 8;

struct Evidence {
    yes: String,
    no: String,
    /// Nothing, if the name is all there is.
    note: Option<(Span, String)>,
}

pub(super) fn check(
    cx: &mut Cx<'_>,
    clusters: &[Vec<(Slot, &Facts)>],
    opposites: &Opposites,
    origins: &FastMap<Slot, Ends>,
) {
    let (world, bools) = (cx.world, cx.bools);
    let claim_of = |facts: &Facts| Claim::of(world.str(facts.name));
    let mut claims: FastMap<_, Vec<Claim>> = FastMap::default();
    for (slot, facts) in bools.slots.iter().filter(|it| cx.is_flag(*it.0, it.1)) {
        let of_owner = claims.entry(slot.owner()).or_default();
        of_owner.push(claim_of(facts));
    }
    for cluster in clusters {
        let flags = Vec::from_iter(cluster.iter().filter(|it| cx.is_flag(it.0, it.1)));
        let claim = (flags.iter().map(|it| claim_of(it.1)))
            .filter(|it| !it.words.is_empty())
            .max_by_key(|it| it.is_identity);
        let Some(claim) = claim else { continue };
        let others = opposites.of(&claim.joined());
        let uses = || cluster.iter().flat_map(|it| &it.1.uses);
        let is_two_way = uses().next().is_some()
            && uses().all(|it| !matches!(it.0, Use::Skips | Use::Logic | Use::Escapes));
        let is_literal = |it: &&(Slot, &Facts)| {
            let is_set_once = !it.1.changes && !matches!(it.0, Slot::ReturnItem(..));
            is_set_once && origins.get(&it.0).is_some_and(|it| it.are_both_literals())
        };
        let is_literal = flags.iter().all(is_literal);
        let is_branch = |it: &Use| matches!(it, Use::Picks(_) | Use::Forks | Use::Skips);
        let is_operand =
            uses().any(|it| matches!(it.0, Use::Logic)) && !uses().any(|it| is_branch(&it.0));
        let by_name = || {
            let (yes, no, note) = (claim.joined(), others.first()?.clone(), None);
            (opposites.is_decisive(&claim) && (claim.is_identity || is_two_way)
                || claim.is_identity && is_two_way && is_literal && !claim.is_quality())
            .then_some(Evidence { yes, no, note })
        };
        let evidence = (picked(world, cluster, &claim, opposites, is_two_way))
            .or_else(|| named(world, cluster, &claim, others, is_two_way))
            .or_else(|| mirrored(world, cluster, &claim).filter(|_| is_literal && !is_operand))
            .or_else(|| by_name().filter(|_| !is_operand));
        let Some(Evidence { yes, no, note }) = evidence else {
            continue;
        };
        let mut only_no = words(&no);
        only_no.retain(|it| !words(&yes).contains(it));
        let mut beside = (flags.iter())
            .flat_map(|it| claims.get(&it.0.owner()))
            .flatten();
        if beside.any(|it| {
            others.contains(&it.joined())
                || it.words != claim.words && it.words.last() == only_no.last()
        }) {
            continue;
        }
        for &(slot, facts) in flags {
            let name = cx.show(slot, facts);
            let (message, help) = match note {
                Some(_) => (
                    format!(
                        "{name} stands for one of two things, `{yes}` and `{no}`, and a `bool` names neither"
                    ),
                    "give it an enum with a variant for each".into(),
                ),
                None => (
                    format!("{name} is named after one of a pair of words, `{yes}` and `{no}`"),
                    format!("if `false` means `{no}`, give it an enum with a variant for each"),
                ),
            };
            cx.report(&LINT, facts, message, note.as_slice(), help);
        }
    }
}

fn picked(
    world: &World,
    cluster: &[(Slot, &Facts)],
    claim: &Claim,
    opposites: &Opposites,
    is_two_way: bool,
) -> Option<Evidence> {
    let has_opposite = !opposites.of(&claim.joined()).is_empty();
    let claimed = terms(&claim.words.join(" "));
    let tells = |pick: &[Atom; 2]| {
        let [yes, no] = pick.each_ref().map(|it| it.name(world));
        let all = [terms(&yes), terms(&no)];
        let [only_yes, only_no] = contrast(&all[0], &all[1])?;
        let is_echo = matches!(pick[0], Atom::Variant(..) | Atom::Field(_))
            && claimed
                .iter()
                .all(|it| all[0].iter().any(|term| alike(it, term)))
            && share_a_term(&claimed, &only_yes)
            && !share_a_term(&claimed, &only_no);
        let are_opposites = opposites.between(&only_yes, &only_no);
        (pick[0].is_sibling_of(&pick[1], world)
            && all.iter().all(|it| it.len() <= MAX_TERMS_PICKED)
            && (is_two_way && is_echo
                || are_opposites
                    && (has_opposite || is_two_way && share_a_term(&claimed, &all[0]))))
        .then_some((yes, no))
    };
    (cluster.iter().flat_map(|it| &it.1.uses)).find_map(|(how, at)| match how {
        Use::Picks(picks) => picks.iter().find_map(tells).map(|(yes, no)| Evidence {
            yes,
            no,
            note: Some((*at, "it picks between the two here".into())),
        }),
        _ => None,
    })
}

fn named(
    world: &World,
    cluster: &[(Slot, &Facts)],
    claim: &Claim,
    others: &[String],
    is_two_way: bool,
) -> Option<Evidence> {
    let [word] = &claim.words[..] else {
        return None;
    };
    let all = Vec::from_iter(cluster.iter().flat_map(|it| &it.1.named));
    let says = |named: &Named, word: &String| {
        let mut names = named.atoms.iter().map(|it| words(&it.name(world)));
        names.any(|it| it.len() <= MAX_WORDS_NAMED && it.contains(word))
    };
    all.iter().filter(|it| !it.value).find_map(|no| {
        let is_counterpart =
            |it: &Named| it.by == no.by && (it.by == Known::Writer || it.at == no.at);
        let yes = Vec::from_iter(all.iter().filter(|it| it.value && is_counterpart(it)));
        let other =
            (others.iter()).find(|it| says(no, it) && !yes.iter().any(|yes| says(yes, it)))?;
        let names_both = yes.iter().any(|it| says(it, word)) && !says(no, word);
        (no.by == Known::Writer || is_two_way || names_both).then(|| Evidence {
            yes: word.clone(),
            no: other.clone(),
            note: Some((no.at, format!("the code says `{other}` where it is false"))),
        })
    })
}

/// `from_disk` passes `true` for `is_disk`, and `from_cache` passes `false`.
fn mirrored(world: &World, cluster: &[(Slot, &Facts)], claim: &Claim) -> Option<Evidence> {
    let writers = |value| {
        let all = cluster.iter().flat_map(|it| &it.1.named);
        let all = all.filter(move |it| it.by == Known::Writer && it.value == value);
        all.flat_map(|it| (it.atoms.iter()).map(|atom| (words(&atom.name(world)), it.at)))
    };
    let echoes = |it: &Vec<String>| {
        claim
            .words
            .iter()
            .all(|word| it.iter().any(|it| alike(it, word)))
    };
    let yes = Vec::from_iter(writers(true).map(|it| it.0).filter(echoes));
    writers(false).find_map(|(no, at)| {
        let mirrors = |yes: &&Vec<String>| yes.len() == no.len() && no.len() > 1;
        let mut differences = yes
            .iter()
            .filter(mirrors)
            .filter_map(|it| contrast(it, &no));
        differences.find_map(|[yes, no]| match (&yes[..], &no[..]) {
            ([yes], [no]) if claim.words.iter().any(|it| alike(it, yes)) => Some(Evidence {
                note: Some((at, format!("the code says `{no}` where it is false"))),
                yes: yes.clone(),
                no: no.clone(),
            }),
            _ => None,
        })
    })
}
