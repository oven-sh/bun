import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
import { deflate, inflate } from "pako";
const src = new TextEncoder().encode(file("data/a.html")); start(); let n = 0; for (let i = 0; i < 10; i++) { const z = deflate(src); n += z.length + inflate(z).length; } done(n);
