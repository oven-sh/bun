import { expect } from "bun:test";
import { randomUUID } from "node:crypto";
import { bunEnv, dockerExe, isDockerEnabled } from "harness";
import { buildImage } from "../../../../docker/build-image";

if (isDockerEnabled()) {
  const docker = dockerExe()!;
  const tag = `bun-docker-build-debian-slim-${randomUUID()}`;

  try {
    expect(await buildImage("debian-slim", "-t", tag)).toEqual({ exitCode: 0, signalCode: null });

    // https://github.com/oven-sh/bun/issues/33135
    const check = Bun.spawn({
      cmd: [docker, "run", "--rm", tag, "sh", "-c", "test -s /etc/ssl/certs/ca-certificates.crt && echo HAS_CA_CERTS"],
      stdio: ["ignore", "pipe", "inherit"],
      env: bunEnv,
    });
    const [stdout, exitCode] = await Promise.all([check.stdout.text(), check.exited]);
    expect(stdout.trim()).toBe("HAS_CA_CERTS");
    expect(exitCode).toBe(0);
  } finally {
    Bun.spawnSync({ cmd: [docker, "rmi", "-f", tag], stdio: ["ignore", "ignore", "ignore"], env: bunEnv });
  }
}
