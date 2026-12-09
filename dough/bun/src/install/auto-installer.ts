"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { caught, orNull, unreachable } from "../../rust/core.ts";
import { formatted } from "../../rust/formatting.ts";
import { only, pinned } from "../../rust/vec.ts";
import { Ordered, isWithThreads, u64, waitWhile, wakeUp } from "dough";
import { LOC_EMPTY, type Log, type Source } from "../ast/index.ts";
import { ErrorTag, ThrownErrorError } from "../bun-core/error.ts";
import { PathSep, escapeControlCharsFmt, escapeControlCharsFmt_BStr, forTerminal, redactedFmt } from "../bun-core/fmt.ts";
import { ThrownNameTooLong } from "../common/records.ts";
import { ownEql2, ownHash3 } from "../common/traits.ts";
import type { Loader } from "../dotenv/env-loader.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { InitOpts } from "../http/httpthread.ts";
import {
  AutoInstaller,
  type Behavior,
  type Dependency,
  type DependencyVersion,
  type DependencyVersionTag,
  DependencyVersionValueKind,
  type EnqueueResult,
  EnqueueResultKind,
  ExternalSlice,
  PreinstallState,
  Resolution,
  ResolutionTag,
  URIKind,
} from "../install-types/resolver-hooks.ts";
import { dependencyVersionTagInfer, isLinkPath, parse, parseWithTag } from "./dependency.ts";
import { ErrorKind as InstallErrorErrorKind, ThrownInstallErrorError, errorFromInstallErrorError, errorName } from "./error.ts";
import { linkedWorkspacePathIn } from "./lockfile.ts";
import { Package } from "./lockfile/package.ts";
import { initWithRuntime, logMut } from "./package-manager.ts";
import { CommandLineArguments } from "./package-manager/command-line-arguments.ts";
import {
  ThrownDirectoryError,
  exitOrLog,
  globalLinkDirPath,
  pathForResolution,
  tryGetCacheDirectory,
  tryGlobalLinkDir,
} from "./package-manager/package-manager-directories.ts";
import { DependencyToEnqueueKind, downloadMissingPackage, enqueueDependencyToRoot } from "./package-manager/package-manager-enqueue.ts";
import { getPreinstallState } from "./package-manager/package-manager-lifecycle.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import {
  type ResolutionFormatterU64,
  ResolutionType,
  TAG_Folder,
  TAG_Git,
  TAG_Github,
  TAG_LocalTarball,
  TAG_Npm,
  TAG_RemoteTarball,
  TAG_Root,
  TAG_SingleFileModule,
  TAG_Symlink,
  TAG_Uninitialized,
  TAG_Workspace,
  type Tag,
} from "./resolution.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { init } from "../model/http/http-thread.ts";
import { waitHere } from "../model/threading/futex.ts";
import type { BunInstall } from "../options-types/schema.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { fromPortable } from "../paths/portable.ts";
import { ErrorKind as ResolverErrorErrorKind, type ResolverErrorError, ThrownResolverErrorError } from "../resolver/error.ts";
import { type SemverStringString, SlicedString, builderStringHash, stringInit, stringSlice } from "../semver/index.ts";

export class PackageManagerAsAutoInstaller extends AutoInstaller {
  constructor(readonly it: PackageManager) {
    super();
  }

  lockfilePackageDependencies(a: u32): ExternalSlice<Pinned<Dependency>> {
    return packageManagerLockfilePackageDependencies(this.it, a);
  }

  lockfilePackageResolutions(a: u32): ExternalSlice<u32> {
    return packageManagerLockfilePackageResolutions(this.it, a);
  }

  lockfilePackageResolution(a: u32): Pinned<Resolution> {
    return packageManagerLockfilePackageResolution(this.it, a);
  }

  lockfileDependenciesBuf(): Lasting<Pinned<Dependency>[]> {
    return packageManagerLockfileDependenciesBuf(this.it);
  }

  lockfileResolutionsBuf(): Lasting<u32[]> {
    return packageManagerLockfileResolutionsBuf(this.it);
  }

  lockfileStringBytes(): Bytes {
    return packageManagerLockfileStringBytes(this.it);
  }

  lockfileResolve(a: Bytes, b: DependencyVersion, c: Bytes): u32 | null {
    return packageManagerLockfileResolve(this.it, a, b, c);
  }

  projectFolder(a: Bytes, b: DependencyVersion, c: Bytes, d: Bytes | null): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
    return packageManagerProjectFolder(this.it, a, b, c, d);
  }

  pathForResolution(a: u32, b: Pinned<Resolution>): Pinned<GenericPath<Pinned<HeapBackend>>> {
    return packageManagerPathForResolution(this.it, a, b);
  }

  getPreinstallState(a: u32): PreinstallState {
    return packageManagerGetPreinstallState(this.it, a);
  }

  enqueueDependencyToRoot(a: Bytes, b: DependencyVersion, c: Bytes, d: Bytes | null, e: u8): EnqueueResult {
    return packageManagerEnqueueDependencyToRoot(this.it, a, b, c, d, e);
  }

  parseDependency(a: [u64], b: u64 | null, c: Bytes, d: SlicedString, e: Log | null): DependencyVersion | null {
    return packageManagerParseDependency(this.it, a, b, c, d, e);
  }

  parseDependencyWithTag(a: [u64], b: u64, c: Bytes, d: DependencyVersionTag, e: SlicedString, f: Log | null): DependencyVersion | null {
    return packageManagerParseDependencyWithTag(this.it, a, b, c, d, e, f);
  }

  inferDependencyTag(a: Bytes): DependencyVersionTag {
    return packageManagerInferDependencyTag(this.it, a);
  }
}

function tagToHooks(t: Tag): ResolutionTag {
  switch (t) {
    // `resolution::Tag` is a `#[repr(transparent)]` u8 newtype
    // (non-exhaustive; lockfile bytes may carry any
    // value). `hooks::ResolutionTag` is a closed `#[repr(u8)] enum`. A blind
    // transmute would produce an invalid enum discriminant (UB) for any byte
    // outside the named set, so map explicitly and saturate unknowns to
    // `Uninitialized` (debug-asserted).
    case TAG_Uninitialized:
      return ResolutionTag.Uninitialized;
    case TAG_Root:
      return ResolutionTag.Root;
    case TAG_Npm:
      return ResolutionTag.Npm;
    case TAG_Folder:
      return ResolutionTag.Folder;
    case TAG_LocalTarball:
      return ResolutionTag.LocalTarball;
    case TAG_Github:
      return ResolutionTag.Github;
    case TAG_Git:
      return ResolutionTag.Git;
    case TAG_Symlink:
      return ResolutionTag.Symlink;
    case TAG_Workspace:
      return ResolutionTag.Workspace;
    case TAG_RemoteTarball:
      return ResolutionTag.RemoteTarball;
    case TAG_SingleFileModule:
      return ResolutionTag.SingleFileModule;
  }
  return ResolutionTag.Uninitialized;
}

function resolutionToHooks(r: Pinned<ResolutionType<u64>>): Pinned<Resolution> {
  "use inline";
  // `resolution::Value<u64>` is a type alias for `hooks::ResolutionValue<u64>`,
  // so `value` copies as the SAME nominal type. `hooks::Resolution` is
  // in-memory only (never byte-serialized), so trailing union bytes carrying
  // over from the install-side zero-init contract is fine.
  return new Resolution(tagToHooks(r.tag), r.value.copy());
}

function resolutionFromHooks(r: Pinned<Resolution>): ResolutionType<u64> {
  "use inline";
  // Every `hooks::ResolutionTag` discriminant is a valid `Tag(u8)` (the
  // closed enum is a strict subset of the open newtype), so this
  // direction needs no checked match.
  // `resolution::Value<u64>` is a type alias for
  // `hooks::ResolutionValue<u64>` — same nominal type, plain `Copy`.
  return new ResolutionType<u64>(r.tag, r.value.copy());
}

/** Bumped by every `Inbox.wake` of the auto-install manager. */
const WAKES: Lasting<u32[]> = only<u32>(0);

/** Threads blocked on `WAKES` (Workers share the manager). At zero a wake skips the syscall. */
const PARKED: Lasting<u32[]> = only<u32>(0);

/** Blocks the thread. Uses SeqCst because each side writes its own word and then reads the other's. */
export class Parked implements Value {
  unused: u8 = 0;

  static new(): Parked {
    "use inline";
    const old = Ordered.add(PARKED, 0, 1);
    return new Parked();
  }

  /**
   * Read this before draining. A task that finishes after the read then makes `Parked.wait`
   * return immediately.
   */
  wakes(this: Pinned<Parked>): u32 {
    return Ordered.load(WAKES, 0);
  }

  wait(this: Pinned<Parked>, wakes: u32): void {
    "use inline";
    if (isWithThreads()) waitWhile(WAKES, 0, wakes, -1n);
    else waitHere(WAKES, wakes);
  }

  drop(this: Pinned<Parked>): void {
    const old = Ordered.sub(PARKED, 0, 1);
  }

  [Symbol.dispose](this: Pinned<Parked>): void {
    "use inline";
    this.drop();
  }
}

export function parkedWakeAll(): void {
  "use alone";
  const old = Ordered.add(WAKES, 0, 1);
  if (Ordered.load(PARKED, 0) > 0) {
    if (isWithThreads()) wakeUp(WAKES, 0, Math.min(0xffffffff, 0x7fffffff));
  }
}

function packageManagerLockfilePackageDependencies(self: PackageManager, id: u32): ExternalSlice<Pinned<Dependency>> {
  "use alone";
  const s = pinned(
    new Package<u64>(
      self.lockfile.packages.name.room[id],
      self.lockfile.packages.nameHash.room[id],
      self.lockfile.packages.resolution.room[id].copy(),
      self.lockfile.packages.dependencies.room[id],
      self.lockfile.packages.resolutions.room[id],
      self.lockfile.packages.meta.room[id].copy(),
      self.lockfile.packages.bin.room[id],
      self.lockfile.packages.scripts.room[id],
    ),
  ).dependencies;
  // `lockfile::DependencySlice` and `hooks::DependencySlice` are both
  // `ExternalSlice<Dependency>` (same `Dependency` after MOVE_DOWN), so
  // this is a no-op; spelled via `new` for nominal-type clarity.
  return ExternalSlice.new(s.off, s.len);
}

function packageManagerLockfilePackageResolutions(self: PackageManager, id: u32): ExternalSlice<u32> {
  "use alone";
  const s = pinned(
    new Package<u64>(
      self.lockfile.packages.name.room[id],
      self.lockfile.packages.nameHash.room[id],
      self.lockfile.packages.resolution.room[id].copy(),
      self.lockfile.packages.dependencies.room[id],
      self.lockfile.packages.resolutions.room[id],
      self.lockfile.packages.meta.room[id].copy(),
      self.lockfile.packages.bin.room[id],
      self.lockfile.packages.scripts.room[id],
    ),
  ).resolutions;
  return ExternalSlice.new(s.off, s.len);
}

function packageManagerLockfilePackageResolution(self: PackageManager, id: u32): Pinned<Resolution> {
  "use alone";
  return resolutionToHooks(
    pinned(
      new Package<u64>(
        self.lockfile.packages.name.room[id],
        self.lockfile.packages.nameHash.room[id],
        self.lockfile.packages.resolution.room[id].copy(),
        self.lockfile.packages.dependencies.room[id],
        self.lockfile.packages.resolutions.room[id],
        self.lockfile.packages.meta.room[id].copy(),
        self.lockfile.packages.bin.room[id],
        self.lockfile.packages.scripts.room[id],
      ),
    ).resolution,
  );
}

function packageManagerLockfileDependenciesBuf(self: PackageManager): Lasting<Pinned<Dependency>[]> {
  "use alone";
  // `dependency::Dependency` IS `hooks::Dependency` (re-export).
  return self.lockfile.buffers.dependencies.all();
}

function packageManagerLockfileResolutionsBuf(self: PackageManager): Lasting<u32[]> {
  "use alone";
  return self.lockfile.buffers.resolutions.all();
}

function packageManagerLockfileStringBytes(self: PackageManager): Bytes {
  "use alone";
  return self.lockfile.buffers.stringBytes.bytes();
}

function packageManagerLockfileResolve(self: PackageManager, name: Bytes, version: DependencyVersion, versionBuf: Bytes): u32 | null {
  "use alone";
  return self.lockfile.resolvePackageFromNameAndVersion(name, version, versionBuf);
}

function packageManagerProjectFolder(
  self: PackageManager,
  name: Bytes,
  version: DependencyVersion,
  versionBuf: Bytes,
  packageJsonDir: Bytes | null,
): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
  "use alone";
  const npm = version.tryNpm();
  const nameHash = builderStringHash(npm !== null && npm.isAlias ? stringSlice(npm.name, versionBuf) : name);
  const links = self.options.linkWorkspacePackages;
  const x = version.value;
  let member: SemverStringString | null;
  switch (x.kind) {
    case DependencyVersionValueKind.Workspace:
      // A hoisted install links every workspace into the root's node_modules, whether or not
      // a package.json lists it, so an import without a declared version finds it too.
      member = self.lockfile.workspacePaths.get_2(nameHash, ownHash3, ownEql2);
      break;
    case DependencyVersionValueKind.Uninitialized:
      if (links) {
        member = self.lockfile.workspacePaths.get_2(nameHash, ownHash3, ownEql2);
        break;
      }
      member = null;
      break;
    case DependencyVersionValueKind.Npm: {
      const npm = x.value;
      member = linkedWorkspacePathIn(
        links,
        self.lockfile.workspacePaths,
        self.lockfile.workspaceVersions,
        nameHash,
        npm.version,
        versionBuf,
        self.lockfile.buffers.stringBytes.bytes(),
      );
      break;
    }
    default:
      member = null;
  }
  let base: Bytes;
  let path: Cow<Bytes, Pinned<Buf>>;
  if (member !== null) {
    base = self.rootDir.dir;
    path = { kind: CowKind.Borrowed, value: self.lockfile.str(member) };
  } else {
    if (packageJsonDir === null) return null;
    const x = version.value;
    if (x.kind === DependencyVersionValueKind.Folder) {
      const folder = x.value;
      base = packageJsonDir;
      path = fromPortable(stringSlice(folder, versionBuf));
    } else if (x.kind === DependencyVersionValueKind.Symlink) {
      const symlink = x.value;
      const target = stringSlice(symlink, versionBuf);
      if (isLinkPath(target)) {
        base = packageJsonDir;
        path = fromPortable(target);
      } else {
        if (orNull(() => tryGlobalLinkDir(self), ThrownDirectoryError) === null) return null;
        base = globalLinkDirPath(self);
        path = { kind: CowKind.Borrowed, value: target };
      }
    } else {
      return null;
    }
  }
  try {
    return GenericPath.resolve([base, cowDeref_U8s(path)]).checkLen();
  } catch (e) {
    if (!(e instanceof ThrownNameTooLong)) throw e;
    return null;
  }
}

function packageManagerPathForResolution(
  self: PackageManager,
  packageId: u32,
  resolution: Pinned<Resolution>,
): GenericPath<Pinned<HeapBackend>> {
  "use alone";
  const result = caught(() => tryGetCacheDirectory(self), ThrownDirectoryError);
  if (result instanceof ThrownDirectoryError) {
    const why = result.error;
    exitOrLog(self, why);
    throw new ThrownErrorError({ kind: ErrorTag.WriteFailed });
  }
  const r = pinned(resolutionFromHooks(resolution));
  let path = pathForResolution(self, packageId, r);
  // A package that is `Done` but has no folder was skipped because it is not for this
  // platform, so it is not downloaded here either.
  if (path instanceof ThrownInstallErrorError && r.tag === TAG_Npm && getPreinstallState(self, packageId) !== PreinstallState.Done) {
    const missingPackage = downloadMissingPackage(self, packageId);
    let e: ThrownInstallErrorError;
    if (missingPackage instanceof ThrownInstallErrorError) {
      e = missingPackage;
      throw new ThrownErrorError(errorFromInstallErrorError(e.error));
    }
    path = pathForResolution(self, packageId, r);
  } else if (path instanceof ThrownInstallErrorError && r.tag !== TAG_Npm) {
    const buf = self.lockfile.buffers.stringBytes.bytes();
    const mut = logMut(self);
    mut.addErrorFmt<Pinned<Source> | null>(
      null,
      LOC_EMPTY,
      `"${formatted(f => escapeControlCharsFmt_BStr(stringSlice(pinned(new Package<u64>(self.lockfile.packages.name.room[packageId], self.lockfile.packages.nameHash.room[packageId], self.lockfile.packages.resolution.room[packageId].copy(), self.lockfile.packages.dependencies.room[packageId], self.lockfile.packages.resolutions.room[packageId], self.lockfile.packages.meta.room[packageId].copy(), self.lockfile.packages.bin.room[packageId], self.lockfile.packages.scripts.room[packageId])).name, buf), f))}@${formatted(f => escapeControlCharsFmt(forTerminal<ResolutionFormatterU64>(r.fmt(buf, PathSep.Posix)), f, redactedFmt))}" not in cache, run \`bun install\``,
    );
  }
  let e: ThrownInstallErrorError;
  if (path instanceof ThrownInstallErrorError) {
    e = path;
    throw new ThrownErrorError(errorFromInstallErrorError(e.error));
  }
  return path.moved();
}

function packageManagerGetPreinstallState(self: PackageManager, packageId: u32): PreinstallState {
  return getPreinstallState(self, packageId);
}

function packageManagerEnqueueDependencyToRoot(
  self: PackageManager,
  name: Bytes,
  version: DependencyVersion,
  versionBuf: Bytes,
  packageJsonDir: Bytes | null,
  behavior: Behavior,
): EnqueueResult {
  "use alone";
  // The package manager resolves a relative tarball path against the working directory,
  // which is the project only for `bun install`. Here the path is made absolute first.
  const absolute = pinned(new Buf());
  let fromPackageJsonDir: DependencyVersion | null = null;
  if (packageJsonDir !== null) {
    const x = version.value;
    if (x.kind === DependencyVersionValueKind.Tarball) {
      const tarball = x.value;
      const uri = tarball.uri;
      if (uri.kind === URIKind.Local) {
        const path = uri.value;
        const path2 = fromPortable(stringSlice(path, versionBuf));
        let joined: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
        try {
          joined = GenericPath.resolve([packageJsonDir, cowDeref_U8s(path2)]).checkLen();
        } catch (e) {
          if (!(e instanceof ThrownNameTooLong)) throw e;
          joined = e;
        }
        if (!!(joined instanceof ThrownNameTooLong)) return { kind: EnqueueResultKind.NotFound };
        absolute.addShort(0x3a656c6966n, 5);
        absolute.add(joined.asSlice());
        fromPackageJsonDir = packageManagerParseDependency(
          self,
          stringInit(name, name),
          null,
          absolute.bytes(),
          SlicedString.init(absolute.bytes(), absolute.bytes()),
          null,
        );
      }
    }
  }
  let version3: DependencyVersion;
  let versionBuf2: Bytes;
  if (fromPackageJsonDir !== null) {
    version3 = fromPackageJsonDir;
    versionBuf2 = absolute.bytes();
  } else {
    version3 = version;
    versionBuf2 = versionBuf;
  }
  const enqueueDependency = enqueueDependencyToRoot(self, name, version3, versionBuf2, behavior);
  switch (enqueueDependency.kind) {
    case DependencyToEnqueueKind.Resolution: {
      const packageId = enqueueDependency.packageId;
      const resolution = pinned(enqueueDependency.resolution.copy());
      return { kind: EnqueueResultKind.Resolution, packageId, resolution: resolutionToHooks(resolution) };
    }
    case DependencyToEnqueueKind.NotFound:
      return { kind: EnqueueResultKind.NotFound };
    case DependencyToEnqueueKind.Failure:
      return { kind: EnqueueResultKind.Failure, value: errorFromInstallErrorError(enqueueDependency.value) };
  }
}

function packageManagerParseDependency(
  self: PackageManager,
  name: SemverStringString,
  nameHash: u64 | null,
  version: Bytes,
  sliced: SlicedString,
  log: Log | null,
): DependencyVersion | null {
  // `pm` is threaded so `parseWithTag` can record `npm:` aliases into
  // `pm.knownNpmAliases`.
  return parse<Log | null, u64 | null>(name, nameHash, version, sliced, log, self);
}

function packageManagerParseDependencyWithTag(
  self: PackageManager,
  name: SemverStringString,
  nameHash: u64,
  version: Bytes,
  tag: DependencyVersionTag,
  sliced: SlicedString,
  log: Log | null,
): DependencyVersion | null {
  return parseWithTag(name, nameHash, version, tag, sliced, log, null);
}

function packageManagerInferDependencyTag(self: PackageManager, dep: Bytes): DependencyVersionTag {
  return dependencyVersionTagInfer(dep);
}

export function bunResolverParseDependency(
  name: SemverStringString,
  nameHash: u64,
  version: Bytes,
  sliced: SlicedString,
  log: Log | null,
): DependencyVersion | null {
  "use noinline";
  return parse<Log | null, u64>(name, nameHash, version, sliced, log, null);
}

export function bunResolverInitPackageManager(
  log: Log,
  install: Pinned<BunInstall> | null,
  env: Pinned<Loader>,
  preferOffline: boolean,
  importerDir: Bytes,
): AutoInstaller {
  "use noinline";
  // The resolver-side `declare_linked!` names its own
  // `Error`, whose `Sys` variant carries the real errno name, so that an
  // import fails with `EACCES` and not with `Unexpected`.
  //
  // Idempotent.
  init(InitOpts.default());
  const bunInstall = install;
  const base = pinned(CommandLineArguments.default());
  const logRefInitWithRuntime = initWithRuntime(
    log,
    bunInstall,
    new CommandLineArguments(
      base.cacheDir,
      base.global,
      base.config,
      base.networkConcurrency,
      base.backend,
      base.analyze,
      base.onlyMissing,
      base.addCatalog,
      base.positionals,
      base.yarn,
      base.production,
      base.frozenLockfile,
      base.noSave,
      base.dryRun,
      base.check_,
      base.force,
      base.noCache,
      base.logLevel,
      base.noProgress,
      base.noVerify,
      base.offline,
      preferOffline,
      base.ignoreScripts,
      base.trusted,
      base.noSummary,
      base.latest,
      base.interactive,
      base.jsonOutput,
      base.recursive,
      base.filters,
      base.updateGroups,
      base.packDestination,
      base.packFilename,
      base.packGzipLevel,
      base.dependencyGroup,
      base.namesGroup,
      base.omit,
      base.exact,
      base.concurrentScripts,
      base.patch,
      base.registry,
      base.publishConfig.copy(),
      base.tolerateRepublish,
      base.ca,
      base.caFileName,
      base.saveTextLockfile,
      base.lockfileOnly,
      base.nodeLinker,
      base.minimumReleaseAgeMs,
      base.minimumReleaseAgeExcludes,
      base.noGitTagVersion,
      base.allowSameVersion,
      base.preid,
      base.message,
      base.topOnly,
      base.depth,
      base.all,
      base.trustedOnly,
      base.devOnly,
      base.long,
      base.diffArgs.moved(),
      base.diffNameOnly,
      base.diffRaw,
      base.noProjectOk,
      base.diffUnminify,
      base.diffMinify,
      base.diffIgnoreSpace,
      base.diffStat,
      base.diffContext,
      base.cacheMaxAgeDays,
      base.auditLevel,
      base.auditIgnoreList,
      base.cpu,
      base.os,
      base.libc,
      base.envFiles,
      base.noEnvFile,
    ),
    env,
    importerDir,
  );
  let e: ThrownInstallErrorError;
  if (logRefInitWithRuntime instanceof ThrownInstallErrorError) {
    e = logRefInitWithRuntime;
    const e2 = e.error;
    let error: ResolverErrorError;
    if (e2.kind === InstallErrorErrorKind.Sys) {
      const errno = e2.value;
      error = { kind: ResolverErrorErrorKind.Sys, value: errno };
    } else if (
      e2.kind === InstallErrorErrorKind.Resolver &&
      (e2.value.kind === ResolverErrorErrorKind.Sys ||
        e2.value.kind === ResolverErrorErrorKind.SecurityScannerConfigured ||
        e2.value.kind === ResolverErrorErrorKind.UnreadableConfig)
    ) {
      error = e2.value;
    } else {
      log.addZigErrorWithNote(errorName(e2), "while initializing the auto-install package manager");
      error = { kind: ResolverErrorErrorKind.Sys, value: SystemErrno.EIO };
    }
    throw new ThrownResolverErrorError(error);
  }
  const pm = logRefInitWithRuntime;
  // On success `initWithRuntime` returns the non-null `holder::RAW_PTR`
  // singleton; upcast to the trait object the resolver stores.
  if (pm === null) unreachable();
  return new PackageManagerAsAutoInstaller(pm);
}
