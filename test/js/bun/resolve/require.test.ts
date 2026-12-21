import { bunRun, isWindows, tempDir, tempDirWithFiles } from "harness";
import fs from "node:fs";
import path from "node:path";
const fixture = (...segs: string[]): string => path.join(import.meta.dirname, "fixtures", "require", ...segs);

describe("require(specifier)", () => {
  it("has a length of 1", () => expect(require).toHaveLength(1));
  it("is a function", () => expect(require).toBeFunction());
  // FIXME: is currently `undefined`
  it.failing("has an empty prototype", () => expect(require.prototype).toEqual({}));

  describe("when specifier is a path to a non js/ts/etc file", () => {
    it.each(["obj.toml", "obj.json", "obj.jsonc", "obj.xml"])(
      "require('%s') synchronously produces an object",
      file => {
        const result = require(fixture(file));
        expect(result).toEqual({
          foo: {
            bar: "baz",
          },
        });
      },
    );

    // note: toml does not support top-level arrays
    it.each(["arr.json", "arr.jsonc"])("require('%s') synchronously produces an array", file => {
      const result = require(fixture(file));
      expect(result).toEqual(["foo", "bar", "baz"]);
    });

    // FIXME: require() on .txt should not have a .default property
    it("require('*.txt') synchronously produces a string", () => {
      const result = require(fixture("foo.txt"));
      // this should probably be expected behavior, but that's not how it works rn
      // expect(result).toMatch(/^According to all known laws of aviation, there is no way a bee should be able to fly\./);
      expect(result).toBeObject();
      expect(result.default).toBeString();
      expect(result.default).toMatch(
        /^According to all known laws of aviation, there is no way a bee should be able to fly\./,
      );
    });

    it.todo("require('*.html') synchronously produces a string");
    it.todo("require('*.wasm') produces a WebAssembly.Module");
    it.todo("require('*.db') wraps a sqlite file in a Database object and exports it");
  });

  it("require.resolve() takes a name that is joined from several texts", async () => {
    using dir = tempDir("require-resolve-joined", {
      // Each first text is a module of its own.
      "b": "",
      "b.cjs": "",
      "node_modules/lib/index.js": "",
      "node_modules/lib-extra/index.js": "",
      "main.cjs": `
        const isMissing = process.argv.length > 90;
        const found = [
          require.resolve("./b" + ".cjs"),
          require.resolve("./" + "b" + ".cjs"),
          require.resolve(\`./b\${".cjs"}\`),
          require.resolve(isMissing ? "./b" : "./b" + ".cjs"),
          require.resolve("lib" + "-extra"),
          require.resolve("node:" + "path"),
        ];
        console.log(JSON.stringify(found.map(path => path.replace(__dirname, "").replaceAll("\\\\", "/"))));
      `,
    });
    const { stdout, stderr, exitCode } = await bunRun(path.join(String(dir), "main.cjs"));
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual([
      "/b.cjs",
      "/b.cjs",
      "/b.cjs",
      "/b.cjs",
      "/node_modules/lib-extra/index.js",
      "node:path",
    ]);
    expect(exitCode).toBe(0);
  });

  describe("when specifier is a data: URL", () => {
    const load = (mediaType: string, options?: object) =>
      (require as any)(`data:${mediaType},module.exports = "loaded"`, options);

    it.each([
      "text/javascript",
      "application/javascript",
      "application/x-javascript",
      "application/javascript;charset=utf-8",
      " Text/JavaScript ; charset=utf-8",
      "text/javascript1.5",
      "text/ecmascript",
      "text/jscript",
      "text/livescript",
      "application/node",
      "application/typescript",
      "text/x-typescript",
      "text/jsx",
      "text/tsx",
    ])("it loads a script of the media type %j", mediaType => {
      expect(load(mediaType)).toBe("loaded");
    });

    it.each([
      "",
      ";charset=utf-8",
      "text/plain",
      "text/html",
      "application/json",
      "image/png",
      "javascript",
      "font/jsx",
    ])("it finds no module of the media type %j", mediaType => {
      expect(() => load(mediaType)).toThrow(
        expect.objectContaining({
          code: "MODULE_NOT_FOUND",
          message: expect.stringContaining(`Cannot find module 'data:${mediaType},`),
        }),
      );
    });

    it("takes the loader that the type option names", () => {
      expect(load("text/plain", { type: "js" })).toBe("loaded");
      expect((require as any)("data:text/plain,words", { type: "text" }).default).toBe("words");
    });
  });

  it.skipIf(isWindows)("takes a specifier that starts with a backslash", async () => {
    const load = `
      const find = specifier => {
        try {
          return require(specifier);
        } catch (error) {
          return error.code;
        }
      };
      console.log(find("\\\\file.js"), find("\\\\folder\\\\file.js"), find("\\\\package"));
    `;
    const files = {
      "file.js": `module.exports = "file";`,
      "folder/file.js": `module.exports = "file in folder";`,
      "node_modules/\\package/index.js": `module.exports = "package";`,
      "index.js": load,
    };
    using withPaths = tempDir("require-backslash-paths", {
      ...files,
      "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "*": ["./*"] } } }),
    });
    using withoutPaths = tempDir("require-backslash", files);
    const [paths, noPaths] = await Promise.all(
      [withPaths, withoutPaths].map(dir => bunRun(path.join(String(dir), "index.js"))),
    );
    expect(paths.stdout).toBe("file file in folder package");
    expect(noPaths.stdout).toBe("MODULE_NOT_FOUND MODULE_NOT_FOUND package");
  });

  describe("when the module throws after its require.cache entry was deleted", () => {
    const evictsItself = {
      "thrower.cjs": `
        globalThis.runs = (globalThis.runs ?? 0) + 1;
        delete require.cache[__filename];
        throw new Error("boom " + globalThis.runs);
      `,
    };
    const evictedByChild = {
      "thrower.cjs": `
        globalThis.runs = (globalThis.runs ?? 0) + 1;
        require("./child.cjs");
        throw new Error("boom " + globalThis.runs);
      `,
      "child.cjs": `delete require.cache[module.parent.filename];`,
    };
    it.concurrent.each([
      ["by the module itself", evictsItself, "index.cjs"],
      ["by a module it required", evictedByChild, "index.cjs"],
      // A Bun.ModuleGraph has its own require.cache.
      ["by the module itself, inside a Bun.ModuleGraph", evictsItself, "in-graph.mjs"],
    ])("%s, the error is catchable and the next require() runs the module again", async (_, files, entry) => {
      using dir = tempDir("bun-test-require-evicted", {
        ...files,
        "index.cjs": `
          const id = require.resolve("./thrower.cjs");
          for (let i = 0; i < 2; i++) {
            try {
              require(id);
              console.log("no error");
            } catch (e) {
              console.log(e.message, id in require.cache, Bun.ModuleGraph.current !== undefined);
            }
          }
        `,
        "in-graph.mjs": `
          import path from "node:path";
          await new Bun.ModuleGraph().import(path.join(import.meta.dirname, "index.cjs"));
        `,
      });
      const inGraph = entry === "in-graph.mjs";
      expect(await bunRun(path.join(String(dir), entry))).toEqual({
        stdout: `boom 1 false ${inGraph}\nboom 2 false ${inGraph}`,
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    });
  });

  describe("require.main", () => {
    let dir: string;

    beforeAll(() => {
      dir = tempDirWithFiles("bun-test-require-main", {
        "index.js": /* js */ `
        const assert = require("node:assert");
        assert(require.main && typeof require.main === "object");
        console.log(JSON.stringify(require.main, null, 2));
        `,
      });
    });

    afterAll(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it.failing("is a Module object when a file is run directly", async () => {
      const file = path.join(dir, "index.js");
      const { stdout, stderr, exitCode } = await bunRun(file);
      expect(stderr).toBeEmpty();
      expect(exitCode).toBe(0);

      // FIXME: most of these properties exist, but are non-enumerable and are
      // not present as keys when stringified
      const main = JSON.parse(stdout);
      expect(main).toMatchObject({
        id: ".",
        filename: file,
        path: expect.any(String),
        exports: {},
        children: [],
        paths: expect.any(Array),
      });
      expect(main.filename).toContain(main.path);
    });
  });
});
