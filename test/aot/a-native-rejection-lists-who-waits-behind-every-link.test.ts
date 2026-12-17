import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
import { stat } from "node:fs/promises";
import { AsyncLocalStorage } from "node:async_hooks";
const operation = () => stat("/none/here/at/all");
const again = error => { throw error; };
const links = {
  "await": promise => promise,
  "then": promise => promise.then(value => value),
  "catch": promise => promise.catch(again),
  "then of two": promise => promise.then(value => value, again),
  "then of none": promise => promise.then(),
  "returned": promise => (async () => promise)(),
  "resolved with": promise => new Promise(resolve => resolve(promise)),
  "race": promise => Promise.race([promise]),
  "finally": promise => promise.finally(() => {}),
  "finally of none": promise => promise.finally(undefined),
  "returned to finally": promise => Promise.resolve().finally(() => promise),
  "resolved by a thenable returned to finally": promise => Promise.resolve().finally(() => ({ then(resolve) { resolve(promise); } })),
  "compiled as a stream": promise => WebAssembly.compileStreaming(promise),
  "instantiated as a stream": promise => WebAssembly.instantiateStreaming(promise, {}),
  "all": promise => Promise.all([promise]),
  "allSettled": promise => Promise.allSettled([promise]).then(results => { throw results[0].reason; }),
  "any": promise => Promise.any([promise]).catch(error => { throw error.errors[0]; }),
  // The second element is still pending when the first rejects.
  "any of two": promise => Promise.any([promise, promise.catch(again)]).catch(error => { throw error.errors[0]; }),
  "all of all": promise => Promise.all([Promise.all([promise])]),
};
async function inner() { await operation(); }
const sources = { operation, function: inner };
async function waits(source, link, isNewest) {
  const promise = source();
  if (isNewest) promise.catch(() => {});
  await link(promise);
}
async function calls(source, link, isNewest) { await waits(source, link, isNewest); }
// Compiled, a chain that is written out is one cell in place of its promises.
async function waitsOnOperation() { await operation().then(value => value).then(value => value).catch(error => { throw error; }); }
async function waitsOnFunction() { await inner().then(value => value).then(value => value).catch(error => { throw error; }); }
async function callsChain(waits) { await waits(); }
// Compiled, an async function that is called in the list of a combinator is an element without a promise.
async function waitsOnAllOfCall() { await Promise.all([inner()]); }
const names = error => typeof error.stack !== "string" ? "no stack" : error.stack.split("\\n").filter(line => line.includes("at async ")).map(line => line.trim().split(" ")[2]).join(" ") || "no frames";
const rows = [];
for (const [link, follow] of Object.entries(links))
  for (const [source, start] of Object.entries(sources))
    for (const isNewest of [false, true])
      rows.push([\`\${link} | on the \${source} | \${isNewest ? "newest of two" : "alone"}\`, () => calls(start, follow, isNewest)]);
rows.push(["written in a chain | on the operation", () => callsChain(waitsOnOperation)], ["written in a chain | on the function", () => callsChain(waitsOnFunction)]);
rows.push(["called in the list of all | on the function", () => callsChain(waitsOnAllOfCall)]);
// A store turns the tracking of async contexts on for the rest of the process, so the first pass ends before one exists.
let storage;
const passes = {
  "before a store exists": run => run(),
  "in a store": run => (storage ??= new AsyncLocalStorage()).run({}, run),
  "outside the store": run => run(),
};
for (const [pass, enter] of Object.entries(passes))
  for (const [title, run] of rows) {
    const error = await enter(run).catch(error => error);
    console.log(\`\${title} | \${pass}: \${names(error)}\`);
  }
`;

test("an error that native code rejects with lists who waits behind every link of promises", async () => {
  using dir = tempDir("aot-native-rejection-behind-every-link", { "main.mjs": program });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const command = [bunExe(), "build", "--compile", "--aot", "--format=esm", "main.mjs", "--outfile", "program"];
  expect(await run(command, directory, env)).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "main.mjs"], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  const links = ["await", "then", "catch", "then of two", "then of none", "returned", "resolved with", "race"];
  links.push("finally", "finally of none", "returned to finally", "resolved by a thenable returned to finally");
  links.push("compiled as a stream", "instantiated as a stream");
  links.push("all", "allSettled", "any", "any of two", "all of all");
  const frames = { operation: "", function: "inner " };
  const rows = links.flatMap(link =>
    Object.entries(frames).flatMap(([source, first]) =>
      ["alone", "newest of two"].map(place => [`${link} | on the ${source} | ${place}`, `${first}waits calls`]),
    ),
  );
  rows.push(["written in a chain | on the operation", "waitsOnOperation callsChain"]);
  rows.push(["written in a chain | on the function", "inner waitsOnFunction callsChain"]);
  rows.push(["called in the list of all | on the function", "inner waitsOnAllOfCall callsChain"]);
  const passes = ["before a store exists", "in a store", "outside the store"];
  const expected = passes.flatMap(pass => rows.map(([title, names]) => `${title} | ${pass}: ${names}\n`)).join("");
  expect({ plain: plain.stdout, compiled: compiled.stdout }).toEqual({ plain: expected, compiled: expected });
  expect([plain.exitCode, compiled.exitCode]).toEqual([0, 0]);
}, 120_000);
