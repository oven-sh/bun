// Prints a line for each seed: all that a program can see of one call of WebCrypto. See compare.mjs.
//
//   bun trace.mjs <first seed> <count>
//
// A case starts as a call that works. Then its arguments are damaged, and wrapped in what records each access and
// can throw, or overwrite or detach the buffers, in the middle of the call. A line depends on nothing but its seed:
// of an output that is random it has the shape, and what node:crypto makes of it.
import { deserialize, serialize } from "bun:jsc";
import node from "node:crypto";
import { inspect, isDeepStrictEqual, types } from "node:util";

const { subtle } = crypto;

// ── Random numbers ──

let state = 0;
let increment = 1;
function mix(x) {
  x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
  x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
  return (x ^ (x >>> 15)) >>> 0;
}
const reseed = seed => ([state, increment] = [mix(seed), mix(~seed) | 1]);
const below = n => mix((state = (state + increment) | 0)) % n;
const oneIn = n => below(n) === 0;
const pick = list => list[below(list.length)];
const usually = (usual, ...others) => (oneIn(6) ? pick(others) : usual);
function bytes(length) {
  const result = new Uint8Array(length);
  for (let i = 0; i < length; i++) result[i] = below(256);
  return result;
}
const message = () =>
  bytes(oneIn(2) ? pick([0, 1, 15, 16, 17, 31, 32, 33, 63, 64, 65, 128]) : below(usually(100, 600, 5000)));
const hex = text => Uint8Array.fromHex(text);
const concat = (...parts) => new Uint8Array(Buffer.concat(parts.map(it => new Uint8Array(it))));
const base64url = data => Buffer.from(data).toString("base64url");

// ── Keys ──

const HASHES = ["SHA-1", "SHA-224", "SHA-256", "SHA-384", "SHA-512", "SHA3-256", "SHA3-384", "SHA3-512"];
const FORMATS = ["raw", "raw-secret", "raw-public", "raw-seed", "spki", "pkcs8", "jwk"];
const SIGN = ["sign", "verify"];
const DERIVE = ["deriveKey", "deriveBits"];
const WRAP = ["wrapKey", "unwrapKey"];
const CIPHER = ["encrypt", "decrypt", ...WRAP];
const KEM = ["encapsulateKey", "encapsulateBits", "decapsulateKey", "decapsulateBits"];
const USAGES = [...CIPHER, ...SIGN, ...DERIVE, ...KEM];
const isPublicUsage = usage => /^(en|verify|wrap)/.test(usage);
const CURVES = { "P-256": ["prime256v1", 32], "P-384": ["secp384r1", 48], "P-521": ["secp521r1", 66] };
const SMALL_ORDER = [
  ...["00", "01"].map(low => low.padEnd(64, "0")),
  ...["ec", "ed", "ee"].map(low => low.padEnd(62, "f") + "7f"),
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
  "e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800",
].flatMap(y => [hex(y), hex(y).with(31, hex(y)[31] | 0x80)]);

const toBigInt = data => BigInt("0x" + data.toHex());
const fromBigInt = (n, length = Math.ceil(n.toString(16).length / 2)) => hex(n.toString(16).padStart(2 * length, "0"));

function rsaJwk(length, e) {
  const prime = () => {
    let p = toBigInt(bytes(length / 2).with(0, 0xc0 | below(64))) | 1n;
    while (p % e === 1n || !node.checkPrimeSync(p)) p += 2n;
    return p;
  };
  const inverse = (a, m) => (a === 1n ? 1n : (1n + m * (a - inverse(m % a, a))) / a);
  const [p, q] = [prime(), prime()];
  const d = inverse(e, (p - 1n) * (q - 1n));
  const numbers = { n: p * q, e, d, p, q, dp: d % (p - 1n), dq: d % (q - 1n), qi: inverse(q % p, p) };
  return { kty: "RSA", ...Object.fromEntries(Object.entries(numbers).map(([k, n]) => [k, base64url(fromBigInt(n))])) };
}

function ecJwk(crv, leadingZeros) {
  const [name, length] = CURVES[crv];
  const [ecdh, d] = [node.createECDH(name), bytes(length).with(0, 1).fill(0, 0, leadingZeros)];
  ecdh.setPrivateKey(d);
  const point = ecdh.getPublicKey();
  return {
    kty: "EC",
    crv,
    d: base64url(d),
    x: base64url(point.subarray(1, -length)),
    y: base64url(point.subarray(-length)),
  };
}

/** The same key with other usages, which no import would allow. */
function forge(key, usageBits) {
  const record = concat(serialize(key));
  const [lengthAt, countAt] = [5, 21];
  const rest = record.subarray(countAt + 4 + record[countAt]);
  const forged = concat(record.subarray(0, countAt), [usageBits.length, 0, 0, 0], usageBits, rest);
  new DataView(forged.buffer).setUint32(lengthAt, forged.length - lengthAt - 4, true);
  return deserialize(forged);
}

/** By name: `{ algorithm, usages, key, forms, public, private }`. */
const fixtures = {};
async function add(algorithm, usages, format, data) {
  const describeKey = async key => {
    const forms = key.extractable ? [] : [[format, data]];
    for (const format of FORMATS)
      await subtle.exportKey(format, key).then(
        it => forms.push([format, format === "jwk" ? it : concat(it)]),
        () => {},
      );
    return { algorithm, usages: [...key.usages], key, forms };
  };
  const isSecret = format === "raw-secret";
  const own = usages.filter(it => isSecret || !isPublicUsage(it));
  const first = await describeKey(await subtle.importKey(format, data, algorithm, !/KDF/.test(algorithm.name), own));
  const second = isSecret
    ? first
    : await describeKey(await subtle.getPublicKey(first.key, usages.filter(isPublicUsage)));
  for (const it of new Set([first, second]))
    (fixtures[algorithm.name] ??= []).push(Object.assign(it, { private: first, public: second }));
}

reseed(0);
for (const mode of ["CBC", "CFB-8", "CTR", "GCM", "KW"])
  for (const length of [16, 24, 32])
    await add({ name: `AES-${mode}`, length: length * 8 }, mode === "KW" ? WRAP : CIPHER, "raw-secret", bytes(length));
await add({ name: "ChaCha20-Poly1305" }, CIPHER, "raw-secret", bytes(32));
for (const hash of HASHES)
  for (const length of [1, 32, 200]) await add({ name: "HMAC", hash }, SIGN, "raw-secret", bytes(length));
for (const name of ["HKDF", "PBKDF2"])
  for (const length of [0, 20, 200]) await add({ name }, DERIVE, "raw-secret", bytes(length));
for (const jwk of [rsaJwk(64, 3n), rsaJwk(160, 65537n)])
  for (const name of ["RSASSA-PKCS1-v1_5", "RSA-PSS", "RSA-OAEP"])
    for (const hash of HASHES) await add({ name, hash }, name === "RSA-OAEP" ? CIPHER : SIGN, "jwk", jwk);
for (const zeros of [0, 2]) {
  for (const namedCurve in CURVES) {
    await add({ name: "ECDSA", namedCurve }, SIGN, "jwk", ecJwk(namedCurve, zeros));
    await add({ name: "ECDH", namedCurve }, DERIVE, "jwk", ecJwk(namedCurve, zeros));
  }
  await add({ name: "Ed25519" }, SIGN, "pkcs8", concat(hex("302e020100300506032b657004220420"), bytes(32)));
  await add({ name: "X25519" }, DERIVE, "pkcs8", concat(hex("302e020100300506032b656e04220420"), bytes(32)));
}
for (const size of [44, 65, 87]) await add({ name: `ML-DSA-${size}` }, SIGN, "raw-seed", bytes(32));
for (const size of [768, 1024]) await add({ name: `ML-KEM-${size}` }, KEM, "raw-seed", bytes(64));

const NAMES = Object.keys(fixtures);
const anyFixture = () => pick(fixtures[pick(NAMES)]);
function fixtureFor(usage) {
  for (;;) {
    const it = anyFixture();
    if (it.usages.includes(usage)) return it;
  }
}
function secretFixture() {
  for (;;) {
    const it = anyFixture();
    if (it.key.type === "secret" || oneIn(10)) return it;
  }
}
const keyObject = it => node.KeyObject.from(it.key);
const someOf = list => (oneIn(3) ? list.filter(() => oneIn(2)) : [...list]);
const hashId = (name = pick(HASHES)) => (oneIn(3) ? { name } : name);

/** With numbers that no generator would give, many of which an import lets through. */
function degenerate(it) {
  const jwk = { ...it.forms.find(([format]) => format === "jwk")[1] };
  const members = "n n e d p q dp dq qi x y priv pub".split(" ").filter(member => member in jwk);
  const read = member => concat(Buffer.from(jwk[member], "base64url"));
  do {
    const member = pick(members);
    const old = read(member);
    const odd = concat([0x80], bytes(pick([0, 9, 30, 61, 62, 63, 254, 2047])), [1]);
    const small = concat(old.slice(1).fill(0), [below(4)]);
    jwk[member] = base64url(
      pick([[], [below(4)], small, odd, old.map(() => 255), read(pick(members)), damageBytes(old)]),
    );
  } while (oneIn(3));
  return subtle.importKey("jwk", jwk, it.algorithm, true, it.usages).catch(() => it.key);
}

async function keyOf(it) {
  if (it.key.type !== "secret" && oneIn(8)) return degenerate(it);
  if (!oneIn(8)) return it.key;
  if (oneIn(4)) return structuredClone(it.key);
  if (it.key.extractable && oneIn(2)) {
    const bits = USAGES.map((_, bit) => bit).filter(() => !oneIn(8));
    try {
      return forge(pick([it.public, it.private]).key, bits);
    } catch (error) {
      if (it.algorithm.name !== "Ed25519") throw error;
    }
  }
  const [format, data] = formOf(it);
  return subtle.importKey(format, oneIn(2) ? damage(data) : data, ...newKey(it)).catch(() => it.key);
}

const formOf = it => structuredClone(pick(it.forms));
function newKey({ algorithm, usages, key }) {
  const copy = { ...algorithm };
  if (copy.hash) copy.hash = hashId(copy.hash);
  if (copy.name === "HMAC" && oneIn(3)) copy.length = pick([key.algorithm.length, 256, 0, 7, 255, 512]);
  return [oneIn(5) && !copy.hash && !copy.namedCurve ? copy.name : copy, key.extractable !== oneIn(6), someOf(usages)];
}

// ── Calls that work ──

const maybe = (member, value) => (oneIn(2) ? { [member]: value } : {});
async function paramsOf(it) {
  const { name, namedCurve } = it.algorithm;
  switch (name.replace(/-\d+$/, "")) {
    case "AES-CBC":
    case "AES-CFB":
      return { name, iv: bytes(16) };
    case "AES-CTR": {
      const counter = bytes(16).fill(0xff, pick([0, 7, 8, below(17)]));
      return {
        name,
        counter: counter.with(15, 255 - below(6)),
        length: pick([1, 2, 3, 8, 32, 63, 64, 65, 127, 128, below(131)]),
      };
    }
    case "AES-GCM":
      return {
        name,
        iv: bytes(usually(12, 0, 1, 16, 17, 300)),
        ...maybe("additionalData", message()),
        ...maybe("tagLength", pick([32, 64, 96, 104, 112, 120, 128, 8 * below(18)])),
      };
    case "ChaCha20-Poly1305":
      return { name, iv: bytes(12), ...maybe("additionalData", message()), ...maybe("tagLength", usually(128, 0, 96)) };
    case "RSA-OAEP":
      return oneIn(4) ? name : { name, ...maybe("label", message()) };
    case "RSA-PSS":
      return { name, saltLength: usually(below(40), below(160), 2 ** 31 - 1, 2 ** 31, 2 ** 32 - 2, 2 ** 32 - 1) };
    case "ECDSA":
      return { name, hash: hashId() };
    case "ML-DSA":
      return oneIn(4) ? name : { name, ...maybe("context", bytes(pick([0, 1, 30, 255, 256]))) };
    case "HKDF":
      return { name, hash: hashId(), salt: message(), info: bytes(usually(below(40), 0, 1024, 1025)) };
    case "PBKDF2":
      return { name, hash: hashId(), salt: message(), iterations: below(6) };
    case "ECDH":
    case "X25519": {
      if (name === "X25519" && oneIn(8))
        return { name, public: await subtle.importKey("raw", pick(SMALL_ORDER), name, true, []) };
      const peers = fixtures[name].filter(peer => peer.algorithm.namedCurve === namedCurve || oneIn(12));
      return { name, public: await keyOf(pick(peers).public) };
    }
    default:
      return oneIn(2) ? name : { name };
  }
}

const isRandomized = key => types.isCryptoKey(key) && /PSS|OAEP|ECDSA|ML-/.test(key.algorithm.name);
/** Buffers whose bytes do not follow from the seed. */
const unseeded = new WeakSet();
async function outputOf(it, promise) {
  const output = await promise.then(concat, message);
  if (isRandomized(it.key)) unseeded.add(output);
  return output;
}
const nodeHash = hash => (hash?.name ?? hash)?.replace("SHA-", "SHA");

function decryptWithNode(it, params) {
  const options = { oaepHash: nodeHash(it.algorithm.hash), oaepLabel: params.label?.slice() };
  return output => node.privateDecrypt({ key: keyObject(it.private), ...options }, concat(output));
}

function verifyWithNode(it, params, data) {
  const hash = nodeHash(params.hash ?? it.algorithm.hash);
  const pss = params.name === "RSA-PSS" && {
    padding: node.constants.RSA_PKCS1_PSS_PADDING,
    saltLength: params.saltLength,
  };
  const options = { dsaEncoding: "ieee-p1363", context: params.context?.slice(), ...pss };
  return output => node.verify(hash, data, { key: keyObject(it.public), ...options }, concat(output));
}

async function usePair({ privateKey, publicKey }) {
  if (!privateKey) return;
  const [own, other] = [privateKey, publicKey].map(it => node.KeyObject.from(it));
  return [
    node.createPublicKey(own).equals(other),
    other.asymmetricKeyDetails,
    isDeepStrictEqual(structuredClone(privateKey), privateKey),
  ];
}

async function kemCall(usage) {
  const it = fixtureFor(usage);
  const args = [await paramsOf(it), await keyOf(it)];
  if (usage.startsWith("de")) args.push(bytes(it.algorithm.name.endsWith("768") ? 1088 : 1568));
  if (usage.endsWith("Key")) args.push(...newKey(secretFixture()));
  const check = async ({ ciphertext, sharedKey }) => {
    const ours = types.isCryptoKey(sharedKey) ? node.KeyObject.from(sharedKey).export() : Buffer.from(sharedKey);
    return ours.equals(concat(await subtle.decapsulateBits(it.algorithm, it.private.key, ciphertext)));
  };
  return { args, check, isRandom: () => usage.startsWith("en") };
}

/** Each gives `args`, and can give `call` in place of the method, and `check` for an output that `isRandom`. */
const operations = {
  digest: () => ({ args: [hashId(), message()] }),
  async encrypt(it = fixtureFor("encrypt")) {
    const params = await paramsOf(it);
    return {
      args: [params, await keyOf(it), message()],
      check: decryptWithNode(it, params),
      isRandom: args => isRandomized(args[1]),
    };
  },
  async decrypt(it = fixtureFor("decrypt")) {
    const params = await paramsOf(it);
    return { args: [params, await keyOf(it), await outputOf(it, subtle.encrypt(params, it.public.key, message()))] };
  },
  async sign(it = fixtureFor("sign")) {
    const [params, data] = [await paramsOf(it), message()];
    return {
      args: [params, await keyOf(it), data],
      check: verifyWithNode(it, params, data.slice()),
      isRandom: args => isRandomized(args[1]),
    };
  },
  async verify(it = fixtureFor("verify")) {
    const [params, data] = [await paramsOf(it), message()];
    if (it.algorithm.name === "Ed25519" && oneIn(2)) return { args: [params, ...(await weakSignature(data)), data] };
    return { args: [params, await keyOf(it), await outputOf(it, subtle.sign(params, it.private.key, data)), data] };
  },
  generateKey(it = anyFixture()) {
    const args = newKey({ ...it, usages: [...it.private.usages, ...it.public.usages] });
    if (it.algorithm.name.startsWith("RSA")) {
      args[0].modulusLength = usually(512, 0, 256, 511, 513, 640, 2 ** 31);
      args[0].publicExponent = hex(
        pick(["010001", "03", "000000010001", pick(["", "01", "04", "ffffffff", "0100000001"])]),
      );
    }
    return { args, check: usePair, isRandom: () => true };
  },
  async deriveBits(it = fixtureFor("deriveBits")) {
    const length = pick([
      null,
      undefined,
      0,
      256,
      384,
      528,
      below(540),
      8 * below(70),
      8 * below(70),
      255 * 160 + 8 * below(2),
    ]);
    return { args: [await paramsOf(it), await keyOf(it), length] };
  },
  deriveKey: async (it = fixtureFor("deriveKey")) => ({
    args: [await paramsOf(it), await keyOf(it), ...newKey(secretFixture())],
  }),
  importKey(it = anyFixture()) {
    let [format, data] = formOf(oneIn(8) ? anyFixture() : it);
    if (format === "pkcs8" && oneIn(30)) data = new Uint8Array(pick([2588, 4060, 4924, 2428, 3196]));
    while (oneIn(2)) data = damage(data);
    return { args: [usually(format, ...FORMATS), data, ...newKey(it)] };
  },
  importDer(
    it = pick(fixtures[pick(["ECDH", "ECDH", "ECDSA", "RSA-PSS", "Ed25519", "X25519", "ML-DSA-44", "ML-KEM-768"])]),
  ) {
    const [format, data] = it.forms.find(([format]) => format === "spki" || format === "pkcs8");
    const nodes = parseDer(data);
    do damageDer(nodes);
    while (nodes.length && oneIn(4));
    return { args: [], call: () => subtle.importKey(format, encodeDer(nodes), it.algorithm, true, it.usages) };
  },
  exportKey: async () => ({ args: [pick(FORMATS), await keyOf(anyFixture())] }),
  async wrapKey(it = fixtureFor("wrapKey"), wrapped = anyFixture()) {
    const params = await paramsOf(it);
    return {
      args: [formOf(wrapped)[0], await keyOf(wrapped), await keyOf(it), params],
      check: decryptWithNode(it, params),
      isRandom: args => isRandomized(args[2]),
    };
  },
  async unwrapKey(it = fixtureFor("unwrapKey"), wrapped = anyFixture()) {
    const params = await paramsOf(it);
    let [format, data] = formOf(wrapped);
    if (format === "jwk")
      data = concat(
        Buffer.from(
          usually(
            JSON.stringify({ ...data, ...maybe(pick(MEMBERS), pick(WORDS)) }),
            "null",
            "1",
            "[]",
            '"é"',
            "{}",
            "\ufeff{}",
          ),
        ),
      );
    if (oneIn(4)) data = damageBytes(data);
    if (format === "jwk") data = concat(data, Buffer.alloc(-data.length & 7, " "));
    const carrier = subtle.importKey("raw", data, { name: "HMAC", hash: "SHA-1" }, true, SIGN);
    const output = carrier.then(
      key => subtle.wrapKey("raw", key, it.public.key, params),
      () => subtle.encrypt(params, it.public.key, data),
    );
    return { args: [format, await outputOf(it, output), await keyOf(it), params, ...newKey(wrapped)] };
  },
  getPublicKey: async (it = anyFixture()) => ({
    args: [await keyOf(usually(it.private, it)), someOf(it.public.usages)],
  }),
  ...Object.fromEntries(KEM.map(usage => [usage, () => kemCall(usage)])),
  async supports() {
    const operation = pick([
      ...USAGES,
      "digest",
      "generateKey",
      "importKey",
      "exportKey",
      "getPublicKey",
      "encapsulate",
    ]);
    const algorithm = USAGES.includes(operation)
      ? await paramsOf(fixtureFor(operation))
      : operation === "digest"
        ? hashId()
        : operations.generateKey().args[0];
    const third =
      operation === "deriveBits"
        ? pick([null, 0, 8, 256, 257, 384, 385, 528, 529, 2 ** 32 + 8, 8 - 2 ** 32])
        : newKey(anyFixture())[0];
    return { args: [operation, algorithm, third], call: SubtleCrypto.supports, receiver: SubtleCrypto };
  },
  async toCryptoKey(it = anyFixture()) {
    const receiver = node.KeyObject.from(await keyOf(oneIn(4) ? anyFixture() : it));
    return { args: newKey(it), call: receiver.toCryptoKey, receiver };
  },
  deserialize(it = anyFixture()) {
    const record = concat(serialize((it.key.extractable ? it : fixtures["ChaCha20-Poly1305"][0]).key));
    while (!oneIn(3))
      record[9 + below(Math.min(usually(36, 2000), record.length - 9))] = pick([
        0,
        1,
        2,
        below(8),
        below(35),
        below(256),
      ]);
    if (oneIn(8)) record[record.length - 1] = below(35);
    return { args: [], call: () => deserialize(record) };
  },
  async compare(it = anyFixture()) {
    const [a, b] = [await keyOf(it), await keyOf(oneIn(2) ? it : pick(fixtures[it.algorithm.name]))];
    const withNode = [
      () => node.createHmac("sha1", a).digest(),
      () => node.createPublicKey({ key: a }).export({ format: "jwk" }),
      () => node.createPublicKey(a).type,
    ];
    return {
      args: [],
      call: () => [isDeepStrictEqual(a, b), Bun.deepEquals(a, b), Bun.inspect(a), withNode.map(attempt)],
    };
  },
  async inspect() {
    const receiver = await keyOf(anyFixture());
    return { args: [below(4) - 1, { depth: below(4), colors: oneIn(2) }], call: receiver[inspect.custom], receiver };
  },
};
const OPERATIONS = [
  ...Object.keys(operations),
  ...Array(8).fill("importKey"),
  ...Array(4).fill("importDer"),
  ...CIPHER,
  ...SIGN,
];

/** An Ed25519 key and a signature that satisfy the equation, or may, though one of their points is of small order. */
async function weakSignature(data) {
  const base = hex("58".padEnd(64, "6"));
  const hash = concat(node.hash("sha512", concat(SMALL_ORDER[2], base, data), "buffer")).reverse();
  const h = fromBigInt(toBigInt(hash) % (2n ** 252n + 27742317777372353535851937790883648493n), 32).reverse();
  const [point, signature] = usually(
    [pick(SMALL_ORDER), concat(base, SMALL_ORDER[2])],
    [base, concat(SMALL_ORDER[2], h)],
  );
  return [await subtle.importKey("raw", point, "Ed25519", true, ["verify"]), signature];
}

// ── Damage ──

const MEMBERS = "alg crv d dp dq e ext k key_ops kty n oth p priv pub q qi use x y".split(" ");
const PARAMETERS = "name hash iv length label context namedCurve tagLength additionalData public publicKey".split(" ");
const WORDS = [
  ...NAMES,
  ...HASHES,
  ...FORMATS,
  ...USAGES,
  ...Object.keys(CURVES),
  "",
  "\0",
  "é",
  "\ud800",
  "ſHA-1",
  "H\u212aDF",
].concat(
  "RSAES-PKCS1-v1_5 sig enc oct RSA EC OKP AKP EdDSA ES256 ES384 ES512 HS256 RS1 PS256 A128GCM C20P AA AAA AQ = P-224".split(
    " ",
  ),
);
const NUMBERS = [
  0,
  -0,
  1,
  -1,
  -0.5,
  1.5,
  8,
  127,
  128,
  128.9,
  129,
  192,
  255,
  256,
  256.5,
  65535,
  65536,
  2 ** 31 + 1,
  2 ** 32 - 1,
  2 ** 32,
  -(2 ** 40),
  1e21,
  NaN,
  Infinity,
  -Infinity,
];
const OIDS = [
  "2a8648ce3d0201",
  "2b8104010c",
  "2a8648ce3d030107",
  "2b81040021",
  "2b81040022",
  "2b81040023",
  "2b656e",
  "2b6570",
  "2a864886f70d010101",
  "2a864886f70d01010a",
  "608648016503040311",
  "608648016503040402",
];
const as16Bit = text => Buffer.from(text, "utf16le").toString("utf16le");

function inOtherBuffer(data) {
  const filled = buffer => (new Uint8Array(buffer).set(data), buffer);
  const { length } = data;
  const detached = view => ((view.buffer ?? view).transfer(), view);
  const view = buffer => pick([buffer, new Uint8Array(buffer), new DataView(buffer)]);
  return pick([
    () => view(filled(new ArrayBuffer(length))),
    () =>
      new (pick([Uint8Array, DataView, Int8Array, Uint8ClampedArray]))(concat([1, 2, 3], data, [4]).buffer, 3, length),
    () => new (pick([Uint32Array, Float32Array]))(concat(data).buffer, 0, length >> 2),
    () => Buffer.from(concat(data).buffer),
    () => view(filled(new SharedArrayBuffer(length))),
    () => view(filled(new (pick([ArrayBuffer, SharedArrayBuffer]))(length, { maxByteLength: length + 8 }))),
    () => detached(view(new ArrayBuffer(length, maybe("maxByteLength", length)))),
  ])();
}

const junk = () =>
  pick([
    () => pick([undefined, null, true, false, 8n, Symbol("symbol"), {}, [], function named() {}, Object.create(null)]),
    () => pick(NUMBERS),
    () => pick(WORDS),
    () => anyFixture().key,
    () => inOtherBuffer(message()),
    () =>
      pick([
        [pick(WORDS), pick(WORDS)],
        ["x", "y", as16Bit("x")],
        [{ d: "AA", r: "AA", ...maybe("t", "AA") }],
        [null],
        { name: pick(WORDS) },
      ]),
  ])();

function parseDer(data, depth = 0) {
  const nodes = [];
  for (let at = 0; at < data.length;) {
    let [tag, length] = [data[at++], data[at++]];
    if (length === 0x81) length = data[at++];
    else if (length === 0x82) length = (data[at++] << 8) | data[at++];
    if (!(at + length <= data.length)) return null;
    const content = data.slice(at, (at += length));
    nodes.push({
      tag,
      content,
      children: depth < 5 && (tag & 0x20 || tag === 4) ? parseDer(content, depth + 1) : null,
    });
  }
  return nodes;
}

const encodeDer = nodes =>
  concat(
    ...nodes.map(({ tag, content, children, form }) => {
      const body = children ? encodeDer(children) : content;
      const { length } = body;
      if (form === "indefinite") return concat([tag, 0x80], body, [0, 0]);
      return concat(
        [tag],
        form === "long" || length > 255 ? [0x82, length >> 8, length] : length > 127 ? [0x81, length] : [length],
        body,
      );
    }),
  );

function damageDer(siblings) {
  const index = below(siblings.length);
  const it = siblings[index];
  if (it.children?.length && !oneIn(6)) return damageDer(it.children);
  pick([
    () => siblings.splice(index, 1),
    () =>
      siblings.push(
        oneIn(3)
          ? { ...it }
          : parseDer(hex(pick(["0500", "a000", "a003020100", "810100", "a00b300906032a030431020500"])))[0],
      ),
    () => (it.tag = pick([1, 2, 3, 4, 5, 6, 0x0c, 0x10, 0x23, 0x24, 0x30, 0x31, 0x80, 0xa0, 0xa1])),
    () => (it.form = pick(["long", "indefinite"])),
    () => Object.assign(it, { children: null, content: damageBytes(it.content) }),
    () =>
      (it.content =
        it.tag === 6
          ? hex(pick(OIDS))
          : it.tag === 3
            ? concat([usually(0, 1, 7, 8)], compressed(it.content.subarray(1)))
            : concat([below(3)])),
  ])();
}

const compressed = point =>
  oneIn(3)
    ? pick([point, concat([0]), concat([6 | (point.at(-1) & 1)], point.subarray(1))])
    : concat([2 | (point.at(-1) & 1)], point.subarray(1, (point.length + 1) >> 1));

function damageBytes(data) {
  if (!data.length) return bytes(below(3));
  const at = pick([0, data.length - 1, below(data.length)]);
  const blind = [
    () => data.with(at, data[at] ^ (1 << below(8))),
    () => data.slice(0, at),
    () => concat(data, bytes(pick([1, 8, 16, 32]))),
  ];
  if (unseeded.has(data)) {
    const damaged = pick(blind.slice(0, data.wasDamaged ? 1 : 3))();
    unseeded.add(Object.assign(damaged, { wasDamaged: true }));
    return damaged;
  }
  const nodes = data[0] === 0x30 && !oneIn(4) && parseDer(data);
  if (nodes) return (damageDer(nodes), encodeDer(nodes));
  return pick([
    ...blind,
    () => concat([0], data),
    () => data.slice(1),
    () => data.map(() => 0),
    () => data.map(() => 255),
    () => data.with(at, below(8)),
    () => compressed(data),
  ])();
}

function damageText(text) {
  const at = below(text.length + 1);
  return pick([
    () => pick([text.toLowerCase(), text.toUpperCase(), new String(text), as16Bit(text)]),
    () => pick([NAMES, HASHES, FORMATS, USAGES, Object.keys(CURVES)].find(it => it.includes(text)) ?? WORDS),
    () => text + pick(["=", "==", "=====", "A", " ", "\n", "\0", "=A"]),
    () =>
      text.slice(0, at) +
      String.fromCharCode(pick([below(256), 0x100 + text.charCodeAt(at), 0x2b, 0x2f])) +
      text.slice(at + below(2)),
    () => text.slice(0, at),
    () => base64url(damageBytes(concat(Buffer.from(text, "base64url")))),
  ])();
}

const isPlain = value => value?.constructor === Object;
const isOwnBytes = value =>
  value?.constructor === Uint8Array && value.length > 0 && (unseeded.has(value) || !value.isFinal);

function damage(value) {
  if (oneIn(8)) return junk();
  if (typeof value === "string") return damageText(value);
  if (typeof value === "number") return pick([pick(NUMBERS), `${value}`, value + 0.5]);
  if (typeof value === "boolean") return !value;
  if (types.isCryptoKey(value)) return oneIn(2) ? anyFixture().key : pick(fixtures[value.algorithm.name]).key;
  if (isOwnBytes(value)) return oneIn(3) ? Object.assign(inOtherBuffer(value), { isFinal: true }) : damageBytes(value);
  if (Array.isArray(value))
    return pick([
      () => [...value, pick(USAGES)],
      () => [...value, pick(WORDS), pick(WORDS)],
      () => [...value, ...value],
      () => value.slice(1),
      () => new Set(value),
      () => value.map(damage),
      () => [, ...value],
    ])();
  if (!isPlain(value)) return junk();

  const copy = { ...value };
  if (copy.kty && oneIn(4)) {
    const joined = () =>
      base64url(concat(...[copy.d, copy.x].map(it => Buffer.from(typeof it === "string" ? it : "", "base64url"))));
    return Object.assign(
      copy,
      pick([
        { use: pick(["sig", "enc", ""]) },
        { alg: pick(["ES256", "ES384", "ES512", "EdDSA"]) },
        { oth: [Object.fromEntries(someOf(["d", "r", "t"]).map(it => [it, "AA"]))] },
        { ext: false },
        { d: joined() },
        { crv: "P-224" },
      ]),
    );
  }
  if (copy.namedCurve && oneIn(6)) return { ...copy, namedCurve: "P-224" };
  const member = pick(oneIn(5) || !Object.keys(copy).length ? (copy.kty ? MEMBERS : PARAMETERS) : Object.keys(copy));
  if (oneIn(5)) delete copy[member];
  else copy[member] = damage(copy[member]);
  // These would work, and take too long.
  if (typeof copy.iterations === "number" && copy.iterations > 300 && copy.iterations < 2 ** 32) copy.iterations = 2;
  if (typeof copy.modulusLength === "string") copy.modulusLength = "512";
  return copy;
}

// ── Observation ──

function buffersIn(value) {
  if (ArrayBuffer.isView(value) || types.isAnyArrayBuffer(value)) return [value];
  return isPlain(value) || Array.isArray(value) ? Object.values(value).flatMap(buffersIn) : [];
}

function spy(value, path, record) {
  if (Array.isArray(value) && oneIn(2)) {
    const items = value.values();
    const iterator = {
      next: () => (record(`${path}.next`), items.next()),
      return: () => (record(`${path}.return`), {}),
    };
    return { [Symbol.iterator]: () => (record(`${path}.iterator`), iterator) };
  }
  if (isPlain(value) || Array.isArray(value)) {
    const target = Array.isArray(value) ? [] : {};
    for (const [key, member] of Object.entries(value)) target[key] = spy(member, `${path}.${key}`, record);
    // A name can be another at each read.
    const names = Array.from({ length: 8 }, () => (oneIn(25) ? pick([undefined, pick(WORDS)]) : target.name));
    const trap =
      name =>
      (target, key, ...rest) => {
        record(`${path}.${name}(${String(key)})`);
        return name === "get" && key === "name" && names.length ? names.pop() : Reflect[name](target, key, ...rest);
      };
    return new Proxy(
      target,
      Object.fromEntries(
        ["get", "has", "ownKeys", "getOwnPropertyDescriptor", "getPrototypeOf"].map(it => [it, trap(it)]),
      ),
    );
  }
  if (!["string", "number"].includes(typeof value) || !oneIn(/^\d$|hash$/.test(path) ? 12 : 3)) return value;
  return Object.assign(Object(value), {
    [Symbol.toPrimitive]: hint => (record(`${path}.toPrimitive(${hint})`), value),
  });
}

function attempt(f) {
  try {
    return f();
  } catch (error) {
    return `${error.name} ${error.code}`;
  }
}

function describe(value, isRandom) {
  // A debug build shows this frame in a stack once the JIT has compiled the caller.
  if (typeof value === "string") return JSON.stringify(value.replace(/\n +at performProxyObject.*/g, ""));
  if (Object(value) !== value) return String(value);
  if (typeof value === "function") return `function ${value.name}`;
  const type = Object.getPrototypeOf(value)?.constructor.name;
  if (types.isAnyArrayBuffer(value) || ArrayBuffer.isView(value)) {
    const content = isRandom ? "" : attempt(() => Bun.hash(value).toString(36));
    return `${type}(${attempt(() => [value.byteLength, value.maxByteLength, value.resizable, value.byteOffset])} ${content})`;
  }
  // Whether an error has these two depends on whether there was a collection before its stack was read.
  const keys = Reflect.ownKeys(value).filter(key => key !== "originalLine" && key !== "originalColumn");
  const parts = keys.map(key => {
    const { enumerable, writable, configurable } = Object.getOwnPropertyDescriptor(value, key);
    return `${String(key)}/${+enumerable}${+writable}${+configurable}:${describe(value[key], isRandom)}`;
  });
  if (value instanceof Error) parts.unshift(value.name, value.code, JSON.stringify(value.message));
  if (types.isCryptoKey(value)) {
    parts.push(
      value.type,
      value.extractable,
      describe(value.algorithm),
      value.usages,
      value.algorithm === value.algorithm,
    );
    const options =
      value.type === "secret" ? undefined : { format: "der", type: value.type === "public" ? "spki" : "pkcs8" };
    const material = key => node.KeyObject.from(key).export(options);
    if (!isRandom)
      parts.push(
        ...[material, serialize, key => material(structuredClone(key))].map(f => describe(attempt(() => f(value)))),
      );
  }
  return `${type}{${parts}}`;
}

function pollute(name, record) {
  const json = pick([undefined, "é\u{1f600}", JSON.rawJSON('"\ud800"'), 1n, { kty: "oct" }]);
  const toJSON = () => (record("toJSON()"), json);
  const values = {
    then: undefined,
    toJSON,
    hash: "SHA-256",
    length: 128,
    namedCurve: "P-256",
    label: bytes(3),
    context: bytes(3),
    use: "sig",
    oth: [],
    library: undefined,
    cause: undefined,
  };
  const member = name === "wrapKey" && oneIn(2) ? "toJSON" : pick(Object.keys(values));
  Object.defineProperty(Object.prototype, member, {
    configurable: true,
    get() {
      record(`inherited(${member} of ${types.isProxy(this) ? "proxy" : Object.keys(this).slice(0, 20)})`);
      return values[member];
    },
    set: () => record(`assigned(${member})`),
  });
  return () => delete Object.prototype[member];
}

async function run(seed) {
  reseed(seed);
  const name = pick(OPERATIONS);
  let { args, call = subtle[name], receiver = subtle, check, isRandom } = await operations[name]();
  while (args.length && below(5) < 2) {
    const index = below(args.length);
    args[index] = damage(args[index]);
  }
  if (oneIn(60)) args.length = below(args.length + 2);
  if (oneIn(80)) receiver = pick([junk(), Object.create(receiver), new Proxy(receiver, {}), CryptoKey]);
  isRandom = isRandom?.(args);

  const buffers = buffersIn(args);
  const overwrite = it => attempt(() => new Uint8Array(it.buffer ?? it).fill(0x55));
  const victim = buffers.length ? pick(buffers) : new ArrayBuffer(0);
  const sabotage = pick([
    () => overwrite(victim),
    () => attempt(() => (victim.buffer ?? victim).transfer()),
    () => attempt(() => (victim.buffer ?? victim).transfer(0), seed % 16 || Bun.gc(true)),
    () => {
      throw seed % 2 ? new RangeError("sabotage") : seed;
    },
  ]);
  const [events, sabotageAt] = [[], below(pick([4, 12, 50]))];
  const record = event => void (events.push(event) === sabotageAt && sabotage());
  if (oneIn(3)) args = args.map((it, index) => spy(it, `${index}`, record));
  const restore = args.length && name !== "inspect" && oneIn(10) ? pollute(name, record) : undefined;

  let [outcome, result] = ["ok"];
  try {
    result = Reflect.apply(call, receiver, args);
    buffers.forEach(overwrite);
    if (result instanceof Promise) {
      result.then(
        () => {},
        () => {},
      );
      events.push(Bun.peek.status(result));
      for (let i = 0; i < 4; i++) await null;
      events.push(Bun.peek.status(result));
      result = await result;
    }
  } catch (error) {
    [outcome, result] = ["failed", error];
  }
  restore?.();

  const after = [];
  const settled = promise => promise.then(describe, error => JSON.stringify(`${error}`));
  if (outcome === "ok" && isRandom) after.push(await Promise.try(check, result).then(describe, () => "refused"));
  if (outcome === "ok" && !isRandom && types.isCryptoKey(result)) {
    for (const format of FORMATS) after.push(await settled(subtle.exportKey(format, result)));
    after.push(await settled(subtle.getPublicKey(result, [])));
  }
  return `${seed} ${name} ${outcome} ${JSON.stringify(events)} ${describe(result, isRandom)} ${after}`;
}

const [first, count] = process.argv.slice(2).map(Number);
for (let seed = first; seed < first + count; seed++) console.log(await run(seed));
