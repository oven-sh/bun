// Only the build uses the secret.
import { createHash, createHmac } from "node:crypto";

const secret = () => "terces a".split("").reverse().join("").repeat(8);
const uses = [
  () => createHmac("md4", secret()).digest("hex"),
  () => createHmac("sha512-256", secret()).update(secret()).digest("hex"),
  () => createHash("blake2b512").update(secret()),
];
const kept = uses.flatMap(use => [(use(), createHash("md4")), (use(), createHmac("md4", "key"))]);
for (const hash of kept) console.log(hash.update(process.argv[0]).digest("hex"));
