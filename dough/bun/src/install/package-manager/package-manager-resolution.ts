"use on demand";
"use among threads";
import { type Bytes, isSame, isText } from "../../../rust/bytes.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { letters, u64 } from "dough";
import {
  escapeControlCharsFmt,
  escapeControlCharsFmt_RedactedBStr,
  escapeControlCharsFmt_RedactedSemverStringFormatter2,
  forTerminal,
  quote,
  redactedFmt,
} from "../../bun-core/fmt.ts";
import { Destination, errGeneric, printTintedTo, printTo } from "../../bun-core/output.ts";
import { DependencyVersionValueKind, behaviorIsEnabled, behaviorIsOptional, behaviorIsPeer } from "../../install-types/resolver-hooks.ts";
import {
  multiArrayListItemsDependencies,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutions,
} from "../lockfile/package.ts";
import { type Scope, findVersionResultUnwrap } from "../npm.ts";
import { crash, logMut } from "../package-manager.ts";
import { rootPackageJsonPath } from "./add-remove-with-filter.ts";
import { LogLevel } from "./package-manager-options.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import { GetJSONOptions, GetResultKind } from "./workspace-package-jsoncache.ts";
import { type ResolutionType, TAG_Npm } from "../resolution.ts";
import { flush } from "../../model/core/output.ts";
import { stringFmt, stringIsEmpty, stringSlice } from "../../semver/index.ts";
import type { VersionFormatterU64 } from "../../semver/version.ts";

export function formatLaterVersionInCache(
  self: PackageManager,
  packageName: Bytes,
  nameHash: u64,
  resolution: Pinned<ResolutionType<u64>>,
): Pinned<VersionFormatterU64> | null {
  if (resolution.tag === TAG_Npm) {
    const npmVersion = resolution.npm().version;
    if (npmVersion.tag.hasPre()) return null;
    const manifest = self.manifests.byNameHashInMemory(packageName, nameHash);
    if (manifest === null) return null;
    const latestVersion = findVersionResultUnwrap(
      manifest.findByDistTagWithFilter(letters("latest"), self.options.minimumReleaseAgeMs, self.options.minimumReleaseAgeExcludes),
    );
    if (latestVersion !== null) {
      if (latestVersion.version.order(npmVersion, manifest.stringBuf, self.lockfile.buffers.stringBytes.bytes()) !== 1) return null;
      return latestVersion.version.fmt(manifest.stringBuf);
    }
    // TODO:
    return null;
  }
  return null;
}

export function scopeForPackageName(self: PackageManager, name: Bytes): Pinned<Scope> {
  return self.options.scopeForPackageName(name);
}

export function assignResolution(self: PackageManager, dependencyId: u32, packageId: u32): void {
  self.lockfile.takeRefreshing(dependencyId);
  const buffers = self.lockfile.buffers;
  buffers.resolutions.room[dependencyId] = packageId;
  const stringBuf = buffers.stringBytes.bytes();
  const dep = buffers.dependencies.room[dependencyId];
  if (stringIsEmpty(dep.name) || isSame(stringSlice(dep.name, stringBuf), stringSlice(dep.version.literal, stringBuf))) {
    dep.name = multiArrayListItemsName(self.lockfile.packages)[packageId];
    dep.nameHash = multiArrayListItemsNameHash(self.lockfile.packages)[packageId];
  }
}

export function assignRootResolution(self: PackageManager, dependencyId: u32, packageId: u32): void {
  const buffers = self.lockfile.buffers;
  buffers.resolutions.room[dependencyId] = packageId;
  const stringBuf = buffers.stringBytes.bytes();
  const dep = buffers.dependencies.room[dependencyId];
  if (stringIsEmpty(dep.name) || isSame(stringSlice(dep.name, stringBuf), stringSlice(dep.version.literal, stringBuf))) {
    dep.name = multiArrayListItemsName(self.lockfile.packages)[packageId];
    dep.nameHash = multiArrayListItemsNameHash(self.lockfile.packages)[packageId];
  }
}

export function verifyResolutions(self: PackageManager, logLevel: LogLevel): void {
  const lockfile = self.lockfile;
  const resolutionsLists = multiArrayListItemsResolutions(lockfile.packages);
  const dependencyLists = multiArrayListItemsDependencies(lockfile.packages);
  const pkgResolutions = multiArrayListItemsResolution(lockfile.packages);
  const dependenciesBuffer = lockfile.buffers.dependencies.all();
  const resolutionsBuffer = lockfile.buffers.resolutions.all();
  const end = lockfile.packages.len >>> 0;
  let anyFailed: boolean = false;
  // Read for the first `catalog:` row without an entry.
  let rootHasWorkspaces: boolean | null = null;
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const count = Math.min(resolutionsLists.length, dependencyLists.length);
  for (let parentId = 0; parentId < count; parentId++) {
    const resolutionList = resolutionsLists[parentId];
    const dependencyList = dependencyLists[parentId];
    const resSlice = resolutionList.get<u32>(resolutionsBuffer);
    const depSlice = dependencyList.get(dependenciesBuffer);
    const count2 = Math.min(resSlice.length, depSlice.length);
    for (let i = 0; i < count2; i++) {
      const packageId = resSlice[i];
      const failedDep = depSlice[i];
      if (packageId < end) continue;
      // Unmet peers only warn (`warnUnmetPeerDependency`).
      if (behaviorIsPeer(failedDep.behavior)) continue;
      const features = self.options.dependencyFeatures(pkgResolutions[parentId].tag);
      // even if optional dependencies are enabled, it's still allowed to fail
      if (behaviorIsOptional(failedDep.behavior) || !behaviorIsEnabled(failedDep.behavior, features)) continue;
      if (logLevel !== LogLevel.Silent) {
        if (!anyFailed) flush();
        // A row whose entry exists failed on the entry's version, not on the catalog.
        const x = failedDep.version.value;
        const missingFrom =
          x.kind === DependencyVersionValueKind.Catalog
            ? lockfile.catalogs.getRef(stringBuf, x.value, failedDep.name) === null
              ? x.value
              : null
            : null;
        if (missingFrom !== null && rootHasWorkspaces === null) {
          const log = logMut(self);
          const entry = self.workspacePackageJsonCache.getWithPath(log, rootPackageJsonPath(), GetJSONOptions.default());
          rootHasWorkspaces = entry.kind !== GetResultKind.Entry || entry.value.root.get(letters("workspaces")) !== null;
        }
        if (missingFrom !== null && rootHasWorkspaces === true) {
          // `bun add --catalog` refuses the name of the root and of a workspace.
          const canAdd =
            failedDep.nameHash !== multiArrayListItemsNameHash(lockfile.packages)[0] &&
            !lockfile.workspacePaths.containsU64(failedDep.nameHash);
          const name = stringSlice(failedDep.name, stringBuf);
          const literal = forTerminal(stringFmt(failedDep.version.literal, stringBuf));
          const catalogName = stringSlice(missingFrom, stringBuf);
          const isDefault = catalogName.length === 0 || isText(catalogName, "default");
          const catalogExists = isDefault || lockfile.catalogs.groups.getKeys().some(x => isSame(stringSlice(x, stringBuf), catalogName));
          if (!catalogExists) {
            errGeneric('<b>{}@{}<r>: there is no catalog named "{}" in the root package.json', [
              asUtf8(name),
              formatted(f => escapeControlCharsFmt(literal, f, redactedFmt)),
              formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal(catalogName), f)),
            ]);
          } else if (isDefault) {
            errGeneric("<b>{}@{}<r> not in catalog", [
              asUtf8(name),
              formatted(f => escapeControlCharsFmt_RedactedSemverStringFormatter2(literal, f)),
            ]);
            if (canAdd) {
              printTo(Destination.Stderr, `  bun add --catalog ${asUtf8(name)}\n`);
            }
          } else {
            errGeneric('<b>{}@{}<r> not in catalog "{}"', [
              asUtf8(name),
              formatted(f => escapeControlCharsFmt(literal, f, redactedFmt)),
              asUtf8(catalogName),
            ]);
            if (canAdd) {
              printTo(Destination.Stderr, `  bun add --catalog=${asUtf8(catalogName)} ${asUtf8(name)}\n`);
            }
          }
        } else {
          if (
            stringIsEmpty(failedDep.name) ||
            isSame(stringSlice(failedDep.name, stringBuf), stringSlice(failedDep.version.literal, stringBuf))
          ) {
            errGeneric("<b>{}<r><d> failed to resolve<r>", [
              formatted(f =>
                escapeControlCharsFmt_RedactedSemverStringFormatter2(forTerminal(stringFmt(failedDep.version.literal, stringBuf)), f),
              ),
            ]);
          } else {
            errGeneric("<b>{}<r><d>@<b>{}<r><d> failed to resolve<r>", [
              formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal(stringSlice(failedDep.name, stringBuf)), f)),
              formatted(f =>
                escapeControlCharsFmt_RedactedSemverStringFormatter2(forTerminal(stringFmt(failedDep.version.literal, stringBuf)), f),
              ),
            ]);
          }
        }
      }
      // track this so we can log each failure instead of just the first
      anyFailed = true;
    }
  }
  if (anyFailed) {
    if (rootHasWorkspaces === false) {
      const p = quote(rootPackageJsonPath());
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.blue}note${c.r}${c.d}:${c.r} catalogs require a "workspaces" field in the root package.json. ${displayed(p)} was used as root and has none\n`,
      );
    }
    crash(self);
  }
}
