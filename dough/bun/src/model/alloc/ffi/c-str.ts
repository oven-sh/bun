"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { ThrownNulError } from "../../../common/records.ts";

export function newCString(bytes: Bytes): Bytes {
  "use inline";
  const bytes2 = pinned(Buf.of(bytes));
  const at = indexOfCharUsize(bytes2.bytes(), 0);
  if (at !== null) throw new ThrownNulError(at);
  bytes2.push(0);
  return bytes2.bytes();
}

export function newCString_VecU8(bytes: Pinned<Buf>): Bytes {
  "use inline";
  const at = indexOfCharUsize(bytes.bytes(), 0);
  if (at !== null) throw new ThrownNulError(at);
  bytes.push(0);
  return bytes.bytes();
}
