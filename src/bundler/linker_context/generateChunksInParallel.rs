use crate::mal_prelude::*;
use bun_sort::{SharedSort, SortByNumber};
use core::sync::atomic::{AtomicBool, Ordering};
use std::borrow::Cow;
use std::io::Write as _;

use bun_collections::AutoBitSet;
use bun_collections::StringArrayHashMap;
use bun_collections::StringHashMap;
use bun_core::String as BunString;
use bun_core::strings;
use bun_paths as path;

use crate::Chunk;
use crate::Index;
use crate::analyze_transpiled_module;
use crate::cheap_prefix_normalizer;
use crate::chunk::{
    ChunkOutput, ReferencePathStyle, SourceMapShiftTracking, split_compile_results,
};
use crate::options;
use crate::options::Loader;
use crate::source_map::SidecarLink;

use crate::CompileResult;
use crate::LinkerContext;
use crate::linker_context::find_duplicate_css_rules::remove_duplicate_css_rules;
use crate::linker_context::generate_compile_result_for_css_chunk::{
    generate_compile_result_for_css_chunk, nest_external_imports,
};
use crate::linker_context::generate_compile_result_for_html_chunk::generate_compile_result_for_html_chunk;
use crate::linker_context::generate_compile_result_for_js_chunk::generate_compile_result_for_js_chunk;
use crate::linker_context::metafile_builder::asset_of;
use crate::linker_context::output_file_list_builder::OutputFileList as OutputFileListBuilder;
use crate::linker_context::post_process_css_chunk::post_process_css_chunk;
use crate::linker_context::post_process_html_chunk::post_process_html_chunk;
use crate::linker_context::post_process_js_chunk::{exports_of_bundle, post_process_js_chunk};
use crate::linker_context::static_route_visitor::StaticRouteVisitor;
use crate::linker_context::write_output_files_to_disk::write_output_files_to_disk;
use crate::thread_pool::Worker;

use crate::bytecode_order::Goal;
use crate::bytecode_sidecar::EXTENSION as BYTECODE_EXTENSION;

// `Chunk.final_rel_path` is an owned `Box<[u8]>`; assignments
// below move the boxed buffer directly — no lifetime promotion needed.
use crate::linker_context_mod::debug;

/// Returns the compile results of every chunk, in chunk order. `outputs` may omit trailing HTML chunks.
pub(crate) fn generate_compile_results<'a>(
    c: &mut LinkerContext<'_, 'a>,
    log: &bun_ast::Log,
    chunks: &mut [Chunk<'a>],
    outputs: &mut [ChunkOutput<'_, 'a>],
) -> Vec<CompileResult> {
    c.mangle_local_css();

    {
        // TODO: instead of running a renamer per chunk, run it per file
        debug!(" START {} renamers", chunks.len());
        if c.graph.code_splitting && !c.options.minify_identifiers {
            crate::linker_context::cross_chunk_names::assign_unminified(c, chunks);
        }
        if !c.options.minify_identifiers {
            c.renamer_rows =
                crate::linker_context::rename_symbols_in_chunk::renamer_rows(c, chunks);
        }
        let symbols = crate::linker_context::rename_symbols_in_chunk::collect_symbols(c, chunks);
        c.worker_pool().each_iter(
            &*c,
            |c, ((chunk, output), batches)| {
                c.generate_js_renamer(chunk, &core::mem::take(batches), output)
            },
            outputs.len(),
            chunks.iter().zip(outputs.iter_mut()).zip(symbols).rev(),
        );
        if !c.options.minify_identifiers {
            // Top-level names are final; name each file's nested scopes in
            // parallel.
            let mut tasks =
                crate::linker_context::rename_symbols_in_chunk::nested_rename_tasks(outputs);
            c.worker_pool().each_ptr(
                (&*c, &*outputs),
                crate::linker_context::rename_symbols_in_chunk::run_nested_rename_task,
                &mut tasks,
            );
            for task in tasks {
                if let (crate::bun_renamer::ChunkRenamer::Number(r), Some(names)) =
                    (&mut outputs[task.chunk_index as usize].renamer, task.names)
                {
                    r.absorb(names);
                }
            }
            for output in outputs.iter_mut() {
                output.nested_scopes_to_rename = Vec::new();
            }
            crate::linker_context::rename_symbols_in_chunk::log_renamer_tables(chunks, outputs);
        }
        if c.graph.code_splitting {
            if c.options.minify_identifiers {
                // Counts are in; name the cross-chunk bindings, pin them, then
                // let every chunk name the rest.
                crate::linker_context::cross_chunk_names::assign_minified(c, chunks, outputs);
                c.worker_pool().each_ptr(
                    (),
                    |(), output, _| LinkerContext::finish_js_renamer(&mut output.renamer),
                    outputs,
                );
            }
            crate::linker_context::cross_chunk_names::apply_to_clauses(c, chunks);
        }
        debug!("  DONE {} renamers", chunks.len());
    }

    if c.options.input_source_maps {
        c.finish_loading_input_source_maps(log);
    }

    if !c.source_maps.line_offsets.is_empty() || !c.source_maps.slow_line_offsets.is_empty() {
        debug!(" START {} source maps (line offset)", chunks.len());
        let column = c.graph.files.items_line_offset_table_mut();
        c.source_maps.line_offsets.finish(column);
        c.source_maps.slow_line_offsets.finish(column);
        debug!("  DONE {} source maps (line offset)", chunks.len());
    }

    let mut total_count: usize = 0;
    for chunk in chunks.iter_mut() {
        if let crate::chunk::Content::Css(css) = &mut chunk.content {
            let targets = c.css_targets(chunk.entry_point.source_index());
            nest_external_imports(c, &targets, log, &mut css.imports_in_chunk_in_order);
        }
        total_count += chunk.content.compile_result_count();
    }

    let mut compile_results: Vec<CompileResult> =
        (0..total_count).map(|_| CompileResult::default()).collect();

    debug!(" START {} compiling part ranges", total_count);
    let mut tasks: Vec<_> = split_compile_results(chunks, &mut compile_results)
        .enumerate()
        .flat_map(|(chunk_index, mut rest)| {
            let (c, chunk, len) = (&*c, &chunks[chunk_index], rest.len());
            core::iter::from_fn(move || {
                let first = len - rest.len();
                let mut files = (first..len).map_while(|i| file_of_compile_result(chunk, i));
                let count = c.files_in_task(total_count, &mut files);
                Some(CompileTask {
                    chunk_index,
                    first,
                    results: rest.split_off_mut(..count)?,
                })
            })
        })
        .collect();
    let large = LargeTasks::take_from(c, chunks, &mut tasks);
    c.worker_pool().each_iter(
        (&*c, &*chunks, &*outputs, large),
        |(c, chunks, outputs, large), own| {
            for task in core::iter::from_fn(|| large.pop()).chain([core::mem::take(own)]) {
                for (i, result) in (task.first..).zip(task.results) {
                    *result = generate_compile_result(c, chunks, outputs, task.chunk_index, i);
                }
            }
        },
        tasks.len(),
        tasks.into_iter(),
    );
    debug!("  DONE {} compiling part ranges", total_count);

    if !c.source_maps.quoted_contents.is_empty() || c.options.input_source_maps {
        debug!(" START {} source maps (quoted contents)", chunks.len());
        let column = c.graph.files.items_quoted_source_contents_mut();
        c.source_maps.quoted_contents.finish(column);
        c.source_maps.late_quoted_contents.finish(column);
        debug!("  DONE {} source maps (quoted contents)", chunks.len());
    }

    compile_results
}

/// Some consecutive compile results of a chunk.
#[derive(Default)]
struct CompileTask<'r> {
    chunk_index: usize,
    first: usize,
    results: &'r mut [CompileResult],
}

/// A wrapped file is one task however large it is. If that starts last, every other thread waits for it.
struct LargeTasks<'r> {
    by_size: bun_threading::Guarded<Vec<(usize, CompileTask<'r>)>>,
    /// Keeps thousands of tiny tasks from queueing on the lock.
    is_drained: AtomicBool,
}

impl<'r> LargeTasks<'r> {
    /// Leaves an empty task in the place of each, so that as many threads start.
    fn take_from(c: &LinkerContext, chunks: &[Chunk], tasks: &mut [CompileTask<'r>]) -> Self {
        const MIN_SIZE: usize = 128 * 1024;
        let file_of = |it: &CompileTask| file_of_compile_result(&chunks[it.chunk_index], it.first);
        let mut by_size = Vec::new();
        for tasks_of_file in
            tasks.chunk_by_mut(|a, b| a.chunk_index == b.chunk_index && file_of(a) == file_of(b))
        {
            let size = file_of(&tasks_of_file[0]).map_or(0, |file| {
                c.get_source(file.get()).contents.len() / tasks_of_file.len()
            });
            if size >= MIN_SIZE {
                by_size.extend((tasks_of_file.iter_mut()).map(|it| (size, core::mem::take(it))));
            }
        }
        by_size.shared_sort_by_key(|it| it.0);
        Self {
            is_drained: AtomicBool::new(by_size.is_empty()),
            by_size: bun_threading::Guarded::new(by_size),
        }
    }

    fn pop(&self) -> Option<CompileTask<'r>> {
        if self.is_drained.load(Ordering::SeqCst) {
            return None;
        }
        let mut by_size = self.by_size.lock();
        let (_, task) = by_size.pop()?;
        self.is_drained.store(by_size.is_empty(), Ordering::SeqCst);
        Some(task)
    }
}

/// For the dev server: `outputs[0]` belongs to its JavaScript chunk, and the others to CSS chunks.
pub(crate) fn post_process_css_chunks<'r, 'a: 'r>(
    c: &LinkerContext<'_, 'a>,
    chunks: &[Chunk<'a>],
    outputs: &mut [ChunkOutput<'r, 'a>],
    compile_results: &'r mut [CompileResult],
) {
    // The JavaScript chunk is skipped: the dev server takes the code of each part instead of one file.
    // This is so that when hot-module updates happen, we can:
    //
    // - Reuse unchanged parts to assemble the full bundle if Cmd+R is used in the browser
    // - Send only the newly changed code through a socket.
    // - Use IncrementalGraph to have full knowledge of referenced CSS files.
    //
    // When this isn't the initial bundle, concatenation as usual would produce a
    // broken module. It is DevServer's job to create and send HMR patches.
    debug!(" START {} postprocess chunks", outputs.len() - 1);
    let mut tasks = chunk_tasks(chunks, outputs, compile_results);
    let js_results = core::mem::take(&mut tasks[0].compile_results);
    tasks[0].output.compile_results = js_results;
    c.worker_pool().each_ptr(
        (c, chunks),
        |&(c, chunks), task, i| {
            let (mut worker, chunk) = (Worker::get(c.bundle), &chunks[1 + i]);
            let output = task.assign_compile_results(&mut worker, c, chunk);
            panic_on_error(post_process_css_chunk(c, chunks, chunk, output));
        },
        &mut tasks[1..],
    );
    debug!("  DONE {} postprocess chunks", outputs.len() - 1);
}

pub(crate) fn generate_chunks_in_parallel<'a>(
    c: &mut LinkerContext<'_, 'a>,
    log: &bun_ast::Log,
    chunks: &mut [Chunk<'a>],
) -> crate::Result<Vec<options::OutputFile>> {
    let _trace = bun_core::perf::trace("Bundler.generateChunksInParallel");

    let mut outputs: Vec<_> = chunks.iter().map(|_| ChunkOutput::default()).collect();
    let mut compile_results = generate_compile_results(c, log, chunks, &mut outputs);

    // A part that failed to print (e.g. a deeply nested AST) fails the build instead of truncating the output.
    let mut had_print_error = false;
    // Without code splitting a file is printed once per chunk that includes it; report each file once.
    let mut reported_sources = AutoBitSet::init_empty(c.parse_graph().input_files.len())?;
    for compile_result in &compile_results {
        let message: Cow<'static, [u8]> = match compile_result {
            CompileResult::Javascript {
                result: bun_js_printer::PrintResult::Err(err),
                ..
            } => match err {
                bun_js_printer::Error::StackOverflow => Cow::Borrowed(
                    b"Maximum call stack size exceeded while generating code for this file"
                        .as_slice(),
                ),
                &bun_js_printer::Error::AssignmentToMacroResult(loc) => {
                    let source = c.get_source(compile_result.source_index());
                    bun_js_parser::log_assignment_to_macro_result(log, source, loc);
                    had_print_error = true;
                    continue;
                }
                err => Cow::Owned(
                    format!("Failed to generate code for this file ({})", err.name()).into_bytes(),
                ),
            },
            CompileResult::Css {
                result: Err(err), ..
            } => Cow::Owned(
                format!("Failed to generate CSS for this file ({})", err.name()).into_bytes(),
            ),
            _ => continue,
        };
        had_print_error = true;
        let source_index = compile_result.source_index();
        let source = if source_index != Index::INVALID.get() {
            if reported_sources.is_set(source_index as usize) {
                continue;
            }
            reported_sources.set(source_index as usize);
            Some(c.get_source(source_index))
        } else {
            None
        };
        log.add_error(source, bun_ast::Loc::EMPTY, message);
    }
    if had_print_error {
        return Err(crate::Error::PrintError);
    }
    drop(reported_sources);

    debug!(" START {} postprocess chunks", chunks.len());
    c.worker_pool().each_ptr(
        (&*c, &*chunks),
        generate_chunk,
        &mut chunk_tasks(chunks, &mut outputs, &mut compile_results),
    );
    debug!("  DONE {} postprocess chunks", chunks.len());

    // TODO: enforceNoCyclicChunkImports()
    {
        let mut path_names_map: StringHashMap<u32> = StringHashMap::default();

        // Chunk indices.
        let mut duplicates_map: StringArrayHashMap<Vec<usize>> = StringArrayHashMap::default();
        let mut has_unusable_output_path = false;
        // Without an output directory the paths are only returned, so they can have any length.
        let opens_output_paths =
            !c.resolver.opts.output_dir.is_empty() || c.options.compile_mode.is_executable();

        // Compute the final hashes of each chunk, then use those to create the final
        // paths of each chunk.
        let hashes = c.final_chunk_hashes(chunks, &outputs)?;
        for index in 0..chunks.len() {
            let chunk = &mut chunks[index];
            chunk.template.placeholder.hash = Some(hashes[index]);

            let mut rel_path: Vec<u8> = Vec::new();
            // Use the byte-writer (`PathTemplate::print`) directly —
            // routing through `Display`/`write!` goes via `from_utf8_lossy`,
            // which would replace non-UTF-8 dir bytes with U+FFFD and corrupt
            // the output path.
            // Disk output sanitizes leading `..`; `--compile` keeps it so
            // runtime bunfs references to out-of-root entrypoints resolve.
            chunk
                .template
                .print(&mut rel_path, !c.options.compile_mode.is_executable())
                .expect("write to Vec<u8>");
            path::to_portable_in_place::<u8>(&mut rel_path);

            // A `./[dir]/…` template with `[dir] == "."` yields `././x.js`,
            // which importers of the chunk would copy verbatim.
            while let Some(i) = strings::index_of(&rel_path, b"/./") {
                rel_path.drain(i..i + 2);
            }

            let input: &[u8] = c.parse_graph().input_files.items_source()
                [chunk.entry_point.source_index() as usize]
                .path
                .pretty;
            if opens_output_paths && !chunk.template.check_output_path(log, input, &rel_path) {
                has_unusable_output_path = true;
                continue;
            }

            let claimed = path_names_map.get_or_put(&rel_path);
            if claimed.found_existing {
                let first = *claimed.value_ptr as usize;
                // `bun build --app` names a style sheet by its content, so equal ones are one file.
                if c.framework.is_some()
                    && hashes[first] == hashes[index]
                    && matches!(chunks[first].content, crate::chunk::Content::Css(_))
                    && matches!(chunks[index].content, crate::chunk::Content::Css(_))
                {
                    chunks[index].final_rel_path = rel_path.into_boxed_slice();
                    continue;
                }
                let dup = duplicates_map.get_or_put(&rel_path);
                if !dup.found_existing {
                    dup.value_ptr.push(first);
                }
                dup.value_ptr.push(index);
                continue;
            }
            *claimed.value_ptr = index as u32;

            chunk.final_rel_path = rel_path.into_boxed_slice();
        }

        // For a script with a `.map` file, `--outfile` is a template.
        if let [chunk] = chunks
            && !(chunk.content.is_javascript() && c.options.source_maps.has_external_files())
            && let Some(path) = c.bundle.transpiler().options.outfile_path()
        {
            chunk.final_rel_path = path;
        }

        if duplicates_map.count() > 0 {
            let mut msg: Vec<u8> = Vec::new();
            // errdefer msg.deinit() — handled by Drop

            let mut entry_naming: Option<&[u8]> = None;
            let mut chunk_naming: Option<&[u8]> = None;
            let mut asset_naming: Option<&[u8]> = None;

            writeln!(&mut msg, "Multiple files share the same output path")?;

            let kinds = c.graph.files.items_entry_point_kind();

            for (key, dup) in duplicates_map
                .keys()
                .iter()
                .zip(duplicates_map.values().iter())
            {
                writeln!(&mut msg, "  {}:", bstr::BStr::new(key))?;
                for chunk in dup.iter().map(|&index| &chunks[index]) {
                    if chunk.entry_point.is_entry_point() {
                        if kinds[chunk.entry_point.source_index() as usize]
                            == EntryPoint::Kind::UserSpecified
                        {
                            entry_naming = Some(&chunk.template.data);
                        } else {
                            chunk_naming = Some(&chunk.template.data);
                        }
                    } else {
                        asset_naming = Some(&chunk.template.data);
                    }

                    let source_index = chunk.entry_point.source_index();
                    let file: &bun_ast::Source =
                        &c.parse_graph().input_files.items_source()[source_index as usize];
                    writeln!(
                        &mut msg,
                        "    from input {}",
                        bstr::BStr::new(&file.path.pretty)
                    )?;
                }
            }

            log.add_error(None, bun_ast::Loc::EMPTY, msg);

            for (name, template) in [
                ("entry", entry_naming),
                ("chunk", chunk_naming),
                ("asset", asset_naming),
            ] {
                let Some(template) = template else { continue };

                let mut text: Vec<u8> = Vec::new();
                if crate::options::path_template_hash_len(template).is_some() {
                    write!(
                        &mut text,
                        "{} naming is '{}'; these inputs produce identical content",
                        name,
                        bstr::BStr::new(template),
                    )?;
                } else {
                    write!(
                        &mut text,
                        "{} naming is '{}', consider adding '[hash]' to make filenames unique",
                        name,
                        bstr::BStr::new(template),
                    )?;
                }
                log.add_msg(bun_ast::Msg {
                    kind: bun_ast::Kind::Note,
                    data: bun_ast::Data {
                        text: Cow::Owned(text),
                        ..Default::default()
                    },
                    ..Default::default()
                });
            }

            return Err(crate::Error::DuplicateOutputPath);
        }

        if has_unusable_output_path {
            return Err(crate::Error::BuildFailed);
        }
    }

    // After final_rel_path is computed for all chunks, fix up module_info
    // cross-chunk import specifiers. During printing, cross-chunk imports use
    // unique_key placeholders as paths. Now that final paths are known, replace
    // those placeholders with the resolved paths and serialize.
    let external_string_table = (c.options.generate_bytecode_cache
        && c.options.compile_mode.is_executable())
    .then(crate::bundle_v2::dispatch::EncoderStringTableHandle::new);
    // A payload order file: every chunk's bytecode goes into one payload laid out by it, encoded after the chunk loop
    // (the layout wants the chunks in load order, which is only known then).
    // `--bytecode-order` / `compile.bytecodeOrder`, read when the bundle started (`BundleV2::init`).
    let bytecode_order = if external_string_table.is_none() {
        None
    } else {
        c.bundle.bytecode_order.as_ref()
    };
    // (chunk index, its `Bytecode` output file, the URL its bytecode is keyed on), for `bytecode_order`.
    let mut linked_bytecode_chunks: Vec<(usize, u32, BunString)> = Vec::new();
    let mut module_info_strings = analyze_transpiled_module::ModuleInfoSlotTableBuilder::default();
    // (`prelinked_module_graph` blob, chunk index of each graph module), when one was built.
    let mut prelinked_graph: Option<(Vec<u8>, Vec<u32>)> = None;
    if c.options.generates_module_info() {
        let external_string_table = external_string_table
            .as_ref()
            .expect("module_info is only generated for --compile --bytecode");
        // Build map from unique_key -> final resolved path
        let mut unique_key_to_path: StringHashMap<Box<[u8]>> = StringHashMap::default();
        for ch in chunks.iter() {
            if ch.unique_key.len() > 0 && ch.final_rel_path.len() > 0 {
                // Use the per-chunk public_path to match what `ChunkOutput::code`
                // uses during emission (browser chunks from server builds use the
                // browser transpiler's public_path).
                let public_path: &[u8] = &c.options_for_chunk(ch).public_path;
                let normalizer = cheap_prefix_normalizer(public_path, &ch.final_rel_path);
                let mut resolved: Vec<u8> = Vec::new();
                resolved.extend_from_slice(normalizer[0]);
                resolved.extend_from_slice(normalizer[1]);
                unique_key_to_path.put(ch.unique_key, resolved.into_boxed_slice());
            }
        }
        // The paths that `point_imports_at_copied_files` gave to imports.
        let files = &c.parse_graph().input_files;
        for (index, loader) in files.items_loader().iter().enumerate() {
            if *loader == Loader::Copy
                && let Some(copy) = asset_of(c, index as u32)
            {
                let key = &files.items_unique_key_for_additional_file()[index];
                let suffix = files.items_source()[index].path.ignored_suffix();
                let dest_path = path::Path::from(&copy.dest_path[..]).into_portable();
                let [prefix, rest] =
                    cheap_prefix_normalizer(&c.bundle.transpiler().options.public_path, &dest_path);
                let resolved = [prefix, rest, suffix].concat();
                unique_key_to_path.put(&[key, suffix].concat(), resolved.into_boxed_slice());
            }
        }

        for (index, flags) in (0..).zip(files.items_flags()) {
            if flags.contains(crate::Graph::InputFileFlags::IS_IMPORTED_AS_SOURCE)
                && let Some(copy) = asset_of(c, index)
            {
                let [prefix, rest] =
                    cheap_prefix_normalizer(c.options.public_path, &copy.dest_path);
                let resolved = [prefix, rest, c.bundle.query_of_copy(index)].concat();
                unique_key_to_path.put(
                    &c.bundle.placeholder_of_copy(index),
                    resolved.into_boxed_slice(),
                );
            }
        }

        // The printer's module info only covers the code it printed, but every chunk also
        // includes `--banner` and `--footer`.
        let raw_text = c.options.raw_text_module_syntax();
        if raw_text.import_meta || raw_text.top_level_await {
            for output in &mut outputs {
                if let Some(mi) = output.module_info.as_mut() {
                    mi.flags.contains_import_meta |= raw_text.import_meta;
                    mi.flags.has_tla |= raw_text.top_level_await;
                }
            }
        }

        // Fix up each chunk's module_info; every chunk's strings go into one
        // table (`OutputKind::ModuleInfoStringTable`) their bodies index into.
        let mut table_ids: Vec<Vec<u32>> = Vec::new();
        let unique_key_prefix = c.unique_key_prefix;
        let paths = &unique_key_to_path;
        for output in &mut outputs {
            let Some(mi) = output.module_info.as_mut() else {
                continue;
            };

            // In place, so the per-build placeholder does not survive as an extra string.
            mi.rewrite_strings(move |s| {
                if !s.starts_with(unique_key_prefix) {
                    return None;
                }
                paths.get(s).map(|path| &path[..])
            });

            mi.finalize();
            table_ids.push(module_info_strings.intern_all(mi, |s| external_string_table.slot(s)));
        }

        // The pre-resolved graph over every chunk with module_info (`OutputKind::PrelinkedModuleGraph`): graph module
        // `i` is the i-th such chunk, keyed by the path other chunks request it by. Built before the slot table is
        // serialized below (it interns the keys). Its modules ship no module_info body: the graph is their record.
        {
            let mut inputs: Vec<crate::prelinked_module_graph::ModuleInput<'_>> = Vec::new();
            let mut chunk_indices: Vec<u32> = Vec::new();
            let mut complete = true;
            let mut ids = table_ids.iter();
            for (chunk_index, (chunk, output)) in chunks.iter().zip(&outputs).enumerate() {
                let Some(mi) = output.module_info.as_ref() else {
                    continue;
                };
                let table_ids = ids.next().expect("one per chunk with module_info");
                let Some(path) = unique_key_to_path.get(chunk.unique_key) else {
                    complete = false;
                    break;
                };
                inputs.push(crate::prelinked_module_graph::ModuleInput {
                    path: &path[..],
                    info: mi,
                    table_ids,
                });
                chunk_indices.push(chunk_index as u32);
            }
            if complete && !inputs.is_empty() {
                prelinked_graph = crate::prelinked_module_graph::build(
                    &inputs,
                    &mut module_info_strings,
                    external_string_table,
                )
                .map(|bytes| (bytes, chunk_indices));
            }
        }

        let mut table_ids = table_ids.iter();
        for (chunk_index, (chunk, output)) in chunks.iter_mut().zip(&mut outputs).enumerate() {
            let crate::chunk::Content::Javascript(js) = &mut chunk.content else {
                continue;
            };
            let Some(mi) = output.module_info.take() else {
                continue;
            };
            let table_ids = table_ids.next().expect("one per chunk with module_info");
            if prelinked_graph.as_ref().is_some_and(|(_, chunk_indices)| {
                chunk_indices.binary_search(&(chunk_index as u32)).is_ok()
            }) {
                // Keeps the chunk's (empty) module_info output slot so output-file indices stay dense.
                js.module_info_bytes = Some(Box::default());
                continue;
            }
            js.module_info_bytes = Some(bun_js_printer::serialize_module_info_body(
                &mi,
                module_info_strings.count(),
                table_ids,
            ));
        }
    }

    let asset_count = c.graph.additional_output_files.len();
    c.bundle.transpiler().options.validate_legal_comments(log)?;
    c.graph
        .additional_output_files
        .extend(chunks.iter().zip(&outputs).filter_map(|(chunk, output)| {
            crate::legal_comments::output_file(
                &chunk.final_rel_path,
                output.external_legal_comments.clone(),
            )
        }));

    let mut output_files = OutputFileListBuilder::init(c, chunks);

    let root_path: &[u8] = &c.resolver.opts.output_dir;
    let is_standalone = c.options.compile_mode.is_standalone_html();

    if !c.resolver.opts.compile
        && !c.resolver.opts.supports_multiple_outputs
        && !is_standalone
        && (asset_count > usize::from(chunks.is_empty())
            || c.options.generate_bytecode_cache
            || chunks
                .iter()
                .any(|chunk| chunk.content.loader() != chunks[0].content.loader()))
    {
        log.add_error(
            None,
            bun_ast::Loc::EMPTY,
            b"cannot write multiple output files without an output directory",
        );
        return Err(crate::Error::MultipleOutputFilesWithoutOutputDir);
    }

    check_paths_of_copies(c, log, chunks)?;
    check_overwritten_inputs(c, log, chunks)?;

    let mut static_route_visitor = StaticRouteVisitor {
        parse_graph: c.parse_graph(),
        cache: bun_collections::ArrayHashMap::default(),
        visited: AutoBitSet::init_empty(c.graph.files.len()).expect("oom"),
        stack: Vec::new(),
    };

    // For standalone mode, resolve JS/CSS chunks so we can inline their content into HTML.
    // Closing tag escaping (</script → <\\/script, </style → <\\/style) is handled during
    // the HTML assembly step in codeWithSourceMapShifts, not here.
    //
    // Buffers are freed via `Drop` (global mimalloc); if
    // `ChunkOutput::allocator_for_size` ever becomes size-dependent, matched-arena
    // dealloc must be restored here.
    let mut standalone_chunk_contents: Option<Vec<Option<Box<[u8]>>>> = None;
    // Finalized sourcemap JSON for standalone-mode chunks whose sourcemap
    // option writes a separate .map file (linked/external). Indexed by chunk;
    // consumed by the output-file loops below.
    let mut standalone_sourcemaps: Vec<Option<Box<[u8]>>> = Vec::new();

    if is_standalone {
        let mut scc: Vec<Option<Box<[u8]>>> = vec![None; chunks.len()];
        standalone_sourcemaps = vec![None; chunks.len()];

        for (ci, output) in outputs.iter_mut().enumerate() {
            if matches!(chunks[ci].content, crate::chunk::Content::Html) {
                continue;
            }
            let sourcemap_option = chunks[ci].content.sourcemap(&c.options);
            let mut ds: usize = 0;
            // Pass `scc` so that `.asset` pieces (e.g. `import logo from "./logo.svg"` with
            // the file loader) are resolved to data: URIs from `url_for_css` instead of
            // being written as paths to sidecar files that don't exist in standalone mode.
            // Sibling JS/CSS chunks may still be null at this point; `.chunk` pieces fall
            // back to file paths when their entry in `scc` is null, matching the previous
            // behavior for inter-chunk imports.
            let mut code_result = output.code_standalone(
                None,
                c.bundle,
                &c.graph,
                c.options.public_path,
                &chunks[ci],
                chunks,
                &mut ds,
                ReferencePathStyle::ImporterRelative,
                SourceMapShiftTracking::for_source_map(sourcemap_option),
                &scc,
            )?;

            // The chunk content is inlined into the HTML document,
            // so the sourceMappingURL resolves relative to the HTML
            // file rather than a JS file next to the .map. Point at
            // the .map path relative to the HTML chunk's directory.
            let rel_path: &[u8] = &chunks[ci].final_rel_path;
            let entry_point_id = chunks[ci].entry_point.entry_point_id();
            let html_dir = chunks
                .iter()
                .find(|ch| {
                    matches!(ch.content, crate::chunk::Content::Html)
                        && ch.entry_point.entry_point_id() == entry_point_id
                })
                .map(|ch| bun_paths::dirname_or_root(&ch.final_rel_path))
                .filter(|dir| c.options.public_path.is_empty() && !matches!(*dir, b"" | b"."));
            let from_html_dir = match html_dir {
                Some(dir) => path::Path::relative(dir, rel_path).into_portable(),
                None => path::Path::from(rel_path),
            };
            let link = SidecarLink::from_parts(cheap_prefix_normalizer(
                c.options.public_path,
                &from_html_dir,
            ));
            standalone_sourcemaps[ci] = output.finish_code(c, &chunks[ci], &mut code_result, &link);

            chunks[ci].final_output_size = code_result.buffer.len();
            scc[ci] = Some(code_result.buffer);
        }

        standalone_chunk_contents = Some(scc);
    }

    let assets_for_metafile = (c.graph.additional_output_files.iter())
        .filter(|_| c.options.metafile)
        .map(options::OutputFile::clone_without_contents)
        .collect();

    let is_compile = c.options.compile_mode.is_executable();
    if c.writes_to_disk() {
        write_output_files_to_disk(
            c,
            log,
            root_path,
            chunks,
            &mut outputs,
            &mut output_files,
            standalone_chunk_contents.as_deref(),
            &mut standalone_sourcemaps,
        )?;
    } else {
        // In-memory build (also used for standalone mode)
        for (chunk_index_in_chunks_list, output) in outputs.iter_mut().enumerate() {
            // In standalone mode, non-HTML chunks were already resolved in the first pass.
            // Insert a placeholder output file to keep chunk indices aligned.
            if is_standalone
                && !matches!(
                    chunks[chunk_index_in_chunks_list].content,
                    crate::chunk::Content::Html
                )
            {
                // Emit the chunk's .map file (linked/external) even though the
                // chunk itself is inlined into the HTML document.
                let source_map_index: Option<u32> = if let Some(output_source_map) =
                    standalone_sourcemaps[chunk_index_in_chunks_list].take()
                {
                    let chunk = &chunks[chunk_index_in_chunks_list];
                    let mut source_map_final_rel_path: Vec<u8> =
                        Vec::with_capacity(chunk.final_rel_path.len() + b".map".len());
                    source_map_final_rel_path.extend_from_slice(&chunk.final_rel_path);
                    source_map_final_rel_path.extend_from_slice(b".map");
                    let input_path: &[u8] = if chunk.entry_point.is_entry_point() {
                        c.parse_graph().input_files.items_source()
                            [chunk.entry_point.source_index() as usize]
                            .path
                            .text
                    } else {
                        chunk.final_rel_path.as_ref()
                    };

                    Some(output_files.insert_for_sourcemap_or_bytecode(
                        options::OutputFile::init(options::OutputFileInit {
                            data: options::OutputFileData::Buffer {
                                data: output_source_map,
                            },
                            hash: None,
                            loader: Loader::Json,
                            input_loader: Loader::File,
                            output_path: source_map_final_rel_path.into_boxed_slice(),
                            output_kind: options::OutputKind::Sourcemap,
                            input_path: strings::concat(&[input_path, b".map"]),
                            side: None,
                            entry_point_index: None,
                            is_executable: false,
                            ..Default::default()
                        }),
                    )?)
                } else {
                    None
                };

                let _ = output_files.insert_for_chunk(options::OutputFile::init(
                    options::OutputFileInit {
                        data: options::OutputFileData::Buffer {
                            data: Box::default(),
                        },
                        hash: None,
                        loader: chunks[chunk_index_in_chunks_list].content.loader(),
                        input_path: Box::default(),
                        display_size: 0,
                        output_kind: options::OutputKind::Chunk,
                        input_loader: Loader::Js,
                        output_path: Box::default(),
                        is_executable: false,
                        source_map_index,
                        bytecode_index: None,
                        module_info_index: None,
                        side: Some(options::Side::Client),
                        entry_point_index: None,
                        referenced_css_chunks: Box::default(),
                        bake_extra: BakeExtra::default(),
                        ..Default::default()
                    },
                ));
                continue;
            }

            let mut display_size: usize = 0;

            let public_path: &[u8] = &c
                .options_for_chunk(&chunks[chunk_index_in_chunks_list])
                .public_path;

            let mut code_result = if is_standalone
                && matches!(
                    chunks[chunk_index_in_chunks_list].content,
                    crate::chunk::Content::Html
                ) {
                output.code_standalone(
                    None,
                    c.bundle,
                    &c.graph,
                    public_path,
                    &chunks[chunk_index_in_chunks_list],
                    chunks,
                    &mut display_size,
                    ReferencePathStyle::ImporterRelative,
                    SourceMapShiftTracking::Disabled,
                    standalone_chunk_contents.as_deref().unwrap(),
                )?
            } else {
                let chunk = &chunks[chunk_index_in_chunks_list];
                output.code(
                    None,
                    c.bundle,
                    &c.graph,
                    public_path,
                    chunk,
                    chunks,
                    &mut display_size,
                    ReferencePathStyle::for_chunk(chunk, c.resolver.opts.compile),
                    SourceMapShiftTracking::for_source_map(chunk.content.sourcemap(&c.options)),
                )?
            };
            let chunk: &mut Chunk = &mut chunks[chunk_index_in_chunks_list];

            let mut sourcemap_output_file: Option<options::OutputFile> = None;
            let input_path: Box<[u8]> = Box::from(if chunk.entry_point.is_entry_point() {
                c.parse_graph().input_files.items_source()
                    [chunk.entry_point.source_index() as usize]
                    .path
                    .text
            } else {
                chunk.final_rel_path.as_ref()
            });

            let link = SidecarLink::new(public_path, &chunk.final_rel_path);
            if let Some(output_source_map) = output.finish_code(c, chunk, &mut code_result, &link) {
                sourcemap_output_file = Some(options::OutputFile::init(options::OutputFileInit {
                    data: options::OutputFileData::Buffer {
                        data: output_source_map,
                    },
                    hash: None,
                    loader: Loader::Json,
                    input_loader: Loader::File,
                    output_path: strings::concat(&[&chunk.final_rel_path, b".map"]),
                    output_kind: options::OutputKind::Sourcemap,
                    input_path: strings::concat(&[&input_path[..], b".map"]),
                    side: None,
                    entry_point_index: None,
                    is_executable: false,
                    ..Default::default()
                }));
            }

            // Compute side early so it can be used for bytecode, module_info, and main chunk output files
            let side: options::Side = c.chunk_side(chunk);

            let mut linked_bytecode_url: Option<BunString> = None;
            let bytecode_output_file: Option<options::OutputFile> = 'brk: {
                if c.options.generate_bytecode_cache {
                    if c.chunk_gets_bytecode(chunk) {
                        // For --compile builds, the bytecode URL must match the module name
                        // that will be used at runtime. The module name is:
                        //   public_path + final_rel_path (e.g., "/$bunfs/root/app.js")
                        // Without this prefix, the JSC bytecode cache key won't match at runtime.
                        // Use the per-chunk public_path (already computed above) for browser chunks
                        // from server builds, and normalize with cheapPrefixNormalizer for consistency
                        // with module_info path fixup.
                        // For non-compile builds, use the normal .jsc extension.
                        let source_provider_url = if c.options.compile_mode.is_executable() {
                            let normalizer =
                                cheap_prefix_normalizer(public_path, &chunk.final_rel_path);
                            BunString::create_format(format_args!(
                                "{}{}",
                                bstr::BStr::new(normalizer[0]),
                                bstr::BStr::new(normalizer[1])
                            ))
                        } else {
                            BunString::create_format(format_args!(
                                "{}{}",
                                bstr::BStr::new(&chunk.final_rel_path),
                                BYTECODE_EXTENSION
                            ))
                        };

                        // With a payload order file the chunk's code is in the link's one payload, and the file says
                        // where (`bytecode_entry_offset`) once that is encoded (below).
                        let bytecode = if bytecode_order.is_some() {
                            Some(Box::default())
                        } else {
                            crate::bundle_v2::dispatch::generate_cached_bytecode(
                                c.options.output_format,
                                &code_result.buffer,
                                &source_provider_url,
                                c.options.bytecode_depth,
                                c.options.optimize_bytecode,
                                external_string_table.as_ref().and_then(|table| table.get()),
                            )
                        };
                        if let Some(bytecode) = bytecode {
                            if bytecode_order.is_some() {
                                linked_bytecode_url = Some(source_provider_url.clone());
                            }
                            // Executables embed the raw payload (aligned by the module graph).
                            let bytecode = if c.options.compile_mode.is_executable() {
                                bytecode
                            } else {
                                crate::bytecode_sidecar::frame(bytecode)
                            };
                            let source_provider_url_str = source_provider_url.to_utf8();
                            debug!(
                                "Bytecode cache generated {}: {}",
                                bstr::BStr::new(source_provider_url_str.slice()),
                                bun_core::fmt::size(
                                    bytecode.len(),
                                    bun_core::fmt::SizeFormatterOptions {
                                        space_between_number_and_unit: true
                                    }
                                )
                            );
                            let mut input_path_buf: Vec<u8> = Vec::new();
                            input_path_buf.extend_from_slice(&chunk.final_rel_path);
                            input_path_buf.extend_from_slice(BYTECODE_EXTENSION.as_bytes());

                            break 'brk Some(options::OutputFile::init(options::OutputFileInit {
                                output_path: Box::from(source_provider_url_str.slice()),
                                input_path: input_path_buf.into_boxed_slice(),
                                input_loader: Loader::Js,
                                hash: chunk.template.placeholder.hash.map(|_| {
                                    chunk.template.content_hash(bun_wyhash::hash(&bytecode))
                                }),
                                output_kind: options::OutputKind::Bytecode,
                                loader: Loader::File,
                                size: Some(bytecode.len()),
                                display_size: bytecode.len() as u32,
                                data: options::OutputFileData::Buffer { data: bytecode },
                                side: Some(side),
                                entry_point_index: None,
                                is_executable: false,
                                ..Default::default()
                            }));
                        } else {
                            // an error
                            // logger OOM-only
                            let _ = log.add_error_fmt(
                                None,
                                bun_ast::Loc::EMPTY,
                                format_args!(
                                    "Failed to generate bytecode for {}",
                                    bstr::BStr::new(&chunk.final_rel_path)
                                ),
                            );
                        }
                    }
                }

                break 'brk None;
            };

            // Create module_info output file for ESM bytecode in --compile builds
            let module_info_output_file: Option<options::OutputFile> = 'brk: {
                if c.options.generates_module_info() {
                    if c.chunk_gets_bytecode(chunk) {
                        if let crate::chunk::Content::Javascript(js) = &chunk.content {
                            if let Some(module_info_bytes) = &js.module_info_bytes {
                                let mut out_path: Vec<u8> = Vec::new();
                                out_path.extend_from_slice(&chunk.final_rel_path);
                                out_path.extend_from_slice(b".module-info");
                                let mut in_path: Vec<u8> = Vec::new();
                                in_path.extend_from_slice(&chunk.final_rel_path);
                                in_path.extend_from_slice(b".module-info");

                                break 'brk Some(options::OutputFile::init(
                                    options::OutputFileInit {
                                        output_path: out_path.into_boxed_slice(),
                                        input_path: in_path.into_boxed_slice(),
                                        input_loader: Loader::Js,
                                        hash: chunk.template.placeholder.hash.map(|_| {
                                            chunk
                                                .template
                                                .content_hash(bun_wyhash::hash(module_info_bytes))
                                        }),
                                        output_kind: options::OutputKind::ModuleInfo,
                                        loader: Loader::File,
                                        size: Some(module_info_bytes.len()),
                                        display_size: module_info_bytes.len() as u32,
                                        data: options::OutputFileData::Buffer {
                                            data: module_info_bytes.clone(),
                                        },
                                        side: Some(side),
                                        entry_point_index: None,
                                        is_executable: false,
                                        ..Default::default()
                                    },
                                ));
                            }
                        }
                    }
                }
                break 'brk None;
            };

            let source_map_index: Option<u32> = if let Some(f) = sourcemap_output_file {
                Some(output_files.insert_for_sourcemap_or_bytecode(f)?)
            } else {
                None
            };

            let bytecode_index: Option<u32> = if let Some(f) = bytecode_output_file {
                let index = output_files.insert_for_sourcemap_or_bytecode(f)?;
                if let Some(source_provider_url) = linked_bytecode_url {
                    linked_bytecode_chunks.push((
                        chunk_index_in_chunks_list,
                        index,
                        source_provider_url,
                    ));
                }
                Some(index)
            } else {
                None
            };

            let module_info_index: Option<u32> = if let Some(f) = module_info_output_file {
                Some(output_files.insert_for_sourcemap_or_bytecode(f)?)
            } else {
                None
            };

            let output_kind = c.chunk_output_kind(chunk);

            chunk.final_output_size = code_result.buffer.len();
            let chunk_index =
                output_files.insert_for_chunk(options::OutputFile::init(options::OutputFileInit {
                    data: options::OutputFileData::Buffer {
                        data: code_result.buffer,
                    },
                    hash: chunk.template.placeholder.hash,
                    loader: chunk.content.loader(),
                    input_path,
                    display_size: display_size as u32,
                    output_kind,
                    input_loader: if chunk.entry_point.is_entry_point() {
                        c.parse_graph().input_files.items_loader()
                            [chunk.entry_point.source_index() as usize]
                    } else {
                        Loader::Js
                    },
                    output_path: Box::from(chunk.final_rel_path.as_ref()),
                    is_executable: chunk.flags.contains(crate::chunk::Flags::IS_EXECUTABLE),
                    source_map_index,
                    bytecode_index,
                    module_info_index,
                    side: Some(side),
                    entry_point_index: if output_kind == options::OutputKind::EntryPoint {
                        Some(
                            chunk.entry_point.source_index()
                                - (if let Some(fw) = c.framework {
                                    if fw.server_components.is_some() { 3 } else { 1 }
                                } else {
                                    1
                                }) as u32,
                        )
                    } else {
                        None
                    },
                    referenced_css_chunks: match &chunk.content {
                        // `output_file::Index` is `#[repr(transparent)]` over u32.
                        crate::chunk::Content::Javascript(js) => js
                            .css_chunks
                            .iter()
                            .map(|&i| crate::output_file::Index::init(i))
                            .collect(),
                        crate::chunk::Content::Css(_) => Box::default(),
                        crate::chunk::Content::Html => Box::default(),
                    },
                    bake_extra: 'brk: {
                        let Some(framework) = c.framework else {
                            break 'brk BakeExtra::default();
                        };

                        let mut extra = BakeExtra {
                            bake_is_runtime: chunk
                                .files_with_parts_in_chunk
                                .contains(&Index::RUNTIME.get()),
                            ..Default::default()
                        };
                        if output_kind == options::OutputKind::EntryPoint
                            && side == options::Side::Server
                        {
                            // Without server components there are no "use client"
                            // boundaries, so the visitor would report every route as static.
                            extra.route = if framework.server_components.is_some()
                                && !static_route_visitor
                                    .has_transitive_use_client(chunk.entry_point.source_index())
                            {
                                BakeRouteKind::FullyStaticRoute
                            } else {
                                BakeRouteKind::Route
                            };
                        }

                        break 'brk extra;
                    },
                    ..Default::default()
                }));

            // We want the chunk index to remain the same in `output_files` so the indices in `OutputFile.referenced_css_chunks` work
            debug_assert!(
                chunk_index as usize == chunk_index_in_chunks_list,
                "chunk_index ({}) != chunk_index_in_chunks_list ({})",
                chunk_index,
                chunk_index_in_chunks_list
            );
        }

        if !is_standalone {
            output_files.insert_additional_output_files(&mut c.graph.additional_output_files);
        }
    }

    c.graph.additional_output_files = assets_for_metafile;
    drop(outputs);
    if c.options.metafile {
        c.compile_results = compile_results;
    }

    if c.options.is_library {
        let files = chunks.iter().zip(&mut output_files.output_files);
        for (chunk, file) in
            files.filter(|it| it.0.is_entry_point() && it.0.content.is_javascript())
        {
            file.exports = exports_of_bundle(c, chunk.entry_point.source_index());
        }
    }

    // Only `StandaloneModuleGraph::to_bytes` reads these.
    if is_compile {
        let (order, startup_count) = chunk_load_order(
            chunks,
            &output_files.output_files,
            c.options.target.is_bun(),
        );
        for (chunk_index, &position) in order.iter().enumerate() {
            let file = &mut output_files.output_files[chunk_index];
            file.load_order = position;
            file.loads_at_startup = position < startup_count;
        }
    }

    // The internal modules the executable will carry bytecode for, as its builtins section has them.
    let internal_modules = (c.options.generate_internal_module_bytecode
        && c.options.compile_mode.is_executable())
    .then(|| builtins_of(c.options.target_builtins))
    .flatten()
    .map(|builtins| (wanted_internal_modules(c, &builtins), builtins));
    let mut linked_bytecode: Option<LinkedBytecode> = None;
    if let Some(order) = bytecode_order {
        let table = external_string_table
            .as_ref()
            .and_then(|table| table.get())
            .expect("an order file is only loaded for --compile --bytecode");
        let encoder = crate::bundle_v2::dispatch::BytecodeLinkEncoderHandle::new(table, order);
        linked_bytecode_chunks.sort_by_number(|&(chunk_index, _, _)| {
            output_files.output_files[chunk_index].load_order
        });
        let goal = if c.options.output_format == options::Format::Esm {
            Goal::Module
        } else {
            Goal::Script
        };
        // What `ChunkOutput::code` wrote where a text imports a chunk.
        let mut chunk_paths: Vec<Vec<u8>> = chunks
            .iter()
            .map(|chunk| {
                let public_path: &[u8] = &c.options_for_chunk(chunk).public_path;
                cheap_prefix_normalizer(public_path, &chunk.final_rel_path).concat()
            })
            .collect();
        chunk_paths.shared_sort();
        let chunk_paths: Vec<&[u8]> = chunk_paths.iter().map(Vec::as_slice).collect();
        // Everything the link will hold is named in one go: the chunks, then the internal modules.
        let mut named: Vec<crate::bytecode_order::Named<'_>> = linked_bytecode_chunks
            .iter()
            .map(|&(chunk_index, _, _)| crate::bytecode_order::Named::Chunk {
                text: output_files.output_files[chunk_index].value.as_slice(),
                goal,
                chunk_paths: &chunk_paths,
            })
            .collect();
        if let Some((wanted, builtins)) = &internal_modules {
            named.extend(wanted.iter().map(|&id| {
                crate::bytecode_order::Named::InternalModule(
                    builtins.module(id).map_or(&[][..], |module| module.source),
                )
            }));
        }
        let mut names = crate::bytecode_order::names_of_all(&named);
        let internal_names = names.split_off(linked_bytecode_chunks.len());
        let mut linked = LinkedBytecode {
            encoder,
            output_files: Vec::with_capacity(linked_bytecode_chunks.len()),
            internal_names,
            names_out: crate::bytecode_order::names_out().map(|path| (path, Vec::new())),
        };
        for ((chunk_index, bytecode_index, source_provider_url), names) in
            linked_bytecode_chunks.iter().zip(&names)
        {
            if let Some((_, names_out)) = &mut linked.names_out {
                crate::bytecode_order::write_names_of(
                    names_out,
                    source_provider_url.to_utf8().slice(),
                    names.as_ref(),
                );
            }
            if linked.encoder.add_module(
                c.options.output_format,
                output_files.output_files[*chunk_index].value.as_slice(),
                source_provider_url,
                c.options.bytecode_depth,
                c.options.optimize_bytecode,
                names.as_ref(),
            ) {
                linked.output_files.push(*bytecode_index);
                if names.is_none() {
                    // JavaScriptCore compiled what the parser here does not take: nothing of the chunk can be listed
                    // in an order file, or placed by one.
                    log.add_warning_fmt(
                        None,
                        bun_ast::Loc::EMPTY,
                        format_args!(
                            "the bytecode order files cannot place the functions of {}: they have no names",
                            bstr::BStr::new(&output_files.output_files[*chunk_index].dest_path)
                        ),
                    );
                }
                continue;
            }
            output_files.output_files[*chunk_index].bytecode_index = u32::MAX;
            log.add_error_fmt(
                None,
                bun_ast::Loc::EMPTY,
                format_args!(
                    "Failed to generate bytecode for {}",
                    bstr::BStr::new(&output_files.output_files[*chunk_index].dest_path)
                ),
            );
        }
        linked_bytecode = Some(linked);
    }

    if is_standalone {
        // For standalone mode, filter to HTML output files plus the .map files
        // of the inlined chunks (linked/external sourcemaps).
        // Deinit dropped items to free their heap allocations (paths, buffers).
        let mut result = output_files.take();
        let mut write_idx: usize = 0;
        let len = result.len();
        for i in 0..len {
            if result[i].loader == Loader::Html
                || result[i].output_kind == options::OutputKind::Sourcemap
            {
                result.swap(write_idx, i);
                write_idx += 1;
            }
            // else: item at `i` will be dropped by truncate below (impl Drop handles deinit)
        }
        result.truncate(write_idx);
        debug_assert_no_placeholder_left(c, &result);
        return Ok(result);
    }

    let mut result = output_files.take();
    if let Some(internal_modules) = internal_modules {
        append_internal_module_bytecode(
            c,
            log,
            &mut result,
            external_string_table.as_ref().and_then(|t| t.get()),
            linked_bytecode.as_mut(),
            internal_modules,
        );
    }
    let mut linked_bytecode_payload: Option<Box<[u8]>> = None;
    if let Some(mut linked) = linked_bytecode {
        if let Some((path, names_out)) = &linked.names_out {
            let path = bun_core::ZBox::from_bytes(path);
            if let Err(err) = bun_sys::File::write_file(bun_core::Fd::cwd(), &path, names_out) {
                bun_core::warn!(
                    "failed to write {}: {}",
                    bstr::BStr::new(path.as_bytes()),
                    err
                );
            }
        }
        let encoded = linked.output_files;
        match linked.encoder.finish() {
            Some(crate::bytecode_order::LinkedPayload {
                payload,
                entry_offsets,
                region_ends,
                named_hot_functions,
                placed_hot_functions,
                functions_without_name,
            }) => {
                if functions_without_name != 0 {
                    log.add_warning_fmt(
                        None,
                        bun_ast::Loc::EMPTY,
                        format_args!(
                            "the bytecode order files cannot place {functions_without_name} functions: they have no names"
                        ),
                    );
                }
                // An order file of another program moves nothing: say so. (A share is not judged: a recording also lists
                // functions of Bun's internal modules, which are not part of every link.)
                let listed = bytecode_order.map_or(0, |order| order.hot_functions.len());
                if listed != 0 && named_hot_functions == 0 {
                    log.add_warning_fmt(
                        None,
                        bun_ast::Loc::EMPTY,
                        format_args!(
                            "none of the {listed} functions the bytecode order files list is in this build"
                        ),
                    );
                }
                debug!(
                    "Linked bytecode payload: {} modules, {} bytes, regions end at {:?}, {} of {} listed functions named, {} functions in HOT",
                    entry_offsets.len(),
                    payload.len(),
                    region_ends,
                    named_hot_functions,
                    listed,
                    placed_hot_functions
                );
                // `encoded` holds positions in the output file list (`insert_for_sourcemap_or_bytecode`), which `result`
                // still is: a chunk's own file comes first, at the chunk's index, its `Bytecode` file after all of those.
                for (&bytecode_file, entry_offset) in encoded.iter().zip(entry_offsets) {
                    result
                        .get_mut(bytecode_file as usize)
                        .expect("a Bytecode output file of this link")
                        .bytecode_entry_offset = entry_offset;
                }
                linked_bytecode_payload =
                    Some(crate::bytecode_order::payload_file(payload, region_ends));
            }
            None => {
                log.add_error(
                    None,
                    bun_ast::Loc::EMPTY,
                    b"Failed to encode the linked bytecode payload",
                );
                return Err(crate::Error::BuildFailed);
            }
        }
    }
    if let Some((bytes, chunk_indices)) = prelinked_graph {
        debug!(
            "prelinked module graph: {} modules, {} bytes",
            chunk_indices.len(),
            bytes.len()
        );
        // `result[i]` is chunk `i`'s output file (see the chunk loop above).
        for (module_index, &chunk_index) in chunk_indices.iter().enumerate() {
            result[chunk_index as usize].prelinked_module_index = module_index as u32;
        }
        result.push(options::OutputFile::init(options::OutputFileInit {
            output_path: b".prelinked-module-graph".to_vec().into_boxed_slice(),
            input_path: Box::default(),
            input_loader: Loader::File,
            hash: None,
            output_kind: options::OutputKind::PrelinkedModuleGraph,
            loader: Loader::File,
            size: Some(bytes.len()),
            display_size: bytes.len() as u32,
            data: options::OutputFileData::Buffer {
                data: bytes.into_boxed_slice(),
            },
            side: None,
            entry_point_index: None,
            is_executable: false,
            ..Default::default()
        }));
    }
    if c.options.generates_module_info() {
        let bytes = module_info_strings.serialize();
        debug!(
            "module_info string table: {} strings, {} bytes",
            module_info_strings.count(),
            bytes.len()
        );
        result.push(options::OutputFile::init(options::OutputFileInit {
            output_path: b".module-info-strings".to_vec().into_boxed_slice(),
            input_path: Box::default(),
            input_loader: Loader::File,
            hash: None,
            output_kind: options::OutputKind::ModuleInfoStringTable,
            loader: Loader::File,
            size: Some(bytes.len()),
            display_size: bytes.len() as u32,
            data: options::OutputFileData::Buffer {
                data: bytes.into_boxed_slice(),
            },
            side: None,
            entry_point_index: None,
            is_executable: false,
            ..Default::default()
        }));
    }
    if let Some(bytes) = linked_bytecode_payload {
        result.push(options::OutputFile::init(options::OutputFileInit {
            output_path: b".bytecode-payload".to_vec().into_boxed_slice(),
            input_path: Box::default(),
            input_loader: Loader::File,
            hash: None,
            output_kind: options::OutputKind::BytecodePayload,
            loader: Loader::File,
            size: Some(bytes.len()),
            display_size: bytes.len() as u32,
            data: options::OutputFileData::Buffer { data: bytes },
            side: None,
            entry_point_index: None,
            is_executable: false,
            ..Default::default()
        }));
    }
    if let Some(table) = external_string_table {
        let bytes = table.take(bytecode_order.map_or(&[][..], |order| &order.hot_strings));
        debug!("Bytecode external string table: {} bytes", bytes.len());
        result.push(options::OutputFile::init(options::OutputFileInit {
            output_path: b".bytecode-strings".to_vec().into_boxed_slice(),
            input_path: Box::default(),
            input_loader: Loader::File,
            hash: None,
            output_kind: options::OutputKind::BytecodeStringTable,
            loader: Loader::File,
            size: Some(bytes.len()),
            display_size: bytes.len() as u32,
            data: options::OutputFileData::Buffer { data: bytes },
            side: None,
            entry_point_index: None,
            is_executable: false,
            ..Default::default()
        }));
    }
    debug_assert_no_placeholder_left(c, &result);
    Ok(result)
}

/// Makes sure that a file of the "copy" loader and another output do not overwrite each other.
fn check_paths_of_copies(
    c: &LinkerContext,
    log: &bun_ast::Log,
    chunks: &[Chunk],
) -> crate::Result<()> {
    let assets = &c.graph.additional_output_files;
    let is_copy = |file: &options::OutputFile| file.loader == Loader::Copy;
    let is_inlined = c.options.compile_mode.is_standalone_html();
    if is_inlined || !assets.iter().any(is_copy) {
        return Ok(());
    }
    let canonical = |path: &[u8]| bun_paths::Path::join(&[path]).into_portable();
    // `None` is a chunk.
    let mut output_file_map = StringHashMap::<Option<&options::OutputFile>>::default();
    for chunk in chunks {
        output_file_map.put(&canonical(&chunk.final_rel_path), None);
    }
    let mut result = Ok(());
    for file in assets {
        let path = canonical(&file.dest_path);
        let conflicts = match output_file_map.get(&path[..]) {
            None => false,
            Some(None) => is_copy(file),
            Some(Some(other)) => {
                (is_copy(file) || is_copy(other)) && file.value.as_slice() != other.value.as_slice()
            }
        };
        if conflicts {
            log.add_error_fmt(
                None,
                bun_ast::Loc::EMPTY,
                format_args!(
                    "Two output files share the same path but have different contents: {}",
                    bun_core::fmt::quote(&path)
                ),
            );
            result = Err(crate::Error::BuildFailed);
        }
        output_file_map.put(&path, Some(file));
    }
    result
}

fn check_overwritten_inputs(
    c: &LinkerContext,
    log: &bun_ast::Log,
    chunks: &[Chunk],
) -> crate::Result<()> {
    let Some(dir) = c.destination_dir(chunks) else {
        return Ok(());
    };
    let is_inlined = c.options.compile_mode.is_standalone_html();
    let chunks = (chunks.iter())
        .filter(|chunk| !is_inlined || matches!(chunk.content, crate::chunk::Content::Html))
        .map(|chunk| &*chunk.final_rel_path);
    // A copy that lands on its own path is written back unchanged.
    let copies = (c.graph.additional_output_files.iter())
        .filter(|file| file.loader == Loader::Copy && !is_inlined)
        .filter(|file| {
            let dest = bun_paths::Path::resolve(&[bun_core::top_level_dir(), dir, &file.dest_path]);
            !crate::overwrite::is_same_file(&dest, &file.src_path)
        })
        .map(|file| &*file.dest_path);
    let outputs = &mut chunks.chain(copies);
    let sources = c.parse_graph().input_files.items_source();
    let inputs = &mut c.graph.reachable_files.iter().filter_map(|index| {
        let path = &sources[index.get() as usize].path;
        let is_in_memory = (c.bundle.file_map).is_some_and(|files| files.contains(path.text));
        let is_stub = c.css_source_index(index.get()).is_some();
        (path.is_file() && !is_in_memory && !is_stub).then_some(crate::overwrite::Input {
            path: path.text,
            is_loaded_by_plugin: c.parse_graph().input_files.items_flags()[index.get() as usize]
                .contains(crate::Graph::InputFileFlags::IS_LOADED_BY_PLUGIN),
        })
    });
    // Other assets are left out: one that lands on its own path is written back unchanged.
    crate::overwrite::check(log, &c.bundle.transpiler().options, dir, outputs, inputs)
}

/// Debug check: no in-memory output may still contain the per-build `unique_key` placeholder prefix.
fn debug_assert_no_placeholder_left(c: &LinkerContext, files: &[options::OutputFile]) {
    if !cfg!(debug_assertions) || c.unique_key_prefix.is_empty() {
        return;
    }
    for file in files {
        debug_assert!(
            !strings::contains(file.value.as_slice(), c.unique_key_prefix),
            "{} ({:?}) still contains the chunk placeholder prefix {}",
            bstr::BStr::new(&file.dest_path),
            file.output_kind,
            bstr::BStr::new(c.unique_key_prefix),
        );
    }
}

/// The link's one bytecode payload (`--bytecode-order`), and for each module added to it its `Bytecode` or
/// `BuiltinBytecode` output file.
struct LinkedBytecode {
    encoder: crate::bundle_v2::dispatch::BytecodeLinkEncoderHandle,
    output_files: Vec<u32>,
    /// What the code of the internal modules that will join the link is called, in their order.
    internal_names: Vec<Option<crate::bytecode_order::CodeNames>>,
    /// `BUN_BYTECODE_ORDER_NAMES_OUT`, and what is written there.
    names_out: Option<(&'static [u8], Vec<u8>)>,
}

/// Returns the builtins section of the executable being built: `target_section`, or this bun's
/// if `None`. Returns `None` if this bun can't compile that section's modules.
fn builtins_of(target_section: Option<&[u8]>) -> Option<bun_exe_format::builtins::Builtins<'_>> {
    use bun_exe_format::builtins::Builtins;
    let builtins = Builtins::parse(crate::bundle_v2::dispatch::host_builtins()).and_then(|host| {
        match target_section {
            Some(section) => Builtins::parse(section)?.require_same_engine(&host),
            None => Ok(host),
        }
    });
    match builtins {
        Ok(builtins) => Some(builtins),
        Err(e) => {
            debug!(
                "Internal module bytecode: builtins section unusable ({})",
                <&'static str>::from(&e)
            );
            None
        }
    }
}

/// The internal modules the program imports, and the ones those import.
fn wanted_internal_modules(
    c: &LinkerContext,
    builtins: &bun_exe_format::builtins::Builtins<'_>,
) -> Vec<u32> {
    let import_records = c.graph.ast.items_import_records();
    let mut wanted: Vec<u32> = Vec::new();
    for source_index in &c.graph.reachable_files {
        let Some(records) = import_records.get(source_index.get() as usize) else {
            continue;
        };
        for record in records.as_slice() {
            if record.source_index.is_valid() || record.path.text.is_empty() {
                continue;
            }
            let text: &[u8] = record.path.text;
            let alias = bun_resolve_builtins::HardcodedModule::Alias::get(
                text,
                crate::options::Target::Bun,
                Default::default(),
            );
            let canonical: &[u8] = match &alias {
                // The one aliased npm specifier whose registry name is not the specifier (bundle-modules.ts).
                Some(alias) if alias.path.as_bytes() == b"@vercel/fetch" => b"vercel_fetch",
                Some(alias) => alias.path.as_bytes(),
                None if record.tag == bun_ast::ImportRecordTag::Builtin
                    || strings::has_prefix(text, b"node:")
                    || strings::has_prefix(text, b"bun:") =>
                {
                    text
                }
                None => continue,
            };
            if let Some(id) = builtins.find(canonical) {
                if !wanted.contains(&id) {
                    wanted.push(id);
                }
            }
        }
    }
    let mut i = 0;
    while i < wanted.len() {
        for dep in builtins.dependencies(wanted[i]) {
            if !wanted.contains(&dep) {
                wanted.push(dep);
            }
        }
        i += 1;
    }
    wanted
}

/// `--compile --bytecode`: the executable also carries ahead-of-time bytecode for the internal modules (node:fs, …) the
/// bundle imports and everything those can require (while loading or lazily later), so their first `require` decodes
/// instead of parsing. One
/// `OutputKind::BuiltinBytecode` per module; StandaloneModuleGraph::to_bytes lays them out and InternalModuleRegistry
/// picks them up by id. The modules, their ids and (when compiling for another platform) their sources come from the
/// builtins section of the executable the bundle is going into.
fn append_internal_module_bytecode(
    c: &LinkerContext,
    log: &bun_ast::Log,
    output_files: &mut Vec<options::OutputFile>,
    external_strings: Option<core::ptr::NonNull<crate::bundle_v2::dispatch::EncoderStringTable>>,
    // With an order file the internal modules are more modules of the link's one payload, and their output files say
    // where in it, like the chunks'.
    mut linked_bytecode: Option<&mut LinkedBytecode>,
    (wanted, builtins): (Vec<u32>, bun_exe_format::builtins::Builtins<'_>),
) {
    use crate::bundle_v2::dispatch;
    let target_section = c.options.target_builtins;
    // `wanted`'s modules as the builtins section has them, and (for a link) what the order files call their code.
    let modules: Vec<Option<bun_exe_format::builtins::Module<'_>>> =
        wanted.iter().map(|&id| builtins.module(id)).collect();
    for (index, id) in wanted.into_iter().enumerate() {
        let bytecode = if let Some(linked) = linked_bytecode.as_deref_mut() {
            // This executable's own builtins section has every module it has an id for.
            debug_assert!(target_section.is_some() || modules[index].is_some());
            let Some(module) = &modules[index] else {
                continue;
            };
            // Another executable's builtins may be another version's, in a syntax the parser here does not take.
            let names = linked.internal_names[index].take();
            if names.is_none() {
                log.add_warning_fmt(
                    None,
                    bun_ast::Loc::EMPTY,
                    format_args!(
                        "the bytecode order files cannot place the functions of {}: they have no names",
                        bstr::BStr::new(module.name)
                    ),
                );
            }
            linked
                .encoder
                .add_internal_module(
                    id,
                    module,
                    target_section.map(|_| builtins.source_stamp),
                    c.options.bytecode_depth,
                    names.as_ref(),
                )
                .then(|| {
                    if let Some((_, names_out)) = &mut linked.names_out {
                        crate::bytecode_order::write_names_of(
                            names_out,
                            module.name,
                            names.as_ref(),
                        );
                    }
                    linked.output_files.push(output_files.len() as u32);
                    Box::default()
                })
        } else {
            match target_section {
                Some(_) => builtins.module(id).and_then(|m| {
                    dispatch::generate_internal_module_bytecode_from_source(
                        &m,
                        builtins.source_stamp,
                        c.options.bytecode_depth,
                        external_strings,
                    )
                }),
                None => dispatch::generate_internal_module_bytecode(
                    id,
                    c.options.bytecode_depth,
                    external_strings,
                ),
            }
        };
        let Some(bytecode) = bytecode else {
            continue;
        };
        debug!("Internal module bytecode {}: {} bytes", id, bytecode.len());
        output_files.push(options::OutputFile::init(options::OutputFileInit {
            output_path: id.to_string().into_bytes().into_boxed_slice(),
            input_path: Box::default(),
            input_loader: Loader::Js,
            hash: None,
            output_kind: options::OutputKind::BuiltinBytecode,
            loader: Loader::File,
            size: Some(bytecode.len()),
            display_size: bytecode.len() as u32,
            data: options::OutputFileData::Buffer { data: bytecode },
            side: None,
            entry_point_index: None,
            is_executable: false,
            ..Default::default()
        }));
    }
}

struct ChunkTask<'o, 'r, 'a> {
    output: &'o mut ChunkOutput<'r, 'a>,
    compile_results: &'r mut [CompileResult],
}

impl<'r, 'a> ChunkTask<'_, 'r, 'a> {
    /// Makes the last changes to the compile results, which the output only reads.
    fn assign_compile_results(
        &mut self,
        worker: &mut Worker,
        c: &LinkerContext,
        chunk: &Chunk,
    ) -> &mut ChunkOutput<'r, 'a> {
        let results = core::mem::take(&mut self.compile_results);
        remove_duplicate_css_rules(worker, c, chunk, results);
        self.output.compile_results = results;
        self.output
    }
}

fn chunk_tasks<'o, 'r, 'a>(
    chunks: &[Chunk],
    outputs: &'o mut [ChunkOutput<'r, 'a>],
    compile_results: &'r mut [CompileResult],
) -> Vec<ChunkTask<'o, 'r, 'a>> {
    (outputs.iter_mut())
        .zip(split_compile_results(chunks, compile_results))
        .map(|(output, compile_results)| ChunkTask {
            output,
            compile_results,
        })
        .collect()
}

/// Runs on the pool, for each chunk.
fn generate_chunk<'r, 'a>(
    &(c, chunks): &(&LinkerContext<'r, 'a>, &[Chunk<'a>]),
    task: &mut ChunkTask<'_, 'r, 'a>,
    chunk_index: usize,
) {
    let mut worker = Worker::get(c.bundle);
    let chunk = &chunks[chunk_index];
    let output = task.assign_compile_results(&mut worker, c, chunk);
    let result = match chunk.content {
        crate::chunk::Content::Javascript(_) => {
            post_process_js_chunk(c, &worker, chunks, chunk, chunk_index, output)
        }
        crate::chunk::Content::Css(_) => post_process_css_chunk(c, chunks, chunk, output),
        crate::chunk::Content::Html => return post_process_html_chunk(c, chunks, chunk, output),
    };
    panic_on_error(result);
}

fn panic_on_error(result: crate::Result<()>) {
    if let Err(err) = result {
        bun_core::Output::panic(format_args!("TODO: handle error: {}", err.name()));
    }
}

/// Runs on the pool, for compile result `i` of chunk `chunk_index`.
fn generate_compile_result<'a>(
    c: &LinkerContext<'_, 'a>,
    chunks: &[Chunk<'a>],
    outputs: &[ChunkOutput],
    chunk_index: usize,
    i: usize,
) -> CompileResult {
    let mut worker = Worker::get(c.bundle);
    let chunk = &chunks[chunk_index];
    match &chunk.content {
        crate::chunk::Content::Javascript(js) => generate_compile_result_for_js_chunk(
            &mut worker,
            c,
            chunk,
            &outputs[chunk_index].renamer,
            js.parts_in_chunk_in_order[i],
        ),
        crate::chunk::Content::Css(css) => {
            let order = &css.imports_in_chunk_in_order;
            generate_compile_result_for_css_chunk(&mut worker, c, chunk, order, i, None)
        }
        crate::chunk::Content::Html => generate_compile_result_for_html_chunk(c, chunk, chunks),
    }
}

fn file_of_compile_result(chunk: &Chunk<'_>, i: usize) -> Option<Index> {
    match &chunk.content {
        crate::chunk::Content::Javascript(js) => {
            Some(js.parts_in_chunk_in_order.get(i)?.source_index)
        }
        crate::chunk::Content::Css(css) => match css.imports_in_chunk_in_order.get(i)?.kind {
            crate::chunk::CssImportOrderKind::SourceIndex(file) => Some(file),
            _ => None,
        },
        crate::chunk::Content::Html => None,
    }
}

/// Position of each chunk in the order a `--compile` executable is expected to
/// load it: the entry point's static cross-chunk imports in evaluation order,
/// then the closures of its dynamic imports (`import()` and split `require()`
/// chunks), breadth-first. The standalone
/// module graph lays modules out by this so booting faults in one run of pages
/// rather than one page per chunk scattered across the payload. Also returns
/// how many of the positions make up the static closure of the entry point
/// the executable runs: the first server-side one, as `to_bytes` picks it.
/// `output_files[i]` is chunk `i`'s output file.
fn chunk_load_order(
    chunks: &[Chunk],
    output_files: &[options::OutputFile],
    target_is_bun: bool,
) -> (Vec<u32>, u32) {
    let mut visited = AutoBitSet::init_empty(chunks.len()).expect("oom");
    let mut order: Vec<u32> = Vec::with_capacity(chunks.len());
    let entry_points = |side_is_client: bool| {
        output_files[..chunks.len()]
            .iter()
            .enumerate()
            .filter(move |(_, file)| {
                file.output_kind == options::OutputKind::EntryPoint
                    && (file.side == Some(options::Side::Client)) == side_is_client
            })
            .map(|(i, _)| i as u32)
    };
    let mut dynamic_frontier: std::collections::VecDeque<u32> =
        entry_points(false).chain(entry_points(true)).collect();

    let mut stack: Vec<(u32, usize)> = Vec::new();
    let mut startup_count: Option<u32> = None;
    while let Some(root) = dynamic_frontier.pop_front() {
        if visited.is_set(root as usize) {
            continue;
        }
        visited.set(root as usize);
        stack.push((root, 0));
        // Post-order over static imports: a module's dependencies evaluate before it.
        while let Some(&(chunk_index, next_import)) = stack.last() {
            match chunks[chunk_index as usize]
                .cross_chunk_imports
                .get(next_import)
            {
                Some(import) => {
                    stack.last_mut().unwrap().1 += 1;
                    let dep = import.chunk_index;
                    // An HTML import puts browser-side chunks in a server build;
                    // those never load anything through `import.meta.require`.
                    let importer_is_bun = target_is_bun
                        && output_files[chunk_index as usize].side != Some(options::Side::Client);
                    if import.import_kind.can_be_lazy_chunk(importer_is_bun) {
                        dynamic_frontier.push_back(dep);
                    } else if !visited.is_set(dep as usize) {
                        visited.set(dep as usize);
                        stack.push((dep, 0));
                    }
                }
                None => {
                    stack.pop();
                    order.push(chunk_index);
                }
            }
        }
        // The first root is the entry point; everything placed so far is its static closure.
        startup_count.get_or_insert(order.len() as u32);
    }
    for chunk_index in 0..chunks.len() as u32 {
        if !visited.is_set(chunk_index as usize) {
            order.push(chunk_index);
        }
    }

    let mut position = vec![0u32; chunks.len()];
    for (i, &chunk_index) in order.iter().enumerate() {
        position[chunk_index as usize] = i as u32;
    }
    (position, startup_count.unwrap_or(0))
}

use crate::EntryPoint;

use crate::output_file::{BakeExtra, BakeRouteKind};
