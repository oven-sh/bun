import * as b from "../../codegen/bindgen-lib.ts";
import * as table from "../../codegen/builtins/lib.ts";

export default b.module({ rustPath: "crate::node::node_zip_binding" });

const bytes = b.bytes({ from: ["buffer"], shared: "copied" });
const pinned = b.bytes({ from: ["buffer"], held: "pinned" });
const offset = b.u64.validateInteger(0, Number.MAX_SAFE_INTEGER);
const fd = b.i32.validateInteger(0, 0x7fffffff);
const now = { capability: "heap", throws: true } as const;
const later = (value: table.TableType) =>
  ({
    returns: b.any.returning(table.instance("Promise").holding({ value, reason: table.any }).spec),
    capability: "js",
  }) as const;
const buffer = { returns: b.bufferSource, ...now } as const;
const bufferLater = later(table.instance("Buffer"));

/** Decompresses a member piece by piece. */
export const ZipReader = b.class({
  rustPath: "crate::node::node_zip_binding::ZipReader",
  proto: {
    isDone: { getter: b.bool },
    readFile: { args: { fd }, ...bufferLater },
    readBytes: { args: { bytes: pinned }, ...bufferLater },
    close: {},
  },
});

/** The headers of an entry. It does not change. */
export const ZipMember = b.class({
  rustPath: "crate::node::node_zip_binding::ZipMember",
  estimatedSize: true,
  internalFields: ["compressed"],
  proto: {
    method: { getter: b.u16, pure: true },
    flags: { getter: b.u16, pure: true },
    crc32: { getter: b.u32, pure: true },
    size: { getter: b.f64, pure: true },
    compressedSize: { getter: b.f64, pure: true },
    dataOffset: { getter: b.f64, pure: true },
    mode: { getter: b.u32 },
    isSymlink: { getter: b.bool },
    /** What `compress()` made of the data, unless it was told to store it. */
    compressed: { internalField: "compressed" },
    nameBuffer: buffer,
    comment: { returns: b.string.local, ...now },
    modified: { returns: b.f64, ...now },
    contentOfFile: { args: { fd, verify: b.bool }, ...bufferLater },
    contentOfBytes: { args: { bytes: pinned, verify: b.bool }, ...bufferLater },
    contentOfFileSync: { args: { fd, verify: b.bool }, ...buffer },
    contentOfBytesSync: { args: { bytes, verify: b.bool }, ...buffer },
    reader: { args: { isInFile: b.bool, verify: b.bool }, returns: ZipReader, ...now },
    compress: { args: { data: pinned, method: b.u16 }, ...later(table.instance("ZipMember")) },
    compressSync: { args: { data: bytes, method: b.u16 }, returns: b.self, ...now },
    streamed: { args: { method: b.u16, expectedSize: b.u64 }, returns: b.self, capability: "heap" },
    localHeader: buffer,
    descriptor: buffer,
    /** As it is written to another place, once its sizes are known. */
    copy: { returns: b.self, ...now },
    placedAt: { args: { localOffset: offset, dataOffset: offset }, returns: b.self, capability: "heap" },
  },
});

/** Compresses a member piece by piece. */
export const ZipEncoder = b.class({
  rustPath: "crate::node::node_zip_binding::ZipEncoder",
  proto: {
    /** How much it took of what `chunk` has behind `from`. */
    push: { args: { chunk: bytes, from: b.usize }, returns: b.usize, ...now },
    isFull: { getter: b.bool },
    flush: { args: { isLast: b.bool }, ...bufferLater },
    finish: { args: { compressedSize: b.u64 }, returns: ZipMember, capability: "heap" },
    close: {},
  },
});

/** An archive whose headers have been read. */
export const ZipIndex = b.class({
  rustPath: "crate::node::node_zip_binding::ZipIndex",
  estimatedSize: true,
  proto: {
    names: { returns: b.array(b.string), ...now },
    comment: { returns: b.string.local, ...now },
    rawComment: buffer,
    appendOffset: { getter: b.u64.optional },
    /** Throws for the first member that cannot be read, whatever its contents are. */
    check: now,
    member: { args: { index: b.usize }, returns: ZipMember.optional, capability: "heap" },
  },
});

/** The central directory in the making, and small members that have not been taken. */
export const ZipWriter = b.class({
  rustPath: "crate::node::node_zip_binding::ZipWriter",
  estimatedSize: true,
  proto: {
    add: { args: { member: ZipMember, localOffset: offset }, ...now },
    keep: { args: { member: ZipMember }, ...now },
    /** How long the copy is. */
    addCopy: { args: { member: ZipMember, bytes, localOffset: offset }, returns: b.usize, ...now },
    take: { passThis: true, ...buffer },
    /** For what gets in front of the directory in another way. */
    pass: { args: { bytes }, passThis: true, ...now },
    finish: { args: { offset, comment: bytes }, ...buffer },
    close: {},
  },
});

export const readIndex = b.fn({ args: { bytes }, returns: ZipIndex, ...now });
export const openIndex = b.fn({ args: { fd }, ...later(table.instance("ZipIndex")) });
export const openIndexSync = b.fn({ args: { fd }, returns: ZipIndex, ...now });
export const createMember = b.fn({
  args: { name: b.string.utf8, comment: b.string.utf8, isSymlink: b.bool, mode: b.u32, modified: b.f64 },
  returns: ZipMember,
  ...now,
});
export const createEncoder = b.fn({ args: { member: ZipMember }, returns: ZipEncoder, capability: "heap" });
export const createWriter = b.fn({ returns: ZipWriter, capability: "heap" });
