"use on demand";
"use among threads";
import { Buf, stripPrefixBytes, stripSuffixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, isSomeAnd, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { saturatingSubU64 } from "../../../rust/integers.ts";
import type { Aim } from "../../../rust/pointers.ts";
import { filled, pinned, vecOf } from "../../../rust/vec.ts";
import { letters, u64 } from "dough";
import { Log, Source } from "../../ast/index.ts";
import { SEP } from "../../bun-alloc/index.ts";
import { BUN_DISABLE_SLOW_LIFECYCLE_SCRIPT_LOGGING } from "../../bun-core/env-var.ts";
import { PathSep, fmtDurationOneDecimal } from "../../bun-core/fmt.ts";
import { handleOom } from "../../bun-core/global.ts";
import { Destination, printTintedTo } from "../../bun-core/output.ts";
import { contains, immutableConcat, indexOf, split } from "../../bun-core/string/immutable.ts";
import {
  MAX_PATH_BYTES,
  Timespec,
  ZSTR_EMPTY,
  fdCwd,
  zBoxAsBytes,
  zBoxAsZstr,
  zBoxFromBytes,
  zStrFromSliceWithNul,
  zStrIsEmpty,
} from "../../bun-core/util.ts";
import { ArrayHashMap, AutoContext, type GetOrPutResult } from "../../collections/array-hash-map.ts";
import { EXEC_TABLE } from "../../common/tables.ts";
import { ownEql2, ownHash3 } from "../../common/traits.ts";
import type { EnvLoaderMap, Loader } from "../../dotenv/env-loader.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import {
  type Behavior,
  PreinstallState,
  architectureIsMatch,
  libcForDependency,
  libcIsMatch,
  operatingSystemIsMatch,
} from "../../install-types/resolver-hooks.ts";
import { linkConflictingBins } from "../bin.ts";
import { ErrorKind, ThrownInstallErrorError } from "../error.ts";
import { invalid_package_id, runCommandFindShell } from "../index.ts";
import { type InstallCtx, LifecycleScriptSubprocess } from "../lifecycle-script-runner.ts";
import type { Lockfile } from "../lockfile.ts";
import { type Package, multiArrayListItemsDependencies, multiArrayListItemsResolution } from "../lockfile/package.ts";
import type { List } from "../lockfile/package/scripts.ts";
import { configureEnvForScripts, ensureTempNodeGypScript, packageManagerEnv, sleepUntil } from "../package-manager.ts";
import {
  cachedGitFolderNamePrintAuto,
  cachedGithubFolderNamePrintAuto,
  cachedNpmPackageFolderName,
  cachedTarballFolderName,
  isFolderInCache,
  isPackageInCache,
} from "./package-manager-directories.ts";
import { LogLevel, doTrustDependenciesFromArgs, logLevelIsVerbose } from "./package-manager-options.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import { TAG_Git, TAG_Github, TAG_LocalTarball, TAG_Npm, TAG_RemoteTarball, TAG_Root } from "../resolution.ts";
import { flush } from "../../model/core/output.ts";
import { eventLoopHandleIterationNumber, eventLoopHandleTickOnce } from "../../model/event-loop/any-event-loop.ts";
import { ThrownParsersErrorError } from "../../parsers/error.ts";
import { parsedJsonParsePackageJson } from "../../parsers/json.ts";
import { EnvPath } from "../../paths/env-path.ts";
import { DELIMITER, ancestors, isAbsolute, withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { FileSystem } from "../../resolver/index.ts";
import { builderStringHash, stringSlice } from "../../semver/index.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { realpath } from "../../sys/index.ts";

export function ensurePreinstallStateListCapacity(self: PackageManager, count: usize): void {
  "use inline";
  if (self.preinstallState.length >= count) return;
  self.preinstallState.reserve(count - self.preinstallState.length);
  self.preinstallState.resize(self.preinstallState.capacity(), PreinstallState.Unknown);
}

/**
 * A separate `lockfile` parameter would only feed `lockfile.packages.len` into
 * `ensurePreinstallStateListCapacity`. Every caller passes
 * `this.lockfile` (or an alias of it), which would alias `&mut self`;
 * `this.lockfile` is read directly instead to keep
 * borrowck happy.
 */
export function setPreinstallState(self: PackageManager, packageId: u32, value: PreinstallState): void {
  const count = self.lockfile.packages.len;
  ensurePreinstallStateListCapacity(self, count);
  self.preinstallState.room[packageId] = value;
}

export function getPreinstallState(self: PackageManager, packageId: u32): PreinstallState {
  "use inline";
  if (packageId >= self.preinstallState.length) return PreinstallState.Unknown;
  return self.preinstallState.room[packageId];
}

const APPEND_PATH_WITHOUT_ANCESTOR_BINS_OUT: Bytes = kept(letters("/node_modules/.bin\u0000"));
const RESOLVE_BIN_DIRS_IN_PATH_OUT: Bytes = kept(letters("/node_modules/.bin\u0000"));
const SPAWN_PACKAGE_LIFECYCLE_SCRIPTS_OUT: Bytes = kept(letters("/node_modules/.bun/\u0000"));

/**
 * A separate `lockfile` parameter would always be `manager.lockfile` at every call
 * site; collapsed onto `this.lockfile` to avoid the
 * `&mut self` / `&this.lockfile` aliasing borrowck rejects.
 * `dependency` is the dependency `pkg` is being resolved for.
 */
export function determinePreinstallState(
  self: PackageManager,
  pkg: Pinned<Package<u64>>,
  dependency: Behavior,
  outNameAndVersionHash: Ref<u64 | null>,
  outPatchfileHash: Ref<u64 | null>,
): PreinstallState {
  const val = getPreinstallState(self, pkg.meta.id);
  if (val === PreinstallState.Unknown) {
    // Do not automatically start downloading packages which are disabled
    // i.e. don't download all of esbuild's versions or SWCs
    if (!architectureIsMatch(pkg.meta.arch, self.options.cpu) || !operatingSystemIsMatch(pkg.meta.os, self.options.os)) {
      setPreinstallState(self, pkg.meta.id, PreinstallState.Done);
      return PreinstallState.Done;
    }
    // This only applies to this dependency. The state isn't changed, so a regular
    // dependency on the package still installs it.
    if (!libcIsMatch(pkg.meta.libc, libcForDependency(self.options.libc, dependency))) return PreinstallState.Done;
    let patchHash: u64 | null;
    if (self.lockfile.patchedDependencies.len() === 0) {
      patchHash = null;
    } else {
      const nameAndVersion = pinned(new Buf());
      const formatter = new Formatter();
      pkg.resolution.fmt(self.lockfile.buffers.stringBytes.bytes(), PathSep.Posix).fmt(formatter);
      addAsUtf8(nameAndVersion, stringSlice(pkg.name, self.lockfile.buffers.stringBytes.bytes()));
      nameAndVersion.push(64);
      nameAndVersion.addText(formatter.text);
      const nameAndVersionHash = builderStringHash(nameAndVersion.bytes());
      const patchedDep = self.lockfile.patchedDependencies.get_2(nameAndVersionHash, ownHash3, ownEql2);
      if (patchedDep === null) {
        patchHash = null;
      } else {
        // `*out_name_and_version_hash` is set on every exit path after this point.
        if (patchedDep.patchfileHashIsNull) {
          outNameAndVersionHash.value = nameAndVersionHash;
          setPreinstallState(self, pkg.meta.id, PreinstallState.CalcPatchHash);
          return PreinstallState.CalcPatchHash;
        }
        outPatchfileHash.value = patchedDep.patchfileHash()!;
        outNameAndVersionHash.value = nameAndVersionHash;
        patchHash = patchedDep.patchfileHash()!;
      }
    }
    using buf = pinned(pathBufferPoolGet());
    let folderPath: Bytes;
    if (pkg.resolution.tag === TAG_Git) {
      folderPath = cachedGitFolderNamePrintAuto(self, buf.buf, pkg.resolution.git(), patchHash);
    } else if (pkg.resolution.tag === TAG_Github) {
      folderPath = cachedGithubFolderNamePrintAuto(self, buf.buf, pkg.resolution.github(), patchHash);
    } else if (pkg.resolution.tag === TAG_Npm) {
      const name = stringSlice(pkg.name, self.lockfile.buffers.stringBytes.bytes());
      folderPath = cachedNpmPackageFolderName(self, buf.buf, name, pkg.resolution.npm().version, patchHash);
    } else if (pkg.resolution.tag === TAG_LocalTarball || pkg.resolution.tag === TAG_RemoteTarball) {
      folderPath = cachedTarballFolderName(self, buf.buf, pkg.meta.integrity, pkg.resolution, patchHash);
    } else {
      folderPath = ZSTR_EMPTY;
    }
    if (zStrIsEmpty(folderPath)) {
      setPreinstallState(self, pkg.meta.id, PreinstallState.Extract);
      return PreinstallState.Extract;
    }
    const inCache = patchHash !== null ? isFolderInCache(self, folderPath) : isPackageInCache(self, folderPath, pkg.resolution.tag);
    if (inCache) {
      setPreinstallState(self, pkg.meta.id, PreinstallState.Done);
      return PreinstallState.Done;
    }
    // If the package is patched, then `folderPath` looks like:
    // is-even@1.0.0_patch_hash=abc8s6dedhsddfkahaldfjhlj
    //
    // If that's not in the cache, we need to put it there:
    // 1. extract the non-patched pkg in the cache
    // 2. copy non-patched pkg into temp dir
    // 3. apply patch to temp dir
    // 4. rename temp dir to `folderPath`
    // we need to extract non-patched pkg into the cache
    if (patchHash !== null) {
      const index = indexOf(folderPath, letters("_patch_hash="));
      if (index === null) unreachable();
      // Owned NUL-terminated copy.
      const nonPatchedPath = zBoxFromBytes(cut(folderPath, 0, index));
      if (isPackageInCache(self, zBoxAsZstr(nonPatchedPath), pkg.resolution.tag)) {
        setPreinstallState(self, pkg.meta.id, PreinstallState.ApplyPatch);
        // yay step 1 is already done for us
        return PreinstallState.ApplyPatch;
      }
    }
    setPreinstallState(self, pkg.meta.id, PreinstallState.Extract);
    return PreinstallState.Extract;
  }
  return val;
}

const APPEND_PATH_WITHOUT_ANCESTOR_BINS_Z: Bytes = zStrFromSliceWithNul(APPEND_PATH_WITHOUT_ANCESTOR_BINS_OUT);
const RESOLVE_BIN_DIRS_IN_PATH_Z: Bytes = zStrFromSliceWithNul(RESOLVE_BIN_DIRS_IN_PATH_OUT);
const SPAWN_PACKAGE_LIFECYCLE_SCRIPTS_Z: Bytes = zStrFromSliceWithNul(SPAWN_PACKAGE_LIFECYCLE_SCRIPTS_OUT);

export function hasNoMorePendingLifecycleScripts(self: PackageManager): boolean {
  "use inline";
  reportSlowLifecycleScripts(self);
  return self.pendingLifecycleScriptTasksAt[0] === 0;
}

export function tickLifecycleScripts(self: PackageManager): void {
  "use inline";
  eventLoopHandleTickOnce(self.eventLoop, self);
}

export function sleep(self: PackageManager): void {
  "use inline";
  reportSlowLifecycleScripts(self);
  sleepUntil(self, hasNoMorePendingLifecycleScripts);
}

export function reportSlowLifecycleScripts(self: PackageManager): void {
  const logLevel = self.options.logLevel;
  if (logLevel === LogLevel.Silent) return;
  if (BUN_DISABLE_SLOW_LIFECYCLE_SCRIPT_LOGGING.get() ?? false) return;
  const longestRunning = self.activeLifecycleScripts;
  if (longestRunning === null) return;
  if (self.cachedTickForSlowLifecycleScriptLogging === eventLoopHandleIterationNumber(self.eventLoop)) return;
  self.cachedTickForSlowLifecycleScriptLogging = eventLoopHandleIterationNumber(self.eventLoop);
  const currentTime = Timespec.nowAllowMockedTime().ns();
  const timeRunning = saturatingSubU64(currentTime, longestRunning.startedAt);
  const interval: u64 = logLevelIsVerbose(logLevel) ? NS_PER_S * 5n : NS_PER_S * 30n;
  if (timeRunning > interval && saturatingSubU64(currentTime, self.lastReportedSlowLifecycleScriptAt) > interval) {
    self.lastReportedSlowLifecycleScriptAt = currentTime;
    const packageName = longestRunning.packageName;
    const endsInS = packageName.length > 1 && endsWithText(packageName, "s");
    const p = endsInS ? "" : "s";
    const p2 = fmtDurationOneDecimal(timeRunning);
    printTintedTo(
      Destination.Stderr,
      c => `${c.yellow}warn${c.r}${c.d}:${c.r} ${asUtf8(packageName)}'${p} postinstall cost you ${displayed(p2)}\n`,
    );
    flush();
    flush();
  }
}

const NS_PER_S: u64 = 0x3b9aca00n;

export function loadRootLifecycleScripts(self: PackageManager, rootPackage: Pinned<Package<u64>>): void {
  const buf = self.lockfile.buffers.stringBytes.bytes();
  // need to clone because this is a copy before Lockfile.cleanWithLogger
  const name = stringSlice(rootPackage.name, buf);
  const topLevelDir = pinned(GenericPath.fromTopLevelDir());
  const addNodeGypRebuildScript = rootPackage.scripts.wantsDefaultNodeGyp(FileSystem.get().topLevelDir(), null);
  if (rootPackage.scripts.hasAny() || addNodeGypRebuildScript) {
    self.rootLifecycleScripts = rootPackage.scripts.createList(buf, topLevelDir.asSlice(), name, TAG_Root, addNodeGypRebuildScript);
  }
}

/**
 * Used to be called from multiple threads; now single-threaded
 * TODO: re-evaluate whether some variables still need to be atomic
 */
export function spawnPackageLifecycleScripts(
  packageManager: PackageManager,
  list: Pinned<List>,
  optional: boolean,
  foreground: boolean,
  installCtx: InstallCtx | null,
): true | ThrownInstallErrorError {
  const logLevel = packageManager.options.logLevel;
  if (!list.items.some(x => x !== null)) return true;
  const result = ensureTempNodeGypScript(packageManager);
  if (result instanceof ThrownInstallErrorError) return result;
  // `list` is moved into `spawnPackageScripts` below; copy
  // `cwd` out so the PATH builder can borrow it independently.
  const cwdOwned = pinned(Buf.of(zBoxAsBytes(list.cwd)));
  const cwd = cwdOwned.bytes();
  if (cwd.length + "/node_modules/.bin".length >= MAX_PATH_BYTES) {
    return new ThrownInstallErrorError({ kind: ErrorKind.Sys, value: SystemErrno.ENAMETOOLONG });
  }
  const configureEnv = configureEnvForScripts(packageManager);
  if (configureEnv instanceof ThrownInstallErrorError) return configureEnv;
  const scriptEnv = pinned(packageManagerEnv(packageManager).map.cloneWithAllocator());
  // `scriptEnv.put` below needs `&mut`; copy PATH out so the
  // shared borrow does not span it.
  const originalPath = pinned(Buf.of(scriptEnv.get(letters("PATH")) ?? NOTHING));
  const path = pinned(EnvPath.initCapacity(originalPath.length + 1 + 17 + cwd.length + 1));
  // An untrusted package can link a `node` or `sh` into a shared `.bin`, so that directory is
  // searched last.
  const envPath = pinned(EnvPath.initCapacity(originalPath.length));
  if (list.isDependency) appendPathWithoutAncestorBins(envPath, originalPath.bytes(), cwd);
  const conflictingBins = linkConflictingBins(packageManager.lockfile, list.binConflicts.all(), cwd, envPath.slice());
  if (conflictingBins instanceof ThrownInstallErrorError) return conflictingBins;
  let inheritedPath: Bytes | null = list.isDependency ? envPath.slice() : null;
  const storeEntry = SPAWN_PACKAGE_LIFECYCLE_SCRIPTS_Z;
  const iterator = pinned(ancestors(cwd));
  let count = 0;
  for (let dir = iterator.iteratorNext(); dir !== null; dir = iterator.iteratorNext()) {
    const i = count++;
    if (i > 0 && !contains(dir, storeEntry)) {
      const inherited = inheritedPath;
      inheritedPath = null;
      if (inherited !== null) path.append(inherited);
    }
    const self = pinned(GenericPath.fromParts([dir, letters("node_modules/.bin")]));
    path.append(self.asSlice());
  }
  if (inheritedPath !== null) path.append(inheritedPath);
  else if (!(inheritedPath === null && list.isDependency)) path.append(originalPath.bytes());
  scriptEnv.put(letters("PATH"), path.slice());
  const npmPackageEnv = putNpmPackageEnv(scriptEnv, cwd, list.packageName);
  if (npmPackageEnv instanceof ThrownInstallErrorError) return npmPackageEnv;
  // Ownership transfers to `LifecycleScriptSubprocess`, which
  // re-uses it across every `spawnNextScript` in the chain. Move the
  // owning `CStringList` by value so its `K=V\0` strings outlive
  // this stack frame (freed by the subprocess's `Drop`).
  const envp = scriptEnv.toEnvp();
  // `find_shell` includes the trailing NUL in its `'static` storage.
  const letters2 = packageManagerEnv(packageManager).get(letters("PATH"));
  const buf = letters2 !== null ? runCommandFindShell(letters2, cwd) : null;
  const shellBin = buf !== null ? zStrFromSliceWithNul(buf) : null;
  LifecycleScriptSubprocess.spawnPackageScripts(packageManager, list, envp, shellBin, optional, logLevel, foreground, installCtx);
  return true;
}

export function findTrustedDependenciesFromUpdateRequests(self: PackageManager): ArrayHashMap<u32, true> {
  // find all packages originating from --trust packages from cli
  const set = pinned(ArrayHashMap.default2<u32, true, AutoContext, typeof AutoContext>(AutoContext));
  if (doTrustDependenciesFromArgs(self.options.do_) && self.lockfile.packages.len > 0) {
    const rootId = self.rootPackageId.get(self.lockfile, self.workspaceNameHash);
    const rootDeps = multiArrayListItemsDependencies(self.lockfile.packages)[rootId];
    const from = rootDeps.off;
    const end = rootDeps.end();
    for (let depId = from; depId < end; depId++) {
      const rootDep = self.lockfile.buffers.dependencies.room[depId];
      for (const request of self.updateRequests) {
        if (request.matches(rootDep, self.lockfile.buffers.stringBytes.bytes())) {
          const packageId = self.lockfile.buffers.resolutions.room[depId];
          if (packageId === invalid_package_id) continue;
          addPackageToSet(set, self.lockfile, packageId);
          break;
        }
      }
    }
  }
  return set.moved();
}

/**
 * Sets the same `npm_package_*` variables as `bun run`, replacing the ones that a `bun run` above
 * this install set.
 */
function putNpmPackageEnv(scriptEnv: Pinned<EnvLoaderMap>, packageDir: Bytes, packageName: Bytes): true | ThrownInstallErrorError {
  scriptEnv.map.inner.retain((key, given) => !startsWithText(key, "npm_package_") && !startsWithText(key, "npm_lifecycle_"));
  const packageJsonPath = pinned(GenericPath.join([packageDir, letters("package.json")]));
  scriptEnv.put(letters("npm_package_json"), packageJsonPath.asSlice());
  scriptEnv.put(letters("npm_package_name"), packageName);
  const jsonBuf = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), packageJsonPath.asSlice()), ThrownSysErrorError);
  if (!!(jsonBuf instanceof ThrownSysErrorError)) return true;
  const jsonSrc = pinned(Source.initPathString(packageJsonPath.asSlice(), jsonBuf.bytes()));
  const log = Log.init();
  const packageJson = parsedJsonParsePackageJson(jsonSrc, log);
  if (!!(packageJson instanceof ThrownParsersErrorError)) return true;
  const own: [[Bytes, Bytes], [Bytes, Bytes]] = [
    [letters("npm_package_name"), letters("name")],
    [letters("npm_package_version"), letters("version")],
  ];
  for (const [variable, property] of [own[0], own[1]] as const) {
    const value = packageJson.root.get(property);
    if (value !== null) {
      const value2 = value.asUtf8StringLiteral();
      if (value2 !== null) scriptEnv.put(variable, value2);
    }
  }
  const config = packageJson.root.get(letters("config"));
  if (config === null) return true;
  config.tryForEachProperty((key, given, value) => {
    const value2 = value.asUtf8StringLiteral();
    if (value2 !== null && key.length !== 0 && value2.length !== 0) {
      scriptEnv.put(immutableConcat([letters("npm_package_config_"), key]), value2);
      return;
    }
  });
  return true;
}

/**
 * Rewrites the `node_modules/.bin` entries of `PATH` to their real paths. A script's `cwd` is a
 * real path too, so `appendPathWithoutAncestorBins` can then compare the two.
 */
export function resolveBinDirsInPath(env: Pinned<Loader>): void {
  const bin = RESOLVE_BIN_DIRS_IN_PATH_Z;
  // On Windows, an entry may be written with either `\` or `/`.
  const inherited = env.get(letters("PATH"));
  if (inherited === null) return;
  const realDir = pinned(pathBufferPoolGet());
  try {
    const path = pinned(new Buf(inherited.length));
    const iterator = split(inherited, EXEC_TABLE);
    let count = 0;
    for (let entry = iterator.iteratorNext(); entry !== null; entry = iterator.iteratorNext()) {
      const i = count++;
      if (i > 0) path.push(DELIMITER);
      const trimmed = withoutTrailingSep(entry);
      let found: Bytes | null = null;
      for (const item of [bin, letters("/node_modules/.bin")] as const) {
        const rest = stripSuffixBytes(trimmed, item);
        if (rest !== null) {
          found = rest;
          break;
        }
      }
      const dir = found;
      if (dir !== null && isAbsolute(dir)) {
        const result = caught(() => realpath(zBoxAsZstr(zBoxFromBytes(dir)), realDir.buf), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) {
          path.add(result);
          path.add(bin);
          continue;
        }
      }
      path.add(entry);
    }
    env.map.put(letters("PATH"), path.bytes());
    return;
  } finally {
    realDir.drop();
  }
}

/** Without the `node_modules/.bin` of `cwd` and its ancestors that a `bun run` above put in front. */
function appendPathWithoutAncestorBins(path: Pinned<EnvPath>, inherited: Bytes, cwd: Bytes): void {
  const bin = APPEND_PATH_WITHOUT_ANCESTOR_BINS_Z;
  const iterator = split(inherited, EXEC_TABLE);
  for (let entry = iterator.iteratorNext(); entry !== null; entry = iterator.iteratorNext()) {
    const dir = stripSuffixBytes(withoutTrailingSep(entry), bin);
    const isAncestorBin = dir !== null && isSomeAnd(stripPrefixBytes(cwd, dir), rest => !(rest.length > 0) || rest[0] === SEP);
    if (!isAncestorBin) path.append(entry);
  }
}

function addPackageToSet(set: Pinned<ArrayHashMap<u32, true>>, lockfile: Lockfile, packageId: u32): void {
  if (handleOom<Pinned<GetOrPutResult<u32, true, Aim<u32>, true>>>(set.getOrPutVecTrue(packageId)).foundExisting) return;
  const visited = pinned(vecOf(filled(lockfile.packages.len, false)));
  visited.room[packageId] = true;
  const stack = pinned(vecOf<u32>([packageId]));
  while (stack.length > 0) {
    const current = stack.pop();
    const rows = multiArrayListItemsDependencies(lockfile.packages)[current];
    const from = rows.off;
    const end = rows.end();
    for (let depId = from; depId < end; depId++) {
      const depPackageId = lockfile.buffers.resolutions.room[depId];
      if (depPackageId === invalid_package_id) continue;
      const old = visited.room[depPackageId];
      visited.room[depPackageId] = true;
      if (!old) stack.push(depPackageId);
      // `--trust` saves these packages by name in `trustedDependencies`. A package that a
      // name cannot trust is left out, so that this install runs the same scripts as later
      // installs. What it depends on is still visited.
      if (
        lockfile.canTrustByName(
          lockfile.str(lockfile.buffers.dependencies.room[depId].name),
          multiArrayListItemsResolution(lockfile.packages)[depPackageId],
        )
      )
        handleOom<Pinned<GetOrPutResult<u32, true, Aim<u32>, true>>>(set.getOrPutVecTrue(depPackageId));
    }
  }
}
