"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, kept } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { displayed, formatted } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Vec, filled, pinned, vecOf } from "../../../../rust/vec.ts";
import { u64 } from "dough";
import { ThrownErrorError } from "../../../bun-core/error.ts";
import { PathSep, escapeControlCharsFmt, escapeControlCharsFmt_BStr, forTerminal, redactedFmt } from "../../../bun-core/fmt.ts";
import { FD_INVALID, OfBridgeVecU8AsWrite_2, WriteWriteFmt, WriteWriteStr, writeFmt_IoWriterCellU8s } from "../../../bun-core/util.ts";
import { DynamicBitSet } from "../../../collections/bit-set.ts";
import { type AutoHashContext, HashMap, OfAutoHashContext22 } from "../../../collections/zig-hash-map.ts";
import {
  type Dependency,
  DependencyVersionValueKind,
  INVALID_PACKAGE_ID,
  behaviorIsPeer,
  behaviorIsWorkspace,
  libcForDependency,
} from "../../../install-types/resolver-hooks.ts";
import { NamesIterator, Tag } from "../../bin.ts";
import { ThrownInstallErrorError, errorFromErrorError } from "../../error.ts";
import type { Printer } from "../../lockfile.ts";
import {
  multiArrayListItemsBin,
  multiArrayListItemsMeta,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutions,
} from "../package.ts";
import type { Meta } from "../package/meta.ts";
import { Options, packages as lockfileReachablePackages } from "../reachable.ts";
import { PackageUpdateInfo, Subcommand, type TrackInstalledBin, TrackInstalledBinKind } from "../../package-manager.ts";
import { type LogLevel, logLevelIsVerbose } from "../../package-manager/package-manager-options.ts";
import { formatLaterVersionInCache } from "../../package-manager/package-manager-resolution.ts";
import type { PackageManager } from "../../package-manager/process-dependency-list.ts";
import { type ResolutionFormatterU64, type ResolutionType, TAG_Npm } from "../../resolution.ts";
import type { Writer } from "../../../model/core/util/io.ts";
import { pathBufferPoolGet } from "../../../paths/path-buffer-pool.ts";
import { stringSlice } from "../../../semver/index.ts";
import type { VersionType } from "../../../semver/version.ts";

function printInstalledWorkspaceSection(
  this_: Printer,
  manager: PackageManager,
  writer: Gc<Ref<Pinned<Writer>>>,
  workspacePackageId: u32,
  installed: Pinned<DynamicBitSet>,
  printedNewInstall: Ref<boolean>,
  idMap: Lasting<u32[]> | null,
  updateOwners: Lasting<u32[]>,
  soleSection: boolean,
  enableAnsiColors: boolean,
  printSectionHeader: boolean,
): true | ThrownInstallErrorError {
  const lockfile = this_.lockfile;
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const packages = lockfile.packages;
  const resolutions = lockfile.buffers.resolutions.all();
  const dependencies = lockfile.buffers.dependencies.all();
  const workspaceRes = multiArrayListItemsResolution(packages)[workspacePackageId];
  const names = multiArrayListItemsName(packages);
  const pkgMetas = multiArrayListItemsMeta(packages);
  const resolutionsList = multiArrayListItemsResolutions(packages);
  let printedSectionHeader: boolean = false;
  let printedUpdate: boolean = false;
  // It's possible to have duplicate dependencies with the same version and resolution.
  // While both are technically installed, only one was chosen and should be printed.
  const depDedupe = pinned(HashMap.new<u64, true, typeof OfAutoHashContext22>(OfAutoHashContext22));
  // `updatingPackages` holds one original per name, so a name declared by several owners (or groups) is one row.
  const updateDedupe = pinned(HashMap.new<u64, true, typeof OfAutoHashContext22>(OfAutoHashContext22));
  const idMap2 = idMap;
  // find the updated packages
  for (const owner of updateOwners) {
    const from = resolutionsList[owner].off;
    const end = resolutionsList[owner].end();
    for (let depId = from; depId < end; depId++) {
      const idMap = owner === workspacePackageId ? (idMap2 !== null ? idMap2 : null) : null;
      const updateInfo = shouldPrintPackageInstall(this_, manager, depId, installed, idMap, pkgMetas);
      if (!(
        updateInfo.kind === ShouldPrintPackageInstallResultKind.Yes ||
        updateInfo.kind === ShouldPrintPackageInstallResultKind.No ||
        updateInfo.kind === ShouldPrintPackageInstallResultKind.Return
      )) {
        const updateInfo2 = updateInfo.value;
        if (updateDedupe.getOrPutTrue(dependencies[depId].nameHash).foundExisting) continue;
        printedNewInstall.value = true;
        printedUpdate = true;
        if (printSectionHeader && !printedSectionHeader) {
          printedSectionHeader = true;
          try {
            if (enableAnsiColors) {
              writeFmt_IoWriterCellU8s(
                writer,
                `\u001b[0m\n\u001b[36m${asUtf8(stringSlice(names[workspacePackageId], stringBuf))}\u001b[0m\u001b[2m:\u001b[0m\n`,
              );
            } else {
              writeFmt_IoWriterCellU8s(writer, `\n${asUtf8(stringSlice(names[workspacePackageId], stringBuf))}:\n`);
            }
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            return new ThrownInstallErrorError(errorFromErrorError(e.error));
          }
        }
        const result = printUpdatedPackage(this_, manager, updateInfo2, writer, enableAnsiColors);
        if (result instanceof ThrownInstallErrorError) return result;
      }
    }
  }
  if (!printSectionHeader) {
    if (soleSection) {
      const result = printCatalogEntryUpdates(this_, manager, installed, pkgMetas, updateDedupe, writer, enableAnsiColors);
      if (result instanceof ThrownInstallErrorError) return result;
      if (result) {
        printedNewInstall.value = true;
        printedUpdate = true;
      }
    }
    const result = printTransitiveUpdates(this_, manager, updateOwners, installed, writer, enableAnsiColors);
    if (result instanceof ThrownInstallErrorError) return result;
    if (result) {
      printedNewInstall.value = true;
      printedUpdate = true;
    }
    if (manager.subcommand === Subcommand.Update && manager.keptPatchedText.length !== 0) {
      try {
        writer.value.writeAll(manager.keptPatchedText.bytes());
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      manager.keptPatchedText.length = 0;
      printedNewInstall.value = true;
      printedUpdate = true;
    }
  }
  const from = resolutionsList[workspacePackageId].off;
  const end = resolutionsList[workspacePackageId].end();
  for (let depId = from; depId < end; depId++) {
    switch (shouldPrintPackageInstall(this_, manager, depId, installed, idMap2 !== null ? idMap2 : null, pkgMetas).kind) {
      case ShouldPrintPackageInstallResultKind.Return:
        return true;
      case ShouldPrintPackageInstallResultKind.Yes:
        break;
      case ShouldPrintPackageInstallResultKind.No:
      case ShouldPrintPackageInstallResultKind.Update:
        continue;
    }
    const dep = dependencies[depId];
    const packageId = resolutions[depId];
    if (depDedupe.getOrPutTrue(dep.nameHash).foundExisting) continue;
    printedNewInstall.value = true;
    if (printSectionHeader && !printedSectionHeader) {
      printedSectionHeader = true;
      try {
        if (enableAnsiColors) {
          writeFmt_IoWriterCellU8s(
            writer,
            `\u001b[0m\n\u001b[36m${asUtf8(stringSlice(names[workspacePackageId], stringBuf))}\u001b[0m\u001b[2m:\u001b[0m\n`,
          );
        } else {
          writeFmt_IoWriterCellU8s(writer, `\n${asUtf8(stringSlice(names[workspacePackageId], stringBuf))}:\n`);
        }
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    if (printedUpdate) {
      printedUpdate = false;
      try {
        WriteWriteStr(writer, "\n");
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    const result = printInstalledPackage(this_, manager, dep, packageId, writer, enableAnsiColors);
    if (result instanceof ThrownInstallErrorError) return result;
  }
  return true;
}

class PackageUpdatePrintInfo implements Value {
  constructor(
    readonly version: VersionType<u64>,
    readonly resolution: Inline<Pinned<ResolutionType<u64>>>,
    readonly dependencyId: u32,
    readonly packageId: u32,
  ) {}
}

const enum ShouldPrintPackageInstallResultKind {
  Yes,
  No,
  Return,
  Update,
}
type ShouldPrintPackageInstallResult =
  | { readonly kind: ShouldPrintPackageInstallResultKind.Yes }
  | { readonly kind: ShouldPrintPackageInstallResultKind.No }
  | { readonly kind: ShouldPrintPackageInstallResultKind.Return }
  | { readonly kind: ShouldPrintPackageInstallResultKind.Update; readonly value: Pinned<PackageUpdatePrintInfo> };

function shouldPrintPackageInstall(
  this_: Printer,
  manager: PackageManager,
  depId: u32,
  installed: Pinned<DynamicBitSet>,
  idMap: Lasting<u32[]> | null,
  pkgMetas: Lasting<Pinned<Meta>[]>,
): ShouldPrintPackageInstallResult {
  const dependencies = this_.lockfile.buffers.dependencies.all();
  const resolutions = this_.lockfile.buffers.resolutions.all();
  const dependency = dependencies[depId];
  const packageId = resolutions[depId];
  if (behaviorIsWorkspace(dependency.behavior) || packageId >= this_.lockfile.packages.len) {
    return { kind: ShouldPrintPackageInstallResultKind.No };
  }
  if (idMap !== null) {
    const isUpdate = manager.subcommand === Subcommand.Update;
    const all = this_.updates;
    const count = Math.min(all.length, idMap.length);
    for (let i = 0; i < count; i++) {
      const update = all[i];
      if (update.failed) return { kind: ShouldPrintPackageInstallResultKind.Return };
      if (!isUpdate && update.matches(dependency, this_.lockfile.buffers.stringBytes.bytes())) {
        if (idMap[i] === INVALID_PACKAGE_ID) idMap[i] = depId;
        return { kind: ShouldPrintPackageInstallResultKind.No };
      }
    }
  }
  // `bun update` reports a row that moved onto a package that was already on disk, so its update check runs before the installed check.
  const isInstalled = installed.isSet(packageId);
  if (!isInstalled && manager.subcommand !== Subcommand.Update) return { kind: ShouldPrintPackageInstallResultKind.No };
  // It's possible this package was installed but the dependency is disabled.
  // Have "zod@1.0.0" in dependencies and `zod2@npm:zod@1.0.0` in devDependencies
  // and install with --omit=dev.
  if (
    this_.lockfile.isResolvedDependencyDisabled(
      depId,
      this_.options.localPackageFeatures,
      pkgMetas[packageId],
      this_.options.cpu,
      this_.options.os,
      this_.options.libc,
    )
  ) {
    return { kind: ShouldPrintPackageInstallResultKind.No };
  }
  const resolution = pinned(multiArrayListItemsResolution(this_.lockfile.packages)[packageId].copy());
  if (resolution.tag === TAG_Npm) {
    const npmVersion = resolution.npm().version;
    const stringBuf = this_.lockfile.buffers.stringBytes.bytes();
    const entry = updateInfoOf(manager, dependency, stringBuf);
    if (entry !== null) {
      const originalVersion = entry.originalVersion;
      if (originalVersion !== null && !originalVersion.eql(npmVersion)) {
        return {
          kind: ShouldPrintPackageInstallResultKind.Update,
          value: new PackageUpdatePrintInfo(originalVersion, resolution.copy(), /* dependencyId */ depId, packageId),
        };
      }
    }
  }
  if (!isInstalled) return { kind: ShouldPrintPackageInstallResultKind.No };
  return { kind: ShouldPrintPackageInstallResultKind.Yes };
}

/** The original of a `catalog:` row whose entry `recordCatalogOriginals` recorded. */
function catalogUpdateInfo(manager: PackageManager, dependency: Pinned<Dependency>, stringBuf: Bytes): Pinned<PackageUpdateInfo> | null {
  const x = dependency.version.value;
  if (x.kind !== DependencyVersionValueKind.Catalog) return null;
  const catalog = x.value;
  if (manager.updatingPackages.inner.isEmpty()) return null;
  return manager.updatingPackages.get(
    PackageUpdateInfo.catalogRowKey(stringSlice(dependency.name, stringBuf), stringSlice(catalog, stringBuf)).bytes(),
  );
}

function updateInfoOf(manager: PackageManager, dependency: Pinned<Dependency>, stringBuf: Bytes): Pinned<PackageUpdateInfo> | null {
  "use inline";
  return catalogUpdateInfo(manager, dependency, stringBuf) ?? manager.updatingPackages.get(stringSlice(dependency.name, stringBuf));
}

function printUpdatedPackage(
  this_: Printer,
  manager: PackageManager,
  updateInfo: Pinned<PackageUpdatePrintInfo>,
  writer: Gc<Ref<Pinned<Writer>>>,
  enableAnsiColors: boolean,
): true | ThrownInstallErrorError {
  const stringBuf = this_.lockfile.buffers.stringBytes.bytes();
  const packages = this_.lockfile.packages;
  const packageId = updateInfo.packageId;
  const dependency = this_.lockfile.buffers.dependencies.room[updateInfo.dependencyId];
  const depName = stringSlice(dependency.name, stringBuf);
  const later = laterVersionText(
    manager,
    stringSlice(multiArrayListItemsName(packages)[packageId], stringBuf),
    multiArrayListItemsNameHash(packages)[packageId],
    updateInfo.resolution,
  );
  if (later instanceof ThrownInstallErrorError) return later;
  const entry = updateInfoOf(manager, dependency, stringBuf);
  if (entry === null) return true;
  return writeUpdatedRow(
    writer,
    depName,
    updateInfo.version,
    entry.originalVersionStringBuf,
    updateInfo.resolution.npm().version,
    stringBuf,
    later !== null ? later.bytes() : null,
    enableAnsiColors,
  );
}

function laterVersionText(
  manager: PackageManager,
  packageName: Bytes,
  nameHash: u64,
  resolution: Pinned<ResolutionType<u64>>,
): Pinned<Buf> | null | ThrownInstallErrorError {
  const later = formatLaterVersionInCache(manager, packageName, nameHash, resolution);
  if (later === null) return null;
  const text = pinned(new Buf());
  try {
    WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(text, displayed(later), OfBridgeVecU8AsWrite_2);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  return text;
}

function writeUpdatedRow(
  writer: Gc<Ref<Pinned<Writer>>>,
  name: Bytes,
  from: VersionType<u64>,
  fromBuf: Bytes,
  to: VersionType<u64>,
  toBuf: Bytes,
  later: Bytes | null,
  enableAnsiColors: boolean,
): true | ThrownInstallErrorError {
  if (enableAnsiColors) {
    try {
      writeFmt_IoWriterCellU8s(
        writer,
        `\u001b[0m\u001b[36m\xe2\x86\x91\u001b[0m \u001b[1m${asUtf8(name)}\u001b[0m \u001b[2m${formatted(f => from.fmt(fromBuf).fmt(f))} \xe2\x86\x92\u001b[0m \u001b[1m\u001b[36m${formatted(f => to.fmt(toBuf).fmt(f))}\u001b[0m`,
      );
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  } else {
    try {
      writeFmt_IoWriterCellU8s(
        writer,
        `^ ${asUtf8(name)} ${formatted(f => from.fmt(fromBuf).fmt(f))} -> ${formatted(f => to.fmt(toBuf).fmt(f))}`,
      );
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  if (later !== null) {
    try {
      if (enableAnsiColors) {
        writeFmt_IoWriterCellU8s(writer, ` \u001b[2m(\u001b[34mv${asUtf8(later)} available\u001b[0m\u001b[2m)\u001b[0m`);
      } else {
        writeFmt_IoWriterCellU8s(writer, ` (v${asUtf8(later)} available)`);
      }
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  try {
    WriteWriteStr(writer, "\n");
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  return true;
}

/**
 * The one-section summary only walks the dependencies of `updateOwners`, but other workspaces use
 * catalog entries too.
 */
function printCatalogEntryUpdates(
  this_: Printer,
  manager: PackageManager,
  installed: Pinned<DynamicBitSet>,
  pkgMetas: Lasting<Pinned<Meta>[]>,
  updateDedupe: Pinned<HashMap<u64, true, AutoHashContext, typeof OfAutoHashContext22>>,
  writer: Gc<Ref<Pinned<Writer>>>,
  enableAnsiColors: boolean,
): boolean | ThrownInstallErrorError {
  const stringBuf = this_.lockfile.buffers.stringBytes.bytes();
  const dependencies = this_.lockfile.buffers.dependencies.all();
  let printed: boolean = false;
  for (let depId = 0; depId < dependencies.length; depId++) {
    const dep = dependencies[depId];
    if (catalogUpdateInfo(manager, dep, stringBuf) === null) continue;
    const depId2 = depId >>> 0;
    const updateInfo = shouldPrintPackageInstall(this_, manager, depId2, installed, null, pkgMetas);
    if (updateInfo.kind !== ShouldPrintPackageInstallResultKind.Update) continue;
    const updateInfo2 = updateInfo.value;
    if (updateDedupe.getOrPutTrue(dep.nameHash).foundExisting) continue;
    const result = printUpdatedPackage(this_, manager, updateInfo2, writer, enableAnsiColors);
    if (result instanceof ThrownInstallErrorError) return result;
    printed = true;
  }
  return printed;
}

/** The transitive half of `bun update` registers packages that are rows of no walked workspace. */
function printTransitiveUpdates(
  this_: Printer,
  manager: PackageManager,
  updateOwners: Lasting<u32[]>,
  installed: Pinned<DynamicBitSet>,
  writer: Gc<Ref<Pinned<Writer>>>,
  enableAnsiColors: boolean,
): boolean | ThrownInstallErrorError {
  const all = manager.updatingPackages.inner.getValues<
    Pinned<PackageUpdateInfo>,
    Vec<Pinned<PackageUpdateInfo>>,
    Pinned<PackageUpdateInfo>
  >();
  if (!all.some(x => x.originalVersionLiteral.length === 0 && x.originalVersion !== null)) return false;
  const lockfile = this_.lockfile;
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const packages = lockfile.packages;
  const names = multiArrayListItemsName(packages);
  const nameHashes = multiArrayListItemsNameHash(packages);
  const pkgResolutions = multiArrayListItemsResolution(packages);
  const workspaceTargets = pinned(DynamicBitSet.initEmpty(pkgResolutions.length));
  for (const owner of updateOwners) {
    for (const packageId of multiArrayListItemsResolutions(packages)[owner].get<u32>(lockfile.buffers.resolutions.all())) {
      if (packageId < pkgResolutions.length) workspaceTargets.set(packageId);
    }
  }
  const dependencys = lockfile.buffers.dependencies.all();
  const lockfileAll = lockfile.buffers.resolutions.all();
  const count = Math.min(dependencys.length, lockfileAll.length);
  for (let i = 0; i < count; i++) {
    const dep = dependencys[i];
    const packageId = lockfileAll[i];
    if (packageId < pkgResolutions.length && catalogUpdateInfo(manager, dep, stringBuf) !== null) workspaceTargets.set(packageId);
  }
  let printed: boolean = false;
  const installedIds = pinned(installed.iterator());
  for (let packageId: usize | null = installedIds.next(); packageId !== null; packageId = installedIds.next()) {
    if (packageId >= pkgResolutions.length || workspaceTargets.isSet(packageId)) continue;
    const resolution = pkgResolutions[packageId];
    if (resolution.tag !== TAG_Npm) continue;
    const name = stringSlice(names[packageId], stringBuf);
    const info = manager.updatingPackages.get(name);
    if (info === null) continue;
    if (info.originalVersionLiteral.length !== 0) continue;
    const original = info.originalVersion;
    if (original === null) continue;
    const version = resolution.npm().version;
    if (original.eql(version)) continue;
    const later = laterVersionText(manager, name, nameHashes[packageId], resolution);
    if (later instanceof ThrownInstallErrorError) return later;
    const managerInfo = manager.updatingPackages.get(name);
    if (managerInfo === null) continue;
    const result = writeUpdatedRow(
      writer,
      name,
      original,
      managerInfo.originalVersionStringBuf,
      version,
      stringBuf,
      later !== null ? later.bytes() : null,
      enableAnsiColors,
    );
    if (result instanceof ThrownInstallErrorError) return result;
    printed = true;
  }
  return printed;
}

function printInstalledPackage(
  this_: Printer,
  manager: PackageManager,
  dependency: Pinned<Dependency>,
  packageId: u32,
  writer: Gc<Ref<Pinned<Writer>>>,
  enableAnsiColors: boolean,
): true | ThrownInstallErrorError {
  const stringBuf = this_.lockfile.buffers.stringBytes.bytes();
  const packages = this_.lockfile.packages;
  const resolution = pinned(multiArrayListItemsResolution(packages)[packageId].copy());
  const name = stringSlice(dependency.name, stringBuf);
  const version = forTerminal(resolution.fmt(stringBuf, PathSep.Posix));
  const packageName = stringSlice(multiArrayListItemsName(packages)[packageId], stringBuf);
  const laterVersionFmt = formatLaterVersionInCache(manager, packageName, dependency.nameHash, resolution);
  if (laterVersionFmt !== null) {
    if (enableAnsiColors) {
      try {
        writeFmt_IoWriterCellU8s(
          writer,
          `\u001b[0m\u001b[32m+\u001b[0m \u001b[1m${formatted(f => escapeControlCharsFmt_BStr(name, f))}\u001b[0m\u001b[2m@${formatted(f => escapeControlCharsFmt(version, f, redactedFmt))}\u001b[0m \u001b[2m(\u001b[34mv${displayed(laterVersionFmt)} available\u001b[0m\u001b[2m)\u001b[0m\n`,
        );
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    } else {
      try {
        writeFmt_IoWriterCellU8s(
          writer,
          `+ ${formatted(f => escapeControlCharsFmt_BStr(name, f))}@${formatted(f => escapeControlCharsFmt(version, f, redactedFmt))} (v${displayed(laterVersionFmt)} available)\n`,
        );
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    return true;
  }
  if (enableAnsiColors) {
    try {
      writeFmt_IoWriterCellU8s(
        writer,
        `\u001b[0m\u001b[32m+\u001b[0m \u001b[1m${formatted(f => escapeControlCharsFmt_BStr(name, f))}\u001b[0m\u001b[2m@${formatted(f => escapeControlCharsFmt(version, f, redactedFmt))}\u001b[0m\n`,
      );
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  } else {
    try {
      writeFmt_IoWriterCellU8s(
        writer,
        `+ ${formatted(f => escapeControlCharsFmt_BStr(name, f))}@${formatted(f => escapeControlCharsFmt(version, f, redactedFmt))}\n`,
      );
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  return true;
}

function printInstalledUpdateRequest(
  writer: Gc<Ref<Pinned<Writer>>>,
  dependency: Pinned<Dependency>,
  resolution: Pinned<ResolutionType<u64>>,
  stringBuf: Bytes,
  hasBinaries: boolean,
  enableAnsiColors: boolean,
): true | ThrownInstallErrorError {
  try {
    if (enableAnsiColors) {
      writeFmt_IoWriterCellU8s(
        writer,
        `\u001b[0m\u001b[32minstalled\u001b[0m \u001b[1m${formatted(f => escapeControlCharsFmt_BStr(stringSlice(dependency.name, stringBuf), f))}\u001b[0m`,
      );
    } else {
      writeFmt_IoWriterCellU8s(
        writer,
        `installed ${formatted(f => escapeControlCharsFmt_BStr(stringSlice(dependency.name, stringBuf), f))}`,
      );
    }
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const npm = dependency.version.tryNpm();
  if (npm !== null && npm.isAlias) {
    try {
      if (enableAnsiColors) {
        writeFmt_IoWriterCellU8s(
          writer,
          `\u001b[2m@npm:\u001b[0m\u001b[1m${formatted(f => escapeControlCharsFmt_BStr(stringSlice(npm.name, stringBuf), f))}\u001b[0m`,
        );
      } else {
        writeFmt_IoWriterCellU8s(writer, `@npm:${formatted(f => escapeControlCharsFmt_BStr(stringSlice(npm.name, stringBuf), f))}`);
      }
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  try {
    if (enableAnsiColors) {
      writeFmt_IoWriterCellU8s(
        writer,
        `\u001b[2m@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(resolution.fmt(stringBuf, PathSep.Posix)), f, redactedFmt))}\u001b[0m`,
      );
    } else {
      writeFmt_IoWriterCellU8s(
        writer,
        `@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(resolution.fmt(stringBuf, PathSep.Posix)), f, redactedFmt))}`,
      );
    }
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  try {
    WriteWriteStr(writer, hasBinaries ? " with binaries:\n" : "\n");
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  return true;
}

/**
 * - Prints an empty newline with no diffs
 * - Prints a leading and trailing blank newline with diffs
 */
export function print(
  this_: Printer,
  manager: PackageManager,
  writer: Gc<Ref<Pinned<Writer>>>,
  logLevel: LogLevel,
  enableAnsiColors: boolean,
): true | ThrownInstallErrorError {
  "use noinline";
  try {
    WriteWriteStr(writer, "\n");
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const packages = this_.lockfile.packages;
  const bins = multiArrayListItemsBin(packages);
  const resolved = multiArrayListItemsResolution(packages);
  if (resolved.length === 0) return true;
  const stringBuf = this_.lockfile.buffers.stringBytes.bytes();
  const resolutionsList = multiArrayListItemsResolutions(packages);
  const pkgMetas = multiArrayListItemsMeta(packages);
  const resolutionsBuffer = this_.lockfile.buffers.resolutions.all();
  const dependenciesBuffer = this_.lockfile.buffers.dependencies.all();
  if (dependenciesBuffer.length === 0) return true;
  const idMap = pinned(vecOf(filled<u32>(this_.updates.length, INVALID_PACKAGE_ID)));
  const end = resolved.length;
  let hadPrintedNewInstall: boolean = false;
  const installed = this_.successfullyInstalled;
  if (installed !== null) {
    if (logLevelIsVerbose(logLevel)) {
      const workspacesToPrint = pinned(new Vec<u32>());
      const from = resolutionsList[0].off;
      const end = resolutionsList[0].end();
      for (let depId = from; depId < end; depId++) {
        const dep = dependenciesBuffer[depId];
        if (behaviorIsWorkspace(dep.behavior)) workspacesToPrint.push(depId);
      }
      // Fills `idMap`.
      for (const workspaceDepId of workspacesToPrint.all()) {
        const workspacePackageId = resolutionsBuffer[workspaceDepId];
        const fromOff = resolutionsList[workspacePackageId].off;
        const end = resolutionsList[workspacePackageId].end();
        for (let depId = fromOff; depId < end; depId++) shouldPrintPackageInstall(this_, manager, depId, installed, idMap.all(), pkgMetas);
      }
      const ref = new Ref<boolean>(hadPrintedNewInstall);
      const result = printInstalledWorkspaceSection(this_, manager, writer, 0, installed, ref, null, [0], false, enableAnsiColors, false);
      hadPrintedNewInstall = ref.value;
      if (result instanceof ThrownInstallErrorError) return result;
      for (const workspaceDepId of workspacesToPrint.all()) {
        const workspacePackageId = resolutionsBuffer[workspaceDepId];
        const ref = new Ref<boolean>(hadPrintedNewInstall);
        const installedWorkspaceSection = printInstalledWorkspaceSection(
          this_,
          manager,
          writer,
          workspacePackageId,
          installed,
          ref,
          null,
          [workspacePackageId],
          false,
          enableAnsiColors,
          true,
        );
        hadPrintedNewInstall = ref.value;
        if (installedWorkspaceSection instanceof ThrownInstallErrorError) return installedWorkspaceSection;
      }
    } else {
      // just print installed packages for the current workspace
      let workspacePackageId: u32 = 0;
      const workspaceNameHash = manager.workspaceNameHash;
      if (workspaceNameHash !== null) {
        const from = resolutionsList[0].off;
        const end = resolutionsList[0].end();
        for (let depId = from; depId < end; depId++) {
          const dep = dependenciesBuffer[depId];
          if (behaviorIsWorkspace(dep.behavior) && dep.nameHash === workspaceNameHash) {
            workspacePackageId = resolutionsBuffer[depId];
            break;
          }
        }
      }
      let updateOwners: Pinned<Vec<u32>> = vecOf([workspacePackageId]);
      // `bun update -r` / `--filter`: the `^` rows of every selected workspace, whether or not the cwd is one of them.
      if (manager.subcommand === Subcommand.Update) {
        const updateTargetWorkspaces = manager.updateTargetWorkspaces;
        if (updateTargetWorkspaces !== null) {
          const names = multiArrayListItemsName(packages);
          const nameHashes = multiArrayListItemsNameHash(packages);
          const from = resolutionsList[0].off;
          const resolutionsListEnd = resolutionsList[0].end();
          const vec = pinned(new Vec<u32>());
          for (const item of [0] as const) {
            if (!(
              item < end && updateTargetWorkspaces.some(x => x.matches(item === 0, nameHashes[item], stringSlice(names[item], stringBuf)))
            ))
              continue;
            vec.push(item);
          }
          for (let item = from; item < resolutionsListEnd; item++) {
            if (!behaviorIsWorkspace(dependenciesBuffer[item].behavior)) continue;
            const importer = resolutionsBuffer[item];
            if (!(
              importer < end &&
              updateTargetWorkspaces.some(x => x.matches(importer === 0, nameHashes[importer], stringSlice(names[importer], stringBuf)))
            ))
              continue;
            vec.push(importer);
          }
          updateOwners = vec;
        }
      }
      const ref = new Ref<boolean>(hadPrintedNewInstall);
      const result = printInstalledWorkspaceSection(
        this_,
        manager,
        writer,
        workspacePackageId,
        installed,
        ref,
        idMap.all(),
        updateOwners.all(),
        true,
        enableAnsiColors,
        false,
      );
      hadPrintedNewInstall = ref.value;
      if (result instanceof ThrownInstallErrorError) return result;
    }
  } else {
    const isUpdate = manager.subcommand === Subcommand.Update;
    // List only the packages that an install would put on disk, and each of them once.
    const base = Options.install(manager);
    const wanted = pinned(
      lockfileReachablePackages(
        this_.lockfile,
        resolutionsBuffer,
        new Options(base.root, base.dev, base.optional, base.peer, base.optionalPeer, /* bundled */ true, base.platform),
      ),
    );
    const listed = pinned(DynamicBitSet.initEmpty(resolved.length));
    // A package is printed under the name of the first edge that reaches it. Peer edges come
    // last, so a peer dependency's name is used only when no other edge reaches the package.
    const count = Math.min(dependenciesBuffer.length, resolutionsBuffer.length);
    const count2 = Math.min(dependenciesBuffer.length, resolutionsBuffer.length);
    const all = pinned(new Vec<[usize, [Pinned<Dependency>, u32]]>());
    for (let item = 0; item < count; item++) {
      const dependency = dependenciesBuffer[item];
      const resolutionsBufferItem = resolutionsBuffer[item];
      if (behaviorIsPeer(dependency.behavior)) continue;
      all.push([item, [dependency, resolutionsBufferItem]]);
    }
    for (let item = 0; item < count2; item++) {
      const dependency = dependenciesBuffer[item];
      const resolutionsBufferItem = resolutionsBuffer[item];
      if (!behaviorIsPeer(dependency.behavior)) continue;
      all.push([item, [dependency, resolutionsBufferItem]]);
    }
    outer: for (const item of all.all()) {
      const depId = item[0];
      const dependency = item[1][0];
      const packageId = item[1][1];
      if (packageId >= end) continue;
      const listedBefore = listed.isSet(packageId);
      listed.set(packageId);
      const packageName = stringSlice(dependency.name, stringBuf);
      if (this_.updates.length !== 0) {
        const updates = this_.updates;
        const all = idMap.all();
        const count = Math.min(updates.length, all.length);
        for (let i = 0; i < count; i++) {
          const update = updates[i];
          if (update.failed) return true;
          if (!isUpdate && update.matches(dependency, stringBuf)) {
            if (all[i] === INVALID_PACKAGE_ID) all[i] = depId >>> 0;
            continue outer;
          }
        }
      }
      if (listedBefore || !wanted.isSet(packageId)) continue;
      try {
        if (enableAnsiColors) {
          writeFmt_IoWriterCellU8s(
            writer,
            ` \u001b[0m\u001b[1m${formatted(f => escapeControlCharsFmt_BStr(packageName, f))}\u001b[0m\u001b[2m@\u001b[1m${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(resolved[packageId].fmt(stringBuf, PathSep.Auto)), f, redactedFmt))}\u001b[0m\n`,
          );
        } else {
          writeFmt_IoWriterCellU8s(
            writer,
            ` ${formatted(f => escapeControlCharsFmt_BStr(packageName, f))}@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(resolved[packageId].fmt(stringBuf, PathSep.Auto)), f, redactedFmt))}\n`,
          );
        }
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
  }
  if (hadPrintedNewInstall) {
    try {
      WriteWriteStr(writer, "\n");
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  let printedInstalledUpdateRequest: boolean = false;
  for (const dependencyId of idMap.all()) {
    if (dependencyId === INVALID_PACKAGE_ID) continue;
    printedInstalledUpdateRequest = true;
    const dependency = dependenciesBuffer[dependencyId];
    const packageId = resolutionsBuffer[dependencyId];
    const bin = bins[packageId];
    const resolution = resolved[packageId];
    if (pkgMetas[packageId].isDisabled(this_.options.cpu, this_.options.os, libcForDependency(this_.options.libc, dependency.behavior))) {
      try {
        if (enableAnsiColors) {
          writeFmt_IoWriterCellU8s(
            writer,
            `\u001b[0m\u001b[33mskipped\u001b[0m \u001b[1m${formatted(f => escapeControlCharsFmt_BStr(stringSlice(dependency.name, stringBuf), f))}\u001b[0m\u001b[2m@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(resolution.fmt(stringBuf, PathSep.Posix)), f, redactedFmt))}\u001b[0m \u001b[2m(unsupported platform)\u001b[0m\n`,
          );
        } else {
          writeFmt_IoWriterCellU8s(
            writer,
            `skipped ${formatted(f => escapeControlCharsFmt_BStr(stringSlice(dependency.name, stringBuf), f))}@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(resolution.fmt(stringBuf, PathSep.Posix)), f, redactedFmt))} (unsupported platform)\n`,
          );
        }
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      continue;
    }
    const tag = bin.tag;
    const hasBinaries = !(tag === Tag.None || tag === Tag.Dir);
    const result = printInstalledUpdateRequest(writer, dependency, resolution, stringBuf, hasBinaries, enableAnsiColors);
    if (result instanceof ThrownInstallErrorError) return result;
    if (!hasBinaries) continue;
    // Never read on the .map/.file/.named_file paths.
    using iterator = pinned(
      new NamesIterator(
        bin,
        /* i */ 0,
        /* done */ false,
        /* dirIterator */ null,
        dependency.name,
        /* destinationNodeModules */ FD_INVALID,
        pathBufferPoolGet(),
        stringBuf,
        /* externStringBuf */ this_.lockfile.buffers.externStrings.all(),
      ),
    );
    for (;;) {
      const result = iterator.next();
      const binName = result instanceof ThrownInstallErrorError ? null : result;
      if (binName === null) break;
      try {
        if (enableAnsiColors) {
          writeFmt_IoWriterCellU8s(
            writer,
            `\u001b[0m \u001b[2m- \u001b[0m\u001b[1m${formatted(f => escapeControlCharsFmt_BStr(binName, f))}\u001b[0m\n`,
          );
        } else {
          writeFmt_IoWriterCellU8s(writer, ` - ${formatted(f => escapeControlCharsFmt_BStr(binName, f))}\n`);
        }
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      if (manager.trackInstalledBin.kind === TrackInstalledBinKind.Pending) {
        manager.trackInstalledBin = { kind: TrackInstalledBinKind.Basename, value: kept(binName) } as TrackInstalledBin;
      }
    }
  }
  if (printedInstalledUpdateRequest) {
    try {
      WriteWriteStr(writer, "\n");
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
  }
  return true;
}
