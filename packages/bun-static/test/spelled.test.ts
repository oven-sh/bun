// The programs of test/spelled must print what they do in Bun. With usual arguments they need no engine, and "wild" adds the others.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const hasTier = Bun.spawnSync([process.execPath, "--static-tier", "--describe"]).stdout.includes("function ");
const directory = mkdtempSync(join(tmpdir(), "bun-static-spelled-"));
afterAll(() => rmSync(directory, { recursive: true }));

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...process.env, BUN_OPTIONS: undefined, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const WITHOUT: Record<string, string> = {
  closed: "parts",
  open: "closed",
  parts: "inference",
  small: "inference,system",
};

describe.skipIf(!hasTier).each(readdirSync(join(import.meta.dir, "spelled")))("%s", name => {
  const kinds = name.startsWith("open-") ? ["open", "small"] : ["closed", "open"];
  test.concurrent.each(/^(indirect|gifts|buffers)/.test(name) ? [...kinds, "parts"] : kinds)("%s", async kind => {
    const [path, exe] = [join(import.meta.dir, "spelled", name), join(directory, `${kind}-${name}.exe`)];
    const flags = ["--without", WITHOUT[kind]];
    const build = await run([
      process.execPath,
      join(import.meta.dir, "../cli.ts"),
      path,
      "-o",
      exe,
      "--check",
      ...flags,
    ]);
    expect(build).toMatchObject({
      stdout: expect.stringMatching(
        kind === "closed" ? /^\d+ functions;/ : kind === "open" ? /^some objects are dynamic/ : /in parts/,
      ),
      exitCode: 0,
    });
    for (const [TZ, ...args] of [
      ["UTC", "1"],
      ["America/New_York", "2", "wild"],
    ]) {
      const expected = await run([process.execPath, path, ...args], { TZ });
      const actual = await run([exe, ...args], { TZ, BUN_STATIC_STATS: "1" });
      const lines = actual.stdout.split("\n");
      expected.stdout.split("\n").forEach((line, n) => expect(lines[n]).toBe(line));
      if (args.length < 2 && kind !== "parts") expect(actual.stderr).not.toContain("starting the engine");
      expect([expected.exitCode, actual.exitCode]).toEqual([0, 0]);
    }
    rmSync(exe);
  });
});

test.skipIf(!hasTier).concurrent.each([
  ["closed", /^some objects are dynamic/],
  ["inference,system", /compiled in parts/],
])("tables, frozen data and packages of the host, without %s", async (without, kind) => {
  const path = join(directory, `tables-${without}.mjs`);
  await Bun.write(
    path,
    `import util from "node:util"; import { Headers } from "node-fetch";
    for (let i = 0; i < 2e5; i++) globalThis["g" + (i % 1e5)] = i;
    console.log(util.styleText("red", "a", { validateStream: false }).length, typeof process.config, new Headers({ a: g1 }).get("a"));`,
  );
  const build = await run([
    process.execPath,
    join(import.meta.dir, "../cli.ts"),
    path,
    "-o",
    `${path}.exe`,
    "--without",
    without,
  ]);
  expect(build.stdout).toMatch(kind);
  expect(await run([`${path}.exe`])).toMatchObject({ stdout: "11 object 100001\n", exitCode: 0 });
});
