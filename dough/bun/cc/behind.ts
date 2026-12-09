// Made by tools/from-rust/cc.sh.
import { i64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Wide } from "../rust/wide.ts";
import { DynRegisters } from "./abstract.ts";
import { Arch } from "./records.ts";
import { Tu } from "./records-7.ts";
import {
  archOf,
  isLoad,
  numberIn,
  scalar,
  tuRegistersBytesOfConstant,
  tuRegistersExt,
  tuRegistersFeaturesWith,
  tuRegistersInsn,
  tuRegistersNumber,
  tuRegistersRereadable,
  tuRegistersSameBits,
  tuRegistersTypeOf,
  tuRegistersValueOfBytes,
} from "./vector.ts";

export class TuAsRegisters extends DynRegisters {
  constructor(readonly it: Tu) {
    super();
  }

  arch(): Arch {
    return archOf(this.it);
  }

  featuresWith(a: u8): Wide {
    return tuRegistersFeaturesWith(this.it, a);
  }

  typeOf(a: u32): u8 {
    return tuRegistersTypeOf(this.it, a);
  }

  isLoad(a: u32): boolean {
    return isLoad(this.it, a);
  }

  numberIn(a: u32): i64 | null {
    return numberIn(this.it, a);
  }

  number(a: i64): u32 {
    return tuRegistersNumber(this.it, a);
  }

  scalar(a: u8, b: u32, c: u32): u32 {
    return scalar(this.it, a, b, c);
  }

  ext(a: u8, b: u32): u32 {
    return tuRegistersExt(this.it, a, b);
  }

  insn(a: u8, b: string, c: u32[]): u32 {
    return tuRegistersInsn(this.it, a, b, c);
  }

  sameBits(a: u32, b: u8): u32 {
    return tuRegistersSameBits(this.it, a, b);
  }

  valueOfBytes(a: u8, b: Bytes): u32 {
    return tuRegistersValueOfBytes(this.it, a, b);
  }

  bytesOfConstant(a: u32): Bytes | null {
    return tuRegistersBytesOfConstant(this.it, a);
  }

  rereadable(a: u32): u32 {
    return tuRegistersRereadable(this.it, a);
  }
}
