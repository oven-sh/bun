"use on demand";
import { Buf, concat, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, kept, startsWith } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, unreachable } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, int, letters, subarray } from "dough";
import type { Log } from "../../ast/index.ts";
import { HOME, PATH } from "../../bun-core/env-var.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import {
  PathSep,
  escapeControlCharsFmt,
  escapeControlCharsFmt_BStr,
  forTerminal,
  redactedFmt,
  redactedNpmUrl,
} from "../../bun-core/fmt.ts";
import { crash, handleOom } from "../../bun-core/global.ts";
import { replaceChar } from "../../bun-core/index.ts";
import {
  Destination,
  OutputStreamDescriptor,
  disableBuffering,
  disableBufferingScope,
  enableAnsiColorsStderr,
  enableColorFor,
  err as outputErr,
  errGeneric,
  errSys,
  printTintedTo,
  printTo,
  println,
  stdoutDescriptorType,
} from "../../bun-core/output.ts";
import { eqlComptime, indexOf } from "../../bun-core/string/immutable.ts";
import { argv, argvGet, fdCwd, zStrFromSliceWithNul } from "../../bun-core/util.ts";
import { loadUserInstallSection } from "../../bunfig/arguments.ts";
import { DynamicBitSet } from "../../collections/bit-set.ts";
import { sortIndices, sortIndicesUnstable } from "../../collections/index-sort.ts";
import { ThrownBoxU8s } from "../../common/records.ts";
import { Loader } from "../../dotenv/env-loader.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { behaviorIsEnabled, behaviorIsWorkspace } from "../../install-types/resolver-hooks.ts";
import { exec as installCachePackExec } from "../../install/cache-pack.ts";
import { ErrorKind, ThrownInstallErrorError, errorName as installErrorErrorName } from "../../install/error.ts";
import {
  type LoadResult,
  LoadResultKind,
  Lockfile,
  loadResultSaveFormat,
  loadStepVerb,
  lockfileFormatFilename,
} from "../../install/lockfile.ts";
import { multiArrayListItemsDependencies, multiArrayListItemsName, multiArrayListItemsResolution } from "../../install/lockfile/package.ts";
import { Options, packages as lockfileReachablePackages } from "../../install/lockfile/reachable.ts";
import { TreeIteratorNodeModules } from "../../install/lockfile/tree.ts";
import { detectAndLoadOtherLockfile, reportedUnsupportedLockfileVersion } from "../../install/migration.ts";
import { ThrownWhoamiError, WhoamiError, whoami } from "../../install/npm.ts";
import { Subcommand, init, loadLockfileFromCwd } from "../../install/package-manager.ts";
import { CommandLineArguments } from "../../install/package-manager/command-line-arguments.ts";
import { writeMigrated } from "../../install/package-manager/package-json-write-back.ts";
import {
  fetchCacheDirectoryPath,
  getCacheDirectory,
  nodeCanImportFrom,
  setupGlobalDir,
} from "../../install/package-manager/package-manager-directories.ts";
import { LogLevel, enableForceSaveLockfile } from "../../install/package-manager/package-manager-options.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { TAG_Root, TAG_Symlink, TAG_Workspace } from "../../install/resolution.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { exit, topLevelDir as coreTopLevelDir } from "../../model/core.ts";
import { flush, writer } from "../../model/core/output.ts";
import { Split } from "../../model/core/slice/iter.ts";
import { selfExePath } from "../../model/core/util.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import type { ContextData } from "../../options-types/context.ts";
import { BunInstall } from "../../options-types/schema.ts";
import { DELIMITER, ParentEqual, isParentOrEqual, withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { fromPortableRooted } from "../../paths/portable.ts";
import { FileSystem, RealFS } from "../../resolver/index.ts";
import { cacheBase, cacheRootName, countCachedPackages } from "./bunx-command.ts";
import { packCommandExecWithManager } from "./pack-command.ts";
import { DEFAULT_MAX_AGE_DAYS, pmCachePruneCommandExec } from "./pm-cache-prune-command.ts";
import { DiffFlags, exec as cliPmDiffCommandExec } from "./pm-diff-command.ts";
import { exec as cliPmFetchCommandExec } from "./pm-fetch-command.ts";
import { BunStore, LicensesFlags, pmLicensesCommandExec } from "./pm-licenses-command.ts";
import { pmPkgCommandExec } from "./pm-pkg-command.ts";
import { defaultTrustedCommandExec, readTrustedDependencies, trustCommandExec, untrustedCommandExec } from "./pm-trusted-command.ts";
import { pmVersionCommandExec } from "./pm-version-command.ts";
import { view } from "./pm-view-command.ts";
import { scanCommandExecWithManager } from "./scan-command.ts";
import { whyCommandExecFromPm } from "./why-command.ts";
import {
  ThrownRuntimeErrorError,
  errorErrNameName,
  errorFromErrorError,
  errorFromInstallErrorError,
  errorFromSysErrorError,
  errorName as runtimeErrorErrorName,
} from "../error.ts";
import { stringSlice } from "../../semver/index.ts";
import { Dir } from "../../sys/dir.ts";
import { type SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import type { File } from "../../sys/file.ts";
import { type IteratorResult, directoryExistsAt, existsZ, getFdPath, getcwd, iterateDir, lstat } from "../../sys/index.ts";

class NodeModulesFolder implements Value {
  constructor(
    readonly relativePath: Bytes,
    readonly dependencies: Lasting<u32[]>,
  ) {}
}

/**
 * `bun pm ls` lists what's on disk. The lockfile also has optional dependencies that were never
 * installed, and pruned entries.
 */
class InstalledFilter implements Value {
  constructor(
    readonly topLevelDir: Bytes,
    readonly store: Inline<Pinned<BunStore>>,
  ) {}

  /** `null` when there is no `node_modules`. */
  static init(): Pinned<InstalledFilter> | null {
    const topLevelDir = FileSystem.get().topLevelDir();
    const nodeModules = pinned(GenericPath.fromParts([topLevelDir, letters("node_modules")]));
    return existsZ(nodeModules.asSlice()) ? new InstalledFilter(topLevelDir, BunStore.init()) : null;
  }

  /**
   * `orInStore`: an isolated install only links direct dependencies into a `node_modules`, so
   * an entry of the (hoisted) tree may only be in `node_modules/.bun`. A dependency of the root
   * has to be linked, because the root has to be able to load it.
   */
  isInstalled(this: Pinned<InstalledFilter>, lockfile: Lockfile, dir: Bytes, depId: u32, orInStore: boolean): boolean {
    const packageId = lockfile.buffers.resolutions.room[depId];
    if (packageId >= lockfile.packages.len) return false;
    const name = multiArrayListItemsName(lockfile.packages)[packageId];
    const resolution = multiArrayListItemsResolution(lockfile.packages)[packageId];
    const buf = lockfile.buffers.stringBytes.bytes();
    // Local sources live outside of node_modules.
    if (resolution.tag === TAG_Root || resolution.tag === TAG_Symlink) return true;
    if (resolution.tag === TAG_Workspace) {
      // A pruned checkout (`turbo prune`, a Docker layer) is missing some of the lockfile's
      // workspaces.
      // Resolve `..`: Windows treats one that is left in an absolute path as a literal name.
      const workspace = stringSlice(resolution.workspace(), buf);
      const self = pinned(GenericPath.resolve([this.topLevelDir, workspace]));
      return existsZ(self.asSlice());
    }
    const alias = stringSlice(lockfile.buffers.dependencies.room[depId].name, buf);
    const self = pinned(GenericPath.fromParts([this.topLevelDir, dir, alias]));
    return existsZ(self.asSlice()) || (orInStore && this.store.lookup(this.topLevelDir, name, resolution, buf) !== null);
  }
}

function cmpDependencyNames(lockfile: Lockfile, lhs: u32, rhs: u32): int {
  "use inline";
  const buf = lockfile.buffers.stringBytes.bytes();
  const dependencies = lockfile.buffers.dependencies.all();
  return orderOfBytes(stringSlice(dependencies[lhs].name, buf), stringSlice(dependencies[rhs].name, buf));
}

function cwdOrExit(buf: Bytes): Bytes {
  const result = caught(() => getcwd(buf), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) {
    const len = result as usize;
    return buf.subarray(0, len);
  }
  printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: Could not get current working directory\n`);
  exit(1);
}

export function packageManagerCommandHandleLoadLockfileErrorsFor(loadLockfile: LoadResult, logLevel: LogLevel, nothingTo: string): void {
  const notSilent = logLevel !== LogLevel.Silent;
  switch (loadLockfile.kind) {
    case LoadResultKind.NotFound:
      if (notSilent) {
        if (nothingTo === "") errGeneric("missing lockfile");
        else errGeneric("missing lockfile, nothing to {s}", [nothingTo]);
        printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun install' first\n`);
      }
      exit(1);
    case LoadResultKind.Err: {
      const err = loadLockfile.value;
      if (notSilent && !reportedUnsupportedLockfileVersion(err)) {
        errGeneric("failed to {s} lockfile: {s}", [loadStepVerb(err.step), installErrorErrorName(err.value)]);
      }
      exit(1);
    }
    case LoadResultKind.Ok:
      return;
  }
}

export function packageManagerCommandPrintHash(log: Log, file: Pinned<File>): void {
  "use cold";
  const bytes = caught((): Pinned<Buf> => file.readToEnd(), ThrownSysErrorError);
  if (bytes instanceof ThrownSysErrorError) {
    const err = bytes.error;
    outputErr(errorErrNameName(errorFromSysErrorError(err)), "failed to read lockfile");
    crash();
  }
  const lockfile = Lockfile.default();
  const loadLockfile = lockfile.loadFromBytes(null, bytes, log);
  packageManagerCommandHandleLoadLockfileErrorsFor(loadLockfile, LogLevel.Default, "hash");
  flush();
  {
    using unbuffered = disableBufferingScope();
    try {
      writer().print(displayed(lockfile.fmtMetaHash()));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
    }
  }
  exit(0);
}

function packageManagerCommandCrashGettingCacheDirectory(err: Pinned<SysErrorError>): never {
  const p = runtimeErrorErrorName(errorFromSysErrorError(err));
  printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not get the cache directory: ${p}\n`);
  crash();
}

/** Returns what `bun pm cache rm` must not delete, if `dir` (a real path) is or contains it. */
function packageManagerCommandProtectedIn(dir: Bytes, bunInstall: Bytes | null, cwd: Bytes): string | null {
  const notEmpty = HOME.getNotEmpty();
  const result: Bytes | null = orNull(() => selfExePath(), ThrownErrorError);
  const protected_: [
    [string, Bytes | null],
    [string, Bytes | null],
    [string, Bytes | null],
    [string, Bytes | null],
    [string, Bytes | null],
  ] = [
    ["the home directory", notEmpty],
    ["the bun executable", result],
    ["$BUN_INSTALL", bunInstall],
    ["the project directory", FileSystem.get().topLevelDir()],
    ["the current directory", cwd],
  ];
  const buf = pinned(pathBufferPoolGet());
  try {
    const all: Lasting<[string, Bytes | null][]> = [protected_[0], protected_[1], protected_[2], protected_[3], protected_[4]];
    for (const [what, path] of all) {
      if (path === null) continue;
      // Compare real paths on both sides, so that a symlink to `$HOME` compares equal to
      // `$HOME`.
      const opened = caught(() => Dir.open(path), ThrownSysErrorError);
      let real2: Bytes;
      if (!(opened instanceof ThrownSysErrorError)) {
        try {
          const real = caught(() => opened.getFdPath(buf.buf), ThrownSysErrorError);
          if (!(real instanceof ThrownSysErrorError)) real2 = real;
          else real2 = path;
        } finally {
          opened.drop();
        }
      } else {
        real2 = path;
      }
      // Older versions read `\` as `/`, and installed there.
      const dir2 = replaceChar(dir, ch("\\"), ch("/"));
      const real = replaceChar(real2, ch("\\"), ch("/"));
      if (isParentOrEqual(cowDeref_U8s(dir2), cowDeref_U8s(real)) !== ParentEqual.Unrelated) return what;
    }
    return null;
  } finally {
    buf.drop();
  }
}

function packageManagerCommandGetSubcommand(argsPtr: Ref<Lasting<Bytes[]>>): Bytes {
  let subcommand: Bytes = argsPtr.value.length > 0 ? argsPtr.value[0] : NOTHING;
  if (eqlComptime(subcommand, letters("pm"))) {
    subcommand = NOTHING;
    if (argsPtr.value.length > 1) {
      argsPtr.value = subarray(argsPtr.value, 1);
      return argsPtr.value[0];
    }
  }
  return subcommand;
}

export function packageManagerCommandExec(ctx: ContextData): void {
  "use tool";
  // "bun whoami" instead of "bun pm whoami"
  const self_ = argvGet(argv(), 1);
  const isDirectWhoami = self_ !== null && eqlComptime(self_, letters("whoami"));
  const cli = CommandLineArguments.parse(Subcommand.Pm);
  let e: ThrownInstallErrorError;
  if (cli instanceof ThrownInstallErrorError) {
    e = cli;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  const licensesFlags = new LicensesFlags(cli.devOnly, cli.long);
  const diffFlags = new DiffFlags(
    cli.diffRaw,
    cli.jsonOutput,
    cli.diffUnminify,
    cli.diffMinify,
    cli.diffIgnoreSpace,
    cli.diffNameOnly,
    cli.diffStat,
    cli.diffContext ?? 3,
  );
  const cacheMaxAgeDays = cli.cacheMaxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  const result = init(ctx, cli, Subcommand.Pm);
  if (result instanceof ThrownInstallErrorError) {
    const err = result.error;
    if (err.kind === ErrorKind.MissingPackageJSON) {
      const cwdBuf = pinned(pathBufferPoolGet());
      try {
        const result = caught(() => getcwd(cwdBuf.buf), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) {
          const len = result as usize;
          errGeneric('No package.json was found for directory "{s}"', [asUtf8(cwdBuf.buf.subarray(0, len))]);
        } else {
          errGeneric("No package.json was found");
        }
        printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} Run "bun init" to initialize a project\n`);
        exit(1);
      } finally {
        cwdBuf.drop();
      }
      unreachable();
    }
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(err));
  }
  const [pm, cwd] = result as [PackageManager, Bytes];
  let bytes: Bytes;
  if (isDirectWhoami) {
    bytes = letters("whoami");
  } else {
    // Drops a leading "pm" from the field, because the branches below index
    // `positionals[1]` and up.
    const ref = new Ref<Lasting<Bytes[]>>(pm.options.positionals);
    const subcommand = packageManagerCommandGetSubcommand(ref);
    pm.options.positionals = ref.value;
    bytes = subcommand;
  }
  let subcommand = bytes;
  const positionals = pm.options.positionals;
  // "bun list" and "bun pm list"
  if (eqlComptime(subcommand, letters("list"))) subcommand = letters("ls");
  if (pm.options.global) {
    const globalDir = setupGlobalDir(pm, ctx) as true | ThrownInstallErrorError;
    let e: ThrownInstallErrorError;
    if (globalDir instanceof ThrownInstallErrorError) {
      e = globalDir;
      throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
    }
  }
  if (eqlComptime(subcommand, letters("scan"))) {
    scanCommandExecWithManager(pm, cwd);
    exit(0);
  }
  if (eqlComptime(subcommand, letters("pack"))) {
    packCommandExecWithManager(ctx, pm, cwd);
    exit(0);
  }
  if (eqlComptime(subcommand, letters("whoami"))) {
    const result = caught((): Pinned<Buf> => whoami(pm), ThrownWhoamiError);
    if (result instanceof ThrownWhoamiError) {
      const err = result.error;
      switch (err as WhoamiError) {
        case WhoamiError.OutOfMemory:
          unreachable();
        case WhoamiError.NeedAuth:
          errGeneric("missing authentication (run <cyan>`bunx npm login`<r>)");
          break;
        default:
          errGeneric("failed to authenticate with registry '{f}'", [displayed(redactedNpmUrl(pm.options.scope.url.href))]);
          break;
      }
      crash();
    }
    const u = result as Pinned<Buf>;
    println(formatted(f => escapeControlCharsFmt_BStr(u.bytes(), f)));
    exit(0);
  }
  if (eqlComptime(subcommand, letters("view"))) {
    const spec = 1 < positionals.length ? positionals[1] : NOTHING;
    const fields: Lasting<Bytes[]> = 2 <= positionals.length ? subarray(positionals, 2) : [];
    view(pm, spec, fields, pm.options.jsonOutput);
    exit(0);
  }
  if (eqlComptime(subcommand, letters("bin"))) {
    const self = pinned(GenericPath.resolve([FileSystem.get().topLevelDir(), pm.options.binPath]));
    const outputPath = self.asSlice();
    printTo(Destination.Stdout, `${asUtf8(outputPath)}\n`);
    if (stdoutDescriptorType() === OutputStreamDescriptor.Terminal) {
      printTo(Destination.Stdout, `\n`);
    }
    if (pm.options.global && enableAnsiColorsStderr()) {
      const path = PATH.get();
      if (path !== null) {
        const binDir = withoutTrailingSep(outputPath);
        const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(path, b => b === DELIMITER, false);
        let found: boolean = false;
        for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) {
          if (next.length === 0) continue;
          const entry = withoutTrailingSep(next);
          if (isSame(entry, binDir)) {
            found = true;
            break;
          }
        }
        if (!found) {
          printTintedTo(Destination.Stderr, c => `\n${c.r}${c.yellow}warn${c.r}: this folder is not in $PATH\n`);
        }
      }
    }
    flush();
    return;
  }
  if (isText(subcommand, "hash") || isText(subcommand, "hash-print") || isText(subcommand, "hash-string")) {
    const logLevel = pm.options.logLevel;
    const loadLockfile = loadLockfileFromCwd(pm, true);
    packageManagerCommandHandleLoadLockfileErrorsFor(loadLockfile, logLevel, "hash");
    const printString = eqlComptime(subcommand, letters("hash-string"));
    if (!eqlComptime(subcommand, letters("hash-print"))) {
      const hasMetaHashChanged = pm.lockfile.hasMetaHashChanged(printString, pm.lockfile.packages.len);
      let e: ThrownInstallErrorError;
      if (hasMetaHashChanged instanceof ThrownInstallErrorError) {
        e = hasMetaHashChanged;
        throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
      }
    }
    if (!printString) {
      flush();
      using unbuffered = disableBufferingScope();
      try {
        writer().print(displayed(pm.lockfile.fmtMetaHash()));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
      }
    }
    exit(0);
  }
  if (eqlComptime(subcommand, letters("cache"))) {
    const action = 1 < positionals.length ? positionals[1] : NOTHING;
    if (isText(action, "pack") || isText(action, "unpack")) {
      if (eqlComptime(action, letters("pack"))) {
        const logLevel = pm.options.logLevel;
        const loadLockfile = loadLockfileFromCwd(pm, true);
        packageManagerCommandHandleLoadLockfileErrorsFor(loadLockfile, logLevel, "pack");
      }
      installCachePackExec(pm, cwd);
    }
    const deletes = isText(action, "rm") || isText(action, "prune");
    // `rm` and `prune` always act on the whole cache, so an extra argument is an error.
    // Otherwise `rm <package>` would clear everything.
    const at = deletes ? 2 : 1;
    if (at < positionals.length) {
      const word = positionals[at];
      const p = word;
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error${c.r}${c.d}:${c.r} unexpected argument "${formatted(f => escapeControlCharsFmt_BStr(p, f))}"\n${c.d}usage:${c.r} bun pm cache [rm | prune | pack <file> | unpack <file>]\n`,
      );
      exit(1);
    }
    if (deletes) {
      const prune = eqlComptime(action, letters("prune"));
      let hadErr: boolean = false;
      const dryRun = pm.options.dryRun;
      // Not `pm.options`: a project's `.env`, bunfig.toml or `.npmrc` does not choose what is deleted.
      // `~/.bunfig.toml` is honored because a project can't write to it. `~/.npmrc`
      // isn't, because its `cache` setting is npm's cache, which Bun shouldn't delete.
      const processEnv = pinned(Loader.init());
      processEnv.loadProcess();
      const cliCacheDir = cli.cacheDir;
      let userCacheDir: Bytes | null;
      if (cliCacheDir !== null) {
        userCacheDir = null;
      } else {
        let bunInstall: Pinned<BunInstall> | null | undefined;
        try {
          bunInstall = loadUserInstallSection();
        } catch (e) {
          if (!(e instanceof ThrownBoxU8s)) throw e;
          bunInstall = undefined;
        }
        const bunInstall2 = bunInstall !== undefined ? bunInstall : null;
        userCacheDir = bunInstall2 !== null ? bunInstall2.cacheDirectory : null;
      }
      const configured = cli.cacheDir ?? userCacheDir ?? null;
      const result = caught(() => fetchCacheDirectoryPath(processEnv, configured), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        packageManagerCommandCrashGettingCacheDirectory(err);
      }
      const cacheDir = result;
      const rmBuf = pinned(pathBufferPoolGet());
      try {
        const result = caught((): Pinned<Dir> => Dir.open(cacheDir.path.bytes()), ThrownSysErrorError);
        let rmDir: Pinned<Dir> | null;
        if (!(result instanceof ThrownSysErrorError)) {
          rmDir = result;
        } else {
          if (result instanceof ThrownSysErrorError && result.error.getErrno() === SystemErrno.ENOENT) {
            rmDir = null;
          } else {
            if (!(result instanceof ThrownSysErrorError)) unreachable();
            const err = result.error;
            packageManagerCommandCrashGettingCacheDirectory(err);
          }
        }
        const rmDir2 = rmDir;
        try {
          // The real path, and whether it contains the global store. `null` if the directory
          // doesn't exist.
          let found: [Bytes, boolean] | null;
          if (rmDir !== null) {
            const rmDir2 = rmDir;
            let hasGlobalStore: boolean;
            try {
              hasGlobalStore = directoryExistsAt(rmDir2.fd, zStrFromSliceWithNul(letters("links\u0000")));
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              hasGlobalStore = false;
            }
            const result = caught((): Bytes => rmDir2.getFdPath(rmBuf.buf), ThrownSysErrorError);
            if (!(result instanceof ThrownSysErrorError)) {
              found = [result, hasGlobalStore];
            } else {
              const err = result.error;
              packageManagerCommandCrashGettingCacheDirectory(err);
            }
          } else {
            found = null;
          }
          const [rmPath, hasGlobalStore] = found ?? [cacheDir.path.bytes(), false];
          const text = processEnv.get(letters("BUN_INSTALL"));
          let bunInstall: Bytes | null;
          if (text !== null) {
            const path = fromPortableRooted(text);
            bunInstall = BunInstall.resolvePath(NOTHING, cowDeref_U8s(path));
          } else {
            bunInstall = null;
          }
          const protected_ = found !== null ? packageManagerCommandProtectedIn(found[0], bunInstall, cwd) : null;
          // The packages that bunx installed are inside the install cache, so count them
          // before it's deleted.
          let deleted: usize = protected_ === null && !prune ? countCachedPackages(rmPath) : 0;
          if (protected_ !== null) {
            errGeneric('refusing to {s} "{s}": is or contains {s}', [prune ? "prune" : "clear", asUtf8(rmPath), protected_]);
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.blue}note${c.r}${c.d}:${c.r} cache directory comes from ${c.b}$BUN_INSTALL_CACHE_DIR${c.r}, ${c.b}--cache-dir${c.r}, ${c.b}~/.bunfig.toml${c.r} or ${c.b}$BUN_INSTALL${c.r}. point it at a directory used only for the bun install cache\n`,
            );
            hadErr = true;
          } else if (prune) {
            hadErr = pmCachePruneCommandExec(rmPath, cacheMaxAgeDays, dryRun);
          } else {
            // Only the directory's contents are deleted. The directory itself may be a
            // mount point, the target of a symlink, or inside a read-only parent.
            if (dryRun) {
              printTintedTo(Destination.Stdout, c => `${c.r}${c.d}dry run:${c.r} would delete 'bun install' cache at ${asUtf8(rmPath)}\n`);
            } else {
              done6: {
                if (rmDir !== null) {
                  const rmDir2 = rmDir;
                  const result = failureOf(() => rmDir2.deleteChildren(), ThrownSysErrorError);
                  if (result instanceof ThrownSysErrorError) {
                    const err = result.error;
                    errSys(err, "Could not delete {s}", [asUtf8(rmPath)]);
                    hadErr = true;
                    break done6;
                  }
                }
                printTo(Destination.Stdout, `Cleared 'bun install' cache\n`);
              }
            }
            if (hasGlobalStore) {
              const p = dryRun ? "would be" : "was";
              printTintedTo(
                Destination.Stderr,
                c => `${c.blue}note${c.r}${c.d}:${c.r} global store ${p} removed too, run 'bun install' in each project that uses it\n`,
              );
            }
          }
          block: {
            if (prune) break block;
            const tmp = RealFS.platformTempDir();
            const bunxRootName = pinned(cacheRootName());
            const cache = protected_ === null && !cacheDir.isCwdFallback ? cacheDir.path.bytes() : null;
            const all: Lasting<Bytes[]> = cache !== null ? [cache] : [];
            const bytess: Lasting<Bytes[]> = [tmp];
            const count = all.length;
            const count2 = count + 1;
            for (let i = 0; i < count2; i++) {
              const dir: Bytes = i < count ? all[i] : bytess[i - count];
              if (nodeCanImportFrom(dir)) continue;
              const base = cacheBase(dir);
              const root = pinned(GenericPath.fromParts([base.asSlice(), bunxRootName.bytes()]));
              const result = caught((): Pinned<Stat> => lstat(root.asSlice()), ThrownSysErrorError);
              if (result instanceof ThrownSysErrorError) continue;
              const packages = countCachedPackages(base.asSlice());
              if (dryRun) {
                const p = root.asSlice();
                printTintedTo(
                  Destination.Stdout,
                  c => `${c.r}${c.d}dry run:${c.r} would delete ${formatted(f => escapeControlCharsFmt_BStr(p, f))}\n`,
                );
              } else {
                let kept2: Pinned<Dir> | null = null;
                try {
                  let result: true | ThrownSysErrorError;
                  try {
                    const made = Dir.cwd();
                    kept2 = made;
                    made.deleteTree(root.asSlice());
                    result = true;
                  } catch (e) {
                    if (!(e instanceof ThrownSysErrorError)) throw e;
                    result = e;
                  }
                  if (result instanceof ThrownSysErrorError) {
                    const err = result.error;
                    errSys(err, "Could not delete {s}", [asUtf8(root.asSlice())]);
                    hadErr = true;
                    continue;
                  }
                } finally {
                  if (kept2 !== null) kept2.drop();
                }
              }
              deleted += packages;
            }
            const result = caught((): Pinned<Dir> => Dir.open(tmp), ThrownSysErrorError);
            if (result instanceof ThrownSysErrorError) {
              const err = result.error;
              outputErr(errorErrNameName(errorFromSysErrorError(err)), "Could not open {s}", [asUtf8(tmp)]);
              hadErr = true;
              break block;
            }
            const d = result;
            using tmpDir2: Pinned<Dir> = d;
            const iter = pinned(iterateDir(d.fd));
            // `.bunx-<uid>` for all packages, or (Windows, older versions) `bunx-<uid>-<package>`.
            const prefix = pinned(concat(bunxRootName.room.subarray(1, bunxRootName.length), letters("-")));
            for (;;) {
              const result = caught((): Pinned<IteratorResult> | null => iter.next(), ThrownSysErrorError);
              if (!(!(result instanceof ThrownSysErrorError) && result !== null)) {
                if (!(result instanceof ThrownSysErrorError) && result === null) break;
                if (!(result instanceof ThrownSysErrorError)) unreachable();
                const err = result.error;
                outputErr(errorErrNameName(errorFromSysErrorError(err)), "Could not read {s}", [asUtf8(tmp)]);
                hadErr = true;
                break block;
              }
              const entry = result;
              const name = entry.name;
              const isBunxRoot = isSame(name, bunxRootName.bytes());
              if (isBunxRoot || startsWith(name, prefix.bytes())) {
                const packages = isBunxRoot ? countCachedPackages(tmp) : 1;
                if (dryRun) {
                  const self = pinned(GenericPath.fromParts([tmp, name]));
                  const p = self.asSlice();
                  printTintedTo(
                    Destination.Stdout,
                    c => `${c.r}${c.d}dry run:${c.r} would delete ${formatted(f => escapeControlCharsFmt_BStr(p, f))}\n`,
                  );
                } else {
                  const result = failureOf(() => d.deleteTree(name), ThrownSysErrorError);
                  if (result instanceof ThrownSysErrorError) {
                    const err = result.error;
                    errSys(err, "Could not delete {s}", [asUtf8(name)]);
                    hadErr = true;
                    continue;
                  }
                }
                deleted += packages;
              }
            }
            const p = dryRun ? "Would clear" : "Cleared";
            printTo(Destination.Stdout, `${p} ${deleted} cached 'bunx' packages\n`);
          }
          exit(hadErr ? 1 : 0);
        } finally {
          if (rmDir2 !== null) rmDir2.drop();
        }
        unreachable();
      } finally {
        rmBuf.drop();
      }
      unreachable();
    }
    const dir = pinned(pathBufferPoolGet());
    try {
      const fd = getCacheDirectory(pm).handle.fd;
      const outpath = caught((): Bytes => getFdPath(fd, dir.buf), ThrownSysErrorError);
      if (outpath instanceof ThrownSysErrorError) {
        const err = outpath.error;
        packageManagerCommandCrashGettingCacheDirectory(err);
      }
      let result2: true | ThrownErrorError;
      try {
        writer().writeAll(outpath);
        result2 = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        result2 = e;
      }
      exit(0);
    } finally {
      dir.drop();
    }
    unreachable();
  }
  if (eqlComptime(subcommand, letters("default-trusted"))) {
    defaultTrustedCommandExec();
    exit(0);
  }
  if (eqlComptime(subcommand, letters("untrusted"))) {
    untrustedCommandExec(pm);
    exit(0);
  }
  if (eqlComptime(subcommand, letters("trust"))) {
    trustCommandExec(ctx, pm, 1 <= positionals.length ? subarray(positionals, 1) : [], cli.all);
    exit(0);
  }
  if (eqlComptime(subcommand, letters("ls"))) {
    const logLevel = pm.options.logLevel;
    const global = pm.options.global;
    const features = pm.options.localPackageFeatures;
    const depth = pm.options.depth;
    if (depth !== null && depth !== 0) {
      errGeneric("bun pm ls --depth only accepts 0 (direct dependencies, the default). --all lists every installed package");
      exit(1);
    }
    const names: Lasting<Bytes[]> = 1 <= positionals.length ? subarray(positionals, 1) : [];
    // As in `npm ls`, a package name is searched for among all installed packages, and
    // `--depth` takes precedence over `--all`.
    const all = pm.options.depth === null && (names.length !== 0 || cli.all);
    const loadLockfile = loadLockfileFromCwd(pm, true);
    // Before the first `bun add -g`, and after the last package was removed.
    if (global && loadLockfile.kind === LoadResultKind.NotFound) {
      println(`${asUtf8(FileSystem.get().topLevelDirWithoutTrailingSlash())} node_modules${all ? "" : " (0 installed)"}`);
      exit(0);
    }
    packageManagerCommandHandleLoadLockfileErrorsFor(loadLockfile, logLevel, "list");
    const trustedOnly = cli.trustedOnly;
    if (trustedOnly) readTrustedDependencies(pm);
    flush();
    disableBuffering();
    const lockfile = pm.lockfile;
    // If there's no `node_modules`, list every dependency that the lockfile resolved.
    const onDisk = InstalledFilter.init();
    const isInstalled = (dir: Bytes, depId: u32, orInStore: boolean): boolean => {
      if (onDisk !== null) return onDisk.isInstalled(lockfile, dir, depId, orInStore);
      return lockfile.buffers.resolutions.room[depId] < lockfile.packages.len;
    };
    const resolutions = lockfile.buffers.resolutions.all();
    // `--production` and `--omit` exclude a dependency group, along with every package that
    // only that group needs.
    const base = Options.all(0);
    const wanted = pinned(
      lockfileReachablePackages(
        lockfile,
        resolutions,
        new Options(
          base.root,
          features.devDependencies,
          features.optionalDependencies,
          features.peerDependencies,
          /* optionalPeer */ features.peerDependencies,
          base.bundled,
          base.platform,
        ),
      ),
    );
    const selected = (depId: u32): boolean => {
      const name = stringSlice(lockfile.buffers.dependencies.room[depId].name, lockfile.buffers.stringBytes.bytes());
      return (!trustedOnly || isTrusted(pm, depId)) && (names.length === 0 || names.some(other => isSame(other, name)));
    };
    const iterator = pinned(TreeIteratorNodeModules.init(lockfile));
    let maxDepth: usize = 0;
    let installedCount: usize = 0;
    const directories = pinned(new Vec<NodeModulesFolder>());
    for (let nodeModules = iterator.next(null); nodeModules !== null; nodeModules = iterator.next(null)) {
      const dir = nodeModules.relativePath;
      const dependencies = pinned(vecOf<u32>(nodeModules.dependencies.slice()));
      dependencies.retain((given: u32): boolean => wanted.isSetAllowOutOfBound(resolutions[given], false) && isInstalled(dir, given, true));
      installedCount += dependencies.length;
      maxDepth = Math.max(maxDepth, nodeModules.depth + 1);
      directories.push(new NodeModulesFolder(kept(dir), dependencies.all()));
    }
    if (directories.length === 0) return;
    const firstDirectory = directories.remove(0);
    const morePackages = vecOf(filled(maxDepth, false)).all();
    if (firstDirectory.dependencies.length > 1) morePackages[0] = true;
    let found: boolean;
    if (all) {
      if (trustedOnly || names.length !== 0) {
        // `--trusted` and package names select by name, not by position in the tree. A
        // flat list shows a selected package even when its parent is not selected.
        found = printSelectedDependenciesFlat(firstDirectory, directories.all(), lockfile, selected);
      } else {
        printNodeModulesFolderStructure(firstDirectory, null, 0, directories, lockfile, morePackages);
        found = true;
      }
    } else {
      using cwdBuf = pinned(pathBufferPoolGet());
      println(`${asUtf8(cwdOrExit(cwdBuf.buf))} node_modules (${installedCount} installed)`);
      const rootDeps = multiArrayListItemsDependencies(lockfile.packages)[0];
      const from = rootDeps.off;
      const end = rootDeps.end();
      const sortedDependencies = pinned(new Vec<u32>());
      sortedDependencies.reserve(Math.max(end - from, 0));
      for (let item = from; item < end; item++) sortedDependencies.push(item);
      sortedDependencies.retain((given: u32): boolean => behaviorIsEnabled(lockfile.buffers.dependencies.room[given].behavior, features));
      // The root lists a workspace it also declares once per declaration.
      sortIndices(sortedDependencies.all(), (a: u32, b: u32): int => cmpDependencyNames(lockfile, a, b));
      // If the root uses a workspace member's name for a different package, both the
      // member and that package are listed.
      const resolutions = lockfile.buffers.resolutions.all();
      const isMemberRow = (depId: u32): boolean => behaviorIsWorkspace(lockfile.buffers.dependencies.room[depId].behavior);
      sortedDependencies.dedupAt(
        (i, k) =>
          cmpDependencyNames(lockfile, sortedDependencies.room[i], sortedDependencies.room[k]) === 0 &&
          (resolutions[sortedDependencies.room[i]] === resolutions[sortedDependencies.room[k]] ||
            !(isMemberRow(sortedDependencies.room[i]) || isMemberRow(sortedDependencies.room[k]))),
      );
      sortedDependencies.retain((given: u32): boolean => isInstalled(letters("node_modules"), given, false) && selected(given));
      printFlatList(lockfile, sortedDependencies.all());
      found = sortedDependencies.length !== 0;
    }
    if (!found && names.length !== 0) {
      if (logLevel !== LogLevel.Silent) {
        const x = "no packages match: {}";
        const buf = pinned(new Buf());
        let isFirst = true;
        for (const name of names) {
          if (!isFirst) buf.addShort(0x202cn, 2);
          isFirst = false;
          buf.add(name);
        }
        errGeneric(x, [asUtf8(buf.bytes())]);
      }
      exit(1);
    }
    exit(0);
  }
  if (eqlComptime(subcommand, letters("migrate"))) {
    if (!enableForceSaveLockfile(pm.options.enable)) {
      const all: Lasting<Bytes[]> = [zStrFromSliceWithNul(letters("bun.lock\u0000")), zStrFromSliceWithNul(letters("bun.lockb\u0000"))];
      for (const name of all) {
        if (existsZ(name)) {
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}: ${asUtf8(name)} already exists\nrun with --force to overwrite\n`,
          );
          exit(1);
        }
      }
    }
    const logLevel = pm.options.logLevel;
    const pmRaw: PackageManager | null = pm;
    const lockfile: Lockfile | null = pmRaw.lockfile;
    const log = pmRaw.log;
    const loadLockfile: LoadResult = detectAndLoadOtherLockfile(lockfile, fdCwd(), coreTopLevelDir(), pmRaw, log!);
    if (loadLockfile.kind === LoadResultKind.NotFound) {
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: could not find any other lockfile\n`);
      exit(1);
    }
    packageManagerCommandHandleLoadLockfileErrorsFor(loadLockfile, logLevel, "");
    if (pm.options.dryRun) {
      if (logLevel !== LogLevel.Silent) {
        const p = lockfileFormatFilename(loadResultSaveFormat(loadLockfile, pm.options));
        printTintedTo(Destination.Stdout, c => `${c.r}${c.d}dry run:${c.r} would write ${asUtf8(p)}\n`);
      }
      flush();
      exit(0);
    }
    writeMigrated(pm);
    pm.lockfile.saveToDisk(loadLockfile, pm.options);
    exit(0);
  }
  if (eqlComptime(subcommand, letters("version"))) {
    pmVersionCommandExec(ctx, pm, positionals, cwd);
    exit(0);
  }
  if (eqlComptime(subcommand, letters("why"))) {
    whyCommandExecFromPm(pm, positionals);
    exit(0);
  }
  if (eqlComptime(subcommand, letters("diff"))) {
    cliPmDiffCommandExec(pm, positionals, cli.diffArgs.all(), diffFlags, cwd);
    exit(0);
  }
  if (eqlComptime(subcommand, letters("licenses"))) {
    pmLicensesCommandExec(pm, positionals, cwd, licensesFlags);
    exit(0);
  }
  if (eqlComptime(subcommand, letters("pkg"))) {
    pmPkgCommandExec(ctx, pm, positionals, cwd);
    exit(0);
  }
  if (eqlComptime(subcommand, letters("fetch"))) {
    cliPmFetchCommandExec(ctx, pm, cwd);
    exit(0);
  }
  CommandLineArguments.printHelp(Subcommand.Pm);
  if (subcommand.length !== 0) {
    const p = subcommand;
    printTintedTo(Destination.Stderr, c => `\n${c.red}error${c.r}: unknown command "${asUtf8(p)}"\n`);
    flush();
    exit(1);
  }
  exit(0);
}

function printNodeModulesFolderStructure(
  directory: NodeModulesFolder,
  directoryPackageId: u32 | null,
  depth: usize,
  directories: Pinned<Vec<NodeModulesFolder>>,
  lockfile: Lockfile,
  morePackages: Lasting<boolean[]>,
): void {
  const resolutions = multiArrayListItemsResolution(lockfile.packages);
  const stringBytes = lockfile.buffers.stringBytes.bytes();
  for (let i = 0; i < depth; i++) {
    if (i === depth - 1) {
      if (morePackages[i]) {
        printTintedTo(Destination.Stdout, c => `${c.d}\xe2\x94\x9c\xe2\x94\x80\xe2\x94\x80${c.r}`);
      } else if (enableColorFor(Destination.Stdout)) {
        printTo(Destination.Stdout, "\u001b[2m\xe2\x94\x94\xe2\x94\x80\xe2\x94\x80\u001b[0m");
      } else {
        printTo(Destination.Stdout, "\xe2\x94\x94\xe2\x94\x80\xe2\x94\x80");
      }
    } else if (morePackages[i]) {
      printTintedTo(Destination.Stdout, c => `${c.d}\xe2\x94\x82${c.r}   `);
    } else if (enableColorFor(Destination.Stdout)) {
      printTo(Destination.Stdout, "    ");
    } else {
      printTo(Destination.Stdout, "    ");
    }
  }
  if (directoryPackageId !== null) {
    let path = directory.relativePath;
    if (depth !== 0) {
      printTo(Destination.Stdout, " ");
      for (let i = 0; i < depth; i++) {
        const j = indexOf(path, letters("node_modules"));
        if (j !== null) path = path.subarray(j + 12 + 1);
      }
    }
    const directoryVersion = forTerminal(resolutions[directoryPackageId].fmt(stringBytes, PathSep.Auto));
    const j = indexOf(path, letters("node_modules"));
    if (j !== null) path = path.subarray(0, j - 1);
    const path2 = path;
    printTintedTo(
      Destination.Stdout,
      c =>
        `${formatted(f => escapeControlCharsFmt_BStr(path2, f))}${c.d}@${formatted(f => escapeControlCharsFmt(directoryVersion, f, redactedFmt))}${c.r}\n`,
    );
  } else {
    using cwdBuf = pinned(pathBufferPoolGet());
    const path = cwdOrExit(cwdBuf.buf);
    println(`${asUtf8(path)} node_modules`);
  }
  const sortedDependencies = pinned(vecOf(directory.dependencies.slice()));
  sortIndicesUnstable(sortedDependencies.all(), (a, b) => cmpDependencyNames(lockfile, a, b));
  const sortedLen = sortedDependencies.length;
  const all = sortedDependencies.all();
  for (let index = 0; index < all.length; index++) {
    const dependencyId = all[index];
    const packageName = stringSlice(lockfile.buffers.dependencies.room[dependencyId].name, stringBytes);
    // `@scope/name` keeps its `/` in the path of a tree.
    const possiblePath = pinned(GenericPath.fromU8(directory.relativePath));
    possiblePath.pushTrailingSepHeapBackend();
    possiblePath.extendFromSlice(packageName);
    possiblePath.push(letters("node_modules"));
    if (index + 1 === sortedLen) morePackages[depth] = false;
    const packageId = lockfile.buffers.resolutions.room[dependencyId];
    let dirIndex: usize = 0;
    let foundNodeModules: boolean = false;
    while (dirIndex < directories.length) {
      // A node_modules is removed from the list before it is printed.
      if (isSame(possiblePath.asSlice(), directories.room[dirIndex].relativePath)) {
        foundNodeModules = true;
        const next = directories.remove(dirIndex);
        let newDepth: usize = 0;
        let tempPath = possiblePath.asSlice();
        for (;;) {
          const j = indexOf(tempPath.subarray(12), letters("node_modules"));
          if (j === null) break;
          newDepth++;
          tempPath = tempPath.subarray(j + 12);
        }
        morePackages[newDepth] = true;
        printNodeModulesFolderStructure(next, packageId, newDepth, directories, lockfile, morePackages);
      }
      dirIndex++;
    }
    if (foundNodeModules) continue;
    for (let i = 0; i < depth; i++) {
      if (morePackages[i]) {
        printTintedTo(Destination.Stdout, c => `${c.d}\xe2\x94\x82${c.r}   `);
      } else if (enableColorFor(Destination.Stdout)) {
        printTo(Destination.Stdout, "    ");
      } else {
        printTo(Destination.Stdout, "    ");
      }
    }
    if (morePackages[depth]) {
      printTintedTo(Destination.Stdout, c => `${c.d}\xe2\x94\x9c\xe2\x94\x80\xe2\x94\x80${c.r} `);
    } else if (enableColorFor(Destination.Stdout)) {
      printTo(Destination.Stdout, "\u001b[2m\xe2\x94\x94\xe2\x94\x80\xe2\x94\x80\u001b[0m ");
    } else {
      printTo(Destination.Stdout, "\xe2\x94\x94\xe2\x94\x80\xe2\x94\x80 ");
    }
    const p = packageName;
    const p2 = forTerminal(resolutions[packageId].fmt(stringBytes, PathSep.Auto));
    printTintedTo(
      Destination.Stdout,
      c => `${formatted(f => escapeControlCharsFmt_BStr(p, f))}${c.d}@${formatted(f => escapeControlCharsFmt(p2, f, redactedFmt))}${c.r}\n`,
    );
  }
}

/** Returns whether any package was listed. */
function printSelectedDependenciesFlat(
  firstDirectory: NodeModulesFolder,
  directories: Lasting<NodeModulesFolder[]>,
  lockfile: Lockfile,
  selected: (a: u32) => boolean,
): boolean {
  using cwdBuf = pinned(pathBufferPoolGet());
  const path = cwdOrExit(cwdBuf.buf);
  println(`${asUtf8(path)} node_modules`);
  const seen = handleOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(lockfile.packages.len));
  const listed = pinned(new Vec<u32>());
  for (const folder of [firstDirectory] as const) {
    for (const depId of folder.dependencies) {
      const packageId = lockfile.buffers.resolutions.room[depId];
      if (!seen.isSet(packageId) && selected(depId)) {
        seen.set(packageId);
        listed.push(depId);
      }
    }
  }
  for (const folder of directories) {
    for (const depId of folder.dependencies) {
      const packageId = lockfile.buffers.resolutions.room[depId];
      if (!seen.isSet(packageId) && selected(depId)) {
        seen.set(packageId);
        listed.push(depId);
      }
    }
  }
  sortIndicesUnstable(listed.all(), (a, b) => cmpDependencyNames(lockfile, a, b));
  printFlatList(lockfile, listed.all());
  return listed.length !== 0;
}

/** `InstalledFilter` kept `depId`, so it resolves to a package of `lockfile`. The same holds for `printFlatList`. */
function isTrusted(pm: PackageManager, depId: u32): boolean {
  const lockfile = pm.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const packageId = lockfile.buffers.resolutions.room[depId];
  return lockfile.hasTrustedDependency(
    pm.options,
    stringSlice(lockfile.buffers.dependencies.room[depId].name, buf),
    stringSlice(multiArrayListItemsName(lockfile.packages)[packageId], buf),
    multiArrayListItemsResolution(lockfile.packages)[packageId],
  );
}

function printFlatList(lockfile: Lockfile, dependencyIds: Lasting<u32[]>): void {
  const stringBytes = lockfile.buffers.stringBytes.bytes();
  for (let index = 0; index < dependencyIds.length; index++) {
    const depId = dependencyIds[index];
    const packageId = lockfile.buffers.resolutions.room[depId];
    const name = stringSlice(lockfile.buffers.dependencies.room[depId].name, stringBytes);
    const name2 = name;
    const resolution = forTerminal(multiArrayListItemsResolution(lockfile.packages)[packageId].fmt(stringBytes, PathSep.Auto));
    if (index + 1 < dependencyIds.length) {
      printTintedTo(
        Destination.Stdout,
        c =>
          `${c.d}\xe2\x94\x9c\xe2\x94\x80\xe2\x94\x80${c.r} ${formatted(f => escapeControlCharsFmt_BStr(name2, f))}${c.r}${c.d}@${formatted(f => escapeControlCharsFmt(resolution, f, redactedFmt))}${c.r}\n`,
      );
    } else if (enableColorFor(Destination.Stdout)) {
      printTo(
        Destination.Stdout,
        `\u001b[2m\xe2\x94\x94\xe2\x94\x80\xe2\x94\x80\u001b[0m ${formatted(f => escapeControlCharsFmt_BStr(name2, f))}\u001b[0m\u001b[2m@${formatted(f => escapeControlCharsFmt(resolution, f, redactedFmt))}\u001b[0m\n`,
      );
    } else {
      printTo(
        Destination.Stdout,
        `\xe2\x94\x94\xe2\x94\x80\xe2\x94\x80 ${formatted(f => escapeControlCharsFmt_BStr(name2, f))}@${formatted(f => escapeControlCharsFmt(resolution, f, redactedFmt))}\n`,
      );
    }
  }
}
