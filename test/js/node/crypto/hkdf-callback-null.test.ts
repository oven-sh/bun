import { expect, jest, test } from "bun:test";
import "harness";
import crypto from "node:crypto";

// Test that callback receives null (not undefined) for error on success
// https://github.com/oven-sh/bun/issues/23211
test("crypto.hkdf callback should pass null (not undefined) on success", async () => {
  const secret = new Uint8Array([7, 158, 216, 197, 25, 77, 201, 5, 73, 119]);
  const salt = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]);
  const info = new Uint8Array([67, 111, 109, 112, 114, 101, 115, 115, 101, 100]);
  const length = 8;

  const promise = new Promise((resolve, reject) => {
    crypto.hkdf("sha256", secret, salt, info, length, (error, key) => {
      // Node.js passes null for error on success, not undefined
      expect(error).toBeNull();
      expect(error).not.toBeUndefined();
      expect(key).toBeInstanceOf(ArrayBuffer);
      resolve(true);
    });
  });

  await promise;
});

test("crypto.hkdfSync only accepts a secret KeyObject as ikm", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");

  expect(() => crypto.hkdfSync("sha256", publicKey, "salt", "info", 16)).toThrowWithCode(
    TypeError,
    "ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE",
  );
  expect(() => crypto.hkdfSync("sha256", publicKey, "salt", "info", 16)).toThrow(
    "Invalid key object type public, expected secret.",
  );

  expect(() => crypto.hkdfSync("sha256", privateKey, "salt", "info", 16)).toThrowWithCode(
    TypeError,
    "ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE",
  );
  expect(() => crypto.hkdfSync("sha256", privateKey, "salt", "info", 16)).toThrow(
    "Invalid key object type private, expected secret.",
  );

  expect(crypto.hkdfSync("sha256", crypto.createSecretKey(Buffer.alloc(32, 7)), "salt", "info", 16)).toBeInstanceOf(
    ArrayBuffer,
  );
});

test("crypto.hkdf only accepts a secret KeyObject as ikm", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const callback = jest.fn();

  expect(() => crypto.hkdf("sha256", publicKey, "salt", "info", 16, callback)).toThrowWithCode(
    TypeError,
    "ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE",
  );
  expect(() => crypto.hkdf("sha256", publicKey, "salt", "info", 16, callback)).toThrow(
    "Invalid key object type public, expected secret.",
  );

  expect(() => crypto.hkdf("sha256", privateKey, "salt", "info", 16, callback)).toThrowWithCode(
    TypeError,
    "ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE",
  );
  expect(() => crypto.hkdf("sha256", privateKey, "salt", "info", 16, callback)).toThrow(
    "Invalid key object type private, expected secret.",
  );

  expect(callback).toHaveBeenCalledTimes(0);
});

test("crypto.hkdf checks the callback before it looks the digest up", () => {
  // @ts-expect-error
  expect(() => crypto.hkdf("nope", "a", "", "", 10)).toThrow(
    expect.objectContaining({
      name: "TypeError",
      code: "ERR_INVALID_ARG_TYPE",
      message: 'The "callback" argument must be of type function. Received undefined',
    }),
  );
});
