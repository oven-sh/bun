import { readFileSync } from "node:fs";

const untouched = (globalThis.untouched = []);
try {
  for (;;) untouched.push(new Uint8Array(2 ** 25));
} catch (error) {
  untouched.length -= 4;
  console.log(error.name, readFileSync("/proc/self/maps", "latin1").split("\n").length < 1e4);
}
