// What a package sees of a namespace that it is given.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const TIME = 180_000;

async function run(cwd: string, ...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, cwd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const PACKAGES = {
  esm: "export const db = { port: 1 }, token = undefined; export let count = 0; export const bump = () => ++count;",
  cjs: "exports.db = { port: 1 }; exports.token = undefined;",
  transpiled: `Object.defineProperty(exports, "__esModule", { value: true }); var cjs_1 = require("cjs");
    Object.defineProperty(exports, "db", { enumerable: true, get: function () { return cjs_1.db; } });`,
  named: 'export { db } from "cjs";',
  star: 'export * from "cjs"; export const a = 1;',
  outer: 'export * as inner from "named";',
  required: 'exports.get = () => require("esm");',
};
const directoryFor = (main: string, packages: Record<string, string>) =>
  tempDir("static-namespaces", {
    ...Object.fromEntries(
      Object.entries({ ...PACKAGES, ...packages }).map(([name, text]) => [`node_modules/${name}/index.js`, text]),
    ),
    "node_modules/data/index.json": '{ "db": { "port": 1 } }',
    "own.js": "export const own = 1;",
    "main.js": main,
  });
async function agrees(main: string, packages: Record<string, string>, flags: string[] = []) {
  using dir = directoryFor(main, packages);
  const build = await run(
    dir,
    bunExe(),
    join(import.meta.dir, "../cli.ts"),
    "main.js",
    "-o",
    "program",
    "--check",
    ...flags,
  );
  expect(build).toMatchObject({ exitCode: 0 });
  const [actual, expected] = [
    await run(dir, "env", "BUN_STATIC_STATS=1", "./program"),
    await run(dir, bunExe(), "main.js"),
  ];
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  expect(actual).toMatchObject({ stdout: expected.stdout, exitCode: 0 });
  return {
    isClosed: !/are dynamic|in parts/.test(build.stdout),
    hasEngine: actual.stderr.includes("starting the engine"),
  };
}

const looking = (questions: string[], head = "") => ({
  look: `${head} const show = d => [Object.keys(d), typeof d.value, d.writable, d.enumerable, d.configurable].join();
  export function look(ns, key) {
    let text = "";
    ${questions.map((code, n) => `try { text += "\\n${n} " + (${code}); } catch (e) { text += "\\n${n} " + e.message; }`).join("\n")}
    return text;
  }`,
});
const READS = [
  "show(Object.getOwnPropertyDescriptor(ns, key))",
  "show(Reflect.getOwnPropertyDescriptor(ns, key))",
  "show(Object.getOwnPropertyDescriptors(ns)[key])",
  "show(Object.getOwnPropertyDescriptor(ns, Symbol.toStringTag))",
  "Object.getOwnPropertyDescriptor(ns, key).value === ns[key]",
  "Function.prototype.toString.call(Object.defineProperty)",
];
const CHANGES = [
  ...["", "value: ns[key], writable: true", "value: 5", "writable: false", "enumerable: false", "configurable: true"],
  "get() {}",
].map(fields => `!Object.defineProperty(ns, key, { ${fields} })`);
const VM = 'import { runInNewContext as inEngine } from "node:vm";';
const IN_ENGINE = [
  "JSON.stringify(Object.getOwnPropertyDescriptor(ns, key))",
  "[5, ns[key]].map(value => Reflect.defineProperty(ns, key, { value })).join()",
  "[Object.isExtensible(ns) && 0, Reflect.set(ns, key, 5), ns[key].port, new Proxy(ns, { get: () => 7 })[key]].slice(1).join()",
].map(code => `inEngine("/* bun:jsc */ ${code}", { ns, key })`);
const OTHERS = [
  "ns[key] = 5",
  "[Reflect.set(ns, key, ns[key]), Reflect.set({}, key, 5, ns)]",
  "typeof Object.prototype.__lookupGetter__.call(ns, key)",
  "show(Object.getOwnPropertyDescriptor(new Proxy(ns, {}), key))",
  "show(Object.getOwnPropertyDescriptor(new Proxy(ns, { getOwnPropertyDescriptor: Reflect.getOwnPropertyDescriptor }), key))",
  "[new Proxy(ns, { get: () => 7 })[key], new Proxy(ns, { set: () => true })[key] = 7]",
  // A copy does not have the mark.
  "show(Object.getOwnPropertyDescriptor(Object.freeze({ ...ns }), key))",
  "show(Object.getOwnPropertyDescriptor(Object.freeze(Object.assign({}, ns)), key))",
];
const COPY = "export const copy = ns => Object.defineProperties({}, Object.getOwnPropertyDescriptors(ns));";
const BABEL = `export function wildcard(ns) {
  if (ns.__esModule) return ns;
  const copy = {};
  for (const key in ns) {
    const d = Object.getOwnPropertyDescriptor(ns, key);
    d.get || d.set ? Object.defineProperty(copy, key, d) : (copy[key] = ns[key]);
  }
  return copy;
}`;
const OPEN = ["--without", "closed,parts"];
const PARTS = ["--without", "inference"];
const SEALED = ["--sealed", ...PARTS];
const WITH_LINKER = 'export * from "./own.js";';
const FORMS = [
  ["in a bundle", ""],
  ["with the linker", WITH_LINKER],
];

// The linker reads the exports of a CommonJS file once. In a bundle, what reads them later stays a getter.
describe.concurrent.skipIf(!hasTier).each(FORMS)("the exports of a namespace are data %s", (_, head) => {
  const start = `${head} import { look } from "look"; import * as ns from "esm";`;
  test(
    "in a closed program and its build",
    async () => {
      const main = `${start} const early = look(ns, "db") + look(ns, "token");
      console.log(early, process.argv.length && look(ns, "db") + look(ns, "token"));`;
      expect(await agrees(main, looking(READS))).toEqual({ isClosed: true, hasEngine: false });
    },
    TIME,
  );
  test(
    "where a closed program makes it at run time",
    async () => {
      const main = `${head} import { look } from "look"; const ns = await import("cjs"); console.log(look(ns, "db"), ${head && 'look(ns, "token")'});`;
      expect(await agrees(main, looking([...READS, ...CHANGES]))).toMatchObject({ isClosed: true });
    },
    TIME,
  );
  test(
    "where the build would change one",
    async () => {
      const main = `${start} const text = look(ns, "db"); console.log(text);`;
      const all = "!Object.defineProperties(ns, Object.getOwnPropertyDescriptors(ns))";
      expect(await agrees(main, looking([...CHANGES, all]))).toMatchObject({ isClosed: true });
    },
    TIME,
  );
  test(
    "for the engine of a closed program",
    async () => {
      const main = `${start} console.log(process.argv.length && look(ns, "db"));`;
      const look = looking([READS[0], "inspect(ns, { customInspect: false })"], 'import { inspect } from "node:util";');
      expect(await agrees(main, look)).toEqual({ isClosed: true, hasEngine: true });
    },
    TIME,
  );
  test.each([[OPEN], [PARTS], [SEALED]])(
    "with %p",
    async flags => {
      const main = `${start} import * as cjs from "cjs"; import * as transpiled from "transpiled"; import * as star from "star";
      import { inner } from "outer"; import * as data from "data/index.json"; import { get } from "required";
      for (const one of [ns, cjs, data, get(), ${head && "transpiled, star, inner"}]) console.log(process.argv.length && look(one, "db"));
      console.log(look(star, "a"));`;
      await agrees(main, looking([...READS, ...CHANGES, ...OTHERS, ...IN_ENGINE], VM), flags);
    },
    TIME,
  );
  test(
    "for the solver",
    async () => {
      const main = `${start} let sum = 0; for (let n = 0; n < 500 * process.argv.length; n++) sum += look(ns); console.log(sum, ns.db.port);`;
      const look = `export function look(ns) {
      Object.getOwnPropertyDescriptor(ns, "db").value.port = "text";
      return Object.getOwnPropertyDescriptors(ns).bump.value() + Object.getOwnPropertyDescriptor(ns, "count").value;
    }`;
      await agrees(main, { look }, SEALED);
    },
    TIME,
  );
  test(
    "however it is passed on",
    async () => {
      const ways = [
        'look(await import("@"));',
        'await import("@").then(look);',
        'await import("@").catch(() => {}).then(found => look(found));',
        'await (async () => { const found = await import("@"); look({ found }.found); })();',
        'let later; await (async () => void (later ??= await import("@")))(); look(later);',
        'const load = () => import("@"); look(await load());',
        'const promise = import("@"); await promise.then(look);',
        'import * as whole from "@"; const other = process.argv.length ? whole : null; look(other);',
        'import * as fallback from "@"; ((given = fallback) => look(given))();',
        'import { held } from "holder"; look(held);',
        'import * as 設定 from "設定"; look(設定);',
        'await (async () => { const 値 = await import("@"); look(値); })();',
        head && 'import * as onlyStar from "only-star"; look(onlyStar);',
      ];
      await agrees(
        `${head} import { look } from "look"; ${ways.map((way, n) => way.replace("@", `m${n}`)).join("\n")}`,
        {
          ...Object.fromEntries(ways.map((_, n) => [`m${n}`, PACKAGES.esm])),
          "holder": 'import * as ns from "esm"; export const held = ns;',
          "設定": "const 値 = { port: 1 }; export { 値 as db, 値 };",
          "only-star": 'export * from "cjs";',
          "look":
            'let n = 0; export const look = ns => console.log(n++, Object.getOwnPropertyDescriptor(ns, "db").value?.port);',
        },
        PARTS,
      );
    },
    TIME,
  );
});

test.concurrent.skipIf(!hasTier).each([[PARTS], [SEALED]])(
  "a loaded member of a built-in module is data with %p",
  async flags => {
    const main = `import * as fs from "node:fs"; import * as path from "node:path"; import { look } from "look";
    console.log(look(path, "join"), look(fs, "existsSync"), look(await import("node:fs/promises"), "stat"));`;
    const wrapped = "new Proxy(ns, { get: (target, key) => typeof target[key] })[key]";
    expect(await agrees(main, looking([...READS, wrapped, ...CHANGES]), flags)).toMatchObject({ hasEngine: false });
  },
  TIME,
);

describe.concurrent.skipIf(!hasTier)("the mark of a namespace", () => {
  test.each(FORMS)(
    "starts no engine for the members of built-in modules %s",
    async (_, head) => {
      const main = `${head} import * as net from "node:net"; import * as vm from "node:vm"; import * as zlib from "node:zlib";
      import * as named from "named"; import * as forwarded from "forwarded"; import { copy, wildcard } from "look";
      for (const ns of [net, vm, zlib, ${head ? "" : "named, forwarded"}]) (copy(ns), wildcard(ns));
      console.log(copy(named).own = 2);`;
      const named = 'export { BlockList } from "node:net"; export * from "node:zlib"; export const own = 1;';
      const packages = { look: COPY + BABEL, named, forwarded: 'module.exports = require("node:zlib");' };
      expect(await agrees(main, packages, PARTS)).toMatchObject({ hasEngine: false });
    },
    TIME,
  );
  test(
    "lets a closed program set __esModule",
    async () => {
      const main = `import { get } from "required"; import { look } from "look";
      console.log(look(get()), look(await import("cjs")));`;
      const look =
        'export const look = o => ((o.__esModule = true), Object.getOwnPropertyDescriptor(o, "db").writable);';
      expect(await agrees(main, { look })).toMatchObject({ isClosed: true });
    },
    TIME,
  );
  test(
    "leaves room for a symbol on one that is required",
    async () => {
      const look = `export function look(o, key = Symbol()) {
      o.__esModule = true;
      Object.defineProperty(o, key, { value: 1, enumerable: true });
      return [o[key], Object.isExtensible(o), ...[key, "db"].map(k => Object.getOwnPropertyDescriptor(o, k).writable)].join();
    }`;
      await agrees(
        'import { get } from "required"; import { look } from "look"; console.log(look(get()));',
        { look },
        PARTS,
      );
    },
    TIME,
  );
  describe.each([[[]], [PARTS]])("with %p", flags => {
    test(
      "lets a copy in a cycle get what comes later",
      async () => {
        await agrees(
          'import "barrel"; import { seen } from "member"; console.log(seen.data.db.port, seen.all.db.port, seen.db.port, seen.f = 2);',
          {
            look: COPY,
            barrel: `import "member"; export { default as data } from "data/index.json"; export * as all from "cjs";
          export { db } from "cjs"; export function f() {}`,
            member: 'import * as ns from "barrel"; import { copy } from "look"; export const seen = copy(ns);',
          },
          flags,
        );
      },
      TIME,
    );
    test(
      "keeps the variables of a required module live for Babel's helper",
      async () => {
        const main = `import * as ns from "esm"; import { get } from "required"; import { copy, wildcard } from "look";
        get(); const seen = wildcard(ns); ns.bump(); console.log(seen.count, copy(ns).db = 2);`;
        await agrees(main, { look: COPY + BABEL }, flags);
      },
      TIME,
    );
    test(
      "runs no getter of a CommonJS file again",
      async () => {
        const main = `import * as lazy from "lazy"; import * as named from "named"; import * as star from "star";
        import * as transpiled from "transpiled"; import { copy } from "look";
        for (const ns of [lazy, lazy, named, named, star, star, transpiled, transpiled]) copy(ns);
        console.log(lazy.count() <= 2, copy(lazy).count = 2);`;
        await agrees(
          main,
          {
            look: COPY,
            lazy: "let n = 0; module.exports = { get db() { return ++n; }, get missing() { throw new Error(); }, count: () => n };",
            ...Object.fromEntries(
              (["named", "star", "transpiled"] as const).map(name => [name, PACKAGES[name].replace('"cjs"', '"lazy"')]),
            ),
          },
          flags,
        );
      },
      TIME,
    );
  });
  test(
    "runs no getter again that is written in another way",
    async () => {
      const define = (fields: string) => `Object.defineProperty(exports, "id", { enumerable: true, ${fields} });`;
      const mark = 'Object.defineProperty(exports, "__esModule", { value: true });';
      const ways = [
        `const get = () => ++n; ${define("get")}`,
        `const d = {}; d.get = () => ++n; ${define("...d")}`,
        `${mark} module.exports = { get id() { return ++n; } };`,
        `${mark} const one = new (class { get id() { return ++n; } })(); ${define("get: function () { return one.id; }")}`,
        `${mark} Object.defineProperties(exports, Object.getOwnPropertyDescriptors({ get id() { return ++n; } }));`,
        `const all = { id: () => ++n }; for (const name in all) ${define("get: all[name]")}`,
        define("get(_) { return ++n; }"),
        define('["teg".split("").reverse().join("")]: () => ++n'),
        define('...Object.fromEntries([["get", () => ++n]])'),
      ];
      const uses = ways.map((_, n) => `import * as m${n} from "m${n}"; console.log(copy(m${n}) && copy(m${n}).id);`);
      const packages = Object.fromEntries(ways.map((way, n) => [`m${n}`, `let n = 0; ${way}`]));
      await agrees(`import { copy } from "look"; ${uses.join("\n")}`, { look: COPY, ...packages }, PARTS);
    },
    TIME,
  );
  test(
    "starts no engine for a getter that gives a global",
    async () => {
      const giving = (value: string) =>
        `Object.defineProperty(exports, "it", { enumerable: true, get: function () { return ${value}; } });`;
      const main = `import * as a from "a"; import * as b from "b"; import { copy } from "look";
      console.log(process.argv.length && [a, b].map(ns => Object.keys(copy(ns))).join());`;
      const packages = { look: COPY, a: giving("Bun.Transpiler"), b: giving("HTMLRewriter") };
      expect(await agrees(main, packages, OPEN)).toMatchObject({ hasEngine: false });
    },
    TIME,
  );
  test.each([
    ["", ""],
    [", with collections in between", "Bun.gc(true), "],
  ])(
    "lets the engine see an export in a cycle become undefined%s",
    async (_, first) => {
      const main = `import * as ns from "state"; import { look } from "look";
      for (const value of [1, undefined, 2]) (${first}ns.set(value), console.log(look(ns, "current")));`;
      const cycle = {
        state: 'import "user"; export let current; export const set = value => (current = value);',
        user: 'import { set } from "state"; globalThis.reset = () => set();',
      };
      await agrees(main, { ...cycle, ...looking([READS[4], IN_ENGINE[0]], VM) }, PARTS);
    },
    TIME,
  );
  test(
    "makes TypeScript's helper add no getter in parts",
    async () => {
      const look = `const ns = (exports.ns = require("esm"));
      function addsGetter(m, k) {
        var desc = Object.getOwnPropertyDescriptor(m, k);
        if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) return true;
        return false;
      }
      console.log(Object.getOwnPropertyDescriptor(ns, "db").writable, "BUN_STATIC_STATS" in process.env && addsGetter(ns, "db"));`;
      await agrees('import "look";', { look }, PARTS);
    },
    TIME,
  );
  test.each(FORMS)(
    "leaves no more to the start of a sealed program %s",
    async (_, head) => {
      async function leftWith(look: string) {
        using dir = directoryFor(
          `${head} import { loads } from "loads"; import { table } from "table"; import * as cjs from "cjs"; import { copy } from "look";
          Promise.all(loads.map(load => load())).then(all => console.log(table.size, [cjs, ...all].map(ns => copy(ns).db)));`,
          {
            look,
            "loads": 'export const loads = [() => import("esm"), () => import("star"), () => import("only-star")];',
            "only-star": 'export * from "cjs";',
            "table": "export const table = new Map([1, 2].map(n => [n, { n }]));",
          },
        );
        const flags = ["-o", "program", "--keep", "kept", ...SEALED];
        const build = await run(dir, bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", ...flags);
        expect(build).toMatchObject({ exitCode: 0 });
        return await Bun.file(join(`${dir}`, "kept/left.txt")).text();
      }
      expect(await leftWith(COPY)).toBe(await leftWith("export const copy = o => ({ ...o });"));
    },
    TIME,
  );
  test.each(FORMS)(
    "is only for one that is passed on in a program that could tell, %s",
    async (_, head) => {
      async function isMarked(use: string, look = COPY) {
        using dir = directoryFor(
          `${head} import * as ns from "esm"; import { copy } from "look"; console.log(copy({})); ${use}`,
          { look },
        );
        const script = `const { flatten } = await import(${JSON.stringify(join(import.meta.dir, "../src/bundle.ts"))});
        console.log((await flatten("main.js", true, {}, {})).source.includes("markNamespace"));`;
        const { stdout, stderr } = await run(dir, bunExe(), "-e", script);
        return stdout.trim() || stderr;
      }
      const reads = `console.log(ns[process.argv[2]], Object.keys(ns), { ...ns }); const { db } = await import("cjs");
      const named = await import("named"); import("star").then(m => m.a + named.db + db);`;
      expect([
        await isMarked("console.log(copy(ns));"),
        await isMarked("console.log(copy(ns));", "export const copy = o => ({ ...o });"),
        await isMarked(reads),
      ]).toEqual(["true", "false", "false"]);
    },
    TIME,
  );
});

test.skipIf(!hasTier)(
  "text that looks like the escape of no code point builds",
  async () => {
    const texts = ["abc\\u{110000}", "\\u{FFFFFFFF}", "\\u{XXXX}", "\\u{0000000041}"];
    await agrees(
      `import * as ns from "esm"; import { copy } from "look"; console.log(copy(ns).db, ${JSON.stringify(texts)});`,
      { look: COPY },
    );
  },
  TIME,
);

describe.concurrent.skipIf(!hasTier)("the descriptor of a built-in's member", () => {
  const look = `export const look = (ns, keys) => keys.map(key => {
    const d = Object.getOwnPropertyDescriptor(ns, key);
    return [key, d.writable, d.value === ns[key]].join();
  }).join(" ");`;
  for (const flags of [PARTS, SEALED]) {
    test(
      `has the value of one that is not loaded yet with ${flags.join(" ")}`,
      async () => {
        const main = `import * as fs from "node:fs"; import * as util from "node:util"; import * as self from "node:process";
        import { look } from "look";
        const seen = [look(fs, ["promises"]), look(util, ["promisify", "inspect"]), look(self, ["argv", "pid", "exitCode"])];
        console.log(seen.join(), self.pid === process.pid);`;
        expect(await agrees(main, { look }, flags)).toMatchObject({ hasEngine: false });
      },
      TIME,
    );
    test(
      `leaves one of the engine's for later with ${flags.join(" ")}`,
      async () => {
        const main = `import * as net from "node:net"; import * as vm from "node:vm"; import * as zlib from "node:zlib";
        import { copy } from "look";
        const [a, b, c] = [net, vm, zlib].map(copy);
        console.log(new a.SocketAddress().address, b.constants === vm.default.constants, typeof c.ZipFile);`;
        await agrees(main, { look: COPY }, flags);
      },
      TIME,
    );
  }
  for (const flags of [[], OPEN, PARTS])
    test.each(FORMS)(
      `has the value of one that a module exports again %s ${flags.join(" ")}`,
      async (_, head) => {
        const main = `${head} import * as named from "named"; import * as star from "star"; import { look } from "look";
        const both = () => look(named, ["join", "EOL"]) + look(star, ["sep", "resolve"]), early = both();
        console.log(early, process.argv.length && both());`;
        const named = 'export { join } from "node:path"; export { EOL } from "node:os";';
        await agrees(main, { look, named, star: 'export * from "node:path"; export const own = 1;' }, flags);
      },
      TIME,
    );
  test(
    "does not refuse the engine to a getter of the program",
    async () => {
      const main = `import fs, * as ns from "node:fs"; import { copy } from "look";
      let failures = 0;
      Object.defineProperty(fs, "Utf8Stream", { get() { try { return new Bun.Transpiler(); } catch { failures++; } } });
      console.log(typeof copy(ns).open, failures);`;
      await agrees(main, { look: COPY }, PARTS);
    },
    TIME,
  );
  test(
    "does not refuse the engine to such a getter behind a star",
    async () => {
      const main = `import os from "node:os"; import * as ns from "star"; import { copy } from "look";
      let failures = 0;
      Object.defineProperty(os, "EOL", { get() { try { return new Bun.Transpiler(); } catch { failures++; } } });
      console.log(copy(process.argv.length && ns).own, failures);`;
      await agrees(main, { look: COPY, star: 'export * from "node:os"; export const own = 1;' }, OPEN);
    },
    TIME,
  );
  test.each([
    [
      "esbuild",
      "Object.defineProperty(to, k, { get: () => m[k], enumerable: !(d = describe(m, k)) || d.enumerable });",
    ],
    [
      "Rollup",
      "d = Object.getOwnPropertyDescriptor(m, k); Object.defineProperty(to, k, d.get ? d : { get: () => m[k] });",
    ],
    [
      "TypeScript",
      `d = Object.getOwnPropertyDescriptor(m, k);
      if (!d || ("get" in d ? !m.__esModule : d.writable)) d = { get: () => m[k] };
      Object.defineProperty(to, k, d);`,
    ],
  ])(
    "does not end the build's run in the helper of %s",
    async (_, step) => {
      const main = `import * as ns from "star"; import { copy, one } from "look";
      const text = ["made", copy(ns).own, "early"].join("-");
      console.log(process.argv.length && text, one);`;
      const look = `var describe = Object.getOwnPropertyDescriptor;
      export const one = Object.getOwnPropertyDescriptor([1], 0).value;
      export function copy(m) { var to = {}, d; for (const k of Object.keys(m)) { ${step} } return to; }`;
      using dir = directoryFor(main, { look, star: 'export * from "node:fs"; export const own = 1;' });
      const build = await run(dir, bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", "-o", "program");
      expect(build).toMatchObject({ exitCode: 0 });
      expect(await run(dir, "./program")).toEqual({ stdout: "made-1-early 1\n", stderr: "", exitCode: 0 });
      expect(Buffer.from(await Bun.file(join(`${dir}`, "program")).arrayBuffer()).includes("made-1-early")).toBe(true);
    },
    TIME,
  );
  test.each(FORMS)(
    "keeps a copy of exports prebuilt %s",
    async (_, head) => {
      const main = `${head} import { copied } from "user"; console.log(typeof copied.promises);`;
      const user = 'import * as ns from "named"; import { copy } from "look"; export const copied = copy(ns);';
      async function leftWith(look: string) {
        using dir = directoryFor(main, { look, user, named: 'export { promises } from "node:fs";' });
        const flags = ["-o", "program", "--keep", "kept", ...SEALED];
        expect(await run(dir, bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", ...flags)).toMatchObject({
          exitCode: 0,
        });
        return await Bun.file(join(`${dir}`, "kept/left.txt")).text();
      }
      expect(await leftWith(COPY)).toBe(await leftWith("export const copy = o => Object.keys(o);"));
    },
    TIME,
  );
});
