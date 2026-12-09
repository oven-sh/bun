"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, kept } from "../../../../rust/bytes.ts";
import { failureOf } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { load32 } from "dough";
import { type Data, Kind0, type Msg } from "../../../ast/index.ts";
import { ThrownErrorError } from "../../../bun-core/error.ts";
import { genericIndexGet, genericIndexInit, i32ToLeBytes, u32ToLeBytes, vecWriteAll, writeIntLe } from "../../../bun-core/util.ts";
import { Side } from "../../../bundler/bundle-v2.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";

/**
 * `SerializedFailure.Owner` — `packed struct(u32)` (1-bit side + 31-bit idx).
 *
 * Distinct from `Packed` (2-bit kind + 30-bit data) below: this encoding only
 * covers `Client`/`Server` owners and is used as the `bundlingFailures` map
 * key directly.
 */
export type OwnerPacked = u32;

export function newOwnerPacked(side: Side, file: u32): OwnerPacked {
  "use inline";
  return (file | (side << 31)) >>> 0;
}

export function ownerPackedSide(self: OwnerPacked): Side {
  "use inline";
  if (self >>> 31 === 0) return Side.Client;
  return Side.Server;
}

export function ownerPackedFile(self: OwnerPacked): u32 {
  return self & 0x7fffffff;
}

/**
 * The metaphorical owner of an incremental file error. The packed variant is
 * given to the HMR runtime as an opaque handle.
 */
export const enum OwnerKind {
  None,
  Route,
  Client,
  Server,
}
export type Owner =
  | { readonly kind: OwnerKind.None }
  | { readonly kind: OwnerKind.Route; readonly value: u32 }
  | { readonly kind: OwnerKind.Client; readonly value: u32 }
  | { readonly kind: OwnerKind.Server; readonly value: u32 };

export function ownerEncode(self: Owner): Packed {
  switch (self.kind) {
    case OwnerKind.None:
      return newPacked(PackedKind.None, 0);
    case OwnerKind.Client: {
      const data = self.value;
      return newPacked(PackedKind.Client, genericIndexGet(data));
    }
    case OwnerKind.Server: {
      const data = self.value;
      return newPacked(PackedKind.Server, genericIndexGet(data));
    }
    case OwnerKind.Route: {
      const data = self.value;
      return newPacked(PackedKind.Route, genericIndexGet(data));
    }
  }
}

/** Packed u32: `data` = bits 0..30, `kind` = bits 30..32. */
type Packed = u32;

const enum PackedKind {
  None,
  Route,
  Client,
  Server,
}

const PACKED_DATA_MASK: u32 = (1 << 30) - 1;

function newPacked(kind: PackedKind, data: u32): Packed {
  "use inline";
  return ((data & PACKED_DATA_MASK) | (kind << 30)) >>> 0;
}

function packedData(self: Packed): u32 {
  return self & PACKED_DATA_MASK;
}

function packedKind(self: Packed): PackedKind {
  "use inline";
  switch (self >>> 30) {
    case 0:
      return PackedKind.None;
    case 1:
      return PackedKind.Route;
    case 2:
      return PackedKind.Client;
    default:
      return PackedKind.Server;
  }
}

function packedFromBits(bits: u32): Packed {
  return bits;
}

function packedDecode(self: Packed): Owner {
  switch (packedKind(self)) {
    case PackedKind.None:
      return { kind: OwnerKind.None };
    case PackedKind.Client:
      return { kind: OwnerKind.Client, value: genericIndexInit<u32>(packedData(self)) };
    case PackedKind.Server:
      return { kind: OwnerKind.Server, value: genericIndexInit<u32>(packedData(self)) };
    default:
      return { kind: OwnerKind.Route, value: genericIndexInit<u32>(packedData(self)) };
  }
}

/**
 * Stored in `Graphs.bundlingFailures` keyed by its `OwnerPacked`.
 *
 * PERF: `data` is an owned `Box<[u8]>`, so `Clone` deep-copies between
 * `bundlingFailures` and the `failuresAdded`/`failuresRemoved` lists —
 * profile if this shows up on a hot path.
 */
export class SerializedFailure implements Value {
  constructor(
    /** Wire-format bytes (length-prefixed; first 4 bytes encode `Owner.Packed`). */
    public data: Bytes,
  ) {}

  swapWith(this: Pinned<SerializedFailure>, other: Pinned<SerializedFailure>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  become(this: Pinned<SerializedFailure>, other: SerializedFailure): void {
    this.data = other.data;
  }

  moved(): SerializedFailure {
    return new SerializedFailure(this.data);
  }

  clone(this: Pinned<SerializedFailure>): SerializedFailure {
    return new SerializedFailure(kept(this.data));
  }

  static default(): Pinned<SerializedFailure> {
    return SerializedFailure.default2();
  }

  static default2(): Pinned<SerializedFailure> {
    return new SerializedFailure(NOTHING);
  }

  /** Decodes the leading 4-byte packed owner from `data`. */
  getOwner(this: Pinned<SerializedFailure>): Owner {
    "use inline";
    const raw = load32(this.data, 0);
    return packedDecode(packedFromBits(raw));
  }

  /** `SerializedFailure.initFromLog`. */
  static initFromLog(owner: Owner, ownerDisplayName: Bytes, messages: Lasting<Msg[]>): Pinned<SerializedFailure> {
    // Avoid small re-allocations without requesting so much from the heap
    const payload = pinned(new Buf(0x10000));
    failureOf(() => writeIntLe<Pinned<Buf>, u32>(payload, ownerEncode(owner), vecWriteAll, u32ToLeBytes), ThrownErrorError);
    writeString32(ownerDisplayName, payload);
    failureOf(() => writeIntLe<Pinned<Buf>, u32>(payload, messages.length, vecWriteAll, u32ToLeBytes), ThrownErrorError);
    for (const msg of messages) writeLogMsg(msg, payload);
    // The buffer is always heap-backed, so just take ownership.
    return new SerializedFailure(payload.bytes());
  }
}

const enum ErrorKind {
  BundlerLogErr,
  BundlerLogWarn,
  BundlerLogNote,
  BundlerLogDebug,
  BundlerLogVerbose,
}

function writeLogMsg(msg: Msg, w: Pinned<Buf>): void {
  const kind = msg.kind;
  let errorKind: ErrorKind;
  switch (kind) {
    case Kind0.Err:
      errorKind = ErrorKind.BundlerLogErr;
      break;
    case Kind0.Warn:
      errorKind = ErrorKind.BundlerLogWarn;
      break;
    case Kind0.Note:
      errorKind = ErrorKind.BundlerLogNote;
      break;
    case Kind0.Debug:
      errorKind = ErrorKind.BundlerLogDebug;
      break;
    default:
      errorKind = ErrorKind.BundlerLogVerbose;
      break;
  }
  const kindByte = errorKind as u8;
  w.push(kindByte);
  writeLogData(msg.data, w);
  const notes = msg.notes;
  failureOf(() => writeIntLe<Pinned<Buf>, u32>(w, notes.length, vecWriteAll, u32ToLeBytes), ThrownErrorError);
  for (const note of notes) writeLogData(note, w);
}

function writeLogData(data: Data, w: Pinned<Buf>): void {
  writeString32(cowDeref_U8s(data.text), w);
  // zero based and not negative
  const loc = data.location;
  if (loc !== null) {
    if (loc.line < 0) {
      failureOf(() => writeIntLe<Pinned<Buf>, u32>(w, 0, vecWriteAll, u32ToLeBytes), ThrownErrorError);
      return;
    }
    failureOf(() => writeIntLe<Pinned<Buf>, i32>(w, loc.line, vecWriteAll, i32ToLeBytes), ThrownErrorError);
    failureOf(() => writeIntLe<Pinned<Buf>, u32>(w, loc.column, vecWriteAll, u32ToLeBytes), ThrownErrorError);
    failureOf(() => writeIntLe<Pinned<Buf>, u32>(w, loc.length, vecWriteAll, u32ToLeBytes), ThrownErrorError);
    // TODO: syntax highlighted line text + give more context lines
    writeString32(loc.lineText ?? NOTHING, w);
    return;
  }
  // The file is not specified here. Since the transpiler runs every file
  // in isolation, it would be impossible to reference any other file
  // in this Log. Thus, it is not serialized.
  failureOf(() => writeIntLe<Pinned<Buf>, u32>(w, 0, vecWriteAll, u32ToLeBytes), ThrownErrorError);
}

function writeString32(data: Bytes, w: Pinned<Buf>): void {
  failureOf(() => writeIntLe<Pinned<Buf>, u32>(w, data.length, vecWriteAll, u32ToLeBytes), ThrownErrorError);
  w.add(data);
}
