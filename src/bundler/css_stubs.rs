use core::fmt::Write as _;

use bun_alloc::{Arena, ArenaString, AstAlloc};
use bun_ast::ast_result::ScopeUseSpan;
use bun_ast::symbol::{self, Kind, Symbol};
use bun_ast::{
    DependencyTarget, E, ExprData, ImportRecordFlags, Loc, Part, Ref, RefTag, Source, Stmt,
    StmtData, StoreRef, scope,
};
use bun_collections::{DynamicBitSet, HashMap};
use bun_hash::FxHashMap;
use bun_sort::SortByNumber;

use crate::Graph::{InputFile, InputFileFlags};
use crate::mal_prelude::*;
use crate::options::{Format, Loader, Target};
use crate::{BundleV2, Chunk, Error, Index, IndexInt, JSAst, LinkerContext, WrapKind};

/// What `new_lazy_export_ast` gives, without setting up a parser. Only a stub is printed as
/// JavaScript, so only it has names in its scope.
pub(crate) fn lazy_export_ast<'a>(
    arena: &'a Arena,
    source: &Source,
    symbols: symbol::List<'a>,
    is_stub: bool,
) -> JSAst<'a> {
    let mut ast = JSAst::empty_in(arena);
    ast.flags = crate::bundled_ast::Flags::HAS_LAZY_EXPORT;
    ast.module_scope.kind = scope::Kind::Entry;
    ast.module_scope.visit_span = [0, 0];
    ast.symbols = symbols;
    ast.symbols.reserve(if is_stub { 8 } else { 3 });

    let mut declare = |kind, original_name: &'a [u8]| {
        let ref_ = Ref::new(ast.symbols.len() as u32, source.index.0, RefTag::Symbol);
        ast.symbols.push(Symbol {
            kind,
            original_name,
            ..Default::default()
        });
        if is_stub && kind != Kind::Other {
            let loc = Loc::EMPTY;
            (ast.module_scope.members).put(original_name, scope::Member { ref_, loc });
        }
        ref_
    };
    ast.exports_ref = declare(Kind::Hoisted, b"exports");
    ast.module_ref = declare(Kind::Hoisted, b"module");
    let mut wrapper_name: &[u8] = b"require_css";
    if is_stub {
        for name in ["require", "__dirname", "__filename"] {
            declare(Kind::Unbound, name.as_bytes());
        }
        let mut name = ArenaString::new_in(arena);
        let _ = write!(name, "require_{}", source.fmt_identifier());
        wrapper_name = name.into_bump_str().as_bytes();

        let uses = [ast.exports_ref, ast.module_ref];
        let uses = uses.map(|it| ScopeUseSpan::whole_file(it.inner_index()));
        ast.scope_uses.spans = AstAlloc::vec_from_slice(&uses);
        ast.scope_uses.tracked = true;
    }
    ast.wrapper_ref = declare(Kind::Other, wrapper_name);

    let value = StoreRef::from_bump(arena.alloc(ExprData::ENull(E::Null {})));
    let stmts: &mut [Stmt] = arena.alloc_slice_fill_with(1, |_| Stmt {
        data: StmtData::SLazyExport(value),
        loc: Loc { start: 0 },
    });
    ast.parts = bun_ast::PartList::with_capacity_in(2, arena);
    ast.parts.push(Part {
        can_be_removed_if_unused: true,
        ..Default::default()
    });
    ast.parts.push(Part {
        stmts: stmts.into(),
        ..Default::default()
    });
    (ast.top_level_symbols_to_parts.entry(ast.exports_ref))
        .or_insert_with(AstAlloc::vec)
        .push(bun_ast::NAMESPACE_EXPORT_PART_INDEX);
    ast
}

impl BundleV2<'_> {
    /// Points every import of a CSS file from JavaScript at a JavaScript stub, so that JavaScript
    /// files only ever import JavaScript files. The linker fills in the stub's exports.
    pub(crate) fn generate_js_stubs_for_css(&mut self) -> Result<(), Error> {
        // The dev server's module format drops these imports.
        if self.graph.css_file_count == 0
            || self.transpiler.options.output_format == Format::InternalBakeDev
        {
            return Ok(());
        }

        // With a framework the server and the client share a style sheet, but they cannot share a chunk.
        let mut stubs: HashMap<(IndexInt, u8), Index> = HashMap::default();
        for importer in 0..self.graph.ast.len() {
            if self.graph.css_asts[importer].is_some()
                || self.graph.input_files.items_loader()[importer] == Loader::Html
            {
                continue;
            }
            let target = self.graph.ast.items_target()[importer];
            for record in 0..self.graph.ast.items_import_records()[importer].len() {
                let other = self.graph.ast.items_import_records()[importer][record].source_index;
                if other.is_invalid() || self.graph.css_asts[other.get() as usize].is_none() {
                    continue;
                }
                if stubs.is_empty() {
                    let count = self.graph.css_file_count as usize;
                    stubs.reserve(count);
                    self.graph.ast.ensure_unused_capacity(count)?;
                    self.graph.input_files.ensure_unused_capacity(count)?;
                }
                let stub = stubs.get_or_put((other.get(), target as u8));
                if !stub.found_existing {
                    *stub.value_ptr = self.append_js_stub_for_css(other, target)?;
                }
                let record = &mut self.graph.ast.items_import_records_mut()[importer][record];
                record.source_index = *stub.value_ptr;
                if !record
                    .flags
                    .contains(ImportRecordFlags::WAS_ORIGINALLY_BARE_IMPORT)
                {
                    self.graph.input_files.items_flags_mut()[record.source_index.get() as usize]
                        .remove(InputFileFlags::IS_UNREAD_CSS_STUB);
                }
            }
        }
        Ok(())
    }

    fn append_js_stub_for_css(&mut self, css: Index, target: Target) -> Result<Index, Error> {
        let heap = self.graph.heap;
        let loader = self.graph.input_files.items_loader()[css.get() as usize];
        let source = Source {
            path: self.graph.input_files.items_source()[css.get() as usize].path,
            index: Index::init(self.graph.input_files.len() as IndexInt),
            ..Default::default()
        };
        let index = source.index;

        let mut ast = lazy_export_ast(heap, &source, symbol::List::new_in(heap), true);
        ast.target = target;

        self.graph.ast.append(ast)?;
        self.graph.input_files.append(InputFile {
            source,
            flags: InputFileFlags::IS_UNREAD_CSS_STUB,
            loader,
            css_source_index: Some(css),
            ..Default::default()
        })?;
        Ok(index)
    }
}

impl LinkerContext<'_, '_> {
    /// A stub that would be imported from another chunk belongs to no chunk: each one that reads it
    /// prints a copy. esbuild shares it, which makes tiny chunks and runs the rest of its chunk early.
    pub(crate) fn find_copied_css_stubs(&self) -> Result<DynamicBitSet, Error> {
        let graph = &self.graph;
        // A wrapper and a namespace object need the runtime, and an entry point exports its names.
        let can_be_copied = |file: IndexInt| {
            self.css_source_index(file).is_some()
                && !self.is_css_without_exports(file)
                && graph.meta.items_flags()[file as usize].wrap == WrapKind::None
                && !graph.parts_live[file as usize]
                    .is_set(bun_ast::NAMESPACE_EXPORT_PART_INDEX as usize)
                && !graph.files.items_entry_point_kind()[file as usize].is_entry_point()
        };
        let live_files = (graph.reachable_files.iter())
            .map(|file| file.get())
            .filter(|&file| graph.files_live.is_set(file as usize));
        if !graph.code_splitting || !live_files.clone().any(can_be_copied) {
            return Ok(DynamicBitSet::default());
        }

        let entry_bits = graph.files.items_entry_bits();
        let mut copied = DynamicBitSet::init_empty(graph.files.len())?;
        for file in live_files {
            for other in self.files_read_by(file) {
                if can_be_copied(other)
                    && !entry_bits[file as usize].eql(&entry_bits[other as usize])
                {
                    copied.set(other as usize);
                }
            }
        }
        // The chunk that exports for an entry point may not be the one that holds its file.
        for &entry in graph.entry_points.items_source_index() {
            let part_index = self.entry_point_part_indices[entry as usize] as usize;
            if let Some(part) = graph.ast.items_parts()[entry as usize].get(part_index) {
                for export in part.dependencies.iter() {
                    copied.unset(export.source_index.get() as usize);
                }
            }
        }
        if copied.count() == 0 {
            return Ok(DynamicBitSet::default());
        }
        Ok(copied)
    }

    pub(crate) fn is_copied_css_stub(&self, file: IndexInt) -> bool {
        (self.copied_css_stubs).is_set_allow_out_of_bound(file as usize, false)
    }

    pub(crate) fn css_stubs_copied_into(&self, chunk: &Chunk) -> Vec<IndexInt> {
        if self.copied_css_stubs.bit_length() == 0 {
            return Vec::new();
        }
        let mut stubs: Vec<IndexInt> = (chunk.files_with_parts_in_chunk.keys().iter())
            .flat_map(|&file| self.files_read_by(file))
            .filter(|&file| self.is_copied_css_stub(file))
            .collect();
        stubs.sort_by_number(|&stub| self.graph.stable_source_indices[stub as usize]);
        stubs.dedup();
        stubs
    }

    /// Removes each `(file, part)` that reads a CSS module, also through other parts such as `const a = () => styles.a`.
    pub(crate) fn remove_readers_of_css_modules(&self, parts: &mut Vec<(IndexInt, u32)>) {
        let is_css_module =
            |file| self.css_source_index(file).is_some() && !self.is_css_without_exports(file);
        if !(self.graph.reachable_files.iter()).any(|it| is_css_module(it.get())) {
            return;
        }
        let node_of = |&(file, part): &(IndexInt, u32)| (file, DependencyTarget::Part(part));

        // Visit what they read once, and note who reads it.
        let mut stack: Vec<_> = parts.iter().map(node_of).collect();
        let mut readers: FxHashMap<_, Vec<_>> = stack.iter().map(|&it| (it, Vec::new())).collect();
        let mut reads_css = Vec::new();
        while let Some(node @ (file, target)) = stack.pop() {
            if is_css_module(file) {
                reads_css.push(node);
                continue;
            }
            let mut read = |other| {
                let list = readers.entry(other).or_insert_with(|| {
                    stack.push(other);
                    Vec::new()
                });
                list.push(node);
            };
            match target {
                DependencyTarget::Part(part) => {
                    let part = &self.graph.ast.items_parts()[file as usize][part as usize];
                    for it in part.dependencies.iter() {
                        read((it.source_index.get(), it.target));
                    }
                }
                DependencyTarget::Symbol(symbol) => {
                    let symbol = Ref::new(symbol, file, RefTag::Symbol);
                    for &part in self.graph.top_level_symbol_to_parts(file, symbol) {
                        read(node_of(&(file, part)));
                    }
                }
            }
        }

        // Go back from the CSS modules. What is left reads none.
        while let Some(node) = reads_css.pop() {
            reads_css.extend(readers.remove(&node).unwrap_or_default());
        }
        parts.retain(|it| readers.contains_key(&node_of(it)));
    }

    fn files_read_by(&self, file: IndexInt) -> impl Iterator<Item = IndexInt> {
        let is_live = &self.graph.parts_live[file as usize];
        (self.graph.ast.items_parts()[file as usize]
            .iter()
            .enumerate())
        .filter(|&(index, _)| is_live.is_set(index))
        .flat_map(|(_, part)| part.dependencies.iter())
        .map(|dependency| dependency.source_index.get())
    }
}
