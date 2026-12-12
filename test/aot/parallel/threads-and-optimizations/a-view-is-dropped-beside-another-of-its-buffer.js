// Several variables hold views of one buffer. The main thread drops one that only it uses while other threads read another.
// Env: BUN_JSC_useJSThreads=1
var buffer = new ArrayBuffer(64);
var bytes, halves, floats, doubles, words;
function makeViews() {
  bytes = new Uint8Array(buffer);
  halves = new Uint16Array(buffer);
  floats = new Float32Array(buffer);
  doubles = new Float64Array(buffer);
  words = new Int32Array(buffer);
}
makeViews();
bytes[0] = 1;

function sum(count) {
  if (!count) return 0;
  const at = count & 7;
  return sum(count - 1) + words[at] + words[at + 1];
}

let stop = false;
let turns = 0;
function read() {
  let wrong = 0;
  for (; !stop; turns++) if (sum(64) !== 8) wrong++;
  return wrong;
}
const readers = [new Thread(read), new Thread(read), new Thread(read)];
while (turns < 20000);
bytes = null;
stop = true;
console.log(readers.map(reader => reader.join()));
console.log(halves[0], floats[1], doubles[1]);
