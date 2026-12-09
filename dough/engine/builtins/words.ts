"use dough";
import { eitherUnit, EMPTY, fixed, identityHash, indexByHash, isFlat, isSameText, isSameWord, simd128, simd256, weak } from "dough";
import type { Cpu } from "dough";
import { ahead, isHostRunning, observing } from "../index.ts";
import type { JS, JSArray } from "../index.ts";

const MOST_WORDS = 128;
const SEVERAL = 255;

function areSameWords<W extends Width>(d: Cpu<W>, a: (JS | Empty)[], b: (JS | Empty)[]): boolean {
  "use noinline";
  if (a.length !== b.length) return false;
  for (let i = 0; a.length < 8 && i < a.length; i++) if (!isSameWord(a[i], b[i])) return false;
  for (let next = 0; a.length >= 8 && next < a.length; next += 8) {
    const i = Math.min(next, a.length - 8);
    let differs = 0;
    for (let k = 0; k < 8; k++) differs |= isSameWord(a[i + k], b[i + k]) ? 0 : 1;
    if (differs !== 0) return false;
  }
  return true;
}

/** A list of texts in which something is looked for again and again. */
class Words {
  private all: (JS | Empty)[] = [];
  /** By hash: one more than where it is. */
  private readonly places = new Uint8Array(512);
  private next: JS | Empty = EMPTY;
  private asked: u32 = 0;
  private patience: u32 = 4;

  are(elems: (JS | Empty)[]): boolean {
    const d = simd256();
    if (d !== null ? areSameWords(d, elems, this.all) : areSameWords(simd128(), elems, this.all)) return true;
    const last = elems[elems.length - 1];
    this.asked = isSameWord(last, this.next) ? (this.asked + 1) >>> 0 : 0;
    this.next = typeof last === "string" ? last : EMPTY;
    if (this.asked < this.patience) return false;
    this.asked = 0;
    this.patience = Math.min(this.patience * 2, 4096);
    if (!elems.every(e => typeof e === "string")) return false;
    this.all = elems.slice();
    this.places.fill(0);
    for (let i = 0; i < Math.min(elems.length, MOST_WORDS); i++) {
      const at = identityHash(elems[i] as string) & 511;
      this.places[at] = this.places[at] === 0 ? i + 1 : SEVERAL;
    }
    return true;
  }

  indexOf(v: string): int {
    const place = this.places[identityHash(v) & 511];
    if (place === SEVERAL) return indexByHash(this.all, v, 0);
    return place !== 0 && isSameText(this.all[place - 1] as string, v) ? place - 1 : -1;
  }
}

const lists = [new Words(), new Words(), new Words(), new Words(), new Words(), new Words(), new Words(), new Words()];

export function indexOfWordIn(elems: (JS | Empty)[], v: string): int {
  const known = lists[elems.length & 7];
  return elems.length <= MOST_WORDS && elems.length > 0 && known.are(elems) ? known.indexOf(v) : indexByHash(elems, v, 0);
}

function sketchOf(length: int, first: u16, last: u16): u8 {
  "use inline";
  return (length * 37 + first * 5 + last) & 255;
}

/** Of a literal that has nothing but texts */
export class Glossary {
  /** By `sketchOf`: one more than where the first is, and by place the same for the next. */
  private readonly heads: Inline<Uint8Array, 256> = new Uint8Array(256);
  private readonly next: Inline<Uint8Array, 256> = new Uint8Array(256);

  private readonly all: Fixed<JS>;

  constructor(all: (JS | Empty)[]) {
    this.all = fixed<JS>(all.length, undefined);
    for (let i = Math.min(all.length, MOST_WORDS) - 1; i >= 0; i--) {
      const word = all[i] as string, at = this.placeOf(word);
      this.all[i] = word;
      this.next[i] = this.heads[at];
      this.heads[at] = i + 1;
    }
  }

  private placeOf(v: string): u8 {
    "use inline";
    return v.length === 0 ? 0 : sketchOf(v.length, v.charCodeAt(0), v.charCodeAt(v.length - 1));
  }

  /** -2 if it takes a closer look */
  glanceAt(v: string): Int<-2, 255> {
    "use inline";
    if (!isFlat(v) || v.length === 0) return -2;
    const at = this.heads[sketchOf(v.length, eitherUnit(v, 0), eitherUnit(v, v.length - 1))];
    return at === 0 ? -1 : isSameWord(this.all[at - 1], v) ? at - 1 : -2;
  }

  indexOf(v: string): Int<-1, 255> {
    for (let at = this.heads[this.placeOf(v)]; at !== 0; at = this.next[at - 1]) if (isSameText(this.all[at - 1] as string, v)) return at - 1;
    return -1;
  }
}

const areWords = (all: (JS | Empty)[]): boolean => all.length >= 2 && all.length <= MOST_WORDS && all.every(it => typeof it === "string" && isFlat(it) && it.length <= 32);

const OFTEN = 32;
const searched = weak<JSArray>(16), lastWords: (JS | Empty)[] = new Array<JS | Empty>(16).fill(EMPTY), times = new Uint8Array(16);

/** -1 if it cannot retire */
function placeOfCount(list: JSArray): Int<-1, 15> {
  "use inline";
  const count = list.elems.length, last = count < 2 || count > MOST_WORDS ? EMPTY : list.elems[count - 1];
  return typeof last === "string" && list.mayRetire ? (count + last.length * 5) & 15 : -1;
}

/** What is searched again and again, and seems to stay as it is, retires. */
export function noteSearch(list: JSArray): void {
  const at = placeOfCount(list);
  if (at < 0) return;
  const last = list.elems[list.elems.length - 1];
  if (searched[at] !== list || !isSameWord(lastWords[at], last)) [searched[at], lastWords[at], times[at]] = [list, last, 0];
  else if (++times[at] % OFTEN === 0 && areWords(list.elems) && !isHostRunning() && !observing.isClose && ahead.now === null) list.retire();
}

export function isAboutToRetire(list: JSArray): boolean {
  const at = placeOfCount(list);
  return at >= 0 && searched[at] === list && times[at] >= 2 && times[at] < OFTEN && areWords(list.elems);
}
