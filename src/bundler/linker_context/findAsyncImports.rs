use crate::mal_prelude::*;
use bun_ast::{ExprData, ImportKind, Ref, Stmt, StmtData};
use bun_sema::components::strongly_connected_components;
use bun_sort::SortByNumber;

use crate::linker_context_mod::TreeShakeWork;
use crate::options::Format;
use crate::{Index, LinkerContext, WrapKind};

/// The `import()` calls of modules that wait for a top-level `await`.
#[derive(Default)]
pub(crate) struct AsyncImports {
    /// `__importAsync`, if there are any.
    pub(crate) function: Option<Ref>,
    /// The files with such a call. Sorted.
    importers: Vec<u32>,
    /// The file and the importer of the other calls that go through `function`. The importer waits or is one of `importers`, and
    /// the file waits for nothing. Sorted.
    of_other_files: Vec<(u32, u32)>,
    /// See `calls_that_importers_await`.
    of_awaited_importers: Vec<(u32, u32)>,
}

struct ImportCall {
    file: u32,
    importer: u32,
    part_index: u32,
    can_be_awaited: bool,
}

/// The import record of `import("foo")` or `import("foo").then(...)`, if that is the statement. Nothing can await it.
fn import_of_statement(stmt: &Stmt) -> Option<u32> {
    let StmtData::SExpr(statement) = stmt.data else {
        return None;
    };
    let mut value = statement.value;
    loop {
        value = match value.data {
            ExprData::EImport(import) => return Some(import.import_record_index),
            ExprData::ECall(call) => call.target,
            ExprData::EDot(dot) => dot.target,
            _ => return None,
        };
    }
}

impl AsyncImports {
    pub(crate) fn waits_for(&self, file: u32, importer: u32) -> bool {
        let list = &self.of_awaited_importers;
        list.binary_search(&(file, importer)).is_ok()
    }

    pub(crate) fn has_call_in(&self, importer: u32) -> bool {
        self.importers.binary_search(&importer).is_ok()
    }

    pub(crate) fn has_call_of_other_file(&self, file: u32, importer: u32) -> bool {
        let list = &self.of_other_files;
        list.binary_search(&(file, importer)).is_ok()
    }
}

impl LinkerContext<'_, '_> {
    /// Needs to know which parts are live.
    pub(crate) fn find_async_imports(&mut self, worklist: &mut Vec<TreeShakeWork>) {
        if self.options.output_format == Format::InternalBakeDev
            || !self.bundle.has_any_top_level_await_modules
        {
            return;
        }
        let calls = self.import_calls(|file, _| self.is_async_with_wrapper(file));
        let mut importers: Vec<u32> = calls.iter().map(|it| it.importer).collect();
        importers.sort_numbers();
        importers.dedup();
        let flags = self.graph.meta.items_flags();
        let has_async_function =
            (self.graph.reachable_files.iter()).any(|it| self.is_async_with_wrapper(it.get()));
        let other_calls = match has_async_function {
            false => Vec::new(),
            true => self.import_calls(|file, importer| {
                let is_delayed = flags[importer as usize].is_async_or_has_async_dependency
                    || importers.binary_search(&importer).is_ok();
                is_delayed && self.has_esm_wrapper(file) && !self.is_async_with_wrapper(file)
            }),
        };
        let mut of_other_files: Vec<(u32, u32)> = (other_calls.iter())
            .map(|it| (it.file, it.importer))
            .collect();
        of_other_files.sort_numbers();
        of_other_files.dedup();
        let mut imports = AsyncImports {
            function: None,
            importers,
            of_other_files,
            of_awaited_importers: self.calls_that_importers_await(&calls),
        };
        for call in calls.into_iter().chain(other_calls) {
            let function = self.use_runtime_function(
                b"__importAsync",
                call.importer,
                call.part_index,
                worklist,
            );
            imports.function = Some(function);
        }
        for file in self.files_started_by_chunks() {
            if self.is_async_with_wrapper(file) {
                let part_index = self.graph.meta.items_wrapper_part_index()[file as usize].get();
                self.use_runtime_function(b"__startAsync", file, part_index, worklist);
            }
        }
        self.async_imports = imports;
    }

    fn has_esm_wrapper(&self, file: u32) -> bool {
        self.graph.meta.items_flags()[file as usize].wrap == WrapKind::Esm
            && self.graph.ast.items_wrapper_ref()[file as usize].is_valid()
            && self.graph.files_live.is_set(file as usize)
    }

    fn is_async_with_wrapper(&self, file: u32) -> bool {
        self.graph.meta.items_flags()[file as usize].is_async_or_has_async_dependency
            && self.has_esm_wrapper(file)
    }

    /// `is_wanted` is asked with the file and its importer.
    fn import_calls(&self, is_wanted: impl Fn(u32, u32) -> bool) -> Vec<ImportCall> {
        let graph = &self.graph;
        let mut calls = Vec::new();
        for file in &graph.reachable_files {
            let importer = file.get();
            let id = importer as usize;
            if !graph.files_live.is_set(id) {
                continue;
            }
            let records = graph.ast.items_import_records()[id].as_slice();
            for (part_index, part) in graph.ast.items_parts()[id].as_slice().iter().enumerate() {
                if !graph.parts_live[id].is_set(part_index) {
                    continue;
                }
                for &record_index in part.import_record_indices.iter() {
                    let record = &records[record_index as usize];
                    if record.kind == ImportKind::Dynamic
                        && record.source_index.is_valid()
                        && is_wanted(record.source_index.get(), importer)
                        && !self.is_external_dynamic_import(record, importer)
                    {
                        let mut statements = part.stmts.slice().iter();
                        calls.push(ImportCall {
                            file: record.source_index.get(),
                            importer,
                            part_index: part_index as u32,
                            can_be_awaited: !statements
                                .any(|it| import_of_statement(it) == Some(record_index)),
                        });
                    }
                }
            }
        }
        calls
    }

    /// The file and the importer of each call whose file waits for the importer, which may await the call. Sorted.
    fn calls_that_importers_await(&self, calls: &[ImportCall]) -> Vec<(u32, u32)> {
        let mut awaited: Vec<(u32, u32)> = (calls.iter())
            .filter(|it| it.can_be_awaited && self.is_async_with_wrapper(it.importer))
            .map(|it| (it.file, it.importer))
            .collect();
        if awaited.is_empty() {
            return awaited;
        }
        let (graph_of_file, _) = self.files_that_load_each_other();
        awaited.retain(|it| graph_of_file[it.0 as usize] == graph_of_file[it.1 as usize]);
        awaited.sort_numbers();
        awaited.dedup();

        let files = self.graph.ast.items_import_records();
        let mut waits_for = vec![u32::MAX; files.len()];
        let mut current = u32::MAX;
        awaited.retain(|&(file, importer)| {
            if current != file {
                current = file;
                let mut pending = vec![file];
                while let Some(module) = pending.pop() {
                    if core::mem::replace(&mut waits_for[module as usize], file) == file {
                        continue;
                    }
                    let imports = (files[module as usize].iter())
                        .filter(|it| it.kind == ImportKind::Stmt && it.source_index.is_valid())
                        .map(|it| it.source_index.get());
                    pending.extend(imports.filter(|&it| self.is_async_with_wrapper(it)));
                }
            }
            waits_for[importer as usize] == file
        });
        awaited
    }

    fn use_runtime_function(
        &mut self,
        name: &[u8],
        file: u32,
        part_index: u32,
        worklist: &mut Vec<TreeShakeWork>,
    ) -> Ref {
        let function = self.runtime_function(name);
        self.graph
            .generate_symbol_import_and_use(file, part_index, function, 1, Index::RUNTIME);
        let parts = self.top_level_symbols_to_parts_for_runtime(function);
        worklist.extend(parts.iter().map(|&part_index| TreeShakeWork::Part {
            part_index,
            source_index: Index::RUNTIME.get(),
        }));
        self.drain_tree_shake_worklist(worklist, &mut bun_hash::FxHashSet::default());
        function
    }

    /// The number of each file's group, and the files of each group.
    pub(crate) fn files_that_load_each_other(&self) -> (Vec<u32>, Vec<Vec<usize>>) {
        let graph = &self.graph;
        let mut edges: Vec<Vec<u32>> = vec![Vec::new(); graph.ast.len()];
        for file in &graph.reachable_files {
            let id = file.get() as usize;
            let records = graph.ast.items_import_records()[id].as_slice();
            let loaded = records.iter().map(|record| record.source_index);
            edges[id].extend(loaded.filter(|it| it.is_valid()).map(|it| it.get()));
        }
        strongly_connected_components(&edges)
    }
}
