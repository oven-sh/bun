//! The calls that change nothing, and give the same answer until something else changes.

use std::sync::atomic::{AtomicU8, Ordering};

use crate::World;
use crate::ir::*;

const UNKNOWN: u8 = 0;
const YES: u8 = 1;
const NO: u8 = 2;

pub struct Pure<'a> {
    world: &'a World,
    known: Vec<AtomicU8>,
}

fn only_reads(name: &str) -> bool {
    ["is_", "as_", "eq", "wrapping_", "saturating_", "checked_"]
        .iter()
        .any(|it| name.starts_with(it))
        || "len ne lt le gt ge cmp partial_cmp contains starts_with ends_with deref index get \
            first last min max not from into unwrap_or copied cast branch hash borrow"
            .split(' ')
            .any(|it| it == name)
}

impl<'a> Pure<'a> {
    pub fn new(world: &'a World) -> Self {
        let known = world.defs().map(|_| AtomicU8::new(UNKNOWN)).collect();
        Pure { world, known }
    }

    /// Whether the end of the block changes nothing but the local that it assigns.
    pub fn ends(&self, body: &Body, data: &BlockData) -> bool {
        self.term(body, data, &mut Vec::new())
    }

    fn term(&self, body: &Body, data: &BlockData, open: &mut Vec<Def>) -> bool {
        let world = self.world;
        match &data.term {
            Term::Call { to: None, .. } => true,
            Term::Call {
                callee, args, dest, ..
            } => match callee.resolved() {
                _ if dest.is_indirect() => false,
                Some(def) if world.is_member(def) => self.func(def, open),
                Some(def) => {
                    let path = world.path(def).replace("std::collections", "");
                    let mut tys = args.iter().map(|it| world.operand_ty(body, it));
                    only_reads(world.name(def))
                        && !path.contains("std::")
                        && !path.contains("sync::")
                        && tys.all(|it| self.is_inert(it, open))
                }
                None => false,
            },
            Term::Drop { place, .. } => {
                let ty = world.place_ty(body, place);
                world.may_call().drops(ty).is_empty() && !world.hides_code(ty)
            }
            Term::Opaque(_) => false,
            _ => true,
        }
    }

    /// Another crate can only read a value of the type, also through the impls that come with it.
    fn is_inert(&self, ty: Ty, open: &mut Vec<Def>) -> bool {
        let world = self.world;
        let acts = |it| match world.ty(it) {
            TyKind::Ref(m, _) => *m == Mutability::Mut,
            kind => matches!(kind, TyKind::Closure(..) | TyKind::FnDef(..)),
        };
        let hooks = world.may_call().hooks(ty).iter();
        let mut hooks = hooks.filter(|&&it| only_reads(world.name(it)) && world.name(it) != "hash");
        !world.mentions(ty, &acts)
            && !world.hides_code(ty)
            && world.may_call().drops(ty).is_empty()
            && hooks.all(|&it| self.func(it, open))
    }

    /// A function that can call itself counts as one that acts.
    fn func(&self, def: Def, open: &mut Vec<Def>) -> bool {
        let known = &self.known[def.0 as usize];
        let state = known.load(Ordering::Relaxed);
        if state != UNKNOWN || open.contains(&def) {
            return state == YES;
        }
        let stores = |it: &Stmt| match &it.kind {
            StmtKind::Assign(_, Rvalue::ThreadLocal(_)) | StmtKind::CopyNonOverlapping(..) => true,
            StmtKind::Assign(to, _) | StmtKind::SetDiscriminant(to, _) => to.is_indirect(),
            StmtKind::StorageDead(_) => false,
        };
        open.push(def);
        let is_pure = self.world.body(def).is_some_and(|body| {
            !body.blocks.iter().any(|it| it.stmts.iter().any(stores))
                && body.blocks.iter().all(|it| self.term(&body, it, open))
        });
        open.pop();
        known.store(if is_pure { YES } else { NO }, Ordering::Relaxed);
        is_pure
    }
}
