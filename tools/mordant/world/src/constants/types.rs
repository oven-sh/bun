//! The types whose values are followed.

use super::Part;
use crate::ir::*;
use crate::{FastSet, Patterns, World};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Kind {
    Number,
    Text,
}

pub(super) struct Types<'a> {
    pub(super) world: &'a World,
    cells: FastSet<Def>,
}

impl<'a> Types<'a> {
    pub(super) fn new(world: &'a World, cells: &Patterns) -> Self {
        let mut cells = cells.find(world);
        cells.extend(world.find("core::cell::Cell"));
        cells.extend(world.find("core::sync::atomic::Atomic"));
        Types { world, cells }
    }

    pub(super) fn is_cell(&self, ty: Ty) -> bool {
        (self.world.as_adt(ty)).is_some_and(|it| self.cells.contains(&it.0))
    }

    /// The type inside a reference, an `Option` or the like, and the variant that lacks it.
    pub(super) fn inner(&self, ty: Ty) -> Option<(Ty, Option<u32>)> {
        match self.world.ty(ty) {
            TyKind::Ref(Mutability::Not, it) => Some((*it, None)),
            TyKind::Adt(def, args) => match (self.world.path(*def), &args[..]) {
                ("core::option::Option", [Arg::Ty(it)]) => Some((*it, Some(0))),
                ("core::result::Result", [Arg::Ty(it), _])
                | ("core::ops::control_flow::ControlFlow", [_, Arg::Ty(it)]) => {
                    Some((*it, Some(1)))
                }
                ("alloc::boxed::Box" | "alloc::borrow::Cow", _) => {
                    let it = crate::first_ty(args)?;
                    matches!(self.world.ty(it), TyKind::Str | TyKind::Slice(_))
                        .then_some((it, None))
                }
                _ if self.cells.contains(def) => Some((crate::first_ty(args)?, None)),
                _ => None,
            },
            _ => None,
        }
    }

    pub(super) fn innermost(&self, ty: Ty) -> Ty {
        self.inner(ty).map_or(ty, |it| self.innermost(it.0))
    }

    pub(super) fn kind(&self, ty: Ty) -> Option<Kind> {
        let ty = self.innermost(ty);
        let is_byte = |it| *self.world.ty(it) == TyKind::Int(Sign::Unsigned, 8);
        let is_text = match self.world.ty(ty) {
            TyKind::Int(..) | TyKind::Char => return Some(Kind::Number),
            TyKind::Str => true,
            TyKind::Slice(it) | TyKind::Array(it, _) => is_byte(*it),
            _ => match self.world.adt_path(ty) {
                "alloc::string::String" => true,
                "alloc::vec::Vec" => self.world.first_arg(ty).is_some_and(is_byte),
                _ => false,
            },
        };
        is_text.then_some(Kind::Text)
    }

    pub(super) fn parts(&self, ty: Ty) -> impl Iterator<Item = Part> {
        let items = match self.world.ty(self.innermost(ty)) {
            TyKind::Tuple(items) => &items[..],
            _ => &[],
        };
        let items = (0..).zip(items).filter(|it| self.kind(*it.1).is_some());
        let whole = self.kind(ty).map(|_| None);
        whole.into_iter().chain(items.map(|it| Some(it.0)))
    }

    /// Whether a value of the one type is followed into the other.
    pub(super) fn is_alike(&self, a: Ty, b: Ty) -> bool {
        match (self.kind(a), self.kind(b)) {
            (None, None) => {
                self.parts(a).next().is_some() && self.innermost(a) == self.innermost(b)
            }
            (a, b) => a == b,
        }
    }

    /// Whether whoever has a value of the type can replace what it points to.
    pub(super) fn lends_cell(&self, ty: Ty) -> bool {
        matches!(self.world.ty(ty), TyKind::Ref(..))
            && self.kind(ty).is_some()
            && self.world.mentions(ty, &|it| self.is_cell(it))
    }
}
