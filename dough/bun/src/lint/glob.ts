"use on demand";
"use among threads";
import { Buf, concat, makeAsciiLowercase, orderOfBytes, stripPrefix, stripSuffix, twoBytes } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiAlphanumeric, isText, lower, startsWithText } from "../../rust/bytes.ts";
import { USIZE_MAX } from "../../rust/core.ts";
import { isAsciiPunctuation, mappedBytes } from "../../rust/rare.ts";
import { Records } from "../../rust/records.ts";
import { Vec, filled, pinned, vecOf } from "../../rust/vec.ts";
import { ch, letters } from "dough";
import { wtf8ByteSequenceLength } from "../bun-core/index.ts";
import { containsChar, indexOfAny, split } from "../bun-core/string/immutable.ts";
import { trimJsWhitespace } from "../bun-core/string/immutable/whitespace.ts";
import { sortSlice_U8s } from "../collections/index-sort.ts";
import { Dots, classEnd, isSequence } from "../glob/matcher.ts";
import { Pattern } from "../glob/pattern.ts";
import { fileName, fromNative } from "./paths.ts";
import { VERIFY_WITH_PROCESSOR_TABLE } from "./tables.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";

/**
 * Marks the braces of every `{a}` group that has no comma and isn't a sequence like `{1..3}`.
 * Shells, minimatch and picomatch treat those braces as plain characters. Bun treats `{a}` as `a`.
 */
function literalBraces(pattern: Bytes): Vec<boolean> {
  const isLiteral = pinned(vecOf(filled(pattern.length, false)));
  // Open groups: the index of the `{`, and whether the group has a comma.
  const open = pinned(new Vec<[usize, boolean]>());
  let at: usize = 0;
  for (;;) {
    if (at >= pattern.length) break;
    const byte = pattern[at];
    switch (byte) {
      case ch("\\"):
        at++;
        break;
      case ch("["): {
        const end = classEnd(pattern, at);
        at = end !== null ? end - 1 : at;
        break;
      }
      case ch("{"):
        open.push([at, false]);
        break;
      case ch(","): {
        const last = open.length - 1;
        if (open.length > 0) open.room[last] = [open.room[last][0], true];
        break;
      }
      case ch("}"): {
        const x = open.length > 0 ? open.pop() : null;
        if (x !== null && !x[1]) {
          const start = x[0];
          if (!isSequence(cut(pattern, start + 1, at))) {
            isLiteral.room[start] = true;
            isLiteral.room[at] = true;
          }
        }
        break;
      }
    }
    at++;
  }
  return isLiteral.moved();
}

/**
 * Rewrites what minimatch and picomatch agree on:
 * - `{a}` keeps its braces.
 * - `\n` is the letter `n`. Bun reads `\n`, `\t`, `\r` and `\b` as control characters.
 *
 * With `isMinimatch`:
 * - A `*` that is a whole path segment needs at least one character, so `a/*` doesn't match `a/`.
 * - `a//b` is `a/b`.
 */
function common(pattern: Bytes, isMinimatch: boolean, out: Pinned<Buf>): void {
  const isLiteral = pinned(literalBraces(pattern));
  let at: usize = 0;
  for (;;) {
    const at2 = at;
    if (at2 >= pattern.length) break;
    const byte = pattern[at2];
    const before = at >= 1 ? pattern[at - 1] : null;
    matched: {
      switch (byte) {
        case ch("\\"): {
          const at2 = at + 1;
          done: {
            if (at2 < pattern.length) {
              const escaped = pattern[at2];
              if (isAsciiAlphanumeric(escaped)) {
                out.push(escaped);
                break done;
              }
            }
            if (at2 < pattern.length) {
              const escaped = pattern[at2];
              out.add(twoBytes(ch("\\"), escaped));
            } else {
              out.push(ch("\\"));
            }
          }
          at += 2;
          continue;
        }
        case ch("["): {
          const end = classEnd(pattern, at);
          if (end !== null) {
            out.add(cut(pattern, at, end));
            at = end;
            continue;
          }
          out.push(byte);
          break matched;
        }
        case ch("{"):
        case ch("}"):
          if (isLiteral.room[at]) {
            out.add(twoBytes(ch("\\"), byte));
            break matched;
          }
          break;
        case ch("/"):
          if (isMinimatch && before === ch("/")) break matched;
          break;
        case ch("*"):
          if (isMinimatch && (before === null || (before !== null && before === 47))) {
            const at2 = at + 1;
            if (at2 >= pattern.length || (at2 < pattern.length && pattern[at2] === 47)) {
              out.addShort(0x2a3fn, 2);
              break matched;
            }
          }
          break;
      }
      out.push(byte);
    }
    at++;
  }
}

/** Converts a minimatch pattern. `Minimatch` handles a leading `!` or `#` and the options. */
export function fromMinimatch(pattern: Bytes): Buf {
  "use inline";
  const out = pinned(new Buf(pattern.length + 4));
  common(pattern, true, out);
  return out.moved();
}

/** Returns the index after each path segment of `pattern` that ends outside of all groups. */
function segmentEnds(pattern: Bytes): Vec<usize> {
  const ends = pinned(new Vec<usize>());
  let at: usize = 0;
  let depth: usize = 0;
  for (;;) {
    if (at >= pattern.length) break;
    const byte = pattern[at];
    switch (byte) {
      case ch("\\"):
        at++;
        break;
      case ch("["): {
        const end = classEnd(pattern, at);
        at = end !== null ? end - 1 : at;
        break;
      }
      case ch("{"):
      case ch("("):
        depth++;
        break;
      case ch("}"):
      case ch(")"):
        depth = Math.max(depth - 1, 0);
        break;
      case ch("/"):
        if (depth === 0) {
          ends.push(at);
          break;
        }
        break;
    }
    at++;
  }
  ends.push(pattern.length);
  return ends.moved();
}

/** The minimatch options that the supported plugins can pass. */
export class MinimatchOptions implements Value {
  constructor(
    readonly dot: boolean,
    readonly nocomment: boolean,
    readonly nonegate: boolean,
    readonly flipNegate: boolean,
    readonly matchBase: boolean,
    readonly nocase: boolean,
    readonly noext: boolean,
    /** minimatch 3 trims the pattern, and on Windows it reads `\` in a pattern as a separator. Later versions do neither. */
    readonly isVersion3: boolean,
  ) {}

  static default(): MinimatchOptions {
    "use inline";
    return new MinimatchOptions(
      /* dot */ false,
      /* nocomment */ false,
      /* nonegate */ false,
      /* flipNegate */ false,
      /* matchBase */ false,
      /* nocase */ false,
      /* noext */ false,
      /* isVersion3 */ false,
    );
  }
}

/** `new Minimatch(pattern, options)` */
export class Minimatch implements Value {
  constructor(
    /** The pattern without its leading `!`s. `null` for a `#` comment, which matches nothing. */
    readonly pattern: Pinned<Pattern> | null,
    readonly isNegated: boolean,
    /** For a negated pattern `a/b/c`: `a`, `a/b` and `a/b/c`. See `Minimatch.mayMatchInside`. */
    readonly prefixes: Pinned<Records<Pattern>>,
    /** `matchBase` is set and the pattern has no `/`, so it only looks at the file name. */
    readonly matchesFileName: boolean,
    /** `nocase` is set. The pattern is already lower case. */
    readonly foldsCase: boolean,
  ) {}

  static with(source: Bytes, options: MinimatchOptions): Minimatch {
    const source2 = options.isVersion3 ? pinned(fromNative(trimJsWhitespace(source))) : pinned(Buf.of(source));
    if (options.nocase) makeAsciiLowercase(source2.bytes());
    let bangs: usize;
    if (options.nonegate) {
      bangs = 0;
    } else {
      let count = 0;
      for (const item of source2.bytes()) {
        if (item !== ch("!")) break;
        count++;
      }
      bangs = count;
    }
    let text: Pinned<Buf> = fromMinimatch(cut(source2.room, bangs, source2.length));
    if (options.noext) text = withoutGroups(text.bytes());
    // A leading `!` is only still here with `nonegate`. It's then a literal character, unless it starts an extglob
    // like `!(a)`.
    if (startsWithText(text.bytes(), "!") && !(1 < text.length && text.room[1] === ch("("))) text.insert(0, ch("\\"));
    const isNegated = bangs % 2 === 1 && !options.flipNegate;
    const all = segmentEnds(text.bytes()).all();
    let pattern: Pinned<Pattern> | null;
    if (options.nocomment || !startsWithText(source2.bytes(), "#")) {
      const text2 = text.bytes();
      pattern = options.dot ? Pattern.withDots(text2, Dots.SkipTraversal) : Pattern.withDots(text2, Dots.Hide);
    } else {
      pattern = null;
    }
    const prefixes = pinned(new Records<Pattern>());
    for (const item of all) {
      if (!isNegated) continue;
      const text2 = cut(text.room, 0, item);
      prefixes.push(options.dot ? Pattern.withDots(text2, Dots.SkipTraversal) : Pattern.withDots(text2, Dots.Hide));
    }
    return new Minimatch(
      pattern,
      isNegated,
      prefixes,
      /* matchesFileName */ options.matchBase && !containsChar(source2.bytes(), ch("/")),
      /* foldsCase */ options.nocase,
    );
  }

  /** `minimatch(path, pattern)` with minimatch 3, which eslint-plugin-import and eslint-plugin-react use. */
  static new(pattern: Bytes): Minimatch {
    "use inline";
    return Minimatch.with(
      pattern,
      new MinimatchOptions(
        /* dot */ false,
        /* nocomment */ false,
        /* nonegate */ false,
        /* flipNegate */ false,
        /* matchBase */ false,
        /* nocase */ false,
        /* noext */ false,
        /* isVersion3 */ true,
      ),
    );
  }

  /** `path` uses `/` as its separator. */
  matches(path: Bytes): boolean {
    const pattern = this.pattern;
    if (pattern === null) return false;
    const path2: Cow<Bytes, Pinned<Buf>> = this.foldsCase
      ? { kind: CowKind.Owned, value: mappedBytes(path, lower) }
      : { kind: CowKind.Borrowed, value: path };
    // `a` also matches `a/`.
    const withoutSlash = stripSuffix(cowDeref_U8s(path2), "/");
    const hit = this.matchesFileName
      ? pattern.matches(fileName(cowDeref_U8s(path2)))
      : pattern.matches(cowDeref_U8s(path2)) || (withoutSlash !== null && pattern.matches(withoutSlash));
    return hit !== this.isNegated;
  }

  /** `match(directory, true)`, minimatch's partial match. ESLint only enters a directory if this returns true. */
  mayMatchInside(directory: Bytes): boolean {
    // A partial match means the directory matches the first segments of the pattern. `Pattern.mayMatchInside` may say
    // yes too often, which is fine unless the answer is negated.
    const it = this.pattern;
    return (
      it !== null &&
      (this.isNegated ? !this.prefixes.all().some(x => x.matches(directory)) : it.matches(directory) || it.mayMatchInside(directory))
    );
  }
}

/** Escapes every `(` that isn't escaped yet, so that none of `?(` `*(` `+(` `@(` `!(` starts a group. */
function withoutGroups(pattern: Bytes): Buf {
  const out = pinned(new Buf(pattern.length + 2));
  let rest = pattern;
  for (;;) {
    const left = rest;
    if (left.length > 0) rest = cut(left, 1);
    if (left.length === 0) break;
    const byte = left[0];
    if (byte === ch("\\")) {
      out.push(byte);
      const left = rest;
      if (left.length > 0) rest = cut(left, 1);
      if (left.length > 0) out.push(left[0]);
    } else if (byte === ch("(")) {
      out.addShort(0x285cn, 2);
    } else {
      out.push(byte);
    }
  }
  return out.moved();
}

/**
 * Converts `1..3` from inside braces the way picomatch does. It builds the regex class `[1-3]` from the sorted parts.
 * If that class is invalid, the text matches literally, without the braces.
 * Returns `null` unless the parts are letters, digits and `-`.
 */
function picomatchRange(rangeText: Bytes): Pinned<Buf> | null {
  const iterator = split(rangeText, letters(".."));
  const parts = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) parts.push(next);
  if (parts.length < 2 || !parts.all().every(x => x.length !== 0 && x.every(x => isAsciiAlphanumeric(x) || x === ch("-")))) return null;
  const literalText = pinned(new Buf());
  let isFirst = true;
  for (const part of parts.all()) {
    if (!isFirst) literalText.addShort(0x2e2en, 2);
    isFirst = false;
    literalText.add(part);
  }
  sortSlice_U8s(parts.all());
  const class_ = pinned(new Buf());
  let isFirst2 = true;
  for (const part of parts.all()) {
    if (!isFirst2) class_.push(ch("-"));
    isFirst2 = false;
    class_.add(part);
  }
  // `b-a` is a syntax error in a regex class.
  let at: usize = 0;
  while (at < class_.length) {
    const from = at + 1;
    const to = at + 3;
    if (from <= to && to <= class_.length && to - from === 2 && class_.room[from] === ch("-")) {
      const to2 = class_.room[from + 1];
      if (class_.room[at] > to2) return literalText;
    }
    if (from <= to && to <= class_.length && to - from === 2 && class_.room[from] === ch("-")) at += 3;
    else at++;
  }
  return concat(letters("["), class_.bytes(), letters("]"));
}

/** How Prettier hands a pattern to its matcher. */
export const enum Picomatch {
  /** `micromatch.isMatch`, used for `overrides`. `{1..3}` becomes the class `[1-3]`. */
  Micromatch,
  /** fast-glob, used for command line arguments. It expands braces first, so `{1..3}` is 1, 2 and 3. */
  FastGlob,
}

/**
 * Converts a picomatch pattern:
 * - A leading `./` is dropped.
 * - `(a|b)` is a group even without a prefix, so it becomes `@(a|b)`.
 * - `[id]` matches one of its characters or the literal text `[id]`, unless it contains a regex special character.
 * - `[!a]` is only a negated class for fast-glob. micromatch reads it as the characters `!` and `a`.
 * - `a/**` also matches `a` itself.
 */
export function fromPicomatch(pattern: Bytes, how: Picomatch): Buf {
  const pattern2 = stripPrefix(pattern, "./") ?? pattern;
  const before = stripSuffix(pattern2, "/**");
  let body: Bytes;
  let isDeep: boolean;
  if (before !== null && before.length !== 0 && !isText(before, "*")) {
    body = before;
    isDeep = true;
  } else {
    body = pattern2;
    isDeep = false;
  }
  const grouped = pinned(new Buf(pattern2.length + 8));
  let at: usize = 0;
  for (;;) {
    if (at >= body.length) break;
    const byte = body[at];
    let len: usize;
    if (byte === ch("\\")) {
      len = 2;
    } else if (byte === ch("[")) {
      const end = classEnd(body, at);
      len = end !== null ? end - at : 1;
    } else {
      len = 1;
    }
    if (byte === ch("{") && how === Picomatch.Micromatch) {
      const close = indexOfAny(cut(body, at + 1), letters("{},"));
      if (close !== null && body[at + 1 + close] === ch("}")) {
        const range = picomatchRange(cut(body, at + 1, at + 1 + close));
        if (range !== null) {
          grouped.add(range.bytes());
          at += close + 2;
          continue;
        }
      }
    }
    if (byte === ch("[") && len > 2) {
      const inside = cut(body, at + 1, at + len - 1);
      if (!(how === Picomatch.FastGlob && startsWithText(inside, "!"))) {
        const isAlsoLiteral = indexOfAny(inside, letters("-*+?.^${}(|)[]\\/")) === null;
        if (isAlsoLiteral) {
          grouped.addShort(0x5b5c2840n, 4);
          for (const it of inside) {
            if (isAsciiPunctuation(it)) grouped.push(ch("\\"));
            grouped.push(it);
          }
          grouped.addShort(0x7c5d5cn, 3);
        }
        // Move a leading `!` to the end, where it's a plain member of the class.
        let count = 0;
        for (const item of inside) {
          if (item !== ch("!")) break;
          count++;
        }
        if (count === inside.length) grouped.addShort(0x215cn, 2);
        else grouped.add(concat(letters("["), cut(inside, count), cut(inside, 0, count), letters("]")).bytes());
        if (isAlsoLiteral) grouped.push(ch(")"));
        at += len;
        continue;
      }
    }
    if (
      byte === ch("(") &&
      !(
        grouped.length > 0 &&
        (grouped.room[grouped.length - 1] === 63 ||
          grouped.room[grouped.length - 1] === 42 ||
          grouped.room[grouped.length - 1] === 43 ||
          grouped.room[grouped.length - 1] === 64 ||
          grouped.room[grouped.length - 1] === 33)
      ) &&
      containsChar(cut(body, at), ch(")"))
    )
      grouped.push(ch("@"));
    grouped.add(cut(body, at, Math.min(at + len, body.length)));
    at += len;
  }
  const out = pinned(new Buf(grouped.length + 8));
  common(grouped.bytes(), false, out);
  if (isDeep) out.addShort(0x7d2a2a2f2c7bn, 6);
  return out.moved();
}

/** Appends `c` to a class, escaped if it's special there. */
function pushClassMember(pattern: Pinned<Buf>, c: Bytes): void {
  if (
    (c.length === 1 && c[0] === ch("\\")) ||
    (c.length === 1 && c[0] === ch("]")) ||
    (c.length === 1 && c[0] === ch("[")) ||
    (c.length === 1 && c[0] === ch("-")) ||
    (c.length === 1 && c[0] === ch("^")) ||
    (c.length === 1 && c[0] === ch("!"))
  )
    pattern.push(ch("\\"));
  pattern.add(c);
}

/**
 * globset's `parseClass` for the class that starts at `open`. It has no escapes, and a `]` or `-` right after the `[`
 * is a member. Appends the class to `pattern` and returns the index after the `]`. `Ok(None)` means the class isn't
 * closed, and `Err` means it has a reversed range like `z-a`.
 */
export function fromGlobsetClass(
  globsetPattern: Bytes,
  open: usize,
  hasLiteralSeparator: boolean,
  pattern: Pinned<Buf>,
): usize | null | undefined {
  const class_ = pinned(Buf.of(VERIFY_WITH_PROCESSOR_TABLE));
  let at: usize = open + 1;
  if (at < globsetPattern.length && (globsetPattern[at] === 33 || globsetPattern[at] === 94)) {
    class_.push(ch("!"));
    // With `literal_separator`, a class never matches `/`.
    if (hasLiteralSeparator) class_.push(ch("/"));
    at++;
  }
  let isFirst: boolean = true;
  let isInRange: boolean = false;
  let last = NOTHING;
  for (;;) {
    if (at >= globsetPattern.length) return null;
    const byte = globsetPattern[at];
    const len = Math.min(wtf8ByteSequenceLength(byte), globsetPattern.length - at);
    const c = cut(globsetPattern, at, at + len);
    at += len;
    if (c.length === 1 && c[0] === ch("]") && !isFirst) break;
    if (c.length === 1 && c[0] === ch("-") && !isFirst && !isInRange) {
      isInRange = true;
    } else if (isInRange) {
      if (orderOfBytes(c, last) < 0) return undefined;
      class_.push(ch("-"));
      pushClassMember(class_, c);
      isInRange = false;
    } else {
      pushClassMember(class_, c);
      last = c;
    }
    isFirst = false;
  }
  if (isInRange) class_.addShort(0x2d5cn, 2);
  class_.push(ch("]"));
  pattern.add(class_.bytes());
  return at;
}

/** globset drops empty alternatives, so `{a,}` is `a`. Removes them from a converted pattern. */
export function withoutEmptyAlternatives(pattern: Bytes): Buf {
  const out = pinned(new Buf(pattern.length));
  let at: usize = 0;
  let depth: usize = 0;
  // Length of `out` right after the latest `{` or `,` of a group.
  let alternativeStart: usize = USIZE_MAX;
  for (;;) {
    if (at >= pattern.length) break;
    const byte = pattern[at];
    let len: usize;
    if (byte === ch("\\")) {
      len = 2;
    } else if (byte === ch("[")) {
      const end = classEnd(pattern, at);
      len = end !== null ? end - at : 1;
    } else {
      len = 1;
    }
    matched: {
      switch (byte) {
        case ch("{"):
          depth++;
          out.push(byte);
          alternativeStart = out.length;
          break matched;
        case ch(","):
          if (depth > 0) {
            if (alternativeStart !== out.length) out.push(byte);
            alternativeStart = out.length;
            break matched;
          }
          break;
        case ch("}"):
          if (depth > 0) {
            depth--;
            if (alternativeStart === out.length && endsWithText(out.bytes(), ",")) out.length > 0 ? out.pop() : null;
            out.push(byte);
            break matched;
          }
          break;
      }
      out.add(cut(pattern, at, Math.min(at + len, pattern.length)));
    }
    at += len;
  }
  return out.moved();
}
