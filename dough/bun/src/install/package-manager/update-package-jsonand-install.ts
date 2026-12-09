"use on demand";
"use among threads";
import { concat, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, kept } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, orderOf } from "../../../rust/core.ts";
import { Formatter, displayed, orderOfOptions } from "../../../rust/formatting.ts";
import { ThrownUsize, anyFrom } from "../../../rust/lists.ts";
import { Vec, mappedList, pinned, roomy, searchBy } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray, u64 } from "dough";
import { UPDATE_PACKAGE_JSON_AND_INSTALL_WITH_MANAGER_WITH_UPDATES_TABLE } from "../../ahead.ts";
import type { EObject } from "../../ast/e.ts";
import { type Expr, dataAsEObject, dataIsEObject } from "../../ast/expr.ts";
import type { Log } from "../../ast/index.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { PATH as ENV_PATH, SHELL } from "../../bun-core/env-var.ts";
import { PathFormatOptions, PathSep, fmtPathU8, quote } from "../../bun-core/fmt.ts";
import { crash, package_json_version_with_sha } from "../../bun-core/global.ts";
import { Destination, errGeneric, printTintedTo, printTo } from "../../bun-core/output.ts";
import { splitOnceChar } from "../../bun-core/string/immutable.ts";
import { zBoxAsBytes, zBoxAsZstr, zBoxFromBytes_VecU8, zStrIsEmpty } from "../../bun-core/util.ts";
import { sortVecUnstableBy_OptionU64Fn } from "../../collections/index-sort.ts";
import { vecLenU32 } from "../../collections/vec-ext.ts";
import { DEPENDENCY_GROUP_FOUR, behaviorIsEnabled } from "../../install-types/resolver-hooks.ts";
import { linkFreeGlobalBins } from "../bin.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError, errorName } from "../error.ts";
import { Shell, invalid_package_id, shellFromEnv } from "../index.ts";
import { multiArrayListItemsName, multiArrayListItemsNameHash, multiArrayListItemsResolution } from "../lockfile/package.ts";
import {
  FromFrom,
  Subcommand,
  type TrackInstalledBin,
  TrackInstalledBinKind,
  UpdateTargetWorkspace,
  loadLockfileFromCwdOrExit,
  logMut,
  packageManagerRealInit,
  subcommandCanGloballyInstallPackages,
} from "../package-manager.ts";
import { editRootBeforeInstall, editRootEntryBeforeInstall, editTarget, prepare } from "./add-catalog.ts";
import {
  WorkspaceTarget,
  fetchEntryRoot,
  respellLocalPaths,
  storeEntry,
  updateFilteredWorkspacesAndInstall,
} from "./add-remove-with-filter.ts";
import { CommandLineArguments } from "./command-line-arguments.ts";
import { exitOnEmptyPackageJson } from "./install-with-manager.ts";
import { flush as packageManagerPackageJsonWriteBackFlush, record } from "./package-json-write-back.ts";
import { EditOptions, editUpdateNoArgs, recordCatalogEntries, removeEntry } from "./package-jsoneditor.ts";
import { attemptToCreatePackageJson } from "./package-manager-directories.ts";
import {
  DO_INSTALL_PACKAGES,
  DO_WRITE_PACKAGE_JSON,
  LogLevel,
  PatchFeaturesKind,
  doLoadLockfile,
  doRecursive,
  enableExactVersions,
} from "./package-manager-options.ts";
import { type PatchCommitResult, doPatchCommit, preparePatch } from "./patch-package.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import { UpdateRequest, setUpdateRequests } from "./update-request.ts";
import { GetJSONOptions, GetResultKind, type MapEntry } from "./workspace-package-jsoncache.ts";
import { LinkTargets, RootSelection, errorUnmatched, selectLockfileWorkspaces, warnUnmatched } from "./workspace-selection.ts";
import { pruneBins, pruneGlobalBins, removePlantedLink, topLevelNames } from "../prune.ts";
import { TAG_Root } from "../resolution.ts";
import { expandPositionals } from "../update-scope.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush as coreOutputFlush } from "../../model/core/output.ts";
import { installWithManager } from "../../model/install/package-manager-real/install-with-manager.ts";
import type { ContextData } from "../../options-types/context.ts";
import { GenericPath } from "../../paths/path.ts";
import { FileSystem } from "../../resolver/index.ts";
import { builderStringHash, stringSlice } from "../../semver/index.ts";
import { Dir } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { which } from "../../which/index.ts";
import { asUtf8 } from "../../../rust/highway.ts";

/** `MapEntry.save` for a command that cannot go on without the new text. */
export function saveEntry(entry: Pinned<MapEntry>, root: Expr, log: Log): void {
  const result = entry.save(root, log);
  if (result instanceof ThrownInstallErrorError) {
    const err = result.error;
    const verb = err.kind === ErrorKind.JsPrinter ? "write" : "parse";
    const p = errorName(err);
    printTo(Destination.Stderr, `package.json failed to ${verb} due to error ${p}\n`);
    crash();
  }
}

export function removeDependenciesFromPackageJson(packageJson: Ref<Expr>, updates: Lasting<Pinned<UpdateRequest>[]>): boolean {
  let anyChanges: boolean = false;
  for (const request of updates) {
    for (const list of [DEPENDENCY_GROUP_FOUR[0], DEPENDENCY_GROUP_FOUR[1], DEPENDENCY_GROUP_FOUR[2], DEPENDENCY_GROUP_FOUR[3]] as const) {
      const more = removeEntry(packageJson, list.prop, request.name);
      anyChanges ||= more;
    }
  }
  return anyChanges;
}

export function packageJsonEntryOrCrash(manager: PackageManager, log: Log, path: Bytes): Pinned<MapEntry> {
  const entry = manager.workspacePackageJsonCache.getWithPath(log, path, new GetJSONOptions(true, true));
  let verb: string;
  let err: InstallErrorError;
  switch (entry.kind) {
    case GetResultKind.Entry:
      return entry.value;
    case GetResultKind.ParseErr: {
      const entryErr = entry.value;
      log.print(errorWriter());
      verb = "parse";
      err = entryErr;
      break;
    }
    case GetResultKind.ReadErr: {
      const entryErr = entry.value;
      verb = "read";
      err = entryErr;
      break;
    }
  }
  errGeneric('failed to {s} package.json "{s}": {s}', [verb, asUtf8(path), errorName(err)]);
  crash();
}

export function updatePackageJsonAndInstallWithManager(
  manager: PackageManager,
  ctx: ContextData,
  originalCwd: Bytes,
): true | ThrownInstallErrorError {
  const subcommand = manager.subcommand;
  if (manager.options.positionals.length <= 1 && (subcommand === Subcommand.Add || subcommand === Subcommand.Remove)) {
    errGeneric("no package specified to {s}", [FromFrom(subcommand)]);
    coreOutputFlush();
    CommandLineArguments.printHelp(subcommand);
    exit(0);
  }
  const updateRequests = pinned(roomy<Pinned<UpdateRequest>>(64));
  if (subcommand !== Subcommand.PatchCommit && subcommand !== Subcommand.Patch) {
    // `&'static`, so the sub-slice does not borrow `*manager`.
    const positionals = subarray(manager.options.positionals, 1);
    // `dependency::parseWithTag` is the only consumer of `pm`; it inserts
    // into `pm.knownNpmAliases` for `npm:`-aliased positionals.
    UpdateRequest.parse(manager, ctx.log!, positionals, updateRequests, subcommand);
  }
  const result = updatePackageJsonAndInstallWithManagerWithUpdates(manager, ctx, updateRequests, subcommand, originalCwd);
  if (result instanceof ThrownInstallErrorError) return result;
  // `bun patch` prepares the patch first, and its caller exits.
  if (manager.anyFailedToInstall && manager.options.patchFeatures.kind !== PatchFeaturesKind.Patch) exit(1);
  return true;
}

function updatePackageJsonAndInstallWithManagerWithUpdates(
  manager: PackageManager,
  ctx: ContextData,
  updates: Pinned<Vec<Pinned<UpdateRequest>>>,
  subcommand: Subcommand,
  originalCwd: Bytes,
): true | ThrownInstallErrorError {
  const logLevel = manager.options.logLevel;
  if (logMut(manager).errors > 0) {
    logMut(manager).print(errorWriter());
    crash();
  }
  if (
    ((subcommand === Subcommand.Add || subcommand === Subcommand.Remove) && manager.options.filterPatterns.length !== 0) ||
    (subcommand === Subcommand.Update &&
      updates.length !== 0 &&
      (doRecursive(manager.options.do_) || manager.options.filterPatterns.length !== 0))
  ) {
    return updateFilteredWorkspacesAndInstall(manager, ctx, originalCwd, updates);
  }
  if (
    subcommand === Subcommand.Update &&
    updates.length === 0 &&
    (doRecursive(manager.options.do_) || manager.options.filterPatterns.length !== 0) &&
    doLoadLockfile(manager.options.do_)
  ) {
    loadLockfileFromCwdOrExit(manager, "nothing to update");
    const filterPatterns = manager.options.filterPatterns;
    const lockfileWorkspaces = selectLockfileWorkspaces(manager.lockfile, filterPatterns, originalCwd, RootSelection.Implicit);
    const { ids: selected, unmatchedPatterns } = lockfileWorkspaces;
    if (selected.length === 0 && filterPatterns.length !== 0) {
      if (logLevel === LogLevel.Silent) crash();
      errorUnmatched(filterPatterns);
    }
    warnUnmatched(filterPatterns, unmatchedPatterns.all());
    const nameHashes = multiArrayListItemsNameHash(manager.lockfile.packages);
    const names = multiArrayListItemsName(manager.lockfile.packages);
    const resolutions = multiArrayListItemsResolution(manager.lockfile.packages);
    const sbuf = manager.lockfile.buffers.stringBytes.bytes();
    const all = selected.all();
    const list = mappedList<u32, UpdateTargetWorkspace>(
      all,
      item => new UpdateTargetWorkspace(resolutions[item].tag === TAG_Root, nameHashes[item], kept(stringSlice(names[item], sbuf))),
    );
    manager.updateTargetWorkspaces = list.all();
    if (filterPatterns.length !== 0) {
      const importers = mappedList<u32, u64 | null>(selected.all(), item => (resolutions[item].tag !== TAG_Root ? nameHashes[item] : null));
      sortVecUnstableBy_OptionU64Fn(importers, (a, b) => orderOfOptions(a, b, (x, y) => orderOf(x, y)));
      importers.dedup((x, y) => x === y);
      manager.filteredLinkTargets = new LinkTargets(importers.all());
    }
  }
  prepare(manager, updates.all());
  // `bun update <path>` is excluded, because its error message suggests running `bun add <path>`
  // from the cwd.
  if (subcommand === Subcommand.Add) updates = respellLocalPaths(manager, originalCwd, updates);
  // This has to come before the entry is read, because migrating a lockfile rewrites the cached
  // root package.json.
  const patchFeatures = manager.options.patchFeatures;
  let patchCommit: PatchCommitResult | null;
  if (patchFeatures.kind === PatchFeaturesKind.Commit) {
    const result = doPatchCommit(manager, logLevel);
    if (result instanceof ThrownInstallErrorError) return result;
    patchCommit = result;
  } else {
    patchCommit = null;
  }
  const originalPackageJsonPath = kept(zBoxAsBytes(manager.originalPackageJsonPath));
  const log = logMut(manager);
  const currentPackageJson = packageJsonEntryOrCrash(manager, log, originalPackageJsonPath);
  let currentPackageJsonRoot = currentPackageJson.root;
  // `bun add` and `bun link` put their dependency into the empty file.
  if (cowDeref_U8s(currentPackageJson.source.contents).length === 0 && !(subcommand === Subcommand.Add || subcommand === Subcommand.Link)) {
    exitOnEmptyPackageJson(zBoxAsBytes(manager.originalPackageJsonPath));
  }
  if (subcommand === Subcommand.Remove) {
    if (!dataIsEObject(currentPackageJsonRoot.data)) {
      errGeneric("package.json is not an Object {{}}, so there's nothing to {s}!", [FromFrom(subcommand)]);
      crash();
    }
    if (vecLenU32(storeRefAsPtr<EObject>(dataAsEObject(currentPackageJsonRoot.data))!.properties) === 0) {
      errGeneric("package.json is empty {{}}, so there's nothing to {s}!", [FromFrom(subcommand)]);
      crash();
    }
    if (UPDATE_PACKAGE_JSON_AND_INSTALL_WITH_MANAGER_WITH_UPDATES_TABLE.every(x => currentPackageJsonRoot.asProperty(x.prop) === null)) {
      const p = FromFrom(subcommand);
      printTo(Destination.Stderr, `package.json doesn't have dependencies, there's nothing to ${p}!\n`);
      exit(0);
    }
  }
  const dependencyList = manager.options.update.prop;
  let anyChanges: boolean = false;
  let notInWorkspaceRoot: PatchCommitResult | null = null;
  if (subcommand === Subcommand.Remove) {
    const ref = new Ref<Expr>(currentPackageJsonRoot);
    const result = removeDependenciesFromPackageJson(ref, updates.all());
    currentPackageJsonRoot = ref.value;
    anyChanges = result;
  } else if (subcommand === Subcommand.Link || subcommand === Subcommand.Add || subcommand === Subcommand.Update) {
    // `bun update <package>` is basically the same as `bun add <package>`, except
    // update will not exceed the current dependency range if it exists
    if (updates.length !== 0) {
      let updatesSlice = updates.all();
      const ref = new Ref<Lasting<Pinned<UpdateRequest>[]>>(updatesSlice);
      const ref2 = new Ref<Expr>(currentPackageJsonRoot);
      editTarget(manager, ref, ref2, dependencyList, new EditOptions(enableExactVersions(manager.options.enable), true));
      updatesSlice = ref.value;
      currentPackageJsonRoot = ref2.value;
      // `editTarget` may shrink the slice.
      const newLen = updatesSlice.length;
      updates.truncate(newLen);
      if (manager.options.addCatalog !== null && manager.workspaceNameHash === null) editRootBeforeInstall(manager, currentPackageJsonRoot);
    } else if ((subcommand as Subcommand) === Subcommand.Update && manager.updateTargetWorkspaces === null) {
      const ref = new Ref<Expr>(currentPackageJsonRoot);
      editUpdateNoArgs(manager, ref, new EditOptions(true, true));
      currentPackageJsonRoot = ref.value;
    }
  } else if (patchCommit !== null) {
    // Inside a workspace package the root package.json is edited below.
    if (patchCommit.notInWorkspaceRoot) {
      notInWorkspaceRoot = patchCommit;
    } else {
      const ref = new Ref<Expr>(currentPackageJsonRoot);
      patchCommit.editPackageJson(manager, ref);
      currentPackageJsonRoot = ref.value;
      anyChanges = true;
    }
  }
  manager.toUpdate = subcommand === Subcommand.Update;
  setUpdateRequests(manager, updates);
  // There are various tradeoffs with how we commit updates when you run `bun add` or `bun remove`
  // The one we chose here is to effectively pretend a human did:
  // 1. "bun add react@latest"
  // 2. open lockfile, find what react resolved to
  // 3. open package.json
  // 4. replace "react" : "latest" with "react" : "^16.2.0"
  // 5. save package.json
  // The Smarter™ approach is you resolve ahead of time and write to disk once!
  // But, turns out that's slower in any case where more than one package has to be resolved (most of the time!)
  // Concurrent network requests are faster than doing one and then waiting until the next batch
  // The edits above went into a promoted copy
  // (`currentPackageJsonRoot`), so re-parse the
  // printed source so the cached AST (consumed by `FolderResolver` for workspace
  // members during `installWithManager`) reflects the new dependency list.
  const currentTarget = new WorkspaceTarget(NOTHING, manager.workspaceNameHash, originalPackageJsonPath);
  storeEntry(manager, currentTarget, currentPackageJsonRoot);
  const receivedRequests = subcommand === Subcommand.Add || subcommand === Subcommand.Update || subcommand === Subcommand.Link;
  if ((receivedRequests && manager.updateTargetWorkspaces === null) || anyChanges) record(manager, currentTarget, receivedRequests);
  // may or may not be the package json we are editing
  const rootPackageJsonPath = manager.rootPackageJsonPath;
  const log2 = logMut(manager);
  const root = packageJsonEntryOrCrash(manager, log2, rootPackageJsonPath).root;
  const updateTargetWorkspaces = manager.updateTargetWorkspaces;
  const rootIsTargeted = updateTargetWorkspaces !== null ? updateTargetWorkspaces.some(x => x.isRoot) : true;
  if (notInWorkspaceRoot !== null) {
    const rootTarget = WorkspaceTarget.root();
    let root = fetchEntryRoot(manager, rootTarget);
    const ref = new Ref<Expr>(root);
    notInWorkspaceRoot.editPackageJson(manager, ref);
    root = ref.value;
    storeEntry(manager, rootTarget, root);
    record(manager, rootTarget, false);
  } else if (subcommand === Subcommand.Update && manager.updateRequests.length === 0 && rootIsTargeted) {
    recordCatalogEntries(manager, root);
  } else if (manager.options.addCatalog !== null && manager.workspaceNameHash !== null) {
    const result = editRootEntryBeforeInstall(manager, root, rootPackageJsonPath);
    if (result instanceof ThrownInstallErrorError) return result;
  }
  const result = installWithManager(manager, ctx, rootPackageJsonPath, originalCwd);
  if (result instanceof ThrownInstallErrorError) return result;
  if (receivedRequests && manager.updateRequests.some(x => x.failed)) exit(1);
  const managerFlush = packageManagerPackageJsonWriteBackFlush(manager);
  if (managerFlush instanceof ThrownInstallErrorError) return managerFlush;
  if (patchCommit !== null) patchCommit.deleteRemovedPatch(manager);
  if (subcommand === Subcommand.Remove && (manager.options.do_ & DO_WRITE_PACKAGE_JSON) !== 0 && !anyChanges) {
    exit(bitOf(manager.anyFailedToInstall));
  }
  removeLeftoverNodeModules(manager);
  return true;
}

/**
 * Runs after the install. Removes what's left in the root `node_modules` of the packages that the
 * command removed.
 */
export function removeLeftoverNodeModules(manager: PackageManager): void {
  if ((manager.options.do_ & DO_WRITE_PACKAGE_JSON) !== DO_WRITE_PACKAGE_JSON) return;
  const subcommand = manager.subcommand;
  let placed: Pinned<Vec<Bytes>> | null;
  if (subcommand === Subcommand.Remove) {
    placed = null;
  } else if (
    subcommand === Subcommand.Add &&
    (manager.options.do_ & DO_INSTALL_PACKAGES) === DO_INSTALL_PACKAGES &&
    !behaviorIsEnabled(manager.options.update.behavior, manager.options.localPackageFeatures)
  ) {
    // `-d` with `--production`: the install skips the group that the entry is in now.
    const placed2 = topLevelNames(manager);
    if (placed2 === null) return;
    placed = placed2;
  } else {
    return;
  }
  const result = caught(() => Dir.open(letters("node_modules")), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) return;
  const nodeModules = result;
  try {
    const buffers = manager.lockfile.buffers;
    for (const request of manager.updateRequests) {
      // A path or URL has no name here.
      if (request.name.length === 0) continue;
      // Only top-level folders are removed. Nested copies are left alone.
      if (placed !== null) {
        if (!(searchBy(placed.all(), name => orderOfBytes(name, request.name)) instanceof ThrownUsize)) continue;
      } else {
        // A folder has the name of a resolved dependency, which an alias gives to another package.
        const hash = builderStringHash(request.name);
        const dependencys = buffers.dependencies.all();
        const all = buffers.resolutions.all();
        const count = Math.min(dependencys.length, all.length);
        if (anyFrom(0, count, i => dependencys[i].nameHash === hash && all[i] !== invalid_package_id)) continue;
      }
      // Don't go through a symlink at `@scope`.
      const parts = splitOnceChar(request.name, ch("/"));
      if (parts !== null) {
        const scope = parts[0];
        let kept: Pinned<Dir> | null = null;
        let holds: boolean;
        try {
          let result: true | ThrownSysErrorError;
          try {
            const dir = Dir.cwd();
            kept = dir;
            removePlantedLink(dir, zBoxAsZstr(zBoxFromBytes_VecU8(concat(letters("node_modules/"), scope))));
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result = e;
          }
          holds = result instanceof ThrownSysErrorError;
        } finally {
          if (kept !== null) kept.drop();
        }
        if (holds) continue;
      }
      failureOf(() => nodeModules.deleteTree(request.name), ThrownSysErrorError);
    }
    pruneBins(nodeModules);
    if (manager.options.global) {
      const globalNodeModules = pinned(GenericPath.fromTopLevelDir());
      globalNodeModules.push(letters("node_modules"));
      pruneGlobalBins(manager.options.binPath, globalNodeModules.asSlice());
      // A removed package may have owned a bin name that a remaining package also provides.
      linkFreeGlobalBins(manager.lockfile, manager.options.binPath);
      return;
    }
    return;
  } finally {
    nodeModules.drop();
  }
}

export function updatePackageJsonAndInstallAndCli(
  ctx: ContextData,
  subcommand: Subcommand,
  cli: Pinned<CommandLineArguments>,
): true | ThrownInstallErrorError {
  const updateGroups = cli.updateGroups;
  let packageManager: [PackageManager, Bytes];
  block: {
    const result = packageManagerRealInit(ctx, cli, subcommand);
    if (!(result instanceof ThrownInstallErrorError)) {
      packageManager = result;
    } else {
      const e = result.error;
      if (e.kind === ErrorKind.MissingPackageJSON) {
        switch (subcommand) {
          case Subcommand.Update:
            printTintedTo(Destination.Stderr, c => `${c.r}No package.json, so nothing to update\n`);
            crash();
          case Subcommand.Remove:
            printTintedTo(Destination.Stderr, c => `${c.r}No package.json, so nothing to remove\n`);
            crash();
          case Subcommand.Patch:
          case Subcommand.PatchCommit:
            printTintedTo(Destination.Stderr, c => `${c.r}No package.json, so nothing to patch\n`);
            crash();
        }
        if (cli.filters.length === 0) {
          const attempt = attemptToCreatePackageJson();
          if (attempt instanceof ThrownInstallErrorError) return attempt;
          const init2 = packageManagerRealInit(ctx, cli, subcommand);
          if (init2 instanceof ThrownInstallErrorError) return init2;
          packageManager = init2;
          break block;
        }
      }
      return new ThrownInstallErrorError(e);
    }
  }
  const [manager, originalCwd] = packageManager;
  if (manager.options.shouldPrintCommandName()) {
    const p = FromFrom(subcommand);
    const p2 = package_json_version_with_sha;
    printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun ${p} ${c.r}${c.d}v${p2}${c.r}\n`);
    coreOutputFlush();
  }
  // When you run `bun add -g <pkg>` or `bun install -g <pkg>` and the global bin dir is not in $PATH
  // We should tell the user to add it to $PATH so they don't get confused.
  if (subcommandCanGloballyInstallPackages(subcommand)) {
    if (manager.options.global && manager.options.logLevel !== LogLevel.Silent) {
      manager.trackInstalledBin = { kind: TrackInstalledBinKind.Pending } as TrackInstalledBin;
    }
  }
  if (subcommand === Subcommand.Update) expandPositionals(manager, originalCwd, updateGroups);
  const updatePackageJsonAndInstall = updatePackageJsonAndInstallWithManager(manager, ctx, originalCwd);
  if (updatePackageJsonAndInstall instanceof ThrownInstallErrorError) return updatePackageJsonAndInstall;
  if (manager.options.patchFeatures.kind === PatchFeaturesKind.Patch) {
    const patch = preparePatch(manager);
    if (patch instanceof ThrownInstallErrorError) return patch;
  }
  if (manager.anyFailedToInstall) exit(1);
  // Check if we need to print a warning like:
  //
  // > warn: To run "vite", add the global bin folder to $PATH:
  // >
  // > fish_add_path "/private/tmp/test"
  //
  if (subcommandCanGloballyInstallPackages(subcommand)) {
    if (manager.options.global) {
      if (!zStrIsEmpty(manager.options.binPath)) {
        const trackInstalledBin = manager.trackInstalledBin;
        if (trackInstalledBin.kind === TrackInstalledBinKind.Basename) {
          const basename = trackInstalledBin.value;
          // This is not perfect
          //
          // If you already have a different binary of the same
          // name, it will not detect that case.
          //
          // The problem is there are too many edgecases with filesystem paths.
          //
          // We want to veer towards false negative than false
          // positive. It would be annoying if this message
          // appears unnecessarily. It's kind of okay if it doesn't appear
          // when it should.
          //
          // If you set BUN_INSTALL_BIN to "/tmp/woo" on macOS and
          // we just checked for "/tmp/woo" in $PATH, it would
          // incorrectly print a warning because /tmp/ on macOS is
          // aliased to /private/tmp/
          //
          // Another scenario is case-insensitive filesystems. If you
          // have a binary called "esbuild" in /tmp/TeST and you
          // install esbuild, it will not detect that case if we naively
          // just checked for "esbuild" in $PATH where "$PATH" is /tmp/test
          const pathEnv = ENV_PATH.get();
          const needsToPrint = pathEnv !== null ? which(pathEnv, FileSystem.get().topLevelDir(), basename) === null : true;
          if (needsToPrint) {
            printTo(Destination.Stderr, "\n");
            const p = quote(basename);
            const p2 = new MoreInstructions(shellFromEnv(SHELL.get() ?? NOTHING), manager.options.binPath);
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.yellow}warn${c.r}${c.d}:${c.r} To run ${displayed(p)}, add the global bin folder to $PATH:\n\n${c.cyan}${displayed(p2)}${c.r}\n`,
            );
            coreOutputFlush();
            coreOutputFlush();
          }
        }
      }
    }
  }
  return true;
}

class MoreInstructions implements Value {
  constructor(
    readonly shell: Shell,
    readonly folder: Bytes,
  ) {}

  fmt(writer: Formatter): true | null {
    const shell = this.shell;
    const isPosixShell = shell === Shell.Bash || shell === Shell.Zsh;
    // Inside the double quotes of a POSIX shell, a `\` has to be doubled.
    const path = fmtPathU8(this.folder, new PathFormatOptions(PathSep.Auto, isPosixShell));
    switch (this.shell) {
      case Shell.Unknown:
        // Unfortunately really difficult to do this in one line on PowerShell.
        // Regular quotes will do here.
        writer.add(displayed(path));
        return true;
      case Shell.Bash:
      case Shell.Zsh:
        writer.add(`export PATH="${displayed(path)}:$PATH"`);
        return true;
      case Shell.Fish:
        writer.add(`fish_add_path ${displayed(quote(this.folder))}`);
        return true;
      default:
        writer.add(`$env:PATH += ";${displayed(path)}"`);
        return true;
    }
  }
}
