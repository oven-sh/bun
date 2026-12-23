// The lines that end the report of `--explain` say how many of the program's property accesses run at full speed, which is one
// load or store. A build without that report prints no such line. They are counted in the optimized program, so no count is
// written down here: a test says whether its program has typed and untyped accesses, and computes the line from `--explain=json`.
// The read of `console.log` is one of the typed accesses, so only a program that prints nothing has none. An object that never
// leaves its function is not allocated. So a program that is to be typed keeps its objects in an array.
// The `No type errors` line of `bun check --aot` also gives the number of files and the number of lines.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDirWithBunTypes } from "harness";
import { slot, spawned } from "./harness/commands";
import { describe, test } from "./supported";

type Files = Record<string, string>;

interface Program {
  files: Files;
  /** Left out where it depends on what the optimizer removes. */
  hasTyped?: boolean;
  hasUntyped: boolean;
  /** What the first entry is. Code that needs no fix has none. */
  firstEntry?: "warn" | "note";
}

/** How each property access was compiled. Every access is counted in exactly one of the three. */
interface AccessCounts {
  free: number;
  tested: number;
  byName: number;
  /** How many of the last two the line leaves out. */
  needNoFix: number;
}

/** The first line of `--explain=json`. */
interface ExplainNumbers {
  accesses: AccessCounts;
  dependencyAccesses: AccessCounts;
}

const stock = `export interface Item {
  sku: string;
  price: number;
  quantity: number;
}

export class Stock {
  items: Item[] = [];

  add(item: Item): void {
    this.items.push(item);
  }

  value(): number {
    let sum = 0;
    for (const item of this.items) sum += item.price * item.quantity;
    return sum;
  }
}
`;

const begins = `const stock = new Stock();
stock.add({ sku: "A-1", price: 2.5, quantity: 4 });
`;

const ends = `const value = stock.value();
console.log(value);
`;

const savedText = `'[{"sku":"B-2","price":10,"quantity":3}]'`;

const twoFiles = {
  "helper.js": `export function describe(jobs) {
  let text = "";
  for (const job of jobs) text += job.id + ": " + job.state + "\\n";
  return text;
}
`,
  "main.ts": `import { describe } from "./helper.js";
class Job {
  id = 1;
  state = "queued";
}
const jobs = [new Job(), new Job()];
const text = describe(jobs);
console.log(text);
`,
};

const programs: Record<string, Program> = {
  "properties of parsed data": {
    hasUntyped: true,
    files: {
      "main.ts": `const body: any = JSON.parse('{"visits":3}');
const visits = body.visits;
const visitor = body.name;
console.log(visits, visitor);
`,
    },
  },
  "parsed data that reaches a type": {
    hasUntyped: true,
    firstEntry: "note",
    files: {
      "stock.ts": stock,
      "main.ts": `import { Stock } from "./stock";
${begins}
const saved: any = JSON.parse(${savedText});
for (const item of saved) stock.add(item);
${ends}`,
    },
  },
  "parsed data cast to a type": {
    hasUntyped: true,
    firstEntry: "note",
    files: {
      "stock.ts": stock,
      "main.ts": `import { Stock, type Item } from "./stock";
${begins}
const saved = JSON.parse(${savedText}) as Item[];
for (const item of saved) stock.add(item);
${ends}`,
    },
  },
  "parsed data checked and built anew: only its own properties are looked up": {
    hasTyped: true,
    hasUntyped: true,
    files: {
      "stock.ts": stock,
      "main.ts": `import { Stock, type Item } from "./stock";
function toItem(value: unknown): Item {
  if (typeof value !== "object" || value === null) throw new TypeError("not an item");
  const { sku, price, quantity } = value as Record<string, unknown>;
  if (typeof sku !== "string" || typeof price !== "number" || typeof quantity !== "number") throw new TypeError("not an item");
  return { sku, price, quantity };
}
${begins}
const saved: unknown = JSON.parse(${savedText});
if (!Array.isArray(saved)) throw new TypeError("not an array");
for (const value of saved) {
  const item = toItem(value);
  stock.add(item);
}
${ends}`,
    },
  },
  "a class that extends a class of the runtime": {
    hasUntyped: true,
    files: {
      "main.ts": `class HttpError extends Error {
  status = 500;
}
const failure = new HttpError("x");
const code = failure.status;
console.log(code);
`,
    },
  },
  "objects of types that are imported from bun": {
    hasUntyped: true,
    files: {
      "main.ts": `import type { BunRequest } from "bun";
export function session(request: BunRequest): string | null {
  return request.cookies.get("sid") ?? request.headers.get("x-session") ?? request.params.id ?? null;
}
console.log(session, process.env.PORT);
`,
    },
  },
  "a server": {
    hasUntyped: true,
    firstEntry: "warn",
    files: {
      "main.ts": `interface Todo {
  id: number;
  title: string;
}
const todos: Todo[] = [{ id: 1, title: "one" }];
const server = Bun.serve({
  port: 0,
  routes: {
    "/todos": () => Response.json(todos),
    "/todos/:id": req => Response.json(todos.find(todo => todo.id === Number(req.params.id)) ?? null),
  },
});
console.log(server.url.href);
server.stop();
`,
    },
  },
  "no property access": {
    hasTyped: false,
    hasUntyped: false,
    files: {
      "main.ts": `const greeting = "hello";
export default greeting;
`,
    },
  },
};

const nothingToExplain = "Nothing to fix. The compiler found no slow code.";
const nothingCounted =
  "The compiler counted no property accesses in your code. If nothing calls a function, it isn't compiled and this report doesn't cover it.";
const summaryLine = /^[\d.]+% of property accesses in (your code|packages) run at full speed /;
const entryLine = /^(warn|note): /;
const placeInProgram = /^ +at (.*[\\/])?(main\.ts|stock\.ts|helper\.js):\d+:\d+$/;
const buildTimeout = 300_000;

async function check(files: Files, ...flags: string[]) {
  using dir = tempDirWithBunTypes("aot-summary-line", files);
  const command = [bunExe(), "check", "--aot", "--no-pretty", ...flags, "main.ts"];
  const { stdout, stderr, exitCode, signal } = await spawned(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const said = exitCode === 0 ? "" : stdout + stderr;
  expect({ exitCode, signal, said }).toEqual({ exitCode: 0, signal: null, said: "" });
  const lines = stderr.split("\n");
  return { stdout, lines, summary: lines.filter(line => summaryLine.test(line)) };
}

async function numbersOf(files: Files): Promise<ExplainNumbers> {
  const { stdout, summary } = await check(files, "--explain=json");
  expect(summary).toEqual([]);
  const numbers = stdout.split("\n").find(line => line.startsWith("{"));
  expect(numbers).toBeDefined();
  return JSON.parse(numbers!);
}

const countAccesses = ({ free, tested, byName }: AccessCounts) => free + tested + byName;
const count = (number: number) => number.toLocaleString("en-US");

function summaryOf({ accesses }: ExplainNumbers) {
  const [typed, total] = [accesses.free, countAccesses(accesses) - accesses.needNoFix];
  if (total === 0) return [];
  const tenths = Math.max(Math.floor((typed * 1000) / total), typed > 0 ? 1 : 0);
  const shown = `(${count(typed)} of ${count(total)}), not counting those that need no fix`;
  return [`${tenths / 10}% of property accesses in your code run at full speed ${shown}.`];
}

describe.concurrent("typed percentage", () => {
  test.each(Object.keys(programs))(
    "%s",
    name =>
      slot(async () => {
        const { files, firstEntry, ...expected } = programs[name]!;
        const numbers = await numbersOf(files);
        const typed = numbers.accesses.free;
        expect({ hasTyped: typed > 0, hasUntyped: typed < countAccesses(numbers.accesses) }).toMatchObject(expected);
        expect(countAccesses(numbers.dependencyAccesses)).toBe(0);
        if (name === Object.keys(programs)[0]) expect((await check(files)).summary).toEqual([]);

        const { lines, summary } = await check(files, "--explain");
        expect(summary).toEqual(summaryOf(numbers));
        const hasNoAccess = name === "no property access";
        expect({
          saysNothingToFix: lines.includes(nothingToExplain),
          saysNothingCounted: lines.includes(nothingCounted),
        }).toEqual({ saysNothingToFix: !expected.hasUntyped && !hasNoAccess, saysNothingCounted: hasNoAccess });
        expect({
          firstEntry: lines.find(line => entryLine.test(line))?.match(entryLine)![1],
          hasEntryInProgram: lines.some(line => placeInProgram.test(line)),
          accountsForUntypedCode: lines.some(line => line.startsWith("Not shown: ")) || firstEntry !== undefined,
        }).toEqual({
          firstEntry,
          hasEntryInProgram: firstEntry !== undefined,
          accountsForUntypedCode: expected.hasUntyped,
        });
      }),
    buildTimeout,
  );
});

test(
  "closing line",
  () =>
    slot(async () => {
      const files = twoFiles;
      const texts = Object.values(files);
      const lineCount = texts.reduce((sum, text) => sum + text.split("\n").length - 1, 0);
      const { lines } = await check(files);
      expect(lines.filter(line => line.includes("No type errors"))).toEqual([
        expect.stringMatching(new RegExp(` No type errors in ${texts.length} files, ${count(lineCount)} lines$`)),
      ]);
    }),
  buildTimeout,
);
