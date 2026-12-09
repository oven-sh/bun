// What is seldom called gets its arguments by way of registers that hold nothing.
import { load32 } from "dough";
import { A64_LOADS, ADRP, B_IMM, BL, BLR, LOADS_IT, ORR_REG, PRESERVES_ALL, PRESERVES_MOST, RET_LR, rrr, STP_X, SWIFT } from "../../all.ts";
import { Place } from "../build.ts";
import type { Emitted } from "../emit.ts";
import { Fl, Ins, Op, Site, Ty } from "../ir.ts";
import { Base } from "../machine.ts";
import { made } from "./reach.ts";
import { realOf, X } from "./words.ts";

/** Two more are pushed. The results come back in the first. */
export const PASSED = [14, 15, 17, 18];
export const CONTEXT = 13;
export const IS_FAR = 32;
const PRE_INDEX = 0x00800000;
const POST_INDEX = 0x01800000;

export const isContext = (site: Site, k: int): boolean => site.convention === SWIFT && (site.places[k] & 31) === CONTEXT;

export function canBeAside(i: Ins, site: Site, pays: boolean): boolean {
  const keeps = site.convention === PRESERVES_MOST || site.convention === PRESERVES_ALL;
  if (i.op !== Op.Call || !(keeps || (pays && site.convention <= SWIFT)) || (i.fl & Fl.NoReturn) !== 0) return false;
  const places = site.places.filter((_, k) => !isContext(site, k));
  if (!i.args.every(v => v.isInt) || !places.every((it, k) => k < PASSED.length + 2 && it < Place.Stack && (it & 31) === k)) return false;
  return site.results.length <= 2 && site.results.every(ty => ty <= Ty.I64);
}

const move = (to: int, from: int): u32 => rrr((0x80000000 | ORR_REG) >>> 0, to, X.Zero, from);
const pair = (code: int, by: int, one: int, other: int): u32 => rrr((code | (((by >> 3) & 127) << 15) | (other << 10)) >>> 0, one, X.Zero, 0);

/** It leaves the registers as they are. `changed`: by what it calls. */
export function between(symbol: u32, kind: int, changed: int): Emitted {
  const [passed, results] = [kind & 7, (kind >> 3) & 3];
  const saved: int[] = [X.Link];
  for (let r = 0; r < 16; r++) if (r < Math.max(passed, results) || (changed & (1 << r)) !== 0) saved.push(realOf(r));
  if ((saved.length & 1) === 1) saved.push(X.Zero);
  const [size, pushed] = [saved.length * 8, passed > PASSED.length ? 16 : 0];
  const words: u32[] = [pair(STP_X ^ PRE_INDEX, -size, saved[1], saved[0])];
  for (let k = 2; k < saved.length; k += 2) words.push(pair(STP_X, k * 8, saved[k + 1], saved[k]));
  for (let k = 0; k < Math.min(passed, PASSED.length); k++) words.push(move(k, PASSED[k]));
  if (pushed > 0) words.push(pair(STP_X | LOADS_IT, size, 4, passed > 5 ? 5 : X.Zero));
  const at = words.length * 4;
  const isFar = (kind & IS_FAR) !== 0;
  if (!isFar) words.push(BL);
  else words.push(rrr(ADRP, X.Address, 0, 0), rrr(A64_LOADS[Ty.I64], X.Address, X.Address, 0), rrr(BLR, 0, X.Address, 0));
  for (let k = 0; k < results; k++) words.push(move(PASSED[k], k));
  for (let k = 2; k < saved.length; k += 2) words.push(pair(STP_X | LOADS_IT, k * 8, saved[k + 1], saved[k]));
  words.push(pair((STP_X | LOADS_IT) ^ POST_INDEX, size + pushed, saved[1], saved[0]), RET_LR);
  return made(words, isFar ? [at, Base.Word, symbol, 0, at + 4, Base.Word, symbol, 0] : [at, Base.Symbol, symbol, 0]);
}

/** What callers have in common who pass the same */
export function aheadOf(symbol: u32, code: Uint8Array): Emitted {
  const words: u32[] = [];
  for (let at = 0; at < code.length; at += 4) words.push(load32(code, at));
  return made([...words, B_IMM], [code.length, Base.Symbol, symbol, 0]);
}
