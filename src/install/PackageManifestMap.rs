use bun_collections::HashMap;
use bun_collections::zig_hash_map::MapEntry as Entry;
use bun_semver::string::Builder as StringBuilder;
use bun_sys::Fd;

use crate::PackageNameHash;
use crate::npm;

#[derive(Default)]
pub struct PackageManifestMap {
    pub(crate) hash_map: ManifestHashMap,
}

pub enum Value {
    Expired(npm::PackageManifest),
    Manifest(npm::PackageManifest),
    Offered(Box<npm::registry::Offer>),

    // Avoid checking the filesystem again.
    NotFound,
}

impl Value {
    fn with_freshness(&mut self) -> Option<(&mut npm::PackageManifest, Freshness)> {
        match self {
            Value::Manifest(m) => Some((m, Freshness::Fresh)),
            Value::Expired(m) => Some((m, Freshness::Expired)),
            Value::Offered(offer) => Some((&mut offer.expired, Freshness::Superseded)),
            Value::NotFound => None,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Freshness {
    Fresh,
    Expired,
    /// It has expired, and `accept_offer` replaces it.
    Superseded,
}

type ManifestHashMap =
    HashMap<PackageNameHash, Value, bun_collections::IdentityContext<PackageNameHash>>;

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

    /// For code that is about to ask the registry. Returns true if that takes no request. Every
    /// lookup leaves an offer open.
    pub(crate) fn accept_offer(&mut self, name_hash: PackageNameHash) -> bool {
        if let Some(value) = self.hash_map.get_mut(&name_hash)
            && let Value::Offered(offer) = value
        {
            *value = Value::Manifest(offer.answer.clone().save());
            return true;
        }
        false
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
            (_, Freshness::Expired | Freshness::Superseded) => None,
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

    /// What the registry says now, for a reader that only looks.
    pub(crate) fn newest_in_memory(
        &self,
        name: &[u8],
        name_hash: PackageNameHash,
    ) -> Option<&npm::PackageManifest> {
        match self.hash_map.get(&name_hash)? {
            Value::Expired(_) => None,
            _ => self.of_any_age_in_memory(name, name_hash),
        }
    }

    pub(crate) fn of_any_age_in_memory(
        &self,
        name: &[u8],
        name_hash: PackageNameHash,
    ) -> Option<&npm::PackageManifest> {
        match self.hash_map.get(&name_hash)? {
            Value::Manifest(m) | Value::Expired(m) if m.name() == name => Some(m),
            Value::Offered(offer) if offer.expired.name() == name => Some(&offer.answer.manifest),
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
        match self.hash_map.entry(name_hash) {
            Entry::Occupied(occ) => {
                let value_ptr = occ.into_mut();
                if value_ptr.with_freshness()?.0.name() != name {
                    return None;
                }
                if let Value::Manifest(m) = value_ptr
                    && needs_extended_manifest
                    && !m.pkg.has_extended_manifest()
                {
                    *value_ptr = Value::Expired(core::mem::take(m));
                }
                value_ptr.with_freshness()
            }
            Entry::Vacant(vac) => {
                if let Some(cache_fd) = ctx.cache_directory {
                    if let Some(manifest) = npm::package_manifest::Serializer::load_by_file_id(
                        scope, cache_fd, name, name_hash,
                    ) {
                        let value =
                            if needs_extended_manifest && !manifest.pkg.has_extended_manifest() {
                                Value::Expired(manifest)
                            } else if ctx.accept_expired
                                || (ctx.enable_manifest_cache_control
                                    && manifest.pkg.public_max_age
                                        > ctx.timestamp_for_manifest_cache_control
                                    && !npm::registry::expires_too_late(
                                        manifest.pkg.public_max_age,
                                        ctx.timestamp_for_manifest_cache_control,
                                    ))
                            {
                                Value::Manifest(manifest)
                            } else {
                                Value::Expired(manifest)
                            };
                        return vac.insert(value).with_freshness();
                    }
                }

                vac.insert(Value::NotFound);
                None
            }
        }
    }
}
