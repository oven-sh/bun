// default, open, parts
import { inspect, isDeepStrictEqual } from "node:util";
const list = [1, 2];
list[parseInt("60000000" + process.argv.length)] = 3;
if (!inspect(list).includes("600000000 empty items")) console.log(inspect(list));
if (isDeepStrictEqual(list, [1])) console.log("equal");
for (const attempt of [() => new Map(list), () => Object.fromEntries(list)])
  try {
    attempt();
    console.log("accepted");
  } catch {}
const words = [];
words[parseInt("200000000" + process.argv.length) >>> 2] = 0.5;
console.log(words.length === 500000001 ? "done" : words.length);
