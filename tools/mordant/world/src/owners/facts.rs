//! What a path has learned from the branches that it took.

use super::known::{OPTION, RESULT};
use crate::flow::{Origin, Origins};
use crate::ir::*;
use crate::{FastMap, World};

#[derive(Clone, PartialEq, Eq, Hash)]
pub enum Key {
    /// The value of a scalar, or the variant of an enum.
    Place(Place),
    /// The result of a getter, which is taken to be the same the next time.
    Call(Def, Vec<Operand>),
    Equals(Place, u128),
    /// Whether the resource is still in nothing else.
    Bare,
}

/// The values of keys, by their numbers.
#[derive(Clone, Default)]
pub struct Facts(Vec<(u32, u128)>);

impl Facts {
    pub fn get(&self, key: u32) -> Option<u128> {
        self.0.iter().find(|it| it.0 == key).map(|it| it.1)
    }

    pub fn set(&mut self, key: u32, value: Option<u128>) {
        self.0.retain(|it| it.0 != key);
        self.0.extend(value.map(|it| (key, it)));
    }

    /// Keeps what both know. Returns whether that is less than before.
    pub fn meet(&mut self, other: &Facts) -> bool {
        let before = self.0.len();
        self.0.retain(|it| other.0.contains(it));
        self.0.len() != before
    }

    /// Forgets what a write to the place can change or, without one, what other code can.
    pub fn forget(&mut self, keys: &Keys<'_>, place: Option<&Place>) {
        let with = |it: &Place| place.is_none_or(|to| it.starts_with(to) || to.starts_with(it));
        self.0.retain(|it| match &keys.list[it.0 as usize] {
            Key::Place(it) | Key::Equals(it, _) => {
                !(with(it) && (place.is_some() || it.is_indirect()))
            }
            Key::Call(_, args) => {
                place.is_some() && !args.iter().filter_map(Operand::place).any(with)
            }
            Key::Bare => true,
        });
    }
}

pub struct Keys<'a> {
    world: &'a World,
    body: &'a Body,
    pub origins: Origins<'a>,
    list: Vec<Key>,
    numbers: FastMap<Key, u32>,
}

/// The variant that holds a value, for the enums that say whether there is one.
pub fn success(world: &World, ty: Ty) -> Option<u128> {
    match world.adt_path(ty) {
        RESULT | "core::ops::control_flow::ControlFlow" => Some(0),
        OPTION => Some(1),
        _ => None,
    }
}

impl<'a> Keys<'a> {
    pub fn new(world: &'a World, body: &'a Body) -> Keys<'a> {
        Keys {
            world,
            body,
            origins: Origins::new(world, body),
            list: Vec::new(),
            numbers: FastMap::default(),
        }
    }

    pub fn number(&mut self, key: Key) -> u32 {
        let next = self.list.len() as u32;
        *self.numbers.entry(key).or_insert_with_key(|key| {
            self.list.push(key.clone());
            next
        })
    }

    /// The key that has the value of the operand, and 1 if it has 0 for 1 and 1 for 0.
    pub fn test(&mut self, on: &Operand) -> Option<(u32, u128)> {
        let (key, flip) = self.of(on.place()?, 0);
        Some((self.number(key), flip))
    }

    fn of(&self, place: &Place, depth: u32) -> (Key, u128) {
        let place = self.origins.copied_from(place);
        let local = place.as_local().filter(|_| depth < 8);
        (local.and_then(|it| self.derive(it, depth + 1))).unwrap_or((Key::Place(place), 0))
    }

    fn derive(&self, local: Local, depth: u32) -> Option<(Key, u128)> {
        let flipped = |it: &Place, by: u128| Some(self.of(it, depth)).map(|it| (it.0, it.1 ^ by));
        let (callee, args) = match self.origins.of(local) {
            Origin::Value(_, Rvalue::Discriminant(it)) => return flipped(it, 0),
            Origin::Value(_, Rvalue::Unary(UnOp::Not, it)) => return flipped(it.place()?, 1),
            Origin::Value(_, Rvalue::Binary(op @ (BinOp::Eq | BinOp::Ne), a, b)) => {
                let key = Key::Equals(self.origins.copied_from(a.place()?), b.bits()?);
                return Some((key, (*op == BinOp::Ne).into()));
            }
            Origin::Call(_, callee, args) => (callee.named()?, args),
            _ => return None,
        };
        let (world, result) = (self.world, self.body.locals[local as usize].ty);
        if let Some(Operand::Copy(first)) = args.first().map(|it| self.named(it))
            && let Some(yes) = success(world, world.place_ty(self.body, &first))
            && !world.is_member(callee)
        {
            match world.name(callee) {
                "is_ok" | "is_some" => return flipped(&first, yes ^ 1),
                "is_err" | "is_none" => return flipped(&first, yes),
                "branch" | "map" | "map_err" | "as_ref" | "as_mut" | "as_deref" | "copied"
                | "cloned" | "ok" | "ok_or" | "ok_or_else" | "inspect" | "inspect_err" => {
                    return flipped(&first, yes ^ success(world, result)?);
                }
                _ => {}
            }
        }
        let ty = |it| world.ty(world.operand_ty(self.body, it));
        let can_write = |it| matches!(ty(it), TyKind::Ref(Mutability::Mut, _));
        let is_getter = *world.ty(result) == TyKind::Bool
            || world.name(callee) == "get"
            || args.is_empty() && world.adt_path(result) == OPTION;
        let named = || args.iter().map(|it| self.named(it)).collect();
        (is_getter && !args.iter().any(can_write)).then(|| (Key::Call(callee, named()), 0))
    }

    /// The operand without the temporaries that it went through, and without its `&`.
    pub fn named(&self, operand: &Operand) -> Operand {
        let Some(place) = operand.place() else {
            return operand.clone();
        };
        let place = match self.world.ty(self.world.place_ty(self.body, place)) {
            TyKind::Ref(..) => self.origins.resolve(&place.project(&[Proj::Deref])),
            _ => self.origins.copied_from(place),
        };
        match place.as_local().map(|it| self.origins.of(it)) {
            Some(Origin::Value(_, Rvalue::Use(it @ Operand::Const(_)))) => it.clone(),
            _ => Operand::Copy(place),
        }
    }
}
