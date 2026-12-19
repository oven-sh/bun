use crate::calls::Edge;
use crate::flow::Origins;
use crate::ir::*;
use crate::pending::{End, FORMATS, Fault, Step, faults, is_tried};
use crate::{Config, FastMap, FastSet, Finding, Lint, Pass, World, first_ty};

/// An error of `pending-errors` says that the real failure is kept somewhere else, such as the
/// exception of an embedded interpreter. The code drops or replaces the error, and on some path
///
/// - calls one of `reentry-points` or raises another error with the state still pending, in the
///   function or up to five callers above it,
/// - returns `Ok`, or an ordinary value to foreign code or from `fmt`,
/// - clears the state although it could pass the error on, or
/// - writes the variant again without a look at the one that the error had.
///
/// Quiet when the path takes the state, stores the error, sets a flag, calls a function that is
/// chosen at run time or ends the process, and for calls that neither run outside code nor raise
/// an error. It does not see what takes the state more than three calls down.
pub const DROPPED: Lint = Lint {
    name: "pending_error_dropped",
    group: "errors",
    summary: "an error that stands for pending state is neither passed on nor handled",
};

/// What a function of `wrapper-from` returns gets to one of `wrapper-hidden-from`, directly or
/// through other functions, without a call of `wrapper-opened-by`. Outside code then holds a
/// value that is for the runtime only, in place of the error that is in it.
pub const ESCAPES: Lint = Lint {
    name: "error_wrapper_escapes",
    group: "errors",
    summary: "the runtime's wrapper of an error is shown to outside code",
};

/// An error of `pending-errors` ends the process: every path from it leads to `unwrap`, `expect`
/// or a panic, or a `fmt` makes `fmt::Error` of it under `format!`, `to_string`, `print!`,
/// `io::Write::write_fmt` or an unwrapped `write!`, which panic when their sink did not fail.
///
/// Quiet for values that `plain-tested-by` accepted, and after `ok`, where the panic is about a
/// value that is missing.
pub const PANICS: Lint = Lint {
    name: "pending_error_panics",
    group: "errors",
    summary: "an error that stands for pending state ends in a panic",
};

pub const LINTS: [Lint; 3] = [DROPPED, ESCAPES, PANICS];

pub struct PendingErrors<'a>(pub &'a Config);

impl Pass for PendingErrors<'_> {
    fn check(&mut self, world: &World, found: &mut Vec<Finding>) {
        for rule in &self.0.pending_errors {
            let faults = faults(world, rule, &self.0.reentry_points);
            let mut seen = FastSet::default();
            let each = faults.iter().filter_map(|it| finding(world, it));
            let each = each.chain(formatted(world, &faults));
            found.extend(each.filter(|it| seen.insert((it.lint, it.at.clone()))));
        }
    }
}

fn finding(world: &World, fault: &Fault) -> Option<Finding> {
    let note = |at, text: &str| (world.location(at), text.to_string());
    let call = match fault.callee.map_or("", |it| world.name(it)) {
        "" => "this call".into(),
        name => format!("`{name}`"),
    };
    let returns = |&it: &Span| note(it, "it gets here when this returns");
    let mut notes = vec![note(fault.at, "it comes from here")];
    notes.extend(fault.way.iter().map(returns));
    let mut last = |steps: &[Step]| {
        let calls = |it: &Step| note(it.at, &format!("this calls `{}`", world.path(it.callee)));
        notes.extend(steps.iter().map(calls));
        steps.last().map_or("", |it| world.name(it.callee))
    };
    let dropped = |then: &str| match fault.careless {
        Some(at) => (
            at,
            format!("another caller looks for a pending failure after this call, but here {then}"),
        ),
        None => (
            fault.at,
            format!("the error of {call} is dropped, and {then}"),
        ),
    };
    let (mut lint, mut help) = (
        DROPPED,
        "pass the error on, or take the failure and report it",
    );
    let (at, message) = match &fault.end {
        End::Runs(steps) => {
            last(steps);
            dropped("outside code can run with the failure pending")
        }
        End::Replaces(steps) => {
            last(steps);
            dropped("another error can be raised with the failure pending")
        }
        End::Returns(def) => {
            let name = world.name(*def);
            dropped(&format!(
                "`{name}` can return an ordinary value with the failure pending"
            ))
        }
        End::Clears(at) => (
            *at,
            format!("this clears the failure of {call} without a look at it"),
        ),
        End::Relabels(at) => (
            *at,
            format!("this names the pending failure, whichever error {call} returned"),
        ),
        End::Shows(steps) => {
            (lint, help) = (ESCAPES, "take the error out of the wrapper first");
            let to = last(steps);
            (
                steps.first()?.at,
                format!("the wrapper that {call} returns can get to `{to}`"),
            )
        }
        &End::Aborts(end) => {
            lint = PANICS;
            notes.push(note(end, "this panics"));
            (fault.at, format!("a failure of {call} ends in a panic"))
        }
        End::Hides => return None,
    };
    let at = world.location(at);
    notes.retain(|it| it.0 != at);
    Some(Finding {
        lint: lint.name,
        at,
        message,
        notes,
        help: help.into(),
    })
}

/// The call that formats the argument that the block makes, if it panics when that fails.
fn panics_after(world: &World, body: &Body, block: Block) -> Option<Span> {
    let path = |it: &Callee| it.named().map_or("", |it| world.path(it));
    let origins = Origins::new(world, body);
    let user = |of: &Place| {
        let is_it = |it: &Operand| it.place().is_some_and(|it| origins.copied_from(it) == *of);
        body.calls().find(|it| it.2.iter().any(is_it))
    };
    let mut call = body.calls().find(|it| it.0 == block)?;
    if path(call.1).starts_with(FORMATS) {
        while !path(call.1).starts_with("core::fmt::Arguments::new") {
            let next = *body.block(call.0).term.successors().first()?;
            call = body.calls().find(|it| it.0 == next && next > call.0)?;
        }
        call = user(call.3)?;
    }
    let is_unwrapped = || {
        Some(matches!(
            world.name(user(call.3)?.1.named()?),
            "unwrap" | "expect"
        ))
    };
    match path(call.1) {
        "alloc::fmt::format"
        | "alloc::string::ToString::to_string"
        | "std::io::stdio::_print"
        | "std::io::stdio::_eprint"
        | "core::io::write::Write::write_fmt"
        | "std::io::Write::write_fmt" => true,
        path => path.ends_with("::write_fmt") && is_unwrapped() == Some(true),
    }
    .then_some(body.block(call.0).span)
}

fn formatted(world: &World, faults: &[Fault]) -> Vec<Finding> {
    let writes = |def| {
        let error = || first_ty(world.as_adt(world.func(def)?.output)?.1.get(1..)?);
        error().is_some_and(|it| world.adt_path(it) == "core::fmt::Error")
    };
    let hides = |it: &&Fault| matches!(it.end, End::Hides) && writes(it.func);
    let mut queue: Vec<_> = faults
        .iter()
        .filter(hides)
        .map(|it| (it.func, it.at))
        .collect();
    let mut failing: FastMap<Def, Span> = queue.iter().copied().collect();
    let mut found = Vec::new();
    while let Some((callee, source)) = queue.pop() {
        for &(caller, edge) in world.calls().callers(callee) {
            let matters = edge == Edge::Callback || (edge == Edge::Direct && writes(caller));
            let Some(body) = world.body(caller).filter(|_| matters) else {
                continue;
            };
            let enters = |it| world.calls().entered(caller, it).contains(&(callee, edge));
            let mut calls = body.calls().filter(|it| enters(it.0));
            if edge == Edge::Direct {
                let returns = |block, dest: &Place| {
                    dest.as_local() == Some(RETURN) || is_tried(world, &body, block, dest)
                };
                if calls.any(|it| returns(it.0, it.3)) && failing.insert(caller, source).is_none() {
                    queue.push((caller, source));
                }
                continue;
            }
            let blocks = calls.map(|it| it.0);
            found.extend(blocks.filter_map(|it| panics_after(world, &body, it)).map(|at| Finding {
                lint: PANICS.name,
                at: world.location(at),
                message: "this panics when an argument fails to format, which a pending failure can cause".into(),
                notes: vec![(world.location(source), "a failure of this becomes `fmt::Error`".into())],
                help: "call a function that returns the real error".into(),
            }));
        }
    }
    found
}
