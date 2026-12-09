"use dough";
import { atOnce, collectFirstAfter, collectGarbage, collectYoung, heapMade, isFar } from "dough";
import type { Port } from "dough";
import { Labour } from "../crypto/labours.ts";
import { COPIED_TEXT, Op, perform } from "./errands.ts";
import type { Errand } from "./errands.ts";
import { hasGuests } from "./guests.ts";
import { COPIED } from "./rooms.ts";

/** Whether something shared is left to let go of */
function carryOut(e: Errand): boolean {
  if (e.visit !== null || (e.job !== null && e.job.what < Labour.Verify)) perform(e);
  else atOnce(() => perform(e));
  if (!e.tries && (e.op === Op.Write || e.op === Op.WriteFile) && e.bytes.length <= COPIED) e.bytes = new Uint8Array(0);
  return (e.asText && e.text.length > COPIED_TEXT) || (e.shown !== null && isFar(e.shown));
}

/** Whoever asks for one after the other should not have to wait for a collection. */
function hasNewsSoon(port: Port<Errand[], Errand[]>): boolean {
  for (const end = performance.now() + 0.1; performance.now() < end; ) if (port.hasNews) return true;
  return false;
}

/** Between two messages nothing is alive. */
const ROOM = 1 << 20, MS_APART = 5;

export default function run(parent: Own<Port<Errand[], Errand[]>>): void {
  using port = parent;
  let isShared = false, made = heapMade(), at = performance.now();
  collectFirstAfter(ROOM);
  for (let all = port.receive(); all !== null; all = port.receive()) {
    for (const e of all) isShared = carryOut(e) || isShared;
    port.send(all);
    if (heapMade() - made > ROOM && performance.now() - at > MS_APART && !hasGuests()) {
      collectYoung();
      [made, at] = [heapMade(), performance.now()];
    }
    if (!isShared || hasNewsSoon(port)) continue;
    isShared = false;
    collectGarbage();
  }
}
