// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, int, load32, u64, wrapI64, wrapU64 } from "dough";
import { append } from "../rust/core.ts";
import { isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { bytesOf32, fourBytes, indexOfChar, memmem, utf8Of } from "../rust/buf.ts";
import { Cursor, anyFrom, appendPart, insert, isSameList, partitionPoint, resize } from "../rust/lists.ts";
import { rotateLeftU64 } from "../rust/integers.ts";
import { ARM64_FIRST_FPR, BEGINS_VEX, B_NEAR, B_NUMBER, B_REGISTER } from "./constants.ts";
import {
  ENDS_VEX,
  HOLE,
  H_ANY,
  H_APART,
  H_CONTINUES,
  H_MEMORY,
  H_NUMBER,
  H_OR_MEMORY,
  H_OR_REGISTER,
  H_UNLESS_VEX,
} from "./constants-2.ts";
import {
  MEANS_EXTRACT,
  MEANS_FIRST,
  MEANS_FUNCTION,
  MEANS_INSERT,
  MEANS_JOIN,
  MEANS_SPLAT,
  MEANS_SUM,
  MOST_REMEMBERED,
  OF_OPTIMIZER,
  OTHERWISE,
  PREFIX_OF_VEX,
  P_COMMUTES,
  P_IGNORES_ZERO,
  P_KEEPS_BITS,
  P_READS,
  P_STAYS,
  P_TAKES_INTEGER,
  P_WRITES,
  SCRATCH_INTEGER,
  SCRATCH_VECTOR,
  SHIFT_OF_SIZE,
  STANDS_FOR_DISTANCE,
} from "./constants-3.ts";
import { VECTOR0, WORDS_OF_PATTERN, X64_FIRST_FPR } from "./constants-4.ts";
import { Arch, Assembled, Assembler } from "./records.ts";
import { Bound, Encoded, Encoder } from "./records-2.ts";
import { Link, Manner } from "./records-4.ts";
import { PatternPattern, Patterns } from "./records-5.ts";
import { ThrownDiagnostic, ThrownString, Within } from "./records-8.ts";
import { BYTES_28_25_RIP_29, BYTES_BWDQXY } from "./literals.ts";
import { MT_SIZE } from "./tables.ts";
import { assemblerFinish } from "./asm-layout.ts";
import { nameOfRegister } from "./asm-constraint.ts";
import { assembledDefinesForOthers } from "./object-assembled.ts";
import { diagnosticFrom } from "./program.ts";
import { asmSharedIsUntouched, asmSharedWithTablesOf, assemblerRead, newAssembler } from "./asm.ts";
import { given } from "./asm-statement.ts";
import { bound, target } from "./x64.ts";
import { x } from "./x64-2.ts";
import { hash } from "./link.ts";

export function boundDefault(): Bound {
  return new Bound(0, 0, 0, 0, 0, 0n);
}

export function patternsDefault(): Patterns {
  return new Patterns([], new Buf(), []);
}

export function encoderDefault(): Encoder {
  return new Encoder(null, new Buf(), [], [], [], new Buf());
}

export function patternsAt(patterns: Patterns, number: u32): PatternPattern {
  const at = (number & ~OF_OPTIMIZER) >>> 0;
  return new PatternPattern(patterns.words[at + 2], patterns.words[at + 3] & 0xffff, patterns.words[at + 3] >>> 16, at);
}

/** Results come first. */
export function patternsHow(patterns: Patterns, it: PatternPattern, i: u32): u32 {
  return patterns.words[it.at + WORDS_OF_PATTERN + i];
}

export function patternsAdd(patterns: Patterns, text: Bytes, effects: u32, clobbered: u64, given: [Gc<u32[]>, Gc<u32[]>]): u32 {
  const results = given[0];
  const operands = given[1];
  const at = patterns.words.length;
  const start = patterns.texts.length >>> 0;
  patterns.texts.add(text);
  patterns.words.push(
    start,
    patterns.texts.length >>> 0,
    effects,
    int(u64(results.length) | u64(operands.length * 0x10000)) >>> 0,
    int(clobbered & 0xffffffffn),
    int(clobbered >> 32n),
  );
  append(patterns.words, results);
  append(patterns.words, operands);
  return at;
}

/**
 * A letter for the result and one for each operand, a blank and the text. None if it makes no sense.
 *
 * The result: `=` in a register, `&` in none of the operands', `_` none.
 * An operand: `r` in a register, `R` not the result's, `o` or in memory, `O` likewise with the text for a register behind `|`, `0` in the result's unless with VEX, `t` in the result's,
 * `z` in `xmm0`, `G` in the vector register whose number follows in two digits, as for each of several results `F`, `m` an address to read from, `M` to write to, `i` a number, `n` or else in a register, for which the text goes on behind `|`.
 * Then: `c` the first two operands may trade places, `v` it has effects, `l` it loads, `k` it keeps the bits as they are, `a` so it does if the second operand is zero.
 * With lanes of the size `b`, `w`, `d`, `q`, `x` or `y`: `s` it fills all, `f` it clears all but the first, `e` it reads one, `p` it writes one, `j` it joins two, `h` it adds all up.
 * `u` and a digit: it is a function of the library.
 * In the text: `%S` and `%R` scratch registers, `~` the `v` of VEX, and in brackets what only VEX has.
 */
export function patternsDescribedBy(patterns: Patterns, description: Bytes, arch: Arch): u32 | null {
  const key = hash(description);
  const isSame2 = (it: [u32, u32, u32, u32]): boolean => it[0] === key && isSame(patterns.texts.room.subarray(it[1], it[2]), description);
  const first: usize = partitionPoint(patterns.known, 0, patterns.known.length, (it: [u32, u32, u32, u32]): boolean => it[0] < key);
  let found: [u32, u32, u32, u32] | null = null;
  for (let i = first; i < patterns.known.length; i++) {
    const item = patterns.known[i];
    if (item[0] !== key) break;
    if (isSame2(item)) {
      found = item;
      break;
    }
  }
  if (found !== null) return found[3];
  const x: usize | null = indexOfChar(description, ch(" "));
  if (x === null) return null;
  const letters = description.subarray(0, x);
  const rest = description.subarray(x);
  const letters2 = letters;
  let rest2: Bytes = rest;
  const how: Gc<u32[]> = [];
  let effects: u32 = 0;
  if (!(letters2.length > 0)) return null;
  const x3 = letters2[0];
  let results: usize = bitOf(!(x3 === 95 || x3 === 70));
  const all: Gc<u8[]> = [];
  for (const item of letters2) {
    all.push(item);
  }
  const letters3 = new Cursor<u8>(all);
  for (;;) {
    const letter: u8 | null = letters3.next();
    if (letter === null) break;
    switch (letter) {
      case ch("_"): {
        break;
      }
      case ch("F"):
      case ch("G"): {
        const x2: u8 | null = letters3.next();
        if (x2 === null) return null;
        const x5 = (x2 - ch("0")) * 10;
        const x4: u8 | null = letters3.next();
        if (x4 === null) return null;
        const number = x5 + (x4 - ch("0"));
        how.push(ARM64_FIRST_FPR + number);
        results += bitOf(letter === ch("F"));
        break;
      }
      case ch("c"): {
        effects = (effects | P_COMMUTES) >>> 0;
        break;
      }
      case ch("v"): {
        effects = (effects | (P_STAYS | P_READS | P_WRITES)) >>> 0;
        break;
      }
      case ch("l"): {
        effects = (effects | P_READS) >>> 0;
        break;
      }
      case ch("k"): {
        effects = (effects | P_KEEPS_BITS) >>> 0;
        break;
      }
      case ch("s"): {
        effects = (effects | MEANS_SPLAT) >>> 0;
        break;
      }
      case ch("f"): {
        effects = (effects | MEANS_FIRST) >>> 0;
        break;
      }
      case ch("e"): {
        effects = (effects | MEANS_EXTRACT) >>> 0;
        break;
      }
      case ch("p"): {
        effects = (effects | MEANS_INSERT) >>> 0;
        break;
      }
      case ch("j"): {
        effects = (effects | MEANS_JOIN) >>> 0;
        break;
      }
      case ch("h"): {
        effects = (effects | MEANS_SUM) >>> 0;
        break;
      }
      case ch("a"): {
        effects = (effects | P_IGNORES_ZERO) >>> 0;
        break;
      }
      case ch("u"): {
        const x2: u8 | null = letters3.next();
        if (x2 === null) return null;
        effects = (effects | (MEANS_FUNCTION | ((x2 - ch("0")) << SHIFT_OF_SIZE))) >>> 0;
        break;
      }
      case ch("b"):
      case ch("w"):
      case ch("d"):
      case ch("q"):
      case ch("x"):
      case ch("y"): {
        const x2: usize | null = indexOfChar(BYTES_BWDQXY, letter);
        if (x2 === null) return null;
        effects = (effects | (x2 << SHIFT_OF_SIZE)) >>> 0;
        break;
      }
      case ch("z"): {
        how.push(X64_FIRST_FPR);
        break;
      }
      default: {
        let x2: u32;
        switch (letter) {
          case ch("="):
          case ch("r"): {
            x2 = 0;
            break;
          }
          case ch("&"):
          case ch("R"): {
            x2 = H_APART;
            break;
          }
          case ch("o"): {
            x2 = H_OR_MEMORY;
            break;
          }
          case ch("O"): {
            x2 = H_OR_MEMORY | H_OR_REGISTER;
            break;
          }
          case ch("0"): {
            x2 = H_CONTINUES | H_UNLESS_VEX;
            break;
          }
          case ch("t"): {
            x2 = H_CONTINUES;
            break;
          }
          case ch("m"):
          case ch("M"): {
            x2 = H_MEMORY;
            break;
          }
          case ch("i"): {
            x2 = H_NUMBER;
            break;
          }
          case ch("n"): {
            x2 = H_NUMBER | H_OR_REGISTER;
            break;
          }
          default: {
            return null;
          }
        }
        how.push(H_ANY | x2);
      }
    }
    effects = (effects | ((bitOf(letter === ch("m")) * P_READS) | (bitOf(letter === ch("M")) * P_WRITES))) >>> 0;
  }
  const text = new Buf(rest2.length * 2);
  for (;;) {
    const x2 = rest2;
    if (!(x2.length >= 1)) break;
    const c = x2[0];
    const behind: Bytes = x2.subarray(1);
    rest2 = behind;
    let number: u8;
    let modifier: u8;
    if (c === ch("|")) {
      number = OTHERWISE;
      modifier = 0;
    } else if (c === ch("~") && arch === Arch.X64) {
      number = PREFIX_OF_VEX;
      modifier = 0;
    } else if (c === ch("[") && arch === Arch.X64) {
      number = BEGINS_VEX;
      modifier = 0;
    } else if (c === ch("]") && arch === Arch.X64) {
      number = ENDS_VEX;
      modifier = 0;
    } else {
      if (c === ch("%") && behind.length >= 1 && behind[0] === ch("%")) {
        const behind2: Bytes = behind.subarray(1);
        rest2 = behind2;
        text.push(ch("%"));
        continue;
      }
      if (c === ch("%") && behind.length >= 1 && (behind[0] === ch("S") || behind[0] === ch("R"))) {
        const scratch = behind[0];
        const behind2: Bytes = behind.subarray(1);
        rest2 = behind2;
        effects = (effects | (bitOf(scratch === ch("R")) * P_TAKES_INTEGER)) >>> 0;
        number = SCRATCH_VECTOR + bitOf(scratch === ch("R"));
        modifier = 0;
      } else if (c === ch("%") && behind.length >= 2 && (behind[1] === ch("S") || behind[1] === ch("R"))) {
        const modifier2 = behind[0];
        const scratch = behind[1];
        const behind2: Bytes = behind.subarray(2);
        rest2 = behind2;
        effects = (effects | (bitOf(scratch === ch("R")) * P_TAKES_INTEGER)) >>> 0;
        number = SCRATCH_VECTOR + bitOf(scratch === ch("R"));
        modifier = modifier2;
      } else if (c === ch("%") && behind.length >= 1 && behind[0] >= ch("0") && behind[0] <= ch("9")) {
        const digit = behind[0];
        const behind2: Bytes = behind.subarray(1);
        rest2 = behind2;
        const x4 = digit - ch("0") + (results & 255);
        if (!(x4 >= 1)) return null;
        number = x4 - 1;
        modifier = 0;
      } else if (c === ch("%") && behind.length >= 2 && behind[1] >= ch("0") && behind[1] <= ch("9")) {
        const modifier2 = behind[0];
        const digit = behind[1];
        const behind2: Bytes = behind.subarray(2);
        rest2 = behind2;
        const x4 = digit - ch("0") + (results & 255);
        if (!(x4 >= 1)) return null;
        number = x4 - 1;
        modifier = modifier2;
      } else {
        text.push(c);
        continue;
      }
    }
    if (number < SCRATCH_VECTOR && number >= how.length) return null;
    text.pushAll(HOLE, number, modifier);
  }
  const at = results;
  if (!(at <= how.length)) return null;
  const at6 = patternsAdd(patterns, text.bytes(), effects, 0n, [how.slice(0, at), how.slice(at)]);
  const start = patterns.texts.length >>> 0;
  patterns.texts.add(description);
  insert(patterns.known, first, [key, start, patterns.texts.length >>> 0, at6]);
  return at6;
}

export function encoderFill(
  encoder: Encoder,
  given: Patterns,
  pattern: u32,
  bound: Bound[],
  boundFrom: usize,
  boundTo: usize,
  manner: Manner,
  arch: Arch,
): true | null {
  const words = given.words;
  const texts = given.texts;
  let rest: Bytes = texts.room.subarray(words[pattern], words[pattern + 1]);
  const firstVector = arch === Arch.X64 ? X64_FIRST_FPR : ARM64_FIRST_FPR;
  const name = (register: u8, size: u32, modifier: u8): string | null => {
    const vector: u8 | null = register >= firstVector ? register - firstVector : null;
    return nameOfRegister(vector !== null ? VECTOR0 + vector : register, size, modifier, arch);
  };
  const from = pattern + WORDS_OF_PATTERN;
  const count = Math.min(words.length - from, boundTo - boundFrom);
  let skips: boolean = anyFrom(0, count, i => (words[from + i] & H_OR_REGISTER) !== 0 && bound[boundFrom + i].kind === B_REGISTER);
  let lacksVex: boolean = false;
  encoder.filled.length = 0;
  for (;;) {
    const at: usize | null = indexOfChar(rest, HOLE);
    if (at === null) break;
    if (!(rest.length - at >= 3)) return null;
    const x = rest.subarray(at, at + 3);
    const number = x[1];
    const modifier = x[2];
    if (!skips && !lacksVex) encoder.filled.add(rest.subarray(0, at));
    rest = rest.subarray(at + 3);
    const widest = (): u8 | null => {
      let best: u8 | null = null;
      let top: u8 | null = null;
      for (let i = boundFrom; i < boundTo; i++) {
        const item = MT_SIZE[bound[i].ty];
        if (top === null || (item < top ? -1 : bitOf(item > top)) >= 0) {
          best = item;
          top = item;
        }
      }
      return best;
    };
    let text: string;
    matched: {
      switch (number) {
        case OTHERWISE: {
          if (skips) {
            skips = false;
            continue;
          }
          return true;
        }
        case BEGINS_VEX:
        case ENDS_VEX: {
          lacksVex = number === BEGINS_VEX && !manner.hasVex;
          continue;
        }
      }
      if (skips || lacksVex) continue;
      switch (number) {
        case PREFIX_OF_VEX: {
          text = manner.hasVex ? "v" : "";
          break matched;
        }
        case SCRATCH_VECTOR: {
          const x3 = manner.scratchVector;
          const x2: u8 | null = widest();
          if (x2 === null) return null;
          const x4: string | null = name(x3, x2, modifier);
          if (x4 === null) return null;
          text = x4;
          break matched;
        }
        case SCRATCH_INTEGER: {
          const x2: string | null = name(manner.scratchInteger, 8, modifier);
          if (x2 === null) return null;
          text = x2;
          break matched;
        }
      }
      if (!(number < boundTo - boundFrom)) return null;
      const it = bound[boundFrom + number];
      const offset: i64 = it.value + 8n * i64(bitOf(modifier === ch("H")));
      if (it.kind === B_REGISTER && arch === Arch.Arm64 && modifier === ch("e")) {
        const all = "wwwwwxsdqq";
        const at6 = it.ty;
        if (!(at6 < 10)) return null;
        const x2: string | null = name(it.register, 0, all.charCodeAt(at6));
        if (x2 === null) return null;
        text = x2;
      } else if (it.kind === B_REGISTER) {
        const x2: string | null = name(it.register, MT_SIZE[it.ty], modifier);
        if (x2 === null) return null;
        text = x2;
      } else if (it.kind === B_NUMBER) {
        text = nameOfNumber(it.value, modifier, arch);
      } else if (it.kind === B_NEAR) {
        text = `${STANDS_FOR_DISTANCE}(%rip)`;
      } else if (arch === Arch.Arm64 && offset === 0n) {
        text = `[x${it.register}]`;
      } else if (arch === Arch.Arm64) {
        text = `[x${it.register}, #${offset}]`;
      } else {
        const star = modifier === ch("A") ? "*" : "";
        const x2: string | null = name(it.register, 8, 0);
        if (x2 === null) return null;
        if (it.scale === 0) {
          text = `${star}${offset}(${x2})`;
        } else {
          const scale = it.scale;
          const x3: string | null = name(it.index, 8, 0);
          if (x3 === null) return null;
          text = `${star}${offset}(${x2},${x3},${1 << (scale - 1)})`;
        }
      }
    }
    for (let i = 0; i < text.length; i++) {
      encoder.filled.push(text.charCodeAt(i));
    }
  }
  encoder.filled.add(rest);
  return true;
}

/** Appends to `bytes`. */
export function encoderAssemble(encoder: Encoder, range: [usize, usize], target: Arch): void {
  const new_ = (): Assembler => newAssembler(target, Within.Function);
  if (encoder.assembler === null) encoder.assembler = new_();
  const it = encoder.assembler!;
  let result: true | ThrownString;
  try {
    assemblerRead(it, encoder.filled.room.subarray(range[0], range[1]), (given: Bytes): Buf | null => null);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownString)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownString) && isPlain(it)) {
    encoder.bytes.add(it.sections[0].bytes.bytes());
    it.sections[0].bytes.length = 0;
    return;
  }
  let result2: Assembled | ThrownString;
  try {
    if (result instanceof ThrownString) throw result;
    result2 = assemblerFinish(it);
  } catch (e) {
    if (!(e instanceof ThrownString)) throw e;
    result2 = e;
  }
  const next = new_();
  const old = it.moved();
  it.become(next);
  it.shared = asmSharedWithTablesOf(old.shared);
  if (result2 instanceof ThrownString) throw result2;
  const assembled = result2;
  if (assembled.sections.length === 1) {
    const code = assembled.sections[0];
    if (code.relocations.length === 0 && !assembledDefinesForOthers(assembled)) {
      encoder.bytes.add(code.bytes.bytes());
      return;
    }
  }
  throw new ThrownString("it depends on what lies around it");
}

export function encoderEntryFor(encoder: Encoder, pattern: u32, bound: Bound[], boundFrom: usize, boundTo: usize, manner: Manner): usize {
  const mix = (all: u64, it: u64): u64 => rotateLeftU64(wrapU64((all ^ it) * 0x9e3779b97f4a7c15n), 29);
  let sum: u64 = u64(pattern);
  for (let i = boundFrom; i < boundTo; i++) {
    const it = bound[i];
    const small: Bytes = fourBytes(it.kind, it.ty, it.register, it.index);
    sum = mix(mix(sum, u64(load32(small, 0))), wrapU64(it.value));
  }
  const mask = encoder.table.length - 1;
  let i: usize = int(sum & u64(mask) & 0x7fffffffffffn);
  for (;;) {
    const at = (encoder.table[i] - 1) >>> 0;
    if (!(at < encoder.encoded.length)) break;
    const it = encoder.encoded[at];
    if (
      it.pattern === pattern &&
      it.manner.equals(manner) &&
      isSameList(encoder.bound.slice(it.firstBound, it.firstBound + (boundTo - boundFrom)), bound.slice(boundFrom, boundTo), (x, y) =>
        x.equals(y),
      )
    )
      break;
    i = (i + 1) & mask;
  }
  return i;
}

/** The code, and where the distance from its end to what is `B_NEAR` is to be added. */
export function encoderEncode(
  encoder: Encoder,
  patterns: Patterns,
  pattern: u32,
  bound: Bound[],
  boundFrom: usize,
  boundTo: usize,
  manner: Manner,
  target: Arch,
): [Bytes, u32] {
  if (encoder.table.length === 0 || encoder.encoded.length === MOST_REMEMBERED) {
    encoder.table.length = 0;
    resize(encoder.table, MOST_REMEMBERED * 2, 0);
    encoder.encoded.length = 0;
    encoder.bound.length = 0;
    encoder.bytes.length = 0;
  }
  const entry = encoderEntryFor(encoder, pattern, bound, boundFrom, boundTo, manner);
  if (encoder.table[entry] === 0) {
    const x: true | null = encoderFill(encoder, patterns, (pattern & ~OF_OPTIMIZER) >>> 0, bound, boundFrom, boundTo, manner, target);
    if (x === null) throw new ThrownString("an operand does not go with its modifier");
    const start = encoder.bytes.length;
    const all = encoder.filled.length;
    const isNear = anyFrom(boundFrom, boundTo, i => bound[i].kind === B_NEAR);
    const x2: usize | null = memmem(encoder.filled.bytes(), BYTES_28_25_RIP_29);
    const near: usize | null = x2 !== null && isNear ? x2 : null;
    let x3: usize | null;
    if (near !== null) {
      const f = (at: usize): usize | null => {
        const x4: usize | null = indexOfChar(encoder.filled.room.subarray(at, encoder.filled.length), ch(";"));
        if (x4 === null) return null;
        return at + 1 + x4;
      };
      x3 = f(near);
    } else {
      x3 = null;
    }
    encoderAssemble(encoder, [0, x3 ?? all], target);
    const end = encoder.bytes.length;
    encoderAssemble(encoder, [x3 ?? all, all], target);
    const distance: Bytes = bytesOf32(STANDS_FOR_DISTANCE);
    const x4: usize | null = memmem(encoder.bytes.room.subarray(start, encoder.bytes.length), distance);
    const distanceAt: usize | null = x4 !== null && isNear ? x4 : null;
    if (distanceAt !== null) {
      const behind = (encoder.bytes.length - end) >>> 0;
      encoder.bytes.room.set(bytesOf32(behind), start + distanceAt);
    }
    encoder.encoded.push(
      new Encoded(pattern, manner, encoder.bound.length, [start >>> 0, encoder.bytes.length >>> 0], (distanceAt ?? 0) >>> 0),
    );
    appendPart(encoder.bound, bound, boundFrom, boundTo);
    encoder.table[entry] = encoder.encoded.length;
  }
  const it = encoder.encoded[encoder.table[entry] - 1];
  const x = it.bytes;
  const start = x[0];
  const end = x[1];
  return [encoder.bytes.room.subarray(start, end), it.distanceAt];
}

export function nameOfNumber(value: i64, modifier: u8, arch: Arch): string {
  if (modifier === ch("n")) return String(wrapI64(0n - value));
  if (modifier === ch("u") && arch === Arch.X64) {
    return `$${Math.min(int(value & 0xffffffffn), 255)}`;
  }
  if (modifier === ch("r") && arch === Arch.X64 && (value & 8n) === 0n) return "";
  if (modifier === ch("r") && arch === Arch.X64) {
    return `{r${utf8Of("nduz".charCodeAt(int(wrapU64(value) & 3n)))}-sae},`;
  }
  if ((modifier === ch("w") || modifier === ch("x")) && arch === Arch.Arm64 && value === 0n) {
    return `${utf8Of(modifier)}zr`;
  }
  if (modifier === ch("a") || modifier === ch("c") || modifier === ch("p") || modifier === ch("P") || arch === Arch.Arm64)
    return String(value);
  return `$${value}`;
}

/** There is nothing but bytes. */
export function isPlain(assembler: Assembler): boolean {
  let x: boolean;
  done: {
    if (assembler.sections.length === 1) {
      const code = assembler.sections[0];
      if (code.gaps.length === 0 && code.literals.length === 0) {
        x = true;
        break done;
      }
    }
    x = false;
  }
  return (
    x &&
    assembler.symbols.length === 1 &&
    assembler.blanks.length === 0 &&
    assembler.late.length === 0 &&
    assembler.conditions.length === 0 &&
    assembler.collected === null &&
    asmSharedIsUntouched(assembler.shared) &&
    !(assembler.isInComment || assembler.isOver)
  );
}

export function encode(link: Link, pattern: u32, bound: Bound[], boundFrom: usize, boundTo: usize, manner: Manner): [Bytes, u32] {
  let x: [Bytes, u32];
  try {
    x = encoderEncode(link.encoder, link.patterns, pattern, bound, boundFrom, boundTo, manner, link.target);
  } catch (e) {
    if (!(e instanceof ThrownString)) throw e;
    throw new ThrownDiagnostic(diagnosticFrom(e.error));
  }
  return x;
}
