import { $ } from "bun";
import { promises as fs, readdirSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import path, { join } from "path";

const fixturePath = (...segs: string[]): string => path.join(import.meta.dirname, "fixtures", "bun-pragma", ...segs);

const OK = 0;
const ERR = 1;

const runFixture = async (path: string): Promise<number> => {
  const child = Bun.spawn({
    cmd: [bunExe(), "run", path],
    env: bunEnv,
    stdio: ["ignore", "ignore", "ignore"],
  });
  await child.exited;
  expect(child.exitCode).not.toBeNull();
  return child.exitCode!;
};

describe("@bun pragma", () => {
  describe("valid files", async () => {
    const passPath = fixturePath("pass");
    const passFiles: string[] = await fs.readdir(passPath, { encoding: "utf-8" });
    expect(passFiles).not.toHaveLength(0);

    it.each(passFiles)("bun run %s", async file => {
      const fullpath = path.join(passPath, file);
      const exitCode = await runFixture(fullpath);
      expect(exitCode).toBe(OK);
    });
  });

  describe("invalid files", async () => {
    const failPath = fixturePath("fail");
    const failFiles: string[] = await fs.readdir(failPath, { encoding: "utf-8" });
    expect(failFiles).not.toHaveLength(0);

    it.each(failFiles)("bun run %s", async file => {
      const fullpath = path.join(failPath, file);
      const exitCode = await runFixture(fullpath);
      expect(exitCode).toBe(ERR);
    });
  });
});

test("the pragma that does not say @utf8 keeps the hash of its chunk", async () => {
  using dir = tempDir("pragma-hash", { "h.js": "export const a = 1;" });
  await $`${bunExe()} build h.js --target=bun --outdir=out --entry-naming=[hash].js`
    .cwd(String(dir))
    .env(bunEnv)
    .quiet();
  expect(readdirSync(join(String(dir), "out"))).toEqual(["zrby0yzp.js"]);
});

describe("a tagged template that is not ASCII", () => {
  async function run(...args: string[]) {
    await using process = Bun.spawn({ cmd: [bunExe(), ...args], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      process.stdout.text(),
      process.stderr.text(),
      process.exited,
    ]);
    return { stdout, stderr, exitCode };
  }

  type Files = Record<string, string | Buffer>;
  type Options = Partial<Bun.BuildConfig>;

  /** Bundles the first file once for each of `builds`, runs the result, and parses the lines that it prints. */
  async function printed(files: Files, ...builds: Options[]) {
    using dir = tempDir("utf8-pragma", files);
    let file = join(String(dir), Object.keys(files)[0]);
    for (const [index, options] of builds.entries()) {
      const outdir = join(String(dir), `out${index}`);
      const { outputs } = await Bun.build({ entrypoints: [file], target: "bun", outdir, ...options });
      file = outputs.find(output => output.kind === "entry-point")!.path;
    }
    const { stdout, stderr, exitCode } = await run(file);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    // A debug build logs the macros that it calls.
    return stdout.split("\n").flatMap(line => (line && !line.startsWith("[macro]") ? [JSON.parse(line)] : []));
  }

  const modes: [string, string, Options[]][] = [
    ["bun run", "a.mjs", []],
    ["bun run", "a.cjs", []],
    ["bun build", "a.mjs", [{}]],
    ["bun build --minify", "a.mjs", [{ minify: true }]],
    ["bun build --format=cjs --bytecode", "a.mjs", [{ format: "cjs", bytecode: true }]],
    ["bun build --format=iife", "a.mjs", [{ format: "iife" }]],
    ["bun build without // @bun", "a.mjs", [{ jsx: { runtime: "preserve" } } as Options]],
    ["bun build, twice", "a.mjs", [{}, {}]],
    ["bun build, then for Node.js", "a.mjs", [{}, { target: "node" }]],
  ];

  test.concurrent.each(modes)("is the same in every realm: %s %s", async (_, name, builds) => {
    const source = `
        function work() {
          ${await Bun.file(join(import.meta.dir, "template-literal-tags-fixture.js")).text()}
        }
        work();
        new Function(\`(\${work})()\`)();
        process.getBuiltinModule("node:vm").runInNewContext(\`(\${work})()\`, { console });
        new Worker(URL.createObjectURL(new Blob([\`(\${work})()\`])));
      `;
    const [here, ...elsewhere] = await printed({ [name]: source }, ...builds);
    expect(here.raw).toEqual(["😀", "a1é2日本", '{"a":"😀"}']);
    expect(elsewhere).toEqual(Array(3).fill(here));
  });

  // What Node gives for each text: it has no backtick, and no "${" but behind a backslash.
  const texts: [raw: string, cooked: string | null][] = [
    ["(\\d+) €", "(d+) €"],
    ["\x7f\x80\xff\u0100\uffff\u{10000}\u{10ffff}", "\x7f\x80\xff\u0100\uffff\u{10000}\u{10ffff}"],
    ["\\é \\😀", "é 😀"],
    ["\\\\é \\\\\\é", "\\é \\é"],
    ["a\u2028b\u2029c", "a\u2028b\u2029c"],
    ["a\\\u2028b\\\u2029c", "abc"],
    ["$\\\u2028{a} $é{a} \\${é}", "${a} $é{a} ${é}"],
    ["\\xé \\ué \\u{é", null],
    ["\\ud800é\\udc00", "\ud800é\udc00"],
  ];

  test.concurrent.each(modes)("is as written: %s %s", async (_, name, builds) => {
    const source = `
        globalThis.tag = strings => [strings.raw[0], strings[0]];
        const text = value => value.toString().match(/tag(\`[^\`]*\`)/)[1].slice(1, -1);
        for (const [f, c] of [${texts.map(([raw]) => `[() => tag\`${raw}\`, class { static a = tag\`${raw}\` }]`)}])
          console.log(JSON.stringify([f(), c.a, new Function("return " + f)()(), new Function("return " + c)().a, text(f), text(c)]));
      `;
    expect(await printed({ [name]: source }, ...builds)).toEqual(
      texts.map(([raw, cooked]) => [...Array(4).fill([raw, cooked]), raw, raw]),
    );
  });

  test.concurrent.each([
    [{}, "// @utf8 @bun", "// @bun"],
    [{ format: "iife" }, "// @utf8 @bun", "// @bun"],
    [{ format: "cjs" }, "// @bun @bun-cjs @utf8", "// @bun @bun-cjs"],
    [{ format: "cjs", bytecode: true }, "// @bun @bytecode @bun-cjs @utf8", "// @bun @bytecode @bun-cjs"],
  ] as [Options, string, string][])("makes only its own chunk UTF-8: %j", async (options, utf8, ascii) => {
    using dir = tempDir("utf8-pragma", {
      "utf8.js": "console.log(String.raw`é`);",
      "ascii.js": "/*! © */ console.log('é', `é${process.pid}`, /é/, String.raw`\\xe9`); if (false) String.raw`é`;",
    });
    const entrypoints = ["utf8.js", "ascii.js"].map(name => join(String(dir), name));
    const { outputs } = await Bun.build({ entrypoints, target: "bun", outdir: join(String(dir), "out"), ...options });
    const texts = await Promise.all(outputs.filter(it => it.kind === "entry-point").map(it => it.text()));
    expect(texts.map(text => text.split("\n")[0])).toEqual([utf8, ascii]);
    expect(texts[1].replace("©", "")).toMatch(/^[\0-\x7f]+$/);
  });

  test.concurrent.each([
    ["// @utf8 @bun\n", "export default f", ""],
    ["#!/usr/bin/env bun\n// @utf8 @bun\n", "export default f", ""],
    ["// @bun @bun-cjs @utf8\n(function(exports, require, module) {", "module.exports = f", "})\n"],
    ["#!/usr/bin/env bun\n// @bun @bun-cjs @utf8\n(function(exports, require, module) {", "module.exports = f", "})\n"],
  ])("is read as UTF-8, and not transpiled, under %j", async (start, exported, end) => {
    const marked = `${start}const f=()=>String.raw\`é€😀\`;${exported}${end}`;
    const files = {
      "a.mjs": `for (const it of [require("./b.js"), await import("./c.js")])
          console.log(JSON.stringify(String(it.default ?? it)));`,
      "b.js": marked,
      "c.js": marked,
    };
    expect(await printed(files)).toEqual(Array(2).fill("()=>String.raw`é€😀`"));
  });

  // The last three have no source map that leads back to the first file.
  const mapped = modes.slice(0, -3);
  test.concurrent.each(mapped)("leaves positions behind it where they are: %s %s", async (_, name, builds) => {
    const source = `const f = () => [String.raw\`é\u2028\u2029😀日本\`, new (String.raw\`\u2028\`, Error)()];
      console.log(JSON.stringify([f()[1].stack.match(/a\\.[cm]js:\\d+:\\d+/)[0], new Function("return " + f)()()[0]]));`;
    const withMaps = builds.map(options => ({ ...options, sourcemap: "linked" as const }));
    expect(await printed({ [name]: source }, ...withMaps)).toEqual([[`${name}:3:8`, "é\u2028\u2029😀日本"]]);
  });

  test.concurrent.each([
    ["// @bun", ""],
    ["// @utf8 @bun", "é"],
    ["// @utf8 @bun", "日本"],
  ])("leaves the names in an inline source map that is not base64 as they are: %s %s", async (pragma, text) => {
    const map = { version: 3, sources: ["café.ts"], sourcesContent: [""], names: [], mappings: ";AAAA" };
    const source = `${pragma}
      console.log(JSON.stringify(new Error(String.raw\`${text}\`).stack.match(/[^\\\\/]+\\.ts/)[0]));
//# sourceMappingURL=data:application/json,${JSON.stringify(map)}`;
    expect(await printed({ "a.js": source })).toEqual(["café.ts"]);
  });

  test.concurrent.each([
    ["é😀", "4 | null.tag(String.raw`é😀`, null.a);\n"],
    ["a\u2028b", "4 | null.tag(String.raw`a\n"],
  ])("is in the lines that are shown for an uncaught error of a bundle: %j", async (text, line) => {
    using dir = tempDir("utf8-pragma", { "a.js": `console.log();\nnull.tag(String.raw\`${text}\`, null.a);` });
    const entrypoints = [join(String(dir), "a.js")];
    const { outputs } = await Bun.build({ entrypoints, target: "bun", outdir: join(String(dir), "out") });
    const { stderr, exitCode } = await run(outputs[0].path);
    expect(stderr).toContain(line);
    expect(exitCode).toBe(1);
  });

  test.concurrent.each([
    ["[String.raw`a\u2028b`, null.a];", "3 | b`, null.a];\n            ^\n"],
    ["[String.raw`\u2029`, new (String.raw`\u2028`, 1)()];", "a.js:3:4\n"],
  ])("shows an uncaught error behind the end of a line where it is: %j", async (code, shown) => {
    using dir = tempDir("utf8-pragma", { "a.js": "// @bun @utf8\n" + code });
    const { stderr, exitCode } = await run(join(String(dir), "a.js"));
    expect(stderr).toContain(shown);
    expect(exitCode).toBe(1);
  });

  test.concurrent.each(modes.slice(0, 3))(
    "has U+FFFD for what is not UTF-8, like Node.js: %s %s",
    async (_, name, builds) => {
      const source =
        "const f = () => String.raw`a\xff\xc3(\xed\xa0\x80`; console.log(JSON.stringify([f(), eval(`(${f})`)()]));";
      expect(await printed({ [name]: Buffer.from(source, "latin1") }, ...builds)).toEqual([
        Array(2).fill("a\ufffd\ufffd(\ufffd\ufffd\ufffd"),
      ]);
    },
  );

  test.concurrent.each(["--watch", "--hot"])("is as written with %s", async flag => {
    using dir = tempDir("utf8-pragma", {
      "a.cjs": `const f = require("./b.cjs"); console.log(f(), new Function("return " + f)()());`,
      "b.cjs": "module.exports = () => String.raw`é`;",
    });
    await using process = Bun.spawn({
      cmd: [bunExe(), flag, "a.cjs"],
      cwd: String(dir),
      env: bunEnv,
      stderr: "pipe",
    });
    const firstLine = async (stream: ReadableStream) => {
      let text = "";
      for await (const chunk of stream.pipeThrough(new TextDecoderStream())) if ((text += chunk).includes("\n")) break;
      return text;
    };
    expect(await Promise.race([firstLine(process.stdout), firstLine(process.stderr)])).toBe("é é\n");
  });

  test.concurrent("is an error with --watch if it is too long for a string", async () => {
    using dir = tempDir("utf8-pragma", {
      "a.cjs": `const f = () => String.raw\`é\`;
        require("bun:internal-for-testing").setSyntheticAllocationLimitForTesting(1 << 20);
        try { require("./b.cjs"); } catch (error) { console.log(new Function("return " + f)()(), error.code); }
        process.kill(process.pid, "SIGKILL");`,
      "b.cjs": "module.exports = String.raw`€" + Buffer.alloc(1 << 20, "a").toString() + "`;",
    });
    expect((await run("--watch", join(String(dir), "a.cjs"))).stdout).toBe("é ERR_STRING_TOO_LONG\n");
  });

  test.concurrent.each(["é", "日本"])("has bytecode in the compile cache: %s", async text => {
    using dir = tempDir("utf8-pragma", {
      "a.cjs": `const f = () => String.raw\`${text}\`; console.log(f(), new Function("return " + f)()());
          // ${Buffer.alloc(64 * 1024, "a").toString()}`,
    });
    const env = {
      ...bunEnv,
      NODE_COMPILE_CACHE: join(String(dir), "bytecode"),
      BUN_JSC_verboseDiskCache: "1",
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(String(dir), "cache"),
      BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE: "1",
    };
    // The second run has the code from the transpiler's cache.
    const runs = [];
    for (let i = 0; i < 2; i++) {
      const { stdout, stderr } = await $`${bunExe()} a.cjs`.cwd(String(dir)).env(env).quiet().nothrow();
      runs.push([String(stdout), String(stderr).includes("Cache hit for sourceCode")]);
    }
    expect(runs).toEqual([false, true].map(isHit => [`${text} ${text}\n`, isHit]));
  });

  test.concurrent("is as written in what bun lint transpiles ahead", async () => {
    using dir = tempDir("utf8-pragma", {
      "eslint.config.mjs": `import rule from "./rule.mjs";
          export default [{ plugins: { p: { rules: { rule } } }, rules: { "p/rule": "error" } }];`,
      "rule.mjs": `const f = () => String.raw\`é\`;
          const message = () => f() + new Function("return " + f)()();
          export default { create: context => ({ Program: node => context.report({ node, message: message() }) }) };`,
      "a.js": "",
    });
    const { stdout, exitCode } = await run("lint", "--cwd", String(dir), "--format=json", "a.js");
    expect(JSON.parse(stdout)[0].messages[0].message).toBe("éé");
    expect(exitCode).toBe(1);
  });

  test.concurrent.each([
    ["// @bun built by @utf8-tools", 2],
    ["// @bun @x@utf8", 2],
    ["// @bun @utf8", 1],
    ["// @bun @utf8 @x", 1],
    ["// @bun @utf8\r", 1],
  ])("makes a file UTF-8 by the whole word: %j", async (pragma, length) => {
    const files = {
      "a.mjs": `console.log(JSON.stringify([require("./b.js").default, require("./c.js").default]));`,
      "b.js": pragma + "\nexport default String.raw`é`.length;",
      "c.js": "// @utf8 @bun\nexport default String(()=>1);",
    };
    expect(await printed(files)).toEqual([[length, "()=>1"]]);
  });

  test.concurrent("is UTF-8 like all that a file with a hashbang imports in a build for another target", async () => {
    using dir = tempDir("utf8-pragma", {
      "bun.mjs": `#!/usr/bin/env bun\nimport { text } from "./text.mjs"; console.log(text);`,
      "node.mjs": `import "./bun.mjs";`,
      "text.mjs": `export const text = "é";`,
    });
    const entrypoints = ["bun.mjs", "node.mjs"].map(name => join(String(dir), name));
    const { outputs } = await Bun.build({ entrypoints, target: "node", outdir: join(String(dir), "out") });
    expect(await Promise.all(outputs.map(output => run(output.path)))).toEqual(
      Array(2).fill({ stdout: "é\n", stderr: "", exitCode: 0 }),
    );
  });

  test.concurrent.each([
    ["exports", `export const café = 1; console.log(café);`],
    ["imports from another chunk", `import { café } from "./shared.mjs"; console.log(café); import("./shared.mjs");`],
  ])("is UTF-8 like the names that a file with a hashbang %s in a build for another target", async (_, code) => {
    using dir = tempDir("utf8-pragma", {
      "bun.mjs": `#!/usr/bin/env bun\n${code}`,
      "shared.mjs": `export let café = Number("1");`,
    });
    const outdir = join(String(dir), "out");
    await Bun.build({ entrypoints: [join(String(dir), "bun.mjs")], target: "node", splitting: true, outdir });
    expect(await run(join(outdir, "bun.js"))).toEqual({ stdout: "1\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("is UTF-8 like the names that are kept for what a file with a hashbang imports", async () => {
    const files = {
      "bun.mjs": `#!/usr/bin/env bun\nimport { café } from "./lib.mjs"; console.log(JSON.stringify(café.name));`,
      "lib.mjs": `export function café() {}`,
    };
    expect(await printed(files, { target: "node", minify: { identifiers: true, keepNames: true } })).toEqual(["café"]);
  });

  test.concurrent.each([
    [
      "module._compile",
      `const load = require.extensions[".js"];
         require.extensions[".js"] = (module, filename) => {
           const compile = module._compile;
           module._compile = (code, filename) => compile.call(module, code, filename);
           load(module, filename);
         };`,
    ],
    ["Module.wrapper", `require("node:module").wrapper[0] += ";";`],
  ])("is as written in a module that goes through %s", async (_, setup) => {
    const files = {
      "a.cjs": `${setup}
          const f = require("./b.js");
          console.log(JSON.stringify([f(), new Function("return " + f)()()]));`,
      "b.js": "module.exports = () => String.raw`é`;",
    };
    expect(await printed(files)).toEqual([["é", "é"]]);
  });

  test.concurrent("is as written in a macro and in what a plugin returns", async () => {
    const files = {
      "a.mjs": `
          import { macro } from "./macro.mjs" with { type: "macro" };
          Bun.plugin({
            name: "virtual",
            setup(build) {
              build.module("virtual", () => ({ loader: "js", contents: "export default () => String.raw\`\\xe9\`" }));
            },
          });
          const { default: f } = await import("virtual");
          console.log(JSON.stringify([macro().length, f(), new Function("return " + f)()()]));
        `,
      "macro.mjs": "const f = () => String.raw`é`; export const macro = () => f() + new Function('return ' + f)()();",
    };
    expect(await printed(files)).toEqual([[2, "é", "é"]]);
  });

  test.concurrent("is as written in the message of an error", async () => {
    const source = `
        for (const f of [() => ({}).tag\`é\`, () => String.raw\`é\`.a.b])
          try { f(); } catch (error) { console.log(JSON.stringify(error.message)); }
      `;
    expect(await printed({ "a.mjs": source })).toEqual([
      "undefined is not a function (near '...({}).tag`é`...')",
      "undefined is not an object (evaluating 'String.raw`é`.a.b')",
    ]);
  });

  test.concurrent("is as written when the code comes from the transpiler's cache", async () => {
    using dir = tempDir("utf8-pragma", {
      "a.mjs": `const f = () => String.raw\`é\`; console.log(f(), new Function("return " + f)()());
          // ${Buffer.alloc(64 * 1024, "a").toString()}`,
      "imports.mjs": `await import("./a.mjs");`,
      "requires.cjs": `require("./a.mjs");`,
    });
    const env = {
      ...bunEnv,
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(String(dir), "cache"),
      BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE: "1",
    };
    for (const entry of ["a.mjs", "a.mjs", "imports.mjs", "requires.cjs"]) {
      await using process = Bun.spawn({ cmd: [bunExe(), entry], cwd: String(dir), env, stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([
        process.stdout.text(),
        process.stderr.text(),
        process.exited,
      ]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "é é\n", stderr: "", exitCode: 0 });
      expect(readdirSync(join(String(dir), "cache"))).toHaveLength(1);
    }
  });

  test.concurrent.each([
    ["next to the bundle", ["--target=bun", "--format=cjs", "--outdir=out"], [bunExe()], "a.js"],
    ["in an executable", ["--compile", "--format=esm", "--outfile=out/a"], [], isWindows ? "a.exe" : "a"],
  ])("is as written when the code comes from bytecode %s", async (_, flags, runner, output) => {
    using dir = tempDir("utf8-pragma", {
      "a.js": `class A { static a = String.raw\`é\` }
          const f = () => String.raw\`é\`;
          console.log(A.a, f(), new Function("return " + A)().a, new Function("return " + f)()());`,
    });
    const cwd = String(dir);
    await $`${bunExe()} build --bytecode ${flags} a.js`.cwd(cwd).env(bunEnv).quiet();
    const { stdout, stderr, exitCode } = await $`${[...runner, join(cwd, "out", output)]}`
      .env({ ...bunEnv, BUN_JSC_verboseDiskCache: "1" })
      .quiet()
      .nothrow();
    expect(stdout.toString()).toBe("é é é é\n");
    expect(stderr.toString()).toContain("[Disk Cache] Cache hit for sourceCode");
    expect(exitCode).toBe(0);
  });

  test.concurrent.each(["--isolate=modules", "--isolate", "--no-isolate"])("works in bun test %s", async flag => {
    const file = `
        import { expect, test } from "bun:test";
        test("text", () => {
          for (const f of [require("./a.cjs"), () => String.raw\`é\`])
            expect([f(), new Function("return " + f)()()]).toEqual(["\\xe9", "\\xe9"]);
        });
      `;
    using dir = tempDir("utf8-pragma", {
      "a.cjs": "module.exports = () => String.raw`é`;",
      "a.test.js": file,
      "b.test.js": file,
    });
    const { stderr, exitCode } = await run("test", "--cwd", String(dir), flag);
    expect(stderr).toContain(" 2 pass\n 0 fail\n");
    expect(exitCode).toBe(0);
  });

  test.concurrent("is as written in the REPL, and ASCII after Bun.Transpiler and --no-bundle", async () => {
    const code = "(() => String.raw`é`)";
    for (const allowBunRuntime of [false, true])
      expect(new Bun.Transpiler({ target: "bun", allowBunRuntime }).transformSync("f" + code)).toMatch(/^[\0-\x7f]+$/);
    using dir = tempDir("utf8-pragma", { "a.js": "f" + code });
    expect((await run("build", "--no-bundle", "--target=bun", join(String(dir), "a.js"))).stdout).toMatch(
      /^[\0-\x7f]+$/,
    );
    expect(await run("repl", "-e", `console.log(${code}(), String(${code}))`)).toEqual({
      stdout: "é () => String.raw`é`\n",
      stderr: "",
      exitCode: 0,
    });
  });
});
