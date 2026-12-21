// A callback's parameter is a generic function that a generic call has returned. The callback still has its own result type.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const declarations = `function once<A extends unknown[], R>(run: (...args: A) => R): (...args: A) => R {
  return (...args) => run(...args);
}
function same<T>(value: T): T {
  return value;
}
const wrapped = once(same);
`;

async function messagesOf(main: string) {
  using dir = tempDir("check-callbacks-with-wrapped-functions", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "main.ts": declarations + main,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const messages = (stdout + stderr).matchAll(/^main\.ts\((\d+),\d+\): error TS\d+: (.*)/gm);
  return { messages: [...messages].map(([, line, text]) => `${+line - 7}: ${text}`), exitCode };
}

const notNumber = (line: number, type: string) => `${line}: Type '${type}' is not assignable to type 'number'.`;
const notString = (line: number, type: string) => `${line}: Type '${type}' is not assignable to type 'string'.`;

test.concurrent.each([
  ["Promise.resolve", "const promise = Promise.resolve(wrapped);"],
  ["new Promise", "const promise = new Promise<typeof wrapped>(resolve => resolve(wrapped));"],
  ["an async function", "const promise = (async () => wrapped)();"],
])("then() of a promise for a wrapped function, from %s", async (_, promise) => {
  const main = `${promise}
export const given: number = promise.then(it => it);
export const called: number = promise.then(it => it("a"));
export const replaced: number = promise.then(() => "a");
export const later: number = promise.then(async it => it);
export const either: number = promise.then(it => it, () => "a");
export const none: number = promise.then();
export const onlyCaught: number = promise.then(undefined, () => "a");
`;
  expect(await messagesOf(main)).toEqual({
    messages: [
      notNumber(2, "Promise<<T>(value: T) => T>"),
      notNumber(3, "Promise<string>"),
      notNumber(4, "Promise<string>"),
      notNumber(5, "Promise<<T>(value: T) => T>"),
      notNumber(6, "Promise<string | (<T>(value: T) => T)>"),
      notNumber(7, "Promise<<T>(value: T) => T>"),
      notNumber(8, "Promise<string | (<T>(value: T) => T)>"),
    ],
    exitCode: 1,
  });
});

test.concurrent("a wrapped function that is wrapped again", async () => {
  const main = `const twice = once(once(same));
export const given: number = Promise.resolve(twice).then(it => it);
export const inside: number = Promise.resolve(once(() => wrapped)).then(it => it());
`;
  expect(await messagesOf(main)).toEqual({
    messages: [notNumber(2, "Promise<<T>(value: T) => T>"), notNumber(3, "Promise<<T>(value: T) => T>")],
    exitCode: 1,
  });
});

test.concurrent("callbacks that get a wrapped function have their own result type", async () => {
  const main = `const list = [wrapped];
export const replaced: string = list.map(it => 1);
export const called: string = list.map(it => it("a"));
export const listed: string = list.map(it => [it]);
export const flat: string = list.flatMap(it => [1]);
export const filtered: string = list.filter(it => it).map(it => true);
export const entries: string = Object.entries({ wrapped }).map(([name, it]) => it(name));
export const mapped: string = [...new Map([["a", wrapped]])].map(([name, it]) => name);
export const unwrapped: string = [same].map(it => 1);
`;
  expect(await messagesOf(main)).toEqual({
    messages: [
      notString(2, "number[]"),
      notString(3, "string[]"),
      notString(4, "(<T>(value: T) => T)[][]"),
      notString(5, "number[]"),
      notString(6, "boolean[]"),
      notString(7, "string[]"),
      notString(8, "string[]"),
      notString(9, "number[]"),
    ],
    exitCode: 1,
  });
});

test.concurrent("types that name themselves, and wrapped functions that return wrapped functions", async () => {
  const main = `interface Chain<T> {
  next: Chain<Chain<T>>;
  wrapped: typeof wrapped;
  then<U = T>(read?: (value: Chain<T>) => U): U;
}
declare const chain: Chain<typeof wrapped>;
export const own: string = chain.then(it => 1);
export const next: string = [chain.next].map(it => it.next.then(() => 1));
const returns = once(<T>(value: T) => once(<U>(other: U): [T, U] => [value, other]));
const deeper = once(<T>(value: T) => once(<U>(other: U) => once(<V>(last: V): [T, U, V] => [value, other, last])));
export const returned: string = [returns].map(it => it(1));
export const applied: string = [returns].map(it => it(1)("a"));
export const deep: string = Promise.resolve(deeper).then(it => it(1)("a")(true));
`;
  expect(await messagesOf(main)).toEqual({
    messages: [
      notString(7, "number"),
      notString(8, "number[]"),
      notString(11, "(<U>(other: U) => [number, U])[]"),
      notString(12, "[number, string][]"),
      notString(13, "Promise<[number, string, boolean]>"),
    ],
    exitCode: 1,
  });
});

test.concurrent("a default that names an earlier type parameter, itself or a later one", async () => {
  const main = `interface Box<T> {
  earlier<U = T, V = U>(read?: (value: T) => U, other?: (value: T) => V): [U, V];
  given<U, V = [U, T]>(value: U, other?: (value: T) => V): [V];
  constrained<U extends T, V extends T = U>(read?: (value: T) => U, other?: V): [U, V];
}
declare const box: Box<typeof wrapped>;
export const earlier: number = box.earlier();
export const read: number = box.earlier(() => 1);
export const given: number = box.given("a");
export const constrained: number = box.constrained();
`;
  expect(await messagesOf(main)).toEqual({
    messages: [
      notNumber(7, "[<T>(value: T) => T, <T>(value: T) => T]"),
      notNumber(8, "[number, number]"),
      notNumber(9, "[[string, <T>(value: T) => T]]"),
      notNumber(10, "[<T>(value: T) => T, <T>(value: T) => T]"),
    ],
    exitCode: 1,
  });
});
