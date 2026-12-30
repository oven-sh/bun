import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({
    cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
    stderr: "pipe",
    env: { ...bunEnv, ...env },
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
async function build(directory: string, ...flags: string[]) {
  const paths = [
    join(`${directory}`, "main.js"),
    "-o",
    join(`${directory}`, "main"),
    "--keep",
    join(`${directory}`, "kept"),
  ];
  const result = await run([bunExe(), join(import.meta.dir, "../cli.ts"), ...paths, ...flags], {
    COLOR: "of the build",
  });
  expect(result).toMatchObject({ exitCode: 0 });
  return result.stderr;
}
/** With Bun, in two environments. */
async function agrees(directory: string) {
  for (const env of [{ COLOR: "red", TZ: "Asia/Tokyo" }, { TZ: "America/Lima" }]) {
    const expected = await run([bunExe(), join(`${directory}`, "main.js")], env);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    expect(await run([join(`${directory}`, "main")], env)).toEqual(expected);
  }
}
/** Why each statement was left to run time. */
async function left(directory: string) {
  const text = await Bun.file(join(`${directory}`, "kept/left.txt")).text();
  return Object.fromEntries(text.matchAll(/^(\S+) (.*)/gm).map(match => match.slice(1)));
}
const WARY = ["--sealed", "--without", "linker"];
/** Otherwise a store that the build fails to find would hardly show. */
const SEALED = [...WARY, "--with", "encapsulation"];
const CARELESS = ["--sealed", "--without", "linker,caution"];
/** Its "load" makes a change that a careless build does not find. */
const SETTINGS = `
  export const settings = new Map("a".split("").entries());
  export function load() { if (process.env.COLOR) Reflect.apply(settings.set, settings, ["color", process.env.COLOR]); }`;

// An executable that is not at a fixed address keeps nothing from the build.
describe.concurrent.skipIf(!hasTier || isASAN)("declarations that the build evaluates", () => {
  test("objects with room to spare give the same executable twice", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `import("./rules.js").then(({ rules }) => console.log(JSON.stringify(rules)));`,
      "helper.cjs": "exports.same = x => x;",
      "rules.js": `import { same } from "./helper.cjs";
        const ref = "ref", argv = "argv", get = "get", result = "result";
        const first = { [ref]: result }, second = { fn: get, [argv]: [{ [ref]: get }, "a"] }, third = { fn: get, [argv]: [first, "b"] };
        export const rules = same([first, second, third, { fn: get, [argv]: [{ [ref]: result }, "c"] }]);`,
    });
    async function hashWith(flag: string) {
      await build(directory, "--sealed", "--without", "inference,linker", flag, `${directory}/profile`);
      await agrees(directory);
      return Bun.hash(await Bun.file(`${directory}/main`).bytes());
    }
    await hashWith("--record");
    expect(await hashWith("--profile")).toBe(await hashWith("--profile"));
  });

  test("namespaces, and what follows a dead zone in a large program", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `if (process.env.COLOR) console.log("color"); import("./user.js").then(user => console.log(user.show()));`,
      "user.js": `import * as all from "./all.js"; import { text } from "./long.js";
        const names = Object.keys(all);
        function size(reads) { return reads ? late.length + later.length : 0; }
        const early = size(false), late = [early], later = names.concat(late), table = new Map([[1, size(true)]]);
        export const show = () => [table.get(1), text.length].join();`,
      "all.js": "export const a = [1], b = [2];",
      "long.js": `export const text = "${Buffer.alloc(1_100_000, "a")}";`,
    });
    await build(directory, ...CARELESS);
    await agrees(directory);
    expect(Object.keys(await left(directory)).filter(name => name !== "<statement>")).toEqual([]);
  });
  describe.each([
    ["an instance", "new (class { color; read() { return this.color; } })()", "owner"],
    ["a class", "class { static color; static read() { return this.color; } }", "owner"],
    ["an object with methods", "{ color: undefined, read() { return this.color; }, other() {} }", "owner"],
    [
      "a field",
      "new (class { #all = {}; open() { return [this.#all]; } read() { return this.#all.color; } })()",
      "owner.open()[0]",
    ],
    ["a closure", "(all => ({ open: () => [all], read: () => all.color }))({})", "owner.open()[0]"],
    ["an object with nothing but methods", "{ read() { return this.color; } }", "owner"],
    ["a prototype", "class C { static read() { return new C().color; } }", "owner.prototype"],
    [
      "data that a method hands out",
      "{ a: 1, all: {}, open() { return [this.all]; }, read() { return this.all.color; } }",
      "owner.open()[0]",
    ],
  ])("%s that is changed by another name", (name, owner, target) => {
    const files = {
      "main.js": `import { owner } from "./owner.js";
        class Loader { constructor(target) { this.target = target; } load() { this.target.color = process.env.COLOR; } }
        function start() { new Loader(${target}).load(); }
        start();
        import("./user.js").then(user => console.log(user.show()));`,
      "owner.js": `export const owner = ${owner}; export const sizes = new Map([[1, 2]]);`,
      "user.js": `import { owner, sizes } from "./owner.js";
        const color = owner.read(), size = sizes.has(1);
        export const show = () => [color, size].join();`,
    };
    test("is read at run time", async () => {
      using directory = tempDir("bun-static-prebuilt", files);
      expect(await build(directory, ...WARY)).not.toContain("may be wrong");
      await agrees(directory);
      expect(await left(directory)).not.toHaveProperty("size");
    });
    if (!/instance|field|prototype/.test(name)) return;
    test("is read at run time with a profile whose run has not changed it", async () => {
      using directory = tempDir("bun-static-prebuilt", files);
      const profile = join(`${directory}`, "profile");
      await build(directory, ...WARY, "--record", profile);
      expect(await run([join(`${directory}`, "main")])).toMatchObject({ exitCode: 0 });
      const warnings = await build(directory, ...WARY, "--profile", profile);
      await agrees(directory);
      expect(warnings).toBe("");
      expect(await left(directory)).not.toHaveProperty("size");
    });
    if (name !== "an instance") return;
    test("is found by verifying, but only with encapsulation", async () => {
      using directory = tempDir("bun-static-prebuilt", files);
      await build(directory, ...SEALED, "--verify-prebuilt");
      expect(await run([join(`${directory}`, "main")], { COLOR: "red" })).toMatchObject({
        stderr: "fatal: color had another value during the build\n",
        exitCode: 70,
      });
      await build(directory, ...WARY, "--verify-prebuilt");
      await agrees(directory);
    });
    test.each([
      ["with", SEALED, WARY],
      ["without", WARY, SEALED],
    ])("has a profile that knows that it was recorded %s encapsulation", async (setting, same, other) => {
      using directory = tempDir("bun-static-prebuilt", files);
      const [profile, saved] = [`${directory}/profile`, `${directory}/saved`];
      await build(directory, ...same, "--record", profile);
      expect(await run([join(`${directory}`, "main")])).toMatchObject({ exitCode: 0 });
      const mismatch = `warning: the profile was recorded ${setting} encapsulation`;
      expect(await build(directory, ...other, "--profile", profile, "--save-profile", saved)).toContain(mismatch);
      expect(await build(directory, ...other, "--profile", saved)).toContain(mismatch);
      expect(await build(directory, ...same, "--profile", saved)).toMatch(
        same === WARY ? /^$/ : /^.*color uses owner.*record the profile again.*\n$/,
      );
    });
    test("has a profile of a build that evaluates nothing, or one that does not say", async () => {
      using directory = tempDir("bun-static-prebuilt", files);
      const profile = join(`${directory}`, "profile");
      await build(directory, "--sealed", "--without", "linker,snapshot", "--record", profile);
      expect(await run([join(`${directory}`, "main")])).toMatchObject({ exitCode: 0 });
      expect(await build(directory, ...WARY, "--profile", profile)).toBe("");
      await Bun.file(profile + ".encapsulation").delete();
      expect(await build(directory, ...WARY, "--profile", profile)).toContain(
        "may have been recorded with encapsulation",
      );
      await agrees(directory);
    });
  });
  test("a function, and data from a namespace or a built-in method, that are changed by another name", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `import { app, names, pattern, ready, rows } from "./owner.js";
        const plugins = [target => { target.color = process.env.COLOR; }];
        const extend = target => plugins.forEach(plugin => plugin(target));
        async function start() {
          extend(app), extend((await import("./config.js")).config), await ready.then(extend);
          names.forEach((name, at, all) => { all[at] += process.env.COLOR; });
          extend(rows.sort()[0]), extend(pattern);
        }
        start().then(() => import("./user.js")).then(user => console.log(user.show()));`,
      "owner.js": `export function app() {}
        export const theme = {}, ready = Promise.resolve(theme), limits = { sizes: [1] };
        export const names = ["a"], first = {}, rows = [first], pattern = /a/;`,
      "config.js": "export const config = {};",
      "user.js": `import { basename } from "node:path";
        import { app, first, limits, names, pattern, theme } from "./owner.js"; import { config } from "./config.js";
        const a = app.color, b = config.color, c = theme.color, d = names.join(), e = first.color, f = pattern.color;
        const sizes = limits.sizes.join(), name = basename("a/b");
        export const show = () => [a, b, c, d, e, f, sizes, name].join();`,
    });
    await build(directory, ...WARY);
    await agrees(directory);
    expect(await left(directory)).not.toContainAnyKeys(["sizes", "name"]);
    expect(await build(directory, ...SEALED)).toContain("may be wrong");
    expect(await Bun.file(join(`${directory}`, "kept/risks.txt")).text()).toMatch(
      /^uses app.*\n  a\nuses config.*\n  b\nuses theme.*\n  c$/m,
    );
  });
  test("risks are listed by the object, and the most used one comes first", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `import("./user.js").then(user => console.log(user.show()));`,
      "owner.js": `export const rare = { n: 1, read() { return this.n; } }, common = { n: 2, read() { return this.n; } };`,
      "user.js": `import { common, rare } from "./owner.js";
        const a = rare.read(), b = common.read(), c = common.read();
        export const show = () => [a, b, c].join();`,
    });
    const warning = await build(directory, ...SEALED);
    expect(warning).toContain("in 3 places, as where b uses common");
    expect(warning).not.toContain("profile");
    const why = "which a method or a callback may change";
    expect(await Bun.file(join(`${directory}`, "kept/risks.txt")).text()).toBe(
      `uses common, ${why} (2 places):\n  b\n  c\nuses rare, ${why} (1 place):\n  a\n`,
    );
  });
  test("a direct eval in another file leaves no namespace", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `import("./user.js").then(user => console.log(user.show(process.env.TZ.length + " + 1")));`,
      "user.js": `import * as all from "./all.js"; import { evaluate } from "./evaluate.js";
        const names = Object.keys(all);
        export const show = text => [names, evaluate(text)].join();`,
      "all.js": "export const a = [1], b = [2];",
      "evaluate.js": "export const evaluate = text => eval(text);",
    });
    await build(directory, ...SEALED);
    await agrees(directory);
    expect(Object.keys(await left(directory))).toEqual(["<statement>"]);
  });
  test("syncBuiltinESMExports only leaves the declarations that use a named import", async () => {
    const files = Array.from({ length: 30 }, (_, n) => [
      `m${n}.js`,
      `import { basename } from "node:path";
      import { twice } from "./twice.js";
      export const table${n} = new Map([[1, twice(${n})]]), early${n} = basename("/a/b");
      export const show = () => [table${n}.get(1), early${n}, basename("/a/c")].join();`,
    ]);
    using directory = tempDir("bun-static-prebuilt", {
      ...Object.fromEntries(files),
      "twice.js": "export const twice = n => 2 * n;",
      "main.js": `import { syncBuiltinESMExports } from "node:module";
        import path from "node:path";
        async function main() {
          const loaded = [];
          for (const load of [${files.map(([name]) => `() => import("./${name}")`)}]) {
            const count = loaded.push(await load());
            path[process.argv[9] ?? "basename"] = () => count;
            if (count % 3 === 0) syncBuiltinESMExports();
            console.log(loaded[0].show(), loaded.at(-1).show());
          }
        }
        main();`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
    const names = Object.keys(await left(directory));
    expect(names).toContain("early7");
    expect(names.filter(name => /^(table|twice)/.test(name))).toEqual([]);
    // All imports of a member have one variable.
    const reasons = Object.entries(await left(directory)).filter(([name]) => name.startsWith("early"));
    expect(new Set(reasons.map(([, reason]) => reason)).size).toBe(1);
    await build(directory, "--without", "linker,inference");
    await agrees(directory);
  });

  test("nothing is proved of an import that syncBuiltinESMExports sets again", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `import { syncBuiltinESMExports } from "node:module";
        import path, { basename } from "node:path";
        function count() {
          let texts = 0;
          for (let n = 0; n < 1e5; n++) if (typeof basename("/a/b") === "string") texts++;
          return texts;
        }
        console.log(count());
        path.basename = () => 1;
        syncBuiltinESMExports();
        console.log(count());`,
    });
    await build(directory, ...WARY, "--record", `${directory}/profile`);
    await agrees(directory);
    await build(directory, ...WARY, "--profile", `${directory}/profile`);
    await agrees(directory);
  });

  test("modules run in Bun's order from any root, around cycles and after a failure", async () => {
    let seed = 7;
    const below = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const files = Array.from({ length: 200 }, (_, n) => {
      const imports = Array.from({ length: below(4) }, () => (below(9) ? below(n + 1) : below(200)));
      const effect = below(4) ? "" : `console.log(${n});`;
      return [
        `m${n}.js`,
        `${imports.map(m => `import "./m${m}.js";`).join("")} export const x = [${n}].concat(1); ${effect}`,
      ];
    });
    using directory = tempDir("bun-static-prebuilt", {
      ...Object.fromEntries(files),
      "fails.js": `import "./m150.js"; throw new Error("once " + process.env.COLOR);`,
      "first.js": `import "./fails.js"; console.log("never");`,
      "second.js": `import "./fails.js"; console.log("never");`,
      "main.js": `
        const all = [${["first", "second", ...files.map(() => `m${below(200)}`)].map(name => `() => import("./${name}.js")`)}];
        for (const load of process.env.COLOR ? all : all.reverse()) console.log(await load().then(m => m.x, error => error.message));`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
  });

  test("the source is read during the build, and again at run time", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `
        function add(a, b) { return a + b; }
        function multiply(a, b) { return a * b; }
        const text = add.toString();
        console.log(text, String(process.env.COLOR ? add : multiply));`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
    expect(await left(directory)).not.toHaveProperty("text");
  });

  test("built-ins that a timeout of node:vm can stop", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `
        import vm from "node:vm";
        const raw = String.raw({ raw: ["a", "b"] }, 1);
        const filled = Array.prototype.fill.call({ length: 2 }, 7);
        const found = Array.prototype.findIndex.call({ length: 200001, 200000: 1 }, Boolean);
        const color = String(process.env.COLOR);
        const show = () => console.log(raw, filled, found, color);
        const endless = () => Array.prototype.findIndex.call({ length: 2 ** 50 }, Boolean);
        try { vm.runInNewContext("endless()", { endless }, { timeout: 20 }); } catch (error) { console.log(error.code); }
        setImmediate(show);`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
    const reasons = await left(directory);
    expect(["raw", "filled", "found", "color"].filter(name => name in reasons)).toEqual(["color"]);
  });

  test("first reads, first stores and copies of dictionaries", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `
        let seed = process.env.COLOR ? 1 : 2, log = [];
        const below = n => (seed = (seed * 48271) % 2147483647) % n, pick = list => list[below(list.length)];
        const NAMES = ["qa", "qb", "qc", "qd", "toString", "constructor", "length", "lastIndex", "7", Symbol("s")];
        const key = () => (below(3) ? pick(NAMES) : "q" + String.fromCharCode(97 + below(12)));
        const show = x => (typeof x === "function" ? "f" : String(x));
        const list = o => Reflect.ownKeys(o).filter(k => /^(q|7|Symbol)/.test(String(k))).map(k => String(k) + show(o[k]));
        class Point { #hidden = 1; qa = 2; qd() {} static peek(o) { return o.#hidden++; } }
        const trap = new Proxy({}, { get: (_, k) => (k === "qb" ? "trapped" : undefined) });
        const MAKERS = [() => ({}), () => ({ qa: 1, qb: 2 }), () => new Point(), () => Object.create(null), () => Object.create(trap), () => ({ ["q" + seed]: 0 })];
        const pool = MAKERS.map(make => make()), keep = o => list((pool[below(pool.length)] = o));
        const OPS = [
          o => [o.qa, o.qb, o.qc, o.qd, o.toString].map(show),
          (o, k) => show(o[k]) + (k in o),
          (o, k) => { for (let n = 0; n < 150; n++) o[k]; },
          (o, k) => (o[k] = seed), (o, k) => (o[k] = seed), o => (o.qc = seed), (o, k) => delete o[k],
          (o, k) => !Object.defineProperty(o, k, { enumerable: !below(2), configurable: true, ...pick([{ value: seed }, { get: () => "got" }]) }),
          o => keep({ ...o }), o => list({ qc: 0, ...o, qa: 1 }), ({ qa, 7: _, ...rest }) => list(rest),
          o => { const seen = []; for (const k in (o = { ...o })) seen.push(k), delete o[key()]; return seen; },
          o => keep(below(2) ? Object.create(o) : pick(MAKERS)()),
          o => below(4) || !Object.setPrototypeOf(o, pick([null, trap, Object.prototype])),
          o => below(9) || !Object.freeze(o), Point.peek,
          (o, k) => { if (/^q/.test(String(k))) below(2) ? (process.env[k] = "" + seed) : delete process.env[k]; },
          (o, k) => show(process.env[k]) + process.env.qa + list({ ...process.env }).sort(),
        ];
        for (let n = 1; n <= 60000; n++) {
          try { log.push(pick(OPS)(pick(pool), key())); } catch (error) { log.push(error.name); }
          if (n % 10 === 0) console.log(log.splice(0).join(" "));
        }
        export {};`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
  });

  test("what depends on the process is left", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `
        globalThis.late = "set by main";
        globalThis.fetch = function guarded() {};
        require("./state.js").bump();
        const { random, uuid, now, ...rest } = require("./values.js");
        if (process.argv[2]) console.log(JSON.stringify([random, uuid, now]));
        else console.log(rest, await rest.promise, rest.pattern.exec("x4y")[0], new rest.Derived().size, rest.keyed[rest.symbol]);
        try { require("./throws.js"); } catch (error) { process.argv[2] || console.log(error.message); }
        if (process.argv[9]) require("./unused.js");`,
      "state.js": `
        export let count = 0;
        export const bump = () => ++count;
        export const registry = new Set();
        export const register = name => registry.add(name).size;`,
      "unused.js": `import { register } from "./state.js"; export const other = register("unused"); console.log("never");`,
      "throws.js": `export const broken = JSON.parse("[1]").map(n => { throw new Error("thrown " + n); });`,
      "values.js": `
        import { existsSync } from "node:fs";
        import { homedir } from "node:os";
        import { resolve } from "node:path";
        import { env } from "node:process";
        import { count, register, registry } from "./state.js";
        export const squares = Array.from({ length: 5 }, (_, n) => n * n);
        export const pattern = new RegExp(squares.join("|"));
        export const matched = pattern.test("9");
        export const symbol = Symbol(squares.join());
        export const keyed = { [symbol]: 2n ** BigInt(squares[4] * 5), bytes: Uint8Array.from(squares) };
        export const Derived = (Base => class extends Base {})(Map);
        export const color = process.env.COLOR;
        export const imported = env.COLOR;
        export const ofBun = Bun.env.COLOR;
        export const caught = (() => { try { return process.env.COLOR; } catch { return "caught"; } })();
        export const derived = [squares[1], color].join();
        export const hour = new Date(0).getHours();
        export const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        export const places = [existsSync("/proc"), homedir(), resolve("x")];
        export const random = Math.random(), uuid = crypto.randomUUID(), now = Date.now();
        export const fromGlobal = [globalThis.late].join(), fromName = typeof late;
        export const captured = [fetch].map(f => f.name);
        export const counted = [count].join();
        export const sizeBefore = [...registry].length, id = register("values"), sizeAfter = [...registry].length;
        export const promise = Promise.resolve(1).then(n => n + 1);
        export const marked = (() => { "use run time"; return squares.slice(1); })();
        export const filled = squares.slice(0, 1);
        filled.push(color);
        export const copy = filled.slice();`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
    const reasons = await left(directory);
    expect(reasons).toMatchObject({
      color: "uses process, which is set at run time",
      derived: "uses color, which is set at run time",
      counted: "uses count, which is set at run time",
      promise: "queues a job",
      marked: "uses <directive>, which is set at run time",
      copy: "follows a statement that is left",
    });
    expect(["squares", "pattern", "matched", "symbol", "keyed", "Derived"].filter(name => reasons[name])).toEqual([]);
    const [first, second] = [
      await run([join(`${directory}`, "main"), "1"]),
      await run([join(`${directory}`, "main"), "1"]),
    ];
    expect(new Set([first, second].flatMap(({ stdout }) => JSON.parse(stdout))).size).toBe(6);
  });

  test("what uses the object of a store that is left waits for it", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `
        import { ofMain } from "./owner.js";
        ofMain.color = process.env.COLOR;
        if (process.argv[9]) require("./unrelated.js");
        console.log({ ...require("./reader.js") }, { ...require("./unrelated.js") }, { ...require("./early.js") });`,
      "owner.js": `
        export const ofMain = {}, cfg = { port: 1 }, inner = {}, outer = { inner, other: {} }, { other } = outer;
        export const list = [], given = {}, returned = {}, tools = { check() {} }, own = { ...cfg };
        export const add = name => list.push(name), fill = o => (o.color = process.env.COLOR), get = () => returned;`,
      "early.js": `import { cfg } from "./owner.js"; export const before = { ...cfg };`,
      "writer.js": `
        import "./early.js";
        import { add, cfg, fill, get, given, outer, tools } from "./owner.js";
        export class A { options = A.defaults; }
        export const added = add(process.env.COLOR);
        tools.check();
        A.defaults = {};
        if (process.env.COLOR) cfg.port = 2;
        Object.assign(outer.inner, { color: process.env.COLOR });
        fill(given);
        get().color = process.env.COLOR;`,
      "unrelated.js": `import { cfg } from "./owner.js"; export const late = { ...cfg };`,
      "reader.js": `
        import * as o from "./owner.js";
        import { A } from "./writer.js";
        export const a = { ...o.ofMain }, b = { ...o.cfg }, c = { ...o.inner }, d = [...o.list], e = new A().options;
        export const f = { ...o.given }, g = { ...o.returned }, beside = { ...o.other }, checked = Object.keys(o.tools);
        const ports = [], append = (to, x) => to.push(x);
        export const count = append(ports, b.port), all = [...ports], { own } = { own: o.own };`,
    });
    await build(directory, ...WARY, "--with", "encapsulation,records");
    await agrees(directory);
    // A store through one field of a record counts for all of them.
    await build(directory, ...SEALED);
    await agrees(directory);
    const reasons = await left(directory);
    expect(reasons).toMatchObject({ b: "uses cfg, which a statement that is left may change" });
    expect(reasons).not.toContainAnyKeys(["own", "before", "beside", "checked"]);
  });

  // Each line has declarations, a change to their "o" at run time, and what a later module reads of it.
  test("what uses data that a function has let go of is left", async () => {
    const text = await Bun.file(join(import.meta.dir, "found/changed-settings.txt")).text();
    const cases = text.trim().split("\n");
    const files = cases.flatMap((line, n) => {
      const [declarations, change, read] = line.replace(/\bP\b/g, "String(process.argv.length)").split(" | ");
      return [
        [`owner${n}.js`, `${declarations} export { o }; export async function load() { ${change} }`],
        [`reader${n}.js`, `import { o } from "./owner${n}.js"; export const value = ${read};`],
      ];
    });
    const steps = cases.map(
      (_, n) => `await require("./owner${n}.js").load(); console.log(${n + 1}, require("./reader${n}.js").value);`,
    );
    using directory = tempDir("bun-static-prebuilt", {
      ...Object.fromEntries(files),
      "main.js": `(async () => { ${steps.join("\n")} })();`,
    });
    for (const flags of [SEALED, [...WARY, "--with", "encapsulation,records"]]) {
      await build(directory, ...flags);
      await agrees(directory);
    }
  });

  test("much data that is let go of hides no store", async () => {
    const names = Array.from({ length: 200 }, (_, n) => "table" + n);
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `
        import { api } from "./tables.js";
        import { load } from "./owner.js";
        api.use(() => process.argv.length);
        load();
        console.log(require("./reader.js").value);`,
      "tables.js": `
        const rows = Array.from({ length: 3000 }, (_, n) => ({ n })), ${names.map(name => name + " = { rows }")};
        export const api = { use(f) { f(${names}); } };`,
      "owner.js": `
        export const inner = {}, all = Array.of(inner);
        export function load() { for (const x of all) x.color = process.env.COLOR; }`,
      "reader.js": `import { inner } from "./owner.js"; export const value = inner.color;`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
  });

  const repeated = (count: number, text: string, by = "\n") =>
    Array.from({ length: count }, (_, n) => text.replaceAll("#", `${n}`)).join(by);
  test.each([
    [
      "data that is let go of",
      `const rows = Array.from({ length: 3000 }, (_, n) => ({ n })); ${repeated(200, "const table# = Array.of(rows);")}
      export const api = { use(f) { f(${repeated(200, "table#", ",")}); } };`,
      `const all = Array.of(inner);
      export function load() { Reflect.apply(list => list[0].color = process.env.COLOR, null, [all]); }`,
    ],
    [
      "stores to any row",
      `const rows = Array.from({ length: 1e5 }, (_, n) => n);
      export const api = { use(k) { if (!k) { ${repeated(400, "rows[k].p#.x = 1;")} } } };`,
      `const all = Array.from({ length: 2e5 }, (_, n) => n || inner);
      export function load() { all[process.argv.length - 2].color = process.env.COLOR; }`,
    ],
    [
      "methods of many instances",
      `class Row { ${repeated(300, "m#() { this.p#.x = 1; }")} }
      const rows = Array.from({ length: 4e4 }, () => new Row()); export const api = { use: () => rows.length };`,
      `class Box { constructor(o) { this.o = o; } paint() { this.o.color = process.env.COLOR; } }
      const all = Array.from({ length: 5e4 }, (_, n) => new Box(n ? null : Reflect.apply(() => inner, null, [])));
      export function load() { all[0].paint(); }`,
    ],
  ])("a change is found behind any amount of %s", async (_, tables, owner) => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `
        require("./tables.js").api.use(() => process.argv.length);
        require("./owner.js").load();
        console.log(require("./reader.js").value);`,
      "tables.js": tables,
      // Only the objects tell that both variables lead to the same.
      "owner.js": `export const { seen, all } = make();
        function make() { const inner = {}; ${owner.replace("export", "return { seen: inner, all }; } export")}`,
      "reader.js": `import { seen } from "./owner.js"; export const value = seen.color;`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
  });

  test.each([
    [
      "parameters",
      repeated(40, "export class A# { paint(box) { box.p#.x = 1; } }"),
      "export function load() { new Painter().paint(box); }",
    ],
    [
      "results",
      repeated(100, "export class A# { content() { return this.p#; } }"),
      "export function load() { box.content().color = process.env.COLOR; }",
    ],
    [
      "stores to results",
      `${repeated(60, "export class A# { other() { return this.p#; } }")} const a = new A0();
      export const stores = () => { ${repeated(2000, "a.other().p#.x = 1;")} };`,
      "export function load() { box.content().color = process.env.COLOR; }",
    ],
  ])("a change is found among the %s of many methods of one name", async (_, others, load) => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `globalThis.kept = require("./others.js"); require("./owner.js").load(); console.log(require("./reader.js").value);`,
      "others.js": others,
      "owner.js": `
        class Box { constructor() { this.inner = {}; } content() { return this.inner; } }
        class Painter { paint(box) { box.inner.color = process.env.COLOR; } }
        export const box = new Box(); ${load}`,
      "reader.js": `import { box } from "./owner.js"; export const value = box.inner.color;`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
  });

  test("many calls of many methods of one name only hold up what they can change", async () => {
    const changed = ["direct", "aliased", "held", "own", "result", "both", "shared", "itself"];
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `globalThis.kept = require("./others.js"); require("./owner.js").load(); console.log({ ...require("./reader.js") });`,
      "others.js": `class Spec { constructor(n) { this.limits = { n }; } }
        ${repeated(
          600,
          `export const spec# = new Spec(#); export class A# {
          paint(box) { box.p#.x = 1; } mark(box) { box.p#.x = 1; } content() { return this.p#; }
          go() { this.paint(spec#), spec#.content().x = 1; } }`,
        )}`,
      "owner.js": `
        class Cell {}
        class Box { constructor(inner = new Cell()) { this.inner = inner; } content() { return this.inner; } }
        class Own extends Box { accept(painter) { painter.paint(this); } }
        class Painter {
          paint(box) { box.inner.color = process.env.COLOR; }
          mark(box) { box.color = process.env.COLOR; }
          content() { return shared; }
        }
        export const direct = new Box(), aliased = new Box(), held = new Cell(), own = new Own(), result = new Box();
        export const both = new Box(new Box()), shared = new Cell(), itself = new Cell();
        let alias, holder, painter;
        export function load() {
          alias = aliased, holder = { inner: held }, painter = new Painter();
          painter.paint(direct), painter.paint(alias), painter.paint(holder), own.accept(painter), painter.mark(itself);
          painter.paint(both.content());
          result.content().color = painter.content().color = process.env.COLOR;
        }`,
      "reader.js": `import * as o from "./owner.js"; import * as others from "./others.js";
        ${changed.map(name => `export const ${name}Text = JSON.stringify(o.${name});`).join("\n")}
        export const limits = [${repeated(600, "others.spec#.limits.n", ",")}].join();`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
    expect(await left(directory)).not.toContainKey("limits");
  });

  test("data that is only read, or cannot change, holds nothing up", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `require("./owner.js").use(x => x); console.log({ ...require("./reader.js") });`,
      "owner.js": `
        export const names = ["a"], limits = { size: 1 }, frozen = Object.freeze({ a: 1 }), tools = { f() {} }, given = {};
        export function use(f) {
          for (const name of names) f(name, names.includes(name), names.map(f), Object.keys(limits), { ...limits });
          f(limits.size, frozen, tools, given);
        }`,
      "reader.js": `
        import * as o from "./owner.js";
        export const a = [...o.names], b = { ...o.limits }, c = { ...o.frozen }, d = Object.keys(o.tools), e = { ...o.given };`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
    const reasons = await left(directory);
    expect(reasons.e).toStartWith("uses given");
    expect(reasons).not.toContainAnyKeys(["a", "b", "c", "d"]);
  });

  test("it waits for a store wherever a run enters their cycle", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `console.log(require("./reader.js").copy);`,
      "owner.js": `export const cfg = {};`,
      "writer.js": `import { cfg } from "./owner.js"; import "./reader.js"; cfg.color = process.env.COLOR;`,
      "reader.js": `import { cfg } from "./owner.js"; import "./writer.js"; export const copy = { ...cfg };`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
  });

  test("verifying finds a change by a declaration that is left", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `console.log({ ...require("./user.js") });`,
      "user.js": `
        import { names, size, read } from "./names.js";
        export const copy = [...names], both = [size, read()].join();`,
      "names.js": `
        export const names = "a b".split(" ");
        const add = (list, name) => Reflect.apply(list.push, list, [name]);
        export const added = add(names, process.env.COLOR);
        export const size = names.join();
        export const read = (list => () => list.length)(names);`,
    });
    await build(directory, ...CARELESS);
    expect(await run([join(`${directory}`, "main")])).toMatchObject({ exitCode: 0 });
    await build(directory, ...CARELESS, "--verify-prebuilt");
    expect(await run([join(`${directory}`, "main")])).toMatchObject({
      stderr: "fatal: size had another value during the build\n",
      exitCode: 70,
    });
  });

  test("a module that is not loaded changes no built-in", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `
        import fs from "node:fs";
        import children from "node:child_process";
        import Emitter from "node:events";
        if (process.env.COLOR) require("./patches.js");
        console.log(Error.stackTraceLimit, fs.existsSync.name, children.spawn.name, Bun.extra, globalThis.extra, new Emitter().extra);`,
      "patches.js": `
        import fs from "node:fs";
        import children from "node:child_process";
        import Emitter from "node:events";
        const put = (o, key, value) => void (o[key] = value);
        export const limit = put(Error, "stackTraceLimit", 7);
        export const ofFiles = put(fs, "existsSync", put), ofChildren = put(children, "spawn", put);
        export const ofBun = put(Bun, "extra", 1), ofAll = put(Function("return this")(), "extra", 2);
        export const inherited = put(Emitter.prototype, "extra", 3);`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
    expect(await left(directory)).toMatchObject({ limit: "changes a built-in" });
  });

  test("a module that is not loaded changes nothing else", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `
        import Emitter from "node:events";
        import fs from "node:fs";
        import util from "node:util";
        if (process.env.COLOR) (require("./changes.js"), require("./members.js"));
        if (process.argv[9]) require("./queues.js");
        const v = require("./values.js");
        console.log(performance.getEntriesByName("mark").length);
        console.log(Object.isFrozen(v.frozen), "valueOf" in v.orphan, Object.keys(v.hidden), v.renamed, v.pattern.lastIndex, v.heir.x);
        console.log(new Uint8Array(v.buffer), v.aliased, v.count(), new v.Old().x, new v.Modern().x, v.storage.getStore(), require("./plain.js").plain.x);
        console.log(util.inspect.defaultOptions.depth, fs.constants.x, Response.prototype.x, Object.isFrozen(Promise), WeakRef.x, Emitter.defaultMaxListeners);`,
      "plain.js": `export function plain() {}`,
      "members.js": `import { plain } from "./plain.js"; plain.x = 1;`,
      "values.js": `
        import { AsyncLocalStorage } from "node:async_hooks";
        export const frozen = { a: 1 }, orphan = {}, hidden = { a: 1 }, renamed = { a: 1 }, pattern = /a/g, aliased = {};
        export const heir = Object.create({}), buffer = new ArrayBuffer(1), storage = new AsyncLocalStorage();
        export function count() { return (count.calls = (count.calls ?? 0) + 1); }
        export function Old() {}
        export class Modern {}`,
      "queues.js": `
        import { setImmediate } from "node:timers";
        import { storage } from "./values.js";
        export const rejected = Promise.reject(1), soon = setImmediate(() => console.log("soon")), entered = storage.enterWith(1);`,
      "changes.js": `
        import { setMaxListeners } from "node:events";
        import { constants } from "node:fs";
        import { inspect } from "node:util";
        import * as v from "./values.js";
        const put = (o, key = "x") => void (o[key] = 1);
        export const a = Object.freeze(v.frozen), b = Object.setPrototypeOf(v.orphan, null);
        export const c = Object.defineProperty(v.hidden, "a", { enumerable: false }), d = (delete v.renamed.a, put(v.renamed));
        export const e = v.pattern.test("a"), f = put(Object.getPrototypeOf(v.heir)), g = new Uint8Array(v.buffer).fill(1);
        export const alias = [v.aliased].at(0), h = put(alias), i = v.count(), j = put(v.Old.prototype), k = put(v.Modern.prototype);
        export const l = put(inspect.defaultOptions, "depth"), m = put(constants), n = put(Response.prototype);
        export const o = Object.freeze(Promise), p = Object.setPrototypeOf(WeakRef, { x: 1 }), q = setMaxListeners(3);
        export const r = performance.mark("mark", { startTime: 1 });`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
  });

  test("they see built-ins as they are, and keep their order", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `
        import children from "node:child_process";
        import Emitter from "node:events";
        import fs from "node:fs";
        function wrapper() {}
        fs.readFile = fs.promises.stat = children.exec = ArrayBuffer.isView = globalThis.Headers = wrapper;
        console.log({ ...require("./values.js") }, Emitter.defaultMaxListeners);`,
      "values.js": `
        import { EventEmitter } from "node:events";
        import fs, { promises } from "node:fs";
        import { join } from "node:path";
        export const limit = new EventEmitter().getMaxListeners(), joined = join("a", "b");
        export const a = fs.readFile.name, b = promises.stat.name, c = require("node:child_process").exec.name;
        export const d = ArrayBuffer.isView.name, e = Headers.name;
        const list = "a".split(""), lazy = [];
        export const before = [process.env.COLOR, list.length, lazy.length].join();
        export const pushed = list.push(1), pushedToo = lazy.push(1);`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
    expect(await left(directory)).not.toContainAnyKeys(["limit", "joined"]);
  });

  test("what they have dropped is not in the executable", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `
        const word = first => String.fromCharCode(first, 88, 69, 76, 83, 90, 71, 78);
        const number = first => new Float64Array(Uint8Array.from(word(first), c => c.charCodeAt(0)).buffer)[0];
        function pushed(count, x) {
          const list = [];
          while (count--) list.push(x);
          return list;
        }
        function litter(n, x) {
          return [1, 3, 6, n, 9 * n].map(k => [word(65).repeat(k), pushed(k, x), new Float64Array(k).fill(x), { a: x, b: x }]);
        }
        const kept = Array.from({ length: 200 }, (_, n) => {
          litter(n, number(66));
          // The first few elements would stay in the cell that their array has outgrown.
          const [popped, shifted] = [67, 68].map(first => pushed(n + 8, 0).fill(number(first), 0, n));
          popped.reverse();
          for (let k = 0; k < n; k++) popped.pop(), shifted.shift();
          const texts = ["k".repeat(n * 70), (n + "ab" + word(69)).slice(0, 2), 7n ** BigInt(n) + ""];
          return [texts, popped, shifted, pushed(7 * n, n), {}, new Map([[n, n]]), new Uint8Array(3 * n), word(90)];
        });
        console.log(Bun.hash(JSON.stringify(kept.slice(process.argv.length))));`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
    const bytes = Buffer.from(await Bun.file(`${directory}/main`).arrayBuffer());
    // The second is how a number is stored as a value.
    const isThere = (first: string) => bytes.includes(first + "XELSZ") || bytes.includes(first + "XELTZ");
    expect([..."ABCDEZ"].filter(isThere)).toEqual(["Z"]);
  });

  test("verifying compares keys", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `Reflect.get(require("./names.js"), "names")[0] = "b"; console.log(require("./late.js").keyed);`,
      "names.js": `export const names = "a".split("");`,
      "late.js": `import { names } from "./names.js"; export const keyed = { [names[0]]: 1 };`,
    });
    await build(directory, ...SEALED, "--verify-prebuilt");
    expect(await run([join(`${directory}`, "main")])).toMatchObject({
      stderr: "fatal: keyed had another value during the build\n",
      exitCode: 70,
    });
  });

  test("their objects change, grow and die", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `
        const { box, weak } = require("./data.js");
        let sum = 0;
        for (let round = 0; round < 40; round++) {
          for (let n = 0; n < 20000; n++) {
            const cycle = { n, old: box.items[n % box.items.length] };
            weak.set((cycle.self = cycle), [cycle]);
            if (n % 500 === 0) ((cycle.old["k" + round] = cycle), box.map.set(round + " " + n, cycle), box.numbers.push(n));
          }
          sum += box.items.splice(0, 400).reduce((a, item) => a + weak.get(item) + (item.k0?.self.n ?? 0), 0);
          box.text += round;
          box.bytes = new Uint8Array(box.bytes.length);
          sum += box.bytes.indexOf(7);
          Bun.gc(true);
        }
        console.log(sum, box.map.size, box.numbers.length, box.text.length, new Response("x").status);`,
      "data.js": `
        export const box = {
          items: Array.from({ length: 20000 }, (_, n) => ({ n, name: "item " + n })),
          numbers: Array(30000).fill(1),
          map: new Map("abc".split("").entries()),
          text: "x".repeat(100000),
          bytes: new Uint8Array(200000).fill(7),
        };
        export const weak = new WeakMap(box.items.map(item => [item, item.n]));`,
    });
    await build(directory, ...SEALED);
    await agrees(directory);
    expect(Object.keys(await left(directory))).not.toContain("weak");
  });

  test("verifying finds a declaration that reads what a function has changed", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `require("./settings.js").load(); console.log(require("./late.js").label);`,
      "settings.js": `
        export const settings = new Map("a".split("").entries());
        export function load() { if (process.env.COLOR) Reflect.apply(settings.set, settings, ["color", process.env.COLOR]); }`,
      "late.js": `import { settings } from "./settings.js"; export const label = settings.get("color") ?? "none";`,
    });
    await build(directory, ...CARELESS, "--verify-prebuilt");
    expect(await run([join(`${directory}`, "main")])).toEqual({ stdout: "none\n", stderr: "", exitCode: 0 });
    expect(await run([join(`${directory}`, "main")], { COLOR: "red" })).toEqual({
      stdout: "",
      stderr: "fatal: label had another value during the build\n",
      exitCode: 70,
    });

    // A recording verifies too, and a build with its profile leaves that declaration.
    const [profile, saved] = [`${directory}/profile`, `${directory}/saved`];
    for (const flags of [
      ["--record", profile],
      ["--profile", profile, "--save-profile", saved],
      ["--profile", saved],
    ]) {
      const stderr = await build(directory, ...CARELESS, ...flags);
      expect(stderr.includes("warning: label had another value")).toBe(flags[0] === "--profile");
      await agrees(directory);
    }
    expect(await left(directory)).toMatchObject({
      label: "sets label, which had another value in a run of the profile",
    });
  });

  test("a saved profile finds what has differed after an edit", async () => {
    const reader = (name: string) => `
      import { settings } from "./settings.js";
      export const steady = "a b".split(" "), ${name} = settings.get("color") ?? "none";`;
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `require("./settings.js").load(); console.log({ ...require("./help.js") }, { ...require("./late.js") });`,
      "settings.js": SETTINGS,
      "help.js": `export const text = "a b".split(" ");`,
      "late.js": reader("label"),
    });
    const [profile, saved] = [`${directory}/profile`, `${directory}/saved`];
    await build(directory, ...CARELESS, "--record", profile);
    await agrees(directory);
    await build(directory, ...CARELESS, "--profile", profile, "--save-profile", saved);
    await Bun.file(profile + ".mismatches").delete();
    const warning = await build(directory, ...CARELESS, "--profile", profile);
    for (const [files, built] of [
      // The bundler then numbers the other one.
      [{ "help.js": `export const text = "a b".split(" "), label = text.join();` }, ["text", "steady"]],
      [{ "late.js": reader("shade") }, ["text"]],
      [
        { "late.js": `export * from "./moved.js"; console.log("late");`, "moved.js": reader("label") },
        ["text", "steady"],
      ],
    ] as const) {
      for (const [name, text] of Object.entries(files)) await Bun.write(`${directory}/${name}`, text);
      await build(directory, ...CARELESS, "--profile", saved);
      await agrees(directory);
      expect(await left(directory)).not.toContainAnyKeys([...built]);
    }
    expect(warning).toContain("warning: the recording has lost its .mismatches file");
  });

  test("verifying finds a check that only fails at run time", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `
        import { check, load } from "./settings.js";
        export const loaded = load(), early = check("top", () => JSON.parse("{"));
        if (process.env.ENGINE) require("node:vm").runInNewContext(process.env.ENGINE);
        try { console.log({ ...require("./late.js") }); } catch (error) { console.log(error.name); }`,
      "settings.js": `${SETTINGS}
        export function check(color, fail) { if (settings.get("color") === color) fail(); return color; }`,
      "late.js": `
        import { check } from "./settings.js";
        export const tool = check("red", () => JSON.parse("{")), gate = check("exit", () => process.exit(3));
        export const caught = (() => { try { return check("caught", () => JSON.parse("{")); } catch { return "caught"; } })();
        export const box = Object.create(null);
        box.member = check("member", () => JSON.parse("{"));
        if (process.env.COLOR === "left") JSON.parse("{");`,
    });
    const [exe, profile] = [`${directory}/main`, `${directory}/profile`];
    const failing = [
      [{ COLOR: "red" }, "tool did not throw"],
      [{ COLOR: "member" }, "init_late did not throw"],
      [{ COLOR: "exit" }, "gate did not throw or exit"],
      [{ COLOR: "exit", ENGINE: "1" }, "gate did not throw or exit"],
      [{ COLOR: "top" }, "early did not throw or exit"],
    ] as const;
    const inBun = (env: {}) => run([bunExe(), exe + ".js"], env);
    await build(directory, ...CARELESS, "--verify-prebuilt");
    for (const COLOR of ["", "caught", "left"]) expect(await run([exe], { COLOR })).toEqual(await inBun({ COLOR }));
    for (const [env, text] of failing)
      expect(await run([exe], env)).toEqual({
        stdout: "",
        stderr: expect.stringContaining(`fatal: ${text} during the build\n`),
        exitCode: 70,
      });

    for (const flag of ["--record", "--profile"]) {
      await build(directory, ...CARELESS, flag, profile);
      for (const [env] of failing) {
        const { stdout, exitCode } = await inBun(env);
        expect(await run([exe], env)).toMatchObject({ stdout, exitCode });
      }
    }
  });

  test("a variable has no value until its module is past the statements that are left", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `
        try { require("./late.js"); } catch (show) { show(); }
        require("./other.js");`,
      "other.js": `
        export let level;
        const before = process.env.COLOR && level;
        level = Math.sqrt(2);
        setImmediate(() => console.log(before, level));`,
      "late.js": `
        export let names, options, first, last;
        const show = () => console.log(JSON.stringify({ names, options, first, last }));
        const showIfColored = () => process.env.COLOR && show();
        const failIfColored = () => { if (process.env.COLOR) throw show; };
        const a = showIfColored();
        options = { level: "debug" };
        const b = showIfColored();
        names = "a b".split(" ").map(name => ({ name }));
        [first] = "c d".split(" ");
        const c = require("./other.js");
        const d = failIfColored();
        last = first.repeat(2);
        show();`,
    });
    const profile = ["--profile", `${directory}/profile`];
    await build(directory, ...WARY, "--record", profile[1]);
    await run([join(`${directory}`, "main")]);
    for (const flags of [[], profile, [...profile, "--verify-prebuilt"]]) {
      await build(directory, ...SEALED, ...flags);
      await agrees(directory);
      expect(await left(directory)).not.toContainAnyKeys(["names", "options", "first", "last", "level"]);
    }
  });

  test("the value that a variable has yet to get survives a collection of the build's heap", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `require("./late.js");`,
      "late.js": `
        const collect = () => { for (let n = 0; n < 50; n++) Bun.gc(true); };
        const collected = collect();
        export const late = Array.from({ length: 50 }, (_, n) => ({ n }));
        collect();
        console.log(late.length, late[7].n);`,
    });
    const exe = join(`${directory}`, "main");
    const command = [bunExe(), join(import.meta.dir, "../cli.ts"), exe + ".js", "-o", exe, ...SEALED];
    expect(await run(command, { BUN_STATIC_INSPECT: "1" })).toMatchObject({ exitCode: 0 });
    for (const seed of "12345678")
      expect(await run([exe], { BUN_STATIC_INSPECT: seed })).toEqual({ stdout: "50 7\n", stderr: "", exitCode: 0 });
  });

  test("verifying finds a variable that is read around a cycle before its only assignment", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `require("./late.js");`,
      "early.js": `import { show } from "./late.js"; export const before = show();`,
      "late.js": `
        import { before } from "./early.js";
        var names, options;
        export function show() { return [process.env.COLOR, names?.length, options?.level].join(); }
        options = { level: "debug" };
        names = "a b".split(" ").map(name => name + name);
        const kept = "c d".split(" ").map(name => name + name);
        console.log(before, show(), kept.length);`,
    });
    for (const flag of ["--record", "--profile"]) {
      await build(directory, ...WARY, flag, `${directory}/profile`);
      await agrees(directory);
    }
    expect(Object.keys(await left(directory))).not.toContain("kept");
    await build(directory, ...WARY, "--verify-prebuilt");
    expect(await run([join(`${directory}`, "main")])).toEqual({
      stdout: "",
      stderr: "fatal: names had another value during the build\n",
      exitCode: 70,
    });
  });

  test("a flag is not set before its module gets there, whatever the profile has seen", async () => {
    using directory = tempDir("bun-static-prebuilt", {
      "main.js": `require("./late.js");`,
      "late.js": `
        let isReady;
        const setUp = () => console.log(isReady ? "skipped" : "set up");
        if (process.env.COLOR) setUp();
        isReady = true;
        setUp();`,
    });
    await build(directory, ...WARY, "--record", `${directory}/profile`);
    await run([join(`${directory}`, "main")]);
    await build(directory, ...WARY, "--profile", `${directory}/profile`);
    await agrees(directory);
  });
});

// The length of the subject is the upper half of an address that the sanitizer reserves.
test.concurrent.skipIf(!hasTier)("a number in a variable of the runtime is not taken for a pointer", async () => {
  using directory = tempDir("bun-static-prebuilt", {
    "main.js": `import("./match.js").then(match => console.log(match.lengths.join(), RegExp.lastParen));`,
    "match.js": `export const lengths = /(a+)(b)/.exec("b".padStart(0x7d00, "a")).map(text => text.length);`,
  });
  await build(directory, "--sealed", "--without", "inference,linker");
  await agrees(directory);
});

test.concurrent.skipIf(!hasTier)("patterns that the profile has seen being made", async () => {
  using directory = tempDir("bun-static-prebuilt", {
    "main.js": String.raw`
      const texts = ["a/b A/B a\nb", "\u212ak ss\u017f \u{10400}\u{10428} \u00df\u1e9e i\u0130", "x".repeat(300)];
      const sources = ["a/b", "a/c", "a\nb", "(?<first>\\S)\\k<first>", "(?=(\\S+))\\1 ", "(x)".repeat(200) + "\\200", "(?:(x)?)*".repeat(40), "", "("];
      for (const source of sources)
        for (const flags of ["g", "ig", "ugi", "gg", ...(process.env.COLOR ? ["gi", "gm", "dg"] : [])])
          try {
            const pattern = new RegExp(source, flags);
            console.log(JSON.stringify([pattern.source, pattern.flags, texts.map(text => [...text.matchAll(pattern)].map(m => [m.index, ...m, m.groups]))]));
          } catch (error) {
            console.log(error.name);
          }`,
  });
  const profile = join(`${directory}`, "profile");
  await build(directory, "--record", profile);
  await run([join(`${directory}`, "main")]);
  expect(await Bun.file(profile + ".patterns").text()).toContain('"gi/a/b"\n');
  for (const flags of [[], ["--keep-recorded-patterns"]]) {
    await build(directory, "--profile", profile, "--check", ...flags);
    await agrees(directory);
  }
});

test.concurrent.skipIf(!hasTier)("only the program's own patterns are taken from a profile, unless asked", async () => {
  using directory = tempDir("bun-static-prebuilt", {
    "main.js": `
      const WORD = "[a-z]+", [, , input, short] = process.argv;
      const test = (source, flags) => new RegExp(source, flags).test(input);
      console.log(new RegExp("^" + WORD, "ig").test(input), test("pin 1234"), test(/lit+eral/, "i"));
      console.log(test(input), test(WORD + input), test(input.repeat(1000)), test(short), !!short.match(input + "?"));`,
  });
  const [exe, profile, own, all] = ["main", "profile", "own", "all"].map(name => join(`${directory}`, name));
  const input = "only-in-the-input";
  const textOf = async (saved: string) => `${Bun.zstdDecompressSync(await Bun.file(saved).bytes())}`;
  async function hasInput(...flags: string[]) {
    await build(directory, "--profile", ...flags);
    expect(await run([exe, input, "1234"])).toEqual(expected);
    return Buffer.from(await Bun.file(exe).arrayBuffer()).includes(input);
  }
  await build(directory, "--record", profile);
  const expected = await run([exe, input, "1234"]);
  expect(await hasInput(profile, "--save-profile", own)).toBe(false);
  expect(await textOf(own)).not.toContain(input);
  expect(await textOf(own)).toContain('"patterns":["gi/^[a-z]+","/pin 1234","i/lit+eral"]');
  expect(await hasInput(profile, "--save-profile", all, "--keep-recorded-patterns")).toBe(true);
  expect(await hasInput(all)).toBe(false);
  expect(await hasInput(all, "--keep-recorded-patterns")).toBe(true);
});
