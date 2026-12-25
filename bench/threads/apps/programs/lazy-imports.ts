// Handlers load their modules lazily, on whichever thread needs them first.
import { counts } from "./lib/plugins/reg.ts";
import { eq, par } from "./lib/shared.ts";

const loads: (() => Promise<unknown>)[] = [
  async () => (await import("./lib/plugins/a.ts")).default(2) == 44,
  async () => (await import("./lib/plugins/tla.ts")).value == 42,
  async () => require("./lib/plugins/c.cjs").f() == "a/b",
  () => import("./lib/plugins/bad.ts").catch(e => e.message == "bad"),
  async () => !!(await import("node:http2")).connect,
  async () => !!require("node:https").globalAgent,
  async () => !!(await import("node:readline/promises")).createInterface,
  async () => !!require("node:stream").promises.pipeline,
  async () => !!(await import("node:fs")).ReadStream,
  async () => !!(await import("bun:sqlite")).Database,
  async () => !!Bun.$ && !!Bun.sql && !!process.stdout.write && !!process.versions.bun && !!navigator.userAgent,
];
await par(8, async () => {
  const me = Thread.current.id;
  for (const f of loads.toSorted(() => Math.random() - 0.5)) {
    eq(await f(), true, String(f));
    eq(Thread.current.id, me, "moved " + f);
  }
});
eq(JSON.stringify(counts), '{"a":1,"tla":1,"bad":1}');
