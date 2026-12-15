use core::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use bun_collections::zig_hash_map::MapEntry as Entry;
use bun_collections::{HashMap, IdentityContext};
use bun_semver::string::Builder as StringBuilder;
use bun_sys::Fd;
use bun_threading::{Guarded, WorkPool};

use crate::PackageNameHash;
use crate::npm;
use crate::npm::package_manifest::Serializer;
use crate::npm::registry::ManifestCacheKey;
use crate::package_manager_real::THREAD_POOL;

#[derive(Default)]
pub struct PackageManifestMap {
    pub(crate) hash_map: ManifestHashMap,
}

pub enum Value {
    /// Nobody has asked for the name yet. The index is that of its file.
    ReadAhead(Arc<ReadAhead>, usize),
    Expired(npm::PackageManifest),
    Manifest(npm::PackageManifest),

    // Avoid checking the filesystem again.
    NotFound,
}

/// Files of the cache that are read in the order in which their names are likely to be asked for.
pub struct ReadAhead {
    cache_directory: Fd,
    files: Vec<CacheFile>,
    /// Only hands out each index once. `CacheFile::content` publishes what was read.
    next: AtomicUsize,
}

struct CacheFile {
    id: PackageNameHash,
    registry: ManifestCacheKey,
    content: Guarded<Content>,
}

enum Content {
    Unread,
    Read(Option<npm::PackageManifest>),
}

impl ReadAhead {
    /// More threads only wait for each other: they share one table of file descriptors.
    const MAX_THREADS: usize = 3;

    /// Returns false if no file is left.
    fn read_next(&self) -> bool {
        let Some(file) = self.files.get(self.next.fetch_add(1, Ordering::Relaxed)) else {
            return false;
        };
        let manifest = Serializer::load_by_file_id(file.registry, self.cache_directory, file.id);
        *file.content.lock() = Content::Read(manifest);
        true
    }

    /// Never waits. While another thread has the file, this one reads the files after it.
    fn take(&self, index: usize) -> Content {
        loop {
            let content =
                core::mem::replace(&mut *self.files[index].content.lock(), Content::Unread);
            if matches!(content, Content::Read(_)) || !self.read_next() {
                return content;
            }
        }
    }
}

impl Value {
    fn with_freshness(&mut self) -> Option<(&mut npm::PackageManifest, Freshness)> {
        match self {
            Value::Manifest(m) => Some((m, Freshness::Fresh)),
            Value::Expired(m) => Some((m, Freshness::Expired)),
            Value::NotFound | Value::ReadAhead(..) => None,
        }
    }

    /// `cached` is the file that has the hash of `name`.
    fn from_disk(
        ctx: DiskCacheCtx,
        cached: Option<npm::PackageManifest>,
        name: &[u8],
        needs_extended_manifest: bool,
    ) -> Value {
        let Some(manifest) = cached.filter(|manifest| manifest.name() == name) else {
            return Value::NotFound;
        };
        if needs_extended_manifest && !manifest.pkg.has_extended_manifest() {
            Value::Expired(manifest)
        } else if ctx.accept_expired
            || (ctx.enable_manifest_cache_control
                && manifest.pkg.public_max_age > ctx.timestamp_for_manifest_cache_control
                && !npm::registry::expires_too_late(
                    manifest.pkg.public_max_age,
                    ctx.timestamp_for_manifest_cache_control,
                ))
        {
            Value::Manifest(manifest)
        } else {
            Value::Expired(manifest)
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Freshness {
    Fresh,
    Expired,
}

type ManifestHashMap = HashMap<PackageNameHash, Value, IdentityContext<PackageNameHash>>;

/// By-value snapshot of the `PackageManager` fields the disk-fallback path of
/// [`PackageManifestMap::by_name_hash_allow_expired`] reads.
///
/// Every
/// caller is `pm.manifests.by_name…(pm, …)`, so accepting `&mut PackageManager`
/// (or `&mut *raw`) would alias the `&mut self` receiver — Stacked-Borrows UB
/// regardless of which fields the body touches. Capturing the four scalars by
/// value lets callers split `&mut pm.manifests` from `&pm.lockfile` /
/// `&pm.options` with safe disjoint-field borrows and keeps this map free of a
/// `PackageManager` dependency.
///
/// Construct via `PackageManager::manifest_disk_cache_ctx`.
#[derive(Clone, Copy)]
pub struct DiskCacheCtx {
    pub(crate) enable_manifest_cache_control: bool,
    /// `pm.getCacheDirectory()` — pre-opened so the lookup never needs `&mut
    /// PackageManager`. `None` when the manifest cache is off.
    pub(crate) cache_directory: Option<Fd>,
    pub(crate) timestamp_for_manifest_cache_control: u32,
    /// `--prefer-offline` / `--offline`: a cached manifest counts as fresh regardless of
    /// its age (stored as `Value::Manifest`), so resolution can use it without a
    /// revalidation request. It is still stored as `Value::Expired` when the caller needs
    /// the extended manifest and the cached one lacks it — age is waived, content is not.
    pub(crate) accept_expired: bool,
}

impl PackageManifestMap {
    pub(crate) fn by_name(
        &mut self,
        ctx: DiskCacheCtx,
        scope: &npm::registry::Scope,
        name: &[u8],
        needs_extended_manifest: bool,
    ) -> Option<&mut npm::PackageManifest> {
        self.by_name_hash(
            ctx,
            scope,
            name,
            StringBuilder::string_hash(name),
            needs_extended_manifest,
        )
    }

    pub(crate) fn insert(&mut self, name_hash: PackageNameHash, manifest: npm::PackageManifest) {
        self.hash_map.insert(name_hash, Value::Manifest(manifest));
    }

    /// Fewer take less time than starting a thread does.
    pub(crate) const FILES_PER_THREAD: usize = 64;

    /// How many can read while this one resolves.
    pub(crate) fn idle_threads() -> usize {
        usize::from(bun_core::cpu_count() - 1)
            .min(ReadAhead::MAX_THREADS)
            .min(THREAD_POOL.available_threads())
    }

    /// Starts to read the files of `names` on other threads.
    pub(crate) fn read_ahead(
        &mut self,
        cache_directory: Fd,
        mut names: Vec<(PackageNameHash, ManifestCacheKey)>,
        idle_threads: usize,
    ) {
        let mut seen: HashMap<PackageNameHash, (), IdentityContext<_>> = HashMap::default();
        names.retain(|&(id, _)| !self.hash_map.contains_key(&id) && seen.insert(id, ()).is_none());
        let threads = idle_threads.min(names.len() / Self::FILES_PER_THREAD);
        if threads == 0 {
            return;
        }
        let files = names.into_iter().map(|(id, registry)| CacheFile {
            id,
            registry,
            content: Guarded::new(Content::Unread),
        });
        let shared = Arc::new(ReadAhead {
            cache_directory,
            files: files.collect(),
            next: AtomicUsize::new(0),
        });
        for (index, file) in shared.files.iter().enumerate() {
            (self.hash_map).insert(file.id, Value::ReadAhead(Arc::clone(&shared), index));
        }
        for _ in 0..threads {
            WorkPool::go_in(&THREAD_POOL, Arc::clone(&shared), |shared| {
                while shared.read_next() {}
            });
        }
    }

    pub(crate) fn by_name_hash(
        &mut self,
        ctx: DiskCacheCtx,
        scope: &npm::registry::Scope,
        name: &[u8],
        name_hash: PackageNameHash,
        needs_extended_manifest: bool,
    ) -> Option<&mut npm::PackageManifest> {
        match self.by_name_hash_allow_expired(
            ctx,
            scope,
            name,
            name_hash,
            needs_extended_manifest,
        )? {
            (m, Freshness::Fresh) => Some(m),
            (_, Freshness::Expired) => None,
        }
    }

    /// `by_name_hash` without the disk fallback, so callers holding
    /// `&mut PackageManager` can borrow only `pm.manifests`.
    pub(crate) fn by_name_hash_in_memory(
        &mut self,
        name: &[u8],
        name_hash: PackageNameHash,
    ) -> Option<&mut npm::PackageManifest> {
        match self.hash_map.get_mut(&name_hash)? {
            Value::Manifest(m) if m.name() == name => Some(m),
            _ => None,
        }
    }

    pub fn by_name_allow_expired(
        &mut self,
        ctx: DiskCacheCtx,
        scope: &npm::registry::Scope,
        name: &[u8],
        needs_extended_manifest: bool,
    ) -> Option<(&mut npm::PackageManifest, Freshness)> {
        self.by_name_hash_allow_expired(
            ctx,
            scope,
            name,
            StringBuilder::string_hash(name),
            needs_extended_manifest,
        )
    }

    /// The `PackageManager` scalars read on the disk-fallback arm
    /// (`options.enable.*`, the cache directory, and
    /// `timestamp_for_manifest_cache_control`) are hoisted into
    /// [`DiskCacheCtx`] so callers never hold `&mut pm.manifests` and a
    /// `PackageManager` borrow simultaneously.
    pub(crate) fn by_name_hash_allow_expired(
        &mut self,
        ctx: DiskCacheCtx,
        scope: &npm::registry::Scope,
        name: &[u8],
        name_hash: PackageNameHash,
        needs_extended_manifest: bool,
    ) -> Option<(&mut npm::PackageManifest, Freshness)> {
        let load = || {
            Serializer::load_by_file_id(scope.manifest_cache_key(), ctx.cache_directory?, name_hash)
        };
        let value = match self.hash_map.entry(name_hash) {
            Entry::Occupied(occupied) => occupied.into_mut(),
            Entry::Vacant(vacant) => {
                return vacant
                    .insert(Value::from_disk(ctx, load(), name, needs_extended_manifest))
                    .with_freshness();
            }
        };
        match value {
            Value::ReadAhead(shared, index) => {
                let is_wanted = ctx.cache_directory.is_some()
                    && shared.files[*index].registry == scope.manifest_cache_key();
                let cached = match shared.take(*index) {
                    Content::Read(cached) if is_wanted => cached,
                    Content::Read(_) | Content::Unread => load(),
                };
                *value = Value::from_disk(ctx, cached, name, needs_extended_manifest);
            }
            Value::Manifest(m) | Value::Expired(m) if m.name() != name => return None,
            Value::Manifest(m) if needs_extended_manifest && !m.pkg.has_extended_manifest() => {
                *value = Value::Expired(core::mem::take(m));
            }
            Value::Manifest(_) | Value::Expired(_) | Value::NotFound => {}
        }
        value.with_freshness()
    }
}
