use core::fmt::Write as _;

use bun_alloc::{Arena, ArenaString, AstAlloc};
use bun_ast::ast_result::ScopeUseSpan;
use bun_ast::symbol::{self, Kind, Symbol};
use bun_ast::{
    E, ExprData, ImportKind, ImportRecordFlags, Loc, Log, Part, Ref, RefTag, Source, Stmt,
    StmtData, StoreRef, scope,
};
use bun_collections::{ArrayHashMap, DynamicBitSet, HashMap};
use bun_sort::SortByNumber;

use crate::Graph::{InputFile, InputFileFlags};
use crate::bun_css::BundlerStyleSheet;
use crate::bun_css::css_modules::{ComposesVisitor, ExportedName};
use crate::chunk::{Content, CssImportOrderKind};
use crate::linker_context::generate_code_for_lazy_export::LinkedStyleSheets;
use crate::mal_prelude::*;
use crate::options::{Loader, Target};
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
        if self.graph.css_file_count == 0 {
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

/// What the dev server has in place of a stub.
pub struct CssExports {
    pub object_literal: Box<[u8]>,
    /// A file that the style sheet imports is broken, so composed names can be missing.
    pub is_partial: bool,
}

impl LinkerContext<'_, '_> {
    /// One for each chunk. Adds the `files` that have a bad `composes` to `failures`.
    pub(crate) fn css_exports_for_dev_server(
        &self,
        files: &[Index],
        css_chunks: &[Chunk],
        failures: &mut ArrayHashMap<Index, Log>,
    ) -> Vec<CssExports> {
        let ast = &self.parse_graph().ast;
        let composes_from_failed_file = |file: Index| {
            ast.items_import_records()[file.get() as usize]
                .iter()
                .filter(|it| it.kind == ImportKind::Composes)
                .any(|it| match it.source_index.is_valid() {
                    true => ast.items_parts()[it.source_index.get() as usize].is_empty(),
                    false => it.flags.contains(ImportRecordFlags::WAS_UNRESOLVED),
                })
        };

        let graph = LinkedStyleSheets::of(self);
        let mut visitor = ComposesVisitor::new(&graph);
        let sheet_of = |file: Index| {
            (self.parse_graph().css_asts[file.get() as usize].as_deref()).expect("css ast present")
        };

        for &file in files {
            let sheet = sheet_of(file);
            if sheet.composes.count() > 0
                && !failures.contains(&file)
                && !composes_from_failed_file(file)
            {
                let log = Log::init();
                for local in sheet.local_scope.values() {
                    visitor.exported_names(sheet, local.ref_, file.get(), &log);
                }
                if log.has_errors() {
                    failures.put(file, log);
                }
            }
        }

        let exports_of_chunk = |chunk: &Chunk| {
            let Content::Css(css) = &chunk.content else {
                unreachable!()
            };
            let entry_point = Index::init(chunk.entry_point.source_index());
            CssExports {
                object_literal: self.print_css_exports(
                    &mut visitor,
                    sheet_of(entry_point),
                    entry_point,
                ),
                is_partial: css.imports_in_chunk_in_order.iter().any(|it| {
                    matches!(it.kind, CssImportOrderKind::SourceIndex(file)
                        if failures.contains(&file) || composes_from_failed_file(file))
                }),
            }
        };
        css_chunks.iter().map(exports_of_chunk).collect()
    }

    /// One line, because the id of a hot update's source map does not cover the length of generated code.
    fn print_css_exports<'bump>(
        &self,
        visitor: &mut ComposesVisitor<'_, 'bump>,
        sheet: &BundlerStyleSheet<'bump>,
        css: Index,
    ) -> Box<[u8]> {
        let quote = |text: &[u8], out: &mut Vec<u8>| {
            bun_js_printer::write_json_string::<_, { bun_js_printer::Encoding::Utf8 }>(text, out)
                .expect("write to Vec<u8> cannot fail");
        };
        let already_reported = Log::init();
        let mut out = vec![b'{'];
        let mut value = Vec::new();
        for (key, local) in sheet.local_scope.iter() {
            value.clear();
            for name in visitor.exported_names(sheet, local.ref_, css.get(), &already_reported) {
                if !value.is_empty() {
                    value.push(b' ');
                }
                value.extend_from_slice(match *name {
                    ExportedName::Local(ref_) => {
                        (self.mangled_props.get(&ref_)).expect("mangle_local_css names every local")
                    }
                    ExportedName::Global(name) => name,
                });
            }

            if &**key == b"__proto__" {
                out.extend_from_slice(b"[\"__proto__\"]");
            } else {
                quote(key, &mut out);
            }
            out.push(b':');
            quote(&value, &mut out);
            out.push(b',');
        }
        out.push(b'}');
        out.into_boxed_slice()
    }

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
