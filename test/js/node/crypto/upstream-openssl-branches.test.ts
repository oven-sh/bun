import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

// Node's tests skip these features on BoringSSL or before OpenSSL 3. Bun implements them, so run the skipped branches.
test.concurrent.each([
  "test-crypto-argon2.js",
  "test-crypto-authenticated.js",
  "test-crypto-default-shake-lengths-oneshot.js",
  "test-crypto-hash.js",
  "test-crypto-negative-zero.js",
  "test-crypto-oneshot-hash-xof.js",
  "test-https-options-boolean-check.js",
  "test-tls-options-boolean-check.js",
  "test-webcrypto-export-import-rsa.js",
  "test-webcrypto-rsa-jwk-sha3-alg.js",
])("%s passes its OpenSSL 3.5 branches", async name => {
  using dir = tempDir("upstream-openssl-branches", {
    "preload.js": `
      process.features.openssl_is_boringssl = false;
      Object.defineProperty(process.versions, "openssl", { value: "3.5.0" });
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--preload", join(String(dir), "preload.js"), join(import.meta.dir, "../test/parallel", name)],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout.split("\n").filter(line => line.includes("# Skipped") && !/ocb|siv|sm4/.test(line))).toEqual([]);
  expect({ stderr: exitCode === 0 ? "" : stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
});
