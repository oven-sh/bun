#[cfg(test)]
mod tests;

use super::ModuleRef;
use super::bindings::{
    AccessedModule, AnswerMember, Candidates, ExportBinding, ExportLookup, ExportOrigin, ExportUse,
    Holder, ImportBinding, ModuleExport, ModuleRequest, NO_STAR_PLACE, RequiredName, SiteAnswer,
    SpelledModule, StarExport, SyntheticExport, SyntheticExportId,
};
use super::commonjs_exports::CommonJsExports;
use super::compare_code_units;
use super::deferred_exports::mirrors_an_object;
use super::failures::{ModuleFailure, ModuleFailureId};
use super::imports::NamedMember;
use super::instances::InstanceLayout;
use super::interop::{Interop, ModuleKind};
use super::known_members::list_data_linked_by_names_alone;
use super::order::SiteKey;
use super::plan::{Member, Plan, PlanStage, StoredSite};
use super::unread_exports::remove_unread_data_exports;
use super::wrapped::WrappedModules;
use crate::builtins::RuntimeModule;
use crate::ir::generated::ModuleRequestKind;
use crate::ir::parallel::{InParallel, for_each_mut};
use crate::load::sources::parsed_source;
use crate::test_runs::runs_unseen_code;
use bun_sema::atom::{Atom, Interner, known};
use bun_sema::bind::{MemberStores, SymbolId};
use bun_sema::components::strongly_connected_components;
use bun_sema::hir::{ExprId, FnId, PatId};
use bun_sema::import_sites::{ImportSiteKind, JsxImport};
use bun_sema::program::{FileId, Files, Sym};
use bun_sema::resolve::ExternalKind;
use bun_sema::util::{FxHashMap, FxHashSet, SharedSort, find_by_key};
use bun_sort::SortByNumber;
use core::ops::Range;
use std::sync::OnceLock;

#[derive(Clone, PartialEq, Eq, Debug)]
pub(super) enum StoredSiteAnswer {
    Module(ModuleRef),
    AllModules,
    Candidates(Range<u32>),
    Failed(ModuleFailureId),
    Erased,
}

pub struct ModuleGraph {
    pub(super) row_by_file: Vec<Option<u32>>,
    pub(super) rows: Vec<FileRow>,
    pub(super) record_files: Vec<FileId>,
    pub(super) left_out_files: Vec<FileId>,
    pub(super) placeholder_files: Vec<FileId>,
    pub(super) left_out_inner_modules: Vec<(FileId, FnId)>,
    pub(super) other_modules: Vec<ModuleRef>,
    pub(super) external_kinds: Vec<((FileId, Atom), ExternalKind)>,
    pub(super) runs_code_out_of_sight: bool,
    pub(super) may_run_unseen_code: OnceLock<bool>,
    pub(super) synthetic_exports: Vec<SyntheticExport>,
    pub(super) errors: Vec<ModuleFailure>,
    pub(super) failures: Vec<ModuleFailure>,
    pub(super) load_failures: Vec<(FileId, ModuleFailureId)>,
    pub(super) files_that_sites_name: Vec<bool>,
    pub(super) mocked_library_modules: Vec<RuntimeModule>,
    pub(super) wrapped: WrappedModules,
    pub(super) commonjs_exports: CommonJsExports,
    pub(super) plan: Plan,
    pub(super) member_stores: Vec<OnceLock<MemberStores>>,
    pub(super) instance_layouts: Vec<OnceLock<InstanceLayout>>,
    pub(super) reexport_paths: super::reexport_paths::GuardedReexportPaths,
    pub(super) data_linked_by_names_alone: Box<[FileId]>,
    pub(super) forms_require_checks_first: Vec<(FileId, FileId)>,
    /// The ES modules of the files that are compiled as CommonJS files too.
    pub(super) module_forms: Box<[FileId]>,
    pub(super) folders_of_databases: Vec<FileId>,
    pub(super) star_names_left_out: StarNamesLeftOut,
    pub(super) names_laid_on_object_prototype: Vec<Box<[u8]>>,
    pub(super) enums_stored_into: OnceLock<FxHashSet<Sym>>,
}

#[derive(Default)]
pub(super) struct StarNamesLeftOut {
    pub names: FxHashSet<Atom>,
    pub files: Vec<FileId>,
}

const fn assert_send_and_sync<T: Send + Sync + 'static>() {}

const _: () = assert_send_and_sync::<ModuleGraph>();

pub(super) struct FileRow {
    pub file: FileId,
    pub interop: Interop,
    pub runtime_module: Option<RuntimeModule>,
    pub is_library: bool,
    pub has_dynamic_names: bool,
    pub has_top_level_await: bool,
    pub has_no_side_effects: bool,
    pub requests: Vec<ModuleRequest>,
    pub sites: Vec<(ImportSiteKind, StoredSiteAnswer)>,
    pub spellings: Vec<SpelledModule>,
    pub imports: Vec<(SymbolId, ImportBinding)>,
    pub members: Vec<(ExprId, ImportBinding)>,
    pub accessed: Vec<(ExprId, AccessedModule)>,
    pub fixed_members: Vec<(ExprId, (ModuleRef, Member))>,
    pub namespaces_spread: Vec<(ExprId, Vec<(Atom, SymbolId)>)>,
    pub named_members: Vec<((ModuleRef, Atom), NamedMember<ImportBinding>)>,
    pub jsx: Vec<(JsxImport, ImportBinding)>,
    pub namespace_values: Vec<ModuleRef>,
    pub evaluating_sites: Vec<(SiteKey, StoredSite)>,
    pub unread_sites: Vec<(ExprId, bool)>,
    pub destructured_holders: Vec<(ExprId, (SymbolId, ModuleRef))>,
    pub patterns_of_import_calls: Vec<(PatId, ModuleRef)>,
    pub members_of_import_calls: Vec<ExprId>,
    pub owners_behind_import_calls: Vec<(FileId, FileId)>,
    pub holders: Vec<Holder>,
    pub holders_by_call: OnceLock<Vec<u32>>,
    pub answer_members: Vec<(ExprId, AnswerMember)>,
    pub names_read_on_answers: Vec<(SymbolId, Atom)>,
    pub exports: Vec<ModuleExport>,
    pub ambiguous_names: Vec<Atom>,
    pub unread_exports: Vec<SymbolId>,
    pub names_left_out: Vec<Atom>,
    pub is_left_to_loader: bool,
    pub required_names: Vec<RequiredName>,
    pub names_searched_behind_stars: Vec<(FileId, Atom)>,
    pub handed_on: Vec<(Atom, (ModuleRef, Atom))>,
    pub named_by_stars: Vec<FileId>,
    pub names_from_stars: Vec<Atom>,
    pub names_of_unlisted_stars: Vec<(Atom, FileId)>,
    pub names_of_dynamic_stars: OnceLock<Vec<(Atom, FileId)>>,
    pub requests_by_target: OnceLock<Vec<(FileId, u32)>>,
    pub name_stars: Vec<(Atom, FileId)>,
    pub reaches_mock: bool,
}

/// The names that the files list which another has `export *` of, each with such a file. Sorted.
pub struct NamesByStar(Vec<(Atom, FileId)>);

impl NamesByStar {
    pub fn files_that_list(&self, name: Atom) -> impl Iterator<Item = FileId> + '_ {
        find_all(&self.0, name).iter().map(|&(_, file)| file)
    }
}

fn find_all(entries: &[(Atom, FileId)], name: Atom) -> &[(Atom, FileId)] {
    let start = entries.partition_point(|it| it.0.0 < name.0);
    let end = entries.partition_point(|it| it.0.0 <= name.0);
    &entries[start..end]
}

pub(super) type FindExportUse<'a> = &'a (dyn Fn(FileId, &ModuleExport) -> ExportUse + Sync);

pub(super) fn retain_used_exports(
    exports: &mut Vec<ModuleExport>,
    file: FileId,
    find_use: FindExportUse<'_>,
) {
    exports.retain_mut(|export| {
        let export_use = find_use(file, export);
        export.is_read_from_object = export_use == ExportUse::ReadFromObject;
        export_use != ExportUse::None
    });
}

fn is_among(files: &[FileId], module: ModuleRef) -> bool {
    match module {
        ModuleRef::File(file)
        | ModuleRef::Inner { file, .. }
        | ModuleRef::Facade(file)
        | ModuleRef::Check(file) => !files.is_empty() && files.binary_search(&file).is_ok(),
        ModuleRef::Runtime(_) | ModuleRef::External { .. } => false,
    }
}

fn external_key(key: (FileId, Atom)) -> (FileId, u32) {
    (key.0, key.1.0)
}

fn spelled_in<'a>(row: &'a FileRow, range: &Range<u32>) -> &'a [SpelledModule] {
    &row.spellings[range.start as usize..range.end as usize]
}

fn add_seen_namespaces(file: &FileRow, seen: &mut Vec<ModuleRef>) {
    seen.extend_from_slice(&file.namespace_values);
    for (site, answer) in &file.sites {
        match (site, answer) {
            (ImportSiteKind::ImportCall(_), StoredSiteAnswer::Module(module)) => seen.push(*module),
            (ImportSiteKind::ImportCall(_), StoredSiteAnswer::Candidates(range)) => {
                seen.extend(spelled_in(file, range).iter().map(|spelled| spelled.module));
            }
            _ => {}
        }
    }
    for export in &file.exports {
        if let ExportBinding::Namespace { module, .. } = export.binding {
            seen.push(module);
        }
    }
}

impl ModuleGraph {
    pub fn kind(&self, file: FileId) -> ModuleKind {
        self.row(file).interop.kind
    }

    pub fn interop(&self, module: ModuleRef) -> Interop {
        match module {
            ModuleRef::File(file) => self.row(file).interop,
            ModuleRef::Inner { .. } => Interop::INNER_MODULE,
            ModuleRef::Facade(file) if self.commonjs_exports.has_capturing_facade(file) => {
                Interop {
                    export_rule: self.row(file).interop.export_rule,
                    ..Interop::ES_MODULE
                }
            }
            ModuleRef::Facade(_) | ModuleRef::Check(_) => Interop::ES_MODULE,
            ModuleRef::Runtime(_) => Interop::RUNTIME,
            ModuleRef::External { .. } => {
                let kind = self.external_kind(module);
                debug_assert!(kind.is_some(), "an external module without a recorded kind");
                Interop::of_external(kind.unwrap_or(ExternalKind::UncompiledCode))
            }
        }
    }

    pub fn importer_of_external(&self, importer: FileId, _specifier: Atom) -> FileId {
        importer
    }

    pub fn runs_code_out_of_sight(&self) -> bool {
        self.runs_code_out_of_sight
    }

    pub(crate) fn may_run_unseen_code(&self, files: &Files<'_>) -> bool {
        *self.may_run_unseen_code.get_or_init(|| {
            let compiled = files.compiled_files().iter().copied();
            let mut of_program =
                compiled.filter(|&file| self.is_code_of_program(ModuleRef::File(file)));
            of_program.any(|file| {
                parsed_source(files, file).is_some_and(|source| {
                    source.builtins.mentions_evaluator()
                        || source.builtins.may_call_unnamed_evaluator()
                        || runs_unseen_code(source)
                })
            })
        })
    }

    pub fn importers_of_uncompiled_code(&self) -> Vec<FileId> {
        let uncompiled = (self.external_kinds.iter())
            .filter(|(_, kind)| *kind == ExternalKind::UncompiledCode)
            .map(|&((importer, _), _)| importer);
        let mut importers: Vec<FileId> = uncompiled.collect();
        importers.shared_sort_unstable();
        importers.dedup();
        importers
    }

    pub fn external_kind(&self, module: ModuleRef) -> Option<ExternalKind> {
        let key = match module {
            ModuleRef::External {
                importer,
                specifier,
                ..
            } => external_key((importer, specifier)),
            _ => return None,
        };
        let kinds = &self.external_kinds;
        let index = kinds.binary_search_by_key(&key, |entry| external_key(entry.0));
        index.ok().map(|index| kinds[index].1)
    }

    pub fn requests(&self, file: FileId) -> &[ModuleRequest] {
        &self.row(file).requests
    }

    /// The places in `requests` of those whose target is the file `target` or its facade.
    pub fn request_places(&self, importer: FileId, target: FileId) -> impl Iterator<Item = u32> {
        let row = self.row(importer);
        let by_target = row.requests_by_target.get_or_init(|| {
            let requests = (0..).zip(&row.requests);
            let mut by_target: Vec<(FileId, u32)> = requests
                .filter_map(|(index, request)| match request.target {
                    ModuleRef::File(target) | ModuleRef::Facade(target) => Some((target, index)),
                    _ => None,
                })
                .collect();
            by_target.shared_sort_unstable_by_key(|&entry| entry);
            by_target
        });
        let start = by_target.partition_point(|entry| entry.0 < target);
        let found = by_target[start..]
            .iter()
            .take_while(move |entry| entry.0 == target);
        found.map(|entry| entry.1)
    }

    /// The loader binds some statements of test files at run time: those are no requests.
    pub fn requests_transitively(&self, importer: FileId, target: FileId) -> bool {
        let mut left = vec![importer];
        let mut is_reached: FxHashSet<FileId> = FxHashSet::default();
        while let Some(file) = left.pop() {
            if file == target {
                return true;
            }
            if let Some(row) = self.find_row(file).filter(|_| is_reached.insert(file)) {
                left.extend(row.requests.iter().filter_map(|it| match it.target {
                    ModuleRef::File(file) | ModuleRef::Facade(file) => Some(file),
                    _ => None,
                }));
            }
        }
        false
    }

    pub fn commonjs(&self) -> &CommonJsExports {
        &self.commonjs_exports
    }

    pub fn wrapped(&self) -> &WrappedModules {
        &self.wrapped
    }

    pub fn site_answer(&self, file: FileId, site: ImportSiteKind) -> SiteAnswer<'_> {
        let answer = self.find_site_answer(file, site);
        answer.expect("no live import site at this node")
    }

    pub fn find_site_answer(&self, file: FileId, site: ImportSiteKind) -> Option<SiteAnswer<'_>> {
        let row = self.find_row(file)?;
        let sites = &row.sites;
        let index = sites.binary_search_by_key(&site, |&(kind, _)| kind).ok()?;
        Some(match &sites[index].1 {
            StoredSiteAnswer::Module(module) => SiteAnswer::Module(*module),
            StoredSiteAnswer::AllModules => SiteAnswer::Computed(Candidates::All),
            StoredSiteAnswer::Candidates(range) => {
                SiteAnswer::Computed(Candidates::Modules(spelled_in(row, range)))
            }
            StoredSiteAnswer::Failed(failure) => SiteAnswer::Failed(*failure),
            StoredSiteAnswer::Erased => SiteAnswer::Erased,
        })
    }

    pub fn import_binding(&self, file: FileId, symbol: SymbolId) -> ImportBinding {
        let imports = &self.row(file).imports;
        let (Some(first), Some(last)) = (imports.first(), imports.last()) else {
            return ImportBinding::Local;
        };
        if symbol < first.0 || symbol > last.0 {
            return ImportBinding::Local;
        }
        match imports.get((symbol.0 - first.0.0) as usize) {
            Some(&(import, binding)) if import == symbol => binding,
            Some(_) | None => find_by_key(imports, symbol).unwrap_or(ImportBinding::Local),
        }
    }

    pub fn member_binding(&self, file: FileId, member: ExprId) -> Option<ImportBinding> {
        let row = self.row(file);
        let members = &row.members;
        let index = members
            .binary_search_by_key(&member, |&(member, _)| member)
            .ok()?;
        let accessed = row.accessed[index].1;
        let is_namespace = accessed.request_kind == ModuleRequestKind::Import
            || self.interop(accessed.module).kind != ModuleKind::CommonJs;
        is_namespace.then_some(members[index].1)
    }

    pub fn is_member_of_import(&self, file: FileId, member: ExprId) -> bool {
        let accessed = &self.row(file).accessed;
        let index = accessed.binary_search_by_key(&member, |&(member, _)| member);
        index.is_ok_and(|index| accessed[index].1.request_kind == ModuleRequestKind::Import)
    }

    pub fn find_module_accessed(&self, file: FileId, member: ExprId) -> Option<ModuleRef> {
        let accessed = &self.row(file).accessed;
        let index = accessed
            .binary_search_by_key(&member, |&(member, _)| member)
            .ok()?;
        Some(accessed[index].1.module)
    }

    pub(super) fn find_stored_site(&self, file: FileId, key: SiteKey) -> Option<StoredSite> {
        find_by_key(&self.find_row(file)?.evaluating_sites, key)
    }

    pub fn holders(&self, file: FileId) -> &[Holder] {
        debug_assert!(
            self.plan.stage != PlanStage::Open,
            "a shape has changed since the holders were settled"
        );
        &self.row(file).holders
    }

    pub fn jsx_binding(&self, file: FileId, import: JsxImport) -> ImportBinding {
        let mut bindings = self.row(file).jsx.iter();
        let binding = bindings.find(|(bound_import, _)| *bound_import == import);
        binding.expect("a JSX import that is not in use").1
    }

    pub fn leave_out_files(&mut self, files: &[FileId], in_parallel: InParallel<'_>) {
        for row in &mut self.rows {
            row.has_no_side_effects = false;
        }
        if files.is_empty() {
            return self.finish_plan(in_parallel);
        }
        self.plan.reopen();
        self.placeholder_files = self.find_placeholder_files(files);
        self.pass_requests_through(files);
        self.left_out_files = files.to_vec();
        let synthetic_exports = &self.synthetic_exports;
        let is_left_out = |module: ModuleRef| is_among(files, module);
        let leads_to_left_out_file = |binding: ExportBinding| match binding {
            ExportBinding::Variable(symbol) => is_left_out(ModuleRef::File(symbol.file)),
            ExportBinding::Synthetic(id) => is_left_out(synthetic_exports[id.0 as usize].module),
            ExportBinding::Namespace { module, .. } | ExportBinding::Indirect { module, .. } => {
                is_left_out(module)
            }
        };
        for row in &mut self.rows {
            row.exports
                .retain(|export| !leads_to_left_out_file(export.binding));
            row.required_names.retain(|name| !is_left_out(name.module));
        }
        for &file in &self.placeholder_files {
            let index = self.row_by_file[file.idx()].expect("a placeholder has a row");
            let row = &mut self.rows[index as usize];
            row.exports.clear();
            row.required_names.clear();
            row.has_top_level_await = false;
        }
        let placeholder_files = &self.placeholder_files;
        self.record_files.retain(|file| {
            files.binary_search(file).is_err() || placeholder_files.binary_search(file).is_ok()
        });
        self.other_modules.retain(|module| match *module {
            ModuleRef::External { importer, .. } => files.binary_search(&importer).is_err(),
            _ => true,
        });
        self.finish_plan(in_parallel);
    }

    pub fn limit_requests(&mut self, keeps: impl Fn(ModuleRef, &ModuleRequest) -> bool) {
        self.plan.reopen();
        for row in &mut self.rows {
            let module = ModuleRef::File(row.file);
            row.requests.retain(|request| keeps(module, request));
            let requests = &row.requests;
            row.required_names.retain(|name| {
                !matches!(name.module, ModuleRef::External { .. })
                    || requests.iter().any(|it| it.target == name.module)
            });
        }
        let plan = &mut self.plan;
        #[allow(clippy::needless_collect)]
        let inner_modules: Vec<ModuleRef> = plan
            .inner_modules()
            .iter()
            .map(|&(file, callback)| ModuleRef::Inner { file, callback })
            .collect();
        for (module, requests) in inner_modules.into_iter().zip(&mut plan.inner_requests) {
            requests.retain(|request| keeps(module, request));
        }
    }

    pub fn add_imports(&mut self, imports: &[(FileId, ModuleRef)]) {
        self.plan.reopen();
        for &(importer, target) in imports {
            let index = self.row_by_file[importer.idx()].expect("an importer has a row");
            let requests = &mut self.rows[index as usize].requests;
            let is_asked = |request: &ModuleRequest| {
                request.target == target && request.kind() == ModuleRequestKind::Import
            };
            if !requests.iter().any(is_asked) {
                requests.push(ModuleRequest::import(target));
            }
        }
    }

    pub fn leave_out_inner_modules(&mut self, modules: &[ModuleRef]) {
        let mut left_out: Vec<(FileId, FnId)> = modules
            .iter()
            .filter_map(|&module| match module {
                ModuleRef::Inner { file, callback } => Some((file, callback)),
                _ => None,
            })
            .collect();
        left_out.shared_sort_unstable();
        self.limit_requests(|_, request| match request.target {
            ModuleRef::Inner { file, callback } => {
                left_out.binary_search(&(file, callback)).is_err()
            }
            _ => true,
        });
        self.left_out_inner_modules = left_out;
    }

    fn find_placeholder_files(&self, left_out_files: &[FileId]) -> Vec<FileId> {
        let row_of = |file: FileId| self.row_by_file.get(file.idx()).copied().flatten();
        let mut imported: Vec<Vec<u32>> = vec![Vec::new(); self.rows.len()];
        let of_files = self.rows.iter().map(|row| (row.file, &row.requests));
        let inner_modules = self.plan.inner_modules().iter().map(|&(file, _)| file);
        for (importer, requests) in of_files.chain(inner_modules.zip(&self.plan.inner_requests)) {
            let Some(importer) = row_of(importer) else {
                continue;
            };
            let imports = requests
                .iter()
                .filter(|it| it.kind() == ModuleRequestKind::Import);
            imported[importer as usize].extend(imports.filter_map(
                |request| match request.target {
                    ModuleRef::File(target) => row_of(target),
                    _ => None,
                },
            ));
        }
        let (component_of, components) = strongly_connected_components(&imported);
        let mut has_file_that_runs = vec![false; components.len()];
        for (row, &component) in self.rows.iter().zip(&component_of) {
            has_file_that_runs[component as usize] |=
                left_out_files.binary_search(&row.file).is_err();
        }
        let is_on_cycle_with_file_that_runs = |&file: &FileId| {
            row_of(file).is_some_and(|row| has_file_that_runs[component_of[row as usize] as usize])
        };
        let files = left_out_files.iter().copied();
        files.filter(is_on_cycle_with_file_that_runs).collect()
    }

    pub fn is_placeholder(&self, file: FileId) -> bool {
        !self.placeholder_files.is_empty() && self.placeholder_files.binary_search(&file).is_ok()
    }

    /// For each file that passes its requests on to its importers, the requests that its imports lead to, each once, in the order of a depth-first search.
    fn find_forwarded_requests(
        &self,
        left_out_files: &[FileId],
    ) -> FxHashMap<FileId, Vec<ModuleRequest>> {
        let is_left_out = |file: FileId| left_out_files.binary_search(&file).is_ok();
        let files = left_out_files.iter().copied();
        let has_row = |file: FileId| {
            self.row_by_file
                .get(file.idx())
                .is_some_and(|it| it.is_some())
        };
        let files: Vec<FileId> = files
            .filter(|&file| has_row(file) && !self.is_placeholder(file))
            .collect();
        let nodes: FxHashMap<FileId, u32> = files.iter().copied().zip(0..).collect();
        let node_of = |request: &ModuleRequest| match request.target {
            ModuleRef::File(target) => nodes.get(&target).copied(),
            _ => None,
        };
        let imports = |file: FileId| {
            let requests = self.requests(file).iter();
            requests.filter(|request| request.kind() == ModuleRequestKind::Import)
        };
        let edges: Vec<Vec<u32>> = files
            .iter()
            .map(|&file| {
                let mut edges: Vec<u32> = imports(file).filter_map(node_of).collect();
                edges.shared_sort_unstable();
                edges.dedup();
                edges
            })
            .collect();
        let (component_of, components) = strongly_connected_components(&edges);
        let mut passed_on: Vec<Vec<ModuleRequest>> = vec![Vec::new(); files.len()];
        let mut pending: Vec<&ModuleRequest> = Vec::new();
        // A component comes after those that it imports, so only a file of the same component has no list yet.
        for component in &components {
            for &node in component {
                let mut found = Vec::new();
                let (mut met, mut seen) = (FxHashSet::default(), FxHashSet::default());
                seen.insert(node);
                pending.extend(imports(files[node]).rev());
                while let Some(request) = pending.pop() {
                    match node_of(request) {
                        Some(next) if component_of[next as usize] == component_of[node] => {
                            if seen.insert(next as usize) {
                                pending.extend(imports(files[next as usize]).rev());
                            }
                        }
                        Some(next) => {
                            let more = passed_on[next as usize].iter();
                            found.extend(more.filter(|request| met.insert(request.target)));
                        }
                        None => match request.target {
                            ModuleRef::External { importer, .. } if is_left_out(importer) => {}
                            _ if met.insert(request.target) => found.push(ModuleRequest {
                                star_export: StarExport::None,
                                star_place: NO_STAR_PLACE,
                                ..*request
                            }),
                            _ => {}
                        },
                    }
                }
                passed_on[node] = found;
            }
        }
        files.into_iter().zip(passed_on).collect()
    }

    fn pass_requests_through(&mut self, left_out_files: &[FileId]) {
        let is_left_out = |file: FileId| left_out_files.binary_search(&file).is_ok();
        let passed_on_by = self.find_forwarded_requests(left_out_files);
        let key_of = |request: &ModuleRequest| {
            let kind = core::mem::discriminant(&request.form);
            (request.target, kind)
        };
        let mut lists = Vec::with_capacity(self.rows.len() + self.plan.inner_requests.len());
        let of_files = self.rows.iter().map(|row| &row.requests);
        for written in of_files.chain(&self.plan.inner_requests) {
            let mut passed_on: Vec<ModuleRequest> = Vec::with_capacity(written.len());
            // The places of the requests, kept from the first file on that is left out.
            let mut places: Option<FxHashMap<_, usize>> = None;
            for &request in written {
                match request.target {
                    ModuleRef::File(target) | ModuleRef::Inner { file: target, .. }
                        if is_left_out(target) && request.kind() == ModuleRequestKind::Require =>
                    {
                        continue;
                    }
                    ModuleRef::External { importer, .. } if is_left_out(importer) => continue,
                    _ => {}
                }
                let more = match request.target {
                    ModuleRef::File(target) => passed_on_by.get(&target),
                    _ => None,
                };
                if let Some(more) = more {
                    let places = places.get_or_insert_with(|| {
                        let mut places = FxHashMap::default();
                        for (place, request) in passed_on.iter().enumerate() {
                            places.entry(key_of(request)).or_insert(place);
                        }
                        places
                    });
                    for &request in more {
                        places.entry(key_of(&request)).or_insert_with(|| {
                            passed_on.push(request);
                            passed_on.len() - 1
                        });
                    }
                    continue;
                }
                let Some(places) = &mut places else {
                    passed_on.push(request);
                    continue;
                };
                match places.get(&key_of(&request)) {
                    Some(&place) => {
                        let earlier = &mut passed_on[place];
                        earlier.star_export = earlier.star_export.max(request.star_export);
                        earlier.star_place = earlier.star_place.min(request.star_place);
                    }
                    None => {
                        places.insert(key_of(&request), passed_on.len());
                        passed_on.push(request);
                    }
                }
            }
            lists.push(passed_on);
        }
        let mut lists = lists.into_iter();
        for (row, requests) in self.rows.iter_mut().zip(&mut lists) {
            row.requests = requests;
        }
        self.plan.inner_requests = lists.collect();
    }

    pub fn is_left_out(&self, module: ModuleRef) -> bool {
        let is_inner_left_out = match module {
            ModuleRef::Inner { file, callback } => {
                let left_out = &self.left_out_inner_modules;
                left_out.binary_search(&(file, callback)).is_ok()
            }
            _ => false,
        };
        is_inner_left_out || is_among(&self.left_out_files, module)
    }

    pub fn limit_exports(&mut self, in_parallel: InParallel<'_>, find_use: FindExportUse<'_>) {
        const ROWS_IN_A_TASK: usize = 128;
        let mut tasks: Vec<&mut [FileRow]> = self.rows.chunks_mut(ROWS_IN_A_TASK).collect();
        for_each_mut(&mut tasks, in_parallel, &|rows| {
            for row in rows.iter_mut() {
                retain_used_exports(&mut row.exports, row.file, find_use);
            }
        });
        self.commonjs_exports.retain_used_facade_exports(find_use);
    }

    pub fn import_bindings(&self, file: FileId) -> &[(SymbolId, ImportBinding)] {
        &self.row(file).imports
    }

    pub fn jsx_bindings(&self, file: FileId) -> &[(JsxImport, ImportBinding)] {
        &self.row(file).jsx
    }

    pub fn exports(&self, file: FileId) -> &[ModuleExport] {
        &self.row(file).exports
    }

    pub fn ambiguous_names(&self, file: FileId) -> &[Atom] {
        &self.row(file).ambiguous_names
    }

    pub fn names_left_out(&self, file: FileId) -> &[Atom] {
        &self.row(file).names_left_out
    }
    pub fn unread_exports(&self, file: FileId) -> &[SymbolId] {
        &self.row(file).unread_exports
    }

    pub fn find_export(&self, module: ModuleRef, name: Atom, atoms: &Interner<'_>) -> ExportLookup {
        let row = match module {
            ModuleRef::File(file) => self.row(file),
            _ => return ExportLookup::Unknown,
        };
        if !row.interop.has_export_table() {
            return ExportLookup::Unknown;
        }
        let exports = &row.exports;
        let name_bytes = atoms.bytes(name);
        let position = exports
            .binary_search_by(|export| compare_code_units(atoms.bytes(export.name), name_bytes));
        if position.is_err() {
            self.assert_lists_export_if_it_has_it(row.file, name);
        }
        match position.map(|position| exports[position]) {
            Ok(export) => match export.origin {
                ExportOrigin::Star {
                    can_be_ambiguous: true,
                } => ExportLookup::Unknown,
                ExportOrigin::Star { .. } | ExportOrigin::Own => {
                    ExportLookup::Found(export.binding)
                }
            },
            Err(_) if name == known::__esModule => ExportLookup::Unknown,
            Err(_) if row.has_dynamic_names && name != known::default => ExportLookup::Unknown,
            Err(_) => ExportLookup::Absent,
        }
    }

    pub fn takes_export_from_star(&self, file: FileId, name: Atom, atoms: &Interner<'_>) -> bool {
        let exports = &self.row(file).exports;
        let name_bytes = atoms.bytes(name);
        let position = exports
            .binary_search_by(|export| compare_code_units(atoms.bytes(export.name), name_bytes));
        position.is_ok_and(|position| exports[position].origin != ExportOrigin::Own)
    }

    pub fn lists_export(&self, module: ModuleRef, name: Atom, atoms: &Interner<'_>) -> bool {
        let ModuleRef::File(file) = module else {
            return false;
        };
        let row = self.row(file);
        let name_bytes = atoms.bytes(name);
        let compare =
            |export: &ModuleExport| compare_code_units(atoms.bytes(export.name), name_bytes);
        let is_listed =
            row.interop.has_export_table() && row.exports.binary_search_by(compare).is_ok();
        if !is_listed {
            self.assert_lists_export_if_it_has_it(file, name);
        }
        is_listed
    }

    pub fn leaves_out_star_names(&self, file: FileId) -> bool {
        self.star_names_left_out.files.binary_search(&file).is_ok()
    }

    fn assert_lists_export_if_it_has_it(&self, file: FileId, name: Atom) {
        assert!(
            !self.star_names_left_out.names.contains(&name) || !self.leaves_out_star_names(file),
            "{file:?} is asked for {name:?}, which `export *` may bring it, and nobody was seen to ask for that name"
        );
    }

    pub(crate) fn test_run(&self) -> &crate::test_runs::TestRunPlan {
        &self.plan.test_run
    }

    pub fn required_names(&self, file: FileId) -> &[RequiredName] {
        &self.row(file).required_names
    }

    pub fn namespace_values(&self, file: FileId) -> &[ModuleRef] {
        &self.row(file).namespace_values
    }

    pub fn names_searched_behind_stars(&self, file: FileId) -> &[(FileId, Atom)] {
        &self.row(file).names_searched_behind_stars
    }

    pub fn holds_mock_in_variable(&self, file: FileId) -> bool {
        let is_file_of_program = match self.kind(file) {
            ModuleKind::SourceText => self.is_code_of_program(ModuleRef::File(file)),
            ModuleKind::CommonJs | ModuleKind::Data => true,
            _ => false,
        };
        is_file_of_program && !self.is_library(file) && self.is_named_by_mock(ModuleRef::File(file))
    }

    pub fn reaches_mock(&self, file: FileId) -> bool {
        self.row(file).reaches_mock || self.is_named_by_mock(ModuleRef::File(file))
    }

    pub fn files_named_by_stars(&self, file: FileId) -> &[FileId] {
        &self.row(file).named_by_stars
    }

    pub fn list_names_by_star(&self, file: FileId) -> NamesByStar {
        let stars = self.files_named_by_stars(file).iter();
        let stars = stars.filter(|&&star| self.row(star).interop.has_export_table());
        let mut names: Vec<(Atom, FileId)> = stars
            .flat_map(|&star| self.exports(star).iter().map(move |it| (it.name, star)))
            .filter(|&(name, _)| self.is_brought_by_star(file, name))
            .collect();
        names.shared_sort_unstable_by_key(|&(name, star): &(Atom, FileId)| (name.0, star));
        NamesByStar(names)
    }

    pub fn is_brought_by_star(&self, file: FileId, name: Atom) -> bool {
        let names = &self.row(file).names_from_stars;
        names.binary_search_by_key(&name.0, |it| it.0).is_ok()
    }

    pub fn unlisted_stars_that_bring(&self, file: FileId, name: Atom) -> &[(Atom, FileId)] {
        find_all(&self.row(file).names_of_unlisted_stars, name)
    }

    /// The files that a run searches for `name` because `file` has `export *` of them, and that list it. Which names such a
    /// file has is only known at run time.
    pub fn dynamic_stars_that_list(&self, file: FileId, name: Atom) -> &[(Atom, FileId)] {
        let row = self.row(file);
        let names = (row.names_of_dynamic_stars).get_or_init(|| {
            let mut names = Vec::new();
            for request in &row.requests {
                if let ModuleRef::File(star) = request.target
                    && request.is_dynamic_star_export()
                    && self.has_dynamic_names(star)
                    && self.row(star).interop.has_export_table()
                {
                    let exports = self.row(star).exports.iter();
                    names.extend(exports.map(|export| (export.name, star)));
                }
            }
            names.shared_sort_unstable_by_key(|&(name, star): &(Atom, FileId)| (name.0, star));
            names
        });
        find_all(names, name)
    }

    pub fn names_from_stars(&self, file: FileId) -> &[Atom] {
        &self.row(file).names_from_stars
    }

    pub fn names_handed_on(&self, file: FileId) -> &[(Atom, (ModuleRef, Atom))] {
        &self.row(file).handed_on
    }

    pub fn find_what_hands_on_names(&self, file: FileId, name: Atom) -> Option<(ModuleRef, Atom)> {
        let handed_on = &self.row(file).handed_on;
        let at = handed_on.binary_search_by_key(&name.0, |entry| entry.0.0);
        Some(handed_on[at.ok()?].1)
    }

    pub fn mocked_library_modules(&self) -> &[RuntimeModule] {
        &self.mocked_library_modules
    }

    pub fn is_laid_on_object_prototype(&self, name: &[u8]) -> bool {
        let laid = &self.names_laid_on_object_prototype;
        laid.binary_search_by(|laid| (**laid).cmp(name)).is_ok()
    }

    pub fn folders_of_databases(&self) -> &[FileId] {
        &self.folders_of_databases
    }

    pub fn forms_require_checks_first(&self, module: ModuleRef) -> &[(FileId, FileId)] {
        let ModuleRef::File(file) = module else {
            return &[];
        };
        let forms = &self.forms_require_checks_first;
        let start = forms.partition_point(|entry| entry.0 < file);
        let count = forms[start..].partition_point(|entry| entry.0 == file);
        &forms[start..start + count]
    }

    pub fn is_module_form(&self, file: FileId) -> bool {
        self.module_forms.binary_search(&file).is_ok()
    }

    /// Whether import() of the code may answer with what require() has loaded under a type.
    pub fn may_typed_form_answer_import(&self, module: ModuleRef) -> bool {
        let ModuleRef::File(imported) = module else {
            return false;
        };
        let is_data = |file: FileId| {
            self.find_row(file)
                .is_some_and(|row| row.interop.kind == ModuleKind::Data)
        };
        let all = &self.forms_require_checks_first;
        let file = match self.is_module_form(imported) {
            true => (all.iter().find(|it| it.1 == imported)).map_or(imported, |it| it.0),
            false => imported,
        };
        let forms = self.forms_require_checks_first(ModuleRef::File(file));
        !is_data(file) && forms.iter().any(|it| is_data(it.1))
    }

    pub fn is_every_export_asked_for(&self, module: ModuleRef) -> bool {
        let is_left_to_loader =
            |file: FileId| self.find_row(file).is_some_and(|row| row.is_left_to_loader);
        self.may_be_evicted(module)
            || self.is_named_by_copies(module)
            || matches!(module, ModuleRef::File(file) if is_left_to_loader(file))
    }

    pub fn synthetic_export(&self, id: SyntheticExportId) -> &SyntheticExport {
        &self.synthetic_exports[id.0 as usize]
    }

    pub fn lazy_export(&self, binding: ExportBinding) -> Option<(ModuleRef, Atom)> {
        let ExportBinding::Synthetic(id) = binding else {
            return None;
        };
        let export = self.synthetic_export(id);
        match export.module {
            ModuleRef::Runtime(module)
                if export.name != known::default && mirrors_an_object(module) =>
            {
                Some((export.module, export.name))
            }
            _ => None,
        }
    }

    pub fn synthetic_exports(&self) -> &[SyntheticExport] {
        &self.synthetic_exports
    }

    pub fn errors(&self) -> &[ModuleFailure] {
        &self.errors
    }

    pub fn failure(&self, id: ModuleFailureId) -> &ModuleFailure {
        &self.failures[id.0 as usize]
    }

    pub fn failures(&self) -> &[ModuleFailure] {
        &self.failures
    }

    pub fn load_failure(&self, file: FileId) -> Option<ModuleFailureId> {
        find_by_key(&self.load_failures, file)
    }

    pub fn unloadable_files(&self) -> impl Iterator<Item = FileId> + '_ {
        self.load_failures.iter().map(|&(file, _)| file)
    }

    pub fn is_found_by_computed_names_alone(&self, file: FileId) -> bool {
        let Some(row) = self.find_row(file) else {
            return false;
        };
        let is_file_of_program =
            row.interop.kind == ModuleKind::Data || self.is_code_of_program(ModuleRef::File(file));
        let is_named = self.files_that_sites_name.get(file.idx());
        is_file_of_program && is_named.is_some_and(|&is_named| !is_named)
    }

    pub fn find_files_named_by_load_sites(&self) -> Vec<FileId> {
        let mut named = Vec::new();
        for row in &self.rows {
            for (site, answer) in &row.sites {
                match (site, answer) {
                    (
                        ImportSiteKind::RequireResolve(_) | ImportSiteKind::ImportMetaResolve(_),
                        _,
                    ) => {}
                    (_, StoredSiteAnswer::Module(module)) => named.push(*module),
                    (_, StoredSiteAnswer::Candidates(range)) => {
                        named.extend(spelled_in(row, range).iter().map(|spelled| spelled.module));
                    }
                    (
                        _,
                        StoredSiteAnswer::AllModules
                        | StoredSiteAnswer::Failed(_)
                        | StoredSiteAnswer::Erased,
                    ) => {}
                }
            }
        }
        let files = named.into_iter().filter_map(|module| match module {
            ModuleRef::File(file) => Some(file),
            _ => None,
        });
        let mut files: Vec<FileId> = files.collect();
        files.sort_numbers();
        files.dedup();
        files
    }

    pub fn record_files(&self) -> &[FileId] {
        &self.record_files
    }

    pub fn other_modules(&self) -> &[ModuleRef] {
        &self.other_modules
    }

    #[inline]
    pub fn has_record(&self, file: FileId) -> bool {
        matches!(self.row_by_file.get(file.idx()), Some(Some(_)))
    }

    pub fn is_library(&self, file: FileId) -> bool {
        self.row(file).is_library
    }

    pub fn runtime_module(&self, file: FileId) -> Option<RuntimeModule> {
        self.row(file).runtime_module
    }

    pub fn has_top_level_await(&self, file: FileId) -> bool {
        self.row(file).has_top_level_await
    }

    pub fn has_no_side_effects(&self, file: FileId) -> bool {
        self.row(file).has_no_side_effects
    }

    pub fn has_dynamic_names(&self, file: FileId) -> bool {
        self.row(file).has_dynamic_names
    }

    pub(super) fn finish(mut self) -> ModuleGraph {
        remove_unread_data_exports(&mut self.rows);
        self.data_linked_by_names_alone =
            list_data_linked_by_names_alone(&self.rows, &self.forms_require_checks_first);
        let (mut named_members, mut seen_namespaces) = (Vec::new(), Vec::new());
        for (index, row) in self.rows.iter_mut().enumerate() {
            named_members.append(&mut row.named_members);
            add_seen_namespaces(row, &mut seen_namespaces);
            row.sites.shared_sort_unstable_by_key(|&(kind, _)| kind);
            let index = u32::try_from(index).expect("a module list has more than u32::MAX entries");
            self.row_by_file[row.file.idx()] = Some(index);
            debug_assert!(row.sites.is_sorted_by(|a, b| a.0 < b.0));
            debug_assert!(row.imports.is_sorted_by(|a, b| a.0 < b.0));
            debug_assert!(row.members.is_sorted_by(|a, b| a.0 < b.0));
            let accessed = row.accessed.iter().map(|it| it.0);
            debug_assert!(row.members.iter().map(|it| it.0).eq(accessed));
            debug_assert!(row.evaluating_sites.is_sorted_by(|a, b| a.0 < b.0));
            debug_assert!(row.holders.is_sorted_by(|a, b| a.symbol < b.symbol));
            debug_assert!(row.exports.is_empty() || row.interop.has_export_table());
            debug_assert!(!row.has_top_level_await || row.interop.kind == ModuleKind::SourceText);
        }
        debug_assert!(self.rows.is_sorted_by(|a, b| a.file < b.file));
        self.record_files = self.rows.iter().map(|row| row.file).collect();
        self.plan.named_members = named_members.into_iter().collect();
        let ids = (0..).map(SyntheticExportId);
        let variables = self.synthetic_exports.iter().zip(ids);
        self.plan.variables = variables
            .map(|(export, id)| ((export.module, export.name), id))
            .collect();
        for module in seen_namespaces {
            self.set_namespace_is_seen(module);
        }
        let external_kinds = &mut self.external_kinds;
        external_kinds.shared_sort_unstable_by_key(|entry| external_key(entry.0));
        debug_assert!(external_kinds.is_sorted_by(|a, b| external_key(a.0) < external_key(b.0)));
        self.mocked_library_modules.sort_numbers();
        self.mocked_library_modules.dedup();
        self.module_forms = self.list_module_forms();
        self.settle_holders();
        self
    }

    fn list_module_forms(&self) -> Box<[FileId]> {
        let is_kind = |file: FileId, kind: ModuleKind| {
            self.find_row(file)
                .is_some_and(|row| row.interop.kind == kind)
        };
        let forms = self.forms_require_checks_first.iter();
        let forms = forms.filter(|&&(file, form)| {
            is_kind(file, ModuleKind::CommonJs) && is_kind(form, ModuleKind::SourceText)
        });
        let mut forms: Vec<FileId> = forms.map(|it| it.1).collect();
        forms.sort_numbers();
        forms.dedup();
        forms.into_boxed_slice()
    }

    pub fn names_left_to_loader(
        &self,
        file: FileId,
    ) -> impl Iterator<Item = (SpelledModule, ImportSiteKind)> + '_ {
        let sites = self.find_row(file).into_iter().flat_map(|row| {
            row.sites
                .iter()
                .filter_map(move |(kind, answer)| match answer {
                    StoredSiteAnswer::Candidates(range) => Some((*kind, spelled_in(row, range))),
                    _ => None,
                })
        });
        sites.flat_map(|(kind, spelled)| {
            let left = spelled.iter().filter(|it| it.is_left_to_loader);
            left.map(move |&it| (it, kind))
        })
    }

    pub(super) fn find_row(&self, file: FileId) -> Option<&FileRow> {
        let index = self.row_by_file.get(file.idx()).copied().flatten()?;
        Some(&self.rows[index as usize])
    }

    pub(super) fn row(&self, file: FileId) -> &FileRow {
        self.find_row(file).expect("a file without a module record")
    }
}
