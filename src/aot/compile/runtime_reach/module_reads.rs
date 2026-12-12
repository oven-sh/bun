use bun_sema::atom::Atom;
use bun_sema::bind::{Binding, Bound, Decl, Parent, SymbolId};
use bun_sema::file_analysis::FileAnalysis;
use bun_sema::hir::{
    self, ExprId, ExprKind, Flags, MemberKey, PatId, PatKind, PropKey, StmtKind, UnOp,
};
use bun_sema::import_sites::ImportSiteKind;
use bun_sema::program::{FileId, Files};
use smallvec::SmallVec;

use super::super::program_reach::{find_parent_past_casts, is_only_read};
use crate::builtins::RuntimeModule;
use crate::modules::{ModuleGraph, ModuleRef, SiteAnswer};

pub(super) type ExportNames = SmallVec<[Atom; 8]>;

pub(super) struct ModuleRead {
    pub module: RuntimeModule,
    pub names: Option<ExportNames>,
}

enum ModuleObjectUse {
    ReadsNames,
    StoredIn(SymbolId),
    Escapes,
}

struct FileReader<'a, 's> {
    hir: &'a hir::File<'s>,
    bound: &'a Bound<'s>,
    analysis: &'a FileAnalysis<'s>,
}

impl FileReader<'_, '_> {
    fn add_pattern_names(&self, pattern: PatId, names: &mut ExportNames) -> ModuleObjectUse {
        let hir = self.hir;
        let PatKind::Object(properties) = hir[pattern].kind else {
            return ModuleObjectUse::Escapes;
        };
        for property in properties.iter() {
            match hir[property].key {
                PropKey::Name(name) if !hir[property].is_rest => names.push(name),
                _ => return ModuleObjectUse::Escapes,
            }
        }
        ModuleObjectUse::ReadsNames
    }

    fn add_member_names(&self, object: ExprId, names: &mut ExportNames) -> ModuleObjectUse {
        let (hir, bound) = (self.hir, self.bound);
        let (object, parent) = find_parent_past_casts(hir, bound, object);
        let is_seen = match parent {
            Parent::Expr(user) => match (hir.member_key(user), hir[user].kind) {
                (Some((holder, MemberKey::Name(name))), _) if holder == object => {
                    names.push(name);
                    is_only_read(hir, bound, user) && !bound.is_stored_to(hir, user)
                }
                (None, ExprKind::Unary { op, .. }) => {
                    matches!(op, UnOp::Not | UnOp::Typeof | UnOp::Void)
                }
                _ => false,
            },
            Parent::VarInit(declaration) => {
                let pattern = hir[declaration].pat;
                if !matches!(hir[pattern].kind, PatKind::Ident(_)) {
                    return self.add_pattern_names(pattern, names);
                }
                return match bound.initialized_binding(pattern) {
                    Binding::Symbol(variable)
                        if bound.is_stable_binding(variable)
                            && !hir[declaration].flags.contains(Flags::EXPORT) =>
                    {
                        ModuleObjectUse::StoredIn(variable)
                    }
                    _ => ModuleObjectUse::Escapes,
                };
            }
            Parent::Stmt(statement) => matches!(hir[statement].kind, StmtKind::Expr(_)),
            _ => false,
        };
        match is_seen {
            true => ModuleObjectUse::ReadsNames,
            false => ModuleObjectUse::Escapes,
        }
    }

    fn has_only_expression_references(&self, variable: SymbolId) -> bool {
        let bound = self.bound;
        !bound.is_visible_to_eval(variable)
            && !bound.is_named_by_export(variable)
            && !bound.runtime.is_named_implicitly(variable)
    }

    fn is_evaluated_reference(&self, reference: ExprId) -> bool {
        self.bound.is_evaluated_ident(reference)
            && !self.analysis.decisions.is_dead_expr(reference)
            && !self.bound.is_in_type_query(reference)
    }
}

pub(super) fn find_module_reads(
    application: &Files<'_>,
    graph: &ModuleGraph,
    file: FileId,
) -> Vec<ModuleRead> {
    let reader = FileReader {
        hir: application.hir(file),
        bound: application.bound(file),
        analysis: application.analysis(file),
    };
    let (hir, bound) = (reader.hir, reader.bound);
    let mut reads: Vec<ModuleRead> = Vec::new();
    let mut holders: SmallVec<[(SymbolId, usize); 8]> = SmallVec::new();
    for site in reader.analysis.import_sites {
        let Some(SiteAnswer::Module(ModuleRef::Runtime(module))) =
            graph.find_site_answer(file, site.kind)
        else {
            continue;
        };
        let mut names = ExportNames::new();
        let mut held_by: SmallVec<[Option<SymbolId>; 2]> = SmallVec::new();
        let is_seen = match site.kind {
            ImportSiteKind::Import(import) => {
                let clause = &hir[import];
                let named = clause.named.iter().filter(|&it| !hir[it].type_only);
                names.extend(named.map(|it| hir[it].imported));
                if clause.default.is_some() {
                    held_by.push(bound.declared_symbol(Decl::ImportDefault(import)).some());
                }
                if clause.namespace.is_some() {
                    held_by.push(bound.declared_symbol(Decl::ImportNamespace(import)).some());
                }
                clause.phase == hir::ImportPhase::Evaluation
            }
            ImportSiteKind::ExportFrom(export) if !hir[export].type_only => {
                let items = hir[export].items.iter().filter(|&it| !hir[it].type_only);
                names.extend(items.map(|it| hir[it].local));
                true
            }
            ImportSiteKind::Require(call) | ImportSiteKind::ImportMetaRequire(call) => {
                match reader.add_member_names(call, &mut names) {
                    ModuleObjectUse::ReadsNames => true,
                    ModuleObjectUse::StoredIn(variable) => {
                        held_by.push(Some(variable));
                        true
                    }
                    ModuleObjectUse::Escapes => false,
                }
            }
            _ => false,
        };
        let are_holders_seen = held_by.iter().all(|&holder| {
            holder.is_some_and(|holder| reader.has_only_expression_references(holder))
        });
        if is_seen && are_holders_seen {
            holders.extend(held_by.into_iter().flatten().map(|it| (it, reads.len())));
        }
        reads.push(ModuleRead {
            module,
            names: (is_seen && are_holders_seen).then_some(names),
        });
    }
    if !holders.is_empty() {
        for reference in (0..hir.exprs.len() as u32).map(ExprId) {
            if !matches!(hir[reference].kind, ExprKind::Ident(_)) {
                continue;
            }
            let Binding::Symbol(symbol) = bound.binding(reference) else {
                continue;
            };
            for &(_, index) in holders.iter().filter(|holder| holder.0 == symbol) {
                let read = &mut reads[index];
                if let Some(names) = &mut read.names
                    && reader.is_evaluated_reference(reference)
                    && !matches!(
                        reader.add_member_names(reference, names),
                        ModuleObjectUse::ReadsNames
                    )
                {
                    read.names = None;
                }
            }
        }
    }
    for read in &mut reads {
        read.names.take_if(|names| names.is_empty());
    }
    reads
}
