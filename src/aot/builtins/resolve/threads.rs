//! Finds out whether a file uses threads. The globals of the Thread API exist only in a program that does, so they resolve
//! to no built-in here, and the engine looks them up.

use super::SourceDialect;
use super::mention_use::MentionUse;
use super::resolver::Resolver;
use crate::builtins::table::{self, BuiltinId};
use bun_sema::atom::Atom;
use bun_sema::bind::{Binding, Parent};
use bun_sema::hir::{ExprId, ExprKind, MemberKey};

/// The globals that are not the same with and without threads.
const GLOBALS: [BuiltinId; 6] = [
    BuiltinId::Thread,
    BuiltinId::Lock,
    BuiltinId::Condition,
    BuiltinId::ThreadLocal,
    BuiltinId::ConcurrentAccessError,
    BuiltinId::Atomics,
];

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
            let is_global = match object {
                None => matches!(bound.binding(expr), Binding::Free),
                Some(object) => (self.value_of(object).or_else(|| self.held_value_of(object)))
                    .is_some_and(|value| value.path.id == BuiltinId::GlobalThis),
            };
            if !is_global || !self.is_evaluated(expr) {
                continue;
            }
            self.output.mentions_that_observe_threads.push(Some(expr));
            let outermost = self.outermost_assertion_of(expr);
            if bound.is_write_only_access(hir, outermost) {
                self.output.thread_globals.stored |= 1 << position;
            } else if self.needs_threads(GLOBALS[position], expr, outermost) {
                self.output.thread_globals.used |= 1 << position;
            }
        }
    }

    fn needs_threads(&self, global: BuiltinId, expr: ExprId, outermost: ExprId) -> bool {
        match (global, self.classify_use(expr)) {
            (BuiltinId::Atomics, _) | (_, MentionUse::Inspected) => false,
            (BuiltinId::Lock, MentionUse::Called(_)) => true,
            // It is also an interface of Web Locks, which libraries look at and nobody can construct.
            (BuiltinId::Lock, _) => {
                let parent = self.input.bound.parent_of_expr(outermost);
                matches!(parent, Parent::ClassExtends(_))
            }
            _ => true,
        }
    }

    pub(super) fn note_thread_global_in_pattern(&mut self, holder: BuiltinId, name: Atom) {
        if holder != BuiltinId::GlobalThis {
            return;
        }
        let atoms = self.atoms_of_thread_globals();
        let Some(position) = atoms.iter().position(|&atom| atom == Some(name)) else {
            return;
        };
        self.output.mentions_that_observe_threads.push(None);
        if !matches!(GLOBALS[position], BuiltinId::Atomics | BuiltinId::Lock) {
            self.output.thread_globals.used |= 1 << position;
        }
    }
}
