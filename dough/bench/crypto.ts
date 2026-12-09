"use dough";
// usage: crypto [filter]   needs $OUT/rsa2048.pem, 3072 and 4096 (openssl genrsa).   bench/crypto-bun.js does the same with Bun's own
import { check, conceal, getenv } from "dough";
import { Aes } from "../bun/crypto/aes.ts";
import { ChaChaPoly, chacha20 } from "../bun/crypto/chacha.ts";
import { ed25519Public, ed25519Sign, ed25519Verify, x25519, x25519Public } from "../bun/crypto/curve25519.ts";
import { Gcm } from "../bun/crypto/gcm.ts";
import type { Hidden } from "../bun/crypto/bytes.ts";
import { Digest, Hash, Hmac, pbkdf2 } from "../bun/crypto/hash.ts";
import { p256, p384, p521 } from "../bun/crypto/weierstrass.ts";
import { KeyKind, PrivateKey, Scheme } from "../bun/crypto/keys.ts";
import { Tls, TlsContext, TlsOptions, TlsState } from "../bun/crypto/tls.ts";
import { argon2, Kind } from "../bun/crypto/argon2.ts";
import { KemPrivateKey, KemPublicKey } from "../bun/crypto/mlkem.ts";
import { scrypt } from "../bun/crypto/scrypt.ts";
import { readFileSync } from "node:fs";

const folder = getenv("OUT") ?? "/tmp";
const filter = process.argv.at(2) ?? "";

function time(name: string, bytes: int, run: () => void): void {
  if (!name.includes(filter)) return;
  let best = Infinity;
  let batch = 2;
  for (let round = 0; round < 6; round++) {
    const start = performance.now();
    let count = 0;
    for (; performance.now() - start < 60; count += batch) for (let i = 0; i < batch; i++) run();
    if (count > 10000) batch = 256;
    best = Math.min(best, (performance.now() - start) / count);
  }
  console.log(name.padEnd(24), bytes > 0 ? (bytes / best / 1e6).toFixed(2) + " GB/s" : (1000 / best).toFixed(0) + " /s");
}

const big = new Uint8Array(1 << 20);
big.fill(7);
const key = conceal(big.subarray(0, 32));
const out: Hidden = new Uint8Array(64);
function hash(name: string, how: Digest): void {
  time(name, big.length, () => {
    const h = new Hash(how);
    h.update(big);
    h.finish();
  });
}
hash("md5", Digest.Md5);
hash("sha1", Digest.Sha1);
hash("sha256", Digest.Sha256);
hash("sha512", Digest.Sha512);
hash("sha3-256", Digest.Sha3_256);
hash("blake2b512", Digest.Blake2b512);
hash("ripemd160", Digest.Ripemd160);
time("hmac sha256 64 B", 0, () => {
  const h = new Hmac(Digest.Sha256, key);
  h.update(big.subarray(0, 64));
  h.finish();
});
time("pbkdf2 sha256 10000", 0, () => pbkdf2(Digest.Sha256, key, key, 10000, out.subarray(0, 32)));
time("pbkdf2 sha512 10000", 0, () => pbkdf2(Digest.Sha512, key, key, 10000, out));

const sealed = new Uint8Array(big.length + 16);
const nonce = new Uint8Array(12);
const chain = new Uint8Array(16);
for (const bits of [128, 256]) {
  const gcm = new Gcm(key.subarray(0, bits >> 3));
  for (const size of [1 << 20, 16384, 1024, 64]) time(`aes-${bits}-gcm seal ${size}`, size, () => gcm.seal(nonce, nonce, big.subarray(0, size), sealed));
  gcm.seal(nonce, nonce, big.subarray(0, 16384), sealed);
  time(`aes-${bits}-gcm open 16384`, 16384, () => void gcm.open(nonce, nonce, sealed.subarray(0, 16400), big));
}
for (const size of [16, 32]) time(`aes-${size * 8}-gcm key`, 0, () => void new Gcm(key.subarray(0, size)));
const aes = new Aes(key.subarray(0, 16), false);
time("aes-128-ctr", big.length, () => aes.count(chain, big, sealed));
time("aes-128-cbc encrypt", big.length, () => aes.encrypt(chain, big, sealed));
time("aes-128-cbc decrypt", big.length, () => aes.decrypt(chain, big, sealed));
time("chacha20", big.length, () => chacha20(key, 0, nonce, big, sealed));
const chacha = new ChaChaPoly(key);
for (const size of [1 << 20, 16384, 1024, 64]) time(`chacha-poly seal ${size}`, size, () => chacha.seal(nonce, nonce, big.subarray(0, size), sealed));
chacha.seal(nonce, nonce, big.subarray(0, 16384), sealed);
time("chacha-poly open 16384", 16384, () => void chacha.open(nonce, nonce, sealed.subarray(0, 16400), big));

const point = new Uint8Array(200);
const signature = new Uint8Array(1024);
time("x25519 key", 0, () => x25519Public(key, point));
time("x25519", 0, () => void x25519(key, point, out));
ed25519Public(key, point);
time("ed25519 sign", 0, () => ed25519Sign(key, point.subarray(0, 32), chain, signature));
time("ed25519 verify", 0, () => check(ed25519Verify(point.subarray(0, 32), chain, signature.subarray(0, 64))));
for (const curve of [p256(), p384(), p521()]) {
  const name = "p" + curve.bits;
  const secret = curve.generate();
  const known = curve.publicKey(secret);
  const digest = big.subarray(0, 32);
  time(name + " key", 0, () => void curve.publicKey(curve.generate()));
  time(name, 0, () => void curve.agree(secret, known));
  time(name + " sign", 0, () => void curve.sign(secret, digest));
  const signed = curve.sign(secret, digest);
  time(name + " verify", 0, () => check(curve.verify(known, digest, signed)));
}
const seed = conceal(big.subarray(0, 64)), kem = new KemPrivateKey(3, seed), capsule = kem.publicKey.encapsulate(key, out);
time("ml-kem-768 key", 0, () => void new KemPrivateKey(3, seed));
time("ml-kem-768 read and seal", 0, () => void KemPublicKey.of(kem.publicKey.bytes)!.encapsulate(key, out));
time("ml-kem-768 open", 0, () => void kem.decapsulate(capsule));
time("scrypt 16384 8 1", 0, () => scrypt(key, key, 16384, 8, 1, out));
time("argon2id 64 MB 2", 0, () => argon2(Kind.Id, key, key, big.subarray(0, 0), big.subarray(0, 0), 1, 65536, 2, out.subarray(0, 32)));
time("new rsa2048", 0, () => {
  for (let i = 0; i < 4; i++) PrivateKey.newRsa(2048, new Uint8Array([1, 0, 1]));
});
const scheme = new Scheme(KeyKind.Rsa, Digest.Sha256);
for (const bits of [2048, 3072, 4096]) {
  const rsa = PrivateKey.allIn(readFileSync(folder + `/rsa${bits}.pem`, "utf8"))[0];
  time(`rsa${bits} sign`, 0, () => void rsa.sign(scheme, chain));
  const signed: Lasting<Uint8Array> = rsa.sign(scheme, chain)!;
  time(`rsa${bits} verify`, 0, () => check(rsa.publicKey.verify(scheme, chain, signed)));
}

function pass(from: Tls, to: Tls): void {
  while (from.outgoing().length > 0) {
    const room = to.room();
    const part = from.outgoing().subarray(0, room.length);
    const count = part.length;
    room.set(part);
    from.sent(count);
    to.received(count);
    to.consumed(to.plain().length);
  }
}
function shake(client: Tls, server: Tls): void {
  pass(client, server);
  pass(server, client);
  pass(client, server);
  check(client.state === TlsState.Open && server.state === TlsState.Open && client.authorized);
}
for (const name of ["rsa2048", "p256", "ed25519"]) {
  const options = new TlsOptions();
  options.ca = options.cert = readFileSync(folder + `/${name}.crt`, "utf8");
  options.key = readFileSync(folder + `/${name}.pem`, "utf8");
  const context = new TlsContext(options);
  time("handshake " + name, 0, () => {
    const client = Tls.client(context, "localhost"), server = Tls.server(context);
    shake(client, server);
    client.destroy();
    server.destroy();
  });
  if (name !== "p256") continue;
  const client = Tls.client(context, "localhost"), server = Tls.server(context);
  shake(client, server);
  time("records both ways", 65536, () => {
    client.send(big.subarray(0, 65536));
    pass(client, server);
  });
}
