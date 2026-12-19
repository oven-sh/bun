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
/** `.view` takes no reference to the string: dropping the last one can run the finalizer of an addon. */
export const PasswordOrSalt = b.union({ text: b.string.allowStringObject.view, buffer: b.bufferSource.allowShared });
const passwordAndSalt = { password: PasswordOrSalt, salt: PasswordOrSalt };
const bufferNames = ["ArrayBuffer", "ArrayBufferView"];
/** Setting the properties of an error from BoringSSL can run a setter. */
const syncKdf = { returns: b.bufferSource, ...js } as const;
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
const anyParameters = (...names: string[]) => Object.fromEntries(names.map(name => [name, b.any]));
const jsFunction = (args: Record<string, b.Type>, returns?: b.Type) => ({ args, returns, ...js }) as const;
const jsMethod = (args: Record<string, b.Type>, returns?: b.Type, length = Object.keys(args).length) =>
  ({ ...jsFunction(args, returns), length, invalidThis: "throwAsNode" }) as const;
const heapMethod = { ...heap, invalidThis: "throwAsNode" } as const;
const cryptoClass = { jsType: "JSC::ObjectType", configurable: true, estimatedSize: true } as const;
const stringOrBufferResult = b.any.returning("string", "Buffer");
/** `kFromStream` of `crypto.ts`. */
const isFromStream = b.bool.default(false);
const updateParameters = { ...anyParameters("data", "encoding"), isFromStream };

export const Hash = b.class({
  rustPath: "crate::node::crypto::hash::Hash",
  ...cryptoClass,
  construct: jsFunction(anyParameters("algorithm", "options")),
  proto: {
    update: jsMethod(updateParameters, b.bool, 1),
    digest: jsMethod({ encoding: b.any, isFromStream }, stringOrBufferResult, 1),
  },
});

export const Hmac = b.class({
  rustPath: "crate::node::crypto::hash::Hmac",
  ...cryptoClass,
  construct: jsFunction(anyParameters("algorithm", "key", "options")),
  proto: {
    update: jsMethod(updateParameters, b.bool, 1),
    digest: jsMethod(anyParameters("encoding"), stringOrBufferResult),
  },
});

const signBase = { rustTarget: "crate::node::crypto::sign::SignBase", ...cryptoClass } as const;
const signConstructor = { args: { algorithm: b.string.local }, expected: { algorithm: ["string"] }, ...heap } as const;

export const Sign = b.class({
  rustPath: "crate::node::crypto::sign::Sign",
  ...signBase,
  construct: { ...signConstructor, rustName: "construct_sign" },
  proto: {
    update: jsMethod(anyParameters("data", "encoding")),
    sign: jsMethod(anyParameters("key", "encoding"), stringOrBufferResult),
  },
});

export const Verify = b.class({
  rustPath: "crate::node::crypto::sign::Verify",
  ...signBase,
  construct: { ...signConstructor, rustName: "construct_verify" },
  proto: {
    update: jsMethod(anyParameters("data", "encoding")),
    verify: jsMethod(anyParameters("key", "signature", "encoding"), b.bool),
  },
});

export const Cipher = b.class({
  rustPath: "crate::node::crypto::cipher::Cipher",
  ...cryptoClass,
  construct: jsFunction({ isDecipher: b.bool, ...anyParameters("cipher", "key", "iv", "options") }),
  proto: {
    update: jsMethod(updateParameters, b.bufferSource, 2),
    final: jsMethod({}, b.bufferSource),
    setAutoPadding: { args: { autoPadding: b.bool.loose }, ...heapMethod },
    getAuthTag: { returns: b.bufferSource, ...heapMethod },
    setAuthTag: jsMethod(anyParameters("tag", "encoding"), undefined, 1),
    setAAD: { ...jsMethod(anyParameters("aad", "options")), rustName: "set_aad" },
  },
});

const keySetter = (length: number) =>
  ({ ...jsMethod(anyParameters("key", "encoding"), b.self, length), passThis: true, answersThis: true }) as const;
const computeSecretParameters = anyParameters("key", "inputEncoding", "outputEncoding");
const diffieHellmanBase = {
  rustTarget: "crate::node::crypto::diffie_hellman::DiffieHellmanBase",
  ...cryptoClass,
  own: { verifyError: { getter: b.i32, invalidThis: "throwAsNode", configurable: true } },
} as const;
const diffieHellmanBaseMethods = {
  generateKeys: jsMethod(anyParameters("encoding"), stringOrBufferResult, 0),
  computeSecret: jsMethod(computeSecretParameters, stringOrBufferResult, 1),
  getPrime: jsMethod(anyParameters("encoding"), stringOrBufferResult, 0),
  getGenerator: jsMethod(anyParameters("encoding"), stringOrBufferResult, 0),
  getPublicKey: jsMethod(anyParameters("encoding"), stringOrBufferResult, 0),
  getPrivateKey: jsMethod(anyParameters("encoding"), stringOrBufferResult, 0),
};
const diffieHellmanParameters = anyParameters("sizeOrKey", "keyEncoding", "generator", "generatorEncoding");

export const DiffieHellman = b.class({
  rustPath: "crate::node::crypto::diffie_hellman::DiffieHellman",
  ...diffieHellmanBase,
  construct: { ...jsFunction(diffieHellmanParameters), length: 2, rustName: "construct_diffie_hellman" },
  call: { ...jsFunction(diffieHellmanParameters, b.self), rustName: "call_diffie_hellman" },
  proto: { ...diffieHellmanBaseMethods, setPublicKey: keySetter(1), setPrivateKey: keySetter(1) },
});

export const DiffieHellmanGroup = b.class({
  rustPath: "crate::node::crypto::diffie_hellman::DiffieHellmanGroup",
  ...diffieHellmanBase,
  construct: { ...jsFunction(anyParameters("name")), rustName: "construct_group" },
  call: { ...jsFunction(anyParameters("name"), b.self), rustName: "call_group" },
  proto: diffieHellmanBaseMethods,
});

export const ECDH = b.class({
  rustPath: "crate::node::crypto::diffie_hellman::ECDH",
  ...cryptoClass,
  construct: { ...jsFunction(anyParameters("curve")), length: 2 },
  call: jsFunction(anyParameters("curve"), b.self),
  static: {
    convertKey: {
      ...jsFunction(anyParameters("key", "curve", "inputEncoding", "outputEncoding", "format"), stringOrBufferResult),
      length: 3,
    },
  },
  proto: {
    getPublicKey: jsMethod(anyParameters("encoding", "format"), stringOrBufferResult),
    getPrivateKey: jsMethod(anyParameters("encoding"), stringOrBufferResult),
    setPublicKey: keySetter(2),
    setPrivateKey: keySetter(2),
    generateKeys: jsMethod(anyParameters("encoding", "format"), stringOrBufferResult, 0),
    computeSecret: jsMethod(computeSecretParameters, stringOrBufferResult),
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

const nameList = { returns: b.array(b.string.utf8) } as const;
/** An empty string stands for what cannot be read. */
const spkacFunction = (result: "boolean" | "Buffer") =>
  ({ args: { spkac: b.bufferSource.allowShared }, returns: b.any.returning(result, "string"), ...heap }) as const;
const rsaCipher = jsFunction(anyParameters("key", "buffer"), b.bufferSource);
const keyObject = b.instance(() => KeyObject);
const hkdfParameters = anyParameters("digest", "key", "salt", "info", "length");

const oneShotDigest = (input: b.Type) =>
  ({
    args: {
      algorithm: b.string.local,
      input,
      encoding: b.string.local,
      outputLength: b.u32.optional,
      hasDigestOptions: b.bool.default(false),
    },
    expected: { input: ["string", "Buffer", "TypedArray", "DataView"] },
    returns: stringOrBufferResult,
    ...heap,
  }) as const;

export const crypto = b.namespace({
  certVerifySpkac: { ...spkacFunction("boolean"), rustPath: "crate::node::crypto::spkac::cert_verify_spkac" },
  certExportPublicKey: { ...spkacFunction("Buffer"), rustPath: "crate::node::crypto::spkac::cert_export_public_key" },
  certExportChallenge: { ...spkacFunction("Buffer"), rustPath: "crate::node::crypto::spkac::cert_export_challenge" },
  getHashes: { ...nameList, rustPath: "crate::node::crypto::hash::get_hashes" },
  oneShotDigest: [
    { ...oneShotDigest(b.string.local), rustPath: "crate::node::crypto::hash::one_shot_digest_string" },
    // Not in Node: an ArrayBuffer or a Blob.
    {
      ...oneShotDigest(b.bytes({ from: ["buffer", "blob"] })),
      rustPath: "crate::node::crypto::hash::one_shot_digest_bytes",
    },
  ],
  getCiphers: { ...nameList, rustPath: "crate::node::crypto::cipher::get_ciphers" },
  getCipherInfo: {
    ...jsFunction(anyParameters("nameOrNid", "options"), CipherInfo.optional),
    length: 1,
    rustPath: "crate::node::crypto::cipher::get_cipher_info",
  },
  publicEncrypt: { ...rsaCipher, rustPath: "crate::node::crypto::cipher::public_encrypt" },
  publicDecrypt: { ...rsaCipher, rustPath: "crate::node::crypto::cipher::public_decrypt" },
  privateEncrypt: { ...rsaCipher, rustPath: "crate::node::crypto::cipher::private_encrypt" },
  privateDecrypt: { ...rsaCipher, rustPath: "crate::node::crypto::cipher::private_decrypt" },
  sign: {
    ...jsFunction(anyParameters("algorithm", "data", "key", "callback"), b.any),
    rustPath: "crate::node::crypto::sign::sign_one_shot",
  },
  verify: {
    ...jsFunction(anyParameters("algorithm", "data", "key", "signature", "callback"), b.any),
    length: 4,
    rustPath: "crate::node::crypto::sign::verify_one_shot",
  },
  getCurves: { ...nameList, rustPath: "crate::node::crypto::diffie_hellman::get_curves" },
  diffieHellman: {
    ...jsFunction(anyParameters("options", "callback"), b.any),
    rustPath: "crate::node::crypto::diffie_hellman::diffie_hellman",
  },
  generatePrime: {
    ...jsFunction(anyParameters("size", "options", "callback")),
    rustPath: "crate::node::crypto::prime::generate_prime",
  },
  generatePrimeSync: {
    ...jsFunction(anyParameters("size", "options"), b.any),
    rustPath: "crate::node::crypto::prime::generate_prime_sync",
  },
  checkPrime: {
    ...jsFunction(anyParameters("candidate", "options", "callback")),
    rustPath: "crate::node::crypto::prime::check_prime",
  },
  checkPrimeSync: {
    ...jsFunction(anyParameters("candidate", "options"), b.any.returning("boolean")),
    rustPath: "crate::node::crypto::prime::check_prime_sync",
  },
  hkdf: { ...jsFunction({ ...hkdfParameters, callback: b.any }), rustPath: "crate::node::crypto::kdf::hkdf" },
  hkdfSync: {
    ...jsFunction(hkdfParameters, b.any.returning("ArrayBuffer")),
    rustPath: "crate::node::crypto::kdf::hkdf_sync",
  },
  createSecretKey: {
    ...jsFunction(anyParameters("key", "encoding"), keyObject),
    rustPath: "crate::node::crypto::key_object::create_secret_key",
  },
  createPublicKey: {
    ...jsFunction(anyParameters("key"), keyObject),
    rustPath: "crate::node::crypto::key_object::create_public_key",
  },
  createPrivateKey: {
    ...jsFunction(anyParameters("key"), keyObject),
    rustPath: "crate::node::crypto::key_object::create_private_key",
  },
  generateKey: {
    ...jsFunction(anyParameters("type", "options", "callback")),
    rustPath: "crate::node::crypto::keygen::generate_key",
  },
  generateKeySync: {
    ...jsFunction(anyParameters("type", "options"), b.any.returning("object")),
    rustPath: "crate::node::crypto::keygen::generate_key_sync",
  },
  generateKeyPair: {
    ...jsFunction(anyParameters("type", "options", "callback")),
    rustPath: "crate::node::crypto::keygen::generate_key_pair",
  },
  generateKeyPairSync: {
    ...jsFunction(anyParameters("type", "options"), KeyPair),
    rustPath: "crate::node::crypto::keygen::generate_key_pair_sync",
  },
  pbkdf2: [
    /** `callback` is optional so that a call without one is this overload and reports `digest` first. The body reports the missing `callback`. */
    {
      args: { ...passwordAndSalt, ...pbkdf2Parameters, digest: b.string.local, callback: b.callable.optional },
      expected: { ...passwordAndSaltNames, digest: ["string"], callback: ["function"] },
      rustPath: "crate::node::crypto::kdf::pbkdf2",
      length: 6,
      ...js,
    },
    {
      args: { ...passwordAndSalt, ...pbkdf2Parameters, callback: b.callable },
      expected: { ...passwordAndSaltNames, callback: ["function"] },
      rustPath: "crate::node::crypto::kdf::pbkdf2_without_digest",
      ...js,
    },
  ],
  pbkdf2Sync: {
    args: { ...passwordAndSalt, ...pbkdf2Parameters, digest: b.string.local },
    expected: { ...passwordAndSaltNames, digest: ["string"] },
    rustPath: "crate::node::crypto::kdf::pbkdf2_sync",
    ...syncKdf,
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
      args: { ...passwordAndSalt, keylen, options: ScryptOptions, callback: b.callable },
      expected: { ...passwordAndSaltNames, callback: ["function"] },
      rustPath: "crate::node::crypto::kdf::scrypt",
      length: 5,
      ...js,
    },
    {
      args: { ...passwordAndSalt, keylen, callback: b.callable },
      expected: { ...passwordAndSaltNames, callback: ["function"] },
      rustPath: "crate::node::crypto::kdf::scrypt_with_defaults",
      ...js,
    },
  ],
  scryptSync: {
    args: { ...passwordAndSalt, keylen, options: ScryptOptions },
    expected: passwordAndSaltNames,
    rustPath: "crate::node::crypto::kdf::scrypt_sync",
    ...syncKdf,
  },
  argon2: {
    args: { ...argon2Parameters, callback: b.callable },
    rustPath: "crate::node::crypto::kdf::argon2",
    ...js,
  },
  argon2Sync: {
    args: argon2Parameters,
    rustPath: "crate::node::crypto::kdf::argon2_sync",
    ...syncKdf,
  },
});
