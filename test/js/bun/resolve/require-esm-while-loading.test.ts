// require() of an ES module that an import of the program is still loading. The module can be linked and evaluated at once, unless something in its graph awaits.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

const main = `
  import "./a.cjs";
  import "./b.mjs";
  console.log("main");
`;
const insideAnotherRequire = {
  "main.mjs": main,
  "a.cjs": `require("./x.mjs"); console.log("a");`,
  "x.mjs": `import "./b.mjs"; import "./c.cjs"; console.log("x");`,
  "c.cjs": `console.log("c", require("./b.mjs").b);`,
};

async function run(files: Record<string, string>) {
  using dir = tempDir("require-esm-while-loading", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.mjs"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { lines: stdout.trim().split("\n"), stderr, exitCode };
}

test.concurrent.each([
  {
    name: "required directly",
    files: {
      "main.mjs": main,
      "a.cjs": `console.log("a", require("./b.mjs").b);`,
      "b.mjs": `export const b = 1; console.log("b");`,
    },
    lines: ["b", "a 1", "main"],
  },
  {
    name: "imported by a module that is required",
    files: {
      "main.mjs": main,
      "a.cjs": `require("./x.mjs"); console.log("a");`,
      "x.mjs": `import "./b.mjs"; console.log("x");`,
      "b.mjs": `export const b = 1; console.log("b");`,
    },
    lines: ["b", "x", "a", "main"],
  },
  {
    name: "required inside another require()",
    files: { ...insideAnotherRequire, "b.mjs": `export const b = 1; console.log("b");` },
    lines: ["b", "c 1", "x", "a", "main"],
  },
  {
    name: "required inside another require(), and it imports a CommonJS file",
    files: {
      ...insideAnotherRequire,
      "b.mjs": `import d from "./d.cjs"; export const b = d.d; console.log("b");`,
      "d.cjs": `exports.d = 1; console.log("d");`,
    },
    lines: ["d", "b", "c 1", "x", "a", "main"],
  },
  {
    name: "required inside another require(), and it imports an ES module",
    files: {
      ...insideAnotherRequire,
      "b.mjs": `import { d } from "./d.mjs"; export const b = d; console.log("b");`,
      "d.mjs": `export const d = 1; console.log("d");`,
    },
    lines: ["d", "b", "c 1", "x", "a", "main"],
  },
  {
    name: "required inside another require(), and it imports a JSON file",
    files: {
      ...insideAnotherRequire,
      "b.mjs": `import d from "./d.json" with { type: "json" }; export const b = d.d; console.log("b");`,
      "d.json": `{ "d": 1 }`,
    },
    lines: ["b", "c 1", "x", "a", "main"],
  },
  {
    name: "required by a CommonJS file that an import() and an outer require() are loading",
    files: {
      "main.mjs": `import shim from "./shim.cjs"; import helper from "./helper.cjs"; console.log("main", shim, helper.got);`,
      "shim.cjs": `module.exports = require("./hub.mjs").hub;`,
      "hub.mjs": `import "./bridge.mjs"; import { leaf } from "./leaf.mjs"; export const hub = "hub sees " + leaf;`,
      "bridge.mjs": `import "./helper.cjs";`,
      "helper.cjs": `exports.got = require("./catalog.mjs").name;`,
      "catalog.mjs": `import "./lib.cjs"; import "./more.cjs"; export const name = "catalog";`,
      "lib.cjs": `import("./more.cjs");`,
      "more.cjs": `console.log("more begins"); require("./leaf.mjs"); console.log("more ends");`,
      "leaf.mjs": `export const leaf = "leaf";`,
    },
    lines: ["more begins", "more ends", "main hub sees leaf catalog"],
  },
])("an ES module that is being loaded: $name", async ({ files, lines }) => {
  expect(await run(files)).toEqual({ lines, stderr: "", exitCode: 0 });
});

test.concurrent("an ES module that is being loaded and that throws", async () => {
  const { lines, stderr, exitCode } = await run({
    ...insideAnotherRequire,
    "b.mjs": `console.log("b"); throw new Error("from b");`,
    "c.cjs": `try { require("./b.mjs"); } catch (e) { console.log("c caught", e.message); }`,
  });
  expect(stderr).toContain("from b");
  expect({ lines, exitCode }).toEqual({ lines: ["b", "c caught from b"], exitCode: 1 });
});

test.concurrent("an ES module that is being loaded and that cannot be linked", async () => {
  const result = await run({
    ...insideAnotherRequire,
    "main.mjs": `
      import { createRequire } from "node:module";
      process.on("unhandledRejection", error => console.log("unhandled", error.name));
      await import("./entry.mjs").catch(error => console.log("import()", error.name));
      await new Promise(resolve => setImmediate(resolve));
      try {
        createRequire(import.meta.url)("./b.mjs");
      } catch (error) {
        console.log("second require()", error.name);
      }
      await import("./b.mjs").catch(error => console.log("second import()", error.name));
    `,
    "entry.mjs": main,
    "a.cjs": `try { require("./x.mjs"); } catch (error) { console.log("a caught", error.name); }`,
    "c.cjs": `try { require("./b.mjs"); } catch (error) { console.log("c caught", error.name); }`,
    "b.mjs": `import { missing } from "./d.mjs"; console.log("b", missing);`,
    "d.mjs": `export const d = 1;`,
  });
  expect(result).toEqual({
    lines: [
      "c caught SyntaxError",
      "a caught SyntaxError",
      "import() SyntaxError",
      "second require() SyntaxError",
      "second import() SyntaxError",
    ],
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("an ES module that is being loaded and that awaits is refused, and its graph runs once", async () => {
  const { lines, exitCode } = await run({
    "main.mjs": `import "./c.cjs"; import "./b.mjs"; console.log("main");`,
    "c.cjs": `try { require("./x.mjs"); } catch { console.log("c"); }`,
    "x.mjs": `import "./b.mjs"; import "./e.cjs"; console.log("x");`,
    "e.cjs": `try { require("./b.mjs"); console.log("not refused"); } catch (e) { console.log("e", e.code); }`,
    "b.mjs": `import "./d.mjs"; console.log("b"); await 0; console.log("b after");`,
    "d.mjs": `console.log("d");`,
  });
  // Whether "d" and "b" come before the refusal depends on whether b.mjs has finished loading by then.
  expect({ lines: lines.toSorted(), last: lines.at(-1), exitCode }).toEqual({
    lines: ["b", "b after", "c", "d", "e ERR_REQUIRE_ASYNC_MODULE", "main", "x"],
    last: "main",
    exitCode: 0,
  });
});

test.concurrent(
  "an ES module that is being loaded and that leads back to a CommonJS file that is running is refused",
  async () => {
    const { lines, exitCode } = await run({
      "main.mjs": `import "./entry.cjs"; console.log("main");`,
      "entry.cjs": `require("./outer.mjs"); console.log("entry");`,
      "outer.mjs": `import "./first.cjs"; import "./leaf.mjs"; console.log("outer");`,
      "first.cjs": `require("./middle.mjs"); console.log("first");`,
      "middle.mjs": `import "./second.cjs"; import "./leaf.mjs"; console.log("middle");`,
      "second.cjs": `try { require("./leaf.mjs"); console.log("not refused"); } catch (e) { console.log("second", e.code); }`,
      "leaf.mjs": `import "./outer.mjs"; console.log("leaf");`,
    });
    // Node.js doesn't refuse this one. Here it must not run a file twice.
    expect(lines[0]).toBe("second ERR_REQUIRE_ASYNC_MODULE");
    expect(lines).not.toContain("not refused");
    expect({ last: lines.at(-1), exitCode }).toEqual({ last: "main", exitCode: 0 });
  },
);

describe("an ES module that has to wait for the module that require()s it", () => {
  const files = {
    "caller.mjs": `
      import "./awaits.mjs";
      import { createRequire } from "node:module";
      try {
        createRequire(import.meta.url)("./required.mjs");
      } catch (error) {
        console.log(error.code);
      }
    `,
    "required.mjs": `import "./between.mjs"; console.log("required runs"); export const required = "required";`,
    "between.mjs": `import "./caller.mjs"; console.log("between runs");`,
    "awaits.mjs": `await 0;`,
  };

  test.concurrent("runs when it is imported", async () => {
    const result = await run({
      ...files,
      "main.mjs": `
        await import("./caller.mjs");
        console.log("main");
        console.log((await import("./required.mjs")).required);
      `,
    });
    const lines = ["ERR_REQUIRE_ASYNC_MODULE", "main", "between runs", "required runs", "required"];
    expect(result).toEqual({ lines, stderr: "", exitCode: 0 });
  });

  test.concurrent("does not run if nothing imports it", async () => {
    const result = await run({ ...files, "main.mjs": `import "./caller.mjs"; await 0; console.log("main");` });
    expect(result).toEqual({ lines: ["ERR_REQUIRE_ASYNC_MODULE", "main"], stderr: "", exitCode: 0 });
  });

  test.concurrent("runs with the rest of its cycle when a module of that has run and is imported", async () => {
    const result = await run({
      "main.mjs": `import "./caller.mjs"; console.log("main"); await import("./other.mjs");`,
      "caller.mjs": `
        import "./awaits.mjs";
        import { createRequire } from "node:module";
        try {
          createRequire(import.meta.url)("./required.mjs");
        } catch {}
      `,
      "required.mjs": `
        import { read } from "./reader.mjs";
        import "./caller.mjs";
        export let value = "value";
        console.log("required runs");
      `,
      "reader.mjs": `import { value } from "./required.mjs"; export const read = () => value;`,
      "other.mjs": `import { read } from "./reader.mjs"; console.log(read());`,
      "awaits.mjs": `await 0;`,
    });
    expect(result).toEqual({ lines: ["main", "required runs", "value"], stderr: "", exitCode: 0 });
  });

  // Both refused modules are in one cycle, and the one whose body calls require() is what the other waits for.
  const refusedTwice = {
    "app.mjs": `import "./old.cjs"; import "./plugin.mjs"; console.log("app");`,
    "old.cjs": `try { require("./plugin.mjs"); } catch { console.log("old refused"); }`,
    "plugin.mjs": `
      import "./awaits.mjs";
      import { createRequire } from "node:module";
      try {
        createRequire(import.meta.url)("./app.mjs");
      } catch {
        console.log("plugin refused");
      }
    `,
    "awaits.mjs": `await 0;`,
  };

  test.concurrent.each([
    ["an import()", `await import("./app.mjs"); console.log("main");`],
    ["an import statement", `import "./app.mjs"; console.log("main");`],
  ])("runs when %s waits for both", async (_, main) => {
    const result = await run({ ...refusedTwice, "main.mjs": main });
    expect(result).toEqual({ lines: ["old refused", "plugin refused", "app", "main"], stderr: "", exitCode: 0 });
  });

  test.concurrent.each([
    ["an import()", `await import("./app.mjs"); console.log("main");`],
    ["an import statement", `import "./app.mjs"; console.log("main");`],
  ])("runs when %s waits for both and for another module", async (_, main) => {
    const result = await run({
      ...refusedTwice,
      "app.mjs": `import "./first.mjs"; import "./old.cjs"; import "./plugin.mjs"; console.log("app");`,
      "first.mjs": `await 0;`,
      "main.mjs": main,
    });
    expect(result).toEqual({ lines: ["old refused", "plugin refused", "app", "main"], stderr: "", exitCode: 0 });
  });

  test.concurrent.each([
    ["an import()", `await import("./app.mjs"); console.log("main");`],
    ["an import statement", `import "./app.mjs"; console.log("main");`],
  ])("runs when %s has asked for both before the second require()", async (_, main) => {
    const result = await run({
      ...refusedTwice,
      "app.mjs": `import "./one.cjs"; import "./two.cjs"; import "./plugin.mjs"; console.log("app");`,
      "one.cjs": `require("./two.cjs");`,
      "two.cjs": `require("./old.cjs");`,
      "awaits.mjs": `import "./one.cjs"; await 0; await 0;`,
      "main.mjs": main,
    });
    expect(result).toEqual({ lines: ["old refused", "plugin refused", "app", "main"], stderr: "", exitCode: 0 });
  });

  test.concurrent("runs when an import() asks for it before the body that it waits for ends", async () => {
    const result = await run({
      ...refusedTwice,
      "plugin.mjs": `
        import "./awaits.mjs";
        import { createRequire } from "node:module";
        import { drainMicrotasks } from "bun:jsc";
        try {
          createRequire(import.meta.url)("./app.mjs");
        } catch {
          console.log("plugin refused");
        }
        globalThis.loaded = import("./app.mjs").then(() => console.log("loaded"));
        drainMicrotasks();
        console.log("plugin");
      `,
      "main.mjs": `await import("./plugin.mjs"); await globalThis.loaded; console.log("main");`,
    });
    expect(result).toEqual({
      lines: ["old refused", "plugin refused", "plugin", "app", "loaded", "main"],
      stderr: "",
      exitCode: 0,
    });
  });
});
