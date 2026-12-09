// Where statements are alike: stores to neighbors, and long sums.
import { i64 } from "dough";
import type { Aliases } from "./alias.ts";
import { Block, drop, eachOperand, Fn, Ins, insertBefore, Op, sizeOf } from "./ir.ts";
import { isPlain } from "./joins.ts";
import { Roller } from "./roll.ts";

const MOST_TURNS = 16;
const LEAST_TERMS = 4;
const MOST_RUNS = 16;
const MOST_SOURCES = 200;
const powerIn = (n: int): int => 1 << (31 - Math.clz32(Math.min(n, MOST_TURNS)));
const joins = (v: Ins, op: Op): boolean => v.op === op || (op === Op.Add && v.op === Op.Sub);

/** Runs of stores that are alike and lie one behind the other. */
export function eachRun(block: Block, visit: (run: Ins[]) => void): void {
  const groups = new Map<int, Ins[]>();
  for (let i = block.first; i !== null; i = i.next) {
    if (i.op !== Op.Store || !isPlain(i)) continue;
    const key = i.a.id * 16 + sizeOf(i.x);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(i);
  }
  for (const all of groups.values()) {
    if (all.length < 2 || all.length > 256) continue;
    all.sort((x, y) => (x.imm < y.imm ? -1 : x.imm > y.imm ? 1 : x.mark - y.mark));
    for (let k = 0, run = 1; k < all.length; k += run, run = 1) {
      while (k + run < all.length && all[k + run].imm === all[k].imm + i64(Math.imul(run, sizeOf(all[k].x)))) run++;
      if (run > 1) visit(all.slice(k, k + run));
    }
  }
}

/** What is computed in the block for them, and from where it is loaded. */
function sourcesOf(stores: Ins[]): Set<Ins> {
  const all = new Set<Ins>();
  const add = (v: Ins): void => {
    if (v.block !== stores[0].block || v.mark === 0 || all.has(v) || all.size > MOST_SOURCES) return;
    all.add(v);
    if (v.op === Op.Load) all.add(v.a);
    else if (v.isPure) eachOperand(v, add);
  };
  for (const it of stores) add(it.b);
  return all;
}

function rollStores(fn: Fn, aliases: Aliases, block: Block, uses: Gc<Uint8Array>, runs: Gc<Ins[]>[]): boolean {
  const isWorthTrying = (some: Ins[]): boolean =>
    some.every(it => it.mark > 0 && it.b.ty === some[0].b.ty) &&
    (some.filter(it => it.b.block === block && it.b.isPure && it.b.op !== Op.Lanes).length * 2 >= some.length ||
      (some.every(it => it.b.op === Op.Load && it.b.a === some[0].b.a) && some[1].b.imm - some[0].b.imm !== some[1].imm - some[0].imm));
  const rolls = (rows: Gc<Ins[]>[]): boolean => {
    if (!new Roller(fn, aliases, block, uses).storeAtOnce(rows)) return false;
    for (const row of rows) row.forEach(drop);
    return true;
  };
  /** The other rows that are as long, and need some of the same. */
  const relatives = (some: Ins[]): Gc<Ins[]>[] => {
    const [mine, found]: [Set<Ins>, Gc<Ins[]>[]] = [sourcesOf(some), []];
    for (const run of runs.length > MOST_RUNS ? [] : runs) {
      for (let k = 0; k + some.length <= run.length; k += some.length) {
        const row: Gc<Ins[]> = run.slice(k, k + some.length);
        if (!row.some(it => some.includes(it)) && isWorthTrying(row) && [...sourcesOf(row)].some(v => mine.has(v))) found.push(row);
      }
    }
    return found;
  };
  let did = false;
  for (const run of runs) {
    for (let k = 0; k + 1 < run.length; k++) {
      for (let count = powerIn(run.length - k); count > 1; count >>= 1) {
        const some: Gc<Ins[]> = run.slice(k, k + count);
        if (!isWorthTrying(some)) continue;
        const others = relatives(some);
        if ((others.length > 0 && rolls([some, ...others])) || rolls([some])) did = true;
      }
    }
  }
  return did;
}

class Term {
  shape = "";
  /** The first load that it is made from. */
  load: Ins | null = null;

  constructor(
    readonly v: Ins,
    readonly isSubtracted: boolean,
  ) {
    this.look(v, 4);
  }

  private look(v: Ins, depth: int): void {
    this.shape += v.op === Op.Load ? `${v.x}@${v.a.id} ` : `${v.op} `;
    if (v.op === Op.Load) this.load ??= v;
    else if (depth > 0 && v.isPure) eachOperand(v, o => this.look(o, depth - 1));
  }
}

function rollSum(fn: Fn, aliases: Aliases, uses: Gc<Uint8Array>, root: Ins, seen: Set<Ins>): boolean {
  const [op, chain, leaves]: [Op, Ins[], Ins[]] = [root.op === Op.Sub ? Op.Add : root.op, [], []];
  const subtracted: boolean[] = [];
  const collect = (v: Ins, isSubtracted: boolean): void => {
    if (v !== root && (!joins(v, op) || uses[v.id] > 1 || v.block !== root.block || v.mark === 0)) {
      leaves.push(v);
      return void subtracted.push(isSubtracted);
    }
    chain.push(v);
    seen.add(v);
    collect(v.a, isSubtracted);
    collect(v.b, isSubtracted !== (v.op === Op.Sub));
  };
  collect(root, false);
  if (leaves.length < LEAST_TERMS) return false;
  const terms = leaves.map((v, k) => new Term(v, subtracted[k]));
  const often = (like: Term): int => (like.load === null ? 0 : terms.filter(it => it.shape === like.shape).length);
  const like = terms.reduce<Term>((x, y) => (often(y) > often(x) ? y : x), terms[0]);
  if (often(like) < LEAST_TERMS) return false;
  const alike = terms.filter(it => it.shape === like.shape).sort((x, y) => (x.load!.imm < y.load!.imm ? -1 : 1));
  for (let count = powerIn(alike.length); count >= LEAST_TERMS; count >>= 1) {
    const some = alike.slice(0, count);
    const others = terms.filter(it => !some.includes(it));
    const total = new Roller(fn, aliases, root.block, uses).joinAtOnce(
      chain,
      op,
      some.map(it => it.v),
      some.map(it => it.isSubtracted),
      others.map(it => it.v),
    );
    if (total === null) continue;
    root.to = others.reduce<Ins>((all, it) => insertBefore(root, fn.make2(it.isSubtracted ? Op.Sub : op, root.ty, all, it.v)), total);
    return true;
  }
  return false;
}

/** The marks tell the order in the block. */
export function rollUp(fn: Fn, aliases: Aliases, block: Block, uses: Gc<Uint8Array>): boolean {
  const runs: Gc<Ins[]>[] = [];
  eachRun(block, run => void runs.push(run.slice()));
  let did = rollStores(fn, aliases, block, uses, runs);
  const seen = new Set<Ins>();
  for (let i = block.last; i !== null; i = i.prev) {
    const isSum = i.isInt && (joins(i, Op.Add) || (i.op >= Op.And && i.op <= Op.Xor));
    if (isSum && i.mark > 0 && !seen.has(i) && rollSum(fn, aliases, uses, i, seen)) did = true;
  }
  return did;
}
