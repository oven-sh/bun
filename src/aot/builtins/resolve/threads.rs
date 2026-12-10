//! Finds out whether a program uses threads. The globals of the Thread API exist only if it does, so they resolve to no
//! built-in here, and the engine looks them up.

use super::SourceDialect;
use super::mention_use::MentionUse;
use super::resolver::Resolver;
use crate::builtins::table::{self, BuiltinId};
use bun_sema::atom::Atom;
use bun_sema::bind::{Binding, Parent};
use bun_sema::hir::{ExprId, ExprKind, MemberKey};

const GLOBALS: [BuiltinId; 4] = [
    BuiltinId::Thread,
    BuiltinId::Lock,
    BuiltinId::Condition,
    BuiltinId::ThreadLocal,
];
const THREAD: u8 = 1;

/// Each field has a bit for each of `GLOBALS`.
#[derive(Copy, Clone, Default, PartialEq, Eq, Debug)]
pub struct ThreadGlobals {
    used: u8,
    stored: u8,
}

impl ThreadGlobals {
    /// A program that stores a global of one of these names means its own.
    pub fn need_threads(self) -> bool {
        self.used & !self.stored != 0
    }

    pub fn add(&mut self, other: ThreadGlobals) {
        self.used |= other.used;
        self.stored |= other.stored;
    }
}

impl Resolver<'_, '_> {
    fn atoms_of_thread_globals(&self) -> [Option<Atom>; GLOBALS.len()] {
        GLOBALS.map(|id| self.input.names.atom_of(table::entry(id).name))
    }

    pub(super) fn collect_thread_globals(&mut self) {
        if self.input.dialect == SourceDialect::Runtime {
            return;
        }
        let (hir, bound) = (self.input.hir, self.input.bound);
        let atoms = self.atoms_of_thread_globals();
        for index in 0..self.computed.len() {
            let expr = self.computed[index];
            let (object, name) = match (hir[expr].kind, hir.member_key(expr)) {
                (ExprKind::Ident(name), _) => (None, name),
                (_, Some((object, MemberKey::Name(name)))) => (Some(object), name),
                _ => continue,
            };
            let Some(position) = atoms.iter().position(|&atom| atom == Some(name)) else {
                continue;
            };
            let bit = 1 << position;
            let outermost = self.outermost_assertion_of(expr);
            let is_global = match object {
                None => matches!(bound.binding(expr), Binding::Free),
                Some(object) => (self.value_of(object).or_else(|| self.held_value_of(object)))
                    .is_some_and(|value| value.path.id == BuiltinId::GlobalThis),
            };
            if !is_global || !self.is_evaluated(expr) {
                continue;
            }
            if bound.is_write_only_access(hir, outermost) {
                self.output.thread_globals.stored |= bit;
            } else if self.needs_thread_global(bit, expr, outermost) {
                self.output.thread_globals.used |= bit;
            }
        }
    }

    fn needs_thread_global(&self, bit: u8, expr: ExprId, outermost: ExprId) -> bool {
        match self.classify_use(expr) {
            MentionUse::Inspected => false,
            MentionUse::Called(_) => true,
            // `Lock` is also an interface of Web Locks, which libraries look at and nobody can construct.
            _ => {
                let parent = self.input.bound.parent_of_expr(outermost);
                bit == THREAD || matches!(parent, Parent::ClassExtends(_))
            }
        }
    }

    pub(super) fn note_thread_global_in_pattern(&mut self, holder: BuiltinId, name: Atom) {
        if holder == BuiltinId::GlobalThis && self.atoms_of_thread_globals()[0] == Some(name) {
            self.output.thread_globals.used |= THREAD;
        }
    }
}
