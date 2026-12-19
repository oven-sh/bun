import { expect } from "bun:test";
import { bunEnv, dockerExe, isDockerEnabled } from "harness";
import { resolve } from "path";

if (isDockerEnabled()) {
  const docker = dockerExe()!;
  const cwd = resolve(import.meta.dir, "..", "..", "..", "..", "..", "dockerhub", "distroless");
  // The Bun of CI's images (ci-image-pins.test.ts). The newest release is published minutes before its signature.
  const buildArg = "BUN_VERSION=1.4.4";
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
