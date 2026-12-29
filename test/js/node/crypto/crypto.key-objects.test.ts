"use strict";

import { describe, expect, it, test } from "bun:test";
import {
  type AsymmetricKeyType,
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  createSecretKey,
  createSign,
  createVerify,
  diffieHellman,
  generateKey,
  generateKeyPair,
  generateKeyPairSync,
  generateKeySync,
  getDiffieHellman,
  type JsonWebKey,
  type JsonWebKeyInput,
  KeyObject,
  privateDecrypt,
  privateEncrypt,
  publicDecrypt,
  publicEncrypt,
  type PublicKeyInput,
  randomBytes,
  sign,
  verify,
} from "crypto";
import fs from "fs";
import { bunEnv, bunExe, bunRun, isASAN, isDebug, isWindows, tempDir } from "harness";
import { totalmem } from "node:os";
import { createContext, runInContext, runInThisContext, Script } from "node:vm";
import path from "path";
import { promisify } from "util";

function readFile(...args: [path: string, encoding: BufferEncoding]) {
  const result = fs.readFileSync(...args);

  if (isWindows) {
    return result.replace(/\r\n/g, "\n");
  }

  return result;
}

const publicPem = readFile(path.join(import.meta.dir, "fixtures", "rsa_public.pem"), "ascii");
const privatePem = readFile(path.join(import.meta.dir, "fixtures", "rsa_private.pem"), "ascii");
const privateEncryptedPem = readFile(path.join(import.meta.dir, "fixtures", "rsa_private_encrypted.pem"), "ascii");
const ecPrivatePem = readFile(path.join(import.meta.dir, "fixtures", "ec_p256_private.pem"), "ascii");
const ecPrivateKey = createPrivateKey(ecPrivatePem);
const ecPublicKey = createPublicKey(ecPrivateKey);

// Constructs a regular expression for a PEM-encoded key with the given label.
function getRegExpForPEM(label: string, cipher?: string) {
  const head = `\\-\\-\\-\\-\\-BEGIN ${label}\\-\\-\\-\\-\\-`;
  const rfc1421Header = cipher == null ? "" : `\nProc-Type: 4,ENCRYPTED\nDEK-Info: ${cipher},[^\n]+\n`;
  const body = "([a-zA-Z0-9\\+/=]{64}\n)*[a-zA-Z0-9\\+/=]{1,64}";
  const end = `\\-\\-\\-\\-\\-END ${label}\\-\\-\\-\\-\\-`;
  return new RegExp(`^${head}${rfc1421Header}\n${body}\n${end}\n$`);
}
const pkcs1PubExp = getRegExpForPEM("RSA PUBLIC KEY");
const pkcs1PrivExp = getRegExpForPEM("RSA PRIVATE KEY");
const pkcs1EncExp = (cipher: string) => getRegExpForPEM("RSA PRIVATE KEY", cipher);
const spkiExp = getRegExpForPEM("PUBLIC KEY");
const pkcs8Exp = getRegExpForPEM("PRIVATE KEY");
const pkcs8EncExp = getRegExpForPEM("ENCRYPTED PRIVATE KEY");
const sec1Exp = getRegExpForPEM("EC PRIVATE KEY");
const sec1EncExp = (cipher: string) => getRegExpForPEM("EC PRIVATE KEY", cipher);

// Asserts that the size of the given key (in chars or bytes) is within 10% of
// the expected size.
function assertApproximateSize(key: any, expectedSize: number) {
  const min = Math.floor(0.9 * expectedSize);
  const max = Math.ceil(1.1 * expectedSize);
  expect(key.length).toBeGreaterThanOrEqual(min);
  expect(key.length).toBeLessThanOrEqual(max);
}
// Tests that a key pair can be used for encryption / decryption.
function testEncryptDecrypt(publicKey: any, privateKey: any) {
  const message = "Hello Node.js world!";
  const plaintext = Buffer.from(message, "utf8");
  for (const key of [publicKey, privateKey]) {
    const ciphertext = publicEncrypt(key, plaintext);
    const received = privateDecrypt(privateKey, ciphertext);
    expect(received.toString("utf8")).toEqual(message);
  }
}

// Tests that a key pair can be used for signing / verification.
function testSignVerify(publicKey: any, privateKey: any) {
  const message = Buffer.from("Hello Node.js world!");

  function oldSign(algo: string, data: string | Buffer, key: any) {
    return createSign(algo).update(data).sign(key);
  }

  function oldVerify(algo: string, data: string | Buffer, key: any, signature: any) {
    return createVerify(algo).update(data).verify(key, signature);
  }

  for (const signFn of [sign, oldSign]) {
    const signature = signFn("SHA256", message, privateKey);
    for (const verifyFn of [verify, oldVerify]) {
      for (const key of [publicKey, privateKey]) {
        const okay = verifyFn("SHA256", message, key, signature);
        expect(okay).toBeTrue();
      }
    }
  }
}

describe("crypto.KeyObjects", () => {
  test("Attempting to create a key using other than CryptoKey should throw", async () => {
    // @ts-expect-error
    expect(() => new KeyObject("secret", "")).toThrow();
    // @ts-expect-error
    expect(() => new KeyObject("secret")).toThrow();
    // @ts-expect-error
    expect(() => KeyObject.from("invalid_key")).toThrow();
  });
  test("basics of createSecretKey should work", async () => {
    const keybuf = randomBytes(32);
    const key = createSecretKey(keybuf);
    expect(key.type).toBe("secret");
    expect(key.toString()).toBe("[object KeyObject]");
    expect(key.symmetricKeySize).toBe(32);
    expect(key.asymmetricKeyType).toBe(undefined);
    expect(key.asymmetricKeyDetails).toBe(undefined);

    const exportedKey = key.export();
    expect(keybuf).toEqual(exportedKey);

    const plaintext = Buffer.from("Hello world", "utf8");

    const cipher = createCipheriv("aes-256-ecb", key, null);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);

    const decipher = createDecipheriv("aes-256-ecb", key, null);
    const deciphered = Buffer.concat([decipher.update(ciphertext), decipher.final()]);

    expect(plaintext).toEqual(deciphered);
  });

  test("key objects have Node's class hierarchy", () => {
    const classesOf = (key: KeyObject) => {
      const names: string[] = [];
      for (let Class = key.constructor; Class !== Function.prototype; Class = Object.getPrototypeOf(Class)) {
        names.push(Class.name);
      }
      return names;
    };
    expect(classesOf(ecPrivateKey)).toEqual(["PrivateKeyObject", "AsymmetricKeyObject", "KeyObject"]);
    expect(classesOf(ecPublicKey)).toEqual(["PublicKeyObject", "AsymmetricKeyObject", "KeyObject"]);
    expect(classesOf(createSecretKey(Buffer.alloc(16)))).toEqual(["SecretKeyObject", "KeyObject"]);
  });

  test("DEP0203 is emitted even if the CryptoKey is then rejected", async () => {
    const script = `
      process.on("warning", warning => console.log(warning.code));
      const { publicKey } = await crypto.subtle.generateKey("X25519", false, ["deriveBits"]);
      try { require("node:crypto").createHmac("sha256", publicKey); } catch (error) { console.log(error.code); }
    `;
    // The warning is emitted, but not printed.
    expect(await bunRun(["-e", script], { NODE_NO_WARNINGS: "1" })).toSpawn(
      "ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE\nDEP0203",
    );
  });

  test("Passing an existing public key object to createPublicKey should throw", async () => {
    // Passing an existing public key object to createPublicKey should throw.
    const publicKey = createPublicKey(publicPem);
    expect(() => createPublicKey(publicKey)).toThrow();

    // Constructing a private key from a public key should be impossible, even
    // if the public key was derived from a private key.
    // @ts-expect-error
    expect(() => createPrivateKey(createPublicKey(privatePem))).toThrow();

    // Similarly, passing an existing private key object to createPrivateKey
    // should throw.
    const privateKey = createPrivateKey(privatePem);
    // @ts-expect-error
    expect(() => createPrivateKey(privateKey)).toThrow();
  });

  test("basics should work", async () => {
    const jwk = {
      e: "AQAB",
      n:
        "t9xYiIonscC3vz_A2ceR7KhZZlDu_5bye53nCVTcKnWd2seY6UAdKersX6njr83Dd5OVe" +
        "1BW_wJvp5EjWTAGYbFswlNmeD44edEGM939B6Lq-_8iBkrTi8mGN4YCytivE24YI0D4XZ" +
        "MPfkLSpab2y_Hy4DjQKBq1ThZ0UBnK-9IhX37Ju_ZoGYSlTIGIhzyaiYBh7wrZBoPczIE" +
        "u6et_kN2VnnbRUtkYTF97ggcv5h-hDpUQjQW0ZgOMcTc8n-RkGpIt0_iM_bTjI3Tz_gsF" +
        "di6hHcpZgbopPL630296iByyigQCPJVzdusFrQN5DeC-zT_nGypQkZanLb4ZspSx9Q",
      d:
        "ktnq2LvIMqBj4txP82IEOorIRQGVsw1khbm8A-cEpuEkgM71Yi_0WzupKktucUeevQ5i0" +
        "Yh8w9e1SJiTLDRAlJz66kdky9uejiWWl6zR4dyNZVMFYRM43ijLC-P8rPne9Fz16IqHFW" +
        "5VbJqA1xCBhKmuPMsD71RNxZ4Hrsa7Kt_xglQTYsLbdGIwDmcZihId9VGXRzvmCPsDRf2" +
        "fCkAj7HDeRxpUdEiEDpajADc-PWikra3r3b40tVHKWm8wxJLivOIN7GiYXKQIW6RhZgH-" +
        "Rk45JIRNKxNagxdeXUqqyhnwhbTo1Hite0iBDexN9tgoZk0XmdYWBn6ElXHRZ7VCDQ",
      p:
        "8UovlB4nrBm7xH-u7XXBMbqxADQm5vaEZxw9eluc-tP7cIAI4sglMIvL_FMpbd2pEeP_B" +
        "kR76NTDzzDuPAZvUGRavgEjy0O9j2NAs_WPK4tZF-vFdunhnSh4EHAF4Ij9kbsUi90NOp" +
        "bGfVqPdOaHqzgHKoR23Cuusk9wFQ2XTV8",
      q:
        "wxHdEYT9xrpfrHPqSBQPpO0dWGKJEkrWOb-76rSfuL8wGR4OBNmQdhLuU9zTIh22pog-X" +
        "PnLPAecC-4yu_wtJ2SPCKiKDbJBre0CKPyRfGqzvA3njXwMxXazU4kGs-2Fg-xu_iKbaI" +
        "jxXrclBLhkxhBtySrwAFhxxOk6fFcPLSs",
      dp:
        "qS_Mdr5CMRGGMH0bKhPUWEtAixUGZhJaunX5wY71Xoc_Gh4cnO-b7BNJ_-5L8WZog0vr" +
        "6PgiLhrqBaCYm2wjpyoG2o2wDHm-NAlzN_wp3G2EFhrSxdOux-S1c0kpRcyoiAO2n29rN" +
        "Da-jOzwBBcU8ACEPdLOCQl0IEFFJO33tl8",
      dq:
        "WAziKpxLKL7LnL4dzDcx8JIPIuwnTxh0plCDdCffyLaT8WJ9lXbXHFTjOvt8WfPrlDP_" +
        "Ylxmfkw5BbGZOP1VLGjZn2DkH9aMiwNmbDXFPdG0G3hzQovx_9fajiRV4DWghLHeT9wzJ" +
        "fZabRRiI0VQR472300AVEeX4vgbrDBn600",
      qi:
        "k7czBCT9rHn_PNwCa17hlTy88C4vXkwbz83Oa-aX5L4e5gw5lhcR2ZuZHLb2r6oMt9rl" +
        "D7EIDItSs-u21LOXWPTAlazdnpYUyw_CzogM_PN-qNwMRXn5uXFFhmlP2mVg2EdELTahX" +
        "ch8kWqHaCSX53yvqCtRKu_j76V31TfQZGM",
      kty: "RSA",
    };
    const publicJwk = { kty: jwk.kty, e: jwk.e, n: jwk.n };

    const publicKey = createPublicKey(publicPem);
    expect(publicKey.type).toBe("public");
    expect(publicKey.toString()).toBe("[object KeyObject]");
    expect(publicKey.asymmetricKeyType).toBe("rsa");
    expect(publicKey.symmetricKeySize).toBe(undefined);

    const privateKey = createPrivateKey(privatePem);
    expect(privateKey.type).toBe("private");
    expect(privateKey.toString()).toBe("[object KeyObject]");
    expect(privateKey.asymmetricKeyType).toBe("rsa");
    expect(privateKey.symmetricKeySize).toBe(undefined);

    // It should be possible to derive a public key from a private key.
    const derivedPublicKey = createPublicKey(privateKey);
    expect(derivedPublicKey.type).toBe("public");
    expect(derivedPublicKey.toString()).toBe("[object KeyObject]");
    expect(derivedPublicKey.asymmetricKeyType).toBe("rsa");
    expect(derivedPublicKey.symmetricKeySize).toBe(undefined);

    const publicKeyFromJwk = createPublicKey({ key: publicJwk, format: "jwk" });
    expect(publicKeyFromJwk.type).toBe("public");
    expect(publicKeyFromJwk.toString()).toBe("[object KeyObject]");
    expect(publicKeyFromJwk.asymmetricKeyType).toBe("rsa");
    expect(publicKeyFromJwk.symmetricKeySize).toBe(undefined);

    const privateKeyFromJwk = createPrivateKey({ key: jwk, format: "jwk" });
    expect(privateKeyFromJwk.type).toBe("private");
    expect(privateKeyFromJwk.toString()).toBe("[object KeyObject]");
    expect(privateKeyFromJwk.asymmetricKeyType).toBe("rsa");
    expect(privateKeyFromJwk.symmetricKeySize).toBe(undefined);

    // It should also be possible to import an encrypted private key as a public
    // key.
    const decryptedKey = createPublicKey({
      key: privateKey.export({
        type: "pkcs8",
        format: "pem",
        passphrase: Buffer.from("123"),
        cipher: "aes-128-cbc",
      }),
      format: "pem",
      passphrase: "123", // this is not documented, but it works
    } as PublicKeyInput);
    expect(decryptedKey.type).toBe("public");
    expect(decryptedKey.asymmetricKeyType).toBe("rsa");

    // Exporting the key using JWK should not work since this format does not
    // support key encryption
    expect(() => {
      privateKey.export({ format: "jwk", passphrase: "secret" });
    }).toThrow();

    // Test exporting with an invalid options object, this should throw.
    for (const opt of [undefined, null, "foo", 0, NaN]) {
      // @ts-expect-error
      expect(() => publicKey.export(opt)).toThrow();
    }

    for (const keyObject of [publicKey, derivedPublicKey, publicKeyFromJwk]) {
      const exported = keyObject.export({ format: "jwk" });
      expect(exported).toBeDefined();
      const { kty, n, e } = exported as { kty: string; n: string; e: string };
      expect({ kty, n, e }).toEqual({ kty: "RSA", n: jwk.n, e: jwk.e });
    }

    for (const keyObject of [privateKey, privateKeyFromJwk]) {
      const exported = keyObject.export({ format: "jwk" });
      expect(exported).toEqual(jwk);
    }

    const publicDER = publicKey.export({
      format: "der",
      type: "pkcs1",
    });

    const privateDER = privateKey.export({
      format: "der",
      type: "pkcs1",
    });

    expect(Buffer.isBuffer(publicDER)).toBe(true);
    expect(Buffer.isBuffer(privateDER)).toBe(true);
    const plaintext = Buffer.from("Hello world", "utf8");

    const testDecryption = (fn, ciphertexts, decryptionKeys) => {
      for (const ciphertext of ciphertexts) {
        for (const key of decryptionKeys) {
          const deciphered = fn(key, ciphertext);
          expect(deciphered).toEqual(plaintext);
        }
      }
    };

    testDecryption(
      privateDecrypt,
      [
        // Encrypt using the public key.
        publicEncrypt(publicKey, plaintext),
        publicEncrypt({ key: publicKey }, plaintext),
        publicEncrypt({ key: publicJwk, format: "jwk" }, plaintext),

        // Encrypt using the private key.
        publicEncrypt(privateKey, plaintext),
        publicEncrypt({ key: privateKey }, plaintext),
        publicEncrypt({ key: jwk, format: "jwk" }, plaintext),

        // Encrypt using a public key derived from the private key.
        publicEncrypt(derivedPublicKey, plaintext),
        publicEncrypt({ key: derivedPublicKey }, plaintext),

        // Test distinguishing PKCS#1 public and private keys based on the
        // DER-encoded data only.
        publicEncrypt({ format: "der", type: "pkcs1", key: publicDER }, plaintext),
        publicEncrypt({ format: "der", type: "pkcs1", key: privateDER }, plaintext),
      ],
      [
        privateKey,
        { format: "pem", key: privatePem },
        { format: "der", type: "pkcs1", key: privateDER },
        { key: jwk, format: "jwk" },
      ],
    );

    testDecryption(
      publicDecrypt,
      [privateEncrypt(privateKey, plaintext)],
      [
        // Decrypt using the public key.
        publicKey,
        { format: "pem", key: publicPem },
        { format: "der", type: "pkcs1", key: publicDER },
        { key: publicJwk, format: "jwk" },

        // Decrypt using the private key.
        privateKey,
        { format: "pem", key: privatePem },
        { format: "der", type: "pkcs1", key: privateDER },
        { key: jwk, format: "jwk" },
      ],
    );
  });

  test("This should not cause a crash: https://github.com/nodejs/node/issues/25247", async () => {
    expect(() => createPrivateKey({ key: "" })).toThrow();
  });
  test("This should not abort either: https://github.com/nodejs/node/issues/29904", async () => {
    // @ts-expect-error
    expect(() => createPrivateKey({ key: Buffer.alloc(0), format: "der", type: "spki" })).toThrow();
  });

  test("BoringSSL will not parse PKCS#1", async () => {
    // Unlike SPKI, PKCS#1 is a valid encoding for private keys (and public keys),
    // so it should be accepted by createPrivateKey, but OpenSSL won't parse it.
    expect(() => {
      const key = createPublicKey(publicPem).export({
        format: "der",
        type: "pkcs1",
      });
      createPrivateKey({ key, format: "der", type: "pkcs1" });
    }).toThrow("error:06000066:public key routines:OPENSSL_internal:DECODE_ERROR");
  });

  test("createPrivateKey resolves the encoding options before reading the key bytes", () => {
    const der = createPrivateKey(privatePem).export({ format: "der", type: "pkcs8" });
    expect(createPrivateKey({ key: der, format: "der", type: "pkcs8" }).type).toBe("private");

    const arrayBuffer = new ArrayBuffer(der.byteLength);
    const view = new Uint8Array(arrayBuffer);
    view.set(der);
    let passphraseReads = 0;
    let transferred;
    expect(() =>
      createPrivateKey({
        key: view,
        format: "der",
        type: "pkcs8",
        get passphrase() {
          passphraseReads++;
          transferred = arrayBuffer.transfer();
          return undefined;
        },
      }),
    ).toThrow();
    expect(passphraseReads).toBe(1);
    expect(view.byteLength).toBe(0);
    expect(transferred.byteLength).toBe(der.byteLength);
  });

  test("createPublicKey resolves the encoding options before reading the key bytes", () => {
    const der = createPublicKey(publicPem).export({ format: "der", type: "spki" });
    const arrayBuffer = new ArrayBuffer(der.byteLength);
    new Uint8Array(arrayBuffer).set(der);
    expect(createPublicKey({ key: arrayBuffer, format: "der", type: "spki" }).type).toBe("public");

    const detachable = new ArrayBuffer(der.byteLength);
    new Uint8Array(detachable).set(der);
    let passphraseReads = 0;
    let transferred;
    expect(() =>
      createPublicKey({
        key: detachable,
        format: "der",
        type: "spki",
        get passphrase() {
          passphraseReads++;
          transferred = detachable.transfer();
          return undefined;
        },
      } as PublicKeyInput),
    ).toThrow();
    expect(passphraseReads).toBe(1);
    expect(detachable.byteLength).toBe(0);
    expect(transferred.byteLength).toBe(der.byteLength);
  });

  test.each([
    ["an array", () => []],
    ["a function", () => () => {}],
  ])("export() and createPrivateKey() refuse %s as options", (_, make) => {
    const invalid = expect.objectContaining({ name: "TypeError", code: "ERR_INVALID_ARG_TYPE" });
    expect(() => ecPublicKey.export(Object.assign(make(), { format: "pem", type: "spki" } as const))).toThrow(invalid);
    expect(() => createPrivateKey(Object.assign(make(), { key: ecPrivatePem }))).toThrow(invalid);
  });

  test.each<[string, string, (key: any) => unknown]>([
    ["sign.sign", "privateKey", key => createSign("sha256").sign(key)],
    ["privateEncrypt", "privateKey", key => privateEncrypt(key, Buffer.from("data"))],
    ["privateDecrypt", "privateKey", key => privateDecrypt(key, Buffer.from("data"))],
    ["verify.verify", "key", key => createVerify("sha256").verify(key, 1 as any)],
    ["publicEncrypt", "key", key => publicEncrypt(key, Buffer.from("data"))],
    ["createPrivateKey", "key", key => createPrivateKey(key)],
  ])("%s() names the key argument %s and validates it first", (_, name, use) => {
    expect(() => use({ key: "", format: "banana", padding: "x", oaepHash: 1 })).toThrow(
      expect.objectContaining({
        name: "TypeError",
        code: "ERR_INVALID_ARG_VALUE",
        message: `The property '${name}.format' is invalid. Received 'banana'`,
      }),
    );
  });

  [
    {
      private: readFile(path.join(import.meta.dir, "fixtures", "ed25519_private.pem"), "ascii"),
      public: readFile(path.join(import.meta.dir, "fixtures", "ed25519_public.pem"), "ascii"),
      keyType: "ed25519",
      jwk: {
        crv: "Ed25519",
        x: "K1wIouqnuiA04b3WrMa-xKIKIpfHetNZRv3h9fBf768",
        d: "wVK6M3SMhQh3NK-7GRrSV-BVWQx1FO5pW8hhQeu_NdA",
        kty: "OKP",
      },
    },
    {
      private: readFile(path.join(import.meta.dir, "fixtures", "ed448_private.pem"), "ascii"),
      public: readFile(path.join(import.meta.dir, "fixtures", "ed448_public.pem"), "ascii"),
      keyType: "ed448",
      jwk: {
        crv: "Ed448",
        x: "oX_ee5-jlcU53-BbGRsGIzly0V-SZtJ_oGXY0udf84q2hTW2RdstLktvwpkVJOoNb7o" + "Dgc2V5ZUA",
        d: "060Ke71sN0GpIc01nnGgMDkp0sFNQ09woVo4AM1ffax1-mjnakK0-p-S7-Xf859QewX" + "jcR9mxppY",
        kty: "OKP",
      },
    },
    {
      private: readFile(path.join(import.meta.dir, "fixtures", "x25519_private.pem"), "ascii"),
      public: readFile(path.join(import.meta.dir, "fixtures", "x25519_public.pem"), "ascii"),
      keyType: "x25519",
      jwk: {
        crv: "X25519",
        x: "aSb8Q-RndwfNnPeOYGYPDUN3uhAPnMLzXyfi-mqfhig",
        d: "mL_IWm55RrALUGRfJYzw40gEYWMvtRkesP9mj8o8Omc",
        kty: "OKP",
      },
    },
    {
      private: readFile(path.join(import.meta.dir, "fixtures", "x448_private.pem"), "ascii"),
      public: readFile(path.join(import.meta.dir, "fixtures", "x448_public.pem"), "ascii"),
      keyType: "x448",
      jwk: {
        crv: "X448",
        x: "ioHSHVpTs6hMvghosEJDIR7ceFiE3-Xccxati64oOVJ7NWjfozE7ae31PXIUFq6cVYg" + "vSKsDFPA",
        d: "tMNtrO_q8dlY6Y4NDeSTxNQ5CACkHiPvmukidPnNIuX_EkcryLEXt_7i6j6YZMKsrWy" + "S0jlSYJk",
        kty: "OKP",
      },
    },
  ].forEach(info => {
    const keyType = info.keyType as AsymmetricKeyType;
    // Ed448 and X448 are not supported yet
    const test = keyType === "x448" || keyType === "ed448" ? it.skip : it;
    let privateKey: KeyObject;
    test(`${keyType} from Buffer should work`, async () => {
      const key = createPrivateKey(info.private);
      privateKey = key;
      expect(key.type).toBe("private");
      expect(key.asymmetricKeyType).toBe(keyType);
      expect(key.symmetricKeySize).toBe(undefined);
      expect(key.export({ type: "pkcs8", format: "pem" })).toEqual(info.private);
      const jwt = key.export({ format: "jwk" });
      expect(jwt).toEqual(info.jwk);
    });

    test(`${keyType} createPrivateKey from jwk should work`, async () => {
      const key = createPrivateKey({ key: info.jwk, format: "jwk" });
      expect(key.type).toBe("private");
      expect(key.asymmetricKeyType).toBe(keyType);
      expect(key.symmetricKeySize).toBe(undefined);
      expect(key.export({ type: "pkcs8", format: "pem" })).toEqual(info.private);
      const jwt = key.export({ format: "jwk" });
      expect(jwt).toEqual(info.jwk);
    });

    test(`${keyType} keys from a private jwk need the x that belongs to d`, () => {
      const x = Buffer.from(info.jwk.x, "base64url");
      const withX = (x?: string) => ({ key: { ...info.jwk, x }, format: "jwk" }) as const;
      expect(createPrivateKey(withX(x.toString("base64"))).export({ format: "jwk" })).toEqual(info.jwk);
      const { d, ...publicJwk } = info.jwk;
      expect(createPublicKey(withX(x.toString("base64"))).export({ format: "jwk" })).toEqual(publicJwk);
      expect(createPublicKey({ key: publicJwk, format: "jwk" }).export({ format: "jwk" })).toEqual(publicJwk);
      x[0] ^= 1;
      for (const wrong of [x.toString("base64url"), x.subarray(1).toString("base64url"), undefined]) {
        for (const create of [createPrivateKey, createPublicKey]) {
          expect(() => create(withX(wrong))).toThrow(
            expect.objectContaining({ code: "ERR_CRYPTO_INVALID_JWK", message: "Invalid JWK OKP key" }),
          );
        }
      }
    });

    [
      ["public", info.public],
      ["private", info.private],
      ["jwk", { key: info.jwk, format: "jwk" }],
    ].forEach(([name, input]) => {
      test(`${keyType} createPublicKey using ${name} key should work`, async () => {
        const key = createPublicKey(input as string | JsonWebKeyInput);
        expect(key.type).toBe("public");
        expect(key.asymmetricKeyType).toBe(keyType);
        expect(key.symmetricKeySize).toBe(undefined);
        if (name == "public") {
          expect(key.export({ type: "spki", format: "pem" })).toEqual(info.public);
        }
        if (name == "jwk") {
          const jwt: Partial<typeof info.jwk> = { ...info.jwk };
          delete jwt.d;
          const jwk_exported = key.export({ format: "jwk" });
          expect(jwk_exported).toEqual(jwt);
        }
      });
    });
  });

  [
    {
      private: readFile(path.join(import.meta.dir, "fixtures", "ec_p256_private.pem"), "ascii"),
      public: readFile(path.join(import.meta.dir, "fixtures", "ec_p256_public.pem"), "ascii"),
      keyType: "ec",
      namedCurve: "prime256v1",
      jwk: {
        crv: "P-256",
        d: "DxBsPQPIgMuMyQbxzbb9toew6Ev6e9O6ZhpxLNgmAEo",
        kty: "EC",
        x: "X0mMYR_uleZSIPjNztIkAS3_ud5LhNpbiIFp6fNf2Gs",
        y: "UbJuPy2Xi0lW7UYTBxPK3yGgDu9EAKYIecjkHX5s2lI",
      },
    },
    {
      private: readFile(path.join(import.meta.dir, "fixtures", "ec_secp256k1_private.pem"), "ascii"),
      public: readFile(path.join(import.meta.dir, "fixtures", "ec_secp256k1_public.pem"), "ascii"),
      keyType: "ec",
      namedCurve: "secp256k1",
      jwk: {
        crv: "secp256k1",
        d: "c34ocwTwpFa9NZZh3l88qXyrkoYSxvC0FEsU5v1v4IM",
        kty: "EC",
        x: "cOzhFSpWxhalCbWNdP2H_yUkdC81C9T2deDpfxK7owA",
        y: "-A3DAZTk9IPppN-f03JydgHaFvL1fAHaoXf4SX4NXyo",
      },
    },
    {
      private: readFile(path.join(import.meta.dir, "fixtures", "ec_p384_private.pem"), "ascii"),
      public: readFile(path.join(import.meta.dir, "fixtures", "ec_p384_public.pem"), "ascii"),
      keyType: "ec",
      namedCurve: "secp384r1",
      jwk: {
        crv: "P-384",
        d: "dwfuHuAtTlMRn7ZBCBm_0grpc1D_4hPeNAgevgelljuC0--k_LDFosDgBlLLmZsi",
        kty: "EC",
        x: "hON3nzGJgv-08fdHpQxgRJFZzlK-GZDGa5f3KnvM31cvvjJmsj4UeOgIdy3rDAjV",
        y: "fidHhtecNCGCfLqmrLjDena1NSzWzWH1u_oUdMKGo5XSabxzD7-8JZxjpc8sR9cl",
      },
    },
    {
      private: readFile(path.join(import.meta.dir, "fixtures", "ec_p521_private.pem"), "ascii"),
      public: readFile(path.join(import.meta.dir, "fixtures", "ec_p521_public.pem"), "ascii"),
      keyType: "ec",
      namedCurve: "secp521r1",
      jwk: {
        crv: "P-521",
        d: "Eghuafcab9jXW4gOQLeDaKOlHEiskQFjiL8klijk6i6DNOXcFfaJ9GW48kxpodw16ttAf9Z1WQstfzpKGUetHIk",
        kty: "EC",
        x: "AaLFgjwZtznM3N7qsfb86awVXe6c6djUYOob1FN-kllekv0KEXV0bwcDjPGQz5f6MxL" + "CbhMeHRavUS6P10rsTtBn",
        y: "Ad3flexBeAfXceNzRBH128kFbOWD6W41NjwKRqqIF26vmgW_8COldGKZjFkOSEASxPB" + "cvA2iFJRUyQ3whC00j0Np",
      },
      // same as node
      exportedD: "ABIIbmn3Gm_Y11uIDkC3g2ijpRxIrJEBY4i_JJYo5OougzTl3BX2ifRluPJMaaHcNerbQH_WdVkLLX86ShlHrRyJ",
    },
  ].forEach(info => {
    const { keyType, namedCurve } = info as typeof info & { keyType: "ec" };
    const test = namedCurve === "secp256k1" ? it.skip : it;
    let privateKey: KeyObject;
    test(`${keyType} ${namedCurve} createPrivateKey from Buffer should work`, async () => {
      const key = createPrivateKey(info.private);
      privateKey = key;
      expect(key.type).toBe("private");
      expect(key.asymmetricKeyType).toBe(keyType);
      expect(key.asymmetricKeyDetails?.namedCurve).toBe(namedCurve);
      expect(key.symmetricKeySize).toBe(undefined);
      expect(key.export({ type: "pkcs8", format: "pem" })).toEqual(info.private);
      const jwt = key.export({ format: "jwk" });
      if (info.exportedD) {
        expect(jwt.d).toEqual(info.exportedD);
        jwt.d = info.jwk.d;
      } else {
        expect(jwt).toEqual(info.jwk);
      }
    });

    test(`${keyType} ${namedCurve} createPrivateKey from jwk should work`, async () => {
      const key = createPrivateKey({ key: info.jwk, format: "jwk" });
      expect(key.type).toBe("private");
      expect(key.asymmetricKeyType).toBe(keyType);
      expect(key.asymmetricKeyDetails?.namedCurve).toBe(namedCurve);
      expect(key.symmetricKeySize).toBe(undefined);
      expect(key.export({ type: "pkcs8", format: "pem" })).toEqual(info.private);
      const jwt = key.export({ format: "jwk" });
      if (info.exportedD) {
        expect(jwt.d).toEqual(info.exportedD);
        jwt.d = info.jwk.d;
      }
      expect(jwt).toEqual(info.jwk);
    });

    [
      ["public", info.public],
      ["private", info.private],
      ["jwk", { key: info.jwk, format: "jwk" }],
    ].forEach(([name, input]) => {
      test(`${keyType} ${namedCurve} createPublicKey using ${name} should work`, async () => {
        const key = createPublicKey(input as string | JsonWebKeyInput);
        expect(key.type).toBe("public");
        expect(key.asymmetricKeyType).toBe(keyType);
        expect(key.asymmetricKeyDetails?.namedCurve).toBe(namedCurve);
        expect(key.symmetricKeySize).toBe(undefined);
        if (name == "public") {
          expect(key.export({ type: "spki", format: "pem" })).toEqual(info.public);
        }
        if (name == "jwk") {
          const jwt: Partial<typeof info.jwk> = { ...info.jwk };
          delete jwt.d;
          const jwk_exported = key.export({ format: "jwk" });
          expect(jwk_exported).toEqual(jwt);
        }

        const pkey = privateKey || info.private;
        const signature = createSign("sha256").update("foo").sign({ key: pkey });
        const okay = createVerify("sha256").update("foo").verify({ key: key }, signature);
        expect(okay).toBeTrue();
      });
    });
  });

  test("createPrivateKey rejects an EC JWK whose d doesn't match its public point", () => {
    const a = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ format: "jwk" });
    const b = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ format: "jwk" });
    expect(createPrivateKey({ key: a, format: "jwk" }).export({ format: "jwk" })).toEqual(a);
    expect(() => createPrivateKey({ key: { ...a, d: b.d }, format: "jwk" })).toThrow(
      expect.objectContaining({ code: "ERR_CRYPTO_INVALID_JWK" }),
    );
  });

  test("an RSA jwk needs strings for its members, the n that is p times q, and no oth", () => {
    const jwk = createPrivateKey(privatePem).export({ format: "jwk" });
    const { kty, n, e } = jwk;
    expect(createPrivateKey({ key: jwk, format: "jwk" }).export({ format: "jwk" })).toEqual(jwk);
    expect(createPublicKey({ key: jwk, format: "jwk" }).export({ format: "jwk" })).toEqual({ kty, n, e });

    const invalid = expect.objectContaining({ code: "ERR_CRYPTO_INVALID_JWK", message: "Invalid JWK RSA key" });
    const wrongMembers = [
      { n: jwk.d },
      { p: jwk.q },
      { q: jwk.p },
      { p: "" },
      { oth: [] },
      { n: undefined },
      { e: 5 },
      { d: null },
      { p: undefined },
      { qi: 5 },
      { p: undefined, q: undefined, dp: undefined, dq: undefined, qi: undefined },
    ];
    for (const wrong of wrongMembers) {
      for (const create of [createPrivateKey, createPublicKey]) {
        expect(() => create({ key: { ...jwk, ...wrong } as JsonWebKey, format: "jwk" })).toThrow(invalid);
      }
    }
    expect(() => createPublicKey({ key: { kty, n, e, oth: [] }, format: "jwk" })).toThrow(invalid);
    expect(() => createPrivateKey({ key: { kty, n, e }, format: "jwk" })).toThrow(
      expect.objectContaining({ code: "ERR_CRYPTO_INVALID_JWK", message: "JWK does not contain private key material" }),
    );
  });

  test("an EC jwk needs strings for its members, a point on its curve, and the d that gives that point", () => {
    const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
    const other = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
    const { kty, crv, x, y } = jwk;
    expect(createPrivateKey({ key: jwk, format: "jwk" }).export({ format: "jwk" })).toEqual(jwk);
    const publicKey = createPublicKey({ key: jwk, format: "jwk" });
    expect(publicKey.type).toBe("public");
    expect(publicKey.export({ format: "jwk" })).toEqual({ kty, crv, x, y });

    const invalid = expect.objectContaining({ code: "ERR_CRYPTO_INVALID_JWK", message: "Invalid JWK EC key" });
    const wrongMembers = [
      { d: other.d },
      { d: "" },
      { d: 5 },
      { d: null },
      { x: other.x },
      { x: 5 },
      { x: undefined },
      { y: undefined },
      { crv: 5 },
      { crv: undefined },
    ];
    for (const wrong of wrongMembers) {
      for (const create of [createPrivateKey, createPublicKey]) {
        expect(() => create({ key: { ...jwk, ...wrong } as JsonWebKey, format: "jwk" })).toThrow(invalid);
      }
    }
    expect(() => createPublicKey({ key: { ...jwk, crv: "nope" }, format: "jwk" })).toThrow(
      expect.objectContaining({ code: "ERR_CRYPTO_INVALID_CURVE", message: "Invalid EC curve name" }),
    );
    // The whole jwk is read before its kind is looked at.
    expect(() => createPrivateKey({ key: { kty, crv, x: other.x, y }, format: "jwk" })).toThrow(invalid);
    expect(() => createPrivateKey({ key: { kty, crv, x, y }, format: "jwk" })).toThrow(
      expect.objectContaining({ code: "ERR_CRYPTO_INVALID_JWK", message: "JWK does not contain private key material" }),
    );
  });

  test.each([
    [undefined, "Invalid JWK format"],
    ["oct", "oct is not a supported JWK key type"],
  ])("kty %p is an invalid JWK", (kty, message) => {
    expect(() => createPublicKey({ key: { kty }, format: "jwk" })).toThrow(
      expect.objectContaining({ name: "TypeError", code: "ERR_CRYPTO_INVALID_JWK", message }),
    );
  });

  test('type: "sec1" takes what it took before', () => {
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    const ed25519 = generateKeyPairSync("ed25519").privateKey;
    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    for (const [key, type] of [
      [rsa, "pkcs1"],
      [rsa, "pkcs8"],
      [ed25519, "pkcs8"],
      [ec, "pkcs8"],
      [ec, "sec1"],
    ] as const) {
      const der = key.export({ type: type as "pkcs8", format: "der" });
      expect(createPrivateKey({ key: der, format: "der", type: "sec1" }).equals(key)).toBe(true);
    }
  });

  test("an ECPrivateKey in DER may leave out its public key", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const d = Buffer.from(privateKey.export({ format: "jwk" }).d!, "base64url");
    // SEQUENCE { INTEGER 1, OCTET STRING d, [0] { OID prime256v1 } }
    const body = Buffer.concat([Buffer.from("0201010420", "hex"), d, Buffer.from("a00a06082a8648ce3d030107", "hex")]);
    const der = Buffer.concat([Buffer.from([0x30, body.length]), body]);
    const imported = createPrivateKey({ key: der, format: "der", type: "sec1" });
    expect(imported.equals(privateKey)).toBe(true);
    expect(createPublicKey(imported).equals(publicKey)).toBe(true);
  });

  test("the encoding of a key given as a string", () => {
    const unknown = expect.objectContaining({ code: "ERR_UNKNOWN_ENCODING", message: "Unknown encoding: nope" });
    expect(() => createSecretKey("abcd", "nope" as BufferEncoding)).toThrow(unknown);
    expect(() => createPublicKey({ key: publicPem, encoding: "nope" as BufferEncoding })).toThrow(unknown);
    expect(() => createPrivateKey({ key: privatePem, encoding: "nope" as BufferEncoding })).toThrow(unknown);

    expect(createSecretKey("abcd", "buffer" as BufferEncoding).export()).toEqual(Buffer.from("abcd"));
    expect(createSecretKey("abcd", "hex").export()).toEqual(Buffer.from([0xab, 0xcd]));
    expect(createSecretKey("abc", "hex").export()).toEqual(Buffer.from([0xab]));
    const hex = Buffer.from(privatePem).toString("hex");
    expect(createPrivateKey({ key: hex, encoding: "hex" }).equals(createPrivateKey(privatePem))).toBe(true);
  });

  test.each(["aes128", "aes192", "aes256", "des3"])("a private key is exported with the cipher %s", cipher => {
    const privateKey = createPrivateKey(privatePem);
    const pem = privateKey.export({ type: "pkcs8", format: "pem", cipher, passphrase: "secret" });
    expect(createPrivateKey({ key: pem, passphrase: "secret" }).equals(privateKey)).toBe(true);
  });

  test("a PEM may start with a byte order mark", () => {
    expect(createPrivateKey("\ufeff" + privatePem).equals(createPrivateKey(privatePem))).toBe(true);
    expect(createPublicKey("\ufeff" + publicPem).equals(createPublicKey(publicPem))).toBe(true);
    expect(createPublicKey("\ufeff" + privatePem).equals(createPublicKey(publicPem))).toBe(true);
    const noStartLine = expect.objectContaining({ name: "Error", code: "ERR_OSSL_PEM_NO_START_LINE" });
    expect(() => createPrivateKey("\ufeff\ufeff" + privatePem)).toThrow(noStartLine);
    expect(() => createPublicKey("\ufeff\ufeff" + publicPem)).toThrow(noStartLine);
  });

  test.each([
    ["PUBLIC KEY", "ERR_OSSL_EVP_DECODE_ERROR"],
    ["RSA PUBLIC KEY", "ERR_OSSL_RSA_BAD_ENCODING"],
    ["CERTIFICATE", "ERR_OSSL_ASN1_DECODE_ERROR"],
  ])("createPublicKey() skips a malformed %s block before a private key", (label, code) => {
    const block = `-----BEGIN ${label}-----\n${btoa("nonsense")}\n-----END ${label}-----\n`;
    expect(createPublicKey(block + ecPrivatePem).equals(ecPublicKey)).toBe(true);
    expect(() => createPublicKey(block + privateEncryptedPem)).toThrow(
      expect.objectContaining({ name: "TypeError", code: "ERR_MISSING_PASSPHRASE" }),
    );
    expect(() => createPublicKey(block)).toThrow(expect.objectContaining({ name: "Error", code }));
  });

  test("private encrypted should work", async () => {
    // Reading an encrypted key without a passphrase should fail.
    expect(() => createPrivateKey(privateEncryptedPem)).toThrow();
    // Reading an encrypted key with a passphrase that exceeds OpenSSL's buffer
    // size limit should fail with an appropriate error code.
    expect(() =>
      createPrivateKey({
        key: privateEncryptedPem,
        format: "pem",
        passphrase: Buffer.alloc(1025, "a"),
      }),
    ).toThrow();
    // The buffer has a size of 1024 bytes, so this passphrase should be permitted
    // (but will fail decryption).
    expect(() =>
      createPrivateKey({
        key: privateEncryptedPem,
        format: "pem",
        passphrase: Buffer.alloc(1024, "a"),
      }),
    ).toThrow();
    const publicKey = createPublicKey({
      key: privateEncryptedPem,
      format: "pem",
      passphrase: "password", // this is not documented but should work
    } as PublicKeyInput);
    expect(publicKey.type).toBe("public");
    expect(publicKey.asymmetricKeyType).toBe("rsa");
    expect(publicKey.symmetricKeySize).toBe(undefined);

    const privateKey = createPrivateKey({
      key: privateEncryptedPem,
      format: "pem",
      passphrase: "password",
    });
    expect(privateKey.type).toBe("private");
    expect(privateKey.asymmetricKeyType).toBe("rsa");
    expect(privateKey.symmetricKeySize).toBe(undefined);
  });

  // The child never writes to the 2 GiB buffer, so its pages are never committed. The memory gate is for builds
  // without the length check, which copy the buffer twice.
  test.skipIf(totalmem() < 10 * 1024 ** 3)("a passphrase of 2 ** 31 bytes throws ERR_OUT_OF_RANGE", async () => {
    const fixture = `
      import crypto from "node:crypto";

      const passphrase = Buffer.alloc(2 ** 31);
      const ec = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
      const pkcs8 = { type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase };

      const cases = {
        "generateKeyPairSync": () => crypto.generateKeyPairSync("ec", { namedCurve: "P-256", privateKeyEncoding: pkcs8 }),
        "export pkcs8 pem": () => ec.export(pkcs8),
        "export sec1 pem": () => ec.export({ ...pkcs8, type: "sec1" }),
        "createPrivateKey": () => crypto.createPrivateKey({ key: ${JSON.stringify(privateEncryptedPem)}, passphrase }),
      };
      for (const [name, run] of Object.entries(cases)) {
        try {
          run();
          console.log(name + ": did not throw");
        } catch (e) {
          console.log(name + ": " + e.name + " [" + e.code + "]: " + e.message);
        }
      }
    `;

    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
      stdout: [
        "generateKeyPairSync: RangeError [ERR_OUT_OF_RANGE]: passphrase is too big",
        "export pkcs8 pem: RangeError [ERR_OUT_OF_RANGE]: passphrase is too big",
        "export sec1 pem: RangeError [ERR_OUT_OF_RANGE]: passphrase is too big",
        "createPrivateKey: RangeError [ERR_OUT_OF_RANGE]: passphrase is too big",
      ],
      stderr: "",
      exitCode: 0,
    });
  });

  [2048, 4096].forEach(suffix => {
    test(`RSA-${suffix} should work`, async () => {
      {
        const publicPem = readFile(path.join(import.meta.dir, "fixtures", `rsa_public_${suffix}.pem`), "ascii");
        const privatePem = readFile(path.join(import.meta.dir, "fixtures", `rsa_private_${suffix}.pem`), "ascii");
        const publicKey = createPublicKey(publicPem);
        const expectedKeyDetails = {
          modulusLength: suffix,
          publicExponent: 65537n,
        };
        expect(publicKey.type).toBe("public");
        expect(publicKey.asymmetricKeyType).toBe("rsa");
        expect(publicKey.asymmetricKeyDetails).toEqual(expectedKeyDetails);

        const privateKey = createPrivateKey(privatePem);
        expect(privateKey.type).toBe("private");
        expect(privateKey.asymmetricKeyType).toBe("rsa");
        expect(privateKey.asymmetricKeyDetails).toEqual(expectedKeyDetails);

        for (const key of [privatePem, privateKey]) {
          // Any algorithm should work.
          for (const algo of ["sha1", "sha256"]) {
            // Any salt length should work.
            for (const saltLength of [undefined, 8, 10, 12, 16, 18, 20]) {
              const signature = createSign(algo)
                .update("foo")
                .sign({ key: key as KeyObject, saltLength });
              for (const pkey of [key, publicKey, publicPem]) {
                const okay = createVerify(algo)
                  .update("foo")
                  .verify({ key: pkey as KeyObject, saltLength }, signature);
                expect(okay).toBeTrue();
              }
            }
          }
        }
      }
    });
  });

  test("Exporting an encrypted private key requires a cipher", async () => {
    // Exporting an encrypted private key requires a cipher
    const privateKey = createPrivateKey(privatePem);
    expect(() => {
      privateKey.export({
        format: "pem",
        type: "pkcs8",
        passphrase: "super-secret",
      });
    }).toThrow("The property 'options.cipher' is required when a passphrase is specified. Received undefined");
  });

  test.each([undefined, null, "x", 1])(
    "Exporting with a passphrase and the format %p throws ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS",
    format => {
      expect(() => ecPrivateKey.export({ format, passphrase: "a" } as any)).toThrow(
        expect.objectContaining({
          name: "Error",
          code: "ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS",
          message: `The selected key encoding ${format} does not support encryption.`,
        }),
      );
    },
  );

  test("Generating a JWK with a cipher throws ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS", () => {
    const options: any = { privateKeyEncoding: { format: "jwk", cipher: "aes-128-cbc", passphrase: "a" } };
    const error = expect.objectContaining({
      name: "Error",
      code: "ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS",
      message: "The selected key encoding jwk does not support encryption.",
    });
    expect(() => generateKeyPairSync("ed25519", options)).toThrow(error);
    expect(() => generateKeyPair("ed25519", options, () => {})).toThrow(error);
  });

  test("secret export buffer format (default)", async () => {
    const buffer = Buffer.from("Hello World");
    const keyObject = createSecretKey(buffer);
    expect(keyObject.export()).toEqual(buffer);
    expect(keyObject.export({})).toEqual(buffer);
    expect(keyObject.export({ format: "buffer" })).toEqual(buffer);
    expect(keyObject.export({ format: undefined })).toEqual(buffer);
  });

  test('exporting an "oct" JWK from a secret', async () => {
    const buffer = Buffer.from("Hello World");
    const keyObject = createSecretKey(buffer);
    const jwk = keyObject.export({ format: "jwk" });
    expect(jwk).toEqual({ kty: "oct", k: "SGVsbG8gV29ybGQ" });
  });

  test("secret equals", async () => {
    {
      const first = Buffer.from("Hello");
      const second = Buffer.from("World");
      const keyObject = createSecretKey(first);
      expect(createSecretKey(first).equals(createSecretKey(first))).toBeTrue();
      expect(createSecretKey(first).equals(createSecretKey(second))).toBeFalse();

      // @ts-expect-error
      expect(() => keyObject.equals(0)).toThrow(
        /The "otherKeyObject" argument must be an instance of KeyObject. Received type number \(0\)/,
      );

      expect(keyObject.equals(keyObject)).toBeTrue();
      expect(keyObject.equals(createPublicKey(publicPem))).toBeFalse();
      expect(keyObject.equals(createPrivateKey(privatePem))).toBeFalse();
    }

    {
      const first = createSecretKey(Buffer.alloc(0));
      const second = createSecretKey(new ArrayBuffer(0));
      const third = createSecretKey(Buffer.alloc(1));
      expect(first.equals(first)).toBeTrue();
      expect(first.equals(second)).toBeTrue();
      expect(first.equals(third)).toBeFalse();
      expect(third.equals(first)).toBeFalse();
    }
  });

  it.each(["ed25519", "x25519"] as const)("a JWK of an %s key has its members in Node's order", keyType => {
    const { publicKey, privateKey } = generateKeyPairSync(keyType as "ed25519");
    expect(Object.keys(publicKey.export({ format: "jwk" }))).toEqual(["kty", "crv", "x"]);
    expect(Object.keys(privateKey.export({ format: "jwk" }))).toEqual(["kty", "crv", "x", "d"]);
  });

  ["ed25519", "x25519"].forEach(keyType => {
    it(`${keyType} equals should work`, async () => {
      const first = generateKeyPairSync(keyType as "ed25519");
      const second = generateKeyPairSync(keyType as "ed25519");

      const secret = generateKeySync("aes", { length: 128 });

      expect(first.publicKey.equals(first.publicKey)).toBeTrue();

      expect(
        first.publicKey.equals(createPublicKey(first.publicKey.export({ format: "pem", type: "spki" }))),
      ).toBeTrue();

      expect(first.publicKey.equals(second.publicKey)).toBeFalse();
      expect(first.publicKey.equals(second.privateKey)).toBeFalse();
      expect(first.publicKey.equals(secret)).toBeFalse();

      expect(first.privateKey.equals(first.privateKey)).toBeTrue();
      expect(
        first.privateKey.equals(createPrivateKey(first.privateKey.export({ format: "pem", type: "pkcs8" }))),
      ).toBeTrue();
      expect(first.privateKey.equals(second.privateKey)).toBeFalse();
      expect(first.privateKey.equals(second.publicKey)).toBeFalse();
      expect(first.privateKey.equals(secret)).toBeFalse();
    });
  });

  test("This should not cause a crash: https://github.com/nodejs/node/issues/44471", async () => {
    for (const key of ["", "foo", null, undefined, true, Boolean]) {
      expect(() => {
        // @ts-expect-error
        createPublicKey({ key, format: "jwk" });
      }).toThrow();
      expect(() => {
        // @ts-expect-error
        createPrivateKey({ key, format: "jwk" });
      }).toThrow();
    }
  });

  (["hmac", "aes"] as const).forEach(type => {
    [128, 256].forEach(length => {
      test(`generateKey ${type} ${length}`, async () => {
        {
          const key = generateKeySync(type, { length });
          expect(key).toBeDefined();
          const keybuf = key.export();
          expect(keybuf.byteLength).toBe(length / 8);
        }

        const { promise, resolve, reject } = Promise.withResolvers<KeyObject>();
        generateKey(type, { length }, (err, key) => {
          if (err) {
            reject(err);
          } else {
            resolve(key);
          }
        });

        {
          const key = await promise;
          expect(key).toBeDefined();
          const keybuf = key.export();
          expect(keybuf.byteLength).toBe(length / 8);
        }
      });
    });
  });
  describe("Test async elliptic curve key generation with 'jwk' encoding and named curve", () => {
    ["P-384", "P-256", "P-521", "secp256k1"].forEach(curve => {
      const test = curve === "secp256k1" ? it.skip : it;
      test(`should work with ${curve}`, async () => {
        const { promise, resolve, reject } = Promise.withResolvers();
        generateKeyPair(
          "ec",
          {
            namedCurve: curve,
            publicKeyEncoding: {
              format: "jwk",
            },
            privateKeyEncoding: {
              format: "jwk",
            },
          },
          (err, publicKey, privateKey) => {
            if (err) {
              return reject(err);
            }
            resolve({ publicKey, privateKey });
          },
        );

        const { publicKey, privateKey } = await (promise as Promise<{ publicKey: any; privateKey: any }>);
        expect(typeof publicKey).toBe("object");
        expect(typeof privateKey).toBe("object");
        expect(publicKey.x).toBe(privateKey.x);
        expect(publicKey.y).toBe(privateKey.y);
        expect(publicKey.d).toBeUndefined();
        expect(privateKey.d).toBeDefined();
        expect(publicKey.kty).toEqual("EC");
        expect(publicKey.kty).toEqual(privateKey.kty);
        expect(publicKey.crv).toEqual(curve);
        expect(publicKey.crv).toEqual(privateKey.crv);
      });
    });
  });

  describe("Test async elliptic curve key generation with 'jwk' encoding and RSA.", () => {
    [512, 1024, 2048, 4096].forEach(modulusLength => {
      test(`should work with ${modulusLength}`, async () => {
        const { promise, resolve, reject } = Promise.withResolvers();
        generateKeyPair(
          "rsa",
          {
            modulusLength,
            publicKeyEncoding: {
              format: "jwk",
            },
            privateKeyEncoding: {
              format: "jwk",
            },
          },
          (err, publicKey, privateKey) => {
            if (err) {
              return reject(err);
            }
            resolve({ publicKey, privateKey });
          },
        );

        const { publicKey, privateKey } = await (promise as Promise<{ publicKey: any; privateKey: any }>);
        expect(typeof publicKey).toEqual("object");
        expect(typeof privateKey).toEqual("object");
        expect(publicKey.kty).toEqual("RSA");
        expect(publicKey.kty).toEqual(privateKey.kty);
        expect(typeof publicKey.n).toEqual("string");
        expect(publicKey.n).toEqual(privateKey.n);
        expect(typeof publicKey.e).toEqual("string");
        expect(publicKey.e).toEqual(privateKey.e);
        expect(typeof privateKey.d).toEqual("string");
        expect(typeof privateKey.p).toEqual("string");
        expect(typeof privateKey.q).toEqual("string");
        expect(typeof privateKey.dp).toEqual("string");
        expect(typeof privateKey.dq).toEqual("string");
        expect(typeof privateKey.qi).toEqual("string");
      });
    });
  });

  describe("Test async elliptic curve key generation with 'jwk' encoding", () => {
    ["ed25519", "ed448", "x25519", "x448"].forEach(type => {
      const test = type === "x448" || type === "ed448" ? it.skip : it;
      test(`should work with ${type}`, async () => {
        const { promise, resolve, reject } = Promise.withResolvers();
        generateKeyPair(
          type as "ed25519",
          {
            publicKeyEncoding: {
              format: "jwk",
            },
            privateKeyEncoding: {
              format: "jwk",
            },
          },
          (err, publicKey, privateKey) => {
            if (err) {
              return reject(err);
            }
            resolve({ publicKey, privateKey });
          },
        );

        const { publicKey, privateKey } = await (promise as Promise<{ publicKey: any; privateKey: any }>);
        expect(typeof publicKey).toEqual("object");
        expect(typeof privateKey).toEqual("object");
        expect(publicKey.x).toEqual(privateKey.x);
        expect(publicKey.d).toBeUndefined();
        expect(privateKey.d).toBeDefined();
        expect(publicKey.kty).toEqual("OKP");
        expect(publicKey.kty).toEqual(privateKey.kty);
        const expectedCrv = `${type.charAt(0).toUpperCase()}${type.slice(1)}`;
        expect(publicKey.crv).toEqual(expectedCrv);
        expect(publicKey.crv).toEqual(privateKey.crv);
      });
    });
  });

  test(`Test async RSA key generation with an encrypted private key, but encoded as DER`, async () => {
    const { promise, resolve, reject } = Promise.withResolvers();
    generateKeyPair(
      "rsa",
      {
        publicExponent: 0x10001,
        modulusLength: 512,
        publicKeyEncoding: {
          type: "pkcs1",
          format: "der",
        },
        privateKeyEncoding: {
          type: "pkcs1",
          format: "pem",
          cipher: "aes-256-cbc",
          passphrase: "secret",
        },
      },
      (err, publicKey, privateKey) => {
        if (err) {
          return reject(err);
        }
        resolve({ publicKey, privateKey });
      },
    );

    const { publicKey: publicKeyDER, privateKey } = await (promise as Promise<{
      publicKey: Buffer;
      privateKey: string;
    }>);
    expect(Buffer.isBuffer(publicKeyDER)).toBeTrue();
    assertApproximateSize(publicKeyDER, 74);

    expect(typeof privateKey).toBe("string");
    expect(privateKey).toMatch(pkcs1EncExp("AES-256-CBC"));

    const publicKey = {
      key: publicKeyDER,
      type: "pkcs1",
      format: "der",
    };
    expect(() => {
      testEncryptDecrypt(publicKey, privateKey);
    }).toThrow();

    const key = { key: privateKey, passphrase: "secret" };
    testEncryptDecrypt(publicKey, key);
    testSignVerify(publicKey, key);
  });

  test(`Test async RSA key generation with an encrypted private key`, async () => {
    const { promise, resolve, reject } = Promise.withResolvers();
    generateKeyPair(
      "rsa",
      {
        publicExponent: 0x10001,
        modulusLength: 512,
        publicKeyEncoding: {
          type: "pkcs1",
          format: "der",
        },
        privateKeyEncoding: {
          type: "pkcs8",
          format: "der",
        },
      },
      (err, publicKey, privateKey) => {
        if (err) {
          return reject(err);
        }
        resolve({ publicKey, privateKey });
      },
    );

    const { publicKey: publicKeyDER, privateKey: privateKeyDER } = await (promise as Promise<{
      publicKey: Buffer;
      privateKey: Buffer;
    }>);
    expect(Buffer.isBuffer(publicKeyDER)).toBeTrue();
    assertApproximateSize(publicKeyDER, 74);

    expect(Buffer.isBuffer(privateKeyDER)).toBeTrue();

    const publicKey = {
      key: publicKeyDER,
      type: "pkcs1",
      format: "der",
    };
    const privateKey = {
      key: privateKeyDER,
      format: "der",
      type: "pkcs8",
      passphrase: "secret",
    };
    testEncryptDecrypt(publicKey, privateKey);
    testSignVerify(publicKey, privateKey);
  });

  test(`Test async elliptic curve key generation, e.g. for ECDSA, with an encrypted private key`, async () => {
    const { promise, resolve, reject } = Promise.withResolvers();
    generateKeyPair(
      "ec",
      {
        namedCurve: "P-256",
        publicKeyEncoding: {
          type: "spki",
          format: "pem",
        },
        privateKeyEncoding: {
          type: "pkcs8",
          format: "pem",
          cipher: "aes-128-cbc",
          passphrase: "top secret",
        },
      },
      (err, publicKey, privateKey) => {
        if (err) {
          return reject(err);
        }
        resolve({ publicKey, privateKey });
      },
    );

    const { publicKey, privateKey } = await (promise as Promise<{ publicKey: string; privateKey: string }>);
    expect(typeof publicKey).toBe("string");
    expect(publicKey).toMatch(spkiExp);
    expect(typeof privateKey).toBe("string");
    expect(privateKey).toMatch(pkcs8EncExp);

    expect(() => {
      testSignVerify(publicKey, privateKey);
    }).toThrow();

    testSignVerify(publicKey, {
      key: privateKey,
      passphrase: "top secret",
    });
  });

  test(`Test async explicit elliptic curve key generation with an encrypted private key`, async () => {
    const { promise, resolve, reject } = Promise.withResolvers();
    generateKeyPair(
      "ec",
      {
        namedCurve: "prime256v1",
        publicKeyEncoding: {
          type: "spki",
          format: "pem",
        },
        privateKeyEncoding: {
          type: "sec1",
          format: "pem",
          cipher: "aes-128-cbc",
          passphrase: "secret",
        },
      },
      (err, publicKey, privateKey) => {
        if (err) {
          return reject(err);
        }
        resolve({ publicKey, privateKey });
      },
    );

    const { publicKey, privateKey } = await (promise as Promise<{ publicKey: string; privateKey: string }>);
    expect(typeof publicKey).toBe("string");
    expect(publicKey).toMatch(spkiExp);
    expect(typeof privateKey).toBe("string");
    expect(privateKey).toMatch(sec1EncExp("AES-128-CBC"));

    expect(() => {
      testSignVerify(publicKey, privateKey);
    }).toThrow();

    testSignVerify(publicKey, {
      key: privateKey,
      passphrase: "secret",
    });
  });

  test(`Test async explicit elliptic curve key generation, e.g. for ECDSA, with a SEC1 private key`, async () => {
    const { promise, resolve, reject } = Promise.withResolvers();
    generateKeyPair(
      "ec",
      {
        namedCurve: "prime256v1",
        publicKeyEncoding: {
          type: "spki",
          format: "pem",
        },
        privateKeyEncoding: {
          type: "sec1",
          format: "pem",
        },
      },
      (err, publicKey, privateKey) => {
        if (err) {
          return reject(err);
        }
        resolve({ publicKey, privateKey });
      },
    );

    const { publicKey, privateKey } = await (promise as Promise<{ publicKey: string; privateKey: string }>);
    expect(typeof publicKey).toBe("string");
    expect(publicKey).toMatch(spkiExp);
    expect(typeof privateKey).toBe("string");
    expect(privateKey).toMatch(sec1Exp);
    testSignVerify(publicKey, privateKey);
  });

  test(`Test async elliptic curve key generation, e.g. for ECDSA, with an encrypted private key`, async () => {
    const { promise, resolve, reject } = Promise.withResolvers();
    generateKeyPair(
      "ec",
      {
        namedCurve: "prime256v1",
        publicKeyEncoding: {
          type: "spki",
          format: "pem",
        },
        privateKeyEncoding: {
          type: "pkcs8",
          format: "pem",
          cipher: "aes-128-cbc",
          passphrase: "top secret",
        },
      },
      (err, publicKey, privateKey) => {
        if (err) {
          return reject(err);
        }
        resolve({ publicKey, privateKey });
      },
    );

    const { publicKey, privateKey } = await (promise as Promise<{ publicKey: string; privateKey: string }>);
    expect(typeof publicKey).toBe("string");
    expect(publicKey).toMatch(spkiExp);
    expect(typeof privateKey).toBe("string");
    expect(privateKey).toMatch(pkcs8EncExp);

    expect(() => {
      testSignVerify(publicKey, privateKey);
    }).toThrow();

    testSignVerify(publicKey, {
      key: privateKey,
      passphrase: "top secret",
    });
  });

  describe("Test sync elliptic curve key generation with 'jwk' encoding and named curve", () => {
    ["P-384", "P-256", "P-521", "secp256k1"].forEach(curve => {
      const test = curve === "secp256k1" ? it.skip : it;
      test(`should work with ${curve}`, async () => {
        const { publicKey, privateKey } = generateKeyPairSync("ec", {
          namedCurve: curve,
          publicKeyEncoding: {
            format: "jwk",
          },
          privateKeyEncoding: {
            format: "jwk",
          },
        });
        expect(typeof publicKey).toBe("object");
        expect(typeof privateKey).toBe("object");
        expect(publicKey.x).toBe(privateKey.x);
        expect(publicKey.y).toBe(privateKey.y);
        expect(publicKey.d).toBeUndefined();
        expect(privateKey.d).toBeDefined();
        expect(publicKey.kty).toEqual("EC");
        expect(publicKey.kty).toEqual(privateKey.kty);
        expect(publicKey.crv).toEqual(curve);
        expect(publicKey.crv).toEqual(privateKey.crv);
      });
    });
  });

  describe("Test sync elliptic curve key generation with 'jwk' encoding and RSA.", () => {
    [512, 1024, 2048, 4096].forEach(modulusLength => {
      test(`should work with ${modulusLength}`, async () => {
        const { publicKey, privateKey } = generateKeyPairSync("rsa", {
          modulusLength,
          publicKeyEncoding: {
            format: "jwk",
          },
          privateKeyEncoding: {
            format: "jwk",
          },
        });
        expect(typeof publicKey).toEqual("object");
        expect(typeof privateKey).toEqual("object");
        expect(publicKey.kty).toEqual("RSA");
        expect(publicKey.kty).toEqual(privateKey.kty);
        expect(typeof publicKey.n).toEqual("string");
        expect(publicKey.n).toEqual(privateKey.n);
        expect(typeof publicKey.e).toEqual("string");
        expect(publicKey.e).toEqual(privateKey.e);
        expect(typeof privateKey.d).toEqual("string");
        expect(typeof privateKey.p).toEqual("string");
        expect(typeof privateKey.q).toEqual("string");
        expect(typeof privateKey.dp).toEqual("string");
        expect(typeof privateKey.dq).toEqual("string");
        expect(typeof privateKey.qi).toEqual("string");
      });
    });
  });

  describe("Test sync elliptic curve key generation with 'jwk' encoding", () => {
    ["ed25519", "ed448", "x25519", "x448"].forEach(type => {
      const test = type === "x448" || type === "ed448" ? it.skip : it;
      test(`should work with ${type}`, async () => {
        const { publicKey, privateKey } = generateKeyPairSync(type as "ed25519", {
          publicKeyEncoding: {
            format: "jwk",
          },
          privateKeyEncoding: {
            format: "jwk",
          },
        });

        expect(typeof publicKey).toEqual("object");
        expect(typeof privateKey).toEqual("object");
        expect(publicKey.x).toEqual(privateKey.x);
        expect(publicKey.d).toBeUndefined();
        expect(privateKey.d).toBeDefined();
        expect(publicKey.kty).toEqual("OKP");
        expect(publicKey.kty).toEqual(privateKey.kty);
        const expectedCrv = `${type.charAt(0).toUpperCase()}${type.slice(1)}`;
        expect(publicKey.crv).toEqual(expectedCrv);
        expect(publicKey.crv).toEqual(privateKey.crv);
      });
    });
  });

  test(`Test sync RSA key generation with an encrypted private key, but encoded as DER`, async () => {
    const { publicKey: publicKeyDER, privateKey } = generateKeyPairSync("rsa", {
      publicExponent: 0x10001,
      modulusLength: 512,
      publicKeyEncoding: {
        type: "pkcs1",
        format: "der",
      },
      privateKeyEncoding: {
        type: "pkcs1",
        format: "pem",
        cipher: "aes-256-cbc",
        passphrase: "secret",
      },
    });

    expect(Buffer.isBuffer(publicKeyDER)).toBeTrue();
    assertApproximateSize(publicKeyDER, 74);

    expect(typeof privateKey).toBe("string");
    expect(privateKey).toMatch(pkcs1EncExp("AES-256-CBC"));

    const publicKey = {
      key: publicKeyDER,
      type: "pkcs1",
      format: "der",
    };
    expect(() => {
      testEncryptDecrypt(publicKey, privateKey);
    }).toThrow();

    const key = { key: privateKey, passphrase: "secret" };
    testEncryptDecrypt(publicKey, key);
    testSignVerify(publicKey, key);
  });

  test(`Test sync RSA key generation with an encrypted private key`, async () => {
    const { publicKey: publicKeyDER, privateKey: privateKeyDER } = generateKeyPairSync("rsa", {
      publicExponent: 0x10001,
      modulusLength: 512,
      publicKeyEncoding: {
        type: "pkcs1",
        format: "der",
      },
      privateKeyEncoding: {
        type: "pkcs8",
        format: "der",
      },
    });

    expect(Buffer.isBuffer(publicKeyDER)).toBeTrue();
    assertApproximateSize(publicKeyDER, 74);

    expect(Buffer.isBuffer(privateKeyDER)).toBeTrue();

    const publicKey = {
      key: publicKeyDER,
      type: "pkcs1",
      format: "der",
    };
    const privateKey = {
      key: privateKeyDER,
      format: "der",
      type: "pkcs8",
      passphrase: "secret",
    };
    testEncryptDecrypt(publicKey, privateKey);
    testSignVerify(publicKey, privateKey);
  });

  test(`Test sync elliptic curve key generation, e.g. for ECDSA, with an encrypted private key`, async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", {
      namedCurve: "P-256",
      publicKeyEncoding: {
        type: "spki",
        format: "pem",
      },
      privateKeyEncoding: {
        type: "pkcs8",
        format: "pem",
        cipher: "aes-128-cbc",
        passphrase: "top secret",
      },
    });

    expect(typeof publicKey).toBe("string");
    expect(publicKey).toMatch(spkiExp);
    expect(typeof privateKey).toBe("string");
    expect(privateKey).toMatch(pkcs8EncExp);

    expect(() => {
      testSignVerify(publicKey, privateKey);
    }).toThrow();

    testSignVerify(publicKey, {
      key: privateKey,
      passphrase: "top secret",
    });
  });

  test(`Test sync explicit elliptic curve key generation with an encrypted private key`, async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
      publicKeyEncoding: {
        type: "spki",
        format: "pem",
      },
      privateKeyEncoding: {
        type: "sec1",
        format: "pem",
        cipher: "aes-128-cbc",
        passphrase: "secret",
      },
    });

    expect(typeof publicKey).toBe("string");
    expect(publicKey).toMatch(spkiExp);
    expect(typeof privateKey).toBe("string");
    expect(privateKey).toMatch(sec1EncExp("AES-128-CBC"));

    expect(() => {
      testSignVerify(publicKey, privateKey);
    }).toThrow();

    testSignVerify(publicKey, {
      key: privateKey,
      passphrase: "secret",
    });
  });

  test(`Test sync explicit elliptic curve key generation, e.g. for ECDSA, with a SEC1 private key`, async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
      publicKeyEncoding: {
        type: "spki",
        format: "pem",
      },
      privateKeyEncoding: {
        type: "sec1",
        format: "pem",
      },
    });

    expect(typeof publicKey).toBe("string");
    expect(publicKey).toMatch(spkiExp);
    expect(typeof privateKey).toBe("string");
    expect(privateKey).toMatch(sec1Exp);
    testSignVerify(publicKey, privateKey);
  });

  test(`Test sync elliptic curve key generation, e.g. for ECDSA, with an encrypted private key`, async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
      publicKeyEncoding: {
        type: "spki",
        format: "pem",
      },
      privateKeyEncoding: {
        type: "pkcs8",
        format: "pem",
        cipher: "aes-128-cbc",
        passphrase: "top secret",
      },
    });

    expect(typeof publicKey).toBe("string");
    expect(publicKey).toMatch(spkiExp);
    expect(typeof privateKey).toBe("string");
    expect(privateKey).toMatch(pkcs8EncExp);

    expect(() => {
      testSignVerify(publicKey, privateKey);
    }).toThrow();

    testSignVerify(publicKey, {
      key: privateKey,
      passphrase: "top secret",
    });
  });
  // SKIPED because we round the key size to the nearest multiple of 8 like documented
  test.skip(`this tests check that generateKeyPair returns correct bit length in KeyObject's asymmetricKeyDetails.`, async () => {
    // This tests check that generateKeyPair returns correct bit length in
    // https://github.com/nodejs/node/issues/46102#issuecomment-1372153541
    const { promise, resolve, reject } = Promise.withResolvers();
    generateKeyPair(
      "rsa",
      {
        modulusLength: 513,
      },
      (err, publicKey, privateKey) => {
        if (err) {
          return reject(err);
        }
        resolve({ publicKey, privateKey });
      },
    );

    const { publicKey, privateKey } = await (promise as Promise<{ publicKey: KeyObject; privateKey: KeyObject }>);
    expect(publicKey.asymmetricKeyDetails?.modulusLength).toBe(513);
    expect(privateKey.asymmetricKeyDetails?.modulusLength).toBe(513);
  });

  type TestRunInContextArg =
    { fn: typeof runInContext; isIsolated: true } | { fn: typeof runInThisContext; isIsolated?: false };

  function testRunInContext({ fn, isIsolated }: TestRunInContextArg) {
    if (isIsolated) {
      test("can generate key", () => {
        const context = createContext({ generateKeySync });
        const result = fn(`generateKeySync("aes", { length: 128 })`, context);
        expect(result).toBeDefined();
        const keybuf = result.export();
        expect(keybuf.byteLength).toBe(128 / 8);
      });
      test("can be used on another context", () => {
        const context = createContext({
          generateKeyPairSync,
          assertApproximateSize,
          testEncryptDecrypt,
          testSignVerify,
        });
        const result = fn(
          `
          const { publicKey: publicKeyDER, privateKey: privateKeyDER } = generateKeyPairSync(
            "rsa",
            {
              publicExponent: 0x10001,
              modulusLength: 512,
              publicKeyEncoding: {
                type: "pkcs1",
                format: "der",
              },
              privateKeyEncoding: {
                type: "pkcs8",
                format: "der",
              },
            }
          );

          assertApproximateSize(publicKeyDER, 74);

          const publicKey = {
            key: publicKeyDER,
            type: "pkcs1",
            format: "der",
          };
          const privateKey = {
            key: privateKeyDER,
            format: "der",
            type: "pkcs8",
            passphrase: "secret",
          };
          testEncryptDecrypt(publicKey, privateKey);
          testSignVerify(publicKey, privateKey);
        `,
          context,
        );
      });
    } else {
      test("can generate key", () => {
        const prop = randomProp();
        globalThis[prop] = generateKeySync;
        try {
          const result = fn(`${prop}("aes", { length: 128 })`);
          expect(result).toBeDefined();
          const keybuf = result.export();
          expect(keybuf.byteLength).toBe(128 / 8);
        } finally {
          delete globalThis[prop];
        }
      });
    }
  }
  describe("Script", () => {
    describe("runInContext()", () => {
      testRunInContext({
        fn: (code, context, options) => {
          const script = new Script(code, options);
          return script.runInContext(context);
        },
        isIsolated: true,
      });
    });
    describe("runInNewContext()", () => {
      testRunInContext({
        fn: (code, context, options) => {
          const script = new Script(code, options);
          return script.runInNewContext(context);
        },
        isIsolated: true,
      });
    });
    describe("runInThisContext()", () => {
      testRunInContext({
        fn: (code: string, options: any) => {
          const script = new Script(code, options);
          return script.runInThisContext();
        },
      });
    });
  });
});

test.todo("RSA-PSS should work", async () => {
  // Test RSA-PSS.
  const expectedKeyDetails = {
    modulusLength: 2048,
    publicExponent: 65537n,
  };
  {
    const { privateKey, publicKey } = generateKeyPairSync("rsa-pss", {
      modulusLength: 2048,
      publicExponent: 65537,
    });
    expect(publicKey.type).toBe("public");
    expect(publicKey.asymmetricKeyType).toBe("rsa-pss");
    expect(publicKey.asymmetricKeyDetails).toEqual(expectedKeyDetails);
    expect(privateKey.type).toBe("private");
    expect(privateKey.asymmetricKeyType).toBe("rsa-pss");
    expect(privateKey.asymmetricKeyDetails).toEqual(expectedKeyDetails);
    expect(() => publicKey.export({ format: "jwk" })).toThrow(/ERR_CRYPTO_JWK_UNSUPPORTED_KEY_TYPE/);
    expect(() => privateKey.export({ format: "jwk" })).toThrow(/ERR_CRYPTO_JWK_UNSUPPORTED_KEY_TYPE/);

    for (const key of [privateKey]) {
      // Any algorithm should work.
      for (const algo of ["sha1", "sha256"]) {
        // Any salt length should work.
        for (const saltLength of [undefined, 8, 10, 12, 16, 18, 20]) {
          const signature = sign(algo, Buffer.from("foo"), { key, saltLength });
          for (const pkey of [key, publicKey]) {
            const okay = verify(algo, Buffer.from("foo"), { key: pkey, saltLength }, signature);
            expect(okay).toBeTrue();
          }
        }
      }
    }
    // Exporting the key using PKCS#1 should not work since this would discard
    // any algorithm restrictions.
    expect(() => {
      publicKey.export({ format: "pem", type: "pkcs1" });
    }).toThrow(/ERR_CRYPTO_JWK_UNSUPPORTED_KEY_TYPE/);

    {
      // Unlike the previous key pair, this key pair contains an RSASSA-PSS-params
      // sequence. However, because all values in the RSASSA-PSS-params are set to
      // their defaults (see RFC 3447), the ASN.1 structure contains an empty
      // sequence. Node.js should add the default values to the key details.
      const { privateKey, publicKey } = generateKeyPairSync("rsa-pss", {
        modulusLength: 2048,
        publicExponent: 65537,
        hashAlgorithm: "sha1",
        mgf1HashAlgorithm: "sha1",
        saltLength: 20 as any,
      });

      expect(publicKey.type).toBe("public");
      expect(publicKey.asymmetricKeyType).toBe("rsa-pss");
      // RSA_get0_pss_params returns NULL. In OpenSSL, this function retries RSA-PSS
      // parameters associated with |RSA| objects, but BoringSSL does not support
      // the id-RSASSA-PSS key encoding.
      // We expect only modulusLength and publicExponent to be present.
      expect(publicKey.asymmetricKeyDetails).toEqual(expectedKeyDetails);
      expect(privateKey.type).toBe("private");
      expect(privateKey.asymmetricKeyType).toBe("rsa-pss");
    }
    {
      // This key pair enforces sha256 as the message digest and the MGF1
      // message digest and a salt length of at least 16 bytes.
      const { privateKey, publicKey } = generateKeyPairSync("rsa-pss", {
        modulusLength: 2048,
        publicExponent: 65537,
        hashAlgorithm: "sha256",
        saltLength: 16 as any,
      });
      expect(publicKey.type).toBe("public");
      expect(publicKey.asymmetricKeyType).toBe("rsa-pss");
      expect(privateKey.type).toBe("private");
      expect(privateKey.asymmetricKeyType).toBe("rsa-pss");
      for (const key of [privateKey]) {
        // Signing with anything other than sha256 should fail.
        expect(() => {
          sign("sha1", Buffer.from("foo"), key);
        }).toThrow(/digest not allowed/);
        // Signing with salt lengths less than 16 bytes should fail.
        // We don't enforce this yet because of BoringSSL's limitations. TODO: check this
        // for (const saltLength of [8, 10, 12]) {
        //   expect(() => {
        //     createSign("sha1").sign({ key, saltLength });
        //   }).toThrow(/pss saltlen too small/);
        // }
        // Signing with sha256 and appropriate salt lengths should work.
        for (const saltLength of [undefined, 16, 18, 20]) {
          const signature = sign("sha256", Buffer.from("foo"), { key, saltLength });
          for (const pkey of [key, publicKey]) {
            const okay = verify("sha256", Buffer.from("foo"), { key: pkey, saltLength }, signature);
            expect(okay).toBeTrue();
          }
        }
      }
    }

    // TODO: check how to use MGF1 and saltLength using BoringSSL
    //   {
    //     // This key enforces sha512 as the message digest and sha256 as the MGF1
    //     // message digest.
    //     const publicPem =
    //       fixtures.readKey('rsa_pss_public_2048_sha512_sha256_20.pem');
    //     const privatePem =
    //       fixtures.readKey('rsa_pss_private_2048_sha512_sha256_20.pem');
    //     const publicKey = createPublicKey(publicPem);
    //     const privateKey = createPrivateKey(privatePem);
    //     const expectedKeyDetails = {
    //       modulusLength: 2048,
    //       publicExponent: 65537n,
    //       hashAlgorithm: 'sha512',
    //       mgf1HashAlgorithm: 'sha256',
    //       saltLength: 20
    //     };
    //     assert.strictEqual(publicKey.type, 'public');
    //     assert.strictEqual(publicKey.asymmetricKeyType, 'rsa-pss');
    //     assert.deepStrictEqual(publicKey.asymmetricKeyDetails, expectedKeyDetails);
    //     assert.strictEqual(privateKey.type, 'private');
    //     assert.strictEqual(privateKey.asymmetricKeyType, 'rsa-pss');
    //     assert.deepStrictEqual(privateKey.asymmetricKeyDetails, expectedKeyDetails);
    //     // Node.js usually uses the same hash function for the message and for MGF1.
    //     // However, when a different MGF1 message digest algorithm has been
    //     // specified as part of the key, it should automatically switch to that.
    //     // This behavior is required by sections 3.1 and 3.3 of RFC4055.
    //     for (const key of [privatePem, privateKey]) {
    //       // sha256 matches the MGF1 hash function and should be used internally,
    //       // but it should not be permitted as the main message digest algorithm.
    //       for (const algo of ['sha1', 'sha256']) {
    //         assert.throws(() => {
    //           createSign(algo).sign(key);
    //         }, /digest not allowed/);
    //       }
    //       // sha512 should produce a valid signature.
    //       const signature = createSign('sha512')
    //                         .update('foo')
    //                         .sign(key);
    //       for (const pkey of [key, publicKey, publicPem]) {
    //         const okay = createVerify('sha512')
    //                      .update('foo')
    //                      .verify(pkey, signature);
    //         assert.ok(okay);
    //       }
    //     }
    //   }
    // }
  }
});

test("Ed25519 should work", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");

  expect(publicKey.type).toBe("public");
  expect(publicKey.asymmetricKeyType).toBe("ed25519");

  expect(privateKey.type).toBe("private");
  expect(privateKey.asymmetricKeyType).toBe("ed25519");

  // TODO: this should be an empty object. Node doesn't always include the details.
  expect(privateKey.asymmetricKeyDetails).toBeObject();
  expect(publicKey.asymmetricKeyDetails).toBeObject();

  {
    const signature = sign(undefined, Buffer.from("foo"), privateKey);
    const okay = verify(undefined, Buffer.from("foo"), publicKey, signature);
    expect(okay).toBeTrue();
  }
});

test("ECDSA should work", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });

  expect(publicKey.type).toBe("public");
  expect(publicKey.asymmetricKeyType).toBe("ec");
  expect(publicKey.asymmetricKeyDetails).toEqual({ namedCurve: "prime256v1" });
  expect(privateKey.type).toBe("private");
  expect(privateKey.asymmetricKeyType).toBe("ec");
  expect(privateKey.asymmetricKeyDetails).toEqual({ namedCurve: "prime256v1" });

  // default format (DER)
  {
    const signature = sign("sha256", Buffer.from("foo"), privateKey);
    expect(signature.byteLength).not.toBe(64);
    const okay = verify("sha256", Buffer.from("foo"), publicKey, signature);
    expect(okay).toBeTrue();
  }
  // IeeeP1363 format
  {
    const signature = sign("sha256", Buffer.from("foo"), { key: privateKey, dsaEncoding: "ieee-p1363" });
    expect(signature.byteLength).toBe(64);

    const okay = verify("sha256", Buffer.from("foo"), { key: publicKey, dsaEncoding: "ieee-p1363" }, signature);
    expect(okay).toBeTrue();
  }
  // DER format
  {
    const signature = sign("sha256", Buffer.from("foo"), { key: privateKey, dsaEncoding: "der" });
    expect(signature.byteLength).not.toBe(64);

    const okay = verify("sha256", Buffer.from("foo"), { key: publicKey, dsaEncoding: "der" }, signature);
    expect(okay).toBeTrue();
  }

  expect(() => {
    //@ts-ignore
    sign("sha256", Buffer.from("foo"), { key: privateKey, dsaEncoding: "kjshdakjshd" });
  }).toThrow(/The property 'options.dsaEncoding' is invalid. Received 'kjshdakjshd'/);

  expect(() => {
    const signature = sign("sha256", Buffer.from("foo"), privateKey);
    //@ts-ignore
    verify("sha256", Buffer.from("foo"), { key: publicKey, dsaEncoding: "ieee-p136" }, signature);
  }).toThrow(/The property 'options.dsaEncoding' is invalid. Received 'ieee-p136'/);

  expect(() => {
    //@ts-ignore
    const signature = sign("sha256", Buffer.from("foo"), { key: privateKey, dsaEncoding: "ieee-p136" });
    verify("sha256", Buffer.from("foo"), { key: publicKey, dsaEncoding: "der" }, signature);
  }).toThrow(/The property 'options.dsaEncoding' is invalid. Received 'ieee-p136'/);
});

test.each(["ED448", "X448"])("generateKeyPairSync('ec') rejects namedCurve %s", namedCurve => {
  expect(() => generateKeyPairSync("ec", { namedCurve })).toThrow(
    expect.objectContaining({ name: "Error", code: "ERR_OSSL_EVP_UNSUPPORTED_ALGORITHM" }),
  );
});

function randomProp() {
  return "prop" + crypto.randomUUID().replace(/-/g, "");
}

describe("generateKeyPair('dh')", () => {
  const prime = getDiffieHellman("modp5").getPrime();
  const secret = (ours: { privateKey: KeyObject }, theirs: { publicKey: KeyObject }) =>
    diffieHellman({ privateKey: ours.privateKey, publicKey: theirs.publicKey });

  test.each([
    ["sync", generateKeyPairSync],
    ["async", promisify(generateKeyPair)],
  ] as const)("%s: a group and its prime give keys that agree on a secret", async (_, generate) => {
    const fromGroup = await generate("dh", { group: "modp5" });
    const fromPrime = await generate("dh", { prime });
    expect([fromGroup.publicKey.asymmetricKeyType, fromPrime.privateKey.asymmetricKeyType]).toEqual(["dh", "dh"]);
    expect(secret(fromGroup, fromPrime)).toHaveLength(prime.length);
    expect(secret(fromGroup, fromPrime)).toEqual(secret(fromPrime, fromGroup));
  });

  test("a secret keeps its leading zeros", () => {
    // 2 ** 512 + 75: all but 75 residues fit in 64 of its 65 bytes.
    const prime = Buffer.concat([Buffer.of(1), Buffer.alloc(63), Buffer.of(75)]);
    const [alice, bob] = [0, 1].map(() => generateKeyPairSync("dh", { prime, generator: 2 }));
    expect(secret(alice, bob)).toHaveLength(65);
    expect(secret(alice, bob)[0]).toBe(0);
    expect(secret(alice, bob)).toEqual(secret(bob, alice));
  });

  test("uses the generator", () => {
    const [two, three, alsoThree] = [2, 3, 3].map(generator => generateKeyPairSync("dh", { prime, generator }));
    expect(secret(three, alsoThree)).toEqual(secret(alsoThree, three));
    expect(() => secret(two, three)).toThrow();
  });

  test("structuredClone() and postMessage() keep the keys usable", async () => {
    const [alice, bob]: any[] = [0, 1].map(() => generateKeyPairSync("dh", { group: "modp5" } as any));
    const keys = { privateKey: alice.privateKey, publicKey: bob.publicKey };
    expect(diffieHellman(structuredClone(keys))).toEqual(secret(bob, alice));

    const { port1, port2 } = new MessageChannel();
    const { promise, resolve, reject } = Promise.withResolvers<MessageEvent>();
    port2.onmessage = resolve;
    port2.onmessageerror = reject;
    try {
      port1.postMessage(keys);
      expect(diffieHellman((await promise).data)).toEqual(secret(bob, alice));
    } finally {
      port1.close();
    }
  });
});

test("generateKeyPair passes the thrown Error to the callback when key export fails", async () => {
  const { promise, resolve } = Promise.withResolvers<Error & { code?: string }>();
  // P-224 keygen succeeds, JWK export does not, driving the caught-exception
  // branch of the async completion. Node surfaces the Error object itself.
  generateKeyPair(
    "ec",
    {
      namedCurve: "secp224r1",
      publicKeyEncoding: { format: "jwk" },
      privateKeyEncoding: { format: "jwk" },
    } as any,
    err => resolve(err as any),
  );
  const err = await promise;
  expect(err).toBeInstanceOf(Error);
  expect(err.code).toBe("ERR_CRYPTO_JWK_UNSUPPORTED_CURVE");
  expect(err.message).toContain("Unsupported JWK EC curve");
});

// The async crypto jobs (generateKeyPair, sign, diffieHellman, hkdf, ...) run
// on the work pool and complete on the JS thread. The native job ctx must be
// freed before the JS callback is invoked: a callback that never returns
// (process.exit()) would otherwise strand everything the ctx still owns (the
// generated EVP_PKEY, key refs, BIGNUMs). These children run with leak
// checking on, so a stranded OpenSSL allocation fails the child with a
// LeakSanitizer report.
describe.skipIf(!isASAN)("async crypto jobs: process.exit() in the callback leaks nothing", () => {
  const lsanEnv = {
    ...bunEnv,
    BUN_DESTRUCT_VM_ON_EXIT: "1",
    ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=1"].filter(Boolean).join(":"),
    LSAN_OPTIONS: `print_suppressions=0:suppressions=${path.join(import.meta.dirname, "../../../leaksan.supp")}`,
  };
  const cases = {
    "generateKeyPair (KeyObject output)": `crypto.generateKeyPair("rsa", { modulusLength: 512 }, done);`,
    "generateKeyPair (encrypted PEM output)": `crypto.generateKeyPair("rsa", {
        modulusLength: 512,
        publicKeyEncoding: { type: "spki", format: "pem" },
        privateKeyEncoding: { type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: "secret" },
      }, done);`,
    "sign": `{
        const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
        crypto.sign("sha256", Buffer.from("data"), privateKey, done);
      }`,
    "diffieHellman": `{
        const a = crypto.generateKeyPairSync("x25519", {});
        const b = crypto.generateKeyPairSync("x25519", {});
        crypto.diffieHellman({ privateKey: a.privateKey, publicKey: b.publicKey }, done);
      }`,
    "hkdf": `crypto.hkdf("sha256", "key", "salt", "info", 32, done);`,
    "checkPrime": `crypto.checkPrime(7n, done);`,
    "generatePrime": `crypto.generatePrime(64, done);`,
    "generateKey (secret)": `crypto.generateKey("hmac", { length: 256 }, done);`,
    // The second path to the same leak: the completion task is enqueued but
    // never dispatched (the spin keeps the JS thread busy until exit), so the
    // shutdown release of queued jobs must free the ctx.
    "generateKeyPair (exit before completion dispatch)": `{
        crypto.generateKeyPair("rsa", { modulusLength: 512 }, () => {});
        const end = Bun.nanoseconds() + 1_000_000_000;
        while (Bun.nanoseconds() < end) {}
        process.exit(0);
      }`,
  };

  for (const [name, snippet] of Object.entries(cases)) {
    test.concurrent(name, async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const crypto = require("crypto");
             const done = err => {
               if (err) { console.error(err); process.exit(2); }
               process.exit(0);
             };
             ${snippet}`,
        ],
        env: lsanEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).not.toContain("LeakSanitizer");
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    });
  }
});

test("workers use a key that they share for the first time at once", async () => {
  using dir = tempDir("shared-keys", {
    "main.mjs": `
      import crypto from "node:crypto";
      import { once } from "node:events";
      import { readFileSync } from "node:fs";
      import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

      const message = Buffer.from("message");
      const use = ({ rsa, ec, dh }) =>
        JSON.stringify([
          crypto.sign("sha256", message, rsa),
          crypto.verify("sha256", message, ec.publicKey, crypto.sign("sha256", message, ec.privateKey)),
          crypto.diffieHellman(ec),
          crypto.diffieHellman(dh),
          ec.privateKey.export({ format: "der", type: "sec1" }),
          ec.privateKey.export({ format: "der", type: "pkcs8" }),
          ec.publicKey.export({ format: "raw-public", type: "compressed" }),
        ]);

      if (isMainThread) {
        const keys = {
          rsa: crypto.createPrivateKey(readFileSync(process.argv[2])),
          ec: crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }),
          dh: crypto.generateKeyPairSync("dh", { group: "modp5" }),
        };
        const start = new Int32Array(new SharedArrayBuffer(4));
        const workers = [0, 1, 2].map(() => new Worker(import.meta.path, { workerData: { keys, start } }));
        const messages = () => Promise.all(workers.map(worker => once(worker, "message")));
        await messages();
        const results = messages();
        Atomics.store(start, 0, 1);
        Atomics.notify(start, 0);
        const expected = use(keys);
        console.log((await results).map(([result]) => result === expected).join());
      } else {
        parentPort.postMessage("waiting");
        Atomics.wait(workerData.start, 0, 0);
        parentPort.postMessage(use(workerData.keys));
      }
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.mjs", path.join(import.meta.dir, "fixtures", "rsa_private_2048.pem")],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "true,true,true\n", stderr: "", exitCode: 0 });
});

test("worker.terminate() during createPrivateKey from an EC JWK doesn't crash", async () => {
  const rounds = isDebug || isASAN ? 2 : 6;
  using dir = tempDir("ec-jwk-terminate", {
    "main.mjs": `
      import { createPrivateKey, generateKeyPairSync } from "node:crypto";

      if (Bun.isMainThread) {
        for (let round = 0; round < ${rounds}; round++) {
          const workers = Array.from({ length: 4 }, () => new Worker(import.meta.url));
          await Promise.all(
            workers.map(
              worker =>
                new Promise((resolve, reject) => {
                  worker.onmessage = resolve;
                  worker.onerror = event => reject(event.error ?? new Error(event.message));
                }),
            ),
          );
          const closed = Promise.all(
            workers.map(worker => new Promise(resolve => worker.addEventListener("close", resolve, { once: true }))),
          );
          for (const worker of workers) worker.terminate();
          await closed;
        }
        console.log("survived");
      } else {
        const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
        // Leading zero bytes don't change the scalar, but they make decoding "d" dominate each import.
        jwk.d = Buffer.concat([Buffer.alloc(768 * 1024), Buffer.from(jwk.d, "base64url")]).toString("base64url");
        createPrivateKey({ key: jwk, format: "jwk" });
        postMessage("busy");
        for (;;) createPrivateKey({ key: jwk, format: "jwk" });
      }
    `,
  });

  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.mjs"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "survived\n", stderr: "", exitCode: 0 });
});
