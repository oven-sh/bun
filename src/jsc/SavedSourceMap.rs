#![warn(unused_must_use)]

use core::ffi::c_void;
use std::sync::Arc;

use bun_collections::{HashMap, IdentityContext};
use bun_core::MutableString;
use bun_core::Ordinal;
use bun_sourcemap::{self as SourceMap, InternalSourceMap, ParsedSourceMap, RegisteredSource};
use bun_threading::Guarded;
use bun_wyhash::hash;

use crate::resolved_source::ModuleSystem;

#[derive(Default)]
pub struct SavedSourceMap {
    map: Guarded<HashTable>,
    /// Of texts that may never run, see [`Self::store_waiting`].
    waiting: Guarded<HashTable>,
}

enum Value {
    /// The `InternalSourceMap` blob of a module that the runtime transpiled.
    Internal(Box<[u8]>),
    /// Its map has not been looked for yet.
    Provider(Arc<RegisteredSource>),
    Parsed(Arc<ParsedSourceMap>),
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
    /// existing entry. Its owner unregisters it via
    /// [`Self::remove_source_provider`] before freeing it.
    pub fn put_source_provider(&self, provider: Arc<RegisteredSource>, path: &[u8]) {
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
            Some(Value::Provider(provider)) => Some(provider),
            Some(Value::Parsed(parsed)) => parsed.underlying_provider.provider(),
            Some(Value::Internal(_)) | None => None,
        };
        if provider.is_some_and(|provider| provider.is_of(opaque_source_provider)) {
            map.remove(&key);
        }
    }

    /// Replaces the entry of `provider`, or removes it. Another thread can have unregistered or replaced it meanwhile. A map that
    /// is stored after that would stay, since nothing removes it.
    fn finish_provider(
        &self,
        key: u64,
        provider: &Arc<RegisteredSource>,
        map: Option<Arc<ParsedSourceMap>>,
    ) {
        let mut table = self.map.lock();
        let is_registered =
            matches!(table.get(&key), Some(Value::Provider(entry)) if Arc::ptr_eq(entry, provider));
        if !is_registered {
            return;
        }
        match map {
            Some(map) => {
                table.insert(key, Value::Parsed(map));
            }
            None => {
                table.remove(&key);
            }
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
    pub fn put_mappings(
        &self,
        source: &bun_ast::Source,
        mappings: MutableString,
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
        if incoming.mapping_count() == 0 && self.map.lock().contains_key(&hash(source.path.text)) {
            return;
        }

        let value = Value::Internal(mappings.list.into_boxed_slice());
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
            Value::Provider(provider) => Arc::clone(provider),
        };
        drop(map);

        // Not under the lock: this parses JSON.
        if let Some(parse) = provider.get_source_map(path, Default::default(), hint) {
            if let Some(ref parsed_map) = parse.map {
                self.finish_provider(h, &provider, Some(Arc::clone(parsed_map)));

                return parse;
            }
        }

        // does not have a valid source map. let's not try again
        self.finish_provider(h, &provider, None);

        // Store path for a user note.
        missing_source_map_note_info::record(path);
        SourceMap::ParseUrl::default()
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
    ) -> Option<SourceMap::mapping::Lookup> {
        let parse = self.get_with_content(
            path,
            match source_handling {
                SourceMap::SourceContentHandling::NoSourceContents => {
                    SourceMap::ParseUrlResultHint::MappingsOnly
                }
                SourceMap::SourceContentHandling::SourceContents => {
                    SourceMap::ParseUrlResultHint::All {
                        line: line.zero_based().max(0),
                        column: column.zero_based().max(0),
                        include_names: false,
                    }
                }
            },
        );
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
