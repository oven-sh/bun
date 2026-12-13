//! The declarations of `Thread` and what goes with it. They also add to `Atomics` and to the `Lock` of the DOM, so they
//! count only in a program that needs them.

use super::{FileId, Files, Sym};
use crate::atom::Atom;
use crate::bind::SymbolId;
use crate::hir::ExprKind;

pub const THREAD_DECLARATIONS_PATH: &[u8] = b"/$bun/types/threads.d.ts";

impl Files<'_> {
    pub fn has_thread_declarations(&self) -> bool {
        self.has_thread_declarations
    }

    /// After the globals of the other files are merged.
    pub(super) fn merge_thread_declarations(&mut self, file: FileId) {
        let bound = self.bound(file);
        let locals: Vec<(Atom, SymbolId)> = bound.table(bound.scopes[0].locals).to_vec();
        let undeclared: Vec<Atom> = (locals.iter().map(|&(name, _)| name))
            .filter(|&name| !self.globals.contains_key(name))
            .collect();
        let names_one = |&code: &FileId| {
            let hir = self.hir(code);
            (self.bound(code).free_idents.iter()).any(|&(expr, _)| {
                matches!(hir[expr].kind, ExprKind::Ident(name) if undeclared.contains(&name))
            })
        };
        // A check that compiles nothing has the file only if it is to count.
        let compiled = self.compiled_files();
        if !compiled.is_empty() && !compiled.iter().any(names_one) {
            return;
        }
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
