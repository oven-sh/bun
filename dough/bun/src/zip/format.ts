"use on demand";
import { Buf, bytesOf16, bytesOf32, bytesOf64, stripPrefixBytes, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesOf, kept } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { load8 } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { int, load16, load32, load64, u64 } from "dough";
import { ProblemKind, ThrownErrorProblem } from "./error.ts";
import { append } from "./index.ts";

export const STORE: u16 = 0;
export const METHOD_DEFLATE: u16 = 8;
export const DEFLATE64: u16 = 9;
export const METHOD_ZSTD: u16 = 93;

/** What APPNOTE.TXT 6.3.7 assigned to it. */
export const ZSTD_DEPRECATED: u16 = 20;

/** The method is in an extra field. */
export const AES: u16 = 99;

export const ENCRYPTED: u16 = 1 << 0;
export const DESCRIPTOR: u16 = 1 << 3;
export const PATCH_DATA: u16 = 1 << 5;
const STRONG_ENCRYPTION: u16 = 1 << 6;
export const UTF8: u16 = 1 << 11;
const MASKED_LOCAL_HEADER: u16 = 1 << 13;
export const ANY_ENCRYPTION: u16 = ENCRYPTED | STRONG_ENCRYPTION | MASKED_LOCAL_HEADER;
export const UNIX: u8 = 3;
export const OS_X: u8 = 19;
export const VERSION_DEFLATE: u16 = 20;
export const ZIP64: u16 = 45;
export const VERSION_ZSTD: u16 = 63;

/** 4.4.15: the low byte has the attributes of MS-DOS. */
export const DOS_READ_ONLY: u32 = 1;

export const DOS_VOLUME_LABEL: u32 = 8;
export const DOS_DIRECTORY: u32 = 16;

/** In a field whose value is in a Zip64 record. */
export const SEE_ZIP64_16: u16 = 0xffff;

export const SEE_ZIP64_32: u32 = 0xffffffff;

/** Where writers that do not know Zip64 go on counting at 0. */
export const WRAP: u64 = 0x100000000n; // 1n << 32

/** DEFLATE makes 2 bytes of nothing, or 5 in a stored block. */
export const EMPTY_STREAM_LEN: u64 = 5n;

/** 4.3.13: it can end the central directory. The length of the rest follows, in 16 bits. */
export const DIGITAL_SIGNATURE: Bytes = bytesOf("PK\u0005\u0005");

/** A value that scripts get as a number. */
export function safeInteger(value: u64): u64 {
  "use inline";
  if (value <= 0x1fffffffffffffn) return value;
  throw new ThrownErrorProblem({ kind: ProblemKind.UnsafeInteger });
}

/** What a field of 32 bits has for `value`. */
export function narrow(value: u64): u32 {
  "use inline";
  return value <= 0xffffffffn ? int(value) : SEE_ZIP64_32;
}

export function needsZip64(value: u64): boolean {
  return narrow(value) === SEE_ZIP64_32;
}

export function u16Take(bytes: Ref<Bytes>): u16 | null {
  "use inline";
  if (bytes.value.length < 2) return null;
  const field = bytes.value.subarray(0, 2);
  const rest = bytes.value.subarray(2);
  bytes.value = rest;
  return load16(field, 0);
}

export function u32Take(bytes: Ref<Bytes>): u32 | null {
  "use inline";
  if (bytes.value.length < 4) return null;
  const field = bytes.value.subarray(0, 4);
  const rest = bytes.value.subarray(4);
  bytes.value = rest;
  return load32(field, 0);
}

export function u64Take(bytes: Ref<Bytes>): u64 | null {
  "use inline";
  if (bytes.value.length < 8) return null;
  const field = bytes.value.subarray(0, 8);
  const rest = bytes.value.subarray(8);
  bytes.value = rest;
  return load64(field, 0);
}

export function u8Take(bytes: Ref<Bytes>): u8 | null {
  "use inline";
  if (bytes.value.length < 1) return null;
  const field = bytes.value.subarray(0, 1);
  const rest = bytes.value.subarray(1);
  bytes.value = rest;
  return load8(field, 0);
}

/** Returns what is behind it. With `out` an array, all that is left of it is a store. */
function put<LEN extends Exact<number>>(out: Bytes, field: Bytes, len: LEN): Bytes {
  "use inline";
  const place = out.subarray(0, len);
  const rest = out.subarray(len);
  place.set(field);
  return rest;
}

/** 4.3.12 */
export class CentralRecord implements Value {
  constructor(
    public madeBy: u16,
    readonly versionNeeded: u16,
    readonly flags: u16,
    readonly method: u16,
    readonly time: u16,
    readonly date: u16,
    readonly crc32: u32,
    readonly compressedSize: u32,
    readonly size: u32,
    readonly nameLen: u16,
    readonly extraLen: u16,
    readonly commentLen: u16,
    readonly disk: u16,
    readonly internalAttributes: u16,
    readonly externalAttributes: u32,
    readonly localOffset: u32,
  ) {}

  equals(this: Pinned<CentralRecord>, centralRecord: Pinned<CentralRecord>): boolean {
    return (
      this.madeBy === centralRecord.madeBy &&
      this.versionNeeded === centralRecord.versionNeeded &&
      this.flags === centralRecord.flags &&
      this.method === centralRecord.method &&
      this.time === centralRecord.time &&
      this.date === centralRecord.date &&
      this.crc32 === centralRecord.crc32 &&
      this.compressedSize === centralRecord.compressedSize &&
      this.size === centralRecord.size &&
      this.nameLen === centralRecord.nameLen &&
      this.extraLen === centralRecord.extraLen &&
      this.commentLen === centralRecord.commentLen &&
      this.disk === centralRecord.disk &&
      this.internalAttributes === centralRecord.internalAttributes &&
      this.externalAttributes === centralRecord.externalAttributes &&
      this.localOffset === centralRecord.localOffset
    );
  }

  write(this: Pinned<CentralRecord>, out: Pinned<Buf>): void {
    const bytes = zeros(46);
    const rest = put(bytes, kept(CENTRAL_RECORD_SIGNATURE), 4);
    const rest2 = put(rest, bytesOf16(this.madeBy), 2);
    const rest3 = put(rest2, bytesOf16(this.versionNeeded), 2);
    const rest4 = put(rest3, bytesOf16(this.flags), 2);
    const rest5 = put(rest4, bytesOf16(this.method), 2);
    const rest6 = put(rest5, bytesOf16(this.time), 2);
    const rest7 = put(rest6, bytesOf16(this.date), 2);
    const rest8 = put(rest7, bytesOf32(this.crc32), 4);
    const rest9 = put(rest8, bytesOf32(this.compressedSize), 4);
    const rest10 = put(rest9, bytesOf32(this.size), 4);
    const rest11 = put(rest10, bytesOf16(this.nameLen), 2);
    const rest12 = put(rest11, bytesOf16(this.extraLen), 2);
    const rest13 = put(rest12, bytesOf16(this.commentLen), 2);
    const rest14 = put(rest13, bytesOf16(this.disk), 2);
    const rest15 = put(rest14, bytesOf16(this.internalAttributes), 2);
    const rest16 = put(rest15, bytesOf32(this.externalAttributes), 4);
    put(rest16, bytesOf32(this.localOffset), 4);
    append(out, bytes);
  }

  static take(bytes: Ref<Bytes>): Pinned<CentralRecord> | null {
    const prefixBytes = stripPrefixBytes(bytes.value, CENTRAL_RECORD_SIGNATURE);
    if (prefixBytes === null) return null;
    let rest = prefixBytes;
    const ref = new Ref<Bytes>(rest);
    const madeBy = u16Take(ref);
    rest = ref.value;
    if (madeBy === null) return null;
    const ref2 = new Ref<Bytes>(rest);
    const versionNeeded = u16Take(ref2);
    rest = ref2.value;
    if (versionNeeded === null) return null;
    const ref3 = new Ref<Bytes>(rest);
    const flags = u16Take(ref3);
    rest = ref3.value;
    if (flags === null) return null;
    const ref4 = new Ref<Bytes>(rest);
    const method = u16Take(ref4);
    rest = ref4.value;
    if (method === null) return null;
    const ref5 = new Ref<Bytes>(rest);
    const time = u16Take(ref5);
    rest = ref5.value;
    if (time === null) return null;
    const ref6 = new Ref<Bytes>(rest);
    const date = u16Take(ref6);
    rest = ref6.value;
    if (date === null) return null;
    const ref7 = new Ref<Bytes>(rest);
    const crc32 = u32Take(ref7);
    rest = ref7.value;
    if (crc32 === null) return null;
    const ref8 = new Ref<Bytes>(rest);
    const compressedSize = u32Take(ref8);
    rest = ref8.value;
    if (compressedSize === null) return null;
    const ref9 = new Ref<Bytes>(rest);
    const size = u32Take(ref9);
    rest = ref9.value;
    if (size === null) return null;
    const ref10 = new Ref<Bytes>(rest);
    const nameLen = u16Take(ref10);
    rest = ref10.value;
    if (nameLen === null) return null;
    const ref11 = new Ref<Bytes>(rest);
    const extraLen = u16Take(ref11);
    rest = ref11.value;
    if (extraLen === null) return null;
    const ref12 = new Ref<Bytes>(rest);
    const commentLen = u16Take(ref12);
    rest = ref12.value;
    if (commentLen === null) return null;
    const ref13 = new Ref<Bytes>(rest);
    const disk = u16Take(ref13);
    rest = ref13.value;
    if (disk === null) return null;
    const ref14 = new Ref<Bytes>(rest);
    const internalAttributes = u16Take(ref14);
    rest = ref14.value;
    if (internalAttributes === null) return null;
    const ref15 = new Ref<Bytes>(rest);
    const externalAttributes = u32Take(ref15);
    rest = ref15.value;
    if (externalAttributes === null) return null;
    const ref16 = new Ref<Bytes>(rest);
    const localOffset = u32Take(ref16);
    rest = ref16.value;
    if (localOffset === null) return null;
    const record = pinned(
      new CentralRecord(
        madeBy,
        versionNeeded,
        flags,
        method,
        time,
        date,
        crc32,
        compressedSize,
        size,
        nameLen,
        extraLen,
        commentLen,
        disk,
        internalAttributes,
        externalAttributes,
        localOffset,
      ),
    );
    bytes.value = rest;
    return record;
  }
}

export class Descriptor64 implements Value {
  constructor(
    readonly crc32: u32,
    readonly compressedSize: u64,
    readonly size: u64,
  ) {}

  write(out: Pinned<Buf>): void {
    const bytes = zeros(24);
    const rest = put(bytes, kept(DESCRIPTOR64_SIGNATURE), 4);
    const rest2 = put(rest, bytesOf32(this.crc32), 4);
    const rest3 = put(rest2, bytesOf64(this.compressedSize), 8);
    put(rest3, bytesOf64(this.size), 8);
    append(out, bytes);
  }
}

/** 4.3.14 */
export class End64Record implements Value {
  constructor(
    public restLen: u64,
    readonly madeBy: u16,
    readonly versionNeeded: u16,
    readonly disk: u32,
    readonly directoryDisk: u32,
    readonly countOnDisk: u64,
    readonly count: u64,
    readonly directoryLen: u64,
    readonly directoryOffset: u64,
  ) {}

  write(this: Pinned<End64Record>, out: Pinned<Buf>): void {
    const bytes = zeros(56);
    const rest = put(bytes, kept(END64_RECORD_SIGNATURE), 4);
    const rest2 = put(rest, bytesOf64(this.restLen), 8);
    const rest3 = put(rest2, bytesOf16(this.madeBy), 2);
    const rest4 = put(rest3, bytesOf16(this.versionNeeded), 2);
    const rest5 = put(rest4, bytesOf32(this.disk), 4);
    const rest6 = put(rest5, bytesOf32(this.directoryDisk), 4);
    const rest7 = put(rest6, bytesOf64(this.countOnDisk), 8);
    const rest8 = put(rest7, bytesOf64(this.count), 8);
    const rest9 = put(rest8, bytesOf64(this.directoryLen), 8);
    put(rest9, bytesOf64(this.directoryOffset), 8);
    append(out, bytes);
  }

  static take(bytes: Ref<Bytes>): Pinned<End64Record> | null {
    const prefixBytes = stripPrefixBytes(bytes.value, END64_RECORD_SIGNATURE);
    if (prefixBytes === null) return null;
    let rest = prefixBytes;
    const ref = new Ref<Bytes>(rest);
    const restLen = u64Take(ref);
    rest = ref.value;
    if (restLen === null) return null;
    const ref2 = new Ref<Bytes>(rest);
    const madeBy = u16Take(ref2);
    rest = ref2.value;
    if (madeBy === null) return null;
    const ref3 = new Ref<Bytes>(rest);
    const versionNeeded = u16Take(ref3);
    rest = ref3.value;
    if (versionNeeded === null) return null;
    const ref4 = new Ref<Bytes>(rest);
    const disk = u32Take(ref4);
    rest = ref4.value;
    if (disk === null) return null;
    const ref5 = new Ref<Bytes>(rest);
    const directoryDisk = u32Take(ref5);
    rest = ref5.value;
    if (directoryDisk === null) return null;
    const ref6 = new Ref<Bytes>(rest);
    const countOnDisk = u64Take(ref6);
    rest = ref6.value;
    if (countOnDisk === null) return null;
    const ref7 = new Ref<Bytes>(rest);
    const count = u64Take(ref7);
    rest = ref7.value;
    if (count === null) return null;
    const ref8 = new Ref<Bytes>(rest);
    const directoryLen = u64Take(ref8);
    rest = ref8.value;
    if (directoryLen === null) return null;
    const ref9 = new Ref<Bytes>(rest);
    const directoryOffset = u64Take(ref9);
    rest = ref9.value;
    if (directoryOffset === null) return null;
    const record = pinned(
      new End64Record(restLen, madeBy, versionNeeded, disk, directoryDisk, countOnDisk, count, directoryLen, directoryOffset),
    );
    bytes.value = rest;
    return record;
  }
}

/** 4.3.16 */
export class EndRecord implements Value {
  constructor(
    readonly disk: u16,
    readonly directoryDisk: u16,
    readonly countOnDisk: u16,
    readonly count: u16,
    readonly directoryLen: u32,
    readonly directoryOffset: u32,
    readonly commentLen: u16,
  ) {}

  equals(endRecord: EndRecord): boolean {
    return (
      this.disk === endRecord.disk &&
      this.directoryDisk === endRecord.directoryDisk &&
      this.countOnDisk === endRecord.countOnDisk &&
      this.count === endRecord.count &&
      this.directoryLen === endRecord.directoryLen &&
      this.directoryOffset === endRecord.directoryOffset &&
      this.commentLen === endRecord.commentLen
    );
  }

  write(out: Pinned<Buf>): void {
    const bytes = zeros(22);
    const rest = put(bytes, kept(END_RECORD_SIGNATURE), 4);
    const rest2 = put(rest, bytesOf16(this.disk), 2);
    const rest3 = put(rest2, bytesOf16(this.directoryDisk), 2);
    const rest4 = put(rest3, bytesOf16(this.countOnDisk), 2);
    const rest5 = put(rest4, bytesOf16(this.count), 2);
    const rest6 = put(rest5, bytesOf32(this.directoryLen), 4);
    const rest7 = put(rest6, bytesOf32(this.directoryOffset), 4);
    put(rest7, bytesOf16(this.commentLen), 2);
    append(out, bytes);
  }

  static take(bytes: Ref<Bytes>): EndRecord | null {
    const prefixBytes = stripPrefixBytes(bytes.value, END_RECORD_SIGNATURE);
    if (prefixBytes === null) return null;
    let rest = prefixBytes;
    const ref = new Ref<Bytes>(rest);
    const disk = u16Take(ref);
    rest = ref.value;
    if (disk === null) return null;
    const ref2 = new Ref<Bytes>(rest);
    const directoryDisk = u16Take(ref2);
    rest = ref2.value;
    if (directoryDisk === null) return null;
    const ref3 = new Ref<Bytes>(rest);
    const countOnDisk = u16Take(ref3);
    rest = ref3.value;
    if (countOnDisk === null) return null;
    const ref4 = new Ref<Bytes>(rest);
    const count = u16Take(ref4);
    rest = ref4.value;
    if (count === null) return null;
    const ref5 = new Ref<Bytes>(rest);
    const directoryLen = u32Take(ref5);
    rest = ref5.value;
    if (directoryLen === null) return null;
    const ref6 = new Ref<Bytes>(rest);
    const directoryOffset = u32Take(ref6);
    rest = ref6.value;
    if (directoryOffset === null) return null;
    const ref7 = new Ref<Bytes>(rest);
    const commentLen = u16Take(ref7);
    rest = ref7.value;
    if (commentLen === null) return null;
    const record = new EndRecord(disk, directoryDisk, countOnDisk, count, directoryLen, directoryOffset, commentLen);
    bytes.value = rest;
    return record;
  }
}

/** 4.3.9 */
export class Descriptor implements Value {
  constructor(
    readonly crc32: u32,
    readonly compressedSize: u32,
    readonly size: u32,
  ) {}

  write(out: Pinned<Buf>): void {
    const bytes = zeros(16);
    const rest = put(bytes, kept(DESCRIPTOR_SIGNATURE), 4);
    const rest2 = put(rest, bytesOf32(this.crc32), 4);
    const rest3 = put(rest2, bytesOf32(this.compressedSize), 4);
    put(rest3, bytesOf32(this.size), 4);
    append(out, bytes);
  }
}

/** 4.3.7 */
export class LocalRecord implements Value {
  constructor(
    public versionNeeded: u16,
    readonly flags: u16,
    readonly method: u16,
    readonly time: u16,
    readonly date: u16,
    readonly crc32: u32,
    readonly compressedSize: u32,
    readonly size: u32,
    readonly nameLen: u16,
    readonly extraLen: u16,
  ) {}

  write(this: Pinned<LocalRecord>, out: Pinned<Buf>): void {
    const bytes = zeros(30);
    const rest = put(bytes, kept(LOCAL_RECORD_SIGNATURE), 4);
    const rest2 = put(rest, bytesOf16(this.versionNeeded), 2);
    const rest3 = put(rest2, bytesOf16(this.flags), 2);
    const rest4 = put(rest3, bytesOf16(this.method), 2);
    const rest5 = put(rest4, bytesOf16(this.time), 2);
    const rest6 = put(rest5, bytesOf16(this.date), 2);
    const rest7 = put(rest6, bytesOf32(this.crc32), 4);
    const rest8 = put(rest7, bytesOf32(this.compressedSize), 4);
    const rest9 = put(rest8, bytesOf32(this.size), 4);
    const rest10 = put(rest9, bytesOf16(this.nameLen), 2);
    put(rest10, bytesOf16(this.extraLen), 2);
    append(out, bytes);
  }

  static take(bytes: Ref<Bytes>): Pinned<LocalRecord> | null {
    const prefixBytes = stripPrefixBytes(bytes.value, LOCAL_RECORD_SIGNATURE);
    if (prefixBytes === null) return null;
    let rest = prefixBytes;
    const ref = new Ref<Bytes>(rest);
    const versionNeeded = u16Take(ref);
    rest = ref.value;
    if (versionNeeded === null) return null;
    const ref2 = new Ref<Bytes>(rest);
    const flags = u16Take(ref2);
    rest = ref2.value;
    if (flags === null) return null;
    const ref3 = new Ref<Bytes>(rest);
    const method = u16Take(ref3);
    rest = ref3.value;
    if (method === null) return null;
    const ref4 = new Ref<Bytes>(rest);
    const time = u16Take(ref4);
    rest = ref4.value;
    if (time === null) return null;
    const ref5 = new Ref<Bytes>(rest);
    const date = u16Take(ref5);
    rest = ref5.value;
    if (date === null) return null;
    const ref6 = new Ref<Bytes>(rest);
    const crc32 = u32Take(ref6);
    rest = ref6.value;
    if (crc32 === null) return null;
    const ref7 = new Ref<Bytes>(rest);
    const compressedSize = u32Take(ref7);
    rest = ref7.value;
    if (compressedSize === null) return null;
    const ref8 = new Ref<Bytes>(rest);
    const size = u32Take(ref8);
    rest = ref8.value;
    if (size === null) return null;
    const ref9 = new Ref<Bytes>(rest);
    const nameLen = u16Take(ref9);
    rest = ref9.value;
    if (nameLen === null) return null;
    const ref10 = new Ref<Bytes>(rest);
    const extraLen = u16Take(ref10);
    rest = ref10.value;
    if (extraLen === null) return null;
    const record = pinned(new LocalRecord(versionNeeded, flags, method, time, date, crc32, compressedSize, size, nameLen, extraLen));
    bytes.value = rest;
    return record;
  }
}

/** 4.3.15 */
export class Locator implements Value {
  constructor(
    readonly disk: u32,
    readonly offset: u64,
    readonly disks: u32,
  ) {}

  write(out: Pinned<Buf>): void {
    const bytes = zeros(20);
    const rest = put(bytes, kept(LOCATOR_SIGNATURE), 4);
    const rest2 = put(rest, bytesOf32(this.disk), 4);
    const rest3 = put(rest2, bytesOf64(this.offset), 8);
    put(rest3, bytesOf32(this.disks), 4);
    append(out, bytes);
  }

  static take(bytes: Ref<Bytes>): Locator | null {
    const prefixBytes = stripPrefixBytes(bytes.value, LOCATOR_SIGNATURE);
    if (prefixBytes === null) return null;
    let rest = prefixBytes;
    const ref = new Ref<Bytes>(rest);
    const disk = u32Take(ref);
    rest = ref.value;
    if (disk === null) return null;
    const ref2 = new Ref<Bytes>(rest);
    const offset = u64Take(ref2);
    rest = ref2.value;
    if (offset === null) return null;
    const ref3 = new Ref<Bytes>(rest);
    const disks = u32Take(ref3);
    rest = ref3.value;
    if (disks === null) return null;
    const record = new Locator(disk, offset, disks);
    bytes.value = rest;
    return record;
  }
}

export const CENTRAL_RECORD_SIGNATURE: Bytes = bytesOf("PK\u0001\u0002");
const DESCRIPTOR64_SIGNATURE: Bytes = bytesOf("PK\u0007\b");
export const END64_RECORD_SIGNATURE: Bytes = bytesOf("PK\u0006\u0006");
export const END_RECORD_SIGNATURE: Bytes = bytesOf("PK\u0005\u0006");
export const DESCRIPTOR_SIGNATURE: Bytes = bytesOf("PK\u0007\b");
export const LOCAL_RECORD_SIGNATURE: Bytes = bytesOf("PK\u0003\u0004");
export const LOCATOR_SIGNATURE: Bytes = bytesOf("PK\u0006\u0007");
export const END64_RECORD_LEN: usize = 56;
export const END_RECORD_LEN: usize = 22;
export const LOCATOR_LEN: usize = 20;
export const CENTRAL_RECORD_LEN: usize = 46;
export const LOCAL_RECORD_LEN: usize = 30;

/** What `restLen` does not count. */
export const END64_RECORD_START_LEN: usize = 12;

/** The record that `bytes` has at `at`. */
export function recordAt<R, RClass extends { take(bytes: Ref<Bytes>): R | null }>(bytes: Bytes, at: usize, classOfR: RClass): R | null {
  "use inline";
  if (at > bytes.length) return null;
  return classOfR.take(new Ref<Bytes>(bytes.subarray(at)));
}

export function takeBytes(bytes: Ref<Bytes>, len: u16): Bytes | null {
  if (len > bytes.value.length) return null;
  const taken = bytes.value.subarray(0, len);
  const rest = bytes.value.subarray(len);
  bytes.value = rest;
  return taken;
}
