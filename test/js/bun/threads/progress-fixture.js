// Arguments: operation, "near" or "far". Prints the nanoseconds that it takes while another thread keeps storing to its cache line, or to another.
const name = process.argv[2];
const isNear = process.argv[3] === "near";
const computed = process.argv.length > 9 ? "right" : "total";

// Of the two words around a place, one at least is on its line.
const records = Array.from({ length: 64 }, () => ({ before: 0, count: 0, behind: 0 }));
const keyed = Array.from({ length: 64 }, () => ({ left: 0, total: 0, right: 0 }));
const view = new Int32Array(256);
const box = { list: new Array(100).fill(0) };

function besideField(i) {
  const target = records[isNear ? 16 : 48];
  target.before = target.behind = i;
}
function besideKey(i) {
  const target = keyed[isNear ? 16 : 48];
  target.left = target.right = i;
}
function besideElement(i) {
  view[isNear ? 63 : 191] = view[isNear ? 65 : 193] = i;
}
// The length lies in front of the first element.
function besideLength(i) {
  box.list[isNear ? 0 : 50] = i;
}

// operate() gets the number of its earlier calls, and returns it.
function measure(operate, disturb) {
  const [starting, running, done] = [0, 1, 2];
  const phase = new Int32Array(256);
  const neighbor = new Thread(() => {
    Atomics.store(phase, 128, running);
    for (let i = 0; Atomics.load(phase, 128) !== done; i = (i + 1) & 0xffff) disturb(i);
  });
  while (Atomics.load(phase, 128) === starting);

  const times = [];
  try {
    for (let calls = 0; times.length < 5; ) {
      const [start, earlier] = [performance.now(), calls];
      do {
        for (let i = 0; i < 16; i++, calls++) if (operate(calls) !== calls) throw new Error(`call ${calls} went wrong`);
      } while (performance.now() - start < 20);
      times.push(((performance.now() - start) * 1e6) / (calls - earlier));
    }
  } finally {
    Atomics.store(phase, 128, done);
  }
  neighbor.join();
  console.log(Math.round(times.sort((a, b) => a - b)[2]));
}

function append(n) {
  if (n % 2000 === 0) box.list = new Array(100).fill(0);
  return n - (n % 2000) + box.list.push(n) - 101;
}

if (name === "append") measure(append, besideLength);
if (name === "add to a field") measure(() => Atomics.add(records[16], "count", 1), besideField);
if (name === "exchange a field") measure(n => Atomics.exchange(records[16], "count", (n + 1) | 0), besideField);
if (name === "add by a computed name") measure(() => Atomics.add(keyed[16], computed, 1), besideKey);
if (name === "add to a typed array") measure(() => Atomics.add(view, 64, 1), besideElement);
if (name === "compareExchange in a typed array")
  measure(n => Atomics.compareExchange(view, 64, n | 0, (n + 1) | 0), besideElement);
