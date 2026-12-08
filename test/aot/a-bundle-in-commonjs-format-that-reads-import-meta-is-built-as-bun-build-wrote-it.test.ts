// `bun build --format=cjs --target=bun` gives the function of a chunk that reads `import.meta` a sixth parameter,
// `$Bun_import_meta`. `bun build --compile --aot` takes that chunk as it is written, and the executable prints what
// `bun <the chunk>` prints.
import { expect } from "bun:test";
import { bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

test("a chunk of --format=cjs --target=bun that reads import.meta", async () => {
  using dir = tempDir("aot-cjs-chunk-import-meta", {
    "entry.ts": `
      "use strict";
      const own = () => import.meta.file;
      console.log(own(), typeof import.meta.url, typeof import.meta.resolve);
      console.log(arguments.length, arguments[5] === import.meta, (function () { return this; })() === undefined);
    `,
  });
  const cwd = String(dir);
  const bundle = await run([bunExe(), "build", "--format=cjs", "--target=bun", "entry.ts", "--outfile=chunk.cjs"], cwd);
  expect(bundle.exitCode).toBe(0);
  expect(await Bun.file(join(cwd, "chunk.cjs")).text()).toStartWith(
    "// @bun @bun-cjs\n(function(exports, require, module, __filename, __dirname, $Bun_import_meta) {",
  );
  const plain = await run([bunExe(), "chunk.cjs"], cwd);
  expect(plain).toEqual({ stdout: "chunk.cjs string function\n6 true true\n", stderr: "", exitCode: 0 });
  const build = await run([bunExe(), "build", "--compile", "--aot", "chunk.cjs", "--outfile", "out"], cwd);
  expect({ stderr: build.stderr, exitCode: build.exitCode }).toEqual({
    stderr: expect.not.stringContaining("error"),
    exitCode: 0,
  });
  expect(await run([join(cwd, "out")], cwd)).toEqual(plain);
});
