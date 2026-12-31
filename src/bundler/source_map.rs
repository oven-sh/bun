//! Joins the mappings of each printed file into the source map of an output file.

use std::io::Write as _;

use bun_collections::ArrayHashMap;
use bun_core::string_joiner::StringJoiner;
use bun_core::{FeatureFlags, MutableString, strings};
use bun_js_printer::{Encoding, NotUtf8, write_pre_quoted_string_inner};
use bun_paths::Path;
use bun_sourcemap::input_source_map::{InputSourceMap, SourceLocation};
use bun_sourcemap::{
    DebugIDFormatter, LineColumnOffset, LineColumnOffsetOptional, SourceMapPieces, SourceMapState,
    VLQ, url,
};

use crate::cheap_prefix_normalizer;
use crate::options::SourceMapOption;

struct CompileResultForSourceMap<'r> {
    /// From the end of the previous result.
    generated_offset: LineColumnOffset,
    /// `None` for a "null" mapping, which says that the code after it has no source.
    source_map_chunk: Option<&'r bun_sourcemap::Chunk>,
    source_index: u32,
}

#[derive(Default)]
pub(crate) struct CompileResultsForSourceMap<'r>(Vec<CompileResultForSourceMap<'r>>);

pub(crate) struct DataForSourceMap<'r> {
    pub(crate) path: &'r bun_paths::fs::Path<'r>,
    pub(crate) quoted_contents: Option<&'r [u8]>,
    pub(crate) input_source_map: Option<&'r InputSourceMap>,
}

#[derive(Clone, Copy)]
pub(crate) struct SourceMapOptions<'r> {
    /// What `sources` are relative to.
    pub(crate) chunk_abs_dir: &'r [u8],
    pub(crate) sources_are_urls: bool,
    pub(crate) debug_id: Option<u64>,
    pub(crate) can_have_shifts: bool,
    /// `sourcesContent` is most of a map. See `Chunk::source_map_with_contents`.
    pub(crate) omit_contents: bool,
}

impl SourceMapOptions<'_> {
    fn source_for_file(&self, abs_path: &[u8]) -> Vec<u8> {
        let relative = Path::relative(self.chunk_abs_dir, abs_path).into_portable();
        if self.sources_are_urls {
            url::source_from_path(&relative)
        } else {
            relative.to_vec()
        }
    }
}

impl<'r> CompileResultsForSourceMap<'r> {
    /// Records that `code` starts at `prev_offset`, and moves `prev_offset` past it.
    pub(crate) fn push(
        &mut self,
        prev_offset: &mut LineColumnOffsetOptional,
        code: &[u8],
        source_map_chunk: Option<&'r bun_sourcemap::Chunk>,
        source_index: u32,
    ) {
        let LineColumnOffsetOptional::Value(generated_offset) = *prev_offset else {
            return;
        };
        let follows_mapping = (self.0.last()).is_some_and(|last| last.source_map_chunk.is_some());
        if source_map_chunk.is_some() || (follows_mapping && !code.is_empty()) {
            self.0.push(CompileResultForSourceMap {
                generated_offset,
                source_map_chunk,
                source_index,
            });
            prev_offset.reset();
        }
        if source_map_chunk.is_none() {
            prev_offset.advance(code);
        }
    }

    pub(crate) fn generate_source_map<'d>(
        &self,
        data_for_source_map: &dyn Fn(u32) -> DataForSourceMap<'d>,
        options: SourceMapOptions<'_>,
    ) -> crate::Result<SourceMapPieces> {
        let _trace = bun_core::perf::trace("Bundler.generateSourceMapForChunk");

        // A file can have several results, but its sources are only written once.
        let mut source_index_to_sources_index: ArrayHashMap<u32, i32> = ArrayHashMap::new();
        let mut items: Vec<Vec<u8>> = Vec::new();
        for result in self.0.iter().filter(|r| r.source_map_chunk.is_some()) {
            let entry = source_index_to_sources_index.get_or_put(result.source_index);
            if entry.found_existing {
                continue;
            }
            *entry.value_ptr = items.len() as i32;

            let data = data_for_source_map(result.source_index);
            if let Some(input_source_map) = data.input_source_map {
                for source in &input_source_map.sources {
                    items.push(match &source.location {
                        SourceLocation::File(path) => options.source_for_file(path),
                        SourceLocation::Url(url) => url.to_vec(),
                    });
                }
            } else if data.path.is_file() {
                items.push(options.source_for_file(data.path.text));
            } else {
                items.push(data.path.pretty.to_vec());
            }
        }

        let mut sources = MutableString::init_empty();
        for (i, source) in items.iter().enumerate() {
            if i != 0 {
                sources.list.extend_from_slice(b", ");
            }
            bun_js_printer::quote_for_json(source, &mut sources, false)?;
        }

        let mut j = StringJoiner::default();
        j.push_static(b"{\n  \"version\": 3,\n  \"sources\": [");
        j.push(&sources.list);
        j.push_static(b"],\n  \"sourcesContent\": [");
        let mut pieces = SourceMapPieces::init();
        pieces.contents_offset = j.len;
        let files = source_index_to_sources_index.keys();
        if options.omit_contents {
            pieces.omitted_contents = files.to_vec();
        } else {
            push_contents(&mut j, files, data_for_source_map);
        }
        j.push_static(b"\n  ],\n  \"mappings\": \"");

        let mappings_start = j.len;
        let mut prev_end_state = SourceMapState::default();
        let mut prev_column_offset = 0;
        let mut prev_original_name = 0;
        let mut total_names = 0;
        for result in &self.0 {
            let sources_index = source_index_to_sources_index.get(&result.source_index);
            let mut start_state = SourceMapState {
                source_index: sources_index.copied().unwrap_or(0),
                generated_line: result.generated_offset.lines.zero_based(),
                generated_column: result.generated_offset.columns.zero_based(),
                ..Default::default()
            };
            if start_state.generated_line == 0 {
                start_state.generated_column += prev_column_offset;
            }

            let Some(chunk) = result.source_map_chunk else {
                bun_sourcemap::append_null_mapping(&mut j, prev_end_state, start_state);
                prev_end_state.generated_column = start_state.generated_column;
                prev_column_offset = start_state.generated_column;
                continue;
            };

            let mappings: &[u8] = &chunk.buffer.list;
            let before_name =
                (chunk.names.as_ref()).map_or(mappings.len(), |n| n.first_name_offset);
            let (head, tail) = mappings.split_at(before_name);
            bun_sourcemap::append_source_map_chunk(&mut j, prev_end_state, start_state, head);

            // The first name of a chunk has index 0, which is one byte.
            if let (Some(names), [_, rest @ ..]) = (&chunk.names, tail) {
                j.push_cloned(VLQ::encode(total_names - prev_original_name).slice());
                j.push(rest);
                prev_original_name = total_names + names.last_index;
                total_names += names.count;
            }

            prev_end_state = chunk.end_state;
            prev_end_state.source_index += start_state.source_index;
            prev_column_offset = chunk.final_generated_column;

            // If this was all one line, include the column offset from the start
            if prev_end_state.generated_line == 0 {
                prev_end_state.generated_column += start_state.generated_column;
                prev_column_offset += start_state.generated_column;
            }
        }
        let mappings_end = j.len;

        if let Some(id) = options.debug_id {
            j.push_static(b"\",\n  \"debugId\": \"");
            j.push_cloned(DebugIDFormatter { id }.to_string().as_bytes());
        }
        j.push_static(b"\",\n  \"names\": [");
        let names = (self.0.iter()).filter_map(|result| result.source_map_chunk?.names.as_ref());
        for (i, names) in names.enumerate() {
            if i != 0 {
                j.push_static(b", ");
            }
            j.push(&names.quoted.list);
        }
        j.push_static(b"]\n}");

        pieces.prefix = j.done().into_vec();
        if options.can_have_shifts {
            pieces.suffix = pieces.prefix.split_off(mappings_end);
            pieces.mappings = pieces.prefix.split_off(mappings_start);
        }
        Ok(pieces)
    }
}

/// For a JSON string. Code has an escape every few bytes, too close for a search and a copy each.
pub(crate) fn escape_contents(
    mut text: &[u8],
    out: &mut bun_alloc::AstVec<u8>,
) -> bun_js_printer::Result<()> {
    const EACH: u64 = u64::MAX / 0xFF;
    while !text.is_empty() {
        while let Some((block, rest)) = text.split_first_chunk::<8>() {
            let bytes = u64::from_le_bytes(*block);
            let equal_to = |byte: u8| (bytes ^ (EACH * u64::from(byte))).wrapping_sub(EACH);
            let below_space = bytes.wrapping_sub(EACH * 0x20);
            // A borrow can only set wrong bits after the first right one.
            let special = (bytes | below_space | equal_to(b'"') | equal_to(b'\\')) & (EACH * 0x80);
            out.extend_from_slice(block);
            if special != 0 {
                let plain = special.trailing_zeros() as usize / 8;
                out.truncate(out.len() - block.len() + plain);
                text = &text[plain..];
                break;
            }
            text = rest;
        }
        let (escape, rest) = match text {
            [b'\n', rest @ ..] => (b'n', rest),
            [b'\r', rest @ ..] => (b'r', rest),
            [b'\t', rest @ ..] => (b't', rest),
            [byte @ (b'"' | b'\\'), rest @ ..] => (*byte, rest),
            _ => {
                let end = strings::index_of_char_usize(text, b'\n').unwrap_or(text.len());
                let (line, rest) = text.split_at(end);
                write_pre_quoted_string_inner::<_, { Encoding::Utf8 }, false>(
                    line,
                    out,
                    b'"',
                    /* ascii_only */ false,
                    /* json */ true,
                    NotUtf8::Replace,
                )?;
                text = rest;
                continue;
            }
        };
        out.extend_from_slice(&[b'\\', escape]);
        text = rest;
    }
    Ok(())
}

#[optimize(size)]
fn push_contents<'j, 'd: 'j>(
    j: &mut StringJoiner<'j>,
    files: &[u32],
    data_for_source_map: &dyn Fn(u32) -> DataForSourceMap<'d>,
) {
    let mut separator: &[u8] = b"\n    ";
    let mut push = |quoted_contents: Option<&'d [u8]>| {
        j.push(core::mem::replace(&mut separator, b",\n    "));
        j.push(quoted_contents.unwrap_or(b"null"));
    };
    for &source_index in files {
        let data = data_for_source_map(source_index);
        match data.input_source_map {
            Some(map) => (map.sources.iter()).for_each(|it| push(it.quoted_contents.as_deref())),
            None => push(data.quoted_contents),
        }
    }
}

pub(crate) fn css_source_map_chunk(
    code: &[u8],
    mappings: &[bun_css::printer::Mapping],
    input_source_map: Option<&InputSourceMap>,
) -> Option<bun_sourcemap::Chunk> {
    if mappings.is_empty() {
        return None;
    }
    let mut builder = bun_sourcemap::chunk::Builder {
        input_source_map: input_source_map.map(|map| (map, 0)),
        // This maps each declaration to its rule.
        cover_lines_without_mappings: true,
        ..Default::default()
    };
    for mapping in mappings {
        // The last rule may have printed nothing.
        if let Some((before, [_, ..])) = code.split_at_checked(mapping.generated_offset) {
            builder.add_mapping_to_position(
                mapping.original_line as i32,
                mapping.original_column as i32,
                before,
            );
        }
    }
    (!builder.source_map.should_ignore()).then(|| builder.generate_chunk(code))
}

/// How an output file refers to a file that is named after it, such as its source map.
pub(crate) struct SidecarLink(Vec<u8>);

impl SidecarLink {
    pub(crate) fn new(public_path: &[u8], final_rel_path: &[u8]) -> Self {
        Self::from_parts(if public_path.is_empty() {
            [b"", bun_paths::basename(final_rel_path)]
        } else {
            cheap_prefix_normalizer(public_path, final_rel_path)
        })
    }

    /// `prefix` is a URL already.
    pub(crate) fn from_parts([prefix, path]: [&[u8]; 2]) -> Self {
        let mut url = prefix.to_vec();
        url::append_to_comment(&mut url, path);
        Self(url)
    }

    /// Without the extension of the other file.
    pub(crate) fn url(&self) -> &[u8] {
        &self.0
    }
}

#[derive(Clone, Copy)]
pub(crate) enum CommentSyntax {
    Js,
    Css,
}

/// Appends the comments that lead from an output file to `source_map`. Returns the contents of the
/// `.map` file, if there is one.
pub(crate) fn link_source_map(
    code: &mut Vec<u8>,
    source_map: Box<[u8]>,
    option: SourceMapOption,
    link: &SidecarLink,
    debug_id: Option<u64>,
    syntax: CommentSyntax,
) -> Option<Box<[u8]>> {
    let mut before = Vec::new();
    let (mut inlined, mut after): (&[u8], &[u8]) = (b"", b"");

    // This comment must go before the sourceMappingURL comment
    if let Some(id) = debug_id {
        let _ = write!(before, "\n//# debugId={}\n", DebugIDFormatter { id });
    }

    if matches!(option, SourceMapOption::Linked | SourceMapOption::Inline) {
        before.extend_from_slice(match syntax {
            CommentSyntax::Js => b"//",
            CommentSyntax::Css => b"/*",
        });
        before.extend_from_slice(b"# sourceMappingURL=");
        if option == SourceMapOption::Linked {
            before.extend_from_slice(link.url());
            before.extend_from_slice(b".map");
        } else {
            before.extend_from_slice(b"data:application/json;base64,");
            inlined = &source_map;
        }
        after = match syntax {
            CommentSyntax::Js => b"\n",
            CommentSyntax::Css => b" */\n",
        };
    }

    code.reserve_exact(before.len() + bun_base64::encode_len(inlined) + after.len());
    code.extend_from_slice(&before);
    bun_base64::encode_append(code, inlined);
    code.extend_from_slice(after);

    option.has_external_files().then_some(source_map)
}

impl crate::chunk::ChunkOutput<'_, '_> {
    pub(crate) fn debug_id(&self, chunk: &crate::Chunk) -> Option<u64> {
        (FeatureFlags::SOURCE_MAP_DEBUG_ID && chunk.content.is_javascript())
            .then_some(self.isolated_hash)
    }

    /// Completes what `finish_code` returned for a chunk that goes straight to disk.
    pub(crate) fn source_map_with_contents<'j>(
        &self,
        c: &'j crate::LinkerContext,
        source_map: &'j [u8],
    ) -> StringJoiner<'j> {
        let pieces = &self.source_map;
        let (before, after) = source_map.split_at(pieces.contents_offset);
        let mut j = StringJoiner::default();
        j.push(before);
        push_contents(&mut j, &pieces.omitted_contents, &|index| {
            c.data_for_source_map(index)
        });
        j.push(after);
        j
    }

    /// Ends `code` with the comments that link to other files. Returns the contents of the `.map`
    /// file, if there is one.
    pub(crate) fn finish_code(
        &mut self,
        c: &crate::LinkerContext,
        chunk: &crate::Chunk,
        code: &mut crate::chunk::CodeResult,
        link: &SidecarLink,
    ) -> Option<Box<[u8]>> {
        let mut comments = Vec::new();
        crate::legal_comments::append_link(
            &mut comments,
            c.options.legal_comments,
            &self.external_legal_comments,
            link,
        );
        let mut buffer = core::mem::take(&mut code.buffer).into_vec();
        buffer.reserve_exact(comments.len());
        buffer.append(&mut comments);

        let source_map = match chunk.content.sourcemap(&c.options) {
            SourceMapOption::None => None,
            option => link_source_map(
                &mut buffer,
                self.source_map.finalize(&code.shifts),
                option,
                link,
                self.debug_id(chunk),
                match chunk.content.is_javascript() {
                    true => CommentSyntax::Js,
                    false => CommentSyntax::Css,
                },
            ),
        };

        code.buffer = buffer.into_boxed_slice();
        source_map
    }
}
