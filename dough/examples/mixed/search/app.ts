// Strings cross as they are. The native module imports JavaScript too.
import { Index } from "./index.ts";
import { lines } from "./log.ts";

const index = new Index(), parts = ["ka", "lo", "mi", "ne", "ru", "sa", "ti", "vo"];
const word = (n: number) => { let w = ""; do w += parts[n & 7]; while ((n >>= 3) > 0); return w; };
const words = Array.from({ length: 20000 }, (_, i) => word(i));

const start = performance.now();
let found = 0, seen = 0;
for (let i = 0; i < 200000; i++) index.add(words[(i * i) % words.length]);
for (let i = 0; i < Number(process.argv[2] ?? 100); i++) {
  found += index.near(words[i * 97] + "x", 2).length;
  for (const w of words) seen += index.count(w);
}
console.error(`${(performance.now() - start).toFixed(0)} ms`);
console.log(found, seen, index.near("kalomi", 1), index.fingerprint(), lines.length);
