// How often branches have gone which way when the program was tried out.
import { closeSync, openSync, readSync } from "node:fs";
import type { Bytes } from "../../rust/bytes.ts";
import { CALL, CALL_DIRECT, S_BRF, S_BRT, S_SWITCH, Stmt, TierFunction } from "../all.ts";

/** Where a program that counts has the file with the counters. */
export const COUNTERS: i64 = 0x300000000000n;
const MOST = 1 << 27;
export const SHARE_OF_HOT = 0.998;
/** So few places that they stay in the cache, however long they are. */
export const SHARE_OF_HOTTEST = 0.5;

/** How often it is reached and how often the condition holds, or how often no case and each case is chosen. */
export const countersOf = (f: TierFunction, s: Stmt): int =>
  s.op === S_BRT || s.op === S_BRF ? 2 : s.op === S_SWITCH ? 1 + f.extra[s.b] : 0;

function countsIn(path: string, size: int): Gc<Float64Array> {
  "use cold";
  const [file, fd]: [Bytes, int] = [new Uint8Array(size * 8), openSync(path, 0)];
  for (let at = 0, n = 1; at < file.length && n > 0; at += n) n = readSync(fd, file, at, file.length - at, null);
  closeSync(fd);
  const counts: Gc<Float64Array> = new Float64Array(0 + size);
  for (let k = 0; k < size; k++) for (let n = 6; n >= 0; n--) counts[k] = counts[k] * 256 + (0 + file[k * 8 + n]);
  return counts;
}

/** The number in a generated name does not last. */
function lasting(name: string): string {
  let digits = 1;
  while (digits < name.length && name[digits] >= "0" && name[digits] <= "9") digits++;
  return digits > 1 && name.startsWith("_", digits) ? name.slice(digits) : name;
}

const mixed = (hash: u32, more: int): u32 => Math.imul(hash ^ more, 0x01000193) >>> 0;

const NEAR = 4;

/** What stands among functions that have run may run on other input, so it is taken for not counted. `firsts`: as in the source. */
function doubt(counts: Float64Array, firsts: i32[]): void {
  const isNear = new Uint8Array(firsts.length);
  firsts.forEach((at, k) => void (counts[at] > 0 && isNear.fill(1, Math.max(k - NEAR, 0), k + NEAR + 1)));
  firsts.forEach((at, k) => void (counts[at] === 0 && isNear[k] === 1 && (counts[at] = -1)));
}

export class Profile {
  /**
   * What tells the functions, in the order of their counters: how many these are, the name, the shape, and which of its like it is.
   * Behind a tab is the place in the source.
   */
  readonly keys: string[] = [];
  private readonly firstOf = new Map<string, i32>();
  private readonly onlyOf = new Map<string, i32>();
  private readonly seen = new Map<string, int>();
  private readonly ofName = new Map<u32, u32>();
  private next: i32 = 0;

  /** Without them, the program is to count. */
  readonly counts: Gc<Float64Array> | null;

  constructor(path: string, keys: string[]) {
    const [firsts, places]: [i32[], int[]] = [[], []];
    for (const line of keys.filter(it => it !== "")) {
      const [key, place] = [line.split("\t")[0], line.split("\t").at(1)];
      const kind = key.slice(0, key.indexOf(" ", key.indexOf(" ") + 1));
      places.push(place === undefined ? places.length : parseInt(place) | 0);
      firsts.push(this.next);
      this.firstOf.set(key, this.next);
      this.onlyOf.set(kind, this.onlyOf.has(kind) ? -1 : this.next);
      this.next += parseInt(key) | 0;
    }
    this.counts = path === "" ? null : countsIn(path, this.next);
    const inOrder = firsts.map((_, k): i32 => k).sort((x, y) => places[x] - places[y]);
    if (this.counts !== null)
      doubt(
        this.counts,
        inOrder.map(k => firsts[k]),
      );
  }

  private numbered(kind: string): string {
    this.seen.set(kind, (this.seen.get(kind) ?? -1) + 1);
    return `${kind} ${this.seen.get(kind)!}`;
  }

  private shapeOf(f: TierFunction, nameOf: (g: u32) => string): u32 {
    let shape: u32 = 0;
    for (const d of f.nodes) {
      shape = mixed(shape, d.op);
      if (d.op !== CALL || (d.x & CALL_DIRECT) === 0) continue;
      if (!this.ofName.has(d.a))
        this.ofName.set(
          d.a,
          [...lasting(nameOf(d.a))].reduce<u32>((all, c) => mixed(all, c.charCodeAt(0)), 0),
        );
      shape = mixed(shape, this.ofName.get(d.a)!);
    }
    return shape;
  }

  /** The first counter of the function, which is for how often it is entered, or -1. With `little` at most, it has not run. */
  place(f: TierFunction, nameOf: (g: u32) => string, little: number): i32 {
    let count = 1;
    for (let k = 0; k < f.header.stmt1; k++) count += countersOf(f, f.stmts[k]);
    const name = nameOf(f.header.func);
    const kind = `${count} ${lasting(name)}`;
    const key = this.numbered(`${kind} ${this.shapeOf(f, nameOf)}`);
    if (this.counts !== null) {
      const first = this.firstOf.get(key) ?? this.onlyOf.get(kind) ?? -1;
      if (first >= 0 && this.counts.subarray(first, first + count).every(it => it <= little)) this.counts[first] = 0;
      return first;
    }
    if (name.startsWith("_") || this.next + count > MOST) return -1;
    this.keys.push(`${key}\t${f.header.func}`);
    return (this.next += count) - count;
  }

  /** From which count on a place is among those that make up this share of all that has run. */
  leastOf(share: number): number {
    const all: number[] = [];
    for (const it of this.counts!) if (it > 0) all.push(it);
    all.sort((x, y) => x - y);
    let left: number = 0.0;
    for (const it of all) left += it * share;
    let k = all.length;
    while (k > 0 && left > 0) left -= all[--k];
    return k < all.length ? all[k] : Infinity;
  }
}
