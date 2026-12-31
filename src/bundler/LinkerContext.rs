use crate::mal_prelude::*;
use bun_sort::SortByNumber;
use core::sync::atomic::Ordering;

use crate::Error as BunError;
use bun_alloc::{AllocError, Arena as Bump};
use bun_ast::{Data, Loc, Log, Range, Source};
use bun_collections::{ArrayHashMap, AutoBitSet, HashMap, MultiArrayList, VecExt, index_sort};
use bun_core::{self as bun, FeatureFlags};
use bun_core::{string_joiner::StringJoiner, strings};
use bun_hash::FxHashSet;
use bun_sourcemap::{self as SourceMap, InputSourceMap, LineOffsetTable, SourceMapPieces};
// Note: alias the *module* (not the `ThreadPool` struct) so
// `ThreadPoolLib::Task` / `ThreadPoolLib::Batch` resolve as nested items.
use crate::bake_types as bake;
use bun_ast::{ImportKind, ImportRecord};
use bun_sema::components::strongly_connected_components;
use bun_threading::{WaitGroup, thread_pool as ThreadPoolLib};

use crate::BundledAst as JSAst;
use bun_ast::{
    Binding, DeclaredSymbol, Dependency, ExportsKind, Expr, NamedImport, Part, Ref, Stmt, TlaCheck,
};
// Note: `crate::Index` (= `bun_ast::Index`) — the
// bundler's source-index newtype. `bun_ast::Index` is layout-identical
// but a distinct type; LinkerGraph/JSMeta/etc. are typed against the crate
// re-export, so use that here.
use crate::Index;
use bun_ast::{E, G, S};
use bun_js_parser::lexer as lex;
use bun_js_parser::parse::parse_entry::{ModuleSyntax, parse_only_text};
use bun_js_printer::{self as js_printer, keep_names, renamer};

use crate::bun_node_fallbacks as NodeFallbackModules;
use bun_ast::SideEffects;
use bun_resolver::Resolver;

use crate::Graph::{CssAsts, Graph};
use crate::bun_renamer::ChunkRenamer;
use crate::chunk::ChunkOutput;
use crate::linker_graph::{is_external_dynamic_import, top_level_symbol_to_parts};
use crate::options::{BundleOptions, CompileMode, Format, Loader, SourceMapOption, Target};
use crate::source_map::{CompileResultsForSourceMap, DataForSourceMap, SourceMapOptions};
use crate::{
    AdditionalFile, BundleV2, Chunk, ContentHasher, ImportTracker, LinkerGraph, MangledProps,
    StableRef, WrapKind,
};

bun_core::declare_scope!(LinkerCtx, visible);
bun_core::declare_scope!(TreeShake, hidden);

// Scoped-log wrappers; re-exported so `linker_context/*` submodules import directly.
bun_core::define_scoped_log!(debug, crate::linker_context_mod::LinkerCtx);
pub(crate) use debug;
bun_core::define_scoped_log!(debug_tree_shake, crate::linker_context_mod::TreeShake);

// Re-exports from sibling modules in `linker_context/`.
// Module declarations live in `lib.rs::linker_context`.
pub(crate) use crate::linker_context::scan_imports_and_exports::scan_imports_and_exports;

use crate::linker_context::batches::MIN_BATCH_LEN;
pub(crate) use crate::linker_context::compute_chunks::compute_chunks;
pub use crate::linker_context::metafile_builder as MetafileBuilder;
// do_step5 / create_exports_for_file are inherent methods on LinkerContext (see
// `linker_context/doStep5.rs`), not free functions — no item re-export.
pub(crate) use crate::linker_context::compute_cross_chunk_dependencies::compute_cross_chunk_dependencies;
pub(crate) use crate::linker_context::generate_chunks_in_parallel::generate_chunks_in_parallel;
pub(crate) use crate::linker_context::rename_symbols_in_chunk::{
    BatchSymbols, rename_symbols_in_chunk,
};

pub(crate) struct LinkerContext<'l, 'a> {
    pub(crate) bundle: &'l BundleV2<'a>,
    pub(crate) graph: LinkerGraph<'a>,
    pub(crate) resolver: &'l Resolver<'a>,

    /// We may need to refer to the "__esm" and/or "__commonJS" runtime symbols
    pub(crate) cjs_runtime_ref: Ref,
    pub(crate) esm_runtime_ref: Ref,

    /// We may need to refer to the CommonJS "module" symbol for exports
    pub(crate) unbound_module_ref: Ref,

    /// We may need to refer to the "__promiseAll" runtime symbol
    pub(crate) promise_all_runtime_ref: Ref,
    /// `__preload` / `__chunks`: modulepreload for split browser `import()`s.
    pub(crate) preload_runtime_ref: Ref,
    pub(crate) chunks_runtime_ref: Ref,

    pub(crate) options: LinkerOptions<'l>,

    /// string buffer containing prefix for each unique keys
    pub(crate) unique_key_prefix: &'a [u8],

    pub(crate) source_maps: SourceMapData<'l, 'a>,

    /// Used by Bake to extract []CompileResult before it is joined.
    /// CYCLEBREAK GENUINE: erased bake::DevServer (see bundle_v2::dispatch).
    pub(crate) dev_server: Option<crate::dispatch::DevServerHandle>,
    pub(crate) framework: Option<&'l bake::Framework>,

    pub(crate) mangled_props: MangledProps,

    /// One name per binding that crosses a chunk boundary, shared by the
    /// chunk that exports it and every chunk that imports it
    /// (`assign_cross_chunk_names`).
    pub(crate) cross_chunk_names: bun_js_printer::renamer::CrossChunkNames<'a>,
    /// `renamer_rows`, for every chunk's `NumberRenamer`. `None`: a file is in several chunks.
    pub(crate) renamer_rows: Option<&'a [u32]>,
    /// What `generate_chunks_in_parallel` printed, in chunk order. Empty without `options.metafile`.
    pub(crate) compile_results: Vec<crate::CompileResult>,

    /// User entry points (by source index) that reach a split browser `import()`: their chunk registers the chunk graph.
    pub(crate) preload_entries: AutoBitSet,
    /// See `find_copied_css_stubs`. Its length is 0 if there are none.
    pub(crate) copied_css_stubs: bun_collections::DynamicBitSet,
    /// Files whose only top-level effect, `init_x()` / `require_x()` calls,
    /// `merge_small_chunks` proved to be no-ops where it moved them: a chunk
    /// their chunk imports makes the same calls first.
    pub(crate) inits_already_done: Option<AutoBitSet>,
    /// The part `scan_imports_and_exports` adds to each entry point file (`u32::MAX` elsewhere).
    pub(crate) entry_point_part_indices: Vec<u32>,
    /// Async modules that import each other, directly or through others, have the same number.
    import_cycle_of_async_file: std::sync::OnceLock<Vec<u32>>,
}

// SAFETY: workers share `&LinkerContext`. Of `bundle` they read the graph, the transpilers and the
// framework, and get their `Worker` from the pool, which locks its map. `bundle.graph.ast` is empty,
// or what its rows point to is shared with `graph.ast`; see `LinkerGraph` for what workers write.
// Workers do not access the transpilers' log, and only test whether `dev_server` is `Some`.
unsafe impl Sync for LinkerContext<'_, '_> {}

impl<'l, 'a> LinkerContext<'l, 'a> {
    #[inline]
    pub(crate) fn parse_graph(&self) -> &'l Graph<'a> {
        &self.bundle.graph
    }

    /// The options of the transpiler that parsed the files of `chunk`.
    pub(crate) fn options_for_chunk(&self, chunk: &Chunk) -> &'l BundleOptions<'a> {
        if chunk
            .flags
            .contains(crate::chunk::Flags::IS_BROWSER_CHUNK_FROM_SERVER_BUILD)
        {
            let client = self.bundle.client_transpiler_ref();
            &client
                .expect("infallible: the client transpiler parsed this chunk")
                .options
        } else {
            &self.bundle.transpiler.options
        }
    }

    /// The targets that the file is minified for, if it is a style sheet.
    pub(crate) fn css_targets(&self, source_index: u32) -> bun_css::Targets {
        let target = self.graph.ast.items_target()[source_index as usize];
        self.bundle.transpiler.options.css_targets(target)
    }

    #[inline]
    pub(crate) fn worker_pool(&self) -> &'l bun_threading::ThreadPool {
        self.parse_graph().pool().worker_pool()
    }

    /// Split browser ESM builds preload each `import()`ed chunk's static imports.
    pub(crate) fn module_preload(&self) -> bool {
        self.options.module_preload
            && self.graph.code_splitting
            && self.options.target == Target::Browser
            && self.options.output_format == Format::Esm
            && self.chunks_runtime_ref.is_valid()
    }

    /// An `import()` — or a split `require()` — whose target is a
    /// chunk entry point: the record is resolved at runtime against the
    /// target's chunk instead of binding to a wrapper.
    pub(crate) fn is_external_dynamic_import(
        &self,
        record: &ImportRecord,
        source_index: u32,
    ) -> bool {
        is_external_dynamic_import(
            self.graph.code_splitting,
            self.graph.files.items_entry_point_kind(),
            record,
            source_index,
        )
    }

    /// The bundled file a live part's import record makes the importer's
    /// chunk load, if any: not a split `import()` / `require()`, which loads
    /// on demand, and not an `import` or `export ... from` of a side-effect-free
    /// file, which prints nothing (the bindings used from it are part
    /// dependencies). Chunk assignment follows these edges, so everything that
    /// reasons about which chunks load together must too.
    pub(crate) fn file_loaded_by_import(
        &self,
        record: &ImportRecord,
        source_index: u32,
    ) -> Option<u32> {
        if !record.source_index.is_valid() || self.is_external_dynamic_import(record, source_index)
        {
            return None;
        }
        let other = record.source_index.get();
        if record.kind == ImportKind::Stmt && self.file_has_no_side_effects(other) {
            return None;
        }
        Some(other)
    }

    /// The CSS file that `source_index` is the JavaScript stub of.
    pub(crate) fn css_source_index(&self, source_index: u32) -> Option<Index> {
        self.parse_graph().input_files.items_css_source_index()[source_index as usize]
    }

    /// How many of the next `files` (out of `total`) one task takes, and at least one. Thousands of
    /// tiny tasks contend for the queue and for neighboring rows, but a large file gets its own.
    #[inline(never)]
    pub(crate) fn files_in_task(
        &self,
        total: usize,
        files: &mut dyn Iterator<Item = Index>,
    ) -> usize {
        const MAX_BYTES: usize = 16 * 1024;
        // A short `export *` can stand for thousands of them.
        const BYTES_PER_EXPORT: usize = 32;

        let mut bytes = 0;
        let fitting = files.take((total / 512).min(16)).take_while(|&file| {
            let input = self.css_source_index(file.get()).unwrap_or(file);
            let exports = &self.graph.meta.items_resolved_exports()[file.get() as usize];
            bytes +=
                self.get_source(input.get()).contents.len() + exports.count() * BYTES_PER_EXPORT;
            bytes <= MAX_BYTES
        });
        fitting.count().max(1)
    }

    /// The file of a page's `record`, if that is a script that is bundled in a function.
    pub(crate) fn wrapped_script(&self, record: &ImportRecord) -> Option<u32> {
        if record.kind != ImportKind::Stmt
            || !record.source_index.is_valid()
            || record
                .flags
                .contains(bun_ast::ImportRecordFlags::IS_PRELOADED_WORKER)
        {
            return None;
        }
        let script = record.source_index.get();
        let is_wrapped = self.graph.meta.items_flags()[script as usize].wrap != WrapKind::None
            && self.graph.ast.items_wrapper_ref()[script as usize].is_valid()
            && self.parse_graph().css_asts[script as usize].is_none();
        is_wrapped.then_some(script)
    }

    /// Calls `each` with every other file that loading `source_index` loads first:
    /// what the import records of its live parts load
    /// (`file_loaded_by_import`) and the files declaring the bindings those
    /// parts use. A CSS or HTML file has no parts; every record counts.
    pub(crate) fn for_each_file_loaded_by(&self, source_index: u32, mut each: impl FnMut(u32)) {
        let records = &self.graph.ast.items_import_records()[source_index as usize];
        if self.parse_graph().css_asts[source_index as usize].is_some()
            || self.parse_graph().input_files.items_loader()[source_index as usize] == Loader::Html
        {
            for record in records.iter() {
                if record.source_index.is_valid() && record.source_index.get() != source_index {
                    each(record.source_index.get());
                }
            }
            return;
        }
        if let Some(css) = self.css_source_index(source_index) {
            each(css.get());
        }
        let parts_live = &self.graph.parts_live[source_index as usize];
        for (part_index, part) in self.graph.ast.items_parts()[source_index as usize]
            .as_slice()
            .iter()
            .enumerate()
        {
            if !parts_live.is_set(part_index) {
                continue;
            }
            for &record_index in part.import_record_indices.iter() {
                if let Some(other) =
                    self.file_loaded_by_import(&records[record_index as usize], source_index)
                    && other != source_index
                {
                    each(other);
                }
            }
            for dependency in part.dependencies.iter() {
                if dependency.source_index.get() != source_index {
                    each(dependency.source_index.get());
                }
            }
        }
    }

    /// `"sideEffects": false` (or the resolver's equivalent), unless
    /// `--ignore-dce-annotations` says not to trust it.
    pub(crate) fn file_has_no_side_effects(&self, source_index: u32) -> bool {
        self.parse_graph().input_files.items_side_effects()[source_index as usize]
            != SideEffects::HasSideEffects
            && !self.options.ignore_dce_annotations
    }

    /// Note: this should call a `MimallocArena` debug hook
    /// (`helpCatchMemoryIssues`), but `Graph.heap` is currently
    /// `bun_alloc::Arena = bumpalo::Bump`, which has no such hook, so this is a
    /// no-op until the arena type is swapped to the real `MimallocArena`. The
    /// call sites are already gated on `FeatureFlags::HELP_CATCH_MEMORY_ISSUES`.
    #[inline]
    pub(crate) fn check_for_memory_corruption(&self) {
        // For this to work, you need mimalloc's debug build enabled.
        //    make mimalloc-debug
        // Becomes `self.parse_graph().heap.help_catch_memory_issues()`
        // if `Graph.heap` ever grows the `MimallocArena` debug hook (see the
        // doc comment above).
    }
}

#[allow(non_snake_case)]
pub mod EntryPoint {
    pub(crate) use crate::entry_point::Kind;
}
use crate::bundled_ast::Flags as AstFlags;
type DeclaredSymbolList = bun_ast::DeclaredSymbolList;

impl<'l, 'a> LinkerContext<'l, 'a> {
    pub(crate) fn arena(&self) -> &'a Bump {
        self.graph.arena()
    }

    pub(crate) fn should_include_part(&self, source_index: crate::IndexInt, part: &Part) -> bool {
        // As an optimization, ignore parts containing a single import statement to
        // an internal non-wrapped file. These will be ignored anyway and it's a
        // performance hit to include the part only to discover it's unnecessary later.
        let stmts: &[Stmt] = part.stmts.slice();
        if let [only] = stmts {
            if let Some(s_import) = only.data.s_import() {
                let record = &self.graph.ast.items_import_records()[source_index as usize]
                    [s_import.import_record_index as usize];
                if record.source_index.is_valid()
                    && self.graph.meta.items_flags()[record.source_index.get() as usize].wrap
                        == WrapKind::None
                {
                    return false;
                }
            }
        }

        true
    }

    pub(crate) fn load(
        bundle: &'l BundleV2<'a>,
        mut graph: LinkerGraph<'a>,
        reachable: &[Index],
    ) -> Result<Self, BunError> {
        let _trace = bun::perf::trace("Bundler.CloneLinkerGraph");
        let parse_graph = &bundle.graph;
        let entry_points: &[Index] = &parse_graph.entry_points;

        graph.code_splitting = bundle.transpiler.options.code_splitting;
        graph.reachable_files = reachable.to_vec();
        graph.load(
            entry_points,
            parse_graph.input_files.items_source(),
            &parse_graph.server_component_boundaries,
            bundle.dynamic_import_entry_points.keys(),
            &parse_graph.entry_point_original_names,
        )?;

        let runtime_named_exports = &graph.ast.items_named_exports()[Index::RUNTIME.get() as usize];
        let runtime_export =
            |name: &[u8]| runtime_named_exports.get(name).map(|export| export.ref_);

        let mut this = Self {
            bundle,
            resolver: &bundle.transpiler.resolver,
            cjs_runtime_ref: runtime_export(b"__commonJS").expect("infallible: runtime export"),
            esm_runtime_ref: runtime_export(b"__esm").expect("infallible: runtime export"),
            unbound_module_ref: Ref::NONE,
            promise_all_runtime_ref: runtime_export(b"__promiseAll")
                .expect("infallible: runtime export"),
            // Browser runtime only (`RUNTIME_PRELOAD_BROWSER`).
            preload_runtime_ref: runtime_export(b"__preload").unwrap_or(Ref::NONE),
            chunks_runtime_ref: runtime_export(b"__chunks").unwrap_or(Ref::NONE),
            graph,
            options: LinkerOptions::new(&bundle.transpiler.options),
            unique_key_prefix: b"",
            source_maps: SourceMapData {
                line_offsets: SourceMapTasks::new(&bundle.line_offset_wait_group),
                slow_line_offsets: SourceMapTasks::new(&bundle.line_offset_wait_group),
                quoted_contents: SourceMapTasks::new(&bundle.quoted_contents_wait_group),
                loaded_maps: SourceMapTasks::new(&bundle.line_offset_wait_group),
                late_quoted_contents: SourceMapTasks::new(&bundle.quoted_contents_wait_group),
                input_source_maps: HashMap::default(),
            },
            dev_server: bundle.dev_server,
            framework: bundle.framework.as_deref(),
            mangled_props: Default::default(),
            cross_chunk_names: Default::default(),
            renamer_rows: None,
            compile_results: Vec::new(),
            preload_entries: AutoBitSet::init_empty(0).expect("static AutoBitSet"),
            copied_css_stubs: Default::default(),
            inits_already_done: None,
            entry_point_part_indices: Vec::new(),
            import_cycle_of_async_file: Default::default(),
        };

        let files: Vec<u32> = (0..this.graph.ast.len() as u32).collect();
        let graph = &this.graph;
        let rows = this.map_files(&files, |file| {
            (graph.copy_symbols_of(file), graph.own_exports_of(file))
        });
        let all_symbols = &mut this.graph.symbols.symbols_for_source;
        all_symbols.reserve_exact(files.len());
        for ((symbols, exports), row) in rows.zip(this.graph.meta.items_resolved_exports_mut()) {
            all_symbols.push(symbols);
            *row = exports;
        }

        if this.options.output_format == Format::Cjs {
            this.unbound_module_ref = this.graph.generate_new_symbol(
                Index::RUNTIME.get(),
                bun_ast::symbol::Kind::Unbound,
                b"module",
            );
        }

        if this.options.output_format == Format::Cjs || this.options.output_format == Format::Iife {
            let ast_cols = this.graph.ast.split_mut();
            let exports_kind: &mut [ExportsKind] = ast_cols.exports_kind;
            let ast_flags_list: &mut [AstFlags] = ast_cols.flags;
            let meta_flags_list = this.graph.meta.items_flags_mut();

            for entry_point in entry_points.iter() {
                let ast_flags: AstFlags = ast_flags_list[entry_point.get() as usize];

                // Loaders default to CommonJS when they are the entry point and the output
                // format is not ESM-compatible since that avoids generating the ESM-to-CJS
                // machinery.
                if ast_flags.contains(AstFlags::HAS_LAZY_EXPORT) {
                    exports_kind[entry_point.get() as usize] = ExportsKind::Cjs;
                }

                // Entry points with ES6 exports must generate an exports object when
                // targeting CommonJS. Only its own `module.exports` observes those of an IIFE.
                if ast_flags.contains(AstFlags::USES_EXPORT_KEYWORD)
                    && (this.options.output_format == Format::Cjs
                        || ast_flags.contains(AstFlags::USES_MODULE_REF))
                {
                    ast_flags_list[entry_point.get() as usize].insert(AstFlags::USES_EXPORTS_REF);
                    meta_flags_list[entry_point.get() as usize]
                        .force_include_exports_for_entry_point = true;
                }
            }
        }

        Ok(this)
    }

    /// Printing waits for line offsets, and those of such a file can outlast the steps after tree shaking.
    fn has_slow_line_offsets(&self, file: Index) -> bool {
        const MIN_SIZE: usize = 128 * 1024;
        self.get_source(file.get()).contents.len() >= MIN_SIZE
    }

    fn start_slow_line_offsets(&mut self) {
        let mut files = self.graph.reachable_files.clone();
        files.retain(|&file| self.has_slow_line_offsets(file));
        let batch =
            (self.source_maps.slow_line_offsets).create_batch(self.bundle, &self.graph, &files);
        self.worker_pool().schedule(batch);
    }

    pub(crate) fn compute_data_for_source_map(&mut self, mut files: Vec<Index>) {
        debug_assert!(self.options.source_maps != SourceMapOption::None);
        let mut not_started = files.clone();
        if !self.source_maps.slow_line_offsets.is_empty() {
            not_started.retain(|&file| !self.has_slow_line_offsets(file));
        }
        // line offsets block sooner and are faster to compute, so we should schedule those first
        let mut batch =
            self.source_maps
                .line_offsets
                .create_batch(self.bundle, &self.graph, &not_started);
        files.retain(|index| !self.expects_contents_from_map(index.get()));
        if self.options.css_source_maps == SourceMapOption::None {
            files.retain(|index| self.parse_graph().css_asts[index.get() as usize].is_none());
        }
        batch.push((self.source_maps.quoted_contents).create_batch(
            self.bundle,
            &self.graph,
            &files,
        ));
        self.worker_pool().schedule(batch);
    }

    /// Not for a stylesheet, which can be printed without being live.
    fn expects_contents_from_map(&self, index: crate::IndexInt) -> bool {
        self.options.input_source_maps
            && self.parse_graph().css_asts[index as usize].is_none()
            && source_map_comment(self.parse_graph(), index).is_some()
    }

    /// Runs after tree shaking, so that the map of an unused file is not read.
    #[optimize(size)]
    fn start_loading_input_source_maps(&mut self) {
        let mut files = self.graph.reachable_files.clone();
        files.retain(|index| {
            self.graph.files_live.is_set(index.get() as usize)
                && source_map_comment(self.parse_graph(), index.get()).is_some()
        });
        let batch = (self.source_maps.loaded_maps).create_batch(self.bundle, &self.graph, &files);
        self.worker_pool().schedule(batch);
    }

    #[optimize(size)]
    pub(crate) fn finish_loading_input_source_maps(&mut self, log: &Log) {
        let mut without_map = Vec::new();
        for task in self.source_maps.loaded_maps.wait() {
            let index = task.source_index;
            match task.result {
                None => {}
                Some(Ok(map)) => {
                    self.source_maps.input_source_maps.insert(index, map);
                    continue;
                }
                Some(Err((comment, reason))) => {
                    let source = self.get_source(index);
                    crate::input_source_map::warn_about_invalid_map(log, source, comment, reason);
                }
            }
            if self.expects_contents_from_map(index) {
                without_map.push(Index::init(index));
            }
        }
        let batch = (self.source_maps.late_quoted_contents).create_batch(
            self.bundle,
            &self.graph,
            &without_map,
        );
        self.worker_pool().schedule(batch);
    }

    pub(crate) fn input_source_map(
        &self,
        source_index: crate::IndexInt,
    ) -> Option<&InputSourceMap> {
        self.source_maps.input_source_maps.get(&source_index)
    }

    /// JavaScript imports the stub of a stylesheet instead. Making the exports also checks `composes`.
    pub(crate) fn is_css_without_exports(&self, source_index: crate::IndexInt) -> bool {
        let sheet = self.parse_graph().css_asts[source_index as usize].as_deref();
        let is_unread_stub = self.parse_graph().input_files.items_flags()[source_index as usize]
            .contains(crate::Graph::InputFileFlags::IS_UNREAD_CSS_STUB)
            && self.graph.meta.items_flags()[source_index as usize].wrap == WrapKind::None;
        (is_unread_stub || sheet.is_some_and(|sheet| sheet.composes.count() == 0))
            && self.options.output_format != Format::InternalBakeDev
            && !self.graph.files.items_entry_point_kind()[source_index as usize].is_entry_point()
    }

    /// Ends the borrow of the bundle.
    pub(crate) fn into_graph(self) -> LinkerGraph<'a> {
        self.graph
    }

    fn process_html_import_files(&mut self, log: &Log) -> Result<(), LinkError> {
        let parse_graph = self.parse_graph();
        let server_source_indices = &parse_graph.html_imports;
        let mut is_page_missing = false;
        if !server_source_indices.is_empty() {
            let actual_ref = self.graph.runtime_function(b"__jsonParse");
            let sources = parse_graph.input_files.items_source();
            let browser_paths = &parse_graph.build_graphs[Target::Browser];

            for &html_import in server_source_indices.iter() {
                let path = &sources[html_import as usize].path;
                let Some(source_index) = browser_paths.get_path(path) else {
                    log.add_error_fmt(
                        Some(&sources[html_import as usize]),
                        bun_ast::Loc::EMPTY,
                        format_args!(
                            "{} is imported as an HTML page, but the browser build did not bundle it",
                            bun_core::fmt::quote(path.pretty)
                        ),
                    );
                    is_page_missing = true;
                    continue;
                };

                self.graph.html_source_indices.push(source_index);

                // S.LazyExport is a call to __jsonParse. Each accessor returns
                // `Option`; `.unwrap()` panics on shape mismatch.
                let original_ref = (*self.graph.ast.items_parts()[html_import as usize][1].stmts)
                    [0]
                .data
                .s_lazy_export()
                .unwrap()
                .e_call()
                .unwrap()
                .target
                .data
                .e_import_identifier()
                .unwrap()
                .ref_;

                // Make the __jsonParse in that file point to the __jsonParse in the runtime chunk.
                self.graph.symbol(original_ref).link.set(actual_ref);

                // When --splitting is enabled, we have to make sure we import the __jsonParse function.
                self.graph.generate_symbol_import_and_use(
                    html_import,
                    Index::part(1u32).get(),
                    actual_ref,
                    1,
                    Index::RUNTIME,
                );
            }
        }
        match is_page_missing {
            true => Err(LinkError::BuildFailed),
            false => Ok(()),
        }
    }

    /// The side of the output file of `chunk`.
    pub(crate) fn chunk_side(&self, chunk: &Chunk) -> crate::options::Side {
        use crate::options::Side;
        if matches!(chunk.content, crate::chunk::Content::Css(_))
            || chunk
                .flags
                .contains(crate::chunk::Flags::IS_BROWSER_CHUNK_FROM_SERVER_BUILD)
        {
            return Side::Client;
        }
        match self.graph.ast.items_target()[chunk.entry_point.source_index() as usize] {
            Target::Browser => Side::Client,
            _ => Side::Server,
        }
    }

    /// The output kind of the output file of `chunk`.
    pub(crate) fn chunk_output_kind(&self, chunk: &Chunk) -> crate::options::OutputKind {
        use crate::options::OutputKind;
        if matches!(chunk.content, crate::chunk::Content::Css(_)) {
            OutputKind::Asset
        } else if chunk.entry_point.is_entry_point() {
            self.graph.files.items_entry_point_kind()[chunk.entry_point.source_index() as usize]
                .output_kind()
        } else {
            OutputKind::Chunk
        }
    }

    /// Whether `chunk` is one that bytecode (and, in an executable, module info) is made for. The output file list
    /// counts those files with this before they are made (`OutputFileList::calculate_output_file_list_capacity`).
    pub(crate) fn chunk_gets_bytecode(&self, chunk: &Chunk) -> bool {
        // The CSS chunk of a JavaScript entry point has that entry point's loader.
        let loader = if chunk.entry_point.is_entry_point() {
            self.parse_graph().input_files.items_loader()[chunk.entry_point.source_index() as usize]
        } else {
            crate::options::Loader::Js
        };
        chunk.content.is_javascript() && loader.is_javascript_like()
    }

    #[inline(never)]
    pub(crate) fn link(&mut self, log: &Log) -> Result<Box<[Chunk<'a>]>, LinkError> {
        // With more files these tasks would hold up the parallel steps, and many would be for dead files.
        let maps_every_file = self.graph.reachable_files.len() <= MIN_BATCH_LEN;
        if self.options.source_maps != SourceMapOption::None {
            match maps_every_file {
                true => self.compute_data_for_source_map(self.graph.reachable_files.clone()),
                false => self.start_slow_line_offsets(),
            }
        }

        self.process_html_import_files(log)?;

        if FeatureFlags::HELP_CATCH_MEMORY_ISSUES {
            self.check_for_memory_corruption();
        }

        // Validate top-level await for all files first.
        if self.bundle.has_any_top_level_await_modules {
            let input_files = self.parse_graph().input_files.items_source();
            let css_asts = &self.parse_graph().css_asts;
            let ast = self.graph.ast.split_mut();
            let import_records_list = &*ast.import_records;
            let flags = self.graph.meta.items_flags_mut();
            let files_len = self.graph.files.len();
            let import_records_len = import_records_list.len();

            // Process all files in source index order, like esbuild does
            let mut source_index: u32 = 0;
            while (source_index as usize) < files_len {
                // Skip runtime
                if source_index == Index::RUNTIME.get() {
                    source_index += 1;
                    continue;
                }

                // Skip if not a JavaScript AST
                if source_index as usize >= import_records_len {
                    source_index += 1;
                    continue;
                }

                // Skip CSS files
                if css_asts[source_index as usize].is_some() {
                    source_index += 1;
                    continue;
                }

                Self::validate_tla(
                    log,
                    source_index,
                    ast.top_level_await_keyword,
                    ast.tla_check,
                    input_files,
                    flags,
                    import_records_list,
                );

                source_index += 1;
            }

            // after validation propagate async through all importers.
            self.graph.propagate_async_dependencies();
        }

        scan_imports_and_exports(self, log)?;
        if self.bundle.has_any_top_level_await_modules {
            crate::source_phase_imports::report_sources_awaited_in_commonjs(self, log);
        }

        // Stop now if there were errors
        if log.has_errors() {
            return Err(LinkError::BuildFailed);
        }

        if FeatureFlags::HELP_CATCH_MEMORY_ISSUES {
            self.check_for_memory_corruption();
        }

        self.tree_shaking_and_code_splitting()?;
        if self.options.source_maps != SourceMapOption::None && !maps_every_file {
            let mut files = self.graph.reachable_files.clone();
            // A stylesheet can be printed without being live.
            files.retain(|file| {
                self.graph.files_live.is_set(file.get() as usize)
                    || self.parse_graph().css_asts[file.get() as usize].is_some()
            });
            self.compute_data_for_source_map(files);
        }
        if self.options.input_source_maps {
            self.start_loading_input_source_maps();
        }
        self.warn_about_ignored_bare_imports(log);
        if self.options.keep_names {
            self.check_for_pinned_naming_globals();
        }

        if FeatureFlags::HELP_CATCH_MEMORY_ISSUES {
            self.check_for_memory_corruption();
        }

        let mut chunks = compute_chunks(self, log)?;

        if log.has_errors() {
            return Err(LinkError::BuildFailed);
        }

        if FeatureFlags::HELP_CATCH_MEMORY_ISSUES {
            self.check_for_memory_corruption();
        }

        compute_cross_chunk_dependencies(self, &mut chunks)?;

        if FeatureFlags::HELP_CATCH_MEMORY_ISSUES {
            self.check_for_memory_corruption();
        }

        let graph = &self.graph;
        let files: Vec<u32> = (0..graph.ast.len() as u32).collect();
        let files = self.map_files(&files, move |file| {
            graph.symbols.has_link_to_link(file).then_some(file)
        });
        self.graph.symbols.follow_all(files.flatten());

        Ok(chunks)
    }

    #[cold]
    fn check_for_pinned_naming_globals(&mut self) {
        let graph = &self.graph;
        // Files without a CommonJS wrapper share their top-level scope.
        self.options.keep_names = !(graph.ast.items_module_scope().iter())
            .zip(graph.meta.items_flags())
            .enumerate()
            .any(|(index, (scope, flags))| {
                flags.wrap != WrapKind::Cjs
                    && keep_names::pins_naming_global(scope, &graph.symbols)
                    && graph.files_live.is_set(index)
            });
    }

    fn warn_about_ignored_bare_imports(&self, log: &Log) {
        let side_effects = self.parse_graph().input_files.items_side_effects();
        for (index, records) in self.graph.ast.items_import_records().iter().enumerate() {
            if !self.graph.files_live.is_set(index) {
                continue;
            }
            for record in records.iter() {
                if !record
                    .flags
                    .contains(bun_ast::ImportRecordFlags::WAS_ORIGINALLY_BARE_IMPORT)
                    || !record.source_index.is_valid()
                {
                    continue;
                }
                let other = record.source_index.get();
                let note: &[u8] = match side_effects.get(other as usize) {
                    Some(SideEffects::NoSideEffectsPackageJson) => {
                        b"\"sideEffects\" is false in the enclosing \"package.json\" file"
                    }
                    Some(SideEffects::NoSideEffectsPlugin) => {
                        b"A plugin returned \"sideEffects: false\" for it"
                    }
                    Some(SideEffects::NoSideEffectsPackageJsonArray) => {
                        b"It was excluded from the \"sideEffects\" array in the enclosing \"package.json\" file"
                    }
                    _ => continue,
                };
                let source = self.get_source(index as u32);
                if self.graph.files_live.is_set(other as usize) || source.path.is_node_module() {
                    continue;
                }
                log.add_range_warning_fmt_with_notes(
                    Some(source),
                    record.range,
                    Box::new([bun_ast::range_data(None, bun_ast::Range::NONE, note)]),
                    format_args!(
                        "Ignoring this import because \"{}\" was marked as having no side effects",
                        bstr::BStr::new(&self.get_source(other).path.pretty),
                    ),
                );
            }
        }
    }

    pub(crate) fn tree_shaking_and_code_splitting(&mut self) -> Result<(), AllocError> {
        let _trace = bun::perf::trace("Bundler.treeShakingAndCodeSplitting");

        // Size the per-file part-liveness bitsets now that `scan_imports_and_exports`
        // has finished pushing wrapper / entry-point parts.
        {
            let loaders = self.parse_graph().input_files.items_loader();
            let parts_col = self.graph.ast.items_parts();
            let mut parts_live: Vec<bun_collections::AutoBitSet> =
                Vec::with_capacity(parts_col.len());
            for (i, parts) in parts_col.iter().enumerate() {
                let mut bits = bun_collections::AutoBitSet::init_empty(parts.len())?;
                // `mark_file_live_for_tree_shaking` short-circuits for HTML and never
                // walks its parts, so seed the parts of the HTML loader's `ParseTask` here
                // (so the JS-chunk visitor follows every embedded import record).
                if loaders.get(i).is_some_and(|l| *l == Loader::Html) {
                    for (index, part) in parts.as_slice().iter().enumerate() {
                        if index == 1 || !part.import_record_indices.is_empty() {
                            bits.set(index);
                        }
                    }
                }
                parts_live.push(bits);
            }
            self.graph.parts_live = parts_live;
        }

        let entry_points_len = self.graph.entry_points.len();

        {
            let _trace2 = bun::perf::trace("Bundler.markFileLiveForTreeShaking");

            let mut worklist: Vec<TreeShakeWork> = Vec::new();
            let mut live_symbols = FxHashSet::default();

            // Tree shaking: Each entry point marks all files reachable from itself.
            // `import()` targets are marked live from the live part that holds
            // the `import()` instead (see `mark_part_live_step`).
            let root_dynamic_imports = !self.options.tree_shaking;
            for i in 0..entry_points_len {
                let entry_point = self.graph.entry_points.items_source_index()[i];
                if !root_dynamic_imports
                    && self.graph.files.items_entry_point_kind()[entry_point as usize]
                        == EntryPoint::Kind::DynamicImport
                {
                    continue;
                }
                self.mark_file_live_for_tree_shaking(&mut worklist, &mut live_symbols, entry_point);
            }

            if self.module_preload() {
                self.mark_preload_entries(&mut worklist, &mut live_symbols)?;
            }
        }

        {
            let _trace2 = bun::perf::trace("Bundler.markFileReachableForCodeSplitting");

            let file_entry_bits = self.graph.files.items_entry_bits_mut();
            // AutoBitSet needs to be initialized if it is dynamic
            if AutoBitSet::needs_dynamic(entry_points_len) {
                for bits in file_entry_bits.iter_mut() {
                    *bits = AutoBitSet::init_empty(entry_points_len)?;
                }
            } else if let Some(first) = file_entry_bits.first() {
                // assert that the tag is correct
                debug_assert!(matches!(first, AutoBitSet::Static(_)));
            }

            let mut queue = std::collections::VecDeque::new();
            let mut loaded_files = vec![LoadedFiles::Unasked; self.graph.files.len()];

            // Code splitting: Determine which entry points can reach which files. This
            // has to happen after tree shaking because there is an implicit dependency
            // between live parts within the same file. All liveness has to be computed
            // first before determining which entry points can reach which files.
            for i in 0..entry_points_len {
                let entry_point = self.graph.entry_points.items_source_index()[i];
                self.mark_file_reachable_for_code_splitting(
                    &mut queue,
                    &mut loaded_files,
                    entry_point,
                    i,
                );
            }
        }

        Ok(())
    }

    // CONCURRENCY: `each_iter` callback — runs on worker threads, one task per
    // `chunk_index`. Writes only to `output`.
    pub(crate) fn generate_js_renamer(
        &self,
        chunk: &Chunk,
        batches: &[BatchSymbols],
        output: &mut ChunkOutput<'_, 'a>,
    ) {
        let _worker = crate::thread_pool::Worker::get(self.bundle);
        if let crate::chunk::Content::Javascript(_) = chunk.content {
            output.renamer = rename_symbols_in_chunk(self, chunk, batches, output);
        }
    }

    /// Each chunk with its share of `compile_results`.
    pub(crate) fn printed_chunks<'c, 'k>(
        &'c self,
        chunks: &'c [Chunk<'k>],
    ) -> impl Iterator<Item = (&'c Chunk<'k>, &'c [crate::CompileResult])> {
        let mut rest = &self.compile_results[..];
        (chunks.iter())
            .map_while(move |it| Some((it, rest.split_off(..it.content.compile_result_count())?)))
    }

    pub(crate) fn renamer<'r>(&'r self, chunk_renamer: &'r ChunkRenamer) -> renamer::Renamer<'r> {
        match chunk_renamer {
            ChunkRenamer::None => unreachable!("ChunkRenamer not initialized"),
            ChunkRenamer::Number(r) => r.as_renamer(&self.graph.symbols, &self.cross_chunk_names),
            ChunkRenamer::Minify(r) => r.as_renamer(&self.graph.symbols),
        }
    }

    /// Second half of the minifying renamer under code splitting: names every
    /// slot `assign_cross_chunk_names` did not pin.
    pub(crate) fn finish_js_renamer(chunk_renamer: &mut ChunkRenamer) {
        if let ChunkRenamer::Minify(r) = chunk_renamer {
            // Only allocation can fail here.
            r.finish();
        }
    }

    /// See [`BundleOptions::destination_dir`].
    pub(crate) fn destination_dir(&self, chunks: &[Chunk]) -> Option<&'l [u8]> {
        let has_map_file =
            |chunk: &Chunk| chunk.content.sourcemap(&self.options).has_external_files();
        (self.bundle.transpiler().options).destination_dir(chunks.iter().any(has_map_file))
    }

    /// An executable is made from buffers, and the development server serves them.
    pub(crate) fn writes_to_disk(&self) -> bool {
        !self.resolver.opts.output_dir.is_empty()
            && !self.options.compile_mode.is_executable()
            && self.dev_server.is_none()
    }

    pub(crate) fn data_for_source_map(&self, index: crate::IndexInt) -> DataForSourceMap<'_> {
        let quoted_contents = self.graph.files.items_quoted_source_contents();
        DataForSourceMap {
            path: &self.get_source(index).path,
            quoted_contents: quoted_contents[index as usize].as_deref(),
            input_source_map: self.input_source_map(index),
        }
    }

    pub(crate) fn generate_source_map_for_chunk(
        &self,
        chunks: &[Chunk],
        chunk: &Chunk,
        output: &ChunkOutput,
        results: &CompileResultsForSourceMap<'_>,
    ) -> Result<SourceMapPieces, BunError> {
        let has_map_file = chunk.content.sourcemap(&self.options).has_external_files();
        let is_in_html = self.options.compile_mode.is_standalone_html();

        // An output that is not written anywhere has `sources` relative to the working directory.
        let mut chunk_abs_dir = Path::from(&self.resolver.opts.output_dir);
        if let Some(dir) = self.destination_dir(core::slice::from_ref(chunk)) {
            chunk_abs_dir.set(dir);
            // An inline map ends up in the page.
            let pages = (is_in_html && !has_map_file).then_some(chunks);
            let page = pages.into_iter().flatten().find(|it| {
                matches!(it.content, crate::chunk::Content::Html)
                    && it.entry_point.entry_point_id() == chunk.entry_point.entry_point_id()
            });
            // The final hash is not known yet, but any hash gives as many directories.
            let mut template = page.map_or(&chunk.template, |it| &it.template).clone();
            template.placeholder.hash = Some(template.content_hash(output.isolated_hash));
            let mut rel_path = Vec::new();
            let _ = template.print(&mut rel_path, true);
            chunk_abs_dir.push(bun_paths::dirname_or_root(&rel_path));
        }

        results.generate_source_map(
            &|source_index| self.data_for_source_map(source_index),
            SourceMapOptions {
                omit_contents: self.writes_to_disk() && !is_in_html && has_map_file,
                chunk_abs_dir: &chunk_abs_dir,
                sources_are_urls: self.options.full_source_maps,
                debug_id: output.debug_id(chunk),
                can_have_shifts: matches!(
                    output.intermediate_output,
                    crate::chunk::IntermediateOutput::Pieces(_)
                ),
            },
        )
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum ScanCssImportsResult {
    Ok,
    Errors,
}

#[derive(thiserror::Error, Debug, strum::IntoStaticStr)]
pub enum LinkError {
    #[error("out of memory")]
    OutOfMemory,
    #[error("build failed")]
    BuildFailed,
    #[error("import resolution failed")]
    ImportResolutionFailed,
}

bun_core::oom_from_alloc!(LinkError);
impl From<BunError> for LinkError {
    fn from(e: BunError) -> Self {
        // OOM keeps its identity through
        // `load()`, so OOMs travelling as `crate::Error` must not be
        // misreported as build failures. Everything else collapses to
        // `BuildFailed`; user-facing diagnostics flow through the bundler `Log`,
        // not this variant.
        if matches!(e, BunError::Alloc(_)) {
            LinkError::OutOfMemory
        } else {
            LinkError::BuildFailed
        }
    }
}

pub(crate) struct LinkerOptions<'l> {
    pub(crate) generate_bytecode_cache: bool,
    pub(crate) generate_internal_module_bytecode: bool,
    /// See `CompileTargetBuiltins::Target`.
    pub(crate) target_builtins: Option<&'l [u8]>,
    pub(crate) bytecode_depth: u32,
    pub(crate) optimize_bytecode: bool,
    pub(crate) output_format: Format,
    pub(crate) ignore_dce_annotations: bool,
    pub(crate) emit_dce_annotations: bool,
    pub(crate) jsx_preserve: bool,
    pub(crate) deprecated_namespace_object_setters: bool,
    pub(crate) tree_shaking: bool,
    pub(crate) minify_whitespace: bool,
    pub(crate) minify_syntax: bool,
    pub(crate) minify_restructure: bool,
    pub(crate) keep_names: bool,
    hides_plugin_frames: std::sync::OnceLock<bool>,
    pub(crate) minify_identifiers: bool,
    pub(crate) is_library: bool,
    pub(crate) banner: &'l [u8],
    pub(crate) footer: &'l [u8],
    pub(crate) css_chunking: bool,
    /// Code splitting: side-effect-free chunks whose summed source size is
    /// below this also fold into a chunk more entry points load (0 = off).
    /// See `merge_small_chunks`.
    pub(crate) min_chunk_size: u64,
    pub(crate) fold_chunks: bool,
    pub(crate) entry_naming_has_hash: bool,
    pub(crate) module_preload: bool,
    pub(crate) source_maps: SourceMapOption,
    pub(crate) css_source_maps: SourceMapOption,
    pub(crate) line_limit: u32,
    pub(crate) abs_paths: crate::options::AbsPaths,
    pub(crate) legal_comments: crate::options::LegalComments,
    /// See [`BundleOptions::full_source_maps`].
    pub(crate) full_source_maps: bool,
    pub(crate) input_source_maps: bool,
    pub(crate) target: Target,
    pub(crate) compile_mode: CompileMode,
    pub(crate) metafile: bool,

    pub(crate) mode: LinkerOptionsMode,

    pub(crate) public_path: &'l [u8],
}

impl<'l> LinkerOptions<'l> {
    fn new(options: &'l BundleOptions<'_>) -> Self {
        use crate::options::CompileTargetBuiltins;
        Self {
            generate_bytecode_cache: options.bytecode,
            generate_internal_module_bytecode: options.bytecode
                && !matches!(options.compile_target_builtins, CompileTargetBuiltins::None),
            target_builtins: match &options.compile_target_builtins {
                CompileTargetBuiltins::Target(section) => Some(section),
                _ => None,
            },
            bytecode_depth: options.bytecode_depth,
            optimize_bytecode: options.optimize_bytecode,
            output_format: options.output_format,
            ignore_dce_annotations: options.ignore_dce_annotations,
            emit_dce_annotations: options.emit_dce_annotations,
            jsx_preserve: options.jsx_preserve,
            deprecated_namespace_object_setters: options.deprecated_namespace_object_setters,
            tree_shaking: options.tree_shaking,
            minify_whitespace: options.minify_whitespace,
            minify_syntax: options.minify_syntax,
            minify_restructure: options.minify_restructure && !options.is_library,
            keep_names: options.keep_names,
            hides_plugin_frames: Default::default(),
            minify_identifiers: options.minify_identifiers,
            is_library: options.is_library,
            banner: &options.banner,
            footer: &options.footer,
            css_chunking: options.css_chunking,
            min_chunk_size: options
                .min_chunk_size
                .unwrap_or_else(|| crate::options::default_min_chunk_size(options.target)),
            fold_chunks: options.fold_chunks,
            entry_naming_has_hash: crate::options::path_template_needs(
                &options.entry_naming,
                crate::options::PlaceholderField::Hash,
            ),
            module_preload: options.module_preload,
            source_maps: options.source_map,
            css_source_maps: match options.output.omit_css_sourcemaps {
                true => SourceMapOption::None,
                false => options.source_map_that_fits_destination(),
            },
            full_source_maps: options.full_source_maps(),
            input_source_maps: options.full_source_maps() && options.output.input_sourcemaps,
            legal_comments: options.legal_comments(),
            line_limit: options.output.line_limit,
            abs_paths: options.output.abs_paths,
            target: options.target,
            compile_mode: options.compile_mode,
            metafile: options.metafile,
            mode: LinkerOptionsMode::Bundle,
            public_path: &options.public_path,
        }
    }

    /// The name of a file in the generated code.
    pub(crate) fn code_path<'p>(&self, path: &bun_paths::fs::Path<'p>) -> &'p [u8] {
        if self.abs_paths.code && path.is_file() {
            path.text
        } else {
            path.pretty
        }
    }

    /// ESM bytecode in a `--compile` build: JSC does not parse the chunk, so
    /// its `JSModuleRecord` is built from a `ModuleInfo` the linker records
    /// while printing (see `post_process_js_chunk`).
    pub(crate) fn generates_module_info(&self) -> bool {
        self.generate_bytecode_cache
            && self.output_format == Format::Esm
            && self.compile_mode.is_executable()
    }

    /// Returns the module-record flags for `--banner` and `--footer`, which the printer never sees.
    pub(crate) fn raw_text_module_syntax(&self) -> ModuleSyntax {
        let mut syntax = ModuleSyntax::default();
        for text in [self.banner, self.footer] {
            if text.is_empty() {
                continue;
            }
            if let Some(piece) = parse_only_text(text, true, false, |parsed| parsed.module_syntax())
            {
                syntax.import_meta |= piece.import_meta;
                syntax.top_level_await |= piece.top_level_await;
            }
        }
        syntax
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum LinkerOptionsMode {
    Passthrough,
    Bundle,
}

pub(crate) struct SourceMapData<'l, 'a> {
    pub(crate) line_offsets: SourceMapTasks<'l, 'a, LineOffsets>,
    pub(crate) slow_line_offsets: SourceMapTasks<'l, 'a, LineOffsets>,
    pub(crate) quoted_contents: SourceMapTasks<'l, 'a, QuotedContents>,
    loaded_maps: SourceMapTasks<'l, 'a, LoadedMap>,
    /// For the files that turn out not to have the map that they link to.
    pub(crate) late_quoted_contents: SourceMapTasks<'l, 'a, QuotedContents>,
    input_source_maps: HashMap<crate::IndexInt, InputSourceMap>,
}

type LineOffsets = SourceMap::line_offset_table::List<bun_alloc::AstAlloc>;
type QuotedContents = Option<bun_alloc::AstVec<u8>>;
type LoadedMap = Option<Result<InputSourceMap, (Range, &'static str)>>;

/// One task per file. They run while the link goes on, so each keeps its result to itself.
pub(crate) struct SourceMapTasks<'l, 'a, T> {
    wait_group: &'l WaitGroup,
    tasks: Vec<SourceMapTask<'l, 'a, T>>,
}

struct SourceMapTask<'l, 'a, T> {
    task: ThreadPoolLib::CountedTask,
    bundle: &'l BundleV2<'a>,
    source_index: crate::IndexInt,
    approximate_line_count: u32,
    result: T,
}

impl<T> Drop for SourceMapTasks<'_, '_, T> {
    fn drop(&mut self) {
        self.wait_group.wait();
    }
}

impl<'l, 'a, T: SourceMapColumn> SourceMapTasks<'l, 'a, T> {
    fn new(wait_group: &'l WaitGroup) -> Self {
        Self {
            wait_group,
            tasks: Vec::new(),
        }
    }

    #[optimize(size)]
    fn create_batch(
        &mut self,
        bundle: &'l BundleV2<'a>,
        graph: &LinkerGraph<'a>,
        reachable: &[Index],
    ) -> ThreadPoolLib::Batch {
        let line_counts = graph.ast.items_approximate_newline_count();
        assert!(self.tasks.is_empty());
        self.wait_group.add(reachable.len());
        self.tasks = reachable
            .iter()
            .map(|source_index| SourceMapTask {
                task: ThreadPoolLib::CountedTask::new(Self::run, self.wait_group),
                bundle,
                source_index: source_index.get(),
                approximate_line_count: line_counts[source_index.get() as usize],
                result: T::default(),
            })
            .collect();
        let mut batch = ThreadPoolLib::Batch::default();
        for task in &mut self.tasks {
            // SAFETY: `tasks` is left alone until the wait group is done, which `drop` waits for.
            batch.push(unsafe { ThreadPoolLib::Batch::from(&raw mut task.task.task) });
        }
        batch
    }

    unsafe fn run(task: *mut ThreadPoolLib::Task) {
        // SAFETY: `task` is the field of an element of `tasks`, and nothing else touches an element
        // before the wait group is done.
        let task = unsafe { &mut *bun_core::from_field_ptr!(SourceMapTask<'l, 'a, T>, task, task) };
        // What `compute` allocates with `AstAlloc` lands in this worker's heap, which dropping the pool frees.
        let _worker = crate::thread_pool::Worker::get(task.bundle);
        task.result = T::compute(
            &task.bundle.graph,
            task.source_index,
            task.approximate_line_count,
        );
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.tasks.is_empty()
    }

    fn wait(&mut self) -> Vec<SourceMapTask<'l, 'a, T>> {
        self.wait_group.wait();
        core::mem::take(&mut self.tasks)
    }

    /// Waits for the tasks and moves their results to `column`, which is indexed by source index.
    pub(crate) fn finish(&mut self, column: &mut [T]) {
        for task in self.wait() {
            column[task.source_index as usize] = task.result;
        }
    }
}

pub(crate) trait SourceMapColumn: Default {
    fn compute(
        parse_graph: &Graph<'_>,
        source_index: crate::IndexInt,
        approximate_line_count: u32,
    ) -> Self;
}

impl SourceMapColumn for LineOffsets {
    fn compute(
        parse_graph: &Graph<'_>,
        source_index: crate::IndexInt,
        approximate_line_count: u32,
    ) -> Self {
        debug!("Computing LineOffsetTable: {}", source_index);
        let source: &Source = &parse_graph.input_files.items_source()[source_index as usize];
        let loader: Loader = parse_graph.input_files.items_loader()[source_index as usize];

        if !loader.can_have_source_map() {
            // This is not a file which we support generating source maps for
            return Self::default();
        }

        LineOffsetTable::generate_in::<bun_alloc::AstAlloc>(
            &source.contents,
            // We don't support sourcemaps for source files with more than 2^31 lines
            (approximate_line_count & 0x7FFF_FFFF) as i32,
        )
        .expect("OOM")
    }
}

fn source_map_comment(parse_graph: &Graph<'_>, source_index: crate::IndexInt) -> Option<Range> {
    let (files, index) = (&parse_graph.input_files, source_index as usize);
    let comment = match &parse_graph.css_asts[index] {
        Some(sheet) => sheet.comments.source_map_comment,
        None => parse_graph.ast.items_trivia()[index].source_map_comment,
    };
    // A map file is for the text on disk, not for what a plugin made of it.
    comment.filter(|&comment| {
        !files.items_flags()[index].contains(crate::Graph::InputFileFlags::IS_LOADED_BY_PLUGIN)
            || (files.items_source()[index].text_for_range(comment)).starts_with(b"data:")
    })
}

impl SourceMapColumn for LoadedMap {
    fn compute(parse_graph: &Graph<'_>, source_index: crate::IndexInt, _: u32) -> Self {
        let source = &parse_graph.input_files.items_source()[source_index as usize];
        let comment = source_map_comment(parse_graph, source_index)?;
        let loaded = crate::input_source_map::load(source, comment);
        loaded.map_err(|reason| (comment, reason)).transpose()
    }
}

impl SourceMapColumn for QuotedContents {
    fn compute(parse_graph: &Graph<'_>, source_index: crate::IndexInt, _: u32) -> Self {
        debug!("Computing Quoted Source Contents: {}", source_index);
        let loader: Loader = parse_graph.input_files.items_loader()[source_index as usize];
        if !loader.can_have_source_map() && !loader.is_css() {
            return None;
        }

        let source: &Source = &parse_graph.input_files.items_source()[source_index as usize];
        // Allocate from the worker's AST allocation state (installed by
        // `Worker::get`); ~12.5% escape-expansion slack matches `quote_for_json`'s
        // heuristic so the writer rarely reallocs. The slack is dropped with
        // the arena at bundle end, and `StringJoiner` only borrows a `&[u8]`
        // view downstream.
        let contents: &[u8] = &source.contents;
        let mut buf = bun_alloc::AstAlloc::vec_with_capacity::<u8>(
            contents.len() + (contents.len() >> 3) + 8,
        );
        buf.push(b'"');
        crate::source_map::escape_contents(contents, &mut buf).expect("OOM");
        buf.push(b'"');
        Some(buf)
    }
}

/// Where export `name` of some file finally resolves to, plus the re-export
/// statements walked to get there. Memoized per `(file, name)` for the
/// duration of step 4 (`ImportMemberResolutions`) since the walk does not
/// depend on the importing file.
pub(crate) struct ImportMemberResolution {
    source_index: u32,
    r#ref: Ref,
    re_exports: Vec<Dependency>,
}
pub(crate) type ImportMemberResolutions =
    bun_collections::HashMap<(crate::IndexInt, bun_ast::StoreStr), Option<ImportMemberResolution>>;

// Clone: bitwise OK — `alias` borrows from the AST arena (non-owning); all
// other fields are POD.
#[derive(Clone, Default)]
pub struct MatchImport {
    alias: bun_ast::StoreStr, // string borrowed from AST arena
    kind: MatchImportKind,
    namespace_ref: Ref,
    source_index: u32,
    name_loc: Loc, // Optional, goes with sourceIndex, ignore if zero,
    other_source_index: u32,
    other_name_loc: Loc, // Optional, goes with otherSourceIndex, ignore if zero,
    r#ref: Ref,
}

impl MatchImport {
    fn normal(export: ImportTracker) -> Self {
        Self {
            kind: MatchImportKind::Normal,
            source_index: export.source_index.get(),
            r#ref: export.import_ref,
            name_loc: export.name_loc,
            ..Default::default()
        }
    }

    fn namespace(namespace_ref: Ref, alias: bun_ast::StoreStr) -> Self {
        Self {
            kind: MatchImportKind::Namespace,
            namespace_ref,
            alias,
            ..Default::default()
        }
    }

    fn namespace_alias(&self) -> G::NamespaceAlias {
        G::NamespaceAlias {
            namespace_ref: self.namespace_ref,
            alias: self.alias,
            ..Default::default()
        }
    }

    fn import_data(&self, re_exports: bun_alloc::AstVec<Dependency>) -> crate::ImportData {
        crate::ImportData {
            re_exports,
            data: ImportTracker {
                source_index: crate::Index::init(self.source_index),
                import_ref: self.r#ref,
                ..Default::default()
            },
        }
    }
}

#[derive(Default, Clone, Copy, PartialEq, Eq)]
pub(crate) enum MatchImportKind {
    /// The import is either external or undefined
    #[default]
    Ignore,
    /// "sourceIndex" and "ref" are in use
    Normal,
    /// "namespaceRef" and "alias" are in use
    Namespace,
    /// Both "normal" and "namespace"
    NormalAndNamespace,
    /// The import could not be evaluated due to a cycle
    Cycle,
    /// The import is missing but came from a TypeScript file
    ProbablyTypescriptType,
    /// The import resolved to multiple symbols via "export * from"
    Ambiguous,
}

pub(crate) struct ChunkMeta {
    pub(crate) imports: ChunkMetaMap,
    pub(crate) exports: ChunkMetaMap,
    pub(crate) dynamic_imports: ArrayHashMap<crate::IndexInt, ()>,
    /// Split `require()` targets, kept apart from `dynamic_imports`
    /// only so the metafile labels them `require-call`.
    pub(crate) require_imports: ArrayHashMap<crate::IndexInt, ()>,
}

pub(crate) type ChunkMetaMap = ArrayHashMap<Ref, ()>;

impl<'a> LinkerContext<'_, 'a> {
    pub(crate) fn generate_isolated_hash(&self, chunk: &Chunk, output: &ChunkOutput) -> u64 {
        let _trace = bun::perf::trace("Bundler.generateIsolatedHash");

        let mut hasher = ContentHasher::default();

        // Mix the file names and part ranges of all of the files in this chunk into
        // the hash. Objects that appear identical but that live in separate files or
        // that live in separate parts in the same file must not be merged. This only
        // needs to be done for JavaScript files, not CSS files.
        if let crate::chunk::Content::Javascript(js) = &chunk.content {
            let sources = self.parse_graph().input_files.items_source();
            for part_range in js.parts_in_chunk_in_order.iter() {
                let source: &Source = &sources[part_range.source_index.get() as usize];

                let file_path: &[u8] = if source.path.is_file() {
                    // Relative with "/" separators, or the key of an in-memory file.
                    source.path.pretty
                } else {
                    source.path.text
                };

                // Include the path namespace in the hash
                hasher.write(source.path.namespace);

                // Then include the file path
                hasher.write(file_path);

                // Then include the part range
                hasher.write_ints(&[part_range.part_index_begin, part_range.part_index_end]);
            }

            // An entry point whose file lives in another chunk prints no part, so two of them can print the same text.
            if js.parts_in_chunk_in_order.is_empty() && chunk.entry_point.is_entry_point() {
                let source: &Source = &sources[chunk.entry_point.source_index() as usize];
                hasher.write(source.path.namespace);
                hasher.write(if source.path.is_file() {
                    source.path.pretty
                } else {
                    source.path.text
                });
            }
        }

        // Hash the output path template as part of the content hash because we want
        // any import to be considered different if the import's output path has changed.
        hasher.write(&chunk.template.data);

        let public_path: &[u8] = &self.options_for_chunk(chunk).public_path;

        // Also hash the public path. If provided, this is used whenever files
        // reference each other such as cross-chunk imports, asset file references,
        // and source map comments. We always include the hash in all chunks instead
        // of trying to figure out which chunks will include the public path for
        // simplicity and for robustness to code changes in the future.
        if !public_path.is_empty() {
            hasher.write(public_path);
        }

        // Include the generated output content in the hash. This excludes the
        // randomly-generated import paths (the unique keys) and only includes the
        // data in the spans between them.
        match &output.intermediate_output {
            crate::chunk::IntermediateOutput::Pieces(pieces) => {
                for piece in pieces.slice() {
                    hasher.write(pieces.data(piece));
                }
            }
            crate::chunk::IntermediateOutput::Joiner(joiner) => {
                for slice in joiner.node_slices() {
                    hasher.write(slice);
                }
            }
            crate::chunk::IntermediateOutput::Empty => {}
        }

        // Also include the source map data in the hash. The source map is named the
        // same name as the chunk name for ease of discovery. So we want the hash to
        // change if the source map data changes even if the chunk data doesn't change.
        // Otherwise the output path for the source map wouldn't change and the source
        // map wouldn't end up being updated.
        //
        // Note that this means the contents of all input files are included in the
        // hash because of "sourcesContent", so changing a comment in an input file
        // can now change the hash of the output file. This only happens when you
        // have source maps enabled (and "sourcesContent", which is on by default).
        //
        // The generated positions in the mappings here are in the output content
        // *before* the final paths have been substituted. This may seem weird.
        // However, I think this shouldn't cause issues because a) the unique key
        // values are all always the same length so the offsets are deterministic
        // and b) the final paths will be folded into the final hash later.
        hasher.write(&output.source_map.prefix);
        hasher.write(&output.source_map.mappings);
        hasher.write(&output.source_map.suffix);
        for &index in &output.source_map.omitted_contents {
            hasher.write(&self.get_source(index).contents);
            let originals = (self.input_source_map(index).into_iter()).flat_map(|it| &it.sources);
            (originals.flat_map(|it| &it.quoted_contents)).for_each(|it| hasher.write(it));
        }

        if !output.external_legal_comments.is_empty() {
            hasher.write(&output.external_legal_comments);
        }

        hasher.digest()
    }

    fn validate_tla(
        log: &Log,
        source_index: crate::IndexInt,
        tla_keywords: &[Range],
        tla_checks: &mut [TlaCheck],
        input_files: &[Source],
        meta_flags: &mut [crate::js_meta::Flags],
        ast_import_records: &[bun_ast::import_record::List<'a>],
    ) {
        // Explicit-stack postorder DFS (was per-edge recursive). `Enter`
        // seeds a file and queues each followed import paired with an
        // `AfterChild` resume point; that resume reads the child's completed
        // `tla_checks` entry. `Leave` sets the async flag once all children
        // are settled. Successors are pushed in pop order then the tail is
        // reversed so LIFO pop reproduces the original recursion order.
        #[derive(Copy, Clone)]
        enum Frame {
            Enter(crate::IndexInt),
            AfterChild {
                source_index: crate::IndexInt,
                import_record_index: u32,
            },
            Leave(crate::IndexInt),
        }

        if tla_checks[source_index as usize].depth != 0 {
            return;
        }

        let mut stack: Vec<Frame> = vec![Frame::Enter(source_index)];

        while let Some(frame) = stack.pop() {
            match frame {
                Frame::Enter(source_index) => {
                    if tla_checks[source_index as usize].depth != 0 {
                        continue;
                    }
                    tla_checks[source_index as usize].depth = 1;
                    if tla_keywords[source_index as usize].len > 0 {
                        tla_checks[source_index as usize].parent = source_index;
                    }

                    let mark = stack.len();
                    for (import_record_index, record) in ast_import_records[source_index as usize]
                        .as_slice()
                        .iter()
                        .enumerate()
                    {
                        if Index::is_valid(record.source_index)
                            && (record.kind == ImportKind::Require
                                || record.kind == ImportKind::Stmt)
                        {
                            stack.push(Frame::Enter(record.source_index.get()));
                            stack.push(Frame::AfterChild {
                                source_index,
                                import_record_index: u32::try_from(import_record_index)
                                    .expect("int cast"),
                            });
                        }
                    }
                    stack.push(Frame::Leave(source_index));
                    stack[mark..].reverse();
                }
                Frame::Leave(source_index) => {
                    // Make sure that if we wrap this module in a closure, the closure is also
                    // async. This happens when you call "import()" on this module and code
                    // splitting is off.
                    if Index::is_valid(Index::init(tla_checks[source_index as usize].parent)) {
                        meta_flags[source_index as usize].is_async_or_has_async_dependency = true;
                    }
                }
                Frame::AfterChild {
                    source_index,
                    import_record_index,
                } => {
                    let record = &ast_import_records[source_index as usize].as_slice()
                        [import_record_index as usize];
                    let parent = tla_checks[record.source_index.get() as usize];
                    if Index::is_invalid(Index::init(parent.parent)) {
                        continue;
                    }

                    let result_tla_check = &mut tla_checks[source_index as usize];

                    // Follow any import chains
                    if record.kind == ImportKind::Stmt
                        && (Index::is_invalid(Index::init(result_tla_check.parent))
                            || parent.depth < result_tla_check.depth)
                    {
                        result_tla_check.depth = parent.depth + 1;
                        result_tla_check.parent = record.source_index.get();
                        result_tla_check.import_record_index = import_record_index;
                        continue;
                    }

                    // Require of a top-level await chain is forbidden
                    if record.kind == ImportKind::Require {
                        let mut notes: Vec<Data> = Vec::new();

                        let mut tla_pretty_path: &[u8] = b"";
                        let mut other_source_index = record.source_index.get();

                        // Build up a chain of notes for all of the imports
                        loop {
                            let parent_result_tla_keyword =
                                tla_keywords[other_source_index as usize];
                            let parent_tla_check = tla_checks[other_source_index as usize];
                            let parent_source_index = other_source_index;

                            if parent_result_tla_keyword.len > 0 {
                                let source = &input_files[other_source_index as usize];
                                tla_pretty_path = source.path.pretty;
                                let mut text = Vec::new();
                                use std::io::Write;
                                write!(
                                    &mut text,
                                    "The top-level await in {} is here:",
                                    bstr::BStr::new(tla_pretty_path)
                                )
                                .expect("infallible: in-memory write");
                                notes.push(Data {
                                    text: text.into(),
                                    location: bun_ast::Location::init_or_null(
                                        Some(source),
                                        parent_result_tla_keyword,
                                    ),
                                    ..Default::default()
                                });
                                break;
                            }

                            if !Index::is_valid(Index::init(parent_tla_check.parent)) {
                                notes.push(Data {
                                    text: b"unexpected invalid index"[..].into(),
                                    ..Default::default()
                                });
                                break;
                            }

                            other_source_index = parent_tla_check.parent;

                            let mut text = Vec::new();
                            use std::io::Write;
                            write!(
                                &mut text,
                                "The file {} imports the file {} here:",
                                bstr::BStr::new(
                                    &input_files[parent_source_index as usize].path.pretty
                                ),
                                bstr::BStr::new(
                                    &input_files[other_source_index as usize].path.pretty
                                ),
                            )
                            .unwrap();
                            notes.push(Data {
                                text: text.into(),
                                location: bun_ast::Location::init_or_null(
                                    Some(&input_files[parent_source_index as usize]),
                                    ast_import_records[parent_source_index as usize].as_slice()
                                        [tla_checks[parent_source_index as usize]
                                            .import_record_index
                                            as usize]
                                        .range,
                                ),
                                ..Default::default()
                            });
                        }

                        let source: &Source = &input_files[source_index as usize];
                        let imported_pretty_path = &source.path.pretty;
                        let mut text = Vec::new();
                        use std::io::Write;
                        if imported_pretty_path[..] == tla_pretty_path[..] {
                            write!(&mut text, "This require call is not allowed because the imported file \"{}\" contains a top-level await", bstr::BStr::new(imported_pretty_path)).expect("infallible: in-memory write");
                        } else {
                            write!(&mut text, "This require call is not allowed because the transitive dependency \"{}\" contains a top-level await", bstr::BStr::new(tla_pretty_path)).expect("infallible: in-memory write");
                        }

                        log.add_range_error_with_notes(
                            Some(source),
                            record.range,
                            text,
                            notes.into_boxed_slice(),
                        );
                    }
                }
            }
        }
    }

    #[must_use]
    pub(crate) fn should_remove_import_export_stmt(
        &self,
        stmts: &mut StmtList,
        loc: Loc,
        namespace_ref: Ref,
        import_record_index: u32,
        alloc: &Bump,
        ast: &JSAst<'_>,
    ) -> bool {
        let record = &ast.import_records[import_record_index as usize];
        // Barrel optimization: deferred import records should be dropped
        if record.flags.contains(bun_ast::ImportRecordFlags::IS_UNUSED) {
            return true;
        }
        // Is this an external import?
        if !record.source_index.is_valid() {
            // Keep the "import" statement if import statements are supported
            if self.options.output_format.keep_es6_import_export_syntax() {
                return false;
            }

            // Otherwise, replace this statement with a call to "require()"
            stmts
                .inside_wrapper_prefix
                .append_non_dependency(Stmt::alloc(
                    S::Local {
                        decls: G::DeclList::from_slice(&[G::Decl {
                            binding: Binding::alloc(
                                alloc,
                                bun_ast::b::Identifier {
                                    r#ref: namespace_ref,
                                },
                                loc,
                            ),
                            value: Some(Expr::init(
                                E::RequireString {
                                    import_record_index,
                                    ..Default::default()
                                },
                                loc,
                            )),
                        }]),
                        ..Default::default()
                    },
                    record.range.loc,
                ));
            return true;
        }

        // We don't need a call to "require()" if this is a self-import inside a
        // CommonJS-style module, since we can just reference the exports directly.
        if ast.exports_kind == ExportsKind::Cjs
            && self
                .graph
                .symbols
                .follow(namespace_ref)
                .eql(ast.exports_ref)
        {
            return true;
        }

        let other_flags = self.graph.meta.items_flags()[record.source_index.get() as usize];
        match other_flags.wrap {
            WrapKind::None => {}
            WrapKind::Cjs => {
                // Replace the statement with a call to "require()" since the other module is CJS-wrapped
                stmts
                    .inside_wrapper_prefix
                    .append_non_dependency(Stmt::alloc(
                        S::Local {
                            decls: G::DeclList::from_slice(&[G::Decl {
                                binding: Binding::alloc(
                                    alloc,
                                    bun_ast::b::Identifier {
                                        r#ref: namespace_ref,
                                    },
                                    loc,
                                ),
                                value: Some(Expr::init(
                                    E::RequireString {
                                        import_record_index,
                                        ..Default::default()
                                    },
                                    loc,
                                )),
                            }]),
                            ..Default::default()
                        },
                        loc,
                    ));
            }
            WrapKind::Esm => {
                // Ignore this file if it's not included in the bundle. This can happen for
                // wrapped ESM files but not for wrapped CommonJS files because we allow
                // tree shaking inside wrapped ESM files.
                if !self
                    .graph
                    .files_live
                    .is_set(record.source_index.get() as usize)
                {
                    return true;
                }

                let wrapper_ref =
                    self.graph.ast.items_wrapper_ref()[record.source_index.get() as usize];
                if wrapper_ref.is_empty() {
                    return true;
                }

                // Replace the statement with a call to "init()"
                let init_call = Expr::init(
                    E::Call {
                        target: Expr::init_identifier(wrapper_ref, loc),
                        ..Default::default()
                    },
                    loc,
                );

                if other_flags.is_async_or_has_async_dependency {
                    stmts
                        .inside_wrapper_prefix
                        .append_async_dependency(init_call, self.promise_all_runtime_ref);
                } else {
                    stmts
                        .inside_wrapper_prefix
                        .append_sync_dependency(init_call);
                }
            }
        }

        true
    }

    /// Whether `file`, an async module that `importer` imports, waits for `importer`.
    pub(crate) fn waits_for_importer(&self, file: u32, importer: u32) -> bool {
        let cycle_of_file = self.import_cycle_of_async_file.get_or_init(|| {
            let flags = self.graph.meta.items_flags();
            let is_async = |file: u32| {
                (flags.get(file as usize)).is_some_and(|it| it.is_async_or_has_async_dependency)
            };
            let files = self.graph.ast.items_import_records().iter();
            let async_imports = files.map(|records| {
                let imports = records.iter().filter(|it| it.kind == ImportKind::Stmt);
                let files = imports.map(|it| it.source_index.get());
                files.filter(|&file| is_async(file)).collect()
            });
            let edges: Vec<Vec<u32>> = async_imports.collect();
            strongly_connected_components(&edges).0
        });
        cycle_of_file[file as usize] == cycle_of_file[importer as usize]
    }

    pub(crate) fn line_limit(&self) -> js_printer::LineLimit<'_> {
        js_printer::LineLimit {
            bytes: self.options.line_limit,
            unique_key_prefix: self.unique_key_prefix,
        }
    }

    pub(crate) fn print_code_for_file_in_chunk_js(
        &self,
        r: renamer::Renamer,
        alloc: &Bump,
        writer: &mut js_printer::BufferWriter,
        out_stmts: &mut [Stmt],
        ast: &JSAst<'_>,
        flags: crate::js_meta::Flags,
        to_esm_ref: Ref,
        to_commonjs_ref: Ref,
        runtime_require_ref: Option<Ref>,
        source_index: Index,
        source: &Source,
        module_info: Option<&mut crate::analyze_transpiled_module::ModuleInfo>,
    ) -> js_printer::PrintResult {
        let parts_to_print = &[Part {
            stmts: bun_ast::StoreSlice::new_mut(out_stmts),
            ..Default::default()
        }];

        let hides_plugin_frames = || {
            *self.options.hides_plugin_frames.get_or_init(|| {
                let files = &self.parse_graph().input_files;
                (files.items_source().iter())
                    .zip(files.items_loader())
                    .any(|(source, loader)| {
                        loader.is_javascript_like()
                            && keep_names::searches_for_plugin_frame(source.contents())
                    })
            })
        };

        let print_options = js_printer::Options {
            bundling: true,
            // TODO: IIFE
            indent: Default::default(),
            commonjs_named_exports: Some(&ast.commonjs_named_exports),
            commonjs_named_exports_ref: ast.exports_ref,
            commonjs_module_ref: if ast.flags.contains(AstFlags::USES_MODULE_REF) {
                ast.module_ref
            } else {
                Ref::NONE
            },
            commonjs_named_exports_deoptimized: flags.wrap == WrapKind::Cjs,
            commonjs_module_exports_assigned_deoptimized: ast
                .flags
                .contains(AstFlags::COMMONJS_MODULE_EXPORTS_ASSIGNED_DEOPTIMIZED),
            const_values: (self.options.minify_restructure
                && flags.needs_late_fold
                && self.options.output_format != Format::InternalBakeDev)
                .then_some(&self.graph.const_values),
            keep_names: self.options.keep_names
                && !source_index.is_runtime()
                && !keep_names::may_capture_naming_global(
                    &ast.module_scope,
                    &self.graph.symbols,
                    self.options.output_format == Format::Esm,
                ),
            hides_plugin_frames: Some(&hides_plugin_frames),
            ts_enums: Some(&self.graph.ts_enums),
            import_member_bindings: Some(&self.graph.import_member_bindings),
            has_dynamic_import_items: ast
                .dynamic_import_aliases
                .values()
                .iter()
                .any(|dynamic_use| !dynamic_use.items.is_empty()),

            minify_whitespace: self.options.minify_whitespace,
            minify_syntax: self.options.minify_syntax,
            minify_restructure: self.options.minify_restructure,
            input_module_type: ast.module_type,
            input_loader: Some(
                self.parse_graph().input_files.items_loader()[source_index.get() as usize],
            ),
            module_type: self.options.output_format,
            import_meta_ref: ast.import_meta_ref,
            import_meta_is_empty: self.options.is_library
                && self.options.output_format == Format::Cjs,
            print_dce_annotations: self.options.emit_dce_annotations,
            has_run_symbol_renamer: true,
            inline_script: ast.target == Target::Browser,

            to_esm_ref,
            to_commonjs_ref,
            import_once_ref: self.runtime_function(b"__importOnce"),
            module_preload_ref: if self.module_preload() {
                self.preload_runtime_ref
            } else {
                Ref::NONE
            },
            require_ref: match self.options.output_format {
                Format::Cjs => None, // use unbounded global
                _ => runtime_require_ref,
            },
            require_or_import_meta_source: Some(self),
            full_source_map: self.options.full_source_maps,
            input_source_map: self.input_source_map(source_index.get()),
            trivia: ast.trivia,
            line_limit: self.line_limit(),
            line_offset_tables: Some(
                &self.graph.files.items_line_offset_table()[source_index.get() as usize],
            ),
            target: self.options.target,

            hmr_ref: if self.options.output_format == Format::InternalBakeDev {
                ast.wrapper_ref
            } else {
                Ref::NONE
            },

            wasm_file_for_dev_server: match self.options.output_format {
                Format::InternalBakeDev => self
                    .bundle
                    .wasm_file_for_dev_server(source_index.get() as usize, ast.target),
                _ => None,
            },
            input_files_for_dev_server: if self.options.output_format == Format::InternalBakeDev {
                Some(self.parse_graph().input_files.items_source())
            } else {
                None
            },
            mangled_props: Some(&self.mangled_props),
            module_info,
            ..Default::default()
        };

        writer.buffer.reset();
        // Note: `BufferWriter` isn't `Clone`/`Default`; move it through
        // `mem::replace` with a freshly-initialized writer.
        let mut printer = js_printer::BufferPrinter::init(core::mem::replace(
            writer,
            js_printer::BufferWriter::init(),
        ));

        let printer_ast = ast.as_printer_view();

        let enable_source_maps =
            self.options.source_maps != SourceMapOption::None && !source_index.is_runtime();
        let result = js_printer::print_with_writer(
            &mut printer,
            alloc,
            ast.target,
            &printer_ast,
            source,
            print_options,
            ast.import_records.as_slice(),
            parts_to_print,
            r,
            enable_source_maps,
        );

        // `defer writer.* = printer.ctx;`
        *writer = printer.ctx;
        result
    }

    pub(crate) fn mangle_local_css(&mut self) {
        if self.bundle.has_any_css_locals.load(Ordering::Relaxed) == 0 {
            return;
        }

        let all_css_asts = &self.parse_graph().css_asts;
        let all_symbols: &[bun_ast::symbol::List<'a>] = self.graph.ast.items_symbols();
        let all_sources: &[Source] = self.parse_graph().input_files.items_source();

        // Collect all local css names
        let mut local_css_names: HashMap<Ref, ()> = HashMap::new();
        let scratch = ::bun_alloc::Arena::new();

        for (source_index, maybe_css_ast) in all_css_asts.iter().enumerate() {
            if let Some(css_ast) = maybe_css_ast.as_deref() {
                if css_ast.local_scope.count() == 0 {
                    continue;
                }
                let symbols = &all_symbols[source_index];
                for (inner_index, symbol_) in symbols.as_slice().iter().enumerate() {
                    let mut symbol = symbol_;
                    if symbol.kind == bun_ast::symbol::Kind::LocalCss {
                        let r#ref = 'follow: {
                            let mut r#ref = Ref::new(
                                u32::try_from(inner_index).expect("int cast"),
                                u32::try_from(source_index).expect("int cast"),
                                bun_ast::RefTag::Symbol,
                            );
                            while symbol.has_link() {
                                r#ref = symbol.link.get();
                                symbol = &all_symbols[r#ref.source_index() as usize]
                                    [r#ref.inner_index() as usize];
                            }
                            break 'follow r#ref;
                        };

                        if local_css_names.insert(r#ref, ()).is_some() {
                            continue;
                        }

                        let source = &all_sources[r#ref.source_index() as usize];

                        let original_name = symbol.original_name;
                        let final_generated_name = crate::bun_css::css_modules::scoped_name(
                            &scratch,
                            source.path.pretty,
                            original_name,
                        );
                        // The map owns its boxed values (freed with `mangled_props`).
                        self.mangled_props.put(r#ref, final_generated_name);
                    }
                }
            }
        }
    }

    /// Each chunk's final content hash: its own isolated hash (plus the
    /// asset paths its output pieces reference) and that of every chunk it
    /// transitively reaches through cross-chunk imports or output pieces, so a
    /// change anywhere below a chunk renames it. Cycles are fine: reachability
    /// is a fixpoint over bitsets, and each chunk digests its own hash first,
    /// then the rest of its closure in chunk order (so two chunks that reach
    /// each other still differ).
    ///
    /// The width is the template's (`[hash]` = 8, `[hashN]` = N) unless two
    /// chunks with different hashes would print the same characters; those
    /// widen until they differ, and every chunk that reaches a widened chunk
    /// (its output embeds that chunk's path or id) has the widths folded into
    /// its own hash so that its name changes with its bytes.
    pub(crate) fn final_chunk_hashes(
        &self,
        chunks: &[Chunk],
        outputs: &[ChunkOutput],
    ) -> Result<Vec<bun_core::fmt::ContentHash>, AllocError> {
        let n = chunks.len();
        let mut own: Vec<u64> = Vec::with_capacity(n);
        let mut edges: Vec<Vec<u32>> = Vec::with_capacity(n);
        for (chunk, output) in chunks.iter().zip(outputs) {
            let mut hash = ContentHasher::default();
            let mut out: Vec<u32> = chunk
                .cross_chunk_imports
                .slice()
                .iter()
                .map(|import| import.chunk_index)
                .collect();
            if let crate::chunk::IntermediateOutput::Pieces(pieces) = &output.intermediate_output {
                for piece in pieces.slice() {
                    match piece.query.kind() {
                        crate::chunk::QueryKind::Asset | crate::chunk::QueryKind::ModuleSource => {
                            let from_chunk_dir = bun_paths::dirname_or_root(&chunk.final_rel_path);
                            let parse_graph = self.parse_graph();
                            let additional_files: &[AdditionalFile] =
                                parse_graph.input_files.items_additional_files()
                                    [piece.query.index() as usize]
                                    .slice();
                            debug_assert!(!additional_files.is_empty());
                            if let Some(AdditionalFile::OutputFile(output_file_id)) =
                                additional_files.last()
                            {
                                let path = &self.graph.additional_output_files
                                    [*output_file_id as usize]
                                    .dest_path;
                                hash.write(&Path::relative(from_chunk_dir, path).into_portable());
                            }
                        }
                        crate::chunk::QueryKind::Chunk | crate::chunk::QueryKind::ChunkId => {
                            out.push(piece.query.index())
                        }
                        crate::chunk::QueryKind::Scb => {
                            out.push(
                                self.graph.files.items_entry_point_chunk_index()
                                    [piece.query.index() as usize]
                                    .load(Ordering::Relaxed),
                            );
                        }
                        crate::chunk::QueryKind::None | crate::chunk::QueryKind::HtmlImport => {}
                    }
                }
            }
            hash.write(&output.isolated_hash.to_ne_bytes());
            own.push(hash.digest());
            edges.push(out);
        }

        // Different CSS files can minify to the same text, and each chunk needs a path of its own.
        let mut chunks_with_hash: HashMap<u64, u32> = HashMap::default();
        for &own in &own {
            *chunks_with_hash.entry(own).or_default() += 1;
        }
        for (chunk, own) in chunks.iter().zip(&mut own) {
            if self.framework.is_none()
                && matches!(chunk.content, crate::chunk::Content::Css(_))
                && chunks_with_hash.get(own) > Some(&1)
            {
                let entry_point = self.get_source(chunk.entry_point.source_index());
                *own = bun_wyhash::hash_with_seed(*own, entry_point.path.pretty);
            }
        }

        let mut reach: Vec<AutoBitSet> = Vec::with_capacity(n);
        for i in 0..n {
            let mut bits = AutoBitSet::init_empty(n)?;
            bits.set(i);
            reach.push(bits);
        }
        // Visit imports before their importers, so that without cycles the first round already reaches the fixpoint.
        let mut order: Vec<usize> = Vec::with_capacity(n);
        let mut seen = vec![false; n];
        let mut stack: Vec<(usize, usize)> = Vec::new();
        for root in 0..n {
            if core::mem::replace(&mut seen[root], true) {
                continue;
            }
            stack.push((root, 0));
            while let Some((node, next)) = stack.last_mut() {
                let Some(&import) = edges[*node].get(*next) else {
                    order.push(*node);
                    stack.pop();
                    continue;
                };
                *next += 1;
                if !core::mem::replace(&mut seen[import as usize], true) {
                    stack.push((import as usize, 0));
                }
            }
        }
        loop {
            let mut changed = false;
            for &i in &order {
                for &j in &edges[i] {
                    let j = j as usize;
                    if j == i || reach[j].subset_of(&reach[i]) {
                        continue;
                    }
                    let other = reach[j].clone()?;
                    reach[i].set_union(&other);
                    changed = true;
                }
            }
            if !changed {
                break;
            }
        }

        let closure: Vec<u64> = reach
            .iter()
            .enumerate()
            .map(|(i, bits)| {
                let mut hash = ContentHasher::default();
                hash.write(&own[i].to_ne_bytes());
                let mut iter = bits.iterator::<true, true>();
                while let Some(j) = iter.next() {
                    if j != i {
                        hash.write(&own[j].to_ne_bytes());
                    }
                }
                hash.digest()
            })
            .collect();

        use bun_core::fmt::ContentHash;
        let min_len: Vec<usize> = chunks
            .iter()
            .map(|chunk| chunk.template.hash_len())
            .collect();
        let mut names: Vec<ContentHash> = (0..n)
            .map(|i| ContentHash::new(closure[i], min_len[i]))
            .collect();
        for _ in 0..ContentHash::MAX_LEN {
            if !ContentHash::widen_to_distinguish(&mut names) {
                break;
            }
            for i in 0..n {
                let mut hash = ContentHasher::default();
                let mut any = false;
                let mut iter = reach[i].iterator::<true, true>();
                while let Some(j) = iter.next() {
                    if j != i && names[j].len() != min_len[j] {
                        hash.write_ints(&[j as u32, names[j].len() as u32]);
                        any = true;
                    }
                }
                if any {
                    hash.write(&closure[i].to_ne_bytes());
                    names[i] = ContentHash::new(hash.digest(), names[i].len());
                }
            }
        }
        Ok(names)
    }

    // Sort cross-chunk exports by chunk name for determinism
    pub(crate) fn sorted_cross_chunk_export_items(
        &self,
        export_refs: &ChunkMetaMap,
        list: &mut Vec<StableRef>,
    ) {
        list.clear();
        list.reserve(export_refs.count());
        for &export_ref in export_refs.keys() {
            #[cfg(debug_assertions)]
            {
                let sym = self.graph.symbol(export_ref);
                debug_tree_shake!(
                    "Export name: {} (in {})",
                    bstr::BStr::new(sym.original_name),
                    bstr::BStr::new(
                        &self.parse_graph().input_files.items_source()
                            [export_ref.source_index() as usize]
                            .path
                            .text
                    ),
                );
            }
            list.push(StableRef {
                stable_source_index: *self
                    .graph
                    .stable_source_indices
                    .at(export_ref.source_index() as usize),
                r#ref: export_ref,
            });
        }
        index_sort::sort_slice_by(list, |a, b| {
            if StableRef::is_less_than((), *a, *b) {
                core::cmp::Ordering::Less
            } else {
                core::cmp::Ordering::Greater
            }
        });
    }
} // end — split: tree-shaking trio below

impl js_printer::RequireOrImportMetaSource for LinkerContext<'_, '_> {
    fn require_or_import_meta_for_source(
        &self,
        source_index: crate::IndexInt,
        was_unwrapped_require: bool,
    ) -> js_printer::RequireOrImportMeta {
        let flags = self.graph.meta.items_flags()[source_index as usize];
        let wrapper_ref = self.graph.ast.items_wrapper_ref()[source_index as usize];
        js_printer::RequireOrImportMeta {
            exports_ref: if flags.wrap == WrapKind::Esm
                || (was_unwrapped_require
                    && self.graph.ast.items_flags()[source_index as usize]
                        .contains(AstFlags::FORCE_CJS_TO_ESM))
            {
                self.graph.ast.items_exports_ref()[source_index as usize]
            } else {
                Ref::NONE
            },
            is_wrapper_async: flags.is_async_or_has_async_dependency && wrapper_ref.is_valid(),
            wrapper_ref,

            was_unwrapped_require: was_unwrapped_require
                && self.graph.ast.items_flags()[source_index as usize]
                    .contains(AstFlags::FORCE_CJS_TO_ESM),
        }
    }
}

// ══════════════════════════════════════════════════════════════════════════
// Tree-shaking primitives. These reach into `LinkerGraph` SoA columns
// (`files_live`, `meta.items_flags()`) and the `Graph::InputFileColumns`
// accessors.
// ══════════════════════════════════════════════════════════════════════════

// The liveness pass visits every (file, part) at most once. Processing order is
// irrelevant to the final bitset state, so the former mutual recursion is
// driven off an explicit worklist (LIFO, so traversal order matches the old
// DFS).
#[derive(Clone, Copy)]
pub enum TreeShakeWork {
    File(crate::IndexInt),
    Part {
        part_index: crate::IndexInt,
        source_index: crate::IndexInt,
    },
}

#[derive(Clone)]
pub(crate) enum LoadedFiles {
    Unasked,
    AskedOnce,
    Listed(Box<[crate::IndexInt]>),
}

impl LinkerContext<'_, '_> {
    pub(crate) fn mark_file_reachable_for_code_splitting(
        &mut self,
        queue: &mut std::collections::VecDeque<crate::IndexInt>,
        loaded_files: &mut [LoadedFiles],
        source_index: crate::IndexInt,
        entry_points_count: usize,
    ) {
        // Every file that loading the entry point loads gets its bit. The order of visits does not matter.
        debug_assert!(queue.is_empty());
        queue.push_back(source_index);

        while let Some(source_index) = queue.pop_front() {
            if !self.graph.files_live.is_set(source_index as usize) {
                continue;
            }

            let bits = &mut self.graph.files.items_entry_bits_mut()[source_index as usize];

            // Don't mark this file more than once
            if bits.is_set(entry_points_count) {
                continue;
            }
            bits.set(entry_points_count);

            let file_entry_bits = self.graph.files.items_entry_bits();
            let mut load = |other: crate::IndexInt| {
                if !file_entry_bits[other as usize].is_set(entry_points_count) {
                    queue.push_back(other);
                }
            };
            match &mut loaded_files[source_index as usize] {
                LoadedFiles::Listed(files) => files.iter().copied().for_each(load),
                asked @ LoadedFiles::Unasked => {
                    self.for_each_file_loaded_by(source_index, load);
                    *asked = LoadedFiles::AskedOnce;
                }
                asked @ LoadedFiles::AskedOnce => {
                    let mut files = Vec::new();
                    self.for_each_file_loaded_by(source_index, |other| files.push(other));
                    files.sort_numbers();
                    files.dedup();
                    files.iter().copied().for_each(&mut load);
                    *asked = LoadedFiles::Listed(files.into_boxed_slice());
                }
            }
        }
    }

    /// Once liveness is known: each user entry point whose live code reaches a split
    /// `import()` uses `__chunks` from its entry point part (see `module_preload_registration`).
    fn mark_preload_entries(
        &mut self,
        worklist: &mut Vec<TreeShakeWork>,
        live_symbols: &mut FxHashSet<Ref>,
    ) -> Result<(), AllocError> {
        let files_len = self.graph.ast.len();
        let mut reaches = AutoBitSet::init_empty(files_len)?;
        loop {
            let mut changed = false;
            for source_index in 0..files_len {
                if reaches.is_set(source_index) || !self.graph.files_live.is_set(source_index) {
                    continue;
                }
                let records = self.graph.ast.items_import_records()[source_index].as_slice();
                'parts: for (part_index, part) in self.graph.ast.items_parts()[source_index]
                    .as_slice()
                    .iter()
                    .enumerate()
                {
                    if !self.graph.parts_live[source_index].is_set(part_index) {
                        continue;
                    }
                    for &record_index in part.import_record_indices.iter() {
                        let record = &records[record_index as usize];
                        if !record.source_index.is_valid() {
                            continue;
                        }
                        if reaches.is_set(record.source_index.get() as usize)
                            || (record.kind == ImportKind::Dynamic
                                && self.is_external_dynamic_import(record, source_index as u32))
                        {
                            reaches.set(source_index);
                            changed = true;
                            break 'parts;
                        }
                    }
                }
            }
            if !changed {
                break;
            }
        }

        let mut preload_entries = AutoBitSet::init_empty(files_len)?;
        for i in 0..self.graph.entry_points.len() {
            let entry = self.graph.entry_points.items_source_index()[i];
            let id = entry as usize;
            if self.graph.files.items_entry_point_kind()[id] != EntryPoint::Kind::UserSpecified
                || !reaches.is_set(id)
            {
                continue;
            }
            preload_entries.set(id);
            let part_index = self.entry_point_part_indices[id];
            self.graph.generate_symbol_import_and_use(
                entry,
                part_index,
                self.chunks_runtime_ref,
                1,
                Index::RUNTIME,
            );
            // The part has a new dependency, so it is visited again.
            self.graph.parts_live[id].unset(part_index as usize);
            worklist.push(TreeShakeWork::Part {
                part_index,
                source_index: entry,
            });
            self.drain_tree_shake_worklist(worklist, live_symbols);
        }
        self.preload_entries = preload_entries;
        Ok(())
    }

    pub(crate) fn mark_file_live_for_tree_shaking(
        &mut self,
        worklist: &mut Vec<TreeShakeWork>,
        live_symbols: &mut FxHashSet<Ref>,
        source_index: crate::IndexInt,
    ) {
        debug_assert!(worklist.is_empty());
        worklist.push(TreeShakeWork::File(source_index));
        self.drain_tree_shake_worklist(worklist, live_symbols);
    }

    fn drain_tree_shake_worklist(
        &mut self,
        worklist: &mut Vec<TreeShakeWork>,
        live_symbols: &mut FxHashSet<Ref>,
    ) {
        while let Some(work) = worklist.pop() {
            match work {
                TreeShakeWork::File(src) => self.mark_file_live_step(worklist, src),
                TreeShakeWork::Part {
                    part_index,
                    source_index,
                } => self.mark_part_live_step(worklist, live_symbols, part_index, source_index),
            }
        }
    }

    fn mark_file_live_step(
        &mut self,
        worklist: &mut Vec<TreeShakeWork>,
        source_index: crate::IndexInt,
    ) {
        #[cfg(debug_assertions)]
        {
            let parse_graph = self.parse_graph();
            debug_tree_shake!(
                "markFileLiveForTreeShaking({}, {} {}) = {}",
                source_index,
                bstr::BStr::new(
                    &parse_graph
                        .input_files
                        .get(source_index as usize)
                        .source
                        .path
                        .pretty
                ),
                // Note: `bake_graph()` lives in `bun_bake` (tier-6 — would back-edge).
                // The debug log only needs a stable label, so print the `Target`
                // tag directly via its `IntoStaticStr` derive.
                <&'static str>::from(self.graph.ast.items_target()[source_index as usize]),
                if self.graph.files_live.is_set(source_index as usize) {
                    "already seen"
                } else {
                    "first seen"
                },
            );
        }

        if self.graph.files_live.is_set(source_index as usize) {
            return;
        }
        self.graph.files_live.set(source_index as usize);

        if source_index as usize >= self.graph.ast.len() {
            debug_assert!(false);
            return;
        }

        if let Some(css) = self.css_source_index(source_index) {
            worklist.push(TreeShakeWork::File(css.get()));
        }

        if self.parse_graph().css_asts[source_index as usize].is_some() {
            for record in self.graph.ast.items_import_records()[source_index as usize].iter() {
                if record.source_index.is_valid() {
                    let other = record.source_index.get();
                    if !self.graph.files_live.is_set(other as usize) {
                        worklist.push(TreeShakeWork::File(other));
                    }
                }
            }
            return;
        }

        // HTML files can reference non-JS/CSS assets (favicons, images, etc.)
        // via .url kind import records. Follow all import records for HTML files
        // so these assets are marked live and included in the manifest.
        if self.parse_graph().input_files.items_loader()[source_index as usize] == Loader::Html {
            for record in self.graph.ast.items_import_records()[source_index as usize].iter() {
                if record.source_index.is_valid() {
                    let other = record.source_index.get();
                    if !self.graph.files_live.is_set(other as usize) {
                        worklist.push(TreeShakeWork::File(other));
                    }
                }
            }
            return;
        }

        let parts = self.graph.ast.items_parts()[source_index as usize].as_slice();
        for (part_index, part) in parts.iter().enumerate() {
            let mut can_be_removed_if_unused = part.can_be_removed_if_unused;

            if can_be_removed_if_unused && part.tag == bun_ast::PartTag::CommonjsNamedExport {
                if self.graph.meta.items_flags()[source_index as usize].wrap == WrapKind::Cjs {
                    can_be_removed_if_unused = false;
                }
            }

            // A destructuring of an import namespace reads like a member
            // access, which is side-effect free. The parser cannot see that
            // the initializer is a namespace, so refine its verdict here.
            if !can_be_removed_if_unused
                && self.part_is_removable_namespace_destructuring(source_index, part)
            {
                can_be_removed_if_unused = true;
            }

            // The automatic JSX runtime import is synthesized by the parser; it
            // exists only so lowered JSX can reference `jsx`/`jsxDEV`/etc. If no
            // live part references those symbols the import must not be kept
            // "for its side effects": the user never wrote it, and keeping it
            // would bundle (or externally import) React for JSX that was
            // entirely dead code. Liveness of the JSX import source, when it is
            // actually needed, is established via part.dependencies (step 6
            // wires the wrapper_ref/__toESM dependency onto this part), so
            // skipping the side-effect scan here is safe.
            if part.tag == bun_ast::PartTag::JsxImport {
                if !can_be_removed_if_unused
                    || (!part.force_tree_shaking
                        && !self.options.tree_shaking
                        && self.graph.files.items_entry_point_kind()[source_index as usize]
                            .is_entry_point())
                {
                    let part_index = u32::try_from(part_index).expect("int cast");
                    if !self.graph.parts_live[source_index as usize].is_set(part_index as usize) {
                        worklist.push(TreeShakeWork::Part {
                            part_index,
                            source_index,
                        });
                    }
                }
                continue;
            }

            // Also include any statement-level imports
            for &import_index in part.import_record_indices.iter() {
                let record = &self.graph.ast.items_import_records()[source_index as usize]
                    [import_index as usize];
                if record.kind != ImportKind::Stmt {
                    continue;
                }
                let record_source_index = record.source_index;
                let is_external_without_side_effects = record
                    .flags
                    .contains(bun_ast::ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS);

                if record_source_index.is_valid() {
                    let other_source_index = record_source_index.get();

                    // Don't include this module for its side effects if it can be
                    // considered to have no side effects
                    if self.file_has_no_side_effects(other_source_index) {
                        continue;
                    }

                    // Otherwise, include this module for its side effects
                    if !self.graph.files_live.is_set(other_source_index as usize) {
                        worklist.push(TreeShakeWork::File(other_source_index));
                    }
                } else if is_external_without_side_effects {
                    // This can be removed if it's unused
                    continue;
                }

                // If we get here then the import was included for its side effects, so
                // we must also keep this part
                can_be_removed_if_unused = false;
            }

            // Include all parts in this file with side effects, or just include
            // everything if tree-shaking is disabled. Note that we still want to
            // perform tree-shaking on the runtime even if tree-shaking is disabled.
            if !can_be_removed_if_unused
                || (!part.force_tree_shaking
                    && !self.options.tree_shaking
                    && self.graph.files.items_entry_point_kind()[source_index as usize]
                        .is_entry_point())
            {
                let part_index = u32::try_from(part_index).expect("int cast");
                if !self.graph.parts_live[source_index as usize].is_set(part_index as usize) {
                    worklist.push(TreeShakeWork::Part {
                        part_index,
                        source_index,
                    });
                }
            }
        }
    }

    fn mark_part_live_step(
        &mut self,
        worklist: &mut Vec<TreeShakeWork>,
        live_symbols: &mut FxHashSet<Ref>,
        part_index: crate::IndexInt,
        source_index: crate::IndexInt,
    ) {
        // only once — check the sidecar bitset first so the fast-path early
        // return does not have to load the 272-byte `Part`.
        {
            let bits = &mut self.graph.parts_live[source_index as usize];
            if bits.is_set(part_index as usize) {
                return;
            }
            bits.set(part_index as usize);
        }

        #[cfg(debug_assertions)]
        {
            let part: &Part = &self.graph.ast.items_parts()[source_index as usize].as_slice()
                [part_index as usize];
            let parse_graph = self.parse_graph();
            let stmts: &[Stmt] = part.stmts.slice();
            debug_tree_shake!(
                "markPartLiveForTreeShaking({}): {}:{} = {}, {}",
                source_index,
                bstr::BStr::new(
                    &parse_graph
                        .input_files
                        .get(source_index as usize)
                        .source
                        .path
                        .pretty
                ),
                part_index,
                if let Some(first) = stmts.first() {
                    first.loc.start
                } else {
                    Loc::EMPTY.start
                },
                if let Some(first) = stmts.first() {
                    <&'static str>::from(first.data.tag())
                } else {
                    "s_empty"
                },
            );
        }

        // Include the file containing this part
        if !self.graph.files_live.is_set(source_index as usize) {
            worklist.push(TreeShakeWork::File(source_index));
        }

        let part =
            &self.graph.ast.items_parts()[source_index as usize].as_slice()[part_index as usize];

        for dependency in part.dependencies.iter() {
            let dep_source = dependency.source_index.get();
            for &dep_part in self.graph.unseen_parts_of(dependency, live_symbols) {
                if !self.graph.parts_live[dep_source as usize].is_set(dep_part as usize) {
                    worklist.push(TreeShakeWork::Part {
                        part_index: dep_part,
                        source_index: dep_source,
                    });
                }
            }
        }

        // `scan_imports_and_exports` adds no wrapper dependency for external `import()`.
        if self.graph.code_splitting {
            let records = &self.graph.ast.items_import_records()[source_index as usize];
            for &import_index in part.import_record_indices.iter() {
                let record = &records[import_index as usize];
                if record.source_index.is_valid()
                    && self.is_external_dynamic_import(record, source_index)
                {
                    let other = record.source_index.get();
                    if !self.graph.files_live.is_set(other as usize) {
                        worklist.push(TreeShakeWork::File(other));
                    }
                }
            }
        }
    }
} // end tree-shaking impl

// ══════════════════════════════════════════════════════════════════════════
// `scanImportsAndExports.rs` callees.
//
// `linker_context/scanImportsAndExports.rs` calls these `LinkerContext`
// methods inherently.
// ══════════════════════════════════════════════════════════════════════════

// Local imports. `AstFlags` / `DeclaredSymbolList`
// already imported at the top of the file.
use bun_ast::symbol::Use as SymbolUse;
use bun_ast::{DependencyList, ImportItemStatus, PartSymbolUseMap};
use bun_paths::Path;

// `ImportTracker::{Status,Iterator}`'s canonical definition lives
// in `bundle_v2.rs`. Re-exported here so the 30+
// unqualified uses in `advance_import_tracker` / `match_import_with_export`
// below resolve unchanged.
pub(crate) use crate::bundle_v2::{ImportTrackerIterator, ImportTrackerStatus};

/// Field-wise eq for `ImportTracker`.
#[inline]
fn import_tracker_eq(a: &ImportTracker, b: &ImportTracker) -> bool {
    a.source_index.get() == b.source_index.get()
        && a.import_ref == b.import_ref
        && a.name_loc.start == b.name_loc.start
}

impl<'l, 'a> LinkerContext<'l, 'a> {
    /// Looks up the symbol `Ref` for a named export of the runtime module.
    #[inline]
    pub(crate) fn runtime_function(&self, name: &[u8]) -> Ref {
        self.graph.runtime_function(name)
    }

    /// Returns the part indices within file `id` that declare the
    /// top-level symbol `ref`.
    #[inline]
    pub(crate) fn top_level_symbols_to_parts(&self, id: u32, r#ref: Ref) -> &[u32] {
        self.graph.top_level_symbol_to_parts(id, r#ref)
    }

    /// Returns the part indices in the runtime module that declare the
    /// top-level symbol `ref`.
    #[inline]
    pub(crate) fn top_level_symbols_to_parts_for_runtime(&self, r#ref: Ref) -> &[u32] {
        self.top_level_symbols_to_parts(Index::RUNTIME.get(), r#ref)
    }

    #[inline]
    pub(crate) fn get_source<I: TryInto<usize>>(&self, index: I) -> &'l Source<'a> {
        // Note: callers pass both `u32` and
        // `usize`. Route through `TryInto<usize>` so the SoA index works for
        // either width without forcing `as`-casts at every call site.
        let index: usize = match index.try_into() {
            Ok(i) => i,
            Err(_) => unreachable!(),
        };
        &self.parse_graph().input_files.items_source()[index]
    }

    pub(crate) fn scan_css_imports(
        file_source_index: u32,
        file_import_records: &[ImportRecord],
        css_asts: &CssAsts,
        sources: &[Source],
        loaders: &[Loader],
        log: &Log,
    ) -> ScanCssImportsResult {
        for record in file_import_records.iter() {
            if record.source_index.is_valid() {
                // Other file is not CSS
                if css_asts[record.source_index.get() as usize].is_none() {
                    let source = &sources[file_source_index as usize];
                    let loader = loaders[record.source_index.get() as usize];

                    match loader {
                        Loader::Jsx
                        | Loader::Js
                        | Loader::Ts
                        | Loader::Tsx
                        | Loader::Napi
                        | Loader::Sqlite
                        | Loader::Json
                        | Loader::Jsonc
                        | Loader::Json5
                        | Loader::Xml
                        | Loader::Yaml
                        | Loader::Html
                        | Loader::SqliteEmbedded
                        | Loader::Md => {
                            log.add_error_fmt(
                                Some(source),
                                record.range.loc,
                                format_args!(
                                    "Cannot import a \".{}\" file into a CSS file",
                                    <&'static str>::from(loader),
                                ),
                            );
                        }
                        Loader::Css
                        | Loader::LocalCss
                        | Loader::GlobalCss
                        | Loader::File
                        | Loader::Toml
                        | Loader::Wasm
                        | Loader::Base64
                        | Loader::Dataurl
                        | Loader::Binary
                        | Loader::Empty
                        | Loader::Copy
                        | Loader::Text
                        | Loader::Bunsh => {}
                    }
                }
            }
        }
        if log.has_errors() {
            ScanCssImportsResult::Errors
        } else {
            ScanCssImportsResult::Ok
        }
    }

    /// Unlike in esbuild, not every file runs again after it threw: `--aot` makes faster code of a wrapper that runs once.
    pub(crate) fn cjs_runtime_ref_for(&self, source_index: usize) -> Ref {
        if self.graph.meta.items_flags()[source_index].is_required_in_try {
            self.runtime_function(b"__commonJSRetry")
        } else {
            self.cjs_runtime_ref
        }
    }

    /// Creates the synthetic wrapper part (CommonJS or ESM) for a wrapped
    /// file and records its part index.
    pub(crate) fn create_wrapper_for_file(
        &mut self,
        wrap: WrapKind,
        wrapper_ref: Ref,
        source_index: crate::IndexInt,
    ) {
        match wrap {
            // If this is a CommonJS file, we're going to need to generate a wrapper
            // for the CommonJS closure. That will end up looking something like this:
            //
            //   var require_foo = __commonJS((exports, module) => {
            //     ...
            //   });
            //
            // However, that generation is special-cased for various reasons and is
            // done later on. Still, we're going to need to ensure that this file
            // both depends on the "__commonJS" symbol and declares the "require_foo"
            // symbol. Instead of special-casing this during the reachability analysis
            // below, we just append a dummy part to the end of the file with these
            // dependencies and let the general-purpose reachability analysis take care
            // of it.
            WrapKind::Cjs => {
                let cjs_runtime_ref = self.cjs_runtime_ref_for(source_index as usize);
                let common_js_parts = self.top_level_symbols_to_parts_for_runtime(cjs_runtime_ref);

                // generate a dummy part that depends on the "__commonJS" symbol.
                let mut dependencies = DependencyList::new_in(bun_alloc::AstAlloc);
                if self.options.output_format != Format::InternalBakeDev {
                    dependencies.extend(Dependency::on_symbol(
                        Index::RUNTIME.get(),
                        cjs_runtime_ref,
                        common_js_parts,
                    ));
                }
                let mut symbol_uses = PartSymbolUseMap::default();
                symbol_uses.put(wrapper_ref, SymbolUse::unscoped(1));
                let exports_ref = self.graph.ast.items_exports_ref()[source_index as usize];
                let module_ref = self.graph.ast.items_module_ref()[source_index as usize];
                let wrap_ref = self.graph.ast.items_wrapper_ref()[source_index as usize];
                let part_index = self.graph.add_part_to_file(
                    source_index,
                    Part {
                        symbol_uses,
                        declared_symbols: DeclaredSymbolList::from_slice(&[
                            DeclaredSymbol {
                                ref_: exports_ref,
                                is_top_level: true,
                            },
                            DeclaredSymbol {
                                ref_: module_ref,
                                is_top_level: true,
                            },
                            DeclaredSymbol {
                                ref_: wrap_ref,
                                is_top_level: true,
                            },
                        ])
                        .expect("unreachable"),
                        dependencies,
                        ..Default::default()
                    },
                );
                debug_assert!(part_index != bun_ast::NAMESPACE_EXPORT_PART_INDEX);
                self.graph.meta.items_wrapper_part_index_mut()[source_index as usize] =
                    crate::Index::part(part_index);

                // Bake uses a wrapping approach that does not use __commonJS
                if self.options.output_format != Format::InternalBakeDev {
                    self.graph.generate_symbol_import_and_use(
                        source_index,
                        part_index,
                        cjs_runtime_ref,
                        1,
                        crate::Index::RUNTIME,
                    );
                }
            }

            WrapKind::Esm => {
                // If this is a lazily-initialized ESM file, we're going to need to
                // generate a wrapper for the ESM closure. That will end up looking
                // something like this:
                //
                //   var init_foo = __esm(() => {
                //     ...
                //   });
                //
                // This depends on the "__esm" symbol and declares the "init_foo" symbol
                // for similar reasons to the CommonJS closure above.

                // Count async dependencies to determine if we need __promiseAll
                let mut async_import_count: usize = 0;
                {
                    let import_records =
                        self.graph.ast.items_import_records()[source_index as usize].as_slice();
                    let meta_flags = self.graph.meta.items_flags();

                    for record in import_records {
                        if !record.source_index.is_valid() {
                            continue;
                        }
                        let other_flags = meta_flags[record.source_index.get() as usize];
                        if other_flags.is_async_or_has_async_dependency {
                            async_import_count += 1;
                            if async_import_count >= 2 {
                                break;
                            }
                        }
                    }
                }

                let calls_wrapper_beside = || {
                    let records =
                        self.graph.ast.items_import_records()[source_index as usize].as_slice();
                    let stars =
                        &self.graph.ast.items_export_star_import_records()[source_index as usize];
                    stars.iter().any(|&star| {
                        let other = records[star as usize].source_index;
                        other.is_valid() && {
                            let other_flags = self.graph.meta.items_flags()[other.get() as usize];
                            other_flags.wrap == WrapKind::Esm
                                && !other_flags.is_async_or_has_async_dependency
                        }
                    })
                };
                let needs_promise_all =
                    async_import_count >= 2 || (async_import_count == 1 && calls_wrapper_beside());

                let esm_parts: &[u32] = if wrapper_ref.is_valid()
                    && self.options.output_format != Format::InternalBakeDev
                {
                    self.top_level_symbols_to_parts_for_runtime(self.esm_runtime_ref)
                } else {
                    &[]
                };

                let promise_all_parts: &[u32] = if needs_promise_all
                    && wrapper_ref.is_valid()
                    && self.options.output_format != Format::InternalBakeDev
                {
                    self.top_level_symbols_to_parts_for_runtime(self.promise_all_runtime_ref)
                } else {
                    &[]
                };

                // generate a dummy part that depends on the "__esm" and optionally "__promiseAll" symbols
                let mut dependencies = DependencyList::new_in(bun_alloc::AstAlloc);
                dependencies.extend(Dependency::on_symbol(
                    Index::RUNTIME.get(),
                    self.esm_runtime_ref,
                    esm_parts,
                ));
                dependencies.extend(Dependency::on_symbol(
                    Index::RUNTIME.get(),
                    self.promise_all_runtime_ref,
                    promise_all_parts,
                ));

                // A file whose code can all move out of the closure has no such symbol (`needs_wrapper_ref`).
                let mut symbol_uses = PartSymbolUseMap::default();
                let declared = wrapper_ref.to_nullable().map(|ref_| {
                    symbol_uses.put(ref_, SymbolUse::unscoped(1));
                    DeclaredSymbol {
                        ref_,
                        is_top_level: true,
                    }
                });
                let part_index = self.graph.add_part_to_file(
                    source_index,
                    Part {
                        symbol_uses,
                        declared_symbols: DeclaredSymbolList::from_slice(declared.as_slice())
                            .expect("unreachable"),
                        dependencies,
                        ..Default::default()
                    },
                );
                debug_assert!(part_index != bun_ast::NAMESPACE_EXPORT_PART_INDEX);
                self.graph.meta.items_wrapper_part_index_mut()[source_index as usize] =
                    crate::Index::part(part_index);
                if wrapper_ref.is_valid() && self.options.output_format != Format::InternalBakeDev {
                    self.graph.generate_symbol_import_and_use(
                        source_index,
                        part_index,
                        self.esm_runtime_ref,
                        1,
                        crate::Index::RUNTIME,
                    );

                    // Only mark __promiseAll as used if we have multiple async dependencies
                    if needs_promise_all {
                        self.graph.generate_symbol_import_and_use(
                            source_index,
                            part_index,
                            self.promise_all_runtime_ref,
                            1,
                            crate::Index::RUNTIME,
                        );
                    }
                }
            }
            WrapKind::None => {}
        }
    }

    pub(crate) fn export_runtime_function(&self) -> &'static [u8] {
        if self.options.deprecated_namespace_object_setters {
            b"__exportSetters"
        } else {
            b"__export"
        }
    }
}

/// One `X.name` read that can bind to an export.
struct PropertyAccess {
    part_index: usize,
    base: Ref,
    target_source: crate::IndexInt,
    name: bun_ast::StoreStr,
    count: u32,
    is_call_target: bool,
    is_in_metadata: bool,
}

/// A `dotted_type` that names no value of the namespace `base`.
struct TypeAccess {
    part_index: usize,
    base: Ref,
    key: Box<[u8]>,
}

/// What following an import to its export needs.
struct ImportMatcher<'m, 'a, Symbols = &'m mut bun_ast::symbol::Map<'a>> {
    bundle: &'m BundleV2<'a>,
    ast: &'m MultiArrayList<JSAst<'a>>,
    meta_flags: &'m [crate::js_meta::Flags],
    resolved_exports: &'m [crate::ResolvedExports],
    resolved_export_star: &'m [crate::ExportData],
    top_level_symbol_to_parts_overlay: &'m [crate::linker_graph::TopLevelSymbolToParts],
    entry_point_kinds: &'m [EntryPoint::Kind],
    code_splitting: bool,
    output_format: Format,
    symbols: Symbols,
    cycle_detector: &'m mut Vec<ImportTracker>,
    log: &'m Log,
}

/// The part of matching one file's imports that does not depend on the files before it.
#[derive(Default)]
pub(crate) struct EarlyMatches {
    namespace_aliases: Vec<(Ref, G::NamespaceAlias)>,
    /// The indices of the `named_imports` that are left, in the order to match them in.
    unmatched: Vec<u32>,
    /// An import is bound to a namespace, so `resolve_import_property_accesses` may find something.
    binds_namespace: bool,
}

impl<'m, 'a, Symbols: core::ops::Deref<Target = bun_ast::symbol::Map<'a>>>
    ImportMatcher<'m, 'a, Symbols>
{
    fn get_source(&self, index: crate::IndexInt) -> &'m Source<'a> {
        &self.bundle.graph.input_files.items_source()[index as usize]
    }

    fn is_esm_namespace_ref(&self, source_index: crate::IndexInt, ref_: Ref) -> bool {
        is_esm_namespace_ref(self.ast, self.meta_flags, source_index, ref_)
    }

    /// Follows one step of an import chain: resolves what `tracker`'s import
    /// points to in the target file and reports the match status.
    /// `first_hop`: resolve export `alias` of file `source` directly instead of
    /// reading `tracker`'s `NamedImport` and following its import record (used
    /// by `resolve_import_property_accesses`, which starts from a namespace it
    /// already resolved rather than from an import statement).
    fn advance_import_tracker(
        &self,
        tracker: &ImportTracker,
        first_hop: Option<(crate::IndexInt, bun_ast::StoreStr)>,
    ) -> ImportTrackerIterator<'m> {
        let id = tracker.source_index.get();
        let exports_kind: &[ExportsKind] = self.ast.items_exports_kind();
        let ast_flags = self.ast.items_flags();
        let is_import_stmt = first_hop.is_none();

        let (other_source_index, alias, alias_is_star, is_exported) = match first_hop {
            Some((source, alias)) => (source, Some(alias), false, false),
            None => {
                let named_import: &NamedImport =
                    match self.ast.items_named_imports()[id as usize].get(&tracker.import_ref) {
                        Some(ni) => ni,
                        None => {
                            // TODO: investigate if this is a bug: an import was added without being resolved
                            return ImportTrackerIterator {
                                value: Default::default(),
                                status: ImportTrackerStatus::External,
                                ..Default::default()
                            };
                        }
                    };
                let import_records = &self.ast.items_import_records()[id as usize];
                // Is this an external file?
                let record: &ImportRecord =
                    &import_records[named_import.import_record_index as usize];
                if !record.source_index.is_valid() {
                    return ImportTrackerIterator {
                        value: Default::default(),
                        status: ImportTrackerStatus::External,
                        ..Default::default()
                    };
                }

                // Barrel optimization: deferred import records point to empty ASTs
                if record.flags.contains(bun_ast::ImportRecordFlags::IS_UNUSED) {
                    return ImportTrackerIterator {
                        value: Default::default(),
                        status: ImportTrackerStatus::External,
                        ..Default::default()
                    };
                }
                (
                    record.source_index.get(),
                    named_import.alias,
                    named_import.alias_is_star,
                    named_import.is_exported,
                )
            }
        };

        let other_id = other_source_index;
        let flags = ast_flags[other_id as usize];

        // Is this a named import of a file without any exports?
        if !alias_is_star
            && flags.contains(AstFlags::HAS_LAZY_EXPORT)
            // ESM exports
            && !flags.contains(AstFlags::USES_EXPORT_KEYWORD)
            // SAFETY: `alias` is an arena `*const [u8]` valid for the link pass.
            && (alias.is_none_or(|a| a.slice() != b"default")
                || self.get_source(other_id).path.namespace == crate::resolve_import::DISABLED_NAMESPACE)
            // CommonJS exports
            && (!flags.intersects(AstFlags::USES_EXPORTS_REF | AstFlags::USES_MODULE_REF)
                || self.bundle.graph.input_files.items_loader()[other_id as usize] == Loader::Empty)
        {
            // Just warn about it and replace the import with "undefined"
            return ImportTrackerIterator {
                value: ImportTracker {
                    source_index: crate::Index::init(other_source_index),
                    import_ref: Ref::NONE,
                    ..Default::default()
                },
                status: ImportTrackerStatus::CjsWithoutExports,
                ..Default::default()
            };
        }
        let other_kind = exports_kind[other_id as usize];
        // Is this a CommonJS file?
        if other_kind == ExportsKind::Cjs {
            return ImportTrackerIterator {
                value: ImportTracker {
                    source_index: crate::Index::init(other_source_index),
                    import_ref: Ref::NONE,
                    ..Default::default()
                },
                status: ImportTrackerStatus::Cjs,
                ..Default::default()
            };
        }

        // The default import of a lifted CommonJS module is `module.exports`,
        // which is its namespace: bind it like `import * as X`. `ns.default` on
        // `import * as ns` (a generated item) reads the namespace object's own
        // `default` key when the module exports one.
        if is_import_stmt
            && !alias_is_star
            && flags.contains(AstFlags::COMMONJS_LIFTED_TO_ESM)
            && alias.is_some_and(|a| a.slice() == b"default")
            && !LinkerContext::lifted_default_import_needs_wrapper(
                self.ast.items_module_type()[id as usize],
                &self.ast.items_named_exports()[other_id as usize],
            )
            && !(self
                .symbols
                .get_const(tracker.import_ref)
                .is_some_and(|s| s.import_item_status == ImportItemStatus::Generated)
                && self.resolved_exports[other_id as usize]
                    .get(b"default")
                    .is_some())
        {
            let matching_export = &self.resolved_export_star[other_id as usize];
            return ImportTrackerIterator {
                value: matching_export.data,
                status: ImportTrackerStatus::Found,
                import_data: matching_export
                    .potentially_ambiguous_export_star_refs
                    .slice(),
                ..Default::default()
            };
        }

        // Match this import star with an export star from the imported file
        if alias_is_star {
            let matching_export = &self.resolved_export_star[other_id as usize];
            if matching_export.data.import_ref.is_valid() {
                // Check to see if this is a re-export of another import
                return ImportTrackerIterator {
                    value: matching_export.data,
                    status: ImportTrackerStatus::Found,
                    import_data: matching_export
                        .potentially_ambiguous_export_star_refs
                        .slice(),
                    ..Default::default()
                };
            }
        }

        let no_match = ImportTrackerIterator {
            value: ImportTracker {
                source_index: crate::Index::init(other_id),
                ..Default::default()
            },
            status: ImportTrackerStatus::NoMatch,
            ..Default::default()
        };
        // `export * as ns` of a file from `AstBuilder`, which has no namespace object.
        let Some(alias) = alias else {
            return no_match;
        };

        // Match this import up with an export from the imported file
        if let Some(matching_export) = self.resolved_exports[other_id as usize].get(alias.slice()) {
            let default_alias_of = if alias.slice() == b"default"
                && matching_export.data.source_index.get() == other_id
            {
                self.ast.items_export_default_alias_of_import()[other_id as usize]
            } else {
                Ref::NONE
            };
            // Check to see if this is a re-export of another import
            return ImportTrackerIterator {
                value: ImportTracker {
                    source_index: matching_export.data.source_index,
                    import_ref: matching_export.data.import_ref,
                    name_loc: matching_export.data.name_loc,
                },
                status: ImportTrackerStatus::Found,
                import_data: matching_export
                    .potentially_ambiguous_export_star_refs
                    .slice(),
                default_alias_of,
                initialized_by: matching_export.initialized_by,
            };
        }

        // Is this a file with dynamic exports?
        let is_commonjs_to_esm = flags.contains(AstFlags::FORCE_CJS_TO_ESM);
        if other_kind.is_esm_with_dynamic_fallback() || is_commonjs_to_esm {
            return ImportTrackerIterator {
                value: ImportTracker {
                    source_index: crate::Index::init(other_source_index),
                    import_ref: self.ast.items_exports_ref()[other_id as usize],
                    ..Default::default()
                },
                status: if is_commonjs_to_esm {
                    ImportTrackerStatus::DynamicFallbackInteropDefault
                } else {
                    ImportTrackerStatus::DynamicFallback
                },
                ..Default::default()
            };
        }

        // Missing re-exports in TypeScript files are indistinguishable from types
        let loaders = self.bundle.graph.input_files.items_loader();
        if is_exported
            && (loaders[other_id as usize].is_typescript()
                || (loaders[id as usize].is_typescript() && self.is_matching_unread_import()))
        {
            return ImportTrackerIterator {
                value: Default::default(),
                status: ImportTrackerStatus::ProbablyTypescriptType,
                ..Default::default()
            };
        }

        no_match
    }

    /// Any name could be an export of a file that a "browser" map disables.
    fn disabled_file_behind_export_star(&self, start: crate::IndexInt) -> Option<crate::IndexInt> {
        let mut visited = bun_hash::FxHashSet::default();
        let mut pending = vec![start];
        while let Some(file) = pending.pop() {
            if crate::resolve_import::stands_for_disabled_file(&self.get_source(file).path) {
                return Some(file);
            }
            let records = &self.ast.items_import_records()[file as usize];
            for &star in self.ast.items_export_star_import_records()[file as usize].iter() {
                let other = records[star as usize].source_index;
                if other.is_valid() && visited.insert(other.get()) {
                    pending.push(other.get());
                }
            }
        }
        None
    }

    /// Whether the chain that is being matched starts at an import that no code reads as a value.
    fn is_matching_unread_import(&self) -> bool {
        if let Some(start) = self.cycle_detector.first()
            && let Some(import) = self.ast.items_named_imports()[start.source_index.get() as usize]
                .get(&start.import_ref)
            && let Some(symbol) = self.symbols.get_const(start.import_ref)
        {
            // "export { name }" counts as a use
            return symbol.use_count_estimate <= u32::from(import.is_exported)
                || symbol.import_item_status == ImportItemStatus::MaybeType;
        }
        false
    }

    /// The record of a named import in `source_index` is an `import()` or a
    /// `require()`, so the name is read off the call's result.
    fn is_call_record(&self, source_index: crate::IndexInt, record_index: u32) -> bool {
        self.ast.items_import_records()[source_index as usize]
            .as_slice()
            .get(record_index as usize)
            .is_some_and(|record| matches!(record.kind, ImportKind::Dynamic | ImportKind::Require))
    }

    /// An item read off an `import()` / `require()` result is bound only to an
    /// export the importer may read directly. Otherwise it reads as written:
    /// `ns.a` off the namespace object, or the local a pattern binds.
    fn call_record_binds(&self, source_index: crate::IndexInt, record_index: u32) -> bool {
        let record = &self.ast.items_import_records()[source_index as usize].as_slice()
            [record_index as usize];
        // Its own chunk: the name is a binding of the loaded module.
        record.source_index.is_valid()
            && !is_external_dynamic_import(self.code_splitting, self.entry_point_kinds, record, source_index)
            // `require()` returns this export, not the namespace.
            && !(record.kind == ImportKind::Require
                && self.resolved_exports[record.source_index.get() as usize]
                    .contains(b"module.exports"))
    }

    /// "bun" is printed as `globalThis.Bun`, which is its own default export but has
    /// no `default` property: bind the import like `import * as X`. `ns.default` on
    /// `import * as ns` (a generated item) stays a property access, as in ESM output.
    fn is_default_import_of_bun(
        &self,
        import_ref: Ref,
        named_import: &NamedImport,
        source_index: crate::IndexInt,
    ) -> bool {
        let record = &self.ast.items_import_records()[source_index as usize].as_slice()
            [named_import.import_record_index as usize];
        self.output_format != Format::InternalBakeDev
            && record.tag == bun_ast::ImportRecordTag::Bun
            && record.phase == bun_ast::ImportPhase::Evaluation
            && named_import.namespace_ref.is_valid()
            && named_import
                .alias
                .is_some_and(|alias| alias.slice() == b"default")
            && !self
                .symbols
                .get_const(import_ref)
                .is_some_and(|symbol| symbol.import_item_status == ImportItemStatus::Generated)
    }

    /// Whether the export an item of such a record matched can stand in for it.
    fn binds_call_item(
        &self,
        source_index: crate::IndexInt,
        import_ref: Ref,
        named_import: &NamedImport,
        result: &MatchImport,
    ) -> bool {
        // A lifted CommonJS export changes through `exports.x = …`, which the
        // parser does not record as an assignment.
        if !matches!(result.kind, MatchImportKind::Normal)
            || self.ast.items_flags()[result.source_index as usize]
                .contains(AstFlags::COMMONJS_LIFTED_TO_ESM)
        {
            return false;
        }
        // `ns.a` is a live read, but a pattern copies the value: a local it
        // binds stays a copy of an export that can change.
        let is_pattern_local = self
            .symbols
            .get_const(import_ref)
            .is_some_and(|symbol| symbol.namespace_alias.is_none());
        if !is_pattern_local {
            return true;
        }
        let Some(export) = self.symbols.get_const(result.r#ref) else {
            return true;
        };
        // Assigned by code, by a direct `eval`, or by an external module.
        if export.has_been_assigned_to()
            || export.must_not_be_renamed()
            || export.kind == bun_ast::symbol::Kind::Import
        {
            return false;
        }
        // A `require()` can run while the importee initializes. Only a function
        // declaration and a namespace object have their value before that.
        let record = &self.ast.items_import_records()[source_index as usize].as_slice()
            [named_import.import_record_index as usize];
        record.kind != ImportKind::Require
            || export.kind.is_function()
            || self.is_esm_namespace_ref(result.source_index, result.r#ref)
    }

    /// Must `X.name()` keep `X` as `this`, where `X.name` is export `ref_`?
    fn method_call_needs_this(&self, source_index: crate::IndexInt, ref_: Ref) -> bool {
        self.ast.items_flags()[source_index as usize].contains(AstFlags::COMMONJS_LIFTED_TO_ESM)
            && !self
                .symbols
                .get_const(ref_)
                .is_some_and(|symbol| symbol.call_ignores_this())
    }

    /// `ns.name()` for `import * as ns`. An unbound item prints as `ns.name`.
    fn method_call_item_needs_this(
        &self,
        import_ref: Ref,
        named_import: &NamedImport,
        result: &MatchImport,
    ) -> bool {
        self.output_format != Format::InternalBakeDev
            && named_import.namespace_ref.is_valid()
            && self
                .symbols
                .get_const(import_ref)
                .is_some_and(|symbol| symbol.called_as_method() && symbol.namespace_alias.is_some())
            && self.method_call_needs_this(result.source_index, result.r#ref)
    }

    /// `match_import_with_export`, or `None` where that may log, mark a symbol or depend on earlier files.
    fn match_plain_import(
        &self,
        mut tracker: ImportTracker,
        re_exports: &mut Vec<Dependency>,
    ) -> Option<MatchImport> {
        // A longer chain may be a cycle.
        const MAX_HOPS: usize = 16;
        let named_imports = self.ast.items_named_imports();
        for hop in 0..MAX_HOPS {
            let importer = tracker.source_index.get();
            let advanced = self.advance_import_tracker(&tracker, None);
            match advanced.status {
                ImportTrackerStatus::Found
                    if advanced.import_data.is_empty() && !advanced.default_alias_of.is_valid() => {
                }
                ImportTrackerStatus::External
                    if hop == 0 && self.output_format.keep_es6_import_export_syntax() =>
                {
                    return Some(MatchImport::default());
                }
                ImportTrackerStatus::Cjs if hop == 0 => {
                    let import = named_imports[importer as usize].get(&tracker.import_ref)?;
                    if !import.namespace_ref.is_valid() {
                        return Some(MatchImport::default());
                    }
                    return Some(MatchImport::namespace(import.namespace_ref, import.alias?));
                }
                _ => return None,
            }

            re_exports.extend(advanced.initialized_by);
            re_exports.extend(self.dependency_on_declaration(tracker));

            tracker = advanced.value;
            if !named_imports[tracker.source_index.get() as usize].contains(&tracker.import_ref) {
                return Some(MatchImport::normal(tracker));
            }
        }
        None
    }

    fn dependency_on_declaration(&self, import: ImportTracker) -> Option<Dependency> {
        let importer = import.source_index.get();
        let parts = top_level_symbol_to_parts(
            self.top_level_symbol_to_parts_overlay,
            self.ast.items_top_level_symbols_to_parts(),
            importer,
            import.import_ref,
        );
        Dependency::on_symbol(importer, import.import_ref, parts)
    }

    /// Stops at the first import that is not plain: the order of `imports_to_bind` reaches the output.
    fn match_leading_plain_imports(
        &self,
        source_index: crate::IndexInt,
        imports_to_bind: &mut crate::RefImportData,
    ) -> EarlyMatches {
        let named_imports = &self.ast.items_named_imports()[source_index as usize];
        let (keys, values) = (named_imports.keys(), named_imports.values());
        let mut order = index_sort::identity(keys.len());
        index_sort::sort_indices(&mut order, &mut |a, b| {
            keys[a as usize]
                .inner_index()
                .cmp(&keys[b as usize].inner_index())
        });

        let mut early = EarlyMatches {
            binds_namespace: imports_to_bind.count() > 0,
            ..Default::default()
        };
        let mut re_exports = Vec::new();
        let mut rest = &order[..];
        while let [i, after @ ..] = rest {
            let (import_ref, import) = (keys[*i as usize], &values[*i as usize]);
            if self.is_call_record(source_index, import.import_record_index) {
                break;
            }
            let tracker = ImportTracker {
                source_index: crate::Index::init(source_index),
                import_ref,
                ..Default::default()
            };
            re_exports.clear();
            let Some(result) = self.match_plain_import(tracker, &mut re_exports) else {
                break;
            };
            match result.kind {
                MatchImportKind::Ignore => {}
                MatchImportKind::Namespace => {
                    early
                        .namespace_aliases
                        .push((import_ref, result.namespace_alias()));
                }
                MatchImportKind::Normal
                    if !self.method_call_item_needs_this(import_ref, import, &result) =>
                {
                    early.binds_namespace |=
                        self.is_esm_namespace_ref(result.source_index, result.r#ref);
                    if imports_to_bind.count() == 0 {
                        // A wrapper imports its runtime function.
                        let is_wrapped =
                            self.meta_flags[source_index as usize].wrap != WrapKind::None;
                        imports_to_bind.ensure_total_capacity(rest.len() + usize::from(is_wrapped));
                    }
                    let re_exports = bun_alloc::AstAlloc::vec_from_slice(&re_exports);
                    imports_to_bind.put(import_ref, result.import_data(re_exports));
                }
                _ => break,
            }
            rest = after;
        }
        early.unmatched = rest.to_vec();
        early
    }
}

impl<'m, 'a> ImportMatcher<'m, 'a> {
    fn symbol_mut(&mut self, ref_: Ref) -> &mut bun_ast::Symbol<'a> {
        let symbol = self.symbols.get_mut(ref_);
        symbol.expect("infallible: ref in symbol table")
    }

    fn set_namespace_alias(&mut self, import_ref: Ref, alias: G::NamespaceAlias) {
        self.symbol_mut(import_ref).namespace_alias = Some(self.bundle.arena().alloc(alias));
    }

    /// Walks an import chain (through re-exports) to its final target and
    /// returns how the import should be bound, collecting any re-export
    /// dependencies along the way.
    fn match_import_with_export(
        &mut self,
        init_tracker: ImportTracker,
        re_exports: &mut bun_alloc::AstVec<Dependency>,
    ) -> MatchImport {
        self.match_import_with_export_inner(init_tracker, None, re_exports)
    }

    /// `first_hop`: see `advance_import_tracker`. Most imports go to `match_plain_import`, which has to agree with this.
    fn match_import_with_export_inner(
        &mut self,
        init_tracker: ImportTracker,
        mut first_hop: Option<(crate::IndexInt, bun_ast::StoreStr)>,
        re_exports: &mut bun_alloc::AstVec<Dependency>,
    ) -> MatchImport {
        let cycle_detector_top = self.cycle_detector.len();
        // Note: `cycle_detector` is restored by an explicit
        // `truncate` after the `'loop_` below — the only
        // exits are the three `return`s that follow it, so a single post-loop
        // truncate covers every path.

        let mut tracker = init_tracker;
        let mut ambiguous_results: Vec<MatchImport> = Vec::new();
        let mut result: MatchImport = MatchImport::default();
        // `export default X` with `X` an import: keep following `X`, but only
        // keep that answer if it ends at a module namespace (whose identity is
        // fixed, so the default's snapshot of it is the live value). Otherwise
        // restore the binding to the `default` variable itself.
        let mut default_alias_checkpoint: Option<(MatchImport, usize, usize)> = None;

        'loop_: loop {
            // Make sure we avoid infinite loops trying to resolve cycles:
            //
            //   // foo.js
            //   export {a as b} from './foo.js'
            //   export {b as c} from './foo.js'
            //   export {c as a} from './foo.js'
            //
            // This uses a O(n^2) array scan instead of a O(n) map because the vast
            // majority of cases have one or two elements
            //
            // Scan the whole stack, not just this call's entries. The entries below
            // `cycle_detector_top` are from callers tracing this chain as an
            // "export * from" alternative.
            for prev_tracker in self.cycle_detector.iter() {
                if import_tracker_eq(&tracker, prev_tracker) {
                    result = MatchImport {
                        kind: MatchImportKind::Cycle,
                        ..Default::default()
                    };
                    break 'loop_;
                }
            }

            if tracker.source_index.is_invalid() {
                // External
                break;
            }

            let prev_source_index = tracker.source_index.get();
            self.cycle_detector.push(tracker);

            // Resolve the import by one step
            let is_first_hop_override = first_hop.is_some();
            let advanced = self.advance_import_tracker(&tracker, first_hop.take());
            let mut next_tracker = advanced.value;
            let mut status = advanced.status;
            // Too slow for `match_plain_import`, which also runs for the files after the first error.
            if status == ImportTrackerStatus::NoMatch
                && let Some(disabled) =
                    self.disabled_file_behind_export_star(next_tracker.source_index.get())
            {
                next_tracker.source_index = crate::Index::init(disabled);
                status = ImportTrackerStatus::CjsWithoutExports;
            }
            let default_alias_of = advanced.default_alias_of;
            re_exports.extend(advanced.initialized_by);
            // The override hop has no `NamedImport` for the branches below to
            // report against; the caller pre-checked that the export exists.
            if is_first_hop_override && status != ImportTrackerStatus::Found {
                break 'loop_;
            }
            // While speculatively following `export default X`, anything but a
            // clean hop means the default keeps its own binding; bail before the
            // branches below log or mutate anything (the checkpoint restores).
            if default_alias_checkpoint.is_some() && status != ImportTrackerStatus::Found {
                break 'loop_;
            }
            let potentially_ambiguous_export_star_refs = advanced.import_data;

            match status {
                ImportTrackerStatus::Cjs
                | ImportTrackerStatus::CjsWithoutExports
                | ImportTrackerStatus::External => {
                    if status == ImportTrackerStatus::External
                        && self.output_format.keep_es6_import_export_syntax()
                    {
                        // Imports from external modules should not be converted to CommonJS
                        // if the output format preserves the original ES6 import statements
                        break;
                    }

                    // If it's a CommonJS or external file, rewrite the import to a
                    // property access. Don't do this if the namespace reference is invalid
                    // though. This is the case for star imports, where the import is the
                    // namespace.
                    let named_import: &NamedImport = self.ast.items_named_imports()
                        [prev_source_index as usize]
                        .get(&tracker.import_ref)
                        .unwrap();

                    if status == ImportTrackerStatus::External
                        && self.is_default_import_of_bun(
                            tracker.import_ref,
                            named_import,
                            prev_source_index,
                        )
                    {
                        result = MatchImport {
                            kind: MatchImportKind::Normal,
                            source_index: prev_source_index,
                            r#ref: named_import.namespace_ref,
                            name_loc: named_import.alias_loc,
                            ..Default::default()
                        };
                        break 'loop_;
                    }

                    if named_import.namespace_ref.is_valid() {
                        if result.kind == MatchImportKind::Normal {
                            result.kind = MatchImportKind::NormalAndNamespace;
                            result.namespace_ref = named_import.namespace_ref;
                            result.alias = named_import.alias.expect("infallible: alias present");
                        } else {
                            result = MatchImport::namespace(
                                named_import.namespace_ref,
                                named_import.alias.expect("infallible: alias present"),
                            );
                        }
                    }

                    // Warn about importing from a file that is known to not have any exports
                    if status == ImportTrackerStatus::CjsWithoutExports
                        && !self.is_call_record(prev_source_index, named_import.import_record_index)
                    {
                        let source = self.get_source(tracker.source_index.get());
                        // SAFETY: `alias` is an arena `*const [u8]` valid for the link pass.
                        let alias = named_import
                            .alias
                            .expect("infallible: alias present")
                            .slice();
                        let imported = self.get_source(next_tracker.source_index.get()).path;
                        if !crate::resolve_import::stands_for_disabled_file(&imported) {
                            self.log.add_range_warning_fmt(
                                Some(source),
                                source.range_of_identifier(named_import.alias_loc),
                                format_args!(
                                    "Import \"{}\" will always be undefined because the file \"{}\" has no exports",
                                    bstr::BStr::new(alias),
                                    bstr::BStr::new(imported.pretty),
                                ),
                            );
                        }
                        self.symbol_mut(tracker.import_ref).import_item_status =
                            ImportItemStatus::Missing;
                    }
                }

                ImportTrackerStatus::DynamicFallbackInteropDefault => {
                    // if the file was rewritten from CommonJS into ESM
                    // and the developer imported an export that doesn't exist
                    // We don't do a runtime error since that CJS would have returned undefined.
                    let named_import: &NamedImport = self.ast.items_named_imports()
                        [prev_source_index as usize]
                        .get(&tracker.import_ref)
                        .unwrap();

                    if named_import.namespace_ref.is_valid() {
                        self.symbol_mut(tracker.import_ref).import_item_status =
                            ImportItemStatus::Missing;
                        // Only an earlier hop of the chain gives the import a symbol to bind to.
                        result.kind = match result.kind {
                            MatchImportKind::Normal => MatchImportKind::NormalAndNamespace,
                            _ => MatchImportKind::Namespace,
                        };
                        result.namespace_ref = tracker.import_ref;
                        result.alias = named_import.alias.expect("infallible: alias present");
                        result.name_loc = named_import.alias_loc;
                    }
                }

                ImportTrackerStatus::DynamicFallback => {
                    // If it's a file with dynamic export fallback, rewrite the import to a property access
                    let named_import: &NamedImport = self.ast.items_named_imports()
                        [prev_source_index as usize]
                        .get(&tracker.import_ref)
                        .unwrap();
                    if named_import.namespace_ref.is_valid() {
                        if result.kind == MatchImportKind::Normal {
                            result.kind = MatchImportKind::NormalAndNamespace;
                            result.namespace_ref = next_tracker.import_ref;
                            result.alias = named_import.alias.expect("infallible: alias present");
                        } else {
                            result = MatchImport::namespace(
                                next_tracker.import_ref,
                                named_import.alias.expect("infallible: alias present"),
                            );
                        }
                    }
                }
                ImportTrackerStatus::NoMatch => {
                    // Report mismatched imports and exports
                    let named_import: &NamedImport = self.ast.items_named_imports()
                        [prev_source_index as usize]
                        .get(&tracker.import_ref)
                        .unwrap();
                    let source = self.get_source(prev_source_index);

                    let next_source = self.get_source(next_tracker.source_index.get());
                    let r = source.range_of_identifier(named_import.alias_loc);
                    // SAFETY: arena `*const [u8]` valid for the link pass.
                    let alias = named_import
                        .alias
                        .expect("infallible: alias present")
                        .slice();

                    // Report mismatched imports and exports
                    let symbol = self.symbol_mut(tracker.import_ref);
                    if symbol.import_item_status == ImportItemStatus::MaybeType {
                        symbol.import_item_status = ImportItemStatus::Missing;
                    } else if symbol.import_item_status == ImportItemStatus::Generated {
                        // This is a debug message instead of an error because although it
                        // appears to be a named import, it's actually an automatically-
                        // generated named import that was originally a property access on an
                        // import star namespace object. Normally this property access would
                        // just resolve to undefined at run-time instead of failing at binding-
                        // time, so we emit a debug message and rewrite the value to the literal
                        // "undefined" instead of emitting an error.
                        symbol.import_item_status = ImportItemStatus::Missing;

                        // Such as the type in TypeScript's `import Type = ns.Type`.
                        let is_unused = symbol.use_count_estimate == 0;

                        // A name read off `import()` / `require()` is `undefined`
                        // at run time too, so there is nothing to say.
                        if is_unused
                            || self
                                .is_call_record(prev_source_index, named_import.import_record_index)
                        {
                        } else if self.bundle.transpiler.resolver.opts.target == Target::Browser
                            && bun_resolve_builtins::Alias::has(
                                next_source.path.pretty,
                                Target::Bun,
                                bun_resolve_builtins::Cfg::default(),
                            )
                        {
                            self.log.add_range_warning_fmt_with_note(
                                Some(source), r,
                                format_args!(
                                    "Browser polyfill for module \"{}\" doesn't have a matching export named \"{}\"",
                                    bstr::BStr::new(&next_source.path.pretty),
                                    bstr::BStr::new(alias),
                                ),
                                format_args!("Bun's bundler defaults to browser builds instead of node or bun builds. If you want to use node or bun builds, you can set the target to \"node\" or \"bun\" in the transpiler options."),
                                r,
                            );
                        } else {
                            self.log.add_range_warning_fmt(
                                Some(source), r,
                                format_args!(
                                    "Import \"{}\" will always be undefined because there is no matching export in \"{}\"",
                                    bstr::BStr::new(alias),
                                    bstr::BStr::new(&next_source.path.pretty),
                                ),
                            );
                        }
                    } else if self.bundle.transpiler.resolver.opts.target == Target::Browser
                        && next_source
                            .path
                            .text
                            .starts_with(NodeFallbackModules::IMPORT_PATH)
                    {
                        self.log.add_range_error_fmt_with_note(
                            Some(source), r,
                            format_args!(
                                "Browser polyfill for module \"{}\" doesn't have a matching export named \"{}\"",
                                bstr::BStr::new(&next_source.path.pretty),
                                bstr::BStr::new(alias),
                            ),
                            format_args!("Bun's bundler defaults to browser builds instead of node or bun builds. If you want to use node or bun builds, you can set the target to \"node\" or \"bun\" in the transpiler options."),
                            r,
                        );
                    } else {
                        self.log.add_range_error_fmt(
                            Some(source),
                            r,
                            format_args!(
                                "No matching export in \"{}\" for import \"{}\"",
                                bstr::BStr::new(&next_source.path.pretty),
                                bstr::BStr::new(alias),
                            ),
                        );
                    }
                }
                ImportTrackerStatus::ProbablyTypescriptType => {
                    // Omit this import from any namespace export code we generate for
                    // import star statements (i.e. "import * as ns from 'path'")
                    result = MatchImport {
                        kind: MatchImportKind::ProbablyTypescriptType,
                        ..Default::default()
                    };
                }
                ImportTrackerStatus::Found => {
                    // If there are multiple ambiguous results due to use of "export * from"
                    // statements, trace them all to see if they point to different things.
                    for ambiguous_tracker in potentially_ambiguous_export_star_refs.iter() {
                        // If this is a re-export of another import, follow the import
                        if self.ast.items_named_imports()
                            [ambiguous_tracker.data.source_index.get() as usize]
                            .contains(&ambiguous_tracker.data.import_ref)
                            && !self
                                .bundle
                                .graph
                                .files_of_source_bindings
                                .contains(&ambiguous_tracker.data.import_ref)
                        {
                            let ambig =
                                self.match_import_with_export(ambiguous_tracker.data, re_exports);
                            ambiguous_results.push(ambig);
                        } else {
                            ambiguous_results.push(MatchImport::normal(ambiguous_tracker.data));
                        }
                    }

                    // Defer the actual binding of this import until after we generate
                    // namespace export code for all files. This has to be done for all
                    // import-to-export matches, not just the initial import to the final
                    // export, since all imports and re-exports must be merged together
                    // for correctness.
                    result = MatchImport::normal(next_tracker);

                    // Depend on the statement(s) that declared this import symbol in the
                    // original file
                    re_exports.extend(self.dependency_on_declaration(tracker));

                    // If this is a re-export of another import, continue for another
                    // iteration of the loop to resolve that import as well
                    let next_id = next_tracker.source_index.get();
                    if self.ast.items_named_imports()[next_id as usize]
                        .contains(&next_tracker.import_ref)
                    {
                        tracker = next_tracker;
                        continue 'loop_;
                    }

                    if default_alias_of.is_valid() {
                        if default_alias_checkpoint.is_none() {
                            default_alias_checkpoint =
                                Some((result.clone(), re_exports.len(), ambiguous_results.len()));
                        }
                        tracker = ImportTracker {
                            source_index: next_tracker.source_index,
                            import_ref: default_alias_of,
                            name_loc: next_tracker.name_loc,
                        };
                        continue 'loop_;
                    }
                }
            }

            break 'loop_;
        }

        // Spec `defer`: restore cycle_detector to its entry length now that the
        // loop is done. All remaining exit paths are below this point.
        self.cycle_detector.truncate(cycle_detector_top);

        if let Some((default_result, re_exports_len, ambiguous_len)) = default_alias_checkpoint
            && !(result.kind == MatchImportKind::Normal
                && self.is_esm_namespace_ref(result.source_index, result.r#ref))
        {
            result = default_result;
            re_exports.truncate(re_exports_len);
            ambiguous_results.truncate(ambiguous_len);
        }

        // If there is a potential ambiguity, all results must be the same
        for ambig in &ambiguous_results {
            if *ambig != result && !self.bundle.bind_the_same_source(ambig.r#ref, result.r#ref) {
                if result.kind == ambig.kind
                    && ambig.kind == MatchImportKind::Normal
                    && ambig.name_loc.start != 0
                    && result.name_loc.start != 0
                {
                    return MatchImport {
                        kind: MatchImportKind::Ambiguous,
                        source_index: result.source_index,
                        name_loc: result.name_loc,
                        other_source_index: ambig.source_index,
                        other_name_loc: ambig.name_loc,
                        ..Default::default()
                    };
                }

                return MatchImport {
                    kind: MatchImportKind::Ambiguous,
                    ..Default::default()
                };
            }
        }

        result
    }

    /// Records a `Normal`/`NormalAndNamespace` match for `import_ref`.
    fn bind_matched_import(
        &mut self,
        imports_to_bind: &mut crate::RefImportData,
        import_ref: Ref,
        result: &MatchImport,
        re_exports: bun_alloc::AstVec<Dependency>,
    ) {
        imports_to_bind.put(import_ref, result.import_data(re_exports));
        if result.kind == MatchImportKind::NormalAndNamespace {
            self.set_namespace_alias(import_ref, result.namespace_alias());
        }
    }

    /// Whether `names`, one inside the other, lead to no value from the namespace of `source_index`.
    #[cold]
    fn namespace_lacks<'n>(
        &mut self,
        mut source_index: crate::IndexInt,
        names: impl Iterator<Item = &'n [u8]>,
    ) -> bool {
        for name in names {
            let id = source_index as usize;
            let Some(mut export) = self.resolved_exports[id].get(name).map(|it| it.data) else {
                let exports_kind = self.ast.items_exports_kind();
                let re_exports_at_runtime = self.ast.items_export_star_import_records()[id]
                    .iter()
                    .any(|&index| {
                        let other = self.ast.items_import_records()[id].as_slice()[index as usize]
                            .source_index;
                        exports_kind
                            .get(other.get() as usize)
                            .is_none_or(|it| it.is_dynamic())
                    });
                return !re_exports_at_runtime
                    && !self.ast.items_flags()[id].contains(AstFlags::COMMONJS_LIFTED_TO_ESM);
            };

            if self.ast.items_named_imports()[export.source_index.get() as usize]
                .contains(&export.import_ref)
            {
                self.cycle_detector.clear();
                let result = self.match_import_with_export(export, &mut bun_alloc::AstAlloc::vec());
                if result.kind != MatchImportKind::Normal {
                    // "export { Type } from './types'"
                    return result.kind == MatchImportKind::ProbablyTypescriptType;
                }
                export.source_index = crate::Index::init(result.source_index);
                export.import_ref = result.r#ref;
            }
            source_index = export.source_index.get();
            if !self.is_esm_namespace_ref(source_index, export.import_ref) {
                break;
            }
        }
        false
    }

    /// The accesses for `bind_import_property_accesses`, and which of them have to stay as written.
    fn resolve_import_property_accesses(
        &mut self,
        source_index: crate::IndexInt,
        imports_to_bind: &crate::RefImportData,
        member_resolutions: &mut ImportMemberResolutions,
        types: &mut Vec<TypeAccess>,
        ignored_log: &'m Log,
    ) -> (Vec<PropertyAccess>, Vec<(Ref, bun_ast::StoreStr)>) {
        if self.output_format == Format::InternalBakeDev {
            return Default::default();
        }

        // Decorator metadata would only repeat what the file with a bad re-export reports.
        let log = core::mem::replace(&mut self.log, ignored_log);

        let id = source_index as usize;
        let mut accesses: Vec<PropertyAccess> = Vec::new();
        for (part_index, part) in self.ast.items_parts()[id].as_slice().iter().enumerate() {
            let Some(uses) = part.import_symbol_property_uses.as_ref() else {
                continue;
            };
            for (base, properties) in uses.keys().iter().zip(uses.values()) {
                let Some(import_data) = imports_to_bind.get(base) else {
                    continue;
                };
                let target = import_data.data;
                let target_source = target.source_index.get();
                if !self.is_esm_namespace_ref(target_source, target.import_ref) {
                    continue;
                }
                let resolved_exports = &self.resolved_exports[target_source as usize];
                for (key, prop_use) in properties.iter() {
                    if let Some(names) = bun_ast::dotted_type::names(key)
                        && self.namespace_lacks(target_source, names)
                    {
                        types.push(TypeAccess {
                            part_index,
                            base: *base,
                            key: Box::from(&**key),
                        });
                        continue;
                    }
                    let name_in_metadata = bun_ast::dotted_type::first_name(key);
                    let name = name_in_metadata.unwrap_or(key);

                    // Missing, or only reachable through `export *` from CommonJS: stays an access.
                    let name = if let Some(index) = resolved_exports.get_index(name) {
                        bun_ast::StoreStr::new(&resolved_exports.keys()[index])
                    } else if name == b"default"
                        && self.ast.items_flags()[target_source as usize]
                            .contains(AstFlags::COMMONJS_LIFTED_TO_ESM)
                        && !LinkerContext::lifted_default_import_needs_wrapper(
                            self.ast.items_module_type()[id],
                            &self.ast.items_named_exports()[target_source as usize],
                        )
                    {
                        // `default` of a lifted CommonJS module is the namespace itself.
                        let name = bun_ast::StoreStr::new(b"default");
                        member_resolutions
                            .entry((target_source, name))
                            .or_insert_with(|| {
                                Some(ImportMemberResolution {
                                    source_index: target_source,
                                    r#ref: target.import_ref,
                                    re_exports: Vec::new(),
                                })
                            });
                        name
                    } else {
                        continue;
                    };
                    accesses.push(PropertyAccess {
                        part_index,
                        base: *base,
                        target_source,
                        name,
                        count: prop_use.count_estimate,
                        is_call_target: prop_use.is_call_target,
                        is_in_metadata: name_in_metadata.is_some(),
                    });
                }
            }
        }

        for access in &accesses {
            let key = (access.target_source, access.name);
            if member_resolutions.contains_key(&key) {
                continue;
            }
            self.log = match access.is_in_metadata {
                true => ignored_log,
                false => log,
            };
            self.cycle_detector.clear();
            let mut re_exports: bun_alloc::AstVec<Dependency> = bun_alloc::AstAlloc::vec();
            let result = self.match_import_with_export_inner(
                ImportTracker {
                    source_index: crate::Index::init(access.target_source),
                    ..Default::default()
                },
                Some(key),
                &mut re_exports,
            );
            let resolved = match result.kind {
                MatchImportKind::Normal | MatchImportKind::NormalAndNamespace => {
                    Some(ImportMemberResolution {
                        source_index: result.source_index,
                        r#ref: result.r#ref,
                        re_exports: re_exports.to_vec(),
                    })
                }
                _ => None,
            };
            member_resolutions.insert(key, resolved);
        }
        self.log = log;

        // The printer substitutes every `X.name` of the file, so one call that needs `X` as `this` keeps them all.
        let mut keeps_this: Vec<(Ref, bun_ast::StoreStr)> = Vec::new();
        for access in &accesses {
            if access.is_call_target
                && let Some(resolved) = member_resolutions
                    .get(&(access.target_source, access.name))
                    .unwrap()
                && self.method_call_needs_this(resolved.source_index, resolved.r#ref)
            {
                keeps_this.push((access.base, access.name));
            }
        }

        (accesses, keeps_this)
    }
}

/// Is `ref_` the `exports` object, so the namespace, of ES module `source_index`?
fn is_esm_namespace_ref(
    ast: &MultiArrayList<JSAst<'_>>,
    meta_flags: &[crate::js_meta::Flags],
    source_index: crate::IndexInt,
    ref_: Ref,
) -> bool {
    let id = source_index as usize;
    id < ast.len()
        && ref_ == ast.items_exports_ref()[id]
        && matches!(
            ast.items_exports_kind()[id],
            ExportsKind::Esm
                | ExportsKind::EsmWithDynamicFallback
                | ExportsKind::EsmWithDynamicFallbackFromCjs
        )
        && meta_flags[id].wrap != WrapKind::Cjs
}

impl<'l, 'a> LinkerContext<'l, 'a> {
    /// The default import of a lifted module that sets `__esModule` and exports
    /// `default` depends on the flag's run-time value, unless the importer is an
    /// ES module by type (Node ignores the flag).
    pub(crate) fn lifted_default_import_needs_wrapper(
        importer_module_type: crate::options::ModuleType,
        exports: &crate::bundled_ast::NamedExports,
    ) -> bool {
        importer_module_type != crate::options::ModuleType::Esm
            && exports.contains(b"__esModule")
            && exports.contains(b"default")
    }

    /// `const { a } = ns` where `ns` is an import namespace. The parser
    /// keeps such a part because a pattern over an arbitrary object can run
    /// getters, but the linker knows `ns` is a module namespace, so every
    /// key reads like `ns.a` and is side-effect free. True when each
    /// declaration destructures plain string keys into identifiers (no
    /// computed key, no rest, no default, no nested pattern) out of an
    /// import namespace.
    fn part_is_removable_namespace_destructuring(
        &self,
        source_index: crate::IndexInt,
        part: &Part,
    ) -> bool {
        // With a direct eval() in the file, the parser pins every
        // symbol-declaring part: eval'd code can reference the bindings.
        if self.graph.ast.items_module_scope()[source_index as usize].contains_direct_eval {
            return false;
        }
        let stmts = part.stmts.slice();
        if stmts.is_empty() {
            return false;
        }
        stmts.iter().all(|stmt| {
            let bun_ast::StmtData::SLocal(local) = &stmt.data else {
                return false;
            };
            if matches!(
                local.kind,
                bun_ast::s::Kind::KUsing | bun_ast::s::Kind::KAwaitUsing
            ) {
                return false;
            }
            local.decls.slice().iter().all(|decl| {
                let bun_ast::b::B::BObject(pattern) = decl.binding.data else {
                    return false;
                };
                let Some(value) = &decl.value else {
                    return false;
                };
                if !self.value_is_import_namespace(source_index, value) {
                    return false;
                }
                pattern.properties().iter().all(|property| {
                    !property.flags.contains(bun_ast::flags::Property::IsSpread)
                        && !property
                            .flags
                            .contains(bun_ast::flags::Property::IsComputed)
                        && property.default_value.is_none()
                        && matches!(property.key.data, bun_ast::ExprData::EString(_))
                        && matches!(property.value.data, bun_ast::b::B::BIdentifier(_))
                })
            })
        })
    }

    /// Does `value` evaluate to a module namespace: a star import's binding,
    /// an import that resolved to another module's namespace (`export * as`),
    /// or a `require()` that `unwrap_commonjs_to_esm` turned into an import?
    fn value_is_import_namespace(&self, source_index: crate::IndexInt, value: &Expr) -> bool {
        let id = source_index as usize;
        let ref_ = match &value.data {
            bun_ast::ExprData::EIdentifier(identifier) => identifier.ref_,
            // A named import that holds a namespace (`export * as`) prints as
            // an import identifier.
            bun_ast::ExprData::EImportIdentifier(identifier) => identifier.ref_,
            bun_ast::ExprData::ERequireString(require) => {
                return require.unwrapped_id.get().is_some();
            }
            _ => return false,
        };
        // A require() lifted into an import binds an ordinary local, so user
        // code can rebind it to an object with getters. Only a binding that
        // is never assigned still holds the namespace. A `var` can also be
        // re-initialized by a duplicate declaration or a `for (var ns of ..)`
        // head, which the parser does not record as an assignment, so a
        // hoisted symbol is never trusted.
        match self.graph.symbols.get_const(ref_) {
            Some(symbol)
                if !symbol.has_been_assigned_to()
                    && !matches!(
                        symbol.kind,
                        bun_ast::symbol::Kind::Hoisted | bun_ast::symbol::Kind::HoistedFunction
                    ) => {}
            _ => return false,
        }
        if let Some(named_import) = self.graph.ast.items_named_imports()[id].get(&ref_) {
            if named_import.alias_is_star {
                return true;
            }
        }
        if let Some(import_data) = self.graph.meta.items_imports_to_bind()[id].get(&ref_) {
            let target = import_data.data;
            return is_esm_namespace_ref(
                &self.graph.ast,
                self.graph.meta.items_flags(),
                target.source_index.get(),
                target.import_ref,
            );
        }
        false
    }

    /// The chunk of a lifted CommonJS module, or of an `import()`ed file with exports of one, exports its namespace object as `default`.
    pub(crate) fn chunk_default_export_is_namespace(
        meta_flags: crate::js_meta::Flags,
        ast_flags: AstFlags,
    ) -> bool {
        meta_flags.default_export_is_namespace
            || (meta_flags.needs_synthetic_default_export
                && meta_flags.wrap != WrapKind::Cjs
                && ast_flags.contains(AstFlags::COMMONJS_LIFTED_TO_ESM))
    }

    /// Matches, in parallel, what can be matched in any order. Returns one result for each of `files`.
    pub(crate) fn match_imports_early(&mut self, files: &[Index]) -> Vec<EarlyMatches> {
        let column = self.graph.meta.items_imports_to_bind_mut();
        let mut rows: Vec<_> = (files.iter())
            .map(|file| {
                (
                    file.get(),
                    core::mem::take(&mut column[file.get() as usize]),
                )
            })
            .collect();
        let c = &*self;
        let batches = c.map_batches(rows.chunks_mut(c.batch_len(files.len())), |rows, _| {
            let meta = &c.graph.meta;
            let matcher = ImportMatcher {
                bundle: c.bundle,
                ast: &c.graph.ast,
                meta_flags: meta.items_flags(),
                resolved_exports: meta.items_resolved_exports(),
                resolved_export_star: meta.items_resolved_export_star(),
                top_level_symbol_to_parts_overlay: meta.items_top_level_symbol_to_parts_overlay(),
                entry_point_kinds: c.graph.files.items_entry_point_kind(),
                code_splitting: c.graph.code_splitting,
                output_format: c.options.output_format,
                symbols: &c.graph.symbols,
                cycle_detector: &mut Vec::new(),
                log: &Log::init(),
            };
            (rows.iter_mut())
                .map(|(file, row)| matcher.match_leading_plain_imports(*file, row))
                .collect::<Vec<_>>()
        });
        for (file, row) in rows {
            self.graph.meta.items_imports_to_bind_mut()[file as usize] = row;
        }
        batches.into_iter().flatten().collect()
    }

    /// Resolves the named imports of one file that `early` left to their matching exports,
    /// recording the bindings in its `imports_to_bind`.
    pub(crate) fn match_imports_with_exports_for_file(
        &mut self,
        log: &Log,
        cycle_detector: &mut Vec<ImportTracker>,
        source_index: crate::IndexInt,
        early: EarlyMatches,
        member_resolutions: &mut ImportMemberResolutions,
    ) {
        let meta = self.graph.meta.split_mut();
        let imports_to_bind = &mut meta.imports_to_bind[source_index as usize];
        let mut matcher = ImportMatcher {
            bundle: self.bundle,
            ast: &self.graph.ast,
            meta_flags: meta.flags,
            resolved_exports: meta.resolved_exports,
            resolved_export_star: meta.resolved_export_star,
            top_level_symbol_to_parts_overlay: meta.top_level_symbol_to_parts_overlay,
            entry_point_kinds: self.graph.files.items_entry_point_kind(),
            code_splitting: self.graph.code_splitting,
            output_format: self.options.output_format,
            symbols: &mut self.graph.symbols,
            cycle_detector,
            log,
        };

        for (import_ref, alias) in early.namespace_aliases {
            matcher.set_namespace_alias(import_ref, alias);
        }
        if early.unmatched.is_empty() && !early.binds_namespace {
            return;
        }

        let named_imports = &matcher.ast.items_named_imports()[source_index as usize];
        let (keys, values) = (named_imports.keys(), named_imports.values());

        // Items of `ns.name()` left unbound, each with its `ns`.
        let mut method_call_items: HashMap<Ref, Ref> = HashMap::default();
        for &i in &early.unmatched {
            let i = i as usize;
            let (import_ref, named_import) = (keys[i], &values[i]);

            // Not matched at all: matching marks a name it can't find `Missing`,
            // which prints `undefined` where the read should stay `ns.a`.
            let is_call_item =
                matcher.is_call_record(source_index, named_import.import_record_index);
            if is_call_item
                && !matcher.call_record_binds(source_index, named_import.import_record_index)
            {
                continue;
            }

            // Re-use memory for the cycle detector
            matcher.cycle_detector.clear();

            let mut re_exports: bun_alloc::AstVec<Dependency> = bun_alloc::AstAlloc::vec();
            let result = matcher.match_import_with_export(
                ImportTracker {
                    source_index: crate::Index::init(source_index),
                    import_ref,
                    ..Default::default()
                },
                &mut re_exports,
            );

            if is_call_item
                && !matcher.binds_call_item(source_index, import_ref, named_import, &result)
            {
                continue;
            }

            match result.kind {
                MatchImportKind::Normal
                    if matcher.method_call_item_needs_this(import_ref, named_import, &result) =>
                {
                    method_call_items.insert(import_ref, named_import.namespace_ref);
                }
                MatchImportKind::Normal | MatchImportKind::NormalAndNamespace => {
                    matcher.bind_matched_import(imports_to_bind, import_ref, &result, re_exports);
                }
                MatchImportKind::Namespace => {
                    matcher.set_namespace_alias(import_ref, result.namespace_alias());
                }
                MatchImportKind::Cycle => {
                    let source = matcher.get_source(source_index);
                    let r = lex::range_of_identifier(source, named_import.alias_loc);
                    // SAFETY: arena `*const [u8]` valid for the link pass.
                    let alias = named_import
                        .alias
                        .expect("infallible: alias present")
                        .slice();
                    matcher.log.add_range_error_fmt(
                        Some(source),
                        r,
                        format_args!(
                            "Detected cycle while resolving import \"{}\"",
                            bstr::BStr::new(alias),
                        ),
                    );
                }
                MatchImportKind::ProbablyTypescriptType => {
                    let symbol = matcher.symbol_mut(import_ref);
                    if symbol.import_item_status == ImportItemStatus::MaybeType {
                        symbol.import_item_status = ImportItemStatus::Missing;
                    }
                    meta.probably_typescript_type[source_index as usize].put(import_ref, ());
                }
                MatchImportKind::Ambiguous => {
                    let source = matcher.get_source(source_index);
                    let r = lex::range_of_identifier(source, named_import.alias_loc);

                    // TODO: log locations of the ambiguous exports

                    let symbol = matcher.symbol_mut(import_ref);
                    // SAFETY: arena `*const [u8]` valid for the link pass.
                    let alias = named_import
                        .alias
                        .expect("infallible: alias present")
                        .slice();
                    if symbol.import_item_status == ImportItemStatus::Generated {
                        symbol.import_item_status = ImportItemStatus::Missing;
                        matcher.log.add_range_warning_fmt(
                            Some(source), r,
                            format_args!(
                                "Import \"{}\" will always be undefined because there are multiple matching exports",
                                bstr::BStr::new(alias),
                            ),
                        );
                    } else {
                        matcher.log.add_range_error_fmt(
                            Some(source),
                            r,
                            format_args!(
                                "Ambiguous import \"{}\" has multiple matching exports",
                                bstr::BStr::new(alias),
                            ),
                        );
                    }
                }
                MatchImportKind::Ignore => {}
            }
        }

        let (mut types, ignored_log) = (Vec::new(), Log::init());
        let (accesses, keeps_this) = matcher.resolve_import_property_accesses(
            source_index,
            imports_to_bind,
            member_resolutions,
            &mut types,
            &ignored_log,
        );

        // A type such as `z.infer` does not keep all of `z` in the bundle.
        for TypeAccess {
            part_index,
            base,
            key,
        } in types
        {
            let parts = self.graph.ast.items_parts_mut()[source_index as usize].as_mut_slice();
            if let Some(uses) = &mut parts[part_index].import_symbol_property_uses
                && let Some(properties) = uses.get_ptr_mut(&base)
            {
                let _ = properties.remove(&*key);
            }
            self.graph
                .import_member_bindings
                .entry(base)
                .or_default()
                .put(&key, Ref::NONE);
        }

        // A part that calls such an item reads its namespace.
        if !method_call_items.is_empty() {
            let mut namespace_uses: Vec<(Ref, u32)> = Vec::new();
            for part in self.graph.ast.items_parts_mut()[source_index as usize].as_mut_slice() {
                namespace_uses.clear();
                for (item, item_use) in part
                    .symbol_uses
                    .keys()
                    .iter()
                    .zip(part.symbol_uses.values())
                {
                    if item_use.count_estimate() == 0 {
                        continue;
                    }
                    if let Some(&namespace_ref) = method_call_items.get(item) {
                        namespace_uses.push((namespace_ref, item_use.count_estimate()));
                    }
                }
                for &(namespace_ref, count) in &namespace_uses {
                    part.symbol_uses
                        .entry(namespace_ref)
                        .or_default()
                        .merge(SymbolUse::unscoped(count));
                }
            }
        }

        self.bind_import_property_accesses(
            source_index,
            &accesses,
            &keeps_this,
            member_resolutions,
        );
    }

    /// `import X from './a'; X.foo` where `X` resolved to the namespace of an
    /// ES module (`export * as X`, `import * as X; export { X }`,
    /// `export default X`, `export * as default from '.'`): bind `X.foo` to
    /// that module's export `foo` as if it had been a named import, so the
    /// namespace object need not be materialized and unused exports still
    /// tree-shake. The parser recorded these accesses per part in
    /// `import_symbol_property_uses`; `do_step5` moves their use counts from
    /// `X` to the new symbol and the printer substitutes it at the `E::Dot`.
    fn bind_import_property_accesses(
        &mut self,
        source_index: crate::IndexInt,
        accesses: &[PropertyAccess],
        keeps_this: &[(Ref, bun_ast::StoreStr)],
        member_resolutions: &ImportMemberResolutions,
    ) {
        let id = source_index as usize;
        let ast = self.graph.ast.split_mut();
        let meta = self.graph.meta.split_mut();
        let imports_to_bind = &mut meta.imports_to_bind[id];
        let dependency_on = |source_index, ref_| {
            let declaring_parts = top_level_symbol_to_parts(
                meta.top_level_symbol_to_parts_overlay,
                ast.top_level_symbols_to_parts,
                source_index,
                ref_,
            );
            Dependency::on_symbol(source_index, ref_, declaring_parts)
        };

        let mut dependencies: Vec<Dependency> = Vec::new();
        let mut bound_bases: Vec<Ref> = Vec::new();
        for part_accesses in accesses.chunk_by(|a, b| a.part_index == b.part_index) {
            let part_index = part_accesses[0].part_index;
            dependencies.clear();
            bound_bases.clear();
            for access in part_accesses {
                let (base, name, count) = (access.base, access.name, access.count);
                if keeps_this.contains(&(base, name)) {
                    continue;
                }
                let Some(resolved) = member_resolutions
                    .get(&(access.target_source, name))
                    .unwrap()
                else {
                    continue;
                };

                if !bound_bases.contains(&base) {
                    // First bound member of `base` in this part: depend on this
                    // file's import statement for `base` and on the re-exports
                    // walked to resolve `base` itself, once.
                    bound_bases.push(base);
                    dependencies
                        .extend_from_slice(imports_to_bind.get(&base).unwrap().re_exports.slice());
                    dependencies.extend(dependency_on(source_index, base));
                }
                // `name` points into `resolved_exports` keys, which outlive printing.
                self.graph
                    .import_member_bindings
                    .entry(base)
                    .or_default()
                    .put_static_key(name.slice(), resolved.r#ref);

                // From here on this is an ordinary use of the target's symbol by this
                // part: move the use count over, record it as an import of this file
                // so code splitting sees it, and depend on what a named import would
                // — the parts declaring it, the re-exports walked to reach it, and
                // this file's own import statement for `base`.
                {
                    let part = &mut ast.parts[id].as_mut_slice()[part_index];
                    let uses = part.import_symbol_property_uses.as_mut().unwrap();
                    let _ = uses.get_ptr_mut(&base).unwrap().remove(name.slice());
                    part.symbol_uses
                        .entry(resolved.r#ref)
                        .or_default()
                        .merge(SymbolUse::unscoped(count));
                }
                if resolved.source_index != source_index
                    && !imports_to_bind.contains(&resolved.r#ref)
                {
                    imports_to_bind.put(
                        resolved.r#ref,
                        crate::ImportData {
                            data: ImportTracker {
                                source_index: crate::Index::init(resolved.source_index),
                                import_ref: resolved.r#ref,
                                ..Default::default()
                            },
                            ..Default::default()
                        },
                    );
                }
                dependencies.extend(dependency_on(resolved.source_index, resolved.r#ref));
                dependencies.extend_from_slice(&resolved.re_exports);
            }
            if part_accesses.iter().any(|it| it.is_in_metadata)
                && let Some(uses) =
                    &mut ast.parts[id].as_mut_slice()[part_index].import_symbol_property_uses
            {
                for base in &bound_bases {
                    if let Some(properties) = uses.get_ptr_mut(base)
                        && let Some(bound) = self.graph.import_member_bindings.get(base)
                    {
                        properties.retain(|key, _| {
                            bun_ast::dotted_type::first_name(key)
                                .is_none_or(|name| !bound.contains_key(name))
                        });
                    }
                }
            }
            if !dependencies.is_empty() {
                let part = &mut ast.parts[id].as_mut_slice()[part_index];
                for &dependency in &dependencies {
                    part.dependencies.push(dependency);
                }
            }
        }
    }

    /// Thin inherent-method shim so callers can write
    /// `this.generate_code_for_lazy_export(id)`. The full body —
    /// including the CSS-modules `composes`/`local_scope` Visitor — lives in
    /// `linker_context/generateCodeForLazyExport.rs`.
    #[inline]
    pub(crate) fn generate_code_for_lazy_export(
        &mut self,
        log: &Log,
        source_index: crate::IndexInt,
    ) -> Result<(), AllocError> {
        crate::linker_context::generate_code_for_lazy_export::generate_code_for_lazy_export(
            self,
            log,
            source_index,
        )
    }

    /// Synthesizes a named export symbol in a file (creating a new part for
    /// it) and returns the symbol's `Ref` and the part index.
    pub(crate) fn generate_named_export_in_file(
        &mut self,
        source_index: crate::IndexInt,
        module_ref: Ref,
        name: &'a [u8],
        alias: &[u8],
    ) -> Result<(Ref, u32), AllocError> {
        let r#ref =
            self.graph
                .generate_new_symbol(source_index, bun_ast::symbol::Kind::Other, name);
        let part_index = self.graph.add_part_to_file(
            source_index,
            Part {
                declared_symbols: DeclaredSymbolList::from_slice(&[DeclaredSymbol {
                    ref_: r#ref,
                    is_top_level: true,
                }])?,
                can_be_removed_if_unused: true,
                ..Default::default()
            },
        );

        self.graph.generate_symbol_import_and_use(
            source_index,
            part_index,
            module_ref,
            1,
            crate::Index::init(source_index),
        );

        let resolved_exports =
            &mut self.graph.meta.items_resolved_exports_mut()[source_index as usize];
        resolved_exports.put(
            alias,
            crate::ExportData {
                data: ImportTracker {
                    source_index: crate::Index::init(source_index),
                    import_ref: r#ref,
                    ..Default::default()
                },
                ..Default::default()
            },
        );
        Ok((r#ref, part_index))
    }

    pub(crate) fn break_output_into_pieces<'r>(
        &self,
        mut j: StringJoiner<'r>,
        count: u32,
    ) -> crate::chunk::IntermediateOutput<'r> {
        let _trace = bun::perf::trace("Bundler.breakOutputIntoPieces");

        type OutputPiece = crate::chunk::OutputPiece;

        if !j.contains(self.unique_key_prefix) {
            // There are like several cases that prohibit this from being checked more trivially, example:
            // 1. dynamic imports
            // 2. require()
            // 3. require.resolve()
            // 4. externals
            return crate::chunk::IntermediateOutput::Joiner(j);
        }

        let mut pieces: Vec<OutputPiece> = Vec::new();
        let complete_output: Box<[u8]> = j.done();
        let mut output: &[u8] = &complete_output;

        let prefix = self.unique_key_prefix;

        'outer: loop {
            // Scan for the next piece boundary
            let Some(boundary) = strings::index_of(output, prefix) else {
                break;
            };

            // Try to parse the piece boundary
            let start = boundary + prefix.len();
            if start + 9 > output.len() {
                // Not enough bytes to parse the piece index
                break;
            }

            let Some(kind) = crate::chunk::QueryKind::from_letter(output[start]) else {
                if cfg!(debug_assertions) {
                    bun_core::debug_warn!("Invalid output piece boundary");
                }
                break;
            };

            let mut index: usize = 0;
            // SAFETY: bounds checked above (start + 9 <= output.len())
            let digits: [u8; 8] = output[start + 1..start + 9]
                .try_into()
                .expect("infallible: size matches");
            for char in digits {
                if char < b'0' || char > b'9' {
                    if cfg!(debug_assertions) {
                        bun_core::debug_warn!("Invalid output piece boundary");
                    }
                    break 'outer;
                }

                index = (index * 10) + ((char as usize) - (b'0' as usize));
            }

            // Validate the boundary
            match kind {
                crate::chunk::QueryKind::Asset
                | crate::chunk::QueryKind::ModuleSource
                | crate::chunk::QueryKind::Scb => {
                    if index >= self.graph.files.len() {
                        if cfg!(debug_assertions) {
                            bun_core::debug_warn!("Invalid output piece boundary");
                        }
                        break;
                    }
                }
                crate::chunk::QueryKind::Chunk | crate::chunk::QueryKind::ChunkId => {
                    if index >= count as usize {
                        if cfg!(debug_assertions) {
                            bun_core::debug_warn!("Invalid output piece boundary");
                        }
                        break;
                    }
                }
                crate::chunk::QueryKind::HtmlImport => {
                    if index >= self.parse_graph().html_imports.len() as usize {
                        if cfg!(debug_assertions) {
                            bun_core::debug_warn!("Invalid output piece boundary");
                        }
                        break;
                    }
                }
                _ => unreachable!(),
            }

            let offset = complete_output.len() - output.len();
            pieces.push(OutputPiece {
                range: offset..offset + boundary,
                query: crate::chunk::Query::new(u32::try_from(index).expect("int cast"), kind),
            });
            output = &output[boundary + prefix.len() + 9..];
        }

        pieces.push(OutputPiece {
            range: complete_output.len() - output.len()..complete_output.len(),
            query: crate::chunk::Query::NONE,
        });

        crate::chunk::IntermediateOutput::Pieces(crate::chunk::OutputPieces::new(
            pieces,
            complete_output,
        ))
    }
}

// PartialEq for MatchImport (used by match_import_with_export)
impl PartialEq for MatchImport {
    fn eq(&self, other: &Self) -> bool {
        // Note: intentionally compares the raw fat pointer
        // (address + length metadata), not contents.
        std::ptr::eq(self.alias.as_raw(), other.alias.as_raw())
            && self.kind == other.kind
            && self.namespace_ref == other.namespace_ref
            && self.source_index == other.source_index
            && self.name_loc == other.name_loc
            && self.other_source_index == other.other_source_index
            && self.other_name_loc == other.other_name_loc
            && self.r#ref == other.r#ref
    }
}

// ──────────────────────────────────────────────────────────────────────────
// StmtList
// ──────────────────────────────────────────────────────────────────────────

pub struct StmtList {
    // Temporary scratch buffers: plain `Vec`s on the global allocator
    // (cleared/reused per chunk, freed by Drop).
    pub(crate) inside_wrapper_prefix: InsideWrapperPrefix,
    pub(crate) outside_wrapper_prefix: Vec<Stmt>,
    pub(crate) inside_wrapper_suffix: Vec<Stmt>,
    pub(crate) all_stmts: Vec<Stmt>,
}

pub struct InsideWrapperPrefix {
    pub(crate) stmts: Vec<Stmt>,
    pub(crate) sync_dependencies_end: usize,
    // if true it will exist at `sync_dependencies_end`
    pub(crate) has_async_dependency: bool,
}

impl InsideWrapperPrefix {
    fn init() -> Self {
        Self {
            stmts: Vec::new(),
            sync_dependencies_end: 0,
            has_async_dependency: false,
        }
    }

    // deinit → Drop (Vec frees automatically); reset is explicit

    pub(crate) fn reset(&mut self) {
        self.stmts.clear();
        self.sync_dependencies_end = 0;
        self.has_async_dependency = false;
    }
}

impl InsideWrapperPrefix {
    /// A directive stays ahead of the dependency calls inserted at `sync_dependencies_end`.
    pub(crate) fn append_directive(&mut self, stmt: Stmt) {
        debug_assert!(self.stmts.len() == self.sync_dependencies_end && !self.has_async_dependency);
        self.stmts.push(stmt);
        self.sync_dependencies_end += 1;
    }

    pub(crate) fn append_non_dependency(&mut self, stmt: Stmt) {
        self.append_non_dependency_slice(&[stmt])
    }

    pub(crate) fn append_non_dependency_slice(&mut self, stmts: &[Stmt]) {
        self.stmts.extend_from_slice(stmts);
        // Up to the first async dependency, everything runs in the order of the imports
        if !self.has_async_dependency {
            self.sync_dependencies_end = self.stmts.len();
        }
    }

    fn append_sync_dependency(&mut self, call_expr: Expr) {
        self.stmts.insert(
            self.sync_dependencies_end,
            Stmt::alloc(
                S::SExpr {
                    value: call_expr,
                    ..Default::default()
                },
                call_expr.loc,
            ),
        );
        self.sync_dependencies_end += 1;
    }

    /// Behind the statements that are there already. What only starts beside an async dependency stands in its list.
    ///
    /// `starts_beside`: the dependency waits for this module. Behind an `await`, they would wait for each other.
    pub(crate) fn append_dependency_in_order(
        &mut self,
        call_expr: Expr,
        is_async: bool,
        starts_beside: impl FnOnce() -> bool,
        promise_all_ref: Ref,
    ) {
        let dependencies = self.sync_dependencies_end + usize::from(self.has_async_dependency);
        if self.stmts.len() == dependencies || is_async && starts_beside() {
            return if is_async || self.has_async_dependency {
                self.append_to_awaited(call_expr, is_async, promise_all_ref)
            } else {
                self.append_sync_dependency(call_expr)
            };
        }
        let loc = call_expr.loc;
        let value = if is_async {
            Expr::init(E::Await { value: call_expr }, loc)
        } else {
            call_expr
        };
        self.append_non_dependency(Stmt::alloc(
            S::SExpr {
                value,
                ..Default::default()
            },
            loc,
        ))
    }

    /// `init_foo()` can throw if it isn't async. `__promiseAll([init_bar(), init_foo])` then still handles the promise of
    /// `init_bar()`. What stands behind `init_foo` has to be called after it.
    fn called_by_promise_all(call_expr: Expr) -> Expr {
        let call = call_expr.data.e_call();
        call.expect("infallible: variant checked").target
    }

    fn append_async_dependency(&mut self, call_expr: Expr, promise_all_ref: Ref) {
        self.append_to_awaited(call_expr, true, promise_all_ref)
    }

    fn append_to_awaited(&mut self, mut call_expr: Expr, is_async: bool, promise_all_ref: Ref) {
        if !self.has_async_dependency {
            self.has_async_dependency = true;
            self.stmts.insert(
                self.sync_dependencies_end,
                Stmt::alloc(
                    S::SExpr {
                        value: Expr::init(E::Await { value: call_expr }, Loc::EMPTY),
                        ..Default::default()
                    },
                    Loc::EMPTY,
                ),
            );
            return;
        }

        // Note: deep AST mutation chain — `s_expr_mut`/`e_await_mut`/
        // `e_call_mut`/`e_array_mut` return `Option`; `.unwrap()` panics on
        // shape mismatch.
        let mut first_dep_call_expr = self.stmts[self.sync_dependencies_end]
            .data
            .s_expr_mut()
            .unwrap()
            .value
            .data
            .e_await_mut()
            .expect("infallible: variant checked")
            .value;
        let call = first_dep_call_expr
            .data
            .e_call_mut()
            .expect("infallible: variant checked");

        if call
            .target
            .data
            .e_identifier()
            .expect("infallible: variant checked")
            .ref_
            .eql(promise_all_ref)
        {
            // `await __promiseAll` already in place, append to the array argument
            let array = call.args.mut_(0).data.e_array_mut();
            let items = &mut array.expect("infallible: variant checked").items;
            if !is_async || items.last().is_some_and(|it| it.data.e_call().is_none()) {
                call_expr = Self::called_by_promise_all(call_expr);
            }
            items.push(call_expr);
        } else {
            // convert single `await init_` to `await __promiseAll([init_1(), init_2()])`
            if !is_async {
                call_expr = Self::called_by_promise_all(call_expr);
            }

            let promise_all = Expr::init(
                E::Identifier {
                    ref_: promise_all_ref,
                    ..Default::default()
                },
                Loc::EMPTY,
            );

            let mut items = bun_ast::ExprNodeList::init_capacity(2);
            items.append_slice_assume_capacity(&[first_dep_call_expr, call_expr]);

            let mut args = bun_ast::ExprNodeList::init_capacity(1);
            args.append_assume_capacity(Expr::init(
                E::Array {
                    items,
                    ..Default::default()
                },
                Loc::EMPTY,
            ));

            let promise_all_call = Expr::init(
                E::Call {
                    target: promise_all,
                    args,
                    ..Default::default()
                },
                Loc::EMPTY,
            );

            // replace the `await init_` expr with `await __promiseAll`
            self.stmts[self.sync_dependencies_end] = Stmt::alloc(
                S::SExpr {
                    value: Expr::init(
                        E::Await {
                            value: promise_all_call,
                        },
                        Loc::EMPTY,
                    ),
                    ..Default::default()
                },
                Loc::EMPTY,
            );
        }
    }
}

impl StmtList {
    pub(crate) fn reset(&mut self) {
        self.inside_wrapper_prefix.reset();
        self.outside_wrapper_prefix.clear();
        self.inside_wrapper_suffix.clear();
        self.all_stmts.clear();
    }

    // deinit → Drop (Vec fields free automatically)

    pub(crate) fn init() -> Self {
        Self {
            inside_wrapper_prefix: InsideWrapperPrefix::init(),
            outside_wrapper_prefix: Vec::new(),
            inside_wrapper_suffix: Vec::new(),
            all_stmts: Vec::new(),
        }
    }

    pub(crate) fn append_slice(&mut self, list: StmtListWhich, stmts: &[Stmt]) {
        match list {
            StmtListWhich::OutsideWrapperPrefix => {
                self.outside_wrapper_prefix.extend_from_slice(stmts)
            }
            StmtListWhich::InsideWrapperSuffix => {
                self.inside_wrapper_suffix.extend_from_slice(stmts)
            }
            StmtListWhich::AllStmts => self.all_stmts.extend_from_slice(stmts),
        }
    }

    pub(crate) fn append(&mut self, list: StmtListWhich, stmt: Stmt) {
        match list {
            StmtListWhich::OutsideWrapperPrefix => self.outside_wrapper_prefix.push(stmt),
            StmtListWhich::InsideWrapperSuffix => self.inside_wrapper_suffix.push(stmt),
            StmtListWhich::AllStmts => self.all_stmts.push(stmt),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum StmtListWhich {
    OutsideWrapperPrefix,
    InsideWrapperSuffix,
    AllStmts,
}
