import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, nodeExe, tempDir } from "harness";
import { join } from "path";

const wait = `await new Promise(resolve => setTimeout(resolve, 5));`;
const setup = { "setup.mjs": `${wait} globalThis.config = "ready";` };
const use = { "use.mjs": `import "./setup.mjs"; console.log("config is", globalThis.config);` };

// With --splitting, "setup.mjs" and "use.mjs" get files of their own, as not all entry points load both.
const cases: Record<string, { files: Record<string, string>; stdout: string[]; entryPoints?: string[] }> = {
  "entry points": {
    files: {
      ...setup,
      ...use,
      "main.mjs": `import "./use.mjs"; console.log("main");`,
      "b.mjs": `import "./use.mjs";`,
      "c.mjs": `import "./setup.mjs";`,
    },
    entryPoints: ["main.mjs", "b.mjs", "c.mjs"],
    stdout: ["config is ready", "main"],
  },
  "import()": {
    files: {
      ...setup,
      ...use,
      "main.mjs": `await Promise.all([import("./a.mjs"), import("./b.mjs"), import("./c.mjs")]); console.log("main");`,
      "a.mjs": `import "./use.mjs";`,
      "b.mjs": `import "./use.mjs";`,
      "c.mjs": `import "./setup.mjs";`,
    },
    stdout: ["config is ready", "main"],
  },
  "an await in a file that the setup imports": {
    files: {
      "db.mjs": `${wait} globalThis.db = "ready";`,
      "setup.mjs": `import "./db.mjs"; globalThis.config = globalThis.db;`,
      ...use,
      "main.mjs": `import "./use.mjs";`,
      "b.mjs": `import "./use.mjs";`,
      "c.mjs": `import "./setup.mjs";`,
      "d.mjs": `import "./db.mjs";`,
    },
    entryPoints: ["main.mjs", "b.mjs", "c.mjs", "d.mjs"],
    stdout: ["config is ready"],
  },
  "a file behind the await in the same chunk": {
    files: {
      "waits.mjs": wait,
      "setup.mjs": `globalThis.config = "ready";`,
      ...use,
      "main.mjs": `import "./waits.mjs"; import "./use.mjs";`,
      "b.mjs": `import "./waits.mjs"; import "./use.mjs";`,
      "c.mjs": `import "./waits.mjs"; import "./setup.mjs";`,
    },
    entryPoints: ["main.mjs", "b.mjs", "c.mjs"],
    stdout: ["config is ready"],
  },
  "a re-export that nobody uses": {
    files: {
      "setup.mjs": `${wait} globalThis.config = "ready"; export const unused = 1;`,
      "use.mjs": `export * from "./setup.mjs"; export { unused as other } from "./setup.mjs"; console.log("config is", globalThis.config);`,
      "main.mjs": `import "./use.mjs";`,
      "b.mjs": `import "./use.mjs";`,
      "c.mjs": `import "./setup.mjs";`,
    },
    entryPoints: ["main.mjs", "b.mjs", "c.mjs"],
    stdout: ["config is ready"],
  },
  // "resolves.mjs" imports only what comes before the await, so the two must not wait for each other.
  "a module that resolves what another chunk awaits": {
    files: {
      "promise.mjs": `globalThis.promise = Promise.withResolvers();`,
      "waits.mjs": `import "./promise.mjs"; console.log("got", await globalThis.promise.promise);`,
      "resolves.mjs": `import "./promise.mjs"; globalThis.promise.resolve("value");`,
      "main.mjs": `import "./waits.mjs"; import "./resolves.mjs"; console.log("main");`,
      "b.mjs": `import "./waits.mjs"; import "./resolves.mjs";`,
      "c.mjs": `import "./waits.mjs";`,
    },
    entryPoints: ["main.mjs", "b.mjs", "c.mjs"],
    stdout: ["got value", "main"],
  },
  // "waits.mjs" and "setup.mjs" can't be in one chunk: the chunk of "resolves.mjs" waits for the latter only.
  "a module that needs the setup, and that another file of its chunk waits for": {
    files: {
      "setup.mjs": `${wait} globalThis.promise = Promise.withResolvers(); globalThis.config = "ready";`,
      "waits.mjs": `import "./setup.mjs"; console.log("got", await globalThis.promise.promise);`,
      "resolves.mjs": `import "./setup.mjs"; console.log("config is", globalThis.config); globalThis.promise.resolve("value");`,
      "main.mjs": `import "./waits.mjs"; import "./resolves.mjs"; console.log("main");`,
      "b.mjs": `import "./waits.mjs"; import "./resolves.mjs";`,
      "c.mjs": `import "./waits.mjs";`,
    },
    entryPoints: ["main.mjs", "b.mjs", "c.mjs"],
    stdout: ["config is ready", "got value", "main"],
  },
  "a module that resolves the await which the next one in its chunk needs": {
    files: {
      "promise.mjs": `globalThis.promise = Promise.withResolvers();`,
      "setup.mjs": `import "./promise.mjs"; globalThis.config = await globalThis.promise.promise;`,
      "resolves.mjs": `import "./promise.mjs"; globalThis.promise.resolve("ready");`,
      "use.mjs": `import "./setup.mjs"; console.log("config is", globalThis.config);`,
      "main.mjs": `import "./setup.mjs"; import "./resolves.mjs"; import "./use.mjs"; console.log("main");`,
      "b.mjs": `import "./setup.mjs"; import "./resolves.mjs"; import "./use.mjs";`,
      "c.mjs": `import "./setup.mjs";`,
    },
    entryPoints: ["main.mjs", "b.mjs", "c.mjs"],
    stdout: ["config is ready", "main"],
  },
  "a chunk that waits for another only because it uses a value": {
    files: {
      "wait.mjs": wait,
      "value.mjs": `export const value = ["ready"];`,
      "setup.mjs": `import { value } from "./value.mjs"; globalThis.config = value[0];`,
      "use.mjs": `import "./setup.mjs"; console.log("config is", globalThis.config);`,
      "main.mjs": `import "./wait.mjs"; import "./use.mjs"; console.log("main");`,
      "b.mjs": `import "./wait.mjs"; import "./use.mjs";`,
      "c.mjs": `import "./wait.mjs"; import "./setup.mjs";`,
      "d.mjs": `import "./wait.mjs"; import { value } from "./value.mjs"; console.log(value);`,
    },
    entryPoints: ["main.mjs", "b.mjs", "c.mjs", "d.mjs"],
    stdout: ["config is ready", "main"],
  },
};

async function run(cmd: string[], cwd: string) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim().split("\n"), stderr, exitCode };
}

describe.concurrent("a chunk waits for a top-level await in another one", () => {
  for (const [name, { files, stdout, entryPoints = ["main.mjs"] }] of Object.entries(cases)) {
    test.each([false, true])(`${name}, minify: %p`, async minify => {
      using dir = tempDir("splitting-top-level-await", { "package.json": `{ "type": "module" }`, ...files });
      const cwd = String(dir);
      await Bun.build({
        entrypoints: entryPoints.map(it => join(cwd, it)),
        outdir: join(cwd, "out"),
        target: "node",
        splitting: true,
        minify,
      });
      const expected = { stdout, stderr: "", exitCode: 0 };
      for (const exe of [bunExe(), nodeExe()]) {
        if (!exe) continue;
        expect(await run([exe, "main.mjs"], cwd)).toEqual(expected);
        expect(await run([exe, "out/main.js"], cwd)).toEqual(expected);
      }
    });
  }
});
