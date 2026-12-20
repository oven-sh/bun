import { afterAll, expect, it } from "bun:test";
import { bunEnv, bunExe, isCI, withoutAsanQuarantine } from "harness";
import path from "path";
import { spawnServer } from "s3-server";

const cert = path.join(import.meta.dir, "../http/fixtures/cert.pem");
const key = path.join(import.meta.dir, "../http/fixtures/cert.key");
const server = await spawnServer({ bunExe: bunExe(), env: bunEnv, buckets: ["buntest"], tls: { cert, key } });
afterAll(() => server.stop());
const s3Options = server.clientOptions("buntest");

it.each(["s3().stream()", "s3().text()", "s3().writer().write()", "s3().write()", "Bun.write"])(
  "%s should not leak",
  async transfer => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--smol", path.join(import.meta.dir, "s3-leak-fixture.js"), transfer],
      env: {
        ...withoutAsanQuarantine(bunEnv),
        BUN_JSC_gcMaxHeapSize: "503316",
        NODE_EXTRA_CA_CERTS: cert,
        S3_ACCESS_KEY_ID: s3Options.accessKeyId,
        S3_SECRET_ACCESS_KEY: s3Options.secretAccessKey,
        S3_ENDPOINT: s3Options.endpoint,
        S3_BUCKET: s3Options.bucket,
        S3_REGION: s3Options.region,
        S3_SESSION_TOKEN: undefined,
        AWS_SESSION_TOKEN: undefined,
      },
      stderr: "pipe",
      stdout: "pipe",
      stdin: "ignore",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    // Up to 15 without a leak, 100 if each payload stays.
    expect(parseInt(stdout)).toBeLessThan(50);
    expect(exitCode).toBe(0);
  },
  isCI ? undefined : 30_000,
);
