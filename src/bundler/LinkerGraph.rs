use crate::bundled_ast;
use crate::mal_prelude::*;
use bun_alloc::Arena;
use bun_ast::ImportKind;
use bun_ast::base::RefTag;
use bun_ast::server_component_boundary;
use bun_ast::symbol;
use bun_ast::{DeclaredSymbol, DeclaredSymbolList, Dependency, DependencyTarget, Symbol};
use bun_collections::{ArrayHashMap, AutoBitSet, DynamicBitSet as BitSet, MultiArrayList, VecExt};
use bun_hash::FxHashSet;
use core::sync::atomic::AtomicU32;

use crate::{ImportTracker, Index, JSAst, Part, Ref, UseDirective, import_record, index, part};
// `items_<field>()` column accessors — bring the `*ListExt` traits into scope.
// Note: `BundledAstColumns` is emitted by `bun_collections::multi_array_columns!`
// on `BundledAst` in `crate::bundled_ast` (the same macro output
// `scanImportsAndExports.rs` already imports as `BundledAstField`).
bun_core::declare_scope!(LinkerGraph, visible);

pub mod entry_point {
    use bun_collections::MultiArrayList;

    #[derive(Default)]
    pub struct EntryPoint<'a> {
        pub output_path: &'a [u8],
        pub source_index: crate::IndexInt,
    }

    pub type List<'a> = MultiArrayList<EntryPoint<'a>>;

    bun_collections::multi_array_columns! {
        pub trait EntryPointColumns ['a] for EntryPoint<'a> {
            output_path: &'a [u8],
            source_index: crate::IndexInt,
        }
    }

    #[repr(u8)]
    #[derive(Clone, Copy, PartialEq, Eq, Default)]
    pub enum Kind {
        #[default]
        None,
        UserSpecified,
        DynamicImport,
    }
    impl Kind {
        #[inline]
        pub(crate) fn is_entry_point(self) -> bool {
            self != Self::None
        }
        #[inline]
        pub(crate) fn output_kind(self) -> crate::options::OutputKind {
            match self {
                Self::UserSpecified => crate::options::OutputKind::EntryPoint,
                _ => crate::options::OutputKind::Chunk,
            }
        }
    }
}

pub mod js_meta {
    use bun_alloc::{AstAlloc, AstVec};
    use bun_ast::{Dependency, Ref};
    use bun_collections::array_hash_map::StringContext;
    use bun_collections::{ArrayHashMap, AutoContext, StringArrayHashMap};

    use crate::{ImportTracker, Index, WrapKind};

    pub struct ImportData {
        pub(crate) re_exports: AstVec<Dependency>,
        pub(crate) data: ImportTracker,
    }
    impl Default for ImportData {
        fn default() -> Self {
            Self {
                re_exports: AstAlloc::vec(),
                data: ImportTracker::default(),
            }
        }
    }
    pub(crate) type ImportToBind = ImportData;

    pub struct ExportData {
        pub(crate) potentially_ambiguous_export_star_refs: AstVec<ImportData>,
        pub(crate) data: ImportTracker,
        /// The `export *` on the way to this export that calls the wrapper of its file. Nothing
        /// else keeps that statement if it is in a file without side effects.
        pub(crate) initialized_by: Option<bun_ast::Dependency>,
    }
    impl Default for ExportData {
        fn default() -> Self {
            Self {
                potentially_ambiguous_export_star_refs: AstAlloc::vec(),
                data: ImportTracker::default(),
                initialized_by: None,
            }
        }
    }
    pub(crate) type ResolvedExport = ExportData;

    pub type RefImportData = ArrayHashMap<Ref, ImportData, AutoContext, AstAlloc>;
    pub type ResolvedExports = StringArrayHashMap<ExportData, StringContext, AstAlloc>;
    pub type ProbablyTypescriptType = ArrayHashMap<Ref, (), AutoContext, AstAlloc>;
    pub type SortedAndFilteredExportAliases = AstVec<Box<[u8], AstAlloc>>;
    pub type CjsExportCopies = AstVec<Ref>;
    /// Union, per file, of the export names its importers can observe: named
    /// static imports, tracked `import()` / `require()` reads. `None` until an
    /// importer is seen; `All` once any importer can see the whole namespace
    /// (sticky). Keys borrow parser-arena strings; nothing is copied.
    #[derive(Default)]
    pub enum DynamicImportReferencedAliases {
        #[default]
        None,
        Partial(ArrayHashMap<&'static [u8], (), AutoContext, AstAlloc>),
        All,
    }
    impl DynamicImportReferencedAliases {
        pub fn merge_all(&mut self) {
            *self = Self::All;
        }
        pub fn insert(&mut self, alias: &'static [u8]) {
            match self {
                Self::All => {}
                Self::None => {
                    let mut set =
                        ArrayHashMap::<&'static [u8], (), AutoContext, AstAlloc>::default();
                    set.put(alias, ());
                    *self = Self::Partial(set);
                }
                Self::Partial(set) => set.put(alias, ()),
            }
        }
        pub fn merge_partial(&mut self, aliases: &[bun_ast::StoreStr]) {
            if aliases.is_empty() && matches!(self, Self::None) {
                *self = Self::Partial(Default::default());
            }
            for a in aliases {
                self.insert(a.slice());
            }
        }
    }
    pub type TopLevelSymbolToParts = bun_ast::ast_result::TopLevelSymbolToParts;

    #[derive(Clone, Copy, Default)]
    pub struct Flags {
        pub(crate) is_async_or_has_async_dependency: bool,
        pub(crate) needs_exports_variable: bool,
        pub(crate) force_include_exports_for_entry_point: bool,
        pub(crate) needs_export_symbol_from_runtime: bool,
        pub(crate) did_wrap_dependencies: bool,
        pub(crate) needs_synthetic_default_export: bool,
        /// The chunk of this `import()`ed file exports its namespace object as `default`: only that has all the exports.
        pub(crate) default_export_is_namespace: bool,
        /// Of a lazy export: an importer wrote `* as ns`, or a key that is not an identifier.
        pub(crate) needs_string_exports: bool,
        /// Entry points are linked together, so one of them may also be a part of another.
        pub(crate) is_imported: bool,
        /// A `require()` in a `try` block loads this file, directly or through other files.
        pub(crate) is_required_in_try: bool,
        /// Of a wrapped ES module: `import` statements or `require()` calls lead back to it.
        pub(crate) is_on_cycle: bool,
        /// It has a call, a constant or an enum for the printer's `late_fold` to inline.
        pub(crate) needs_late_fold: bool,
        pub(crate) wrap: WrapKind,
    }
    pub use crate::WrapKind as Wrap;

    pub struct JSMeta {
        pub probably_typescript_type: ProbablyTypescriptType,
        pub imports_to_bind: RefImportData,
        pub resolved_exports: ResolvedExports,
        pub resolved_export_star: ExportData,
        pub sorted_and_filtered_export_aliases: SortedAndFilteredExportAliases,
        pub top_level_symbol_to_parts_overlay: TopLevelSymbolToParts,
        pub cjs_export_copies: CjsExportCopies,
        pub wrapper_part_index: Index,
        pub dynamic_import_referenced_aliases: DynamicImportReferencedAliases,
        /// The parameter of the setters on a lifted CommonJS module's namespace
        /// object (`set: (value) => $foo = value`). `Ref::NONE` for other files.
        pub lifted_setter_param: Ref,
        pub flags: Flags,
    }

    impl Default for JSMeta {
        fn default() -> Self {
            Self {
                probably_typescript_type: ProbablyTypescriptType::default(),
                imports_to_bind: RefImportData::default(),
                resolved_exports: ResolvedExports::default(),
                resolved_export_star: ExportData::default(),
                sorted_and_filtered_export_aliases: AstAlloc::vec(),
                top_level_symbol_to_parts_overlay: TopLevelSymbolToParts::default(),
                cjs_export_copies: AstAlloc::vec(),
                wrapper_part_index: Index::default(),
                dynamic_import_referenced_aliases: DynamicImportReferencedAliases::default(),
                lifted_setter_param: Ref::NONE,
                flags: Flags::default(),
            }
        }
    }

    bun_collections::multi_array_columns! {
        pub trait JSMetaColumns for JSMeta {
            probably_typescript_type: ProbablyTypescriptType,
            imports_to_bind: RefImportData,
            resolved_exports: ResolvedExports,
            resolved_export_star: ExportData,
            sorted_and_filtered_export_aliases: SortedAndFilteredExportAliases,
            top_level_symbol_to_parts_overlay: TopLevelSymbolToParts,
            cjs_export_copies: CjsExportCopies,
            wrapper_part_index: Index,
            dynamic_import_referenced_aliases: DynamicImportReferencedAliases,
            lifted_setter_param: Ref,
            flags: Flags,
        }
    }
}

pub use entry_point::EntryPoint;
pub use js_meta::{
    ExportData, ImportData, JSMeta, RefImportData, ResolvedExports, TopLevelSymbolToParts,
};

pub struct LinkerGraph<'a> {
    pub files: FileList,
    pub(crate) files_live: BitSet,
    /// Per-part liveness — `parts_live[source_index].is_set(part_index)`.
    /// One bitset per source file, sized to that file's `parts.len()`.
    /// Populated by `tree_shaking_and_code_splitting` (regular link) or by
    /// the DevServer chunk path (which marks every JS-file part live);
    /// read-only thereafter. Replaces the former `Part::is_live: bool` so the
    /// tree-shaking visited-check doesn't pull a full 272-byte `Part` into
    /// cache for a 1-bit answer.
    pub(crate) parts_live: Vec<AutoBitSet>,
    pub(crate) entry_points: entry_point::List<'a>,
    pub(crate) symbols: symbol::Map<'a>,

    /// The bundle's arena, `BundleV2.graph.heap`.
    bump: &'a Arena,

    pub(crate) code_splitting: bool,

    // This is an alias from Graph
    // it is not a clone!
    pub(crate) ast: MultiArrayList<JSAst<'a>>,
    pub meta: MultiArrayList<JSMeta>,

    /// We should avoid traversing all files in the bundle, because the linker
    /// should be able to run a linking operation on a large bundle where only
    /// a few files are needed (e.g. an incremental compilation scenario). This
    /// holds all files that could possibly be reached through the entry points.
    /// If you need to iterate over all files in the linking operation, iterate
    /// over this array. This array is also sorted in a deterministic ordering
    /// to help ensure deterministic builds (source indices are random).
    pub(crate) reachable_files: Vec<Index>,

    /// Index from `.parse_graph.input_files` to index in `.files`
    pub(crate) stable_source_indices: Vec<u32>,

    pub(crate) is_scb_bitset: BitSet,

    /// This is for cross-module inlining of detected inlinable constants
    pub(crate) const_values: bun_ast::ConstValuesMap,
    /// This is for cross-module inlining of TypeScript enum constants
    pub(crate) ts_enums: bun_ast::ast_result::TsEnumsMap,
    pub(crate) import_member_bindings: bun_ast::ast_result::ImportMemberBindings,

    /// The files to copy to the output directory, which `AdditionalFile::OutputFile` refers to.
    pub(crate) additional_output_files: Vec<crate::options::OutputFile>,
    /// Source index of the HTML file that each of `Graph::html_imports` stands for.
    pub(crate) html_source_indices: Vec<u32>,
}

impl Drop for LinkerGraph<'_> {
    fn drop(&mut self) {
        // The slab-only `MultiArrayList::drop` does not drop these.
        for bits in self.files.items_entry_bits_mut() {
            if let AutoBitSet::Dynamic(bits) = bits {
                drop(core::mem::take(bits));
            }
        }
    }
}

// SAFETY: workers share `&LinkerGraph`. What is not `Sync` on its own:
// - The `MultiArrayList`s. Workers write their columns through `items_raw()` and
//   `ast.get()`, and each task writes only the rows of its own file or chunk. The gap:
//   a file in two `internal_bake_dev` chunks has its import records written by both.
//   Nothing writes the `module_scope` or `symbols` column of `ast` while workers run.
// - `Symbol.link`, a `Cell` that `follow()` writes only to shorten a chain.
//   `LinkerContext::link()` shortens them all with `follow_all()`. In step 5, which is
//   ahead of that, and in the dev server, which skips `link()`, chains come from the parser
//   and stay within one file, and tasks that run at the same time work on different files.
//   The link from `process_html_import_files` leaves its file. It ends at an export of the
//   runtime, whose own `link` is empty, so there is nothing to shorten and no task writes it.
// Only the bundle thread allocates from the arena; workers use `worker.arena()`.
unsafe impl Sync for LinkerGraph<'_> {}

impl<'a> LinkerGraph<'a> {
    #[inline]
    pub(crate) fn arena(&self) -> &'a Arena {
        self.bump
    }

    pub(crate) fn new(bump: &'a Arena) -> Self {
        LinkerGraph {
            files: FileList::default(),
            files_live: BitSet::default(),
            parts_live: Vec::new(),
            entry_points: entry_point::List::default(),
            symbols: symbol::Map::default(),
            bump,
            code_splitting: false,
            ast: MultiArrayList::default(),
            meta: MultiArrayList::default(),
            reachable_files: Vec::new(),
            stable_source_indices: Vec::new(),
            is_scb_bitset: BitSet::default(),
            const_values: bun_ast::ConstValuesMap::default(),
            ts_enums: bun_ast::ast_result::TsEnumsMap::default(),
            import_member_bindings: bun_ast::ast_result::ImportMemberBindings::default(),
            additional_output_files: Vec::new(),
            html_source_indices: Vec::new(),
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Symbol/part graph mutation surface needed by
// `linker_context/scanImportsAndExports.rs` and `LinkerContext::do_step5`.
//
// Expressed over individual SoA column slices so callers that
// already hold a `BundledAstColumnsMut` / `JSMetaColumnsMut` split-borrow
// can hand in just the columns these touch without re-borrowing
// `&mut LinkerGraph` (RUST_IDIOMS_AUDIT.md §3). The `&mut self` methods are
// thin forwarders for call sites that don't have a split in hand.
// ──────────────────────────────────────────────────────────────────────────

fn runtime_function(named_exports: &[bundled_ast::NamedExports], name: &[u8]) -> Ref {
    named_exports[Index::RUNTIME.get() as usize]
        .get(name)
        .expect("runtime function must be a named export of the runtime module")
        .ref_
}

pub(crate) fn generate_new_symbol<'a>(
    symbols: &mut symbol::Map<'a>,
    module_scopes: &mut [bun_ast::Scope],
    source_index: u32,
    kind: symbol::Kind,
    original_name: &'a [u8],
) -> Ref {
    let source_symbols = &mut symbols.symbols_for_source.slice_mut()[source_index as usize];

    let ref_ = Ref::new(
        source_symbols.len() as u32, // narrows to u31 in pack()
        source_index,
        RefTag::Symbol,
    );

    // TODO: will this crash on resize due to using threadlocal mimalloc heap?
    source_symbols.push(Symbol {
        kind,
        original_name,
        ..Default::default()
    });

    module_scopes[source_index as usize].generated.push(ref_);
    ref_
}

pub(crate) fn top_level_symbol_to_parts<'a>(
    top_level_symbol_to_parts_overlay: &'a [TopLevelSymbolToParts],
    top_level_symbols_to_parts: &'a [bundled_ast::TopLevelSymbolToParts],
    id: u32,
    ref_: Ref,
) -> &'a [u32] {
    if let Some(overlay) = top_level_symbol_to_parts_overlay[id as usize].get(&ref_) {
        return overlay.slice();
    }
    if let Some(list) = top_level_symbols_to_parts[id as usize].get(&ref_) {
        return list.slice();
    }
    &[]
}

pub(crate) fn add_part_to_file(
    parts: &mut [part::List<'_>],
    top_level_symbol_to_parts_overlay: &mut [TopLevelSymbolToParts],
    top_level_symbols_to_parts: &[bundled_ast::TopLevelSymbolToParts],
    id: u32,
    part: Part,
) -> u32 {
    let part_id = parts[id as usize].len() as u32;
    parts[id as usize].push(part);

    // Note: the two `ast` columns arrive pre-split, so no detach/reattach is
    // needed; re-index `meta` on each call (O(1)).
    let declared_symbols: &mut DeclaredSymbolList =
        &mut parts[id as usize][part_id as usize].declared_symbols;

    struct Ctx<'a> {
        overlay: &'a mut [TopLevelSymbolToParts],
        ast_tlsp: &'a [bundled_ast::TopLevelSymbolToParts],
        id: u32,
        part_id: u32,
    }
    let mut ctx = Ctx {
        overlay: top_level_symbol_to_parts_overlay,
        ast_tlsp: top_level_symbols_to_parts,
        id,
        part_id,
    };

    DeclaredSymbol::for_each_top_level_symbol(declared_symbols, &mut ctx, |ctx, ref_| {
        let id = ctx.id;
        let part_id = ctx.part_id;
        let slot = ctx.overlay[id as usize].entry(ref_).or_insert_with(|| {
            if let Some(original_parts) = ctx.ast_tlsp[id as usize].get(&ref_) {
                original_parts.clone()
            } else {
                bun_alloc::AstAlloc::vec()
            }
        });
        slot.push(part_id);
    });

    part_id
}

/// The columns that say which part declares and which part uses a symbol.
pub(crate) struct SymbolUseColumns<'s, 'a> {
    pub(crate) parts: &'s mut [part::List<'a>],
    pub(crate) ast_flags: &'s mut [bundled_ast::Flags],
    pub(crate) exports_ref: &'s [Ref],
    pub(crate) module_ref: &'s [Ref],
    pub(crate) named_exports: &'s [bundled_ast::NamedExports],
    pub(crate) top_level_symbols_to_parts: &'s [bundled_ast::TopLevelSymbolToParts],
    pub(crate) top_level_symbol_to_parts_overlay: &'s mut [TopLevelSymbolToParts],
    pub(crate) imports_to_bind: &'s mut [RefImportData],
}

impl SymbolUseColumns<'_, '_> {
    pub(crate) fn runtime_function(&self, name: &[u8]) -> Ref {
        runtime_function(self.named_exports, name)
    }

    pub(crate) fn generate_runtime_symbol_import_and_use(
        &mut self,
        source_index: index::Int,
        entry_point_part_index: Index,
        name: &[u8],
        count: u32,
    ) {
        if count == 0 {
            return;
        }
        bun_core::scoped_log!(
            LinkerGraph,
            "generateRuntimeSymbolImportAndUse({}) for {}",
            bstr::BStr::new(name),
            source_index
        );

        let ref_ = self.runtime_function(name);
        self.generate_symbol_import_and_use(
            source_index,
            entry_point_part_index.get(),
            ref_,
            count,
            Index::RUNTIME,
        )
    }

    pub(crate) fn generate_symbol_import_and_use(
        &mut self,
        source_index: u32,
        part_index: u32,
        ref_: Ref,
        use_count: u32,
        source_index_to_import_from: Index,
    ) {
        if let Some(dependency) = self.generate_symbol_import(
            source_index,
            part_index,
            ref_,
            use_count,
            source_index_to_import_from,
        ) {
            self.parts[source_index as usize].as_mut_slice()[part_index as usize]
                .dependencies
                .push(dependency);
        }
    }

    /// The part needs the exports object of `other`, and only for names that are not known before run time.
    pub(crate) fn generate_run_time_names_use(
        &mut self,
        source_index: u32,
        part_index: u32,
        other: u32,
    ) {
        let exports_ref = self.exports_ref[other as usize];
        let other = Index::source(other);
        if let Some(mut dependency) =
            self.generate_symbol_import(source_index, part_index, exports_ref, 1, other)
        {
            // Another part can declare the object too, in a CommonJS file that was lifted to an ES module. And
            // `exports.x = 1` in an ES module can run anywhere: what reads it counts as a reader of the whole object.
            if dependency.target == DependencyTarget::Part(bun_ast::NAMESPACE_EXPORT_PART_INDEX)
                && !self.ast_flags[other.get() as usize]
                    .contains(bundled_ast::Flags::STORES_ON_OWN_NAMESPACE)
            {
                dependency.target = DependencyTarget::RunTimeNames;
            }
            self.parts[source_index as usize].as_mut_slice()[part_index as usize]
                .dependencies
                .push(dependency);
        }
    }

    /// Returns the dependency on the parts that declare the symbol, for the caller to add to the part.
    fn generate_symbol_import(
        &mut self,
        source_index: u32,
        part_index: u32,
        ref_: Ref,
        use_count: u32,
        source_index_to_import_from: Index,
    ) -> Option<Dependency> {
        if use_count == 0 {
            return None;
        }

        let exports_ref_v = self.exports_ref[source_index as usize];
        let module_ref_v = self.module_ref[source_index as usize];

        // Mark this symbol as used by this part
        {
            let part: &mut Part =
                &mut self.parts[source_index as usize].as_mut_slice()[part_index as usize];
            let uses_entry = part.symbol_uses.get_or_put(ref_);
            if !uses_entry.found_existing {
                *uses_entry.value_ptr = symbol::Use::unscoped(use_count);
            } else {
                uses_entry.value_ptr.merge(symbol::Use::unscoped(use_count));
            }
        }

        if !exports_ref_v.is_empty() && ref_.eql(exports_ref_v) {
            self.ast_flags[source_index as usize].insert(bundled_ast::Flags::USES_EXPORTS_REF);
        }

        if !module_ref_v.is_empty() && ref_.eql(module_ref_v) {
            self.ast_flags[source_index as usize].insert(bundled_ast::Flags::USES_MODULE_REF);
        }

        // null ref shouldn't be there.
        debug_assert!(!ref_.is_empty());

        // Track that this specific symbol was imported
        if source_index_to_import_from.get() != source_index {
            self.imports_to_bind[source_index as usize].put(
                ref_,
                js_meta::ImportToBind {
                    data: ImportTracker {
                        source_index: source_index_to_import_from,
                        import_ref: ref_,
                        ..Default::default()
                    },
                    ..Default::default()
                },
            );
        }

        // Pull in all parts that declare this symbol
        let part_ids = top_level_symbol_to_parts(
            self.top_level_symbol_to_parts_overlay,
            self.top_level_symbols_to_parts,
            source_index_to_import_from.get(),
            ref_,
        );
        Dependency::on_symbol(source_index_to_import_from.get(), ref_, part_ids)
    }
}

/// See [`crate::LinkerContext::is_external_dynamic_import`].
pub(crate) fn is_external_dynamic_import(
    code_splitting: bool,
    entry_point_kinds: &[entry_point::Kind],
    record: &bun_ast::ImportRecord,
    source_index: u32,
) -> bool {
    if !code_splitting || record.source_index.get() == source_index {
        return false;
    }
    let crosses_chunk = match record.kind {
        ImportKind::Dynamic => true,
        ImportKind::Require => record
            .flags
            .contains(bun_ast::ImportRecordFlags::CROSS_CHUNK_REQUIRE),
        _ => false,
    };
    crosses_chunk && entry_point_kinds[record.source_index.get() as usize].is_entry_point()
}

impl<'a> LinkerGraph<'a> {
    pub(crate) fn runtime_function(&self, name: &[u8]) -> Ref {
        runtime_function(self.ast.items_named_exports(), name)
    }

    /// Shared-ref view of a symbol that is known to exist (the `Ref` was
    /// produced by the symbol table itself).
    #[inline]
    pub(crate) fn symbol(&self, ref_: Ref) -> &Symbol<'a> {
        self.symbols
            .get_const(ref_)
            .expect("infallible: ref in symbol table")
    }

    pub(crate) fn generate_new_symbol(
        &mut self,
        source_index: u32,
        kind: symbol::Kind,
        original_name: &'a [u8],
    ) -> Ref {
        generate_new_symbol(
            &mut self.symbols,
            self.ast.items_module_scope_mut(),
            source_index,
            kind,
            original_name,
        )
    }

    fn symbol_use_columns(&mut self) -> SymbolUseColumns<'_, 'a> {
        let ast = self.ast.split_mut();
        let meta = self.meta.split_mut();
        SymbolUseColumns {
            parts: ast.parts,
            ast_flags: ast.flags,
            exports_ref: ast.exports_ref,
            module_ref: ast.module_ref,
            named_exports: ast.named_exports,
            top_level_symbols_to_parts: ast.top_level_symbols_to_parts,
            top_level_symbol_to_parts_overlay: meta.top_level_symbol_to_parts_overlay,
            imports_to_bind: meta.imports_to_bind,
        }
    }

    pub(crate) fn generate_runtime_symbol_import_and_use(
        &mut self,
        source_index: index::Int,
        entry_point_part_index: Index,
        name: &[u8],
        count: u32,
    ) {
        self.symbol_use_columns()
            .generate_runtime_symbol_import_and_use(
                source_index,
                entry_point_part_index,
                name,
                count,
            )
    }

    pub(crate) fn add_part_to_file(&mut self, id: u32, part: Part) -> u32 {
        let ast = self.ast.split_mut();
        add_part_to_file(
            ast.parts,
            self.meta.items_top_level_symbol_to_parts_overlay_mut(),
            ast.top_level_symbols_to_parts,
            id,
            part,
        )
    }

    pub(crate) fn generate_symbol_import_and_use(
        &mut self,
        source_index: u32,
        part_index: u32,
        ref_: Ref,
        use_count: u32,
        source_index_to_import_from: Index,
    ) {
        self.symbol_use_columns().generate_symbol_import_and_use(
            source_index,
            part_index,
            ref_,
            use_count,
            source_index_to_import_from,
        )
    }

    pub(crate) fn top_level_symbol_to_parts(&self, id: u32, ref_: Ref) -> &[u32] {
        top_level_symbol_to_parts(
            self.meta.items_top_level_symbol_to_parts_overlay(),
            self.ast.items_top_level_symbols_to_parts(),
            id,
            ref_,
        )
    }

    /// The parts that `dependency` adds to a walk, which has those of the symbols in `seen`.
    pub(crate) fn unseen_parts_of<'s>(
        &'s self,
        dependency: &'s Dependency,
        seen: &mut FxHashSet<Ref>,
    ) -> &'s [u32] {
        match &dependency.target {
            DependencyTarget::Part(part_index) => core::slice::from_ref(part_index),
            DependencyTarget::RunTimeNames => &[bun_ast::NAMESPACE_EXPORT_PART_INDEX],
            &DependencyTarget::Symbol(inner_index) => {
                let id = dependency.source_index.get();
                let symbol = Ref::new(inner_index, id, RefTag::Symbol);
                match seen.insert(symbol) {
                    true => self.top_level_symbol_to_parts(id, symbol),
                    false => &[],
                }
            }
        }
    }
}

impl<'a> LinkerGraph<'a> {
    pub(crate) fn load(
        &mut self,
        entry_points: &[Index],
        sources: &[bun_ast::Source<'a>],
        scb: &server_component_boundary::List,
        dynamic_import_entry_points: &[index::Int],
        entry_point_original_names: &ArrayHashMap<index::Int, &'a [u8]>,
    ) -> Result<(), crate::Error> {
        self.files.set_capacity(sources.len())?;
        for _ in sources {
            self.files.append_assume_capacity(File::default());
        }
        self.files_live = BitSet::init_empty(sources.len())?;
        let entry_point_kinds = self.files.items_entry_point_kind_mut();

        // Setup entry points
        {
            self.entry_points.set_capacity(
                entry_points.len() + scb.list.len() + dynamic_import_entry_points.len(),
            )?;
            for i in entry_points {
                let source = &sources[i.get() as usize];
                debug_assert!(source.index.0 == i.get());

                // Two entry points can name one file, e.g. when an onResolve plugin
                // maps two names to it. The file gets one entry point and one output.
                if entry_point_kinds[source.index.0 as usize] != entry_point::Kind::None {
                    continue;
                }
                entry_point_kinds[source.index.0 as usize] = entry_point::Kind::UserSpecified;

                // Check if this entry point has an original name (from virtual entry resolution)
                let original_name = entry_point_original_names.get(&i.get()).copied();
                self.entry_points.append_assume_capacity(EntryPoint {
                    source_index: source.index.0,
                    output_path: original_name.unwrap_or(source.path.text),
                });
            }

            for &id in dynamic_import_entry_points {
                debug_assert!(self.code_splitting); // this should never be a thing without code splitting

                if entry_point_kinds[id as usize] != entry_point::Kind::None {
                    // You could dynamic import a file that is already an entry point
                    continue;
                }

                let source = &sources[id as usize];
                entry_point_kinds[id as usize] = entry_point::Kind::DynamicImport;

                self.entry_points.append_assume_capacity(EntryPoint {
                    source_index: id,
                    output_path: source.path.text,
                });
            }

            let import_records_len = self.ast.items_import_records().len();
            self.meta.set_capacity(import_records_len)?;
            // Fill each slot with `Default`.
            let ast_len = self.ast.len();
            debug_assert!(ast_len <= import_records_len);
            for _ in 0..ast_len {
                self.meta.append_assume_capacity(JSMeta::default());
            }

            if scb.list.len() > 0 {
                self.is_scb_bitset = BitSet::init_empty(self.files.len()).expect("unreachable");

                // Index all SCBs into the bitset. This is needed so chunking
                // can track the chunks that SCBs belong to.
                debug_assert_eq!(
                    scb.list.items_use_directive().len(),
                    scb.list.items_source_index().len()
                );
                debug_assert_eq!(
                    scb.list.items_use_directive().len(),
                    scb.list.items_reference_source_index().len()
                );
                for ((use_, original_id), ref_id) in scb
                    .list
                    .items_use_directive()
                    .iter()
                    .zip(scb.list.items_source_index().iter())
                    .zip(scb.list.items_reference_source_index().iter())
                {
                    match use_ {
                        UseDirective::None => {}
                        UseDirective::Client => {
                            self.is_scb_bitset.set(*original_id as usize);
                            self.is_scb_bitset.set(*ref_id as usize);
                        }
                        UseDirective::Server => {
                            bun_core::todo_panic!("um");
                        }
                    }
                }

                // For client components, the import record index currently points to the original source index, instead of the reference source index.
                let import_records_list: &mut [import_record::List<'_>] =
                    self.ast.items_import_records_mut();
                for source_id in self.reachable_files.slice() {
                    for import_record in import_records_list[source_id.get() as usize]
                        .as_mut_slice()
                        .iter_mut()
                    {
                        if import_record.source_index.is_valid()
                            && self
                                .is_scb_bitset
                                .is_set(import_record.source_index.get() as usize)
                        {
                            // Only rewrite if this is an original SCB file, not a reference file
                            if let Some(ref_index) =
                                scb.get_reference_source_index(import_record.source_index.get())
                            {
                                import_record.source_index = Index::init(ref_index);
                                debug_assert!(import_record.source_index.is_valid());
                                // did not generate
                            }
                            // If it's already a reference file, leave it as-is
                        }
                    }
                }
            } else {
                self.is_scb_bitset = BitSet::default();
            }
        }

        // Setup files
        {
            // set it to max value so that if we access an invalid one, it crashes
            // Note: fill with `Index::INVALID` whose bytes are all
            // 0xFF (`#[repr(transparent)]` over `u32::MAX`).
            let stable_source_indices = self
                .arena()
                .alloc_slice_fill_copy(sources.len() + 1, Index::INVALID);

            for (i, source_index) in self.reachable_files.slice().iter().enumerate() {
                stable_source_indices[source_index.get() as usize] = Index::source(i as u32);
            }

            // `Index` is `#[repr(transparent)]` over `u32`; the field stores
            // raw `u32` so unwrap via `.get()` (no slice reinterpret needed).
            self.stable_source_indices = stable_source_indices.iter().map(|i| i.get()).collect();
        }

        {
            // `Symbol` is not `Clone`, so the bitwise copy is spelled out.
            let src_symbols: &[symbol::List] = self.ast.items_symbols();
            let mut symbols: symbol::NestedList = Vec::with_capacity(src_symbols.len());
            for src in src_symbols {
                let n = src.len();
                let mut dest: Vec<symbol::Symbol> = Vec::with_capacity(n);
                // SAFETY: `dest` has capacity `n`; `src` is `n` initialized
                // `Symbol`s; `Symbol` is bitwise-copyable (no `Drop`).
                unsafe {
                    core::ptr::copy_nonoverlapping(src.as_ptr(), dest.as_mut_ptr(), n);
                    dest.set_len(n);
                }
                symbols.push(dest);
            }
            self.symbols = symbol::Map::init_list(symbols);
        }

        for const_values in self.ast.items_const_values() {
            for (&ref_, &value) in const_values.keys().iter().zip(const_values.values()) {
                self.const_values.put(ref_, value);
            }
        }

        {
            let mut count: usize = 0;
            for ts_enums in self.ast.items_ts_enums().iter() {
                count += ts_enums.count();
            }
            if count > 0 {
                self.ts_enums.ensure_total_capacity(count);
                for ts_enums in self.ast.items_ts_enums().iter() {
                    debug_assert_eq!(ts_enums.keys().len(), ts_enums.values().len());
                    for (key, value) in ts_enums.keys().iter().zip(ts_enums.values().iter()) {
                        // Note: the per-file maps are not mutated after
                        // this point so aliasing is not required.
                        self.ts_enums.put_assume_capacity(*key, value.clone());
                    }
                }
            }
        }

        let src_named_exports: &[bundled_ast::NamedExports] = self.ast.items_named_exports();
        let dest_resolved_exports: &mut [ResolvedExports] = self.meta.items_resolved_exports_mut();
        debug_assert_eq!(src_named_exports.len(), dest_resolved_exports.len());
        for (source_index, (src, dest)) in src_named_exports
            .iter()
            .zip(dest_resolved_exports.iter_mut())
            .enumerate()
        {
            let mut resolved = ResolvedExports::default();
            resolved.ensure_total_capacity(src.count());
            debug_assert_eq!(src.keys().len(), src.values().len());
            for (key, value) in src.keys().iter().zip(src.values().iter()) {
                resolved.put_assume_capacity(
                    key,
                    js_meta::ResolvedExport {
                        data: ImportTracker {
                            import_ref: value.ref_,
                            name_loc: value.alias_loc,
                            source_index: Index::source(source_index as u32),
                        },
                        ..Default::default()
                    },
                );
            }
            *dest = resolved;
        }
        Ok(())
    }

    /// `create_linker_graph` left each
    /// `PartList`/import-record list with its allocator handle pointing at
    /// the per-worker `mi_heap` that built it; re-tag to `heap` (the
    /// bundle-thread arena) so linker-side `add_part_to_file` pushes call
    /// `mi_heap_realloc_aligned(heap, worker_ptr, ..)` from the thread that
    /// owns `heap`. Zero-copy: only files the linker actually grows pay a
    /// (lazy, mimalloc-internal) cross-heap migration on first realloc.
    ///
    /// `Vec<T, &Arena>` stores its allocator, so swap it here.
    /// `part.dependencies` and `symbols` need no transfer:
    /// `DependencyList` is `Vec<_, AstAlloc>` (linker-side grows just route
    /// through whichever thread's `AstAlloc` state is active — `AstAlloc` is a
    /// ZST, so there is nothing to retag) and new symbols feed through
    /// `self.symbols: symbol::Map` (global).
    pub(crate) fn take_ast_ownership(&mut self) {
        let heap = self.bump;
        for v in self.ast.items_import_records_mut() {
            bun_alloc::transfer_arena(v, heap);
        }
        for v in self.ast.items_parts_mut() {
            bun_alloc::transfer_arena(v, heap);
        }
    }

    /// Marks each file that imports an async one, directly or through others, as async.
    pub(crate) fn propagate_async_dependencies(&mut self) {
        let import_records = self.ast.items_import_records();
        let flags = self.meta.items_flags_mut();
        let mut importers: Vec<Vec<u32>> = vec![Vec::new(); import_records.len()];
        for (importer, records) in import_records.iter().enumerate() {
            for record in records.as_slice() {
                // An `import()` that makes its file async is awaited at the top level, which `validate_tla` has seen.
                // `require()` cannot load an async module.
                if record.kind == ImportKind::Stmt
                    && let Some(importers) = importers.get_mut(record.source_index.get() as usize)
                {
                    importers.push(importer as u32);
                }
            }
        }

        let is_async = |&file: &u32| flags[file as usize].is_async_or_has_async_dependency;
        let mut pending: Vec<u32> = (0..import_records.len() as u32).filter(is_async).collect();
        while let Some(file) = pending.pop() {
            for &importer in &importers[file as usize] {
                let is_async = &mut flags[importer as usize].is_async_or_has_async_dependency;
                if !core::mem::replace(is_async, true) {
                    pending.push(importer);
                }
            }
        }
    }
}

pub struct File {
    pub entry_bits: AutoBitSet,

    /// This file is an entry point if and only if this is not ".none".
    /// Note that dynamically-imported files are allowed to also be specified by
    /// the user as top-level entry points, so some dynamically-imported files
    /// may be ".user_specified" instead of ".dynamic_import".
    pub entry_point_kind: entry_point::Kind,

    /// If "entry_point_kind" is not ".none", this is the index of the
    /// corresponding entry point chunk.
    ///
    /// This is also initialized for files that are a SCB's generated
    /// reference, pointing to its destination. This forms a lookup map from
    /// a Source.Index to its output path inb reakOutputIntoPieces
    pub entry_point_chunk_index: AtomicU32,

    pub line_offset_table: bun_sourcemap::line_offset_table::List<bun_alloc::AstAlloc>,
    pub quoted_source_contents: Option<bun_alloc::AstVec<u8>>,
}

impl Default for File {
    fn default() -> Self {
        Self {
            entry_bits: AutoBitSet::init_empty(0).expect("static AutoBitSet"),
            entry_point_kind: entry_point::Kind::None,
            entry_point_chunk_index: AtomicU32::new(0),
            line_offset_table: bun_sourcemap::line_offset_table::List::new_in(bun_alloc::AstAlloc),
            quoted_source_contents: None,
        }
    }
}

pub(crate) type FileList = MultiArrayList<File>;

bun_collections::multi_array_columns! {
    pub trait FileColumns for File {
        entry_bits: AutoBitSet,
        entry_point_kind: entry_point::Kind,
        entry_point_chunk_index: AtomicU32,
        line_offset_table: bun_sourcemap::line_offset_table::List<bun_alloc::AstAlloc>,
        quoted_source_contents: Option<bun_alloc::AstVec<u8>>,
    }
}
