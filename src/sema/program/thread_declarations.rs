//! The declarations of `Thread` and what goes with it. They also add to `Atomics` and to the `Lock` of the DOM, so they
//! count only in a program that needs them.

use super::{FileId, Files, Sym};
use crate::atom::Atom;
use crate::bind::SymbolId;
use crate::hir::ExprKind;
use crate::resolve::CodeHost;

pub const THREAD_DECLARATIONS_PATH: &[u8] = b"/$bun/types/threads.d.ts";

impl Files<'_> {
    /// The project's own check gets all of them, so it excuses the use of one that the build has left out.
    pub fn has_thread_declarations(&self) -> bool {
        self.has_thread_declarations
    }

    #[inline(never)]
    #[optimize(size)]
    fn has_free_name(
        &self,
        is_name: &dyn Fn(Atom) -> bool,
        counts: &dyn Fn(FileId) -> bool,
    ) -> bool {
        self.compiled_files().iter().any(|&code| {
            let hir = self.hir(code);
            counts(code)
                && (self.bound(code).free_idents.iter()).any(
                    |&(expr, _)| matches!(hir[expr].kind, ExprKind::Ident(name) if is_name(name)),
                )
        })
    }

    /// Those that the build takes. `None` if nothing needs the file.
    #[inline(never)]
    #[optimize(size)]
    fn choose_thread_declarations(
        &self,
        file: FileId,
        host: Option<&dyn CodeHost>,
    ) -> Option<Vec<(Atom, SymbolId)>> {
        let bound = self.bound(file);
        let locals = bound.table(bound.scopes[0].locals);
        // A check that compiles nothing has the file only if it is to count.
        if self.compiled_files().is_empty() {
            return Some(locals.to_vec());
        }
        let (thread, lock) = (self.atoms.intern(b"Thread"), self.atoms.intern(b"Lock"));
        let is_thread = |name| name == thread;
        let is_of_threads = |name| locals.iter().any(|it| it.0 == name);
        let is_undeclared = |name| is_of_threads(name) && !self.globals.contains_key(name);
        // In JavaScript that is not checked, an undeclared name can be a global of the program's own.
        let is_checked = |it| !self.module(it).facts.kind.is_js() || self.is_check_js(it);
        let is_own = |it| !self.module(it).is_from_external_library;
        let is_any = |_| true;
        let needs_thread = is_undeclared(thread)
            && self.has_free_name(&is_thread, &|it| is_own(it) && is_checked(it));
        let Some(facts) = host.and_then(|it| it.thread_facts(self)) else {
            return needs_thread.then(Vec::new);
        };
        let needs_classes = self.has_free_name(&is_undeclared, &is_checked)
            || facts.files_with_pattern.iter().any(|&it| is_checked(it))
            || (self.has_free_name(&is_undeclared, &is_any)
                && self.has_free_name(&is_thread, &is_any));
        if !(needs_classes || (facts.has_flag && self.has_free_name(&is_of_threads, &is_checked))) {
            return None;
        }
        // The use of `Thread` can still turn out to be in code that is left out.
        let mut chosen = Vec::new();
        for &(name, id) in locals {
            let is_needed = match is_undeclared(name) {
                true => needs_classes,
                false => name != lock || self.has_free_name(&|it| it == lock, &is_own),
            };
            if is_needed && (needs_thread || !facts.stored_names.contains(&self.atoms.bytes(name)))
            {
                chosen.push((name, id));
            }
        }
        Some(chosen)
    }

    /// After the globals of the other files are merged.
    pub(super) fn merge_thread_declarations(&mut self, file: FileId, host: Option<&dyn CodeHost>) {
        let Some(locals) = self.choose_thread_declarations(file, host) else {
            return;
        };
        self.has_thread_declarations = true;
        for (name, id) in locals {
            let own = Sym { file, id };
            let merged = match self.globals.get(name).copied() {
                Some(existing) if self.module(existing.file).is_lib() => {
                    self.merge_symbol(existing, own, false)
                }
                Some(_) => continue,
                None => self.get_merged_symbol(own),
            };
            self.globals.insert(name, merged);
        }
    }
}
