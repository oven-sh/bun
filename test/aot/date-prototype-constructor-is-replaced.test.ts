// next lays a Date of its own over the built-in one while it starts, and stores it under `constructor` on the built-in prototype too, so that `new Date().constructor === Date`
// goes on holding: next/dist/server/node-environment-extensions/date.js. An executable refused that store. next caught the error, said "Failed to install `Date` class extension"
// and ran with the built-in Date, so nothing was told when a page of cacheComponents read the clock. Date.prototype.constructor is now a member that a program may replace
// where the build sees it do so, as Date.now is. Text that the build does not see is refused as before, and so is the `constructor` of every other built-in prototype.
// Each way to write it has a program of its own in parallel/date-prototype-constructor-replaced.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { slot } from "./harness/commands";
import { run } from "./harness/run";
import { test } from "./supported";

const env = { ...bunEnv, NO_COLOR: "1" };

async function plainAndCompiled(files: Record<string, string>, ...operands: string[]) {
  using dir = tempDir("aot-date-constructor", { "package.json": `{ "name": "program" }`, ...files });
  const cwd = String(dir);
  const main = Object.keys(files).find(name => name.startsWith("main."))!;
  const [plain, build] = await Promise.all([
    run([bunExe(), main, ...operands], cwd, env),
    slot(() => run([bunExe(), "build", "--compile", "--aot", main, "--outfile", "program"], cwd, env)),
  ]);
  expect({ exitCode: build.exitCode, stderr: build.exitCode ? build.stderr : "" }).toEqual({ exitCode: 0, stderr: "" });
  const compiled = await run([join(cwd, isWindows ? "program.exe" : "program"), ...operands], cwd, env);
  return { plain, compiled };
}

// The code of next 16.5.3, with a list in the place of its report of each read of the clock.
const extensionOfNext = `"use strict";
const reads = [];
exports.reads = reads;
function createNow(originalNow) {
  return {
    now: function now() {
      reads.push("Date.now()");
      return originalNow();
    },
  }["now".slice()].bind(null);
}
function createDate(originalConstructor) {
  const properties = Object.getOwnPropertyDescriptors(originalConstructor);
  properties.now.value = createNow(originalConstructor.now);
  const apply = Reflect.apply;
  const construct = Reflect.construct;
  const newConstructor = Object.defineProperties(function Date1() {
    if (new.target === undefined) {
      reads.push("Date()");
      return apply(originalConstructor, undefined, arguments);
    }
    if (arguments.length === 0) reads.push("new Date()");
    return construct(originalConstructor, arguments, new.target);
  }, properties);
  Object.defineProperty(originalConstructor.prototype, "constructor", { value: newConstructor });
  return newConstructor;
}
try {
  Date = createDate(Date);
} catch {
  console.log("Failed to install \`Date\` class extension.");
}
`;

test.concurrent("the Date that next lays over the built-in one is installed, and every date names it", async () => {
  const { plain, compiled } = await plainAndCompiled({
    "extension.cjs": extensionOfNext,
    "main.cjs": `
      const builtIn = Date;
      const early = new Date(0);
      const { reads } = require("./extension.cjs");
      const late = new Date(86400000);
      console.log(Date === builtIn, Date.name, early.constructor === Date, late.constructor === Date, late instanceof Date, late instanceof builtIn);
      console.log(typeof Date.now(), typeof Date(), new Date().getTime() > 0, new Date(5).getTime());
      console.log(new late.constructor(7).toISOString(), new early.constructor(8).getTime(), Object.getPrototypeOf(late) === builtIn.prototype);
      console.log(reads.join(", "));
      const descriptor = Object.getOwnPropertyDescriptor(builtIn.prototype, "constructor");
      console.log(descriptor.value === Date, descriptor.writable, descriptor.enumerable, descriptor.configurable);`,
  });
  const expected = {
    stdout:
      "false Date true true true true\n" +
      "number string true 5\n" +
      "1970-01-01T00:00:00.007Z 8 true\n" +
      "Date.now(), Date(), new Date()\n" +
      "true true false true\n",
    exitCode: 0,
  };
  expect({ stdout: plain.stdout, exitCode: plain.exitCode }).toEqual(expected);
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual(expected);
});

const storeAsText = "Object.defineProperty(Date.prototype, 'constructor', { value: function Clock() {} });";

// docs/compiler/compatibility.mdx: "The build has to see a replacement like `Date.now = fake` in your code. The same assignment inside an `eval` string throws."
test.concurrent.each([
  ["in a module that never names the member", "main.mjs", "", JSON.stringify(storeAsText)],
  [
    "in a module that reads the member",
    "main.mjs",
    "console.log(new Date(0).constructor === Date);",
    JSON.stringify(storeAsText),
  ],
  [
    "in a CommonJS file that is handed the text when it runs",
    "main.cjs",
    "console.log(new Date(0).constructor === Date);",
    "process.argv[2]",
  ],
])("text that the build does not see is refused, %s", async (_, main, read, text) => {
  const { plain, compiled } = await plainAndCompiled(
    {
      [main]: `
      ${read}
      (0, eval)(${text});
      console.log("stored");`,
    },
    storeAsText,
  );
  expect({ stdout: plain.stdout, exitCode: plain.exitCode }).toEqual({
    stdout: (read ? "true\n" : "") + "stored\n",
    exitCode: 0,
  });
  expect(compiled.stderr).toContain(
    "TypeError: Cannot assign to Date.prototype.constructor because built-in objects are read-only in a compiled executable, " +
      "and the build didn't see your code assign to this one. Spell out the object and the name where it does, as in Date.prototype.constructor = value",
  );
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({
    stdout: read ? "true\n" : "",
    exitCode: 1,
  });
});

// In a CommonJS file the build reads a text that is written out in the call of eval as code of the program, and warns of a store in it that a lock refuses.
// So it sees this store, as it sees `Date.parse = f` there, and the reads of compiled code find what the text stored.
test.concurrent(
  "text that is written out in a CommonJS file stores, and compiled code reads what it stored",
  async () => {
    const { plain, compiled } = await plainAndCompiled({
      "main.cjs": `
      const early = new Date(0);
      console.log(early.constructor === Date);
      (0, eval)(${JSON.stringify(storeAsText)});
      const late = new Date(1);
      console.log(early.constructor.name, late.constructor.name, typeof new late.constructor(2), late.constructor === Date);`,
    });
    const expected = { stdout: "true\nClock Clock object false\n", exitCode: 0 };
    expect({ stdout: plain.stdout, exitCode: plain.exitCode }).toEqual(expected);
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual(expected);
  },
);

test.concurrent("the constructor of every other built-in prototype stays read-only", async () => {
  const { plain, compiled } = await plainAndCompiled({
    "main.mjs": `
      function Other() {}
      const said = [];
      const writes = [
        () => { Promise.prototype.constructor = Other; },
        () => { Object.defineProperty(Array.prototype, "constructor", { value: Other }); },
        () => { Map.prototype.constructor = Other; },
      ];
      for (const write of writes) {
        try {
          write();
          said.push("stored");
        } catch (error) {
          said.push(error.message.split(" because ")[0]);
        }
      }
      console.log(said.join(", "));
      console.log(new Date(0).constructor === Date, Promise.resolve().constructor === Promise, [].constructor === Array, new Map().constructor === Map);`,
  });
  expect({ stdout: plain.stdout, exitCode: plain.exitCode }).toEqual({
    stdout: "stored, stored, stored\ntrue false false false\n",
    exitCode: 0,
  });
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({
    stdout:
      "Cannot assign to Promise.prototype.constructor, Cannot assign to Array.prototype.constructor, Cannot assign to Map.prototype.constructor\n" +
      "true true true true\n",
    exitCode: 0,
  });
});
