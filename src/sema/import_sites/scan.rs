use super::call_sites::scan_calls;
use super::import_uses::compute_import_uses;
use super::jsx::collect_jsx_imports;
use super::macro_calls::find_pending_macro_calls;
use super::statements::scan_statements;
use super::{
    ImportScan, ImportSite, ImportSiteKind, ImportSpecifier, JsxImportSet, JsxMode, ScanInputs,
};
use crate::fold::slice_in;
use crate::hir::ExprId;
use crate::session::Arena;
use crate::util::SharedSort;

pub(crate) fn collect_import_sites<'s>(
    inputs: &ScanInputs<'_, 's>,
    arena: &'s Arena,
) -> ImportScan<'s> {
    let &ScanInputs {
        hir,
        bound,
        decisions,
        fold,
        file,
        ..
    } = inputs;
    let trims_unused_imports = hir.has_typescript_semantics();
    let uses = trims_unused_imports.then(|| compute_import_uses(hir, bound, decisions));
    let drops_unused_imports = trims_unused_imports && !fold.preserves_unused_imports();
    let statement_uses = uses.as_ref().filter(|_| drops_unused_imports);
    let jsx_imports = collect_jsx_imports(hir, bound, decisions, file.jsx);
    let jsx_sites = create_jsx_sites(file.jsx, jsx_imports);
    let mut statements = scan_statements(inputs, statement_uses, jsx_sites);
    let first_call_site = statements.sites.len() as u32;
    let calls = scan_calls(inputs, &mut statements.sites);
    let pending_macro_calls = find_pending_macro_calls(hir, bound, decisions, file.host_values);
    let sites = statements.sites;
    let mut sites_by_kind: Vec<u32> = (0..sites.len() as u32).collect();
    sites_by_kind.shared_sort_unstable_by_key(|&index| sites[index as usize].kind);
    let imports_used_only_in_dead_code =
        (uses.as_ref()).map_or_else(Vec::new, |uses| uses.symbols_used_only_in_dead_code());
    let imports_used_without_a_read =
        (uses.as_ref()).map_or_else(Vec::new, |uses| uses.symbols_used_without_a_read());
    let unused_import_symbols = uses.map_or_else(Vec::new, |uses| uses.unused_symbols());
    ImportScan {
        sites: slice_in(&sites, arena),
        alternatives: slice_in(&calls.alternatives, arena),
        paths_from_own_directory: slice_in(&calls.paths_from_own_directory, arena),
        answers_of_resolvers: slice_in(&calls.answers_of_resolvers, arena),
        names_of_workers: slice_in(&calls.names_of_workers, arena),
        paths_of_changed_files: slice_in(&calls.paths_of_changed_files, arena),
        module_relative_reads: slice_in(&calls.module_relative_reads, arena),
        module_relative_patterns: slice_in(&calls.module_relative_patterns, arena),
        reads_ruled_out: slice_in(&calls.reads_ruled_out, arena),
        patterns_ruled_out: slice_in(&calls.patterns_ruled_out, arena),
        caller_relative_reads: slice_in(&calls.caller_relative_reads, arena),
        unknown_path_reads: slice_in(&calls.unknown_path_reads, arena),
        path_queries: slice_in(&calls.path_queries, arena),
        path_listings: slice_in(&calls.path_listings, arena),
        folders_entered: slice_in(&calls.folders_entered, arena),
        reads_below_working_folder: slice_in(&calls.reads_below_working_folder, arena),
        named_paths: slice_in(&calls.named_paths, arena),
        kept_paths: slice_in(&calls.kept_paths, arena),
        paths_created: slice_in(&calls.paths_created, arena),
        web_assembly_names: slice_in(&calls.web_assembly_names, arena),
        reading_functions: slice_in(&calls.reading_functions, arena),
        own_folder_arguments: slice_in(&calls.own_folder_arguments, arena),
        known_load_names: slice_in(&calls.known_load_names, arena),
        known_load_patterns: slice_in(&calls.known_load_patterns, arena),
        own_url_arguments: slice_in(&calls.own_url_arguments, arena),
        exported_file_changers: slice_in(&calls.exported_file_changers, arena),
        other_file_queries: slice_in(&calls.other_file_queries, arena),
        data_file_queries: slice_in(&calls.data_file_queries, arena),
        own_path_queries: slice_in(&calls.own_path_queries, arena),
        own_export_queries: slice_in(&calls.own_export_queries, arena),
        names_from_data_files: slice_in(&calls.names_from_data_files, arena),
        names_resolved_from_listed_folders: slice_in(
            &calls.names_resolved_from_listed_folders,
            arena,
        ),
        options_of_resolves_with_unread_folders: slice_in(
            &calls.options_of_resolves_with_unread_folders,
            arena,
        ),
        keys_stored_in_caches: slice_in(&calls.keys_stored_in_caches, arena),
        first_call_site,
        sites_by_kind: slice_in(&sites_by_kind, arena),
        jsx_imports,
        unused_import_symbols: slice_in(&unused_import_symbols, arena),
        imports_used_only_in_dead_code: slice_in(&imports_used_only_in_dead_code, arena),
        imports_used_without_a_read: slice_in(&imports_used_without_a_read, arena),
        module_require_objects: slice_in(&calls.module_require_objects, arena),
        requires_of_other_files: slice_in(&calls.requires_of_other_files, arena),
        paths_given_to_create_require: slice_in(&calls.paths_given_to_create_require, arena),
        pending_macro_calls: slice_in(&pending_macro_calls, arena),
        first_runtime_import: statements.first_runtime_import,
        has_import_equals_require: statements.has_import_equals_require,
        errors: slice_in(&statements.errors, arena),
    }
}

fn create_jsx_sites(mode: JsxMode, imports: JsxImportSet) -> Vec<ImportSite> {
    let automatic = match mode {
        JsxMode::Classic => return Vec::new(),
        JsxMode::Automatic(automatic) => automatic,
    };
    let modules = [
        (ImportSiteKind::JsxRuntime, automatic.runtime_specifier),
        (ImportSiteKind::JsxPackage, automatic.package_specifier),
    ];
    let imported = modules
        .into_iter()
        .filter(|&(kind, _)| imports.iter().any(|import| import.site_kind() == kind));
    imported
        .map(|(kind, specifier)| ImportSite {
            kind,
            specifier: ImportSpecifier::Constant(specifier),
            specifier_node: ExprId::NONE,
            attributes: ExprId::NONE,
            consults_resolver: true,
            is_host_value: false,
        })
        .collect()
}
