"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { u64, wrapU64 } from "dough";
import type { Loader } from "../../ast/loader.ts";
import { hashWithSeed } from "../../wyhash/index.ts";

export function nameOfText(loader: Loader, text: Bytes): Buf {
  const first = hashWithSeed(wrapU64(0n << 8n) | u64(loader), text);
  const second = hashWithSeed(wrapU64(1n << 8n) | u64(loader), text);
  const how = Formatter.with(1761607712, 8, null);
  const how2 = Formatter.with(1761607712, 4, null);
  const how3 = Formatter.with(1761607712, 4, null);
  const how4 = Formatter.with(1761607712, 4, null);
  const how5 = Formatter.with(1761607712, 12, null);
  return Buf.ofText(
    `blob:${how.number((first >> 32n).toString(16), "0x")}-${how2.number(((first >> 16n) & 0xffffn).toString(16), "0x")}-${how3.number((first & 0xffffn).toString(16), "0x")}-${how4.number((second >> 48n).toString(16), "0x")}-${how5.number((second & 0xffffffffffffn).toString(16), "0x")}`,
  );
}
