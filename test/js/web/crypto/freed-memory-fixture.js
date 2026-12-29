// Uses a key in one way, then prints uninitialized buffers for the test to search.
// The key arrives encrypted or in another encoding, so any copy in them was made by Bun.
import node from "node:crypto";

const { subtle } = crypto;
const { operation, algorithm, format, wrapped, hex } = JSON.parse(process.argv[2]);

const gcm = { name: "AES-GCM", iv: new Uint8Array(12) };
const wrappingKey = await subtle.importKey("raw", new Uint8Array(16), gcm, false, ["wrapKey", "unwrapKey"]);
const load = (extractable = false) =>
  subtle.unwrapKey(format, Buffer.from(wrapped, "hex"), wrappingKey, gcm, algorithm, extractable, ["sign"]);

globalThis.kept = [];
const keep = it => (kept.push(it), it);
const text = () => keep(keep(Buffer.from(hex, "hex")).toString("latin1"));
const base64 = () => keep(keep(Buffer.from(hex, "hex")).toString("base64url"));
const filler = bytes => new Array(bytes / 8).fill(0.5);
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

const operations = {
  "exportKey": async () => subtle.exportKey("raw", await load(true)),
  "structuredClone": async () => structuredClone(await load()),
  "structuredClone that grows": async () => structuredClone([filler(5000), await load(), filler(50_000)]),
  "structuredClone that throws": () =>
    load().then(key => fails(DOMException.DATA_CLONE_ERR, () => structuredClone([filler(5000), key, fails]))),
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
  async "deriveKey that is refused"() {
    const base = await subtle.importKey("raw", new Uint8Array(8), "HKDF", false, ["deriveKey"]);
    const hkdf = { name: "HKDF", hash: "SHA-256", info: new Uint8Array(), salt: keep(Buffer.from(hex, "hex")) };
    const error = await subtle.deriveKey(hkdf, base, "unknown", false, ["encrypt"]).catch(error => error);
    if (error.name !== "NotSupportedError") throw error;
  },
  "createHmac": async () => node.createHmac("sha256", await load()),
  "KeyObject.export": async () => keep((await keyObject()).export()),
  "createSecretKey": () => keep(node.createSecretKey(hex, "hex")),
  "a passphrase": () =>
    fails("ERR_OSSL_PEM_NO_START_LINE", () => node.createPrivateKey({ key: "-", passphrase: text() })),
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
await Bun.write(Bun.stdout, Buffer.concat(buffers));
