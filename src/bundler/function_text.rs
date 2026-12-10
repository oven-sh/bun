//! Finds the package that reads `fn.toString()` where `may_read_function_text` did not.

use bun_ast::{
    ImportKind, ImportRecord, ImportRecordFlags, Loader, Log, NamedImport, Range, Source,
};

use crate::mal_prelude::*;
use crate::transpiler::ParseResult;
use crate::{LinkerContext, Transpiler};

fn names_package(record: &ImportRecord) -> bool {
    record.original_path == b"elysia" || record.path.text == b"elysia"
}

/// Client code shares the schemas that are built with `t`.
fn may_be_reader(import: &NamedImport, record: u32) -> bool {
    import.import_record_index == record && import.alias.is_none_or(|it| it.slice() != b"t")
}

/// It stays in the output, and only loads the package if that is installed where the bundle runs.
fn is_optional(record: &ImportRecord) -> bool {
    record.kind == ImportKind::Dynamic && record.flags.contains(ImportRecordFlags::WAS_UNRESOLVED)
}

fn report(log: &Log, source: &Source, record: &ImportRecord) {
    let text = format_args!(
        "\"elysia\" reads fn.toString(), but this build rewrites functions because the package is not installed above an entry point"
    );
    let notes = [
        "Install \"elysia\" in or above the working directory or the folder of an entry point",
        "Or minify only whitespace and identifiers, without keeping names",
    ];
    let notes = Box::new(notes.map(|note| bun_ast::range_data(None, Range::NONE, note)));
    if is_optional(record) {
        log.add_range_warning_fmt_with_notes(Some(source), record.range, notes, text);
    } else {
        log.add_range_error_fmt_with_notes(Some(source), record.range, notes, text);
    }
}

impl Transpiler<'_> {
    /// Keeping the text of this file would not do: it can pass the functions of any other to the package.
    pub fn validate_function_text(&self, log: &Log, file: &ParseResult) {
        let options = &self.options;
        if options.keep_function_text || !(options.mangle_syntax || options.keep_names) {
            return;
        }
        let ast = &file.ast;
        let is_used = |record: &ImportRecord, index: u32| match record.kind {
            ImportKind::Stmt => {
                let whole = ImportRecordFlags::CONTAINS_IMPORT_STAR
                    | ImportRecordFlags::CONTAINS_DEFAULT_ALIAS;
                record.flags.intersects(whole)
                    || ast.export_star_import_records.contains(&index)
                    || (ast.named_imports.values().iter()).any(|it| may_be_reader(it, index))
            }
            kind => matches!(kind, ImportKind::Require | ImportKind::Dynamic),
        };
        if let Some((record, _)) = ast.import_records.iter().zip(0..).find(|&(record, index)| {
            names_package(record)
                && !record.flags.contains(ImportRecordFlags::IS_UNUSED)
                && is_used(record, index)
        }) {
            report(log, &file.source, record);
        }
    }
}

impl LinkerContext<'_, '_> {
    pub(crate) fn validate_function_text(&self, log: &Log) {
        let options = &self.options;
        if options.keep_function_text || !(options.minify_syntax || options.keep_names) {
            return;
        }
        let records = self.graph.ast.items_import_records();
        // The importers of `module.exports = require("elysia")` point past that file.
        let redirected: Vec<u32> = (records.iter())
            .zip(self.graph.ast.items_redirect_import_record_index())
            .filter_map(|(records, &index)| records.get(index as usize))
            .filter(|it| names_package(it) && it.source_index.is_valid())
            .map(|it| it.source_index.get())
            .collect();

        // What only a page imports does not run on a server.
        let graph = self.parse_graph();
        let mut is_pending: Vec<bool> = (graph.input_files.items_loader().iter())
            .map(|&loader| loader != Loader::Html)
            .collect();
        let mut stack: Vec<usize> = (graph.entry_points.iter())
            .map(|it| it.get() as usize)
            .collect();
        while let Some(file) = stack.pop() {
            if !is_pending.get_mut(file).is_some_and(core::mem::take) {
                continue;
            }
            for (record, index) in records[file].iter().zip(0..) {
                let imported = record.source_index.get();
                if (names_package(record) || redirected.contains(&imported))
                    && (!record.path.is_disabled || is_optional(record))
                    && !record.flags.contains(ImportRecordFlags::IS_UNUSED)
                    && self.may_use_import(file, record.kind, index)
                    && !self.is_class_of_reader_removed(imported as usize)
                {
                    report(log, self.get_source(file as u32), record);
                    if !is_optional(record) {
                        return;
                    }
                }
                stack.push(imported as usize);
            }
        }
    }

    fn has_live_part(&self, file: usize, parts: &[u32]) -> bool {
        (parts.iter()).any(|&part| self.graph.parts_live[file].is_set(part as usize))
    }

    fn may_use_import(&self, file: usize, kind: ImportKind, record: u32) -> bool {
        let ast = &self.graph.ast;
        match kind {
            ImportKind::Stmt => {
                ast.items_export_star_import_records()[file].contains(&record)
                    || (ast.items_named_imports()[file].values().iter())
                        .filter(|it| may_be_reader(it, record))
                        .any(|it| {
                            // Other files can be bound through a namespace, past the part that uses it.
                            it.is_exported
                                || (it.alias_is_star && !it.local_parts_with_uses.is_empty())
                                || self.has_live_part(file, &it.local_parts_with_uses)
                        })
            }
            ImportKind::Require | ImportKind::Dynamic => (ast.items_parts()[file].iter().zip(0..))
                .any(|(part, index)| {
                    part.import_record_indices.contains(&record)
                        && self.has_live_part(file, &[index])
                }),
            _ => false,
        }
    }

    /// False for an external or a CommonJS module.
    fn is_class_of_reader_removed(&self, file: usize) -> bool {
        (self.graph.meta.items_resolved_exports().get(file))
            .and_then(|exports| exports.get(b"Elysia"))
            .is_some_and(|export| {
                let file = export.data.source_index.get();
                let parts = self.top_level_symbols_to_parts(file, export.data.import_ref);
                !parts.is_empty() && !self.has_live_part(file as usize, parts)
            })
    }
}
