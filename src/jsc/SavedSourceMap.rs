#![warn(unused_must_use)]

use core::ffi::c_void;
use core::sync::atomic::{AtomicU8, AtomicU32, Ordering};
use std::sync::{Arc, OnceLock};

use bun_collections::{HashMap, IdentityContext};
use bun_core::MutableString;
use bun_core::Ordinal;
use bun_core::StringView;
use bun_sourcemap::parsed_source_map::AnySourceProvider;
use bun_sourcemap::{self as SourceMap, InternalSourceMap, ParsedSourceMap};
use bun_threading::Guarded;
use bun_watcher::Watcher;
use bun_wyhash::hash;

use crate::resolved_source::{ModuleSystem, OwnSourceMapBinding};

#[derive(Default)]
pub struct SavedSourceMap {
    map: Guarded<HashTable>,
    /// Of texts that may never run, see [`Self::store_waiting`].
    waiting: Guarded<HashTable>,
    /// A [`SourceMapsSupport`] as the bits of one word, so a reader on another thread never sees two calls mixed.
    source_maps_support: AtomicU8,
}

/// What `module.getSourceMapsSupport()` answers. `BunSourceMapsSupport` in headers-handwritten.h mirrors it.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct SourceMapsSupport {
    pub enabled: bool,
    pub node_modules: bool,
    pub generated_code: bool,
}

impl SourceMapsSupport {
    const ENABLED: u8 = 1 << 0;
    const NODE_MODULES: u8 = 1 << 1;
    const GENERATED_CODE: u8 = 1 << 2;

    /// `--enable-source-maps` and `process.setSourceMapsEnabled()` set the three alike, as Node does.
    pub const fn all(enabled: bool) -> Self {
        Self {
            enabled,
            node_modules: enabled,
            generated_code: enabled,
        }
    }

    const fn to_bits(self) -> u8 {
        let mut bits = 0;
        if self.enabled {
            bits |= Self::ENABLED;
        }
        if self.node_modules {
            bits |= Self::NODE_MODULES;
        }
        if self.generated_code {
            bits |= Self::GENERATED_CODE;
        }
        bits
    }

    const fn from_bits(bits: u8) -> Self {
        Self {
            enabled: bits & Self::ENABLED != 0,
            node_modules: bits & Self::NODE_MODULES != 0,
            generated_code: bits & Self::GENERATED_CODE != 0,
        }
    }
}

impl SavedSourceMap {
    pub fn source_maps_support(&self) -> SourceMapsSupport {
        SourceMapsSupport::from_bits(self.source_maps_support.load(Ordering::SeqCst))
    }

    pub fn set_source_maps_support(&self, support: SourceMapsSupport) {
        self.source_maps_support
            .store(support.to_bits(), Ordering::SeqCst);
    }
}

impl SourceMapsSupport {
    /// Whether the own source map of the module at `path` is applied: Node.js asks when the module loads and again at each lookup, and leaves out a path with a `node_modules` directory unless `nodeModules` is set.
    pub(crate) fn applies_to(self, path: &[u8]) -> bool {
        self.enabled
            && (self.node_modules
                || !bun_core::strings::contains(path, bun_paths::NODE_MODULES_NEEDLE))
    }
}

/// Which file a reader of a stack position wants the position in. `BunPositionSpace` in headers-handwritten.h mirrors it.
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum PositionSpace {
    /// Through the maps that Bun wrote and no further: the file that was loaded, or what the sidecar map of a `// @bun` file names. A `CallSite`, coverage, an inline snapshot and a profile read this one.
    Loaded = 0,
    /// On through the own source map of a module that [`SavedSourceMap::put_mappings`] kept the URL of, while `process.sourceMapsEnabled` is on. Otherwise the same as `Loaded`. `Error.stack` and a printed error read this one.
    Original = 1,
}

enum Value {
    /// The `InternalSourceMap` blob of a module that the runtime transpiled.
    Internal(Box<[u8]>),
    /// A lazy external source provider. The FFI handle in it is borrowed.
    Provider(AnySourceProvider),
    Parsed(Arc<ParsedSourceMap>),
    Chained(Arc<ChainedSourceMap>),
}

/// A runtime-transpiled module whose source names a source map of its own, put in the table while `process.sourceMapsEnabled` was on.
pub struct ChainedSourceMap {
    /// The printer's blob in the shell that `get_with_content` hands out: from what runs to the file that was loaded.
    loaded: Arc<ParsedSourceMap>,
    /// From the file that was loaded to what that file was made from.
    own: OwnSourceMap,
}

/// The source map that a module's `sourceMappingURL` comment names.
pub struct OwnSourceMap {
    /// Tells one load of a module from another.
    id: u32,
    /// Of the module's file, in UTF-16 code units.
    line_lengths: Box<[u32]>,
    /// The URL of the comment.
    url: Box<[u8]>,
    /// The path of the module, which a relative `url` is beside.
    module: Box<[u8]>,
    /// The map, read and parsed by the first reader that asks for a position in it, which is when Node.js reads it. `None`: there is no usable map.
    parsed: OnceLock<Option<Arc<ParsedSourceMap>>>,
}

impl OwnSourceMap {
    fn new(source: &bun_ast::Source, url: &[u8]) -> Self {
        static NEXT_ID: AtomicU32 = AtomicU32::new(0);
        let mut line_lengths = Vec::new();
        let mut length = 0;
        let mut rest = source.contents();
        while let [byte, after @ ..] = rest {
            rest = after;
            match (*byte, after) {
                (b'\n', _) | (0xE2, [0x80, 0xA8 | 0xA9, ..]) => {
                    line_lengths.push(core::mem::take(&mut length));
                }
                (0x80..=0xBF, _) => {}
                (0xF0.., _) => length += 2,
                _ => length += 1,
            }
        }
        line_lengths.push(length);
        Self {
            id: NEXT_ID.fetch_add(1, Ordering::Relaxed),
            line_lengths: line_lengths.into_boxed_slice(),
            url: Box::from(url),
            module: Box::from(source.path.text),
            parsed: OnceLock::new(),
        }
    }

    pub fn id(&self) -> u32 {
        self.id
    }

    pub fn url(&self) -> &[u8] {
        &self.url
    }

    pub fn line_lengths(&self) -> &[u32] {
        &self.line_lengths
    }

    fn parse(&self, hint: SourceMap::ParseUrlResultHint) -> Option<SourceMap::ParseUrl> {
        let module_url = bun_url::file_url_from_string(&StringView::from_bytes(&self.module));
        let (json, base) = read_own_source_map(module_url, &self.url)?;
        // A collection can run this while a loader on the same thread walks an AST in the thread's store, which `parse_json` resets.
        let mut ast_memory_allocator = bun_ast::ASTMemoryAllocator::default();
        let _ast_scope = ast_memory_allocator.enter();
        let resolve_source = |source: &[u8]| shown_source_name(&base, source);
        let policy = SourceMap::ParsePolicy::Node {
            resolve_source: &resolve_source,
        };
        SourceMap::parse_json(&json, hint, policy).ok()
    }

    /// Where `line` and `column` of the module's file are in what that file was made from, with the text of that source if `source_handling` asks for it. `None`: the map has nothing there. The first call reads a file and parses JSON, and a collection can be what calls it, on the collector thread or on the JS thread.
    fn lookup(
        &self,
        line: Ordinal,
        column: Ordinal,
        source_handling: SourceMap::SourceContentHandling,
    ) -> Option<SourceMap::mapping::Lookup> {
        // The parse that reads the map for a printed error gives the text of the source as well.
        let mut first_parse_text: Option<(i32, Option<Box<[u8]>>)> = None;
        let parsed = self
            .parsed
            .get_or_init(|| {
                let parse = self.parse(source_handling.hint_for(line, column))?;
                if let Some(mapping) = &parse.mapping {
                    first_parse_text = Some((mapping.source_index, parse.source_contents));
                }
                parse.map
            })
            .as_ref()?;
        let mapping = parsed.find_mapping(line, column)?;
        let name = usize::try_from(mapping.source_index)
            .ok()
            .and_then(|index| parsed.external_source_names.get(index))?;
        if name.is_empty() {
            return None;
        }
        let text = match (source_handling, first_parse_text) {
            (SourceMap::SourceContentHandling::NoSourceContents, _) => None,
            (_, Some((index, text))) if index == mapping.source_index => text,
            _ => self.source_text(mapping.source_index),
        };
        Some(SourceMap::mapping::Lookup {
            mapping,
            source_map: Some(Arc::clone(parsed)),
            prefetched_source_code: text,
        })
    }

    /// The `sourcesContent` entry of the source at `index`. The map is read again: as for every map, a printed error does not keep the text.
    fn source_text(&self, index: i32) -> Option<Box<[u8]>> {
        self.parse(SourceMap::ParseUrlResultHint::SourceOnly(
            u32::try_from(index).ok()?,
        ))?
        .source_contents
    }
}

/// Whose text a printed error shows for a top frame that was renamed before, see [`SavedSourceMap::shown_source`].
pub(crate) enum ShownSource {
    /// No own source map that was read shows a source under the name.
    Unclaimed,
    /// More than one does and their texts differ, or the name is a module of the table too.
    Ambiguous,
    /// `map` shows its source at `source_index` under the name, and `text` is the `sourcesContent` entry.
    Claimed {
        map: Arc<ParsedSourceMap>,
        source_index: i32,
        text: Option<Box<[u8]>>,
    },
}

impl ChainedSourceMap {
    pub fn own(&self) -> &OwnSourceMap {
        &self.own
    }

    /// `line` and `column` are a position in what runs. `None`: the printer mapped nothing there.
    fn resolve(
        &self,
        line: Ordinal,
        column: Ordinal,
        source_handling: SourceMap::SourceContentHandling,
    ) -> Option<SourceMap::mapping::Lookup> {
        let loaded = self.loaded.find_mapping(line, column)?;
        // Where the module's own map has nothing, the position stays in the file that was loaded.
        self.own
            .lookup(
                loaded.original.lines,
                loaded.original.columns,
                source_handling,
            )
            .or_else(|| {
                Some(SourceMap::mapping::Lookup {
                    mapping: loaded,
                    source_map: Some(Arc::clone(&self.loaded)),
                    prefetched_source_code: None,
                })
            })
    }
}

/// Whether `url` is a `file:` URL of a file on this machine. On POSIX one with a host is not, and Node.js refuses it. On Windows it is a UNC path.
fn is_local_file_url(url: &bun_core::String) -> bool {
    url.starts_with_ascii(b"file:")
        && (cfg!(windows)
            || bun_url::whatwg::Parsed::from_string(url)
                .is_none_or(|parsed| parsed.host().is_empty()))
}

/// The file that `url` names beside the module at `module_url`, as its URL and its path. `None`: `url` has a scheme, as a `data:` or an `http:` URL has.
fn resolve_file_url(
    module_url: &bun_core::String,
    url: &[u8],
) -> Option<(bun_core::String, bun_core::String)> {
    if bun_url::whatwg::Parsed::from_utf8(url).is_some() {
        return None;
    }
    let map_url = bun_url::join(module_url, &StringView::from_bytes(url));
    if !is_local_file_url(&map_url) {
        return None;
    }
    let map_path = bun_url::path_from_file_url(&map_url);
    (!map_path.is_dead() && !map_path.is_empty()).then_some((map_url, map_path))
}

/// The JSON of a map and the URL that its `sources` are relative to. As in Node.js, `url` is a `data:` URL or relative to the module: another scheme names nothing.
pub fn read_own_source_map(
    module_url: bun_core::String,
    url: &[u8],
) -> Option<(Vec<u8>, bun_core::String)> {
    if bun_core::strings::has_prefix_case_insensitive(url, b"data:") {
        let arena = bun_alloc::Arena::new();
        let json = SourceMap::node_data_url_json(&arena, url).ok()?;
        return Some((json.to_vec(), module_url));
    }
    let (map_url, map_path) = resolve_file_url(&module_url, url)?;
    let json = SourceMap::read_referenced_file(map_path.to_utf8().slice())?;
    Some((json, map_url))
}

/// Gives the file of a module's own source map to the watcher of `--hot` and `--watch`. The map is read once for each load of the module, so a change of that file has to load the module again.
fn watch_own_source_map(watcher: &Watcher, source: &bun_ast::Source, url: bun_ast::Range) {
    let Some(url) = comment_url(source.contents(), url) else {
        return;
    };
    let module_url = bun_url::file_url_from_string(&StringView::from_bytes(source.path.text));
    let Some((_, path)) = resolve_file_url(&module_url, url) else {
        return;
    };
    let path = path.to_utf8();
    let path = path.slice();
    if bun_paths::is_absolute(path) && !bun_core::strings::contains(path, b"node_modules") {
        let _ = watcher.add_file_by_path_slow(path);
    }
}

/// The name Node.js shows for `source`, a `sources` entry after its `sourceRoot`, in a map at the URL `base`: a path for what resolves to a file, and the URL for anything else.
fn shown_source_name(base: &bun_core::String, source: &[u8]) -> Box<[u8]> {
    if bun_paths::is_absolute(source) {
        return Box::from(bun_paths::Path::resolve(&[source]).as_bytes());
    }
    let url = bun_url::join(base, &StringView::from_bytes(source));
    let shown = if is_local_file_url(&url) {
        bun_url::path_from_file_url(&url)
    } else if url.starts_with_ascii(b"file:") {
        return Box::default();
    } else {
        url
    };
    if shown.is_dead() {
        return Box::default();
    }
    Box::from(shown.to_utf8().slice())
}

/// The URL at `url` in `contents`, if V8 takes a URL from the `//# sourceMappingURL=` comment that the lexer found there: only white space follows the URL on its line.
fn comment_url(contents: &[u8], url: bun_ast::Range) -> Option<&[u8]> {
    let start = usize::try_from(url.loc.start).ok()?;
    let end = start.checked_add(usize::try_from(url.len).ok()?)?;
    let text = contents.get(start..end).filter(|text| !text.is_empty())?;
    let rest_of_line = bun_core::strings::js_lines(&contents[end..]).next()?;
    bun_core::strings::is_all_js_whitespace(rest_of_line).then_some(text)
}

/// What [`SavedSourceMap::put_mappings`] does with the `sourceMappingURL` comment at `url` in `source` while the switch is `support`. A map that is kept is given to `watcher`.
pub fn own_source_map_binding(
    source: &bun_ast::Source,
    url: bun_ast::Range,
    support: SourceMapsSupport,
    watcher: Option<&Watcher>,
) -> OwnSourceMapBinding {
    let path = source.path.text;
    let is_file = source.path.namespace.is_empty() || source.path.namespace == b"file";
    let has_url = comment_url(source.contents(), url).is_some();
    if !has_url || !is_file || !bun_paths::is_absolute(path) {
        OwnSourceMapBinding::None
    } else if support.applies_to(path) {
        if let Some(watcher) = watcher {
            watch_own_source_map(watcher, source, url);
        }
        OwnSourceMapBinding::Kept
    } else {
        OwnSourceMapBinding::NotKept
    }
}

/// The URL of the `sourceMappingURL` comment at `url` in `source`, if `support` asks for the own source map of that module.
fn own_source_map_url<'a>(
    source: &'a bun_ast::Source,
    url: bun_ast::Range,
    support: SourceMapsSupport,
) -> Option<&'a [u8]> {
    if own_source_map_binding(source, url, support, None) != OwnSourceMapBinding::Kept {
        return None;
    }
    comment_url(source.contents(), url)
}

/// Thin forwarder to the leaf-crate state in
/// `bun_sourcemap::SavedSourceMap::MissingSourceMapNoteInfo` so the path
/// recorded here is the same one `run_command` prints.
pub(crate) mod missing_source_map_note_info {
    #[inline]
    pub(super) fn record(path: &[u8]) {
        bun_sourcemap::SavedSourceMap::MissingSourceMapNoteInfo::set_path(path);
    }
}

impl SavedSourceMap {
    /// Registers a lazy external source provider for `path`, replacing any
    /// existing entry. The provider FFI handle is borrowed — its owner
    /// unregisters it via [`Self::remove_source_provider`] before freeing it.
    pub fn put_source_provider(&self, provider: AnySourceProvider, path: &[u8]) {
        self.put_value(path, Value::Provider(provider));
    }

    pub(crate) fn put_parsed(&self, path: &[u8], map: Arc<ParsedSourceMap>) {
        self.put_value(path, Value::Parsed(map));
    }

    /// Drops the entry for `path` if it still refers to
    /// `opaque_source_provider` — either as a registered provider entry, or
    /// as a `ParsedSourceMap` materialized from that provider.
    pub fn remove_source_provider(&self, opaque_source_provider: *mut c_void, path: &[u8]) {
        let mut map = self.map.lock();
        // `get`+`remove(&key)`: the std
        // backing has no key-slot pointer to hand out, and the key is a u64 hash
        // we already have in hand.
        let key = hash(path);
        let provider = match map.get(&key) {
            Some(Value::Provider(provider)) => Some(*provider),
            Some(Value::Parsed(parsed)) => parsed.underlying_provider.provider(),
            Some(Value::Internal(_) | Value::Chained(_)) | None => None,
        };
        if provider.is_some_and(|provider| provider.ptr() == opaque_source_provider) {
            map.remove(&key);
        }
    }
}

// Keys are
// already wyhash u64s, so use the passthrough hasher; `bun_collections`'
// zig_hash_map uses an 80% max load factor.
type HashTable = HashMap<u64, Value, IdentityContext<u64>>;

/// As `Bun::hasCommonJSExtension()` has it, which decides whether C++ calls [`SavedSourceMap::store_waiting`].
fn has_common_js_extension(path: &[u8]) -> bool {
    let end = bun_core::strings::index_of_char_usize(path, b'?').unwrap_or(path.len());
    let path = &path[..end];
    path.ends_with(b".cjs") || path.ends_with(b".cts")
}

impl SavedSourceMap {
    /// `system` is that of the text that the mappings are for.
    /// `source_mapping_url` is `Ast::source_mapping_url` of `source`, from the parse or from the transpiler cache, and `support` is the switch as the JS thread had it when it asked for the module. While the switch is on, the URL is kept with `mappings` for [`PositionSpace::Original`] readers. No file is read here.
    pub fn put_mappings(
        &self,
        source: &bun_ast::Source,
        mappings: MutableString,
        source_mapping_url: bun_ast::Range,
        support: SourceMapsSupport,
        system: ModuleSystem,
    ) {
        let Some(incoming) = InternalSourceMap::new(&mappings.list) else {
            return;
        };

        // --hot can re-read a file mid-rewrite (truncate + write) and transpile
        // a comment-only prefix into a 0-mapping map. Overwriting a real map
        // with that would make any still-unreported error from the previous
        // transpile remap against nothing and leak transpiled coords. A map
        // with no mappings can never answer a lookup, so dropping it is never
        // worse than installing it.
        let has_mappings = incoming.mapping_count() != 0;
        if !has_mappings && self.map.lock().contains_key(&hash(source.path.text)) {
            return;
        }

        let own_source_map_url = if support.enabled {
            own_source_map_url(source, source_mapping_url, support)
        } else {
            None
        };

        let blob = mappings.list.into_boxed_slice();
        let value = match own_source_map_url {
            None => Value::Internal(blob),
            Some(url) => Value::Chained(Arc::new(ChainedSourceMap {
                loaded: Arc::new(ParsedSourceMap::from_internal(blob.into_vec().into())),
                own: OwnSourceMap::new(source, url),
            })),
        };
        if system == ModuleSystem::Esm && has_common_js_extension(source.path.text) {
            self.waiting.lock().insert(hash(source.path.text), value);
            return;
        }
        self.put_value(source.path.text, value);
    }

    /// The ES module text of a .cjs or .cts file doesn't run if the file has run as CommonJS. Until C++ knows that it runs, errors need the
    /// map of the text that did.
    pub fn store_waiting(&self, path: &[u8]) {
        let value = self.waiting.lock().remove(&hash(path));
        if let Some(value) = value {
            self.put_value(path, value);
        }
    }

    fn put_value(&self, path: &[u8], value: Value) {
        self.map.lock().insert(hash(path), value);
    }

    fn get_with_content(
        &self,
        path: &[u8],
        hint: SourceMap::ParseUrlResultHint,
    ) -> SourceMap::ParseUrl {
        let h = hash(path);

        let mut map = self.map.lock();
        let Some(mapping) = map.get_mut(&h) else {
            return SourceMap::ParseUrl::default();
        };

        let provider = match mapping {
            Value::Internal(blob) => {
                // Wraps the blob: no VLQ decode, no `Mapping.List`.
                let blob = core::mem::take(blob).into_vec();
                let result = Arc::new(ParsedSourceMap::from_internal(blob.into()));
                *mapping = Value::Parsed(Arc::clone(&result));
                return SourceMap::ParseUrl {
                    map: Some(result),
                    ..Default::default()
                };
            }
            Value::Parsed(parsed) => {
                return SourceMap::ParseUrl {
                    map: Some(Arc::clone(parsed)),
                    ..Default::default()
                };
            }
            Value::Chained(chained) => {
                return SourceMap::ParseUrl {
                    map: Some(Arc::clone(&chained.loaded)),
                    ..Default::default()
                };
            }
            Value::Provider(provider) => *provider,
        };
        drop(map);

        // Not under the lock: this parses JSON. The handle's owner unregisters it before freeing it.
        if let Some(parse) = provider.get_source_map(path, Default::default(), hint) {
            if let Some(ref parsed_map) = parse.map {
                self.put_parsed(path, Arc::clone(parsed_map));

                return parse;
            }
        }

        let mut map = self.map.lock();
        // does not have a valid source map. let's not try again
        map.remove(&h);

        // Store path for a user note.
        missing_source_map_note_info::record(path);
        SourceMap::ParseUrl::default()
    }

    /// Takes the own source map away from the module at `path`: what runs there is not the text that the map is for.
    pub fn forget_own_source_map(&self, path: &[u8]) {
        if let Some(slot) = self.map.lock().get_mut(&hash(path))
            && let Value::Chained(chained) = slot
        {
            *slot = Value::Parsed(Arc::clone(&chained.loaded));
        }
    }

    /// The own source map that shows a source as `name`. A printed error asks for a top frame that a read of `.stack` or a collection renamed: such a frame no longer says which module it is from.
    pub(crate) fn shown_source(&self, name: &[u8]) -> ShownSource {
        let mut matching_maps: Vec<(Arc<ChainedSourceMap>, i32)> = Vec::new();
        let map = self.map.lock();
        let is_module = map.contains_key(&hash(name));
        for value in map.values() {
            let Value::Chained(chained) = value else {
                continue;
            };
            let index = match chained.own.parsed.get() {
                Some(Some(parsed)) => parsed
                    .external_source_names
                    .iter()
                    .position(|source| **source == *name),
                _ => None,
            };
            if let Some(index) = index.and_then(|index| i32::try_from(index).ok()) {
                matching_maps.push((Arc::clone(chained), index));
            }
        }
        drop(map);

        let Some(((first, source_index), others)) = matching_maps.split_first() else {
            return ShownSource::Unclaimed;
        };
        let text = first.own.source_text(*source_index);
        let same_text = others
            .iter()
            .all(|(other, index)| other.own.source_text(*index) == text);
        match first.own.parsed.get() {
            Some(Some(map)) if !is_module && same_text => ShownSource::Claimed {
                map: Arc::clone(map),
                source_index: *source_index,
                text,
            },
            _ => ShownSource::Ambiguous,
        }
    }

    /// The entry for `path` if it is a module with its own source map that `support` asks for.
    fn get_chained(&self, path: &[u8]) -> Option<Arc<ChainedSourceMap>> {
        if !self.source_maps_support().applies_to(path) {
            return None;
        }
        self.own_source_map(path)
    }

    pub fn own_source_map(&self, path: &[u8]) -> Option<Arc<ChainedSourceMap>> {
        match self.map.lock().get(&hash(path)) {
            Some(Value::Chained(chained)) => Some(Arc::clone(chained)),
            _ => None,
        }
    }

    pub fn get(&self, path: &[u8]) -> Option<std::sync::Arc<ParsedSourceMap>> {
        self.get_with_content(path, SourceMap::ParseUrlResultHint::MappingsOnly)
            .map
    }

    pub(crate) fn resolve_mapping(
        &self,
        path: &[u8],
        line: Ordinal,
        column: Ordinal,
        source_handling: SourceMap::SourceContentHandling,
        space: PositionSpace,
    ) -> Option<SourceMap::mapping::Lookup> {
        if space == PositionSpace::Original
            && let Some(chained) = self.get_chained(path)
        {
            return chained.resolve(line, column, source_handling);
        }

        let parse = self.get_with_content(path, source_handling.hint_for(line, column));
        let map = parse.map?;

        let mapping = match parse.mapping {
            Some(m) => m,
            // Pass `line`/`column` straight
            // through. `SourceMap::Ordinal` is a re-export of `bun_core::Ordinal`;
            // round-tripping via `from_zero_based(x.zero_based())` debug-asserts
            // on the legitimate INVALID (-1) sentinel.
            None => map.find_mapping(line, column)?,
        };

        Some(SourceMap::mapping::Lookup {
            mapping,
            source_map: Some(map),
            prefetched_source_code: parse.source_contents,
        })
    }
}
