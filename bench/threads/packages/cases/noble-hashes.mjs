import { finish, same, together } from "../lib.mjs";
import { createHash } from "node:crypto";
import { sha256, sha512 } from "@noble/hashes/sha2.js";

function work(id) {
  together();
  for (let i = 0; i < 400; i++) {
    const data = new TextEncoder().encode(`thread ${id} message ${i} `.repeat(50));
    same("sha256", Buffer.from(sha256(data)).toString("hex"), createHash("sha256").update(data).digest("hex"));
    same("sha512", Buffer.from(sha512(data)).toString("hex"), createHash("sha512").update(data).digest("hex"));
  }
}

await finish(id => new Thread(work, id));
