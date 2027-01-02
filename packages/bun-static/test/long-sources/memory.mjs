// The sources take 16 MB if each is kept once.
import { readFileSync } from "node:fs";

const anonymous = () => /RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] / 1024;
const keeps = process.argv[2] === "kept";
const set = "[" + "\u0400\u0402".repeat(10_000 + process.argv.length) + "]";
const before = anonymous();
const all = Array.from({ length: 400 }, (_, n) => (keeps ? new RegExp(set + n) : new RegExp(set, "gms"[n % 3])));
const right = all.filter((pattern, n) => pattern.test("\u0402" + n)).length;
console.log(JSON.stringify({ right, megabytes: anonymous() - before, count: all.length }));
