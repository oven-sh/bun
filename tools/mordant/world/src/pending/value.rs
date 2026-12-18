//! What a path knows about a value.

use crate::ir::*;

#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Default)]
pub enum Val {
    #[default]
    Unknown,
    Int(u128),
    /// A variant with its fields, and the type if it is the workspace's. A struct or a tuple is
    /// variant 0.
    Adt(Option<Def>, u32, Vec<Val>),
    /// The variant of an error that stands for the pending state.
    Proof(Def, u32),
    /// The state after it was taken, in the wrapper that outside code must not see.
    Wrapper,
    Ref(Box<Val>),
    /// A function, or a closure with what it captures.
    Fn(Def, Vec<Val>),
}

pub const OK: u32 = 0;
pub const ERR: u32 = 1;
pub const SOME: u32 = 1;
pub const NONE: Val = Val::Adt(None, 0, Vec::new());

impl Val {
    pub fn wrap(self, variant: u32) -> Val {
        Val::Adt(None, variant, vec![self])
    }

    pub fn borrowed(self) -> Val {
        Val::Ref(Box::new(self)).cut(4)
    }

    pub fn has_proof(&self) -> bool {
        match self {
            Val::Proof(..) | Val::Wrapper => true,
            Val::Adt(_, _, items) | Val::Fn(_, items) => items.iter().any(Val::has_proof),
            Val::Ref(to) => to.has_proof(),
            _ => false,
        }
    }

    /// The error itself, not a `Result` or an `Option` with the error in it.
    pub fn is_error(&self) -> bool {
        self.has_proof() && matches!(self.peel_refs(), Val::Proof(..) | Val::Adt(Some(_), ..))
    }

    /// Zero, null, `false`, `None` or minus one: what a C interface returns for a failure.
    pub fn is_sentinel(&self) -> bool {
        match self {
            Val::Int(bits) => matches!(
                (bits.count_ones(), bits.trailing_ones()),
                (0, 0) | (8, 8) | (16, 16) | (32, 32) | (64, 64) | (128, 128)
            ),
            Val::Adt(_, 0, items) => items.first().is_none_or(Val::is_sentinel),
            _ => false,
        }
    }

    pub fn variant(&self) -> Option<u32> {
        match self {
            Val::Adt(_, variant, _) | Val::Proof(_, variant) => Some(*variant),
            _ => None,
        }
    }

    pub fn peel_refs(&self) -> &Val {
        match self {
            Val::Ref(to) => to.peel_refs(),
            it => it,
        }
    }

    pub fn project(&self, proj: &[Proj]) -> Val {
        let Some((first, rest)) = proj.split_first() else {
            return self.clone();
        };
        match (first, self) {
            (Proj::Deref, Val::Ref(to)) => to.project(rest),
            (Proj::Downcast(a), Val::Adt(_, b, _)) if a == b => self.project(rest),
            (Proj::Field(index, _), Val::Adt(_, _, items) | Val::Fn(_, items)) => {
                let item = items.get(*index as usize);
                item.map_or(Val::Unknown, |it| it.project(rest))
            }
            _ => Val::Unknown,
        }
    }

    /// What a derived `==` gives.
    pub fn equals(&self, other: &Val) -> Option<bool> {
        match (self.peel_refs(), other.peel_refs()) {
            (Val::Int(a), Val::Int(b)) => Some(a == b),
            (a, b) if a.variant()? != b.variant()? => Some(false),
            (Val::Adt(_, _, a), Val::Adt(_, _, b)) if a.len() == b.len() => {
                (a.iter().zip(b)).try_fold(true, |all, (a, b)| Some(all && a.equals(b)?))
            }
            (a, b) => matches!((a, b), (Val::Proof(..), Val::Proof(..))).then_some(true),
        }
    }

    /// Without what is deeper than `depth`, apart from the way to a proof.
    pub fn cut(self, depth: u32) -> Val {
        if depth == 0 && !self.has_proof() {
            return Val::Unknown;
        }
        let next = depth.saturating_sub(1);
        let all = |items: Vec<Val>| items.into_iter().map(|it| it.cut(next)).collect();
        match self {
            Val::Adt(of, variant, items) => Val::Adt(of, variant, all(items)),
            Val::Fn(def, items) => Val::Fn(def, all(items)),
            Val::Ref(to) => match to.cut(next) {
                Val::Unknown => Val::Unknown,
                to => Val::Ref(Box::new(to)),
            },
            it => it,
        }
    }
}

/// The locals that a path knows something about, in order.
#[derive(Clone, PartialEq, Default)]
pub struct Known(pub Vec<(Local, Val)>);

impl Known {
    pub fn get(&self, local: Local) -> Option<&Val> {
        Some(&self.0.iter().find(|it| it.0 == local)?.1)
    }

    pub fn take(&mut self, local: Local) -> Val {
        let at = self.0.iter().position(|it| it.0 == local);
        at.map_or(Val::Unknown, |it| self.0.remove(it).1)
    }

    /// Whether a proof is now in memory that the path does not follow.
    pub fn set(&mut self, place: &Place, new: Val) -> bool {
        if place.is_indirect() || (!place.proj.is_empty() && new.has_proof()) {
            return new.has_proof();
        }
        let old = self.take(place.local);
        let new = if place.proj.is_empty() {
            new
        } else {
            old.cut(0)
        };
        if new != Val::Unknown {
            let at = self.0.partition_point(|it| it.0 < place.local);
            self.0.insert(at, (place.local, new));
        }
        false
    }

    pub fn has_proof(&self) -> bool {
        self.0.iter().any(|it| it.1.has_proof())
    }
}
