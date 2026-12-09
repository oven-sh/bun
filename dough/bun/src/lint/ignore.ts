"use on demand";
"use among threads";
import { Buf, concat, makeAsciiLowercase, orderOfBytes, stripPrefix, stripSuffix, trimAsciiEnd, twoBytes } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiAlphanumeric, isText, kept, lower, startsWithText } from "../../rust/bytes.ts";
import { Ref, orderOf } from "../../rust/core.ts";
import { isAsciiCode, orderOfOptions } from "../../rust/formatting.ts";
import { isAscii } from "../../rust/highway.ts";
import { defined } from "../../rust/pointers.ts";
import { mappedBytes } from "../../rust/rare.ts";
import { beginOnce, endOnce } from "../../rust/threads.ts";
import { Vec, only, pinned } from "../../rust/vec.ts";
import { addressOfElement, bitOf, catchUp, ch, letters, subarray } from "dough";
import { handleOom } from "../bun-core/global.ts";
import {
  contains,
  containsChar,
  immutableLastIndexOfChar,
  indexOfAny,
  indexOfCharUsize,
  split,
  splitOnceChar,
} from "../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimUnicodeWhitespaceEnd } from "../bun-core/string/immutable/whitespace.ts";
import { StringHashMap } from "../collections/array-hash-map.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { matchOn } from "../glob/matcher.ts";
import { Candidate, Pattern } from "../glob/pattern.ts";
import { fromGlobsetClass, withoutEmptyAlternatives } from "./glob.ts";
import { Regex } from "./regex/index.ts";
import { ThrownValidatorSyntaxError } from "./regex/validator.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { LazyLock } from "../model/std/sync/lazy-lock.ts";

export class IgnoreOptions implements Value {
  constructor(
    /**
     * `{a,b}` means `a` or `b`, as in the `ignore` crate that oxlint and oxfmt use. Braces are literal for git and for the
     * npm package `ignore` that ESLint and Prettier use.
     */
    readonly hasBraces: boolean,
    /**
     * The package's `ignoreCase` (on by default), the crate's `caseInsensitive`, git's `core.ignorecase`.
     * Only ASCII is folded.
     */
    readonly ignoresCase: boolean,
  ) {}
}

/** Result of the last matching line. */
export const enum Verdict {
  /** No line matched. */
  Unmentioned,
  Ignored,
  /** A `!` line matched. */
  Unignored,
}

class Rule implements Value {
  constructor(
    /** `null` if an index lookup alone proves a match, or if only `packageRule` can decide. */
    readonly pattern: Pinned<Pattern> | null,
    /** For the npm flavor, the line without its `!` and the package's regex for it, compiled on first use. */
    readonly packageRule: [Bytes, Lasting<(Pinned<Regex> | null | undefined)[]>] | null,
    /** The line also matches the ignore file's own directory, whose relative path is empty. `* /` does. */
    readonly matchesEmptyPath: boolean,
    /** `pattern` can't reproduce the package's behavior, so always use the regex. */
    readonly needsPackageRegex: boolean,
    readonly isNegated: boolean,
    readonly isForDirectories: boolean,
  ) {}
}

/** A parsed line. */
class Line implements Value {
  constructor(
    /** Matches paths relative to the ignore file's directory. */
    readonly pattern: Pinned<Buf>,
    /** Index in `pattern` where the line's own text starts. It's 3 if a `** /` was added because the line matches in any directory. */
    readonly textStart: usize,
    /** The line only matches relative to the ignore file's directory. */
    readonly isAnchored: boolean,
    readonly isNegated: boolean,
    readonly isForDirectories: boolean,
  ) {}
}

/**
 * Parses a line for git and the npm package. Only called for lines that `parsesLikePackage` accepts.
 * Returns `null` for a comment or a blank line.
 */
function parsePlain(line: Bytes, ignoresCase: boolean): Line | null {
  let stripped = trimAsciiEnd(line);
  if (startsWithText(stripped, "#")) return null;
  const isNegated = startsWithText(stripped, "!");
  stripped = cut(stripped, bitOf(isNegated));
  const isForDirectories = stripped.length > 1 && endsWithText(stripped, "/");
  stripped = cut(stripped, 0, stripped.length - bitOf(isForDirectories));
  // A `/` anchors the line to the ignore file's directory. A leading `**/` undoes that.
  let isAnchored = containsChar(stripped, ch("/"));
  stripped = stripPrefix(stripped, "/") ?? stripped;
  for (;;) {
    const rest = stripPrefix(stripped, "**/");
    if (rest === null) break;
    stripped = rest;
    isAnchored = false;
  }
  if (stripped.length === 0) return null;
  const pattern = pinned(new Buf(stripped.length + 4));
  if (!isAnchored) pattern.addShort(0x2f2a2an, 3);
  const textStart = pattern.length;
  for (let at = 0; at < stripped.length; at++) {
    const byte = stripped[at];
    if (byte === ch("{") || byte === ch("}") || byte === ch("(")) pattern.add(twoBytes(ch("\\"), byte));
    else if (byte === ch("!") && at === 0 && isAnchored) pattern.addShort(0x215cn, 2);
    else pattern.push(byte);
  }
  if (ignoresCase) makeAsciiLowercase(pattern.bytes());
  return new Line(pattern, textStart, isAnchored, isNegated, isForDirectories);
}

/**
 * globset matches bytes, so `?` is one byte of a multi-byte character, while Bun matches code points.
 * Giving every non-ASCII byte its own code point, in the pattern and in the path, makes the two agree.
 */
function oneCodePointPerByte(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (isAscii(text)) return { kind: CowKind.Borrowed, value: text };
  const spread = pinned(new Buf(text.length * 2));
  for (const byte of text) {
    if (isAsciiCode(byte)) spread.push(byte);
    else spread.add(twoBytes(192 | (byte >> 6), 128 | (byte & 63)));
  }
  return { kind: CowKind.Owned, value: spread };
}

/**
 * Parses a line like `GitignoreBuilder::addLine` of the `ignore` crate 0.4 and converts its globset pattern.
 * Returns `Ok(None)` for a comment or a blank line and `Err` for a line the crate rejects: an unbalanced group, a trailing `\`
 * or a reversed range like `z-a`.
 */
function parseForCrate(line: Bytes, ignoresCase: boolean): Line | null | undefined {
  if (startsWithText(line, "#")) return null;
  let stripped: Bytes = endsWithText(line, "\\ ") ? line : trimUnicodeWhitespaceEnd(line);
  if (stripped.length === 0) return null;
  let isNegated: boolean = false;
  let isAnchored: boolean = false;
  if (startsWithText(stripped, "\\!") || startsWithText(stripped, "\\#")) {
    stripped = cut(stripped, 1);
  } else {
    const rest = stripPrefix(stripped, "!");
    if (rest !== null) {
      stripped = rest;
      isNegated = true;
    }
    const rest2 = stripPrefix(stripped, "/");
    if (rest2 !== null) {
      stripped = rest2;
      isAnchored = true;
    }
  }
  let isForDirectories: boolean = false;
  const rest = stripSuffix(stripped, "/");
  if (rest !== null) {
    isForDirectories = true;
    // A `\` that escapes the trailing `/` is removed with it.
    stripped = stripSuffix(rest, "\\") ?? rest;
  }
  const more = containsChar(stripped, ch("/"));
  isAnchored ||= more;
  for (;;) {
    const rest = stripPrefix(stripped, "**/");
    if (rest === null) break;
    stripped = rest;
    isAnchored = false;
  }
  // Nothing is left of a line like `!` or `**/`. It matches everything.
  if (stripped.length === 0 && !isAnchored) stripped = letters("**");
  const pattern = pinned(new Buf(stripped.length + 8));
  if (!isAnchored && !isText(stripped, "**")) pattern.addShort(0x2f2a2an, 3);
  const textStart = pattern.length;
  let at: usize = 0;
  let depth: usize = 0;
  let hasUnclosedClass: boolean = false;
  for (;;) {
    if (at >= stripped.length) break;
    const byte = stripped[at];
    at++;
    arm: {
      switch (byte) {
        case ch("\\"): {
          if (at >= stripped.length) return undefined;
          const escaped = stripped[at];
          at++;
          // Bun reads `\n` and friends as control characters. Here an escaped letter is just the letter.
          if (!isAsciiAlphanumeric(escaped)) pattern.push(ch("\\"));
          pattern.push(escaped);
          continue;
        }
        case ch("["):
          if (!hasUnclosedClass) {
            const end = fromGlobsetClass(stripped, at - 1, true, pattern);
            if (end === undefined) return undefined;
            if (end !== null) {
              at = end;
            } else {
              hasUnclosedClass = true;
              pattern.addShort(0x5b5cn, 2);
            }
            continue;
          }
          break arm;
        case ch("("):
          break arm;
        case ch("{"):
          depth++;
          pattern.push(byte);
          continue;
        case ch("}"):
          if (depth < 1) return undefined;
          depth -= 1;
          pattern.push(byte);
          continue;
        case ch("."): {
          if (at < stripped.length && stripped[at] === ch(".")) {
            // `{1..3}` isn't a sequence.
            pattern.addShort(0x2e5cn, 2);
            continue;
          }
          break;
        }
        case ch("!"):
          if (at === 1) {
            pattern.addShort(0x215cn, 2);
            continue;
          }
          break;
      }
      pattern.push(byte);
      continue;
    }
    pattern.add(twoBytes(ch("\\"), byte));
  }
  if (depth > 0) return undefined;
  const pattern2 = pinned(withoutEmptyAlternatives(pattern.bytes()));
  const codePointPerByte = oneCodePointPerByte(pattern2.bytes());
  const codePointPerBytePattern: Pinned<Buf> =
    codePointPerByte.kind === CowKind.Borrowed ? Buf.of(codePointPerByte.value) : codePointPerByte.value;
  // `a/**` matches everything inside `a` but not `a` itself.
  if (endsWithText(codePointPerBytePattern.bytes(), "/**")) codePointPerBytePattern.addShort(0x2a2fn, 2);
  if (ignoresCase) makeAsciiLowercase(codePointPerBytePattern.bytes());
  return new Line(codePointPerBytePattern, textStart, isAnchored, isNegated, isForDirectories);
}

/** `REPLACERS` from the npm package `ignore` 5.3.2. */
const REPLACERS: Pinned<LazyLock<Lasting<Pinned<Regex>[]>, Lasting<Pinned<Regex>[]> | null, Lasting<Pinned<Regex>[]>>> = new LazyLock<
  Lasting<Pinned<Regex>[]>,
  Lasting<Pinned<Regex>[]> | null,
  Lasting<Pinned<Regex>[]>
>(null, () => [
  pinned(Regex.literal("/^\\uFEFF/")),
  pinned(Regex.literal("/((?:\\\\\\\\)*?)(\\\\?\\s+)$/")),
  pinned(Regex.literal("/(\\\\+?)\\s/g")),
  pinned(Regex.literal("/[\\\\$.|*+(){^]/g")),
  pinned(Regex.literal("/(?!\\\\)\\?/g")),
  pinned(Regex.literal("/^\\//")),
  pinned(Regex.literal("/\\//g")),
  pinned(Regex.literal("/^\\^*\\\\\\*\\\\\\*\\\\\\//")),
  pinned(Regex.literal("/^(?=[^^])/")),
  pinned(Regex.literal("/\\\\\\/\\\\\\*\\\\\\*(?=\\\\\\/|$)/g")),
  pinned(Regex.literal("/(^|[^\\\\]+)(\\\\\\*)+(?=.+)/g")),
  pinned(Regex.literal("/\\\\\\\\\\\\(?=[$.|*+(){^])/g")),
  pinned(Regex.literal("/\\\\\\\\/g")),
  pinned(Regex.literal("/(\\\\)?\\[([^\\]/]*?)(\\\\*)($|\\])/g")),
  pinned(Regex.literal("/(?:[^*])$/")),
  pinned(Regex.literal("/(\\^|\\\\\\/)?\\\\\\*$/")),
]);

/** `REGEX_REGEXP_RANGE` */
const RANGE: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () => pinned(Regex.literal("/([0-z])-([0-z])/g")));

/**
 * The package's `makeRegex(pattern, ignoreCase)`. Each replacement runs on the output of the previous one.
 * Returns `null` where the package throws.
 */
function packageRegex(pattern: Bytes, ignoresCase: boolean): Pinned<Regex> | null {
  let source: Pinned<Buf> = Buf.of(pattern);
  const all = REPLACERS.deref_2();
  for (let step = 0; step < 16; step++) {
    const regex = all[step];
    const len = source.length;
    const replaced = regex.replaceWith(source.bytes(), (found, out) => {
      switch (step) {
        case 0:
          return;
        case 1:
          out.add(found.bytes(1));
          if (startsWithText(found.bytes(2), "\\")) {
            out.push(ch(" "));
            return;
          }
          return;
        case 2: {
          const backslashes = found.bytes(1);
          out.add(cut(found.bytes(1), 0, backslashes.length - (backslashes.length % 2)));
          out.push(ch(" "));
          return;
        }
        case 3:
          out.add(concat(letters("\\"), found.asBytes()).bytes());
          return;
        case 4:
          out.addShort(0x5d2f5e5bn, 4);
          return;
        case 5:
          out.push(ch("^"));
          return;
        case 6:
          out.addShort(0x2f5cn, 2);
          return;
        case 7:
          out.addText("^(?:.*\\/)?");
          return;
        case 8:
          // A `/` anywhere but at the end anchors the line to the directory.
          out.add(containsChar(cut(pattern, 0, Math.max(pattern.length - 1, 0)), ch("/")) ? letters("^") : letters("(?:^|\\/)"));
          return;
        case 9:
          out.add(found.end() < len ? letters("(?:\\/[^\\/]+)*") : letters("\\/.+"));
          return;
        case 10:
          out.add(concat(found.bytes(1), letters("[^\\/]*")).bytes());
          return;
        case 11:
        case 12:
          out.push(ch("\\"));
          return;
        case 13: {
          const range = found.bytes(2);
          const endEscape = found.bytes(3);
          const close = found.bytes(4);
          if (found.get(1) !== null) {
            const pairedEscapes = cut(endEscape, 0, endEscape.length - (endEscape.length % 2));
            out.add(concat(letters("\\["), range, pairedEscapes, close).bytes());
            return;
          }
          if (isText(close, "]") && endEscape.length % 2 === 0) {
            // `sanitizeRange` drops reversed ranges like `b-a`.
            const sanitized = RANGE.deref().replaceWith(range, (it, out) => {
              if (orderOfBytes(it.bytes(1), it.bytes(2)) <= 0) {
                out.add(it.asBytes());
                return;
              }
            });
            out.add(concat(letters("["), cowDeref_U8s(sanitized), endEscape, letters("]")).bytes());
            return;
          }
          out.addShort(0x5d5bn, 2);
          return;
        }
        case 14: {
          out.add(found.asBytes());
          const bytes = found.asBytes();
          out.add(bytes.length === 1 && bytes[0] === ch("/") ? letters("$") : letters("(?=$|\\/$)"));
          return;
        }
        default: {
          const before = found.get(1);
          if (before !== null) out.add(concat(before.asBytes(), letters("[^/]+")).bytes());
          else out.addShort(0x2a5d2f5e5bn, 5);
          out.addText("(?=$|\\/$)");
          return;
        }
      }
    });
    const buf: Pinned<Buf> = replaced.kind === CowKind.Borrowed ? Buf.of(replaced.value) : replaced.value;
    source = buf;
  }
  try {
    return Regex.fromBytes(source.bytes(), ignoresCase ? letters("i") : NOTHING);
  } catch (e) {
    if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
    return null;
  }
}

/**
 * Returns true if `parsePlain` and the package agree on `line` (without its `!`). That's the case for ASCII lines
 * without `\` or trailing whitespace whose classes only contain letters and digits, and whose `**` are interpreted the
 * same.
 */
function parsesLikePackage(line: Bytes): boolean {
  // In the package, the `**` in `a/**/` can match nothing, so the line also matches `a` itself and every file in it.
  // The package also has its own interpretation of a `**` that isn't a whole segment, as in `a**/**`.
  if (endsWithText(line, "/**/")) return false;
  const iterator = split(line, letters("/"));
  let found: boolean = false;
  for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
    if (!isText(it, "**") && contains(it, letters("**"))) {
      found = true;
      break;
    }
  }
  if (found) return false;
  let rest = line;
  for (;;) {
    const open = indexOfCharUsize(rest, ch("["));
    if (open === null) break;
    const len = indexOfCharUsize(cut(rest, open + 1), ch("]"));
    if (len === null) return false;
    const inside = cut(rest, open + 1, open + 1 + len);
    if (inside.length === 0) return false;
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, len]);
    const from = ref.value[0];
    const end = ref.value[1];
    let found: boolean = true;
    for (let item = from; item < end; item++) {
      if (!(item < inside.length && isAsciiAlphanumeric(inside[item]))) {
        let insideCh = inside[item] === ch("-");
        if (insideCh) {
          let holds: boolean = item > 0;
          if (holds) {
            const at = item - 1;
            holds = at < inside.length && isAsciiAlphanumeric(inside[at]);
          }
          let holds2 = holds;
          if (holds2) {
            const at = item + 1;
            holds2 = at < inside.length && isAsciiAlphanumeric(inside[at]);
          }
          insideCh = holds2 && inside[item - 1] <= inside[item + 1];
        }
        if (!insideCh) {
          found = false;
          break;
        }
      }
    }
    if (!found) return false;
    rest = cut(rest, open + len + 2);
  }
  // The package looks for a `/` before it trims, so `a/ ` is anchored and `a/` isn't.
  return isAscii(line) && !containsChar(line, ch("\\")) && trimAsciiEnd(line).length === line.length;
}

/** The first segment of every path that the package's regex for `line` matches, if the line spells it out. */
function firstNameForPackage(line: Bytes, ignoresCase: boolean): Pinned<Buf> | null {
  const parts = splitOnceChar(stripPrefix(line, "/") ?? line, ch("/"));
  if (parts === null) return null;
  const [first, rest] = parts;
  const isAnchored = startsWithText(line, "/") || rest.length !== 0;
  if (
    first.length === 0 ||
    !first.every(x => isAsciiAlphanumeric(x) || x === 45 || x === 95 || x === 46) ||
    !isAnchored ||
    containsChar(rest, ch("\\"))
  )
    return null;
  return ignoresCase ? mappedBytes(first, lower) : Buf.of(first);
}

/** The rules of one ignore file or one ignore array. It doesn't know its directory and never touches the file system. */
export class IgnoreRules implements Value {
  constructor(
    readonly options: IgnoreOptions,
    readonly rules: Inline<Pinned<Vec<Rule>>>,
    /** Lines that were rejected. */
    readonly rejected: Inline<Pinned<Vec<Bytes>>>,
    /** Indexes that pick the rules to try: `name` by file name, `/a/b` by path, `*.ext` by extension. Keys are lower case when folding. */
    readonly byName: Inline<Pinned<StringHashMap<Pinned<Vec<u32>>, Vec<Pinned<Vec<u32>>>, typeof OfBytes3>>>,
    readonly byPath: Inline<Pinned<StringHashMap<Pinned<Vec<u32>>, Vec<Pinned<Vec<u32>>>, typeof OfBytes3>>>,
    /** Length of the longest key in `byPath`. */
    public longestPath: usize,
    readonly byExtension: Inline<Pinned<StringHashMap<Pinned<Vec<u32>>, Vec<Pinned<Vec<u32>>>, typeof OfBytes3>>>,
    /** Rules that start with a literal segment and a `/`, by that segment. */
    readonly byFirstName: Inline<Pinned<StringHashMap<Pinned<Vec<u32>>, Vec<Pinned<Vec<u32>>>, typeof OfBytes3>>>,
    /** Other anchored rules without a `/`. They only apply to entries of the ignore file's own directory. */
    readonly atTop: Inline<Pinned<Vec<u32>>>,
    /** All remaining rules. */
    readonly others: Inline<Pinned<Vec<u32>>>,
    /** At least one line starts with `!`. */
    public hasExceptions: boolean,
    /** At least one rule needs the package's regex. */
    public hasPackageOnlyRules: boolean,
  ) {}

  moved(): IgnoreRules {
    return new IgnoreRules(
      this.options,
      this.rules.moved(),
      this.rejected.moved(),
      this.byName.moved(),
      this.byPath.moved(),
      this.longestPath,
      this.byExtension.moved(),
      this.byFirstName.moved(),
      this.atTop.moved(),
      this.others.moved(),
      this.hasExceptions,
      this.hasPackageOnlyRules,
    );
  }

  static new(options: IgnoreOptions): IgnoreRules {
    "use inline";
    return new IgnoreRules(
      options,
      /* rules */ new Vec<Rule>(),
      /* rejected */ new Vec<Bytes>(),
      /* byName */ StringHashMap.new(OfBytes3),
      /* byPath */ StringHashMap.new(OfBytes3),
      /* longestPath */ 0,
      /* byExtension */ StringHashMap.new(OfBytes3),
      /* byFirstName */ StringHashMap.new(OfBytes3),
      /* atTop */ new Vec<u32>(),
      /* others */ new Vec<u32>(),
      /* hasExceptions */ false,
      /* hasPackageOnlyRules */ false,
    );
  }

  addLine(this: Pinned<IgnoreRules>, line: Bytes): void {
    // `checkPattern`, `createRule`
    let packageRule2: Bytes | null;
    if (!this.options.hasBraces) {
      const body = stripPrefix(line, "!") ?? line;
      done2: {
        if (body.length >= 1 && body[0] === ch("\\")) {
          const rest = cut(body, 1);
          if (rest.length >= 1 && (rest[0] === ch("!") || rest[0] === ch("#"))) {
            packageRule2 = rest;
            break done2;
          }
        }
        packageRule2 = body;
      }
    } else {
      packageRule2 = null;
    }
    // A line made only of `/` matches an empty segment, which only the package's regex handles.
    if (packageRule2 !== null) {
      const body = !(parsesLikePackage(packageRule2) && !trimAsciiEnd(packageRule2).every(x => x === ch("/"))) ? packageRule2 : null;
      if (body !== null) {
        const isSkipped =
          trimJsWhitespace(line).length === 0 || startsWithText(line, "#") || (endsWithText(line, "\\") && !endsWithText(line, "\\\\"));
        if (!isSkipped) {
          const at = this.rules.length;
          const first = firstNameForPackage(body, this.options.ignoresCase);
          if (first !== null) {
            const rules = this.byFirstName.getOrPutValue(first.bytes(), new Vec<u32>());
            handleOom(rules).push(at);
          } else {
            this.others.push(at);
          }
          this.hasPackageOnlyRules = true;
          this.hasExceptions ||= startsWithText(line, "!");
          // Its regex ends with `\/$`.
          this.rules.push(
            new Rule(
              /* pattern */ null,
              /* packageRule */ [kept(body), only<Pinned<Regex> | null | undefined>(undefined)],
              /* matchesEmptyPath */ false,
              /* needsPackageRegex */ true,
              /* isNegated */ startsWithText(line, "!"),
              /* isForDirectories */ endsWithText(body, "/") && !containsChar(body, ch("\\")),
            ),
          );
        }
        return;
      }
    }
    const read = this.options.hasBraces ? parseForCrate(line, this.options.ignoresCase) : parsePlain(line, this.options.ignoresCase);
    if (!(read !== undefined && read !== null)) {
      if (read !== undefined && read === null) return;
      this.rejected.push(kept(line));
      return;
    }
    const at = this.rules.length;
    const ownText = cut(read.pattern.room, read.textStart, read.pattern.length);
    const isAnchored = read.isAnchored;
    const firstLen = indexOfCharUsize(ownText, ch("/"));
    // For these three shapes an index hit is already a match.
    let foundByKey: [Pinned<StringHashMap<Pinned<Vec<u32>>, Vec<Pinned<Vec<u32>>>, typeof OfBytes3>>, Bytes] | null;
    if (!isAnchored && firstLen === null && isLiteral(ownText)) {
      foundByKey = [this.byName, ownText];
    } else {
      done2: {
        if (ownText.length >= 2 && ownText[0] === ch("*") && ownText[1] === ch(".")) {
          const extension = cut(ownText, 2);
          if (!isAnchored && isLiteral(extension) && extension.length !== 0 && indexOfAny(extension, letters("./")) === null) {
            foundByKey = [this.byExtension, extension];
            break done2;
          }
        }
        if (isAnchored && isLiteral(ownText)) {
          this.longestPath = Math.max(this.longestPath, ownText.length);
          foundByKey = [this.byPath, ownText];
        } else {
          foundByKey = null;
        }
      }
    }
    const isFoundByKey = foundByKey !== null;
    let indexEntry: [Pinned<StringHashMap<Pinned<Vec<u32>>, Vec<Pinned<Vec<u32>>>, typeof OfBytes3>>, Bytes] | null;
    if (foundByKey !== null) {
      indexEntry = foundByKey;
    } else {
      const f = (): [Pinned<StringHashMap<Pinned<Vec<u32>>, Vec<Pinned<Vec<u32>>>, typeof OfBytes3>>, Bytes] | null => {
        if (!(firstLen !== null && isAnchored)) return null;
        const first = cut(ownText, 0, firstLen);
        return isLiteral(first) ? [this.byFirstName, first] : null;
      };
      indexEntry = f();
    }
    if (indexEntry !== null) {
      const [ruleIndex, key] = indexEntry;
      handleOom(ruleIndex.getOrPutValue(key, new Vec<u32>())).push(at);
    } else if (indexEntry === null && isAnchored && firstLen === null && !contains(ownText, letters("**"))) {
      // `**` can still reach into directories.
      this.atTop.push(at);
    } else {
      this.others.push(at);
    }
    this.hasExceptions ||= read.isNegated;
    // `mayKeepInside` needs the pattern of every `!` line.
    const pattern: Pinned<Pattern> | null = !isFoundByKey || read.isNegated ? Pattern.new(read.pattern.bytes()) : null;
    const matchesEmptyPath = matchOn(ownText, NOTHING).matches;
    const packageRule: [Bytes, Lasting<(Pinned<Regex> | null | undefined)[]>] | null =
      packageRule2 !== null ? [kept(packageRule2), only(undefined)] : null;
    const { isNegated, isForDirectories } = read;
    this.rules.push(new Rule(pattern, packageRule, matchesEmptyPath, /* needsPackageRegex */ false, isNegated, isForDirectories));
  }

  /** Parses the text of an ignore file. Handles `\r\n`, a byte order mark and comments. */
  static fromText(text: Bytes, options: IgnoreOptions): IgnoreRules {
    const rules = pinned(IgnoreRules.new(options));
    const text2 = stripPrefix(text, "\xef\xbb\xbf") ?? text;
    const iterator = split(text2, letters("\n"));
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) rules.addLine(stripSuffix(line, "\r") ?? line);
    return rules.moved();
  }

  isEmpty(this: Pinned<IgnoreRules>): boolean {
    return this.rules.length === 0;
  }

  /** Lines that were rejected. Only the brace flavor rejects lines. */
  getRejected(this: Pinned<IgnoreRules>): Lasting<Bytes[]> {
    return this.rejected.all();
  }

  /** Tests the package's regex. `text` is the path, with a trailing `/` for a directory. */
  packageMatches(this: Pinned<IgnoreRules>, rule: Rule, text: Bytes): boolean {
    const packageRule = rule.packageRule;
    if (packageRule === null) return false;
    const line = packageRule[0];
    if (packageRule[1][0] === undefined) {
      const turn = beginOnce(addressOfElement(packageRule[1], 0));
      try {
        if (packageRule[1][0] === undefined) {
          packageRule[1][0] = undefined as Pinned<Regex> | null | undefined;
          packageRule[1][0] = packageRegex(line, this.options.ignoresCase);
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    const regex = defined(packageRule[1][0]);
    return regex !== null && regex.test(text);
  }

  /**
   * Returns the last rule in `found` that matches and comes after `best`, otherwise `best`.
   * With `isKnown`, every rule in `found` is already known to match.
   */
  lastMatchIn(
    this: Pinned<IgnoreRules>,
    given: [Lasting<u32[]> | null, boolean],
    best: u32 | null,
    given2: [Candidate, Bytes],
    isDirectory: boolean,
  ): u32 | null {
    const [found, isKnown] = given;
    const [path, text] = given2;
    // Rules before the best match so far can't win.
    const all: Lasting<u32[]> = found !== null ? found : [];
    let found2: u32 | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const at = all[i];
      if (!(orderOfOptions(at, best, (x, y) => orderOf(x, y)) > 0)) break;
      const rule: Rule | null = at < this.rules.length ? this.rules.room[at] : null;
      const holds =
        rule !== null &&
        (isDirectory || !rule.isForDirectories) &&
        (isKnown ||
          (rule.needsPackageRegex ? this.packageMatches(rule, text) : rule.pattern === null || rule.pattern.matchesCandidate(path)));
      if (holds) {
        found2 = at;
        break;
      }
    }
    return found2 ?? best;
  }

  /** Returns the last matching rule. */
  lastMatch(this: Pinned<IgnoreRules>, path: Bytes, isDirectory: boolean): Rule | null {
    // The text the package's regex is tested against.
    const hasEmptySegment =
      !this.options.hasBraces &&
      (path.length === 0 ||
        (path.length >= 1 && path[0] === ch("/")) ||
        (path.length >= 1 && path[path.length - 1] === ch("/")) ||
        contains(path, letters("//")));
    const text = pinned(new Buf());
    if (hasEmptySegment || this.hasPackageOnlyRules) {
      text.add(path);
      if (isDirectory) text.push(ch("/"));
    }
    if (hasEmptySegment) {
      const all = this.rules.all();
      let found: Rule | null = null;
      for (let i = all.length - 1; i >= 0; i--) {
        const it = all[i];
        if (this.packageMatches(it, text.bytes())) {
          found = it;
          break;
        }
      }
      return found;
    }
    if (path.length === 0) {
      const all = this.rules.all();
      let found: Rule | null = null;
      for (let i = all.length - 1; i >= 0; i--) {
        const it = all[i];
        if (it.matchesEmptyPath && (isDirectory || !it.isForDirectories)) {
          found = it;
          break;
        }
      }
      return found;
    }
    const path2: Cow<Bytes, Pinned<Buf>> = this.options.hasBraces ? oneCodePointPerByte(path) : { kind: CowKind.Borrowed, value: path };
    const folded = pinned(new Buf());
    let path3: Bytes;
    if (this.options.ignoresCase) {
      folded.add(cowDeref_U8s(path2));
      makeAsciiLowercase(folded.bytes());
      path3 = folded.bytes();
    } else {
      path3 = cowDeref_U8s(path2);
    }
    const candidate = Candidate.new(path3);
    const name = candidate.getName();
    const lastIndex = immutableLastIndexOfChar(name, ch("."));
    const extension = lastIndex !== null ? cut(name, lastIndex + 1) : null;
    const first = !this.byFirstName.inner.isEmpty() ? cut(path3, 0, indexOfCharUsize(path3, ch("/")) ?? path3.length) : null;
    let best: u32 | null = null;
    const rules = rulesForKey(this.byName, name);
    const x = path3.length <= this.longestPath;
    const all: Lasting<[Lasting<u32[]> | null, boolean][]> = [
      [rules, true],
      [x ? rulesForKey(this.byPath, path3) : null, true],
      [extension !== null ? rulesForKey(this.byExtension, extension) : null, true],
      [first !== null ? rulesForKey(this.byFirstName, first) : null, false],
      [name.length === path3.length ? this.atTop.all() : null, false],
      [this.others.all(), false],
    ];
    for (const found of all) best = this.lastMatchIn(found, best, [candidate, text.bytes()], isDirectory);
    if (best === null) return null;
    return best < this.rules.length ? this.rules.room[best] : null;
  }

  /** `path` is relative to the ignore file's directory, without a leading or trailing `/`. Parent directories aren't checked. */
  verdict(this: Pinned<IgnoreRules>, path: Bytes, isDirectory: boolean): Verdict {
    "use inline";
    const rule = this.lastMatch(path, isDirectory);
    if (rule === null) return Verdict.Unmentioned;
    if (rule !== null && rule.isNegated) return Verdict.Unignored;
    return Verdict.Ignored;
  }

  /** `Gitignore.matched_path_or_any_parents`. Checks `path`, then each parent directory until a line matches. */
  verdictWithParents(this: Pinned<IgnoreRules>, path: Bytes, isDirectory: boolean): Verdict {
    if (this.rules.length === 0) return Verdict.Unmentioned;
    let found = this.verdict(path, isDirectory);
    // Like `Path.parent`, this ends with the empty path.
    while (found === Verdict.Unmentioned && path.length !== 0) {
      path = cut(path, 0, immutableLastIndexOfChar(path, ch("/")) ?? 0);
      for (;;) {
        if (!(path.length >= 1 && path[path.length - 1] === ch("/"))) break;
        const rest = cut(path, 0, path.length - 1);
        path = rest;
      }
      found = this.verdict(path, true);
    }
    return found;
  }

  /** `ignore().add(lines).ignores(path)`. Checks every parent directory, then `path`. A trailing `/` marks a directory. */
  ignores(this: Pinned<IgnoreRules>, path: Bytes): boolean {
    // Every `/` except a trailing one ends a parent directory.
    let from: usize = 0;
    for (;;) {
      let x: usize | null;
      if (from <= path.length) {
        const rest = cut(path, from);
        x = indexOfCharUsize(rest, ch("/"));
      } else {
        x = null;
      }
      if (!(x !== null && from + x + 1 < path.length)) break;
      const slash = from + x;
      const text = cut(path, 0, slash);
      if (this.verdict(text, true) === Verdict.Ignored) return true;
      from = slash + 1;
    }
    const directory = stripSuffix(path, "/");
    if (directory !== null) return this.verdict(directory, true) === Verdict.Ignored;
    return this.verdict(path, false) === Verdict.Ignored;
  }

  /** Returns false only if no `!` line can match anything inside `directory`. */
  mayKeepInside(this: Pinned<IgnoreRules>, directory: Bytes): boolean {
    const folded = pinned(new Buf());
    if (this.options.hasBraces) folded.add(cowDeref_U8s(oneCodePointPerByte(directory)));
    else folded.add(directory);
    if (this.options.ignoresCase) makeAsciiLowercase(folded.bytes());
    let left = this.rules.all();
    if (!this.hasExceptions) return false;
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (!item.isNegated) continue;
      const pattern = item.pattern;
      if (pattern === null || pattern.mayMatchInside(folded.bytes())) {
        found = true;
        break;
      }
    }
    return found;
  }
}

function rulesForKey(
  map: Pinned<StringHashMap<Pinned<Vec<u32>>, Vec<Pinned<Vec<u32>>>, typeof OfBytes3>>,
  key: Bytes,
): Lasting<u32[]> | null {
  if (map.inner.isEmpty()) return null;
  const x = map.inner.get(key);
  return x !== null ? x.all() : null;
}

/** Returns true if every byte of `text` is literal in a pattern. */
function isLiteral(text: Bytes): boolean {
  "use inline";
  return indexOfAny(text, letters("*?[{}\\!")) === null;
}
