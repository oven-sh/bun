const word = new Int32Array(new SharedArrayBuffer(1024));
const anything = JSON.parse("{}");

// The compiler knows nothing of what comes out, and takes what goes in to be shared.
function opaque<T>(value: unknown): T {
  const box = JSON.parse("{}");
  box[process.argv.length] = anything.last = value;
  return box[process.argv.length];
}

const enum Kind {
  First = 7,
  Second = 8,
}
class Leaf {
  weight = 7;
}
class Item {
  kind: Kind;
  leaf: Leaf;
  maybe: Leaf | undefined;
  flag: boolean;
  constructor(leaf: Leaf) {
    this.kind = Kind.First;
    this.leaf = leaf;
    this.maybe = leaf;
    this.flag = true;
  }
}
class Heir extends Item {
  more = leaf;
}
interface Pair {
  left: Leaf;
  right: Leaf;
  title: string;
  extra?: Leaf;
  added?: Leaf;
  rare?: Leaf;
}
function Pair(this: Pair, leaf: Leaf) {
  this.left = leaf;
  this.right = leaf;
  this.title = process.argv[2];
  if (list.length) this.extra = leaf;
}
// The compiler derives a layout for each species.
const enum Species {
  Oak = 1,
  Pine = 2,
}
interface Tree {
  readonly species: Species;
  root: Leaf;
}
interface Oak extends Tree {
  readonly species: Species.Oak;
  acorn: Leaf;
  gall: Leaf;
  bark: Leaf;
}
interface Pine extends Tree {
  readonly species: Species.Pine;
  cone: Leaf;
  needle: Leaf;
  resin: Leaf;
}
function Tree(this: { -readonly [K in keyof Tree]: Tree[K] }, species: Species) {
  this.species = species;
  this.root = leaf;
}
const makeTree = <T extends Tree>(species: T["species"]): T => new (Tree as any)(species);
function makeOak() {
  const oak = makeTree<Oak>(Species.Oak);
  oak.acorn = leaf;
  oak.gall = leaf;
  oak.bark = leaf;
  return oak;
}
function makePine() {
  const pine = makeTree<Pine>(Species.Pine);
  pine.cone = leaf;
  pine.needle = leaf;
  pine.resin = leaf;
  return pine;
}
type Both = { item: Item; pair: Pair };

const leaf = opaque<Leaf>(new Leaf());
const otherLeaf = opaque<Leaf>(new Leaf());
const list = opaque<number[]>(JSON.parse("[1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]"));
const lie = 0.5;

function addFields(pair: Pair) {
  if (list[0] === 2) pair.added = leaf;
  if (list[1] === 1) pair.rare = leaf;
}

function hasRareField(pair: Pair, other: Pair) {
  if (pair.added || other.added) return false;
  if (pair.title === other.title && pair.rare) return true;
  return false;
}

function make(name: Name): Both {
  const item = opaque<Item>(name === "maybe" ? new Heir(leaf) : new Item(leaf));
  if (name !== "rare") return { item, pair: opaque(new (Pair as any)(leaf)) };
  // A literal has its optional fields in the extension.
  const literal: Pair = { left: leaf, right: leaf, title: process.argv[2] };
  addFields(opaque(literal));
  return { item, pair: opaque(literal) };
}

type Name = keyof Item | keyof Pair;
const holderOf = ({ item, pair }: Both, name: Name) => opaque<any>(name in item ? item : pair);
const breakType = (holder: any, name: string) => (holder[name] = lie);

function expectOldOrNew(value: unknown) {
  if (value !== leaf && value !== lie && value !== Kind.First && value !== true) throw new Error(`read ${value}`);
}

// In each round one thread uses new objects until the main thread has stored a value of another type in one of them.
function race(name: Name, use: (item: Item, pair: Pair, holder: any, name: string) => unknown) {
  const box = { holder: null };
  word.fill(0);
  const user = new Thread(() => {
    try {
      for (let round = 1, end = performance.now() + 150; round < 4 || performance.now() < end; round++) {
        const made = make(name);
        const holder = (box.holder = holderOf(made, name));
        Atomics.store(word, 0, round);
        do expectOldOrNew(use(made.item, made.pair, holder, name));
        while (Atomics.load(word, 32) !== round && !Atomics.load(word, 64));
        // The first looks at the slot, and the second goes by the structure.
        if (Object.getOwnPropertyDescriptor(holder, name)!.value !== holder[name]) throw new Error("two values");
      }
    } finally {
      Atomics.store(word, 64, 1);
    }
  });
  try {
    for (let round = 1; !Atomics.load(word, 64);) {
      if (Atomics.load(word, 0) !== round) continue;
      for (let i = (round * 37) % 100; i > 0; i--) Atomics.load(word, 96);
      breakType(box.holder, name);
      Atomics.store(word, 32, round++);
    }
  } finally {
    Atomics.store(word, 64, 1);
    user.join();
  }
}

const allNames: Name[] = ["kind", "leaf", "maybe", "flag", "right", "left", "extra", "rare"];

function breakManyTypes(count: number, names = allNames) {
  for (let i = 0; i < count; i++) {
    const name = names[i % names.length];
    const holder = holderOf(make(name), name);
    breakType(holder, name);
    if (holder[name] !== lie) throw new Error("the store is lost");
  }
}

const uses: Record<string, [Name, Parameters<typeof race>[1]]> = {
  readsInteger: ["kind", item => item.kind],
  readsReference: ["leaf", item => item.leaf],
  readsReferenceOrUndefined: ["maybe", item => item.maybe],
  readsOptionalField: ["extra", (_, pair) => pair.extra],
  readsAmongOthers: ["extra", (_, pair) => pair.left && pair.right && pair.extra],
  readsInLoop: [
    "extra",
    (_, pair) => {
      for (let i = 0; i < 16; i++) if (pair.extra === undefined) return "nothing";
      return true;
    },
  ],
  readsFieldInExtension: ["rare", (_, pair) => pair.rare],
  comparesStringsFirst: ["rare", (_, pair, holder) => hasRareField(pair, holder)],
  readsInLoopOverList: [
    "kind",
    item => {
      let sum = 0;
      for (let i = 0; i < list.length; i++) sum += list[i] * item.kind;
      return (sum >= 16 * lie && sum <= 16 * Kind.First) || sum;
    },
  ],
  readsOffAnything: ["extra", (_, __, holder) => holder.extra],
  readsByKey: ["extra", (_, __, holder, name) => holder[name]],
  reflects: ["extra", (_, __, holder, name) => Reflect.get(holder, name)],
  asksWithIn: ["extra", (_, pair) => "extra" in pair],
  asksByKey: ["extra", (_, __, holder, name) => name in holder],
  asksForOwn: ["extra", (_, pair) => Object.hasOwn(pair, "extra")],
  asksForOwnInLoop: [
    "extra",
    (_, pair) => {
      for (let i = 0; i < 16; i++) if (!pair.left || !Object.hasOwn(pair, "extra")) return false;
      return true;
    },
  ],
  listsValuesInLoop: [
    "kind",
    item => {
      for (let i = 0; i < 16; i++) if (item.flag) expectOldOrNew(Object.values(item)[0]);
      return true;
    },
  ],
  spreadsInLoop: [
    "kind",
    item => {
      for (let i = 0; i < 16; i++) if (item.flag) expectOldOrNew({ ...item }.kind);
      return true;
    },
  ],
  spreads: ["left", (_, pair) => opaque<Pair>({ ...pair }).left],
  assigns: ["left", (_, pair) => opaque<Pair>(Object.assign({}, pair)).left],
  listsValues: ["left", (_, pair) => Object.values(pair)[0]],
  enumerates: [
    "left",
    (_, pair) => {
      for (const name in pair) return pair[name as keyof Pair];
    },
  ],
  stringifies: ["kind", item => JSON.parse(JSON.stringify(item)).kind],
  loadsAtomically: ["flag", item => Atomics.load(item, "flag")],
  stores: ["leaf", item => !!(item.leaf = otherLeaf)],
  storesInHeir: ["maybe", item => !!(item.maybe = otherLeaf)],
  storesInOnlyLayout: ["maybe", (_, __, heir: Heir) => !!(heir.maybe = otherLeaf)],
  storesOptionalField: ["extra", (_, pair) => !!(pair.extra = otherLeaf)],
  storesSeveral: ["kind", item => ((item.flag = true), (item.kind = Kind.Second), !!(item.maybe = otherLeaf))],
  storesInLoop: [
    "kind",
    item => {
      for (let i = 0; i < 16; i++) item.kind = Kind.Second;
      return true;
    },
  ],
  storesInLoopOverList: [
    "kind",
    item => {
      for (let i = 0; i < list.length; i++) if (list[i] > 0) item.kind = Kind.Second;
      return true;
    },
  ],
  storesOptionalFieldInLoop: [
    "extra",
    (_, pair) => {
      for (let i = 0; i < 16; i++) pair.extra = i & 1 ? leaf : otherLeaf;
      return true;
    },
  ],
  constructsAgain: ["extra", (_, pair) => (Pair.call(pair, otherLeaf), true)],
  storesByKey: ["leaf", (_, __, holder, name) => !!(holder[name] = otherLeaf)],
  storesFieldInExtension: ["rare", (_, pair) => !!(pair.rare = otherLeaf)],
  swapsInteger: ["kind", (_, __, holder) => Atomics.compareExchange(holder, "kind", Kind.First, Kind.First)],
  storesAtomically: ["flag", item => Atomics.store(item, "flag", true)],
};

const name = process.argv[2];
if (name.startsWith("breaks")) {
  const waiting = new Thread(() => {
    Atomics.store(word, 0, 1);
    while (!Atomics.load(word, 64));
  });
  while (!Atomics.load(word, 0));
  if (name === "breaksOneClassFirst") {
    breakManyTypes(1000, ["kind"]);
    console.error("the other class");
    breakManyTypes(10, ["left", "leaf"]);
  } else if (name === "breaksTypesOfFactories") {
    for (let i = 0; i < 2000; i++) {
      const tree = opaque<Tree>(i & 1 ? makeOak() : makePine());
      breakType(tree, opaque("root"));
      expectOldOrNew(tree.root);
    }
  } else breakManyTypes(name === "breaksFewTypes" ? 8 : 20_000);
  Atomics.store(word, 64, 1);
  waiting.join();
} else {
  // The first stores stop the other threads. Only this class is to be past that, so that a test has to ask about the right one.
  const field = uses[name][0];
  race(field, () => (breakManyTypes(100, [field]), true));
  race(...uses[name]);
}
console.log(name);
