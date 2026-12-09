// Under a limit on threads (`ulimit -u`, a container's pids limit) that is reached, the check says so. It used to wait
// forever for the threads of its pool.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, tempDir } from "harness";
import { run } from "../../aot/harness/run";

// The limit doesn't bind root.
const isRoot = process.getuid?.() === 0;

describe.skipIf(!isLinux || isASAN || isRoot)("where no thread can be started", () => {
  test.concurrent.each([[[]], [["--threads=1"]], [["--threads=8"]]])("bun check %j", async flags => {
    using dir = tempDir("check-without-threads", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [], lib: ["esnext"] } }),
      "a.ts": `import { b } from "./b";\nexport const a: string = b;\n`,
      "b.ts": `export const b = 1;\n`,
    });
    const underLimit = `{ ulimit -u 1 2>/dev/null || ulimit -p 1; } && exec "$0" check --no-pretty "$@"`;
    const { stdout, stderr, exitCode } = await run(["sh", "-c", underLimit, bunExe(), ...flags], String(dir), {
      ...bunEnv,
      NO_COLOR: "1",
    });
    const isRefused = stderr.includes("Failed to start a thread of the thread pool");
    expect(isRefused || stdout.includes("a.ts(2,14): error TS2322")).toBe(true);
    expect({ hasCrashed: stderr.includes("has crashed"), exitCode }).toEqual({ hasCrashed: false, exitCode: 1 });
  });
});
