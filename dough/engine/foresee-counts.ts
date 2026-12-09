"use dough";
import { getenv } from "dough";
import { Closure, Code, EXECUTED } from "./index.ts";
import { terrainOf } from "./foresee-forms.ts";

const ROUNDS = 12;
const EITHER = 0.7;
const CAUGHT = 0.2;
const MOST_IN_FUNCTION = ROUNDS ** 3;
const RECURSIONS = 8;
/** The estimates go astray by factors. */
const DAMPING = Number(getenv("DOUGH_DAMPING") ?? 0.35);
const DAMPING_IN_FUNCTION = Number(getenv("DOUGH_DAMPING2") ?? 0.7);
const SCALE = 256;
const RECOUNTS = 3;
/** What is called at all may well be called that often. */
const LEAST_SHARE = 1 / Number(getenv("DOUGH_FLOOR") ?? 20000);

/** How often each instruction runs, if the one at `start` does once. */
function frequencies(code: Code, start: int): Float64Array {
  const terrain = terrainOf(code);
  const kinds = code.observed!.kinds;
  const f = new Float64Array(code.ops.length);
  const entered = new Map<int, number>();
  const isUsed = (pc: int): boolean => (kinds[pc] & EXECUTED) !== 0;
  const known = new Map<int, number>();
  for (const loop of terrain.ends.keys()) known.set(loop, terrain.roundsOf(loop));
  const rounds = (loop: int): number => ((known.get(loop) ?? -1) > 0 ? Math.min(known.get(loop)!, MOST_IN_FUNCTION) : ROUNDS);
  f[start] = 1;
  for (let loop = terrain.loop[start]; loop >= 0; loop = terrain.around(loop)) {
    entered.set(loop, 1);
    f[start] = ROUNDS;
  }
  const first = f[start];
  for (const pc of code.starts) {
    const loop = terrain.loop[pc];
    if (pc < start || !isUsed(pc)) continue;
    for (let i = 0; i < code.handlers.length; i += 4) if (code.handlers[i] === pc) f[code.handlers[i + 2]] += f[pc] * CAUGHT;
    if (loop >= 0 && f[pc] > 0 && !entered.has(loop)) entered.set(loop, f[pc]);
    if (loop === pc && pc !== start) f[pc] = Math.min((entered.get(loop) ?? 0) * rounds(loop), MOST_IN_FUNCTION);
    f[pc] = Math.min(f[pc], loop < 0 ? 1 : pc === start ? first : (entered.get(loop) ?? 0) * (rounds(loop) + 1));
    const next = terrain.successors(pc).filter(isUsed);
    const staying = next.filter(to => loop < 0 || terrain.isIn(to, loop));
    for (const to of next) {
      if (to <= pc) continue;
      const into = terrain.loop[to];
      if (!staying.includes(to)) f[to] += entered.get(loop) ?? 0;
      else if (into >= 0 && into !== loop && into !== to && !entered.has(into)) enterInTheMiddle(f, entered, into, to, f[pc]);
      else f[to] += f[pc] * (next.length === 1 ? 1 : staying.length === 1 ? 1 - 1 / ROUNDS : staying.length === 2 ? EITHER : 1 / Math.sqrt(staying.length));
    }
  }
  return f;
}

/** At the condition, which comes last. */
function enterInTheMiddle(f: Float64Array, entered: Map<int, number>, loop: int, at: int, times: number): void {
  entered.set(loop, times);
  f[at] += times;
}

export class Census {
  /** By position: what is called there. */
  private readonly calls = new Map<Code, Gc<Map<int, Gc<Set<Code>>>>>();
  private readonly starts = new Map<Code, Gc<Set<int>>>();
  /** What has really happened. */
  private readonly real = new Map<Code, Gc<Int32Array>>();

  noteCall(from: Code, pc: int, to: Code): void {
    if (!this.calls.has(from)) this.calls.set(from, new Map<int, Gc<Set<Code>>>());
    const sites = this.calls.get(from)!;
    if (!sites.has(pc)) sites.set(pc, new Set<Code>());
    sites.get(pc)!.add(to);
  }

  /** Where one of many is called. */
  private readonly callsOfAny = new Map<Code, Gc<Map<int, Gc<Map<Code, Closure>>>>>();

  noteCallOfAny(from: Code, pc: int, all: Gc<Map<Code, Closure>>): void {
    if (!this.callsOfAny.has(from)) this.callsOfAny.set(from, new Map<int, Gc<Map<Code, Closure>>>());
    this.callsOfAny.get(from)!.set(pc, all);
  }

  private callsBy(code: Code): [int, Code][] {
    const all: [int, Code][] = [];
    if (this.calls.has(code)) for (const [pc, callees] of this.calls.get(code)!) for (const callee of callees) all.push([pc, callee]);
    return all;
  }

  noteStart(code: Code, pc: int): void {
    if (!this.starts.has(code)) this.starts.set(code, new Set<int>());
    this.starts.get(code)!.add(pc);
  }

  realCounts(code: Code): Gc<Int32Array> {
    if (!this.real.has(code)) this.real.set(code, code.observed!.counts.slice());
    return this.real.get(code)!;
  }

  estimate(): void {
    let shares = new Map<Code, number>();
    for (let i = this.callsOfAny.size === 0 ? 1 : RECOUNTS; i > 0; i--) shares = this.count(shares);
  }

  /** Given how often each of many is called. Returns what that comes to now. */
  private count(shares: Map<Code, number>): Map<Code, number> {
    const totals = new Map<Gc<Map<Code, Closure>>, number>();
    const order: Code[] = [];
    const state = new Map<Code, int>();
    const recursive = new Set<Code>();
    const visit = (code: Code): void => {
      state.set(code, 1);
      for (const [, callee] of this.callsBy(code)) {
        if (state.get(callee) === 1) recursive.add(callee);
        else if (!state.has(callee)) visit(callee);
      }
      state.set(code, 2);
      order.push(code);
    };
    for (const code of [...this.starts.keys(), ...shares.keys()]) if (!state.has(code)) visit(code);
    const called = new Map<Code, number>(shares);
    for (const code of order.reverse()) {
      const times = (called.get(code) ?? 0) * (recursive.has(code) ? RECURSIONS : 1);
      const raw = new Float64Array(code.ops.length);
      const counts = code.observed!.counts;
      const real = this.realCounts(code);
      const damped = new Float64Array(code.ops.length);
      const add = (start: int, n: number): void => {
        const f = frequencies(code, start);
        for (const pc of code.starts) {
          raw[pc] += f[pc] * n;
          damped[pc] += n > 1 ? SCALE * f[pc] ** DAMPING_IN_FUNCTION * n ** DAMPING : f[pc] > 1 ? SCALE * f[pc] : f[pc];
        }
      };
      if (times > 0) add(0, times);
      if (this.starts.has(code)) for (const start of this.starts.get(code)!) add(start, 1);
      for (const pc of code.starts) counts[pc] = Math.min(real[pc] + Math.ceil(damped[pc]), 2147483647) | 0;
      for (const pc of code.starts) if (counts[pc] === 0 && (code.observed!.kinds[pc] & EXECUTED) !== 0) counts[pc] = 1;
      state.set(code, 3);
      if (this.callsOfAny.has(code)) for (const [pc, all] of this.callsOfAny.get(code)!) totals.set(all, (totals.get(all) ?? 0) + raw[pc]);
      for (const [pc, callee] of this.callsBy(code)) {
        if (state.get(callee) !== 3) called.set(callee, Math.min((called.get(callee) ?? 0) + raw[pc] / this.calls.get(code)!.get(pc)!.size, 1e14));
      }
    }
    const whole = order.reduce<number>((sum, code) => code.starts.reduce<number>((n, pc) => n + code.observed!.counts[pc], sum), 0);
    for (const code of order) {
      const counts = code.observed!.counts;
      const real = this.realCounts(code);
      const factor = (whole * LEAST_SHARE) / (counts[0] - real[0]);
      if ((called.get(code) ?? 0) > 1 && counts[0] > real[0] && factor > 1) for (const pc of code.starts) counts[pc] = Math.min(real[pc] + Math.ceil((counts[pc] - real[pc]) * factor), 2147483647) | 0;
    }
    const next = new Map<Code, number>();
    for (const [all, total] of totals) for (const code of all.keys()) if (code.observed !== null) next.set(code, Math.min(Math.max(total / all.size, 2), 1e14));
    return next;
  }
}
