"use dough";
import { alsoShared, atomicAdd, atomicExchange, atomicLoad, collectGarbage, inOneGo, int, u64 } from "dough";
import type { Port } from "dough";
import { keepOff } from "../../bun/net/processors.ts";
import { Body, decode, Invalid, Module, Shelf, translate, Validator } from "./middle.ts";

/** `board` has the next part to be checked, the next one to be translated, and what has been found in each. */
export type Job = { bytes: Uint8Array; board: Uint8Array; shelf: Uint8Array; size: number };

export const enum Found {
  Try = 1,
  TryTable = 2,
  Fault = 4,
  /** It has been looked at. */
  End = 8,
}

/** Of so many bytes */
export function countParts(m: Module, size: int): int {
  return m.bodies.length === 0 ? 0 : Math.trunc((m.bodies[m.bodies.length - 1].start - m.bodies[0].start) / size) + 1;
}

function inPart(m: Module, part: int, size: int, visit: (body: Body) => void): void {
  const all = m.bodies, from = all[0].start + part * size;
  let [at, high] = [0, all.length];
  while (at < high) {
    const middle = (at + high) >> 1;
    if (all[middle].start < from) at = middle + 1;
    else high = middle;
  }
  for (; at < all.length && all[at].start < from + size; at++) visit(all[at]);
}

const nextPart = (board: Uint8Array, counter: int): int => int(atomicAdd(board, counter, 2, 1n));

export function check(m: Module, part: int, size: int): int {
  const v = new Validator(m, 0, 0);
  try {
    inPart(m, part, size, body => v.validate(body));
  } catch (e) {
    if (e instanceof Invalid) return Found.End | Found.Fault;
    throw e;
  }
  return Found.End | (v.usesTry ? Found.Try : 0) | (v.usesTryTable ? Found.TryTable : 0);
}

export function checkWhatIsLeft(m: Module, board: Uint8Array, size: int): void {
  const parts = countParts(m, size);
  for (let part = nextPart(board, 0); part < parts; part = nextPart(board, 0)) atomicExchange(board, 8 + part, 0, u64(check(m, part, size)));
}

export default function run(parent: Own<Port<Job, Job>>): void {
  using port = parent;
  const job = port.receive();
  if (job === null) return;
  keepOff();
  try {
    const m = decode(alsoShared(job.bytes), true), size = job.size | 0, parts = countParts(m, size);
    checkWhatIsLeft(m, job.board, size);
    if (job.shelf.length === 0) return;
    collectGarbage();
    const shelf = new Shelf(alsoShared(job.shelf), m);
    for (let part = nextPart(job.board, 4); part < parts; part = nextPart(job.board, 4)) {
      keepOff();
      const isValid = (int(atomicLoad(job.board, 8 + part, 0)) & (Found.End | Found.Fault)) === Found.End;
      if (isValid) inPart(m, part, size, body => shelf.put(body, () => inOneGo(1 << 26, () => translate(m, body))));
    }
  } catch {}
}
