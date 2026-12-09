"use dough";
import { brief } from "dough";
import { lowered } from "../net/ascii.ts";
// What a request asks of the representation: ranges and validators. Dates are in milliseconds, and NaN if there is none.

function trim(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && (s[start] === " " || s[start] === "\t")) start++;
  while (start < end && (s[end - 1] === " " || s[end - 1] === "\t")) end--;
  return s.slice(start, end);
}

class Tag implements Value {
  readonly isWeak: boolean;
  readonly text: string;

  constructor(given: string) {
    const all = trim(given);
    this.isWeak = all.startsWith("W/");
    const rest = this.isWeak ? trim(all.slice(2)) : all;
    this.text = rest.length >= 2 && rest.startsWith('"') && rest.endsWith('"') ? rest.slice(1, -1) : rest;
  }

  isStrongly(other: Tag): boolean {
    return !this.isWeak && !other.isWeak && this.text === other.text;
  }
}

function tagsOf(list: string): Tag[] {
  const all: Tag[] = [];
  let isQuoted = false;
  let start = 0;
  for (let i = 0; i <= list.length; i++) {
    if (i < list.length && list[i] === '"') isQuoted = !isQuoted;
    if (i < list.length && (list[i] !== "," || isQuoted)) continue;
    all.push(new Tag(list.slice(start, i)));
    start = i + 1;
  }
  return all;
}

export class Validators {
  /** `tag` is empty if there is none. */
  constructor(
    readonly tag: string,
    readonly modified: number,
  ) {}

  matches(list: string): boolean {
    return trim(list) === "*" || (this.tag !== "" && tagsOf(list).some(t => t.isStrongly(new Tag(this.tag))));
  }

  matchesWeakly(list: string): boolean {
    if (list === this.tag && !list.includes(",")) return true;
    return trim(list) === "*" || (this.tag !== "" && tagsOf(list).some(t => t.text === new Tag(this.tag).text));
  }

  isNewerThan(date: number): boolean {
    return Math.floor(this.modified / 1000) > Math.floor(date / 1000);
  }

  isNoNewerThan(date: number): boolean {
    return Math.floor(this.modified / 1000) <= Math.floor(date / 1000);
  }

  /** `date` is what `ifRange` says if it is read as a date. */
  allowsRange(ifRange: string, date: number): boolean {
    if (ifRange.slice(0, 3).includes('"')) return this.tag !== "" && new Tag(this.tag).isStrongly(new Tag(ifRange));
    return ifRange.endsWith("GMT") && Math.floor(this.modified / 1000) === Math.floor(date / 1000);
  }
}

export const enum Asks {
  All,
  Part,
  Nothing,
}

function position(s: string): number {
  for (let i = 0; i < s.length; i++) if (s[i] < "0" || s[i] > "9") return NaN;
  const n = s === "" ? NaN : Number(s);
  return n <= 18446744073709551615 ? n : NaN;
}

export class Range implements Value {
  constructor(
    readonly asks: Asks,
    readonly start: usize,
    readonly length: usize,
  ) {}

  static of(header: string | null, total: usize): Range {
    const all = new Range(Asks.All, 0, total);
    if (header === null || lowered(header.slice(0, 5)) !== "bytes") return all;
    const rest = trim(header.slice(5));
    const dash = rest.indexOf("-");
    if (!rest.startsWith("=") || rest.includes(",") || dash < 0) return all;
    const first = trim(rest.slice(1, dash));
    const second = trim(rest.slice(dash + 1));
    const start = first === "" ? 0 : position(first);
    const end = second === "" && first !== "" ? Infinity : position(second);
    if (start !== start || end !== end) return all;
    if (first === "" ? end === 0 : start >= total) return new Range(Asks.Nothing, 0, 0);
    if (total === 0 || end < start) return all;
    const length = (first === "" ? Math.min(end, total) : Math.min(end, total - 1) - start + 1) as usize;
    return new Range(Asks.Part, first === "" ? total - length : (start as usize), length);
  }

  /** The value of `Content-Range` */
  describe(total: string): string {
    const last = this.start + Math.max(this.length - 1, 0);
    return brief(() => (this.asks === Asks.Nothing ? "bytes *" : "bytes " + this.start + "-" + last) + "/" + total);
  }
}
