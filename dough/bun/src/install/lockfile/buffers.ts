"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, kept } from "../../../rust/bytes.ts";
import { saturatingSubU64, usizeOf } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type Aim, addBits, aim, aimed, loadedAll, storedAll } from "../../../rust/pointers.ts";
import { Records, roomyRecords } from "../../../rust/records.ts";
import { Vec, filled, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { bitOf, load32, load64, store32, store64, u64, wrapU64 } from "dough";
import type { Log } from "../../ast/index.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { Destination, printTo } from "../../bun-core/output.ts";
import { u64FromLeBytes, u64ToLeBytes, writeIntLe } from "../../bun-core/util.ts";
import { u8s8Default } from "../../common/answers.ts";
import { ownWriteAllBytes } from "../../common/traits.ts";
import type { Dependency } from "../../install-types/resolver-hooks.ts";
import { Context, toDependency, toExternal } from "../dependency.ts";
import { ErrorKind, ThrownInstallErrorError, errorFromErrorError } from "../error.ts";
import { alignerWriteWithAlign, invalid_package_id } from "../index.ts";
import type { Lockfile, PatchedDep } from "../lockfile.ts";
import { type PatchedDepExternal, type StreamType, loadPatchedDepExternal } from "./bun.lockb.ts";
import { INVALID_ID, ROOT_DEP_ID, ToIdOfTree, ToParentOfTree, Tree } from "./tree.ts";
import { type Options, logLevelIsVerbose } from "../package-manager/package-manager-options.ts";
import type { PackageManager } from "../package-manager/process-dependency-list.ts";
import type { FixedBufferStreamVecU8 } from "../../io/write.ts";
import { type ExternalString, type SemverStringString, loadExternalString } from "../../semver/index.ts";
import { type VersionType, loadVersionType, loadVersionTypeU64 } from "../../semver/version.ts";

export class Buffers implements Value {
  constructor(
    readonly trees: Inline<Pinned<Records<Tree>>>,
    readonly hoistedDependencies: Inline<Pinned<Vec<u32>>>,
    /**
     * This is the underlying buffer used for the `resolutions` external slices inside of `Package`
     * Should be the same length as `dependencies`
     */
    readonly resolutions: Inline<Pinned<Vec<u32>>>,
    /** This is the underlying buffer used for the `dependencies` external slices inside of `Package` */
    readonly dependencies: Inline<Pinned<Vec<Pinned<Dependency>>>>,
    /** This is the underlying buffer used for any `Semver.ExternalString` instance in the lockfile */
    readonly externStrings: Inline<Pinned<Vec<ExternalString>>>,
    /** This is where all non-inlinable `Semver.String`s are stored. */
    readonly stringBytes: Inline<Pinned<Buf>>,
  ) {}

  become(this: Pinned<Buffers>, other: Buffers): void {
    this.trees.become(other.trees);
    this.hoistedDependencies.become(other.hoistedDependencies);
    this.resolutions.become(other.resolutions);
    this.dependencies.become(other.dependencies);
    this.externStrings.become(other.externStrings);
    this.stringBytes.become(other.stringBytes);
  }

  moved(): Buffers {
    return new Buffers(
      this.trees.moved(),
      this.hoistedDependencies.moved(),
      this.resolutions.moved(),
      this.dependencies.moved(),
      this.externStrings.moved(),
      this.stringBytes.moved(),
    );
  }

  static default(): Buffers {
    "use inline";
    return new Buffers(
      /* trees */ new Records<Tree>(),
      /* hoistedDependencies */ new Vec<u32>(),
      /* resolutions */ new Vec<u32>(),
      /* dependencies */ new Vec<Pinned<Dependency>>(),
      /* externStrings */ new Vec<ExternalString>(),
      /* stringBytes */ new Buf(),
    );
  }

  preallocate(this: Pinned<Buffers>, that: Pinned<Buffers>): void {
    this.trees.reserve(Math.max(that.trees.length - this.trees.length, 0));
    this.resolutions.reserve(Math.max(that.resolutions.length - this.resolutions.length, 0));
    this.dependencies.reserve(Math.max(that.dependencies.length - this.dependencies.length, 0));
    this.externStrings.reserve(Math.max(that.externStrings.length - this.externStrings.length, 0));
    this.stringBytes.reserve(Math.max(that.stringBytes.length - this.stringBytes.length, 0));
  }

  legacyPackageToDependencyId(this: Pinned<Buffers>, packageId: u32): u32 | ThrownInstallErrorError {
    if (packageId === 0) return ROOT_DEP_ID;
    if (packageId === invalid_package_id) return invalid_package_id;
    const all = this.resolutions.all();
    const position = positionFrom(0, all.length, i => all[i] === packageId);
    if (position === null) return new ThrownInstallErrorError({ kind: ErrorKind.LockfileIsMissingResolutionData });
    return position >>> 0;
  }
}

/**
 * Alignment used by `Aligner::write` for every array payload.
 *
 * This is the alignment of a slice descriptor (a `(*T, usize)` fat
 * pointer) — i.e. pointer alignment, not element alignment. This 8-byte
 * boundary is load-bearing for on-disk parity, and `readArray` rejects a payload off its element's alignment.
 */
const ALIGN_TYPE_0: usize = 8;

function readArray_ExternalString(stream: Pinned<FixedBufferStreamVecU8>): Pinned<Vec<ExternalString>> | ThrownInstallErrorError {
  let startPos: u64;
  try {
    startPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  // 0xDEADBEEF: never written. Positions are absolute, follow a prefix and do not go backwards.
  if (startPos === 0xdeadbeefn || startPos === 0n || startPos < saturatingSubU64(u64(stream.pos), 8n)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  let endPos: u64;
  try {
    endPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (endPos === 0xdeadbeefn || endPos === 0n || startPos > endPos || endPos > u64(stream.buffer.length)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  const byteLen = wrapU64(endPos - startPos);
  stream.pos = usizeOf(endPos);
  // `writeArray` doesn't pad before an empty array, so its start may be unaligned.
  if (byteLen === 0n) return new Vec<ExternalString>();
  // The copy below does not need it, but the writer aligns every payload.
  if (startPos % 8n !== 0n) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  const bytes = cut(stream.buffer.room, usizeOf(startPos), usizeOf(endPos));
  const all = loadedAll(bytes, 16, (from, at) => loadExternalString(from, at));
  if (!(bytes.length % 16 === 0)) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  return vecOf<ExternalString>(all);
}

export function readArray_PatchedDepExternal(
  stream: Pinned<FixedBufferStreamVecU8>,
): Pinned<Vec<PatchedDepExternal>> | ThrownInstallErrorError {
  let startPos: u64;
  try {
    startPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  // 0xDEADBEEF: never written. Positions are absolute, follow a prefix and do not go backwards.
  if (startPos === 0xdeadbeefn || startPos === 0n || startPos < saturatingSubU64(u64(stream.pos), 8n)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  let endPos: u64;
  try {
    endPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (endPos === 0xdeadbeefn || endPos === 0n || startPos > endPos || endPos > u64(stream.buffer.length)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  const byteLen = wrapU64(endPos - startPos);
  stream.pos = usizeOf(endPos);
  // `writeArray` doesn't pad before an empty array, so its start may be unaligned.
  if (byteLen === 0n) return new Vec<PatchedDepExternal>();
  // The copy below does not need it, but the writer aligns every payload.
  if (startPos % 8n !== 0n) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  const bytes = cut(stream.buffer.room, usizeOf(startPos), usizeOf(endPos));
  const all = loadedAll(bytes, 24, (from, at) => loadPatchedDepExternal(from, at));
  if (!(bytes.length % 24 === 0)) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  return vecOf<PatchedDepExternal>(all);
}

export function readArray_SemverStringString(
  stream: Pinned<FixedBufferStreamVecU8>,
): Pinned<Vec<SemverStringString>> | ThrownInstallErrorError {
  let startPos: u64;
  try {
    startPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  // 0xDEADBEEF: never written. Positions are absolute, follow a prefix and do not go backwards.
  if (startPos === 0xdeadbeefn || startPos === 0n || startPos < saturatingSubU64(u64(stream.pos), 8n)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  let endPos: u64;
  try {
    endPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (endPos === 0xdeadbeefn || endPos === 0n || startPos > endPos || endPos > u64(stream.buffer.length)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  const byteLen = wrapU64(endPos - startPos);
  stream.pos = usizeOf(endPos);
  // `writeArray` doesn't pad before an empty array, so its start may be unaligned.
  if (byteLen === 0n) return new Vec<[u64]>();
  // The copy below does not need it, but the writer aligns every payload.
  if (startPos % 1n !== 0n) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  const bytes = cut(stream.buffer.room, usizeOf(startPos), usizeOf(endPos));
  const all = loadedAll(bytes, 8, (from: Bytes, at: usize): [u64] => [load64(from, at)]);
  if (!(bytes.length % 8 === 0)) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  return vecOf<[u64]>(all);
}

export function readArray(stream: Pinned<FixedBufferStreamVecU8>): Pinned<Vec<u32>> | ThrownInstallErrorError {
  let startPos: u64;
  try {
    startPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  // 0xDEADBEEF: never written. Positions are absolute, follow a prefix and do not go backwards.
  if (startPos === 0xdeadbeefn || startPos === 0n || startPos < saturatingSubU64(u64(stream.pos), 8n)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  let endPos: u64;
  try {
    endPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (endPos === 0xdeadbeefn || endPos === 0n || startPos > endPos || endPos > u64(stream.buffer.length)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  const byteLen = wrapU64(endPos - startPos);
  stream.pos = usizeOf(endPos);
  // `writeArray` doesn't pad before an empty array, so its start may be unaligned.
  if (byteLen === 0n) return new Vec<u32>();
  // The copy below does not need it, but the writer aligns every payload.
  if (startPos % 4n !== 0n) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  const bytes = cut(stream.buffer.room, usizeOf(startPos), usizeOf(endPos));
  const all = loadedAll<u32>(bytes, 4, (from, at) => load32(from, at));
  if (!(bytes.length % 4 === 0)) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  return vecOf<u32>(all);
}

export function readArray_U64(stream: Pinned<FixedBufferStreamVecU8>): Pinned<Vec<u64>> | ThrownInstallErrorError {
  let startPos: u64;
  try {
    startPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  // 0xDEADBEEF: never written. Positions are absolute, follow a prefix and do not go backwards.
  if (startPos === 0xdeadbeefn || startPos === 0n || startPos < saturatingSubU64(u64(stream.pos), 8n)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  let endPos: u64;
  try {
    endPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (endPos === 0xdeadbeefn || endPos === 0n || startPos > endPos || endPos > u64(stream.buffer.length)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  const byteLen = wrapU64(endPos - startPos);
  stream.pos = usizeOf(endPos);
  // `writeArray` doesn't pad before an empty array, so its start may be unaligned.
  if (byteLen === 0n) return new Vec<u64>();
  // The copy below does not need it, but the writer aligns every payload.
  if (startPos % 8n !== 0n) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  const bytes = cut(stream.buffer.room, usizeOf(startPos), usizeOf(endPos));
  const all = loadedAll(bytes, 8, (from, at) => load64(from, at));
  if (!(bytes.length % 8 === 0)) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  return vecOf<u64>(all);
}

function readArray_U8(stream: Pinned<FixedBufferStreamVecU8>): Pinned<Buf> | ThrownInstallErrorError {
  let startPos: u64;
  try {
    startPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  // 0xDEADBEEF: never written. Positions are absolute, follow a prefix and do not go backwards.
  if (startPos === 0xdeadbeefn || startPos === 0n || startPos < saturatingSubU64(u64(stream.pos), 8n)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  let endPos: u64;
  try {
    endPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (endPos === 0xdeadbeefn || endPos === 0n || startPos > endPos || endPos > u64(stream.buffer.length)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  const byteLen = wrapU64(endPos - startPos);
  stream.pos = usizeOf(endPos);
  // `writeArray` doesn't pad before an empty array, so its start may be unaligned.
  if (byteLen === 0n) return new Buf();
  // The copy below does not need it, but the writer aligns every payload.
  if (startPos % 1n !== 0n) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  const bytes = cut(stream.buffer.room, usizeOf(startPos), usizeOf(endPos));
  const buffer = pinned(Buf.of(bytes));
  if (!(bytes.length % 1 === 0)) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  return buffer;
}

function readArray_U8s20(stream: Pinned<FixedBufferStreamVecU8>): Pinned<Vec<Bytes>> | ThrownInstallErrorError {
  let startPos: u64;
  try {
    startPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  // 0xDEADBEEF: never written. Positions are absolute, follow a prefix and do not go backwards.
  if (startPos === 0xdeadbeefn || startPos === 0n || startPos < saturatingSubU64(u64(stream.pos), 8n)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  let endPos: u64;
  try {
    endPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (endPos === 0xdeadbeefn || endPos === 0n || startPos > endPos || endPos > u64(stream.buffer.length)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  const byteLen = wrapU64(endPos - startPos);
  stream.pos = usizeOf(endPos);
  // `writeArray` doesn't pad before an empty array, so its start may be unaligned.
  if (byteLen === 0n) return new Vec<Bytes>();
  // The copy below does not need it, but the writer aligns every payload.
  if (startPos % 1n !== 0n) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  const bytes = cut(stream.buffer.room, usizeOf(startPos), usizeOf(endPos));
  const all = loadedAll(bytes, 20, (from, at) => kept(from.subarray(at, at + 20)));
  if (!(bytes.length % 20 === 0)) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  return vecOf<Bytes>(all);
}

export function readArray_U8s26(stream: Pinned<FixedBufferStreamVecU8>): Pinned<Vec<Bytes>> | ThrownInstallErrorError {
  let startPos: u64;
  try {
    startPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  // 0xDEADBEEF: never written. Positions are absolute, follow a prefix and do not go backwards.
  if (startPos === 0xdeadbeefn || startPos === 0n || startPos < saturatingSubU64(u64(stream.pos), 8n)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  let endPos: u64;
  try {
    endPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (endPos === 0xdeadbeefn || endPos === 0n || startPos > endPos || endPos > u64(stream.buffer.length)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  const byteLen = wrapU64(endPos - startPos);
  stream.pos = usizeOf(endPos);
  // `writeArray` doesn't pad before an empty array, so its start may be unaligned.
  if (byteLen === 0n) return new Vec<Bytes>();
  // The copy below does not need it, but the writer aligns every payload.
  if (startPos % 1n !== 0n) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  const bytes = cut(stream.buffer.room, usizeOf(startPos), usizeOf(endPos));
  const all = loadedAll(bytes, 26, (from, at) => kept(from.subarray(at, at + 26)));
  if (!(bytes.length % 26 === 0)) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  return vecOf<Bytes>(all);
}

export function readArray_VersionTypeU32(stream: Pinned<FixedBufferStreamVecU8>): Pinned<Vec<VersionType<u32>>> | ThrownInstallErrorError {
  let startPos: u64;
  try {
    startPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  // 0xDEADBEEF: never written. Positions are absolute, follow a prefix and do not go backwards.
  if (startPos === 0xdeadbeefn || startPos === 0n || startPos < saturatingSubU64(u64(stream.pos), 8n)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  let endPos: u64;
  try {
    endPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (endPos === 0xdeadbeefn || endPos === 0n || startPos > endPos || endPos > u64(stream.buffer.length)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  const byteLen = wrapU64(endPos - startPos);
  stream.pos = usizeOf(endPos);
  // `writeArray` doesn't pad before an empty array, so its start may be unaligned.
  if (byteLen === 0n) return new Vec<VersionType<u32>>();
  // The copy below does not need it, but the writer aligns every payload.
  if (startPos % 8n !== 0n) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  const bytes = cut(stream.buffer.room, usizeOf(startPos), usizeOf(endPos));
  const all = loadedAll(bytes, 48, (from, at) => loadVersionType(from, at));
  if (!(bytes.length % 48 === 0)) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  return vecOf<VersionType<u32>>(all);
}

export function readArray_VersionTypeU64(stream: Pinned<FixedBufferStreamVecU8>): Pinned<Vec<VersionType<u64>>> | ThrownInstallErrorError {
  let startPos: u64;
  try {
    startPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  // 0xDEADBEEF: never written. Positions are absolute, follow a prefix and do not go backwards.
  if (startPos === 0xdeadbeefn || startPos === 0n || startPos < saturatingSubU64(u64(stream.pos), 8n)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  let endPos: u64;
  try {
    endPos = stream.readIntLe(u8s8Default, u64FromLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  if (endPos === 0xdeadbeefn || endPos === 0n || startPos > endPos || endPos > u64(stream.buffer.length)) {
    return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  }
  const byteLen = wrapU64(endPos - startPos);
  stream.pos = usizeOf(endPos);
  // `writeArray` doesn't pad before an empty array, so its start may be unaligned.
  if (byteLen === 0n) return new Vec<VersionType<u64>>();
  // The copy below does not need it, but the writer aligns every payload.
  if (startPos % 8n !== 0n) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  const bytes = cut(stream.buffer.room, usizeOf(startPos), usizeOf(endPos));
  const all = loadedAll(bytes, 56, (from, at) => loadVersionTypeU64(from, at));
  if (!(bytes.length % 56 === 0)) return new ThrownInstallErrorError({ kind: ErrorKind.CorruptLockfile });
  return vecOf<VersionType<u64>>(all);
}

/** `NoUninit` is what keeps garbage out of the lockfile: see `padding_checker.rs`. */
function writeArray_ExternalString(
  stream: Pinned<StreamType>,
  array: Lasting<ExternalString[]>,
  prefix: string,
): true | ThrownInstallErrorError {
  "use inline";
  return writeArrayBytes(
    stream,
    storedAll(array, 16, (externalString, to, at) => {
      externalString.store(to, at);
    }),
    prefix,
  );
}

/** `NoUninit` is what keeps garbage out of the lockfile: see `padding_checker.rs`. */
export function writeArray_PatchedDep(
  stream: Pinned<StreamType>,
  array: Lasting<PatchedDep[]>,
  prefix: string,
): true | ThrownInstallErrorError {
  "use inline";
  return writeArrayBytes(
    stream,
    storedAll<PatchedDep>(array, 24, (patchedDep, to, at) => {
      patchedDep.store(to, at);
    }),
    prefix,
  );
}

/** `NoUninit` is what keeps garbage out of the lockfile: see `padding_checker.rs`. */
export function writeArray_SemverStringString(
  stream: Pinned<StreamType>,
  array: Lasting<SemverStringString[]>,
  prefix: string,
): true | ThrownInstallErrorError {
  return writeArrayBytes(
    stream,
    storedAll(array, 8, (bytes, to, at) => {
      store64(to, at, load64(to, at) | bytes[0]);
    }),
    prefix,
  );
}

/** `NoUninit` is what keeps garbage out of the lockfile: see `padding_checker.rs`. */
export function writeArray(stream: Pinned<StreamType>, array: Lasting<u32[]>, prefix: string): true | ThrownInstallErrorError {
  return writeArrayBytes(
    stream,
    storedAll(array, 4, (bytes, to, at) => {
      store32(to, at, (load32(to, at) | bytes) >>> 0);
    }),
    prefix,
  );
}

/** `NoUninit` is what keeps garbage out of the lockfile: see `padding_checker.rs`. */
export function writeArray_U64(stream: Pinned<StreamType>, array: Lasting<u64[]>, prefix: string): true | ThrownInstallErrorError {
  return writeArrayBytes(
    stream,
    storedAll(array, 8, (bytes, to, at) => {
      store64(to, at, load64(to, at) | bytes);
    }),
    prefix,
  );
}

/** `NoUninit` is what keeps garbage out of the lockfile: see `padding_checker.rs`. */
function writeArray_U8(stream: Pinned<StreamType>, array: Bytes, prefix: string): true | ThrownInstallErrorError {
  "use inline";
  return writeArrayBytes(stream, array, prefix);
}

/** `NoUninit` is what keeps garbage out of the lockfile: see `padding_checker.rs`. */
function writeArray_U8s20(stream: Pinned<StreamType>, array: Lasting<Bytes[]>, prefix: string): true | ThrownInstallErrorError {
  "use inline";
  return writeArrayBytes(
    stream,
    storedAll(array, 20, (bytes, to, at) => {
      addBits(to, at, bytes);
    }),
    prefix,
  );
}

/** `NoUninit` is what keeps garbage out of the lockfile: see `padding_checker.rs`. */
export function writeArray_U8s26(stream: Pinned<StreamType>, array: Lasting<Bytes[]>, prefix: string): true | ThrownInstallErrorError {
  "use inline";
  return writeArrayBytes(
    stream,
    storedAll(array, 26, (bytes, to, at) => {
      addBits(to, at, bytes);
    }),
    prefix,
  );
}

/** `NoUninit` is what keeps garbage out of the lockfile: see `padding_checker.rs`. */
export function writeArray_VersionTypeU64(
  stream: Pinned<StreamType>,
  array: Lasting<VersionType<u64>[]>,
  prefix: string,
): true | ThrownInstallErrorError {
  "use inline";
  return writeArrayBytes(
    stream,
    storedAll(array, 56, (versionType, to, at) => {
      versionType.storeU64(to, at);
    }),
    prefix,
  );
}

function writeArrayBytes(stream: Pinned<StreamType>, bytes: Bytes, prefix: string): true | ThrownInstallErrorError {
  const startPos = stream.getPos();
  if (startPos instanceof ThrownInstallErrorError) return startPos;
  try {
    writeIntLe(stream, 0xdeadbeefn, ownWriteAllBytes, u64ToLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  try {
    writeIntLe(stream, 0xdeadbeefn, ownWriteAllBytes, u64ToLeBytes);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromErrorError(e.error));
  }
  // The reader skips this prefix by absolute offset so it is semantically
  // inert, but we emit the exact historical bytes so that re-saving an
  // unchanged lockfile is a byte no-op. Call sites pass the verbatim
  // type-name string (including its sizeof/alignof suffix) as a literal.
  const writeAll = stream.writeAll(bytesNear(prefix));
  if (writeAll instanceof ThrownInstallErrorError) return writeAll;
  const pos = stream.getPos();
  if (pos instanceof ThrownInstallErrorError) return pos;
  let realStartPos = u64(pos);
  if (bytes.length !== 0) {
    let x: usize;
    try {
      x = alignerWriteWithAlign(ALIGN_TYPE_0, stream, realStartPos);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromErrorError(e.error));
    }
    const pos = stream.getPos();
    if (pos instanceof ThrownInstallErrorError) return pos;
    realStartPos = u64(pos);
    const writeAll = stream.writeAll(bytes);
    if (writeAll instanceof ThrownInstallErrorError) return writeAll;
  }
  const streamPos = stream.getPos();
  if (streamPos instanceof ThrownInstallErrorError) return streamPos;
  const positioned2 = u64(streamPos);
  const positionedBytes = storedAll<[u64, u64]>([[realStartPos, positioned2]], 16, (bytes, to, at) => {
    store64(to, at, load64(to, at) | bytes[0]);
    store64(to, at + 8, load64(to, at + 8) | bytes[1]);
  });
  let written: usize = 0;
  while (written < 16) {
    const more = stream.pwrite(cut(positionedBytes, written), startPos + written);
    written += more;
  }
  return true;
}

export function save(lockfile: Lockfile, options: Pinned<Options>, stream: Pinned<StreamType>): true | ThrownInstallErrorError {
  const buffers = lockfile.buffers;
  // -- trees --
  if (logLevelIsVerbose(options.logLevel)) {
    const p = buffers.trees.length;
    const p2 = "trees" as string;
    printTo(Destination.Stderr, `Saving ${p} ${p2}\n`);
  }
  // Write the explicit `Tree.External` form so the on-disk layout is
  // independent of `repr(Rust)` field order: 20 bytes/tree, fields in
  // the `[id|dep_id|parent|off|len]` order that `load` decodes via
  // `Tree.toTree`.
  const clone = pinned(roomy<Bytes>(buffers.trees.length));
  for (const tree of buffers.trees.all()) clone.push(tree.copy().toExternal());
  // Verbatim historical type-name string. It reports `4 alignof` even
  // though we serialize `tree::External` (`[u8;20]`, align 1). The
  // reader ignores this string; only the exact bytes matter.
  const result = writeArray_U8s20(stream, clone.all(), "\n<install.lockfile.Tree> 20 sizeof, 4 alignof\n");
  if (result instanceof ThrownInstallErrorError) return result;
  // -- hoisted_dependencies --
  // -- resolutions --
  // -- dependencies --
  if (logLevelIsVerbose(options.logLevel)) {
    const p = buffers.hoistedDependencies.length;
    const p2 = "hoisted_dependencies" as string;
    printTo(Destination.Stderr, `Saving ${p} ${p2}\n`);
  }
  const clone2 = pinned(roomy<u32>(buffers.hoistedDependencies.length));
  clone2.add(buffers.hoistedDependencies.all());
  const array = writeArray(stream, clone2.all(), "\n<u32> 4 sizeof, 4 alignof\n");
  if (array instanceof ThrownInstallErrorError) return array;
  if (logLevelIsVerbose(options.logLevel)) {
    const p = buffers.resolutions.length;
    const p2 = "resolutions" as string;
    printTo(Destination.Stderr, `Saving ${p} ${p2}\n`);
  }
  const clone3 = pinned(roomy<u32>(buffers.resolutions.length));
  clone3.add(buffers.resolutions.all());
  const streamWriteArray = writeArray(stream, clone3.all(), "\n<u32> 4 sizeof, 4 alignof\n");
  if (streamWriteArray instanceof ThrownInstallErrorError) return streamWriteArray;
  if (logLevelIsVerbose(options.logLevel)) {
    const p = buffers.dependencies.length;
    const p2 = "dependencies" as string;
    printTo(Destination.Stderr, `Saving ${p} ${p2}\n`);
  }
  // Dependencies have to be converted to .toExternal first
  // We store pointers in Version.Value, so we can't just write it directly
  const remaining = buffers.dependencies.all();
  // It would be faster to buffer these instead of one big allocation
  const toClone = pinned(roomy<Bytes>(remaining.length));
  for (const dep of remaining) toClone.push(toExternal(dep));
  const writeArray2 = writeArray_U8s26(stream, toClone.all(), "\n<[26]u8> 26 sizeof, 1 alignof\n");
  if (writeArray2 instanceof ThrownInstallErrorError) return writeArray2;
  if (logLevelIsVerbose(options.logLevel)) {
    const p = buffers.externStrings.length;
    const p2 = "extern_strings" as string;
    printTo(Destination.Stderr, `Saving ${p} ${p2}\n`);
  }
  const clone4 = pinned(roomy<ExternalString>(buffers.externStrings.length));
  clone4.add(buffers.externStrings.all());
  const writeArray3 = writeArray_ExternalString(stream, clone4.all(), "\n<semver.ExternalString.ExternalString> 16 sizeof, 8 alignof\n");
  if (writeArray3 instanceof ThrownInstallErrorError) return writeArray3;
  if (logLevelIsVerbose(options.logLevel)) {
    const p = buffers.stringBytes.length;
    const p2 = "string_bytes" as string;
    printTo(Destination.Stderr, `Saving ${p} ${p2}\n`);
  }
  // We duplicate it here so that alignment bytes are zeroed out
  const clone5 = pinned(new Buf(buffers.stringBytes.length));
  clone5.add(buffers.stringBytes.bytes());
  const writeArray4 = writeArray_U8(stream, clone5.bytes(), "\n<u8> 1 sizeof, 1 alignof\n");
  if (writeArray4 instanceof ThrownInstallErrorError) return writeArray4;
  // -- extern_strings --
  // -- string_bytes --
  return true;
}

export function load(
  stream: Pinned<FixedBufferStreamVecU8>,
  log: Log,
  pm_: PackageManager | null,
  packagesLen: usize,
): Pinned<Buffers> | ThrownInstallErrorError {
  const this_ = pinned(Buffers.default());
  // -- trees --
  const treeList = readArray_U8s20(stream);
  if (treeList instanceof ThrownInstallErrorError) return treeList;
  this_.trees.become(roomyRecords<Tree>(treeList.length));
  for (const from of treeList.all()) this_.trees.push(Tree.toTree(from));
  const array = readArray(stream);
  if (array instanceof ThrownInstallErrorError) return array;
  this_.hoistedDependencies.become(array);
  if (pm_ !== null) {
    if (logLevelIsVerbose(pm_.options.logLevel)) {
      const p = this_.hoistedDependencies.length;
      const p2 = "hoisted_dependencies" as string;
      printTo(Destination.Stderr, `Loaded ${p} ${p2}\n`);
    }
  }
  const streamArray = readArray(stream);
  if (streamArray instanceof ThrownInstallErrorError) return streamArray;
  this_.resolutions.become(streamArray);
  if (pm_ !== null) {
    if (logLevelIsVerbose(pm_.options.logLevel)) {
      const p = this_.resolutions.length;
      const p2 = "resolutions" as string;
      printTo(Destination.Stderr, `Loaded ${p} ${p2}\n`);
    }
  }
  // -- hoisted_dependencies --
  // -- resolutions --
  // -- dependencies --
  const externalDependencyList_ = readArray_U8s26(stream);
  if (externalDependencyList_ instanceof ThrownInstallErrorError) return externalDependencyList_;
  if (pm_ !== null) {
    if (logLevelIsVerbose(pm_.options.logLevel)) {
      const p = externalDependencyList_.length;
      const p2 = "dependencies" as string;
      printTo(Destination.Stderr, `Loaded ${p} ${p2}\n`);
    }
  }
  const array3 = readArray_ExternalString(stream);
  if (array3 instanceof ThrownInstallErrorError) return array3;
  this_.externStrings.become(array3);
  if (pm_ !== null) {
    if (logLevelIsVerbose(pm_.options.logLevel)) {
      const p = this_.externStrings.length;
      const p2 = "extern_strings" as string;
      printTo(Destination.Stderr, `Loaded ${p} ${p2}\n`);
    }
  }
  const array4 = readArray_U8(stream);
  if (array4 instanceof ThrownInstallErrorError) return array4;
  this_.stringBytes.become(array4);
  if (pm_ !== null) {
    if (logLevelIsVerbose(pm_.options.logLevel)) {
      const p = this_.stringBytes.length;
      const p2 = "string_bytes" as string;
      printTo(Destination.Stderr, `Loaded ${p} ${p2}\n`);
    }
  }
  // -- extern_strings --
  // -- string_bytes --
  const externalDependencyList = externalDependencyList_.all();
  // Dependencies are serialized separately.
  // This is unfortunate. However, not using pointers for Semver Range's make the code a lot more complex.
  this_.dependencies.become(roomy<Pinned<Dependency>>(externalDependencyList.length));
  const stringBuf = this_.stringBytes.bytes();
  const externContext = pinned(new Context(log, stringBuf));
  for (const ext of externalDependencyList) this_.dependencies.push(toDependency(kept(ext), externContext));
  // Legacy tree structure stores package IDs instead of dependency IDs
  if (this_.trees.length !== 0 && this_.trees.room[0].dependencyId !== ROOT_DEP_ID) {
    const first = pinned(vecOf<u32>(filled<u32>(packagesLen, invalid_package_id)));
    const next = pinned(vecOf<u32>(filled<u32>(this_.resolutions.length, invalid_package_id)));
    // Each mention of a package is the next dependency that resolves to it.
    const all = this_.resolutions.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const packageId = all[i];
      if (packageId < first.length) {
        next.room[i] = first.room[packageId];
        first.room[packageId] = i >>> 0;
      }
    }
    const heads = pinned(first.clone());
    for (const tree of this_.trees.all()) {
      const heads2 = heads.all();
      if (tree.dependencyId === 0) {
        tree.dependencyId = ROOT_DEP_ID;
      } else if (tree.dependencyId !== invalid_package_id) {
        const at = tree.dependencyId;
        if (!(at < heads2.length && heads2[at] !== invalid_package_id)) {
          return new ThrownInstallErrorError({ kind: ErrorKind.LockfileIsMissingResolutionData });
        }
        tree.dependencyId = heads2[at];
        heads2[at] = next.room[tree.dependencyId];
      }
    }
    const all2 = this_.hoistedDependencies.all();
    for (let i = 0; i < all2.length; i++) {
      const heads = first.all();
      if (all2[i] === 0) {
        all2[i] = ROOT_DEP_ID;
      } else if (all2[i] !== invalid_package_id) {
        const at = all2[i];
        if (!(at < heads.length && heads[at] !== invalid_package_id)) {
          return new ThrownInstallErrorError({ kind: ErrorKind.LockfileIsMissingResolutionData });
        }
        all2[i] = heads[at];
        heads[at] = next.room[all2[i]];
      }
    }
    // Those writers (before v0.5.7) also left unused slots in the list and gave the root no id.
    let kept2: u32 = 0;
    const trees = this_.trees.all();
    const newIds = pinned(new Vec<u32>());
    newIds.reserve(trees.length);
    for (const tree of trees) {
      const id = kept2;
      kept2 = (kept2 + bitOf(tree.id !== INVALID_ID)) >>> 0;
      newIds.push(id);
    }
    this_.trees.retain(tree => tree.id !== INVALID_ID);
    for (const tree of this_.trees.all()) {
      const all: Lasting<Aim<u32>[]> = [new ToIdOfTree(tree), new ToParentOfTree(tree)];
      for (let i = 0; i < all.length; i++) {
        const id = all[i];
        if (aimed<u32>(id) !== INVALID_ID) {
          const at = aimed<u32>(id);
          if (at >= newIds.length) return new ThrownInstallErrorError({ kind: ErrorKind.InvalidLockfile });
          aim<u32>(id, newIds.room[at]);
        }
      }
    }
    if (this_.trees.length > 0) {
      const root = this_.trees.room[0];
      root.dependencyId = ROOT_DEP_ID;
    }
  }
  return this_;
}
