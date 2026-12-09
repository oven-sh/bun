"use on demand";
import { Buf, concat, orderOfBytes, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, isText, kept } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, orderOf } from "../../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8, indexAtWidth } from "../../../rust/highway.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { ToRef } from "../../../rust/pointers.ts";
import { Vec, chunkByList, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { ch, letters, subarray, u64 } from "dough";
import { type EObject, EString } from "../../ast/e.ts";
import { Expr, dataEObject, dataEString } from "../../ast/expr.ts";
import { LOC_EMPTY, type Log } from "../../ast/index.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { BUN_INTERNAL_INTERACTIVE_ASSUME_TTY } from "../../bun-core/env-var.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { TerminalHyperlink, ThrownParseIntError, parseInt, usizeDigitCount } from "../../bun-core/fmt.ts";
import { crash, package_json_version_with_sha } from "../../bun-core/global.ts";
import {
  Destination,
  clearToEnd,
  enableAnsiColorsStdout,
  enableColorFor,
  errGeneric,
  fileFrom,
  isStdinTty,
  print,
  printStartEndStdout,
  printTintedTo,
  printTo,
  stdinReader,
  synchronized as bunCoreOutputSynchronized,
  up,
} from "../../bun-core/output.ts";
import { fileWinsize } from "../../bun-core/progress.ts";
import { indexOf, isNonEmptyField, order as stringImmutableOrder, split } from "../../bun-core/string/immutable.ts";
import { RawModeGuard } from "../../bun-core/tty.ts";
import { fdCwd, fdStdout } from "../../bun-core/util.ts";
import { StringHashMap } from "../../collections/array-hash-map.ts";
import { sortSliceBy, sortVecUnstableBy } from "../../collections/index-sort.ts";
import { u32TryFromTryFrom, u32TryFromWide, vecOutdatedPackageDefault, vecUsizeDefault } from "../../common/answers.ts";
import { OfBytes2, OfBytes3 } from "../../common/manuals.ts";
import {
  BEHAVIOR_DEV,
  BEHAVIOR_OPTIONAL,
  BEHAVIOR_PEER,
  BEHAVIOR_PROD,
  type Behavior,
  DependencyGroup,
  DependencyVersionValueKind,
  INVALID_PACKAGE_ID,
  behaviorIsDev,
  behaviorIsOptional,
  behaviorIsPeer,
} from "../../install-types/resolver-hooks.ts";
import { ErrorKind, ThrownInstallErrorError, errorName } from "../../install/error.ts";
import { multiArrayListItemsName, multiArrayListItemsResolution } from "../../install/lockfile/package.ts";
import { DEFAULT_URL_HASH, findVersionResultUnwrap } from "../../install/npm.ts";
import { Subcommand, WorkspaceFilter, init, loadLockfileFromCwdOrExit, logMut } from "../../install/package-manager.ts";
import { CommandLineArguments, type UpdateGroups } from "../../install/package-manager/command-line-arguments.ts";
import { catalogObjectOf, updatedVersionLiteral } from "../../install/package-manager/package-jsoneditor.ts";
import { manifestDiskCacheCtx } from "../../install/package-manager/package-manager-directories.ts";
import {
  DO_UPDATE_TO_LATEST,
  LogLevel,
  doRecursive,
  doUpdateToLatest,
  logLevelIsSilent,
} from "../../install/package-manager/package-manager-options.ts";
import { PackagesKind, populateManifestCache, printFetchFailures } from "../../install/package-manager/populate-manifest-cache.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { updatePackageJsonAndInstallWithManager } from "../../install/package-manager/update-package-jsonand-install.ts";
import { BrokenMember, DeclaredDependencies, isOutdated } from "../../install/package-manager/workspace-manifests.ts";
import { GetJSONOptions, GetResultKind, type MapEntry } from "../../install/package-manager/workspace-package-jsoncache.ts";
import { TAG_Workspace } from "../../install/resolution.ts";
import { selects } from "../../install/update-scope.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { allocSliceCopy } from "../../model/alloc/mimalloc-arena.ts";
import { exit } from "../../model/core.ts";
import { flush } from "../../model/core/output.ts";
import { nanoTimestamp } from "../../model/core/util/time.ts";
import type { ContextData } from "../../options-types/context.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { FileSystem } from "../../resolver/index.ts";
import { cliDupe } from "./index.ts";
import { printed, printedWidth } from "./outdated-command.ts";
import { ThrownRuntimeErrorError, errorFromInstallErrorError, errorFromSysErrorError } from "../error.ts";
import { SlicedString, stringSlice } from "../../semver/index.ts";
import { ChangedVersion, VersionType, versionTypeParse } from "../../semver/version.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";

const SPACE_TO_TOGGLE: Bytes = letters(
  "Space to toggle, Enter to confirm, a to select all, n to select none, i to invert, l to toggle latest",
);

export class OutdatedPackage implements Value {
  constructor(
    public name: Bytes,
    readonly currentVersion: Bytes,
    readonly latestVersion: Bytes,
    readonly updateVersion: Bytes,
    /**
     * True if `updateVersion` is in the range that package.json declares. If no version is in
     * that range, this is false and `updateVersion` is the latest version.
     */
    readonly updateInRange: boolean,
    readonly workspacePkgId: u32,
    readonly dependencyType: Bytes,
    public workspaceName: Bytes,
    readonly behavior: Behavior,
    public useLatest: boolean,
    /**
     * A `latest` that is older than the installed version is shown, but no key or flag can select
     * it, because `bun update` does not downgrade.
     */
    readonly latestIsNewer: boolean,
    /** Both the default scope and the scope of `name` are the npm registry, so the name links to npmjs.org. */
    readonly usesDefaultRegistry: boolean,
    readonly isCatalog: boolean,
    readonly catalogName: Bytes | null,
  ) {}

  picksLatest(this: Pinned<OutdatedPackage>): boolean {
    return this.useLatest && this.latestIsNewer;
  }

  targetVersion(this: Pinned<OutdatedPackage>): Bytes {
    "use inline";
    if (this.picksLatest()) return this.latestVersion;
    return this.updateVersion;
  }

  /** True if an install would pick the chosen version from the range package.json declares now. */
  targetInRange(this: Pinned<OutdatedPackage>): boolean {
    "use inline";
    return this.updateInRange && isSame(this.targetVersion(), this.updateVersion);
  }

  checkboxColor(this: Pinned<OutdatedPackage>): CheckboxColor {
    const target = this.targetVersion();
    const current = minOfValid(this.currentVersion);
    const update = minOfValid(target);
    if (!(current !== null && update !== null)) return CheckboxColor.Green;
    // 0.x.y minor changes and 0.0.x patch changes are breaking
    const whichVersionIsDifferent = VersionType.whichVersionIsDifferent(update, current, target, this.currentVersion);
    if (whichVersionIsDifferent !== null && whichVersionIsDifferent === ChangedVersion.Major) return CheckboxColor.Red;
    if (whichVersionIsDifferent !== null && whichVersionIsDifferent === ChangedVersion.Minor && current.major === 0n)
      return CheckboxColor.Red;
    if (whichVersionIsDifferent !== null && whichVersionIsDifferent === ChangedVersion.Minor) return CheckboxColor.Yellow;
    if (
      whichVersionIsDifferent !== null &&
      whichVersionIsDifferent === ChangedVersion.Patch &&
      current.major === 0n &&
      current.minor === 0n
    )
      return CheckboxColor.Red;
    return CheckboxColor.Green;
  }

  /** `name` or `name:catalog`. */
  catalogKey(this: Pinned<OutdatedPackage>): Buf {
    "use inline";
    const catalogName = this.catalogName;
    if (catalogName !== null) return concat(this.name, letters(":"), catalogName);
    return Buf.of(this.name);
  }

  /** " dev", " peer", " optional" or nothing, after the name. */
  tag(this: Pinned<OutdatedPackage>): string {
    if (behaviorIsDev(this.behavior)) return " dev";
    if (behaviorIsPeer(this.behavior)) return " peer";
    if (behaviorIsOptional(this.behavior)) return " optional";
    return "";
  }
}

class PackageUpdate implements Value {
  constructor(
    public name: Bytes,
    readonly targetVersion: Bytes,
    readonly inRange: boolean,
    readonly depType: Bytes,
    readonly workspacePath: Bytes,
  ) {}
}

/** How risky an update looks from its semver distance. */
const enum CheckboxColor {
  Green,
  Yellow,
  Red,
}

class ColumnWidths implements Value {
  constructor(
    public name: usize,
    public current: usize,
    public target: usize,
    public latest: usize,
    public workspace: usize,
    public showWorkspace: boolean,
  ) {}

  moved(): ColumnWidths {
    return new ColumnWidths(this.name, this.current, this.target, this.latest, this.workspace, this.showWorkspace);
  }

  become(this: Pinned<ColumnWidths>, other: ColumnWidths): void {
    this.name = other.name;
    this.current = other.current;
    this.target = other.target;
    this.latest = other.latest;
    this.workspace = other.workspace;
    this.showWorkspace = other.showWorkspace;
  }
}

class MultiSelectState implements Value {
  constructor(
    readonly packages: Lasting<Pinned<OutdatedPackage>[]>,
    readonly selected: Lasting<boolean[]>,
    public cursor: usize,
    public viewportStart: usize,
    public viewportHeight: usize,
    public toggleAll: boolean,
    readonly columns: Inline<Pinned<ColumnWidths>>,
  ) {}
}

class TerminalSize implements Value {
  constructor(
    readonly height: usize,
    readonly width: usize,
  ) {}

  equals(terminalSize: TerminalSize): boolean {
    return this.height === terminalSize.height && this.width === terminalSize.width;
  }
}

/** Hides the cursor and reports the mouse wheel until dropped. */
class MouseTracking implements Value {
  unused: u8 = 0;

  static enable(): Pinned<MouseTracking> {
    // hide cursor
    print("\u001b[?25l");
    // Enable basic mouse tracking
    print("\u001b[?1000h");
    // Enable SGR extended mouse mode
    print("\u001b[?1006h");
    return new MouseTracking();
  }

  drop(this: Pinned<MouseTracking>): void {
    // show cursor
    print("\u001b[?25h");
    // Disable mouse tracking
    print("\u001b[?1000l");
    // Disable SGR extended mouse mode
    print("\u001b[?1006l");
  }

  [Symbol.dispose](this: Pinned<MouseTracking>): void {
    "use inline";
    this.drop();
  }
}

function updateInteractiveCommandBuildPackageJsonPath(workspacePath: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> {
  "use inline";
  const rootDir = FileSystem.get().topLevelDir();
  return GenericPath.resolve([rootDir, workspacePath, letters("package.json")]);
}

function updateInteractiveCommandSavePackageJson(packageJson: Pinned<MapEntry>, packageJsonPath: Bytes, log: Log): void {
  // The install reads this cache entry, not the file.
  const result = packageJson.save(packageJson.root, log);
  if (result instanceof ThrownInstallErrorError) {
    const err = result.error;
    errGeneric("Failed to serialize package.json: {s}", [errorName(err)]);
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(err));
  }
  const result2 = failureOf(
    () => File.writeFileFd(fdCwd(), packageJsonPath, cowDeref_U8s(packageJson.source.contents)),
    ThrownSysErrorError,
  );
  if (result2 instanceof ThrownSysErrorError) {
    const err = result2.error;
    errGeneric("Failed to write package.json at {s}: {s}", [asUtf8(packageJsonPath), asUtf8(err.getName())]);
    throw new ThrownRuntimeErrorError(errorFromSysErrorError(err));
  }
}

export function updateInteractiveCommandExec(ctx: ContextData): void {
  "use tool";
  const p = package_json_version_with_sha;
  printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun update --interactive ${c.r}${c.d}v${p}${c.r}\n`);
  flush();
  // On a pipe the multi-select would block forever or select nothing at EOF. Tests that pipe keystrokes set the flag.
  if (!isStdinTty() && !(BUN_INTERNAL_INTERACTIVE_ASSUME_TTY.get() ?? false)) {
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: ${c.b}bun update --interactive${c.r} requires an interactive terminal.\n`,
    );
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.blue}note${c.r}${c.d}:${c.r} Use ${c.cyan}bun update${c.r} to update non-interactively, or ${c.cyan}bun outdated${c.r} to list available updates.\n`,
    );
    flush();
    exit(1);
  }
  const cli = CommandLineArguments.parse(Subcommand.Update);
  let e: ThrownInstallErrorError;
  if (cli instanceof ThrownInstallErrorError) {
    e = cli;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  const result = init(ctx, cli, Subcommand.Update);
  if (result instanceof ThrownInstallErrorError) {
    const err = result.error;
    if (!logLevelIsSilent(cli.logLevel)) {
      if (err.kind === ErrorKind.MissingPackageJSON) errGeneric("missing package.json, nothing to update");
      errGeneric("failed to initialize bun install: {s}", [errorName(err)]);
    }
    crash();
  }
  const [manager, originalCwd] = result as [PackageManager, Bytes];
  updateInteractiveCommandUpdateInteractive(ctx, originalCwd, manager, cli.updateGroups);
}

/** Returns `null` if the file can't be read or parsed. The error was already reported. */
function updateInteractiveCommandLoadPackageJson(manager: PackageManager, packageJsonPath: Bytes, log: Log): Pinned<MapEntry> | null {
  const err = manager.workspacePackageJsonCache.getWithPath(log, packageJsonPath, new GetJSONOptions(true, true));
  switch (err.kind) {
    case GetResultKind.ParseErr: {
      const err2 = err.value;
      errGeneric("Failed to parse package.json at {s}: {s}", [asUtf8(packageJsonPath), errorName(err2)]);
      return null;
    }
    case GetResultKind.ReadErr: {
      const err2 = err.value;
      errGeneric("Failed to read package.json at {s}: {s}", [asUtf8(packageJsonPath), errorName(err2)]);
      return null;
    }
    case GetResultKind.Entry:
      return err.value;
  }
}

function updateInteractiveCommandUpdatePackageJsonFilesFromUpdates(
  manager: PackageManager,
  updates: Lasting<Pinned<PackageUpdate>[]>,
): void {
  // Workspace path -> indices into `updates`.
  const workspaceGroups = pinned(StringHashMap.default2<Pinned<Vec<usize>>, typeof OfBytes3>(OfBytes3));
  for (let i = 0; i < updates.length; i++) {
    const update = updates[i];
    workspaceGroups.getOrPut<typeof OfBytes3>(update.workspacePath, vecUsizeDefault).valuePtr.push(i);
  }
  const iterator = pinned(workspaceGroups.inner.iter());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const [workspacePath, workspaceUpdateIdxs] = next;
    const packageJsonPath = updateInteractiveCommandBuildPackageJsonPath(workspacePath);
    const log = logMut(manager);
    const packageJson = updateInteractiveCommandLoadPackageJson(manager, packageJsonPath.asSlice(), log);
    if (packageJson === null) continue;
    let modified: boolean = false;
    for (const idx of workspaceUpdateIdxs.all()) {
      const update = updates[idx];
      if (!packageJson.root.isObject()) continue;
      const sectionQuery = packageJson.root.asProperty(update.depType);
      if (sectionQuery === null) continue;
      const depObj = dataEObject(sectionQuery.expr.data);
      if (depObj === null) continue;
      const versionQuery = sectionQuery.expr.asProperty(update.name);
      if (versionQuery === null) continue;
      const eStr = dataEString(versionQuery.expr.data);
      if (eStr === null) continue;
      const versionWithPrefix = chosenVersionLiteral(storeRefAsPtr<Pinned<EString>>(eStr)!.data, update.targetVersion, update.inRange);
      if (versionWithPrefix === null) continue;
      // Not `Expr.init`: a cached tree must not depend on the Store.
      const newExpr = Expr.allocate(pinned(EString.init(cliDupe(versionWithPrefix.bytes()))), versionQuery.expr.loc);
      storeRefAsPtr<EObject>(depObj)!.put(update.name, newExpr);
      modified = true;
    }
    if (modified) updateInteractiveCommandSavePackageJson(packageJson, packageJsonPath.asSlice(), log);
  }
}

/**
 * `catalogUpdates` maps `name` or `name:catalog` to the new version and `targetInRange`.
 * Catalogs are defined in the root package.json.
 */
function updateInteractiveCommandUpdateCatalogDefinitions(
  manager: PackageManager,
  catalogUpdates: Pinned<StringHashMap<[Bytes, boolean], Vec<[Bytes, boolean]>, typeof OfBytes2>>,
): void {
  const packageJsonPath = updateInteractiveCommandBuildPackageJsonPath(NOTHING);
  const log = logMut(manager);
  const packageJson = updateInteractiveCommandLoadPackageJson(manager, packageJsonPath.asSlice(), log);
  if (packageJson === null) return;
  const iterator = pinned(catalogUpdates.inner.iter());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const catalogKey = next[0];
    const newVersion = next[1][0];
    const inRange = next[1][1];
    const colon = indexOf(catalogKey, letters(":"));
    let packageName: Bytes;
    let catalogName: Bytes;
    if (colon !== null) {
      packageName = catalogKey.subarray(0, colon);
      catalogName = catalogKey.subarray(colon + 1);
    } else {
      packageName = catalogKey;
      catalogName = NOTHING;
    }
    updateCatalog(packageJson.root, catalogName, packageName, newVersion, inRange);
  }
  updateInteractiveCommandSavePackageJson(packageJson, packageJsonPath.asSlice(), log);
}

function updateInteractiveCommandUpdateInteractive(
  ctx: ContextData,
  originalCwd: Bytes,
  manager: PackageManager,
  groups: UpdateGroups,
): void {
  const notSilent = manager.options.logLevel !== LogLevel.Silent;
  loadLockfileFromCwdOrExit(manager, "nothing to update");
  let workspacePkgIds: Pinned<Vec<u32>>;
  if (manager.options.filterPatterns.length !== 0 || doRecursive(manager.options.do_)) {
    workspacePkgIds = WorkspaceFilter.selectWorkspaces(manager.lockfile, manager.options.filterPatterns, originalCwd);
  } else {
    const rootPkgId = manager.rootPackageId.get(manager.lockfile, manager.workspaceNameHash);
    if (rootPkgId === INVALID_PACKAGE_ID) return;
    workspacePkgIds = vecOf([rootPkgId]);
  }
  const result = populateManifestCache(manager, { kind: PackagesKind.Ids, value: workspacePkgIds.all() });
  let e: ThrownInstallErrorError;
  if (result instanceof ThrownInstallErrorError) {
    e = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  const result2 = printFetchFailures(manager);
  let e2: ThrownInstallErrorError;
  if (result2 instanceof ThrownInstallErrorError) {
    e2 = result2;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e2.error));
  } else {
    if (result2) crash();
  }
  const [outdatedPackages, checked]: [Pinned<Vec<Pinned<OutdatedPackage>>>, usize] = updateInteractiveCommandGetOutdatedPackages(
    manager,
    workspacePkgIds.all(),
    groups,
  );
  if (outdatedPackages.length === 0) {
    if (notSilent) {
      const p = checked === 1 ? "y" : "ies";
      printTintedTo(Destination.Stdout, c => `\nChecked ${c.green}${checked}${c.r} dependenc${p}, `);
      if (groups.isDefault()) {
        printTo(Destination.Stdout, "nothing to update ");
      } else if (enableColorFor(Destination.Stdout)) {
        printTo(Destination.Stdout, `none selected by ${formatted(f => groupFlagsFmt(groups, f))} \u001b[2m(no changes)\u001b[0m `);
      } else {
        printTo(Destination.Stdout, `none selected by ${formatted(f => groupFlagsFmt(groups, f))} (no changes) `);
      }
      printStartEndStdout(ctx.startTime, nanoTimestamp());
      printTo(Destination.Stdout, "\n");
      flush();
    }
    return;
  }
  const selected = updateInteractiveCommandPromptForUpdates(outdatedPackages.all());
  // Maps `OutdatedPackage.catalogKey` to the new version and its `targetInRange`.
  const catalogUpdates = pinned(StringHashMap.default2<[Bytes, boolean], typeof OfBytes2>(OfBytes2));
  const packageUpdates = pinned(new Vec<Pinned<PackageUpdate>>());
  const positionals = pinned(vecOf([letters("update")]));
  // Becomes `options.positionals` so the install runs as `bun update <selected...>`.
  const dryRunRows = pinned(new Vec<[Bytes, Bytes, Bytes]>());
  const all = outdatedPackages.all();
  const count = Math.min(all.length, selected.length);
  for (let i = 0; i < count; i++) {
    const pkg = all[i];
    const isSelected = selected[i];
    if (!isSelected) continue;
    const targetVersion = pkg.targetVersion();
    if (isSame(pkg.currentVersion, targetVersion)) continue;
    if (!anyFrom(1, positionals.length, i2 => isSame(positionals.room[i2], pkg.name))) positionals.push(cliDupe(pkg.name));
    if (manager.options.dryRun) dryRunRows.push([kept(pkg.name), kept(pkg.currentVersion), kept(targetVersion)]);
    if (pkg.isCatalog) {
      catalogUpdates.putAssumeCapacity<typeof OfBytes2>(pkg.catalogKey().bytes(), [kept(targetVersion), pkg.targetInRange()]);
      continue;
    }
    const stringBuf = manager.lockfile.buffers.stringBytes.bytes();
    const workspaceResolution = pinned(multiArrayListItemsResolution(manager.lockfile.packages)[pkg.workspacePkgId].copy());
    // Root workspace
    const workspacePath = workspaceResolution.tag === TAG_Workspace ? stringSlice(workspaceResolution.workspace(), stringBuf) : NOTHING;
    packageUpdates.push(
      new PackageUpdate(
        kept(pkg.name),
        kept(targetVersion),
        pkg.targetInRange(),
        /* depType */ kept(pkg.dependencyType),
        kept(workspacePath),
      ),
    );
  }
  if (packageUpdates.length === 0 && catalogUpdates.inner.isEmpty()) {
    printTintedTo(Destination.Stdout, c => `${c.r}${c.yellow}!${c.r} No packages selected for update\n`);
    return;
  }
  if (manager.options.dryRun) {
    if (notSilent) printDryRunRows(dryRunRows, ctx.startTime);
    return;
  }
  printTintedTo(Destination.Stdout, c => `\n${c.r}${c.cyan}Installing updates...${c.r}\n`);
  flush();
  if (!catalogUpdates.inner.isEmpty()) updateInteractiveCommandUpdateCatalogDefinitions(manager, catalogUpdates);
  if (packageUpdates.length !== 0) updateInteractiveCommandUpdatePackageJsonFilesFromUpdates(manager, packageUpdates.all());
  // Show the install time instead of the total command time
  ctx.startTime = nanoTimestamp();
  // package.json already resolves to the chosen versions. With `--latest` still set, the
  // install would re-pin every selection to `latest` and ignore the per-package `l` toggles.
  manager.options.do_ = manager.options.do_ & (~DO_UPDATE_TO_LATEST & 0xffff);
  manager.options.positionals = allocSliceCopy(positionals.all());
  const result3 = updatePackageJsonAndInstallWithManager(manager, ctx, originalCwd);
  let e3: ThrownInstallErrorError;
  if (result3 instanceof ThrownInstallErrorError) {
    e3 = result3;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e3.error));
  }
}

/** One row per catalog entry, with the workspaces that use it in `workspaceName`. */
function updateInteractiveCommandGroupCatalogDependencies(packages: Pinned<Vec<Pinned<OutdatedPackage>>>): Vec<Pinned<OutdatedPackage>> {
  const catalogMap = pinned(StringHashMap.default2<Pinned<Vec<Pinned<OutdatedPackage>>>, typeof OfBytes2>(OfBytes2));
  const result = pinned(new Vec<Pinned<OutdatedPackage>>());
  for (const pkg of packages.all()) {
    if (pkg.isCatalog) catalogMap.getOrPut<typeof OfBytes2>(pkg.catalogKey().bytes(), vecOutdatedPackageDefault).valuePtr.push(pkg);
    else result.push(pkg);
  }
  const iterator = pinned(catalogMap.inner.drainBytes());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const catalogPackages = next[1];
    let catalogPackages2 = vecOf(catalogPackages.all()).all();
    const left = catalogPackages2;
    if (left.length > 0) catalogPackages2 = subarray(left, 1);
    if (left.length === 0) continue;
    const first = left[0];
    const workspaceNames = pinned(Buf.ofText("catalog"));
    const catalogName = first.catalogName;
    if (catalogName !== null) {
      workspaceNames.push(ch(":"));
      workspaceNames.add(catalogName);
    }
    workspaceNames.addShort(0x2820n, 2);
    workspaceNames.add(first.workspaceName);
    for (const catPkg of catalogPackages2) {
      workspaceNames.addShort(0x202cn, 2);
      workspaceNames.add(catPkg.workspaceName);
    }
    workspaceNames.push(ch(")"));
    first.workspaceName = workspaceNames.bytes();
    result.push(first);
  }
  return result.moved();
}

function updateInteractiveCommandGetOutdatedPackages(
  manager: PackageManager,
  workspacePkgIds: Lasting<u32[]>,
  groups: UpdateGroups,
): [Pinned<Vec<Pinned<OutdatedPackage>>>, usize] {
  // By value, so that the loop body holds only disjoint borrows of `manager`.
  const cacheCtx = manifestDiskCacheCtx(manager);
  const minAgeMs = manager.options.minimumReleaseAgeMs;
  const needsExtended = minAgeMs !== null;
  const excludes = manager.options.minimumReleaseAgeExcludes;
  const updateToLatest = doUpdateToLatest(manager.options.do_);
  const defaultUrlHash = DEFAULT_URL_HASH.deref_2();
  const globalUsesDefaultRegistry = manager.options.scope.urlHash === defaultUrlHash;
  const outdatedPackages = pinned(new Vec<Pinned<OutdatedPackage>>());
  const declared = DeclaredDependencies.load(manager, workspacePkgIds, BrokenMember.Fatal);
  const checked = declared.getRows().length;
  for (const row of declared.getRows()) {
    const { workspacePkgId, packageId } = row;
    const stringBuf = manager.lockfile.buffers.stringBytes.bytes();
    const jsonBuf = declared.stringBytes();
    const dep = declared.dependency(row);
    if (!selects(groups, dep.behavior)) continue;
    const resolution = pinned(multiArrayListItemsResolution(manager.lockfile.packages)[packageId].copy());
    const nameSlice = stringSlice(dep.name, jsonBuf);
    const packageName = stringSlice(multiArrayListItemsName(manager.lockfile.packages)[packageId], stringBuf);
    const scope = pinned(manager.options.scopeForPackageName(packageName).clone());
    const usesDefaultRegistry = globalUsesDefaultRegistry && manager.options.scopeForPackageName(nameSlice).urlHash === defaultUrlHash;
    const expired: Gc<Ref<boolean>> = new Ref<boolean>(false);
    const manifest = manager.manifests.byNameAllowExpired(cacheCtx, scope, packageName, new ToRef<boolean>(expired), needsExtended);
    if (manifest === null) continue;
    const latest = findVersionResultUnwrap(manifest.findLatest(minAgeMs, excludes));
    if (latest === null) continue;
    // "Target" is the newest version in range.
    const inRange = findVersionResultUnwrap(declared.findUpdate(row, manifest, minAgeMs, excludes));
    const updateVersion = inRange ?? latest;
    // A package whose range is exhausted is still listed when `latest` is newer.
    const currentVer = resolution.npm().version;
    if (!isOutdated(currentVer, stringBuf, inRange, latest, manifest)) continue;
    const boxed = (version: VersionType<u64>, buf: Bytes): Bytes => {
      const buffer = pinned(Buf.ofText(formatted(f => version.fmt(buf).fmt(f))));
      return buffer.bytes();
    };
    // The root is not shown as a workspace.
    const workspaceResolution = pinned(multiArrayListItemsResolution(manager.lockfile.packages)[workspacePkgId].copy());
    const workspaceName =
      workspaceResolution.tag === TAG_Workspace
        ? stringSlice(multiArrayListItemsName(manager.lockfile.packages)[workspacePkgId], stringBuf)
        : NOTHING;
    const x = dep.version.value;
    const catalog = x.kind === DependencyVersionValueKind.Catalog ? stringSlice(x.value, jsonBuf) : null;
    // default to --latest flag value
    const name = kept(nameSlice);
    const currentVersion = boxed(currentVer, stringBuf);
    const latestVersion = boxed(latest.version, manifest.stringBuf);
    const updateVersion2 = boxed(updateVersion.version, manifest.stringBuf);
    const updateInRange = inRange !== null;
    const dependencyType = DependencyGroup.propForBehavior(dep.behavior);
    const workspaceName2 = kept(workspaceName);
    const behavior = dep.behavior;
    const isCatalog = catalog !== null;
    const catalogName = catalog !== null && catalog.length !== 0 ? kept(catalog) : null;
    const latestIsNewer = latest.isNewerThan(manifest, currentVer, stringBuf);
    outdatedPackages.push(
      new OutdatedPackage(
        name,
        currentVersion,
        latestVersion,
        updateVersion2,
        updateInRange,
        workspacePkgId,
        dependencyType,
        workspaceName2,
        behavior,
        /* useLatest */ updateToLatest,
        latestIsNewer,
        usesDefaultRegistry,
        isCatalog,
        catalogName,
      ),
    );
  }
  const groupedResult = pinned(updateInteractiveCommandGroupCatalogDependencies(outdatedPackages));
  sortSliceBy(groupedResult.all(), (a, b) => {
    const order = orderOf(depTypePriority(a.dependencyType), depTypePriority(b.dependencyType));
    const order2 = order !== 0 ? order : stringImmutableOrder(a.name, b.name);
    if (order2 !== 0) return order2;
    const catalogName = a.catalogName;
    const catalogName2 = b.catalogName;
    return stringImmutableOrder(catalogName ?? NOTHING, catalogName2 ?? NOTHING);
  });
  return [groupedResult, checked];
}

function updateInteractiveCommandCalculateColumnWidths(packages: Lasting<Pinned<OutdatedPackage>[]>): Pinned<ColumnWidths> {
  const widths = pinned(
    new ColumnWidths(/* name */ 7, /* current */ 7, /* target */ 6, /* latest */ 6, /* workspace */ 9, /* showWorkspace */ false),
  );
  for (const pkg of packages) {
    widths.name = Math.max(widths.name, printedWidth(printed(pkg.name)) + pkg.tag().length);
    widths.current = Math.max(widths.current, pkg.currentVersion.length);
    widths.target = Math.max(widths.target, pkg.updateVersion.length);
    widths.latest = Math.max(widths.latest, pkg.latestVersion.length);
    widths.workspace = Math.max(widths.workspace, printedWidth(printed(pkg.workspaceName)));
    widths.showWorkspace ||= pkg.workspaceName.length !== 0;
  }
  const terminalWidth = updateInteractiveCommandGetTerminalSize().width;
  let maxName: usize;
  let maxVersion: usize;
  let maxWorkspace: usize;
  matched: {
    if (terminalWidth < 60) {
      maxName = 12;
      maxVersion = 7;
      maxWorkspace = USIZE_MAX;
      break matched;
    }
    switch (terminalWidth) {
      case 60:
      case 61:
      case 62:
      case 63:
      case 64:
      case 65:
      case 66:
      case 67:
      case 68:
      case 69:
      case 70:
      case 71:
      case 72:
      case 73:
      case 74:
      case 75:
      case 76:
      case 77:
      case 78:
      case 79:
        maxName = 20;
        maxVersion = 10;
        maxWorkspace = USIZE_MAX;
        break matched;
    }
    if (terminalWidth >= 80 && terminalWidth < 120) {
      maxName = 35;
      maxVersion = 15;
      maxWorkspace = 15;
      break matched;
    }
    if (terminalWidth >= 120 && terminalWidth < 160) {
      maxName = 45;
      maxVersion = 20;
      maxWorkspace = 20;
      break matched;
    }
    maxName = USIZE_MAX;
    maxVersion = USIZE_MAX;
    maxWorkspace = USIZE_MAX;
  }
  widths.name = Math.min(widths.name, maxName);
  widths.current = Math.min(widths.current, maxVersion);
  widths.target = Math.min(widths.target, maxVersion);
  widths.latest = Math.min(widths.latest, maxVersion);
  widths.workspace = Math.min(widths.workspace, maxWorkspace);
  widths.showWorkspace &&= terminalWidth >= 100;
  return widths;
}

/**
 * Returns the size of the whole terminal. `viewportHeight` says how many package rows fit in
 * it.
 */
function updateInteractiveCommandGetTerminalSize(): TerminalSize {
  const size = fileWinsize(fileFrom(fdStdout()));
  if (size !== null && size.row > 0 && size.col > 0) return new TerminalSize(size.row, size.col);
  // Default fallback
  return new TerminalSize(24, 80);
}

/**
 * A frame that's taller than the screen can't be redrawn in place, because cursor-up stops at
 * the top.
 */
function updateInteractiveCommandViewportHeight(terminalRows: usize, packages: Lasting<Pinned<OutdatedPackage>[]>): usize {
  const groups = chunkByList(packages, (a, b) => isSame(a.dependencyType, b.dependencyType)).length;
  return Math.max(Math.max(terminalRows - (2 * groups + 3), 0), 1);
}

/** `text` as a cell of at most `maxWidth` terminal columns prints it. */
function updateInteractiveCommandTruncateWithEllipsis(text: Bytes, maxWidth: usize, onlyEnd: boolean): string {
  const text2 = printed(text);
  if (printedWidth(text2) <= maxWidth) return text2;
  if (maxWidth <= 3) return "\xe2\x80\xa6";
  // Put ellipsis in the middle to show both start and end of package name
  // Reserve 1 column for ellipsis
  const availableWidth = maxWidth - 1;
  const startWidth = onlyEnd ? availableWidth : Math.trunc(availableWidth / 2);
  const endWidth = availableWidth - startWidth;
  const at = indexAtWidth(bytesOf(text2), startWidth);
  const start = text2.slice(0, at);
  const rest = text2.slice(at);
  const excess = Math.max(printedWidth(rest) - endWidth, 0);
  let cut: usize = indexAtWidth(bytesOf(rest), excess);
  // A 2-column character straddles the cut.
  if (printedWidth(rest.slice(0, cut)) < excess) cut = indexAtWidth(bytesOf(rest), excess + 1);
  return [start, "\xe2\x80\xa6", rest.slice(cut)].join("");
}

/** Prints `version`, coloured by its distance from `current` unless it is truncated. Returns the width printed. */
function updateInteractiveCommandPrintVersion(version: Bytes, current: Bytes, maxWidth: usize, underline: boolean): usize {
  const truncated = updateInteractiveCommandTruncateWithEllipsis(version, maxWidth, false);
  if (underline) print("\u001b[4m");
  const full = minOfValid(version);
  const currentFull = minOfValid(current);
  if (full !== null && currentFull !== null && isText(version, truncated)) {
    const p = pinned(full.diffFmt(currentFull, version, current));
    printTo(Destination.Stdout, displayed(p));
  } else if (enableColorFor(Destination.Stdout)) {
    printTo(Destination.Stdout, `\u001b[0m${truncated}\u001b[0m`);
  } else {
    printTo(Destination.Stdout, truncated);
  }
  if (underline) print("\u001b[24m");
  return printedWidth(truncated);
}

/** `packages` is not empty. */
function updateInteractiveCommandPromptForUpdates(packages: Lasting<Pinned<OutdatedPackage>[]>): Lasting<boolean[]> {
  const selected = vecOf(filled(packages.length, false)).all();
  const columns = updateInteractiveCommandCalculateColumnWidths(packages);
  const terminalSize = updateInteractiveCommandGetTerminalSize();
  const viewportHeight = updateInteractiveCommandViewportHeight(terminalSize.height, packages);
  const state = pinned(
    new MultiSelectState(packages, selected, /* cursor */ 0, /* viewportStart */ 0, viewportHeight, /* toggleAll */ false, columns.moved()),
  );
  // Raw mode until dropped.
  using restore = RawModeGuard.new(0);
  if (!updateInteractiveCommandProcessMultiSelect(state, terminalSize)) {
    flush();
    printTintedTo(Destination.Stdout, c => `\n${c.r}${c.red}x${c.r} Cancelled\n`);
    exit(0);
  }
  flush();
  return selected;
}

/** After the wheel moved the viewport. */
function updateInteractiveCommandEnsureCursorInViewport(state: Pinned<MultiSelectState>): void {
  const viewportEnd = state.viewportStart + state.viewportHeight;
  if (state.cursor < state.viewportStart) {
    state.cursor = state.viewportStart;
    return;
  }
  if (state.cursor >= viewportEnd) state.cursor = Math.min(viewportEnd - 1, state.packages.length - 1);
}

/**
 * Call after the cursor moves. Keeps it visible, with 2 rows below it and 1 above it where
 * they fit.
 */
function updateInteractiveCommandUpdateViewport(state: Pinned<MultiSelectState>): void {
  const contextBelow = 2;
  // A 1-row viewport has no room above the cursor.
  const contextAbove = Math.min(1, state.viewportHeight - 1);
  const maxStart = Math.max(state.packages.length - state.viewportHeight, 0);
  if (state.cursor >= state.viewportStart + state.viewportHeight) {
    // The viewport is shorter than the context, so put the cursor on the last visible
    // row.
    const desiredStart =
      state.cursor + contextBelow + 1 > state.packages.length
        ? maxStart
        : state.viewportHeight > contextBelow && state.cursor > state.viewportHeight - contextBelow
          ? state.cursor - (state.viewportHeight - contextBelow)
          : Math.max(state.cursor - (state.viewportHeight - 1), 0);
    // Aligning the bottom of a 1-row viewport would scroll past the cursor.
    state.viewportStart = Math.min(desiredStart, state.cursor);
    return;
  }
  if (state.cursor < state.viewportStart + contextAbove && state.viewportStart > 0) {
    state.viewportStart = Math.max(state.cursor - contextAbove, 0);
    return;
  }
  if (state.viewportHeight > contextBelow && state.cursor > state.viewportStart + state.viewportHeight - contextBelow) {
    const desiredStart = state.cursor - (state.viewportHeight - contextBelow);
    state.viewportStart = Math.min(desiredStart, maxStart);
  }
}

/** Returns false if the user cancelled. */
function updateInteractiveCommandProcessMultiSelect(state: Pinned<MultiSelectState>, initialTerminalSize: TerminalSize): boolean {
  const colors = enableAnsiColorsStdout();
  // Clear any previous progress output
  // Clear entire line
  print("\r\u001b[2K");
  // Move up one line and clear it too
  print("\u001b[1A\u001b[2K");
  flush();
  const mouseTracking = colors ? MouseTracking.enable() : null;
  try {
    let initialDraw: boolean = true;
    let totalLines: usize = 0;
    let lastTerminalSize = initialTerminalSize;
    let needsRedraw: boolean = true;
    for (;;) {
      const currentSize = updateInteractiveCommandGetTerminalSize();
      if (!currentSize.equals(lastTerminalSize)) {
        state.viewportHeight = updateInteractiveCommandViewportHeight(currentSize.height, state.packages);
        state.columns.become(updateInteractiveCommandCalculateColumnWidths(state.packages));
        state.columns.showWorkspace &&= currentSize.width > 100;
        lastTerminalSize = currentSize;
        updateInteractiveCommandUpdateViewport(state);
        // Redraw in place, because a new frame below the old one would duplicate it.
        needsRedraw = true;
      }
      if (needsRedraw) {
        using synchronized = bunCoreOutputSynchronized();
        if (!initialDraw) {
          up(totalLines);
          print("\u001b[1G");
          clearToEnd();
        }
        initialDraw = false;
        const elipsisedHelpText = updateInteractiveCommandTruncateWithEllipsis(SPACE_TO_TOGGLE, Math.max(currentSize.width - 30, 0), true);
        printTintedTo(Destination.Stdout, c => `${c.r}${c.cyan}?${c.r} Select packages to update${c.d} - ${elipsisedHelpText}${c.r}\n`);
        const columns = state.columns;
        const needsScrolling = state.packages.length > state.viewportHeight;
        const viewportEnd = Math.min(state.viewportStart + state.viewportHeight, state.packages.length);
        if (needsScrolling && state.viewportStart > 0) {
          const p = state.viewportStart === 1 ? "" : "s";
          const stateP = state.viewportStart;
          printTintedTo(Destination.Stdout, c => `  ${c.d}\xe2\x86\x91 ${stateP} more package${p} above${c.r}`);
        }
        let currentDepType: Bytes | null = null;
        // Headers take 2 lines
        let linesDisplayed: usize = 0;
        const from = state.viewportStart;
        for (let i = from; i < viewportEnd; i++) {
          const pkg = state.packages[i];
          const selected = state.selected[i];
          if (!(currentDepType !== null && isSame(currentDepType, pkg.dependencyType))) {
            const all = state.packages;
            const selected = state.selected;
            const count = Math.min(all.length, selected.length);
            let count2 = 0;
            for (let i2 = 0; i2 < count; i2++) {
              const p = all[i2];
              const sel = selected[i2];
              if (!(isSame(p.dependencyType, pkg.dependencyType) && sel)) continue;
              count2++;
            }
            print("\n  ");
            if (count2 > 0) {
              const p = pkg.dependencyType;
              if (enableColorFor(Destination.Stdout)) {
                printTo(Destination.Stdout, `\u001b[0m\u001b[1m${asUtf8(p)} ${count2}\u001b[0m`);
              } else {
                printTo(Destination.Stdout, `${asUtf8(p)} ${count2}`);
              }
            } else {
              const p = pkg.dependencyType;
              printTintedTo(Destination.Stdout, c => `${c.r}${asUtf8(p)}${c.r}`);
            }
            // +1 for space
            const depTypeTextLen = count2 > 0 ? pkg.dependencyType.length + 1 + usizeDigitCount(count2) : pkg.dependencyType.length;
            // Names start after "    " and "□ " and are followed by 2 spaces. The
            // header starts after "  ".
            const totalOffset = 6 + columns.name + 2;
            const headerStart = 2 + depTypeTextLen;
            printSpaces(Math.max(Math.max(totalOffset - headerStart, 0), 1));
            print("Current");
            printSpaces(columns.current - 7 + 2);
            print("Target");
            printSpaces(columns.target - 6 + 2);
            print("Latest");
            if (columns.showWorkspace) {
              printSpaces(columns.latest - 6 + 2);
              print("Workspace");
            }
            print("\u001b[0K\n");
            linesDisplayed += 2;
            currentDepType = pkg.dependencyType;
          }
          const checkbox = selected ? "\xe2\x96\xa0" : "\xe2\x96\xa1";
          const tag = pkg.tag();
          const color = selected ? pkg.checkboxColor() : null;
          if (i === state.cursor) {
            printTintedTo(Destination.Stdout, c => `  ${c.r}${c.cyan}\xe2\x9d\xaf${c.r} `);
          } else {
            print("    ");
          }
          if (color !== null && color === CheckboxColor.Red) {
            printTintedTo(Destination.Stdout, c => `${c.r}${c.red}${checkbox}${c.r} `);
          } else if (color !== null && color === CheckboxColor.Yellow) {
            printTintedTo(Destination.Stdout, c => `${c.r}${c.yellow}${checkbox}${c.r} `);
          } else if (color !== null && color === CheckboxColor.Green) {
            printTintedTo(Destination.Stdout, c => `${c.r}${c.green}${checkbox}${c.r} `);
          } else {
            print(`${checkbox} `);
          }
          const availableNameWidth = columns.name > tag.length ? columns.name - tag.length : columns.name;
          const displayName = updateInteractiveCommandTruncateWithEllipsis(pkg.name, availableNameWidth, false);
          const namePadding = Math.max(columns.name - (printedWidth(displayName) + tag.length), 0);
          let packageUrl: string;
          if (enableAnsiColorsStdout() && pkg.usesDefaultRegistry) {
            const ver = selected ? pkg.targetVersion() : pkg.currentVersion;
            packageUrl = `https://npmjs.org/package/${asUtf8(pkg.name)}/v/${asUtf8(ver)}`;
          } else {
            packageUrl = "";
          }
          const hyperlink = TerminalHyperlink.new(bytesOf(packageUrl), bytesOf(displayName), packageUrl !== "");
          if (color !== null && color === CheckboxColor.Red) {
            printTintedTo(Destination.Stdout, c => `${c.r}${c.red}${displayed(hyperlink)}${c.r}`);
          } else if (color !== null && color === CheckboxColor.Yellow) {
            printTintedTo(Destination.Stdout, c => `${c.r}${c.yellow}${displayed(hyperlink)}${c.r}`);
          } else if (color !== null && color === CheckboxColor.Green) {
            printTintedTo(Destination.Stdout, c => `${c.r}${c.green}${displayed(hyperlink)}${c.r}`);
          } else if (enableColorFor(Destination.Stdout)) {
            printTo(Destination.Stdout, `\u001b[0m${displayed(hyperlink)}\u001b[0m`);
          } else {
            printTo(Destination.Stdout, displayed(hyperlink));
          }
          if (tag !== "") {
            printTintedTo(Destination.Stdout, c => `${c.r}${c.d}${tag}${c.r}`);
          }
          printSpaces(namePadding + 2);
          const truncatedCurrent = updateInteractiveCommandTruncateWithEllipsis(pkg.currentVersion, columns.current, false);
          printTintedTo(Destination.Stdout, c => `${c.r}${truncatedCurrent}${c.r}`);
          printSpaces(Math.max(columns.current - printedWidth(truncatedCurrent), 0) + 2);
          // The chosen version is underlined.
          const targetWidth = updateInteractiveCommandPrintVersion(
            pkg.updateVersion,
            pkg.currentVersion,
            columns.target,
            selected && !pkg.picksLatest(),
          );
          printSpaces(Math.max(columns.target - targetWidth, 0) + 2);
          const isSameAsTarget = isSame(pkg.latestVersion, pkg.updateVersion);
          // Dim
          if (isSameAsTarget) print("\u001b[2m");
          const latestWidth = updateInteractiveCommandPrintVersion(
            pkg.latestVersion,
            pkg.currentVersion,
            columns.latest,
            selected && pkg.picksLatest(),
          );
          // Reset dim
          if (isSameAsTarget) print("\u001b[22m");
          if (columns.showWorkspace as boolean) {
            printSpaces(Math.max(columns.latest - latestWidth, 0) + 2);
            const truncatedWorkspace = updateInteractiveCommandTruncateWithEllipsis(pkg.workspaceName, columns.workspace, true);
            printTintedTo(Destination.Stdout, c => `${c.r}${c.d}${truncatedWorkspace}${c.r}`);
          }
          print("\u001b[0K\n");
          linesDisplayed++;
        }
        if (needsScrolling && viewportEnd < state.packages.length) {
          const p = state.packages.length - viewportEnd;
          const p2 = state.packages.length - viewportEnd === 1 ? "" : "s";
          printTintedTo(Destination.Stdout, c => `  ${c.d}\xe2\x86\x93 ${p} more package${p2} below${c.r}\u001b[0K\n`);
          linesDisplayed++;
        }
        totalLines = linesDisplayed + 1;
        clearToEnd();
      }
      flush();
      const reader = stdinReader();
      // The end of the input confirms, like Enter.
      let byte: u8;
      try {
        byte = reader.takeByte();
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        byte = 10;
      }
      needsRedraw = true;
      const last = state.packages.length - 1;
      switch (byte) {
        case 10:
        case 13:
        case 3:
        case 4: {
          // Enter confirms. Ctrl+C and Ctrl+D cancel.
          up(totalLines);
          print("\u001b[1G");
          clearToEnd();
          const confirmed = byte !== 3 && byte !== 4;
          if (confirmed) {
            const all = state.selected;
            let count = 0;
            for (const item of all) {
              if (!item) continue;
              count++;
            }
            const p = count === 1 ? "" : "s";
            if (enableColorFor(Destination.Stdout)) {
              printTo(Destination.Stdout, `\u001b[0m\u001b[32m\xe2\x9c\x93\u001b[0m Selected ${count} package${p} to update\n`);
            } else {
              printTo(Destination.Stdout, `\xe2\x9c\x93 Selected ${count} package${p} to update\n`);
            }
          }
          return confirmed;
        }
        case ch(" "): {
          state.selected[state.cursor] = !state.selected[state.cursor];
          // Nothing newer is in range, so selecting it means `latest`.
          const at = state.cursor;
          const pkg = state.packages[at];
          if (isSame(pkg.currentVersion, pkg.updateVersion)) pkg.useLatest = true;
          state.toggleAll = false;
          break;
        }
        case ch("a"):
        case ch("A"):
          state.selected.fill(true);
          // Same as for the space bar.
          for (const pkg of state.packages) if (isSame(pkg.currentVersion, pkg.updateVersion)) pkg.useLatest = true;
          state.toggleAll = true;
          break;
        case ch("n"):
        case ch("N"):
          state.selected.fill(false);
          state.toggleAll = false;
          break;
        case ch("i"):
        case ch("I"): {
          const all = state.selected;
          for (let i = 0; i < all.length; i++) all[i] = !all[i];
          state.toggleAll = false;
          break;
        }
        case ch("l"):
        case ch("L"): {
          const newLatestState = !state.packages[state.cursor].useLatest;
          // Right after 'a': every selected package. Otherwise the one under the cursor, which it selects.
          if (state.toggleAll) {
            const all = state.selected;
            const packages = state.packages;
            const count = Math.min(all.length, packages.length);
            for (let i = 0; i < count; i++) {
              const sel = all[i];
              const pkg = packages[i];
              if (sel) pkg.useLatest = newLatestState;
            }
          } else {
            state.packages[state.cursor].useLatest = newLatestState;
            state.selected[state.cursor] = true;
          }
          break;
        }
        case ch("j"):
          state.cursor = (state.cursor + 1) % state.packages.length;
          updateInteractiveCommandUpdateViewport(state);
          state.toggleAll = false;
          break;
        case ch("k"):
          state.cursor = state.cursor >= 1 ? state.cursor - 1 : last;
          updateInteractiveCommandUpdateViewport(state);
          state.toggleAll = false;
          break;
        case 27: {
          // escape sequence
          const result = caught(() => reader.takeByte(), ThrownErrorError);
          if (!!(result instanceof ThrownErrorError)) continue;
          const seq = result as u8;
          if (seq === ch("[")) {
            const result = caught(() => reader.takeByte(), ThrownErrorError);
            if (!!(result instanceof ThrownErrorError)) continue;
            const arrow = result as u8;
            switch (arrow) {
              case ch("A"):
                // up arrow
                state.cursor = state.cursor >= 1 ? state.cursor - 1 : last;
                updateInteractiveCommandUpdateViewport(state);
                break;
              case ch("B"):
                // down arrow
                state.cursor = (state.cursor + 1) % state.packages.length;
                updateInteractiveCommandUpdateViewport(state);
                break;
              case ch("C"):
              case ch("D"):
                // The right arrow selects Latest, and the left arrow selects Target.
                state.packages[state.cursor].useLatest = arrow === ch("C");
                state.selected[state.cursor] = true;
                break;
              case ch("5"):
              case ch("6"): {
                // Page Up, Page Down
                const result = caught(() => reader.takeByte(), ThrownErrorError);
                if (!!(result instanceof ThrownErrorError)) continue;
                const tilde = result as u8;
                if (tilde === ch("~")) {
                  state.cursor =
                    arrow === ch("5")
                      ? Math.max(state.cursor - state.viewportHeight, 0)
                      : Math.min(state.cursor + state.viewportHeight, last);
                  updateInteractiveCommandUpdateViewport(state);
                }
                break;
              }
              case ch("<"): {
                // SGR extended mouse mode
                // Read until 'M' or 'm' for button press/release
                const buffer = zeros(32);
                let bufIdx: usize = 0;
                while (bufIdx < 32) {
                  const result = caught(() => reader.takeByte(), ThrownErrorError);
                  if (!!(result instanceof ThrownErrorError)) break;
                  const c = result as u8;
                  if (c === ch("M") || c === ch("m")) {
                    // Parse SGR mouse event: ESC[<button;col;row(M or m)
                    // button: 64 = scroll up, 65 = scroll down
                    const iterator = split(buffer.subarray(0, bufIdx), letters(";"));
                    let buttonStr: Bytes | null = null;
                    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
                      if (!isNonEmptyField(next)) continue;
                      buttonStr = next;
                      break;
                    }
                    if (buttonStr !== null) {
                      let button: u32;
                      try {
                        button = parseInt(buttonStr, 10, u32TryFromTryFrom, u32TryFromWide);
                      } catch (e) {
                        if (!(e instanceof ThrownParseIntError)) throw e;
                        button = 0;
                      }
                      if (button === 64) {
                        if (state.viewportStart > 0) {
                          state.viewportStart--;
                          updateInteractiveCommandEnsureCursorInViewport(state);
                        }
                      } else if (button === 65) {
                        if (state.viewportStart + state.viewportHeight < state.packages.length) {
                          state.viewportStart++;
                          updateInteractiveCommandEnsureCursorInViewport(state);
                        }
                      } else {
                        // A click changes nothing.
                        needsRedraw = false;
                      }
                    }
                    break;
                  }
                  buffer[bufIdx] = c;
                  bufIdx++;
                }
                break;
              }
            }
          }
          state.toggleAll = false;
          break;
        }
        default:
          state.toggleAll = false;
      }
    }
  } finally {
    if (mouseTracking !== null) mouseTracking.drop();
  }
}

function printDryRunRows(rows: Pinned<Vec<[Bytes, Bytes, Bytes]>>, startTime: Wide): void {
  sortVecUnstableBy(rows, (a, b) => orderOfBytes(a[0], b[0]) || orderOfBytes(a[1], b[1]) || orderOfBytes(a[2], b[2]));
  rows.dedup((x, y) => isSame(x[0], y[0]) && isSame(x[1], y[1]) && isSame(x[2], y[2]));
  let glyph: string;
  let arrow: string;
  if (enableAnsiColorsStdout()) {
    glyph = "\xe2\x86\x91";
    arrow = "\xe2\x86\x92";
  } else {
    glyph = "^";
    arrow = "->";
  }
  printTo(Destination.Stdout, "\n");
  const all = rows.all();
  for (const [name, from, to] of all) {
    if (enableColorFor(Destination.Stdout)) {
      printTo(
        Destination.Stdout,
        `\u001b[36m${glyph}\u001b[0m \u001b[1m${asUtf8(name)}\u001b[0m \u001b[2m${asUtf8(from)} ${arrow}\u001b[0m \u001b[1m\u001b[36m${asUtf8(to)}\u001b[0m\n`,
      );
    } else {
      printTo(Destination.Stdout, `${glyph} ${asUtf8(name)} ${asUtf8(from)} ${arrow} ${asUtf8(to)}\n`);
    }
  }
  const n = rows.length;
  const p = n === 1 ? "" : "s";
  printTintedTo(Destination.Stdout, c => `\n${c.green}${n}${c.r} package${p} would be updated `);
  printStartEndStdout(startTime, nanoTimestamp());
  printTo(Destination.Stdout, "\n");
  flush();
}

function groupFlagsFmt(self: UpdateGroups, f: Formatter): true | null {
  let first: boolean = true;
  const all: Lasting<[boolean, string][]> = [
    [self.dev, "--dev"],
    [self.prod, "--prod"],
    [self.noOptional, "--no-optional"],
  ];
  for (const [set, flag] of all) {
    if (!set) continue;
    if (!first) f.add(" ");
    first = false;
    f.add(flag);
  }
  return true;
}

function printSpaces(count: usize): void {
  "use inline";
  const how = Formatter.with(1744830496, count, null);
  print(`${how.padded("")}`);
}

function minOfValid(version: Bytes): VersionType<u64> | null {
  "use inline";
  const parsed = pinned(versionTypeParse(SlicedString.init(version, version)));
  return parsed.valid ? parsed.version.min() : null;
}

function depTypePriority(depType: Bytes): u8 {
  const g = DependencyGroup.fromProp(depType);
  if (g !== null && g.behavior === BEHAVIOR_PROD) return 0;
  if (g !== null && g.behavior === BEHAVIOR_DEV) return 1;
  if (g !== null && g.behavior === BEHAVIOR_PEER) return 2;
  if (g !== null && g.behavior === BEHAVIOR_OPTIONAL) return 3;
  return 4;
}

/**
 * Rewrites the catalog entry that the row was read from. The new node is allocated in the CLI
 * arena, because a cached tree must not depend on the Store.
 */
function updateCatalog(packageJson: Expr, catalogName: Bytes, packageName: Bytes, newVersion: Bytes, inRange: boolean): void {
  const catalog = catalogObjectOf(packageJson, catalogName, packageName);
  if (catalog === null) return;
  const catalog2 = catalog as EObject;
  const ptr = storeRefAsPtr<EObject>(catalog2)!.get(packageName);
  const x = ptr !== null ? dataEString(ptr.data) : null;
  const literal = x !== null ? chosenVersionLiteral(storeRefAsPtr<Pinned<EString>>(x)!.data, newVersion, inRange) : null;
  if (literal === null) return;
  const literal2 = Expr.allocate(pinned(EString.init(cliDupe(literal.bytes()))), LOC_EMPTY);
  storeRefAsPtr<EObject>(catalog2)!.put(packageName, literal2);
}

/**
 * Returns what `bun update` would write in place of `declared`, or what `bun update --latest`
 * would write if `chosen` is not `inRange`. `null` means `declared` is kept as written.
 */
function chosenVersionLiteral(declared: Bytes, chosen: Bytes, inRange: boolean): Pinned<Buf> | null {
  const resolved = minOfValid(chosen);
  if (resolved === null) return null;
  return updatedVersionLiteral(declared, resolved, chosen, false, !inRange);
}
