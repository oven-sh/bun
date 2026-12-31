import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// What `bun test` runs and reports of files that use node:test.

// One line, in front of every .js file.
const prelude = [
  `const { test, it, describe, before, after, beforeEach, afterEach, mock } = require("node:test");`,
  `const assert = require("node:assert");`,
  `const bt = require("bun:test");`,
  `const L = (...args) => console.error("log", ...args);`,
  `const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));`,
  `const never = () => new Promise(() => {});`,
  `const boom = (message = "boom") => () => { throw new Error(message); };\n`,
].join(" ");

async function run(files: Record<string, string>, args: string[]) {
  using dir = tempDir(
    "node-test-results",
    Object.fromEntries(Object.entries(files).map(([name, text]) => [name, (/\.js$/.test(name) ? prelude : "") + text])),
  );
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", ...args],
    cwd: String(dir),
    // Not the terse output for agents, and bun:test's only() is allowed.
    env: { ...bunEnv, CI: "false", AGENT: "0", CLAUDECODE: undefined },
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  const byFile: Record<string, string[]> = { "": [] };
  let lines = byFile[""];
  for (const line of stderr.split(/\r?\n/)) {
    const file = /^(\w+\.test\.m?js):( \(run #\d+\))?$/.exec(line)?.[1];
    if (file) lines = byFile[file] ??= [];
    else if (line.startsWith("log ")) lines.push(line.slice(4));
    else if (line.startsWith("# Unhandled error")) lines.push("ERROR");
    else if (/^\((pass|fail|skip|todo)\)/.test(line)) lines.push(line.replace(/ \[[\d.]+m?s\]$/, ""));
    // The summary repeats them.
    else if (/^\d+ tests? (failed|skipped|todo):$/.test(line)) break;
  }
  const junit = join(String(dir), "junit.xml");
  if (existsSync(junit)) {
    for (const [, name, file, line] of readFileSync(junit, "utf8").matchAll(
      /<test(?:suite|case) name="([^"]*)"[^>]* file="([^"]*)"[^>]* line="(\d+)"/g,
    )) {
      byFile[file].push(`${name}:${line}`);
    }
  }
  return { byFile, exitCode };
}

const exitCodeOf = (results: string[]) => (/\(fail\)|ERROR/.test(results.join()) ? 1 : 0);

// The files of a group do not touch each other, so one process runs them all.
// prettier-ignore
const groups: [title: string, args: string[], rows: [source: string, result: string][]][] = [
  ["nesting", [], [
    [`describe("a",()=>{it("1",()=>L(1));describe("b",()=>{it("2",()=>L(2));describe("c",()=>{it("3",boom())})});it("4",()=>L(4))});test("5",()=>L(5))`, "1, (pass) a > 1, 2, (pass) a > b > 2, (fail) a > b > c > 3, 4, (pass) a > 4, 5, (pass) 5"],
    [`test("p",async t=>{await t.test("s1",()=>L(1));await t.test("s2",boom());await t.test("s3",()=>L(3))});test("q",()=>L("q"))`, "1, 3, (fail) p, q, (pass) q"],
    [`test("p",t=>{t.test("s",async()=>{await sleep(5);throw new Error("late")})});test("q",()=>L("q"))`, "(fail) p, q, (pass) q"],
    [`test("p",async t=>{describe("in",()=>{it("x",boom())});await sleep(20)})`, "(fail) p"],
    [`describe("a",async()=>{await sleep(10);it("1",()=>L(1));it("2",boom())})`, "1, (pass) a > 1, (fail) a > 2"],
    [`describe("a",()=>{it("1",()=>L(1));throw new Error("build")});test("z",()=>L("z"))`, "ERROR, z, (pass) z"],
    [`describe("a",async()=>{it("1",()=>L(1));await sleep(5);throw new Error("build")});test("z",()=>L("z"))`, "ERROR, z, (pass) z"],
    [`let s;test("p",t=>{s=t});test("q",()=>s.test("late",boom()))`, "(pass) p, (fail) q"],
    [`test("p",async t=>{await t.test("a",async t=>{await t.test("b",async t=>{await t.test("c",boom())})})})`, "(fail) p"],
    [`describe("empty",()=>{});describe("e2",()=>{after(boom())});test("z",()=>{})`, "ERROR, (pass) z"],
    [`test("p",async()=>{await test("inner",boom())})`, "(fail) p"],
    [`test("p",(t,done)=>setTimeout(()=>done(new Error("cb")),5));test("q",(t,done)=>setTimeout(done,5));test("r",async(t,done)=>{done()})`, "(fail) p, (pass) q, (fail) r"],
    [`test("u",()=>{throw undefined});test("n",()=>Promise.reject(null));test("z",()=>{throw 0});test("s",()=>{throw ""})`, "(fail) u, (fail) n, (fail) z, (fail) s"],
    [`test("p",()=>({then(r,j){j(new Error("thenable"))}}))`, "(fail) p"],
    [`test("p",async t=>{t.test("a",()=>{t.test("b",boom())})})`, "(fail) p"],
    [`const{promise,resolve}=Promise.withResolvers();promise.then(()=>test("later",boom()));test("1",async()=>{resolve();await sleep(5)})`, "(fail) 1"],
    [`test("p",async function*(){throw new Error("gen")});test("q",(t,done)=>{done();done()})`, "(pass) p, (fail) q"],
    [`test("p",async t=>{let s;await t.test("a",x=>{s=x});await s.test("late ok",()=>L("ran"));await s.test("late skip",{skip:true},boom())})`, "ran, (pass) p"],
    [`let s;test("p",t=>{s=t});test("q",()=>s.test("late",()=>{describe("d",()=>{it("x",boom())})}))`, "(pass) p, (fail) q"],
    [`test("p",t=>{t.after(()=>t.test("x",boom()))})`, "(fail) p"],
  ]],
  ["hooks", [], [
    [`before(()=>L("B"));after(()=>L("A"));beforeEach(t=>L("be",t.name));afterEach(t=>L("ae",t.name));test("1",()=>L(1));describe("s",()=>{before(()=>L("sB"));after(()=>L("sA"));beforeEach(()=>L("sbe"));afterEach(()=>L("sae"));it("2",()=>L(2));it("3",()=>L(3))})`, "B, be 1, 1, ae 1, (pass) 1, sB, be 2, sbe, 2, sae, ae 2, (pass) s > 2, be 3, sbe, 3, sae, ae 3, (pass) s > 3, sA, A"],
    [`before(boom());test("1",()=>L(1));test("2",()=>L(2))`, "ERROR, 1, (pass) 1, 2, (pass) 2"],
    [`after(boom());test("1",()=>L(1))`, "1, (pass) 1, ERROR"],
    [`beforeEach(boom());test("1",()=>L(1))`, "(fail) 1"],
    [`afterEach(boom());test("1",()=>L(1))`, "1, (fail) 1"],
    [`describe("s",()=>{before(boom());it("1",()=>L(1))});test("z",()=>L("z"))`, "ERROR, 1, (pass) s > 1, z, (pass) z"],
    [`describe("s",()=>{after(boom());it("1",()=>L(1))});test("z",()=>L("z"))`, "1, (pass) s > 1, ERROR, z, (pass) z"],
    [`describe("s",()=>{describe("n",()=>{before(boom());it("1",()=>L(1))});it("2",()=>L(2))})`, "ERROR, 1, (pass) s > n > 1, 2, (pass) s > 2"],
    [`describe("s",()=>{describe("n",()=>{after(boom());it("1",()=>L(1))});it("2",()=>L(2))})`, "1, (pass) s > n > 1, ERROR, 2, (pass) s > 2"],
    [`before(()=>{test("in-before",boom())});test("1",()=>L(1))`, "ERROR, 1, (pass) 1"],
    [`describe("s",()=>{before(()=>{it("in-before",boom())});it("1",()=>L(1))})`, "ERROR, 1, (pass) s > 1"],
    [`test("p",async t=>{t.before(boom());await t.test("s",()=>L("s"))})`, "(fail) p"],
    [`test("p",async t=>{t.after(boom())})`, "(fail) p"],
    [`test("p",async t=>{t.beforeEach(()=>L("be"));t.afterEach(boom());await t.test("s",()=>L("s"))})`, "be, s, (fail) p"],
    [`after(()=>{test("in-after",boom())});test("1",()=>L(1))`, "1, (pass) 1, ERROR"],
    [`before(boom());test.skip("1",()=>L(1))`, "ERROR, (skip) 1"],
    [`describe("s",()=>{before(boom("one"));before(()=>L("two"));after(()=>L("A"));it("1",()=>L(1))})`, "ERROR, two, 1, (pass) s > 1, A"],
    [`describe("s",()=>{after(boom("one"));after(()=>L("two"));it("1",()=>L(1))})`, "1, (pass) s > 1, ERROR, two"],
    [`before((t,done)=>setTimeout(()=>done(new Error("cb")),5));test("1",()=>L(1))`, "ERROR, 1, (pass) 1"],
    [`beforeEach(()=>{test("x",boom())});test("1",()=>L(1))`, "(fail) 1"],
    [`afterEach(t=>{t.test("x",boom())});test("1",()=>L(1))`, "1, (fail) 1"],
    [`test("1",()=>L(1));before(()=>L("B"));test("2",()=>L(2))`, "B, 1, (pass) 1, 2, (pass) 2"],
    [`describe("s",()=>{before(()=>{throw undefined});it("1",()=>L(1))})`, "ERROR, 1, (pass) s > 1"],
    [`describe("s",()=>{before(()=>{describe("d",()=>{it("x",boom())})});it("1",()=>L(1))})`, "ERROR, 1, (pass) s > 1"],
    [`test("p",async t=>{t.before(boom())})`, "(fail) p"],
    [`describe("s",()=>{afterEach(boom());describe("n",()=>{it("1",()=>L(1))})})`, "1, (fail) s > n > 1"],
    [`test("p",async t=>{describe("in",()=>{after(boom());it("x",()=>{})});await sleep(20)})`, "(fail) p"],
    [`test("p",t=>{after(boom())})`, "(fail) p"],
    [`before(t=>{t.test("x",boom())});test("1",()=>L(1))`, "ERROR, 1, (pass) 1"],
    [`before(t=>{t.after(boom())});test("1",()=>L(1))`, "1, (pass) 1, (fail) (unnamed)"],
    [`describe("s",()=>{before(()=>{after(boom())});it("1",()=>L(1))})`, "ERROR, 1, (pass) s > 1"],
    [`before(t=>{t.beforeEach(boom())});test("1",()=>L(1))`, "(fail) 1"],
  ]],
  ["concurrency", [], [
    [`describe("s",{concurrency:true},()=>{it("1",async()=>{await sleep(30);L(1)});it("2",()=>L(2));it("3",boom())})`, "1, (pass) s > 1, 2, (pass) s > 2, (fail) s > 3"],
    [`describe("s",{concurrency:true},()=>{describe("n",()=>{before(boom());it("1",()=>L(1))});it("2",()=>L(2))})`, "ERROR, 1, (pass) s > n > 1, 2, (pass) s > 2"],
    [`describe("s",{concurrency:true},()=>{describe("n",()=>{after(boom());it("1",()=>L(1))});it("2",()=>L(2))})`, "1, (pass) s > n > 1, ERROR, 2, (pass) s > 2"],
    [`describe("s",{concurrency:2},()=>{it.todo("t",()=>L("todo ran"));it.skip("k",()=>L("skip ran"));it("1",()=>L(1))})`, "(todo) s > t, (skip) s > k, 1, (pass) s > 1"],
    [`describe("s",{concurrency:2},()=>{it("1",async()=>{bt.expect.assertions(1);await sleep(10)});it("2",()=>{bt.expect(1).toBe(1)})})`, "(fail) s > 1, (pass) s > 2"],
    [`describe("s",{concurrency:2},()=>{it("1",()=>sleep(40));it("2",async()=>{setTimeout(boom("unc"),1);await sleep(20)})})`, "(pass) s > 1, (fail) s > 2"],
    [`test("p",{concurrency:true},async t=>{await Promise.all([t.test("a",async()=>{await sleep(20);L("a")}),t.test("b",()=>L("b")),t.test("c",boom())])})`, "a, b, (fail) p"],
    [`describe("s",{concurrency:true},()=>{before(boom());it("1",()=>L(1))})`, "ERROR, 1, (pass) s > 1"],
    [`describe("s",{concurrency:true},()=>{after(boom());it("1",()=>L(1))})`, "1, (pass) s > 1, ERROR"],
    [`describe("s",{concurrency:true},()=>{describe("n",()=>{it("1",()=>L(1));throw new Error("build")});it("2",()=>L(2))})`, "ERROR, 2, (pass) s > 2"],
    [`describe("s",{concurrency:2},()=>{it("1",t=>{t.skip()});it("2",t=>{t.todo();throw new Error("x")});it("3",boom())})`, "(skip) s > 1, (todo) s > 2, (fail) s > 3"],
  ]],
  ["concurrency", ["-t", "keep"], [
    [`describe("s",{concurrency:2},()=>{it("keep",()=>L("keep"));it("drop",()=>{L("drop");throw new Error("x")})})`, "keep, (pass) s > keep"],
  ]],
  ["concurrency", ["--timeout", "500"], [
    [`describe("s",{concurrency:2},()=>{it("1",never);it("2",()=>L(2))})`, "(fail) s > 1, 2, (pass) s > 2"],
  ]],
  ["concurrency", ["--concurrent"], [
    [`const{promise,resolve}=Promise.withResolvers();test("1",()=>promise);test("2",()=>{resolve();throw new Error("x")})`, "(fail) 2, (pass) 1"],
    [`const{promise,resolve}=Promise.withResolvers();describe("s",()=>{before(()=>L("B"));after(()=>L("A"));it("1",()=>promise);it("2",async()=>{resolve();throw new Error("x")})})`, "B, (fail) s > 2, (pass) s > 1, A"],
  ]],
  ["name filter", ["-t", "keep"], [
    [`before(()=>L("B"));after(()=>L("A"));test("keep",()=>L(1));test("drop",boom());describe("s",()=>{before(()=>L("sB"));after(()=>L("sA"));it("drop2",boom())})`, "B, 1, (pass) keep, A"],
    [`describe("s",()=>{after(boom());it("keep",()=>L(1));it("drop",()=>{})})`, "1, (pass) s > keep, ERROR"],
  ]],
  ["name filter", ["-t", "s keep"], [
    [`describe("s",()=>{before(()=>L("sB"));after(()=>L("sA"));it("keep",()=>L(1));it("drop",boom())})`, "sB, 1, (pass) s > keep, sA"],
  ]],
  ["todo, skip, only, expectFailure", [], [
    [`test.todo("a",boom());test.skip("b",boom());test("c",{skip:true},boom());test("d",{todo:"m"},boom());test("e",t=>{t.skip("m")});test("f",t=>{t.todo();throw new Error("x")});test.todo("g")`, "(todo) a, (skip) b, (skip) c, (todo) d, (skip) e, (todo) f, (todo) g"],
    [`describe.todo("s",()=>{it("1",boom());it("2",()=>L(2))});describe.skip("k",()=>{L("body");it("3",boom())})`, "(todo) s > 1, (todo) s > 2"],
    [`test.only("a",()=>L(1));test("b",boom());describe.only("s",()=>{it("c",()=>L(3))})`, "1, (pass) a, (fail) b, 3, (pass) s > c"],
    [`test("p",async t=>{await t.test("a",{todo:true},boom());await t.test("b",{skip:true},boom())})`, "(pass) p"],
    [`test("p",async t=>{t.skip();await t.test("a",boom())})`, "(fail) p"],
    [`test("a",{expectFailure:true},boom());test("b",{expectFailure:true},()=>{})`, "(pass) a, (fail) b"],
    [`describe("s",{todo:true},()=>{before(boom());it("1",()=>L(1))})`, "(todo) s > 1"],
    [`afterEach(boom());test("a",t=>{t.skip()})`, "(skip) a"],
    [`test("a",{skip:false,todo:false},boom())`, "(fail) a"],
    [`test("a",{expectFailure:true},t=>{t.after(boom("after"));throw new Error("x")})`, "(pass) a"],
    [`test("p",async t=>{t.todo();await t.test("a",boom())})`, "(todo) p"],
    [`test("p",async t=>{await t.test("a",boom());t.todo()})`, "(fail) p"],
    [`test("p",async t=>{await t.test("a",t=>{t.todo();throw new Error("x")})})`, "(pass) p"],
    [`test("p",async t=>{await t.test("a",async t=>{t.skip();await t.test("b",boom())})})`, "(fail) p"],
    [`test("p",t=>{t.skip();throw new Error("x")})`, "(skip) p"],
    [`test("p",{expectFailure:true},async t=>{await t.test("a",()=>{})})`, "(fail) p"],
    [`test("a",{skip:""},boom());test("b",{todo:""},boom());test("c",{skip:0},boom())`, "(fail) a, (fail) b, (fail) c"],
    [`test("p",async t=>{await t.test("a",{expectFailure:true},boom());await t.test("b",{expectFailure:true},()=>{})})`, "(fail) p"],
  ]],
  ["todo, skip, only, expectFailure", ["--todo"], [
    [`test.todo("a",boom());test.todo("b",()=>L("passes"))`, "(todo) a, passes, (fail) b"],
    [`describe.todo("s",()=>{it("1",boom());it("2",()=>L(2))})`, "(todo) s > 1, 2, (fail) s > 2"],
  ]],
  ["retry", ["--retry", "3"], [
    [`let n=0;test("1",()=>{L("try",++n);if(n<3)throw new Error("x")})`, "try 1, try 2, try 3, (pass) 1 (attempt 3)"],
  ]],
  ["retry", ["--retry", "2"], [
    [`let n=0;describe("s",()=>{beforeEach(()=>L("be"));it("1",()=>{L("try",++n);if(n<2)throw new Error("x")});it("2",()=>L(2))})`, "be, try 1, be, try 2, (pass) s > 1 (attempt 2), be, 2, (pass) s > 2"],
    [`test("1",boom())`, "(fail) 1 (attempt 3)"],
    [`let n=0;test("p",async t=>{L("try",++n);await t.test("s",boom())})`, "try 1, try 2, try 3, (fail) p (attempt 3)"],
    [`let n=0;describe("s",{concurrency:2},()=>{it("1",()=>{L("try",++n);if(n<2)throw new Error("x")})})`, "try 1, try 2, (pass) s > 1 (attempt 2)"],
    [`let n=0;describe("s",()=>{it("p",async t=>{L("try",++n);await t.test("s",()=>{if(n<2)throw new Error("x")})})})`, "try 1, try 2, (pass) s > p (attempt 2)"],
  ]],
  ["retry", ["--retry", "1"], [
    [`let n=0;test("p",async t=>{t.plan(1);L("try",++n);if(n>1)return;t.assert.ok(false)})`, "try 1, try 2, (fail) p (attempt 2)"],
    [`let n=0;test("p",async t=>{t.after(()=>L("after",n));L("try",++n);if(n<2)throw new Error("x")})`, "try 1, after 1, try 2, after 2, (pass) p (attempt 2)"],
  ]],
  ["retry", ["--retry", "1", "--timeout", "500"], [
    [`let n=0;test("p",async()=>{if(++n<2)await never()});test("q",()=>L("q"))`, "(pass) p (attempt 2), q, (pass) q"],
  ]],
  ["timeouts and signals", [], [
    [`test("1",{timeout:30},never);test("2",()=>L(2))`, "(fail) 1, 2, (pass) 2"],
    [`before(never,{timeout:20});test("1",()=>L(1))`, "ERROR, 1, (pass) 1"],
    [`const ac=new AbortController();test("1",{signal:ac.signal},()=>{ac.abort();return never()});test("2",{signal:AbortSignal.abort()},()=>L(2))`, "(fail) 1, (fail) 2"],
    [`test("p",async t=>{await t.test("s",{timeout:20},never)})`, "(fail) p"],
    [`const ac=new AbortController();describe("s",{signal:ac.signal},()=>{it("1",()=>{ac.abort()});it("2",()=>L(2))})`, "(fail) s > 1, (fail) s > 2"],
    [`test("p",{timeout:50},async t=>{await t.test("s",{timeout:200},never)})`, "(fail) p"],
    [`test("1",{timeout:0},()=>{});test("2",{timeout:1},()=>{for(const e=Date.now()+20;Date.now()<e;);});describe("s",{timeout:20000},()=>{it("3",()=>{bt.jest.useFakeTimers();bt.jest.advanceTimersByTime(1e6)});it("4",()=>{bt.jest.useRealTimers()})})`, "(pass) 1, (pass) 2, (pass) s > 3, (pass) s > 4"],
  ]],
  ["timeouts and signals", ["--timeout", "500"], [
    [`test("1",never);test("2",()=>L(2))`, "(fail) 1, 2, (pass) 2"],
  ]],
  ["timeouts and signals", ["--timeout", "100"], [
    [`test("1",{timeout:20000},()=>sleep(300));test("2",{timeout:Infinity},()=>sleep(300));describe("s",{timeout:20000},()=>{it("3",()=>sleep(300))})`, "(pass) 1, (pass) 2, (pass) s > 3"],
  ]],
  ["timeouts and signals", ["--timeout", "20000"], [
    [`describe("s",{timeout:500},()=>{it("1",()=>L(1));it("2",never);it("3",()=>L(3))});test("z",()=>L("z"))`, "1, (pass) s > 1, (fail) s > 2, (fail) s > 3, z, (pass) z"],
  ]],
  ["timeouts and signals", ["--timeout", "1000"], [
    [`before(()=>sleep(400));before(()=>sleep(400));test("1",()=>sleep(400))`, "(pass) 1"],
  ]],
  ["timeouts and signals", ["--timeout", "1001"], [
    [`describe("s",()=>{before(()=>sleep(400));before(()=>sleep(400));before(()=>sleep(400));it("1",()=>{})})`, "(pass) s > 1"],
  ]],
  ["timeouts and signals", ["--timeout", "501"], [
    [`before(never);test("1",()=>L(1))`, "(fail) (unnamed)"],
    [`describe("s",()=>{it("1",never);it("2",()=>L(2));after(()=>L("A"))})`, "(fail) s > 1, 2, (pass) s > 2, A"],
  ]],
  ["timeouts and signals", ["--timeout", "1002"], [
    [`after(()=>sleep(400));after(()=>sleep(400));after(()=>sleep(400));test("1",()=>{})`, "(pass) 1"],
  ]],
  ["mixed with bun:test", [], [
    [`bt.describe("a",()=>{test("1",()=>L(1))});bt.describe("b",()=>{test("2",()=>L(2))});bt.describe("c",()=>{test("3",boom())})`, "1, (pass) a > 1, 2, (pass) b > 2, (fail) c > 3"],
    [`bt.describe.each([1,2])("e%d",n=>{before(()=>L("B",n));after(()=>L("A",n));test("t",()=>L(n))})`, "B 1, 1, (pass) e1 > t, A 1, B 2, 2, (pass) e2 > t, A 2"],
    [`before(()=>L("B"));after(()=>L("A"));bt.test("1",()=>L(1))`, "B, 1, (pass) 1, A"],
    [`describe("s",()=>{before(()=>L("B"));bt.test("1",()=>L(1));it("2",()=>L(2));after(()=>L("A"))})`, "B, 1, (pass) s > 1, 2, (pass) s > 2, A"],
    [`describe("s",()=>{before(boom());bt.test("1",()=>L(1))})`, "ERROR, 1, (pass) s > 1"],
    [`before(boom());bt.test("1",()=>L(1))`, "ERROR, 1, (pass) 1"],
    [`bt.beforeAll(()=>L("bB"));bt.beforeEach(()=>L("bbe"));bt.afterEach(()=>L("bae"));bt.afterAll(()=>L("bA"));before(()=>L("B"));after(()=>L("A"));test("1",()=>L(1));bt.test("2",()=>L(2))`, "bB, B, bbe, 1, bae, (pass) 1, bbe, 2, bae, (pass) 2, bA, A"],
    [`bt.beforeEach(boom());test("1",()=>L(1))`, "(fail) 1"],
    [`describe("s",()=>{bt.describe("in",()=>{it("1",()=>L(1));it("2",boom())})})`, "1, (pass) s > in > 1, (fail) s > in > 2"],
    [`bt.test("p",async()=>{await test("in",boom())})`, "(fail) p"],
    [`test("p",()=>{bt.test("in",()=>{})})`, "(fail) p"],
    [`describe("s",()=>{bt.beforeAll(()=>L("bB"));bt.afterAll(boom());it("1",()=>L(1))})`, "bB, 1, (pass) s > 1, (fail) s > (unnamed)"],
    [`bt.describe.skip("s",()=>{test("1",boom());after(boom())});bt.describe.todo("t",()=>{test("2",boom())});test("3",()=>L(3))`, "(skip) s > 1, (todo) t > 2, 3, (pass) 3"],
    [`const{promise,resolve}=Promise.withResolvers();bt.describe.concurrent("s",()=>{test("1",()=>promise);test("2",()=>{resolve();throw new Error("x")})})`, "(fail) s > 2, (pass) s > 1"],
    [`describe("s",async()=>{await sleep(5);bt.test("1",boom());it("2",()=>L(2))})`, "(fail) s > 1, 2, (pass) s > 2"],
    [`bt.describe("s",()=>{beforeEach(()=>L("be"));test("1",()=>L(1))});test("2",()=>L(2))`, "be, 1, (pass) s > 1, be, 2, (pass) 2"],
    [`test("1",()=>{bt.onTestFinished(()=>L("fin"))});test("2",()=>{bt.expect({a:1}).toMatchInlineSnapshot(\`\n{\n  "a": 2,\n}\n\`)})`, "fin, (pass) 1, (fail) 2"],
  ]],
  ["expect.assertions", [], [
    [`test("1",()=>{bt.expect.assertions(1)});test("2",()=>{bt.expect.hasAssertions()});test("3",()=>{bt.expect.assertions(1);bt.expect(1).toBe(1)})`, "(fail) 1, (fail) 2, (pass) 3"],
    [`describe("s",()=>{it("1",async()=>{bt.expect.assertions(2);await sleep(5);bt.expect(1).toBe(1)});it("2",()=>{bt.expect(1).toBe(1)})})`, "(fail) s > 1, (pass) s > 2"],
  ]],
  ["uncaught errors", [], [
    [`test("1",async()=>{setTimeout(boom("unc"),1);await sleep(30)});test("2",()=>L(2))`, "(fail) 1, 2, (pass) 2"],
    [`test("1",async()=>{Promise.reject(new Error("rej"));await sleep(30)});test("2",()=>L(2))`, "(fail) 1, 2, (pass) 2"],
    [`describe("s",()=>{it("1",async()=>{process.nextTick(boom("tick"));await sleep(20)});it("2",()=>L(2))})`, "(fail) s > 1, 2, (pass) s > 2"],
    [`before(async()=>{setTimeout(boom("unc"),1);await sleep(20)});test("1",()=>L(1))`, "ERROR, 1, (pass) 1"],
    [`test("p",async t=>{await t.test("s",async()=>{setTimeout(boom("unc"),1);await sleep(20)})})`, "(fail) p"],
    [`test("1",(t,done)=>{setTimeout(()=>{assert.strictEqual(1,2);done()},1)});test("2",()=>L(2))`, "(fail) 1, 2, (pass) 2"],
  ]],
  ["mocks, plans and contexts", [], [
    [`const o={f(){return 1}};test("1",t=>{t.mock.method(o,"f",()=>2);L(o.f(),o.f.mock.callCount())});test("2",()=>L(o.f()))`, "2 1, (pass) 1, 1, (pass) 2"],
    [`test("1",t=>{t.mock.timers.enable({apis:["setTimeout"]});let x=0;setTimeout(()=>x++,1000);t.mock.timers.tick(1000);L(x)});test("2",()=>sleep(5))`, "1, (pass) 1, (pass) 2"],
    [`test("1",{timeout:50},async t=>{t.mock.timers.enable();await new Promise(()=>{})});test("2",()=>L(2))`, "(fail) 1, 2, (pass) 2"],
    [`const f=mock.fn(()=>1,()=>2,{times:1});test("1",()=>{L(f(),f(),f.mock.calls.length);mock.reset()})`, "2 1 2, (pass) 1"],
    [`test("1",t=>{t.plan(2);t.assert.ok(1)});test("2",{plan:1},t=>{t.assert.ok(1);t.assert.ok(1)});test("3",t=>{t.plan(1);t.assert.equal(1,1)})`, "(fail) 1, (fail) 2, (pass) 3"],
    [`describe("s",s=>{L(s.name);it("1",t=>{L(t.name,t.fullName,typeof t.filePath,t.signal.aborted,t.attempt)})})`, "s, 1 s > 1 string false 0, (pass) s > 1"],
    [`afterEach(t=>L(t.passed,!!t.error));test("1",boom());test("2",()=>{})`, "false true, (fail) 1, true false, (pass) 2"],
    [`test("1",async t=>{let n=0;L(await t.waitFor(()=>{if(++n<3)throw new Error("x");return n},{interval:1}))});test("2",t=>t.waitFor(boom(),{interval:1,timeout:20}))`, "3, (pass) 1, (fail) 2"],
    [`test("1",t=>{t.diagnostic("hello")});test(function named(){});test(()=>{});test("nofn");test({name:"opt"},()=>{})`, "(pass) 1, (pass) named, (pass) <anonymous>, (pass) nofn, (pass) opt"],
    [`test("1",t=>{const o={get x(){return 1}};t.mock.getter(o,"x",()=>2);L(o.x);const p=t.mock.property({a:1},"a",5);L(p.a)})`, "2, 5, (pass) 1"],
    [`require("node:test").assert.register("mine",()=>{throw new Error("x")});test("1",t=>t.assert.mine())`, "(fail) 1"],
    [`test("1",async t=>{t.plan(1,{wait:true});setTimeout(()=>t.assert.ok(false),5)});test("2",()=>sleep(20))`, "(fail) 1, (pass) 2"],
    [`test("x",()=>{try{require("node:test").run({isolation:"none",files:[]})}catch(e){L(e.code)}});test("y",async()=>{setTimeout(boom("unc"),1);await sleep(30)})`, "ERR_NOT_IMPLEMENTED, (pass) x, (fail) y"],
  ]],
  ["snapshots and newer members", [], [
    [`test("1",t=>{t.assert.snapshot({a:1})})`, "(fail) 1"],
    [`test("1",t=>{const f=t.mock.fn();t.assert.callCount(f,1)});test("2",t=>{t.assert.callCount(t.mock.fn(),0)})`, "(fail) 1, (pass) 2"],
    [`test.expectFailure("1",boom());test("2",t=>{t.log("x")})`, "(pass) 1, (pass) 2"],
  ]],
  ["arguments", [], [
    [`test("a",undefined,boom());test("b",null,boom());test(undefined,boom());test(undefined,undefined,boom());test("",boom());test({name:"o",fn:boom()});test("c",{fn:boom()});test(7,boom())`, "(fail) a, (fail) b, (fail) <anonymous>, (fail) <anonymous>, (fail) <anonymous>, (fail) o, (fail) c, (fail) <anonymous>"],
    [`describe("a",undefined,()=>{it("1",boom())});describe({name:"o",fn(){it("2",boom())}})`, "(fail) a > 1, (fail) o > 2"],
  ]],
  ["JUnit", ["--reporter=junit", "--reporter-outfile=junit.xml"], [
    [`\n\ntest("1",()=>{});\n\ndescribe("s",()=>{\n it("2",boom());\n it.skip("3",()=>{});\n describe("n",()=>{\n  it.todo("4")\n })\n})`, "(pass) 1, (fail) s > 2, (skip) s > 3, (todo) s > n > 4, 1:4, s:6, 2:7, 3:8, n:9, 4:10"],
    [`\ndescribe("s",{concurrency:2},async()=>{\n await sleep(1);\n it("2",()=>{});\n})`, "(pass) s > 2, s:3, 2:5"],
  ]],
];

test.concurrent.each(groups)(
  "%s %j",
  async (_, args, rows) => {
    const name = (i: number) => `f${String(i).padStart(2, "0")}.test.js`;
    const { byFile, exitCode } = await run(Object.fromEntries(rows.map(([source], i) => [name(i), source])), args);
    expect(rows.map(([source], i) => [source, byFile[name(i)]?.join(", ")])).toEqual(rows);
    expect(exitCode).toBe(exitCodeOf(rows.map(row => row[1])));
  },
  30_000,
);

// prettier-ignore
const runs: [title: string, args: string[], files: Record<string, string>, result: string][] = [
  ["hooks", [], { "a.test.js": `before(()=>L("B"));after(()=>L("A"))` }, "B, A"],
  ["hooks", [], { "a.test.js": `before(boom());` }, "ERROR"],
  ["hooks", [], { "a.test.js": `after(boom());` }, "ERROR"],
  ["concurrency", ["--bail"], { "a.test.js": `describe("s",{concurrency:2},()=>{it("1",boom());it("2",()=>L(2));it("3",()=>L(3))});test("4",()=>L(4))` }, "(fail) s > 1"],
  ["concurrency", ["--timeout", "60000"], { "a.test.js": `bt.setDefaultTimeout(500);describe("s",{concurrency:2},()=>{it("1",never);it("2",()=>L(2))})` }, "(fail) s > 1, 2, (pass) s > 2"],
  ["name filter", ["-t", "keep"], { "a.test.mjs": `import {test} from "node:test";await test("drop",()=>{throw new Error("x")});await test("keep",()=>{})` }, "(pass) keep"],
  ["bail", ["--bail"], { "a.test.js": `after(()=>L("A"));test("1",boom());test("2",()=>L(2))` }, "(fail) 1"],
  ["bail", ["--bail=2"], { "a.test.js": `describe("s",()=>{after(()=>L("A"));it("1",boom());it("2",boom());it("3",()=>L(3))})` }, "(fail) s > 1, (fail) s > 2"],
  ["rerun-each", ["--rerun-each", "3"], { "a.test.mjs": `import{test,before,after}from"node:test";const n=globalThis.n=(globalThis.n??0)+1;before(()=>console.error("log B"));after(()=>console.error("log A"));test("1",()=>{if(n==2)throw new Error("x")})` }, "B, (pass) 1, A, B, (fail) 1, A, B, (pass) 1, A"],
  ["rerun-each", ["--rerun-each", "2"], { "a.test.mjs": `import{describe,it,before}from"node:test";describe("s",{concurrency:2},()=>{before(()=>console.error("log B"));it("1",t=>t.test("s",()=>console.error("log s")))})` }, "B, s, (pass) s > 1, B, s, (pass) s > 1"],
  ["preload", ["--preload", "./pre.js"], { "pre.js": `before(()=>L("pB"));after(()=>L("pA"));beforeEach(t=>L("pbe"));afterEach(()=>L("pae"))`, "a.test.js": `after(()=>L("aA"));test("a",()=>L("a"))`, "b.test.js": `after(()=>L("bA"));test("b",()=>L("b"))` }, "pB, pbe, a, pae, (pass) a, aA, b, (pass) b, bA, pA"],
  ["preload", ["--preload", "./pre.js"], { "pre.js": `before(boom())`, "a.test.js": `test("a",()=>L("a"))`, "b.test.js": `test("b",()=>L("b"))` }, "ERROR, a, (pass) a, b, (pass) b"],
  ["preload", ["--preload", "./pre.js"], { "pre.js": `after(boom())`, "a.test.js": `test("a",()=>L("a"))`, "b.test.js": `test("b",()=>L("b"))` }, "a, (pass) a, b, (pass) b, ERROR"],
  ["preload", ["--preload", "./pre.js"], { "pre.js": ``, "a.test.js": `before(()=>L("aB"));after(boom());test("a",()=>L("a"))`, "b.test.js": `test("b",()=>L("b"))` }, "aB, a, (pass) a, ERROR, b, (pass) b"],
  ["preload", ["--preload", "./pre.js"], { "pre.js": `test("in preload",boom())`, "a.test.js": `test("a",()=>L("a"))` }, "ERROR"],
  ["several files", [], { "a.test.js": `beforeEach(()=>L("abe"));after(()=>L("aA"));test("a",boom())`, "b.test.js": `before(()=>L("bB"));test("b",()=>L("b"))` }, "abe, (fail) a, aA, bB, b, (pass) b"],
  ["several files", [], { "a.test.js": `globalThis.o={f(){return 1}};mock.method(o,"f",()=>2);test("a",()=>L(o.f()))`, "b.test.js": `test("b",()=>{mock.fn();L(o.f())})` }, "2, (pass) a, 1, (pass) b"],
  ["several files", [], { "h.js": `module.exports=n=>{before(()=>L("B",n));test(n,()=>L(n))}`, "a.test.js": `require("./h.js")("a")`, "b.test.js": `require("./h.js")("b")` }, "B a, a, (pass) a, B b, b, (pass) b"],
  ["several files", ["--isolate"], { "a.test.js": `test("a",()=>L("a"))`, "b.test.js": `test("b",boom())` }, "a, (pass) a, (fail) b"],
  ["several files", [], { "a.test.mjs": `import {describe,it} from "node:test";describe("s",async()=>{await import("./x.mjs");it("1",()=>{})})`, "x.mjs": `import {it} from "node:test";it("imported",()=>{throw new Error("x")})` }, "(fail) s > imported, (pass) s > 1"],
  ["mixed with bun:test", [], { "a.test.js": `bt.test.only("o",()=>L("o"));test("1",boom());describe("s",()=>{it("2",boom())})` }, "o, (pass) o"],
  ["uncaught errors", [], { "a.test.js": `test("1",()=>{});throw new Error("top")` }, "ERROR"],
  ["mocks, plans and contexts", [], { "a.test.js": `mock.timers.enable({apis:["setTimeout","Date"]});test("1",()=>{L(Date.now())});test("2",boom());after(()=>mock.timers.reset())` }, "0, (pass) 1, (fail) 2"],
  ["mocks, plans and contexts", [], { "a.test.js": `const {AsyncLocalStorage:A}=require("async_hooks");const s=new A;s.run(1,()=>{beforeEach(()=>L("be",s.getStore()));test("1",()=>L(s.getStore()))})` }, "be 1, 1, (pass) 1"],
  ["mocks, plans and contexts", [], { "a.test.js": `test("x",()=>new Promise((r,j)=>{let n=0;require("node:test").run({files:[__dirname+"/b.js"]}).on("test:fail",()=>n++).on("end",()=>{L("failed",n>0);r()}).resume()}))`, "b.js": `test("in",boom())` }, "failed true, (pass) x"],
  ["mocks, plans and contexts", [], { "a.test.js": `test("x",t=>{t.assert.snapshot("a");t.assert.snapshot("b")})`, "a.test.js.snapshot": `exports[\`x 1\`] = \`\n"a"\n\`;\nexports[\`x 2\`] = \`\n"c"\n\`;\n` }, "(fail) x"],
  ["no tests", ["--pass-with-no-tests"], { "a.test.js": `before(boom())` }, "ERROR"],
];

test.concurrent.each(runs)(
  "%s %j %#",
  async (_, args, files, result) => {
    const { byFile, exitCode } = await run(files, args);
    expect(Object.values(byFile).flat().join(", ")).toBe(result);
    expect(exitCode).toBe(exitCodeOf([result]));
  },
  30_000,
);
