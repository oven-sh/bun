use super::{
    AnalyzedAgain, AnalyzedAgainFrom, FileAnalysis, FileInputs, TreeChanges,
    has_live_top_level_await,
};
use crate::atom::Interner;
use crate::bind::{BindOptions, Bound, bind_below_defines};
use crate::fold::{FoldError, FoldInputs, FoldResult, fold_file};
use crate::hir::{ExprId, File, FileKind, Strictness};
use crate::import_sites::{ImportScan, ScanInputs, collect_import_sites, macro_import_symbols};
use crate::module_format::{
    DeclaredModuleType, EsmSyntax, FormatDecision, ModuleFormat, decide_module_format,
    decide_with_fewer_defines, file_esm_syntax, find_format_by_syntax,
};
use crate::session::Arena;
use bun_core::file_steps::{self, FileStep};

pub(super) fn bind<'s>(
    hir: &mut File<'s>,
    options: BindOptions,
    inputs: &FoldInputs<'s>,
    atoms: &Interner<'s>,
    arena: &'s Arena,
) -> Bound<'s> {
    debug_assert!(options.runtime.is_some());
    debug_assert!(!matches!(hir.kind, FileKind::Json | FileKind::Declaration));
    hir.reset_strict();
    let _step = file_steps::count(FileStep::Bind);
    bind_below_defines(hir, options, inputs.names_in_place(), atoms, arena)
}

pub(super) fn run<'s>(
    hir: &mut File<'s>,
    options: BindOptions,
    inputs: &FoldInputs<'s>,
    file: &FileInputs<'s>,
    atoms: &Interner<'s>,
    arena: &'s Arena,
    changes: Option<&mut dyn TreeChanges<'s>>,
) -> (Bound<'s>, FileAnalysis<'s>) {
    let names_in_place = inputs.names_in_place();
    let mut bound = bind(hir, options, inputs, atoms, arena);
    if bound.ran_out_of_stack {
        return (bound, FileAnalysis::default());
    }
    let known_format = find_format_by_syntax(hir).filter(|&format| {
        format == ModuleFormat::CommonJs || hir.strictness == Strictness::BySyntax
    });
    let mut changes = changes.filter(|_| macro_import_symbols(hir, &bound).is_empty());
    if let (Some(changes), Some(format)) = (&mut changes, known_format) {
        loop {
            bound
                .runtime
                .set_module_goal(format, hir.makes_sloppy_functions());
            if !changes.change_bound_tree(hir, &bound) {
                break;
            }
            drop(bound);
            bound = bind(hir, options, inputs, atoms, arena);
            if bound.ran_out_of_stack {
                return (bound, FileAnalysis::default());
            }
        }
        bound.runtime.reset_module_goal();
    }
    let mut folded = fold_bound_file(hir, &bound, inputs, file, atoms, arena);
    if let (Some(changes), Some(format)) = (changes, known_format) {
        loop {
            bound
                .runtime
                .set_module_goal(format, hir.makes_sloppy_functions());
            if !changes.change_folded_tree(hir, &bound, &folded.decisions) {
                break;
            }
            drop(bound);
            bound = bind(hir, options, inputs, atoms, arena);
            if bound.ran_out_of_stack {
                return (bound, FileAnalysis::default());
            }
            folded = fold_bound_file(hir, &bound, inputs, file, atoms, arena);
        }
        bound.runtime.reset_module_goal();
    }
    let mut scan = scan_folded_file(hir, &bound, inputs, file, &folded, atoms, arena);
    let decision = decide_format(hir, &bound, inputs, file, &folded, &scan, atoms, arena);
    let format = decision.formats.get(file.declared_module_type);
    let has_sloppy_functions = hir.makes_sloppy_functions();
    if format == ModuleFormat::Esm && hir.strictness != Strictness::BySyntax {
        hir.set_strict();
        if has_sloppy_functions || bound.runtime.depends_on_sloppy_mode() {
            drop(bound);
            let step = file_steps::count(FileStep::Bind);
            bound = bind_below_defines(hir, options, names_in_place, atoms, arena);
            drop(step);
            if bound.ran_out_of_stack {
                return (bound, FileAnalysis::default());
            }
            folded = fold_bound_file(hir, &bound, inputs, file, atoms, arena);
            scan = scan_folded_file(hir, &bound, inputs, file, &folded, atoms, arena);
        }
    }
    bound.runtime.set_module_goal(format, has_sloppy_functions);
    let analysis = create_analysis(hir, &folded, &scan, &decision, file, arena);
    (bound, analysis)
}

pub(super) fn run_again<'s>(
    hir: &File<'s>,
    bound: &Bound<'s>,
    inputs: &FoldInputs<'s>,
    file: &FileInputs<'s>,
    previous: &FileAnalysis<'s>,
    from: AnalyzedAgainFrom,
    atoms: &Interner<'s>,
    arena: &'s Arena,
) -> Option<AnalyzedAgain<'s>> {
    let folded = match from {
        AnalyzedAgainFrom::Folding => fold_bound_file(hir, bound, inputs, file, atoms, arena),
        AnalyzedAgainFrom::ImportScan => FoldResult {
            decisions: previous.decisions,
            errors: previous
                .errors
                .split_at(previous.fold_error_count as usize)
                .0,
            strings_over_limit: previous.strings_over_limit,
            asks_for_main_module: previous.asks_for_main_module,
            imported_names: previous.imported_names,
        },
    };
    let has_same_import_sites = from == AnalyzedAgainFrom::Folding
        && previous.errors.is_empty()
        && folded.errors.is_empty()
        && previous.pending_macro_calls.is_empty()
        && previous.names_every_file_by_a_constant()
        && (folded.decisions).has_same_code_and_specifiers(&previous.decisions);
    if has_same_import_sites {
        let analysis = FileAnalysis {
            decisions: folded.decisions,
            strings_over_limit: folded.strings_over_limit,
            imported_names: folded.imported_names,
            ..*previous
        };
        return Some(AnalyzedAgain {
            analysis,
            has_same_import_sites,
        });
    }
    let scan = scan_folded_file(hir, bound, inputs, file, &folded, atoms, arena);
    let decision = decide_format(hir, bound, inputs, file, &folded, &scan, atoms, arena);
    let is_same_tree = decision.formats.get(file.declared_module_type) == previous.module_format
        && scan.pending_macro_calls.is_empty();
    is_same_tree.then(|| AnalyzedAgain {
        analysis: create_analysis(hir, &folded, &scan, &decision, file, arena),
        has_same_import_sites,
    })
}

fn decide_format<'s>(
    hir: &File<'s>,
    bound: &Bound<'s>,
    inputs: &FoldInputs<'s>,
    file: &FileInputs<'s>,
    folded: &FoldResult<'s>,
    scan: &ImportScan<'s>,
    atoms: &Interner<'s>,
    arena: &'s Arena,
) -> FormatDecision {
    let decisions_of_bun_run = folded.decisions.as_folded_under_minify_syntax();
    let mut decision = decide_module_format(hir, bound, &decisions_of_bun_run, scan);
    // As `enter_branch_not_taken` of the parser: what a define read as `a?.b` rules out still counts.
    if decision.formats.get(DeclaredModuleType::Esm) == ModuleFormat::Esm
        && find_format_by_syntax(hir).is_none()
        && ([b"?.", b"[\"", b"['"].iter()).any(|it| bun_core::strings::contains(&hir.text, *it))
        && (0..hir.exprs.len() as u32).any(|it| decisions_of_bun_run.is_dead_expr(ExprId(it)))
    {
        let inputs = inputs.skipping_optional_links();
        let again = fold_bound_file(hir, bound, &inputs, file, atoms, arena);
        let decisions = again.decisions.as_folded_under_minify_syntax();
        let scan = scan_folded_file(hir, bound, &inputs, file, &again, atoms, arena);
        decision = decide_with_fewer_defines(hir, bound, &decisions, &decisions_of_bun_run, &scan);
    }
    match decision.error {
        Some(_) => decide_module_format(hir, bound, &folded.decisions, scan),
        None => decision,
    }
}

fn create_analysis<'s>(
    hir: &File<'s>,
    folded: &FoldResult<'s>,
    scan: &ImportScan<'s>,
    decision: &FormatDecision,
    file: &FileInputs<'s>,
    arena: &'s Arena,
) -> FileAnalysis<'s> {
    FileAnalysis {
        decisions: folded.decisions,
        module_format: decision.formats.get(file.declared_module_type),
        module_formats: decision.formats,
        has_esm_syntax: file_esm_syntax(hir) != EsmSyntax::None,
        import_sites: scan.sites,
        alternatives: scan.alternatives,
        paths_from_own_directory: scan.paths_from_own_directory,
        answers_of_resolvers: scan.answers_of_resolvers,
        names_of_workers: scan.names_of_workers,
        paths_of_changed_files: scan.paths_of_changed_files,
        module_relative_reads: scan.module_relative_reads,
        module_relative_patterns: scan.module_relative_patterns,
        reads_ruled_out: scan.reads_ruled_out,
        patterns_ruled_out: scan.patterns_ruled_out,
        caller_relative_reads: scan.caller_relative_reads,
        unknown_path_reads: scan.unknown_path_reads,
        path_queries: scan.path_queries,
        path_listings: scan.path_listings,
        folders_entered: scan.folders_entered,
        reads_below_working_folder: scan.reads_below_working_folder,
        named_paths: scan.named_paths,
        kept_paths: scan.kept_paths,
        paths_created: scan.paths_created,
        web_assembly_names: scan.web_assembly_names,
        reading_functions: scan.reading_functions,
        own_folder_arguments: scan.own_folder_arguments,
        known_load_names: scan.known_load_names,
        own_url_arguments: scan.own_url_arguments,
        exported_file_changers: scan.exported_file_changers,
        other_file_queries: scan.other_file_queries,
        data_file_queries: scan.data_file_queries,
        own_path_queries: scan.own_path_queries,
        own_export_queries: scan.own_export_queries,
        names_from_data_files: scan.names_from_data_files,
        names_resolved_from_listed_folders: scan.names_resolved_from_listed_folders,
        options_of_resolves_with_unread_folders: scan.options_of_resolves_with_unread_folders,
        keys_stored_in_caches: scan.keys_stored_in_caches,
        jsx_imports: scan.jsx_imports,
        unused_import_symbols: scan.unused_import_symbols,
        imports_used_only_in_dead_code: scan.imports_used_only_in_dead_code,
        imports_used_without_a_read: scan.imports_used_without_a_read,
        pending_macro_calls: scan.pending_macro_calls,
        has_live_top_level_await: has_live_top_level_await(
            hir,
            &folded.decisions.as_folded_under_minify_syntax(),
        ),
        errors: join_errors(folded.errors, scan.errors, decision.error, arena),
        fold_error_count: folded.errors.len() as u32,
        strings_over_limit: folded.strings_over_limit,
        asks_for_main_module: folded.asks_for_main_module,
        imported_names: folded.imported_names,
        requires_of_other_files: scan.requires_of_other_files,
        paths_given_to_create_require: scan.paths_given_to_create_require,
        sites_by_kind: scan.sites_by_kind,
        first_call_site: scan.first_call_site,
    }
}

fn fold_bound_file<'s>(
    hir: &File<'s>,
    bound: &Bound<'s>,
    inputs: &FoldInputs<'s>,
    file: &FileInputs<'s>,
    atoms: &Interner<'s>,
    arena: &'s Arena,
) -> FoldResult<'s> {
    let _step = file_steps::count(FileStep::Fold);
    fold_file(hir, bound, inputs, file, atoms, arena)
}

#[inline(never)]
fn scan_folded_file<'s>(
    hir: &File<'s>,
    bound: &Bound<'s>,
    inputs: &FoldInputs<'s>,
    file: &FileInputs<'s>,
    folded: &FoldResult<'s>,
    atoms: &Interner<'s>,
    arena: &'s Arena,
) -> ImportScan<'s> {
    let scan_inputs = ScanInputs {
        hir,
        bound,
        decisions: &folded.decisions,
        fold: inputs,
        file,
        atoms,
    };
    let _step = file_steps::count(FileStep::FindImportSites);
    collect_import_sites(&scan_inputs, arena)
}

fn join_errors<'s>(
    fold_errors: &'s [FoldError],
    scan_errors: &[FoldError],
    format_error: Option<FoldError>,
    arena: &'s Arena,
) -> &'s [FoldError] {
    if scan_errors.is_empty() && format_error.is_none() {
        return fold_errors;
    }
    let errors: Vec<FoldError> = fold_errors
        .iter()
        .chain(scan_errors)
        .copied()
        .chain(format_error)
        .collect();
    arena.alloc_slice_copy(&errors)
}
