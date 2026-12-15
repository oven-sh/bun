//! Which states the values that live side by side can be in: the fields of a struct, the
//! parameters of a function, the items of a returned tuple.
//!
//! Each body is followed path by path, with small callees inlined, and leaves records such as
//! "where `a` was true, `b` becomes false". The records of the whole workspace are then applied,
//! starting from the constructors, until nothing new shows up.

mod domain;
mod groups;
mod inline;
mod lower;
mod paths;
mod record;
mod run;
mod solve;
mod state;

use crate::calls::Edge;
use crate::ir::*;
use crate::{FastMap, FastSet, Patterns, World};
use domain::{Node, Shapes};
pub use domain::{Set, classes};
pub use groups::{Group, Groups, Kind, Member, Pair, Shape};
use solve::{Solver, Table};

fn writes_through_raw(world: &World, body: &Body) -> bool {
    let is_behind_raw = |it: &Place| {
        let is_raw = |len| {
            matches!(
                world.ty(world.place_ty(body, &it.prefix(len))),
                TyKind::Ptr(..)
            )
        };
        (0..it.proj.len()).any(|len| it.proj[len] == Proj::Deref && is_raw(len))
    };
    let writes = |it: &Stmt| match &it.kind {
        StmtKind::Assign(_, Rvalue::Ref(Mutability::Mut, place)) if is_behind_raw(place) => true,
        StmtKind::Assign(to, _) => is_behind_raw(to),
        _ => false,
    };
    body.blocks.iter().any(|it| it.stmts.iter().any(writes))
}

/// `cells` are types like `Cell`. `columns` store the fields of their first type argument apart.
fn analyse(world: &World, cells: &Patterns, columns: &Patterns) -> FastMap<Node, Table> {
    let shapes = Shapes::new(world, cells);
    let calls = world.may_call();
    let through_raw =
        world.each_body(|func, body| writes_through_raw(world, body).then_some(func.def));
    let through_raw: FastSet<Def> = through_raw.into_iter().flatten().collect();
    let reenters = |def: &Def| {
        let path = world.path(*def);
        calls.calls_indirectly(*def)
            || through_raw.contains(def)
            || world.def(*def).flags.has(DefFlags::FOREIGN) && world.is_member(*def)
            || path.starts_with("core::cell::Cell::") && !path.ends_with("::new")
            || path.starts_with("core::cell::UnsafeCell::get")
            || path.starts_with("core::cell::RefCell::")
            || path == "core::ptr::non_null::NonNull::as_mut"
    };
    let reentrant = calls.reaching(world.defs().filter(reenters), |_, _, _| true);
    let reentrant = |def| reentrant.contains_key(&def);
    let small = inline::Small::new(&shapes);
    let outcomes = world.each_body(|func, body| {
        let inlined = small.inline(world, func.def, body);
        let own = body.locals.len();
        let run = |it| (func.def, run::run(&shapes, &reentrant, func, it, own));
        let all = std::iter::once(&inlined).chain(&body.promoted);
        all.map(run).collect::<Vec<_>>()
    });
    let outcomes: Vec<(Def, run::Outcome)> = outcomes.into_iter().flatten().collect();
    // A function that every caller inlines says nothing on its own.
    let mut called: FastMap<Def, Vec<Def>> = FastMap::default();
    for (def, outcome) in &outcomes {
        called.entry(*def).or_default().extend(&outcome.calls);
    }
    let mut queue: Vec<Def> = called
        .keys()
        .copied()
        .filter(|&it| !domain::is_only_called(world, it))
        .collect();
    let mut live: FastSet<Def> = queue.iter().copied().collect();
    while let Some(def) = queue.pop() {
        let linked = calls
            .callees(def)
            .iter()
            .filter(|it| it.1 == Edge::Virtual)
            .map(|it| &it.0);
        let next = called.get(&def).into_iter().flatten().chain(linked);
        queue.extend(next.filter(|&&it| live.insert(it)));
    }
    let is_live = |it: &(Def, run::Outcome)| live.contains(&it.0);
    let kept: Vec<&run::Outcome> = outcomes
        .iter()
        .filter(|it| is_live(it))
        .map(|it| &it.1)
        .collect();
    let in_columns = (world.tys())
        .filter(|&it| columns.matches(world.adt_path(it)))
        .filter_map(|it| Some(Node::Fields(world.as_adt(world.first_arg(it)?)?.0, 0)));
    let open = world.built_out_of_sight();
    let exported = (world.adts())
        .filter(|it| open.contains(&it.def))
        .flat_map(|it| (0..it.variants.len() as u32).map(|n| Node::Fields(it.def, n)));
    let lost = kept.iter().flat_map(|it| &it.lost).copied();
    let anything: Vec<Node> = in_columns.chain(exported).chain(lost).collect();
    let mut tables = Solver::solve(&shapes, &kept, &anything).tables;
    for (node, slot) in outcomes.iter().flat_map(|it| &it.1.switched) {
        if let Some(table) = tables.get_mut(node) {
            table.switched[*slot as usize] = true;
        }
    }
    tables
}
