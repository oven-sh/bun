// Made by tools/from-rust/cc.sh.
import { bitOf, ch, int, u64, wrapU64 } from "dough";
import { endsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { memmem } from "../rust/buf.ts";
import { resize, sortPart } from "../rust/lists.ts";
import { Body } from "./records.ts";
import { Cut } from "./records-2.ts";
import { GSym } from "./records-3.ts";
import { Label, Level, Node } from "./records-4.ts";
import { PpMacro, Scope } from "./records-5.ts";
import { Stmt, Sym } from "./records-6.ts";
import { Type, Var } from "./records-7.ts";
import { x } from "./x64-2.ts";

export function uVecWithFirst(capacity: usize, first: Body): Gc<Body[]> {
  const v: Gc<Body[]> = [];
  v.push(first.copy());
  return v;
}

export function uVecWithFirstFor1(capacity: usize, first: [u32, u32, u32]): Gc<[u32, u32, u32][]> {
  const v: Gc<[u32, u32, u32][]> = [];
  v.push(first);
  return v;
}

export function uVecAdd(uVec: GSym[], v: GSym): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v.copy());
  return at;
}

export function uVecAddBody(uVec: Body[], v: Body): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v.copy());
  return at;
}

export function uVecAddCut(uVec: Cut[], v: Cut): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v.copy());
  return at;
}

export function uVecAddFor13(uVec: [u32, u32, u32][], v: [u32, u32, u32]): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v);
  return at;
}

export function uVecAddFor15(uVec: [u32, u32, u32, u32][], v: [u32, u32, u32, u32]): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v);
  return at;
}

export function uVecAddLabel(uVec: Label[], v: Label): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v.copy());
  return at;
}

export function uVecAddLevel(uVec: Level[], v: Level): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v.copy());
  return at;
}

export function uVecAddNode(uVec: Node[], v: Node): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v);
  return at;
}

export function uVecAddPpMacro(uVec: PpMacro[], v: PpMacro): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v.copy());
  return at;
}

export function uVecAddScope(uVec: Scope[], v: Scope): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v.copy());
  return at;
}

export function uVecAddStmt(uVec: Stmt[], v: Stmt): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v);
  return at;
}

export function uVecAddSym(uVec: Sym[], v: Sym): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v.copy());
  return at;
}

export function uVecAddType(uVec: Type[], v: Type): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v.copy());
  return at;
}

export function uVecAddU32(uVec: u32[], v: u32): u32 {
  "use inline";
  const at: u32 = uVec.length;
  uVec.push(v);
  return at;
}

export function uVecAddU64(uVec: u64[], v: u64): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v);
  return at;
}

export function uVecAddVar(uVec: Var[], v: Var): u32 {
  "use inline";
  const at = uVec.length;
  uVec.push(v.copy());
  return at;
}

export function uVecFill(uVec: u32[], n: usize, v: u32): void {
  uVec.length = 0;
  resize(uVec, n, v);
}

/** Not just defined, or all there is in a string. A program may have a compiler in it. */
export function isMentioned(text: Bytes, name: Bytes): boolean {
  let from: usize = 0;
  for (;;) {
    const far: usize | null = memmem(text.subarray(from), name);
    if (far === null) break;
    const at = from + far;
    from = at + name.length;
    let holds = !endsWithText(text.subarray(0, at), "define ");
    if (holds) {
      const at6 = from;
      holds = !(at6 < text.length && text[at6] === ch('"'));
    }
    if (holds) return true;
  }
  return false;
}

export function alignUp(n: u64, a: u64): u64 {
  "use inline";
  return (n + a - 1n) & wrapU64(~(a - 1n));
}

/** A stable sort of less than `1 << 24` indices by keys of 40 bits, which all callers share. */
export function sortIndices(indices: usize[], key: (a: usize) => u64): void {
  const all: Gc<u64[]> = [];
  for (const item of indices) {
    all.push(wrapU64(key(item) << 24n) | u64(item));
  }
  sortPart(all, 0, all.length, (x, y) => (x < y ? -1 : bitOf(x > y)));
  const count = Math.min(indices.length, all.length);
  for (let i = 0; i < count; i++) {
    const key2 = all[i];
    indices[i] = int(key2 & 0xffffffn);
  }
}
