//! Which calls can run code that the workspace does not control, such as a script, which can
//! call back into anything that the workspace exposes.

use crate::calls::Edge;
use crate::ir::{Callee, Def};
use crate::{FastMap, Patterns, World};

pub struct Reentry {
    next: FastMap<Def, Def>,
}

impl Reentry {
    /// `points` are the functions that run such code themselves.
    pub fn new(world: &World, points: &Patterns) -> Reentry {
        let follows = |_, _, edge| edge != Edge::Value;
        Reentry {
            next: world.calls().reaching(points.find(world), follows),
        }
    }

    pub fn from(&self, func: Def) -> bool {
        self.next.contains_key(&func)
    }

    pub fn in_call(&self, world: &World, callee: &Callee) -> bool {
        world.targets(callee).iter().any(|it| self.from(it.0))
    }

    /// How the function gets there, for a note.
    pub fn show_way(&self, world: &World, func: Def) -> String {
        world.show_way(&self.next, func)
    }
}
