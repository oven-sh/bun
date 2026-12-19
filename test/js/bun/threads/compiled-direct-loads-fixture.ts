// Reads that compiled code turns into a plain load where no other thread is about. Prints its argument if that case has passed.
import * as namespace from "./compiled-direct-loads-exports-fixture.ts";
import { count, finish, list, step } from "./compiled-direct-loads-exports-fixture.ts";

const word = new Int32Array(new SharedArrayBuffer(1024));
const [hasStarted, isOver, turn] = [0, 32, 64];

function check(holds: boolean, what: string) {
  if (!holds) throw new Error(what);
}

function race(read: () => void, write: (round: number) => void) {
  const reader = new Thread(() => {
    try {
      Atomics.store(word, hasStarted, 1);
      while (!Atomics.load(word, isOver)) read();
    } finally {
      Atomics.store(word, isOver, 1);
    }
  });
  while (!Atomics.load(word, hasStarted));
  for (let round = 0, end = performance.now() + 200; round < 200 || performance.now() < end; round++) write(round);
  Atomics.store(word, isOver, 1);
  reader.join();
}

class Leaf {
  weight = 7;
}
const leaf = new Leaf();
class Item {
  first: unknown = leaf;
  second: Leaf = leaf;
  third: unknown = leaf;
}
const [second, parsed] = JSON.parse(`["second", {"first": 1, "second": 1, "third": 1}]`);

function changesUnderForIn(change: (object: any) => void, mayBeMissing = false) {
  const box: { object: any } = { object: new Item() };
  const read = () => {
    const { object } = box;
    let numberOfKeys = 0;
    for (const key in object) {
      const value = object[key];
      const isChanged = key === "second" && (value === 0.5 || (mayBeMissing && value === undefined));
      check(value === leaf || value === 1 || isChanged, "a value that it never had");
      numberOfKeys++;
    }
    check(numberOfKeys === 3 || (mayBeMissing && numberOfKeys === 2), "keys are missing");
  };
  race(read, round => {
    const object = (box.object = round & 1 ? new Item() : structuredClone(parsed));
    for (let i = (round >> 1) % 200; i > 0; i--) Atomics.load(word, turn);
    change(object);
  });
}

function waitForFlag(exports: typeof namespace) {
  while (!exports.isDone);
}
function readsUnderBothNames(exports: typeof namespace) {
  for (let i = 0; i < 100; i++) {
    const [first, second, third] = [exports.count, count, exports.count];
    check(first <= second && second <= third, "went back");
  }
}
function pushThrough(exports: typeof namespace) {
  for (let i = 0; i < 50_000; i++) exports.list.push(i);
}

function store(object: any, name: string, value: unknown) {
  object[name] = value;
}
function defineOn(global: any) {
  Object.defineProperty(global, "__defined", { value: [], writable: true });
  global.__stored = [];
}
class Holder {}

function onFourThreads(run: () => void) {
  const start = () => {
    for (Atomics.add(word, hasStarted, 1); Atomics.load(word, hasStarted) < 4;);
    run();
  };
  for (const thread of [0, 1, 2, 3].map(() => new Thread(start))) thread.join();
}

const name = process.argv[2];
switch (name) {
  case "for-in beside a deletion":
    changesUnderForIn(object => (delete object[second], (object[second] = 0.5)), true);
    break;
  case "for-in beside a new getter":
    changesUnderForIn(object => Object.defineProperty(object, second, { get: () => 0.5 }));
    break;
  case "for-in beside new attributes":
    changesUnderForIn(object => Object.defineProperty(object, second, { value: 0.5, writable: false }));
    break;
  case "for-in beside a value of another type":
    changesUnderForIn(object => (object[second] = 0.5));
    break;
  case "for-in over what all threads only read": {
    const records = Array.from({ length: 2000 }, (_, i) => (i & 1 ? { a: "x", b: "yy" } : { c: "zz", d: "w" }));
    onFourThreads(() => {
      let length = 0;
      for (const record of records) for (const key in record) length += (record as any)[key].length;
      check(length === 6000, "other values");
    });
    break;
  }
  case "a loop sees an export change": {
    const thread = new Thread(() => (Atomics.store(word, hasStarted, 1), waitForFlag(namespace)));
    while (!Atomics.load(word, hasStarted));
    for (let i = 0; i < 1e6; i++) Atomics.load(word, turn);
    finish();
    thread.join();
    break;
  }
  case "an export is read under two names":
    race(() => readsUnderBothNames(namespace), step);
    break;
  case "a list is reached through a namespace":
    onFourThreads(() => pushThrough(namespace));
    check(list.length === 200_000, "pushes are lost");
    break;
  case "lists are stored by helpers": {
    const holder: any = new Holder();
    store(holder, "own", []);
    store(Holder.prototype, "inherited", []);
    defineOn(globalThis);
    const lists = (): number[][] => [
      holder.own,
      holder.inherited,
      (globalThis as any).__defined,
      (globalThis as any).__stored,
    ];
    onFourThreads(() => {
      for (let i = 0; i < 50_000; i++) for (const each of lists()) each.push(i);
    });
    for (const each of lists()) check(each.length === 200_000, "pushes are lost");
    break;
  }
  case "a view is detached between two reads": {
    const box = { view: new Int32Array(4096).fill(1) };
    const read = () => {
      const { view } = box;
      const first = view[0];
      const isDetached = first === 1 ? Atomics.load(word, turn) >= 0 && (view.buffer as ArrayBuffer).detached : false;
      check(view[4095] !== (isDetached ? 1 : 2) && view[1] !== 2, "read the old memory");
    };
    race(read, () => {
      new Int32Array((box.view.buffer as ArrayBuffer).transfer()).fill(2);
      box.view = new Int32Array(4096).fill(1);
    });
    break;
  }
  default:
    throw new Error("no such case");
}
console.log(name);
