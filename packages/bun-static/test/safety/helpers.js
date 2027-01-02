// A built-in function that the host has cut off leads a context nowhere. test/surface.ts looks at all of them.
import assert from "node:assert";
import events from "node:events";
import { statSync } from "node:fs";
import { Readable } from "node:stream";
import vm from "node:vm";
const getter = Object.getOwnPropertyDescriptor(Response.prototype, "ok").get;
for (const f of [
  structuredClone,
  queueMicrotask,
  Buffer.from,
  Bun.sleep,
  events.setMaxListeners,
  assert.rejects,
  getter,
  statSync("/").isFile,
  Readable.from,
]) {
  const context = vm.createContext({ __proto__: null, f: Object.setPrototypeOf(f, null) });
  console.log(vm.runInContext("typeof (f.prototype?.toString ?? f.constructor)?.constructor", context));
}
