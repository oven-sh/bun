// Small things that the collector does not free by itself, each of which leads to much memory.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function runIn(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout.split("\n");
}

/** Each of the steps makes at least 1 GB of garbage. "setup" has to declare "result". */
async function expectLittleMemory(flag: string, setup: string, steps: string[], megabytes: number) {
  using cwd = tempDir("bun-static-ties", {
    "main.mjs": `import { readFileSync } from "node:fs";
      const text = n => (n + 100000 + ",").repeat(9000), bytes = n => new Uint8Array(63000).fill(n);
      const turn = () => new Promise(done => setImmediate(done));
      let last;
      ${setup}
      async function main(step) {
        for (let n = 0; n < 16000; n++) if (((last = step(n)), n % 20 === 0)) await turn();
        console.log(typeof last, await result());
        console.log(parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10);
      }
      main([${steps.map(step => "n => " + step)}][+process.argv[2]]);`,
  });
  const run = (...cmd: string[]) => runIn(`${cwd}`, ...cmd);
  await run(bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", flag);
  for (const [n, step] of steps.entries()) {
    // A stale word may keep a chain.
    const runs = await Promise.all([1, 2, 3].map(() => run("./main", `${n}`)));
    const [expected] = await run(bunExe(), "main.mjs", `${n}`);
    for (const [result] of runs) expect(result, step).toBe(expected);
    expect(Math.min(...runs.map(([, peak]) => +peak)), step).toBeLessThan(megabytes);
  }
}

describe.concurrent
  .skipIf(!hasTier || isASAN)
  .each(["--without=parts", "--without=closed,layouts,parts", "--without=inference"])("%s", flag => {
  test("a dead symbol does not keep the text that its description is a part of", async () => {
    const setup = `const kept = [], result = () => kept.map(symbol => symbol.description).join();
      const note = (n, symbol) => (n % 1000 || kept.push(symbol), symbol);`;
    const steps = ["note(n, Symbol(text(n).slice(7, 999)))", "({ [note(n, Symbol(text(n).slice(7, 60)))]: n })"];
    await expectLittleMemory(flag, setup, steps, 100);
  }, 600_000);

  test("a dead symbol does not keep much in the other heap", async () => {
    const setup = `const weak = new WeakMap(), kept = [];
      const far = (0, eval)("/* bun:jsc */ ({ weak: new WeakMap(), bytes: n => [new Uint8Array(63000).fill(n)] })" + process.argv[2].slice(1));
      const symbol = (n, made = Symbol()) => (n % 1000 || kept.push(made), made);
      const result = () => kept.map(key => (weak.get(key) ?? far.weak.get(key))[0][9]).join();`;
    await expectLittleMemory(
      flag,
      setup,
      ["far.weak.set(symbol(n), [bytes(n)])", "weak.set(symbol(n), far.bytes(n))"],
      450,
    );
  }, 600_000);

  test("a dead FinalizationRegistry keeps nothing, and others still call back", async () => {
    const setup = `const target = {}, kept = [], heard = new Set();
      class Cache {
        registry = new FinalizationRegistry(held => heard.add(held + this.bytes.length));
        constructor(n) {
          this.bytes = bytes(n);
          this.registry.register(target, "alive", this);
          if (n % 100 === 99 && n > 1000) kept.push(this);
        }
      }
      async function result() {
        const answers = new Set();
        for (const { registry } of kept) {
          const token = {};
          (registry.register({}, "cancelled", token), registry.register({}, "dead"));
          answers.add([kept[0].registry === registry || !kept[0].registry.unregister(token), registry.unregister(token), registry.unregister(token)].join());
        }
        for (let n = 0; n < 5 || (n < 500 && !heard.size); n++) (await new Promise(done => setTimeout(done, 2)), Bun.gc(true));
        return [...answers, ...heard, kept.every(cache => cache.registry.unregister(cache)), typeof target].join(" ");
      }`;
    await expectLittleMemory(flag, setup, ["new Cache(n)"], 200);
  }, 600_000);

  test("neither a WeakRef nor a token keeps an object of the engine", async () => {
    const setup = `const refs = [], kept = [], registry = new FinalizationRegistry(() => {});
      const far = (0, eval)("/* bun:jsc */ ({ kept: [], make(n) { const o = [new Uint8Array(63000).fill(n)]; n % 1000 || this.kept.push(o); return o; } })" + process.argv[2].slice(1));
      const make = (n, o = far.make(n)) => (n % 1000 === 1 && kept.push(o), o);
      const result = () => [far.kept, kept].map((all, k) => Array.from(all, (o, n) => [refs[1000 * n + k]?.deref() === o, registry.unregister(o)])).join();`;
    await expectLittleMemory(
      flag,
      setup,
      ["refs.push(new WeakRef(make(n)))", "(o => registry.register(o, n, o))(make(n))"],
      450,
    );
  }, 600_000);

  test("a WeakRef does not keep an object that the engine has seen", async () => {
    const setup = `const refs = [], kept = [], same = (0, eval)("/* bun:jsc */ x => x" + process.argv[2].slice(1));
      const make = (n, o = [bytes(n), bytes(n)]) => (n % 1000 || kept.push(o), o);
      const result = () => kept.every((o, n) => refs[1000 * n].deref() === o);`;
    await expectLittleMemory(flag, setup, ["refs.push(new WeakRef(same(make(n))))"], 350);
  }, 600_000);

  const MAKE = `const make = (0, eval)("/* bun:jsc */ n => [new Uint8Array(63000).fill(n)]" + process.argv[2].slice(1));`;
  test("looking at all WeakRefs in each turn does not keep the objects of the engine", async () => {
    const setup = `${MAKE} const refs = new Set(), result = () => refs.size < 16000;
      function sweep() {
        for (const ref of refs) ref.deref() || refs.delete(ref);
      }`;
    await expectLittleMemory(flag, setup, ["(n % 100 || sweep(), refs.add(new WeakRef(make(n))))"], 700);
  }, 600_000);

  // In parts, a target that has been seen stays until a timer has run.
  test.skipIf(flag.endsWith("inference"))(
    "a loop of promise jobs does not keep the targets that it has seen",
    async () => {
      const setup = `${MAKE} async function result(sum = 0) {
        for (let n = 0; n < 16000; n++) sum += await new WeakRef(make(n)).deref().length;
        return sum;
      }`;
      await expectLittleMemory(flag, setup, ["n"], 450);
    },
    600_000,
  );

  test("deref() does not keep the loop alive", async () => {
    const setup = `${MAKE} const kept = [], refs = [], result = () => refs.length;
      let rounds = 0;
      process.on("beforeExit", () => (rounds++ || refs.some((ref, n) => ref.deref() !== kept[n])) && process.exit(1));`;
    await expectLittleMemory(flag, setup, ["n < 400 && refs.push(new WeakRef((kept[n] = make(n))))"], 200);
  }, 600_000);

  test("registries without entries do not pile up within a turn", async () => {
    const setup = `async function result(count = 0) {
        WeakRef.prototype.deref = () => void count--;
        for (let n = 0; n < 1e6; n++) {
          const [registry, target] = [new FinalizationRegistry(() => {}), {}];
          registry.register(target, n, target);
          count += await registry.unregister(target);
        }
        return count;
      }`;
    await expectLittleMemory(flag, setup, ["n"], 200);
  }, 600_000);
});
