// Garbage in the static heap must not stand in the way of memory that is taken elsewhere. See static_tier/budget.h.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}
const START = String.raw`import { readFileSync } from "node:fs";
  const megabytes = name => readFileSync("/proc/self/status", "utf8").split(name)[1].match(/\d+/)[0] / 1024;
  // The text is not known until now, and its comment leaves it to the engine.
  const inEngine = text => new Function("/* bun:jsc " + process.pid + " */" + text);
  // The build makes the first list, so that is a root until it is found to be dead.
  const state = { table: Array.from({ length: 5000 }, (_, n) => ({ n })), held: [] };`;
async function outputOf(source: string, flags: string, env = {}) {
  using directory = tempDir("bun-static-budget", { "main.mjs": START + source });
  const exe = `${directory}/main`;
  await run([bunExe(), join(import.meta.dir, "../cli.ts"), exe + ".mjs", "-o", exe, ...flags.split(" ")]);
  return Number(await run([exe], env));
}

const MODES = ["--without=parts", "--without=inference", "--without=inference --sealed"];
describe.concurrent.skipIf(!hasTier || isASAN).each(MODES)("%s", flags => {
  test.each([
    ["a script", 'inEngine("const all = []; while (all.length < 1000) all.push(new Uint8Array(65536).fill(1))")'],
    ["a library", '() => scryptSync("a", "b", 32, { N: 2 ** 16, r: 8, maxmem: 2 ** 30 })'],
  ])(
    "what has been dropped goes while %s takes as much",
    async (_, take) => {
      const source = `import { scryptSync } from "node:crypto";
        const take = ${take};
        function fill() {
          for (let id = 0; id < 50_000; id++) {
            const row = { id, self: null, text: ("n" + id).padEnd(900, "x").toUpperCase() };
            state.held.push((row.self = row));
          }
          setImmediate(drop);
        }
        function drop() {
          if (state.held.some(row => row.self.text.charCodeAt(0) !== 78)) throw new Error("a row has changed");
          state.held = [];
          setImmediate(() => (take(), console.log(megabytes("VmHWM") - megabytes("RssFile"))));
        }
        setImmediate(fill);`;
      expect(await outputOf(source, flags, { BUN_STATIC_MEMORY_MB: "110" })).toBeLessThan(110);
    },
    300_000,
  );

  test("a server frees what it has dropped of the engine's within seconds, with no limit in sight", async () => {
    const source = `const make = inEngine("return { bytes: new Uint8Array(1 << 20).fill(1), get size() { return 1 } }");
      const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("" + state.held.length) });
      const fill = () => { while (state.held.length < 300) state.held.push(make()); };
      await Bun.sleep(1);
      fill();
      await (await fetch(server.url)).text();
      state.held = [];
      const end = performance.now() + 9000;
      while (megabytes("RssAnon") > 100 && performance.now() < end) await Bun.sleep(500);
      console.log(megabytes("RssAnon"));
      process.exit();`;
    expect(await outputOf(source, flags)).toBeLessThan(100);
  }, 300_000);
});
