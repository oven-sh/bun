// What one tier changes, and the other has to notice.
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const [PARTS, OPEN, DISK] = ["--without inference", "--without parts", "--allow-code-from-disk"];

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({
    cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
    stderr: "pipe",
    env: bunEnv,
    cwd,
    timeout: 300_000,
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent.skipIf(!hasTier)("changes", () => {
  test.each([
    ["globals.cjs", `${DISK} ${PARTS}`],
    ["globals.cjs", `${DISK} ${PARTS} --without system`],
    ["globals.cjs", `${DISK} ${OPEN}`],
    ["input.cjs", OPEN],
    ["input.cjs", PARTS],
    ["meta.mjs", PARTS],
    ["modules.cjs", DISK],
    ["wrappers.cjs", `${DISK} ${PARTS}`],
    ["wrappers.cjs", `${DISK} ${PARTS} --without system`],
    ["wrappers.cjs", `${DISK} ${OPEN}`],
    ["reach.cjs", `${DISK} ${PARTS}`],
    ["reach.cjs", `${DISK} ${PARTS} --without system`],
    ["reach.cjs", `${DISK} ${OPEN}`],
    ["scripts.mjs", PARTS],
    ["scripts.mjs", OPEN],
    ["imports.mjs", `${DISK} ${PARTS}`],
    ["members.cjs", `${DISK} ${PARTS}`],
    ["members.cjs", `${DISK} ${OPEN}`],
    ["process.cjs", `${DISK} ${PARTS}`],
    ["process.cjs", `${DISK} ${PARTS} --without system`],
    ["process.cjs", `${DISK} ${OPEN}`],
    ["environment.mjs", OPEN],
    ["environment.mjs", PARTS],
    ["traces.cjs", PARTS],
    ["contexts.mjs", PARTS],
    ["worker-getters.mjs", PARTS],
    ["exports.mjs", DISK],
    ["added.mjs", PARTS],
    ["disposal.mjs", PARTS],
  ])(
    "%s %s",
    async (name, flags) => {
      using cwd = tempDir("bun-static-changes", {
        "run.cjs": "module.exports = code => eval(code);",
        variables: "LOADED=yes",
      });
      const [entry, plugin] = [join(import.meta.dir, "changes", name), `${cwd}/run.cjs`];
      const expected = await run(`${cwd}`, bunExe(), entry, plugin);
      expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
      expect(expected.stdout).not.toBe("");
      for (const more of [["--check"], []]) {
        const build = [bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "main", ...flags.split(" "), ...more];
        expect(await run(`${cwd}`, ...build)).toMatchObject({ exitCode: 0 });
        expect(await run(`${cwd}`, `${cwd}/main`, plugin)).toEqual(expected);
      }
    },
    600_000,
  );
});
