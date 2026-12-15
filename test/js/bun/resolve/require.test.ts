import { bunEnv, bunExe, bunRun, tempDir, tempDirWithFiles } from "harness";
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

    // Each case is a process of its own: what an import or require() has loaded stays loaded.
    const run = async (files: Record<string, string>, args: string[], env?: Record<string, string>) => {
      using dir = tempDir("bun-test-require-imported", files);
      return await bunRun([...args.slice(0, -1), path.join(String(dir), args.at(-1)!)], env);
    };
    const printed = (...lines: unknown[]) => ({
      stdout: lines.map(line => JSON.stringify(line)).join("\n"),
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });

    describe("after an import of the same file", () => {
      // Prints what require() returns, with the path of a file relative to this one, and whether the import has the same value.
      // `type` is the `type` attribute of the import.
      const importThenRequire = (file: string, type?: string) => `
        const path = require("node:path");
        (async () => {
          const imported = (await import("./${file}"${type ? `, { with: { type: "${type}" } }` : ""})).default;
          const required = require("./${file}");
          const isPath = typeof required === "string" && path.isAbsolute(required);
          console.log(JSON.stringify([isPath ? path.relative(__dirname, required) : required, required === imported]));
        })();
      `;

      it.concurrent.each([
        ["arr.json", `[1, 2, 3]`, [1, 2, 3]],
        ["obj.json", `{ "a": 1 }`, { a: 1 }],
        ["default.json", `{ "default": 5, "a": 1 }`, { default: 5, a: 1 }],
        ["str.json", `"text"`, "text"],
        ["null.json", `null`, null],
        ["obj.jsonc", `{ /* a comment */ "a": 1, }`, { a: 1 }],
        ["obj.json5", `{ a: 1 }`, { a: 1 }],
        ["obj.toml", `a = 1`, { a: 1 }],
        ["obj.yaml", `a: 1`, { a: 1 }],
        ["obj.xml", `<a>1</a>`, { a: "1" }],
        ["empty.css", ``, {}],
      ])("require('%s') returns the value that the import has", async (file, contents, value) => {
        const files = { [file]: contents, "index.cjs": importThenRequire(file) };
        expect(await run(files, ["index.cjs"])).toEqual(printed([value, true]));
      });

      it.concurrent(
        "require() of a file that a loader of the command line reads returns the path that the import has",
        async () => {
          const files = { "logo.png": "not an image", "index.cjs": importThenRequire("logo.png") };
          expect(await run(files, ["--loader", ".png:file", "index.cjs"])).toEqual(printed(["logo.png", true]));
        },
      );

      it.concurrent.each([
        ["require in a TypeScript file", "index.ts", `const required = require("./arr.json");`],
        ["import.meta.require", "index.mjs", `const required = import.meta.require("./arr.json");`],
        [
          "createRequire()",
          "index.mjs",
          `import { createRequire } from "node:module"; const required = createRequire(import.meta.url)("./arr.json");`,
        ],
        ["module.require", "index.cjs", `const required = module.require("./arr.json");`],
      ])("%s returns the value that the import has", async (_, entry, statement) => {
        const body = `${statement} console.log(JSON.stringify([required, required === imported]));`;
        const files = {
          "arr.json": `[1, 2, 3]`,
          "index.ts": `import imported from "./arr.json"; ${body}`,
          "index.mjs": `import imported from "./arr.json"; ${body}`,
          "index.cjs": `import("./arr.json").then(({ default: imported }) => { ${body} });`,
        };
        expect(await run(files, [entry])).toEqual(printed([[1, 2, 3], true]));
      });

      it.concurrent(
        "require() in a CommonJS file that is loaded later returns the value that the import has",
        async () => {
          const files = {
            "arr.json": `[1, 2, 3]`,
            "reader.cjs": `exports.required = require("./arr.json");`,
            "index.mjs": `
            import imported from "./arr.json";
            const { required } = await import("./reader.cjs");
            console.log(JSON.stringify([required, required === imported]));
          `,
          };
          expect(await run(files, ["index.mjs"])).toEqual(printed([[1, 2, 3], true]));
        },
      );

      it.concurrent("require.cache has the value that the import has", async () => {
        const files = {
          "arr.json": `[1, 2, 3]`,
          "index.cjs": `
            (async () => {
              const imported = (await import("./arr.json")).default;
              const key = require.resolve("./arr.json");
              const cached = require.cache[key];
              console.log(JSON.stringify([cached.exports, cached.exports === imported, require(key) === imported, require.cache[key] === cached]));
            })();
          `,
        };
        expect(await run(files, ["index.cjs"])).toEqual(printed([[1, 2, 3], true, true, true]));
      });

      it.concurrent("a function in require.extensions is not called for the file", async () => {
        const files = {
          "arr.json": `[1, 2, 3]`,
          "index.cjs": `
            let calls = 0;
            require.extensions[".json"] = module => {
              calls++;
              module.exports = "made by the function";
            };
            (async () => {
              const imported = (await import("./arr.json")).default;
              const required = require("./arr.json");
              console.log(JSON.stringify([required, required === imported, calls]));
            })();
          `,
        };
        expect(await run(files, ["index.cjs"])).toEqual(printed([[1, 2, 3], true, 0]));
      });

      it.concurrent("require() of what a plugin loads as JSON returns the value that the import has", async () => {
        const files = {
          "list.data": `not read`,
          "index.cjs": `
            Bun.plugin({
              name: "data",
              setup(build) {
                build.onLoad({ filter: /\\.data$/ }, () => ({ contents: "[1, 2, 3]", loader: "json" }));
              },
            });
            ${importThenRequire("list.data")}
          `,
        };
        expect(await run(files, ["index.cjs"])).toEqual(printed([[1, 2, 3], true]));
      });

      it.concurrent.each([
        ["a test requires what a preload has imported", {}],
        // The next file gets the module that jest.resetModules() took from the preload, as the preload made it.
        [
          "a test requires what a preload has imported, after jest.resetModules() in an earlier file",
          {
            "earlier.test.js": `
              import { test, jest } from "bun:test";
              test("resets the modules", () => {
                jest.resetModules();
              });
            `,
          },
        ],
      ])("%s", async (_, earlier) => {
        const files = {
          "config.json": `{ "v": 1 }`,
          "setup.ts": `import config from "./config.json"; globalThis.imported = config;`,
          ...earlier,
          "only.test.js": `
            import { test, expect } from "bun:test";
            test("require() returns the data", () => {
              const required = require("./config.json");
              console.log(JSON.stringify([required, required === globalThis.imported]));
              expect(required).toEqual({ v: 1 });
            });
          `,
        };
        using dir = tempDir("bun-test-require-imported", files);
        const tests = [...Object.keys(earlier), "only.test.js"].map(name => `./${name}`);
        await using proc = Bun.spawn({
          cmd: [bunExe(), "test", "--preload", "./setup.ts", ...tests],
          cwd: String(dir),
          env: bunEnv,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        const printedByTest = stdout.split(/\r?\n/).filter(line => line && !line.startsWith("bun test "));
        expect({ printedByTest, exitCode }).toEqual({ printedByTest: [JSON.stringify([{ v: 1 }, true])], exitCode: 0 });
      });

      it.concurrent("require() of a text file returns the namespace object", async () => {
        const files = {
          "note.txt": `hello`,
          "index.cjs": `
            (async () => {
              const namespace = await import("./note.txt");
              const required = require("./note.txt");
              console.log(JSON.stringify([required, required === namespace]));
            })();
          `,
        };
        expect(await run(files, ["index.cjs"])).toEqual(printed([{ default: "hello" }, true]));
      });

      it.concurrent("an import of the file under a `type` does not change what require() returns", async () => {
        const files = {
          "arr.json": `[1, 2, 3]`,
          "index.mjs": `
            import text from "./arr.json" with { type: "text" };
            import imported from "./arr.json";
            const required = import.meta.require("./arr.json");
            console.log(JSON.stringify([required, required === imported, text]));
          `,
        };
        expect(await run(files, ["index.mjs"])).toEqual(printed([[1, 2, 3], true, "[1, 2, 3]"]));
      });

      it.concurrent.each([
        ["arr.json", "json", `[1, 2, 3]`, [1, 2, 3]],
        ["obj.toml", "toml", `a = 1`, { a: 1 }],
        ["obj.yaml", "yaml", `a: 1`, { a: 1 }],
        // Bun reads the file as JSONC without the type.
        ["package.json", "json", `{ "name": "app" }`, { name: "app" }],
      ])(
        "require('%s') returns the value that an import under the type '%s' has",
        async (file, type, contents, value) => {
          const files = { [file]: contents, "index.cjs": importThenRequire(file, type) };
          expect(await run(files, ["index.cjs"])).toEqual(printed([value, true]));
        },
      );

      it.concurrent(
        "the type of a loader that the command line gives to the file is the type of the file",
        async () => {
          const files = { "list.data": `[1, 2, 3]`, "index.cjs": importThenRequire("list.data", "json") };
          expect(await run(files, ["--loader", ".data:json", "index.cjs"])).toEqual(printed([[1, 2, 3], true]));
        },
      );

      it.concurrent.each([
        [
          "the type of the file first",
          `import imported from "./arr.json" with { type: "json" }; import text from "./arr.json" with { type: "text" };`,
        ],
        [
          "the type of another loader first",
          `import text from "./arr.json" with { type: "text" }; import imported from "./arr.json" with { type: "json" };`,
        ],
      ])("require() returns the value of the import under the type of the file, %s", async (_, imports) => {
        const files = {
          "arr.json": `[1, 2, 3]`,
          "index.mjs": `
            ${imports}
            const required = import.meta.require("./arr.json");
            console.log(JSON.stringify([required, required === imported, text]));
          `,
        };
        expect(await run(files, ["index.mjs"])).toEqual(printed([[1, 2, 3], true, "[1, 2, 3]"]));
      });

      it.concurrent("require.cache has the value that an import under the type of the file has", async () => {
        const files = {
          "arr.json": `[1, 2, 3]`,
          "index.cjs": `
            (async () => {
              const imported = (await import("./arr.json", { with: { type: "json" } })).default;
              const key = require.resolve("./arr.json");
              const isListed = key in require.cache;
              const cached = require.cache[key];
              console.log(JSON.stringify([cached.exports, cached.exports === imported, isListed, require(key) === imported]));
            })();
          `,
        };
        expect(await run(files, ["index.cjs"])).toEqual(printed([[1, 2, 3], true, true, true]));
      });

      it.concurrent.each([
        ["an import under that type", `import imported from "./arr.json" with { type: "json" };`],
        ["an import without a type", `import imported from "./arr.json";`],
      ])("require() under the type of the file returns the value of %s", async (_, statement) => {
        const files = {
          "arr.json": `[1, 2, 3]`,
          "index.mjs": `
            ${statement}
            const required = import.meta.require("./arr.json", { type: "json" });
            console.log(JSON.stringify([required, required === imported]));
          `,
        };
        expect(await run(files, ["index.mjs"])).toEqual(printed([[1, 2, 3], true]));
      });

      // The import has made another module than the file. What require() returns then is not the subject here.
      it.concurrent(
        "an import under the type of another loader alone does not give its value to require()",
        async () => {
          const files = {
            "arr.json": `[1, 2, 3]`,
            "index.mjs": `
            import text from "./arr.json" with { type: "text" };
            const required = import.meta.require("./arr.json");
            console.log(JSON.stringify([text, required === text, Array.isArray(required)]));
          `,
          };
          expect(await run(files, ["index.mjs"])).toEqual(printed(["[1, 2, 3]", false, false]));
        },
      );

      // require() runs such a file as code when no import has loaded it, so the path is not its value.
      it.concurrent("require() of a file whose extension names no loader returns the namespace object", async () => {
        const files = {
          "logo.png": `not an image`,
          "index.cjs": `
            const path = require("node:path");
            (async () => {
              const namespace = await import("./logo.png");
              const required = require("./logo.png");
              console.log(JSON.stringify([path.relative(__dirname, required.default), required === namespace]));
            })();
          `,
        };
        expect(await run(files, ["index.cjs"])).toEqual(printed(["logo.png", true]));
      });
    });

    // An import takes the value that require() has made of the file: the two are one object in every order.
    describe("before an import of the same file", () => {
      // Prints what the import has after a write to what require() returned, and whether the two are one value.
      // `type` is the `type` attribute of the import.
      const requireThenImport = (file: string, type?: string) => `
        (async () => {
          const required = require("./${file}");
          const imported = (await import("./${file}"${type ? `, { with: { type: "${type}" } }` : ""})).default;
          if (Array.isArray(required)) required.push("written");
          else required.written = true;
          console.log(JSON.stringify([imported, required === imported]));
        })();
      `;

      it.concurrent.each([
        ["arr.json", `[1, 2, 3]`, [1, 2, 3, "written"]],
        ["obj.json", `{ "a": 1 }`, { a: 1, written: true }],
        ["default.json", `{ "default": 5, "a": 1 }`, { default: 5, a: 1, written: true }],
        ["obj.jsonc", `{ /* a comment */ "a": 1, }`, { a: 1, written: true }],
        ["obj.json5", `{ a: 1 }`, { a: 1, written: true }],
        ["obj.toml", `a = 1`, { a: 1, written: true }],
        ["obj.yaml", `a: 1`, { a: 1, written: true }],
        ["obj.xml", `<a>1</a>`, { a: "1", written: true }],
        ["empty.css", ``, { written: true }],
      ])("an import of '%s' has the value that require() has", async (file, contents, value) => {
        const files = { [file]: contents, "index.cjs": requireThenImport(file) };
        expect(await run(files, ["index.cjs"])).toEqual(printed([value, true]));
      });

      it.concurrent.each([
        ["arr.json", "json", `[1, 2, 3]`, [1, 2, 3, "written"]],
        ["obj.toml", "toml", `a = 1`, { a: 1, written: true }],
        ["obj.yaml", "yaml", `a: 1`, { a: 1, written: true }],
        ["package.json", "json", `{ "name": "app" }`, { name: "app", written: true }],
      ])(
        "an import of '%s' under the type '%s' has the value that require() has",
        async (file, type, contents, value) => {
          const files = { [file]: contents, "index.cjs": requireThenImport(file, type) };
          expect(await run(files, ["index.cjs"])).toEqual(printed([value, true]));
        },
      );

      it.concurrent.each([
        ["require in a TypeScript file", "index.ts", `const required = require("./arr.json");`],
        ["import.meta.require", "index.mjs", `const required = import.meta.require("./arr.json");`],
        [
          "createRequire()",
          "index.mjs",
          `const { createRequire } = await import("node:module"); const required = createRequire(import.meta.url)("./arr.json");`,
        ],
        ["module.require", "index.cjs", `const required = module.require("./arr.json");`],
      ])("an import has the value that %s has returned", async (_, entry, statement) => {
        const body = `
          ${statement}
          const imported = (await import("./arr.json")).default;
          console.log(JSON.stringify([imported, required === imported]));
        `;
        const files = {
          "arr.json": `[1, 2, 3]`,
          "index.ts": body,
          "index.mjs": body,
          "index.cjs": `(async () => { ${body} })();`,
        };
        expect(await run(files, [entry])).toEqual(printed([[1, 2, 3], true]));
      });

      it.concurrent(
        "an import statement in a module that is loaded later has the value that require() has",
        async () => {
          const files = {
            "obj.json": `{ "a": 1, "nested": { "b": 2 } }`,
            "later.mjs": `import imported, { nested } from "./obj.json"; export { imported, nested };`,
            "index.cjs": `
            (async () => {
              const required = require("./obj.json");
              const { imported, nested } = await import("./later.mjs");
              required.written = true;
              console.log(JSON.stringify([imported, required === imported, nested === required.nested]));
            })();
          `,
          };
          const value = { a: 1, nested: { b: 2 }, written: true };
          expect(await run(files, ["index.cjs"])).toEqual(printed([value, true, true]));
        },
      );

      // The loader makes the module of an import() in three microtasks. require() runs before, between and after them.
      it.concurrent.each([
        ["json", ``, `{ "nested": {} }`],
        ["json", `, { with: { type: "json" } }`, `{ "nested": {} }`],
        ["toml", `, { with: { type: "toml" } }`, `[nested]`],
      ])(
        "require() of a .%s file while import(file%s) loads it returns the value of the import",
        async (extension, options, contents) => {
          const files = {
            ...Object.fromEntries([0, 1, 2, 3, 4].map(microtasks => [`${microtasks}.${extension}`, contents])),
            "index.cjs": `
            (async () => {
              const results = [];
              for (let microtasks = 0; microtasks <= 4; microtasks++) {
                const file = "./" + microtasks + ".${extension}";
                const importing = import(file${options});
                for (let i = 0; i < microtasks; i++) await null;
                const required = require(file);
                const { default: imported, nested } = await importing;
                results.push(required === imported && nested === required.nested);
              }
              console.log(JSON.stringify(results));
            })();
          `,
          };
          expect(await run(files, ["index.cjs"])).toEqual(printed([true, true, true, true, true]));
        },
      );

      // The loader fetches the file, makes its module and stores it in three steps. With one transpiler thread, reader.cjs
      // runs between two of them, or before them all. The named export is what the file says either way.
      it.concurrent.each([
        ["the file first", `import imported, { a } from "./obj.json"; import "./reader.cjs";`, {}],
        [
          "the file first, on one thread",
          `import imported, { a } from "./obj.json"; import "./reader.cjs";`,
          { BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER: "1" },
        ],
        ["the CommonJS file first", `import "./reader.cjs"; import imported, { a } from "./obj.json";`, {}],
        [
          "the CommonJS file first, on one thread",
          `import "./reader.cjs"; import imported, { a } from "./obj.json";`,
          { BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER: "1" },
        ],
      ])("a module imports the file and a CommonJS file that requires it, %s", async (_, imports, env) => {
        const files = {
          "obj.json": `{ "a": 1 }`,
          "reader.cjs": `globalThis.required = require("./obj.json"); globalThis.required.a = "changed";`,
          "index.mjs": `
            ${imports}
            console.log(JSON.stringify([a, imported, imported === globalThis.required]));
          `,
        };
        expect(await run(files, ["index.mjs"], env)).toEqual(printed([1, { a: "changed" }, true]));
      });

      it.concurrent(
        "an import has what the program has stored in `exports` of the module in require.cache",
        async () => {
          const files = {
            "obj.json": `{ "a": 1 }`,
            "index.cjs": `
            (async () => {
              const key = require.resolve("./obj.json");
              require(key);
              const other = { replaced: true };
              require.cache[key].exports = other;
              const namespace = await import("./obj.json");
              console.log(JSON.stringify([namespace.default, namespace.default === other, Object.keys(namespace).sort()]));
            })();
          `,
          };
          expect(await run(files, ["index.cjs"])).toEqual(printed([{ replaced: true }, true, ["a", "default"]]));
        },
      );

      // The file names the exports, as it does when the import comes first. Their values are what the file says, and an
      // object is the one that require() has.
      it.concurrent("the named exports of the import are the keys of the file", async () => {
        const files = {
          "obj.json": `{ "a": 1, "nested": { "b": 2 } }`,
          "index.cjs": `
            (async () => {
              const required = require("./obj.json");
              required.added = true;
              delete required.a;
              const namespace = await import("./obj.json");
              console.log(JSON.stringify([
                namespace.default === required,
                Object.keys(namespace).sort(),
                namespace.a,
                namespace.nested === required.nested,
              ]));
            })();
          `,
        };
        expect(await run(files, ["index.cjs"])).toEqual(printed([true, ["a", "default", "nested"], 1, true]));
      });

      // Every load of a file that does not parse throws its own error. Nothing of it stays for the loads that follow.
      it.concurrent.each([
        [
          "require() and then the import",
          `await load("require", () => require(file)); await load("import", () => import(file));`,
        ],
        [
          "the import and then require()",
          `await load("import", () => import(file)); await load("require", () => require(file));`,
        ],
      ])("a file that does not parse: %s throw, and the two have one value once the file parses", async (_, loads) => {
        const files = {
          "index.cjs": `
            const fs = require("node:fs");
            const file = require("node:path").join(__dirname, "data.json");
            (async () => {
              const loaded = {};
              const load = async (name, fn) => {
                try {
                  const value = await fn();
                  loaded[name] = name === "import" ? value.default : value;
                } catch (error) {
                  loaded[name] = error.name;
                }
              };
              fs.writeFileSync(file, "{ a");
              ${loads}
              const errors = { ...loaded };
              fs.writeFileSync(file, '{ "a": 1 }');
              ${loads}
              console.log(JSON.stringify([errors.require, errors.import, loaded.require, loaded.require === loaded.import]));
            })();
          `,
        };
        expect(await run(files, ["index.cjs"])).toEqual(printed(["SyntaxError", "SyntaxError", { a: 1 }, true]));
      });

      it.concurrent("a Worker gets one value from require() and an import, in both orders", async () => {
        const files = {
          "obj.json": `{ "a": 1 }`,
          "arr.json": `[1, 2, 3]`,
          "worker.cjs": `
            (async () => {
              const required = require("./obj.json");
              const imported = (await import("./obj.json")).default;
              const importedFirst = (await import("./arr.json")).default;
              const requiredSecond = require("./arr.json");
              postMessage([required, required === imported, requiredSecond, importedFirst === requiredSecond]);
            })();
          `,
          "index.cjs": `
            const worker = new Worker(require.resolve("./worker.cjs"));
            worker.onmessage = event => {
              console.log(JSON.stringify(event.data));
              worker.terminate();
            };
          `,
        };
        expect(await run(files, ["index.cjs"])).toEqual(printed([{ a: 1 }, true, [1, 2, 3], true]));
      });

      it.concurrent("an import of what a plugin loads as JSON has the value that require() has", async () => {
        const files = {
          "list.data": `not read`,
          "index.cjs": `
            Bun.plugin({
              name: "data",
              setup(build) {
                build.onLoad({ filter: /\\.data$/ }, () => ({ contents: "[1, 2, 3]", loader: "json" }));
              },
            });
            ${requireThenImport("list.data")}
          `,
        };
        expect(await run(files, ["index.cjs"])).toEqual(printed([[1, 2, 3, "written"], true]));
      });
    });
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
