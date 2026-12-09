// The blobs of the host. For what tools/from-rust/exact makes.
import { EMPTY } from "dough";
import { As, asBlob, BlobObject, FileStore, hasBlobs } from "../../engine/host/net/blob.ts";
import { archives, writeBlob } from "../../engine/host/net/file-blobs.ts";
import { promiseOf } from "../../engine/host/net/shared.ts";
import type { JS } from "../../engine/index.ts";
import { Bytes as Held } from "../net/queue.ts";
import type { Bytes } from "./bytes.ts";
import { callInternal, catching } from "./script.ts";
import type { Any } from "./script.ts";
import { utf8 } from "./system.ts";
import { textOfUtf8 } from "./texts.ts";

export const blobIn = (it: Any): BlobObject | null => (it instanceof BlobObject ? it : null);
export const bytesOfBlob = (it: BlobObject): Bytes | null => (it.store !== null && it.isInMemory ? it.view() : null);
export const pathOfBlob = (it: BlobObject): Bytes | null => (it.file?.isByNumber === false ? utf8(it.file!.path) : null);
export const descriptorOfBlob = (it: BlobObject): i32 => it.file?.fd ?? -1;
export const isRemoteBlob = (it: BlobObject): boolean => it.remote !== null;
export const offsetOfBlob = (it: BlobObject): number => it.offset;
export const sizeOfBlob = (it: BlobObject): number => it.size;
export const typeOfBlob = (it: BlobObject): string => it.type;
export const nameOfBlob = (it: BlobObject): string | null => it.name;
export const isMadeAsFile = (it: BlobObject): boolean => it.isFile;
export const timeOfBlob = (it: BlobObject): number => it.lastModified;

function needBlobs(): void {
  if (!hasBlobs()) callInternal("needBlobs", []);
}

/** Nobody writes to them any more. */
export function blobOver(bytes: Bytes | null, type: string, name: string | null, isFile: boolean, time: number): Any {
  needBlobs();
  const blob = new BlobObject(bytes === null ? null : new Held(bytes));
  blob.setType(type);
  blob.name = name;
  blob.isFile = isFile;
  blob.lastModified = time;
  return blob;
}

export function blobOfFile(path: Bytes, fd: i32, offset: number, size: number): Any {
  needBlobs();
  const blob = BlobObject.ofFile(new FileStore(textOfUtf8(path), fd));
  blob.offset = offset as int;
  blob.size = size as int;
  return blob;
}

/** A promise for a `Uint8Array` */
export const readBlob = (it: Any): Any => promiseOf(() => asBlob(it as JS).to(As.Bytes));

export const copyBlob = (from: Any, to: Any, makesPath: boolean, mode: i32): Any =>
  catching<Any>(EMPTY, () => writeBlob(asBlob(to as JS), asBlob(from as JS), makesPath, mode));

export const writeArchivesWith = (write: Any): void => void (archives.write = write as JS);
