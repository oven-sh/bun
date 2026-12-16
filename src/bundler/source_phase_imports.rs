//! `import source` and `import.source()` of a WebAssembly file, which is copied as an asset.
//! Bun and Node.js have the syntax, so the import stays and names the copy.
//! For a browser it becomes a plain import of a module that fetches and compiles the copy.

use bstr::ByteSlice;
use bun_ast::{
    ImportPhase, ImportRecordFlags, ImportRecordTag, Index, Loader, SideEffects, Target,
};
use bun_core::strings;
use bun_js_printer::DevServerWasmFile;
use bun_paths::{Path, fs};

use crate::Graph::InputFileFlags;
use crate::bundle_v2::BundleV2;
use crate::chunk::{QueryKind, UniqueKey};
use crate::mal_prelude::*;
use crate::options::{Format, ModuleType};
use crate::{LinkerContext, WrapKind};

const NAMESPACE: &[u8] = b"wasm-source";

/// https://webassembly.github.io/esm-integration/js-api/#parse-a-webassembly-module
const COMPILE_OPTIONS: &str =
    r#"{ builtins: ["js-string"], importedStringConstants: "wasm:js/string-constants" }"#;

/// `link_browser_module` fills in the import and the path.
/// A framework would inline `import.meta.url`, and `--define` may replace a bare `URL`.
/// In Bun, `compileStreaming` does not keep the process alive, so a `file:` URL does without it.
fn browser_module() -> String {
    format!(
        r#"import "bun:wrap";
var path = "";
export default await (async ({{ url }}, g) => {{
  const response = await g.fetch(new g.URL(path, url));
  if (!response.ok) throw new TypeError(`Failed to fetch WebAssembly module "${{response.url}}": ${{response.status}}`);
  const options = {COMPILE_OPTIONS};
  return url.startsWith("http") && response.headers.get("Content-Type") === "application/wasm"
    ? WebAssembly.compileStreaming(response, options)
    : WebAssembly.compile(await response.arrayBuffer(), options);
}})(import.meta, globalThis);
"#
    )
}

/// The server code of a framework runs from memory, and what its build copies is public.
fn inline_module(contents: &[u8]) -> String {
    let base64 = bun_base64::encode_alloc(contents);
    format!(
        "export default new WebAssembly.Module(Uint8Array.fromBase64(\"{}\"), {COMPILE_OPTIONS});\n",
        base64.as_bstr()
    )
}

impl BundleV2<'_> {
    fn is_wasm_file(&self, file: usize) -> bool {
        let files = &self.graph.input_files;
        match files.items_loader()[file] {
            Loader::Wasm => true,
            // `--loader .wasm:file`, and not `with { type: "file" }`.
            Loader::File => {
                files.items_key_loader()[file].is_none()
                    && files.items_source()[file].path.text.ends_with(b".wasm")
            }
            _ => false,
        }
    }

    pub(crate) fn wasm_file_for_dev_server(&self, file: usize) -> Option<DevServerWasmFile> {
        let files = &self.graph.input_files;
        let source = &files.items_source()[file];
        // A file that changed is loaded again without the `type` that it was imported with.
        let has_wasm_bytes =
            files.items_loader()[file] == Loader::File && source.contents.starts_with(b"\0asm");
        if !self.is_wasm_file(file) && !has_wasm_bytes {
            return None;
        }
        // `IS_LOADED_BY_PLUGIN` does not tell of a native plugin.
        let is_on_disk = source.path.is_file() && self.plugins.is_none();
        Some(match self.graph.ast.items_target()[file] {
            Target::Browser => DevServerWasmFile::Fetched,
            _ if is_on_disk => DevServerWasmFile::OnDisk,
            _ => DevServerWasmFile::Base64(bun_base64::encode_alloc(&source.contents)),
        })
    }

    /// Runs when every file is parsed, because an `onLoad` plugin may choose the loader. `validate_imports` reports what this leaves.
    pub(crate) fn bundle_source_phase_imports(&mut self) -> Result<(), crate::Error> {
        if self.graph.estimated_file_loader_count == 0
            || self.transpiler.options.output_format != Format::Esm
        {
            return Ok(());
        }

        let mut imports = Vec::new();
        for (importer, records) in self.graph.ast.items_import_records().iter().enumerate() {
            for (index, record) in records.iter().enumerate() {
                let file = record.source_index;
                if record.phase == ImportPhase::Source
                    && file.is_valid()
                    && self.is_wasm_file(file.get() as usize)
                {
                    imports.push((importer, index, file.get() as usize));
                }
            }
        }

        let mut generated: Vec<(usize, u32)> = Vec::new();
        for (importer, index, file) in imports {
            self.graph.input_files.items_flags_mut()[file] |= InputFileFlags::IS_IMPORTED_AS_SOURCE;
            let module = self.ensure_module_of_source(file, &mut generated)?;
            let record = &mut self.graph.ast.items_import_records_mut()[importer][index];
            record.flags |= ImportRecordFlags::IMPORTS_BUNDLED_SOURCE;
            record.loader = None;
            if let Some(module) = module {
                record.phase = ImportPhase::Evaluation;
                record.source_index = Index::init(module);
            }
        }
        if generated.is_empty() {
            return Ok(());
        }

        self.wait_for_parse();
        if self.transpiler.log().has_errors() {
            return Err(crate::Error::BuildFailed);
        }
        for (file, module) in generated {
            self.graph.input_files.items_side_effects_mut()[module as usize] =
                SideEffects::NoSideEffectsPureData;
            if self.graph.ast.items_target()[file] == Target::Browser {
                self.link_browser_module(module as usize, file);
            }
        }
        Ok(())
    }

    /// In the text, the specifier would go to plugins, and the random placeholder into source maps and minified names.
    fn link_browser_module(&mut self, module: usize, file: usize) {
        if let Some(record) = self.graph.ast.items_import_records_mut()[module].first_mut() {
            record.path = self.graph.input_files.items_source()[file].path;
            record.original_path = b"";
            record.tag = ImportRecordTag::None;
            record.source_index = Index::init(file);
        }
        // The manifest of a page lists the copy only if tree shaking keeps the file.
        self.graph.input_files.items_side_effects_mut()[file] = SideEffects::HasSideEffects;

        let placeholder = self.placeholder_of_copy(file as u32);
        let placeholder: &[u8] = self.graph.heap.alloc_slice_copy(placeholder.as_bytes());
        let parts = self.graph.ast.items_parts()[module].iter();
        let mut statements = parts.flat_map(|part| part.stmts.slice());
        let path = statements.find_map(|it| match it.data {
            bun_ast::StmtData::SLocal(local) => local.decls.first()?.value?.data.as_e_string(),
            _ => None,
        });
        if let Some(mut path) = path {
            path.data = placeholder.into();
        }
    }

    /// `None`: an import of `file` keeps its phase.
    fn ensure_module_of_source(
        &mut self,
        file: usize,
        generated: &mut Vec<(usize, u32)>,
    ) -> Result<Option<u32>, crate::Error> {
        let (sources, targets) = (
            self.graph.input_files.items_source(),
            self.graph.ast.items_target(),
        );
        let target = targets[file];
        if target != Target::Browser && self.framework.is_none() {
            return Ok(None);
        }
        // An entry point with a hashbang resolves in a graph of its own, so one file can have two indices.
        let key = |file: usize| {
            (
                targets[file],
                sources[file].path.namespace,
                sources[file].path.text,
            )
        };
        if let Some(&(_, module)) = generated.iter().find(|it| key(it.0) == key(file)) {
            return Ok(Some(module));
        }

        let text = match target {
            Target::Browser => browser_module(),
            _ => inline_module(&sources[file].contents),
        };
        let name = match &sources[file].path {
            path if path.is_file() => self.path_with_pretty_initialized(path, target)?.pretty,
            path => path.text,
        };
        let mut path = fs::Path::init_with_namespace(name, NAMESPACE);
        path.pretty = self
            .graph
            .heap
            .alloc_slice_copy(&[NAMESPACE, b":", name].concat());
        let mut source = bun_ast::Source {
            path,
            contents: text.into_bytes().into(),
            ..Default::default()
        };
        let module = self.enqueue_parse_task2(
            &mut source,
            Loader::Js,
            target,
            ModuleType::Esm,
            Default::default(),
        )?;
        generated.push((file, module));
        Ok(Some(module))
    }

    /// Makes each import that keeps its phase an external import of the copy. Until now it made the file reachable.
    pub(crate) fn point_source_phase_imports_at_copies(&mut self, reachable: &[Index]) {
        if self.graph.estimated_file_loader_count == 0 {
            return;
        }
        for importer in reachable.iter().map(|it| it.get() as usize) {
            for index in 0..self.graph.ast.items_import_records()[importer].len() {
                let record = &self.graph.ast.items_import_records()[importer][index];
                if record.phase != ImportPhase::Source
                    || !record
                        .flags
                        .contains(ImportRecordFlags::IMPORTS_BUNDLED_SOURCE)
                {
                    continue;
                }
                let file = record.source_index.get();
                let placeholder = self.placeholder_of_copy(file);
                let record = &mut self.graph.ast.items_import_records_mut()[importer][index];
                record.path = fs::Path::init_with_pretty(
                    self.graph.heap.alloc_slice_copy(placeholder.as_bytes()),
                    self.graph.input_files.items_source()[file as usize]
                        .path
                        .pretty,
                );
                record.source_index = Index::INVALID;
                record.flags |= ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS;
            }
        }
    }

    pub(crate) fn placeholder_of_copy(&self, index: u32) -> String {
        // A standalone page holds its assets as `data:` URLs.
        let kind = match self.transpiler.options.compile_mode.is_standalone_html() {
            true => QueryKind::Asset,
            false => QueryKind::ModuleSource,
        };
        let prefix = self.unique_key;
        UniqueKey {
            prefix,
            kind,
            index,
        }
        .to_string()
    }

    /// The prefix and the path that replace `placeholder_of_copy` in a string literal. They resolve against the chunk.
    pub(crate) fn reference_to_copy<'p>(
        &self,
        file: u32,
        public_path: &'p [u8],
        chunk_dir: &[u8],
        copy: &[u8],
    ) -> (&'p [u8], Path) {
        let target = self.graph.ast.items_target()[file as usize];
        let uses_public_path = match target {
            Target::Browser => {
                public_path.starts_with(b"/") || strings::contains(public_path, b"://")
            }
            // That of an executable is the root of its files.
            _ => self.transpiler.options.compile_mode.is_executable(),
        };
        let path = match uses_public_path || chunk_dir.is_empty() {
            true => Path::from(copy),
            false => Path::relative(chunk_dir, copy),
        };
        let mut escaped = Path::from(b"");
        for character in path.into_portable().as_bytes().chars() {
            match character {
                ' '..='~' if !matches!(character, '"' | '\\') => write!(escaped, "{character}"),
                _ => write!(escaped, "{}", character.escape_unicode()),
            }
        }
        (if uses_public_path { public_path } else { b"" }, escaped)
    }
}

/// Runtimes and servers know a WebAssembly file by its extension, and disagree on what these characters mean in a specifier.
pub(crate) fn make_importable(output_path: &mut Vec<u8>) {
    for byte in output_path.iter_mut() {
        if matches!(byte, b'%' | b'#' | b'?') {
            *byte = b'_';
        }
    }
    if !output_path.ends_with(b".wasm") {
        output_path.extend_from_slice(b".wasm");
    }
}

/// The wrapper of a CommonJS file cannot await the module that stands for a source.
pub(crate) fn report_sources_awaited_in_commonjs(c: &LinkerContext, log: &bun_ast::Log) {
    let sources = c.parse_graph().input_files.items_source();
    let checks = c.graph.ast.items_tla_check();
    for file in c.graph.reachable_files.iter().map(|it| it.get() as usize) {
        if c.graph.meta.items_flags()[file].wrap != WrapKind::Cjs {
            continue;
        }
        let mut awaited = file;
        while let parent = checks[awaited].parent as usize
            && checks
                .get(parent)
                .is_some_and(|it| it.depth < checks[awaited].depth)
        {
            awaited = parent;
        }
        if awaited != file && sources[awaited].path.namespace == NAMESPACE {
            let records = &c.graph.ast.items_import_records()[file];
            log.add_range_error_with_notes(
                Some(&sources[file]),
                records[checks[file].import_record_index as usize].range,
                b"This file is bundled as CommonJS, so it cannot depend on \"import source\" in a browser build",
                Box::new([bun_ast::Data {
                    text: b"\"import source\" becomes a top-level await. Use import.source() instead"[..].into(),
                    ..Default::default()
                }]),
            );
        }
    }
}
