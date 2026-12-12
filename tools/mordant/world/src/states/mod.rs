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

/// `cells` are types like `Cell`. `columns` store the fields of their first type argument apart.
fn analyse(world: &World, cells: &Patterns, columns: &Patterns) -> FastMap<Node, Table> {
    let shapes = Shapes::new(world, cells);
    let calls = world.calls();
    let reenters = |def: &Def| {
        let path = world.path(*def);
        calls.calls_indirectly(*def)
            || world.def(*def).flags.has(DefFlags::FOREIGN) && world.is_member(*def)
            || path.starts_with("core::cell::Cell::")
                && !path.ends_with("::get")
                && !path.ends_with("::new")
            || path.starts_with("core::cell::UnsafeCell::get")
    };
    let reentrant = calls.reaching(world.defs().filter(reenters), |_, _, _| true);
    let reentrant = |def| reentrant.contains_key(&def);
    let small = inline::Small::new(&shapes);
    let outcomes = world.each_body(|func, body| {
        let inlined = small.inline(world, func.def, body);
        let run = |body| (func.def, run::run(&shapes, &reentrant, func, body));
        let all = std::iter::once(&inlined).chain(&body.promoted);
        all.map(run).collect::<Vec<_>>()
    });
    let outcomes: Vec<(Def, run::Outcome)> = outcomes.into_iter().flatten().collect();
    // A function that every caller inlines says nothing on its own.
    let called: FastMap<Def, &FastSet<Def>> = outcomes
        .iter()
        .rev()
        .map(|it| (it.0, &it.1.calls))
        .collect();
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
        let next = called
            .get(&def)
            .into_iter()
            .copied()
            .flatten()
            .chain(linked);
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
    let exported = (world.adts())
        .filter(|it| world.def(it.def).flags.has(DefFlags::EXPORTED))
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
