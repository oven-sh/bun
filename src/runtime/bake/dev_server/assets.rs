//! `DevServer.Assets` — content-addressable store on `/_bun/asset/{hash}.ext`.

use bun_ast::Loader;
use bun_collections::{ArrayHashMap, MapEntry};
use bun_core::{fmt as bun_fmt, scoped_log};
use bun_http::MimeType::MimeType;
use bun_ptr::RefPtr;

use super::memory_cost::{memory_cost_array_hash_map, memory_cost_array_list};
use super::module_table::{Entry, ModuleTable};
use super::{ASSET_PREFIX, DevServer, FileKind, Magic};
use crate::server::StaticRoute;
use crate::server::static_route::InitFromBytesOptions;
use crate::webcore::AnyBlob;

/// `bun.GenericIndex(u30, Assets)`.
pub(crate) enum AssetsMarker {}
pub(crate) type EntryIndex = bun_core::GenericIndex<u32, AssetsMarker>;

#[derive(Default)]
pub(crate) struct Assets {
    /// The asset of a module: two modules of one path can each have one.
    pub(crate) path_map: ModuleTable<EntryIndex>,
    /// Content-addressable store. Multiple paths can point to the same content
    /// hash, tracked by `refs`.
    pub(crate) files: ArrayHashMap<u64, RefPtr<StaticRoute>>,
    /// Parallel to `files`. Never `0`.
    pub(crate) refs: Vec<u32>,
    /// When mutating `files`'s keys, the map must be reindexed to function.
    pub(crate) needs_reindex: bool,
}

impl Assets {
    pub(crate) fn get_hash(&self, path: &[u8], key_loader: Option<Loader>) -> Option<u64> {
        self.path_map
            .get(path, key_loader)
            .map(|idx| self.files.keys()[idx.get_usize()])
    }
}

/// The asset id of a css root. A stylesheet without a key loader keeps the hash of its path.
pub(crate) fn css_asset_id(path: &[u8], key_loader: Option<Loader>) -> u64 {
    match key_loader {
        None => bun_wyhash::hash(path),
        Some(loader) => bun_wyhash::hash_with_seed(1 + loader as u64, path),
    }
}

impl DevServer {
    /// When an asset is overwritten, it receives a new URL to get around
    /// browser caching. The old URL is immediately revoked.
    ///
    /// `abs_path` is not allocated. Ownership of `contents` is transferred to
    /// this function.
    pub(crate) fn replace_asset_path(
        &mut self,
        abs_path: &[u8],
        key_loader: Option<Loader>,
        contents: AnyBlob,
        mime_type: &MimeType,
        content_hash: u64,
    ) {
        debug_assert!(self.magic == Magic::Valid);
        let Self { graphs, server, .. } = self;
        let assets = &mut graphs.assets;
        // Invariant: `files.count() == refs.len()`, re-checked before each
        // return below.

        // Hex-encodes the *native-endian bytes* of the u64.
        let mut hex_buf = [0u8; 16];
        let hex_len = bun_fmt::bytes_to_hex_lower(&content_hash.to_ne_bytes(), &mut hex_buf);
        scoped_log!(
            DevServer,
            "replacePath {} {} - {}/{} ({})",
            bun_fmt::quote(abs_path),
            content_hash,
            ASSET_PREFIX,
            bstr::BStr::new(&hex_buf[..hex_len]),
            bstr::BStr::new(&*mime_type.value),
        );

        debug_assert!(server.is_some());

        // The entry borrows `path_map` and cannot stay live across calls that
        // take `&mut Assets`. A new slot gets its value at the end.
        let entry = assets.path_map.entry(abs_path, key_loader);
        let path_index = entry.index();
        let existing_entry = match entry {
            Entry::Occupied(entry) => Some(*entry.into_mut()),
            Entry::Vacant(entry) => {
                entry.insert(EntryIndex::default());
                None
            }
        };

        if let Some(entry_index) = existing_entry {
            // When there is one reference to the asset, the entry can be
            // replaced in-place with the new asset.
            if assets.refs[entry_index.get_usize()] == 1 {
                assets.files.keys_mut()[entry_index.get_usize()] = content_hash;
                assets.files.values_mut()[entry_index.get_usize()] =
                    StaticRoute::init_from_any_blob(
                        contents,
                        InitFromBytesOptions {
                            mime_type: Some(mime_type),
                            server: *server,
                            ..Default::default()
                        },
                    );
                // `ArrayHashMap<u64, _>` keys the entry on the hash itself.
                assets.needs_reindex = true;
                debug_assert_eq!(assets.files.count(), assets.refs.len());
                return;
            } else {
                assets.refs[entry_index.get_usize()] -= 1;
                debug_assert!(assets.refs[entry_index.get_usize()] > 0);
            }
        } else {
            // Registers the file in the client graph.
            let _ = graphs
                .client
                .insert_empty(abs_path, key_loader, FileKind::Unknown);
        }

        assets.reindex_if_needed();
        let file_index = match assets.files.entry(content_hash) {
            MapEntry::Vacant(vacant) => {
                let file_index = vacant.index();
                vacant.insert(StaticRoute::init_from_any_blob(
                    contents,
                    InitFromBytesOptions {
                        mime_type: Some(mime_type),
                        server: *server,
                        ..Default::default()
                    },
                ));
                assets.refs.push(1);
                file_index
            }
            MapEntry::Occupied(occupied) => {
                let file_index = occupied.index();
                assets.refs[file_index] += 1;
                file_index
            }
        };
        let entry = EntryIndex::init(u32::try_from(file_index).expect("int cast"));
        assets.path_map.values_mut()[path_index] = entry;
        debug_assert_eq!(assets.files.count(), assets.refs.len());
    }
}

impl Assets {
    pub(crate) fn unref_by_index(&mut self, index: EntryIndex, dec_count: u32) {
        debug_assert!(dec_count > 0);
        self.refs[index.get_usize()] -= dec_count;
        if self.refs[index.get_usize()] == 0 {
            drop(self.files.swap_remove_at(index.get_usize()));
            self.refs.swap_remove(index.get_usize());
            // `swap_remove` moved the entry that was at the old last index into
            // `index`'s slot. Any `path_map` value that still points at the old
            // last index (now equal to `files.count()`) must be patched to point
            // at the new slot, otherwise the next lookup for that path would read
            // past the end of `files`/`refs`, or alias an unrelated asset if a
            // new entry is appended afterwards.
            let moved_from = u32::try_from(self.files.count()).expect("int cast");
            if moved_from != index.get() {
                for entry_index in self.path_map.values_mut() {
                    if entry_index.get() == moved_from {
                        *entry_index = index;
                    }
                }
            }
        }
        debug_assert_eq!(self.files.count(), self.refs.len());
    }

    pub(crate) fn unref_by_path(&mut self, path: &[u8], key_loader: Option<Loader>) {
        let Some(entry) = self.path_map.swap_remove(path, key_loader) else {
            return;
        };
        self.unref_by_index(entry, 1);
    }

    /// `Assets.reindexIfNeeded`.
    pub(crate) fn reindex_if_needed(&mut self) {
        if self.needs_reindex {
            self.files.re_index();
            self.needs_reindex = false;
        }
    }

    /// Look up a `StaticRoute` by content hash.
    pub(crate) fn get(&self, content_hash: u64) -> Option<&RefPtr<StaticRoute>> {
        debug_assert_eq!(self.files.count(), self.refs.len());
        self.files.get(&content_hash)
    }

    /// `Assets.memoryCost`.
    pub(crate) fn memory_cost(&self) -> usize {
        let mut cost: usize = 0;
        cost += self.path_map.memory_cost();
        for blob in self.files.values() {
            cost += blob.memory_cost();
        }
        cost += memory_cost_array_hash_map(&self.files);
        cost += memory_cost_array_list(&self.refs);
        cost
    }
}
