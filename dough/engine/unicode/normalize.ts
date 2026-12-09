"use dough";
import { check, findEither, fixed, Narrow, offsetOf, staleBytes, store16, swap, TextBuilder, unitsOf, utf16, Wide } from "dough";
import { CodeMap, MAX_STRING_LENGTH, Reader, throwRange } from "../index.ts";
import type { CodePoint } from "../index.ts";
import { COMBINING_CLASSES, DECOMPOSITIONS } from "./normalize-data.ts";

export type Form = "NFC" | "NFD" | "NFKC" | "NFKD";

/** What the table says of a code point. Above these bits is where its parts are. */
const enum N {
  Class = 63,
  /** It, or its first part, can be composed with what is before it. */
  Second = 64,
  /** It decomposes, and is what its parts compose to. */
  Pair = 128,
  Excluded = 256,
  Compatible = 512,
  /** It decomposes, and one of the parts has a compatible decomposition. */
  PartlyCompatible = 1024,
  Shift = 11,
}

const enum Hangul {
  First = 0xac00,
  Last = 0xd7a3,
  Lead = 0x1100,
  Vowel = 0x1161,
  BeforeTail = 0x11a7,
  Leads = 19,
  Vowels = 21,
  Tails = 28,
}

/** The bits of `N` from `Second` on, and above them */
const enum Brief {
  Shift = 6,
  Syllable = 32,
  /** It has a class, or begins a pair of surrogates that may stand for something of which there is anything to say. */
  Always = 64,
}

class Tables {
  readonly info = new CodeMap();
  /** The number of parts, then the parts. */
  readonly parts: CodePoint[] = [];
  readonly pairs = new Map<int, CodePoint>();
  /** By code unit, in `Brief` */
  readonly briefs: Fixed<u8> = fixed<u8>(0x10000, 0);

  constructor() {
    const classes = new Reader(COMBINING_CLASSES, 0);
    for (let c = 0; classes.more(); ) {
      c += classes.next();
      const end = c + classes.next();
      for (const rank = classes.next(); c < end; c++) this.info.set(c, rank);
    }
    for (let c = Hangul.Vowel; c < Hangul.Vowel + Hangul.Vowels; c++) this.info.set(c, N.Second);
    for (let c = Hangul.BeforeTail + 1; c < Hangul.BeforeTail + Hangul.Tails; c++) this.info.set(c, N.Second);
    this.readDecompositions();
    for (let c = this.info.find(0, 0x10ffff); c >= 0; c = this.info.find(c + 1, 0x10ffff)) {
      if (this.reaches(c, N.Compatible)) this.add(c, N.PartlyCompatible);
      const info = this.info.get(c);
      if ((info & N.Pair) !== 0) this.add(c, this.info.get(this.parts[(info >> N.Shift) + 1]) & N.Second);
      if ((info & N.Pair) !== 0) this.abbreviate(this.parts[(info >> N.Shift) + 1]);
      this.abbreviate(c);
    }
    for (let c: int = Hangul.First; c <= Hangul.Last; c++) this.briefs[c] = Brief.Syllable;
  }

  private abbreviate(c: CodePoint): void {
    const info = this.info.get(c);
    if (c > 0xffff) this.briefs[0xd7c0 + (c >> 10)] = Brief.Always;
    else this.briefs[c] = ((info >> Brief.Shift) & 31) | ((info & N.Class) !== 0 ? Brief.Always : 0);
  }

  private add(c: CodePoint, bits: i32): void {
    this.info.set(c, this.info.get(c) | bits);
  }

  private readDecompositions(): void {
    const r = new Reader(DECOMPOSITIONS, 0);
    const last: i32[] = [];
    let c = 0;
    while (r.more()) {
      const start = r.at;
      let again = 0;
      for (let round = 0; round <= again; round++) {
        r.at = start;
        c += r.next();
        const shape = r.next();
        const count = 0 + Math.trunc(shape / 3);
        this.add(c, (N.Pair << shape % 3) | (this.parts.length << N.Shift));
        this.parts.push(count);
        for (let i = 0; i < count; i++) {
          if (i === last.length) last.push(0);
          last[i] += r.signed();
          this.parts.push(last[i]);
        }
        if (shape % 3 === 0) {
          this.pairs.set(last[0] * 0x110000 + last[1], c);
          this.add(last[1], N.Second);
        }
        const end = r.at;
        if (r.more() && r.next() === 0) again = r.next();
        else r.at = end;
      }
    }
  }

  private reaches(c: CodePoint, bit: i32): boolean {
    const info = this.info.get(c);
    if ((info & bit) !== 0) return true;
    if ((info & (N.Pair | N.Excluded)) === 0) return false;
    const at = info >> N.Shift;
    for (let i = 1; i <= this.parts[at]; i++) if (this.reaches(this.parts[at + i], bit)) return true;
    return false;
  }

  /** `kinds`: which decompositions to follow. */
  decompose(c: CodePoint, kinds: i32, out: CodePoint[]): void {
    if (c >= Hangul.First && c <= Hangul.Last) {
      const n = c - Hangul.First;
      out.push(Hangul.Lead + Math.trunc(n / 588), Hangul.Vowel + Math.trunc((n % 588) / Hangul.Tails));
      if (n % Hangul.Tails !== 0) out.push(Hangul.BeforeTail + (n % Hangul.Tails));
      return;
    }
    const info = this.info.get(c);
    if ((info & kinds) !== 0) {
      const at = info >> N.Shift;
      for (let i = 1; i <= this.parts[at]; i++) this.decompose(this.parts[at + i], kinds, out);
      return;
    }
    out.push(c);
  }

  /** Sorts each run of marks by class, keeping the order within a class. */
  reorder(text: CodePoint[]): void {
    for (let start = 0; start < text.length; start++) {
      let end = start;
      while (end < text.length && (this.info.get(text[end]) & N.Class) !== 0) end++;
      if (end - start > 16) {
        const sorted = text.slice(start, end).sort((a, b) => (this.info.get(a) & N.Class) - (this.info.get(b) & N.Class));
        for (let i = start; i < end; i++) text[i] = sorted[i - start];
      } else {
        for (let i = start + 1; i < end; i++) {
          const rank = this.info.get(text[i]) & N.Class;
          for (let j = i; j > start && (this.info.get(text[j - 1]) & N.Class) > rank; j--) swap(text, j - 1, j);
        }
      }
      start = end;
    }
  }

  /** Or 0. */
  private composed(a: CodePoint, b: CodePoint): CodePoint {
    if (b >= Hangul.Vowel && b < Hangul.Vowel + Hangul.Vowels) {
      const isLead = a >= Hangul.Lead && a < Hangul.Lead + Hangul.Leads;
      return isLead ? Hangul.First + (a - Hangul.Lead) * 588 + (b - Hangul.Vowel) * Hangul.Tails : 0;
    }
    if (b > Hangul.BeforeTail && b < Hangul.BeforeTail + Hangul.Tails) {
      const lacksTail = a >= Hangul.First && a <= Hangul.Last && (a - Hangul.First) % Hangul.Tails === 0;
      return lacksTail ? a + b - Hangul.BeforeTail : 0;
    }
    return this.pairs.get(a * 0x110000 + b) ?? 0;
  }

  compose(text: CodePoint[]): void {
    let kept = 0;
    let starter = -1;
    let lastClass = 0;
    for (const c of text) {
      const info = this.info.get(c);
      const rank = info & N.Class;
      if ((info & N.Second) !== 0 && starter >= 0 && (starter === kept - 1 || (lastClass !== 0 && lastClass < rank))) {
        const both = this.composed(text[starter], c);
        if (both !== 0) {
          text[starter] = both;
          continue;
        }
      }
      if (rank === 0) starter = kept;
      lastClass = rank;
      text[kept++] = c;
    }
    text.length = kept;
  }
}

let tables: ForAll<Tables | null> = null;

export function isVirama(c: CodePoint): boolean {
  const { info } = (tables ??= new Tables());
  return (info.get(c) & N.Class) === (info.get(0x94d) & N.Class);
}

/** For `findEither`: a byte from 128 on */
const HIGH = 0x800080;

function countBelow(s: Wide, start: u32, count: u32, least: u16): int {
  const end = Math.min(start + count, s.length);
  let i = start;
  while (i < end && s.unit(i) < least) i++;
  return i - start;
}

export function isReordered(c: CodePoint): boolean {
  return ((tables ??= new Tables()).info.get(c) & N.Class) !== 0;
}

/** Up to where `s` is normalized for sure from `from` on, whatever follows. */
function settled<S extends Narrow | Wide>(t: Tables, s: string, units: S, from: int, suspect: i32, composes: boolean): int {
  const start = offsetOf(s);
  const end = Math.min(start + s.length, units.length);
  const { briefs } = t;
  const matters = (suspect >> Brief.Shift) | Brief.Always | (composes ? 0 : Brief.Syllable);
  check(briefs.length >= 0x10000);
  let safe = from;
  let lastClass = 0;
  for (let i = from; i < s.length; i++) {
    let at = (start + i) >>> 0;
    while (at < end && (briefs[units.unit(at)] & matters) === 0) at++;
    if (at === end) return s.length;
    if (at > start + i) {
      i = at - start;
      safe = i - 1;
      lastClass = 0;
    }
    const unit = units.unit(at);
    const c = (unit & 0xfc00) === 0xd800 ? s.codePointAt(i)! : unit;
    const info = t.info.get(c);
    const rank = info & N.Class;
    if ((info & suspect) !== 0 || (rank !== 0 && rank < lastClass) || (!composes && c >= Hangul.First && c <= Hangul.Last)) return safe;
    if (rank === 0) safe = i;
    lastClass = rank;
    if (c > 0xffff) i++;
  }
  return s.length;
}

/** In one go. Null if it gets much longer. */
function decomposed<S extends Narrow | Wide>(t: Tables, s: string, units: S, suspect: i32, kinds: i32): string | null {
  const start = offsetOf(s);
  const end = Math.min(start + s.length, units.length);
  const { briefs } = t;
  const matters = (suspect >> Brief.Shift) | Brief.Always | Brief.Syllable;
  check(briefs.length >= 0x10000);
  const out = staleBytes(s.length * 6 + 64);
  const text: CodePoint[] = [];
  let n: usize = 0;
  const put = (unit: int): void => {
    store16(out, n, unit & 0xffff);
    n += 2;
  };
  for (let at = start >>> 0; at < end; ) {
    for (; at < end && (briefs[units.unit(at)] & matters) === 0; at++) put(units.unit(at));
    for (; at < end && (briefs[units.unit(at)] & matters) !== 0; at++) {
      const c = (units.unit(at) & 0xfc00) === 0xd800 ? s.codePointAt(at - start)! : units.unit(at);
      if (c > 0xffff) at++;
      t.decompose(c, kinds, text);
      if (n + text.length * 4 + (end - at) * 2 > out.length) return null;
    }
    t.reorder(text);
    for (const c of text) {
      if (c > 0xffff) put(0xd7c0 + (c >> 10));
      put(c > 0xffff ? 0xdc00 + (c & 1023) : c);
    }
    text.length = 0;
  }
  return utf16(out.subarray(0, n));
}

export function normalize(s: string, form: Form): string {
  const composes = form === "NFC" || form === "NFKC";
  const isCompatible = form === "NFKC" || form === "NFKD";
  const units = unitsOf(s);
  const least = isCompatible ? 0xa0 : composes ? 0x300 : 0xc0;
  const start = offsetOf(s);
  if (units instanceof Narrow && least > 0xff) return s;
  const plain =
    units instanceof Narrow ? findEither(units, start, start + s.length, HIGH, HIGH) - start : countBelow(units, start, s.length, least);
  if (plain === s.length) return s;
  const t = (tables ??= new Tables());
  const suspect = (composes ? N.Second | N.Excluded : N.Pair | N.Excluded) | (isCompatible ? N.PartlyCompatible : 0);
  const from = (at: int): int =>
    units instanceof Narrow ? settled(t, s, units, at, suspect, composes) : settled(t, s, units, at, suspect, composes);
  let safe = from(Math.max(plain - 1, 0));
  if (safe === s.length) return s;
  const kinds = N.Pair | N.Excluded | (isCompatible ? N.Compatible : 0);
  if (!composes && s.length < 1 << 20) {
    const quick = units instanceof Narrow ? decomposed(t, s, units, suspect, kinds) : decomposed(t, s, units, suspect, kinds);
    if (quick !== null) return quick;
  }
  const out = new TextBuilder();
  const text: CodePoint[] = [];
  for (let done = 0; out.addPart(s, done, safe), safe < s.length; safe = from(done)) {
    for (done = safe; done < s.length; done++) {
      const c = s.codePointAt(done)!;
      const staysApart = (t.info.get(c) & (suspect | N.Class)) === 0 && (composes || c < Hangul.First || c > Hangul.Last);
      if (staysApart && done > safe) break;
      if (c > 0xffff) done++;
      t.decompose(c, kinds, text);
      if (out.length + text.length > MAX_STRING_LENGTH) throwRange("Invalid string length");
    }
    t.reorder(text);
    if (composes) t.compose(text);
    for (const c of text) out.addCodePoint(c);
    text.length = 0;
  }
  if (out.length > MAX_STRING_LENGTH) throwRange("Invalid string length");
  return out.finish();
}
