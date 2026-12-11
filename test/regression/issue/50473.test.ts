// https://github.com/oven-sh/bun/issues/50473
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

type Fn = (...args: any[]) => any;

const members = Object.getOwnPropertyDescriptors(Object.getPrototypeOf(test));
const getters = Object.keys(members).filter(key => members[key].get);
const methods = Object.keys(members).filter(key => typeof members[key].value === "function");

const functions: Record<string, Fn> = {
  "test": test,
  "describe": describe,
  "test.skip": test.skip,
  "describe.skip": describe.skip,
  "test.each([1])": test.each([1]),
  "test.skipIf(true)": test.skipIf(true),
  "test.extend({})": (test as any).extend({}),
};

const receivers: Record<string, (fn: Fn) => any> = {
  "a Proxy": fn => new Proxy(fn, {}),
  "a Proxy of a Proxy": fn => new Proxy(new Proxy(fn, {}), {}),
  "a Proxy whose get trap forwards the receiver": fn =>
    new Proxy(fn, { get: (target, key, receiver) => Reflect.get(target, key, receiver) }),
  "an object that inherits from it": fn => Object.create(fn),
  "a function that inherits from it": fn => Object.setPrototypeOf(() => {}, fn),
  "a Proxy of an object that inherits from it": fn => new Proxy(Object.create(fn), {}),
  "an object that inherits from a Proxy of it": fn => Object.create(new Proxy(fn, {})),
};

// The result, or the message of what `run` throws.
function attempt(run: () => unknown) {
  try {
    return run();
  } catch (error: any) {
    return error.message;
  }
}

// Reading some modifiers throws: `describe.failing`, `test.only` in CI.
const read = (receiver: any, key: string) => attempt(() => receiver[key]);

const argumentOf: Record<string, unknown> = { each: [1], for: [1], extend: {}, override: {}, scoped: {} };
// "function". Some calls throw: `describe.extend()`, `test.override()`.
const call = (receiver: any, key: string) => attempt(() => typeof receiver[key](argumentOf[key] ?? true));

test("the prototype of test has 17 getters and 12 functions", () => {
  expect([getters.length, methods.length]).toEqual([17, 12]);
});

describe.each(Object.keys(receivers))("%s", receiver => {
  test.each(Object.keys(functions))("reads every modifier of %s", name => {
    const fn = functions[name];
    const wrapped = receivers[receiver](fn);
    for (const key of getters) expect([key, read(wrapped, key)]).toEqual([key, read(fn, key)]);
    // A modifier is cached, so it is the same function.
    expect(wrapped.skip).toBe(fn.skip);
  });

  test.each(Object.keys(functions))("calls every function of %s", name => {
    const fn = functions[name];
    const wrapped = receivers[receiver](fn);
    for (const key of methods) expect([key, call(wrapped, key)]).toEqual([key, call(fn, key)]);
    expect(call(wrapped, "skipIf")).toBe("function");
  });
});

// override() is not for the inside of a test.
const extended = (test as any).extend({ value: 1 });
const overridden = attempt(() => new Proxy(extended, {}).override({ value: 2 }));
const scoped = attempt(() => Object.create(extended).scoped({ value: 3 }));

test("override() on a wrapped function returns the function that extend() returned", () => {
  expect(overridden).toBe(extended);
  expect(scoped).toBe(extended);
});

describe("a receiver with no test function behind it", () => {
  const getterError = new TypeError("The ScopeFunctions.skip getter can only be used on instances of ScopeFunctions");
  const callError = expect.objectContaining({ name: "TypeError", code: "ERR_INVALID_THIS" });

  test("a function taken off test", () => {
    const { each } = test as any;
    expect(() => each([1])).toThrow(callError);
  });

  test("test.bind()", () => {
    expect(() => (test.bind({}) as any).skip).toThrow(getterError);
  });

  test("a revoked Proxy", () => {
    const { proxy, revoke } = Proxy.revocable(test, {});
    revoke();
    expect(() => members.skip.get!.call(proxy)).toThrow(getterError);
    expect(() => members.each.value.call(proxy, [1])).toThrow(callError);
  });

  test.each([1, 2, 5])("an object that inherits from itself through %d Proxy objects", length => {
    const cycle = {};
    let last = cycle;
    for (let i = 1; i < length; i++) last = Object.setPrototypeOf({}, new Proxy(last, {}));
    Object.setPrototypeOf(cycle, new Proxy(last, {}));
    expect(() => members.skip.get!.call(cycle)).toThrow(getterError);
    // ERR_INVALID_THIS names the constructor of the receiver, and reading that one overflows the stack.
    expect(() => members.each.value.call(cycle, [1])).toThrow();
  });

  test("a Proxy of another function", () => {
    expect(() => members.skip.get!.call(new Proxy(() => {}, {}))).toThrow(getterError);
    expect(() => members.each.value.call(new Proxy(() => {}, {}), [1])).toThrow(callError);
  });
});

async function runTestFile(source: string) {
  using dir = tempDir("issue-50473", { "proxy.test.ts": source });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "./proxy.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // "(pass) name [0.12ms]" -> "(pass) name"
  const results = stderr
    .split("\n")
    .filter(line => /^\((pass|fail|skip|todo)\) /.test(line))
    .map(line => line.replace(/ \[[\d.]+ms\]$/, ""));
  return { stdout, stderr, results, exitCode };
}

test.concurrent.each(["vitest", "bun:test"])("the file of the issue, with test from %s", async module => {
  const { stderr, results, exitCode } = await runTestFile(`
    import { test } from "${module}"
    new Proxy(test, {}).skip("a", () => {})
  `);
  expect(stderr).not.toContain("ScopeFunctions");
  expect(results).toEqual(["(skip) a"]);
  expect(exitCode).toBe(0);
});

test.concurrent("tests and describes of a wrapped test and describe run as those of test and describe", async () => {
  const { stderr, results, exitCode } = await runTestFile(`
    import { describe, expect, test } from "bun:test";

    const it = new Proxy(test, {});
    const suite = Object.create(describe);
    const ran = () => { throw new Error("ran"); };

    it("call", () => {});
    it.skip("skip", ran);
    it.todo("todo");
    it.failing("failing", ran);
    it.skipIf(true)("skipIf", ran);
    it.if(false)("if", ran);
    it.todoIf(true)("todoIf");
    it.each([1, 2])("each %d", n => expect(n).toBeNumber());
    it.for([3])("for %d", n => expect(n).toBe(3));
    it.skip.each([4])("skip.each %d", ran);
    new Proxy(test.skip, {}).each([5])("each of a Proxy of test.skip %d", ran);
    new Proxy(test.extend({ value: 6 }), {})("extend", ({ value }) => expect(value).toBe(6));
    it.extend({ value: 7 })("extend of a Proxy", ({ value }) => expect(value).toBe(7));

    suite.each(["a"])("describe.each %s", letter => {
      test("inside", () => expect(letter).toBe("a"));
    });
    suite.skip("describe.skip", () => {
      test("inside", ran);
    });
    test.each.call(new Proxy(describe, {}), ["b"])("test.each on a Proxy of describe %s", letter => {
      test("inside", () => expect(letter).toBe("b"));
    });
  `);
  expect(stderr).not.toContain("ScopeFunctions");
  expect(results).toEqual([
    "(pass) call",
    "(skip) skip",
    "(todo) todo",
    "(pass) failing",
    "(skip) skipIf",
    "(skip) if",
    "(todo) todoIf",
    "(pass) each 1",
    "(pass) each 2",
    "(pass) for 3",
    "(skip) skip.each 4",
    "(skip) each of a Proxy of test.skip 5",
    "(pass) extend",
    "(pass) extend of a Proxy",
    "(pass) describe.each a > inside",
    "(skip) describe.skip > inside",
    "(pass) test.each on a Proxy of describe b > inside",
  ]);
  expect(exitCode).toBe(0);
});
