import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, truncateSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const PROGRAMS = join(import.meta.dir, "language");

async function run(...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// Each prints what it does in Bun. One whose name starts with "closed" also has to keep its layouts.
describe.concurrent.skipIf(!hasTier).each(readdirSync(PROGRAMS).filter(name => name.includes(".")))("%s", name => {
  test.each(["", "closed,snapshot", "inference"])("without %p", async function check(without) {
    using directory = tempDir("bun-static-language", {});
    const [entry, exe] = [join(PROGRAMS, name), `${directory}/main`];
    const flags = ["--check", ...(without ? ["--without", without] : [])];
    const [expected, built] = await Promise.all([
      run(bunExe(), entry),
      run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags),
    ]);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    expect(built).toMatchObject({ exitCode: 0 });
    if (name.startsWith("closed") && !without) expect(built.stdout).not.toContain("dynamic");
    expect(await run(exe)).toEqual(expected);
    if (!without && built.stdout.includes("in parts")) await check("parts");
  });
});

test.concurrent.skipIf(!hasTier)("a computed name does not bring in every file that the program spells", async () => {
  using directory = tempDir("bun-static-computed", {
    "main.ts": `
      const load = (name: number) => require(name);
      const [, , name, base] = process.argv;
      if (name) console.log(["./token.json", "./private/keys.js"], require(name), require("./" + base + "n"));
      console.log(load("./plugins/wanted.js").value);`,
    "plugins/wanted.js": `exports.value = "wanted";`,
    "token.json": `{ "token": "not-for-the-executable" }`,
    "private/keys.js": `exports.key = "not-for-the-executable";`,
  });
  const exe = `${directory}/main`;
  const built = await run(bunExe(), join(import.meta.dir, "../cli.ts"), `${exe}.ts`, "-o", exe);
  expect(built).toMatchObject({ exitCode: 0 });
  expect(readFileSync(exe).includes("not-for-the-executable")).toBe(false);
  expect(await run(exe)).toEqual({ stdout: "wanted\n", stderr: "", exitCode: 0 });
});

test.concurrent.skipIf(!hasTier)("generators let go of what they yield, and Bun's own share a prototype", async () => {
  using directory = tempDir("bun-static-generators", {
    "main.mjs": `
      import { PassThrough } from "node:stream";
      const refs = [];
      const watched = target => (refs.push(new WeakRef(target)), target);
      const suspended = Array.from({ length: 100 }, function* () { for (;;) yield watched({}); });
      for (const generator of suspended) generator.next();
      for (let n = 0; n < 3; n++) (await new Promise(resolve => setTimeout(resolve)), Bun.gc(true));
      const { prototype } = Object.getPrototypeOf(async function* () {});
      console.log(refs.filter(ref => ref.deref()).length, suspended.length, Object.getPrototypeOf(new PassThrough().iterator()) === prototype);`,
  });
  const exe = `${directory}/main`;
  const built = await run(bunExe(), join(import.meta.dir, "../cli.ts"), `${exe}.mjs`, "-o", exe, "--check");
  expect(built).toMatchObject({ exitCode: 0 });
  expect(await run(exe)).toEqual({ stdout: "0 100 true\n", stderr: "", exitCode: 0 });
});

test.concurrent.skipIf(!hasTier).each(["", "closed"])(
  "an error that nothing catches closes iterators, without %p",
  async without => {
    using directory = tempDir("bun-static-closing", {
      "main.mjs": `
      function* rows() { try { yield process.argv.length; } finally { console.log("generator"); } }
      const cursor = { [Symbol.iterator]: () => ({ next: () => ({}), return: () => (console.log("cursor"), {}) }) };
      function check(row) { if (row) throw new Error("bad row"); }
      for (const row of rows()) for (const _ of cursor) for (const n of [row]) check(n);`,
    });
    const exe = `${directory}/main`;
    const flags = without ? ["--without", without] : [];
    const built = await run(bunExe(), join(import.meta.dir, "../cli.ts"), `${exe}.mjs`, "-o", exe, "--check", ...flags);
    expect(built).toMatchObject({ exitCode: 0 });
    expect(await run(exe)).toEqual({
      stdout: "cursor\ngenerator\n",
      stderr: expect.stringContaining("bad row"),
      exitCode: 1,
    });
  },
);

test.concurrent.skipIf(!hasTier).each([
  ["Bun.file(path).bytes()", "", ""],
  ["readFileSync(path)", "", `import { readFileSync } from "node:fs";`],
  ["readFileSync(path)", "inference", `import { readFileSync } from "node:fs";`],
  ["readFile(path)", "", `import { readFile } from "node:fs/promises";`],
])("hashes %s above 512 MB, without %p", async (read, without, imports) => {
  using directory = tempDir("bun-static-large-file", {
    "main.mjs": `${imports}
      import { createHash } from "node:crypto";
      const path = process.argv[2];
      const bytes = await ${read};
      console.log(bytes.length, createHash("sha1").update(bytes).digest("hex"));`,
    "large": "start",
  });
  const [exe, large] = [`${directory}/main`, `${directory}/large`];
  truncateSync(large, 2 ** 29 + 5);
  const flags = without ? ["--without", without] : [];
  const built = await run(bunExe(), join(import.meta.dir, "../cli.ts"), `${exe}.mjs`, "-o", exe, ...flags);
  if (!without) expect(built.stdout).not.toContain("dynamic");
  expect(await run(exe, large)).toEqual({ ...(await run(bunExe(), `${exe}.mjs`, large)), exitCode: 0 });
});

// With ASAN, the whole heap is smaller than that.
test.concurrent.skipIf(!hasTier || isASAN)("a closed program holds the bytes of a file of up to 4 GB", async () => {
  using directory = tempDir("bun-static-walked-file", {
    "main.mjs": `
      import { readFileSync } from "node:fs";
      const bytes = readFileSync(\`\${process.argv[2]}\`);
      const end = bytes.length;
      let sum = bytes.write("end", end - 3);
      for (const byte of bytes) sum += byte;
      console.log(sum, end + end, bytes.indexOf("end"), bytes.readUInt32BE(end - 4), bytes.subarray(-2).byteOffset);`,
    "large": "",
  });
  const [exe, large] = [`${directory}/main`, `${directory}/large`];
  truncateSync(large, 2 ** 31 + 5);
  const built = await run(bunExe(), join(import.meta.dir, "../cli.ts"), `${exe}.mjs`, "-o", exe);
  expect(built.stdout).not.toContain("dynamic");
  expect(await run(exe, large)).toEqual({ ...(await run(bunExe(), `${exe}.mjs`, large)), exitCode: 0 });
  truncateSync(large, 2 ** 32);
  expect(await run(exe, large)).toMatchObject({ stderr: expect.stringContaining("--without closed"), exitCode: 1 });
});
