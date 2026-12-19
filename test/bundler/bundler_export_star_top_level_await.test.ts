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

  // Both imports fail, and the second one throws at once. The error of the first isn't an unhandled rejection.
  itBundled("export-star/FailureBesideFailingTopLevelAwaitIsCaught", {
    files: {
      "/entry.js": `
        try { await import("./top.js"); } catch (error) { console.log("caught", error.message); }
        await new Promise(resolve => setTimeout(resolve, 5));
        console.log("end");
      `,
      "/top.js": `import "./wait.js"; export * from "./bad.js"; export const top = 1;`,
      "/wait.js": `import "./bad.js"; await 0;`,
      "/bad.js": `throw new Error("bad");`,
    },
    format: "esm",
    target: "bun",
    run: { stdout: "caught bad\nend" },
  });

  for (const [kind, statement] of Object.entries({
    Import: `import "./app.js";`,
    ExportFrom: `export { app } from "./app.js";`,
    ExportStarAs: `export * as app from "./app.js";`,
  })) {
    for (const [importer, entry] of Object.entries({
      Lazy: `import("./page.js");`,
      Eager: `import "./page.js"; import("./config.js"); import("./app.js");`,
    })) {
      itBundled(`top-level-await/${kind}In${importer}FileStartsAfterIt`, {
        files: {
          "/entry.js": entry,
          "/page.js": `import "./config.js"; ${statement} console.log("page");`,
          "/config.js": `console.log("config starts"); await 0; console.log("config ends");`,
          "/app.js": `console.log("app"); export const app = 1;`,
        },
        format: "esm",
        run: { stdout: "config starts\napp\nconfig ends\npage" },
      });
    }
  }

  itBundled("top-level-await/ImportersResumeInOrder", {
    files: {
      "/entry.js": `import("./page.js");`,
      "/page.js": `import "./first.js"; import "./second.js";`,
      "/first.js": `import "./config.js"; import "./app.js"; console.log("first");`,
      "/second.js": `import "./config.js"; console.log("second");`,
      "/config.js": `console.log("config"); await 0;`,
      "/app.js": `console.log("app"); export {};`,
    },
    format: "esm",
    run: { stdout: "config\napp\nfirst\nsecond" },
  });

  itBundled("top-level-await/ImportBehindItThrows", {
    files: {
      "/entry.js": `import("./page.js").catch(error => console.log("caught", error.message));`,
      "/page.js": `import "./config.js"; import "./bad.js"; import "./app.js";`,
      "/config.js": `console.log("config"); await 0; throw new Error("config");`,
      "/bad.js": `throw new Error("bad"); export {};`,
      "/app.js": `console.log("not reached"); export {};`,
    },
    format: "esm",
    run: { stdout: "config\ncaught bad" },
  });

  itBundled("export-star/NothingRunsBehindFileThatThrows", {
    files: {
      "/entry.js": `
        await import("./top.js").catch(error => console.log("caught", error.message));
        console.log((await import("./c.js")).c, (await import("./d.js")).d);
      `,
      "/top.js": `export * from "./a.js"; export * from "./bad.js"; export * from "./c.js"; export * from "./d.js";`,
      "/a.js": `console.log("a starts"); export const a = await new Promise(resolve => setTimeout(resolve, 5, "a"));`,
      "/bad.js": `console.log("bad"); throw new Error("no");`,
      "/c.js": `console.log("c"); export const c = 1;`,
      "/d.js": `console.log("d"); export const d = await 2;`,
    },
    format: "esm",
    target: "bun",
    run: { stdout: "a starts\nbad\ncaught no\nc\nd\n1 2" },
  });
});
