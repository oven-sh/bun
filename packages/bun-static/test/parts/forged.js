// Numbers and characters that look like the start of an instance, while its struct is revoked. Real instances beside them do change.
import { openSync, readFileSync, readSync } from "node:fs";

/** As in layout.h. */
const HEAP = 0x5d800000;
class Marked {
  constructor() {
    this.mark = 1234.5678;
  }
  read() {
    return 1;
  }
}
const kept = Array.from({ length: 100 }, () => new Marked());

/** The tag, the shape and the prototype. */
function startOfInstance() {
  const [memory, [low, high]] = [
    openSync("/proc/self/mem", "r"),
    new Uint32Array(new Float64Array([kept[0].mark]).buffer),
  ];
  const words = new Uint32Array(1 << 20);
  const isMark = (word, n) => word === low && words[n + 1] === high + 16 && words[n - 5] % 2 ** 31 === 16;
  // The heap starts behind a gap, which is read-only.
  const gaps = readFileSync("/proc/self/maps", "latin1").match(/\b[4-7]\w{7}(?= r--)/g);
  for (const end of gaps.reverse())
    for (let from = 0; from < 140 << 20; from += words.byteLength) {
      readSync(memory, words, 0, words.byteLength, parseInt(end, 16) + from);
      const at = words.findIndex(isMark);
      if (at >= 0) return words.slice(at - 5, at - 2);
    }
  throw new Error("found no instance");
}
const start = process.argv[1].includes("$bunfs") ? startOfInstance() : new Uint32Array([16, HEAP, HEAP]);
const numbers = new Float64Array(new Uint32Array([start[0], start[1] - 16, start[2], 2 ** 30]).buffer);
const text = String.fromCharCode(...new Uint8Array(start.buffer));

function change() {
  Object.setPrototypeOf(Marked.prototype, null);
  Marked.prototype.read = function () {
    return 2;
  };
}
const onHeap = [numbers[0], numbers[1]];
function hold(a, b, n, changes) {
  const list = [a, b, a, b];
  const joined = text + text;
  const near = new Marked();
  const captured = k => (k & 1 ? b : a);
  let wrong = 0;
  if (changes) change();
  for (let k = 0; k < 4; k++)
    wrong +=
      (list[k] !== numbers[k & 1]) + 10 * (captured(k) !== numbers[k & 1]) + 100 * (onHeap[k & 1] !== numbers[k & 1]);
  for (let k = 0; k < 24; k++) wrong += 1000 * (joined.charCodeAt(k) !== text.charCodeAt(k % 12));
  return wrong + " " + near.read() + " " + kept[n % 100].read();
}
for (let n = 0; n < 2000; n++) {
  const result = hold(numbers[0], numbers[1], n, n === 1999 && !!process.argv[2]);
  if (n > 1997) console.log(result);
}
