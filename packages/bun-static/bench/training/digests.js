// The hashes of node:crypto.

import crypto from "node:crypto";
import { chunk, pick, repeat } from "./common.js";

await repeat(8000, n => {
  const digest = crypto.createHmac("sha256", chunk(n)).update(chunk(n)).digest();
  crypto
    .createHash(n % 2 ? "sha1" : "md5")
    .update(chunk(n))
    .digest(pick(["hex", "base64"], n));
  crypto.createHmac("sha1", "key").update(crypto.randomUUID()).digest("base64url");
  crypto.timingSafeEqual(digest, crypto.randomBytes(32));
});
