import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { createContext, runInContext, runInNewContext, Script } from "node:vm";

// A `var` or a function that a script declares at its top is a variable of the context's global object, and the object that was made the context shows it: after the declaration's own store and
// after every later one. The engine stored straight into the variable's slot once the variable's watchpoint set was gone, which is at the second store, so the third never reached the object;
// without the JIT a variable has no such set, and no store did. The answers are Node's.
const program = String.raw`const vm = require("node:vm");
const texts = [
  "var made = 42",
  "var made = seed * 21",
  "var made; made = 42",
  "function made() {}",
  "var made",
  "var made = seed; made = 2",
  "var made = seed; made = 2; made = 3",
  "var made = seed; made = 2; made = 3; made = 4",
  "var made = seed; for (var i = 0; i < 5; i++) made = i",
  "var made = 0 * seed; function bump() { made++ } bump(); bump(); bump()",
  "made = 42",
  "this.made = 42",
  "let made = seed",
  "var made = seed; delete this.made",
];
for (const text of texts) {
  const sandbox = { seed: 2 };
  vm.createContext(sandbox);
  vm.runInContext(text, sandbox);
  console.log(text + ": " + (typeof sandbox.made === "function" ? "function" : String(sandbox.made)) + " | " + Object.keys(sandbox).join() + " | " + Object.getOwnPropertyNames(sandbox).join());
}
`;
const answers = `var made = 42: 42 | seed,made | seed,made
var made = seed * 21: 42 | seed,made | seed,made
var made; made = 42: 42 | seed,made | seed,made
function made() {}: function | seed,made | seed,made
var made: undefined | seed | seed
var made = seed; made = 2: 2 | seed,made | seed,made
var made = seed; made = 2; made = 3: 3 | seed,made | seed,made
var made = seed; made = 2; made = 3; made = 4: 4 | seed,made | seed,made
var made = seed; for (var i = 0; i < 5; i++) made = i: 4 | seed,made,i | seed,made,i
var made = 0 * seed; function bump() { made++ } bump(); bump(); bump(): 3 | seed,bump,made | seed,bump,made
made = 42: 42 | seed,made | seed,made
this.made = 42: 42 | seed,made | seed,made
let made = seed: undefined | seed | seed
var made = seed; delete this.made: undefined | seed | seed
`;

async function run(text: string, env: Record<string, string>) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", text],
    env: { ...bunEnv, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode, signalCode: proc.signalCode };
}

test("every store to a variable of a context shows on the sandbox object, without the JIT", async () => {
  expect(await run(program, { BUN_JSC_useJIT: "0" })).toEqual({
    stdout: answers,
    stderr: "",
    exitCode: 0,
    signalCode: null,
  });
});

test("every store to a variable of a context shows on the sandbox object, with the JIT", async () => {
  expect(await run(program, {})).toEqual({ stdout: answers, stderr: "", exitCode: 0, signalCode: null });
});

test("optimized code reads and writes the sandbox object", async () => {
  const text = String.raw`
    const sandbox = { double() { sandbox.n *= 2 } };
    require("node:vm").runInNewContext(
      "var n = 0; function step() { n++; this.m = n } for (let i = 0; i < 2000; i++) { step(); if (i === 1899) double() }",
      sandbox,
    );
    console.log(sandbox.n, sandbox.m);
  `;
  expect(await run(text, { BUN_JSC_jitPolicyScale: "0", BUN_JSC_useConcurrentJIT: "0" })).toEqual({
    stdout: "3900 3900\n",
    stderr: "",
    exitCode: 0,
    signalCode: null,
  });
});

test("a script that runs again stores its variables again", () => {
  const sandbox = createContext({});
  const script = new Script("var out = input * 2");
  expect([1, 2, 3].map(i => ((sandbox.input = i), script.runInContext(sandbox), sandbox.out))).toEqual([2, 4, 6]);
});

test.each(["var a = 1", "var a", "'use strict'; var a = 1 + 0", "function a() {}", "{ function a() {} }"])(
  "the host can replace what %j declares",
  source => {
    const sandbox = createContext({});
    runInContext(source, sandbox);
    sandbox.a = 5;
    expect(runInContext("[a, delete a].join()", sandbox)).toBe("5,false");
  },
);

test("a declaration keeps the value that the sandbox object has", () => {
  expect(runInNewContext("var config = config || 'default'; config", { config: "given" })).toBe("given");
});

test.each([
  ["a = 1; a = 2", "undefined"],
  ["this.a = 1", "undefined"],
  ["var a = 1", "number"],
])("after %j, what the host deletes is %s", (source, type) => {
  const sandbox = createContext({});
  runInContext(source, sandbox);
  delete sandbox.a;
  expect(runInContext("typeof a", sandbox)).toBe(type);
});

test("a setter on the prototype of the global runs", () => {
  const source = "let n = 0; Object.defineProperty(Object.prototype, 'a', { set() { n++ } }); a = 1; a = 2; n";
  expect(runInNewContext(source)).toBe(2);
});

test.each(["let lexical", "var lexical", "let variable", "let undefined", "function NaN() {}"])(
  "a script with %j throws and declares nothing",
  source => {
    const sandbox = createContext({});
    runInContext("let lexical; var variable", sandbox);
    expect(() => runInContext(`var other; ${source}`, sandbox)).toThrow(runInContext("Error", sandbox));
    expect(runInContext("let other = 1; other", sandbox)).toBe(1);
  },
);

test("a later var makes an assigned global undeletable, as in Node 26", () => {
  const sandbox = createContext({});
  runInContext("a = 1", sandbox);
  expect(runInContext("var a; [delete a, typeof a, 'a' in this].join()", sandbox)).toBe("false,undefined,true");
});

test.concurrent.each([
  ["process", "stdout", "object"],
  ["process", "nextTick", "function"],
  ["Bun", "sql", "function"],
])("a global that inherits from %s can shadow its lazy %s", async (host, name, type) => {
  const text = `const sandbox = { host: ${host} };
    require("node:vm").runInNewContext("Object.setPrototypeOf(this, host); this.${name} = 1", sandbox);
    console.log(typeof sandbox.${name}, typeof sandbox.host.${name});`;
  expect(await run(text, {})).toEqual({ stdout: `number ${type}\n`, stderr: "", exitCode: 0, signalCode: null });
});

test("a new global is stored only on the sandbox, whatever the global inherits from", () => {
  for (const parent of [runInContext("this", createContext({})), process, Buffer, Error.prototype]) {
    const sandbox = createContext({ parent });
    runInContext("Object.setPrototypeOf(this, parent); assigned = 1", sandbox);
    expect([sandbox.assigned, parent.assigned]).toEqual([1, undefined]);
    delete sandbox.assigned;
    expect(runInContext("typeof assigned", sandbox)).toBe("undefined");
  }
});

// The decoded code was handed to the baseline JIT whatever the options said.
test("a script made from cached data runs without the JIT", async () => {
  const text = String.raw`
    const vm = require("node:vm");
    const source = "function add(a, b) { return a + b } add(1, 2)";
    const cachedData = new vm.Script(source).createCachedData();
    const script = new vm.Script(source, { cachedData });
    console.log(script.cachedDataRejected, script.runInThisContext());
  `;
  expect(await run(text, { BUN_JSC_useJIT: "0" })).toEqual({
    stdout: "false 3\n",
    stderr: "",
    exitCode: 0,
    signalCode: null,
  });
});
