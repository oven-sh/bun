"use on demand";
import { u64OfFloat } from "../../../../rust/integers.ts";
import { callInternal, numberOf } from "../../../../rust/script.ts";
import { letters, u64 } from "dough";
import { memoryThatIs } from "../../core.ts";

export function freemem(): u64 {
  "use inline";
  return u64(memoryThatIs(letters("MemAvailable:")));
}

export function totalmem(): u64 {
  "use inline";
  return u64OfFloat(numberOf(callInternal("totalmem", [])));
}
