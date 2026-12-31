use crate::mal_prelude::*;
use bun_core::string_joiner::{StringJoiner, Watcher};
use bun_sourcemap::{LineColumnOffset, LineColumnOffsetOptional};

use crate::bun_css::css_parser::{CHARSET_RULE, Encoding};
use crate::chunk::{ChunkOutput, Content, CssImportOrder, CssImportOrderKind};
use crate::legal_comments::LegalCommentList;
use crate::linker_context_mod::LinkerOptionsMode;
use crate::source_map::CompileResultsForSourceMap;
use crate::{Chunk, Index, LinkerContext, options};

/// Without the rule, the page still decides how a sheet in another encoding is read. In a `<style>` it always does.
pub(crate) fn declares_utf8(
    c: &LinkerContext<'_, '_>,
    log: &bun_ast::Log,
    imports: &[CssImportOrder<'_>],
) -> bool {
    if c.options.compile_mode.is_standalone_html() {
        return false;
    }
    let graph = c.parse_graph();
    let find = |encoding| {
        imports.iter().find_map(|import| match import.kind {
            CssImportOrderKind::SourceIndex(index) => Some(index.get() as usize).filter(|&it| {
                (graph.css_asts[it].as_ref()).is_some_and(|it| it.encoding == encoding)
            }),
            _ => None,
        })
    };
    let is_declared = find(Encoding::Utf8).is_some();
    let Some(other) = find(Encoding::Other).filter(|_| is_declared) else {
        return is_declared;
    };
    log.add_warning_fmt(
        None,
        bun_ast::Loc::EMPTY,
        format_args!(
            "@charset \"UTF-8\" is left out, since {} in the same output is not UTF-8",
            bun_core::fmt::quote(graph.input_files.items_source()[other].path.pretty),
        ),
    );
    false
}

/// This runs after we've already populated the compile results
pub(crate) fn post_process_css_chunk<'r, 'a: 'r>(
    c: &LinkerContext<'_, 'a>,
    chunks: &[Chunk],
    chunk: &Chunk<'a>,
    output: &mut ChunkOutput<'r, '_>,
) -> Result<(), crate::Error> {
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

    if matches!(&chunk.content, Content::Css(css) if css.declares_utf8) {
        j.push_static(CHARSET_RULE);
        line_offset.advance(CHARSET_RULE);
        if !c.options.minify_whitespace {
            j.push_static(b"\n");
            line_offset.advance(b"\n");
        }
        newline_before_comment = true;
    }

    // TODO: meta

    // Concatenate the generated CSS chunks together
    let compile_results = output.compile_results;

    let mut compile_results_for_source_map = CompileResultsForSourceMap::default();

    let sources: &[bun_ast::Source<'a>] = c.parse_graph().input_files.items_source();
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
    output.external_legal_comments = legal_comments.external;

    output.intermediate_output = c.break_output_into_pieces(j, chunks.len() as u32);
    // TODO: meta contents

    if chunk.content.sourcemap(&c.options) != options::SourceMapOption::None {
        output.source_map = c.generate_source_map_for_chunk(
            chunks,
            chunk,
            output,
            &compile_results_for_source_map,
        )?;
    }

    output.isolated_hash = c.generate_isolated_hash(chunk, output);

    Ok(())
}
