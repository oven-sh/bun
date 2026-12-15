import { aroundAll, aroundEach, describe, expect, test, vi } from "vitest";

/** A promise that another thread settles, once the caller has added its reactions. */
function elsewhere(value, settle = "resolve") {
  const resolvers = Promise.withResolvers();
  setImmediate(() => new Thread(resolvers[settle], value));
  return resolvers.promise;
}

expect.extend({ toPassElsewhere: () => elsewhere({ pass: true }) });

describe.each(
  Object.entries({
    resolves: () => expect(elsewhere(1)).resolves.toBe(1),
    rejects: () => expect(elsewhere(1, "reject")).rejects.toBe(1),
    "a mismatch": () => expect(expect(elsewhere(1)).resolves.toBe(2)).rejects.toThrow("Expected: 2"),
    resolvesTo: () => expect([elsewhere(1)]).toEqual([expect.resolvesTo.closeTo(1)]),
    "a custom matcher": () => expect(1).toPassElsewhere(),
    poll: () => expect.poll(() => elsewhere(1), { timeout: 4000 }).toBe(1),
    waitFor: () => vi.waitFor(() => elsewhere(1), 4000),
  }),
)("%s", (_, check) => {
  test("on the main thread", async () => void (await check()));
  test("on a thread", () => new Thread(async () => void (await check())).asyncJoin());
});

test("a thread that deletes process.env.TZ restores the zone of the run", () => {
  const offset = new Date(0).getTimezoneOffset();
  process.env.TZ = "Pacific/Marquesas";
  new Thread(() => delete process.env.TZ).join();
  expect(new Date(0).getTimezoneOffset()).toBe(offset);
});

test("Atomics exchange nothing through import.meta.env, which does not lock process.env", () => {
  process.env.VIEWED = "a";
  expect(() => Atomics.exchange(import.meta.env, "VIEWED", "b")).toThrow(TypeError);
  expect(() => Atomics.compareExchange(import.meta.env, "VIEWED", "a", "b")).toThrow(TypeError);
  expect(Atomics.load(import.meta.env, "VIEWED")).toBe("a");
  Atomics.store(import.meta.env, "VIEWED", "c");
  expect(process.env.VIEWED).toBe("c");
});

test("nor through the namespace of a mocked module", async () => {
  const exports = { count: 0 };
  vi.doMock("counter", () => exports);
  const namespace = await import("counter");
  expect(() => Atomics.add(namespace, "count", 1)).toThrow(TypeError);
  Atomics.store(namespace, "count", 2);
  expect([Atomics.load(namespace, "count"), exports.count]).toEqual([2, 2]);
});

const events = [];

describe("hooks and fixtures", () => {
  const around = name => async run => {
    await elsewhere();
    await run(name);
    await elsewhere();
    events.push(name);
  };
  aroundAll(around("all"));
  aroundEach(around("each"));
  test.extend({ value: ({}, use) => around("fixture")(use) })("are set up", ({ value }) => {
    expect([value, Thread.current.id]).toEqual(["fixture", 0]);
  });
});

test("they are torn down", () => {
  expect(events).toEqual(["fixture", "each", "all"]);
});
