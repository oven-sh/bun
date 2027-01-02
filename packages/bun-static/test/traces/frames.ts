import assert from "node:assert";
import { readFile } from "node:fs/promises";
import { Agent, request } from "node:http";
import { getCallSites } from "node:util";
import other from "./callers.cjs";

interface TakesLines {
  count: number;
}
const count: number = process.argv.length;
function fail(): never {
  throw new Error("failed");
}
class Failure {
  constructor(f: () => unknown) {
    f();
  }
  get member() {
    return [fail()];
  }
}
function show(f: () => unknown) {
  try {
    console.log(String(f()));
  } catch (error: any) {
    console.log(error.stack);
  }
}

show(() => [fail()]);
show(() => fail());
show(() => (count as any).missing());
show(() => new Failure(fail));
show(() => new Failure(Object).member);
show(() => [[count].map(fail)]);
show(() => [[{ valueOf: fail }].map(Math.abs)]);
show(() => [new Proxy(fail, {})()]);
show(() => [JSON.parse(`{${count}`)]);
show(() => [Buffer.alloc(-count)]);

// Other files, and names that the bundler changes
show(() => [other.fail(count, {})]);
show(() => [other.fail(count)]);
show(() => new other.Failure().stack);
show(() => [other.fail.name, other.Failure.name, fail.name, Failure.name].join(" "));
show(() => `${other.fail} ${fail}`.match(/\b(fail|count|show)\w*/g));
show(() => other.whileLoading.join("\n"));
show(() => void new Failure(() => void console.log(other.callers().join("\n"))));
show(() => getCallSites(2).map(site => `${site.functionName} ${site.lineNumber}`));

// The property
show(() => Object.hasOwn(new Error(), "stack"));
show(() => {
  const error = new Error();
  delete error.stack;
  return error.stack;
});
show(() => {
  Error.stackTraceLimit = count - 1;
  const { stack } = new Error("short");
  Error.stackTraceLimit = 10;
  return stack;
});

// Async frames
async function inner() {
  await count;
  fail();
}
async function outer() {
  await inner();
}
async function showLater(f: () => Promise<unknown>) {
  try {
    await f();
  } catch (error: any) {
    console.log(error.stack.replace(/\n.*processTicks.*/, ""));
  }
}
await showLater(outer);
await showLater(async function all() {
  await Promise.all([outer()]);
});
await showLater(async function allSettled() {
  throw ((await Promise.allSettled([outer()]))[0] as PromiseRejectedResult).reason;
});
await showLater(async function native() {
  await readFile(`missing${count}`);
});

// Errors of the engine
const first = (f: () => unknown) => {
  try {
    f();
  } catch (error: any) {
    error.message = `changed ${error.message}`;
    console.log(error.stack.replace(/\n.*processTicks.*/, ""));
  }
};
first(() => [new Intl.Locale(`${count}`)]);
first(() => [assert.strictEqual(count, 0)]);

// Frames of the engine
const agent = Object.assign(new Agent(), {
  addRequest: () => void console.log(new Error().stack!.match(/ClientRequest|node:http\b|frames\.ts:\d+/g)!.join()),
});
request({ host: "127.0.0.1", port: 1, agent });
