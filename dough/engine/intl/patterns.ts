"use dough";
"use on demand";
// Patterns of dates: UTS 35, part 4, section 8
import { TextBuilder } from "dough";
import * as Icu from "../../bun/icu/all.ts";
import { failed } from "./service.ts";
import { Recent } from "./tags.ts";

export const CYCLES = ["h11", "h12", "h23", "h24"];
export const HOURS = "KhHk";
export const MATCH_HOURS = 1 << 11;

const generators = new Recent<Pinned<Icu.DtptngenFields>>(8);

export function patternsOf(id: string): Pinned<Icu.DtptngenFields> {
  return generators.get(id) ?? generators.keep(id, Icu.openPatterns(id) ?? failed("initialize DateTimeFormat"));
}

export class Field implements Value {
  constructor(
    readonly letter: string,
    readonly count: int,
    readonly at: int,
  ) {}
}

export function fieldsOfPattern(pattern: string): Field[] {
  const all: Field[] = [];
  let isQuoted = false;
  for (let i = 0, end = 0; i < pattern.length; i = end) {
    const c = pattern.charCodeAt(i);
    while (end < pattern.length && pattern.charCodeAt(end) === c) end++;
    if (c === 39) isQuoted = isQuoted !== ((end - i) % 2 === 1);
    else if (!isQuoted && ((c | 32) - 97) >>> 0 < 26) all.push(new Field(pattern.charAt(i), end - i, i));
  }
  return all;
}

/** The place in `CYCLES`, or -1 */
export function cycleIn(pattern: string): int {
  for (const field of fieldsOfPattern(pattern)) if (HOURS.includes(field.letter)) return HOURS.indexOf(field.letter);
  return -1;
}

export function withCycle(pattern: string, cycle: int): string {
  const out = new TextBuilder();
  let from = 0;
  for (const { letter, count, at } of fieldsOfPattern(pattern)) {
    if (!HOURS.includes(letter)) continue;
    out.add(pattern.slice(from, at) + HOURS.charAt(cycle).repeat(count));
    from = at + count;
  }
  out.add(pattern.slice(from));
  return out.finish();
}
