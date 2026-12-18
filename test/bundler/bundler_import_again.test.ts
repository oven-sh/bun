import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";

// An import() of a module that is done is answered before one that is called after it. The output is the one of Node.js.
const cases: Record<string, { files: Record<string, string>; stdout: string[] }> = {
  "the module has a top-level await": {
    files: {
      "main.mjs": `
        await import("./a.mjs");
        import("./a.mjs").then(() => console.log("a"));
        import("./b.mjs").then(() => console.log("b"));`,
      "a.mjs": `await 0; export const a = 1;`,
      "b.mjs": `export const b = 1;`,
    },
    stdout: ["a", "b"],
  },
  "the module imports one with a top-level await": {
    files: {
      "main.mjs": `
        await import("./a.mjs");
        import("./a.mjs").then(() => console.log("a"));
        import("./b.mjs").then(() => console.log("b"));`,
      "a.mjs": `import "./t.mjs"; export const a = 1;`,
      "t.mjs": `await 0;`,
      "b.mjs": `export const b = 1;`,
    },
    stdout: ["a", "b"],
  },
  "an import statement has loaded the module": {
    files: {
      "main.mjs": `
        import { a } from "./a.mjs";
        import("./a.mjs").then(() => console.log("a", a));
        import("./b.mjs").then(() => console.log("b"));`,
      "a.mjs": `await 0; export const a = 1;`,
      "b.mjs": `export const b = 1;`,
    },
    stdout: ["a 1", "b"],
  },
  "a page reads what the answer to the import() in front of its own sets": {
    files: {
      "main.mjs": `
        await import("./config.mjs");
        import("./config.mjs").then(() => { globalThis.lang = "de"; });
        import("./page.mjs").then(page => page.default());`,
      "config.mjs": `export const config = await Promise.resolve({ lang: "none" });`,
      "page.mjs": `export default () => console.log("page sees", globalThis.lang);`,
    },
    stdout: ["page sees de"],
  },
  "the module is in an import cycle that is loaded through two of its modules": {
    files: {
      "main.mjs": `
        await import("./x.mjs"); await import("./y.mjs");
        import("./x.mjs").then(() => console.log("x"));
        import("./y.mjs").then(() => console.log("y"));
        import("./b.mjs").then(() => console.log("b"));`,
      "x.mjs": `import "./y.mjs"; export const x = 1;`,
      "y.mjs": `import "./x.mjs"; await 0; export const y = 1;`,
      "b.mjs": `export const b = 1;`,
    },
    stdout: ["x", "y", "b"],
  },
  "the module imports itself while it waits": {
    files: {
      "main.mjs": `await import("./server.mjs"); console.log("main");`,
      "server.mjs": `
        import "./config.mjs"; import { state } from "./store.mjs";
        import("./server.mjs").then(() => console.log("server sees", state.value));
        await 0;`,
      "config.mjs": `
        import { state } from "./store.mjs"; import "./server.mjs";
        import("./config.mjs").then(() => { state.value = "set"; });`,
      "store.mjs": `export const state = { value: undefined };`,
    },
    stdout: ["main", "server sees set"],
  },
  "the code behind the first import() runs before the module": {
    files: {
      "main.mjs": `import("./a.mjs").then(() => console.log("got a")); console.log("main");`,
      "a.mjs": `console.log("a"); await 0;`,
    },
    stdout: ["main", "a", "got a"],
  },
  "the module has failed": {
    files: {
      "main.mjs": `
        await import("./a.mjs").catch(() => {});
        import("./a.mjs").catch(e => console.log("a failed", e.message));
        import("./b.mjs").then(() => console.log("b"));`,
      "a.mjs": `await 0; throw new Error("once");`,
      "b.mjs": `export const b = 1;`,
    },
    stdout: ["a failed once", "b"],
  },
};

async function run(cwd: string, file: string) {
  await using proc = Bun.spawn({ cmd: [bunExe(), file], cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent.each(Object.keys(cases))("%s", name => {
  const { files, stdout } = cases[name];
  const expected = { stdout: stdout.join("\n") + "\n", stderr: "", exitCode: 0 };

  test.each([false, true])("minify: %p", async minify => {
    using dir = tempDir("import-again", files);
    const cwd = String(dir);
    const { outputs } = await Bun.build({ entrypoints: [join(cwd, "main.mjs")], target: "bun", minify });
    await Bun.write(join(cwd, "out.mjs"), await outputs[0].text());
    expect(await run(cwd, "out.mjs")).toEqual(expected);
  });

  test("without a bundle", async () => {
    using dir = tempDir("import-again-source", files);
    expect(await run(String(dir), "main.mjs")).toEqual(expected);
  });
});
