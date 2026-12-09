import { ch } from "dough";
import { endsWith, isAllAscii } from "../rust/bytes.ts";
import { countWhile, countWhileBack } from "../rust/core.ts";
import { U128 } from "../rust/numbers.ts";
import { LAYOUT_NONE, Layout, classHas } from "./groups.ts";
import { bracketsAt } from "./choices.ts";
import { decodeRuneAt, runeLenAt } from "./parsed.ts";
import { IS_PLAIN, IS_TEXT } from "./tables.ts";

/** Returns false if `pattern` ends with literal bytes that `text` doesn't end with. */
export function mayEndWith(pattern: Uint8Array, text: Uint8Array): boolean {
  const len = countWhileBack(pattern, it => IS_TEXT[it] && it !== ch("]"));
  const before = pattern.subarray(0, pattern.length - len);
  let literal: View<Uint8Array> = pattern.subarray(pattern.length - len);
  // After a `\` the first one stands for something else.
  if (before.length > 0 && before[before.length - 1] === ch("\\") && literal.length !== 0) literal = literal.subarray(1);
  // A byte that isn't ASCII may stand for a character together with the bytes that follow it.
  let holds2 = endsWith(text, literal);
  if (!holds2) {
    let holds = false;
    let isAny: boolean = false;
    for (let i = before.length - 1; i >= Math.max(0, before.length - 3); i--) {
      const it = before[i];
      if (it >= 128) {
        isAny = true;
        break;
      }
    }
    if (isAny) holds = true;
    holds2 = holds;
  }
  return holds2;
}

/** What tells where a group of literals can start. The loop keeps this for the last group that it has asked about. */
class Firsts implements Value {
  constructor(
    /** Index of the group. */
    public index: u32,
    /** The first byte of each alternative, and how many there are. 0 if there are too many, or if one is empty. */
    public count: u8,
    public bytes: Inline<Uint8Array, 8>,
    /** The length of the longest alternative, if the group ends a segment of the pattern. */
    public longestAtEnd: u32 | null,
  ) {}

  read(glob: Uint8Array, index: u32): void {
    const it = FIRSTS_NONE();
    this.become(new Firsts(index, it.count, it.bytes.slice(), it.longestAtEnd));
    // A `{` or `@(` that's followed by plain literals and its closing bracket is a group, whatever the rest of the pattern is.
    const first = bracketsAt(glob, index);
    if (first === null) return;
    const { first: first2, separator, closer } = first;
    if (glob[index] === ch("?")) return;
    let count: usize = 0;
    let hasFirsts: boolean = true;
    let start: usize = first2;
    let longest: usize = 0;
    let at: usize = first2;
    for (;;) {
      if (at >= glob.length) return;
      const ch_ = glob[at];
      if (ch_ === separator || ch_ === closer) {
        hasFirsts &&= at > start;
        longest = Math.max(longest, at - start);
        if (ch_ === closer) break;
        start = at + 1;
      } else {
        if (!IS_PLAIN[ch_]) return;
        if (at === start) {
          if (count < this.bytes.length && IS_TEXT[ch_]) {
            this.bytes[count] = ch_;
          } else {
            hasFirsts = false;
          }
          count++;
        }
      }
      at++;
    }
    // With one alternative it may be a sequence like `{1..3}`.
    if (start === first2) return;
    if (hasFirsts) this.count = count & 0xff;
    if (at + 1 >= glob.length || (at + 1 < glob.length && glob[at + 1] === ch("/"))) {
      this.longestAtEnd = longest >>> 0;
      return;
    }
  }

  become(other: Own<Firsts>): void {
    this.index = other.index;
    this.count = other.count;
    this.bytes = other.bytes;
    this.longestAtEnd = other.longestAtEnd;
  }
}

function FIRSTS_NONE(): Firsts {
  return new Firsts(0xffffffff, 0, new Uint8Array(8), null);
}

/** After a `*`: returns the first index at or after `path_index` where the token at `index` could match, or the end of the segment. */
export function skipAhead(
  glob: Uint8Array,
  index: u32,
  path: Uint8Array,
  pathIndex: u32,
  ignoresDots: boolean,
  isFirstTime: boolean,
  hasSeenOddToken: boolean,
  kept: Kept,
  isWindows: false,
): Skipped {
  "use noinline";
  const isSeparator = (it: u8): boolean => it === ch("/") || (isWindows && it === ch("\\"));
  const next = glob[index];
  if (next === ch("{") || next === ch("@") || next === ch("+")) {
    // The loop may have missed a way to get here. It has to get to the group, where a walk takes over.
    if (hasSeenOddToken) return new Skipped(pathIndex, true);
    return skipToStart(glob, index, path, pathIndex, kept.firsts, isWindows);
  }
  let at: usize = pathIndex;
  if (ignoresDots) {
    found: {
      if (isFirstTime) {
        const width = fixedWidth(glob.subarray(index));
        if (width !== null) {
          const [width2, mayTakeSeparator] = width;
          // The `*` takes all but that much of the segment.
          const rest = path.subarray(at);
          const it = rest.findIndex(it => isSeparator(it));
          const len = it >= 0 ? it : rest.length;
          if (isAllAscii(rest.subarray(0, len)) && (!mayTakeSeparator || len === rest.length)) at += len - Math.min(width2, len);
          break found;
        }
      }
      if (next >= 128) {
        while (at < path.length && path[at] !== next && !isSeparator(path[at])) at += runeLenAt(path, at);
      } else if (next === ch("[")) {
        const class_ = kept.classAt(glob, index);
        while (at < path.length && !isSeparator(path[at])) {
          const [c, len] = decodeRuneAt(path, at);
          const has = class_ !== null ? class_.has(c) : classHas(glob, index, c);
          if (has === null || has !== false) break;
          at += len;
        }
      } else if (next === ch("?")) {
        // The `?`s take as many characters. What's after them says where they can be.
        const rest = glob.subarray(index);
        let count: usize = countWhile(rest, it => it === ch("?"));
        count -= count < rest.length && rest[count] === ch("(") ? 1 : 0;
        const wanted = count < rest.length ? rest[count] : null;
        let window: View<Uint8Array>;
        if (wanted === null || wanted === ch("/") || IS_PLAIN[wanted]) {
          while (
            at <= at + count &&
            at + count <= path.length &&
            ((window = path.subarray(at, at + count)), isAllAscii(window)) &&
            !isSeparator(path[at])
          ) {
            const found2 = at + count < path.length ? path[at + count] : null;
            const fits =
              (wanted !== null && wanted === ch("/")) || wanted === null ? found2 === null || isSeparator(found2) : found2 === wanted;
            if (fits || (found2 !== null && found2 >= 128)) break;
            at++;
          }
        }
      }
    }
  }
  return new Skipped(at >>> 0, true);
}

/**
 * If `tokens` has only tokens that take one character up to the end of the segment, returns how many there are, and whether one of
 * them can take a separator.
 */
function fixedWidth(tokens: Uint8Array): [usize, boolean] | null {
  "use inline";
  // Most of the time another `*` or a group follows.
  let isEscaped: boolean = false;
  for (const ch_ of tokens) {
    if (ch_ === ch("/")) break;
    if ((ch_ === ch("*") || ch_ === ch("{") || ch_ >= 0x80) && !isEscaped) return null;
    isEscaped = ch_ === ch("\\") && !isEscaped;
  }
  let at: usize = 0;
  let width: usize = 0;
  let mayTakeSeparator: boolean = false;
  while (at < tokens.length && tokens[at] !== ch("/")) {
    const ch_ = tokens[at];
    if ((ch_ === ch("?") || ch_ === ch("+") || ch_ === ch("@") || ch_ === ch("!")) && at + 1 < tokens.length && tokens[at + 1] === ch("("))
      return null;
    if (ch_ === ch("*") || ch_ === ch("{") || ch_ >= 0x80) return null;
    if (ch_ === ch("[")) {
      const class_ = AsciiClass.read(tokens, at);
      if (class_ === null) return null;
      mayTakeSeparator ||= !class_.isRegular(tokens, at);
      at = class_.end;
    } else if (ch_ === ch("\\")) {
      if (
        (at + 1 < tokens.length && (tokens[at + 1] === ch("/") || tokens[at + 1] === ch("\\") || tokens[at + 1] >= 0x80)) ||
        at + 1 >= tokens.length
      )
        return null;
      at = at + 2;
    } else {
      at = at + 1;
    }
    width++;
  }
  return !mayTakeSeparator || at === tokens.length ? [width, mayTakeSeparator] : null;
}

/** A class that has neither escapes nor characters that aren't ASCII. */
export class AsciiClass implements Value {
  constructor(
    /** One bit for each ASCII character that it matches. */
    readonly members: U128,
    /** It starts with `!` or `^`, so it matches every character that isn't ASCII. */
    readonly negated: boolean,
    /** Index after the `]`. */
    readonly end: u32,
  ) {}

  /** Returns `None` for any other class, and for one that isn't closed. */
  static read(glob: Uint8Array, open: usize): AsciiClass | null {
    let at: usize = open + 1;
    const negated = at < glob.length && (glob[at] === ch("^") || glob[at] === ch("!"));
    at += negated ? 1 : 0;
    const first = at;
    let members: U128 = new U128(0n, 0n);
    for (;;) {
      if (at >= glob.length) return null;
      const low = glob[at];
      if (low === ch("]") && at > first) break;
      if (low === ch("\\") || low >= 128) return null;
      if (at + 1 < glob.length && glob[at + 1] === ch("-") && at + 2 < glob.length && glob[at + 2] !== ch("]")) {
        const high = glob[at + 2];
        if (high === ch("\\") || high >= 128) return null;
        if (low <= high) members = members.or(new U128(0xffffffffffffffffn, 0xffffffffffffffffn).shr(127 - (high - low)).shl(low));
        at += 3;
      } else {
        members = members.or(new U128(0n, 1n).shl(low));
        at++;
      }
    }
    return new AsciiClass(negated ? members.not() : members, negated, (at >>> 0) + 1);
  }

  has(c: u32): boolean {
    "use inline";
    const it = c < 128;
    if (it) return this.members.shr(c).and(new U128(0n, 1n)).eq(new U128(0n, 1n));
    return this.negated;
  }

  /** See [`Parsed::is_regular`]. */
  isRegular(glob: Uint8Array, open: usize): boolean {
    "use inline";
    return (
      this.members.and(new U128(0n, 1n).shl(ch("/")).or(new U128(0n, 1n).shl(ch("\\")))).eq(new U128(0n, 0n)) && glob[open + 1] !== ch("(")
    );
  }
}

/** What the loop keeps about the tokens that it has looked at last, because it often comes back to them. */
class Kept implements Value {
  constructor(
    readonly firsts: Firsts,
    readonly layout: Layout,
    /** Index of the last class that the loop has been at. */
    public classSeenAt: u32,
    /** Index of `class`. */
    public classIndex: u32,
    public class_: AsciiClass,
    /** See [`AsciiClass::is_regular`]. */
    public isRegularClass: boolean,
  ) {}

  /** Returns the class at `open`, if it's an [`AsciiClass`]. */
  classAt(glob: Uint8Array, open: u32): AsciiClass | null {
    "use inline";
    if (this.classIndex !== open) {
      const found = this.readClass(glob, open);
      if (found === null) return null;
    }
    return this.class_;
  }

  readClass(glob: Uint8Array, open: u32): true | null {
    "use noinline";
    const found = AsciiClass.read(glob, open);
    if (found === null) return null;
    this.class_ = found;
    this.isRegularClass = this.class_.isRegular(glob, open);
    this.classIndex = open;
    return true;
  }
}

export function KEPT_NOTHING(): Kept {
  return new Kept(FIRSTS_NONE(), LAYOUT_NONE(), 0xffffffff, 0xffffffff, new AsciiClass(new U128(0n, 0n), false, 0), false);
}

/** Result of [`skip_to_start`]. */
class Skipped implements Value {
  constructor(
    readonly pathIndex: u32,
    /** False if no alternative can start at `path_index`. */
    readonly canStart: boolean,
  ) {}
}

/**
 * Returns the first index at or after `path_index` where an alternative of the group at `index` could start,
 * or the end of the segment.
 */
function skipToStart(glob: Uint8Array, index: u32, path: Uint8Array, pathIndex: u32, firsts: Firsts, isWindows: false): Skipped {
  "use noinline";
  const isSeparator = (it: u8): boolean => it === ch("/") || (isWindows && it === ch("\\"));
  if (firsts.index !== index) firsts.read(glob, index);
  // A group that ends a segment of the pattern ends one of the path.
  const longest = firsts.longestAtEnd;
  if (longest !== null) {
    const rest = path.subarray(pathIndex);
    const it = rest.findIndex(it => isSeparator(it));
    const len = it >= 0 ? it : rest.length;
    pathIndex += Math.max((len >>> 0) - longest, 0);
  }
  if (firsts.count === 0) return new Skipped(pathIndex, true);
  const firsts2 = firsts.bytes.subarray(0, firsts.count);
  let found: u8;
  while (pathIndex < path.length && ((found = path[pathIndex]), !isSeparator(found)) && !firsts2.includes(found))
    pathIndex += runeLenAt(path, pathIndex);
  let it: u8;
  const canStart = pathIndex < path.length && ((it = path[pathIndex]), firsts2.includes(it));
  return new Skipped(pathIndex, canStart);
}
