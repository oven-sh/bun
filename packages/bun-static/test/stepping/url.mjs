// Takes a length. Prints that of the URL and the peak in megabytes.
import { readFileSync } from "node:fs";
const { length } = new URL("http://a/" + "\ufffd".repeat(+process.argv[2])).href;
console.log(length + " " + (/VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10));
