"use dough";
import { EMPTY, fixed, heldAsInt32, identityHash, isSameWord, placeOf } from "dough";
import { Code, JSObject, JSSymbol, Loose, Op, opAt, Scope, Settled, sizeOfTable, steadySlot, TDZ } from "./index.ts";
import type { JS } from "./index.ts";

// Comparisons in a row with what variables that are assigned once lead to.

export const SHORTEST_CHAIN = 4;
export const LONGEST_CHAIN = 250;
const MOST_DOUBTS = 256;
const DOUBTS_FOR_A_CHANGE = 32;

class Epoch implements Value {
  now: u32 = 1;
}
export const ofChains = new Epoch();

function hashOf(v: JS): u32 {
  "use inline";
  return typeof v === "string" ? identityHash(v) : Math.imul(heldAsInt32(v) ? v : placeOf(v as JSObject | JSSymbol), 0x9e3779b1) >>> 20;
}

function canBeTold(v: JS): boolean {
  "use inline";
  return heldAsInt32(v) || typeof v === "string" || v instanceof JSObject || v instanceof JSSymbol;
}

class Chain {
  scope: Scope | null = null;
  epoch: u32 = 0;
  doubts: u32 = 0;
  mask: Int<0, 1023> = 0;
  all: JS[] = [];
  values: Fixed<JS | Empty> = fixed<JS | Empty>(1, EMPTY);
  places: Fixed<u8> = fixed<u8>(1, 0);

  fill(all: Own<JS[]>): void {
    for (this.mask = 15; this.mask < all.length * 3; ) this.mask = (this.mask * 2 + 1) & 1023;
    this.values = fixed<JS | Empty>(this.mask + 1, EMPTY);
    this.places = fixed<u8>(this.mask + 1, 0);
    for (let place = 0; place < all.length; place++) {
      let i = hashOf(all[place]) & this.mask;
      while (this.values[i] !== EMPTY && this.values[i] !== all[place]) i = (i + 1) & this.mask;
      if (this.values[i] === EMPTY) this.places[i] = place & 255;
      this.values[i] = all[place];
    }
    this.all = all;
  }
}

const NO_CHAIN = new Chain();
export const chains = fixed<Chain>(sizeOfTable(Settled.Literal + 6), NO_CHAIN);

export function forgetChains(): void {
  for (let i = 0; i < chains.length; i++) if (chains[i] !== NO_CHAIN) chains[i] = NO_CHAIN;
}

/** Null if that takes more than looking. `scope` is `hops` away from where the instructions count. */
function valuesIn(code: Code, from: u32, scope: Scope, hops: u32, count: u32): JS[] | null {
  const { ops } = code, all: JS[] = [];
  let value: JS = undefined;
  for (let pc = from; all.length < count; ) {
    const op = opAt(code, pc);
    if (op === Op.JStrictEq) {
      if (!canBeTold(value)) return null;
      all.push(value);
    } else if (op === Op.GetProp) {
      const c = code.caches[ops[pc + 3]], slot = steadySlot(value, c);
      if (slot < 0) return null;
      c.isInChain = true;
      value = (value as Loose).slots[slot];
    } else if (op !== Op.CheckTDZ) {
      let at = scope;
      for (let left = (op === Op.GetScoped ? ops[pc + 2] : op === Op.GetScoped1 ? 1 : 0) - hops; left > 0; left--) at = at.parent!;
      value = at.vars[ops[pc + (op === Op.GetScoped ? 3 : 2)]];
      if (value === TDZ) return null;
    }
    pc = (pc + (op === Op.JStrictEq ? 5 : op === Op.GetProp || op === Op.GetScoped ? 4 : 3)) >>> 0;
  }
  return all;
}

function isReady(code: Code, pc: u32, scope: Scope, hops: u32, count: u32, place: u32): boolean {
  "use cold";
  if (chains[place] === NO_CHAIN) chains[place] = new Chain();
  const chain = chains[place];
  if (chain.doubts >= MOST_DOUBTS) return false;
  const all = valuesIn(code, pc, scope, hops, count);
  const isSame = all !== null && scope === chain.scope && all.every((v, i) => isSameWord(v, chain.all[i]));
  chain.doubts += isSame ? 1 : DOUBTS_FOR_A_CHANGE;
  if (all === null) return false;
  if (!isSame) chain.fill(all);
  chain.scope = scope;
  chain.epoch = ofChains.now;
  return true;
}

/** Which of them succeeds first, `count` if none does, or one more if there is no telling. */
export function pickInChain(v: JS, code: Code, pc: u32, scope: Scope, hops: u32, count: u8, place: u32): u16 {
  "use noinline";
  if ((chains[place].scope !== scope || chains[place].epoch !== ofChains.now) && !isReady(code, pc, scope, hops, count, place)) return count + 1;
  if (!canBeTold(v)) return typeof v === "number" ? count + 1 : count;
  const chain = chains[place];
  for (let i = hashOf(v) & chain.mask; ; i = (i + 1) & chain.mask) {
    const value = chain.values[i];
    if (isSameWord(value, v)) return chain.places[i];
    if (value === EMPTY) return count;
    if (typeof v === "string" && value === v) return chain.places[i];
  }
}
