// Made by tools/from-rust/cc.sh.
import { bitOf, ch, ctz64, i64, int, u64, wrapI64, wrapU64 } from "dough";
import { isAsciiDigit, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { indexOfAnyChar, indexOfChar, stripPrefix, utf8Of } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { usizeOf } from "../rust/integers.ts";
import { I32, I64 } from "./constants-2.ts";
import { MASK0, MMX0 } from "./constants-3.ts";
import { VECTOR0, X87_0 } from "./constants-4.ts";
import { Allowed, Arch } from "./records.ts";
import { ConstraintRegisters } from "./records-2.ts";
import { BYTES_IS } from "./literals.ts";
import { REGISTER_NAMED_TABLE } from "./tables.ts";
import { ARM64, CONSTRAINT_SYSTEM_V, NAME_OF_REGISTER_OLD } from "./tables-2.ts";
import { x64NumberOfRegister } from "./asm-x64.ts";
import { arm64NumberOfRegister } from "./asm-arm64.ts";
import { parseNumber } from "./asm-expr.ts";
import { bitmask } from "./a64.ts";

export function constraintOne(register: u8): Wide {
  return new Wide(1n, 0n).shl(register);
}

export function constraintRegistersOf(target: Arch): ConstraintRegisters {
  if (target === Arch.Arm64) return ARM64;
  return CONSTRAINT_SYSTEM_V;
}

export function constraintRegistersFirstAmong(constraintRegisters: ConstraintRegisters, set: Wide): u8 | null {
  let found: u8 | null = null;
  outer: for (const item of constraintRegisters.order) {
    const from = item[0];
    const end = item[1];
    for (let item2 = from; item2 < end; item2++) {
      if (!set.and(constraintOne(item2)).isZero()) {
        found = item2;
        break outer;
      }
    }
  }
  return found;
}

export function constraintRegistersForGenerator(constraintRegisters: ConstraintRegisters, set: Wide): u64 {
  return constraintRegistersForOptimizer(constraintRegisters, set.and(constraintRegisters.ofVariables));
}

/** It has as many of the one kind as of the other. */
export function constraintRegistersForOptimizer(constraintRegisters: ConstraintRegisters, set: Wide): u64 {
  const ofAKind = constraintOne(constraintRegisters.firstVector).sub(new Wide(1n, 0n));
  return set.and(ofAKind).or(set.shr(VECTOR0).and(new Wide(0xffffffffn, 0n)).shl(constraintRegisters.firstVector)).low;
}

export function registerNamed(name: Bytes, arch: Arch): u8 | null {
  const x: Bytes | null = stripPrefix(name, "%");
  const x2: Bytes | null = x !== null ? x : stripPrefix(name, "#");
  const name2: Bytes = x2 ?? name;
  const x3: Wide | null = parseNumber(name2);
  const number: Wide | null = x3 !== null && name2.length >= 1 && name2[0] >= ch("0") && name2[0] <= ch("9") ? x3 : null;
  switch (arch) {
    case Arch.X64: {
      if (number !== null) {
        if (number === null) return null;
        const at = usizeOf(number.low);
        return at < 8 ? REGISTER_NAMED_TABLE[at] : null;
      }
      return x64NumberOfRegister(name2);
    }
    default: {
      if (number !== null) return number !== null && number.isBelow(new Wide(64n, 0n)) ? int(number.low & 255n) : null;
      return arm64NumberOfRegister(name2);
    }
  }
}

export function allowedDefault(): Allowed {
  return new Allowed(new Wide(0n, 0n), false, new Buf(), null, null, false);
}

/** None if there is no such constraint. */
export function allowedBy(text: Bytes, arch: Arch): Allowed | null {
  const it = allowedDefault();
  const general = arch === Arch.X64 ? new Wide(0xffffn, 0n) : new Wide(0x7fffffffn, 0n);
  for (;;) {
    const x = text;
    if (!(x.length >= 1)) break;
    const letter = x[0];
    const rest: Bytes = x.subarray(1);
    const old = text;
    text = rest;
    if (!(
      letter === ch("=") ||
      letter === ch("+") ||
      letter === ch("%") ||
      letter === ch("?") ||
      letter === ch("!") ||
      letter === ch("^") ||
      letter === ch("$") ||
      letter === ch(" ") ||
      letter === 9
    )) {
      if (letter === ch("*")) {
        if (!(1 <= rest.length)) return null;
        text = rest.subarray(1);
      } else {
        if (letter === ch("#")) break;
        if (letter === ch("&")) {
          it.isWrittenEarly = true;
        } else {
          if (letter === ch("@")) {
            const x2: Bytes | null = stripPrefix(rest, "cc");
            if (x2 === null) return null;
            it.condition = x2;
            it.registers = general;
            break;
          }
          if (letter >= ch("0") && letter <= ch("9")) {
            let count = 0;
            for (const item of old) {
              if (!isAsciiDigit(item)) break;
              count++;
            }
            const digits = old.subarray(0, count);
            const rest2 = old.subarray(count);
            const digits2 = digits;
            const rest3 = rest2;
            it.sameAs = digits2;
            text = rest3;
          } else if (letter === ch("[")) {
            const x2: usize | null = indexOfChar(rest, ch("]"));
            if (x2 === null) return null;
            it.sameAs = rest.subarray(0, x2);
            text = rest.subarray(x2 + 1);
          } else if (letter === ch("r") || letter === ch("p")) {
            it.registers = it.registers.or(general);
          } else if (
            letter === ch("m") ||
            letter === ch("o") ||
            letter === ch("V") ||
            letter === ch("<") ||
            letter === ch(">") ||
            (letter === ch("Q") && arch === Arch.Arm64)
          ) {
            it.memory = true;
          } else if (letter === ch("g") || letter === ch("X")) {
            it.registers = it.registers.or(general);
            it.memory = true;
            it.constants.push(letter === ch("g") ? ch("n") : ch("i"));
          } else if (
            letter === ch("i") ||
            letter === ch("n") ||
            letter === ch("s") ||
            (letter >= ch("I") && letter <= ch("N")) ||
            letter === ch("Z") ||
            ((letter === ch("O") || letter === ch("e")) && arch === Arch.X64)
          ) {
            it.constants.push(letter);
          } else if (!(
            (letter >= ch("E") && letter <= ch("G")) ||
            (letter === ch("C") && arch === Arch.X64) ||
            (letter === ch("Y") && arch === Arch.Arm64)
          )) {
            if (arch === Arch.X64) {
              let hasTwo: boolean;
              switch (letter) {
                case 66:
                case 84:
                case 87:
                case 89:
                case 106: {
                  hasTwo = true;
                  break;
                }
                default: {
                  hasTwo = false;
                }
              }
              const at = 1 + bitOf(hasTwo);
              if (!(at <= old.length)) return null;
              const name = old.subarray(0, at);
              const rest2 = old.subarray(at);
              const name2 = name;
              const rest3 = rest2;
              text = rest3;
              let x2: Wide;
              if (
                (name2.length === 1 && name2[0] === ch("q")) ||
                (name2.length === 1 && name2[0] === ch("l")) ||
                isText(name2, "jr") ||
                isText(name2, "jR")
              ) {
                x2 = general;
              } else if (name2.length === 1 && name2[0] === ch("Q")) {
                x2 = new Wide(15n, 0n);
              } else if (name2.length === 1 && name2[0] === ch("R")) {
                x2 = new Wide(255n, 0n);
              } else if (name2.length === 1 && name2[0] === ch("U")) {
                x2 = new Wide(3847n, 0n);
              } else if (name2.length === 1 && name2[0] === ch("a")) {
                x2 = new Wide(1n, 0n);
              } else if (name2.length === 1 && name2[0] === ch("b")) {
                x2 = new Wide(8n, 0n);
              } else if (name2.length === 1 && name2[0] === ch("c")) {
                x2 = new Wide(2n, 0n);
              } else if (name2.length === 1 && name2[0] === ch("d")) {
                x2 = new Wide(4n, 0n);
              } else if (name2.length === 1 && name2[0] === ch("S")) {
                x2 = new Wide(64n, 0n);
              } else if (name2.length === 1 && name2[0] === ch("D")) {
                x2 = new Wide(128n, 0n);
              } else if (name2.length === 1 && name2[0] === ch("A")) {
                x2 = new Wide(5n, 0n);
              } else if (
                (name2.length === 1 && name2[0] === ch("x")) ||
                isText(name2, "Y2") ||
                isText(name2, "Yi") ||
                isText(name2, "Yj") ||
                isText(name2, "Yt") ||
                isText(name2, "Yv") ||
                isText(name2, "Yw") ||
                isText(name2, "Yx")
              ) {
                x2 = new Wide(0xffff00000000n, 0n);
              } else if (name2.length === 1 && name2[0] === ch("v")) {
                x2 = new Wide(0xffffffff00000000n, 0n);
              } else if (isText(name2, "Yz") || isText(name2, "Y0")) {
                x2 = new Wide(0x100000000n, 0n);
              } else if ((name2.length === 1 && name2[0] === ch("y")) || isText(name2, "Ym")) {
                x2 = new Wide(0n, 255n);
              } else if (name2.length === 1 && name2[0] === ch("k")) {
                x2 = new Wide(0n, 65280n);
              } else if (isText(name2, "Yk")) {
                x2 = new Wide(0n, 65024n);
              } else if (name2.length === 1 && name2[0] === ch("f")) {
                x2 = new Wide(0n, 0xff0000n);
              } else if (name2.length === 1 && name2[0] === ch("t")) {
                x2 = new Wide(0n, 0x10000n);
              } else if (name2.length === 1 && name2[0] === ch("u")) {
                x2 = new Wide(0n, 0x20000n);
              } else if (isText(name2, "Bm") || isText(name2, "jm") || isText(name2, "jo")) {
                it.memory = true;
                x2 = new Wide(0n, 0n);
              } else if (isText(name2, "We") || isText(name2, "Ws") || isText(name2, "Wz")) {
                it.constants.push(isText(name2, "Wz") ? ch("Z") : name2[1]);
                x2 = new Wide(0n, 0n);
              } else {
                return null;
              }
              it.registers = it.registers.or(x2);
            } else {
              const at = letter === ch("U") ? 3 : 1;
              if (!(at <= old.length)) return null;
              const name = old.subarray(0, at);
              const rest2 = old.subarray(at);
              const name2 = name;
              const rest3 = rest2;
              text = rest3;
              let x2: Wide;
              if (name2.length === 1 && name2[0] === ch("w")) {
                x2 = new Wide(0xffffffff00000000n, 0n);
              } else if (name2.length === 1 && name2[0] === ch("x")) {
                x2 = new Wide(0xffff00000000n, 0n);
              } else if (name2.length === 1 && name2[0] === ch("y")) {
                x2 = new Wide(0xff00000000n, 0n);
              } else if (name2.length === 1 && name2[0] === ch("k")) {
                x2 = new Wide(0x80000000n, 0n);
              } else if (isText(name2, "Uci")) {
                x2 = new Wide(3840n, 0n);
              } else if (isText(name2, "Ucj")) {
                x2 = new Wide(61440n, 0n);
              } else if (isText(name2, "Ump") || isText(name2, "Umq") || isText(name2, "Utv") || isText(name2, "Utq")) {
                it.memory = true;
                x2 = new Wide(0n, 0n);
              } else if (
                (name2.length === 1 && name2[0] === ch("S")) ||
                isText(name2, "Ush") ||
                isText(name2, "Usa") ||
                (name2.length === 1 && name2[0] === ch("z"))
              ) {
                it.constants.push(isText(name2, "z") ? ch("Z") : ch("s"));
                x2 = new Wide(0n, 0n);
              } else {
                return null;
              }
              it.registers = it.registers.or(x2);
            }
          }
        }
      }
    }
  }
  return it;
}

export function allowedTakesNothingButConstants(allowed: Allowed): boolean {
  return allowed.registers.isZero() && !allowed.memory && allowed.sameAs === null;
}

export function allowedTakesSymbol(allowed: Allowed): boolean {
  return indexOfAnyChar(allowed.constants.bytes(), BYTES_IS) !== null;
}

export function allowedTakesNumber(allowed: Allowed, number: i64, arch: Arch): boolean {
  const hasOneHalf = (it: u64): boolean => it >> u64(ctz64(it) & 48) <= 0xffffn;
  const isAddend = (it: i64): boolean => it >> 12n === 0n || (it >> 24n === 0n && (it & 0xfffn) === 0n);
  const x2: i64 = number >> 32n;
  const isShort = x2 === 0n || x2 === -1n;
  const short = int(number & 0xffffffffn);
  return allowed.constants
    .bytes()
    .some(x =>
      (x === ch("i") || x === ch("n")) && arch === Arch.X64
        ? allowed.registers.isZero() || number === i64(int(number & 0xffffffffn) | 0)
        : x === ch("i") ||
          x === ch("n") ||
          (x === ch("I") && arch === Arch.X64
            ? number >= 0n && number < 32n
            : x === ch("J") && arch === Arch.X64
              ? number >= 0n && number < 64n
              : x === ch("K") && arch === Arch.X64
                ? number === i64((int(number & 255n) << 24) >> 24)
                : x === ch("L") && arch === Arch.X64
                  ? number === 255n || number === 0xffffn || number === 0xffffffffn
                  : x === ch("M") && arch === Arch.X64
                    ? number >= 0n && number < 4n
                    : x === ch("N") && arch === Arch.X64
                      ? number >= 0n && number < 0x100n
                      : x === ch("O")
                        ? number >= 0n && number < 128n
                        : x === ch("e")
                          ? number === i64(int(number & 0xffffffffn) | 0)
                          : x === ch("Z") && arch === Arch.X64
                            ? number >> 32n === 0n
                            : x === ch("I")
                              ? isAddend(number)
                              : x === ch("J")
                                ? isAddend(wrapI64(0n - number))
                                : x === ch("K")
                                  ? isShort && bitmask(I32, number) !== null
                                  : x === ch("L")
                                    ? bitmask(I64, number) !== null
                                    : x === ch("M")
                                      ? isShort &&
                                        (hasOneHalf(u64(short)) || hasOneHalf(u64(~short >>> 0)) || bitmask(I32, number) !== null)
                                      : x === ch("N")
                                        ? hasOneHalf(wrapU64(number)) || hasOneHalf(wrapU64(~number)) || bitmask(I64, number) !== null
                                        : x === ch("Z") && number === 0n),
    );
}

/** None if the modifier does not go with the register. */
export function nameOfRegister(register: u8, size: u32, modifier: u8, arch: Arch): string | null {
  let x: string;
  if (arch === Arch.Arm64 && register === 31) {
    x = modifier === ch("w") ? "wsp" : "sp";
  } else if (arch === Arch.Arm64 && register < ch(" ")) {
    switch (modifier) {
      case 0:
      case ch("x"): {
        x = `x${register}`;
        break;
      }
      case ch("w"): {
        x = `w${register}`;
        break;
      }
      case ch("a"): {
        x = `[x${register}]`;
        break;
      }
      default: {
        return null;
      }
    }
  } else if (arch === Arch.Arm64) {
    switch (modifier) {
      case 0: {
        x = `v${register - VECTOR0}`;
        break;
      }
      case ch("b"):
      case ch("h"):
      case ch("s"):
      case ch("d"):
      case ch("q"): {
        x = `${utf8Of(modifier)}${register - VECTOR0}`;
        break;
      }
      case ch("S"):
      case ch("T"):
      case ch("U"):
      case ch("V"): {
        x = `v${(register + modifier - ch("S")) & 31}`;
        break;
      }
      default: {
        return null;
      }
    }
  } else if (register < ch(" ")) {
    let size2: u32;
    matched: {
      switch (modifier) {
        case 0:
        case ch("A"):
        case ch("V"):
        case ch("P"):
        case ch("p"): {
          size2 = size;
          break matched;
        }
        case ch("b"): {
          size2 = 1;
          break matched;
        }
        case ch("w"): {
          size2 = 2;
          break matched;
        }
        case ch("k"): {
          size2 = 4;
          break matched;
        }
        case ch("q"):
        case ch("a"): {
          size2 = 8;
          break matched;
        }
        case ch("h"): {
          if (register < 4) {
            size2 = 0;
            break matched;
          }
          break;
        }
      }
      return null;
    }
    let name: string;
    if (register < 8 && size2 === 0) {
      const old = NAME_OF_REGISTER_OLD[register];
      name = `${old.slice(0, 1)}h`;
    } else if (register < 8 && size2 === 1) {
      const old = NAME_OF_REGISTER_OLD[register];
      name = `${old.slice(0, 1 + bitOf(register >= 4))}l`;
    } else if (register < 8 && size2 === 2) {
      const old = NAME_OF_REGISTER_OLD[register];
      name = old;
    } else if (register < 8 && size2 === 4) {
      const old = NAME_OF_REGISTER_OLD[register];
      name = `e${old}`;
    } else if (register < 8) {
      const old = NAME_OF_REGISTER_OLD[register];
      name = `r${old}`;
    } else if (!(register < 8) && size2 === 1) {
      name = `r${register}b`;
    } else if (!(register < 8) && size2 === 2) {
      name = `r${register}w`;
    } else if (!(register < 8) && size2 === 4) {
      name = `r${register}d`;
    } else {
      name = `r${register}`;
    }
    switch (modifier) {
      case ch("A"): {
        x = `*%${name}`;
        break;
      }
      case ch("V"): {
        x = name;
        break;
      }
      case ch("a"): {
        x = `(%${name})`;
        break;
      }
      default: {
        x = `%${name}`;
      }
    }
  } else if (register < ch("@")) {
    const letter =
      modifier === ch("g") || (modifier === 0 && size === 64)
        ? ch("z")
        : modifier === ch("t") || (modifier === 0 && size === 32)
          ? ch("y")
          : ch("x");
    x = `%${utf8Of(letter)}mm${register - VECTOR0}`;
  } else if (register < ch("H")) {
    x = `%mm${register - MMX0}`;
  } else if (register < ch("P")) {
    x = `%k${register - MASK0}`;
  } else if (register === X87_0 && modifier !== ch("y")) {
    x = "%st";
  } else {
    x = `%st(${register - X87_0})`;
  }
  return x;
}
