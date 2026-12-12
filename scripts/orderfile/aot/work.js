// What most programs do: read text, build objects, arrays and collections of it, and be collected meanwhile.
import { readFileSync } from "node:fs";

class Item {
  children = [];

  constructor(id, name, parent) {
    this.id = id;
    this.name = name;
    this.parent = parent;
  }
}

function load(text) {
  const items = [];
  for (const line of text.split("\n")) {
    const parent = items[items.length >> 3] ?? null;
    const item = new Item(parseInt(line), line.slice(line.lastIndexOf(" ") + 1), parent);
    parent?.children.push(item);
    items.push(item);
  }
  return items;
}

function index(items) {
  const byName = new Map(items.slice(0, 1000).map(item => [item.name, item]));
  const counts = new Map();
  const weights = new Map();
  const seen = new Set(["", "item"]);
  for (const item of items) {
    const name = item.name.toLowerCase();
    if (!byName.has(name)) byName.set(name, item);
    const suffix = item.name.slice(2);
    counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
    weights.set(item.id * 31, name.length + name.charCodeAt(0));
    seen.add(item.parent);
    if (item.id % 64 === 0) byName.delete(byName.keys().next().value);
  }
  return { names: [...counts.keys()], weights: Array.from(weights, ([, weight]) => weight), parents: seen.size };
}

function depths(root, count) {
  const found = new Array(count).fill(0);
  const stack = [{ item: root, depth: 1 }];
  while (stack.length > 0) {
    const { item, depth } = stack.pop();
    found[item.id] = depth;
    for (const child of item.children) stack.push({ item: child, depth: depth + 1 });
  }
  return found;
}

function summarize(items) {
  const { names, weights, parents } = index(items);
  const numbers = new Int32Array(weights.length).fill(1);
  numbers.set(new Int32Array(8));
  const rows = items
    .filter(item => item.name.endsWith("00"))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map(({ id, name }) => ({ id, label: `${name}: ${id}` }));
  const totals = {
    parents,
    deepest: depths(items[0], items.length).reduce((a, b) => Math.max(a, b), 0),
    mean: new Uint8Array(numbers.buffer).subarray(4).reduce((a, b) => a + b, 0) / names.length,
  };
  return {
    first: rows[0],
    parts: rows[0].label.split(": "),
    names: Array.from({ length: 3 }, (_, i) => names[i]).join(", "),
    ...totals,
  };
}

export function work() {
  const results = [];
  for (const name of ["small", "large"]) {
    const path = `${process.env.ORDERFILE_AOT_DATA}/${name}.txt`;
    for (const encoding of ["utf8", "latin1"]) results.push(summarize(load(readFileSync(path, encoding))));
    results.push(new Int32Array(new Uint8Array(readFileSync(path)).buffer, 0, 4).length);
    for (const separator of [":", "00 ", `${name} item`])
      results.push(readFileSync(path, "utf8").split(separator).length);
  }
  return results;
}
