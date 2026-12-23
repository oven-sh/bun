use bun_core::string_joiner::StringJoiner;

use crate::chunk::ChunkOutput;
use crate::{Chunk, LinkerContext};

pub(crate) fn post_process_html_chunk<'r, 'a: 'r>(
    c: &LinkerContext,
    chunks: &[Chunk],
    chunk: &Chunk<'a>,
    output: &mut ChunkOutput<'r, '_>,
) {
    // This is where we split output into pieces
    let mut j = StringJoiner::default();

    for compile_result in output.compile_results {
        j.push_static(compile_result.code());
    }

    j.ensure_newline_at_end();

    output.intermediate_output = c.break_output_into_pieces(j, chunks.len() as u32);

    output.isolated_hash = c.generate_isolated_hash(chunk, output);
}
