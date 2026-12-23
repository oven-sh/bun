use std::collections::{BTreeMap, VecDeque};
use std::iter::successors;

use crate::calls::{Edge, Instance, Step};
use crate::ir::*;
use crate::{Config, FastMap, FastSet, Finding, Lint, Pass, Patterns, World};

/// A function that must never have an effect, such as a signal handler that must not allocate,
/// gets to a call that has it, in any crate. The finding prints a shortest way there. If the way
/// leads through another function of the same rule, that one is reported. Allowing the lint on it
/// silences its callers too.
///
/// Needs `effects`. Follows calls that the types decide, drops, and callbacks that run during a
/// call, also those that a caller passes as a closure. Does not follow `dyn`, function pointers,
/// the release of an `Rc` or `Arc`, foreign code, debug-only code, or what only leads up to a call
/// that never returns, so silence does not prove that there is no way. Bounds and overflow checks
/// are no calls: `forbidden_reach` sees those, in one crate.
pub const LINT: Lint = Lint {
    name: "forbidden_effect",
    group: "custom",
    summary: "a function gets to an effect that is ruled out for it",
};

/// The effect of `reentry-points`, which needs no entry in `by`.
const REENTER: &str = "reenter";

#[derive(Default, Debug, PartialEq, serde::Deserialize)]
#[serde(try_from = "Written")]
pub struct Effects(Written);

#[derive(Default, Debug, PartialEq, serde::Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Written {
    /// For each effect, named as a verb, the functions that have it. After a `!`, a function that
    /// does not, whatever it calls.
    by: BTreeMap<String, Patterns>,
    never: Vec<Never>,
}

/// The functions `in` have none of the `effects`, up to the functions in `stops-at`.
#[derive(Debug, PartialEq, serde::Deserialize)]
#[serde(rename_all = "kebab-case", deny_unknown_fields)]
struct Never {
    #[serde(rename = "in")]
    within: Patterns,
    effects: Vec<String>,
    #[serde(default)]
    stops_at: Patterns,
}

#[derive(Debug, thiserror::Error)]
pub enum EffectsError {
    #[error("`effects.by` does not define `{effect}`")]
    Undefined { effect: String },
}

impl TryFrom<Written> for Effects {
    type Error = EffectsError;

    fn try_from(written: Written) -> Result<Self, EffectsError> {
        let mut named = written.never.iter().flat_map(|it| &it.effects);
        match named.find(|&it| it != REENTER && !written.by.contains_key(it)) {
            Some(it) => Err(EffectsError::Undefined { effect: it.clone() }),
            None => Ok(Effects(written)),
        }
    }
}

pub struct ForbiddenEffect<'a>(pub &'a Config);

impl Pass for ForbiddenEffect<'_> {
    fn check(&mut self, world: &World, found: &mut Vec<Finding>) {
        let Effects(Written { by, never }) = &self.0.effects;
        let mut spans = Spans {
            world,
            debug_only: &self.0.debug_only_code,
            known: FastMap::default(),
        };
        for rule in never {
            let mut roots = rule.within.find(world);
            let left_out = rule.within.negated().find(world);
            let is_fn = |it| matches!(world.def(it).kind, DefKind::Fn | DefKind::Method);
            roots.retain(|&it| is_fn(it) && !left_out.contains(&it));
            for effect in &rule.effects {
                let by = by.get(effect).unwrap_or(&self.0.reentry_points);
                let mut stops = rule.stops_at.find(world);
                stops.extend(by.negated().find(world));
                stops.extend(world.calls().counts());
                let ways = ways(&mut spans, &roots, &by.find(world), &stops);
                found.extend(ways.iter().map(|it| finding(world, effect, &it.0, it.1)));
            }
        }
    }
}

/// Where the blocks of a function end, without those that an optimized build leaves out.
struct Spans<'a> {
    world: &'a World,
    debug_only: &'a Patterns,
    known: FastMap<Def, Vec<Option<Span>>>,
}

impl Spans<'_> {
    fn of(&mut self, step: &Step) -> Option<Span> {
        let (world, debug_only) = (self.world, self.debug_only);
        let is_debug = |it: &str| it.starts_with("debug_assert") || debug_only.matches(it);
        let spans = self.known.entry(step.from).or_insert_with(|| {
            let blocks = world.body(step.from).into_iter().flat_map(|it| it.blocks);
            let spans: Vec<Span> = blocks.map(|it| it.span).collect();
            let is_macro = |it: &&Span| world.macros(**it).any(is_debug);
            let macros: Vec<&Span> = spans.iter().filter(is_macro).collect();
            // The arguments of a macro are not part of its expansion.
            let is_in =
                |it: &Span, of: &Span| it.file == of.file && of.lo <= it.lo && it.hi <= of.hi;
            let kept = |it: &Span| (!macros.iter().any(|of| is_in(it, of))).then_some(*it);
            spans.iter().map(kept).collect()
        });
        match spans.get(step.block as usize) {
            _ if debug_only.matches(world.path(step.to)) => None,
            Some(&span) => span,
            None => Some(world.def(step.from).span),
        }
    }
}

/// What a collection asks of its allocator depends on the method, which `by` names or not.
fn is_sure(world: &World, step: &Step) -> bool {
    let implements = || world.func(step.to).and_then(|it| it.implements);
    match step.edge {
        Edge::Direct | Edge::Drop => true,
        Edge::Callback => {
            implements().is_none_or(|it| !world.path(it).starts_with("core::alloc::Allocator::"))
        }
        Edge::Virtual | Edge::Value | Edge::Pointer | Edge::Hook => false,
    }
}

/// For each of `roots` that gets to one of `goals`, a shortest way and its last call.
fn ways(
    spans: &mut Spans<'_>,
    roots: &FastSet<Def>,
    goals: &FastSet<Def>,
    stops: &FastSet<Def>,
) -> Vec<(Vec<Def>, Span)> {
    let (world, calls) = (spans.world, spans.world.calls());
    let instances = roots.iter().flat_map(|&it| calls.instances(it));
    let mut ahead: Vec<Instance> = instances.copied().collect();
    let mut callers: FastMap<Instance, Vec<Instance>> =
        ahead.iter().map(|&it| (it, Vec::new())).collect();
    let mut last = BTreeMap::new();
    while let Some(from) = ahead.pop() {
        for (step, to) in calls.steps(from) {
            // What a caller passes as a pointer is a step of that caller too.
            if step.is_doomed || step.is_passed_in || stops.contains(&step.to) {
                continue;
            }
            let Some(at) = is_sure(world, &step).then(|| spans.of(&step)).flatten() else {
                continue;
            };
            if goals.contains(&step.to) {
                last.entry(from).or_insert((step.to, at));
            } else {
                let known = callers.entry(to).or_insert_with(|| {
                    ahead.push(to);
                    Vec::new()
                });
                known.push(from);
            }
        }
    }
    let mut next: FastMap<Instance, Option<Instance>> = last.keys().map(|&it| (it, None)).collect();
    let mut back: VecDeque<Instance> = last.keys().copied().collect();
    let (mut found, mut reported) = (Vec::new(), FastSet::default());
    while let Some(to) = back.pop_front() {
        if !roots.contains(&calls.def_of(to)) {
            for &from in &callers[&to] {
                next.entry(from).or_insert_with(|| {
                    back.push_back(from);
                    Some(to)
                });
            }
        } else if reported.insert(calls.def_of(to)) {
            let way: Vec<Instance> = successors(Some(to), |it| next[it]).collect();
            let (goal, at) = last[&way[way.len() - 1]];
            let way = way.into_iter().map(|it| calls.def_of(it));
            found.push((way.chain([goal]).collect(), at));
        }
    }
    found
}

fn finding(world: &World, effect: &str, way: &[Def], last: Span) -> Finding {
    Finding {
        lint: LINT.name,
        at: world.location(world.def(way[0]).span),
        message: format!(
            "this function must never {effect}, and it can: {}",
            world.show_path(way)
        ),
        notes: vec![(world.location(last), "the last call on that way".into())],
        help: format!(
            "break the way, or add to `stops-at` the function on it that is known not to {effect} here"
        ),
    }
}

#[test]
fn a_rule_names_effects_that_are_defined() {
    let read = |text| toml::from_str::<Effects>(text);
    assert!(read("[[never]]\nin = 'f'\neffects = ['reenter']").is_ok());
    assert!(read("by.lock = 'g'\n[[never]]\nin = 'f'\neffects = ['lock']").is_ok());
    assert!(read("by.lock = 'g'\n[[never]]\nin = 'f'\neffects = ['lok']").is_err());
}
