// Date.prototype.getTime and Date.prototype.valueOf are one function of the engine under two names, and so are the others here. A program that uses one name alone keeps the function.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { canTrim } from "../bundler/compile-trim-features";
import { removedAtTheEnd, run } from "./harness/run";
import { alwaysSkipped, test as supported } from "./supported";

const test = canTrim ? supported : alwaysSkipped(supported.skip);

const emitter = `import { EventEmitter } from "node:events";\nconst emitter = new EventEmitter().on("a", () => {});\n`;

test.concurrent.each([
  ["Date.prototype.getTime", `console.log(new Date(5).getTime());`, "5"],
  [
    "Date.prototype.getTime.call()",
    `const { getTime } = Date.prototype;\nconsole.log(getTime.call(new Date(5)));`,
    "5",
  ],
  ["Date.prototype.valueOf", `console.log(new Date(5).valueOf());`, "5"],
  [
    "Date.prototype.valueOf.call()",
    `const { valueOf } = Date.prototype;\nconsole.log(valueOf.call(new Date(5)));`,
    "5",
  ],
  ["a date as a number", `const date = process.argv[2] ? [1] : new Date(5);\nconsole.log(+date);`, "5"],
  ["String.prototype.toString", `console.log(new String(process.argv[2] ?? "x").toString());`, "x"],
  ["String.prototype.toString.call()", `const { toString } = String.prototype;\nconsole.log(toString.call("x"));`, "x"],
  ["String.prototype.valueOf", `console.log(new String(process.argv[2] ?? "x").valueOf());`, "x"],
  ["String.prototype.valueOf.call()", `const { valueOf } = String.prototype;\nconsole.log(valueOf.call("x"));`, "x"],
  ["a String object in a template", "const text = Object(process.argv[2] ?? 'x');\nconsole.log(`${text}y`);", "xy"],
  ["EventEmitter.prototype.listeners", `${emitter}console.log(emitter.listeners("a").length);`, "1"],
  ["EventEmitter.prototype.rawListeners", `${emitter}console.log(emitter.rawListeners("a").length);`, "1"],
  ["process._getActiveHandles", `console.log(process._getActiveHandles().length);`, "0"],
  ["process._getActiveRequests", `console.log(process._getActiveRequests().length);`, "0"],
  ["process.getActiveResourcesInfo", `console.log(process.getActiveResourcesInfo().length);`, "0"],
  ["Buffer.prototype.slice", `console.log(Buffer.from("abc").slice(1).length);`, "2"],
  ["Buffer.prototype.subarray", `console.log(Buffer.from("abc").subarray(1).length);`, "2"],
  ["Buffer.prototype.ucs2Slice", `console.log(Buffer.from("a\\0b\\0").ucs2Slice(0, 4));`, "ab"],
  ["Buffer.prototype.utf16leSlice", `console.log(Buffer.from("a\\0b\\0").utf16leSlice(0, 4));`, "ab"],
  ["Buffer.prototype.ucs2Write", `console.log(Buffer.alloc(8).ucs2Write("ab", 0, 4));`, "4"],
  ["Buffer.prototype.utf16leWrite", `console.log(Buffer.alloc(8).utf16leWrite("ab", 0, 4));`, "4"],
])("%s", async (_, program, expected) => {
  using dir = tempDir("aot-trim-shared-function", { "a.mjs": program });
  const executable = join(String(dir), "a-executable");
  await using _executable = removedAtTheEnd(executable);
  const build = ["build", "--compile", "--aot", "--trim", "./a.mjs", "--outfile", executable];
  const built = await run([bunExe(), ...build], String(dir), bunEnv);
  expect(built.exitCode, built.stderr).toBe(0);
  const ran = await run([executable], String(dir), bunEnv);
  expect({ ...ran, stdout: ran.stdout.trim() }).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
});
