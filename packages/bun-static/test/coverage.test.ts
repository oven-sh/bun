import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, cwd: cwd + "", stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
function attempt(cwd: string, flags: string, env = {}) {
  const cmd = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.js", "-o", "main", ...flags.split(" ")];
  return run(cwd, cmd, { BUN_STATIC_VERIFY: "1", ...env });
}
async function build(cwd: string, flags: string, env = {}) {
  const { stderr, exitCode } = await attempt(cwd, flags, env);
  expect(exitCode, stderr).toBe(0);
}
async function compare(cwd: string, ...args: string[]) {
  const expected = await run(cwd, [bunExe(), "main.js", ...args]);
  expect(await run(cwd, ["./main", ...args])).toEqual({ ...expected, exitCode: 0 });
}

describe.skipIf(!hasTier)("the layout by a coverage", () => {
  const calls = (name: string) =>
    Array.from({ length: 40 }, (_, n) => "console.log('" + name + n + "', way);").join("");
  const source = (more = "") => `const all = {
    before() { console.log("before"); },
    dropped() { console.log("dropped"); },
    forked(way) {
      ${more}
      if (way === "left") { ${calls("left")} } else { ${calls("right")} }
    },
    after() { console.log("after"); },
    never() { console.log("never"); },
    added() { console.log("added"); },
  };
  for (const [name, way] of process.argv.slice(2).map(word => word.split(":"))) all[name](way);`;
  let cwd: ReturnType<typeof tempDir>;
  /** The first piece of each function. */
  async function layoutOf(flags: string) {
    await build(cwd, "--keep kept " + flags);
    await compare(cwd, "before", "dropped", "forked:left", "forked:right", "after", "never", "added");
    const map = readFileSync(join(cwd + "", "kept/perf.map"), "utf8");
    return (name: string) => {
      const [, at, size] = new RegExp("^(\\w+) (\\w+) " + name + "@", "m").exec(map)!;
      return { at: parseInt(at, 16), size: parseInt(size, 16) };
    };
  }
  let plain: Awaited<ReturnType<typeof layoutOf>>;

  beforeAll(async () => {
    cwd = tempDir("bun-static-coverage", { "main.js": source() });
    await build(cwd, "--record profile");
    await compare(cwd, "before", "dropped", "forked:left", "forked:right", "after");
    plain = await layoutOf("--profile profile --save-profile saved");
    await build(cwd, "--profile profile --record-coverage coverage");
    await Promise.all([compare(cwd, "before", "forked:left"), compare(cwd, "after", "added")]);
  }, 300_000);
  afterAll(() => cwd[Symbol.dispose]());

  test.each(["profile", "saved"])("has together what has run (%s)", async profile => {
    const covered = await layoutOf("--coverage coverage --profile " + profile);
    expect(covered("forked").size).toBeWithin(40 * 20, 0.5 * plain("forked").size);
    expect(plain("dropped").at).toBeLessThan(plain("after").at);
    expect(covered("dropped").at).toBeGreaterThan(covered("added").at);
    expect(plain("added").at).toBeGreaterThan(plain("never").at);
    expect(covered("added").at).toBeWithin(covered("after").at, covered("never").at);
  });

  test("is the same each time", async () => {
    const hashes = new Set();
    for (let n = 0; n < 2; n++) {
      await build(cwd, "--profile profile --coverage coverage");
      hashes.add(Bun.hash(readFileSync(join(cwd + "", "main"))));
    }
    expect(hashes.size).toBe(1);
  });

  test("leaves a function that has changed to the profile", async () => {
    writeFileSync(join(cwd + "", "main.js"), source("if (way === 'back') return console.log(way);"));
    using _ = { [Symbol.dispose]: () => writeFileSync(join(cwd + "", "main.js"), source()) };
    const [changed, covered] = [
      await layoutOf("--profile saved"),
      await layoutOf("--profile saved --coverage coverage"),
    ];
    expect(covered("forked").size).toBe(changed("forked").size);
    expect(covered("forked").at).toBeLessThan(covered("added").at);
    expect(covered("dropped").at).toBeGreaterThan(covered("added").at);
  });

  test("warns if it is of another program", async () => {
    expect(await attempt(cwd, "--profile saved --coverage coverage")).toMatchObject({ stderr: "", exitCode: 0 });
    using other = tempDir("bun-static-coverage", { "main.js": "console.log(process.argv.length);" });
    await build(other, "--record profile");
    await compare(other);
    expect(await attempt(other, "--profile profile --coverage " + join(cwd + "", "coverage"))).toMatchObject({
      stderr: expect.stringMatching(/^warning: the coverage lacks \d+ of the \d+ functions/),
      exitCode: 0,
    });
  });

  test.each(["profile", "unsaved", "unbuilt"])("does not take the place of another file (%s)", async file => {
    const flags = "-o unbuilt --profile profile --save-profile unsaved --record-coverage ./" + file;
    const stderr = `error: the coverage would overwrite "${file}"\n`;
    expect(await attempt(cwd, flags)).toMatchObject({ stderr, exitCode: 1 });
  });

  test("needs a file with runs", async () => {
    await build(cwd, "--profile profile --record-coverage empty");
    for (const [file, message] of [
      ["empty", 'error: "empty" has no runs\n'],
      ["saved", 'error: "saved" was not made by --record-coverage\n'],
    ])
      expect(await attempt(cwd, "--profile profile --coverage " + file)).toMatchObject({
        stderr: message,
        exitCode: 1,
      });
    rmSync(join(cwd + "", "empty"));
    expect((await run(cwd, ["./main"])).stderr).toContain("the file of --record-coverage cannot be written");
  });
});

test.skipIf(!hasTier).concurrent.each([
  ["--without inference", {}],
  ["--sealed", {}],
  ["--sealed --check", {}],
  ["--sealed", { BUN_STATIC_UPPER_HEAP: "always" }],
])("code runs as in Bun while it is covered, and where it has not been: %s %j", async (flags, env) => {
  using cwd = tempDir("bun-static-coverage", {
    "main.js": readFileSync(join(import.meta.dir, "parts/pieces.js"), "utf8"),
  });
  const modes = Array.from({ length: 32 }, (_, n) => String(n));
  await build(cwd, flags + " --record profile", env);
  for (const mode of "01347") await compare(cwd, mode);
  await build(cwd, flags + " --profile profile --record-coverage all", env);
  for (const mode of "08") await compare(cwd, mode);
  writeFileSync(join(cwd + "", "some"), readFileSync(join(cwd + "", "all")));
  await compare(cwd, ...modes);
  for (const coverage of ["some", "all"]) {
    await build(cwd, flags + " --profile profile --coverage " + coverage, env);
    await compare(cwd, ...modes);
  }
});
