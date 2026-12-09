// Made by tools/from-rust/cc.sh.
import { u64 } from "dough";
import { kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { AsmValue } from "./records.ts";
import type { Arrangement } from "./records.ts";
import { Diagnostic, Encoding, Entries, File } from "./records-2.ts";
import { FormsX64Form } from "./records-3.ts";
import { Memory } from "./records-4.ts";
import { Register } from "./records-5.ts";
import type { Unreadable } from "./records-7.ts";

export class Vectors implements Value {
  constructor(
    readonly first: u32,
    public count: u32,
    readonly isList: boolean,
    public arrangement: Arrangement,
    public index: u32 | null,
  ) {}

  copy(): Vectors {
    return new Vectors(this.first, this.count, this.isList, this.arrangement, this.index);
  }
}

/** Of a symbol in ELF. */
export const enum Version {
  Default,
  Other,
}

export const enum Within {
  File,
  /** Of C, outside of functions. */
  Unit,
  Function,
}

/**
 * An operand is a letter for its place and one for its size.
 *
 * In `reg` of ModRM: `G` general, `V` vector, `P` MMX, `Kr` mask, `Tr` tile, `sg`, `cr`, `dr`.
 * In `r/m`: `E` general, `W` vector, `Q` MMX or `K` mask register, or memory. `R`, `U`, `N`, `Km`, `Tm` no memory.
 * `M` memory, `F` memory or 32 bits, `D` memory with a vector for an index, and the size of an element.
 * In `vvvv`: `B` general, `H` vector, `Kv`, `Tv`. In the opcode: `Z` general, `Xi` x87. In the immediate: `L` vector.
 * `A` accumulator, `I` immediate, `J` target, `O` address of 64 bits, `**` those that go without saying.
 *
 * Bytes: `1`, `2`, `4`, `8`, `t` 10, `X` 16, `Y` 32, `Z` 64, `0` any. Of a vector: `x` all, `h` half, `q` a quarter, `o` an eighth, `d` as of `movddup`.
 * The operand size: `s` from 1 to 8, which sets the lowest bit of the opcode, `v` from 2, `y` from 4, `u` 8 or else 2. `d` 4, even if 8 is named.
 *
 * Behind an entry: `m` MMX, `s` SSE, `v` VEX, `x` XOP, `e` EVEX, in capitals with W. The size of an element that scales the displacement, or `h` for 2 that does not.
 */
export class X64Form {
  constructor(
    public operands: [Bytes, Bytes, Bytes, Bytes, Bytes],
    public count: u8,
    public sizes: u8,
    public encoding: Encoding,
    readonly prefixes: Bytes,
    public isWide: boolean,
    public map: u8,
    public opcode: u8,
    public digit: u8,
    public tail: u8 | null,
    public length: u8 | null,
    public element: u8,
    public scale: u8,
  ) {}

  copy(): X64Form {
    return new X64Form(
      [kept(this.operands[0]), kept(this.operands[1]), kept(this.operands[2]), kept(this.operands[3]), kept(this.operands[4])],
      this.count,
      this.sizes,
      this.encoding,
      kept(this.prefixes),
      this.isWide,
      this.map,
      this.opcode,
      this.digit,
      this.tail,
      this.length,
      this.element,
      this.scale,
    );
  }
}

/** What stays from one function to the next. */
export class X64Generator {
  constructor(
    public labels: Gc<u32[]>,
    public order: Gc<u64[]>,
    public tables: Gc<[u32, u32, u32, u32, u32][]>,
    public addresses: Gc<[u32, u32][]>,
    public cold: Gc<[u32, u32][]>,
    public exit: u32,
    public masks: u32,
  ) {}
}

export class X64Instruction {
  constructor(
    readonly operands: Gc<X64Operand[]>,
    public mask: u8,
    public zeroes: boolean,
    public rounding: u8 | null,
    public askedFor: Encoding | null,
    public hasLongVex: boolean,
    public hasLongDisplacement: boolean,
    /** By a suffix of the name. */
    public size: u8,
    public length: u8 | null,
  ) {}
}

export const enum X64OperandKind {
  Register,
  Memory,
  Immediate,
}
export type X64Operand =
  | { readonly kind: X64OperandKind.Register; readonly value: Register }
  | { readonly kind: X64OperandKind.Memory; readonly value: Memory }
  | { readonly kind: X64OperandKind.Immediate; readonly value: AsmValue };

export class X64Shape {
  constructor(
    readonly prefix: Bytes,
    /** Without the prefix and the mask. */
    readonly name: Bytes,
    /** The part of the name that tells the type. */
    readonly token: Bytes,
    readonly width: u32,
    readonly kind: u8,
    readonly size: u32,
    readonly isUnsigned: boolean,
    public lanes: u32,
    public result: string,
    readonly hasVex: boolean,
  ) {}
}

export class X64State {
  constructor(
    public isIntel: boolean,
    public forms: FormsX64Form,
    public entries: Entries | null,
  ) {}
}

export class ThrownBuf {
  constructor(readonly error: Buf) {}
}

export class ThrownDiagnostic {
  constructor(readonly error: Diagnostic) {}
}

export class ThrownString {
  constructor(readonly error: string) {}
}

export class ThrownU64 {
  constructor(readonly error: u64) {}
}

export class ThrownUnreadable {
  constructor(readonly error: Unreadable) {}
}
