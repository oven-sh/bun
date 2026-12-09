"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { base64DecodeGroups } from "../../../rust/highway.ts";
import type { Base64Decoder } from "../../base64/index.ts";

export function decode(it: Pinned<Base64Decoder>, dest: Bytes, source: Bytes): void {
  "use inline";
  const groups = base64DecodeGroups(source, dest, false);
  it.decode(dest.subarray(groups * 3), source.subarray(groups * 4));
}
