// What is seldom called is called by way of pieces of code that all callers share.
import { int } from "dough";
import { PRESERVES_ALL, PRESERVES_MOST, SWIFT } from "../all.ts";
import { aheadOf, between as betweenOnArm64 } from "./arm64/aside.ts";
import { Place } from "./build.ts";
import { Emitted } from "./emit.ts";
import { Fl, Ins, Op, Site, Ty } from "./ir.ts";
import { Base, bit, R } from "./machine.ts";

const PASSED = [R.Di, R.Si, R.Dx, R.Cx, R.R8, R.R9];
const RETURNED = [R.Ax, R.Dx, R.Cx];
const HEAD = 5;
const ALIGNS: u8[] = [0x48, 0x83, 0xe4, 0xf0];
const TRAPS: u8[] = [0x0f, 0x0b];
const RETURNS: u8[] = [0xc3];
const NOTHING: u8[] = [];
const POINTS: u8[] = [0x48, 0x8d, 0x3d];
const CALL: u8[] = [0xe8];
const CALL_FAR: u8[] = [0xff, 0x15];
const JUMP: u8[] = [0xe9];
const IS_FAR = 32;
const ENDS = 64;

export const isContext = (site: Site, k: int): boolean => site.convention === SWIFT && (site.places[k] & 31) === R.R13;
const pushedBy = (i: Ins, site: Site): Ins[] => i.args.filter((_, k) => !isContext(site, k));

function isPlain(i: Ins, site: Site): boolean {
  if (i.op !== Op.Call || (i.fl & Fl.Direct) === 0 || i.imm !== 0n || site.vectors >= 0) return false;
  const places = site.places.filter((_, k) => !isContext(site, k));
  return i.args.every(v => v.isInt) && places.every((it, k) => k < PASSED.length && it < Place.Stack && (it & 31) === PASSED[k]);
}

/** The piece leaves the registers as they are. The arguments are pushed. `pays`: even if it has to save them all. */
export function canBeAside(i: Ins, site: Site, pays: boolean): boolean {
  const keeps = site.convention === PRESERVES_MOST || site.convention === PRESERVES_ALL;
  if (!(keeps || (pays && site.convention <= SWIFT)) || (i.fl & Fl.NoReturn) !== 0 || !isPlain(i, site)) return false;
  return site.results.length <= RETURNED.length && site.results.every(ty => ty <= Ty.I64);
}

/** What the piece changes itself, unless it saves it. */
export function usedAside(kind: u8): u32 {
  let all = bit(R.Ax) | bit(R.R11);
  for (const r of [...PASSED.slice(0, kind & 7), ...RETURNED.slice(0, (kind >> 3) & 3)]) all |= bit(r);
  return all >>> 0;
}

const isLiteral = (v: Ins): boolean => v.op === Op.Global && v.x === 0 && v.imm >> 31n === 0n;

/** It does not come back, and needs nothing of the caller. */
export function isWayOut(i: Ins, site: Site): boolean {
  if ((i.fl & Fl.NoReturn) === 0 || !isPlain(i, site) || site.convention === SWIFT) return false;
  return i.args.every((v, k) => (v.isConst ? v.ty === Ty.I32 || v.imm >> 31n === 0n : k === 0 && isLiteral(v)));
}

export const kindOfAside = (i: Ins, site: Site, results: int): u8 =>
  pushedBy(i, site).length | (results << 3) | ((i.fl & Fl.ThroughWord) !== 0 ? IS_FAR : 0);

/** Returns where in `all` it begins: the kind, what is saved, and with their lengths what is done ahead of the call and behind it. */
export function notePiece(all: u8[], kind: u8, saved: int, ahead: u8[], behind: u8[]): i32 {
  all.push(kind, saved & 255, (saved >> 8) & 255, ahead.length, behind.length, ...ahead, ...behind);
  return all.length - ahead.length - behind.length - HEAD;
}

export function noteWayOut(all: u8[], i: Ins, site: Site): i32 {
  const ahead: u8[] = [];
  i.args.forEach((v, k) => {
    if (isLiteral(v)) ahead.push(...POINTS);
    else ahead.push(...(PASSED[k] > 7 ? [0x41] : []), 0xb8 | (PASSED[k] & 7));
    for (let n = 0n; n < 32n; n += 8n) ahead.push(int((v.imm >> n) & 255n));
  });
  return notePiece(all, (kindOfAside(i, site, 0) & IS_FAR) | ENDS, 0, ahead, NOTHING);
}

function around(ahead: u8[], how: u8[], symbol: u32, behind: u8[], alignment: i32): Emitted {
  const all = new Uint8Array([...ahead, ...how, 0, 0, 0, 0, ...behind]);
  const fixes: Gc<i32[]> = [all.length - behind.length - 4, how.length > 1 ? Base.Word : Base.Symbol, symbol, -4];
  return new Emitted(all, all.length, all.length, alignment, fixes, 0, new Uint8Array(0));
}

export const jumpTo = (symbol: u32): Emitted => around(NOTHING, JUMP, symbol, NOTHING, 1);

/** It takes the arguments from the stack. The results take the places of the first, and there are enough. */
function between(symbol: u32, kind: u8, registers: int): Emitted {
  const [passed, results] = [kind & 7, (kind >> 3) & 3];
  const places = Math.max(passed, results);
  const saved: int[] = [];
  for (let r = 0; r < R.X0; r++) if ((registers & bit(r)) !== 0) saved.push(r);
  const short = (opcode: u8, r: int): u8[] => (r > 7 ? [0x41, opcode | (r & 7)] : [opcode | r]);
  const move = (opcode: u8, r: int, k: int): u8[] => [r > 7 ? 0x4c : 0x48, opcode, 0x45 | ((r & 7) << 3), 8 + 8 * (places - k)];
  const [ahead, behind]: [u8[], u8[]] = [[0x55, 0x48, 0x89, 0xe5], []];
  for (const r of saved) ahead.push(...short(0x50, r));
  ahead.push(...ALIGNS);
  for (let k = 0; k < passed; k++) ahead.push(...move(0x8b, PASSED[k], k));
  for (let k = 0; k < results; k++) behind.push(...move(0x89, RETURNED[k], k));
  behind.push(0x48, 0x8d, 0x65, (256 - 8 * saved.length) & 255);
  for (const r of saved.reverse()) behind.push(...short(0x58, r));
  behind.push(0x5d, 0xc2, (8 * (places - results)) & 255, 0);
  return around(ahead, (kind & IS_FAR) !== 0 ? CALL_FAR : CALL, symbol, behind, 16);
}

export class Pieces {
  private readonly known = new Map<string, u32>();

  /** The symbol of the piece that has been noted at `at`. `add` makes one, and hears a hash by which another link knows it again. */
  find(symbol: u32, all: Uint8Array, at: int, isArm64: boolean, add: (code: Emitted, hash: u32) => u32): u32 {
    const [kind, behind, end] = [all[at], at + HEAD + all[at + 3], at + HEAD + all[at + 3] + all[at + 4]];
    const key = `${symbol} ${all.subarray(at, end).join()}`;
    if (this.known.has(key)) return this.known.get(key)!;
    const [first, last]: [u8[], u8[]] = [[...all.subarray(at + HEAD, behind)], [...all.subarray(behind, end)]];
    const ends = (kind & ENDS) !== 0;
    const inner = (): u32 => this.find(symbol, new Uint8Array([kind, all[at + 1], all[at + 2], 0, 0]), 0, isArm64, add);
    let code: Emitted;
    if (isArm64)
      code = end === at + HEAD ? betweenOnArm64(symbol, kind, all[at + 1] | (all[at + 2] << 8)) : aheadOf(inner(), all.subarray(at + HEAD, end));
    else if (end === at + HEAD && ends) code = around(ALIGNS, (kind & IS_FAR) !== 0 ? CALL_FAR : CALL, symbol, TRAPS, 1);
    else if (end === at + HEAD) code = between(symbol, kind, all[at + 1] | (all[at + 2] << 8));
    else code = around(first, ends ? JUMP : CALL, inner(), ends ? last : last.concat(RETURNS), 1);
    if (ends && first.at(0) === POINTS[0])
      code.fixes.push(POINTS.length, Base.Symbol, 0, (first[3] | (first[4] << 8) | (first[5] << 16) | (first[6] << 24)) - 4);
    let hash: u32 = 0;
    for (let i = at; i < end; i++) hash = Math.imul(hash ^ all[i], 16777619) >>> 0;
    const it = add(code, hash);
    this.known.set(key, it);
    return it;
  }
}
