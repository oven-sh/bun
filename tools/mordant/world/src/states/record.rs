//! What a body does to the groups of values, in terms of what it found in them.

use crate::ir::{Def, Span};
use crate::states::domain::{FALSE, Node, Set, Slots, TRUE};

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum Map {
    Same,
    /// Class 1 if the value is in the set, and class 0 if not.
    In(Set),
}

impl Map {
    pub fn apply(self, set: Set) -> Set {
        match self {
            Map::Same => set,
            Map::In(of) => {
                let yes = if set & of != 0 { TRUE } else { 0 };
                yes | if set & !of != 0 { FALSE } else { 0 }
            }
        }
    }

    /// The values that give a result in `allowed`.
    pub fn sources(self, allowed: Set) -> Set {
        match self {
            Map::Same => allowed,
            Map::In(of) => {
                let yes = if allowed & TRUE != 0 { of } else { 0 };
                yes | if allowed & FALSE != 0 { !of } else { 0 }
            }
        }
    }

    pub fn then(self, next: Map) -> Map {
        match next {
            Map::Same => self,
            Map::In(of) => Map::In(self.sources(of)),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Source {
    /// Any state that the group can be seen in.
    Node(Node),
    /// The object behind a parameter, as a caller hands it over. What the callers know no
    /// longer holds for the fields in `stale`.
    Entry {
        node: Node,
        func: Def,
        arg: u32,
        stale: Slots,
    },
    /// One value, in slot 0, about which only the guard is known.
    Free,
}

/// One state of a source, of those that pass the guards.
#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub struct Found {
    pub source: Source,
    pub guards: Vec<(u32, Set)>,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Expr {
    Set(Set),
    Of { found: u32, slot: u32, map: Map },
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Effect {
    /// The group can be seen in this state.
    Shows,
    /// The same, for these slots alone.
    ShowsPart(Slots),
    /// A call hands the object to a parameter.
    Enters(Def, u32),
    /// With the slots that the body branches on.
    Reads(u32, Slots),
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Base {
    /// `exprs` has every slot.
    Built,
    /// A slot that `exprs` lacks is as it is in `found[0]`.
    Changed,
}

#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub struct Record {
    pub effect: Effect,
    pub node: Node,
    pub base: Base,
    pub found: Vec<Found>,
    pub exprs: Vec<(u32, Expr)>,
    pub span: Span,
}
