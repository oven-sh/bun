use crate::ir::*;
use crate::owners::graph::{Link, read, value};
use crate::owners::known::Role;
use crate::owners::walk::{Paths, Token};
use crate::owners::{Linked, Owners};
use crate::{Finding, Lint};

/// One end of a promise is let go. A call can return a new promise and the caller never looks at
/// it, so a failure has no one to go to. Or a `?` leaves a loop that settles the promises of a
/// collection that the function owns, so whoever waits for the rest does so for ever.
///
/// Needs `promise-fns` or `settle-fns`. Quiet for a promise that is given to `promise-handled-fns`
/// or to other code of the workspace, and for a collection behind a pointer.
pub const LINT: Lint = Lint {
    name: "promise_abandoned",
    group: "errors",
    summary: "a promise is dropped without being looked at, or without being settled",
};

pub fn check(owners: &Owners<'_>, found: &mut Vec<Finding>) {
    let world = owners.world;
    found.extend(owners.each_root(|body, linked| {
        let finding = |(at, other), message: &str, note: &str, help: &str| Finding {
            lint: LINT.name,
            at: world.location(at),
            message: message.into(),
            notes: vec![(world.location(other), note.into())],
            help: help.into(),
        };
        let unread = unread(owners, body, linked).map(|it| {
            let message =
                "this call can return a new promise, and this function does not look at it";
            let help = "return it, chain to it or mark it as handled";
            finding(it, message, "this function makes it", help)
        });
        let left = left_loops(owners, body, linked).into_iter().map(|it| {
            let message = "this exit drops the promises that the loop has not got to";
            let help = "keep the first error and finish the loop";
            finding(it, message, "this call can settle one", help)
        });
        unread.chain(left).collect()
    }));
}

fn unread(
    owners: &Owners<'_>,
    body: &Body,
    linked: &Linked<'_>,
) -> impl Iterator<Item = (Span, Span)> {
    let world = owners.world;
    (owners.calls_as(Role::Promise, body)).filter_map(|(at, callee, _, dest)| {
        let dest = dest.as_local().filter(|&it| it != RETURN)?;
        let token = Token::new(linked, &[value(dest), read(dest)]);
        let is_passed = |it: &BlockData| match &it.term {
            Term::Call { callee, args, .. } => {
                callee.named().is_none_or(|it| world.is_member(it))
                    && (args.iter().filter_map(Operand::place)).any(|it| token.is_near(it.local))
            }
            _ => false,
        };
        let is_unread = token.events().next().is_none() && !body.blocks.iter().any(is_passed);
        let maker = world.def(callee.resolved()?).span;
        is_unread.then_some((body.block(at.block).span, maker))
    })
}

fn left_loops(owners: &Owners<'_>, body: &Body, linked: &Linked<'_>) -> Vec<(Span, Span)> {
    let (world, paths, mut found) = (owners.world, Paths::new(owners.world, body), Vec::new());
    let name = |it: &Callee| it.named().map_or("", |it| world.name(it));
    let has_drop = |it: &Place| (world.flags(world.place_ty(body, it))).has(TyFlags::NEEDS_DROP);
    for (settle, _, args, _) in owners.calls_as(Role::Settle, body) {
        let settled = args.first().and_then(Operand::as_local).map(value);
        let sources = settled.map_or_else(Vec::new, |it| linked.sources(it, Link::Wrapped));
        let after = paths.graph.reachable_after(&[settle.block], |_| false);
        let takes_next = |(block, data): (Block, &BlockData)| match &data.term {
            Term::Call {
                callee, args, dest, ..
            } if name(callee) == "next" || name(callee).starts_with("pop") => {
                let from = paths.keys.origins.pointee(args.first()?)?;
                let is_item = sources.contains(&value(dest.local)) && has_drop(dest);
                let of = world.adt_path(world.place_ty(body, &from));
                let is_one = of.starts_with("core::option") || of.starts_with("core::result");
                let is_owned = !from.is_indirect() && has_drop(&from) && !is_one;
                (after[block as usize] && is_item && is_owned).then_some((block, from.local))
            }
            _ => None,
        };
        let Some((next, from)) = body.each_block().find_map(takes_next) else {
            continue;
        };
        let origins = linked.sources(value(from), Link::Wrapped);
        let is_copy = |it: &BlockData| match &it.term {
            Term::Call { callee, dest, .. } => {
                origins.contains(&value(dest.local))
                    && matches!(name(callee), "clone" | "cloned" | "to_vec")
            }
            _ => false,
        };
        let ends =
            |it| matches!(&body.block(it).term, Term::Drop { place, .. } if place.local == from);
        let within = paths
            .graph
            .reachable_after(&[next], |it| it == next || ends(it));
        let within = || (body.each_block()).filter(|it| it.0 != next && within[it.0 as usize]);
        let uses = |it: &Stmt| match &it.kind {
            StmtKind::Assign(_, it) => {
                let read = it.operands().into_iter().filter_map(Operand::place);
                read.chain(it.place()).any(|it| it.local == from)
            }
            _ => false,
        };
        if body.blocks.iter().any(is_copy) || within().any(|it| it.1.stmts.iter().any(uses)) {
            continue;
        }
        let leads = paths.leading_to(&[next], |_| false);
        for (block, data) in within() {
            if let Term::Call { callee, dest, .. } = &data.term
                && (name(callee), dest.local) == ("from_residual", RETURN)
                && (paths.graph.immediate_dominator(block)).is_some_and(|it| leads[it as usize])
            {
                found.push((data.span, paths.span(settle)));
            }
        }
    }
    found
}
