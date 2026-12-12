// Four threads replace the trees in long arrays, and wait for a timer in between, as those of a server wait for requests.
// Prints how many trees each found damaged.
const numberOfThreads = 4;
const turns = Number(process.argv[3]);
const length = 2048;
const height = 3;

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

const makeTable = () => Array.from({ length }, (_, label) => makeTree(label, height));
const tables = Array.from({ length: 2 * numberOfThreads }, makeTable);
const lists = Array.from({ length: numberOfThreads }, () => makeTable());
const scratch: unknown[] = new Array(length).fill(null);

function step(name: string, index: number, count: number): boolean {
  const label = (count * 61) % length;
  const table = tables[(count + index) % tables.length];
  const damaged = isDamaged(table[label], label, height);
  switch (name) {
    case "new cells":
      table[label] = makeTree(label, height);
      break;
    // One of the two may have been visited, and the other not.
    case "cells from other arrays": {
      const first = tables[index];
      const second = tables[index + numberOfThreads];
      const tree = first[label];
      first[label] = second[label];
      second[label] = count % 4 ? tree : makeTree(label, height);
      break;
    }
    case "pushed cells": {
      const list = lists[index];
      list.push(makeTree(list.length, height));
      if (list.length < 2 * length) break;
      const someAreDamaged = list.some((tree, label) => isDamaged(tree, label, height));
      list.length = length;
      return someAreDamaged;
    }
    case "more cells than a log takes":
      if (count % 1024 === 0) {
        const tree = makeTree(0, 0);
        for (let i = 0; i < 70_000; i++) scratch[i % length] = i % 64 ? tree : "constant";
      }
      table[label] = makeTree(label, height);
      break;
  }
  return damaged;
}

async function serve(name: string, index: number) {
  // Without a socket, a thread that sleeps does not wait in an event loop of its own.
  using _ = Bun.serve({ port: 0, fetch: () => new Response() });
  let damaged = 0;
  for (let turn = 0, count = 0; turn < turns; turn++) {
    for (let i = 0; i < 64; i++) if (step(name, index, count++)) damaged++;
    // The collector takes a thread to be allocating if it gets through 64 KB every few milliseconds.
    scratch[index] = new Array(10_000).fill(turn);
    await Bun.sleep(1);
  }
  return damaged;
}

const threads = Array.from({ length: numberOfThreads }, (_, index) => new Thread(serve, process.argv[2], index));
console.log(JSON.stringify(await Promise.all(threads.map(thread => thread.asyncJoin()))));
