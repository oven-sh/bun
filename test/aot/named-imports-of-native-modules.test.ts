// A named import of a native module has the type of the built-in, unless the program may replace that export.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { slot, spawned, withoutDebugInformation } from "./harness/commands";
import { describe, test } from "./supported";

type Files = Record<string, string>;

const env = { ...bunEnv, NO_COLOR: "1" };

async function explain(files: Files) {
  using dir = tempDir("aot-native-imports", files);
  const command = [bunExe(), "check", "--aot", "--explain=json", "./main.js"];
  const { stdout, stderr, exitCode } = await spawned(command, String(dir), env);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  const [, ...causes] = stdout
    .trim()
    .split("\n")
    .map(line => JSON.parse(line));
  return { causes };
}

async function outputs(files: Files, key = "Buffer") {
  using dir = tempDir("aot-native-imports", files);
  const run = async (...command: string[]) => {
    const { stdout, stderr, exitCode } = await spawned(command, String(dir), env);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return stdout.trim();
  };
  const executable = join(String(dir), isWindows ? "out.exe" : "out");
  const flags = ["--aot-harden=proof-checks", ...withoutDebugInformation()];
  await run(bunExe(), "compile", ...flags, "./main.js", "--outfile", executable);
  const names = ["node:buffer", key];
  return { plain: await run(bunExe(), "main.js", ...names), compiled: await run(executable, ...names) };
}

const fillsBuffers = (constructor: string) => `
function fill(n) {
  const output = ${constructor}.alloc(288);
  output[0] = n;
  return output;
}
let total = 0;
for (let n = 0; n < 100; n++) {
  const output = fill(n);
  for (let i = 0; i < output.length; i++) total += output[i] + output.byteLength;
}
console.log(total);
`;

const importsBuffer = `import { Buffer } from "node:buffer";`;

const untouched: Record<string, Files> = {
  "node:buffer": { "main.js": importsBuffer + fillsBuffers("Buffer") },
  "buffer": { "main.js": `import { Buffer as Bytes } from "buffer";` + fillsBuffers("Bytes") },
  "a member of the namespace": { "main.js": `import * as all from "node:buffer";` + fillsBuffers("all.Buffer") },
  "a re-export": {
    "bytes.js": `export { Buffer } from "node:buffer";`,
    "main.js": `import { Buffer } from "./bytes.js";` + fillsBuffers("Buffer"),
  },
  "in a file that import() loads": {
    "fill.js": importsBuffer + fillsBuffers("Buffer"),
    "main.js": `await import("./fill.js");`,
  },
  "beside a require() that only reads": {
    "other.cjs": `console.log(require("node:buffer").Buffer.byteLength("a"));`,
    "main.js": `import "./other.cjs";` + importsBuffer + fillsBuffers("Buffer"),
  },
};

// Each of them replaces the export with `fake`. process.argv holds the names that the compiler must not see.
const replacements: Record<string, string> = {
  "require()": `require("node:buffer").Buffer = fake;`,
  "a computed key": `require("node:buffer")[key] = fake;`,
  "a function that gets the module": `function set(on, name) { on[name] = fake; } set({}, "a"); set(require("node:buffer"), key);`,
  "a Map that holds the module": `new Map([[1, require("node:buffer")]]).get(1)[key] = fake;`,
  "a thrown module": `try { throw require("node:buffer"); } catch (it) { it[key] = fake; }`,
  "the this of a method": `const it = require("node:buffer"); it.set = function () { this[key] = fake; }; it.set();`,
  "the this of another export": `require("node:buffer").atob = function () { this[key] = fake; }; require("node:buffer").atob();`,
  "the this of a global that it exports": `globalThis.atob = function () { this[key] = fake; }; require("node:buffer").atob();`,
  "the this of an inherited getter": `require("node:buffer").__proto__ = { get it() { return this; } }; require("node:buffer").it[key] = fake;`,
  "the this of an inherited setter": `require("node:buffer").__proto__ = { set it(value) { this[key] = value; } }; require("node:buffer").it = fake;`,
  "jest.requireActual()": `import { jest } from "bun:test"; jest.requireActual("node:buffer")[key] = fake;`,
  "Bun.jest()": `Bun.jest(import.meta.path).jest.requireActual("node:buffer")[key] = fake;`,
  "valueOf()": `require("node:buffer").valueOf()[key] = fake;`,
  "Object.assign()": `Object.assign(require("node:buffer"), { Buffer: fake });`,
  "Object.defineProperty()": `Object.defineProperty(require("node:buffer"), "Buffer", { value: fake });`,
  "Reflect.set()": `Reflect.set({}, key, fake, require("node:buffer"));`,
  "a Proxy": `new Proxy(require("node:buffer"), {})[key] = fake;`,
  "a file that exports the module": `require("./again.cjs")[key] = fake;`,
  "a computed require()": `require(specifier)[key] = fake;`,
  "import.meta.require()": `import.meta.require("node:buffer")[key] = fake;`,
  "createRequire()": `import { createRequire } from "node:module"; createRequire(import.meta.url)("node:buffer")[key] = fake;`,
  "process.getBuiltinModule()": `process.getBuiltinModule("node:buffer")[key] = fake;`,
  "a computed process.getBuiltinModule()": `process.getBuiltinModule(specifier)[key] = fake;`,
  "eval()": `globalThis.fake = fake; (0, eval)("process.getBuiltinModule('node:buffer')." + key + " = fake");`,
};

// These import the module first, so the import only changes with syncBuiltinESMExports().
const lateReplacements: Record<string, string> = {
  "the default import": `import buffer from "node:buffer"; buffer.Buffer = fake;`,
  "the default of the namespace": `import * as all from "node:buffer"; all.default.Buffer = fake;`,
  "a namespace that is passed on": `import * as all from "node:buffer"; [all].forEach(it => { it.default[key] = fake; });`,
  "import()": `(await import("node:buffer")).default[key] = fake;`,
  "vi.importActual()": `import { vi } from "bun:test"; (await vi.importActual("node:buffer")).default[key] = fake;`,
  "a computed import()": `(await import(specifier)).default[key] = fake;`,
};
for (const [name, replacement] of Object.entries(lateReplacements)) {
  replacements[name] = `import { syncBuiltinESMExports } from "node:module"; ${replacement} syncBuiltinESMExports();`;
}

const prelude = `const [specifier, key] = process.argv.slice(2);\nconst fake = { alloc: () => "replaced" };\n`;
const reader = importsBuffer + `export const read = () => String(Buffer.alloc(3, "a"));`;

describe.concurrent("a named import of a native module", () => {
  test.each(Object.entries(untouched))("is as fast as the global: %s", (_, files) =>
    slot(async () => {
      const { causes } = await explain(files);
      expect(causes.filter(cause => cause.file !== "other.cjs").map(cause => cause.message)).toEqual([]);
      const { plain, compiled } = await outputs(files);
      expect(compiled).toBe(plain);
    }),
  );

  test.each([
    `import { isUtf8 } from "node:buffer"; const isIt = isUtf8(new Uint8Array(1));`,
    `import { isDate } from "node:util/types"; const isIt = isDate(1);`,
    `import { Blob } from "node:buffer"; const isIt = new Blob(["a"]).size === 1;`,
    `import { StringDecoder } from "node:string_decoder"; const isIt = new StringDecoder().end() === "";`,
  ])("is not what --explain names: %s", source =>
    slot(async () => {
      const main = `${source} let count = 0; for (let i = 0; i < 100; i++) count += isIt; console.log(count);`;
      const { causes } = await explain({ "main.js": main });
      const name = source.split(" ")[2];
      expect(causes.map(cause => cause.message).filter(message => message.includes(`'${name}'`))).toEqual([]);
      const { plain, compiled } = await outputs({ "main.js": main });
      expect(compiled).toBe(plain);
    }),
  );

  // A store under the name of a global makes the compiler careful by itself, so isUtf8 is the harder case.
  describe.each(["Buffer", "isUtf8"])("%s", name => {
    test.each(Object.entries(replacements))("sees an export that was replaced through %s", (_, replacement) =>
      slot(async () => {
        const files = {
          "again.cjs": `module.exports = require("node:buffer");`,
          "reader.js": reader.replaceAll("Buffer", name),
          "main.js": `${prelude}${replacement.replaceAll("Buffer", name)}\nconsole.log((await import("./reader.js")).read());`,
        };
        expect(await outputs(files, name)).toEqual({ plain: "replaced", compiled: "replaced" });
      }),
    );
  });

  test.each([
    ["bun:jsc", "heapSize", `require("bun:jsc"); require.cache["bun:jsc"].exports`],
    ["node:string_decoder", "StringDecoder", `require("node:string_decoder")`],
    ["node:util/types", "isDate", `require("node:util").types`],
  ])("sees a replaced export of %s", (specifier, name, object) =>
    slot(async () => {
      const files = {
        "reader.js": `import { ${name} } from "${specifier}"; console.log(${name}());`,
        "main.js": `${object}.${name} = () => "replaced"; await import("./reader.js");`,
      };
      expect(await outputs(files)).toEqual({ plain: "replaced", compiled: "replaced" });
    }),
  );

  test("isn't relied on beside a native addon", () =>
    slot(async () => {
      const loadsAddon = `process.dlopen({ exports: {} }, "addon.node");`;
      const { causes } = await explain({ "main.js": importsBuffer + loadsAddon + fillsBuffers("Buffer") });
      expect(causes.map(cause => new URL(cause.url).hash)).toContain("#builtin-import");
    }));

  // The callback of onEndTag() gets the global object as `this` without the compiler seeing it.
  test.each(["File", "atob"])("leaves the global writable: %s", name =>
    slot(async () => {
      const main = `import { ${name} as imported } from "node:buffer";
${prelude}new HTMLRewriter().on("a", { element(it) { it.onEndTag(function () { const global = this; global[key] = fake; console.log(global[key] === fake); }); } }).transform("<a></a>");
console.log(imported.name, imported === fake);`;
      const printed = `true\n${name} false`;
      expect(await outputs({ "main.js": main }, name)).toEqual({ plain: printed, compiled: printed });
    }),
  );

  test("that has no fixed value isn't said to be replaced", () =>
    slot(async () => {
      const { causes } = await explain({
        "main.js": `import { argv } from "node:process";
let total = 0;
for (let i = 0; i < argv.length; i++) total += argv[i].length;
console.log(total);`,
      });
      const entries = causes.map(cause => `${cause.line}:${cause.column} ${cause.message}`);
      expect(entries).toContain("3:21 The compiler can't tell what 'argv' holds");
    }));

  test("follows syncBuiltinESMExports()", () =>
    slot(async () => {
      const main = `import { syncBuiltinESMExports } from "node:module";
import { read } from "./reader.js";
${prelude}require("node:buffer").Buffer = fake;
const before = read();
syncBuiltinESMExports();
console.log(before, read());`;
      const both = { plain: "aaa replaced", compiled: "aaa replaced" };
      expect(await outputs({ "reader.js": reader, "main.js": main })).toEqual(both);
    }));

  test.each([`globalThis.Buffer = fake;`, `globalThis[key] = fake;`])("is not the global: %s", replacement =>
    slot(async () => {
      const main = `${prelude}${replacement}\nconsole.log((await import("./reader.js")).read());`;
      expect(await outputs({ "reader.js": reader, "main.js": main })).toEqual({ plain: "aaa", compiled: "aaa" });
    }),
  );

  test("sees a global that the module takes its export from", () =>
    slot(async () => {
      const files = {
        "reader.js": `import { atob } from "node:buffer"; console.log(atob("YQ=="));`,
        "main.js": `globalThis.atob = () => 1; await import("./reader.js");`,
      };
      expect(await outputs(files)).toEqual({ plain: "1", compiled: "1" });
    }));

  test.each([
    `Buffer.poolSize = 5; console.log(Buffer.poolSize);`,
    `Object.assign(Buffer, { poolSize: 5 }); console.log(Buffer.poolSize);`,
    `[Buffer, {}].forEach(it => { it.poolSize = 5; }); console.log(Buffer.poolSize);`,
    `Buffer.five = () => 5; console.log(Buffer.five());`,
    `Buffer.prototype.five = () => 5; console.log(Buffer.alloc(1).five());`,
  ])("can be changed: %s", source =>
    slot(async () => {
      expect(await outputs({ "main.js": importsBuffer + source })).toEqual({ plain: "5", compiled: "5" });
    }),
  );

  test("that may be replaced is what --explain names, in each file that uses it", () =>
    slot(async () => {
      const { causes } = await explain({
        "patch.js": `import buffer from "node:buffer"; if (process.argv[2]) buffer.Buffer = class {};`,
        "other.js": importsBuffer + "\n" + fillsBuffers("Buffer"),
        "main.js": `import "./patch.js"; import "./other.js";` + importsBuffer + fillsBuffers("Buffer"),
      });
      const entries = causes
        .filter(cause => cause.file !== "patch.js")
        .map(cause => `${cause.file}:${cause.line}:${cause.column} ${new URL(cause.url).hash} ${cause.message}`);
      const message = "The compiler can't rely on the import of 'Buffer', because other code may replace it";
      expect([...new Set(entries)].sort()).toEqual([
        `main.js:3:18 #builtin-import ${message}`,
        `other.js:4:18 #builtin-import ${message}`,
      ]);
    }));
});
