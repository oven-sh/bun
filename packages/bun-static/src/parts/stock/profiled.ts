// The code of a stock for a build that records or has a profile. Only the procedures that this changes are assembled.

import { readUnlinked } from "../../stale";
import { assembleUnlinkedSync } from "../../tools";
import { CALLEE, FIXUP } from "../assemble";
import type { Needs, Order } from "../prelude";
import { proceduresIn, Profiling } from "../profiling";
import { readStockFile, type Code, type Profiled } from "./format";

type Procedure = ReturnType<typeof readUnlinked>[number];

/** With the four words that it starts with. */
const bytesOf = ({ saves, live }: Procedure) =>
  new Uint8Array(saves.buffer).subarray(saves.byteOffset - 16, live.byteOffset + live.byteLength);

function addCallees(reached: Set<number>, procedures: Procedure[]) {
  for (const n of reached) {
    const { fixups } = procedures[n];
    for (let at = CALLEE; at < fixups.length; at += FIXUP) if (fixups[at]) reached.add(fixups[at] - 1);
  }
}

/** "pointers" are the words of the linked data that get the address of a procedure. */
export function profileStock(file: string, pointers: Set<number>, lane: number, order: Order, needs: Needs): Code {
  const { code, text }: Profiled = readStockFile(file);
  const [{ names, marks }, profiling] = [code, new Profiling(lane, needs, order.without)];
  const [procedures, fixups] = [readUnlinked(code.unlinked), code.fixups.filter(([at]) => pointers.has(at))];
  const reached = new Set([...code.entries.keys(), ...fixups.map(([, n]) => n)]);
  addCallees(reached, procedures);

  const texts = proceduresIn(Bun.zstdDecompressSync(text));
  // The longest first, so that the threads of the back end finish together.
  const changed = [...reached].filter(n => profiling.changes(marks[n]));
  changed.sort((a, b) => texts[b].length - texts[a].length);
  const assembled = assembleUnlinkedSync(new Blob(changed.map(n => profiling.rewrite(texts[n], names[n], marks[n]))));
  readUnlinked(assembled).forEach((procedure, n) => (procedures[changed[n]] = procedure));
  // The back end may no longer find that a call is never reached.
  addCallees(reached, procedures);

  const unlinked = Buffer.concat(procedures.map(bytesOf));
  return {
    ...code,
    fixups,
    order: code.order.filter(n => reached.has(n)),
    original: code.original && unlinked,
    ...profiling.reorder(unlinked, names),
  };
}
