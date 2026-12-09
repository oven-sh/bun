// Made by tools/from-rust/cc.sh.
import type { i64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import type { Wide } from "../rust/wide.ts";
import type { Arch } from "./records.ts";

export abstract class DynRegisters {
  abstract arch(): Arch;
  abstract featuresWith(a: u8): Wide;
  abstract typeOf(a: u32): u8;
  abstract isLoad(a: u32): boolean;
  abstract numberIn(a: u32): i64 | null;
  abstract number(a: i64): u32;
  abstract scalar(a: u8, b: u32, c: u32): u32;
  abstract ext(a: u8, b: u32): u32;
  abstract insn(a: u8, b: string, c: u32[]): u32;
  abstract sameBits(a: u32, b: u8): u32;
  abstract valueOfBytes(a: u8, b: Bytes): u32;
  abstract bytesOfConstant(a: u32): Bytes | null;
  abstract rereadable(a: u32): u32;
}
