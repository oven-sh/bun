"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { filled, sortPart } from "../../rust/vec.ts";
import { ch } from "dough";
import { NAME_MINIFIER_DEFAULT_HEAD, NAME_MINIFIER_DEFAULT_TAIL, NameMinifier } from "./nodes.ts";
import { filled256U32 } from "../common/members.ts";

export const CHAR_FREQ_COUNT: usize = 64;

class CharAndCount implements Value {
  constructor(
    readonly char: u8,
    readonly count: i32,
    readonly index: usize,
  ) {}

  static default(): CharAndCount {
    return new CharAndCount(0, 0, 0);
  }
}

const SCAN_BIG_CHUNK_SIZE: usize = 0x400;

export function charFreqScan(self: Lasting<i32[]>, text: Bytes, delta: i32): void {
  "use inline";
  if (delta === 0) return;
  if (text.length < SCAN_BIG_CHUNK_SIZE) {
    scanSmall(self, text, delta);
    return;
  }
  scanBig(self, text, delta);
}

export function charFreqInclude(self: Lasting<i32[]>, other: Lasting<i32[]>): void {
  "use inline";
  // PERF: candidate for SIMD add — profile
  for (let i = 0; i < 64; i++) {
    const r = other[i];
    self[i] = (self[i] + r) | 0;
  }
}

export function charFreqCompile(self: Lasting<i32[]>): NameMinifier {
  const arr = filled(64, CharAndCount.default());
  const count = Math.min(64, NAME_MINIFIER_DEFAULT_TAIL.length);
  const count2 = Math.min(count, 64);
  for (let i = 0; i < count2; i++) {
    const char = NAME_MINIFIER_DEFAULT_TAIL[i];
    const freq = self[i];
    arr[i] = new CharAndCount(char, freq, i);
  }
  // Do NOT route through `CharAndCount.lessThan` and map
  // false→Greater — that comparator never returns `Equal`, which
  // violates `sort_unstable_by`'s total-order contract (Rust 1.81+
  // is permitted to panic on inconsistent comparators). `index` is
  // unique so equality is unreachable in practice, but keep the
  // comparator well-formed regardless.
  // descending by count, then ascending by (index, char).
  sortPart(arr, 0, 64, (x, y) => {
    const order = orderOf(y.count, x.count);
    const order2 = order !== 0 ? order : orderOf(x.index, y.index);
    return order2 !== 0 ? order2 : orderOf(x.char, y.char);
  });
  const array: Lasting<CharAndCount[]> = arr.slice();
  const minifier = NameMinifier.init();
  minifier.head.reserveExactly(Math.max(NAME_MINIFIER_DEFAULT_HEAD.length - minifier.head.length, 0));
  minifier.tail.reserveExactly(Math.max(NAME_MINIFIER_DEFAULT_TAIL.length - minifier.tail.length, 0));
  // TODO: investigate counting number of < 0 and > 0 and pre-allocating
  for (const item of array) {
    if (item.char < ch("0") || item.char > ch("9")) minifier.head.push(item.char);
    minifier.tail.push(item.char);
  }
  return minifier;
}

function scanBig(out: Lasting<i32[]>, text: Bytes, delta: i32): void {
  // Four count tables fed round-robin so a run of the same byte does not
  // serialize on one counter's store-to-load latency; summed at the end.
  const counts: [Lasting<u32[]>, Lasting<u32[]>, Lasting<u32[]>, Lasting<u32[]>] = [
    filled256U32(0),
    filled256U32(0),
    filled256U32(0),
    filled256U32(0),
  ];
  const length = text.length;
  const count = Math.trunc(length / 8);
  const tail = text.subarray(length - (length % 8));
  for (let i = 0; i < count; i++) {
    const word = text.subarray(i * 8, (i + 1) * 8);
    const at = word[0];
    counts[0][at] = (counts[0][at] + 1) >>> 0;
    const wordAt = word[1];
    counts[1][wordAt] = (counts[1][wordAt] + 1) >>> 0;
    const at2 = word[2];
    counts[2][at2] = (counts[2][at2] + 1) >>> 0;
    const at3 = word[3];
    counts[3][at3] = (counts[3][at3] + 1) >>> 0;
    const at4 = word[4];
    counts[0][at4] = (counts[0][at4] + 1) >>> 0;
    const at10 = word[5];
    counts[1][at10] = (counts[1][at10] + 1) >>> 0;
    const at11 = word[6];
    counts[2][at11] = (counts[2][at11] + 1) >>> 0;
    const at12 = word[7];
    counts[3][at12] = (counts[3][at12] + 1) >>> 0;
  }
  for (const c of tail) counts[0][c] = (counts[0][c] + 1) >>> 0;
  const total = (c: u8): i32 => Math.imul((((((counts[0][c] + counts[1][c]) >>> 0) + counts[2][c]) >>> 0) + counts[3][c]) | 0, delta) | 0;
  // Accumulate (`+=`): `scan` is called once per text with mixed deltas.
  for (let i = 0; i < 26; i++) {
    const more = total(ch("a") + i);
    out[i] = (out[i] + more) | 0;
    const more2 = total(ch("A") + i);
    const at = 26 + i;
    out[at] = (out[at] + more2) | 0;
  }
  for (let i = 0; i < 10; i++) {
    const more = total(ch("0") + i);
    const at = 52 + i;
    out[at] = (out[at] + more) | 0;
  }
  const more = total(ch("_"));
  out[62] = (out[62] + more) | 0;
  const more2 = total(ch("$"));
  out[63] = (out[63] + more2) | 0;
}

function scanSmall(out: Lasting<i32[]>, text: Bytes, delta: i32): void {
  // The field is naturally aligned, so operate on `out` directly
  // (same treatment as `scanBig`).
  for (const c of text) {
    // Indices follow `NameMinifier.DEFAULT_TAIL` order
    // (`a-zA-Z0-9_$` → 0..63), matching `scanBig` which writes digits
    // at `out[52 + i]`. Starting digits at 53 instead would shift `'0'`
    // to 53 and make `'9'` collide with `'_'` at 62, leaving slot 52 cold
    // for `<32`-byte inputs and slightly skewing minified-name ranking
    // when digits/underscores appear.
    let i: usize;
    switch (c) {
      case ch("a"):
      case ch("b"):
      case ch("c"):
      case ch("d"):
      case ch("e"):
      case ch("f"):
      case ch("g"):
      case ch("h"):
      case ch("i"):
      case ch("j"):
      case ch("k"):
      case ch("l"):
      case ch("m"):
      case ch("n"):
      case ch("o"):
      case ch("p"):
      case ch("q"):
      case ch("r"):
      case ch("s"):
      case ch("t"):
      case ch("u"):
      case ch("v"):
      case ch("w"):
      case ch("x"):
      case ch("y"):
      case ch("z"):
        i = c - 97;
        break;
      case ch("A"):
      case ch("B"):
      case ch("C"):
      case ch("D"):
      case ch("E"):
      case ch("F"):
      case ch("G"):
      case ch("H"):
      case ch("I"):
      case ch("J"):
      case ch("K"):
      case ch("L"):
      case ch("M"):
      case ch("N"):
      case ch("O"):
      case ch("P"):
      case ch("Q"):
      case ch("R"):
      case ch("S"):
      case ch("T"):
      case ch("U"):
      case ch("V"):
      case ch("W"):
      case ch("X"):
      case ch("Y"):
      case ch("Z"):
        i = c - 39;
        break;
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
        i = c + 4;
        break;
      case ch("_"):
        i = 62;
        break;
      case ch("$"):
        i = 63;
        break;
      default:
        continue;
    }
    out[i] = (out[i] + delta) | 0;
  }
}
