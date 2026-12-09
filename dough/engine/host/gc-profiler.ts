"use dough";
// v8.GCProfiler. It learns of the collections that scripts ask for.
import { int } from "dough";
import * as E from "../index.ts";
import { JSObject, P } from "../index.ts";
import type { JS } from "../index.ts";
import { elapsed } from "./clocks.ts";
import { withGlobal } from "./renewal.ts";
import { expose } from "./system.ts";
import { bytesInBuffers, bytesInUse, bytesLeft } from "./usage.ts";

const sessions = new Map<JS, JS[]>();
let last = 0;
withGlobal(() => sessions.clear());

export function profiled(collect: () => void): void {
  if (sessions.size === 0) return collect();
  const used = bytesInUse();
  const since = elapsed();
  collect();
  const event = E.objectWith("isFullCollection", true);
  event.append("cost", int(elapsed() - since) / 1000, P.All);
  event.append("usedBefore", used, P.All);
  event.append("usedAfter", bytesLeft(), P.All);
  for (const name of ["capacityBefore", "capacityAfter"] as Atom[]) event.append(name, Math.max(used, bytesLeft()), P.All);
  for (const name of ["externalBefore", "externalAfter"] as Atom[]) event.append(name, bytesInBuffers(), P.All);
  for (const events of sessions.values()) events.push(event);
}

export function exposeGCProfiler(binding: JSObject): void {
  expose(binding, "startGCProfiler", 0, () => (sessions.set(++last, []), last));
  expose(binding, "discardGCProfiler", 1, (self, args) => void sessions.delete(args.at(0)));
  expose(binding, "stopGCProfiler", 1, (self, args) => {
    const events = sessions.get(args.at(0));
    sessions.delete(args.at(0));
    return events === undefined ? undefined : E.arrayOf(events);
  });
}
