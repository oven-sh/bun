//! What can only be decided about an import once its file is loaded: esbuild's `processScannedFiles`.

use bun_ast::{
    ImportKind, ImportPhase, ImportRecord, ImportRecordFlags, Index, Loader, Log, Source,
};

use crate::Graph::InputFileFlags;
use crate::bundle_v2::BundleV2;
use crate::mal_prelude::*;
use crate::options::Format;

/// `import defer * as ns` can be bundled as `import * as ns`.
pub(crate) fn needs_its_phase(record: &ImportRecord) -> bool {
    match record.phase {
        ImportPhase::Evaluation => false,
        ImportPhase::Defer => record.kind == ImportKind::Dynamic,
        ImportPhase::Source => true,
    }
}

pub(crate) fn report_explicit_phase_import(
    log: &Log,
    source: &Source,
    record: &ImportRecord,
    format: Format,
) {
    let phase = match record.phase {
        ImportPhase::Evaluation => return,
        ImportPhase::Defer => "deferred",
        ImportPhase::Source => "source phase",
    };
    // The printer replaces a statement whose path the `browser` map turns off with an empty object.
    let is_turned_off = record.kind == ImportKind::Stmt
        && record.path.is_disabled
        && !record.flags.contains(ImportRecordFlags::WAS_UNRESOLVED);
    let condition = match format {
        Format::Esm if record.source_index.is_invalid() && !is_turned_off => return,
        Format::Esm if record.phase == ImportPhase::Source => {
            let specifier = bun_core::fmt::quote(record.original_path);
            let text = format_args!(
                "Cannot import the source of {specifier} because it does not load as a WebAssembly file"
            );
            return log.add_range_error_fmt(Some(source), record.range, text);
        }
        Format::Esm => "unless they are external",
        Format::Cjs => "with the \"cjs\" output format",
        Format::Iife => "with the \"iife\" output format",
        Format::InternalBakeDev if record.phase == ImportPhase::Source => return,
        Format::InternalBakeDev => "in the development server",
    };
    let text = format_args!("Bundling {phase} imports is not supported {condition}");
    if needs_its_phase(record) {
        log.add_range_error_fmt(Some(source), record.range, text);
    } else if !is_turned_off && !source.path.is_node_module() {
        log.add_range_warning_fmt(
            Some(source),
            record.range,
            format_args!("{text}, so this module is evaluated eagerly"),
        );
    }
}

fn report_unsupported_attributes(log: &Log, source: &Source, record: &ImportRecord) {
    use bun_core::fmt::quote;
    for entry in record.attributes.unsupported() {
        match entry.key {
            b"type" => log.add_range_warning_fmt(
                Some(source),
                record.range,
                format_args!(
                    "Importing with a type attribute of {} is not supported",
                    quote(entry.value)
                ),
            ),
            key => log.add_range_warning_fmt(
                Some(source),
                record.range,
                format_args!(
                    "Importing with the {} attribute is not supported",
                    quote(key)
                ),
            ),
        }
    }
}

/// Source indices.
pub(crate) struct ImportOfCopy {
    pub(crate) importer: usize,
    pub(crate) copied: usize,
}

impl BundleV2<'_> {
    /// The imports of a file share one `onLoad` call, so they have to agree on what it read.
    #[optimize(size)]
    pub(crate) fn report_conflicting_attributes(&self) {
        use bun_ast::ImportAttributes;
        use bun_resolver::fs::PathResolverExt as _;
        let depends = |it: &InputFileFlags| it.contains(InputFileFlags::DEPENDS_ON_ATTRIBUTES);
        let flags = self.graph.input_files.items_flags();
        if !flags.iter().any(depends) {
            return;
        }
        let sources = self.graph.input_files.items_source();
        let mut first = vec![None; flags.len()];
        for entry_point in &self.graph.entry_points {
            first[entry_point.get() as usize] =
                Some((None, bun_ast::Range::NONE, ImportAttributes::default()));
        }
        for (source, records) in sources.iter().zip(self.graph.ast.items_import_records()) {
            for record in records.iter() {
                let file = record.source_index.get() as usize;
                if !flags.get(file).is_some_and(depends) {
                    continue;
                }
                let path = &sources[file].path;
                let is_subset = |a: ImportAttributes, b: ImportAttributes| {
                    a.entries.iter().all(|it| {
                        let own = path.loader(&self.transpiler.options.loaders);
                        b.has(it.key, it.value)
                            || (it.key == b"type"
                                && crate::bundle_v2::is_redundant_type(it.value, own))
                    })
                };
                let (other, range, attributes) =
                    *first[file].get_or_insert((Some(source), record.range, record.attributes));
                if is_subset(attributes, record.attributes)
                    && is_subset(record.attributes, attributes)
                {
                    continue;
                }
                let place =
                    other.map_or("It is also an entry point", |_| "It is also imported here");
                let advice =
                    "To load it twice, return a \"suffix\" or a \"namespace\" from onResolve";
                self.transpiler.log().add_range_error_fmt_with_notes(
                    Some(source),
                    record.range,
                    Box::new([
                        bun_ast::range_data(other, range, place),
                        bun_ast::range_data(None, bun_ast::Range::NONE, advice),
                    ]),
                    format_args!(
                        "An onLoad plugin reads the import attributes of {}, but they differ between its imports",
                        bun_core::fmt::quote(path.pretty)
                    ),
                );
            }
        }
    }

    pub(crate) fn validate_imports(&self, reachable: &[Index]) -> Result<(), crate::Error> {
        let log = self.transpiler.log();
        let format = self.transpiler.options.output_format;
        let sources = self.graph.input_files.items_source();
        let loaders = self.graph.input_files.items_loader();
        for importer in reachable {
            let importer = importer.get() as usize;
            for record in self.graph.ast.items_import_records()[importer].iter() {
                if !record.flags.contains(ImportRecordFlags::IS_UNUSED) {
                    report_explicit_phase_import(log, &sources[importer], record, format);
                }
                if record.attributes.entries.is_empty() {
                    continue;
                }
                let file = record.source_index.get() as usize;
                // `bun run` gives the text of "./a.svelte?raw", whatever an `onLoad` plugin makes of the file.
                if record.flags.contains(ImportRecordFlags::HAS_TYPE_OF_SUFFIX)
                    && let Some(&loader) = loaders.get(file)
                    && let Some(asked) = record.attributes.loader()
                    && loader != asked
                    && !crate::resolve_import::stands_for_disabled_file(&sources[file].path)
                {
                    log.add_range_error_fmt(
                        Some(&sources[importer]),
                        record.range,
                        format_args!(
                            "Cannot import {} as {} because the file is loaded with the {} loader",
                            bun_core::fmt::quote(record.original_path),
                            asked.type_attribute(),
                            bun_core::fmt::quote(<&str>::from(loader).as_bytes()),
                        ),
                    );
                }
                // A plugin, or whatever loads an external file, gives the attributes its own meaning.
                if let Some(flags) = self.graph.input_files.items_flags().get(file)
                    && !flags.contains(InputFileFlags::IS_LOADED_BY_PLUGIN)
                    && !sources[importer].path.is_node_module()
                {
                    report_unsupported_attributes(log, &sources[importer], record);
                }
            }
        }
        if log.has_errors() {
            return Err(crate::Error::BuildFailed);
        }
        Ok(())
    }

    /// An import of a file with the "copy" loader is an external import of the copy.
    pub(crate) fn point_imports_at_copied_files(&mut self, reachable: &[Index]) {
        let loaders = self.graph.input_files.items_loader();
        if !loaders.contains(&Loader::Copy) {
            return;
        }
        let unique_keys = self
            .graph
            .input_files
            .items_unique_key_for_additional_file();
        let sources = self.graph.input_files.items_source();
        let import_records = self.graph.ast.items_import_records_mut();
        for importer in reachable {
            let importer = importer.get() as usize;
            // HTML and `url()` print the path of any asset.
            if loaders[importer] == Loader::Html {
                continue;
            }
            for record in import_records[importer].iter_mut() {
                let copied = record.source_index.get() as usize;
                if loaders.get(copied) != Some(&Loader::Copy)
                    || record.kind == ImportKind::Url
                    // `validate_imports` reports it.
                    || record.flags.contains(ImportRecordFlags::HAS_TYPE_OF_SUFFIX)
                {
                    continue;
                }
                self.imports_of_copies
                    .push(ImportOfCopy { importer, copied });
                self.dynamic_import_entry_points
                    .swap_remove(&record.source_index.get());
                let url = [&unique_keys[copied], sources[copied].path.ignored_suffix()].concat();
                record.path = bun_paths::fs::Path::init(self.graph.heap.alloc_slice_copy(&url));
                record.source_index = Index::INVALID;
                record.flags.insert(ImportRecordFlags::IS_EXTERNAL);
            }
        }
    }
}
