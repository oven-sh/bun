import type { Instr, Program } from "./lower.ts";
import type { Schedule } from "./opt.ts";
import { ALL_BYTES, bit, members, range } from "./prove.ts";

export const CTX = {
  cur: 0,
  start: 8,
  out: 16,
  tok: 24,
  flags: 32,
  base: 40,
  end: 48,
  outBase: 56,
  outEnd: 64,
  number: 72,
  savedStack: 80,
  stackLimit: 88,
  oracle: 96,
  state: 104,
  index: 168,
  self: 176,
};
export const messages: string[] = ["ok"];
export const failures = (msg: string) => {
  const k = messages.indexOf(msg);
  return k >= 0 ? k : messages.push(msg) - 1;
};

/** How to find members of a set of bytes in a vector: by the sign, by one table of low nibbles, or by two tables. */
export function scanPlan(set: bigint, until: boolean) {
  const WIDE = range(128, 255),
    ascii = members(set & ~WIDE),
    wide = set & WIDE;
  if (wide && wide !== WIDE) throw new Error("a class has all bytes from 0x80 on or none");
  if (!ascii.length) return { kind: "sign" as const, tables: [] as number[][], orSign: false, invert: true };
  if (new Set(ascii.map(c => c & 15)).size === ascii.length) {
    const table = Array.from({ length: 16 }, (_, lo) => ascii.find(c => (c & 15) === lo) ?? 0x80);
    return { kind: "one" as const, tables: [table], orSign: !!wide, invert: !until };
  }
  // Marks what is not in `passes`. A byte from 0x80 on never is, so a scan that goes over those needs another plan.
  const passes = until ? ~set & ALL_BYTES : set,
    marksMembers = until && !wide;
  const chosen = marksMembers ? set : passes & ~WIDE;
  const lo = Array.from({ length: 16 }, (_, l) =>
    [0, 1, 2, 3, 4, 5, 6, 7].reduce((a, h) => a | (chosen & bit(h * 16 + l) ? 1 << h : 0), 0),
  );
  return {
    kind: "two" as const,
    tables: [lo, Array.from({ length: 16 }, (_, h) => (h < 8 ? 1 << h : 0)), Array(16).fill(15), Array(16).fill(0)],
    orSign: false,
    invert: marksMembers,
  };
}
export const scanWidth = (p: Program, s: Schedule, i: Extract<Instr, { op: "scan" }>) =>
  i.until ? s.width.text : i.set === p.trivia.blank ? s.width.blank : s.width.name;

let cached:
  { bits: number; multiplier: bigint; keys: bigint[]; meta: number[]; long: { tok: number; tail: number } } | undefined;
export function perfectHash(p: Program) {
  if (cached) return cached;
  const words = p.m.words.map(([text, tok]) => ({
    text,
    tok: p.names.tok.get(tok)!,
    key: [...text.slice(0, 8)].reduce((a, c, i) => a | (BigInt(c.charCodeAt(0)) << BigInt(8 * i)), 0n),
  }));
  const long = words.filter(w => w.text.length > 8);
  if (long.length !== 1 || long[0].text.length !== 10) throw new Error("the prototype expects one word of 10 bytes");
  const bits = 7;
  for (let x = 0x9e3779b97f4a7c15n; ;) {
    x = BigInt.asUintN(64, x * 6364136223846793005n + 1442695040888963407n) | 1n;
    const slot = (k: bigint) => Number(BigInt.asUintN(64, k * x) >> BigInt(64 - bits));
    if (new Set(words.map(w => slot(w.key))).size !== words.length) continue;
    const keys = Array(1 << bits).fill(0xffffffffffffffffn),
      meta = Array(1 << bits).fill(0);
    for (const w of words) {
      keys[slot(w.key)] = w.key;
      meta[slot(w.key)] = w.tok | ((w.text.length * 8) << 8);
    }
    return (cached = {
      bits,
      multiplier: x,
      keys,
      meta,
      long: { tok: long[0].tok, tail: long[0].text.charCodeAt(8) | (long[0].text.charCodeAt(9) << 8) },
    });
  }
}
