"use on demand";
import { type Bytes, bytesOf } from "../../../../rust/bytes.ts";
import { countTokenStarts } from "../../../../rust/highway.ts";
import { ch } from "dough";
import type { Tinted } from "../../../runtime/cli/pm-diff-command.ts";

export function countTokens(text: Bytes): usize {
  return countTokenStarts(text);
}

/** It gets all that is formatted at once. */
export function writeStr(it: Pinned<Tinted>, text: string): true | null {
  const textBytes = bytesOf(text);
  const tint = bytesOf(it.bg);
  let from: usize = 0;
  const end = text.length;
  for (let at = 3; at < end; at++) {
    if (text.charCodeAt(at) === ch("m") && text.charCodeAt(at - 3) === 27 && text.charCodeAt(at - 1) === ch("0")) {
      it.out.add(bytesOf(text.slice(from, at + 1)));
      it.out.add(tint);
      from = at + 1;
    }
  }
  it.out.add(textBytes.subarray(from));
  return true;
}
