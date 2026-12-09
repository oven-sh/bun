"use on demand";
import { Buf, listed } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame, isText } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { displayed, formatted } from "../../../rust/formatting.ts";
import { widthOfUtf8 } from "../../../rust/highway.ts";
import { at5, with5 } from "../../../rust/lists.ts";
import { ToRef } from "../../../rust/pointers.ts";
import { Vec, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray, u64 } from "dough";
import { Table, count, escapeControlCharsFmt_BStr, tableSymbolsVerticalEdge } from "../../bun-core/fmt.ts";
import { crash, package_json_version_with_sha } from "../../bun-core/global.ts";
import { Destination, enableAnsiColorsStdout, errGeneric, printTintedTo, printTo } from "../../bun-core/output.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext23,
  autoHashContextCtxEql_U64AndU64AndBehaviorBehavior,
  autoHashContextCtxHash_U64AndU64AndBehaviorBehavior,
  mapEntryOrDefault2,
} from "../../collections/zig-hash-map.ts";
import { match } from "../../glob/matcher.ts";
import {
  BEHAVIOR_DEV,
  BEHAVIOR_OPTIONAL,
  BEHAVIOR_PEER,
  BEHAVIOR_PROD,
  type Behavior,
  DependencyVersionValueKind,
  INVALID_PACKAGE_ID,
  behaviorIncludes,
  behaviorIsDev,
  behaviorIsOptional,
  behaviorIsPeer,
} from "../../install-types/resolver-hooks.ts";
import { ErrorKind, ThrownInstallErrorError, errorName } from "../../install/error.ts";
import { multiArrayListItemsName, multiArrayListItemsResolution } from "../../install/lockfile/package.ts";
import { type FindVersionResult, findVersionResultLatestIsFiltered, findVersionResultUnwrap } from "../../install/npm.ts";
import { Subcommand, WorkspaceFilter, init, loadLockfileFromCwdOrExit } from "../../install/package-manager.ts";
import { CommandLineArguments } from "../../install/package-manager/command-line-arguments.ts";
import { manifestDiskCacheCtx } from "../../install/package-manager/package-manager-directories.ts";
import { doRecursive, logLevelIsSilent } from "../../install/package-manager/package-manager-options.ts";
import { PackagesKind, populateManifestCache, printFetchFailures } from "../../install/package-manager/populate-manifest-cache.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import {
  BrokenMember,
  DeclaredDependencies,
  type DeclaredDependency,
  isOutdated,
} from "../../install/package-manager/workspace-manifests.ts";
import { flush } from "../../model/core/output.ts";
import type { ContextData } from "../../options-types/context.ts";
import { ThrownRuntimeErrorError, errorFromInstallErrorError } from "../error.ts";
import { stringSlice } from "../../semver/index.ts";
import { hash } from "../../wyhash/index.ts";

const COLUMN_NAMES: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
  letters("Package"),
  letters("Current"),
  letters("Update"),
  letters("Latest"),
  letters("Workspace"),
];

const PRINT_OUTDATED_INFO_TABLE_TABLE: Lasting<Bytes[]> = [
  COLUMN_NAMES[0],
  COLUMN_NAMES[1],
  COLUMN_NAMES[2],
  COLUMN_NAMES[3],
  COLUMN_NAMES[4],
];

const PRINT_OUTDATED_INFO_TABLE_TABLE_2: Bytes = listed([BEHAVIOR_PROD, BEHAVIOR_DEV, BEHAVIOR_PEER, BEHAVIOR_OPTIONAL]);

class GroupedOutdatedInfo implements Value {
  constructor(
    readonly dep: DeclaredDependency,
    readonly groupedWorkspaceNames: Bytes | null,
  ) {}
}

/**
 * Printed between the two names of an aliased dependency: `"my-alias": "npm:dep@1.0.0"` is listed
 * as `my-alias@npm:dep`.
 */
const ALIAS_SEPARATOR: string = "@npm:";

/** A name as a cell prints it. Widths are taken from this text, not from the raw name. */
export function printed(name: Bytes): string {
  "use inline";
  return formatted(f => escapeControlCharsFmt_BStr(name, f));
}

export function printedWidth(printed: string): usize {
  return widthOfUtf8(bytesNear(printed));
}

function behaviorLabel(behavior: Behavior): string {
  "use inline";
  if (behaviorIsDev(behavior)) return " (dev)";
  if (behaviorIsPeer(behavior)) return " (peer)";
  if (behaviorIsOptional(behavior)) return " (optional)";
  return "";
}

/** The rows of the `bun outdated` table and the column widths that fit them. */
class OutdatedTable implements Value {
  constructor(
    readonly declared: DeclaredDependencies,
    readonly rows: Inline<Pinned<Vec<GroupedOutdatedInfo>>>,
    /** One per `COLUMN_NAMES`. */
    readonly columnInsideLengths: Inline<Lasting<usize[]>, 5>,
    readonly showWorkspaceColumn: boolean,
    readonly hasFilteredVersions: boolean,
  ) {}
}

const enum FilterTypeKind {
  All,
  Name,
}
type FilterType = { readonly kind: FilterTypeKind.All } | { readonly kind: FilterTypeKind.Name; readonly value: Bytes };

/** Combines the patterns like `--filter` values (`workspace_selection::select`). */
function packagePatternsSelect(patterns: Lasting<FilterType[]>, packageName: Bytes, alias: Bytes | null): boolean {
  let hasPositive: boolean = false;
  let selected: boolean = false;
  for (const pattern of patterns) {
    if (pattern.kind === FilterTypeKind.All) {
      hasPositive = true;
      selected = true;
    } else {
      const namePattern = pattern.value;
      const all: Lasting<(Bytes | null)[]> = [packageName, alias];
      for (const name of all) {
        if (name === null) continue;
        const result = match(namePattern, name);
        if (result.negated) {
          if (!result.matches) return false;
        } else {
          hasPositive = true;
          selected ||= result.matches;
        }
      }
    }
  }
  return selected || !hasPositive;
}

export function outdatedCommandExec(ctx: ContextData): void {
  "use tool";
  const p = package_json_version_with_sha;
  printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun outdated ${c.r}${c.d}v${p}${c.r}\n`);
  flush();
  const cli = CommandLineArguments.parse(Subcommand.Outdated);
  let e: ThrownInstallErrorError;
  if (cli instanceof ThrownInstallErrorError) {
    e = cli;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  const result = init(ctx, cli, Subcommand.Outdated);
  if (result instanceof ThrownInstallErrorError) {
    const err = result.error;
    if (!logLevelIsSilent(cli.logLevel)) {
      if (err.kind === ErrorKind.MissingPackageJSON) errGeneric("missing package.json, nothing outdated");
      errGeneric("failed to initialize bun install: {s}", [errorName(err)]);
    }
    crash();
  }
  const [manager, originalCwd] = result as [PackageManager, Bytes];
  loadLockfileFromCwdOrExit(manager, "nothing outdated");
  outdatedCommandOutdatedDispatch(originalCwd, manager);
}

function outdatedCommandOutdatedDispatch(originalCwd: Bytes, manager: PackageManager): void {
  let workspacePkgIds: Pinned<Vec<u32>>;
  let wasFiltered: boolean;
  if (manager.options.filterPatterns.length !== 0 || doRecursive(manager.options.do_)) {
    const ids = pinned(WorkspaceFilter.selectWorkspaces(manager.lockfile, manager.options.filterPatterns, originalCwd));
    workspacePkgIds = ids;
    wasFiltered = true;
  } else {
    const rootPkgId = manager.rootPackageId.get(manager.lockfile, manager.workspaceNameHash);
    if (rootPkgId === INVALID_PACKAGE_ID) return;
    workspacePkgIds = vecOf<u32>([rootPkgId]);
    wasFiltered = false;
  }
  const result = populateManifestCache(manager, { kind: PackagesKind.Ids, value: workspacePkgIds.all() });
  let e: ThrownInstallErrorError;
  if (result instanceof ThrownInstallErrorError) {
    e = result;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e.error));
  }
  // The table covers what could be checked; what could not follows it.
  const table = outdatedCommandCollectOutdated(manager, workspacePkgIds.all(), wasFiltered);
  if (table !== null) {
    if (enableAnsiColorsStdout()) outdatedCommandPrintOutdatedInfoTable_True(manager, table);
    else outdatedCommandPrintOutdatedInfoTable(manager, table);
  }
  const result2 = printFetchFailures(manager);
  let e2: ThrownInstallErrorError;
  if (result2 instanceof ThrownInstallErrorError) {
    e2 = result2;
    throw new ThrownRuntimeErrorError(errorFromInstallErrorError(e2.error));
  }
  if (result2) crash();
}

function outdatedCommandGroupCatalogDependencies(
  manager: PackageManager,
  declared: DeclaredDependencies,
  outdatedItems: Lasting<DeclaredDependency[]>,
): Vec<GroupedOutdatedInfo> {
  const pkgNames = multiArrayListItemsName(manager.lockfile.packages);
  const pkgNamesBuf = manager.lockfile.buffers.stringBytes.bytes();
  const stringBuf = declared.stringBytes();
  // (name hash, catalog name hash, behavior)
  const catalogKey = (declaredDependency: DeclaredDependency, catalogName: Bytes): [u64, u64, Behavior] => {
    const dep = declared.dependency(declaredDependency);
    return [hash(stringSlice(dep.name, stringBuf)), hash(catalogName), dep.behavior];
  };
  const result = pinned(new Vec<GroupedOutdatedInfo>());
  const catalogMap: Gc<Ref<Pinned<HashMap<[u64, u64, Behavior], Pinned<Vec<u32>>, AutoHashContext, typeof OfAutoHashContext23>>>> = new Ref<
    Pinned<HashMap<[u64, u64, Behavior], Pinned<Vec<u32>>, AutoHashContext, typeof OfAutoHashContext23>>
  >(HashMap.new(OfAutoHashContext23));
  for (const outdatedItem of outdatedItems) {
    const x = declared.dependency(outdatedItem).version.value;
    if (x.kind === DependencyVersionValueKind.Catalog) {
      const catalog = x.value;
      mapEntryOrDefault2<[u64, u64, Behavior], u32, typeof OfAutoHashContext23>(
        catalogMap.value.entry(
          catalogKey(outdatedItem, stringSlice(catalog, stringBuf)),
          autoHashContextCtxEql_U64AndU64AndBehaviorBehavior,
        ),
      ).push(outdatedItem.workspacePkgId);
    } else {
      result.push(new GroupedOutdatedInfo(outdatedItem, null));
    }
  }
  // One row per catalog entry, at the first workspace that uses it.
  for (const outdatedItem of outdatedItems) {
    const x = declared.dependency(outdatedItem).version.value;
    if (x.kind !== DependencyVersionValueKind.Catalog) continue;
    const catalog = x.value;
    const catName = stringSlice(catalog, stringBuf);
    const workspaceList = catalogMap.value.get(
      catalogKey(outdatedItem, catName),
      autoHashContextCtxHash_U64AndU64AndBehaviorBehavior,
      autoHashContextCtxEql_U64AndU64AndBehaviorBehavior,
    );
    if (workspaceList === null) continue;
    if (workspaceList.room[0] !== outdatedItem.workspacePkgId) continue;
    const workspaceNames = pinned(new Buf());
    if (catName.length !== 0) {
      workspaceNames.addShort(0x3a676f6c61746163n, 8);
      workspaceNames.add(catName);
      workspaceNames.addShort(0x2820n, 2);
    } else {
      workspaceNames.addText("catalog (");
    }
    const all = workspaceList.all();
    for (let i = 0; i < all.length; i++) {
      const workspaceId = all[i];
      if (i > 0) workspaceNames.addShort(0x202cn, 2);
      const workspaceName = stringSlice(pkgNames[workspaceId], pkgNamesBuf);
      workspaceNames.add(workspaceName);
    }
    workspaceNames.push(ch(")"));
    result.push(new GroupedOutdatedInfo(outdatedItem, workspaceNames.bytes()));
  }
  return result.moved();
}

/**
 * Finds the outdated dependencies of `workspacePkgIds` and sizes the
 * table that lists them. `null` when there is nothing to list.
 */
function outdatedCommandCollectOutdated(
  manager: PackageManager,
  workspacePkgIds: Lasting<u32[]>,
  wasFiltered: boolean,
): Pinned<OutdatedTable> | null {
  const args: Lasting<Bytes[]> = 1 <= manager.options.positionals.length ? subarray(manager.options.positionals, 1) : [];
  const packagePatterns = pinned(roomy<FilterType>(args.length));
  for (const arg of args) {
    if (arg.length !== 0) {
      if ((arg.length === 1 && arg[0] === ch("*")) || isText(arg, "**")) {
        // As a glob, `*` would stop at the `/` of a scoped name.
        packagePatterns.push({ kind: FilterTypeKind.All });
      } else {
        if (isText(arg, "!*") || isText(arg, "!**")) return null;
        packagePatterns.push({ kind: FilterTypeKind.Name, value: arg });
      }
    }
  }
  if (packagePatterns.length === 0 && args.length !== 0) return null;
  let columnInsideLengths: [usize, usize, usize, usize, usize] = [
    "Packages".length,
    "Current".length,
    "Update".length,
    "Latest".length,
    "Workspace".length,
  ];
  let hasFilteredVersions: boolean = false;
  // By value, so that the loop body holds only disjoint borrows of `manager`.
  const cacheCtx = manifestDiskCacheCtx(manager);
  const minAgeMs = manager.options.minimumReleaseAgeMs;
  const needsExtended = minAgeMs !== null;
  const excludes = manager.options.minimumReleaseAgeExcludes;
  const declared = DeclaredDependencies.load(manager, workspacePkgIds, BrokenMember.LeftOut);
  const outdatedIds = pinned(new Vec<DeclaredDependency>());
  for (const row of declared.getRows()) {
    const stringBuf = manager.lockfile.buffers.stringBytes.bytes();
    const dep = declared.dependency(row);
    const resolution = pinned(multiArrayListItemsResolution(manager.lockfile.packages)[row.packageId].copy());
    const packageName = stringSlice(multiArrayListItemsName(manager.lockfile.packages)[row.packageId], stringBuf);
    const depName = stringSlice(dep.name, declared.stringBytes());
    const alias = !isSame(depName, packageName) ? depName : null;
    if (!packagePatternsSelect(packagePatterns.all(), packageName, alias)) continue;
    const scope = pinned(manager.options.scopeForPackageName(packageName).clone());
    const expired: Gc<Ref<boolean>> = new Ref<boolean>(false);
    const manifest = manager.manifests.byNameAllowExpired(cacheCtx, scope, packageName, new ToRef<boolean>(expired), needsExtended);
    if (manifest === null) continue;
    const actualLatest = findVersionResultUnwrap(manifest.findLatest(null, null));
    if (actualLatest === null) continue;
    const latest = manifest.findLatest(minAgeMs, excludes);
    const updateVersion = declared.findUpdate(row, manifest, minAgeMs, excludes);
    // `DeclaredDependencies` only has rows installed from npm.
    const currentVersion = resolution.npm().version;
    if (!isOutdated(currentVersion, stringBuf, findVersionResultUnwrap(updateVersion), actualLatest, manifest)) continue;
    const fit = (column: usize, length: usize): void => {
      columnInsideLengths = with5(columnInsideLengths, column, Math.max(at5(columnInsideLengths, column), length));
    };
    const aliasLen = alias !== null ? printedWidth(printed(alias)) + ALIAS_SEPARATOR.length : 0;
    fit(0, printedWidth(printed(packageName)) + aliasLen + behaviorLabel(dep.behavior).length);
    const currentLen = count(formatted(f => currentVersion.fmt(stringBuf).fmt(f)));
    fit(1, currentLen);
    const findVersionResults: Lasting<[usize, FindVersionResult][]> = [
      [2, updateVersion],
      [3, latest],
    ];
    for (const [column, found] of findVersionResults) {
      const filtered = findVersionResultLatestIsFiltered(found);
      hasFilteredVersions ||= filtered;
      const findResult = findVersionResultUnwrap(found);
      const versionLen = findResult !== null ? count(formatted(f => findResult.version.fmt(manifest.stringBuf).fmt(f))) : currentLen;
      fit(column, versionLen + (filtered ? " *".length : 0));
    }
    const workspaceName = stringSlice(multiArrayListItemsName(manager.lockfile.packages)[row.workspacePkgId], stringBuf);
    fit(4, printedWidth(printed(workspaceName)));
    outdatedIds.push(row);
  }
  if (outdatedIds.length === 0) return null;
  const rows = pinned(outdatedCommandGroupCatalogDependencies(manager, declared, outdatedIds.all()));
  let hasCatalogDeps: boolean = false;
  for (const row of rows.all()) {
    const names = row.groupedWorkspaceNames;
    if (names !== null) {
      columnInsideLengths = [
        columnInsideLengths[0],
        columnInsideLengths[1],
        columnInsideLengths[2],
        columnInsideLengths[3],
        Math.max(columnInsideLengths[4], printedWidth(printed(names))),
      ];
      hasCatalogDeps = true;
    }
  }
  return new OutdatedTable(
    declared,
    rows.moved(),
    [columnInsideLengths[0], columnInsideLengths[1], columnInsideLengths[2], columnInsideLengths[3], columnInsideLengths[4]],
    /* showWorkspaceColumn */ wasFiltered || hasCatalogDeps,
    hasFilteredVersions,
  );
}

function outdatedCommandPrintOutdatedInfoTable(manager: PackageManager, outdated: Pinned<OutdatedTable>): void {
  const declared = outdated.declared;
  const cacheCtx = manifestDiskCacheCtx(manager);
  const minAgeMs = manager.options.minimumReleaseAgeMs;
  const needsExtended = minAgeMs !== null;
  const excludes = manager.options.minimumReleaseAgeExcludes;
  const columns = outdated.showWorkspaceColumn ? 5 : 4;
  const table = Table.init<false>(
    subarray(PRINT_OUTDATED_INFO_TABLE_TABLE, 0, columns),
    subarray(outdated.columnInsideLengths, 0, columns),
    "blue",
  );
  const symbols = false;
  const startCell = (): void => {
    const p = tableSymbolsVerticalEdge(symbols);
    printTo(Destination.Stdout, p);
    for (let i = 0; i < COLUMN_LEFT_PAD; i++) printTo(Destination.Stdout, " ");
  };
  const endCell = (column: usize, printedLength: usize): void => {
    const end = outdated.columnInsideLengths[column] + COLUMN_RIGHT_PAD;
    for (let i = printedLength; i < end; i++) printTo(Destination.Stdout, " ");
  };
  table.printTopLineSeparator();
  table.printColumnNames();
  const groups = PRINT_OUTDATED_INFO_TABLE_TABLE_2;
  for (const groupBehavior of groups) {
    for (const row of outdated.rows.all()) {
      const packageId = row.dep.packageId;
      const stringBuf = manager.lockfile.buffers.stringBytes.bytes();
      const dep = declared.dependency(row.dep);
      // An optional peer has both the `PEER` and `OPTIONAL` bits. Print it only once.
      let found: u8 | null = null;
      for (const group of groups) {
        if (behaviorIncludes(dep.behavior, group)) {
          found = group;
          break;
        }
      }
      const firstGroup = found;
      if (firstGroup !== groupBehavior) continue;
      const packageName = stringSlice(multiArrayListItemsName(manager.lockfile.packages)[packageId], stringBuf);
      const resolution = pinned(multiArrayListItemsResolution(manager.lockfile.packages)[packageId].copy());
      const scope = pinned(manager.options.scopeForPackageName(packageName).clone());
      const expired: Gc<Ref<boolean>> = new Ref<boolean>(false);
      const manifest = manager.manifests.byNameAllowExpired(cacheCtx, scope, packageName, new ToRef<boolean>(expired), needsExtended);
      if (manifest === null) continue;
      const latest = manifest.findLatest(minAgeMs, excludes);
      const update = declared.findUpdate(row.dep, manifest, minAgeMs, excludes);
      // `DeclaredDependencies` only has rows installed from npm.
      const currentVersion = resolution.npm().version;
      table.printLineSeparator();
      startCell();
      const behaviorStr = behaviorLabel(dep.behavior);
      const name = printed(packageName);
      let nameLen: usize = printedWidth(name) + behaviorStr.length;
      const depName = stringSlice(dep.name, declared.stringBytes());
      if (!isSame(depName, packageName)) {
        const alias = printed(depName);
        const p = ALIAS_SEPARATOR as string;
        printTintedTo(Destination.Stdout, c => `${alias}${c.d}${p}${c.r}`);
        nameLen += printedWidth(alias) + ALIAS_SEPARATOR.length;
      }
      printTintedTo(Destination.Stdout, c => `${name}${c.d}${behaviorStr}${c.r}`);
      endCell(0, nameLen);
      startCell();
      const current = formatted(f => currentVersion.fmt(stringBuf).fmt(f));
      printTo(Destination.Stdout, current);
      endCell(1, current.length);
      const findVersionResults: Lasting<[usize, FindVersionResult][]> = [
        [2, update],
        [3, latest],
      ];
      for (const [column, found] of findVersionResults) {
        startCell();
        const filtered = findVersionResultLatestIsFiltered(found);
        const found2 = findVersionResultUnwrap(found);
        let x: usize;
        if (found2 !== null) {
          const version = found2.version;
          const buf = manifest.stringBuf;
          // A `latest` that is older than the installed version is not an update.
          if (column === 3 && version.order(currentVersion, buf, stringBuf) < 0) {
            const p = pinned(version.fmt(buf));
            printTintedTo(Destination.Stdout, c => `${c.d}${displayed(p)}${c.r}`);
          } else {
            const p = pinned(version.diffFmt(currentVersion, buf, stringBuf));
            printTo(Destination.Stdout, displayed(p));
          }
          x = count(formatted(f => version.fmt(buf).fmt(f)));
        } else {
          printTintedTo(Destination.Stdout, c => `${c.d}${current}${c.r}`);
          x = current.length;
        }
        let versionLen: usize = x;
        if (filtered) {
          printTintedTo(Destination.Stdout, c => ` ${c.blue}*${c.r}`);
          versionLen += " *".length;
        }
        endCell(column, versionLen);
      }
      if (outdated.showWorkspaceColumn) {
        startCell();
        const names = row.groupedWorkspaceNames;
        const workspaceName =
          names !== null ? names : stringSlice(multiArrayListItemsName(manager.lockfile.packages)[row.dep.workspacePkgId], stringBuf);
        const workspaceName2 = printed(workspaceName);
        printTo(Destination.Stdout, workspaceName2);
        endCell(4, printedWidth(workspaceName2));
      }
      const p = tableSymbolsVerticalEdge(symbols);
      printTo(Destination.Stdout, `${p}\n`);
    }
  }
  table.printBottomLineSeparator();
  if (outdated.hasFilteredVersions) {
    printTintedTo(
      Destination.Stdout,
      c =>
        `${c.d}${c.b}Note:${c.r} ${c.d}The ${c.r}${c.blue}*${c.r}${c.d} indicates that version isn't true latest due to minimum release age${c.r}\n`,
    );
  }
}

function outdatedCommandPrintOutdatedInfoTable_True(manager: PackageManager, outdated: Pinned<OutdatedTable>): void {
  const declared = outdated.declared;
  const cacheCtx = manifestDiskCacheCtx(manager);
  const minAgeMs = manager.options.minimumReleaseAgeMs;
  const needsExtended = minAgeMs !== null;
  const excludes = manager.options.minimumReleaseAgeExcludes;
  const columns = outdated.showWorkspaceColumn ? 5 : 4;
  const table = Table.init<true>(
    subarray(PRINT_OUTDATED_INFO_TABLE_TABLE, 0, columns),
    subarray(outdated.columnInsideLengths, 0, columns),
    "blue",
  );
  const symbols = true;
  const startCell = (): void => {
    const p = tableSymbolsVerticalEdge(symbols);
    printTo(Destination.Stdout, p);
    for (let i = 0; i < COLUMN_LEFT_PAD; i++) printTo(Destination.Stdout, " ");
  };
  const endCell = (column: usize, printedLength: usize): void => {
    const end = outdated.columnInsideLengths[column] + COLUMN_RIGHT_PAD;
    for (let i = printedLength; i < end; i++) printTo(Destination.Stdout, " ");
  };
  table.printTopLineSeparator_2();
  table.printColumnNames_2();
  const groups = PRINT_OUTDATED_INFO_TABLE_TABLE_2;
  for (const groupBehavior of groups) {
    for (const row of outdated.rows.all()) {
      const packageId = row.dep.packageId;
      const stringBuf = manager.lockfile.buffers.stringBytes.bytes();
      const dep = declared.dependency(row.dep);
      // An optional peer has both the `PEER` and `OPTIONAL` bits. Print it only once.
      let found: u8 | null = null;
      for (const group of groups) {
        if (behaviorIncludes(dep.behavior, group)) {
          found = group;
          break;
        }
      }
      const firstGroup = found;
      if (firstGroup !== groupBehavior) continue;
      const packageName = stringSlice(multiArrayListItemsName(manager.lockfile.packages)[packageId], stringBuf);
      const resolution = pinned(multiArrayListItemsResolution(manager.lockfile.packages)[packageId].copy());
      const scope = pinned(manager.options.scopeForPackageName(packageName).clone());
      const expired: Gc<Ref<boolean>> = new Ref<boolean>(false);
      const manifest = manager.manifests.byNameAllowExpired(cacheCtx, scope, packageName, new ToRef<boolean>(expired), needsExtended);
      if (manifest === null) continue;
      const latest = manifest.findLatest(minAgeMs, excludes);
      const update = declared.findUpdate(row.dep, manifest, minAgeMs, excludes);
      // `DeclaredDependencies` only has rows installed from npm.
      const currentVersion = resolution.npm().version;
      table.printLineSeparator_2();
      startCell();
      const behaviorStr = behaviorLabel(dep.behavior);
      const name = printed(packageName);
      let nameLen: usize = printedWidth(name) + behaviorStr.length;
      const depName = stringSlice(dep.name, declared.stringBytes());
      if (!isSame(depName, packageName)) {
        const alias = printed(depName);
        const p = ALIAS_SEPARATOR as string;
        printTintedTo(Destination.Stdout, c => `${alias}${c.d}${p}${c.r}`);
        nameLen += printedWidth(alias) + ALIAS_SEPARATOR.length;
      }
      printTintedTo(Destination.Stdout, c => `${name}${c.d}${behaviorStr}${c.r}`);
      endCell(0, nameLen);
      startCell();
      const current = formatted(f => currentVersion.fmt(stringBuf).fmt(f));
      printTo(Destination.Stdout, current);
      endCell(1, current.length);
      const findVersionResults: Lasting<[usize, FindVersionResult][]> = [
        [2, update],
        [3, latest],
      ];
      for (const [column, found] of findVersionResults) {
        startCell();
        const filtered = findVersionResultLatestIsFiltered(found);
        const found2 = findVersionResultUnwrap(found);
        let x: usize;
        if (found2 !== null) {
          const version = found2.version;
          const buf = manifest.stringBuf;
          // A `latest` that is older than the installed version is not an update.
          if (column === 3 && version.order(currentVersion, buf, stringBuf) < 0) {
            const p = pinned(version.fmt(buf));
            printTintedTo(Destination.Stdout, c => `${c.d}${displayed(p)}${c.r}`);
          } else {
            const p = pinned(version.diffFmt(currentVersion, buf, stringBuf));
            printTo(Destination.Stdout, displayed(p));
          }
          x = count(formatted(f => version.fmt(buf).fmt(f)));
        } else {
          printTintedTo(Destination.Stdout, c => `${c.d}${current}${c.r}`);
          x = current.length;
        }
        let versionLen: usize = x;
        if (filtered) {
          printTintedTo(Destination.Stdout, c => ` ${c.blue}*${c.r}`);
          versionLen += " *".length;
        }
        endCell(column, versionLen);
      }
      if (outdated.showWorkspaceColumn) {
        startCell();
        const names = row.groupedWorkspaceNames;
        const workspaceName =
          names !== null ? names : stringSlice(multiArrayListItemsName(manager.lockfile.packages)[row.dep.workspacePkgId], stringBuf);
        const workspaceName2 = printed(workspaceName);
        printTo(Destination.Stdout, workspaceName2);
        endCell(4, printedWidth(workspaceName2));
      }
      const p = tableSymbolsVerticalEdge(symbols);
      printTo(Destination.Stdout, `${p}\n`);
    }
  }
  table.printBottomLineSeparator_2();
  if (outdated.hasFilteredVersions) {
    printTintedTo(
      Destination.Stdout,
      c =>
        `${c.d}${c.b}Note:${c.r} ${c.d}The ${c.r}${c.blue}*${c.r}${c.d} indicates that version isn't true latest due to minimum release age${c.r}\n`,
    );
  }
}

const COLUMN_LEFT_PAD: usize = 1;

const COLUMN_RIGHT_PAD: usize = 1;
