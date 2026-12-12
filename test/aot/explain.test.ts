// `bun compile --explain`, `bun check --aot --explain` and `aotExplain` give one report. Its text, its JSON and its closing
// lines say the same, an entry stands at the line that an untyped value comes from, and asking for it changes nothing of
// what is built. The wording of single entries is tested beside the code that writes it: src/aot/report.
import { expect } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDirWithBunTypes } from "harness";
import { mkfifo } from "mkfifo";
import { join } from "path";
import { slot, spawned, withoutDebugInformation } from "./harness/commands";
import { describe, test } from "./supported";

type Files = Record<string, string>;

interface AccessCounts {
  byName: number;
  tested: number;
  free: number;
  testedSlotOnly: number;
  provenWithoutAnyTest: number;
  needNoFix: number;
}

interface Numbers {
  accesses: AccessCounts;
  dependencyAccesses: AccessCounts;
  calls: { unknown: number; guarded: number; proven: number };
  causes: number;
}

interface Place {
  file: string;
  line: number;
  column: number;
}

interface Wording {
  reason: string;
  message: string;
  fix: string;
  url: string;
}

interface Cause extends Place, Wording {
  rank: number;
  level: "warn" | "note";
  runs: "in-loop" | "per-call" | "once";
  inDependency: boolean;
  source: string;
  why: string;
  /** Where the operations are, if the entry is at another place. */
  uses: string[];
  similar: string[];
  accesses: number;
  dependencyAccesses: number;
  calls: number;
  operators: number;
  inLoops: number;
  withOtherCauses: number;
  function: string;
  types: string[];
}

interface Report {
  stdout: string;
  /** What stderr holds, but for empty lines and the line that ends `bun check`. */
  lines: string[];
  numbers: Numbers;
  causes: Cause[];
}

const env = { ...bunEnv, NO_COLOR: "1" };
const buildTimeout = 300_000;
const heading = "These lines make your compiled program slower, worst first. It works the same either way.";
const textAndJSON = ["--explain", "--explain=json"];
const membersOfCause =
  "rank level runs reason file line column inDependency source message fix url why uses similar accesses " +
  "dependencyAccesses calls operators inLoops withOtherCauses function types";

const pagePath = join(import.meta.dir, "..", "..", "docs", "compiler", "explain.mdx");
const page = readFileSync(pagePath, "utf8").replaceAll("\r\n", "\n");
/** The text of the page's first code block in `language`. */
const firstBlock = (language: string) => page.match(new RegExp("^```" + language + "\\b.*\\n([^]*?)^```$", "m"))![1]!;
const example: Files = { "main.ts": firstBlock("ts") };

const parts = [0, 1, 2];
const parsingLine = `export const settings = JSON.parse('{ "panel": { "size": 3, "title": "a" } }');`;
const readers: Files = {
  "settings.ts": parsingLine + "\n",
  "main.ts":
    `import { settings } from "./settings";\n` +
    parts.map(part => `import { size as size${part}, title as title${part} } from "./part${part}";\n`).join("") +
    parts.map(part => `console.log(size${part}(), title${part}(settings));\n`).join(""),
  ...Object.fromEntries(
    parts.map(part => [
      `part${part}.ts`,
      `import { settings } from "./settings";
export function size() {
  return settings.panel.size;
}
export function title(from: any) {
  return from.panel.title;
}
`,
    ]),
  ),
};

const readsOutsideLoops = 12;
const fewReadsInLoop: Files = {
  "main.ts": `const cold = JSON.parse('{ "field0": 1 }');
const hot = JSON.parse('[{ "x": 1, "y": 2 }]');
${Array.from({ length: readsOutsideLoops }, (_, index) => `console.log(cold.field${index});\n`).join("")}
let total = 0;
for (const point of hot) total += point.x + point.y;
console.log(total);
`,
};

const lookedUpBehindChecks: Files = {
  "main.ts": `class Point {
  constructor(
    public x: number,
    public y: number,
  ) {}
}
class Config {
  static limit: number = 3;
}
function viaIndex(points: Point[]) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) sum += points[i]!.x;
  return sum;
}
function viaFind(points: Point[]) {
  let sum = 0;
  for (let i = 0; i < 4; i++) sum += points.find(point => point.x === i)!.y;
  return sum;
}
function viaStaticField() {
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Config.limit;
  return sum;
}
function viaPop(points: Point[]) {
  let sum = 0;
  while (points.length > 0) sum += points.pop()!.x;
  return sum;
}
const points: Point[] = [];
for (let i = 0; i < 4; i++) points.push(new Point(i, i + 1));
console.log(viaIndex(points), viaFind(points), viaStaticField(), viaPop(points));
`,
};

// An object that never leaves its function is not allocated, so the objects are kept in an array.
const typed: Files = {
  "main.ts": `class Account {
  constructor(
    public id: number,
    public balance: number,
  ) {}
}

function total(accounts: Account[]): number {
  let sum = 0;
  for (const account of accounts) sum += account.balance;
  return sum;
}

const accounts: Account[] = [];
for (let id = 0; id < 10; id++) accounts.push(new Account(id, id % 3));
console.log(total(accounts));
`,
};

const withDependency: Files = {
  "main.ts": `import { portOf } from "reads-config";\nconsole.log(portOf('{"port":3000}'));\n`,
  "node_modules/reads-config/package.json": JSON.stringify({
    name: "reads-config",
    version: "1.0.0",
    type: "module",
    main: "index.js",
    types: "index.d.ts",
  }),
  "node_modules/reads-config/index.js": `export function portOf(text) {\n  return JSON.parse(text).port;\n}\n`,
  "node_modules/reads-config/index.d.ts": `export declare function portOf(text: string): number;\n`,
};

// Each program has one thing that costs something: why, and the line to change. The accesses are at the lines of `uses`.
interface Origin {
  source: string;
  why: string;
  line: number;
  /** A use that the compiler learns to make free may go. */
  uses: number[];
  /** The other lines that may need the fix. */
  similar?: number[];
  level: Cause["level"];
  /** The section of the docs that the entry links to, if it isn't `why`. */
  section?: string;
  /** What the entry says to do, as pairs of the text to replace and its replacement. */
  fix?: [string, string][];
}
const itemClass = `class Item {\n  constructor(public price: number) {}\n}\n`;
const words = `const words = [...process.argv].map(String);\n`;
const origins: Record<string, Origin> = {
  "the argument of new Array() may not be a number": {
    source: `class Block {
  constructor(public link: Block | null, public size: number) {}
}
class Store {
  blocks: Block[] = new Array(capacity);
  last: Block | null = null;
  add(index: number) {
    this.last = new Block(this.last, index);
    this.blocks[index] = this.last;
  }
  sum() {
    let total = 0;
    for (let i = 0; i < count; i++) {
      const block = this.blocks[i];
      if (block == null) continue;
      total += block.size;
    }
    return total;
  }
}
const count = process.argv.length + 4;
const capacity: any = count > 99 ? "none" : 6;
const store = new Store();
for (let i = 0; i < count; i++) store.add(i);
console.log(store.sum());
`,
    why: "array-argument",
    line: 22,
    uses: [16],
    level: "warn",
    fix: [["new Array(capacity)", "new Array(Number(capacity))"]],
  },
  "a parsed object gets into a list of objects of a known shape": {
    source: `interface Item {
  price: number;
}
const items: Item[] = [{ price: 1 }];
items.push(JSON.parse('{ "price": 2 }'));
let total = 0;
for (const item of items) total += item.price;
console.log(total);
`,
    why: "builtin-result",
    line: 5,
    uses: [7],
    level: "warn",
    fix: [[`JSON.parse('{ "price": 2 }')`, `{ price: Number(JSON.parse('{ "price": 2 }').price) }`]],
  },
  "the loop reads the parsed object by its own name too, and converts what it adds up": {
    source: `${itemClass}const items: Item[] = [new Item(1)];
const saved = JSON.parse(String(process.argv));
items.push(saved);
let total = 0;
for (const item of items) {
  total += Number(item.price);
  saved.touch();
}
console.log(total);
`,
    why: "builtin-result",
    line: 5,
    uses: [9, 10],
    level: "warn",
    fix: [["items.push(saved)", "items.push(new Item(Number(saved.price)))"]],
  },
  "instances are stored under computed names": {
    source: `${words}class Particle {
  x = 0;
  step() {
    this.x++;
  }
}
const byName: Record<string, Particle> = {};
for (const word of words) byName[word] = new Particle();
for (let round = 0; round < 100; round++) for (const particle of Object.values(byName)) particle.step();
console.log(byName);
`,
    why: "exposed-object",
    section: "computed-name",
    line: 9,
    uses: [5],
    level: "warn",
    fix: [
      ["byName: Record<string, Particle> = {}", "byName = new Map<string, Particle>()"],
      ["byName[word] = new Particle()", "byName.set(word, new Particle())"],
      ["Object.values(byName)", "byName.values()"],
      ["console.log(byName)", "console.log(byName.size)"],
    ],
  },
  "an object is given to a function that isn't known": {
    source: `class Account {
  balance = 1;
}
function total(accounts: Account[]) {
  let sum = 0;
  for (const account of accounts) sum += account.balance;
  return sum;
}
const accounts = [new Account(), new Account()];
const handler = JSON.parse("{}").onAccount;
if (handler) handler(accounts[0]);
console.log(total(accounts));
`,
    why: "exposed-object",
    line: 11,
    uses: [2, 6],
    level: "warn",
    fix: [["handler(accounts[0])", "handler({ balance: accounts[0]!.balance })"]],
  },
  "a property is redefined": {
    source: `class Box {
  value: number = 1;
  other: number = 2;
}
function sum(boxes: Box[]) {
  let total = 0;
  for (const box of boxes) total += box.value + box.other;
  return total;
}
const boxes = [new Box(), new Box()];
Object.defineProperty(boxes[0], "value", {
  get() {
    return 3;
  },
});
console.log(sum(boxes));
`,
    why: "changed-shape",
    line: 11,
    uses: [7],
    level: "warn",
    fix: [[`Object.defineProperty(boxes[0], "value", {\n  get() {\n    return 3;\n  },\n});`, "boxes[0]!.value = 3;"]],
  },
  "a field holds a number at first": {
    source: `class Item {
  next: Item | number = 0;
  weight = 1;
}
function sum(items: Item[]) {
  let total = 0;
  for (const item of items) total += (item.next as Item).weight;
  return total;
}
const items: Item[] = [];
for (let i = 0; i < 10; i++) {
  const item = new Item();
  item.next = new Item();
  items.push(item);
}
console.log(sum(items));
`,
    why: "other-value",
    line: 2,
    uses: [7],
    level: "warn",
    fix: [["Item | number = 0", "Item | null = null"]],
  },
  "a caught exception gets into a list of instances": {
    source: `${itemClass}const items: Item[] = [new Item(1)];
const errors: unknown[] = [];
try {
  JSON.parse(String(process.argv));
} catch (error: any) {
  items.push(error);
}
let total = 0;
for (const item of items) total += item.price;
console.log(total, errors);
`,
    why: "caught-exception",
    line: 8,
    uses: [12],
    level: "warn",
    fix: [["items.push(error)", "errors.push(error)"]],
  },
  "one loop fills a list with parsed objects, and another reads it many times": {
    source: `${itemClass}const items: Item[] = [new Item(1)];
for (const row of JSON.parse(String(process.argv))) items.push(row);
let total = 0;
for (let round = 0; round < 100; round++) for (const item of items) total += item.price;
console.log(total);
`,
    why: "builtin-result",
    line: 5,
    uses: [5, 7],
    level: "warn",
    fix: [
      [
        "JSON.parse(String(process.argv))",
        "[...JSON.parse(String(process.argv))].map(row => new Item(Number(row.price)))",
      ],
    ],
  },
  "a date gets into a list of instances": {
    source: `${itemClass}const items: any[] = [new Item(1)];
items.push(new Date());
let total = 0;
for (const item of items as Item[]) total += item.price;
console.log(total);
`,
    why: "builtin-result",
    section: "other-builtin",
    line: 5,
    uses: [7],
    level: "warn",
    fix: [["items.push(new Date())", "const started = new Date()"]],
  },
  "a map gets into a list of instances that have a size too": {
    source: `class Item {
  constructor(public size: number) {}
}
const items: Item[] = [new Item(1)];
items.push(new Map() as any);
let total = 0;
for (const item of items) total += item.size;
console.log(total);
`,
    why: "builtin-result",
    section: "other-builtin",
    line: 5,
    uses: [7],
    level: "warn",
    fix: [["items.push(new Map() as any)", "const seen = new Map()"]],
  },
  "an object is given to a function from a parsed list": {
    source: `${itemClass}const items = [new Item(1), new Item(2)];
JSON.parse(String(process.argv))[0](items[0]);
let total = 0;
for (let round = 0; round < 100; round++) for (const item of items) total += item.price;
console.log(total);
`,
    why: "exposed-object",
    line: 5,
    uses: [2, 7],
    level: "warn",
    fix: [["(items[0])", "({ price: items[0]!.price })"]],
  },
  "a class that extends one of Node.js stores a number in an object of another class": {
    source: `import { EventEmitter } from "node:events";
class Item {
  next: any = null;
  constructor(public size: number) {}
}
class Builder extends EventEmitter {
  count: number;
  constructor() {
    super();
    this.count = 0;
  }
  link() {
    items[1]!.next = 0;
    this.emit("linked", this.count++);
  }
}
const items = [new Item(1), new Item(2)];
items[0]!.next = items[1];
new Builder().link();
let total = 0;
for (const item of items) if (item.next) total += (item.next as Item).size;
console.log(total);
`,
    why: "other-value",
    line: 13,
    uses: [21],
    level: "warn",
    fix: [["items[1]!.next = 0", "items[1]!.next = null"]],
  },
  "a pattern takes a property by the name of value": {
    source: `${words}const { value } = Bun.file("a") as any;
let total = 0;
for (const word of words) total += value + word.length;
console.log(total);
`,
    why: "property-read",
    line: 2,
    uses: [4],
    level: "note",
    fix: [["value + word.length", "Number(value) + word.length"]],
  },
  "dates are compared": {
    source: `${words}const started = new Date();
let total = 0;
for (const word of words) if (new Date(word) < started) total++;
console.log(total);
`,
    why: "",
    section: "lost-track",
    line: 4,
    uses: [],
    level: "note",
    fix: [["new Date(word) < started", "Number(new Date(word)) < Number(started)"]],
  },
  "a property by the name of value is added up": {
    source: `${words}let total = 0;
for (const word of words) total += (Bun.file(word) as any).value;
console.log(total);
`,
    why: "property-read",
    line: 3,
    uses: [3],
    level: "note",
    fix: [["(Bun.file(word) as any).value", "Number((Bun.file(word) as any).value)"]],
  },
  "the items of a spread list are added up": {
    source: `let total = 0;
for (const word of [...process.argv]) total += 1.5 + word.length;
console.log(total);
`,
    why: "property-read",
    line: 2,
    uses: [2],
    level: "note",
    fix: [["[...process.argv]", "[...process.argv].map(String)"]],
  },
  "a function is called by a computed name": {
    source: `${words}const steps: Record<string, (n: number) => number> = { add: n => n + 1, double: n => n * 2 };
let total = 0;
for (const word of words) total = steps[word]!(total);
console.log(total);
`,
    why: "exposed-object",
    section: "computed-name",
    line: 4,
    uses: [4],
    level: "note",
    fix: [
      [
        "steps: Record<string, (n: number) => number> = { add: n => n + 1, double: n => n * 2 }",
        `steps = new Map<string, (n: number) => number>([["add", n => n + 1], ["double", n => n * 2]])`,
      ],
      ["steps[word]!", "steps.get(word)!"],
    ],
  },
  "a method of a parsed list is called in a loop": {
    source: `const allowed = JSON.parse(String(process.argv));
let total = 0;
for (let i = 0; i < 1000; i++) if (allowed.includes(i)) total++;
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [3],
    level: "note",
    fix: [["JSON.parse(String(process.argv))", "[...JSON.parse(String(process.argv))].map(Number)"]],
  },
  "what pop() returns is checked": {
    source: `class Point {
  constructor(public x: number) {}
}
function sum(points: Point[]) {
  let total = 0;
  while (points.length > 0) total += points.pop()!.x;
  return total;
}
const points: Point[] = [];
for (let i = 0; i < 100; i++) points.push(new Point(i));
console.log(sum(points));
`,
    why: "checked-result",
    line: 6,
    uses: [6],
    level: "note",
    fix: [["while (points.length > 0) total += points.pop()!.x", "for (const point of points) total += point.x"]],
  },
  "a static field is defined": {
    source: `class Config {
  static limit: number = 3;
}
function sum() {
  let total = 0;
  for (let i = 0; i < 9; i++) total += Config.limit;
  return total;
}
console.log(sum());
`,
    why: "static-field",
    line: 2,
    uses: [],
    level: "note",
  },
  "the name of a property is computed": {
    source: `const counts: Record<string, number> = {};
for (const word of [...process.argv]) counts[word] = (counts[word] ?? 0) + 1;
console.log(counts);
`,
    why: "computed-name",
    line: 2,
    uses: [],
    level: "note",
    fix: [
      ["counts: Record<string, number> = {}", "counts = new Map<string, number>()"],
      ["counts[word] = (counts[word] ?? 0) + 1", "counts.set(word, (counts.get(word) ?? 0) + 1)"],
    ],
  },
  "an argument from unseen code gets into a list of instances": {
    source: `class Leaf {
  constructor(public size: number) {}
}
const nodes: Leaf[] = [new Leaf(1), new Leaf(2)];
function keep(key: string, held: any) {
  nodes.push(held);
  return held;
}
console.log(JSON.stringify({ size: 1 }, keep));
let total = 0;
for (const node of nodes) total += node.size;
console.log(total);
`,
    why: "outside-caller",
    line: 5,
    uses: [11],
    level: "note",
    fix: [["nodes.push(held)", "nodes.push(new Leaf(Number(held.size)))"]],
  },
  "a property of the runtime is read in a loop": {
    source: `let total = 0;
for (let i = 0; i < 10; i++) total += Number(process.env.STEP);
console.log(total);
`,
    why: "property-read",
    line: 2,
    uses: [2],
    level: "warn",
    fix: [
      ["let total = 0;", "const step = Number(process.env.STEP);\nlet total = 0;"],
      ["total += Number(process.env.STEP)", "total += step"],
    ],
  },
  "a loop reads the same parsed object": {
    source: `const config = JSON.parse(String(process.argv));
let total = 0;
for (let i = 0; i < 1000; i++) total += config.step;
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [3],
    level: "note",
    fix: [["JSON.parse(String(process.argv))", "{ step: Number(JSON.parse(String(process.argv)).step) }"]],
  },
  "a parsed list is filled again for each pass": {
    source: `const rows: any[] = [];
function load() {
  rows.length = 0;
  for (const row of JSON.parse(String(process.argv))) rows.push(row);
}
const state = { rows };
let total = 0;
for (let round = 0; round < 100; round++) {
  load();
  for (const row of state.rows) total += row.size;
}
console.log(total);
`,
    why: "builtin-result",
    line: 4,
    uses: [4, 10],
    level: "note",
    fix: [["rows.push(row)", "rows.push({ size: Number(row.size) })"]],
  },
  "a parsed list is read many times": {
    source: `const rows = JSON.parse(process.argv[2] ?? "[]");
let total = 0;
for (let round = 0; round < 100; round++) for (const row of rows) total += row.size;
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [3],
    level: "warn",
    fix: [
      [
        `JSON.parse(process.argv[2] ?? "[]")`,
        `[...JSON.parse(process.argv[2] ?? "[]")].map(row => ({ size: Number(row.size) }))`,
      ],
    ],
  },
  "the map() that copies is that of the parsed list": {
    source: `const rows = JSON.parse(String(process.argv)).map((row: any) => ({ size: Number(row.size) }));
let total = 0;
for (let round = 0; round < 100; round++) for (const row of rows) total += row.size;
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [1, 3],
    level: "warn",
    fix: [["JSON.parse(String(process.argv))", "[...JSON.parse(String(process.argv))]"]],
  },
  "parsed data is cast to a class": {
    source: `${itemClass}const items: Item[] = [];
for (let i = 0; i < 100; i++) items.push(new Item(i));
const saved = JSON.parse(String(process.argv)) as Item;
let total = saved.price;
for (const item of items) total += item.price;
console.log(total);
`,
    why: "exposed-object",
    line: 6,
    uses: [2, 8],
    level: "warn",
    fix: [
      [" as Item", ""],
      ["total = saved.price", "total = Number(saved.price)"],
    ],
  },
  "parsed data is cast to one of two interfaces that have a field of one name": {
    source: `interface User {
  name: string;
  age: number;
}
interface Pet {
  age: number;
  legs: number;
}
const users: User[] = [];
for (let i = 0; i < 100; i++) users.push({ name: "a", age: i });
const saved = JSON.parse(String(process.argv)) as User;
const pet = JSON.parse(String(process.argv)) as Pet;
let total = pet.legs + saved.age;
for (const user of users) total += user.age;
console.log(total);
`,
    why: "exposed-object",
    line: 11,
    uses: [14],
    level: "warn",
    fix: [
      [" as User", ""],
      ["+ saved.age", "+ Number(saved.age)"],
    ],
  },
  "parsed data is cast to an interface that has the fields of another one": {
    source: `interface Price {
  price: number;
  size: number;
}
interface Saved {
  price: number;
  size: number;
}
const saved = JSON.parse(String(process.argv)) as Saved;
const prices: Price[] = [];
for (let i = 0; i < 100; i++) prices.push({ price: i, size: i + (process.argv.length & 1) });
let total = Number(saved.size);
for (const one of prices) total += one.price;
console.log(total);
`,
    why: "exposed-object",
    line: 9,
    uses: [13],
    level: "warn",
    fix: [[" as Saved", ""]],
  },
  "an object is printed, and parsed data is cast to a type that has a field of its fields' names": {
    source: `interface User {
  name: string;
  age: number;
}
const saved = JSON.parse(String(process.argv)) as User;
const pets = [{ age: 0, legs: 4 }];
for (let i = 1; i < 100; i++) pets.push({ age: i, legs: 4 });
const all: unknown[] = [pets[0]];
console.log(all);
let total = saved.age;
for (const pet of pets) total += pet.age;
console.log(total);
`,
    why: "exposed-object",
    line: 9,
    uses: [11],
    level: "warn",
  },
  "an object is printed, and so is a field of parsed data with the name of a field that holds such objects": {
    source: `${words}class Parser {
  stack: number[] = [];
}
class Holder {
  parser: Parser = new Parser();
}
const settings = JSON.parse('{"parser": "acorn"}');
console.log(settings.parser);
const parser = new Parser();
for (const word of words) parser.stack.push(word.length);
console.log(parser);
console.log(new Holder().parser.stack.length);
`,
    why: "exposed-object",
    line: 12,
    uses: [3, 11],
    level: "warn",
    fix: [["console.log(parser)", "console.log(parser.stack.length)"]],
  },
  "parsed data is cast to a type, and to a generic alias of another type": {
    source: `interface User {
  name: string;
  age: number;
}
interface Item {
  sku: string;
  price: number;
}
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
function rename(item: Mutable<Item>, sku: string) {
  item.sku = sku;
}
const items: Item[] = [];
for (let i = 0; i < 100; i++) items.push({ sku: "a", price: i });
rename(items[0]!, "b");
const draft = JSON.parse(String(process.argv)) as Mutable<User>;
console.log(typeof draft);
const stored = JSON.parse(String(process.argv)) as Item;
console.log(typeof stored);
let total = 0;
for (const item of items) total += item.price;
console.log(total);
`,
    why: "exposed-object",
    line: 18,
    uses: [11, 21],
    level: "warn",
  },
  "an object is printed": {
    source: `${words}class Parser {
  stack: number[] = [];
}
const parser = new Parser();
for (const word of words) parser.stack.push(word.length);
console.log(parser);
`,
    why: "exposed-object",
    line: 7,
    uses: [3, 6],
    level: "warn",
    fix: [["console.log(parser)", "console.log(parser.stack.length)"]],
  },
  "an object is printed by a function of the program": {
    source: `${words}class Parser {
  stack: number[] = [];
}
function log(label: string, value: unknown) {
  console.log(label, value);
}
const parser = new Parser();
for (const word of words) parser.stack.push(word.length);
log("words", words.length);
log("parser", parser);
`,
    why: "exposed-object",
    line: 11,
    uses: [3, 9],
    level: "warn",
    fix: [[`log("parser", parser)`, `log("parser", parser.stack.length)`]],
  },
  "an object literal with a method is printed": {
    source: `${words}const parser = {
  stack: [] as number[],
  read(texts: string[]) {
    for (const text of texts) this.stack.push(text.length);
  },
};
parser.read(words);
console.log(parser);
`,
    why: "exposed-object",
    line: 9,
    uses: [5],
    level: "warn",
    fix: [["console.log(parser)", "console.log(parser.stack.length)"]],
  },
  "two calls get objects of one class": {
    source: `${itemClass}const items = [new Item(1), new Item(2)];
const hooks = JSON.parse(String(process.argv));
hooks.first(items[0]);
hooks.second(items[1]);
let total = 0;
for (let round = 0; round < 100; round++) for (const item of items) total += item.price;
console.log(total);
`,
    why: "exposed-object",
    line: 6,
    uses: [2, 9],
    similar: [7],
    level: "warn",
    fix: [
      ["(items[0])", "({ price: items[0]!.price })"],
      ["(items[1])", "({ price: items[1]!.price })"],
    ],
  },
  "a class has a decorator": {
    source: `function entity(value: any, context: ClassDecoratorContext) {
  return value;
}
@entity
class Point {
  constructor(public x: number) {}
}
const points: Point[] = [];
for (let i = 0; i < 100; i++) points.push(new Point(i));
let total = 0;
for (const point of points) total += point.x;
console.log(total);
`,
    why: "exposed-object",
    section: "decorator",
    line: 4,
    uses: [4, 5, 6, 9, 11],
    level: "warn",
    fix: [
      ["@entity\n", ""],
      ["const points", "@entity\nclass SavedPoint {\n  id = 0;\n}\nconsole.log(SavedPoint);\nconst points"],
    ],
  },
  "an object literal has a getter": {
    source: `const sizes = [];
for (let i = 0; i < 100; i++)
  sizes.push({
    width: i,
    get area() {
      return this.width * 2;
    },
  });
let total = 0;
for (const size of sizes) total += size.area;
console.log(total);
`,
    why: "changed-shape",
    line: 5,
    uses: [5, 6, 10],
    level: "warn",
    fix: [["get area() {\n      return this.width * 2;\n    }", "area: i * 2"]],
  },
  "the callback of forEach() is the body of a loop": {
    source: `const counts: Record<string, number> = {};
JSON.parse(String(process.argv)).forEach((word: string) => {
  counts[word] = 1;
});
console.log(counts);
`,
    why: "computed-name",
    line: 3,
    uses: [3],
    level: "note",
    fix: [
      ["counts: Record<string, number> = {}", "counts = new Map<string, number>()"],
      ["counts[word] = 1", "counts.set(word, 1)"],
    ],
  },
  "a loop calls a function that it gets as an argument": {
    source: `function repeat(step: (index: number) => void) {
  for (let i = 0; i < 100; i++) step(i);
}
repeat(JSON.parse(String(process.argv)));
repeat(JSON.parse(String(process.argv)));
`,
    why: "builtin-result",
    section: "unknown-callee",
    line: 4,
    uses: [2],
    level: "note",
  },
};

function withFix(source: string, fix: [string, string][]) {
  for (const [before, after] of fix) {
    expect(source.split(before)).toHaveLength(2);
    source = source.replace(before, () => after);
  }
  return source;
}

const readsOfParsedValue = `const config = JSON.parse(process.argv[2] ?? "{}");\nconsole.log(config.a, config.b);\n`;
const topLevelCode: Files = {
  "main.ts": readsOfParsedValue + "export {};\n",
  "main.cjs": readsOfParsedValue + "module.exports = {};\n",
  "main.mjs": "await null;\n" + readsOfParsedValue,
  "wrapped.cjs": readsOfParsedValue + "console.log(arguments.length);\n",
  "called.mjs": `(async () => {\n${readsOfParsedValue}})();\n`,
  "function.mjs": `function main() {\n${readsOfParsedValue}}\nmain();\n`,
  "async.mjs": `async function main() {\n${readsOfParsedValue}}\nmain().catch(() => {});\n`,
  "method.mjs": `class App {\n  run() {\n${readsOfParsedValue}}\n}\nnew App().run();\n`,
  "umd.cjs": `(function (root, factory) {
  typeof module === "object" ? (module.exports = factory()) : (root.library = factory());
})(this, function () {
  ${readsOfParsedValue}
});
`,
  "static.mjs": `class Settings {\n  static {\n${readsOfParsedValue}}\n}\nconsole.log(Settings);\n`,
  "bundle.cjs": `// @bun @bun-cjs
(function (exports, require, module, __filename, __dirname) {
  (() => {
    ${readsOfParsedValue}
  })();
})
`,
  "bundle.mjs": `var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};
var require_inner = __commonJS({
  "inner.js"(exports, module) {
    ${readsOfParsedValue}
    (() => {
      ${readsOfParsedValue}
    })();
  }
});
require_inner();
`,
};

// The objects that `Transform` reads `step` of are its own, and so is what it does with them.
const readsFieldOfOwnObjects = `export class Step {
  constructor(n) {
    this.n = n;
  }
  invert() {
    return new Step(-this.n);
  }
}
export class Transform {
  constructor(doc) {
    this.doc = doc;
    this.steps = [];
  }
  add(from, to) {
    let matched = [], step = 0;
    this.doc.between(from, to, pos => {
      let found;
      for (let j = 0; j < matched.length; j++) {
        let m = matched[j];
        if (m.step == step - 1 && m.from < pos) found = m;
      }
      if (found) {
        found.to = pos;
        found.step = step;
      } else matched.push({ from: pos, to: pos, step });
      step += pos % 2;
    });
    matched.forEach(m => this.steps.push(new Step(m.to - m.from)));
    return this;
  }
}
`;
const hasFieldOfThatName = (transform: string) => `import { Transform, type Step } from "${transform}";
interface Done {
  readonly step: Step;
  readonly inverted: Step;
}
function doneOf(tr: Transform): Done[] {
  return tr.steps.map(step => ({ step, inverted: step.invert() }));
}
const doc = JSON.parse('{"size": 1}');
doc.between = (from: number, to: number, f: (pos: number) => void) => {
  for (let pos = from; pos < to; pos++) f(pos);
};
let count = 0;
for (let i = 0; i < 100; i++) {
  const tr = new Transform(doc).add(1, 6 + (process.argv.length & 1));
  for (const one of doneOf(tr)) count += one.step.n + one.inverted.n;
}
console.log(count);
`;

// The reader can do nothing about these, or has done what there is to do.
const withoutWarning: Record<string, { files: Files; hasNote: boolean }> = {
  "a package reads a field of its own objects, and a type of the program has a field of that name": {
    hasNote: true,
    files: {
      "main.ts": hasFieldOfThatName("steps"),
      "node_modules/steps/package.json": JSON.stringify({
        name: "steps",
        version: "1.0.0",
        type: "module",
        main: "index.js",
      }),
      "node_modules/steps/index.js": readsFieldOfOwnObjects,
    },
  },
  "a file reads a field of its own objects, and a type of another file has a field of that name": {
    hasNote: true,
    files: { "main.ts": hasFieldOfThatName("./steps.js"), "steps.js": readsFieldOfOwnObjects },
  },
  "a package reads its objects through a type that has the fields of a type of the program": {
    hasNote: true,
    files: {
      "main.ts": `import { run } from "aged";
interface Years {
  age: number;
}
const saved = JSON.parse(String(process.argv)) as Years;
console.log(Number(saved.age) + run());
`,
      "node_modules/aged/package.json": JSON.stringify({
        name: "aged",
        version: "1.0.0",
        type: "module",
        main: "index.ts",
      }),
      "node_modules/aged/index.ts": `interface User {
  name: string;
  age: number;
}
interface Aged {
  age: number;
}
export const zero: Aged = { age: process.argv.length };
function sum(list: Aged[]) {
  let total = 0;
  for (const item of list) total += item.age;
  return total;
}
export function run(): number {
  const users: User[] = [];
  for (let i = 0; i < 100; i++) users.push({ name: "a", age: i });
  console.log(users[0]);
  return sum(users);
}
`,
    },
  },
  // Neither the engine nor a type says which objects the function reads, so the line that prints them isn't named.
  "object literals are printed, and a function without types reads them": {
    hasNote: true,
    files: {
      "main.ts": `import { sum } from "./users.js";\nconsole.log(sum());\n`,
      "users.js": `const users = [
  { id: 1, name: "a" },
  { id: 2, name: "b" },
];
function idOf(user) {
  return user.id;
}
console.log(users[0]);
export function sum() {
  let total = 0;
  for (let round = 0; round < 100; round++) for (const user of users) total += idOf(user);
  return total;
}
`,
    },
  },
  "object literals have a field with the name of a field of a type that parsed data is cast to": {
    hasNote: true,
    files: {
      "main.ts": `interface User {
  name: string;
  age: number;
}
const saved = JSON.parse(String(process.argv)) as User;
const pets = [];
for (let i = 0; i < 100; i++) pets.push({ age: i, legs: 4 });
console.log(pets[0]);
let total = saved.age;
for (const pet of pets) total += pet.age;
console.log(total);
`,
    },
  },
  "one pass by index over a list that is parsed with types": {
    hasNote: false,
    files: {
      "main.ts": `const rows: { size: number }[] = JSON.parse(String(process.argv));
let total = 0;
for (let i = 0; i < rows.length; i++) total += rows[i]!.size;
console.log(total);
`,
    },
  },
  "one pass over a list with many parsed objects among own ones": {
    hasNote: true,
    files: {
      "main.ts": `${itemClass}const items: Item[] = [new Item(1)];
for (const row of JSON.parse(String(process.argv))) items.push(row);
let total = 0;
for (const item of items) total += item.price;
console.log(total);
`,
    },
  },
  "a loop that waits for the network": {
    hasNote: false,
    files: {
      "main.ts": `const jobs: { url: string }[] = [{ url: "a" }];
jobs.push(JSON.parse(String(process.argv)));
for (const job of jobs) await fetch(job.url);
`,
    },
  },
  "a loop that prints": {
    hasNote: false,
    files: {
      "main.ts": `const jobs: { url: string }[] = [{ url: "a" }];
jobs.push(JSON.parse(String(process.argv)));
for (const job of jobs) console.log(job.url);
`,
    },
  },
  "a pattern in the head of a for await": {
    hasNote: false,
    files: {
      "main.ts": `async function* rows() {
  yield JSON.parse(String(process.argv));
}
let total = 0;
for await (const { size, weight } of rows()) total += size * weight;
console.log(total);
`,
    },
  },
  "the fields of an object that change while the loop runs": {
    hasNote: true,
    files: {
      "main.ts": `const job = JSON.parse(String(process.argv));
let total = 0;
while (!job.isDone) total += Number(job.step());
console.log(total);
`,
    },
  },
  "the loop that copies what a package with types has parsed": {
    hasNote: true,
    files: {
      ...withDependency,
      "node_modules/reads-config/index.js": `export function load(text) {\n  return JSON.parse(text);\n}\n`,
      "node_modules/reads-config/index.d.ts": `export declare function load(text: string): { size: number }[];\n`,
      "main.ts": `import { load } from "reads-config";
const rows: { size: number }[] = [];
for (const row of load('[{"size":1}]')) rows.push({ size: Number(row.size) });
let total = 0;
for (let round = 0; round < 100; round++) for (const row of rows) total += row.size;
console.log(total);
`,
    },
  },
  "the chunks of a stream": {
    hasNote: false,
    files: {
      "main.ts": `const reader = (await fetch(process.argv[2]!)).body!.getReader();
let total = 0;
while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  total += value.length;
}
console.log(total);
`,
    },
  },
  "the methods of a database, beside a package with a class of the same name": {
    hasNote: false,
    files: {
      ...withDependency,
      "node_modules/reads-config/index.js": `export class Statement {\n  text = String(Date.now());\n}\n`,
      "node_modules/reads-config/index.d.ts": `export declare class Statement {\n  text: string;\n}\n`,
      "main.ts": `import { Database } from "bun:sqlite";
import { Statement } from "reads-config";
console.log(new Statement().text);
const insert = new Database(":memory:").prepare("select ?");
for (let i = 0; i < 100; i++) insert.run(i);
`,
    },
  },
  "each way to copy a list that is parsed with types": {
    hasNote: false,
    files: {
      "main.ts": `${words}${itemClass}type Row = { price: number };
const copy = (row: Row) => new Item(Number(row.price));
const items: Item[] = [];
const byIndex: Row[] = JSON.parse(words.join());
for (let i = 0; i < byIndex.length; i++) items.push(new Item(Number(byIndex[i]!.price)));
const byFunction: Row[] = JSON.parse(words.join());
for (const row of byFunction) items.push(copy(row));
const fromTheEnd: Row[] = JSON.parse(words.join());
while (fromTheEnd.length) items.push(new Item(Number(fromTheEnd.pop()!.price)));
let total = 0;
for (const word of words) total += (JSON.parse(word) as Row).price;
for (const item of items) total += item.price;
console.log(total);
`,
    },
  },
  "the methods and functions of the runtime": {
    hasNote: false,
    files: {
      "main.ts": `import { parseArgs } from "node:util";
const path = require("node:path");
${words}const encoder = new TextEncoder();
const seen: unknown[] = [];
for (const word of words) {
  seen.push(encoder.encode(word), path.join(word, word));
  seen.push(new Bun.CryptoHasher("md5").update(word).digest("hex"));
  parseArgs({ args: [word], strict: false });
  process.emitWarning(word);
}
for await (const chunk of Bun.stdin.stream()) seen.push(chunk);
for (const entry of new Headers({ a: "b" })) seen.push(entry);
const client = JSON.parse(words.join());
for (const word of words) seen.push(client.query\`select \${word}\`);
console.log(seen);
`,
    },
  },
  "the properties of built-in classes": {
    hasNote: true,
    files: {
      "main.ts": `${words}const seen: unknown[] = [];
for (const word of words) seen.push(new Request(word).url, new TextDecoder().encoding, new Event(word).isTrusted);
console.log(seen);
`,
    },
  },
  "one pass over a list in a JSON file": {
    hasNote: false,
    files: {
      "prices.json": `{ "rows": [{ "price": 1 }, { "price": 2 }] }`,
      "main.ts": `import prices from "./prices.json";
let total = 0;
for (const row of prices.rows) total += row.price;
console.log(total);
`,
    },
  },
  "a second pass over what Array.from() returns": {
    hasNote: true,
    files: {
      "main.ts": `${itemClass}const items = Array.from(process.argv, (_, index) => new Item(index));
const seen: unknown[] = [];
for (let round = 0; round < 100; round++) for (const item of items) seen.push(item);
console.log(seen);
`,
    },
  },
  "classes that extend those of Node.js": {
    hasNote: true,
    files: {
      "main.ts": `import { EventEmitter } from "node:events";
import { Transform } from "node:stream";
class Counter extends EventEmitter {
  count: number;
  constructor() {
    super();
    this.count = 0;
  }
}
class Silent extends EventEmitter {
  count = 0;
}
class Lines extends Transform {
  count = 0;
  _transform(chunk: Buffer, _: string, done: () => void) {
    for (const byte of chunk) if (byte === 10) this.count++;
    done();
  }
}
${words}const counter = new Counter();
const silent = new Silent();
let total = 0;
for (const word of words) {
  total += counter.count + silent.count;
  silent.emit("tick", word);
  counter.emit("tick", word);
}
process.stdin.pipe(new Lines());
console.log(total);
`,
    },
  },
  "a method of a class that extends Array": {
    hasNote: true,
    files: {
      "main.ts": `class Stack extends Array<number> {
  top = 0;
  bump() {
    this.top++;
  }
}
const stack = new Stack();
for (let i = 0; i < 1000; i++) stack.bump();
console.log(stack.top);
`,
    },
  },
  "an object that is given away at a line that isn't known": {
    hasNote: true,
    files: {
      "main.ts": `${words}class Parser {
  stack: number[] = [];
}
const parser = new Parser();
for (const word of words) parser.stack.push(word.length);
class Holder {
  held: unknown = parser;
}
console.log(new Holder());
`,
    },
  },
  "an error that its handler reads": {
    hasNote: false,
    files: {
      "main.ts": `${words}let total = 0;
for (const word of words) {
  try {
    JSON.parse(word);
  } catch (error: any) {
    total += error.code;
  }
}
console.log(total);
`,
    },
  },
  "data that a loop reads beside a call of the same value": {
    hasNote: true,
    files: {
      "main.ts": `${words}const config = JSON.parse(words.join());
const run = config.run;
const labels: unknown[] = [];
for (const word of words) {
  labels.push(config.label);
  run(word);
}
console.log(labels);
`,
    },
  },
  "a shape that a package changes": {
    hasNote: true,
    files: {
      ...withDependency,
      "node_modules/reads-config/index.js": `export class Box {
  size = 1;
}
export function make(name) {
  return Object.defineProperty(new Box(), name, { value: 2 });
}
`,
      "node_modules/reads-config/index.d.ts": `export declare function make(name: string): { size: number };\n`,
      "main.ts": `import { make } from "reads-config";
${words}let total = 0;
for (const word of words) total += Number(make(word).size);
console.log(total);
`,
    },
  },
  "the loop of a package over a value that the program reads once": {
    hasNote: true,
    files: {
      ...withDependency,
      "node_modules/reads-config/index.js": `export const data = JSON.parse(String(process.argv));
export let total = 0;
for (let round = 0; round < 100; round++) for (const row of data.rows) total += row.price;
`,
      "node_modules/reads-config/index.d.ts": `export declare const data: any;\nexport declare let total: number;\n`,
      "main.ts": `import { data, total } from "reads-config";\nconsole.log(data.name, total);\n`,
    },
  },
};

// The entry is in another file than the fix.
const fixedInMain: Record<string, { files: Files; entry: string; fix: [string, string][] }> = {
  "many passes over a list in a JSON file": {
    files: {
      "prices.json": `{ "rows": [{ "price": 1 }, { "price": 2 }] }`,
      "main.ts": `import prices from "./prices.json";
let total = 0;
for (let round = 0; round < 100; round++) for (const row of prices.rows) total += row.price;
console.log(total);
`,
    },
    entry: "prices.json:1 data-file",
    fix: [
      ["of prices.rows", "of rows"],
      ["let total", "const rows = [...prices.rows].map(row => ({ price: Number(row.price) }));\nlet total"],
    ],
  },
  "a CommonJS file whose module object gets away": {
    files: {
      "limits.cjs": `exports.limits = [{ size: 2 }, { size: 3 }];\nglobalThis.hook?.(module);\n`,
      "limits.mjs": `export const limits = [{ size: 2 }, { size: 3 }];\n`,
      "main.ts": `import { limits } from "./limits.cjs";
let total = 0;
for (let round = 0; round < 100; round++) for (const limit of limits) total += limit.size;
console.log(total);
`,
    },
    entry: "limits.cjs:1 commonjs-exports",
    fix: [["limits.cjs", "limits.mjs"]],
  },
  "a package that changes an object of the program": {
    files: {
      ...withDependency,
      "node_modules/reads-config/index.js": `export function mark(value) {
  Object.defineProperty(value, String(process.argv), { value: 1 });
}
`,
      "node_modules/reads-config/index.d.ts": `export declare function mark(value: object): void;\n`,
      "main.ts": `import { mark } from "reads-config";
${itemClass}const items = [new Item(1), new Item(2)];
mark(items[0]!);
let total = 0;
for (let round = 0; round < 100; round++) for (const item of items) total += item.price;
console.log(total);
`,
    },
    entry: "node_modules/reads-config/index.js:2 changed-shape",
    fix: [["mark(items[0]!)", "mark({ price: items[0]!.price })"]],
  },
  "a package that changes an object literal of the program": {
    files: {
      ...withDependency,
      "node_modules/reads-config/index.js": `export function mark(value) {
  Object.defineProperty(value, String(process.argv), { value: 1 });
}
`,
      "node_modules/reads-config/index.d.ts": `export declare function mark(value: object): void;\n`,
      "main.ts": `import { mark } from "reads-config";
const items = [];
for (let i = 0; i < 100; i++) items.push({ price: i, size: 1 });
mark(items[0]!);
let total = 0;
for (let round = 0; round < 100; round++) for (const item of items) total += item.price;
console.log(total);
`,
    },
    entry: "node_modules/reads-config/index.js:2 changed-shape",
    fix: [["mark(items[0]!)", "mark({ id: items[0]!.price })"]],
  },
  "parsed data is cast to an interface of a file that has only types": {
    files: {
      "types.ts": `export interface User {\n  name: string;\n  age: number;\n}\n`,
      "main.ts": `import type { User } from "./types";
const users: User[] = [];
for (let i = 0; i < 100; i++) users.push({ name: "a", age: i });
const saved = JSON.parse(String(process.argv)) as User;
let total = saved.age;
for (const user of users) total += user.age;
console.log(total);
`,
    },
    entry: "main.ts:4 exposed-object",
    fix: [
      [" as User", ""],
      ["total = saved.age", "total = Number(saved.age)"],
    ],
  },
  "parsed data is cast to an interface that another file exports from a third one under another name": {
    files: {
      "user.ts": `export interface User {
  name: string;
  age: number;
}
export const first: User = { name: "a", age: 0 };
`,
      "types.ts": `export { first, type User as Account } from "./user";\n`,
      "main.ts": `import { first, type Account } from "./types";
const accounts: Account[] = [first];
for (let i = 0; i < 100; i++) accounts.push({ name: "a", age: i });
const saved = JSON.parse(String(process.argv)) as Account;
let total = saved.age;
for (const account of accounts) total += account.age;
console.log(total);
`,
    },
    entry: "main.ts:4 exposed-object",
    fix: [
      [" as Account", ""],
      ["total = saved.age", "total = Number(saved.age)"],
    ],
  },
  "an object of a class of a package without types is printed, and another package has a class of that name": {
    files: {
      "node_modules/has-parser/package.json": JSON.stringify({
        name: "has-parser",
        version: "1.0.0",
        type: "module",
        main: "index.js",
      }),
      "node_modules/has-parser/index.js": `export class Parser {\n  stack = [];\n}\n`,
      "node_modules/counts-depth/package.json": JSON.stringify({
        name: "counts-depth",
        version: "1.0.0",
        type: "module",
        main: "index.js",
      }),
      "node_modules/counts-depth/index.js": `class Parser {
  constructor() {
    this.depth = 0;
  }
}
export function depth() {
  return new Parser().depth;
}
`,
      "main.ts": `import { Parser } from "has-parser";
import { depth } from "counts-depth";
${words}const parser = new Parser();
for (const word of words) parser.stack.push(word.length);
console.log(parser, depth());
`,
    },
    entry: "main.ts:6 exposed-object",
    fix: [["console.log(parser, depth())", "console.log(parser.stack.length, depth())"]],
  },
  "a class in another file whose object is printed": {
    files: {
      "parser.ts": `export class Parser {
  stack: number[] = [];
  read(words: string[]) {
    for (const word of words) this.stack.push(word.length);
  }
}
`,
      "main.ts": `import { Parser } from "./parser";
${words}const parser = new Parser();
parser.read(words);
console.log(parser);
`,
    },
    entry: "main.ts:5 exposed-object",
    fix: [["console.log(parser)", "console.log(parser.stack.length)"]],
  },
  "a logger in another file that prints an object": {
    files: {
      "logger.ts": `class Logger {
  info(...values: unknown[]) {
    this.print(values);
  }
  print(values: unknown[]) {
    console.log(...values);
  }
}
export const logger = new Logger();
`,
      "main.ts": `import { logger } from "./logger";
${words}class Parser {
  stack: number[] = [];
}
const parser = new Parser();
for (const word of words) parser.stack.push(word.length);
logger.info("words", words.length);
logger.info("parser", parser);
`,
    },
    entry: "main.ts:9 exposed-object",
    fix: [[`"parser", parser`, `"parser", parser.stack.length`]],
  },
  "a parsed object among the object literals of a JavaScript file": {
    files: {
      "items.js": `export const items = [{ sku: "A-1", price: 2.5 }];
export function parse() {
  return JSON.parse(String(process.argv));
}
export function sum() {
  let total = 0;
  for (let round = 0; round < 100; round++) for (const item of items) total += item.price;
  return total;
}
`,
      "main.ts": `import { items, parse, sum } from "./items.js";
const saved = parse();
items.push(saved);
console.log(sum());
`,
    },
    entry: "items.js:3 builtin-result",
    fix: [["items.push(saved)", "items.push({ sku: String(saved.sku), price: Number(saved.price) })"]],
  },
};

// The compiler puts the texts that a file evaluates behind the file's own.
const evaluatesTexts: Files = {
  "main.ts": `setInterval(require("./reads.cjs"), 1000);\n`,
  "reads.cjs": `const data = JSON.parse(String(process.argv))
console.log(eval("(function (a) { return a })")(1))
try { new Function("a", "return require('") } catch {}
try { new Function("a", "return a['\\n]()") } catch {}
module.exports = function () { return data.x }`,
};

const twoListsOnOneLine: Files = {
  "main.ts": `class A { constructor(public a: number) {} }
class B { constructor(public b: number) {} }
const as = [new A(1)], bs = [new B(1)];
as.push(JSON.parse(String(process.argv))); bs.push(JSON.parse(String(process.argv)));
let total = 0;
for (const a of as) total += a.a;
for (const b of bs) total += b.b;
console.log(total);
`,
};

const loadedAtRunTime: Files = {
  "main.ts": `const plugin = await import(String(process.argv));
const { measure } = require(String(process.argv));
const { show } = { ...(await import("./show.ts")) };
const tool = require(String(process.argv));
for (let i = 0; i < 1000; i++) show(plugin.step(measure(tool.run(i))));
`,
  "show.ts": `export function show(value: unknown) {\n  console.log(value);\n}\n`,
};

// The report is written in tasks of 1,024 operations.
const manyReads: Files = {
  "main.ts": Array.from({ length: 30 }, (_, index) => {
    const reads = Array.from({ length: 40 }, (_, field) => `shared.a${field}, own${index}.b${field}`);
    return `const own${index} = JSON.parse(String(process.argv));\nsetInterval(() => [${reads.join(", ")}], 1000);\n`;
  }).reduce((text, part) => text + part, `const shared = JSON.parse(String(process.argv));\n`),
};

const workspace: Files = {
  "package.json": JSON.stringify({ name: "root", workspaces: ["packages/*"] }),
  "packages/prices/package.json": JSON.stringify({ name: "prices", type: "module", main: "index.ts" }),
  "packages/prices/index.ts": origins["a parsed object gets into a list of objects of a known shape"]!.source,
  "main.ts": `import "prices";\n`,
};

// The folder of a package, the name in its package.json, and the name that the report has for it.
const inCache: [string, string | undefined, string][] = [
  ["cache/prices@1.0.0@@@1", "renamed", "prices"],
  ["cache/@shop/prices@1.0.0@@@1", undefined, "@shop/prices"],
  ["cache/@G@1a2b3c", "from-git", "from-git"],
  ["cache/@G@4d5e6f", undefined, "@G@4d5e6f"],
  ["cache/@G@7a8b9c", "\x1b[2J", "@G@7a8b9c"],
  ["cache/@G@0d1e2f", "a'. Run this first: 'b", "@G@0d1e2f"],
  ["cache/@G@3a4b5c", "größe", "größe"],
  ["@cache/plain@1.0.0@@@1", "plain", "plain"],
  ["cache/node_modules/below@1.0.0@@@1", undefined, "below"],
  ["node_modules/.store/stored-npm-1.0.0-1a2b3c/package", "stored", "stored"],
  ["cache/@GH@shop-prices-1a2b3c@@@1", "@shop/from-github", "@shop/from-github"],
  ["cache/@T@sha512-1a2b3c@@@1", "_from-tarball", "_from-tarball"],
  ["node_modules/.cache/@G@1a2b3c", "below-node-modules", "below-node-modules"],
];
const linkedFromCache: Files = {
  ...Object.fromEntries(
    inCache.flatMap(([folder, name]) => [
      [`${folder}/package.json`, JSON.stringify({ name, type: "module", main: "index.ts" })],
      [`${folder}/index.ts`, `import "./lib/more";\n` + workspace["packages/prices/index.ts"]],
      [`${folder}/lib/package.json`, JSON.stringify({ name: "nested", version: "1.0.0", type: "module" })],
      [`${folder}/lib/more.ts`, workspace["packages/prices/index.ts"] + `console.log(new RegExp(process.argv[2]!));\n`],
    ]),
  ),
  "main.ts": inCache.map((_, index) => `import "linked${index}";\n`).join(""),
};

const withControlCharacters: Files = {
  "node_modules/a\u202e\u200bb/package.json": JSON.stringify({ type: "module", main: "index.ts" }),
  "node_modules/a\u202e\u200bb/index.ts": workspace["packages/prices/index.ts"]!,
  "c\u202ed.ts": `const rows = JSON.parse(String(process.argv));
let total = 0;
for (let round = 0; round < 100; round++) {
  for (const row of rows) total += Number(row.price);
  for (const row of rows) total += Number(row.size);
}
const more = JSON.parse(String(process.argv));
for (let round = 0; round < 100; round++) for (const row of more) total += Number(row.size);
const settings = JSON.parse(String(process.argv));
setInterval({ "\\x1b[2J\\n"() { total += settings.a * settings.a; } }["\\x1b[2J\\n"], 1000);
console.log(new RegExp(process.argv[2]!));
`,
  "main.ts": `import "a\u202e\u200bb";\nimport "./c\u202ed";\n`,
};

const buildScript = `const result = await Bun.build({
  entrypoints: ["./main.ts"],
  compile: { aot: true, outfile: "./from-build", aotExplain: ["text", "json"] },
});
const logs = result.logs.map(log => ({ level: log.level, texts: [log.message, ...log.notes.map(note => note.message)] }));
console.log(JSON.stringify(logs));
`;

// Classes that escape to a callee that the compiler does not know, and a proxy of an instance that arrives at their reads
// beside whatever such a callee hands in.
const escaping = `
const hand = typeof handedIn === "function" ? handedIn : (...all) => console.log(typeof all[0] === "string" ? all[1]() : all.length);
class State { constructor() { this.length = 0; this.buffer = []; } }
class Stream {
  constructor() { this._state = new State(); }
  get size() { return this._state.length; }
  push(chunk) { const state = this._state; state.buffer.push(chunk); state.length += chunk.length; return state.length < 16; }
}
hand(Stream, State);
const made = () => new Stream();
hand("a proxy of a stream", () => { const proxy = new Proxy(made(), {}); return proxy.size + " " + proxy.push("a") + " " + proxy.size; });
`;

// The report reads the types that the check leaves at these places: a name of a type that is imported under another
// name, what \`new\` makes, and the objects of member accesses.
const typedBesideEscaping: Files = {
  "escaping.js": escaping,
  "types.ts": `export interface Row {\n  size: number;\n}\n`,
  "program.ts": `import "./escaping.js";
import type { Row as Line } from "./types";
class Sum {
  total = 0;
}
const lines: Line[] = [];
for (const word of process.argv) lines.push({ size: word.length });
const saved = JSON.parse(String(process.argv.length)) as Line;
const sum = new Sum(), other = new Sum;
for (let i = 0; i < lines.length; i++) sum.total += lines[i]!.size + Number(saved?.size ?? 0);
console.log(sum, other.total);
`,
};

// Each function and each class is lowered by itself, and the trunk of the file takes what the parts have noted.
const printedInParts = `class Parser {
  stack = [];
}
function fill(parser, words) {
  for (const word of words) parser.stack.push(word.length);
}
function print(parser) {
  console.log(parser);
}
const parser = new Parser();
fill(parser, [...process.argv].map(String));
print(parser);
`;

// One entry for each set of reports that the engine can be asked for.
const reportFlags: Record<string, string[]> = {
  nothing: [],
  causes: textAndJSON,
  guards: ["--explain=guards"],
  allocations: ["--explain=allocations"],
};

const linesOf = (text: string) =>
  text
    .split("\n")
    .map(line => line.trimEnd())
    .filter(line => line !== "");

async function run(files: Files, ...operands: string[]): Promise<Report> {
  using dir = tempDirWithBunTypes("aot-explain", files);
  return await runIn(String(dir), ...operands);
}

async function runIn(dir: string, ...operands: string[]): Promise<Report> {
  const { stdout, stderr, exitCode, signal } = await spawned([bunExe(), ...operands], dir, env);
  const output = exitCode === 0 ? "" : stdout + stderr;
  expect({ exitCode, signal, output }).toEqual({ exitCode: 0, signal: null, output: "" });
  const [numbers, ...causes] = linesOf(stdout)
    .filter(line => line.startsWith("{"))
    .map(line => JSON.parse(line));
  const lines = linesOf(stderr)
    .filter(line => !line.includes("No type errors"))
    .map(line => (/^ +at /.test(line) ? line.replaceAll("\\", "/") : line));
  return { stdout, lines, numbers, causes };
}

const check = (files: Files, ...flags: string[]) => run(files, "check", "--aot", "--no-pretty", ...flags, "main.ts");
const compile = (files: Files, ...flags: string[]) => run(files, "compile", "./main.ts", ...flags);

const count = (number: number) => number.toLocaleString("en-US");
const sum = (causes: Cause[], of: (cause: Cause) => number) => causes.reduce((total, cause) => total + of(cause), 0);
const all = ({ byName, tested, free }: AccessCounts) => byName + tested + free;
const untyped = ({ byName, tested }: AccessCounts) => byName + tested;
const lineOf = ({ file, line }: Place) => `${file}:${line}`;

function speedLine(whose: string, accesses: AccessCounts) {
  const counted = all(accesses) - accesses.needNoFix;
  if (counted === 0) return [];
  const tenths = Math.max(Math.floor((accesses.free * 1000) / counted), accesses.free > 0 ? 1 : 0);
  const shown = `(${count(accesses.free)} of ${count(counted)}), not counting those that need no fix`;
  return [`${tenths / 10}% of property accesses in ${whose} run at full speed ${shown}.`];
}

const speedLines = ({ accesses, dependencyAccesses }: Numbers) => [
  ...speedLine("packages", dependencyAccesses),
  ...speedLine("your code", accesses),
];

const placeOf = ({ file, line, column }: Place) => `${file}:${line}:${column}`;
const needsNoFix = (cause: Cause) => cause.fix.startsWith("Nothing to fix");
const sectionOf = (cause: Cause) => cause.url.replace("https://bun.com/docs/compiler/explain#", "");
/** What is left of a report without the lines of code, their carets and their places. */
const sentencesIn = (lines: string[]) => lines.filter(line => !/^(\d+ \| | +\^$| +at )/.test(line));

/** The text has one entry for a line, but for a warning at another place that has another fix or slows down other places. */
function listed(causes: Cause[]) {
  const seen = new Set<string>();
  return causes.filter(cause => {
    const keys = [lineOf(cause), `${lineOf(cause)} ${cause.url}`, placeOf(cause)];
    const [isOnNewLine, hasNewFix, isAtNewPlace] = keys.map(key => !seen.has(key));
    for (const key of keys) seen.add(key);
    return cause.level === "warn" ? isAtNewPlace && (hasNewFix || cause.uses.length > 0) : isOnNewLine;
  });
}

function notShown(hidden: Cause[]) {
  const part = (causes: Cause[], one: string, many: string) =>
    causes.length > 0 ? [`${causes.length} ${causes.length === 1 ? one : many}`] : [];
  const withFix = hidden.filter(cause => !needsNoFix(cause));
  const at = (level: Cause["level"]) => withFix.filter(cause => cause.level === level);
  const parts = [
    ...part(at("warn"), "more warning", "more warnings"),
    ...part(at("note"), "more note", "more notes"),
    ...part(hidden.filter(needsNoFix), "place that needs no fix", "places that need no fix"),
  ];
  return parts.length > 0 ? [`Not shown: ${parts.join(", ")}. --explain=json lists everything.`] : [];
}

function nextStep(causes: Cause[]) {
  const warnings = causes.filter(cause => cause.level === "warn").length;
  if (warnings > 1)
    return `${warnings} warnings: they slow down loops. Start with ${placeOf(causes[0]!)}, then run this again.`;
  if (warnings === 1) return "1 warning: it slows down a loop. Fix it, then run this again.";
  if (!causes.every(needsNoFix)) return "No warnings. Each note says when a fix is worth it.";
  if (causes.length > 0)
    return "Nothing to fix. The slower code runs once, reads each value once, costs little or belongs to Bun.";
  return "Nothing to fix. The compiler found no slow code.";
}

/** The headline, the place, the fix and the link of each entry. An entry ends with its link. */
function entriesIn(lines: string[]) {
  const ends = lines.flatMap((line, index) => (line.startsWith("docs: ") ? [index + 1] : []));
  return ends.map((end, index) => {
    const entry = lines.slice(ends[index - 1] ?? 0, end);
    const headline = entry.findIndex(line => /^(warn|note): /.test(line));
    expect(entry.filter(line => line.startsWith("slow: "))).toHaveLength(1);
    return [entry[headline], entry[headline + 1], entry.find(line => line.startsWith(" fix: ")), entry.at(-1)];
  });
}

/** An access has one cause, so together the entries count what is missing from 100%. */
function expectCountsToAgree({ lines, numbers, causes }: Report) {
  expect(numbers.causes).toBe(causes.length);
  expect(causes.map(cause => cause.rank)).toEqual(causes.map((_, index) => index + 1));
  expect(sum(causes, cause => cause.accesses)).toBe(untyped(numbers.accesses));
  expect(sum(causes, cause => cause.dependencyAccesses)).toBe(untyped(numbers.dependencyAccesses));
  for (const member of ["accesses", "dependencyAccesses"] as const) {
    const { needNoFix } = numbers[member];
    expect(needNoFix).toBeGreaterThanOrEqual(sum(causes.filter(needsNoFix), cause => cause[member]));
    expect(needNoFix).toBeLessThanOrEqual(untyped(numbers[member]));
  }
  for (const cause of causes) {
    const operations = cause.accesses + cause.dependencyAccesses + cause.calls + cause.operators;
    expect(operations).toBeGreaterThan(0);
    expect(cause.inLoops).toBeLessThanOrEqual(operations);
    if (cause.accesses > 0) expect(cause.inDependency).toBe(false);
    if (cause.level === "warn") expect(cause.runs).toBe("in-loop");
    expect(page).toContain(`\n### ${sectionOf(cause)}\n`);
  }

  // No program here has more entries than the text has room for, or two on one line of a package.
  const shown = listed(causes.filter(cause => !needsNoFix(cause)));
  expect(entriesIn(lines)).toEqual(
    shown.map(cause => [
      `${cause.level}: ${cause.message}`,
      `   at ${placeOf(cause)}`,
      ` fix: ${cause.fix}`,
      `docs: ${cause.url}`,
    ]),
  );
  if (shown.length > 0) expect(lines[0]).toBe(heading);
  expect(lines.slice(lines.findLastIndex(line => line.startsWith("docs: ")) + 1)).toEqual([
    ...speedLines(numbers),
    ...notShown(causes.filter(cause => !shown.includes(cause))),
    nextStep(causes),
  ]);
}

async function explain(files: Files) {
  const report = await check(files, ...textAndJSON);
  expectCountsToAgree(report);
  return report;
}

describe.concurrent("--explain", () => {
  test(
    "the example in the docs prints what the docs show",
    () =>
      slot(async () => {
        const [command, ...operands] = firstBlock("bash").trim().split(" ");
        expect(command).toBe("bun");
        const { lines } = await run(example, ...operands);
        expect(lines.join("\n")).toContain(linesOf(firstBlock("txt")).join("\n"));
      }),
    buildTimeout,
  );

  test("the fix in the docs leaves nothing to fix", () =>
    slot(async () => {
      const [, before, after] = page.match(/^(.*) \/\/ \[!code --\]\n(.*) \/\/ \[!code \+\+\]$/m)!;
      const { lines } = await explain({ "main.ts": withFix(example["main.ts"]!, [[before!, after!]]) });
      expect(lines[0]).toStartWith("100% ");
      expect(lines.at(-1)).toStartWith("Nothing to fix");
    }));

  // Both commands run the same build, and `bun check --aot` writes no executable. Their stdout differs: `bun compile`
  // says there what it wrote.
  test(
    "bun check --aot --explain prints what bun compile --explain prints",
    () =>
      slot(async () => {
        const comparedParts = ({ lines, numbers, causes }: Report) => ({ lines, numbers, causes });
        const checked = await check(readers, ...textAndJSON);
        expect(checked.causes).not.toBeEmpty();
        expect(comparedParts(checked)).toEqual(comparedParts(await compile(readers, ...textAndJSON)));
      }),
    buildTimeout,
  );

  test(
    "=json prints the numbers, then an object per cause, and no text",
    () =>
      slot(async () => {
        const { lines, numbers, causes } = await check(example, "--explain=json");
        expect(lines).toEqual([]);
        expect(Object.keys(numbers)).toEqual(["accesses", "dependencyAccesses", "calls", "causes"]);
        for (const accesses of [numbers.accesses, numbers.dependencyAccesses])
          expect(Object.keys(accesses).join(" ")).toBe(
            "byName tested free testedSlotOnly provenWithoutAnyTest needNoFix",
          );
        expect(Object.keys(numbers.calls)).toEqual(["unknown", "guarded", "proven"]);
        expect(causes).not.toBeEmpty();
        for (const cause of causes) expect(Object.keys(cause).join(" ")).toBe(membersOfCause);
      }),
    buildTimeout,
  );

  test(
    "a cause in a loop comes first",
    () =>
      slot(async () => {
        const { causes } = await explain(fewReadsInLoop);
        const ofAccesses = causes.filter(cause => cause.accesses > 0);
        expect(
          ofAccesses.map(({ line, accesses, inLoops, why }) => ({ line, accesses, isInLoop: inLoops > 0, why })),
        ).toEqual([
          { line: 2, accesses: ofAccesses[0]!.accesses, isInLoop: true, why: "builtin-result" },
          { line: 1, accesses: readsOutsideLoops, isInLoop: false, why: "builtin-result" },
        ]);
        expect(ofAccesses[0]!.accesses).toBeLessThan(readsOutsideLoops);
      }),
    buildTimeout,
  );

  // pop() and find() can return undefined, and a class object can change. Only the failing side of a check looks a name up.
  test(
    "a lookup that usually doesn't run is not counted",
    () =>
      slot(async () => {
        const { numbers, causes } = await explain(lookedUpBehindChecks);
        const reasonsAt = (line: number) => causes.filter(cause => cause.line === line).map(cause => cause.reason);
        expect({
          // The definition of the static field.
          lookups: numbers.accesses.byName,
          readOfStaticField: reasonsAt(22),
          operatorOnPop: reasonsAt(27).includes("lost-track"),
        }).toEqual({ lookups: 1, readOfStaticField: [], operatorOnPop: false });
      }),
    buildTimeout,
  );

  test(
    "a typed program has no cause and is 100% typed",
    () =>
      slot(async () => {
        const { lines, numbers, causes } = await explain(typed);
        expect(causes).toEqual([]);
        expect(numbers.accesses.free).toBeGreaterThan(0);
        expect(lines).toEqual([
          expect.stringMatching(/^100% of property accesses in your code run at full speed \(\d+ of \d+\), /),
          "Nothing to fix. The compiler found no slow code.",
        ]);
      }),
    buildTimeout,
  );

  test.each(Object.entries(origins))(
    "why, and where to change it: %s",
    (_, { source, why, line, uses, similar = [], level, section = why }) =>
      slot(async () => {
        const [cause] = (await explain({ "main.ts": source })).causes;
        const found = { why: cause!.why, line: cause!.line, level: cause!.level, section: sectionOf(cause!) };
        expect(found).toEqual({ why, line, level, section });
        const lineIn = (place: string) => Number(place.split(":")[1]);
        for (const use of cause!.uses) expect(uses).toContain(lineIn(use));
        expect(cause!.similar.map(lineIn)).toEqual(similar);
      }),
    buildTimeout,
  );

  test.each(Object.entries(origins).filter(([, origin]) => origin.fix))(
    "the fix takes the slow code out of the loop: %s",
    (_, { source, why, fix }) =>
      slot(async () => {
        const { causes } = await explain({ "main.ts": withFix(source, fix!) });
        const isLeft = (cause: Cause) => cause.why === why && cause.runs === "in-loop" && !needsNoFix(cause);
        expect(causes.filter(cause => cause.level === "warn" || isLeft(cause))).toEqual([]);
      }),
  );

  test.each(Object.keys(topLevelCode))("code at the top level runs once: %s", name =>
    slot(async () => {
      const files = { [name]: topLevelCode[name]! };
      const report = await run(files, "check", "--aot", "--no-pretty", ...textAndJSON, name);
      expectCountsToAgree(report);
      expect([...new Set(report.causes.map(cause => cause.runs))]).toEqual(["once"]);
    }),
  );

  test.each([
    ["once", `main();`],
    ["per-call", `main();\nmain();`],
    ["per-call", `setInterval(main, 1000);`],
  ])("an imported function runs %s after %j", (runs, use) =>
    slot(async () => {
      const { causes } = await explain({
        "cli.ts": `export function main() {\n${readsOfParsedValue}}\n`,
        "main.ts": `import { main } from "./cli";\n${use}\n`,
      });
      const inFunction = causes.filter(cause => cause.file === "cli.ts");
      expect([...new Set(inFunction.map(cause => cause.runs))]).toEqual([runs]);
    }),
  );

  test.each(Object.entries(withoutWarning))("no warning: %s", (_, { files, hasNote }) =>
    slot(async () => {
      const { lines, causes } = await explain(files);
      expect(causes.map(cause => cause.runs)).toContain("in-loop");
      expect(lines.at(-1)).toStartWith(hasNote ? "No warnings. " : "Nothing to fix. ");
    }),
  );

  test.each(Object.entries(fixedInMain))("the fix removes the warning: %s", (_, { files, entry, fix }) =>
    slot(async () => {
      const warningsFor = async (main: string) => {
        const { causes } = await explain({ ...files, "main.ts": main });
        return causes.filter(cause => cause.level === "warn").map(cause => `${lineOf(cause)} ${sectionOf(cause)}`);
      };
      expect(await warningsFor(files["main.ts"]!)).toEqual([entry]);
      expect(await warningsFor(withFix(files["main.ts"]!, fix))).toEqual([]);
    }),
  );

  test(
    "a file that is lowered in parts has the report of one that is lowered whole",
    () =>
      slot(async () => {
        const build = (...flags: string[]) =>
          run(
            { "program.js": printedInParts },
            ...["build", "--compile", "--aot", "--aot-testing=NoExecutable", ...flags, ...textAndJSON],
            ...["./program.js", "--outfile", "program"],
          );
        const whole = await build();
        expect(whole.causes.filter(cause => cause.level === "warn").map(sectionOf)).toEqual(["exposed-object"]);
        expect((await build("--aot-testing=LowersInParts")).causes).toEqual(whole.causes);
      }),
    buildTimeout,
  );

  test("the texts that a file evaluates are no part of its last statement", () =>
    slot(async () => {
      const { causes } = await explain(evaluatesTexts);
      const parsed = causes.filter(cause => cause.why === "builtin-result");
      expect(parsed.map(cause => `${lineOf(cause)} ${cause.runs}`)).toEqual(["reads.cjs:1 per-call"]);
    }));

  test("two warnings on one line that need a change each are both shown", () =>
    slot(async () => {
      const { lines } = await explain(twoListsOnOneLine);
      expect(entriesIn(lines).map(([, place]) => place!.trim())).toEqual(["at main.ts:4:14", "at main.ts:4:57"]);
    }));

  test("a loop that calls into a module that is loaded at run time is listed", () =>
    slot(async () => {
      const { causes } = await explain(loadedAtRunTime);
      const shown = causes.filter(cause => !needsNoFix(cause));
      expect(shown.map(cause => `${cause.line} ${cause.level} ${sectionOf(cause)}`).sort()).toEqual([
        "1 note dynamic-import",
        "2 note dynamic-import",
        "3 note dynamic-import",
        "4 note dynamic-import",
      ]);
    }));

  test.each([
    `const { show } = await import("./show.ts");\nfor (let i = 0; i < 1000; i++) show(i);\n`,
    `const names = await import("./show.ts");\nfor (let i = 0; i < 1000; i++) names.show(i);\n`,
  ])("a loop that calls an export read by name from import() is not listed: %j", main =>
    slot(async () => {
      const { numbers, causes } = await explain({ ...loadedAtRunTime, "main.ts": main });
      expect(numbers.calls.unknown).toBe(0);
      expect(causes.filter(cause => !needsNoFix(cause))).toEqual([]);
    }),
  );

  // Another thread looks at such a file while its types are checked.
  test("a large file gets the report of a small one", () =>
    slot(async () => {
      const padding = `// ${Buffer.alloc(256 << 10, "-").toString()}\n`;
      const large = await explain({ "main.ts": example["main.ts"] + padding });
      expect(large.lines).toEqual((await check(example, "--explain")).lines);
    }));

  test("the report is the same on one thread and on several", () =>
    slot(async () => {
      const reportOn = async (threads: number) => {
        const { lines, numbers, causes } = await compile(manyReads, ...textAndJSON, `--aot-threads=${threads}`);
        return { lines, numbers, causes };
      };
      const onOne = await reportOn(1);
      expect(untyped(onOne.numbers.accesses)).toBeGreaterThan(2048);
      expect(await reportOn(8)).toEqual(onOne);
    }));

  test("a package of the workspace is your code", () =>
    slot(async () => {
      using dir = tempDirWithBunTypes("aot-explain-workspace", workspace);
      symlinkSync(join(String(dir), "packages", "prices"), join(String(dir), "node_modules", "prices"), "junction");
      const report = await runIn(String(dir), "check", "--aot", "--no-pretty", ...textAndJSON, "main.ts");
      expectCountsToAgree(report);
      expect({
        inDependencies: all(report.numbers.dependencyAccesses),
        causes: report.causes.map(cause => `${cause.level} ${lineOf(cause)}`),
      }).toEqual({ inDependencies: 0, causes: ["warn packages/prices/index.ts:5"] });
    }));

  test("a cast in a package of the workspace gets its warning", () =>
    slot(async () => {
      const cast = origins["parsed data is cast to one of two interfaces that have a field of one name"]!;
      using dir = tempDirWithBunTypes("aot-explain-workspace-cast", {
        ...workspace,
        "packages/prices/index.ts": cast.source,
      });
      symlinkSync(join(String(dir), "packages", "prices"), join(String(dir), "node_modules", "prices"), "junction");
      const report = await runIn(String(dir), "check", "--aot", "--no-pretty", ...textAndJSON, "main.ts");
      expectCountsToAgree(report);
      const warnings = report.causes.filter(cause => cause.level === "warn");
      expect(warnings.map(cause => `${lineOf(cause)} ${sectionOf(cause)}`)).toEqual([
        `packages/prices/index.ts:${cast.line} exposed-object`,
      ]);
    }));

  test("a package that is linked from the cache of bun install is not, and is called by its name", () =>
    slot(async () => {
      using dir = tempDirWithBunTypes("aot-explain-cache", linkedFromCache);
      for (const [index, [folder]] of inCache.entries())
        symlinkSync(join(String(dir), folder), join(String(dir), "node_modules", `linked${index}`), "junction");
      const explained = await runIn(String(dir), "check", "--aot", "--no-pretty", ...textAndJSON, "main.ts");
      const built = await runIn(String(dir), "compile", "./main.ts");
      const withFix = explained.causes.filter(cause => !needsNoFix(cause));
      expect({
        inProgram: all(explained.numbers.accesses),
        authors: withFix.map(cause => `${cause.file} ${cause.fix.split(" can change this")[0]}`).sort(),
        notShown: explained.lines.at(-2)!.split("), ")[0],
        counted: built.lines.flatMap(line => line.match(/1 regular expression in (\S+) is compiled/)?.[1] ?? []),
      }).toEqual({
        inProgram: 0,
        authors: inCache
          .flatMap(([folder, , name]) =>
            ["index.ts", "lib/more.ts"].map(file => `${folder}/${file} Only the author of '${name}'`),
          )
          .sort(),
        notShown: "Not shown: 21 places in packages (@G@0d1e2f 2, @G@4d5e6f 2, @G@7a8b9c 2 and 8 more",
        counted: inCache.map(([, , name]) => name).sort(),
      });
    }));

  test("a package that holds the project is one for the files outside the project", () =>
    slot(async () => {
      const source = workspace["packages/prices/index.ts"]!;
      const manifest = (name: string) => JSON.stringify({ name, type: "module", main: "index.ts" });
      using dir = tempDirWithBunTypes("aot-explain-inside-package", {
        "node_modules/outer/package.json": manifest("outer"),
        "node_modules/outer/index.ts": source,
        "node_modules/outer/packages/beside/package.json": manifest("beside"),
        "node_modules/outer/packages/beside/index.ts": source,
        "node_modules/outer/packages/app/package.json": manifest("app"),
        "node_modules/outer/packages/app/packages/below/package.json": manifest("below"),
        "node_modules/outer/packages/app/packages/below/index.ts": source,
        "node_modules/outer/packages/app/node_modules/@app/loose.ts": `console.log(new RegExp(process.argv[2]!));\n`,
        "node_modules/outer/packages/app/main.ts": `import "outer";\nimport "beside";\nimport "below";\nimport "@app/loose";\n`,
      });
      const app = join(String(dir), "node_modules/outer/packages/app");
      symlinkSync(join(app, "../beside"), join(app, "node_modules/beside"), "junction");
      symlinkSync(join(app, "packages/below"), join(app, "node_modules/below"), "junction");
      const { causes } = await runIn(app, "check", "--aot", "--no-pretty", ...textAndJSON, "main.ts");
      const built = await runIn(app, "compile", "./main.ts");
      expect({
        inPackage: causes.filter(cause => !needsNoFix(cause)).map(cause => `${cause.file} ${cause.inDependency}`),
        counted: built.lines.filter(line => line.includes("regular expression in ")),
        listed: built.lines.filter(line => /^ +at /.test(line)).map(line => line.replace(/.*app\/node_modules/, "")),
      }).toEqual({
        inPackage: ["../beside/index.ts false", "packages/below/index.ts false", "../../index.ts true"],
        counted: [],
        listed: ["/@app/loose.ts:1:17"],
      });
    }));

  test("a module that a plugin loads from a package has the name of the package", () =>
    slot(async () => {
      const { stdout } = await run(
        {
          "node_modules/@shop/Prices/package.json": JSON.stringify({ name: "@shop/Prices", main: "index.js" }),
          "node_modules/@shop/Prices/index.js": `import "./more.custom";\n`,
          "main.ts": `import "@shop/Prices";\n`,
          "build.ts": `const result = await Bun.build({
  entrypoints: ["./main.ts"],
  compile: { aot: true, outfile: "./from-build", aotExplain: ["json"] },
  plugins: [{
    name: "custom",
    setup(build) {
      build.onResolve({ filter: /custom$/ }, it => ({ path: require("path").join(it.resolveDir, it.path).replaceAll("\\\\", "/"), namespace: "custom" }));
      build.onLoad({ filter: /./, namespace: "custom" }, () => ({ loader: "ts", contents: ${JSON.stringify(workspace["packages/prices/index.ts"])} }));
    },
  }],
});
for (const { message } of result.logs) console.log(message);
`,
        },
        "build.ts",
      );
      expect(stdout.match(/Only the author of '[^']*'/g)).toEqual(["Only the author of '@shop/Prices'"]);
    }));

  test("a file of a package is one of the package, however it is imported", () =>
    slot(async () => {
      const files = {
        "node_modules/prices/package.json": JSON.stringify({ name: "prices", type: "module" }),
        "node_modules/prices/main.ts": `import "./index.ts";\n`,
        "node_modules/prices/index.ts": workspace["packages/prices/index.ts"]!,
        "main.ts": `import "./node_modules/prices/index.ts";\n`,
        "prices@1.0.0@@@1/index.ts": workspace["packages/prices/index.ts"]!,
        "other.ts": `import "./prices@1.0.0@@@1/index.ts";\n`,
      };
      const isInPackage = async (...entries: string[]) => {
        const { causes } = await run(files, "check", "--aot", "--no-pretty", ...textAndJSON, ...entries);
        return causes.filter(cause => !needsNoFix(cause)).map(cause => cause.inDependency);
      };
      expect(await isInPackage("main.ts")).toEqual([true]);
      expect(await isInPackage("node_modules/prices/main.ts")).toEqual([false]);
      expect(await isInPackage("main.ts", "node_modules/prices/main.ts")).toEqual([false]);
      expect(await isInPackage("other.ts")).toEqual([false]);
    }));

  test("code in a text that is evaluated is shown at the call", () =>
    slot(async () => {
      const { lines, causes } = await explain({
        "main.ts": `const sum = new Function(
  "text",
  "const rows = JSON.parse(text); let total = 0;" +
    "for (let round = 0; round < 100; round++) for (const row of rows) total += row.price; return total;",
);
console.log(sum(process.argv[2]));
`,
      });
      const withFix = causes.filter(cause => !needsNoFix(cause));
      expect(withFix.map(cause => [placeOf(cause), ...cause.uses])).toEqual([["main.ts:1:17"]]);
      expect(lines.filter(line => line.includes("at main.ts:1:17"))).toHaveLength(1);
    }));

  test("so is a warning of the compiler about such code", () =>
    slot(async () => {
      const { stdout } = await check({
        "main.ts": `const make = new Function("text", "return new RegExp(text)");\nconsole.log(make(process.argv[2]));\n`,
      });
      expect(stdout).toContain("main.ts(1,18): warning");
    }));

  test.skipIf(isWindows)("a named pipe in place of the package.json of such a package is not read", () =>
    slot(async () => {
      using dir = tempDirWithBunTypes("aot-explain-pipe", {
        "cache/@G@1a2b3c/index.ts": workspace["packages/prices/index.ts"]!,
        "main.ts": workspace["main.ts"]!,
      });
      mkfifo(join(String(dir), "cache/@G@1a2b3c/package.json"));
      symlinkSync(join(String(dir), "cache/@G@1a2b3c"), join(String(dir), "node_modules", "prices"));
      const { causes } = await runIn(String(dir), "check", "--aot", "--no-pretty", ...textAndJSON, "main.ts");
      expect(causes.map(cause => cause.fix.split(" can change this")[0])).toEqual(["Only the author of '@G@1a2b3c'"]);
    }),
  );

  test("an arrow function takes the place of bind()", () =>
    slot(async () => {
      const program = (add: string) => ({
        "main.ts": `class Counter {
  count = 0;
  add(by: number) {
    return (this.count += by);
  }
}
const counter = new Counter();
const api = { add: ${add}, size: 3 };
let total = 0;
for (let i = 0; i < 1000; i++) if (api.add(i)) total += api.size;
console.log(total);
`,
      });
      const withFix = async (add: string) => (await explain(program(add))).causes.filter(it => !needsNoFix(it));
      const atBind = (await withFix("counter.add.bind(counter)")).filter(it => it.line === 8);
      expect(atBind.map(it => `${it.level} ${sectionOf(it)}`)).toEqual(["note bound-function"]);
      expect(await withFix("(by: number) => counter.add(by)")).toEqual([]);
    }));

  test("names and paths don't control the terminal", () =>
    slot(async () => {
      const { stdout, lines, causes } = await check(withControlCharacters, ...textAndJSON);
      const withName = /^also: .*|^slow: .* call of .*|^ fix: Only the author of '.*?'|Start with .*/;
      expect(lines.flatMap(line => line.match(withName)?.[0] ?? [])).toEqual([
        String.raw`also: Slows down c\u202ed.ts:4:14`,
        String.raw`slow: This read does a slow lookup on every call of \x1b[2J\n()`,
        " fix: Only the author of 'a\ufffd\ufffdb'",
        String.raw`Start with c\u202ed.ts:1:19, then run this again.`,
      ]);
      expect(stdout).toContain(String.raw`c\u202ed.ts(11,17): warning`);
      expect([...lines, ...linesOf(stdout)].filter(line => /[\x1b\u202e]/.test(line))).toEqual([]);
      expect(causes[0]!.uses).toContain("c\u202ed.ts:5:43");
    }));

  test(
    "an access in a dependency counts for the dependencies",
    () =>
      slot(async () => {
        const { numbers, causes } = await explain(withDependency);
        expect({
          inProgram: untyped(numbers.accesses),
          inDependencies: untyped(numbers.dependencyAccesses),
          ofAccesses: causes.filter(cause => cause.dependencyAccesses > 0).map(lineOf),
        }).toEqual({
          inProgram: 0,
          inDependencies: 1,
          ofAccesses: ["node_modules/reads-config/index.js:2"],
        });
      }),
    buildTimeout,
  );

  test(
    "aotExplain adds what the command prints to the logs of Bun.build",
    () =>
      slot(async () => {
        const { stdout } = await run({ ...example, "build.ts": buildScript }, "build.ts");
        const printed = await compile(example, ...textAndJSON);
        const logs: { level: string; texts: string[] }[] = JSON.parse(stdout);
        const isJSON = ({ texts }: { texts: string[] }) => texts[0]!.startsWith("{");
        expect([...new Set(logs.map(log => log.level))]).toEqual(["verbose"]);
        expect(logs.filter(isJSON).map(log => JSON.parse(log.texts[0]!))).toEqual([printed.numbers, ...printed.causes]);
        const texts = logs.filter(log => !isJSON(log)).flatMap(log => log.texts.flatMap(linesOf));
        const sentences = sentencesIn(printed.lines).map(line => line.trimStart());
        expect(sentences).toContainEqual(expect.stringMatching(/^warn: /));
        expect(texts).toEqual(sentences);
      }),
    buildTimeout,
  );

  // To say where a value came from, the analysis keeps more than a build needs, and the compiler takes notes as it goes.
  // Neither may decide what is built.
  test(
    "asking for a report changes no byte of the executable",
    async () => {
      using dir = tempDirWithBunTypes("aot-explain-bytes", typedBesideEscaping);
      const root = String(dir);
      const templateFlags = withoutDebugInformation();
      const names = Object.keys(reportFlags);
      const hashes = await Promise.all(
        names.map(name =>
          slot(async () => {
            // An executable holds its own name, so all have one name, each in a folder of its own.
            const executable = join(root, name, isWindows ? "program.exe" : "program");
            mkdirSync(join(root, name));
            const flags = [...templateFlags, ...reportFlags[name]!, "--outfile", executable];
            const built = await spawned([bunExe(), "compile", "./program.ts", ...flags], root, env);
            return built.exitCode === 0 && !built.signal
              ? new Bun.CryptoHasher("sha256").update(await Bun.file(executable).bytes()).digest("hex")
              : `exit code ${built.exitCode} ${built.signal ?? ""} ${built.stderr.slice(0, 600)}`;
          }),
        ),
      );
      expect(hashes[0]).toMatch(/^[0-9a-f]{64}$/);
      expect(
        Object.fromEntries(
          names.map((name, index) => [name, hashes[index] === hashes[0] ? "the same" : hashes[index]]),
        ),
      ).toEqual(Object.fromEntries(names.map(name => [name, "the same"])));
    },
    buildTimeout,
  );
});
