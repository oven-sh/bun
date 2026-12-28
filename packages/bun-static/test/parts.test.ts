import { describe, expect, test } from "bun:test";
import { basename, join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import operators from "./parts/operators";
import * as surprises from "./parts/surprises";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const build = (directory: string, ...flags: string[]) =>
  run(bunExe(), join(import.meta.dir, "../cli.ts"), `${directory}/main.js`, "-o", `${directory}/main`, ...flags);

/** With fast paths everywhere, with none, and where the profile has them. Only the last reuses memory. */
async function agrees(files: Record<string, string>, ...more: string[]) {
  using directory = tempDir("bun-static-parts", files);
  const expected = await run(bunExe(), `${directory}/main.js`);
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  const profile = `${directory}/profile`;
  for (const flags of [
    ["--check", "--without", "inference"],
    ["--check", "--record", profile],
    ["--profile", profile],
  ]) {
    expect(await build(directory, ...flags, ...more)).toMatchObject({
      stdout: expect.stringContaining("compiled in parts"),
      exitCode: 0,
    });
    expect(await run(`${directory}/main`)).toEqual(expected);
  }
}

const layouts = await Bun.file(join(import.meta.dir, "parts/layouts.js")).text();
const data = await Bun.file(join(import.meta.dir, "parts/data.js")).text();
const shortcuts = await Bun.file(join(import.meta.dir, "parts/shortcuts.js")).text();

/** Not maxRSS, which starts at what the runner of the tests had. */
const STAYS_SMALL = `parseInt(require("node:fs").readFileSync("/proc/self/status", "latin1").split("VmHWM:")[1]) < ${isASAN ? 900e3 : 400e3}`;

describe.concurrent.skipIf(!hasTier)("compilation in parts", () => {
  test("frames", async () => agrees({ "main.js": await Bun.file(join(import.meta.dir, "parts/frames.js")).text() }));

  test("functions that are emitted before the facts and after them share their data, with any number of threads", async () => {
    const pair = (n: number) => `
      let count${n} = 0;
      function warm${n}(o) { count${n}++; return { key${n}: o.x + "text${n}", found: /x${n}/.test(o.x), next: cold${n} }; }
      function cold${n}(x) { count${n}++; return [warm${n}({ y: 0, x }).key${n} === x + "text${n}", count${n}, /x${n}/.test(x)]; }
      for (let k = 0; k < ${n}; k++) all[${n}] = warm${n}({ x: k });
      /* ${" ".repeat(4000)} */`;
    const text = Array.from({ length: 300 }, (_, n) => pair(n)).join("\n");
    using directory = tempDir("bun-static-parts", {
      "main.js": `// @bun\nconst all = [];${text}\nif (process.argv[2]) console.log(all.map(o => o.next("x12")).join());`,
    });
    // Otherwise the executable has the name of a temporary directory.
    const flags = ["--sealed", "--no-bundle", "--no-function-source"];
    const recording = await build(directory, ...flags, "--record", `${directory}/profile`);
    expect(recording).toMatchObject({ stderr: "", exitCode: 0 });
    await run(`${directory}/main`);
    const [expected, hashes] = [await run(bunExe(), `${directory}/main.js`, "all"), [] as unknown[]];
    const command = [bunExe(), join(import.meta.dir, "../cli.ts"), `${directory}/main.js`, "-o", `${directory}/main`];
    command.push(...flags, "--profile", `${directory}/profile`);
    const [, core] = /Cpus_allowed_list:\s*(\d+)/.exec(await Bun.file("/proc/self/status").text())!;
    for (const cmd of [command, ["taskset", "-c", core, ...command], [...command, "--without", "overlap"]]) {
      expect(await run(...cmd)).toMatchObject({ exitCode: 0 });
      expect(await run(`${directory}/main`, "all")).toEqual(expected);
      hashes.push(Bun.hash(await Bun.file(`${directory}/main`).bytes()));
    }
    expect(hashes[1]).toBe(hashes[0]);
  });

  const guessed = [
    "loops",
    "numbers",
    "inlined",
    "limits",
    "scalars",
    "effects",
    "structs",
    "lookups",
    "forged",
    "members",
  ].flatMap(
    name =>
      [
        [name, []],
        [name, ["--sealed"]],
        [name, ["--sealed", "--with", "records"]],
      ] as [string, string[]][],
  );
  test.each(guessed)("%s that surprise the profile %p", async (name, flags) => {
    using directory = tempDir("bun-static-parts", {
      "main.js": await Bun.file(join(import.meta.dir, `parts/${name}.js`)).text(),
    });
    await build(directory, ...flags, "--record", `${directory}/profile`);
    expect(await run(`${directory}/main`)).toMatchObject({ stderr: "", exitCode: 0 });
    const expected = await run(bunExe(), `${directory}/main.js`, "all");
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    for (const more of [
      ["--profile", `${directory}/profile`],
      ["--without", "inference"],
    ]) {
      expect(await build(directory, ...flags, ...more)).toMatchObject({ exitCode: 0 });
      expect(await run(`${directory}/main`, "all")).toEqual(expected);
    }
  });

  test("functions that cost nothing are not inlined without end", async () => {
    const level = (n: number) => `function f${n}(x) { ${`x = f${n - 1}(x); `.repeat(14)}return x; }`;
    const levels = [1, 2, 3, 4, 5, 6].map(level).join("\n");
    await agrees({ "main.js": `function f0(x) { return x; }\n${levels}\nconsole.log(f6(process.argv.length));` });
  });

  test("copies", async () => agrees({ "main.js": await Bun.file(join(import.meta.dir, "parts/copies.js")).text() }));

  test("bound functions", async () =>
    agrees({ "main.js": await Bun.file(join(import.meta.dir, "parts/bound.js")).text() }));

  test("built-ins", async () =>
    agrees({ "main.js": await Bun.file(join(import.meta.dir, "parts/builtins.js")).text() }));

  test("objects in frames and in the region", async () =>
    agrees({ "main.js": await Bun.file(join(import.meta.dir, "parts/storage.js")).text() }, "--sealed"));

  test("objects that are kept in roundabout ways", async () =>
    agrees({ "main.js": await Bun.file(join(import.meta.dir, "parts/borrows.js")).text() }, "--sealed", "--check"));

  test("beside the engine", async () =>
    agrees({ "main.js": await Bun.file(join(import.meta.dir, "parts/engine.js")).text() }));

  test("the engine's requests inherit no elements", async () => {
    const files = { "main.js": await Bun.file(join(import.meta.dir, "parts/inherited.js")).text() };
    await agrees(files);
    await agrees(files, "--without", "inference,system");
  });

  test.each(["views", "imports"])("%s start the engine only for what is unusual", async name => {
    using directory = tempDir("bun-static-parts", {
      "main.js": await Bun.file(join(import.meta.dir, `parts/${name}.js`)).text(),
      "copier.cjs": `
        var define = Object.defineProperty;
        var describe = Object.getOwnPropertyDescriptor;
        var namesOf = Object.getOwnPropertyNames;
        module.exports = (from, to = {}, desc) => {
          for (let key of namesOf(from))
            define(to, key, { get: () => from[key], enumerable: !(desc = describe(from, key)) || desc.enumerable });
          return to;
        };`,
    });
    await build(directory, "--without", "inference", "--check");
    for (const args of [[], ["unusual"]])
      expect(await run(`${directory}/main`, ...args)).toEqual(await run(bunExe(), `${directory}/main.js`, ...args));
    expect((await run("env", "BUN_STATIC_STATS=1", `${directory}/main`)).stderr).not.toContain("starting the engine");
  });

  test("a count that overflows is no leak", async () => {
    using directory = tempDir("bun-static-parts", { "main.js": `console.log(Array(3e5).fill({}).length);` });
    await build(directory, "--without", "inference", "--check");
    expect(await run(`${directory}/main`)).toEqual({ stdout: "300000\n", stderr: "", exitCode: 0 });
  });

  test("errors that nothing catches", async () => {
    using directory = tempDir("bun-static-parts", {
      "main.js": `
        export const controller = new AbortController();
        process.on("uncaughtExceptionMonitor", (error, origin) => console.log(error, origin));
        if (process.argv[2]) throw 1;
        controller.signal.onabort = () => { throw 2; };
        controller.abort();
        reportError(3);
        console.log("goes on");`,
    });
    await build(directory, "--without", "inference");
    for (const args of [[], ["throw"]]) {
      const { stdout } = await run(bunExe(), `${directory}/main.js`, ...args);
      expect(await run(`${directory}/main`, ...args)).toMatchObject({ stdout, exitCode: 1 });
    }
  });

  test("no paths of the build without the source", async () => {
    using directory = tempDir("bun-static-parts", {
      "main.js": `import { stack } from "./lib/stack.js";\nconsole.log(stack().includes(import.meta.path), stack());`,
      "lib/stack.js": `export const stack = () => new Error().stack.replace(/:\\d+/g, "");`,
    });
    await build(directory, "--without", "inference", "--no-function-source");
    expect(Buffer.from(await Bun.file(`${directory}/main`).arrayBuffer()).includes(basename(`${directory}`))).toBe(
      false,
    );
    expect((await run(`${directory}/main`)).stdout).toBe(
      "true Error\n    at stack (/$bunfs/root/lib/stack.js)\n    at /$bunfs/root/main.js\n",
    );
  });

  test.if(process.arch === "arm64")("calls that are out of reach", async () => {
    using directory = tempDir("bun-static-parts", {});
    const [source, output] = [join(import.meta.dir, "parts/frames.js"), `${directory}/main`];
    const command = [bunExe(), join(import.meta.dir, "../cli.ts"), source, "-o", output, "--without", "inference"];
    expect(await run("env", "BUN_STATIC_REACH=4096", ...command)).toMatchObject({ exitCode: 0 });
    expect(await run(output)).toEqual(await run(bunExe(), source));
  });

  test("without the source", async () => {
    using directory = tempDir("bun-static-parts", {
      "main.js": `function add(hiddenName) { return hiddenName.a + 1; }
        console.log(String(add), add({ a: 1 }));
        try { add(); } catch (e) { console.log(e.message, /at add .*:\\d+:\\d+/.test(e.stack)); }
        for (const name of process.argv.slice(2)) await import(name).then(() => console.log("loaded"), e => console.log(e.code));`,
      "other.js": "",
    });
    expect(await build(directory, "--without", "inference", "--no-function-source")).toMatchObject({ exitCode: 0 });
    expect(Buffer.from(await Bun.file(`${directory}/main`).arrayBuffer()).includes("hiddenName")).toBe(false);
    expect(await run(`${directory}/main`, "node:dgram", `${directory}/other.js`)).toEqual({
      stdout: "function add() { [native code] } 2\nundefined is not an object true\nloaded\nERR_MODULE_NOT_FOUND\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.each(Object.entries({ ...surprises, layouts, shortcuts, data }))(
    "%s that the profile has not seen",
    async (_, source) => {
      using directory = tempDir("bun-static-parts", { "main.js": source });
      const expected = await run(bunExe(), `${directory}/main.js`, "all");
      expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
      expect(await build(directory, "--sealed", "--record", `${directory}/profile`)).toMatchObject({ exitCode: 0 });
      await run(`${directory}/main`);
      for (const flags of [["--check"], []]) {
        expect(await build(directory, ...flags, "--sealed", "--profile", `${directory}/profile`)).toMatchObject({
          exitCode: 0,
        });
        expect(await run(`${directory}/main`, "all")).toEqual(expected);
      }
    },
  );

  test("a sealed program can change the attributes of methods", async () =>
    agrees({ "main.js": await Bun.file(join(import.meta.dir, "parts/attributes.js")).text() }, "--sealed"));

  test("a sealed program cannot change built-ins", async () => {
    const refused = [
      "Array.prototype.map = f",
      "delete Map.prototype.get",
      "Object.defineProperty(String.prototype, 'trim', { get: f })",
      "Object.assign(JSON, { parse: f })",
      "Reflect.set(Math, 'max', f)",
      "globalThis.Set = f",
      "globalThis.Error = f",
      "globalThis.globalThis = f",
      "Object.defineProperty(Error, Symbol.hasInstance, { value: f })",
      "globalThis.parseInt = f",
      "Date.parse = f",
      "Array.prototype.then = f",
      "Object.getPrototypeOf([]).unseen = f",
      "Object.defineProperty(String.prototype, 'red', { get: f })",
      "Object.prototype.extra = f",
      "({}).hasOwnProperty.call = f",
      "({}).toString.prototype = f",
      "({}).valueOf[Symbol.toPrimitive] = f",
      "Object.added = 1; Object.keys = f",
      "Object.added = 2; Object.__defineGetter__('added', f)",
      "Error.captureStackTrace(Object.prototype)",
      "RegExp.prototype.__defineGetter__('test', f)",
      "Object.defineProperty(Array, Symbol.species, { writable: true })",
      "Error.captureStackTrace(Object.prototype)",
      "Reflect.set(require('fs').statSync('/', { bigint: true }), 'atime', f, Object.prototype)",
    ];
    const allowed = [
      "Array.extra = f",
      "Date.now = f",
      "BigInt.prototype.toJSON = f",
      "Object.defineProperty(Function.prototype, 'twice', { value: f })",
      "TypeError.stackTraceLimit = Error.stackTraceLimit = 20",
      "Math.max = Math.max",
      "Object.freeze(Set.prototype)",
      "Object.defineProperty(Math, 'min', { writable: false })",
      "Object.defineProperty(Map.prototype, 'size', { configurable: false })",
      "Error.prototype.toJSON = f",
    ];
    using directory = tempDir("bun-static-parts", {
      "main.js": `export const f = () => 1;
        ${[...refused, ...allowed].map(code => `try { ${code}; console.log("done"); } catch (e) { console.log(/sealed/.test(e)); }`).join("\n")}`,
    });
    const stdout = "true\n".repeat(refused.length) + "done\n".repeat(allowed.length);
    for (const flags of [[], ["--without", "system"]]) {
      expect(await build(directory, "--sealed", ...flags)).toMatchObject({ exitCode: 0 });
      expect(await run(`${directory}/main`)).toEqual({ stdout, stderr: "", exitCode: 0 });
    }
  });

  test("nor what their models rely on", async () => {
    using directory = tempDir("bun-static-parts", {
      "main.js": await Bun.file(import.meta.dir + "/parts/refused.js").text(),
    });
    expect(await build(directory, "--sealed")).toMatchObject({ exitCode: 0 });
    expect(await run(directory + "/main")).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  });

  test("but it can count the words that an object inherits", async () =>
    agrees({ "main.js": await Bun.file(join(import.meta.dir, "parts/tallies.js")).text() }, "--sealed"));

  test("guesses of a profile that turn out wrong", async () => {
    const main = await Bun.file(join(import.meta.dir, "parts/guesses.js")).text();
    using directory = tempDir("bun-static-parts", { "main.js": main });
    const expected = await run(bunExe(), `${directory}/main.js`);
    await build(directory, "--record", `${directory}/profile`);
    expect(await run(`${directory}/main`, "train")).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    for (const flags of [["--check"], []]) {
      expect(await build(directory, ...flags, "--profile", `${directory}/profile`)).toMatchObject({ exitCode: 0 });
      expect(await run(`${directory}/main`)).toEqual({ ...expected, exitCode: 0 });
    }
  });

  test("fake timers are the program's, and not the library's", () =>
    agrees({
      "main.js": `import { exec } from "node:child_process";
        const { jest } = Bun.jest();
        jest.useFakeTimers();
        setInterval(console.log, 40000, "tick");
        clearTimeout(setTimeout(console.log, 1, "cleared"));
        jest.advanceTimersByTime(100000);
        console.log((await new Promise(resolve => exec("exec sleep 1000", { timeout: 1 }, resolve))).signal);
        jest.useRealTimers();
        setTimeout(console.log, 1, "real");`,
    }));

  test("the engine asks a method that is stored on a BlockList", () =>
    agrees({
      "main.js": `import { createSocket } from "node:dgram";
        import { BlockList } from "node:net";
        const list = new BlockList(), socket = createSocket({ type: "udp4", sendBlockList: list });
        list.check = address => !BlockList.prototype.check.call(list, address);
        socket.send("a", 9, "127.0.0.1", error => (console.log(error?.code), socket.close()));`,
    }));

  test("operators", () => agrees({ "main.js": operators }));

  test("top-level variables", () =>
    agrees({
      "main.js": `var early = later, later = 1, table = { list: [1, 2, 3, 4, 5] }, { a, b = a } = { a: 2 };
        class Lazy { static self() { return Lazy; } }
        function swapped() { return swapped; }
        const first = swapped, peek = () => [late, typeof hoisted];
        try { peek(); } catch (e) { console.log(e.name, (() => text)()); }
        var text = "set"; const late = [process.argv.length];
        for (var i = 0, made = []; i < 2; i++) { let own = i; made.push(() => own, (() => () => 0)()); }
        swapped = 7; table.list.push(6);
        function hoisted() { return (s => s)\`é\${0}\`; }
        await 0;
        console.log(early, b, first(), table.list.length, Lazy.self() === Lazy, Lazy.name, peek().join(), made[0](), made[1] === made[3], hoisted() === hoisted());`,
    }));

  test("pure statements of a module wait for their first use", () =>
    agrees({
      "main.js": `const a = require("./a.js");
        a.table.push(4), a.bump();
        console.log(JSON.stringify([a.seen, a.copy, a.holder, a.counted, a.box, a.made(), a.words.has("x-2"), a.pattern.source, new a.Failure("m") instanceof Error]));
        for (const n of [1, 2]) try { require("./fails.js"); } catch (e) { console.log(JSON.stringify(e())); }`,
      "a.js": `import { seen } from "./b.js";
        export { seen };
        export function peek() { return [typeof early, typeof table, typeof late]; }
        export var early = new Set();
        seen.push(peek());
        export var table = [1, { size: 2 * 3 }, new Map()], late = new Map([[1, table]]);
        seen.push(peek());
        let count = seen.length;
        export const bump = () => count++, copy = [...table], holder = { table }, counted = { count };
        class Box { items = new Set(); constructor(x) { this.x = x; } }
        function once(f) { let known; return () => (known ??= f()); }
        const name = ["x", 2].join("-");
        export const box = new Box(table), made = once(() => count), words = new Set([name]), pattern = new RegExp(/a/.source + name);
        export class Failure extends Error {}`,
      "b.js": `import { peek } from "./a.js"; export const seen = [peek()];`,
      "fails.js": `var before = new Set(); (() => { throw () => [typeof before, typeof after]; })(); var after = new Set(); export {};`,
    }));

  test("a weak entry goes with its key, even in a cycle through its value or the engine", async () => {
    using directory = tempDir("bun-static-parts", {
      "main.js": `const table = new WeakMap(), first = {};
        let last = first;
        const links = Array.from({ length: 500 }, (_, n) => [last, (last = { n })]);
        while (links.length) table.set(...links.splice((links.length * 0.618) % 1 * links.length, 1)[0]);
        last = undefined;
        for (let n = 0; n < 20000; n++) {
          const key = n % 2 ? {} : new Response(), value = { key, bytes: new Uint8Array(50000).fill(1) };
          table.set(key, (key.value = value));
          if (n % 100 === 0) await new Promise(setImmediate);
        }
        for (last = first; table.has(last); ) last = table.get(last);
        console.log(last.n, ${STAYS_SMALL});`,
    });
    expect(await build(directory, "--without", "inference")).toMatchObject({ exitCode: 0 });
    expect(await run(`${directory}/main`)).toEqual({ stdout: "499 true\n", stderr: "", exitCode: 0 });
  });

  test("blocks that other runs have needed, or none", async () => {
    using directory = tempDir("bun-static-parts", {
      "main.js": await Bun.file(join(import.meta.dir, "parts/pieces.js")).text(),
    });
    expect(await build(directory, "--record", `${directory}/profile`)).toMatchObject({ exitCode: 0 });
    // More runs than there are lanes, and at the same time.
    await Promise.all(
      Array.from({ length: 70 }, (_, n) => run(`${directory}/main`, `${[0, 0, 0, 1, 1, 3, 4][n % 7]}`)),
    );
    const flags = ["--profile", `${directory}/profile`, "--keep", `${directory}/kept`];
    expect(await build(directory, ...flags)).toMatchObject({ exitCode: 0 });
    const symbols = await Bun.file(`${directory}/kept/perf.map`).text();
    for (const name of ["guarded", "sums", "steps", "traced"])
      expect(symbols.split(` ${name}@`).length).toBeGreaterThan(name === "steps" ? 3 : 2);
    const modes = Array.from({ length: 32 }, (_, n) => `${n}`);
    const expected = await run(bunExe(), `${directory}/main.js`, ...modes);
    expect(await run(`${directory}/main`, ...modes)).toEqual(expected);
    if (process.arch !== "arm64") return;
    const command = [bunExe(), join(import.meta.dir, "../cli.ts"), `${directory}/main.js`, "-o", `${directory}/main`];
    expect(await run("env", "BUN_STATIC_REACH=4096", ...command, ...flags)).toMatchObject({ exitCode: 0 });
    expect(await run(`${directory}/main`, ...modes)).toEqual(expected);
  });

  test("functions are laid out in the order of their last calls", async () => {
    using directory = tempDir("bun-static-parts", {
      "main.js": `const all = { ant() {}, bee() {}, cat() {}, dog() {} };
        for (const name of process.argv.slice(2)) all[name]();`,
    });
    expect(await build(directory, "--record", `${directory}/profile`)).toMatchObject({ exitCode: 0 });
    await run(`${directory}/main`, "ant", "bee", "cat", "dog");
    await run(`${directory}/main`, "bee", "cat", "ant", "dog", "bee");
    for (const flags of [[`${directory}/profile`, "--save-profile", `${directory}/saved`], [`${directory}/saved`]]) {
      expect(await build(directory, "--keep", `${directory}/kept`, "--profile", ...flags)).toMatchObject({
        exitCode: 0,
      });
      const symbols = await Bun.file(`${directory}/kept/perf.map`).text();
      expect<unknown>(symbols.match(/\b(ant|bee|cat|dog)(?=@)/g)).toEqual(["cat", "ant", "dog", "bee"]);
    }
  });

  test("a handler is never at the start of a piece", async () => {
    const { split } = await import("../src/parts/split");
    const { X64 } = await import("../src/parts/x64");
    const callAndReturn = [...Array(100).fill(0x90), 0xe8, 0, 0, 0, 0, 0xc3];
    // A branch to the return at the end, a handler, and a call with that handler.
    const code = [0x0f, 0x84, 211, 0, 0, 0, ...callAndReturn.slice(0, -1), ...callAndReturn, 0xc3];
    const fixups = Uint32Array.of(111, 1, 1, 0, 216, 1, 1, 6);
    const whole = { group: 0, alignment: 1, code: Uint8Array.from(code), fixups };
    const pieces = split(whole, note => note, Uint8Array.of(4, 2, 1), X64);
    expect(pieces.length).toBe(2);
    expect(pieces[1].fixups[7]).toBeGreaterThan(0);
  });

  test("a handler is never at the start of a piece once the NOPs of ARM64 are gone", async () => {
    const { split } = await import("../src/parts/split");
    const { ARM64 } = await import("../src/parts/arm64");
    const [B_EQ, NOP, ADD, BL, RET] = [0x54000000, 0xd503201f, 0x91000400, 0x94000000, 0xd65f03c0];
    // The call is in its own handler, which follows a block with only a NOP.
    const words = Uint32Array.of(B_EQ | (44 << 5), NOP, ...Array(40).fill(ADD), BL, RET, RET);
    const whole = { group: 0, alignment: 4, code: new Uint8Array(words.buffer), fixups: Uint32Array.of(172, 1, 1, 8) };
    const pieces = split(whole, note => note, Uint8Array.of(4, 2, 1), ARM64);
    expect(pieces.length).toBe(2);
    expect(pieces[1].fixups[3]).toBeGreaterThan(0);
  });

  test("garbage does not pile up behind small cycles, weak references or a registry", async () => {
    using directory = tempDir("bun-static-parts", {
      "main.js": `const text = "x".repeat(4e6), kept = [];
        const cycle = held => { const o = { self: null, held }; o.self = o; };
        // These leave long lists of free cells.
        for (let n = 0; n < 2e5; n++) kept.push({ self: null, held: Buffer.from("a") });
        for (let n = 0; n < kept.length; n++) if (n % 500) kept[n] = 0;
        Bun.gc(true);
        for (const make of [Buffer.from, JSON.stringify]) for (let n = 0; n < 1000; n++) cycle(make(text));
        for (let n = 0; n < 2000; n++) new WeakRef(new Uint8Array(4e6).fill(1)), await new Promise(setImmediate);
        const registry = new FinalizationRegistry(() => {});
        for (let n = 0; n < 8e6; n++) registry.register({}, "held " + n), n % 100 || (await new Promise(setImmediate));
        console.log(kept.length, ${STAYS_SMALL});`,
    });
    expect(await build(directory, "--without", "inference")).toMatchObject({ exitCode: 0 });
    expect(await run(`${directory}/main`)).toEqual({ stdout: "200000 true\n", stderr: "", exitCode: 0 });
  });

  test("a program that waits gives memory back", async () => {
    using directory = tempDir("bun-static-parts", {
      "main.js": `const held = [], kept = [];
        function fill() {
          for (let n = 0; n < 2000; n++) {
            const o = { bytes: new Uint8Array(60000).fill(n) };
            (n % 100 ? held : kept).push((o.self = o));
          }
        }
        fill();
        const peak = process.memoryUsage.rss();
        held.length = 0;
        while (process.memoryUsage.rss() > peak - 80e6) await new Promise(done => setTimeout(done, 500));
        fill();
        console.log(kept.every((o, n) => o.self.bytes.every(byte => byte === ((100 * n) % 2000) % 256)));`,
    });
    expect(await build(directory, "--without", "inference")).toMatchObject({ exitCode: 0 });
    expect(await run(`${directory}/main`)).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
  });

  test("modules run once, when they are first needed", () =>
    agrees({
      "main.js": `import { sep, join } from "node:path";
        console.log("main", join(sep, "a"));
        for (const n of [1, 2]) {
          const m = await import("./counter.js");
          console.log(m.next(), m.count, require("./common.cjs").next(), await import("./fails.js").catch(e => e.message));
        }`,
      "counter.js": `console.log("counter"); export let count = 0; export const next = () => ++count;`,
      "common.cjs": `let n = 10; function next() { return ++n; } exports.next = next;`,
      "fails.js": `console.log("fails"); export {}; throw new Error("failed");`,
    }));

  test("a pattern is checked when it is made, and compiled when it is used", () =>
    agrees({
      "main.js": `const make = (...parts) => new RegExp(parts.join("|"), "gi");
        try { make("(", "a"); } catch (e) { console.log(e.name); }
        console.log(make("x").source, "One two 3".replace(make("(?<first>o)ne", "TW?O", "[0-9]"), (...found) => found.length));`,
    }));

  test("the short cuts of built-ins, and text of both widths", () =>
    agrees({
      "main.js": `const alphabets = ["ab", "abcdefgé\\n\\"", "abcdefg€\\\\", "aaaaaaab\\ud83d\\ude00"];
        let seed = 1, hash = 0;
        const below = n => (seed = (seed * 48271) % 2147483647) % n;
        const text = (length, from = alphabets[below(4)]) => Array.from({ length }, () => from[below(from.length)]).join("");
        for (let n = 0; n < 5000; n++) {
          const [s, part, at] = [text(below(50)), text(below(4)), [undefined, below(60), -1, NaN, 2.5, "3", null][below(7)]];
          const found = [s, part, s.indexOf(part, at), s.lastIndexOf(part, at), s.startsWith(part, at), s.isWellFormed(), s.codePointAt(at), Buffer.from(s).toString("hex")];
          for (const c of JSON.stringify(found)) hash = (hash * 31 + c.charCodeAt(0)) | 0;
        }
        const handler = Object.create(null), proxy = new Proxy({ get self() { return this; } }, handler);
        console.log(hash, proxy.self === proxy, ((handler.get = () => 1), proxy.self));`,
    }));

  test("a search in a Buffer takes an encoding after its end", () =>
    agrees({
      "main.js": `const bytes = Buffer.from("6162 ab 6162");
        for (const name of ["indexOf", "lastIndexOf", "includes"])
          console.log([undefined, 0, 6.5, Infinity].map(start => bytes[name]("6162", start, undefined, "hex")).join());`,
    }));

  test("a parsed string is not taken for a narrow one that is almost the same", () =>
    agrees({
      "main.js": `const texts = Array.from({ length: 600 }, (_, n) => ("x".repeat(n / 4) + "xyx\u0178"[n % 4]).padEnd(150, "x"));
        console.log(JSON.parse(JSON.stringify(texts)).filter((text, n) => text !== texts[n]).length);`,
    }));

  test("a string outlives its slices", () =>
    agrees({
      "main.js": `const count = text => text.split("\\n").length;
        function f() {
          const text = ("x".repeat(40) + "\\n").repeat(20000);
          count(text);
          for (let i = 0; i < 30000; i++) globalThis.sink = "z".repeat(60) + (i % 10);
          console.log(text.length, text[0]);
        }
        f();`,
    }));

  test("the end of a part, and what is put off, cannot be seen", () =>
    agrees({
      "main.js": `import path, { basename } from "node:path";
        import * as lib from "./lib.js";
        class A { static x = late; } var late = 5;
        for (const key of ["basename"]) path[key] = name => basename(name) + "!";
        Object.prototype.extra = () => {};
        await 0;
        queueMicrotask(() => console.log(config.size, "${"padding".repeat(200)}".length));
        const config = new Map();
        function inner(o) { let x = 0; try { o.missing.m((x = 1)); } catch (e) { return [x, /at inner/.test(e.stack)].join(); } }
        console.log(A.x, path.basename("a/b"), Object.keys(lib).join(), inner({}), String(new RegExp("a/[/]\\\\/\\n" + config.size)));`,
      "lib.js": "export const a = 1;",
    }));

  test("frames and caches let go of what is dead", async () => {
    // Each of the three is more than the heap holds.
    using directory = tempDir("bun-static-parts", {
      "main.js": `const [gate, kept] = [new Promise(() => {}), []];
        async function job(bytes) { const { length } = bytes; await gate; return length; }
        function* steps() { const bytes = new Uint8Array(4e6); yield 1; yield bytes.length; }
        function made(bytes) { return new (class { m() { return bytes; } })().m(); }
        for (let i = 0; i < 1000; i++) job(new Uint8Array(4e6)), kept.push(steps()), [...kept[i]], made(new Uint8Array(4e6));
        async function long(list) { ${"for (const x of list) await x;".repeat(600)} }
        console.log(kept.length, await long([1]));`,
    });
    expect(await build(directory, "--without", "inference")).toMatchObject({ exitCode: 0 });
    expect(await run(`${directory}/main`)).toEqual({ stdout: "1000 undefined\n", stderr: "", exitCode: 0 });
  });

  test("a closure does not copy very many variables", async () => {
    const names = (prefix: string) => Array.from({ length: 150 }, (_, n) => prefix + n);
    const blocks = [..."abcdefg"].map(names);
    using directory = tempDir("bun-static-parts", {
      "main.js": `const often = (${blocks[0]}) => n => () => [n, ${blocks[0]}];
        function nested(list) {
          ${blocks.map(some => `{ const [${some}] = list;`).join("")} return () => [${blocks}]; ${"}".repeat(7)}
        }
        const kept = Array.from({ length: 1e6 }, often());
        console.log(kept[7]().length, nested(kept)().length, ${STAYS_SMALL});`,
    });
    expect(await build(directory, "--without", "inference")).toMatchObject({ exitCode: 0 });
    expect(await run(`${directory}/main`)).toEqual({ stdout: "151 1050 true\n", stderr: "", exitCode: 0 });
  });

  test.each([30, 400])("closures share %d variables", count => {
    const each = (text: (n: number) => string) => Array.from({ length: count }, (_, n) => text(n)).join();
    return agrees({
      "main.js": `async function* steps() {
          globalThis.read = () => [${each(n => "v" + n)}].join();
          try { read(); } catch (error) { yield error.name; }
          const fixed = [await 1];
          yield (globalThis.other = () => fixed.length ? fixed[0] : v0)();
          let ${each(n => `v${n} = ${n % 50 ? n : "await 'a'"}`)};
          for (const change of [${each(n => (n % 3 ? `() => v${n}` : `() => (v${n} += v${n >> 1})`))}]) yield change();
          v1 = {}, yield read();
        }
        for await (const step of steps()) console.log(step);`,
    });
  });

  test("a large program is compiled in parts by itself", async () => {
    const functions = Array.from(
      { length: 30000 },
      (_, n) => `function f${n}(o) { o.total += ${n}; return o.total % 2 ? o : f${n >> 1}(o); }`,
    );
    using directory = tempDir("bun-static-parts", {
      "main.js": `${functions.join("\n")}\nconsole.log(f29998({ total: process.argv.length }).total);`,
    });
    expect((await build(directory)).stdout).toContain("compiled in parts");
    expect(await run(`${directory}/main`)).toEqual(await run(bunExe(), `${directory}/main.js`));
  });

  test("the profile of another program is refused", async () => {
    using directory = tempDir("bun-static-parts", { "main.js": "console.log(1);" });
    await build(directory, "--record", `${directory}/profile`);
    await Bun.write(`${directory}/main.js`, "console.log(2);");
    expect(await build(directory, "--profile", `${directory}/profile`)).toMatchObject({
      stderr: expect.stringContaining("not a profile"),
      exitCode: 1,
    });
  });
});
