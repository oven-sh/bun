//! What can get to a set of functions, and how.

use std::collections::VecDeque;

use super::{Calls, Edge, Instance, Step};
use crate::ir::*;
use crate::{FastMap, World};

/// The instances that can get to a goal.
pub struct Reach {
    /// The next node on a shortest way, and the block that leads to it. A goal's is itself.
    next: Vec<Option<(u32, Block)>>,
    /// False if it gets there only by way of what some caller passes in.
    for_all_callers: Vec<bool>,
}

impl Calls {
    /// The instances that can get to one of `goals` by steps that `follows` accepts.
    pub fn reach(
        &self,
        goals: impl IntoIterator<Item = Def>,
        follows: impl Fn(&Step) -> bool,
    ) -> Reach {
        let goals = super::sorted(
            goals
                .into_iter()
                .flat_map(|it| self.instances(it))
                .map(|it| it.0),
        );
        let mut next = vec![None; self.nodes.len()];
        let mut is_done = vec![false; self.nodes.len()];
        for &goal in &goals {
            (next[goal as usize], is_done[goal as usize]) = (Some((goal, 0)), true);
        }
        let mut queue = VecDeque::from(goals);
        while let Some(to) = queue.pop_front() {
            for &end in [&to].into_iter().chain(&self.glues_of[to as usize]) {
                // A type is done when all that drop it are.
                if end != to && is_done[end as usize] {
                    continue;
                }
                let mut has_more = false;
                for link in &self.nodes[end as usize].into {
                    let from = link.other as usize;
                    match self.step(link.other, link, to) {
                        Some(step) if !is_done[from] && follows(&step) => {
                            if next[from].is_none() || !link.is_passed_in {
                                next[from] = Some((to, link.block));
                            }
                            if !link.is_passed_in {
                                is_done[from] = true;
                                queue.push_back(link.other);
                            }
                        }
                        Some(_) => has_more |= !is_done[from],
                        None => {}
                    }
                }
                is_done[end as usize] = end == to || !has_more;
            }
        }
        Reach {
            next,
            for_all_callers: is_done,
        }
    }

    /// The functions that can get to one of `goals`, each with a later step on a shortest way.
    /// A goal's next step is itself. `follows` is given the caller, the callee and the edge.
    pub fn reaching(
        &self,
        goals: impl IntoIterator<Item = Def>,
        follows: impl Fn(Def, Def, Edge) -> bool,
    ) -> FastMap<Def, Def> {
        let goals: Vec<Def> = goals.into_iter().collect();
        let reach = self.reach(goals.iter().copied(), |it| follows(it.from, it.to, it.edge));
        let mut next: FastMap<Def, Def> = goals.into_iter().map(|it| (it, it)).collect();
        for start in self.all_instances().filter(|&it| reach.has(it)) {
            // The way on from a function with several instances depends on the instance.
            let is_one = |&it: &Def| self.instances(it).len() == 1;
            let way = || reach.steps(start).skip(1).map(|it| self.def_of(it.0));
            let (from, to) = (
                self.def_of(start),
                way().find(is_one).or_else(|| way().last()),
            );
            next.entry(from).or_insert(to.unwrap_or(from));
        }
        next
    }
}

impl Calls {
    /// The sets of instances in which each can get to each, and to itself, by steps that
    /// `follows` accepts.
    pub fn cycles(&self, follows: impl Fn(&Step) -> bool + Sync) -> Vec<Vec<Instance>> {
        let nodes: Vec<u32> = (0..self.nodes.len() as u32).collect();
        let edges = crate::parallel(&nodes, |&node| {
            super::sorted(
                self.steps(Instance(node))
                    .filter(|it| follows(&it.0))
                    .map(|it| it.1.0),
            )
        });
        let cycles = crate::flow::cycles(&edges).into_iter();
        cycles
            .map(|it| it.into_iter().map(Instance).collect())
            .collect()
    }
}

impl Reach {
    /// For one caller or another.
    pub fn has(&self, instance: Instance) -> bool {
        self.next[instance.0 as usize].is_some()
    }

    fn has_always(&self, instance: Instance) -> bool {
        self.for_all_callers[instance.0 as usize]
    }

    /// The way from `start` to the goal, with the block of each that leads to the next.
    pub fn steps(&self, start: Instance) -> impl Iterator<Item = (Instance, Block)> {
        let after = |&node: &u32| Some(self.next[node as usize]?.0).filter(|&it| it != node);
        let nodes = std::iter::successors(Some(start.0), after);
        nodes.map(|it| (Instance(it), self.next[it as usize].map_or(0, |it| it.1)))
    }

    fn way_from(&self, world: &World, start: Instance) -> Vec<Def> {
        (self.steps(start).map(|it| world.calls().def_of(it.0))).collect()
    }

    /// Whether an instance of the function gets there.
    pub fn from(&self, world: &World, func: Def) -> bool {
        (world.calls().instances(func).iter()).any(|&it| self.has(it))
    }

    /// The way there from the function, which is first.
    pub fn way(&self, world: &World, func: Def) -> Vec<Def> {
        let start = (world.calls().instances(func).iter()).find(|&&it| self.has(it));
        start.map_or(Vec::new(), |&it| self.way_from(world, it))
    }

    /// The way there from the call or the drop that ends the block, if there is one.
    pub fn way_at(&self, world: &World, func: Def, block: Block) -> Option<Vec<Def>> {
        let mut steps = world.calls().steps_at(func, block);
        Some(self.way_from(world, steps.find(|it| self.has_always(it.1))?.1))
    }

    /// Whether the call or the drop that ends the block gets there.
    pub fn at(&self, world: &World, func: Def, block: Block) -> bool {
        (world.calls().steps_at(func, block)).any(|it| self.has_always(it.1))
    }

    /// Whether dropping a value of the type gets there.
    pub fn in_drop(&self, world: &World, ty: Ty) -> bool {
        let calls = world.calls();
        match calls.glue_of_ty[ty.0 as usize] {
            Some(glue) => {
                (calls.glued[glue as usize].iter()).any(|&it| self.has_always(Instance(it)))
            }
            None => calls.drops(ty).iter().any(|&it| self.from(world, it)),
        }
    }
}
