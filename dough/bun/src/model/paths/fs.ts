"use on demand";
import { concat } from "../../../rust/buf.ts";
import { type Bytes, endsWithText } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { addressOfBytes, letters } from "dough";
import type { PathName } from "../../paths/index.ts";

export function dirWithTrailingSlash(it: PathName): Bytes {
  if (it.dir.length === 0) return letters("./");
  const isFollowed = !endsWithText(it.dir, "/") && addressOfBytes(it.dir) + it.dir.length + 1 === addressOfBytes(it.base);
  if (isFollowed) {
    const buffer = pinned(concat(it.dir, letters("/")));
    return buffer.bytes();
  }
  return it.dir;
}
