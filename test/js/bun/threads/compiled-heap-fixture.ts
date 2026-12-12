import { edenGC, fullGC, releaseWeakRefs } from "bun:jsc";

const numberOfThreads = 4;
// Not a constant, so that no recursion is folded or unrolled.
const depth = 57 + process.argv.length;

function onThreads(body: (index: number) => number) {
  return Array.from({ length: numberOfThreads }, (_, index) => new Thread(body, index)).map(thread => thread.join());
}

function outcomeOf(thread: Thread<unknown>): unknown {
  try {
    return thread.join();
  } catch (error) {
    return error;
  }
}

function nameOf(error: unknown) {
  return error instanceof Error ? error.name : error;
}

class Steps {
  #step = new Int32Array(new SharedArrayBuffer(4));
  goTo(step: number) {
    Atomics.store(this.#step, 0, step);
    Atomics.notify(this.#step, 0);
  }
  waitFor(step: number) {
    while (Atomics.load(this.#step, 0) < step) Atomics.wait(this.#step, 0, step - 1);
  }
}

class Tree {
  constructor(
    public left: Tree | null,
    public right: Tree | null,
  ) {}
}

function makeTree(height: number): Tree {
  return height === 0 ? new Tree(null, null) : new Tree(makeTree(height - 1), makeTree(height - 1));
}

function makeRing() {
  const ring = new Tree(null, null);
  ring.left = ring.right = ring;
  return ring;
}

function sizeOf(tree: Tree): number {
  const left = tree.left;
  return left === null ? 1 : (1 + sizeOf(left) + sizeOf(tree.right!)) | 0;
}

class Leaf {
  size(): number {
    return 1;
  }
  get weight(): number {
    return 1;
  }
}

class Fork extends Leaf {
  isCut = depth < 0;
  constructor(public child: Leaf) {
    super();
  }
  override size(): number {
    return this.isCut ? 0 : (this.child.size() + this.child.size()) | 0;
  }
  override get weight(): number {
    return (this.child.weight + this.child.weight) | 0;
  }
}

function fibonacci(n: number): number {
  return n < 2 ? n : (fibonacci((n - 1) | 0) + fibonacci((n - 2) | 0)) | 0;
}

function ping(tree: Tree): number {
  const left = tree.left;
  return left === null ? sizeOf(tree) + 1 : pong(left);
}

function pong(tree: Tree): number {
  const right = tree.right;
  return right === null ? sizeOf(tree) + 2 : ping(right);
}

// The function neither loops nor allocates, and takes years.
function makeRecursion(name: string): () => number {
  let tree = new Tree(null, null);
  let fork = new Leaf();
  let closure = () => 1;
  for (let i = 0; i < depth; i++) {
    const inner = closure;
    closure = () => (inner() + inner()) | 0;
    tree = new Tree(tree, tree);
    fork = new Fork(fork);
  }
  switch (name) {
    case "numbers":
      return () => fibonacci((depth * 2) | 0);
    case "fields":
      return () => sizeOf(tree);
    case "methods":
      return () => fork.size();
    case "getters":
      return () => fork.weight;
    case "closures":
      return closure;
    default:
      return () => ping(makeRing());
  }
}

function collectsGarbage() {
  const references = Array.from({ length: 100 }, () => new WeakRef({}));
  releaseWeakRefs();
  fullGC();
  return references.some(reference => !reference.deref());
}

function stopRecursion(name: string) {
  const recurse = makeRecursion(name);
  const views = Array.from({ length: 3 }, () => new Uint8Array(new ArrayBuffer(8)));
  const steps = new Steps();
  new Thread(() => {
    steps.goTo(1);
    return [recurse(), views.map(view => view.length)];
  });
  steps.waitFor(1);
  // Both have to stop the thread.
  return views.map(view => view.buffer.transfer() && collectsGarbage());
}

function overflowStack() {
  const fork = new Fork(new Leaf());
  fork.child = fork;
  const recursions = [() => fibonacci(depth << 24), () => sizeOf(makeRing()), () => fork.size(), () => fork.weight];
  return recursions.map(recurse => nameOf(outcomeOf(new Thread(recurse))));
}

class Box {
  text: string;
  constructor(public value: number) {
    this.text = "box " + value;
  }
}

function countDamaged(box: Box, value: number) {
  return box.value === value && box.text === "box " + value ? 0 : 1;
}

let variable0: Box, variable1: Box, variable2: Box, variable3: Box;

const boxesByKey = new WeakMap<object, { next: object; box: Box }>();

// The threads take turns, so the others are running.
function collectNowAndThen(index: number, round: number, period: number) {
  const turn = round / period;
  if (turn % numberOfThreads !== index) return;
  if (turn % 3 === 0) fullGC();
  else edenGC();
}

function fillWeakMap() {
  return onThreads(index => {
    const kept: object[] = [];
    for (let i = 0; i < 20_000; i++) {
      const key = {};
      const next = {};
      boxesByKey.set(key, { next, box: new Box(-1) });
      boxesByKey.set(next, { next: key, box: new Box(i) });
      if (i % 20 === 0) kept.push(key);
      collectNowAndThen(index, i, 2000);
    }
    return kept.reduce((sum, key, i) => sum + countDamaged(boxesByKey.get(boxesByKey.get(key)!.next)!.box, 20 * i), 0);
  });
}

// Each round's structures die, and those of later rounds take their places. A cache that kept one would give an old answer.
function readThroughDeadStructures() {
  return onThreads(index => {
    let damaged = 0;
    for (let round = 0; round < 1500; round++) {
      collectNowAndThen(index, round, 100);
      const name = `name${index}_${round}`;
      const heir = Object.create({ [name]: 0, box: new Box(round) });
      const record: Record<string, Box | Tree> = { tree: makeTree(7) };
      record[name] = new Box(round);
      for (let i = 0; i < 4; i++) {
        damaged += countDamaged(heir.box, round) + countDamaged(Object.assign({}, record)[name] as Box, round);
        if (Object.keys(record).join() !== `tree,${name}`) damaged++;
      }
    }
    return damaged;
  });
}

// Each box has one owner at a time, and moves between owners that the collector may or may not have visited yet.
function moveCellsBetweenOwners() {
  type Owner = (box: Box) => Box;
  const inProperty = (object: any, key: string | number) => (box: Box) => [object[key], (object[key] = box)][0];
  const kinds: ((i: number) => Owner)[] = [
    () => inProperty(new Tree(null, null), "left"),
    i => inProperty(Object.fromEntries(Array.from({ length: 12 }, (_, key) => ["k" + key, `${i}`])), "k11"),
    i => inProperty(Array(i % 100 ? 3 : 3000).fill(new Leaf()), 2),
    () => inProperty([], 1e6),
    () => inProperty(new Error(), "cause"),
    i => {
      const map = new Map<string, Box>();
      return box => [map.get("key " + i)!, map.set("key " + i, box)][0] as Box;
    },
    () => {
      let captured: Box;
      return box => [captured, (captured = box)][0];
    },
  ];
  return onThreads(index => {
    const owners = Array.from({ length: 2000 }, (_, i) => kinds[i % kinds.length](i));
    owners.forEach((swap, i) => swap(new Box(i)));
    let damaged = 0;
    for (let round = 0; round < 24; round++) {
      let box = new Box(owners.length + round);
      for (let i = owners.length; i--;) damaged += countDamaged((box = owners[i](box)), i + round);
      if (round % (2 * numberOfThreads) === 2 * index) (index & 1 ? edenGC : fullGC)();
    }
    return damaged;
  });
}

// Nothing asks for a collection, so the threads conduct them and visit their own roots.
function passTreesAround() {
  const mailboxes = Array.from({ length: numberOfThreads }, () => ({ tree: makeTree(8) }));
  return onThreads(index => {
    // The first has more to mark than fits in a pause.
    const height = index === 0 ? 16 : 4;
    const held = makeTree(height);
    let damaged = 0;
    for (let round = 0; round < 1500; round++) {
      const received = mailboxes[index].tree;
      mailboxes[(index + 1) % numberOfThreads].tree = makeTree(8);
      if (sizeOf(received) !== 511) damaged++;
    }
    return damaged + sizeOf(held) - (2 ** (height + 1) - 1);
  });
}

function storeYoungCells() {
  const holders = Array.from({ length: numberOfThreads }, () => {
    let captured = new Box(0);
    return { box: new Box(0), set: (box: Box) => void (captured = box), get: () => captured };
  });
  // What is stored in a long array is logged. A short one is remembered.
  const long = Array.from({ length: 2048 }, () => new Box(0));
  const short = long.slice(0, numberOfThreads);
  fullGC();
  return onThreads(index => {
    const holder = holders[index];
    let damaged = 0;
    for (let round = 1; round <= 12; round++) {
      holder.box = new Box(round);
      holder.set(new Box(round));
      short[index] = new Box(round);
      if (index === 0) variable0 = new Box(round);
      if (index === 1) variable1 = new Box(round);
      if (index === 2) variable2 = new Box(round);
      if (index === 3) variable3 = new Box(round);
      for (let i = index; i < long.length; i += numberOfThreads) long[i] = new Box(round);

      edenGC();
      for (const box of Array.from({ length: 2000 }, () => new Box(-1))) damaged += countDamaged(box, -1);

      const variable = [variable0, variable1, variable2, variable3][index];
      for (const box of [holder.box, holder.get(), short[index], variable]) damaged += countDamaged(box, round);
      for (let i = index; i < long.length; i += numberOfThreads) damaged += countDamaged(long[i], round);
    }
    return damaged;
  });
}

function holdCellsInFrames() {
  const mailbox = { tree: makeTree(8) };
  return onThreads(index => {
    let damaged = 0;
    for (let round = 0; round < 100; round++) {
      const { left, right } = mailbox.tree;
      mailbox.tree = makeTree(8);
      if (round % 25 === index) (round < 50 ? edenGC : fullGC)();
      for (let i = 0; i < 5; i++) if (sizeOf(new Tree(left, right)) !== 511) damaged++;
    }
    return damaged;
  });
}

class Link {
  a = depth + 0.5;
  b = depth + 1.5;
  c = depth + 2.5;
  d = depth + 2.5;
  e = depth + 1.5;
  f = depth + 0.5;
  constructor(public next: Link | null) {}
}

const linksInMostOfCage = Number(process.argv[3]);

// The last argument of `new Link()` stays in a register or slot of the frame that catches the error, and keeps its chain alive.
// So a chain's links lie together: a block with one live link is no room for another thread.
const chainOf = (i: number) => (i >> 8) % 1000;

function fillAndLetGo(count: number) {
  // Many short chains, of which no register or frame holds more than a few.
  const chains = new Array<Link | null>(1000).fill(null);
  try {
    for (let i = 0; i < count; i++) chains[chainOf(i)] = new Link(chains[chainOf(i)]);
    let found = 0;
    for (const chain of chains) {
      for (let link = chain; link; link = link.next) if (link.a + link.b + link.c === link.d + link.e + link.f) found++;
    }
    return found;
  } finally {
    for (let i = 0; i < 1000; i++) chains[i] = null;
  }
}

function fillOnThreads(count: number) {
  const steps = new Steps();
  const body = () => {
    steps.waitFor(1);
    try {
      return fillAndLetGo(count);
    } catch (error) {
      return error;
    }
  };
  const threads = Array.from({ length: numberOfThreads }, () => new Thread(body));
  const outcomes: unknown[] = threads.slice();
  steps.goTo(1);
  for (let i = 0; i < numberOfThreads; i++) outcomes[i] = outcomeOf(threads[i]);
  return outcomes;
}

function fillCageTogether() {
  // Any thread that allocates while the cage is full may get the error, so this one has done all that before.
  fillOnThreads(1);
  return [...fillOnThreads(Infinity).map(nameOf), fillAndLetGo(linksInMostOfCage)];
}

function fillCageInTurns() {
  const steps = new Steps();
  // With hardened malloc, a cage that has been full has room only for the kinds of cells that were made before.
  const counts = [0, fillAndLetGo(1), 0];
  const thread = new Thread(() => {
    counts[0] = fillAndLetGo(linksInMostOfCage);
    steps.goTo(1);
    steps.waitFor(2);
    counts[2] = fillAndLetGo(linksInMostOfCage);
  });
  steps.waitFor(1);
  counts[1] = fillAndLetGo(linksInMostOfCage);
  steps.goTo(2);
  thread.join();
  return counts;
}

function startAsManyThreadsAsFit() {
  const steps = new Steps();
  const threads: Thread<number>[] = [];
  try {
    for (;;) threads.push(new Thread(() => (steps.waitFor(1), sizeOf(makeTree(2)))));
  } catch (error) {
    steps.goTo(1);
    return [nameOf(error), ...new Set(threads.map(outcomeOf)), collectsGarbage()];
  }
}

function startThreadsInFullCage() {
  const chains = new Array<Link | null>(1000).fill(null);
  const steps = new Steps();
  const body = () => steps.waitFor(1);
  try {
    for (let i = 0; ; i++) chains[chainOf(i)] = new Link(chains[chainOf(i)]);
  } catch {}
  try {
    for (;;) new Thread(body);
  } catch (error) {
    const wasFull = chains.every(chain => chain);
    chains.fill(null);
    const outcome = [wasFull, nameOf(error), 0];
    try {
      outcome[2] = new Thread(fillAndLetGo, linksInMostOfCage).join();
    } catch (error) {
      outcome[2] = nameOf(error);
    }
    return outcome;
  }
}

/** Object.keys() allocates under a lock, and exec() with collections deferred. */
function fillCageAgainAndAgain(kinds: string[]) {
  const source = Object.fromEntries(Array.from({ length: 24 }, (_, i) => ["name" + i, i]));
  const makers: Record<string, (i: number) => unknown> = {
    records: i => ({ a: i, b: i }),
    keys: () => Object.keys(source),
    matches: () => /a(b)c/.exec("abc"),
  };
  return kinds.map(kind => {
    const make = makers[kind];
    const kept: unknown[] = [];
    try {
      for (let i = 0; ; i++) kept.push(make(i));
    } catch (error) {
      const count = kept.length;
      kept.length = 0;
      return count > 100_000 ? nameOf(error) : count;
    }
  });
}

function collectTwiceAfterFirstCycle(survives: boolean) {
  const lock = new Lock();
  const changed = new Condition();
  const lists: unknown[][] = [];
  let isDone = false;
  fullGC();
  console.error("threads start");
  const threads = Array.from({ length: numberOfThreads }, () => {
    return new Thread(() => {
      let list: unknown[] = [];
      try {
        list = Array.from({ length: 64 }, () => new Array(1000).fill(depth));
      } finally {
        lock.hold(() => {
          lists.push(survives ? list : list.fill(null));
          changed.notifyAll();
          while (!isDone) changed.wait(lock);
        });
      }
    });
  });
  lock.hold(() => {
    while (lists.length < numberOfThreads) changed.wait(lock);
    edenGC();
    console.error("second collection");
    edenGC();
    isDone = true;
    changed.notifyAll();
  });
  for (const thread of threads) thread.join();
  return lists.map(list => list.length);
}

function promoteBetweenFullCollections(survives: boolean) {
  onThreads(() => 0);
  const kept: unknown[][] = [];
  fullGC();
  for (let round = 0; round < 2; round++) {
    kept.push(Array.from({ length: 48 }, () => new Array(1000).fill(depth)));
    edenGC();
    // So the last eden collection has marked next to nothing.
    edenGC();
    if (!survives) kept[round].fill(null);
    if (round) console.error("last round");
    fullGC();
  }
  return kept.map(list => list.filter(Boolean).length);
}

function run() {
  switch (process.argv[2]) {
    case "stop":
      return stopRecursion(process.argv[3]);
    case "overflow":
      return overflowStack();
    case "young cells in old ones":
      return storeYoungCells();
    case "cells of other threads in frames":
      return holdCellsInFrames();
    case "trees that are passed around":
      return passTreesAround();
    case "cells that change owners":
      return moveCellsBetweenOwners();
    case "values in a large WeakMap":
      return fillWeakMap();
    case "cells behind cached properties":
      return readThroughDeadStructures();
    case "garbage":
      return onThreads(() => {
        let damaged = 0;
        for (let i = 0; i < 1000; i++) damaged += sizeOf(makeTree(12)) - 8191;
        return damaged;
      });
    case "first cycle survives":
      return collectTwiceAfterFirstCycle(true);
    case "first cycle dies":
      return collectTwiceAfterFirstCycle(false);
    case "promoted cells survive":
      return promoteBetweenFullCollections(true);
    case "promoted cells die":
      return promoteBetweenFullCollections(false);
    case "all fill the cage":
      return fillCageTogether();
    case "fills in a row":
      return fillCageAgainAndAgain(process.argv.slice(4));
    case "garbage of a blocked thread":
      return fillCageInTurns();
    case "threads in a full cage":
      return startThreadsInFullCage();
    case "as many threads as fit":
      return startAsManyThreadsAsFit();
  }
}

console.log(JSON.stringify(run()));
process.exit(0);
