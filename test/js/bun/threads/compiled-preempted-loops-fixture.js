// One Thread enters a loop once. Another of its VM preempts it many times, and then makes the change that ends it.
const length = 1024;
const most = 0x7fffffff;

function turnsOverList(list, most) {
  let i = 0;
  for (; i < most; i++) if (list[i & 1023] !== 1) break;
  return i;
}
function turnsOverHead(list, most) {
  let i = 0;
  for (; i < most; i++) if (list[i & 511] < 0) break;
  return i;
}
function turnsWhileViewHasLength(view, list, most) {
  let i = 0;
  for (; i < most && view.length > 0; i++) if (list[i & 1023] !== 1) break;
  return i;
}
function addToAll(list, turns) {
  for (let i = 0; i < turns; i++) list[i & 1023] = (list[i & 1023] + 1) | 0;
}
function turnsOverView(view, most) {
  let i = 0;
  for (; i < most; i++) if (view[i & 1023] !== 1) break;
  return i;
}

function makeList() {
  const list = [];
  for (let i = 0; i < length; i++) list.push(1);
  return list;
}
const grow = list => {
  for (let i = 0; i < 4 * length; i++) list.push(1);
  list[length - 1] = 0;
};
const changesOfLists = {
  "growth": grow,
  "shrinking": list => void (list.length = length - 1),
  "kind": list => void (list[length - 1] = 0.5),
  "hole": list => void delete list[length - 1],
};

const name = process.argv[2];
const state = { hasBegun: 0, hasChanged: 0, hasEnded: 0, turns: 0, list: makeList() };
const view = new Int32Array(new ArrayBuffer(4 * length, { maxByteLength: 8 * length })).fill(1);
const fixedView = new Int32Array(8);

function letLoopRunFor(count) {
  for (let slices = 0; slices < count; slices += Atomics.load(state, "hasBegun"))
    Atomics.wait(state, "hasEnded", 0, 0.2);
}

function read() {
  Atomics.store(state, "hasBegun", 1);
  let turns;
  // On a busy machine the loop can be over before the other Thread has had its slices.
  do {
    turns =
      name === "own length"
        ? turnsWhileViewHasLength(fixedView, state.list, most)
        : name in changesOfLists
          ? turnsOverList(state.list, most)
          : turnsOverView(view, most);
  } while (turns === most && !Atomics.load(state, "hasChanged"));
  return turns < most && Atomics.load(state, "hasChanged") ? "ok" : `ended after ${turns} turns`;
}
function change() {
  letLoopRunFor(20);
  Atomics.store(state, "hasChanged", 1);
  if (name === "resize") view.buffer.resize(4 * length - 4);
  else if (name === "detach") state.kept = view.buffer.transfer();
  else if (name === "own length") Object.defineProperty(fixedView, "length", { value: 0 });
  else changesOfLists[name](state.list);
}

function write() {
  let rounds = 0;
  const list = (state.list = makeList());
  Atomics.store(state, "hasBegun", 1);
  for (; !Atomics.load(state, "hasChanged"); rounds += 20_000) addToAll(list, length * 20_000);
  letLoopRunFor(40);
  Atomics.store(state, "hasEnded", 1);
  return list.slice(0, length).every(count => count === rounds + 1) ? "ok" : "lost a write";
}
function moveStorage() {
  letLoopRunFor(2);
  for (let i = 0; i < 4 * length; i++) state.list.push(1);
  Atomics.store(state, "hasChanged", 1);
  // Preempted in here, it leaves the lock of the list looking as it did.
  while (!Atomics.load(state, "hasEnded")) state.turns = turnsOverHead(state.list, 20_000_000);
}

function storeRecursively(list, depth) {
  list[depth] = 1;
  if (depth) (storeRecursively(list, depth - 1), storeRecursively(list, depth - 1));
}
function readAndThenStore() {
  const list = (state.list = makeList());
  storeRecursively(list, 10);
  Atomics.store(state, "hasBegun", 1);
  while (!Atomics.load(state, "hasChanged")) state.turns = turnsOverList(list, 20_000_000);
  storeRecursively(list, 20);
  return "ok";
}
function onlyPreempt() {
  letLoopRunFor(20);
  Atomics.store(state, "hasChanged", 1);
}

const pairs = { "stores": [write, moveStorage], "later stores": [readAndThenStore, onlyPreempt] };
const [looper] = (pairs[name] ?? [read, change]).map(run => new Thread(run));
console.log(looper.join());
