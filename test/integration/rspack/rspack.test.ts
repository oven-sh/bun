import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, tempDir } from "harness";
import { existsSync } from "node:fs";
import { join } from "node:path";

async function run(cmd: string[], cwd: string) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stdio: ["ignore", "inherit", "inherit"] });
  await proc.exited;
  return { exitCode: proc.exitCode, signalCode: proc.signalCode };
}

// End-to-end guard for the napi ThreadSafeFunction finalizer (#24771). Bun ran it
// without the function's context as the hint, and rspack's native binding then
// crashed with "Segmentation fault at address 0x0" in the middle of a build.
// test/napi/napi.test.ts checks the hint itself, without a package install.
//
// `app/` is what `bun create rsbuild@1 app --template solid-ts` generates. `app/bun.lock`
// pins every version, so the install asks the registry for no packument. An install
// that resolves `latest` fails while one of its packages is being published: the
// registry lists a new version a few minutes before it serves the tarball.
// `--frozen-lockfile` fails the install if the lockfile stops covering package.json,
// where a plain install would resolve again.
//
// Stay on rsbuild 1.x: in 2.x, @rspack/binding-win32-arm64-msvc bundles mimalloc v3,
// and two static mimalloc instances in one process segfault in ntdll during
// ExitProcess on Windows arm64.
test(
  "rsbuild build exits cleanly",
  async () => {
    using dir = tempDir("rspack-integration", join(import.meta.dir, "app"));
    const cwd = String(dir);

    expect(await run([bunExe(), "install", "--frozen-lockfile"], cwd)).toEqual({ exitCode: 0, signalCode: null });

    expect(await run([bunExe(), "--bun", "run", "build"], cwd)).toEqual({ exitCode: 0, signalCode: null });
    expect(existsSync(join(cwd, "dist", "index.html"))).toBe(true);
  },
  // The install downloads 89 tarballs (49 MB) from the npm registry. This is the
  // bound scripts/runner.node.ts gives each test of an integration file. It is
  // repeated here for a direct `bun bd test`, which has the 5 s default.
  150_000 * (isASAN ? 3 : 1),
);
