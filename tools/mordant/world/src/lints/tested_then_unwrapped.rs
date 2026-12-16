use std::collections::BTreeMap;

use crate::ir::*;
use crate::tested::Flow;
use crate::{FastSet, Finding, Lint, Location, Pass, World};

/// An `unwrap` or `expect` of what the function has already tested on every way to it: `is_some`
/// or a `match` on the value, the variant that an accessor reads, `is_empty` before `last`,
/// `first` or `pop`, a range before `try_from`. Only the order of the lines ties the two
/// together, so an edit between them compiles and panics.
///
/// Stays quiet when a write or a call can change the value in between, when another build skips
/// the test (`debug_assert!`, `cfg`, a constant condition), and in macros.
pub const LINT: Lint = Lint {
    name: "tested_then_unwrapped",
    group: "checks",
    summary: "an unwrap of a value that the function has already tested",
};

struct Tested {
    method: String,
    test: Location,
}

#[derive(Default)]
pub struct TestedThenUnwrapped {
    /// `None` if a target gets to the call without the test.
    unwraps: BTreeMap<Location, Option<Tested>>,
}

impl Pass for TestedThenUnwrapped {
    fn check(&mut self, world: &World, _found: &mut Vec<Finding>) {
        let gated = world.gated_macros();
        let seen = world.each_body(|func, body| {
            let mut unwraps = Vec::new();
            for (block, data) in body.each_block() {
                if let Term::Call { callee, args, .. } = &data.term
                    && let (Some(def), [value, ..]) = (callee.named(), &args[..])
                    && let Some((of, "unwrap" | "expect")) = world.path(def).rsplit_once("::")
                    && matches!(of, "core::option::Option" | "core::result::Result")
                    && data.span.expn == Expn::default()
                    && !(world.def(func.def).flags).has(DefFlags::INCLUDED | DefFlags::DERIVED)
                {
                    unwraps.push(((block, value), def, data.span));
                }
            }
            if unwraps.is_empty() {
                return Vec::new();
            }
            let flow = Flow::new(world, body);
            let tests = flow.tests_of(&Vec::from_iter(unwraps.iter().map(|it| it.0)));
            Vec::from_iter(unwraps.iter().zip(tests).map(|(&(_, def, at), test)| {
                let holds =
                    |&test: &Span| is_in_every_build(world, &gated, func, &flow, test.lo, at.lo);
                let tested = test.filter(holds).map(|test| Tested {
                    method: world.name(def).to_string(),
                    test: world.location(test),
                });
                (at, tested)
            }))
        });
        for (span, tested) in seen.into_iter().flatten() {
            let holds = tested.is_some();
            let known = self.unwraps.entry(world.location(span)).or_insert(tested);
            known.take_if(|_| !holds);
        }
    }

    fn finish(&mut self, found: &mut Vec<Finding>) {
        for (at, tested) in &self.unwraps {
            if let Some(tested) = tested {
                found.push(Finding {
                    lint: LINT.name,
                    at: at.clone(),
                    message: format!(
                        "this `{}` cannot fail, and only a test further up says so",
                        tested.method
                    ),
                    notes: vec![(tested.test.clone(), "tested here".into())],
                    help: "take the value out where it is tested, as with `if let` or `let else`"
                        .into(),
                });
            }
        }
    }
}

/// Whether every build runs the test on the way to the call, and nothing that this one lacks.
fn is_in_every_build(
    world: &World,
    gated: &FastSet<Sym>,
    func: &Func,
    flow: &Flow<'_>,
    test: u32,
    at: u32,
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
        call.at.contains(test) && !call.at.contains(at) && !always_tests
            || call.at.is_within(test + 1, at) && is_cut(call)
    };
    let inside = |it: &&Gated| it.at.is_within(func.span.lo, func.span.hi);
    !flow.conditions.iter().any(governs)
        && !calls().any(hides)
        && (syntax.gated.iter().filter(inside))
            .all(|it| it.at.hi <= test || it.what != GatedCode::Tokens && it.at.contains(at))
}
