// Prints the peak of the memory in MB, with a string that the engine has made.

import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const text = runInNewContext('kept = "x".repeat(6e8)');
if (text.length === 6e8 && !text.includes("y"))
  console.log(/VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10);
