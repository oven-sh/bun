"use on demand";
"use among threads";
import { Buf, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, kept } from "../../rust/bytes.ts";
import { Ref, failureOf, unreachable } from "../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../rust/formatting.ts";
import { type Aim, ToRef, aim } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, letters, u64, wrapU64 } from "dough";
import { ThrownArchiveErrorError } from "../archive/error.ts";
import { ExtractOptions, archiverExtractToDir_DirnameReader, archiverExtractToDir_SkippedHeader } from "../archive/index.ts";
import { LOC_EMPTY, Log, Source } from "../ast/index.ts";
import { trimRight } from "../bun-alloc/index.ts";
import { BUN_FEATURE_FLAG_DISABLE_STREAMING_INSTALL } from "../bun-core/env-var.ts";
import {
  escapeControlChars,
  escapeControlCharsFmt_BStr,
  escapeControlCharsFmt_RedactedBStr,
  fmtDurationOneDecimal,
  forTerminal,
  rawFmt,
  size,
  sizeFormatterOptionsDefault,
} from "../bun-core/fmt.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import { hasPrefix, immutableEndsWith, immutableIndexOfChar, indexOfAny } from "../bun-core/string/immutable.ts";
import { type Fd, PATH_BUFFER_ZEROED, Timespec, zBoxAsBytes, zBoxAsZstr, zStrFromSliceWithNul } from "../bun-core/util.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { ThrownRenameError, createIndexLink, newStagedEntry, stagedEntryName, stagedEntryPublish } from "./cache-publish.ts";
import { isSafeInstallFolderName } from "./dependency.ts";
import { ErrorKind, ThrownInstallErrorError, errorFromArchiveErrorError, errorFromResolverErrorError } from "./error.ts";
import { ExtractData, ExtractDataJson } from "./index.ts";
import { Integrity, tagIsSupported } from "./integrity.ts";
import { dropStagedEntry } from "./members.ts";
import type { FolderCacheKey } from "./npm.ts";
import { aliasIsSafeInstallTarget } from "./package-installer.ts";
import { verboseInstall } from "./package-manager.ts";
import type { Subject } from "./package-manager-task.ts";
import {
  type TemporaryDirectory,
  cachedGithubFolderNamePrint,
  cachedNpmPackageFolderNamePrint,
  cachedTarballFolderNamePrint,
  isPackageInCacheAt,
} from "./package-manager/package-manager-directories.ts";
import { isSafeResolvedTag } from "./repository.ts";
import { type ResolutionType, TAG_Github, TAG_LocalTarball, TAG_Npm, TAG_RemoteTarball, tagIsGit } from "./resolution.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { flush } from "../model/core/output.ts";
import { fastRandom } from "../model/core/util.ts";
import { verify } from "../model/install/integrity.ts";
import { LocalKey } from "../model/std/thread/local.ts";
import { ThrownParsersErrorError, errorName } from "../parsers/error.ts";
import { parsedJsonParsePackageJson } from "../parsers/json.ts";
import { basename } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { ThrownResolverErrorError } from "../resolver/error.ts";
import { FileSystem, dirnameStoreAppend, dirnameStorePrint } from "../resolver/index.ts";
import type { VersionType } from "../semver/version.ts";
import { type Dir, OpenDirOptions } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { CREAT, NOFOLLOW, type RemoveOnDrop, TRUNC, WRONLY, makeOpenPath, makePath, unlinkat } from "../sys/index.ts";

class TlBufs implements Value {
  constructor(public folderNameBuf: Bytes) {}
}

let TL_BUFS_HERE: PerThread<Pinned<LocalKey<Pinned<TlBufs>>> | null> = null;

function TL_BUFS(): Pinned<LocalKey<Pinned<TlBufs>>> {
  return (TL_BUFS_HERE ??= pinned(new LocalKey<Pinned<TlBufs>>(atFirst())));
}

export class ExtractTarball implements Value {
  constructor(
    readonly name: Bytes,
    readonly resolution: Inline<Pinned<ResolutionType<u64>>>,
    readonly tempDir: TemporaryDirectory,
    readonly subject: Subject,
    /** The value of `PackageManager.skipsVerify`, which the cache lookup also uses. */
    readonly skipVerify: boolean,
    readonly inTrustedDependencies: boolean,
    readonly integrity: Inline<Pinned<Integrity>>,
    /**
     * This run can't pin the dependency (see `pinsTarballs`), so the cache entry is named after
     * `url`.
     */
    readonly staysUnpinned: boolean,
    readonly url: Bytes,
    /**
     * The lockfile's bun-tag (`repository.resolved`) for a Github resolution,
     * copied out because extract workers must not read lockfile buffers. When
     * set it names the cache folder and `.bun-tag` (cache lookups are keyed by
     * it); empty on a fresh resolve, which uses the archive's root dir name.
     */
    readonly githubResolved: Bytes,
    /** For an npm resolution. `null` is the default registry. */
    readonly registry: FolderCacheKey | null,
  ) {}

  run(this: Pinned<ExtractTarball>, log: Log, bytes: Bytes): Pinned<ExtractData> | ThrownInstallErrorError {
    if (!this.skipVerify && tagIsSupported(this.integrity.tag)) {
      if (!verify(this.integrity, bytes)) {
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `Integrity check failed for tarball: ${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(this.name), f))}`,
        );
        return new ThrownInstallErrorError({ kind: ErrorKind.IntegrityCheckFailed });
      }
    }
    const integrity = pinned(this.lockfileIntegrity(() => Integrity.forBytes(bytes)));
    const result = this.extract(log, bytes, integrity);
    if (result instanceof ThrownInstallErrorError) return result;
    result.integrity.become(integrity);
    return result;
  }

  /**
   * Determined before extracting, because the cache entry of a `file:` or URL tarball is named
   * after it.
   */
  lockfileIntegrity(this: Pinned<ExtractTarball>, compute: () => Pinned<Integrity>): Integrity {
    if (this.resolution.tag === TAG_Github || this.resolution.tag === TAG_RemoteTarball || this.resolution.tag === TAG_LocalTarball) {
      if (tagIsSupported(this.integrity.tag) || this.staysUnpinned) return this.integrity.copy();
      return compute().moved();
    }
    return Integrity.default();
  }

  /**
   * Derive the display name and a filesystem-safe basename for this
   * package. Shared by the buffered `extract()` path below and the
   * streaming extractor in `TarballStream.rs` so both pick identical
   * temp-dir and cache-folder names.
   */
  nameAndBasename(this: Pinned<ExtractTarball>): [Bytes, Bytes] {
    // A tarball package from the lockfile whose package.json has no `name`.
    const name = this.name.length !== 0 ? this.name : letters("unnamed-package");
    let tmp = name;
    let basename2: Bytes;
    if (hasPrefix(tmp, letters("https://")) || hasPrefix(tmp, letters("http://"))) {
      // A URL name is the placeholder `bun add <url>` uses until package.json is read.
      const i = indexOfAny(tmp, letters("?#"));
      if (i !== null) tmp = cut(tmp, 0, i);
      tmp = basename(tmp);
      if (immutableEndsWith(tmp, letters(".tgz"))) tmp = cut(tmp, 0, tmp.length - 4);
      else if (immutableEndsWith(tmp, letters(".tar.gz"))) tmp = cut(tmp, 0, tmp.length - 7);
      if (!isSafeInstallFolderName(tmp)) tmp = letters("package");
      basename2 = tmp;
    } else {
      if (tmp[0] === ch("@")) {
        const i = immutableIndexOfChar(tmp, ch("/"));
        if (i !== null) tmp = cut(tmp, i + 1);
      }
      basename2 = tmp;
    }
    return [name, basename2];
  }

  warnAboutSkippedHeader(this: Pinned<ExtractTarball>, log: Log): void {
    "use inline";
    log.addWarningFmt(
      null,
      LOC_EMPTY,
      `Skipped entries with an invalid header in the tarball for "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(this.nameAndBasename()[0]), f))}"`,
    );
  }

  extract(
    this: Pinned<ExtractTarball>,
    log: Log,
    tgzBytes: Bytes,
    integrity: Pinned<Integrity>,
  ): Pinned<ExtractData> | ThrownInstallErrorError {
    const tmpdir = this.tempDir.handle;
    // UTF-8 on every platform; the Windows tmpdir path is converted to
    // wide at the `open_dir_at_windows_a` boundary, not here.
    using tmpnameBuf = pinned(pathBufferPoolGet());
    const [name, basename] = this.nameAndBasename();
    const truncatedBasename = cut(basename, 0, Math.min(basename.length, 32));
    let tmpnameSuffix: Bytes;
    if (isSafeInstallFolderName(truncatedBasename)) {
      tmpnameSuffix = truncatedBasename;
    } else if (tagIsGit(this.resolution.tag) || this.resolution.tag === TAG_LocalTarball) {
      tmpnameSuffix = letters("package");
    } else {
      log.addErrorFmt<Pinned<Source> | null>(
        null,
        LOC_EMPTY,
        `Refusing to install package with invalid name "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}"`,
      );
      return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
    }
    const resolved: Gc<Ref<Bytes>> = new Ref<Bytes>(NOTHING);
    let tmpname: Bytes;
    try {
      tmpname = FileSystem.tmpname(tmpnameSuffix, tmpnameBuf.buf, fastRandom());
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromResolverErrorError(e.error));
    }
    const staging = pinned(newStagedEntry(tmpdir.fd, tmpname));
    let stagingLives = true;
    try {
      let result: Pinned<Dir> | ThrownSysErrorError;
      try {
        result = makeOpenPath(tmpdir, tmpname, OpenDirOptions.default());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        const formatter = new Formatter();
        rawFmt(err.getName(), formatter);
        const formatter2 = new Formatter();
        rawFmt(tmpname, formatter2);
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `${formatter.text} while creating the temporary directory "${formatter2.text}" to extract "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}"`,
        );
        return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
      }
      const d = result;
      let extractDestinationLives = true;
      try {
        const timeStartedForVerboseLogs = verboseInstall() ? Timespec.nowAllowMockedTime().ns() : 0n;
        if (verboseInstall()) {
          const p = forTerminal(name);
          const p2 = tmpname;
          const p3 = size(tgzBytes.length, sizeFormatterOptionsDefault());
          printTintedTo(
            Destination.Stderr,
            c =>
              `[${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}] Extract ${formatted(f => rawFmt(p2, f))}${c.r} (${displayed(p3)} tgz file)\n`,
          );
        }
        if (this.resolution.tag === TAG_Github) {
          // = true
          // BORROW_PARAM: out-param writing the first dirname back into a stack local.
          const dirnameReader = pinned(new DirnameReader(true, new ToRef<Bytes>(resolved)));
          // for GitHub tarballs, the root dir is always <user>-<repo>-<commit_id>
          let x: u32;
          try {
            x = archiverExtractToDir_DirnameReader(
              tgzBytes,
              d.fd,
              null,
              dirnameReader,
              new ExtractOptions(
                /* depthToSkip */ 1,
                /* log */ verboseInstall(),
                /* npm */ false,
                /* skipSymlinks */ true,
                /* newDestination */ true,
              ),
            );
          } catch (e) {
            if (!(e instanceof ThrownArchiveErrorError)) throw e;
            return new ThrownInstallErrorError(errorFromArchiveErrorError(e.error));
          }
          if (this.githubResolved.length !== 0) resolved.value = this.githubResolved;
          // This tag is used to know which version of the package was
          // installed from GitHub. package.json version becomes sort of
          // meaningless in cases like this.
          if (resolved.value.length !== 0) {
            // Create/truncate `.bun-tag`, then write the resolved tag.
            let result: true | ThrownSysErrorError;
            try {
              const openat = pinned(
                File.openat(d.fd, zStrFromSliceWithNul(letters(".bun-tag\u0000")), WRONLY | CREAT | TRUNC | NOFOLLOW, 436),
              );
              const f = (f2: Pinned<File>): void => {
                try {
                  f2.writeAll(resolved.value);
                  return;
                } finally {
                  f2.drop();
                }
              };
              f(openat);
              result = true;
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              result = e;
            }
            if (result instanceof ThrownSysErrorError) {
              failureOf(() => unlinkat(d.fd, zStrFromSliceWithNul(letters(".bun-tag\u0000"))), ThrownSysErrorError);
            }
          }
        } else {
          let skippedHeader: boolean = false;
          // packages usually have root directory `package/`, and scoped packages usually have root `<scopename>/`
          // https://github.com/npm/cli/blob/93883bb6459208a916584cad8c6c72a315cf32af/node_modules/pacote/lib/fetcher.js#L442
          let x: u32;
          try {
            const ref = new Ref<boolean>(skippedHeader);
            try {
              x = archiverExtractToDir_SkippedHeader(
                tgzBytes,
                d.fd,
                null,
                ref,
                new ExtractOptions(
                  /* depthToSkip */ 1,
                  /* log */ verboseInstall(),
                  /* npm */ true,
                  /* skipSymlinks */ false,
                  /* newDestination */ true,
                ),
              );
            } finally {
              skippedHeader = ref.value;
            }
          } catch (e) {
            if (!(e instanceof ThrownArchiveErrorError)) throw e;
            return new ThrownInstallErrorError(errorFromArchiveErrorError(e.error));
          }
          if (skippedHeader) this.warnAboutSkippedHeader(log);
        }
        // Explicitly close the temp extraction dir before the rename. On
        // Windows a still-open handle to the source directory can fail
        // `NtSetInformationFile` with EBUSY; spelling out the close keeps
        // the timing visible instead of relying on block-end Drop.
        extractDestinationLives = false;
        d.drop();
        if (verboseInstall()) {
          const elapsed = wrapU64(Timespec.nowAllowMockedTime().ns() - timeStartedForVerboseLogs);
          const p = forTerminal(name);
          const p2 = tmpname;
          const p3 = fmtDurationOneDecimal(elapsed);
          printTintedTo(
            Destination.Stderr,
            c =>
              `[${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}] Extracted to ${formatted(f => rawFmt(p2, f))} (${displayed(p3)})${c.r}\n`,
          );
          flush();
        }
      } finally {
        if (extractDestinationLives) d.drop();
      }
      stagingLives = false;
      const moveToCacheDirectory = this.moveToCacheDirectory(log, staging, name, basename, resolved.value, integrity);
      if (moveToCacheDirectory instanceof ThrownInstallErrorError) return moveToCacheDirectory;
      return moveToCacheDirectory;
    } finally {
      if (stagingLives) dropStagedEntry(staging);
    }
  }

  /**
   * Rename the freshly-extracted temp directory into the cache, read
   * `package.json` if required, and build the `ExtractData` result. Shared
   * between the buffered and streaming extraction paths.
   * `resolved` names a GitHub cache entry, `integrity` a `file:` / URL tarball's.
   */
  moveToCacheDirectory(
    this: Pinned<ExtractTarball>,
    log: Log,
    staging: Pinned<RemoveOnDrop<Bytes, Fd>>,
    name: Bytes,
    basename: Bytes,
    resolved: Bytes,
    integrity: Pinned<Integrity>,
  ): Pinned<ExtractData> | ThrownInstallErrorError {
    let stagingLives = true;
    try {
      const tmpname = stagedEntryName(staging);
      const tmpdir = this.tempDir.handle.fd;
      const localkey = TL_BUFS();
      stagingLives = false;
      const f = (bufs: Pinned<TlBufs>): Pinned<ExtractData> | ThrownInstallErrorError => {
        let stagingLives = true;
        try {
          // The entire body lives inside the thread_local borrow closure.
          let folderNameZ: Bytes;
          if (this.resolution.tag === TAG_Npm) {
            if (!aliasIsSafeInstallTarget(name)) {
              log.addErrorFmt<Pinned<Source> | null>(
                null,
                LOC_EMPTY,
                `Refusing to install package with invalid name "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}"`,
              );
              return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
            }
            folderNameZ = cachedNpmPackageFolderNamePrint(bufs.folderNameBuf, name, this.resolution.npm().version, this.registry, null);
          } else if (this.resolution.tag === TAG_Github) {
            if (!isSafeResolvedTag(resolved)) {
              log.addErrorFmt<Pinned<Source> | null>(
                null,
                LOC_EMPTY,
                `Refusing to install "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}": tarball root directory "${formatted(f => escapeControlCharsFmt_BStr(resolved, f))}" is not a valid folder name`,
              );
              return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
            }
            folderNameZ = cachedGithubFolderNamePrint(bufs.folderNameBuf, resolved, null);
          } else if (this.resolution.tag === TAG_LocalTarball || this.resolution.tag === TAG_RemoteTarball) {
            // A hash computed from these bytes is as good as a checked one.
            const unchecked = this.skipVerify && tagIsSupported(this.integrity.tag);
            // `.bun-tag` does not claim a hash that `--no-verify` left unchecked.
            const tag = unchecked ? pinned(Integrity.default()) : pinned(integrity.copy());
            // Records which bytes a copy in node_modules came from. See
            // `PackageInstall.verify`.
            const tagPath = pinned(GenericPath.fromParts([tmpname, letters(".bun-tag")]));
            let result: true | ThrownSysErrorError;
            try {
              const openat = pinned(File.openat(tmpdir, tagPath.asSlice(), WRONLY | CREAT | TRUNC | NOFOLLOW, 436));
              const f = (f2: Pinned<File>): void => {
                try {
                  f2.writeAll(tag.sri(zeros(95)));
                  return;
                } finally {
                  f2.drop();
                }
              };
              f(openat);
              result = true;
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              result = e;
            }
            if (result instanceof ThrownSysErrorError) failureOf(() => unlinkat(tmpdir, tagPath.asSlice()), ThrownSysErrorError);
            folderNameZ = cachedTarballFolderNamePrint(bufs.folderNameBuf, integrity, unchecked, this.resolution.tag, this.url, null);
          } else {
            unreachable();
          }
          const folderNameZ2 = folderNameZ;
          const cacheDir = this.tempDir.cache.handle;
          // e.g. @next
          // if it's a namespace package, we need to make sure the @name folder exists
          if (basename.length !== name.length && !tagIsGit(this.resolution.tag)) {
            const scopeLen = immutableIndexOfChar(folderNameZ2, ch("/"));
            if (scopeLen !== null) failureOf(() => makePath(cacheDir, cut(folderNameZ2, 0, scopeLen)), ThrownSysErrorError);
          }
          // Read it in the staging folder, so that a package.json that fails the install never
          // becomes a cache hit.
          // TODO remove extracted files not matching any globs under "files"
          const needsJson =
            this.resolution.tag === TAG_Github ||
            this.resolution.tag === TAG_LocalTarball ||
            this.resolution.tag === TAG_RemoteTarball ||
            this.inTrustedDependencies;
          let jsonBuf: Pinned<Buf> | null = null;
          if (needsJson) {
            let buf: Pinned<Buf> | ThrownSysErrorError;
            try {
              const self = pinned(GenericPath.fromParts([tmpname, letters("package.json")]));
              buf = File.readFromFd(tmpdir, self.asSlice());
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              buf = e;
            }
            if (!(buf instanceof ThrownSysErrorError)) {
              jsonBuf = buf;
            } else {
              done3: {
                if (buf instanceof ThrownSysErrorError) {
                  const err = buf.error;
                  if (this.resolution.tag === TAG_Github && err.getErrno() === SystemErrno.ENOENT) break done3;
                }
                if (!(buf instanceof ThrownSysErrorError)) unreachable();
                const err = buf.error;
                // allow git dependencies without package.json
                log.addErrorFmt<Pinned<Source> | null>(
                  null,
                  LOC_EMPTY,
                  `could not open the package.json of "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}": ${formatted(f => rawFmt(err.getName(), f))}`,
                );
                return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
              }
            }
          }
          if (jsonBuf !== null) {
            // Its locations borrow `buf`.
            const jsonLog = Log.init();
            const packageJson = parsedJsonParsePackageJson(Source.initPathStringString("package.json", jsonBuf.bytes()), jsonLog);
            if (packageJson instanceof ThrownParsersErrorError) {
              const err = packageJson.error;
              log.addErrorFmt<Pinned<Source> | null>(
                null,
                LOC_EMPTY,
                `expected "package.json" of "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}" to be a JSON file: ${errorName(err)}: ${formatted(f => escapeControlCharsFmt_BStr(escapeControlChars(jsonLog.msgs.length > 0 ? cowDeref_U8s(jsonLog.msgs.room[0].data.text) : letters("syntax error")), f))}`,
              );
              return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
            }
          }
          // Now that we've extracted the archive, we rename.
          let held: Pinned<Dir> | null | ThrownRenameError;
          try {
            stagingLives = false;
            held = stagedEntryPublish(staging, cacheDir.fd, folderNameZ2, given =>
              isPackageInCacheAt(cacheDir.fd, folderNameZ2, this.resolution.tag),
            );
          } catch (e) {
            if (!(e instanceof ThrownRenameError)) throw e;
            held = e;
          }
          const held2 = held;
          try {
            if (held instanceof ThrownRenameError) {
              const err = held.error;
              log.addErrorFmt<Pinned<Source> | null>(
                null,
                LOC_EMPTY,
                `could not move "${formatted(f => escapeControlCharsFmt_RedactedBStr(forTerminal<Bytes>(name), f))}" to the cache directory: ${displayed(err)}\n  From: ${formatted(f => rawFmt(tmpname, f))}\n    To: ${formatted(f => rawFmt(folderNameZ2, f))}`,
              );
              return new ThrownInstallErrorError({ kind: ErrorKind.InstallFailed });
            }
          } finally {
            if (!(held2 instanceof ThrownRenameError)) {
              if (held2 !== null) held2.drop();
            }
          }
          const self = pinned(GenericPath.fromParts([zBoxAsZstr(this.tempDir.cache.path), folderNameZ2]));
          const finalPath = self.asSlice();
          FileSystem.get().dirnameStore;
          const url = dirnameStoreAppend(true, this.url);
          if (needsJson && jsonBuf === null) return new ExtractData(kept(url), kept(resolved), /* json */ null, Integrity.default());
          let jsonPath: Bytes;
          if (needsJson) {
            const self2 = pinned(GenericPath.fromParts([finalPath, letters("package.json")]));
            jsonPath = self2.asSlice();
          } else {
            jsonPath = NOTHING;
          }
          // create an index storing each version of a package installed
          // trim "name@" from the prefix
          if (immutableIndexOfChar(basename, ch("/")) === null && isSafeInstallFolderName(name))
            createIndexLink(
              cacheDir.fd,
              zBoxAsBytes(this.tempDir.cache.path),
              name,
              this.resolution.tag === TAG_Github
                ? cut(folderNameZ2, 4)
                : this.resolution.tag === TAG_Npm
                  ? cut(folderNameZ2, name.length + 1)
                  : folderNameZ2,
              finalPath,
            );
          FileSystem.get().dirnameStore;
          const retJsonPath = dirnameStoreAppend(true, jsonPath);
          return new ExtractData(
            kept(url),
            kept(resolved),
            new ExtractDataJson(kept(retJsonPath), jsonBuf ?? pinned(new Buf())),
            Integrity.default(),
          );
        } finally {
          if (stagingLives) dropStagedEntry(staging);
        }
      };
      const result = f(localkey.value);
      if (result instanceof ThrownInstallErrorError) return result;
      return result;
    } finally {
      if (stagingLives) dropStagedEntry(staging);
    }
  }
}

export function buildUrl(registry_: Bytes, fullName: Bytes, version: VersionType<u64>, stringBuf: Bytes): Bytes {
  // Format directly into the store's tail; no intermediate `String`.
  return buildUrlWithPrinter<Bytes>(registry_, fullName, version, stringBuf, args => {
    FileSystem.get().dirnameStore;
    return dirnameStorePrint(true, args);
  });
}

function atFirst(): Pinned<TlBufs> {
  return new TlBufs(PATH_BUFFER_ZEROED());
}

/** Generic URL builder; the closure carries its own context. */
export function buildUrlWithPrinter<U>(
  registry_: Bytes,
  fullName: Bytes,
  version: VersionType<u64>,
  stringBuf: Bytes,
  print: (a: string) => U,
): U {
  const registry = trimRight(registry_, letters("/"));
  let name = fullName;
  if (name[0] === ch("@")) {
    const i = immutableIndexOfChar(name, ch("/"));
    if (i !== null) name = cut(name, i + 1);
  }
  // default_format = "{s}/{s}/-/"
  // `s` writes bytes straight through — registry hosts, package names
  // and semver tags are pre-validated ASCII, so we don't need `bstr::BStr`'s
  // Utf8Chunks scan.
  const registry2 = registry;
  const fullName2 = fullName;
  const name2 = name;
  if (!version.tag.hasPre() && !version.tag.hasBuild()) {
    return print(
      `${formatted(f => rawFmt(registry2, f))}/${formatted(f => rawFmt(fullName2, f))}/-/${formatted(f => rawFmt(name2, f))}-${version.major}.${version.minor}.${version.patch}.tgz`,
    );
  }
  if (version.tag.hasPre() && version.tag.hasBuild()) {
    return print(
      `${formatted(f => rawFmt(registry2, f))}/${formatted(f => rawFmt(fullName2, f))}/-/${formatted(f => rawFmt(name2, f))}-${version.major}.${version.minor}.${version.patch}-${formatted(f => rawFmt(version.tag.pre.slice(stringBuf), f))}+${formatted(f => rawFmt(version.tag.build.slice(stringBuf), f))}.tgz`,
    );
  }
  if (version.tag.hasPre()) {
    return print(
      `${formatted(f => rawFmt(registry2, f))}/${formatted(f => rawFmt(fullName2, f))}/-/${formatted(f => rawFmt(name2, f))}-${version.major}.${version.minor}.${version.patch}-${formatted(f => rawFmt(version.tag.pre.slice(stringBuf), f))}.tgz`,
    );
  }
  if (version.tag.hasBuild()) {
    return print(
      `${formatted(f => rawFmt(registry2, f))}/${formatted(f => rawFmt(fullName2, f))}/-/${formatted(f => rawFmt(name2, f))}-${version.major}.${version.minor}.${version.patch}+${formatted(f => rawFmt(version.tag.build.slice(stringBuf), f))}.tgz`,
    );
  }
  unreachable();
}

/** Generic URL builder; the closure carries its own context. */
export function buildUrlWithPrinter_VecU8AllocErrorFn(
  registry_: Bytes,
  fullName: Bytes,
  version: VersionType<u64>,
  stringBuf: Bytes,
  print: (a: string) => Pinned<Buf>,
): Buf {
  const registry = trimRight(registry_, letters("/"));
  let name = fullName;
  if (name[0] === ch("@")) {
    const i = immutableIndexOfChar(name, ch("/"));
    if (i !== null) name = cut(name, i + 1);
  }
  // default_format = "{s}/{s}/-/"
  // `s` writes bytes straight through — registry hosts, package names
  // and semver tags are pre-validated ASCII, so we don't need `bstr::BStr`'s
  // Utf8Chunks scan.
  const registry2 = registry;
  const fullName2 = fullName;
  const name2 = name;
  if (!version.tag.hasPre() && !version.tag.hasBuild()) {
    return print(
      `${formatted(f => rawFmt(registry2, f))}/${formatted(f => rawFmt(fullName2, f))}/-/${formatted(f => rawFmt(name2, f))}-${version.major}.${version.minor}.${version.patch}.tgz`,
    ).moved();
  }
  if (version.tag.hasPre() && version.tag.hasBuild()) {
    return print(
      `${formatted(f => rawFmt(registry2, f))}/${formatted(f => rawFmt(fullName2, f))}/-/${formatted(f => rawFmt(name2, f))}-${version.major}.${version.minor}.${version.patch}-${formatted(f => rawFmt(version.tag.pre.slice(stringBuf), f))}+${formatted(f => rawFmt(version.tag.build.slice(stringBuf), f))}.tgz`,
    ).moved();
  }
  if (version.tag.hasPre()) {
    return print(
      `${formatted(f => rawFmt(registry2, f))}/${formatted(f => rawFmt(fullName2, f))}/-/${formatted(f => rawFmt(name2, f))}-${version.major}.${version.minor}.${version.patch}-${formatted(f => rawFmt(version.tag.pre.slice(stringBuf), f))}.tgz`,
    ).moved();
  }
  if (version.tag.hasBuild()) {
    return print(
      `${formatted(f => rawFmt(registry2, f))}/${formatted(f => rawFmt(fullName2, f))}/-/${formatted(f => rawFmt(name2, f))}-${version.major}.${version.minor}.${version.patch}+${formatted(f => rawFmt(version.tag.build.slice(stringBuf), f))}.tgz`,
    ).moved();
  }
  unreachable();
}

export function usesStreamingExtraction(): boolean {
  "use inline";
  return !(BUN_FEATURE_FLAG_DISABLE_STREAMING_INSTALL.get() ?? false);
}

export class DirnameReader implements Value {
  constructor(
    public needsFirstDirname: boolean,
    readonly outdirname: Aim<Bytes>,
  ) {}

  static get HAS_ON_FIRST_DIRECTORY_NAME(): boolean {
    return DIRNAME_READER_HAS_ON_FIRST_DIRECTORY_NAME;
  }

  archiveAppenderNeedsFirstDirname(this: Pinned<DirnameReader>): boolean {
    return this.needsFirstDirname;
  }

  onFirstDirectoryName(this: Pinned<DirnameReader>, firstDirname: Bytes): void {
    this.needsFirstDirname = false;
    FileSystem.get().dirnameStore;
    const next = dirnameStoreAppend(true, firstDirname);
    aim<Bytes>(this.outdirname, next);
  }
}

const DIRNAME_READER_HAS_ON_FIRST_DIRECTORY_NAME: boolean = true;

export function skippedHeaderOnSkippedHeader(self: Ref<boolean>): void {
  self.value = true;
}
