"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, kept } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, orderOf, unreachable } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { ToRef } from "../../../rust/pointers.ts";
import { Vec, chunkByList, pinned } from "../../../rust/vec.ts";
import { i64, int, letters } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { Indentation, Source } from "../../ast/index.ts";
import { escapeControlCharsFmt_BStr, quote } from "../../bun-core/fmt.ts";
import { NodeId, crash, package_json_version_with_sha, startTime } from "../../bun-core/global.ts";
import {
  Destination,
  enableAnsiColorsStderr,
  err as outputErr,
  errGeneric,
  errSys,
  print,
  printStartEndStdout,
  printTintedTo,
  printTo,
} from "../../bun-core/output.ts";
import { Progress } from "../../bun-core/progress.ts";
import { fdCwd } from "../../bun-core/util.ts";
import { ArrayHashMap, StringArrayHashMap } from "../../collections/array-hash-map.ts";
import { ArrayIdentityContext } from "../../collections/identity-context.ts";
import { sortSliceBy } from "../../collections/index-sort.ts";
import { ownEql2, ownHash3 } from "../../common/traits.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { NodeLinker } from "../../install-types/node-linker.ts";
import { LinkOrder, findBinConflicts } from "../../install/bin.ts";
import { ErrorKind, ThrownInstallErrorError, errorErrNameName } from "../../install/error.ts";
import { storeFolders } from "../../install/isolated-install.ts";
import { ALIVE_COUNT } from "../../install/lifecycle-script-runner.ts";
import { DEFAULT_TRUSTED_DEPENDENCIES_LIST, type Lockfile, loadResultNodeLinker } from "../../install/lockfile.ts";
import { multiArrayListItemsName, multiArrayListItemsResolution, multiArrayListItemsScripts } from "../../install/lockfile/package.ts";
import { type List, PrintFormat, type Scripts, scriptsGetList } from "../../install/lockfile/package/scripts.ts";
import { TreeIteratorNodeModules } from "../../install/lockfile/tree.ts";
import { hasEnoughTimePassedBetweenWaitingMessages, loadLockfileFromCwd, logMut } from "../../install/package-manager.ts";
import { writeMigrated } from "../../install/package-manager/package-json-write-back.ts";
import { editTrustedDependencies } from "../../install/package-manager/package-jsoneditor.ts";
import { updateLockfileIfNeeded } from "../../install/package-manager/package-manager-directories.ts";
import { sleep, spawnPackageLifecycleScripts } from "../../install/package-manager/package-manager-lifecycle.ts";
import {
  doRunScripts,
  enableFrozenLockfile,
  logLevelIsVerbose,
  logLevelShowProgress,
} from "../../install/package-manager/package-manager-options.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { progressStringsScript } from "../../install/package-manager/progress-strings.ts";
import { withInstallTree, withInstallTree_ResultVecBlockedRuntimeErrorErrorFn } from "../../install/prune.ts";
import { TAG_Root, TAG_Symlink, TAG_Workspace } from "../../install/resolution.ts";
import { ThrownJsPrinterErrorError, errorName as jsPrinterErrorErrorName } from "../../js-printer/error.ts";
import { BufferWriter, PrintJsonOptions, Writer, printJson } from "../../js-printer/index.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { nanoTimestamp } from "../../model/core/util/time.ts";
import type { ContextData } from "../../options-types/context.ts";
import { ThrownParsersErrorError, errorName as parsersErrorErrorName } from "../../parsers/error.ts";
import { parseUtf8 } from "../../parsers/json.ts";
import { GenericPath } from "../../paths/path.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { packageManagerCommandHandleLoadLockfileErrorsFor } from "./package-manager-command.ts";
import { ThrownRuntimeErrorError, errorFromInstallErrorError, viaSysError } from "../error.ts";
import { builderStringHash, stringSlice } from "../../semver/index.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { O_CLOEXEC, RDWR, existsZ, ftruncate, readlink } from "../../sys/index.ts";

/**
 * Trust comes from what the package.json files say now, like for an install. Returns what the
 * lockfile had recorded.
 */
export function readTrustedDependencies(pm: PackageManager): Pinned<ArrayHashMap<u32, Bytes, ArrayIdentityContext>> | null {
  const log = logMut(pm);
  const recorded = pm.lockfile.readTrustedDependenciesFromManifests(pm.workspacePackageJsonCache, log);
  if (!(recorded instanceof ThrownInstallErrorError)) return recorded;
  const err = recorded.error;
  log.print(errorWriter());
  outputErr(errorErrNameName(err), "failed to read trustedDependencies");
  crash();
}

const CANNOT_TRUST: string = "cannot trust by name: add it to your package.json dependencies";

const enum Action {
  Skip,
  Run,
  /**
   * The package is trusted, but its scripts only run on the next install. See
   * `Blocked.inGlobalStore`.
   */
  Defer,
}

/** An installed dependency whose lifecycle scripts the installers do not run. */
export class Blocked implements Value {
  constructor(
    readonly depId: u32,
    readonly packageId: u32,
    /** The id in the install tree, for a hoisted package. */
    readonly treeId: u32 | null,
    /** Scripts run deepest first, like during an install. */
    readonly depth: usize,
    readonly scriptsList: Inline<Pinned<List>>,
    /**
     * Other projects share the directory, so nothing runs there until an install moves the
     * package.
     */
    readonly inGlobalStore: boolean,
    public action: Action,
  ) {}

  /**
   * The same check as in the installers: the scripts of the project and its workspaces always
   * run, and every other package needs trust.
   */
  static scriptsAt(pm: PackageManager, depId: u32, packageId: u32, folder: Bytes): Pinned<List> | null {
    const lockfile = pm.lockfile;
    const buf = lockfile.buffers.stringBytes.bytes();
    const packages = lockfile.packages;
    // called alias because a dependency name is not always the package name
    const alias = stringSlice(lockfile.buffers.dependencies.room[depId].name, buf);
    const resolution = multiArrayListItemsResolution(packages)[packageId];
    if (
      resolution.tag === TAG_Root ||
      resolution.tag === TAG_Workspace ||
      lockfile.hasTrustedDependency(pm.options, alias, stringSlice(multiArrayListItemsName(packages)[packageId], buf), resolution)
    )
      return null;
    const scripts: Gc<Ref<Scripts>> = new Ref<Scripts>(multiArrayListItemsScripts(packages)[packageId]);
    // Pass `true` to get the scripts that will run once the package is trusted.
    const result = scriptsGetList(new ToRef<Scripts>(scripts), logMut(pm), folder, alias, resolution, true);
    if (!(result instanceof ThrownInstallErrorError)) {
      const list = result;
      return list !== null && list.total > 0 ? list : null;
    }
    if (result instanceof ThrownInstallErrorError && result.error.kind === ErrorKind.Sys && result.error.value === SystemErrno.ENOENT)
      return null;
    if (!(result instanceof ThrownInstallErrorError)) unreachable();
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(result.error));
  }

  static findAll(pm: PackageManager, linker: NodeLinker): Vec<Pinned<Blocked>> {
    // If there is no `node_modules/.bun`, another tool created `node_modules`. In that case,
    // look for each package where it resolves from.
    const store = pinned(GenericPath.fromTopLevelDir());
    store.push(letters("node_modules/.bun"));
    if (linker === NodeLinker.Isolated && existsZ(store.asSlice())) return Blocked.findInStore(pm);
    // The tree saved in the lockfile also has the dependencies that packages bundle, and no
    // install runs the scripts of those. The install tree leaves them out.
    let e: ThrownInstallErrorError;
    const result = withInstallTree_ResultVecBlockedRuntimeErrorErrorFn(pm, a => {
      return Blocked.findInTree(a);
    });
    if (result instanceof ThrownInstallErrorError) {
      e = result;
      throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
    }
    if (result instanceof ThrownRuntimeErrorError) throw result;
    return result.moved();
  }

  static findInStore(pm: PackageManager): Vec<Pinned<Blocked>> {
    const lockfile = pm.lockfile;
    const buf = lockfile.buffers.stringBytes.bytes();
    const blocked = pinned(new Vec<Pinned<Blocked>>());
    const topLevelDir = pinned(GenericPath.fromTopLevelDir());
    const linkBuf = pinned(pathBufferPoolGet());
    try {
      for (const item of storeFolders(pm, lockfile).all()) {
        const entryDir = pinned(topLevelDir.pushScoped(item.entryDir.bytes()));
        try {
          const isLink = multiArrayListItemsResolution(lockfile.packages)[item.pkgId].tag === TAG_Symlink;
          const name = isLink
            ? lockfile.buffers.dependencies.room[item.depId].name
            : multiArrayListItemsName(lockfile.packages)[item.pkgId];
          const path = pinned(GenericPath.fromParts([entryDir.path.asSlice(), letters("node_modules"), stringSlice(name, buf)]));
          const scriptsList = Blocked.scriptsAt(pm, item.depId, item.pkgId, path.asSlice());
          if (scriptsList === null) continue;
          const { depId: x, pkgId: x2, depth: x3 } = item;
          const inGlobalStore =
            !isLink && !(caught(() => readlink(entryDir.path.asSlice(), linkBuf.buf), ThrownSysErrorError) instanceof ThrownSysErrorError);
          blocked.push(
            new Blocked(
              /* depId */ x,
              /* packageId */ x2,
              /* treeId */ null,
              /* depth */ x3,
              scriptsList.moved(),
              inGlobalStore,
              Action.Skip,
            ),
          );
        } finally {
          entryDir.drop();
        }
      }
      return blocked.moved();
    } finally {
      linkBuf.drop();
    }
  }

  static findInTree(pm: PackageManager): Vec<Pinned<Blocked>> {
    const lockfile = pm.lockfile;
    const buf = lockfile.buffers.stringBytes.bytes();
    const resolutions = lockfile.buffers.resolutions.all();
    const blocked = pinned(new Vec<Pinned<Blocked>>());
    const topLevelDir = pinned(GenericPath.fromTopLevelDir());
    const treeIterator = pinned(TreeIteratorNodeModules.init(lockfile));
    for (let nodeModules = treeIterator.next(null); nodeModules !== null; nodeModules = treeIterator.next(null)) {
      using path = pinned(topLevelDir.pushScoped(nodeModules.relativePath));
      if (!existsZ(path.path.asSlice())) continue;
      for (const depId of nodeModules.dependencies) {
        const packageId = resolutions[depId];
        if (packageId >= lockfile.packages.len || lockfile.isFolderInsideDeclarer(depId)) continue;
        const alias = lockfile.buffers.dependencies.room[depId].name;
        using folder = pinned(path.path.pushScoped(stringSlice(alias, buf)));
        const scriptsList = Blocked.scriptsAt(pm, depId, packageId, folder.path.asSlice());
        if (scriptsList !== null)
          blocked.push(
            new Blocked(
              depId,
              packageId,
              nodeModules.treeId,
              nodeModules.depth,
              scriptsList.moved(),
              /* inGlobalStore */ false,
              Action.Skip,
            ),
          );
      }
    }
    return blocked.moved();
  }

  static findBinConflicts(pm: PackageManager, blocked: Lasting<Pinned<Blocked>[]>): void {
    if (blocked.every(x => x.treeId === null)) return;
    const result = withInstallTree(pm, pm2 => {
      const directPackages = pinned(LinkOrder.directPackages(pm2.lockfile));
      for (const info of blocked) {
        const treeId = info.treeId;
        if (treeId !== null && info.action === Action.Run)
          info.scriptsList.binConflicts.become(findBinConflicts(pm2.lockfile, directPackages, treeId, info.depId));
      }
    });
    let e: ThrownInstallErrorError;
    if (result instanceof ThrownInstallErrorError) {
      e = result;
      throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
    }
    if (result instanceof ThrownRuntimeErrorError) throw result;
  }

  /** (dependency name, the name `trustedDependencies` knows the package by) */
  names(this: Pinned<Blocked>, lockfile: Lockfile): [Bytes, Bytes] {
    const buf = lockfile.buffers.stringBytes.bytes();
    const alias = stringSlice(lockfile.buffers.dependencies.room[this.depId].name, buf);
    const pkgName = stringSlice(multiArrayListItemsName(lockfile.packages)[this.packageId], buf);
    const trustedName = multiArrayListItemsResolution(lockfile.packages)[this.packageId].trustedName(alias, pkgName);
    return [alias, trustedName];
  }

  /**
   * Returns true if an install runs the package's scripts once its name is in
   * `trustedDependencies`. `bun pm trust` doesn't run the scripts of any other package.
   */
  canTrust(this: Pinned<Blocked>, lockfile: Lockfile): boolean {
    "use inline";
    return lockfile.canTrustByName(this.names(lockfile)[0], multiArrayListItemsResolution(lockfile.packages)[this.packageId]);
  }

  print(this: Pinned<Blocked>, lockfile: Lockfile, format: PrintFormat): void {
    this.scriptsList.printScripts(
      multiArrayListItemsResolution(lockfile.packages)[this.packageId],
      lockfile.buffers.stringBytes.bytes(),
      format,
    );
    // `printScripts` names the package by its folder.
    const [alias, trustedName] = this.names(lockfile);
    if (!isSame(trustedName, alias)) {
      const p = quote(trustedName);
      printTintedTo(Destination.Stdout, c => ` ${c.d}alias of${c.r} ${displayed(p)}\n`);
    }
    if (!this.canTrust(lockfile)) {
      const p = CANNOT_TRUST as string;
      printTintedTo(Destination.Stdout, c => ` ${c.d}${p}${c.r}\n`);
    }
    printTo(Destination.Stdout, "\n");
  }
}

export function defaultTrustedCommandExec(): void {
  "use tool";
  print(`Default trusted dependencies (${DEFAULT_TRUSTED_DEPENDENCIES_LIST.deref().length}):\n`);
  for (const name of DEFAULT_TRUSTED_DEPENDENCIES_LIST.deref().all()) {
    printTintedTo(Destination.Stdout, c => ` ${c.d}-${c.r} ${asUtf8(name)}\n`);
  }
}

export function untrustedCommandExec(pm: PackageManager): void {
  "use tool";
  const p = package_json_version_with_sha;
  printTintedTo(Destination.Stderr, c => `${c.r}${c.b}bun pm untrusted ${c.r}${c.d}v${p}${c.r}\n\n`);
  flush();
  const logLevel = pm.options.logLevel;
  const loadLockfile = loadLockfileFromCwd(pm, true);
  packageManagerCommandHandleLoadLockfileErrorsFor(loadLockfile, logLevel, "list");
  const linker = loadResultNodeLinker(loadLockfile, pm.lockfile, pm.options.nodeLinker);
  const result = updateLockfileIfNeeded(pm, loadLockfile);
  let e: ThrownInstallErrorError;
  if (result instanceof ThrownInstallErrorError) {
    e = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  readTrustedDependencies(pm);
  const blocked = pinned(Blocked.findAll(pm, linker));
  //bun.com/docs/install/lifecycle#trusteddependencies<r>\n"
  if (blocked.length === 0) {
    printTintedTo(
      Destination.Stdout,
      c =>
        `Found ${c.b}0${c.r} untrusted dependencies with scripts.\n\nThis means all packages with scripts are in "trustedDependencies" or none of your dependencies have scripts.\n\nFor more information, visit ${c.magenta}https://bun.com/docs/install/lifecycle#trusteddependencies${c.r}\n`,
    );
    return;
  }
  for (const info of blocked.all()) info.print(pm.lockfile, PrintFormat.Untrusted);
  const p02 = pm.options.global ? "-g " : "";
  printTintedTo(
    Destination.Stdout,
    c =>
      `These dependencies had their lifecycle scripts blocked during install.\n\nIf you trust them and wish to run their scripts, use ${c.d}\`${c.r}${c.blue}bun pm ${p02}trust${c.r}${c.d}\`${c.r}.\n`,
  );
}

function trustCommandErrorExpectedArgs(): never {
  "use inline";
  errGeneric("expected package name(s) or --all");
  crash();
}

function trustCommandPrintErrorZeroUntrustedDependenciesFound(trustAll: boolean, packagesToTrust: Lasting<Bytes[]>): void {
  print("\n");
  if (trustAll) {
    errGeneric("0 scripts ran. This means all dependencies are already trusted or none have scripts.");
    return;
  }
  errGeneric("0 scripts ran. The following packages are already trusted, don't have scripts to run, or don't exist:\n\n");
  for (const arg of packagesToTrust) {
    printTintedTo(Destination.Stderr, c => ` ${c.d}-${c.r} ${asUtf8(arg)}\n`);
  }
}

function trustCommandPrintAliasedArgs(aliasedArgs: Pinned<StringArrayHashMap<Bytes>>): void {
  if (aliasedArgs.inner.count() === 0) return;
  // The listing above went to stdout. Flush it, so that the notes come after it on a
  // terminal.
  flush();
  const all = aliasedArgs.inner.getKeys();
  const values = aliasedArgs.inner.getValues<Bytes, Vec<Bytes>, Bytes>();
  const count = Math.min(all.length, values.length);
  for (let i = 0; i < count; i++) {
    const alias = all[i];
    const trustedName = values[i];
    const p = quote(alias);
    const p2 = quote(trustedName);
    const p3 = quote(trustedName);
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.blue}note${c.r}${c.d}:${c.r} ${displayed(p)} is an alias of ${displayed(p2)}, run 'bun pm trust ${displayed(p3)}' to trust it\n`,
    );
  }
}

function trustCommandPrintDryRun(
  lockfile: Lockfile,
  blocked: Lasting<Pinned<Blocked>[]>,
  packageNamesToAdd: Pinned<StringArrayHashMap<true>>,
): void {
  let totalScripts: usize = 0;
  let totalPackages: usize = 0;
  print("\n");
  for (const info of blocked) {
    if (info.action !== Action.Run) continue;
    totalPackages++;
    totalScripts += info.scriptsList.total;
    info.print(lockfile, PrintFormat.Untrusted);
  }
  const p = totalScripts !== 1 ? "s" : "";
  const p2 = totalPackages !== 1 ? "s" : "";
  const p3 = totalScripts;
  const p4 = totalPackages;
  printTintedTo(
    Destination.Stdout,
    c => `${c.r}${c.d}dry run:${c.r} would run ${c.b}${p3}${c.r} script${p} across ${c.b}${p4}${c.r} package${p2}\n`,
  );
  printTintedTo(Destination.Stdout, c => `${c.r}${c.d}dry run:${c.r} would add to trustedDependencies:\n`);
  for (const name of packageNamesToAdd.inner.getKeys()) {
    const p02 = name;
    printTintedTo(Destination.Stdout, c => ` ${c.d}-${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p02, f))}\n`);
  }
  flush();
}

export function trustCommandExec(ctx: ContextData, pm: PackageManager, packagesToTrust: Lasting<Bytes[]>, trustAll: boolean): void {
  "use tool";
  const p = package_json_version_with_sha;
  printTintedTo(Destination.Stderr, c => `${c.r}${c.b}bun pm trust ${c.r}${c.d}v${p}${c.r}\n`);
  flush();
  if (!trustAll && packagesToTrust.length === 0) trustCommandErrorExpectedArgs();
  if (!doRunScripts(pm.options.do_)) {
    errGeneric("lifecycle scripts are disabled (ignore-scripts), nothing to run");
    crash();
  }
  if (enableFrozenLockfile(pm.options.enable) && !pm.options.dryRun) {
    errGeneric("the lockfile is frozen, so bun pm trust can't update package.json and the lockfile");
    crash();
  }
  const { logLevel, dryRun, maxConcurrentLifecycleScripts: maxConcurrent } = pm.options;
  const loadLockfile = loadLockfileFromCwd(pm, true);
  packageManagerCommandHandleLoadLockfileErrorsFor(loadLockfile, logLevel, "trust");
  const linker = loadResultNodeLinker(loadLockfile, pm.lockfile, pm.options.nodeLinker);
  const result = updateLockfileIfNeeded(pm, loadLockfile);
  let e: ThrownInstallErrorError;
  if (result instanceof ThrownInstallErrorError) {
    e = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  const recorded = readTrustedDependencies(pm);
  const blocked = pinned(Blocked.findAll(pm, linker));
  sortSliceBy(blocked.all(), (a, b): int => orderOf(b.depth, a.depth));
  const lockfile = pm.lockfile;
  const packageNamesToAdd = pinned(StringArrayHashMap.default2<true>());
  // alias given on the command line -> the name its package is trusted under
  const aliasedArgs = pinned(StringArrayHashMap.default2<Bytes>());
  const undeclaredArgs = pinned(StringArrayHashMap.default2<true>());
  let scriptsCount: usize = 0;
  const named = (name: Bytes): boolean => packagesToTrust.some(x => isSame(x, name));
  for (const info of blocked.all()) {
    const [alias, trustedName] = info.names(lockfile);
    if (!trustAll && !named(trustedName)) {
      if (!isSame(trustedName, alias) && named(alias)) aliasedArgs.put(alias, kept(trustedName));
      continue;
    }
    if (!info.canTrust(lockfile)) {
      undeclaredArgs.putTrue(trustedName, true);
      continue;
    }
    packageNamesToAdd.putTrue(trustedName, true);
    if (info.inGlobalStore) {
      info.action = Action.Defer;
    } else {
      info.action = Action.Run;
      scriptsCount += info.scriptsList.total;
    }
  }
  if (packageNamesToAdd.inner.count() === 0) {
    trustCommandPrintErrorZeroUntrustedDependenciesFound(trustAll, packagesToTrust);
    trustCommandPrintAliasedArgs(aliasedArgs);
    for (const name of undeclaredArgs.inner.getKeys()) {
      const p02 = quote(name);
      const p = CANNOT_TRUST as string;
      printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} ${displayed(p02)} ${p}\n`);
    }
    crash();
  }
  if (dryRun) {
    trustCommandPrintDryRun(lockfile, blocked.all(), packageNamesToAdd);
    return;
  }
  Blocked.findBinConflicts(pm, blocked.all());
  // Opened before any script runs: a script whose trust cannot be recorded must not run.
  const rootPackageJsonPath = pm.rootPackageJsonPath;
  const cwd = fdCwd();
  const flags = RDWR | O_CLOEXEC;
  const file = caught((): Pinned<File> => File.openat(cwd, rootPackageJsonPath, flags, 0), ThrownSysErrorError);
  if (file instanceof ThrownSysErrorError) {
    const err = file.error;
    errSys(err, 'could not open "{s}" for writing', [asUtf8(rootPackageJsonPath)]);
    printTintedTo(
      Destination.Stderr,
      c => `${c.blue}note${c.r}${c.d}:${c.r} bun pm trust adds the packages to trustedDependencies in package.json\n`,
    );
    crash();
  }
  let rootFileLives = true;
  try {
    const progress = logLevelShowProgress(logLevel);
    if (progress) {
      pm.progress.supportsAnsiEscapeCodes = enableAnsiColorsStderr();
      pm.progress.start(NOTHING, 0);
      pm.progress.startChild(NodeId.Scripts, progressStringsScript(), scriptsCount);
      pm.scriptsNode = NodeId.Scripts as NodeId | null;
    }
    for (const sameDepth of chunkByList(blocked.all(), (a: Pinned<Blocked>, b: Pinned<Blocked>): boolean => a.depth === b.depth)) {
      for (const info of sameDepth) {
        if (info.action !== Action.Run) continue;
        while (ALIVE_COUNT[0] >= maxConcurrent) {
          if (logLevelIsVerbose(logLevel) && hasEnoughTimePassedBetweenWaitingMessages(pm)) {
            const p02 = ALIVE_COUNT[0];
            printTintedTo(Destination.Stderr, c => `${c.d}[PackageManager]${c.r} waiting for ${p02} scripts\n`);
          }
          sleep(pm);
        }
        const packageLifecycleScripts = spawnPackageLifecycleScripts(pm, info.scriptsList.clone(), false, false, null);
        let e: ThrownInstallErrorError;
        if (packageLifecycleScripts instanceof ThrownInstallErrorError) {
          e = packageLifecycleScripts;
          throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
        }
        if (progress) {
          pm.progress.activate(NodeId.Scripts);
          pm.progress.refresh();
        }
      }
      while (pm.pendingLifecycleScriptTasksAt[0] > 0) sleep(pm);
    }
    if (progress) {
      pm.progress.end();
      pm.progress.become(Progress.default());
      pm.scriptsNode = null;
    }
    // A migration's package.json edits must hit disk before the re-read below.
    writeMigrated(pm);
    const packageJsonContents: Pinned<Buf> = viaSysError(() => file.readToEnd());
    const packageJsonSource = pinned(Source.initPathString(rootPackageJsonPath, packageJsonContents.bytes()));
    const utf8 = parseUtf8(packageJsonSource, ctx.logMut());
    if (utf8 instanceof ThrownParsersErrorError) {
      const err = utf8.error;
      ctx.logRef().print(errorWriter());
      errGeneric("failed to parse package.json: {s}", [parsersErrorErrorName(err)]);
      crash();
    }
    const v = utf8;
    let packageJson: Expr = v;
    let totalScriptsRan: usize = 0;
    let totalPackagesWithScripts: usize = 0;
    let totalSkippedPackages: usize = 0;
    let totalDeferredPackages: usize = 0;
    // The lockfile records whose scripts have run. An install runs the scripts of any name that
    // isn't recorded.
    const ran =
      recorded ?? pinned(ArrayHashMap.default2<u32, Bytes, ArrayIdentityContext, typeof ArrayIdentityContext>(ArrayIdentityContext));
    print("\n");
    const lockfile = pm.lockfile;
    for (const info of blocked.all()) {
      switch (info.action) {
        case Action.Skip:
          totalSkippedPackages++;
          break;
        case Action.Defer:
          totalDeferredPackages++;
          break;
        default: {
          totalPackagesWithScripts++;
          totalScriptsRan += info.scriptsList.total;
          const trustedName = info.names(lockfile)[1];
          ran.putU32(int(builderStringHash(trustedName) & 0xffffffffn), kept(trustedName), ownHash3, ownEql2);
          break;
        }
      }
      info.print(lockfile, info.action === Action.Run ? PrintFormat.Completed : PrintFormat.Untrusted);
    }
    packageJson = editTrustedDependencies(packageJson, packageNamesToAdd.inner.keysMut());
    if (totalScriptsRan > 0) {
      pm.lockfile.trustedDependencies = ran;
      pm.lockfile.saveToDisk(loadLockfile, pm.options);
    }
    const bufferWriter = pinned(BufferWriter.init());
    bufferWriter.buffer.list.reserve(Math.max(packageJsonContents.length + 1 - bufferWriter.buffer.list.length, 0));
    bufferWriter.appendNewline = packageJsonContents.length !== 0 && packageJsonContents.room[packageJsonContents.length - 1] === 10;
    const packageJsonWriter = pinned(Writer.init(bufferWriter));
    const json = printJson(packageJsonWriter, packageJson, packageJsonSource, new PrintJsonOptions(Indentation.default(), null, false));
    if (json instanceof ThrownJsPrinterErrorError) {
      const err = json.error;
      errGeneric("failed to print package.json: {s}", [jsPrinterErrorErrorName(err)]);
      crash();
    }
    const newPackageJsonContents = packageJsonWriter.ctx.writtenWithoutTrailingZero();
    viaSysError(() => file.pwriteAll(newPackageJsonContents, 0n));
    failureOf(() => ftruncate(file.handle, i64(newPackageJsonContents.length)), ThrownSysErrorError);
    rootFileLives = false;
    file.drop();
    if (totalScriptsRan > 0) {
      const p = totalScriptsRan > 1 ? "s" : "";
      const p2 = totalPackagesWithScripts > 1 ? "s" : "";
      const p02 = totalScriptsRan;
      const p3 = totalPackagesWithScripts;
      printTintedTo(Destination.Stdout, c => ` ${c.green}${p02}${c.r} script${p} ran across ${p3} package${p2} `);
      printStartEndStdout(startTime(), nanoTimestamp());
      print("\n");
    }
    if (totalDeferredPackages > 0) {
      if (totalScriptsRan > 0) print("\n");
      const p = totalDeferredPackages > 1 ? "s" : "";
      const p02 = totalDeferredPackages;
      printTintedTo(
        Destination.Stdout,
        c =>
          ` ${c.yellow}${p02}${c.r} trusted package${p} linked from the global store: run ${c.d}\`${c.r}${c.blue}bun install${c.r}${c.d}\`${c.r} to run the scripts inside this project\n`,
      );
    }
    if (totalSkippedPackages > 0) {
      print("\n");
      const p = totalSkippedPackages > 1 ? "s" : "";
      const p02 = totalSkippedPackages;
      printTintedTo(Destination.Stdout, c => ` ${c.yellow}${p02}${c.r} package${p} with blocked scripts\n`);
    }
    trustCommandPrintAliasedArgs(aliasedArgs);
    return;
  } finally {
    if (rootFileLives) file.drop();
  }
}
