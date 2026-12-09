"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, bytesOf, cut } from "../../rust/bytes.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { ch } from "dough";
import { indexOfCharPos, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import type { GlobWalker, SyscallAccessor, WorkItem } from "./glob-walker.ts";
import { Dots, type MatchResult, Shape, matchPrepared } from "./matcher.ts";
import { type Cow, cowDeref_U8s } from "../model/alloc/borrow.ts";
import type { Dir } from "../sys/dir.ts";
import type { ThrownSysErrorError } from "../sys/error.ts";

/** A pattern whose groups were found once. Use it to match one pattern against many paths. */
export class Prepared<P> implements Value {
  constructor(
    readonly pattern: P,
    readonly shape: Pinned<Shape>,
  ) {}

  static new(pattern: Bytes): Prepared<Bytes> {
    "use inline";
    const shape = pinned(Shape.of(pattern));
    return new Prepared<Bytes>(pattern, shape);
  }

  static newCow(pattern: Cow<Bytes, Pinned<Buf>>): Prepared<Cow<Bytes, Pinned<Buf>>> {
    const shape = pinned(Shape.of(cowDeref_U8s(pattern)));
    return new Prepared<Cow<Bytes, Pinned<Buf>>>(pattern, shape);
  }

  getPattern(): P {
    return this.pattern;
  }

  getPatternCowArcConfiguredBytesBuf(this: Prepared<Cow<Bytes, Pinned<Buf>>>): Bytes {
    "use inline";
    return cowDeref_U8s(this.pattern);
  }

  /** Answers like `r#match`. */
  match(this: Prepared<Bytes>, path: Bytes): MatchResult {
    return matchPrepared(this.pattern, this.shape, path, Dots.Match);
  }

  /** Answers like `r#match`. */
  matchCowArcConfiguredBytesBuf(this: Prepared<Cow<Bytes, Pinned<Buf>>>, path: Bytes): MatchResult {
    "use inline";
    const pattern = cowDeref_U8s(this.pattern);
    return matchPrepared(pattern, this.shape, path, Dots.Match);
  }
}

/**
 * `-Zshare-generics` reuses an instantiation only from an upstream crate. The users of `BunGlobWalker` do not depend on
 * each other, so its methods are instantiated here and every user links to this copy.
 */
export function walkBunGlob(
  walker: Pinned<GlobWalker<SyscallAccessor, Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>>>,
): true | ThrownSysErrorError {
  return walker.walk();
}

/**
 * Returns true if `text` has an unescaped `@(`, `+(` or `!(`.
 * The other two extglob prefixes, `?` and `*`, are glob syntax on their own.
 */
export function hasExtglobPrefix(text: Bytes): boolean {
  let from: usize = 0;
  for (;;) {
    const paren = indexOfCharPos(text, ch("("), from);
    if (paren === null) break;
    if (paren > 0) {
      const c = text[paren - 1];
      if (c === 64 || c === 43 || c === 33) {
        const before = cut(text, 0, paren - 1);
        let count = 0;
        for (let i = before.length - 1; i >= 0; i--) {
          if (before[i] !== ch("\\")) break;
          count++;
        }
        if (count % 2 === 0) return true;
      }
    }
    from = paren + 1;
  }
  return false;
}

/**
 * Returns true if the given string contains glob syntax,
 * excluding those escaped with backslashes
 * TODO: this doesn't play nicely with Windows directory separator and
 * backslashing, should we just require the user to supply posix filepaths?
 */
export function detectGlobSyntax(potentialPattern: Bytes): boolean {
  // Negation only allowed in the beginning of the pattern
  if (potentialPattern.length !== 0 && potentialPattern[0] === ch("!")) return true;
  if (hasExtglobPrefix(potentialPattern)) return true;
  // In descending order of how popular the token is
  for (const token of SPECIAL_SYNTAX) {
    let slice = potentialPattern;
    while (slice.length !== 0) {
      const idx = indexOfCharUsize(slice, token);
      if (idx !== null) {
        // Check for even number of backslashes preceding the
        // token to know that it's not escaped. `idx` is relative to
        // `slice`; a backslash run can't extend past its start (the
        // byte before it is the previous, unescaped-or-not, token).
        let i: usize = idx;
        let escaped: boolean = false;
        while (i > 0 && slice[i - 1] === ch("\\")) {
          escaped = !escaped;
          i--;
        }
        if (!escaped) return true;
        slice = cut(slice, idx + 1);
      } else {
        break;
      }
    }
  }
  return false;
}

const SPECIAL_SYNTAX: Bytes = bytesOf("*{[?");
