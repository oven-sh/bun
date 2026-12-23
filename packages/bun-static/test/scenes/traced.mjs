// Tracing replaces the engine's functions for timers.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTracing } from "node:trace_events";

if (process.argv[2]) new Function("/* bun:jsc */")();
const directory = mkdtempSync(join(tmpdir(), "traced-"));
process.chdir(directory);
const untraced = setTimeout(() => console.log("not cleared"));
createTracing({ categories: ["node.async_hooks"] }).enable();
new Function("/* bun:jsc */")(setTimeout, clearTimeout);
clearTimeout(untraced);
clearTimeout(setTimeout(() => console.log("not cleared")));
setTimeout(() => {
  const interval = setInterval(() => clearInterval(interval));
});
process.on("exit", () => {
  const { traceEvents } = JSON.parse(readFileSync("node_trace.1.log", "utf8"));
  for (const { name, ph, id } of traceEvents) if (name === "Timeout") console.log(ph, id);
  rmSync(directory, { recursive: true });
});
