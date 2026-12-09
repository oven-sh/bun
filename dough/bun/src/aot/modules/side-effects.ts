"use on demand";
"use among threads";
import { type Bytes, isSame, startsWith } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { replaceChar, replaceCharInPlace } from "../../bun-core/index.ts";
import { indexOfAny } from "../../bun-core/string/immutable.ts";
import { Prepared, hasExtglobPrefix } from "../../glob/index.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { normalizeSlashes } from "../../sema/resolve.ts";
import { type DeclaredSideEffects, DeclaredSideEffectsKind } from "../../sema/resolve/code-host.ts";
import { joinUnrooted } from "../../sema/resolve/code/search.ts";

export function isDeclaredFreeOfSideEffects(declared: DeclaredSideEffects, path: Bytes): boolean {
  switch (declared.kind) {
    case DeclaredSideEffectsKind.Unspecified:
      return false;
    case DeclaredSideEffectsKind.None:
      return true;
    case DeclaredSideEffectsKind.Listed: {
      const directory = declared.directory;
      const entries = declared.entries;
      return startsWith(path, directory) && !entries.some(x => names(directory, x, path));
    }
  }
}

function isPattern(entry: Bytes): boolean {
  "use inline";
  const hasWildcard = indexOfAny(entry, letters("*?[{")) !== null;
  return hasWildcard || hasExtglobPrefix(entry);
}

export function names(directory: Bytes, entry: Bytes, path: Bytes): boolean {
  if (isPattern(entry)) {
    // Hides the escapes from the join, which reads `\` as `/`.
    const named = pinned(joinUnrooted(directory, cowDeref_U8s(replaceChar(entry, ch("\\"), 1))));
    replaceCharInPlace(named.bytes(), 1, ch("\\"));
    return Prepared.new(named.bytes()).match(path).matches;
  }
  const buffer = pinned(joinUnrooted(directory, cowDeref_U8s(normalizeSlashes(entry))));
  return isSame(buffer.bytes(), path);
}
