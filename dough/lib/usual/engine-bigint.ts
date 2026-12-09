// What stands for engine/index.ts
export const enum Arith {
  Add,
  Sub,
  Mul,
  Div,
  Mod,
  Pow,
  Shl,
  Shr,
  UShr,
  And,
  Or,
  Xor,
}

export function unrolls() {
  return !$isUntyped() || $mentions("%long numbers");
}

export * from "./engine-errors.ts";
export * from "../../engine/bigint.ts";
export * from "../../engine/bigint-text.ts";
