"use on demand";
"use among threads";
import {
  Buf,
  oneByte,
  stripPrefix,
  stripPrefixBytes,
  stripSuffixBytes,
  trimAscii,
  trimAsciiEnd,
  trimAsciiStart,
  twoBytes,
} from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiBlank, isSame, isText } from "../../rust/bytes.ts";
import { orNull, orderOf } from "../../rust/core.ts";
import { orderOfOptions } from "../../rust/formatting.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { contains, immutableLastIndexOfChar } from "../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceEnd } from "../bun-core/string/immutable/whitespace.ts";
import { mergeSortSliceBy } from "../collections/index-sort.ts";
import { OfBytes4 } from "../common/manuals.ts";
import { Regex } from "../lint/regex/index.ts";
import { ThrownValidatorSyntaxError } from "../lint/regex/validator.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import "../model/rustc-hash.ts";
import { HashSet } from "../model/std/collections/hash/set.ts";

export abstract class Orders {
  abstract ranksOf(a: Bytes): Pinned<Vec<u32 | null>> | null;
  abstract hasTailwind(): boolean;
}

/** Names and name patterns. A pattern is written `"/^tw/"`. */
export class Names implements Value {
  constructor(
    readonly names: Pinned<Vec<Pinned<Buf>>>,
    readonly patterns: Pinned<Vec<Pinned<Regex>>>,
  ) {}

  static default(): Names {
    "use inline";
    return new Names(new Vec<Pinned<Buf>>(), new Vec<Pinned<Regex>>());
  }

  /** The plugin's `parseRegex`, applied to each entry of `list`. */
  static new(list: Pinned<Vec<Pinned<Buf>>>): Names {
    const all = Names.default();
    for (const it of list.all()) {
      const rest = stripPrefix(it.bytes(), "/");
      let pattern: Pinned<Regex> | null;
      if (rest !== null) {
        const f = (rest: Bytes): Pinned<Regex> | null => {
          const slash = immutableLastIndexOfChar(rest, ch("/"));
          if (slash === null) return null;
          return orNull(() => Regex.fromBytes(cut(rest, 0, slash), cut(rest, slash + 1)), ThrownValidatorSyntaxError);
        };
        pattern = f(rest);
      } else {
        pattern = null;
      }
      if (pattern !== null) all.patterns.push(pattern);
      else all.names.push(it);
    }
    return all;
  }

  isEmpty(): boolean {
    "use inline";
    return this.names.length === 0 && this.patterns.length === 0;
  }

  /** The entries that aren't patterns. */
  getNames(): Lasting<Pinned<Buf>[]> {
    return this.names.all();
  }

  /** True if `name` is one of the plain names. oxfmt's own rules don't support patterns. */
  hasName(name: Bytes): boolean {
    "use inline";
    return this.names.all().some(x => isSame(x.bytes(), name));
  }

  hasPatternFor(name: Bytes): boolean {
    return this.patterns.all().some(x => x.test(name));
  }

  /** The plugin's `hasMatch` */
  has(name: Bytes): boolean {
    "use inline";
    return this.hasName(name) || this.hasPatternFor(name);
  }
}

/**
 * The position of `@prettier/plugin-oxc` among the plugins. It parses TypeScript, and JavaScript that isn't embedded
 * in HTML.
 */
export const enum Oxc {
  Absent,
  /** It's listed before the plugin that sorts classes, which reads its tree. */
  Before,
  /** It's listed after that plugin and overrides it, so nothing is sorted in the files that it parses. */
  After,
}

/** `sortTailwindcss`, for one file. */
export class Tailwind implements Value {
  readonly hasMissedAt: Inline<Lasting<boolean[]>, 1>;

  get hasMissed(): boolean {
    return this.hasMissedAt[0];
  }

  set hasMissed(x: boolean) {
    this.hasMissedAt[0] = x;
  }

  constructor(
    /** The functions whose arguments are classes. */
    readonly functions: Names,
    /** The attributes whose values are classes, besides `class` and `className`. */
    readonly attributes: Names,
    readonly preservesWhitespace: boolean,
    readonly preservesDuplicates: boolean,
    /**
     * Sorting was turned on by `prettier-plugin-tailwindcss` in a Prettier config, so where oxfmt has its own rules,
     * the plugin's apply instead.
     */
    readonly followsPlugin: boolean,
    public oxc: Oxc,
    readonly orders: Orders,
    /** See `Tailwind.hasMissed`. */
    hasMissed: boolean,
  ) {
    this.hasMissedAt = [hasMissed];
  }

  /**
   * Returns `params`, the text after `@apply`, with its classes sorted, or `null` if it has no classes. A port of
   * oxfmt's `write_apply_prelude`, which follows the plugin's `transformCss`.
   */
  sortedApplyParams(this: Pinned<Tailwind>, params: Bytes): Pinned<Buf> | null {
    const params2 = trimJsWhitespace(params);
    // Less's `~"a b"`
    const all = "\"'";
    let escaped: [u8, Bytes] | null = null;
    for (let i = 0; i < 2; i++) {
      const f = (quote: u8): [u8, Bytes] | null => {
        const inner = stripPrefixBytes(params2, twoBytes(ch("~"), quote));
        if (inner === null) return null;
        const rest = stripSuffixBytes(inner, oneByte(quote));
        if (rest === null) return null;
        return [quote, rest];
      };
      const f2 = f(all.charCodeAt(i));
      if (f2 !== null) {
        escaped = f2;
        break;
      }
    }
    let important: [Bytes, Bytes] | null = null;
    for (const item of [IMPORTANT[0], IMPORTANT[1], IMPORTANT[2], IMPORTANT[3]] as const) {
      const f = (tail: Bytes): [Bytes, Bytes] | null => {
        const classes = stripSuffixBytes(params2, tail);
        if (classes === null) return null;
        return trimJsWhitespaceEnd(classes).length < classes.length ? [classes, tail] : null;
      };
      const f2 = f(item);
      if (f2 !== null) {
        important = f2;
        break;
      }
    }
    let classes: Bytes;
    let tail: Bytes | null;
    if (escaped !== null) {
      const inner = escaped[1];
      classes = inner;
      tail = null;
    } else if (escaped === null && important !== null) {
      const [importantClasses, importantTail] = important;
      classes = importantClasses;
      tail = importantTail;
    } else {
      classes = params2;
      tail = null;
    }
    const classes2 = trimJsWhitespace(classes);
    if (classes2.length === 0) return null;
    const sorted = pinned(new Buf(params2.length));
    if (escaped !== null) {
      const quote = escaped[0];
      sorted.pushAll(ch("~"), quote);
    }
    sorted.add(cowDeref_U8s(this.sorted(classes2)));
    if (escaped !== null) sorted.push(escaped[0]);
    if (tail !== null) {
      sorted.push(ch(" "));
      sorted.add(tail);
    }
    return sorted;
  }

  /**
   * True if the order of some classes wasn't known yet. Those classes were left unsorted, so the output must be
   * discarded.
   */
  getHasMissed(this: Pinned<Tailwind>): boolean {
    return this.hasMissedAt[0];
  }

  /** `sortClasses(text, { env })` */
  sorted(this: Pinned<Tailwind>, text: Bytes): Cow<Bytes, Pinned<Buf>> {
    return this.sortedBetween(text, ENDS_FREE);
  }

  /** `sortClasses(text, { env, ignoreFirst, ignoreLast, collapseWhitespace })` */
  sortedBetween(this: Pinned<Tailwind>, text: Bytes, ends: Ends): Cow<Bytes, Pinned<Buf>> {
    return this.sortedWith(text, ends, this.tidies());
  }

  /** The cleanups that the options allow. */
  tidies(this: Pinned<Tailwind>): Tidies {
    return new Tidies(!this.preservesWhitespace, !this.preservesDuplicates);
  }

  /** Same as `sortedBetween`, for callers that want fewer cleanups than the options allow. */
  sortedWith(this: Pinned<Tailwind>, text: Bytes, ends: Ends, tidies: Tidies): Cow<Bytes, Pinned<Buf>> {
    if (text.length === 0 || contains(text, letters("{{"))) return { kind: CowKind.Borrowed, value: text };
    const collapsesWhitespace = tidies.collapsesWhiteSpace;
    if (collapsesWhitespace && text.every(x => isAsciiBlank(x))) return { kind: CowKind.Borrowed, value: letters(" ") };
    // `text.split(/([\t\r\f\n ]+)/)`: a class, whitespace, a class, and so on. The first and the last class can
    // be empty.
    const classes = pinned(new Vec<Bytes>());
    const whiteSpace = pinned(new Vec<Bytes>());
    let rest = text;
    for (;;) {
      let count = 0;
      for (const item of rest) {
        if (isAsciiBlank(item)) break;
        count++;
      }
      const class_ = cut(rest, 0, count);
      const after = cut(rest, count);
      classes.push(class_);
      if (after.length === 0) break;
      let count2 = 0;
      for (const item of after) {
        if (!isAsciiBlank(item)) break;
        count2++;
      }
      const separator = cut(after, 0, count2);
      const after2 = cut(after, count2);
      whiteSpace.push(collapsesWhitespace ? letters(" ") : separator);
      rest = after2;
    }
    if (classes.length > 0 && classes.room[classes.length - 1].length === 0) classes.length > 0 ? classes.pop() : null;
    let classes2 = classes.all();
    let whiteSpace2 = whiteSpace.all();
    const prefix = pinned(new Buf());
    const suffix = pinned(new Buf());
    if (ends.ignoresFirst) {
      if (classes2.length >= 1) {
        const first = classes2[0];
        const rest = subarray(classes2, 1);
        prefix.add(first);
        classes2 = rest;
      }
      if (whiteSpace2.length >= 1) {
        const first = whiteSpace2[0];
        const rest = subarray(whiteSpace2, 1);
        prefix.add(first);
        whiteSpace2 = rest;
      }
    }
    if (ends.ignoresLast) {
      if (whiteSpace2.length >= 1) {
        const last = whiteSpace2[whiteSpace2.length - 1];
        const rest = subarray(whiteSpace2, 0, whiteSpace2.length - 1);
        suffix.add(last);
        whiteSpace2 = rest;
      }
      if (classes2.length >= 1) {
        const last = classes2[classes2.length - 1];
        const rest = subarray(classes2, 0, classes2.length - 1);
        suffix.add(last);
        classes2 = rest;
      }
    }
    let ranks: Pinned<Vec<u32 | null>> | null;
    if (classes2.length === 0) {
      ranks = new Vec<u32 | null>();
    } else {
      const all = pinned(new Buf());
      let isFirst = true;
      for (const item of classes2) {
        if (!isFirst) all.push(ch(" "));
        isFirst = false;
        all.add(item);
      }
      ranks = this.orders.ranksOf(all.bytes());
    }
    if (!(ranks !== null && ranks.length === classes2.length)) {
      this.hasMissedAt[0] = true;
      return { kind: CowKind.Borrowed, value: text };
    }
    // `sortClassList`
    const all = ranks.all();
    const count = Math.min(classes2.length, all.length);
    const ordered = pinned(new Vec<[Bytes, u32 | null]>());
    ordered.reserve(count);
    for (let i = 0; i < count; i++) ordered.push([classes2[i], all[i]]);
    mergeSortSliceBy<[Bytes, u32 | null]>(ordered.all(), (a, z) => {
      const rest = isRest(a[0]);
      const isRest2 = isRest(z[0]);
      const order = bitOf(rest) - bitOf(isRest2);
      return order !== 0 ? order : orderOfOptions(a[1], z[1], (x, y) => orderOf(x, y));
    });
    // Only the first occurrence of a class that Tailwind knows is kept.
    const seen = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    const bytess = ordered.all();
    const isRemoved = pinned(new Vec<boolean>());
    isRemoved.reserve(bytess.length);
    for (const [class_, rank] of bytess) {
      const isSeen = seen.has(class_);
      if (rank !== null && tidies.removesDuplicates) seen.insert(class_);
      isRemoved.push(isSeen);
    }
    // A removed class takes the whitespace before it with it.
    const vec = pinned(new Vec<[usize, Bytes]>());
    vec.reserve(whiteSpace2.length);
    for (let item = 0; item < whiteSpace2.length; item++) vec.push([item, whiteSpace2[item]]);
    let left = vec.all();
    const result = pinned(new Buf(text.length));
    const orderedBytess = ordered.all();
    const isRemovedAll = isRemoved.all();
    const count2 = Math.min(orderedBytess.length, isRemovedAll.length);
    for (let i = 0; i < count2; i++) {
      const item = orderedBytess[i];
      if (isRemovedAll[i]) continue;
      const class_ = item[0];
      result.add(class_);
      let found: Bytes | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        const index = item[0];
        const at = index + 1;
        if (!!(at < isRemoved.length && isRemoved.room[at] === true)) continue;
        found = item[1];
        break;
      }
      result.add(found ?? NOTHING);
    }
    if (!collapsesWhitespace) {
      const buf = pinned(new Buf());
      for (const item of [prefix, result, suffix] as const) buf.add(item.bytes());
      return { kind: CowKind.Owned, value: buf };
    }
    // Whitespace at either end collapses to one space or to nothing. The plugin trims what JavaScript counts as
    // whitespace, which deletes a class that's a no-break space.
    const sorted = pinned(Buf.of(trimAsciiEnd(prefix.bytes())));
    if (sorted.length < prefix.length) sorted.push(ch(" "));
    if (!ends.collapsesStart && trimAsciiStart(result.bytes()).length < result.length) sorted.push(ch(" "));
    sorted.add(trimAscii(result.bytes()));
    if (!ends.collapsesEnd && trimAsciiEnd(result.bytes()).length < result.length) sorted.push(ch(" "));
    if (trimAsciiStart(suffix.bytes()).length < suffix.length) sorted.push(ch(" "));
    sorted.add(trimAsciiStart(suffix.bytes()));
    return { kind: CowKind.Owned, value: sorted };
  }
}

/** How to treat the two ends of a text with classes. */
export class Ends implements Value {
  constructor(
    /** The first class is attached to whatever precedes the text, so it stays in place. */
    readonly ignoresFirst: boolean,
    /** The last class is attached to whatever follows the text. */
    readonly ignoresLast: boolean,
    /** Whitespace at the start can be removed. If false, it collapses to one space. */
    readonly collapsesStart: boolean,
    readonly collapsesEnd: boolean,
  ) {}
}

/** The cleanups applied to a class list besides sorting. */
export class Tidies implements Value {
  constructor(
    readonly collapsesWhiteSpace: boolean,
    readonly removesDuplicates: boolean,
  ) {}
}

/** Nothing significant on either side. */
const ENDS_FREE: Ends = new Ends(/* ignoresFirst */ false, /* ignoresLast */ false, /* collapsesStart */ true, /* collapsesEnd */ true);

/** True for `...` and `…`, which represent further classes. */
function isRest(class_: Bytes): boolean {
  "use inline";
  return isText(class_, "...") || isText(class_, "\xe2\x80\xa6");
}

/** Suffixes that can follow the classes after `@apply`. */
const IMPORTANT: [Bytes, Bytes, Bytes, Bytes] = [
  letters("!important"),
  letters("#{!important}"),
  letters("#{'!important'}"),
  letters('#{"!important"}'),
];

// From src/format/tailwind.rs:
// A port of `prettier-plugin-tailwindcss`'s `sortClasses` and `sortClassList`, which oxfmt calls. Only Tailwind
// knows the order, and Tailwind is JavaScript, so the formatter's caller supplies it through [`Orders`].
