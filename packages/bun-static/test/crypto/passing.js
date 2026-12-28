// Counts the copies in memory of a key that only passes from one step of a method to the next.
import { openSync, readFileSync, readSync } from "node:fs";

const { subtle } = crypto;
const hmac = { name: "HMAC", hash: "SHA-256" };
const derivations = [
  { name: "HKDF", hash: "SHA-256", salt: Buffer.alloc(4), info: Buffer.alloc(4) },
  { name: "PBKDF2", hash: "SHA-256", salt: Buffer.alloc(4), iterations: 1 },
];
const [, , index, hex] = process.argv;
const derivation = derivations[index];
const secret = (name, usages) => subtle.importKey("raw", Buffer.alloc(32, 1), name, false, usages);
const base = await secret(derivation.name, ["deriveKey", "deriveBits"]);

function countCopies() {
  // Apart, so that these are no copy.
  const [second, first] = [hex.slice(64), hex.slice(32, 64)].map(half =>
    Buffer.from(half + "00", "hex").subarray(0, -1),
  );
  const [memory, pages] = [openSync("/proc/self/mem"), openSync("/proc/self/pagemap")];
  const pageSize = 1024 * /KernelPageSize: *(\d+)/.exec(readFileSync("/proc/self/smaps", "utf8"))[1];
  const page = Buffer.alloc(pageSize);
  let count = 0;
  for (const [, ...range] of readFileSync("/proc/self/maps", "utf8").matchAll(/^(\w+)-(\w+) rw/gm)) {
    const [from, to] = range.map(address => parseInt(address, 16) / pageSize);
    const flags = Buffer.alloc(8 * (to - from));
    readSync(pages, flags, 0, flags.length, 8 * from);
    for (let n = from; n < to; n++) {
      const isPresent = flags[8 * (n - from) + 7] & 0x80;
      if (!isPresent) continue;
      readSync(memory, page, 0, pageSize, n * pageSize);
      for (let at = -1; (at = page.indexOf(first, at + 1)) >= 0;)
        count += page.indexOf(second, at) === at + first.length;
    }
  }
  return count;
}

if (!hex) console.log(Buffer.from(await subtle.deriveBits(derivation, base, 512)).toString("hex"));
else {
  let key = await subtle.deriveKey(derivation, base, hmac, true, ["sign"]);
  console.log("deriveKey", countCopies());
  for (const name of ["AES-KW", "AES-GCM"]) {
    const [wrapper, algorithm] = [await secret(name, ["wrapKey", "unwrapKey"]), { name, iv: Buffer.alloc(12) }];
    const wrapped = await subtle.wrapKey("raw", key, wrapper, algorithm);
    console.log("wrapKey", countCopies());
    key = await subtle.unwrapKey("raw", wrapped, wrapper, algorithm, hmac, true, ["sign"]);
    console.log("unwrapKey", countCopies());
  }
  const exported = await subtle.exportKey("raw", key);
  console.log("exportKey", countCopies() > 0, Buffer.from(exported).toString("hex") === hex);
}
