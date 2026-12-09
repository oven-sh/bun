"use dough";
"use on demand";
// Numbers without ICU, once it has shown how they look
import { makeLatin1, makeUtf16, putInt } from "dough";
import { Digits, Prefers } from "./digits.ts";

/** In the low four bits */
const given: Inline<Uint8Array, 64> = new Uint8Array(64);

/** 0.`given` times 10 to the power of `point` */
class Decimal implements Value {
  count: int = 0;
  point: int = 1;
  /** The last digit, which rounding has changed */
  last: u8 = 0;

  at(i: int): u8 {
    return i < 0 || i >= this.count ? 0 : i === this.count - 1 ? this.last : given[i & 63] & 15;
  }
}

function read(size: number): Decimal {
  const d = new Decimal();
  if (size === 0) return d;
  const all = String(size);
  let isAfterPoint = false;
  d.point = 0;
  for (let i = 0; i < all.length; i++) {
    const c = all.charCodeAt(i);
    if (c === 101) {
      d.point += Number(all.slice(i + 1)) | 0;
      break;
    }
    if (c === 46) isAfterPoint = true;
    else if (d.count > 0 || c !== 48) {
      given[d.count++] = c & 15;
      if (!isAfterPoint) d.point++;
    } else if (isAfterPoint) d.point--;
  }
  while (given[d.count - 1] === 0) d.count--;
  d.last = given[d.count - 1];
  return d;
}

const enum Mode {
  Ceil,
  Floor,
  Expand,
  Trunc,
  HalfCeil,
  HalfEven = 8,
}

function goesAway(mode: int, half: int, isNegative: boolean, isOdd: boolean): boolean {
  if (half !== 0 && mode >= Mode.HalfCeil) return half > 0;
  if (mode === Mode.HalfEven) return isOdd;
  return (mode & 3) === Mode.Expand || ((mode & 3) === Mode.Ceil ? !isNegative : (mode & 3) === Mode.Floor && isNegative);
}

function rounded(count: int, point: int, keep: int, mode: int, isNegative: boolean): Decimal {
  const r = new Decimal();
  let isAway = false;
  let end = count;
  if (keep < count) {
    const next = keep < 0 ? 0 : given[keep];
    const half = next !== 5 ? (next > 5 ? 1 : -1) : keep + 1 < count ? 1 : 0;
    isAway = goesAway(mode, half, isNegative, keep > 0 && (given[keep - 1] & 1) === 1);
    for (end = Math.max(keep, 0); end > 0 && given[end - 1] === (isAway ? 9 : 0); ) end--;
  }
  if (end === 0 && !isAway) return r;
  r.count = Math.max(end, 1);
  r.point = end > 0 ? point : point + 1 - Math.min(keep, 0);
  r.last = end > 0 ? (given[end - 1] + (isAway ? 1 : 0)) & 15 : 1;
  return r;
}

const exponentFor = (point: int): int => Math.min(Math.max(Math.floor((point - 1) / 3) * 3, 0), 12);

function isWide(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 255) return true;
  return false;
}

/** How digits are written */
export class Marks {
  constructor(
    readonly zero: u16,
    readonly group: string,
    /** The sizes of the last group and of those before it, and how many digits it takes for there to be any */
    readonly last: int,
    readonly others: int,
    readonly least: int,
  ) {}
}

/** What ICU has written around the digits, and between them for a point, if there is one */
export class Around implements Value {
  constructor(
    readonly before: string,
    readonly point: string,
    readonly after: string,
  ) {}
}

export class QuickNumbers {
  /** By the sign, whether it is shown as one or as zero, and the power of a thousand: what goes before, and what goes after */
  private readonly around: (string | null)[] = new Array<string | null>(80).fill(null);
  private point = "";
  /** What makes the last place the units, if it is the nearest that counts */
  private readonly scale: number;

  constructor(
    private readonly digits: Digits,
    private readonly marks: Marks,
    private readonly shift: int,
    private readonly isCompact: boolean,
  ) {
    const isToNearest = digits.prefers === Prefers.Places && digits.mode >= Mode.HalfCeil && !isCompact;
    this.scale = isToNearest && digits.mostPlaces + shift < 10 ? 10 ** (digits.mostPlaces + shift) : NaN;
  }

  /** What is known of English without asking */
  knowsSigns(): void {
    this.point = ".";
    for (let kind = 0; kind < 16; kind += 2) (this.around[kind] = (kind & 2) !== 0 ? "-" : ""), (this.around[kind + 1] = "");
  }

  /** `grown`: what rounding has added to `point` */
  private usesPlaces(point: int, grown: int): boolean {
    const d = this.digits;
    if (d.prefers === Prefers.Places || d.prefers === Prefers.Figures) return d.prefers === Prefers.Places;
    const more = point + d.mostPlaces - d.mostFigures || grown;
    return d.prefers === Prefers.More ? more > 0 : more <= 0;
  }

  private round(d: Decimal, point: int, isNegative: boolean): Decimal {
    const { mostPlaces, mostFigures, mode } = this.digits;
    return rounded(d.count, point, this.usesPlaces(point, 0) ? point + mostPlaces : mostFigures, mode, isNegative);
  }

  /** `count` is negative if it takes all digits to tell. */
  private nearest(size: number): Decimal {
    const r = new Decimal(), scaled = size * this.scale, below = Math.floor(scaled), rest = scaled - below;
    if (!(scaled < 2e9) || Math.abs(rest - 0.5) < 0.001) r.count = -1;
    else if (scaled > 0.5) {
      r.count = putInt(given, 0, (rest > 0.5 ? below + 1 : below) | 0);
      r.point = r.count - this.digits.mostPlaces;
      while (given[(r.count - 1) & 63] === 48) r.count--;
      r.last = given[(r.count - 1) & 63] & 15;
    }
    return r;
  }

  private put<T extends Uint8Array | Uint16Array>(into: T, r: Decimal, whole: int, places: int, before: string, after: string): void {
    const { zero, group, last, others, least } = this.marks;
    let at = 0;
    const add = (text: string): void => {
      for (let i = 0; i < text.length; i++) into[at++] = text.charCodeAt(i);
    };
    add(before);
    let untilGroup = whole < least ? whole : ((whole - last - 1) % others) + 1;
    for (let left = whole; left > 0; left--) {
      into[at++] = zero + r.at(r.point - left);
      if (--untilGroup > 0 || left === 1) continue;
      add(group);
      untilGroup = left - 1 > last ? others : last;
    }
    if (places > 0) add(this.point);
    for (let i = 0; i < places; i++) into[at++] = zero + r.at(r.point + i);
    add(after);
  }

  /** Null if there is something that it has not seen yet, and `seen` does not have */
  write(x: number, seen: Around | null): string | null {
    const { digits, marks } = this;
    const isNegative = x < 0 || Object.is(x, -0);
    let r = this.nearest(Math.abs(x)), point = 1, exponent = 0;
    if (r.count < 0) {
      const d = read(Math.abs(x));
      if (d.count > 0) point = d.point + this.shift;
      if (this.isCompact) {
        exponent = exponentFor(point);
        exponent = exponentFor(this.round(d, point - exponent, isNegative).point + exponent);
        point -= exponent;
      }
      r = this.round(d, point, isNegative);
    }
    const whole = Math.max(r.point, digits.leastWhole);
    const needed = Math.max(r.count - r.point, 0);
    const least = this.usesPlaces(point, r.count > 0 ? r.point - point : 0) ? digits.leastPlaces : digits.leastFigures - r.point;
    const places = needed === 0 && digits.strips ? 0 : Math.max(needed, least);
    const isOne = r.count === 1 && r.last === 1 && r.point === 1 && places === 0;
    const kind = (isNegative ? 2 : 0) + (isOne ? 4 : 0) + (r.count === 0 ? 8 : 0) + Math.trunc(exponent / 3) * 16;
    if (seen !== null) {
      this.around[kind] = seen.before;
      this.around[kind + 1] = seen.after;
      if (places > 0) this.point = seen.point;
    }
    const before = this.around[kind];
    if (before === null || (places > 0 && this.point === "")) return null;
    const after = this.around[kind + 1]!, groups = whole < marks.least ? 0 : Math.trunc((whole - marks.last - 1) / marks.others) + 1;
    const length = before.length + whole + groups * marks.group.length + (places > 0 ? this.point.length + places : 0) + after.length;
    const hasWideMark = (groups > 0 && isWide(marks.group)) || (places > 0 && isWide(this.point));
    if (marks.zero > 255 || hasWideMark || isWide(before) || isWide(after)) {
      return makeUtf16(length, into => this.put(into, r, whole, places, before, after));
    }
    return makeLatin1(length, into => this.put(into, r, whole, places, before, after));
  }
}
