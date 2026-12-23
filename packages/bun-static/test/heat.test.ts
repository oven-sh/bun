import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { Dice } from "./harden/machine/dice";
import { programOf } from "./harden/machine/programs";
import { hasTier } from "./tier";

async function run(cwd: string, cmd: string[], env = {}) {
  if (isASAN) cmd = ["setarch", "-R", ...cmd];
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
interface Settings {
  /** In operations. A program of a test is far below the usual one. */
  budget?: number;
  flags?: string[];
  args?: string[];
  /** What the command of the build starts with. */
  prefix?: string[];
}
/** Compares the program with Bun. "size" has the bytes of code of the functions whose names match. */
async function build(source: string, { budget, flags = [], args = [], prefix = [] }: Settings = {}) {
  using cwd = tempDir("bun-static-heat", { "main.mjs": source });
  const command = [...prefix, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main"];
  if (source.startsWith("// @bun")) command.push("--no-bundle");
  const built = await run(cwd, [...command, "--without", "inference", "--keep", "kept", ...flags], {
    BUN_STATIC_HEAT_BUDGET: budget?.toString(),
    BUN_STATIC_FREQUENT_LEAD: "4",
    BUN_STATIC_VERIFY: "1",
    BUN_STATIC_AUDIT: "1",
  });
  expect(built).toMatchObject({ stderr: "", exitCode: 0 });
  const expected = await run(cwd, [bunExe(), "main.mjs", ...args]);
  expect(await run(cwd, ["./main", ...args])).toEqual({ ...expected, exitCode: 0 });
  const map = await Bun.file(`${cwd}/kept/perf.map`).text();
  const sizes = (symbol: string) => map.match(new RegExp(`\\w+(?= ${symbol}$)`, "gm"))!.map(size => parseInt(size, 16));
  const size = (name: string) => Math.sumPrecise(sizes(`${name}@\\d+`));
  return { map, size, sizes };
}
const times = (length: number, text: (n: number) => string) => Array.from({ length }, (_, n) => text(n)).join("\n");
/** Twenty operations, whose fast paths take several times the room of calls. */
const WORK = times(5, n => `o.x${n} = o.a * o.b;`);
/** They are only called from a table. */
const fillers = (length: number, body = WORK) => `${times(length, n => `function filler${n}(o) { ${body} return o; }`)}
var fillers = [${times(length, n => `filler${n},`)}];
console.log(fillers[process.argv.length]({ a: 2, b: 3 }));`;

describe.concurrent.skipIf(!hasTier)("without a profile", () => {
  test("a callee may have a property and no object", async () => {
    await build(`function F(n) { if (n) console.log(new.target(0)); return 1; } new F(1);`);
  });
  test("fast paths go to what is likely to run", async () => {
    const body = `(o) { ${WORK} }`;
    const source = `${fillers(100)}
function byName${body}
function byAlias${body}
function byCall${body}
function asCallback${body}
function afterAwait${body}
function afterYield${body}
function seldom${body}
function beforeThrow${body}
class Box { asMethod${body} }
Box.prototype.assigned = function byPrototype${body};
var shelf = { inLiteral${body} };
var variable;
function install() { shelf.alias = byAlias; variable = function byVariable${body}; }
function main(all, box) {
  for (const o of all) byName(o), variable(o), shelf.alias(o), byCall.call(null, o), shelf.inLiteral(o), box.asMethod(o), box.assigned(o), all.forEach(asCallback);
  if (all.length > 1) if (box) if (all[1]) seldom(all[1]);
  if (!box) throw beforeThrow(all);
}
async function waits(all) { for (const o of all) await o, afterAwait(o); }
function* yields(all) { for (const o of all) yield o, afterYield(o); }
function loops(o) { if (o) if (o.a) if (o.b) for (let n = 0; n < 3; n++) { ${WORK} } }
var all = [{ a: 1, b: 2 }, { b: "3", a: 4 }];
install(), main(all, new Box()), await waits(all), loops(...yields(all));
console.log(all);`;
    const [some, all] = await Promise.all([600, undefined].map(budget => build(source, { budget })));
    const hot = all.size("byName");
    const likely =
      "byName byAlias byCall byVariable byPrototype asCallback asMethod inLiteral afterAwait afterYield loops";
    const names = [...likely.split(" "), "seldom", "beforeThrow"];
    expect(names.filter(name => some.size(name) > hot / 2).join(" ")).toBe(likely);
    expect(names.filter(name => all.size(name) > hot / 2)).toEqual(names);
  });

  test("functions that seem to be unused come last, in the budget and in the layout", async () => {
    const names = times(20, n => `unused${n}\nused${n}`).split("\n");
    const source = `${names.map(name => `function ${name}(o) { ${WORK} return o; }`).join("\n")}
var library = { ${names} };
function main(o) { ${times(20, n => `library.used${n}(o);`)} return o; }
console.log(process.argv.map(() => main({ a: 2, b: 3 })));`;
    const { map, size } = await build(source, { budget: 540 });
    expect(size("unused\\d+")).toBeLessThan(size("used\\d+") / 4);
    const order = map.match(/\w*used\d+(?=@)/g)!;
    expect(order.findIndex(name => name.startsWith("unused"))).toBe(20);
  });

  test("there are fewer fast paths as the room runs out, and in a large source", async () => {
    const sources = [...[200, 300, 600].map(length => fillers(length)), `// @bun\n${fillers(200)}${" ".repeat(16e6)}`];
    const builds = await Promise.all(sources.map(source => build(source, { budget: 4600 })));
    const sizes = builds.map(({ sizes }) => sizes("filler\\S+"));
    const hot = Math.max(...sizes[0]);
    const percents = sizes.map(all => (100 * all.filter(size => size > hot / 2).length) / all.length);
    [100, 64, 26, 12].forEach((percent, n) => expect(percents[n]).toBeWithin(percent - 3, percent + 3));
  });

  test("short loops come first, and have a limit too", async () => {
    const source = fillers(200, `for (let n = 0; n < 2; n++) { ${WORK} }`);
    const builds = await Promise.all([2750, 5000, undefined].map(budget => build(source, { budget })));
    const [half, enough, all] = builds.map(({ size }) => size("filler\\d+"));
    expect(enough / all).toBeGreaterThan(0.9);
    expect(half / all).toBeWithin(0.4, 0.75);
  });

  test("the way to a throw has fast paths too, first if it is caught or the only way", async () => {
    const source = `${fillers(100)}
function caught(o) { try { if (o.c) return; ${WORK} if (o.c) o.d = 1; throw o; } catch {} }
function always(o) { ${WORK} if (o.c) o.d = 1; throw o; }
function seldom(o) { if (o.a) return; ${WORK} if (o.c) o.d = 1; throw o; }
function plain(o) { ${WORK} }
for (const a of process.argv.keys()) try { var o = { a: a + 1, b: 2 }; caught(o), seldom(o), plain(o), always(o); } catch (o) { console.log(o); }`;
    const builds = await Promise.all([500, undefined].map(budget => build(source, { budget })));
    const names = ["caught", "always", "seldom"];
    const hot = builds.map(({ size }) => names.filter(name => size(name) > size("plain") / 2));
    expect(hot).toEqual([["caught", "always"], names]);
  });

  test("slow paths are compact, and so is the prelude", async () => {
    const source = fillers(100);
    const [usual, other] = await Promise.all(
      [[], ["--without", "inference,heat"]].map(flags => build(source, { flags })),
    );
    expect(usual.size("filler\\d+")).toBeLessThan(0.95 * other.size("filler\\d+"));
    const [prelude, otherPrelude] = [usual, other].map(({ sizes }) => Math.sumPrecise(sizes("\\w+_js\\d+")));
    expect(prelude).toBeLessThan(0.9 * otherPrelude);
  });

  test("a long loop at the top level has fast paths, unless there is much more", async () => {
    const loop = `var o = { a: process.argv.length, b: 3 };
for (let n = 0; n < o.a; n++) { ${times(40, n => `if (n < ${n}) { ${WORK} }`)} }
console.log(o);`;
    const rest = loop.repeat(3);
    const builds = await Promise.all([loop, loop + rest].map(source => build(source)));
    const [alone, withRest] = builds.map(({ sizes }) => Math.max(...sizes("\\S*@\\d+")));
    expect(withRest).toBeLessThan(alone);
  });

  const large = (source: string) => `// @bun\n${source}\n${" ".repeat(16e6)}`;

  test("the rest of a large program gets the bargains, while there is room", async () => {
    const TESTS = times(5, n => `if (o === "a${n}" || typeof o === "function" || o < ${n}) return ${n};`);
    const source = large(`${times(100, n => `function tests${n}(o) { ${TESTS} }`)}
${times(100, n => `function reads${n}(o) { o.p.q.r.s.t; }`)}
var o = JSON.parse('{ "p": { "q": { "r": { "s": 1 } } } }');
for (const f of [${times(100, n => `tests${n},`)}]) console.log(["a1", "a" + process.argv.length, f, 1.5, o, null, 2n].map(f));
for (const f of [${times(100, n => `reads${n},`)}]) f(o);`);
    const flags = ["--without", "inference,bargains"];
    const [usual, without, tight, tightWithout] = await Promise.all(
      [{}, { flags }, { budget: 700 }, { budget: 700, flags }].map(settings => build(source, settings)),
    );
    expect(usual.size("tests\\d+")).toBeGreaterThan(1.2 * without.size("tests\\d+"));
    expect(usual.size("reads\\d+") / without.size("reads\\d+")).toBeWithin(0.98, 1.02);
    expect(tight.sizes("\\S+")).toEqual(tightWithout.sizes("\\S+"));
  });

  test.each([[[]], [["--check"]], [["--sealed"]]])("bargains fit the calls around them (%p)", async flags => {
    await build(large(programOf(new Dice(`bargains ${flags}`), 100)), { flags, args: ["7", "255"] });
  });

  test("the number of threads makes no difference", async () => {
    const link = (n: number) => `function f${n}(o) { if (o.b--) { ${WORK} f${(n * n) % 300}(o); } return o; }`;
    const source = `// @bun\n${times(300, n => link(n) + " ".repeat(4000))}\nconsole.log(f7({ a: 2, b: 9 }));`;
    const [, core] = /Cpus_allowed_list:\s*(\d+)/.exec(await Bun.file("/proc/self/status").text())!;
    const [many, one] = await Promise.all(
      [[], ["taskset", "-c", core]].map(prefix => build(source, { budget: 4000, prefix })),
    );
    expect(one.sizes("\\S+")).toEqual(many.sizes("\\S+"));
  });

  test.each([
    [0, []],
    [1500, ["--check"]],
    [3000, ["--sealed"]],
  ])("blocks of all grades fit together (%p operations, %p)", async (budget, flags) => {
    await build(programOf(new Dice(`heat ${budget}`), 100), { budget, flags, args: ["7", "255"] });
  });

  test.each(["loops", "numbers", "inlined", "frames"])("so do those of %s.js", async name => {
    const source = await Bun.file(join(import.meta.dir, `parts/${name}.js`)).text();
    await build(source, { budget: source.length >> 6, args: ["all"] });
  });
});
