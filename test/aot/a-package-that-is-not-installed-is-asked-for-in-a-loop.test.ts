// An executable caches that it doesn't contain a package. The cache depends on the importer, the name, and whether it is require() or import.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const files = {
  "package.json": `{ "name": "app" }`,
  "node_modules/kit/package.json": `{ "name": "kit", "main": "kit.cjs" }`,
  "node_modules/kit/kit.cjs": `
    exports.required = () => { try { return require("inner").is; } catch (error) { return error.code; } };
    exports.missing = () => { try { return require("nobody-has-it"); } catch (error) { return error.code; } };
    exports.imported = () => import("by-import").then(it => it.is, error => error.code);
  `,
  "node_modules/kit/node_modules/inner/package.json": `{ "name": "inner", "main": "inner.cjs" }`,
  "node_modules/kit/node_modules/inner/inner.cjs": `exports.is = "inner of kit";\n`,
  "node_modules/by-import/package.json": `{ "name": "by-import", "exports": { "import": "./i.mjs" } }`,
  "node_modules/by-import/i.mjs": `export const is = "only for import";\n`,
  "node_modules/closed/package.json": `{ "name": "closed", "exports": "./open.cjs" }`,
  "node_modules/closed/open.cjs": `exports.is = "open";\n`,
  "node_modules/closed/shut.cjs": `exports.is = "shut";\n`,
  "main.cjs": `
    const kit = require("kit");
    const tried = load => { try { return load().is; } catch (error) { return error.code; } };
    const main = async () => {
      for (let turn = 0; turn < 3; turn++) {
        console.log(turn, tried(() => require("inner")), kit.required(), tried(() => require("nobody-has-it")), kit.missing());
        console.log(tried(() => require("by-import")), await kit.imported(), await import("by-import").then(it => it.is));
        console.log(tried(() => require("closed/shut.cjs")), tried(() => require("closed")), tried(() => require.resolve("inner")));
        const seen = {};
        for (let i = 0; i < 40; i++) {
          const code = tried(() => require("nobody-has-" + i));
          seen[code] = (seen[code] ?? 0) + 1;
        }
        console.log(JSON.stringify(seen));
      }
    };
    main();
  `,
};

test.concurrent("requiring missing packages again and again gives the same answers as bun run", async () => {
  using dir = tempDir("aot-package-not-installed", files);
  const cwd = String(dir);
  const executable = join(cwd, isWindows ? "x.exe" : "x");
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.cjs", "--outfile", executable], cwd, bunEnv);
  expect(built.exitCode).toBe(0);
  const plain = await run([bunExe(), "main.cjs"], cwd, bunEnv);
  expect(plain.stdout).toContain("0 MODULE_NOT_FOUND inner of kit MODULE_NOT_FOUND MODULE_NOT_FOUND");
  const { stdout, exitCode } = await run([executable], cwd, bunEnv);
  expect({ stdout, exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
});

// What was asked for is remembered, and a program may make the names from its input.
test.skipIf(isASAN || isWindows)(
  "requiring ever new packages takes no more and more memory",
  async () => {
    using dir = tempDir("aot-package-of-any-name", {
      "main.cjs": `
      const filler = Buffer.alloc(2000, "x").toString();
      let count = 0;
      const ask = times => {
        for (let i = 0; i < times; i++) {
          try {
            require("nobody-has-" + count++ + filler);
          } catch {}
        }
        Bun.gc(true);
        return process.memoryUsage.rss();
      };
      ask(5_000);
      const before = ask(5_000);
      console.log(Math.round((ask(30_000) - before) / 1024 / 1024));
    `,
    });
    const cwd = String(dir);
    const executable = join(cwd, isWindows ? "x.exe" : "x");
    const built = await run(
      [bunExe(), "build", "--compile", "--aot", "main.cjs", "--outfile", executable],
      cwd,
      bunEnv,
    );
    expect(built.exitCode).toBe(0);
    // For a while after a folder has changed, each failure reads it again.
    await Bun.sleep(4500);
    const { stdout, exitCode } = await run([executable], cwd, bunEnv);
    // It was 60 MB when all names were kept.
    expect(Number(stdout)).toBeLessThan(30);
    expect(exitCode).toBe(0);
  },
  120_000,
);
