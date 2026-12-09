"use on demand";
"use among threads";
import { type Bytes, isSame } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { type Aim, ToPlace, aim, aimed } from "../../rust/pointers.ts";
import { u64 } from "dough";
import type { Fd } from "../bun-core/util.ts";
import {
  type IdentityContext,
  OfIdentityContextU64,
  identityContextCtxEql_U64,
  identityContextCtxHash_U64,
} from "../collections/identity-context.ts";
import { HashMap, MapEntryKind } from "../collections/zig-hash-map.ts";
import { type PackageManifest, type Scope, expiresTooLate } from "./npm.ts";
import { loadByFileId } from "../model/install/npm/package-manifest.ts";
import { builderStringHash } from "../semver/index.ts";

export class PackageManifestMap implements Value {
  constructor(readonly hashMap: Inline<Pinned<HashMap<u64, PackageManifestMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>>>) {}

  become(this: Pinned<PackageManifestMap>, other: PackageManifestMap): void {
    this.hashMap.become(other.hashMap);
  }

  moved(): PackageManifestMap {
    return new PackageManifestMap(this.hashMap.moved());
  }

  static default(): PackageManifestMap {
    return new PackageManifestMap(HashMap.default2(OfIdentityContextU64));
  }

  byName(
    this: Pinned<PackageManifestMap>,
    ctx: DiskCacheCtx,
    scope: Pinned<Scope>,
    name: Bytes,
    needsExtendedManifest: boolean,
  ): Pinned<PackageManifest> | null {
    return this.byNameHash(ctx, scope, name, builderStringHash(name), needsExtendedManifest);
  }

  insert(this: Pinned<PackageManifestMap>, nameHash: u64, manifest: Pinned<PackageManifest>): void {
    this.hashMap.insert(nameHash, { kind: ValueKind.Manifest, value: manifest });
  }

  byNameHash(
    this: Pinned<PackageManifestMap>,
    ctx: DiskCacheCtx,
    scope: Pinned<Scope>,
    name: Bytes,
    nameHash: u64,
    needsExtendedManifest: boolean,
  ): Pinned<PackageManifest> | null {
    return this.byNameHashAllowExpired(ctx, scope, name, nameHash, null, needsExtendedManifest);
  }

  /**
   * `byNameHash` without the disk fallback, so callers holding
   * `&mut PackageManager` can borrow only `pm.manifests`.
   */
  byNameHashInMemory(this: Pinned<PackageManifestMap>, name: Bytes, nameHash: u64): Pinned<PackageManifest> | null {
    const i = this.hashMap.getIndex(nameHash, identityContextCtxHash_U64, identityContextCtxEql_U64);
    let value: Aim<PackageManifestMapValue> | null;
    if (i !== null) {
      value =
        this.hashMap.slots.room[i] !== null
          ? new ToPlace<PackageManifestMapValue>(
              () => this.hashMap.slots.room[i]![1],
              value2 => {
                this.hashMap.slots.room[i] = [this.hashMap.slots.room[i]![0], value2];
              },
            )
          : null;
    } else {
      value = null;
    }
    if (value === null) return null;
    const aimed2 = aimed<PackageManifestMapValue>(value);
    if (aimed2.kind === ValueKind.Manifest) {
      const m = aimed2.value;
      if (isSame(m.getName(), name)) return m;
    }
    return null;
  }

  byNameAllowExpired(
    this: Pinned<PackageManifestMap>,
    ctx: DiskCacheCtx,
    scope: Pinned<Scope>,
    name: Bytes,
    isExpired: Aim<boolean> | null,
    needsExtendedManifest: boolean,
  ): Pinned<PackageManifest> | null {
    "use inline";
    return this.byNameHashAllowExpired(ctx, scope, name, builderStringHash(name), isExpired, needsExtendedManifest);
  }

  /**
   * The `PackageManager` scalars read on the disk-fallback arm
   * (`options.enable.*`, the cache directory, and
   * `timestampForManifestCacheControl`) are hoisted into
   * `DiskCacheCtx` so callers never hold `&mut pm.manifests` and a
   * `PackageManager` borrow simultaneously.
   */
  byNameHashAllowExpired(
    this: Pinned<PackageManifestMap>,
    ctx: DiskCacheCtx,
    scope: Pinned<Scope>,
    name: Bytes,
    nameHash: u64,
    isExpired: Aim<boolean> | null,
    needsExtendedManifest: boolean,
  ): Pinned<PackageManifest> | null {
    const entry = this.hashMap.entry(nameHash, identityContextCtxEql_U64);
    if (entry.kind === MapEntryKind.Occupied) {
      const occ = entry.value;
      const at = occ.idx;
      if (occ.map.slots.room[at] === null) unreachable();
      const x = occ.map.slots.room[at]![1];
      if (x.kind === ValueKind.Manifest || x.kind === ValueKind.Expired) {
        if (!isSame(x.value.getName(), name)) return null;
      }
      const occX = occ.map.slots.room[at]![1] as PackageManifestMapValue;
      const demote = occX.kind === ValueKind.Manifest && needsExtendedManifest && !occX.value.pkg.getHasExtendedManifest();
      // Compute the demote decision first without holding a borrow
      // that escapes the fn.
      if (demote) {
        const old = occ.map.slots.room[at]![1];
        occ.map.slots.room[at] = [occ.map.slots.room[at]![0], { kind: ValueKind.NotFound }];
        const value = old as PackageManifestMapValue;
        if (value.kind !== ValueKind.Manifest) unreachable();
        const m = value.value;
        occ.map.slots.room[at] = [occ.map.slots.room[at]![0], { kind: ValueKind.Expired, value: m }];
      } else {
        const x = occ.map.slots.room[at]![1] as PackageManifestMapValue;
        if (x.kind === ValueKind.Manifest) return x.value;
      }
      if (isExpired !== null) {
        const x = occ.map.slots.room[at]![1] as PackageManifestMapValue;
        if (x.kind === ValueKind.Expired) {
          const m = x.value;
          aim<boolean>(isExpired, true);
          return m;
        }
      }
      return null;
    }
    const vac = entry.value;
    if (ctx.enableManifestCache) {
      // `ctx.cacheDirectory` is `Some` iff `enableManifestCache`
      // (see `manifestDiskCacheCtx`).
      const cacheFd = ctx.cacheDirectory!;
      const manifest = loadByFileId(scope, cacheFd, name, nameHash);
      if (manifest !== null) {
        if (needsExtendedManifest && !manifest.pkg.getHasExtendedManifest()) {
          const value: PackageManifestMapValue = { kind: ValueKind.Expired, value: manifest };
          const idx = vac.map.getOrPutSlot(vac.key)[0];
          vac.map.slots.room[idx] = [vac.key, value];
          if (vac.map.slots.room[idx] === null) unreachable();
          if (isExpired !== null) {
            aim<boolean>(isExpired, true);
            const x = vac.map.slots.room[idx]![1];
            if (x.kind !== ValueKind.Expired) unreachable();
            return x.value;
          }
          return null;
        }
        if (
          ctx.acceptExpired ||
          (ctx.enableManifestCacheControl &&
            manifest.pkg.publicMaxAge > ctx.timestampForManifestCacheControl &&
            !expiresTooLate(manifest.pkg.publicMaxAge, ctx.timestampForManifestCacheControl))
        ) {
          const value: PackageManifestMapValue = { kind: ValueKind.Manifest, value: manifest };
          const idx = vac.map.getOrPutSlot(vac.key)[0];
          vac.map.slots.room[idx] = [vac.key, value];
          if (vac.map.slots.room[idx] === null) unreachable();
          const x = vac.map.slots.room[idx]![1] as PackageManifestMapValue;
          if (x.kind !== ValueKind.Manifest) unreachable();
          return x.value;
        }
        const value: PackageManifestMapValue = { kind: ValueKind.Expired, value: manifest };
        const idx = vac.map.getOrPutSlot(vac.key)[0];
        vac.map.slots.room[idx] = [vac.key, value];
        if (vac.map.slots.room[idx] === null) unreachable();
        if (isExpired !== null) {
          aim<boolean>(isExpired, true);
          const x = vac.map.slots.room[idx]![1] as PackageManifestMapValue;
          if (x.kind !== ValueKind.Expired) unreachable();
          return x.value;
        }
        return null;
      }
    }
    const value: PackageManifestMapValue = { kind: ValueKind.NotFound };
    const idx = vac.map.getOrPutSlot(vac.key)[0];
    vac.map.slots.room[idx] = [vac.key, value];
    if (vac.map.slots.room[idx] === null) unreachable();
    return null;
  }
}

export const enum ValueKind {
  Expired,
  Manifest,
  NotFound,
}
export type PackageManifestMapValue =
  | { readonly kind: ValueKind.Expired; readonly value: Pinned<PackageManifest> }
  | { readonly kind: ValueKind.Manifest; readonly value: Pinned<PackageManifest> }
  | { readonly kind: ValueKind.NotFound };

/**
 * By-value snapshot of the `PackageManager` fields the disk-fallback path of
 * `PackageManifestMap.byNameHashAllowExpired` reads.
 *
 * Every
 * caller is `pm.manifests.by_name…(pm, …)`, so accepting `&mut PackageManager`
 * (or `&mut *raw`) would alias the `&mut self` receiver — Stacked-Borrows UB
 * regardless of which fields the body touches. Capturing the four scalars by
 * value lets callers split `&mut pm.manifests` from `&pm.lockfile` /
 * `&pm.options` with safe disjoint-field borrows and keeps this map free of a
 * `PackageManager` dependency.
 *
 * Construct via `PackageManager.manifestDiskCacheCtx`.
 */
export class DiskCacheCtx implements Value {
  constructor(
    readonly enableManifestCache: boolean,
    readonly enableManifestCacheControl: boolean,
    /**
     * `pm.getCacheDirectory()` — pre-opened so the lookup never needs `&mut
     * PackageManager`. `None` iff `enable_manifest_cache` is false (the only
     * branch that reads it is gated on that flag).
     */
    readonly cacheDirectory: Fd | null,
    readonly timestampForManifestCacheControl: u32,
    /**
     * `--prefer-offline` / `--offline`: a cached manifest counts as fresh regardless of
     * its age (stored as `Value.Manifest`), so resolution can use it without a
     * revalidation request. It is still stored as `Value.Expired` when the caller needs
     * the extended manifest and the cached one lacks it — age is waived, content is not.
     */
    readonly acceptExpired: boolean,
  ) {}
}

export function valueManifest(self: PackageManifestMapValue): Pinned<PackageManifest> {
  "use inline";
  if (self.kind === ValueKind.Manifest) return self.value;
  unreachable();
}
