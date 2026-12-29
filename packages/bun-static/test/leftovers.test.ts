import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

// An executable that is not at a fixed address keeps nothing from the build.
test.skipIf(!hasTier || isASAN)(
  "BUN_STATIC_LEFTOVERS tells what only dead objects of the build have kept",
  async () => {
    using cwd = tempDir("bun-static-leftovers", {
      "main.mjs": `
      import { existsSync } from "node:fs";
      const store = { state: { mode: 1 } };
      function load() { store.state.rows = Array.from({ length: 200000 }, (_, n) => ({ n, text: "row " + n })); }
      function reset() { store.state = { ...store.state, rows: [] }; }
      async function main(how) {
        await new Promise(setImmediate), load();
        await new Promise(setImmediate);
        if (how !== "keep") reset();
        while (how === "rest" && !existsSync(how)) await new Promise(resolve => setTimeout(resolve, 200));
        console.log(store.state.rows.length);
      }
      main(process.argv[2]);`,
    });
    async function run(cmd: string[], env = {}) {
      await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: { ...bunEnv, ...env } });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
      return stdout;
    }
    const build = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--sealed"];
    for (const flag of ["--record", "--profile"]) {
      await run([...build, "--without", "inference", flag, "profile"]);
      expect(await run(["./main"])).toBe(await run([bunExe(), "main.mjs"]));
    }
    async function weigh(how: string) {
      const rows = +(await run(["./main", how], { BUN_STATIC_LEFTOVERS: how }));
      const lines = (await Bun.file(`${cwd}/${how}`).text()).matchAll(/(\w+): \d+ KB alive, (-?\d+) KB freed/g);
      return [rows, ...lines.map(([, occasion, freed]) => `${occasion} ${+freed > 4096 ? "much" : "little"}`)];
    }
    expect(await Promise.all(["keep", "drop", "rest"].map(weigh))).toEqual([
      [200000, "exit little"],
      [0, "exit much"],
      [0, "rest much", "exit little"],
    ]);
  },
);
