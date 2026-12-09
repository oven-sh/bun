// A jump that is seldom taken and leads far goes by way of one nearby that leads to the same place.
import { i64 } from "dough";
import { Hole } from "./holes.ts";
import { Form, M, MBlock, Mf } from "./machine.ts";

export const ALWAYS = 16;
const NEARBY = 112;
const enum If {
  B = 2,
  Ae,
  E,
  Ne,
  Be,
  A,
  S,
  Ns,
  L = 12,
  Ge,
  Le,
  G,
}

/** By condition: a bit for each that holds as well. */
function table(...more: If[][]): Uint32Array {
  const all = new Uint32Array(ALWAYS + 1);
  for (let cc = 0; cc <= ALWAYS; cc++) all[cc] = (1 << cc) | (1 << ALWAYS);
  more.push([If.E, If.Be, If.Le], [If.B, If.Be], [If.A, If.Ne, If.Ae], [If.G, If.Ne, If.Ge], [If.L, If.Le]);
  for (const row of more) for (const it of row) all[row[0]] |= 1 << it;
  return all;
}
const AFTER_ANY = table();
const AFTER_COMPARING = table([If.B, If.Ne], [If.L, If.Ne], [If.S, If.Ne], [If.E, If.Ae, If.Ge]);
const AFTER_TESTING = table([If.Ne, If.A, If.Ae], [If.S, If.Ne, If.A, If.Ae, If.L, If.Le], [If.E, If.Ae, If.Ge]);

/** What the jump at the end goes by. */
function testOf(b: MBlock): M | null {
  return b.code.findLast(it => (it.fl & Mf.SetsFlags) !== 0 && it.form <= Form.RmImm && it.defs === 0 && isLastToSet(b, it)) ?? null;
}

function isLastToSet(b: MBlock, it: M): boolean {
  for (let k = b.code.length - 1; b.code[k] !== it; k--) if ((b.code[k].fl & Mf.SetsFlags) !== 0) return false;
  return true;
}

const comparesWithNumber = (it: M): boolean => it.form === Form.RmImm && it.code === 0x81 && it.x === 7;

export function alsoHolding(b: MBlock, cc: int): u32 {
  const it = cc === ALWAYS ? null : testOf(b);
  if (it === null) return AFTER_ANY[cc];
  if (comparesWithNumber(it) || (it.form === Form.RegRm && it.code === 0x3b)) return AFTER_COMPARING[cc];
  const tests = it.form === Form.RegRm ? it.code === 0x85 : it.form === Form.RmImm && it.code === 0xf7 && it.x === 0;
  return tests ? AFTER_TESTING[cc] : AFTER_ANY[cc];
}

/** Leaves out the case of equality by comparing with the next number. Returns the condition. */
export function sharpened(b: MBlock, cc: int): int {
  const it = cc === If.Be || cc === If.Le || cc === If.Ae || cc === If.Ge ? testOf(b) : null;
  if (it === null || !comparesWithNumber(it)) return cc;
  if (b.code.slice(b.code.indexOf(it), -1).some(other => (other.fl & Mf.ReadsFlags) !== 0)) return cc;
  const [which, by] = [it.inImm & Hole.Which, i64(cc === If.Be || cc === If.Le ? 1 : -1)];
  if (it.inImm !== 0 ? which >= Hole.Pair || cc === If.Ae || (cc === If.Be && which >= Hole.Signed) || it.imm !== 0n : !hasRoom(it, cc, by))
    return cc;
  it.imm += by;
  return cc === If.Be ? If.B : cc === If.Le ? If.L : cc === If.Ae ? If.A : If.G;
}

function hasRoom(it: M, cc: int, by: i64): boolean {
  const fits = (v: i64, most: i64): boolean => v >= ~most && v <= most;
  if ((cc === If.Be && it.imm === -1n) || (cc === If.Ae && it.imm === 0n)) return false;
  return fits(it.imm, 127n) ? fits(it.imm + by, 127n) : it.size >= 4 && fits(it.imm, 0x7ffffffen);
}

/** Of the jumps to one place, in their order. `via` gets one more than the number of the jump that each goes by. */
export function chain(jumps: i32[], places: i32[], conditions: u8[], holding: u32[], via: i32[]): void {
  for (let from = 0, to = 0; from < jumps.length; from = to) {
    while (to < jumps.length && places[jumps[to]] - places[jumps[from]] <= NEARBY) to++;
    for (let left = jumps.slice(from, to); left.length > 1;) {
      let [best, most] = [0, 0];
      for (const it of left) {
        const count = left.filter(k => ((holding[k] >> conditions[it]) & 1) !== 0).length;
        if (count >= most) [best, most] = [it, count];
      }
      if (most < 2) break;
      for (const k of left) if (k !== best && ((holding[k] >> conditions[best]) & 1) !== 0) via[k] = best + 1;
      left = left.filter(k => k !== best && via[k] === 0);
    }
  }
}
