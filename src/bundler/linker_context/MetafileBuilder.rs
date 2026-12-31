//! MetafileBuilder generates metafile JSON output compatible with esbuild's format.
//!
//! The metafile format is:
//! ```json
//! {
//!   "inputs": {
//!     "path/to/file.js": {
//!       "bytes": 1234,
//!       "imports": [
//!         { "path": "dependency.js", "kind": "import-statement" },
//!         { "path": "external", "kind": "require-call", "external": true }
//!       ],
//!       "format": "esm"
//!     }
//!   },
//!   "outputs": {
//!     "path/to/output.js": {
//!       "bytes": 5678,
//!       "inputs": {
//!         "path/to/file.js": { "bytesInOutput": 1200 }
//!       },
//!       "imports": [
//!         { "path": "chunk.js", "kind": "import-statement" },
//!         { "path": "external", "kind": "require-call", "external": true }
//!       ],
//!       "exports": ["default", "foo"],
//!       "entryPoint": "path/to/file.js"
//!     }
//!   }
//! }
//! ```

use crate::mal_prelude::*;
use std::io::Write;

use bstr::BStr;
use bun_collections::index_sort;
use bun_collections::{ArrayHashMap, DynamicBitSet, StringHashMap};
use bun_core::fmt as bfmt;
use bun_core::string_joiner::StringJoiner;
use bun_core::strings;
use bun_paths::Path;

use bun_ast::ExportsKind;
use bun_ast::ImportKind;
use bun_ast::{ImportRecord, ImportRecordFlags};
use bun_js_printer::{ExternalImport, PrintResult};

use crate::Graph::InputFileFlags;
use crate::chunk::{
    ChunkOutput, Content as ChunkContent, ReferencePathStyle, SourceMapShiftTracking,
};
use crate::options::{Loader, OutputFile};
use crate::{AdditionalFile, BundleV2, Chunk, CompileResult, Index, LinkerContext};

#[inline]
fn fmt_size(bytes: u64) -> bfmt::SizeFormatter {
    bfmt::size(bytes as usize, Default::default())
}

pub(crate) struct Import<'a> {
    pub(crate) path: &'a [u8],
    pub(crate) kind: ImportKind,
    pub(crate) is_external: bool,
}

impl<'a> Import<'a> {
    /// `None` unless `record` is printed as an import of something that is not in the build.
    pub(crate) fn external(record: &ImportRecord<'a>) -> Option<Self> {
        let is_printed_otherwise = ImportRecordFlags::IS_UNUSED
            | ImportRecordFlags::IS_INTERNAL
            | ImportRecordFlags::IMPORTS_CHUNK;
        let is_external = !record.source_index.is_valid()
            && !record.flags.intersects(is_printed_otherwise)
            && !record.path.is_disabled
            && record.kind != ImportKind::Internal;
        is_external.then_some(Import {
            path: record.path.text,
            kind: record.kind,
            is_external,
        })
    }
}

fn kind_label(kind: ImportKind) -> &'static [u8] {
    match kind {
        ImportKind::AtConditional => ImportKind::At.label(),
        kind => kind.label(),
    }
}

/// See [`crate::options::BundleOptions::metafile_output_dir`].
fn write_output_path(json: &mut Vec<u8>, dir: Option<&Path>, path: &[u8]) -> std::io::Result<()> {
    match dir {
        Some(dir) => write_json_string(json, &Path::resolve(&[dir, path])),
        None => write_json_string(json, path),
    }
}

/// An entry of "outputs".
#[derive(Default)]
pub(crate) struct Output<'a> {
    pub(crate) path: &'a [u8],
    pub(crate) bytes: usize,
    /// With their "bytesInOutput".
    pub(crate) inputs: Vec<(&'a [u8], usize)>,
    pub(crate) imports: Vec<Import<'a>>,
    pub(crate) exports: Vec<&'a [u8]>,
    pub(crate) entry_point: Option<&'a [u8]>,
    pub(crate) css_bundle: Option<&'a [u8]>,
}

impl Output<'_> {
    /// Appends this to the other entries in `json`.
    fn write(&self, json: &mut Vec<u8>, dir: Option<&Path>) -> std::io::Result<()> {
        let comma = |i: usize| if i == 0 { "" } else { "," };

        write!(json, "{}\n    ", comma(json.len()))?;
        write_output_path(json, dir, self.path)?;
        write!(json, ": {{\n      \"bytes\": {}", self.bytes)?;

        json.extend_from_slice(b",\n      \"inputs\": {");
        for (i, (path, bytes)) in self.inputs.iter().enumerate() {
            write!(json, "{}\n        ", comma(i))?;
            write_json_string(json, path)?;
            write!(
                json,
                ": {{\n          \"bytesInOutput\": {bytes}\n        }}"
            )?;
        }

        json.extend_from_slice(b"\n      },\n      \"imports\": [");
        for (i, import) in self.imports.iter().enumerate() {
            write!(json, "{}\n        {{\n          \"path\": ", comma(i))?;
            write_output_path(json, dir.filter(|_| !import.is_external), import.path)?;
            json.extend_from_slice(b",\n          \"kind\": ");
            write_json_string(json, kind_label(import.kind))?;
            if import.is_external {
                json.extend_from_slice(b",\n          \"external\": true");
            }
            json.extend_from_slice(b"\n        }");
        }

        json.extend_from_slice(b"\n      ],\n      \"exports\": [");
        for (i, alias) in self.exports.iter().enumerate() {
            write!(json, "{}\n        ", comma(i))?;
            write_json_string(json, alias)?;
        }
        json.extend_from_slice(if self.exports.is_empty() {
            b"]"
        } else {
            b"\n      ]"
        });

        if let Some(entry_point) = self.entry_point {
            json.extend_from_slice(b",\n      \"entryPoint\": ");
            write_json_string(json, entry_point)?;
        }
        if let Some(css_bundle) = self.css_bundle {
            json.extend_from_slice(b",\n      \"cssBundle\": ");
            write_output_path(json, dir, css_bundle)?;
        }
        json.extend_from_slice(b"\n    }");
        Ok(())
    }
}

/// The metafile of `--no-bundle`.
#[derive(Default)]
pub(crate) struct UnbundledMetafile {
    inputs: Vec<u8>,
    outputs: Vec<u8>,
}

impl UnbundledMetafile {
    pub(crate) fn add(
        &mut self,
        input_path: &[u8],
        bytes: usize,
        output: &Output,
        dir: Option<&Path>,
    ) -> std::io::Result<()> {
        let json = &mut self.inputs;
        json.extend_from_slice(if json.is_empty() {
            b"\n    "
        } else {
            b",\n    "
        });
        write_json_string(json, input_path)?;
        write!(
            json,
            ": {{\n      \"bytes\": {bytes},\n      \"imports\": []\n    }}"
        )?;
        output.write(&mut self.outputs, dir)
    }

    pub(crate) fn done(&self) -> Box<[u8]> {
        strings::concat(&[
            b"{\n  \"inputs\": {",
            &self.inputs,
            b"\n  },\n  \"outputs\": {",
            &self.outputs,
            b"\n  }\n}\n",
        ])
    }
}

/// The key of a file in "inputs". Generated files have none.
fn input_path<'c>(c: &'c LinkerContext, source_index: u32) -> Option<&'c [u8]> {
    let path = &c
        .parse_graph()
        .input_files
        .items_source()
        .get(source_index as usize)?
        .path;
    let is_generated =
        source_index == Index::RUNTIME.get() || path.text.is_empty() || path.pretty.is_empty();
    if is_generated {
        return None;
    }
    if !(c.options.abs_paths.metafile && path.is_file()) {
        return Some(path.pretty);
    }
    // The end of `pretty` tells the modules of one file apart: see `disambiguate_pretty_paths`.
    let suffix = path.ignored_suffix();
    let typed = c.parse_graph().input_files.items_key_loader()[source_index as usize]
        .map(|loader| BundleV2::pretty_path_ending(loader, suffix))
        .filter(|ending| path.pretty.ends_with(ending));
    Some(match typed.as_deref().unwrap_or(suffix) {
        [] => path.text,
        ending => c.arena().alloc_slice_copy(&[path.text, ending].concat()),
    })
}

/// `--compile` embeds them.
fn assets_are_outputs(c: &LinkerContext) -> bool {
    c.options.compile_mode == crate::options::CompileMode::None
}

/// The copy that the "file" loader made of an input.
pub(crate) fn asset_of<'c>(c: &'c LinkerContext, source_index: u32) -> Option<&'c OutputFile> {
    let additional_files = c.parse_graph().input_files.items_additional_files();
    match *additional_files.get(source_index as usize)?.last()? {
        AdditionalFile::OutputFile(index) => c.graph.additional_output_files.get(index as usize),
        AdditionalFile::SourceIndex(_) => None,
    }
}

/// The length of `code` once the final paths are in it.
fn accurate_final_byte_count(
    c: &LinkerContext,
    chunk: &Chunk,
    chunks: &[Chunk],
    code: &[u8],
) -> crate::Result<usize> {
    if c.options.compile_mode.is_standalone_html() || !strings::contains(code, c.unique_key_prefix)
    {
        return Ok(code.len());
    }
    let mut j = StringJoiner::default();
    j.push_cloned(code);
    let mut output = ChunkOutput {
        intermediate_output: c.break_output_into_pieces(j, chunks.len() as u32),
        ..Default::default()
    };
    let code = output.code(
        None,
        c.bundle,
        &c.graph,
        &c.options_for_chunk(chunk).public_path,
        chunk,
        chunks,
        None,
        ReferencePathStyle::for_chunk(chunk, c.resolver.opts.compile),
        SourceMapShiftTracking::Disabled,
    )?;
    Ok(code.buffer.len())
}

/// Runs after the chunk's output is emitted: "bytes" is only known then.
fn output_for_chunk<'c>(
    c: &'c LinkerContext,
    chunk: &'c Chunk,
    compile_results: &'c [CompileResult],
    entry_tail_imports: &'c [ExternalImport],
    chunks: &'c [Chunk],
) -> crate::Result<Output<'c>> {
    let mut bytes_in_output = ArrayHashMap::<u32, usize>::new();
    for &source_index in chunk.files_with_parts_in_chunk.keys() {
        bytes_in_output.put(source_index, 0);
    }
    if !matches!(chunk.content, ChunkContent::Html) {
        for result in compile_results {
            let bytes = accurate_final_byte_count(c, chunk, chunks, result.code())?;
            let before = bytes_in_output.get(&result.source_index()).copied();
            bytes_in_output.put(result.source_index(), before.unwrap_or(0) + bytes);
        }
    }

    let chunk_imports = chunk.cross_chunk_imports.iter().filter_map(|import| {
        Some(Import {
            path: &chunks.get(import.chunk_index as usize)?.final_rel_path,
            kind: import.import_kind,
            is_external: false,
        })
    });
    // What the printers wrote, in the order of the code. esbuild does not merge the entries of one path either.
    let mut imports: Vec<Import> = chunk_imports.collect();
    let mut add_external = |path: &'c [u8], kind| {
        imports.push(Import {
            path,
            kind,
            is_external: true,
        })
    };
    for result in compile_results {
        match result {
            CompileResult::Javascript {
                result: PrintResult::Result(js),
                ..
            } => (js.external_imports.iter()).for_each(|it| add_external(&it.path, it.kind)),
            CompileResult::Css {
                result: Ok(css), ..
            } => (css.external_imports.iter()).for_each(|it| add_external(&it.path, it.kind)),
            // A page lists nothing: not its chunks, and so not the tags that it keeps either.
            _ => {}
        }
    }
    (entry_tail_imports.iter()).for_each(|it| add_external(&it.path, it.kind));

    let mut output = Output {
        path: &chunk.final_rel_path,
        bytes: chunk.final_output_size,
        inputs: (bytes_in_output.keys().iter().zip(bytes_in_output.values()))
            .filter_map(|(&source_index, &bytes)| Some((input_path(c, source_index)?, bytes)))
            .collect(),
        imports,
        ..Default::default()
    };
    if chunk.entry_point.is_entry_point() {
        let source_index = chunk.entry_point.source_index();
        let aliases = c.graph.meta.items_sorted_and_filtered_export_aliases();
        output.exports = aliases[source_index as usize]
            .iter()
            .map(|alias| &**alias)
            .collect();
        output.entry_point = input_path(c, source_index);
    }
    if let ChunkContent::Javascript(js) = &chunk.content {
        let css_chunk = js.css_chunks.first().and_then(|&i| chunks.get(i as usize));
        output.css_bundle = css_chunk.map(|chunk| &*chunk.final_rel_path);
    }
    Ok(output)
}

fn output_for_asset<'c>(c: &'c LinkerContext, asset: &'c OutputFile) -> Output<'c> {
    let source_index = asset.source_index.get().map(crate::output_file::Index::get);
    Output {
        path: &asset.dest_path,
        bytes: asset.size,
        inputs: Vec::from_iter(source_index.and_then(|i| Some((input_path(c, i)?, asset.size)))),
        entry_point: source_index
            .filter(|_| asset.output_kind == crate::options::OutputKind::EntryPoint)
            .and_then(|i| input_path(c, i)),
        ..Default::default()
    }
}

/// Assembles the final metafile JSON.
/// Called after `generate_chunks_in_parallel` has emitted every chunk's output.
/// Chunk references (unique_keys) are resolved to their final output paths.
/// The caller is responsible for freeing the returned slice.
pub(crate) fn generate(c: &LinkerContext, chunks: &[Chunk]) -> crate::Result<Box<[u8]>> {
    let mut j = StringJoiner::default();
    // errdefer j.deinit() — handled by Drop

    j.push_static(b"{\n  \"inputs\": {");

    // Collect all input files that are reachable
    let mut first_input = true;
    let output_dir = c.bundle.transpiler().options.metafile_output_dir();
    let parse_graph = c.parse_graph();
    let sources = parse_graph.input_files.items_source();
    let loaders = parse_graph.input_files.items_loader();
    let import_records_list = c.graph.ast.items_import_records();
    let is_imported_as_source = |i: usize| {
        parse_graph.input_files.items_flags()[i].contains(InputFileFlags::IS_IMPORTED_AS_SOURCE)
    };

    // Iterate through all files in chunks to collect unique source indices
    let mut seen_sources = DynamicBitSet::init_empty(sources.len())?;

    // Mark all files that appear in chunks
    for chunk in chunks.iter() {
        for &source_index in chunk.files_with_parts_in_chunk.keys() {
            if (source_index as usize) < sources.len() {
                seen_sources.set(source_index as usize);
            }
        }
    }
    // ...and live files that contribute no code to any chunk (every part
    // tree-shaken), which esbuild lists too. A copied file is not live, but it has an output.
    for source_index in c.graph.reachable_files.iter() {
        let i = source_index.get() as usize;
        if i < sources.len()
            && (c.graph.files_live.is_set(i)
                || sources[i].path.namespace == crate::resolve_import::DISABLED_NAMESPACE
                || is_imported_as_source(i)
                || (assets_are_outputs(c) && asset_of(c, i as u32).is_some()))
        {
            seen_sources.set(i);
        }
    }

    // A split `import()` / `require()` record names its target's chunk
    // (`compute_cross_chunk_dependencies`); "entryPoint" adds the input.
    let mut entry_of_chunk: StringHashMap<u32> = StringHashMap::default();
    for chunk in chunks.iter() {
        if chunk.entry_point.is_entry_point() && !chunk.unique_key.is_empty() {
            entry_of_chunk.put(chunk.unique_key, chunk.entry_point.source_index());
        }
    }

    let mut output_of_unique_key: StringHashMap<&[u8]> = StringHashMap::default();
    for chunk in chunks {
        output_of_unique_key.put(chunk.unique_key, &chunk.final_rel_path);
    }
    let asset_keys = parse_graph
        .input_files
        .items_unique_key_for_additional_file();
    for (source_index, unique_key) in asset_keys.iter().enumerate() {
        if let Some(asset) = asset_of(c, source_index as u32) {
            output_of_unique_key.put(unique_key, &asset.dest_path);
        }
    }

    let mut file_of_source_import: StringHashMap<u32> = StringHashMap::default();
    for i in (0..sources.len() as u32).filter(|&i| is_imported_as_source(i as usize)) {
        file_of_source_import.put(&c.bundle.placeholder_of_copy(i), i);
    }

    // A file that is bundled for the server and for a page has a source for each, and one entry in "inputs".
    let mut sources_of_path: StringHashMap<Vec<u32>> = StringHashMap::default();
    for i in 0..sources.len() as u32 {
        if seen_sources.is_set(i as usize)
            && c.css_source_index(i).is_none()
            && let Some(path) = input_path(c, i)
        {
            sources_of_path.get_or_put(path).value_ptr.push(i);
        }
    }

    // Write inputs, entry points first. The order of source indices varies between builds.
    let inputs = (parse_graph.entry_points.iter()).chain(c.graph.reachable_files.iter());
    for source_index in inputs.map(|index| index.get()) {
        if !seen_sources.is_set(source_index as usize) {
            continue;
        }
        seen_sources.unset(source_index as usize);

        let Some(path) = input_path(c, source_index) else {
            continue;
        };
        let same_path = sources_of_path.get(path).map_or(&[][..], Vec::as_slice);
        if same_path.first() != Some(&source_index) {
            continue;
        }

        if !first_input {
            j.push_static(b",");
        }
        first_input = false;

        j.push_static(b"\n    ");
        {
            let mut buf: Vec<u8> = Vec::new();
            write!(
                buf,
                "{}",
                bfmt::format_json_string_utf8(path, Default::default())
            )?;
            j.push_owned(buf.into_boxed_slice());
        }
        {
            let mut buf: Vec<u8> = Vec::new();
            // The contents of an asset have moved to its output file.
            let bytes = same_path
                .iter()
                .map(|&i| match sources[i as usize].contents.len() {
                    0 => asset_of(c, i).map_or(0, |asset| asset.size),
                    bytes => bytes,
                });
            write!(buf, ": {{\n      \"bytes\": {}", bytes.max().unwrap_or(0))?;
            j.push_owned(buf.into_boxed_slice());
        }

        // Write imports
        j.push_static(b",\n      \"imports\": [");
        let mut written: Vec<Vec<u8>> = Vec::new();
        for &same in same_path {
            let Some(import_records) = import_records_list.get(same as usize) else {
                continue;
            };
            let written_before = written.len();
            for record in import_records.as_slice() {
                if record.kind == ImportKind::Internal {
                    continue;
                }

                let mut import = b"\n        {\n          \"path\": ".to_vec();
                // Bundled imports use the target source's pretty path (same string as the
                // "inputs" key). `record.path.text` is unreliable here: dedup can set
                // `source_index` without rewriting the path. Externals/chunk refs fall through.
                let wasm_file = file_of_source_import.get(record.path.text).copied();
                let imported = wasm_file.unwrap_or_else(|| record.source_index.get());
                let import_path = input_path(c, imported).unwrap_or(record.path.text);
                // The import of a copied file keeps its query.
                let unique_key = strings::split_any(import_path, b"?#")
                    .next()
                    .filter(|key| !key.is_empty());
                match unique_key.and_then(|key| output_of_unique_key.get(key)) {
                    Some(path) => write_output_path(&mut import, output_dir.as_ref(), path)?,
                    None => write_json_string(&mut import, import_path)?,
                }
                import.extend_from_slice(b",\n          \"kind\": \"");
                import.extend_from_slice(kind_label(record.kind));
                import.extend_from_slice(b"\"");

                // Add "original" field if different from path
                if !record.original_path.is_empty() && record.original_path != import_path {
                    import.extend_from_slice(b",\n          \"original\": ");
                    write_json_string(&mut import, record.original_path)?;
                }

                if record.flags.contains(ImportRecordFlags::IMPORTS_CHUNK)
                    && let Some(&entry_point) = entry_of_chunk.get(record.path.text)
                    && let Some(entry_path) = input_path(c, entry_point)
                {
                    import.extend_from_slice(b",\n          \"entryPoint\": ");
                    write_json_string(&mut import, entry_path)?;
                }

                // Add "external": true for external imports
                if wasm_file.is_none()
                    && (record
                        .flags
                        .contains(ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS)
                        || !record.source_index.is_valid())
                {
                    import.extend_from_slice(b",\n          \"external\": true");
                }

                let loader = loaders.get(record.source_index.get() as usize).copied();
                write_with(
                    &mut import,
                    &crate::bundle_v2::api::JSBundler::with_of(record.attributes),
                    loader,
                )?;

                import.extend_from_slice(b"\n        }");
                // The other sources of the path have most imports in common with the first.
                if !written[..written_before].contains(&import) {
                    written.push(import);
                }
            }
        }
        for (i, import) in written.into_iter().enumerate() {
            if i > 0 {
                j.push_static(b",");
            }
            j.push_owned(import.into_boxed_slice());
        }
        j.push_static(b"\n      ]");

        // Write format based on exports_kind (esm vs cjs detection)
        let loader = loaders[source_index as usize];
        let format: Option<&'static [u8]> = match loader {
            Loader::Js | Loader::Jsx | Loader::Ts | Loader::Tsx => 'blk: {
                let exports_kind = c.graph.ast.items_exports_kind();
                if (source_index as usize) < exports_kind.len() {
                    break 'blk match exports_kind[source_index as usize] {
                        ExportsKind::Cjs | ExportsKind::EsmWithDynamicFallbackFromCjs => {
                            Some(b"cjs" as &[u8])
                        }
                        ExportsKind::Esm | ExportsKind::EsmWithDynamicFallback => Some(b"esm"),
                        ExportsKind::None => None, // Unknown format, don't emit
                    };
                }
                None
            }
            Loader::Json => Some(b"json"),
            Loader::Css | Loader::LocalCss | Loader::GlobalCss => Some(b"css"),
            _ => None,
        };
        if let Some(fmt) = format {
            j.push_static(b",\n      \"format\": \"");
            j.push_static(fmt);
            j.push_static(b"\"");
        }

        j.push_static(b"\n    }");
    }

    j.push_static(b"\n  },\n  \"outputs\": {");

    let mut outputs = Vec::new();
    let mut entry_tail_imports = c.entry_tail_imports.iter();
    for (chunk, results) in c.printed_chunks(chunks) {
        let tail_imports = entry_tail_imports.next().map_or(&[][..], |it| it);
        if !chunk.final_rel_path.is_empty() {
            output_for_chunk(c, chunk, results, tail_imports, chunks)?
                .write(&mut outputs, output_dir.as_ref())?;
        }
    }
    if assets_are_outputs(c) {
        // Files with the same name and contents have one output.
        let mut paths = bun_hash::FxHashSet::default();
        for asset in &c.graph.additional_output_files {
            if paths.insert(&asset.dest_path) {
                output_for_asset(c, asset).write(&mut outputs, output_dir.as_ref())?;
            }
        }
    }
    debug_assert!(
        c.unique_key_prefix.is_empty() || !strings::contains(&outputs, c.unique_key_prefix),
        "a placeholder is in the outputs of the metafile"
    );
    j.push_owned(outputs.into_boxed_slice());

    j.push_static(b"\n  }\n}\n");

    Ok(j.done())
}

/// The attributes of an import. Without any, the type of an imported data file.
pub(crate) fn write_with(
    json: &mut Vec<u8>,
    attributes: &[(Vec<u8>, Vec<u8>)],
    loader: Option<Loader>,
) -> std::io::Result<()> {
    let attributes = match (attributes, loader) {
        ([], Some(loader @ (Loader::Json | Loader::Toml | Loader::Text))) => {
            &[(b"type".to_vec(), loader.type_attribute().into())]
        }
        ([], _) => return Ok(()),
        _ => attributes,
    };
    json.extend_from_slice(b",\n          \"with\": { ");
    for (i, (key, value)) in attributes.iter().enumerate() {
        if i > 0 {
            json.extend_from_slice(b", ");
        }
        write_json_string(json, key)?;
        json.extend_from_slice(b": ");
        write_json_string(json, value)?;
    }
    json.extend_from_slice(b" }");
    Ok(())
}

fn write_json_string(writer: &mut impl Write, str: &[u8]) -> std::io::Result<()> {
    write!(
        writer,
        "{}",
        bfmt::format_json_string_utf8(str, Default::default())
    )
}

// ──────────────────────────────────────────────────────────────────────────
// Minimal dynamic JSON value tree for `generate_markdown`.
//
// `generate_markdown` re-parses the metafile JSON as a dynamic tree.
// The crates available here (`bun_parsers::json`) only expose an
// AST-expr parser, so a small self-contained Value/parser is provided below
// covering exactly the subset the metafile format uses.
// ──────────────────────────────────────────────────────────────────────────

enum JsonValue {
    Null,
    Bool(bool),
    Integer(i64),
    /// The metafile only ever reads integers (byte counts), so a float is
    /// validated and otherwise ignored.
    Float,
    String(Box<[u8]>),
    Array(Vec<JsonValue>),
    Object(JsonObject),
}

impl JsonValue {
    fn get(&self, key: &[u8]) -> Option<&JsonValue> {
        match self {
            JsonValue::Object(object) => object.get(key),
            _ => None,
        }
    }
}

/// The path and kind of the imports of an output that are not external.
fn chunk_imports(output: &JsonValue) -> impl Iterator<Item = (&[u8], &[u8])> {
    let imports = match output.get(b"imports") {
        Some(JsonValue::Array(imports)) => &imports[..],
        _ => &[],
    };
    imports.iter().filter_map(|import| {
        let (JsonValue::String(path), JsonValue::String(kind)) =
            (import.get(b"path")?, import.get(b"kind")?)
        else {
            return None;
        };
        import
            .get(b"external")
            .is_none()
            .then_some((&**path, &**kind))
    })
}

#[derive(Default)]
struct JsonObject {
    entries: Vec<(Box<[u8]>, JsonValue)>,
}

impl JsonObject {
    fn get(&self, key: &[u8]) -> Option<&JsonValue> {
        self.entries
            .iter()
            .find(|(k, _)| &k[..] == key)
            .map(|(_, v)| v)
    }
    fn contains(&self, key: &[u8]) -> bool {
        self.entries.iter().any(|(k, _)| &k[..] == key)
    }
    fn count(&self) -> usize {
        self.entries.len()
    }
    fn iter(&self) -> impl Iterator<Item = (&[u8], &JsonValue)> {
        self.entries.iter().map(|(k, v)| (&k[..], v))
    }
}

struct JsonParser<'a> {
    input: &'a [u8],
    pos: usize,
}

impl<'a> JsonParser<'a> {
    fn parse(input: &'a [u8]) -> Result<JsonValue, ()> {
        let mut p = JsonParser { input, pos: 0 };
        p.skip_ws();
        let v = p.parse_value()?;
        p.skip_ws();
        if p.pos != p.input.len() {
            return Err(());
        }
        Ok(v)
    }

    fn skip_ws(&mut self) {
        while self.pos < self.input.len()
            && matches!(self.input[self.pos], b' ' | b'\t' | b'\n' | b'\r')
        {
            self.pos += 1;
        }
    }

    fn peek(&self) -> Option<u8> {
        self.input.get(self.pos).copied()
    }

    fn expect(&mut self, c: u8) -> Result<(), ()> {
        if self.peek() == Some(c) {
            self.pos += 1;
            Ok(())
        } else {
            Err(())
        }
    }

    fn parse_value(&mut self) -> Result<JsonValue, ()> {
        match self.peek().ok_or(())? {
            b'{' => self.parse_object(),
            b'[' => self.parse_array(),
            b'"' => Ok(JsonValue::String(self.parse_string()?)),
            b't' => {
                if self.input[self.pos..].starts_with(b"true") {
                    self.pos += 4;
                    Ok(JsonValue::Bool(true))
                } else {
                    Err(())
                }
            }
            b'f' => {
                if self.input[self.pos..].starts_with(b"false") {
                    self.pos += 5;
                    Ok(JsonValue::Bool(false))
                } else {
                    Err(())
                }
            }
            b'n' => {
                if self.input[self.pos..].starts_with(b"null") {
                    self.pos += 4;
                    Ok(JsonValue::Null)
                } else {
                    Err(())
                }
            }
            b'-' | b'0'..=b'9' => self.parse_number(),
            _ => Err(()),
        }
    }

    fn parse_object(&mut self) -> Result<JsonValue, ()> {
        self.expect(b'{')?;
        let mut obj = JsonObject::default();
        self.skip_ws();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(JsonValue::Object(obj));
        }
        loop {
            self.skip_ws();
            let key = self.parse_string()?;
            self.skip_ws();
            self.expect(b':')?;
            self.skip_ws();
            let val = self.parse_value()?;
            obj.entries.push((key, val));
            self.skip_ws();
            match self.peek() {
                Some(b',') => {
                    self.pos += 1;
                }
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(JsonValue::Object(obj));
                }
                _ => return Err(()),
            }
        }
    }

    fn parse_array(&mut self) -> Result<JsonValue, ()> {
        self.expect(b'[')?;
        let mut arr = Vec::new();
        self.skip_ws();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(JsonValue::Array(arr));
        }
        loop {
            self.skip_ws();
            arr.push(self.parse_value()?);
            self.skip_ws();
            match self.peek() {
                Some(b',') => {
                    self.pos += 1;
                }
                Some(b']') => {
                    self.pos += 1;
                    return Ok(JsonValue::Array(arr));
                }
                _ => return Err(()),
            }
        }
    }

    fn parse_string(&mut self) -> Result<Box<[u8]>, ()> {
        self.expect(b'"')?;
        let mut out: Vec<u8> = Vec::new();
        while let Some(c) = self.peek() {
            self.pos += 1;
            match c {
                b'"' => return Ok(out.into_boxed_slice()),
                b'\\' => {
                    let esc = self.peek().ok_or(())?;
                    self.pos += 1;
                    match esc {
                        b'"' => out.push(b'"'),
                        b'\\' => out.push(b'\\'),
                        b'/' => out.push(b'/'),
                        b'b' => out.push(0x08),
                        b'f' => out.push(0x0C),
                        b'n' => out.push(b'\n'),
                        b'r' => out.push(b'\r'),
                        b't' => out.push(b'\t'),
                        b'u' => {
                            let mut cp = u32::from(
                                bun_core::fmt::parse_hex4(&self.input[self.pos..]).ok_or(())?,
                            );
                            self.pos += 4;
                            // Handle surrogate pair (cp/lo are \uHHHH-parsed so <=0xFFFF, cast is lossless)
                            if bun_core::strings::u16_is_lead(cp as u16)
                                && self.input[self.pos..].starts_with(b"\\u")
                                && self.pos + 6 <= self.input.len()
                            {
                                let lo = bun_core::fmt::parse_hex4(&self.input[self.pos + 2..])
                                    .ok_or(())?;
                                if let Some(full) =
                                    bun_core::strings::decode_surrogate_pair(cp as u16, lo)
                                {
                                    self.pos += 6;
                                    cp = full;
                                }
                            }
                            match char::from_u32(cp) {
                                Some(ch) => {
                                    let mut buf = [0u8; 4];
                                    out.extend_from_slice(ch.encode_utf8(&mut buf).as_bytes());
                                }
                                None => out.extend_from_slice(b"\xEF\xBF\xBD"),
                            }
                        }
                        _ => return Err(()),
                    }
                }
                _ => out.push(c),
            }
        }
        Err(())
    }

    fn parse_number(&mut self) -> Result<JsonValue, ()> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.pos += 1;
        }
        let mut is_float = false;
        if self.peek() == Some(b'.') {
            is_float = true;
            self.pos += 1;
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            is_float = true;
            self.pos += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        let s = &self.input[start..self.pos];
        if is_float {
            bun_core::fmt::parse_f64(s).ok_or(())?;
            Ok(JsonValue::Float)
        } else {
            Ok(JsonValue::Integer(
                bun_core::fmt::parse_int::<i64>(s, 10).map_err(|_| ())?,
            ))
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// generate_markdown helper structs.
// Lifetime <'a> ties borrowed slices to the parsed JSON value's lifetime.
// ──────────────────────────────────────────────────────────────────────────

struct InputFileInfo<'a> {
    path: &'a [u8],
    bytes_in_output: u64,
    is_node_modules: bool,
    format: &'a [u8],
}

struct ModuleSize<'a> {
    path: &'a [u8],
    bytes: u64,
}

struct ImportedByInfo<'a> {
    path: &'a [u8],
    count: usize,
}

struct PathOnly<'a> {
    path: &'a [u8],
}

/// The target of an `inputs[..].imports[..]` edge and whether the edge is external.
/// A split `import()` / `require()` has the output chunk in "path" and `"external": true`;
/// its "entryPoint" is the bundled input it loads, so it is reported as that input.
fn import_target(imp: &JsonObject) -> (Option<&JsonValue>, bool) {
    match imp.get(b"entryPoint") {
        Some(entry_point) => (Some(entry_point), false),
        None => (
            imp.get(b"path"),
            matches!(imp.get(b"external"), Some(JsonValue::Bool(true))),
        ),
    }
}

/// Generates a markdown visualization of the module graph from metafile JSON.
/// This is a post-processing step that parses the JSON and produces LLM-friendly output.
/// Designed to help diagnose bundle bloat, dependency chains, and entry point analysis.
/// The caller is responsible for freeing the returned slice.
#[optimize(size)]
pub fn generate_markdown(metafile_json: &[u8]) -> crate::Result<Box<[u8]>> {
    let root = match JsonParser::parse(metafile_json) {
        Ok(v) => v,
        Err(_) => return Err(crate::Error::InvalidJSON),
    };

    let JsonValue::Object(root_obj) = &root else {
        return Err(crate::Error::InvalidJSON);
    };

    let mut md: Vec<u8> = Vec::new();
    // errdefer md.deinit() — handled by Drop

    // Get inputs and outputs
    let Some(inputs) = root_obj.get(b"inputs") else {
        return Err(crate::Error::InvalidJSON);
    };
    let Some(outputs) = root_obj.get(b"outputs") else {
        return Err(crate::Error::InvalidJSON);
    };

    let (JsonValue::Object(inputs_obj), JsonValue::Object(outputs_obj)) = (inputs, outputs) else {
        return Err(crate::Error::InvalidJSON);
    };

    // Header
    md.extend_from_slice(b"# Bundle Analysis Report\n\n");
    md.extend_from_slice(b"This report helps identify bundle size issues, dependency bloat, and optimization opportunities.\n\n");

    // Table of Contents for easy navigation
    md.extend_from_slice(b"## Table of Contents\n\n");
    md.extend_from_slice(b"- [Quick Summary](#quick-summary)\n");
    md.extend_from_slice(
        b"- [Largest Modules by Output Contribution](#largest-modules-by-output-contribution)\n",
    );
    md.extend_from_slice(b"- [Entry Point Analysis](#entry-point-analysis)\n");
    md.extend_from_slice(b"- [Dependency Chains](#dependency-chains)\n");
    md.extend_from_slice(b"- [Full Module Graph](#full-module-graph)\n");
    md.extend_from_slice(b"- [Raw Data for Searching](#raw-data-for-searching)\n\n");
    md.extend_from_slice(b"---\n\n");

    // ==================== SUMMARY ====================
    md.extend_from_slice(b"## Quick Summary\n\n");

    let mut total_output_bytes: u64 = 0;
    let mut esm_count: u32 = 0;
    let mut cjs_count: u32 = 0;
    let mut json_count: u32 = 0;
    let mut external_count: u32 = 0;
    let mut node_modules_count: u32 = 0;
    let mut node_modules_bytes: u64 = 0;

    // Build a map of module path -> bytesInOutput (bytes contributed to output)
    // This aggregates from all outputs since a module may appear in multiple chunks
    let mut bytes_in_output: StringHashMap<u64> = StringHashMap::default();

    // First pass through outputs to collect bytesInOutput for each module
    for (_, out_value) in outputs_obj.iter() {
        let JsonValue::Object(output) = out_value else {
            continue;
        };

        if let Some(output_inputs) = output.get(b"inputs") {
            if let JsonValue::Object(oi_obj) = output_inputs {
                for (module_path, module_info) in oi_obj.iter() {
                    if let JsonValue::Object(mi_obj) = module_info {
                        if let Some(bio) = mi_obj.get(b"bytesInOutput") {
                            if let JsonValue::Integer(bio_int) = bio {
                                let bytes_val: u64 = u64::try_from(*bio_int).expect("int cast");
                                *bytes_in_output.entry_ref(module_path).or_default() += bytes_val;
                            }
                        }
                    }
                }
            }
        }
    }

    // Build reverse dependency map: who imports each file?
    // Also collect input file data for sorting
    let mut input_files: Vec<InputFileInfo> = Vec::new();

    let mut imported_by: StringHashMap<Vec<&[u8]>> = StringHashMap::default();

    // Second pass: collect all input file info and build reverse dependency map
    for (path, input) in inputs_obj.iter() {
        let JsonValue::Object(input_obj) = input else {
            continue;
        };

        let is_node_modules = strings::index_of(path, b"node_modules").is_some();
        let module_bytes = bytes_in_output.get(path).copied().unwrap_or(0);

        let mut info = InputFileInfo {
            path,
            bytes_in_output: module_bytes,
            is_node_modules,
            format: b"",
        };

        if is_node_modules {
            node_modules_bytes += module_bytes;
            node_modules_count += 1;
        }

        if let Some(format) = input_obj.get(b"format") {
            if let JsonValue::String(format_str) = format {
                info.format = format_str;
                if &format_str[..] == b"esm" {
                    esm_count += 1;
                } else if &format_str[..] == b"cjs" {
                    cjs_count += 1;
                } else if &format_str[..] == b"json" {
                    json_count += 1;
                }
            }
        }

        // Build reverse dependency map
        if let Some(imps) = input_obj.get(b"imports") {
            if let JsonValue::Array(imps_arr) = imps {
                for imp in imps_arr.iter() {
                    if let JsonValue::Object(imp_obj) = imp {
                        let (imp_path, is_external) = import_target(imp_obj);
                        if is_external {
                            external_count += 1;
                            continue;
                        }
                        if let Some(imp_path) = imp_path {
                            if let JsonValue::String(target) = imp_path {
                                // Try to find the matching input key for this import
                                // The import path may be absolute while input keys are relative
                                // Or it may be a relative path like "../utils/logger.js"
                                let target: &[u8] = target;

                                // First, try exact match
                                let mut matched_key: Option<&[u8]> = None;
                                if inputs_obj.contains(target) {
                                    matched_key = Some(target);
                                } else {
                                    // Try matching by basename or suffix
                                    for (input_key, _) in inputs_obj.iter() {
                                        // Check if target ends with the input key
                                        if let Some(before) = target.strip_suffix(input_key) {
                                            if (before.last()).is_none_or(|&b| bun_paths::is_sep(b))
                                            {
                                                matched_key = Some(input_key);
                                                break;
                                            }
                                        }
                                        // Also check if input_key ends with target (for relative paths)
                                        // e.g., target="../utils/logger.js" might match "src/utils/logger.js"
                                        if strings::index_of(target, b"..").is_some() {
                                            // This is a relative path, try matching just the filename parts
                                            let target_base = bun_paths::basename(target);
                                            let key_base = bun_paths::basename(input_key);
                                            if target_base == key_base {
                                                // Check if paths share common suffix
                                                let target_without_dots = strip_parent_refs(target);
                                                if input_key.ends_with(target_without_dots) {
                                                    matched_key = Some(input_key);
                                                    break;
                                                }
                                            }
                                        }
                                    }
                                }

                                if let Some(key) = matched_key {
                                    imported_by.entry_ref(key).or_default().push(path);
                                }
                            }
                        }
                    }
                }
            }
        }

        input_files.push(info);
    }

    // Count outputs and entry points
    let mut entry_point_count: u32 = 0;
    let mut chunk_count: u32 = 0;
    let imported_chunks: bun_hash::FxHashSet<&[u8]> = (outputs_obj.iter())
        .flat_map(|(_, output)| chunk_imports(output))
        .map(|(path, _)| path)
        .collect();
    for (path, out_value) in outputs_obj.iter() {
        if let JsonValue::Object(out_obj) = out_value {
            if let Some(bytes) = out_obj.get(b"bytes") {
                if let JsonValue::Integer(bytes_int) = bytes {
                    total_output_bytes += u64::try_from(*bytes_int).expect("int cast");
                }
            }
            if out_obj.get(b"entryPoint").is_some() {
                entry_point_count += 1;
            } else if imported_chunks.contains(path) {
                chunk_count += 1;
            }
        }
    }

    // Summary table
    md.extend_from_slice(b"| Metric | Value |\n");
    md.extend_from_slice(b"|--------|-------|\n");
    writeln!(
        md,
        "| Total output size | {} |",
        fmt_size(total_output_bytes)
    )?;
    writeln!(md, "| Input modules | {} |", inputs_obj.count())?;
    if entry_point_count > 0 {
        writeln!(md, "| Entry points | {} |", entry_point_count)?;
    }
    if chunk_count > 0 {
        writeln!(md, "| Code-split chunks | {} |", chunk_count)?;
    }
    if node_modules_count > 0 {
        writeln!(
            md,
            "| node_modules contribution | {} files ({}) |",
            node_modules_count,
            fmt_size(node_modules_bytes)
        )?;
    }
    if esm_count > 0 {
        writeln!(md, "| ESM modules | {} |", esm_count)?;
    }
    if cjs_count > 0 {
        writeln!(md, "| CommonJS modules | {} |", cjs_count)?;
    }
    if json_count > 0 {
        writeln!(md, "| JSON files | {} |", json_count)?;
    }
    if external_count > 0 {
        writeln!(md, "| External imports | {} |", external_count)?;
    }

    // ==================== LARGEST MODULES (BLOAT ANALYSIS) ====================
    md.extend_from_slice(b"\n## Largest Modules by Output Contribution\n\n");
    md.extend_from_slice(b"Modules sorted by bytes contributed to the output bundle. Large modules may indicate bloat.\n\n");

    // Sort by bytes_in_output descending
    index_sort::sort_slice_by(&mut input_files, |a, b| {
        b.bytes_in_output.cmp(&a.bytes_in_output)
    });

    md.extend_from_slice(b"| Output Bytes | % of Total | Module | Format |\n");
    md.extend_from_slice(b"|--------------|------------|--------|--------|\n");

    let max_to_show: usize = 20;
    for (i, info) in input_files.iter().enumerate() {
        if i >= max_to_show {
            break;
        }
        if info.bytes_in_output == 0 {
            break; // Skip modules with no output contribution
        }
        let pct = if total_output_bytes > 0 {
            (info.bytes_in_output as f64) / (total_output_bytes as f64) * 100.0
        } else {
            0.0
        };
        writeln!(
            md,
            "| {} | {:.1}% | `{}` | {} |",
            fmt_size(info.bytes_in_output),
            pct,
            BStr::new(info.path),
            BStr::new(if !info.format.is_empty() {
                info.format
            } else {
                b"-"
            }),
        )?;
    }

    // Count remaining modules with non-zero contribution
    let mut remaining_count: usize = 0;
    if input_files.len() > max_to_show {
        for info in &input_files[max_to_show..] {
            if info.bytes_in_output > 0 {
                remaining_count += 1;
            }
        }
    }
    if remaining_count > 0 {
        write!(
            md,
            "\n*...and {} more modules with output contribution*\n",
            remaining_count
        )?;
    }

    // ==================== ENTRY POINT ANALYSIS ====================
    md.extend_from_slice(b"\n## Entry Point Analysis\n\n");
    md.extend_from_slice(
        b"Each entry point and the total code it loads (including shared chunks).\n\n",
    );

    for (output_path, out_value) in outputs_obj.iter() {
        let JsonValue::Object(output) = out_value else {
            continue;
        };

        let Some(entry_point) = output.get(b"entryPoint") else {
            continue;
        };
        let JsonValue::String(entry_point_str) = entry_point else {
            continue;
        };

        write!(md, "### Entry: `{}`\n\n", BStr::new(entry_point_str))?;

        // Output file info
        writeln!(md, "**Output file**: `{}`", BStr::new(output_path))?;

        if let Some(bytes) = output.get(b"bytes") {
            if let JsonValue::Integer(bytes_int) = bytes {
                writeln!(
                    md,
                    "**Bundle size**: {}",
                    fmt_size(u64::try_from(*bytes_int).expect("int cast"))
                )?;
            }
        }

        // CSS bundle
        if let Some(css_bundle) = output.get(b"cssBundle") {
            if let JsonValue::String(css_str) = css_bundle {
                writeln!(md, "**CSS bundle**: `{}`", BStr::new(css_str))?;
            }
        }

        // Exports
        if let Some(exports) = output.get(b"exports") {
            if let JsonValue::Array(exports_arr) = exports {
                if !exports_arr.is_empty() {
                    md.extend_from_slice(b"**Exports**: ");
                    let mut first = true;
                    let max_exports: usize = 10;
                    for (i, exp) in exports_arr.iter().enumerate() {
                        if i >= max_exports {
                            write!(md, " ...+{} more", exports_arr.len() - max_exports)?;
                            break;
                        }
                        if let JsonValue::String(exp_str) = exp {
                            if !first {
                                md.extend_from_slice(b", ");
                            }
                            first = false;
                            write!(md, "`{}`", BStr::new(exp_str))?;
                        }
                    }
                    md.extend_from_slice(b"\n");
                }
            }
        }

        // Chunk dependencies
        for (i, (path, kind)) in chunk_imports(out_value).enumerate() {
            if i == 0 {
                md.extend_from_slice(b"\n**Loads these chunks** (code-splitting):\n");
            }
            write!(md, "- `{}` (", BStr::new(path))?;
            if let Some(&JsonValue::Integer(bytes)) =
                outputs_obj.get(path).and_then(|it| it.get(b"bytes"))
            {
                write!(md, "{}, ", fmt_size(bytes.unsigned_abs()))?;
            }
            writeln!(md, "{})", BStr::new(kind))?;
        }

        // Modules bundled into this entry
        if let Some(output_inputs) = output.get(b"inputs") {
            if let JsonValue::Object(oi_obj) = output_inputs {
                if oi_obj.count() > 0 {
                    md.extend_from_slice(b"\n**Bundled modules** (sorted by contribution):\n\n");
                    md.extend_from_slice(b"| Bytes | Module |\n");
                    md.extend_from_slice(b"|-------|--------|\n");

                    // Collect and sort by size
                    let mut module_sizes: Vec<ModuleSize> = Vec::new();

                    for (module_path, module_info) in oi_obj.iter() {
                        if let JsonValue::Object(mi_obj) = module_info {
                            if let Some(bio) = mi_obj.get(b"bytesInOutput") {
                                if let JsonValue::Integer(bio_int) = bio {
                                    module_sizes.push(ModuleSize {
                                        path: module_path,
                                        bytes: u64::try_from(*bio_int).expect("int cast"),
                                    });
                                }
                            }
                        }
                    }

                    index_sort::sort_slice_by(&mut module_sizes, |a, b| b.bytes.cmp(&a.bytes));

                    let max_modules: usize = 15;
                    for (i, ms) in module_sizes.iter().enumerate() {
                        if i >= max_modules {
                            break;
                        }
                        writeln!(md, "| {} | `{}` |", fmt_size(ms.bytes), BStr::new(ms.path))?;
                    }
                    if module_sizes.len() > max_modules {
                        write!(
                            md,
                            "\n*...and {} more modules*\n",
                            module_sizes.len() - max_modules
                        )?;
                    }
                }
            }
        }

        md.extend_from_slice(b"\n");
    }

    // ==================== DEPENDENCY CHAINS (WHY IS THIS INCLUDED?) ====================
    md.extend_from_slice(b"## Dependency Chains\n\n");
    md.extend_from_slice(b"For each module, shows what files import it. Use this to understand why a module is included.\n\n");

    // Show modules that are imported by many files (potential optimization targets)
    let mut highly_imported: Vec<ImportedByInfo> = Vec::new();

    for (key, value) in imported_by.iter() {
        highly_imported.push(ImportedByInfo {
            path: key,
            count: value.len(),
        });
    }

    index_sort::sort_slice_by(&mut highly_imported, |a, b| b.count.cmp(&a.count));

    // Show most commonly imported modules
    if !highly_imported.is_empty() {
        md.extend_from_slice(b"### Most Commonly Imported Modules\n\n");
        md.extend_from_slice(
            b"Modules imported by many files. Extracting these to shared chunks may help.\n\n",
        );
        md.extend_from_slice(b"| Import Count | Module | Imported By |\n");
        md.extend_from_slice(b"|--------------|--------|-------------|\n");

        let max_common: usize = 15;
        for (i, hi) in highly_imported.iter().enumerate() {
            if i >= max_common {
                break;
            }
            if hi.count < 2 {
                break; // Only show if imported by 2+ files
            }

            write!(md, "| {} | `{}` | ", hi.count, BStr::new(hi.path))?;

            // Show first few importers
            if let Some(importers) = imported_by.get(hi.path) {
                let max_importers: usize = 3;
                for (j, importer) in importers.iter().enumerate() {
                    if j >= max_importers {
                        write!(md, "+{} more", importers.len() - max_importers)?;
                        break;
                    }
                    if j > 0 {
                        md.extend_from_slice(b", ");
                    }
                    write!(md, "`{}`", BStr::new(importer))?;
                }
            }
            md.extend_from_slice(b" |\n");
        }
    }

    // ==================== FULL MODULE GRAPH ====================
    md.extend_from_slice(b"\n## Full Module Graph\n\n");
    md.extend_from_slice(b"Complete dependency information for each module.\n\n");

    // Sort inputs alphabetically for easier navigation
    let mut sorted_paths: Vec<PathOnly> = Vec::new();

    for (key, _) in inputs_obj.iter() {
        sorted_paths.push(PathOnly { path: key });
    }

    index_sort::sort_slice_by(&mut sorted_paths, |a, b| a.path.cmp(b.path));

    for sp in sorted_paths.iter() {
        let input_path = sp.path;
        let Some(input) = inputs_obj.get(input_path) else {
            continue;
        };
        let JsonValue::Object(input_obj) = input else {
            continue;
        };

        write!(md, "### `{}`\n\n", BStr::new(input_path))?;

        // Show bytes contributed to output
        if let Some(contrib) = bytes_in_output.get(input_path) {
            if *contrib > 0 {
                writeln!(md, "- **Output contribution**: {}", fmt_size(*contrib))?;
            }
        }

        if let Some(format) = input_obj.get(b"format") {
            if let JsonValue::String(format_str) = format {
                writeln!(md, "- **Format**: {}", BStr::new(format_str))?;
            }
        }

        // Who imports this file?
        if let Some(importers) = imported_by.get(input_path) {
            write!(md, "- **Imported by** ({} files):", importers.len())?;
            if importers.len() <= 5 {
                for importer in importers.iter() {
                    write!(md, " `{}`", BStr::new(importer))?;
                }
            } else {
                for importer in importers.iter().take(5) {
                    write!(md, " `{}`", BStr::new(importer))?;
                }
                write!(md, " +{} more", importers.len() - 5)?;
            }
            md.extend_from_slice(b"\n");
        } else {
            // This is likely an entry point
            md.extend_from_slice(b"- **Imported by**: (entry point or orphan)\n");
        }

        // What does this file import?
        if let Some(imps) = input_obj.get(b"imports") {
            if let JsonValue::Array(imps_arr) = imps {
                if !imps_arr.is_empty() {
                    md.extend_from_slice(b"- **Imports**:\n");
                    for imp in imps_arr.iter() {
                        if let JsonValue::Object(imp_obj) = imp {
                            let (path, is_external) = import_target(imp_obj);
                            let Some(path) = path else {
                                continue;
                            };
                            let Some(kind) = imp_obj.get(b"kind") else {
                                continue;
                            };
                            let (JsonValue::String(path_str), JsonValue::String(kind_str)) =
                                (path, kind)
                            else {
                                continue;
                            };

                            let original: Option<&[u8]> = 'blk: {
                                if let Some(orig) = imp_obj.get(b"original") {
                                    if let JsonValue::String(orig_str) = orig {
                                        break 'blk Some(orig_str);
                                    }
                                }
                                None
                            };

                            // Get output contribution of imported file if available
                            let imported_contrib: Option<u64> = if !is_external {
                                bytes_in_output.get(&path_str[..]).copied()
                            } else {
                                None
                            };

                            if is_external {
                                if let Some(orig) = original {
                                    writeln!(
                                        md,
                                        "  - `{}` ({}, **external**, specifier: `{}`)",
                                        BStr::new(path_str),
                                        BStr::new(kind_str),
                                        BStr::new(orig)
                                    )?;
                                } else {
                                    writeln!(
                                        md,
                                        "  - `{}` ({}, **external**)",
                                        BStr::new(path_str),
                                        BStr::new(kind_str)
                                    )?;
                                }
                            } else if let Some(contrib) = imported_contrib {
                                if contrib > 0 {
                                    if let Some(orig) = original {
                                        writeln!(
                                            md,
                                            "  - `{}` ({}, contributes {}, specifier: `{}`)",
                                            BStr::new(path_str),
                                            BStr::new(kind_str),
                                            fmt_size(contrib),
                                            BStr::new(orig)
                                        )?;
                                    } else {
                                        writeln!(
                                            md,
                                            "  - `{}` ({}, contributes {})",
                                            BStr::new(path_str),
                                            BStr::new(kind_str),
                                            fmt_size(contrib)
                                        )?;
                                    }
                                } else {
                                    if let Some(orig) = original {
                                        writeln!(
                                            md,
                                            "  - `{}` ({}, specifier: `{}`)",
                                            BStr::new(path_str),
                                            BStr::new(kind_str),
                                            BStr::new(orig)
                                        )?;
                                    } else {
                                        writeln!(
                                            md,
                                            "  - `{}` ({})",
                                            BStr::new(path_str),
                                            BStr::new(kind_str)
                                        )?;
                                    }
                                }
                            } else {
                                if let Some(orig) = original {
                                    writeln!(
                                        md,
                                        "  - `{}` ({}, specifier: `{}`)",
                                        BStr::new(path_str),
                                        BStr::new(kind_str),
                                        BStr::new(orig)
                                    )?;
                                } else {
                                    writeln!(
                                        md,
                                        "  - `{}` ({})",
                                        BStr::new(path_str),
                                        BStr::new(kind_str)
                                    )?;
                                }
                            }

                            // Show import attributes if present
                            if let Some(with) = imp_obj.get(b"with") {
                                if let JsonValue::Object(with_obj) = with {
                                    if let Some(type_val) = with_obj.get(b"type") {
                                        if let JsonValue::String(type_str) = type_val {
                                            writeln!(
                                                md,
                                                "    - with type: `{}`",
                                                BStr::new(type_str)
                                            )?;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        md.extend_from_slice(b"\n");
    }

    // ==================== RAW DATA FOR SEARCHING ====================
    md.extend_from_slice(b"## Raw Data for Searching\n\n");
    md.extend_from_slice(b"This section contains raw, grep-friendly data. Use these patterns:\n");
    md.extend_from_slice(b"- `[MODULE:` - Find all modules\n");
    md.extend_from_slice(b"- `[OUTPUT_BYTES:` - Find output contribution for each module\n");
    md.extend_from_slice(b"- `[IMPORT:` - Find all import relationships\n");
    md.extend_from_slice(b"- `[IMPORTED_BY:` - Find reverse dependencies\n");
    md.extend_from_slice(b"- `[ENTRY:` - Find entry points\n");
    md.extend_from_slice(b"- `[EXTERNAL:` - Find external imports\n");
    md.extend_from_slice(b"- `[NODE_MODULES:` - Find node_modules files\n\n");

    // All modules with output contribution
    md.extend_from_slice(b"### All Modules\n\n");
    md.extend_from_slice(b"```\n");
    for info in input_files.iter() {
        writeln!(md, "[MODULE: {}]", BStr::new(info.path))?;
        if info.bytes_in_output > 0 {
            writeln!(
                md,
                "[OUTPUT_BYTES: {} = {} bytes]",
                BStr::new(info.path),
                info.bytes_in_output
            )?;
        }
        if !info.format.is_empty() {
            writeln!(
                md,
                "[FORMAT: {} = {}]",
                BStr::new(info.path),
                BStr::new(info.format)
            )?;
        }
        if info.is_node_modules {
            writeln!(md, "[NODE_MODULES: {}]", BStr::new(info.path))?;
        }
    }
    md.extend_from_slice(b"```\n\n");

    // All import relationships
    md.extend_from_slice(b"### All Imports\n\n");
    md.extend_from_slice(b"```\n");
    for (source_path, input2) in inputs_obj.iter() {
        let JsonValue::Object(input2_obj) = input2 else {
            continue;
        };

        if let Some(imps) = input2_obj.get(b"imports") {
            if let JsonValue::Array(imps_arr) = imps {
                for imp in imps_arr.iter() {
                    if let JsonValue::Object(imp_obj) = imp {
                        let (imp_path, is_ext) = import_target(imp_obj);

                        if let Some(imp_path) = imp_path {
                            if let JsonValue::String(imp_path_str) = imp_path {
                                if is_ext {
                                    writeln!(
                                        md,
                                        "[EXTERNAL: {} imports {}]",
                                        BStr::new(source_path),
                                        BStr::new(imp_path_str)
                                    )?;
                                } else {
                                    writeln!(
                                        md,
                                        "[IMPORT: {} -> {}]",
                                        BStr::new(source_path),
                                        BStr::new(imp_path_str)
                                    )?;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    md.extend_from_slice(b"```\n\n");

    // All reverse dependencies (imported by)
    md.extend_from_slice(b"### Reverse Dependencies (Imported By)\n\n");
    md.extend_from_slice(b"```\n");
    for (target, importers) in imported_by.iter() {
        for importer in importers.iter() {
            writeln!(
                md,
                "[IMPORTED_BY: {} <- {}]",
                BStr::new(target),
                BStr::new(importer)
            )?;
        }
    }
    md.extend_from_slice(b"```\n\n");

    // Entry points
    md.extend_from_slice(b"### Entry Points\n\n");
    md.extend_from_slice(b"```\n");
    for (output_path2, output2) in outputs_obj.iter() {
        let JsonValue::Object(output2_obj) = output2 else {
            continue;
        };

        if let Some(ep) = output2_obj.get(b"entryPoint") {
            if let JsonValue::String(ep_str) = ep {
                let mut size: u64 = 0;
                if let Some(bytes) = output2_obj.get(b"bytes") {
                    if let JsonValue::Integer(bytes_int) = bytes {
                        size = u64::try_from(*bytes_int).expect("int cast");
                    }
                }
                writeln!(
                    md,
                    "[ENTRY: {} -> {} ({} bytes)]",
                    BStr::new(ep_str),
                    BStr::new(output_path2),
                    size
                )?;
            }
        }
    }
    md.extend_from_slice(b"```\n\n");

    // node_modules summary
    if node_modules_count > 0 {
        md.extend_from_slice(b"### node_modules Summary\n\n");
        md.extend_from_slice(b"```\n");
        for info in input_files.iter() {
            if info.is_node_modules && info.bytes_in_output > 0 {
                writeln!(
                    md,
                    "[NODE_MODULES: {} (contributes {} bytes)]",
                    BStr::new(info.path),
                    info.bytes_in_output
                )?;
            }
        }
        md.extend_from_slice(b"```\n");
    }

    Ok(md.into_boxed_slice())
}

/// Strips leading "../" sequences from a relative path.
/// e.g., "../utils/logger.js" -> "utils/logger.js"
fn strip_parent_refs(path: &[u8]) -> &[u8] {
    let mut result = path;
    while let Some(rest) = result.strip_prefix(b"../") {
        result = rest;
    }
    // Also handle ./ prefix
    while let Some(rest) = result.strip_prefix(b"./") {
        result = rest;
    }
    result
}
