// Writes the tables for changing case and for normalizing, from what the host does.
import { LAST, isSurrogate, pack, points, requireOneVersion, signed, text, write } from "./unicode-pack.ts";

requireOneVersion();

/** Runs of code points, one or two apart, that are moved by the same distance. */
function runs(map: Map<number, number>): string {
  const out: number[] = [];
  const keys = [...map.keys()].sort((a, b) => a - b);
  let end = 0;
  for (let i = 0; i < keys.length; ) {
    const by = map.get(keys[i])! - keys[i];
    const step = keys[i + 1] - keys[i] === 2 ? 2 : 1;
    let n = 1;
    while (keys[i + n] === keys[i] + n * step && map.get(keys[i + n])! - keys[i + n] === by) n++;
    out.push(keys[i] - end, (n - 1) * 2 + step - 1, signed(by));
    end = keys[i + n - 1];
    i += n;
  }
  return pack(out);
}

function mapping(change: (s: string) => string): [string, string] {
  const simple = new Map<number, number>();
  const long: number[] = [];
  let end = 0;
  for (let c = 0; c <= LAST; c++) {
    const to = points(change(text(c)));
    if (to.length === 1 && to[0] !== c) simple.set(c, to[0]);
    if (to.length === 1) continue;
    long.push(c - end, to.length, ...to);
    end = c;
  }
  return [runs(simple), pack(long)];
}

/** To each code point one of those that are the same to `/./iu`, the same one for all of them. */
function folding(): string {
  let cased = "";
  let others = "";
  for (let c = 0; c <= LAST; c++) {
    if (/[\p{Cased}\p{CWCM}\p{CWCF}]/u.test(text(c))) cased += text(c);
    else if (!isSurrogate(c)) others += text(c);
  }
  if (new RegExp(`[${cased}]`, "iu").test(others)) throw new Error("some code points fold that are not cased");
  const folded = new Map<number, number>();
  for (const c of cased) {
    const all = cased.match(new RegExp(c, "giu"))!;
    const one = all.includes(all[0].toLowerCase()) ? all[0].toLowerCase() : all[0];
    if (c !== one) folded.set(c.codePointAt(0)!, one.codePointAt(0)!);
  }
  return runs(folded);
}

const [UPPER, UPPER_LONG] = mapping(s => s.toUpperCase());
const [LOWER, LOWER_LONG] = mapping(s => s.toLowerCase());
await write("case-data.ts", "gen-unicode-text.ts", { UPPER, UPPER_LONG, LOWER, LOWER_LONG, FOLD: folding() });

const swaps = (a: string, b: string) => (a + b).normalize("NFD") !== a + b;
const isHangul = (c: number) => c >= 0xac00 && c <= 0xd7a3;

/** Only the order of the combining classes can be observed, so they are numbered from 1. */
function combiningClasses(): string {
  let marks = "";
  for (let c = 0; c <= LAST; c++) {
    const s = text(c);
    if (s.normalize("NFD") === s && (swaps(s, "̴") || swaps("ͅ", s) || c === 0x345 || c === 0x334)) marks += s;
  }
  const rank = new Map<number, number>();
  let previous = "";
  let n = 0;
  for (const s of marks.normalize("NFD")) {
    if (previous === "" || swaps(s, previous)) n++;
    rank.set(s.codePointAt(0)!, n);
    previous = s;
  }
  const keys = [...rank.keys()].sort((a, b) => a - b);
  const out: number[] = [];
  let end = 0;
  for (let i = 0; i < keys.length; ) {
    let count = 1;
    while (keys[i + count] === keys[i] + count && rank.get(keys[i + count]) === rank.get(keys[i])) count++;
    out.push(keys[i] - end, count, rank.get(keys[i])!);
    end = keys[i] + count;
    i += count;
  }
  return pack(out);
}

const PAIR = 0;
const EXCLUDED = 1;
const COMPATIBLE = 2;

/** One step of the decomposition. Each part is written as the distance from the same part of the entry before. */
function decompositions(): string {
  const entries: number[][] = [];
  let end = 0;
  let before: number[] = [];
  for (let c = 0; c <= LAST; c++) {
    const s = text(c);
    if (isHangul(c) || s.normalize("NFKD") === s) continue;
    const canonical = points(s.normalize("NFD"));
    const kind = s.normalize("NFD") === s ? COMPATIBLE : s.normalize("NFC") === s ? PAIR : EXCLUDED;
    let parts = kind === COMPATIBLE ? points(s.normalize("NFKC")) : points(s.normalize("NFC"));
    if (kind === PAIR) parts = [...points(String.fromCodePoint(...canonical.slice(0, -1)).normalize("NFC")), canonical.at(-1)!];
    if (kind === PAIR && parts.length !== 2) throw new Error("not a pair: " + c.toString(16));
    entries.push([c - end, parts.length * 3 + kind, ...parts.map((p, i) => signed(p - (before[i] ?? 0)))]);
    end = c;
    before = [...parts, ...before.slice(parts.length)];
  }
  const out: number[] = [];
  for (let i = 0; i < entries.length; ) {
    let again = 0;
    while (String(entries[i + again + 1]) === String(entries[i])) again++;
    out.push(...entries[i]);
    if (again > 0) out.push(0, again);
    i += again + 1;
  }
  return pack(out);
}

await write("normalize-data.ts", "gen-unicode-text.ts", { COMBINING_CLASSES: combiningClasses(), DECOMPOSITIONS: decompositions() });
