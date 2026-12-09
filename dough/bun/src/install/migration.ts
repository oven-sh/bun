"use on demand";
"use among threads";
import { Buf, oneByte, stripPrefixBytes, stripSuffixBytes, trimAscii } from "../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isText, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { i64OfFloat, saturatingSubU64 } from "../../rust/integers.ts";
import { boxed } from "../../rust/pointers.ts";
import { nanoseconds } from "../../rust/system.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { ch, i64, lastingOf, letters, u64 } from "dough";
import {
  type ArrayJSON,
  type EString,
  type JsonValue,
  JsonValueKind,
  type ObjectJSON,
  type PropertyJSON,
  jsonValueAsObject,
} from "../ast/e.ts";
import { DataKind, type Expr } from "../ast/expr.ts";
import { type Log, Source } from "../ast/index.ts";
import { storeRefAsPtr, storeRefGet2 } from "../ast/nodes.ts";
import { escapeControlCharsFmt_RedactedBStr, forTerminal } from "../bun-core/fmt.ts";
import { handleOom2, lockfileMigrationFromPackageLockInc } from "../bun-core/global.ts";
import { Destination, enableColorFor, printElapsed, printTintedTo, printTo } from "../bun-core/output.ts";
import { immutableLastIndexOfChar, split, withoutPrefixIfPossibleComptime } from "../bun-core/string/immutable.ts";
import { type Fd, zStrFromSliceWithNul } from "../bun-core/util.ts";
import { sortVecBy } from "../collections/index-sort.ts";
import { ThrownNameTooLong } from "../common/records.ts";
import { ownEql2, ownHash3 } from "../common/traits.ts";
import {
  ARCHITECTURE_ALL,
  BEHAVIOR_WORKSPACE,
  Dependency,
  DependencyVersion,
  DependencyVersionTag,
  type DependencyVersionValue,
  DependencyVersionValueKind,
  ExternalSlice,
  INVALID_PACKAGE_ID,
  LIBC_NONE,
  OPERATING_SYSTEM_ALL,
  behaviorIsOptional,
  behaviorIsPeer,
  behaviorIsWorkspace,
} from "../install-types/resolver-hooks.ts";
import { BStrAsDisplay } from "./behind.ts";
import { Bin } from "./bin.ts";
import {
  ErrorKind,
  type InstallErrorError,
  ThrownInstallErrorError,
  errorFromMigratePnpmLockfileError,
  errorFrom_413,
  errorName,
} from "./error.ts";
import {
  type LoadResult,
  LoadResultErr,
  LoadResultKind,
  LoadResultOk,
  LoadStep,
  type Lockfile,
  type LockfileFields,
  LockfileFormat,
  Migrated,
  type StringBuilder,
  ThrownLoadResultErr,
  joinTopLevelDir,
} from "./lockfile.ts";
import { SerializerLoadResult } from "./lockfile/bun.lockb.ts";
import { Package, appendPatchedDependencies, multiArrayListItemsMetaMut, multiArrayListItemsResolution } from "./lockfile/package.ts";
import { MissingWorkspaceKind, NamesArrayKind, WorkspaceMap } from "./lockfile/package/workspace-map.ts";
import { applyRootOverrides, migratePackages } from "./migration/npm-lock.ts";
import { Subcommand } from "./package-manager.ts";
import { enableFailEarly, logLevelIsSilent, logLevelIsVerbose } from "./package-manager/package-manager-options.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { GetJSONOptions, GetResultKind } from "./package-manager/workspace-package-jsoncache.ts";
import { MigratePnpmLockfileError, ThrownMigratePnpmLockfileError, migratePnpmLockfile as installPnpmMigratePnpmLockfile } from "./pnpm.ts";
import { ThrownSubtreeError } from "./records.ts";
import { TAG_Npm, TAG_Root } from "./resolution.ts";
import { migrateYarnLockfile } from "./yarn.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { Display } from "../model/core/fmt.ts";
import { errorWriter, flush } from "../model/core/output.ts";
import { initEmpty } from "../model/install/lockfile-real.ts";
import type { Instant } from "../model/std/time.ts";
import { ThrownParsersErrorError } from "../parsers/error.ts";
import { ParsedJson, propertyValueLoc } from "../parsers/json.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { SemverStringBuf, builderStringHash, stringSlice, stringSliced } from "../semver/index.ts";
import { Wildcard } from "../semver/semver-query.ts";
import { versionTypeParse } from "../semver/version.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { RDONLY } from "../sys/index.ts";

class I64AsDisplay extends Display {
  constructor(readonly it: Gc<Ref<i64>>) {
    super();
  }

  fmt(a: Formatter): true | null {
    a.pad(String(this.it.value));
    return true;
  }
}

/**
 * YAML and package.json strings are backed by the Store. The `'static` is the field's own
 * lifetime.
 */
export function asStr(expr: Expr): Bytes | null {
  "use inline";
  const data = expr.data;
  if (data.kind === DataKind.EString) {
    const s = data.value;
    if (storeRefAsPtr<Pinned<EString>>(s)!.isUtf8()) return storeRefAsPtr<Pinned<EString>>(s)!.data;
  }
  return null;
}

export function getStr(expr: Expr, key: Bytes): Bytes | null {
  const expr2 = expr.get(key);
  return expr2 !== null ? asStr(expr2) : null;
}

export function recordWorkspace(this_: Lockfile, name: Bytes, path: Bytes, version: Bytes | null): void {
  const nameHash = stringHash(name);
  const path2 = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(path);
  this_.workspacePaths.put(nameHash, path2, ownHash3, ownEql2);
  if (version !== null) {
    const version2 = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).append(version);
    const parsed = pinned(versionTypeParse(stringSliced(version2, this_.buffers.stringBytes.bytes())));
    if (parsed.valid && parsed.wildcard === Wildcard.None) this_.workspaceVersions.put(nameHash, parsed.version.min(), ownHash3, ownEql2);
  }
}

/** The root's edge to a workspace. */
export function pushWorkspaceDependency(this_: Lockfile, name: Bytes, path: Bytes): void {
  const nameHash = stringHash(name);
  const appendWithHash = new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool).appendWithHash(name, nameHash);
  const room = pinned(new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool));
  const value: DependencyVersionValue = { kind: DependencyVersionValueKind.Workspace, value: room.append(path) };
  const dep = pinned(new Dependency(nameHash, /* name */ appendWithHash, new DependencyVersion([0n], value), BEHAVIOR_WORKSPACE));
  this_.buffers.dependencies.push(dep);
}

/** Sorts the dependency rows appended since `off` and gives them to `pkg`. */
export function takeAppendedDependencies(this_: Lockfile, pkg: Pinned<Package<u64>>, off: usize): void {
  const buffers = this_.buffers;
  const bytes = buffers.stringBytes.bytes();
  const appended = pinned(buffers.dependencies.splitOff(off));
  sortVecBy(appended, (a, b) => Dependency.cmp(bytes, a, b));
  const off2 = off >>> 0;
  const len = appended.length;
  buffers.dependencies.add(appended.all());
  appended.length = 0;
  pkg.dependencies = ExternalSlice.new(off2, len);
  pkg.resolutions = ExternalSlice.new(off2, len);
}

export function parseManifestBin(this_: Lockfile, pkg: Pinned<Package<u64>>, manifest: Expr): void {
  const bin = manifest.get(letters("bin"));
  if (bin !== null) {
    pkg.bin = Bin.parseAppend(bin, pinned(new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool)), this_.buffers.externStrings);
  } else {
    const manifestLetters = manifest.get(letters("directories"));
    const bin2 = manifestLetters !== null ? manifestLetters.get(letters("bin")) : null;
    if (bin2 !== null) {
      pkg.bin = Bin.parseAppendFromDirectories(bin2, pinned(new SemverStringBuf(this_.buffers.stringBytes, this_.stringPool)));
    }
  }
}

export function detectAndLoadOtherLockfile(this_: Lockfile, dir: Fd, dirPath: Bytes, manager: PackageManager, log: Log): LoadResult {
  // check for npm-shrinkwrap.json, package-lock.json, yarn.lock, etc...
  // if it exists, do an in-memory migration
  const timer = nanoseconds(true);
  // npm itself prefers npm-shrinkwrap.json over package-lock.json. The two have the same format.
  const found = pinned(new Vec<[string, Bytes, Pinned<Buf>]>());
  const all: Lasting<[string, Bytes][]> = [
    ["npm-shrinkwrap.json", zStrFromSliceWithNul(letters("npm-shrinkwrap.json\u0000"))],
    ["package-lock.json", zStrFromSliceWithNul(letters("package-lock.json\u0000"))],
    ["yarn.lock", zStrFromSliceWithNul(letters("yarn.lock\u0000"))],
    ["pnpm-lock.yaml", zStrFromSliceWithNul(letters("pnpm-lock.yaml\u0000"))],
  ];
  for (const [name, nameZ] of all) {
    let result: Pinned<Buf> | ThrownSysErrorError;
    try {
      const openat = pinned(File.openat(dir, nameZ, RDONLY, 0));
      const f = (file: Pinned<File>): Pinned<Buf> => {
        try {
          return file.readToEnd();
        } finally {
          file.drop();
        }
      };
      result = f(openat);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    if (!!(result instanceof ThrownSysErrorError)) continue;
    const data = result;
    found.push([name, nameZ, data]);
  }
  const bytess = found.all();
  for (let i = 0; i < bytess.length; i++) {
    const [name, nameZ, data] = bytess[i];
    // The name of the lockfile to try if this one cannot be migrated.
    const at = i + 1;
    const next = at < found.length ? found.room[at][0] : null;
    let migrateResult: LoadResult | ThrownInstallErrorError;
    if (name === "yarn.lock") {
      migrateResult = migrateYarnLockfile(this_, manager, log, data.bytes());
    } else if (name === "pnpm-lock.yaml") {
      migrateResult = migratePnpmLockfile(this_, manager, log, data.bytes());
    } else {
      const path = pinned(GenericPath.resolve([dirPath, bytesNear(name)]));
      const path2 = caught((): Pinned<GenericPath<Pinned<HeapBackend>>> => path.checkLen(), ThrownNameTooLong);
      if (!!(path2 instanceof ThrownNameTooLong)) continue;
      migrateResult = migrateNpmLockfile(this_, manager, log, data.bytes(), path2.asSlice(), dir, name, next);
    }
    let ok: LoadResultOk | ThrownLoadResultErr;
    try {
      ok = finishMigration(migrateResult, this_, manager, log, timer, nameZ);
    } catch (e) {
      if (!(e instanceof ThrownLoadResultErr)) throw e;
      ok = e;
    }
    if (!(ok instanceof ThrownLoadResultErr)) return { kind: LoadResultKind.Ok, value: ok };
    const err = ok.error;
    // The install can continue without this lockfile, and errors left in `log` would fail it.
    printErrorsAndReset(manager, log);
    if (next === null) return { kind: LoadResultKind.Err, value: err };
    if (!logLevelIsSilent(manager.options.logLevel) && !reportedUnsupportedLockfileVersion(err)) {
      const p = errorName(err.value);
      printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} cannot migrate ${name} (${p}), trying ${next}\n`);
      flush();
    }
  }
  return { kind: LoadResultKind.NotFound };
}

function migratePnpmLockfile(this_: Lockfile, manager: PackageManager, log: Log, data: Bytes): LoadResult | ThrownInstallErrorError {
  const r = caught(() => installPnpmMigratePnpmLockfile(this_, manager, log, data), ThrownMigratePnpmLockfileError);
  if (!(r instanceof ThrownMigratePnpmLockfileError)) return r;
  if (r instanceof ThrownMigratePnpmLockfileError && r.error === MigratePnpmLockfileError.PnpmLockfileTooOld) {
    reportUnsupportedLockfileVersion(
      manager,
      "pnpm-lock.yaml",
      new BStrAsDisplay(lastingOf(1, pnpmLockfileVersion(data))),
      "pnpm install --lockfile-only",
      null,
    );
    log.reset();
    return new ThrownInstallErrorError({ kind: ErrorKind.UnexpectedLockfileVersion });
  }
  if (!(r instanceof ThrownMigratePnpmLockfileError)) unreachable();
  const e = r.error;
  printErrorsAndReset(manager, log);
  if (!logLevelIsSilent(manager.options.logLevel)) {
    if (e === MigratePnpmLockfileError.NonExistentWorkspaceDependency) {
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} Workspace link dependencies to non-existent folders aren't supported yet in pnpm-lock.yaml migration. Please follow along at ${c.magenta}https://github.com/oven-sh/bun/issues/23026${c.r}\n`,
      );
      flush();
    } else if (e === MigratePnpmLockfileError.YamlParseError) {
      printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} Failed to parse pnpm-lock.yaml.\n`);
      flush();
    }
  }
  return new ThrownInstallErrorError(errorFromMigratePnpmLockfileError(e));
}

function migratingError(err: InstallErrorError, lockfileName: Bytes): LoadResultErr {
  return new LoadResultErr(LoadStep.Migrating, /* value */ err, /* lockfilePath */ lockfileName, LockfileFormat.Text);
}

function finishMigration(
  migrateResult: LoadResult | ThrownInstallErrorError,
  lockfile: Lockfile,
  manager: PackageManager,
  log: Log,
  timer: Instant,
  lockfileName: Bytes,
): LoadResultOk {
  if (!(!(migrateResult instanceof ThrownInstallErrorError) && migrateResult.kind === LoadResultKind.Ok)) {
    if (!(migrateResult instanceof ThrownInstallErrorError) && migrateResult.kind === LoadResultKind.Err) {
      const err = migrateResult.value;
      throw new ThrownLoadResultErr(err);
    }
    if (!(migrateResult instanceof ThrownInstallErrorError) && migrateResult.kind === LoadResultKind.NotFound) unreachable();
    if (!(migrateResult instanceof ThrownInstallErrorError)) unreachable();
    const err = migrateResult.error;
    throw new ThrownLoadResultErr(migratingError(err, lockfileName));
  }
  const ok = migrateResult.value;
  // Other lockfiles have no `trustedDependencies`, and `bun pm migrate` saves this one as-is.
  const result = lockfile.readTrustedDependenciesFromManifests(manager.workspacePackageJsonCache, log);
  if (result instanceof ThrownInstallErrorError) {
    const err = result.error;
    throw new ThrownLoadResultErr(migratingError(err, lockfileName));
  }
  // The root's `patchedDependencies` aren't recorded either. Its package.json was read just
  // above.
  const path = joinTopLevelDir([letters("package.json")]);
  if (path !== null) {
    const root = manager.workspacePackageJsonCache.getWithPath(log, path.asSlice(), GetJSONOptions.default());
    if (root.kind === GetResultKind.Entry) {
      const root2 = root.value;
      appendPatchedDependencies(lockfile, root2.root);
      handleOom2(true);
    }
  }
  reportMigrated(manager, log, timer, lockfileName);
  return ok;
}

function printErrorsAndReset(manager: PackageManager, log: Log): void {
  if (!logLevelIsSilent(manager.options.logLevel) && log.hasErrors()) {
    log.print(errorWriter());
    flush();
  }
  log.reset();
}

/** `overrides` / `resolutions` of the root package.json, parsed the way an install does. */
export function parseRootOverrides(
  this_: Lockfile,
  manager: PackageManager,
  log: Log,
  source: Pinned<Source>,
  json: Expr,
  workspaceNames: Pinned<WorkspaceMap>,
): true | ThrownInstallErrorError {
  if (json.asProperty(letters("overrides")) === null && json.asProperty(letters("resolutions")) === null) return true;
  const rootPackage = pinned(
    new Package<u64>(
      this_.packages.name.room[0],
      this_.packages.nameHash.room[0],
      this_.packages.resolution.room[0].copy(),
      this_.packages.dependencies.room[0],
      this_.packages.resolutions.room[0],
      this_.packages.meta.room[0].copy(),
      this_.packages.bin.room[0],
      this_.packages.scripts.room[0],
    ).copy(),
  );
  const [builder, lf]: [Pinned<StringBuilder>, LockfileFields] = this_.stringBuilderSplit();
  return lf.overrides.parseAppend(manager, lf.dependencies.all(), rootPackage, log, source, workspaceNames, json, builder);
}

/** True when the migrator already printed the version warn/error + upgrade note, so lockfile-load reporters must stay quiet. */
export function reportedUnsupportedLockfileVersion(err: LoadResultErr): boolean {
  "use inline";
  return err.step === LoadStep.Migrating && err.value.kind === ErrorKind.UnexpectedLockfileVersion;
}

function fallsBackToPackageJson(manager: PackageManager): boolean {
  const subcommand = manager.subcommand;
  let holds: boolean;
  switch (subcommand) {
    case Subcommand.Install:
    case Subcommand.Update:
    case Subcommand.Add:
    case Subcommand.Remove:
    case Subcommand.Link:
    case Subcommand.Unlink:
      holds = true;
      break;
    default:
      holds = false;
  }
  return holds && !enableFailEarly(manager.options.enable);
}

function reportUnsupportedLockfileVersion(
  manager: PackageManager,
  lockfileName: string,
  version: Display,
  upgradeCommand: string,
  next: string | null,
): void {
  if (logLevelIsSilent(manager.options.logLevel)) return;
  flush();
  if (next !== null) {
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.yellow}warn${c.r}${c.d}:${c.r} cannot migrate ${lockfileName}: unsupported lockfileVersion ${displayed(version)}, trying ${next}\n`,
    );
    flush();
    flush();
    return;
  }
  if (fallsBackToPackageJson(manager)) {
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.yellow}warn${c.r}${c.d}:${c.r} cannot migrate ${lockfileName}: unsupported lockfileVersion ${displayed(version)}, resolving from package.json\n`,
    );
    flush();
  } else if (enableColorFor(Destination.Stderr)) {
    printTo(
      Destination.Stderr,
      `\u001b[0m\u001b[31merror\u001b[0m\u001b[2m:\u001b[0m cannot migrate ${lockfileName}: unsupported lockfileVersion ${displayed(version)}\n`,
    );
  } else {
    printTo(Destination.Stderr, `error: cannot migrate ${lockfileName}: unsupported lockfileVersion ${displayed(version)}\n`);
  }
  printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} ${upgradeCommand}\n`);
  flush();
}

function pnpmLockfileVersion(data: Bytes): Bytes {
  const iterator = split(data, letters("\n"));
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const rest = withoutPrefixIfPossibleComptime(line, letters("lockfileVersion:"));
    if (rest === null) continue;
    let version = trimAscii(rest);
    const all = "'\"";
    for (let i = 0; i < 2; i++) {
      const quote = all.charCodeAt(i);
      version = stripPrefixBytes(version, oneByte(quote)) ?? version;
      version = stripSuffixBytes(version, oneByte(quote)) ?? version;
    }
    return version;
  }
  return letters("< 7");
}

function reportMigrated(manager: PackageManager, log: Log, timer: Instant, lockfileName: Bytes): void {
  if (logLevelIsSilent(manager.options.logLevel)) {
    log.reset();
    return;
  }
  if (log.warnings > 0 && !log.hasErrors()) {
    flush();
    log.print(errorWriter());
    log.reset();
  }
  printElapsed(new Wide(saturatingSubU64(nanoseconds(true), timer), 0n).number() / 1000000);
  printTintedTo(Destination.Stderr, c => ` ${c.d}migrated lockfile from ${c.r}${c.green}${asUtf8(lockfileName)}${c.r}\n`);
  flush();
}

function migrateNpmLockfile(
  this_: Lockfile,
  manager: PackageManager,
  log: Log,
  data: Bytes,
  absPath: Bytes,
  dir: Fd,
  lockfileName: string,
  next: string | null,
): LoadResult | ThrownInstallErrorError {
  initEmpty(this_);
  const jsonSrc = pinned(Source.initPathString(absPath, data));
  const parsedJson = ParsedJson.parseJson(jsonSrc, log);
  if (parsedJson instanceof ThrownParsersErrorError) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
  const json = parsedJson.root;
  const jsonData = json.data;
  if (jsonData.kind !== DataKind.EObjectJSON) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
  const rootObj = jsonData.value;
  const rootObj2 = storeRefGet2(rootObj);
  const letters2 = rootObj2.get(letters("lockfileVersion"));
  done: {
    if (letters2 !== null && letters2.kind === JsonValueKind.Number) {
      const n = letters2.value;
      if (n >= 2 && n <= 4) break done;
    }
    if (letters2 !== null && letters2.kind === JsonValueKind.Number) {
      reportUnsupportedLockfileVersion(
        manager,
        lockfileName,
        new I64AsDisplay(boxed(i64OfFloat(letters2.value))),
        "npm install --package-lock-only --lockfile-version=3",
        next,
      );
      return new ThrownInstallErrorError({ kind: ErrorKind.UnexpectedLockfileVersion });
    }
    return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
  }
  lockfileMigrationFromPackageLockInc();
  const jsonValue = rootObj2.get(letters("packages"));
  const objectJSON = jsonValue !== null ? jsonValueAsObject(jsonValue) : null;
  const packagesProperties: Lasting<PropertyJSON[]> = objectJSON !== null ? objectJSON.properties() : [];
  // first key must be the "", self reference
  const rootPackage =
    packagesProperties.length > 0 && packagesProperties[0].key.length === 0 ? jsonValueAsObject(packagesProperties[0].value) : null;
  if (rootPackage === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
  const wkspRow = rootPackage.properties().find(item => isText(item.key, "workspaces")) ?? null;
  let workspaceMap: Pinned<WorkspaceMap> | null;
  if (wkspRow !== null) {
    const workspaces = pinned(WorkspaceMap.init());
    const wkspLoc = propertyValueLoc(cowDeref_U8s(jsonSrc.contents), wkspRow.keyLoc) ?? wkspRow.keyLoc;
    const x = wkspRow.value;
    let jsonArrayValue: JsonValue;
    let jsonArrayLoc: i32;
    if (x.kind === JsonValueKind.Array) {
      jsonArrayValue = wkspRow.value;
      jsonArrayLoc = wkspLoc;
    } else if (x.kind === JsonValueKind.Object) {
      const obj = x.value;
      const obj2 = storeRefGet2(obj);
      const packagesRow = obj2.properties().find(item => isText(item.key, "packages")) ?? null;
      if (packagesRow !== null) {
        if (packagesRow.value.kind !== JsonValueKind.Array) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
        const loc = propertyValueLoc(cowDeref_U8s(jsonSrc.contents), packagesRow.keyLoc) ?? packagesRow.keyLoc;
        jsonArrayValue = packagesRow.value;
        jsonArrayLoc = loc;
      } else {
        return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
      }
    } else {
      return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
    }
    if (jsonArrayValue.kind !== JsonValueKind.Array) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidNPMLockfile });
    const jsonArray = jsonArrayValue.value;
    // due to package paths and resolved properties for links and workspaces always having
    // forward slashes, we depend on `processWorkspaceNamesArray` to always return workspace
    // paths with forward slashes on windows
    const processNamesArray = workspaces.processNamesArray(
      manager.workspacePackageJsonCache,
      log,
      { kind: NamesArrayKind.Immutable, first: storeRefGet2<ArrayJSON>(jsonArray), second: jsonArrayLoc },
      jsonSrc,
      wkspLoc,
      { kind: MissingWorkspaceKind.Skip },
    );
    if (processNamesArray instanceof ThrownInstallErrorError) return processNamesArray;
    workspaceMap = workspaces;
  } else {
    workspaceMap = null;
  }
  if (workspaceMap !== null) {
    const all = workspaceMap.keys();
    const values = workspaceMap.values();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const path = all[i];
      const workspace = values[i];
      const version = workspace.version;
      recordWorkspace(this_, workspace.name, path, version);
    }
  }
  const packages = migratePackages(this_, manager, log, jsonSrc, packagesProperties, workspaceMap, lockfileName);
  if (packages instanceof ThrownInstallErrorError) return packages;
  clearNonRegistryPlatformConstraints(this_);
  const rootOverrides = applyRootOverrides(this_, manager, log, dir, workspaceMap, absPath);
  if (rootOverrides instanceof ThrownInstallErrorError) return rootOverrides;
  this_.tagWorkspaceLinks(manager.options.linkWorkspacePackages);
  try {
    this_.resolve(log);
  } catch (e) {
    if (!(e instanceof ThrownSubtreeError)) throw e;
    return new ThrownInstallErrorError(errorFrom_413());
  }
  return { kind: LoadResultKind.Ok, value: new LoadResultOk(Migrated.Npm, SerializerLoadResult.default(), LockfileFormat.Binary) };
}

/**
 * Warns about the dependencies that the install is going to resolve to a version that the migrated
 * lockfile doesn't specify: the ones in `dropped`, and the ones that aren't bound to anything.
 */
export function warnUnlockedDependencies(
  lockfile: Lockfile,
  manager: PackageManager,
  lockfileName: string,
  dropped: Lasting<Pinned<Dependency>[]>,
): void {
  if (!logLevelIsVerbose(manager.options.logLevel)) return;
  const buf = lockfile.buffers.stringBytes.bytes();
  // Peers and optional dependencies are not always locked, and a workspace is no entry.
  const all = lockfile.buffers.dependencies.all();
  const lockfileAll = lockfile.buffers.resolutions.all();
  const count = Math.min(all.length, lockfileAll.length);
  for (const dep of dropped) {
    if (!(
      !behaviorIsPeer(dep.behavior) &&
      !behaviorIsOptional(dep.behavior) &&
      !behaviorIsWorkspace(dep.behavior) &&
      dep.version.tag() !== DependencyVersionTag.Workspace &&
      lockfile.workspacePaths.get_2(dep.nameHash, ownHash3, ownEql2) === null
    ))
      continue;
    const p = forTerminal(stringSlice(dep.name, buf));
    const p2 = forTerminal(stringSlice(dep.version.literal, buf));
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.yellow}warn${c.r}${c.d}:${c.r} ${lockfileName} missing "${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}@${formatted(f => escapeControlCharsFmt_RedactedBStr(p2, f))}", resolving it\n`,
    );
    flush();
  }
  for (let i = 0; i < count; i++) {
    const dep = all[i];
    const resolution = lockfileAll[i];
    if (resolution !== INVALID_PACKAGE_ID) continue;
    if (!(
      !behaviorIsPeer(dep.behavior) &&
      !behaviorIsOptional(dep.behavior) &&
      !behaviorIsWorkspace(dep.behavior) &&
      dep.version.tag() !== DependencyVersionTag.Workspace &&
      lockfile.workspacePaths.get_2(dep.nameHash, ownHash3, ownEql2) === null
    ))
      continue;
    const p = forTerminal(stringSlice(dep.name, buf));
    const p2 = forTerminal(stringSlice(dep.version.literal, buf));
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.yellow}warn${c.r}${c.d}:${c.r} ${lockfileName} missing "${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}@${formatted(f => escapeControlCharsFmt_RedactedBStr(p2, f))}", resolving it\n`,
    );
    flush();
  }
}

/**
 * A fresh resolve only records `os`/`cpu`/`libc` for the root and npm registry
 * packages (`Package.fromNpm`); folder, tarball, git, and workspace packages
 * install unconditionally, so a migrated lockfile must not constrain them.
 */
export function clearNonRegistryPlatformConstraints(lockfile: Lockfile): void {
  const end = lockfile.packages.len;
  for (let i = 0; i < end; i++) {
    const tag = multiArrayListItemsResolution(lockfile.packages)[i].tag;
    if (!(tag === TAG_Root || tag === TAG_Npm)) {
      const meta = multiArrayListItemsMetaMut(lockfile.packages)[i];
      meta.arch = ARCHITECTURE_ALL;
      meta.os = OPERATING_SYSTEM_ALL;
      meta.libc = LIBC_NONE;
    }
  }
}

export function pkgFlagIsTrue(pkg: ObjectJSON, key: Bytes): boolean {
  const jsonValue = pkg.get(key);
  if (jsonValue !== null && jsonValue.kind === JsonValueKind.Boolean && jsonValue.value) return true;
  return false;
}

/** npm's `name-from-folder`: the basename, keeping an `@scope` parent component. */
export function packageNameFromPath(pkgPath: Bytes): Bytes {
  const slash = immutableLastIndexOfChar(pkgPath, ch("/"));
  if (slash === null) return pkgPath;
  const parent = cut(pkgPath, 0, slash);
  const lastIndex = immutableLastIndexOfChar(parent, ch("/"));
  const parentStart = lastIndex !== null ? lastIndex + 1 : 0;
  if (startsWithText(cut(parent, parentStart), "@")) return cut(pkgPath, parentStart);
  return cut(pkgPath, slash + 1);
}

export function stringHash(s: Bytes): u64 {
  return builderStringHash(s);
}
