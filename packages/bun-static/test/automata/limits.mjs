// Takes the name of a case.
import { readFileSync, writeSync } from "node:fs";

const CASES = {
  // The text is longer than the bounds.
  bounds() {
    const text = "a".repeat(2 ** 29 + 100 * process.argv.length);
    const made = bound => new RegExp("\\p{L}{0," + (bound - process.argv.length) + "}", "u");
    for (const pattern of [/a{0,536870950}/, made(2 ** 29 + 50), made(2 ** 32)])
      for (let n = 0; n < 3; n++) console.log(pattern.exec(n ? text : "a")[0].length);
  },
  // An automaton leaves the search at a place that Yarr would skip, and backtracking hands it on near the end.
  origin() {
    const text = "---" + "a".repeat(1000 * process.argv.length) + "!\n" + "a".repeat(20) + "=aaaab!x";
    const pattern = /^b|(\w*|(?:\w*?\w)+?){2}(?:(\w*[ab]\w*?)+|c=)!x/;
    for (const each of [pattern, new RegExp(pattern.source + "z{0," + process.argv.length + "}")])
      for (let n = 0; n < 8; n++) console.log(text.search(each));
  },
  // At the end of the input, hardly anything more can be mapped.
  addresses() {
    const lines = Array.from({ length: 100 }, (_, n) => "ab cd ".repeat(10) + "=" + n);
    writeSync(1, "ready");
    let count = readFileSync(0, "utf8").length;
    for (let n = 0; n < 20000; n++) if (/^(.*)(.+) (\w*)=2$/.test(lines[n % 100])) count++;
    console.log(count);
  },
};
CASES[process.argv[2]]();
