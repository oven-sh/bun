import { describe, expect, test } from "bun:test";
import { realpathSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { pathToFileURL } from "url";
import { isHardened } from "../../../aot/hardened";

const files = {
  "module.mjs": `
    let count = 0;
    export const increment = () => ++count;
    export const url = import.meta.url;
  `,
  "a b/ä日.mjs": `export const { url, dirname } = import.meta;`,
  "data.json": `{ "name": "data" }`,
};

async function run(
  main: string,
  {
    compile = false,
    buildArguments = [],
    ...more
  }: { compile?: boolean; buildArguments?: string[]; [path: string]: unknown } = {},
) {
  using dir = tempDir("file-url-with-a-query", { ...files, ...(more as Record<string, string>), "main.mjs": main });
  const cwd = realpathSync(String(dir));
  let cmd = [bunExe(), "main.mjs"];
  if (compile) {
    const outfile = join(cwd, isWindows ? "main.exe" : "main");
    const build = [bunExe(), "build", "--compile", "main.mjs", ...buildArguments, "--outfile", outfile];
    await using proc = Bun.spawn({ cmd: build, cwd, env: bunEnv, stdout: "ignore", stderr: "pipe" });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: expect.any(String), exitCode: 0 });
    cmd = [outfile];
  }
  const env = { ...bunEnv, ROOT: pathToFileURL(cwd).href, FOLDER: cwd };
  await using proc = Bun.spawn({ cmd, cwd, env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
  const root = pathToFileURL(cwd).href;
  return JSON.parse(stdout.replaceAll(root, "<root>"));
}

// TODO: remove. On Windows 2019 the first import() of a run took more than 5 s three times, and this shows what it waited for.
const timing = `
  import { afterAll } from "bun:test";
  import { freemem } from "os";
  const steps = [];
  const step = name => {
    const { userCPUTime, systemCPUTime, majorPageFault, minorPageFault, fsRead } = process.resourceUsage();
    steps.push({
      name,
      ms: Math.round(performance.now()),
      cpu: Math.round((userCPUTime + systemCPUTime) / 1000),
      pageFaults: majorPageFault + minorPageFault,
      fsRead,
      freeMB: Math.round(freemem() / 2 ** 20),
    });
  };
  step("file");
  afterAll(() => {
    step("end");
    if (steps.at(-1).ms - steps[0].ms > 2000) for (const entry of steps) console.error(JSON.stringify(entry));
  });
`;

// A Bun built with --hardened=on only runs compiled code that is part of an executable, and no code from disk beside it.
const flagsOfTestRuns: string[][] = isHardened ? [[]] : [[], ["--aot"]];
const eachTestRun = test.each(flagsOfTestRuns.map(flags => [flags]));

describe.concurrent("import of a file URL with a query", () => {
  test.each([false, true])("each query makes a module of its own (executable: %p)", async compile => {
    const main = `
      const { ROOT } = process.env;
      const [first, second, again] = await Promise.all(
        ["?1", "?2", "?1"].map(query => import(ROOT + "/module.mjs" + query)),
      );
      first.increment();
      console.log(JSON.stringify([first === again, first === second, again.increment(), second.increment(), first.url, second.url]));
    `;
    const expected = [true, false, 2, 1, "<root>/module.mjs?1", "<root>/module.mjs?2"];
    expect(await run(main, { compile })).toEqual(expected);
  });

  describe.each([
    ["--compile", []],
    ["--compile --aot", ["--aot"]],
  ])("%s", (_, flags) => {
    test("a file in the executable is one module, whatever the query", async () => {
      const main = `
        const url = file => new URL(file, import.meta.url);
        const load = async (file, query) => [
          await import(url(file).href),
          await import(url(file + query)),
          await import(url(file + "?2").href),
        ];
        const modules = await load("./module.mjs", "?1");
        const files = (await load("./file.cjs", "?1")).map(file => file.default);
        const names = [];
        for (const file of ["./é.mjs", "./日.mjs"]) names.push(new Set(await load(file, "?1")).size);
        const worker = new Worker(url("./worker.mjs?1"));
        const answer = await new Promise((resolve, reject) => {
          worker.onmessage = ({ data }) => resolve(data);
          worker.onerror = reject;
        });
        worker.terminate();
        console.log(JSON.stringify({
          counts: modules.map(module => module.increment()),
          urls: new Set(modules.map(module => module.url)).size,
          runs: files.map(file => file.runs),
          names,
          answer,
        }));
      `;
      const found = await run(main, {
        compile: true,
        buildArguments: [...flags, "./module.mjs", "./file.cjs", "./worker.mjs", "./é.mjs", "./日.mjs"],
        "file.cjs": `globalThis.runs = (globalThis.runs ?? 0) + 1; module.exports = { runs: globalThis.runs };`,
        "worker.mjs": `postMessage("started");`,
        "é.mjs": `export default "Latin-1";`,
        "日.mjs": `export default "not Latin-1";`,
      });
      expect(found).toEqual({ counts: [1, 2, 3], urls: 1, runs: [1, 1, 1], names: [1, 1], answer: "started" });
    });
  });

  test.skipIf(isHardened)("an executable of --aot that loads code from disk", async () => {
    const main = `
      const load = async query => (await import(process.env.ROOT + "/module.mjs" + query)).increment();
      console.log(JSON.stringify([await load("?1"), await load("?2"), await load("?1")]));
    `;
    const buildArguments = ["--aot", "--aot-allow-code-from-disk"];
    expect(await run(main, { compile: true, buildArguments })).toEqual([1, 1, 2]);
  });

  test.each(flagsOfTestRuns.map(flags => [flags]))(
    "each query makes a module of its own in `bun test` %j",
    async flags => {
      using dir = tempDir("file-url-with-a-query-test-run", {
        ...files,
        "query.test.mjs": `
        import { expect, test } from "bun:test";
        import * as whole from "./module.mjs";
        test("queries", async () => {
          const load = query => import(new URL("./module.mjs" + query, import.meta.url).href);
          const [none, first, second, again] = [await load(""), await load("?1"), await load("?2"), await load("?1")];
          expect([none === whole, first === whole, first === second, first === again]).toEqual([true, false, false, true]);
          expect([first.url, second.url].map(url => url.split("/").pop())).toEqual(["module.mjs?1", "module.mjs?2"]);
        });
      `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", ...flags, "query.test.mjs"],
        cwd: String(dir),
        env: bunEnv,
        stdout: "ignore",
        stderr: "pipe",
      });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(stderr).toContain(" 1 pass");
      expect(exitCode).toBe(0);
    },
  );

  test("a file that has changed is loaded again", async () => {
    const main = `
      import { writeFileSync } from "fs";
      const values = [];
      for (const [time, text] of ["one", "two, and longer"].entries()) {
        writeFileSync(process.env.FOLDER + "/config.mjs", "export default " + JSON.stringify(text));
        values.push((await import(process.env.ROOT + "/config.mjs?t=" + time)).default);
      }
      console.log(JSON.stringify(values));
    `;
    expect(await run(main)).toEqual(["one", "two, and longer"]);
  });

  test("the URL and the path of a file name the same module", async () => {
    const main = `
      const { ROOT, FOLDER } = process.env;
      const load = query => Promise.all([import(ROOT + "/module.mjs" + query), import(FOLDER + "/module.mjs" + query)]);
      const same = (await Promise.all(["", "?1"].map(load))).map(([byURL, byPath]) => byURL === byPath);
      console.log(JSON.stringify(same));
    `;
    expect(await run(main)).toEqual([true, true]);
  });

  test("a URL object, escapes in the path and in the query, and a fragment", async () => {
    const main = `
      import { pathToFileURL } from "url";
      const { ROOT, FOLDER } = process.env;
      const url = pathToFileURL(FOLDER + "/a b/ä日.mjs");
      url.searchParams.set("name", "x y&z");
      const module = await import(url);
      const inFragment = await import(ROOT + "/module.mjs#a?b");
      const emptyQuery = await import(ROOT + "/module.mjs?");
      console.log(JSON.stringify([
        module.url, module.dirname === FOLDER + (process.platform === "win32" ? "\\\\" : "/") + "a b",
        inFragment.url, emptyQuery === (await import("./module.mjs")),
      ]));
    `;
    expect(await run(main)).toEqual(["<root>/a%20b/%C3%A4%E6%97%A5.mjs?name=x+y%26z", true, "<root>/module.mjs", true]);
  });

  test("JSON", async () => {
    const main = `
      const load = query => import(process.env.ROOT + "/data.json" + query, { with: { type: "json" } });
      const [first, second, again] = [await load("?1"), await load("?2"), await load("?1")];
      console.log(JSON.stringify([first === second, first === again, first.default]));
    `;
    expect(await run(main)).toEqual([false, true, { name: "data" }]);
  });

  // With a path in place of the URL each query makes a copy of a CommonJS file.
  test.each([false, true])("a CommonJS file is the module that require() has (executable: %p)", async compile => {
    const main = `
      import { existsSync } from "fs";
      import { createRequire } from "module";
      const { ROOT, FOLDER } = process.env;
      const require = createRequire(FOLDER + "/main.mjs");
      const load = async query => (await import(ROOT + "/file.cjs" + query)).default;
      const [first, second] = [await load("?1"), await load("?2")];
      const required = require("./file.cjs");
      const { default: copy } = await import(FOLDER + "/file.cjs?3");
      console.log(JSON.stringify({
        name: first.filename.slice(FOLDER.length + 1),
        exists: existsSync(first.filename),
        same: [first === second, first === required, (await load("")) === required],
        cached: Object.keys(require.cache).filter(key => key.endsWith("/file.cjs") || key.endsWith("\\\\file.cjs")).length,
        copy: copy === required,
        runs: globalThis.runs,
      }));
    `;
    const file = `globalThis.runs = (globalThis.runs ?? 0) + 1; module.exports = { filename: __filename };`;
    expect(await run(main, { compile, "file.cjs": file })).toEqual({
      name: "file.cjs",
      exists: true,
      same: [true, true, true],
      cached: 1,
      copy: false,
      runs: 2,
    });
  });

  test("a CommonJS file that require() has loaded before", async () => {
    const main = `
      import { createRequire } from "module";
      const required = createRequire(import.meta.url)("./file.cjs");
      const { default: imported } = await import(process.env.ROOT + "/file.cjs?1");
      console.log(JSON.stringify([imported === required, globalThis.runs]));
    `;
    const file = `globalThis.runs = (globalThis.runs ?? 0) + 1; module.exports = {};`;
    expect(await run(main, { "file.cjs": file })).toEqual([true, 1]);
  });

  test("an import statement, and the file that it loads", async () => {
    using dir = tempDir("file-url-with-a-query-static", {
      ...files,
      "imports.mjs": `import { url } from "./module.mjs"; export { url }; export const own = import.meta.url;`,
    });
    const root = pathToFileURL(realpathSync(String(dir))).href;
    const main = `
      import * as first from "${root}/imports.mjs?1";
      import * as second from "${root}/imports.mjs?2";
      console.log(JSON.stringify([first.own, second.own, first.url === second.url]));
    `;
    const found = await run(main);
    expect(found).toEqual([`${root}/imports.mjs?1`, `${root}/imports.mjs?2`, true]);
  });

  test("an onLoad plugin gets the same path as for the path with the query", async () => {
    const main = `
      const { ROOT, FOLDER } = process.env;
      const paths = [];
      Bun.plugin({
        setup(build) {
          build.onLoad({ filter: /plugged/ }, ({ path }) => {
            paths.push(path.slice(FOLDER.length + 1));
            return { contents: "export default " + paths.length, loader: "js" };
          });
        },
      });
      const values = [(await import(FOLDER + "/plugged.mjs?1")).default, (await import(ROOT + "/plugged.mjs?2")).default];
      console.log(JSON.stringify([values, paths]));
    `;
    const [values, paths] = await run(main, { "plugged.mjs": "" });
    expect(values).toEqual([1, 2]);
    expect(paths[1]).toBe(paths[0].replace("1", "2"));
  });

  test.each([
    ["the URL", "in one loader", "import(url)", "import(path)", ["file.cjs", "file.cjs"]],
    ["the path", "in one loader", "import(path)", "import(url)", ["file.cjs", "file.cjs"]],
    ["the URL", "in two loaders", "import(url)", "graph.import(path)", ["file.cjs", "file.cjs?1"]],
    ["the path", "in two loaders", "import(path)", "graph.import(url)", ["file.cjs?1", "file.cjs"]],
  ])(
    "a CommonJS file imported by its URL and by its path at once, %s first, %s",
    async (_, __, first, second, names) => {
      const main = `
      import { createRequire } from "module";
      const { ROOT, FOLDER } = process.env;
      const url = ROOT + "/file.cjs?1", path = FOLDER + "/file.cjs?1";
      const graph = new Bun.ModuleGraph();
      const imported = (await Promise.all([${first}, ${second}])).map(module => module.default);
      const required = createRequire(import.meta.url)("./file.cjs");
      console.log(JSON.stringify([
        imported.map(({ filename }) => filename.slice(FOLDER.length + 1)),
        imported[0] === required,
      ]));
    `;
      const found = await run(main, { "file.cjs": `module.exports = { filename: __filename };` });
      expect(found).toEqual([names, names[0] === "file.cjs"]);
    },
  );

  test.skipIf(isHardened).each(["path", "?1"])(
    "a CommonJS file that `bun test --aot` compiles, asked for with %s first",
    async first => {
      using dir = tempDir("file-url-with-a-query-compiled", {
        "file.cjs": `globalThis.runs = (globalThis.runs ?? 0) + 1; module.exports = { filename: __filename };`,
        "file.test.mjs": `
        import { expect, test } from "bun:test";
        import { createRequire } from "node:module";
        test("file", async () => {
          const url = new URL("./file.cjs", import.meta.url).href;
          const load = async query => (await import(url + query)).default;
          const queries = ${JSON.stringify(first === "path" ? ["", "?1", "?2"] : ["?1", "?2", ""])};
          const modules = [];
          for (const query of queries) modules.push(await load(query));
          const required = createRequire(import.meta.url)("./file.cjs");
          expect(modules.map(module => module === required)).toEqual([true, true, true]);
          expect(globalThis.runs).toBe(1);
        });
      `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "--aot", "file.test.mjs"],
        cwd: String(dir),
        env: bunEnv,
        stdout: "ignore",
        stderr: "pipe",
      });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(stderr).toContain(" 1 pass");
      expect(exitCode).toBe(0);
    },
  );

  test.skipIf(isHardened).each(["import(url), import(path)", "import(path), import(url)"])(
    "a CommonJS file that `bun test --aot` compiles, imported by its URL and by its path at once: %s",
    async imports => {
      using dir = tempDir("file-url-with-a-query-compiled-at-once", {
        "file.cjs": `module.exports = { filename: __filename };`,
        "file.test.mjs": `
          import { expect, test } from "bun:test";
          import { createRequire } from "node:module";
          test("file", async () => {
            const path = import.meta.dirname + "/file.cjs?1", url = new URL("./file.cjs?1", import.meta.url).href;
            const modules = (await Promise.all([${imports}])).map(module => module.default);
            const required = createRequire(import.meta.url)("./file.cjs");
            const [byURL] = ${imports.startsWith("import(url)") ? "modules" : "modules.reverse()"};
            expect(byURL === required).toBe(true);
            expect(byURL.filename.endsWith("file.cjs")).toBe(true);
          });
        `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", "--aot", "file.test.mjs"],
        cwd: String(dir),
        env: bunEnv,
        stdout: "ignore",
        stderr: "pipe",
      });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(stderr).toContain(" 1 pass");
      expect(exitCode).toBe(0);
    },
  );

  test("filters of a plugin for the end of the path", async () => {
    const main = `
      const { ROOT, FOLDER } = process.env;
      const resolved = [], loaded = [];
      const name = path => path.slice(path.lastIndexOf("plugged"));
      Bun.plugin({
        setup(build) {
          build.onResolve({ filter: /\\.ext$/ }, ({ path }) => void resolved.push(name(path)));
          build.onLoad({ filter: /\\.ext$/ }, ({ path }) => {
            loaded.push(name(path));
            return { contents: "export default " + loaded.length, loader: "js" };
          });
        },
      });
      const values = [];
      for (const query of ["?1", "?2", "?1"]) values.push((await import(ROOT + "/plugged.ext" + query)).default);
      console.log(JSON.stringify({ values, resolved, loaded }));
    `;
    expect(await run(main, { "plugged.ext": "" })).toEqual({
      values: [1, 2, 1],
      resolved: ["plugged.ext", "plugged.ext", "plugged.ext"],
      loaded: ["plugged.ext", "plugged.ext"],
    });
  });

  eachTestRun("mock.module() of a file answers for each of its queries %j", async flags => {
    using dir = tempDir("file-url-with-a-query-mock-of-a-path", {
      ...files,
      "mock.test.mjs": `
        import { expect, mock, test } from "bun:test";
        import { pathToFileURL } from "url";
        ${timing}
        mock.module("./gone.svg", () => ({ default: "gone" }));
        mock.module("./module.mjs", () => ({ default: "module" }));
        mock.module("./gone.svg?raw", () => ({ default: "raw" }));
        test.each(["gone.svg", "module.mjs"])("%s", async file => {
          const path = import.meta.dirname + "/" + file;
          const url = pathToFileURL(path).href;
          const load = async specifier => {
            const { default: value } = await import(specifier);
            step(specifier.slice(-20));
            return value;
          };
          step("test");
          const name = file.split(".")[0];
          for (const specifier of ["./" + file, path, url]) {
            expect([await load(specifier), await load(specifier + "?react")]).toEqual([name, name]);
          }
        });
        test("the mock of a query", async () => {
          const path = import.meta.dirname + "/gone.svg?raw";
          for (const specifier of ["./gone.svg?raw", path, pathToFileURL(path.slice(0, -4)).href + "?raw"]) {
            expect((await import(specifier)).default).toBe("raw");
          }
        });
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", ...flags, "mock.test.mjs"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain(" 3 pass");
    expect(exitCode).toBe(0);
  });

  // On Windows join() writes "\\" between the names, and the resolver does too.
  eachTestRun("mock.module() of a path answers for each spelling of it %j", async flags => {
    using dir = tempDir("file-url-with-a-query-mock-of-a-spelling", {
      ...files,
      "mock.test.mjs": `
        import { expect, mock, test } from "bun:test";
        import { join } from "path";
        ${timing}
        const slash = file => import.meta.dirname + "/" + file;
        const joined = file => join(import.meta.dirname, file);
        mock.module("./gone.svg", () => ({ default: "gone" }));
        mock.module("./module.mjs", () => ({ default: "module" }));
        mock.module(slash("slash.svg"), () => ({ default: "slash" }));
        mock.module(joined("joined.svg"), () => ({ default: "joined" }));
        test.each(["gone.svg", "module.mjs", "slash.svg", "joined.svg"])("%s", async file => {
          const load = async specifier => {
            const { default: value } = await import(specifier);
            step(specifier.slice(-20));
            return value;
          };
          step("test");
          const name = file.split(".")[0];
          for (const path of [slash(file), joined(file)]) {
            expect([await load(path), await load(path + "?react"), await load(path + "?a/b")]).toEqual([name, name, name]);
            expect(require(path).default).toBe(name);
          }
        });
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", ...flags, "mock.test.mjs"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain(" 4 pass");
    expect(exitCode).toBe(0);
  });

  test("mock.module() with the same URL", async () => {
    using dir = tempDir("file-url-with-a-query-mock", {
      ...files,
      "mock.test.mjs": `
        import { expect, mock, test } from "bun:test";
        import { pathToFileURL } from "url";
        const url = pathToFileURL(import.meta.dirname + "/module.mjs").href;
        test.each(["", "?1"])("mocks %j", async query => {
          mock.module(url + query, () => ({ url: "mock" + query }));
          expect((await import(url + query)).url).toBe("mock" + query);
          expect((await import("./module.mjs" + query)).url).toBe("mock" + query);
        });
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "mock.test.mjs"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain(" 2 pass");
    expect(exitCode).toBe(0);
  });
});
