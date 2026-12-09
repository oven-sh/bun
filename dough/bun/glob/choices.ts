import { ch, ctz64, u64, wrapU64 } from "dough";
import { USIZE_MAX } from "../rust/core.ts";
import { checkedShlU64 } from "../rust/numbers.ts";
import { asciiClass } from "./shortcuts.ts";
import { IS_PLAIN, IS_TEXT } from "./tables.ts";

/** Where the first alternative of a group starts, what separates its alternatives, and what closes it. */
class Brackets implements Value {
  constructor(
    readonly first: usize,
    readonly separator: u8,
    readonly closer: u8,
  ) {}
}

/** For a `{`, `@(` or `?(` at `open`. */
export function bracketsAt(glob: Uint8Array, open: usize): Brackets | null {
  "use inline";
  if (glob[open] === ch("{")) return new Brackets(open + 1, ch(","), ch("}"));
  if ((glob[open] === ch("@") || glob[open] === ch("?")) && open + 1 < glob.length && glob[open + 1] === ch("("))
    return new Brackets(open + 2, ch("|"), ch(")"));
  return null;
}

/** What the loop can go back to when it gets to a group. */
export const enum Pending {
  Nothing,
  /** Only a `**`, so in this segment the group can only start where the loop is. */
  Globstar,
  /** A `*` right before the group. */
  StarBefore,
  /** A `*` further to the left in this segment. */
  Star,
}

/** Result of [`take_plain_choice`]. */
export const enum TakenKind {
  /** The pattern index and the path index after the group. */
  To,
  /** It doesn't match here. */
  Nothing,
}
export type Taken = { readonly kind: TakenKind.To; readonly a: u32; readonly b: u32 } | { readonly kind: TakenKind.Nothing };

/**
 * Matches the group that starts at `open` if it's a [`Choice`] of a regular pattern, as far as that shows without reading the whole
 * pattern. Other groups of literals will do as well if the group can only start here, and what follows it in the pattern leaves
 * only one alternative.
 */
export function takePlainChoice(
  glob: Uint8Array,
  open: u32,
  path: Uint8Array,
  pathIndex: u32,
  isWindows: false,
  pending: Pending,
): Taken | null {
  "use noinline";
  const found = bracketsAt(glob, open);
  if (found === null) return null;
  const { first, separator, closer } = found;
  const isOptional = glob[open] === ch("?");
  const isSeparator = (it: u8): boolean => it === ch("/") || (isWindows && it === ch("\\"));
  const rest = path.subarray(pathIndex);
  // The lengths of the alternatives that `rest` starts with, one bit for each. `?(a)` has an empty one.
  let lens: u64 = isOptional ? 1n : 0n;
  let hasSlash: boolean = false;
  let shortest: usize = isOptional ? 0 : USIZE_MAX;
  let longest: usize = 0;
  // Where the alternative being read starts.
  let start: usize = first;
  let at: usize = first;
  group: for (;;) {
    // As far as `rest` goes along.
    while (at < glob.length && IS_TEXT[glob[at]] && at - start < rest.length && rest[at - start] === glob[at]) at++;
    let isStart: boolean = true;
    for (;;) {
      if (at >= glob.length) return null;
      const ch2 = glob[at];
      if (ch2 === separator || ch2 === closer) {
        shortest = Math.min(shortest, at - start);
        longest = Math.max(longest, at - start);
        if (isStart) {
          const found2 = checkedShlU64(1n, (at - start) >>> 0);
          if (found2 === null) return null;
          lens |= found2;
        }
        at++;
        if (ch2 === closer) break group;
        start = at;
        continue group;
      }
      if (IS_PLAIN[ch2]) {
        isStart = isStart && at - start < rest.length && rest[at - start] === ch2;
      } else if (ch2 === ch("/") && pending === Pending.Nothing) {
        hasSlash = true;
        isStart = isStart && at - start < rest.length && isSeparator(rest[at - start]);
      } else {
        if ((ch2 === ch("?") || ch2 === ch("[") || ch2 === ch("{")) && (pending === Pending.Nothing || pending === Pending.Globstar)) {
          const isCommitted = pending === Pending.Nothing;
          return takeFixedChoice(glob, open, path, pathIndex, isWindows, isCommitted);
        }
        return null;
      }
      at++;
      // The rest of an alternative that differs.
      while (!isStart && at < glob.length && IS_TEXT[glob[at]]) at++;
    }
  }
  // With one alternative it may be a sequence like `{1..3}`.
  if (!isOptional && start === first) return null;
  const after = at;
  let taken: usize | null = null;
  if (after >= glob.length) {
    if (rest.length < 64 && ((lens >> u64(rest.length)) & 1n) === 1n) taken = rest.length;
  } else if (after < glob.length && glob[after] === ch("/")) {
    while (lens !== 0n) {
      const len = ctz64(lens);
      lens &= lens - 1n;
      if (len >= rest.length || isSeparator(rest[len])) {
        if (taken !== null) return null;
        taken = len;
      }
    }
  } else {
    if (after < glob.length && hasSlash) return null;
    if (after < glob.length && shortest === longest && shortest > 0) {
      taken = lens !== 0n ? shortest : null;
    } else {
      if (after < glob.length && pending === Pending.Star) return null;
      if (
        after < glob.length &&
        glob[after] === ch("*") &&
        (after + 1 >= glob.length || (glob[after + 1] !== ch("*") && glob[after + 1] !== ch("(")))
      ) {
        // The `*` makes up for what a shorter alternative leaves.
        taken = lens !== 0n ? ctz64(lens) : null;
        // After a `*`, an alternative that starts further to the right may end further to the left.
        if (pending === Pending.StarBefore && taken !== null && taken > shortest + 1) return null;
      } else {
        if (after < glob.length && pending === Pending.StarBefore) return null;
        while (lens !== 0n) {
          const len = ctz64(lens);
          lens &= lens - 1n;
          let index: usize = 0;
          let fits: boolean;
          for (;;) {
            if (after + index < glob.length && (IS_PLAIN[glob[after + index]] || glob[after + index] >= 128)) {
              const wanted = glob[after + index];
              if (len + index >= rest.length || rest[len + index] !== wanted) {
                fits = false;
                break;
              }
              index++;
            } else {
              fits = true;
              break;
            }
          }
          if (fits) {
            if (taken !== null) return null;
            taken = len;
          }
        }
      }
    }
  }
  return taken !== null ? { kind: TakenKind.To, a: after >>> 0, b: pathIndex + (taken >>> 0) } : { kind: TakenKind.Nothing };
}

/** A group that [`take_fixed_choice`] is in. */
class Level implements Value {
  constructor(
    /** Where its alternatives can start, and where the ones that have been read can end: one bit for each number of bytes. */
    public starts: u64,
    public ends: u64,
    /** The least and the most that its alternative of the group around it takes before it. */
    public before: [u32, u32],
    /** The least and the most that the alternatives which have been read take. */
    public widths: [u32, u32],
    public hasSeparator: boolean,
  ) {}

  static initial(): Level {
    return new Level(0n, 0n, [0, 0], [0, 0], false);
  }

  copy(): Level {
    return new Level(this.starts, this.ends, this.before, this.widths, this.hasSeparator);
  }

  become(other: Own<Level>): void {
    this.starts = other.starts;
    this.ends = other.ends;
    this.before = other.before;
    this.widths = other.widths;
    this.hasSeparator = other.hasSeparator;
  }
}

/**
 * [`take_plain_choice`] for a group whose alternatives have other tokens that take one character, or groups of such alternatives.
 * The group can only start here.
 */
function takeFixedChoice(
  glob: Uint8Array,
  open: u32,
  path: Uint8Array,
  pathIndex: u32,
  isWindows: false,
  isCommitted: boolean,
): Taken | null {
  "use noinline";
  const found = bracketsAt(glob, open);
  if (found === null) return null;
  const { first, separator, closer } = found;
  const isSeparator = (it: u8): boolean => it === ch("/") || (isWindows && it === ch("\\"));
  const rest = path.subarray(pathIndex);
  // Each set is a u64 with one bit per byte offset from 0 to 63, so a token can only match within the first 63 bytes.
  const window = rest.subarray(0, Math.min(rest.length, 64 - 1));
  const levels: Level[] = [Level.initial(), Level.initial(), Level.initial(), Level.initial()];
  let depth: usize = 0;
  levels[0] = new Level(1n, 0n, [0, 0], [0xffffffff, 0], false);
  // `?(a)` has an empty alternative.
  if (glob[open] === ch("?")) {
    levels[0].ends = 1n;
    levels[0].widths = [0, 0];
    levels[0].hasSeparator = true;
  }
  // Where what has been read of the alternative can end, and the least and the most that it takes.
  let ends: u64 = 1n;
  let widths: [u32, u32] = [0, 0];
  let hasSlash: boolean = false;
  let at: usize = first;
  for (;;) {
    if (at >= glob.length) return null;
    const ch_ = glob[at];
    at++;
    if (IS_TEXT[ch_] || ch_ === ch("/") || ch_ === ch("?") || ch_ === ch("[")) {
      let classEnd: usize = 0;
      if (ch_ === ch("/") && (!isCommitted || depth > 0)) return null;
      if (ch_ === ch("/")) {
        hasSlash = true;
      } else {
        if (ch_ === ch("?") && at < glob.length && glob[at] === ch("(")) return null;
        if (ch_ === ch("[")) {
          const found2 = asciiClass(true, glob, at - 1, 0);
          if (found2 === null) return null;
          const [, close, isRegular] = found2;
          if (!isRegular) return null;
          classEnd = close + 1;
        }
      }
      let from: u64 = ends;
      let to: u64 = 0n;
      while (from !== 0n) {
        const len = ctz64(from);
        from &= from - 1n;
        if (len >= window.length) {
          if (len < rest.length) return null;
          continue;
        }
        const found2 = window[len];
        let isSame: boolean;
        if (ch_ === ch("/")) {
          isSame = isSeparator(found2);
        } else {
          if ((ch_ === ch("?") || ch_ === ch("[")) && found2 >= 128) return null;
          if (ch_ === ch("?")) {
            isSame = !isSeparator(found2);
          } else if (ch_ === ch("[")) {
            const found3 = asciiClass(false, glob, at - 1, found2);
            if (found3 === null) return null;
            isSame = found3[0];
          } else {
            isSame = found2 === ch_;
          }
        }
        if (isSame) to |= wrapU64(2n << u64(len));
      }
      ends = to;
      widths = [widths[0] + 1, widths[1] + 1];
      if (ch_ === ch("[")) at = classEnd;
      continue;
    }
    const level = levels[depth];
    const [separator2, closer2] = depth === 0 ? [separator, closer] : [ch(","), ch("}")];
    if (ch_ === separator2 || ch_ === closer2) {
      level.ends |= ends;
      level.widths = [Math.min(level.widths[0], widths[0]), Math.max(level.widths[1], widths[1])];
      if (ch_ === separator2) {
        level.hasSeparator = true;
        ends = level.starts;
        widths = [0, 0];
        continue;
      }
      // With one alternative it may be a sequence like `{1..3}`.
      if (!level.hasSeparator) return null;
      ends = level.ends;
      widths = [level.before[0] + level.widths[0], level.before[1] + level.widths[1]];
      if (depth === 0) break;
      depth--;
    } else if (ch_ === ch("{") && closer2 === ch("}")) {
      depth++;
      if (depth >= levels.length) return null;
      levels[depth].become(new Level(ends, 0n, widths, [0xffffffff, 0], false));
      widths = [0, 0];
    } else {
      return null;
    }
  }
  const after = at;
  const shortest = widths[0];
  let taken: usize | null = null;
  let lens: u64 = ends;
  if (after >= glob.length) {
    if (rest.length < 64 && ((ends >> u64(rest.length)) & 1n) === 1n) taken = rest.length;
  } else if (after < glob.length && glob[after] === ch("/")) {
    while (lens !== 0n) {
      const len = ctz64(lens);
      lens &= lens - 1n;
      if (len >= rest.length || isSeparator(rest[len])) {
        if (taken !== null) return null;
        taken = len;
      }
    }
  } else {
    if (after < glob.length && hasSlash) return null;
    if (after < glob.length && widths[0] === widths[1] && widths[0] > 0) {
      taken = ends !== 0n ? shortest : null;
    } else if (
      after < glob.length &&
      glob[after] === ch("*") &&
      (after + 1 >= glob.length || (glob[after + 1] !== ch("*") && glob[after + 1] !== ch("(")))
    ) {
      // The `*` makes up for what a shorter alternative leaves.
      taken = ends !== 0n ? ctz64(ends) : null;
    } else {
      while (lens !== 0n) {
        const len = ctz64(lens);
        lens &= lens - 1n;
        let index: usize = 0;
        let fits: boolean;
        for (;;) {
          if (after + index < glob.length && (IS_PLAIN[glob[after + index]] || glob[after + index] >= 128)) {
            const wanted = glob[after + index];
            if (len + index >= rest.length || rest[len + index] !== wanted) {
              fits = false;
              break;
            }
            index++;
          } else {
            fits = true;
            break;
          }
        }
        if (fits) {
          if (taken !== null) return null;
          taken = len;
        }
      }
    }
  }
  return taken !== null ? { kind: TakenKind.To, a: after >>> 0, b: pathIndex + (taken >>> 0) } : { kind: TakenKind.Nothing };
}
