import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isHardened } from "../../../aot/hardened";
import { endOfCompiledTestRun } from "./compiled-test-run";

const compiles = 120_000;
const app = isWindows ? "app.exe" : "app";
const either = (threads: unknown, plain: unknown) => ({ threads, default: plain });
const manifest = (name: string, fields: object) => ({
  [`node_modules/${name}/package.json`]: JSON.stringify({ name, version: "1.0.0", ...fields }),
});

const packages = {
  ...manifest("exported", { exports: either("./threads.cjs", "./plain.cjs") }),
  "node_modules/exported/threads.cjs": `exports.variant = "threads"; exports.start = f => new Thread(f);`,
  "node_modules/exported/plain.cjs": `exports.variant = "plain";`,
  ...manifest("imported", { main: "index.mjs", imports: { "#state": either("./threads.mjs", "./plain.mjs") } }),
  "node_modules/imported/index.mjs": `export { variant } from "#state";`,
  "node_modules/imported/threads.mjs": `export const variant = (new ThreadLocal(), "threads");`,
  "node_modules/imported/plain.mjs": `export const variant = "plain";`,
  "ways.mjs": `
    import exported from "exported";
    import { variant } from "imported";
    import { parse } from "node:path";
    export const ways = async () => ({
      statement: exported.variant,
      imports: variant,
      require: require("exported") === exported && exported.variant,
      import: (await import("exported")).default === exported && exported.variant,
      requireResolve: parse(require.resolve("exported")).name,
      metaResolve: parse(import.meta.resolve("exported")).name,
    });`,
  "worker.mjs": `import { ways } from "./ways.mjs"; postMessage(await ways());`,
  "everywhere.mjs": `
    import { ways } from "./ways.mjs";
    const worker = new Worker(new URL("./worker.mjs", import.meta.url));
    const { data } = await new Promise((resolve, reject) => ((worker.onmessage = resolve), (worker.onerror = reject)));
    console.log(JSON.stringify([await new Thread(ways).asyncJoin(), await ways(), data]));`,
  "no-thread.mjs": `import { ways } from "./ways.mjs"; console.log(JSON.stringify([await ways(), typeof Thread]));`,
  "one-thread.mjs": `import { variant } from "exported"; console.log(JSON.stringify(new Thread(() => variant).join()));`,
};

const all = (it: string) => ({
  statement: it,
  imports: it,
  require: it,
  import: it,
  requireResolve: it,
  metaResolve: it,
});
const threads = all("threads");
const withoutThreads = [all("plain"), "undefined"];

function project(files: Record<string, string> = {}) {
  const dir = tempDir("threads-package-condition", { ...packages, ...files });
  const cwd = String(dir);
  async function spawn(cmd: string[], env = {}) {
    await using proc = Bun.spawn({
      cmd,
      cwd,
      env: { ...bunEnv, BUN_DEBUG_TEST_AOT_THREADS: undefined, ...env },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  async function succeed(cmd: string[], env = {}) {
    const result = await spawn(cmd, env);
    expect(result).toMatchObject({ exitCode: 0 });
    return result;
  }
  const printed = async (cmd: string[], env = {}) =>
    JSON.parse((await succeed(cmd, env)).stdout.trim().split("\n").at(-1)!);
  return {
    cwd,
    spawn,
    succeed,
    bun: (args: string[], env = {}) => printed([bunExe(), ...args], env),
    compile: (...args: string[]) => succeed([bunExe(), "compile", ...args, "--outfile", app]),
    app: (env = {}) => printed([join(cwd, app)], env),
    [Symbol.dispose]: () => dir[Symbol.dispose](),
  };
}

// Four at a time: a compile takes half a gigabyte in a build with assertions.
let free = 4;
const waiting: (() => void)[] = [];
async function compiledProject(files: Record<string, string> = {}) {
  const it = project(files);
  if (--free < 0) await new Promise<void>(resolve => waiting.push(resolve));
  return { ...it, [Symbol.dispose]: () => (free++, waiting.shift()?.(), it[Symbol.dispose]()) };
}

describe.concurrent("bun run", () => {
  test("matches on the main thread, on a Thread and in a Worker", async () => {
    using it = project();
    expect(await it.bun(["--useJSThreads", "everywhere.mjs"])).toEqual([threads, threads, threads]);
  });

  test("matches only with threads on", async () => {
    using it = project();
    expect(await it.bun(["no-thread.mjs"])).toEqual(withoutThreads);
    expect(await it.bun(["no-thread.mjs"], { BUN_JSC_useJSThreads: "1" })).toEqual([threads, "function"]);
  });

  test("matches beside other conditions, in the order of the keys", async () => {
    using it = project({
      ...manifest("ordered", {
        exports: {
          "./late": { bun: "./plain.cjs", threads: "./threads.cjs" },
          "./nested": { custom: either("./threads.cjs", "./plain.cjs") },
        },
      }),
      "node_modules/ordered/plain.cjs": `module.exports = "plain";`,
      "node_modules/ordered/threads.cjs": `module.exports = "threads";`,
      "main.cjs": `console.log(JSON.stringify([require("ordered/late"), require("ordered/nested")]));`,
    });
    expect(await it.bun(["--useJSThreads", "--conditions=custom", "main.cjs"])).toEqual(["plain", "threads"]);
  });

  test("matches in the routes of a framework's development server", async () => {
    using it = project({
      "framework.mjs": `export const render = (_, meta) => Response.json(meta.pageModule.variant);`,
      "routes/index.js": `export { variant } from "imported";`,
      "main.mjs": `
        const fileSystemRouterTypes = [{ root: "routes", style: "nextjs-pages", serverEntryPoint: "./framework.mjs" }];
        const server = Bun.serve({ port: 0, development: true, app: { framework: { fileSystemRouterTypes } }, fetch: () => new Response() });
        console.log(await (await fetch(server.url)).text());
        process.exit();`,
    });
    expect(await it.bun(["--useJSThreads", "main.mjs"])).toBe("threads");
    expect(await it.bun(["main.mjs"])).toBe("plain");
  });

  test(
    "--aot without the flag checks the files that run",
    async () => {
      using it = await compiledProject({
        "main.mjs": `import { variant } from "imported"; if (process.argv[2]) new Thread(() => {}); console.log(JSON.stringify(variant));`,
        "node_modules/imported/threads.mjs": `export const = ;`,
        "other.mjs": `import { variant } from "exported"; console.log(JSON.stringify(variant));`,
        "node_modules/exported/plain.cjs": `const = ;`,
      });
      expect(await it.bun(["run", "--aot", "main.mjs"])).toBe("plain");
      expect(await it.bun(["run", "--aot", "other.mjs"], { BUN_JSC_useJSThreads: "1" })).toBe("threads");
    },
    compiles,
  );

  test(
    "--aot",
    async () => {
      using it = await compiledProject();
      expect(await it.bun(["run", "--aot", "--useJSThreads", "everywhere.mjs"])).toEqual([threads, threads, threads]);
      expect(await it.bun(["run", "--aot", "no-thread.mjs"])).toEqual(withoutThreads);
    },
    compiles,
  );
});

describe.concurrent("bun test", () => {
  const testFile = (value: string) => `
    import { test } from "bun:test";
    import { ways } from "./ways.mjs";
    test("ways", async () => console.log(JSON.stringify(await ${value})));`;

  async function expectVariant(it: Pick<ReturnType<typeof project>, "bun" | "spawn">, flags: string, variant: string) {
    const args = ["test", ...flags.split(" "), "a.test.js"];
    if (isHardened && args.includes("--aot"))
      expect(await it.spawn([bunExe(), ...args])).toMatchObject(endOfCompiledTestRun(1));
    else expect(await it.bun(args)).toEqual(all(variant));
  }

  test.each([
    ["--useJSThreads", "ways()", "threads"],
    ["--aot", "ways()", "plain"],
    ["--aot --useJSThreads", "ways()", "threads"],
    ["--aot", "new Thread(ways).asyncJoin()", "threads"],
  ])(
    "%s with %s",
    async (flags, value, variant) => {
      using it = await compiledProject({ "a.test.js": testFile(value) });
      await expectVariant(it, flags, variant);
    },
    compiles,
  );

  test(
    "--aot runs tests that only load with the condition",
    async () => {
      using it = await compiledProject({
        "a.test.js": testFile("new Thread(ways).asyncJoin()"),
        "node_modules/imported/plain.mjs": "export {};",
      });
      await expectVariant(it, "--aot", "threads");
    },
    compiles,
  );

  test.each([
    ["--useJSThreads", {}, "threads", { stderr: expect.stringContaining("1 pass"), exitCode: 0 }],
    ["--useJSThreads", {}, "plain", { stderr: expect.stringContaining("no test files are affected"), exitCode: 0 }],
    ["--bail", { BUN_JSC_useJSThreads: "1" }, "threads", { stderr: expect.stringContaining("1 pass"), exitCode: 0 }],
    ["--aot --useJSThreads", {}, "threads", endOfCompiledTestRun(1)],
    ["--aot --useJSThreads", { BUN_JSC_useJSThreads: "0" }, "threads", endOfCompiledTestRun(1)],
    ["--aot", {}, "plain", endOfCompiledTestRun(1)],
    ["--aot", { BUN_JSC_useJSThreads: "1" }, "plain", endOfCompiledTestRun(1)],
  ])(
    "--changed with %s and %j, after a change to the %s file",
    async (flags, variables, folder, end) => {
      using it = await compiledProject({
        "package.json": JSON.stringify({ imports: { "#parts/*": either("./threads/*", "./plain/*") } }),
        "threads/a.mjs": `export default "threads";`,
        "plain/a.mjs": `export default "plain";`,
        "a.test.js": `
          const parts = import.meta.glob("#parts/*.mjs", { eager: true });
          test("parts", () => ${"BUN_JSC_useJSThreads" in variables ? "console.log(parts)" : "new Thread(() => console.log(parts)).join()"});`,
        "empty.gitconfig": "",
      });
      const env = { ...variables, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(it.cwd, "empty.gitconfig") };
      for (const args of ["init", "add .", "-c user.name=test -c user.email=test@example.com commit -m first"])
        await it.succeed(["git", ...args.split(" ")], env);
      await Bun.write(join(it.cwd, folder, "a.mjs"), `export default "changed";`);
      expect(await it.spawn([bunExe(), "test", ...flags.split(" "), "--changed"], env)).toMatchObject(end);
    },
    compiles,
  );

  test.each([
    ["--aot", "acbd"],
    ["--aot --useJSThreads", "abcd"],
    ["--aot --conditions=threads", "abcd"],
  ])(
    "%s --shard runs the files that it has compiled",
    async (flags, order) => {
      const large = `export default "${Buffer.alloc(1_000_000, "x")}";`;
      const testOf = (name: string) => `
        import text from "#parts/${name}.mjs";
        test("part", () => new Thread(() => console.log("ran", import.meta.file, text.length)).join());`;
      using it = await compiledProject({
        "package.json": JSON.stringify({ imports: { "#parts/*": either("./threads/*", "./plain.mjs") } }),
        "threads/one.mjs": large,
        "threads/two.mjs": large,
        "plain.mjs": `export default "";`,
        "a.test.js": testOf("one"),
        "b.test.js": testOf("one"),
        "c.test.js": testOf("two"),
        "d.test.js": testOf("two"),
      });
      let printed = "";
      for (const shard of ["1/2", "2/2"]) {
        const { stdout, ...end } = await it.spawn([bunExe(), "test", ...flags.split(" "), `--shard=${shard}`]);
        expect(end).toEqual(endOfCompiledTestRun(2));
        printed += stdout;
      }
      expect(printed.match(/^ran .*/gm)).toEqual(
        isHardened ? null : [...order].map(name => `ran ${name}.test.js 1000000`),
      );
    },
    compiles,
  );

  test.each([
    ["new Thread(() => seen).join()", {}, "threads"],
    ["seen", { BUN_JSC_useJSThreads: "1" }, "plain"],
  ])(
    "--aot knows the file of a preload, with %s and %j",
    async (value, env, variant) => {
      const preload = (name: string) =>
        `import data from "../../d.dat" with { type: "text" }; globalThis.seen = ["${name}", data];`;
      using it = await compiledProject({
        ...manifest("setup", { exports: either("./threads.mjs", "./plain.mjs") }),
        "node_modules/setup/threads.mjs": preload("threads"),
        "node_modules/setup/plain.mjs": preload("plain"),
        "d.dat": "text",
        "a.test.js": `
          import data from "./d.dat" with { type: "file" };
          test("preload", () => expect([typeof data, ${value}]).toEqual(["string", ["${variant}", "text"]]));`,
      });
      expect(await it.spawn([bunExe(), "test", "--aot", "--preload", "setup", "a.test.js"], env)).toMatchObject(
        endOfCompiledTestRun(1),
      );
    },
    compiles,
  );
});

describe.concurrent("bun compile", () => {
  test(
    "matches in a program that uses Thread",
    async () => {
      using it = await compiledProject();
      await it.compile("everywhere.mjs");
      expect(await it.app()).toEqual([threads, threads, threads]);
    },
    compiles,
  );

  test(
    "matches with the embedded flag",
    async () => {
      using it = await compiledProject();
      await it.compile("no-thread.mjs", "--compile-exec-argv=--useJSThreads");
      expect(await it.app()).toEqual([threads, "function"]);
    },
    compiles,
  );

  test(
    "neither a file behind the condition nor unused code turns threads on",
    async () => {
      using it = await compiledProject({
        "main.mjs": `import { ways } from "./ways.mjs"; import { print } from "./helpers.mjs"; print(await ways());`,
        "helpers.mjs": `
          export function print(value) { console.log(JSON.stringify(value)); }
          export function unused() { return new Thread(print); }`,
      });
      await it.compile("no-thread.mjs");
      expect(await it.app()).toEqual(withoutThreads);
      await it.compile("main.mjs");
      expect(await it.app()).toEqual(all("plain"));
    },
    compiles,
  );

  test(
    "threads stay on if only the replaced file uses Thread",
    async () => {
      using it = await compiledProject({
        "main.mjs": `import { variant } from "imported"; console.log(JSON.stringify([variant, typeof Thread]));`,
        "node_modules/imported/plain.mjs": `export const variant = new Thread(() => "plain").join();`,
      });
      await it.compile("main.mjs");
      expect(await it.app()).toEqual(["threads", "function"]);
    },
    compiles,
  );

  test.each([
    ["does not exist", null, ""],
    ["lacks the export", "./plain.mjs", "export {};"],
    ["does not parse", "./plain.mjs", "export const = ;"],
  ])(
    "asks for the flag if the file for other programs %s",
    async (_, target, text) => {
      using it = await compiledProject({
        ...manifest("exported", { exports: either("./threads.cjs", target) }),
        "node_modules/exported/plain.mjs": text,
      });
      const flag = "--compile-exec-argv=--useJSThreads";
      const { stderr, exitCode } = await it.spawn([bunExe(), "compile", "one-thread.mjs", "--outfile", app]);
      expect(stderr).toContain(`If it only loads with that condition, pass ${flag}`);
      expect(exitCode).toBe(1);
      await it.compile("one-thread.mjs", flag);
      expect(await it.app()).toBe("threads");
    },
    compiles,
  );

  test(
    "unused code does not hide an error in the file for other programs",
    async () => {
      using it = await compiledProject({
        "main.mjs": `import { variant } from "imported"; import { print } from "./helpers.mjs"; print(variant);`,
        "helpers.mjs": `
          export function print(value) { console.log(value); }
          export function unused() { return new Thread(print); }`,
        "node_modules/imported/plain.mjs": `export const = ;`,
      });
      const { stderr, exitCode } = await it.spawn([bunExe(), "compile", "main.mjs", "--outfile", app]);
      expect(stderr).toContain("plain.mjs");
      expect(exitCode).toBe(1);
    },
    compiles,
  );

  test(
    "matches in import.meta.glob()",
    async () => {
      using it = await compiledProject({
        "package.json": JSON.stringify({ imports: { "#parts/*": either("./threads/*", "./plain/*") } }),
        "threads/a.mjs": `export default "threads";`,
        "plain/a.mjs": `export default "plain";`,
        "main.mjs": `
        const parts = import.meta.glob("#parts/*.mjs", { eager: true, import: "default" });
        console.log(JSON.stringify(new Thread(() => Object.values(parts)).join()));`,
      });
      expect(await it.bun(["--useJSThreads", "main.mjs"])).toEqual(["threads"]);
      await it.compile("main.mjs");
      expect(await it.app()).toEqual(["threads"]);
    },
    compiles,
  );

  test(
    "matches in composes of a CSS module",
    async () => {
      using it = await compiledProject({
        ...manifest("styles", { exports: either("./threads.module.css", "./plain.module.css") }),
        "node_modules/styles/threads.module.css": `.threads { color: red } .base { composes: threads }`,
        "node_modules/styles/plain.module.css": `.plain { color: red } .base { composes: plain }`,
        "main.module.css": `.main { composes: base from "styles" }`,
        "main.mjs": `import styles from "./main.module.css"; console.log(JSON.stringify(new Thread(() => styles.main).join()));`,
      });
      expect(await it.bun(["--useJSThreads", "main.mjs"])).toContain("threads_");
      await it.compile("main.mjs");
      expect(await it.app()).toContain("threads_");
    },
    compiles,
  );

  test(
    "matches in a package that is only in memory",
    async () => {
      using it = await compiledProject({
        "main.cjs": `const variant = require("virtual"); console.log(JSON.stringify(new Thread(() => variant).join()));`,
        "build.mjs": `
        import { resolve } from "node:path";
        const files = {
          [resolve("node_modules/virtual/package.json")]: '${JSON.stringify({ exports: either("./threads.cjs", "./plain.cjs") })}',
          [resolve("node_modules/virtual/threads.cjs")]: 'module.exports = "threads";',
          [resolve("node_modules/virtual/plain.cjs")]: 'module.exports = "plain";',
        };
        await Bun.build({ entrypoints: ["main.cjs"], files, compile: { aot: true, outfile: "${app}" } });`,
      });
      await it.succeed([bunExe(), "build.mjs"]);
      expect(await it.app()).toBe("threads");
    },
    compiles,
  );

  test(
    "keeps no asset and no warning of the replaced file",
    async () => {
      using it = await compiledProject({
        "main.mjs": `
        import { variant } from "imported";
        try { require("missing-in-main"); } catch {}
        console.log(JSON.stringify([new Thread(() => variant).join(), Bun.embeddedFiles.length]));`,
        "node_modules/imported/plain.mjs": `
        export { default as variant } from "./asset.bin" with { type: "file" };
        try { require("missing-in-plain"); } catch {}`,
        "node_modules/imported/asset.bin": "asset",
      });
      const { stderr } = await it.compile("main.mjs");
      expect(stderr.match(/Could not resolve: "[^"]*"/g)).toEqual([`Could not resolve: "missing-in-main"`]);
      expect(await it.app()).toEqual(["threads", 0]);
    },
    compiles,
  );

  // A hardened build makes no executable that loads code from disk.
  test.skipIf(isHardened)(
    "an external package gets it if the executable has threads",
    async () => {
      using it = await compiledProject();
      const flags = ["--aot-allow-code-from-disk", "--compile-autoload-package-json", "--packages=external"];
      await it.compile("everywhere.mjs", ...flags);
      expect(await it.app()).toEqual([threads, threads, threads]);
      await it.compile("no-thread.mjs", ...flags);
      expect(await it.app({ BUN_OPTIONS: "--useJSThreads" })).toEqual(withoutThreads);
    },
    compiles,
  );

  test.each([
    ["a package has the condition", "one-thread.mjs", 2, "threads"],
    ["no package has it", "alone.mjs", 1, "alone"],
    ["only what is not imported has it", "beside.mjs", 1, "plain"],
  ])(
    "plugins work if %s",
    async (_, entry, loads, printed) => {
      using it = await compiledProject({
        ...manifest("partly", {
          exports: { ".": { import: "./index.mjs", threads: "./no.mjs" }, "./other": either("./no.mjs", "./no.mjs") },
          imports: { "#used/*": "./used/*", "#other": either("./no.mjs", "./no.mjs") },
        }),
        "node_modules/partly/index.mjs": `export * from "#used/a.mjs"; globalThis.all = import.meta.glob("#used/*.mjs");`,
        "node_modules/partly/used/a.mjs": `export const variant = "plain";`,
        "beside.mjs": `import { variant } from "partly"; console.log(JSON.stringify(new Thread(() => variant).join()));`,
        "alone.mjs": `console.log(JSON.stringify(new Thread(() => "alone").join()));`,
        "build.mjs": `
        const calls = { start: 0, loads: 0, end: 0 };
        const setup = build => {
          build.onStart(() => void calls.start++);
          build.onEnd(() => void calls.end++);
          build.onLoad({ filter: /${entry}$/ }, async ({ path, defer }) => {
            calls.loads++;
            await defer();
            return { loader: "js", contents: await Bun.file(path).text() };
          });
        };
        await Bun.build({ entrypoints: ["${entry}"], compile: { aot: true, outfile: "${app}" }, plugins: [{ name: "counts", setup }] });
        console.log(JSON.stringify(calls));`,
      });
      expect(await it.bun(["build.mjs"])).toEqual({ start: 1, loads, end: 1 });
      expect(await it.app()).toBe(printed);
    },
    compiles,
  );

  test(
    "without ahead-of-time compilation, matches with the embedded flag, but not in a macro",
    async () => {
      using it = await compiledProject({
        "macro.mjs": `import { variant } from "imported"; export const inMacro = () => variant;`,
        "main.mjs": `
        import { variant } from "imported";
        import { inMacro } from "./macro.mjs" with { type: "macro" };
        console.log(JSON.stringify([variant, inMacro()]));`,
        "build.mjs": `await Bun.build({ entrypoints: ["main.mjs"], compile: { aot: false, execArgv: ["--useJSThreads"], outfile: "${app}" } });`,
      });
      await it.compile("main.mjs", "--no-aot", "--compile-exec-argv=--useJSThreads");
      expect(await it.app()).toEqual(["threads", "plain"]);
      await it.succeed([bunExe(), "build.mjs"]);
      expect(await it.app()).toEqual(["threads", "plain"]);
    },
    compiles,
  );
});

describe.concurrent("types", () => {
  const typed = (rest: string) => ({
    ...manifest("typed", { exports: { types: either("./threads.d.ts", "./plain.d.ts") } }),
    "node_modules/typed/threads.d.ts": `export type Variant = "threads";`,
    "node_modules/typed/plain.d.ts": `export type Variant = "plain";`,
    "main.ts": `import type { Variant } from "typed"; export const variant: Variant = "neither"; ${rest}`,
  });

  test.each([
    ["--check", {}, "plain"],
    ["--check --useJSThreads", {}, "threads"],
    ["--check", { BUN_JSC_useJSThreads: "1" }, "threads"],
  ])("bun %s with %j", async (args, env, variant) => {
    using it = project(typed(""));
    const { stderr, exitCode } = await it.spawn([bunExe(), ...args.split(" "), "main.ts"], env);
    expect(stderr.match(/is not assignable to type '.*'/g)).toEqual([`is not assignable to type '"${variant}"'`]);
    expect(exitCode).toBe(1);
  });

  test.each([
    ["compile", "", "plain"],
    ["compile", "new Thread(() => {});", "threads"],
  ])(
    "bun %s with %j",
    async (args, rest, variant) => {
      using it = await compiledProject(typed(rest));
      const { stderr, exitCode } = await it.spawn([bunExe(), ...args.split(" "), "main.ts"]);
      expect(stderr.match(/is not assignable to type '.*'/g)).toEqual([`is not assignable to type '"${variant}"'`]);
      expect(exitCode).toBe(1);
    },
    compiles,
  );
});

describe.concurrent("bundles", () => {
  const variantIn = (code: string) => code.match(/"(threads|plain)"/)?.[1];
  const page = {
    "page.html": `<script type="module" src="./page.js"></script>`,
    "page.js": `import { variant } from "imported"; console.log(variant);`,
  };

  test("bun build needs --conditions", async () => {
    using it = project();
    const build = [bunExe(), "build", "one-thread.mjs", "--target=bun"];
    expect(variantIn((await it.succeed(build)).stdout)).toBe("plain");
    expect(variantIn((await it.succeed([...build, "--conditions=threads"])).stdout)).toBe("threads");
  });

  test("Bun.build() does not take it from its process", async () => {
    using it = project({
      "build.mjs": `console.log(await (await Bun.build({ entrypoints: ["one-thread.mjs"], target: "bun" })).outputs[0].text());`,
    });
    expect(variantIn((await it.succeed([bunExe(), "--useJSThreads", "build.mjs"])).stdout)).toBe("plain");
  });

  test(
    "the page of a server with threads does not get it",
    async () => {
      using it = await compiledProject({
        ...page,
        "main.mjs": `
        import page from "./page.html";
        import { variant } from "imported";
        using server = Bun.serve({ port: 0, development: false, routes: { "/": page } });
        const text = async path => (await fetch(new URL(path, server.url))).text();
        const script = await text((await text("/")).match(/src="([^"]*)"/)[1]);
        console.log(JSON.stringify([new Thread(() => variant).join(), (${variantIn})(script)]));`,
      });
      expect(await it.bun(["--useJSThreads", "main.mjs"])).toEqual(["threads", "plain"]);
      await it.compile("main.mjs");
      expect(await it.app()).toEqual(["threads", "plain"]);
    },
    compiles,
  );

  test("a standalone page does not get it", async () => {
    using it = project(page);
    const flags = ["--compile", "--target=browser", "--compile-exec-argv=--useJSThreads", "--outfile=out.html"];
    await it.succeed([bunExe(), "build", "page.html", ...flags]);
    expect(variantIn(readFileSync(join(it.cwd, "out.html"), "utf8"))).toBe("plain");
  });
});
