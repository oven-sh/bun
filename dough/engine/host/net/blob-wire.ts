"use dough";
// From the structured clone of runtime/webcore/Blob.rs
import { bitsOf, floatOf, latin1, load32, load64, store32, store64, wrapU64 } from "dough";
import { isCommon } from "../../../bun/http/mime.ts";
import { Bytes, Queue } from "../../../bun/net/queue.ts";
import { makesNoSense } from "../../web/packet.ts";
import * as E from "../../index.ts";
import type { JS } from "../../index.ts";
import { BlobObject, FileStore, textOf, UNKNOWN } from "./blob.ts";
import { newUint8Array, utf8 } from "./shared.ts";

const TAG = 254;

const enum Store {
  File,
  Bytes,
  Empty,
}

export function blobToWire(blob: BlobObject): JS {
  const out = new Queue();
  const u8 = (n: int): void => out.addLatin1(String.fromCharCode(n));
  const u32 = (n: int): void => {
    store32(out.room(4), 0, n >>> 0);
    out.wrote(4);
  };
  const u64 = (n: u64): void => {
    store64(out.room(8), 0, n);
    out.wrote(8);
  };
  const counted = (bytes: Uint8Array): void => {
    u32(bytes.length);
    out.add(bytes);
  };
  const file = blob.file;
  u8(TAG);
  u8(4);
  u64(wrapU64(BigInt(file === null ? 0 : blob.offset)));
  counted(utf8(blob.type));
  u8(blob.hasSetType ? 1 : 0);
  u8(file !== null ? Store.File : blob.store === null ? Store.Empty : Store.Bytes);
  if (file !== null) {
    u64(wrapU64(BigInt(blob.size)));
    blob.resolveSize();
    u8(file.isByNumber ? 0 : 1);
    if (file.isByNumber) u32(file.fd);
    else counted(utf8(file.path));
  } else if (blob.store !== null) {
    counted(blob.view());
    counted(utf8(blob.isFile ? "" : (blob.name ?? "")));
  }
  u8(blob.isFile ? 1 : 0);
  u64(bitsOf(blob.lastModified));
  if (blob.isFile) counted(utf8(blob.fileName ?? ""));
  return out.hasGap ? undefined : newUint8Array(out.take());
}

/** The blob and the place after it */
export function blobFromWire(all: Uint8Array, from: int): JS {
  let at = from + 1;
  const skip = (count: int): usize => {
    if (at < 0 || count > all.length - at) makesNoSense();
    at += count;
    return (at - count) as usize;
  };
  const u8 = (): u8 => all[skip(1)];
  const u32 = (): u32 => load32(all, skip(4));
  const size = (): int => Math.min(Number(load64(all, skip(8))), UNKNOWN) as int;
  const counted = (): Uint8Array => {
    const count = u32();
    const start = skip(count);
    return all.slice(start, start + count);
  };
  const fileStore = (): FileStore => {
    const kind = u8();
    if (kind === 0) {
      const fd = u32() | 0;
      return fd < 0 ? makesNoSense() : new FileStore("", fd);
    }
    const path = counted();
    return kind !== 1 || path.length >= 4096 || path.length === 0 || path.includes(0) ? makesNoSense() : new FileStore(textOf(path), -1);
  };
  const version = u8();
  const offset = size();
  const startOfType = skip(u32());
  const type = latin1(all.subarray(startOfType, at));
  const hasSetType = u8() !== 0;
  const store = u8();
  if (store > Store.Empty) makesNoSense();
  const sizeOfFile = store === Store.File && version >= 4 ? size() : UNKNOWN;
  const blob = store === Store.File ? BlobObject.ofFile(fileStore()) : BlobObject.of(store === Store.Bytes ? counted() : new Uint8Array(0));
  const stored = store === Store.Bytes && version !== 1 ? textOf(counted()) : "";
  if (stored !== "") blob.name = stored;
  if (version !== 1) {
    blob.isFile = u8() !== 0;
    blob.lastModified = floatOf(load64(all, skip(8)));
    if (blob.lastModified !== blob.lastModified) blob.lastModified = NaN;
    if (blob.isFile && version !== 2) blob.name = textOf(counted());
  }
  if (store === Store.File) blob.size = sizeOfFile;
  blob.offset = store === Store.File ? offset : Math.min(offset, blob.size);
  if (blob.store instanceof Bytes) blob.size -= blob.offset;
  if (type !== "") {
    blob.type = type;
    blob.hasSetType = hasSetType;
    blob.hasCommonType = isCommon(type);
    blob.mayHaveCommonType = true;
  }
  return E.arrayOf([blob, at]);
}
