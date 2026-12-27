// The shortcuts that answer without a request to the engine, or without a lookup.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cmd: string[], variables = {}) {
  const env = { ...bunEnv, ...variables };
  await using proc = Bun.spawn({ cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd, stderr: "pipe", env });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(exitCode, stderr).toBe(0);
  return { stdout, startsEngine: stderr.includes("starting the engine"), requests: stderr.match(/^request/gm)?.length };
}

const PARTS = ["--without", "inference"];
const STARTS_ENGINE = {
  ticks: true,
  reads: true,
  atomics: false,
  caches: false,
  clones: false,
  globals: true,
  texts: false,
  posted: true,
  rows: true,
};
for (const [name, startsEngine] of Object.entries(STARTS_ENGINE))
  test.concurrent.skipIf(!hasTier).each([[[...PARTS, "--check"]], [PARTS], [[]]])(`${name} %j`, async flags => {
    using directory = tempDir("bun-static-in-place", {});
    const [entry, exe] = [join(import.meta.dir, `in-place/${name}.js`), `${directory}/main`];
    // The rows have to be the engine's.
    if (name === "rows") flags = flags.map(flag => flag.replace("inference", "inference,clients"));
    await run([bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags]);
    const { stdout } = await run([bunExe(), entry]);
    expect(await run([exe], { BUN_STATIC_STATS: "1" })).toMatchObject(
      flags.length ? { stdout, startsEngine } : { stdout },
    );
    expect(await run([exe], { BUN_STATIC_STRESS: "97" })).toMatchObject({ stdout });
  });

test.concurrent.skipIf(!hasTier)("the caches of evaluated code pass the inspector", async () => {
  using directory = tempDir("bun-static-in-place", {});
  const [entry, exe] = [join(import.meta.dir, "in-place/caches.js"), `${directory}/main`];
  await run([bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...PARTS], { BUN_STATIC_INSPECT: "1" });
  const { stdout } = await run([bunExe(), entry]);
  for (const seed of "1237") expect(await run([exe], { BUN_STATIC_INSPECT: seed })).toMatchObject({ stdout });
});

test.concurrent.skipIf(!hasTier).each([
  [
    "reads",
    `console.log(vm.runInThisContext("rows => { let sum = 0; for (let n = 0; n < 1000; n++) sum += rows[0] + rows.length; return sum; }")([1]));`,
  ],
  [
    "ticks",
    `vm.runInThisContext("1"); let n = 0; for (; n < 2000; n++) await new Promise(f => process.nextTick(f)); console.log(n);`,
  ],
  [
    "rows that become JSON",
    `const rows = vm.runInThisContext("Array.from({ length: 2000 }, (_, id) => ({ id, name: 'a' }))"); console.log(JSON.parse(JSON.stringify({ rows })).rows.length);`,
  ],
  [
    "the options of responses",
    `const read = vm.runInThisContext("r => r.status / 5"); let sum = 0; for (let n = 0; n < 40; n++) sum += read(new Response("a", { status: 250 })); console.log(sum);`,
  ],
  [
    "the callbacks for an array of the engine",
    `console.log(vm.runInThisContext("Array.from({ length: 2000 }, () => 1)").reduce((sum, n) => sum + n, 0));`,
  ],
  [
    "the calls that read numbers in a Buffer of the engine",
    // Looking up the method takes one each time.
    `const bytes = vm.runInThisContext("Buffer.alloc(125, 16)"); let sum = 0; for (let n = 0; n < 125; n++) sum += bytes.readUInt8(n); console.log(sum);`,
  ],
])("%s take no requests", async (_, code) => {
  using directory = tempDir("bun-static-in-place", { "main.js": `import vm from "node:vm"; ${code}` });
  const [entry, exe] = [`${directory}/main.js`, `${directory}/main`];
  await run([bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, "--without", "inference"]);
  const { stdout, requests } = await run([exe], { BUN_STATIC_STATS: "requests" });
  expect(stdout).toBe("2000\n");
  expect(requests).toBeLessThan(200);
});

test.concurrent.skipIf(!hasTier).each(["inference", "closed"])(
  "a walk over a string makes no properties, without %s",
  async without => {
    const source = `import { readFileSync } from "node:fs";
    const peak = () => +/VmHWM:\\s*(\\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1];
    const [text, before] = ["a\\u2603".repeat(1e6 * process.argv.length), peak()];
    for (const name of ["forEach", "some", "findLastIndex", "reduce", "reduceRight"]) {
      let sum = 0;
      Array.prototype[name].call(text, (a, b) => void (sum += (name[0] === "r" ? b : a).charCodeAt(0)));
      console.log(sum);
    }
    console.log([].map.call(text.slice(0, 17), (c, i, o) => typeof o + o[i] + c).join());
    console.log(!import.meta.path.includes("$bunfs") || peak() - before < 100_000);`;
    using directory = tempDir("bun-static-in-place", { "main.js": source });
    const [entry, exe] = [`${directory}/main.js`, `${directory}/main`];
    await run([bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, "--without", without]);
    expect(await run([exe])).toEqual(await run([bunExe(), entry]));
  },
);
