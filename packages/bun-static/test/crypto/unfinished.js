// A stream cipher needs no "final", so only a collection frees these.
import { createCipheriv } from "node:crypto";

const bytes = Buffer.alloc(16);
for (let n = 0; n < 10_000; n++) createCipheriv("aes-128-ctr", bytes, bytes).update(bytes);
