import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "regexp-last-index-fixture.ts");
const numbers = Array.from({ length: 20 }, (_, i) => i).join();

const cases = Object.entries({
  "a thread sees its own stores": ["6,6,9"],
  "a RegExp that the compiler knows": ["bb 6cc 9dd11", "0,3,3,6,6,9", "3,3,6,9,0"],
  "matches in loops": ["3 3 5 5 0 0 c 2 d 5 cc,c 2 dd,d 5"],
  "replace() stores zero": ["1,0"],
  "a match that converts lastIndex": ["6,9,11,6,0,3"],
  "more RegExps than recent entries": ["true,true"],
  "a RegExp that is neither global nor sticky": ["1,1,1,1,1,5,1,1,1,1,5,1"],
  "a literal that is given to a method of a string or of an object": [",0,3,6,9,6/6/9,6/6/9"],
  "the last store of this thread": Array(2).fill("2,10,6,3,0,7,7,8,9,5"),
  "loops that begin at zero": [4000, 4000, 4000, 4000, 1],
  "a carrier that is used again": [0],
  "threads that wait": [0, 0, 0, 0],
  "threads that change carriers": [numbers],
  "RegExps that die while their thread waits": [0, true],
  "a RegExp that no other thread gets": ["3,6,7,6,3,0,3"],
  "a match that does not use lastIndex converts it": [0, 0, 10],
  "an object in lastIndex does not outlive its use": [2, 0, true],
  "a species constructor that returns a RegExp of the program": [0, 6],
  "a step of an iterator that throws": [0, "threw", 6],
  "what is given to another thread": ["0,3,6", "0,3,6", "0,3,6", "0,0,3"],
  "an iterator's position reaches the next thread as an index": [1, 2, 3, 0, 0, 0, 0],
  "matches before the first thread": [6, 3, 6],
  "threads that are preempted": [0, 1, 2, 3, 4, 5],
  "other values, collection and freezing": ["cc", 8, true, 8, false],
  "many RegExps, some of which die": ["true,true"],
  "freezing while another thread stores": 0,
  "freezing one that is neither global nor sticky": 0,
  "synchronization changes nothing": [Array(9).fill("3,3").join(" ")],
  "a loop that awaits other threads": numbers,
  "an async generator that awaits another thread": [3, 6, 9],
  "turns under a Lock": Array.from({ length: 20 }, (_, i) => i >> 1).join(),
  "tokenizers that share a RegExp": [3, 6, 9, 11],
}).map(([name, result]) => [name, JSON.stringify(result)]);

const oneCarrier = { BUN_JSC_jsThreadCarriers: "1" };
const optionsOfCase: Record<string, object> = {
  "threads that are preempted": oneCarrier,
  "a carrier that is used again": oneCarrier,
  "threads that wait": oneCarrier,
  "RegExps that die while their thread waits": oneCarrier,
  "threads that change carriers": {
    BUN_JSC_jsThreadCarriers: "2",
    BUN_JSC_useJSThreadMigration: "1",
    BUN_JSC_jsThreadsMoveAtEveryWait: "1",
  },
};

const run = (...cmd: string[]) => runWith(optionsOfCase[cmd.at(-1)!], cmd);

async function runWith(options: object | undefined, cmd: string[]) {
  const env = { ...bunEnv, ...options };
  await using proc = Bun.spawn({ cmd, env, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

// The threads of a case spin, so the cases do not run concurrently.
describe("bun --useJSThreads", () => {
  test.each(cases)("%s", async (name, stdout) => {
    expect(await run(bunExe(), "--useJSThreads", fixture, name)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });
});

describe.each([
  ["as analyzed", []],
  ["with everything shared", ["--aot-testing=ShareEverything"]],
])("bun compile, %s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-regexp-last-index", {});
    executable = join(String(dir), isWindows ? "last-index.exe" : "last-index");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.each(cases)("%s", async (name, stdout) => {
    expect(await run(executable, name)).toEqual({ stdout, stderr: "", exitCode: 0 });
  });
});

// The analysis knows more of these than of the fixture.
describe.each([
  [
    "RegExps that change threads without a race",
    "0,2,2,0,0,aa",
    String.raw`
      const text = "aa bb cc";
      const onlyRead = /\w+/g;
      onlyRead.test(text);
      function* scan() { const regExp = /\w+/g; for (let match; (match = regExp.exec(text));) yield match[0]; }
      const box = { regExp: null };
      const result = new Thread(() => { const regExp = /\w+/g; regExp.test(text); return { regExp, at: regExp.lastIndex }; }).join();
      new Thread(() => { const regExp = new RegExp(text[0], "y"); regExp.test(text); box.regExp = regExp; }).join();
      const scanner = new Thread(() => { const scanner = scan(); scanner.next(); return scanner; }).join();
      const seen = new Thread(() => onlyRead.lastIndex).join();
      console.log([seen, onlyRead.lastIndex, result.at, result.regExp.lastIndex, box.regExp.lastIndex, scanner.next().value].join());
    `,
  ],
  [
    "reads that do not name lastIndex",
    "0,0",
    String.raw`
      const keyed = /\w+/g, described = /\w+/y;
      keyed.test("aa bb");
      described.test("aa bb");
      const key = "last" + (Date.now() > 0 ? "Index" : "");
      console.log(new Thread(() => keyed[key] + "," + Object.getOwnPropertyDescriptors(described).lastIndex.value).join());
    `,
  ],
  [
    "a read by code that instanceof runs",
    "true",
    String.raw`
      const regExp = /a/y;
      regExp.test("a");
      const AtStart = { [Symbol.hasInstance]: tested => tested.lastIndex === 0 };
      console.log(String(new Thread(() => regExp instanceof AtStart).join()));
    `,
  ],
  [
    "reads by code that a conversion runs",
    "/0/y,0",
    String.raw`
      const printed = /a/y, converted = /a/y;
      printed.test("a");
      converted.test("a");
      const lookalike = { source: { toString: () => printed.lastIndex }, flags: "y", toString: RegExp.prototype.toString };
      console.log(new Thread(() => lookalike.toString() + "," + String({ toString: () => converted.lastIndex })).join());
    `,
  ],
  [
    "RegExp() returns its argument on another thread",
    "2,2",
    String.raw`
      const make = () => /\w+/g;
      const other = make(), literal = make(), constructed = Reflect.construct(RegExp, ["\\w+", "g"]);
      literal.test("aa bb");
      constructed.test("aa bb");
      new Thread(() => other.test("x") + RegExp(literal).source + RegExp(constructed).source).join();
      console.log(literal.lastIndex + "," + constructed.lastIndex);
    `,
  ],
  // A generator that outlives the loop it was inlined into goes on in the straight form, and has no other.
  [
    "RegExp() in a generator that is resumed after its loop",
    "a1b1c,2",
    String.raw`
      const regExps = [Reflect.construct(RegExp, ["c", "g"])];
      regExps[0].test("cc");
      regExps[0].test("cc");
      function* sources(limit) {
        for (let i = 0; i < limit; i++) yield new RegExp("a" + i).source + RegExp("b" + i).source + RegExp(regExps[0]).source;
      }
      function first(hidden) { for (const value of sources(4)) if (hidden.leaves) return value; }
      const second = new Thread(() => {
        const prototype = Object.getPrototypeOf(sources(0));
        let kept;
        first({ get leaves() {
          Object.setPrototypeOf(prototype, { __proto__: Object.getPrototypeOf(prototype), return() { kept = this; return {}; } });
          return true;
        } });
        return kept.next().value;
      }).join();
      console.log(second + "," + regExps[0].lastIndex);
    `,
  ],
  [
    "threads run the generic loops of replace() and match() on one literal",
    "0,0,0,0",
    String.raw`
      Object.freeze(RegExp.prototype);
      const text = Buffer.alloc(24, "ax bx ").toString(), started = { count: 0 };
      function countWrong() {
        Atomics.add(started, "count", 1);
        while (Atomics.load(started, "count") < 4);
        let wrong = 0;
        for (let i = 0; i < 1000; i++) {
          if (text.replace(/[ab]x /g, "-") !== "--------") wrong++;
          if (String(text.match(/ax/g)) !== "ax,ax,ax,ax") wrong++;
        }
        return wrong;
      }
      console.log(Array.from({ length: 4 }, () => new Thread(countWrong)).map(thread => thread.join()).join());
    `,
  ],
  [
    "a read through an heir",
    "0",
    String.raw`
      const regExp = /\w+/g;
      regExp.test("aa bb");
      const heir = Object.create(regExp);
      console.log(String(new Thread(() => heir.lastIndex).join()));
    `,
  ],
  [
    "a loop over matchAll() begins at lastIndex",
    "cc,dd cc,dd",
    String.raw`
      const word = /\w+/g;
      function list(text, from) {
        const found = [];
        word.lastIndex = from;
        for (const match of text.matchAll(word)) found.push(match[0]);
        return found.join();
      }
      const text = "aa bb cc dd" + (Date.now() > 0 ? "" : "x");
      let lists;
      for (let i = 0; i < 2; i++) lists = [list(text, 6), new Thread(() => list(text, 6)).join()];
      console.log(...lists);
    `,
  ],
])("%s", (name, stdout, source) => {
  let dir: ReturnType<typeof tempDir>;
  const script = () => join(String(dir), "index.js");
  const executable = () => join(String(dir), isWindows ? "index.exe" : "index");

  beforeAll(async () => {
    dir = tempDir("threads-regexp-last-index", { "index.js": source });
    expect(await run(bunExe(), "compile", script(), "--outfile", executable())).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test("bun --useJSThreads", async () => {
    expect(await run(bunExe(), "--useJSThreads", script())).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  test("bun compile", async () => {
    expect(await run(executable())).toEqual({ stdout, stderr: "", exitCode: 0 });
  });

  if (name.endsWith("resumed after its loop")) {
    test("the generator is inlined", async () => {
      const counts = join(String(dir), "counts");
      await runWith({ BUN_JSC_aotCountsPath: counts }, [executable()]);
      expect(await Bun.file(counts).text()).toMatch(/^1\toperation:operationAOTTakeGeneratorLeftInPlace/m);
    });
  }
});

describe.each([
  ["word.source + word.flags", false],
  ["word instanceof RegExp", false],
  ["RegExp(word, 'g').source", false],
  ["word.toString() + `${word}` + String(word)", false],
  ["String(word) + word.source + word.lastIndex", true],
])("bun compile, a Thread evaluates %s", (expression, isForEachThread) => {
  let dir: ReturnType<typeof tempDir>;
  const path = (name: string) => join(String(dir), name);

  beforeAll(async () => {
    dir = tempDir("threads-regexp-last-index", {
      "index.js": `const word = /a/y; word.test("a"); new Thread(() => ${expression}).join(); console.log(String(word.lastIndex));`,
    });
    expect(await run(bunExe(), "compile", path("index.js"), "--outfile", path("index.exe"))).toMatchObject({
      exitCode: 0,
    });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test(isForEachThread ? "each thread has its own lastIndex" : "lastIndex stays in the RegExp", async () => {
    const result = await runWith({ BUN_JSC_aotCountsPath: path("counts") }, [path("index.exe")]);
    expect(result).toEqual({ stdout: "1", stderr: "", exitCode: 0 });
    // A thread's first match looks up its own lastIndex there.
    const counts = await Bun.file(path("counts")).text();
    expect(/^[1-9]\d*\toperation:operationAOTTryMakeLastIndexRecent/m.test(counts)).toBe(isForEachThread);
  });
});
