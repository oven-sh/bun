import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux } from "harness";
import { createECDH, ECDH, getCurves } from "node:crypto";
import { readdirSync, readFileSync, readSync } from "node:fs";
import { open, readFile } from "node:fs/promises";
import { createContext, runInContext } from "node:vm";

// Helper function to generate test key pairs for various curves
function generateTestKeyPairs() {
  const curves = getCurves();
  const keys = {};

  for (const curve of curves) {
    const ecdh = createECDH(curve);
    ecdh.generateKeys();

    keys[curve] = {
      compressed: ecdh.getPublicKey("hex", "compressed"),
      uncompressed: ecdh.getPublicKey("hex", "uncompressed"),
      instance: ecdh,
    };
  }

  return keys;
}

// Test creating an ECDH instance
test("crypto.createECDH - creates ECDH instance", () => {
  // Get a supported curve from the available curves
  const curve = getCurves()[0];
  const ecdh = createECDH(curve);
  expect(ecdh).toBeInstanceOf(ECDH);
});

// Test that unsupported curves throw errors
test("crypto.createECDH - throws for unsupported curves", () => {
  expect(() => createECDH("definitely-not-a-real-curve-name")).toThrow();
});

// Test ECDH key generation for each supported curve
test("ECDH - generateKeys works on all supported curves", () => {
  const curves = getCurves();
  for (const curve of curves) {
    const ecdh = createECDH(curve);
    const keys = ecdh.generateKeys();
    expect(keys).toBeInstanceOf(Buffer);
    expect(keys.length).toBeGreaterThan(0);
  }
});

// Test ECDH shared secret computation (use the first available curve)
test("ECDH - computeSecret generates same secret for both parties", () => {
  const curve = getCurves()[0];
  const alice = createECDH(curve);
  const bob = createECDH(curve);

  // Generate key pairs
  const alicePubKey = alice.generateKeys();
  const bobPubKey = bob.generateKeys();

  // Compute shared secrets
  const aliceSecret = alice.computeSecret(bobPubKey);
  const bobSecret = bob.computeSecret(alicePubKey);

  // Both shared secrets should be the same
  expect(aliceSecret.toString("hex")).toBe(bobSecret.toString("hex"));
});

// Test key formats
test("ECDH - supports different key formats", () => {
  const curve = getCurves()[0];
  const ecdh = createECDH(curve);
  ecdh.generateKeys();

  // Get public key in different formats
  const publicKeyHex = ecdh.getPublicKey("hex");
  const publicKeyBase64 = ecdh.getPublicKey("base64");
  const publicKeyBuffer = ecdh.getPublicKey();

  expect(typeof publicKeyHex).toBe("string");
  expect(typeof publicKeyBase64).toBe("string");
  expect(publicKeyBuffer).toBeInstanceOf(Buffer);
});

// Test key compression formats
test("ECDH - supports compressed and uncompressed formats", () => {
  const curve = getCurves()[0];
  const ecdh = createECDH(curve);
  ecdh.generateKeys();

  // Get public key in different compression formats
  const uncompressedKey = ecdh.getPublicKey("hex", "uncompressed");
  const compressedKey = ecdh.getPublicKey("hex", "compressed");

  expect(typeof uncompressedKey).toBe("string");
  expect(typeof compressedKey).toBe("string");
  // Compressed key should be shorter
  expect(compressedKey.length).toBeLessThan(uncompressedKey.length);
});

// Test exporting and importing private keys
test("ECDH - exports and imports private keys", () => {
  const curve = getCurves()[0];
  const ecdh = createECDH(curve);
  ecdh.generateKeys();

  // Export private key
  const privateKeyHex = ecdh.getPrivateKey("hex");

  // Create new instance
  const ecdh2 = createECDH(curve);

  // Import private key
  ecdh2.setPrivateKey(privateKeyHex, "hex");

  // Both instances should generate the same public key
  expect(ecdh2.getPublicKey("hex")).toBe(ecdh.getPublicKey("hex"));
});

// Test setting public key
test("ECDH - can set public key and compute secret", () => {
  const curve = getCurves()[0];
  const alice = createECDH(curve);
  const bob = createECDH(curve);

  // Generate keys
  alice.generateKeys();
  bob.generateKeys();

  // Get public keys
  const alicePubKey = alice.getPublicKey();
  const bobPubKey = bob.getPublicKey();

  // Create new instances
  const aliceClone = createECDH(curve);
  const bobClone = createECDH(curve);

  // Set private keys
  aliceClone.setPrivateKey(alice.getPrivateKey());
  bobClone.setPrivateKey(bob.getPrivateKey());

  // Compute secrets using original public keys
  const secret1 = aliceClone.computeSecret(bobPubKey);
  const secret2 = bobClone.computeSecret(alicePubKey);

  // Secrets should match
  expect(secret1.toString("hex")).toBe(secret2.toString("hex"));
});

// Test error handling
test("ECDH - throws when computing secret with invalid key", () => {
  const curve = getCurves()[0];
  const ecdh = createECDH(curve);
  ecdh.generateKeys();

  // Invalid public key
  const invalidKey = Buffer.from("invalid key");

  // Should throw error
  expect(() => ecdh.computeSecret(invalidKey)).toThrow();
});

// Test all curves with basic operations
test("ECDH - basic operations work on all supported curves", () => {
  const curves = getCurves();

  for (const curve of curves) {
    const alice = createECDH(curve);
    const bob = createECDH(curve);

    // Generate keys
    alice.generateKeys();
    bob.generateKeys();

    // Compute shared secret
    const aliceSecret = alice.computeSecret(bob.getPublicKey());
    const bobSecret = bob.computeSecret(alice.getPublicKey());

    // Check that secrets match
    expect(aliceSecret.toString("hex")).toBe(bobSecret.toString("hex"));
  }
});

// Tests for ECDH.convertKey functionality
test("ECDH.convertKey - converts between compressed and uncompressed formats", () => {
  const testKeys = generateTestKeyPairs();

  for (const curve of Object.keys(testKeys)) {
    const compressed = testKeys[curve].compressed;
    const uncompressed = testKeys[curve].uncompressed;

    // Test compressed to uncompressed
    const convertedToUncompressed = ECDH.convertKey(compressed, curve, "hex", "hex", "uncompressed");
    expect(convertedToUncompressed).toBe(uncompressed);

    // Test uncompressed to compressed
    const convertedToCompressed = ECDH.convertKey(uncompressed, curve, "hex", "hex", "compressed");
    expect(convertedToCompressed).toBe(compressed);
  }
});

test("ECDH.convertKey - supports different input and output encodings", () => {
  const testKeys = generateTestKeyPairs();

  const compressedHex = testKeys["prime256v1"].compressed;

  // Convert from hex to buffer
  const convertedToBuffer = ECDH.convertKey(compressedHex, "prime256v1", "hex", "buffer" as any, "compressed");
  expect(convertedToBuffer).toBeInstanceOf(Buffer);
  expect(convertedToBuffer.toString("hex")).toBe(compressedHex);

  // Convert from hex to base64
  const convertedToBase64 = ECDH.convertKey(compressedHex, "prime256v1", "hex", "base64", "compressed");
  expect(typeof convertedToBase64).toBe("string");
  expect(Buffer.from(convertedToBase64, "base64").toString("hex")).toBe(compressedHex);
});

test("ECDH.convertKey - throws on invalid input", () => {
  // Invalid key
  expect(() => {
    ECDH.convertKey("0102030405", "prime256v1", "hex", "hex", "compressed");
  }).toThrow("Failed to convert Buffer to EC_POINT");

  // No hex digits are no bytes, and like Node the answer to an empty key is an empty string.
  expect(ECDH.convertKey("invalid-key", "prime256v1", "hex", "hex", "compressed")).toBe("");
  expect(ECDH.convertKey(Buffer.alloc(0), "prime256v1")).toBe("");

  // Invalid curve
  expect(() => {
    ECDH.convertKey(
      "0102030405", // Some hex data
      "not-a-valid-curve",
      "hex",
      "hex",
      "compressed",
    );
  }).toThrow("Invalid EC curve name");

  // Invalid input encoding
  expect(() => {
    // @ts-expect-error
    ECDH.convertKey("0102030405", "prime256v1", "invalid-encoding", "hex", "compressed");
  }).toThrow("Unknown encoding: invalid-encoding");

  // Invalid format
  expect(() => {
    // @ts-expect-error
    ECDH.convertKey("0102030405", "prime256v1", "hex", "hex", "invalid-format");
  }).toThrow("Invalid ECDH format: invalid-format");
});

test.each([
  [["compressed"], '[ "compressed" ]'],
  [{}, "{}"],
  [Symbol.iterator, "Symbol(Symbol.iterator)"],
])("ECDH - generateKeys refuses the format %p", (format, inspected) => {
  expect(() => (createECDH("prime256v1") as any).generateKeys(undefined, format)).toThrow(
    expect.objectContaining({
      name: "TypeError",
      code: "ERR_CRYPTO_ECDH_INVALID_FORMAT",
      message: `Invalid ECDH format: ${inspected}`,
    }),
  );
});

test.each(["getPublicKey", "getPrivateKey"] as const)("ECDH - %s throws without a key", method => {
  expect(() => createECDH("prime256v1")[method]()).toThrow(
    expect.objectContaining({ name: "Error", code: "ERR_CRYPTO_OPERATION_FAILED" }),
  );
});

// Test that computeSecret reports an error instead of returning a buffer when the
// instance has a public key but no private key (ECDH_compute_key fails in that case).
test("ECDH - computeSecret throws when only a public key is set (no private key)", () => {
  const curve = "prime256v1";

  // A legitimate peer with a full key pair
  const alice = createECDH(curve);
  alice.generateKeys();
  const alicePubKey = alice.getPublicKey();

  // bob only sets a public key (a documented API) and never generates/sets a private key,
  // so the underlying key agreement cannot succeed.
  const bob = createECDH(curve);
  (bob as any).setPublicKey(alicePubKey);

  // Must throw a clean error, never hand back a "secret" buffer.
  expect(() => bob.computeSecret(alicePubKey)).toThrow();

  // The legitimate case in the same curve still works and both sides agree.
  const carol = createECDH(curve);
  carol.generateKeys();
  const carolSecret = carol.computeSecret(alicePubKey);
  const aliceSecret = alice.computeSecret(carol.getPublicKey());
  expect(carolSecret).toBeInstanceOf(Buffer);
  expect(carolSecret.length).toBeGreaterThan(0);
  expect(carolSecret.toString("hex")).toBe(aliceSecret.toString("hex"));
});

test.each([
  [
    "the main realm",
    () =>
      class MyECDH extends (ECDH as unknown as new (curve: string) => ECDH) {
        publicKeyHex() {
          return this.getPublicKey("hex");
        }
      },
  ],
  [
    "a node:vm context",
    () =>
      runInContext(
        `(class MyECDH extends ECDH { publicKeyHex() { return this.getPublicKey("hex"); } })`,
        createContext({ ECDH }),
      ),
  ],
])("ECDH - a subclass declared in %s has the subclass prototype and working keys", (_realm, declare) => {
  const MyECDH = declare();

  const alice = new MyECDH("prime256v1");
  expect(Object.getPrototypeOf(alice)).toBe(MyECDH.prototype);
  expect(alice).toBeInstanceOf(ECDH);

  const bob = createECDH("prime256v1");
  alice.generateKeys();
  bob.generateKeys();
  expect(alice.publicKeyHex()).toBe(alice.getPublicKey("hex"));
  expect(alice.computeSecret(bob.getPublicKey())).toEqual(bob.computeSecret(alice.getPublicKey()));
});

// ASAN's quarantine keeps a freed block as it is, and /proc shows it.
test.concurrent.skipIf(!isLinux || !isASAN).each([
  ["getPrivateKey", "", true],
  ["getPrivateKey", ".fill(0)", false],
  ["computeSecret", ".fill(0)", false],
])("ECDH - the result of %s()%s is in the heap: %p", async (method, then, expected) => {
  const ecdh = createECDH("secp521r1");
  ecdh.generateKeys();
  const needle = (method === "getPrivateKey" ? ecdh.getPrivateKey() : ecdh.computeSecret(ecdh.getPublicKey())).subarray(
    -32,
  );
  const script = `
    const ecdh = require("node:crypto").createECDH("secp521r1");
    ecdh.setPrivateKey("${ecdh.getPrivateKey("hex")}", "hex");
    globalThis.result = ecdh.${method}(${method === "computeSecret" ? "ecdh.getPublicKey()" : ""})${then};
    console.log("ready");
    await Bun.stdin.text();
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: { ...bunEnv, Malloc: "1" }, stdin: "pipe" });
  expect((await proc.stdout.getReader().read()).done).toBe(false);
  // Its mappings must not change while they are read.
  proc.kill("SIGSTOP");
  using _ = { [Symbol.dispose]: () => proc.kill("SIGKILL") };
  const tasks = `/proc/${proc.pid}/task`;
  // A thread whose file is gone has exited.
  const isRunning = (id: string) =>
    readFile(`${tasks}/${id}/stat`, "utf8").then(
      it => !it.includes(") T "),
      () => false,
    );
  const deadline = performance.now() + 4000;
  while ((await Promise.all(readdirSync(tasks).map(isRunning))).includes(true)) {
    if (performance.now() > deadline) throw new Error("the child did not stop");
  }

  await using memory = await open(`/proc/${proc.pid}/mem`);
  let isFound = false;
  for (const [, from, to] of readFileSync(`/proc/${proc.pid}/maps`, "utf8").matchAll(
    /^(\w+)-(\w+) rw-p 0+ 00:00 0 *$/gm,
  )) {
    const [start, end] = [parseInt(from, 16), parseInt(to, 16)];
    // What is longer is shadow memory, or only reserved.
    if (end - start > 8 << 20) continue;
    const bytes = Buffer.alloc(end - start);
    readSync(memory.fd, bytes, 0, bytes.length, start);
    isFound ||= bytes.includes(needle);
  }
  expect(isFound).toBe(expected);
});
