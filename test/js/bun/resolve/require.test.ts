import { bunRun, tempDir, tempDirWithFiles } from "harness";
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

    it.concurrent.each([
      ["toml", (i: number) => `[[row]]\nid = "${i}"\ntags = ["a${i}", "b${i}"]\n`, "", "", ""],
      ["yaml", (i: number) => `  - {id: "${i}", tags: [a${i}, b${i}]}\n`, "row:\n", "", ""],
      ["json5", (i: number) => `{id: '${i}', tags: ['a${i}', 'b${i}']}`, "{row: [", ",", "]}"],
      ["jsonc", (i: number) => `{"id": "${i}", "tags": ["a${i}", "b${i}"]}`, `{"row": [`, ",", "]}"],
      ["xml", (i: number) => `<row><id>${i}</id><tags>a${i}</tags><tags>b${i}</tags></row>`, "<root>", "", "</root>"],
    ])("require('*.%s') of a large file produces every row", async (extension, row, start, separator, end) => {
      const code = `exports.error = (() => new Error())();`;
      const x_padding = Array.from({ length: 30_000 }, () => []);
      const map = { version: 3, sources: ["original.ts"], sourcesContent: [code], mappings: ";AAAA", x_padding };
      const url = `data:application/json;base64,${btoa(JSON.stringify(map))}`;
      const withSourceMap = `// @bun @bun-cjs\n(function(exports, require, module) {${code}})\n//# sourceMappingURL=${url}\n`;
      using dir = tempDir("bun-test-require-large-data", {
        [`data.${extension}`]: start + Array.from({ length: 2000 }, (_, i) => row(i)).join(separator) + end,
        "first.cjs": withSourceMap,
        "second.cjs": withSourceMap,
        "index.cjs": `
          Bun.gc(true);
          globalThis.errors = [require("./first.cjs").error, require("./second.cjs").error];
          const data = require("./data.${extension}");
          const rows = (data.root ?? data).row;
          console.log(rows.filter((row, i) => [row.id, ...row.tags].join() === [i, "a" + i, "b" + i].join()).length);
        `,
      });
      const env = { BUN_JSC_gcMaxHeapSize: "65536", BUN_JSC_useConcurrentGC: "0" };
      expect(await bunRun(path.join(String(dir), "index.cjs"), env)).toSpawn("2000");
    });

    it.todo("require('*.html') synchronously produces a string");
    it.todo("require('*.wasm') produces a WebAssembly.Module");
    it.todo("require('*.db') wraps a sqlite file in a Database object and exports it");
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
