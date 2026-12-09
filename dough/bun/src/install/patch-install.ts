"use on demand";
"use among threads";
import { Buf, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, kept } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../rust/core.ts";
import { displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { aim, aimed } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { Relaxed, letters, load64, u64, wrapU64 } from "dough";
import { AddErrorOptions, type Data, LOC_EMPTY, Log, RANGE_NONE, Range, Source, rangeData } from "../ast/index.ts";
import { escapeControlCharsFmt_BStr, escapeControlCharsFmt_RedactedBStr, forTerminal } from "../bun-core/fmt.ts";
import { crash, handleOom, handleOom2 } from "../bun-core/global.ts";
import { Destination, ENABLE_ANSI_COLORS_STDERR, errGeneric, printTintedTo } from "../bun-core/output.ts";
import { indexOf } from "../bun-core/string/immutable.ts";
import { type Fd, fdCwd, zBoxAsBytes, zBoxAsZstr, zBoxFromBytes, zStrFromBuf } from "../bun-core/util.ts";
import { ownEql2, ownHash3 } from "../common/traits.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { PreinstallState, behaviorIsRequired } from "../install-types/resolver-hooks.ts";
import { ThrownRenameError, newStagedEntry, stagedEntryPublish } from "./cache-publish.ts";
import { ThrownInstallErrorError, errorName } from "./error.ts";
import { buntaghashbufMake } from "./index.ts";
import { PatchedDep } from "./lockfile.ts";
import { Package, multiArrayListItemsMeta, multiArrayListItemsName, multiArrayListItemsResolution } from "./lockfile/package.ts";
import { dropStagedEntry } from "./members.ts";
import { ForTarballError, type NetworkTask, ThrownForTarballError, errorFromForTarballError } from "./network-task.ts";
import { InstallResultKind, Method, PackageFiles, StagingKind, installResultReport, stepName } from "./package-install.ts";
import { INBOX } from "./package-manager.ts";
import { type Id, SubjectKind, idForNpmPackage } from "./package-manager-task.ts";
import { flush } from "./package-manager/package-json-write-back.ts";
import {
  type TemporaryDirectory,
  computeCacheDirAndSubpath,
  packageManagerGetTemporaryDirectory,
} from "./package-manager/package-manager-directories.ts";
import { enqueueNetworkTask, enqueuePatchTask } from "./package-manager/package-manager-enqueue.ts";
import { determinePreinstallState, getPreinstallState, setPreinstallState } from "./package-manager/package-manager-lifecycle.ts";
import { DO_PREFETCH_RESOLVED_TARBALLS, LogLevel } from "./package-manager/package-manager-options.ts";
import { writePendingPatch } from "./package-manager/patch-package.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { generateNetworkTaskForTarball } from "./package-manager/run-tasks.ts";
import type { Tag } from "./resolution.ts";
import { patchedDependencyKeys } from "./update-transitive.ts";
import { CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { errorWriter } from "../model/core/output.ts";
import { fastRandom } from "../model/core/util.ts";
import { wake } from "../model/install/package-manager-real.ts";
import { sha1Final, sha1Init, sha1Update } from "../model/sha-hmac/sha/hashers.ts";
import { borrow } from "../model/sys/dir.ts";
import { unboundedQueuePush } from "../model/threading/unbounded-queue.ts";
import { ThrownApplyError, applyErrorFmt } from "../patch/error.ts";
import { type PatchFile, ThrownParseErrAt, parseErrFmt, parsePatchFile } from "../patch/index.ts";
import { isAbsolute } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { fromPortable } from "../paths/portable.ts";
import { ThrownResolverErrorError } from "../resolver/error.ts";
import { FileSystem } from "../resolver/index.ts";
import { type SemverStringString, builderStringHash, stringSlice } from "../semver/index.ts";
import { Dir } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { DIRECTORY, RDONLY, existsZ, openat, stat as sysStat } from "../sys/index.ts";
import { Task } from "../threading/thread-pool.ts";

export class PatchTask {
  constructor(
    readonly tempdir: TemporaryDirectory,
    readonly projectDir: Bytes,
    public callback: Callback,
    readonly task: Inline<Pinned<Task>>,
    public pre: boolean,
  ) {}

  static run(self: PatchTask): void {
    // There are no early returns in the body, so the ordering
    // (body → push → wake) is inlined below.
    if (self.callback.kind === CallbackKind.CalcHash) {
      const result = self.calcHash();
      const callback = self.callback as Callback;
      if (callback.kind === CallbackKind.CalcHash) callback.value.result = result;
    } else {
      self.getApply();
      handleOom2(true);
    }
    unboundedQueuePush(INBOX.patchTasks, self);
    wake(INBOX);
  }

  runFromMainThread(manager: PackageManager, logLevel: LogLevel): true | ThrownInstallErrorError {
    const callback = this.callback;
    let result: true | ThrownInstallErrorError;
    if (callback.kind === CallbackKind.CalcHash) {
      result = this.runFromMainThreadCalcHash(manager, logLevel);
    } else {
      this.runFromMainThreadApply();
      result = true;
    }
    if (this.pre) {
      const old = Relaxed.sub(manager.pendingPreCalcHashesAt, 0, 1);
    }
    if (result instanceof ThrownInstallErrorError) return result;
    return true;
  }

  runFromMainThreadApply(): void {
    const callback = this.callback;
    if (callback.kind !== CallbackKind.Apply) unreachable();
    const apply = callback.value;
    if (apply.logger.errors > 0) errGeneric("failed to apply patchfile ({})", [asUtf8(apply.patchfilepath)]);
    apply.logger.print(errorWriter());
  }

  runFromMainThreadCalcHash(manager: PackageManager, logLevel: LogLevel): true | ThrownInstallErrorError {
    // TODO only works for npm package
    // need to switch on version.tag and handle each case appropriately
    const callback = this.callback;
    if (callback.kind !== CallbackKind.CalcHash) unreachable();
    const calcHash = callback.value;
    const hash = calcHash.result;
    if (hash !== null) {
      const gop = handleOom(
        pinned(manager.lockfile.patchedDependencies.getOrPutVec(calcHash.nameAndVersionHash, PatchedDep, ownHash3, ownEql2)),
      );
      if (gop.foundExisting) {
        const to = gop.valuePtr;
        const ref = new Ref<PatchedDep>(aimed(to));
        ref.value = ref.value.setPatchfileHash(hash);
        aim<PatchedDep>(to, ref.value);
      } else {
        unreachable();
      }
    } else if (hash === null && calcHash.notFound) {
      const result = crashOnMissingPatch(manager, calcHash, logLevel);
      if (result instanceof ThrownInstallErrorError) return result;
    } else {
      if (logLevel !== LogLevel.Silent) {
        if (calcHash.logger.hasErrors()) calcHash.logger.print(errorWriter());
        else errGeneric("Failed to calculate hash for patch <b>{}<r>", [asUtf8(calcHash.patchfilePath)]);
      }
      crash();
    }
    const state = calcHash.state;
    if (state !== null) {
      const { pkgId, dependencyId: depId } = state;
      const pkg = pinned(
        new Package<u64>(
          manager.lockfile.packages.name.room[pkgId],
          manager.lockfile.packages.nameHash.room[pkgId],
          manager.lockfile.packages.resolution.room[pkgId].copy(),
          manager.lockfile.packages.dependencies.room[pkgId],
          manager.lockfile.packages.resolutions.room[pkgId],
          manager.lockfile.packages.meta.room[pkgId].copy(),
          manager.lockfile.packages.bin.room[pkgId],
          manager.lockfile.packages.scripts.room[pkgId],
        ).copy(),
      );
      const pkgMetaId = pkg.meta.id;
      const pkgName = pkg.name;
      const nameAndVersionHash = calcHash.nameAndVersionHash;
      const depBehavior = manager.lockfile.buffers.dependencies.room[depId].behavior;
      let outNameAndVersionHash: u64 | null = null;
      let outPatchfileHash: u64 | null = null;
      setPreinstallState(manager, pkgMetaId, PreinstallState.Unknown);
      const ref = new Ref<u64 | null>(outNameAndVersionHash);
      const ref2 = new Ref<u64 | null>(outPatchfileHash);
      const result = determinePreinstallState(manager, pkg, depBehavior, ref, ref2);
      outNameAndVersionHash = ref.value;
      outPatchfileHash = ref2.value;
      switch (result) {
        case PreinstallState.Extract: {
          if ((manager.options.do_ & DO_PREFETCH_RESOLVED_TARBALLS) !== DO_PREFETCH_RESOLVED_TARBALLS) break;
          // `--lockfile-only` downloads no tarball, whether or not the package has a patch.
          const taskId = idForNpmPackage(manager.lockfile.str(pkgName), pkg.resolution.npm().version);
          const isRequired = behaviorIsRequired(depBehavior);
          const other = caught(
            () =>
              generateNetworkTaskForTarball(
                manager,
                taskId,
                null,
                isRequired,
                { kind: SubjectKind.Package, id: pkgId, reachedBy: depId },
                pkg,
              ),
            ThrownForTarballError,
          );
          if (other instanceof ThrownForTarballError && other.error === ForTarballError.Offline) return true;
          let networkTask: Pinned<NetworkTask> | null;
          try {
            if (other instanceof ThrownForTarballError) throw other;
            networkTask = other;
          } catch (e) {
            if (!(e instanceof ThrownForTarballError)) throw e;
            return new ThrownInstallErrorError(errorFromForTarballError(e.error));
          }
          if (networkTask === null) unreachable();
          if (getPreinstallState(manager, pkgMetaId) === PreinstallState.Extract) {
            setPreinstallState(manager, pkgMetaId, PreinstallState.Extracting);
            enqueueNetworkTask(manager, networkTask);
          }
          break;
        }
        case PreinstallState.ApplyPatch: {
          const patchTask = PatchTask.newApplyPatchHash(manager, pkgMetaId, outPatchfileHash!, nameAndVersionHash);
          if (getPreinstallState(manager, pkgMetaId) === PreinstallState.ApplyPatch) {
            setPreinstallState(manager, pkgMetaId, PreinstallState.ApplyingPatch);
            enqueuePatchTask(manager, patchTask);
          }
          break;
        }
      }
    }
    // --offline and not cached: already reported / skipped; nothing to patch
    return true;
  }

  getApply(): void {
    const callback = this.callback;
    if (callback.kind !== CallbackKind.Apply) unreachable();
    const patch = callback.value;
    const log = patch.logger;
    const dir = this.projectDir;
    const patchfilePath = patch.patchfilepath;
    // 1. Parse the patch file
    const self = pinned(resolvePatchfilePath(dir, patchfilePath));
    const absolutePatchfilePath = self.asSlice();
    // TODO: can the patch file be anything other than utf-8?
    const result = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), absolutePatchfilePath), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      log.addSysError(result.error, "failed to read patchfile");
      return;
    }
    const txt = result;
    const source = pinned(Source.initPathStringOwned(patchfilePath, txt));
    const patchfile = parsePatchSource(source, log);
    if (patchfile === null) return;
    // 2. Create temp dir to do all the modifications
    const tmpnameBuf = zeros(1024);
    // max len is 1+16+1+8+3, well below 1024
    const result2 = caught(() => FileSystem.tmpname(letters("tmp"), tmpnameBuf, fastRandom()), ThrownResolverErrorError);
    if (result2 instanceof ThrownResolverErrorError) unreachable();
    const name = result2;
    const systemTmpdir = this.tempdir.handle.fd;
    const staging = pinned(newStagedEntry(systemTmpdir, name));
    let stagingLives = true;
    try {
      // 3. copy the unpatched files into temp dir
      const unpatched = zBoxAsZstr(patch.cacheDirSubpathWithoutPatchHash);
      const files = pinned(
        new PackageFiles(
          patch.cacheDir,
          zBoxAsZstr(this.tempdir.cache.path),
          /* cacheDirSubpath */ unpatched,
          /* destinationDirSubpath */ name,
        ),
      );
      const copied = files.install({ kind: StagingKind.Off }, true, borrow(systemTmpdir), Method.Copyfile, patch.resolutionTag, null);
      const reason = installResultReport(copied);
      if (reason.kind !== InstallResultKind.Success) {
        const reason2 = reason.value;
        log.addErrorFmtOpts(`${errorName(reason2.err)} while executing step: ${asUtf8(stepName(reason2.step))}`, AddErrorOptions.default());
        return;
      }
      const result = caught(() => openat(systemTmpdir, name, RDONLY | DIRECTORY, 0), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        log.addSysError(
          result.error,
          `failed to open the temporary folder to apply the patch to ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(unpatched), f))}`,
        );
        return;
      }
      const fd = result as i32;
      const patchPkgDir = Dir.fromFd(fd);
      {
        using patchPkgDir2: Pinned<Dir> = patchPkgDir;
        // 4. apply patch
        const result = failureOf(() => patchfile.withApply(patchPkgDir.fd), ThrownApplyError);
        if (result instanceof ThrownApplyError) {
          const e = result.error;
          log.addErrorFmtOpts(`failed to apply the patch file: ${formatted(f => applyErrorFmt(e, f))}`, AddErrorOptions.default());
          return;
        }
        // 5. Add bun tag
        const buntagbuf = zeros(26);
        const len = buntaghashbufMake(buntagbuf, patch.patchHash).length;
        const buntagZstr = zStrFromBuf(buntagbuf, len);
        const result2 = failureOf(() => File.writeFile(patchPkgDir, buntagZstr, NOTHING), ThrownSysErrorError);
        if (result2 instanceof ThrownSysErrorError) {
          log.addErrorFmtOpts(
            `failed to write the patch marker file: ${displayed(result2.error.withPath(buntagZstr))}`,
            AddErrorOptions.default(),
          );
          return;
        }
      }
      // 6. Rename it into the cache directory. The name includes the hash of the patch, so a
      //    folder that's already there is a cache hit.
      const cacheDirSubpathZ = zBoxAsZstr(patch.cacheDirSubpath);
      let held: Pinned<Dir> | null | ThrownRenameError;
      try {
        stagingLives = false;
        held = stagedEntryPublish(staging, patch.cacheDir, cacheDirSubpathZ, given => true);
      } catch (e) {
        if (!(e instanceof ThrownRenameError)) throw e;
        held = e;
      }
      try {
        if (held instanceof ThrownRenameError) {
          const e = held.error;
          e.err.become(e.err.withPath(cacheDirSubpathZ));
          log.addErrorFmtOpts(`failed to move the patched package into the cache directory: ${displayed(e)}`, AddErrorOptions.default());
        }
      } finally {
        if (!(held instanceof ThrownRenameError)) {
          if (held !== null) held.drop();
        }
      }
      return;
    } finally {
      if (stagingLives) dropStagedEntry(staging);
    }
  }

  calcHash(): u64 | null {
    const callback = this.callback;
    if (callback.kind !== CallbackKind.CalcHash) unreachable();
    const calcHash = callback.value;
    if (calcHash.result !== null) return calcHash.result;
    const log = calcHash.logger;
    const dir = this.projectDir;
    // parse the patch file
    const self = pinned(resolvePatchfilePath(dir, calcHash.patchfilePath));
    const absolutePatchfilePath = self.asSlice();
    const result = caught(() => sysStat(absolutePatchfilePath), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const e = result.error;
      if (e.getErrno() === SystemErrno.ENOENT) {
        calcHash.notFound = true;
        return null;
      }
      log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `failed to read patch file: ${displayed(e)}`);
      return null;
    }
    const s = pinned(result.copy());
    const stat = pinned(s.copy());
    const size = wrapU64(stat.stSize);
    if (size === 0n) {
      if (ENABLE_ANSI_COLORS_STDERR[0]) {
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `patchfile \u001b[1m${formatted(f => escapeControlCharsFmt_BStr(absolutePatchfilePath, f))}\u001b[0m is empty, please restore or delete it.`,
        );
      } else {
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `patchfile ${formatted(f => escapeControlCharsFmt_BStr(absolutePatchfilePath, f))} is empty, please restore or delete it.`,
        );
      }
      return null;
    }
    const result2 = caught((): Pinned<File> => File.open(absolutePatchfilePath, RDONLY, 0), ThrownSysErrorError);
    if (result2 instanceof ThrownSysErrorError) {
      const e = result2.error;
      log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `failed to open patch file: ${displayed(e)}`);
      return null;
    }
    const f = result2;
    let fLives = true;
    let file: Pinned<File>;
    try {
      fLives = false;
      file = f;
    } finally {
      if (fLives) f.drop();
    }
    using file2: Pinned<File> = file;
    let contents: Pinned<Buf> | ThrownSysErrorError;
    try {
      contents = file.readToEnd();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      contents = e;
    }
    if (!(contents instanceof ThrownSysErrorError)) return hashPatch(contents.bytes());
    const e = contents.error;
    log.addErrorFmt<Pinned<Source> | null>(
      null,
      LOC_EMPTY,
      `failed to read from patch file: ${displayed(e)} (${formatted(f => escapeControlCharsFmt_BStr(absolutePatchfilePath, f))})`,
    );
    return null;
  }

  static newCalcPatchHash(manager: PackageManager, nameAndVersionHash: u64, state: EnqueueAfterState | null): PatchTask {
    const patchedDep = manager.lockfile.patchedDependencies.get_2(nameAndVersionHash, ownHash3, ownEql2);
    if (patchedDep === null) unreachable();
    const patchfilePath = kept(stringSlice(patchedDep.path, manager.lockfile.buffers.stringBytes.bytes()));
    const result = manager.pendingPatchCommit.patchHash(nameAndVersionHash);
    const tempdir = packageManagerGetTemporaryDirectory(manager);
    const callback: Callback = {
      kind: CallbackKind.CalcHash,
      value: new CalcPatchHash(patchfilePath, nameAndVersionHash, state, result, /* notFound */ false, Log.init()),
    };
    const projectDir = FileSystem.get().topLevelDir();
    const task = Task.default();
    return new PatchTask(tempdir, projectDir, callback, task.moved(), /* pre */ false);
  }

  static newApplyPatchHash(pkgManager: PackageManager, pkgId: u32, patchHash: u64, nameAndVersionHash: u64): PatchTask {
    const pkgName = multiArrayListItemsName(pkgManager.lockfile.packages)[pkgId];
    // Borrowck — `computeCacheDirAndSubpath` borrows `&mut PackageManager`
    // while `pkgName.slice(..)` and `resolution` borrow `pkgManager.lockfile` immutably.
    // Clone the slice/resolution out first.
    const pkgNameSlice = pinned(Buf.of(stringSlice(pkgName, pkgManager.lockfile.buffers.stringBytes.bytes())));
    // `Resolution` and `Integrity` are `Copy`; copy out so the lockfile borrow ends
    // before `computeCacheDirAndSubpath` reborrows `pkgManager` mutably.
    const resolutionClone = pinned(multiArrayListItemsResolution(pkgManager.lockfile.packages)[pkgId].copy());
    const integrity = pinned(multiArrayListItemsMeta(pkgManager.lockfile.packages)[pkgId].integrity.copy());
    using folderPathBuf = pinned(pathBufferPoolGet());
    const stuff = computeCacheDirAndSubpath(pkgManager, pkgNameSlice.bytes(), resolutionClone, integrity, folderPathBuf.buf, patchHash);
    const all = stringSlice(
      pkgManager.lockfile.patchedDependencies.get_2(nameAndVersionHash, ownHash3, ownEql2)!.path,
      pkgManager.lockfile.buffers.stringBytes.bytes(),
    );
    const patchfilepath = kept(all);
    const cacheDirSubpathBytes = stuff.cacheDirSubpath;
    const index = indexOf(cacheDirSubpathBytes, letters("_patch_hash="));
    if (index === null) unreachable();
    const cacheDirSubpath = zBoxFromBytes(cacheDirSubpathBytes);
    const cacheDirSubpathWithoutPatchHash = zBoxFromBytes(cut(cacheDirSubpathBytes, 0, index));
    const cacheDir = stuff.cacheDir;
    const tempdir = packageManagerGetTemporaryDirectory(pkgManager);
    const callback: Callback = {
      kind: CallbackKind.Apply,
      value: new ApplyPatch(
        pkgId,
        patchHash,
        patchfilepath,
        pkgName,
        resolutionClone.tag,
        cacheDir,
        cacheDirSubpath,
        cacheDirSubpathWithoutPatchHash,
        /* taskId */ null,
        /* installContext */ null,
        Log.init(),
      ),
    };
    const projectDir = FileSystem.get().topLevelDir();
    const task = Task.default();
    return new PatchTask(tempdir, projectDir, callback, task.moved(), /* pre */ false);
  }
}

export const enum CallbackKind {
  CalcHash,
  Apply,
}
export type Callback =
  | { readonly kind: CallbackKind.CalcHash; readonly value: Pinned<CalcPatchHash> }
  | { readonly kind: CallbackKind.Apply; readonly value: Pinned<ApplyPatch> };

/** Panics if the active variant is not `Apply`. */
export function callbackApplyMut(self: Ref<Callback>): Pinned<ApplyPatch> {
  "use inline";
  const x = self.value;
  if (x.kind === CallbackKind.Apply) return x.value;
  unreachable();
}

class CalcPatchHash implements Value {
  constructor(
    public patchfilePath: Bytes,
    readonly nameAndVersionHash: u64,
    readonly state: EnqueueAfterState | null,
    public result: u64 | null,
    public notFound: boolean,
    readonly logger: Log,
  ) {}
}

/** Only created for npm packages. */
export class EnqueueAfterState implements Value {
  constructor(
    readonly pkgId: u32,
    readonly dependencyId: u32,
  ) {}
}

class ApplyPatch implements Value {
  constructor(
    public pkgId: u32,
    readonly patchHash: u64,
    readonly patchfilepath: Bytes,
    readonly pkgname: SemverStringString,
    readonly resolutionTag: Tag,
    /** Borrowed view of the process-wide cache directory fd (see comment at top of file). */
    readonly cacheDir: Fd,
    readonly cacheDirSubpath: Bytes,
    readonly cacheDirSubpathWithoutPatchHash: Bytes,
    /** this is non-null if this was called before a Task, for example extracting */
    public taskId: Id | null,
    public installContext: Pinned<InstallContext> | null,
    readonly logger: Log,
  ) {}
}

export class InstallContext implements Value {
  constructor(
    public dependencyId: u32,
    public treeId: u32,
    readonly path: Inline<Pinned<Buf>>,
  ) {}

  become(this: Pinned<InstallContext>, other: InstallContext): void {
    this.dependencyId = other.dependencyId;
    this.treeId = other.treeId;
    this.path.become(other.path);
  }
}

/** A relative path in `patchedDependencies` is resolved against the project directory. */
function resolvePatchfilePath(projectDir: Bytes, patchfilePath: Bytes): GenericPath<Pinned<HeapBackend>> {
  const absolute = isAbsolute(patchfilePath);
  const asWritten = absolute ? pinned(GenericPath.join([patchfilePath])) : pinned(GenericPath.join([projectDir, patchfilePath]));
  const portable = fromPortable(patchfilePath);
  if (portable.kind === CowKind.Owned) {
    const converted = portable.value;
    if (!existsZ(asWritten.asSlice())) {
      const spelling = converted.bytes();
      return isAbsolute(spelling) ? GenericPath.join([spelling]) : GenericPath.join([projectDir, spelling]);
    }
  }
  return asWritten.moved();
}

/**
 * Returns `null` after logging a parse error. `log` copies the lines it quotes from `source`, so
 * `log` may outlive `source`.
 */
export function parsePatchSource(source: Pinned<Source>, log: Log): PatchFile | null {
  const patchFile = parsePatchFile(cowDeref_U8s(source.contents));
  if (patchFile instanceof ThrownParseErrAt) {
    const e = patchFile.error;
    log.addRangeErrorFmt(
      source,
      new Range(e.offset <= 0x7fffffff ? e.offset : 0x7fffffff, 0),
      `failed to parse patchfile: ${formatted(f => parseErrFmt(e.err, f))}`,
    );
    return null;
  }
  for (const section of patchFile.skipped.all()) {
    const text = section.path;
    let subject: string;
    if (text !== null) {
      const path = text;
      subject = formatted(f => escapeControlCharsFmt_BStr(path, f));
    } else {
      subject = "non-patch text";
    }
    const x = new Range(section.offset <= 0x7fffffff ? section.offset : 0x7fffffff, 0);
    const datas: Lasting<Data[]> = [rangeData(null, RANGE_NONE, "recreate the patch with bun patch, or delete these lines")];
    log.addRangeWarningFmtWithNotes(
      source,
      x,
      datas,
      `skipping ${subject}: ${section.isBinary ? "binary file, content not in patch" : "no applicable changes"}`,
    );
  }
  return patchFile;
}

/** The first 8 bytes of the patch file's SHA-1, used in the patched package's cache folder name. */
export function hashPatch(contents: Bytes): u64 {
  let hasher = sha1Init();
  hasher = sha1Update(hasher, contents);
  const digest = zeros(20);
  hasher = sha1Final(hasher, digest);
  return load64(digest, 0);
}

/**
 * Exits before any linker runs when a patch file is missing, because the patched package in
 * node_modules may hold the only remaining copy of those changes.
 */
function crashOnMissingPatch(manager: PackageManager, patch: Pinned<CalcPatchHash>, logLevel: LogLevel): true | ThrownInstallErrorError {
  "use cold";
  // A `bun patch --commit` of another package still writes its patch file before the exit.
  // Otherwise that patch could be lost too.
  const committed = writePendingPatch(manager);
  if (committed instanceof ThrownInstallErrorError) return committed;
  if (committed !== null) {
    const managerFlush = flush(manager);
    if (managerFlush instanceof ThrownInstallErrorError) return managerFlush;
  }
  if (logLevel !== LogLevel.Silent) {
    const p = patch.patchfilePath;
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: patch file not found: '${formatted(f => escapeControlCharsFmt_BStr(p, f))}'\n`,
    );
    const keys = pinned(patchedDependencyKeys(manager));
    const key = keys.all().find(item => builderStringHash(item) === patch.nameAndVersionHash) ?? null;
    if (key !== null) {
      const p02 = key;
      const p = key;
      printTintedTo(
        Destination.Stderr,
        c =>
          `\nTo recreate it from the patched package in node_modules, run:\n\n  ${c.cyan}bun patch --commit ${formatted(f => escapeControlCharsFmt_BStr(p02, f))}${c.r}\n\nTo install without the patch, remove "${formatted(f => escapeControlCharsFmt_BStr(p, f))}" from "patchedDependencies" in package.json\n`,
      );
    }
    if (committed !== null) {
      const p02 = zBoxAsBytes(committed);
      printTintedTo(
        Destination.Stderr,
        c => `${c.blue}note${c.r}${c.d}:${c.r} wrote ${formatted(f => escapeControlCharsFmt_BStr(p02, f))}, install did not run\n`,
      );
    }
  }
  crash();
}
