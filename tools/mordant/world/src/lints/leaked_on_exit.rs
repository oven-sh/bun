use crate::flow::{Origin, Site};
use crate::ir::*;
use crate::owners::graph::value;
use crate::owners::known::{RESULT, Role};
use crate::owners::walk::{Paths, Token};
use crate::owners::{CLOSED, Owners, RELEASED};
use crate::{Finding, Lint};

/// A function lets go of something that no destructor releases, such as a descriptor or a pointer
/// from `into_raw`. It returns without releasing it or passing it on, an error skips the release
/// that a success gets to, or a loop stores a new one over the last. What wraps such a call, and
/// what a callee does with its arguments, is inferred.
///
/// Quiet where the resource is returned, stored behind a pointer or given to code that can keep
/// it, and where the process ends.
pub const LINT: Lint = Lint {
    name: "leaked_on_exit",
    group: "unsafe",
    summary: "a function lets go of a resource that has no destructor",
};

pub fn check(owners: &Owners<'_>, found: &mut Vec<Finding>) {
    let world = owners.world;
    found.extend(owners.each_root(|body, linked| {
        let (mut paths, mut found) = (Paths::new(world, body), Vec::new());
        for (call, callee, args, dest) in owners.calls_as(Role::Acquire, body) {
            let flags = |it| world.flags(world.operand_ty(body, it));
            let has_drop = |it| flags(it).has(TyFlags::NEEDS_DROP | TyFlags::GENERIC);
            let is_read = |it: &&Operand| it.place().is_some_and(|it| it.local == dest.local);
            let is_meant = args.iter().any(has_drop) && !body.operands().iter().any(is_read);
            let Some(local) = dest.as_local().filter(|&it| it != RETURN && !is_meant) else {
                continue;
            };
            let new = || Token::new(linked, &[value(local)]);
            let token = new();
            let exits = paths.held_after(&token, call);
            let errors = match exits.is_empty() {
                true => skipped(&mut paths, &token, &new().in_sight(), call),
                false => Vec::new(),
            };
            let exits = exits.iter().map(|it| it.at.unwrap_or(call)).collect();
            let name = callee.named().map_or("", |it| world.name(it));
            for (mut at, what) in [
                (exits, "this path neither releases nor passes on"),
                (errors, "this error skips the release of"),
                (
                    stored_again(&paths, &token),
                    "the next round can write over",
                ),
            ] {
                at.sort_by_key(|&it| paths.span(it));
                let place = |it| world.location(paths.span(it));
                let mut notes = vec![(place(call), "it is held from here on".to_string())];
                notes.extend(
                    at.iter()
                        .skip(1)
                        .map(|&it| (place(it), "the same here".into())),
                );
                found.extend(at.first().map(|&first| Finding {
                    lint: LINT.name,
                    at: place(first),
                    message: format!("{what} what `{name}` returned"),
                    notes,
                    help: "give it an owner with a destructor at once".into(),
                }));
            }
        }
        found
    }));
}

/// The errors that branch off a way on which every success gets to a release. Code that is out
/// of sight cannot have taken what the body goes on to release, unless it is what fails.
fn skipped(paths: &mut Paths<'_>, token: &Token, in_sight: &Token, at: Site) -> Vec<Site> {
    let (world, releases) = (paths.world, token.events().filter(|it| it.fate == CLOSED));
    let releases: Vec<Block> = releases.map(|it| it.at.block).collect();
    if releases.is_empty() || world.adt_path(paths.body.locals[0].ty) != RESULT {
        return Vec::new();
    }
    let exits = paths.held_after(in_sight, at);
    let with = |fails: bool| {
        let exits = exits
            .iter()
            .filter(move |it| (it.outcome == Some(1)) == fails);
        exits.filter_map(|it| it.at)
    };
    let successes: Vec<Block> = with(false).map(|it| it.block).collect();
    let leads_on = paths.leading_to(&releases, |_| false);
    let can_avoid = paths.leading_to(&successes, |it| releases.contains(&it));
    let up = |&it: &Block| paths.graph.immediate_dominator(it);
    let is_glue = |block| match &paths.body.block(block).term {
        Term::Call { callee, .. } => callee
            .named()
            .is_some_and(|it| world.path(it).starts_with("core::")),
        _ => true,
    };
    let is_skipped = |exit: &Site| {
        let before = || std::iter::successors(Some(exit.block), up);
        let fork = before().skip(1).find(|&it| leads_on[it as usize]);
        let failed = std::iter::successors(fork, up).find(|&it| !is_glue(it));
        let is_given = |at| (token.events()).any(|it| it.at.block == at && token.is(it.node / 3));
        fork.is_some_and(|it| !can_avoid[it as usize])
            && !(before().take_while(|&it| Some(it) != failed).chain(failed)).any(is_given)
    };
    with(true).filter(is_skipped).collect()
}

/// The assignments through a pointer that can run twice without a look at what is there.
fn stored_again(paths: &Paths<'_>, token: &Token) -> Vec<Site> {
    let (world, body, origins) = (paths.world, paths.body, &paths.keys.origins);
    let is_deref = |it: &Callee| (it.named()).is_some_and(|it| world.name(it).starts_with("deref"));
    let up = |it: &Place| match origins.of(it.local) {
        Origin::Call(_, callee, [to]) if is_deref(callee) => origins.pointee(to),
        Origin::Value(_, Rvalue::Ref(_, to)) if it.is_indirect() => Some(to.clone()),
        _ => None,
    };
    let root = |it: &Place| {
        let chain = std::iter::successors(Some(origins.resolve(it)), up);
        chain.take(4).last().map(|it| it.local)
    };
    let is_repeated = |at: Block, to: &Place| {
        let is_it = |it: &Place| root(it) == root(to);
        let is_set = |it: &Place| it.as_local() == root(to);
        let stops = |block| {
            let data = body.block(block);
            let is_early = block == at || !paths.graph.dominates(at, block);
            let touches = |it: &Stmt| match &it.kind {
                StmtKind::Assign(to, from) => {
                    let mut read = from.operands().into_iter().filter_map(Operand::place);
                    let is_tested = matches!(from, Rvalue::Discriminant(it) if is_it(it));
                    is_set(to)
                        || is_tested
                        || is_early && read.any(|it| it.is_indirect() && is_it(it))
                }
                _ => false,
            };
            data.stmts.iter().any(touches)
                || (token.events()).any(|it| it.at.block == block && it.fate & RELEASED != 0)
                || match &data.term {
                    Term::Call {
                        callee, args, dest, ..
                    } => {
                        let points =
                            |it: &&Operand| world.as_adt(world.operand_ty(body, it)).is_none();
                        let given = args.iter().filter(points).filter_map(Operand::place);
                        let mut given = given.map(|it| it.project(&[Proj::Deref]));
                        is_set(dest) || !is_deref(callee) && given.any(|it| is_it(&it))
                    }
                    Term::Drop { place, .. } => is_it(place),
                    _ => false,
                }
        };
        *to.proj == [Proj::Deref]
            && !stops(at)
            && paths.graph.reachable_after(&[at], stops)[at as usize]
    };
    let mut found = Vec::new();
    for (block, data) in body.each_block() {
        for (index, stmt) in (0..).zip(&data.stmts) {
            if let StmtKind::Assign(to, Rvalue::Use(from)) = &stmt.kind
                && from.as_local().is_some_and(|it| token.is(it))
                && is_repeated(block, to)
            {
                found.push(Site { block, index });
            }
        }
    }
    found
}
