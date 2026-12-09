"use dough";
// Which calls have been made since they were first woven.
import { Code } from "./index.ts";

/** By the number of the call */
export const trodden = new Uint8Array(65536);
let last: u16 = 0;

/** The number, if woven code is to tell when it gets there. Else 0. */
export function treadFor(code: Code, pc: u32): u16 {
  const all = (code.more().treads ??= new Map<u32, u16>()), known = all.get(pc);
  if (known !== undefined) return trodden[known] === 0 ? known : 0;
  if (last === 65535) return 0;
  code.hasTreads = true;
  all.set(pc, ++last);
  return last;
}

export function tread(code: Code, pc: u32): void {
  "use noinline";
  const all = code.more().treads!, known = all.get(pc);
  if (known === undefined) all.set(pc, 0);
  trodden[known ?? 0] = 1;
}

export function isUntrodden(code: Code, pc: u32): boolean {
  return code.hasTreads && trodden[code.more().treads!.get(pc) ?? 0] === 0 && code.more().treads!.has(pc);
}
