import { describe } from "bun:test";
import { itBundled } from "./expectBundled";

const awaits = (name: string) => `export const ${name} = await Promise.resolve("${name}");`;

// A file that is imported by `import()` too is in a closure. `export * from` such a file waits for it, as `import` does.
describe("bundler", () => {
  itBundled("export-star/WaitsForTopLevelAwait", {
    files: {
      "/entry.js": `
        import { a, own } from "./top.js";
        console.log(a, own);
        const mid = await import("./mid.js");
        console.log(mid.a, mid.own);
      `,
      "/top.js": `export * from "./mid.js";`,
      "/mid.js": `export * from "./a.js"; export const own = "mid";`,
      "/a.js": awaits("a"),
    },
    format: "esm",
    target: "bun",
    run: { stdout: "a mid\na mid" },
  });

  itBundled("export-star/RejectionOfTopLevelAwaitStopsTheFile", {
    files: {
      "/entry.js": `
        try {
          await import("./mid.js");
          console.log("loaded");
        } catch (error) {
          console.log(error.message);
        }
      `,
      "/mid.js": `export * from "./a.js"; console.log("not reached");`,
      "/a.js": `export const a = await Promise.reject(new Error("no"));`,
    },
    format: "esm",
    target: "bun",
    run: { stdout: "no" },
  });

  itBundled("export-star/WaitsForSeveralTopLevelAwaits", {
    files: {
      "/entry.js": `
        import { a, b } from "./top.js";
        console.log(a, b);
        console.log((await import("./a.js")).a, (await import("./b.js")).b);
      `,
      "/top.js": `export * from "./a.js"; export * from "./b.js";`,
      "/a.js": awaits("a"),
      "/b.js": awaits("b"),
    },
    format: "esm",
    target: "bun",
    run: { stdout: "a b\na b" },
  });

  itBundled("export-star/EntryPointWaitsForSeveralTopLevelAwaits", {
    files: {
      "/entry.js": `
        import { a } from "./a.js";
        import { b } from "./b.js";
        console.log(a, b);
        console.log((await import("./a.js")).a, (await import("./b.js")).b);
      `,
      "/a.js": awaits("a"),
      "/b.js": awaits("b"),
    },
    format: "esm",
    target: "bun",
    run: { stdout: "a b\na b" },
  });

  itBundled("export-star/KeepsOrderAroundTopLevelAwait", {
    files: {
      "/entry.js": `
        import { a, b, c } from "./mid.js";
        console.log(a, b, c);
        await import("./mid.js");
        await import("./c.js");
      `,
      "/mid.js": `export * from "./c.js"; export * from "./a.js"; export * from "./b.js"; console.log("mid");`,
      "/a.js": `console.log("a starts"); export const a = await new Promise(resolve => setTimeout(resolve, 5, "a")); console.log("a ends");`,
      "/b.js": `console.log("b starts"); export const b = await 1; console.log("b ends");`,
      "/c.js": `console.log("c"); export const c = 1;`,
    },
    format: "esm",
    target: "bun",
    run: { stdout: "c\na starts\nb starts\nb ends\na ends\nmid\na 1 1" },
  });

  itBundled("export-star/RequiredFileBeforeTopLevelAwaitRunsFirst", {
    files: {
      "/entry.js": `
        import { a, own } from "./mid.js";
        console.log(a, own);
        console.log(Object.keys(await import("./mid.js")).join());
      `,
      "/mid.js": `import c from "./c.cjs"; export * from "./a.js"; console.log("mid"); export const own = c.x;`,
      "/a.js": `console.log("a starts"); export const a = await Promise.resolve("a"); console.log("a ends");`,
      "/c.cjs": `console.log("cjs"); exports.x = 1;`,
    },
    format: "esm",
    target: "bun",
    run: { stdout: "cjs\na starts\na ends\nmid\na 1\na,own" },
  });

  itBundled("export-star/FileWithoutAwaitStartsBetweenTopLevelAwaits", {
    files: {
      "/entry.js": `
        import { a, b, c } from "./mid.js";
        console.log(a, b, c);
        await import("./mid.js");
        await import("./c.js");
      `,
      "/mid.js": `export * from "./a.js"; export * from "./c.js"; export * from "./b.js"; console.log("mid");`,
      "/a.js": `console.log("a starts"); export const a = await new Promise(resolve => setTimeout(resolve, 5, "a")); console.log("a ends");`,
      "/b.js": `console.log("b starts"); export const b = await 1; console.log("b ends");`,
      "/c.js": `console.log("c"); export const c = 1;`,
    },
    format: "esm",
    target: "bun",
    run: { stdout: "a starts\nc\nb starts\nb ends\na ends\nmid\na 1 1" },
  });

  // A `__commonJS` closure is a plain function and cannot wait. `export * from` only starts the file there.
  itBundled("export-star/CommonJSFileStartsTheFileWithoutWaiting", {
    files: {
      "/entry.js": `
        import c from "./c.js";
        console.log(c.own);
        console.log((await import("./a.js")).a);
      `,
      // `Object.keys(exports)` keeps the file CommonJS.
      "/c.js": `export * from "./a.js"; exports.own = "c"; Object.keys(exports);`,
      "/a.js": `console.log("a starts"); ${awaits("a")}`,
    },
    format: "esm",
    target: "bun",
    run: { stdout: "a starts\nc\na" },
  });

  // On this import cycle the linker does not mark `s.js` as a file that waits, so its closure is not async.
  itBundled("export-star/FileInAClosureThatIsNotAsyncStartsTheFileWithoutWaiting", {
    files: {
      "/entry.js": `
        const m = await import("./p.js");
        console.log(m.p());
      `,
      "/p.js": `import { q } from "./q.js"; import { t } from "./t.js"; export const p = () => q() + t;`,
      "/q.js": `import { s } from "./s.js"; import { r } from "./r.js"; export const q = () => s() + r();`,
      "/r.js": `import { p } from "./p.js"; export const r = () => "r"; export const viaP = () => p;`,
      "/s.js": `export * from "./q.js"; export const s = () => "s";`,
      "/t.js": awaits("t"),
    },
    format: "esm",
    target: "bun",
    run: { stdout: "srt" },
  });
});
