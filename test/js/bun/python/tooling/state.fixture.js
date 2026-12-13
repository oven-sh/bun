import { afterEach, expect, mock, setSystemTime, spyOn, test, vi } from "bun:test";
import * as helper from "./helper.mjs";
import m, * as ns from "./subject.py";

afterEach(() => mock.restore());

test.each([
  [() => spyOn(m, "add"), "calls_add()", 3],
  [() => spyOn(ns, "add"), "calls_add()", 3],
  [() => spyOn(helper, "double"), "calls_helper()", 4],
  [() => spyOn(m.instance, "m"), "instance.n() - 1", 5],
  [() => spyOn(m.Base.prototype, "m"), "Derived().m()", 1],
  [() => spyOn(m.Base.prototype, "p", "get"), "Derived().p", 1],
  [() => spyOn(m.Base.prototype, "__len__"), "len(Derived())", 1],
  [() => spyOn(m.Base, "s"), "Derived().s()", "s"],
  [() => spyOn(m.Base, "c"), "Derived.c()", "Derived"],
])("Python sees spy %#", (spy, text, real) => {
  const names = () => m.evaluate("repr(sorted(vars(Base).items() | vars(instance).items()))");
  const before = names();
  const made = spy();
  expect(m.evaluate(text)).toBe(real);
  expect(made).toHaveBeenCalledTimes(1);
  made.mockReturnValue(9);
  expect(m.evaluate(text)).toBe(9);
  made.mockRestore();
  expect(m.evaluate(text)).toBe(real);
  expect(names()).toBe(before);
});

test("a spy on a class is taken for the class", () => {
  const spy = spyOn(m, "Base");
  expect(
    m.evaluate("Base(2).x, isinstance(instance, Base), issubclass(Derived, Base), type('C', (Base,), {})(3).x"),
  ).toEqual([2, true, true, 3]);
  expect(spy).toHaveBeenCalledWith(2);
});

test("keywords reach a mock as an object", () => {
  const fn = mock();
  m.call(fn);
  expect(fn.mock.calls).toEqual([[1, { k: 2 }]]);
});

test.each([
  ["[3, 1, 2]", "pop", "x.pop(0), x", [3, [1, 2]]],
  ["[3, 10, 2]", "sort", "x.sort(reverse=True), x", [undefined, [10, 3, 2]]],
  ["{1}", "add", "x.add(2), sorted(x)", [undefined, [1, 2]]],
  ["{1}", "union", "sorted(x.union([2], [3]))", [1, 2, 3]],
  ["js.Map({1: 2})", "get", "x.get(5, 6)", 6],
])("%s keeps what %s means in Python", (value, name, text, expected) => {
  const x = m.evaluate(value);
  spyOn(x, name);
  expect(m.evaluate("lambda x: (" + text + ")")(x)).toEqual(expected);
});

test("matchers", async () => {
  expect(m.fail).toThrow(m.evaluate("ValueError"));
  await expect(m.fail_later()).rejects.toThrow("boom");
  expect(new m.Data(1, [2])).toEqual({ a: 1, b: [2] });
  expect(new m.Data(1, [2])).not.toEqual(new m.Data(1, [3]));
  expect(new m.Data(1, [2])).toHaveProperty("b.0", 2);
});

test("new and extends", () => {
  class Mine extends m.Box[m.Base] {}
  expect([new Mine() instanceof m.Box, new m.evaluate("[1]")]).toEqual([true, [1]]);
});

test("time", () => {
  setSystemTime(new Date("2001-01-01"));
  expect(m.evaluate("time.time(), datetime.date.today().year")).toEqual([978307200, 2001]);
  setSystemTime();
  vi.stubEnv("TZ", "Asia/Tokyo");
  expect(m.evaluate("datetime.datetime.fromtimestamp(0).hour")).toBe(9);
  vi.unstubAllEnvs();
});

test("environment", () => {
  process.env.A = process.env.B = "1";
  m.evaluate("os.environ.update(C='2', D='2'), os.environ.pop('B')");
  delete process.env.D;
  const names = ["A", "B", "C", "D", "FROM_FILE"];
  expect(names.map(name => process.env[name])).toEqual(["1", undefined, "2", undefined, "yes"]);
  expect(names.map(name => m.os.getenv(name))).toEqual(["1", undefined, "2", undefined, "yes"]);
  expect(m.subprocess.getoutput("echo $A$B$C$D$FROM_FILE")).toBe("12yes");
  expect(String(require("child_process").execSync("echo $A$B$C$D$FROM_FILE"))).toBe("12yes\n");
});

test("working directory and arguments", async () => {
  m.os.chdir("pkg");
  const seen = [process.cwd(), require("path").resolve("."), (await Bun.$`pwd`.text()).trim()];
  process.chdir("..");
  expect(seen).toEqual(Array(3).fill(m.os.getcwd() + "/pkg"));
  expect(m.sys.argv).toEqual(process.argv.slice(1));
});
