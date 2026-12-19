import { describe, expect, test } from "bun:test";
import { realpathSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { createRequire } from "module";
import { dirname, join } from "path";
import { pathToFileURL } from "url";

const files = {
  "main.mjs": `
    import statement from "./lib/x.cjs?a/b";
    import other from "./lib/x.cjs?c";
    const call = await import("./lib/x.cjs?d/e/f");
    console.log(JSON.stringify([statement, other, call.default]));
  `,
  "main.cjs": `
    const required = ["./lib/x.cjs?a/b", "./lib/x.cjs?c", "./lib/x.cjs?d/e/f"].map(path => require(path));
    console.log(JSON.stringify(required));
  `,
  "lib/x.cjs": `module.exports = __dirname;`,
};

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent("__dirname of a CommonJS file that is loaded with a query with a slash", () => {
  const each = (folder: string) => ({
    stdout: JSON.stringify([folder, folder, folder]) + "\n",
    stderr: "",
    exitCode: 0,
  });

  test("bun run", async () => {
    using dir = tempDir("query-with-a-slash", files);
    const cwd = realpathSync(String(dir));
    expect(await run(cwd, bunExe(), "main.mjs")).toEqual(each(join(cwd, "lib")));
  });

  test("bun run, with require()", async () => {
    using dir = tempDir("query-with-a-slash-required", files);
    const cwd = realpathSync(String(dir));
    expect(await run(cwd, bunExe(), "main.cjs")).toEqual(each(join(cwd, "lib")));
  });

  test("bun build", async () => {
    using dir = tempDir("query-with-a-slash-bundled", files);
    const cwd = realpathSync(String(dir));
    const built = await run(cwd, bunExe(), "build", "--target=bun", "main.mjs", "--outfile=out.mjs");
    expect(built.exitCode).toBe(0);
    expect(await run(cwd, bunExe(), "out.mjs")).toEqual(each(join(cwd, "lib")));
  });

  test("bun build --compile", async () => {
    using dir = tempDir("query-with-a-slash-compiled", files);
    const cwd = realpathSync(String(dir));
    const outfile = join(cwd, isWindows ? "out.exe" : "out");
    const built = await run(cwd, bunExe(), "build", "--compile", "main.mjs", "--outfile", outfile);
    expect(built.exitCode).toBe(0);
    expect(await run(cwd, outfile)).toEqual(each(join(cwd, "lib")));
  });
});

describe.concurrent("a file that is loaded with a query with a slash finds files from its own folder", () => {
  const files = {
    "lib/x.cjs": `
      const { createRequire } = require("module");
      module.exports = {
        dirname: __dirname,
        path: module.path,
        paths: module.paths[0],
        lookup: require.resolve.paths("package")[0],
        relativeLookups: [require.resolve.paths("./y.cjs"), require("module")._resolveLookupPaths("./y.cjs", module)],
        resolved: require.resolve("./y.cjs"),
        required: [require("./y.cjs"), module.require("./y.cjs"), createRequire(__filename)("./y.cjs")],
      };
    `,
    "lib/x.mjs": `
      import { createRequire } from "module";
      import y from "./y.cjs";
      export default {
        dirname: import.meta.dirname,
        resolved: import.meta.resolve("./y.cjs"),
        required: [y, (await import("./y.cjs")).default, createRequire(import.meta.url)("./y.cjs")],
      };
    `,
    "lib/y.cjs": `module.exports = "y";`,
  };
  const ofCommonJS = (folder: string) => ({
    dirname: folder,
    path: folder,
    paths: join(folder, "node_modules"),
    lookup: join(folder, "node_modules"),
    relativeLookups: [[folder], [folder]],
    resolved: join(folder, "y.cjs"),
    required: ["y", "y", "y"],
  });
  const ofESModule = (folder: string) => ({
    dirname: folder,
    resolved: pathToFileURL(join(folder, "y.cjs")).href,
    required: ["y", "y", "y"],
  });

  async function runMain(main: string) {
    using dir = tempDir("query-with-a-slash-finds", { "main.mjs": main, ...files });
    const cwd = realpathSync(String(dir));
    const { stdout, stderr, exitCode } = await run(cwd, bunExe(), "main.mjs");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    return { lib: join(cwd, "lib"), found: JSON.parse(stdout) };
  }

  const queries = ["?a/b", "?a/b/", "?a=b&c=/d/e", "?a?b/c", "?../up"];

  test.each(queries)("import of a CommonJS file with %s", async query => {
    const { lib, found } = await runMain(`
      import x from ${JSON.stringify("./lib/x.cjs" + query)};
      console.log(JSON.stringify(x));
    `);
    expect(found).toEqual(ofCommonJS(lib));
  });

  test.each(queries)("require of a CommonJS file with %s", async query => {
    const { lib, found } = await runMain(`
      import { createRequire } from "module";
      console.log(JSON.stringify(createRequire(import.meta.url)(${JSON.stringify("./lib/x.cjs" + query)})));
    `);
    expect(found).toEqual(ofCommonJS(lib));
  });

  test.each(queries)("import of an ES module with %s", async query => {
    const { lib, found } = await runMain(`
      import x from ${JSON.stringify("./lib/x.mjs" + query)};
      console.log(JSON.stringify(x));
    `);
    expect(found).toEqual(ofESModule(lib));
  });

  // A name on Windows can't have a question mark.
  test.skipIf(isWindows)("a question mark in the name of a folder begins no query", async () => {
    using dir = tempDir("query-with-a-slash-folder", {
      "main.mjs": `
        import { createRequire } from "module";
        const require = createRequire(import.meta.dirname + "/what?/main.js");
        console.log(require.resolve("./lib/y.cjs"));
      `,
      "what": "a file with the name in front of the question mark",
      "what?/lib/y.cjs": files["lib/y.cjs"],
    });
    const cwd = realpathSync(String(dir));
    expect(await run(cwd, bunExe(), "main.mjs")).toEqual({
      stdout: join(cwd, "what?/lib/y.cjs") + "\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.each(["?x.js", "?x/y.js", "file?x.js", "file?x/y.js"])("createRequire() takes %s for a path", name => {
    using dir = tempDir("query-with-a-slash-path", { file: "" });
    const path = join(String(dir), name);
    expect(createRequire(path).resolve.paths("./y")).toEqual([dirname(path)]);
  });

  test("what a plugin and an error call the importer", async () => {
    using dir = tempDir("query-with-a-slash-importer", {
      "main.mjs": `
        import { plugin } from "bun";
        const name = path => path.replaceAll("\\\\", "/").split("/lib/")[1];
        plugin({
          setup(build) {
            build.onResolve({ filter: /^plugin:/ }, ({ path, importer }) => {
              console.log(path, name(importer));
              return undefined;
            });
          },
        });
        for (const file of ["./lib/fails.cjs?a/b", "./lib/fails.mjs?a/b"]) {
          const { default: errors } = await import(file);
          for (const error of errors) console.log(error.code, name(error.referrer));
        }
      `,
      "lib/fails.cjs": `
        const errors = [];
        for (const name of ["plugin:x", "./nothing.cjs"]) try { require(name); } catch (error) { errors.push(error); }
        module.exports = errors;
      `,
      "lib/fails.mjs": `
        const errors = [];
        for (const name of ["plugin:x", "./nothing.cjs"]) await import(name).catch(error => errors.push(error));
        export default errors;
      `,
    });
    const { stdout, stderr, exitCode } = await run(String(dir), bunExe(), "main.mjs");
    expect(stderr).toBe("");
    expect(stdout.trim().split("\n")).toEqual([
      "plugin:x fails.cjs",
      "MODULE_NOT_FOUND fails.cjs?a/b",
      "MODULE_NOT_FOUND fails.cjs?a/b",
      "plugin:x fails.mjs",
      "ERR_MODULE_NOT_FOUND fails.mjs",
      "ERR_MODULE_NOT_FOUND fails.mjs",
    ]);
    expect(exitCode).toBe(0);
  });
});
