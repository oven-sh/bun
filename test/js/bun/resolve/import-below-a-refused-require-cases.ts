import { expect } from "bun:test";

// m.mjs runs after a top-level await and calls require() of x.mjs, the root of a cycle with y.mjs. While the cycle is
// being evaluated, w.mjs calls import() of one of its modules. If y.mjs also imports m.mjs, which is still running,
// the require() is refused, and the cycle runs once m.mjs is done.
const files = {
  "main.mjs": `import "./m.mjs"; console.log("main");`,
  "t.mjs": `await 0;`,
  "m.mjs": `
    import "./t.mjs";
    try { require("./x.mjs"); console.log("m has x"); } catch (error) { console.log("m", error.code); }`,
  "x.mjs": `import "./y.mjs"; console.log("run x");`,
  "y.mjs": `import "./z.mjs"; import "./x.mjs"; import "./m.mjs"; console.log("run y");`,
  "z.mjs": `require("./w.mjs"); export {};`,
  "w.mjs": `globalThis.imported = import("./y.mjs").then(() => console.log("got y"));`,
};

// The lines of `settled` come behind the others, in any order.
export const cases: Record<string, { changed: Record<string, string>; evaluated: string[]; settled: string[] }> = {
  "a module of the refused cycle": {
    changed: {},
    evaluated: ["m ERR_REQUIRE_ASYNC_MODULE", "main"],
    settled: ["got y", "run x", "run y"],
  },
  "the root of the refused cycle": {
    changed: { "w.mjs": `globalThis.imported = import("./x.mjs").then(() => console.log("got x"));` },
    evaluated: ["m ERR_REQUIRE_ASYNC_MODULE", "main"],
    settled: ["got x", "run x", "run y"],
  },
  "a module of the refused cycle, below a refused require() of its own": {
    changed: {
      "x.mjs": `import "./y.mjs"; import "./v.mjs"; console.log("run x");`,
      "y.mjs": `import "./x.mjs"; require("./c.cjs"); console.log("run y");`,
      "c.cjs": `try { require("./v.mjs"); } catch (error) { console.log("c", error.code); }`,
      "v.mjs": `import "./m.mjs"; import "./w.mjs"; console.log("run v");`,
    },
    evaluated: ["c ERR_REQUIRE_ASYNC_MODULE", "run y", "m ERR_REQUIRE_ASYNC_MODULE", "main"],
    settled: ["got y", "run v", "run x"],
  },
  "a module of a cycle that isn't refused": {
    changed: { "y.mjs": `import "./z.mjs"; import "./x.mjs"; console.log("run y");` },
    evaluated: ["run y", "run x", "m has x", "main"],
    settled: ["got y"],
  },
};

export function programOf(name: string, isAwaited: boolean): Record<string, string> {
  return {
    ...files,
    ...cases[name].changed,
    ...(isAwaited && {
      "main.mjs": `import "./m.mjs"; console.log("main"); await globalThis.imported; console.log("main goes on");`,
    }),
    "load.mjs": `await import(process.argv[2]);`,
  };
}

export function expectToSettle(
  name: string,
  isAwaited: boolean,
  { stdout, stderr, exitCode }: { stdout: string; stderr: string; exitCode: number },
) {
  const { evaluated, settled } = cases[name];
  const lines = stdout.trim().split(/\r?\n/);
  expect({
    evaluated: lines.slice(0, evaluated.length),
    settled: lines.slice(evaluated.length).sort(),
    stderr,
    exitCode,
  }).toEqual({
    evaluated,
    settled: isAwaited ? [...settled, "main goes on"].sort() : settled,
    stderr: "",
    exitCode: 0,
  });
}
