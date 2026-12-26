import { readFileSync } from "node:fs";

// Prints the megabytes of addresses that making a long text leaves behind. The next one would fill them without a look at the limit.
const size = () => /VmSize:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] >> 10;
const text = "<".repeat(2e7 + process.argv.length);
const before = size();
console.log(escape(text) === "%3C".repeat(text.length), size() - before);
