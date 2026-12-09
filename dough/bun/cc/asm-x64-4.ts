// Made by tools/from-rust/cc.sh.
import { bitOf, i64 } from "dough";
import { unreachable } from "../rust/core.ts";
import { AsmCode, AsmValue } from "./records.ts";
import { Class } from "./records-2.ts";
import { Memory } from "./records-4.ts";
import { Register } from "./records-5.ts";
import { ThrownString } from "./records-8.ts";
import { asmCodePush, asmCodePushNumber, fitsSigned } from "./asm-x64-2.ts";
import { asmValueKnown } from "./asm-expr.ts";
import { reg } from "./x64.ts";

/** Returns the place of a displacement that is not known yet, and whether it goes by the instruction pointer. */
export function assemblerAddress(
  code: AsmCode,
  reg: u8,
  it: Memory,
  scale: u8,
  isLong: boolean,
  needsIndex: boolean,
): [usize, AsmValue, boolean] | null {
  const isGeneral = (it2: Register): boolean => it2.class_ === Class.General && it2.size >= 4;
  const known: i64 | null = asmValueKnown(it.displacement);
  const isSymbol = it.base === null && it.index === null && it.segment < 100 && known === null && it.displacement.minus === 0;
  let holds = isSymbol;
  if (!holds) {
    const x: Register | null = it.base;
    holds = x !== null && x.class_ === Class.InstructionPointer;
  }
  const isRelative = holds;
  const x: Register | null = it.base;
  let holds2 = x !== null && !isGeneral(x) && !isRelative;
  if (!holds2) {
    const x2: Register | null = it.index;
    holds2 = x2 !== null && (isRelative || (x2.class_ !== Class.Vector && (!isGeneral(x2) || x2.number === 4)));
  }
  if (holds2) throw new ThrownString("bad address");
  const x2: Register | null = it.index;
  const index = ((it.logOfScale << 6) & 255) | (((x2 !== null ? x2.number & 7 : 4) << 3) & 255);
  const short: i64 | null = known !== null && known % i64(scale) === 0n ? known / i64(scale) : null;
  const number: i64 = known ?? i64(0);
  let size: u8 = 4;
  let number2: i64 = number;
  const base = it.base;
  if (isRelative) {
    asmCodePush(code, reg | 5);
  } else if (base === null) {
    asmCodePush(code, reg | 4);
    asmCodePush(code, index | 5);
  } else {
    if (base === null) unreachable();
    const base2 = base.number & 7;
    if (short !== null && fitsSigned(short, 1) && !isLong) {
      size = bitOf(short !== 0n || base2 === 5);
      number2 = short;
    }
    const mode = Math.min(size, 2) << 6;
    if (it.index !== null || base2 === 4 || needsIndex) {
      asmCodePush(code, mode | reg | 4);
      asmCodePush(code, index | base2);
    } else {
      asmCodePush(code, mode | reg | base2);
    }
  }
  const at = code.len;
  asmCodePushNumber(code, number2, size);
  return known === null ? [at, it.displacement, isRelative] : null;
}
