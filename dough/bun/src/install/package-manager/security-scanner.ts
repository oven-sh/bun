"use on demand";
"use among threads";
import { Buf, concat, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, isSame, isText, kept } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { untilNul } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, vecCopied, vecOf } from "../../../rust/vec.ts";
import { ch, i64, letters, wrapI64 } from "dough";
import { DataKind, Expr, dataTagName } from "../../ast/expr.ts";
import { Log, Source } from "../../ast/index.ts";
import { storeRefGet2 } from "../../ast/nodes.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import {
  escapeControlCharsFmt_BStr,
  escapeControlCharsMultilineFmt,
  formatJsonStringUtf8,
  jsonFormatterUTF8OptionsDefault,
} from "../../bun-core/fmt.ts";
import { caStoreFlag } from "../../bun-core/global.ts";
import {
  Destination,
  enableAnsiColorsStderr,
  enableColorFor,
  errGeneric,
  isStdinTty,
  print,
  printTintedTo,
  printTo,
  stdinReader,
} from "../../bun-core/output.ts";
import { indexOf } from "../../bun-core/string/immutable.ts";
import { FD_INVALID, type Fd, milliTimestamp, zStrFromCstr, zStrFromSliceWithNul } from "../../bun-core/util.ts";
import { ArrayHashMap, AutoContext, autoContextEql_U32, autoContextHash_U32 } from "../../collections/array-hash-map.ts";
import { DynamicBitSet } from "../../collections/bit-set.ts";
import { dropPosixBufferedReader, dropProcessHandle, dropSpawnResult } from "../../common/members.ts";
import { ThrownNulError } from "../../common/records.ts";
import { SystemErrno, ThrownSystemErrno } from "../../errno/linux-errno.ts";
import { NodeLinker } from "../../install-types/node-linker.ts";
import { ConfigVersion } from "../config-version.ts";
import {
  ErrorKind,
  type InstallErrorError,
  ThrownInstallErrorError,
  errorFromErrorError,
  errorFromSpawnErrorError,
  errorFromSystemErrno,
} from "../error.ts";
import { installHoistedPackages } from "../hoisted-install.ts";
import { invalid_dependency_id, invalid_package_id } from "../index.ts";
import { installIsolatedPackages } from "../isolated-install.ts";
import { resolveNodeLinker } from "../lockfile.ts";
import { multiArrayListItemsDependencies, multiArrayListItemsName, multiArrayListItemsResolution } from "../lockfile/package.ts";
import type { Summary } from "../package-install.ts";
import { Subcommand, envMut } from "../package-manager.ts";
import { reportOfflineMisses } from "./package-manager-enqueue.ts";
import { DO_INSTALL_PACKAGES, LogLevel } from "./package-manager-options.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import { allocGithubUrlForRef } from "./run-tasks.ts";
import { repositoryResolvedCommit } from "../repository.ts";
import {
  TAG_Folder,
  TAG_Github,
  TAG_LocalTarball,
  TAG_Npm,
  TAG_RemoteTarball,
  TAG_Root,
  TAG_Uninitialized,
  TAG_Workspace,
  type Tag,
  appendWithoutUrlCredentials,
  appendWithoutUrlUserinfo,
} from "../resolution.ts";
import { type IoEvent, Owner, PollTag } from "../../io/owner.ts";
import { PosixBufferedReader, READER_FLAGS_NONBLOCKING, type ReadResult, ReadResultKind } from "../../io/pipe-reader.ts";
import { ChunkKind } from "../../io/pipes.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { newCString } from "../../model/alloc/ffi/c-str.ts";
import { flush } from "../../model/core/output.ts";
import { selfExePath } from "../../model/core/util.ts";
import { type EventLoopHandle, eventLoopHandleTick } from "../../model/event-loop/any-event-loop.ts";
import { isEnabled } from "../../model/io/parent-death-watchdog.ts";
import type { Rusage } from "../../model/libc/unix.ts";
import { ThrownParsersErrorError, errorName } from "../../parsers/error.ts";
import { ParsedJson } from "../../parsers/json.ts";
import { isPackagePath } from "../../paths/index.ts";
import { FileSystem } from "../../resolver/index.ts";
import { stringIsEmpty, stringSlice } from "../../semver/index.ts";
import { SpawnOptions, SpawnProcessStdioKind, type SpawnResult, type Stdio, extraPipeIntoOwned } from "../../spawn-sys/spawn-process.ts";
import { ThrownSpawnErrorError } from "../../spawn/error.ts";
import { ProcessExit, ProcessExitKind } from "../../spawn/index.ts";
import {
  type PendingExit,
  Process,
  type ProcessHandle,
  type Status,
  StatusKind,
  cloneStatus,
  spawnProcessZ,
  spawnResultToProcessHandle,
  statusIsOk,
} from "../../spawn/process.ts";
import { PipeState, StaticPipeWriter } from "../../spawn/static-pipe-writer.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { pipe, read, setNonblocking } from "../../sys/index.ts";
import { signalCodeName } from "../../sys/signal-code.ts";
import { mutexGuardDrop } from "../../threading/mutex.ts";

function dropStaticPipeWriterBoxU8s(staticPipeWriter: StaticPipeWriter): void {
  staticPipeWriter.state.dropState();
}

function signalName(raw: u8): string {
  return signalCodeName(raw) ?? "UNKNOWN";
}

class PackagePath implements Value {
  constructor(
    readonly pkgPath: Lasting<u32[]>,
    readonly depPath: Lasting<u32[]>,
  ) {}
}

const enum SecurityAdvisoryLevel {
  Fatal,
  Warn,
}

class SecurityAdvisory implements Value {
  constructor(
    public level: SecurityAdvisoryLevel,
    public package_: Bytes,
    public url: Bytes | null,
    public description: Bytes | null,
    public pkgPath: Lasting<u32[]> | null,
  ) {}

  moved(): SecurityAdvisory {
    return new SecurityAdvisory(this.level, this.package_, this.url, this.description, this.pkgPath);
  }

  become(this: Pinned<SecurityAdvisory>, other: SecurityAdvisory): void {
    this.level = other.level;
    this.package_ = other.package_;
    this.url = other.url;
    this.description = other.description;
    this.pkgPath = other.pkgPath;
  }
}

export function bunDispatchProcessExitSecurityScanOnProcessExit(
  this_: SecurityScanSubprocess | null,
  status: Status,
  rusage: Rusage,
): void {
  this_!.onProcessExit(status, rusage);
}

export class SecurityScanResults implements Value {
  constructor(
    readonly advisories: Lasting<SecurityAdvisory[]>,
    readonly fatalCount: usize,
    readonly warnCount: usize,
  ) {}

  hasFatalAdvisories(): boolean {
    return this.fatalCount > 0;
  }

  hasWarnings(): boolean {
    return this.warnCount > 0;
  }

  hasAdvisories(): boolean {
    return this.advisories.length !== 0;
  }
}

function doPartialInstallOfSecurityScanner(
  manager: PackageManager,
  logLevel: LogLevel,
  securityScannerPkgId: u32,
): true | ThrownInstallErrorError {
  if ((manager.options.do_ & DO_INSTALL_PACKAGES) !== DO_INSTALL_PACKAGES) return true;
  if (securityScannerPkgId === invalid_package_id) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidPackageID });
  const packagesToInstall: Lasting<u32[]> | null = [securityScannerPkgId];
  // The linker of the install that follows. `bun pm scan` has not chosen a configVersion.
  const linker = resolveNodeLinker(
    manager.options.nodeLinker,
    manager.options.configVersion ?? manager.lockfile.savedConfigVersion ?? ConfigVersion.V0,
    manager.lockfile.workspacePaths.len() > 0,
  );
  const isolated = linker === NodeLinker.Isolated;
  let summary: Pinned<Summary>;
  if (isolated) {
    summary = installIsolatedPackages(manager, true, [], packagesToInstall, false);
  } else {
    const result = installHoistedPackages(manager, [], true, logLevel, packagesToInstall);
    if (result instanceof ThrownInstallErrorError) return result;
    summary = result;
  }
  const more = reportOfflineMisses(manager, summary.offlineMisses, [securityScannerPkgId], isolated);
  summary.fail = (summary.fail + more) >>> 0;
  if (summary.fail > 0) return new ThrownInstallErrorError({ kind: ErrorKind.PartialInstallFailed });
  if (summary.success === 0 && summary.skipped === 0) return new ThrownInstallErrorError({ kind: ErrorKind.NoPackagesInstalled });
  return true;
}

const enum ScanAttemptResultKind {
  Success,
  NeedsInstall,
}
type ScanAttemptResult =
  | { readonly kind: ScanAttemptResultKind.Success; readonly value: SecurityScanResults }
  | { readonly kind: ScanAttemptResultKind.NeedsInstall; readonly value: u32 };

class ScannerFinder implements Value {
  constructor(
    readonly manager: PackageManager,
    readonly scannerName: Bytes,
  ) {}

  findInRootDependencies(): u32 | null {
    const pkgs = this.manager.lockfile.packages;
    const stringBuf = this.manager.lockfile.buffers.stringBytes.bytes();
    const rootDeps = multiArrayListItemsDependencies(pkgs)[0];
    const from = rootDeps.off;
    const end = rootDeps.end();
    for (let depId = from; depId < end; depId++) {
      const depPkgId = this.manager.lockfile.buffers.resolutions.room[depId];
      if (depPkgId === invalid_package_id || multiArrayListItemsResolution(pkgs)[depPkgId].tag !== TAG_Npm) continue;
      const depName = this.manager.lockfile.buffers.dependencies.room[depId].name;
      if (isSame(stringSlice(depName, stringBuf), this.scannerName)) return depPkgId;
    }
    return null;
  }

  validateNotInWorkspaces(): true | ThrownInstallErrorError {
    const pkgs = this.manager.lockfile.packages;
    const pkgDeps = multiArrayListItemsDependencies(pkgs);
    const pkgRes = multiArrayListItemsResolution(pkgs);
    const stringBuf = this.manager.lockfile.buffers.stringBytes.bytes();
    const end = pkgs.len;
    for (let pkgIdx = 0; pkgIdx < end; pkgIdx++) {
      if (pkgRes[pkgIdx].tag !== TAG_Workspace) continue;
      for (const dep of pkgDeps[pkgIdx].get(this.manager.lockfile.buffers.dependencies.all())) {
        if (isSame(stringSlice(dep.name, stringBuf), this.scannerName)) {
          return new ThrownInstallErrorError({ kind: ErrorKind.SecurityScannerInWorkspace });
        }
      }
    }
    return true;
  }
}

export function performSecurityScanAfterResolution(
  manager: PackageManager,
  originalCwd: Bytes,
  seeds: Lasting<u32[]>,
  loadedLockfile: boolean,
): SecurityScanResults | null | ThrownInstallErrorError {
  const securityScanner = manager.options.securityScanner;
  if (securityScanner === null) return null;
  // No command skips a configured scanner unless the run installs nothing into `node_modules`.
  if (manager.options.dryRun || (manager.options.do_ & DO_INSTALL_PACKAGES) !== DO_INSTALL_PACKAGES) return null;
  const entriesLock = FileSystem.get().fs.entriesMutex.lockGuard();
  let hasNodeModules: boolean;
  try {
    hasNodeModules = manager.rootDir.hasComptimeQuery(letters("node_modules"));
  } finally {
    mutexGuardDrop(entriesLock);
  }
  // A command that names the packages it adds or updates scans only those packages and `seeds`.
  // The install that wrote the lockfile and `node_modules` already scanned everything else.
  const scanAll =
    manager.updateRequests.length === 0 ||
    !loadedLockfile ||
    !hasNodeModules ||
    !(manager.subcommand === Subcommand.Add || manager.subcommand === Subcommand.Install || manager.subcommand === Subcommand.Update);
  const result = scanInstallingScannerIfNeeded(manager, securityScanner, scanAll, seeds, originalCwd);
  if (result instanceof ThrownInstallErrorError) return result;
  return result;
}

export function performSecurityScanForAll(
  manager: PackageManager,
  originalCwd: Bytes,
): SecurityScanResults | null | ThrownInstallErrorError {
  "use inline";
  const securityScanner = manager.options.securityScanner;
  if (securityScanner === null) return null;
  const result = scanInstallingScannerIfNeeded(manager, securityScanner, true, [], originalCwd);
  if (result instanceof ThrownInstallErrorError) return result;
  return result;
}

function scanInstallingScannerIfNeeded(
  manager: PackageManager,
  securityScanner: Bytes,
  scanAll: boolean,
  seeds: Lasting<u32[]>,
  originalCwd: Bytes,
): SecurityScanResults | null | ThrownInstallErrorError {
  const result = attemptSecurityScan(manager, securityScanner, scanAll, seeds, originalCwd, false);
  if (result instanceof ThrownInstallErrorError) return result;
  if (result.kind === ScanAttemptResultKind.Success) return result.value;
  const pkgId = result.value;
  printTintedTo(Destination.Stdout, c => `${c.r}${c.yellow}Attempting to install security scanner from npm...${c.r}\n`);
  const doPartialInstall = doPartialInstallOfSecurityScanner(manager, manager.options.logLevel, pkgId);
  if (doPartialInstall instanceof ThrownInstallErrorError) return doPartialInstall;
  printTintedTo(Destination.Stdout, c => `${c.r}${c.green}${c.b}Security scanner installed successfully.${c.r}\n`);
  const securityScan = attemptSecurityScan(manager, securityScanner, scanAll, seeds, originalCwd, true);
  if (securityScan instanceof ThrownInstallErrorError) return securityScan;
  if (securityScan.kind === ScanAttemptResultKind.Success) return securityScan.value;
  return new ThrownInstallErrorError({ kind: ErrorKind.SecurityScannerRetryFailed });
}

export function printSecurityAdvisories(manager: PackageManager, results: SecurityScanResults): void {
  if (!results.hasAdvisories()) return;
  const pkgs = manager.lockfile.packages;
  const pkgNames = multiArrayListItemsName(pkgs);
  const stringBuf = manager.lockfile.buffers.stringBytes.bytes();
  for (const advisory of results.advisories) {
    print("\n");
    const package_ = advisory.package_;
    if (advisory.level === SecurityAdvisoryLevel.Fatal) {
      printTintedTo(Destination.Stdout, c => `  ${c.red}FATAL${c.r}: ${formatted(f => escapeControlCharsFmt_BStr(package_, f))}\n`);
    } else if (enableColorFor(Destination.Stdout)) {
      printTo(Destination.Stdout, `  \u001b[33mWARNING\u001b[0m: ${formatted(f => escapeControlCharsFmt_BStr(package_, f))}\n`);
    } else {
      printTo(Destination.Stdout, `  WARNING: ${formatted(f => escapeControlCharsFmt_BStr(package_, f))}\n`);
    }
    const pkgPath = advisory.pkgPath;
    if (pkgPath !== null) {
      if (pkgPath.length > 1) {
        printTintedTo(Destination.Stdout, c => `    ${c.d}via `);
        const to = pkgPath.length - 1;
        for (let idx = 0; idx < to; idx++) {
          const ancestorId = pkgPath[idx];
          if (idx > 0) printTo(Destination.Stdout, " \xe2\x80\xba ");
          const ancestorName = stringSlice(pkgNames[ancestorId], stringBuf);
          printTo(
            Destination.Stdout,
            formatted(f => escapeControlCharsFmt_BStr(ancestorName, f)),
          );
        }
        printTintedTo(Destination.Stdout, c => ` \xe2\x80\xba ${c.red}${formatted(f => escapeControlCharsFmt_BStr(package_, f))}${c.r}\n`);
      } else if (enableColorFor(Destination.Stdout)) {
        printTo(Destination.Stdout, "    \u001b[2m(direct dependency)\u001b[0m\n");
      } else {
        printTo(Destination.Stdout, "    (direct dependency)\n");
      }
    }
    const desc = advisory.description;
    if (desc !== null) {
      if (desc.length !== 0) {
        const p = desc;
        printTo(Destination.Stdout, `    ${formatted(f => escapeControlCharsMultilineFmt(p, f))}\n`);
      }
    }
    const url = advisory.url;
    if (url !== null) {
      if (url.length !== 0) {
        const p = url;
        printTintedTo(Destination.Stdout, c => `    ${c.cyan}${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.r}\n`);
      }
    }
  }
  print("\n");
  const total = results.fatalCount + results.warnCount;
  if (total === 1) {
    if (results.fatalCount === 1) {
      printTintedTo(Destination.Stdout, c => `${c.b}1 advisory (${c.red}1 fatal${c.r})${c.r}\n`);
      return;
    }
    printTintedTo(Destination.Stdout, c => `${c.b}1 advisory (${c.yellow}1 warning${c.r})${c.r}\n`);
    return;
  }
  if (results.fatalCount > 0 && results.warnCount > 0) {
    const p = results.warnCount === 1 ? "" : "s";
    const resultsP = results.fatalCount;
    const p2 = results.warnCount;
    printTintedTo(
      Destination.Stdout,
      c => `${c.b}${total} advisories (${c.red}${resultsP} fatal${c.r}, ${c.yellow}${p2} warning${p}${c.r})${c.r}\n`,
    );
    return;
  }
  if (results.fatalCount > 0) {
    const p = results.fatalCount;
    printTintedTo(Destination.Stdout, c => `${c.b}${total} advisories (${c.red}${p} fatal${c.r})${c.r}\n`);
    return;
  }
  const p = results.warnCount === 1 ? "" : "s";
  const resultsP = results.warnCount;
  printTintedTo(Destination.Stdout, c => `${c.b}${total} advisories (${c.yellow}${resultsP} warning${p}${c.r})${c.r}\n`);
}

export function promptForWarnings(): boolean {
  const canPrompt = isStdinTty();
  if (!canPrompt) {
    printTintedTo(Destination.Stdout, c => `\n${c.red}Security warnings found. Cannot prompt for confirmation (no TTY).${c.r}\n`);
    printTintedTo(Destination.Stdout, c => `${c.red}Installation cancelled.${c.r}\n`);
    return false;
  }
  printTintedTo(Destination.Stdout, c => `\n${c.yellow}Security warnings found.${c.r} Continue anyway? [y/N] `);
  flush();
  const reader = stdinReader();
  const result = caught(() => reader.takeByte(), ThrownErrorError);
  if (!!(result instanceof ThrownErrorError)) {
    printTintedTo(Destination.Stdout, c => `\n${c.red}Installation cancelled.${c.r}\n`);
    return false;
  }
  const firstByte = result as u8;
  let shouldContinue: boolean;
  switch (firstByte) {
    case 10:
      shouldContinue = false;
      break;
    case 13:
      caught(() => reader.takeByte(), ThrownErrorError);
      shouldContinue = false;
      break;
    case ch("y"):
    case ch("Y"): {
      const result = caught(() => reader.takeByte(), ThrownErrorError);
      if (!(result instanceof ThrownErrorError) && result === 10) {
        shouldContinue = true;
      } else if (!(result instanceof ThrownErrorError) && result === 13) {
        const result2 = caught(() => reader.takeByte(), ThrownErrorError);
        if (!(result2 instanceof ThrownErrorError) && result2 === 10) shouldContinue = true;
        else shouldContinue = false;
      } else {
        shouldContinue = false;
      }
      break;
    }
    default:
      for (;;) {
        const result = caught(() => reader.takeByte(), ThrownErrorError);
        if (!!(result instanceof ThrownErrorError || result === 10 || result === 13)) break;
      }
      shouldContinue = false;
  }
  if (!shouldContinue) {
    printTintedTo(Destination.Stdout, c => `\n${c.red}Installation cancelled.${c.r}\n`);
    return false;
  }
  printTintedTo(Destination.Stdout, c => `\n${c.yellow}Continuing with installation...${c.r}\n\n`);
  return true;
}

/** Everything that is not the project itself, so that a kind added later is scanned too. */
function isScannableResolution(tag: Tag): boolean {
  "use inline";
  return !(tag === TAG_Uninitialized || tag === TAG_Root || tag === TAG_Workspace);
}

class PackageCollector implements Value {
  constructor(
    readonly manager: PackageManager,
    readonly dedupe: Inline<Pinned<ArrayHashMap<u32, true>>>,
    readonly queue: Inline<Pinned<VecDeque<Pinned<QueueItem>, Records<QueueItem>>>>,
    readonly packagePaths: Inline<Pinned<ArrayHashMap<u32, PackagePath>>>,
  ) {}

  static init(manager: PackageManager): PackageCollector {
    "use inline";
    return new PackageCollector(
      manager,
      /* dedupe */ ArrayHashMap.new<u32, true, AutoContext, typeof AutoContext>(AutoContext),
      /* queue */ VecDeque.default_2(),
      ArrayHashMap.new<u32, PackagePath, AutoContext, typeof AutoContext>(AutoContext),
    );
  }

  /** Queues the package `depId` resolves to, unless it was queued before. */
  enqueue(this: Pinned<PackageCollector>, pkgPath: Lasting<u32[]>, depPath: Lasting<u32[]>, depId: u32): true | ThrownInstallErrorError {
    const pkgId = this.manager.lockfile.buffers.resolutions.room[depId];
    if (pkgId === invalid_package_id || pinned(this.dedupe.getOrPutVecTrue(pkgId)).foundExisting) return true;
    const all = pinned(new Vec<u32>());
    all.add(pkgPath);
    all.pushAll(pkgId);
    const vec = pinned(new Vec<u32>());
    vec.add(depPath);
    vec.pushAll(depId);
    this.queue.all.push(new QueueItem(pkgId, all.moved(), vec.moved()));
    return true;
  }

  /** The dependencies of the root package, then those of the workspace packages. */
  collectAllPackages(this: Pinned<PackageCollector>): true | ThrownInstallErrorError {
    const pkgs = this.manager.lockfile.packages;
    const all = multiArrayListItemsDependencies(pkgs);
    for (let pkgId = 0; pkgId < all.length; pkgId++) {
      const deps = all[pkgId];
      if (pkgId !== 0 && multiArrayListItemsResolution(pkgs)[pkgId].tag !== TAG_Workspace) continue;
      const from = deps.off;
      const end = deps.end();
      for (let depId = from; depId < end; depId++) {
        const result = this.enqueue([pkgId >>> 0], [], depId);
        if (result instanceof ThrownInstallErrorError) return result;
      }
    }
    return true;
  }

  collectUpdatePackages(this: Pinned<PackageCollector>): true | ThrownInstallErrorError {
    const manager = this.manager;
    const pkgs = manager.lockfile.packages;
    const resolutions = manager.lockfile.buffers.resolutions.all();
    for (const req of manager.updateRequests) {
      if (req.packageId >= pkgs.len) continue;
      const end = pkgs.len;
      for (let pkgId = 0; pkgId < end; pkgId++) {
        const tag = multiArrayListItemsResolution(pkgs)[pkgId].tag;
        if (!(tag === TAG_Root || tag === TAG_Workspace)) continue;
        const deps = multiArrayListItemsDependencies(pkgs)[pkgId];
        const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([deps.off, deps.end()]);
        const from = ref.value[0];
        const refEnd = ref.value[1];
        let depId: u32 | null = null;
        for (let item = from; item < refEnd; item++) {
          if (resolutions[item] === req.packageId) {
            depId = item;
            break;
          }
        }
        if (depId !== null) {
          const enqueue = this.enqueue([pkgId >>> 0], [], depId);
          if (enqueue instanceof ThrownInstallErrorError) return enqueue;
          break;
        }
      }
    }
    return true;
  }

  collectSeededPackages(this: Pinned<PackageCollector>, seeds: Lasting<u32[]>): true | ThrownInstallErrorError {
    if (seeds.length === 0) return true;
    const pkgs = this.manager.lockfile.packages;
    const resolutions = this.manager.lockfile.buffers.resolutions.all();
    const wanted = pinned(DynamicBitSet.initEmpty(pkgs.len));
    for (const seed of seeds) if (seed < pkgs.len) wanted.set(seed);
    const all = multiArrayListItemsDependencies(pkgs);
    for (let parent = 0; parent < all.length; parent++) {
      const deps = all[parent];
      const from = deps.off;
      const end = deps.end();
      for (let depId = from; depId < end; depId++) {
        const target = resolutions[depId];
        if (target !== invalid_package_id && wanted.isSet(target)) {
          const result = this.enqueue([parent >>> 0], [], depId);
          if (result instanceof ThrownInstallErrorError) return result;
        }
      }
    }
    return true;
  }

  processQueue(this: Pinned<PackageCollector>): true | ThrownInstallErrorError {
    const pkgs = this.manager.lockfile.packages;
    for (;;) {
      const item = this.queue.popFrontRecords<Pinned<QueueItem>>();
      if (item === null) break;
      const pkgDeps = multiArrayListItemsDependencies(pkgs)[item.pkgId];
      const from = pkgDeps.off;
      const end = pkgDeps.end();
      for (let depId = from; depId < end; depId++) {
        const result = this.enqueue(item.pkgPath.all(), item.depPath.all(), depId);
        if (result instanceof ThrownInstallErrorError) return result;
      }
      if (isScannableResolution(multiArrayListItemsResolution(pkgs)[item.pkgId].tag))
        this.packagePaths.putU32(
          item.pkgId,
          new PackagePath(item.pkgPath.all(), item.depPath.all()),
          autoContextHash_U32,
          autoContextEql_U32,
        );
    }
    return true;
  }
}

class QueueItem implements Value {
  constructor(
    public pkgId: u32,
    readonly pkgPath: Inline<Pinned<Vec<u32>>>,
    readonly depPath: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): QueueItem {
    return new QueueItem(this.pkgId, this.pkgPath.moved(), this.depPath.moved());
  }

  become(this: Pinned<QueueItem>, other: QueueItem): void {
    this.pkgId = other.pkgId;
    this.pkgPath.become(other.pkgPath);
    this.depPath.become(other.depPath);
  }
}

const Z: Bytes = zStrFromSliceWithNul(letters("--no-install\u0000"));

function buildPackageJson(manager: PackageManager, packagePaths: Pinned<ArrayHashMap<u32, PackagePath>>): Bytes | ThrownInstallErrorError {
  const jsonBuf = pinned(new Buf());
  const pkgs = manager.lockfile.packages;
  const pkgNames = multiArrayListItemsName(pkgs);
  const pkgResolutions = multiArrayListItemsResolution(pkgs);
  const stringBuf = manager.lockfile.buffers.stringBytes.bytes();
  const jsonOpts = jsonFormatterUTF8OptionsDefault();
  jsonBuf.addShort(0xa5bn, 2);
  const resolved = pinned(new Buf());
  const version = pinned(new Buf());
  const tarball = pinned(new Buf());
  const requestedRange = pinned(new Buf());
  let first: boolean = true;
  const all = packagePaths.getKeys();
  const values = packagePaths.getValues<PackagePath, Vec<PackagePath>, PackagePath>();
  const count = Math.min(all.length, values.length);
  for (let i = 0; i < count; i++) {
    const pkgId = all[i];
    const paths = values[i];
    const depId = paths.depPath.length > 0 ? paths.depPath[paths.depPath.length - 1] : invalid_dependency_id;
    const pkgName = pkgNames[pkgId];
    const pkgRes = pkgResolutions[pkgId];
    if (!first) jsonBuf.addShort(0xa2cn, 2);
    resolved.length = 0;
    version.length = 0;
    tarball.length = 0;
    requestedRange.length = 0;
    if (pkgRes.tag === TAG_Npm) {
      const npm = pkgRes.npm();
      version.addText(formatted(f => npm.version.fmt(stringBuf).fmt(f)));
      appendWithoutUrlUserinfo(tarball, stringSlice(npm.url, stringBuf));
    } else {
      const tag = pkgRes.tag;
      if (tag === TAG_Folder) resolved.addShort(0x3a656c6966n, 5);
      resolved.addText(displayed(pkgRes.fmtUrl(stringBuf)));
      appendWithoutUrlCredentials(version, resolved.bytes());
      if (tag === TAG_Github) {
        const repository = pkgRes.github();
        const commit = stringIsEmpty(repository.resolved)
          ? stringSlice(repository.committish, stringBuf)
          : repositoryResolvedCommit(repository, stringBuf);
        appendWithoutUrlCredentials(tarball, allocGithubUrlForRef(manager, repository, commit).bytes());
      } else if (tag === TAG_LocalTarball || tag === TAG_RemoteTarball) {
        tarball.add(version.bytes());
      }
    }
    if (depId === invalid_dependency_id) {
      requestedRange.add(version.bytes());
    } else {
      appendWithoutUrlCredentials(
        requestedRange,
        stringSlice(manager.lockfile.buffers.dependencies.room[depId].version.literal, stringBuf),
      );
    }
    const formatter = new Formatter();
    formatJsonStringUtf8(stringSlice(pkgName, stringBuf), jsonOpts).fmt(formatter);
    const formatter2 = new Formatter();
    formatJsonStringUtf8(version.bytes(), jsonOpts).fmt(formatter2);
    const formatter3 = new Formatter();
    formatJsonStringUtf8(requestedRange.bytes(), jsonOpts).fmt(formatter3);
    const formatter4 = new Formatter();
    formatJsonStringUtf8(tarball.bytes(), jsonOpts).fmt(formatter4);
    jsonBuf.addText('  {\n    "name": ');
    jsonBuf.addText(formatter.text);
    jsonBuf.addText(',\n    "version": ');
    jsonBuf.addText(formatter2.text);
    jsonBuf.addText(',\n    "requestedRange": ');
    jsonBuf.addText(formatter3.text);
    jsonBuf.addText(',\n    "tarball": ');
    jsonBuf.addText(formatter4.text);
    jsonBuf.addShort(0x7d20200an, 4);
    first = false;
  }
  jsonBuf.addShort(0x5d0an, 2);
  return jsonBuf.bytes();
}

const SCANNER_ENTRY_SOURCE: Bytes = bytesOf(
  'import fs from "node:fs";\n\nconst scannerModuleName = __SCANNER_MODULE__;\nconst suppressError = __SUPPRESS_ERROR__;\n\ntype IPCMessage =\n  | { type: "result"; advisories: Bun.Security.Advisory[] }\n  | { type: "error"; code: "MODULE_NOT_FOUND"; module: string }\n  | { type: "error"; code: "INVALID_VERSION"; message: string }\n  | { type: "error"; code: "SCAN_FAILED"; message: string };\n\n// Two pipes for IPC:\n// - fd 3: output - child writes response here\n// - fd 4: input - child reads JSON package list here (reads until EOF)\nconst IPC_OUTPUT_FD = 3;\nconst IPC_INPUT_FD = 4;\n\nfunction sendAndExit(message: IPCMessage): never {\n  const data = JSON.stringify(message);\n  for (let remaining = data; remaining.length > 0;) {\n    const written = fs.writeSync(IPC_OUTPUT_FD, remaining);\n    if (written === 0) {\n      console.error("Failed to write to IPC pipe");\n      process.exit(1);\n    }\n    remaining = remaining.slice(written);\n  }\n  fs.closeSync(IPC_OUTPUT_FD);\n  process.exit(message.type === "error" ? 1 : 0);\n}\n\n// Read packages JSON from fd 4 (reads until EOF when parent closes the pipe)\nlet packages: Bun.Security.Package[];\nlet packagesJson: string = "";\n\ntry {\n  packagesJson = await Bun.file(IPC_INPUT_FD).text();\n} catch (error) {\n  const message = `Failed to read packages from FD ${IPC_INPUT_FD}: ${error instanceof Error ? error.message : String(error)}`;\n  sendAndExit({\n    type: "error",\n    code: "SCAN_FAILED",\n    message,\n  });\n}\n\ntry {\n  packages = JSON.parse(packagesJson);\n  if (!Array.isArray(packages)) {\n    throw new Error("Expected packages to be an array");\n  }\n} catch (error) {\n  const message = `Failed to parse packages JSON: ${error instanceof Error ? error.message : String(error)}`;\n  sendAndExit({\n    type: "error",\n    code: "SCAN_FAILED",\n    message,\n  });\n}\n\nlet scanner: Bun.Security.Scanner;\n\ntry {\n  scanner = (await import(scannerModuleName)).scanner;\n} catch (error) {\n  if (typeof error === "object" && error !== null && "code" in error && error.code === "ERR_MODULE_NOT_FOUND") {\n    if (!suppressError) {\n      const msg = `\\x1b[31merror: \\x1b[0mFailed to import security scanner: \\x1b[1m\'${scannerModuleName}\'`;\n      console.error(msg);\n    }\n\n    sendAndExit({\n      type: "error",\n      code: "MODULE_NOT_FOUND",\n      module: scannerModuleName,\n    });\n  } else {\n    sendAndExit({\n      type: "error",\n      code: "SCAN_FAILED",\n      message: error instanceof Error ? error.message : String(error),\n    });\n  }\n}\n\ntry {\n  if (typeof scanner !== "object" || scanner === null || typeof scanner.version !== "string") {\n    throw new Error("Security scanner must export a \'scanner\' object with a version property");\n  }\n\n  if (scanner.version !== "1") {\n    sendAndExit({\n      type: "error",\n      code: "INVALID_VERSION",\n      message: `Security scanner must be version 1, got version ${scanner.version}`,\n    });\n  }\n\n  if (typeof scanner.scan !== "function") {\n    throw new Error(`scanner.scan is not a function, got ${typeof scanner.scan}`);\n  }\n\n  const result = await scanner.scan({ packages });\n\n  if (!Array.isArray(result)) {\n    throw new Error("Security scanner must return an array of advisories");\n  }\n\n  sendAndExit({ type: "result", advisories: result });\n} catch (error) {\n  if (!suppressError) {\n    console.error(error);\n  }\n\n  sendAndExit({\n    type: "error",\n    code: "SCAN_FAILED",\n    message: error instanceof Error ? error.message : "Unknown error occurred",\n  });\n}\n',
);

function replaceFirst(source: Bytes, placeholder: Bytes, with_: Bytes): Buf {
  "use inline";
  const index = indexOf(source, placeholder)!;
  return concat(cut(source, 0, index), with_, cut(source, index + placeholder.length));
}

function attemptSecurityScan(
  manager: PackageManager,
  securityScanner: Bytes,
  scanAll: boolean,
  seeds: Lasting<u32[]>,
  originalCwd: Bytes,
  isRetry: boolean,
): ScanAttemptResult | ThrownInstallErrorError {
  if (manager.options.logLevel === LogLevel.Verbose) {
    printTintedTo(Destination.Stderr, c => `${c.d}[SecurityProvider]${c.r} Running at '${asUtf8(securityScanner)}'\n`);
    const p02 = FileSystem.get().topLevelDir();
    printTintedTo(Destination.Stderr, c => `${c.d}[SecurityProvider]${c.r} top_level_dir: '${asUtf8(p02)}'\n`);
    printTintedTo(Destination.Stderr, c => `${c.d}[SecurityProvider]${c.r} original_cwd: '${asUtf8(originalCwd)}'\n`);
  }
  const startTime = milliTimestamp();
  const finder = new ScannerFinder(manager, securityScanner);
  const result = finder.validateNotInWorkspaces();
  if (result instanceof ThrownInstallErrorError) return result;
  // After a partial install, the package might exist but not be in the lockfile yet
  // In that case, we'll get null here but should still try to run the scanner
  const securityScannerPkgId = finder.findInRootDependencies();
  // Suppress JavaScript error output unless in verbose mode
  const suppressErrorOutput = manager.options.logLevel !== LogLevel.Verbose;
  const collector = pinned(PackageCollector.init(manager));
  if (scanAll) {
    const collectAllPackages = collector.collectAllPackages();
    if (collectAllPackages instanceof ThrownInstallErrorError) return collectAllPackages;
  } else {
    const collectUpdatePackages = collector.collectUpdatePackages();
    if (collectUpdatePackages instanceof ThrownInstallErrorError) return collectUpdatePackages;
    const collectSeededPackages = collector.collectSeededPackages(seeds);
    if (collectSeededPackages instanceof ThrownInstallErrorError) return collectSeededPackages;
  }
  const processQueue = collector.processQueue();
  if (processQueue instanceof ThrownInstallErrorError) return processQueue;
  // Releases the collector's `&PackageManager` before `SecurityScanSubprocess` takes `&mut`.
  const packagePaths = collector.packagePaths;
  const jsonData = buildPackageJson(manager, packagePaths);
  if (jsonData instanceof ThrownInstallErrorError) return jsonData;
  const packagesScanned = packagePaths.count();
  const suppress = suppressErrorOutput ? letters("true") : letters("false");
  const code = pinned(replaceFirst(SCANNER_ENTRY_SOURCE, letters("__SUPPRESS_ERROR__"), suppress));
  // The scanner's name is substituted last, so a placeholder inside the name is never replaced.
  const quoted = pinned(new Buf());
  quoted.addText(displayed(formatJsonStringUtf8(securityScanner, jsonFormatterUTF8OptionsDefault())));
  const code2 = pinned(replaceFirst(code.bytes(), letters("__SCANNER_MODULE__"), quoted.bytes()));
  const eventLoopHandle = manager.eventLoop;
  const scanner = new SecurityScanSubprocess(
    manager,
    eventLoopHandle,
    code2.bytes(),
    jsonData,
    /* process */ null,
    /* ipcReader */ PosixBufferedReader.init().moved(),
    /* ipcData */ new Buf(),
    /* hasReceivedIpc */ false,
    /* exitStatus */ null,
    /* remainingFds */ 0,
    /* jsonWriter */ null,
  );
  try {
    const spawn = scanner.spawn();
    if (spawn instanceof ThrownInstallErrorError) return spawn;
    flush();
    while (!scanner.isDone()) eventLoopHandleTick(scanner.manager.eventLoop, null);
    const handleResults = scanner.handleResults(packagePaths, startTime, packagesScanned, securityScanner, securityScannerPkgId, isRetry);
    if (handleResults instanceof ThrownInstallErrorError) return handleResults;
    return handleResults;
  } finally {
    scanner.dropSelf();
  }
}

export class SecurityScanSubprocess {
  constructor(
    readonly manager: PackageManager,
    readonly eventLoopHandle: EventLoopHandle,
    readonly code: Bytes,
    public jsonData: Bytes,
    public process: Pinned<ProcessHandle> | null,
    readonly ipcReader: Inline<Pinned<PosixBufferedReader>>,
    readonly ipcData: Inline<Pinned<Buf>>,
    public hasReceivedIpc: boolean,
    public exitStatus: Status | null,
    public remainingFds: i8,
    public jsonWriter: StaticPipeWriter | null,
  ) {}

  dropSelf(): void {
    const process2 = this.process;
    if (process2 !== null) dropProcessHandle(process2);
    dropPosixBufferedReader(this.ipcReader);
    const jsonWriter = this.jsonWriter;
    if (jsonWriter !== null) dropStaticPipeWriterBoxU8s(jsonWriter);
  }

  spawn(): true | ThrownInstallErrorError {
    this.ipcData.become(new Buf());
    const owner = Owner.new(PollTag.SecurityScanReader, this);
    this.ipcReader.setOwner(owner);
    // Two extra pipes for communicating with the scanner subprocess:
    // - fd 3: child writes JSON response, parent reads
    // - fd 4: parent writes packages JSON, child reads until EOF
    //
    // We can't inline the packages JSON into the code string because it can exceed
    // command-line length limits (>1MB), and we can't use stdin because scanners
    // may need stdin for their own setup (e.g. interactive prompts).
    let execPath: Bytes;
    try {
      execPath = selfExePath();
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    // Like a lifecycle script, it gets the environment that the install resolved, with no
    // `.env` file on top.
    let code: Bytes;
    try {
      code = newCString(this.code);
    } catch (e) {
      if (!(e instanceof ThrownNulError)) throw e;
      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidCharacter });
    }
    const argv = pinned(vecOf([execPath, Z, zStrFromSliceWithNul(letters("--no-env-file\u0000"))]));
    const storeFlag = caStoreFlag();
    if (storeFlag !== null) argv.push(storeFlag);
    argv.pushAll(zStrFromSliceWithNul(letters("-e\u0000")), zStrFromCstr(untilNul(code)));
    const env = envMut(this.manager);
    // Set in the process environment after the loader copied it.
    if (isEnabled()) env.map.put(letters("BUN_FEATURE_FLAG_NO_ORPHANS"), letters("1"));
    const envp = env.map.toEnvp();
    return this.spawnPosix(argv.all(), envp.asList());
  }

  /**
   * Posix fd 4: .buffer stdio creates a nonblocking socketpair inside the
   * spawn machinery. The child's end is dup'd to fd 4 and closed in the
   * parent by spawn's to_close_at_end list. The parent's
   * end comes back via spawned.extra_pipes.
   */
  spawnPosix(argv: Lasting<Bytes[]>, envp: Lasting<(Bytes | null)[]>): true | ThrownInstallErrorError {
    let result: [Fd, Fd];
    try {
      result = pipe();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError({ kind: ErrorKind.IPCPipeFailed });
    }
    const ipcRead = pinned(File.fromFd(result[0]));
    const ipcWrite = pinned(File.fromFd(result[1]));
    let ipcReadLives = true;
    try {
      let ipcWriteLives = true;
      try {
        // fd 3: child inherits write end
        // fd 4: socketpair, parent's end in extra_pipes
        const extraFds: Lasting<Stdio[]> = [
          { kind: SpawnProcessStdioKind.Pipe, value: ipcWrite.handle },
          { kind: SpawnProcessStdioKind.Buffer },
        ];
        const stdout: Stdio = { kind: SpawnProcessStdioKind.Inherit };
        const stderr: Stdio = { kind: SpawnProcessStdioKind.Inherit };
        const stdin: Stdio = { kind: SpawnProcessStdioKind.Inherit };
        const spawnOptions = pinned(
          new SpawnOptions(
            stdin,
            stdout,
            stderr,
            /* ipc */ null,
            extraFds,
            /* cwd */ kept(FileSystem.get().topLevelDir()),
            /* detached */ false,
            /* uid */ null,
            /* gid */ null,
            /* argv0 */ null,
            /* stream */ true,
            /* sync */ false,
            /* canBlockEntireThreadToReduceCpuUsageInFastPath */ false,
            /* noSigpipe */ true,
            /* newProcessGroup */ false,
            /* ptySlaveFd */ -1,
            /* linuxPdeathsig */ null,
            /* cgroupFd */ null,
          ),
        );
        let spawned: Pinned<SpawnResult>;
        try {
          try {
            let spawnResult: Pinned<SpawnResult> | ThrownSysErrorError;
            try {
              spawnResult = spawnProcessZ(spawnOptions, argv, envp);
            } catch (e) {
              if (!(e instanceof ThrownSpawnErrorError)) throw e;
              return new ThrownInstallErrorError(errorFromSpawnErrorError(e.error));
            }
            if (spawnResult instanceof ThrownSysErrorError) throw spawnResult;
            spawned = spawnResult;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownSystemErrno(e.error.toZigErr());
          }
        } catch (e) {
          if (!(e instanceof ThrownSystemErrno)) throw e;
          return new ThrownInstallErrorError(errorFromSystemErrno(e.error));
        }
        let x4Lives = true;
        try {
          ipcWriteLives = false;
          ipcWrite.drop();
          failureOf(() => setNonblocking(ipcRead.handle), ThrownSysErrorError);
          this.ipcReader.updateFlags(f => {
            f.value |= READER_FLAGS_NONBLOCKING;
          });
          const jsonPipe = extraPipeIntoOwned(spawned.extraPipes.swapRemove(1));
          x4Lives = false;
          ipcReadLives = false;
          const finishSpawn = this.finishSpawn(spawned, ipcRead, jsonPipe);
          if (finishSpawn instanceof ThrownInstallErrorError) return finishSpawn;
          return true;
        } finally {
          if (x4Lives) dropSpawnResult(spawned);
        }
      } finally {
        if (ipcWriteLives) ipcWrite.drop();
      }
      unreachable();
    } finally {
      if (ipcReadLives) ipcRead.drop();
    }
    unreachable();
  }

  /**
   * Common post-spawn setup: start the fd 3 reader, attach the process,
   * start the fd 4 JSON writer, and begin watching for exit.
   */
  finishSpawn(spawned: Pinned<SpawnResult>, ipcRead: Pinned<File>, jsonStdio: Pinned<File> | null): true | ThrownInstallErrorError {
    let spawnedLives = true;
    try {
      let ipcReadLives = true;
      try {
        let jsonStdioLives = true;
        try {
          const jsonSource = this.jsonData;
          this.jsonData = NOTHING;
          // ipc_reader (fd 3) + json_writer (fd 4)
          this.remainingFds = 2;
          const eventLoop = this.eventLoopHandle;
          let result: ReadResult;
          try {
            try {
              ipcReadLives = false;
              result = this.ipcReader.startExclusivePipe(ipcRead);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              throw new ThrownSystemErrno(e.error.toZigErr());
            }
          } catch (e) {
            if (!(e instanceof ThrownSystemErrno)) throw e;
            return new ThrownInstallErrorError(errorFromSystemErrno(e.error));
          }
          this.onReadResult(result);
          spawnedLives = false;
          const process = spawnResultToProcessHandle(spawned, eventLoop);
          let processLives = true;
          try {
            const owner = Owner.new(PollTag.SecurityScanWriter, this);
            jsonStdioLives = false;
            const writer = StaticPipeWriter.create(owner, jsonStdio, jsonSource);
            let writerLives = true;
            try {
              let state: PipeState | ThrownSysErrorError;
              try {
                writerLives = false;
                this.jsonWriter = writer;
                state = this.jsonWriter.start(eventLoop);
              } catch (e) {
                if (!(e instanceof ThrownSysErrorError)) throw e;
                state = e;
              }
              if (!(state instanceof ThrownSysErrorError)) {
                this.onWriterState(state);
              } else {
                errGeneric("Failed to start security scanner JSON pipe writer: {}", [displayed(state.error)]);
                return new ThrownInstallErrorError({ kind: ErrorKind.JSONPipeWriterFailed });
              }
              const handler = ProcessExit.new<SecurityScanSubprocess>(ProcessExitKind.SecurityScan, this);
              process.value.value.setExitHandler(handler);
              const rusage: Gc<Ref<i64>> = new Ref<i64>(0n);
              let pendingExit: PendingExit | null | ThrownSysErrorError;
              try {
                processLives = false;
                this.process = process;
                pendingExit = Process.watchOrReap(this.process.value, rusage);
              } catch (e) {
                if (!(e instanceof ThrownSysErrorError)) throw e;
                pendingExit = e;
              }
              if (!(!(pendingExit instanceof ThrownSysErrorError) && pendingExit === null)) {
                if (!(pendingExit instanceof ThrownSysErrorError) && pendingExit !== null) pendingExit.dispatch(rusage.value);
                else return new ThrownInstallErrorError({ kind: ErrorKind.ProcessWatchFailed });
              }
              return true;
            } finally {
              if (writerLives) dropStaticPipeWriterBoxU8s(writer);
            }
          } finally {
            if (processLives) dropProcessHandle(process);
          }
        } finally {
          if (jsonStdioLives && jsonStdio !== null) jsonStdio.drop();
        }
        unreachable();
      } finally {
        if (ipcReadLives) ipcRead.drop();
      }
      unreachable();
    } finally {
      if (spawnedLives) dropSpawnResult(spawned);
    }
    unreachable();
  }

  onWriterIo(event: IoEvent): void {
    const writer = this.jsonWriter;
    if (writer !== null) this.onWriterState(writer.onIo(event));
  }

  onWriterState(state: PipeState): void {
    "use inline";
    if (state === PipeState.Closed) {
      const old = this.jsonWriter;
      if (old !== null) dropStaticPipeWriterBoxU8s(old);
      this.jsonWriter = null;
      this.remainingFds = ((this.remainingFds - 1) << 24) >> 24;
    }
  }

  isDone(): boolean {
    "use inline";
    return this.exitStatus !== null && this.remainingFds === 0;
  }

  onIo(event: IoEvent): void {
    const result = this.ipcReader.readChunks(event, (chunk, given) => {
      let bytes: Bytes;
      switch (chunk.kind) {
        case ChunkKind.Scratch:
          bytes = chunk.value;
          break;
        case ChunkKind.Buffer:
          bytes = chunk.value.bytes();
          break;
        case ChunkKind.Owned:
          bytes = chunk.value.bytes();
          break;
      }
      this.ipcData.add(bytes);
      return true;
    });
    this.onReadResult(result);
  }

  onReadResult(result: ReadResult): void {
    switch (result.kind) {
      case ReadResultKind.Pending:
        return;
      case ReadResultKind.Done:
        break;
      case ReadResultKind.Err: {
        const err = result.value;
        errGeneric("Failed to read security scanner IPC: {}", [displayed(err)]);
        break;
      }
    }
    this.hasReceivedIpc = true;
    this.remainingFds = ((this.remainingFds - 1) << 24) >> 24;
  }

  onProcessExit(status: Status, given: Rusage): void {
    this.exitStatus = status;
    if (!this.hasReceivedIpc) {
      // The JSON may still be in the pipe, so drain it. Only EOF tears down the reader's
      // poll.
      // fd == INVALID falls through to the spec teardown below:
      // the reader was never started (or already torn down), so
      // it will not report — decrement here or the wait for `isDone` hangs.
      const fd = this.ipcReader.getFd();
      if (fd !== FD_INVALID) {
        let sawEof: boolean = false;
        const buf = zeros(4096);
        let spins: u32 = 0;
        for (;;) {
          const result = caught(() => read(fd, buf), ThrownSysErrorError);
          if (!(result instanceof ThrownSysErrorError) && result === 0) {
            sawEof = true;
            break;
          }
          if (!(result instanceof ThrownSysErrorError)) {
            const n = result as usize;
            this.ipcData.add(cut(buf, 0, n));
            spins = 0;
          } else {
            if (!(result instanceof ThrownSysErrorError)) unreachable();
            if (result.error.getErrno() === SystemErrno.EAGAIN) {
              // Bounded spin only — if we don't converge
              // to EOF here, fall through to the poll
              // path below instead of busy-looping.
              spins = (spins + 1) >>> 0;
              if (spins > 64) break;
              continue;
            }
            break;
          }
        }
        this.hasReceivedIpc = this.ipcData.length !== 0;
        if (!sawEof) return;
      }
      this.ipcReader.deinit();
      this.remainingFds = ((this.remainingFds - 1) << 24) >> 24;
    }
  }

  handleResults(
    packagePaths: Pinned<ArrayHashMap<u32, PackagePath>>,
    startTime: i64,
    packagesScanned: usize,
    securityScanner: Bytes,
    securityScannerPkgId: u32 | null,
    isRetry: boolean,
  ): ScanAttemptResult | ThrownInstallErrorError {
    const exitStatus = this.exitStatus;
    const status = exitStatus !== null ? cloneStatus(exitStatus) : null;
    if (status === null) {
      errGeneric("Security scanner terminated without an exit status. This is a bug in Bun.");
      return new ThrownInstallErrorError({ kind: ErrorKind.SecurityScannerProcessFailedWithoutExitStatus });
    }
    if (this.ipcData.length === 0) {
      if (status.kind === StatusKind.Exited) {
        errGeneric("Security scanner exited with code {} without sending data", [`${status.value.code}`]);
      } else if (status.kind === StatusKind.Signaled) {
        const sig = status.value;
        errGeneric("Security scanner terminated by signal {} without sending data", [signalName(sig)]);
      } else {
        errGeneric("Security scanner terminated abnormally without sending data");
      }
      return new ThrownInstallErrorError({ kind: ErrorKind.NoSecurityScanData });
    }
    const jsonSource = pinned(Source.initPathStringString("ipc-message.json", this.ipcData.bytes()));
    const tempLog = Log.init();
    const parsed = ParsedJson.parseJson(jsonSource, tempLog);
    if (parsed instanceof ThrownParsersErrorError) {
      errGeneric("Security scanner sent invalid JSON: {}", [errorName(parsed.error)]);
      if (this.ipcData.length < 1000) errGeneric("Response: {}", [asUtf8(this.ipcData.bytes())]);
      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidIPCMessage });
    }
    const jsonExpr = parsed.root;
    if (jsonExpr.data.kind !== DataKind.EObjectJSON) {
      errGeneric("Security scanner IPC message must be a JSON object");
      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidIPCFormat });
    }
    const typeExpr = jsonExpr.get(letters("type"));
    if (typeExpr === null) {
      errGeneric("Security scanner IPC message missing 'type' field");
      return new ThrownInstallErrorError({ kind: ErrorKind.MissingIPCType });
    }
    const typeStr = typeExpr.asUtf8StringLiteral();
    if (typeStr === null) {
      errGeneric("Security scanner IPC 'type' must be a string");
      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidIPCType });
    }
    if (isText(typeStr, "error")) {
      const codeExpr = jsonExpr.get(letters("code"));
      if (codeExpr === null) {
        errGeneric("Security scanner error missing 'code' field");
        return new ThrownInstallErrorError({ kind: ErrorKind.MissingErrorCode });
      }
      const codeStr = codeExpr.asUtf8StringLiteral();
      if (codeStr === null) {
        errGeneric("Security scanner error 'code' must be a string");
        return new ThrownInstallErrorError({ kind: ErrorKind.InvalidErrorCode });
      }
      if (isText(codeStr, "MODULE_NOT_FOUND")) {
        // Only the first attempt installs it, and only a dependency of the root.
        if (!isRetry && securityScannerPkgId !== null) return { kind: ScanAttemptResultKind.NeedsInstall, value: securityScannerPkgId };
        if (!isPackagePath(securityScanner)) {
          errGeneric(
            "Security scanner '{}' is configured in bunfig.toml but the file could not be found.\n  <d>Please check that the file exists and the path is correct.<r>",
            [asUtf8(securityScanner)],
          );
        } else if (isRetry) {
          errGeneric(
            "Security scanner '{}' could not be found after installation attempt.\n  <d>If this is a local file, please check that the file exists and the path is correct.<r>",
            [asUtf8(securityScanner)],
          );
        } else {
          errGeneric(
            "Security scanner '{}' is configured in bunfig.toml but is not installed.\n  <d>To install it, run: bun add --dev {}<r>",
            [asUtf8(securityScanner), asUtf8(securityScanner)],
          );
        }
        return new ThrownInstallErrorError(
          isRetry ? { kind: ErrorKind.SecurityScannerNotFound } : { kind: ErrorKind.SecurityScannerNotInDependencies },
        );
      }
      let what: string;
      let err: InstallErrorError;
      if (isText(codeStr, "INVALID_VERSION")) {
        what = "error";
        err = { kind: ErrorKind.InvalidScannerVersion };
      } else if (isText(codeStr, "SCAN_FAILED")) {
        what = "failed";
        err = { kind: ErrorKind.ScannerFailed };
      } else {
        errGeneric("Unknown security scanner error code: {}", [asUtf8(codeStr)]);
        return new ThrownInstallErrorError({ kind: ErrorKind.UnknownErrorCode });
      }
      const msg = jsonExpr.get(letters("message"));
      if (msg !== null) {
        const msgStr = msg.asUtf8StringLiteral();
        if (msgStr !== null) errGeneric("Security scanner {}: {}", [what, asUtf8(msgStr)]);
      }
      return new ThrownInstallErrorError(err);
    }
    if (!isText(typeStr, "result")) {
      errGeneric("Unknown security scanner message type: {}", [asUtf8(typeStr)]);
      return new ThrownInstallErrorError({ kind: ErrorKind.UnknownMessageType });
    }
    // if we got here then we got a result message so we can continue like normal
    const duration = wrapI64(milliTimestamp() - startTime);
    if (this.manager.options.logLevel === LogLevel.Verbose) {
      if (status.kind === StatusKind.Exited) {
        const code = status.value.code;
        const p = code === 0 ? "Completed" : "Failed";
        printTintedTo(Destination.Stderr, c => `${c.d}[SecurityProvider]${c.r} ${p} with exit code ${code} [${duration}ms]\n`);
      } else if (status.kind === StatusKind.Signaled) {
        const sig = status.value;
        const p = signalName(sig);
        printTintedTo(Destination.Stderr, c => `${c.d}[SecurityProvider]${c.r} Terminated by signal ${p} [${duration}ms]\n`);
      } else if (enableColorFor(Destination.Stderr)) {
        printTo(Destination.Stderr, `\u001b[2m[SecurityProvider]\u001b[0m Completed with unknown status [${duration}ms]\n`);
      } else {
        printTo(Destination.Stderr, `[SecurityProvider] Completed with unknown status [${duration}ms]\n`);
      }
    } else if ((this.manager.options.logLevel as LogLevel) !== LogLevel.Silent && duration >= 1000n) {
      const maybeHourglass = enableAnsiColorsStderr() ? "\xe2\x8f\xb3" : "";
      const p = packagesScanned === 1 ? "" : "s";
      const p2 = securityScanner;
      printTintedTo(
        Destination.Stderr,
        c => `${c.d}${maybeHourglass}[${asUtf8(p2)}] Scanning ${packagesScanned} package${p} took ${duration}ms${c.r}\n`,
      );
    }
    const advisoriesExpr = jsonExpr.get(letters("advisories"));
    if (advisoriesExpr === null) {
      errGeneric("Security scanner result missing 'advisories' field");
      return new ThrownInstallErrorError({ kind: ErrorKind.MissingAdvisoriesField });
    }
    const advisories = parseSecurityAdvisoriesFromExpr(this.manager, advisoriesExpr, packagePaths);
    if (advisories instanceof ThrownInstallErrorError) return advisories;
    if (!statusIsOk(status)) {
      if (status.kind === StatusKind.Exited) {
        const code = status.value.code;
        if (code !== 0) {
          errGeneric("Security scanner failed with exit code: {}", [`${code}`]);
          return new ThrownInstallErrorError({ kind: ErrorKind.SecurityScannerFailed });
        }
      } else {
        if (status.kind === StatusKind.Signaled) {
          const signal = status.value;
          errGeneric("Security scanner was terminated by signal: {}", [signalName(signal)]);
          return new ThrownInstallErrorError({ kind: ErrorKind.SecurityScannerTerminated });
        }
        errGeneric("Security scanner failed");
        return new ThrownInstallErrorError({ kind: ErrorKind.SecurityScannerFailed });
      }
    }
    let fatalCount: usize = 0;
    let warnCount: usize = 0;
    for (const advisory of advisories) {
      if (advisory.level === SecurityAdvisoryLevel.Fatal) fatalCount++;
      else warnCount++;
    }
    return { kind: ScanAttemptResultKind.Success, value: new SecurityScanResults(advisories, fatalCount, warnCount) };
  }
}

function parseSecurityAdvisoriesFromExpr(
  manager: PackageManager,
  advisoriesExpr: Expr,
  packagePaths: Pinned<ArrayHashMap<u32, PackagePath>>,
): Lasting<SecurityAdvisory[]> | ThrownInstallErrorError {
  const advisoriesList = pinned(new Records<SecurityAdvisory>());
  const data = advisoriesExpr.data;
  if (data.kind !== DataKind.EArrayJSON) {
    errGeneric("Security scanner 'advisories' field must be an array, got: {}", [dataTagName(advisoriesExpr.data)]);
    return new ThrownInstallErrorError({ kind: ErrorKind.InvalidAdvisoriesFormat });
  }
  const array = data.value;
  const all = storeRefGet2(array).items();
  for (let i = 0; i < all.length; i++) {
    const itemValue = all[i];
    const fromJsonValue = Expr.fromJsonValue(itemValue, advisoriesExpr.loc);
    if (fromJsonValue.data.kind !== DataKind.EObjectJSON) {
      errGeneric("Security advisory at index {} must be an object, got: {}", [`${i}`, dataTagName(fromJsonValue.data)]);
      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidAdvisoryFormat });
    }
    const nameExpr = fromJsonValue.get(letters("package"));
    if (nameExpr === null) {
      errGeneric("Security advisory at index {} missing required 'package' field", [`${i}`]);
      return new ThrownInstallErrorError({ kind: ErrorKind.MissingPackageField });
    }
    const nameStrTemp = nameExpr.asUtf8StringLiteral();
    if (nameStrTemp === null) {
      errGeneric("Security advisory at index {} 'package' field must be a string", [`${i}`]);
      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidPackageField });
    }
    if (nameStrTemp.length === 0) {
      errGeneric("Security advisory at index {} 'package' field cannot be empty", [`${i}`]);
      return new ThrownInstallErrorError({ kind: ErrorKind.EmptyPackageField });
    }
    const nameStr = kept(nameStrTemp);
    const f = (field: string, err: InstallErrorError): Bytes | null | ThrownInstallErrorError => {
      const expr = fromJsonValue.get(bytesNear(field));
      if (expr === null) return null;
      const str = expr.asUtf8StringLiteral();
      if (str !== null) return kept(str);
      if (expr.data.kind === DataKind.ENull) return null;
      errGeneric("Security advisory at index {} '{}' field must be a string or null", [`${i}`, field]);
      return new ThrownInstallErrorError(err);
    };
    const descStr = f("description", { kind: ErrorKind.InvalidDescriptionField });
    if (descStr instanceof ThrownInstallErrorError) return descStr;
    const f2 = (field: string, err: InstallErrorError): Bytes | null | ThrownInstallErrorError => {
      const expr = fromJsonValue.get(bytesNear(field));
      if (expr === null) return null;
      const str = expr.asUtf8StringLiteral();
      if (str !== null) return kept(str);
      if (expr.data.kind === DataKind.ENull) return null;
      errGeneric("Security advisory at index {} '{}' field must be a string or null", [`${i}`, field]);
      return new ThrownInstallErrorError(err);
    };
    const urlStr = f2("url", { kind: ErrorKind.InvalidUrlField });
    if (urlStr instanceof ThrownInstallErrorError) return urlStr;
    const levelExpr = fromJsonValue.get(letters("level"));
    if (levelExpr === null) {
      errGeneric("Security advisory at index {} missing required 'level' field", [`${i}`]);
      return new ThrownInstallErrorError({ kind: ErrorKind.MissingLevelField });
    }
    const levelStr = levelExpr.asUtf8StringLiteral();
    if (levelStr === null) {
      errGeneric("Security advisory at index {} 'level' field must be a string", [`${i}`]);
      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidLevelField });
    }
    let level: SecurityAdvisoryLevel;
    if (isText(levelStr, "fatal")) {
      level = SecurityAdvisoryLevel.Fatal;
    } else if (isText(levelStr, "warn")) {
      level = SecurityAdvisoryLevel.Warn;
    } else {
      errGeneric("Security advisory at index {} 'level' field must be 'fatal' or 'warn', got: '{}'", [`${i}`, asUtf8(levelStr)]);
      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidLevelValue });
    }
    // Look up the package path for this advisory
    let pkgPath: Lasting<u32[]> | null = null;
    const pkgs = manager.lockfile.packages;
    const pkgNames = multiArrayListItemsName(pkgs);
    const stringBuf = manager.lockfile.buffers.stringBytes.bytes();
    for (let j = 0; j < pkgNames.length; j++) {
      const pkgName = pkgNames[j];
      if (isSame(stringSlice(pkgName, stringBuf), nameStr)) {
        const paths = packagePaths.getU32(j);
        if (paths !== null) {
          // Duplicate the path so it outlives the package_paths HashMap
          pkgPath = vecCopied(paths.pkgPath).all();
        }
        break;
      }
    }
    advisoriesList.push(new SecurityAdvisory(level, /* package_ */ nameStr, urlStr, /* description */ descStr, pkgPath));
  }
  return advisoriesList.all();
}
