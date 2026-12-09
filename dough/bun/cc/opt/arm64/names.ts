// Between instructions for vectors and the names by which the optimizer knows them.
import { i64, int, load32 } from "dough";
import * as C from "../../all.ts";
import { Fl, Fn, Ins, Op, Ty } from "../ir.ts";
import { extracting, Shape, TOP_BITS } from "../lanes.ts";
import { Code } from "../machine.ts";
import type { Pass } from "../pass.ts";
import type { Patterns } from "../texts.ts";
import type { World } from "../world.ts";
import * as N from "./neon.ts";
import { codeOf, isAll, Q, U } from "./neon.ts";

/** By the name of x86-64: the instruction that does just the same */
export const PLAIN = new Map<int, int>();
const from = (first: int, ...codes: int[]): void => codes.forEach((it, k) => void PLAIN.set(first + k, it));
const sized = (first: int, count: int, code: (size: int) => int): void => from(first, ...[0, 1, 2, 3].slice(0, count).map(code));
const least = (size: int): int => N.ofTwo(13, size);
const most = (size: int): int => N.ofTwo(12, size);
sized(0x5fc, 3, N.adding);
sized(0x5f8, 4, size => U | N.adding(size));
sized(0x574, 3, N.equal);
sized(0x564, 3, N.exceeding);
sized(0x608, 3, N.multiplying);
sized(0x61c, 3, size => N.ofOne(11, size));
sized(0x5ec, 2, size => N.ofTwo(1, size));
from(0x5d4, N.adding(3), N.multiplying(1));
from(0x5d8, U | N.ofTwo(5, 0), U | N.ofTwo(5, 1), U | least(0), N.AND, U | N.ofTwo(1, 0), U | N.ofTwo(1, 1), U | most(0), N.AND_NOT);
from(0x5e0, U | N.ofTwo(2, 0));
from(0x5e3, U | N.ofTwo(2, 1));
from(0x5e8, N.ofTwo(5, 0), N.ofTwo(5, 1), least(1), N.OR);
from(0x5ee, most(1), N.XOR);
from(0x629, N.equal(3));
from(0x637, N.exceeding(3), least(0), least(2), U | least(1), U | least(2), most(0), most(2), U | most(1), U | most(2), N.multiplying(2));
for (const size of [0, 1]) {
  from(0x151 + size * 0x400, U | N.ofOne(31, 2 + size));
  from(0x154 + size * 0x400, N.AND, N.AND_NOT, N.OR, N.XOR, N.ofTwo(26, size), U | N.ofTwo(27, size));
  from(0x15c + size * 0x400, N.ofTwo(26, 2 + size));
  from(0x15e + size * 0x400, U | N.ofTwo(31, size));
}
from(0x15a, N.ofOne(23, 1) ^ Q, N.toNumbers(0));
from(0x55a, N.ofOne(22, 1) ^ Q);
from(0x95b, N.toIntegers(0));

const NAMES = new Map<int, int>();
for (const [name, code] of PLAIN) if ((name & ~3) !== 0x608 && (name & 0xbfc) !== 0x154 && name !== 0x95b) NAMES.set(code, name);

/** Two ways to name the result and the operands */
const SOME = [1, 2, 3, 4, 5];
const OTHERS = [28, 27, 25, 22, 21];

export class Instruction {
  constructor(
    readonly code: int,
    readonly n: Ins,
    readonly m: Ins | null,
    /** It changes the first operand. */
    readonly isTied: boolean,
  ) {}
}

/** Zero if it is more than one, or none */
function wordOf(patterns: Patterns, pattern: u32, given: Gc<C.Bound[]>): int {
  try {
    const bytes = patterns.encode(pattern, given, new C.Manner(false, 63, 16))[0];
    return bytes.length === 4 ? load32(bytes, 0) : 0;
  } catch (e) {
    if (e instanceof C.ThrownString) return 0;
    throw e;
  }
}

/** What the front end hands over, if that is one instruction of the usual kind */
export function instructionOf(world: World, patterns: Patterns, pattern: u32, result: Ty, args: Ins[]): Instruction | null {
  const words = world.link.patterns.words;
  const howOf = (k: int): u32 => words[pattern + C.WORDS_OF_PATTERN + k];
  const isNumber = (k: int): boolean => (howOf(k + 1) & C.H_NUMBER) !== 0;
  const isTied = args.length > 0 && (howOf(1) & C.H_CONTINUES) !== 0;
  const isPlain = (v: Ins, k: int): boolean => (isNumber(k) ? v.isConst : (howOf(k + 1) & (255 | C.H_MEMORY | C.H_APART)) === C.H_ANY);
  if (result === Ty.Void || (words[pattern + 3] & 0xffff) !== 1 || (words[pattern + 4] | words[pattern + 5]) !== 0) return null;
  if ((howOf(0) & (255 | C.H_APART)) !== C.H_ANY || !args.every(isPlain) || args.length >= SOME.length) return null;
  const assembled = (names: int[]): int => {
    const named = (ty: Ty, k: int): C.Bound => new C.Bound(C.B_REGISTER, ty, (names[k] + (ty > Ty.I64 ? 32 : 0)) & 255, 0, 0, 0n);
    const given = args.map((v, k) => (isNumber(k) ? new C.Bound(C.B_NUMBER, v.ty, 0, 0, 0, v.imm) : named(v.ty, isTied && k === 0 ? 0 : k + 1)));
    return wordOf(patterns, pattern, [named(result, 0), ...given]);
  };
  const [one, other] = [assembled(SOME), assembled(OTHERS)];
  const named = (by: int): int => SOME.findIndex((r, k) => ((one >> by) & 31) === r && ((other >> by) & 31) === OTHERS[k]);
  const [n, m] = [named(5), named(16)];
  const fields = 0x3ff | (m > 0 ? 31 << 16 : 0);
  const isAllThere = args.every((_, k) => isNumber(k) || k + 1 === n || k + 1 === m || (isTied && k === 0));
  if ((one & N.KIND) !== N.KIND || (one & ~fields) === N.SETS_FLAGS || named(0) !== 0 || n < 1 || m === 0) return null;
  return ((one ^ other) & ~fields) === 0 && isAllThere ? new Instruction(one & ~fields, args[n - 1], m > 0 ? args[m - 1] : null, isTied) : null;
}

/** `ld2` to `st4`, as the header has them, or 0 */
export function rowsOf(world: World, patterns: Patterns, i: Ins): int {
  const words = world.link.patterns.words;
  const [results, many] = [words[i.x + 3] & 0xffff, i.writes ? i.args.length - 1 : words[i.x + 3] & 0xffff];
  const howOf = (k: int): u32 => words[i.x + C.WORDS_OF_PATTERN + k];
  if (many < 2 || results + i.args.length !== many + 1 || (i.fl & Fl.Stays) !== 0 || (words[i.x + 4] | words[i.x + 5]) !== 0) return 0;
  const given = new Array<int>(many).fill(0).map((_, k) => new C.Bound(C.B_REGISTER, Ty.V128, 32 + k, 0, 0, 0n));
  if ((howOf(results) & C.H_MEMORY) === 0 || given.some((it, k) => (howOf(i.writes ? k + 1 : k) & 255) !== it.register)) return 0;
  given.splice(results, 0, new C.Bound(C.B_MEMORY, Ty.I64, 0, 0, 0, 0n));
  const code = wordOf(patterns, i.x, given);
  return (code & ~(Q | (3 << 10))) === N.inRows(many, 0, 8, !i.writes) ? code : 0;
}

const COMMUTING = [1, 2, 12, 13, 19].flatMap(it => [N.ofTwo(it, 0), U | N.ofTwo(it, 0)]).concat([N.adding(0), N.equal(0)]);

/** It has not been put anywhere. */
export function named(fn: Fn, { code, n, m, isTied }: Instruction, ty: Ty, first: Ins): Ins {
  const made = (it: Ins, name: int, shape: int, imm: int = 0): Ins => {
    [it.x, it.y, it.imm] = [name, shape, i64(imm)];
    return it;
  };
  const one = (name: int, shape: int, imm: int = 0): Ins => made(fn.make1(Op.Lanes, ty, n), name, shape, imm);
  if (isTied) return made(m === null ? fn.make2(Op.Lanes, ty, first, n) : fn.make3(Op.Lanes, ty, first, n, m), code, Shape.Native | Shape.Tied);
  const isWhole = n.ty === Ty.V128 && (m === null || m.ty === Ty.V128);
  const name = isWhole && ty === Ty.V128 ? NAMES.get(code) : undefined;
  if (m !== null) {
    const commutes = [N.AND, N.OR, N.XOR].includes(code) || COMMUTING.includes(code & ~N.SIZE) || (name !== undefined && (name & 0xbfe) === 0x158);
    if (name === undefined) return made(fn.make2(Op.Lanes, ty, n, m), code, Shape.Native);
    return made(code === N.AND_NOT ? fn.make2(Op.Lanes, ty, m, n) : fn.make2(Op.Lanes, ty, n, m), Code.Sse | name, commutes ? Shape.Commutes : 0);
  }
  if (name !== undefined) return one(Code.Sse | name, 0);
  if (isWhole && code === N.NOT) return made(fn.make2(Op.Lanes, ty, n, fn.float(Op.FConst, ty, 0, -1n)), Code.Sse | 0x5ef, Shape.Commutes);
  for (let size = 0; size < 4 && isWhole; size++) {
    const [bits, amount, lane] = [8 << size, (code >> 16) & 127, (code >> (17 + size)) & (15 >> size)];
    if (code === N.extracting(size, lane)) return one(extracting(1 << size), Shape.Imm8 | Shape.Extracts, lane);
    if (amount < bits || amount >= bits * 2) continue;
    if (code === N.left(bits, amount - bits)) return one(Code.Sse | (0x570 + size), Shape.Shift, (amount - bits) | (6 << 8));
    if ((code & ~U) === N.right(bits, bits * 2 - amount))
      return one(Code.Sse | (0x570 + size), Shape.Shift, (bits * 2 - amount) | (((code & U) !== 0 ? 2 : 4) << 8));
  }
  return one(code, Shape.Native);
}

/** The highest bit of each byte, as it has to be written for this processor */
export function signsIn(p: Pass, i: Ins): Ins {
  if (i.ty !== Ty.I32 || codeOf(i.a) !== N.SUM_OF_PAIRS || codeOf(i.a.a) !== N.zipping(0, 0)) return i;
  const [bits, upper] = [i.a.a.a, i.a.a.b];
  if (codeOf(upper) !== (N.SLIDE | (8 << 11)) || upper.a !== bits || upper.b !== bits || bits.op !== Op.Lanes || bits.x !== (Code.Sse | 0x5db)) return i;
  const all = bits.a;
  if (!isAll(bits.b, N.ONE_IN_EACH) || all.op !== Op.Lanes || all.x !== (Code.Sse | 0x570) || all.y !== Shape.Shift || all.imm !== 0x407n) return i;
  const it = p.fn.make1(Op.Lanes, Ty.I32, all.a);
  [it.x, it.y] = [TOP_BITS[0], Shape.InRegister];
  return p.value(it);
}
