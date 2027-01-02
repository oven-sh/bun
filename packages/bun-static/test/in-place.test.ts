// The shortcuts that answer without a request to the engine, or without a lookup.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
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
  hashes: true,
  ticks: true,
  reads: true,
  atomics: false,
  caches: false,
  clones: false,
  graphs: true,
  globals: true,
  texts: false,
  posted: true,
  rows: true,
  ranges: false,
};
for (const [name, startsEngine] of Object.entries(STARTS_ENGINE))
  test.concurrent.skipIf(!hasTier).each([[[...PARTS, "--check"]], [PARTS], [[]]])(`${name} %j`, async flags => {
    using directory = tempDir("bun-static-in-place", {});
    const [entry, exe] = [join(import.meta.dir, `in-place/${name}.js`), `${directory}/main`];
    await run([bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags]);
    const { stdout } = await run([bunExe(), entry]);
    expect(await run([exe], { BUN_STATIC_STATS: "1" })).toMatchObject(
      flags.length ? { stdout, startsEngine } : { stdout },
    );
    expect(await run([exe], { BUN_STATIC_STRESS: "97" })).toMatchObject({ stdout });
  });

test.concurrent.skipIf(!hasTier).each([
  [
    "a hash",
    // The function itself has it on the fast path and on the slow one.
    2,
    `function mix(a, b) {
      const x = Math.imul(a ^ (a >>> 15), 0x2c1b3c6d) ^ Math.imul(b + 1, 1000000009);
      return Math.imul(x ^ (x >>> 13), 0x45d9f3b) >>> 2;
    }
    globalThis.f = list => {
      let hash = 0;
      for (const x of list) hash = mix(hash, x ^ 7);
      return hash;
    };
    globalThis.g = x => mix(x, 1) + mix(x, 2);`,
  ],
  [
    "the callback for a range",
    1,
    `globalThis.f = list => {
      for (const x of list) globalThis.kept = Array.from({ length: x & 7 }, (_, n) => n ^ 1000000009);
    };`,
  ],
])("%s is copied into its loop", async (_, withoutCopy, code) => {
  using directory = tempDir("bun-static-in-place", { "main.js": `${code} f([process.argv.length]);` });
  const [entry, exe, kept] = ["main.js", "main", "kept"].map(name => `${directory}/${name}`);
  await run([bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...PARTS, "--keep", kept]);
  const parts = readdirSync(kept).filter(name => /^part.*\.ir$/.test(name));
  const text = parts.map(name => readFileSync(join(kept, name), "utf8")).join();
  expect(text.match(/\b1000000009\b/g)!.length).toBeGreaterThan(withoutCopy);
});

test.concurrent.skipIf(!hasTier).each(["hashes", "ranges"])("%s pass the audit", async name => {
  using directory = tempDir("bun-static-in-place", {});
  const [entry, exe] = [join(import.meta.dir, `in-place/${name}.js`), `${directory}/main`];
  const flags = ["--without", "inference,system"];
  await run([bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags], { BUN_STATIC_AUDIT: "1" });
});

test.concurrent.skipIf(!hasTier)("clones pass the inspector, also in the upper heap", async () => {
  using directory = tempDir("bun-static-in-place", {});
  const [entry, exe] = [join(import.meta.dir, "in-place/graphs.js"), `${directory}/main`];
  await run([bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...PARTS, "--check"]);
  const { stdout } = await run([bunExe(), entry]);
  for (const variables of [{}, { BUN_STATIC_UPPER_HEAP: "always" }, { BUN_STATIC_PRESSURE: "1" }])
    expect(await run([exe], { BUN_STATIC_INSPECT: "1", ...variables })).toMatchObject({ stdout });
});

test.concurrent.skipIf(!hasTier)("what is cloned may inherit from a packed object", async () => {
  using directory = tempDir("bun-static-in-place", {
    "main.js": `function point(x, y) {
        "use struct Point { x: int, y: int }";
        return { x, y };
      }
      for (let x = 4 * process.argv.length; x < 2 ** 30; x *= 8) {
        const heir = Object.assign(Object.create(point(x, 1)), { own: point(x, 2) });
        console.log(structuredClone([heir, Object.create(heir)]));
      }`,
  });
  const [entry, exe] = ["main.js", "main"].map(name => `${directory}/${name}`);
  await run([bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, "--sealed"]);
  expect((await run([exe])).stdout).toBe((await run([bunExe(), entry])).stdout);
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
