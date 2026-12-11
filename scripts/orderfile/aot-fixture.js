// Compiled ahead of time and traced by generate.ts. Such a program starts, calls
// the runtime and is collected through code that no other workload enters.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

class Item {
  constructor(id, name, parent) {
    this.id = id;
    this.name = name;
    this.parent = parent;
    this.children = [];
  }

  *ancestors() {
    for (let item = this.parent; item; item = item.parent) yield item;
  }
}

export function load(text) {
  const items = [];
  for (const line of text.split("\n")) {
    const parent = items[items.length >> 3] ?? null;
    const item = new Item(parseInt(line), line.slice(line.indexOf(" ") + 1).trim(), parent);
    parent?.children.push(item);
    items.push(item);
  }
  return items;
}

export function index(items) {
  const byName = new Map();
  const lengths = new Map();
  const depths = new WeakMap();
  const groups = {};
  for (const item of items) {
    const name = item.name.toLowerCase();
    if (!byName.has(name)) byName.set(name, item);
    lengths.set(item.id, name.length + name.charCodeAt(0));
    if (item.id % 64) continue;
    depths.set(item, [...item.ancestors()].length);
    (groups[name.substring(0, 8)] ??= []).push(depths.get(item));
    byName.delete(name);
  }
  return { names: new Set(byName.keys()), lengths: Array.from(lengths, ([, length]) => length), groups };
}

export function summarize(items, { names, lengths, groups }) {
  const numbers = new Int32Array(lengths.length).fill(1);
  numbers.set(lengths.slice(1));
  const rows = items
    .filter(item => item.name.endsWith("00"))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map(({ id, name }) => ({ id, name: name.replace(/\d+/g, digits => digits.padStart(8, "0")) }));
  return {
    ...JSON.parse(JSON.stringify({ rows })),
    groups: Object.entries(groups).concat(Object.keys(groups).sort()).length,
    mean: (new Uint8Array(numbers.buffer).subarray(4).reduce((a, b) => a + b, 0) / names.size).toFixed(2),
  };
}

const count = Number(process.env.ORDERFILE_ITEMS);
const start = performance.now();
if (count) {
  const path = join(process.cwd(), "items.txt");
  writeFileSync(path, Array.from({ length: count }, (_, id) => `${id} Item-${(id * 7919) % count}`).join("\n"));
  for (const text of [readFileSync(path, "utf8"), readFileSync(path, "latin1"), readFileSync(path).toString()]) {
    const items = load(text);
    console.log(summarize(items, index(items)).mean);
  }
  try {
    statSync(join(path, "missing"));
  } catch (error) {
    console.error(error.message);
  }
  await Promise.all([readFile(path), new Promise(resolve => setTimeout(resolve, 1))]);
  console.log(readdirSync(".").length);
}
console.log(`${process.argv.length} arguments, ${performance.now() - start} ms`);
