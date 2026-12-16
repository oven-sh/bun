#![feature(core_io_borrowed_buf)]
#![warn(unused_must_use)]
//! `bun_sourcemap` — source map parsing, encoding, and lookup.
//!
//! Sibling modules: `Chunk.rs`, `InternalSourceMap.rs`, `LineOffsetTable.rs`,
//! `Mapping.rs`, `ParsedSourceMap.rs`, `VLQ.rs`.

// ── sibling modules ───────────────────────────────────────────────────────
pub mod error;
pub use error::{Error, Result};

#[path = "Chunk.rs"]
pub mod chunk;
#[path = "InputSourceMap.rs"]
pub mod input_source_map;
#[path = "InternalSourceMap.rs"]
pub mod internal_source_map;
#[path = "LineOffsetTable.rs"]
pub mod line_offset_table;
#[path = "Mapping.rs"]
pub mod mapping;
#[path = "ParsedSourceMap.rs"]
pub mod parsed_source_map;
pub mod url;

pub use bun_base64::vlq;
pub use vlq::VLQ;
use vlq::{decode as decode_vlq, decode_assume_valid as decode_vlq_assume_valid};

pub use line_offset_table::{LineOffsetTable, LineOffsetTableColumns};
pub use mapping::Mapping;
pub use parsed_source_map::{ParsedSourceMap, SourceContentPtr};

// SAFETY: only `mappings` is not `Sync`, for its `MultiArrayList`. `&mapping::List` only reads it.
unsafe impl Sync for ParsedSourceMap {}

// `bun.Ordinal = OrdinalT(c_int)` lives in bun_core (lower tier). Re-export so
// `bun_sourcemap::Ordinal` and `bun_core::Ordinal` are the same type — callers
// in higher tiers (bun_jsc) pass values straight through without conversion.
pub use bun_core::Ordinal;

pub use chunk::Chunk;
pub use input_source_map::InputSourceMap;
pub use internal_source_map::InternalSourceMap;

// ── leaf types that compile cleanly today ─────────────────────────────────

/// Coordinates in source maps are stored using relative offsets for size
/// reasons. When joining together chunks of a source map that were emitted
/// in parallel for different parts of a file, we need to fix up the first
/// segment of each chunk to be relative to the end of the previous chunk.
#[derive(Default, Clone, Copy)]
pub struct SourceMapState {
    /// This isn't stored in the source map. It's only used by the bundler to join
    /// source map chunks together correctly.
    pub generated_line: i32,
    /// These are stored in the source map in VLQ format.
    pub generated_column: i32,
    pub source_index: i32,
    pub original_line: i32,
    pub original_column: i32,
}

/// For some sourcemap loading code, this enum is used as a hint if it should
/// bother loading source code into memory.
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum SourceContentHandling {
    NoSourceContents,
    SourceContents,
}

impl SourceContentHandling {
    pub fn hint_for(self, line: Ordinal, column: Ordinal) -> ParseUrlResultHint {
        match self {
            Self::NoSourceContents => ParseUrlResultHint::MappingsOnly,
            Self::SourceContents => ParseUrlResultHint::All {
                line: line.zero_based().max(0),
                column: column.zero_based().max(0),
            },
        }
    }
}

/// For some sourcemap loading code, this enum is used as a hint if we already
/// know if the sourcemap is located on disk or inline in the source code.
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub enum SourceMapLoadHint {
    #[default]
    None,
    IsInlineMap,
    IsExternalMap,
}

/// Dictates what parse_url/parse_json return.
#[derive(Clone, Copy)]
pub enum ParseUrlResultHint {
    MappingsOnly,
    SourceOnly(u32),
    All { line: i32, column: i32 },
}

#[derive(Default)]
pub struct ParseUrl {
    pub map: Option<std::sync::Arc<ParsedSourceMap>>,
    pub mapping: Option<Mapping>,
    pub source_contents: Option<Box<[u8]>>,
}

/// Whose rules [`parse_json`] and [`parse_url`] read a source map by.
#[derive(Clone, Copy)]
pub enum ParsePolicy<'a> {
    /// A map that Bun wrote, for a file that starts with `// @bun`: `sourcesContent` has an entry for each source, and a source is named as the map writes it.
    Bun,
    /// The map that a loaded file's `sourceMappingURL` comment names, read as Node.js reads it for `--enable-source-maps`: `version` is not looked at, `sourcesContent` can be missing, and `sourceRoot` goes before each source with nothing between them. `resolve_source` turns the result into the name to show, and an empty name is a source that no stack frame is renamed to.
    Node {
        resolve_source: &'a dyn Fn(&[u8]) -> Box<[u8]>,
    },
}

pub type ParseResult = core::result::Result<ParsedSourceMap, ParseFail>;

pub struct ParseFail {
    pub loc: bun_ast::Loc,
    pub err: crate::Error,
}

/// The sourcemap spec says line and column offsets are zero-based.
///
/// `repr(C)` pins the field order to `[lines, columns]` so the SIMD mappings
/// decoder (highway_sourcemap.cpp) can write `[i32; 2]` pairs that are
/// byte-compatible with this struct and bulk-copy them into the
/// `MultiArrayList` column.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct LineColumnOffset {
    /// The zero-based line offset
    pub lines: Ordinal,
    /// The zero-based column offset
    pub columns: Ordinal,
}

// Field defaults are `START`, not invalid
// (bun_core::Ordinal::default() is INVALID, so derive(Default) would be wrong).
impl Default for LineColumnOffset {
    #[inline]
    fn default() -> Self {
        Self {
            lines: Ordinal::START,
            columns: Ordinal::START,
        }
    }
}

impl LineColumnOffset {
    pub fn add(&mut self, b: LineColumnOffset) {
        if b.lines.zero_based() == 0 {
            self.columns = self.columns.add(b.columns);
        } else {
            self.lines = self.lines.add(b.lines);
            self.columns = b.columns;
        }
    }

    pub(crate) fn comes_before(a: LineColumnOffset, b: LineColumnOffset) -> bool {
        a.lines.zero_based() < b.lines.zero_based()
            || (a.lines.zero_based() == b.lines.zero_based()
                && a.columns.zero_based() < b.columns.zero_based())
    }

    pub fn advance(&mut self, input: &[u8]) {
        let this_ptr = self;
        use bun_core::strings;
        // Instead of mutating `this_ptr` directly, copy the state to the stack and do
        // all the work here, then move it back to the input pointer. When sourcemaps
        // are enabled, this function is extremely hot.
        let mut this = *this_ptr;

        let mut offset: u32 = 0;
        while let Some(i) = strings::index_of_newline_or_non_ascii(input, offset) {
            debug_assert!(i >= offset);
            debug_assert!((i as usize) < input.len());

            this.columns = this.columns.add_scalar((i - offset) as i32);

            let iter = strings::CodepointIterator::init(input);
            let mut cursor = strings::Cursor {
                i,
                ..Default::default()
            };
            let _ = iter.next(&mut cursor);

            // Given a null byte, cursor.width becomes 0
            // This can lead to integer overflow, crashes, or hangs.
            // https://github.com/oven-sh/bun/issues/10624
            if cursor.width == 0 {
                this.columns = this.columns.add_scalar(1);
                offset = i + 1;
                continue;
            }

            offset = i + cursor.width as u32;

            match cursor.c {
                // '\r' | '\n' | U+2028 | U+2029
                0x0D | 0x0A | 0x2028 | 0x2029 => {
                    // Handle Windows-specific "\r\n" newlines
                    if cursor.c == 0x0D
                        && input.len() > (i as usize) + 1
                        && input[(i as usize) + 1] == b'\n'
                    {
                        this.columns = this.columns.add_scalar(1);
                        continue;
                    }

                    this.lines = this.lines.add_scalar(1);
                    this.columns = Ordinal::START;
                }
                c => {
                    // Mozilla's "source-map" library counts columns using UTF-16 code units
                    this.columns = this.columns.add_scalar(if c > 0xFFFF { 2 } else { 1 });
                }
            }
        }

        let remain = &input[offset as usize..];

        debug_assert!(strings::is_all_ascii(remain));
        debug_assert!(strings::index_of_char(remain, b'\n').is_none());
        debug_assert!(strings::index_of_char(remain, b'\r').is_none());

        this.columns = this
            .columns
            .add_scalar(i32::try_from(remain.len()).expect("int cast"));

        *this_ptr = this;
    }
}

impl LineColumnOffsetOptional {
    pub fn advance(&mut self, input: &[u8]) {
        match self {
            Self::Null => {}
            Self::Value(v) => v.advance(input),
        }
    }

    pub fn reset(&mut self) {
        match self {
            Self::Null => {}
            Self::Value(_) => *self = Self::Value(LineColumnOffset::default()),
        }
    }
}

#[derive(Clone, Copy)]
pub enum LineColumnOffsetOptional {
    Null,
    Value(LineColumnOffset),
}

#[derive(Clone, Copy)]
pub struct SourceMapShifts {
    pub before: LineColumnOffset,
    pub after: LineColumnOffset,
}

#[derive(Default)]
pub struct SourceMapPieces {
    pub prefix: Vec<u8>,
    pub mappings: Vec<u8>,
    pub suffix: Vec<u8>,
    /// Where the entries of `sourcesContent` start in `prefix`.
    pub contents_offset: usize,
    /// The source indices of the files, if those entries are left for the writer to insert.
    pub omitted_contents: Vec<u32>,
}

#[inline(always)]
pub(crate) fn append_mapping_to_buffer(
    buffer: &mut bun_core::MutableString,
    last_byte: u8,
    prev_state: SourceMapState,
    current_state: SourceMapState,
) {
    let needs_comma = last_byte != 0 && last_byte != b';' && last_byte != b'"';

    // The generated line is recorded using ';' elsewhere
    let (prev, current) = (prev_state, current_state);
    append_deltas(
        &mut buffer.list,
        needs_comma,
        current.generated_column.wrapping_sub(prev.generated_column),
        current.source_index.wrapping_sub(prev.source_index),
        current.original_line.wrapping_sub(prev.original_line),
        current.original_column.wrapping_sub(prev.original_column),
    );
}

/// This function is extremely hot. Most mappings are put together in a register and stored once.
#[inline(never)]
fn append_deltas(
    buffer: &mut Vec<u8>,
    needs_comma: bool,
    generated_column: i32,
    source_index: i32,
    original_line: i32,
    original_column: i32,
) {
    /// The one or two digits of -256 to 255.
    static SHORT: [u16; 512] = {
        let mut table = [0; 512];
        let mut i = 0;
        while i < table.len() {
            let [first, second, ..] = *VLQ::encode(i as i32 - 256).padded();
            table[i] = u16::from_le_bytes([first, second]);
            i += 1;
        }
        table
    };
    let short = |delta: i32| SHORT.get(delta.wrapping_add(256) as u32 as usize);
    if source_index == 0
        && let Some(&generated_column) = short(generated_column)
        && let Some(&original_line) = short(original_line)
        && let Some(&original_column) = short(original_column)
    {
        let mut len = usize::from(needs_comma);
        let mut text = u64::from(needs_comma) * u64::from(b',');
        for digits in [
            generated_column,
            b'A'.into(),
            original_line,
            original_column,
        ] {
            text |= u64::from(digits) << (len * 8);
            len += 1 + usize::from(digits > 0xFF);
        }
        let end = buffer.len() + len;
        buffer.extend_from_slice(&text.to_le_bytes());
        return buffer.truncate(end);
    }

    if needs_comma {
        buffer.push(b',');
    }
    for delta in [
        generated_column,
        source_index,
        original_line,
        original_column,
    ] {
        append_vlq(buffer, delta);
    }
}

#[inline(never)]
pub(crate) fn append_vlq(buffer: &mut Vec<u8>, value: i32) {
    let vlq = VLQ::encode(value);
    let end = buffer.len() + usize::from(vlq.len);
    buffer.extend_from_slice(vlq.padded());
    buffer.truncate(end);
}

/// `items.partition_point(is_before)`, which is likely to be close to `hint`.
#[inline]
pub(crate) fn partition_point_near<T>(
    items: &[T],
    hint: usize,
    is_before: impl Fn(&T) -> bool,
) -> usize {
    let start = hint.saturating_sub(6);
    match items.get(start..).and_then(<[T]>::first_chunk::<18>) {
        Some([first, near @ .., last]) if is_before(first) && !is_before(last) => {
            start + 1 + near.partition_point(is_before)
        }
        _ => items.partition_point(is_before),
    }
}

/// https://github.com/getsentry/rfcs/blob/main/text/0081-sourcemap-debugid.md
#[derive(Default, Clone, Copy)]
pub struct DebugIDFormatter {
    pub id: u64,
}

impl core::fmt::Display for DebugIDFormatter {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        // The RFC asks for a UUID (128 bits / 32 hex chars). Our hashes are 64
        // bits; the tail is "bun!bun!" hex-encoded.
        write!(f, "{:016X}64756E2164756E21", self.id)
    }
}

// This is a pointer to a ZigSourceProvider that may or may not have a `//# sourceMappingURL` comment
// when we want to lookup this data, we will then resolve it to a ParsedSourceMap if it does.
//
// This is used for files that were pre-bundled with `bun build --target=bun --sourcemap`
bun_opaque::opaque_handle! { pub struct SourceProviderMap; }

unsafe extern "C" {
    // `SourceProviderMap` is an UnsafeCell-backed opaque ZST (Rust holds zero
    // bytes of it), so `&SourceProviderMap` carries no `readonly`/`noalias` —
    // the foreign side owns all state behind the handle and may mutate it. The
    // only param is that handle reference, so this is a `safe fn`.
    safe fn ZigSourceProvider__getSourceSlice(this: &SourceProviderMap)
    -> bun_core::StringView<'_>;
}

impl SourceProviderMap {
    /// `Bun::toStringView` — a view into the provider's source.
    pub(crate) fn get_source_slice(&self) -> bun_core::StringView<'_> {
        ZigSourceProvider__getSourceSlice(self)
    }

    pub(crate) fn to_source_content_ptr(&self) -> SourceContentPtr {
        SourceContentPtr::from_source_provider::<Self>(self)
    }
}

impl SourceProvider for SourceProviderMap {
    fn get_source_slice(&self) -> bun_core::StringView<'_> {
        SourceProviderMap::get_source_slice(self)
    }
    fn to_source_content_ptr(&self) -> SourceContentPtr {
        SourceProviderMap::to_source_content_ptr(self)
    }
}

// ── SourceProvider trait + get_source_map_impl ─────────────────────────────

/// Abstraction over the JSC-runtime provider ([`SourceProviderMap`]) and the
/// externally-implemented providers that higher tiers pack into a
/// [`SourceContentPtr`] via `from_source_provider` — a trait with
/// default-`None` optional capabilities so each provider only overrides what
/// it actually has.
pub trait SourceProvider {
    /// `Bun::toStringView`: a `StringView` into the provider's source.
    fn get_source_slice(&self) -> bun_core::StringView<'_>;
    fn to_source_content_ptr(&self) -> SourceContentPtr;

    /// The provider's own in-memory sourcemap JSON for its source. Only
    /// consulted when [`Self::HAS_SOURCE_MAP_JSON`]. Default: `None`.
    fn get_source_map_json(&self) -> Option<&[u8]> {
        None
    }

    /// Phrases the user-facing warning emitted when [`Self::get_source_map_json`]
    /// returned bytes that fail to parse; the host suppresses the
    /// `--sourcemap=external` hint and aborts the lookup after calling this.
    fn warn_invalid_source_map_json(&self, source_filename: &[u8], err: crate::Error) {
        bun_core::warn!(
            "Could not decode sourcemap in '{}': {}",
            ::bstr::BStr::new(source_filename),
            ::bstr::BStr::new(err.name()),
        );
    }

    /// Externally-registered sourcemap JSON keyed by source filename (e.g. an
    /// in-process build's output table). `None` falls back to reading
    /// `<source>.map` from disk. Default: `None`.
    fn get_external_data(&self, _source_filename: &[u8]) -> Option<&[u8]> {
        None
    }

    /// `true` for providers whose external map comes from
    /// [`Self::get_source_map_json`]; that JSON is authoritative — when it is
    /// absent the lookup stops instead of falling back to a `.map` file.
    const HAS_SOURCE_MAP_JSON: bool = false;
    /// `true` only for providers that implement `get_external_data`.
    const HAS_EXTERNAL_DATA: bool = false;
}

/// The last two arguments to this specify loading hints.
pub(crate) fn get_source_map_impl<P: SourceProvider + ?Sized>(
    provider: &P,
    source_filename: &[u8],
    load_hint: SourceMapLoadHint,
    result: ParseUrlResultHint,
) -> Option<ParseUrl> {
    // This was previously 65535 but that is a size that can risk stack overflow
    // and due to the many layers of indirections and wrappers this function is called in, it
    // is difficult to reason about how deeply nested of a callstack this
    // function is called in. 1024 is a safer number.
    //
    // TODO: Experiment in debug builds calculating how much stack space we have left and using that to
    //       adjust the size
    let arena = bun_alloc::Arena::new();

    let (new_load_hint, mut parsed): (SourceMapLoadHint, ParseUrl) = 'parsed: {
        let mut inline_err: Option<crate::Error> = None;

        // try to get an inline source map
        if load_hint != SourceMapLoadHint::IsExternalMap {
            'try_inline: {
                let source = provider.get_source_slice();
                debug_assert!(source.tag() == bun_core::Tag::EncodedSlice);

                let maybe_found_url = if source.is_8bit() {
                    find_source_mapping_url_u8(source.latin1())
                } else {
                    find_source_mapping_url_u16(source.utf16())
                };

                let Some(found_url) = maybe_found_url else {
                    break 'try_inline;
                };

                match parse_url(&arena, found_url.slice(), result) {
                    Ok(parsed) => break 'parsed (SourceMapLoadHint::IsInlineMap, parsed),
                    Err(err) => {
                        inline_err = Some(err);
                        break 'try_inline;
                    }
                }
            }
        }

        // try to load a .map file
        if load_hint != SourceMapLoadHint::IsInlineMap {
            'try_external: {
                if P::HAS_SOURCE_MAP_JSON {
                    // The provider carries its own sourcemap JSON; it is
                    // authoritative, so a missing map ends the external lookup.
                    let Some(json_slice) = provider.get_source_map_json() else {
                        break 'try_external;
                    };

                    // Parse the JSON source map
                    match parse_json(json_slice, result, ParsePolicy::Bun) {
                        Ok(parsed) => {
                            break 'parsed (SourceMapLoadHint::IsExternalMap, parsed);
                        }
                        Err(err) => {
                            // Warn even if this came from non-visible code like
                            // calling `error.stack`: the sourcemap was found but is
                            // invalid, such as being invalid JSON text or corrupt
                            // mappings. The provider phrases the message.
                            provider.warn_invalid_source_map_json(source_filename, err);
                            // Disable the "try using --sourcemap=external" hint
                            crate::SavedSourceMap::MissingSourceMapNoteInfo::set_seen_invalid(true);
                            return None;
                        }
                    }
                }

                if P::HAS_EXTERNAL_DATA {
                    'fallback_to_normal: {
                        // Externally-registered map (e.g. an in-process build's
                        // output table); when the provider has nothing for this
                        // file, fall back to the on-disk `.map` lookup below.
                        let Some(data) = provider.get_external_data(source_filename) else {
                            break 'fallback_to_normal;
                        };
                        match parse_json(data, result, ParsePolicy::Bun) {
                            Ok(parsed) => {
                                break 'parsed (SourceMapLoadHint::IsExternalMap, parsed);
                            }
                            Err(err) => {
                                // Print warning even if this came from non-visible code like
                                // calling `error.stack`. This message is only printed if
                                // the sourcemap has been found but is invalid, such as being
                                // invalid JSON text or corrupt mappings.
                                bun_core::warn!(
                                    "Could not decode sourcemap in '{}': {}",
                                    ::bstr::BStr::new(source_filename),
                                    ::bstr::BStr::new(err.name()),
                                );
                                // Disable the "try using --sourcemap=external" hint
                                crate::SavedSourceMap::MissingSourceMapNoteInfo::set_seen_invalid(
                                    true,
                                );
                                return None;
                            }
                        }
                    }
                }

                let mut load_path = bun_paths::Path::from(source_filename);
                load_path.extend_from_slice(b".map");
                let load_path: &bun_core::ZStr = &load_path;

                let Some(data) = read_referenced_file(load_path.as_bytes()) else {
                    break 'try_external;
                };

                match parse_json(&data, result, ParsePolicy::Bun) {
                    Ok(parsed) => break 'parsed (SourceMapLoadHint::IsExternalMap, parsed),
                    Err(err) => {
                        // Print warning even if this came from non-visible code like
                        // calling `error.stack`. This message is only printed if
                        // the sourcemap has been found but is invalid, such as being
                        // invalid JSON text or corrupt mappings.
                        bun_core::warn!(
                            "Could not decode sourcemap in '{}': {}",
                            ::bstr::BStr::new(source_filename),
                            ::bstr::BStr::new(err.name()),
                        );
                        // Disable the "try using --sourcemap=external" hint
                        crate::SavedSourceMap::MissingSourceMapNoteInfo::set_seen_invalid(true);
                        return None;
                    }
                }
            }
        }

        if let Some(err) = inline_err {
            bun_core::warn!(
                "Could not decode sourcemap in '{}': {}",
                ::bstr::BStr::new(source_filename),
                ::bstr::BStr::new(err.name()),
            );
            // Disable the "try using --sourcemap=external" hint
            crate::SavedSourceMap::MissingSourceMapNoteInfo::set_seen_invalid(true);
            return None;
        }

        return None;
    };
    if let Some(ptr) = parsed.map.as_mut() {
        // The Arc is freshly created in `parse_json` and we hold the only ref
        // here, so `Arc::get_mut` succeeds. (PORTING.md §Pointers — no raw
        // *mut cast through Arc::as_ptr.)
        if let Some(map) = std::sync::Arc::get_mut(ptr) {
            map.underlying_provider = provider.to_source_content_ptr();
            map.underlying_provider.set_load_hint(new_load_hint);
        } else {
            debug_assert!(false, "ParsedSourceMap Arc should be unique here");
        }
    }
    Some(parsed)
}

// ── SavedSourceMap leaf state ─────────────────────────────────────────────
#[allow(non_snake_case)]
pub mod SavedSourceMap {
    pub mod MissingSourceMapNoteInfo {
        use core::sync::atomic::{AtomicBool, Ordering};

        static SEEN_INVALID: AtomicBool = AtomicBool::new(false);
        static PATH: bun_core::Mutex<Option<Box<[u8]>>> = bun_core::Mutex::new(None);

        #[inline]
        pub(crate) fn set_seen_invalid(v: bool) {
            SEEN_INVALID.store(v, Ordering::Relaxed);
        }

        pub fn set_path(path: &[u8]) {
            *PATH.lock() = Some(path.to_vec().into_boxed_slice());
        }

        pub fn print() {
            if SEEN_INVALID.load(Ordering::Relaxed) {
                return;
            }
            if let Some(note) = PATH.lock().as_deref() {
                bun_core::note!("missing sourcemaps for {}", ::bstr::BStr::new(note));
                bun_core::note!("consider bundling with '--sourcemap' to get unminified traces");
            }
        }
    }
}

// ── SerializedSourceMap ──────────────────────────────────────────────────
//
// Source-map serialization for `bun build --compile` standalone executables.
// The bundler writes this blob; the runtime mmaps it and hands a
// `SerializedSourceMap::Loaded` to `ParsedSourceMap` for on-demand source
// retrieval. Moved down from `bun_standalone_graph` so `ParsedSourceMap` can
// name `Loaded` without an upward dep.
//
// `Header` / `Loaded` are namespaced
// in a module so `crate::SerializedSourceMap::Loaded` resolves as a path.
#[allow(non_snake_case)]
pub mod SerializedSourceMap {
    use bun_core::{StringPointer, Unaligned};
    use core::mem::size_of;

    /// Following the header bytes:
    /// - `source_files_count` × `StringPointer` — file names
    /// - `source_files_count` × `StringPointer` — zstd-compressed contents
    /// - the `InternalSourceMap` blob, `map_bytes_length` bytes
    /// - all the `StringPointer` payload bytes
    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct Header {
        pub source_files_count: u32,
        pub map_bytes_length: u32,
    }

    bun_core::impl_pod!(Header);

    /// The on-disk view (`bytes` points into the standalone-graph trailer, so
    /// it lives for the process — modelled as `'static`).
    #[derive(Clone, Copy)]
    pub struct SerializedSourceMap {
        pub bytes: &'static [u8],
    }

    pub struct Parts {
        pub file_names: &'static [Unaligned<StringPointer>],
        pub compressed_files: &'static [Unaligned<StringPointer>],
        pub mapping_blob: &'static [u8],
    }

    impl SerializedSourceMap {
        /// `None` if `bytes` is too short for what the header says.
        pub fn parts(self) -> Option<Parts> {
            let header: Header = bun_core::read_prefix(self.bytes)?;
            let table = header.source_files_count as usize * size_of::<StringPointer>();
            let (file_names, rest) = self.bytes[size_of::<Header>()..].split_at_checked(table)?;
            let (compressed_files, rest) = rest.split_at_checked(table)?;
            Some(Parts {
                file_names: Unaligned::slice_of(file_names),
                compressed_files: Unaligned::slice_of(compressed_files),
                mapping_blob: rest.get(..header.map_bytes_length as usize)?,
            })
        }

        pub fn get(self, ptr: StringPointer) -> Option<&'static [u8]> {
            let rest = self.bytes.get(ptr.offset as usize..)?;
            rest.get(..ptr.length as usize)
        }
    }

    /// Once loaded, this map stores additional data for keeping track of
    /// source code. Held by `ParsedSourceMap::standalone_module_graph`.
    pub struct Loaded {
        pub map: SerializedSourceMap,
        pub compressed_files: &'static [Unaligned<StringPointer>],
        /// Only decompress source code once! Once a file is decompressed,
        /// it is stored here. Decompression failure is recorded as an empty
        /// `Vec`, which `source_file_contents` treats as "no contents".
        pub decompressed_files: Box<[std::sync::OnceLock<Vec<u8>>]>,
    }

    impl Loaded {
        pub(crate) fn source_file_contents(&self, index: usize) -> Option<&[u8]> {
            let decompressed = self.decompressed_files[index].get_or_init(|| {
                let Some(compressed_file) = self.map.get(self.compressed_files[index].get()) else {
                    return Vec::new();
                };
                bun_zstd::decompress_alloc(compressed_file).unwrap_or_else(|err| {
                    bun_core::warn!("Source map decompression error: {}", err);
                    Vec::new()
                })
            });
            if decompressed.is_empty() {
                None
            } else {
                Some(decompressed)
            }
        }
    }
}

// ── SourceMapPieces impl ─────────────────────────────────────────────────

impl SourceMapPieces {
    pub fn init() -> SourceMapPieces {
        SourceMapPieces::default()
    }

    pub fn finalize(&mut self, shifts_: &[SourceMapShifts]) -> Box<[u8]> {
        // Nothing to splice: avoid re-joining (and re-allocating) the entire
        // source-map JSON when there are no mappings or suffix to merge in.
        if self.mappings.is_empty() && self.suffix.is_empty() {
            debug_assert!(self.prefix.first() == Some(&b'{')); // invalid json
            return core::mem::take(&mut self.prefix).into_boxed_slice();
        }

        let mut shifts = shifts_;
        let mut start_of_run: usize = 0;
        let mut current: usize = 0;
        let mut generated = LineColumnOffset::default();
        let mut prev_shift_column_delta: i32 = 0;

        // the joiner's node allocator contains string join nodes as well as some vlq encodings
        // it doesnt contain json payloads or source code, so 16kb is probably going to cover
        // most applications.
        let mut j = bun_core::string_joiner::StringJoiner::default();

        j.push_static(&self.prefix);
        let mappings = &self.mappings;

        while current < mappings.len() {
            if mappings[current] == b';' {
                generated.lines = generated.lines.add_scalar(1);
                generated.columns = Ordinal::START;
                prev_shift_column_delta = 0;
                current += 1;
                continue;
            }

            let potential_end_of_run = current;

            let decode_result = decode_vlq(mappings, current);
            generated.columns = generated.columns.add_scalar(decode_result.value);
            current = decode_result.start;

            let potential_start_of_run = current;

            // Skip over the original position and name, if present
            while !matches!(mappings.get(current), None | Some(b',' | b';')) {
                current += 1;
            }

            if current < mappings.len() && mappings[current] == b',' {
                current += 1;
            }

            // A single mapping can cross multiple shift boundaries when two
            // placeholder substitutions have no mapping between them, so
            // advance to the latest applicable shift before re-encoding.
            let mut did_cross_boundary = false;
            while shifts.len() > 1 && LineColumnOffset::comes_before(shifts[1].before, generated) {
                shifts = &shifts[1..];
                did_cross_boundary = true;
            }

            if !did_cross_boundary {
                continue;
            }

            let shift = shifts[0];
            if shift.after.lines.zero_based() != generated.lines.zero_based() {
                continue;
            }

            j.push_static(&mappings[start_of_run..potential_end_of_run]);

            debug_assert!(shift.before.lines.zero_based() == shift.after.lines.zero_based());

            let shift_column_delta =
                shift.after.columns.zero_based() - shift.before.columns.zero_based();
            let vlq_value = decode_result.value + shift_column_delta - prev_shift_column_delta;
            let encode = VLQ::encode(vlq_value);
            j.push_cloned(encode.slice());
            prev_shift_column_delta = shift_column_delta;

            start_of_run = potential_start_of_run;
        }

        j.push_static(&mappings[start_of_run..]);

        let str = j.done_with_end(&self.suffix);
        debug_assert!(str[0] == b'{'); // invalid json
        str
    }
}

// ── parse entry points ────────────────────────────────────────────────────

/// Parses an inline source map url like `data:application/json,....`
/// Currently does not handle non-inline source maps.
///
/// `source` must be in UTF-8 and can be freed after this call.
/// The mappings are owned by the global allocator.
/// Temporary allocations are made to the `arena` allocator, which
/// should be an arena allocator (caller is assumed to call `reset`).
pub(crate) fn parse_url(
    arena: &bun_alloc::Arena,
    source: &[u8],
    hint: ParseUrlResultHint,
) -> crate::Result<ParseUrl> {
    let json_bytes: &[u8] = 'json_bytes: {
        const DATA_PREFIX: &[u8] = b"data:application/json";

        'try_data_url: {
            if source.starts_with(DATA_PREFIX) && source.len() > DATA_PREFIX.len() + 1 {
                // `scoped_log!(SourceMap, ...)` dropped — `SourceMap`
                // names the top-level struct in this module; the debug scope
                // lives in `mapping::SourceMap` and `scoped_log!` only takes a
                // bare ident. Debug-only log; revisit if scopes become path-able.
                match source[DATA_PREFIX.len()] {
                    b';' => {
                        let after = &source[DATA_PREFIX.len() + 1..];
                        let Some(comma) = bun_core::strings::index_of_char_usize(after, b',')
                        else {
                            break 'try_data_url;
                        };
                        if &after[..comma] != b"base64" {
                            break 'try_data_url;
                        }
                        let base64_data = &after[comma + 1..];

                        let len = bun_base64::decode_len(base64_data);
                        let bytes = arena.alloc_slice_fill_default::<u8>(len);
                        let decoded = bun_base64::decode(bytes, base64_data);
                        if !decoded.is_successful() {
                            return Err(crate::Error::InvalidBase64);
                        }
                        break 'json_bytes &bytes[..decoded.count];
                    }
                    b',' => break 'json_bytes &source[DATA_PREFIX.len() + 1..],
                    _ => break 'try_data_url,
                }
            }
        }

        return Err(crate::Error::UnsupportedFormat);
    };

    parse_json(json_bytes, hint, ParsePolicy::Bun)
}

/// The contents of `path`, if it is a regular file. A source map names the file, so it can be a FIFO, a device, or a path with a NUL from a `%00`.
pub fn read_referenced_file(path: &[u8]) -> Option<Vec<u8>> {
    if bun_core::strings::contains_char(path, 0) {
        return None;
    }
    // NONBLOCK: a FIFO must not block the open. On Windows it would make the handle overlapped.
    #[cfg(unix)]
    let flags = bun_sys::O::RDONLY | bun_sys::O::NONBLOCK;
    #[cfg(not(unix))]
    let flags = bun_sys::O::RDONLY;
    let file = bun_sys::File::openat(bun_sys::Fd::cwd(), path, flags, 0).ok()?;
    if file.kind().ok()? != bun_sys::FileKind::File {
        return None;
    }
    file.read_to_end().ok()
}

/// The JSON of a `data:` URL as Node.js takes it (`sourceMapFromDataUrl`): the media type is `application/json` in those letters, the data is base64 if the last parameter says so, and it ends at a second comma, so JSON with a comma in it is cut there.
pub fn node_data_url_json<'a>(
    arena: &'a bun_alloc::Arena,
    url: &'a [u8],
) -> crate::Result<&'a [u8]> {
    use bun_core::strings;

    const SCHEME: &[u8] = b"data:";
    let Some((_, path)) = (url.split_at_checked(SCHEME.len()))
        .filter(|(scheme, _)| strings::has_prefix_case_insensitive(scheme, SCHEME))
    else {
        return Err(crate::Error::UnsupportedFormat);
    };
    // Node.js splits `URL.pathname`, which stops at a query or a fragment.
    let path = &path[..strings::index_of_any(path, b"?#").unwrap_or(path.len())];
    let Some((format, after_comma)) = strings::split_once_char(path, b',') else {
        return Err(crate::Error::UnsupportedFormat);
    };
    let data = strings::split_once_char(after_comma, b',').map_or(after_comma, |(data, _)| data);
    let content_type = strings::split_once_char(format, b';').map_or(format, |(first, _)| first);
    if content_type != b"application/json" {
        return Err(crate::Error::UnsupportedFormat);
    }
    let last_parameter =
        &format[strings::last_index_of_char(format, b';').map_or(0, |at| at + 1)..];
    if last_parameter != b"base64" {
        return Ok(data);
    }
    // `Buffer.from(data, "base64")`, which skips what is not base64.
    let bytes = arena.alloc_slice_fill_default::<u8>(bun_base64::decode_lenient_len(data.len()));
    let len = bun_base64::decode_lenient(bytes, data, bun_base64::Alphabet::Standard);
    Ok(&bytes[..len])
}

/// Parses a JSON source-map
///
/// `source` must be in UTF-8 and can be freed after this call.
/// The mappings are owned by the global allocator.
pub fn parse_json(
    source: &[u8],
    hint: ParseUrlResultHint,
    policy: ParsePolicy<'_>,
) -> crate::Result<ParseUrl> {
    use crate::mapping::SourceMap as SourceMapLog;
    use bun_ast::StoreResetGuard as DataStoreScope;
    use std::sync::Arc;

    let json_src = bun_ast::Source::init_path_string("sourcemap.json", source);
    let log = bun_ast::Log::init();
    // `defer log.deinit()` → Drop

    // the allocator given to the JS parser is not respected for all parts
    // of the parse, so we need to remember to reset the ast store on entry
    // and on every exit path. A source map may be parsed lazily from a thread that never ran the parser (a stack trace
    // remapped from a collector thread's end phase), so make sure this thread has the stores at all.
    bun_ast::initialize_store();
    let _store_scope = DataStoreScope::new();
    bun_core::scoped_log!(SourceMapLog, "parse (JSON, {} bytes)", source.len());
    let parsed = match bun_parsers::json::ParsedJson::parse_json(&json_src, &log) {
        Ok(p) => p,
        Err(_) => return Err(crate::Error::InvalidJSON),
    };
    let json = parsed.root;

    if matches!(policy, ParsePolicy::Bun)
        && let Some(version) = json.get(b"version")
    {
        match version.data.as_e_number() {
            Some(n) if n.value() == 3.0 => {}
            _ => return Err(crate::Error::UnsupportedVersion),
        }
    }

    let Some(mappings_str) = json.get(b"mappings") else {
        return Err(crate::Error::UnsupportedVersion);
    };

    let Some(mappings_vlq) = mappings_str.as_utf8_string_literal() else {
        return Err(crate::Error::InvalidSourceMap);
    };

    let sources_content = match json.get(b"sourcesContent").map(|contents| contents.data) {
        Some(bun_ast::ExprData::EArrayJSON(arr)) => Some(arr),
        _ if matches!(policy, ParsePolicy::Node { .. }) => None,
        _ => return Err(crate::Error::InvalidSourceMap),
    };
    let sources_content = sources_content
        .as_ref()
        .map_or(&[][..], |contents| contents.get().items());

    let sources_paths = match json
        .get(b"sources")
        .ok_or(crate::Error::InvalidSourceMap)?
        .data
    {
        bun_ast::ExprData::EArrayJSON(arr) => arr,
        _ => return Err(crate::Error::InvalidSourceMap),
    };
    let sources_paths = sources_paths.get();

    if matches!(policy, ParsePolicy::Bun) && sources_content.len() != sources_paths.items().len() {
        return Err(crate::Error::InvalidSourceMap);
    }

    let source_only = matches!(hint, ParseUrlResultHint::SourceOnly(_));

    // `Vec<Box<[u8]>>` drops automatically on error.
    let source_paths_slice: Option<Vec<Box<[u8]>>> = if !source_only {
        let mut v: Vec<Box<[u8]>> = Vec::with_capacity(sources_paths.items().len());
        match policy {
            ParsePolicy::Bun => {
                for item in sources_paths.items() {
                    let Some(s) = item.as_str() else {
                        return Err(crate::Error::InvalidSourceMap);
                    };
                    v.push(Box::<[u8]>::from(s));
                }
            }
            ParsePolicy::Node { resolve_source } => {
                let source_root = json.get(b"sourceRoot");
                let source_root = source_root
                    .as_ref()
                    .and_then(|root| root.as_utf8_string_literal())
                    .unwrap_or(b"");
                let mut rooted: Vec<u8> = Vec::new();
                for item in sources_paths.items() {
                    // Node.js names a `null` source "null". Here it has no name.
                    let Some(source) = item.as_str() else {
                        v.push(Box::default());
                        continue;
                    };
                    rooted.clear();
                    rooted.extend_from_slice(source_root);
                    rooted.extend_from_slice(source);
                    v.push(resolve_source(&rooted));
                }
            }
        }
        Some(v)
    } else {
        None
    };

    let include_names = matches!(policy, ParsePolicy::Node { .. });
    let map: Option<Arc<ParsedSourceMap>> = if !source_only {
        let mut map_data = match mapping::parse(
            mappings_vlq,
            None,
            i32::MAX,
            mapping::ParseOptions {
                allow_names: include_names,
                sort: true,
            },
        ) {
            Ok(x) => x,
            Err(fail) => return Err(fail.err),
        };

        if include_names {
            if matches!(map_data.mappings.r#impl, mapping::ListValue::WithNames(_)) {
                if let Some(names) = json.get(b"names") {
                    if let bun_ast::ExprData::EArrayJSON(arr) = names.data {
                        let arr = arr.get();
                        let mut names_list: Vec<bun_semver::String> =
                            Vec::with_capacity(arr.items().len());
                        let mut names_buffer: Vec<u8> = Vec::new();

                        for item in arr.items() {
                            names_list.push(bun_semver::String::init_append_if_needed(
                                &mut names_buffer,
                                item.as_str().unwrap_or_default(),
                            ));
                        }

                        map_data.mappings.names = names_list.into_boxed_slice();
                        map_data.mappings.names_buffer = names_buffer;
                    }
                }
            }
        }

        let mut psm = map_data;
        psm.external_source_names = source_paths_slice.unwrap().into_boxed_slice();
        psm.has_resolved_source_names = matches!(policy, ParsePolicy::Node { .. });
        Some(Arc::new(psm))
    } else {
        None
    };
    // errdefer if (map) |m| m.deref(); → Arc drops on `?`

    let (found_mapping, source_index): (Option<Mapping>, Option<u32>) = match hint {
        ParseUrlResultHint::SourceOnly(index) => (None, Some(index)),
        ParseUrlResultHint::All { line, column } => 'brk: {
            let Some(m) = map.as_ref().unwrap().find_mapping(
                Ordinal::from_zero_based(line),
                Ordinal::from_zero_based(column),
            ) else {
                break 'brk (None, None);
            };
            let idx = u32::try_from(m.source_index).ok();
            (Some(m), idx)
        }
        ParseUrlResultHint::MappingsOnly => (None, None),
    };

    let content_slice: Option<Box<[u8]>> = match source_index {
        Some(idx)
            if !matches!(hint, ParseUrlResultHint::MappingsOnly)
                && (idx as usize) < sources_content.len() =>
        'content: {
            let item = &sources_content[idx as usize];
            let Some(str) = item.as_str() else {
                break 'content None;
            };

            if str.is_empty() {
                break 'content None;
            }

            Some(Box::<[u8]>::from(str))
        }
        _ => None,
    };

    Ok(ParseUrl {
        map,
        mapping: found_mapping,
        source_contents: content_slice,
    })
}

// -- comment from esbuild --
// Source map chunks are computed in parallel for speed. Each chunk is relative
// to the zero state instead of being relative to the end state of the previous
// chunk, since it's impossible to know the end state of the previous chunk in
// a parallel computation.
//
// After all chunks are computed, they are joined together in a second pass.
// This rewrites the first mapping in each chunk to be relative to the end
// state of the previous chunk.
pub fn append_source_map_chunk<'a>(
    j: &mut bun_core::string_joiner::StringJoiner<'a>,
    prev_end_state_: SourceMapState,
    start_state_: SourceMapState,
    source_map_: &'a [u8],
) {
    let mut prev_end_state = prev_end_state_;
    let mut start_state = start_state_;
    // Handle line breaks in between this mapping and the previous one
    if start_state.generated_line != 0 {
        j.push_owned(bun_core::strings::repeating_alloc(
            usize::try_from(start_state.generated_line).expect("int cast"),
            b';',
        ));
        prev_end_state.generated_column = 0;
    }

    // Skip past any leading semicolons, which indicate line breaks
    let mut source_map = source_map_;
    if let Some(semicolons) = bun_core::strings::index_of_not_char(source_map, b';') {
        let semicolons = semicolons as usize;
        if semicolons > 0 {
            j.push_static(&source_map[..semicolons]);
            source_map = &source_map[semicolons..];
            prev_end_state.generated_column = 0;
            start_state.generated_column = 0;
        }
    }

    // Strip off the first mapping from the buffer. The first mapping should be
    // for the start of the original file (the printer always generates one for
    // the start of the file).
    let mut i: usize = 0;
    let generated_column = decode_vlq_assume_valid(source_map, i);
    i = generated_column.start;
    let source_index = decode_vlq_assume_valid(source_map, i);
    i = source_index.start;
    let original_line = decode_vlq_assume_valid(source_map, i);
    i = original_line.start;
    let original_column = decode_vlq_assume_valid(source_map, i);
    i = original_column.start;

    source_map = &source_map[i..];

    // Rewrite the first mapping to be relative to the end state of the previous
    // chunk. We now know what the end state is because we're in the second pass
    // where all chunks have already been generated.
    start_state.source_index += source_index.value;
    start_state.generated_column += generated_column.value;
    start_state.original_line += original_line.value;
    start_state.original_column += original_column.value;

    let mut str = bun_core::MutableString::init_empty();
    append_mapping_to_buffer(&mut str, j.last_byte(), prev_end_state, start_state);
    j.push_owned(str.to_owned_slice());

    // Then append everything after that without modification.
    j.push_static(source_map);
}

/// Like [`append_source_map_chunk`], for one mapping that only has a generated position.
pub fn append_null_mapping(
    j: &mut bun_core::string_joiner::StringJoiner<'_>,
    prev_end_state: SourceMapState,
    start_state: SourceMapState,
) {
    let mut mapping = vec![b';'; start_state.generated_line.max(0) as usize];
    let mut column = start_state.generated_column;
    if mapping.is_empty() {
        column -= prev_end_state.generated_column;
        if j.last_byte() != b';' {
            mapping.push(b',');
        }
    }
    mapping.extend_from_slice(VLQ::encode(column).slice());
    j.push_owned(mapping.into_boxed_slice());
}

/// Always returns UTF-8.
fn find_source_mapping_url_u8(source: &[u8]) -> Option<bun_core::Utf8Bytes<'_>> {
    const NEEDLE: &[u8] = b"\n//# sourceMappingURL=";
    let found = bun_core::strings::last_index_of(source, NEEDLE)?;
    let start = found + NEEDLE.len();
    let end = bun_core::strings::index_of_char_pos(source, b'\n', start).unwrap_or(source.len());
    let url = bun_core::strings::trim_right(&source[start..end], b" \r");
    Some(bun_core::Utf8Bytes::Borrowed(url))
}

fn find_source_mapping_url_u16(source: &[u16]) -> Option<bun_core::Utf8Bytes<'static>> {
    let needle: &[u16] = bun_core::w!("\n//# sourceMappingURL=");
    let found = bun_core::strings::last_index_of_utf16(source, needle)?;
    let start = found + needle.len();
    let end = bun_core::strings::index_of_scalar(&source[start..], u16::from(b'\n'))
        .map(|p| start + p)
        .unwrap_or(source.len());
    let mut url = &source[start..end];
    while let Some(&last) = url.last() {
        if last == b' ' as u16 || last == b'\r' as u16 {
            url = &url[..url.len() - 1];
        } else {
            break;
        }
    }
    Some(bun_core::Utf8Bytes::Owned(
        bun_core::strings::to_utf8_alloc(url),
    ))
}
