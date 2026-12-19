import { expect, it } from "bun:test";
import {
  BinaryLike,
  CipherGCM,
  createCipheriv,
  createDecipheriv,
  DecipherGCM,
  getCipherInfo,
  randomBytes,
} from "crypto";

/**
 * Perform a sample encryption and decryption
 * @param algo Algorithm to use
 * @param key Encryption key
 * @param iv Initialization vector if applicable
 */
const sampleEncryptDecrypt = (algo: string, key: BinaryLike, iv: BinaryLike | null): boolean => {
  const plaintext = "Out of the mountain of despair, a stone of hope.";

  const cipher = createCipheriv(algo, key, iv);
  let ciph = cipher.update(plaintext, "utf8", "hex");
  ciph += cipher.final("hex");

  const decipher = createDecipheriv(algo, key, iv);
  let txt = decipher.update(ciph, "hex", "utf8");
  txt += decipher.final("utf8");

  return plaintext === txt;
};

/**
 * Perform a sample encryption and decryption
 * @param algo Algorithm to use
 * @param key Encryption key
 * @param iv Initialization vector if applicable
 */
const sampleEncryptDecryptGCM = (algo: string, key: BinaryLike, iv: BinaryLike | null): boolean => {
  const plaintext = "Out of the mountain of despair, a stone of hope.";

  const cipher = createCipheriv(algo, key, iv) as import("crypto").CipherGCM;
  let ciph = cipher.update(plaintext, "utf8", "hex");
  ciph += cipher.final("hex");

  const decipher = createDecipheriv(algo, key, iv) as import("crypto").DecipherGCM;
  decipher.setAuthTag(cipher.getAuthTag());
  let txt = decipher.update(ciph, "hex", "utf8");
  txt += decipher.final("utf8");

  return plaintext === txt;
};

it("should encrypt & decrypt using update & final interface", () => {
  const plaintext = "Out of the mountain of despair, a stone of hope.";

  const key = randomBytes(32);
  const iv = randomBytes(16);

  const cipher = createCipheriv("aes-256-cbc", key, iv);
  let ciph = cipher.update(plaintext, "utf8", "hex");
  ciph += cipher.final("hex");

  const decipher = createDecipheriv("aes-256-cbc", key, iv);
  let txt = decipher.update(ciph, "hex", "utf8");
  txt += decipher.final("utf8");

  expect(txt).toBe(plaintext);
});

it("should encrypt & decrypt using streaming interface", () => {
  const plaintext = "Out of the mountain of despair, a stone of hope.";

  const key = randomBytes(32);
  const iv = randomBytes(16);

  // Since Node 26, read() with no size returns one buffered chunk at a time,
  // so drain the stream instead of assuming a single read returns everything.
  const readAll = stream => {
    const chunks: Buffer[] = [];
    for (let chunk; (chunk = stream.read()) !== null;) chunks.push(chunk);
    return Buffer.concat(chunks);
  };

  const cipher = createCipheriv("aes-256-cbc", key, iv);
  cipher.end(plaintext);
  let ciph = readAll(cipher);

  const decipher = createDecipheriv("aes-256-cbc", key, iv);
  decipher.end(ciph);
  let txt = readAll(decipher).toString("utf8");

  expect(txt).toBe(plaintext);
});

it("should fail when cipher is not defined", () => {
  expect(() => createCipheriv(null as unknown as string, randomBytes(32), randomBytes(16))).toThrow();
});

it("should fail when key is not defined", () => {
  expect(() => createCipheriv("aes-256-cbc", null as unknown as BinaryLike, randomBytes(16))).toThrow();
});

it("should fail when iv is not defined", () => {
  expect(() => createCipheriv("aes-256-cbc", randomBytes(32), null as unknown as BinaryLike)).toThrow();
});

it("should fail when key length is invalid", () => {
  expect(() => createCipheriv("aes-128-cbc", randomBytes(15), randomBytes(16))).toThrow();
  expect(() => createCipheriv("aes-256-cbc", randomBytes(31), randomBytes(16))).toThrow();
  expect(() => createCipheriv("aes-192-cbc", randomBytes(23), randomBytes(12))).toThrow();
});

it("should fail when iv length is invalid", () => {
  expect(() => createCipheriv("aes-128-cbc", randomBytes(16), randomBytes(15))).toThrow();
  expect(() => createCipheriv("aes-256-cbc", randomBytes(16), randomBytes(31))).toThrow();
  expect(() => createCipheriv("aes-192-cbc", randomBytes(16), randomBytes(11))).toThrow();
});

it("only zero-sized iv or null should be accepted in ECB mode", () => {
  expect(sampleEncryptDecrypt("aes-128-ecb", randomBytes(16), Buffer.alloc(0))).toBe(true);
  expect(sampleEncryptDecrypt("aes-128-ecb", randomBytes(16), null)).toBe(true);
  expect(() => createCipheriv("aes-128-ecb", randomBytes(16), randomBytes(16))).toThrow();
});

it("bf-ecb has no ivLength and ignores an IV", () => {
  expect(getCipherInfo("bf-ecb")!.ivLength).toBeUndefined();
  for (const iv of [null, "", Buffer.alloc(8)]) {
    const cipher = createCipheriv("bf-ecb", Buffer.alloc(8), iv).setAutoPadding(false);
    expect(cipher.update(Buffer.alloc(8), undefined, "hex") + cipher.final("hex")).toBe("4ef997456198dd78");
  }
});

it("should allow only valid iv lengths in GCM mode", () => {
  expect(sampleEncryptDecryptGCM("aes-256-gcm", randomBytes(32), randomBytes(1))).toBe(true);
  expect(sampleEncryptDecryptGCM("aes-256-gcm", randomBytes(32), randomBytes(96))).toBe(true);
  expect(sampleEncryptDecryptGCM("aes-256-gcm", randomBytes(32), randomBytes(128))).toBe(true);
});

it("should reject GCM IVs longer than 128 bytes", () => {
  // Node.js (OpenSSL 3) caps GCM IV length at 1024 bits / 128 bytes.
  const invalidIV = { code: "ERR_CRYPTO_INVALID_IV" };
  for (const algo of ["aes-128-gcm", "aes-192-gcm", "aes-256-gcm"] as const) {
    const key = randomBytes(algo === "aes-128-gcm" ? 16 : algo === "aes-192-gcm" ? 24 : 32);
    expect(() => createCipheriv(algo, key, Buffer.alloc(128))).not.toThrow();
    expect(() => createCipheriv(algo, key, Buffer.alloc(129))).toThrow(expect.objectContaining(invalidIV));
    expect(() => createCipheriv(algo, key, Buffer.alloc(4096))).toThrow(expect.objectContaining(invalidIV));
    expect(() => createDecipheriv(algo, key, Buffer.alloc(129))).toThrow(expect.objectContaining(invalidIV));
  }
});

const referencePlaintext = "Out of the mountain of despair, a stone of hope.";

const references = {
  "aes-128-ecb": {
    iv: "",
    key: "cd44a845618733f41669b81ec91ba2f0",
    ciphertext:
      "6df4d1e637cca154462e2a7436312b03055cd08a3cc57edc0c1296940c4ec50348f2c25c667986d80a7e979a4c720ca00bff25383c2b2bc5e4c5aa82e785c165",
    authTag: null,
  },
  "aes-128-cbc": {
    iv: "43a5e1e3b0a716aa8b9a1574b2ac86ad",
    key: "c88964a004457c1f49b641f8a6bbf5d8",
    ciphertext:
      "92482a5a78b2a657c8c1f20d37457d652c8d0b0220d493bfaacb8835159d910d69df3b10be67589e85a0a9114ea3fd2fccff835f861a4297cc3bd6b4a65b4589",
    authTag: null,
  },
  aes128: {
    iv: "ab0c635f3f86ac997fb556f9b7fe8e76",
    key: "c91eb04c29d58b34669cf717e4acecbb",
    ciphertext:
      "72855bf0d5744eeb5772221df2ebd3c966f8712cdd207fbd265b9a45cc9d6df8cad41972650503a0dbfc672ff4093fec1238fd0ad960a4be15b2d599d1fc12ac",
    authTag: null,
  },
  "aes-128-cfb": {
    iv: "608a3a6ba9c3aa0ba90be65fa5df03aa",
    key: "ee235a102b6bca616a65d0ca74b238d7",
    ciphertext: "8497dba3f7f3252e7f5f3cf2c49c5e16cd83da98a942532537a77283afb875ec5a865020ced4242615edb7ec2eaf7e6c",
    authTag: null,
  },

  // BoringSSL does not support these modes
  // "aes-128-cfb8": {
  //   iv: "3021d44812302ae0312c9ef523f01bf5",
  //   key: "20787258b5d2a166262ecc6e3e917a58",
  //   ciphertext: "db4596b2f0d7a74bea91a1d715e1327ca149591f5bc64d19fde7138eacfa5dd0da503596dcc66bc771edcf14b6eb8f69",
  //   authTag: null,
  // },
  // "aes-128-cfb1": {
  //   iv: "c91453a0182f1efeeb4525ed96b0aad3",
  //   key: "26bfaea72f720475528cc5b2bfd5cf2e",
  //   ciphertext: "5d3f5c646140be734f9283e67759f8b06340cc96a8bb21b591cfd43a48cc2941decdd9b4aea13b7c5c7a48d443c8d384",
  //   authTag: null,
  // },

  "aes-128-ofb": {
    iv: "ca6bf9503134e3a4bad0890a973d4189",
    key: "f4687e40072a015e25d927e13b7318c4",
    ciphertext: "281d5e352b1b093de2918c4db8e4065e2e911515ca7583ebb0206d0149bfac1e4ad15d120d708c543171bd908ce290a2",
    authTag: null,
  },
  "aes-128-ctr": {
    iv: "a934743ec98c1c4d335bdba13c05a2f4",
    key: "74d127cd01a0615761d94b69f82846eb",
    ciphertext: "a61309b2bb64dc900961136daa502f607b36854f766f8db5fa4a0d5fd4c969209f942d0727ce11c0c7e48b11c840d9c4",
    authTag: null,
  },
  "aes-128-gcm": {
    iv: "3941a463832c24e6d9dd3698652b6698",
    key: "83d0dbb3e74480502f3532ae3462532f",
    ciphertext: "85a0b803d532e2a810a2e4737136d33dece7f8b8d9ce32e1a875677b7889d90cd8082ba35e23ddb70e87d965feedf3f0",
    authTag: "60c15ca251ffe5578b6cb06feb45f2b9",
  },
};

it("should encrypt & decrypt well-known values", () => {
  Object.entries(references).forEach(([algo, params]) => {
    const decipher = createDecipheriv(
      algo,
      Buffer.from(params.key, "hex"),
      Buffer.from(params.iv, "hex"),
    ) as DecipherGCM;
    if (params.authTag) {
      decipher.setAuthTag(Buffer.from(params.authTag, "hex"));
    }

    let plaintext = decipher.update(params.ciphertext, "hex", "utf8");
    plaintext += decipher.final("utf8");

    expect(plaintext).toBe(referencePlaintext);

    const cipher = createCipheriv(algo, Buffer.from(params.key, "hex"), Buffer.from(params.iv, "hex")) as CipherGCM;
    let ciphertext = cipher.update(referencePlaintext, "utf8", "hex");
    ciphertext += cipher.final("hex");

    expect(ciphertext).toBe(params.ciphertext);
    if (params.authTag) {
      expect(cipher.getAuthTag().toString("hex")).toBe(params.authTag);
    }
  });
});

// The second update() takes all of the input but one byte.
it.each([0, 1, 8191, 8192, 8193, 8194, 100_000])("should decrypt %p bytes in GCM mode", length => {
  const zeros = Buffer.alloc(16);
  const plain = Buffer.alloc(length, "abc");
  const cipher = createCipheriv("aes-128-gcm", zeros, zeros);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const decipher = createDecipheriv("aes-128-gcm", zeros, zeros).setAuthTag(cipher.getAuthTag());
  const parts = [decipher.update(encrypted.subarray(0, 1)), decipher.update(encrypted.subarray(1)), decipher.final()];
  expect(Buffer.concat(parts).equals(plain)).toBe(true);
});

it("should work with authTagLength missing from options", () => {
  const cipher = createCipheriv("aes-128-gcm", randomBytes(16), randomBytes(16), {});
  cipher.update("hi");
  cipher.final();
  const authTag = cipher.getAuthTag();
  expect(authTag.length).toBe(16);
});

it("should not accept negative authTagLength, or other coercable values", () => {
  const lengths = [-2, true, new Number(12), {}];

  for (const length of lengths) {
    expect(() => {
      createCipheriv("aes-128-gcm", randomBytes(16), randomBytes(16), {
        authTagLength: length as any,
      });
    }).toThrow(`The property 'options.authTagLength' is invalid. Received `);
  }
});

it.each([2 ** 31, 2 ** 32 - 2])(
  "should print an authTagLength of %p as unsigned in ERR_CRYPTO_INVALID_AUTH_TAG",
  authTagLength => {
    expect(() => createCipheriv("aes-128-gcm", Buffer.alloc(16), Buffer.alloc(16), { authTagLength })).toThrow(
      expect.objectContaining({
        name: "TypeError",
        code: "ERR_CRYPTO_INVALID_AUTH_TAG",
        message: `Invalid authentication tag length: ${authTagLength}`,
      }),
    );
  },
);

it("should ignore authTagLength for non-authenticated cipher modes", () => {
  // aes-128-cbc is not an authenticated mode. Node only retains
  // options.authTagLength for authenticated modes, so getAuthTag() must report
  // an invalid state here rather than returning a buffer of the requested size.
  const cipher = createCipheriv("aes-128-cbc", randomBytes(16), randomBytes(16), {
    authTagLength: 4096,
  } as any) as CipherGCM;
  cipher.update("hi");
  cipher.final();
  expect(() => cipher.getAuthTag()).toThrow();

  // Authenticated modes still honor a valid authTagLength.
  const gcm = createCipheriv("aes-128-gcm", randomBytes(16), randomBytes(12), { authTagLength: 12 });
  gcm.update("hi");
  gcm.final();
  expect(gcm.getAuthTag().length).toBe(12);
});

it.each([
  ["ctsMode", "CS1"],
  ["xtsStandard", "IEEE"],
])("should fail when the cipher does not support options.%s", (name, value) => {
  expect(() => createCipheriv("aes-128-cbc", Buffer.alloc(16), Buffer.alloc(16), { [name]: value })).toThrow(
    expect.objectContaining({
      name: "Error",
      code: "ERR_CRYPTO_UNSUPPORTED_OPERATION",
      message: `aes-128-cbc does not support the ${name} option`,
    }),
  );
});

it("should check the iv before options.ctsMode", () => {
  expect(() => createCipheriv("aes-128-cbc", Buffer.alloc(16), "", { ctsMode: "CS1" } as any)).toThrow(
    expect.objectContaining({ name: "TypeError", code: "ERR_CRYPTO_INVALID_IV" }),
  );
});

it("setAutoPadding(false) after update() keeps the block a padded decipher holds back", () => {
  const [key, iv] = [Buffer.alloc(16, 1), Buffer.alloc(16, 2)];
  const encrypt = (text: string, padding: boolean) => {
    const cipher = createCipheriv("aes-128-cbc", key, iv).setAutoPadding(padding);
    return Buffer.concat([cipher.update(text), cipher.final()]);
  };
  const blocks = encrypt("0123456789abcdefFEDCBA9876543210", false);
  const run = (encrypted: Buffer[], toggles: boolean[]) => {
    const decipher = createDecipheriv("aes-128-cbc", key, iv);
    const out = [decipher.update(encrypted[0]).toString()];
    for (const padding of toggles) decipher.setAutoPadding(padding);
    for (const chunk of encrypted.slice(1)) out.push(decipher.update(chunk).toString());
    return [...out, decipher.final().toString()];
  };
  expect({
    thenFinal: run([blocks], [false]),
    thenUpdate: run([blocks.subarray(0, 16), blocks.subarray(16)], [false]),
    midBlock: run([blocks.subarray(0, 20), blocks.subarray(20)], [false]),
    backOn: run([encrypt("hello", true)], [false, true]),
  }).toEqual({
    thenFinal: ["0123456789abcdef", "FEDCBA9876543210"],
    thenUpdate: ["", "0123456789abcdefFEDCBA9876543210", ""],
    midBlock: ["0123456789abcdef", "FEDCBA9876543210", ""],
    backOn: ["", "hello"],
  });
});
