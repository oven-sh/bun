// The parts of the language and of its library that many programs use and work.js does not, a function for each.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

function literals(i) {
  const table = { sizes: [1, 2, 3], ratios: [0.5, 1.5], names: ["a", "b"], nested: [{ on: true }, { on: false }] };
  table.sizes[i % 3] = i;
  return table;
}

function arrays(i) {
  const list = Array.from({ length: 40 }, (_, k) => (k * 7919 + i) % 101);
  const grid = list.slice(0, 4).map(() => new Array(8).fill(null));
  const sparse = new Array(20 + (i % 7));
  sparse[3] = 0.5;
  sparse[40] = "last";
  list.unshift(list.shift(), ...list.splice(2, 3));
  list.length = 30;
  const names = list.map(String).sort();
  list.sort((a, b) => a - b).reverse();
  return [...list, sparse, list.indexOf(i), names.includes("7"), list.find(n => n < 5)].concat(grid.flat(), names);
}

function typedArrays(i) {
  const bytes = new Uint8Array(new ArrayBuffer(64 + (i % 8) * 1024));
  new DataView(bytes.buffer).setUint32(0, i, true);
  const words = new Int32Array(bytes.buffer).subarray(2);
  bytes.set(Buffer.from(`n${i}`), 8);
  const doubles = new Float64Array(words.length).fill(0.5);
  return [words.slice(1), doubles, new Float32Array(4), new Uint32Array([i, 2]), new Uint16Array(4)];
}

function strings(i) {
  let text = "";
  for (const word of `  The ${i} quick, brown fox`.trim().split(" ")) text += word[0].toUpperCase() + word.slice(1);
  const wide = text + String.fromCharCode(0x2014) + "-".repeat(i % 5);
  const found = text.startsWith("The") && text.includes("Fox") ? wide.indexOf(",") : -1;
  const kind = text.substring(0, 3);
  switch (kind) {
    case "A":
    case "An":
      return kind;
  }
  return [wide.replace("Fox", "Dog").replaceAll(",", ";").padStart(40), found, wide < text, [...kind].join("")];
}

function numbers(i) {
  const ratio = parseFloat(`${i}.25`) / 3;
  return [ratio.toFixed(2), i.toString(16), `${ratio}`, Math.round(Math.log(ratio) ** 2.5), ratio % 7, Number(`${i}`)];
}

function collections(i) {
  const keys = [{ i }, `k${i}`, i, i + 0.5];
  const map = new Map(keys.map(key => [key, i]));
  const set = new Set(keys);
  set.delete(i);
  const copy = new Map(map);
  map.forEach((value, key) => copy.set(key, value + set.has(key)));
  map.clear();
  return [[...copy], [...copy.values()], Array.from(set), new WeakMap().set(keys[0], copy).get(keys[0])];
}

function dictionaries(i) {
  const groups = i % 2 ? {} : Object.create(null);
  for (let k = 0; k < 20; k++) (groups[`k${(k * i) % 50}`] ??= []).push(k);
  groups[i] = [];
  delete groups.k0;
  let count = 0;
  for (const key in groups) count += Object.hasOwn(groups, key) && "length" in groups[key];
  return [count, Object.keys(groups), Object.values(groups), Object.fromEntries(Object.entries(groups))];
}

function objects(i) {
  const options = { id: i, name: "first" };
  if (i % 2) options.odd = true;
  if (i % 3) options.limit = i / 3;
  const { id, ...rest } = Object.assign({}, options, JSON.parse(`{"list":[${i},1.5,"a\\n",{"b":null}]}`));
  const merged = Object.defineProperty({ ...rest, id }, "size", { get: () => id, enumerable: true });
  return [JSON.stringify(Object.freeze(merged), null, 2), merged.size, merged.missing?.length];
}

class Shape {
  static count = 0;
  #sides;

  constructor(sides) {
    this.#sides = sides;
    Shape.count++;
  }

  get sides() {
    return this.#sides;
  }

  *[Symbol.iterator]() {
    for (let side = 0; side < this.sides; side++) yield side;
  }
}

class Square extends Shape {
  toString() {
    return `${this.constructor.name} ${super.sides}`;
  }
}

function Point(x) {
  this.x = x;
}
Point.prototype.plus = function () {
  return this.x + arguments[0];
};

function classes(i) {
  const shape = i % 2 ? new Square(4) : new Shape(3);
  const point = new Point(i);
  return [shape, `${shape}`, shape instanceof Square, point.plus.bind(point)(1), point.plus.apply(point, [...shape])];
}

function patterns(i) {
  const line = `id=${i}, name=item-${i}`;
  const pairs = Array.from(line.matchAll(/(\w+)=([\w-]+)/g), match => match[2]);
  return [pairs, /^id/.test(line), /\d+/.exec(line), line.split(/,\s*/), line.replace(/\d+/g, n => n.length)];
}

class RangeProblem extends Error {}

function errors(i) {
  try {
    throw i % 2 ? new RangeProblem(`item ${i}`) : new TypeError("no item");
  } catch (error) {
    return error instanceof RangeProblem ? error.message : error.stack;
  }
}

async function promises(i) {
  const next = async value => (await value) + 1;
  return await Promise.all([next(i), new Promise(done => done(i)).then(next), Promise.reject(i).catch(next)]);
}

async function files() {
  const path = resolve(join(process.cwd(), "out.txt"));
  writeFileSync(path, new Date().toISOString());
  await new Promise(done => setTimeout(done, 1));
  const size = existsSync(path) && statSync(path).size;
  return [size, readdirSync(dirname(path)), basename(path), readFileSync(path).toString(), await readFile(path)];
}

export async function idioms() {
  const all = [literals, arrays, typedArrays, strings, numbers, collections, dictionaries, objects];
  all.push(classes, patterns, errors, promises);
  const results = [];
  for (const idiom of all) {
    for (let i = 0; i < 5000; i++) results[i % 100] = idiom(i);
    Bun.gc(true);
  }
  return (await Promise.all([...results, files()])).length;
}
