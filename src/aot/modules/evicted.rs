#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_of_test_runs;

use super::interop::ModuleKind;
use super::module_set::ModuleSet;
use super::order::FileText;
use super::requests::{ScannedSite, Scans};
use super::spelled_files::{TextThatSpellsFile, list_texts_that_spell_files};
use super::test_run_evictions::{find_files_that_leave, is_among};
use super::wrapped::is_closed_bundle;
use super::{BindInput, ModuleRef};
use crate::builtins::RuntimeModule;
use crate::ir::parallel::map_each;
use crate::load::contents::load_names::find_library_modules_stored_in_cache;
use crate::load::sources::{ParsedSource, parsed_source};
use crate::load::{EntryPointKind, SourceKind, is_in_node_modules};
use crate::test_run_report::say_files_that_may_run_again;
use crate::test_runs::{runs_unseen_code, runs_unseen_code_without_require};
use bun_sema::bind::{Bound, CodeUnit, FnOwner, Parent};
use bun_sema::components::strongly_connected_components;
use bun_sema::fold::Decisions;
use bun_sema::hir::{
    self, ExprId, ExprKind, FnId, ImportPhase, PatId, PatKind, PropKey, StmtId, StmtKind,
};
use bun_sema::import_sites::ImportSiteKind;
use bun_sema::program::FileId;
use bun_sort::SortByNumber;
use core::ops::Range;

/// What the run may do with `require.cache`. Each level includes those before it.
#[derive(Copy, Clone, Default, PartialEq, Eq, PartialOrd, Ord)]
enum CacheUse {
    #[default]
    Unreached,
    TableReached,
    AnyModuleLoadsAgain,
    AnyModuleTakenOut,
}

#[derive(Default)]
pub(super) struct EvictedModules {
    cache_use: CacheUse,
    modules: Vec<ModuleRef>,
    library_modules_stored_in_cache: Vec<RuntimeModule>,
}

impl EvictedModules {
    pub(super) fn contains(&self, module: ModuleRef) -> bool {
        self.is_every_module() || is_among(&self.modules, module)
    }

    pub(super) fn leaves(&self, module: ModuleRef) -> bool {
        self.is_any_module_taken_out() || is_among(&self.modules, module)
    }

    pub(super) fn modules(&self) -> &[ModuleRef] {
        &self.modules
    }

    pub(super) fn is_stored_in_cache(&self, module: ModuleRef) -> bool {
        matches!(module, ModuleRef::Runtime(module) if self.library_modules_stored_in_cache.contains(&module))
    }

    pub(super) fn library_modules_stored_in_cache(&self) -> &[RuntimeModule] {
        &self.library_modules_stored_in_cache
    }

    pub(super) fn is_every_module(&self) -> bool {
        self.cache_use >= CacheUse::AnyModuleLoadsAgain
    }

    pub(super) fn is_any_module_taken_out(&self) -> bool {
        self.cache_use == CacheUse::AnyModuleTakenOut
    }

    pub(super) fn is_table_reached(&self) -> bool {
        self.cache_use >= CacheUse::TableReached
    }
}

pub(super) fn find_evicted_modules(input: &BindInput<'_, '_>, scans: &Scans) -> EvictedModules {
    let compiled_files = input.files.compiled_files().iter();
    let files_of_program =
        compiled_files.filter(|&&file| input.sources.kind(file) == SourceKind::Program);
    let mut library_modules_stored_in_cache: Vec<RuntimeModule> = files_of_program
        .flat_map(|&file| find_library_modules_stored_in_cache(input.files, file))
        .collect();
    if !input.runs_tests {
        return EvictedModules {
            library_modules_stored_in_cache,
            ..EvictedModules::default()
        };
    }
    if input.runner_starts_entry_points {
        let unspelled = &input.run.loads.library_modules_that_entries_may_answer;
        library_modules_stored_in_cache.extend_from_slice(unspelled);
    }
    let reaches_module_cache = |&file: &FileId| {
        input.sources.kind(file) == SourceKind::Program
            && parsed_source(input.files, file)
                .is_some_and(|source| source.builtins.reaches_module_cache())
    };
    let mut files = input.files.compiled_files().iter();
    let cache_use = match input.any_module_loads_again {
        true if input.run.loads.is_any_file_taken_out() => CacheUse::AnyModuleTakenOut,
        true => CacheUse::AnyModuleLoadsAgain,
        false if files.any(reaches_module_cache) => CacheUse::TableReached,
        false => CacheUse::Unreached,
    };
    EvictedModules {
        cache_use,
        modules: find_files_that_leave(input, scans),
        library_modules_stored_in_cache,
    }
}

pub(super) fn find_files_that_run_again(
    input: &BindInput<'_, '_>,
    scans: &Scans,
    modules: &ModuleSet,
    evicted: &EvictedModules,
) -> (Vec<ModuleRef>, Option<Option<Vec<TextThatSpellsFile>>>) {
    let kind_of = |file: FileId| modules.interop(ModuleRef::File(file)).kind;
    let files = modules.compiled_files.iter().copied();
    let may_load_again = |file: &FileId| {
        evicted.leaves(ModuleRef::File(*file))
            && match input.sources.kind(*file) {
                SourceKind::Program => {
                    matches!(
                        kind_of(*file),
                        ModuleKind::SourceText | ModuleKind::CommonJs
                    )
                }
                SourceKind::Data => true,
                SourceKind::RuntimeModule(_)
                | SourceKind::RuntimeFunctions
                | SourceKind::TypesOnly => false,
            }
    };
    let is_commonjs = |file: FileId| kind_of(file) == ModuleKind::CommonJs;
    if evicted.is_any_module_taken_out() || !files.clone().any(&is_commonjs) {
        say_files_that_may_run_again(0);
        let run_again = files.filter(may_load_again).map(ModuleRef::File).collect();
        return (run_again, None);
    }
    let closed_bundles = find_closed_bundles(input, modules);
    let loads = collect_loads(input, scans, modules, &closed_bundles);
    let mut is_found_by_load = vec![false; input.files.modules.len()];
    let written_and_found = input.files.entry_points().iter();
    for &file in written_and_found.skip(input.written_entry_point_count) {
        is_found_by_load[file.idx()] = true;
    }
    let (mut loads_out_of_sight, mut may_ask_for_any_file) = (false, false);
    for &file in &modules.compiled_files {
        let Some(source) = parsed_source(input.files, file) else {
            continue;
        };
        if input.sources.kind(file) != SourceKind::Program {
            continue;
        }
        let lets_loader_out = (source.builtins.loads_unknown_modules()
            || source.builtins.mentions_evaluator()
            || runs_unseen_code(source))
            && !closed_bundles.contains(&file);
        loads_out_of_sight |= lets_loader_out;
        may_ask_for_any_file |=
            lets_loader_out && !is_in_node_modules(input.files.module(file).file_name());
    }
    let (mut started, mut possible_loads) = (Vec::new(), Vec::new());
    if input.runs_tests && may_ask_for_any_file {
        possible_loads.push(PossibleLoad {
            earliest_time: 0,
            target: LoadTarget::AnyFile,
            may_be_caught: true,
        });
    }
    for entry_point in input.sources.entry_points() {
        let is_started = match entry_point.kind {
            EntryPointKind::Main => true,
            EntryPointKind::Additional => {
                input.runner_starts_entry_points && !is_found_by_load[entry_point.file.idx()]
            }
            EntryPointKind::LoadedByTestRunner
            | EntryPointKind::HostLoadedModule
            | EntryPointKind::ImportedModule
            | EntryPointKind::Library => false,
        };
        let is_started = is_started && !input.entry_points_run_again;
        if !is_started {
            possible_loads.push(PossibleLoad {
                earliest_time: 0,
                target: LoadTarget::File(entry_point.file),
                may_be_caught: input.entry_points_run_again || loads_out_of_sight,
            });
        }
        if is_started {
            started.push(entry_point.file);
        }
    }
    let (start_times, settled_times) = walk_startup(
        &loads,
        &started,
        &is_commonjs,
        input.may_use_threads,
        &mut possible_loads,
    );
    add_cyclic_import_loads(
        &loads,
        &modules.compiled_files,
        &start_times,
        &is_commonjs,
        &mut possible_loads,
    );
    let may_be_loaded_behind_throw = find_files_that_may_be_loaded_behind_throw(
        &loads,
        &modules.compiled_files,
        &settled_times,
        possible_loads,
    );
    let may_be_handed_to_loader_of_package = |file: FileId| {
        input.runs_tests
            && loads_out_of_sight
            && input.sources.kind(file) == SourceKind::Program
            && !is_in_node_modules(input.files.module(file).file_name())
    };
    let is_reached_by_several_started_files =
        find_files_that_several_started_files_reach(&loads, &modules.compiled_files, &started);
    let mut after_throw_alone = 0;
    let run_again: Vec<ModuleRef> = files
        .filter(|file| {
            let leaves = may_load_again(file);
            let runs_after_throw = is_commonjs(*file)
                && (may_be_loaded_behind_throw[file.idx()]
                    || is_reached_by_several_started_files[file.idx()]
                    || may_be_handed_to_loader_of_package(*file));
            after_throw_alone += usize::from(runs_after_throw && !leaves);
            leaves || runs_after_throw
        })
        .map(ModuleRef::File)
        .collect();
    say_files_that_may_run_again(after_throw_alone);
    (run_again, Some(loads.texts_that_spell_files))
}

const NEVER: u32 = u32::MAX;

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum LoadTiming {
    Unconditional,
    Conditional,
    Guarded,
    Deferred,
}

#[derive(Copy, Clone)]
enum LoadTarget {
    File(FileId),
    FileFoundByName,
    AnyFile,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum RequestedBy {
    StatementOrRequire,
    AwaitedImportCall,
    Job,
}

#[derive(Copy, Clone)]
enum Request {
    File {
        file: FileId,
        requested_by: RequestedBy,
    },
    FileFoundByName,
    AnyFile,
}

impl Request {
    fn target(self) -> LoadTarget {
        match self {
            Request::File { file, .. } => LoadTarget::File(file),
            Request::FileFoundByName => LoadTarget::FileFoundByName,
            Request::AnyFile => LoadTarget::AnyFile,
        }
    }

    fn file(self) -> Option<FileId> {
        match self {
            Request::File { file, .. } => Some(file),
            Request::FileFoundByName | Request::AnyFile => None,
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum Place {
    Hoisted,
    At(u32),
}

#[derive(Copy, Clone)]
struct Load {
    request: Request,
    timing: LoadTiming,
    place: Place,
}

impl Load {
    fn is_hoisted(&self) -> bool {
        self.place == Place::Hoisted
    }
}

#[derive(Copy, Clone, Default)]
struct FileLoads {
    first: u32,
    end: u32,
    first_effect_position: u32,
}

struct Loads {
    all: Vec<Load>,
    by_file: Vec<FileLoads>,
    some_body_awaits: bool,
    texts_that_spell_files: Option<Vec<TextThatSpellsFile>>,
    files_found_by_name: Vec<FileId>,
}

impl Loads {
    fn files_behind<'a>(&'a self, target: &'a LoadTarget, all_files: &'a [FileId]) -> &'a [FileId] {
        match target {
            LoadTarget::File(file) => core::slice::from_ref(file),
            LoadTarget::FileFoundByName => &self.files_found_by_name,
            LoadTarget::AnyFile => all_files,
        }
    }

    fn of(&self, file: FileId) -> &[Load] {
        let range = self.by_file[file.idx()];
        &self.all[range.first as usize..range.end as usize]
    }
}

fn find_closed_bundles(input: &BindInput<'_, '_>, modules: &ModuleSet) -> Vec<FileId> {
    let files = modules.compiled_files.iter().copied();
    let is_closed = |&file: &FileId| {
        let loads_unseen_files = |source: &ParsedSource| {
            source.builtins.loads_unknown_modules()
                && !source.builtins.mentions_evaluator()
                && !runs_unseen_code_without_require(source)
        };
        input.sources.kind(file) == SourceKind::Program
            && modules.interop(ModuleRef::File(file)).kind == ModuleKind::CommonJs
            && parsed_source(input.files, file).is_some_and(loads_unseen_files)
            && is_closed_bundle(
                input.files,
                input.known_helpers,
                &|name| input.every_object_has(name),
                input.replaced_builtins,
                file,
                input.platform,
            )
    };
    files.filter(is_closed).collect()
}

fn collect_loads(
    input: &BindInput<'_, '_>,
    scans: &Scans,
    modules: &ModuleSet,
    closed_bundles: &[FileId],
) -> Loads {
    let files = input.files;
    let mut loads = Loads {
        all: Vec::new(),
        by_file: vec![FileLoads::default(); files.modules.len()],
        some_body_awaits: false,
        texts_that_spell_files: None,
        files_found_by_name: Vec::new(),
    };
    let listed = list_texts_that_spell_files(input);
    let texts_that_spell_files = listed.as_deref().unwrap_or_default();
    let finds_by_name_alone = listed.is_some()
        && !input.runs_tests
        && !input.runs_in_place
        && !input.files_are_named_out_of_sight;
    if finds_by_name_alone {
        loads.files_found_by_name =
            find_files_found_by_name(texts_that_spell_files, scans, modules);
    }
    let compiled_files = modules.compiled_files.clone();
    let of_files = map_each(compiled_files, input.in_parallel, &|file| {
        let (analysis, scan) = (files.analysis(file), scans.of(file));
        let first_text = texts_that_spell_files.partition_point(|text| text.written_in < file);
        let texts_of_file = &texts_that_spell_files[first_text..];
        let text_count = texts_of_file.partition_point(|text| text.written_in == file);
        let texts_of_file = &texts_of_file[..text_count];
        let is_closed_bundle = closed_bundles.contains(&file);
        let loads_by_unseen_name = finds_by_name_alone
            && !is_closed_bundle
            && input.sources.kind(file) == SourceKind::Program
            && parsed_source(files, file)
                .is_none_or(|source| source.builtins.loads_unknown_modules());
        if (analysis.import_sites.is_empty() || is_closed_bundle)
            && texts_of_file.is_empty()
            && !loads_by_unseen_name
        {
            return None;
        }
        let text = BodyText {
            hir: files.hir(file),
            bound: files.bound(file),
            decisions: &analysis.decisions,
            file_text: FileText::new(files, &modules.wrapped, file),
            moved_statements: find_moved_statements(files.hir(file)),
        };
        let hir = text.hir;
        let mut of_file: Vec<Load> = Vec::new();
        let mut calls: Vec<ExprId> = Vec::new();
        let mut first_return = None;
        let sites = analysis.import_sites.iter().zip(&scan.sites);
        for (site, answer) in sites.filter(|_| !is_closed_bundle) {
            if let Some(call) = site.kind.call() {
                if text.decisions.is_dead_expr(call) {
                    continue;
                }
                calls.push(call);
            }
            let mut requested_by = RequestedBy::StatementOrRequire;
            let (mut timing, place) = match site.kind {
                ImportSiteKind::Require(call)
                | ImportSiteKind::ImportMetaRequire(call)
                | ImportSiteKind::RequireByTestRunner(call) => (
                    text.find_timing_of_call(call),
                    Place::At(text.place_of(hir[call].pos)),
                ),
                ImportSiteKind::ImportCall(call) | ImportSiteKind::ImportByTestRunner(call) => {
                    let mut timing = text.find_timing_of_call(call);
                    if text.is_awaited_at_once(call) {
                        requested_by = RequestedBy::AwaitedImportCall;
                    } else {
                        requested_by = RequestedBy::Job;
                        timing = timing.max(LoadTiming::Guarded);
                    }
                    (timing, Place::At(text.place_of(hir[call].pos)))
                }
                ImportSiteKind::ImportEquals(import) => {
                    let position = text.place_of(hir[hir[import].stmt].start);
                    (LoadTiming::Unconditional, Place::At(position))
                }
                ImportSiteKind::Import(import) if hir[import].phase == ImportPhase::Defer => {
                    (LoadTiming::Deferred, Place::Hoisted)
                }
                ImportSiteKind::JsxRuntime
                | ImportSiteKind::JsxPackage
                | ImportSiteKind::Import(_)
                | ImportSiteKind::ExportFrom(_)
                | ImportSiteKind::ExportStar(_) => (LoadTiming::Unconditional, Place::Hoisted),
                ImportSiteKind::RequireResolve(_)
                | ImportSiteKind::ImportMetaResolve(_)
                | ImportSiteKind::GetBuiltinModule(_)
                | ImportSiteKind::MockModule(_) => continue,
            };
            let is_one_of_several =
                matches!(answer, ScannedSite::Candidates(range) if range.end - range.start > 1);
            if timing == LoadTiming::Unconditional
                && let Place::At(position) = place
                && (is_one_of_several
                    || position
                        > *first_return.get_or_insert_with(|| text.find_first_return_of_body()))
            {
                timing = LoadTiming::Conditional;
            }
            let is_linked_with_importer =
                place == Place::Hoisted && scan.interop.kind != ModuleKind::CommonJs;
            let load_of = |request: Request| Load {
                request,
                timing: match request.file() {
                    Some(target)
                        if is_linked_with_importer && files.is_imported_as_es_module(target) =>
                    {
                        timing.max(LoadTiming::Conditional)
                    }
                    _ => timing,
                },
                place,
            };
            let load_of_file = |file: FileId| load_of(Request::File { file, requested_by });
            match answer {
                &ScannedSite::Module(ModuleRef::File(target)) => {
                    of_file.push(load_of_file(target));
                }
                ScannedSite::Candidates(range) => {
                    for module in scan.modules_spelled_in(range) {
                        if let ModuleRef::File(target) = module {
                            of_file.push(load_of_file(target));
                        }
                    }
                }
                ScannedSite::AllModules => of_file.push(load_of(match finds_by_name_alone {
                    true => Request::FileFoundByName,
                    false => Request::AnyFile,
                })),
                ScannedSite::Module(_) | ScannedSite::Unresolved | ScannedSite::Erased => {}
            }
        }
        if loads_by_unseen_name {
            of_file.push(Load {
                request: Request::FileFoundByName,
                timing: LoadTiming::Deferred,
                place: Place::At(0),
            });
        }
        of_file.extend(texts_of_file.iter().map(|spelling| Load {
            request: Request::File {
                file: spelling.spelled,
                requested_by: RequestedBy::Job,
            },
            timing: (text.find_timing_of_call(spelling.text)).max(LoadTiming::Guarded),
            place: Place::At(text.place_of(hir[spelling.text].pos)),
        }));
        of_file.sort_by_number(|load| match load.place {
            Place::Hoisted => (false, 0),
            Place::At(position) => (true, position),
        });
        let has_deferred_load = (of_file.iter()).any(|load| load.timing == LoadTiming::Deferred);
        let first_effect_position = match has_deferred_load {
            true => {
                calls.sort_numbers();
                text.find_first_effect_of_body(&calls)
            }
            false => 0,
        };
        Some((of_file, first_effect_position))
    });
    for (&file, of_file) in modules.compiled_files.iter().zip(of_files) {
        loads.some_body_awaits |= files.analysis(file).has_live_top_level_await;
        let Some((of_file, first_effect_position)) = of_file else {
            continue;
        };
        let first = loads.all.len() as u32;
        loads.all.extend(of_file);
        loads.by_file[file.idx()] = FileLoads {
            first,
            end: loads.all.len() as u32,
            first_effect_position,
        };
    }
    loads.texts_that_spell_files = listed;
    loads
}

fn find_files_found_by_name(
    texts_that_spell_files: &[TextThatSpellsFile],
    scans: &Scans,
    modules: &ModuleSet,
) -> Vec<FileId> {
    let mut found: Vec<FileId> = texts_that_spell_files
        .iter()
        .map(|text| text.spelled)
        .collect();
    for &file in &modules.compiled_files {
        let scan = scans.of(file);
        for site in &scan.sites {
            if let ScannedSite::Candidates(range) = site {
                found.extend(
                    scan.modules_spelled_in(range)
                        .filter_map(|module| match module {
                            ModuleRef::File(file) => Some(file),
                            _ => None,
                        }),
                );
            }
        }
    }
    found.sort_numbers();
    found.dedup();
    found
}

struct BodyText<'a, 's> {
    hir: &'a hir::File<'s>,
    bound: &'a Bound<'s>,
    decisions: &'a Decisions<'s>,
    file_text: FileText<'a, 's>,
    moved_statements: Vec<(u32, u32)>,
}

fn find_moved_statements(hir: &hir::File<'_>) -> Vec<(u32, u32)> {
    let starts = hir.ids(hir.body).map(|statement| hir[statement].start);
    if starts.is_sorted() {
        return Vec::new();
    }
    let mut place = 0;
    let mut moved: Vec<(u32, u32)> = hir
        .ids(hir.body)
        .map(|statement| {
            let (start, end) = (hir[statement].start, hir[statement].loc.end);
            let moved = (start, place);
            place += end.saturating_sub(start) + 1;
            moved
        })
        .collect();
    moved.sort_by_number(|&(start, _)| start);
    moved
}

impl BodyText<'_, '_> {
    fn place_of(&self, position: u32) -> u32 {
        let behind = self
            .moved_statements
            .partition_point(|&(start, _)| start <= position);
        match behind
            .checked_sub(1)
            .map(|index| self.moved_statements[index])
        {
            Some((start, place)) => place + (position - start),
            None => position,
        }
    }

    fn find_timing_of_call(&self, call: ExprId) -> LoadTiming {
        let (hir, bound) = (self.hir, self.bound);
        let mut timing = LoadTiming::Unconditional;
        let mut expression = call;
        loop {
            let mut statement = loop {
                match bound.parent_of_expr(expression) {
                    Parent::Expr(parent) if parent.is_some() => {
                        if !self.file_text.always_evaluates(parent, expression) {
                            timing = timing.max(LoadTiming::Conditional);
                        }
                        expression = parent;
                    }
                    Parent::Prop(property) | Parent::PropKey(property) => {
                        expression = bound.prop_owner[property.idx()];
                    }
                    Parent::VarInit(declaration) => break bound.var_stmt[declaration.idx()],
                    Parent::Stmt(statement) if statement.is_some() => {
                        if !always_evaluates_operand(hir, statement, expression) {
                            timing = timing.max(LoadTiming::Conditional);
                        }
                        break statement;
                    }
                    Parent::FnBody(function) => {
                        match self.find_function_called_in_place(function) {
                            Some(written) => {
                                timing = timing.max(LoadTiming::Conditional);
                                expression = written;
                            }
                            None => return LoadTiming::Deferred,
                        }
                    }
                    Parent::File => return timing,
                    _ => return LoadTiming::Deferred,
                }
            };
            expression = loop {
                if statement.is_none() {
                    return LoadTiming::Deferred;
                }
                match bound.parent_of_stmt(statement) {
                    Parent::File => return timing,
                    Parent::Stmt(parent) if parent.is_some() => {
                        timing = timing.max(match hir[parent].kind {
                            StmtKind::Block(_) => LoadTiming::Unconditional,
                            StmtKind::Try { block, .. } if block == statement => {
                                LoadTiming::Guarded
                            }
                            StmtKind::Try { finalizer, .. } if finalizer == statement => {
                                LoadTiming::Unconditional
                            }
                            StmtKind::Try {
                                handler, finalizer, ..
                            } if handler == statement && finalizer.is_some() => LoadTiming::Guarded,
                            _ => LoadTiming::Conditional,
                        });
                        statement = parent;
                    }
                    Parent::FnBody(function) => {
                        match self.find_function_called_in_place(function) {
                            Some(written) => {
                                timing = timing.max(LoadTiming::Conditional);
                                break written;
                            }
                            None => return LoadTiming::Deferred,
                        }
                    }
                    _ => return LoadTiming::Deferred,
                }
            };
        }
    }

    fn find_function_called_in_place(&self, function: FnId) -> Option<ExprId> {
        match self.bound.fns[function.idx()].owner {
            FnOwner::Expr(written) if self.file_text.is_called_where_written(function) => {
                Some(written)
            }
            _ => None,
        }
    }

    fn is_awaited_at_once(&self, call: ExprId) -> bool {
        let mut inner = call;
        while let Parent::Expr(outer) = self.bound.parent_of_expr(inner) {
            match self.hir[outer].kind {
                ExprKind::Await(_) => return true,
                ExprKind::As { .. }
                | ExprKind::Satisfies { .. }
                | ExprKind::AsConst(_)
                | ExprKind::NonNull(_) => inner = outer,
                _ => return false,
            }
        }
        false
    }

    fn find_first_return_of_body(&self) -> u32 {
        let (hir, bound) = (self.hir, self.bound);
        let mut first = u32::MAX;
        for statement in (0..hir.stmts.len() as u32).map(StmtId) {
            if !matches!(hir[statement].kind, StmtKind::Return(_))
                || self.decisions.is_dead_stmt(statement)
            {
                continue;
            }
            let scope = bound.scope_of_stmt(statement);
            if scope.is_some() && bound.code_unit(scope) == CodeUnit::File {
                first = first.min(self.place_of(hir[statement].start));
            }
        }
        first
    }

    fn find_first_effect_of_body(&self, loading_calls: &[ExprId]) -> u32 {
        let hir = self.hir;
        let has_effect = |&statement: &StmtId| match hir[statement].kind {
            _ if self.decisions.is_dead_stmt(statement) => false,
            StmtKind::Empty
            | StmtKind::Directive { .. }
            | StmtKind::Fn(_)
            | StmtKind::Interface(_)
            | StmtKind::TypeAlias(_)
            | StmtKind::Import(_)
            | StmtKind::ImportEquals(_)
            | StmtKind::ExportNamed(_)
            | StmtKind::ExportStar { .. } => false,
            StmtKind::Expr(value) => !self.only_loads(loading_calls, value),
            StmtKind::Var(declarations) => declarations.iter().map(|it| &hir[it]).any(|it| {
                !self.only_destructures(it.pat)
                    || (it.init.is_some() && !self.only_loads(loading_calls, it.init))
            }),
            _ => true,
        };
        let first = hir.ids(hir.body).find(has_effect);
        first.map_or(u32::MAX, |statement: StmtId| {
            self.place_of(hir[statement].start)
        })
    }

    fn only_loads(&self, loading_calls: &[ExprId], value: ExprId) -> bool {
        let hir = self.hir;
        let is_constant = |argument: ExprId| {
            matches!(
                hir[argument].kind,
                ExprKind::String(_)
                    | ExprKind::Number(_)
                    | ExprKind::True
                    | ExprKind::False
                    | ExprKind::Null
            )
        };
        let mut value = value;
        loop {
            match hir[value].kind {
                ExprKind::Dot { obj, .. } => value = obj,
                ExprKind::Call(site) if hir.ids(hir[site].args).all(is_constant) => {
                    if loading_calls.binary_search(&value).is_ok() {
                        return true;
                    }
                    value = hir[site].callee;
                }
                _ => return false,
            }
        }
    }

    fn only_destructures(&self, pattern: PatId) -> bool {
        let hir = self.hir;
        let mut to_visit = vec![pattern];
        while let Some(pattern) = to_visit.pop() {
            match hir[pattern].kind {
                PatKind::Missing | PatKind::Ident(_) => {}
                PatKind::Object(properties) => {
                    for property in properties.iter().map(|it| &hir[it]) {
                        if property.default.is_some()
                            || matches!(property.key, PropKey::Computed(_))
                        {
                            return false;
                        }
                        to_visit.push(property.value);
                    }
                }
                PatKind::Array(elements) => {
                    for element in elements.iter().map(|it| &hir[it]) {
                        if element.default.is_some() {
                            return false;
                        }
                        to_visit.push(element.pat);
                    }
                }
            }
        }
        true
    }
}

fn always_evaluates_operand(hir: &hir::File<'_>, statement: StmtId, operand: ExprId) -> bool {
    match hir[statement].kind {
        StmtKind::Expr(_)
        | StmtKind::Return(_)
        | StmtKind::Throw(_)
        | StmtKind::ExportDefault(_)
        | StmtKind::ExportAssign(_) => true,
        StmtKind::If { test, .. } => test == operand,
        StmtKind::Switch { expr, .. } => expr == operand,
        _ => false,
    }
}

#[derive(Copy, Clone)]
struct PossibleLoad {
    earliest_time: u32,
    target: LoadTarget,
    may_be_caught: bool,
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum Stage {
    BeforeBody,
    BeforeFirstEffect,
    FunctionsAreCallable { from: u32 },
}

enum Progress {
    InSynchronousWindow,
    AmongLoads { next_load: usize, stage: Stage },
}

impl Progress {
    const AT_FIRST_LOAD: Progress = Progress::AmongLoads {
        next_load: 0,
        stage: Stage::BeforeBody,
    };
}

struct StartingFile {
    file: FileId,
    files_run_at_link: Range<u32>,
    progress: Progress,
}

struct SynchronousWindow {
    opening_time: u32,
    start_time_of_last_file: u32,
}

struct StartupWalk<'a> {
    loads: &'a Loads,
    is_commonjs: &'a dyn Fn(FileId) -> bool,
    /// A thread can be handed a file that has only started, or load it after it has thrown.
    may_use_threads: bool,
    possible_loads: &'a mut Vec<PossibleLoad>,
    time: u32,
    start_times: Vec<u32>,
    settled_times: Vec<u32>,
    depth_of_starting_file: Vec<u32>,
    stack: Vec<StartingFile>,
    files_run_at_link: Vec<FileId>,
    files_yet_to_run_at_link: u32,
    windows: Vec<SynchronousWindow>,
    files_started_in_windows: Vec<FileId>,
    importers: Vec<FileId>,
    last_graph_of_file: Vec<u32>,
    graph_count: u32,
}

fn walk_startup(
    loads: &Loads,
    started: &[FileId],
    is_commonjs: &dyn Fn(FileId) -> bool,
    may_use_threads: bool,
    possible_loads: &mut Vec<PossibleLoad>,
) -> (Vec<u32>, Vec<u32>) {
    let file_count = loads.by_file.len();
    let mut walk = StartupWalk {
        loads,
        is_commonjs,
        may_use_threads,
        possible_loads,
        time: 0,
        start_times: vec![NEVER; file_count],
        settled_times: vec![NEVER; file_count],
        depth_of_starting_file: vec![NEVER; file_count],
        stack: Vec::new(),
        files_run_at_link: Vec::new(),
        files_yet_to_run_at_link: 0,
        windows: Vec::new(),
        files_started_in_windows: Vec::new(),
        importers: Vec::new(),
        last_graph_of_file: vec![0; file_count],
        graph_count: 0,
    };
    for &entry_point in started {
        walk.start_entry_point(entry_point);
    }
    (walk.start_times, walk.settled_times)
}

/// An import cycle swallows the error of a CommonJS file that an ES module on the cycle imports. What the file loads may be loaded again after the throw.
fn add_cyclic_import_loads(
    loads: &Loads,
    all_files: &[FileId],
    start_times: &[u32],
    is_commonjs: &dyn Fn(FileId) -> bool,
    possible_loads: &mut Vec<PossibleLoad>,
) {
    let mut edges = vec![Vec::new(); loads.by_file.len()];
    for &file in all_files {
        let of_file = loads.of(file).iter();
        let during_load = of_file.filter(|load| load.timing != LoadTiming::Deferred);
        edges[file.idx()].extend(during_load.filter_map(|load| Some(load.request.file()?.0)));
    }
    let component_of = strongly_connected_components(&edges).0;
    let mut is_added = vec![false; loads.by_file.len()];
    for &importer in all_files {
        if is_commonjs(importer) {
            continue;
        }
        let imports = loads
            .of(importer)
            .iter()
            .take_while(|load| load.is_hoisted());
        for target in imports.filter_map(|load| load.request.file()) {
            if !is_commonjs(target)
                || component_of[target.idx()] != component_of[importer.idx()]
                || core::mem::replace(&mut is_added[target.idx()], true)
            {
                continue;
            }
            let earliest_time = match start_times[target.idx()] {
                NEVER => 0,
                time => time,
            };
            let of_file = loads.of(target).iter();
            possible_loads.extend(of_file.map(|load| PossibleLoad {
                earliest_time,
                target: load.request.target(),
                may_be_caught: true,
            }));
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum StartedBy {
    LoaderAsRootOfGraph,
    LoaderAsRootOfSynchronousGraph,
    Loader,
    Require,
}

impl StartupWalk<'_> {
    fn start(&mut self, file: FileId, depth: u32, started_by: StartedBy) {
        self.time += 1;
        self.start_times[file.idx()] = self.time;
        if !self.windows.is_empty() && (self.is_commonjs)(file) {
            self.files_started_in_windows.push(file);
        } else if started_by != StartedBy::Require && !self.may_use_threads {
            self.settled_times[file.idx()] = self.time;
        }
        self.depth_of_starting_file[file.idx()] = depth;
        let files_run_at_link = match started_by {
            StartedBy::LoaderAsRootOfGraph | StartedBy::LoaderAsRootOfSynchronousGraph => {
                self.collect_files_run_at_link(file)
            }
            StartedBy::Loader | StartedBy::Require => 0..0,
        };
        self.files_yet_to_run_at_link += files_run_at_link.len() as u32;
        let mut progress = Progress::AT_FIRST_LOAD;
        if started_by == StartedBy::LoaderAsRootOfSynchronousGraph && files_run_at_link.len() > 1 {
            progress = Progress::InSynchronousWindow;
            self.windows.push(SynchronousWindow {
                opening_time: self.time,
                start_time_of_last_file: self.time,
            });
        }
        self.stack.push(StartingFile {
            file,
            files_run_at_link,
            progress,
        });
    }

    fn close_window(&mut self) {
        self.windows.pop();
        if !self.windows.is_empty() {
            return;
        }
        self.time += 1;
        for file in self.files_started_in_windows.drain(..) {
            self.settled_times[file.idx()] = self.time;
        }
    }

    fn may_have_thrown_in_window(&self, file: FileId) -> bool {
        let time = self.start_times[file.idx()];
        time != NEVER
            && (self.is_commonjs)(file)
            && self
                .windows
                .iter()
                .any(|window| window.opening_time < time && time < window.start_time_of_last_file)
    }

    fn add_possible_load(&mut self, target: LoadTarget, may_be_caught: bool) {
        self.possible_loads.push(PossibleLoad {
            earliest_time: self.time,
            target,
            may_be_caught,
        });
    }

    fn collect_files_run_at_link(&mut self, root: FileId) -> Range<u32> {
        let loads = self.loads;
        let first = self.files_run_at_link.len() as u32;
        let is_outer_graph_being_loaded = self.files_yet_to_run_at_link != 0;
        self.graph_count += 1;
        let graph = self.graph_count;
        self.last_graph_of_file[root.idx()] = graph;
        self.importers.clear();
        self.importers.push(root);
        let mut next = 0;
        while let Some(&importer) = self.importers.get(next) {
            next += 1;
            let hoisted = loads
                .of(importer)
                .iter()
                .take_while(|load| load.is_hoisted());
            for load in hoisted {
                let Some(target) = load.request.file() else {
                    continue;
                };
                match load.timing {
                    LoadTiming::Unconditional => {}
                    LoadTiming::Conditional => {
                        let may_be_caught = self.may_have_thrown_in_window(target);
                        self.add_possible_load(LoadTarget::File(target), may_be_caught);
                        continue;
                    }
                    LoadTiming::Guarded | LoadTiming::Deferred => continue,
                }
                if core::mem::replace(&mut self.last_graph_of_file[target.idx()], graph) == graph {
                    continue;
                }
                let has_started = self.start_times[target.idx()] != NEVER;
                let is_starting = self.depth_of_starting_file[target.idx()] != NEVER;
                if (self.is_commonjs)(target) {
                    if !has_started {
                        self.files_run_at_link.push(target);
                    } else if self.may_have_thrown_in_window(target) {
                        self.add_possible_load(LoadTarget::File(target), true);
                    }
                } else if !has_started || is_starting || is_outer_graph_being_loaded {
                    self.importers.push(target);
                }
            }
        }
        first..self.files_run_at_link.len() as u32
    }

    fn start_entry_point(&mut self, entry_point: FileId) {
        if self.start_times[entry_point.idx()] != NEVER {
            return;
        }
        let loads = self.loads;
        let (mut cycle_depth, mut cycle_time) = (NEVER, NEVER);
        let started_by = match (self.is_commonjs)(entry_point) {
            true => StartedBy::Loader,
            false => StartedBy::LoaderAsRootOfGraph,
        };
        self.start(entry_point, 0, started_by);
        while let Some(top) = self.stack.last_mut() {
            let file = top.file;
            let depth = self.depth_of_starting_file[file.idx()];
            if let Some(index) = top.files_run_at_link.next() {
                self.files_yet_to_run_at_link -= 1;
                let imported = self.files_run_at_link[index as usize];
                if let Progress::InSynchronousWindow = top.progress
                    && let Some(window) = self.windows.last_mut()
                {
                    window.start_time_of_last_file = self.time + 1;
                }
                if self.start_times[imported.idx()] == NEVER {
                    self.start(imported, depth + 1, StartedBy::Loader);
                } else if self.may_have_thrown_in_window(imported) {
                    self.add_possible_load(LoadTarget::File(imported), true);
                }
                continue;
            }
            let Progress::AmongLoads { next_load, stage } = &mut top.progress else {
                top.progress = Progress::AT_FIRST_LOAD;
                self.close_window();
                continue;
            };
            let load = loads.of(file).get(*next_load).copied();
            *next_load += 1;
            if *stage == Stage::BeforeBody && !load.is_some_and(|load| load.is_hoisted()) {
                self.time += 1;
                *stage = Stage::BeforeFirstEffect;
            }
            let first_effect_position = loads.by_file[file.idx()].first_effect_position;
            if *stage == Stage::BeforeFirstEffect
                && load.is_some_and(
                    |load| !matches!(load.place, Place::At(at) if at < first_effect_position),
                )
            {
                *stage = Stage::FunctionsAreCallable { from: self.time };
            }
            let is_importer_commonjs = (self.is_commonjs)(file);
            let Some(load) = load else {
                let is_callable_ahead_of_body = depth >= cycle_depth && !is_importer_commonjs;
                let earliest_time = if is_callable_ahead_of_body {
                    self.start_times[file.idx()].min(cycle_time)
                } else if let Stage::FunctionsAreCallable { from } = *stage {
                    from
                } else {
                    // Every load stands in front of the first effect.
                    self.time
                };
                if depth <= cycle_depth {
                    (cycle_depth, cycle_time) = (NEVER, NEVER);
                }
                let deferred = loads.of(file).iter();
                let deferred = deferred.filter(|load| load.timing == LoadTiming::Deferred);
                self.possible_loads
                    .extend(deferred.map(|load| PossibleLoad {
                        earliest_time: match load.place {
                            Place::Hoisted => 0,
                            Place::At(_) => earliest_time,
                        },
                        target: load.request.target(),
                        may_be_caught: true,
                    }));
                self.depth_of_starting_file[file.idx()] = NEVER;
                self.time += 1;
                let is_in_window = !self.windows.is_empty() && is_importer_commonjs;
                if self.settled_times[file.idx()] == NEVER && !is_in_window {
                    self.settled_times[file.idx()] = self.time;
                }
                self.stack.pop();
                continue;
            };
            if load.timing == LoadTiming::Deferred {
                continue;
            }
            let is_in_order = load.timing == LoadTiming::Unconditional
                && (load.is_hoisted()
                    || depth == 0
                    || !loads.some_body_awaits
                    || is_importer_commonjs);
            match load.request {
                Request::File {
                    file: target,
                    requested_by,
                } if self.depth_of_starting_file[target.idx()] != NEVER => {
                    cycle_depth = cycle_depth.min(self.depth_of_starting_file[target.idx()]);
                    cycle_time = cycle_time.min(self.time);
                    if requested_by == RequestedBy::Job {
                        self.add_possible_load(LoadTarget::File(target), true);
                    }
                }
                Request::File {
                    file: target,
                    requested_by,
                } if is_in_order => {
                    if self.start_times[target.idx()] == NEVER {
                        let is_linked_with_importer = load.is_hoisted() && !is_importer_commonjs;
                        let is_commonjs = (self.is_commonjs)(target);
                        let is_import_call = requested_by == RequestedBy::AwaitedImportCall;
                        let started_by = match (is_linked_with_importer, is_commonjs) {
                            (true, _) => StartedBy::Loader,
                            (false, false) if is_import_call => StartedBy::LoaderAsRootOfGraph,
                            (false, false) => StartedBy::LoaderAsRootOfSynchronousGraph,
                            (false, true) => StartedBy::Require,
                        };
                        self.start(target, depth + 1, started_by);
                    } else if self.may_have_thrown_in_window(target) {
                        self.add_possible_load(LoadTarget::File(target), true);
                    }
                }
                Request::File { file: target, .. } => {
                    let may_be_caught = load.timing == LoadTiming::Guarded
                        || self.may_have_thrown_in_window(target);
                    self.add_possible_load(LoadTarget::File(target), may_be_caught);
                }
                Request::FileFoundByName | Request::AnyFile => {
                    let may_be_caught = load.timing == LoadTiming::Guarded;
                    self.add_possible_load(load.request.target(), may_be_caught);
                    let threw = self.files_started_in_windows.iter().copied();
                    let threw = threw.filter(|&file| self.may_have_thrown_in_window(file));
                    let is_found_by_name = matches!(load.request, Request::FileFoundByName);
                    let threw: Vec<FileId> = threw
                        .filter(|file| {
                            !is_found_by_name
                                || loads.files_found_by_name.binary_search(file).is_ok()
                        })
                        .collect();
                    for file in threw {
                        self.add_possible_load(LoadTarget::File(file), true);
                    }
                }
            }
        }
    }
}

fn find_files_that_several_started_files_reach(
    loads: &Loads,
    all_files: &[FileId],
    started: &[FileId],
) -> Vec<bool> {
    const NOBODY: u32 = u32::MAX;
    let mut first_to_reach = vec![NOBODY; loads.by_file.len()];
    let mut is_reached_by_several = vec![false; loads.by_file.len()];
    let mut to_follow: Vec<FileId> = Vec::new();
    let mut reached_again: Vec<FileId> = Vec::new();
    for (number, &entry_point) in started.iter().enumerate() {
        let number = number as u32;
        to_follow.push(entry_point);
        while let Some(file) = to_follow.pop() {
            let first = &mut first_to_reach[file.idx()];
            if *first == number {
                continue;
            }
            if *first != NOBODY {
                reached_again.push(file);
                continue;
            }
            *first = number;
            for load in loads.of(file) {
                to_follow.extend_from_slice(loads.files_behind(&load.request.target(), all_files));
            }
        }
        while let Some(file) = reached_again.pop() {
            if core::mem::replace(&mut is_reached_by_several[file.idx()], true) {
                continue;
            }
            for load in loads.of(file) {
                reached_again
                    .extend_from_slice(loads.files_behind(&load.request.target(), all_files));
            }
        }
    }
    is_reached_by_several
}

fn find_files_that_may_be_loaded_behind_throw(
    loads: &Loads,
    all_files: &[FileId],
    settled_times: &[u32],
    mut possible_loads: Vec<PossibleLoad>,
) -> Vec<bool> {
    possible_loads.sort_by_number(|load| load.earliest_time);
    let mut is_followed = vec![[false; 2]; settled_times.len()];
    let mut is_any_file_followed = [false; 2];
    let mut is_file_found_by_name_followed = [false; 2];
    let mut to_follow: Vec<(LoadTarget, bool)> = Vec::new();
    for possible in possible_loads {
        to_follow.push((possible.target, possible.may_be_caught));
        while let Some((target, may_be_caught)) = to_follow.pop() {
            let seen = match target {
                LoadTarget::File(target)
                    if settled_times[target.idx()] <= possible.earliest_time =>
                {
                    continue;
                }
                LoadTarget::File(target) => &mut is_followed[target.idx()],
                LoadTarget::FileFoundByName => &mut is_file_found_by_name_followed,
                LoadTarget::AnyFile => &mut is_any_file_followed,
            };
            if seen[1] || core::mem::replace(&mut seen[may_be_caught as usize], true) {
                continue;
            }
            match target {
                LoadTarget::File(target) => to_follow.extend(loads.of(target).iter().map(|load| {
                    let catches = matches!(load.timing, LoadTiming::Guarded | LoadTiming::Deferred);
                    (load.request.target(), may_be_caught || catches)
                })),
                LoadTarget::FileFoundByName | LoadTarget::AnyFile => {
                    let files = loads.files_behind(&target, all_files).iter();
                    to_follow.extend(files.map(|&file| (LoadTarget::File(file), may_be_caught)));
                }
            }
        }
    }
    is_followed.iter().map(|seen| seen[1]).collect()
}
