"use on demand";
"use among threads";
import { Buf, bytesOf64, orderOfBytes, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, endsWith, isSame, kept, startsWithText } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, isSomeAnd, orNull, unreachable } from "../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../rust/highway.ts";
import { usizeOf } from "../../rust/integers.ts";
import { anyFrom, positionFrom, with2 } from "../../rust/lists.ts";
import { type Aim, ToRef, aim, aimed, boxed, oneOf } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { Absent } from "../../rust/system.ts";
import { Vec, filled, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, int, letters, load64, store64, subarray, u64, wrapU64 } from "dough";
import { type Loc, type Log, Source } from "../ast/index.ts";
import { SEP } from "../bun-alloc/index.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import {
  PathSep,
  QuotedFormatter,
  fmtDurationOneDecimal,
  formatJsonStringUtf8,
  jsonFormatterUTF8OptionsDefault,
  redactedFmt_BStr,
} from "../bun-core/fmt.ts";
import {
  crash,
  handleOom2,
  rawSliceFrom,
  resultUnwrapOrOom,
  resultUnwrapOrOom_UnitAllocError,
  textLockfileInc,
} from "../bun-core/global.ts";
import {
  Destination,
  disableBufferingScope,
  enableColorFor,
  err as outputErr,
  errGeneric,
  errSys,
  printTintedTo,
  printTo,
} from "../bun-core/output.ts";
import {
  containsChar,
  indexOfAny,
  indexOfCharPos,
  isNonEmptyField,
  mustEscapeYamlString,
  order as stringImmutableOrder,
  split,
  splitAny,
} from "../bun-core/string/immutable.ts";
import { StringBuilder as StringStringBuilderStringBuilder } from "../bun-core/string/string-builder.ts";
import {
  type Fd,
  FileKind,
  OfBridgeVecU8AsWrite_2,
  VecU8AsWrite,
  WriteWriteFmt,
  fdCwd,
  kindFromMode,
  vecWriteAll,
  writeFmt_IoWriterCellU8s,
  zStrFromBuf,
  zStrFromSliceWithNul,
} from "../bun-core/util.ts";
import { ArrayHashMap, AutoContext, INDEX_THRESHOLD, StringHashMap, ownedKey } from "../collections/array-hash-map.ts";
import { DynamicBitSet, Range } from "../collections/bit-set.ts";
import {
  ArrayIdentityContext,
  ArrayIdentityContextU64,
  type IdentityContext,
  OfIdentityContextU64,
  identityContextCtxEql_U64,
  identityContextCtxHash_U64,
} from "../collections/identity-context.ts";
import { LinearFifo, MultiArrayList2, MultiArrayListBuilderEntry } from "../collections/index.ts";
import { sortIndices, sortIndicesUnstable, sortSliceUnstableBy } from "../collections/index-sort.ts";
import { StaticHashMap, getOrPutAssumeCapacity, hasWithHash as staticHashMapHasWithHash } from "../collections/static-hash-map.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext18,
  OfAutoHashContext19,
  OfAutoHashContext21,
  autoHashContextCtxEql_U32,
  autoHashContextCtxHash_U32,
} from "../collections/zig-hash-map.ts";
import { OfBytes3, OfFillItems, OfQueuedRowss, OfU642 } from "../common/manuals.ts";
import { dropTmpfileZStrFd, put32 } from "../common/members.ts";
import { ThrownNameTooLong, ThrownSysErrorErrorAndTmpfileZStrFd } from "../common/records.ts";
import { ownEql2, ownHash3 } from "../common/traits.ts";
import { NodeLinker } from "../install-types/node-linker.ts";
import {
  ARCHITECTURE_ALL,
  type Architecture,
  BEHAVIOR_OPTIONAL,
  type Behavior,
  Dependency,
  DependencyVersion,
  DependencyVersionTag,
  type DependencyVersionValue,
  DependencyVersionValueKind,
  ExternalSlice,
  type ExternalStringMap,
  type Features,
  LIBC_NONE,
  type Libc,
  OPERATING_SYSTEM_ALL,
  type OperatingSystem,
  PreinstallState,
  URIKind,
  behaviorCmp,
  behaviorIsBundled,
  behaviorIsDev,
  behaviorIsOptional,
  behaviorIsOptionalPeer,
  behaviorIsPeer,
  behaviorIsPlaced,
  behaviorIsProd,
  behaviorIsWorkspace,
  libcForDependency,
} from "../install-types/resolver-hooks.ts";
import { Bin, pathClimbsOut } from "./bin.ts";
import { CONFIG_VERSION_CURRENT, ConfigVersion } from "./config-version.ts";
import { appliedOverride, dedupeLabel, effectiveNpmRange } from "./dedupe.ts";
import {
  dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderPackageManager,
  dependencyEql,
  dependencyVersionTagCmp,
  dependencyVersionTagInfer,
  isLinkPath,
  linkPathForLockfile,
  parse,
  parseWithTag,
  trimLiteral,
} from "./dependency.ts";
import {
  ErrorKind,
  type InstallErrorError,
  ThrownInstallErrorError,
  errorErrNameName,
  errorFromErrorError,
  errorFromLockParseError,
  errorFromParsersErrorError,
  errorFromResolverErrorError,
  errorFromSysErrorError,
  errorFrom_413,
  errorName,
} from "./error.ts";
import { buildUrlWithPrinter } from "./extract-tarball.ts";
import { invalid_dependency_id, invalid_package_id } from "./index.ts";
import { type Integrity, TAG_UNKNOWN, tagIsSupported } from "./integrity.ts";
import { Buffers } from "./lockfile/buffers.ts";
import {
  ParseError,
  ThrownLockParseError,
  type Version,
  rebindPeersToPrintedPackages,
  resolvePeerDepByRange,
  resolvePeerDepVersionBased,
  stringifierSaveFromBinary,
  urlIsUnderRegistry,
  versionCurrent,
} from "./lockfile/bun.lock.ts";
import { SerializerLoadResult, load, save } from "./lockfile/bun.lockb.ts";
import { CatalogMap } from "./lockfile/catalog-map.ts";
import { OverrideMap, overrideRuleVersion } from "./lockfile/override-map.ts";
import {
  Alphabetizer,
  Package,
  folderRelativeToTopLevelDir,
  multiArrayListItemsBin,
  multiArrayListItemsDependencies,
  multiArrayListItemsDependenciesMut,
  multiArrayListItemsMeta,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutionMut,
  multiArrayListItemsResolutions,
  multiArrayListItemsResolutionsMut,
  multiArrayListItemsScripts,
  multiArrayListSplitMut,
  parseAppendTrustedDependencies,
} from "./lockfile/package.ts";
import { Applied, KINDS, Kind, PackageExtensions, type Rule, Wanted } from "./lockfile/package-extensions.ts";
import type { Meta } from "./lockfile/package/meta.ts";
import type { Scripts as PackageScriptsScripts } from "./lockfile/package/scripts.ts";
import { Linked, Options as LockfileReachableOptions, packages as lockfileReachablePackages } from "./lockfile/reachable.ts";
import {
  Builder,
  BuilderMethod,
  type FillItem,
  Hoisted,
  INVALID_ID,
  IteratorPathStyle,
  Layout,
  OfPlaceContext,
  PeerProbes,
  type PlaceContext,
  ROOT_DEP_ID,
  Tree,
  bindServedPeers,
  depthBufUninit,
  multiArrayListItemsTree,
  relativePathAndDepth,
} from "./lockfile/tree.ts";
import { detectAndLoadOtherLockfile, reportedUnsupportedLockfileVersion } from "./migration.ts";
import type { FindResult } from "./npm.ts";
import {
  type UpdateTargetWorkspace,
  type WorkspaceFilter,
  clearCachedItemsDependingOnLockfileBuffer,
  logMut,
  verboseInstall,
} from "./package-manager.ts";
import type { Id } from "./package-manager-task.ts";
import type { PendingWrite } from "./package-manager/add-remove-with-filter.ts";
import { manifestDiskCacheCtx } from "./package-manager/package-manager-directories.ts";
import { ensurePreinstallStateListCapacity } from "./package-manager/package-manager-lifecycle.ts";
import {
  type LogLevel,
  type Options as PackageManagerPackageManagerOptionsOptions,
  enableFrozenLockfile,
  logLevelIsVerbose,
} from "./package-manager/package-manager-options.ts";
import { PackagesKind, populateManifestCache } from "./package-manager/populate-manifest-cache.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import type { UpdateRequest } from "./package-manager/update-request.ts";
import {
  GetJSONOptions,
  GetResultKind,
  type MapEntry,
  type WorkspacePackageJSONCache,
} from "./package-manager/workspace-package-jsoncache.ts";
import { ThrownSubtreeError, ThrownSysErrorErrorAndStr } from "./records.ts";
import {
  ResolutionType,
  TAG_Folder,
  TAG_Npm,
  TAG_Root,
  TAG_Symlink,
  TAG_Uninitialized,
  TAG_Workspace,
  type Tag,
  type TaggedValue,
  TaggedValueKind,
} from "./resolution.ts";
import { registryWithoutAuth } from "./yarn-berry.ts";
import { FixedBufferStreamVecU8 } from "../io/write.ts";
import { CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { randBytes } from "../model/boringssl-sys.ts";
import { hexBytesFmt } from "../model/core/fmt.ts";
import { errorWriter, flush, writer, writerBuffered } from "../model/core/output.ts";
import type { Writer } from "../model/core/util/io.ts";
import { RawEntryMutKind } from "../model/hashbrown/raw-entry.ts";
import { parseIntoBinaryLockfile } from "../model/install/lockfile-real/bun-lock.ts";
import { type Timer, timerRead, timerStart } from "../model/perf/system-timer.ts";
import { sha512_256Hash } from "../model/sha-hmac/sha/evp.ts";
import { LazyLock } from "../model/std/sync/lazy-lock.ts";
import { borrow } from "../model/sys/file.ts";
import { ThrownParsersErrorError } from "../parsers/error.ts";
import { parsedJsonParsePackageJson } from "../parsers/json.ts";
import { ParentEqual, dirnameOrRoot, extension, isAbsolute, isParentOrEqual, withoutTrailingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { fromPortable } from "../paths/portable.ts";
import { newParentRef } from "../ptr/index.ts";
import { ThrownResolverErrorError } from "../resolver/error.ts";
import { FileSystem } from "../resolver/index.ts";
import {
  SemverStringBuf,
  type SemverStringString,
  StringPool,
  builderStringHash,
  stringEql,
  stringFrom,
  stringIsEmpty,
  stringIsInline,
  stringOrder,
  stringPtr,
  stringSlicableSlice,
  stringSlice,
  stringSliced,
} from "../semver/index.ts";
import type { Group } from "../semver/intersects.ts";
import type { VersionType } from "../semver/version.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import {
  CREAT,
  EXCL,
  RDONLY,
  Tmpfile,
  WRONLY,
  chdir,
  directoryExistsAt,
  existingSpelling,
  getcwdZ,
  lstat,
  realpath,
} from "../sys/index.ts";

const THIS_IS_AN: Bytes = letters(
  "# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.\n# yarn lockfile v1\n# bun ./bun.lockb --hash:",
);

function print(lockfile: Lockfile, writer: Gc<Ref<Pinned<Writer>>>): true | ThrownInstallErrorError {
  try {
    writer.value.writeAll(THIS_IS_AN);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  try {
    writeFmt_IoWriterCellU8s(writer, ` ${displayed(lockfile.fmtMetaHash())}\n\n`);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  return packages(lockfile, writer);
}

export function print_VecU8(lockfile: Lockfile, writer: Pinned<Buf>): true | ThrownInstallErrorError {
  try {
    vecWriteAll(writer, THIS_IS_AN);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  try {
    WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(writer, ` ${displayed(lockfile.fmtMetaHash())}\n\n`, OfBridgeVecU8AsWrite_2);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  return packages_VecU8(lockfile, writer);
}

function packages(lockfile: Lockfile, writer: Gc<Ref<Pinned<Writer>>>): true | ThrownInstallErrorError {
  const pkgs = lockfile.packages;
  const names = multiArrayListItemsName(pkgs);
  const resolved = multiArrayListItemsResolution(pkgs);
  const metas = multiArrayListItemsMeta(pkgs);
  if (names.length === 0) return true;
  const dependencyLists = multiArrayListItemsDependencies(pkgs);
  const resolutionsBuffer = lockfile.buffers.resolutions.all();
  const dependenciesBuffer = lockfile.buffers.dependencies.all();
  const packageCount = names.length;
  const alphabetizedNames = pinned(new Vec<u32>());
  alphabetizedNames.reserve(Math.max(packageCount - 1, 0));
  for (let item = 1; item < packageCount; item++) alphabetizedNames.push(item);
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const starts = pinned(vecOf<usize>(filled<usize>(packageCount + 1, 0)));
  // The dependencies that resolved to package `i` are `requested[starts[i]..starts[i + 1]]`.
  for (const packageId of resolutionsBuffer) if (packageId < packageCount) starts.room[packageId + 1]++;
  const end = packageCount + 1;
  for (let i = 1; i < end; i++) starts.room[i] += starts.room[i - 1];
  const requested = pinned(vecOf<u32>(filled<u32>(starts.room[packageCount], 0)));
  const cursors = pinned(starts.clone());
  for (let dependencyId = 0; dependencyId < resolutionsBuffer.length; dependencyId++) {
    const packageId = resolutionsBuffer[dependencyId];
    if (packageId < packageCount) {
      requested.room[cursors.room[packageId]] = dependencyId >>> 0;
      cursors.room[packageId]++;
    }
  }
  const requestedAs = (dependencyId: u32): Bytes => {
    const version = dependenciesBuffer[dependencyId].version;
    // Only the package.json parser gives the root's dependency on a workspace a literal, which
    // is the workspace's path.
    if (stringIsEmpty(version.literal)) {
      const x = version.value;
      if (x.kind === DependencyVersionValueKind.Workspace) {
        const workspace = x.value;
        return stringSlice(workspace, stringBuf);
      }
    }
    return stringSlice(version.literal, stringBuf);
  };
  const requestedName = (dependencyId: u32): Bytes => {
    // Yarn looks up an `npm:` alias by its name in package.json, not by the package's real name.
    const name = startsWithText(requestedAs(dependencyId), "npm:")
      ? dependenciesBuffer[dependencyId].name
      : names[resolutionsBuffer[dependencyId]];
    return stringSlice(name, stringBuf);
  };
  for (let i = 1; i < packageCount; i++) {
    sortIndices(subarray(requested.room, starts.room[i], starts.room[i + 1]), (a, b) => {
      const order = stringImmutableOrder(requestedName(a), requestedName(b));
      const order2 =
        order !== 0 ? order : dependencyVersionTagCmp(dependenciesBuffer[a].version.tag(), dependenciesBuffer[b].version.tag());
      return order2 !== 0 ? order2 : stringImmutableOrder(requestedAs(a), requestedAs(b));
    });
  }
  const alphabetizer = new Alphabetizer(rawSliceFrom(names), stringBuf, rawSliceFrom(resolved));
  sortIndicesUnstable(alphabetizedNames.all(), (a, b) => alphabetizer.order(a, b));
  const dependencies = pinned(new Vec<u32>());
  // When printing, we start at 1
  for (const alphabetizedName of alphabetizedNames.all()) {
    const resolution = resolved[alphabetizedName];
    const meta = metas[alphabetizedName];
    // The manifest's order in a fresh install, this order once loaded from bun.lock.
    const dependencyList = dependencyLists[alphabetizedName];
    dependencies.length = 0;
    const from = dependencyList.off;
    const end = dependencyList.end();
    for (let item = from; item < end; item++) dependencies.push(item);
    sortIndices(dependencies.all(), (a, b) => Dependency.cmp(stringBuf, dependenciesBuffer[a], dependenciesBuffer[b]));
    const versionFormatter = resolution.fmt(stringBuf, PathSep.Posix);
    // This prints:
    // "@babel/core@7.9.0":
    try {
      writer.value.writeAll(letters("\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const requests = subarray(requested.room, starts.room[alphabetizedName], starts.room[alphabetizedName + 1]);
    let needsComma: boolean = false;
    for (let nth = 0; nth < requests.length; nth++) {
      const request = requests[nth];
      const name = requestedName(request);
      const versionName = requestedAs(request);
      // one key per requested spec as written
      let found: boolean = false;
      for (let i = 0; i < nth; i++) {
        const earlier = requests[i];
        if (isSame(requestedName(earlier), name) && isSame(requestedAs(earlier), versionName)) {
          found = true;
          break;
        }
      }
      if (found) continue;
      if (needsComma) {
        try {
          writer.value.writeAll(letters(", "));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      }
      // https://github.com/yarnpkg/yarn/blob/158d96dce95313d9a00218302631cd263877d164/src/lockfile/stringify.js#L9
      const needsQuote =
        mustEscapeYamlString(name) || indexOfAny(versionName, letters(' |\t-/!:"\\,\n\r')) !== null || startsWithText(versionName, "npm:");
      if (needsQuote) {
        try {
          writer.value.writeAll(letters('"'));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        try {
          writeFmt_IoWriterCellU8s(writer, displayed(formatJsonStringUtf8(name, false)));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      } else {
        try {
          writer.value.writeAll(name);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      }
      try {
        writer.value.writeAll(letters("@"));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      if (versionName.length === 0) {
        try {
          writer.value.writeAll(letters("^"));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        try {
          versionFormatter.writeTo(writer);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      } else if (needsQuote) {
        try {
          writeFmt_IoWriterCellU8s(writer, displayed(formatJsonStringUtf8(versionName, false)));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      } else {
        try {
          writer.value.writeAll(versionName);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      }
      if (needsQuote) {
        try {
          writer.value.writeAll(letters('"'));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      }
      needsComma = true;
    }
    try {
      writer.value.writeAll(letters(":\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const quotedBuf = pinned(new Buf());
    // Version is always quoted
    try {
      writer.value.writeAll(letters("  version "));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    try {
      versionFormatter.writeToBuf(quotedBuf);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    try {
      writeFmt_IoWriterCellU8s(writer, `${displayed(formatJsonStringUtf8(quotedBuf.bytes(), jsonFormatterUTF8OptionsDefault()))}\n`);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    try {
      writer.value.writeAll(letters("  resolved "));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const urlFormatter = resolution.fmtUrl(stringBuf);
    // Resolved URL is always quoted
    quotedBuf.length = 0;
    try {
      urlFormatter.writeTo(quotedBuf);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    try {
      writeFmt_IoWriterCellU8s(writer, `${displayed(formatJsonStringUtf8(quotedBuf.bytes(), jsonFormatterUTF8OptionsDefault()))}\n`);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    if (meta.integrity.tag !== TAG_UNKNOWN) {
      // Integrity is...never quoted?
      try {
        writeFmt_IoWriterCellU8s(writer, `  integrity ${displayed(meta.integrity)}\n`);
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    let group = NOTHING;
    for (const dependencyId of dependencies.all()) {
      const dep = dependenciesBuffer[dependencyId];
      let groupOfDep: Bytes;
      if (behaviorIsOptional(dep.behavior)) groupOfDep = letters("  optionalDependencies:\n");
      else if (behaviorIsProd(dep.behavior)) groupOfDep = letters("  dependencies:\n");
      else if (behaviorIsDev(dep.behavior)) groupOfDep = letters("  devDependencies:\n");
      else continue;
      if (!isSame(groupOfDep, group)) {
        try {
          writer.value.writeAll(groupOfDep);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        group = groupOfDep;
      }
      try {
        writer.value.writeAll(letters("    "));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      const dependencyName = stringSlice(dep.name, stringBuf);
      const needsQuote = mustEscapeYamlString(dependencyName);
      if (needsQuote) {
        try {
          writeFmt_IoWriterCellU8s(writer, displayed(formatJsonStringUtf8(dependencyName, jsonFormatterUTF8OptionsDefault())));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      } else {
        try {
          writer.value.writeAll(dependencyName);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      }
      try {
        writeFmt_IoWriterCellU8s(
          writer,
          ` ${displayed(formatJsonStringUtf8(stringSlice(dep.version.literal, stringBuf), jsonFormatterUTF8OptionsDefault()))}\n`,
        );
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
  }
  return true;
}

function packages_VecU8(lockfile: Lockfile, writer: Pinned<Buf>): true | ThrownInstallErrorError {
  const pkgs = lockfile.packages;
  const names = multiArrayListItemsName(pkgs);
  const resolved = multiArrayListItemsResolution(pkgs);
  const metas = multiArrayListItemsMeta(pkgs);
  if (names.length === 0) return true;
  const dependencyLists = multiArrayListItemsDependencies(pkgs);
  const resolutionsBuffer = lockfile.buffers.resolutions.all();
  const dependenciesBuffer = lockfile.buffers.dependencies.all();
  const packageCount = names.length;
  const alphabetizedNames = pinned(new Vec<u32>());
  alphabetizedNames.reserve(Math.max(packageCount - 1, 0));
  for (let item = 1; item < packageCount; item++) alphabetizedNames.push(item);
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const starts = pinned(vecOf<usize>(filled<usize>(packageCount + 1, 0)));
  // The dependencies that resolved to package `i` are `requested[starts[i]..starts[i + 1]]`.
  for (const packageId of resolutionsBuffer) if (packageId < packageCount) starts.room[packageId + 1]++;
  const end = packageCount + 1;
  for (let i = 1; i < end; i++) starts.room[i] += starts.room[i - 1];
  const requested = pinned(vecOf<u32>(filled<u32>(starts.room[packageCount], 0)));
  const cursors = pinned(starts.clone());
  for (let dependencyId = 0; dependencyId < resolutionsBuffer.length; dependencyId++) {
    const packageId = resolutionsBuffer[dependencyId];
    if (packageId < packageCount) {
      requested.room[cursors.room[packageId]] = dependencyId >>> 0;
      cursors.room[packageId]++;
    }
  }
  const requestedAs = (dependencyId: u32): Bytes => {
    const version = dependenciesBuffer[dependencyId].version;
    // Only the package.json parser gives the root's dependency on a workspace a literal, which
    // is the workspace's path.
    if (stringIsEmpty(version.literal)) {
      const x = version.value;
      if (x.kind === DependencyVersionValueKind.Workspace) {
        const workspace = x.value;
        return stringSlice(workspace, stringBuf);
      }
    }
    return stringSlice(version.literal, stringBuf);
  };
  const requestedName = (dependencyId: u32): Bytes => {
    // Yarn looks up an `npm:` alias by its name in package.json, not by the package's real name.
    const name = startsWithText(requestedAs(dependencyId), "npm:")
      ? dependenciesBuffer[dependencyId].name
      : names[resolutionsBuffer[dependencyId]];
    return stringSlice(name, stringBuf);
  };
  for (let i = 1; i < packageCount; i++) {
    sortIndices(subarray(requested.room, starts.room[i], starts.room[i + 1]), (a, b) => {
      const order = stringImmutableOrder(requestedName(a), requestedName(b));
      const order2 =
        order !== 0 ? order : dependencyVersionTagCmp(dependenciesBuffer[a].version.tag(), dependenciesBuffer[b].version.tag());
      return order2 !== 0 ? order2 : stringImmutableOrder(requestedAs(a), requestedAs(b));
    });
  }
  const alphabetizer = new Alphabetizer(rawSliceFrom(names), stringBuf, rawSliceFrom(resolved));
  sortIndicesUnstable(alphabetizedNames.all(), (a, b) => alphabetizer.order(a, b));
  const dependencies = pinned(new Vec<u32>());
  // When printing, we start at 1
  for (const alphabetizedName of alphabetizedNames.all()) {
    const resolution = resolved[alphabetizedName];
    const meta = metas[alphabetizedName];
    // The manifest's order in a fresh install, this order once loaded from bun.lock.
    const dependencyList = dependencyLists[alphabetizedName];
    dependencies.length = 0;
    const from = dependencyList.off;
    const end = dependencyList.end();
    for (let item = from; item < end; item++) dependencies.push(item);
    sortIndices(dependencies.all(), (a, b) => Dependency.cmp(stringBuf, dependenciesBuffer[a], dependenciesBuffer[b]));
    const versionFormatter = resolution.fmt(stringBuf, PathSep.Posix);
    // This prints:
    // "@babel/core@7.9.0":
    try {
      vecWriteAll(writer, letters("\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const requests = subarray(requested.room, starts.room[alphabetizedName], starts.room[alphabetizedName + 1]);
    let needsComma: boolean = false;
    for (let nth = 0; nth < requests.length; nth++) {
      const request = requests[nth];
      const name = requestedName(request);
      const versionName = requestedAs(request);
      // one key per requested spec as written
      let found: boolean = false;
      for (let i = 0; i < nth; i++) {
        const earlier = requests[i];
        if (isSame(requestedName(earlier), name) && isSame(requestedAs(earlier), versionName)) {
          found = true;
          break;
        }
      }
      if (found) continue;
      if (needsComma) {
        try {
          vecWriteAll(writer, letters(", "));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      }
      // https://github.com/yarnpkg/yarn/blob/158d96dce95313d9a00218302631cd263877d164/src/lockfile/stringify.js#L9
      const needsQuote =
        mustEscapeYamlString(name) || indexOfAny(versionName, letters(' |\t-/!:"\\,\n\r')) !== null || startsWithText(versionName, "npm:");
      if (needsQuote) {
        try {
          vecWriteAll(writer, letters('"'));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        try {
          WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
            writer,
            displayed(formatJsonStringUtf8(name, false)),
            OfBridgeVecU8AsWrite_2,
          );
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      } else {
        try {
          vecWriteAll(writer, name);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      }
      try {
        vecWriteAll(writer, letters("@"));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      if (versionName.length === 0) {
        try {
          vecWriteAll(writer, letters("^"));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        try {
          versionFormatter.writeToBuf(writer);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      } else if (needsQuote) {
        try {
          WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
            writer,
            displayed(formatJsonStringUtf8(versionName, false)),
            OfBridgeVecU8AsWrite_2,
          );
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      } else {
        try {
          vecWriteAll(writer, versionName);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      }
      if (needsQuote) {
        try {
          vecWriteAll(writer, letters('"'));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      }
      needsComma = true;
    }
    try {
      vecWriteAll(writer, letters(":\n"));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const quotedBuf = pinned(new Buf());
    // Version is always quoted
    try {
      vecWriteAll(writer, letters("  version "));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    try {
      versionFormatter.writeToBuf(quotedBuf);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    try {
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        writer,
        `${displayed(formatJsonStringUtf8(quotedBuf.bytes(), jsonFormatterUTF8OptionsDefault()))}\n`,
        OfBridgeVecU8AsWrite_2,
      );
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    try {
      vecWriteAll(writer, letters("  resolved "));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const urlFormatter = resolution.fmtUrl(stringBuf);
    // Resolved URL is always quoted
    quotedBuf.length = 0;
    try {
      urlFormatter.writeTo(quotedBuf);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    try {
      WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
        writer,
        `${displayed(formatJsonStringUtf8(quotedBuf.bytes(), jsonFormatterUTF8OptionsDefault()))}\n`,
        OfBridgeVecU8AsWrite_2,
      );
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    if (meta.integrity.tag !== TAG_UNKNOWN) {
      // Integrity is...never quoted?
      try {
        WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
          writer,
          `  integrity ${displayed(meta.integrity)}\n`,
          OfBridgeVecU8AsWrite_2,
        );
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
    let group = NOTHING;
    for (const dependencyId of dependencies.all()) {
      const dep = dependenciesBuffer[dependencyId];
      let groupOfDep: Bytes;
      if (behaviorIsOptional(dep.behavior)) groupOfDep = letters("  optionalDependencies:\n");
      else if (behaviorIsProd(dep.behavior)) groupOfDep = letters("  dependencies:\n");
      else if (behaviorIsDev(dep.behavior)) groupOfDep = letters("  devDependencies:\n");
      else continue;
      if (!isSame(groupOfDep, group)) {
        try {
          vecWriteAll(writer, groupOfDep);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
        group = groupOfDep;
      }
      try {
        vecWriteAll(writer, letters("    "));
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
      const dependencyName = stringSlice(dep.name, stringBuf);
      const needsQuote = mustEscapeYamlString(dependencyName);
      if (needsQuote) {
        try {
          WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
            writer,
            displayed(formatJsonStringUtf8(dependencyName, jsonFormatterUTF8OptionsDefault())),
            OfBridgeVecU8AsWrite_2,
          );
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      } else {
        try {
          vecWriteAll(writer, dependencyName);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromErrorError(e.error));
        }
      }
      try {
        WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
          writer,
          ` ${displayed(formatJsonStringUtf8(stringSlice(dep.version.literal, stringBuf), jsonFormatterUTF8OptionsDefault()))}\n`,
          OfBridgeVecU8AsWrite_2,
        );
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromErrorError(e.error));
      }
    }
  }
  return true;
}

const OUT: Bytes = kept(letters("node_modules/.bun\u0000"));

const RESOLVE_NODE_LINKER_Z: Bytes = zStrFromSliceWithNul(OUT);

const ZERO_HASH: Bytes = zeros(32);

export class Lockfile {
  constructor(
    /** The version of the lockfile format, intended to prevent data corruption for format changes. */
    public format: FormatVersion,
    public textLockfileVersion: Version,
    readonly metaHash: Inline<Bytes, 32>,
    /** `hashedRows` after and before `convertWindowsPaths`, line for line, while the file has the old spelling. */
    public convertedRows: Gc<Ref<[Pinned<Buf>, Pinned<Buf>]>> | null,
    readonly packages: Inline<Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>>,
    readonly buffers: Inline<Pinned<Buffers>>,
    /**
     * name -> PackageID || [*]PackageID
     * Not for iterating.
     */
    readonly packageIndex: Inline<Pinned<HashMap<u64, Entry, IdentityContext<u64>, typeof OfIdentityContextU64>>>,
    readonly stringPool: Inline<Pinned<StringPool>>,
    readonly scratch: Inline<Pinned<Scratch>>,
    readonly scripts: Inline<Pinned<Scripts>>,
    readonly workspacePaths: Inline<Pinned<ArrayHashMap<u64, SemverStringString, ArrayIdentityContextU64>>>,
    readonly workspaceVersions: Inline<Pinned<ArrayHashMap<u64, VersionType<u64>, ArrayIdentityContextU64>>>,
    /** Name hashes of the self-contained workspaces, from the manifests. Not saved. */
    readonly selfContainedWorkspaces: Inline<Pinned<ArrayHashMap<u64, true, ArrayIdentityContextU64>>>,
    /**
     * The workspaces that are reached through a symlink. They are found on disk while the
     * workspaces' package.json files are parsed, and are not saved in the lockfile.
     */
    readonly linkedMembers: Inline<Pinned<LinkedMembers>>,
    /**
     * Optional because `trustedDependencies` in package.json might be an
     * empty list or it might not exist
     */
    public trustedDependencies: Pinned<ArrayHashMap<u32, Bytes, ArrayIdentityContext>> | null,
    readonly patchedDependencies: Inline<Pinned<ArrayHashMap<u64, PatchedDep, ArrayIdentityContextU64>>>,
    readonly overrides: Inline<Pinned<OverrideMap>>,
    readonly catalogs: Inline<Pinned<CatalogMap>>,
    readonly packageExtensions: Inline<Pinned<PackageExtensions>>,
    public savedConfigVersion: ConfigVersion | null,
    /**
     * `packages.len()` at the moment lockfile load (including npm/pnpm/yarn
     * migration) finished. Packages with `id < this` were carried in from a
     * lockfile and represent a user-pinned resolution; packages with
     * `id >= this` were appended by manifest fetches in the current
     * resolve session. See `findPackageId` for when a range shares one of
     * them. Set by `markLoadedPackages`; 0 without a lockfile.
     *
     * Runtime-only — never serialised.
     */
    public loadedPackageCount: u32,
    /** Packages that a row other than a weak peer (`isWeakPeer`) resolved to at load. */
    readonly heldAtLoad: Inline<Pinned<DynamicBitSet>>,
    /**
     * Packages that were appended for a dependency on one exact version. A wider range may share
     * such a package even when the range would pick a higher major version on its own.
     * Runtime-only, sized lazily.
     */
    readonly exactPinned: Inline<Pinned<DynamicBitSet>>,
    /** Packages that so far only rows inside a bundle resolve to. Runtime-only, sized lazily. */
    readonly onlyBundled: Inline<Pinned<DynamicBitSet>>,
  ) {}

  become(other: Lockfile): void {
    this.format = other.format;
    this.textLockfileVersion = other.textLockfileVersion;
    put32(this.metaHash, 0, other.metaHash);
    this.convertedRows = other.convertedRows;
    this.packages.become(other.packages);
    this.buffers.become(other.buffers);
    this.packageIndex.become(other.packageIndex);
    this.stringPool.become(other.stringPool);
    this.scratch.become(other.scratch);
    this.scripts.become(other.scripts);
    this.workspacePaths.become(other.workspacePaths);
    this.workspaceVersions.become(other.workspaceVersions);
    this.selfContainedWorkspaces.become(other.selfContainedWorkspaces);
    this.linkedMembers.become(other.linkedMembers);
    this.trustedDependencies = other.trustedDependencies;
    this.patchedDependencies.become(other.patchedDependencies);
    this.overrides.become(other.overrides);
    this.catalogs.become(other.catalogs);
    this.packageExtensions.become(other.packageExtensions);
    this.savedConfigVersion = other.savedConfigVersion;
    this.loadedPackageCount = other.loadedPackageCount;
    this.heldAtLoad.become(other.heldAtLoad);
    this.exactPinned.become(other.exactPinned);
    this.onlyBundled.become(other.onlyBundled);
  }

  swapWith(other: Lockfile): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  moved(): Lockfile {
    return new Lockfile(
      this.format,
      this.textLockfileVersion,
      this.metaHash.slice(),
      this.convertedRows,
      this.packages.moved(),
      this.buffers.moved(),
      this.packageIndex.moved(),
      this.stringPool.moved(),
      this.scratch.moved(),
      this.scripts.moved(),
      this.workspacePaths.moved(),
      this.workspaceVersions.moved(),
      this.selfContainedWorkspaces.moved(),
      this.linkedMembers.moved(),
      this.trustedDependencies,
      this.patchedDependencies.moved(),
      this.overrides.moved(),
      this.catalogs.moved(),
      this.packageExtensions.moved(),
      this.savedConfigVersion,
      this.loadedPackageCount,
      this.heldAtLoad.moved(),
      this.exactPinned.moved(),
      this.onlyBundled.moved(),
    );
  }

  packageExtensionKey(id: u32): u64 {
    "use inline";
    return builderStringHash(dedupeLabel(this, id).bytes());
  }

  packageExtensionRow(wanted: Pinned<Wanted>, log: Log): Dependency {
    const edge = wanted.edge;
    const stringBuf = pinned(this.stringBuf());
    const name = stringBuf.appendWithHash(edge.name, edge.nameHash);
    const literal = stringBuf.append(edge.literal);
    const sliced = stringSliced(literal, this.buffers.stringBytes.bytes());
    const nameHash = edge.nameHash;
    const behavior = wanted.behavior;
    const version =
      parseWithTag(name, edge.nameHash, sliced.slice, dependencyVersionTagInfer(trimLiteral(sliced.slice)), sliced, log, null) ??
      DependencyVersion.default();
    return new Dependency(nameHash, name, version, behavior);
  }

  /**
   * Appends what's applied now to `now`, and the dependencies that need resolving to
   * `unresolved`. Returns true if anything changed.
   */
  extendPackage(
    rules: Lasting<Rule[]>,
    applied: Lasting<Applied[]>,
    log: Log,
    id: u32,
    now: Pinned<Vec<Applied>>,
    unresolved: Pinned<Vec<u32>>,
  ): boolean {
    const resolution = pinned(multiArrayListItemsResolution(this.packages)[id].copy());
    if (resolution.tag !== TAG_Npm) return false;
    const wanted = pinned(
      Wanted.of(rules, multiArrayListItemsNameHash(this.packages)[id], resolution.npm().version, this.buffers.stringBytes.bytes()),
    );
    if (wanted.length === 0 && applied.length === 0) return false;
    const package_ = this.packageExtensionKey(id);
    if (wanted.length === 0 && !applied.some(x => x.first === package_)) return false;
    const slice = multiArrayListItemsDependencies(this.packages)[id];
    const { off, len } = slice;
    const rows = pinned(roomy<[Pinned<Dependency>, u32]>(len + wanted.length));
    let changed: boolean = false;
    const end = off + len;
    for (let i = off; i < end; i++) {
      let row: Pinned<Dependency> = this.buffers.dependencies.room[i].clone();
      let resolved: u32 = this.buffers.resolutions.room[i];
      const nameHash = row.nameHash;
      const isPeer = behaviorIsPeer(row.behavior);
      const all = wanted.all();
      let rule: Pinned<Wanted> | null = null;
      for (const item of all) {
        if (item.isFor(nameHash, row.behavior)) {
          rule = item;
          break;
        }
      }
      if (rule !== null) rule.found = true;
      const kind = behaviorIsPeer(row.behavior) ? Kind.Peer : Kind.Dependency;
      const applied2 = new Applied(package_, nameHash, kind);
      if (applied.some(other => other.equals(applied2))) {
        if (rule === null) {
          changed = true;
          continue;
        }
        if (!rule.isRow(row, this.buffers.stringBytes.bytes())) {
          row = this.packageExtensionRow(rule, log);
          resolved = invalid_package_id;
          changed = true;
        }
        now.push(new Applied(package_, nameHash, kind));
      } else if (isPeer) {
        // The package's own row wins. All a rule can do to it is make the peer optional.
        const isOptional = (row.behavior & BEHAVIOR_OPTIONAL) !== 0;
        const applied2 = new Applied(package_, nameHash, Kind.OptionalPeer);
        const madeOptional = applied.some(other => other.equals(applied2));
        if (rule !== null && (rule.behavior & BEHAVIOR_OPTIONAL) !== 0) {
          if (madeOptional || !isOptional) {
            row.behavior |= BEHAVIOR_OPTIONAL;
            changed ||= !isOptional;
            now.push(new Applied(package_, nameHash, Kind.OptionalPeer));
          }
        } else if (madeOptional) {
          row.behavior &= ~BEHAVIOR_OPTIONAL & 255;
          changed = true;
        }
      }
      rows.push([row, resolved]);
    }
    for (const item of wanted.all()) {
      if (item.found) continue;
      // One row for a name, as in `Package.fromNpm`.
      if (
        rows.all().some(([row]) => {
          return row.nameHash === item.edge.nameHash;
        })
      ) {
        continue;
      }
      const row = pinned(this.packageExtensionRow(item, log));
      now.push(new Applied(package_, row.nameHash, behaviorIsPeer(row.behavior) ? Kind.Peer : Kind.Dependency));
      rows.push([row, invalid_package_id]);
      changed = true;
    }
    if (!changed) return false;
    // The rows are rewritten at the end of the buffer. `cleanWithLogger` drops the old ones.
    const { dependencies, resolutions } = this.buffers;
    // Rows at the end are overwritten in place only if no rule was applied before. Then every
    // old row keeps its index, so the trees and slices loaded from the lockfile stay valid.
    if (applied.length === 0 && off + len === dependencies.length) {
      dependencies.truncate(off);
      resolutions.truncate(off);
    }
    const off2 = dependencies.length;
    const rowsLen = rows.length;
    const dependencys = rows.all();
    for (const [row, resolved] of dependencys) {
      // An optional peer isn't resolved here. It waits for another package to install it.
      if (resolved === invalid_package_id && !behaviorIsOptionalPeer(row.behavior)) unresolved.push(dependencies.length);
      dependencies.push(row);
      resolutions.push(resolved);
    }
    const next = ExternalSlice.new<Pinned<Dependency>>(off2, rowsLen);
    multiArrayListItemsDependenciesMut(this.packages)[id] = next;
    const next2 = ExternalSlice.new<u32>(off2, rowsLen);
    multiArrayListItemsResolutionsMut(this.packages)[id] = next2;
    return true;
  }

  /** For a migration that added the rows itself. */
  recordPackageExtensions(id: u32, added: Lasting<[u64, Kind][]>): void {
    if (added.length === 0 || multiArrayListItemsResolution(this.packages)[id].tag !== TAG_Npm) return;
    const package_ = this.packageExtensionKey(id);
    for (const [nameHash, kind] of added) this.packageExtensions.record(new Applied(package_, nameHash, kind));
  }

  /**
   * Used when migrating from pnpm-lock.yaml, which doesn't say which dependencies came from
   * `packageExtensions`. `added` lists the ones that the package's manifest doesn't declare, as
   * `(package, name hash, is peer)`. Each one gets the extension's range, keeps its resolved
   * version, and is recorded as added by an extension.
   */
  recordMigratedPackageExtensions(log: Log, added: Lasting<[u32, u64, boolean][]>): void {
    "use cold";
    const rules = pinned(this.packageExtensions.rules.taken());
    for (const [id, nameHash, isPeer] of added) this.recordMigratedPackageExtension(rules.all(), log, id, nameHash, isPeer);
    this.packageExtensions.rules.become(rules);
  }

  recordMigratedPackageExtension(rules: Lasting<Rule[]>, log: Log, id: u32, nameHash: u64, isPeer: boolean): void {
    const wanted = pinned(
      Wanted.of(
        rules,
        multiArrayListItemsNameHash(this.packages)[id],
        multiArrayListItemsResolution(this.packages)[id].npm().version,
        this.buffers.stringBytes.bytes(),
      ),
    );
    const slice = multiArrayListItemsDependencies(this.packages)[id];
    const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([slice.off, (slice.off + slice.len) >>> 0]);
    const from = lent.value[0];
    const end = lent.value[1];
    let at2: usize | null = null;
    for (let item = from; item < end; item++) {
      const row = this.buffers.dependencies.room[item];
      if (row.nameHash === nameHash && behaviorIsPeer(row.behavior) === isPeer) {
        at2 = item;
        break;
      }
    }
    const wanted2 = wanted.all().find(item => item.edge.nameHash === nameHash && behaviorIsPeer(item.behavior) === isPeer) ?? null;
    if (!(wanted2 !== null && at2 !== null)) return;
    const version = pinned(this.packageExtensionRow(wanted2, log)).version;
    // Leave the dependency alone if an override resolved it outside the extension's range.
    const buf = this.buffers.stringBytes.bytes();
    const resolution = multiArrayListItemsResolution(this.packages);
    const at = this.buffers.resolutions.room[at2];
    const resolved = at < resolution.length ? resolution[at] : null;
    const range = version.tryNpm();
    const isInRange =
      range !== null && (resolved === null || (resolved.tag === TAG_Npm && range.version.satisfies(resolved.npm().version, buf, buf)));
    if (!isInRange || (resolved === null && !isPeer)) return;
    this.buffers.dependencies.room[at2].version = version;
    const kind = isPeer ? Kind.Peer : Kind.Dependency;
    const package_ = this.packageExtensionKey(id);
    this.packageExtensions.record(new Applied(package_, nameHash, kind));
  }

  isEmpty(): boolean {
    return (
      this.packages.len === 0 ||
      (this.packages.len === 1 &&
        pinned(
          new Package<u64>(
            this.packages.name.room[0],
            this.packages.nameHash.room[0],
            this.packages.resolution.room[0].copy(),
            this.packages.dependencies.room[0],
            this.packages.resolutions.room[0],
            this.packages.meta.room[0].copy(),
            this.packages.bin.room[0],
            this.packages.scripts.room[0],
          ),
        ).resolutions.len === 0)
    );
  }

  loadFromCwd<ATTEMPT_LOADING_FROM_OTHER_LOCKFILE extends Exact<boolean>>(
    manager: PackageManager | null,
    log: Log,
    attemptLoadingFromOtherLockfile: ATTEMPT_LOADING_FROM_OTHER_LOCKFILE,
  ): LoadResult {
    const cwd = FileSystem.get().topLevelDir();
    return this.loadFromDir(fdCwd(), cwd, manager, log, attemptLoadingFromOtherLockfile);
  }

  loadFromDir<ATTEMPT_LOADING_FROM_OTHER_LOCKFILE extends Exact<boolean>>(
    dir: Fd,
    dirPath: Bytes,
    manager: PackageManager | null,
    log: Log,
    attemptLoadingFromOtherLockfile: ATTEMPT_LOADING_FROM_OTHER_LOCKFILE,
  ): LoadResult {
    "use inline";
    const result = this.readFromDir(attemptLoadingFromOtherLockfile, dir, dirPath, manager, log);
    if (result.kind === LoadResultKind.Ok) {
      this.convertWindowsPaths(dir);
      resultUnwrapOrOom_UnitAllocError(true);
      this.rebaseFolderDependencies();
      resultUnwrapOrOom_UnitAllocError(true);
    }
    return result;
  }

  /**
   * Reads bun.lock or bun.lockb. If neither exists, reads another package manager's lockfile to
   * migrate from.
   */
  readFromDir(attemptLoadingFromOtherLockfile: boolean, dir: Fd, dirPath: Bytes, manager: PackageManager | null, log: Log): LoadResult {
    let opened: [Pinned<File>, LockfileFormat] | null = null as [Pinned<File>, LockfileFormat] | null;
    let openedLives = true;
    try {
      const all: Lasting<LockfileFormat[]> = [LockfileFormat.Text, LockfileFormat.Binary];
      for (const format of all) {
        const file = caught((): Pinned<File> => File.openat(dir, lockfileFormatFilename(format), RDONLY, 0), ThrownSysErrorError);
        if (!(file instanceof ThrownSysErrorError)) {
          if (openedLives) {
            if (opened !== null) opened[0].drop();
          }
          opened = [file, format];
          openedLives = true;
          break;
        }
        if (file instanceof ThrownSysErrorError) {
          const err = file.error;
          if (err.errno !== 2 + 0) return LoadResultErr.of(LoadStep.OpenFile, errorFromSysErrorError(err), format);
        }
      }
      const file2 = opened;
      if (file2 === null) {
        if (attemptLoadingFromOtherLockfile && manager !== null) return detectAndLoadOtherLockfile(this, dir, dirPath, manager, log);
        return { kind: LoadResultKind.NotFound };
      }
      const [file, lockfileFormat] = file2;
      openedLives = false;
      try {
        const result = caught((): Pinned<Buf> => file.readToEnd(), ThrownSysErrorError);
        if (result instanceof ThrownSysErrorError) {
          return LoadResultErr.of(LoadStep.ReadFile, errorFromSysErrorError(result.error), lockfileFormat);
        }
        const bytes = result;
        if (lockfileFormat === LockfileFormat.Text) {
          const source = pinned(Source.initPathString(letters("bun.lock"), bytes.bytes()));
          const packageJson = parsedJsonParsePackageJson(source, log);
          if (packageJson instanceof ThrownParsersErrorError) {
            return LoadResultErr.of(LoadStep.ParseFile, errorFromParsersErrorError(packageJson.error), lockfileFormat);
          }
          const result = parseIntoBinaryLockfile(this, packageJson.root, source, log, manager !== null ? manager : null);
          if (result instanceof ThrownLockParseError) {
            const e = result.error;
            if (e === ParseError.OutOfMemory) unreachable();
            return LoadResultErr.of(LoadStep.ParseFile, errorFromLockParseError(e), lockfileFormat);
          }
          textLockfileInc();
          return { kind: LoadResultKind.Ok, value: new LoadResultOk(Migrated.None, SerializerLoadResult.default(), lockfileFormat) };
        }
        return this.loadFromBytes(manager !== null ? manager : null, bytes, log);
      } finally {
        file.drop();
      }
    } finally {
      if (openedLives) {
        if (opened !== null) opened[0].drop();
      }
    }
  }

  /** For a package that `Package.fromNpm` just made. Returns it with its new rows. */
  extendNewPackage(log: Log, id: u32): Package<u64> {
    "use cold";
    const rules = pinned(this.packageExtensions.rules.taken());
    const now = pinned(new Vec<Applied>());
    // The caller walks every row of a new package.
    const room = pinned(new Vec<u32>());
    const extended = this.extendPackage(rules.all(), [], log, id, now, room);
    this.packageExtensions.rules.become(rules);
    for (const applied of now.all()) this.packageExtensions.record(applied);
    return new Package<u64>(
      this.packages.name.room[id],
      this.packages.nameHash.room[id],
      this.packages.resolution.room[id].copy(),
      this.packages.dependencies.room[id],
      this.packages.resolutions.room[id],
      this.packages.meta.room[id].copy(),
      this.packages.bin.room[id],
      this.packages.scripts.room[id],
    ).copy();
  }

  /**
   * Applies the rules to a lockfile loaded from disk. If anything changed, returns the rows to
   * resolve and the rows that no rule adds anymore, as `(packageExtensionKey, name hash)`.
   */
  reconcilePackageExtensions(log: Log): [Pinned<Vec<u32>>, Pinned<Vec<[u64, u64]>>] | null {
    "use cold";
    const old = pinned(this.packageExtensions.moved());
    this.packageExtensions.become(PackageExtensions.default());
    const { rules, applied } = old;
    const now = pinned(roomy<Applied>(applied.length));
    const unresolved = pinned(new Vec<u32>());
    let changed: boolean = false;
    const end = this.packages.len >>> 0;
    for (let id = 0; id < end; id++) {
      const more = this.extendPackage(rules.all(), applied.all(), log, id, now, unresolved);
      changed ||= more;
    }
    // If there are fewer, a record belonged to a package that's no longer in the lockfile.
    changed ||= now.length !== applied.length;
    const all = applied.all();
    const removed = pinned(new Vec<[u64, u64]>());
    for (const item of all) {
      if (!(item.third !== Kind.OptionalPeer && !now.all().some(other => other.equals(item)))) continue;
      removed.push([item.first, item.second]);
    }
    this.packageExtensions.become(new PackageExtensions(rules.moved(), now.moved()));
    return changed ? [unresolved, removed] : null;
  }

  /** For `cleanWithLogger`: keeps the records of the packages that are still in the lockfile. */
  keepPackageExtensionsOf(old: Lockfile): void {
    "use cold";
    const end = this.packages.len >>> 0;
    for (let id = 0; id < end; id++) {
      if (multiArrayListItemsResolution(this.packages)[id].tag !== TAG_Npm) continue;
      const package_ = this.packageExtensionKey(id);
      for (const item of old.packageExtensions.applied.all()) {
        if (item.first !== package_) continue;
        this.packageExtensions.applied.push(item);
      }
    }
  }

  loadFromBytes(pm: PackageManager | null, buf: Pinned<Buf>, log: Log): LoadResult {
    const stream = FixedBufferStreamVecU8.new(buf);
    this.format = formatVersionCurrent();
    this.scripts.become(Scripts.default());
    this.trustedDependencies = null;
    this.workspacePaths.become(
      ArrayHashMap.default2<u64, SemverStringString, ArrayIdentityContextU64, typeof ArrayIdentityContextU64>(ArrayIdentityContextU64),
    );
    this.workspaceVersions.become(
      ArrayHashMap.default2<u64, VersionType<u64>, ArrayIdentityContextU64, typeof ArrayIdentityContextU64>(ArrayIdentityContextU64),
    );
    this.selfContainedWorkspaces.become(
      ArrayHashMap.default2<u64, true, ArrayIdentityContextU64, typeof ArrayIdentityContextU64>(ArrayIdentityContextU64),
    );
    this.overrides.become(OverrideMap.default());
    this.catalogs.become(CatalogMap.default());
    this.packageExtensions.become(PackageExtensions.default());
    this.patchedDependencies.become(
      ArrayHashMap.default2<u64, PatchedDep, ArrayIdentityContextU64, typeof ArrayIdentityContextU64>(ArrayIdentityContextU64),
    );
    const linkWorkspacePackages = pm === null || pm.options.linkWorkspacePackages;
    const r = load(this, stream, log, pm);
    if (r instanceof ThrownInstallErrorError) return LoadResultErr.of(LoadStep.ParseFile, r.error, LockfileFormat.Binary);
    this.tagWorkspaceLinks(linkWorkspacePackages);
    return { kind: LoadResultKind.Ok, value: new LoadResultOk(Migrated.None, r, LockfileFormat.Binary) };
  }

  /** The entries of `packageExtensions` in bun.lock, one line each, sorted. */
  packageExtensionLines(): Vec<Pinned<Buf>> {
    "use cold";
    const buf = this.buffers.stringBytes.bytes();
    const applied = this.packageExtensions.applied;
    const { hoistedDependencies: hoisted, resolutions } = this.buffers;
    const lines = pinned(new Vec<Pinned<Buf>>());
    const end = this.packages.len;
    for (let id = 0; id < end; id++) {
      if (multiArrayListItemsResolution(this.packages)[id].tag !== TAG_Npm) continue;
      const label = pinned(dedupeLabel(this, id >>> 0));
      const package_ = builderStringHash(label.bytes());
      if (!applied.all().some(x => x.first === package_)) continue;
      // bun.lock's `packages` only lists packages that are in an install tree.
      if (!hoisted.all().some(x => resolutions.room[x] === id)) continue;
      const rows = multiArrayListItemsDependencies(this.packages)[id].get(this.buffers.dependencies.all());
      const line = pinned(new Buf());
      const kinds: Lasting<[Kind, string][]> = [KINDS[0], KINDS[1], KINDS[2]];
      for (const [kind, key] of kinds) {
        const names = pinned(new Vec<Bytes>());
        for (const row of rows) {
          if (behaviorIsPeer(row.behavior) !== (kind !== Kind.Dependency)) continue;
          const applied2 = new Applied(package_, row.nameHash, kind);
          if (!applied.all().some(other => other.equals(applied2))) continue;
          names.push(stringSlice(row.name, buf));
        }
        if (names.length === 0) continue;
        sortSliceUnstableBy<Bytes>(names.all(), (a, b) => orderOfBytes(a, b));
        let x: true | null;
        if (line.length === 0) {
          line.addText(displayed(formatJsonStringUtf8(label.bytes(), jsonFormatterUTF8OptionsDefault())));
          line.addShort(0x7b203an, 3);
          x = true;
        } else {
          line.add(letters(","));
          x = true;
        }
        line.addShort(0x2220n, 2);
        line.addText(key);
        line.addShort(0x5b203a22n, 4);
        const bytess = names.all();
        for (let i = 0; i < bytess.length; i++) {
          const name = bytess[i];
          const formatter = new Formatter();
          formatJsonStringUtf8(name, jsonFormatterUTF8OptionsDefault()).fmt(formatter);
          line.addText(i === 0 ? "" : ", ");
          line.addText(formatter.text);
        }
        line.push(ch("]"));
      }
      if (line.length !== 0) {
        line.addShort(0xa2c7d20n, 4);
        lines.push(line);
      }
    }
    sortSliceUnstableBy<Pinned<Buf>>(lines.all(), (a, b) => orderOfBytes(a.bytes(), b.bytes()));
    return lines.moved();
  }

  /** Older versions wrote `\`. `dir` is the project. */
  convertWindowsPaths(dir: Fd): void {
    const packagesLen = this.packages.len;
    let asStored: [Pinned<Buf>, Pinned<Vec<u32>>] | null = null;
    // An install resolves the members again, so the hash has `/` for them.
    const all: Lasting<boolean[]> = [true, false];
    for (const isMember of all) {
      for (let id = 0; id < packagesLen; id++) {
        const resolution = pinned(multiArrayListItemsResolution(this.packages)[id].copy());
        let stored: [u64];
        let tagged: (a: [u64]) => TaggedValue;
        if (resolution.tag === TAG_Workspace && isMember) {
          stored = resolution.workspace();
          tagged = (a: [u64]): TaggedValue => {
            return { kind: TaggedValueKind.Workspace, value: a };
          };
        } else if (resolution.tag === TAG_Folder && !isMember) {
          stored = resolution.folder();
          tagged = (a: [u64]): TaggedValue => {
            return { kind: TaggedValueKind.Folder, value: a };
          };
        } else if (resolution.tag === TAG_Symlink && !isMember) {
          stored = resolution.symlink();
          tagged = (a: [u64]): TaggedValue => {
            return { kind: TaggedValueKind.Symlink, value: a };
          };
        } else {
          continue;
        }
        if (!containsChar(this.str(stored), ch("\\"))) continue;
        let path = this.convertWindowsPath(dir, stored);
        if (path === null && resolution.tag === TAG_Folder && !this.isTrustedFolderPackage(id >>> 0))
          path = this.convertWindowsPath(null, stored);
        if (path === null) continue;
        if (!isMember && asStored === null) {
          const order = pinned(this.hashOrder(packagesLen));
          asStored = [this.hashedRows(order.all()), order];
        }
        const next = pinned(ResolutionType.init(tagged(path)));
        multiArrayListItemsResolutionMut(this.packages)[id] = next;
      }
    }
    this.convertedRows = asStored !== null ? boxed([this.hashedRows(asStored[1].all()), asStored[0]]) : null;
    const end = this.workspacePaths.count();
    for (let i = 0; i < end; i++) {
      const stored = this.workspacePaths.getValues<[u64], Vec<SemverStringString>, [u64]>()[i];
      const path = this.convertWindowsPath(dir, stored);
      if (path !== null) this.workspacePaths.valuesMut()[i] = path;
    }
    const end2 = this.buffers.dependencies.length;
    for (let id = 0; id < end2; id++) {
      const x = this.buffers.dependencies.room[id].version.value;
      if (x.kind === DependencyVersionValueKind.Workspace) {
        const stored = x.value;
        const path = this.convertWindowsPath(dir, stored);
        if (path !== null) {
          this.buffers.dependencies.room[id].version = this.buffers.dependencies.room[id].version.withValue({
            kind: DependencyVersionValueKind.Workspace,
            value: path,
          });
        }
      }
    }
  }

  /** `null` if `stored` stays, as it does when `dir` has something of that name. */
  convertWindowsPath(dir: Fd | null, stored: SemverStringString): SemverStringString | null {
    const path = this.str(stored);
    const spelling = dir !== null ? existingSpelling(dir, path) : fromPortable(path);
    if (spelling.kind === CowKind.Borrowed) return null;
    const converted = spelling.value;
    return this.stringBuf().append(converted.bytes());
  }

  /**
   * The stored literal is relative to the package. `Package.parse` also rebases the
   * dependencies of local packages.
   */
  rebaseFolderDependencies(): void {
    const pkgs = this.packages;
    const all = multiArrayListItemsResolution(pkgs);
    const dependencies = multiArrayListItemsDependencies(pkgs);
    const count = Math.min(all.length, dependencies.length);
    for (let i = 0; i < count; i++) {
      const pkgResolution = all[i];
      const pkgDependencies = dependencies[i];
      let pkgDir: SemverStringString;
      if (pkgResolution.tag === TAG_Root) pkgDir = [0n];
      else if (pkgResolution.tag === TAG_Workspace) pkgDir = pkgResolution.workspace();
      else if (pkgResolution.tag === TAG_Folder) pkgDir = pkgResolution.folder();
      else continue;
      for (const dep of pkgDependencies.mut(this.buffers.dependencies.all())) {
        const isLink = dep.version.tag() === DependencyVersionTag.Symlink;
        if (dep.version.tag() !== DependencyVersionTag.Folder && !isLink) continue;
        const buf = this.buffers.stringBytes.bytes();
        const literal = stringSliced(dep.version.literal, buf);
        const withTag = parseWithTag(dep.name, dep.nameHash, literal.slice, dep.version.tag(), literal, null, null);
        if (!(
          withTag !== null &&
          (withTag.value.kind === DependencyVersionValueKind.Symlink || withTag.value.kind === DependencyVersionValueKind.Folder)
        ))
          continue;
        const declared = withTag.value.value;
        const declaredPath = stringSlice(declared, buf);
        if (isLink && !isLinkPath(declaredPath)) continue;
        const relative = folderRelativeToTopLevelDir(stringSlice(pkgDir, buf), declaredPath);
        if (relative === null) continue;
        const relative2 = relative.asSlice();
        const stringBuf = pinned(new SemverStringBuf(this.buffers.stringBytes, this.stringPool));
        let dependencyVersionValue: DependencyVersionValue;
        if (isLink) {
          const path = linkPathForLockfile(relative2);
          dependencyVersionValue = { kind: DependencyVersionValueKind.Symlink, value: stringBuf.append(cowDeref_U8s(path)) };
        } else {
          dependencyVersionValue = { kind: DependencyVersionValueKind.Folder, value: stringBuf.append(relative2) };
        }
        dep.version = dep.version.withValue(dependencyVersionValue);
      }
    }
  }

  isResolvedDependencyDisabled(
    depId: u32,
    features: Features,
    meta: Pinned<Meta>,
    cpu: Architecture,
    os: OperatingSystem,
    libc: Libc,
  ): boolean {
    const dep = this.buffers.dependencies.room[depId];
    return meta.isDisabled(cpu, os, libcForDependency(libc, dep.behavior)) || !behaviorIsPlaced(dep.behavior, features);
  }

  resolveCatalogDependency(dep: Pinned<Dependency>): DependencyVersion | null {
    const x = dep.version.value;
    if (x.kind !== DependencyVersionValueKind.Catalog) return dep.version.clone();
    const catalogName = x.value;
    const catalogDep = this.catalogs.get(this, catalogName, dep.name);
    if (catalogDep === null) return null;
    return catalogDep.version;
  }

  /** Is this a direct dependency of the workspace root package.json? */
  isWorkspaceRootDependency(id: u32): boolean {
    return multiArrayListItemsDependencies(this.packages)[0].contains(id);
  }

  /**
   * Returns `null` for git, tarball and unversioned workspace packages, which have no version to
   * compare.
   */
  packageVersion(id: u32): VersionType<u64> | null {
    const resolution = multiArrayListItemsResolution(this.packages)[id];
    if (resolution.tag === TAG_Npm) return resolution.npm().version;
    if (resolution.tag === TAG_Workspace) {
      return this.workspaceVersions.get_2(multiArrayListItemsNameHash(this.packages)[id], ownHash3, ownEql2);
    }
    return null;
  }

  /**
   * Returns true for an optional peer, and for a peer without an override that's bound to a
   * version outside its range.
   */
  isWeakPeer(id: u32, target: u32): boolean {
    const dependency = this.buffers.dependencies.room[id];
    if (!behaviorIsPeer(dependency.behavior) || behaviorIsOptionalPeer(dependency.behavior)) return behaviorIsPeer(dependency.behavior);
    const buf = this.buffers.stringBytes.bytes();
    const range = this.catalogs.resolveRange(buf, dependency);
    const npm = range.tryNpm();
    return (
      npm !== null &&
      isSomeAnd(this.packageVersion(target), packageVersion => !npm.version.satisfies(packageVersion, buf, buf)) &&
      !this.isOverriddenDependency(id)
    );
  }

  /** Is `id` a direct dependency of one of the `targets` workspaces? */
  isDependencyOfWorkspaceIn(targets: Lasting<UpdateTargetWorkspace[]>, id: u32): boolean {
    const pkgId = this.getWorkspacePkgIfWorkspaceDep(id);
    if (pkgId === invalid_package_id) return false;
    const isRoot = multiArrayListItemsResolution(this.packages)[pkgId].tag === TAG_Root;
    const hash = multiArrayListItemsNameHash(this.packages)[pkgId];
    const name = stringSlice(multiArrayListItemsName(this.packages)[pkgId], this.buffers.stringBytes.bytes());
    return targets.some(x => x.matches(isRoot, hash, name));
  }

  /**
   * Is this a direct dependency of any workspace (including workspace root)?
   * TODO make this faster by caching the workspace package ids
   */
  isWorkspaceDependency(id: u32): boolean {
    return this.getWorkspacePkgIfWorkspaceDep(id) !== invalid_package_id;
  }

  /**
   * Returns the packages with this name, highest version first (see `getOrPutId`). Empty if
   * there are none.
   */
  packagesNamed(nameHash: u64): Lasting<u32[]> {
    "use inline";
    const packageIndexEntry = this.packageIndex.get(nameHash, identityContextCtxHash_U64, identityContextCtxEql_U64);
    return packageIndexEntry !== null ? entryAsSlice(packageIndexEntry) : [];
  }

  packageSatisfying(nameHash: u64, version: DependencyVersion, accept: (a: u32) => boolean): u32 | null {
    "use inline";
    return resolvePeerDepByRange(
      version,
      nameHash,
      this.packageIndex,
      multiArrayListItemsResolution(this.packages),
      this.buffers.stringBytes.bytes(),
      accept,
    );
  }

  /**
   * Returns a patched npm package that `version` still allows. `bun update` keeps dependencies
   * on it.
   */
  patchedPackageSatisfying(nameHash: u64, version: DependencyVersion): u32 | null {
    if (this.patchedDependencies.count() === 0) return null;
    return this.packageSatisfying(nameHash, version, id => {
      const label = pinned(dedupeLabel(this, id));
      return this.patchedDependencies.containsU64(builderStringHash(label.bytes()));
    });
  }

  /** `null` for the edges `enqueueDependencyToRoot` appends outside of any package. */
  getParentPkgOfDependency(id: u32): u32 | null {
    const all = multiArrayListItemsDependencies(this.packages);
    const position = positionFrom(0, all.length, i => all[i].contains(id));
    return position !== null ? position >>> 0 : null;
  }

  hasEqualRootDependency(dependency: Pinned<Dependency>): boolean {
    const buf = this.buffers.stringBytes.bytes();
    return multiArrayListItemsDependencies(this.packages)[0]
      .get(this.buffers.dependencies.all())
      .some(x => dependencyEql(x, dependency, buf, buf));
  }

  getWorkspacePkgIfWorkspaceDep(id: u32): u32 {
    const packages = this.packages;
    const all = multiArrayListItemsResolution(packages);
    const dependencies = multiArrayListItemsDependencies(packages);
    const count = Math.min(all.length, dependencies.length);
    const x = positionFrom(0, count, i => {
      const resolution = all[i];
      const dependencies2 = dependencies[i];
      return (resolution.tag === TAG_Workspace || resolution.tag === TAG_Root) && dependencies2.contains(id);
    });
    return x !== null ? x >>> 0 : invalid_package_id;
  }

  /**
   * Workspace packages whose node_modules must be self-contained: listed in the
   * root manifest's `workspaces.selfContained` (by path or name) or declaring
   * `"installConfig": { "hoistingLimits": "workspaces" }` in their own manifest.
   * Both are recorded in `selfContainedWorkspaces` while the workspaces are
   * parsed.
   */
  selfContainedWorkspaceIds(): Vec<u32> {
    if (this.selfContainedWorkspaces.count() === 0) return new Vec<u32>();
    const out = pinned(new Vec<u32>());
    const pkgs = this.packages;
    const all = multiArrayListItemsResolution(pkgs);
    for (let i = 0; i < all.length; i++) {
      const res = all[i];
      if (res.tag === TAG_Workspace && this.selfContainedWorkspaces.containsU64(multiArrayListItemsNameHash(pkgs)[i])) out.push(i >>> 0);
    }
    return out.moved();
  }

  /**
   * Returns true if `pkgId` is a workspace whose folder is outside the project. Another project
   * may own that folder, so nothing is ever deleted from its `node_modules`.
   */
  isMemberOutside(pkgId: u32): boolean {
    "use inline";
    const res = multiArrayListItemsResolution(this.packages)[pkgId];
    return res.tag === TAG_Workspace && this.isMemberPathOutside(stringSlice(res.workspace(), this.buffers.stringBytes.bytes()));
  }

  isMemberPathOutside(path: Bytes): boolean {
    if (pathClimbsOut(path)) return true;
    const linkedMember = this.linkedMembers.get(path);
    return linkedMember !== null && linkedMember.isOutside;
  }

  /**
   * The workspace (or root, 0) package that owns tree `id`: walk up until a
   * workspace/root tree is reached and return the package it stands for.
   */
  owningWorkspaceOfTree(id: u32): u32 {
    while (id !== 0 && id < this.buffers.trees.length) {
      const t = this.buffers.trees.room[id];
      const depId = t.dependencyId;
      if (depId < this.buffers.dependencies.length && behaviorIsWorkspace(this.buffers.dependencies.room[depId].behavior))
        return this.buffers.resolutions.room[depId];
      id = t.parent;
    }
    return 0;
  }

  /** Does the root or a workspace depend on package `id` directly? */
  isWorkspaceDeclaredPackage(id: u32): boolean {
    const packages = this.packages;
    const resolutions = this.buffers.resolutions.all();
    const all = multiArrayListItemsResolution(packages);
    const externalSlices = multiArrayListItemsResolutions(packages);
    const count = Math.min(all.length, externalSlices.length);
    return anyFrom(0, count, i => {
      const resolution = all[i];
      const resList = externalSlices[i];
      return (resolution.tag === TAG_Workspace || resolution.tag === TAG_Root) && resList.get<u32>(resolutions).includes(id);
    });
  }

  /**
   * Compares paths, because bun.lock can bind a dependency that a `file:` override applies to,
   * to any folder.
   */
  isOverrideSelectedPackage(id: u32): boolean {
    if (this.overrides.isEmpty()) return false;
    const buf = this.buffers.stringBytes.bytes();
    const folder = multiArrayListItemsResolution(this.packages)[id].folder();
    const selected = joinTopLevelDir([stringSlice(folder, buf)]);
    if (selected === null) return false;
    const all = this.buffers.resolutions.all();
    let found: boolean = false;
    for (let item = 0; item < all.length; item++) {
      const target = all[item];
      const dependency = this.buffers.dependencies.room[item];
      if (target === id) {
        const rule = appliedOverride(this, item >>> 0, dependency);
        let genericPath: Pinned<GenericPath<Pinned<HeapBackend>>> | null;
        if (rule !== null) {
          const x = overrideRuleVersion(rule).value;
          const genericPath2 =
            x.kind === DependencyVersionValueKind.Folder ? joinTopLevelDir([cowDeref_U8s(fromPortable(stringSlice(x.value, buf)))]) : null;
          genericPath = genericPath2;
        } else {
          genericPath = null;
        }
        if (genericPath !== null && isSame(genericPath.asSlice(), selected.asSlice())) {
          found = true;
          break;
        }
      }
    }
    return found;
  }

  /**
   * Returns true if dependency `id` is declared by the root, a workspace, or a `file:` package
   * that one of them depends on or overrides to. This is checked rather than assumed, because a
   * migrated lockfile can have dependencies for a folder that a registry package shipped.
   */
  isDependencyOfLocalPackage(id: u32): boolean {
    const parentPkgOfDependency = this.getParentPkgOfDependency(id);
    return parentPkgOfDependency !== null && this.isLocalDeclarer(parentPkgOfDependency);
  }

  /** Whether the project, and not only a package that it installs, names the tarball URL `url`. */
  isTarballUrlOfProject(url: Bytes): boolean {
    const buf = this.buffers.stringBytes.bytes();
    const dependencies = this.buffers.dependencies.all();
    const packages = this.packages;
    const all = this.overrides.map.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>();
    const scopedOverrides = this.overrides.scoped.all();
    const arrayHashMaps: Lasting<Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>[]> = [this.catalogs.default_];
    const values = this.catalogs.groups.getValues<
      Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>,
      Vec<Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>>,
      Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>
    >();
    let found: boolean = false;
    const vec = pinned(new Vec<Pinned<Dependency>>());
    for (const item of all) vec.push(item);
    for (const scopedOverride of scopedOverrides) vec.push(scopedOverride.dep);
    for (const part of arrayHashMaps) {
      for (const item of part.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>()) vec.push(item);
    }
    for (const part of values) {
      for (const item of part.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>()) vec.push(item);
    }
    for (const item of vec.all()) {
      const x = item.version.value;
      if (x.kind === DependencyVersionValueKind.Tarball && x.value.uri.kind === URIKind.Remote) {
        const remote = x.value.uri.value;
        if (isSame(stringSlice(remote, buf), url)) {
          // One that only an override selects may be resolved too late.
          found = true;
          break;
        }
      }
    }
    if (found || this.packageExtensions.hasSpecifier(url)) return true;
    const resolution = multiArrayListItemsResolution(packages);
    const externalSlices = multiArrayListItemsDependencies(packages);
    const count = Math.min(resolution.length, externalSlices.length);
    let holds: boolean = false;
    for (let item = 0; item < count; item++) {
      const resolution2 = resolution[item];
      const declared = externalSlices[item];
      const dependencys = declared.get(dependencies);
      let holds2: boolean = false;
      for (const dependency of dependencys) {
        const x = dependency.version.value;
        if (x.kind === DependencyVersionValueKind.Tarball && x.value.uri.kind === URIKind.Remote) {
          const remote = x.value.uri.value;
          if (isSame(stringSlice(remote, buf), url)) {
            holds2 = true;
            break;
          }
        }
      }
      if (
        holds2 &&
        (resolution2.tag === TAG_Root ||
          resolution2.tag === TAG_Workspace ||
          (resolution2.tag === TAG_Folder && this.isWorkspaceDeclaredPackage(item >>> 0)))
      ) {
        holds = true;
        break;
      }
    }
    return holds;
  }

  /** See `isDependencyOfLocalPackage`. */
  isLocalDeclarer(id: u32): boolean {
    "use inline";
    const tag = multiArrayListItemsResolution(this.packages)[id].tag;
    if (tag === TAG_Root || tag === TAG_Workspace) return true;
    if (tag === TAG_Folder) return this.isWorkspaceDeclaredPackage(id) || this.isOverrideSelectedPackage(id);
    return false;
  }

  /**
   * May the folder path of dependency `id` leave its package directory? Yes
   * when a local package declares the dependency, or when a plain override or
   * resolution supplies the path (those are only ever parsed from the root
   * package.json). Both are user authored, like a root `file:` dependency.
   */
  isTrustedFolderDependency(id: u32): boolean {
    if (this.isDependencyOfLocalPackage(id)) return true;
    const buf = this.buffers.stringBytes.bytes();
    const dep = this.buffers.dependencies.room[id];
    return this.overrides.containsName(dep.nameHash, stringSlice(dep.name, buf), buf);
  }

  /**
   * Returns true if dependency `id` is a `file:` folder inside the package that declares it. The
   * lifecycle scripts of such a folder aren't run.
   */
  isFolderInsideDeclarer(id: u32): boolean {
    "use inline";
    const target = this.buffers.resolutions.room[id];
    return (
      target < this.packages.len &&
      multiArrayListItemsResolution(this.packages)[target].tag === TAG_Folder &&
      !this.isTrustedFolderDependency(id)
    );
  }

  /**
   * Returns true if `isTrustedFolderDependency` holds for any dependency that resolves to
   * `id`, whether or not this install links it.
   */
  isTrustedFolderPackage(id: u32): boolean {
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, this.buffers.resolutions.length]);
    const from = ref.value[0];
    const end = ref.value[1];
    return anyFrom(from, end, i => this.buffers.resolutions.room[i] === id && this.isTrustedFolderDependency(i >>> 0));
  }

  /**
   * Does this tree id belong to a workspace (including workspace root)?
   * TODO(dylan-conway) fix!
   */
  isWorkspaceTreeId(id: u32): boolean {
    "use inline";
    return id === 0 || behaviorIsWorkspace(this.buffers.dependencies.room[this.buffers.trees.room[id].dependencyId].behavior);
  }

  /**
   * The folder dependencies of a `file:` folder are relative to the project root, not to the
   * package.
   */
  isFolderTreeId(id: u32): boolean {
    return this.treeOwnerTag(id) === TAG_Folder;
  }

  /**
   * Returns true if tree `id` is the `node_modules` of the project or of a workspace. Users
   * sometimes make that folder a symlink to another volume or to a store.
   */
  isImporterTreeId(id: u32): boolean {
    "use inline";
    return id === 0 || this.treeOwnerTag(id) === TAG_Workspace;
  }

  treeOwnerTag(id: u32): Tag | null {
    if (id === 0) return null;
    const dependencyId = this.buffers.trees.room[id].dependencyId;
    const packageId = this.buffers.resolutions.room[dependencyId];
    return packageId !== invalid_package_id ? multiArrayListItemsResolution(this.packages)[packageId].tag : null;
  }

  isOverriddenDependency(id: u32): boolean {
    "use inline";
    const dependency = this.buffers.dependencies.room[id];
    return this.overrides.get(this, id, dependency.nameHash) !== null;
  }

  /** Returns the package id of the workspace the install is taking place in. */
  getWorkspacePackageId(workspaceNameHash: u64 | null): u32 {
    if (workspaceNameHash === null) return 0;
    const packages = this.packages;
    // should not hit this, default to root just in case
    const all = multiArrayListItemsResolution(packages);
    const nameHash = multiArrayListItemsNameHash(packages);
    const count = Math.min(all.length, nameHash.length);
    const x = positionFrom(0, count, i => all[i].tag === TAG_Workspace && nameHash[i] === workspaceNameHash);
    return x !== null ? x >>> 0 : 0;
  }

  /** The workspaces whose dependency lists `request` names: the ones that received it under `--filter` / `-r`, else the cwd's. */
  workspacesOfUpdateRequest(pending: Pinned<PendingWrite> | null, workspaceNameHash: u64 | null, request: Pinned<UpdateRequest>): Vec<u32> {
    "use inline";
    if (pending !== null) return pending.workspaceIdsReceiving(this, request.nameHash);
    return vecOf<u32>([this.getWorkspacePackageId(workspaceNameHash)]);
  }

  /** Re-runnable: package_json_write_back binds again after re-deriving the declared columns. */
  bindUpdateRequests(pending: Pinned<PendingWrite> | null, workspaceNameHash: u64 | null, updates: Lasting<Pinned<UpdateRequest>[]>): void {
    "use cold";
    // `versionBuf` is a raw (ptr, len) into `this.buffers.stringBytes`, finalized by now and outliving every `UpdateRequest`.
    const stringBuf = this.buffers.stringBytes.bytes();
    outer: for (const update of updates) {
      update.eString = null;
      const workspaceIds = pinned(this.workspacesOfUpdateRequest(pending, workspaceNameHash, update));
      for (const workspacePackageId of workspaceIds.all()) {
        const depList = multiArrayListItemsDependencies(this.packages)[workspacePackageId];
        const resList = multiArrayListItemsResolutions(this.packages)[workspacePackageId];
        const workspaceDeps = depList.get(this.buffers.dependencies.all());
        const resolvedIds = resList.get<u32>(this.buffers.resolutions.all());
        const count = Math.min(resolvedIds.length, workspaceDeps.length);
        for (let i = 0; i < count; i++) {
          const packageId = resolvedIds[i];
          const dep = workspaceDeps[i];
          // The root's implicit `workspaces` rows are not package.json entries.
          if (behaviorIsWorkspace(dep.behavior)) continue;
          if (update.matches(dep, stringBuf)) {
            if (packageId > this.packages.len) {
              // `-r` binds the request once per workspace, so clear what another
              // workspace's entry bound.
              update.packageId = invalid_package_id;
              continue;
            }
            update.versionBuf = stringBuf;
            update.version = dep.version.clone();
            update.packageId = packageId;
            continue outer;
          }
        }
      }
    }
  }

  cleanWithLogger(
    manager: PackageManager,
    updates: Lasting<Pinned<UpdateRequest>[]>,
    log: Log,
    logLevel: LogLevel,
  ): Lockfile | ThrownInstallErrorError {
    "use noinline";
    let timer: Timer | null;
    if (logLevelIsVerbose(logLevel)) {
      const result = cleanVerboseTimerStart();
      if (result instanceof ThrownInstallErrorError) return result;
      timer = result;
    } else {
      timer = null;
    }
    const oldTrustedDependencies = this.trustedDependencies;
    this.trustedDependencies = null;
    const oldScripts = pinned(this.scripts.moved());
    this.scripts.become(Scripts.default());
    // We will only shrink the number of packages here.
    // never grow
    // preinstall_state is used during installPackages. the indexes(package ids) need
    // to be remapped. Also ensure `preinstallState` has enough capacity to contain
    // all packages. It's possible it doesn't because non-npm packages do not use
    // preinstall state before linking stage.
    ensurePreinstallStateListCapacity(manager, this.packages.len);
    const preinstallState = manager.preinstallState;
    const oldPreinstallState = pinned(preinstallState.clone());
    preinstallState.room.fill(PreinstallState.Unknown, 0, preinstallState.length);
    const new_ = Lockfile.default();
    new_.stringPool.ensureTotalCapacity(this.stringPool.capacity());
    new_.packageIndex.ensureTotalCapacity(this.packageIndex.capacity());
    const more = Math.max(this.packages.len - new_.packages.len, 0);
    new_.packages.name.reserve(more);
    new_.packages.nameHash.reserve(more);
    new_.packages.resolution.reserve(more);
    new_.packages.dependencies.reserve(more);
    new_.packages.resolutions.reserve(more);
    new_.packages.meta.reserve(more);
    new_.packages.bin.reserve(more);
    new_.packages.scripts.reserve(more);
    new_.buffers.preallocate(this.buffers);
    new_.patchedDependencies.ensureTotalCapacity(this.patchedDependencies.count());
    this.scratch.dependencyListQueue.clear();
    const oldBuf = this.buffers.stringBytes.bytes();
    const [builder, lf]: [Pinned<StringBuilder>, LockfileFields] = new_.stringBuilderSplit();
    const result = this.overrides.clone(
      manager,
      oldBuf,
      builder,
      dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderPackageManager,
    );
    if (result instanceof ThrownInstallErrorError) return result;
    lf.overrides.become(result);
    const result2 = this.catalogs.clone(
      manager,
      oldBuf,
      builder,
      dependencyCloneWithDifferentBuffers_LockfileRealStringBuilderPackageManager,
    );
    if (result2 instanceof ThrownInstallErrorError) return result2;
    lf.catalogs.become(result2);
    builder.padRepeats();
    // Step 1. Recreate the lockfile with only the packages that are still alive
    const root = this.rootPackage();
    if (root === null) return new ThrownInstallErrorError({ kind: ErrorKind.NoPackage });
    const packageIdMapping = pinned(vecOf(filled<u32>(this.packages.len, invalid_package_id)));
    const cloner = pinned(
      new Cloner(
        /* cloneQueue */ new Vec<PendingResolution>(),
        /* weakPeers */ new Vec<PendingResolution>(),
        /* lockfile */ new_,
        /* old */ this,
        packageIdMapping.all(),
        log,
        oldPreinstallState.moved(),
        manager,
      ),
    );
    const rootResult = root.clone(cloner);
    if (rootResult instanceof ThrownInstallErrorError) return rootResult;
    const { old, lockfile: new2 } = cloner;
    // Clone workspace_paths and workspace_versions at the end.
    if (old.workspacePaths.count() > 0 || old.workspaceVersions.count() > 0) {
      new2.workspacePaths.ensureTotalCapacity(old.workspacePaths.count());
      new2.workspaceVersions.ensureTotalCapacity(old.workspaceVersions.count());
      const workspacePathsBuilder = pinned(StringBuilder.new(new2.buffers.stringBytes, new2.stringPool));
      // Sort by name for determinism
      const stringBuf = old.buffers.stringBytes.bytes();
      old.workspacePaths.sort((keys, values, a, b) => stringOrder(values[a], values[b], stringBuf, stringBuf) === -1);
      const oldStringBuf = old.buffers.stringBytes.bytes();
      const versions = old.workspaceVersions.getValues<VersionType<u64>, Vec<VersionType<u64>>, VersionType<u64>>();
      const all = old.workspacePaths.getValues<[u64], Vec<SemverStringString>, [u64]>();
      const keys = old.workspacePaths.getKeys();
      new2.workspacePaths.clearRetainingCapacity();
      for (const item of all) {
        new2.workspacePaths.values.push(
          workspacePathsBuilder.append<SemverStringString, typeof OfU642>(stringSlice(item, oldStringBuf), OfU642),
        );
      }
      const leftVal = keys.length;
      const rightVal = new2.workspacePaths.values.length;
      if (leftVal !== rightVal) {
        const kind = new Absent();
        unreachable();
      }
      new2.workspacePaths.keys.add(keys);
      for (const key of keys) new2.workspacePaths.hashes.push(new2.workspacePaths.ctx.hash(key));
      if (keys.length > INDEX_THRESHOLD) new2.workspacePaths.rebuildIndex();
      const oldKeys = old.workspaceVersions.getKeys();
      new2.workspaceVersions.clearRetainingCapacity();
      for (const version of versions) new2.workspaceVersions.values.push(version.append(oldStringBuf, workspacePathsBuilder));
      const oldKeysLeftVal = oldKeys.length;
      const rightVal2 = new2.workspaceVersions.values.length;
      if (oldKeysLeftVal !== rightVal2) {
        const kind = new Absent();
        unreachable();
      }
      new2.workspaceVersions.keys.add(oldKeys);
      for (const oldKey of oldKeys) new2.workspaceVersions.hashes.push(new2.workspaceVersions.ctx.hash(oldKey));
      if (oldKeys.length > INDEX_THRESHOLD) new2.workspaceVersions.rebuildIndex();
    }
    for (const key of old.selfContainedWorkspaces.getKeys()) new2.selfContainedWorkspaces.putTrue(key, true, ownHash3, ownEql2);
    new2.linkedMembers.become(old.linkedMembers.clone());
    // When you run `"bun add react"
    // This is where we update it in the lockfile from "latest" to "^17.0.2"
    const movedARow = cloner.flush();
    if (movedARow instanceof ThrownInstallErrorError) return movedARow;
    new_.trustedDependencies = oldTrustedDependencies;
    new_.scripts.become(oldScripts);
    put32(new_.metaHash, 0, this.metaHash);
    const oldConvertedRows = this.convertedRows;
    this.convertedRows = null;
    new_.convertedRows = oldConvertedRows;
    // Carry the on-disk format version over from the lockfile we loaded so a
    // re-save preserves it (a fresh `new` defaults to the current version).
    new_.textLockfileVersion = this.textLockfileVersion;
    if (this.patchedDependencies.count() > 0) {
      const cleanMigratePatchedDependenciesCold2 = cleanMigratePatchedDependenciesCold(this, new_);
      if (cleanMigratePatchedDependenciesCold2 instanceof ThrownInstallErrorError) return cleanMigratePatchedDependenciesCold2;
    }
    if (this.packageExtensions.applied.length !== 0) new_.keepPackageExtensionsOf(this);
    // `flush` rebinds peers after it has chosen which packages to copy, so a copied package may
    // no longer be used by any dependency. With a frozen lockfile it is kept, because older
    // versions of Bun saved it and the hash in their bun.lockb covers it.
    if (movedARow) {
      const held = pinned(lockfileReachablePackages(new_, new_.buffers.resolutions.all(), LockfileReachableOptions.all(0)));
      if (held.count() < new_.packages.len) {
        // The second pass removes nothing else: a weak peer keeps the package it is bound
        // to.
        new_.heldAtLoad.become(DynamicBitSet.initEmpty(new_.packages.len));
        const cleanWithLogger2 = new_.cleanWithLogger(manager, updates, log, logLevel);
        if (cleanWithLogger2 instanceof ThrownInstallErrorError) return cleanWithLogger2;
        return cleanWithLogger2;
      }
    }
    if (updates.length !== 0) new_.bindUpdateRequests(manager.pendingFilteredWrite, manager.workspaceNameHash, updates);
    if (logLevelIsVerbose(logLevel)) cleanVerboseReportCold(this, new_, timer);
    return new_;
  }

  fmtMetaHash(): MetaHashFormatter {
    return new MetaHashFormatter(this.metaHash);
  }

  /**
   * Hoists again for as long as a pass binds or rebinds a peer. The result is then the same as
   * after a reload of the lockfile, where those peers are bound before the first pass.
   */
  resolve(log: Log): void {
    "use inline";
    while (this.hoist(log, null, true, [], null, Layout.Locked, BuilderMethod.Resolvable).lateBoundPeer) {}
    rebindPeersToPrintedPackages(this);
  }

  filter(
    log: Log,
    manager: PackageManager,
    installRootDependencies: boolean,
    workspaceFilters: Lasting<WorkspaceFilter[]>,
    packagesToInstall: Lasting<u32[]> | null,
  ): Hoisted {
    "use inline";
    return this.hoist(log, manager, installRootDependencies, workspaceFilters, packagesToInstall, Layout.Locked, BuilderMethod.Filter);
  }

  /**
   * Sets `buffers.trees`/`hoistedDependencies`.
   * `Filter` without a `manager` gives the install tree for every dependency type, workspace and
   * platform.
   */
  hoist<METHOD extends Exact<BuilderMethod>>(
    log: Log,
    manager: PackageManager | null,
    installRootDependencies: boolean,
    workspaceFilters: Lasting<WorkspaceFilter[]>,
    packagesToInstall: Lasting<u32[]> | null,
    layout: Layout,
    method: METHOD,
  ): Hoisted {
    // Only the install applies the barrier, so the saved tree does not depend on it.
    const selfContained = method === BuilderMethod.Filter ? pinned(this.selfContainedWorkspaceIds()) : pinned(new Vec<u32>());
    // Lets the `&mut buffers.resolutions` split-borrow below coexist with `Builder.lockfile`.
    const lockfileRef = newParentRef<Lockfile>(this);
    // Most lookups find nothing, and a miss is cheap in a table that is at most half full.
    const queue = pinned(LinearFifo.init2<FillItem, typeof OfFillItems, FillItem>(OfFillItems));
    const all = multiArrayListItemsResolutions(this.packages);
    const walked = pinned(DynamicBitSet.initEmpty(this.packages.len));
    const list = pinned(new MultiArrayListBuilderEntry(new Records<Tree>(), new Vec<Pinned<Vec<u32>>>(), 0));
    const placed = pinned(HashMap.withCapacity<[u32, u64], PlaceContext, typeof OfPlaceContext>(this.packages.len * 2, OfPlaceContext));
    const olderLayout = layout === Layout.Older;
    const builder = pinned(
      new Builder<METHOD>(
        list.moved(),
        this.buffers.resolutions.all(),
        this.buffers.dependencies.all(),
        /* resolutionLists */ all,
        queue.moved(),
        log,
        lockfileRef,
        /* pendingPeers */ ArrayHashMap.default2<u64, Pinned<ArrayHashMap<u32, true>>, AutoContext, typeof AutoContext>(AutoContext),
        /* lateBoundPeer */ false,
        /* bundlePlaced */ false,
        walked.moved(),
        /* served */ new Vec<[u32, u32]>(),
        manager,
        /* sortBuf */ new Vec<u32>(),
        workspaceFilters,
        installRootDependencies,
        packagesToInstall,
        selfContained.moved(),
        PeerProbes.default(),
        placed.moved(),
        /* replacedRow */ false,
        /* shippedRows */ HashMap.default2(OfAutoHashContext18),
        /* inShippedFolder */ false,
        /* contested */ HashMap.default2(OfAutoHashContext19),
        /* contestedRows */ HashMap.default2(OfAutoHashContext18),
        /* kept */ null,
        olderLayout,
        /* places */ new Vec<[u64, u32]>(),
        Linked.default(),
        method,
      ),
    );
    Tree.default().processSubtree(ROOT_DEP_ID, INVALID_ID, builder);
    // This goes breadth-first
    for (;;) {
      const item = builder.queue.readItem<FillItem, typeof OfFillItems>();
      if (item === null) break;
      const tree = pinned(multiArrayListItemsTree(builder.list)[item.treeId].copy());
      tree.processSubtree(item.dependencyId, item.hoistRootId, builder);
    }
    bindServedPeers(builder.served, builder.list, builder.dependencies, builder.resolutions);
    builder.keepLinkedRows();
    const cleaned = builder.clean();
    const hoisted = new Hoisted(builder.lateBoundPeer, pinned(builder.places.taken()));
    this.buffers.trees.become(cleaned.trees);
    this.buffers.hoistedDependencies.become(cleaned.depIds);
    return hoisted;
  }

  /**
   * `fillIntegrity`: yarn berry records a checksum of its own zip archive, not of the tarball.
   * `only`: package-lock.json records this metadata for the other packages, so only these are
   * completed.
   */
  fetchNecessaryPackageMetadataAfterYarnOrPnpmMigration(
    manager: PackageManager,
    updateOsCpu: boolean,
    fillIntegrity: boolean,
    only: Lasting<u32[]> | null,
  ): void {
    // Manifests are fetched for `manager.lockfile`, but `bun why` and `bun pm diff` load into a
    // different lockfile.
    const detached = fillIntegrity && this !== manager.lockfile;
    if (detached) this.swapWith(manager.lockfile);
    const populated = populateManifestCache(
      manager,
      only !== null ? { kind: PackagesKind.Exact, value: only } : { kind: PackagesKind.All },
    );
    if (detached) this.swapWith(manager.lockfile);
    if (populated instanceof ThrownInstallErrorError) return;
    // Otherwise the command loading this lockfile would dedupe its own fetch of a manifest this pass failed to get.
    manager.networkDedupeMap.clear();
    const cacheCtx = manifestDiskCacheCtx(manager);
    // Lockfile fields are taken from `self` (== `manager.lockfile`), never via `manager`.
    const { options, manifests } = manager;
    const len = this.packages.len;
    const addedByExtensions = pinned(new Vec<[u32, u64, boolean]>());
    const parts = pinned(multiArrayListSplitMut(this.packages));
    const pkgNames = parts.name;
    const pkgNameHashes = parts.nameHash;
    const pkgResolutions = parts.resolution;
    const pkgBins = parts.bin;
    const pkgMetas = parts.meta;
    for (let i = 0; i < len; i++) {
      const pkgName = pkgNames[i];
      const pkgNameHash = pkgNameHashes[i];
      const pkgRes = pinned(pkgResolutions[i].copy());
      if (pkgRes.tag !== TAG_Npm || (only !== null && !only.includes(i >>> 0))) continue;
      const pkgNameStr = stringSlice(pkgName, this.buffers.stringBytes.bytes());
      const scope = options.scopeForPackageName(pkgNameStr);
      const manifest = manifests.byNameHashAllowExpired(
        cacheCtx,
        scope,
        pkgNameStr,
        pkgNameHash,
        new ToRef<boolean>(new Ref<boolean>(false)),
        false,
      );
      if (manifest === null) continue;
      const npmVer = pkgRes.npm().version;
      const pkg: FindResult | null = manifest.findByVersion(npmVer);
      if (pkg === null) continue;
      // The manifest's metadata is only used if the locked tarball is the one that it
      // describes.
      const buf = this.buffers.stringBytes.bytes();
      const url = stringSlice(pkgRes.npm().url, buf);
      const lockedIntegrity = pinned(pkgMetas[i].integrity.copy());
      const isFromRegistry =
        url.length === 0 ||
        urlIsUnderRegistry(url, registryWithoutAuth(scope.url.href).bytes()) ||
        isSame(url, pkg.package_.tarballUrl.slice(manifest.stringBuf));
      // There are no two hashes to compare. A mirror serves the registry's path from
      // its own host, so the path is compared.
      const isDescribed =
        isFromRegistry ||
        (tagIsSupported(lockedIntegrity.tag) && lockedIntegrity.tag === pkg.package_.integrity.tag
          ? lockedIntegrity.equals(pkg.package_.integrity)
          : endsWith(url, registryTarballUrl(NOTHING, pkgNameStr, npmVer, buf).bytes()));
      if (!isDescribed) continue;
      // pnpm-lock.yaml mixes the dependencies that `packageExtensions` added in with the
      // package's own. Anything the manifest doesn't declare came from an extension.
      const extensions = this.packageExtensions;
      const all = extensions.dependenciesAddedTo(pkgNameHash, npmVer, buf).all();
      for (const [nameHash, isPeer] of all) {
        const groups: [ExternalStringMap, ExternalStringMap] = isPeer
          ? [pkg.package_.peerDependencies, pkg.package_.peerDependencies]
          : [pkg.package_.dependencies, pkg.package_.optionalDependencies];
        const externalStringMaps: Lasting<ExternalStringMap[]> = [groups[0], groups[1]];
        const declares = externalStringMaps.some(x => {
          return x.name.get(manifest.externalStrings).some(x => x.hash === nameHash);
        });
        if (!declares) addedByExtensions.push([i >>> 0, nameHash, isPeer]);
      }
      const room = pinned(StringBuilder.new(this.buffers.stringBytes, this.stringPool));
      const next = pkg.package_.bin.cloneWithBuffers(
        manifest.stringBuf,
        manifest.externStringsBinEntries,
        this.buffers.externStrings,
        room,
      );
      pkgBins[i] = next;
      const pkgMeta = pkgMetas[i];
      // Neither yarn.lock nor pnpm-lock.yaml records this.
      pkgMeta.setHasInstallScript(pkg.package_.hasInstallScript);
      if (updateOsCpu) {
        if (pkgMeta.os === OPERATING_SYSTEM_ALL) pkgMeta.os = pkg.package_.os;
        if (pkgMeta.arch === ARCHITECTURE_ALL) pkgMeta.arch = pkg.package_.cpu;
        if (pkgMeta.libc === LIBC_NONE) pkgMeta.libc = pkg.package_.libc;
      }
      // A matching path does not prove that a mirror serves the registry's bytes, so the
      // registry's hash is only recorded for a tarball from the registry.
      if (fillIntegrity && isFromRegistry && !tagIsSupported(pkgMeta.integrity.tag) && tagIsSupported(pkg.package_.integrity.tag))
        pkgMeta.integrity.become(pkg.package_.integrity);
    }
    this.recordMigratedPackageExtensions(logMut(manager), addedByExtensions.all());
  }

  /** Returns false when the lockfile on disk already had exactly these bytes and was left untouched. */
  saveToDisk(loadResult: LoadResult, options: Pinned<PackageManagerPackageManagerOptionsOptions>): boolean {
    const saveFormat = loadResultSaveFormat(loadResult, options);
    // Only `bun install` sets the option.
    const configVersion = options.configVersion ?? loadResultChooseConfigVersion(loadResult, this)[0];
    let bytes: Pinned<Buf>;
    if (saveFormat === LockfileFormat.Text) {
      const writerBuf = pinned(new Buf());
      if (stringifierSaveFromBinary(this, loadResult, configVersion, new VecU8AsWrite(writerBuf)) instanceof ThrownInstallErrorError) {
        // The only write failure on an allocating writer is OOM.
        unreachable();
      }
      bytes = writerBuf;
    } else {
      // Only an install has the scripts to hash the new spelling with.
      const old = this.convertedRows;
      this.convertedRows = null;
      if (old !== null) put32(this.metaHash, 0, ZERO_HASH);
      const bytes2 = pinned(new Buf());
      let totalSize: usize = 0;
      let endPos: usize = 0;
      let result: true | ThrownInstallErrorError;
      {
        const ref = new Ref<usize>(totalSize);
        const ref2 = new Ref<usize>(endPos);
        const optionsSave = save(this, options, configVersion, bytes2, ref, ref2);
        totalSize = ref.value;
        endPos = ref2.value;
        result = optionsSave;
      }
      if (result instanceof ThrownInstallErrorError) {
        outputErr(errorErrNameName(result.error), "failed to serialize lockfile", [""]);
        crash();
      }
      if (bytes2.length >= endPos) bytes2.room.set(bytesOf64(u64(totalSize)), endPos);
      bytes = bytes2;
    }
    // bun.lockb starts with `#!/usr/bin/env bun`.
    const mode = saveFormat === LockfileFormat.Text ? 438 : 0x1ff;
    return replaceInCwd(lockfileFormatFilename(saveFormat), bytes.bytes(), mode);
  }

  rootPackage(): Pinned<Package<u64>> | null {
    if (this.packages.len === 0) return null;
    return new Package<u64>(
      this.packages.name.room[0],
      this.packages.nameHash.room[0],
      this.packages.resolution.room[0].copy(),
      this.packages.dependencies.room[0],
      this.packages.resolutions.room[0],
      this.packages.meta.room[0].copy(),
      this.packages.bin.room[0],
      this.packages.scripts.room[0],
    ).copy();
  }

  /** The integrity hash that the lockfile records for the registry package `name@version`. */
  npmIntegrity(name: Bytes, version: VersionType<u64>): Pinned<Integrity> | null {
    const resolutions = multiArrayListItemsResolution(this.packages);
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, resolutions.length]);
    const from = ref.value[0];
    const end = ref.value[1];
    let id: usize | null = null;
    for (let item = from; item < end; item++) {
      if (
        resolutions[item].tag === TAG_Npm &&
        resolutions[item].npm().version.eql(version) &&
        isSame(this.str(multiArrayListItemsName(this.packages)[item]), name)
      ) {
        id = item;
        break;
      }
    }
    if (id === null) return null;
    return multiArrayListItemsMeta(this.packages)[id].integrity.copy();
  }

  str(slicable: SemverStringString): Bytes {
    return stringSlicableSlice(slicable, this.buffers.stringBytes.bytes());
  }

  static default(): Lockfile {
    return Lockfile.initEmptyValue();
  }

  static initEmptyValue(): Lockfile {
    "use noinline";
    return new Lockfile(
      formatVersionCurrent(),
      /* textLockfileVersion */ versionCurrent(),
      /* metaHash */ ZERO_HASH.slice(),
      /* convertedRows */ null,
      /* packages */ new MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>(
        /* name */ new Vec<[u64]>(),
        /* nameHash */ new Vec<u64>(),
        new Vec<Pinned<ResolutionType<u64>>>(),
        /* dependencies */ new Vec<ExternalSlice<Pinned<Dependency>>>(),
        /* resolutions */ new Vec<ExternalSlice<u32>>(),
        new Vec<Pinned<Meta>>(),
        new Vec<Bin>(),
        new Vec<PackageScriptsScripts>(),
        /* len */ 0,
      ),
      Buffers.default(),
      /* packageIndex */ HashMap.default2(OfIdentityContextU64),
      StringPool.default(),
      Scratch.init(),
      Scripts.default(),
      /* workspacePaths */ ArrayHashMap.default2<u64, SemverStringString, ArrayIdentityContextU64, typeof ArrayIdentityContextU64>(
        ArrayIdentityContextU64,
      ),
      /* workspaceVersions */ ArrayHashMap.default2<u64, VersionType<u64>, ArrayIdentityContextU64, typeof ArrayIdentityContextU64>(
        ArrayIdentityContextU64,
      ),
      /* selfContainedWorkspaces */ ArrayHashMap.default2<u64, true, ArrayIdentityContextU64, typeof ArrayIdentityContextU64>(
        ArrayIdentityContextU64,
      ),
      LinkedMembers.default(),
      /* trustedDependencies */ null,
      ArrayHashMap.default2<u64, PatchedDep, ArrayIdentityContextU64, typeof ArrayIdentityContextU64>(ArrayIdentityContextU64),
      /* overrides */ OverrideMap.default(),
      /* catalogs */ CatalogMap.default(),
      PackageExtensions.default(),
      /* savedConfigVersion */ null,
      /* loadedPackageCount */ 0,
      /* heldAtLoad */ DynamicBitSet.default(),
      /* exactPinned */ DynamicBitSet.default(),
      /* onlyBundled */ DynamicBitSet.default(),
    );
  }

  /** Call once after `loadFromCwd`, before a resolution is re-pointed or a package appended. */
  markLoadedPackages(): void {
    const packagesLen = this.packages.len;
    this.loadedPackageCount = packagesLen >>> 0;
    const held = pinned(DynamicBitSet.initEmpty(packagesLen));
    const rows = this.buffers.dependencies.length;
    const all = this.buffers.resolutions.all();
    const count = Math.min(all.length, rows);
    for (let i = 0; i < count; i++) {
      const packageId = all[i];
      if (packageId < packagesLen && !this.isWeakPeer(i >>> 0, packageId)) held.set(packageId);
    }
    this.heldAtLoad.become(held);
  }

  /**
   * Loaders (bun.lock, bun.lockb, migrated foreign lockfiles) rebuild a dependency from its
   * literal, so every loader finishes with this to give edges resolved to a workspace package the
   * shape `Package.parse` gives them: a `workspace:` edge's value becomes the workspace's path,
   * and an npm range becomes a workspace edge when `linkedWorkspacePath`, asked with the
   * workspaces this lockfile records, links it. Ranges bound to a workspace any other way (a peer
   * that took a sibling's version, an override) stay ranges, as they do in a reparse.
   */
  tagWorkspaceLinks(linkWorkspacePackages: boolean): void {
    const pkgResolutions = multiArrayListItemsResolution(this.packages);
    // Most projects have no workspace and no dependency on the project itself.
    if (
      !anyFrom(1, pkgResolutions.length, i => {
        const res = pkgResolutions[i];
        return res.tag === TAG_Root || res.tag === TAG_Workspace;
      }) &&
      !this.buffers.resolutions.all().includes(ROOT)
    ) {
      return;
    }
    const all = multiArrayListItemsDependencies(this.packages);
    const rootRows = all.length > 0 ? all[0] : null;
    const buf = this.buffers.stringBytes.bytes();
    const dependencys = this.buffers.dependencies.all();
    const all2 = this.buffers.resolutions.all();
    const count = Math.min(dependencys.length, all2.length);
    for (let depId = 0; depId < count; depId++) {
      const dep = dependencys[depId];
      const pkgId = all2[depId];
      if (pkgId >= pkgResolutions.length) continue;
      const res = pkgResolutions[pkgId];
      // The root package's path.
      if (res.tag === TAG_Root && dep.version.tag() === DependencyVersionTag.Workspace) {
        dep.version = dep.version.withValue({ kind: DependencyVersionValueKind.Workspace, value: stringFrom(letters(".")) });
      }
      if (res.tag !== TAG_Workspace) continue;
      // This peer was tagged as a workspace link when the lockfile was loaded. A published
      // version that its range accepts may have been added since, so the range is parsed
      // again.
      let holds: boolean =
        dep.version.tag() === DependencyVersionTag.Workspace && behaviorIsPeer(dep.behavior) && !behaviorIsOptionalPeer(dep.behavior);
      if (holds) {
        const dependencies = multiArrayListItemsDependencies(this.packages);
        const count = Math.min(dependencies.length, pkgResolutions.length);
        holds = !anyFrom(0, count, i => {
          const rows = dependencies[i];
          const owner = pkgResolutions[i];
          return rows.contains(depId >>> 0) && (owner.tag === TAG_Root || owner.tag === TAG_Workspace);
        });
      }
      if (holds) {
        const literal = stringSliced(dep.version.literal, buf);
        const range = parse<Log | null, u64>(dep.name, dep.nameHash, literal.slice, literal, null, null);
        if (range !== null && range.tag() === DependencyVersionTag.Npm) dep.version = range;
      }
      const x = dep.version.value;
      switch (x.kind) {
        case DependencyVersionValueKind.Workspace:
          break;
        case DependencyVersionValueKind.Npm: {
          const npm = x.value;
          // Hoisting binds the peers of registry packages, so such a peer stays a
          // range: an optional one always, and a required one while the lockfile has
          // a published version that the range accepts.
          if (
            linkedWorkspacePath(
              linkWorkspacePackages,
              this.workspacePaths,
              this.workspaceVersions,
              builderStringHash(stringSlice(npm.name, buf)),
              npm.version,
              buf,
            ) === null
          )
            continue;
          let isPeer2 = !behaviorIsPeer(dep.behavior);
          if (!isPeer2) {
            const dependencies = multiArrayListItemsDependencies(this.packages);
            const count = Math.min(dependencies.length, pkgResolutions.length);
            isPeer2 = anyFrom(0, count, i => {
              const rows = dependencies[i];
              const owner = pkgResolutions[i];
              return rows.contains(depId >>> 0) && (owner.tag === TAG_Root || owner.tag === TAG_Workspace);
            });
          }
          if (!(
            isPeer2 ||
            (!behaviorIsOptionalPeer(dep.behavior) &&
              resolvePeerDepVersionBased(dep, this.catalogs, this.packageIndex, this.overrides, pkgResolutions, buf, given => true) ===
                null)
          ))
            continue;
          break;
        }
        case DependencyVersionValueKind.Folder:
          // For the root, the workspace of that name wins over a `file:` folder.
          if (!(rootRows !== null && rootRows.contains(depId >>> 0))) continue;
          break;
        case DependencyVersionValueKind.DistTag: {
          const distTag = x.value;
          // It also wins over a dist-tag of a package with the workspace's name. An `npm:`
          // alias stays a dist-tag, as it does when package.json is parsed.
          if (!(
            rootRows !== null &&
            rootRows.contains(depId >>> 0) &&
            this.workspacePaths.containsU64(dep.nameHash) &&
            stringEql(distTag.name, dep.name, buf, buf)
          ))
            continue;
          break;
        }
        default:
          continue;
      }
      dep.version = dep.version.withValue({ kind: DependencyVersionValueKind.Workspace, value: res.workspace() });
    }
  }

  /**
   * Undoes `tagWorkspaceLinks` for one dependency. Returns false for a `workspace:` specifier,
   * which that pass didn't tag.
   */
  untagWorkspaceLink(depId: u32): boolean {
    const dep = this.buffers.dependencies.room[depId];
    if (dep.version.tag() !== DependencyVersionTag.Workspace) return true;
    const sliced = stringSliced(dep.version.literal, this.buffers.stringBytes.bytes());
    const version = parse<Log | null, u64>(dep.name, dep.nameHash, sliced.slice, sliced, null, null);
    if (version !== null && version.tag() === DependencyVersionTag.Npm) {
      this.buffers.dependencies.room[depId].version = version;
      return true;
    }
    return false;
  }

  /**
   * Binds a dependency that `Package.parse` tagged as a workspace link to that workspace.
   * Returns true if it was bound to another package before.
   */
  bindWorkspaceLink(depId: u32, linkWorkspacePackages: boolean): boolean {
    const dependency = this.buffers.dependencies.room[depId];
    const x = dependency.version.value;
    if (x.kind !== DependencyVersionValueKind.Workspace) return false;
    const path = x.value;
    const buf = this.buffers.stringBytes.bytes();
    const path2 = stringSlice(path, buf);
    // The resolver asks for the version of an override, and that links this workspace or not.
    if (this.isOverriddenDependency(depId)) {
      const npmRange = effectiveNpmRange(this, depId, dependency);
      if (npmRange === null) return false;
      const npm = npmRange.npm;
      const semverStringString = linkedWorkspacePath(
        linkWorkspacePackages,
        this.workspacePaths,
        this.workspaceVersions,
        builderStringHash(stringSlice(npm.name, buf)),
        npm.version,
        buf,
      );
      if (!(semverStringString !== null && isSame(stringSlice(semverStringString, buf), path2))) return false;
    }
    const all = multiArrayListItemsResolution(this.packages);
    const id = positionFrom(0, all.length, i => {
      const res = all[i];
      return res.tag === TAG_Workspace && isSame(stringSlice(res.workspace(), buf), path2);
    });
    if (id === null) return false;
    const old = this.buffers.resolutions.room[depId];
    this.buffers.resolutions.room[depId] = id >>> 0;
    return old !== id >>> 0;
  }

  markExactPin(id: u32): void {
    "use inline";
    if (this.exactPinned.bitLength <= id) {
      this.exactPinned.resize(id + 1, false);
      handleOom2(true);
    }
    this.exactPinned.set(id);
  }

  markOnlyBundled(id: u32): void {
    if (this.onlyBundled.bitLength <= id) {
      this.onlyBundled.resize(id + 1, false);
      handleOom2(true);
    }
    this.onlyBundled.set(id);
  }

  /** Returns true if the dependency is bundled, or if its owner is only used inside bundles. */
  isRowInsideBundle(id: u32, behavior: Behavior): boolean {
    return (
      behaviorIsBundled(behavior) ||
      (this.isInUnplacedSubtree(id) &&
        isSomeAnd(this.getParentPkgOfDependency(id), parentPkgOfDependency =>
          this.onlyBundled.isSetAllowOutOfBound(parentPkgOfDependency, false),
        ))
    );
  }

  /** See `Scratch.unplacedSubtree`. */
  markUnplacedSubtree(dependencies: ExternalSlice<Pinned<Dependency>>): void {
    const range = new Range(dependencies.off, dependencies.end());
    const unplacedSubtree = this.scratch.unplacedSubtree;
    if (unplacedSubtree.bitLength < range.end) {
      unplacedSubtree.resize(range.end, false);
      handleOom2(true);
    }
    unplacedSubtree.setRangeValue(range, true);
  }

  isInUnplacedSubtree(id: u32): boolean {
    return this.scratch.unplacedSubtree.isSetAllowOutOfBound(id, false);
  }

  /** See `Scratch.refreshing`. */
  markRefreshing(id: u32): void {
    const rows = this.buffers.dependencies.length;
    const refreshing = this.scratch.refreshing;
    if (refreshing.bitLength < rows) {
      refreshing.resize(rows, false);
      handleOom2(true);
    }
    refreshing.set(id);
  }

  isRefreshing(id: u32): boolean {
    return this.scratch.refreshing.isSetAllowOutOfBound(id, false);
  }

  /** The resolve has an answer for `id`. Returns false if `id` was not being refreshed. */
  takeRefreshing(id: u32): boolean {
    "use inline";
    const wasRefreshing = this.isRefreshing(id);
    if (wasRefreshing) this.scratch.refreshing.unset(id);
    return wasRefreshing;
  }

  /** Returns true if `id` has no package, or keeps the one of bun.lock only until it is resolved. */
  awaitsResolve(id: u32): boolean {
    "use inline";
    return this.buffers.resolutions.room[id] === invalid_package_id || this.isRefreshing(id);
  }

  /** The source of `id` was read, and it has no package for it: the one of bun.lock goes. */
  unbindRefreshing(id: u32): void {
    if (this.takeRefreshing(id)) this.buffers.resolutions.room[id] = invalid_package_id;
  }

  /** Once everything is resolved: the packages that stay only because a source could not be read. */
  keptWithoutRefresh(): Vec<u32> {
    const kept = pinned(new Vec<u32>());
    if (this.scratch.refreshing.count() === 0) return kept.moved();
    const resolutions = this.buffers.resolutions.all();
    const stays = pinned(lockfileReachablePackages(this, resolutions, LockfileReachableOptions.all(0)));
    const all = multiArrayListItemsDependencies(this.packages);
    for (let declarer = 0; declarer < all.length; declarer++) {
      const rows = all[declarer];
      if (!stays.isSet(declarer)) continue;
      const from = rows.off;
      const end = rows.end();
      for (let row = from; row < end; row++) {
        const packageId = resolutions[row];
        if (this.isRefreshing(row) && packageId < this.packages.len && !kept.all().includes(packageId)) kept.push(packageId);
      }
    }
    return kept.moved();
  }

  getPackageId(nameHash: u64, version: DependencyVersion | null, resolution: Pinned<ResolutionType<u64>>): u32 | null {
    return this.findPackageId(nameHash, version, resolution, false);
  }

  /**
   * `onlyBundled` packages ship inside another package's tarball, so they're skipped unless
   * `resolution` is one of them.
   */
  getPackageIdOutsideBundles(nameHash: u64, version: DependencyVersion | null, resolution: Pinned<ResolutionType<u64>>): u32 | null {
    const found = this.findPackageId(nameHash, version, resolution, true);
    if (found !== null || this.onlyBundled.bitLength === 0) return found;
    const id = this.findPackageId(nameHash, null, resolution, false);
    if (id === null) return null;
    this.onlyBundled.unset(id);
    return id;
  }

  findPackageId(
    nameHash: u64,
    version: DependencyVersion | null,
    resolution: Pinned<ResolutionType<u64>>,
    skipOnlyBundled: boolean,
  ): u32 | null {
    const entry = this.packageIndex.get(nameHash, identityContextCtxHash_U64, identityContextCtxEql_U64);
    if (entry === null) return null;
    const resolutions = multiArrayListItemsResolution(this.packages);
    const npmInfo = version !== null ? version.tryNpm() : null;
    const npmVersion = npmInfo !== null ? npmInfo.version : null;
    const buf = this.buffers.stringBytes.bytes();
    const all = entryAsSlice(entry);
    let found: u32 | null = null;
    for (const item of all) {
      if (!(skipOnlyBundled && this.onlyBundled.isSetAllowOutOfBound(item, false))) {
        let eql = resolutions[item].eql(resolution, buf, buf);
        if (!eql) {
          // A range shares a version that is already in the lockfile. Dependencies are resolved in
          // queue order, so which versions one finds here does not depend on which manifest arrived
          // first.
          const existing = resolutions[item];
          if (existing.tag !== TAG_Npm || !(npmVersion !== null && npmVersion.satisfies(existing.npm().version, buf, buf))) {
            eql = false;
          } else {
            // A range only moves down from the major version it would pick itself onto a version
            // that bun.lock already had, or that some dependency asks for exactly.
            eql =
              item < this.loadedPackageCount ||
              this.exactPinned.isSetAllowOutOfBound(item, false) ||
              resolution.tag !== TAG_Npm ||
              existing.npm().version.major >= resolution.npm().version.major;
          }
        }
        if (eql) {
          found = item;
          break;
        }
      }
    }
    return found;
  }

  /** Appends `pkg` to `this.packages`, and adds to `this.packageIndex`. */
  appendPackageDedupe(pkg: Pinned<Package<u64>>): u32 {
    const entry = this.packageIndex.getOrPut(pkg.nameHash, entryDefault_3101);
    const buf = this.buffers.stringBytes.bytes();
    if (entry.foundExisting) {
      const resolutions = multiArrayListItemsResolution(this.packages);
      const existingId = entryAsSlice(aimed(entry.valuePtr)).find(item => pkg.resolution.eql(resolutions[item], buf, buf)) ?? null;
      if (existingId !== null) {
        pkg.meta.id = existingId;
        return existingId;
      }
    }
    const newId = this.packages.len;
    pkg.meta.id = newId;
    this.packages.name.push(pkg.name);
    this.packages.nameHash.push(pkg.nameHash);
    this.packages.resolution.push(pkg.resolution.copy());
    this.packages.dependencies.push(pkg.dependencies);
    this.packages.resolutions.push(pkg.resolutions);
    this.packages.meta.push(pkg.meta.copy());
    this.packages.bin.push(pkg.bin);
    this.packages.scripts.push(pkg.scripts);
    this.packages.len++;
    if (entry.foundExisting) {
      const to = entry.valuePtr;
      const ref = new Ref<Entry>(aimed(to));
      entryInsert(ref, newId, multiArrayListItemsResolution(this.packages), buf);
      aim<Entry>(to, ref.value);
    } else {
      aim<Entry>(entry.valuePtr, { kind: EntryKind.Id, value: newId });
    }
    return newId;
  }

  getOrPutId(id: u32, nameHash: u64): void {
    const gpe = this.packageIndex.getOrPut(nameHash, entryDefault_3101);
    if (gpe.foundExisting) {
      const to = gpe.valuePtr;
      const ref = new Ref<Entry>(aimed(to));
      entryInsert(ref, id, multiArrayListItemsResolution(this.packages), this.buffers.stringBytes.bytes());
      aim<Entry>(to, ref.value);
    } else {
      aim<Entry>(gpe.valuePtr, { kind: EntryKind.Id, value: id });
    }
  }

  appendPackage(package_: Pinned<Package<u64>>): Package<u64> {
    "use inline";
    const id = this.packages.len >>> 0;
    return this.appendPackageWithId(package_, id);
  }

  appendPackageWithId(package_: Pinned<Package<u64>>, id: u32): Package<u64> {
    // Captured for the assertion at the end of the function.
    const nameHash = package_.nameHash;
    const package2 = pinned(package_.copy());
    package2.meta.id = id;
    this.packages.name.push(package2.name);
    this.packages.nameHash.push(package2.nameHash);
    this.packages.resolution.push(package2.resolution.copy());
    this.packages.dependencies.push(package2.dependencies);
    this.packages.resolutions.push(package2.resolutions);
    this.packages.meta.push(package2.meta.copy());
    this.packages.bin.push(package2.bin);
    this.packages.scripts.push(package2.scripts);
    this.packages.len++;
    this.getOrPutId(id, nameHash);
    return package2.copy();
  }

  stringBuilder(): StringBuilder {
    return StringBuilder.new(this.buffers.stringBytes, this.stringPool);
  }

  /**
   * Borrowck-approved disjoint split: returns a fresh `StringBuilder`
   * (borrowing `buffers.stringBytes` + `stringPool`) alongside mutable
   * references to every other `Lockfile` field a caller might need while
   * the builder is live. Use this instead of routing through
   * `*mut Lockfile` + `unsafe { &mut (*ptr).field }` reborrows.
   */
  stringBuilderSplit(): [Pinned<StringBuilder>, LockfileFields] {
    "use inline";
    const { stringBytes, dependencies, resolutions } = this.buffers;
    return [
      StringBuilder.new(stringBytes, this.stringPool),
      new LockfileFields(
        this.packages,
        dependencies,
        resolutions,
        this.overrides,
        this.catalogs,
        this.workspacePaths,
        this.workspaceVersions,
        this.patchedDependencies,
      ),
    ];
  }

  stringBuf(): SemverStringBuf {
    return new SemverStringBuf(this.buffers.stringBytes, this.stringPool);
  }

  /** A placement of `r` bound past `rLoadedPackageCount` was rebound after loading: a change. */
  eql(r: Lockfile, rLoadedPackageCount: usize): boolean {
    const lStringBuf = this.buffers.stringBytes.bytes();
    const rStringBuf = r.buffers.stringBytes.bytes();
    const lLen = this.buffers.hoistedDependencies.length;
    const rLen = r.buffers.hoistedDependencies.length;
    if (lLen !== rLen) return false;
    const sortBuf = pinned(roomy<PathToId>(lLen + rLen));
    const pathBuf = pinned(GenericPath.new());
    const depthBuf = depthBufUninit();
    // Track owned tree-path allocations so they outlive the sort and are freed at scope end.
    const treePaths = pinned(new Vec<Bytes>());
    let sideStarts: [usize, usize] = [0, 0];
    const all: Lasting<[Lockfile, usize][]> = [
      [this, USIZE_MAX],
      [r, rLoadedPackageCount],
    ];
    for (let i = 0; i < 2; i++) {
      const [side, loadedPackageCount] = all[i];
      sideStarts = with2(sideStarts, i, sortBuf.length);
      for (const tree of side.buffers.trees.all()) {
        const pathAndDepth = relativePathAndDepth(
          side.buffers.trees.all(),
          side.buffers.hoistedDependencies.all(),
          side.buffers.dependencies.all(),
          side.buffers.stringBytes.bytes(),
          tree.id,
          pathBuf,
          depthBuf,
          IteratorPathStyle.PkgPath,
        );
        const relPath = pathAndDepth[0];
        const treePath = kept(relPath);
        treePaths.push(treePath);
        for (const depId of tree.dependencies.get<u32>(side.buffers.hoistedDependencies.all())) {
          if (depId === invalid_dependency_id) continue;
          const pkgId = side.buffers.resolutions.room[depId];
          if (pkgId === invalid_package_id) continue;
          if (pkgId >= loadedPackageCount) return false;
          sortBuf.push(new PathToId(pkgId, treePath));
        }
      }
    }
    const at = sideStarts[1];
    const lBuf = subarray(sortBuf.room, 0, at);
    const rBuf = subarray(sortBuf.room, at, sortBuf.length);
    if (lBuf.length !== rBuf.length) return false;
    const lPkgs = this.packages;
    const rPkgs = r.packages;
    const lPkgNames = multiArrayListItemsName(lPkgs);
    const rPkgNames = multiArrayListItemsName(rPkgs);
    const lPkgNameHashes = multiArrayListItemsNameHash(lPkgs);
    const lPkgResolutions = multiArrayListItemsResolution(lPkgs);
    const lPkgBins = multiArrayListItemsBin(lPkgs);
    const lPkgScripts = multiArrayListItemsScripts(lPkgs);
    const rPkgNameHashes = multiArrayListItemsNameHash(rPkgs);
    const rPkgResolutions = multiArrayListItemsResolution(rPkgs);
    const rPkgBins = multiArrayListItemsBin(rPkgs);
    const rPkgScripts = multiArrayListItemsScripts(rPkgs);
    const sorter = new EqlSorter(lStringBuf, lPkgNames, lPkgResolutions);
    sortSliceUnstableBy(lBuf, (a, b) => sorter.order(a, b));
    const sorter2 = new EqlSorter(rStringBuf, rPkgNames, rPkgResolutions);
    sortSliceUnstableBy(rBuf, (a, b) => sorter2.order(a, b));
    const lExternStrings = this.buffers.externStrings.all();
    const rExternStrings = r.buffers.externStrings.all();
    const count = Math.min(lBuf.length, rBuf.length);
    for (let i = 0; i < count; i++) {
      const lIds = lBuf[i];
      const rIds = rBuf[i];
      const lPkgId = lIds.pkgId;
      const rPkgId = rIds.pkgId;
      if (lPkgNameHashes[lPkgId] !== rPkgNameHashes[rPkgId]) return false;
      const lRes = pinned(lPkgResolutions[lPkgId].copy());
      const rRes = pinned(rPkgResolutions[rPkgId].copy());
      if (lRes.tag === TAG_Uninitialized || rRes.tag === TAG_Uninitialized) {
        if (lRes.tag !== rRes.tag) return false;
      } else if (!lRes.eql(rRes, lStringBuf, rStringBuf)) {
        return false;
      }
      if (!Bin.eql(lPkgBins[lPkgId], rPkgBins[rPkgId], lStringBuf, lExternStrings, rStringBuf, rExternStrings)) return false;
      if (!lPkgScripts[lPkgId].eql(rPkgScripts[rPkgId], lStringBuf, rStringBuf)) return false;
    }
    return true;
  }

  hasMetaHashChanged(printNameVersionString: boolean, packagesLen: usize): boolean | ThrownInstallErrorError {
    const previousMetaHash = kept(this.metaHash);
    const result = this.generateMetaHash(printNameVersionString, packagesLen);
    if (result instanceof ThrownInstallErrorError) return result;
    put32(this.metaHash, 0, result);
    return !isSame(previousMetaHash, this.metaHash);
  }

  hashOrder(packagesLen: usize): Vec<u32> {
    const end = packagesLen >>> 0;
    const alphabetizedNames = pinned(new Vec<u32>());
    alphabetizedNames.reserve(Math.max(end - 1, 0));
    for (let item = 1; item < end; item++) alphabetizedNames.push(item);
    const alphabetizer = new Alphabetizer(
      rawSliceFrom(multiArrayListItemsName(this.packages)),
      rawSliceFrom(this.buffers.stringBytes.bytes()),
      rawSliceFrom(multiArrayListItemsResolution(this.packages)),
    );
    sortIndicesUnstable(alphabetizedNames.all(), (a, b) => alphabetizer.order(a, b));
    return alphabetizedNames.moved();
  }

  hashedRows(order: Lasting<u32[]>): Buf {
    const names = multiArrayListItemsName(this.packages);
    const resolutions = multiArrayListItemsResolution(this.packages);
    const bytes = this.buffers.stringBytes.bytes();
    const rows = pinned(new Buf());
    for (const item of order) {
      const formatter = new Formatter();
      resolutions[item].fmt(bytes, PathSep.Any).fmt(formatter);
      addAsUtf8(rows, stringSlice(names[item], bytes));
      rows.push(64);
      rows.addText(formatter.text);
      rows.push(10);
    }
    return rows.moved();
  }

  /** `rows` in the spelling and the order of the file, if it has them all. It can have more. */
  rowsAsStored(rows: Bytes): Pinned<Buf> | null {
    const convertedRows = this.convertedRows;
    if (convertedRows === null) return null;
    const [converted, asStored] = convertedRows.value;
    const missing = pinned(StringHashMap.default2<usize, typeof OfBytes3>(OfBytes3));
    const iterator = split(rows, letters("\n"));
    for (let row = iterator.iteratorNext(); row !== null; row = iterator.iteratorNext()) {
      const hash = missing.hashKey(row);
      const fromKeyHashedNocheck = missing.inner.rawEntryMut().fromKeyHashedNocheck(hash, row);
      let x: Aim<usize>;
      if (fromKeyHashedNocheck.kind === RawEntryMutKind.Occupied) {
        const e = fromKeyHashedNocheck.value;
        const at = e.at;
        x = oneOf(e.map.values.room, at);
      } else {
        const e = fromKeyHashedNocheck.value;
        const at = e.map.add(hash, ownedKey(row), 0);
        x = oneOf(e.map.values.room, at);
      }
      aim<usize>(x, aimed<usize>(x) + 1);
    }
    const found = pinned(new Vec<Bytes>());
    const iterator2 = split(converted.bytes(), letters("\n"));
    const iterator3 = split(asStored.bytes(), letters("\n"));
    const all = pinned(new Vec<Bytes>());
    for (let next = iterator3.iteratorNext(); next !== null; next = iterator3.iteratorNext()) all.push(next);
    const bytess = all.all();
    let count = 0;
    for (let row = iterator2.iteratorNext(); row !== null; row = iterator2.iteratorNext()) {
      if (count >= bytess.length) break;
      const i = count++;
      const stored = bytess[i];
      const missingI = missing.inner.placeOf(row);
      if (missingI !== null && missing.inner.values.room[missingI] >= 1) {
        missing.inner.values.room[missingI]--;
        found.push(stored);
      }
    }
    const values = pinned(missing.values());
    let holds: boolean = true;
    for (let next: usize | null = values.next(); next !== null; next = values.next()) {
      if (next !== 0) {
        holds = false;
        break;
      }
    }
    if (holds) {
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of found.all()) {
        if (!isFirst) buf.push(10);
        isFirst = false;
        buf.add(item);
      }
      return buf;
    }
    return null;
  }

  generateMetaHash(printNameVersionString: boolean, packagesLen: usize): Bytes | ThrownInstallErrorError {
    if (packagesLen <= 1) return kept(ZERO_HASH);
    const stringBuilder = StringStringBuilderStringBuilder.default();
    const rows = pinned(this.hashedRows(this.hashOrder(packagesLen).all()));
    const rows2 = this.rowsAsStored(rows.bytes()) ?? rows;
    stringBuilder.cap += HASH_PREFIX.length + rows2.length + HASH_SUFFIX.length;
    let hasScripts: boolean = false;
    const all = this.scripts.fields();
    for (const [fieldName, scripts] of all) {
      for (const script of scripts.all()) {
        if (script.length !== 0) {
          stringBuilder.fmtCount(`${fieldName}: ${asUtf8(script)}\n`);
          hasScripts = true;
        }
      }
    }
    if (hasScripts) {
      stringBuilder.count(SCRIPTS_BEGIN);
      stringBuilder.count(SCRIPTS_END);
    }
    stringBuilder.allocate();
    stringBuilder.append(HASH_PREFIX);
    stringBuilder.append(rows2.bytes());
    if (hasScripts) {
      stringBuilder.append(SCRIPTS_BEGIN);
      const fields = this.scripts.fields();
      for (const [fieldName, scripts] of fields) {
        for (const script of scripts.all()) {
          if (script.length !== 0) {
            stringBuilder.fmt(`${fieldName}: ${asUtf8(script)}\n`);
          }
        }
      }
      stringBuilder.append(SCRIPTS_END);
    }
    stringBuilder.append(HASH_SUFFIX);
    const len = stringBuilder.len;
    const alphabetizedNameVersionString = cut(stringBuilder.allocatedSlice(), 0, len);
    if (printNameVersionString) {
      flush();
      using unbuffered = disableBufferingScope();
      // `bun pm hash-string` is asked for the hashed bytes; `--verbose` ends up in CI logs.
      if (verboseInstall()) {
        try {
          writer().print(formatted(f => redactedFmt_BStr(alphabetizedNameVersionString, f)));
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          unreachable();
        }
      } else {
        try {
          writer().writeAll(alphabetizedNameVersionString);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          unreachable();
        }
      }
    }
    const digest = kept(ZERO_HASH);
    sha512_256Hash(alphabetizedNameVersionString, digest);
    return kept(digest);
  }

  /**
   * `dependencyBuf` is the buffer that `version` was parsed against. Auto-install passes a
   * package.json's buffer.
   */
  resolvePackageFromNameAndVersion(packageName: Bytes, version: DependencyVersion, dependencyBuf: Bytes): u32 | null {
    const candidates = this.packagesNamed(builderStringHash(packageName));
    const npm = version.tryNpm();
    if (npm === null) return null;
    const npmGroup = npm.version;
    const buf = this.buffers.stringBytes.bytes();
    const resolutions = multiArrayListItemsResolution(this.packages);
    // Root, workspace and folder packages are in the same name index, and `npm()` is only valid
    // for npm packages.
    const found =
      candidates.find(item => {
        const resolution = resolutions[item];
        return resolution.tag === TAG_Npm && npmGroup.satisfies(resolution.npm().version, dependencyBuf, buf);
      }) ?? null;
    return found;
  }

  inTrustedDependencies(name: Bytes): boolean {
    const hash = int(builderStringHash(name) & 0xffffffffn);
    const trustedDependencies = this.trustedDependencies;
    return trustedDependencies !== null && trustedDependencies.containsArrayIdentityContext(hash);
  }

  /**
   * No package.json has a `trustedDependencies` list and a workspace is missing from disk. The
   * missing one may have declared what was recorded.
   */
  static recordedDefaultTrust(
    recorded: Pinned<ArrayHashMap<u32, Bytes, ArrayIdentityContext>>,
  ): ArrayHashMap<u32, Bytes, ArrayIdentityContext> {
    const trusted = pinned(ArrayHashMap.default2<u32, Bytes, ArrayIdentityContext, typeof ArrayIdentityContext>(ArrayIdentityContext));
    for (const entry of MAP.deref().entries) {
      if (entry.isEmpty()) continue;
      const hash = int(entry.hash >> 32n);
      const key = entry.key;
      // bun.lockb records the hash alone.
      const name = recorded.getArrayIdentityContext(hash);
      if (name !== null && (name.length === 0 || isSame(name, key))) trusted.putU32(hash, kept(key), ownHash3, ownEql2);
    }
    return trusted.moved();
  }

  /** Replaces the set with what the package.json files declare, and returns the previous set. */
  readTrustedDependenciesFromManifests(
    manifests: Pinned<WorkspacePackageJSONCache>,
    log: Log,
  ): Pinned<ArrayHashMap<u32, Bytes, ArrayIdentityContext>> | null | ThrownInstallErrorError {
    let trusted: Pinned<ArrayHashMap<u32, Bytes, ArrayIdentityContext>> | null = null as Pinned<
      ArrayHashMap<u32, Bytes, ArrayIdentityContext>
    > | null;
    let memberIsMissing: boolean = false;
    const stringBytes = this.buffers.stringBytes.bytes();
    const all = this.workspacePaths.getValues<[u64], Vec<SemverStringString>, [u64]>();
    const bytess: Lasting<Bytes[]> = [NOTHING];
    const count = 1 + all.length;
    for (let i = 0; i < count; i++) {
      const relativeDir = i < 1 ? bytess[i] : stringSlice(all[i - 1], stringBytes);
      const packageJsonPath = joinTopLevelDir([relativeDir, letters("package.json")]);
      if (packageJsonPath === null) continue;
      const path = packageJsonPath.asSlice();
      const manifestsEntry = manifests.getWithPath(log, path, GetJSONOptions.default());
      let entry: Pinned<MapEntry>;
      switch (manifestsEntry.kind) {
        case GetResultKind.Entry:
          entry = manifestsEntry.value;
          break;
        case GetResultKind.ReadErr: {
          if (relativeDir.length !== 0) {
            // An install also skips a workspace that isn't on disk.
            memberIsMissing = true;
            continue;
          }
          const err = manifestsEntry.value;
          return new ThrownInstallErrorError(err);
        }
        case GetResultKind.ParseErr: {
          const err = manifestsEntry.value;
          return new ThrownInstallErrorError(err);
        }
      }
      const ref = new Ref<Pinned<ArrayHashMap<u32, Bytes, ArrayIdentityContext>> | null>(trusted);
      const result = parseAppendTrustedDependencies(ref, log, entry.source, entry.root);
      trusted = ref.value;
      if (result instanceof ThrownInstallErrorError) return result;
    }
    if (memberIsMissing && trusted === null) {
      const recorded = this.trustedDependencies;
      if (recorded !== null) trusted = Lockfile.recordedDefaultTrust(recorded);
    }
    const old = this.trustedDependencies;
    this.trustedDependencies = trusted;
    return old;
  }

  hasTrustedDependency(
    options: Pinned<PackageManagerPackageManagerOptionsOptions>,
    alias: Bytes,
    pkgName: Bytes,
    resolution: Pinned<ResolutionType<u64>>,
  ): boolean {
    const trustedDependencies = this.trustedDependencies;
    if (trustedDependencies !== null) {
      const trustedName = resolution.trustedName(alias, pkgName);
      const hash = int(builderStringHash(trustedName) & 0xffffffffn);
      const name = trustedDependencies.getArrayIdentityContext(hash);
      const nameIsTrusted = name !== null && name.length !== 0 && isSame(name, trustedName);
      return nameIsTrusted && this.canTrustByName(alias, resolution);
    }
    // Only allow default trusted dependencies for npm packages. Check the
    // resolved package's real name, not the dependency alias, so an
    // `npm:`-aliased package can't inherit trust from a default-trusted
    // name.
    if (resolution.tag !== TAG_Npm || !has(pkgName)) return false;
    const buf = this.buffers.stringBytes.bytes();
    const npm = resolution.npm();
    const url = stringSlice(npm.url, buf);
    if (url.length === 0) return true;
    const registry = options.scopeForPackageName(pkgName).url.href;
    const buffer = pinned(registryTarballUrl(registry, pkgName, npm.version, buf));
    return isSame(url, buffer.bytes());
  }

  /**
   * Returns true if listing `alias` in `trustedDependencies` can make `hasTrustedDependency`
   * return true.
   */
  canTrustByName(alias: Bytes, resolution: Pinned<ResolutionType<u64>>): boolean {
    "use inline";
    return resolution.tag === TAG_Npm || this.declaredByRootOrWorkspace(alias, resolution);
  }

  declaredByRootOrWorkspace(alias: Bytes, resolution: Pinned<ResolutionType<u64>>): boolean {
    const buf = this.buffers.stringBytes.bytes();
    const packages = this.packages;
    const resolutions = multiArrayListItemsResolution(packages);
    const dependenciesLists = multiArrayListItemsDependencies(packages);
    const count = Math.min(resolutions.length, dependenciesLists.length);
    for (let i = 0; i < count; i++) {
      const pkgResolution = resolutions[i];
      const dependencies = dependenciesLists[i];
      if (pkgResolution.tag !== TAG_Workspace && pkgResolution.tag !== TAG_Root) continue;
      const from = dependencies.off;
      const end = dependencies.end();
      for (let depId = from; depId < end; depId++) {
        const dep = this.buffers.dependencies.room[depId];
        if (!isSame(stringSlice(dep.name, buf), alias)) continue;
        const packageId = this.buffers.resolutions.room[depId];
        if (packageId === invalid_package_id || packageId >= resolutions.length) continue;
        if (resolutions[packageId].eql(resolution, buf, buf)) return true;
      }
    }
    return false;
  }
}

/** A workspace whose path from the project root goes through a symlink. */
export class LinkedMember implements Value {
  constructor(
    /** Empty if `realpath` failed. */
    readonly realPath: Bytes,
    readonly isOutside: boolean,
  ) {}

  clone(): LinkedMember {
    return new LinkedMember(kept(this.realPath), this.isOutside);
  }
}

/**
 * The workspaces that are reached through a symlink, or through a junction on Windows. Real paths
 * are only compared with other real paths, because on Windows `realpath` can spell the project
 * root differently than `top_level_dir` does (drive letter, short names).
 */
export class LinkedMembers implements Value {
  constructor(
    /** Keyed by the workspace's path relative to the project root, as bun.lock records it. */
    readonly members: Inline<Pinned<StringHashMap<LinkedMember, Vec<LinkedMember>, typeof OfBytes3>>>,
    /** Folders that are known not to be symlinks, so that each one is only checked once. */
    readonly realFolders: Inline<Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>>>,
    public realRoot: Bytes,
  ) {}

  moved(): LinkedMembers {
    return new LinkedMembers(this.members.moved(), this.realFolders.moved(), this.realRoot);
  }

  become(this: Pinned<LinkedMembers>, other: LinkedMembers): void {
    this.members.become(other.members);
    this.realFolders.become(other.realFolders);
    this.realRoot = other.realRoot;
  }

  clone(this: Pinned<LinkedMembers>): LinkedMembers {
    return new LinkedMembers(this.members.clone_2(), this.realFolders.clone(), kept(this.realRoot));
  }

  static default(): LinkedMembers {
    "use inline";
    return new LinkedMembers(StringHashMap.default2(OfBytes3), StringHashMap.default2(OfBytes3), NOTHING);
  }

  get(this: Pinned<LinkedMembers>, path: Bytes): LinkedMember | null {
    if (this.members.inner.isEmpty()) return null;
    return this.members.inner.get(withoutTrailingSep(path));
  }

  /**
   * Records the workspace at `path` if a symlink leads to it. `isBehindLink` is what the
   * directory listings showed (see `WorkspaceMap.Entry`). `null` means the disk has to be
   * asked.
   */
  see(this: Pinned<LinkedMembers>, path: Bytes, isBehindLink: boolean | null): void {
    "use inline";
    if (isBehindLink !== null && !isBehindLink) return;
    if (isBehindLink !== null && isBehindLink) {
      this.add(path);
      return;
    }
    this.lookAt(path);
  }

  /**
   * Returns true if `path` is `folder` or is inside it. Both must be real paths. An empty path,
   * which means `realpath` failed, never matches.
   */
  static isIn(folder: Bytes, path: Bytes): boolean {
    "use inline";
    return folder.length !== 0 && path.length !== 0 && isParentOrEqual(folder, path) !== ParentEqual.Unrelated;
  }

  /**
   * Checks every folder on the way to the workspace at `path` with `lstat`. This is for a
   * workspace that no directory listing covered.
   */
  lookAt(this: Pinned<LinkedMembers>, path: Bytes): void {
    const path2 = withoutTrailingSep(path);
    if (pathClimbsOut(path2) || this.get(path2) !== null) return;
    let end: usize = 0;
    while (end < path2.length) {
      end = indexOfCharPos(path2, ch("/"), end + 1) ?? path2.length;
      const folder = cut(path2, 0, end);
      if (this.realFolders.inner.containsKeyBytes(folder)) continue;
      const abs = pinned(GenericPath.resolve([FileSystem.get().topLevelDir(), folder]));
      const result = caught(() => lstat(abs.asSlice()), ThrownSysErrorError);
      const isLink = !(!(result instanceof ThrownSysErrorError) && kindFromMode(result.stMode) !== FileKind.SymLink);
      if (isLink) {
        this.add(path2);
        return;
      }
      this.realFolders.putTrue(folder, true);
      resultUnwrapOrOom_UnitAllocError(true);
    }
  }

  /** Records the workspace at `path`, which is known to be reached through a symlink. */
  add(this: Pinned<LinkedMembers>, path: Bytes): void {
    const path2 = withoutTrailingSep(path);
    if (pathClimbsOut(path2) || this.get(path2) !== null) return;
    if (this.realRoot.length === 0) this.realRoot = LinkedMembers.realPathOf(letters("."));
    const realPath = LinkedMembers.realPathOf(path2);
    const isOutside = !LinkedMembers.isIn(this.realRoot, realPath);
    const member = new LinkedMember(realPath, isOutside);
    this.members.put<typeof OfBytes3>(path2, member);
    resultUnwrapOrOom_UnitAllocError(true);
  }

  /**
   * `path` is absolute or relative to the project root. Returns an empty path if `realpath`
   * fails.
   */
  static realPathOf(path: Bytes): Bytes {
    const realBuf = pinned(pathBufferPoolGet());
    try {
      const path2 = pinned(GenericPath.resolve([FileSystem.get().topLevelDir(), path]));
      const realPath = caught(() => realpath(path2.asSlice(), realBuf.buf), ThrownSysErrorError);
      if (!(realPath instanceof ThrownSysErrorError)) return kept(realPath);
      return NOTHING;
    } finally {
      realBuf.drop();
    }
  }
}

export class DepSorter implements Value {
  constructor(readonly lockfile: Lockfile) {}

  isLessThan(l: u32, r: u32): boolean {
    const depsBuf = this.lockfile.buffers.dependencies.all();
    const stringBuf = this.lockfile.buffers.stringBytes.bytes();
    const lDep = depsBuf[l];
    const rDep = depsBuf[r];
    const cmp2 = behaviorCmp(lDep.behavior, rDep.behavior);
    if (cmp2 < 0) return true;
    if (cmp2 > 0) return false;
    return stringImmutableOrder(stringSlice(lDep.name, stringBuf), stringSlice(rDep.name, stringBuf)) === -1;
  }
}

export class Scripts implements Value {
  constructor(
    readonly preinstall: Inline<Pinned<Vec<Bytes>>>,
    readonly install: Inline<Pinned<Vec<Bytes>>>,
    readonly postinstall: Inline<Pinned<Vec<Bytes>>>,
    readonly preprepare: Inline<Pinned<Vec<Bytes>>>,
    readonly prepare: Inline<Pinned<Vec<Bytes>>>,
    readonly postprepare: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  become(this: Pinned<Scripts>, other: Scripts): void {
    this.preinstall.become(other.preinstall);
    this.install.become(other.install);
    this.postinstall.become(other.postinstall);
    this.preprepare.become(other.preprepare);
    this.prepare.become(other.prepare);
    this.postprepare.become(other.postprepare);
  }

  moved(): Scripts {
    return new Scripts(
      this.preinstall.moved(),
      this.install.moved(),
      this.postinstall.moved(),
      this.preprepare.moved(),
      this.prepare.moved(),
      this.postprepare.moved(),
    );
  }

  static default(): Scripts {
    "use inline";
    return new Scripts(
      /* preinstall */ new Vec<Bytes>(),
      /* install */ new Vec<Bytes>(),
      /* postinstall */ new Vec<Bytes>(),
      /* preprepare */ new Vec<Bytes>(),
      /* prepare */ new Vec<Bytes>(),
      /* postprepare */ new Vec<Bytes>(),
    );
  }

  /** Indexed mutable access matching `NAMES` order. */
  hookMut(this: Pinned<Scripts>, i: usize): Pinned<Vec<Bytes>> {
    switch (i) {
      case 0:
        return this.preinstall;
      case 1:
        return this.install;
      case 2:
        return this.postinstall;
      case 3:
        return this.preprepare;
      case 4:
        return this.prepare;
      case 5:
        return this.postprepare;
      default:
        unreachable();
    }
  }

  /**
   * (name, &entries) in `NAMES` order — single source of truth for the name half.
   * The field-ref half stays hand-listed (no field-by-name reflection),
   * but the string half is derived from `NAMES` so the literals exist exactly once.
   */
  fields(this: Pinned<Scripts>): Lasting<[string, Pinned<Vec<Bytes>>][]> {
    "use inline";
    return [
      [SCRIPTS_NAMES[0], this.preinstall],
      [SCRIPTS_NAMES[1], this.install],
      [SCRIPTS_NAMES[2], this.postinstall],
      [SCRIPTS_NAMES[3], this.preprepare],
      [SCRIPTS_NAMES[4], this.prepare],
      [SCRIPTS_NAMES[5], this.postprepare],
    ];
  }
}

export const SCRIPTS_NAMES: Lasting<string[]> = ["preinstall", "install", "postinstall", "preprepare", "prepare", "postprepare"];

export const enum LockfileFormat {
  Text,
  Binary,
}

export function lockfileFormatFilename(self: LockfileFormat): Bytes {
  "use inline";
  if (self === LockfileFormat.Text) return FILENAME_Z;
  return zStrFromSliceWithNul(letters("bun.lockb\u0000"));
}

export const enum LoadStep {
  OpenFile,
  ReadFile,
  ParseFile,
  Migrating,
}

export function loadStepVerb(self: LoadStep): string {
  "use inline";
  switch (self) {
    case LoadStep.OpenFile:
      return "open";
    case LoadStep.ReadFile:
      return "read";
    case LoadStep.ParseFile:
      return "parse";
    default:
      return "migrate";
  }
}

export const enum Migrated {
  None,
  Npm,
  Yarn,
  Pnpm,
}

export class LoadResultErr implements Value {
  constructor(
    readonly step: LoadStep,
    readonly value: InstallErrorError,
    readonly lockfilePath: Bytes,
    readonly format: LockfileFormat,
  ) {}

  static of(step: LoadStep, value: InstallErrorError, format: LockfileFormat): LoadResult {
    "use inline";
    return { kind: LoadResultKind.Err, value: new LoadResultErr(step, value, /* lockfilePath */ lockfileFormatFilename(format), format) };
  }

  /**
   * Used by the commands that exit on this error. `bun install` continues and prints a different
   * message.
   */
  report(log: Log): void {
    "use cold";
    if (reportedUnsupportedLockfileVersion(this)) return;
    errGeneric("failed to {s} lockfile: {s}", [loadStepVerb(this.step), errorName(this.value)]);
    printLogErrors(log);
  }
}

const FILENAME_Z: Bytes = zStrFromSliceWithNul(letters("bun.lock\u0000"));

export function printLogErrors(log: Log): void {
  "use inline";
  if (log.hasErrors()) log.print(errorWriter());
}

export class LoadResultOk implements Value {
  constructor(
    readonly migrated: Migrated,
    readonly serializerResult: SerializerLoadResult,
    readonly format: LockfileFormat,
  ) {}
}

/** How a load went. On `Ok`, what was loaded is in the `Lockfile` that the load was called on. */
export const enum LoadResultKind {
  NotFound,
  Err,
  Ok,
}
export type LoadResult =
  | { readonly kind: LoadResultKind.NotFound }
  | { readonly kind: LoadResultKind.Err; readonly value: LoadResultErr }
  | { readonly kind: LoadResultKind.Ok; readonly value: LoadResultOk };

export function loadResultLoadedFromTextLockfile(self: LoadResult): boolean {
  switch (self.kind) {
    case LoadResultKind.NotFound:
      return false;
    case LoadResultKind.Err: {
      const err = self.value;
      return err.format === LockfileFormat.Text;
    }
    case LoadResultKind.Ok:
      return self.value.format === LockfileFormat.Text;
  }
}

export function loadResultLoadedFromBinaryLockfile(self: LoadResult): boolean {
  switch (self.kind) {
    case LoadResultKind.NotFound:
      return false;
    case LoadResultKind.Err: {
      const err = self.value;
      return err.format === LockfileFormat.Binary;
    }
    case LoadResultKind.Ok:
      return self.value.format === LockfileFormat.Binary;
  }
}

export function loadResultMigratedFromNpm(self: LoadResult): boolean {
  "use inline";
  if (self.kind === LoadResultKind.Ok) {
    if (self.value.migrated === Migrated.Npm) return true;
  }
  return false;
}

export function loadResultMigratedFromPnpm(self: LoadResult): boolean {
  "use inline";
  if (self.kind === LoadResultKind.Ok) {
    if (self.value.migrated === Migrated.Pnpm) return true;
  }
  return false;
}

export function loadResultMigratedFrom(self: LoadResult): string | null {
  if (self.kind === LoadResultKind.Ok) {
    switch (self.value.migrated) {
      case Migrated.None:
        return null;
      case Migrated.Npm:
        return "package-lock.json";
      case Migrated.Yarn:
        return "yarn.lock";
      default:
        return "pnpm-lock.yaml";
    }
  } else {
    return null;
  }
}

export function loadResultSaveFormat(self: LoadResult, options: Pinned<PackageManagerPackageManagerOptionsOptions>): LockfileFormat {
  const saveTextLockfile = options.saveTextLockfile;
  if (saveTextLockfile !== null && saveTextLockfile) return LockfileFormat.Text;
  if (self.kind === LoadResultKind.NotFound && saveTextLockfile === null) return LockfileFormat.Text;
  if (self.kind === LoadResultKind.NotFound && saveTextLockfile !== null && !saveTextLockfile) return LockfileFormat.Binary;
  if (self.kind === LoadResultKind.Err) {
    // an error occurred, but we still loaded from an existing lockfile
    return self.value.format;
  }
  if (self.kind === LoadResultKind.Ok) {
    const ok = self.value;
    if (ok.migrated === Migrated.None) return ok.format;
  }
  if (self.kind === LoadResultKind.Ok && saveTextLockfile !== null && !saveTextLockfile) return LockfileFormat.Binary;
  // a new project: text lockfile unless saveTextLockfile is false in bunfig
  return LockfileFormat.Text;
}

/** configVersion and boolean for if the configVersion previously existed/needs to be saved to lockfile */
export function loadResultChooseConfigVersion(self: LoadResult, lockfile: Lockfile): [ConfigVersion, boolean] {
  if (self.kind === LoadResultKind.NotFound || self.kind === LoadResultKind.Err) return [CONFIG_VERSION_CURRENT, true];
  const migrated = self.value.migrated;
  const configVersion = lockfile.savedConfigVersion;
  if (migrated === Migrated.None && configVersion !== null) return [configVersion, false];
  if (migrated === Migrated.Pnpm) return [ConfigVersion.V1, true];
  // npm, yarn, or an existing bun project without configVersion
  return [ConfigVersion.V0, true];
}

/** Resolves `Auto` the way `bun install` picks the linker for this lockfile; never returns `Auto`. */
export function loadResultNodeLinker(self: LoadResult, lockfile: Lockfile, configured: NodeLinker): NodeLinker {
  "use inline";
  return resolveNodeLinker(
    configured,
    loadResultChooseConfigVersion(self, lockfile)[0],
    self.kind === LoadResultKind.Ok && lockfile.workspacePaths.len() > 0,
  );
}

/** Returns the linker for the project in the cwd. Never returns `Auto`. */
export function resolveNodeLinker(configured: NodeLinker, configVersion: ConfigVersion, hasWorkspaces: boolean): NodeLinker {
  if (configured !== NodeLinker.Auto) return configured;
  // No linker is configured, so a `node_modules` that `--linker=isolated` created stays isolated.
  let holds: boolean = configVersion === ConfigVersion.V1 && hasWorkspaces;
  if (!holds) {
    try {
      holds = directoryExistsAt(fdCwd(), RESOLVE_NODE_LINKER_Z);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      holds = false;
    }
  }
  if (holds) return NodeLinker.Isolated;
  return NodeLinker.Hoisted;
}

function cleanVerboseTimerStart(): Timer | ThrownInstallErrorError {
  "use cold";
  try {
    return timerStart();
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
}

function cleanVerboseReportCold(old: Lockfile, new_: Lockfile, timer: Timer | null): void {
  "use cold";
  const p = old.packages.len;
  const p2 = new_.packages.len;
  const p3 = fmtDurationOneDecimal(timerRead(timer!));
  printTo(Destination.Stderr, `Clean lockfile: ${p} packages - ${p2} packages in ${displayed(p3)}\n`);
}

function cleanMigratePatchedDependenciesCold(old: Lockfile, new_: Lockfile): true | ThrownInstallErrorError {
  "use cold";
  const builder = pinned(StringBuilder.new(new_.buffers.stringBytes, new_.stringPool));
  const all = old.patchedDependencies.getKeys();
  const values = old.patchedDependencies.getValues<PatchedDep, Vec<PatchedDep>, PatchedDep>();
  const count = Math.min(all.length, values.length);
  for (let i = 0; i < count; i++) {
    const k = all[i];
    const v = values[i];
    let patchdep = v;
    const next = builder.append<SemverStringString, typeof OfU642>(stringSlice(patchdep.path, old.buffers.stringBytes.bytes()), OfU642);
    patchdep = patchdep.withPath(next);
    new_.patchedDependencies.put(k, patchdep, ownHash3, ownEql2);
  }
  builder.padRepeats();
  return true;
}

class MetaHashFormatter implements Value {
  constructor(readonly metaHash: Bytes) {}

  fmt(f: Formatter): true | null {
    // Alternating uppercase/lowercase hex groups; `HexBytes` emits two
    // digits per byte, contiguous, no separators.
    const remain = this.metaHash;
    f.add(
      `${formatted(f => hexBytesFmt(cut(remain, 0, 8), f, false))}-${formatted(f => hexBytesFmt(cut(remain, 8, 16), f, true))}-${formatted(f => hexBytesFmt(cut(remain, 16, 24), f, false))}-${formatted(f => hexBytesFmt(cut(remain, 24, 32), f, true))}`,
    );
    return true;
  }
}

export class Cloner implements Value {
  constructor(
    readonly cloneQueue: Inline<Pinned<Vec<PendingResolution>>>,
    /** Bound in `flush`, once `cloneQueue` has decided which targets survive. */
    readonly weakPeers: Inline<Pinned<Vec<PendingResolution>>>,
    readonly lockfile: Lockfile,
    readonly old: Lockfile,
    readonly mapping: Lasting<u32[]>,
    readonly log: Log,
    readonly oldPreinstallState: Inline<Pinned<Vec<PreinstallState>>>,
    readonly manager: PackageManager,
  ) {}

  /**
   * Returns a required peer whose dropped target was the last package with that name, so nothing
   * would bind it again.
   */
  peerOnLastCopy(this: Pinned<Cloner>): PendingResolution | null {
    const nameHashes = multiArrayListItemsNameHash(this.old.packages);
    const dependencies = this.lockfile.buffers.dependencies.all();
    const all = this.weakPeers.all();
    const x = positionFrom(0, all.length, i => {
      const peer = all[i];
      return (
        this.mapping[peer.oldResolution] === invalid_package_id &&
        !behaviorIsOptionalPeer(dependencies[peer.resolveId].behavior) &&
        this.lockfile.packagesNamed(nameHashes[peer.oldResolution]).length === 0
      );
    });
    if (x === null) return null;
    return this.weakPeers.swapRemoveNumber(x);
  }

  /**
   * Returns whether hoisting rebound a dependency to a different package than the one that was
   * copied for it. Always false with a frozen lockfile, where the caller does not need to know.
   */
  flush(this: Pinned<Cloner>): boolean | ThrownInstallErrorError {
    const maxPackageId = this.old.packages.len;
    for (;;) {
      const pendingResolution = this.cloneQueue.length > 0 ? this.cloneQueue.pop() : null;
      const toClone = pendingResolution ?? this.peerOnLastCopy();
      if (toClone === null) break;
      const mapping = this.mapping[toClone.oldResolution];
      if (mapping < maxPackageId) {
        this.lockfile.buffers.resolutions.room[toClone.resolveId] = mapping;
        continue;
      }
      const at = toClone.oldResolution;
      const oldPackage = pinned(
        new Package<u64>(
          this.old.packages.name.room[at],
          this.old.packages.nameHash.room[at],
          this.old.packages.resolution.room[at].copy(),
          this.old.packages.dependencies.room[at],
          this.old.packages.resolutions.room[at],
          this.old.packages.meta.room[at].copy(),
          this.old.packages.bin.room[at],
          this.old.packages.scripts.room[at],
        ).copy(),
      );
      const newId = oldPackage.clone(this);
      if (newId instanceof ThrownInstallErrorError) return newId;
      this.lockfile.buffers.resolutions.room[toClone.resolveId] = newId;
    }
    // bun.lock.rs binds these before hoisting; the hoist below has to see the same bindings.
    for (const pending of this.weakPeers.drainFrom(0)) {
      const mapping = this.mapping[pending.oldResolution];
      if (mapping < maxPackageId) this.lockfile.buffers.resolutions.room[pending.resolveId] = mapping;
    }
    // cloning finished, items in lockfile buffer might have a different order, meaning
    // package ids and dependency ids have changed
    clearCachedItemsDependingOnLockfileBuffer(this.manager);
    let movedARow: boolean = false;
    if (this.lockfile.packages.len !== 0) {
      const copied: Pinned<Vec<u32>> | null = !enableFrozenLockfile(this.manager.options.enable)
        ? this.lockfile.buffers.resolutions.clone()
        : null;
      try {
        this.lockfile.resolve(this.log);
      } catch (e) {
        if (!(e instanceof ThrownSubtreeError)) throw e;
        return new ThrownInstallErrorError(errorFrom_413());
      }
      let holds: boolean;
      if (copied !== null) {
        const all = copied.all();
        const all2 = this.lockfile.buffers.resolutions.all();
        const count = Math.min(all.length, all2.length);
        holds = anyFrom(0, count, i => {
          const before = all[i];
          return before !== all2[i] && before !== invalid_package_id;
        });
      } else {
        holds = false;
      }
      movedARow = holds;
    }
    // capacity is used for calculating byte size
    // so we need to make sure it's exact
    if (this.lockfile.packages.name.capacity() !== this.lockfile.packages.len && this.lockfile.packages.len > 0) {
      const n = this.lockfile.packages.len;
      this.lockfile.packages.name.length = n;
      this.lockfile.packages.nameHash.length = n;
      this.lockfile.packages.resolution.length = n;
      this.lockfile.packages.dependencies.length = n;
      this.lockfile.packages.resolutions.length = n;
      this.lockfile.packages.meta.length = n;
      this.lockfile.packages.bin.length = n;
      this.lockfile.packages.scripts.length = n;
      this.lockfile.packages.len = n;
    }
    return movedARow;
  }
}

export class PendingResolution implements Value {
  constructor(
    readonly oldResolution: u32,
    readonly resolveId: u32,
  ) {}
}

/** Returns `<registry>/<name>/-/<name without its scope>-<version>.tgz`. */
function registryTarballUrl(registry: Bytes, name: Bytes, version: VersionType<u64>, buf: Bytes): Buf {
  "use inline";
  const url = pinned(new Buf());
  // Writing to a `Vec` does not fail.
  buildUrlWithPrinter<true | null>(registry, name, version, buf, args => {
    url.addText(args);
    return true;
  });
  return url.moved();
}

export class Printer implements Value {
  constructor(
    readonly lockfile: Lockfile,
    readonly options: Pinned<PackageManagerPackageManagerOptionsOptions>,
    readonly successfullyInstalled: Pinned<DynamicBitSet> | null,
    readonly updates: Lasting<Pinned<UpdateRequest>[]>,
  ) {}

  static print(log: Log, inputLockfilePath: Bytes): true | ThrownInstallErrorError {
    "use cold";
    let lockfilePath: Pinned<GenericPath<Pinned<HeapBackend>>>;
    if (isAbsolute(inputLockfilePath)) {
      lockfilePath = GenericPath.fromU8(inputLockfilePath);
    } else {
      using cwdBuf = pinned(pathBufferPoolGet());
      let bytes: Bytes;
      try {
        bytes = getcwdZ(cwdBuf.buf);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
      }
      const path = pinned(GenericPath.resolve([bytes, inputLockfilePath]));
      path.copyTrailingSepFrom(inputLockfilePath);
      lockfilePath = path;
    }
    const all = lockfilePath.asSlice();
    if (all.length > 0 && all[0] === SEP) {
      let result: true | ThrownSysErrorError;
      try {
        const self = pinned(GenericPath.fromU8(dirnameOrRoot(lockfilePath.asSlice())));
        chdir(self.asSlice());
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
    }
    // An entry point (`bun bun.lockb`): the resolver FS singleton may not exist yet.
    let fileSystem: Pinned<FileSystem> | null;
    try {
      fileSystem = FileSystem.init(null);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromResolverErrorError(e.error));
    }
    const lockfile = Lockfile.default();
    // git's textconv hands over `<random>_bun.lockb`. `bun bun.lockb` also prints a bun.lock.
    let bytes: Pinned<Buf> | ThrownSysErrorError;
    try {
      bytes = File.readFromFd(fdCwd(), lockfilePath.asSlice());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      bytes = e;
    }
    const loadFromDisk: LoadResult = !(bytes instanceof ThrownSysErrorError)
      ? lockfile.loadFromBytes(null, bytes, log)
      : lockfile.loadFromCwd(null, log, false);
    switch (loadFromDisk.kind) {
      case LoadResultKind.Err: {
        const cause2 = loadFromDisk.value;
        let doing: string;
        let end: string;
        switch (cause2.step) {
          case LoadStep.OpenFile:
            doing = "opening";
            end = ".";
            break;
          case LoadStep.ParseFile:
            doing = "parsing";
            end = "";
            break;
          case LoadStep.ReadFile:
            doing = "reading";
            end = "";
            break;
          default:
            doing = "while migrating";
            end = "";
            break;
        }
        const p = errorName(cause2.value);
        if (enableColorFor(Destination.Stderr)) {
          printTo(Destination.Stderr, `\u001b[0m\u001b[31merror\u001b[0m ${doing} lockfile:\u001b[0m ${p}${end}\n`);
        } else {
          printTo(Destination.Stderr, `error ${doing} lockfile: ${p}${end}\n`);
        }
        printLogErrors(log);
        crash();
      }
      case LoadResultKind.NotFound: {
        const p = new QuotedFormatter(lockfilePath.asSlice());
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: lockfile not found: ${displayed(p)}\n`);
        crash();
      }
      case LoadResultKind.Ok:
        lockfile.convertWindowsPaths(fdCwd());
        break;
    }
    const lockfilePrint = print(lockfile, new Ref<Pinned<Writer>>(writerBuffered()));
    if (!!(lockfilePrint instanceof ThrownInstallErrorError)) {
      if (lockfilePrint instanceof ThrownInstallErrorError && lockfilePrint.error.kind === ErrorKind.Alloc) unreachable();
      if (lockfilePrint instanceof ThrownInstallErrorError && lockfilePrint.error.kind === ErrorKind.WriteFailed) return true;
      if (!(lockfilePrint instanceof ThrownInstallErrorError)) unreachable();
      return new ThrownInstallErrorError(lockfilePrint.error);
    }
    flush();
    return true;
  }
}

/**
 * Writes a temporary file (with `mode` minus the umask) and renames it over `filename`. Returns
 * false if the file already had these bytes.
 */
export function replaceInCwd(filename: Bytes, bytes: Bytes, mode: u32): boolean {
  const result = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), filename), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError) && isSame(result.bytes(), bytes)) return false;
  const tmpnameBuf = zeros(64);
  const random = zeros(8);
  randBytes(random);
  let cursor = tmpnameBuf;
  const startLen = cursor.length;
  const bytes2 = bytesNear(`${asUtf8(extension(filename))}-${formatted(f => hexBytesFmt(random, f, true))}.tmp\u0000`);
  const fits = Math.min(bytes2.length, cursor.length);
  cursor.set(bytes2.subarray(0, fits));
  cursor = cursor.subarray(fits);
  const written = startLen - cursor.length;
  const tmpname = zStrFromBuf(tmpnameBuf, written - 1);
  let result2: true | ThrownSysErrorErrorAndStr;
  try {
    const flags = CREAT | EXCL | WRONLY;
    let tmp: Tmpfile<Bytes, Fd>;
    try {
      tmp = Tmpfile.open_4(fdCwd(), tmpname, flags, mode);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownSysErrorErrorAndStr([e.error, "failed to create temporary file to save lockfile"]);
    }
    let result3Lives = true;
    try {
      try {
        borrow(tmp.file.value).writeAll(bytes);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownSysErrorErrorAndStr([e.error, "failed to write lockfile"]);
      }
      try {
        result3Lives = false;
        tmp.finish(filename);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorErrorAndTmpfileZStrFd)) throw e;
        const f = (given: [Pinned<SysErrorError>, Tmpfile<Bytes, Fd>]): [Pinned<SysErrorError>, string] => {
          const e = given[0];
          try {
            return [e, "Failed to replace old lockfile with new lockfile on disk"];
          } finally {
            dropTmpfileZStrFd(given[1]);
          }
        };
        throw new ThrownSysErrorErrorAndStr(f(e.error));
      }
    } finally {
      if (result3Lives) dropTmpfileZStrFd(tmp);
    }
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorErrorAndStr)) throw e;
    result2 = e;
  }
  if (result2 instanceof ThrownSysErrorErrorAndStr) {
    const e = result2.error[0];
    const what = result2.error[1];
    errSys(e, what);
    crash();
  }
  return true;
}

/**
 * The workspace an npm range on `nameHash`'s package links to instead of the registry: the
 * workspace of that name, when the range satisfies its version or is a `*` range (which links even
 * a workspace without a version, https://github.com/oven-sh/bun/pull/10899#issuecomment-2099609419).
 */
export function linkedWorkspacePath(
  linkWorkspacePackages: boolean,
  workspacePaths: Pinned<ArrayHashMap<u64, SemverStringString, ArrayIdentityContextU64>>,
  workspaceVersions: Pinned<ArrayHashMap<u64, VersionType<u64>, ArrayIdentityContextU64>>,
  nameHash: u64,
  range: Pinned<Group>,
  buf: Bytes,
): SemverStringString | null {
  return linkedWorkspacePathIn(linkWorkspacePackages, workspacePaths, workspaceVersions, nameHash, range, buf, buf);
}

/** `range` was parsed against `rangeBuf`, which is not the lockfile's `buf`. */
export function linkedWorkspacePathIn(
  linkWorkspacePackages: boolean,
  workspacePaths: Pinned<ArrayHashMap<u64, SemverStringString, ArrayIdentityContextU64>>,
  workspaceVersions: Pinned<ArrayHashMap<u64, VersionType<u64>, ArrayIdentityContextU64>>,
  nameHash: u64,
  range: Pinned<Group>,
  rangeBuf: Bytes,
  buf: Bytes,
): SemverStringString | null {
  if (!linkWorkspacePackages) return null;
  const path = workspacePaths.get_2(nameHash, ownHash3, ownEql2);
  if (path === null) return null;
  if (range.isStar()) return path;
  const version = workspaceVersions.get_2(nameHash, ownHash3, ownEql2);
  if (version === null) return null;
  return range.satisfies(version, rangeBuf, buf) ? path : null;
}

/** Resolves `parts` against the project root. `null` if it doesn't fit in a path buffer. */
export function joinTopLevelDir(parts: Lasting<Bytes[]>): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
  const path = pinned(GenericPath.fromTopLevelDir());
  path.resolveInPlace(parts);
  return orNull(() => path.checkLen(), ThrownNameTooLong);
}

const ROOT: u32 = 0;

export class Scratch implements Value {
  constructor(
    readonly duplicateCheckerMap: Inline<Pinned<HashMap<u64, Loc, IdentityContext<u64>, typeof OfIdentityContextU64>>>,
    readonly dependencyListQueue: Inline<Pinned<DependencyQueue>>,
    /** `bit[dependency_id]`: this resolve reached it below a dependency that the installers filter. */
    readonly unplacedSubtree: Inline<Pinned<DynamicBitSet>>,
    /** `bit[dependency_id]`: it keeps its bun.lock package until its source is read again. */
    readonly refreshing: Inline<Pinned<DynamicBitSet>>,
  ) {}

  become(this: Pinned<Scratch>, other: Scratch): void {
    this.duplicateCheckerMap.become(other.duplicateCheckerMap);
    this.dependencyListQueue.become(other.dependencyListQueue);
    this.unplacedSubtree.become(other.unplacedSubtree);
    this.refreshing.become(other.refreshing);
  }

  moved(): Scratch {
    return new Scratch(
      this.duplicateCheckerMap.moved(),
      this.dependencyListQueue.moved(),
      this.unplacedSubtree.moved(),
      this.refreshing.moved(),
    );
  }

  static init(): Scratch {
    "use inline";
    return new Scratch(
      /* duplicateCheckerMap */ HashMap.default2(OfIdentityContextU64),
      /* dependencyListQueue */ DependencyQueue.init(),
      /* unplacedSubtree */ DynamicBitSet.default(),
      /* refreshing */ DynamicBitSet.default(),
    );
  }
}

/** Dependencies of one package, or a single dependency, that wait for their turn to be resolved. */
export class QueuedRows implements Value {
  constructor(
    readonly rows: ExternalSlice<Pinned<Dependency>>,
    /** True in the peer pass, where a peer dependency may install a package of its own. */
    readonly installPeer: boolean,
    /**
     * True for a dependency that the command itself wants resolved, false for the dependencies
     * of a package that was just resolved. An error while resolving the former is logged.
     */
    readonly fromCommand: boolean,
  ) {}

  withRows(value: ExternalSlice<Pinned<Dependency>>): QueuedRows {
    "use inline";
    return new QueuedRows(value, this.installPeer, this.fromCommand);
  }
}

/** One first-in, first-out list of `DependencyQueue`. */
export class Lane implements Value {
  constructor(
    readonly items: Inline<Pinned<LinearFifo<QueuedRows, Lasting<QueuedRows[]>, typeof OfQueuedRowss>>>,
    /** How many items have left the lane so far. */
    public finished: usize,
    /** Counted like `finished`: every item before this one has started its downloads. */
    public requested: usize,
  ) {}

  become(this: Pinned<Lane>, other: Lane): void {
    this.items.become(other.items);
    this.finished = other.finished;
    this.requested = other.requested;
  }

  moved(): Lane {
    return new Lane(this.items.moved(), this.finished, this.requested);
  }

  static init(): Lane {
    "use inline";
    return new Lane(LinearFifo.init2<QueuedRows, typeof OfQueuedRowss, QueuedRows>(OfQueuedRowss), 0, 0);
  }

  isEmpty(this: Pinned<Lane>): boolean {
    return this.items.count === 0;
  }

  /** Drops the rows of the first item that come before `next`. */
  finishRowsBefore(this: Pinned<Lane>, next: u32): void {
    let index: usize = this.items.head + 0;
    index = int(u64(index) & u64(this.items.bufLen() - 1) & 0x7fffffffffffn);
    this.items.buf[index] = this.items.buf[index].withRows(ExternalSlice.new(next, (this.items.buf[index].rows.end() - next) >>> 0));
    if (this.items.buf[index].rows.len === 0) {
      this.items.discard(1);
      this.finished++;
    }
  }

  /** `skipsFirstRow` is true if the first row of this lane is the one that the queue waits for. */
  nextUnrequested(this: Pinned<Lane>, skipsFirstRow: boolean): QueuedRows | null {
    const index = Math.max(this.requested, this.finished) - this.finished;
    if (index >= this.items.count) return null;
    this.requested = this.finished + index + 1;
    let peekItem = this.items.peekItem<QueuedRows, typeof OfQueuedRowss>(index);
    if (index === 0 && skipsFirstRow)
      peekItem = peekItem.withRows(ExternalSlice.new((peekItem.rows.off + 1) >>> 0, (peekItem.rows.len - 1) >>> 0));
    return peekItem;
  }

  clear(this: Pinned<Lane>): void {
    "use inline";
    const queued = this.items.count;
    this.items.discard(queued);
    this.finished += queued;
  }
}

/**
 * The dependencies that are not resolved yet, in the order in which they will be. Only the one at
 * the front is ever resolved, so bun.lock does not depend on which manifest arrives first.
 */
export class DependencyQueue implements Value {
  constructor(
    /**
     * What the command wants resolved. All of it comes before anything in `found`, as it does
     * when every manifest is cached and a command's dependencies are resolved on the spot.
     */
    readonly commanded: Inline<Pinned<Lane>>,
    /**
     * What `pushCommanded` was asked to resolve. It can differ from the row in the lockfile:
     * `bun audit fix` asks for one exact version of a dependency that declares a range.
     */
    readonly askedAs: Inline<Pinned<HashMap<u32, Pinned<Dependency>, AutoHashContext, typeof OfAutoHashContext21>>>,
    /** The dependencies of the packages that were resolved. */
    readonly found: Inline<Pinned<Lane>>,
    /** The task that fetches the manifest of the dependency at the front, once it was tried. */
    public waitsFor: Id | null,
  ) {}

  become(this: Pinned<DependencyQueue>, other: DependencyQueue): void {
    this.commanded.become(other.commanded);
    this.askedAs.become(other.askedAs);
    this.found.become(other.found);
    this.waitsFor = other.waitsFor;
  }

  moved(): DependencyQueue {
    return new DependencyQueue(this.commanded.moved(), this.askedAs.moved(), this.found.moved(), this.waitsFor);
  }

  static init(): DependencyQueue {
    "use inline";
    return new DependencyQueue(
      /* commanded */ Lane.init(),
      /* askedAs */ HashMap.default2(OfAutoHashContext21),
      /* found */ Lane.init(),
      /* waitsFor */ null,
    );
  }

  /** Queues one dependency that the command wants resolved, as the caller describes it. */
  pushCommanded(this: Pinned<DependencyQueue>, id: u32, dependency: Pinned<Dependency>, installPeer: boolean): void {
    this.askedAs.putU32(id, dependency);
    this.push(new QueuedRows(ExternalSlice.new(id, 1), installPeer, true));
  }

  /**
   * Returns the dependency to resolve instead of the lockfile's row `id`, if `pushCommanded`
   * queued one.
   */
  withAskedAs(this: Pinned<DependencyQueue>, id: u32): Pinned<Dependency> | null {
    "use inline";
    if (this.askedAs.isEmpty()) return null;
    return this.askedAs.get(id, autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
  }

  push(this: Pinned<DependencyQueue>, queuedRows: QueuedRows): void {
    if (queuedRows.rows.len === 0) return;
    if (!queuedRows.fromCommand) {
      this.found.items.writeItem(queuedRows);
      return;
    }
    // It may be the new front of the queue.
    if (this.commanded.isEmpty()) this.waitsFor = null as u64 | null;
    this.commanded.items.writeItem(queuedRows);
  }

  isEmpty(this: Pinned<DependencyQueue>): boolean {
    "use inline";
    return this.commanded.isEmpty() && this.found.isEmpty();
  }

  /** Returns true if a dependency that the command wants resolved is still waiting for its turn. */
  hasCommandedRows(this: Pinned<DependencyQueue>): boolean {
    return !this.commanded.isEmpty();
  }

  /** Returns the item at the front. Its first row is the next one to resolve. */
  head(this: Pinned<DependencyQueue>): QueuedRows | null {
    "use inline";
    if (!this.commanded.isEmpty()) return this.commanded.items.peekItem<QueuedRows, typeof OfQueuedRowss>(0);
    return !this.found.isEmpty() ? this.found.items.peekItem<QueuedRows, typeof OfQueuedRowss>(0) : null;
  }

  /**
   * Marks the rows of `head` that come before `next` as done. `head` is what `head`
   * returned.
   */
  finishRowsBefore(this: Pinned<DependencyQueue>, head: QueuedRows, next: u32): void {
    "use inline";
    if (head.fromCommand) {
      if (!this.askedAs.isEmpty()) {
        const from = head.rows.off;
        for (let id = from; id < next; id++) this.askedAs.remove(id);
      }
      this.commanded.finishRowsBefore(next);
      return;
    }
    this.found.finishRowsBefore(next);
  }

  /** Each call returns rows behind the head row that have not started their downloads yet. */
  nextUnrequested(this: Pinned<DependencyQueue>): QueuedRows | null {
    "use inline";
    const headIsCommanded = !this.commanded.isEmpty();
    return this.commanded.nextUnrequested(true) ?? this.found.nextUnrequested(!headIsCommanded);
  }

  clear(this: Pinned<DependencyQueue>): void {
    this.commanded.clear();
    this.askedAs.clear();
    this.found.clear();
    this.waitsFor = null;
  }
}

/**
 * Mutable references to every `Lockfile` field that is *disjoint* from the
 * two columns a `StringBuilder` borrows (`buffers.stringBytes` +
 * `stringPool`). Returned by `Lockfile.stringBuilderSplit()` so callers
 * can hold a live builder and still touch `packages` / `buffers.dependencies`
 * / `overrides` / … without raw-pointer reborrow gymnastics.
 */
export class LockfileFields implements Value {
  constructor(
    readonly packages: Pinned<MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>>,
    readonly dependencies: Pinned<Vec<Pinned<Dependency>>>,
    readonly resolutions: Pinned<Vec<u32>>,
    readonly overrides: Pinned<OverrideMap>,
    readonly catalogs: Pinned<CatalogMap>,
    readonly workspacePaths: Pinned<ArrayHashMap<u64, SemverStringString, ArrayIdentityContextU64>>,
    readonly workspaceVersions: Pinned<ArrayHashMap<u64, VersionType<u64>, ArrayIdentityContextU64>>,
    readonly patchedDependencies: Pinned<ArrayHashMap<u64, PatchedDep, ArrayIdentityContextU64>>,
  ) {}
}

/**
 * Holds the two fields the builder actually mutates (rather than a whole
 * `&mut Lockfile`, which would block every caller from touching disjoint
 * fields like `packages` / `buffers.dependencies` while a builder is alive)
 * so callers can split-borrow at the field level.
 */
export class StringBuilder implements Value {
  constructor(
    public start: usize,
    public repeated: usize,
    readonly stringBytes: Pinned<Buf>,
    readonly stringPool: Pinned<StringPool>,
  ) {}

  stringBuilderLikeStringBytes(this: Pinned<StringBuilder>): Bytes {
    return this.stringBytes.bytes();
  }

  static new(stringBytes: Pinned<Buf>, stringPool: Pinned<StringPool>): StringBuilder {
    return new StringBuilder(/* start */ stringBytes.length, /* repeated */ 0, stringBytes, stringPool);
  }

  append<T, TClass extends { fromPooled(value2: SemverStringString, hash: u64): T }>(
    this: Pinned<StringBuilder>,
    slice: Bytes,
    classOfT: TClass,
  ): T {
    "use inline";
    const hash = builderStringHash(slice);
    return classOfT.fromPooled(this.appendWithHash(slice, hash), hash);
  }

  appendWithHash(this: Pinned<StringBuilder>, slice: Bytes, hash: u64): SemverStringString {
    const from = this.start;
    const to = this.stringBytes.length;
    const buf = pinned(new SemverStringBuf(this.stringBytes, this.stringPool));
    const string_ = resultUnwrapOrOom(buf.appendWithHash(slice, hash));
    if (!stringIsInline(string_)) {
      const off = stringPtr(string_).off;
      if (off >= from && off < to) this.repeated += slice.length;
    }
    return string_;
  }

  /**
   * After its overrides, catalogs and patch paths, bun.lockb has a zero for each byte of a new
   * string that they repeat. Without them, saving an unchanged lockfile would change the file.
   */
  padRepeats(this: Pinned<StringBuilder>): void {
    "use inline";
    const len = this.stringBytes.length + this.repeated;
    this.stringBytes.resize(len, 0);
  }

  appendBytes<T, TClass extends { fromPooled(value2: SemverStringString, hash: u64): T }>(
    this: Pinned<StringBuilder>,
    slice_: Bytes,
    classOfT: TClass,
  ): T {
    return this.append<T, TClass>(slice_, classOfT);
  }
}

export const enum EntryKind {
  Id,
  Ids,
}
export type Entry =
  { readonly kind: EntryKind.Id; readonly value: u32 } | { readonly kind: EntryKind.Ids; readonly value: Pinned<Vec<u32>> };

export function entryAsSlice(self: Entry): Lasting<u32[]> {
  "use inline";
  if (self.kind === EntryKind.Id) return [self.value];
  return self.value.all();
}

/**
 * Keeps the ids sorted by descending resolution. `id` goes after the ids that it's equal
 * to.
 */
function entryInsert(self: Ref<Entry>, id: u32, resolutions: Lasting<Pinned<ResolutionType<u64>>[]>, buf: Bytes): void {
  const all = entryAsSlice(self.value);
  const at =
    positionFrom(0, all.length, i => resolutions[id].order(resolutions[all[i]], buf, buf) === 1) ?? entryAsSlice(self.value).length;
  const x = self.value;
  if (x.kind === EntryKind.Id) {
    const existingId = x.value;
    const ids = pinned(roomy<u32>(8));
    ids.push(existingId);
    ids.insert(at, id);
    self.value = { kind: EntryKind.Ids, value: ids } as Entry;
    return;
  }
  x.value.insert(at, id);
}

/**
 * `HashMap.getOrPut` needs a `Default` to fill the value slot before
 * the caller writes the real `Entry.Id(..)` / `Entry.Ids(..)`.
 */
function entryDefault_3101(): Entry {
  return { kind: EntryKind.Id, value: 0 };
}

/**
 * The binary lockfile serializer reads this u32 directly from disk; an
 * exhaustive Rust enum would
 * make deserializing a future v4+ lockfile instant UB (transmute-to-enum with an
 * invalid discriminant). PORTING.md §Forbidden patterns: never transmute disk data
 * into an exhaustive enum. Represent as a transparent u32 with associated consts so
 * unknown values round-trip and can be compared against `current()` for a graceful
 * version-mismatch error.
 */
export type FormatVersion = u32;

export const FORMAT_VERSION_V0: FormatVersion = 0;

/** bun v0.0.x - bun v0.1.6 */
export const FORMAT_VERSION_V1: FormatVersion = 1;

/**
 * bun v0.1.7+
 * This change added tarball URLs to npm-resolved packages
 */
export const FORMAT_VERSION_V2: FormatVersion = 2;

/** Changed semver major/minor/patch to each use u64 instead of u32 */
export const FORMAT_VERSION_V3: FormatVersion = 3;

export function formatVersionCurrent(): FormatVersion {
  return FORMAT_VERSION_V3;
}

class EqlSorter implements Value {
  constructor(
    readonly stringBuf: Bytes,
    readonly pkgNames: Lasting<SemverStringString[]>,
    readonly pkgResolutions: Lasting<Pinned<ResolutionType<u64>>[]>,
  ) {}

  order(l: PathToId, r: PathToId): int {
    const lPath = l.treePath;
    const rPath = r.treePath;
    const order = stringImmutableOrder(lPath, rPath);
    let x: int;
    if (order !== 0) {
      x = order;
    } else {
      const lName = this.pkgNames[l.pkgId];
      const rName = this.pkgNames[r.pkgId];
      x = stringOrder(lName, rName, this.stringBuf, this.stringBuf);
    }
    if (x !== 0) return x;
    // npm: aliases allow same-named packages in one tree node, so the
    // resolution is needed for a total order.
    const lRes = this.pkgResolutions[l.pkgId];
    const rRes = this.pkgResolutions[r.pkgId];
    return lRes.order(rRes, this.stringBuf, this.stringBuf);
  }
}

/** Basically placement id */
class PathToId implements Value {
  constructor(
    readonly pkgId: u32,
    /**
     * Borrows a `Box<[u8]>` parked in `treePaths` for the duration of
     * `Lockfile.eql` — `RawSlice` carries the outlives-holder invariant.
     */
    readonly treePath: Bytes,
  ) {}
}

const HASH_PREFIX: Bytes = bytesOf("\n-- BEGIN SHA512/256(`${alphabetize(name)}@${order(version)}`) --\n");

const HASH_SUFFIX: Bytes = bytesOf("-- END HASH--\n");

const SCRIPTS_BEGIN: Bytes = bytesOf("\n-- BEGIN SCRIPTS --\n");

const SCRIPTS_END: Bytes = bytesOf("\n-- END SCRIPTS --\n");

/**
 * Sorted list of default trusted dependency names.
 *
 * Embeds `default-trusted-dependencies.txt` with `include_str!` and builds
 * the sorted slice on first access. Kept alphabetical so `bun pm trusted
 * --default` need not re-sort.
 */
export const DEFAULT_TRUSTED_DEPENDENCIES_LIST: Pinned<LazyLock<Pinned<Vec<Bytes>>, Pinned<Vec<Bytes>> | null, Pinned<Vec<Bytes>>>> =
  pinned(
    new LazyLock<Pinned<Vec<Bytes>>, Pinned<Vec<Bytes>> | null, Pinned<Vec<Bytes>>>(null, () => {
      let iterator = splitAny(DATA, letters(" \r\n\t"));
      const all = pinned(new Vec<Bytes>());
      for (;;) {
        const next = iterator.next();
        if (next === null) break;
        if (!isNonEmptyField(next)) continue;
        all.push(next);
      }
      sortSliceUnstableBy<Bytes>(all.all(), (a, b) => orderOfBytes(a, b));
      return all;
    }),
  );

const DATA: Bytes = bytesOf(
  "@airbnb/node-memwatch\n@anthropic-ai/claude-code\n@apollo/protobufjs\n@apollo/rover\n@appsignal/nodejs\n@arkweid/lefthook\n@aws-amplify/cli\n@bahmutov/add-typescript-to-cypress\n@bazel/concatjs\n@bazel/cypress\n@bazel/esbuild\n@bazel/hide-bazel-files\n@bazel/jasmine\n@bazel/protractor\n@bazel/rollup\n@bazel/terser\n@bazel/typescript\n@bufbuild/buf\n@cdktf/node-pty-prebuilt-multiarch\n@ckeditor/ckeditor5-vue\n@cloudflare/wrangler\n@contrast/fn-inspect\n@cubejs-backend/cubestore\n@cubejs-backend/native\n@cypress/snapshot\n@danmarshall/deckgl-typings\n@datadog/mobile-react-native\n@discordjs/opus\n@eversdk/lib-node\n@evilmartians/lefthook\n@ffmpeg-installer/darwin-arm64\n@ffmpeg-installer/darwin-x64\n@ffmpeg-installer/linux-arm\n@ffmpeg-installer/linux-arm64\n@ffmpeg-installer/linux-ia32\n@ffmpeg-installer/linux-x64\n@ffprobe-installer/darwin-arm64\n@ffprobe-installer/darwin-x64\n@ffprobe-installer/linux-arm\n@ffprobe-installer/linux-arm64\n@ffprobe-installer/linux-ia32\n@ffprobe-installer/linux-x64\n@fingerprintjs/fingerprintjs-pro-react\n@ghaiklor/x509\n@go-task/cli\n@injectivelabs/sdk-ts\n@instana/autoprofile\n@intlify/vue-i18n-bridge\n@intlify/vue-router-bridge\n@matteodisabatino/gc_info\n@memlab/cli\n@microsoft.azure/autorest-core\n@microsoft/teamsfx-cli\n@microsoft/ts-command-line\n@napi-rs/pinyin\n@nativescript/core\n@netlify/esbuild\n@newrelic/native-metrics\n@notarize/qlc-cli\n@nx-dotnet/core\n@opensearch-project/oui\n@pact-foundation/pact-node\n@paloaltonetworks/postman-code-generators\n@pdftron/pdfnet-node\n@percy/core\n@pnpm/exe\n@prisma/client\n@prisma/engines\n@progress/kendo-licensing\n@pulumi/aws-native\n@pulumi/awsx\n@pulumi/command\n@pulumi/kubernetes\n@railway/cli\n@replayio/cypress\n@replayio/playwright\n@roots/bud-framework\n@sap/hana-client\n@sap/hana-performance-tools\n@sap/hana-theme-vscode\n@scarf/scarf\n@sematext/gc-stats\n@sentry/capacitor\n@sentry/profiling-node\n@serialport/bindings\n@serialport/bindings-cpp\n@shopify/ngrok\n@shopify/plugin-cloudflare\n@sitespeed.io/chromedriver\n@sitespeed.io/edgedriver\n@splunk/otel\n@strapi/strapi\n@sveltejs/kit\n@syncfusion/ej2-angular-base\n@taquito/taquito\n@temporalio/core-bridge\n@tensorflow/tfjs-node\n@trufflesuite/bigint-buffer\n@typescript-tools/rust-implementation\n@vaadin/vaadin-usage-statistics\n@vscode/ripgrep\n@vscode/sqlite3\nabstract-socket\nadmin-lte\nappdynamics\nappium-chromedriver\nappium-windows-driver\napplicationinsights-native-metrics\nargon2\nautorest\naws-crt\nazure-functions-core-tools\nazure-streamanalytics-cicd\nbackport\nbcrypt\nbetter-sqlite3\nbigint-buffer\nblake-hash\nbs-platform\nbufferutil\nbun\ncanvacord\ncanvas\ncbor-extract\nchromedriver\nchromium\nclassic-level\ncld\ncldr-data\nclevertap-react-native\nclientjs\ncmark-gfm\ncompresion\ncontentlayer\ncontextify\ncordova.plugins.diagnostic\ncouchbase\ncpu-features\ncwebp-bin\ncy2\ncypress\ndd-trace\ndeasync\ndetox\ndetox-recorder\ndiskusage\ndotnet-2.0.0\ndprint\ndrivelist\ndtrace-provider\nduckdb\ndugite\neccrypto\negg-bin\negg-ci\nelectron\nelectron-chromedriver\nelectron-prebuilt\nelectron-winstaller\nelm\nelm-format\nesbuild\nesoftplay\nevent-loop-stats\nexifreader\nfarmhash\nfast-folder-size\nfaunadb\nffi\nffi-napi\nffmpeg-static\nfibers\nfmerge\nfree-email-domains\nfs-xattr\nfull-icu\ngatsby\ngc-stats\ngcstats.js\ngeckodriver\ngentype\nghooks\ngif2webp-bin\ngifsicle\ngit-commit-msg-linter\ngit-validate\ngit-win\ngl\ngo-ios\ngrpc\ngrpc-tools\nhandbrake-js\nhasura-cli\nheapdump\nhiredis\nhnswlib-node\nhugo-bin\nhummus\nibm_db\niconv\niedriver\niltorb\nincremental-json-parser\ninstall-peers\ninterruptor\niobroker.js-controller\niso-constants\nisolated-vm\njava\njest-preview\njpeg-recompress-bin\njpegtran-bin\nkeccak\nkerberos\nkeytar\nlefthook\nleveldown\nlibpg-query\nlibpq\nlibxmljs\nlibxmljs2\nlightningcss-cli\nlint\nlmdb\nlmdb-store\nlocal-cypress\nlz4\nlzma-native\nlzo\nmacos-alias\nmbt\nmemlab\nmicrotime\nminidump\nmmmagic\nmodern-syslog\nmongodb-client-encryption\nmongodb-crypt-library-dummy\nmongodb-crypt-library-version\nmongodb-memory-server\nmozjpeg\nms-chromium-edge-driver\nmsgpackr-extract\nmsnodesqlv8\nmsw\nmuhammara\nnetlify-cli\nngrok\nngx-popperjs\nnice-napi\nnode\nnode-expat\nnode-hid\nnode-jq\nnode-libcurl\nnode-mac-contacts\nnode-pty\nnode-rdkafka\nnode-sass\nnode-webcrypto-ossl\nnode-zopfli\nnode-zopfli-es\nnodegit\nnodejieba\nnodent-runtime\nnx\nodiff-bin\noniguruma\nopencode-ai\noptipng-bin\noracledb\nos-dns-native\nparse-server\nphantomjs\nphantomjs-prebuilt\npkcs11js\nplaywright-chromium\nplaywright-firefox\nplaywright-webkit\npngout-bin\npngquant-bin\nposix\npprof\npre-commit\npre-push\nprisma\nprotoc\nprotoc-gen-grpc-web\npuppeteer\npurescript\nre2\nreact-jsx-parser\nreact-native-stylex\nreact-particles\nreact-tsparticles\nreact-vertical-timeline-component\nrealm\nredis-memory-server\nref\nref-napi\nregistry-js\nrobotjs\nsauce-connect-launcher\nsaucectl\nsecp256k1\nsegfault-handler\nshared-git-hooks\nsharp\nsimple-git-hooks\nsleep\nslice2js\nsnyk\nsockopt\nsodium-native\nsonar-scanner\nspago\nspectron\nspellchecker\nsq-native\nsqlite3\nsse4_crc32\nssh2\nstorage-engine\nsubrequests\nsubrequests-express\nsubrequests-json-merger\nsupabase\nsvf-lib\nswagger-ui\nswiftlint\ntaiko\ntldjs\ntree-sitter\ntree-sitter-cli\ntree-sitter-json\ntree-sitter-kotlin\ntree-sitter-typescript\ntree-sitter-yaml\ntruffle\ntsparticles-engine\nttag-cli\nttf2woff2\ntypemoq\nunix-dgram\nursa-optional\nusb\nutf-8-validate\nv8-profiler-next\nvue-demi\nvue-echarts\nvue-inbrowser-compiler-demi\nwd\nwdeasync\nweak-napi\nwebdev-toolkit\nwindows-build-tools\nwix-style-react\nwordpos\nworkerd\nwrtc\nxxhash\nyo\nyorkie\nzeromq\nzlib-sync\nzopflipng-bin\n",
);

/** `Lockfile.trustedDependencies` has the low 32 bits of the string hash; the map takes a slot from the top bits. */
function slotHash(hash: u32): u64 {
  return wrapU64(u64(hash) << 32n);
}

export class TrustedDepHashCtx implements Value {
  static ctxHash(s: Bytes): u64 {
    "use inline";
    return slotHash(int(builderStringHash(s) & 0xffffffffn));
  }

  static ctxEql(a: Bytes, b: Bytes): boolean {
    return isSame(a, b);
  }
}

export const MAP: Pinned<LazyLock<Pinned<StaticHashMap>, Pinned<StaticHashMap> | null, Pinned<StaticHashMap>>> = new LazyLock<
  Pinned<StaticHashMap>,
  Pinned<StaticHashMap> | null,
  Pinned<StaticHashMap>
>(null, () => {
  const map = pinned(StaticHashMap.default());
  const all = DEFAULT_TRUSTED_DEPENDENCIES_LIST.deref().all();
  for (const dep of all) getOrPutAssumeCapacity(map, dep);
  return map;
});

export function hasWithHash(hash: u32): boolean {
  "use inline";
  return staticHashMapHasWithHash(MAP.deref(), slotHash(hash));
}

/**
 * Open-coded `hasContext` so the lookup key can borrow with any lifetime,
 * not just `'static`.
 */
function has(name: Bytes): boolean {
  const hash = slotHash(int(builderStringHash(name) & 0xffffffffn));
  const all = MAP.deref().entries;
  const from = usizeOf(hash >> u64(MAP.deref().shift));
  for (let i = from; i < 632; i++) {
    const entry = all[i];
    if (entry.hash >= hash) return entry.hash === hash && isSame(entry.key, name);
  }
  unreachable();
}

export class PatchedDep implements Value {
  constructor(
    /** e.g. "patches/is-even@1.0.0.patch" */
    readonly path: SemverStringString,
    readonly patchfileHashIsNull: boolean,
    /** the hash of the patch file contents */
    readonly __patchfileHash: u64,
  ) {}

  withPath(value: SemverStringString): PatchedDep {
    "use inline";
    return new PatchedDep(value, this.patchfileHashIsNull, this.__patchfileHash);
  }

  withPatchfileHashIsNull(value: boolean): PatchedDep {
    "use inline";
    return new PatchedDep(this.path, value, this.__patchfileHash);
  }

  with__patchfileHash(value: u64): PatchedDep {
    "use inline";
    return new PatchedDep(this.path, this.patchfileHashIsNull, value);
  }

  static default(): PatchedDep {
    return PatchedDep.default2();
  }

  store(to: Bytes, at: usize): void {
    store64(to, at, load64(to, at) | this.path[0]);
    to[at + 15] |= bitOf(this.patchfileHashIsNull);
    store64(to, at + 16, load64(to, at + 16) | this.__patchfileHash);
  }

  static default2(): PatchedDep {
    return new PatchedDep([0n], true, 0n);
  }

  /**
   * Construct with just `path` set. Exists because
   * the explicit-padding / private-hash fields make the `..Default.default()`
   * struct-update form unusable from sibling modules.
   */
  static getWithPath(path: SemverStringString): PatchedDep {
    return new PatchedDep(path, true, 0n);
  }

  setPatchfileHash(val: u64 | null): PatchedDep {
    "use inline";
    let self: PatchedDep = this;
    self = self.withPatchfileHashIsNull(val === null);
    self = self.with__patchfileHash(val ?? 0n);
    return self;
  }

  patchfileHash(): u64 | null {
    "use inline";
    if (this.patchfileHashIsNull) return null;
    return this.__patchfileHash;
  }
}

export class ThrownLoadResultErr {
  constructor(readonly error: LoadResultErr) {}
}
