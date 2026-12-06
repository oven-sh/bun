import { spawnSync } from "bun";
import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "fs";
import { bunEnv, bunExe, tempDir } from "harness";
import { tmpdir } from "os";
import { join } from "path";
import { pathToFileURL } from "url";
const preloadModule = `
import {plugin} from 'bun';

plugin({
    setup(build) {
        build.onResolve({ filter: /.*\.txt$/, }, async (args) => {
            return {
                path: args.path,
                namespace: 'boop'
            }
        });
        build.onLoad({ namespace: "boop", filter: /.*/ }, async (args) => {
            return {
                contents: '"hello world"',
                loader: 'json'
            }
        });
    }
});
    `;

const mainModule = `import hey from './hey.txt';

if (hey !== 'hello world') {
    throw new Error('preload test failed, got ' + hey);
}

console.log('Test passed');
process.exit(0);
`;

const bunfig = `preload = ["./preload.js"]`;

describe("preload", () => {
  test.todo("works", async () => {
    const preloadDir = join(realpathSync(tmpdir()), "bun-preload-test");
    mkdirSync(preloadDir, { recursive: true });
    const preloadPath = join(preloadDir, "preload.js");
    const mainPath = join(preloadDir, "main.js");
    const bunfigPath = join(preloadDir, "bunfig.toml");
    await Bun.write(preloadPath, preloadModule);
    await Bun.write(mainPath, mainModule);
    await Bun.write(bunfigPath, bunfig);

    const cmds = [
      [bunExe(), "run", mainPath],
      [bunExe(), mainPath],
    ];

    for (let cmd of cmds) {
      const { stderr, exitCode, stdout } = spawnSync({
        cmd,
        cwd: preloadDir,
        stderr: "pipe",
        stdout: "pipe",
        env: bunEnv,
      });

      expect(stderr.toString()).toBe("");
      expect(stdout.toString()).toContain("Test passed");
      expect(exitCode).toBe(0);
    }
  });

  test.todo("works from CLI", async () => {
    const preloadDir = join(realpathSync(tmpdir()), "bun-preload-test4");
    mkdirSync(preloadDir, { recursive: true });
    const preloadPath = join(preloadDir, "preload.js");
    const mainPath = join(preloadDir, "main.js");
    await Bun.write(preloadPath, preloadModule);
    await Bun.write(mainPath, mainModule);

    const cmds = [
      [bunExe(), "-r=" + preloadPath, "run", mainPath],
      [bunExe(), "-r=" + preloadPath, mainPath],
    ];

    for (let cmd of cmds) {
      const { stderr, exitCode, stdout } = spawnSync({
        cmd,
        cwd: preloadDir,
        stderr: "pipe",
        stdout: "pipe",
        env: bunEnv,
      });

      expect(stderr.toString()).toBe("");
      expect(stdout.toString()).toContain("Test passed");
      expect(exitCode).toBe(0);
    }
  });

  describe("as entry point", () => {
    const preloadModule = `
import {plugin} from 'bun';
console.log('preload')
plugin({
    setup(build) {
        build.onResolve({ filter: /.*\.txt$/, }, async (args) => {
            return {
                path: args.path,
                namespace: 'boop'
            }
        });
        build.onLoad({ namespace: "boop", filter: /.*/ }, async (args) => {
            return {
                contents: 'console.log("Test passed")',
                loader: 'js'
            }
        });
    }
});
    `;

    test.todo("works from CLI", async () => {
      const preloadDir = join(realpathSync(tmpdir()), "bun-preload-test6");
      mkdirSync(preloadDir, { recursive: true });
      const preloadPath = join(preloadDir, "preload.js");
      const mainPath = join(preloadDir, "boop.txt");
      await Bun.write(preloadPath, preloadModule);
      await Bun.write(mainPath, "beep");

      const cmds = [
        [bunExe(), "-r=" + preloadPath, "run", mainPath],
        [bunExe(), "-r=" + preloadPath, mainPath],
      ];

      for (let cmd of cmds) {
        const { stderr, exitCode, stdout } = spawnSync({
          cmd,
          cwd: preloadDir,
          stderr: "pipe",
          stdout: "pipe",
          env: bunEnv,
        });

        expect(stderr.toString()).toBe("");
        expect(stdout.toString()).toContain("Test passed");
        expect(exitCode).toBe(0);
      }
    });
  });

  test("throws an error when preloaded module fails to execute", async () => {
    const preloadModule = "throw new Error('preload test failed');";

    const preloadDir = join(realpathSync(tmpdir()), "bun-preload-test3");
    mkdirSync(preloadDir, { recursive: true });
    const preloadPath = join(preloadDir, "preload.js");
    const mainPath = join(preloadDir, "main.js");
    const bunfigPath = join(preloadDir, "bunfig.toml");
    await Bun.write(preloadPath, preloadModule);
    await Bun.write(mainPath, mainModule);
    await Bun.write(bunfigPath, bunfig);

    const cmds = [
      [bunExe(), "run", mainPath],
      [bunExe(), mainPath],
    ];

    for (let cmd of cmds) {
      const { stderr, exitCode, stdout } = spawnSync({
        cmd,
        cwd: preloadDir,
        stderr: "pipe",
        stdout: "pipe",
        env: bunEnv,
      });

      expect(stderr.toString()).toContain("preload test failed");
      expect(stdout.toString()).toBe("");
      expect(exitCode).toBe(1);
    }
  });

  // node:sys is another name of node:util.
  test.concurrent.each(["--preload", "--import", "--require"])("%s of a builtin by an alias", async flag => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), flag, "node:sys", "-e", "console.log('main ran')"],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "main ran\n", stderr: "", exitCode: 0 });
  });

  test("throws an error when preloaded module not found", async () => {
    const bunfig = `preload = ["./bad-file.js"]`;

    const preloadDir = join(realpathSync(tmpdir()), "bun-preload-test2");
    mkdirSync(preloadDir, { recursive: true });
    const preloadPath = join(preloadDir, "preload.js");
    const mainPath = join(preloadDir, "main.js");
    const bunfigPath = join(preloadDir, "bunfig.toml");
    await Bun.write(preloadPath, preloadModule);
    await Bun.write(mainPath, mainModule);
    await Bun.write(bunfigPath, bunfig);

    const cmds = [
      [bunExe(), "run", mainPath],
      [bunExe(), mainPath],
    ];

    for (let cmd of cmds) {
      const { stderr, exitCode, stdout } = spawnSync({
        cmd,
        cwd: preloadDir,
        stderr: "pipe",
        stdout: "pipe",
        env: bunEnv,
      });

      expect(stderr.toString()).toContain("preload not found: ");
      expect(stdout.toString()).toBe("");
      expect(exitCode).toBe(1);
    }
  });

  test("reports a preloaded node: module that doesn't exist", async () => {
    using dir = tempDir("preload-missing-builtin", { "main.js": `console.log("main ran");` });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--preload", "node:does_not_exist", "main.js"],
      cwd: String(dir),
      stderr: "pipe",
      stdout: "pipe",
      env: bunEnv,
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "",
      stderr: expect.stringContaining("error: No such built-in module: node:does_not_exist\n"),
      exitCode: 1,
    });
  });

  describe.concurrent("one after the other", () => {
    async function run(files, entry = ["--preload", "./first.js", "--preload", "./second.js", "main.js"]) {
      using dir = tempDir("preload-order", { "main.js": `console.log("main");`, ...files });
      await using proc = Bun.spawn({ cmd: [bunExe(), ...entry], cwd: String(dir), stderr: "pipe", env: bunEnv });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout, stderr, exitCode };
    }

    test("each starts once the top-level await of the one before has finished", async () => {
      const files = {
        "first.js": `await new Promise(setImmediate); console.log("first");`,
        "second.js": `await new Promise(setImmediate); console.log("second");`,
      };
      expect(await run(files)).toEqual({ stdout: "first\nsecond\nmain\n", stderr: "", exitCode: 0 });
    });

    test("the entry point starts before promises that a preload did not await, like node --import", async () => {
      const files = {
        "first.js": "",
        "second.js": `(async () => { for (let i = 0; i < 100; i++) await 0; console.log("not awaited"); })();`,
      };
      expect(await run(files)).toEqual({ stdout: "main\nnot awaited\n", stderr: "", exitCode: 0 });
    });

    test("resolves them from the same directory if one calls process.chdir()", async () => {
      const files = {
        "first.js": `process.chdir("other");`,
        "second.js": `console.log("second");`,
        "other/second.js": `console.log("other");`,
      };
      expect(await run(files)).toEqual({ stdout: "second\nmain\n", stderr: "", exitCode: 0 });
    });

    test("reports a later one that is missing", async () => {
      expect(await run({ "first.js": `console.log("first");` })).toEqual({
        stdout: "first\n",
        stderr: expect.stringContaining('error: preload not found: "./second.js"'),
        exitCode: 1,
      });
    });

    test("reports the error of the entry point without Promise.prototype.then", async () => {
      const files = {
        "first.js": "",
        "second.js": `delete Promise.prototype.then;`,
        "main.js": `await 0; throw new Error("from main");`,
      };
      expect(await run(files)).toEqual({
        stdout: "",
        stderr: expect.stringContaining("error: from main"),
        exitCode: 1,
      });
    });

    test("a Worker exits with code 13 if one never finishes", async () => {
      const files = {
        "first.js": `await new Promise(() => {});`,
        "parent.js": `new Worker("./main.js", { preload: ["./first.js"] }).addEventListener("close", e => console.log(e.code));`,
      };
      expect(await run(files, ["parent.js"])).toEqual({ stdout: "13\n", stderr: "", exitCode: 0 });
    });
  });

  describe("with --hot", () => {
    function spawnHot(dir) {
      const proc = Bun.spawn({
        cmd: [bunExe(), "--hot", "--no-clear-screen", "--preload", "./first.js", "--preload", "./second.js", "main.js"],
        cwd: String(dir),
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      // Resolves to all the text read so far once it includes `expected` or the stream ends.
      const collect = stream => {
        const reader = stream.getReader();
        const decoder = new TextDecoder();
        let text = "";
        return async expected => {
          while (!text.includes(expected)) {
            const { done, value } = await reader.read();
            if (done) break;
            text += decoder.decode(value, { stream: true });
          }
          return text;
        };
      };
      return { proc, stdout: collect(proc.stdout), stderr: collect(proc.stderr) };
    }

    test("waits for the preloads to finish when a reload arrives while they load", async () => {
      using dir = tempDir("preload-hot", {
        "first.js": `
          if (!globalThis.savedOnce) {
            globalThis.savedOnce = true;
            const fs = require("node:fs");
            fs.writeFileSync(__filename, fs.readFileSync(__filename));
          }
          console.log("first ran");
        `,
        "second.js": `console.log("second ran");`,
        "main.js": `console.log("main ran");`,
      });
      const { proc, stdout } = spawnHot(dir);
      await using _ = proc;
      expect(await stdout("main ran\nmain ran\n")).toStartWith("first ran\nsecond ran\nmain ran\nmain ran\n");
    });

    test("reports a preload that was deleted before a reload, and the next reload still runs", async () => {
      using dir = tempDir("preload-hot", {
        // After a preload fails, every reload loads the preloads again.
        "first.js": `throw new Error("from first.js");`,
        "second.js": `console.log("second ran");`,
        "main.js": `console.log("main ran");`,
      });
      const { proc, stdout, stderr } = spawnHot(dir);
      await using _ = proc;
      expect(await stderr("error: from first.js")).toContain("error: from first.js");
      rmSync(join(String(dir), "first.js"));
      writeFileSync(join(String(dir), "main.js"), `console.log("main ran");`);
      expect(await stderr('preload not found: "./first.js"')).toContain('preload not found: "./first.js"');
      writeFileSync(join(String(dir), "first.js.new"), `console.log("first ran");`);
      renameSync(join(String(dir), "first.js.new"), join(String(dir), "first.js"));
      writeFileSync(join(String(dir), "main.js"), `console.log("main ran");`);
      expect(await stdout("main ran\n")).toContain("first ran\nsecond ran\nmain ran\n");
    });

    test("runs microtasks after each immediate while a reload loads the preloads again", async () => {
      using dir = tempDir("preload-hot", {
        "first.js": `throw new Error("from first.js");`,
        "second.js": `
          setImmediate(() => queueMicrotask(() => console.log("microtask")));
          await new Promise(resolve => setImmediate(() => (console.log("immediate"), resolve())));
        `,
        "main.js": `console.log("main ran");`,
      });
      const { proc, stdout, stderr } = spawnHot(dir);
      await using _ = proc;
      expect(await stderr("error: from first.js")).toContain("error: from first.js");
      writeFileSync(join(String(dir), "first.js"), "// fixed");
      expect(await stdout("main ran\n")).toStartWith("microtask\nimmediate\nmain ran\n");
    });
  });
});

test("the parent of a preloaded module can require", async () => {
  using dir = tempDir("preload-parent-require", {
    "preload.cjs": `console.log(module.parent.id, module.parent.require(require.resolve("./other.cjs")));`,
    "other.cjs": `module.exports = "other";`,
    "main.cjs": ``,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-r", "./preload.cjs", "main.cjs"],
    cwd: String(dir),
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: "internal/preload other\n", exitCode: 0 });
});

test.concurrent.each([
  ["--preload", ""],
  ["--import", ""],
  ["--import", "?a=b"],
  ["--import", "#c"],
  ["--import", "?a=b#c"],
])("%s takes a file URL that ends in %j", async (flag, suffix) => {
  using dir = tempDir("preload-url", {
    "a b é/preload.mjs": `console.log(import.meta.url);`,
    "main.mjs": `console.log("main");`,
  });
  const url = pathToFileURL(join(String(dir), "a b é/preload.mjs")).href + suffix;
  await using proc = Bun.spawn({
    cmd: [bunExe(), flag, url, "main.mjs"],
    cwd: String(dir),
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: `${url}\nmain\n`, exitCode: 0 });
});

test.concurrent.each(["C#", "a%20b", "a#1", "100%"])("--preload takes file:// and a path through %j", async name => {
  using dir = tempDir("preload-path", {
    [`${name}/preload.mjs`]: `console.log("as written");`,
    "a b/preload.mjs": `console.log("decoded");`,
    "a.mjs": `console.log("cut");`,
    "main.mjs": `console.log("main");`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--preload", "file://" + join(String(dir), name, "preload.mjs"), "main.mjs"],
    cwd: String(dir),
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: "as written\nmain\n", exitCode: 0 });
});

test.concurrent.each([true, false])("--preload takes the host of a file URL for no package (%p)", async installed => {
  let requests = 0;
  using registry = Bun.serve({ port: 0, fetch: () => (requests++, new Response("", { status: 404 })) });
  using dir = tempDir("preload-host", {
    "preload.mjs": `console.log("file");`,
    "main.mjs": `console.log("main");`,
    ...(installed && { "node_modules/localhost/package.json": `{ "exports": { "./*": "./index.mjs" } }` }),
    ...(installed && { "node_modules/localhost/index.mjs": `console.log("package");` }),
  });
  const url = pathToFileURL(join(String(dir), "preload.mjs")).href.replace("file://", "file://localhost");
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--preload", url, "main.mjs"],
    cwd: String(dir),
    env: { ...bunEnv, BUN_CONFIG_REGISTRY: registry.url.href },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, requests, exitCode }).toEqual({
    stdout: "file\nmain\n",
    stderr: "",
    requests: 0,
    exitCode: 0,
  });
});

test.concurrent.each(["pkg", "pkg/index.js"])("--preload finds file://%s in node_modules", async name => {
  using dir = tempDir("preload-package", {
    "node_modules/pkg/index.js": `console.log("package");`,
    "main.mjs": `console.log("main");`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--preload", "file://" + name, "main.mjs"],
    cwd: String(dir),
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect({ stdout, exitCode }).toEqual({ stdout: "package\nmain\n", exitCode: 0 });
});
