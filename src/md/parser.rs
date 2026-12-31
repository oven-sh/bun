// Sub-modules

use core::cell::{Cell, RefCell};
use core::sync::atomic::{AtomicUsize, Ordering};
use std::collections::VecDeque;

// What a byte can mean in inline content: `MARK_*`. 0: nothing, and the scans
// in inlines.rs and links.rs do not look at it.
pub(crate) type MarkCharMap = [u8; 256];
/// `[`
pub(crate) const MARK_OPENER: u8 = 1 << 0;
/// `]`
pub(crate) const MARK_CLOSER: u8 = 1 << 1;
/// `*`, `_`, `~`
pub(crate) const MARK_DELIMITER: u8 = 1 << 2;
/// `hidden_at` can find something at it.
pub(crate) const MARK_HIDES: u8 = 1 << 3;
/// One of `Extensions::span_bytes`.
pub(crate) const MARK_EXTENSION: u8 = 1 << 4;
pub(crate) const MARK_OTHER: u8 = 1 << 5;
use bun_core::StackCheck;

use super::html_renderer::HtmlRenderer;
use super::types::{
    Align, BlockType, Container, ContainerEnds, Extensions, Flags, HtmlBlockType, OFF, Renderer,
    Strikethrough, TABLE_MAXCOLCOUNT, VerbatimLine,
};
use crate::RenderOptions;

// Rust has no struct-scoped type
// aliases, so these live at module scope as `parser::EmphDelim` etc.
pub(crate) use super::inlines::{EmphDelim, HtmlScanMemo};
pub(crate) use super::ref_defs::RefDef;

/// Parser context holding all state during parsing.
// `text` is a caller-owned borrow for the parser's lifetime.
// PORTING.md's mechanical-port guidance was "no struct lifetimes", but raw-ptr
// here would obscure every `ch()` call; one obvious `'a` is the honest mapping.
pub(crate) struct Parser<'a> {
    pub(crate) text: &'a [u8],
    pub(crate) size: OFF,
    pub(crate) has_carriage_return: bool,
    pub(crate) flags: Flags,

    // Output
    pub(crate) renderer: Renderer<'a>,
    pub(crate) image_nesting_level: u32,
    pub(crate) link_nesting_level: u32,

    // Code indent offset: 4 normally, maxInt if no_indented_code_blocks
    pub(crate) code_indent_offset: u32,

    // Mark character map — the characters that need special handling
    pub(crate) mark_char_map: MarkCharMap,
    // Where the bytes of the inline content that is being processed are that
    // `mark_char_map` has, and all that they can mean.
    pub(crate) marks: Vec<OFF>,
    pub(crate) marks_seen: u8,
    // What hides markers in that content, in its order.
    pub(crate) hidden: Vec<crate::inlines::Hidden>,
    // How many times inline content has been processed.
    pub(crate) inline_serial: u32,

    // Dynamic arrays
    pub(crate) containers: Vec<Container>,
    pub(crate) blocks: Vec<BlockHeader>,
    // The lines of `blocks`, in their order, then those of `current_block`.
    pub(crate) block_lines: Vec<VerbatimLine>,
    pub(crate) buffer: Vec<u8>,
    pub(crate) emph_delims: Vec<EmphDelim>,
    // Scratch storage recycled by resolve_emphasis_delimiters (inlines.rs).
    pub(crate) prev_candidate: Vec<usize>,
    // Scratch storage recycled by compute_bracket_matches (links.rs) so inline
    // processing does not allocate a bracket-pair map per block.
    pub(crate) bracket_pairs: Vec<crate::links::Bracket>,
    // Label-frame stack recycled by process_inline_content (inlines.rs) so
    // blocks with links do not allocate a frame stack per block.
    pub(crate) label_frames: Vec<crate::inlines::LabelFrame>,
    // Memo of failed closing-delimiter searches in find_html_tag (inlines.rs).
    // Cell because find_html_tag is a &self query reached from both &self and
    // &mut self scanners.
    pub(crate) html_scan_memo: Cell<HtmlScanMemo>,
    pub(crate) code_span_ends: RefCell<crate::inlines::CodeSpanEnds>,
    // No thematic break starts between these two places. See `is_hr_line`.
    pub(crate) not_hr: Cell<(OFF, OFF)>,

    // Number of active containers
    pub(crate) n_containers: u32,
    // Where in `containers` the open `:::` are, the innermost last
    pub(crate) directives: Vec<u32>,
    // The same for `>`. Only kept if `keeps_quotes`
    pub(crate) quotes: Vec<u32>,
    // See `set_container_ends`. Only kept if `track`
    pub(crate) container_ends: VecDeque<ContainerEnds>,

    // Current block being built
    pub(crate) current_block: Option<BlockHeader>,
    // Where its lines start in `block_lines`.
    pub(crate) current_block_first_line: usize,

    // HTML block tracking
    pub(crate) html_block_type: Option<HtmlBlockType>,
    // Fenced code block indent
    pub(crate) fence_indent: u32,

    // Table column alignments
    pub(crate) table_alignments: [Align; TABLE_MAXCOLCOUNT as usize],

    // Ref defs
    pub(crate) ref_defs: Vec<RefDef>,
    pub(crate) ref_def_labels: bun_collections::StringSet,

    // State
    pub(crate) last_line_has_list_loosening_effect: bool,
    pub(crate) last_list_item_starts_with_two_blank_lines: bool,
    // The last of `blocks` is the opener of a list item.
    pub(crate) last_header_opens_list_item: bool,
    // Nothing is on the last line behind the `[ ]` of its list item
    pub(crate) last_line_is_only_a_task_mark: bool,
    pub(crate) max_ref_def_output: u64,

    // Stack overflow protection for recursive inline processing
    pub(crate) stack_check: StackCheck,

    // `Some` if `RendererImpl::wants_source`
    pub(crate) track: Option<SourceTracking>,
    // How many emphasis and strikethrough spans are open
    pub(crate) emph_depth: u32,
    pub(crate) reuse: Option<Box<crate::stream::Reuse>>,
    // Where the line that is being analyzed starts.
    pub(crate) line_beg: OFF,
    // That line is the `:::` that ends the outermost of the containers that it ends.
    pub(crate) is_directive_end: bool,
    pub(crate) extensions: Option<Extensions<'a>>,
    // Where each line of the inline content that is being processed starts in
    // it, and in the document.
    pub(crate) inline_lines: Vec<(u32, OFF)>,
    // The index of the one of them that was asked about last.
    pub(crate) inline_line: usize,
    // `Extensions::leaf_bytes`
    pub(crate) starts_extension_leaf: bun_collections::ByteSet,
    // The labels of the footnotes that are defined, normalized.
    pub(crate) footnote_labels: bun_collections::StringSet,
}

pub(crate) struct SourceTracking {
    pub(crate) subject: Subject,
    // What `container_source` is told, for each container opener and closer
    // in `blocks`, in their order.
    pub(crate) container_sources: Vec<(OFF, OFF, u32)>,
    // Where the lines of the document start.
    pub(crate) line_starts: Vec<OFF>,
}

/// What inline offsets are offsets in.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Subject {
    Document,
    /// `RendererImpl::wants_inline_content`
    InlineContent,
}

#[derive(Clone, Copy)]
pub struct BlockHeader {
    pub(crate) block_type: BlockType,
    pub(crate) flags: u32,
    pub(crate) data: u32,
    pub(crate) n_lines: u32,
}

/// `Parser`'s error type: the union of `{ OutOfMemory, JSError }`
/// with the parser-specific `{ StackOverflow, InputTooLarge, TooManyBlocks }`.
// (`bun_jsc::JsError` covers the first two, but the md crate sits below
// `bun_jsc` in the layering, so the variants stay flat here.)
pub(crate) type Error = ParserError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, strum::IntoStaticStr)]
pub enum ParserError {
    OutOfMemory,
    JSError,
    StackOverflow,
    /// The input is longer than [`MAX_INPUT_LEN`], so the parser's `u32`
    /// offset arithmetic cannot address it.
    InputTooLarge,
    /// The document needs more than [`MAX_BLOCK_BYTES`] of block metadata.
    TooManyBlocks,
}

bun_core::oom_from_alloc!(ParserError);

impl core::fmt::Display for ParserError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        f.write_str(<&'static str>::from(*self))
    }
}

impl core::error::Error for ParserError {}

/// The longest `OFF`-typed fixed lookahead the parser performs from an
/// in-bounds offset: the `<![CDATA[` probe in `match_html_block_start`
/// checks `off + MAX_LOOKAHEAD <= size`.
pub(crate) const MAX_LOOKAHEAD: OFF = 1 + crate::line_analysis::CDATA_OPEN.len() as OFF;

/// The largest input `input_size` accepts. Every offset, mark and span
/// boundary in the parser is an `OFF` (u32), and bounds checks are written as
/// `off + k <= size` for fixed lookaheads `k`, so the input must leave
/// [`MAX_LOOKAHEAD`] bytes of headroom below `OFF::MAX` for that arithmetic
/// never to wrap.
pub const MAX_INPUT_LEN: usize = (OFF::MAX - MAX_LOOKAHEAD) as usize;

/// The most bytes that ended blocks and their lines may take. It keeps `Container.opener_index` a `u32`.
const MAX_BLOCK_BYTES: usize = OFF::MAX as usize;

/// See [`Parser::charge_ref_def_output`].
pub(crate) fn max_ref_def_output(document_len: u64) -> u64 {
    16 * document_len.min(1024 * 1024 / 16)
}

/// The runtime block-metadata cap checked by [`Parser::append_block_header`]:
/// always [`MAX_BLOCK_BYTES`] outside of tests, shrinkable only through
/// [`set_max_block_bytes_for_testing`].
static BLOCK_BYTES_LIMIT: AtomicUsize = AtomicUsize::new(MAX_BLOCK_BYTES);

/// `bun:internal-for-testing` (`setMaxMarkdownBlockBytesForTesting`): shrink
/// the block-metadata cap so the `TooManyBlocks` path is reachable without
/// allocating 4 GiB of headers. The cap can only be lowered, never raised
/// past [`MAX_BLOCK_BYTES`]. Returns the previous value so callers can
/// restore it.
pub fn set_max_block_bytes_for_testing(limit: usize) -> usize {
    BLOCK_BYTES_LIMIT.swap(limit.min(MAX_BLOCK_BYTES), Ordering::Relaxed)
}

/// Callers that size anything from the input length must reject oversized
/// inputs with this before allocating.
#[inline]
pub(crate) fn input_size(text: &[u8]) -> Result<OFF, ParserError> {
    if text.len() > MAX_INPUT_LEN {
        return Err(ParserError::InputTooLarge);
    }
    Ok(text.len() as OFF)
}

impl<'a> Parser<'a> {
    pub(crate) fn current_block_lines(&self) -> &[VerbatimLine] {
        &self.block_lines[self.current_block_first_line..]
    }

    /// The only way a header is added, after its lines, so that the cap counts both.
    pub(crate) fn append_block_header(&mut self, header: BlockHeader) -> Result<(), ParserError> {
        debug_assert!(self.current_block.is_none());
        let needed = size_of_val(&*self.blocks) + size_of_val(&*self.block_lines);
        if needed + size_of::<BlockHeader>() > BLOCK_BYTES_LIMIT.load(Ordering::Relaxed) {
            return Err(ParserError::TooManyBlocks);
        }
        self.last_header_opens_list_item = header.block_type == BlockType::Li
            && header.flags & crate::types::BLOCK_CONTAINER_OPENER != 0;
        self.blocks.push(header);
        Ok(())
    }

    /// Charge one resolved reference link/image against the reference-definition
    /// output budget (`max_ref_def_output`). On exhaustion the budget is zeroed, so
    /// this and every later reference degrade to literal text (md4c, mity/md4c#238).
    pub(crate) fn charge_ref_def_output(&mut self, dest_len: usize, title_len: usize) -> bool {
        let n = dest_len as u64 + title_len as u64;
        if n < self.max_ref_def_output {
            self.max_ref_def_output -= n;
            true
        } else {
            self.max_ref_def_output = 0;
            false
        }
    }

    fn init(text: &'a [u8], flags: Flags, rend: Renderer<'a>) -> Result<Parser<'a>, ParserError> {
        let size = input_size(text)?;
        let has_carriage_return = bun_core::strings::contains_char(text, b'\r');
        Ok(Self::new(text, size, has_carriage_return, flags, rend))
    }

    pub(crate) fn new(
        text: &'a [u8],
        size: OFF,
        has_carriage_return: bool,
        flags: Flags,
        rend: Renderer<'a>,
    ) -> Parser<'a> {
        let track = rend.ptr.wants_source().then(|| SourceTracking {
            subject: match rend.ptr.wants_inline_content() {
                true => Subject::InlineContent,
                false => Subject::Document,
            },
            container_sources: Vec::new(),
            line_starts: Vec::new(),
        });
        let mut p = Parser {
            text,
            size,
            has_carriage_return,
            flags,
            renderer: rend,
            image_nesting_level: 0,
            link_nesting_level: 0,
            code_indent_offset: flags.code_indent_offset(),
            mark_char_map: [0; 256],
            marks: Vec::new(),
            marks_seen: 0,
            hidden: Vec::new(),
            inline_serial: 0,
            containers: Vec::new(),
            blocks: Vec::new(),
            block_lines: Vec::new(),
            buffer: Vec::new(),
            emph_delims: Vec::new(),
            prev_candidate: Vec::new(),
            bracket_pairs: Vec::new(),
            label_frames: Vec::new(),
            html_scan_memo: Cell::new(HtmlScanMemo::EMPTY),
            code_span_ends: RefCell::default(),
            not_hr: Cell::new((0, 0)),
            n_containers: 0,
            directives: Vec::new(),
            quotes: Vec::new(),
            container_ends: VecDeque::new(),
            current_block: None,
            current_block_first_line: 0,
            html_block_type: None,
            fence_indent: 0,
            table_alignments: [Align::Default; TABLE_MAXCOLCOUNT as usize],
            ref_defs: Vec::new(),
            ref_def_labels: bun_collections::StringSet::new(),
            last_line_has_list_loosening_effect: false,
            last_list_item_starts_with_two_blank_lines: false,
            last_header_opens_list_item: false,
            last_line_is_only_a_task_mark: false,
            max_ref_def_output: max_ref_def_output(u64::from(size)),
            stack_check: StackCheck::init(),
            track,
            emph_depth: 0,
            reuse: None,
            line_beg: 0,
            is_directive_end: false,
            extensions: None,
            inline_lines: Vec::new(),
            inline_line: 0,
            starts_extension_leaf: bun_collections::ByteSet::init_empty(),
            footnote_labels: bun_collections::StringSet::new(),
        };
        p.build_mark_char_map();
        p
    }

    // All owned buffers are `Vec<_>`, so `Drop` is automatic — no explicit impl.

    /// The consumer reads what is written in the document by itself.
    #[inline]
    pub(crate) fn tracks_document(&self) -> bool {
        matches!(&self.track, Some(track) if track.subject == Subject::Document)
    }

    #[inline]
    pub(crate) fn tracks_content(&self) -> bool {
        matches!(&self.track, Some(track) if track.subject == Subject::InlineContent)
    }

    #[inline]
    pub(crate) fn ch(&self, off: OFF) -> u8 {
        if off >= self.size {
            return 0;
        }
        self.text[off as usize]
    }

    fn build_mark_char_map(&mut self) {
        let flags = self.flags;
        let map = &mut self.mark_char_map;
        // newlines always need handling (hard/soft breaks)
        for c in [b'\\', b'&', b'!', 0, b'\n'] {
            map[c as usize] = MARK_OTHER;
        }
        map[b'*' as usize] = MARK_DELIMITER;
        map[b'_' as usize] = MARK_DELIMITER;
        map[b'`' as usize] = MARK_HIDES;
        map[b'[' as usize] = MARK_OPENER;
        map[b']' as usize] = MARK_CLOSER;
        if flags.footnotes {
            map[b'[' as usize] |= MARK_HIDES;
        }
        if !flags.no_html_spans {
            map[b'<' as usize] = MARK_HIDES;
        }
        if flags.strikethrough != Strikethrough::Off {
            map[b'~' as usize] = MARK_DELIMITER;
        }
        if flags.latex_math {
            map[b'$' as usize] = MARK_OTHER;
        }
        if flags.permissive_email_autolinks || flags.permissive_url_autolinks {
            map[b':' as usize] = MARK_OTHER;
        }
        if flags.permissive_email_autolinks {
            map[b'@' as usize] = MARK_OTHER;
        }
        if flags.permissive_www_autolinks {
            map[b'.' as usize] = MARK_OTHER;
        }
        if flags.collapse_whitespace {
            for c in *b" \t\r" {
                map[c as usize] = MARK_OTHER;
            }
        }
    }

    fn set_extensions(&mut self, extensions: Extensions<'a>) {
        for &c in extensions.span_bytes {
            self.mark_char_map[c as usize] |= MARK_HIDES | MARK_EXTENSION;
        }
        for &c in extensions.leaf_bytes {
            self.starts_extension_leaf.set(c as usize);
        }
        self.extensions = Some(extensions);
    }

    // ========================================
    // Delegated methods (re-exports)
    // ========================================
    //
    // Each sibling
    // module defines its own `impl Parser<'_> { ... }` block (multiple `impl`
    // blocks per type within one crate are idiomatic). The list below is kept
    // as documentation of where each method lives.
    //
    // render_blocks.rs — impl Parser:
    //   enter_block, leave_block, process_code_block, process_html_block,
    //   process_table_block, process_table_row
    //
    // blocks.rs — impl Parser:
    //   process_doc, first_line_beg, read_lines, n_finished_blocks, close_blocks, render_blocks,
    //   analyze_line, process_line, start_new_block,
    //   add_line_to_current_block, end_current_block
    //
    // containers.rs — impl Parser:
    //   push_container, push_container_block, enter_child_containers,
    //   leave_child_containers, is_container_compatible, process_blocks
    //
    // inlines.rs — impl Parser:
    //   process_leaf_block, process_inline_content, enter_span, leave_span,
    //   emit_text, emit_emph_open_tags, emit_emph_close_tags,
    //   normalize_code_span_content, flanking,
    //   collect_emphasis_delimiters, resolve_emphasis_delimiters, find_entity,
    //   find_html_tag
    //
    // links.rs — impl Parser:
    //   compute_bracket_matches, enter_label_span, process_link,
    //   link_end_behind, process_wiki_link, find_autolink,
    //   render_autolink
    //
    // line_analysis.rs — impl Parser:
    //   match_setext_underline, is_hr_line, match_atx_header_line,
    //   match_opening_code_fence, is_closing_code_fence,
    //   match_html_block_start, is_html_block_end_condition,
    //   html_tag_name, is_block_level_html_tag, is_complete_html_tag,
    //   match_table_underline, count_table_row_columns, match_container_mark
    //
    // ref_defs.rs — impl Parser:
    //   normalize_label, lookup_ref_def, parse_ref_def,
    //   skip_ref_def_whitespace, parse_ref_def_dest, parse_ref_def_title,
    //   build_ref_def_hashtable
}

// Silence unused-import warnings for the sibling modules referenced only in
// the doc-comment above.

// ========================================
// Public API
// ========================================

pub(crate) fn render_to_html(
    text: &[u8],
    flags: Flags,
    render_opts: RenderOptions,
) -> Result<Box<[u8]>, ParserError> {
    let mut html_renderer = HtmlRenderer::init(text, render_opts);

    let mut parser = Parser::init(text, flags, html_renderer.renderer())?;

    parser.process_doc()?;
    drop(parser);

    Ok(html_renderer.to_owned_slice()?)
}

/// Parse and render using a custom renderer. The caller provides its own
/// Renderer implementation (e.g. for JS callback-based rendering).
/// `render_options` carries render-only flags (tag_filter, heading_ids,
/// autolink_headings) so they are not silently dropped by the API.
pub(crate) fn render_with_renderer<'a>(
    text: &'a [u8],
    flags: Flags,
    render_options: RenderOptions,
    rend: Renderer<'a>,
    extensions: Option<Extensions<'a>>,
) -> Result<(), ParserError> {
    let _ = render_options; // Available for renderer implementations; parse layer does not use these.
    let mut p = Parser::init(text, flags, rend)?;
    if let Some(extensions) = extensions {
        p.set_extensions(extensions);
    }

    p.process_doc()
}
