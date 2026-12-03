use bun_ast::{Loc, Source};
use bun_collections::hashbrown::hash_map::Entry;
use bun_core::{MutableString, strings};
use bun_paths::fs::FileSystem;
use bun_ptr::RawSlice;

use crate::{
    InternalSourceMap, LineOffsetTable, SourceMapState, append_mapping_to_buffer,
    internal_source_map, line_offset_table, line_offset_table::LineOffsetTableColumns as _,
};

#[derive(Clone)]
pub struct Chunk {
    pub buffer: MutableString,

    /// This end state will be used to rewrite the start of the following source
    /// map chunk so that the delta-encoded VLQ numbers are preserved.
    pub end_state: SourceMapState,

    /// There probably isn't a source mapping at the end of the file (nor should
    /// there be) but if we're appending another source map chunk after this one,
    /// we'll need to know how many characters were in the last line we generated.
    pub final_generated_column: i32,

    /// ignore empty chunks
    pub should_ignore: bool,

    /// The original names that segments of `buffer` point to. `None` when no
    /// segment has a name index: `buffer` then holds 4-field segments only.
    pub names: Option<Box<ChunkNames>>,
}

/// The names table of one [`Chunk`]. Name indices in `Chunk.buffer` count from
/// zero for this chunk, so whoever joins chunks rewrites the one index at
/// `first_name_offset` and appends `quoted` to the names of the chunks before.
#[derive(Clone, Default)]
pub struct ChunkNames {
    /// JSON string literals separated by `", "`, in index order.
    pub quoted: MutableString,
    pub count: u32,
    /// Byte offset in `Chunk.buffer` of the first name index. Every later one
    /// is a delta from the name index before it and needs no rewrite.
    pub first_name_offset: u32,
    /// The name index of the last named segment in `Chunk.buffer`.
    pub last_name_index: u32,
}

impl Chunk {
    pub fn init_empty() -> Chunk {
        Chunk {
            buffer: MutableString::init_empty(),
            end_state: SourceMapState::default(),
            final_generated_column: 0,
            should_ignore: true,
            names: None,
        }
    }

    // `pub fn deinit` dropped — body only freed `self.buffer`, which `Drop` on
    // `MutableString` handles automatically.

    /// `chunk.buffer` holds an InternalSourceMap blob (the runtime path). Re-encode
    /// to a standard VLQ "mappings" string before emitting JSON.
    pub fn print_source_map_contents_from_internal<const ASCII_ONLY: bool>(
        &self,
        source: &Source,
        mutable: &mut MutableString,
        include_sources_contents: bool,
    ) -> Result<(), crate::Error> {
        let mut vlq = MutableString::init_empty();
        if let Some(ism) = InternalSourceMap::new(&self.buffer.list) {
            ism.append_vlq_to(&mut vlq);
        }
        print_source_map_contents_json::<ASCII_ONLY>(
            source,
            mutable,
            include_sources_contents,
            vlq.list.as_slice(),
        )
    }
}

fn print_source_map_contents_json<const ASCII_ONLY: bool>(
    source: &Source,
    mutable: &mut MutableString,
    include_sources_contents: bool,
    mappings: &[u8],
) -> Result<(), crate::Error> {
    let text = source.path.text;
    let below_top_level_dir = bun_paths::strip_prefix(text, FileSystem::instance().top_level_dir());
    let mut filename = bun_paths::Path::from(below_top_level_dir.unwrap_or(text));
    if below_top_level_dir.is_some() {
        bun_paths::to_portable_in_place(filename.as_mut_slice());
    }
    if !filename.is_empty() && !filename.starts_with(b"/") {
        filename.prepend(b"/");
    }
    let filename: &[u8] = &filename;

    mutable
        .grow_if_needed(
            filename.len()
                + 2
                + (source.contents().len() * (include_sources_contents as usize))
                + mappings.len()
                + 32
                + 39
                + 29
                + 22
                + 20,
        )
        .expect("unreachable");
    mutable.append(b"{\n  \"version\":3,\n  \"sources\": [")?;

    bun_core::quote_for_json(filename, mutable, ASCII_ONLY)?;

    if include_sources_contents {
        mutable.append(b"],\n  \"sourcesContent\": [")?;
        bun_core::quote_for_json(source.contents(), mutable, ASCII_ONLY)?;
    }

    mutable.append(b"],\n  \"mappings\": ")?;
    bun_core::quote_for_json(mappings, mutable, ASCII_ONLY)?;
    mutable.append(b", \"names\": []\n}")?;
    Ok(())
}

// NOTE: `VLQSourceMap` is the only `SourceMapFormatCtx` implementor and
// `NewBuilder`'s hot methods are concretized on it
// (see the `impl NewBuilder<VLQSourceMap>` block below).

/// Trait capturing the methods `SourceMapFormat<T>` forwards to its `ctx`.
pub trait SourceMapFormatCtx: Sized {
    fn init(is_internal: bool) -> Self;
    fn append_line_separator(&mut self) -> Result<(), crate::Error>;
    fn append(
        &mut self,
        current_state: SourceMapState,
        prev_state: SourceMapState,
    ) -> Result<(), crate::Error>;
    fn should_ignore(&self) -> bool;
    fn take_buffer(&mut self) -> MutableString;
}

pub struct SourceMapFormat<T: SourceMapFormatCtx> {
    pub ctx: T,
}

impl<T: SourceMapFormatCtx> SourceMapFormat<T> {
    pub fn init(is_internal: bool) -> Self {
        Self {
            ctx: T::init(is_internal),
        }
    }

    #[inline(always)]
    pub(crate) fn append_line_separator(&mut self) -> Result<(), crate::Error> {
        self.ctx.append_line_separator()
    }

    #[inline(always)]
    pub(crate) fn append(
        &mut self,
        current_state: SourceMapState,
        prev_state: SourceMapState,
    ) -> Result<(), crate::Error> {
        self.ctx.append(current_state, prev_state)
    }

    #[inline]
    pub fn should_ignore(&self) -> bool {
        self.ctx.should_ignore()
    }

    #[inline]
    pub(crate) fn take_buffer(&mut self) -> MutableString {
        self.ctx.take_buffer()
    }
}

pub struct VLQSourceMap {
    pub data: MutableString,
    pub internal: Option<internal_source_map::Builder>,
    pub(crate) count: usize,
    pub(crate) offset: usize,
}

impl Default for VLQSourceMap {
    fn default() -> Self {
        Self {
            data: MutableString::init_empty(),
            internal: None,
            count: 0,
            offset: 0,
        }
    }
}

impl SourceMapFormatCtx for VLQSourceMap {
    fn init(is_internal: bool) -> VLQSourceMap {
        if is_internal {
            return VLQSourceMap {
                data: MutableString::init_empty(),
                internal: Some(internal_source_map::Builder::init()),
                ..Default::default()
            };
        }

        VLQSourceMap {
            data: MutableString::init_empty(),
            ..Default::default()
        }
    }

    // PERF: `#[inline(always)]` — fat-LTO/CGU=1 was *not* inlining this trait
    // method into `add_source_mapping` (objdump showed 3× `call` per mapping;
    // 11.77% of `append` samples on the `push %rbp` prologue). Forcing it
    // leaves only the 64-mapping `flush_window` out-of-line.
    #[inline(always)]
    fn append_line_separator(&mut self) -> Result<(), crate::Error> {
        if let Some(b) = &mut self.internal {
            b.append_line_separator();
            return Ok(());
        }
        self.data.append_char(b';')?;
        Ok(())
    }

    #[inline(always)]
    fn append(
        &mut self,
        current_state: SourceMapState,
        prev_state: SourceMapState,
    ) -> Result<(), crate::Error> {
        if let Some(b) = &mut self.internal {
            b.append_mapping(&current_state);
            self.count += 1;
            return Ok(());
        }

        let last_byte: u8 = if self.data.list.len() > self.offset {
            self.data.list[self.data.list.len() - 1]
        } else {
            0
        };

        append_mapping_to_buffer(&mut self.data, last_byte, prev_state, current_state);
        self.count += 1;
        Ok(())
    }

    fn should_ignore(&self) -> bool {
        self.count == 0
    }

    fn take_buffer(&mut self) -> MutableString {
        if let Some(b) = &mut self.internal {
            self.data = b.finalize();
            self.internal = None;
        }
        core::mem::replace(&mut self.data, MutableString::init_empty())
    }
}

/// The line-offset table `add_source_mapping` resolves source locations
/// through, and who owns it.
pub enum LineOffsetTables<'a> {
    /// No table: every mapping is dropped (source maps disabled, or no table
    /// was supplied for this source).
    None,
    /// `LinkerGraph.files[i].line_offset_table`. The linker keeps ownership
    /// (one source prints into several chunks) and bulk-frees it with the
    /// worker's AST heap.
    Borrowed(&'a line_offset_table::List<bun_alloc::AstAlloc>),
    /// Runtime/transpiler print path: the first `add_source_mapping` call
    /// generates the table from `contents` (`Source.contents`) and replaces
    /// this with `Owned`, so modules that emit no mappings (asset/JSON shims,
    /// empty modules, fully-stripped files) never pay the full-source scan and
    /// allocation.
    Deferred {
        contents: &'a [u8],
        approximate_line_count: i32,
    },
    /// Generated from `Deferred`; freed with the builder.
    Owned(OwnedLineOffsetTables),
}

impl LineOffsetTables<'_> {
    #[inline]
    fn len(&self) -> usize {
        match self {
            Self::Borrowed(list) => list.len(),
            Self::Owned(table) => table.0.len(),
            Self::None | Self::Deferred { .. } => 0,
        }
    }

    /// The `byte_offset_to_start_of_line` and `byte_offset_to_first_non_ascii`
    /// columns.
    #[inline]
    fn columns(&self) -> (&[u32], &[u32]) {
        match self {
            Self::Borrowed(list) => (
                list.items_byte_offset_to_start_of_line(),
                list.items_byte_offset_to_first_non_ascii(),
            ),
            Self::Owned(table) => (
                table.0.items_byte_offset_to_start_of_line(),
                table.0.items_byte_offset_to_first_non_ascii(),
            ),
            Self::None | Self::Deferred { .. } => (&[], &[]),
        }
    }

    #[inline]
    fn columns_for_non_ascii(&self, line: usize) -> &[i32] {
        match self {
            Self::Borrowed(list) => {
                &list.items::<"columns_for_non_ascii", Box<[i32], bun_alloc::AstAlloc>>()[line]
            }
            Self::Owned(table) => &table.0.items::<"columns_for_non_ascii", Box<[i32]>>()[line],
            Self::None | Self::Deferred { .. } => &[],
        }
    }
}

pub struct NewBuilder<'a, T: SourceMapFormatCtx> {
    pub source_map: SourceMapFormat<T>,
    pub line_offset_tables: LineOffsetTables<'a>,

    pub prev_state: SourceMapState,
    pub last_generated_update: u32,
    pub generated_column: i32,
    pub prev_loc: Loc,
    pub has_prev_state: bool,

    /// `byte_offset_to_start_of_line` column of `line_offset_tables`, cached
    /// by the first mapping. Points into the `Borrowed` linker table or into
    /// this builder's own `Owned` table, neither of which is resized or
    /// replaced once the cache is filled.
    pub line_offset_table_byte_offset_list: RawSlice<u32>,
    /// `byte_offset_to_first_non_ascii` column; same backing storage as
    /// `line_offset_table_byte_offset_list`.
    pub line_offset_table_first_non_ascii: RawSlice<u32>,

    // This is a workaround for a bug in the popular "source-map" library:
    // https://github.com/mozilla/source-map/issues/261. The library will
    // sometimes return null when querying a source map unless every line
    // starts with a mapping at column zero.
    //
    // The workaround is to replicate the previous mapping if a line ends
    // up not starting with a mapping. This is done lazily because we want
    // to avoid replicating the previous mapping if we don't need to.
    pub line_starts_with_mapping: bool,
    pub cover_lines_without_mappings: bool,

    /// Whether the consumer of the `Chunk` writes a `names` array. Only then
    /// may a printer call `add_source_mapping_named`.
    pub record_names: bool,
    /// Allocated by the first named segment.
    pub names: Option<Box<NamesBuilder<'a>>>,
}

/// Interns the original names of one `Chunk` while it is built.
#[derive(Default)]
pub struct NamesBuilder<'a> {
    /// Keys borrow `Symbol.original_name`, which outlives the printer.
    index_of: bun_collections::hashbrown::HashMap<&'a [u8], u32, rustc_hash::FxBuildHasher>,
    chunk: ChunkNames,
    /// Length of the mappings buffer just after the last name index, so a
    /// segment is never given two of them.
    named_end: usize,
    /// The slices looked up last and their indices, by address. Most named
    /// segments are one more use of a symbol that was named a moment ago, and
    /// a hit here skips the hash of the name. Empty until the chunk has
    /// `NamesBuilder::RECENT_AFTER` names.
    recent: Box<[Option<(&'a [u8], u32)>]>,
}

impl NamesBuilder<'_> {
    const RECENT_BITS: u32 = 8;
    const RECENT_AFTER: u32 = 16;
}

impl<T: SourceMapFormatCtx + Default> Default for NewBuilder<'_, T> {
    /// `get_source_map_builder` returns this when source maps are disabled, so
    /// it only needs to be inert (never read) — but we zero everything for sanity.
    fn default() -> Self {
        Self {
            source_map: SourceMapFormat { ctx: T::default() },
            line_offset_tables: LineOffsetTables::None,
            prev_state: SourceMapState::default(),
            last_generated_update: 0,
            generated_column: 0,
            prev_loc: Loc::EMPTY,
            has_prev_state: false,
            line_offset_table_byte_offset_list: RawSlice::EMPTY,
            line_offset_table_first_non_ascii: RawSlice::EMPTY,
            line_starts_with_mapping: false,
            cover_lines_without_mappings: false,
            record_names: false,
            names: None,
        }
    }
}

/// A uniquely-owned [`line_offset_table::List`] whose per-row
/// `columns_for_non_ascii: Box<[i32]>` payloads are drained on drop.
///
/// `MultiArrayList::Drop` is **slab-only** — it frees the SoA buffer but never
/// runs column destructors (a bitwise `clone` can alias two lists onto the same
/// column heap pointers; see its docs). The `LineOffsetTables::Borrowed` table
/// is `List<AstAlloc>` and is never dropped here (it bulk-frees with the
/// per-worker AST heap); the table generated for `LineOffsetTables::Deferred`
/// is `List<Global>` and needs the per-row drain, so wrap it in a type that
/// does it automatically. (A `Drop` impl on `NewBuilder` itself would forbid the
/// `..Default::default()` struct-update used to build it in
/// `get_source_map_builder`, hence the newtype.)
pub struct OwnedLineOffsetTables(pub(crate) line_offset_table::List);

impl Drop for OwnedLineOffsetTables {
    fn drop(&mut self) {
        // Run every row's destructors (drops the `columns_for_non_ascii` boxes);
        // the `MultiArrayList::Drop` that follows then frees the SoA slab.
        self.0.drop_elements();
    }
}

// PERF(codegen): the hot-path methods below are implemented on the *concrete*
// `NewBuilder<VLQSourceMap>` (the only instantiation — see `Builder` alias
// below) rather than on `impl<T: SourceMapFormatCtx> NewBuilder<T>`. When these
// were generic, rustc deferred monomorphization to every downstream crate that
// called them, so `add_source_mapping` + `update_generated_line_and_column`
// were re-emitted in `bun_js_printer`, `bun_bundler`, and `bun_runtime` CGUs
// (≈7.3 MB of duplicated text, each copy far from
// `internal_source_map::Builder::flush_window` which lives here). Making them
// concrete pins exactly one copy in the `bun_sourcemap` CGU, adjacent to
// `flush_window`, and downstream crates emit a plain `call`.
//
// `#[inline(never)]` is kept on the cross-crate entry points only
// (`generate_chunk`; `add_source_mapping` is the
// per-token call site from the printer).
//
// `update_generated_line_and_column` is split: the `#[inline]` wrapper holds
// *only* the ASCII-window fast path (bump `generated_column` by the window
// length and return), so it folds into both callers and the per-token path
// stays a single function with `generated_column`/`last_generated_update` in
// registers — no `call`+`ret`, no argument/return spill per emitted token.
// (As a standalone `pub fn` it was kept out of line and showed up as its own
// profile symbol.) The rare newline/non-ASCII case tail-calls
// `update_generated_line_and_column_slow`, which is `#[inline(never)] #[cold]`
// and lives once in this crate, adjacent to `flush_window`. The concrete
// (non-generic) impl is what pins one copy per CGU.
impl NewBuilder<'_, VLQSourceMap> {
    #[inline(never)]
    pub fn generate_chunk(&mut self, output: &[u8]) -> Chunk {
        self.update_generated_line_and_column(output);
        Chunk {
            buffer: self.source_map.take_buffer(),
            end_state: self.prev_state,
            final_generated_column: self.generated_column,
            should_ignore: self.source_map.should_ignore(),
            names: self.names.take().map(|names| Box::new(names.chunk)),
        }
    }

    // Scan over the printed text since the last source mapping and update the
    // generated line and column numbers.
    //
    // ASCII fast path: the window between two source mappings is almost always
    // pure printable ASCII with no `\r`/`\n` (e.g. eslint and most JS sources).
    // `index_of_newline_or_non_ascii` flags any byte `< 0x20` (except `\t`) or
    // `> 127`, so a `None` result means every byte in the window — including
    // any `\t` — advances the generated column by exactly 1 and never crosses a
    // line boundary. This `#[inline]` shim handles only that case so it folds
    // into the per-token callers (see the impl-level PERF note); the per-rune
    // WTF-8 decode loop is out of line in `_slow` and reached only when a
    // newline or non-ASCII byte actually exists in the window.
    #[inline]
    pub(crate) fn update_generated_line_and_column(&mut self, output: &[u8]) {
        let slice = &output[self.last_generated_update as usize..];
        // The window between consecutive mappings is usually a handful of bytes
        // (one token, often less under --minify). Below the narrowest highway
        // lane width the SIMD body never runs and the FFI dispatch is pure
        // overhead, so scan inline. Predicate matches
        // `IndexOfNewlineOrNonASCIIImpl`'s scalar tail (`> 127 || < 0x20`).
        let pure_ascii = if slice.len() < 16 {
            !slice.iter().any(|&b| b > 127 || b < 0x20)
        } else {
            strings::index_of_newline_or_non_ascii(slice, 0).is_none()
        };
        if pure_ascii {
            debug_assert!(slice.len() <= i32::MAX as usize);
            self.generated_column += slice.len() as i32;
            self.last_generated_update = output.len() as u32;
            return;
        }
        self.update_generated_line_and_column_slow(output);
    }

    #[inline(never)]
    #[cold]
    fn update_generated_line_and_column_slow(&mut self, output: &[u8]) {
        let slice = &output[self.last_generated_update as usize..];

        let mut needs_mapping = self.cover_lines_without_mappings
            && !self.line_starts_with_mapping
            && self.has_prev_state;

        let mut i: usize = 0;
        let n: usize = slice.len();
        let mut c: i32;
        while i < n {
            let len = strings::wtf8_byte_sequence_length_with_invalid(slice[i]);
            let mut cp_bytes = [0u8; 4];
            let take = (len as usize).min(n - i);
            cp_bytes[..take].copy_from_slice(&slice[i..i + take]);
            c = strings::decode_wtf8_rune_t::<i32>(
                cp_bytes,
                len,
                strings::UNICODE_REPLACEMENT as i32,
            );
            i += len as usize;

            match c {
                14..=127 => {
                    // Hot path: `i` is bounded by
                    // `slice.len()` (itself a sub-slice indexed by a `u32` offset), and
                    // column deltas are bounded by that same length, so these casts
                    // cannot truncate in practice. Keep the bound check in debug only.
                    debug_assert!(i <= u32::MAX as usize);
                    if let Some(j) = strings::index_of_newline_or_non_ascii(slice, i as u32) {
                        let advance = (j as usize - i) + 1;
                        debug_assert!(advance <= i32::MAX as usize);
                        self.generated_column += advance as i32;
                        i = j as usize;
                        continue;
                    } else {
                        let remaining = slice[i..].len();
                        debug_assert!(remaining <= i32::MAX as usize);
                        self.generated_column += remaining as i32 + 1;
                        break;
                    }
                }
                // '\r', '\n', U+2028, U+2029
                0x0D | 0x0A | 0x2028 | 0x2029 => {
                    // windows newline
                    if c == 0x0D {
                        let newline_check = self.last_generated_update as usize + i + 1;
                        if newline_check < output.len() && output[newline_check] == b'\n' {
                            continue;
                        }
                    }

                    // If we're about to move to the next line and the previous line didn't have
                    // any mappings, add a mapping at the start of the previous line.
                    if needs_mapping {
                        self.append_mapping_without_remapping(SourceMapState {
                            generated_line: self.prev_state.generated_line,
                            generated_column: 0,
                            source_index: self.prev_state.source_index,
                            original_line: self.prev_state.original_line,
                            original_column: self.prev_state.original_column,
                        });
                    }

                    self.prev_state.generated_line += 1;
                    self.prev_state.generated_column = 0;
                    self.generated_column = 0;
                    self.source_map
                        .append_line_separator()
                        .expect("unreachable");

                    // This new line doesn't have a mapping yet
                    self.line_starts_with_mapping = false;

                    needs_mapping = self.cover_lines_without_mappings
                        && !self.line_starts_with_mapping
                        && self.has_prev_state;
                }

                _ => {
                    // Mozilla's "source-map" library counts columns using UTF-16 code units
                    self.generated_column += (c > 0xFFFF) as i32 + 1;
                }
            }
        }

        self.last_generated_update = output.len() as u32;
    }

    #[inline(always)]
    pub(crate) fn append_mapping(&mut self, current_state: SourceMapState) {
        self.append_mapping_without_remapping(current_state);
    }

    #[inline(always)]
    pub(crate) fn append_mapping_without_remapping(&mut self, current_state: SourceMapState) {
        self.source_map
            .append(current_state, self.prev_state)
            .expect("unreachable");
        self.prev_state = current_state;
        self.has_prev_state = true;
    }

    /// VLQ has nowhere to keep a mark.
    pub fn mark_object_brace(&mut self) {
        if let Some(internal) = &mut self.source_map.ctx.internal {
            internal.mark_object_brace(&self.prev_state);
        }
    }

    #[inline(never)]
    pub fn add_source_mapping(&mut self, loc: Loc, output: &[u8]) {
        if
        // don't insert mappings for same location twice
        self.prev_loc.eql(loc) ||
            // exclude generated code from source
            loc.start == Loc::EMPTY.start
        {
            return;
        }

        self.prev_loc = loc;

        if let LineOffsetTables::Deferred {
            contents,
            approximate_line_count,
        } = self.line_offset_tables
        {
            self.line_offset_tables = LineOffsetTables::Owned(OwnedLineOffsetTables(
                LineOffsetTable::generate(contents, approximate_line_count).unwrap_or_default(),
            ));
        }

        // `Borrowed` (`AstAlloc`) and `Owned` (`Global`) are different `List<A>`
        // instantiations, so we can't unify them behind one `&List`. Instead,
        // cache the two `u32` columns the hot path reads (both are `&[u32]`
        // regardless of `A`) and re-dispatch only for the rare
        // `columns_for_non_ascii` lookup below.
        let list_len = self.line_offset_tables.len();

        // We have no sourcemappings.
        // This happens for example when importing an asset which does not support sourcemaps
        // like a png or a jpg
        //
        // import foo from "./foo.png";
        //
        if list_len == 0 {
            return;
        }

        if self.line_offset_table_byte_offset_list.len() != list_len {
            let (start, first_na) = self.line_offset_tables.columns();
            self.line_offset_table_byte_offset_list = RawSlice::new(start);
            self.line_offset_table_first_non_ascii = RawSlice::new(first_na);
        }
        let byte_offsets = self.line_offset_table_byte_offset_list.slice();

        // The printer emits mappings in (mostly) source order, so the previous
        // call's `original_line` is the right answer or one/two lines before
        // it >95% of the time. Seed `find_line_with_hint` with it; the
        // fallback is the same binary search as before.
        let original_line = LineOffsetTable::find_line_with_hint(
            byte_offsets,
            loc,
            self.prev_state.original_line as u32,
        );
        let idx = original_line.max(0) as usize;

        // PERF: read the three columns directly instead of `list.get(idx)`.
        // `MultiArrayList::get` gathers *every* field via `ptr::read`; for the
        // hot per-token path that dominated `add_source_mapping`. Each
        // `items::<>` is a single `base + CONST*cap` pointer add.
        let mut original_column = loc.start - byte_offsets[idx] as i32;
        {
            // `first_non_ascii` is `i32::MAX as u32` for ASCII-only lines, so the
            // comparison below is false and the `columns_for_non_ascii` SoA column
            // (the largest, ~16 B/line) is never touched on the hot ASCII path.
            let first_non_ascii = self.line_offset_table_first_non_ascii[idx];
            if original_column >= first_non_ascii as i32 {
                let cols = self.line_offset_tables.columns_for_non_ascii(idx);
                if !cols.is_empty() {
                    original_column = cols[(original_column as u32 - first_non_ascii) as usize];
                }
            }
        }

        self.update_generated_line_and_column(output);

        // If this line doesn't start with a mapping and we're about to add a mapping
        // that's not at the start, insert a mapping first so the line starts with one.
        if self.cover_lines_without_mappings
            && !self.line_starts_with_mapping
            && self.generated_column > 0
            && self.has_prev_state
        {
            self.append_mapping_without_remapping(SourceMapState {
                generated_line: self.prev_state.generated_line,
                generated_column: 0,
                source_index: self.prev_state.source_index,
                original_line: self.prev_state.original_line,
                original_column: self.prev_state.original_column,
            });
        }

        self.append_mapping(SourceMapState {
            generated_line: self.prev_state.generated_line,
            generated_column: self.generated_column.max(0),
            source_index: self.prev_state.source_index,
            original_line: original_line.max(0),
            original_column: original_column.max(0),
        });

        // This line now has a mapping on it, so don't insert another one
        self.line_starts_with_mapping = true;
    }
}

impl<'a> NewBuilder<'a, VLQSourceMap> {
    /// `add_source_mapping` for an identifier that is printed under another
    /// name than `original_name`: the segment also gets a name index, its
    /// fifth field. Only for a builder with `record_names`.
    ///
    /// Kept apart from `add_source_mapping` so that the segments without a
    /// name, which are all of them for the runtime transpiler and the dev
    /// server, run the same code as before.
    #[inline(never)]
    pub fn add_source_mapping_named(&mut self, loc: Loc, original_name: &'a [u8], output: &[u8]) {
        debug_assert!(self.record_names);
        debug_assert!(self.source_map.ctx.internal.is_none());

        if loc.start == Loc::EMPTY.start || self.line_offset_tables.len() == 0 {
            return;
        }

        let segments_before = self.source_map.ctx.count;
        self.add_source_mapping(loc, output);

        if self.source_map.ctx.count == segments_before {
            // `loc` is the location of the last segment, which the expression
            // or statement around this identifier wrote.
            if self.last_generated_update as usize == output.len() {
                // Nothing was printed since: that segment is at this identifier.
                let named_end = self.names.as_ref().map_or(0, |names| names.named_end);
                if named_end == self.source_map.ctx.data.list.len() {
                    return;
                }
            } else {
                self.prev_loc = Loc::EMPTY;
                self.add_source_mapping(loc, output);
            }
        }
        debug_assert!(self.source_map.ctx.count > 0);
        debug_assert!(self.last_generated_update as usize == output.len());

        let NamesBuilder {
            index_of,
            chunk,
            named_end,
            recent,
        } = &mut **self.names.get_or_insert_default();
        let data = &mut self.source_map.ctx.data;

        let slot = (original_name.as_ptr() as usize).wrapping_mul(0x9E37_79B9_7F4A_7C15)
            >> (usize::BITS - NamesBuilder::RECENT_BITS);
        let index = match recent.get(slot) {
            Some(&Some((name, index))) if core::ptr::eq(name, original_name) => index,
            _ => {
                let index = match index_of.entry(original_name) {
                    Entry::Occupied(entry) => *entry.get(),
                    Entry::Vacant(entry) => {
                        let index = chunk.count;
                        entry.insert(index);
                        if index > 0 {
                            bun_core::handle_oom(chunk.quoted.append(b", "));
                        }
                        bun_core::handle_oom(bun_core::quote_for_json(
                            original_name,
                            &mut chunk.quoted,
                            false,
                        ));
                        chunk.count += 1;
                        index
                    }
                };
                if recent.is_empty() && chunk.count >= NamesBuilder::RECENT_AFTER {
                    *recent = vec![None; 1 << NamesBuilder::RECENT_BITS].into_boxed_slice();
                }
                if let Some(entry) = recent.get_mut(slot) {
                    *entry = Some((original_name, index));
                }
                index
            }
        };

        if *named_end == 0 {
            chunk.first_name_offset = data.list.len() as u32;
        }
        // The index of a name is far from the index before it and as often
        // below it as above it: `VLQ::encode` has no table entry for such a value.
        let delta = index as i32 - chunk.last_name_index as i32;
        let mut vlq = (delta.unsigned_abs() << 1) | u32::from(delta < 0);
        loop {
            let digit = (vlq & 31) as usize;
            vlq >>= 5;
            data.list
                .push(BASE64_DIGITS[digit | if vlq != 0 { 32 } else { 0 }]);
            if vlq == 0 {
                break;
            }
        }
        chunk.last_name_index = index;
        *named_end = data.list.len();
    }
}

const BASE64_DIGITS: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub type Builder<'a> = NewBuilder<'a, VLQSourceMap>;
