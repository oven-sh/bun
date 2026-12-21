// The last new.target before a long loop without calls leads to the first node of a queue.
import { readFileSync } from "node:fs";

const starts = {
  directly: () => ({ next: null, n: 0 }),
  byCursor() {
    const head = { next: null, n: 0 };
    class Cursor {
      constructor(...given) {
        this.at = given[0] ?? head;
      }
    }
    return new Cursor().at;
  },
};
function run(how, count) {
  let last = starts[how]();
  for (let n = 0; n < count; n++) last = last.next = { next: null, n };
  return last.n;
}
// The first class of its kind may be kept for good.
for (let n = 0; n < 10; n++) for (const how in starts) run(how, 3);
console.log(run(process.argv[3] ?? "byCursor", 3 * process.argv[2]));
console.log(parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10);
