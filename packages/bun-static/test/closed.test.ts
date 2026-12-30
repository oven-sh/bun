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
async function agrees(body: string, rules = "", top = "", flags: string[] = [], stderr: unknown = "") {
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
  const build = await run(process.execPath, cli, entry, "-o", exe, "--check", "--signatures", signatures, ...flags);
  expect(build).toMatchObject({ stderr, exitCode: 0 });
  expect(await run(exe)).toEqual({ ...(await run(process.execPath, entry)), exitCode: 0 });
  return { isClosed: !build.stdout.includes("dynamic"), ...(await run(exe, "x")) };
}
const LACKS_METHODS = expect.stringMatching(/^warning: .* unusual built-in method .*\.(call|apply|bind)\(.*\n$/);
const RENAME = `Object.defineProperty(f, "name", { value: "f" + n });`;

test.concurrent.skipIf(!hasTier).each([
  ["{}", "Object.freeze(table)"],
  ["[]", ""],
  ["make()", ""],
  ["new Map()", ""],
  ["new Error()", ""],
  ["new Uint8Array(1)", ""],
])("a computed key reads back what %s was given as __proto__", async (table, end) => {
  const body = `const table = ${table};
  for (const word of "a __proto__ toString __proto__ valueOf".slice(n >> 3).split(" ")) {
    if (!Object.hasOwn(table, word)) table[word] = [n + 0.5];
    table[word].push(word);
    show(table[word], typeof table["hasOwnProperty".slice(n >> 3)]);
  }
  ${end}`;
  expect((await agrees(body)).isClosed).toBe(true);
});

test.concurrent.skipIf(!hasTier).each(["{}", "[]"])("%s takes no symbol or bigint as __proto__", async table => {
  const body = `const table = ${table}, key = "__proto__".slice(n >> 3);
  for (const value of [Symbol(), BigInt(n), BigInt(n >> 3)]) (table[key] = value), show(typeof table[key]);`;
  expect((await agrees(body)).isClosed).toBe(true);
});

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
      "closed",
      "function path(keys, o) { for (const key of keys) o = o?.[key]; return o; }",
      [],
      LACKS_METHODS,
    );
    // The method of a string that has the same name does not stand in.
    expect({ isClosed, stdout }).toEqual({ isClosed: true, stdout: '["TypeError"]\n' });
  },
);

describe.concurrent.skipIf(!hasTier)("a built-in method that a computed key has found", () => {
  const evaluator = (data: string, texts: string, call = "f.apply(self, [x])", guard = "") =>
    `const data = { ${data}, n, twice: x => 2 * x }, invoke = (f, self, x) => ${call};
    function at(...keys) { let o = data; for (const key of keys) { ${guard}; o = o?.[key]; } return o; }
    for (const text of "${texts}".slice(n >> 3).split(" ")) {
      const [self, name, x] = text.split(".");
      show(invoke(at(self, name), at(self), at(x)));
    }`;
  const ROWS = "const rows = [1, 2, 3].map(x => ({ x: x + n, y: 0.5 }));";
  const SUMS = "for (const a of rows) for (const b of rows) a.y += a.x * b.x + b.y; show(rows[0].y);";

  test.each(["f.call(self, x)", "f.apply(self, [x])", "f.bind(self)(x)", "Reflect.apply(f, self, [x])"])(
    "can be called by %s",
    async call => {
      const data = `list: [3, n], map: new Map([[n, 1]]), set: new Set(), text: "a" + n`;
      const texts = "list.push.n list.map.twice list.sort list.fill.n map.get.n set.add.n set.has.n text.concat.n";
      expect((await agrees(evaluator(data, texts, call))).isClosed).toBe(true);
    },
  );
  test("may be a function of a constructor", async () => {
    await agrees(evaluator("Number, Array", "Number.isInteger.n Array.of.n"));
  });
  test("recurs as deeply as the program's own functions", async () => {
    const data = `list: [n], down: () => (depth++ < 3000 ? invoke(at("list", method), data.list, data.down) : depth)`;
    await agrees(
      `let depth = 0; const method = "flatMap".slice(n >> 3);` + evaluator(data, "list.flatMap.down"),
      "",
      "",
      [],
      LACKS_METHODS,
    );
  });
  test("checks the arguments of getOrInsertComputed", async () => {
    const data = "map: new Map([[n, 1]]), weak: new WeakMap(), zero: -0";
    const call = "[1, key => (show(1 / key > 0), n)].map(make => attempt(() => show(f.call(self, x, make))))";
    const texts = "map.$.n map.$.zero weak.$.n".replaceAll("$", "getOrInsertComputed");
    expect((await agrees(evaluator(data, texts, call))).isClosed).toBe(true);
  });
  test("advances a pattern", async () => {
    await agrees(
      evaluator(`pattern: /a/y, text: "a" + n`, "pattern.test.text pattern.test.text"),
      "",
      "",
      [],
      LACKS_METHODS,
    );
  });
  test("leaves a program closed that computes with other data", async () => {
    expect((await agrees(ROWS + SUMS + evaluator("list: [n, 1]", "list.toSorted"))).isClosed).toBe(true);
  });
  test("leaves a program closed that computes with the same data", async () => {
    expect((await agrees(ROWS + SUMS + evaluator("rows", "rows.toReversed"), "", "", [], LACKS_METHODS)).isClosed).toBe(
      true,
    );
  });
  test.each([
    ["hasOwnProp = Reflect.has", "hasOwnProp"],
    ["util = { hasOwn: (o, key) => key in o }", "util.hasOwn"],
  ])("is expected after a test that only has the name of one for own keys: %s", async (declaration, name) => {
    const guard = `if (!${name}(o, key)) return`;
    await agrees(`const ${declaration};` + evaluator("list: [n]", "list.push.n", undefined, guard));
  });
  test.each(["if (!o || !Object.hasOwn(o, key)) return", "if (!{}.hasOwnProperty.call(o, key)) { throw key; }"])(
    "is not expected after %s",
    async guard => {
      const body = ROWS + SUMS + evaluator("rows, own: { f }", "own.f.n", undefined, guard);
      expect((await agrees(body)).isClosed).toBe(true);
    },
  );
});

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

describe.concurrent.skipIf(!hasTier)("a table of records finds a built-in under a word", () => {
  test.each([
    ["record.count++", "record.count", true],
    ["record[word + word] = n", "Object.entries(record)", true],
    ["Object.assign(record, { count: n }), delete record.count", "record.count", true],
    ["(record['call'.slice(n >> 3)] ??= {}).text = word", "record.call.text", true],
    ["record.text = word", "get('constructor').text, table.toString.text", true],
    ["record.groupBy = word", "typeof get('constructor').groupBy", true],
    ["record.text = word", "Object.keys(get('constructor'))", false],
  ])("runs %s and reads %s", async (change, read, isClosed) => {
    const body = `const table = {}, get = key => table[key];
    for (const word of "a constructor a toString constructor".slice(n >> 3).split(" ")) {
      const record = (table[word] ??= { count: 0 });
      ${change};
      show(table, ${read});
    }`;
    expect((await agrees(body)).isClosed).toBe(isClosed);
  });
});

describe.concurrent.skipIf(!hasTier)("a built-in that serves as a record", () => {
  const withRecords = (body: string, words = "a constructor toString") => `const table = {}, get = key => table[key];
    for (const word of "${words}".slice(n >> 3).split(" ")) {
      const record = (table[word] ??= {});
      ${body};
    }`;
  const ALL = "a constructor toString __proto__";
  test.each(
    [
      [
        "is told apart by a member that it has replaced",
        `record.bind = 1;
      const o = word === "toString" ? table.toString : { bind: 1, list: [1.5, word] };
      if (o.bind === 1) show(o.list?.[1], typeof o)`,
      ],
      ["has a key of its own that it used to inherit", `record.bind = 1; show(Object.hasOwn(get("toString"), "bind"))`],
      [
        "lists what it has been given",
        `record.x = record[1] = word;
      for (const o of [record, get("toString")]) show(Object.getOwnPropertyNames(o).filter(key => /^(.|name)$/.test(key)))`,
      ],
      ["lets any key be deleted", `for (const key of "name length".slice(n >> 3).split(" ")) show(delete record[key])`],
      ["may have a key named prototype", `record.prototype = word; show(record.prototype)`, "a toString"],
      ["ignores a number for its prototype", `record[word.slice(0, 9)] = 1; show(word)`, "a __proto__"],
      ["may be skipped", `if (word in Object.prototype) continue; record.x = 1; show(table)`, ALL],
      ["stays frozen", `show(!attempt(() => (record.x = 1)), record.x)`, ALL, "Object.freeze(Object.prototype);"],
      [
        "changes what the build has stored",
        `record.x = word; show(Object.x); delete record.x; show(Object.x)`,
        "a constructor",
        "Object.x = 1.5;",
      ],
      [
        "keeps what the build has stored",
        `(record.list ??= []).push(word); show({ ...record })`,
        "a constructor toString",
        `for (const word of ["constructor", "toString"]) (({})[word] ??= {}).list = [word];`,
      ],
    ].map(([name, body, words, top]) => ({ name, body, words, top })),
  )("$name", async ({ body, words, top }) => {
    expect((await agrees(withRecords(body, words), "", top)).isClosed).toBe(true);
  });

  test("keeps the later of two stores, of which one has a constant key", async () => {
    await agrees(withRecords(`record.x = word; table.toString.x = n; show(table.toString.x, record.x)`));
  });
  test("needs no engine for a key named arguments", async () => {
    await agrees(withRecords(`show(!attempt(() => (record.arguments = word)))`), "", "", ["--strict"]);
  });
  test("is no error under the closed rule", async () => {
    await agrees(withRecords(`record.x = word; show(Object.keys(n > 5 ? Object : record))`), "closed");
  });
});

test.concurrent.skipIf(!hasTier)("the code for a long list of calls that may throw grows linearly", async () => {
  using directory = mkdtempDisposableSync(join(tmpdir(), "bun-static-closed-"));
  const sizes: number[] = [];
  for (const length of [300, 600]) {
    const calls = Array.from({ length }, (_, k) => `row(${k})`);
    const top = `let bad;
      function row(k) { if (k === bad) throw new Error("at " + k); const o = { k }; o.k++; return o; }
      function sum(...rows) { let all = 0; for (const o of rows) all += o.k; return all; }
      function caught() { let o = row(-2); try { o = row(-3); return sum(${calls}); } catch { return o.k; } }`;
    const body = `for (bad = -1; bad < ${length}; bad += n + 5) show(caught(), attempt(() => show(sum(${calls}))));`;
    const kept = join(directory.path, `${length}`);
    expect((await agrees(body, "", top, ["--keep", kept])).isClosed).toBe(true);
    sizes.push(Bun.file(join(kept, "program.ir")).size);
  }
  expect(sizes[1] / sizes[0]).toBeLessThan(2);
});

describe.concurrent.skipIf(!hasTier).each([
  ["Map", "[[1, 2]]", "o.set(3, n).get(3), o.size, [...o], o.delete(1), o.has(1)"],
  ["Set", "[1]", "o.add(n).has(n), o.size, [...o], o.delete(1), o.has(1)"],
  ["Date", "5", "o.getTime(), o.toISOString()"],
  ["RegExp", '"a+"', 'o.test("b"), o.exec("baa"), o.source'],
])("a subclass of %s", (base, argument, uses) => {
  const subclass = `class Safe extends ${base} { constructor(x) { super(x); } }`;
  const detach = `for (const key of Reflect.ownKeys(${base}.prototype))
      if (key !== "constructor")
        Object.defineProperty(Safe.prototype, key, Object.getOwnPropertyDescriptor(${base}.prototype, key));
    Object.setPrototypeOf(Safe.prototype, null);`;
  const [make, use] = [`const o = new Safe(${argument});`, `show(${uses}, o instanceof ${base});`];

  test("may have copies of the methods in place of their prototype", async () => {
    await agrees(make + use, "", subclass + detach);
  });
  test("may have such an instance from the build", async () => {
    await agrees(use, "", subclass + detach + make);
  });
  if (base !== "RegExp")
    test("stays closed with that prototype", async () => {
      expect((await agrees(`${use} { ${make + use} }`, "", subclass + make)).isClosed).toBe(true);
    });
});
