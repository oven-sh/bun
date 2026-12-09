// Places in the frame for values that do not stay in registers. Those that are not live at once share one.
import type { Live } from "./live.ts";
import { Form, frequencyOf, Machine, MBlock } from "./machine.ts";
import type { Residence } from "./spill.ts";

/** Of stretches that are in order, as pairs of the first position and the one behind the last. */
function overlap(few: i32[], many: i32[]): boolean {
  let low = 0;
  for (let k = 0; k < few.length; k += 2) {
    for (let high = many.length >> 1; low < high;) {
      const middle = (low + high) >> 1;
      if (many[middle * 2 + 1] <= few[k]) low = middle + 1;
      else high = middle;
    }
    if (low * 2 === many.length) return false;
    if (many[low * 2] < few[k + 1]) return true;
  }
  return false;
}

function merged(a: i32[], b: i32[]): i32[] {
  const all: i32[] = [];
  for (let [m, n] = [0, 0]; m < a.length || n < b.length;) {
    const isFirst = n === b.length || (m < a.length && a[m] < b[n]);
    const [from, until] = [isFirst ? a[m] : b[n], isFirst ? a[m + 1] : b[n + 1]];
    if (isFirst) m += 2;
    else n += 2;
    if (all.length > 0 && all[all.length - 1] === from) all[all.length - 1] = until;
    else all.push(from, until);
  }
  return all;
}

/**
 * A parameter that arrives in memory shares its place with what it is given, if they are not live at once. Returns the leader of each
 * value.
 */
function relate(m: Machine, live: Live, where: Residence): Int32Array {
  const leader = new Int32Array(m.kind.length);
  for (let v = 0; v < leader.length; v++) leader[v] = v;
  const find = (v: i32): i32 => {
    while (leader[v] !== v) v = leader[v] = leader[leader[v]];
    return v;
  };
  const [pairs, often]: [i32[], number[]] = [[], []];
  // By value: where its stretches are in `lives`.
  const number = new Int32Array(leader.length);
  const lives: i32[][] = [[]];
  for (const b of m.blocks) {
    b.params.forEach((v, n) => {
      b.brought.forEach((all, k) => {
        if (where.needsRoom[v] === 0 || where.needsRoom[all[n]] === 0 || m.sizeOf(v) !== m.sizeOf(all[n]) || m.kept[all[n]] >= 0) return;
        pairs.push(v, all[n]);
        often.push(frequencyOf(b.pred[k], b));
        if (number[v] === 0) number[v] = lives.push([]) - 1;
        if (number[all[n]] === 0) number[all[n]] = lives.push([]) - 1;
      });
    });
  }
  if (pairs.length === 0 || m.comesBack) return leader;
  const open = (v: i32, at: i32): void => {
    if (number[v] === 0) return;
    const it = lives[number[v]];
    if (it.length > 0 && it[it.length - 1] === at) it[it.length - 1] = at + 1;
    else it.push(at, at + 1);
  };
  const extend = (v: i32, until: i32): void => {
    if (number[v] === 0) return;
    const it = lives[number[v]];
    if (it.length > 0) it[it.length - 1] = until;
  };
  let at = 0;
  for (const b of m.blocks) {
    live.eachAtStart(b, v => open(v, at));
    for (const it of b.code) {
      if (it.form === Form.Reload || it.form === Form.Evict) continue;
      at++;
      for (let n = it.at + it.defs; n < it.at + it.count; n++) extend(m.value[n], at);
      for (let n = it.at; n < it.at + it.defs; n++) open(m.value[n], at);
    }
    at += 2;
    live.eachAtEnd(b, v => extend(v, at));
  }
  for (const k of often.map((_, n): i32 => n).sort((x, y) => often[y] - often[x] || x - y)) {
    const [a, b] = [find(pairs[k * 2]), find(pairs[k * 2 + 1])];
    const [x, y] = [number[a], number[b]];
    if (a === b || (lives[x].length < lives[y].length ? overlap(lives[x], lives[y]) : overlap(lives[y], lives[x]))) continue;
    leader[a] = b;
    lives[y] = merged(lives[x], lives[y]);
  }
  for (let v = 0; v < leader.length; v++) leader[v] = find(v);
  return leader;
}

/** With what is cold right behind what leads to it, so that what it needs is not kept all the way to the end. */
function withColdEarly(m: Machine): MBlock[] {
  const missing = m.blocks.map((b): i32 => b.pred.filter(from => from.index < b.index).length);
  const isPut = new Uint8Array(m.blocks.length);
  const all: MBlock[] = [];
  for (const b of m.blocks) {
    const work = isPut[b.index] === 1 ? [] : [b];
    while (work.length > 0) {
      const next = work.pop()!;
      isPut[next.index] = 1;
      all.push(next);
      for (const to of next.succ) if (to.index > next.index && --missing[to.index] === 0 && to.isCold) work.push(to);
    }
  }
  return all;
}

/** Number zero is for what is put aside while values change places. */
export function findHomes(m: Machine, live: Live, where: Residence): void {
  const leader = relate(m, live, where);
  const [first, last] = [new Int32Array(m.kind.length), new Int32Array(m.kind.length)];
  const byStart: i32[] = [];
  let at = 1;
  const touch = (v: i32): void => {
    if (where.needsRoom[v] === 0) return;
    const it = leader[v];
    if (first[it] === 0) {
      first[it] = at;
      byStart.push(it);
    }
    last[it] = at;
  };
  for (const b of withColdEarly(m)) {
    // What an edge stores is written while what is live on it is still read.
    live.eachAtStart(b, touch);
    for (const it of b.code) {
      at++;
      for (let n = it.at + it.defs; n < it.at + it.count; n++) touch(m.value[n]);
      at++;
      for (let n = it.at; n < it.at + it.defs; n++) touch(m.value[n]);
    }
    live.eachAtEnd(b, touch);
    at++;
  }
  m.home = new Int32Array(m.kind.length);
  const free: i32[][] = [[], [], [], [], []];
  const classOf = (v: i32): int => Math.max(29 - Math.clz32(m.sizeOf(v)), m.isVector(v) ? 1 : 0);
  const byEnd = byStart.slice().sort((x, y) => last[x] - last[y]);
  let done = 0;
  for (const v of byStart) {
    for (; last[byEnd[done]] < first[v]; done++)
      if (m.kept[byEnd[done]] < 0 && !m.comesBack) free[classOf(byEnd[done])].push(m.home[byEnd[done]]);
    const c = classOf(v);
    m.home[v] = m.kept[v] < 0 && free[c].length > 0 ? free[c].pop()! : m.sizeOfHome.push(4 << c) - 1;
  }
  for (let v = 1; v < m.kind.length; v++) m.home[v] = m.home[leader[v]];
}
