// Made by tools/from-rust/cc.sh.
import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Arch } from "./records.ts";
import { Convention } from "./records-2.ts";
import { Format } from "./records-3.ts";
import {
  BYTES_23_DEFINE_20___AARCH64___20_1_A,
  BYTES_23_DEFINE_20___LINUX___20_1_A,
  BYTES_23_DEFINE_20___X86__64___20_1_A,
} from "./literals.ts";
import { FORMAT_EXTENDED, FORMAT_QUADRUPLE } from "./tables-2.ts";

export function targetName(target: Arch): string {
  if (target === Arch.X64) return "linux-x64";
  return "linux-arm64";
}

/** What `predefined.h` goes by. */
export function targetMacros(target: Arch): [Bytes, Bytes] {
  return [
    target === Arch.X64 ? BYTES_23_DEFINE_20___X86__64___20_1_A : BYTES_23_DEFINE_20___AARCH64___20_1_A,
    BYTES_23_DEFINE_20___LINUX___20_1_A,
  ];
}

export function targetConvention(target: Arch): Convention {
  if (target === Arch.X64) return Convention.SystemV;
  return Convention.Aapcs;
}

/** None if it is `double`. */
export function targetLongDouble(target: Arch): Format | null {
  const x = targetConvention(target);
  if (x === Convention.SystemV) return FORMAT_EXTENDED;
  if (x === Convention.Aapcs) return FORMAT_QUADRUPLE;
  return null;
}

/** `char` and `wchar_t`. */
export function targetCharactersAreUnsigned(target: Arch): boolean {
  return targetConvention(target) === Convention.Aapcs;
}

/** What an invalid operation comes to. */
export function targetDefaultNanIsNegative(target: Arch): boolean {
  return target === Arch.X64;
}

/** Ahead of the names that `asm` gives to functions and objects. */
export function targetPrefixOfLabels(target: Arch): Bytes {
  return NOTHING;
}
