"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Cursor, NewCodePointIterator } from "../../../bun-core/string/immutable.ts";
import { pushCodepointWtf8Joined } from "../../../bun-core/string/immutable/wtf8-text.ts";

export function decodeAsBunRun(text: Bytes): [u32, usize] {
  let cursor = Cursor.default();
  const ref = new Ref<Cursor>(cursor);
  const result = NewCodePointIterator.init(text).next(ref);
  cursor = ref.value;
  return [cursor.c >>> 0, cursor.width];
}

export function pushAsBunRun(text: Bytes, decoded: Pinned<Buf>): void {
  const codePoints = NewCodePointIterator.init(text);
  let cursor = Cursor.default();
  for (;;) {
    const ref = new Ref<Cursor>(cursor);
    const result = codePoints.next(ref);
    cursor = ref.value;
    if (!result) break;
    pushCodepointWtf8Joined(decoded, cursor.c >>> 0);
  }
}

export function readAsBunRun(text: Bytes): Buf {
  "use inline";
  const decoded = pinned(new Buf(text.length));
  pushAsBunRun(text, decoded);
  return decoded.moved();
}
