use std::collections::{BTreeMap, BTreeSet};

use crate::ir::*;
use crate::tested::{Demand, Flow, Use};
use crate::{FastMap, FastSet, Finding, Lint, Location, Pass, World};

/// An `unwrap` or `expect` of what the function has already tested on every way to it: `is_some`
/// or a `match` on the value, the variant that an accessor reads, `is_empty` before `last`,
/// `first` or `pop`, a range before `try_from`. Also an `unreachable!` for the variants that such
/// a test has ruled out. Only the order of the lines ties the two together, so an edit between
/// them compiles and panics.
///
/// Stays quiet when a write or a call can change the value in between, when another build skips
/// the test (`debug_assert!`, `cfg`, a constant condition), and in macros.
pub const LINT: Lint = Lint {
    name: "tested_then_unwrapped",
    group: "checks",
    summary: "an unwrap of a value that the function has already tested",
};

/// An index or a slice with a fixed bound, after a test that the list is long enough: `len`,
/// `is_empty`, `starts_with`, `ends_with` or a function that checks as much. A slice pattern,
/// `first`, `split_last`, `strip_prefix` or `split_at_checked` does both at once, so that the
/// bound cannot drift from the test.
///
/// One finding for each test. Stays quiet as `tested_then_unwrapped` does, and after an `assert!`.
pub const INDEXED: Lint = Lint {
    name: "tested_then_indexed",
    group: "checks",
    summary: "an index into a list whose length the function has already tested",
};

/// A call of a function that panics unless its argument passes a test, after that test: `is_text`
/// and then `as_text`, a tag and then its accessor. The check can be a `debug_assert!`, in which
/// case a caller that forgets the test gets garbage in a release build.
///
/// Also fires where the workspace has a function that makes the same test and then the same call.
///
/// Stays quiet as `tested_then_unwrapped` does, in the methods of the same type, one of which has
/// to join the two, and where the test takes nothing out: the function does more than read its
/// one parameter, the test is not about a tag, and nothing turns its yes into a value.
pub const ASSERTED: Lint = Lint {
    name: "tested_then_asserted",
    group: "checks",
    summary: "a call that asserts what the caller has already tested",
};

pub const LINTS: &[Lint] = &[LINT, INDEXED, ASSERTED];

enum What {
    Unwrap(String),
    Arm,
    Index,
    Call(String, Location),
    /// The function that is called, and the one that tests first.
    Guarded(String, Location),
}

struct Tested {
    what: What,
    test: Location,
}

#[derive(Default)]
pub struct TestedThenUnwrapped {
    /// `None` if a target or a block gets to the use without the test.
    uses: BTreeMap<(Location, &'static str), Option<Tested>>,
}

#[derive(Default)]
struct Functions {
    demands: FastMap<Def, Vec<Demand>>,
    guards: FastMap<Def, Vec<Demand>>,
}

fn uses<'a>(
    world: &World,
    func: &Func,
    flow: &Flow<'a>,
    known: &'a Functions,
) -> Vec<((Block, Use<'a>), Span, What)> {
    let owner = |it: Def| Some(world.as_adt(world.func(world.root(it))?.self_ty?)?.0);
    let mut uses = Vec::new();
    for (block, data) in flow.body.each_block() {
        let is_written = data.span.expn == Expn::default();
        match &data.term {
            Term::Switch { .. } if flow.doomed[block as usize].is_none() => {
                let ways = data.term.successors();
                let panics = (flow.fatal(block)).filter_map(|n| flow.doomed[ways[n] as usize]);
                let is_arm =
                    |it: &Span| matches!(world.macros(*it).last(), Some("unreachable" | "panic"));
                uses.extend(
                    panics
                        .filter(is_arm)
                        .map(|at| ((block, Use::Match), at, What::Arm)),
                );
            }
            Term::Assert { .. } if is_written => {
                uses.push(((block, Use::Index), data.span, What::Index));
            }
            Term::Call { callee, .. } if is_written => {
                let name = || callee.named().map_or("", |it| world.name(it)).to_string();
                let of_workspace = callee.resolved().filter(|&it| world.is_member(it));
                if let Some(value) = flow.unwrapped(block) {
                    uses.push(((block, Use::Unwrap(value)), data.span, What::Unwrap(name())));
                } else if let Some(def) = of_workspace {
                    let is_own = owner(def).is_some_and(|it| owner(func.def) == Some(it));
                    let of = |it: &'a FastMap<_, Vec<_>>| it.get(&def).filter(|_| !is_own);
                    let is_this = |it: &&Demand| it.at == world.def(func.def).span;
                    let guards = of(&known.guards).into_iter().flatten();
                    let (this, others): (Vec<_>, Vec<_>) = guards.partition(is_this);
                    for it in others {
                        let what = What::Guarded(name(), world.location(it.at));
                        uses.push(((block, Use::Call(it)), data.span, what));
                    }
                    let demands = of(&known.demands).filter(|_| this.is_empty());
                    for it in demands.into_iter().flatten() {
                        let what = What::Call(name(), world.location(it.at));
                        uses.push(((block, Use::Call(it)), data.span, what));
                    }
                } else {
                    uses.push(((block, Use::Index), data.span, What::Index));
                }
            }
            _ => {}
        }
    }
    uses
}

impl What {
    fn lint(&self) -> &'static str {
        match self {
            What::Unwrap(_) | What::Arm => LINT.name,
            What::Index => INDEXED.name,
            What::Call(..) | What::Guarded(..) => ASSERTED.name,
        }
    }
}

impl Pass for TestedThenUnwrapped {
    fn check(&mut self, world: &World, _found: &mut Vec<Finding>) {
        let mut known = Functions::default();
        let parsed = world.each_body(|_, body| Flow::new(world, body).parses());
        let parsed = FastSet::from_iter(parsed.into_iter().flatten());
        for (def, demands, guard) in world.each_body(|func, body| {
            let flow = Flow::new(world, body);
            let mut demands = flow.demands();
            demands.retain(|it| {
                flow.is_accessor() || it.question().is_none_or(|it| parsed.contains(&it))
            });
            (func.def, demands, flow.guards(world.def(func.def).span))
        }) {
            known
                .demands
                .extend((!demands.is_empty()).then_some((def, demands)));
            if let Some((guarded, demand)) = guard {
                known.guards.entry(guarded).or_default().push(demand);
            }
        }
        let gated = world.gated_macros();
        let seen = world.each_body(|func, body| {
            if (world.def(func.def).flags).has(DefFlags::INCLUDED | DefFlags::DERIVED) {
                return Vec::new();
            }
            let flow = Flow::new(world, body);
            let (mut asked, mut rest) = (Vec::new(), Vec::new());
            for (it, at, what) in uses(world, func, &flow, &known) {
                rest.push((at, what));
                asked.push(it);
            }
            let mut tested = BTreeMap::new();
            let tests = flow.tests_of(&asked, None);
            for (((at, what), it), test) in rest.into_iter().zip(asked.chunks(1)).zip(tests) {
                let block = it.first().map_or(0, |it| it.0);
                let until = |test: Span, end| {
                    is_in_every_build(world, &gated, func, &flow, test.lo, at.lo, end)
                };
                let holds = |&test: &Span| {
                    body.block(block).span.expn == Expn::default()
                        && (what.lint() == LINT.name || !is_asserted(world, test))
                        && until(test, at.hi)
                        && (until(test, func.span.hi)
                            || flow.tests_of(it, Some(at.hi)) == [Some(test)])
                };
                let known = tested.entry((at, what.lint(), block)).or_insert(None);
                if let (None, Some(test)) = (&known, test.filter(holds)) {
                    let test = world.location(test);
                    *known = Some(Tested { what, test });
                }
            }
            Vec::from_iter(tested)
        });
        for ((span, lint, _), tested) in seen.into_iter().flatten() {
            let holds = tested.is_some();
            let key = (world.location(span), lint);
            self.uses.entry(key).or_insert(tested).take_if(|_| !holds);
        }
    }

    fn finish(&mut self, found: &mut Vec<Finding>) {
        let mut lengths = BTreeSet::new();
        for ((at, lint), tested) in &self.uses {
            let Some(Tested { what, test }) = tested else {
                continue;
            };
            let mut notes = vec![(test.clone(), "tested here".to_string())];
            let take_out = "take the value out where it is tested, as with `if let` or `let else`";
            let (message, help) = match what {
                What::Unwrap(method) => (format!("this `{method}` cannot fail"), take_out),
                What::Arm => ("this cannot be reached".into(), take_out),
                What::Index if !lengths.insert(test) => continue,
                What::Index => (
                    "this index cannot be out of bounds".into(),
                    "take the items out where the length is tested, as with a slice pattern",
                ),
                What::Call(name, check) => {
                    notes.push((check.clone(), "checked again here".into()));
                    (
                        format!("the check in `{name}` cannot fail"),
                        "call a function that returns an `Option` or an enum, and match on it",
                    )
                }
                What::Guarded(name, guard) => {
                    notes.push((guard.clone(), "this does both".into()));
                    (
                        format!("`{name}` gets what it expects"),
                        "call the function that tests first, and match on its result",
                    )
                }
            };
            found.push(Finding {
                lint,
                at: at.clone(),
                message: format!("{message}, and only a test further up says so"),
                notes,
                help: help.into(),
            });
        }
    }
}

fn is_asserted(world: &World, test: Span) -> bool {
    let asserts = |it: &MacroCall| it.at.contains(test.lo) && world.str(it.name) == "assert";
    (world.syntax(test.file)).is_some_and(|it| it.macro_calls.iter().any(asserts))
}

/// Whether every build runs the test on the way to the use, and nothing that this one lacks.
/// What starts at `end` or later is not on the way.
fn is_in_every_build(
    world: &World,
    gated: &FastSet<Sym>,
    func: &Func,
    flow: &Flow<'_>,
    test: u32,
    at: u32,
    end: u32,
) -> bool {
    let Some(syntax) = world.syntax(func.span.file) else {
        return false;
    };
    let whole = world
        .func(world.root(func.def))
        .map_or(func.span, |it| it.span);
    let around = |it: Span| it.is_within(whole.lo, whole.hi) || it.contains(whole.lo);
    let calls = || syntax.macro_calls.iter().filter(|it| around(it.at));
    let governs = |constant: &Span| {
        let by_branch = |it: &Branch| {
            constant.is_within(it.condition.lo, it.condition.hi)
                && it.decides.contains(test)
                && !it.decides.contains(at)
        };
        let by_macro =
            |it: &MacroCall| it.at.lo < constant.lo && constant.lo <= test && it.at.contains(test);
        syntax.branches.iter().any(by_branch) || calls().any(by_macro)
    };
    let is_cut = |call: &MacroCall| {
        let blocks = flow.body.blocks.iter();
        let mut spans = blocks.flat_map(|it| it.stmts.iter().map(|it| it.span).chain([it.span]));
        let mut names = flow.body.locals.iter().filter_map(|it| it.name);
        names.any(|it| call.given.contains(&it))
            && (gated.contains(&call.name) || !spans.any(|it| call.at.contains(it.lo)))
    };
    let hides = |call: &MacroCall| {
        let always_tests = matches!(world.str(call.name), "matches" | "assert");
        let varies = gated.contains(&call.name) && call.at.is_within(whole.lo, whole.hi);
        call.at.contains(test) && (varies || !call.at.contains(at) && !always_tests)
            || (test + 1..end).contains(&call.at.lo) && is_cut(call)
    };
    let inside = |it: &&Gated| it.at.is_within(func.span.lo, func.span.hi) && it.at.lo < end;
    !flow.conditions.iter().any(governs)
        && !calls().any(hides)
        && (syntax.gated.iter().filter(inside))
            .all(|it| it.at.hi <= test || it.what != GatedCode::Tokens && it.at.contains(at))
}
