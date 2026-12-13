import * as b from "../../codegen/bindgen-lib.ts";
import { randomIntCallbackCell } from "../../codegen/builtins/host/native-cells.ts";
import * as table from "../../codegen/builtins/lib.ts";
import { KeyObject } from "./crypto/key_object.bind.ts";

export default b.module({ rustPath: "crate::node::crypto" });

const INT32_MAX = 2 ** 31 - 1;
const UINT32_MAX = 2 ** 32 - 1;

const js = { capability: "js", throws: true } as const;
const heap = { capability: "heap", throws: true } as const;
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
const stringOrBufferAsIs = b.bytes({ from: ["string", "buffer"], string: "asIs", held: "handle" });
const passwordAndSaltAsIs = { password: stringOrBufferAsIs, salt: stringOrBufferAsIs };
const bufferNames = ["ArrayBuffer", "ArrayBufferView"];
/** Setting the properties of an error from BoringSSL can run a setter. */
const derivesSync = { returns: b.bufferSource, ...js } as const;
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
const unchecked = (...names: string[]) => Object.fromEntries(names.map(name => [name, b.any]));
const fn = (args: Record<string, b.Type>, returns?: b.Type) => ({ args, returns, ...js }) as const;
const method = (args: Record<string, b.Type>, returns?: b.Type, length = Object.keys(args).length) =>
  ({ ...fn(args, returns), length, invalidThis: "throwAsNode" }) as const;
const heapMethod = { ...heap, invalidThis: "throwAsNode" } as const;
const shape = { jsType: "JSC::ObjectType", configurable: true, estimatedSize: true } as const;
const encoded = b.any.returning("string", "Buffer");

/** Node's `_transform()` and `_flush()` go to the handle, past the checks of `update()` and `digest()`. */
export const CalledBy = b.enumeration(["method", "stream"]);
const calledBy = CalledBy.default("method");
const updateArguments = { ...unchecked("data", "encoding"), calledBy };

export const Hash = b.class({
  rustPath: "crate::node::crypto::hash::Hash",
  ...shape,
  construct: fn(unchecked("algorithm", "options")),
  proto: {
    update: method(updateArguments, b.bool, 1),
    digest: method({ encoding: b.any, calledBy }, encoded, 1),
  },
});

export const Hmac = b.class({
  rustPath: "crate::node::crypto::hash::Hmac",
  ...shape,
  construct: fn(unchecked("algorithm", "key", "options")),
  proto: { update: method(updateArguments, b.bool, 1), digest: method(unchecked("encoding"), encoded) },
});

const signBase = { rustTarget: "crate::node::crypto::sign::SignBase", ...shape } as const;

export const Sign = b.class({
  rustPath: "crate::node::crypto::sign::Sign",
  ...signBase,
  construct: { ...fn(unchecked("algorithm")), rustName: "construct_sign" },
  proto: { update: method(unchecked("data", "encoding")), sign: method(unchecked("key", "encoding"), encoded) },
});

export const Verify = b.class({
  rustPath: "crate::node::crypto::sign::Verify",
  ...signBase,
  construct: { ...fn(unchecked("algorithm")), rustName: "construct_verify" },
  proto: {
    update: method(unchecked("data", "encoding")),
    verify: method(unchecked("key", "signature", "encoding"), b.bool),
  },
});

export const CipherKind = b.enumeration(["cipher", "decipher"]);

export const Cipher = b.class({
  rustPath: "crate::node::crypto::cipher::Cipher",
  ...shape,
  construct: fn({ kind: CipherKind, ...unchecked("cipher", "key", "iv", "options") }),
  proto: {
    update: method(updateArguments, b.bufferSource, 2),
    final: method({}, b.bufferSource),
    setAutoPadding: { args: { padding: b.bool.loose }, ...heapMethod },
    getAuthTag: { returns: b.bufferSource, ...heapMethod },
    setAuthTag: method(unchecked("tag", "encoding"), undefined, 1),
    setAAD: { ...method(unchecked("aad", "options")), rustName: "set_aad" },
  },
});

const keySetter = (length: number) =>
  ({ ...method(unchecked("key", "encoding"), b.self, length), passThis: true, answersThis: true }) as const;
const computeSecretArguments = unchecked("key", "inputEncoding", "outputEncoding");
const diffieHellmanBase = {
  rustTarget: "crate::node::crypto::diffie_hellman::DiffieHellmanBase",
  ...shape,
  own: { verifyError: { getter: b.i32, invalidThis: "throwAsNode", configurable: true } },
} as const;
const diffieHellmanBaseMethods = {
  generateKeys: method(unchecked("encoding"), encoded, 0),
  computeSecret: method(computeSecretArguments, encoded, 1),
  getPrime: method(unchecked("encoding"), encoded, 0),
  getGenerator: method(unchecked("encoding"), encoded, 0),
  getPublicKey: method(unchecked("encoding"), encoded, 0),
  getPrivateKey: method(unchecked("encoding"), encoded, 0),
};
const primeAndGenerator = unchecked("sizeOrKey", "keyEncoding", "generator", "generatorEncoding");

export const DiffieHellman = b.class({
  rustPath: "crate::node::crypto::diffie_hellman::DiffieHellman",
  ...diffieHellmanBase,
  construct: { ...fn(primeAndGenerator), length: 2 },
  call: fn(primeAndGenerator, b.self),
  proto: { ...diffieHellmanBaseMethods, setPublicKey: keySetter(1), setPrivateKey: keySetter(1) },
});

export const DiffieHellmanGroup = b.class({
  rustPath: "crate::node::crypto::diffie_hellman::DiffieHellmanGroup",
  ...diffieHellmanBase,
  construct: { ...fn(unchecked("name")), rustName: "construct_group" },
  call: { ...fn(unchecked("name"), b.self), rustName: "call_group" },
  proto: diffieHellmanBaseMethods,
});

export const ECDH = b.class({
  rustPath: "crate::node::crypto::diffie_hellman::ECDH",
  ...shape,
  construct: { ...fn(unchecked("curve")), length: 2 },
  call: fn(unchecked("curve"), b.self),
  static: {
    convertKey: { ...fn(unchecked("key", "curve", "inputEncoding", "outputEncoding", "format"), encoded), length: 3 },
  },
  proto: {
    getPublicKey: method(unchecked("encoding", "format"), encoded),
    getPrivateKey: method(unchecked("encoding"), encoded),
    setPublicKey: keySetter(2),
    setPrivateKey: keySetter(2),
    generateKeys: method(unchecked("encoding", "format"), encoded, 0),
    computeSecret: method(computeSecretArguments, encoded),
  },
});

export const CipherInfo = b.dictionary(
  {
    mode: b.string.local,
    name: b.string.local,
    nid: b.i32,
    keyLength: b.u32,
    /** This and the next are there as `undefined`, where `.optional` would leave them out. */
    blockSize: b.any,
    ivLength: b.any,
  },
  { nullPrototype: true },
);
export const KeyPair = b.dictionary({ publicKey: b.any, privateKey: b.any });

const listsNames = { returns: b.array(b.string.utf8) } as const;
/** An empty string stands for what cannot be read. */
const readsSpkac = (result: "boolean" | "Buffer") =>
  ({ args: { spkac: b.bufferSource.allowShared }, returns: b.any.returning(result, "string"), ...heap }) as const;
const rsaCipher = fn(unchecked("key", "buffer"), b.bufferSource);
const keyObject = b.instance(() => KeyObject);
const hkdfArguments = unchecked("digest", "key", "salt", "info", "length");

export const crypto = b.namespace({
  certVerifySpkac: { ...readsSpkac("boolean"), rustPath: "crate::node::crypto::spkac::cert_verify_spkac" },
  certExportPublicKey: { ...readsSpkac("Buffer"), rustPath: "crate::node::crypto::spkac::cert_export_public_key" },
  certExportChallenge: { ...readsSpkac("Buffer"), rustPath: "crate::node::crypto::spkac::cert_export_challenge" },
  getHashes: { ...listsNames, rustPath: "crate::node::crypto::hash::get_hashes" },
  oneShotDigest: {
    args: {
      algorithm: b.string.local,
      /** Only Bun takes a Blob. */
      input: b.bytes({ from: ["string", "buffer", "blob"] }),
      encoding: b.string.local,
      outputLength: b.u32.optional,
      hasDigestOptions: b.bool.default(false),
    },
    expected: { input: ["string", "Buffer", "TypedArray", "DataView"] },
    returns: encoded,
    rustPath: "crate::node::crypto::hash::one_shot_digest",
    ...heap,
  },
  getCiphers: { ...listsNames, rustPath: "crate::node::crypto::cipher::get_ciphers" },
  getCipherInfo: {
    ...fn(unchecked("nameOrNid", "options"), CipherInfo.optional),
    length: 1,
    rustPath: "crate::node::crypto::cipher::get_cipher_info",
  },
  publicEncrypt: { ...rsaCipher, rustPath: "crate::node::crypto::cipher::public_encrypt" },
  publicDecrypt: { ...rsaCipher, rustPath: "crate::node::crypto::cipher::public_decrypt" },
  privateEncrypt: { ...rsaCipher, rustPath: "crate::node::crypto::cipher::private_encrypt" },
  privateDecrypt: { ...rsaCipher, rustPath: "crate::node::crypto::cipher::private_decrypt" },
  sign: {
    ...fn(unchecked("algorithm", "data", "key", "callback"), b.any),
    rustPath: "crate::node::crypto::sign::sign",
  },
  verify: {
    ...fn(unchecked("algorithm", "data", "key", "signature", "callback"), b.any),
    length: 4,
    rustPath: "crate::node::crypto::sign::verify",
  },
  getCurves: { ...listsNames, rustPath: "crate::node::crypto::diffie_hellman::get_curves" },
  diffieHellman: {
    ...fn(unchecked("options", "callback"), b.any),
    rustPath: "crate::node::crypto::diffie_hellman::diffie_hellman",
  },
  generatePrime: {
    ...fn(unchecked("size", "options", "callback")),
    rustPath: "crate::node::crypto::prime::generate_prime",
  },
  generatePrimeSync: {
    ...fn(unchecked("size", "options"), b.any),
    rustPath: "crate::node::crypto::prime::generate_prime_sync",
  },
  checkPrime: {
    ...fn(unchecked("candidate", "options", "callback")),
    rustPath: "crate::node::crypto::prime::check_prime",
  },
  checkPrimeSync: {
    ...fn(unchecked("candidate", "options"), b.any.returning("boolean")),
    rustPath: "crate::node::crypto::prime::check_prime_sync",
  },
  hkdf: { ...fn({ ...hkdfArguments, callback: b.any }), rustPath: "crate::node::crypto::kdf::hkdf" },
  hkdfSync: { ...fn(hkdfArguments, b.any.returning("ArrayBuffer")), rustPath: "crate::node::crypto::kdf::hkdf_sync" },
  createSecretKey: {
    ...fn(unchecked("key", "encoding"), keyObject),
    rustPath: "crate::node::crypto::key_object::create_secret_key",
  },
  createPublicKey: {
    ...fn(unchecked("key"), keyObject),
    rustPath: "crate::node::crypto::key_object::create_public_key",
  },
  createPrivateKey: {
    ...fn(unchecked("key"), keyObject),
    rustPath: "crate::node::crypto::key_object::create_private_key",
  },
  generateKey: {
    ...fn(unchecked("type", "options", "callback")),
    rustPath: "crate::node::crypto::keygen::generate_key",
  },
  generateKeySync: {
    ...fn(unchecked("type", "options"), b.any.returning("object")),
    rustPath: "crate::node::crypto::keygen::generate_key_sync",
  },
  generateKeyPair: {
    ...fn(unchecked("type", "options", "callback")),
    rustPath: "crate::node::crypto::keygen::generate_key_pair",
  },
  generateKeyPairSync: {
    ...fn(unchecked("type", "options"), KeyPair),
    rustPath: "crate::node::crypto::keygen::generate_key_pair_sync",
  },
  pbkdf2: [
    /** `callback` is optional so that a call without one is this overload and reports `digest` first. The body reports the missing `callback`. */
    {
      args: { ...passwordAndSaltAsIs, ...pbkdf2Parameters, digest: b.string.local, callback: b.callable.optional },
      expected: { ...passwordAndSaltNames, digest: ["string"], callback: ["function"] },
      rustPath: "crate::node::crypto::kdf::pbkdf2",
      length: 6,
      ...js,
    },
    {
      args: { ...passwordAndSaltAsIs, ...pbkdf2Parameters, callback: b.callable },
      expected: { ...passwordAndSaltNames, callback: ["function"] },
      rustPath: "crate::node::crypto::kdf::pbkdf2_without_digest",
      ...js,
    },
  ],
  pbkdf2Sync: {
    args: { password: stringOrBuffer, salt: stringOrBuffer, ...pbkdf2Parameters, digest: b.string.local },
    expected: { ...passwordAndSaltNames, digest: ["string"] },
    rustPath: "crate::node::crypto::kdf::pbkdf2_sync",
    ...derivesSync,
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
      args: { ...passwordAndSaltAsIs, keylen, options: ScryptOptions, callback: b.callable },
      expected: { ...passwordAndSaltNames, callback: ["function"] },
      rustPath: "crate::node::crypto::kdf::scrypt",
      length: 5,
      ...js,
    },
    {
      args: { ...passwordAndSaltAsIs, keylen, callback: b.callable },
      expected: { ...passwordAndSaltNames, callback: ["function"] },
      rustPath: "crate::node::crypto::kdf::scrypt_with_defaults",
      ...js,
    },
  ],
  scryptSync: {
    args: { password: stringOrBuffer, salt: stringOrBuffer, keylen, options: ScryptOptions },
    expected: passwordAndSaltNames,
    rustPath: "crate::node::crypto::kdf::scrypt_sync",
    ...derivesSync,
  },
  argon2: {
    args: { ...argon2Parameters, callback: b.callable },
    rustPath: "crate::node::crypto::kdf::argon2",
    ...js,
  },
  argon2Sync: {
    args: argon2Parameters,
    rustPath: "crate::node::crypto::kdf::argon2_sync",
    ...derivesSync,
  },
});
