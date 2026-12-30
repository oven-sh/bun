import { expect } from "bun:test";
import { bunEnv, dockerExe, isDockerEnabled } from "harness";
import { resolve } from "path";

if (isDockerEnabled()) {
  const docker = dockerExe()!;
  const cwd = resolve(import.meta.dir, "..", "..", "..", "..", "..", "dockerhub", "distroless");
  // CI's Bun (ci-image-pins.test.ts), as release.yml passes it. The newest release is published before its signature.
  const buildArg = "BUN_VERSION=bun-v1.4.4";
  const proc = Bun.spawn({
    cmd: [docker, "build", "--progress=plain", "--no-cache", "--rm", "--build-arg", buildArg, "."],
    stdio: ["ignore", "inherit", "inherit"],
    cwd,
    env: bunEnv,
  });
  await proc.exited;
  expect(proc.signalCode).toBeNull();
  expect(proc.exitCode).toBe(0);
}
