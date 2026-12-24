// What "bun run build" makes must not show in a program, and must not be used once it is stale.
// The exception is that a copied engine has more built-in modules. See README.md.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { isWhole, seal } from "../src/dist";
import { plant } from "./plant";
import { hasTier, targetsASAN } from "./tier";

const PACKAGE = join(import.meta.dir, "..");

describe.concurrent.skipIf(!hasTier)("dist", () => {
  let dist: ReturnType<typeof tempDir>;
  async function run(cwd: string, cmd: string[], variables = {}) {
    const env = { ...bunEnv, BUN_STATIC_DIST: String(dist), ...variables };
    await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  async function build(cwd: string, flags: string[] = [], variables = {}) {
    const cmd = [bunExe(), join(PACKAGE, "cli.ts"), "main.mjs", "-o", "main", ...flags];
    const { stdout, stderr, exitCode } = await run(cwd, cmd, { BUN_STATIC_STATS: "1", ...variables });
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    const [file, mark] = [readFileSync(join(cwd + "", "main")), "bun static tier image:\0\0"];
    return {
      ways: stderr.match(/(starts|does without)(?= the compiled command)/g) ?? [],
      report: stdout,
      image: Bun.hash(file.subarray(file.readUInt32LE(file.indexOf(mark) + mark.length))),
      output: (await run(cwd, ["./main"])).stdout,
    };
  }
  beforeAll(async () => {
    dist = tempDir("bun-static-dist", { "0123456789abcdef/compiler": "", "other": "" });
    // It has to replace a damaged one, and none of these settings may show.
    const current = (await run(PACKAGE, [bunExe(), "-p", 'require("./src/dist").currentDist()'])).stdout.trim();
    await Bun.write(join(current, "compiler"), "correct");
    seal(current);
    await Bun.write(join(current, "compiler"), "damaged");
    using cwd = tempDir("bun-static-dist", {
      ".env": "BUN_STATIC_VERIFY=1",
      "bunfig.toml": 'preload = ["./preload.js"]',
      "preload.js": "globalThis.preloaded = 1;",
    });
    const result = await run(cwd, [bunExe(), join(PACKAGE, "build.ts")], { BUN_OPTIONS: "--expose-gc" });
    expect(result).toEqual({ stdout: "", stderr: "", exitCode: 0 });
  }, 900_000);
  afterAll(() => dist[Symbol.dispose]());

  test("an older one is removed, and nothing else", () => {
    expect(readdirSync(String(dist)).sort()).toEqual([expect.stringMatching(/^(?!0123456789)[\da-f]{16}$/), "other"]);
  });

  test.each([[[]], [["--without=closed"]]])("the image is the same %j", async flags => {
    using cwd = tempDir("bun-static-dist", {
      "main.mjs": `
        import { name } from "package";
        import { twice } from "@/typed";
        const table = [1, 2, 3].map(twice);
        console.log(name, table[process.argv.length], typeof ShadowRealm);`,
      "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./lib/*"] } } }),
      "lib/typed.ts": "export const twice = (n: number) => 2 * n;",
      "node_modules/package/package.json": JSON.stringify({ exports: { bun: "./inner.mjs" } }),
      "node_modules/package/inner.mjs": "export const name = 'inner';",
    });
    const expected = await build(cwd, flags, { BUN_STATIC_DIST: "none" });
    expect(expected).toMatchObject({ ways: [], output: "inner 6 undefined\n" });
    expect(await build(cwd, flags)).toEqual({ ...expected, ways: ["starts"] });
  });

  test.each([[["--without=inference"]], [["--no-bundle"]]])("in parts %j", async flags => {
    using cwd = tempDir("bun-static-dist", {
      "main.mjs": "// @bun\nconsole.log(/a+/.exec('baa')[0], process.argv.length);",
    });
    expect(await build(cwd, flags)).toMatchObject({ ways: ["starts"], output: "aa 2\n" });
  });

  test.each([[[]], [["--sealed"]]])("a build that records or has a profile links the prelude %j", async flags => {
    using cwd = tempDir("bun-static-dist", {
      "main.mjs": `
        const list = new Int32Array(1);
        for (let n = 0; n < 100 * process.argv.length; n++) Atomics.add(list, 0, JSON.stringify({ n }).split(":").length);
        console.log(list[0], process.argv[2] ? [3, 1, 2].toSorted().join().padStart(6, "-") : "");`,
    });
    const cmd = [bunExe(), join(PACKAGE, "cli.ts"), "main.mjs", "-o", "main", ...flags];
    for (const flag of ["--record=profile", "--profile=profile"]) {
      const { stderr } = await run(cwd, [...cmd, flag], { BUN_STATIC_STATS: "1" });
      expect(stderr).toContain("linked the prelude");
      expect(await run(cwd, ["./main"])).toEqual({ stdout: "400 \n", stderr: "", exitCode: 0 });
    }
    expect(await run(cwd, ["./main", "other"])).toEqual({ stdout: "600 -1,2,3\n", stderr: "", exitCode: 0 });
    const { image } = await build(cwd, [...flags, "--profile=profile"]);
    const variables = { BUN_STATIC_DIST: "none", BUN_STATIC_VERIFY: "1", BUN_STATIC_AUDIT: "1" };
    expect(await build(cwd, [...flags, "--profile=profile"], variables)).toMatchObject({ image });
  });

  // AddressSanitizer has its shadow there.
  test.skipIf(isASAN || targetsASAN).each([[[]], [["--sealed"]]])(
    "such a build goes on in the upper heap %j",
    async flags => {
      using cwd = tempDir("bun-static-dist", {
        "main.mjs": `
          import ${JSON.stringify(join(import.meta.dir, "upper/mixed.mjs"))};
          import { readFileSync } from "node:fs";
          const list = new Int32Array(1000);
          for (let n = 0; n < 2000; n++) Atomics.add(list, n % 1000, n);
          const ends = readFileSync("/proc/self/maps", "latin1").split("\\n").map(line => parseInt(line.split("-")[1], 16));
          console.log(Atomics.load(list, 999), ends.some(end => end > 2 ** 32 + 2 ** 20 && end < 24 * 2 ** 30));`,
      });
      const { stdout } = await run(cwd, [bunExe(), join(import.meta.dir, "upper/mixed.mjs"), "5"]);
      const cmd = [bunExe(), join(PACKAGE, "cli.ts"), "main.mjs", "-o", "main", ...flags];
      for (const flag of ["--record=profile", "--profile=profile"])
        for (const room of ["0.01", "3"]) {
          const variables = { BUN_STATIC_STATS: "1", BUN_STATIC_LOWER_HEAP: room, BUN_STATIC_ACT_LARGE: "1" };
          expect((await run(cwd, [...cmd, flag], variables)).stderr).toContain("linked the prelude");
          expect(await run(cwd, ["./main", "5"])).toEqual({ stdout: stdout + "2998 true\n", stderr: "", exitCode: 0 });
        }
    },
  );

  const WITH_LIBRARY = {
    "files, and the name of the program": `
    import { readFileSync, statSync, writeFileSync } from "node:fs";
    writeFileSync("file", "text");
    console.log({ text: readFileSync("file", "utf8") }, statSync("file").isFile(), Bun.main === import.meta.path);
    try { readFileSync("none"); } catch (error) { console.log(String(error)); }`,
    "a server, with an optional file": `
    import { subscribe } from "node:diagnostics_channel";
    import { createServer, get } from "node:http";
    subscribe("http.client.request.start", () => console.log("starts"));
    const server = createServer((request, response) => response.end(request.url)).listen(0, "127.0.0.1", () =>
      get({ host: "127.0.0.1", port: server.address().port, path: "/path", agent: false }, response =>
        response.on("data", data => (console.log(String(data)), server.close()))));`,
    "atomics": `
    const list = new Int32Array(process.argv.length);
    console.log(Atomics.add(list, 1, 5), Atomics.compareExchange(list, 1, 5, 7), list, Reflect.ownKeys(Atomics));`,
    "hashes": `
    import { createHash } from "node:crypto";
    console.log(createHash("sha1").update("a").copy().digest("hex"));`,
    "symbols that its files share, and a package": `
    import { EventEmitter } from "node:events";
    import { PassThrough } from "node:stream";
    const [a, b] = [new EventEmitter(), new PassThrough()].map(Object.getOwnPropertySymbols);
    console.log(a, b, a.map(symbol => b.includes(symbol)), Symbol.keyFor(EventEmitter.captureRejectionSymbol));
    console.log(Object.keys(await import("node-fetch")));`,
    "symbols that are named like variables of the library": `
    const kBufferedValue = Symbol(), kDefaultEncodingValue = Symbol();
    process.stdout.write(String(kBufferedValue === kDefaultEncodingValue));`,
    "a time limit": `
    import { EventEmitter } from "node:events";
    import { runInNewContext } from "node:vm";
    const emitter = new EventEmitter().on("spin", () => { for (;;); });
    try { runInNewContext("spin()", { spin: () => emitter.emit("spin") }, { timeout: 10 }); }
    catch (error) { console.log(error.code); }`,
  };
  test.each(Object.entries(WITH_LIBRARY))("the library is only linked into a program with %s", async (_, program) => {
    using cwd = tempDir("bun-static-dist", { "main.mjs": program });
    const { output, image } = await build(cwd, ["--without=inference", "--keep=kept"]);
    // So the checks of the compiler see what is linked.
    const variables = { BUN_STATIC_DIST: "none", BUN_STATIC_VERIFY: "1", BUN_STATIC_AUDIT: "1" };
    expect(await build(cwd, ["--without=inference"], variables)).toMatchObject({ image });
    expect(await run(cwd, [bunExe(), "main.mjs"])).toEqual({ stdout: output, stderr: "", exitCode: 0 });
    const emitted = [...new Bun.Glob(`${cwd}/kept/part*.ir`).scanSync()].map(path => Bun.file(path).size);
    // The library alone would have more than ten megabytes.
    expect(emitted.reduce((a, b) => a + b)).toBeLessThan(process.arch === "arm64" ? 1.5e6 : 1.2e6);
  });

  test("top-level code that takes long gets a JIT", async () => {
    using cwd = tempDir("bun-static-dist", {
      "main.mjs": "let sum = 0; for (let i = 0; i < 1e9; i++) sum = (sum + i) | 0; console.log(sum);",
    });
    expect(await build(cwd)).toMatchObject({ ways: ["starts", "does without"], output: "-1243309312\n" });
  });

  test.each(["", 'import "./other.mjs";'])("a macro gets plain Bun %s", async other => {
    using cwd = tempDir("bun-static-dist", {
      "other.mjs": "globalThis.other = 1;",
      "main.mjs": other + 'import { patch } from "./macro.mjs" with { type: "macro" }; console.log(patch());',
      "macro.mjs": "export const patch = () => Reflect.set(String.prototype, 'big', () => '');",
    });
    expect(await build(cwd)).toMatchObject({ ways: ["starts", "does without"], output: "true\n" });
  });

  for (const flags of [[], ["--without=bundler"], ["--without=inference"]])
    test.each([
      '"./macro.mjs" with { type: "macro" }',
      '"./macro.mjs" with { "type": "macro", }',
      '"./macro.mjs" with /* a */ { type: "macro" /* b */ }',
      '"macro:./macro.mjs"',
    ])(`also behind a computed import: %s ${flags}`, async from => {
      using cwd = tempDir("bun-static-dist", {
        "main.mjs": 'console.log((await import("./lib/" + (process.argv[2] ?? "user") + ".mjs")).value);',
        "lib/user.mjs": `import { answer } from ${from}; export const value = answer();`,
        "lib/macro.mjs": "export const answer = () => 42;",
      });
      expect(await build(cwd, flags)).toMatchObject({ ways: ["starts", "does without"], output: "42\n" });
    });

  test("so does code that nests deeply", async () => {
    using cwd = tempDir("bun-static-dist", {
      "main.mjs": `const n = process.argv.length; console.log(n${Buffer.alloc(160_000, " + n")});`,
    });
    expect(await build(cwd)).toMatchObject({ ways: ["starts", "does without"], output: "80002\n" });
  });

  test("so does a project with settings for Bun", async () => {
    using cwd = tempDir("bun-static-dist", {
      "main.mjs": "console.log(1);",
      "bunfig.toml": 'preload = ["./preload.mjs"]',
      "preload.mjs": "",
    });
    expect(await build(cwd)).toMatchObject({ ways: [], output: "1\n" });
  });

  // Without that flag, resolving the program's names may download packages.
  test("a return to plain Bun keeps --no-install", async () => {
    using cwd = tempDir("bun-static-dist", {
      "main.mjs": 'import { flags } from "./macro.mjs" with { type: "macro" }; console.log(flags());',
      "macro.mjs": "export const flags = () => process.execArgv.join();",
    });
    const cmd = [bunExe(), "--no-install", join(PACKAGE, "cli.ts"), "main.mjs", "-o", "main"];
    expect((await run(cwd, cmd, { BUN_STATIC_STATS: "1" })).stderr).toContain("does without the compiled command");
    expect(await run(cwd, ["./main"])).toEqual({ stdout: "--no-install\n", stderr: "", exitCode: 0 });
  });

  test("an error is the same", async () => {
    using cwd = tempDir("bun-static-dist", { "main.mjs": 'import "./missing.mjs";' });
    const cmd = [bunExe(), join(PACKAGE, "cli.ts"), "main.mjs", "-o", "main"];
    expect(await run(cwd, cmd)).toEqual({ ...(await run(cwd, cmd, { BUN_STATIC_DIST: "none" })), exitCode: 1 });
    expect(readdirSync(String(cwd))).toEqual(["main.mjs"]);
  });

  test("the compiler can be compiled where Bun's sources are a symbolic link", async () => {
    using cwd = tempDir("bun-static-dist", { "main.mjs": "console.log(process.argv.length);" });
    const cmd = [bunExe(), plant(join(cwd + "", "copy")), "main.mjs", "-o", "main", "--without=inference"];
    const { stderr, exitCode } = await run(cwd, cmd, { BUN_STATIC_STATS: "1", BUN_STATIC_DIST: "none" });
    expect(stderr.match(/compiled the compiler|does without.*|error.*/g)).toEqual(["compiled the compiler"]);
    expect(exitCode).toBe(0);
  });

  test("the settings that it was made with do not show", async () => {
    using cwd = tempDir("bun-static-dist", {
      "main.mjs":
        "console.log(Object.getOwnPropertyNames(globalThis).filter(name => /^(g.|preload..|Math)$/.test(name)));",
    });
    expect(await build(cwd, ["--without=inference"])).toMatchObject({ ways: ["starts"], output: '[ "Math" ]\n' });
  });

  test("a file that is cut short or lost is noticed", () => {
    using directory = tempDir("bun-static-dist", { "inner/file": "text" });
    const [root, file] = [String(directory), join(String(directory), "inner/file")];
    seal(root);
    expect(isWhole(root)).toBe(true);
    writeFileSync(file, "te");
    expect(isWhole(root)).toBe(false);
    rmSync(file);
    expect(isWhole(root)).toBe(false);
  });

  test("a small container compiles one stock at a time", async () => {
    using cwd = tempDir("bun-static-dist", {
      "main.mjs": `
        import { compileStocks } from ${JSON.stringify(join(PACKAGE, "src/parts/stock"))};
        let [running, most] = [0, 0];
        process.constrainedMemory = () => 4e9;
        Bun.spawn = () => {
          most = Math.max(most, ++running);
          return { stderr: new Blob(), exited: Promise.resolve(0).finally(() => running--) };
        };
        await compileStocks(".");
        console.log(most);`,
    });
    expect(await run(cwd, [bunExe(), "main.mjs"])).toEqual({ stdout: "1\n", stderr: "", exitCode: 0 });
  });

  test("a named pipe is read only once", async () => {
    using cwd = tempDir("bun-static-dist", {
      "main.mjs": 'import { answer } from "./macro.mjs" with { type: "macro" }; console.log(answer());',
      "macro.mjs": "export const answer = () => 42;",
    });
    await run(cwd, ["mkfifo", "pipe"]);
    await using _writer = Bun.spawn(["/bin/sh", "-c", "echo > pipe"], { cwd: String(cwd) });
    expect(await build(cwd, ["--signatures=pipe"])).toMatchObject({ ways: [], output: "42\n" });
  });

  test.each([false, true])("a terminal is told if it is missing: %p", async isMissing => {
    using cwd = tempDir("bun-static-dist", {});
    const { promise, resolve } = Promise.withResolvers<void>();
    let text = "";
    await using terminal = new Bun.Terminal({
      data: (_, bytes) => void (/lost\.mjs/.test((text += Buffer.from(bytes))) && resolve()),
    });
    const env = { ...bunEnv, BUN_STATIC_DIST: isMissing ? "none" : String(dist) };
    const cmd = [bunExe(), join(PACKAGE, "cli.ts"), "lost.mjs", "-o", "main"];
    await Promise.all([Bun.spawn({ cmd, cwd: String(cwd), env, terminal }).exited, promise]);
    expect(text.includes("bun run build")).toBe(isMissing);
  });

  test("it is for a copy of the same sources, but not for other sources or another Bun", async () => {
    using directory = tempDir("bun-static-dist", {});
    const root = String(directory);
    const copy = join(plant(root), "..");
    const tables = ["bindings/ErrorCode.ts", "bindings/ErrorCode.cpp", "webcore/FetchHeaders.bind.ts"];
    rmSync(join(root, "src"));
    for (const name of ["js", ...tables.map(name => "jsc/" + name)])
      cpSync(join(PACKAGE, "../../src", name), join(root, "src", name), { recursive: true, verbatimSymlinks: true });
    async function found(bun = bunExe()) {
      const { stdout, ...rest } = await run(copy, [bun, "-p", 'require("./src/dist").builtDist()']);
      expect(rest).toEqual({ stderr: "", exitCode: 0 });
      return basename(stdout.trim());
    }
    const own = ["cli.ts", "src/parts/emit.ts", "runtime/prelude.js", "runtime/system.profile"];
    for (const name of [...own, "../../src/js/node/events.ts", ...tables.map(name => "../../src/jsc/" + name)]) {
      const before = readFileSync(join(copy, name));
      appendFileSync(join(copy, name), "\n");
      expect([name, await found()]).toEqual([name, ""]);
      writeFileSync(join(copy, name), before);
    }
    expect(await found()).toHaveLength(16);

    const bytes = readFileSync(bunExe());
    bytes[bytes.indexOf("\x03\0\0\0GNU\0") + 8] ^= 1;
    writeFileSync(join(root, "bun"), bytes, { mode: 0o777 });
    expect(await found(join(root, "bun"))).toBe("");
  });
});
