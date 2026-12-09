"use dough";
"use on demand";
// The order of strings. ICU tells how each unit counts, and decides where that depends on what is beside it.
import { commonPrefix, ifNarrow, Narrow, offsetOf, unitsOf, Wide } from "dough";
import * as Icu from "../../bun/icu/all.ts";
import { isSomethingLeft, LATER_FROM, readWhatWasLeft } from "../../bun/rust/icu.ts";
import { rankOfAscii } from "../builtins/string-case.ts";
import { failed } from "./service.ts";
import { idOf, isEnglish } from "./tags.ts";

/** In the low byte of the first weight. See `weights_of` in tools/from-rust/configs/icu/entry.rs. */
const enum Counts {
  Unclear = 1,
  Nothing = 2,
  Digit = 4,
  /** It has further letters. */
  More = 8,
  /** What tells it from the same letter does not fit. With `More`: it is no syllable of Hangul. */
  Deep = 16,
  /** Unless what follows is unclear, or joins it */
  Alone = 32,
  Joins = 64,
  Known = 128,
}

export const enum Heeds {
  Base,
  Accent,
  Case,
  Variant,
}

const enum Attribute {
  French,
  Alternate,
  CaseFirst,
  CaseLevel,
  Normalization,
  Strength,
  Numeric = 7,
}

const enum To {
  Off = 16,
  On,
  Shifted = 20,
  NonIgnorable,
  LowerFirst = 24,
  UpperFirst,
}

function needsAll(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) >= LATER_FROM) return true;
  return false;
}

const UNDECIDED = 2;
const NOT_PLAIN = Counts.Unclear | Counts.Nothing | Counts.Digit | Counts.Alone | Counts.Joins;
const LONGEST_NUMBER = 254;
const isDigit = (c: u16): boolean => (c - 48) >>> 0 < 10;

export class Order {
  /** Two weights for each unit, by its high byte */
  private readonly pages: (Gc<Int32Array> | null)[] = new Array<Gc<Int32Array> | null>(256).fill(null);
  private readonly first: Gc<Int32Array> = new Int32Array(512);
  private collator: Pinned<Icu.RuleBasedCollator> | null = null;
  private isBackward = false;
  /** Those of ASCII in English are known without asking, but cannot be compared with others. */
  private isMadeUp: boolean;

  constructor(
    private readonly locale: string,
    private readonly heeds: Heeds,
    private readonly isNumeric: boolean,
    /** upper, lower, false */
    private readonly caseFirst: int,
    private readonly ignoresPunctuation: boolean | null,
  ) {
    this.pages[0] = this.first;
    this.isMadeUp = isEnglish(locale) && ignoresPunctuation !== true;
    for (let c = 0; this.isMadeUp && c < 128; c++) {
      const rank = rankOfAscii(c & 127), isUpper = (c - 65) >>> 0 < 26;
      this.first[2 * c] = (rank << 8) | Counts.Known | (rank === 0 ? Counts.Nothing : isNumeric && isDigit(c & 127) ? Counts.Digit : 0);
      this.first[2 * c + 1] = heeds >= Heeds.Case && isUpper !== (caseFirst === 0) ? 1 : 0;
    }
  }

  private open(): Pinned<Icu.RuleBasedCollator> {
    const it = Icu.openCollator(isEnglish(this.locale) ? "root" : idOf(this.locale)) ?? failed("initialize Collator");
    Icu.setAttribute(it, Attribute.Strength, this.heeds === Heeds.Variant ? 2 : this.heeds === Heeds.Accent ? 1 : 0);
    Icu.setAttribute(it, Attribute.CaseLevel, this.heeds === Heeds.Case ? To.On : To.Off);
    Icu.setAttribute(it, Attribute.CaseFirst, this.caseFirst === 0 ? To.UpperFirst : this.caseFirst === 1 ? To.LowerFirst : To.Off);
    Icu.setAttribute(it, Attribute.Numeric, this.isNumeric ? To.On : To.Off);
    if (this.ignoresPunctuation !== null) Icu.setAttribute(it, Attribute.Alternate, this.ignoresPunctuation ? To.Shifted : To.NonIgnorable);
    Icu.setAttribute(it, Attribute.Normalization, To.On);
    this.isBackward = Icu.attributeOf(it, Attribute.French) === To.On;
    return (this.collator = it);
  }

  get isShifted(): boolean {
    if (this.ignoresPunctuation !== null || isEnglish(this.locale)) return this.ignoresPunctuation === true;
    return Icu.attributeOf(this.collator ?? this.open(), Attribute.Alternate) === To.Shifted;
  }

  private learn(c: u16): i32 {
    "use noinline";
    if (this.isMadeUp) return Counts.Unclear;
    const it = this.collator ?? this.open();
    if (c >= LATER_FROM) readWhatWasLeft();
    const [letter, rest] = Icu.weightsOf(it, c);
    const page = (this.pages[c >> 8] ??= new Int32Array(512));
    page[2 * (c & 255) + 1] = rest | 0;
    return (page[2 * (c & 255)] = letter | 0);
  }

  private letter(c: u16): i32 {
    "use inline";
    const page = c < 256 ? this.first : this.pages[c >> 8];
    return (page === null ? 0 : page[2 * (c & 255)]) || this.learn(c);
  }

  private rest(c: u16): i32 {
    return this.pages[c >> 8]![2 * (c & 255) + 1];
  }

  /** `from`, `start`: where they begin. `end`, `limit`: where they end. */
  private byUnits<A extends Narrow | Wide, B extends Narrow | Wide>(a: A, from: int, end: int, b: B, start: int, limit: int): int {
    let [i, j] = [from, start];
    while (i < end && j < limit && a.unit(i) === b.unit(j)) i++, j++;
    if (i === end && j === limit) return 0;
    const joins = Counts.Joins | Counts.Digit;
    while (i > from && (this.isAt(a, i, end, joins) || this.isAt(b, j, limit, joins))) i--, j--;
    let byAccent = 0, byCase = 0, kinds = 0, p = 0, q = 0;
    for (; ; i++, j++) {
      const unclear = ((p | q) & Counts.Alone) !== 0 ? Counts.Unclear | Counts.Joins : Counts.Unclear;
      while (i < end && ((p = this.letter(a.unit(i))) & Counts.Nothing) !== 0) i++;
      while (j < limit && ((q = this.letter(b.unit(j))) & Counts.Nothing) !== 0) j++;
      if (i === end) p = 0;
      if (j === limit) q = 0;
      if (((p | q) & unclear) !== 0) return UNDECIDED;
      if (p === 0 || q === 0) {
        if (p !== q) return p === 0 ? -1 : 1;
        return (kinds & Counts.Deep) !== 0 ? UNDECIDED : (byAccent || byCase) < 0 ? -1 : (byAccent || byCase) > 0 ? 1 : 0;
      }
      if ((p & q & Counts.Digit) !== 0) {
        while (i + 1 < end && a.unit(i) === 48 && isDigit(a.unit(i + 1))) i++;
        while (j + 1 < limit && b.unit(j) === 48 && isDigit(b.unit(j + 1))) j++;
        let [k, l, order] = [i, j, 0];
        for (; k < end && l < limit && isDigit(a.unit(k)) && isDigit(b.unit(l)); k++, l++) order ||= a.unit(k) - b.unit(l);
        while (k < end && isDigit(a.unit(k))) k++, (order = 1);
        while (l < limit && isDigit(b.unit(l))) l++, (order = -1);
        const mayGoOn = this.isAt(a, k, end, Counts.Unclear) || this.isAt(b, l, limit, Counts.Unclear);
        if (mayGoOn || Math.max(k - i, l - j) > LONGEST_NUMBER) return UNDECIDED;
        if (order !== 0) return order < 0 ? -1 : 1;
        [i, j] = [k - 1, l - 1];
        continue;
      }
      const x = a.unit(i), y = b.unit(j);
      if (p >>> 8 !== q >>> 8) {
        const more = Counts.Unclear | Counts.Joins;
        const isSure = ((p | q) & Counts.Alone) === 0 || !(this.isAt(a, i + 1, end, more) || this.isAt(b, j + 1, limit, more));
        return !isSure ? UNDECIDED : p >>> 8 < q >>> 8 ? -1 : 1;
      }
      if (x === y) continue;
      if ((p & q & Counts.More) !== 0 && ((p | q) & Counts.Deep) === 0) return orderOfSyllables(x, y);
      if (((p | q) & Counts.More) !== 0) return UNDECIDED;
      const r = this.rest(x), s = this.rest(y), accent = (r >>> 16) - (s >>> 16);
      kinds |= p | q;
      byAccent = this.isBackward ? accent || byAccent : byAccent || accent;
      byCase ||= (r & 0xffff) - (s & 0xffff);
    }
  }

  private isAt<A extends Narrow | Wide>(a: A, i: int, end: int, kinds: i32): boolean {
    "use inline";
    return i < end && (this.letter(a.unit(i)) & kinds) !== 0;
  }

  private withFirst<A extends Narrow | Wide>(x: A, a: string, b: string): int {
    const y = unitsOf(b), [i, j] = [offsetOf(a), offsetOf(b)];
    if (y instanceof Narrow) return this.byUnits(x, i, i + a.length, y, j, j + b.length);
    return this.byUnits(x, i, i + a.length, y, j, j + b.length);
  }

  private byFirstDifference(a: Narrow, i: int, count: int, b: Narrow, j: int, otherCount: int): int {
    "use inline";
    const same = commonPrefix(a, i, b, j, Math.min(count, otherCount));
    const p = same < count ? this.first[2 * a.unit(i + same)] : Counts.Known;
    const q = same < otherCount ? this.first[2 * b.unit(j + same)] : Counts.Known;
    if (((p | q) & NOT_PLAIN) !== 0 || (p & q & Counts.Known) === 0 || p >>> 8 === q >>> 8) return UNDECIDED;
    return p >>> 8 < q >>> 8 ? -1 : 1;
  }

  of(a: string, b: string): int {
    "use inline";
    const withFirst = (x: Narrow, i: int): int => ifNarrow<int>(b, (y, j) => this.byFirstDifference(x, i, a.length, y, j, b.length), () => UNDECIDED);
    const known = ifNarrow<int>(a, withFirst, () => UNDECIDED);
    return known !== UNDECIDED ? known : this.thoroughly(a, b);
  }

  private thoroughly(a: string, b: string): int {
    "use noinline";
    const x = unitsOf(a), known = x instanceof Narrow ? this.withFirst(x, a, b) : this.withFirst(x, a, b);
    return known !== UNDECIDED ? known : this.ask(a, b);
  }

  private ask(a: string, b: string): int {
    "use noinline";
    if (!this.isMadeUp) {
      const it = this.collator ?? this.open();
      if (isSomethingLeft() && (needsAll(a) || needsAll(b))) readWhatWasLeft();
      return Icu.orderBy(it, a, b);
    }
    this.isMadeUp = false;
    this.first.fill(0);
    return this.thoroughly(a, b);
  }
}

/** That begin with the same letter */
function orderOfSyllables(x: u16, y: u16): int {
  const tail = (x - 0xac00) % 28, other = (y - 0xac00) % 28;
  return x - tail === y - other && (tail === 0 || other === 0) ? UNDECIDED : x < y ? -1 : 1;
}
