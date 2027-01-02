// Takes a case. Nearly all that it makes is garbage, or has been dropped before the next step.
function side() {
  const kept = [];
  const text = (megabytes, n = 0) => {
    const made = String.fromCharCode(97 + (n % 26)).repeat(megabytes << 20);
    return (made.indexOf("#"), made);
  };
  return {
    text,
    read: text => text.indexOf("#") + text.charCodeAt(text.length >> 1),
    measure: text => text.length,
    fill(count, megabytes) {
      for (let n = 0; n < count; n++) kept.push(text(megabytes, n));
      return kept.length;
    },
    list: n => new Array(6000).fill(n + 0.5),
    bytes: () => new Uint8Array(2e6),
    huge: () => new Uint8Array(2e9),
    json: n => JSON.stringify([String(n).padEnd(60_000)]),
    work: () => JSON.stringify(Array.from({ length: 5000 }, (_, n) => ({ n, key: "k" + n }))).length,
    sum(count) {
      let sum = "";
      for (const piece = text(1); count--;) sum += piece;
      return sum;
    },
    keepChain(count) {
      let chain = null;
      while (count--) chain = { count, chain };
      kept.chain = chain;
    },
    keepWide(kind, count) {
      const wide = (kept.wide = kind === "map" ? new Map() : kind === "weak" ? new WeakMap() : []);
      for (let n = 0; n < count; n++) {
        if (kind === "list") wide.push({ n });
        else wide.set(kind === "map" ? n : (kept.chain = { chain: kept.chain }), { n });
      }
    },
    keepCells: function () {
      for (let n = 0; n < 500; n++) kept[0] = { n, chain: kept[0] };
    },
    catchAndDrop(size) {
      try {
        for (;;) kept.push(new Uint8Array(size));
      } catch (error) {
        kept.length = 0;
        return error.name;
      }
    },
    catchAndKeep(size) {
      try {
        for (;;) kept.push(new Uint8Array(size));
      } catch (error) {
        return error.name;
      }
    },
    workAfterErrors() {
      let sum = 0;
      for (let round = 0; round < 3; round++) {
        this.catchAndDrop(2e6);
        // Without lists, whose storage may be refused.
        for (let n = 0; n < 100_000; n++) sum += JSON.parse(JSON.stringify({ s: String(n).padEnd(100) })).s.length;
      }
      return sum;
    },
    pair: n => n + text(10, n) + text(10, n + 1),
    keep: text => kept.push(text),
    at: n => kept[n],
    isUniform: () => !/[^a]/.test(kept[0]),
    drop: () => (kept.length = 0),
  };
}
// The comment leaves the text to the engine.
const [program, engine] = [side(), require("node:vm").runInThisContext("/* bun:jsc */ (" + side + ")()")];

// Only the sum is exact.
function cpuTime() {
  const { user, system } = process.cpuUsage();
  return user + system;
}

function timeOf(count, step, noteTimeOfStep) {
  const start = cpuTime();
  let now = start;
  for (let n = 0; n < count; n++) {
    const before = now;
    step(n);
    now = cpuTime();
    noteTimeOfStep?.(now - before);
  }
  return now - start;
}

function overfill(kind, rounds = 2) {
  const results = [];
  for (let round = 0; round < rounds; round++) {
    try {
      for (let n = 0; ; n++) engine.keep(engine[kind](n));
    } catch (error) {
      engine.drop();
      results.push(error.name, program.work() === engine.work());
    }
  }
  return results;
}

// Fills the heap, and then drops a few texts.
function fillHeap(bytes, dropped = 0) {
  const texts = [];
  program.keep(texts);
  try {
    for (;;) texts.push(bytes.latin1Slice());
  } catch {}
  texts.length -= dropped;
}

const status = key => +RegExp(key + ":\\s*(\\d+)").exec(require("node:fs").readFileSync("/proc/self/status"))[1];

const cases = {
  engineAfterProgram: () => [program.fill(600, 1), program.drop(), engine.fill(600, 1)],
  programAfterEngine: () => [engine.fill(600, 1), engine.drop(), program.fill(1, 600)],
  // With so much room, malloc reserves arenas.
  arenas: () => [engine.fill(2000, 1), engine.drop(), program.fill(3, 600)],
  sharedCells() {
    for (let n = 0; n < 30; n++) engine.keep(program.text(20, n));
    return [engine.drop(), program.fill(1, 600)];
  },
  garbage() {
    let sum = program.fill(300, 1) + engine.fill(400, 1);
    for (let n = 0; n < 200; n++) sum += engine.read(program.text(8, n).slice(1));
    return [sum, program.drop(), engine.drop()];
  },
  // The tables for these grow where the heap has no pages left, while the new view has no root.
  views() {
    const back = new Array(20_000).fill(null);
    for (let n = 0; n < back.length; n++) {
      const array = new Uint32Array(4);
      array[0] = n;
      if (engine.keep(array) % 2000 === 0) (Bun.gc(true), Bun.gc(true));
    }
    const bytes = Buffer.alloc(2e6, "-");
    try {
      for (;;) program.keep(bytes.latin1Slice());
    } catch {}
    for (let n = 0; n < 16; n++) program.keep(bytes.latin1Slice(0, 100_000));
    for (let n = 0; n < back.length; n++) back[n] = engine.at(n);
    return [program.drop(), back.findIndex((array, n) => array[0] !== n)];
  },
  sameText() {
    const peak = () => process.resourceUsage().maxRSS;
    engine.fill(1, 40);
    const before = peak();
    for (let n = 0; n < 3; n++) program.keep(engine.at(0));
    return [peak() - before < 60_000];
  },
  // The time of them all says little. They need hundreds or thousands of young collections, depending on the room that is left.
  youngTexts(dropped) {
    for (let n = 0; n < 5000; n++) program.keep(Array.from({ length: 1000 }, (_, n) => ({ n, program })));
    const bytes = Buffer.alloc(2e6, "-");
    fillHeap(bytes, dropped);
    const full = timeOf(3, () => Bun.gc(true)) / 3;
    let count = 0;
    // In a function of its own, or the stack would still have each text while the next is made.
    const step = () => void engine.read(bytes.latin1Slice(0, 100_000));
    timeOf(10_000, step, time => (count += time > full / 4));
    return [count < 100 || `${count} full collections`];
  },
  youngTextsWithRoom: () => cases.youngTexts(2),
  engineAfterError: () => (fillHeap(Buffer.alloc(2e6, "-")), [engine.fill(18, 1)]),
  refusedSizes() {
    for (let n = 0; n < 3000; n++) program.keep(Array.from({ length: 1000 }, (_, n) => ({ n, program })));
    let errors = 0;
    const full = timeOf(3, () => Bun.gc(true)) / 3;
    const refusals = timeOf(300, () => {
      try {
        engine.huge();
      } catch {
        errors++;
      }
    });
    return [errors, refusals < 50 * full || `the time of ${Math.round(refusals / full)} full collections`];
  },
  refusedByBoth() {
    (engine.keepChain(2e6), engine.fill(260, 1));
    let errors = 0;
    const full = timeOf(3, () => Bun.gc(true)) / 3;
    const refusals = timeOf(600, n => {
      try {
        n % 2 ? program.text(250) : engine.huge();
      } catch {
        errors++;
      }
    });
    return [errors, refusals < 100 * full || `the time of ${Math.round(refusals / full)} full collections`];
  },
  sumFitsOnce: () => [program.read(engine.sum(600))],
  tooManySums() {
    try {
      for (let n = 0; ; n++) program.keep(engine.pair(n));
    } catch (error) {
      return (program.drop(), [error.name]);
    }
  },
  ownSum() {
    const sum = program.text(300, 0) + program.text(300, 1);
    return [engine.measure(sum), sum.slice(0, 1) + sum.slice(-1)];
  },
  callAfterError() {
    try {
      for (;;) engine.fill(1, 1);
    } catch {}
    return [engine.drop(), engine.fill(20, 1)];
  },
  callAfterLists() {
    try {
      for (let n = 0; ; n++) engine.keep(engine.list(n));
    } catch {}
    return [engine.drop(), engine.fill(20, 1)];
  },
  firstCollection: () => [engine.catchAndDrop(200_000)],
  async dueWhileFull() {
    const pauses = process.argv[3] === "between";
    const name = engine.catchAndKeep(200_000);
    for (let n = 0; n < 600; n++) {
      program.keep(Array(125).fill(n + 0.5));
      if (pauses) await n;
    }
    return [name, program.drop()];
  },
  withinCall: () => (Bun.gc(true), [engine.workAfterErrors()]),
  tooManyLists: () => overfill("list"),
  tooManyBytes: () => overfill("bytes"),
  tooManyTexts: () => overfill("json"),
  // Not so many that they just fill the engine's first addresses for cells, which cannot grow later on.
  textsBesideCells: () => (engine.keepChain(7e5), overfill("json", 6)),
  programBesideCells() {
    engine.keepChain(2e6);
    try {
      for (;;) engine.keep(engine.bytes());
    } catch {}
    return [engine.drop(), program.fill(3, 20)];
  },
  textsBesideWide() {
    const results = [];
    engine.keepWide(process.argv[3], 1.2e6);
    while (results.length < 2) {
      try {
        engine.fill(1, 1);
      } catch (error) {
        results.push(error.name);
      }
    }
    return [...results, engine.measure("a")];
  },
  async tooManyCellsInTurns() {
    try {
      for (;;) (engine.keepCells(), await new Promise(setImmediate));
    } catch (error) {
      engine.drop();
      return [error.name, program.work() === engine.work()];
    }
  },
  tooManyCells() {
    "use strict";
    const results = [];
    Object.defineProperty(engine, "cells", { get: engine.keepCells, set: engine.keepCells });
    for (const how of ["call", "new", "load", "store"]) {
      try {
        for (;;)
          if (how === "call") engine.keepCells();
          else if (how === "new") new engine.keepCells();
          else if (how === "load") engine.cells;
          else engine.cells = 0;
      } catch (error) {
        // That one is told early, and has room to handle it.
        if (how === "new") for (let n = 0; n < 40; n++) engine.keepCells();
        engine.drop();
        results.push(error.name, program.work() === engine.work());
      }
    }
    return results;
  },
  sliceFitsOnce: () => [engine.read(program.text(600).slice(1))],
  textFitsTwice: () => [program.read(engine.text(400))],
  // The engine needs its own pages back, and there are no addresses for a third copy.
  async textOutlivesTwin() {
    const results = [engine.fill(1, 400), program.read(engine.at(0))];
    for (let n = 0; n < 3; n++) (await new Promise(setImmediate), Bun.gc(true));
    const isShared = / rw-s .*\/dev\/zero/.test(require("node:fs").readFileSync("/proc/self/maps", "latin1"));
    return [...results, isShared, engine.isUniform()];
  },
  threads() {
    const mapped = () => /VmData:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status", "latin1"))[1];
    const before = mapped();
    for (let n = 0; n < 5; n++) Bun.gc(true);
    return new Promise(resolve => setTimeout(() => resolve([mapped() - before < 8000]), 100));
  },
  megabytesAtStart: () => (engine.read("a"), [status("VmData") >> 10]),
  // One is that of malloc.
  threadsForRefusal() {
    engine.read("a");
    const before = status("Threads");
    try {
      program.text(100);
    } catch (error) {
      return [error.name, status("Threads") - before <= 1];
    }
  },
  // The strings are shelved between two jobs. The last one has the others evicted, and may not fit all the same.
  async shelved() {
    try {
      for (let n = 0; n < 3; n++) await new Promise(resolve => setImmediate(resolve, program.fill(1, 300)));
    } catch {}
    return [program.drop(), program.fill(1, 10)];
  },
  objectsAfterEngine() {
    const results = [engine.fill(600, 1), engine.drop()];
    const lists = Array.from({ length: 80_000 }, (_, n) => new Array(1000).fill(n + 0.5));
    return [...results, lists.every((list, n) => list[999] === n + 0.5)];
  },
  // Its copy takes half of what is left.
  sameSlice() {
    let sum = engine.read("a");
    const slice = program.text(300).slice(1);
    for (let n = 0; n < 100_000; n++) sum += engine.measure(slice);
    return [sum];
  },
  tooMuch() {
    const results = [];
    for (const each of [program, engine, program, engine]) {
      try {
        each.fill(3, 400);
      } catch (error) {
        results.push(error.name);
      }
      results.push(each.drop(), program.fill(1, 10), engine.fill(1, 10));
    }
    return results;
  },
};
Promise.resolve(cases[process.argv[2]]()).then(results => console.log(results.join()));
