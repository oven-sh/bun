"use on demand";
"use among threads";
import { Buf, orderOfTextAndBytes } from "../../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../../rust/bytes.ts";
import { absDiff } from "../../../rust/integers.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { pinned, searchBy } from "../../../rust/vec.ts";
import { ch } from "dough";
import { editDistance, indexOf, rsplitOnceChar } from "../../bun-core/string/immutable.ts";
import { u8NePartialEq } from "../../common/answers.ts";
import { fastGlobMatchWithGroups } from "../../glob/pattern.ts";
import { slice } from "../ast/index.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { commentContaining } from "../tokens/index.ts";

/**
 * `oxc_span`'s `bestMatch`: the closest of `candidates`, which must be ASCII. `null` if `needle` is one of them, or
 * if its distance to every candidate is more than `threshold`.
 */
export function bestMatch(needle: Bytes, candidates: Lasting<string[]>, threshold: usize): string | null {
  let best: [string, usize] | null = null;
  for (const candidate of candidates) {
    if (absDiff(candidate.length, needle.length) > threshold) continue;
    // Keep only the first byte of each character. For a non-ASCII character, that byte can't equal any byte of a
    // candidate.
    const all = pinned(new Buf());
    for (const item of needle) {
      if ((item & 192) === 128) continue;
      all.push(item);
    }
    const distance = editDistance(all.bytes(), bytesNear(candidate), u8NePartialEq);
    if (distance === 0) return null;
    if (distance <= threshold && (best === null || distance < best[1])) best = [candidate, distance];
  }
  return best !== null ? best[0] : null;
}

export function containsName(sorted: Lasting<string[]>, name: Bytes): boolean {
  "use inline";
  return !(searchBy(sorted, it => orderOfTextAndBytes(it, name)) instanceof ThrownUsize);
}

/** `fast_glob::globMatch`, with the groups of ESLint's minimatch. */
export function globMatch(pattern: Bytes, text: Bytes): boolean {
  return fastGlobMatchWithGroups(pattern, text);
}

/** `Path.fileName` */
export function fileName(filePath: Bytes): Bytes {
  const parts = rsplitOnceChar(filePath, ch("/"));
  return parts !== null ? parts[1] : filePath;
}

/** `Path.extension`: `tsx` for `a/b.c.tsx`. A name like `.tsx` has no extension. */
export function fileExtension(path: Bytes): Bytes | null {
  const parts = rsplitOnceChar(fileName(path), ch("."));
  return parts !== null && parts[0].length !== 0 ? parts[1] : null;
}

/**
 * `LintContext.findNextTokenWithin`: the first occurrence of the text `token` in `within` that isn't in a comment.
 * It's a plain text search, so a match inside a string counts.
 */
export function findNextTokenWithin(file: File, within: Span, token: Bytes): u32 | null {
  let from: u32 = within.start;
  for (;;) {
    const rest = Span.new(from, within.end);
    const index = indexOf(slice(file, rest), token);
    if (index === null) return null;
    const at = (from + (index >>> 0)) >>> 0;
    const comment = commentContaining(file, at);
    if (comment !== null) from = Math.max(comment.raw.end, (at + 1) >>> 0);
    else return at;
  }
}
