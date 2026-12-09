"use dough";
import { atomicAdd, atomicLoad, int, Latin1 } from "dough";
import type { Port } from "dough";
import { keepOff } from "../bun/net/processors.ts";
import { skimPart } from "../compiler/guesses.ts";
import type { Part } from "../compiler/guesses.ts";
import { Text, Units } from "../compiler/text.ts";

/** `board` has how many parts have been taken, from the end, and the one that the parser has got to. */
export type Job = { flat: string; length: number; above: Uint16Array; board: Uint8Array; syntax: number; top: number; size: number };

export default function run(parent: Own<Port<Part, Job>>): void {
  using port = parent;
  const job = port.receive();
  if (job === null) return;
  const units = new Units(Latin1.from(job.flat), job.length | 0, [...job.above]);
  const size = job.size | 0, last = Math.trunc((units.length - 1) / size);
  for (;;) {
    keepOff();
    const number = last - int(atomicAdd(job.board, 0, 2, 1n));
    if (number <= int(atomicLoad(job.board, 4, 2)) + 1) return;
    const text = new Text(units, job.syntax & 0xffff);
    port.send(skimPart(text, number, number * size, Math.min((number + 1) * size, units.length), job.top | 0));
  }
}
