import { afterAll, beforeAll, describe, expect, test } from "bun:test";
// @ts-expect-error no types
import cls, { createNamespace, destroyNamespace, getNamespace } from "cls-hooked";
import { EventEmitter } from "node:events";
import fs from "node:fs";

const ns = createNamespace("test");

test.each<[string, (fn: () => void) => unknown]>([
  ["setTimeout", setTimeout],
  ["setImmediate", setImmediate],
  ["process.nextTick", process.nextTick],
  ["fs.stat", fn => fs.stat(".", fn)],
  ["await", async fn => (await fs.promises.stat("."), fn())],
])("%s keeps the context", async (_, schedule) => {
  const read = (value: number) =>
    new Promise(resolve => ns.run(() => (ns.set("key", value), schedule(() => resolve(ns.get("key"))))));
  expect(await Promise.all([read(1), read(2)])).toEqual([1, 2]);
  expect(ns.active).toBeNull();
});

test("a nested context inherits", async () => {
  const seen = await ns.runPromise(async () => {
    ns.set("key", 1);
    await null;
    const inner = ns.runAndReturn(async () => [ns.get("key"), ns.set("key", 2), await null, ns.get("key")]);
    return [ns.get("key"), await inner, ns.get("key")];
  });
  expect(seen).toEqual([1, [1, 2, null, 2], 1]);
  expect(ns.active).toBeNull();
});

test("an exception carries its context", async () => {
  const error = new Error("thrown");
  const boom = (value: number) => {
    ns.set("key", value);
    throw error;
  };
  expect(() => ns.run(() => boom(1))).toThrow(error);
  expect([ns.fromException(error).key, ns.active]).toEqual([1, null]);
  expect(await ns.runPromise(async () => boom(2)).catch((e: any) => e[cls.ERROR_SYMBOL].key)).toBe(2);
});

test("bind()", () => {
  const read = function (this: string, argument: string) {
    return this + argument + ns.get("key");
  };
  expect(ns.runAndReturn(() => (ns.set("key", 1), ns.bind(read))).call("a", "b")).toBe("ab1");
  expect(ns.bind(read, { key: 2 }).call("a", "b")).toBe("ab2");
  expect(ns.bind(() => ns.set("key", 3))()).toBe(3);
});

test("exit() in any order", () => {
  const [a, b] = [ns.createContext(), ns.createContext()];
  ns.enter(a);
  ns.enter(b);
  ns.exit(a);
  expect(ns.active).toBe(b);
  ns.exit(b);
  expect(ns.active).toBeNull();
});

describe("enter() and exit() in different callbacks", () => {
  const context = ns.createContext();
  beforeAll(() => ns.enter(context));
  afterAll(() => ns.exit(context));
  test("between them", () => expect(ns.active).toBe(context));
});
test("after them", () => expect(ns.active).toBeNull());

test("bindEmitter()", () => {
  const other = createNamespace("other");
  const emitter = new EventEmitter();
  const seen: string[] = [];
  const listener = (name: string) => () => seen.push(name + ns.get("key") + other.get("key"));
  const first = listener("on");
  ns.bindEmitter(emitter);
  other.bindEmitter(emitter);
  ns.run(() => other.run(() => (ns.set("key", 1), other.set("key", 2), emitter.on("x", first))));
  ns.run(() => (ns.set("key", 3), emitter.once("x", listener("once"))));
  emitter.emit("x");
  emitter.emit("x");
  emitter.removeListener("x", first);
  expect(emitter.emit("x")).toBe(false);
  expect(seen).toEqual(["on12", "once3undefined", "on12"]);
});

test("active can be assigned", () => {
  expect(ns.runAndReturn(() => ((ns.active = { key: 1 }), ns.get("key")))).toBe(1);
  expect(ns.active).toBeNull();
});

test("behind another object", () => {
  for (const it of [new Proxy(ns, {}), Object.create(ns)]) expect(it.runAndReturn(() => it.set("key", 1))).toBe(1);
});

test("misuse", () => {
  expect(() => ns.set("key", 1)).toThrow("No context available");
  expect(() => ns.enter()).toThrow("context must be provided for entering");
  expect(() => ns.exit({})).toThrow("context not currently entered");
  expect(() => ns.runPromise(() => 1)).toThrow("fn must return a promise.");
  expect(() => ns.bindEmitter({})).toThrow("can only bind real EEs");
  expect(() => createNamespace()).toThrow("namespace must be given a name.");
  expect(() => destroyNamespace("missing")).toThrow("can't delete nonexistent namespace");
});

test("the list of namespaces", () => {
  expect(getNamespace("test")).toBe(ns);
  expect((process as any).namespaces.test).toBe(ns);
  destroyNamespace("test");
  expect(getNamespace("test")).toBeNull();
  cls.reset();
  expect(getNamespace("test")).toBeUndefined();
});
