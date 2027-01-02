// The package of pack.ts, away from the checkout.

import { expect, test } from "bun:test";
import { cpSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

test.skipIf(!hasTier)("the package compiles programs, but only with its own Bun", async () => {
  using directory = tempDir("bun-static-pack", {
    "closed.ts": `import { i32, noHeap } from "bun-static"; const { length } = process.argv; console.log(noHeap(() => i32(length)));`,
    "parts.ts": `import { Writable } from "node:stream"; try { new Writable().write(null); } catch (e: any) { console.log(e.code); }`,
  });
  const cwd = String(directory);
  async function run(...cmd: string[]) {
    await using proc = Bun.spawn({ cmd, cwd, stderr: "pipe", env: bunEnv });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const { stdout: tarball, ...rest } = await run(bunExe(), join(import.meta.dir, "../pack.ts"));
  expect(rest).toEqual({ stderr: "", exitCode: 0 });

  // An installation would need the registry.
  const home = join(cwd, "node_modules/bun-static");
  cpSync(join(Bun.resolveSync("acorn", import.meta.dir), "../.."), join(home, "../acorn"), { recursive: true });
  await new Bun.Archive(await Bun.file(tarball.trim()).bytes()).extract(cwd);
  renameSync(join(cwd, "package"), home);
  const { bin } = await Bun.file(join(home, "package.json")).json();
  const build = (entry: string) => run(bunExe(), join(home, bin["bun-static"]), entry, "-o", "main");

  for (const [entry, stdout] of Object.entries({ "closed.ts": "2\n", "parts.ts": "ERR_STREAM_NULL_VALUES\n" })) {
    expect(await build(entry)).toMatchObject({ stderr: "", exitCode: 0 });
    expect(await run("./main")).toEqual({ stdout, stderr: "", exitCode: 0 });
  }
  writeFileSync(join(home, "packages/bun-static/revision"), "123456789");
  expect(await build("closed.ts")).toEqual({
    stdout: "",
    stderr: expect.stringMatching(/^error: this bun-static is for Bun \S+ \(123456789\).*\n$/),
    exitCode: 1,
  });
});
