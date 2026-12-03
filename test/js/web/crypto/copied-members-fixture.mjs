// Runs in Bun and in Node.js. Each row changes one member of the first algorithm from script that the same call runs.
const { subtle } = crypto;
const bytes = length => new Uint8Array(length).fill(1);
const hex = async key => Buffer.from(await subtle.exportKey("raw", key)).toString("hex");
const usages = ["wrapKey", "unwrapKey"];

let rsaKeys;
async function keys(name) {
  if (name === "RSA-OAEP") {
    const algorithm = { name, hash: "SHA-1", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
    const { publicKey, privateKey } = await (rsaKeys ??= subtle.generateKey(algorithm, false, usages));
    return [publicKey, privateKey];
  }
  const key = await (name === "ChaCha20-Poly1305"
    ? subtle.importKey("raw-secret", bytes(32), name, false, usages)
    : subtle.importKey("raw", bytes(16), name, false, usages));
  return [key, key];
}

async function deriveKey(name, members, change) {
  const base = await subtle.importKey("raw", new Uint8Array(8).fill(3), name, false, ["deriveKey"]);
  const algorithm = { name, hash: "SHA-256", iterations: 1, ...members() };
  const derived = {
    name: "AES-GCM",
    get length() {
      change(algorithm);
      return 128;
    },
  };
  return subtle.deriveKey(algorithm, base, derived, true, ["encrypt"]);
}

async function unwrapKey(name, members, change) {
  const [wrapper, unwrapper] = await keys(name);
  const secret = await subtle.importKey("raw", new Uint8Array(16).fill(5), "AES-GCM", true, ["encrypt"]);
  const wrapped = await subtle.wrapKey("raw", secret, wrapper, { name, ...members() });
  const algorithm = { name, ...members() };
  const unwrapped = {
    get name() {
      change(algorithm);
      return "AES-GCM";
    },
  };
  return subtle.unwrapKey("raw", wrapped, unwrapper, algorithm, unwrapped, true, ["encrypt"]);
}

async function wrapKey(name, members, change) {
  const [wrapper, unwrapper] = await keys(name);
  const secret = await subtle.importKey("raw", new Uint8Array(16).fill(5), "AES-GCM", true, ["encrypt"]);
  const algorithm = { name, ...members() };
  let wrapped;
  Object.prototype.toJSON = Array.prototype.toJSON = function () {
    change(algorithm);
    return this;
  };
  try {
    wrapped = await subtle.wrapKey("jwk", secret, wrapper, algorithm);
  } finally {
    delete Object.prototype.toJSON;
    delete Array.prototype.toJSON;
  }
  return subtle.unwrapKey("jwk", wrapped, unwrapper, { name, ...members() }, "AES-GCM", true, ["encrypt"]);
}

const aead = () => ({ iv: bytes(12), additionalData: bytes(4) });
const rows = [
  { method: deriveKey, name: "PBKDF2", member: "salt", members: () => ({ salt: bytes(8) }) },
  { method: deriveKey, name: "HKDF", member: "salt", members: () => ({ salt: bytes(8), info: bytes(8) }) },
  { method: deriveKey, name: "HKDF", member: "info", members: () => ({ salt: bytes(8), info: bytes(8) }) },
  { method: deriveKey, name: "HKDF", member: "info", members: () => ({ salt: bytes(8), info: bytes(1025) }) },
  ...[wrapKey, unwrapKey].flatMap(method => [
    { method, name: "AES-GCM", member: "iv", members: aead },
    { method, name: "AES-GCM", member: "additionalData", members: aead },
    { method, name: "ChaCha20-Poly1305", member: "iv", members: aead },
    { method, name: "ChaCha20-Poly1305", member: "additionalData", members: aead },
    { method, name: "AES-CBC", member: "iv", members: () => ({ iv: bytes(16) }) },
    { method, name: "AES-CFB-8", member: "iv", members: () => ({ iv: bytes(16) }) },
    { method, name: "AES-CTR", member: "counter", members: () => ({ counter: bytes(16), length: 64 }) },
    { method, name: "RSA-OAEP", member: "label", members: () => ({ label: bytes(4) }) },
  ]),
];
const changes = {
  overwritten: view => view.fill(0xee),
  detached: view => view.byteLength && view.buffer.transfer(),
};

const results = {};
for (const { method, name, member, members } of rows) {
  const row = (results[`${method.name} ${name} ${member}[${members()[member].length}]`] = {});
  for (const how in changes) {
    let changed = false;
    const change = algorithm => {
      changed = true;
      changes[how](algorithm[member]);
    };
    row[how] = await method(name, members, change).then(hex, error => error.name);
    if (!changed) row[how] += ", no script";
  }
}

// The getters of the algorithm itself run before the copy.
for (const name of ["PBKDF2", "HKDF"]) {
  const salt = bytes(8);
  const hash = {
    get name() {
      salt.fill(0xee);
      return "SHA-256";
    },
  };
  const members = () => ({ hash, salt, info: bytes(8) });
  results[`deriveKey ${name} salt[8] from hash`] = await hex(await deriveKey(name, members, () => {}));
}

// A wrapped key has only its own members.
for (const [member, value, jwk] of [
  ["k", "BQUFBQUFBQUFBQUFBQUFBQ", { kty: "oct" }],
  ["use", "sig", { kty: "oct", k: "BQUFBQUFBQUFBQUFBQUFBQ" }],
]) {
  const algorithm = { name: "AES-GCM", iv: bytes(12) };
  const key = await subtle.importKey("raw", bytes(16), "AES-GCM", false, ["encrypt", "unwrapKey"]);
  const wrapped = await subtle.encrypt(algorithm, key, Buffer.from(JSON.stringify(jwk)));
  Object.prototype[member] = value;
  const unwrapped = await subtle
    .unwrapKey("jwk", wrapped, key, algorithm, "AES-GCM", true, ["encrypt"])
    .then(hex, error => error.name);
  delete Object.prototype[member];
  results[`unwrapKey with Object.prototype.${member}`] = unwrapped;
}

console.log(JSON.stringify(results));
