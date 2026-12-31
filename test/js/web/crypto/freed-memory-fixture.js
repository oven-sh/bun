// Uses a key in one way, then prints uninitialized buffers for the test to search.
// The key arrives encrypted or in another encoding, so any copy in them was made by Bun.
import { serialize } from "bun:jsc";
import { spawn } from "node:child_process";
import node from "node:crypto";
import { promisify } from "node:util";

const { subtle } = crypto;
const { operation, algorithm, format, wrapped, hex } = JSON.parse(process.argv[2]);

const gcm = { name: "AES-GCM", iv: new Uint8Array(12) };
const wrappingKey = await subtle.importKey("raw", new Uint8Array(16), gcm, false, ["wrapKey", "unwrapKey"]);
const load = (extractable = false) =>
  subtle.unwrapKey(format, Buffer.from(wrapped, "hex"), wrappingKey, gcm, algorithm, extractable, ["sign"]);

globalThis.kept = [];
const keep = it => (kept.push(it), it);
const bytes = () => keep(Buffer.from(hex, "hex"));
const text = () => keep(bytes().toString("latin1"));
const base64 = () => keep(bytes().toString("base64url"));
const wide = string => Buffer.from(string, "utf16le").toString("utf16le");
const filler = length => new Array(length / 8).fill(0.5);
const keyObject = async () => keep(node.KeyObject.from(await load(true)));

function fails(code, f) {
  try {
    f();
  } catch (error) {
    if (error.code === code) return;
    throw error;
  }
  throw new Error("it did not throw");
}

async function post(sender, receiver, value) {
  await new Promise((onmessage, onmessageerror) => {
    Object.assign(receiver, { onmessage, onmessageerror });
    sender.postMessage(value);
  });
  sender.close();
  receiver.close();
}

let peer, answer;
function send(message) {
  peer ??= Bun.spawn({
    cmd: [process.execPath, `${import.meta.dir}/ipc-peer-fixture.js`, hex],
    serialization: "advanced",
    ipc: it => answer(keep(it)),
    onDisconnect: () => answer?.("closed"),
  });
  peer.send(message);
}
const next = () => new Promise(resolve => ((answer = resolve), send("next")));

// node:child_process has another format than Bun.spawn().
const child = (...args) =>
  (peer ??= spawn(process.execPath, args, {
    serialization: "advanced",
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  }));
const echo = () => child("-e", `process.on("message", it => process.send(it))`);
const reply = () => new Promise((resolve, reject) => peer.once("message", resolve).once("exit", reject));
const throwsWhenRead = {
  get a() {
    throw Object.assign(new Error(), { code: "READ" });
  },
};

function once(f) {
  let promise;
  return () => (promise ??= f());
}

// Each has another length, so that it does not overwrite what the one before has left.
let spaces = 0;
const withWideBase64 = f => () => f(wide(base64()) + wide(Buffer.alloc((spaces += 256), " ").toString()));

const cheap = { algorithm: "argon2id", memoryCost: 8, timeCost: 1 };
const pbkdf2 = password => [password, "", 1, 16, "sha256"];
const scrypt = password => [password, "", 16, { N: 2, r: 1 }];
const argon2 = message => [
  "argon2id",
  { message, secret: message, nonce: "12345678", parallelism: 1, tagLength: 16, memory: 8, passes: 1 },
];

const operations = {
  "sending over IPC": async () => send(await keyObject()),
  "queueing for IPC": once(async () => {
    const key = await keyObject();
    // The socket is full, so the others are appended to one buffer.
    for (const it of [new Uint8Array(4 << 20), null, key, key, filler(4000), filler(4000)]) send(it);
    allocate();
    if ((await next()) !== null) throw new Error("the peer did not answer");
  }),
  "receiving over IPC": once(async () => {
    await next();
    const [key] = await next();
    allocate();
    if (!keep(key.export()).equals(bytes()) || (await next()) !== "closed") throw new Error("unexpected message");
  }),
  "a round trip through node:child_process": once(async () => {
    echo().send([await keyObject(), filler(4000)]);
    allocate();
    const [key] = await reply();
    if (!keep(keep(key).export()).equals(bytes())) throw new Error("unexpected message");
  }),
  "a send() of node:child_process that throws": () =>
    load(true).then(key => fails("READ", () => echo().send([key, filler(4000), throwsWhenRead]))),
  "receiving in parts through node:child_process": once(async () => {
    child(`${import.meta.dir}/ipc-peer-fixture.js`, hex, "v8").send("next");
    await reply();
    peer.send("next");
    const [key] = await reply();
    allocate();
    if (!keep(keep(key).export()).equals(bytes())) throw new Error("unexpected message");
  }),
  "createSecretKey of a 16-bit string": withWideBase64(key => keep(node.createSecretKey(key, "base64url"))),
  "createPrivateKey of a 16-bit string": withWideBase64(key =>
    fails("ERR_OSSL_PEM_NO_START_LINE", () => node.createPrivateKey({ key, encoding: "base64" })),
  ),
  "createPrivateKey of a JWK with a 16-bit string": withWideBase64(d =>
    fails("ERR_CRYPTO_INVALID_JWK", () =>
      node.createPrivateKey({ key: { kty: "OKP", crv: "Ed25519", x: "", d }, format: "jwk" }),
    ),
  ),
  "setPrivateKey of a 16-bit string": withWideBase64(key =>
    node.createDiffieHellman(Buffer.from([23])).setPrivateKey(key, "base64"),
  ),
  "pbkdf2 of bytes": () => promisify(node.pbkdf2)(...pbkdf2(bytes())),
  "pbkdf2Sync of a 16-bit string": () => node.pbkdf2Sync(...pbkdf2(wide(text()))),
  "scrypt of a 16-bit string": () => promisify(node.scrypt)(...scrypt(wide(text()))),
  "scryptSync of a 16-bit string": () => node.scryptSync(...scrypt(wide(text()))),
  "argon2 of bytes": () => promisify(node.argon2)(...argon2(bytes())),
  "argon2 of a string": () => promisify(node.argon2)(...argon2(text())),
  "argon2Sync of a 16-bit string": () => node.argon2Sync(...argon2(wide(text()))),
  "Bun.password.hash": () => Bun.password.hash(wide(text()), cheap),
  "Bun.password.hashSync": () => Bun.password.hashSync(wide(text()), cheap),
  "Bun.password.verify": () => Bun.password.verify(wide(text()), Bun.password.hashSync("a", cheap)),
  "Bun.password.verifySync": () => Bun.password.verifySync(wide(text()), Bun.password.hashSync("a", cheap)),
  "transformSync": async () => new Bun.Transpiler().transformSync("", { key: await keyObject(), more: filler(4000) }),
  "exportKey": async () => subtle.exportKey("raw", await load(true)),
  "structuredClone": async () => structuredClone(await load()),
  "structuredClone that grows": async () => structuredClone([filler(5000), await load(), filler(50_000)]),
  "structuredClone that throws": () =>
    load().then(key => fails(DOMException.DATA_CLONE_ERR, () => structuredClone([filler(5000), key, fails]))),
  "serialize that grows and throws": () =>
    load(true).then(key =>
      fails(DOMException.DATA_CLONE_ERR, () => serialize([filler(3000), key, filler(4000), fails])),
    ),
  "structuredClone of a KeyObject": async () => keep(structuredClone(await keyObject())),
  async "MessageChannel"() {
    const { port1, port2 } = new MessageChannel();
    await post(port1, port2, await load());
  },
  async "a queue of messages"() {
    const [{ port1 }, key] = [keep(new MessageChannel()), await load()];
    for (let i = 0; i < 40; i++) port1.postMessage(key);
  },
  "BroadcastChannel": async () => post(new BroadcastChannel("key"), new BroadcastChannel("key"), await load()),
  "wrapKey": async () => subtle.wrapKey("jwk", await load(true), wrappingKey, gcm),
  "unwrapKey": load,
  "createHmac": async () => node.createHmac("sha256", await load()),
  "KeyObject.export": async () => keep((await keyObject()).export()),
  "createSecretKey": () => keep(node.createSecretKey(hex, "hex")),
  "a passphrase": () =>
    fails("ERR_OSSL_PEM_NO_START_LINE", () => node.createPrivateKey({ key: "-", passphrase: text() })),
  "parsePKCS12": () =>
    fails("ERR_CRYPTO_OPERATION_FAILED", () => node.parsePKCS12(Buffer.from("-"), { passphrase: text() })),
  "ECDH.setPrivateKey": () =>
    fails("ERR_CRYPTO_INVALID_KEYTYPE", () => node.createECDH("prime256v1").setPrivateKey(hex, "hex")),
  "DiffieHellman.setPrivateKey": () => node.createDiffieHellman(Buffer.from([23])).setPrivateKey(hex, "hex"),
  "hkdfSync": () => node.hkdfSync("sha256", text(), "", "", 16),
  "createPrivateKey of PEM": () => fails("ERR_OSSL_PEM_NO_START_LINE", () => node.createPrivateKey(text())),
  "createPrivateKey of DER": () => node.createPrivateKey({ key: hex, encoding: "hex", format: "der", type: "pkcs8" }),
  "createPrivateKey of an RSA JWK"() {
    const key = { kty: "RSA", n: "AQAB", e: "AQAB", d: base64(), p: "AQAB", q: "AQ", dp: "AQ", dq: "AQ", qi: "AQ" };
    node.createPrivateKey({ key, format: "jwk" });
  },
  "createPrivateKey of an OKP JWK": () =>
    fails("ERR_CRYPTO_INVALID_JWK", () =>
      node.createPrivateKey({ key: { kty: "OKP", crv: "Ed25519", x: "", d: base64() }, format: "jwk" }),
    ),
};

// A buffer of up to 1000 bytes does not come from malloc.
const buffers = [];
function allocate() {
  for (let size = 1024; size < 20_000; size += size >> 3)
    for (let i = 0; i < (size < 4096 ? 32 : 8); i++) buffers.push(Buffer.allocUnsafeSlow(size));
}

for (let round = 0; round < 3; round++) {
  await Promise.all(Array.from({ length: 16 }, async () => void (await operations[operation]())));
  allocate();
  await new Promise(setImmediate);
  Bun.gc(true);
  allocate();
}
peer?.kill();
await Bun.write(Bun.stdout, Buffer.concat(buffers));
