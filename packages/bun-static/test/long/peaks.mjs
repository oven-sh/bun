// Prints by how many times the size of its result a step has raised the peak of the memory.

import { readFileSync } from "node:fs";

const peak = () => 1024 * Number(/VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1]);
const step = process.argv[2];
const text = "\ufffd".repeat(2 ** 24 + process.argv.length);
const bytes = new Uint8Array(step === "filter" ? 2 ** 28 : 0).fill(text.charCodeAt(2 ** 23));
const before = peak();
const length = step === "filter" ? bytes.filter(x => x > 0).length : new URLSearchParams(text).toString().length;
console.log((peak() - before) / length);
