import { rand, pick, file, vocabulary, start, done } from "../h.mjs";
import RBush from "rbush";
const box = s => { const x = rand(100000) / 100, y = rand(100000) / 100; return { minX: x, minY: y, maxX: x + s, maxY: y + s }; }; start(); const t = new RBush(); let n = 0; for (let i = 0; i < 250000; i++) t.insert(box(1)); for (let i = 0; i < 80000; i++) n += t.search(box(8)).length; done(n);
