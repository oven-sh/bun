"use dough";
// Texts of an addition of which only parts are read
import { withUtf8 } from "dough";
import { wyhash } from "../bun/hash/wyhash.ts";
import { embeddedText } from "./index.ts";

/** What they are for. */
export const enum Embedded {
  Names,
  Layouts,
  Needs,
  Calls,
  Last,
  Cuts,
  Births,
  Journal,
  Reliers,
  Outlines,
  IndexOfBooks,
  Books,
  Paths,
  Unmet,
  Copies,
  Files,
}

const DIGITS = 4;
const KEY = 10;
const ENTRY = KEY + DIGITS;

export function spelled(n: number, digits: int): string {
  let text = "";
  for (let k = digits - 1; k >= 0; k--) text += String.fromCharCode(48 + (Math.floor(n / 64 ** k) & 63));
  return text;
}

function numberAt(text: string, at: int): int {
  let n = 0;
  for (let k = at; k < at + DIGITS; k++) n = (n << 6) | (text.charCodeAt(k) - 48);
  return n;
}

export function listOfNumbers(all: int[]): string {
  return all.map(n => spelled(n, DIGITS)).join("");
}

export function numberIn(list: Embedded, i: int): int {
  return numberAt(embeddedText(list, DIGITS * i, DIGITS * (i + 1))!, 0);
}

function keyFor(name: string): string {
  const hash = withUtf8(name, bytes => wyhash(0n, bytes));
  return spelled(Number(hash >> 34n), KEY >> 1) + spelled(Number(hash & 0x3fffffffn), KEY >> 1);
}

/** The size, and a table with a key and one more than a number in each place that is taken. */
export function directoryOf(names: string[], numbers: int[]): string {
  let size = 8;
  while (size < 2 * names.length) size *= 2;
  const all = new Array<string>(size).fill("");
  names.forEach((name, i) => {
    const key = keyFor(name);
    let at = numberAt(key, 0) & (size - 1);
    while (all[at] !== "") at = (at + 1) & (size - 1);
    all[at] = key + spelled(numbers[i] + 1, DIGITS);
  });
  return spelled(size, DIGITS) + all.map(entry => entry || "0".repeat(ENTRY)).join("");
}

/** In the order in which they were given. */
export function numbersFor(directory: Embedded, name: string): int[] {
  const found: int[] = [];
  const head = embeddedText(directory, 0, DIGITS);
  if (head === null) return found;
  const size = numberAt(head, 0), key = keyFor(name);
  for (let at = numberAt(key, 0) & (size - 1); ; at = (at + 1) & (size - 1)) {
    const entry = embeddedText(directory, DIGITS + ENTRY * at, DIGITS + ENTRY * (at + 1))!;
    const number = numberAt(entry, KEY);
    if (number === 0) return found;
    if (entry.startsWith(key)) found.push(number - 1);
  }
}

/** How many there are, where each starts, where the last one ends, and the lines. */
export function withIndex(lines: string[]): string {
  let at = DIGITS * (lines.length + 2);
  const starts = lines.map(line => spelled((at += line.length) - line.length, DIGITS));
  if (at >= 64 ** DIGITS) throw new Error("There is too much to be said of this program");
  return spelled(lines.length, DIGITS) + starts.join("") + spelled(at, DIGITS) + lines.join("");
}

export function countOfLines(text: Embedded): int {
  const head = embeddedText(text, 0, DIGITS);
  return head === null ? 0 : numberAt(head, 0);
}

/** There has to be one. */
export function lineOf(text: Embedded, i: int): string {
  const ends = embeddedText(text, DIGITS * (i + 1), DIGITS * (i + 3))!;
  return embeddedText(text, numberAt(ends, 0), numberAt(ends, DIGITS))!;
}

/** There is a 0 between two of them. */
export class Fields {
  private at = 0;

  constructor(private readonly line: string) {}

  isOver(): boolean {
    return this.at >= this.line.length;
  }

  /** If it is empty, it is passed. */
  isEmpty(): boolean {
    const is = this.at < this.line.length && this.line.charCodeAt(this.at) === 0;
    if (is) this.at++;
    return is;
  }

  text(): string {
    if (this.isEmpty()) return "";
    const from = this.at, end = this.line.indexOf("\0", from);
    this.at = (end < 0 ? this.line.length : end) + 1;
    return this.line.slice(from, this.at - 1);
  }

  number(): number {
    let n: number = 0, i = this.at;
    for (; i < this.line.length && i < this.at + 15; i++) {
      const digit = this.line.charCodeAt(i) - 48;
      if (digit < 0 || digit > 9) break;
      n = n * 10 + digit;
    }
    if (i < this.line.length && this.line.charCodeAt(i) !== 0) return Number(this.text());
    this.at = i + 1;
    return n;
  }
}
