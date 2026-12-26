// default, parts
import { readFileSync } from "node:fs";

const text = "ab".repeat(4e7 * process.argv.length);
for (const pattern of [/^(?:\w|a)+/, new RegExp("^(?:\\w|a|" + process.argv.length + ")+")])
  if (pattern.exec(text)?.[0].length !== text.length) console.log("no match of " + pattern);
const peak = /VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1];
console.log(peak < 1.7e6 ? "done" : peak);
