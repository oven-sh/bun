"use on demand";
"use among threads";
import { Buf, bytesOf64, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isSame, kept } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { formatted } from "../../../rust/formatting.ts";
import { saturatingSubU64, usizeOf } from "../../../rust/integers.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Absent } from "../../../rust/system.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters, load64, u64 } from "dough";
import { LOC_EMPTY, type Log, type Source } from "../../ast/index.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { escapeControlCharsFmt_BStr } from "../../bun-core/fmt.ts";
import { u32FromLeBytes, u32ToLeBytes, u64FromLeBytes, u64ToLeBytes, writeIntLe } from "../../bun-core/util.ts";
import { ArrayHashMap, INDEX_THRESHOLD, autoContextEql_U64, autoContextHash_U64 } from "../../collections/array-hash-map.ts";
import {
  ArrayIdentityContext,
  type ArrayIdentityContextU64,
  type IdentityContext,
  OfIdentityContextU64,
} from "../../collections/identity-context.ts";
import { HashMap } from "../../collections/zig-hash-map.ts";
import { u8s4Default, u8s8Default } from "../../common/answers.ts";
import { ownEql2, ownHash3, ownWriteAllBytes } from "../../common/traits.ts";
import { Dependency, behaviorIsPeer, internalBitFlagsDefault } from "../../install-types/resolver-hooks.ts";
import { type ConfigVersion, configVersionFromInt } from "../config-version.ts";
import { Context, isSafeInstallFolderName, toDependency, toExternal } from "../dependency.ts";
import { ErrorKind, ThrownInstallErrorError, errorFromErrorError } from "../error.ts";
import { ALIGNMENT_BYTES_TO_REPEAT_BUFFER, invalid_package_id } from "../index.ts";
import { type Entry, FORMAT_VERSION_V2, type Lockfile, PatchedDep, Scratch, formatVersionCurrent } from "../lockfile.ts";
import {
  load as lockfileBuffersLoad,
  readArray,
  readArray_PatchedDepExternal,
  readArray_SemverStringString,
  readArray_U64,
  readArray_U8s26,
  readArray_VersionTypeU32,
  readArray_VersionTypeU64,
  save as lockfileBuffersSave,
  writeArray,
  writeArray_PatchedDep,
  writeArray_SemverStringString,
  writeArray_U64,
  writeArray_U8s26,
  writeArray_VersionTypeU64,
} from "./buffers.ts";
import { CatalogMap } from "./catalog-map.ts";
import { ScopedOverride } from "./override-map.ts";
import {
  load as package_Load,
  multiArrayListItemsDependencies,
  multiArrayListItemsMeta,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
  multiArrayListItemsResolutions,
  multiArrayListSplitMut,
  save as package_Save,
} from "./package.ts";
import { TREE_INVALID_ID } from "./tree.ts";
import type { Options } from "../package-manager/package-manager-options.ts";
import type { PackageManager } from "../package-manager/process-dependency-list.ts";
import { isSafeResolvedTag } from "../repository.ts";
import { TAG_Git, TAG_Github, TAG_Root, TAG_Workspace } from "../resolution.ts";
import type { FixedBufferStreamVecU8 } from "../../io/write.ts";
import {
  ArrayHashContext,
  type SemverStringString,
  StringPool,
  builderStringHash,
  stringIsEmpty,
  stringSlice,
} from "../../semver/index.ts";
import type { VersionType } from "../../semver/version.ts";

export function loadPatchedDepExternal(from: Bytes, at: usize): PatchedDepExternal {
  return new PatchedDepExternal([load64(from, at)], from[at + 15], load64(from, at + 16));
}

const HEADER_BYTES: Bytes = bytesOf("#!/usr/bin/env bun\nbun-lockfile-format-v0\n");

const HAS_PATCHED_DEPENDENCIES_TAG: u64 = load64(letters("pAtChEdD"), 0);

const HAS_WORKSPACE_PACKAGE_IDS_TAG: u64 = load64(letters("wOrKsPaC"), 0);

const HAS_TRUSTED_DEPENDENCIES_TAG: u64 = load64(letters("tRuStEDd"), 0);

const HAS_EMPTY_TRUSTED_DEPENDENCIES_TAG: u64 = load64(letters("eMpTrUsT"), 0);

const HAS_OVERRIDES_TAG: u64 = load64(letters("oVeRriDs"), 0);

const HAS_CATALOGS_TAG: u64 = load64(letters("cAtAlOgS"), 0);

const HAS_CONFIG_VERSION_TAG: u64 = load64(letters("cNfGvRsN"), 0);

const HAS_SCOPED_OVERRIDES_TAG: u64 = load64(letters("sCoPdOvR"), 0);

const HAS_PACKAGE_EXTENSIONS_TAG: u64 = load64(letters("pKgExTnS"), 0);

/**
 * Wraps a growing `Vec<u8>` to provide both positional-write semantics
 * (`getPos`/`pwrite`) and append semantics (`writeAll`/`write_int_*`) for
 * `Lockfile.Package.Serializer.save` / `Lockfile.Buffers.save`.
 */
export class StreamType implements Value {
  constructor(public bytes: Pinned<Buf>) {}

  getPos(this: Pinned<StreamType>): usize | ThrownInstallErrorError {
    return this.bytes.length;
  }

  pwrite(this: Pinned<StreamType>, data: Bytes, index: usize): usize {
    "use inline";
    this.bytes.room.set(data, index);
    return data.length;
  }

  writeAll(this: Pinned<StreamType>, data: Bytes): true | ThrownInstallErrorError {
    "use inline";
    this.bytes.add(data);
    return true;
  }

  writeAllBytes(this: Pinned<StreamType>, buf: Bytes): void {
    this.bytes.add(buf);
  }
}

const PREFIX_U64: string = "\n<u64> 8 sizeof, 8 alignof\n";

const PREFIX_U32: string = "\n<u32> 4 sizeof, 4 alignof\n";

const PREFIX_DEP_EXTERNAL: string = "\n<[26]u8> 26 sizeof, 1 alignof\n";

const PREFIX_SEMVER_VERSION: string = "\n<semver.Version.Version> 56 sizeof, 8 alignof\n";

const PREFIX_SEMVER_STRING: string = "\n<semver.String> 8 sizeof, 1 alignof\n";

const PREFIX_PATCHED_DEP: string = "\n<install.lockfile.PatchedDep> 24 sizeof, 8 alignof\n";

/**
 * On-disk layout of `PatchedDep` with the `bool` flag widened to `u8`.
 *
 * `readArray` reinterprets untrusted lockfile bytes as `T`, and
 * `PatchedDep.patchfileHashIsNull` is a `bool` whose only valid byte
 * values are 0 and 1 — reinterpreting any other byte is immediate UB. Read
 * this invariant-free form instead and validate the flag before constructing
 * the real `PatchedDep`.
 */
export class PatchedDepExternal implements Value {
  constructor(
    readonly path: SemverStringString,
    readonly patchfileHashIsNull: u8,
    readonly patchfileHash: u64,
  ) {}

  toPatchedDep(): PatchedDep | ThrownInstallErrorError {
    let dep = PatchedDep.getWithPath(this.path);
    let x: u64 | null;
    if (this.patchfileHashIsNull === 0) x = this.patchfileHash;
    else if (this.patchfileHashIsNull === 1) x = null;
    else return new ThrownInstallErrorError({ kind: ErrorKind.InvalidLockfile });
    dep = dep.setPatchfileHash(x);
    return dep;
  }
}

export function save(
  this_: Lockfile,
  options: Pinned<Options>,
  configVersion: ConfigVersion,
  bytes: Pinned<Buf>,
  totalSize: Ref<usize>,
  endPos: Ref<usize>,
): true | ThrownInstallErrorError {
  const stream = pinned(new StreamType(bytes));
  const result = stream.writeAll(HEADER_BYTES);
  if (result instanceof ThrownInstallErrorError) return result;
  try {
    writeIntLe<Pinned<StreamType>, u32>(stream, this_.format, ownWriteAllBytes, u32ToLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const writeAll = stream.writeAll(this_.metaHash);
  if (writeAll instanceof ThrownInstallErrorError) return writeAll;
  const pos = stream.getPos();
  if (pos instanceof ThrownInstallErrorError) return pos;
  endPos.value = pos;
  try {
    writeIntLe(stream, 0n, ownWriteAllBytes, u64ToLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const save2 = package_Save(this_.packages, stream);
  if (save2 instanceof ThrownInstallErrorError) return save2;
  const save3 = lockfileBuffersSave(this_, options, stream);
  if (save3 instanceof ThrownInstallErrorError) return save3;
  try {
    writeIntLe(stream, 0n, ownWriteAllBytes, u64ToLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  // < Bun v1.0.4 stopped right here when reading the lockfile
  // So we add an extra 8 byte tag to say "hey, there's more data here"
  if (this_.workspaceVersions.count() > 0) {
    const writeAll = stream.writeAll(bytesOf64(HAS_WORKSPACE_PACKAGE_IDS_TAG));
    if (writeAll instanceof ThrownInstallErrorError) return writeAll;
    // We need to track the "version" field in "package.json" of workspace member packages
    // We do not necessarily have that in the Resolution struct. So we store it here.
    const array = writeArray_U64(stream, this_.workspaceVersions.getKeys(), PREFIX_U64);
    if (array instanceof ThrownInstallErrorError) return array;
    const streamWriteArray = writeArray_VersionTypeU64(
      stream,
      this_.workspaceVersions.getValues<VersionType<u64>, Vec<VersionType<u64>>, VersionType<u64>>(),
      PREFIX_SEMVER_VERSION,
    );
    if (streamWriteArray instanceof ThrownInstallErrorError) return streamWriteArray;
    const writeArray2 = writeArray_U64(stream, this_.workspacePaths.getKeys(), PREFIX_U64);
    if (writeArray2 instanceof ThrownInstallErrorError) return writeArray2;
    const writeArray3 = writeArray_SemverStringString(
      stream,
      this_.workspacePaths.getValues<[u64], Vec<SemverStringString>, [u64]>(),
      PREFIX_SEMVER_STRING,
    );
    if (writeArray3 instanceof ThrownInstallErrorError) return writeArray3;
  }
  const trustedDependencies = this_.trustedDependencies;
  if (trustedDependencies !== null) {
    if (trustedDependencies.count() > 0) {
      const writeAll = stream.writeAll(bytesOf64(HAS_TRUSTED_DEPENDENCIES_TAG));
      if (writeAll instanceof ThrownInstallErrorError) return writeAll;
      const array = writeArray(stream, trustedDependencies.getKeys(), PREFIX_U32);
      if (array instanceof ThrownInstallErrorError) return array;
    } else {
      const writeAll = stream.writeAll(bytesOf64(HAS_EMPTY_TRUSTED_DEPENDENCIES_TAG));
      if (writeAll instanceof ThrownInstallErrorError) return writeAll;
    }
  }
  if (this_.overrides.map.count() > 0) {
    const writeAll = stream.writeAll(bytesOf64(HAS_OVERRIDES_TAG));
    if (writeAll instanceof ThrownInstallErrorError) return writeAll;
    const array = writeArray_U64(stream, this_.overrides.map.getKeys(), PREFIX_U64);
    if (array instanceof ThrownInstallErrorError) return array;
    const all = this_.overrides.map.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>();
    const externals = pinned(new Vec<Bytes>());
    externals.reserve(all.length);
    for (const item of all) externals.push(toExternal(item));
    const streamWriteArray = writeArray_U8s26(stream, externals.all(), PREFIX_DEP_EXTERNAL);
    if (streamWriteArray instanceof ThrownInstallErrorError) return streamWriteArray;
  }
  if (this_.patchedDependencies.count() > 0) {
    const writeAll = stream.writeAll(bytesOf64(HAS_PATCHED_DEPENDENCIES_TAG));
    if (writeAll instanceof ThrownInstallErrorError) return writeAll;
    const array = writeArray_U64(stream, this_.patchedDependencies.getKeys(), PREFIX_U64);
    if (array instanceof ThrownInstallErrorError) return array;
    const streamWriteArray = writeArray_PatchedDep(
      stream,
      this_.patchedDependencies.getValues<PatchedDep, Vec<PatchedDep>, PatchedDep>(),
      PREFIX_PATCHED_DEP,
    );
    if (streamWriteArray instanceof ThrownInstallErrorError) return streamWriteArray;
  }
  if (this_.catalogs.hasAny()) {
    const writeAll = stream.writeAll(bytesOf64(HAS_CATALOGS_TAG));
    if (writeAll instanceof ThrownInstallErrorError) return writeAll;
    const array = writeArray_SemverStringString(stream, this_.catalogs.default_.getKeys(), PREFIX_SEMVER_STRING);
    if (array instanceof ThrownInstallErrorError) return array;
    const all = this_.catalogs.default_.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>();
    const externals = pinned(new Vec<Bytes>());
    externals.reserve(all.length);
    for (const item of all) externals.push(toExternal(item));
    const streamWriteArray = writeArray_U8s26(stream, externals.all(), PREFIX_DEP_EXTERNAL);
    if (streamWriteArray instanceof ThrownInstallErrorError) return streamWriteArray;
    const writeArray2 = writeArray_SemverStringString(stream, this_.catalogs.groups.getKeys(), PREFIX_SEMVER_STRING);
    if (writeArray2 instanceof ThrownInstallErrorError) return writeArray2;
    const values = this_.catalogs.groups.getValues<
      Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>,
      Vec<Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>>,
      Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>
    >();
    for (const catalogDeps of values) {
      const array = writeArray_SemverStringString(stream, catalogDeps.getKeys(), PREFIX_SEMVER_STRING);
      if (array instanceof ThrownInstallErrorError) return array;
      const catalogDepsValues = catalogDeps.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>();
      const externals = pinned(new Vec<Bytes>());
      externals.reserve(catalogDepsValues.length);
      for (const catalogDepsValue of catalogDepsValues) externals.push(toExternal(catalogDepsValue));
      const streamWriteArray = writeArray_U8s26(stream, externals.all(), PREFIX_DEP_EXTERNAL);
      if (streamWriteArray instanceof ThrownInstallErrorError) return streamWriteArray;
    }
  }
  const streamWriteAll = stream.writeAll(bytesOf64(HAS_CONFIG_VERSION_TAG));
  if (streamWriteAll instanceof ThrownInstallErrorError) return streamWriteAll;
  try {
    writeIntLe(stream, u64(configVersion), ownWriteAllBytes, u64ToLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (this_.overrides.hasScoped()) {
    const writeAll = stream.writeAll(bytesOf64(HAS_SCOPED_OVERRIDES_TAG));
    if (writeAll instanceof ThrownInstallErrorError) return writeAll;
    const scoped = this_.overrides.scoped;
    const noParent = pinned(Dependency.default2());
    const all = scoped.all();
    const externals = pinned(new Vec<Bytes>());
    externals.reserve(all.length);
    for (const item of all) externals.push(toExternal(item.parent ?? noParent));
    const array = writeArray_U8s26(stream, externals.all(), PREFIX_DEP_EXTERNAL);
    if (array instanceof ThrownInstallErrorError) return array;
    const scopedOverrides = scoped.all();
    const ranges = pinned(new Vec<Pinned<Dependency>>());
    ranges.reserve(scopedOverrides.length);
    for (const scopedOverride of scopedOverrides) {
      ranges.push(
        new Dependency(
          scopedOverride.dep.nameHash,
          scopedOverride.dep.name,
          /* version */ scopedOverride.targetRange.clone(),
          internalBitFlagsDefault(),
        ),
      );
    }
    const dependencys = ranges.all();
    const externals2 = pinned(new Vec<Bytes>());
    externals2.reserve(dependencys.length);
    for (const dependency of dependencys) externals2.push(toExternal(dependency));
    const streamWriteArray = writeArray_U8s26(stream, externals2.all(), PREFIX_DEP_EXTERNAL);
    if (streamWriteArray instanceof ThrownInstallErrorError) return streamWriteArray;
    const scopedOverrides2 = scoped.all();
    const externals3 = pinned(new Vec<Bytes>());
    externals3.reserve(scopedOverrides2.length);
    for (const item of scopedOverrides2) externals3.push(toExternal(item.dep));
    const writeArray2 = writeArray_U8s26(stream, externals3.all(), PREFIX_DEP_EXTERNAL);
    if (writeArray2 instanceof ThrownInstallErrorError) return writeArray2;
  }
  if (this_.packageExtensions.applied.length !== 0) {
    const writeAll = stream.writeAll(bytesOf64(HAS_PACKAGE_EXTENSIONS_TAG));
    if (writeAll instanceof ThrownInstallErrorError) return writeAll;
    const array = writeArray_U64(stream, this_.packageExtensions.appliedWords().all(), PREFIX_U64);
    if (array instanceof ThrownInstallErrorError) return array;
  }
  const streamPos = stream.getPos();
  if (streamPos instanceof ThrownInstallErrorError) return streamPos;
  totalSize.value = streamPos;
  return stream.writeAll(ALIGNMENT_BYTES_TO_REPEAT_BUFFER);
}

export class SerializerLoadResult implements Value {
  constructor(
    readonly packagesNeedUpdate: boolean,
    readonly migratedFromLockbV2: boolean,
  ) {}

  withPackagesNeedUpdate(value: boolean): SerializerLoadResult {
    "use inline";
    return new SerializerLoadResult(value, this.migratedFromLockbV2);
  }

  withMigratedFromLockbV2(value: boolean): SerializerLoadResult {
    "use inline";
    return new SerializerLoadResult(this.packagesNeedUpdate, value);
  }

  static default(): SerializerLoadResult {
    return new SerializerLoadResult(false, false);
  }
}

/**
 * Consumes the next 8 bytes if they're `tag`, which marks a section that older versions neither
 * write nor read.
 */
function nextSectionIs(stream: Pinned<FixedBufferStreamVecU8>, totalBufferSize: u64, tag: u64): boolean | ThrownInstallErrorError {
  if (saturatingSubU64(totalBufferSize, u64(stream.pos)) <= 8n) return false;
  let x: u64;
  try {
    x = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (x === tag) return true;
  stream.pos -= 8;
  return false;
}

function fillMap<V>(
  map: Pinned<ArrayHashMap<u64, V, ArrayIdentityContextU64>>,
  keys: Lasting<u64[]>,
  values: Lasting<V[]>,
): true | ThrownInstallErrorError {
  if (keys.length !== values.length) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidLockfile });
  map.ensureTotalCapacity(values.length);
  map.clearRetainingCapacity();
  map.values.add(values);
  const leftVal = keys.length;
  const rightVal = map.values.length;
  if (leftVal !== rightVal) {
    const kind = new Absent();
    unreachable();
  }
  map.keys.add(keys);
  for (const key of keys) map.hashes.push(map.ctx.hash(key));
  if (keys.length > INDEX_THRESHOLD) map.rebuildIndex();
  return true;
}

export function load(
  lockfile: Lockfile,
  stream: Pinned<FixedBufferStreamVecU8>,
  log: Log,
  manager: PackageManager | null,
): SerializerLoadResult | ThrownInstallErrorError {
  let res = SerializerLoadResult.default();
  const headerBuf_ = zeros(42);
  let n: usize;
  try {
    n = stream.readAll(headerBuf_);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  const headerBuf = cut(headerBuf_, 0, n);
  if (!isSame(headerBuf, HEADER_BYTES)) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidLockfile });
  let migrateFromV: boolean = false;
  let format: u32;
  try {
    format = stream.readIntLe(u8s4Default, u32FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (format > formatVersionCurrent()) return new ThrownInstallErrorError({ kind: ErrorKind.UnexpectedLockfileVersion });
  if (format < formatVersionCurrent()) {
    // we only allow migrating from v2 to v3 or above
    if (format !== FORMAT_VERSION_V2) return new ThrownInstallErrorError({ kind: ErrorKind.OutdatedLockfileVersion });
    migrateFromV = true;
  }
  lockfile.format = formatVersionCurrent();
  let x: usize;
  try {
    x = stream.readAll(lockfile.metaHash);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  let totalBufferSize: u64;
  try {
    totalBufferSize = stream.readIntLe<u64>(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (totalBufferSize > u64(stream.buffer.length)) return new ThrownInstallErrorError({ kind: ErrorKind.LockfileIsMissingData });
  const packagesLoadResult = package_Load(stream, usizeOf(totalBufferSize), migrateFromV);
  if (packagesLoadResult instanceof ThrownInstallErrorError) return packagesLoadResult;
  lockfile.packages.become(packagesLoadResult.list);
  res = res.withPackagesNeedUpdate(packagesLoadResult.needsUpdate);
  res = res.withMigratedFromLockbV2(migrateFromV);
  const result = lockfileBuffersLoad(stream, log, manager, lockfile.packages.len);
  if (result instanceof ThrownInstallErrorError) return result;
  lockfile.buffers.become(result);
  let x2: u64;
  try {
    x2 = stream.readIntLe<u64>(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (x2 !== 0n) return new ThrownInstallErrorError({ kind: ErrorKind.LockfileIsMalformedExpected0AtTheEnd });
  if (packagesLoadResult.binMapEnd > lockfile.buffers.externStrings.length || !idsAndWindowsAreInRange(lockfile)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.InvalidLockfile });
  }
  // `nameHash` is derived from `name`. Recompute it, as loading `bun.lock` does.
  const stringBytes = lockfile.buffers.stringBytes.bytes();
  const parts = pinned(multiArrayListSplitMut(lockfile.packages));
  const names = parts.name;
  const nameHashes = parts.nameHash;
  const count = Math.min(names.length, nameHashes.length);
  for (let i = 0; i < count; i++) {
    const name = names[i];
    nameHashes[i] = builderStringHash(stringSlice(name, stringBytes));
  }
  // < Bun v1.0.4 stopped right here when reading the lockfile
  // So we add an extra 8 byte tag to say "hey, there's more data here"
  const sectionIs = nextSectionIs(stream, totalBufferSize, HAS_WORKSPACE_PACKAGE_IDS_TAG);
  if (sectionIs instanceof ThrownInstallErrorError) return sectionIs;
  if (sectionIs) {
    const nameHashes = readArray_U64(stream);
    if (nameHashes instanceof ThrownInstallErrorError) return nameHashes;
    let versions: Pinned<Vec<VersionType<u64>>>;
    if (migrateFromV) {
      const oldVersions = readArray_VersionTypeU32(stream);
      if (oldVersions instanceof ThrownInstallErrorError) return oldVersions;
      const all = oldVersions.all();
      const vec = pinned(new Vec<VersionType<u64>>());
      vec.reserve(all.length);
      for (const item of all) vec.push(item.migrate());
      versions = vec;
    } else {
      const array = readArray_VersionTypeU64(stream);
      if (array instanceof ThrownInstallErrorError) return array;
      versions = array;
    }
    const fillMap2 = fillMap(lockfile.workspaceVersions, nameHashes.all(), versions.all());
    if (fillMap2 instanceof ThrownInstallErrorError) return fillMap2;
    const patchedDependenciesNameAndVersionHashes = readArray_U64(stream);
    if (patchedDependenciesNameAndVersionHashes instanceof ThrownInstallErrorError) return patchedDependenciesNameAndVersionHashes;
    const defaultDepNames = readArray_SemverStringString(stream);
    if (defaultDepNames instanceof ThrownInstallErrorError) return defaultDepNames;
    const fillMap3 = fillMap(lockfile.workspacePaths, patchedDependenciesNameAndVersionHashes.all(), defaultDepNames.all());
    if (fillMap3 instanceof ThrownInstallErrorError) return fillMap3;
  }
  const remainingInBuffer = saturatingSubU64(totalBufferSize, u64(stream.pos));
  // >= because `has_empty_trusted_dependencies_tag` is tag only
  if (remainingInBuffer >= 8n) {
    let nextNum: u64;
    try {
      nextNum = stream.readIntLe(u8s8Default, u64FromLeBytes);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    if (remainingInBuffer > 8n && nextNum === HAS_TRUSTED_DEPENDENCIES_TAG) {
      const trustedDependenciesHashes = readArray(stream);
      if (trustedDependenciesHashes instanceof ThrownInstallErrorError) return trustedDependenciesHashes;
      lockfile.trustedDependencies = ArrayHashMap.default2<u32, Bytes, ArrayIdentityContext, typeof ArrayIdentityContext>(
        ArrayIdentityContext,
      );
      const td = lockfile.trustedDependencies;
      td.ensureTotalCapacity(trustedDependenciesHashes.length);
      // The binary lockfile only stores the truncated hashes, not the
      // names they were computed from. The empty value is the
      // "name unknown, hash-only match" sentinel.
      for (const hash of trustedDependenciesHashes.all()) td.putAssumeCapacityU32(hash, NOTHING);
    } else if (nextNum === HAS_EMPTY_TRUSTED_DEPENDENCIES_TAG) {
      // trusted dependencies exists in package.json but is an empty array.
      lockfile.trustedDependencies = ArrayHashMap.default2<u32, Bytes, ArrayIdentityContext, typeof ArrayIdentityContext>(
        ArrayIdentityContext,
      );
    } else {
      stream.pos -= 8;
    }
  }
  const streamNextSectionIs = nextSectionIs(stream, totalBufferSize, HAS_OVERRIDES_TAG);
  if (streamNextSectionIs instanceof ThrownInstallErrorError) return streamNextSectionIs;
  if (streamNextSectionIs) {
    const overridesNameHashes = readArray_U64(stream);
    if (overridesNameHashes instanceof ThrownInstallErrorError) return overridesNameHashes;
    lockfile.overrides.map.ensureTotalCapacity(overridesNameHashes.length);
    const overrideVersionsExternal = readArray_U8s26(stream);
    if (overrideVersionsExternal instanceof ThrownInstallErrorError) return overrideVersionsExternal;
    const context = pinned(new Context(log, lockfile.buffers.stringBytes.bytes()));
    const all = overridesNameHashes.all();
    const bytess = overrideVersionsExternal.all();
    const count = Math.min(all.length, bytess.length);
    for (let i = 0; i < count; i++) {
      const name = all[i];
      const value = pinned(toDependency(kept(bytess[i]), context));
      lockfile.overrides.map.putAssumeCapacity(name, value, autoContextHash_U64, autoContextEql_U64);
    }
  }
  const nextSectionIs2 = nextSectionIs(stream, totalBufferSize, HAS_PATCHED_DEPENDENCIES_TAG);
  if (nextSectionIs2 instanceof ThrownInstallErrorError) return nextSectionIs2;
  if (nextSectionIs2) {
    const patchedDependenciesNameAndVersionHashes = readArray_U64(stream);
    if (patchedDependenciesNameAndVersionHashes instanceof ThrownInstallErrorError) return patchedDependenciesNameAndVersionHashes;
    const map = lockfile.patchedDependencies;
    map.ensureTotalCapacity(patchedDependenciesNameAndVersionHashes.length);
    const patchedDependenciesPaths = readArray_PatchedDepExternal(stream);
    if (patchedDependenciesPaths instanceof ThrownInstallErrorError) return patchedDependenciesPaths;
    const all = patchedDependenciesNameAndVersionHashes.all();
    const patchedDepExternals = patchedDependenciesPaths.all();
    const count = Math.min(all.length, patchedDepExternals.length);
    for (let i = 0; i < count; i++) {
      const nameHash = all[i];
      const patchPath = patchedDepExternals[i];
      const patchedDep = patchPath.toPatchedDep();
      if (patchedDep instanceof ThrownInstallErrorError) return patchedDep;
      map.putAssumeCapacity(nameHash, patchedDep, ownHash3, ownEql2);
    }
  }
  const nextSectionIs3 = nextSectionIs(stream, totalBufferSize, HAS_CATALOGS_TAG);
  if (nextSectionIs3 instanceof ThrownInstallErrorError) return nextSectionIs3;
  if (nextSectionIs3) {
    lockfile.catalogs.become(CatalogMap.default());
    const defaultDepNames = readArray_SemverStringString(stream);
    if (defaultDepNames instanceof ThrownInstallErrorError) return defaultDepNames;
    const defaultDeps = readArray_U8s26(stream);
    if (defaultDeps instanceof ThrownInstallErrorError) return defaultDeps;
    const { buffers, catalogs } = lockfile;
    const stringBytes = buffers.stringBytes.bytes();
    catalogs.default_.ensureTotalCapacity(defaultDeps.length);
    const strCtx = new ArrayHashContext(stringBytes, stringBytes);
    const context = pinned(new Context(log, stringBytes));
    const all = defaultDepNames.all();
    const bytess = defaultDeps.all();
    const count = Math.min(all.length, bytess.length);
    for (let i = 0; i < count; i++) {
      const depName = all[i];
      const dep = bytess[i];
      const value = pinned(toDependency(kept(dep), context));
      catalogs.default_.putAssumeCapacityContext(
        depName,
        value,
        k => strCtx.hash(k),
        (a, b, i2) => strCtx.eql(a, b, i2),
      );
    }
    const catalogNames = readArray_SemverStringString(stream);
    if (catalogNames instanceof ThrownInstallErrorError) return catalogNames;
    catalogs.groups.ensureTotalCapacity(catalogNames.length);
    for (const catalogName of catalogNames.all()) {
      const catalogDepNames = readArray_SemverStringString(stream);
      if (catalogDepNames instanceof ThrownInstallErrorError) return catalogDepNames;
      const deps = readArray_U8s26(stream);
      if (deps instanceof ThrownInstallErrorError) return deps;
      const group = catalogs.getOrPutGroup(stringBytes, catalogName);
      group.ensureTotalCapacity(deps.length);
      const all = catalogDepNames.all();
      const bytess = deps.all();
      const count = Math.min(all.length, bytess.length);
      for (let i = 0; i < count; i++) {
        const depName = all[i];
        const dep = bytess[i];
        const value = pinned(toDependency(kept(dep), context));
        group.putAssumeCapacityContext(
          depName,
          value,
          k => strCtx.hash(k),
          (a, b, i2) => strCtx.eql(a, b, i2),
        );
      }
    }
  }
  const nextSectionIs4 = nextSectionIs(stream, totalBufferSize, HAS_CONFIG_VERSION_TAG);
  if (nextSectionIs4 instanceof ThrownInstallErrorError) return nextSectionIs4;
  if (nextSectionIs4) {
    let nextNum: u64;
    try {
      nextNum = stream.readIntLe(u8s8Default, u64FromLeBytes);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const configVersion = configVersionFromInt(nextNum);
    if (configVersion === null) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidLockfile });
    lockfile.savedConfigVersion = configVersion as ConfigVersion | null;
  }
  const nextSectionIs5 = nextSectionIs(stream, totalBufferSize, HAS_SCOPED_OVERRIDES_TAG);
  if (nextSectionIs5 instanceof ThrownInstallErrorError) return nextSectionIs5;
  if (nextSectionIs5) {
    const parents = readArray_U8s26(stream);
    if (parents instanceof ThrownInstallErrorError) return parents;
    const ranges = readArray_U8s26(stream);
    if (ranges instanceof ThrownInstallErrorError) return ranges;
    const deps = readArray_U8s26(stream);
    if (deps instanceof ThrownInstallErrorError) return deps;
    const { buffers, overrides } = lockfile;
    const stringBytes = buffers.stringBytes.bytes();
    overrides.scoped.reserve(parents.length);
    const context = pinned(new Context(log, stringBytes));
    const all = parents.all();
    const bytess = ranges.all();
    const count = Math.min(all.length, bytess.length);
    const depsBytess = deps.all();
    const count2 = Math.min(count, depsBytess.length);
    for (let i = 0; i < count2; i++) {
      const parent = all[i];
      const range = bytess[i];
      const dep = depsBytess[i];
      const parent2 = pinned(toDependency(kept(parent), context));
      const rule = pinned(
        new ScopedOverride(
          !stringIsEmpty(parent2.name) ? parent2 : null,
          pinned(toDependency(kept(range), context)).version,
          toDependency(kept(dep), context),
        ),
      );
      overrides.pushScoped(rule, stringBytes);
    }
  }
  const nextSectionIs6 = nextSectionIs(stream, totalBufferSize, HAS_PACKAGE_EXTENSIONS_TAG);
  if (nextSectionIs6 instanceof ThrownInstallErrorError) return nextSectionIs6;
  if (nextSectionIs6) {
    const words = readArray_U64(stream);
    if (words instanceof ThrownInstallErrorError) return words;
    lockfile.packageExtensions.setAppliedWords(words.all());
  }
  lockfile.scratch.become(Scratch.init());
  lockfile.packageIndex.become(HashMap.default2<u64, Entry, IdentityContext<u64>, typeof OfIdentityContextU64>(OfIdentityContextU64));
  lockfile.stringPool.become(StringPool.default());
  lockfile.packageIndex.ensureTotalCapacity(lockfile.packages.len);
  const end = lockfile.packages.len;
  for (let id = 0; id < end; id++) {
    const nameHash = multiArrayListItemsNameHash(lockfile.packages)[id];
    const resolution = pinned(multiArrayListItemsResolution(lockfile.packages)[id].copy());
    lockfile.getOrPutId(id >>> 0, nameHash);
    if (resolution.tag === TAG_Git || resolution.tag === TAG_Github) {
      const resolved = lockfile.str(resolution.repository().resolved);
      if (resolved.length !== 0 && !isSafeResolvedTag(resolved)) {
        log.addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `Invalid git dependency tag "${formatted(f => escapeControlCharsFmt_BStr(resolved, f))}" in bun.lockb`,
        );
        return new ThrownInstallErrorError({ kind: ErrorKind.InvalidLockfile });
      }
    }
    // compatibility with < Bun v1.0.4
    if (resolution.tag === TAG_Workspace) lockfile.workspacePaths.put(nameHash, resolution.workspace(), ownHash3, ownEql2);
  }
  return res;
}

/** Everything after the load indexes with these unchecked. Not `String`s: `slice` checks them. */
function idsAndWindowsAreInRange(lockfile: Lockfile): boolean {
  const packagesLen = lockfile.packages.len;
  const dependenciesLen = lockfile.buffers.dependencies.length;
  // One dependency id indexes both `dependencies` and `resolutions`.
  if (lockfile.buffers.resolutions.length !== dependenciesLen) return false;
  const all = lockfile.buffers.resolutions.all();
  const dependencys = lockfile.buffers.dependencies.all();
  const count = Math.min(all.length, dependencys.length);
  for (let i = 0; i < count; i++) {
    const dependency = dependencys[i];
    if (all[i] >= packagesLen && all[i] !== invalid_package_id) {
      // Writers before v0.6.11 left the id of a peer they did not resolve uninitialized.
      if (!behaviorIsPeer(dependency.behavior)) return false;
      all[i] = invalid_package_id;
    }
  }
  const { packages, buffers } = lockfile;
  const hoistedLen = buffers.hoistedDependencies.length;
  // Their names are joined into paths; only an install hoists again, which checks them.
  // A tree follows its parent, which rules out cycles.
  const resolution = multiArrayListItemsResolution(packages);
  let holds: boolean = resolution.length > 0 && resolution[0].tag === TAG_Root;
  if (holds) {
    const meta = multiArrayListItemsMeta(packages);
    holds = allFrom(0, meta.length, i => meta[i].id === i);
  }
  let holds2 = holds;
  if (holds2) {
    const dependencies = multiArrayListItemsDependencies(packages);
    const resolutions = multiArrayListItemsResolutions(packages);
    const count = Math.min(dependencies.length, resolutions.length);
    holds2 = allFrom(0, count, i => {
      const dependencies2 = dependencies[i];
      const resolutions2 = resolutions[i];
      return (
        dependencies2.off + dependencies2.len <= dependenciesLen &&
        resolutions2.off + resolutions2.len <= dependenciesLen &&
        resolutions2.len === dependencies2.len &&
        (resolutions2.off === dependencies2.off || dependencies2.len === 0)
      );
    });
  }
  let holds3 = holds2;
  if (holds3) {
    const all = buffers.hoistedDependencies.all();
    holds3 = all.every(
      x =>
        x < buffers.dependencies.length &&
        isSafeInstallFolderName(stringSlice(buffers.dependencies.room[x].name, buffers.stringBytes.bytes())),
    );
  }
  let holds4 = holds3;
  if (holds4) {
    const trees = buffers.trees.all();
    holds4 = allFrom(0, trees.length, i => {
      const tree = trees[i];
      return (
        tree.id === i &&
        tree.dependencies.off + tree.dependencies.len <= hoistedLen &&
        (i === 0 ? tree.parent === TREE_INVALID_ID : tree.parent < i && tree.dependencyId < dependenciesLen)
      );
    });
  }
  return holds4;
}
