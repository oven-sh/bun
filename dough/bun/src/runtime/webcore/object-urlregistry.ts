"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { letters } from "dough";
import { hasPrefixComptime } from "../../bun-core/string/immutable.ts";

const SPECIFIER_LEN: usize = 41;

export function isBlobUrl(url: Bytes): boolean {
  "use inline";
  return url.length >= SPECIFIER_LEN && hasPrefixComptime(url, letters("blob:"));
}
