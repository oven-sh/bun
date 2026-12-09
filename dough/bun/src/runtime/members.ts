"use on demand";
import { dropDisk, dropPathLike, dropWebcoreTypesBlob } from "../common/members.ts";
import { type BuildOwner, BuildOwnerKind } from "./api/js-bundle-completion-task.ts";
import type { SplitBundlerOptions } from "./bake/config/bundler.ts";
import type { DiskWithBuiltinModules } from "./code-resolver-testing.ts";
import type { Mkdir } from "./node/node-fs.ts";
import { OfHtmlBundleRoute } from "./server/htmlbundle.ts";
import type { PendingRequestRefPtrHtmlBundleRoute } from "./server/pending-request.ts";
import { AnyKind, type BlobAny } from "./webcore/blob.ts";

export function dropBlobAny(any2: BlobAny): void {
  if (any2.kind === AnyKind.Blob) dropWebcoreTypesBlob(any2.value);
}

export function dropBuildOwner(buildOwner: BuildOwner): void {
  if (buildOwner.kind === BuildOwnerKind.Promise) {
    const plugins = buildOwner.plugins;
    if (plugins !== null) plugins.drop();
  }
  if (buildOwner.kind === BuildOwnerKind.Route) dropPendingRequestRefPtrHtmlBundleRoute(buildOwner.route);
}

export function dropDiskWithBuiltinModules(diskWithBuiltinModules: DiskWithBuiltinModules): void {
  dropDisk(diskWithBuiltinModules.disk);
}

export function dropMkdir(mkdir: Mkdir): void {
  dropPathLike(mkdir.path);
}

export function dropPendingRequestRefPtrHtmlBundleRoute(pendingRequest: Pinned<PendingRequestRefPtrHtmlBundleRoute>): void {
  pendingRequest.dropSelf();
  pendingRequest.value.drop(OfHtmlBundleRoute);
}

export function dropSplitBundlerOptions(splitBundlerOptions: Pinned<SplitBundlerOptions>): void {
  const plugin = splitBundlerOptions.plugin;
  if (plugin !== null) plugin.drop();
}
