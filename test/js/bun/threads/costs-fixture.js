// Arguments: workload, turns. Two threads run it one after the other, so that no count depends on how they are scheduled.
class Point {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
  get sum() {
    return this.x + this.y;
  }
  plus(other) {
    return new Point(this.x + other.x, this.y + other.y);
  }
}

const words = Array.from({ length: 64 }, (_, i) => "word" + i);
const table = words.map((word, id) => ({ word, id }));
const index = new Map(table.map(row => [row.word, row]));

const totals = { count: 0, last: table[0] };
const slots = new Array(64).fill(0);
const halves = new Array(64).fill(0.5);
const stack = [0];
const bytes = new Uint8Array(64);
const cache = new Map([[0, 0]]);
const byWord = Object.fromEntries(words.map(word => [word, 0]));
const pair = [1, 1];
const counter = { value: 0 };
const guarded = { value: 0 };
const lock = new Lock();

function ownObjects(turns) {
  const ring = [new Point(0, 0), new Point(0, 0)];
  for (let i = 0; i < turns; i++) ring[~i & 1] = ring[i & 1].plus(new Point(1, 0));
  return ring[0].sum;
}

function ownArrays(turns) {
  const list = [0];
  for (let i = 0; i < turns; i++) {
    list.push(i, 1);
    list[0] += list.pop();
    list.pop();
  }
  return list[0];
}

function ownMaps(turns) {
  const counts = new Map();
  for (let i = 0; i < turns; i++) counts.set(words[i & 63], (counts.get(words[i & 63]) ?? 0) + 1);
  return counts.get("word0") * 64;
}

function ownClosures(turns) {
  const ring = [() => 0, () => 0];
  for (let i = 0; i < turns; i++) {
    let count = ring[i & 1]();
    ring[~i & 1] = () => ++count;
  }
  return ring[0]();
}

function readOnlyTables(turns) {
  let found = 0;
  for (let i = 0; i < turns; i++) if (index.get(table[i & 63].word).id === (i & 63)) found++;
  return found;
}

function sharedFields(turns) {
  totals.count = 0;
  for (let i = 0; i < turns; i++) {
    totals.last = table[i & 63];
    totals.count++;
  }
  return totals.count;
}

function sharedElements(turns) {
  slots[63] = 0;
  for (let i = 0; i < turns; i++) {
    slots[i & 63] = slots[(i - 1) & 63] + 1;
    halves[i & 63] += 0.5;
    bytes[i & 63]++;
  }
  return slots[63];
}

function sharedStack(turns) {
  let count = 0;
  for (let i = 0; i < turns; i++) {
    stack.push(1);
    count += stack.pop();
  }
  return count;
}

function sharedMap(turns) {
  cache.set(63, 0);
  for (let i = 0; i < turns; i++) cache.set(i & 63, cache.get((i - 1) & 63) + 1);
  return cache.get(63);
}

function sharedDictionary(turns) {
  byWord.word63 = 0;
  for (let i = 0; i < turns; i++) byWord[words[i & 63]] = byWord[words[(i - 1) & 63]] + 1;
  return byWord.word63;
}

function sharedLoops(turns) {
  let count = 0;
  for (let i = 0; i < turns; i++) {
    pair[i & 1] = 1;
    for (const one of pair) count += one;
    count -= pair.reduce((a, b) => a * b, 1);
  }
  return count;
}

function atomics(turns) {
  Atomics.store(counter, "value", 0);
  for (let i = 0; i < turns; i++) Atomics.add(counter, "value", 1);
  return Atomics.load(counter, "value");
}

function holds(turns) {
  guarded.value = 0;
  for (let i = 0; i < turns; i++) lock.hold(() => guarded.value++);
  return guarded.value;
}

function forkAndJoin(turns) {
  let count = 0;
  for (let i = 0; i < turns; i++) count += new Thread(() => 1).join();
  return count;
}

function run(name, turns) {
  if (name === "ownObjects") return ownObjects(turns);
  if (name === "ownArrays") return ownArrays(turns);
  if (name === "ownMaps") return ownMaps(turns);
  if (name === "ownClosures") return ownClosures(turns);
  if (name === "readOnlyTables") return readOnlyTables(turns);
  if (name === "sharedFields") return sharedFields(turns);
  if (name === "sharedElements") return sharedElements(turns);
  if (name === "sharedStack") return sharedStack(turns);
  if (name === "sharedMap") return sharedMap(turns);
  if (name === "sharedDictionary") return sharedDictionary(turns);
  if (name === "sharedLoops") return sharedLoops(turns);
  if (name === "atomics") return atomics(turns);
  if (name === "holds") return holds(turns);
  if (name === "forkAndJoin") return forkAndJoin(turns);
}

const [name, turns] = [String(process.argv[2]), Number(process.argv[3])];
console.error("threads start");
for (let i = 0; i < 2; i++) console.log(new Thread(run, name, turns).join());
console.error("threads have ended");
