// `bun compile --explain`, `bun check --aot --explain` and `aotExplain` give one report. Its text, its JSON and its closing
// lines say the same, an entry stands at the line that an untyped value comes from, and asking for it changes nothing of
// what is built. The wording of single entries is tested beside the code that writes it: src/aot/report.
import { expect } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir, tempDirWithBunTypes } from "harness";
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
const manyItems = `${itemClass}const all: Item[] = [];\nfor (let i = 0; i < 100; i++) all.push(new Item(i));\n`;
const manyPasses = `let total = 0;
for (let round = 0; round < 100; round++) for (const item of all) total += item.price;
console.log(total);
`;
const unseen = (name: string) => `const ${name} = JSON.parse(String(process.argv));\n`;
const copyOfParsedList = (name: string, type: string, copy: string): Origin["fix"] => [
  [
    `${name} = JSON.parse(String(process.argv));`,
    `${name}: ${type}[] = [];\nfor (const item of JSON.parse(String(process.argv))) ${name}.push(${copy});`,
  ],
];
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
  "a bound method of a Set in a field": {
    source: `const seen = new Set<number>([1]);
const api = { has: seen.has.bind(seen), size: 3 };
let total = 0;
for (let i = 0; i < 100; i++) if (api.has(i)) total += api.size;
console.log(total);
`,
    why: "builtin-result",
    section: "bound-function",
    line: 2,
    uses: [2, 4],
    level: "warn",
    fix: [["seen.has.bind(seen)", "(id: number) => seen.has(id)"]],
  },
  "a bound built-in function in a field of a class": {
    source: `class Api {
  abs = Math.abs.bind(Math);
}
const api = new Api();
let total = 0;
for (let i = 0; i < 100; i++) total += api.abs(i) > 3 ? 1 : 0;
console.log(total);
`,
    why: "builtin-result",
    section: "bound-function",
    line: 2,
    uses: [2, 6],
    level: "warn",
    fix: [["Math.abs.bind(Math)", "(value: number) => Math.abs(value)"]],
  },
  "a bound method in a variable": {
    source: `const seen = new Set<number>([1]);
const has = seen.has.bind(seen);
let total = 0;
for (let i = 0; i < 100; i++) if (has(i)) total++;
console.log(total);
`,
    why: "builtin-result",
    section: "bound-function",
    line: 2,
    uses: [2, 4],
    level: "warn",
    fix: [["seen.has.bind(seen)", "(id: number) => seen.has(id)"]],
  },
  "a bound method of a Map in a variable that may change": {
    source: `const sizes = new Map<number, number>([[1, 2]]);
let get = sizes.get.bind(sizes);
if (process.argv.length > 99) get = () => 0;
let total = 0;
for (let i = 0; i < 100; i++) total += get(i) ?? 0;
console.log(total);
`,
    why: "builtin-result",
    section: "bound-function",
    line: 2,
    uses: [2, 5],
    level: "warn",
    fix: [["sizes.get.bind(sizes)", "(id: number) => sizes.get(id)"]],
  },
  "a bound method that an array method calls": {
    source: `const seen = new Set<number>([1]);
const ids: number[] = [];
for (let i = 0; i < 100; i++) ids.push(i);
const has = seen.has.bind(seen);
let total = 0;
for (let round = 0; round < 100; round++) total += ids.filter(has).length;
console.log(total);
`,
    why: "builtin-result",
    section: "bound-function",
    line: 4,
    uses: [4, 6],
    level: "warn",
    fix: [["seen.has.bind(seen)", "(id: number) => seen.has(id)"]],
  },
  "a class binds its own method": {
    source: `class Item {
  constructor(public price: number) {
    this.raise = this.raise.bind(this);
  }
  raise() {
    this.price++;
  }
}
const all: Item[] = [];
for (let i = 0; i < 100; i++) all.push(new Item(i));
setTimeout(all[0]!.raise);
${manyPasses}`,
    why: "builtin-result",
    section: "bound-function",
    line: 3,
    uses: [2, 3, 6, 11, 13],
    level: "warn",
    fix: [
      ["    this.raise = this.raise.bind(this);\n", ""],
      ["  raise() {", "  onRaise = () => this.raise();\n  raise() {"],
      ["all[0]!.raise", "all[0]!.onRaise"],
    ],
  },
  "a function from outside in a field gets the object as this": {
    source: `${unseen("plugin")}class Item {
  run = plugin.run;
  constructor(public price: number) {}
}
const all: Item[] = [];
for (let i = 0; i < 100; i++) all.push(new Item(i));
all[0]!.run();
${manyPasses}`,
    why: "exposed-object",
    line: 8,
    uses: [3, 4, 10],
    level: "warn",
    fix: [["run = plugin.run;", "run = () => plugin.run();"]],
  },
  "an object is given to an EventEmitter": {
    source: `import { EventEmitter } from "node:events";
${manyItems}const bus = new EventEmitter();
for (const item of all) bus.emit("item", item);
${manyPasses}`,
    why: "exposed-object",
    line: 8,
    uses: [3, 10],
    level: "warn",
    fix: [[`"item", item`, `"item", { price: item.price }`]],
  },
  "a loop gives an object to a function that isn't known before it ends": {
    source: `${manyItems}${unseen("report")}let total = 0;
for (let round = 0; round < 100; round++) {
  for (const item of all) {
    total += item.price;
    if (item.price > 90) {
      report(item);
      break;
    }
  }
}
console.log(total);
`,
    why: "exposed-object",
    line: 12,
    uses: [2, 10, 11],
    level: "warn",
    fix: [["report(item)", "report({ price: item.price })"]],
  },
  "a store with a key from outside into an object of a class": {
    source: `${manyItems}function put(item: Item, key: any, value: number) {
  (item as any)[key] = value;
}
put(all[0]!, process.argv[2], 1);
put(all[1]!, process.argv[3], 2);
${manyPasses}`,
    why: "computed-name",
    line: 7,
    uses: [12],
    level: "warn",
    fix: [["(item as any)[key] = value", `if (key === "price") item.price = value`]],
  },
  "a key that String() returns": {
    source: `${manyItems}const key = String(process.argv[2]);
let total = 0;
for (const item of all) if (key in item) total++;
console.log(total);
`,
    why: "computed-name",
    line: 8,
    uses: [],
    level: "note",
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
    fix: [["items.push(row)", "items.push(new Item(Number(row.price)))"]],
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
    level: "warn",
    fix: [[`const { value } = Bun.file("a") as any`, `const value = Number((Bun.file("a") as any).value)`]],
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
    level: "warn",
    fix: [
      ["started = new Date()", "started = Date.now()"],
      ["new Date(word)", "new Date(word).getTime()"],
    ],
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
  "parsed values are added where objects of the program hold them": {
    source: `class Box {
  constructor(public width: any, public height: any) {}
}
const boxes: Box[] = [];
for (const row of JSON.parse(process.argv[2]!)) boxes.push(new Box(row.width, row.height));
let total = 0;
for (let round = 0; round < 100; round++) for (const box of boxes) if (box.width + box.height > round) total++;
console.log(total);
`,
    why: "builtin-result",
    line: 5,
    uses: [5, 7],
    level: "warn",
    fix: [["row.width, row.height", "Number(row.width), Number(row.height)"]],
  },
  "a field for numbers and strings is added up": {
    source: `${words}class Cell {
  constructor(public size: any) {}
}
const cells: Cell[] = [];
for (const word of words) cells.push(new Cell(word.length > 3 ? word.length : word));
let total = 0;
for (let round = 0; round < 100; round++) for (const cell of cells) total += cell.size;
console.log(total);
`,
    why: "",
    section: "lost-track",
    line: 8,
    uses: [],
    level: "warn",
    fix: [["word.length > 3 ? word.length : word", "Number(word.length > 3 ? word.length : word)"]],
  },
  "a number with a fraction is added to a number or a string": {
    source: `${words}const sizeOf = (word: string): any => (word.length > 3 ? word.length : word);
let total = 0;
for (const word of words) if (sizeOf(word) + 0.5 > 4) total++;
console.log(total);
`,
    why: "",
    section: "lost-track",
    line: 4,
    uses: [],
    level: "warn",
    fix: [["sizeOf(word) + 0.5", "Number(sizeOf(word)) + 0.5"]],
  },
  "the items of a spread list are added up": {
    source: `let total = 0;
for (const word of [...process.argv]) total += 1.5 + word.length;
console.log(total);
`,
    why: "property-read",
    line: 2,
    uses: [2],
    level: "warn",
    fix: [
      ["[...process.argv]", "words"],
      [
        "let total",
        "const words: string[] = [];\nfor (const item of process.argv) words.push(String(item));\nlet total",
      ],
    ],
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
    level: "warn",
    fix: [
      ["steps: Record<string, (n: number) => number> = { add: n =>", "steps = { add: (n: number) =>"],
      ["double: n =>", "double: (n: number) =>"],
      ["steps[word]!(total)", `word === "add" ? steps.add(total) : steps.double(total)`],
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
    level: "warn",
    fix: copyOfParsedList("allowed", "number", "Number(item)"),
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
  "a property is deleted by a computed name": {
    source: `${words}const seen: Record<string, number> = {};
for (const word of words) delete seen[word];
console.log(seen);
`,
    why: "changed-shape",
    section: "computed-name",
    line: 3,
    uses: [3],
    level: "warn",
    fix: [
      ["seen: Record<string, number> = {}", "seen = new Map<string, number>()"],
      ["delete seen[word]", "seen.delete(word)"],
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
    level: "warn",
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
  "a parsed list is read many times": {
    source: `const rows = JSON.parse(String(process.argv));
let total = 0;
for (let round = 0; round < 100; round++) for (const row of rows) total += row.size;
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [3],
    level: "warn",
    fix: copyOfParsedList("rows", "{ size: number }", "{ size: Number(item.size) }"),
  },
  "a loop goes through all pairs of a parsed list": {
    source: `const rows = JSON.parse(String(process.argv));
let total = 0;
for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) total += rows[j].size;
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [3],
    level: "warn",
    fix: copyOfParsedList("rows", "{ size: number }", "{ size: Number(item.size) }"),
  },
  "a parsed object is spread on each iteration": {
    source: `const defaults = JSON.parse(String(process.argv));
let total = 0;
for (let id = 0; id < 100; id++) {
  const options = { ...defaults, id };
  total += options.size + options.id;
}
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [4, 5],
    level: "warn",
    fix: [["JSON.parse(String(process.argv))", "{ size: Number(JSON.parse(String(process.argv)).size) }"]],
  },
  "a parsed object is spread on each call of a function that a loop calls": {
    source: `const defaults = JSON.parse(String(process.argv));
function sizeOf(id: number) {
  const options = { ...defaults, id };
  return options.size + options.id;
}
let total = sizeOf(1);
for (let id = 0; id < 100; id++) total += sizeOf(id);
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [3, 4, 6, 7],
    level: "warn",
    fix: [["JSON.parse(String(process.argv))", "{ size: Number(JSON.parse(String(process.argv)).size) }"]],
  },
  "BigInts from outside are compared": {
    source: `const rows = (0, eval)(String(process.argv));
let total = 0;
for (let round = 0; round < 100; round++) for (const row of rows) if (row.size < 3n) total++;
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [3],
    level: "warn",
    fix: [
      [
        "rows = (0, eval)(String(process.argv));",
        "rows: { size: bigint }[] = [];\nfor (const item of (0, eval)(String(process.argv))) rows.push({ size: BigInt(item.size) });",
      ],
    ],
  },
  "a generator that is merged into its loop reads a parsed list": {
    source: `const rows = JSON.parse(String(process.argv));
function* sizes() {
  for (let round = 0; round < 100; round++) for (const row of rows) yield row.size;
}
let total = 0;
for (const size of sizes()) total += size;
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [3, 6],
    level: "warn",
    fix: copyOfParsedList("rows", "{ size: number }", "{ size: Number(item.size) }"),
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
    fix: [
      [".map((row: any) => ({ size: Number(row.size) }))", ""],
      ...copyOfParsedList("rows", "{ size: number }", "{ size: Number(item.size) }")!,
    ],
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
    source: `const step = JSON.parse(String(process.argv));
let total = 0;
JSON.parse(String(process.argv)).forEach((_: unknown, index: number) => {
  total += Number(index) + step;
});
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [4],
    level: "warn",
    fix: [["step = JSON.parse(String(process.argv))", "step = Number(JSON.parse(String(process.argv)))"]],
  },
  "the numbers of a parsed list are added to a field": {
    source: `const values = JSON.parse(String(process.argv));
const sum = { total: 0 };
for (let round = 0; round < 100; round++) for (const value of values) sum.total += value;
console.log(sum.total);
`,
    why: "builtin-result",
    line: 1,
    uses: [3],
    level: "warn",
    fix: copyOfParsedList("values", "number", "Number(item)"),
  },
  "a loop over a parsed list is too long for a version for arrays": {
    source: `const values = JSON.parse(String(process.argv));
let total = 0;
for (let round = 0; round < 100; round++)
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    ${Array.from({ length: 48 }, (_, index) => `total += value + ${index};`).join(" ")}
  }
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [4, 5, 6],
    level: "warn",
    fix: copyOfParsedList("values", "number", "Number(item)"),
  },
  "a parsed field is read in loops in a try block": {
    source: `const config = JSON.parse(String(process.argv));
let total = 0;
try {
  for (let round = 0; round < 100; round++) for (let i = 0; i < 1000; i++) total += i + config.step;
} catch {}
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [4],
    level: "warn",
    fix: [["JSON.parse(String(process.argv))", "{ step: Number(JSON.parse(String(process.argv)).step) }"]],
  },
  "a parsed field is read behind a condition in an inner loop": {
    source: `const config = JSON.parse(String(process.argv));
let total = 0;
for (let round = 0; round < 100; round++) for (let i = 0; i < 1000; i++) if (i % 3) total += i + config.step;
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [3],
    level: "warn",
    fix: [["JSON.parse(String(process.argv))", "{ step: Number(JSON.parse(String(process.argv)).step) }"]],
  },
  "a parsed field is read in a long inner loop, in a file with a long text": {
    source: `const config = JSON.parse(String(process.argv));
let total = 0;
for (let round = 0; round < 100; round++)
  for (let i = 0; i < 1000; i++) {
    ${Array.from({ length: 16 }, (_, index) => `total += i + config.step + ${index};`).join(" ")}
  }
console.log(total, "${Buffer.alloc(100_000, "a")}");
`,
    why: "builtin-result",
    line: 1,
    uses: [5],
    level: "warn",
    fix: [["JSON.parse(String(process.argv))", "{ step: Number(JSON.parse(String(process.argv)).step) }"]],
  },
  "a parsed value is added unless another one is converted": {
    source: `${words}const step = JSON.parse(words.join());
let total = 0;
for (const word of words) total += step ?? +word;
console.log(total);
`,
    why: "builtin-result",
    line: 2,
    uses: [4],
    level: "warn",
    fix: [["JSON.parse(words.join())", "Number(JSON.parse(words.join()))"]],
  },
  "many passes over a parsed table": {
    source: `const table = JSON.parse(String(process.argv));
let total = 0;
for (let round = 0; round < 100; round++) for (const name in table) total += table[name];
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [3],
    level: "warn",
    fix: [
      [
        "let total",
        `const copy: { key: string; value: number }[] = [];
for (const [key, value] of Object.entries(table)) copy.push({ key: String(key), value: Number(value) });
let total`,
      ],
      ["const name in table) total += table[name]", "const entry of copy) total += entry.value + entry.key.length"],
    ],
  },
  "many passes over a parsed list of lists": {
    source: `const grid = JSON.parse(String(process.argv));
let total = 0;
for (let round = 0; round < 100; round++)
  for (let i = 0; i < grid.length; i++) for (let j = 0; j < grid[i].length; j++) total += grid[i][j];
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [4],
    level: "note",
    fix: [
      [
        "grid = JSON.parse(String(process.argv));",
        `grid: number[][] = [];
for (const row of JSON.parse(String(process.argv))) {
  const copy: number[] = [];
  for (const item of row) copy.push(Number(item));
  grid.push(copy);
}`,
      ],
      ["grid[i].length", "grid[i]!.length"],
      ["grid[i][j]", "grid[i]![j]!"],
    ],
  },
  "a function gets the result of map()": {
    source: `${manyItems}const items = all.map(item => new Item(item.price));
function sum(list: Item[]) {
  return list.reduce((total, item) => total + item.price, 0);
}
let total = sum(all);
for (let round = 0; round < 100; round++) total += sum(items);
console.log(total);
`,
    why: "many-functions",
    section: "list-method",
    line: 8,
    uses: [10, 11],
    level: "warn",
    fix: [
      [
        "return list.reduce((total, item) => total + item.price, 0);",
        "let total = 0;\n  for (const item of list) total += item.price;\n  return total;",
      ],
    ],
  },
  "forEach() goes through a parsed list many times": {
    source: `const values = JSON.parse(String(process.argv));
let total = 0;
for (let round = 0; round < 100; round++) values.forEach((value: any) => void (total += value));
console.log(total);
`,
    why: "outside-caller",
    line: 3,
    uses: [3],
    level: "warn",
    fix: [
      ...copyOfParsedList("values", "number", "Number(item)")!,
      ["values.forEach((value: any) => void (total += value))", "for (const value of values) total += value"],
    ],
  },
  "a Map is made of pairs": {
    source: `${manyItems}const byPrice = new Map(all.map(item => [item.price, item]));
let total = 0;
for (let round = 0; round < 100; round++) for (const item of byPrice.values()) total += item.price;
console.log(total);
`,
    why: "other-value",
    line: 5,
    uses: [8],
    level: "warn",
    fix: [
      [
        "new Map(all.map(item => [item.price, item]));",
        "new Map<number, Item>();\nfor (const item of all) byPrice.set(item.price, item);",
      ],
    ],
  },
  "a list comes from flatMap()": {
    source: `${manyItems}const twice = all.flatMap(item => [item, item]);
let total = 0;
for (let round = 0; round < 100; round++) for (const item of twice) total += item.price;
console.log(total);
`,
    why: "other-builtin",
    line: 6,
    uses: [8],
    level: "warn",
    fix: [
      [
        "twice = all.flatMap(item => [item, item]);",
        "twice: Item[] = [];\nfor (const item of all) twice.push(item, item);",
      ],
    ],
  },
  "an object literal has a computed key": {
    source: `${words}const changes = [];
for (const word of words) changes.push({ [word]: 1 });
console.log(changes.length);
`,
    why: "computed-name",
    line: 3,
    uses: [],
    level: "note",
    fix: [["{ [word]: 1 }", "{ key: word, value: 1 }"]],
  },
  "eval() sees a class": {
    source: `${itemClass}function sum() {
  const items = [new Item(1), new Item(2)];
  let total = 0;
  for (let round = 0; round < 100; round++) for (const item of items) total += item.price;
  return total;
}
eval(String(process.argv));
console.log(sum());
`,
    why: "exposed-object",
    line: 10,
    uses: [1, 2, 7, 11],
    level: "warn",
    fix: [["eval(", "(0, eval)("]],
  },
  "eval() sees a list and an object": {
    source: `const sizes: number[] = [];
for (let i = 0; i < 100; i++) sizes.push(i);
const settings = { step: 2 };
eval(String(process.argv));
let total = 0;
for (const size of sizes) total += size + settings.step;
console.log(total);
`,
    why: "exposed-object",
    line: 4,
    uses: [2, 5, 6, 7],
    level: "warn",
    fix: [["eval(", "(0, eval)("]],
  },
  "a class expression has a decorator": {
    source: `function entity(value: any, context: ClassDecoratorContext) {
  return value;
}
const Point =
  @entity
  class {
    constructor(public x: number) {}
  };
const points = [];
for (let i = 0; i < 100; i++) points.push(new Point(i));
let total = 0;
for (const point of points) total += point.x;
console.log(total);
`,
    why: "exposed-object",
    section: "decorator",
    line: 5,
    uses: [4, 5, 6, 7, 10, 12],
    level: "warn",
    fix: [["  @entity\n", ""]],
  },
  "each parsed row meets the rows behind it": {
    source: `${unseen("rows")}let total = 0;
for (let i = 0; i < rows.length; i++) for (const row of rows.slice(i + 1)) total += row.price;
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [3],
    level: "warn",
    fix: copyOfParsedList("rows", "{ price: number }", "{ price: Number(item.price) }"),
  },
  "many passes call a method of the program that has the name of a function that reads a file": {
    source: `${unseen("rows")}const fs = { readFileSync: (total: number) => total + 1 };
let total = 0;
for (let round = 0; round < 100; round++)
  for (const row of rows) {
    total += row.price + row.tax;
    total = fs.readFileSync(total);
  }
console.log(total);
`,
    why: "builtin-result",
    line: 1,
    uses: [5, 6],
    level: "warn",
    fix: copyOfParsedList(
      "rows",
      "{ price: number; tax: number }",
      "{ price: Number(item.price), tax: Number(item.tax) }",
    ),
  },
  "parsed rows are in an array of the program, which a function reads on each pass": {
    source: `${itemClass}const all: Item[] = [];
for (const item of JSON.parse(String(process.argv))) all.push(item);
function sum(items: Item[]) {
  let total = 0;
  for (const item of items) total += item.price;
  return total;
}
let total = 0;
for (let round = 0; round < 100; round++) total = (total + sum(all)) & 1023;
console.log(total);
`,
    why: "builtin-result",
    line: 5,
    uses: [5, 8, 12],
    level: "warn",
    fix: [["all.push(item)", "all.push(new Item(Number(item.price)))"]],
  },
  "a function fills an array with parsed rows in front of many passes": {
    source: `${itemClass}const all: Item[] = [];
function load() {
  for (const item of JSON.parse(String(process.argv))) all.push(item);
}
load();
${manyPasses}`,
    why: "builtin-result",
    line: 6,
    uses: [6, 10],
    level: "warn",
    fix: [["all.push(item)", "all.push(new Item(Number(item.price)))"]],
  },
  "a method fills a field with parsed rows in front of many passes": {
    source: `${itemClass}class Cart {
  items: Item[] = [];
  add(item: Item) {
    this.items.push(item);
  }
}
const cart = new Cart();
for (const item of JSON.parse(String(process.argv))) cart.add(item);
let total = 0;
for (let round = 0; round < 100; round++) for (const item of cart.items) total += item.price;
console.log(total);
`,
    why: "builtin-result",
    line: 11,
    uses: [11, 13],
    level: "warn",
    fix: [["cart.add(item)", "cart.add(new Item(Number(item.price)))"]],
  },
  "a method reads the parsed rows of its object on each pass": {
    source: `${itemClass}class Cart {
  constructor(private items: Item[]) {}
  sum() {
    let total = 0;
    for (const item of this.items) total += item.price;
    return total;
  }
}
const all: Item[] = [];
for (const item of JSON.parse(String(process.argv))) all.push(item);
const cart = new Cart(all);
let total = 0;
for (let round = 0; round < 100; round++) total = (total + cart.sum()) & 1023;
console.log(total);
`,
    why: "builtin-result",
    line: 13,
    uses: [8, 13],
    level: "warn",
    fix: [["all.push(item)", "all.push(new Item(Number(item.price)))"]],
  },
  "a function hands out the same parsed rows on each pass": {
    source: `${itemClass}const all: Item[] = [];
for (const item of JSON.parse(String(process.argv))) all.push(item);
function itemAt(index: number) {
  return all[index]!;
}
let total = 0;
for (let round = 0; round < 100; round++) {
  for (let i = 0; i < all.length; i++) {
    const item = itemAt(i);
    total += item.price;
  }
}
console.log(total);
`,
    why: "builtin-result",
    line: 5,
    uses: [5, 13],
    level: "warn",
    fix: [["all.push(item)", "all.push(new Item(Number(item.price)))"]],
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
  "array-method.ts": `const sizes = Array.from({ length: 100 }, (_, index) => index).map(index => index * 2);\nconsole.log(sizes.length);\nexport {};\n`,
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

const fillsRows = `export const rows: any[] = [];
export function load(text: string) {
  rows.length = 0;
  for (const row of JSON.parse(text)) rows.push(row);
}
`;

const typedRows = `type Row = { price: number; count: number };
const text = JSON.stringify(process.argv.map((word, count) => ({ price: word.length, count })));
`;

// The reader can do nothing about these, or has done what there is to do.
const withoutWarning: Record<string, { files: Files; hasNote: boolean }> = {
  "a loop gives each object that it reads to a function that isn't known": {
    hasNote: true,
    files: {
      "main.ts": `${manyItems}${unseen("report")}let total = 0;
for (const item of all) {
  total += item.price;
  report(item);
}
console.log(total);
`,
    },
  },
  "the same through a function of the program": {
    hasNote: true,
    files: {
      "main.ts": `${manyItems}${unseen("report")}function send(item: Item) {
  report(item);
}
send(all[0]!);
let total = 0;
for (const item of all) {
  total += item.price;
  send(item);
}
console.log(total);
`,
    },
  },
  "a loop calls the function from outside in the field of an object": {
    hasNote: true,
    files: {
      "main.ts": `${unseen("plugin")}const task = { run: plugin.run, size: 3 };
let total = 0;
for (let i = 0; i < 100; i++) if (task.run(i)) total += task.size;
console.log(total);
`,
    },
  },
  "a bound function that the compiler calls directly": {
    hasNote: true,
    files: {
      "main.ts": `function add(this: { base: number }, value: number) {
  return this.base + value;
}
const addBase = add.bind({ base: 3 });
let total = 0;
for (let i = 0; i < 100; i++) total += addBase(i);
console.log(total);
`,
    },
  },
  "a bound function of the runtime": {
    hasNote: true,
    files: {
      "main.ts": `const now = performance.now.bind(performance);
let total = 0;
for (let i = 0; i < 100; i++) if (now()) total++;
console.log(total);
`,
    },
  },
  "a bound method of an object from outside": {
    hasNote: false,
    files: {
      "main.ts": `${unseen("plugin")}const has = plugin.has.bind(plugin);
let total = 0;
for (let i = 0; i < 100; i++) has(i), total++;
console.log(total);
`,
    },
  },
  "a chain of array methods": {
    hasNote: false,
    files: {
      "main.ts": `${manyItems}function sum(list: Item[]) {
  const kept = list.filter(item => item.price > 3);
  return kept.map(item => item.price).reduce((total, price) => total + price, 0);
}
let total = sum(all);
for (let round = 0; round < 100; round++) total += sum(all);
console.log(total);
`,
    },
  },
  "an array method calls a function that takes long": {
    hasNote: true,
    files: {
      "main.ts": `${manyItems}const items = all.map(item => new Item(item.price));
let total = 0;
function add(list: Item[]) {
  list.forEach(item => void (total += item.price.toFixed(2).length));
}
add(all);
for (let round = 0; round < 100; round++) add(items);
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
  "a short loop over a parsed list": {
    hasNote: true,
    files: {
      "main.ts": `const values = JSON.parse(String(process.argv));
let total = 0;
for (let round = 0; round < 100; round++) for (const value of values) total += value;
for (let round = 0; round < 100; round++) for (let i = 0; i < values.length; i++) total += values[i];
console.log(total);
`,
    },
  },
  "a parsed field that is the same on each iteration of an inner loop": {
    hasNote: true,
    files: {
      "main.ts": `const config = JSON.parse(String(process.argv));
let total = 0;
for (let round = 0; round < 100; round++) for (let i = 0; i < 1000; i++) total += i + config.step;
console.log(total);
`,
    },
  },
  "a parsed field is read in front of an inner loop": {
    hasNote: true,
    files: {
      "main.ts": `const config = JSON.parse(String(process.argv));
const rows: number[][] = [];
for (let i = 0; i < 1000; i++) rows.push([i, i + 1]);
let total = 0;
for (const row of rows) {
  const scale = config.scale;
  for (const cell of row) total += cell * scale;
}
console.log(total);
`,
    },
  },
  "a parsed field is read behind a condition in an inner loop over an array": {
    hasNote: true,
    files: {
      "main.ts": `const config = JSON.parse(String(process.argv));
const numbers: number[] = [];
for (let i = 0; i < 1000; i++) numbers.push(i);
let total = 0;
for (let round = 0; round < 100; round++) for (const it of numbers) if (it % 3) total += it + config.step;
console.log(total);
`,
    },
  },
  "a parsed field is read behind a condition, and another one on each iteration of an inner loop": {
    hasNote: true,
    files: {
      "main.ts": `const config = JSON.parse(String(process.argv));
let total = 0;
for (let round = 0; round < 100; round++) for (let i = 0; i < 1000; i++) if (i > config.first) total += config.step;
console.log(total);
`,
    },
  },
  "names are looked up in a parsed table": {
    hasNote: true,
    files: {
      "main.ts": `${words}const sizes = JSON.parse(words.join());
const items = JSON.parse(words.join());
let total = 0;
for (let round = 0; round < 100; round++) {
  for (const word of words) total += sizes[word];
  for (const word of words) total += items[word].price;
  for (let i = 0; i < 100; i++) total += sizes["size" + i];
}
console.log(total);
`,
    },
  },
  "a value is parsed on each iteration": {
    hasNote: false,
    files: {
      "main.ts": `${words}let total = 0;
for (const word of words) total += JSON.parse(word) + word.length;
console.log(total);
`,
    },
  },
  "a handler that only an error of the runtime leads to": {
    hasNote: false,
    files: {
      "main.ts": `${words}const config = JSON.parse(words.join());
let total = 0;
for (const word of words) {
  try {
    JSON.parse(word);
  } catch {
    total += config.step;
  }
}
console.log(total);
`,
    },
  },
  "a file is imported after something else has run": {
    hasNote: true,
    files: {
      "limits.ts": `export const limits = [{ size: Number(process.env.SIZE) }, { size: 3 }];\n`,
      "main.ts": `process.env.SIZE = "2";
const { limits } = await import("./limits.ts");
let total = 0;
for (let round = 0; round < 100; round++) for (const limit of limits) total += limit.size;
console.log(total);
`,
    },
  },
  "a file is imported in front of a re-export": {
    hasNote: true,
    files: {
      "limits.ts": `export const limits = [{ size: Number(process.env.SIZE) }, { size: 3 }];\n`,
      "setup.ts": `process.env.SIZE = "2";\nexport const isSetUp = true;\n`,
      "main.ts": `const { limits } = await import("./limits.ts");
export * from "./setup.ts";
let total = 0;
for (let round = 0; round < 100; round++) for (const limit of limits) total += limit.size;
console.log(total);
`,
    },
  },
  "a function that a loop calls between two waits": {
    hasNote: false,
    files: {
      "main.ts": `const config = JSON.parse(String(process.argv));
let total = 0;
function add(count: number) {
  total += Number(config.step) * count;
}
for (let i = 0; i < 100; i++) {
  add(i);
  await Bun.sleep(10);
}
console.log(total);
`,
    },
  },
  "an index that may come back to an item": {
    hasNote: true,
    files: {
      "main.ts": `const levels = JSON.parse(String(process.argv));
let total = 0;
let level = 0;
for (let score = 0; score < 1000; score++) {
  total += levels[level].bonus;
  if (score % 100 === 0) level++;
}
console.log(total);
`,
    },
  },
  "the keys of a Map": {
    hasNote: true,
    files: {
      "main.ts": `${words}const prices = JSON.parse(words.join());
const counts = new Map<string, number>();
for (const word of words) counts.set(word, word.length);
let total = 0;
for (let round = 0; round < 100; round++) counts.forEach((count, word) => void (total += count * prices[word]));
console.log(total);
`,
    },
  },
  "an object that the loop assigns to": {
    hasNote: true,
    files: {
      "main.ts": `${words}const state = { current: JSON.parse(words.join()), count: 0 };
let total = 0;
for (const word of words) {
  total += Number(state.current.size) * 2;
  [state.current, state.count] = [JSON.parse(word), 1];
}
console.log(total);
`,
    },
  },
  "an operator gets another value on each iteration": {
    hasNote: true,
    files: {
      "main.ts": `${words}class Token {
  constructor(public flags: any) {}
}
const tokens: Token[] = [];
for (const word of words) tokens.push(new Token(word.length > 3 ? word.length : word));
let total = 0;
for (let round = 0; round < 100; round++) for (const token of tokens) if (token.flags & 8) total++;
console.log(total);
`,
    },
  },
  "a sum gets what a function has just returned": {
    hasNote: true,
    files: {
      "main.ts": `${words}const sizeOf = (word: string): any => (word.length > 3 ? word.length : word);
let total = 0;
for (const word of words) total += sizeOf(word);
console.log(total);
`,
    },
  },
  "a field that another file changes while the loop runs": {
    hasNote: true,
    files: {
      "step.ts": `export function step(state: any, word: string) {\n  state.at = word.length > 3 ? word.length : word;\n}\n`,
      "main.ts": `import { step } from "./step";
${words}class State {
  at: any = 0;
}
const start = () => new State();
const state = start();
let total = 0;
for (const word of words) {
  step(state, word);
  if (state.at & 8) total++;
}
console.log(total);
`,
    },
  },
  "one part of a parsed list after the other": {
    hasNote: false,
    files: {
      "main.ts": `${unseen("rows")}let total = 0;
for (let start = 0; start < 900; start += 30) for (let i = start; i < start + 30; i++) total += rows[i].size;
console.log(total);
`,
    },
  },
  "one walk through a parsed tree": {
    hasNote: false,
    files: {
      "main.ts": `${unseen("root")}const stack = [root];
let total = 0;
while (stack.length > 0) {
  const node = stack.pop();
  total += node.size;
  stack.push(...node.children);
}
console.log(total);
`,
    },
  },
  "a window that slides over a parsed list": {
    hasNote: true,
    files: {
      "main.ts": `${unseen("rows")}let total = 0;
for (let start = 0; start < 900; start++) for (let i = start; i < start + 30; i++) total += rows[i].size;
console.log(total);
`,
    },
  },
  "BigInts from outside are added up": {
    hasNote: true,
    files: {
      "main.ts": `const rows = (0, eval)(String(process.argv));
let total = 0n;
for (let round = 0; round < 100; round++) for (const row of rows) total += row.size;
console.log(total);
`,
    },
  },
  "a generator that pauses reads a parsed list": {
    hasNote: true,
    files: {
      "main.ts": `${unseen("rows")}function* sizes() {
  for (let round = 0; round < 100; round++) for (const row of rows) yield row.size;
}
console.log(new Set(sizes()).size);
`,
    },
  },
  "an operator on the result of a bound function that the compiler calls directly": {
    hasNote: true,
    files: {
      "main.ts": `function add(a: number, b: number) {
  return (a + b) & 1;
}
const addThree: any = add.bind(null, 3);
let total = 0;
for (let round = 0; round < 100; round++) for (let i = 0; i < 100; i++) total += addThree(i & 7);
console.log(total);
`,
    },
  },
  "the default exports of modules of Node.js": {
    hasNote: false,
    files: {
      "main.ts": `import assert from "node:assert";
import crypto from "node:crypto";
import url from "node:url";
import util from "node:util";
let total = 0;
for (let i = 0; i < 100; i++) {
  total += util.format("%d", i).length;
  total += crypto.createHash("md5").update(String(i)).digest("hex").length;
  total += url.parse("http://a/" + i).href.length;
  assert.equal(i, i);
}
console.log(total);
`,
    },
  },
  "a class of a package that doesn't always set a field": {
    hasNote: true,
    files: {
      ...withDependency,
      "node_modules/reads-config/index.js": `export class Job {
  constructor(id) {
    if (id % 2) this.result = id;
  }
}
`,
      "jobs.js": `import { Job } from "reads-config";
const jobs = [];
for (let i = 0; i < 100; i++) jobs.push(new Job(i));
export let total = 0;
for (let round = 0; round < 100; round++) for (const job of jobs) total += job.result;
`,
      "node_modules/reads-config/index.d.ts": `export declare const Job: any;\n`,
      "main.ts": `// @ts-ignore\nimport { total } from "./jobs.js";\nconsole.log(total);\n`,
    },
  },
  "the lists that a module returns, which is loaded at run time": {
    hasNote: true,
    files: {
      "main.ts": `const store: any = import.meta.require(process.argv[2]!);
function sizeOf(name: number) {
  let size = 0;
  for (const entry of store.list(name)) size += entry.size;
  return size;
}
let total = sizeOf(1);
for (let i = 0; i < 100; i++) total += sizeOf(i);
console.log(total);
`,
    },
  },
  "values that are compared with ==": {
    hasNote: true,
    files: {
      "main.ts": `${words}const wanted = JSON.parse(words.join());
let total = 0;
for (const word of words) if (word == wanted) total++;
console.log(total);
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
  "parsed rows that are read part by part": {
    hasNote: true,
    files: {
      "main.ts": `${unseen("rows")}let total = 0;
for (let i = 0; i < rows.length; i += 100) for (const row of rows.slice(i, i + 100)) total += row.price;
console.log(total);
`,
    },
  },
  "parsed rows that the keys of another object pick": {
    hasNote: true,
    files: {
      "main.ts": `${unseen("rows")}let total = 0;
for (let round = 0; round < 100; round++) {
  const wanted = JSON.parse(process.argv[round]!);
  for (const key in wanted) total += rows[key].price;
}
console.log(total);
`,
    },
  },
  "an inner loop over parsed rows that can end at its first row": {
    hasNote: true,
    files: {
      "main.ts": `${unseen("rows")}let total = 0;
const count = rows.length;
outer: for (let i = 0; i < count; i++)
  for (let j = i + 1; j < count; j++) {
    const row = rows[j];
    total += row.price;
    if (row.isLast) continue outer;
  }
console.log(total);
`,
    },
  },
  "a loop reads what an array method in a package returns": {
    hasNote: true,
    files: {
      ...withDependency,
      "node_modules/reads-config/index.js": `export function best(list, pick) {\n  return list.reduce(pick);\n}\n`,
      "node_modules/reads-config/index.d.ts": `export declare const best: any;\n`,
      "main.ts": `import { best } from "reads-config";
${manyItems}const kept = all.filter(item => item.price > 1);
let total = 0;
for (let i = 0; i < 100; i++) total += best(kept, (a: Item, b: Item) => (a.price > b.price ? a : b)).price;
console.log(total);
`,
    },
  },
  "lists in a list that get new parsed rows on each pass": {
    hasNote: true,
    files: {
      "main.ts": `${words}const parts: any[][] = [[], []];
let total = 0;
for (const word of words) {
  for (const part of parts) part.length = 0;
  for (const row of JSON.parse(word)) parts[row.kind & 1]!.push(row);
  for (const part of parts) for (const row of part) total += row.price;
}
console.log(total);
`,
    },
  },
  "a list that another file fills with new parsed rows on each pass": {
    hasNote: true,
    files: {
      "rows.ts": fillsRows,
      "main.ts": `import { load as refresh, rows } from "./rows";
${words}let total = 0;
for (const word of words) {
  refresh(word);
  for (const row of rows) total += row.price;
}
console.log(total);
`,
    },
  },
  "one pass over the parsed rows that another file has put into a list": {
    hasNote: true,
    files: {
      "rows.ts": fillsRows,
      "main.ts": `import { load, rows } from "./rows";
load(JSON.stringify(process.argv.map((word, count) => ({ price: word.length, count }))));
let total = 0;
for (const row of rows) total = (total + row.price + row.count) & 1023;
console.log(total);
`,
    },
  },
  "a loop over objects that each read their own parsed rows": {
    hasNote: true,
    files: {
      "main.ts": `${typedRows}class Cart {
  constructor(private rows: Row[]) {}
  sum() {
    let total = 0;
    for (const row of this.rows) total = (total + row.price + row.count) & 1023;
    return total;
  }
}
function load() {
  const rows: Row[] = [];
  for (const row of JSON.parse(text)) rows.push(row);
  return new Cart(rows);
}
const carts: Cart[] = [];
for (let i = 0; i < 100; i++) carts.push(load());
let total = 0;
for (const cart of carts) total += cart.sum();
console.log(total);
`,
    },
  },
  "parsed rows that a function takes out of a queue": {
    hasNote: true,
    files: {
      "main.ts": `${typedRows}const queue: Row[] = [];
for (const row of JSON.parse(text)) queue.push(row);
function take() {
  return queue.pop()!;
}
let total = 0;
while (queue.length) {
  const row = take();
  total = (total + row.price + row.count) & 1023;
}
console.log(total);
`,
    },
  },
  "parsed rows that a method of another file steps through": {
    hasNote: true,
    files: {
      "cursor.ts": `export class Cursor {
  rows: { price: number; count: number }[] = [];
  at = 0;
  load(text: string) {
    for (const row of JSON.parse(text)) this.rows.push(row);
  }
  step() {
    const row = this.rows[this.at]!;
    this.at += 1;
    return row.price + row.count;
  }
}
`,
      "main.ts": `import { Cursor } from "./cursor";
${typedRows}const cursor = new Cursor();
cursor.load(text);
let total = 0;
for (let i = 0; i < cursor.rows.length; i++) total = (total + cursor.step()) & 1023;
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

const parserClass = `class Parser {
  stack: number[] = [];
  read(words: string[]) {
    for (const word of words) this.stack.push(word.length);
  }
}
`;
const besideClassOfTheSameName = (other: string, packages: Files = {}) => ({
  files: {
    ...packages,
    "other.ts": other,
    "main.ts": `import "./other";
${parserClass}${words}const parser = new Parser();
parser.read(words);
console.log(parser);
`,
  },
  entry: "main.ts:11 exposed-object",
  fix: [["console.log(parser)", "console.log(parser.stack.length)"]] as [string, string][],
});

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
      [
        "let total",
        `const rows: { price: number }[] = [];
for (const item of prices.rows) rows.push({ price: Number(item.price) });
let total`,
      ],
    ],
  },
  "many passes in a text that is made a function": {
    files: {
      "main.ts": `${unseen("rows")}const sum = new Function(
  "rows",
  "let total = 0; for (let round = 0; round < 100; round++) for (const row of rows) total += row.price; return total;",
);
console.log(sum(rows));
`,
    },
    entry: "main.ts:1 builtin-result",
    fix: copyOfParsedList("rows", "{ price: number }", "{ price: Number(item.price) }")!,
  },
  "a file of the project that the top level waits for": {
    files: {
      "limits.ts": `export const limits = [{ size: 2 }, { size: 3 }];\n`,
      "main.ts": `const { limits } = await import("./limits.ts");
let total = 0;
for (let round = 0; round < 100; round++) for (const limit of limits) total += limit.size;
console.log(total);
`,
    },
    entry: "main.ts:1 dynamic-import",
    fix: [[`const { limits } = await import("./limits.ts")`, `import { limits } from "./limits.ts"`]],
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
  "a class in another file whose object is printed": {
    files: {
      "parser.ts": `export ${parserClass}`,
      "main.ts": `import { Parser } from "./parser";
${words}const parser = new Parser();
parser.read(words);
console.log(parser);
`,
    },
    entry: "main.ts:5 exposed-object",
    fix: [["console.log(parser)", "console.log(parser.stack.length)"]],
  },
  "a type on what a function in another file returns": {
    files: {
      "parser.ts": `export ${parserClass}export function makeParser() {\n  return new Parser();\n}\n`,
      "main.ts": `import { makeParser, type Parser } from "./parser";
${words}const parser: Parser = makeParser();
parser.read(words);
console.log(parser);
`,
    },
    entry: "main.ts:5 exposed-object",
    fix: [["console.log(parser)", "console.log(parser.stack.length)"]],
  },
  "a class that is imported under another name": {
    files: {
      "parser.ts": `export default ${parserClass}`,
      "small.ts": `export class Small {\n  size = 1;\n}\n`,
      "other.ts": `import { Small as Parser } from "./small";\nconsole.log(new Parser());\n`,
      "main.ts": `import "./other";
import Reader from "./parser";
${words}const parser = new Reader();
parser.read(words);
console.log(parser);
`,
    },
    entry: "main.ts:6 exposed-object",
    fix: [["console.log(parser)", "console.log(parser.stack.length)"]],
  },
  "a class that is imported as a type, and another one of the same name": {
    files: {
      "parser.ts": `export ${parserClass}export const makeParser = () => new Parser();\n`,
      "other.ts": `class Parser {\n  size = 1;\n}\nconsole.log(new Parser());\nexport {};\n`,
      "main.ts": `import "./other";
import { makeParser, type Parser } from "./parser";
${words}const show = (parser: Parser) => console.log(parser);
const made = makeParser();
made.read(words);
show(made);
show(made);
`,
    },
    entry: "main.ts:4 exposed-object",
    fix: [["console.log(parser)", "console.log(parser.stack.length)"]],
  },
  "a package has a type of the same name": {
    ...besideClassOfTheSameName(
      `import type { Parser } from "reads-config";\nexport const one = JSON.parse(String(process.argv)) as Parser;\n`,
      {
        ...withDependency,
        "node_modules/reads-config/index.d.ts": `export interface Parser {\n  size: number;\n}\n`,
      },
    ),
  },
  "eval() sees a class of the same name": besideClassOfTheSameName(
    `class Parser {\n  size = 1;\n}\nexport const one = new Parser();\neval(String(process.argv));\n`,
  ),
  "an object of a class of the same name is printed": besideClassOfTheSameName(
    `class Parser {\n  size = 1;\n}\nconsole.log(new Parser());\nexport {};\n`,
  ),
  "a class of the same name has an unknown parent": besideClassOfTheSameName(
    `const Base = JSON.parse(String(process.argv));\nclass Parser extends Base {}\nexport const one = new Parser();\n`,
  ),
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
const { show } = await import("./show.ts");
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
const counts: Record<string, number> = {};
for (const word of [...process.argv].map(String)) delete counts[word];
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
    ["once", `setTimeout(main, 1000);`],
    ["per-call", `for (const delay of [1, 2]) setTimeout(main, delay);`],
    ["per-call", `import * as cli from "./cli";\nconst { main: start } = cli;\nmain();\nsetInterval(start);`],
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

  test.each([
    ["once", `console.log(typeof reader);`],
    ["per-call", `setInterval(() => new reader.constructor());`],
  ])("a constructor in another file runs %s after %j", (runs, use) =>
    slot(async () => {
      const { causes } = await explain({
        "cli.ts": `class Reader {\nconstructor() {\n${readsOfParsedValue}}\n}\nexport const reader: any = new Reader();\n`,
        "main.ts": `import { reader } from "./cli";\n${use}\n`,
      });
      const parsed = causes.filter(cause => cause.message.includes("JSON.parse"));
      expect(parsed.map(cause => cause.runs)).toEqual([runs]);
    }),
  );

  test("a function that JSX calls runs for each element", () =>
    slot(async () => {
      const { causes } = await explain({
        "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react", jsxFactory: "make", types: ["bun"] } }),
        "make.ts": `export function make(...parts: any[]): any {\n${readsOfParsedValue}}\nexport const empty = make("div");\n`,
        "view.tsx": `import { make } from "./make";
declare global {
  namespace JSX {
    type IntrinsicElements = Record<string, {}>;
  }
}
setInterval(() => <div />);
`,
        "main.ts": `import "./view";\n`,
      });
      const parsed = causes.filter(cause => cause.message.includes("JSON.parse"));
      expect(parsed.map(cause => cause.runs)).toEqual(["per-call"]);
    }));

  test.each([
    ["once", `{ once(name, run) { setTimeout(run); } }`, `ticks.once("tick", () => main());`],
    ["per-call", `{ once(name, run) { setInterval(run); } }`, `ticks.once("tick", () => main());`],
    ["once", `{ keep(timer) { timer.unref(); } }`, `ticks.keep(setTimeout(main));`],
    ["per-call", `{ keep(timer) { setInterval(() => timer.refresh()); } }`, `ticks.keep(setTimeout(main));`],
    ["per-call", `{ keep(timer) { setInterval(() => timer.refresh?.()); } }`, `ticks.keep(setTimeout(main));`],
  ])("a function runs %s with the package %j", (runs, ticks, use) =>
    slot(async () => {
      const { causes } = await explain({
        "node_modules/ticks/package.json": JSON.stringify({ name: "ticks", type: "module", main: "index.js" }),
        "node_modules/ticks/index.js": `export const ticks = ${ticks};\n`,
        "node_modules/ticks/index.d.ts": `export declare const ticks: any;\n`,
        "main.ts": `import { ticks } from "ticks";\nfunction main() {\n${readsOfParsedValue}}\n${use}\n`,
      });
      const parsed = causes.filter(cause => cause.message.includes("JSON.parse"));
      expect(parsed.map(cause => cause.runs)).toEqual([runs]);
    }),
  );

  test("a variable that eval() can assign to gets no entry of its own", () =>
    slot(async () => {
      const { causes } = await explain({
        "main.ts": `${words}let step = 2;
eval(words.join());
let total = 0;
for (const word of words) total += step + word.length;
console.log(total);
`,
      });
      expect(causes.filter(cause => cause.level === "warn").map(lineOf)).toEqual(["main.ts:3"]);
    }));

  test.each([
    [
      "BigInt(value)",
      `const step = (0, eval)(String(process.argv));
let total = 0n;
for (let i = 0; i < 100; i++) total += step * 3n;
console.log(total);
`,
    ],
    [
      "const id = Number(value.id)",
      `${unseen("config")}function next(index: number) {
  return config.step + index;
}
let total = 0;
for (let i = 0; i < 100; i++) total = (total + next(i)) & 1023;
console.log(total + next(1));
`,
    ],
  ])("the fix says %s", (fix, source) =>
    slot(async () => {
      const { causes } = await explain({ "main.ts": source });
      expect(causes[0]!.fix).toEndWith(fix);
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

  test("the texts that a file evaluates are no part of its last statement", () =>
    slot(async () => {
      const { causes } = await explain(evaluatesTexts);
      const parsed = causes.filter(cause => cause.why === "builtin-result");
      expect(parsed.map(cause => `${lineOf(cause)} ${cause.runs}`)).toEqual(["reads.cjs:1 per-call"]);
    }));

  test("code in a text that is evaluated is shown at a line that the file has", () =>
    slot(async () => {
      const passes = "for (let round = 0; round < 100; round++) for (const row of rows) total += row.price;";
      const { lines, causes } = await explain({
        "main.ts": `const inOnePiece = new Function(
  "text",
  "const rows = JSON.parse(text); let total = 0; ${passes} return total;",
);
const inTwoPieces = new Function(
  "text",
  "const rows = JSON.parse(text), more = JSON.parse(text);" +
    "let total = 0; ${passes} ${passes.replace("rows", "more")} return total;",
);
console.log(inOnePiece(process.argv[2]), inTwoPieces(process.argv[3]));
`,
      });
      const warnings = causes.filter(cause => cause.level === "warn");
      expect(warnings.map(cause => [placeOf(cause), ...cause.uses].join(" ")).sort()).toEqual([
        "main.ts:3:22 main.ts:3:107 main.ts:3:125",
        "main.ts:5:25",
        "main.ts:5:25",
      ]);
      expect(entriesIn(lines)).toHaveLength(2);
    }));

  test("the percentage counts the code that a warning passes over", () =>
    slot(async () => {
      const slowLoop = `for (let round = 0; round < 100; round++)
  for (const row of data.rows) {
    total += row.a + row.b + row.c + row.d;
    for (let i = 0; i < 50; i++) total += i * 2;
  }
`;
      const withoutFix = async (loops: string) => {
        const { numbers } = await explain({
          "main.ts": `${unseen("data")}let total = 0;\n${loops}console.log(total);\n`,
        });
        return numbers.accesses.needNoFix;
      };
      const otherLoop = `for (let round = 0; round < 100; round++) for (const row of data.rows) total += row.e;\n`;
      expect(await withoutFix(slowLoop + otherLoop)).toBe(await withoutFix(slowLoop));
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

  test("a module that a plugin makes up for a package is not your code", () =>
    slot(async () => {
      const { stdout } = await run(
        {
          "node_modules/prices/package.json": JSON.stringify({ name: "prices", main: "index.js" }),
          "node_modules/prices/index.js": `import "made-up";\n`,
          "main.ts": `import "prices";\n`,
          "build.ts": `const result = await Bun.build({
  entrypoints: ["./main.ts"],
  compile: { aot: true, outfile: "./from-build", aotExplain: ["json"] },
  plugins: [{
    name: "custom",
    setup(build) {
      build.onResolve({ filter: /^made-up$/ }, it => ({ path: it.path, namespace: "custom" }));
      build.onLoad({ filter: /./, namespace: "custom" }, () => ({ loader: "ts", contents: ${JSON.stringify(workspace["packages/prices/index.ts"])} }));
    },
  }],
});
for (const { message } of result.logs) console.log(message);
`,
        },
        "build.ts",
      );
      expect([...new Set(stdout.match(/"inDependency":\w+/g))]).toEqual([`"inDependency":true`]);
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

  test("names and paths don't control the terminal", () =>
    slot(async () => {
      const { stdout, lines, causes } = await check(withControlCharacters, ...textAndJSON);
      const withName = /^also: .*|^slow: .* call of .*|^ fix: Only the author of '.*?'|Start with .*/;
      expect(lines.flatMap(line => line.match(withName)?.[0] ?? [])).toEqual([
        String.raw`also: Slows down c\u202ed.ts:4:43`,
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
      using dir = tempDir("aot-explain-bytes", { "program.js": escaping });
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
            const built = await spawned([bunExe(), "compile", "./program.js", ...flags], root, env);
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
