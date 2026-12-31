// Under --aot-harden=proof-checks a type that the build finds for a value is checked where the value comes, whether or not code rests on it.
// The steps of an async iterator were once taken to be awaited. Nothing but `typeof` showed it, and no check was heard.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { built, spawned } from "./harness/commands";
import { describe, test } from "./supported";

const programs: Record<string, [program: string, stdout: string]> = {
  "steps.mjs": [
    `
const iterable = value => ({ [Symbol.asyncIterator]: () => ({ next: () => ({ value, done: false }) }) });
for await (const step of iterable(Promise.resolve("text"))) { console.log(typeof step, step === undefined); break; }
for await (const step of iterable(1)) { console.log(typeof step); break; }
for await (const step of [Promise.resolve("text"), 2]) console.log(typeof step);
for (const step of { *[Symbol.iterator]() { yield "a"; yield 1; } }) console.log(typeof step);
async function* generator() { try { yield 1; } catch (error) { yield error; } }
const thrown = generator();
console.log(typeof (await thrown.next()).value, typeof (await thrown.throw("text")).value, (await thrown.return()).value);
`,
    "object false\nnumber\nstring\nnumber\nstring\nnumber\nnumber string undefined\n",
  ],
  "reads.mjs": [
    `
class Node { next = null; name; constructor(name) { this.name = name; } call(f) { return f(this.name); } }
const nodes = [new Node("a"), new Node(1), , new Node()];
const [first, second, third, { name } = {}, ...rest] = nodes;
const keys = ["next", "name"];
console.log(typeof first.name, typeof second.name, typeof third, typeof name, rest.length);
for (const key of keys) console.log(typeof first[key], typeof nodes[3][key], typeof first[key + "!"]);
console.log(typeof first.call(x => x), typeof second.call(x => x + "!"), typeof first.missing, typeof nodes[9]);
delete first.name;
function sum(list) { let total = 0; for (let i = 0; i < list.length; i++) total += list[i]; return total; }
const holes = [1.5, 2.5];
holes[3] = 4;
console.log(sum([1.5, 2, 0.25]), sum(["a", 1.5, { toString: () => "o" }]), sum(holes));
console.log(typeof first.name, typeof JSON.parse("[1]")[0], typeof new Map([["a", 1]]).get("b"), typeof await second.call(async x => x));
`,
    "string number undefined undefined 0\nobject object undefined\nstring undefined undefined\nstring string undefined undefined\n3.75 0a1.5o NaN\nundefined number undefined number\n",
  ],
};

describe("compile/aot/proof-checks-hear-a-wrong-type", () => {
  for (const [name, [program, stdout]] of Object.entries(programs)) {
    test(name, async () => {
      using dir = tempDir("aot-proof-checks-hear-a-wrong-type", { [name]: program });
      const cwd = String(dir);
      const flags = ["--compile", "--aot", "--aot-harden=proof-checks"];
      built(await spawned([bunExe(), "build", ...flags, name, "--outfile", join(cwd, "main")], cwd, bunEnv));
      const compiled = await spawned([join(cwd, "main")], cwd, bunEnv);
      expect({ stdout: compiled.stdout, stderr: compiled.stderr, exitCode: compiled.exitCode }).toEqual({
        stdout,
        stderr: "",
        exitCode: 0,
      });
    });
  }
});
