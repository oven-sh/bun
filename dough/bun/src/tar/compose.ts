"use on demand";
import { Buf, charIn, encodeUtf16, zeros } from "../../rust/buf.ts";
import { type Bytes, cut, storeWtf8 } from "../../rust/bytes.ts";
import { Ref, orderOf } from "../../rust/core.ts";
import { saturatingAddUsize } from "../../rust/formatting.ts";
import { isAscii } from "../../rust/highway.ts";
import { fromU32 } from "../../rust/integers.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { encodeUtf16Char } from "../../rust/rare.ts";
import { Vec, partitionPoint, pinned, searchBy } from "../../rust/vec.ts";
import { ch, latin1, subarray } from "dough";
import { Utf8Chunks } from "../model/core/str/lossy.ts";
import { COMBINING_CLASSES, COMPOSING_BLOCKS, COMPOSITIONS } from "./compose/tables.ts";
import { ThrownTarErrorError } from "./error.ts";
import type { Entry } from "./reader.ts";

/** The combining class that is exempt from the rule that classes rise. */
const ABOVE_LEFT: u8 = 228;

const S_BASE: u32 = 44032;
const L_BASE: u32 = 0x1100;
const V_BASE: u32 = 4449;
const T_BASE: u32 = 4519;
const L_COUNT: u32 = 19;
const V_COUNT: u32 = 21;
const T_COUNT: u32 = 28;
const S_COUNT: u32 = L_COUNT * V_COUNT * T_COUNT;

function composePair(first: u32, second: u32): u32 | null {
  const result = searchBy(COMPOSITIONS, ([x2, x3]) => {
    return orderOf(x2, first) || orderOf(x3, second);
  });
  if (!!(result instanceof ThrownUsize)) return null;
  const x = result < 931 ? COMPOSITIONS[result][2] : null;
  return x;
}

function inRanges<T>(ranges: Lasting<T[]>, value: u32, bounds: (a: T) => [u32, u32]): T | null {
  "use inline";
  const index = partitionPoint(ranges, 0, ranges.length, range => bounds(range)[1] < value);
  return index < ranges.length && bounds(ranges[index])[0] <= value ? ranges[index] : null;
}

function combiningClass(c: u32): u8 {
  const x = inRanges(COMBINING_CLASSES, c, ([first, last]) => {
    return [first, last];
  });
  return x !== null ? x[2] : 0;
}

function mayCompose(c: u32): boolean {
  return inRanges<[u32, u32]>(COMPOSING_BLOCKS, c >>> 8, given => given) !== null;
}

/** UTF-8, or CESU-8 for a surrogate pair. `null` for anything else. */
function decode(bytes: Bytes): Pinned<Vec<u32>> | null | ThrownTarErrorError {
  const out = pinned(new Vec<u32>());
  out.reserve(bytes.length);
  let rest = bytes;
  for (;;) {
    const chunk = new Utf8Chunks(rest).next();
    if (chunk === null) break;
    const text = latin1(chunk.valid);
    for (let next: usize = 0; next < text.length;) {
      const found = charIn(text, next);
      next = next + found[1];
      out.push(found[0]);
    }
    const from = latin1(chunk.valid).length;
    if (from > rest.length || (from <= rest.length && rest.length - from === 0)) break;
    if (!(
      from <= rest.length &&
      rest.length - from >= 6 &&
      rest[from] === 237 &&
      rest[from + 1] >= 160 &&
      rest[from + 1] <= 175 &&
      rest[from + 2] >= 128 &&
      rest[from + 2] <= 191 &&
      rest[from + 3] === 237 &&
      rest[from + 4] >= 176 &&
      rest[from + 4] <= 191 &&
      rest[from + 5] >= 128 &&
      rest[from + 5] <= 191
    )) {
      return null;
    }
    const a = rest[from + 1];
    const b = rest[from + 2];
    const c = rest[from + 4];
    const d = rest[from + 5];
    const tail = cut(rest, from + 6);
    const a2 = a & 15;
    const b2 = b & 63;
    const c2 = c & 15;
    const d2 = d & 63;
    out.push((0x10000 + (((a2 << 16) | (b2 << 10) | (c2 << 6) | d2) >>> 0)) >>> 0);
    rest = tail;
  }
  return out;
}

/** A run of combining marks behind one character, each of a higher class than the one before. */
class Marks implements Value {
  constructor(
    readonly marks: Inline<Lasting<u32[]>, 10>,
    public count: usize,
    public lastClass: u8,
    /** The class of the character that ended the run, unless the input did. */
    public stopper: u8 | null,
  ) {}

  /** Takes marks from `chars[*read..]` while their classes keep rising. `null` past `MAX_MARKS`. */
  collect(this: Pinned<Marks>, chars: Lasting<u32[]>, read: Ref<usize>): true | null {
    for (;;) {
      const at = this.count;
      if (at >= 10) return null;
      const readAt = read.value;
      if (readAt >= chars.length) {
        this.stopper = null as u8 | null;
        return true;
      }
      const c = chars[readAt];
      const class_ = combiningClass(c);
      if (this.lastClass >= class_ && this.lastClass !== ABOVE_LEFT && class_ !== ABOVE_LEFT) {
        this.stopper = class_;
        return true;
      }
      this.marks[at] = c;
      read.value = saturatingAddUsize(read.value, 1);
      this.lastClass = class_;
      this.count = saturatingAddUsize(this.count, 1);
    }
  }

  remove(this: Pinned<Marks>, index: usize): void {
    "use inline";
    this.marks.copyWithin(index, saturatingAddUsize(index, 1), this.count);
    this.count = Math.max(this.count - 1, 0);
  }

  asSlice(this: Pinned<Marks>): Lasting<u32[]> {
    "use inline";
    return this.count <= 10 ? subarray(this.marks, 0, this.count) : [];
  }
}

/** `null` past `MAX_MARKS`. `out` has room for all of `chars`. */
function composeChars(chars: Lasting<u32[]>, out: Pinned<Vec<u32>>): true | null {
  let read: usize = 0;
  outer: for (;;) {
    const at = read;
    if (at >= chars.length) break;
    const first = chars[at];
    let current: u32 = first;
    read = saturatingAddUsize(read, 1);
    for (;;) {
      if (read >= chars.length) {
        out.push(current);
        break outer;
      }
      const next = chars[read];
      read = saturatingAddUsize(read, 1);
      if (!mayCompose(next)) {
        out.push(current);
        current = next;
        continue;
      }
      const lIndex = (current - L_BASE) >>> 0;
      const sIndex = (current - S_BASE) >>> 0;
      if (lIndex < L_COUNT) {
        const vIndex = (next - V_BASE) >>> 0;
        if (vIndex < V_COUNT) {
          current = (S_BASE + (Math.imul(((Math.imul(lIndex, V_COUNT) >>> 0) + vIndex) >>> 0, T_COUNT) >>> 0)) >>> 0;
        } else {
          out.push(current);
          current = next;
        }
        continue;
      }
      if (sIndex < S_COUNT && sIndex % T_COUNT === 0) {
        const tIndex = (next - T_BASE) >>> 0;
        if (0 < tIndex && tIndex < T_COUNT) {
          current = (current + tIndex) >>> 0;
        } else {
          out.push(current);
          current = next;
        }
        continue;
      }
      const composed = composePair(current, next);
      if (composed !== null) {
        current = composed;
        continue;
      }
      const class_ = combiningClass(next);
      if (class_ === 0) {
        out.push(current);
        current = next;
        continue;
      }
      // A mark behind `next` may still combine, unless one in between has its class or a higher one.
      const marks = pinned(new Marks(/* marks */ new Array<u32>(10).fill(next), /* count */ 1, class_, /* stopper */ null));
      const ref = new Ref<usize>(read);
      const result = marks.collect(chars, ref);
      read = ref.value;
      if (result === null) return null;
      let i: usize = 1;
      for (;;) {
        const all = marks.asSlice();
        if (i >= all.length) break;
        const mark = all[i];
        const composed = composePair(current, mark);
        if (composed === null) {
          i = saturatingAddUsize(i, 1);
          continue;
        }
        current = composed;
        marks.remove(i);
        // The mark that is gone may have been what kept the next one out.
        if (marks.count > 0 && i === marks.count && marks.stopper === marks.lastClass) {
          const all = marks.asSlice();
          marks.lastClass = all.length > 0 ? combiningClass(all[all.length - 1]) : 0;
          const ref = new Ref<usize>(read);
          const collect = marks.collect(chars, ref);
          read = ref.value;
          if (collect === null) return null;
        }
        i = 0;
      }
      out.push(current);
      out.add(marks.asSlice());
      if (marks.stopper === marks.lastClass) {
        let lastClass: u8 = marks.lastClass;
        for (;;) {
          if (read >= chars.length) break;
          const c = chars[read];
          const class2 = combiningClass(c);
          if (lastClass > class2) break;
          read = saturatingAddUsize(read, 1);
          lastClass = class2;
          out.push(c);
        }
      }
      continue outer;
    }
  }
  return true;
}

/** `null` if `name` does not convert: Windows then takes each byte for one UTF-16 unit. */
function compose(name: Bytes): Pinned<Vec<u32>> | null | ThrownTarErrorError {
  const chars = decode(name);
  if (chars instanceof ThrownTarErrorError) return chars;
  if (chars === null) return null;
  const out = pinned(new Vec<u32>());
  out.reserve(chars.length);
  return composeChars(chars.all(), out) !== null ? out : null;
}

/** Whether `compose` would return something. */
export function converts(name: Bytes): boolean | ThrownTarErrorError {
  "use inline";
  if (isAscii(name)) return true;
  const result = compose(name);
  if (result instanceof ThrownTarErrorError) return result;
  return result !== null;
}

function pushUtf8(out: Pinned<Buf>, c: u32): void {
  "use inline";
  const c2 = fromU32(c) ?? 65533;
  const room = zeros(4);
  const length = storeWtf8(room, c2);
  out.addText(latin1(room.subarray(0, length)));
}

/** The name an entry gets when it is written on Windows, or `null` if `name` does not convert. */
export function windowsName(name: Bytes): Pinned<Buf> | null | ThrownTarErrorError {
  const out = pinned(new Buf());
  out.reserve(name.length);
  if (isAscii(name)) {
    out.add(name);
  } else {
    const chars = compose(name);
    if (chars instanceof ThrownTarErrorError) return chars;
    if (chars === null) return null;
    for (const c of chars.all()) pushUtf8(out, c);
  }
  for (let i = 0; i < out.length; i++) if (out.room[i] === ch("\\")) out.room[i] = ch("/");
  return out;
}

/** Appends the path of `entry` as Windows sees it. */
export function toUtf16(entry: Pinned<Entry>, out: Pinned<Vec<u16>>): true | ThrownTarErrorError {
  const name = entry.getPath();
  out.reserve(name.length);
  if (entry.pathIsFinal) {
    const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(name);
    for (let chunk = iterator.next(); chunk !== null; chunk = iterator.next()) {
      const parts: [string, string] = chunk.invalid.length === 0 ? [latin1(chunk.valid), ""] : [latin1(chunk.valid), "\xef\xbf\xbd"];
      for (const part of [parts[0], parts[1]] as const) {
        for (const item of encodeUtf16(part)) out.push(item);
      }
    }
    return true;
  }
  if (entry.pathIsUtf8 && !isAscii(name)) {
    const chars = compose(name);
    if (chars instanceof ThrownTarErrorError) return chars;
    if (chars !== null) {
      for (const c of chars.all()) {
        const c2 = fromU32(c) ?? 65533;
        out.add(encodeUtf16Char(c2, [0, 0]));
      }
      return true;
    }
  }
  for (const item of name) out.push(item);
  return true;
}
