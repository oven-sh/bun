import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
import { sha256, sha512 } from "@noble/hashes/sha2.js"; import { sha3_256 } from "@noble/hashes/sha3.js";
const src = new TextEncoder().encode(file("data/a.html")); start(); let n = 0; for (let i = 0; i < 10; i++) n += sha256(src)[i] + sha512(src)[i] + sha3_256(src)[i]; done(n);
