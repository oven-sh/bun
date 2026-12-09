"use on demand";
import { upper } from "../../rust/bytes.ts";

export function u8AsU32(self: u8): u32 {
  return self;
}

export function u8ISU16(): boolean {
  return IS_U16;
}

const IS_U16: boolean = false;

export function eqAscii(self: u8, c: u8): boolean {
  return self === c;
}

export function toAsciiUpper(self: u8): u8 {
  return upper(self);
}
