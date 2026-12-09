import { ch, i64, validUtf8, wrapU64 } from "dough";
import { Parts, isAsciiDigit, isAsciiLetter, startsWith, startsWithText } from "../rust/bytes.ts";
import { countWhile } from "../rust/core.ts";
import { checkedAbsI64, parseI64 } from "../rust/numbers.ts";
import { Dots } from "./matcher.ts";
import { Choice, classHas } from "./groups.ts";
import { Parsed, Segment, decodeRuneAt } from "./parsed.ts";
import { IS_PLAIN } from "./tables.ts";

/** One alternative of a group. */
export class Alternative implements Value {
  constructor(
    readonly start: u32,
    /** Index of the `,`, `|`, `}` or `)` after it. */
    readonly end: u32,
    /** Index in [`Parsed::alternatives`] of the group's next alternative. Out of range for the last one. */
    readonly next: u32,
    /** On a group's first alternative, the index of the closing `}` or `)`. 0 means the group is unclosed and therefore literal. */
    readonly close: u32,
    /** On a group's first alternative. */
    readonly choice: Choice,
  ) {}

  /** Cheap check on the first character. Most alternatives start with a literal that the path doesn't continue with. */
  mayStartAt(glob: Uint8Array, path: Uint8Array, pathIndex: u32): boolean {
    "use inline";
    const first = glob[this.start];
    if (this.start === this.end) return true;
    if (pathIndex < path.length && IS_PLAIN[first]) {
      const found = path[pathIndex];
      return found === first;
    }
    if (pathIndex < path.length && first === ch("[")) {
      const c = decodeRuneAt(path, pathIndex)[0];
      const found2 = classHas(glob, this.start, c);
      return found2 === null || found2 !== false;
    }
    if (pathIndex < path.length) return true;
    return !IS_PLAIN[first];
  }

  /** The same check on the literal bytes that the alternative starts with. */
  mayGoOnAt(glob: Uint8Array, path: Uint8Array, pathIndex: u32): boolean {
    "use inline";
    const text = glob.subarray(this.start, this.end);
    const literal = countWhile(text, it => IS_PLAIN[it]);
    return startsWith(path, text.subarray(0, literal), pathIndex);
  }

  /** On a group's first alternative: whether the group is a `?(a)`. */
  isOptional(glob: Uint8Array): boolean {
    "use inline";
    return glob[this.start - 1] === ch("(") && glob[this.start - 2] === ch("?");
  }
}

/** Value of `next` that marks the inside of a sequence like `{1..3}`. */
export const ALTERNATIVE_IS_SEQUENCE = 0xffffffff - 1;

/** The inside of a brace sequence as in bash: `1..3`, `01..10`, `9..1..2`, `a..e`. */
export class Sequence implements Value {
  constructor(
    readonly from: i64,
    readonly to: i64,
    /** At least 1. */
    readonly step: i64,
    readonly of: SequenceOf,
  ) {}

  /** No number or letter of the sequence is written with more bytes. */
  longest(): u32 {
    const of = this.of;
    if (of.kind === SequenceOfKind.Letters) return 1;
    const longest = of.longest;
    return longest;
  }

  static read(written: Uint8Array): Sequence | null {
    const parts = new Parts(written, "..");
    const from = parts.next();
    if (from === null) return null;
    const to = parts.next();
    if (to === null) return null;
    const step = parts.next();
    if (parts.next() !== null) return null;
    const number = (text: Uint8Array): i64 | null => {
      const digits = startsWithText(text, "-") ? text.subarray(1) : text;
      const isNumber = digits.length !== 0 && digits.every(x => isAsciiDigit(x));
      const found4 = validUtf8(text);
      if (found4 === null || !isNumber) return null;
      return parseI64(found4);
    };
    const isPadded = (text: Uint8Array): boolean => {
      const unwrapOr = startsWithText(text, "-") ? text.subarray(1) : text;
      if (2 <= unwrapOr.length && unwrapOr[0] === ch("0") && isAsciiDigit(unwrapOr[1])) return true;
      return false;
    };
    let step2: i64;
    if (step !== null) {
      const found4 = number(step);
      if (found4 === null) return null;
      const found5 = checkedAbsI64(found4);
      if (found5 === null) return null;
      step2 = found5 > 1n ? found5 : 1n;
    } else {
      step2 = 1n;
    }
    if (1 === from.length && 1 === to.length && isAsciiLetter(from[0]) && isAsciiLetter(to[0])) {
      const from2 = from[0];
      const to2 = to[0];
      return new Sequence(i64(from2), i64(to2), step2, { kind: SequenceOfKind.Letters });
    }
    const found4 = number(from);
    if (found4 === null) return null;
    const found5 = number(to);
    if (found5 === null) return null;
    const it2 = isPadded(from) || isPadded(to);
    return new Sequence(found4, found5, step2, {
      kind: SequenceOfKind.Numbers,
      width: it2 ? Math.max(from.length, to.length) : 0,
      longest: Math.max(from.length, to.length) >>> 0,
    });
  }

  hasValue(value: i64): boolean {
    return (
      value >= (this.from < this.to ? this.from : this.to) &&
      value <= (this.from > this.to ? this.from : this.to) &&
      wrapU64(value > this.from ? wrapU64(value) - wrapU64(this.from) : wrapU64(this.from) - wrapU64(value)) % wrapU64(this.step) === 0n
    );
  }

  /** bash expands the `\` in a range like `{A..z}` to nothing. */
  hasNothing(): boolean {
    const of = this.of;
    return of.kind === SequenceOfKind.Letters && this.hasValue(i64(ch("\\")));
  }

  /** Returns true if `text` is spelled exactly like one of the sequence's values. */
  has(text: Uint8Array): boolean {
    const of = this.of;
    if (of.kind !== SequenceOfKind.Numbers) return text[0] !== ch("\\") && this.hasValue(i64(text[0]));
    const width = of.width;
    const digits = startsWithText(text, "-") ? text.subarray(1) : text;
    // The second check only saves time: what follows would come to the same.
    if (digits.length === 0 || (digits[0] === ch("0") && digits.length > 1 && text.length !== width)) return false;
    const zeros = Math.min(
      countWhile(digits, it => it === ch("0")),
      digits.length - 1,
    );
    const it = validUtf8(text);
    if (it === null) return false;
    const found = parseI64(it);
    if (found === null) return false;
    return (
      this.hasValue(found) && (found !== 0n || digits.length >= text.length) && (zeros === 0 ? text.length >= width : text.length === width)
    );
  }
}

const enum SequenceOfKind {
  Letters,
  /**
   * `width` is the zero-padded length if either bound has a leading zero, otherwise 0.
   * `longest` is the length of the longer bound as written.
   */
  Numbers,
}
type SequenceOf =
  { readonly kind: SequenceOfKind.Letters } | { readonly kind: SequenceOfKind.Numbers; readonly width: usize; readonly longest: u32 };

/** Whether `written` is the inside of a sequence like `{1..3}`. */
export function isSequence(written: Uint8Array): boolean {
  return Sequence.read(written) !== null;
}

/** What [`match_prepared`] knows about a pattern. It's found out when a match first needs it, and kept. */
export class Shape {
  constructor(
    /** Empty until a match needs it, so that a shape costs next to nothing to make and to drop. */
    public known: Known | null,
    /** How many matches the loop has decided, or one of the two constants. */
    public uses: u8,
  ) {}

  /** `glob` is the pattern that the shape will be used with. */
  static of(glob: Uint8Array): Shape {
    return new Shape(null, 0);
  }

  getKnown(): Known {
    if (this.known === null) this.known = new Known(null, undefined);
    return this.known!;
  }

  /** The pattern's groups, if they have been read. */
  parsedSoFar(): Parsed | null {
    "use inline";
    const found = this.known;
    if (found === null) return null;
    return found.parsed;
  }

  /** Counts a match that is left to the loop. `uses` is the count so far. */
  count(glob: Uint8Array, uses: u8): void {
    "use inline";
    if (uses < SHAPE_WALKS_AFTER) {
      this.uses = uses + 1;
      return;
    }
    if (uses === SHAPE_WALKS_AFTER) {
      this.parse(glob);
      return;
    }
  }

  parsed(glob: Uint8Array): Parsed {
    "use inline";
    const parsed = this.parsedSoFar();
    return parsed !== null ? parsed : this.parse(glob);
  }

  parse(glob: Uint8Array): Parsed {
    "use noinline";
    const uses = this.uses;
    if (this.getKnown().parsed === null) {
      const parsed2 = Parsed.create();
      parsed2.read(glob);
      parsed2.isMatchedOften = uses === SHAPE_WALKS_AFTER;
      parsed2.text = parsed2.textOf(glob);
      this.getKnown().parsed = parsed2;
    }
    const parsed = this.getKnown().parsed!;
    if (!parsed.mayWalk(Dots.Match)) {
      this.uses = SHAPE_NEVER_WALKS;
    } else if (parsed.hasGroup || uses === SHAPE_WALKS_AFTER) {
      this.uses = SHAPE_WALKS;
    }
    return parsed;
  }
}

class Known {
  constructor(
    public parsed: Parsed | null,
    /** See [`Groups::segment_at`]. */
    public segment: Segment | null | undefined,
  ) {}
}

/**
 * From now on a [`Walk`] decides. That's the case if the loop can't, or if the pattern is regular, so that both give the same
 * answers, and has been matched often enough to make up for the cost of a [`Program`] and a [`Cache`].
 */
export const SHAPE_WALKS = 255;

/** The pattern isn't regular, or it's so plain that the loop is as fast. */
const SHAPE_NEVER_WALKS = 255 - 1;

const SHAPE_WALKS_AFTER = 32;
