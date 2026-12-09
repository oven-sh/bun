"use dough";
// Who calls whom. A census sees some calls and rounds in a row, each with the place of its frame.
import { Module } from "./index.ts";

const MOST_ORPHANS = 256;

export class Census {
  /** By function: the work from its calls to their ends, and of how many of them braids and others are the origin */
  readonly within: Float64Array;
  readonly byBraids: Float64Array;
  readonly byOthers: Float64Array;
  /** Since `takeSeen` */
  private readonly seen: u32[] = [];
  private readonly isSeen: Uint8Array;
  private readonly depths: Uint32Array;
  private readonly lastCalled: Uint32Array;
  /** What is running */
  private readonly funcs: u32[] = [];
  private readonly bases: u32[] = [];
  private readonly since: number[] = [];
  /** What has been called by a function that has not been seen yet */
  private readonly orphans: u32[] = [];
  private time: number = 0;
  private count = 0;

  constructor(count: int) {
    this.within = new Float64Array(count);
    this.byBraids = new Float64Array(count);
    this.byOthers = new Float64Array(count);
    this.isSeen = new Uint8Array(count);
    this.depths = new Uint32Array(count);
    this.lastCalled = new Uint32Array(count);
  }

  note(module: Module, func: u32, isCall: boolean, base: u32, isByOthers: boolean, weight: number): void {
    if (this.isSeen[func] === 0) this.seen.push(func);
    this.isSeen[func] = 1;
    let top = this.funcs.length - 1;
    for (; top >= 0 && (this.bases[top] > base || (this.bases[top] === base && (isCall || this.funcs[top] !== func))); top--) this.close();
    if (isCall && this.depths[func] === 0) (isByOthers ? this.byOthers : this.byBraids)[func] += weight;
    if (isCall && !isByOthers && top >= 0) this.link(module, this.funcs[top], func);
    if (!isCall && top < 0) for (const each of this.orphans.splice(0)) this.link(module, func, each);
    if (isCall || top < 0 || this.bases[top] < base) {
      this.funcs.push(func);
      this.bases.push(base);
      this.since.push(isCall || top >= 0 ? this.time : 0);
      this.depths[func]++;
    }
    this.time += weight;
    this.count++;
  }

  private close(): void {
    const func = this.funcs.pop()!, since = this.since.pop()!;
    this.bases.pop();
    if (--this.depths[func] === 0) this.within[func] += this.time - since;
    if (this.funcs.length === 0 && this.orphans.length < MOST_ORPHANS) this.orphans.push(func);
  }

  private link(module: Module, from: u32, to: u32): void {
    const body = module.bodies[from - (module.funcs.length - module.bodies.length)];
    if (!body.callsBlindly || this.lastCalled[from] === to + 1) return;
    this.lastCalled[from] = to + 1;
    if (!body.callees.includes(to)) body.callees.push(to);
  }

  takeSeen(): u32[] {
    for (const func of this.seen) this.isSeen[func] = 0;
    return this.seen.splice(0);
  }

  /** How many it has seen */
  end(): int {
    const count = this.count;
    while (this.funcs.length > 0) this.close();
    this.orphans.length = this.time = this.count = 0;
    return count;
  }
}
