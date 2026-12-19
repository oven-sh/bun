import crypto from "node:crypto";
import { promisify } from "node:util";
import { checkpoint, log } from "./common.js";
import { leaf, key as leafKey, root } from "./peers/network.json";

const attempt = f => Promise.try(f).catch(e => [e.name, e.code, e.message]);
const inPlainBun = code => JSON.parse(Bun.spawnSync([process.env.PLAIN_BUN, "-p", `JSON.stringify(${code})`]).stdout);
const made = inPlainBun(`[["rsa", "sha512"], ["ec", "sha256"], ["ed25519", null]].map(([type, digest]) => {
  const c = require("crypto"), { publicKey, privateKey } = c.generateKeyPairSync(type, { modulusLength: 2048, namedCurve: "P-256" });
  const pem = more => privateKey.export({ format: "pem", type: "pkcs8", ...more });
  return [digest, pem(), pem({ cipher: "aes-128-cbc", passphrase: "é" }), publicKey.export({ format: "pem", type: "spki" }), c.sign(digest, "data", privateKey).toHex()];
})`);
const keys = made.map(([, pem]) => crypto.createPrivateKey(pem));
checkpoint();
for (const [n, [digest, pem, locked, known, hex]] of made.entries()) {
  const [key, signature] = [keys[n], Buffer.from(hex, "hex")];
  const der = crypto.createPublicKey(key).export({ format: "der", type: "spki" });
  log(key.type, key.asymmetricKeyType, key.asymmetricKeyDetails, key instanceof crypto.KeyObject);
  for (const it of [key, pem, { key: Buffer.from(locked), passphrase: "é" }]) {
    const ours = crypto.sign(digest, Buffer.from("data"), it);
    log(ours.equals(signature), crypto.verify(digest, "data", known, ours));
  }
  log(crypto.verify(digest, "data", crypto.createPublicKey({ key: der, format: "der", type: "spki" }), signature));
  if (digest) log(crypto.createSign(`RSA-${digest}`).update("da").update("ta").sign(pem, "hex") === hex);
  log(await attempt(() => crypto.createPrivateKey(locked)));
  const dsaEncoding = "ieee-p1363";
  const fixed = crypto.sign(digest, "data", { key, dsaEncoding });
  const passes = (data, bytes, key = crypto.createPublicKey(known)) =>
    crypto.verify(digest, data, { key, dsaEncoding }, bytes);
  log(fixed.length, passes("data", fixed));
  if (!process.env.ENGINE_AT) continue;
  log(passes("data", fixed, known), passes("date", fixed), passes("data", signature), passes("data", Buffer.alloc(64)));
  log(crypto.verify(digest, "date", known, signature), crypto.verify(digest, "data", known, signature.subarray(1)));
  log(key.export({ format: "pem", type: "pkcs8" }) === pem, key.equals(crypto.createPrivateKey(pem)));
  for (const more of [{ padding: crypto.constants.RSA_PKCS1_PSS_PADDING }, { dsaEncoding: "ieee-p1363" }])
    log(await attempt(() => crypto.verify(digest, "data", { key: known, ...more }, signature)));
  for (const bad of [locked, known, { key: locked, passphrase: "" }])
    log((await attempt(() => crypto.createPrivateKey(bad)))[0]);
  const signer = crypto.createSign("sha256").end("data");
  for (const _ of "ab") log(await attempt(() => signer.sign(key).length > 0));
}
const pair = crypto.generateKeyPairSync("ed25519");
log(crypto.verify(null, "", pair.publicKey, crypto.sign(null, "", pair.privateKey)));
log(
  [leaf, root].map(pem => new crypto.X509Certificate(pem).checkPrivateKey(crypto.createPrivateKey({ key: leafKey }))),
);
log(crypto.scryptSync("pé", Buffer.from("s"), 9), await promisify(crypto.scrypt)("", "", 9, { N: 16, r: 2, p: 3 }));
for (const name of ["SHA-1", "sha-256", { name: "SHA-512" }])
  log(Buffer.from(await globalThis.crypto.subtle.digest(name, new Uint16Array([1, 2, 3]).subarray(1))).toHex());
log(crypto.subtle === crypto.webcrypto.subtle, crypto.subtle instanceof SubtleCrypto);
for (const text of ["YQ", "YR", " Y\nQ==", "YQ=", "Y", "a-b_", "YQ==YQ==", "é", "====", " "])
  log(await attempt(() => atob(text)));

if (process.env.ENGINE_AT) {
  // With the identity as its key, this passes BoringSSL for any message.
  const identity = Buffer.from("302a300506032b657003210001".padEnd(88, 0), "hex");
  log(
    await attempt(() =>
      crypto.verify(null, "any", { key: identity, format: "der", type: "spki" }, Buffer.alloc(64).fill(1, 0, 1)),
    ),
  );
  log(
    await attempt(() => crypto.scryptSync("", "", 4, { N: 3 })),
    await attempt(() => crypto.scrypt("", "", 4, { N: 65536 }, log)),
  );
  log(await attempt(() => crypto.subtle.digest("MD5", identity)));
  const secret = await crypto.subtle.importKey("raw", identity, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  log(Buffer.from(await crypto.subtle.sign("HMAC", secret, identity)).toHex());
}
