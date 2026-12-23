import vm from "node:vm";
import { bench, run } from "../runner.mjs";

var err = new Error();
bench("Error.captureStackTrace(err)", () => {
  Error.captureStackTrace(err);
});

bench("Error.prototype.stack", () => {
  new Error().stack;
});

const cases = `({
  "Error.captureStackTrace({})": () => Error.captureStackTrace({}),
  "Error.captureStackTrace(new Error())": () => Error.captureStackTrace(new Error()),
})`;
// Jest gives each node:vm context an Error.prepareStackTrace.
const withFormatter = `Error.prepareStackTrace = (error, callSites) => callSites.length; `;
for (const [where, code] of [
  [" in a node:vm context", cases],
  [" in a node:vm context with Error.prepareStackTrace", withFormatter + cases],
]) {
  // The runner takes a function of this realm only.
  for (const [name, fn] of Object.entries(vm.runInNewContext(code))) bench(name + where, () => fn());
}

await run();
