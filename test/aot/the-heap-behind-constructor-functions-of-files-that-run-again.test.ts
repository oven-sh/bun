// Under --rerun-each a file may run again, so each run has variables of its own. The methods of a constructor function capture a table of 3 MB in each file: the heap
// behind all files is measured. What a run left behind still answers for its own constructor function.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { reads } from "./harness/reads";
import { test } from "./supported";

const shapes = [
  `function Desk() {}
   Desk.prototype.sum = function () { return table.length + cost; };`,
  `function Desk() {}
   Object.defineProperty(Desk.prototype, "sum", { value: () => table.length + cost });`,
  `function Desk() {}
   Desk.prototype = { constructor: Desk, sum() { return table.length + cost; } };`,
  `function Base() {}
   Base.prototype.sum = function () { return table.length + cost; };
   function Desk() { Base.call(this); }
   Object.setPrototypeOf(Desk.prototype, Base.prototype);`,
];

const heaps: Record<string, string> = {
  "one.cjs": `exports.one = () => 1;`,
  "table.cjs": `
    const { one } = require("./one.cjs");
    exports.table = new Array(400_000).fill(one());
    exports.cost = one();`,
  "z.test.cjs": `
    const { heapStats } = require("bun:jsc");
    const { test } = require("bun:test");
    test("the heap behind all files", () => {
      Bun.gc(true);
      Bun.gc(true);
      console.log("SAYS", heapStats().heapSize / 2 ** 20);
    });`,
};
for (let i = 0; i < 16; i++)
  heaps[`a${String(i).padStart(2, "0")}.test.cjs`] = `
    const { expect, mock, test } = require("bun:test");
    mock.module("./one.cjs", () => ({ one: () => 2 }));
    const { cost, table } = require("./table.cjs");
    ${shapes[i % shapes.length]}
    test("sum", () => { expect(new Desk().sum()).toBe(400_002); });`;

// What a run left behind asks for its own constructor function, also where nothing but compiled code names the function.
const answers = {
  "answers.test.js": `
    import { test } from "bun:test";
    const runs = (globalThis.runs ??= []);
    const run = runs.length + 1;

    function Desk() { Desk.made++; this.run = run; }
    Desk.made = run * 10;
    Desk.prototype.sum = function () { return this.run * 1000 + Desk.made; };

    function Bare() {}
    Bare.made = run * 100;
    Bare.prototype.tag = "tag " + run;

    class Heir extends Bare { own() { return this.tag; } }

    const own = {
      makeDesk: () => new Desk(),
      isDesk: object => object instanceof Desk,
      desk: () => Desk,
      makeBare: () => { Bare.made++; return new Bare(); },
      isBare: object => object instanceof Bare,
      bare: () => Bare,
      heir: () => new Heir(),
      left: new Bare(),
    };
    if (run === 2) own.held = [Desk, Bare];
    if (run === 3) delete Bare.prototype.constructor;
    runs.push(own);

    test("answers", () => {
      for (const { makeDesk, isDesk, desk, makeBare, isBare, bare, heir, left, held } of runs) {
        Bun.gc(true);
        const object = makeDesk();
        console.log("SAYS", run, object.sum(), isDesk(object), desk() === desk(), object.constructor === desk(), desk().made, runs.map(other => +other.isDesk(object)).join(""));
        Bun.gc(true);
        const other = makeBare();
        console.log("SAYS", run, other.tag, isBare(other), isBare(left), left.tag, bare() === bare(), bare().made, Object.getPrototypeOf(left) === bare().prototype, other.constructor === bare(), heir().own(), runs.map(other => +other.isBare(left)).join(""));
        if (held) console.log("SAYS", run, held[0] === desk(), held[1] === bare(), new held[1]().tag, held[1].made === bare().made);
      }
    });`,
};

async function saidBy(files: Record<string, string>, flags: string[]) {
  using dir = tempDir("aot-constructor-functions-run-again", files);
  await using run = Bun.spawn({
    cmd: [bunExe(), "test", ...flags],
    cwd: String(dir),
    env: bunEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [stdout, stderr, exitCode] = await Promise.all([run.stdout.text(), run.stderr.text(), run.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: expect.stringContaining(" 0 fail"), exitCode: 0 });
  return [...stdout.matchAll(/^SAYS (.*)$/gm)].map(([, said]) => said);
}

test("the heap behind sixteen files whose constructor functions capture a table", async () => {
  const said = await saidBy(heaps, ["--aot", "--rerun-each=2"]);
  expect(said).toHaveLength(1);
  const heap = Number(said[0]);
  reads("the heap behind 16 files with a table of 3 MB each", heap, 24, "MB");
  expect(heap).toBeLessThan(24);
}, 240_000);

test("a constructor function that is reached again is the same one", async () => {
  const [plain, compiled] = await Promise.all([
    saidBy(answers, ["--rerun-each=4"]),
    saidBy(answers, ["--aot", "--rerun-each=4"]),
  ]);
  expect(plain).toHaveLength(23);
  expect(compiled).toEqual(plain);
}, 240_000);
