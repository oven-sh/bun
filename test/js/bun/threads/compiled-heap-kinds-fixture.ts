// For builds with --hardened-malloc=on. test/aot/cells-lie-apart-by-kind.test.ts has the same without threads.
import { dedicatedByteRange } from "bun:internal-for-testing";
import { isMainThread, parentPort, Worker } from "node:worker_threads";

const makers: Record<string, (i: number) => unknown> = {
  arrays: i => [i + 0.5, i + 1.5, i + 2.5],
  bigInts: i => BigInt(i) * 12345678901234567890n + 1n,
  objects: i => ({ a: i, b: i }),
  dates: i => new Date(i),
  strings: i => "text " + i + "!",
  largeBigInts: i => 1n << BigInt(200_000 + (i % 64)),
};
const kinds = Object.keys(makers);

// The classes of each pair have cells of the same size.
const makersOfClasses: typeof makers = {
  SHA256: () => new Bun.SHA256(),
  SHA512: () => new Bun.SHA512(),
  Int8Array: () => new Int8Array(1),
  Uint8Array: () => new Uint8Array(1),
};
Object.assign(makers, makersOfClasses);

/** Makes and frees cells of that kind. Returns the stretches of 16 KB in which they began. */
function placesOf(kind: string) {
  const isLarge = kind.startsWith("large");
  const cells = Array.from({ length: isLarge ? 200 : 40_000 }, (_, i) => makers[kind](i));
  const counts = new Map<number, number>();
  for (const cell of cells) {
    const place = Math.floor(dedicatedByteRange.addressOf(cell, "cell") / 16384);
    counts.set(place, (counts.get(place) ?? 0) + 1);
  }
  cells.fill(null);
  Bun.gc(true);
  Bun.gc(true);
  // The first few cells of some kinds lie in no block.
  return new Set([...counts.keys()].filter(place => isLarge || counts.get(place)! > 16));
}

function kindsThatAreNotReused() {
  return kinds.filter(kind => new Thread(placesOf, kind).join().isDisjointFrom(placesOf(kind)));
}

function kindsThatMix() {
  const kindAt = new Map<number, string>();
  const mixed = new Set<string>();
  for (let round = 0; round < kinds.length; round++) {
    const ofRound = [0, 1, 2, 2].map(index => kinds[(round + index) % kinds.length]);
    const threads = ofRound.map(kind => new Thread(placesOf, kind));
    ofRound.forEach((kind, index) => {
      for (const place of threads[index].join()) {
        const first = kindAt.getOrInsert(place, kind);
        if (first !== kind) mixed.add(`${kind} where ${first} were`);
      }
    });
  }
  return [...mixed];
}

function classesThatMix() {
  const classAt = new Map<number, string>();
  const mixed = new Set<string>();
  for (const name of Object.keys(makersOfClasses)) {
    for (const place of new Thread(placesOf, name).join().union(placesOf(name))) {
      const first = classAt.getOrInsert(place, name);
      if (first !== name) mixed.add(`${name} where ${first} were`);
    }
  }
  if (Math.abs(placesOf("SHA256").size - placesOf("SHA512").size) > 8) throw new Error("The hashers differ in size");
  return [...mixed];
}

// Both are Threads, since the cells of Bun's classes are smaller on the main thread. The first is alive, so the second has another heap.
function classesThatAreNotReused() {
  const isNotReused = (name: string) => {
    const first = placesOf(name);
    return first.intersection(new Thread(placesOf, name).join()).size <= first.size / 2;
  };
  return Object.keys(makersOfClasses).filter(name => new Thread(isNotReused, name).join());
}

function countTablesOfStripedMap() {
  new Thread(() => {}).join();
  const map = new Map<unknown, number>([[-1n, 0]]);
  // With contendedWritesToStripeMap=1, any deletion that reaches the runtime stripes it.
  map.delete(-1n);
  for (let i = 0; i < 20_000; i++) map.set(i, i + 0.5);
  const { count, elsewhere, othersHere } = dedicatedByteRange.cellsAmongOtherKinds()!.compactTables;
  return [count > 400, elsewhere, othersHere, new Thread(() => map.size).join()];
}

async function reuseInWorkers() {
  const results: unknown[] = [];
  for (let i = 0; i < 3; i++) {
    const worker = new Worker(new URL("./compiled-heap-kinds-fixture.ts", import.meta.url));
    worker.on("message", kinds => results.push(kinds));
    results.push(await new Promise((resolve, reject) => worker.on("exit", resolve).on("error", reject)));
  }
  return results;
}

const cases = {
  kindsThatAreNotReused,
  kindsThatMix,
  classesThatMix,
  classesThatAreNotReused,
  countTablesOfStripedMap,
  reuseInWorkers,
};
if (isMainThread) console.log(JSON.stringify(await cases[process.argv[2] as keyof typeof cases]()));
else parentPort!.postMessage(kindsThatAreNotReused());
