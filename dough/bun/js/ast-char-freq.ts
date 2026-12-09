import { ch } from "dough";
import { madeTimes } from "../rust/core.ts";
import { scanBig, scanSmall } from "./by-hand.ts";
import { NAME_MINIFIER_DEFAULT_HEAD, NAME_MINIFIER_DEFAULT_TAIL, NameMinifier } from "./ast-nodes.ts";

export const CHAR_FREQ_COUNT = 64;

class CharAndCount implements Value {
  constructor(
    public char: u8,
    public count: i32,
    public index: usize,
  ) {}

  static initial(): CharAndCount {
    return new CharAndCount(0, 0, 0);
  }

  become(other: Own<CharAndCount>): void {
    this.char = other.char;
    this.count = other.count;
    this.index = other.index;
  }
}

export type CharFreq = Int32Array;

export function charFreqDefault(): CharFreq {
  "use inline";
  return new Int32Array(64);
}

const SCAN_BIG_CHUNK_SIZE = 1024;

export function charFreqScan(charFreq: Inline<Int32Array, 256>, text: Uint8Array, delta: i32): void {
  if (delta === 0) return;
  if (text.length < SCAN_BIG_CHUNK_SIZE) {
    scanSmall(charFreq, text, delta);
    return;
  }
  scanBig(charFreq, text, delta);
}

export function charFreqCompile(charFreq: CharFreq): NameMinifier {
  let array: CharAndCount[];
  brk: {
    const arr: CharAndCount[] = madeTimes<CharAndCount>(64, () => CharAndCount.initial());
    const end = Math.min(Math.min(arr.length, NAME_MINIFIER_DEFAULT_TAIL.length), charFreq.length);
    for (let i = 0; i < end; i++) {
      const dest = arr[i];
      const char = NAME_MINIFIER_DEFAULT_TAIL[i];
      const freq = charFreq[i];
      dest.become(new CharAndCount(char, freq, i));
    }
    arr.sort(
      (a, b) =>
        (b.count < a.count ? -1 : b.count > a.count ? 1 : 0) ||
        (a.index < b.index ? -1 : a.index > b.index ? 1 : 0) ||
        (a.char < b.char ? -1 : a.char > b.char ? 1 : 0),
    );
    array = arr;
    break brk;
  }
  const minifier = NameMinifier.init();
  minifier.head.reserve(Math.max(NAME_MINIFIER_DEFAULT_HEAD.length - minifier.head.length, 0));
  minifier.tail.reserve(Math.max(NAME_MINIFIER_DEFAULT_TAIL.length - minifier.tail.length, 0));
  for (const item of array) {
    if (item.char < ch("0") || item.char > ch("9")) minifier.head.push(item.char);
    minifier.tail.push(item.char);
  }
  return minifier;
}
