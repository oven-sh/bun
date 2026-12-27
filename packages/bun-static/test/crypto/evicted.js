// Only the last 64 asymmetric keys stay parsed. Any other is imported again from what has been sealed.
const { subtle } = crypto;
const rsa = { modulusLength: 1024, publicExponent: new Uint8Array([1, 0, 1]), saltLength: 8 };
const curves = ["P-256", "P-384", "P-521"];
const SIGNING = [
  { name: "RSA-PSS", hash: "SHA-384", ...rsa },
  { name: "RSASSA-PKCS1-v1_5", hash: "SHA-1", ...rsa },
  ...curves.map(namedCurve => ({ name: "ECDSA", hash: "SHA-256", namedCurve })),
  { name: "Ed25519" },
  { name: "ML-DSA-44" },
];
const AGREEING = [...curves.map(namedCurve => ({ name: "ECDH", namedCurve })), { name: "X25519" }];
async function evict() {
  for (let n = 0; n < 40; n++) await subtle.generateKey("X25519", false, ["deriveBits"]);
}
async function formsOf(key, algorithm) {
  const format = key.type === "public" ? "spki" : "pkcs8";
  const [der, jwk] = [await subtle.exportKey(format, key), await subtle.exportKey("jwk", key)];
  const forms = [key, await subtle.importKey(format, der, algorithm, false, key.usages)];
  // They ignore this member, but it makes the text long or wide.
  for (const k of ["a=1:", "a".repeat(3000), "語"])
    forms.push(await subtle.importKey("jwk", { ...jwk, k }, algorithm, false, key.usages));
  return forms;
}
for (const algorithm of [...SIGNING, ...AGREEING]) {
  const signs = SIGNING.includes(algorithm);
  const pair = await subtle.generateKey(algorithm, true, signs ? ["sign", "verify"] : ["deriveBits"]);
  const derive = async (ours, theirs) =>
    Buffer.from(await subtle.deriveBits({ ...algorithm, public: theirs }, ours, 128));
  const shared = signs || (await derive(pair.privateKey, pair.publicKey));
  const [privates, publics] = [await formsOf(pair.privateKey, algorithm), await formsOf(pair.publicKey, algorithm)];
  await evict();
  for (const ours of privates)
    for (const theirs of publics) {
      console.log(JSON.stringify([ours.algorithm, theirs.algorithm, ours.extractable, ours.usages]));
      if (!signs) console.log(shared.equals(await derive(ours, theirs)));
      else {
        const signature = await subtle.sign(algorithm, ours, Buffer.from("a"));
        for (const text of "ab") console.log(await subtle.verify(algorithm, theirs, signature, Buffer.from(text)));
      }
    }
}
