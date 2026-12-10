use bun_ast::{E, Expr, Loc, Source};
use bun_collections::HashMap;

use crate::Graph::InputFile;
use crate::mal_prelude::*;
use crate::options::{Format, Loader, Target};
use crate::{BundleV2, Error, Index, IndexInt, JSAst};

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
                let stub = stubs.get_or_put((other.get(), target as u8))?;
                if !stub.found_existing {
                    *stub.value_ptr = self.append_js_stub_for_css(other, target)?;
                }
                self.graph.ast.items_import_records_mut()[importer][record].source_index =
                    *stub.value_ptr;
            }
        }
        Ok(())
    }

    fn append_js_stub_for_css(&mut self, css: Index, target: Target) -> Result<Index, Error> {
        let heap = self.graph.heap;
        let loader = self.graph.input_files.items_loader()[css.get() as usize];
        let source: &Source = heap.alloc(Source {
            path: self.graph.input_files.items_source()[css.get() as usize].path,
            index: Index::init(self.graph.input_files.len() as IndexInt),
            ..Default::default()
        });

        let mut options = bun_js_parser::ParserOptions::init(Default::default(), loader);
        options.bundle = true;
        let ast = bun_js_parser::new_lazy_export_ast(
            heap,
            heap.alloc(Default::default()),
            options,
            self.transpiler.log(),
            Expr::init(E::Null {}, Loc { start: 0 }),
            source,
            b"",
        )?;
        let mut ast = JSAst::init(ast.ok_or(Error::ParserError)?);
        ast.target = target;

        self.graph.ast.append(ast)?;
        self.graph.input_files.append(InputFile {
            source: source.clone(),
            loader,
            css_source_index: Some(css),
            ..Default::default()
        })?;
        Ok(source.index)
    }
}
