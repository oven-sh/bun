// Prints by how many megabytes the work raises the peak.
import { readFileSync } from "node:fs";

const peak = () => /VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] / 1024;
const data = Buffer.alloc(128 << 20, 1);
const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
const WORK = {
  passwords: () => Promise.all(Array.from({ length: 12 }, () => Bun.password.hash("a"))),
  digest: () => crypto.subtle.digest("SHA-1", data),
  sign: () => crypto.subtle.sign("HMAC", key, data),
  async keys() {
    const [rsa, ec] = [
      { name: "RSA-PSS", hash: "SHA-256", modulusLength: 1024, publicExponent: new Uint8Array([1, 0, 1]) },
      { name: "ECDSA", namedCurve: "P-256" },
    ];
    const newKey = async (format, algorithm) =>
      crypto.subtle.exportKey(format, (await crypto.subtle.generateKey(algorithm, true, ["sign"])).publicKey);
    // An import ignores what is added here.
    const spki = Buffer.concat([Buffer.from(await newKey("spki", rsa)), Buffer.alloc(128 << 10)]);
    const jwk = { ...(await newKey("jwk", ec)), n: "A".repeat(128 << 10) };
    const kept = [];
    for (let n = 0; n < 1024; n++)
      kept.push(
        await crypto.subtle.importKey("spki", spki, rsa, true, []),
        await crypto.subtle.importKey("jwk", jwk, ec, true, []),
      );
    for (const each of kept) await crypto.subtle.exportKey("spki", each);
  },
};
const before = peak();
await WORK[process.argv[2]]();
console.log(peak() - before);
