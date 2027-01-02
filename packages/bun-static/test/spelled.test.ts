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
  test.concurrent.each(/^(indirect|gifts|buffers|regexp-input)/.test(name) ? [...kinds, "parts"] : kinds)(
    "%s",
    async kind => {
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
        // A collection in the middle of printing must not take the name of a class.
        if (name === "shown-methods.js" && args.length > 1)
          for (let seed = 1; seed <= 40; seed++)
            expect((await run([exe, ...args], { TZ, BUN_STATIC_STRESS: `${seed}` })).stdout).toBe(expected.stdout);
      }
      rmSync(exe);
    },
  );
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

async function buildClosed(name: string, source: string) {
  const [path, exe] = ["mjs", "exe"].map(end => join(directory, `${name}.${end}`));
  await Bun.write(path, source);
  const build = await run([
    process.execPath,
    join(import.meta.dir, "../cli.ts"),
    path,
    "-o",
    exe,
    "--without",
    "parts",
  ]);
  expect(build).toMatchObject({ stdout: expect.stringMatching(/^\d+ functions;/), exitCode: 0 });
  return exe;
}

test.skipIf(!hasTier).concurrent("a custom inspect that passes its options on keeps objects small", async () => {
  async function peakWith(name: string, label: string) {
    const exe = await buildClosed(
      name,
      `import { readFileSync } from "node:fs"; import { inspect } from "node:util";
      class List {
        head = null;
        [inspect.custom](depth, options) { return ${label} + inspect(this.head, { ...options, depth }); }
      }
      const list = new List();
      for (let i = 0; i < +process.argv[2]; i++) list.head = { x: i & 1023, y: i & 7, next: list.head };
      console.log(/VmHWM:\\s*(\\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1]);
      if (process.argv[3]) console.log(list);`,
    );
    return parseInt((await run([exe, "2e6"])).stdout);
  }
  const [plain, styled] = await Promise.all([
    peakWith("plain", `"List"`),
    peakWith("styled", `options.stylize("List", "special")`),
  ]);
  expect(styled).toBeLessThan(1.3 * plain);
});

test
  .skipIf(!hasTier)
  .concurrent("a closed program can catch the refusal to call or return what it has only shown", async () => {
    const exe = await buildClosed(
      "refusal",
      `import { fileURLToPath } from "node:url"; import { styleText } from "node:util";
    const stream = { isTTY: true, getColorDepth: () => 8, write() {}, on() {} };
    try { styleText("red", "a", { stream }); } catch (error) { console.log(error.name); }
    const url = { href: "a", protocol: "file:", hostname: "", pathname: ["/a"] };
    try { fileURLToPath(url); } catch (error) { console.log(error.name); }`,
    );
    const env = { FORCE_COLOR: undefined };
    expect(await run([exe], env)).toEqual({ stdout: "TypeError\nTypeError\n", stderr: "", exitCode: 0 });
  });

test.skipIf(!hasTier).concurrent.each(Object.keys(WITHOUT))("Buffer.copyBytesFrom needs no engine, %s", async kind => {
  const path = join(directory, `copies-${kind}.mjs`);
  await Bun.write(
    path,
    `const view = new Uint8Array([1, 2, 3, process.argv.length]).subarray(1);
    const copies = [Buffer.copyBytesFrom(view), Buffer.copyBytesFrom(view, 1), Buffer.copyBytesFrom(view, 1, 1)];
    console.log(copies.map(copy => copy.toString("hex")).join());`,
  );
  const [cli, exe] = [join(import.meta.dir, "../cli.ts"), path + ".exe"];
  expect(await run([process.execPath, cli, path, "-o", exe, "--without", WITHOUT[kind]])).toMatchObject({
    exitCode: 0,
  });
  expect(await run([exe], { BUN_STATIC_STATS: "1" })).toEqual({
    stdout: "020302,0302,03\n",
    stderr: expect.not.stringContaining("starting the engine"),
    exitCode: 0,
  });
});
