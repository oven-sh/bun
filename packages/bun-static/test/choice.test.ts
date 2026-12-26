// How a program is compiled if no flag says, and what has to hold in parts because it does in an open program.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { chunksOf, useChunks } from "../src/parts/chunks";
import { outliner } from "../src/parts/outline";
import { scan } from "../src/parts/scan";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

/** It has to print what it does in Bun. Returns the output of the build, and whether the engine has started. */
async function compare(name: string, source: string, ...flags: string[]) {
  using directory = scratch();
  const [main, exe] = [name, "exe"].map(directory.file);
  await Bun.write(main, `const n = process.argv.length;\n${source}`);
  const command = [process.execPath, join(import.meta.dir, "../cli.ts"), main, "-o", exe, ...flags];
  const built = await run(command, { BUN_STATIC_AUDIT: "1" }, 600);
  expect(built).toMatchObject({ code: 0 });
  const [actual, expected] = await Promise.all([run([exe], { BUN_STATIC_STATS: "1" }), run([process.execPath, main])]);
  expect(actual).toMatchObject({ out: expected.out, code: 0 });
  return { ...built, startsEngine: actual.errors.includes("starting the engine") };
}

const DYNAMIC = "Array.prototype.x = n; console.log([].x);";
const CHILD = `import { spawn } from "node:child_process"; spawn("true").on("exit", code => console.log(code));`;
const RARE_CHILD = `if (n > 9) require("node:child_process").spawn("true");`;
const STEPS = `class Pair {
  constructor(x, y) { this.x = x, this.y = y; }
  plus(o) { return new Pair(this.x + o.y, this.y - o.x); }
}
const pairs = [new Pair(n, 1), new Pair(1, n)];
function step(f) {
  for (let k = 0; k < n; k++) for (let i = 0; i < 2; i++) pairs[i] = f(pairs[i]).plus(pairs[1 - i]);
  return pairs[0].x;
}`;
const LINES = `require("node:readline").createInterface({ input: require("node:fs").createReadStream("/dev/null") })
  .on("line", line => (pairs[0].x += parseFloat(line))).on("close", () => console.log(pairs[0].x));`;
const serving = (value: string, first = "") =>
  `Bun.serve({ port: 0, fetch(request) { ${first} return Response.json(${value}); } }).stop();`;
const answering = (value: string) => `Bun.serve({ port: 0, async fetch(request) {
  if (request.method !== "POST") return new Response("ok");
  const body = await request.json();
  return Response.json(${value});
} }).stop();`;
const RECORDS = "const records = [{ id: n }, { id: 1 }];";
const SETTINGS = `for (const name of ["A", "B"]) if (process.env[name] === "?") console.log(name);`;
const DIE = "[1, 2, 3, 4, 5, 6]";
const rolling = (dice: number) => `let rolls = 0; ${`for (const eyes of ${DIE}) `.repeat(dice)} rolls += eyes * n;`;
const sweeping = (step: string) => `const seen = new Map([[n, { at: n }]]);
setInterval(() => { for (const [key, entry] of seen) { ${step} if (Date.now() - entry.at > 9) seen.delete(key); } }, 9).unref();`;
const QUERY = `import { Database } from "bun:sqlite"; const query = new Database().prepare("select 1 as x union select 2");`;
const ROWS = `${QUERY} for (const row of query.all())`;
const CLOSED = /^\d+ functions;/;
const MANY = Array.from({ length: 1100 }, (_, k) => `v${k}`);
const LONG_TEXT = `console.log("${"x".repeat(100_000)}".slice(-n));`;
const MANY_READS = `const o = new Proxy({ v1: n }, {});
let sum = 0;
${MANY.map(name => `sum += o.${name} ?? o.${name}b ?? 1;`).join("\n")}
console.log(sum);`;
const NO_HEAP = `import { noHeap } from ${JSON.stringify(join(import.meta.dir, "../index.ts"))}; console.log(noHeap(() => n + 1));`;

describe.concurrent.skipIf(!hasTier)("a program", () => {
  test.each([
    ["with fixed layouts is closed", "console.log(n);", [], /^\d+ functions;/],
    ["with dynamic objects is open", DYNAMIC, [], /^some objects are dynamic/],
    ["with a child process has the system library", DYNAMIC + CHILD, [], /^\d{4} functions are compiled in parts/],
    ["that may start one has it too", DYNAMIC + RARE_CHILD, [], /^\d{4} functions are compiled in parts/],
    [
      "that mostly computes stays open",
      `${DYNAMIC + RARE_CHILD + STEPS} console.log(step(x => x));`,
      [],
      /^some objects are dynamic/,
    ],
    [
      "that recurs stays open",
      `${DYNAMIC + RARE_CHILD} const f = k => (k < 2 ? k : f(k - 1) + f(k - 2)); console.log(f(9 * n));`,
      [],
      /^some objects are dynamic/,
    ],
    [
      "that computes with dynamic objects has the system library",
      `${DYNAMIC + RARE_CHILD + STEPS} console.log(step(x => new Proxy(x, {})));`,
      [],
      /^\d{4} functions are compiled in parts/,
    ],
    [
      "that computes for a listener has it too",
      `${DYNAMIC + STEPS} step(x => x);
      require("node:child_process").spawn("echo", ["a"]).stdout.on("data", bytes => console.log(bytes.toString().trim().split(" ").length));`,
      [],
      /^\d{4} functions are compiled in parts/,
    ],
    [
      "that computes and has a listener for each line has it too",
      `${DYNAMIC + STEPS} for (let k = 0; k < n; k++) pairs[0] = pairs[0].plus(pairs[1]); ${LINES}`,
      [],
      /^\d{4} functions are compiled in parts/,
    ],
    [
      "that has nested loops besides that listener stays open",
      `${DYNAMIC + STEPS} step(x => x); if (n > 9) ${LINES}`,
      [],
      /^some objects are dynamic/,
    ],
    [
      "that computes and then serves has it too",
      `${DYNAMIC + STEPS} const page = String(step(x => x));
      require("node:http").createServer((request, response) => response.end(page)).listen(0).unref();`,
      [],
      /^\d{4} functions are compiled in parts/,
    ],
    [
      "that computes rows for a database has it too",
      `${DYNAMIC + STEPS} import { Database } from "bun:sqlite";
      const query = new Database(":memory:").prepare("select ?");
      for (let k = 0; k < n; k++) query.run(step(x => x));`,
      [],
      /^\d{4} functions are compiled in parts/,
    ],
    [
      "that computes arguments for child processes has it too",
      `${DYNAMIC + STEPS} import { execSync } from "node:child_process";
      for (let k = 0; k < n; k++) execSync("true " + step(x => x));`,
      [],
      /^\d{4} functions are compiled in parts/,
    ],
    [
      "that computes but is too wide to be open has it too",
      `${DYNAMIC + CHILD + STEPS}
      class Wide { constructor(x) { ${MANY.map(name => `this.${name} = x++;`).join("")} } }
      let sum = step(x => x);
      const all = [];
      for (let k = 0; k < n; k++) all.push(new Wide(k + 0.5));
      for (const o of all) { ${MANY.map(name => `sum += o.${name}++;`).join("")} }
      console.log(sum);`,
      [],
      /^\d{4} functions are compiled in parts.*more than 8 KB/,
    ],
    [
      "that computes and hides its source has it too",
      `${DYNAMIC + RARE_CHILD + STEPS} console.log(step(x => x));`,
      ["--no-function-source"],
      /^\d{4} functions are compiled in parts/,
    ],
    [
      "that computes and may store its result once stays open",
      `${DYNAMIC + STEPS} import { Database } from "bun:sqlite";
      const x = step(x => x);
      if (n > 9) new Database(":memory:").run("select " + x);`,
      [],
      /^some objects are dynamic/,
    ],
    ["with a long text stays open", DYNAMIC + LONG_TEXT, [], /^some objects are dynamic/],
    [
      "with much dynamic code is in parts, without the library",
      DYNAMIC + LONG_TEXT + MANY_READS,
      [],
      /^\d{1,3} functions are compiled in parts/,
    ],
    [
      "with much dynamic code stays open on request",
      DYNAMIC + LONG_TEXT + MANY_READS,
      ["--without", "parts"],
      /^some objects are dynamic/,
    ],
    [
      "with much dynamic code that mostly computes stays open",
      `${DYNAMIC + LONG_TEXT + MANY_READS + STEPS} console.log(step(x => x));`,
      [],
      /^some objects are dynamic/,
    ],
    [
      "with a short loop has it too",
      `${DYNAMIC + CHILD} for (let k = 0; k < n; k++) console.log(k);`,
      [],
      /^\d{4} functions are compiled in parts/,
    ],
    [
      "with an option of Bun's has it too",
      DYNAMIC,
      ["--exec-argv=--disallow-code-generation-from-strings"],
      /^\d{4} functions are compiled in parts/,
    ],
    ["with fixed layouts and a child process has the system library", CHILD, [], /in parts.*would start the engine/],
    [
      "with fixed layouts that serves has it too",
      `Bun.serve({ port: 0, fetch: request => new Response(request.url.slice(n)) }).stop();`,
      [],
      /in parts.*would start the engine/,
    ],
    ...[
      ["with a callback", serving("process.argv.map(word => word.length)")],
      ["with a loop", serving("0", "for (const word of process.argv.slice(n)) if (word === request.url) return;")],
      ["a list", serving("text", `let text = ""; for (let k = 0; k < n; k++) text += "<li>" + k;`)],
      ["with an asynchronous handler", answering("body")],
      ["the number of the next page", answering("{ next: body.page + 1 }")],
      ["records that it looks up", RECORDS + answering("records.find(record => record.id === +body.id)")],
      ["and deletes old entries", sweeping("") + serving("seen.size")],
      ["after a loop over constants", SETTINGS + serving("n")],
      ["with a few turns of nested loops over constants", serving("rolls", rolling(3))],
      ["with Bun.listen", `${SETTINGS} Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }).stop();`],
      [
        "in an asynchronous function",
        `async function main() { await n; ${serving("n")} if (n > 9) console.log(n); } main();`,
      ],
      [
        "with node:http",
        `import { createServer } from "node:http";
        createServer((_, response) => response.end(process.argv.find(word => word.length))).listen(0).unref();`,
      ],
      [
        "its default export",
        `setTimeout(() => process.exit(0));
        export default { unix: "\\0static-" + process.pid, development: false, fetch: () => Response.json(process.argv.map(word => word.length)) };`,
      ],
    ].map(([how, source]): [string, string, string[], RegExp] => [
      `with fixed layouts that serves ${how} has it too`,
      source,
      [],
      /in parts.*would start the engine/,
    ]),
    ...Object.entries({
      "queries in a loop": "for (let k = 0; k < n; k++) await Bun.sql`select ${k}`;",
      "queries in a callback": `const { SQL } = Bun; const sql = n > 9 ? new SQL() : new SQL(":memory:");
        await Promise.all([n, 1].map(k => sql\`select \${k}\`));`,
      "commands in a function": `const { redis } = Bun; const get = key => redis.get(key);
        for (let k = 0; k < n; k++) await get("a" + k);`,
      "commands in a handler": `const client = new Bun.RedisClient();
        Bun.serve({ fetch: async () => new Response(await client.get("a")) });`,
    }).flatMap(([what, source]): [string, string, string[], RegExp][] => [
      [`with ${what} has it too`, `if (n < 99) process.exit(); ${source}`, [], /in parts.*would start the engine/],
      [
        `that computes and has ${what} stays closed`,
        `${rolling(5)} console.log(rolls); if (n < 99) process.exit(); ${source}`,
        [],
        CLOSED,
      ],
    ]),
    ...Object.entries({ "{ sql }": "sql", "* as all": "all.sql" }).map(
      ([names, tag]): [string, string, string[], RegExp] => [
        `with queries by ${names} has it too`,
        `import ${names} from "bun"; if (n < 99) process.exit(); for (let k = 0; k < n; k++) await ${tag}.unsafe("select 1");`,
        [],
        /in parts.*would start the engine/,
      ],
    ),
    ...['if (k % 1e6 === 9999) await Bun.redis.set("a", "" + x);', "await report(k);"].map(
      (step): [string, string, string[], RegExp] => [
        `that reports its progress by ${step} stays closed`,
        `const report = k => k % 1e6 === 9999 && Bun.redis.set("a", "" + k);
      let x = 1; for (let k = 0; k < n; k++) { x = (x * 48271) % 2147483647; ${step} } console.log(x);`,
        [],
        CLOSED,
      ],
    ),
    [
      "that computes and has one command stays closed",
      `${rolling(2)} console.log(rolls); if (n > 99) await Bun.redis.set("a", "" + rolls);`,
      [],
      CLOSED,
    ],
    [
      "with fixed layouts and a trip on each turn has it too",
      `import { spawnSync } from "node:child_process"; for (let k = 0; k < n; k++) spawnSync("true");`,
      [],
      /in parts.*would start the engine/,
    ],
    ...Object.entries({
      "rows": `${ROWS} console.log(row.x * n);`,
      "rows of node:sqlite": `import { DatabaseSync } from "node:sqlite";
        for (const row of new DatabaseSync(":memory:").prepare("select 1 as x").iterate()) console.log(row.x);`,
      "rows in a constant": `${QUERY} const rows = query.all(); for (const row of rows) console.log(row.x);`,
      "rows of many queries": `${QUERY} for (let k = 0; k < n; k++) for (const row of query.all()) console.log(row.x);`,
      "rows and one that passes parameters": `${ROWS} console.log(row.x); for (let k = 0; k < n; k++) query.run({ k });`,
      "columns": `const quote = x => \`"\${x}"\`; ${ROWS} console.log(Object.values(row).map(quote).join());`,
    }).map(([what, source]): [string, string, string[], RegExp] => [
      `with fixed layouts and a loop over ${what} has it too`,
      source,
      [],
      /in parts.*would start the engine/,
    ]),
    [
      "with fixed layouts and a loop over its arguments has it too",
      `${CHILD} for (const word of process.argv) console.log(word === "-v");`,
      [],
      /in parts.*would start the engine/,
    ],
    ["with a contract is open", DYNAMIC + RARE_CHILD + NO_HEAP, [], /^some objects are dynamic/],
    ["is open on request", DYNAMIC + RARE_CHILD, ["--without", "parts"], /^some objects are dynamic/],
  ])("%s", async (_, source, flags, note) => {
    expect(await compare("main.mjs", source, ...flags)).toMatchObject({
      out: expect.stringMatching(note),
      errors: "",
      startsEngine: false,
    });
  });

  test.each(["parts", "closed,parts"])("with a strict assertion needs no engine, without %s", async without => {
    const source = `import strict, { ok } from "node:assert/strict";
    ok(n), strict.ok(n), console.log(strict.ok === ok, ok.name);`;
    expect(await compare("main.mjs", source, "--without", without)).toMatchObject({ startsEngine: false });
    const failing = `try { ok(n < 0, "no"); } catch (error) { console.log(error.code, error.message, error.operator); }`;
    await compare("main.mjs", source + failing, "--without", without);
  });

  test.each([
    ["that computes", `${STEPS} step(x => x); ${LINES}`, []],
    ["with a loop", `${CHILD} for (let k = 0; k < n; k++) console.log(k);`, []],
    ["with a callback", `${CHILD} process.argv.forEach((_, k) => console.log(k));`, []],
    ["that recurs", `${CHILD} const f = k => (k < 2 ? k : f(k - 1) + f(k - 2)); console.log(f(9 * n));`, []],
    ["whose loop seldom makes a trip", `${CHILD} for (let k = 0; k < n; k++) if (k > 9) spawn("true");`, []],
    [
      "whose loop calls what seldom makes one",
      `${CHILD} function report(k) { if (k < 9) return; spawn("true"); } for (let k = 0; k < n; k++) report(k);`,
      [],
    ],
    [
      "whose loop takes its bound from an argument",
      `${CHILD} for (let k = 0; k < +process.argv[2]; k++) console.log(k);`,
      [],
    ],
    [
      "whose loop reads a text from the engine",
      `const text = require("node:child_process").execSync("echo a", { encoding: "utf8" });
      for (let k = 0; k < text.length; k++) console.log(text.charCodeAt(k));`,
      [],
    ],
    [
      "whose loop only starts with a trip",
      `import { execSync } from "node:child_process"; for (const byte of execSync("echo a")) console.log(byte * n);`,
      [],
    ],
    ["that serves a recursion", `const f = k => (k < 2 ? k : f(k - 1) + f(k - 2)); ${serving("f(n)")}`, []],
    ...Object.entries({
      "adds": "sum += k",
      "adds BigInts": "if (BigInt(k) + 1n) sum++",
      "multiplies": "sum *= k",
      "calls Math": "sum = Math.hypot(sum, k)",
      "has a loop": "for (let j = 0; j < k; j++) sum++",
      "has a callback": "process.argv.forEach(() => sum++)",
      "calls a function": "sum = same(k)",
      "makes an instance": "if (new Box() instanceof Box) sum++",
    }).map(([what, step]): [string, string, string[]] => [
      `that serves with a loop that ${what}`,
      `const same = x => x; class Box {} ${serving("sum", `let sum = 1; for (let k = 0; k < n; k++) ${step};`)}`,
      [],
    ]),
    [
      "that serves with a loop in a callback",
      serving("process.argv.filter(word => { for (const letter of word) if (letter === request.url) return true; })"),
      [],
    ],
    ["that serves with many turns of nested loops over constants", serving("rolls", rolling(5)), []],
    [
      "that serves with many turns of nested callbacks over constants",
      answering(`${`${DIE}.map(eyes => `.repeat(5)} eyes * n)))))`),
      [],
    ],
    ["with a loop beside a server", `for (let k = 0; k < n; k++) console.log(k); ${serving("n")}`, []],
    [
      "with a loop in a timer beside a server",
      `setTimeout(() => { for (let k = 0; k < n; k++) console.log(k); }); ${serving("n")}`,
      [],
    ],
    [
      "with a loop in a job beside a server",
      `Promise.resolve().then(() => { for (let k = 0; k < n; k++) console.log(k); }); ${serving("n")}`,
      [],
    ],
    [
      "that shares a loop with its server",
      `const lengths = () => process.argv.map(word => word.length); console.log(lengths().length); ${serving("lengths()")}`,
      [],
    ],
    ...Object.entries({
      "a recursion": `const f = k => (k < 2 ? k : f(k - 1) + f(k - 2)); ${answering("f(+body.id)")}`,
      "a search of records that it keeps to itself":
        RECORDS + answering("records.some(record => record.id === body.id)"),
      "arithmetic on records": RECORDS + answering("records.filter(record => record.id * n > 2)"),
      "a table": `const table = Array.from({ length: 9 }, (_, k) => k * k); ${answering("table[n]")}`,
      "a borrowed method": answering("[].reduce.call(String(body.text), (sum, c) => sum * 31 + c.charCodeAt(0), 0)"),
      "what an iterator computes": `const squares = k => ({
        [Symbol.iterator]: () => ({ next: () => ({ done: --k < 0, value: k * k }) }),
      }); ${answering("[...squares(+body.id)]")}`,
      "a generator that recurs": `function* down(k) { yield k; if (k > 0) yield* down(k - 1); }
        ${answering("[...down(+body.id)]")}`,
      "an asynchronous table": answering("await Array.fromAsync({ length: n }, (_, k) => k * k)"),
      "entries that a timer changes": sweeping("entry.at *= n;") + answering("seen.size"),
      "what only the engine has": answering("new Bun.Transpiler().transformSync(body.code)"),
    }).map(([what, source]): [string, string, string[]] => [`that answers with ${what}`, source, []]),
    ...Object.entries({
      "has another loop": `${ROWS} console.log(row.x); for (let k = 0; k < n; k++) console.log(k);`,
      "has a loop for each": `${STEPS + ROWS} console.log(step(x => x));`,
      "searches for each": `${ROWS} console.log(process.argv.some(word => word === row.x));`,
      "recurs for each": `const f = k => (k < 2 ? k : f(k - 1) + f(k - 2)); ${ROWS} console.log(f(n));`,
      "calls much for each": `const f = x => x * x + n, g = x => f(f(f(f(f(x))))), h = x => g(g(g(g(g(x)))));
        ${ROWS} console.log(h(h(h(h(h(n))))));`,
      "keeps a record for each": `const all = []; ${ROWS} all.push({ x: +row.x }); console.log(all.length);`,
      "calls much for each query": `const f = x => x * x + n, g = x => f(f(f(f(f(x))))), h = x => g(g(g(g(g(x)))));
        ${ROWS} console.log(row.x); for (let k = 0; k < n; k++) query.run(), console.log(h(h(h(h(h(k))))));`,
      "keeps a record for each query": `const all = []; ${ROWS} console.log(row.x);
        for (let k = 0; k < n; k++) query.run(), console.log(all.push({ k }));`,
      "looks for each in a list": `const seen = []; ${ROWS} if (!seen.includes(row.x | 0)) console.log(seen.push(row.x | 0));`,
      "goes over them again": `${QUERY} const rows = query.all();
        for (let k = 0; k < n; k++) { query.get(); for (const row of rows) console.log(row.x); }`,
      "replaces with a function": `${ROWS} console.log("ab".repeat(n).replace(/a/g, (_, at) => at * n));`,
    }).map(([what, source]): [string, string, string[]] => [`that reads rows and ${what}`, source, []]),
    ["that may answer with a certificate", answering("body").replace("port: 0", "$&, cert: process.argv[9]"), []],
    ["that answers and asks for it", answering("body"), ["--without", "parts"]],
    ["that may serve", `if (n > 9) ${serving("n")}`, []],
    ["whose default export is no server", `export default { n }; if (n > 9) fetch("data:,");`, []],
    ["that may start a child process", RARE_CHILD, []],
    [
      "that may call what starts one",
      `const start = () => require("node:child_process").spawn("true"); n > 9 && start();`,
      [],
    ],
    [
      "that may start one in a job",
      `if (n > 9) Promise.resolve().then(() => require("node:child_process").spawn("true")); await n;`,
      [],
    ],
    ["that uses what only the engine has", `console.log(new Bun.Transpiler().transformSync("a = " + n));`, []],
    ["with a contract", CHILD + NO_HEAP, []],
    ["that asks for it", CHILD, ["--without", "parts"]],
  ])("with fixed layouts stays closed: one %s", async (_, source, flags) => {
    expect((await compare("main.mjs", source, ...flags)).out).toMatch(CLOSED);
  });

  test.each([
    "let x = 0; for (let k = 0; k < 9; k++) x += k;",
    "const f = k => (k < 2 ? k : f(k - 1) + f(k - 2)), x = f(9);",
  ])("that reads rows and computes during the build stays closed: %s", async source => {
    using directory = scratch();
    const path = directory.file("table.mjs");
    await Bun.write(path, `${source} export default x;`);
    expect((await compare("main.mjs", `import x from ${JSON.stringify(path)}; ${ROWS} console.log(x);`)).out).toMatch(
      CLOSED,
    );
  });

  test("with rules stays closed", async () => {
    using directory = scratch();
    await Bun.write(directory.file("rules"), "n: number");
    expect((await compare("main.mjs", CHILD + "console.log(n);", "--signatures", directory.file("rules"))).out).toMatch(
      CLOSED,
    );
  });

  test("whose package starts a child process stays closed", async () => {
    using directory = scratch();
    const path = directory.file("node_modules/rare/index.mjs");
    await Bun.write(path, `export default () => require("node:child_process").spawn("true");`);
    expect((await compare("main.mjs", `import rare from ${JSON.stringify(path)}; rare();`)).out).toMatch(CLOSED);
  });

  test("whose dynamic code is nearly all in a package stays open", async () => {
    using directory = scratch();
    const path = directory.file("node_modules/large/index.mjs");
    await Bun.write(path, `export default n => { ${LONG_TEXT + MANY_READS} };`);
    const source = `import large from ${JSON.stringify(path)}; ${DYNAMIC} large(n);`;
    expect((await compare("main.mjs", source)).out).toMatch(/^some objects are dynamic/);
  });

  test("in parts says that it ignores rules about types", async () => {
    using directory = scratch();
    await Bun.write(directory.file("rules"), "n: number");
    const { errors } = await compare("main.mjs", DYNAMIC + CHILD, "--signatures", directory.file("rules"));
    expect(errors).toContain("warning: rules about types");
  });
});

const COLLECT = "for (let k = 0; k < 3; k++) (await new Promise(resolve => setTimeout(resolve)), Bun.gc(true));";
const READ_LATER = "{ try { return later; } catch (error) { return error.name; } }";

describe("a later constant", () => {
  function staysConstant(statements: string) {
    const source = `${statements}; var later = 5;`;
    useChunks(chunksOf(source, [0]));
    const { add, finish } = outliner();
    add(JSON.parse(JSON.stringify(scan(source, 0, source.length, []))), source.length, true);
    return finish().variables.get("later")!.kind === "constant";
  }
  const harmless = [
    "void 0",
    "`a`",
    "`${1 + 2}`",
    "-(60 * 1000) >> 1",
    "!o",
    "o === p",
    "typeof o < 'u'",
    "({ ['a']: 1, __proto__: null })",
    "(class { a = o.x; ['b'] = +o })",
  ];
  const conversions = [
    "+o",
    "o++",
    "1 + o",
    "o == 1",
    "p += o",
    "`${o}`",
    "o in p",
    "1 instanceof o",
    "/a/ + ''",
    "1n + 1",
    "({ [o]: 1 })",
    "(class { [o]; })",
    "Symbol(o)",
  ];
  const otherMembers = ["o.y", "o.y = 1", "Symbol.for('a')", "(class { [Symbol.iterator]() {} })"];
  const uses = [
    "o.x",
    "o?.x",
    "o.x = 1",
    "o[p]",
    "void o.x",
    "o.x === 1",
    "p.y = o",
    "var { x } = o",
    "var [x] = o",
    "(class { static a = o.x })",
    "(class { static { o.x } })",
    "(class { [o.x]; })",
  ];
  const all = [...harmless, ...conversions, ...otherMembers, ...uses];
  const keptAfter = (first: string, among = all) => among.filter(second => staysConstant(`${first}; ${second}`));

  test.each([
    "class o { x() {} a = { get x() {} } }",
    "class o extends p { constructor() {} }",
    "class o { static [p] = 'a' }",
    "var { toString } = Object.prototype",
    "var o = { join() {} }",
  ])("stays one after %s", first => expect(keptAfter(first)).toEqual(all));

  test.each([
    "class o { get x() {} }",
    "class o { toString() {} }",
    "var o = class { [p]() {} }",
    "class o extends Array { join() {} }",
  ])("stays one unless the prototype of %s may be read", first => {
    const reads = [
      "o[p]",
      "p.prototype",
      "o['prototype']",
      "var { prototype } = o",
      "var Map = o; Map.prototype",
      "{ let Map = o; Map.prototype }",
    ];
    const others = [...all, "p[0]", "Object.prototype.hasOwnProperty"].filter(second => !reads.includes(second));
    expect(keptAfter(first, [...reads, ...others])).toEqual(others);
  });

  test("stays one after a store to a prototype, unless a setter may run", () => {
    const stores = ["o.prototype.x = 1", "o.prototype.y = 1", "p.prototype = {}"];
    const among = [...stores, "o.prototype.x += 1", "o.prototype.x.y = 1", "o.prototype[p] = 1", "p.y = o.prototype"];
    expect(keptAfter("class o { get x() {} }", among)).toEqual(stores);
    expect(keptAfter("class o { set x(value) {} }", among)).toEqual(stores.slice(1));
    expect(keptAfter("class o { set ['x'](value) {} }", among)).toEqual([]);
  });

  test.each(["class o { static get x() {} }", "var o = { set 'x'(value) {} }"])(
    "stays one unless the accessor of %s may run",
    first => expect(keptAfter(first)).toEqual([...harmless, ...conversions, ...otherMembers]),
  );

  test.each([
    "class o { static toString() {} }",
    "var o = { 'valueOf': f }",
    "var o = { __proto__: /a/, get source() {} }",
    "var o = { get ['x']() {} }",
    "toString = f",
  ])("stays one only if nothing may run %s", first => expect(keptAfter(first)).toEqual(harmless));

  test.each([
    "RegExp.prototype.toString = f",
    "[o.valueOf] = [f]",
    "o.__proto__ = p",
    "o.join = f",
    "Object.prototype.return = f",
    "Error.prepareStackTrace = f",
    "Symbol.for = f",
    "globalThis.Symbol = f",
    "for (;;) o.x, o = { get x() {} }",
  ])("is a variable after %s", first => expect(keptAfter(first)).toEqual([]));
});

describe.concurrent.skipIf(!hasTier)("in parts", () => {
  test.each<[string, string, string, boolean?]>([
    ...[
      [`const o = { get x() ${READ_LATER} };`, "o.x"],
      [`const o = {}; o.toString = function () ${READ_LATER};`, "o + ''"],
      [`let text = ""; const o = { toString() ${READ_LATER} };`, "text += o"],
      [`const o = { toString() ${READ_LATER} };`, "{ [o]: 1 }"],
      [`const o = { __proto__: /a/, flags: "", get source() ${READ_LATER} };`, "[o] + ''"],
      [`RegExp.prototype.toString = function () ${READ_LATER};`, "[/a/] + ''"],
      [`const o = {}; [o.valueOf] = [() => ${READ_LATER}];`, "o + 1"],
      [`class A { get x() ${READ_LATER} } class B extends A {}`, "B.prototype.x"],
      [`const list = []; list.join = function () ${READ_LATER};`, "list + ''"],
      [`const o = { toString() ${READ_LATER} };`, "Symbol(o)"],
    ].map(([hook, use]): [string, string, string] => [
      `${use} cannot see a later constant`,
      "main.mjs",
      `${hook} const seen = ${use}; const later = 5; console.log(seen);`,
    ]),
    [
      "from and of say what is wrong with a constructor's result",
      "main.mjs",
      `for (const C of [function (n) { return new Uint8Array(n - 1); }, function () { return []; }])
        for (const f of [() => Uint8Array.of.call(C, 1, 2), () => Uint8Array.from.call(C, [1, 2])])
          try { f(); } catch (error) { console.log(error.message); }`,
    ],
    [
      "a written helper fills the exports where it stands, and a callback gets the arguments object",
      "main.cjs",
      `var __defProp = Object.defineProperty;
      var __export = (target, all) => { for (var name in all) __defProp(target, name, { get: all[name], enumerable: true }); };
      const early = () => typeof members;
      console.log(early());
      var members = {};
      __export(members, { n: () => n });
      function f() { return [].map.call(arguments, (item, index, all) => all.callee === f); }
      console.log(early(), members.n, f(n), f.caller, f.arguments);`,
    ],
    [
      "an imported module is a namespace to another part",
      "main.mjs",
      `const path = await import("node:path");
      console.log(path.join("a", "b" + n));
      ${Array.from({ length: 300 }, (_, k) => `function f${k}(x) { return [x, "a text that fills the part"].join(); } globalThis.last = f${k}(n);`).join("\n")}
      console.log(path.default.join("c", "d"));`,
      true,
    ],
    [
      "the audit accepts super() in a loop",
      "main.mjs",
      `class Late extends Object {
        constructor() { for (let k = 0; k <= n; k++) if (k === 1) super(); else if (k) this.a = k; }
      }
      console.log(new Late().a);`,
    ],
    [
      "a decoded or cloned text does not keep its document alive",
      "main.mjs",
      `import { readFileSync } from "node:fs";
      const rest = "y".repeat(5e5 + n), read = id => Buffer.from(String(id).padEnd(36, "x") + "&" + rest).toString();
      const size = () => +/VmRSS:\\s*(\\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1], before = size();
      const kept = [
        id => new URLSearchParams("a=" + read(id)).get("a"),
        id => decodeURIComponent(read(id).split("&")[0]),
        id => structuredClone(read(id).split("&")[0]),
      ].map(field => Array.from({ length: 1000 }, (_, id) => field(id)));
      console.log(!import.meta.path.includes("$bunfs") || size() - before < 250_000, kept.join().length);`,
    ],
    [
      "a function in a private field keeps its own name",
      "main.mjs",
      `class A {
        #named = function own() {}; #unnamed = () => n; #made = class {}; #method() {}
        names() { return [this.#named, this.#unnamed, this.#made, this.#method].map(f => f.name); }
      }
      console.log(new A().names());`,
    ],
    [
      "require does not convert its argument",
      "main.cjs",
      `try { require([{ toString: () => console.log("converted") }][n - 2]); } catch (error) { console.log(error.code); }`,
      true,
    ],
    [
      "what was yielded or captured can die",
      "main.mjs",
      `const [yielded, readers, watched] = [[], [], []];
      const watch = target => (yielded.push(new WeakRef(target)), target);
      const suspended = Array.from({ length: n }, function* () { for (;;) yield watch({}); });
      for (const generator of suspended) generator.next();
      (function () {
        const table = [n];
        watched.push(new WeakRef(table));
        readers.push(() => table);
      })();
      readers.pop()();
      ${COLLECT}
      console.log([...yielded, ...watched].map(ref => ref.deref()), suspended.length);`,
    ],
    [
      "members of the host need no engine",
      "main.mjs",
      `import { builtinModules } from "node:module";
      import { devNull } from "node:os";
      console.log(typeof crypto.subtle, crypto[Symbol.toStringTag], process.isBun, devNull, builtinModules.length);
      console.log((await import("node:crypto")).randomBytes(n).length);
      console.log("ab"["pad" + ["Start", "End"][n - 1]](4, "c"), [n]["findLast" + ["", "Index"][n - 1]](Boolean));`,
    ],
    [
      "the getter of an interface has its name",
      "main.mjs",
      `console.log(Object.getOwnPropertyDescriptor(Intl.Locale.prototype, "language").get.name);`,
    ],
    [
      "a format of Intl ignores a setter, and its getter checks the receiver",
      "main.mjs",
      `Object.defineProperty(Object.prototype, "locale", { set() { console.log("set"); }, configurable: true });
      const { format } = new Intl.NumberFormat("de"), { get } = Object.getOwnPropertyDescriptor(Intl.NumberFormat.prototype, "format");
      console.log(format(n + 0.5), format.length, get.name);
      try { get.call({}); } catch (error) { console.log(error.name); }`,
    ],
  ])("%s", async (_, name, source, startsEngine = false) => {
    expect(await compare(name, source, "--without", "inference,system")).toMatchObject({ startsEngine });
  });

  test.each([
    [
      "the jobs of a CommonJS entry come before its error",
      "main.cjs",
      `process.on("uncaughtException", error => console.log(error.message));
      Promise.resolve().then(() => console.log("job"));
      process.nextTick(() => console.log("tick"));
      throw new Error((exports.text = "thrown"));`,
    ],
    [
      "the error of a job has no context",
      "main.mjs",
      `import { AsyncLocalStorage } from "node:async_hooks";
      const storage = new AsyncLocalStorage();
      process.on("uncaughtException", error => console.log(error.message, storage.getStore()));
      const fail = name => storage.run(name, () => queueMicrotask(() => { throw new Error(name); }));
      fail("first"), setTimeout(fail, 1, "second");`,
    ],
    [
      "an init hook hears of ticks",
      "main.mjs",
      `import { createHook } from "node:async_hooks";
      const hook = createHook({ init: (id, type, trigger, { callback, args }) => console.log(id, type, trigger, callback.name, args) }).enable();
      process.nextTick(function first(x) { console.log(x); }, n), process.nextTick(function second() {});
      hook.disable(), process.nextTick(function third() {});`,
    ],
    [
      "the first import of a module fixes its exports",
      "main.mjs",
      `import url, { resolve } from "node:url";
      const query = require("node:querystring");
      url.resolve = query.escape = function first() {};
      const namespaces = [await import("node:url"), await import("node:querystring")];
      query.escape = function second() {};
      console.log(resolve.name, namespaces[0].resolve.name, namespaces[1].escape.name, (await import("querystring")).escape.name);`,
    ],
    [
      "process inherits the methods of its emitter",
      "main.mjs",
      `process.on = () => "own";
      console.log(process.on(), Object.keys(process).includes("on"), delete process.on, Object.hasOwn(process, "once"));
      process.on("exit", () => console.log(Object.getPrototypeOf(process).on === process.on));`,
    ],
    [
      "those methods give another receiver an emitter of its own",
      "main.mjs",
      `const above = Object.getPrototypeOf(process);
      for (const receiver of [{}, Object.create(process), new Proxy({}, {})]) {
        console.log(above.on.call(receiver, "a", x => console.log("heard", x)) === receiver, Object.hasOwn(receiver, "_events"));
        console.log(above.listenerCount.call({ _events: receiver._events }, "a"), above.emit.call(receiver, "a", n), process.emit("a"));
      }
      for (const name of Object.keys(above))
        for (const receiver of [{ get _events() { throw new Error("read"); } }, undefined, n])
          try { console.log(name, above[name].call(receiver, "a", () => {})); } catch (error) { console.log(error.message); }`,
    ],
    [
      "events.on inherits from the asynchronous iterators",
      "main.mjs",
      `import { EventEmitter, on } from "node:events";
      console.log(Object.getPrototypeOf(on(new EventEmitter(), "a")) === Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}).prototype));`,
    ],
    [
      "a disposable stack falls back to its own prototype",
      "main.mjs",
      `function Bare() {}
      Bare.prototype = undefined;
      console.log([DisposableStack, AsyncDisposableStack].map(C => Reflect.construct(C, [], Bare) instanceof C));`,
    ],
    [
      "a child process is printed as in Bun",
      "main.mjs",
      `const child = Bun.spawn(["true"], { stdout: "ignore" });
      await child.exited;
      console.log(Object.defineProperty(child, "pid", { value: 0 }));`,
    ],
    [
      "a getter of an option of Bun.spawn may add a channel",
      "main.mjs",
      `const child = Bun.spawn(["cat"], { stdin: "pipe", get argv0() { this.ipc = () => {}; } });
      console.log(child.connected), child.kill();`,
    ],
    [
      "a status, a chunk and a receiver are refused in Bun's words",
      "main.mjs",
      `const log = error => console.log(error.code, error.message);
      for (const status of [NaN, Infinity, 1e30, "x"]) await Promise.try(() => new Response("", { status })).catch(log);
      await new ReadableStream().values().next.call({}).catch(log);
      for (const chunk of [n, "a", undefined, new ArrayBuffer(n), new SharedArrayBuffer(n), new DataView(new ArrayBuffer(n))]) {
        const { readable, writable } = new TextDecoderStream();
        readable.getReader().read().catch(() => {});
        await writable.getWriter().write(chunk).catch(log);
      }`,
    ],
    [
      "the namespace of node:process listens for process",
      "main.mjs",
      `import * as stated from "node:process";
      const imported = await import("node:process");
      stated.on("a", console.log), imported.once("a", console.log), process.emit("a", process.on.length);`,
    ],
    [
      "a signal arrives in the engine's loop although process.on is wrapped",
      "main.mjs",
      `import { runInThisContext } from "node:vm";
      for (const [holder, key] of [[process, "on"], [Object.getPrototypeOf(process), "off"]]) {
        const old = holder[key];
        holder[key] = function (name, f) {
          return console.log(key, name), old.call(this, name, f);
        };
      }
      await new Promise(resolve => runInThisContext("setTimeout")(resolve, 1));
      const timer = setTimeout(() => {}, 1e6);
      process.on("SIGUSR2", function listener(name) {
        process.off(name, listener), clearTimeout(timer);
      });
      process.kill(process.pid, "SIGUSR2");`,
    ],
    [
      "import() converts its argument",
      "main.mjs",
      `console.log(typeof (await import({ toString: () => "node:os" })).homedir);
      console.log((await import(new URL("node:path"))).sep);
      await import({ toString() { throw n; } }).catch(console.log);`,
    ],
    [
      "the first import() of any module sees what has been replaced",
      "main.mjs",
      `import { join } from "node:path/posix";
      const [os, util, path] = [require("os"), require("util"), require("path")];
      os.homedir = util.format = path.join = function first() {};
      const [ofOS, { format }] = [await import("os"), await import("node:util"), await import("node:path")];
      os.homedir = function second() {};
      console.log(ofOS.homedir.name, (await import("node:os")).homedir.name, format.name, join === path.join);`,
    ],
    [
      "a function can inherit from a format of Intl",
      "main.mjs",
      `for (const C of [Intl.NumberFormat, Intl.DateTimeFormat]) {
        function Heir() {
          C.call(this, "de", { timeZone: "UTC" });
        }
        Heir.prototype = Object.create(C.prototype);
        const heir = new Heir();
        console.log(heir.format(n / 4), heir.resolvedOptions().locale, Reflect.ownKeys(heir), C("de") instanceof C);
      }`,
    ],
    [
      "the getter of the tag tells the kinds of views apart",
      "main.mjs",
      `const { get } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Int8Array.prototype), Symbol.toStringTag);
      const views = [BigInt64Array, BigUint64Array, Int32Array, DataView].map(C => new C(new ArrayBuffer(8 * n)));
      console.log([...views, Object.create(views[0]), {}, n].map(x => get.call(x)));`,
    ],
    [
      "a named import ignores a store through the parent of its module",
      "main.mjs",
      `import dns from "node:dns";
      import { lookup } from "node:dns/promises";
      import fs from "node:fs";
      import { readFile } from "node:fs/promises";
      import readline from "node:readline";
      import { createInterface } from "node:readline/promises";
      import stream from "node:stream";
      import { pipeline } from "node:stream/promises";
      import timers from "node:timers";
      import { setTimeout } from "node:timers/promises";
      import util from "node:util";
      import { isDate, isMap } from "node:util/types";
      import * as types from "node:util/types";
      function f() {}
      dns.promises.lookup = fs.promises.readFile = readline.promises.createInterface = stream.promises.pipeline = f;
      timers.promises.setTimeout = util.types.isDate = f;
      Object.assign(util.types, { isMap: f, isSet: f });
      console.log([lookup, readFile, createInterface, pipeline, setTimeout, isDate, isMap, types["is" + (n && "Set")]].map(x => x === f));`,
    ],
  ])("with the system library, %s", async (_, name, source) => {
    await compare(name, source, "--without", "inference");
  });

  test.each(["inference", "inference,bundler"])("node:process exports bound methods, without %s", async without => {
    const source = `import * as all from "node:process"; import { on, emit } from "node:process";
    const { once } = await import("node:process");
    const listener = () => console.log(/at emit/.test(new Error().stack));
    const results = [on("a", listener), { on }.on("a", listener), all.on("a", listener), once("a", listener)];
    console.log(results.map(x => x === process), on === all.on, on === process.on, on.name, emit("a"));
    process.emit = () => "replaced";
    console.log(emit("a"), process.listenerCount("a"));`;
    expect(await compare("main.mjs", source, "--without", without)).toMatchObject({ startsEngine: false });
  });

  test.each(["inference", "inference,system"])("fake timers, without %s", async without => {
    const source = `const { jest } = Bun.jest();
      jest.useFakeTimers();
      setTimeout(() => console.log(n), 1e6);
      jest.advanceTimersByTime(2e6);`;
    await compare("main.mjs", source, "--without", without);
  });

  test("a deep tail call returns to a helper of the bundler that is inlined", async () => {
    using directory = scratch();
    const [main, exe, profile] = ["main.cjs", "exe", "profile"].map(directory.file);
    await Bun.write(directory.file("module.mjs"), "export const x = process.argv.length;");
    await Bun.write(
      main,
      `"use strict";
      const deeply = (k, f) => (k ? deeply(k - 1, f) : f());
      function load() { return require("./module.mjs"); }
      console.log(deeply(+process.argv[2], load)?.x);
      for (let k = 0; k < 1e5; k++) load();`,
    );
    const build = [process.execPath, join(import.meta.dir, "../cli.ts"), main, "-o", exe, "--without", "inference"];
    for (const command of [
      [...build, "--record", profile],
      [exe, "0"],
      [...build, "--profile", profile],
    ])
      expect(await run(command, {}, 600)).toMatchObject({ code: 0 });
    // Only one call in several hundred goes back to the loop.
    for (let depth = 5e5; depth < 5e5 + 600; depth++) expect((await run([exe, `${depth}`])).out).toBe("3\n");
  });

  test("a secret key needs no engine with the system library", async () => {
    const source = `import { createHmac, createPrivateKey, createPublicKey, createSecretKey, KeyObject } from "node:crypto";
      for (const read of [createPrivateKey, createPublicKey])
        try { read("secret" + n); } catch (error) { console.log(error.code); }
      const key = createSecretKey(Buffer.from("secret" + n));
      console.log(key instanceof KeyObject, key.type, createHmac("sha256", key).update("a").digest("hex"));`;
    expect(await compare("main.mjs", source, "--without", "inference")).toMatchObject({ startsEngine: false });
  });
});
