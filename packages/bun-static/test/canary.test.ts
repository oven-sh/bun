import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const description = `${Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout}`;
// It takes a Bun that is compiled with a stack protector and has the tier. CI builds none.
const canRun = description.includes("HAS_CANARIES") && !isASAN && Bun.which("cc");

describe.concurrent.skipIf(!canRun)("the stack protector's canary", () => {
  test.each(["--without=parts", "--without=closed,parts", "--without=inference", "--without=inference --sealed"])(
    "keeps nothing unless all of it is an address, %s",
    async flags => {
      using cwd = tempDir("bun-static-canary", {});
      async function run(...cmd: string[]) {
        await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, env: bunEnv, stderr: "pipe" });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
        return stdout.split("\n");
      }
      const own = (name: string) => join(import.meta.dir, name);
      await run("cc", "-shared", "-fPIC", own("stale/canary.c"), "-o", "canary.so", "-ldl");
      await run(bunExe(), own("../cli.ts"), own("stale/canary.mjs"), "-o", "main", ...flags.split(" "));
      async function leaks(canary: bigint) {
        // In any one run, another number may look like the address.
        for (let tries = 0; tries < 3; tries++) {
          const [, first, peak] = await run("env", "LD_PRELOAD=./canary.so", `CANARY=${canary}`, "./main", "10000000");
          expect(first).toBe("9999000");
          if (+peak < 100) return false;
        }
        return true;
      }
      const heap = BigInt(/constant HEAP (\d+)/.exec(description)![1]);
      // This also finds a place that the nodes pass.
      let offset = 1n << 17n;
      while (!(await leaks(heap + offset))) expect((offset *= 2n)).toBeLessThan(1n << 26n);
      const [node, other] = [heap + offset, 0x12345600n];
      expect([await leaks((other << 32n) | node), await leaks((node << 32n) | other)]).toEqual([false, false]);
    },
    600_000,
  );
});
