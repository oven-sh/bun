"use dough";
import { packed, unpacked } from "./packing.ts";

export function serialize(value) {
  return Buffer.from(packed(structuredClone(value)));
}

export function deserialize(bytes) {
  return unpacked(Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset, bytes.byteLength));
}

export function setFlagsFromString() {}
