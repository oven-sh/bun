"use on demand";
"use among threads";
import type { Sym } from "./program.ts";

export class ThrownU32AndMemberId implements Value {
  constructor(readonly error: [u32, u32]) {}
}

export class ThrownU32AndOptionSym implements Value {
  constructor(readonly error: [u32, Sym | null]) {}
}
