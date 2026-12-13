//! Which calls can run code that the workspace does not control, such as a script, which can
//! call back into anything that the workspace exposes.

use crate::calls::{Edge, Reach, Step};
use crate::ir::{Block, Def, Ty};
use crate::{FastSet, Patterns, World};

pub struct Reentry {
    reach: Reach,
    from: FastSet<Def>,
    never: FastSet<Def>,
}

impl Reentry {
    /// `points` are the functions that run such code themselves and, after a `!`, those that never
    /// do, whatever they call. Few releases of an `Rc` or an `Arc` are the last, so none counts.
    /// Nor does what a function does where it cannot return any more: its caller does not go on.
    pub fn new(world: &World, points: &Patterns) -> Self {
        let (calls, goals) = (world.calls(), points.find(world));
        let mut never = points.negated().find(world);
        never.extend(calls.counts());
        let follows = |it: &Step| it.edge != Edge::Value && !never.contains(&it.from);
        let reach = calls.reach(goals, |it| it.returns && follows(it));
        Reentry {
            from: world.defs().filter(|&it| reach.from(world, it)).collect(),
            reach,
            never,
        }
    }

    /// For some type arguments, or some callback that it is given.
    pub fn from(&self, func: Def) -> bool {
        self.from.contains(&func)
    }

    /// In the call or the drop that ends the block. The most exact answer, and the only one
    /// that sees through function pointers. It holds whether or not `func` returns afterwards.
    pub fn at(&self, world: &World, func: Def, block: Block) -> bool {
        !self.never.contains(&func) && self.reach.at(world, func, block)
    }

    pub fn in_drop(&self, world: &World, ty: Ty) -> bool {
        self.reach.in_drop(world, ty)
    }

    /// How the function gets there, for a note.
    pub fn show_way(&self, world: &World, func: Def) -> String {
        world.show_path(&self.reach.way(world, func))
    }
}
