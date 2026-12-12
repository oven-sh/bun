use crate::mal_prelude::*;
use bun_core::string_joiner::{StringJoiner, Watcher};
use bun_sourcemap::{LineColumnOffset, LineColumnOffsetOptional};

use super::find_duplicate_css_rules::remove_duplicate_css_rules;
use crate::legal_comments::LegalCommentList;
use crate::linker_context_mod::{GenerateChunkCtx, LinkerOptionsMode};
use crate::source_map::CompileResultsForSourceMap;
use crate::thread_pool;
use crate::{Chunk, Index, options};

/// This runs after we've already populated the compile results
pub(crate) fn post_process_css_chunk(
    ctx: GenerateChunkCtx,
    worker: &mut thread_pool::Worker,
    chunk: &mut Chunk,
) -> Result<(), crate::Error> {
    let c = ctx.c;
    remove_duplicate_css_rules(worker, c, chunk);

    // Avoid FRU `..Default::default()` — StringJoiner impls Drop (E0509).
    let mut j = StringJoiner::default();
    j.watcher = Watcher {
        input: chunk.unique_key,
        ..Default::default()
    };

    let mut line_offset: LineColumnOffsetOptional =
        if chunk.content.sourcemap(&c.options) != options::SourceMapOption::None {
            LineColumnOffsetOptional::Value(LineColumnOffset::default())
        } else {
            LineColumnOffsetOptional::Null
        };

    let mut newline_before_comment = false;

    // TODO: css banner
    // if len(c.options.CSSBanner) > 0 {
    //     prevOffset.AdvanceString(c.options.CSSBanner)
    //     j.AddString(c.options.CSSBanner)
    //     prevOffset.AdvanceString("\n")
    //     j.AddString("\n")
    // }

    // TODO: (this is where we would put the imports)
    // Generate any prefix rules now
    // (THIS SHOULD BE SET WHEN GENERATING PREFIX RULES!)
    // newline_before_comment = true;

    // TODO: meta

    // Concatenate the generated CSS chunks together
    let compile_results = &chunk.compile_results_for_chunk;

    let mut compile_results_for_source_map = CompileResultsForSourceMap::default();

    let sources: &[bun_ast::Source] = c.parse_graph().input_files.items_source();
    for compile_result in compile_results.iter() {
        let source_index = compile_result.source_index();

        if c.options.mode == LinkerOptionsMode::Bundle
            && !c.options.minify_whitespace
            && Index::init(source_index).is_valid()
        {
            if newline_before_comment {
                j.push_static(b"\n");
                line_offset.advance(b"\n");
            }

            let pretty: &[u8] = c.options.code_path(&sources[source_index as usize].path);

            j.push_static(b"/* ");
            line_offset.advance(b"/* ");

            // A `*/` in the path would terminate the comment early and let the
            // rest of the path be parsed as CSS in the bundled output.
            if bun_core::strings::contains(pretty, b"*/") {
                let mut escaped = Vec::with_capacity(pretty.len() + 1);
                for &byte in pretty {
                    if byte == b'/' && escaped.last() == Some(&b'*') {
                        escaped.push(b'\\');
                    }
                    escaped.push(byte);
                }
                line_offset.advance(&escaped);
                j.push_owned(escaped.into_boxed_slice());
            } else {
                j.push_static(pretty);
                line_offset.advance(pretty);
            }

            j.push_static(b" */\n");
            line_offset.advance(b" */\n");
        }

        if !compile_result.code().is_empty() {
            newline_before_comment = true;
        }

        // Save the offset to the start of the stored JavaScript
        // code() borrows from
        // compile_results which outlives the joiner; treat as static (no copy/free).
        j.push_static(compile_result.code());

        compile_results_for_source_map.push(
            &mut line_offset,
            compile_result.code(),
            compile_result.source_map_chunk(),
            source_index,
        );
    }

    // Make sure the file ends with a newline
    j.ensure_newline_at_end();

    let mut legal_comment_list = LegalCommentList::default();
    for compile_result in compile_results.iter() {
        let source_index = Index::init(compile_result.source_index());
        if source_index.is_valid()
            && let Some(sheet) = &c.parse_graph().css_asts[source_index.get() as usize]
        {
            let comments = sheet
                .comments
                .extracted_legal_comments(c.options.legal_comments);
            legal_comment_list.add(&sources[source_index.get() as usize].path, comments);
        }
    }
    let legal_comments =
        legal_comment_list.extract(c.options.legal_comments, chunk.closing_tag_for_content());
    j.push_owned(legal_comments.end_of_file);
    chunk.external_legal_comments = legal_comments.external;

    let alloc = worker.arena();
    // SAFETY: every borrowed node in `j` points into `chunk.compile_results_for_chunk`
    // (filled in place before post-processing, never reassigned afterwards), graph
    // source paths, or `'static` literals; `watcher.input` is
    // `chunk.unique_key` (bundle arena). All of these outlive the joiner stored in
    // `chunk.intermediate_output`, which is only read while the chunk and the linker
    // graph are alive.
    let mut j = unsafe { j.detach_lifetime() };
    chunk.intermediate_output =
        bun_core::handle_oom(c.break_output_into_pieces(alloc, &mut j, ctx.chunks.len() as u32));
    // TODO: meta contents

    chunk.isolated_hash = c.generate_isolated_hash(chunk);
    // chunk.flags.is_executable = is_executable;

    if chunk.content.sourcemap(&c.options) != options::SourceMapOption::None {
        chunk.output_source_map =
            c.generate_source_map_for_chunk(chunk, &compile_results_for_source_map)?;
    }

    Ok(())
}
