"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { caught, unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { u64 } from "dough";
import type { Log } from "../../../ast/index.ts";
import type { Loader } from "../../../ast/loader.ts";
import { ThrownJsError } from "../../../bun-core/global.ts";
import { type BundleV2, CacheKind, type DevServerInput, type DevServerOutput, type Graph } from "../../../bundler/bundle-v2.ts";
import { type BundlerErrorError, ThrownBundlerErrorError } from "../../../bundler/error.ts";
import { DevServerHandle, DevServerHandleKind } from "../../../bundler/index.ts";
import { type StringArrayHashMap, type StringHashMap, stringHashMapUnitDefault_Default } from "../../../collections/array-hash-map.ts";
import type { OfBytes3 } from "../../../common/manuals.ts";
import type { Path } from "../../../paths/index.ts";
import { isFileCached, putOrOverwriteAsset } from "./bundle.ts";
import { trackResolutionFailure } from "./directory-watch-store.ts";
import { getLogForResolutionFailures, handleParseTaskFailure } from "./failures.ts";
import { finalizeBundle } from "./finalize.ts";
import { FileKind } from "./index.ts";
import type { DevServer } from "./render.ts";
import { ThrownRuntimeErrorError, errorFromBundlerErrorError, errorFromJsError, errorFrom_245 } from "../../error.ts";
import { dropBlobAny } from "../../members.ts";
import { anyFromOwnedSlice } from "../../webcore/blob.ts";

/**
 * Construct the erased handle the bundler stores in
 * `Transpiler.options.devServer` / `BundleV2.devServer`.
 */
export function bundlerHandle(self: DevServer): DevServerHandle {
  return DevServerHandle.of(self);
}

export const DEV_SERVER_KIND: DevServerHandleKind = DevServerHandleKind.Bake;

export function bunDispatchDevServerHandleBakeAssetHash(this_: DevServer | null, absPath: Bytes): u64 | null {
  return this_!.graphs.assets.getHash(absPath);
}

export function bunDispatchDevServerHandleBakeBarrelNeededExports(
  this_: DevServer | null,
): Pinned<StringArrayHashMap<Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>>>> | null {
  return this_!.barrelNeededExports;
}

export function bunDispatchDevServerHandleBakeCurrentBundleStartData(this_: DevServer | null): Pinned<DevServerInput> | null {
  "use inline";
  const currentBundle = this_!.currentBundle;
  return currentBundle !== null ? currentBundle.startData : null;
}

export function bunDispatchDevServerHandleBakeFinalizeBundle(this_: DevServer | null, bv: BundleV2 | null, result: DevServerOutput): void {
  "use inline";
  try {
    finalizeBundle(this_!, bv!, result);
  } catch (e) {
    if (!(e instanceof ThrownJsError)) throw e;
    throw new ThrownBundlerErrorError(errorFrom_245(errorFromJsError(e.error)));
  }
}

export function bunDispatchDevServerHandleBakeHandleParseTaskFailure(
  this_: DevServer | null,
  err: BundlerErrorError,
  graph: Graph,
  absPath: Bytes,
  log: Log | null,
  bv: BundleV2 | null,
): void {
  handleParseTaskFailure(this_!, errorFromBundlerErrorError(err), graph, absPath, log!, bv!);
}

export function bunDispatchDevServerHandleBakeIsFileCached(this_: DevServer | null, absPath: Bytes, side: Graph): CacheKind | null {
  const fileCached = isFileCached(this_!, absPath, side);
  if (fileCached !== null) {
    switch (fileCached) {
      case FileKind.Unknown:
        return CacheKind.Unknown;
      case FileKind.Js:
        return CacheKind.Js;
      case FileKind.Asset:
        return CacheKind.Asset;
      default:
        return CacheKind.Css;
    }
  } else {
    return null;
  }
}

export function bunDispatchDevServerHandleBakeLogForResolutionFailures(this_: DevServer | null, absPath: Bytes, graph: Graph): Log | null {
  const log = caught(() => getLogForResolutionFailures(this_!, absPath, graph), ThrownRuntimeErrorError);
  if (!(log instanceof ThrownRuntimeErrorError)) return log;
  unreachable();
}

export function bunDispatchDevServerHandleBakePutOrOverwriteAsset(
  this_: DevServer | null,
  path: Pinned<Path>,
  contents: Bytes,
  contentHash: u64,
): void {
  const blob = anyFromOwnedSlice(Buf.of(contents));
  let blobLives = true;
  try {
    try {
      blobLives = false;
      putOrOverwriteAsset(this_!, path, blob, contentHash);
    } catch (e) {
      if (!(e instanceof ThrownRuntimeErrorError)) throw e;
      throw new ThrownBundlerErrorError(errorFrom_245(e.error));
    }
    return;
  } finally {
    if (blobLives) dropBlobAny(blob);
  }
}

export function bunDispatchDevServerHandleBakeRegisterBarrelExport(this_: DevServer | null, barrelPath: Bytes, alias: Bytes): void {
  "use inline";
  const gop = pinned(this_!.barrelNeededExports.getOrPut(barrelPath, stringHashMapUnitDefault_Default));
  gop.valuePtr.getOrPutTrue(alias);
}

export function bunDispatchDevServerHandleBakeRegisterBarrelWithDeferrals(this_: DevServer | null, path: Bytes): void {
  pinned(this_!.barrelFilesWithDeferrals.getOrPutTrue(path));
}

export function bunDispatchDevServerHandleBakeTrackResolutionFailure(
  this_: DevServer | null,
  importSource: Bytes,
  specifier: Bytes,
  renderer: Graph,
  loader: Loader,
): void {
  trackResolutionFailure(this_!, importSource, specifier, renderer, loader);
}
