//! Values that live side by side and can be written in more combinations than ever occur.

use std::collections::BTreeMap;

use crate::states::{Group, Groups, Kind, Member, Pair, Set, Shape, classes};
use crate::{Config, Finding, Lint, Location, Pass, World};

/// Flags `bool` fields, parameters or items of a returned tuple of which some combination
/// never occurs: never both true, one only true while another is, always equal, always
/// opposite. They hold one state, and an enum with a variant for each combination that does
/// occur cannot hold the others.
///
/// Unrelated options line up by chance, so it takes a sign that the two belong together:
/// - both names say what the thing is (`is_`);
/// - both are switched after the build, and named as stages (`started`, `has_ended`);
/// - among at most five bools, one decides the other, code computes them together, they are
///   stages that exclude each other, or both are switched and one is tested before the other.
pub const BOOL_CLUSTER: Lint = Lint {
    name: "bool_cluster",
    group: "state",
    summary: "bools of which some combination never occurs",
};

/// Flags a `bool` that is always `is_some()` or `is_none()` of an `Option` beside it. Among
/// more than five bools, only if code computes or tests them together.
pub const BOOL_BESIDE_OPTION: Lint = Lint {
    name: "bool_beside_option",
    group: "state",
    summary: "bool that repeats whether an Option beside it is Some",
};

/// Flags `Option`s that are never `Some` together, or always. The first are the variants of
/// an enum and the second are one `Option` of a struct.
///
/// Silent among more than five `Option`s. Two that can both be `None` only count if code
/// decides them together, or if nothing else is beside them.
pub const OPTIONS_AS_ENUM: Lint = Lint {
    name: "options_as_enum",
    group: "state",
    summary: "Options that are never Some together, or always",
};

/// Flags a value that the variant of an enum beside it decides. It is a stored copy of what a
/// method of the enum can answer, and nothing rejects a pair that disagrees.
///
/// Silent on two values of the same enum, such as an opening and a closing token.
pub const DERIVED_FIELD: Lint = Lint {
    name: "derived_field",
    group: "state",
    summary: "a value that an enum beside it decides",
};

/// Flags a value that only means something in some states of a flag beside it: in the others
/// it is always a placeholder (`None`, `false`, zero, null, empty, a default), and nothing
/// reads it there. The variant that it belongs to should carry it.
///
/// An `Option` needs no proof from the reads if it is `Some` for exactly those variants of an
/// enum, or if code decides it together with a `bool` among at most eight values. Silent on a
/// value that more than three variants share.
pub const FIELD_VALID_ONLY_WHEN: Lint = Lint {
    name: "field_valid_only_when",
    group: "state",
    summary: "a value that only means something in some states of a flag beside it",
};

pub const LINTS: &[Lint] = &[
    BOOL_CLUSTER,
    BOOL_BESIDE_OPTION,
    OPTIONS_AS_ENUM,
    DERIVED_FIELD,
    FIELD_VALID_ONLY_WHEN,
];

const FEW_OF_A_KIND: usize = 5;
const FEW_MEMBERS: usize = 8;
const FEW_VARIANTS: u32 = 3;
/// Class 0 alone, class 1 alone, or either.
const OFF: Set = 1;
const ON: Set = 2;
const ANY: Set = 3;

pub struct ImpossibleState<'a> {
    pub config: &'a Config,
    pub groups: Groups,
}

impl Pass for ImpossibleState<'_> {
    fn check(&mut self, world: &World, _found: &mut Vec<Finding>) {
        let config = self.config;
        (self.groups).add(world, &config.cell_types, &config.column_types);
    }

    fn finish(&mut self, found: &mut Vec<Finding>) {
        for group in self.groups.iter() {
            let mut explained = Vec::new();
            for (&(a, b), pair) in &group.pairs {
                if is_news(&explained, a, b)
                    && let Some(finding) = decided(group, a, b, pair)
                {
                    explained.push((a, b));
                    found.push(finding);
                }
            }
            payloads(group, &mut explained, found);
            clusters(group, &BOOL_CLUSTER, &Shape::Bool, &explained, found);
            clusters(group, &OPTIONS_AS_ENUM, &Shape::Option, &explained, found);
        }
    }
}

/// One finding is enough for `b`, and for the pair.
fn is_news(explained: &[(usize, usize)], a: usize, b: usize) -> bool {
    !explained.iter().any(|it| it.1 == b) && !explained.contains(&(b, a))
}

fn count(group: &Group, shape: &Shape) -> usize {
    group.members.iter().filter(|it| it.shape == *shape).count()
}

fn starts_with(member: &Member, words: &[&str]) -> bool {
    let first = member.name.trim_matches('_').split_once('_');
    first.is_some_and(|it| words.contains(&it.0))
}

fn names_a_kind(member: &Member) -> bool {
    starts_with(member, &["is", "are", "was", "were"])
}

fn names_a_stage(member: &Member) -> bool {
    let name = &member.name;
    let ends_like_one = name.ends_with("ed") || name.ends_with("ing") || name.ends_with("done");
    ends_like_one
        || names_a_kind(member)
        || starts_with(member, &["has", "have", "had", "did", "too"])
}

fn show(group: &Group, member: &Member) -> String {
    match group.kind {
        Kind::Returns => format!("item {}", member.name),
        Kind::Fields | Kind::Params => format!("`{}`", member.name),
    }
}

fn owner(group: &Group) -> String {
    match group.kind {
        Kind::Fields => format!("of `{}`", group.name),
        Kind::Params => format!("in every call of `{}`", group.name),
        Kind::Returns => format!("of what `{}` returns", group.name),
    }
}

fn list(items: impl Iterator<Item = String>, last: &str) -> String {
    let items: Vec<String> = items.collect();
    match items.split_last() {
        Some((end, start @ [_, ..])) => format!("{} {last} {end}", start.join(", ")),
        _ => items.concat(),
    }
}

fn show_classes(member: &Member, set: Set) -> String {
    let name = |class: u32| format!("`{}`", member.classes[class as usize].name);
    list(classes(set).map(name), "or")
}

fn set_here(group: &Group, member: &Member) -> Option<(Location, String)> {
    let class = member
        .classes
        .get(1)
        .filter(|_| !matches!(member.shape, Shape::Enum(..)))?;
    let note = format!("{} can be `{}` from here", show(group, member), class.name);
    Some((class.set_at.clone()?, note))
}

/// `a` decides what `b` is.
fn decided(group: &Group, a: usize, b: usize, pair: &Pair) -> Option<Finding> {
    let (flag, copy) = (&group.members[a], &group.members[b]);
    pair.is_decided().then_some(())?;
    // In a table whose rows differ everywhere, every column decides every other.
    let is_row = || {
        let also_decides = |it: &(&(usize, usize), &Pair)| it.0.1 == b && it.1.is_decided();
        group.pairs.iter().filter(also_decides).count() > 1
    };
    let (of, name, owner) = (show(group, flag), show(group, copy), owner(group));
    let (lint, message, help) = match (&flag.shape, &copy.shape) {
        (Shape::Option, Shape::Bool) => {
            let are_few = count(group, &Shape::Bool) <= FEW_OF_A_KIND;
            (are_few || pair.is_linked || pair.is_tested).then_some(())?;
            let is_some = pair.where_beside(|it| it == ON) == ON;
            let test = if is_some { "is_some" } else { "is_none" };
            (
                BOOL_BESIDE_OPTION,
                format!("{name} {owner} is always `{test}()` of {of}"),
                format!("delete {name} and call `{test}()` where it was read"),
            )
        }
        (Shape::Enum(ty, true), Shape::Bool) => {
            let when = show_classes(flag, pair.where_beside(|it| it == ON));
            (
                DERIVED_FIELD,
                format!("{name} {owner} is true exactly when {of} is {when}"),
                format!("delete {name} and ask `{ty}`"),
            )
        }
        (Shape::Enum(ty, true), Shape::Enum(other, _)) if ty != other && !is_row() => (
            DERIVED_FIELD,
            format!("{name} {owner} always has the same variant for a given {of}"),
            format!("delete {name} and ask `{ty}`"),
        ),
        _ => return None,
    };
    Some(Finding {
        lint: lint.name,
        at: copy.at.clone(),
        message,
        notes: set_here(group, copy).into_iter().collect(),
        help,
    })
}

/// The classes of `a` that `b` belongs to, and whether the reads show it.
fn belongs(group: &Group, a: usize, b: usize, pair: &Pair) -> Option<(Set, bool)> {
    let (flag, data) = (&group.members[a], &group.members[b]);
    let (blank, used) = (
        pair.where_beside(|it| it == OFF),
        pair.where_beside(|it| it != OFF),
    );
    (blank != 0 && used != 0 && !matches!(data.shape, Shape::Enum(..))).then_some(())?;
    let is_guarded = pair.is_tested && pair.read_in != 0 && pair.read_in & blank == 0;
    let is_plain = data.shape == Shape::Option
        && match flag.shape {
            Shape::Bool => pair.is_linked && group.members.len() <= FEW_MEMBERS,
            Shape::Enum(_, true) => pair.where_beside(|it| it == ANY) == 0,
            _ => false,
        };
    (used.count_ones() <= FEW_VARIANTS && (is_guarded || is_plain)).then_some((used, is_guarded))
}

fn payloads(group: &Group, explained: &mut Vec<(usize, usize)>, found: &mut Vec<Finding>) {
    let mut cases: BTreeMap<(usize, Set, bool), Vec<&Member>> = BTreeMap::new();
    for (&(a, b), pair) in &group.pairs {
        if is_news(explained, a, b)
            && let Some((used, is_guarded)) = belongs(group, a, b, pair)
        {
            explained.push((a, b));
            cases
                .entry((a, used, is_guarded))
                .or_default()
                .push(&group.members[b]);
        }
    }
    for ((a, used, is_guarded), data) in cases {
        let flag = &group.members[a];
        let (of, names) = (
            show(group, flag),
            list(data.iter().map(|it| show(group, it)), "and"),
        );
        let placeholder = match data[..] {
            [it] if it.shape == Shape::Data => "is a placeholder".to_string(),
            [it] => format!("is {}", show_classes(it, OFF)),
            _ => "are placeholders".to_string(),
        };
        let note = |it: &&Member| match it.read_at.clone().filter(|_| is_guarded) {
            Some(at) => Some((at, format!("one of the reads of {}", show(group, it)))),
            None => set_here(group, it),
        };
        found.push(Finding {
            lint: FIELD_VALID_ONLY_WHEN.name,
            at: data[0].at.clone(),
            message: format!(
                "{names} {} {placeholder} unless {of} is {}{}",
                owner(group),
                show_classes(flag, used),
                if is_guarded {
                    ", and only read then"
                } else {
                    ""
                },
            ),
            notes: data.iter().filter_map(note).collect(),
            help: format!("make {of} an enum that carries {names} in that case"),
        });
    }
}

fn clusters(
    group: &Group,
    lint: &Lint,
    shape: &Shape,
    explained: &[(usize, usize)],
    found: &mut Vec<Finding>,
) {
    let is_of_shape = |it: usize| group.members[it].shape == *shape;
    let (mut links, mut facts) = (Vec::new(), Vec::new());
    for (&(a, b), pair) in group.pairs.iter().filter(|it| it.0.0 < it.0.1) {
        if is_of_shape(a)
            && is_of_shape(b)
            && !explained.contains(&(a, b))
            && !explained.contains(&(b, a))
            && belong_together(group, a, b, pair)
            && let Some(fact) = fact(group, a, b, pair)
        {
            links.push((a, b));
            facts.push(fact);
        }
    }
    for cluster in Group::clusters(&links) {
        let members = || cluster.iter().map(|&it| &group.members[it]);
        let facts = (links.iter().zip(&facts)).filter(|it| cluster.contains(&it.0.0));
        let facts: Vec<&str> = facts.map(|it| &**it.1).collect();
        let states = states(group, &cluster);
        let names = list(members().map(|it| show(group, it)), "and");
        found.push(Finding {
            lint: lint.name,
            at: group.members[cluster[0]].at.clone(),
            message: format!(
                "{names} {} hold one state: {}",
                owner(group),
                facts.join(", ")
            ),
            notes: members().filter_map(|it| set_here(group, it)).collect(),
            help: match states {
                Some(states) => format!("replace them with an enum of the {states}"),
                None => "replace them with an enum of the combinations that occur".to_string(),
            },
        });
    }
}

fn belong_together(group: &Group, a: usize, b: usize, pair: &Pair) -> bool {
    let (first, second) = (&group.members[a], &group.members[b]);
    let of_a_kind = count(group, &first.shape);
    let is_close = pair.is_linked || pair.rows().all(|it| it.1 != ANY);
    match first.shape {
        Shape::Bool => {
            let is_tested = [(a, b), (b, a)].iter().any(|it| group.pairs[it].is_tested);
            let both = |test: fn(&Member) -> bool| test(first) && test(second);
            let are_few = of_a_kind <= FEW_OF_A_KIND;
            let are_exclusive = pair.where_beside(|it| it & ON != 0) == OFF;
            both(names_a_kind)
                || are_few && (is_close || are_exclusive && both(names_a_stage))
                || both(|it| it.is_switched) && (both(names_a_stage) || are_few && is_tested)
        }
        _ => of_a_kind <= FEW_OF_A_KIND && (is_close || of_a_kind == group.members.len()),
    }
}

/// What holds between two values of two classes each.
fn fact(group: &Group, a: usize, b: usize, pair: &Pair) -> Option<String> {
    let (first, second) = (&group.members[a], &group.members[b]);
    let (x, y, on) = (
        show(group, first),
        show(group, second),
        show_classes(first, ON),
    );
    let rows: Vec<Set> = pair.rows().map(|it| it.1).collect();
    Some(match (&rows[..], &first.shape) {
        ([ANY, OFF], _) => format!("{x} and {y} are never both {on}"),
        ([OFF, ON], _) => format!("{x} and {y} are always {on} together"),
        ([ON, OFF], _) => format!("exactly one of {x} and {y} is {on}"),
        ([ON, ANY], Shape::Bool) => format!("{x} or {y} is always {on}"),
        ([OFF, ANY], Shape::Bool) => format!("{y} is only {on} while {x} is"),
        ([ANY, ON], Shape::Bool) => format!("{x} is only {on} while {y} is"),
        _ => return None,
    })
}

/// The combinations that no pair rules out, if they are few enough to list.
fn states(group: &Group, cluster: &[usize]) -> Option<String> {
    let class = |state: u32, n: usize| state >> n & 1;
    let occurs = |state: &u32| {
        cluster.iter().enumerate().all(|(x, &a)| {
            cluster.iter().enumerate().skip(x + 1).all(|(y, &b)| {
                let mut rows = group.pairs.get(&(a, b)).into_iter().flat_map(Pair::rows);
                rows.any(|it| it.0 == class(*state, x) && it.1 >> class(*state, y) & 1 == 1)
            })
        })
    };
    let all = 1u32
        .checked_shl(cluster.len() as u32)
        .filter(|&it| it <= 4096)?;
    let name = |state: u32| {
        let set = (0..cluster.len()).filter(|&it| class(state, it) == 1);
        let set: Vec<String> = set
            .map(|it| show(group, &group.members[cluster[it]]))
            .collect();
        if set.is_empty() {
            "none".to_string()
        } else {
            set.join(" + ")
        }
    };
    let states: Vec<String> = (0..all).filter(occurs).map(name).collect();
    let text = format!(
        "{} of {all} combinations that occur: {}",
        states.len(),
        states.join(", ")
    );
    (states.len() <= FEW_MEMBERS).then_some(text)
}
