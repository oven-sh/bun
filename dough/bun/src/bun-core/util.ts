"use on demand";
import { Buf, bytesOf32, bytesOf64, bytesOf8, listed, oneByte, repeated, stripPrefix, trimAscii, utf8Of, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiBlank, isAsciiDigit, kept, startsWith, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, orderOf, unreachable, wrappingSub } from "../../rust/core.ts";
import { Formatter, numberPowi, shownFloat64, u32OfFloat } from "../../rust/formatting.ts";
import {
  checkedAddU64,
  divCeil,
  divEuclidI64,
  load8,
  maxI64,
  nextMultipleOf,
  remEuclidI64,
  rotateLeftU64,
  saturatingMulU64,
  u64OfFloat,
} from "../../rust/integers.ts";
import { at3, with3, with4 } from "../../rust/lists.ts";
import { boxed, untilNul } from "../../rust/pointers.ts";
import { beginOnce, endOnce, makeOnce, takeLock } from "../../rust/threads.ts";
import { Vec, mappedList, only, pinned, vecOf } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import {
  Ordered,
  Relaxed,
  addressOfElement,
  bitOf,
  bitsOf,
  catchUp,
  ch,
  floatOf,
  i64,
  int,
  letters,
  load16,
  load32,
  load64,
  store32,
  u64,
  wrapI64,
  wrapU64,
} from "dough";
import { OfBytes2, ThrownParseIntError, BUN_OPTIONS, containsChar, indexOfCharUsize, parseInt, split } from "../ahead.ts";
import { boundedArrayAlignedWriteAll } from "./bounded-array.ts";
import "./c-str-list.ts";
import { type CoreError, ErrorTag, ThrownErrorError } from "./error.ts";
import type { MutableString } from "./string/mutable-string.ts";
import { atomEq, atomicU32Default, u16TryFromTryFrom, u16TryFromWide } from "../common/answers.ts";
import { ownWriteAll, ownWriteAllBytes } from "../common/traits.ts";
import type { StderrWriter } from "../crash-handler/index.ts";
import type { BoundedArrayAligned } from "../model/core/bounded-array.ts";
import { errno } from "../model/core/ffi.ts";
import { Write as FmtWrite } from "../model/core/fmt.ts";
import { BorrowedBuf } from "../model/core/io/borrowed-buf.ts";
import { flush as coreOutputFlush } from "../model/core/output.ts";
import {
  WTF__numberOfProcessorCores,
  argvStorage,
  asBytesWithNul,
  getThreadCount as coreUtilGetThreadCount,
  getenvZ,
  newOnce,
  nowReal,
  pollOnce,
  spawnSyncInheritImpl,
} from "../model/core/util.ts";
import type { Writer } from "../model/core/util/io.ts";
import { nanoTimestamp } from "../model/core/util/time.ts";
import { Pollfd, access, getcwd as libcUnixGetcwd, strlen } from "../model/libc/unix.ts";
import { sleep } from "../model/std/thread/functions.ts";
import { LocalKey } from "../model/std/thread/local.ts";
import type { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import type { CountedWriter, ExpectedText } from "../runtime/test-runner/pretty-format.ts";
import { encode as simdutfEncode } from "../simdutf-sys/simdutf.ts";
import type { Tmpfile } from "../sys/index.ts";
import type { Wyhash } from "../wyhash/index.ts";

export abstract class Write {
  abstract writeAll(a: Bytes): void;
  abstract flush(): void;
  abstract writtenLen(): usize;
  abstract writeByte(a: u8): void;
  abstract splatByteAll(a: u8, b: usize): void;
  abstract writeFmt(a: string): void;
}

class BridgeAsWrite_2<OfThis extends { writeStr(bridge: Pinned<U>, s: string): true | null }, U> extends FmtWrite {
  constructor(
    readonly it: Pinned<U>,
    readonly ofThis: OfThis,
  ) {
    super();
  }

  writeStr(a: string): true | null {
    return this.ofThis.writeStr(this.it, a);
  }

  writeChar(a: u32): true | null {
    return this.ofThis.writeStr(this.it, utf8Of(a));
  }

  writeFmt(a: string): true | null {
    return this.ofThis.writeStr(this.it, a);
  }
}

const PREFIXES: [Bytes, Bytes, Bytes, Bytes] = [
  letters("--trace-event"),
  letters("--trace-env"),
  letters("--trace-exit"),
  letters("--stack-trace-limit"),
];

const IS_BOOTSTRAP_FLAG_TABLE: Lasting<Bytes[]> = [PREFIXES[0], PREFIXES[1], PREFIXES[2], PREFIXES[3]];

const MOCKED_TIME_NS_AT_FIRST: i64 | null = null;

let MOCKED_TIME_NS_HERE: PerThread<Pinned<LocalKey<i64 | null>> | null> = null;

function MOCKED_TIME_NS(): Pinned<LocalKey<i64 | null>> {
  return (MOCKED_TIME_NS_HERE ??= pinned(new LocalKey<i64 | null>(MOCKED_TIME_NS_AT_FIRST)));
}

const RELOAD_IN_PROGRESS_ON_CURRENT_THREAD_AT_FIRST: boolean = false;

let RELOAD_IN_PROGRESS_ON_CURRENT_THREAD_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;

function RELOAD_IN_PROGRESS_ON_CURRENT_THREAD(): Pinned<LocalKey<boolean>> {
  return (RELOAD_IN_PROGRESS_ON_CURRENT_THREAD_HERE ??= pinned(new LocalKey<boolean>(RELOAD_IN_PROGRESS_ON_CURRENT_THREAD_AT_FIRST)));
}

export class VecU8AsWrite extends Write {
  constructor(readonly it: Pinned<Buf>) {
    super();
  }

  writeAll(a: Bytes): void {
    vecWriteAll(this.it, a);
  }

  flush(): void {
    flush(this.it);
  }

  writtenLen(): usize {
    return vecWrittenLen(this.it);
  }

  writeByte(a: u8): void {
    writeByte(this.it, a, vecWriteAll);
  }

  splatByteAll(a: u8, b: usize): void {
    splatByteAll<Pinned<Buf>>(this.it, a, b, vecWriteAll);
  }

  writeFmt(a: string): void {
    WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(this.it, a, OfBridgeVecU8AsWrite_2);
  }
}

export function writeWriteAll(self: Write, other: Bytes): void {
  self.writeAll(other);
}

export function i16SIZE(): 2 {
  return 2;
}

export function i32SIZE(): 4 {
  return 4;
}

export function i64SIZE(): 8 {
  return 8;
}

export function loadStringPointer(from: Bytes, at: usize): StringPointer {
  return new StringPointer(load32(from, at), load32(from, at + 4));
}

export function u16SIZE(): 2 {
  return 2;
}

export function u32FromF64(self: number): u32 {
  return u32OfFloat(self);
}

export function u32FromI32(self: i32): u32 {
  return self >>> 0;
}

export function u32MAXI128(): Wide {
  return U32_MAX_I128;
}

export function u32MINI128(): Wide {
  return U32_MIN_I128;
}

function u32NULLVALUE(): u32 {
  return NULL_VALUE;
}

export function u32SIZE(): 4 {
  return 4;
}

function u32ToUsize(self: u32): usize {
  return self;
}

export function u64FromF64(self: number): u64 {
  return u64OfFloat(self);
}

export function u64FromI32(self: i32): u64 {
  return wrapU64(i64(self));
}

export function u64MAXI128(): Wide {
  return U64_MAX_I128;
}

export function u64MINI128(): Wide {
  return U64_MIN_I128;
}

export function u64SIZE(): 8 {
  return 8;
}

export function u64ZERO(): u64 {
  return ZERO;
}

export function u8SIZE(): 1 {
  return 1;
}

export const ZSTR_EMPTY: Bytes = zStrFromSliceWithNul(letters("\u0000"));

/** SAFETY: `ptr[len] == 0` and `ptr[..len]` is readable for `'a`. */
export function zStrFromRaw(ptr: Bytes | null, len: usize): Bytes {
  return ptr!.subarray(0, len);
}

/** Writes the NUL at `buf[len]` and borrows `buf[..len]`. Panics unless `len < buf.len()`. */
export function zStrNulTerminate(buf: Bytes, len: usize): Bytes {
  "use inline";
  buf[len] = 0;
  return zStrFromBuf(buf, len);
}

/** Borrows `buf[..len]`. Panics unless `buf[len]` is a NUL. */
export function zStrFromBuf(buf: Bytes, len: usize): Bytes {
  "use inline";
  if (!(len < buf.length && buf[len] === 0)) unreachable();
  return zStrFromRaw(buf, len);
}

/** Borrows `buf` without its last byte. Panics unless that byte is a NUL. */
export function zStrFromSliceWithNul(buf: Bytes): Bytes {
  "use inline";
  // An empty `buf` wraps to `usize::MAX`, which `fromBuf` refuses.
  return zStrFromBuf(buf, wrappingSub(buf.length, 1));
}

/** Borrows `buf` up to its first NUL. `null` if it has none. */
export function zStrFromSliceUntilNul(buf: Bytes): Bytes | null {
  "use inline";
  const len = indexOfCharUsize(buf, 0);
  if (len === null) return null;
  return zStrFromRaw(buf, len);
}

/** Panics if `startIndex > this.len()`. */
export function zStrSubstring(self: Bytes, startIndex: usize): Bytes {
  "use inline";
  const rest = self.subarray(startIndex);
  return zStrFromRaw(rest, rest.length);
}

export function zStrLen(self: Bytes): usize {
  return self.length;
}

export function zStrIsEmpty(self: Bytes): boolean {
  return self.length === 0;
}

export function zStrAsPtr(self: Bytes): Bytes | null {
  return self;
}

export function zStrToZbox(self: Bytes): Bytes {
  return kept(asBytesWithNul(self));
}

/** Borrow a `&CStr` as `&ZStr` — both are NUL-terminated, len excludes NUL. */
export function zStrFromCstr(s: Bytes): Bytes {
  return zStrFromRaw(s, s.length);
}

/**
 * Borrow a NUL-terminated FFI C string as `&ZStr`, or `EMPTY` if `p` is
 * null. Single audited funnel for the `strlen`-then-`fromRaw` shape that
 * previously appeared as ad-hoc local helpers in uSockets /
 * HTTPCertError. Returns `&'a ZStr` so the *caller* picks the lifetime.
 */
function zStrFromCPtr(p: Bytes | null): Bytes {
  "use inline";
  if (p === null) return ZSTR_EMPTY;
  const len = strlen(p);
  return zStrFromRaw(p, len);
}

/** An empty NUL-terminated string. */
export function zBoxDefault(): Bytes {
  return zeros(1);
}

/** `v` must end with `0`. */
export function zBoxFromVecWithNul(v: Pinned<Buf>): Bytes {
  "use inline";
  if (!(v.length > 0 && v.room[v.length - 1] === 0)) v.push(0);
  return v.bytes();
}

/** Copy `bytes` into a new NUL-terminated allocation. */
export function zBoxFromBytes(bytes: Bytes): Bytes {
  "use inline";
  const v = pinned(new Buf(bytes.length + 1));
  v.add(bytes);
  v.push(0);
  return v.bytes();
}

/** Copy `bytes` into a new NUL-terminated allocation. */
export function zBoxFromBytes2(bytes: string): Bytes {
  "use inline";
  const v = pinned(new Buf(bytes.length + 1));
  v.addText(bytes);
  v.push(0);
  return v.bytes();
}

/** Copy `bytes` into a new NUL-terminated allocation. */
export function zBoxFromBytes_VecU8(bytes: Pinned<Buf>): Bytes {
  "use inline";
  const bytes2 = bytes.bytes();
  const v = pinned(new Buf(bytes2.length + 1));
  v.add(bytes2);
  v.push(0);
  return v.bytes();
}

/** Copy `bytes` into a new NUL-terminated allocation. */
export function zBoxFromBytes_VecU8_2(bytes: Pinned<Buf>): Bytes {
  "use inline";
  const bytes2 = bytes.bytes();
  const v = pinned(new Buf(bytes2.length + 1));
  v.add(bytes2);
  v.push(0);
  return v.bytes();
}

/** Take ownership of `v` and append a trailing NUL. */
export function zBoxFromVec(v: Pinned<Buf>): Bytes {
  "use inline";
  // Grow by exactly one so `into_boxed_slice` doesn't have to shrink again.
  v.reserveExactly(1);
  v.push(0);
  return v.bytes();
}

function zBoxLen(self: Bytes): usize {
  return self.length - 1;
}

export function zBoxIsEmpty(self: Bytes): boolean {
  return zBoxLen(self) === 0;
}

export function zBoxAsBytes(self: Bytes): Bytes {
  return self.subarray(0, zBoxLen(self));
}

export function zBoxAsPtr(self: Bytes): Bytes | null {
  return self;
}

export function zBoxAsZstr(self: Bytes): Bytes {
  return zStrFromRaw(self, zBoxLen(self));
}

export const DETECT_UNCACHED_GENERATED_Z: Bytes = zStrFromSliceWithNul(letters("AGOLA_GIT_REF\u0000"));

export const DETECT_UNCACHED_GENERATED_Z_1: Bytes = zStrFromSliceWithNul(letters("AC_APPCIRCLE\u0000"));

export const DETECT_UNCACHED_GENERATED_Z_2: Bytes = zStrFromSliceWithNul(letters("APPVEYOR\u0000"));

export const DETECT_UNCACHED_GENERATED_Z_3: Bytes = zStrFromSliceWithNul(letters("CODEBUILD_BUILD_ARN\u0000"));

export const DETECT_UNCACHED_GENERATED_Z_4: Bytes = zStrFromSliceWithNul(letters("TF_BUILD\u0000"));

export const DETECT_UNCACHED_GENERATED_Z_5: Bytes = zStrFromSliceWithNul(letters("bamboo_planKey\u0000"));

export const DETECT_UNCACHED_GENERATED_Z_6: Bytes = zStrFromSliceWithNul(letters("BITBUCKET_COMMIT\u0000"));

export const DETECT_UNCACHED_GENERATED_Z_7: Bytes = zStrFromSliceWithNul(letters("BITRISE_IO\u0000"));

export const DETECT_UNCACHED_GENERATED_Z_8: Bytes = zStrFromSliceWithNul(letters("BUDDY_WORKSPACE_ID\u0000"));

export const IS_CI_UNCACHED_GENERATED_Z: Bytes = zStrFromSliceWithNul(letters("BUILD_ID\u0000"));

export const IS_CI_UNCACHED_GENERATED_Z_1: Bytes = zStrFromSliceWithNul(letters("BUILD_NUMBER\u0000"));

export const IS_CI_UNCACHED_GENERATED_Z_2: Bytes = zStrFromSliceWithNul(letters("CI\u0000"));

export const IS_CI_UNCACHED_GENERATED_Z_3: Bytes = zStrFromSliceWithNul(letters("CI_APP_ID\u0000"));

export const IS_CI_UNCACHED_GENERATED_Z_4: Bytes = zStrFromSliceWithNul(letters("CI_BUILD_ID\u0000"));

export const IS_CI_UNCACHED_GENERATED_Z_5: Bytes = zStrFromSliceWithNul(letters("CI_BUILD_NUMBER\u0000"));

export const IS_CI_UNCACHED_GENERATED_Z_6: Bytes = zStrFromSliceWithNul(letters("CI_NAME\u0000"));

export const IS_CI_UNCACHED_GENERATED_Z_7: Bytes = zStrFromSliceWithNul(letters("CONTINUOUS_INTEGRATION\u0000"));

export const IS_CI_UNCACHED_GENERATED_Z_8: Bytes = zStrFromSliceWithNul(letters("RUN_ID\u0000"));

export const Z_10: Bytes = zStrFromSliceWithNul(letters("CIRCLECI\u0000"));

export const Z_11: Bytes = zStrFromSliceWithNul(letters("CIRRUS_CI\u0000"));

export const Z_12: Bytes = zStrFromSliceWithNul(letters("CF_PAGES\u0000"));

export const Z_13: Bytes = zStrFromSliceWithNul(letters("WORKERS_CI\u0000"));

export const Z_14: Bytes = zStrFromSliceWithNul(letters("CF_BUILD_ID\u0000"));

export const Z_15: Bytes = zStrFromSliceWithNul(letters("CM_BUILD_ID\u0000"));

export const Z_16: Bytes = zStrFromSliceWithNul(letters("CI_NAME\u0000"));

export const Z_17: Bytes = zStrFromSliceWithNul(letters("DRONE\u0000"));

export const Z_18: Bytes = zStrFromSliceWithNul(letters("DSARI\u0000"));

export const Z_19: Bytes = zStrFromSliceWithNul(letters("EARTHLY_CI\u0000"));

export const Z_20: Bytes = zStrFromSliceWithNul(letters("EAS_BUILD\u0000"));

export const Z_21: Bytes = zStrFromSliceWithNul(letters("GERRIT_PROJECT\u0000"));

export const Z_22: Bytes = zStrFromSliceWithNul(letters("GITEA_ACTIONS\u0000"));

export const Z_23: Bytes = zStrFromSliceWithNul(letters("GITHUB_ACTIONS\u0000"));

export const Z_24: Bytes = zStrFromSliceWithNul(letters("GITLAB_CI\u0000"));

export const Z_25: Bytes = zStrFromSliceWithNul(letters("GO_PIPELINE_LABEL\u0000"));

export const Z_26: Bytes = zStrFromSliceWithNul(letters("BUILDER_OUTPUT\u0000"));

export const Z_27: Bytes = zStrFromSliceWithNul(letters("HARNESS_BUILD_ID\u0000"));

export const Z_28: Bytes = zStrFromSliceWithNul(letters("NODE\u0000"));

export const Z_29: Bytes = zStrFromSliceWithNul(letters("HUDSON_URL\u0000"));

export const Z_30: Bytes = zStrFromSliceWithNul(letters("JENKINS_URL\u0000"));

export const Z_31: Bytes = zStrFromSliceWithNul(letters("BUILD_ID\u0000"));

export const Z_32: Bytes = zStrFromSliceWithNul(letters("LAYERCI\u0000"));

export const Z_33: Bytes = zStrFromSliceWithNul(letters("MAGNUM\u0000"));

export const Z_34: Bytes = zStrFromSliceWithNul(letters("NETLIFY\u0000"));

export const Z_35: Bytes = zStrFromSliceWithNul(letters("NEVERCODE\u0000"));

export const Z_36: Bytes = zStrFromSliceWithNul(letters("PROW_JOB_ID\u0000"));

export const Z_37: Bytes = zStrFromSliceWithNul(letters("RELEASE_BUILD_ID\u0000"));

export const Z_38: Bytes = zStrFromSliceWithNul(letters("RENDER\u0000"));

export const Z_39: Bytes = zStrFromSliceWithNul(letters("SAILCI\u0000"));

export const Z_40: Bytes = zStrFromSliceWithNul(letters("SCREWDRIVER\u0000"));

export const Z_41: Bytes = zStrFromSliceWithNul(letters("SEMAPHORE\u0000"));

export const Z_42: Bytes = zStrFromSliceWithNul(letters("CI_NAME\u0000"));

export const Z_43: Bytes = zStrFromSliceWithNul(letters("STRIDER\u0000"));

export const Z_44: Bytes = zStrFromSliceWithNul(letters("TASK_ID\u0000"));

export const Z_45: Bytes = zStrFromSliceWithNul(letters("RUN_ID\u0000"));

export const Z_46: Bytes = zStrFromSliceWithNul(letters("TEAMCITY_VERSION\u0000"));

export const Z_47: Bytes = zStrFromSliceWithNul(letters("TRAVIS\u0000"));

export const Z_48: Bytes = zStrFromSliceWithNul(letters("VELA\u0000"));

export const Z_49: Bytes = zStrFromSliceWithNul(letters("NOW_BUILDER\u0000"));

export const Z_50: Bytes = zStrFromSliceWithNul(letters("VERCEL\u0000"));

export const Z_51: Bytes = zStrFromSliceWithNul(letters("APPCENTER_BUILD_ID\u0000"));

export const Z_52: Bytes = zStrFromSliceWithNul(letters("CI\u0000"));

export const Z_53: Bytes = zStrFromSliceWithNul(letters("CI_XCODE_PROJECT\u0000"));

export const Z_54: Bytes = zStrFromSliceWithNul(letters("XCS\u0000"));

export const Z_9: Bytes = zStrFromSliceWithNul(letters("BUILDKITE\u0000"));

export function newMutex<T>(value: T): T {
  return value;
}

export function newMutex_OptionTmpfileGenericPathHeapBackendU8StyleFalseFd(
  value: Tmpfile<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd> | null,
): Tmpfile<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd> | null {
  "use inline";
  return value;
}

export function newMutex_VecFn(value: Pinned<Vec<() => void>>): Vec<() => void> {
  return value.moved();
}

export function mutexLock<T>(self: T): T {
  "use inline";
  // Poisoning is unreachable (Bun aborts on panic); recover the guard if
  // it ever happens rather than propagating a `Result`.
  takeLock();
  return self;
}

export function mutexLock_Unit(self: true): void {
  "use inline";
  // Poisoning is unreachable (Bun aborts on panic); recover the guard if
  // it ever happens rather than propagating a `Result`.
  takeLock();
}

export const MAX_PATH_BYTES: usize = 0x1000;

export function PATH_BUFFER_ZEROED(): Bytes {
  return zeros(4096);
}

export type Fd = i32;

/** posix: minInt(c_int); windows: minInt(u63) = 0, kind=0 → all-zero u64. */
export const FD_INVALID: Fd = -0x80000000;

/**
 * Function form of `Fd.INVALID`
 * for call sites that read better as a constructor (`Fd.invalid()`).
 */
export function fdInvalid(): Fd {
  return FD_INVALID;
}

export function fdFromNative(v: i32): Fd {
  return v;
}

/** A CRT file descriptor, which is the number exposed to JavaScript. */
export function fdFromCrt(v: i32): Fd {
  "use inline";
  // kind=Crt (bit 63 = 1); store sign-extended into low 63.
  return v;
}

export function fdStdin(): Fd {
  return 0;
}

export function fdStdout(): Fd {
  return 1;
}

export function fdStderr(): Fd {
  return 2;
}

export function fdCwd(): Fd {
  return -100;
}

export function fdIsValid(self: Fd): boolean {
  return self !== FD_INVALID;
}

export function fdUnwrapValid(self: Fd): Fd | null {
  "use inline";
  if (fdIsValid(self)) return self;
  return null;
}

export function fdStdioTag(self: Fd): Stdio | null {
  "use inline";
  switch (self) {
    case 0:
      return Stdio.StdIn;
    case 1:
      return Stdio.StdOut;
    case 2:
      return Stdio.StdErr;
    default:
      return null;
  }
}

const enum Stdio {
  StdIn,
  StdOut,
  StdErr,
}

export function fdFmt(self: Fd, w: Formatter): true | null {
  "use inline";
  if (!fdIsValid(self)) {
    w.add("[invalid_fd]");
    return true;
  }
  w.add(`${self}`);
  return true;
}

export const IFMT: u32 = 61440;

const IFSOCK: u32 = 0xc000;

export const IFLNK: u32 = 0xa000;

export const IFREG: u32 = 0x8000;

export const IFBLK: u32 = 0x6000;

export const IFDIR: u32 = 0x4000;

export const IFCHR: u32 = 0x2000;

export const IFIFO: u32 = 0x1000;

export const ISVTX: u32 = 0x200;

export const IWUSR: u32 = 128;

export const IWGRP: u32 = 16;

export const IWOTH: u32 = 2;

export function ISREG(m: u32): boolean {
  return (m & IFMT) === IFREG;
}

export function ISDIR(m: u32): boolean {
  return (m & IFMT) === IFDIR;
}

export function ISLNK(m: u32): boolean {
  return (m & IFMT) === IFLNK;
}

export const enum FileKind {
  BlockDevice,
  CharacterDevice,
  Directory,
  NamedPipe,
  SymLink,
  File,
  UnixDomainSocket,
  Whiteout,
  Door,
  EventPort,
  Unknown,
}

export function kindFromMode(mode: u32): FileKind {
  "use inline";
  switch (mode & IFMT) {
    case IFBLK:
      return FileKind.BlockDevice;
    case IFCHR:
      return FileKind.CharacterDevice;
    case IFDIR:
      return FileKind.Directory;
    case IFIFO:
      return FileKind.NamedPipe;
    case IFLNK:
      return FileKind.SymLink;
    case IFREG:
      return FileKind.File;
    case IFSOCK:
      return FileKind.UnixDomainSocket;
    default:
      return FileKind.Unknown;
  }
}

/** Alias for `print` so `write!(w, ...)` works. */
export function writerWriteFmt(self: Pinned<Writer>, args: string): void {
  self.print(args);
}

export function ioWriterWriteStr(self: Ref<Pinned<Writer>>, s: string): true | null {
  "use inline";
  try {
    self.value.writeAll(bytesOf(s));
    return true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return null;
  }
}

/**
 * Flush any internal buffer to the underlying sink.
 * Unbuffered sinks leave the default no-op.
 */
export function flush<Self>(self: Self): void {
  "use inline";
}

/**
 * Total bytes written to this sink so far.
 *
 * Only implemented for in-memory / counting sinks; the default panics.
 */
export function writtenLen<Self>(self: Self): usize {
  unreachable();
}

/** Write a single byte. */
export function writeByte<Self>(self: Self, byte: u8, writeAll: (countedWriter: Self, buf: Bytes) => void): void {
  "use inline";
  writeAll(self, oneByte(byte));
}

/** Write a single byte. */
export function writeByte_IoWriterCellU8s(self: Ref<Pinned<Writer>>, byte: u8): void {
  self.value.writeAll(oneByte(byte));
}

/** Convenience for UTF-8 string slices. */
export function WriteWriteStr(self: Ref<Pinned<Writer>>, s: string): void {
  self.value.writeAll(bytesOf(s));
}

/** Write `n` copies of `byte`. */
export function splatByteAll2<Self>(self: Self, byte: u8, n: usize, writeAll: (countedWriter: Self, buf: Bytes) => void): void {
  const chunk = repeated(byte, 256);
  let remain: usize = n;
  while (remain > 0) {
    const take = Math.min(remain, 0x100);
    writeAll(self, chunk.subarray(0, take));
    remain -= take;
  }
}

/** Write `n` copies of `byte`. */
export function splatByteAll_IoWriterCellU8s(self: Ref<Pinned<Writer>>, byte: u8, n: usize): void {
  "use inline";
  const chunk = repeated(byte, 256);
  let remain: usize = n;
  while (remain > 0) {
    const take = Math.min(remain, 0x100);
    self.value.writeAll(chunk.subarray(0, take));
    remain -= take;
  }
}

/** Write `n` copies of `byte`. */
export function splatByteAll<Self>(self: Self, byte: u8, n: usize, writeAll: (self: Self, buf: Bytes) => void): void {
  "use inline";
  const chunk = repeated(byte, 256);
  let remain: usize = n;
  while (remain > 0) {
    const take = Math.min(remain, 0x100);
    writeAll(self, chunk.subarray(0, take));
    remain -= take;
  }
}

/** Formatted write. Enables `write!(w, ...)`. */
export function WriteWriteFmt<Self, OfThis extends { writeStr(bridge: Pinned<Bridge<Self>>, s: string): true | null }>(
  self: Self,
  args: string,
  ofThis: OfThis,
): void {
  const bridge: Gc<Ref<Pinned<Bridge<Self>>>> = new Ref<Pinned<Bridge<Self>>>(new Bridge<Self>(self, null));
  const writeStr: true | null = new BridgeAsWrite_2<OfThis, Bridge<Self>>(bridge.value, ofThis).writeStr(args);
  if (writeStr !== null) return;
  throw new ThrownErrorError(bridge.value.err ?? { kind: ErrorTag.FmtError });
}

/** Formatted write. Enables `write!(w, ...)`. */
export function writeFmt_IoWriterCellU8s(self: Gc<Ref<Pinned<Writer>>>, args: string): void {
  const bridge: Gc<Ref<Pinned<BridgeIoWriterCellU8s>>> = new Ref<Pinned<BridgeIoWriterCellU8s>>(new BridgeIoWriterCellU8s(self, null));
  const writeStr: true | null = new BridgeAsWrite_2<typeof OfBridgeIoWriterCellU8sAsWrite_2, BridgeIoWriterCellU8s>(
    bridge.value,
    OfBridgeIoWriterCellU8sAsWrite_2,
  ).writeStr(args);
  if (writeStr !== null) return;
  throw new ThrownErrorError(bridge.value.err ?? { kind: ErrorTag.FmtError });
}

class Bridge<W> implements Value {
  constructor(
    public sink: W,
    public err: CoreError | null,
  ) {}

  writeStr_2(this: Pinned<Bridge<W>>, s: string, writeAll: (boundedArrayAligned: W, buf: Bytes) => void): true | null {
    const result = failureOf(() => writeAll(this.sink, bytesOf(s)), ThrownErrorError);
    if (!(result instanceof ThrownErrorError)) return true;
    this.err = result.error;
    return null;
  }

  writeStr(this: Pinned<Bridge<W>>, s: string, writeAll: (countedWriter: W, buf: Bytes) => void): true | null {
    "use inline";
    const result = failureOf(() => writeAll(this.sink, bytesOf(s)), ThrownErrorError);
    if (!(result instanceof ThrownErrorError)) return true;
    this.err = result.error;
    return null;
  }
}

class BridgeIoWriterCellU8s implements Value {
  constructor(
    readonly sink: Gc<Ref<Pinned<Writer>>>,
    public err: CoreError | null,
  ) {}

  writeStr(this: Pinned<BridgeIoWriterCellU8s>, s: string): true | null {
    "use inline";
    const result = failureOf(() => this.sink.value.writeAll(bytesOf(s)), ThrownErrorError);
    if (!(result instanceof ThrownErrorError)) return true;
    this.err = result.error;
    return null;
  }
}

/** Alias for [`writeFmt`](Write::write_fmt). */
export function print(self: Pinned<Buf>, args: string): void {
  WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(self, args, OfBridgeVecU8AsWrite_2);
}

/** Write an integer in little-endian byte order. */
export function writeIntLe<Self, I>(
  self: Self,
  val: I,
  writeAll: (fixedBufferStream: Self, src: Bytes) => void,
  toLeBytes: (self: I) => Bytes,
): void {
  writeAll(self, toLeBytes(val));
}

export function ioWriteFmt_DynWrite(self: Write, args: string): void {
  self.writeFmt(args);
}

export function vecWriteAll(self: Pinned<Buf>, buf: Bytes): void {
  self.add(buf);
}

function vecWrittenLen(self: Pinned<Buf>): usize {
  return self.length;
}

export function i32ToLeBytes(self: i32): Bytes {
  return bytesOf32(self >>> 0);
}

export function u32ToLeBytes(self: u32): Bytes {
  return bytesOf32(self);
}

export function u64ToLeBytes(self: u64): Bytes {
  return bytesOf64(self);
}

export function u8ToLeBytes(self: u8): Bytes {
  return bytesOf8(self);
}

export function i32FromLeBytes(bytes: Bytes): i32 {
  return load32(bytes, 0) | 0;
}

export function u32FromLeBytes(bytes: Bytes): u32 {
  return load32(bytes, 0);
}

export function u64FromLeBytes(bytes: Bytes): u64 {
  return load64(bytes, 0);
}

export function u8FromLeBytes(bytes: Bytes): u8 {
  return load8(bytes, 0);
}

export class Version implements Value {
  constructor(
    readonly major: u32,
    readonly minor: u32,
    readonly patch: u32,
  ) {}

  /**
   * Parse leading `"MAJOR.MINOR.PATCH"` from a byte slice. Per field:
   * accumulate ASCII digits (wrapping on overflow), stop at the first
   * non-digit, then advance past a single `'.'` to the next field; missing
   * or empty fields default to 0. Tolerates trailing junk (e.g. uname's
   * `"5.10.16-microsoft-standard"` → {5,10,16}). `const fn` so it can
   * populate `static`/`const` initializers.
   */
  static parseDotted(bytes: Bytes): Version {
    let nums: [u32, u32, u32] = [0, 0, 0];
    let idx: usize = 0;
    let i: usize = 0;
    while (idx < 3) {
      const start = i;
      while (i < bytes.length && isAsciiDigit(bytes[i])) {
        nums = with3(nums, idx, ((Math.imul(at3(nums, idx), 10) >>> 0) + ((bytes[i] - ch("0")) & 255)) >>> 0);
        i++;
      }
      if (i === start) break;
      idx++;
      if (i < bytes.length && bytes[i] === ch(".")) i++;
      else break;
    }
    return new Version(nums[0], nums[1], nums[2]);
  }
}

export function newRacyCell<T>(value: T): T {
  return value;
}

export function newRacyCell_U8s8192(value: Bytes): Bytes {
  return kept(value);
}

/**
 * Raw pointer to the contained value. Never produces a reference; callers
 * deref per-access (`unsafe { *X.get() }` / `unsafe { (*X.get()).field }`).
 */
export function racyCellGet<T>(self: T): T | null {
  return self;
}

export type StackCheck = usize;

/**
 * `cached_stack_end` defaults to `0`, so
 * `isSafeToRecurse()` always reports true until `init`/`update`.
 */
export function stackCheckDefault(): StackCheck {
  return 0;
}

/**
 * Stack reserved for the work a frame does before the next check. One
 * `WTF::StringBuilder` growth reallocates through libpas, a ~35 frame
 * path that measures ~160 KB under a sanitizer and a few KB without one.
 */
export const STACK_CHECK_THRESHOLD: usize = 0x20000;

export type Ordinal = i32;

export const ORDINAL_INVALID: Ordinal = -1;

export const ORDINAL_START: Ordinal = 0;

export function ordinalFromZeroBased(int_: i32): Ordinal {
  return int_;
}

export function ordinalFromOneBased(int_: i32): Ordinal {
  return (int_ - 1) | 0;
}

export function ordinalOneBased(self: Ordinal): i32 {
  return (self + 1) | 0;
}

/** Add two ordinal numbers together. Both are converted to zero-based before addition. */
export function ordinalAdd(self: Ordinal, b: Ordinal): Ordinal {
  "use inline";
  return ordinalFromZeroBased((self + b) | 0);
}

/** Add a scalar value to an ordinal number. */
export function ordinalAddScalar(self: Ordinal, inc: i32): Ordinal {
  "use inline";
  return ordinalFromZeroBased((self + inc) | 0);
}

export function ordinalIsValid(self: Ordinal): boolean {
  return self >= 0;
}

export const enum Pollable {
  Ready,
  NotReady,
  Hup,
}

/** Non-blocking poll for readability. POSIX-only. */
export function isReadable(fd: Fd): Pollable {
  const polls: Lasting<Pollfd[]> = [new Pollfd(fd, 1 | 8 | 16, 0)];
  const n = pollOnce(polls, 0);
  const result = n > 0;
  const rc = result && (polls[0].revents & (16 | 8)) !== 0 ? Pollable.Hup : result ? Pollable.Ready : Pollable.NotReady;
  return rc;
}

/** Non-blocking `poll(fd, POLLOUT)`; reports writability. */
export function isWritable(fd: Fd): Pollable {
  const polls: Lasting<Pollfd[]> = [new Pollfd(fd, 4 | 8 | 16, 0)];
  const n = pollOnce(polls, 0);
  const result = n > 0;
  const rc = result && (polls[0].revents & (16 | 8)) !== 0 ? Pollable.Hup : result ? Pollable.Ready : Pollable.NotReady;
  return rc;
}

export function getThreadCount(): u16 {
  if (CELL[0] === null) {
    const turn = beginOnce(addressOfElement(CELL, 0));
    try {
      if (CELL[0] === null) {
        CELL[0] = null;
        const fromEnv = (): u16 | null => {
          const all: Lasting<Bytes[]> = [
            zStrFromSliceWithNul(letters("UV_THREADPOOL_SIZE\u0000")),
            zStrFromSliceWithNul(letters("GOMAXPROCS\u0000")),
          ];
          for (const key of all) {
            // Windows: `getenvZ` is currently a no-op (no narrow C
            // environ to borrow from); honour the override via
            // `std::env::var` so behaviour matches
            // on all platforms. POSIX keeps the borrow path above.
            const v = getenvZ(key);
            if (v !== null) {
              const caught2: u16 | ThrownParseIntError = caught(
                (): u16 => parseInt(trimAscii(v), 10, u16TryFromTryFrom, u16TryFromWide),
                ThrownParseIntError,
              );
              if (!(caught2 instanceof ThrownParseIntError)) {
                if (caught2 >= MIN) return Math.min(caught2, MAX);
              }
            }
          }
          return null;
        };
        // `WTF::numberOfProcessorCores()`: on Linux Bun's fork takes the
        // minimum of _SC_NPROCESSORS_ONLN, the sched_getaffinity mask and
        // the cgroup cpu quota (uv_get_constrained_cpu), so this is the
        // same number as navigator.hardwareConcurrency. `jsc` is above
        // `bun_core` in the crate DAG; the symbol comes from wtf-bindings.cpp.
        const raw = fromEnv() ?? Math.max(WTF__numberOfProcessorCores(), 1) & 0xffff;
        CELL[0] = Math.min(Math.max(raw, MIN), MAX);
      }
    } finally {
      endOnce(turn);
    }
  }
  catchUp();
  return CELL[0]!;
}

const CELL: Lasting<(u16 | null)[]> = only<u16 | null>(newOnce<u16>());

const MAX: u16 = 0x400;

const MIN: u16 = 2;

export function appendInParallel(to: Pinned<BorrowedBuf<u8, Bytes>>, from: Bytes): void {
  const threads = Math.min(Math.min(coreUtilGetThreadCount(), Math.trunc(from.length / MIN_BYTES_PER_THREAD)), 16);
  if (threads < 2) {
    to.appendU8(from);
    return;
  }
  const share = nextMultipleOf(divCeil(from.length, threads), 0x10000);
  const toFrom = to.filled;
  const to2 = toFrom + from.length;
  const count = Math.trunc((to2 - toFrom + share - 1) / share);
  const count2 = Math.trunc((from.length + share - 1) / share);
  const count3 = Math.min(count, count2);
  for (let i = 0; i < count3; i++) {
    const to3 = to.buf.subarray(toFrom + i * share, Math.min(toFrom + i * share + share, to2));
    const from3 = from.subarray(i * share, Math.min(i * share + share, from.length));
    to3.set(from3);
  }
  to.filled += from.length;
}

const MIN_BYTES_PER_THREAD: usize = 16 << 20;

export const NS_PER_US: u64 = 1000n;

export const NS_PER_MS: u64 = 0xf4240n;

export const NS_PER_S: u64 = 0x3b9aca00n;

export const NS_PER_MIN: u64 = 0xdf8475800n; // 60n * NS_PER_S

export const NS_PER_HOUR: u64 = 0x34630b8a000n; // 60n * NS_PER_MIN

export const NS_PER_DAY: u64 = 0x4e94914f0000n; // 24n * NS_PER_HOUR

export const NS_PER_WEEK: u64 = 0x2260ff9290000n; // 7n * NS_PER_DAY

export const MS_PER_S: u64 = 1000n;

export const MS_PER_DAY: u64 = 0x5265c00n;

export const S_PER_DAY: u32 = 86400;

/** Wall-clock milliseconds since the Unix epoch. */
export function milliTimestamp(): i64 {
  "use inline";
  return wrapI64(nanoTimestamp().sdiv(new Wide(0xf4240n, 0n)).low);
}

/** Wall-clock seconds since the Unix epoch. */
export function timestamp(): i64 {
  "use inline";
  return wrapI64(nanoTimestamp().sdiv(new Wide(0x3b9aca00n, 0n)).low);
}

/**
 * `bun.schema.api.StringPointer` — `(offset, length)` span into an external
 * buffer. Canonical definition; re-exported by `bunString`, `bun_http_types`,
 * and `bun_url` (formerly each had a structurally-identical copy). Layout MUST
 * match `extern struct { offset: u32, length: u32 }` — C++ (`WebCore::FetchHeaders`)
 * and on-disk formats (lockfile, npm manifest cache) read it directly.
 */
export class StringPointer implements Value {
  constructor(
    readonly offset: u32,
    readonly length: u32,
  ) {}

  withLength(value: u32): StringPointer {
    "use inline";
    return new StringPointer(this.offset, value);
  }

  withOffset(value: u32): StringPointer {
    "use inline";
    return new StringPointer(value, this.length);
  }

  store(to: Bytes, at: usize): void {
    store32(to, at, (load32(to, at) | this.offset) >>> 0);
    store32(to, at + 4, (load32(to, at + 4) | this.length) >>> 0);
  }

  static default(): StringPointer {
    return new StringPointer(0, 0);
  }
}

export function update(self: Pinned<Wyhash>, bytes: Bytes): void {
  self.write(bytes);
}

/** Feed a value's bytes to a hasher. */
export function writeAnyToHasher_WyhashBool(hasher: Pinned<Wyhash>, thing: boolean): void {
  "use inline";
  update(hasher, listed([bitOf(thing)]));
}

/** Feed a value's bytes to a hasher. */
export function writeAnyToHasher_WyhashF64(hasher: Pinned<Wyhash>, thing: number): void {
  "use inline";
  update(hasher, bytesOf64(bitsOf(thing)));
}

/** Feed a value's bytes to a hasher. */
export function writeAnyToHasher_WyhashI64(hasher: Pinned<Wyhash>, thing: i64): void {
  "use inline";
  update(hasher, bytesOf64(wrapU64(thing)));
}

/** Feed a value's bytes to a hasher. */
export function writeAnyToHasher_WyhashU32(hasher: Pinned<Wyhash>, thing: u32): void {
  update(hasher, bytesOf32(thing));
}

/** Feed a value's bytes to a hasher. */
export function writeAnyToHasher(hasher: Pinned<Wyhash>, thing: u8): void {
  update(hasher, listed([thing]));
}

/** Feed a value's bytes to a hasher. */
export function writeAnyToHasher_WyhashUsize(hasher: Pinned<Wyhash>, thing: usize): void {
  "use inline";
  update(hasher, bytesOf64(u64(thing)));
}

export function genericIndexEq(self: u32, o: u32): boolean {
  return atomEq(self, o);
}

export function genericIndexDefault(): u32 {
  return atomicU32Default();
}

/** Prefer over a raw cast — asserts `int != MAX` (would alias `.none`). */
export function genericIndexInit<I>(int_: I): I {
  return int_;
}

export function genericIndexGet<I>(self: I): I {
  return self;
}

/**
 * `get()` widened to `usize` for slice indexing — covers the common
 * `idx.get() as usize` site shape.
 */
export function genericIndexGetUsize(self: u32): usize {
  return u32ToUsize(genericIndexGet(self));
}

export function genericIndexToOptional(self: u32): u32 {
  return self;
}

export function genericIndexOptionalIsSome(self: u32): boolean {
  return !genericIndexOptionalIsNone(self);
}

function genericIndexOptionalIsNone(self: u32): boolean {
  return atomEq(self, u32NULLVALUE());
}

/**
 * Alias for `unwrap()` matching the local-newtype API that pre-existed in
 * `outputFile::IndexOptional`.
 */
export function genericIndexOptionalGet(self: u32): u32 | null {
  return genericIndexOptionalUnwrap(self);
}

export function genericIndexOptionalUnwrap(self: u32): u32 | null {
  "use inline";
  if (atomEq(self, u32NULLVALUE())) return null;
  return self;
}

const NULL_VALUE: u32 = 0xffffffff;

const U32_MIN_I128: Wide = new Wide(0n, 0n);

const U64_MIN_I128: Wide = new Wide(0n, 0n);

const U32_MAX_I128: Wide = new Wide(0xffffffffn, 0n);

const U64_MAX_I128: Wide = new Wide(0xffffffffffffffffn, 0n);

const ZERO: u64 = 0n;

export function i16FromNeSlice(b: Bytes): i16 {
  "use inline";
  const a = zeros(2);
  a.set(b.subarray(0, 2));
  return (load16(a, 0) << 16) >> 16;
}

export function i32FromNeSlice(b: Bytes): i32 {
  "use inline";
  const a = zeros(4);
  a.set(b.subarray(0, 4));
  return load32(a, 0) | 0;
}

export function i64FromNeSlice(b: Bytes): i64 {
  "use inline";
  const a = zeros(8);
  a.set(b.subarray(0, 8));
  return wrapI64(load64(a, 0));
}

export function u16FromNeSlice(b: Bytes): u16 {
  "use inline";
  const a = zeros(2);
  a.set(b.subarray(0, 2));
  return load16(a, 0);
}

export function u32FromNeSlice(b: Bytes): u32 {
  "use inline";
  const a = zeros(4);
  a.set(b.subarray(0, 4));
  return load32(a, 0);
}

export function u64FromNeSlice(b: Bytes): u64 {
  "use inline";
  const a = zeros(8);
  a.set(b.subarray(0, 8));
  return load64(a, 0);
}

export function u8FromNeSlice(b: Bytes): u8 {
  "use inline";
  const a = zeros(1);
  a.set(b.subarray(0, 1));
  return load8(a, 0);
}

/** xoshiro256++ pseudo-random number generator. */
export type DefaultPrng = [u64, u64, u64, u64];

/** Seed via splitmix64. */
export function defaultPrngInit(seed: u64): DefaultPrng {
  let sm = seed;
  let s: [u64, u64, u64, u64] = [0n, 0n, 0n, 0n];
  for (let i = 0; i < 4; i++) {
    sm = wrapU64(sm + 0x9e3779b97f4a7c15n);
    let z = sm;
    z = wrapU64((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = wrapU64((z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    s = with4(s, i, z ^ (z >> 31n));
  }
  return s;
}

export function defaultPrngNextU64(self: Ref<DefaultPrng>): u64 {
  const r = wrapU64(rotateLeftU64(wrapU64(self.value[0] + self.value[3]), 23) + self.value[0]);
  const t = wrapU64(self.value[1] << 17n);
  self.value = [self.value[0], self.value[1], self.value[2] ^ self.value[0], self.value[3]];
  self.value = [self.value[0], self.value[1], self.value[2], self.value[3] ^ self.value[1]];
  self.value = [self.value[0], self.value[1] ^ self.value[2], self.value[2], self.value[3]];
  self.value = [self.value[0] ^ self.value[3], self.value[1], self.value[2], self.value[3]];
  self.value = [self.value[0], self.value[1], self.value[2] ^ t, self.value[3]];
  self.value = [self.value[0], self.value[1], self.value[2], rotateLeftU64(self.value[3], 45)];
  return r;
}

/**
 * Max encoded length for `source.len()` input bytes (standard alphabet,
 * padded). Port of `bun.base64.encodeLen`.
 */
export function encodeLen(source: Bytes): usize {
  "use inline";
  // simdutf::base64_length_from_binary(len, default)
  return standardEncoderCalcSize(source.length);
}

/** `bun.base64.encode` — standard alphabet, padded. Returns bytes written. */
export function encode(dest: Bytes, source: Bytes): usize {
  "use inline";
  const dest2 = pinned(new BorrowedBuf<u8, Bytes>(dest, 0));
  simdutfEncode(source, dest2, false);
  return dest2.filled;
}

/** Encoded output size for a standard-base64 input of `sourceLen` bytes. */
export function standardEncoderCalcSize(sourceLen: usize): usize {
  return divCeil(sourceLen, 3) * 4;
}

/** Standard-base64 encode, returning the written sub-slice of `dest`. */
export function standardEncode(dest: Bytes, source: Bytes): Bytes {
  "use inline";
  const n = encode(dest, source);
  return dest.subarray(0, n);
}

export function sensitiveCStringAsCstr(self: Bytes): Bytes {
  return untilNul(self);
}

/** Null, or from a `&'static`. */
const ARGV: Lasting<(Gc<Ref<Lasting<Bytes[]>>> | null)[]> = only<Gc<Ref<Lasting<Bytes[]>>> | null>(null);

function argvViewInit(): Lasting<Bytes[]> {
  "use cold";
  makeOnce(INITIAL, 0, () => {
    const view = mappedList<Bytes, Bytes>(argvStorage(), item => zBoxAsZstr(item));
    // Splice BUN_OPTIONS tokens after argv[0].
    const opts = BUN_OPTIONS.get();
    if (opts !== null) {
      const originalLen = view.length;
      appendOptionsEnv(opts, view, OfBytes2);
      setBunOptionsArgc(view.length - originalLen);
    }
    return view.all();
  });
  catchUp();
  const initial = INITIAL[0]!;
  const old = Relaxed.compareExchange(ARGV, 0, null, boxed(initial));
  return initial;
}

const INITIAL: Lasting<(Lasting<Bytes[]> | null)[]> = only<Lasting<Bytes[]> | null>(newOnce<Lasting<Bytes[]>>());

function argvView(): Lasting<Bytes[]> {
  "use inline";
  const view = Ordered.load(ARGV, 0);
  return view !== null ? view.value : argvViewInit();
}

export function argvLen(self: Lasting<Bytes[]>): usize {
  return self.length;
}

export function argvGet(self: Lasting<Bytes[]>, i: usize): Bytes | null {
  return i < self.length ? self[i] : null;
}

export function argvIter(self: Lasting<Bytes[]>): Pinned<ArgvIter> {
  return new ArgvIter(self, 0);
}

/**
 * Owned `Vec` copy of the view — used by call sites that need to append
 * (e.g. `--compile` exec-argv splicing) before leaking + `setArgv`.
 */
export function argvToVec(self: Lasting<Bytes[]>): Vec<Bytes> {
  return vecOf<Bytes>(self.slice());
}

export function argvIntoIter(self: Lasting<Bytes[]>): Pinned<ArgvIter> {
  return argvIter(self);
}

export class ArgvIter implements Value {
  constructor(
    public inner: Lasting<Bytes[]>,
    public i: usize,
  ) {}

  next(this: Pinned<ArgvIter>): Bytes | null {
    "use inline";
    const at = this.i;
    if (at >= this.inner.length) return null;
    const z = this.inner[at];
    this.i++;
    return z;
  }
}

/** `bun.argv` accessor. */
export function argv(): Lasting<Bytes[]> {
  return argvView();
}

/**
 * Number of arguments injected into `argv` by the `BUN_OPTIONS` environment
 * variable. Set once during single-threaded startup (`init_argv`).
 */
const BUN_OPTIONS_ARGC: Lasting<usize[]> = only<usize>(0);

/**
 * Read accessor for the injected-arg count.
 *
 * Forces the lazy `argvView()` init before reading: `argv()` is lazy, so a caller that reads
 * `bunOptionsArgc()` *before* `argv()` (e.g. the standalone-executable
 * path in `Command.start`) would otherwise see 0 and miscount the
 * BUN_OPTIONS-injected args when computing the passthrough offset.
 */
export function bunOptionsArgc(): usize {
  "use inline";
  argvView();
  return BUN_OPTIONS_ARGC[0];
}

/** Write accessor (single-threaded startup). */
function setBunOptionsArgc(n: usize): void {
  BUN_OPTIONS_ARGC[0] = n;
}

export function fromSlice(s: Bytes): Bytes {
  const v = pinned(new Buf(s.length + 1));
  v.add(s);
  v.push(0);
  const z = v.bytes();
  return zStrFromSliceWithNul(z);
}

export function fromBuf(buf: Pinned<Buf>): Bytes {
  buf.push(0);
  const z = buf.bytes();
  return zStrFromSliceWithNul(z);
}

export function isBootstrapFlag(argument: Bytes): boolean {
  return IS_BOOTSTRAP_FLAG_TABLE.some(x => startsWith(argument, x));
}

/** The bootstrap flag that native code carries out where `internal/process/pre_execution` cannot be loaded. */
export function isStackTraceLimitFlag(argument: Bytes): boolean {
  return startsWithText(argument, "--stack-trace-limit");
}

/**
 * Parse a `BUN_OPTIONS`-style string
 * (`--flag=value --flag2 "quoted value" bare`) and insert each token into
 * `args` starting at index 1 (callers prepend a placeholder at [0]).
 */
export function appendOptionsEnv<A, AClass extends { fromSlice(bytes: Bytes): A; fromBuf(bytes: Pinned<Buf>): A }>(
  env: Bytes,
  args: Pinned<Vec<A>>,
  classOfA: AClass,
): void {
  let i: usize = 0;
  let offsetInArgs: usize = 1;
  while (i < env.length) {
    // skip whitespace
    while (i < env.length && isAsciiBlank(env[i])) i++;
    if (i >= env.length) break;
    // Handle all command-line arguments with quotes preserved
    let j: usize = i;
    // Check if this is an option (starts with --)
    const isOption = j + 2 <= env.length && env[j] === ch("-") && env[j + 1] === ch("-");
    if (isOption) {
      // Find the end of the option flag (--flag)
      while (j < env.length && !isAsciiBlank(env[j]) && env[j] !== ch("=")) j++;
      const endOfFlag = j;
      let foundEquals: boolean = false;
      // Check for equals sign
      if (j < env.length && env[j] === ch("=")) {
        foundEquals = true;
        // Move past the equals sign
        // Move past the space
        j++;
      } else if (j < env.length && isAsciiBlank(env[j])) {
        j++;
        while (j < env.length && isAsciiBlank(env[j])) j++;
      }
      // Handle quoted values
      if (j < env.length && (env[j] === ch("'") || env[j] === ch('"'))) {
        const quoteChar = env[j];
        // Move past opening quote
        j++;
        while (j < env.length && env[j] !== quoteChar) j++;
        if (j < env.length) {
          // Move past closing quote
          j++;
        }
      } else if (foundEquals) {
        // If we had --flag=value (no quotes), find next whitespace
        while (j < env.length && !isAsciiBlank(env[j])) j++;
      } else {
        // No value found after flag (e.g., `--flag1 --flag2`).
        j = endOfFlag;
      }
      // Copy the entire argument including quotes
      args.insert(offsetInArgs, classOfA.fromSlice(env.subarray(i, j)));
      offsetInArgs++;
      i = j;
      continue;
    }
    // Non-option arguments or standalone values
    const buf = pinned(new Buf());
    let inSingle: boolean = false;
    let inDouble: boolean = false;
    let escape: boolean = false;
    while (i < env.length) {
      const ch_ = env[i];
      if (escape) {
        buf.push(ch_);
        escape = false;
        i++;
        continue;
      }
      if (ch_ === ch("\\")) {
        escape = true;
        i++;
        continue;
      }
      if (inSingle) {
        if (ch_ === ch("'")) inSingle = false;
        else buf.push(ch_);
        i++;
        continue;
      }
      if (inDouble) {
        if (ch_ === ch('"')) inDouble = false;
        else buf.push(ch_);
        i++;
        continue;
      }
      if (ch_ === ch("'")) {
        inSingle = true;
      } else if (ch_ === ch('"')) {
        inDouble = true;
      } else {
        if (isAsciiBlank(ch_)) break;
        buf.push(ch_);
      }
      i++;
    }
    args.insert(offsetInArgs, classOfA.fromBuf(buf));
    offsetInArgs++;
  }
}

/** Swap the global argv view. */
export function setArgv(view: Lasting<Bytes[]>): void {
  Relaxed.store(ARGV, 0, boxed(view));
}

/** Writes the current working directory into `buf` and returns it. */
export function getcwd(buf: Bytes): Bytes {
  const p = libcUnixGetcwd(buf, 0x1000);
  if (p === null) {
    if (errno() === 2) throw new ThrownErrorError({ kind: ErrorTag.CurrentWorkingDirectoryUnlinked });
    throw new ThrownErrorError({ kind: ErrorTag.Unexpected });
  }
  // Windows: wrap
  // `kernel32.GetCurrentDirectoryW` and transcode WTF-16 → WTF-8.
  // WTF-16 → WTF-8 into the caller's `PathBuffer`. Surrogate pairs are
  // combined; unpaired surrogates are encoded as 3-byte WTF-8.
  return zStrFromCPtr(p);
}

/**
 * Tier-0 POSIX `which`. Resolves `bin` against `cwd` and each `PATH` entry
 * for an executable named `bin`; returns the NUL-terminated match written
 * into `buf`. POSIX semantics; Windows `PATHEXT` handling stays in
 * `bun_which` (tier-2).
 */
export function which(buf: Bytes, path: Bytes, cwd: Bytes, bin: Bytes): Bytes | null {
  if (bin.length === 0) return null;
  // If `bin` contains a separator, resolve relative to cwd only.
  const hasSep = containsChar(bin, ch("/"));
  // Absolute `bin` → probe it directly without joining `cwd`.
  if (startsWithText(bin, "/")) return whichCheck(buf, NOTHING, bin);
  if (hasSep) {
    // Relative with separator → resolve against cwd only; trim
    // trailing '/' from cwd and strip a leading "./" from bin.
    let c = cwd;
    for (;;) {
      if (!(c.length >= 1 && c[c.length - 1] === ch("/"))) break;
      const rest = c.subarray(0, c.length - 1);
      c = rest;
    }
    const bin2 = stripPrefix(bin, "./") ?? bin;
    return whichCheck(buf, c, bin2);
  }
  // Bare names go straight to PATH — do NOT consult cwd.
  const iterator = split(path, letters(":"));
  for (let dir = iterator.iteratorNext(); dir !== null; dir = iterator.iteratorNext()) {
    if (dir.length === 0) continue;
    const found = whichCheck(buf, dir, bin);
    if (found !== null) return found;
  }
  return null;
}

function whichCheck(buf: Bytes, dir: Bytes, bin: Bytes): Bytes | null {
  let n: usize = 0;
  if (dir.length !== 0) {
    if (dir.length + 1 + bin.length + 1 > 0x1000) return null;
    buf.set(dir);
    n = dir.length;
    if (buf[n - 1] !== ch("/")) {
      buf[n] = ch("/");
      n++;
    }
  }
  if (n + bin.length + 1 > 0x1000) return null;
  buf.set(bin, n);
  n += bin.length;
  const path = zStrNulTerminate(buf, n);
  return access(path, 1) === 0 ? path : null;
}

const AUTO_RELOAD_ON_CRASH: Lasting<boolean[]> = only<boolean>(false);

const RELOAD_IN_PROGRESS: Lasting<boolean[]> = only<boolean>(false);

export function autoReloadOnCrash(): boolean {
  return AUTO_RELOAD_ON_CRASH[0];
}

export function setAutoReloadOnCrash(v: boolean): void {
  AUTO_RELOAD_ON_CRASH[0] = v;
}

export function isProcessReloadInProgressOnAnotherThread(): boolean {
  "use inline";
  if (!RELOAD_IN_PROGRESS[0]) return false;
  const localkey = RELOAD_IN_PROGRESS_ON_CURRENT_THREAD();
  return !localkey.value;
}

/** Not `pthread_exit`: it frees a stack that other threads may borrow from, and runs TLS destructors while the reload prepares `execve`. */
function parkUntilReloaded(): never {
  for (;;) sleep(saturatingMulU64(3600n, 0x3b9aca00n));
}

/** Port of `bun.maybeHandlePanicDuringProcessReload`. */
export function maybeHandlePanicDuringProcessReload(): void {
  "use noinline";
  if (isProcessReloadInProgressOnAnotherThread()) {
    coreOutputFlush();
    parkUntilReloaded();
  }
}

export const RESTART_ARGUMENTS: Lasting<(Pinned<Vec<Bytes>> | null)[]> = only<Pinned<Vec<Bytes>> | null>(newOnce<Pinned<Vec<Bytes>>>());

/** `reloadProcess` starts the process with the arguments it was started with, except those that `replace` gives another text for. */
export function replaceRestartArguments(replace: (a: Bytes) => Bytes | null): void {
  makeOnce(RESTART_ARGUMENTS, 0, () => {
    const all = argvStorage();
    const vec = pinned(new Vec<Bytes>());
    vec.reserve(all.length);
    for (const item of all) {
      const argument = zBoxAsBytes(item);
      vec.push(zBoxFromBytes(replace(argument) ?? argument));
    }
    return vec;
  });
}

/**
 * Minimal "spawn argv, inherit stdio, wait" used by crash_handler's
 * symbolizer. Port of the subset of `bun.spawnSync` needed at tier-0.
 * Full `bun.spawnSync` (with buffered stdio, env, cwd) is in bun_spawn.
 */
export type SpawnStatus = i32;

export function spawnStatusIsOk(self: SpawnStatus): boolean {
  return self === 0;
}

/** Matches `kind`. */
export const enum FileActionType {
  None,
  Close,
  Dup2,
  Open,
}

/**
 * Matches `bun_spawn_request_file_action_t`.
 *
 * ABI: this struct crosses FFI to `posix_spawn_bun` via `*const Action`
 * (see `ActionsList`) and must match
 * bun-spawn.cpp's C struct exactly. `path` on the
 * C side is an 8-byte thin nullable pointer — so it MUST be
 * `*const c_char` here, not `Option<CString>` (which is a 16-byte fat
 * pointer and would shift `fds`/`flags`/`mode`).
 */
export class Action implements Value {
  constructor(
    readonly kind: FileActionType,
    readonly path: Bytes | null,
    readonly fds: [i32, i32],
    readonly flags: i32,
    readonly mode: i32,
  ) {}
}

/**
 * Stdin disposition for `spawnSyncInherit` / `spawnSyncInheritNoStdin`.
 * The `Ignore` case wires fd 0 to `/dev/null` (`NUL` on Windows) so the
 * child never blocks on a TTY read.
 */
export const enum StdinBehavior {
  Inherit,
  Ignore,
}

/**
 * Spawn argv, inherit stdout/stderr, **ignore stdin** (fd 0 ← /dev/null),
 * wait.
 */
export function spawnSyncInheritNoStdin(argv: Lasting<Bytes[]>): SpawnStatus {
  return spawnSyncInheritImpl(argv, StdinBehavior.Ignore);
}

export function spawnSyncInherit(argv: Lasting<Bytes[]>): SpawnStatus {
  return spawnSyncInheritImpl(argv, StdinBehavior.Inherit);
}

export class Timespec implements Value {
  constructor(
    readonly sec: i64,
    readonly nsec: i64,
  ) {}

  withSec(value: i64): Timespec {
    "use inline";
    return new Timespec(value, this.nsec);
  }

  withNsec(value: i64): Timespec {
    "use inline";
    return new Timespec(this.sec, value);
  }

  equals(timespec: Timespec): boolean {
    return this.sec === timespec.sec && this.nsec === timespec.nsec;
  }

  eql(other: Timespec): boolean {
    return this.equals(other);
  }

  /** `self - other`. Mimics C wrapping behaviour. */
  duration(other: Timespec): Timespec {
    let sec = wrapI64(this.sec - other.sec);
    let nsec = wrapI64(this.nsec - other.nsec);
    if (nsec < 0n) {
      sec = wrapI64(sec - 1n);
      nsec = wrapI64(nsec + TIMESPEC_NS_PER_S);
    }
    return new Timespec(sec, nsec);
  }

  order(other: Timespec): int {
    "use inline";
    const o = orderOf(this.sec, other.sec);
    if (o === 0) return orderOf(this.nsec, other.nsec);
    return o;
  }

  /** Nanoseconds (saturating at `u64::MAX`). */
  ns(): u64 {
    "use inline";
    if (this.sec <= 0n) return wrapU64(maxI64(this.nsec, 0n));
    const sNs = saturatingMulU64(wrapU64(this.sec), wrapU64(TIMESPEC_NS_PER_S));
    // Saturates at i64::MAX (not u64::MAX) on overflow.
    return checkedAddU64(sNs, wrapU64(maxI64(this.nsec, 0n))) ?? 0x7fffffffffffffffn;
  }

  /** Milliseconds (signed, wrapping). */
  ms(): i64 {
    "use inline";
    return wrapI64(wrapI64(this.sec * 1000n) + divEuclidI64(this.nsec, TIMESPEC_NS_PER_MS));
  }

  greater(other: Timespec): boolean {
    "use inline";
    return this.order(other) > 0;
  }

  addMs(interval: i64): Timespec {
    const secInc: i64 = interval / 1000n;
    const nsecInc = wrapI64((interval % 1000n) * TIMESPEC_NS_PER_MS);
    let t: Timespec = this;
    t = t.withSec(wrapI64(t.sec + secInc));
    t = t.withNsec(wrapI64(t.nsec + nsecInc));
    if (t.nsec >= TIMESPEC_NS_PER_S) {
      t = t.withSec(wrapI64(t.sec + 1n));
      t = t.withNsec(wrapI64(t.nsec - TIMESPEC_NS_PER_S));
    }
    return t;
  }

  /** `bun.timespec.orderIgnoreEpoch` — EPOCH = "no timeout", treated as +∞. */
  static orderIgnoreEpoch(a: Timespec, b: Timespec): int {
    if (a.equals(b)) return 0;
    if (a.equals(TIMESPEC_EPOCH)) return 1;
    if (b.equals(TIMESPEC_EPOCH)) return -1;
    return a.order(b);
  }

  /** `bun.timespec.minIgnoreEpoch`. */
  minIgnoreEpoch(b: Timespec): Timespec {
    "use inline";
    if (Timespec.orderIgnoreEpoch(this, b) < 0) return this;
    return b;
  }

  /**
   * Construct from a signed nanosecond count. Euclidean division keeps
   * `nsec ∈ [0, 1e9)` for negative inputs so `ns()`/`order()` round-trip.
   */
  static fromNs(ns: i64): Timespec {
    return new Timespec(divEuclidI64(ns, TIMESPEC_NS_PER_S), remEuclidI64(ns, TIMESPEC_NS_PER_S));
  }

  /**
   * Monotonic clock (`CLOCK_MONOTONIC` / QPC). Boot-relative on every
   * platform; never compare against wall-clock epoch. Fake-timers override
   * via `mock_time::set` / `mock_time::clear`.
   */
  static now(mode: TimespecMockMode): Timespec {
    "use inline";
    if (mode === TimespecMockMode.AllowMockedTime) {
      const ns = mockTimeGet();
      if (ns !== null) return Timespec.fromNs(ns);
    }
    return nowReal();
  }

  /** Convenience for `now(AllowMockedTime)` (downstream short-name). */
  static nowAllowMockedTime(): Timespec {
    "use inline";
    return Timespec.now(TimespecMockMode.AllowMockedTime);
  }

  sinceNow(mode: TimespecMockMode): u64 {
    "use inline";
    return Timespec.now(mode).duration(this).ns();
  }

  static msFromNow(mode: TimespecMockMode, interval: i64): Timespec {
    "use inline";
    return Timespec.now(mode).addMs(interval);
  }
}

export const TIMESPEC_EPOCH: Timespec = new Timespec(0n, 0n);

const TIMESPEC_NS_PER_S: i64 = 0x3b9aca00n; // NS_PER_S

const TIMESPEC_NS_PER_MS: i64 = 0xf4240n; // NS_PER_MS

export const enum TimespecMockMode {
  AllowMockedTime,
  ForceRealTime,
}

/** Current mocked time, or `null` if not mocked. */
function mockTimeGet(): i64 | null {
  "use inline";
  const localkey = MOCKED_TIME_NS();
  return localkey.value;
}

type F16 = u16;

/** Widen to `f64` (exact). */
function f16ToF64(self: F16): number {
  const sign = (self >> 15) & 1;
  const exp = (self >> 10) & 31;
  const frac = self & 0x3ff;
  const signf: number = sign !== 0 ? -1 : 1;
  if (exp === 0) {
    if (frac === 0) return signf * 0;
    // subnormal: 2^-14 * (frac / 1024)
    return signf * frac * numberPowi(+2, -24);
  }
  if (exp === 31) {
    if (frac === 0) return signf * floatOf(0x7ff0000000000000n);
    return floatOf(0x7ff8000000000000n);
  }
  return signf * (1 + frac / 1024) * numberPowi(+2, exp - 15);
}

export function f16Fmt(self: F16, f: Formatter): true | null {
  "use inline";
  f.pad(shownFloat64(f16ToF64(self), f.precision));
  return true;
}

export class OfBridgeBoundedArrayAlignedU81024AsWrite_2 {
  static writeStr(bridge: Pinned<Bridge<Pinned<BoundedArrayAligned<u8, 1024, Buf>>>>, s: string): true | null {
    "use inline";
    return bridge.writeStr_2(s, boundedArrayAlignedWriteAll);
  }
}

export class OfBridgeCountedWriterVecU8AsWrite_2 {
  static writeStr(bridge: Pinned<Bridge<Pinned<CountedWriter>>>, s: string): true | null {
    "use inline";
    return bridge.writeStr(s, ownWriteAll);
  }
}

export class OfBridgeExpectedTextAsWrite_2 {
  static writeStr(bridge: Pinned<Bridge<Pinned<ExpectedText>>>, s: string): true | null {
    "use inline";
    return bridge.writeStr_2(s, ownWriteAll);
  }
}

class OfBridgeIoWriterCellU8sAsWrite_2 {
  static writeStr(bridge: Pinned<BridgeIoWriterCellU8s>, s: string): true | null {
    "use inline";
    return bridge.writeStr(s);
  }
}

export class OfBridgeMutableStringAsWrite_2 {
  static writeStr(bridge: Pinned<Bridge<Pinned<MutableString>>>, s: string): true | null {
    "use inline";
    return bridge.writeStr(s, ownWriteAllBytes);
  }
}

export class OfBridgeStderrWriterAsWrite_2 {
  static writeStr(bridge: Pinned<Bridge<Pinned<StderrWriter>>>, s: string): true | null {
    "use inline";
    return bridge.writeStr(s, ownWriteAll);
  }
}

export class OfBridgeVecU8AsWrite_2 {
  static writeStr(bridge: Pinned<Bridge<Pinned<Buf>>>, s: string): true | null {
    "use inline";
    return bridge.writeStr(s, vecWriteAll);
  }
}
