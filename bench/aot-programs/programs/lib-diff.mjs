import { rand, file, start, done } from "../harness.mjs";
import { diffLines, diffWords } from "diff";
const a = file("data/code.js"),
  b = a
    .split("\n")
    .filter(() => rand(20))
    .map(l => (rand(15) ? l : l + " // x"))
    .join("\n");
start();
let n = 0;
for (let i = 0; i < 10; i++) n += diffLines(a, b).length + diffWords(a.slice(0, 40000), b.slice(0, 39000)).length;
done(n);
