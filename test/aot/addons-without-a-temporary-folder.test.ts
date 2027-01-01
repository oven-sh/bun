import { expect } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { bunEnv, bunExe, isLinux, tempDir } from "harness";
import { join, resolve } from "path";
import { cCompiler, without } from "./harness/capabilities";
import { built, slot, spawned } from "./harness/commands";
import { afterAll, beforeAll, test } from "./harness/default-timeout";
import { describe } from "./supported";

// An executable writes its addons to the folder for temporary files before it loads them.
describe.skipIf(!!without("C compiler") || !isLinux)("compile/aot/addons-without-a-temporary-folder", () => {
  const folder = String(tempDir("aot-addon-without-tmp", {}));
  const noexec = findFolderMountedNoexec();
  const ways = { plain: [], aot: ["--aot"] };
  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
    if (noexec) rmSync(noexec, { recursive: true, force: true });
  });

  function findFolderMountedNoexec() {
    const mounts = readFileSync("/proc/mounts", "utf8")
      .split("\n")
      .map(line => line.split(" "));
    for (const [, path, type, options] of mounts) {
      if (type !== "tmpfs" || !options.split(",").includes("noexec")) continue;
      try {
        return mkdtempSync(join(path, "bun-noexec-"));
      } catch {}
    }
  }

  beforeAll(async () => {
    writeFileSync(
      join(folder, "main.cjs"),
      `const load = () => require("./addon.node").add(40, 2);
try {
  console.log(load(), load());
} catch (error) {
  console.log(error.code, error.message);
}
const { Worker, isMainThread } = require("node:worker_threads");
if (isMainThread) new Worker(__filename);
`,
    );
    writeFileSync(join(folder, "file"), "");
    const include = "-I" + resolve(import.meta.dir, "../../src/runtime/napi");
    const source = join(import.meta.dir, "addons-named-by-the-platform", "addon.c");
    built(await spawned([cCompiler!, "-shared", "-fPIC", include, source, "-o", "addon.node"], folder, bunEnv));
    for (const [name, flags] of Object.entries(ways)) {
      built(await spawned([bunExe(), "build", "--compile", ...flags, "./main.cjs", "--outfile", name], folder, bunEnv));
    }
  });

  for (const name of Object.keys(ways)) {
    const run = (BUN_TMPDIR: string) => spawned([join(folder, name)], folder, { ...bunEnv, BUN_TMPDIR });

    test(`${name}: an addon is loaded from memory where the folder can't be made`, () =>
      slot(async () => {
        const { stdout, stderr, exitCode } = await run(join(folder, "file", "none"));
        expect({ stdout, stderr, exitCode }).toEqual({ stdout: "42 42\n42 42\n", stderr: "", exitCode: 0 });
      }));

    test.skipIf(!noexec)(`${name}: the error says that the folder is mounted noexec`, () =>
      slot(async () => {
        const { stdout } = await run(noexec!);
        expect(stdout).toContain("ERR_DLOPEN_FAILED");
        expect(stdout).toContain(
          `to ${noexec} before it loads them, and this folder is mounted noexec. Set BUN_TMPDIR or TMPDIR`,
        );
      }),
    );
  }
});
