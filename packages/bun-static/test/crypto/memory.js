// Prints by how many megabytes the work raises the peak.
import { readFileSync } from "node:fs";

const peak = () => /VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] / 1024;
const data = Buffer.alloc(128 << 20, 1);
const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
const WORK = {
  passwords: () => Promise.all(Array.from({ length: 12 }, () => Bun.password.hash("a"))),
  digest: () => crypto.subtle.digest("SHA-1", data),
  sign: () => crypto.subtle.sign("HMAC", key, data),
};
const before = peak();
await WORK[process.argv[2]]();
console.log(peak() - before);
