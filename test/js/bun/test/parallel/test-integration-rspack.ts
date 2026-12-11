import { expect } from "bun:test";
import { bunEnv, bunExe, tmpdirSync } from "harness";
import { join } from "path";

const cwd = tmpdirSync();
console.log([0, cwd]);

// The registry as it was at one moment. A family of packages is published over minutes, the dependents first, so
// both the newest versions and those of a fixed age are at times incomplete.
const age = Math.floor((Date.now() - Date.parse("2026-11-25T03:30:00Z")) / 1000);
await Bun.write(join(cwd, ".bunfig.toml"), `[install]\nminimumReleaseAge = ${age}\n`);
const env = { ...bunEnv, XDG_CONFIG_HOME: cwd };

let proc = Bun.spawn({
  // Pinned: rsbuild 2.0.x bundles mimalloc v3 inside @rspack/binding-win32-arm64-msvc.
  // Two static mimalloc instances in one process deterministically segfault in ntdll
  // during ExitProcess on Windows arm64 (FLS / process-detach cleanup). Tracked
  // separately; this test exists to guard the napi TSFN finalizer, not rsbuild HEAD.
  cmd: [bunExe(), "create", "rsbuild@1", "app", "--template", "solid-ts"],
  stdio: ["ignore", "inherit", "inherit"],
  cwd,
  env,
});
await proc.exited;
console.log([1]);
expect(proc.signalCode).toBeNull();
expect(proc.exitCode).toBe(0);

proc = Bun.spawn({
  cmd: [bunExe(), "install"],
  stdio: ["ignore", "inherit", "inherit"],
  cwd: join(cwd, "app"),
  env,
});
await proc.exited;
console.log([2]);
expect(proc.signalCode).toBeNull();
expect(proc.exitCode).toBe(0);

proc = Bun.spawn({
  cmd: [bunExe(), "--bun", "run", "build"],
  stdio: ["ignore", "inherit", "inherit"],
  cwd: join(cwd, "app"),
  env,
});
await proc.exited;
console.log([3]);
expect(proc.signalCode).toBeNull();
expect(proc.exitCode).toBe(0);
