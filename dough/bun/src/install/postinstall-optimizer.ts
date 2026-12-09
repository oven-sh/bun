"use on demand";
"use among threads";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { pinned } from "../../rust/vec.ts";
import { letters, u64 } from "dough";
import type { EString } from "../ast/e.ts";
import { type ArrayIterator, DataKind, type Expr, arrayIteratorNext } from "../ast/expr.ts";
import { storeRefAsPtr } from "../ast/nodes.ts";
import { BUN_FEATURE_FLAG_DISABLE_IGNORE_SCRIPTS, BUN_FEATURE_FLAG_DISABLE_NATIVE_DEPENDENCY_LINKER } from "../bun-core/env-var.ts";
import { ArrayHashMap } from "../collections/array-hash-map.ts";
import { ArrayIdentityContextU64 } from "../collections/identity-context.ts";
import { ownEql2, ownHash3 } from "../common/traits.ts";
import {
  ARCHITECTURE_ALL,
  type Architecture,
  type Libc,
  OPERATING_SYSTEM_ALL,
  type OperatingSystem,
  architectureIsMatch,
  libcIsMatch,
  operatingSystemIsMatch,
} from "../install-types/resolver-hooks.ts";
import type { Meta } from "./lockfile/package/meta.ts";
import { LazyLock } from "../model/std/sync/lazy-lock.ts";
import { builderStringHash } from "../semver/index.ts";
import { type VersionType, versionTypeParseUtf8 } from "../semver/version.ts";

export const enum PostinstallOptimizer {
  NativeBinlink,
  Ignore,
}

const DEFAULT_NATIVE_BINLINKS_NAME_HASHES: Pinned<LazyLock<[u64, u64], [u64, u64] | null, [u64, u64]>> = new LazyLock<
  [u64, u64],
  [u64, u64] | null,
  [u64, u64]
>(null, () => [builderStringHash(letters("esbuild")), builderStringHash(letters("@anthropic-ai/claude-code"))]);

class DefaultIgnore implements Value {
  constructor(
    readonly nameHash: u64,
    readonly minimumVersion: VersionType<u64>,
  ) {}
}

const DEFAULT_IGNORE: Pinned<LazyLock<[DefaultIgnore], [DefaultIgnore] | null, [DefaultIgnore]>> = new LazyLock<
  [DefaultIgnore],
  [DefaultIgnore] | null,
  [DefaultIgnore]
>(null, () => [new DefaultIgnore(builderStringHash(letters("sharp")), pinned(versionTypeParseUtf8(letters("0.33.0"))).version.min())]);

function postinstallOptimizerFromStringArrayGroup(list: Pinned<List>, expr: Expr, value: PostinstallOptimizer): boolean {
  // `asArray` returns `null` for `[]`, but an empty list still replaces the built-in list.
  const array = expr.asArray();
  if (array === null) return expr.isArray();
  let array2 = array;
  for (;;) {
    const ref = new Ref<ArrayIterator>(array2);
    const entry = arrayIteratorNext(ref);
    array2 = ref.value;
    if (entry === null) break;
    const data = entry.data;
    if (data.kind !== DataKind.EString) continue;
    const str = storeRefAsPtr<Pinned<EString>>(data.value)!.slice8();
    if (str.length === 0) continue;
    list.dynamic.put(builderStringHash(str), value, ownHash3, ownEql2);
  }
  return true;
}

export function postinstallOptimizerFromPackageJson(list: Pinned<List>, expr: Expr): void {
  const nativeDepsExpr = expr.get(letters("nativeDependencies"));
  if (nativeDepsExpr !== null)
    list.disableDefaultNativeBinlinks = postinstallOptimizerFromStringArrayGroup(list, nativeDepsExpr, PostinstallOptimizer.NativeBinlink);
  const ignoredScriptsExpr = expr.get(letters("ignoreScripts"));
  if (ignoredScriptsExpr !== null)
    list.disableDefaultIgnore = postinstallOptimizerFromStringArrayGroup(list, ignoredScriptsExpr, PostinstallOptimizer.Ignore);
}

export function postinstallOptimizerGetNativeBinlinkReplacementPackageId(
  resolutions: Lasting<u32[]>,
  metas: Lasting<Pinned<Meta>[]>,
  targetCpu: Architecture,
  targetOs: OperatingSystem,
  targetLibc: Libc,
): u32 | null {
  // Loop through the list of optional dependencies with platform-specific constraints
  // Find a matching target-specific dependency.
  // Unlike `Libc.for_dependency`, libc is checked for every kind of dependency.
  for (const resolution of resolutions) {
    if (resolution >= metas.length) continue;
    const meta = metas[resolution];
    if (meta.arch === ARCHITECTURE_ALL || meta.os === OPERATING_SYSTEM_ALL) continue;
    if (architectureIsMatch(meta.arch, targetCpu) && operatingSystemIsMatch(meta.os, targetOs) && libcIsMatch(meta.libc, targetLibc))
      return resolution;
  }
  return null;
}

export class List implements Value {
  constructor(
    readonly dynamic: Inline<Pinned<ArrayHashMap<u64, PostinstallOptimizer, ArrayIdentityContextU64>>>,
    public disableDefaultNativeBinlinks: boolean,
    public disableDefaultIgnore: boolean,
  ) {}

  become(this: Pinned<List>, other: List): void {
    this.dynamic.become(other.dynamic);
    this.disableDefaultNativeBinlinks = other.disableDefaultNativeBinlinks;
    this.disableDefaultIgnore = other.disableDefaultIgnore;
  }

  static default(): List {
    "use inline";
    return new List(
      ArrayHashMap.default2<u64, PostinstallOptimizer, ArrayIdentityContextU64, typeof ArrayIdentityContextU64>(ArrayIdentityContextU64),
      false,
      false,
    );
  }

  /**
   * Whether the installer links the bins of the package `name` into its platform package, in a
   * project whose package.json is `root`.
   */
  static isNativeDependency(root: Expr, name: Bytes): boolean {
    const list = pinned(List.default());
    postinstallOptimizerFromPackageJson(list, root);
    return list.get(new PkgInfo(builderStringHash(name), null, NOTHING)) === PostinstallOptimizer.NativeBinlink;
  }

  isNativeBinlinkEnabled(this: Pinned<List>): boolean {
    "use inline";
    if (this.dynamic.len() === 0 && this.disableDefaultNativeBinlinks) return true;
    // The feature flag defaults to false; `envVar` returns `Option<bool>`,
    // so unwrap_or(false) preserves the default.
    return !(BUN_FEATURE_FLAG_DISABLE_NATIVE_DEPENDENCY_LINKER.get() ?? false);
  }

  shouldIgnoreLifecycleScripts(
    this: Pinned<List>,
    pkgInfo: Pinned<PkgInfo>,
    resolutions: Lasting<u32[]>,
    metas: Lasting<Pinned<Meta>[]>,
    targetCpu: Architecture,
    targetOs: OperatingSystem,
    targetLibc: Libc,
  ): boolean {
    // The feature flag defaults to false; see note on the binlinker flag above.
    if (BUN_FEATURE_FLAG_DISABLE_IGNORE_SCRIPTS.get() ?? false) return false;
    const mode = this.get(pkgInfo);
    if (mode === null) return false;
    // Not a plain name-hash lookup: package versions without a
    // platform optionalDependency (e.g. old esbuild) must still run
    // their postinstall. See test/integration/esbuild/esbuild.test.ts.
    //
    // Tree position doesn't matter here; the `.bin` linker redirects
    // nested copies to the platform package as well (see
    // `findNativeBinlinkTargetTree`).
    if (mode === PostinstallOptimizer.NativeBinlink)
      return postinstallOptimizerGetNativeBinlinkReplacementPackageId(resolutions, metas, targetCpu, targetOs, targetLibc) !== null;
    return true;
  }

  static fromDefault(pkgInfo: Pinned<PkgInfo>): PostinstallOptimizer | null {
    const parts = DEFAULT_NATIVE_BINLINKS_NAME_HASHES.deref_2();
    for (const hash of [parts[0], parts[1]] as const) if (hash === pkgInfo.nameHash) return PostinstallOptimizer.NativeBinlink;
    const parts2 = DEFAULT_IGNORE.deref_2();
    const defaultIgnores: Lasting<DefaultIgnore[]> = [parts2[0]];
    for (const default_ of defaultIgnores) {
      if (default_.nameHash === pkgInfo.nameHash) {
        // Only a registry package has a version here. A git fork or a workspace with the
        // same name still has to run its own install scripts.
        const version = pkgInfo.version;
        if (version === null) return null;
        if (version.order(default_.minimumVersion, pkgInfo.versionBuf, NOTHING) === -1) return null;
        return PostinstallOptimizer.Ignore;
      }
    }
    // minimum version doesn't need a string_buf because
    // it doesn't use pre/build tags
    return null;
  }

  get(this: Pinned<List>, pkgInfo: Pinned<PkgInfo>): PostinstallOptimizer | null {
    const optimize = this.dynamic.get_2(pkgInfo.nameHash, ownHash3, ownEql2);
    if (optimize !== null) return optimize;
    const default_ = List.fromDefault(pkgInfo);
    if (default_ === null) return null;
    if (default_ === PostinstallOptimizer.NativeBinlink) {
      if (!this.disableDefaultNativeBinlinks) return PostinstallOptimizer.NativeBinlink;
    } else if (!this.disableDefaultIgnore) {
      return PostinstallOptimizer.Ignore;
    }
    return null;
  }
}

export class PkgInfo implements Value {
  constructor(
    public nameHash: u64,
    readonly version: VersionType<u64> | null,
    readonly versionBuf: Bytes,
  ) {}
}
