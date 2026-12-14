//! `Options::parses_leaves_when_checked`. The load only parses the head of a leaf (`Host::parse_head`). The task that
//! checks the file parses, binds and links all of it, so its trees exist for no longer than that task.

use super::{
    AliasSymbolLinks, FailedLookup, FileId, Files, ModuleSymbolLinks, Phase, Sym, TransientKind,
    WHOLE_COMPONENT, add_transient_symbols, few_in, has_conditional_or_mapped_type, is_nested,
    keep_list, rename_private_names, slice_in,
};
use crate::bind::{BindExtent, Decl, SymFlags, SymbolId};
use crate::hir::ArenaFew;
use crate::resolve::Host;
use crate::session::ArenaVec;
use crate::util::SharedSort;
use bun_core::current_work::{Step, working_on};
use bun_threading::Guarded;
use std::sync::atomic::Ordering;

/// What `Files::link` has in its tables for the other files. They have no room for symbols that it hasn't seen.
#[derive(Default)]
pub(super) struct LateLinks<'s> {
    aliases: ArenaFew<'s, LateAlias>,
    /// Indexes into `aliases`, by `SymbolId`.
    alias_of_symbol: ArenaFew<'s, u32>,
    /// In symbol order.
    modules: ArenaFew<'s, (SymbolId, ModuleSymbolLinks<'s>)>,
    /// In symbol order.
    decls: ArenaFew<'s, (Sym, &'s [(FileId, Decl)])>,
    pub(super) failed_lookups: &'s [FailedLookup<'s>],
}

pub(super) struct LateAlias {
    pub(super) links: AliasSymbolLinks,
    /// `Memo::symbol_flags`
    pub(super) flags: Option<SymFlags>,
}

impl<'s> Files<'s> {
    /// True if only the head of `file` is parsed. Only the task that checks `file` may ask while tasks run.
    pub fn awaits_parse(&self, file: FileId) -> bool {
        self.options.parses_leaves_when_checked && self.bound(file).extent == BindExtent::Unbound
    }

    #[inline(never)]
    pub(super) fn late_alias(&self, alias: Sym) -> Option<&LateAlias> {
        let links = &self.trees(alias.file).late_links;
        (links.aliases).get(*links.alias_of_symbol.get(alias.id.idx())? as usize)
    }

    #[inline(never)]
    pub(super) fn late_module_links(&self, module: Sym) -> Option<&ModuleSymbolLinks<'s>> {
        let modules = &self.trees(module.file).late_links.modules;
        let at = modules.binary_search_by_key(&module.id.0, |it| it.0.0);
        Some(&modules[at.ok()?].1)
    }

    pub(super) fn late_decls(&self, sym: Sym) -> Option<&&'s [(FileId, Decl)]> {
        let decls = &self.trees(sym.file).late_links.decls;
        let at = decls.binary_search_by_key(&sym.id.0, |it| it.0.id.0);
        Some(&decls[at.ok()?].1)
    }

    /// Parses, binds and links `file`, which `awaits_parse`. It adds atoms, so no checker with `Sharing::Finds` may be
    /// alive.
    ///
    /// # Safety
    /// No reference into the `ModuleTrees` of `file` may be alive on any thread.
    #[inline(never)]
    pub unsafe fn parse_leaf(&self, host: &dyn Host, file: FileId) {
        debug_assert!(self.awaits_parse(file) && self.phase == Phase::Linked);
        let (cell, arena) = (&self.modules[file.idx()], self.thread_arena());
        let (path, options) = (cell.file_name(), self.options.for_parsing());
        working_on(Step::Load, path, || {
            // SAFETY: caller contract.
            let trees = unsafe { &mut *cell.module.trees.get() };
            let mut hir = host.parse(arena, path, &trees.hir.text, &self.atoms, options);
            hir.text = std::mem::take(&mut trees.hir.text);
            hir.comments = Default::default();
            // Even if the parser has given up and the tree is empty: the merge took the file for a module.
            hir.has_module_syntax = true;
            let bound = Self::bind_parsed(arena, host, options, &self.atoms, path, &mut hir);
            rename_private_names(&mut hir, &bound, &self.atoms, path);
            if hir.has_errors {
                hir.references = std::mem::take(&mut trees.hir.references);
            } else if !hir.has_parse_diagnostics {
                debug_assert!(bound.specifiers[..] == trees.bound.specifiers[..]);
                debug_assert!(bound.ambient_modules.is_empty() && bound.export_stars.is_empty());
                debug_assert!(bound.classes_of_private_names.is_empty());
            }
            keep_list(self.session, &mut hir.diagnostics);
            keep_list(self.session, &mut hir.jsdoc_member_comments);
            keep_list(self.session, &mut hir.jsdoc_param_errors);
            (cell.has_conditional_or_mapped_type)
                .store(has_conditional_or_mapped_type(&hir), Ordering::Relaxed);
            (trees.hir, trees.bound) = (hir, bound);
            trees.transient_symbols = ArenaVec::new_in(arena);
        });

        let created = self.transient_symbols_of(file, self.transient_candidates_of(file));
        if created
            .iter()
            .any(|it| it.0.kind == TransientKind::Combined)
        {
            self.has_symbols_to_combine.store(true, Ordering::Relaxed);
        }
        // SAFETY: caller contract, and `created` doesn't borrow from the trees of `file`.
        add_transient_symbols(unsafe { &mut *cell.module.trees.get() }, created, arena);

        let links = self.link_leaf(file);
        // SAFETY: caller contract, and `links` doesn't borrow from the trees of `file`.
        unsafe { (*cell.module.trees.get()).late_links = links };
    }

    fn link_leaf(&self, file: FileId) -> LateLinks<'s> {
        let arena = self.thread_arena();
        let mut resolved = self.resolve_files(&[file], None, WHOLE_COMPONENT);
        let mut aliases = Vec::with_capacity(resolved.alias_links_in_order.len());
        let mut alias_of_symbol = vec![u32::MAX; self.bound(file).symbols.len()];
        for (alias, links) in resolved.alias_links_in_order {
            if alias.file == file {
                alias_of_symbol[alias.id.idx()] = aliases.len() as u32;
                aliases.push(LateAlias { links, flags: None });
            }
        }
        for (alias, flags) in resolved.symbol_flags_in_order {
            if alias.file == file {
                aliases[alias_of_symbol[alias.id.idx()] as usize].flags = Some(flags);
            }
        }
        let mut modules = Vec::new();
        for (module, links) in resolved.module_links {
            debug_assert!(
                module.file == file,
                "`link` has stored every other module's"
            );
            if module.file == file {
                modules.push((module.id, links));
            }
        }
        modules.shared_sort_unstable_by_key(|it| it.0.0);
        resolved.failed_lookups.retain(|it| it.file == file);
        (resolved.failed_lookups).shared_sort_by_key(|it| it.identifier);
        LateLinks {
            aliases: few_in(aliases, arena),
            alias_of_symbol: few_in(alias_of_symbol, arena),
            modules: few_in(modules, arena),
            decls: few_in(resolved.decls, arena),
            failed_lookups: slice_in(&resolved.failed_lookups, arena),
        }
    }

    /// Whether a module's export collisions are reported depends on who imports it. So its importers don't wait.
    /// Returns their `modules_with_nested_export_collisions`.
    pub(super) fn parse_importers_of_export_collisions(&mut self, host: &dyn Host) -> Vec<Sym> {
        if !self.options.parses_leaves_when_checked {
            return Vec::new();
        }
        let (files, nested) = (&*self, Guarded::new(Vec::new()));
        host.parallel(files.modules.len(), &|at| {
            let file = FileId(at as u32);
            if !files.awaits_parse(file) || !files.imports_export_collisions(file) {
                return;
            }
            // SAFETY: nothing else borrows the files, and the other threads read no leaf but their own.
            unsafe { files.parse_leaf(host, file) };
            for (id, links) in files.trees(file).late_links.modules.iter() {
                let module = Sym { file, id: *id };
                if is_nested(&(&module, links)) {
                    nested.lock().push(module);
                }
            }
        });
        std::mem::take(&mut *nested.lock())
    }

    fn imports_export_collisions(&self, file: FileId) -> bool {
        let hir = self.hir(file);
        let imports = hir.imports.iter().map(|it| (it.spec, it.mode));
        let exports = hir.exports.iter().map(|it| (it.spec, it.mode));
        let modules = imports.chain(exports).filter_map(|(spec, mode)| {
            self.module_of_specifier_as(file, spec, self.mode_of_import(file, mode))
        });
        let mut modules = modules.flat_map(|module| [module, self.module_value(module)]);
        modules.any(|module| !self.module_links(module).export_collisions.is_empty())
    }
}
