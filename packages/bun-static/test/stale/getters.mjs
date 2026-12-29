// Leaves a number all over the stack, calls a getter in several ways, and counts the words of its callers that still have the number.
import { openSync, readSync } from "node:fs";

const memory = openSync("/proc/self/mem", "r");
const halves = new Uint32Array(1 << 12);
readSync(memory, halves, 0, 4, +process.argv[2]);
const stack = halves[0] - halves.byteLength;

// The low half of a double.
const MARK = 0x13572468;
const calls = {
  // prettier-ignore
  smear(x) {
    [Array.isArray, Number.isNaN][process.argv.length & 1](
      x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x,
      x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x,
      x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x,
    );
  },
  named: () => record.marks,
  computed: key => source[key],
  spread: () => ({ first: 1, ...record }).marks,
};
// The build must not know which function a call has, or that would have no frame of its own.
const [smearing, ...ways] = Object.keys(calls);
function countMarks() {
  calls[smearing](0);
  readSync(memory, halves, 0, halves.byteLength, stack);
  return halves.filter(half => half === MARK).length;
}
// No cache has the getter of an index.
const source = Object.defineProperties({}, { 7: { get: countMarks } });
const record = Object.defineProperties({}, { marks: { get: countMarks, enumerable: true } });

const counts = {};
for (const way of ways)
  for (let round = 0; round < 3; round++) {
    calls[smearing](1 + MARK * 2 ** -52);
    counts[way] = calls[way](7);
  }
console.log(JSON.stringify(counts));
