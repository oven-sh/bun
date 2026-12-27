// What keeps a program closed, and the `closed` rule.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...process.env, BUN_DEBUG_QUIET_LOGS: "1" } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const hasTier = !(await run(process.execPath, "--static-tier", "--describe")).exitCode;

/** Checks a run without arguments against Bun, and returns one with an argument. */
async function agrees(body: string, rules = "", top = "") {
  using directory = mkdtempDisposableSync(join(tmpdir(), "bun-static-closed-"));
  const [entry, exe, signatures] = ["a.mjs", "a", "a.sig"].map(name => join(directory.path, name));
  await Bun.write(signatures, rules);
  await Bun.write(
    entry,
    `const show = (...values) => console.log(JSON.stringify(values));
    const attempt = f => { try { f(); } catch (e) { return e.message; } };
    ${top}
    function main(n) { const make = () => { const inner = a => a + n; inner(0); return inner; }, f = make(); ${body} }
    main(process.argv.length);`,
  );
  const cli = join(import.meta.dir, "../cli.ts");
  const build = await run(process.execPath, cli, entry, "-o", exe, "--check", "--signatures", signatures);
  expect(build).toMatchObject({ stderr: "", exitCode: 0 });
  expect(await run(exe)).toEqual({ ...(await run(process.execPath, entry)), exitCode: 0 });
  return { isClosed: !build.stdout.includes("dynamic"), ...(await run(exe, "x")) };
}
const RENAME = `Object.defineProperty(f, "name", { value: "f" + n });`;

describe.concurrent.skipIf(!hasTier)("the name and length of a closure", () => {
  test.each([
    `show(f.name); ${RENAME} show(f.name, make().name, f.length, f(1));`,
    `Reflect.defineProperty(f, "length", { value: n + 0.5 }); show(f.length, make().length);`,
    `f.x = 1; ${RENAME} show(Object.keys(f), Object.getOwnPropertyNames(f), { ...f }, Object.getOwnPropertyDescriptor(f, "name"));`,
    `${RENAME} show(f["nam" + String.fromCharCode(99 + n)], "name" in f);`,
    `Object.defineProperty(f, "name", { get: () => "g" + n++, configurable: true }); show(f.name, f.name); ${RENAME} show(f.name);`,
    `Object.defineProperty(f, "name", { value: "a", configurable: false }); show(attempt(() => { ${RENAME} }), f.name);`,
    `Object.defineProperty(f, "name", { value: f }); show(f.name === f);`,
  ])("stays closed: %s", async body => expect((await agrees(body)).isClosed).toBe(true));

  test.each([
    `${RENAME} delete f.name; show(f.name);`,
    `${RENAME} delete f.length; show(f.length);`,
    `Object.defineProperty(f, "length", { value: n }); Object.defineProperty(f, "nam" + String.fromCharCode(99 + n), { value: "a" }); show(f.name);`,
    `Object.defineProperty(f, "name", { get: () => "g" + n++ }); f.bind(null); show(n);`,
    `${RENAME} show(attempt(() => { f.name = "b"; }), f.name);`,
    `Object.defineProperty(f, "name", { value: "a", writable: true }); f.name = "b"; show(f.name);`,
    `Object.defineProperty(f, "name", { value: "a", enumerable: true }); show(Object.keys(f));`,
    `Object.preventExtensions(f); ${RENAME} show(f.name);`,
    `const bound = f.bind(null); ${RENAME} show(bound.name, f.bind(null).name);`,
    `${RENAME} show(require("node:util").inspect(f));`,
  ])("is right: %s", async body => void (await agrees(body)));
});

test.concurrent.skipIf(!hasTier).each([
  ["count", false],
  ["Bun.inspect(count)", true],
])("a program with timers has an engine only if %s needs one", async (printed, hasEngine) => {
  using directory = mkdtempDisposableSync(join(tmpdir(), "bun-static-closed-"));
  const [entry, exe, kept] = ["a.mjs", "a", "kept"].map(name => join(directory.path, name));
  await Bun.write(
    entry,
    `let count = process.argv.length;
    const watchdog = setTimeout(() => count--, 1e5).unref();
    const interval = setInterval(step => {
      watchdog.refresh().ref();
      if ((count += step) < 5 || !watchdog.hasRef()) return;
      clearInterval(interval), clearTimeout(watchdog), clearImmediate(setImmediate(() => count--));
      setImmediate(() => console.log(${printed}));
    }, 1, 1);`,
  );
  const build = await run(process.execPath, join(import.meta.dir, "../cli.ts"), entry, "-o", exe, "--keep", kept);
  expect(build).toMatchObject({ stderr: "", exitCode: 0 });
  expect(existsSync(join(kept, "a-static-engine"))).toBe(hasEngine);
  expect(await run(exe)).toEqual({ stdout: "5\n", stderr: "", exitCode: 0 });
});

describe.concurrent.skipIf(!hasTier)("the closed rule", () => {
  test("printing may start the engine", async () => {
    const body = `if (n > 9) console.group(); console.log({ n }); if (n > 2) throw new Error("a"); setTimeout(() => show(n));`;
    expect(await agrees(body, "closed")).toMatchObject({ isClosed: true, exitCode: 1 });
  });

  test.each([
    `Object.setPrototypeOf({ n }, { a: n })`,
    `Math.extra = n`,
    `(function () { return n; }).prototype.a = 1`,
    `new Error("a").stack.split("\\n")`,
    `[Object.defineProperty({}, "stack", { get: () => "" }), new Error("a")][n - 2].stack.split("at")`,
    `new Proxy({}, {}).a`,
    `new Headers({ a: "b" }).get("a")`,
    `eval("1 + " + n)`,
  ])("aborts only where it is false: %s", async rare => {
    const body = `show(new Date(n), \`\${2n ** BigInt(70 + n)}\`); if (n > 2) attempt(() => show(${rare}));`;
    expect(await agrees(body, "closed")).toMatchObject({
      isClosed: true,
      stderr: expect.stringContaining("unsupported"),
      exitCode: 70,
    });
  });
});

describe.concurrent.skipIf(!hasTier)("what the top level adds to a shared prototype", () => {
  const TOP = `function* plain(n) { yield n; yield 5; }
    async function* waits(n) { yield n; yield 5; }
    const G = Object.getPrototypeOf(plain).prototype, A = Object.getPrototypeOf(waits).prototype, I = Object.getPrototypeOf(A);`;
  test.each([
    [
      "generators",
      `G.first = function () { return this.next().value; }; Object.defineProperty(G, "head", { get: G.first });`,
      `show(plain(n).first(), plain(n).head, typeof [n].values().first, typeof waits(n).first);`,
    ],
    [
      "async generators",
      `A.which = () => "near"; I.which = () => "far"; I.next = () => {};`,
      `waits(n).next().then(step => show(step, waits(n).which(), typeof plain(n).which));`,
    ],
    [
      "async iterators",
      `I.toArray ??= async function () { const all = []; for await (const x of this) all.push(x); return all; };`,
      `waits(n).toArray().then(show);`,
    ],
  ])("is inherited by %s", async (_, adds, body) => {
    expect(await agrees(body, "", TOP + adds)).toMatchObject({ isClosed: true, exitCode: 0 });
  });
});

test.concurrent
  .skipIf(!hasTier)
  .each(["f.call(self, args[0], args[1])", "f.apply(self, args)", "f.bind(self)(...args)"])(
  "a built-in method that a computed key has found is kept for %s",
  async call => {
    const { isClosed, stdout } = await agrees(
      `const data = JSON.parse('{ "s": " aß-b ", "n": 12.5, "list": [1, "a", null] }'.slice(n >> 3));
      const names = {
        s: "toString valueOf toUpperCase toLowerCase trim trimLeft trimEnd at charAt charCodeAt codePointAt repeat slice substring " +
          "substr indexOf lastIndexOf includes startsWith endsWith padStart padEnd split replace replaceAll",
        n: "valueOf toString toFixed toPrecision toExponential",
        list: "at includes indexOf slice join",
        date: "getTime valueOf toISOString toUTCString getUTCFullYear getUTCDay getUTCMilliseconds",
        never: "getTime toISOString toUTCString getUTCMonth",
      };
      data.date = new Date(1e12 + n), data.never = new Date(NaN);
      const invoke = (f, self, args) => { try { return ${call}; } catch (e) { return e.name; } };
      if (n > 2) return show(invoke(path("list.slice".split("."), data), data.s, []));
      for (const key in names)
        for (const name of names[key].split(" "))
          show(name, [[], [2], [-1], [8, 3], ["a"], ["-", "$&+"], [null, true]].map(args => invoke(path([key, name], data), data[key], args)));`,
      "",
      "function path(keys, o) { for (const key of keys) o = o?.[key]; return o; }",
    );
    // The method of a string that has the same name does not stand in.
    expect({ isClosed, stdout }).toEqual({ isClosed: true, stdout: '["TypeError"]\n' });
  },
);

test.concurrent.skipIf(!hasTier)(
  "a built-in method stays a function after a computed key has looked into it",
  async () => {
    const body = `const key = text => text.slice(n >> 3), at = (o, k) => o[k];
    show(at(n > 5 ? { a: 1 } : "".trim, key("name")), typeof at(n > 5 ? { a: 1 } : "text", key("trim")));`;
    expect((await agrees(body)).isClosed).toBe(true);
  },
);

test.concurrent.skipIf(!hasTier)("JSON has the inherited value of a key that its replacer has deleted", async () => {
  const top = "function C() { this.x = 1; this.a = 2; this.b = 4; } C.prototype.a = 3;";
  const body = `for (const k of [n > 5 ? "x" : "a", "b"]) {
    const o = new C();
    show(JSON.stringify(o, (key, v) => (key && delete o[k], v)));
  }`;
  expect((await agrees(body, "", top)).isClosed).toBe(true);
});
