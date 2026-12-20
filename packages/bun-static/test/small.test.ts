// What a small program pays for being compiled in parts. See "Small programs" in DESIGN.md.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cmd: string[], env = {}) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
/** It has to print what it does in Bun, without the engine. */
async function compare(source: string, ...flags: string[]) {
  using directory = tempDir("bun-static-small", { "main.mjs": source });
  const [main, exe] = [join(`${directory}`, "main.mjs"), join(`${directory}`, "main")];
  const cli = join(import.meta.dir, "../cli.ts");
  expect(await run([process.execPath, cli, main, "-o", exe, "--check", ...flags])).toMatchObject({ exitCode: 0 });
  const [expected, actual] = await Promise.all([run([process.execPath, main]), run([exe], { BUN_STATIC_STATS: "1" })]);
  expect(actual.stderr).not.toContain("starting the engine");
  expect(actual).toMatchObject({ stdout: expected.stdout, exitCode: 0 });
}

describe.skipIf(!hasTier)("small programs", () => {
  test("which of them need the system library", async () => {
    const [{ needsSystemLibrary }, { systemLibrary }] = [await import("../src/needs"), await import("../src/system")];
    const library = systemLibrary();
    const needy = [
      'const spawn = __module("child_process").spawn;',
      'await import("node:http");',
      "await fetch(url);",
      "const get = options.fetch ?? globalThis.fetch;",
      "class Lines extends TransformStream {}",
      "for await (const chunk of process.stdin);",
      "Bun.hash(text);",
      'var fs2 = __require("fs");\nfs2.open(path, done);',
      'var { open, read } = __require("node:fs");',
      'const open = __module("fs/promises").open;',
      'var fs = __require("fs");\nawait fs.promises.open(path);',
      'var r = __require("fs");\nr.createReadStream(path);',
    ];
    const modest = [
      "",
      "process.stdout.write(process.env.HOME + process.argv[2]);\nprocess.exit(0);",
      'var fs = __require("fs");\nfs.readFileSync(path);\nparser.open(tag);',
      'var { Readable } = __require("stream"), { parse } = __require("url");',
      'var events = __require("events");\nthis.events.on("a", f);\nemitter.on("b", g);',
      'throw new Error("Bad Request");',
      "class Cache {\n  async fetch(key) {}\n}\ncache.fetch(1), { fetch: 1 };",
      'typeof Blob === "function" && x instanceof Blob;',
      'url.startsWith("http");',
    ];
    expect([...needy, ...modest].filter(source => needsSystemLibrary(source, library))).toEqual(needy);
  });

  test.concurrent("a copy of node:buffer", async () => {
    await compare(
      `import buffer from "node:buffer";
      const copy = {};
      for (const key in buffer) copy[key] = buffer[key];
      console.log(Object.values(copy).filter(value => typeof value === "number").join());`,
      "--without=inference",
    );
  });
});
