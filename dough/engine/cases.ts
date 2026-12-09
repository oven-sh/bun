"use dough";
import { atom, fixed, hashIfFew, hashIfKnown, identityHash, isAtom, isSameText, isSameWord } from "dough";
import { Cache, noteTwin } from "./index.ts";
import type { JS } from "./index.ts";

export const FEWEST_CASES = 8;
export const MOST_CASES = 250;

const VACANT = "\n\n";
export const isVacant = (text: string): boolean => isSameWord(text, VACANT);

/** The texts that a `switch` tells apart. None has a line break. */
export class Cases {
  readonly texts: Fixed<string> = fixed<string>(1024, VACANT);
  readonly places = new Uint8Array(1024);
  mask: Int<0, 1023> = 31;
  factor: u16 = 1;
  longest: u32 = 0;
  /** What has a hash above this is an atom, and has to be where it is looked for first. */
  sure: u32 = 0x7fffffff;

  /** `numbers`: what each stands for, if not its place */
  constructor(readonly of: Texts, private readonly numbers: int[] | null = null) {
    while (this.mask < this.of.all.length * 3) this.mask = (this.mask * 2 + 1) & 1023;
    if (this.numbers !== null) this.spreadOut();
    for (let place = 0; place < this.of.all.length; place++) {
      const text = atom(this.of.all[place]);
      let i = this.homeOf(identityHash(text), this.factor);
      for (; !isVacant(this.texts[i]) && this.texts[i] !== text; i = (i + 1) & this.mask) this.sure = 0xffffffff;
      if (isVacant(this.texts[i])) this.places[i] = this.numbers?.[place] ?? place;
      this.texts[i] = text;
      this.longest = Math.max(this.longest, text.length);
    }
    for (let i = 0; i <= this.mask; i++) if (isVacant(this.texts[i])) this.places[i] = this.numbers?.[this.of.all.length] ?? 0;
  }

  homeOf(hash: u32, factor: u16): Int<0, 1023> {
    "use inline";
    return (Math.imul(hash, factor) >>> 8) & this.mask;
  }

  standFor(numbers: int[]): boolean {
    return this.numbers!.every((it, i) => it === numbers[i]);
  }

  private spreadOut(): void {
    const [hashes, taken, least] = [[...new Set<u32>(this.of.all.map(it => identityHash(it)))], new Uint16Array(1024), this.mask];
    for (let turn = 1; turn <= 96; turn++) {
      this.factor = (turn * 2654 + 1) & 0xffff;
      if (hashes.every(it => taken[this.homeOf(it, this.factor)] !== turn && (taken[this.homeOf(it, this.factor)] = turn) !== 0)) return;
      if (turn % 16 === 0) this.mask = (this.mask * 2 + 1) & 1023;
    }
    this.mask = least;
  }
}

/** What they are made of */
export class Texts {
  private last: Cases | null = null;
  haveMetTwin = false;
  constructor(readonly all: string[]) {}

  standingFor(numbers: int[]): Cases {
    if (this.last?.standFor(numbers) !== true) this.last = new Cases(this, numbers.slice());
    return this.last!;
  }

  /** It is one of them, though not the atom, or there has been such a one. They are to be found for these. */
  haveTwin(v: JS | Empty, isSure: boolean): boolean {
    if (!isSure && !this.haveMetTwin && (typeof v !== "string" || isAtom(v) || !this.all.includes(v))) return false;
    for (const it of this.all) noteTwin(atom(it));
    return true;
  }
}

/** A small number for each row. The last is also for all beyond it. */
export class Numbering {
  readonly of: Tail<Fixed<u8>>;

  constructor(count: u16) {
    this.of = fixed<u8>(count, 0);
  }
}

export function numberingOf(numbers: int[]): Numbering {
  const it = new Numbering(numbers.length & 0xffff);
  for (const [i, number] of numbers.entries()) it.of[i] = number & 255;
  return it;
}

function casesOf(c: Cache): Cases {
  "use cold";
  return (c.value = new Cases(new Texts((c.key as string).slice(1).split("\n"))));
}

export function casesIn(c: Cache): Cases {
  "use inline";
  const known = c.value;
  return known instanceof Cases ? known : casesOf(c);
}

/** Which of them it is, or `count`. */
export function pick(c: Cache, v: JS, count: u16): u16 {
  "use noinline";
  "use repeatable";
  return typeof v === "string" ? pickAmong(casesIn(c), v, count) : count;
}

export function pickAmong(cases: Cases, v: string, count: u16): u16 {
  "use noinline";
  if (v.length > cases.longest) return count;
  const hash = hashIfFew(v) || identityHash(v);
  for (let i = cases.homeOf(hash, cases.factor); ; i = (i + 1) & cases.mask) {
    const text = cases.texts[i];
    if (isVacant(text)) return count;
    if ((hashIfKnown(text) & 0x7fffffff) !== hash || !isSameText(text, v)) continue;
    if (!isAtom(v)) cases.of.haveMetTwin = true;
    return cases.places[i];
  }
}

/** A specializer knows better. */
export function picks(v: JS, pays: u8): boolean {
  "use noinline";
  return pays !== 0;
}
