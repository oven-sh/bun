// Each case prints how many values each of four threads found damaged. The threads allocate all the time, and much of it stays
// alive for a while, so every collection has a concurrent phase in which they hand over their roots and may mark.
const numberOfThreads = 4;
const rounds = Number(process.argv[3]);

class Tree {
  constructor(
    public label: number,
    public left: Tree | null,
    public right: Tree | null,
  ) {}
}

function makeTree(label: number, height: number): Tree {
  if (height === 0) return new Tree(label, null, null);
  return new Tree(label, makeTree(label, height - 1), makeTree(label, height - 1));
}

function isDamaged(tree: Tree | null, label: number, height: number): boolean {
  if (!(tree instanceof Tree) || tree.label !== label) return true;
  return height > 0 && (isDamaged(tree.left, label, height - 1) || isDamaged(tree.right, label, height - 1));
}

function onThreads(makeStep: (index: number) => (round: number) => boolean) {
  function body(index: number) {
    const step = makeStep(index);
    const recent: (Tree | null)[] = new Array(1024).fill(null);
    let damaged = 0;
    for (let round = 0; round < rounds; round++) {
      const place = round % recent.length;
      if (round >= recent.length && isDamaged(recent[place], round - recent.length, 6)) damaged++;
      recent[place] = makeTree(round, 6);
      if (step(round)) damaged++;
    }
    return damaged;
  }
  return Array.from({ length: numberOfThreads }, (_, index) => new Thread(body, index)).map(thread => thread.join());
}

// A thread does not hand over the cells of other heaps that it has on its stack.
function holdCellsOfOtherThreads() {
  const slots = Array.from({ length: 64 }, (_, label) => ({ tree: makeTree(label, 2) }));
  function hold(label: number): boolean {
    if (label === slots.length) return false;
    const tree = Atomics.exchange(slots[label], "tree", makeTree(label, 2));
    return hold(label + 1) || isDamaged(tree, label, 2);
  }
  return onThreads(() => () => hold(0));
}

// The second store to a holder finds it remembered by another thread, which can hand it to the markers at any time.
function storeToRememberedCells() {
  const holders = Array.from({ length: 256 }, (_, label) => makeTree(label, 2));
  return onThreads(index => round => {
    let damaged = false;
    for (let i = 0; i < 16; i++) {
      const label = (round * 16 + i) % holders.length;
      const holder = holders[label];
      damaged ||= isDamaged(holder, label, 2);
      if (index % 2) holder.left = makeTree(label, 1);
      else holder.right = makeTree(label, 1);
    }
    return damaged;
  });
}

// A table grows with its lock held, and a marker takes that lock.
function growSharedStorage() {
  const makeHolder = () => ({ list: [] as Tree[], map: new Map<number, Tree>() });
  const holders = Array.from({ length: 32 }, makeHolder);
  return onThreads(index => round => {
    const label = round % holders.length;
    const { list, map } = holders[label];
    for (let i = 0; i < 16; i++) {
      list.push(makeTree(label, 0));
      map.set((round * 16 + i) * numberOfThreads + index, makeTree(label, 0));
    }
    if (list.length < 512) return false;
    holders[label] = makeHolder();
    return [...list, ...map.values()].some(tree => isDamaged(tree, label, 0));
  });
}

// Compiled code caches the strings that it joins for keys, without keeping them alive.
function joinKeysAgain() {
  return onThreads(() => round => {
    const map = new Map<string, number>();
    for (let i = (round % 64) * 8; map.size < 24; i++) {
      map.set(`${i},${i}`, i);
      map.set(i + "-key", i);
      map.set("" + (i + 100_000), i + 100_000);
    }
    return [...map].some(([key, value]) => parseInt(key) !== value);
  });
}

// The collector takes a thread to be allocating if it gets through 64 KB every few milliseconds, which small cells do not in a slow build.
function allocateLargeLists() {
  const lists: number[][] = [];
  return onThreads(index => round => {
    lists[index] = new Array(10_000).fill(round);
    return lists[index][9_999] !== round;
  });
}

function run() {
  switch (process.argv[2]) {
    case "cells of other threads on a stack":
      return holdCellsOfOtherThreads();
    case "cells in one that another thread has remembered":
      return storeToRememberedCells();
    case "cells in storage that grows":
      return growSharedStorage();
    case "keys that were joined before":
      return joinKeysAgain();
    case "large lists":
      return allocateLargeLists();
  }
}

console.log(JSON.stringify(run()));
