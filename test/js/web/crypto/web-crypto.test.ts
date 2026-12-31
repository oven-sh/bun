import { spawnSync } from "bun";
import { describe, expect, it } from "bun:test";
import {
  bunEnv,
  bunExe,
  expectRssDeltaBelow,
  isASAN,
  isDebug,
  isWindows,
  nodeExeAtLeast,
  tempDir,
  withoutAsanQuarantine,
} from "harness";
import {
  createCipheriv,
  createDiffieHellman,
  createECDH,
  createHash,
  createPrivateKey,
  createPublicKey,
  createSecretKey,
  generateKeyPairSync,
  hkdfSync,
  KeyObject,
  verify,
  type webcrypto,
} from "node:crypto";
import { join } from "node:path";

type AlgorithmIdentifier = webcrypto.AlgorithmIdentifier;
type HmacImportParams = webcrypto.HmacImportParams;
type JsonWebKey = webcrypto.JsonWebKey;
type KeyUsage = webcrypto.KeyUsage;

// This is consistent with what Node.js does, probably for polyfills to continue to work.
it("crypto.subtle setter should not throw", () => {
  const subtle = globalThis.crypto.subtle;
  // @ts-expect-error
  expect(() => (globalThis.crypto.subtle = 123)).not.toThrow();
  expect(globalThis.crypto.subtle).toBe(subtle);
});

it("getRandomValues and randomUUID have the lengths of the IDL", () => {
  expect(crypto.getRandomValues.length).toBe(1);
  expect(crypto.randomUUID.length).toBe(0);
});

describe("Web Crypto", () => {
  // https://github.com/oven-sh/bun/issues/3795
  it("keeps event loop alive", () => {
    const { stdout, exitCode } = spawnSync({
      cmd: [bunExe(), import.meta.resolveSync("./keeps-alive-fixture.js")],
      env: bunEnv,
    });

    const lines = stdout.toString().trim().split("\n").sort();
    const results = [
      "2ef7bde608ce5404e97d5f042f95f89f1c232871",
      "6b3e626d70787e3dc3f0bca509a7e1e5f6802643fde54a18d4353aa9b24ccb2fb874bbc8a70ff587df2bd6ed41471f82",
      "7dc2af5ef620a4b1c8871371526b664512b82193",
      "7f83b1657ff1fc53b92dc18148a1d65dfc2d4b1fa3d677284addd200126d9069",
      "861844d6704e8573fec34d967e20bcfef3d424cf48be04e6dc08f2bd58c729743371015ead891cc3cf1c9d34b49264b510751b1ff9e537937bc46b5d6ff4ecc8",
      "bf6873609ce720ec489bb2f5ae116716058c06cda7dc9a7e1dadee90da98e71aee22519505af61adbecd5b94bbefa855c2ede623e8b383bb179b150e25861441",
      "bfd76c0ebbd006fee583410547c1887b0292be76d582d96c242d2a792723e3fd6fd061f9d5cfd13b8f961358e6adba4a",
      "e1061f7858d68c3818ec9967ea1f7bf8e3c65f5603af95004bdfcb64b9ea4148",
    ];

    expect(exitCode).toBe(0);
    expect(lines).toStrictEqual(results);
  });

  it("has globals", () => {
    expect(crypto.subtle !== undefined).toBe(true);
    expect(CryptoKey.name).toBe("CryptoKey");
    expect(SubtleCrypto.name).toBe("SubtleCrypto");
  });
  it("should encrypt and decrypt", async () => {
    const key = await crypto.subtle.generateKey(
      {
        name: "AES-GCM",
        length: 256,
      },
      true,
      ["encrypt", "decrypt"],
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new TextEncoder().encode("Hello World!");
    const encrypted = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv,
      },
      key,
      data,
    );
    const decrypted = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv,
      },
      key,
      encrypted,
    );
    expect(new TextDecoder().decode(decrypted)).toBe("Hello World!");
  });

  it("should verify and sign", async () => {
    async function importKey(secret: string) {
      return await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign", "verify"],
      );
    }

    async function signResponse(message: string, secret: string) {
      const key = await importKey(secret);
      const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));

      // Convert ArrayBuffer to Base64
      return btoa(String.fromCharCode(...new Uint8Array(signature)));
    }

    async function verifySignature(message: string, signature: string, secret: string) {
      const key = await importKey(secret);

      // Convert Base64 to Uint8Array
      const sigBuf = Uint8Array.from(atob(signature), c => c.charCodeAt(0));

      return await crypto.subtle.verify("HMAC", key, sigBuf, new TextEncoder().encode(message));
    }

    const msg = `hello world`;
    const SECRET = "secret";
    const signature = await signResponse(msg, SECRET);

    const isSigValid = await verifySignature(msg, signature, SECRET);
    expect(isSigValid).toBe(true);
  });

  describe("unwrapKey JWK error handling", () => {
    // Setup: AES-GCM key that can encrypt arbitrary bytes and also unwrap keys.
    // We encrypt payloads that decrypt to invalid JWK data so the JWK parse path
    // inside SubtleCrypto::unwrapKey fails.
    async function setup(payload: Uint8Array<ArrayBuffer>) {
      const keyData = new Uint8Array(32).fill(1);
      const iv = new Uint8Array(12).fill(2);
      const key = await crypto.subtle.importKey("raw", keyData, { name: "AES-GCM" }, false, [
        "encrypt",
        "decrypt",
        "wrapKey",
        "unwrapKey",
      ]);
      const wrapped = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, payload);
      return { key, iv, wrapped };
    }

    it("rejects when wrapped bytes are not valid JSON", async () => {
      const { key, iv, wrapped } = await setup(new TextEncoder().encode("not json {{{"));
      const err = await crypto.subtle
        .unwrapKey("jwk", wrapped, key, { name: "AES-GCM", iv }, { name: "AES-GCM" }, true, ["encrypt", "decrypt"])
        .then(
          () => null,
          e => e,
        );
      expect(err).toBeInstanceOf(DOMException);
      expect(err.name).toBe("DataError");
    });

    // With kty optional, a foreign object converts into an (empty-ish) JWK and
    // rejects from the import algorithm itself.
    it("rejects when wrapped bytes are valid JSON but not a valid JWK", async () => {
      const { key, iv, wrapped } = await setup(new TextEncoder().encode(JSON.stringify({ foo: "bar" })));
      const err = await crypto.subtle
        .unwrapKey("jwk", wrapped, key, { name: "AES-GCM", iv }, { name: "AES-GCM" }, true, ["encrypt", "decrypt"])
        .then(
          () => null,
          e => e,
        );
      expect(err).toBeInstanceOf(DOMException);
      expect(err.name).toBe("DataError");
    });

    // Previously this promise never settled: the error thrown during
    // JsonWebKey dictionary conversion (here a key_ops that is not a sequence)
    // escaped as an uncaught exception and the DeferredPromise was left in
    // m_pendingPromises forever. kty is optional now, and a key_ops entry that
    // is not known is skipped, so this is what still reaches the
    // conversion-exception branch.
    it("settles when JsonWebKey dictionary conversion itself throws", async () => {
      const { key, iv, wrapped } = await setup(new TextEncoder().encode(JSON.stringify({ key_ops: 5 })));
      const err = await crypto.subtle
        .unwrapKey("jwk", wrapped, key, { name: "AES-GCM", iv }, { name: "AES-GCM" }, true, ["encrypt", "decrypt"])
        .then(
          () => null,
          e => e,
        );
      expect(err).toBeInstanceOf(TypeError);
      expect(err.message).toBe("Value is not a sequence");
    });

    it("does not leak DeferredPromise in m_pendingPromises on JWK parse errors", async () => {
      // Each leaked entry in m_pendingPromises holds a Ref<DeferredPromise>. On
      // the dictionary-conversion error path the promise was never rejected, so
      // DeferredPromise never removed itself from JSDOMGlobalObject's
      // guardedObjects set and the JSPromise stayed alive. Count live Promise
      // cells in the JSC heap to detect the leak.
      const fixture = /* js */ `
        const { heapStats } = require("bun:jsc");
        const keyData = new Uint8Array(32).fill(1);
        const iv = new Uint8Array(12).fill(2);
        const key = await crypto.subtle.importKey("raw", keyData, { name: "AES-GCM" }, false, [
          "encrypt", "decrypt", "wrapKey", "unwrapKey",
        ]);
        // A key_ops that is not a sequence throws during dictionary
        // conversion, which is the leaky branch this fixture guards (a
        // merely-unusable JWK now converts fine and rejects downstream).
        const wrapped = await crypto.subtle.encrypt(
          { name: "AES-GCM", iv },
          key,
          new TextEncoder().encode(JSON.stringify({ key_ops: 5 })),
        );
        async function once() {
          await crypto.subtle
            .unwrapKey("jwk", wrapped, key, { name: "AES-GCM", iv }, { name: "AES-GCM" }, true, ["encrypt", "decrypt"])
            .catch(() => {});
        }
        const batch = () => Promise.all(Array.from({ length: 50 }, once));
        for (let i = 0; i < 4; i++) await batch();
        Bun.gc(true);
        await Bun.sleep(1);
        Bun.gc(true);
        const before = heapStats().objectTypeCounts.Promise ?? 0;
        for (let i = 0; i < 40; i++) await batch();
        Bun.gc(true);
        await Bun.sleep(1);
        Bun.gc(true);
        await Bun.sleep(1);
        Bun.gc(true);
        const after = heapStats().objectTypeCounts.Promise ?? 0;
        console.log(JSON.stringify({ before, after, growth: after - before }));
        process.exit(0);
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "--smol", "-e", fixture],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      const { before, after, growth } = JSON.parse(stdout.trim());
      // 2000 failing calls; previously each leaked ~3 Promise cells that were
      // kept alive via guardedObjects, so growth was in the thousands.
      expect(growth).toBeLessThan(200);
      expect(exitCode).toBe(0);
      void before;
      void after;
    }, 60_000);
  });
});

describe("oversized inputs", () => {
  // Every SubtleCrypto entry point copies its BufferSource argument into a
  // WTF::Vector<uint8_t>, whose capacity is capped below the maximum legal
  // ArrayBuffer size. Inputs above the cap must reject the promise instead of
  // aborting the process. Run in a subprocess so the ~2GiB allocation does not
  // bloat the test runner; the buffer is never written so RSS stays small.
  it("rejects >2 GiB inputs instead of aborting", async () => {
    const script = `
      let big;
      try {
        big = new Uint8Array(2 ** 31);
      } catch {
        console.log("SKIP");
        process.exit(0);
      }

      const aesKey = await crypto.subtle.importKey("raw", new Uint8Array(32).fill(1), { name: "AES-GCM" }, false, [
        "encrypt",
        "decrypt",
        "unwrapKey",
      ]);
      const hmacKey = await crypto.subtle.importKey(
        "raw",
        new Uint8Array(32).fill(2),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign", "verify"],
      );
      const cbcKey = await crypto.subtle.importKey("raw", new Uint8Array(32).fill(5), { name: "AES-CBC" }, false, [
        "encrypt",
      ]);
      const hkdfKey = await crypto.subtle.importKey("raw", new Uint8Array(32).fill(6), "HKDF", false, ["deriveBits"]);
      const iv = new Uint8Array(12).fill(3);

      const results = {};
      const record = (label, promise) =>
        promise.then(
          () => (results[label] = "resolved"),
          e => (results[label] = e.name),
        );

      await record("digest", crypto.subtle.digest("SHA-256", big));
      await record("encrypt", crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, big));
      await record("decrypt", crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, big));
      await record("sign", crypto.subtle.sign("HMAC", hmacKey, big));
      await record("verify data", crypto.subtle.verify("HMAC", hmacKey, new Uint8Array(32), big));
      await record("verify signature", crypto.subtle.verify("HMAC", hmacKey, big, new Uint8Array(32)));
      await record("importKey", crypto.subtle.importKey("raw", big, { name: "AES-GCM" }, false, ["encrypt"]));
      await record(
        "unwrapKey",
        crypto.subtle.unwrapKey("raw", big, aesKey, { name: "AES-GCM", iv }, { name: "AES-GCM" }, false, ["encrypt"]),
      );

      // BufferSource members of the algorithm dictionaries are copied into
      // Vectors by the parameter classes' lazy accessors, not by the entry
      // points, so they need their own guard.
      await record(
        "encrypt additionalData",
        crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: big }, aesKey, new Uint8Array(16)),
      );
      await record("encrypt iv", crypto.subtle.encrypt({ name: "AES-CBC", iv: big }, cbcKey, new Uint8Array(16)));
      await record(
        "deriveBits salt",
        crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: big, info: new Uint8Array(0) }, hkdfKey, 256),
      );
      // publicExponent is a WebIDL BigInteger (Uint8Array), not a BufferSource.
      await record(
        "generateKey publicExponent",
        crypto.subtle.generateKey({ name: "RSA-OAEP", modulusLength: 2048, publicExponent: big, hash: "SHA-256" }, true, [
          "encrypt",
          "decrypt",
        ]),
      );

      // Normal-sized inputs must keep working in the same process.
      await crypto.subtle.digest("SHA-256", new Uint8Array(16));
      const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, new Uint8Array(16).fill(4));
      const roundTrip = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, ciphertext));
      results["small round-trip"] = roundTrip.every(b => b === 4) ? "ok" : "mismatch";

      console.log(JSON.stringify(results));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    if (stdout.trim() !== "SKIP") {
      expect(JSON.parse(stdout)).toEqual({
        "digest": "OperationError",
        "encrypt": "OperationError",
        "decrypt": "OperationError",
        "sign": "OperationError",
        "verify data": "OperationError",
        "verify signature": "OperationError",
        "importKey": "OperationError",
        "unwrapKey": "OperationError",
        "encrypt additionalData": "OperationError",
        "encrypt iv": "OperationError",
        "deriveBits salt": "OperationError",
        "generateKey publicExponent": "OperationError",
        "small round-trip": "ok",
      });
    }
    expect(exitCode).toBe(0);
  });
});

describe.each([
  { runtime: "bun", exe: bunExe() },
  // 24.20 checks the length of `info` before it reads the second algorithm.
  { runtime: "node", exe: nodeExeAtLeast("26.12.0") },
])("$runtime", ({ runtime, exe }) => {
  it.concurrent.skipIf(!exe)("deriveKey and unwrapKey while other script runs", async () => {
    await using proc = Bun.spawn({
      cmd: [exe!, join(import.meta.dir, "copied-members-fixture.mjs")],
      env: { ...bunEnv, NODE_NO_WARNINGS: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });

    const both = (result: string) => ({ overwritten: result, detached: result });
    const secret = both("05050505050505050505050505050505");
    const tooLong = both("OperationError: algorithm.info must be at most 1024 bytes");
    const unknown = both("NotSupportedError: Unrecognized algorithm name, no script");
    expect(JSON.parse(stdout)).toEqual({
      "deriveKey PBKDF2 salt[8]": both("60b95f36d8861995c5e6225b3dcc288a"),
      "deriveKey PBKDF2 salt[8] from hash": "9b378574a42e2e9ec727c9284175e8e7",
      "deriveKey HKDF salt[8]": both("94cfb5987142541ea82f125c15194d11"),
      "deriveKey HKDF salt[8] from hash": "53afcdb7b3f2a08f267483ef910bec5c",
      "deriveKey HKDF info[8]": both("94cfb5987142541ea82f125c15194d11"),
      "deriveKey HKDF info[1024]": both("4ca29f5db08139061a1028734ba2ebbc"),
      "deriveKey HKDF info[1025]": tooLong,
      "deriveKey HKDF info[2048]": tooLong,
      "unwrapKey AES-GCM iv[12]": secret,
      "unwrapKey AES-GCM additionalData[4]": secret,
      "unwrapKey ChaCha20-Poly1305 iv[12]": secret,
      "unwrapKey ChaCha20-Poly1305 additionalData[4]": secret,
      "unwrapKey AES-CBC iv[16]": secret,
      "unwrapKey AES-CFB-8 iv[16]": runtime === "bun" ? secret : unknown,
      "unwrapKey AES-CTR counter[16]": secret,
      "unwrapKey RSA-OAEP label[4]": secret,
    });
  });
});

describe("oversized outputs", () => {
  // The output can be larger than the input because of a tag, padding, 8 bytes for AES-KW, or base64 for a JWK.
  // The synthetic limit lowers the cap to 1 MiB.
  it.concurrent("rejects an output over the buffer limit and accepts one at the limit", async () => {
    const script = `
      import { setSyntheticAllocationLimitForTesting } from "bun:internal-for-testing";
      const limit = 1024 * 1024;
      setSyntheticAllocationLimitForTesting(limit);
      const { subtle } = crypto;

      const gcmKey = await subtle.importKey("raw", new Uint8Array(32).fill(1), "AES-GCM", false, ["encrypt", "decrypt"]);
      const cbcKey = await subtle.importKey("raw", new Uint8Array(32).fill(2), "AES-CBC", false, ["encrypt"]);
      const chachaKey = await subtle.importKey("raw-secret", new Uint8Array(32).fill(3), "ChaCha20-Poly1305", false, ["encrypt"]);
      const kek = await subtle.importKey("raw", new Uint8Array(32).fill(4), "AES-KW", false, ["wrapKey"]);
      const ctrKey = await subtle.importKey("raw", new Uint8Array(32).fill(5), "AES-CTR", false, ["encrypt"]);
      const cfbKey = await subtle.importKey("raw", new Uint8Array(32).fill(6), "AES-CFB-8", false, ["encrypt"]);
      const iv12 = new Uint8Array(12);
      const iv16 = new Uint8Array(16);

      const results = {};
      const record = async (label, promise) => {
        try {
          results[label] = (await promise).byteLength;
        } catch (e) {
          results[label] = e.name;
        }
      };
      const hmac = size => subtle.importKey("raw", new Uint8Array(size), { name: "HMAC", hash: "SHA-256" }, true, ["sign"]);
      const wrap = async (format, size) => subtle.wrapKey(format, await hmac(size), kek, "AES-KW");
      const exportJwk = async size => {
        try {
          results["HMAC jwk export " + (size * 4 > limit * 3 ? "over" : "at") + " limit"] = (await subtle.exportKey("jwk", await hmac(size))).k.length;
        } catch (e) {
          results["HMAC jwk export over limit"] = e.name;
        }
      };

      await record("AES-GCM at limit", subtle.encrypt({ name: "AES-GCM", iv: iv12 }, gcmKey, new Uint8Array(limit - 16)));
      await record("AES-GCM over limit", subtle.encrypt({ name: "AES-GCM", iv: iv12 }, gcmKey, new Uint8Array(limit - 15)));
      await record("ChaCha20-Poly1305 at limit", subtle.encrypt({ name: "ChaCha20-Poly1305", iv: iv12 }, chachaKey, new Uint8Array(limit - 16)));
      await record("ChaCha20-Poly1305 over limit", subtle.encrypt({ name: "ChaCha20-Poly1305", iv: iv12 }, chachaKey, new Uint8Array(limit - 15)));
      await record("AES-CBC at limit", subtle.encrypt({ name: "AES-CBC", iv: iv16 }, cbcKey, new Uint8Array(limit - 1)));
      await record("AES-CBC over limit", subtle.encrypt({ name: "AES-CBC", iv: iv16 }, cbcKey, new Uint8Array(limit)));
      await record("AES-CTR at limit", subtle.encrypt({ name: "AES-CTR", counter: iv16, length: 64 }, ctrKey, new Uint8Array(limit)));
      await record("AES-CTR over limit", subtle.encrypt({ name: "AES-CTR", counter: iv16, length: 64 }, ctrKey, new Uint8Array(limit + 1)));
      await record("AES-CFB-8 at limit", subtle.encrypt({ name: "AES-CFB-8", iv: iv16 }, cfbKey, new Uint8Array(limit)));
      await record("AES-CFB-8 over limit", subtle.encrypt({ name: "AES-CFB-8", iv: iv16 }, cfbKey, new Uint8Array(limit + 1)));
      await record("AES-KW at limit", wrap("raw", limit - 8));
      await record("AES-KW over limit", wrap("raw", limit));
      // base64url encodes 3 bytes as 4 characters, so a 768 KiB key encodes to exactly 1 MiB.
      await exportJwk((limit / 4) * 3);
      await exportJwk((limit / 4) * 3 + 3);
      await record("AES-KW jwk over limit", wrap("jwk", (limit / 4) * 3));

      // The process is still usable after a rejection.
      const small = await subtle.encrypt({ name: "AES-GCM", iv: iv12 }, gcmKey, new Uint8Array(16).fill(5));
      const roundTrip = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: iv12 }, gcmKey, small));
      results["small round-trip"] = roundTrip.every(b => b === 5) ? "ok" : "mismatch";

      console.log(JSON.stringify(results));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      "AES-GCM at limit": 1024 * 1024,
      "AES-GCM over limit": "OperationError",
      "ChaCha20-Poly1305 at limit": 1024 * 1024,
      "ChaCha20-Poly1305 over limit": "OperationError",
      "AES-CBC at limit": 1024 * 1024,
      "AES-CBC over limit": "OperationError",
      "AES-CTR at limit": 1024 * 1024,
      "AES-CTR over limit": "OperationError",
      "AES-CFB-8 at limit": 1024 * 1024,
      "AES-CFB-8 over limit": "OperationError",
      "AES-KW at limit": 1024 * 1024,
      "AES-KW over limit": "OperationError",
      "HMAC jwk export at limit": 1024 * 1024,
      "HMAC jwk export over limit": "OperationError",
      "AES-KW jwk over limit": "OperationError",
      "small round-trip": "ok",
    });
    expect(exitCode).toBe(0);
  });
});

describe("RSA-PSS saltLength", () => {
  // saltLength is an unsigned long, but the OpenSSL setter takes an int whose
  // negative values select a salt length: -1 is the digest length and -2 means
  // "whatever fits" on sign and "accept any salt length" on verify. 2**32 - 1
  // and 2**32 - 2 used to turn into exactly those two values.
  it("does not treat values that do not fit in an int as the -1/-2 selectors", async () => {
    const { privateKey, publicKey } = await crypto.subtle.generateKey(
      { name: "RSA-PSS", modulusLength: 1024, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      false,
      ["sign", "verify"],
    );
    const data = new TextEncoder().encode("hello");
    const signedWithSalt20 = await crypto.subtle.sign({ name: "RSA-PSS", saltLength: 20 }, privateKey, data);

    const sign = (saltLength: number) =>
      crypto.subtle.sign({ name: "RSA-PSS", saltLength }, privateKey, data).then(
        () => "signed",
        e => `rejected ${e.name}`,
      );
    const verifySalt20Signature = (saltLength: number) =>
      crypto.subtle.verify({ name: "RSA-PSS", saltLength }, publicKey, signedWithSalt20, data).then(
        ok => String(ok),
        e => `rejected ${e.name}`,
      );

    expect({
      sign: {
        "2**32 - 1": await sign(2 ** 32 - 1),
        "2**32 - 2": await sign(2 ** 32 - 2),
        "2**31": await sign(2 ** 31),
        // Fits in an int; BoringSSL rejects it because it does not fit the key.
        "2**31 - 1": await sign(2 ** 31 - 1),
        // 1024-bit key, SHA-256: 128 - 32 - 2 = 94 is the largest salt that fits.
        "95": await sign(95),
        "94": await sign(94),
      },
      verify: {
        "2**32 - 1": await verifySalt20Signature(2 ** 32 - 1),
        "2**32 - 2": await verifySalt20Signature(2 ** 32 - 2),
        "2**31": await verifySalt20Signature(2 ** 31),
        "32": await verifySalt20Signature(32),
        "20": await verifySalt20Signature(20),
      },
    }).toEqual({
      sign: {
        "2**32 - 1": "rejected OperationError",
        "2**32 - 2": "rejected OperationError",
        "2**31": "rejected OperationError",
        "2**31 - 1": "rejected OperationError",
        "95": "rejected OperationError",
        "94": "signed",
      },
      verify: {
        // A salt length that does not match the signature is a failed verification, not an error.
        "2**32 - 1": "false",
        "2**32 - 2": "false",
        "2**31": "false",
        "32": "false",
        "20": "true",
      },
    });
  });
});

describe("Ed25519", () => {
  describe("generateKey", () => {
    it("should return CryptoKeys without namedCurve in algorithm field", async () => {
      const { publicKey, privateKey } = (await crypto.subtle.generateKey("Ed25519", true, [
        "sign",
        "verify",
      ])) as CryptoKeyPair;
      expect(publicKey.algorithm!.name).toBe("Ed25519");
      // @ts-ignore
      expect(publicKey.algorithm!.namedCurve).toBe(undefined);
      expect(privateKey.algorithm!.name).toBe("Ed25519");
      // @ts-ignore
      expect(privateKey.algorithm!.namedCurve).toBe(undefined);
    });
  });

  describe("importKey", () => {
    it("rejects a 64-byte JWK d whose trailing half is not the public key derived from the seed", async () => {
      const { publicKey, privateKey } = (await crypto.subtle.generateKey("Ed25519", true, [
        "sign",
        "verify",
      ])) as CryptoKeyPair;
      const jwk = await crypto.subtle.exportKey("jwk", privateKey);
      const seed = Buffer.from(jwk.d!, "base64url");
      const pub = Buffer.from(jwk.x!, "base64url");
      expect(seed.byteLength).toBe(32);
      expect(pub.byteLength).toBe(32);

      const outcome = (d: Buffer) =>
        crypto.subtle.importKey("jwk", { ...jwk, d: d.toString("base64url") }, "Ed25519", true, ["sign"]).then(
          key => (key instanceof CryptoKey ? "imported" : "other"),
          e => `${e.name}: ${e.message}`,
        );

      expect({
        mismatchedTrailingHalf: await outcome(Buffer.concat([seed, Buffer.alloc(32, 0)])),
        oneBitOffTrailingHalf: await outcome(
          Buffer.concat([seed, Buffer.from(pub.map((b, i) => (i === 0 ? b ^ 1 : b)))]),
        ),
        seedOnly: await outcome(seed),
        seedWithDerivedPublicKey: await outcome(Buffer.concat([seed, pub])),
      }).toEqual({
        mismatchedTrailingHalf: "DataError: Invalid keyData",
        oneBitOffTrailingHalf: "DataError: Invalid keyData",
        seedOnly: "imported",
        seedWithDerivedPublicKey: "imported",
      });

      const data = new TextEncoder().encode("hello ed25519");
      const consistent = await crypto.subtle.importKey(
        "jwk",
        { ...jwk, d: Buffer.concat([seed, pub]).toString("base64url") },
        "Ed25519",
        true,
        ["sign"],
      );
      const reexported = await crypto.subtle.exportKey("jwk", consistent);
      expect({ d: reexported.d, x: reexported.x }).toEqual({ d: jwk.d, x: jwk.x });
      expect(
        await crypto.subtle.verify("Ed25519", publicKey, await crypto.subtle.sign("Ed25519", consistent, data), data),
      ).toBe(true);

      for (const cloned of [structuredClone(privateKey), structuredClone(consistent)]) {
        expect(
          await crypto.subtle.verify("Ed25519", publicKey, await crypto.subtle.sign("Ed25519", cloned, data), data),
        ).toBe(true);
      }
    });
  });
});

describe("ChaCha20-Poly1305 and AKP review fixes", () => {
  it("raw-public import of an RSA key reports Node's aliased-format message", async () => {
    // Node aliases raw-public/raw-secret to raw for every algorithm (verified
    // v26.3.0: HKDF accepts raw-public), so the rejection names "raw".
    for (const name of ["RSA-OAEP", "RSA-PSS"]) {
      const err = await crypto.subtle
        .importKey("raw-public", new Uint8Array(32), { name, hash: "SHA-256" }, false, [])
        .then(
          () => null,
          e => e,
        );
      expect(err).toBeInstanceOf(DOMException);
      expect({ name: err.name, message: err.message }).toEqual({
        name: "NotSupportedError",
        message: `Unable to import ${name} using raw format`,
      });
    }
    // The broad aliasing itself: HKDF accepts raw-public like node.
    const k = await crypto.subtle.importKey("raw-public", new Uint8Array(32), "HKDF", false, ["deriveBits"]);
    expect(k.type).toBe("secret");
  });

  it("wrapKey rejects a non-extractable key before the format aliasing, like exportKey", async () => {
    const ed = (await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"])) as CryptoKeyPair;
    const kek = await crypto.subtle.importKey("raw", new Uint8Array(32), "AES-KW", false, ["wrapKey"]);
    for (const op of [
      () => crypto.subtle.exportKey("raw-seed", ed.privateKey),
      () => crypto.subtle.wrapKey("raw-seed", ed.privateKey, kek, "AES-KW"),
    ]) {
      const err = await op().then(
        () => null,
        e => e,
      );
      expect(err).toBeInstanceOf(DOMException);
      expect({ name: err.name, message: err.message }).toEqual({
        name: "InvalidAccessError",
        message: "key is not extractable",
      });
    }
  });

  it("JWK import rejects duplicate key_ops entries for every oct algorithm", async () => {
    // Node routes all algorithms through the same validateKeyOps: the
    // duplicate scan wins over the usage-mismatch check but loses to "use".
    const k = Buffer.alloc(32, 1).toString("base64url");
    const cases: [Record<string, unknown>, AlgorithmIdentifier | HmacImportParams, KeyUsage[], string][] = [
      [{ kty: "oct", k, key_ops: ["encrypt", "encrypt"] }, "ChaCha20-Poly1305", ["encrypt"], "Duplicate key operation"],
      [
        { kty: "oct", k, key_ops: ["sign", "sign"] },
        { name: "HMAC", hash: "SHA-256" },
        ["sign"],
        "Duplicate key operation",
      ],
      [
        { kty: "oct", k, key_ops: ["verify", "verify"] },
        { name: "HMAC", hash: "SHA-256" },
        ["sign"],
        "Duplicate key operation",
      ],
      [
        { kty: "oct", k, use: "enc", key_ops: ["sign", "sign"] },
        { name: "HMAC", hash: "SHA-256" },
        ["sign"],
        'Invalid JWK "use" Parameter',
      ],
    ];
    for (const [jwk, alg, usages, message] of cases) {
      const err = await crypto.subtle.importKey("jwk", jwk as JsonWebKey, alg, true, usages).then(
        () => null,
        e => e,
      );
      expect(err).toBeInstanceOf(DOMException);
      expect({ name: err.name, message: err.message }).toEqual({ name: "DataError", message });
    }
  });

  it("HMAC JWK import reports Node's member-check messages in Node's order", async () => {
    const k = Buffer.alloc(32, 1).toString("base64url");
    const alg = { name: "HMAC", hash: "SHA-256" };
    const cases: [Record<string, unknown>, string][] = [
      [{ kty: "oct", k, use: "enc" }, 'Invalid JWK "use" Parameter'],
      [{ kty: "oct", k, key_ops: ["verify"] }, "Key operations and usage mismatch"],
      [{ kty: "oct", k, ext: false }, 'JWK "ext" Parameter and extractable mismatch'],
      [{ kty: "oct", k: "!!!" }, "Zero-length key is not supported"],
      // use precedes alg, the decoded key, and the length check in node.
      [{ kty: "oct", k, use: "enc", alg: "HS384" }, 'Invalid JWK "use" Parameter'],
      [{ kty: "oct", k: "!!!", use: "enc" }, 'Invalid JWK "use" Parameter'],
    ];
    for (const [jwk, message] of cases) {
      const err = await crypto.subtle.importKey("jwk", jwk as JsonWebKey, alg, true, ["sign"]).then(
        () => null,
        e => e,
      );
      expect(err).toBeInstanceOf(DOMException);
      expect({ name: err.name, message: err.message }).toEqual({ name: "DataError", message });
    }
  });

  it("buffer-format importKey never reads JWK members; jwk propagates getter errors", async () => {
    // Node picks the keyData converter by format (verified on v26.3.0:
    // 0 getter calls for raw, 1 for jwk with the original error surfaced).
    let getterCalls = 0;
    const evil = {
      get kty() {
        getterCalls++;
        throw new Error("getter boom");
      },
    };
    let err: any;
    try {
      await crypto.subtle.importKey("raw", evil as any, "HKDF", false, ["deriveBits"]);
    } catch (e) {
      err = e;
    }
    expect({ code: err.code, getterCalls }).toEqual({ code: "ERR_INVALID_ARG_TYPE", getterCalls: 0 });
    err = undefined;
    try {
      await crypto.subtle.importKey("jwk", evil as any, "HKDF", false, ["deriveBits"]);
    } catch (e) {
      err = e;
    }
    expect({ message: err.message, getterCalls }).toEqual({ message: "getter boom", getterCalls: 1 });
  });

  it("importKey with a plain object for a buffer format rejects with Node's ERR_INVALID_ARG_TYPE", async () => {
    for (const format of ["raw", "raw-secret"] as const) {
      let err: any;
      try {
        await crypto.subtle.importKey(format, {} as any, "AES-GCM", true, ["encrypt"]);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(TypeError);
      expect(err.code).toBe("ERR_INVALID_ARG_TYPE");
      expect(err.message).toBe(
        "Failed to execute 'importKey' on 'SubtleCrypto': 2nd argument is not instance of ArrayBuffer, Buffer, TypedArray, or DataView.",
      );
    }
  });

  it("an invalid KeyFormat coerces its argument exactly once", async () => {
    // Node stringifies the format argument once; a second coercion is
    // observable through an adversarial toString.
    let calls = 0;
    const evil = {
      toString() {
        calls++;
        return "bogus";
      },
    };
    let err: any;
    try {
      await crypto.subtle.importKey(evil as any, new Uint8Array(16), "AES-GCM", true, ["encrypt"]);
    } catch (e) {
      err = e;
    }
    expect(err.code).toBe("ERR_INVALID_ARG_VALUE");
    expect(calls).toBe(1);
  });

  it("toCryptoKey rejects AES-CFB with Node's NotSupportedError", async () => {
    // Node v26.3.0 has no AES-CFB in webcrypto; Bun's subtle.importKey
    // accepts it as an extension but the node:crypto API matches node.
    const ko = createSecretKey(Buffer.alloc(16));
    let err: any;
    try {
      ko.toCryptoKey("AES-CFB", true, ["encrypt"]);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DOMException);
    expect(err.name).toBe("NotSupportedError");
    expect(err.message).toBe("Unrecognized algorithm name");
  });

  it("structuredClone round-trips ChaCha20-Poly1305 keys", async () => {
    const material = new Uint8Array(32).fill(7);
    const key = await crypto.subtle.importKey("raw-secret", material, "ChaCha20-Poly1305", true, [
      "encrypt",
      "decrypt",
    ]);
    const clone = structuredClone(key);
    expect(clone.algorithm).toEqual(key.algorithm);
    expect(clone.type).toBe("secret");
    expect(clone.extractable).toBe(true);
    expect(clone.usages).toEqual(key.usages);
    expect(new Uint8Array(await crypto.subtle.exportKey("raw-secret", clone))).toEqual(material);
    // Clones must be usable, not just inspectable.
    const iv = new Uint8Array(12);
    const ct = await crypto.subtle.encrypt({ name: "ChaCha20-Poly1305", iv }, clone, new Uint8Array([1, 2, 3]));
    expect(new Uint8Array(await crypto.subtle.decrypt({ name: "ChaCha20-Poly1305", iv }, key, ct))).toEqual(
      new Uint8Array([1, 2, 3]),
    );
  });

  it("structuredClone preserves extractable=false for ChaCha20-Poly1305 keys", async () => {
    const key = await crypto.subtle.importKey("raw-secret", new Uint8Array(32), "ChaCha20-Poly1305", false, [
      "encrypt",
    ]);
    const clone = structuredClone(key);
    expect(clone.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw-secret", clone)).rejects.toThrow("key is not extractable");
  });

  it.each(["ML-DSA-65", "ML-KEM-768"])("structuredClone round-trips %s key pairs", async alg => {
    const usages = alg.startsWith("ML-DSA") ? ["sign", "verify"] : ["encapsulateBits", "decapsulateBits"];
    const pair = (await crypto.subtle.generateKey(alg, true, usages as KeyUsage[])) as CryptoKeyPair;
    const pub = structuredClone(pair.publicKey);
    const priv = structuredClone(pair.privateKey);
    expect(pub.algorithm).toEqual(pair.publicKey.algorithm);
    expect(pub.type).toBe("public");
    expect(pub.usages).toEqual(pair.publicKey.usages);
    expect(priv.type).toBe("private");
    expect(priv.extractable).toBe(true);
    expect(priv.usages).toEqual(pair.privateKey.usages);
    expect(new Uint8Array(await crypto.subtle.exportKey("spki", pub))).toEqual(
      new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey)),
    );
    expect(new Uint8Array(await crypto.subtle.exportKey("pkcs8", priv))).toEqual(
      new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey)),
    );
    // Like Node, the clone keeps the FIPS seed (pkcs8 embeds it).
    expect(new Uint8Array(await crypto.subtle.exportKey("raw-seed", priv))).toEqual(
      new Uint8Array(await crypto.subtle.exportKey("raw-seed", pair.privateKey)),
    );
  });

  it("Worker postMessage delivers ChaCha20-Poly1305 and ML-DSA keys", async () => {
    const material = new Uint8Array(32).fill(9);
    const chacha = await crypto.subtle.importKey("raw-secret", material, "ChaCha20-Poly1305", true, ["encrypt"]);
    const pair = (await crypto.subtle.generateKey("ML-DSA-65", true, ["sign", "verify"])) as CryptoKeyPair;
    const worker = new Worker(
      URL.createObjectURL(
        new Blob(
          [
            `self.onmessage = async ({ data }) => {
              const raw = new Uint8Array(await crypto.subtle.exportKey("raw-secret", data.chacha));
              const spki = new Uint8Array(await crypto.subtle.exportKey("spki", data.mlPublic));
              postMessage({
                raw,
                spki,
                chachaAlg: data.chacha.algorithm.name,
                mlUsages: data.mlPublic.usages,
              });
            };`,
          ],
          { type: "application/javascript" },
        ),
      ),
    );
    try {
      const { promise, resolve, reject } = Promise.withResolvers<any>();
      worker.onmessage = e => resolve(e.data);
      worker.onerror = e => reject(new Error(e.message));
      worker.postMessage({ chacha, mlPublic: pair.publicKey });
      const result = await promise;
      expect(new Uint8Array(result.raw)).toEqual(material);
      expect(result.chachaAlg).toBe("ChaCha20-Poly1305");
      expect(result.mlUsages).toEqual(["verify"]);
      expect(new Uint8Array(result.spki)).toEqual(
        new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey)),
      );
    } finally {
      worker.terminate();
    }
  });

  it.each<[string, "raw" | "raw-secret"]>([
    ["ChaCha20-Poly1305", "raw-secret"],
    ["AES-GCM", "raw"],
  ])("decrypt of undersized %s input rejects with Node's generic message", async (name, format) => {
    const key = await crypto.subtle.importKey(format, new Uint8Array(32), { name }, false, ["decrypt"]);
    await expect(crypto.subtle.decrypt({ name, iv: new Uint8Array(12) }, key, new Uint8Array(5))).rejects.toThrow(
      "The operation failed for an operation-specific reason",
    );
  });

  it("encapsulateBits and encapsulateKey enumerate results in Node's order", async () => {
    // Node v26.3.0: encapsulateBits results are sharedKey-first while
    // encapsulateKey results are ciphertext-first.
    const bitsPair = (await crypto.subtle.generateKey("ML-KEM-768", true, [
      "encapsulateBits",
      "decapsulateBits",
    ])) as CryptoKeyPair;
    const bits = await crypto.subtle.encapsulateBits({ name: "ML-KEM-768" }, bitsPair.publicKey);
    expect(Object.keys(bits)).toEqual(["sharedKey", "ciphertext"]);
    const keyPair = (await crypto.subtle.generateKey("ML-KEM-768", true, [
      "encapsulateKey",
      "decapsulateKey",
    ])) as CryptoKeyPair;
    const res = await crypto.subtle.encapsulateKey({ name: "ML-KEM-768" }, keyPair.publicKey, "HKDF", false, [
      "deriveBits",
    ]);
    expect(Object.keys(res)).toEqual(["ciphertext", "sharedKey"]);
  });

  it("deriveKey can derive a ChaCha20-Poly1305 key", async () => {
    const base = await crypto.subtle.importKey("raw", new Uint8Array(32), "HKDF", false, ["deriveKey"]);
    const derived = await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(8), info: new Uint8Array(0) },
      base,
      { name: "ChaCha20-Poly1305" },
      true,
      ["encrypt", "decrypt"],
    );
    expect(derived.algorithm.name).toBe("ChaCha20-Poly1305");
    const iv = new Uint8Array(12);
    const ct = await crypto.subtle.encrypt({ name: "ChaCha20-Poly1305", iv }, derived, new Uint8Array([1, 2, 3]));
    const pt = await crypto.subtle.decrypt({ name: "ChaCha20-Poly1305", iv }, derived, ct);
    expect(new Uint8Array(pt)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("rejects a ChaCha20-Poly1305 iv that is not 12 bytes with Node's message", async () => {
    const key = await crypto.subtle.importKey("raw-secret", new Uint8Array(32), "ChaCha20-Poly1305", true, [
      "encrypt",
      "decrypt",
    ]);
    for (const size of [0, 11, 16]) {
      await expect(
        crypto.subtle.encrypt({ name: "ChaCha20-Poly1305", iv: new Uint8Array(size) }, key, new Uint8Array(4)),
      ).rejects.toThrow("algorithm.iv must contain exactly 12 bytes");
    }
    const ct = await crypto.subtle.encrypt(
      { name: "ChaCha20-Poly1305", iv: new Uint8Array(12) },
      key,
      new Uint8Array(4),
    );
    await expect(crypto.subtle.decrypt({ name: "ChaCha20-Poly1305", iv: new Uint8Array(16) }, key, ct)).rejects.toThrow(
      "algorithm.iv must contain exactly 12 bytes",
    );
  });

  it("importKey('raw') still rejects for ChaCha20-Poly1305 like Node", async () => {
    const err = await crypto.subtle.importKey("raw", new Uint8Array(32), "ChaCha20-Poly1305", true, ["encrypt"]).then(
      () => null,
      e => e,
    );
    expect(err).toBeInstanceOf(DOMException);
    expect(err.name).toBe("NotSupportedError");
  });

  it("wrapKey and unwrapKey accept raw-public for Ed25519 public keys", async () => {
    const kek = await crypto.subtle.importKey("raw", new Uint8Array(32), "AES-KW", false, ["wrapKey", "unwrapKey"]);
    const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
    const wrapped = await crypto.subtle.wrapKey("raw-public", pair.publicKey, kek, "AES-KW");
    expect(wrapped.byteLength).toBeGreaterThan(0);
    const unwrapped = await crypto.subtle.unwrapKey("raw-public", wrapped, kek, "AES-KW", "Ed25519", true, ["verify"]);
    const a = new Uint8Array(await crypto.subtle.exportKey("raw-public", unwrapped));
    const b = new Uint8Array(await crypto.subtle.exportKey("raw-public", pair.publicKey));
    expect(a).toEqual(b);
  });

  // One case per branch of SubtleCrypto::getPublicKey: AKP (ML-DSA/ML-KEM),
  // RSA, EC, and the Ed25519/X25519 owned-EVP_PKEY path. X25519 public keys
  // carry no usages in Node v26.3.0, so its pubUsages is empty.
  const getPublicKeyCases: [
    string,
    AlgorithmIdentifier | webcrypto.RsaHashedKeyGenParams | webcrypto.EcKeyGenParams,
    KeyUsage[],
    KeyUsage[],
  ][] = [
    ["ML-DSA-65", "ML-DSA-65", ["sign", "verify"], ["verify"]],
    ["ML-KEM-768", "ML-KEM-768", ["encapsulateBits", "decapsulateBits"], ["encapsulateBits"]],
    [
      "RSA-PSS",
      { name: "RSA-PSS", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      ["sign", "verify"],
      ["verify"],
    ],
    ["ECDSA P-256", { name: "ECDSA", namedCurve: "P-256" }, ["sign", "verify"], ["verify"]],
    ["Ed25519", "Ed25519", ["sign", "verify"], ["verify"]],
    ["X25519", "X25519", ["deriveBits"], []],
  ];
  it.each(getPublicKeyCases)("getPublicKey round-trips the %s public key", async (_label, alg, usages, pubUsages) => {
    const pair = (await crypto.subtle.generateKey(alg, true, usages)) as CryptoKeyPair;
    const pub = await crypto.subtle.getPublicKey(pair.privateKey, pubUsages);
    expect(pub.type).toBe("public");
    expect(pub.usages).toEqual(pubUsages);
    const a = new Uint8Array(await crypto.subtle.exportKey("spki", pub));
    const b = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
    expect(a).toEqual(b);
  });

  it("generateKey reports Node's unsupported-usage messages", async () => {
    await expect(crypto.subtle.generateKey({ name: "AES-CBC", length: 256 }, true, ["sign"])).rejects.toThrow(
      "Unsupported key usage for an AES key",
    );
    await expect(
      crypto.subtle.generateKey(
        { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
        true,
        ["sign"],
      ),
    ).rejects.toThrow("Unsupported key usage for a RSA key");
  });

  // The KEM usage spellings must stay invalid for every RSA variant: these
  // cases fail if CryptoKeyUsageKemMask is dropped from the RSA predicates.
  const kemUsages = ["encapsulateKey", "encapsulateBits", "decapsulateKey", "decapsulateBits"] as const;
  it.each(["RSASSA-PKCS1-v1_5", "RSA-OAEP", "RSA-PSS"].flatMap(name => kemUsages.map(usage => [name, usage] as const)))(
    "generateKey rejects the KEM usage %s/%s for RSA keys",
    async (name, usage) => {
      await expect(
        crypto.subtle.generateKey(
          { name, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
          true,
          [usage as KeyUsage],
        ),
      ).rejects.toThrow("Unsupported key usage for a RSA key");
    },
  );

  it("generateKey rejects RSAES-PKCS1-v1_5 with its deprecation notice", async () => {
    // RSAES is gated off at normalize, before any usage check runs, so the
    // KEM-usage matrix the other RSA variants get cannot observe its
    // parameter here.
    await expect(
      crypto.subtle.generateKey(
        { name: "RSAES-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
        true,
        ["encapsulateKey" as KeyUsage],
      ),
    ).rejects.toThrow("RSAES-PKCS1-v1_5 support is deprecated");
  });
});

// https://github.com/oven-sh/bun/issues/32613
describe("AES-KW wrapKey/unwrapKey with jwk format", () => {
  // The serialized JWK is rarely a multiple of 8 bytes, which AES-KW (RFC 3394)
  // requires. Bun used to reject these with OperationError; it now pads the JWK
  // JSON with trailing spaces, matching Node.js.
  it.each(["SHA-256", "SHA-384", "SHA-512"])("round-trips an HMAC %s key", async hash => {
    const hmacKey = await crypto.subtle.generateKey({ name: "HMAC", hash }, true, ["sign", "verify"]);
    const wrappingKey = await crypto.subtle.generateKey({ name: "AES-KW", length: 256 }, true, [
      "wrapKey",
      "unwrapKey",
    ]);
    const originalJwk = (await crypto.subtle.exportKey("jwk", hmacKey)) as JsonWebKey;

    const wrapped = await crypto.subtle.wrapKey("jwk", hmacKey, wrappingKey, "AES-KW");

    const unwrapped = await crypto.subtle.unwrapKey(
      "jwk",
      wrapped,
      wrappingKey,
      "AES-KW",
      { name: "HMAC", hash },
      true,
      ["sign", "verify"],
    );
    const roundTrippedJwk = (await crypto.subtle.exportKey("jwk", unwrapped)) as JsonWebKey;
    expect(roundTrippedJwk.kty).toBe("oct");
    expect(roundTrippedJwk.k).toBe(originalJwk.k);
  });

  it("does not apply jwk padding to raw-format keys", async () => {
    const wrappingKey = await crypto.subtle.generateKey({ name: "AES-KW", length: 256 }, true, [
      "wrapKey",
      "unwrapKey",
    ]);

    // A 32-byte key is already a multiple of 8; wrapped output is key + 8 bytes.
    const alignedKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
    const wrapped = await crypto.subtle.wrapKey("raw", alignedKey, wrappingKey, "AES-KW");
    expect(wrapped.byteLength).toBe(40);

    // A raw key whose length is not a multiple of 8 must still be rejected: the
    // jwk whitespace padding must not leak into the raw branch. A 56-bit HMAC
    // key exports to 7 raw bytes, which AES-KW cannot wrap.
    const unalignedKey = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256", length: 56 }, true, [
      "sign",
      "verify",
    ]);
    expect((await crypto.subtle.exportKey("raw", unalignedKey)).byteLength).toBe(7);
    const err = await crypto.subtle.wrapKey("raw", unalignedKey, wrappingKey, "AES-KW").then(
      () => null,
      e => e,
    );
    expect(err).toBeInstanceOf(DOMException);
    expect(err.name).toBe("OperationError");
  });

  it("unwraps an AES-KW jwk blob produced by Node.js", async () => {
    // Fixed wrapping key + HMAC SHA-512 key wrapped by Node.js, proving interop.
    const wrappingKey = await crypto.subtle.importKey(
      "raw",
      Buffer.from("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f", "hex"),
      "AES-KW",
      false,
      ["unwrapKey"],
    );
    const wrapped = Buffer.from(
      "8bb2ba91c19d8e05a8c07a4634bacc1fb3eac4725a5c206452865a3d034cc8d1cad992b8d6e45cea1369d2a3073306ab8f2fe826e71da572dc404a9662a05fdd759dcfd4fea26f8b980d87d4871ed12b3b681bb090f29ee19d0def9c708a462ab29789f59c1b68861877667fd39a3e20bae77eb0f6581ad758cd4a70b1659dd5005db7405b88cd1a15aa1397c3dbde2b11a61a84d467881375cb5a779cdcab00e4faabba1121e450",
      "hex",
    );
    const unwrapped = await crypto.subtle.unwrapKey(
      "jwk",
      wrapped,
      wrappingKey,
      "AES-KW",
      { name: "HMAC", hash: "SHA-512" },
      true,
      ["sign", "verify"],
    );
    const jwk = (await crypto.subtle.exportKey("jwk", unwrapped)) as JsonWebKey;
    expect(jwk.kty).toBe("oct");
    expect(jwk.k).toBe("AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyAhIiMkJSYnKCkqKywtLi8wMTIzNDU2Nzg5Ojs8PT4_QA");
  });
});

// The WebIDL for deriveBits is `optional unsigned long? length = null`: `null` (and an
// omitted/undefined argument) mean "the whole secret", while `0` asks for zero bits.
// Bun used to treat `0` as the null sentinel and hand back the entire ECDH/X25519 shared
// secret, and never zeroed the unused trailing bits of the last byte for lengths that
// are not a multiple of 8. https://w3c.github.io/webcrypto/#SubtleCrypto-method-deriveBits
describe("SubtleCrypto.deriveBits length", () => {
  // Fixed P-256 pair so every value below is a known answer; all expectations in this
  // block were produced by Node.js v26 against the same keys.
  const ecPriv: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    x: "bq-02N-hB7K4namaV9F4R30CuRDUhO_JlwjUS10Ns1o",
    y: "Q2YhmQFI9uq8U1ZzzlmPy25Zar2wWz_jZh7I5QhAeW8",
    d: "XVoo_2zmaH8lEJOdQMkGgMOIibOecvksDPBRXnhAKo8",
  };
  const ecPub: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    x: "3DyR3pdz7BDZtoAVvm4Mn55Ashdl84LCJB9kcUI3IrQ",
    y: "r6xDaTpWl7d958Y4HMq6OR4F8PLe1wl7m41I2ZX1yoU",
  };
  const ecSecret = "a2a0e8fbdc79f55e5178ee9850f05069d47876abbc1d4db453e6523e6574a17b";
  const enc = new TextEncoder();
  const hex = (b: ArrayBuffer) => Buffer.from(b).toString("hex");
  const probe = (p: Promise<ArrayBuffer>) => p.then(hex, e => e.name);

  async function importEcPair() {
    const [priv, pub] = await Promise.all([
      crypto.subtle.importKey("jwk", ecPriv, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits", "deriveKey"]),
      crypto.subtle.importKey("jwk", ecPub, { name: "ECDH", namedCurve: "P-256" }, false, []),
    ]);
    return { name: "ECDH" as const, public: pub, priv };
  }

  it("declares length as optional", () => {
    expect(crypto.subtle.deriveBits.length).toBe(2);
  });

  it("ECDH: distinguishes a null/omitted length from a zero length", async () => {
    const { priv, ...alg } = await importEcPair();
    expect({
      null: await probe(crypto.subtle.deriveBits(alg, priv, null)),
      undefined: await probe(crypto.subtle.deriveBits(alg, priv, undefined)),
      omitted: await probe(crypto.subtle.deriveBits(alg, priv)),
      zero: await probe(crypto.subtle.deriveBits(alg, priv, 0)),
      exact: await probe(crypto.subtle.deriveBits(alg, priv, 256)),
      tooLong: await probe(crypto.subtle.deriveBits(alg, priv, 257)),
    }).toEqual({
      null: ecSecret,
      undefined: ecSecret,
      omitted: ecSecret,
      zero: "",
      exact: ecSecret,
      tooLong: "OperationError",
    });
  });

  it("ECDH: zeroes the unused trailing bits when length is not a multiple of 8", async () => {
    const { priv, ...alg } = await importEcPair();
    const results: Record<number, string> = {};
    for (const length of [1, 3, 9, 17, 33, 255]) {
      results[length] = await probe(crypto.subtle.deriveBits(alg, priv, length));
    }
    expect(results).toEqual({
      1: "80",
      3: "a0",
      9: "a280",
      17: "a2a080",
      33: "a2a0e8fb80",
      255: "a2a0e8fbdc79f55e5178ee9850f05069d47876abbc1d4db453e6523e6574a17a",
    });
  });

  it("HKDF/PBKDF2: a zero length yields zero bytes, a null length is an error", async () => {
    const [hk, pb] = await Promise.all([
      crypto.subtle.importKey("raw", enc.encode("secret"), "HKDF", false, ["deriveBits"]),
      crypto.subtle.importKey("raw", enc.encode("secret"), "PBKDF2", false, ["deriveBits"]),
    ]);
    const hkAlg = { name: "HKDF", hash: "SHA-256", salt: enc.encode("salt"), info: enc.encode("info") };
    const pbAlg = { name: "PBKDF2", hash: "SHA-256", salt: enc.encode("salt"), iterations: 10 };
    // A zero iteration count is an OperationError even when zero bits are requested;
    // the zero-length path must still run the algorithm's parameter validation.
    const pbIter0 = { ...pbAlg, iterations: 0 };
    expect({
      "hkdf 0": await probe(crypto.subtle.deriveBits(hkAlg, hk, 0)),
      "hkdf null": await probe(crypto.subtle.deriveBits(hkAlg, hk, null)),
      "hkdf 7": await probe(crypto.subtle.deriveBits(hkAlg, hk, 7)),
      "hkdf 16": await probe(crypto.subtle.deriveBits(hkAlg, hk, 16)),
      "pbkdf2 0": await probe(crypto.subtle.deriveBits(pbAlg, pb, 0)),
      "pbkdf2 null": await probe(crypto.subtle.deriveBits(pbAlg, pb, null)),
      "pbkdf2 7": await probe(crypto.subtle.deriveBits(pbAlg, pb, 7)),
      "pbkdf2 16": await probe(crypto.subtle.deriveBits(pbAlg, pb, 16)),
      "pbkdf2 iterations 0 length 0": await probe(crypto.subtle.deriveBits(pbIter0, pb, 0)),
      "pbkdf2 iterations 0 length 256": await probe(crypto.subtle.deriveBits(pbIter0, pb, 256)),
    }).toEqual({
      "hkdf 0": "",
      "hkdf null": "OperationError",
      "hkdf 7": "OperationError",
      "hkdf 16": "f6d2",
      "pbkdf2 0": "",
      "pbkdf2 null": "OperationError",
      "pbkdf2 7": "OperationError",
      "pbkdf2 16": "2fb1",
      "pbkdf2 iterations 0 length 0": "OperationError",
      "pbkdf2 iterations 0 length 256": "OperationError",
    });
  });

  it("takes the length as an [EnforceRange] unsigned long", async () => {
    const key = await crypto.subtle.importKey("raw", enc.encode("secret"), "HKDF", false, ["deriveBits"]);
    const hkdf = { name: "HKDF", hash: "SHA-256", salt: enc.encode("salt"), info: enc.encode("info") };
    const results: Record<string, string> = {};
    for (const length of [16, 16.9, "16", NaN, -1, 2 ** 32, 2 ** 32 + 16, Infinity, "x", {}]) {
      results[Bun.inspect(length)] = await probe(crypto.subtle.deriveBits(hkdf, key, length as number));
    }
    expect(results).toEqual({
      "16": "f6d2",
      "16.9": "f6d2",
      '"16"': "f6d2",
      NaN: "TypeError",
      "-1": "TypeError",
      "4294967296": "TypeError",
      "4294967312": "TypeError",
      Infinity: "TypeError",
      '"x"': "TypeError",
      "{}": "TypeError",
    });
  });

  // deriveKey(derivedKeyType: HKDF) has no inherent key length, so the entire shared
  // secret must become the imported HKDF key; a derivedKeyType with a concrete length
  // (AES-GCM 256) must still flow that length through.
  it("deriveKey still derives the whole secret for length-less derived key types", async () => {
    const { priv, ...alg } = await importEcPair();
    const hkdfKey = await crypto.subtle.deriveKey(alg, priv, { name: "HKDF", hash: "SHA-256" }, false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: enc.encode("salt"), info: enc.encode("info") },
      hkdfKey,
      256,
    );
    expect(hex(bits)).toBe("823ff972ada0b090c2f03e1704d01d95bbf67629f44af00b23f5ab2c9e307afc");

    const aesKey = await crypto.subtle.deriveKey(alg, priv, { name: "AES-GCM", length: 256 }, true, ["encrypt"]);
    expect(hex(await crypto.subtle.exportKey("raw", aesKey))).toBe(ecSecret);
  });
});

describe("X25519 JWK import", () => {
  const x25519Public: JsonWebKey = {
    kty: "OKP",
    crv: "X25519",
    x: "hSDwCYkwp1R0i33ctD73Wg2_Og0mOBr066SpjqqbTmo",
  };
  const x25519Private: JsonWebKey = {
    ...x25519Public,
    d: "dwdtCnMYpX08FsFyUbJmRd9ML4frwJkqsXf7pR25LCo",
  };
  const outcome = (jwk: JsonWebKey, extractable: boolean, usages: KeyUsage[]) =>
    crypto.subtle.importKey("jwk", jwk, "X25519", extractable, usages).then(
      key => (key instanceof CryptoKey ? "imported" : "other"),
      e => e.name,
    );

  it("rejects a JWK whose kty is not OKP", async () => {
    expect({
      wrongKty: await outcome({ ...x25519Public, kty: "EC" }, true, []),
      okp: await outcome({ ...x25519Public, ext: true }, true, []),
    }).toEqual({ wrongKty: "DataError", okp: "imported" });
  });

  it("rejects a JWK whose key_ops does not include the requested usages", async () => {
    expect({
      missingUsage: await outcome({ ...x25519Private, key_ops: ["deriveKey"] }, true, ["deriveBits"]),
      supersetOfUsages: await outcome({ ...x25519Private, key_ops: ["deriveBits", "deriveKey"], ext: true }, true, [
        "deriveBits",
      ]),
    }).toEqual({ missingUsage: "DataError", supersetOfUsages: "imported" });
  });

  it("rejects a JWK with ext set to false when extractable is requested", async () => {
    expect({
      extFalse: await outcome({ ...x25519Public, ext: false }, true, []),
      extTrue: await outcome({ ...x25519Public, ext: true }, true, []),
    }).toEqual({ extFalse: "DataError", extTrue: "imported" });
  });
});

// Ed25519 and X25519 share the 1.3.101.* OID prefix and differ only in the last
// byte, so importing one as the other must report the type mismatch rather than
// the generic "Invalid keyData" the prefix-only check gave.
describe("OKP spki/pkcs8 cross-curve import", () => {
  const rejection = (p: Promise<unknown>) =>
    p.then(
      () => "imported",
      e => `${e.name}: ${e.message}`,
    );

  it("Ed25519 key imported as X25519 reports 'Invalid key type'", async () => {
    const ed = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
    const spki = await crypto.subtle.exportKey("spki", ed.publicKey);
    const pkcs8 = await crypto.subtle.exportKey("pkcs8", ed.privateKey);
    expect({
      spki: await rejection(crypto.subtle.importKey("spki", spki, "X25519", true, [])),
      pkcs8: await rejection(crypto.subtle.importKey("pkcs8", pkcs8, "X25519", true, ["deriveBits"])),
    }).toEqual({ spki: "DataError: Invalid key type", pkcs8: "DataError: Invalid key type" });
  });

  it("X25519 key imported as Ed25519 reports 'Invalid key type'", async () => {
    const x = (await crypto.subtle.generateKey("X25519", true, ["deriveBits"])) as CryptoKeyPair;
    const spki = await crypto.subtle.exportKey("spki", x.publicKey);
    const pkcs8 = await crypto.subtle.exportKey("pkcs8", x.privateKey);
    expect({
      spki: await rejection(crypto.subtle.importKey("spki", spki, "Ed25519", true, ["verify"])),
      pkcs8: await rejection(crypto.subtle.importKey("pkcs8", pkcs8, "Ed25519", true, ["sign"])),
    }).toEqual({ spki: "DataError: Invalid key type", pkcs8: "DataError: Invalid key type" });
  });

  // OKP keys encode a one-element AlgorithmIdentifier (parameters MUST be absent), so
  // the EC importer's two-element guard bailed without reaching the OID check and
  // reported the generic "Invalid keyData" instead of the type mismatch.
  it("OKP key imported as ECDSA/ECDH reports 'Invalid key type'", async () => {
    const ed = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
    const spki = await crypto.subtle.exportKey("spki", ed.publicKey);
    const pkcs8 = await crypto.subtle.exportKey("pkcs8", ed.privateKey);
    expect({
      ecdsaSpki: await rejection(
        crypto.subtle.importKey("spki", spki, { name: "ECDSA", namedCurve: "P-256" }, true, ["verify"]),
      ),
      ecdhSpki: await rejection(crypto.subtle.importKey("spki", spki, { name: "ECDH", namedCurve: "P-256" }, true, [])),
      ecdsaPkcs8: await rejection(
        crypto.subtle.importKey("pkcs8", pkcs8, { name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]),
      ),
    }).toEqual({
      ecdsaSpki: "DataError: Invalid key type",
      ecdhSpki: "DataError: Invalid key type",
      ecdsaPkcs8: "DataError: Invalid key type",
    });
  });
});

it.each([
  ["ECDSA", "sign"],
  ["ECDH", "deriveBits"],
] as const)("%s: a pkcs8 key without its optional public key is exported with it", async (name, usage) => {
  const algorithm = { name, namedCurve: "P-256" };
  const { privateKey } = await crypto.subtle.generateKey(algorithm, true, [usage]);
  const { d } = await crypto.subtle.exportKey("jwk", privateKey);
  // A PrivateKeyInfo whose ECPrivateKey (RFC 5915) is only the version and the private key.
  const withoutPublicKey = Buffer.concat([
    Buffer.from("3041020100301306072a8648ce3d020106082a8648ce3d030107042730250201010420", "hex"),
    Buffer.from(d!, "base64url"),
  ]);
  const imported = await crypto.subtle.importKey("pkcs8", withoutPublicKey, algorithm, true, [usage]);
  expect(Buffer.from(await crypto.subtle.exportKey("pkcs8", imported))).toEqual(
    Buffer.from(await crypto.subtle.exportKey("pkcs8", privateKey)),
  );
  // The key itself stays as it came.
  expect(KeyObject.from(imported).export({ format: "der", type: "pkcs8" })).toEqual(withoutPublicKey);
});

// importKey's empty-usages guard got Node's message; the same predicate in
// generateKey, deriveKey's inner import and unwrapKey's inner import still
// carried the empty-message SyntaxError.
describe("empty usages on a private or secret key", () => {
  const rejection = (p: Promise<unknown>) =>
    p.then(
      () => "resolved",
      e => `${e.name}: ${e.message}`,
    );

  it("generateKey reports 'Usages cannot be empty when creating a key.'", async () => {
    expect({
      secret: await rejection(crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [])),
      pair: await rejection(crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [])),
    }).toEqual({
      secret: "SyntaxError: Usages cannot be empty when creating a key.",
      pair: "SyntaxError: Usages cannot be empty when creating a key.",
    });
  });

  it("deriveKey and unwrapKey report the importKey message", async () => {
    const pb = await crypto.subtle.importKey("raw", new Uint8Array(16), "PBKDF2", false, ["deriveKey"]);
    const pbkdf2 = { name: "PBKDF2", salt: new Uint8Array(8), iterations: 1, hash: "SHA-256" };
    const kw = await crypto.subtle.generateKey({ name: "AES-KW", length: 256 }, true, ["wrapKey", "unwrapKey"]);
    const hm = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, true, ["sign"]);
    const wrapped = await crypto.subtle.wrapKey("raw", hm, kw, "AES-KW");
    expect({
      deriveKey: await rejection(crypto.subtle.deriveKey(pbkdf2, pb, { name: "AES-GCM", length: 256 }, false, [])),
      unwrapKey: await rejection(
        crypto.subtle.unwrapKey("raw", wrapped, kw, "AES-KW", { name: "HMAC", hash: "SHA-256" }, false, []),
      ),
    }).toEqual({
      deriveKey: "SyntaxError: Usages cannot be empty when importing a secret key.",
      unwrapKey: "SyntaxError: Usages cannot be empty when importing a secret key.",
    });
  });

  it("the SyntaxError is a DOMException", async () => {
    const errors = await Promise.all(
      [
        crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, []),
        crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["sign"]),
        crypto.subtle.importKey("raw", new Uint8Array(16), "AES-GCM", false, ["sign"]),
        (async () => createSecretKey(new Uint8Array(16)).toCryptoKey("AES-GCM", false, []))(),
        (async () => createSecretKey(new Uint8Array(16)).toCryptoKey("AES-GCM", false, ["sign"]))(),
      ].map(promise => promise.catch(e => e)),
    );
    for (const error of errors) {
      expect(error).toBeInstanceOf(DOMException);
      expect({ name: error.name, code: error.code }).toEqual({ name: "SyntaxError", code: DOMException.SYNTAX_ERR });
      expect(error.stack).toBeString();
    }
  });
});

// X25519 deriveBits is a line-for-line parallel of ECDH's; ECDH got Node's
// mismatch messages but the X25519 twin was left with the empty-message
// InvalidAccessError. The cfrg vendored test only covers this under X448.
it("X25519 deriveBits with an ECDH public key reports 'key algorithm mismatch'", async () => {
  const x = (await crypto.subtle.generateKey("X25519", false, ["deriveBits"])) as CryptoKeyPair;
  const ec = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const rejection = (p: Promise<unknown>) =>
    p.then(
      () => "resolved",
      e => `${e.name}: ${e.message}`,
    );
  expect({
    x25519WithEcdhPublic: await rejection(
      crypto.subtle.deriveBits({ name: "X25519", public: ec.publicKey }, x.privateKey, 256),
    ),
    ecdhWithX25519Public: await rejection(
      crypto.subtle.deriveBits({ name: "ECDH", namedCurve: "P-256", public: x.publicKey } as any, ec.privateKey, 256),
    ),
  }).toEqual({
    x25519WithEcdhPublic: "InvalidAccessError: key algorithm mismatch",
    ecdhWithX25519Public: "InvalidAccessError: key algorithm mismatch",
  });
});

// The RSA importKey usage guards are the same shape as ECDSA/Ed25519's, which
// got Node's message; the RSA parallels carried the empty-message SyntaxError.
// RSAES-PKCS1-v1_5 is deprecated in Bun and blocked at normalize, so untested.
it("RSA importKey with an unsupported usage names the algorithm", async () => {
  const { publicKey } = await crypto.subtle.generateKey(
    { name: "RSA-PSS", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const spki = await crypto.subtle.exportKey("spki", publicKey);
  const rejection = (p: Promise<unknown>) =>
    p.then(
      () => "resolved",
      e => `${e.name}: ${e.message}`,
    );
  expect({
    pss: await rejection(
      crypto.subtle.importKey("spki", spki, { name: "RSA-PSS", hash: "SHA-256" }, true, ["encrypt"]),
    ),
    rsassa: await rejection(
      crypto.subtle.importKey("spki", spki, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, true, ["encrypt"]),
    ),
    oaep: await rejection(crypto.subtle.importKey("spki", spki, { name: "RSA-OAEP", hash: "SHA-256" }, true, ["sign"])),
  }).toEqual({
    pss: "SyntaxError: Unsupported key usage for an RSA-PSS key",
    rsassa: "SyntaxError: Unsupported key usage for an RSASSA-PKCS1-v1_5 key",
    oaep: "SyntaxError: Unsupported key usage for an RSA-OAEP key",
  });
});

// CryptoKey.usages and the JWK key_ops it is built from are ordered by the
// KeyUsage enum in https://w3c.github.io/webcrypto/#dfn-KeyUsage, not
// alphabetically, and not by the order the caller passed them in.
describe("CryptoKey.usages ordering", () => {
  it("normalizes to KeyUsage enum order regardless of input order", async () => {
    const forward = await crypto.subtle.importKey("raw", new Uint8Array(32), { name: "AES-CBC" }, true, [
      "encrypt",
      "decrypt",
    ]);
    const reversed = await crypto.subtle.importKey("raw", new Uint8Array(32), { name: "AES-CBC" }, true, [
      "decrypt",
      "encrypt",
    ]);
    expect(forward.usages).toEqual(["encrypt", "decrypt"]);
    expect(reversed.usages).toEqual(["encrypt", "decrypt"]);
  });

  it("orders deriveKey before deriveBits", async () => {
    const { privateKey } = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
      "deriveBits",
      "deriveKey",
    ]);
    expect(privateKey.usages).toEqual(["deriveKey", "deriveBits"]);
  });

  it("orders sign before verify", async () => {
    const key = await crypto.subtle.importKey("raw", new Uint8Array(32), { name: "HMAC", hash: "SHA-256" }, true, [
      "verify",
      "sign",
    ]);
    expect(key.usages).toEqual(["sign", "verify"]);
  });

  it("applies the same order to JWK key_ops", async () => {
    const key = await crypto.subtle.importKey("raw", new Uint8Array(32), { name: "AES-CBC" }, true, [
      "decrypt",
      "encrypt",
    ]);
    const jwk = await crypto.subtle.exportKey("jwk", key);
    expect(jwk.key_ops).toEqual(["encrypt", "decrypt"]);
  });

  it("orders wrapKey/unwrapKey after encrypt/decrypt on an RSA-OAEP pair", async () => {
    const { publicKey, privateKey } = await crypto.subtle.generateKey(
      { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["unwrapKey", "decrypt", "wrapKey", "encrypt"],
    );
    expect(publicKey.usages).toEqual(["encrypt", "wrapKey"]);
    expect(privateKey.usages).toEqual(["decrypt", "unwrapKey"]);
  });
});

describe("crypto.getRandomValues", () => {
  it("never gives the same bytes twice", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i++) seen.add(crypto.getRandomValues(new BigUint64Array(2)).join());
    expect(seen.size).toBe(1000);
  });

  it.each([0, 1, 16, 255, 256, 257, 2048, 2049, 65536])("fills a view of %d bytes and nothing beside it", length => {
    const bytes = new Uint8Array(length + 2);
    const isFilled = new Uint8Array(length);
    for (let i = 0; i < 20; i++) {
      crypto.getRandomValues(bytes.subarray(1, length + 1));
      for (let k = 0; k < length; k++) isFilled[k] |= bytes[k + 1];
    }
    expect(isFilled.indexOf(0)).toBe(-1);
    expect([bytes[0], bytes[length + 1]]).toEqual([0, 0]);
  });
});

// getRandomValues takes integer-typed views only; every other ArrayBufferView
// raises TypeMismatchError rather than being filled.
describe("crypto.getRandomValues argument types", () => {
  const integerViews = [
    ["Int8Array", () => new Int8Array(4)],
    ["Uint8Array", () => new Uint8Array(4)],
    ["Uint8ClampedArray", () => new Uint8ClampedArray(4)],
    ["Int16Array", () => new Int16Array(4)],
    ["Uint16Array", () => new Uint16Array(4)],
    ["Int32Array", () => new Int32Array(4)],
    ["Uint32Array", () => new Uint32Array(4)],
    ["BigInt64Array", () => new BigInt64Array(4)],
    ["BigUint64Array", () => new BigUint64Array(4)],
    // Node and the specification refuse these two.
    ["Uint8Array on a SharedArrayBuffer", () => new Uint8Array(new SharedArrayBuffer(4))],
    ["Uint8Array on a resizable ArrayBuffer", () => new Uint8Array(new ArrayBuffer(4, { maxByteLength: 8 }))],
  ] as const;

  for (const [name, make] of integerViews) {
    it(`accepts ${name}`, () => {
      const view = make();
      expect(crypto.getRandomValues(view)).toBe(view);
    });
  }

  const rejected = [
    ["Float16Array", () => new Float16Array(4)],
    ["Float32Array", () => new Float32Array(4)],
    ["Float64Array", () => new Float64Array(4)],
    ["DataView", () => new DataView(new ArrayBuffer(4))],
  ] as const;

  for (const [name, make] of rejected) {
    it(`rejects ${name} with TypeMismatchError`, () => {
      expect(() => crypto.getRandomValues(make() as any)).toThrow(
        expect.objectContaining({
          name: "TypeMismatchError",
          message: "The data argument must be an integer-type TypedArray",
        }),
      );
    });
  }

  // Web IDL's conversion of the argument to an ArrayBufferView comes first.
  const notConverted = [
    ["ArrayBuffer", () => new ArrayBuffer(4)],
    ["SharedArrayBuffer", () => new SharedArrayBuffer(4)],
    ["plain object", () => ({})],
  ] as const;

  it("needs an argument", () => {
    // @ts-expect-error
    expect(() => crypto.getRandomValues()).toThrow(
      expect.objectContaining({
        name: "TypeError",
        code: "ERR_MISSING_ARGS",
        message: 'The "array" argument must be specified',
      }),
    );
  });

  for (const [name, make] of notConverted) {
    it(`rejects ${name} with TypeError`, () => {
      expect(() => crypto.getRandomValues(make() as any)).toThrow(
        expect.objectContaining({
          name: "TypeError",
          code: "ERR_INVALID_ARG_TYPE",
          message: "Failed to execute 'getRandomValues' on 'Crypto': 1st argument is not an ArrayBufferView.",
        }),
      );
    });
  }
});

describe("exception scope discipline", () => {
  // BUN_JSC_validateExceptionChecks=1 aborts on the first unchecked throw scope, so the
  // fixture (every SubtleCrypto op, success and normalize-failure) only produces the full
  // transcript when every call site is disciplined. Two cases also fail without the option.
  it("every subtle.* path survives BUN_JSC_validateExceptionChecks", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), import.meta.resolveSync("./exception-scope-fixture.ts")],
      env: { ...bunEnv, BUN_JSC_validateExceptionChecks: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // `exitCode` and the transcript length are what fail when a scope goes unchecked;
    // `uncheckedScopes` just surfaces the offending pair from the validator's stderr
    // report so the diff names the call site instead of only showing a truncated log.
    const uncheckedScopes = stderr
      .split("\n")
      .map(line => line.trim())
      .filter(line => line.startsWith("This scope can throw") || line.startsWith("But the exception was unchecked"));
    expect({ transcript: stdout.trimEnd().split("\n"), uncheckedScopes, exitCode }).toEqual({
      transcript: [
        "encrypt ok = RESOLVED",
        "encrypt bogus = REJECTED NotSupportedError: Unrecognized algorithm name",
        "encrypt thrower = REJECTED Error: boom",
        "decrypt ok = RESOLVED",
        "decrypt bogus = REJECTED NotSupportedError: Unrecognized algorithm name",
        "sign ok = RESOLVED",
        "sign bogus = REJECTED NotSupportedError: Unrecognized algorithm name",
        "verify ok = RESOLVED",
        "verify bogus = REJECTED NotSupportedError: Unrecognized algorithm name",
        "digest ok = RESOLVED",
        "digest bogus = REJECTED NotSupportedError: Unrecognized algorithm name",
        "digest thrower = REJECTED Error: boom",
        "generateKey ok = RESOLVED",
        "generateKey bogus = REJECTED NotSupportedError: Unrecognized algorithm name",
        "generateKey nested bogus hash = REJECTED NotSupportedError: Unrecognized algorithm name",
        "generateKey thrower = REJECTED Error: boom",
        "deriveKey ok = RESOLVED",
        "deriveKey bogus algorithm = REJECTED NotSupportedError: Unrecognized algorithm name",
        "deriveKey bogus derived type = REJECTED NotSupportedError: Unrecognized algorithm name",
        "deriveKey importable but no key length = REJECTED NotSupportedError: Unrecognized algorithm name",
        "deriveBits ok = RESOLVED",
        "deriveBits bogus = REJECTED NotSupportedError: Unrecognized algorithm name",
        "importKey ok = RESOLVED",
        "importKey bogus = REJECTED NotSupportedError: Unrecognized algorithm name",
        "importKey nested bogus hash = REJECTED NotSupportedError: Unrecognized algorithm name",
        "importKey thrower = REJECTED Error: boom",
        "exportKey raw = RESOLVED",
        "exportKey jwk = RESOLVED",
        "wrapKey raw = RESOLVED",
        "wrapKey jwk = RESOLVED",
        "wrapKey via encrypt = RESOLVED",
        "wrapKey bogus = REJECTED NotSupportedError: Unrecognized algorithm name",
        "wrapKey thrower = REJECTED Error: boom",
        "wrapKey jwk with throwing Object.prototype.toJSON = RESOLVED",
        "unwrapKey raw = RESOLVED",
        "unwrapKey jwk = RESOLVED",
        "unwrapKey via decrypt = RESOLVED",
        "unwrapKey jwk not json = REJECTED DataError: WrappedKey cannot be converted to a JSON object",
        "unwrapKey bogus unwrap algorithm = REJECTED NotSupportedError: Unrecognized algorithm name",
        "unwrapKey bogus unwrapped type = REJECTED NotSupportedError: Unrecognized algorithm name",
      ],
      uncheckedScopes: [],
      exitCode: 0,
    });
  });
});

describe("JWK import validation", () => {
  const rejection = (promise: Promise<unknown>) =>
    promise.then(
      () => "resolved",
      e => e.name,
    );

  it.each([
    ["Ed25519", "sign", "K1wIouqnuiA04b3WrMa-xKIKIpfHetNZRv3h9fBf768", "wVK6M3SMhQh3NK-7GRrSV-BVWQx1FO5pW8hhQeu_NdA"],
    [
      "X25519",
      "deriveBits",
      "aSb8Q-RndwfNnPeOYGYPDUN3uhAPnMLzXyfi-mqfhig",
      "mL_IWm55RrALUGRfJYzw40gEYWMvtRkesP9mj8o8Omc",
    ],
  ] as const)("%s private keys need the matching x", async (name, usage, x, d) => {
    const importJwk = (members: JsonWebKey) =>
      crypto.subtle.importKey("jwk", { kty: "OKP", crv: name, x, d, ...members }, name, true, [usage]);

    // Node decodes both like Buffer.from(encoded, "base64"): either alphabet, skipping what is in neither.
    const standard = (encoded: string) => Buffer.from(encoded, "base64url").toString("base64");
    const wrapped = (encoded: string) => encoded.slice(0, 10) + "\n" + encoded.slice(10);
    for (const spelled of [{}, { x: standard(x), d: standard(d) }, { x: wrapped(x), d: wrapped(d) }]) {
      expect(await crypto.subtle.exportKey("jwk", await importJwk(spelled))).toMatchObject({ x, d });
    }

    expect({
      otherKey: await rejection(importJwk({ x: d })),
      missing: await rejection(importJwk({ x: undefined })),
      notBase64: await rejection(importJwk({ x: "!!" })),
      shortX: await rejection(importJwk({ x: x.slice(4) })),
      shortD: await rejection(importJwk({ d: "AA" })),
    }).toEqual({
      otherKey: "DataError",
      missing: "DataError",
      notBase64: "DataError",
      shortX: "DataError",
      shortD: "DataError",
    });
  });

  it("RSA private keys need the n that is p times q, and no oth", async () => {
    const algorithm = {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 1024,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    };
    const { privateKey } = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
    const jwk = await crypto.subtle.exportKey("jwk", privateKey);
    const { kty, n, e } = jwk;
    const importJwk = (members: JsonWebKey) =>
      crypto.subtle.importKey("jwk", { ...jwk, ...members }, algorithm, true, ["sign"]);

    expect({
      unchanged: await rejection(importJwk({})),
      n: await rejection(importJwk({ n: jwk.d })),
      p: await rejection(importJwk({ p: jwk.q })),
      q: await rejection(importJwk({ q: jwk.p })),
      oth: await rejection(importJwk({ oth: [] })),
      publicOth: await rejection(crypto.subtle.importKey("jwk", { kty, n, e, oth: [] }, algorithm, true, ["verify"])),
    }).toEqual({
      unchanged: "resolved",
      n: "DataError",
      p: "DataError",
      q: "DataError",
      oth: "DataError",
      publicOth: "DataError",
    });
  });

  it("rejects a repeated key_ops entry for every key type", async () => {
    const pair = async (algorithm: any, usages: KeyUsage[]) =>
      crypto.subtle.exportKey(
        "jwk",
        ((await crypto.subtle.generateKey(algorithm, true, usages)) as CryptoKeyPair).publicKey,
      );
    const rsa = {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 1024,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    };
    const ec = { name: "ECDSA", namedCurve: "P-256" };
    const cases: [any, JsonWebKey, KeyUsage][] = [
      ["AES-GCM", { kty: "oct", k: Buffer.alloc(16).toString("base64url") }, "encrypt"],
      [rsa, await pair(rsa, ["sign", "verify"]), "verify"],
      [ec, await pair(ec, ["sign", "verify"]), "verify"],
      ["Ed25519", await pair("Ed25519", ["sign", "verify"]), "verify"],
    ];
    for (const [algorithm, jwk, usage] of cases) {
      const importWith = (key_ops: string[]) =>
        crypto.subtle.importKey("jwk", { ...jwk, key_ops }, algorithm, true, [usage]);
      expect({
        algorithm,
        once: await rejection(importWith([usage])),
        twice: await rejection(importWith([usage, usage])),
      }).toEqual({ algorithm, once: "resolved", twice: "DataError" });
    }
  });

  it("takes a key_ops with many entries", async () => {
    const jwk = { kty: "oct", k: Buffer.alloc(16).toString("base64url") };
    const many = Array.from({ length: 10_000 }, (_, i) => `operation ${i}`);
    const importWith = (key_ops: string[]) =>
      crypto.subtle.importKey("jwk", { ...jwk, key_ops }, "AES-GCM", true, ["encrypt"]);
    expect({
      distinct: await rejection(importWith([...many, "encrypt"])),
      lastRepeatsFirst: await rejection(importWith(["encrypt", ...many, many[0]])),
    }).toEqual({ distinct: "resolved", lastRepeatsFirst: "DataError" });
  });

  it("reports the modulus length in bits", async () => {
    const n = Buffer.alloc(256);
    n[0] = 0x40;
    n[255] = 1;
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: n.toString("base64url"), e: "AQAB" },
      { name: "RSA-OAEP", hash: "SHA-256" },
      true,
      ["encrypt"],
    );
    expect((key.algorithm as RsaHashedKeyAlgorithm).modulusLength).toBe(2047);
  });
});

describe("AES-CTR", () => {
  // 2^64 blocks are left before these counters wrap, which does not fit the size_t it was counted in.
  it.each([
    ["ffffffffffffffff0000000000000000", 128],
    ["7fffffffffffffff0000000000000000", 127],
    ["aabbccddffffffff0000000000000000", 96],
    ["aabbccddeeff00010000000000000000", 65],
  ])("counter %s with length %d", async (counter, length) => {
    const rawKey = Buffer.alloc(16, 7);
    const data = Buffer.alloc(40, 1);
    const key = await crypto.subtle.importKey("raw", rawKey, "AES-CTR", false, ["encrypt"]);
    const encrypted = await crypto.subtle.encrypt(
      { name: "AES-CTR", counter: Buffer.from(counter, "hex"), length },
      key,
      data,
    );
    expect(Buffer.from(encrypted).toString("hex")).toBe(
      createCipheriv("aes-128-ctr", rawKey, Buffer.from(counter, "hex")).update(data).toString("hex"),
    );
  });
});

describe.each([
  ["Ed25519", "70", ["verify"], ["sign"]],
  ["X25519", "6e", [], ["deriveBits"]],
] as const)("%s keys in DER", (name, oid, publicUsages, privateUsages) => {
  const key = Buffer.alloc(32, 0x11).toString("hex");
  const bytes = (hex: string) => Buffer.from(hex.replaceAll(" ", ""), "hex");
  const dataError = expect.objectContaining({ name: "DataError" });

  it("are imported", async () => {
    const spki = bytes(`302a 3005 0603 2b65${oid} 0321 00 ${key}`);
    const publicKey = await crypto.subtle.importKey("spki", spki, name, true, publicUsages);
    expect(Buffer.from(await crypto.subtle.exportKey("raw", publicKey)).toString("hex")).toBe(key);
    expect(Buffer.from(await crypto.subtle.exportKey("spki", publicKey))).toEqual(spki);

    const pkcs8 = bytes(`302e 020100 3005 0603 2b65${oid} 0422 0420 ${key}`);
    const privateKey = await crypto.subtle.importKey("pkcs8", pkcs8, name, true, privateUsages);
    expect(Buffer.from(await crypto.subtle.exportKey("pkcs8", privateKey))).toEqual(pkcs8);

    // The attributes of a PrivateKeyInfo are optional, and are not kept.
    const withAttributes = bytes(`3030 020100 3005 0603 2b65${oid} 0422 0420 ${key} a000`);
    const sameKey = await crypto.subtle.importKey("pkcs8", withAttributes, name, true, privateUsages);
    expect(Buffer.from(await crypto.subtle.exportKey("pkcs8", sameKey))).toEqual(pkcs8);
  });

  it.each([
    ["another outer tag", `312a 3005 0603 2b65${oid} 0321 00 ${key}`],
    ["no outer tag", `002a 3005 0603 2b65${oid} 0321 00 ${key}`],
    ["an outer length that is too long", `302b 3005 0603 2b65${oid} 0321 00 ${key}`],
    ["an outer length that is too short", `3029 3005 0603 2b65${oid} 0321 00 ${key}`],
    ["an outer length of 0", `3000 3005 0603 2b65${oid} 0321 00 ${key}`],
    ["another tag for the algorithm", `302a 3105 0603 2b65${oid} 0321 00 ${key}`],
    ["a wrong length for the algorithm", `302a 3006 0603 2b65${oid} 0321 00 ${key}`],
    ["a BIT STRING that is longer than the data", `302a 3005 0603 2b65${oid} 0322 00 ${key}`],
    ["parameters", `302c 3007 0603 2b65${oid} 0500 0321 00 ${key}`],
    ["unused bits", `302a 3005 0603 2b65${oid} 0321 01 ${key}`],
    ["a byte after the end", `302a 3005 0603 2b65${oid} 0321 00 ${key} 00`],
    ["a key of 31 bytes", `3029 3005 0603 2b65${oid} 0320 00 ${key.slice(2)}`],
    ["nothing", ``],
  ])("are refused as spki with %s", async (_, hex) => {
    expect(crypto.subtle.importKey("spki", bytes(hex), name, true, publicUsages)).rejects.toThrow(dataError);
  });

  it.each([
    ["another outer tag", `312e 020100 3005 0603 2b65${oid} 0422 0420 ${key}`],
    ["an outer length that is too long", `302f 020100 3005 0603 2b65${oid} 0422 0420 ${key}`],
    ["an outer length that is too short", `302d 020100 3005 0603 2b65${oid} 0422 0420 ${key}`],
    ["version 2", `302e 020102 3005 0603 2b65${oid} 0422 0420 ${key}`],
    ["another tag for the version", `302e 040100 3005 0603 2b65${oid} 0422 0420 ${key}`],
    ["an inner length that is too short", `302e 020100 3005 0603 2b65${oid} 0422 041f ${key}`],
    ["another inner tag", `302e 020100 3005 0603 2b65${oid} 0422 0320 ${key}`],
    ["parameters", `3030 020100 3005 0603 2b65${oid} 0500 0422 0420 ${key}`],
    ["a byte after the end", `302e 020100 3005 0603 2b65${oid} 0422 0420 ${key} 00`],
    ["a key of 33 bytes", `302f 020100 3005 0603 2b65${oid} 0423 0421 ${key}11`],
    ["nothing", ``],
  ])("are refused as pkcs8 with %s", async (_, hex) => {
    expect(crypto.subtle.importKey("pkcs8", bytes(hex), name, true, privateUsages)).rejects.toThrow(dataError);
  });
});

describe("the name of an algorithm", () => {
  const in16Bits = (text: string) => Buffer.from(text, "utf16le").toString("utf16le");
  const cases = (name: string) => [name, name.toLowerCase(), name.toUpperCase()];
  const spellings = (name: string): any[] => [
    ...cases(name),
    ...cases(name).map(in16Bits),
    name.slice(0, 2) + name.slice(2),
    `(${name})`.slice(1, -1),
  ];
  const objects = (name: string): any[] => [new String(name), [name], { toString: () => name }];
  const spki = { type: "spki", format: "der" } as const;
  const modulus = Buffer.alloc(128, 0xff).toString("base64url");
  const rsa = createPublicKey({ key: { kty: "RSA", n: modulus, e: "AQAB" }, format: "jwk" }).export(spki);
  const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export(spki);
  const [bytes32, bytes64] = [new Uint8Array(32).fill(9), new Uint8Array(64).fill(9)];
  const keyed: [name: string, format: string, data: Uint8Array, usages: string[]][] = [
    ["HMAC", "raw", bytes32, ["sign"]],
    ["AES-GCM", "raw", bytes32, ["encrypt"]],
    ["AES-CBC", "raw", bytes32, ["encrypt"]],
    ["AES-CTR", "raw", bytes32, ["encrypt"]],
    ["AES-CFB-8", "raw", bytes32, ["encrypt"]],
    ["AES-KW", "raw", bytes32, ["wrapKey"]],
    ["ChaCha20-Poly1305", "raw-secret", bytes32, ["encrypt"]],
    ["HKDF", "raw", bytes32, ["deriveBits"]],
    ["PBKDF2", "raw", bytes32, ["deriveBits"]],
    ["ECDSA", "spki", ec, ["verify"]],
    ["ECDH", "spki", ec, []],
    ["Ed25519", "raw", bytes32, ["verify"]],
    ["X25519", "raw", bytes32, []],
    ["RSASSA-PKCS1-v1_5", "spki", rsa, ["verify"]],
    ["RSA-PSS", "spki", rsa, ["verify"]],
    ["RSA-OAEP", "spki", rsa, ["encrypt"]],
    ["ML-DSA-44", "raw-seed", bytes32, ["sign"]],
    ["ML-DSA-65", "raw-seed", bytes32, ["sign"]],
    ["ML-DSA-87", "raw-seed", bytes32, ["sign"]],
    ["ML-KEM-768", "raw-seed", bytes64, ["decapsulateBits"]],
    ["ML-KEM-1024", "raw-seed", bytes64, ["decapsulateBits"]],
  ];
  const hashes = ["SHA-1", "SHA-224", "SHA-256", "SHA-384", "SHA-512", "SHA3-256", "SHA3-384", "SHA3-512"];
  const importAs = (name: string, [, format, data, usages]: (typeof keyed)[number]) =>
    crypto.subtle.importKey(format as any, data, { name, hash: "SHA-256", namedCurve: "P-256" }, false, usages as any);

  it.each(keyed)("%s is found in any case", async (...row) => {
    expect(in16Bits(row[0])).toBeUTF16String();
    const keys = await Promise.all([...spellings(row[0]), ...objects(row[0])].map(name => importAs(name, row)));
    expect(keys.map(key => key.algorithm.name)).toEqual(Array(11).fill(row[0]));
  });

  it.each(hashes)("%s is found in any case", async name => {
    const digests = await Promise.all(spellings(name).map(it => crypto.subtle.digest(it, bytes32)));
    const expected = createHash(name.replace("SHA-", "SHA")).update(bytes32).digest("hex");
    expect(digests.map(it => Buffer.from(it).toString("hex"))).toEqual(Array(8).fill(expected));
  });

  it("RSAES-PKCS1-v1_5 is found in any case, and refused", async () => {
    const refusals = spellings("RSAES-PKCS1-v1_5").map(name =>
      importAs(name, ["", "spki", rsa, ["encrypt"]]).catch(String),
    );
    expect(await Promise.all(refusals)).toEqual(
      Array(8).fill("NotSupportedError: RSAES-PKCS1-v1_5 support is deprecated"),
    );
  });

  it("has to match in full, and only ASCII letters have a case", async () => {
    const nearly = (name: string) => [
      name.slice(0, -1),
      name + "\0",
      " " + name,
      // What a bit, or a rule of Unicode, would fold into a character of the name.
      ...[...name].flatMap((char, i) =>
        [0x20, 0x80, 0x100]
          .map(bit => String.fromCharCode(char.charCodeAt(0) ^ bit))
          .concat({ K: ["\u212a"], S: ["\u017f"] }[char] ?? [])
          .filter(other => !/[a-z]/i.test(other))
          .map(other => name.slice(0, i) + other + name.slice(i + 1)),
      ),
    ];
    const isFound = (name: string) =>
      SubtleCrypto.supports("digest", name) ||
      SubtleCrypto.supports("importKey", { name, hash: "SHA-256", namedCurve: "P-256" });
    const names = [...keyed.map(row => row[0]), ...hashes];
    expect(names.filter(isFound)).toEqual(names);
    expect(names.flatMap(nearly).filter(isFound)).toEqual([]);
  });
});

describe("key_ops of a JWK", () => {
  const jwk = { kty: "oct", k: "AAAAAAAAAAAAAAAAAAAAAA", alg: "A128GCM", ext: true };
  const importKey = (key_ops: unknown) =>
    crypto.subtle.importKey("jwk", { ...jwk, key_ops } as JsonWebKey, "AES-GCM", true, ["encrypt"]);

  it.each([[["encrypt", "nope"]], [["nope", "encrypt", "decrypt", "other"]], [["encrypt", 5]]])(
    "%j: what is not known is skipped",
    async key_ops => {
      expect((await importKey(key_ops)).usages).toEqual(["encrypt"]);
    },
  );

  it.each([[["nope"]], [["Encrypt"]], [["encrypt", "nope", "nope"]], [["encrypt", "encrypt"]], [[]]])(
    "%j is a DataError",
    async key_ops => {
      expect(importKey(key_ops)).rejects.toThrow(expect.objectContaining({ name: "DataError" }));
    },
  );

  it.each(["encrypt", 5, null])("%j is a TypeError", async key_ops => {
    expect(importKey(key_ops)).rejects.toThrow(TypeError);
  });

  it("is skipped the same way when a key is unwrapped", async () => {
    const wrappingKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 128 }, false, [
      "encrypt",
      "unwrapKey",
    ]);
    const algorithm = { name: "AES-GCM", iv: new Uint8Array(12) };
    const text = Buffer.from(JSON.stringify({ ...jwk, key_ops: ["encrypt", "nope"] }));
    const wrapped = await crypto.subtle.encrypt(algorithm, wrappingKey, text);
    const key = await crypto.subtle.unwrapKey("jwk", wrapped, wrappingKey, algorithm, "AES-GCM", true, ["encrypt"]);
    expect(key.usages).toEqual(["encrypt"]);
  });
});

it.each(["ECDSA", "ECDH"])("%s: a pkcs8 key that came with a compressed point leaves with a whole one", async name => {
  const compressed = Buffer.from(
    "3067020100301306072a8648ce3d020106082a8648ce3d030107044d304b0201010420c9afa9d845ba75166b5c215767b1d6934e50c3db36e89b127b8a622b120f6721a12403220003" +
      "60fed4ba255a9d31c961eb74c6356d68c049b8923b61fa6ce669622e60f29fb6",
    "hex",
  );
  const algorithm = { name, namedCurve: "P-256" };
  const key = await crypto.subtle.importKey("pkcs8", compressed, algorithm, true, [
    name === "ECDSA" ? "sign" : "deriveBits",
  ]);
  const exported = Buffer.from(await crypto.subtle.exportKey("pkcs8", key));
  expect(exported).toHaveLength(138);
  expect(exported.subarray(-65).toString("hex")).toBe(
    "0460fed4ba255a9d31c961eb74c6356d68c049b8923b61fa6ce669622e60f29fb67903fe1008b8bc99a41ae9e95628bc64f2f1b20c2d7e9f5177a3c294d4462299",
  );
});

describe("what a script can do in the middle of a call", () => {
  const { subtle } = crypto;
  const [secret, iv] = [new Uint8Array(16).fill(1), new Uint8Array(12).fill(2)];
  const gcmKey = () => subtle.importKey("raw", secret, "AES-GCM", true, ["encrypt"]);
  function sealed(plaintext: Uint8Array) {
    const cipher = createCipheriv("aes-128-gcm", secret, iv);
    return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  }

  it("sees the name read twice, and then the members in alphabetical order", async () => {
    const reads: PropertyKey[] = [];
    const algorithm = new Proxy({ name: "AES-GCM", iv }, { get: (it, key) => (reads.push(key), Reflect.get(it, key)) });
    await subtle.encrypt(algorithm, await gcmKey(), iv);
    expect(reads).toEqual(["name", "name", "additionalData", "iv", "tagLength"]);
  });

  it.each([
    ["overwrites", (data: Uint8Array<ArrayBuffer>) => data.fill(7), new Uint8Array(4096).fill(7)],
    ["detaches", (data: Uint8Array<ArrayBuffer>) => (data.buffer.transfer(0), Bun.gc(true)), new Uint8Array(0)],
  ])("encrypts what is there after a getter %s the data", async (_, change, expected) => {
    const data = new Uint8Array(4096);
    const algorithm = {
      name: "AES-GCM",
      iv,
      get tagLength() {
        change(data);
        return 128;
      },
    };
    expect(Buffer.from(await subtle.encrypt(algorithm, await gcmKey(), data))).toEqual(sealed(expected));
  });

  it("does not see a change after the method has returned", async () => {
    const [data, nonce] = [new Uint8Array(4096), iv.slice()];
    const promise = subtle.encrypt({ name: "AES-GCM", iv: nonce }, await gcmKey(), data);
    data.fill(7);
    nonce.fill(7);
    expect(Buffer.from(await promise)).toEqual(sealed(new Uint8Array(4096)));
  });
});

it.each([
  ["AES-GCM", 12],
  ["AES-CBC", 16],
])("the buffer that %s decrypts into is as long as the plaintext", async (name, ivLength) => {
  const key = await crypto.subtle.importKey("raw", new Uint8Array(16), name, false, ["encrypt", "decrypt"]);
  const algorithm = { name, iv: new Uint8Array(ivLength) };
  const ciphertext = await crypto.subtle.encrypt(algorithm, key, new Uint8Array([1, 2, 3]));
  const plaintext = await crypto.subtle.decrypt(algorithm, key, ciphertext);
  expect([plaintext.byteLength, plaintext.maxByteLength, plaintext.resizable]).toEqual([3, 3, false]);
  expect([...new Uint8Array(plaintext)]).toEqual([1, 2, 3]);
});

// NIST SP 800-38A, F.3.7 to F.3.12.
it.each([
  [128, "2b7e151628aed2a6abf7158809cf4f3c", "3b79424c9c0dd436bace9e0ed4586a4f32b9"],
  [192, "8e73b0f7da0e6452c810f32b809079e562f8ead2522c6b7b", "cda2521ef0a905ca44cd057cbf0d47a0678a"],
  [256, "603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4", "dc1f1a8520a64db55fcc8ac554844e889700"],
])("AES-CFB-8 gives the known answers for a key of %d bits", async (_, bytes, ciphertext) => {
  const plaintext = "6bc1bee22e409f96e93d7e117393172aae2d";
  const algorithm = { name: "AES-CFB-8", iv: Buffer.from("000102030405060708090a0b0c0d0e0f", "hex") };
  const key = await crypto.subtle.importKey("raw", Buffer.from(bytes, "hex"), algorithm, false, ["encrypt", "decrypt"]);
  const apply = async (method: "encrypt" | "decrypt", data: string) =>
    Buffer.from(await crypto.subtle[method](algorithm, key, Buffer.from(data, "hex"))).toString("hex");
  expect([await apply("encrypt", plaintext), await apply("decrypt", ciphertext)]).toEqual([ciphertext, plaintext]);
});

describe("WebCrypto and node:crypto agree on", () => {
  const [identity, base] = ["01".padEnd(64, "0"), "58".padEnd(64, "6")];
  const order = 2n ** 252n + 27742317777372353535851937790883648493n;

  // Each point is the base point or has small order. A hash that 8 divides cancels a key of small order.
  async function verifySolution(a: string, r: string) {
    for (let i = 0; ; i++) {
      const data = Buffer.from(`${i}`);
      const digest = await crypto.subtle.digest("SHA-512", Buffer.concat([Buffer.from(r + a, "hex"), data]));
      const hash = BigInt("0x" + Buffer.from(digest).reverse().toString("hex")) % order;
      if (hash % 8n) continue;
      const s = (BigInt(r === base) + hash * BigInt(a === base)).toString(16).padStart(64, "0");
      const signature = Buffer.concat([Buffer.from(r, "hex"), Buffer.from(s, "hex").reverse()]);
      const key = await crypto.subtle.importKey("raw", Buffer.from(a, "hex"), "Ed25519", true, ["verify"]);
      return [
        await crypto.subtle.verify("Ed25519", key, signature, data),
        verify(null, data, KeyObject.from(key), signature),
      ];
    }
  }

  it("an Ed25519 signature whose R has small order", async () => {
    expect(await verifySolution(base, base)).toEqual([true, true]);
    expect(await verifySolution(base, identity)).toEqual([false, false]);
  });

  it.each([
    identity,
    "00".padEnd(64, "0"),
    ...["ec", "ed", "ee"].map(low => low.padEnd(62, "f") + "7f"),
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
  ])("the Ed25519 key %s, which has small order with either sign", async point => {
    const negated = Buffer.from(point, "hex");
    negated[31] |= 0x80;
    expect(await verifySolution(point, base)).toEqual([false, false]);
    expect(await verifySolution(negated.toString("hex"), base)).toEqual([false, false]);
  });

  const refused = ["DataError", "ERR_CRYPTO_INVALID_JWK"];
  it.each([
    ["has 16384 bits", 8191n, 0n, ["private", "private"]],
    ["has 16385 bits", 8192n, 0n, refused],
    ["is not the product of its factors", 8191n, 2n, refused],
  ])("a private RSA key whose modulus %s", async (_, exponent, offset, expected) => {
    const encode = (number: bigint) => {
      const hex = number.toString(16);
      return Buffer.from(hex.length % 2 ? "0" + hex : hex, "hex").toString("base64url");
    };
    const factors = [2n ** 8192n + 1n, 2n ** exponent + 1n];
    const [n, p, q] = [factors[0] * factors[1] + offset, ...factors].map(encode);
    const key = { kty: "RSA", n, p, q, e: "AQAB", d: "AQAB", dp: "AQAB", dq: "AQAB", qi: "AQAB" };
    const results = await Promise.allSettled([
      crypto.subtle.importKey("jwk", key, { name: "RSA-PSS", hash: "SHA-256" }, true, ["sign"]),
      Promise.try(() => createPrivateKey({ key, format: "jwk" })),
    ]);
    expect(
      results.map((it, i) => (it.status === "fulfilled" ? it.value.type : it.reason[["name", "code"][i]])),
    ).toEqual(expected);
  });
});

it("an RSA key whose modulus is 0 has empty outputs, and verifies nothing", async () => {
  const { subtle } = crypto;
  const load = (name: string, usage: "encrypt" | "verify") =>
    subtle.importKey("jwk", { kty: "RSA", n: "AAA", e: "AQAB" }, { name, hash: "SHA-1" }, true, [usage]);
  const [data, name] = [new Uint8Array(5), "RSASSA-PKCS1-v1_5"];
  expect((await subtle.encrypt("RSA-OAEP", await load("RSA-OAEP", "encrypt"), data)).byteLength).toBe(0);
  expect(await subtle.verify(name, await load(name, "verify"), new Uint8Array(0), data)).toBe(false);
});

it.concurrent("unwrapKey converts no JWK of a test file that --isolate is done with", async () => {
  using dir = tempDir("webcrypto-isolate", {
    "a.test.js": `
      const { subtle } = crypto;
      const algorithm = { name: "AES-GCM", iv: new Uint8Array(12) };
      const key = await subtle.importKey("raw", new Uint8Array(16), algorithm, true, ["encrypt", "unwrapKey"]);
      // Its conversion throws, which would be uncaught in the next file.
      const wrapped = await subtle.encrypt(algorithm, key, Buffer.from("1"));
      const { promise, resolve } = Promise.withResolvers();
      // Each one starts the next, so one is under way when the file ends.
      const next = error => (console.log(error.name), resolve(), unwrap());
      const unwrap = () => void subtle.unwrapKey("jwk", wrapped, key, algorithm, algorithm, true, ["wrapKey"]).catch(next);
      test("a", () => (unwrap(), promise));
    `,
    "b.test.js": `
      console.log("next file");
      test("b", async () => {
        for (let i = 0; i < 100; i++) await crypto.subtle.digest("SHA-256", new Uint8Array(4096));
      });
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--isolate", "./a.test.js", "./b.test.js"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: expect.stringMatching(/TypeError\nnext file\n$/),
    stderr: expect.stringContaining("2 pass"),
    exitCode: 0,
  });
});

async function runScript(script: string, options?: { cwd?: string; env?: typeof bunEnv }) {
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "pipe", ...options });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// Windows has no Bun.mmap().
it.concurrent.skipIf(isWindows)("a key or a ciphertext that another thread writes is copied first", async () => {
  using dir = tempDir("webcrypto-mapped", { bytes: Buffer.alloc(2048) });
  const script = `
    // Only the last byte changes, so a copy is one of two versions.
    const writer = 'const bytes = Bun.mmap("bytes"); postMessage(0); for (;;) Atomics.xor(bytes, 2047, 1);';
    const worker = new Worker(URL.createObjectURL(new Blob([writer])));
    await new Promise((onmessage, onerror) => Object.assign(worker, { onmessage, onerror }));

    const { subtle } = crypto, kem = "ML-KEM-768", mapped = Bun.mmap("bytes");
    const pair = await subtle.generateKey(kem, false, ["encapsulateBits", "decapsulateBits", "decapsulateKey"]);
    const ciphertext = new Uint8Array((await subtle.encapsulateBits(kem, pair.publicKey)).ciphertext);
    const pkcs8 = Uint8Array.fromHex("302e020100300506032b657004220420".padEnd(96, "1"));
    const show = async it =>
      it instanceof CryptoKey ? JSON.stringify(await subtle.exportKey("jwk", it)) : new Uint8Array(it).toHex();
    for (const [method, input, argumentsFor] of [
      ["importKey", pkcs8, it => ["pkcs8", it, "Ed25519", true, ["sign"]]],
      ["decapsulateBits", ciphertext, it => [kem, pair.privateKey, it]],
      ["decapsulateKey", ciphertext, it => [kem, pair.privateKey, it, "AES-GCM", true, ["encrypt"]]],
    ]) {
      const call = bytes => subtle[method](...argumentsFor(bytes)).then(show);
      const results = new Set([await call(input), await call(input.with(-1, input.at(-1) ^ 1))]);
      const view = mapped.subarray(-input.length);
      view.set(input);
      const deadline = performance.now() + 30_000;
      for (let changes = 0, last; changes < 20; ) {
        if (performance.now() > deadline) throw new Error(method + " saw only " + changes + " changes");
        const result = await call(view);
        changes += result !== last;
        results.add((last = result));
      }
      console.log(method, results.size);
    }
    await worker.terminate();
  `;
  expect(await runScript(script, { cwd: String(dir) })).toEqual({
    stdout: "importKey 2\ndecapsulateBits 2\ndecapsulateKey 2\n",
    stderr: "",
    exitCode: 0,
  });
});

it.concurrent("a short result does not hold the memory of a long input", async () => {
  const script = `
    const jwk = { kty: "RSA", n: "AAA", e: "AQAB" }, algorithm = { name: "RSA-OAEP", hash: "SHA-1" };
    const key = await crypto.subtle.importKey("jwk", jwk, algorithm, true, ["encrypt"]);
    const data = Buffer.alloc(4 << 20, 1);
    globalThis.results = [await crypto.subtle.encrypt(algorithm, key, data)];
    Bun.gc(true);
    const before = process.memoryUsage.rss();
    for (let i = 0; i < 64; i++) results.push(await crypto.subtle.encrypt(algorithm, key, data));
    Bun.gc(true);
    console.log(JSON.stringify({ deltaMiB: (process.memoryUsage.rss() - before) / 2 ** 20 }));
  `;
  // The inputs come to 256 MiB.
  await expectRssDeltaBelow(["-e", script], { release: 64, debug: 96 });
});

// Only ASAN can be told to refuse an allocation.
function envWithMaxAllocation(mebibytes: number) {
  const limit = `allocator_may_return_null=1:max_allocation_size_mb=${mebibytes}:detect_leaks=0`;
  return { ...bunEnv, ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, limit].filter(Boolean).join(":") };
}

describe.concurrent.skipIf(!isASAN)("when no allocation can exceed 4 MiB", () => {
  const env = envWithMaxAllocation(4);

  it("supports() answers for an operation that is longer than that in UTF-8", async () => {
    const script = `console.log(SubtleCrypto.supports(Buffer.alloc(3 << 20, 0xe9).toString("latin1"), "SHA-1"));`;
    expect(await runScript(script, { env })).toEqual({ stdout: "false\n", stderr: "", exitCode: 0 });
  });

  it("supports() throws for a name whose parts cannot be joined", async () => {
    const script = `
      const half = Buffer.alloc(3 << 20, "a").toString("latin1");
      try {
        console.log(SubtleCrypto.supports("digest", half + half));
      } catch (error) {
        console.log(String(error));
      }
    `;
    // JavaScriptCore has its own allocator otherwise.
    expect(await runScript(script, { env: { ...env, Malloc: "1" } })).toEqual({
      stdout: "RangeError: Out of memory\n",
      stderr: expect.stringContaining("failed to allocate"),
      exitCode: 0,
    });
  });

  it("deriveKey() rejects a salt that cannot be copied", async () => {
    const script = `
      const salt = new WebAssembly.Memory({ initial: 80 }).buffer;
      const base = await crypto.subtle.importKey("raw", new Uint8Array(8), "PBKDF2", false, ["deriveKey"]);
      const algorithm = { name: "PBKDF2", hash: "SHA-256", iterations: 1, salt };
      const key = crypto.subtle.deriveKey(algorithm, base, { name: "AES-GCM", length: 128 }, false, ["encrypt"]);
      key.catch(error => console.log(String(error)));
    `;
    expect(await runScript(script, { env })).toEqual({
      stdout: "OperationError: Input data is too large\n",
      stderr: expect.stringContaining("failed to allocate 0x500000 bytes"),
      exitCode: 0,
    });
  });

  it("importKey() rejects a key_ops that repeats itself and is too long to sort", async () => {
    const script = `
      const jwk = { kty: "oct", k: "AQID", key_ops: new Array(263_000).fill("x") };
      const key = crypto.subtle.importKey("jwk", jwk, { name: "HMAC", hash: "SHA-1" }, true, ["sign"]);
      key.catch(error => console.log(String(error)));
    `;
    expect(await runScript(script, { env })).toEqual({
      stdout: "DataError: Duplicate key operation\n",
      stderr: "",
      exitCode: 0,
    });
  });
});

describe.concurrent("the promise of a ShadowRealm settles", () => {
  it("when a disposed Bun.ModuleGraph calls into the realm", async () => {
    const script = `
      function statuses() {
        const key = crypto.subtle.importKey("raw", new Uint8Array(16), "AES-GCM", true, ["encrypt"]);
        const promises = [key, crypto.subtle.digest("unknown", new Uint8Array(1)), crypto.subtle.digest()];
        return promises.map(it => (it.catch(() => {}), Bun.peek.status(it))).join();
      }
      const statusesInRealm = new ShadowRealm().evaluate("(" + statuses + ")");
      const graph = new Bun.ModuleGraph();
      console.log(...graph.run(() => (graph.dispose(), [statusesInRealm(), statuses()])));
    `;
    expect(await runScript(script)).toEqual({
      stdout: "fulfilled,rejected,rejected pending,pending,pending\n",
      stderr: "",
      exitCode: 0,
    });
  });

  it("when nothing else refers to the realm", async () => {
    const script = `
      const source = 'void crypto.subtle.digest("SHA-256", new Uint8Array(8)).then(it => console.log(it.byteLength))';
      for (let i = 0; i < 3; i++) new ShadowRealm().evaluate(source);
      Bun.gc(true);
    `;
    expect(await runScript(script)).toEqual({ stdout: "32\n32\n32\n", stderr: "", exitCode: 0 });
  });
});

describe.concurrent("a failure rejects no promise of a Bun.ModuleGraph", () => {
  const prelude = `
    const { subtle } = crypto, gcm = { name: "AES-GCM", iv: new Uint8Array(12) };
    const key = await subtle.importKey("raw", new Uint8Array(16), gcm, true, ["encrypt", "unwrapKey"]);
    const noKey = Buffer.from("1"), wrapped = await subtle.encrypt(gcm, key, noKey);
    const graph = new Bun.ModuleGraph();
  `;

  it.each([
    ["importKey", `"spki", noKey`],
    ["unwrapKey", `"spki", wrapped, key, gcm`],
  ])("that a setter disposes while %s makes the error", async (method, data) => {
    const script = `${prelude}
      Object.defineProperty(Error.prototype, "library", { set: () => (console.log("setter"), graph.dispose()) });
      const promise = graph.run(() => subtle.${method}(${data}, "ML-DSA-44", true, []));
      process.on("exit", () => console.log(Bun.peek.status(promise)));
    `;
    expect(await runScript(script)).toEqual({ stdout: "setter\npending\n", stderr: "", exitCode: 0 });
  });

  it("that is disposed before unwrapKey converts the JWK, and is not uncaught", async () => {
    const script = `${prelude}
      process.on("uncaughtException", error => console.log("uncaught", error.name));
      const unwrap = () =>
        subtle.unwrapKey("jwk", wrapped, key, gcm, gcm, true, ["encrypt"]).catch(error => console.log(error.name));
      await graph.run(unwrap);
      graph.run(unwrap);
      graph.dispose();
    `;
    expect(await runScript(script)).toEqual({ stdout: "TypeError\n", stderr: "", exitCode: 0 });
  });
});

describe("the JSON of a wrapped JWK", () => {
  const { subtle } = crypto;
  const gcm = { name: "AES-GCM", iv: new Uint8Array(12) };
  const hmac = { name: "HMAC", hash: "SHA-256" };
  const wrappingKey = () =>
    subtle.importKey("raw", new Uint8Array(16), gcm, false, ["encrypt", "decrypt", "wrapKey", "unwrapKey"]);
  async function unwrap(json: string) {
    const key = await wrappingKey();
    const wrapped = await subtle.encrypt(gcm, key, Buffer.from(json, "latin1"));
    return subtle.unwrapKey("jwk", wrapped, key, gcm, hmac, true, ["sign"]);
  }
  const outcome = (promise: Promise<CryptoKey>) =>
    promise.then(
      key => subtle.exportKey("jwk", key),
      error => `${error.name} ${error.code} ${error.message}`,
    );

  it.concurrent.each(["AES-GCM", "AES-KW"])("is not shown to anything that objects inherit, with %s", async name => {
    const script = `
      const { subtle } = crypto, algorithm = { name: "${name}", iv: new Uint8Array(12) };
      const hmac = { name: "HMAC", hash: "SHA-256" }, usages = new Set(["sign"]);
      const kek = await subtle.importKey("raw", new Uint8Array(16), algorithm, false, ["wrapKey", "unwrapKey"]);
      const json = '{"kty":"oct","k":["AQID"],"x":{},"key_ops":["sign"],"oth":[{"d":"AQ","r":"AQ","t":"AQ"}]}';
      const key = await subtle.importKey("raw", Buffer.from(json.padEnd(96)), hmac, true, usages);
      const wrapped = await subtle.wrapKey("raw", key, kek, algorithm);

      let seen = "";
      function spy(object, name) {
        const value = object[name];
        Object.defineProperty(object, name, { get: () => ((seen += " " + String(name)), value) });
      }
      for (const name of ["alg", "crv", "d", "ext", "use", "toJSON", "toString", Symbol.toPrimitive])
        spy(Object.prototype, name);
      spy(Array.prototype, "join");
      spy(Array.prototype, Symbol.iterator);

      seen = "unwrapKey:";
      await subtle.unwrapKey("jwk", wrapped, kek, algorithm, hmac, false, usages);
      seen += "\\nwrapKey:";
      await subtle.wrapKey("jwk", key, kek, algorithm);
      seen += "\\nimportKey:";
      await subtle.importKey("jwk", { kty: "oct", k: "AQID" }, hmac, false, usages);
      console.log(seen);
    `;
    expect(await runScript(script)).toEqual({
      stdout: "unwrapKey:\nwrapKey:\nimportKey: alg crv d ext use\n",
      stderr: "",
      exitCode: 0,
    });
  });

  it.each([
    hmac,
    { name: "RSA-PSS", hash: "SHA-256", modulusLength: 1024, publicExponent: new Uint8Array([1, 0, 1]) },
    { name: "ECDSA", namedCurve: "P-256" },
    { name: "Ed25519" },
    { name: "ML-DSA-44" },
  ])("is what JSON.stringify makes of a $name key", async algorithm => {
    const kek = await wrappingKey();
    const made = await subtle.generateKey(algorithm, true, algorithm === hmac ? ["sign", "verify"] : ["sign"]);
    for (const key of "privateKey" in made ? [made.privateKey, made.publicKey] : [made]) {
      const [jwk, wrapped] = [await subtle.exportKey("jwk", key), await subtle.wrapKey("jwk", key, kek, gcm)];
      expect(Buffer.from(await subtle.decrypt(gcm, kek, wrapped)).toString()).toBe(JSON.stringify(jwk));
      expect(await outcome(subtle.unwrapKey("jwk", wrapped, kek, gcm, algorithm, true, key.usages))).toEqual(jwk);
    }
  });

  const withMember = (member: string) => `{"kty":"oct","k":"AQID",${member}}`;
  it.each([
    ...["null", "1", '"k"', "true", "[]", '["kty","oct","k","AQID"]', "{}"],
    ' \t\r\n{ "kty" : "oct" , "k" : "AQID" , "key_ops" : [ "sign" , "verify" ] , "ext" : true } \n',
    ...[
      ...['"k":"BAUG"', '"\\u006b":"B\\u0041UG"', '"k":"\\u0141QID"', '"k":"AQ\\nID"', '"kty":"\\u016fct"', '"k":""'],
      ...['"k":null', '"k":true', '"k":12.34e2', '"k":[ ["BAUG"] ]', '"k":[null]', '"k":["AQ","ID"]', '"k":{}'],
      ...['"x":{"toString":1}', '"x":[{"valueOf":1}]', '"__proto__":{"use":"enc"}'],
      ...['"kid":"\xe9\\\\","k":"BAUG"', '"kid":"\\",\\"k\\":\\""', '"x5c":[{"k":"]}"},[]],"k":"BAUG"'],
      ...["false", "null", "-0.0", "1e-999", '""', "1", '"false"', "[]"].map(it => `"ext":${it}`),
      ...["[]", "{}", "null", '"sign"', '["sign","\\u0073ign"]', '["sign",1,"1"]'].map(it => `"key_ops":${it}`),
      ...['"key_ops":["sign",[1,[],null],"1,,"]', '"key_ops":["sign",{},"[object Object]"]'],
      '"key_ops":["sign","\\b\\f\\n\\r\\t\\/","\\u0008\\u000c\\u000A\\u000d\\u0009/"]',
      ...["[]", "[1]", "[null]", '[{"d":1,"r":1}]', '[{"d":1,"r":1,"t":1}]'].map(it => `"oth":${it}`),
    ].map(withMember),
  ])("is read as JSON.parse reads %j", async json => {
    expect(await outcome(unwrap(json))).toEqual(
      await outcome(subtle.importKey("jwk", JSON.parse(json), hmac, true, ["sign"])),
    );
  });

  it.each(["", "{", "{}{}", ...["", '"x":01', "'x':1", '"x":"\\x41"', '"x":"\n"', '"x":[}'].map(withMember)])(
    "is refused if it is %j",
    async json => {
      expect(await outcome(unwrap(json))).toBe("DataError 0 WrappedKey cannot be converted to a JSON object");
    },
  );

  it("can be nested deeply", async () => {
    const nested = `${Buffer.alloc(100_000, "[")}${Buffer.alloc(100_000, "]")}`;
    expect(await outcome(unwrap(withMember(`"other":${nested}`)))).toMatchObject({ k: "AQID" });
  });

  it.concurrent.skipIf(!isASAN)("is refused if there is no memory for its depth", async () => {
    const script = `
      const { subtle } = crypto, gcm = { name: "AES-GCM", iv: new Uint8Array(12) };
      const key = await subtle.importKey("raw", new Uint8Array(16), gcm, false, ["encrypt", "unwrapKey"]);
      const wrapped = await subtle.encrypt(gcm, key, Buffer.alloc((4 << 20) + 1, "["));
      await subtle.unwrapKey("jwk", wrapped, key, gcm, gcm, true, ["encrypt"]).catch(error => console.log(String(error)));
    `;
    expect(await runScript(script, { env: envWithMaxAllocation(6) })).toEqual({
      stdout: "RangeError: Out of memory\n",
      stderr: expect.stringContaining("failed to allocate 0x800000 bytes"),
      exitCode: 0,
    });
  });
});

it("node:crypto zeroes no buffer that a script has passed", () => {
  const secret = Buffer.alloc(32, 1);
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ format: "pem", type: "pkcs8", cipher: "aes-128-cbc", passphrase: secret });
  const key = Buffer.from(pem);
  createPrivateKey({ key, passphrase: secret });
  createSecretKey(secret);
  hkdfSync("sha256", secret, "", "", 16);
  createECDH("prime256v1").setPrivateKey(secret);
  createDiffieHellman(Buffer.from([23])).setPrivateKey(secret);
  expect([secret, key]).toEqual([Buffer.alloc(32, 1), Buffer.from(pem)]);
});

it.each(["base64", "base64url"] as const)("node:crypto decodes a key in 16-bit %s as Buffer.from does", encoding => {
  for (const text of ["\u0141QID", "AQID+/-_\u3000", "AQ\u013dID", " AQ\nI\u1234\ud800"])
    expect(createSecretKey(text, encoding).export()).toEqual(Buffer.from(text, encoding));
});

// The allocator of a debug build overwrites what is freed.
describe.concurrent.skipIf(isDebug && !isASAN)("Buffer.allocUnsafeSlow()", () => {
  const { subtle } = crypto;
  const gcm = { name: "AES-GCM", iv: new Uint8Array(12) };
  let env = bunEnv;
  if (isASAN) {
    // JavaScriptCore and Rust share one allocator, which reuses a block at once and as it is.
    env = { ...withoutAsanQuarantine(bunEnv), Malloc: "1" };
    env.ASAN_OPTIONS += ":max_malloc_fill_size=0:detect_leaks=0";
  }
  let rsaPair: Promise<CryptoKeyPair>;

  async function findsKey(operation: string, format: "raw" | "pkcs8" | "jwk", length = 1500) {
    const algorithm = { name: format === "pkcs8" ? "RSA-PSS" : "HMAC", hash: "SHA-256" };
    const rsa = { ...algorithm, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
    const ascii = Buffer.from(crypto.getRandomValues(Buffer.alloc(length / 2)).toString("hex"));
    const key =
      format === "pkcs8"
        ? (await (rsaPair ??= subtle.generateKey(rsa, true, ["sign"]))).privateKey
        : await subtle.importKey("raw", ascii, algorithm, true, ["sign"]);
    const wrappingKey = await subtle.importKey("raw", new Uint8Array(16), gcm, false, ["wrapKey"]);
    const wrapped = Buffer.from(await subtle.wrapKey(format, key, wrappingKey, gcm)).toString("hex");
    const bytes = format === "pkcs8" ? Buffer.from(await subtle.exportKey(format, key)) : ascii;

    const input = JSON.stringify({ operation, algorithm, format, wrapped, hex: bytes.toString("hex") });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--no-deprecation", join(import.meta.dir, "freed-memory-fixture.js"), input],
      env,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.bytes(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });

    const { p, k } = await subtle.exportKey("jwk", key);
    // A hardened allocator overwrites the start of a block, and a buffer can be shorter than its block.
    const middle = (it: Buffer) => it.subarray(it.length >> 1).subarray(0, 32);
    const needles: (Buffer | string)[] = [Buffer.from((p ?? k)!, "base64url"), Buffer.from((p ?? k)!)].map(middle);
    if (format === "pkcs8")
      needles.push(`${KeyObject.from(key).export({ type: format, format: "pem" })}`.split("\n")[14]);
    const memory = Buffer.from(stdout.buffer, stdout.byteOffset, stdout.length);
    return needles.some(it => memory.includes(it));
  }

  // Shows that the tests below can fail.
  it("has a key that a script has exported and dropped", async () => {
    expect(await findsKey("exportKey", "raw")).toBe(true);
  });

  it.each([
    ["structuredClone", "pkcs8"],
    ["structuredClone that grows", "pkcs8"],
    ["structuredClone that throws", "pkcs8"],
    ["serialize that grows and throws", "pkcs8"],
    ["structuredClone of a KeyObject", "pkcs8"],
    ["MessageChannel", "pkcs8"],
    ["BroadcastChannel", "pkcs8"],
    ["wrapKey", "raw"],
    ["unwrapKey", "jwk"],
    ["deriveKey that is refused", "raw"],
    ["createHmac", "raw"],
    ["KeyObject.export", "raw"],
    ["createSecretKey", "raw"],
    ["hkdfSync", "raw"],
    ["a passphrase", "raw"],
    ["ECDH.setPrivateKey", "raw"],
    ["DiffieHellman.setPrivateKey", "raw"],
    ["createPrivateKey of PEM", "raw"],
    ["createPrivateKey of DER", "pkcs8"],
    ["createPrivateKey of an RSA JWK", "raw"],
    ["createPrivateKey of an OKP JWK", "raw"],
  ] as const)("has nothing of the key after %s", async (operation, format) => {
    expect(await findsKey(operation, format)).toBe(false);
  });

  it.each([
    "createSecretKey of a 16-bit string",
    "createPrivateKey of a 16-bit string",
    "createPrivateKey of a JWK with a 16-bit string",
    "setPrivateKey of a 16-bit string",
    "pbkdf2 of bytes",
    "pbkdf2Sync of a 16-bit string",
    "scrypt of a 16-bit string",
    "scryptSync of a 16-bit string",
    "argon2 of bytes",
    "argon2 of a string",
    "argon2Sync of a 16-bit string",
    "Bun.password.hash",
    "Bun.password.hashSync",
    "Bun.password.verify",
    "Bun.password.verifySync",
    "transformSync",
  ])("has nothing of the key after %s", async operation => {
    expect(await findsKey(operation, "raw")).toBe(false);
  });

  it("has nothing of the blocks of argon2", async () => {
    const script = `
      import { argon2Sync, hash } from "node:crypto";
      const parameters = { message: "a", nonce: "12345678", parallelism: 1, tagLength: 64, memory: 8, passes: 1 };
      const tag = argon2Sync("argon2id", parameters).toString("hex");
      const buffers = Array.from({ length: 64 }, () => Buffer.allocUnsafeSlow(8192));
      // RFC 9106, section 3.2, step 8.
      const tagOf = it => hash("blake2b512", Buffer.concat([Buffer.from([64, 0, 0, 0]), it.subarray(-1024)]));
      console.log(buffers.map(tagOf).includes(tag));
    `;
    expect(await runScript(script, { env })).toEqual({ stdout: "false\n", stderr: "", exitCode: 0 });
  });

  // The pipe of Windows has frames and buffers of its own.
  it.skipIf(isWindows).each(["sending over IPC", "queueing for IPC", "receiving over IPC"])(
    "has nothing of the key after %s",
    async operation => {
      expect(await findsKey(operation, "raw")).toBe(false);
    },
  );

  it("has nothing of a long key after structuredClone", async () => {
    expect(await findsKey("structuredClone", "raw", 5000)).toBe(false);
  });

  it("has nothing of a short key after a queue of messages has grown", async () => {
    expect(await findsKey("a queue of messages", "raw", 32)).toBe(false);
  });
});
