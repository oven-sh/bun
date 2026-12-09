// Which instructions can name the vector registers from the seventeenth on.
import { B_MEMORY, B_REGISTER, Bound, Manner, ThrownString } from "../all.ts";
import type { Patterns } from "./texts.ts";
import { Ty } from "./ir.ts";
import { Code, Form, How, M, Machine, Mf, R, WORDS_OF_BOUND } from "./machine.ts";

// Opcodes that mean the same with EVEX, by the bit that it wants for the width.
const BY_PREFIX = [
  0x110, 0x111, 0x114, 0x115, 0x128, 0x129, 0x12e, 0x12f, 0x151, 0x154, 0x155, 0x156, 0x157, 0x158, 0x159, 0x15c, 0x15d, 0x15e, 0x15f,
  0x1c6,
];
const AS_IT_IS = [0x16e, 0x17e, 0x236, 0x245, 0x246, 0x247, 0x300, 0x301, 0x316, 0x322];
const WIDE = [0x16c, 0x16d, 0x1d3, 0x1d4, 0x1f3, 0x1f4, 0x1fb, 0x219, 0x228, 0x259];
/** From one to another. */
const NARROW = [
  0x160, 0x163, 0x167, 0x16b, 0x170, 0x173, 0x1c4, 0x1c5, 0x1d1, 0x1d2, 0x1d5, 0x1d5, 0x1d8, 0x1e5, 0x1e8, 0x1ef, 0x1f1, 0x1f2, 0x1f5,
  0x1f6, 0x1f8, 0x1fe, 0x200, 0x200, 0x204, 0x204, 0x20b, 0x20b, 0x218, 0x218, 0x21c, 0x21e, 0x220, 0x225, 0x22b, 0x22b, 0x230, 0x235,
  0x238, 0x240, 0x258, 0x258, 0x278, 0x279, 0x30f, 0x30f, 0x314, 0x315, 0x318, 0x319, 0x320, 0x320, 0x338, 0x339,
];

// Those that can repeat what they read from memory, whatever its width, or if it is theirs.
export const OF_BITS = [0x5db, 0x5df, 0x5eb, 0x5ef, 0x725];
export const OF_NUMBERS = [0x5d4, 0x5fa, 0x5fb, 0x5fe, 0x627, 0x639, 0x63b, 0x63d, 0x63f, 0x640, 0x645, 0x646, 0x647, 0x71e, 0x71f];

/** How it is written with EVEX, or -1. */
export function evexOf(code: int, digit: int): int {
  const [opcode, narrow] = [code & 0x3ff, (code & ~Code.Wide) | Code.Evex];
  if (BY_PREFIX.includes(opcode)) return narrow | ((code & Code.P66) !== 0 ? Code.Wide : 0);
  if ((code & Code.Pf2) !== Code.P66) return opcode === 0x170 && (code & Code.Pf3) !== 0 ? narrow : -1;
  if (AS_IT_IS.includes(opcode)) return code | Code.Evex;
  if (WIDE.includes(opcode) || (opcode === 0x173 && (digit === 2 || digit === 6))) return narrow | Code.Wide;
  for (let k = 0; k < NARROW.length; k += 2) if (opcode >= NARROW[k] && opcode <= NARROW[k + 1]) return narrow;
  return -1;
}

/** A pattern for the widest vectors is tried out. */
function isWritten(m: Machine, it: M, patterns: Patterns): boolean {
  const bound: Bound[] = [];
  let isWidest = false;
  for (let k = 0, at = it.symbol + 2; k < it.disp; k++, at += WORDS_OF_BOUND) {
    const [kind, ty] = [m.bounds[at], m.bounds[at + 1]];
    isWidest ||= ty === Ty.V512;
    bound.push(
      new Bound(kind, ty, kind === B_REGISTER && ty > Ty.I64 ? R.X16 + k : 0, 0, 0, kind === B_REGISTER || kind === B_MEMORY ? 0n : 1n),
    );
  }
  if (!isWidest || it.disp > 8 || m.bounds[it.symbol] >= 0 || m.bounds[it.symbol + 1] >= 0) return false;
  try {
    patterns.encode(it.x, bound, new Manner(true, 0, 0));
    return true;
  } catch (e) {
    if (e instanceof ThrownString) return false;
    throw e;
  }
}

function reachesUpper(m: Machine, it: M, patterns: Patterns): boolean {
  if (it.form === Form.Insn) return isWritten(m, it, patterns);
  if (it.form === Form.Copy || it.size === 64 || (it.code & Code.Evex) !== 0) return true;
  return it.form <= Form.RmImm && (it.fl & (Mf.ClearsFirst | Mf.NamesLast)) === 0 && evexOf(it.code, it.x) >= 0;
}

export function noteWhatStaysLow(m: Machine, patterns: Patterns): void {
  for (const b of m.blocks) {
    for (const it of b.code) {
      let chooses = false;
      for (let n = it.at; n < it.at + it.count; n++) chooses ||= m.isVector(m.value[n]) && (m.how[n] & How.Fixed) === 0;
      if (chooses && !reachesUpper(m, it, patterns)) it.fl |= Mf.StaysLow;
    }
  }
}
