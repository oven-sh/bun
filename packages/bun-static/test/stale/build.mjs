// The first nodes of these queues are made by the build. Each leads to all later ones, even once it has died.
import { readFileSync } from "node:fs";

const item = id => ({ id, name: "n" + id });
class Node {
  next = null;
  constructor(value) {
    this.value = value;
  }
}
class Queue {
  head = new Node(item(0));
  tail = this.head;
  push(id) {
    this.tail = this.tail.next = new Node(item(id));
  }
  step(id) {
    this.push(id);
    return (this.head = this.head.next).value;
  }
}
const [single, filled] = [new Queue(), new Queue()];
for (let id = 0; id < 5000; id++) filled.push(id);
// The low halves of these numbers are addresses all over the image.
const words = new Uint32Array(4096).map((_, n) => (n & 1 ? 0x40000000 : 0x30000000 + 512 * n));
const numbers = ["", ...new Float64Array(words.buffer)];
const several = Array.from({ length: 20 }, () => new Queue());
const map = new Map([[0, new Node(item(0))]]);
const table = { key0: new Node(item(0)) };
let empty = {};
let pair = [item(0), null];
let parent = { value: item(0), children: [] };
let ring = { value: item(0), handle: null, following: null };
let state = { last: new Node(item(0)), count: 0 };
// The first nodes of these are also in places that never get another object.
const [inVariable, inList, inSet, inRecord] = [new Queue(), new Queue(), new Queue(), new Queue()];
let [start, starts, members, record] = [inVariable.head, [inList.head], new Set([inSet.head]), { of: [inRecord.head] }];
class Secret {
  #next = null;
  grow() {
    return (this.#next = new Secret()).#next ?? this.#next;
  }
}
let secret = new Secret();
let firstSecret = secret;

const STEPS = {
  variable: id => (id ? ((start = null), inVariable.step(id)) : start.value),
  list: id => (id ? ((starts = []), inList.step(id)) : starts[0].value),
  set: id => (members.has(inSet.head) && (members = new Set()), inSet.step(id)),
  record: id => (id ? ((record = null), inRecord.step(id)) : record.of[0].value),
  secret(id) {
    [secret, firstSecret] = [(firstSecret ?? secret).grow(), null];
    return (secret.value = item(id)) && secret.value;
  },
  single: id => single.step(id),
  filled: id => filled.step(numbers[id & 2047] ? id : 0),
  // One after the other.
  several: id => several[Math.floor(id / 150_000) % 20].step(id),
  // These two outgrow their storage, which still has the node.
  map(id) {
    if (id < 40) map.set(id + 1, new Node(item(id)));
    const last = map.get(0);
    map.set(0, (last.next = new Node(item(id))));
    return last.value;
  },
  table(id) {
    if (id < 40) table["key" + (id + 1)] = new Node(item(id));
    const key = "key" + (id & 1);
    const last = table[key];
    table[key] = last.next = new Node(item(id));
    return last.value;
  },
  empty(id) {
    empty.rest = { value: item(id) };
    return (empty = empty.rest).value;
  },
  pair(id) {
    pair[1] = [item(id), null];
    return (pair = pair[1])[0];
  },
  parent(id) {
    parent.children.push({ value: item(id), children: [] });
    return (parent = parent.children[0]).value;
  },
  ring(id) {
    ring.handle = { ring };
    ring.following = { value: item(id), handle: null, following: null };
    return (ring = ring.handle.ring.following).value;
  },
  state(id) {
    state = { last: (state.last.next = new Node(item(id))), count: state.count + 1 };
    return state.last.value;
  },
};

// These are still in use, but no longer by the image. No such object is made later, so the collector does not trace the references to them.
const make = name => ({ name, note: null, inner: { notes: [null], tag: name } });
let [local, field, element, entry, captured, suspended, thrown] = [..."abcdefg"].map(make);
const holders = [];
function* suspend(o) {
  yield;
  yield o;
}
function main(name, count) {
  for (const o of [local, field, element, entry, captured, suspended, thrown]) {
    o.note = item(count);
    o.inner.notes[0] = item(count + 1);
  }
  const first = local;
  const steps = suspend(suspended);
  steps.next();
  const get = (
    o => () =>
      o
  )(captured);
  holders.push({ field, list: Array(5000).fill(element), map: new Map([[count, entry]]), get, steps });
  local = field = element = entry = captured = suspended = null;
  let total = 0;
  try {
    try {
      throw thrown;
    } finally {
      thrown = null;
      for (let id = 0; id < count; id++) total += STEPS[name](id).name.length;
    }
  } catch (last) {
    const [h] = holders;
    const kept = [first, h.field, h.list[4999], h.map.get(count), h.get(), h.steps.next().value, last];
    console.log(total, kept.map(o => o.name + o.note.name + o.inner.tag + o.inner.notes[0].name).join());
  }
  console.log(parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10);
}
// None of these is a sign of native code or of a weak reference.
if (process.argv[4]) console.log("g.node", [".json", ".node"].join(), "$WeakRef");
main(process.argv[2], Number(process.argv[3]));
