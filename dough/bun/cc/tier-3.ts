// Made by tools/from-rust/cc.sh.
import { bitOf, load32, u64 } from "dough";
import { positionFrom } from "../rust/lists.ts";
import { maxU64 } from "../rust/integers.ts";
import { DISPATCH } from "./constants.ts";
import { FN_256, FN_512, FN_CALLS, FN_TWICE, FN_VLA, G_OPTIMIZED } from "./constants-2.ts";
import { NEVER_AGAIN, NOWHERE, SOON } from "./constants-3.ts";
import { TUNING_COST_OF_TURN } from "./constants-4.ts";
import { Interrupted } from "./records-4.ts";
import { TierEntry } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import { ThrownU64 } from "./records-8.ts";
import { depthsWhoCompares, functionThatCountsAt, tierEntryDefault, tierStateNumberOfEntry } from "./tier.ts";
import { compileAgain, noteCode, patienceWith } from "./tier-2.ts";
import { linkStore, readArray4 } from "./link.ts";
import { compileWhatIsUsed } from "./link-3.ts";

export function handIn(tu: Tu, outcome: u32[]): void {
  const count = Math.trunc(outcome.length / 3);
  const all: Gc<[u32, u32, u32][]> = [];
  for (let i = 0; i < count; i++) {
    all.push([outcome[i * 3], outcome[i * 3 + 1], outcome[i * 3 + 2]]);
  }
  for (const item of all) {
    const g = item[0];
    const entry = item[1];
    const at = item[2];
    const code: u64 = tu.g.link.base + u64(at);
    if (entry !== 0 && at === 0) {
      compileAgain(tu, entry - 1);
    } else if (entry !== 0) {
      noteCode(tu, entry - 1, code);
    } else if (at !== 0 && (tu.g.link.syms[g].fl & G_OPTIMIZED) === 0) {
      const number = numberOfEntryOrNew(tu, g, 0);
      if (number >= tu.g.tier.taken) noteCode(tu, number, code);
    }
  }
  if (!tu.g.lazy) compileWhatIsUsed(tu);
}

export function numberOfEntryOrNew(tu: Tu, func: u32, place: u32): usize {
  const number: usize | null = tierStateNumberOfEntry(tu.g.tier, func, place);
  if (number !== null) return number;
  const patience: u64 = patienceWith(tu, func);
  const base = tierEntryDefault();
  tu.g.tier.entries.push(new TierEntry(func, place, base.code, base.labels, patience, base.isDone));
  return tu.g.tier.entries.length - 1;
}

/** The code for this place, or else where the counter is to start again. */
export function entryFor(tu: Tu, g: u32, place: u32, calls: i32): TierEntry {
  const tier = tu.g.tier;
  const isNew = !tier.entries.some(x => x.func === g);
  const number: usize | null = tierStateNumberOfEntry(tier, g, 0);
  if (number === null && calls !== bitOf(isNew)) {
    place = 0;
  } else {
    if (number !== null && !tier.entries[number].isDone) throw new ThrownU64(SOON);
    if (number !== null && place !== 0) {
      const it = tier.entries[number];
      if (it.code === 0n) throw new ThrownU64(NEVER_AGAIN);
      if (it.patience !== 0n) {
        const old = it.patience;
        it.patience = 0n;
        throw new ThrownU64(old);
      }
    }
  }
  const number2 = numberOfEntryOrNew(tu, g, place);
  const it = tu.g.tier.entries[number2].copy();
  if (!it.isDone) throw new ThrownU64(SOON);
  if (it.isDone && it.code === 0n) throw new ThrownU64(NEVER_AGAIN);
  return it.copy();
}

export function heat(tu: Tu, at: Interrupted): u64 {
  const g = functionThatCountsAt(tu.g.link, at.counter);
  const counter = at.counter;
  const sym = tu.g.link.syms[g].copy();
  const b = tu.g.bodies[sym.body].copy();
  const calls = 0 + (((0 - (load32(readArray4(tu.g.link, counter), 0) | 0)) | 0) % TUNING_COST_OF_TURN);
  const depths = tu.g.tier.depths;
  let holds = depths.areCompared;
  if (!holds) {
    const all = depthsWhoCompares(depths);
    holds = 0 < all.length;
  }
  const areCompared = holds;
  const obstacles = FN_VLA | FN_TWICE | (bitOf(areCompared) * FN_CALLS);
  const place = at.place === NOWHERE || (b.flags & obstacles) !== 0 ? 0 : at.place;
  let holds2 = sym.body === 0;
  if (!holds2) {
    const all = depthsWhoCompares(depths);
    holds2 = all.some(x => x === g);
  }
  let found: TierEntry | ThrownU64;
  if (holds2) {
    found = new ThrownU64(NEVER_AGAIN);
  } else {
    let result: TierEntry | ThrownU64;
    try {
      result = entryFor(tu, g, place, calls);
    } catch (e) {
      if (!(e instanceof ThrownU64)) throw e;
      result = e;
    }
    found = result;
  }
  let entry: TierEntry;
  if (!(found instanceof ThrownU64)) {
    const it = found.copy();
    entry = it.copy();
  } else {
    const start: u64 = found.error;
    at.waits = start === SOON;
    linkStore(tu.g.link, counter, start);
    return 0n;
  }
  if (place === 0) {
    if (at.place === 0 && (b.flags & (FN_256 | FN_512)) === 0) at.resumeAt = entry.code;
    at.waits = true;
    linkStore(tu.g.link, counter, maxU64(entry.patience, SOON));
    return 0n;
  }
  if (place === DISPATCH) {
    const labels = tu.g.tier.labels;
    const from = b.labels[0];
    const to = b.labels[1];
    const i: usize | null = positionFrom(from, to, i => labels[i] === at.target);
    if (i === null) {
      linkStore(tu.g.link, counter, NEVER_AGAIN);
      return 0n;
    }
    at.target = labels[entry.labels + i];
  }
  linkStore(tu.g.link, counter, 0n);
  at.resumeAt = tu.g.link.base + u64(b.exit);
  return entry.code;
}
