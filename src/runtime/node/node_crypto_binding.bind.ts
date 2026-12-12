import * as b from "../../codegen/bindgen-lib.ts";
import { randomIntCallbackCell } from "../../codegen/builtins/host/native-cells.ts";
import * as table from "../../codegen/builtins/lib.ts";
import { KeyObject } from "./crypto/KeyObject.bind.ts";

export default b.module({ rustPath: "crate::node::crypto" });

const INT32_MAX = 2 ** 31 - 1;
const UINT32_MAX = 2 ** 32 - 1;

const js = { capability: "js", throws: true } as const;
/** The bytes of the view are written once the operation has ended, and then the callback is called. */
const fillsLater = {
  buf: [...table.retainedByNativeCode, table.writesContents()],
  callback: table.retainedByNativeCode,
};
/** The callback goes to `process.nextTick` with `undefined` and the number, and nowhere else. */
const queuesCallback = {
  callback: [
    table.storedIn(table.nativeCell(randomIntCallbackCell)),
    table.called({
      afterwards: "TouchesOnlyWhatRowNames",
      times: "Later",
      this: table.undefined,
      args: [table.undefined, table.f64],
      result: "Ignored",
    }),
  ],
};

const stringOrBufferNames = ["string", "ArrayBuffer", "Buffer", "TypedArray", "DataView"];
const passwordAndSaltNames = { password: stringOrBufferNames, salt: stringOrBufferNames };
const stringOrBuffer = b.bytes({ from: ["string", "buffer"], held: "handle" });
/** For a job: the body copies the bytes once nothing more can run JavaScript. */
const stringOrBufferHandle = b.bytes({ from: ["string", "buffer"], string: "asIs", held: "handle" });
const passwordAndSaltHandles = { password: stringOrBufferHandle, salt: stringOrBufferHandle };
const bufferNames = ["ArrayBuffer", "ArrayBufferView"];
const keylen = b.u32.validateInteger(0, INT32_MAX);

const pbkdf2Parameters = {
  iterations: b.u32.validateInteger(1, INT32_MAX),
  keylen,
};

export const RandomUUIDOptions = b.dictionary(
  { disableEntropyCache: { type: b.bool.default(false), expected: ["boolean"] } },
  { reportedAs: "options" },
);
const randomUUID = {
  args: { options: RandomUUIDOptions.default({}) },
  expected: { options: ["object"] },
  returns: b.string,
  length: 1,
  capability: "heap",
} as const;

const optionalUint32 = b.u32.validateInteger().optional;
export const ScryptOptions = b.dictionary(
  {
    N: optionalUint32,
    cost: optionalUint32,
    r: optionalUint32,
    blockSize: optionalUint32,
    p: optionalUint32,
    parallelization: optionalUint32,
    maxmem: b.u64.validateInteger().optional,
  },
  { allowArray: true, nonObjectAsEmpty: true, reportedAs: "" },
);

const positiveUint32 = b.u32.validateInteger(1, UINT32_MAX);
const bytes = b.bytes({ from: ["buffer"], held: "handle" });
const argon2Parameters = {
  message: bytes,
  nonce: bytes,
  parallelism: positiveUint32,
  tagLength: positiveUint32,
  memory: positiveUint32,
  passes: positiveUint32,
  secret: bytes,
  associatedData: bytes,
  /** `kArgon2Types` of `crypto.ts`. */
  variant: b.u8.validateInteger(0, 2),
};

/** The body checks the arguments, in the order and with the messages of Node. */
const anyArguments = (...names: string[]) => Object.fromEntries(names.map(name => [name, b.any]));
const snakeCase = (name: string) => name.replace(/[A-Z]/g, letter => "_" + letter.toLowerCase());
const inModule = (module: string, functions: Record<string, object>) =>
  Object.fromEntries(
    Object.entries(functions).map(([name, options]) => [
      name,
      { rustPath: `crate::node::crypto::${module}::${snakeCase(name)}`, ...options },
    ]),
  );
const taking = (names: string[], returns?: b.Type) => ({ args: anyArguments(...names), returns, ...js }) as const;
const method = (names: string[], returns?: b.Type, length = names.length) =>
  ({ ...taking(names, returns), length, invalidThis: "throwAsNode" }) as const;
const chainable = (length: number) =>
  ({ ...method(["key", "encoding"], b.self, length), passThis: true, answersThis: true }) as const;
const heap = { capability: "heap", throws: true } as const;
const heapMethod = { ...heap, invalidThis: "throwAsNode" } as const;
const shape = { jsType: "JSC::ObjectType", configurable: true, estimatedSize: true } as const;
const encoded = b.any.returning("string", "Buffer");
const isFromStream = b.bool.default(false);
const update = (returns: b.Type, length: number) =>
  ({ ...method([], returns, length), args: { data: b.any, encoding: b.any, isFromStream } }) as const;

export const Hash = b.class({
  rustPath: "crate::node::crypto::hash::Hash",
  ...shape,
  construct: taking(["algorithm", "options"]),
  proto: {
    update: update(b.bool, 1),
    digest: { ...method([], encoded, 1), args: { encoding: b.any, isFromStream } },
  },
});

export const Hmac = b.class({
  rustPath: "crate::node::crypto::hash::Hmac",
  ...shape,
  construct: taking(["algorithm", "key", "options"]),
  proto: { update: update(b.bool, 1), digest: method(["encoding"], encoded) },
});

export const Sign = b.class({
  rustPath: "crate::node::crypto::sign::Sign",
  ...shape,
  construct: taking(["algorithm"]),
  proto: { update: method(["data", "encoding"]), sign: method(["key", "encoding"], encoded) },
});

export const Verify = b.class({
  rustPath: "crate::node::crypto::sign::Verify",
  ...shape,
  construct: taking(["algorithm"]),
  proto: { update: method(["data", "encoding"]), verify: method(["key", "signature", "encoding"], b.bool) },
});

export const Cipher = b.class({
  rustPath: "crate::node::crypto::cipher::Cipher",
  ...shape,
  construct: { args: { isDecipher: b.bool, ...anyArguments("cipher", "key", "iv", "options") }, ...js },
  proto: {
    update: update(b.bufferSource, 2),
    final: method([], b.bufferSource),
    setAutoPadding: { args: { padding: b.bool.loose }, ...heapMethod },
    getAuthTag: { returns: b.bufferSource, ...heapMethod },
    setAuthTag: method(["tag", "encoding"], undefined, 1),
    setAAD: { ...method(["aad", "options"]), rustName: "set_aad" },
  },
});

const exchange = {
  rustTarget: "crate::node::crypto::diffie_hellman::Exchange",
  ...shape,
  own: { verifyError: { getter: b.i32, invalidThis: "throwAsNode", configurable: true } },
} as const;
const exchangeMethods = {
  generateKeys: method(["encoding"], encoded, 0),
  computeSecret: method(["key", "inputEncoding", "outputEncoding"], encoded, 1),
  getPrime: method(["encoding"], encoded, 0),
  getGenerator: method(["encoding"], encoded, 0),
  getPublicKey: method(["encoding"], encoded, 0),
  getPrivateKey: method(["encoding"], encoded, 0),
};
const primeAndGenerator = ["sizeOrKey", "keyEncoding", "generator", "generatorEncoding"];

export const DiffieHellman = b.class({
  rustPath: "crate::node::crypto::diffie_hellman::DiffieHellman",
  ...exchange,
  construct: { ...taking(primeAndGenerator), length: 2 },
  call: taking(primeAndGenerator, b.self),
  proto: { ...exchangeMethods, setPublicKey: chainable(1), setPrivateKey: chainable(1) },
});

export const DiffieHellmanGroup = b.class({
  rustPath: "crate::node::crypto::diffie_hellman::DiffieHellmanGroup",
  ...exchange,
  construct: { ...taking(["name"]), rustName: "construct_group" },
  call: { ...taking(["name"], b.self), rustName: "call_group" },
  proto: exchangeMethods,
});

export const ECDH = b.class({
  rustPath: "crate::node::crypto::diffie_hellman::ECDH",
  ...shape,
  construct: { ...taking(["curve"]), length: 2 },
  call: taking(["curve"], b.self),
  static: {
    convertKey: { ...taking(["key", "curve", "inputEncoding", "outputEncoding", "format"], encoded), length: 3 },
  },
  proto: {
    getPublicKey: method(["encoding", "format"], encoded),
    getPrivateKey: method(["encoding"], encoded),
    setPublicKey: chainable(2),
    setPrivateKey: chainable(2),
    generateKeys: method(["encoding", "format"], encoded, 0),
    computeSecret: method(["key", "inputEncoding", "outputEncoding"], encoded),
  },
});

export const CipherInfo = b.dictionary(
  {
    mode: b.string.local,
    name: b.string.local,
    nid: b.i32,
    keyLength: b.u32,
    blockSize: b.any,
    ivLength: b.any,
  },
  { nullPrototype: true },
);
export const KeyPair = b.dictionary({ publicKey: b.any, privateKey: b.any });

const names = { returns: b.jsArray, ...heap } as const;
const readsSpkac = { args: { spkac: b.bufferSource.allowShared }, returns: b.any, ...heap } as const;
const transforms = taking(["key", "buffer"], b.bufferSource);
const keyObject = b.instance(() => KeyObject);

export const crypto = b.namespace({
  ...inModule("x509_certificate", {
    certVerifySpkac: readsSpkac,
    certExportPublicKey: readsSpkac,
    certExportChallenge: readsSpkac,
  }),
  ...inModule("hash", {
    getHashes: names,
    oneShotDigest: {
      args: {
        algorithm: b.string.local,
        input: b.bytes({ from: ["string", "buffer", "blob"] }),
        encoding: b.string.local,
        outputLength: b.u32.optional,
        hasDigestOptions: b.bool.default(false),
      },
      expected: { input: ["string", "Buffer", "TypedArray", "DataView"] },
      returns: b.any,
      ...heap,
    },
  }),
  ...inModule("cipher", {
    getCiphers: names,
    getCipherInfo: { ...taking(["nameOrNid", "options"], CipherInfo.optional), length: 1 },
    publicEncrypt: transforms,
    publicDecrypt: transforms,
    privateEncrypt: transforms,
    privateDecrypt: transforms,
  }),
  ...inModule("sign", {
    sign: taking(["algorithm", "data", "key", "callback"], b.any),
    verify: { ...taking(["algorithm", "data", "key", "signature", "callback"], b.any), length: 4 },
  }),
  ...inModule("diffie_hellman", {
    getCurves: names,
    diffieHellman: taking(["options", "callback"], b.any),
  }),
  ...inModule("prime", {
    generatePrime: taking(["size", "options", "callback"]),
    generatePrimeSync: taking(["size", "options"], b.any),
    checkPrime: taking(["candidate", "options", "callback"]),
    checkPrimeSync: taking(["candidate", "options"], b.any),
  }),
  ...inModule("kdf", {
    hkdf: taking(["digest", "ikm", "salt", "info", "keylen", "callback"]),
    hkdfSync: taking(["digest", "ikm", "salt", "info", "keylen"], b.any),
  }),
  ...inModule("key_object", {
    createSecretKey: taking(["key", "encoding"], keyObject),
    createPublicKey: taking(["key"], keyObject),
    createPrivateKey: taking(["key"], keyObject),
  }),
  ...inModule("keygen", {
    generateKey: taking(["type", "options", "callback"]),
    generateKeySync: taking(["type", "options"], b.any),
    generateKeyPair: taking(["type", "options", "callback"]),
    generateKeyPairSync: taking(["type", "options"], KeyPair),
  }),
  pbkdf2: [
    /** `callback` is optional so that a call without one is this overload and reports `digest` first. The body reports the missing `callback`. */
    {
      args: { ...passwordAndSaltHandles, ...pbkdf2Parameters, digest: b.string.local, callback: b.callable.optional },
      expected: { ...passwordAndSaltNames, digest: ["string"], callback: ["function"] },
      rustPath: "crate::node::crypto::kdf::pbkdf2",
      length: 6,
      ...js,
    },
    {
      args: { ...passwordAndSaltHandles, ...pbkdf2Parameters, callback: b.callable },
      expected: { ...passwordAndSaltNames, callback: ["function"] },
      rustPath: "crate::node::crypto::kdf::pbkdf2_without_digest",
      ...js,
    },
  ],
  pbkdf2Sync: {
    args: { password: stringOrBuffer, salt: stringOrBuffer, ...pbkdf2Parameters, digest: b.string.local },
    expected: { ...passwordAndSaltNames, digest: ["string"] },
    returns: b.bufferSource,
    rustPath: "crate::node::crypto::kdf::pbkdf2_sync",
    ...js,
  },
  randomInt: [
    {
      args: { min: b.f64, max: b.f64, callback: b.callable.optional },
      expected: { min: ["a safe integer"], max: ["a safe integer"], callback: ["function"] },
      returns: b.f64.optional,
      rustPath: "crate::node::crypto::random_int_between",
      uses: queuesCallback,
      length: 2,
      ...js,
    },
    {
      args: { max: b.f64, callback: b.callable.optional },
      expected: { max: ["a safe integer"], callback: ["function"] },
      returns: b.f64.optional,
      rustPath: "crate::node::crypto::random_int_below",
      uses: queuesCallback,
      ...js,
    },
  ],
  randomFill: [
    {
      args: { buf: b.bufferSource.allowShared, offset: b.f64, size: b.f64.optional, callback: b.callable },
      expected: { buf: bufferNames, offset: ["number"], size: ["number"], callback: ["function"] },
      rustPath: "crate::node::crypto::random_fill_range",
      uses: fillsLater,
      length: 4,
      ...js,
    },
    {
      args: { buf: b.bufferSource.allowShared, offset: b.f64, callback: b.callable },
      expected: { buf: bufferNames, offset: ["number"], callback: ["function"] },
      rustPath: "crate::node::crypto::random_fill_from_offset",
      uses: fillsLater,
      ...js,
    },
    {
      args: { buf: b.bufferSource.allowShared, callback: b.callable },
      expected: { buf: bufferNames, callback: ["function"] },
      rustPath: "crate::node::crypto::random_fill_all",
      uses: fillsLater,
      ...js,
    },
  ],
  randomFillSync: {
    args: { buf: b.bufferSource.allowShared, offset: b.f64.default(0), size: b.f64.optional },
    expected: { buf: bufferNames, offset: ["number"], size: ["number"] },
    returns: b.bufferSource.allowShared,
    length: 3,
    capability: "heap",
    throws: true,
  },
  randomUUID,
  randomUUIDv7: { ...randomUUID, rustPath: "crate::node::crypto::random_uuid_v7" },
  randomBytes: {
    args: { size: b.f64, callback: b.callable.optional },
    expected: { size: ["number"], callback: ["function"] },
    returns: b.bufferSource.optional,
    length: 2,
    capability: "js",
    throws: true,
  },
  secureHeapUsed: {},
  getFips: { returns: b.i32 },
  setFips: { length: 1 },
  setEngine: { length: 2, capability: "heap", throws: true },
  scrypt: [
    {
      args: { ...passwordAndSaltHandles, keylen, options: ScryptOptions, callback: b.callable },
      expected: { ...passwordAndSaltNames, callback: ["function"] },
      rustPath: "crate::node::crypto::kdf::scrypt",
      length: 5,
      ...js,
    },
    {
      args: { ...passwordAndSaltHandles, keylen, callback: b.callable },
      expected: { ...passwordAndSaltNames, callback: ["function"] },
      rustPath: "crate::node::crypto::kdf::scrypt_with_defaults",
      ...js,
    },
  ],
  scryptSync: {
    args: { password: stringOrBuffer, salt: stringOrBuffer, keylen, options: ScryptOptions },
    expected: passwordAndSaltNames,
    returns: b.bufferSource,
    rustPath: "crate::node::crypto::kdf::scrypt_sync",
    ...js,
  },
  argon2: {
    args: { ...argon2Parameters, callback: b.callable },
    rustPath: "crate::node::crypto::kdf::argon2",
    ...js,
  },
  argon2Sync: {
    args: argon2Parameters,
    returns: b.bufferSource,
    rustPath: "crate::node::crypto::kdf::argon2_sync",
    ...js,
  },
});
