import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

const PROGRAM = String.raw`import { readFileSync } from "node:fs";
const status = name => 1024 * readFileSync("/proc/self/status", "latin1").match(new RegExp("^" + name + ":\\s*(\\d+)", "m"))[1];
const [name, size, rounds] = process.argv.slice(2);
const line = "\x1b[1m" + process.argv.length + " is the start of a long line" + (name === "wide" ? "\u2192" : ".").repeat(60) + "\n";
const sum = () => {
  let text = "";
  while (text.length < size) text += Buffer.alloc(Math.min(size / 4, 65536), line).toString();
  return text;
};
const decoded = () => Buffer.alloc(+size, line).toString();
const wrapped = text => ["<", text, ">"].join("");
const steps = {
  joined: [decoded, wrapped, wrapped],
  replaced: [sum, text => text.replace(/\x1b\[\d*m/g, "")],
  stripped: [sum, Bun.stripANSI],
  wide: [sum, Bun.stripANSI, text => (text + "\n").trim(), wrapped, JSON.stringify, JSON.parse],
}[name];
await Bun.sleep(1);
// Without these, a full collection would be cheap enough to come anyway.
globalThis.kept = Array.from({ length: size / 200 }, (_, n) => ({ n, list: [n, { n }] }));
Bun.gc(true);
const before = status("VmRSS");
let text;
for (let n = 0; n < rounds; n++) for (const step of steps) text = await step(text);
console.error(JSON.stringify({ copies: (status("VmHWM") - before) / size, pid: process.pid }));
console.log(text.length, Bun.hash(text));`;

describe.concurrent.skipIf(!hasTier || isASAN || targetsASAN)("dikes", () => {
  let cwd: ReturnType<typeof tempDir>;
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return { stdout, stderr };
  }
  async function compare(program: string, given: string[], env = {}) {
    const [ours, theirs] = await Promise.all([run([program, ...given], env), run([bunExe(), "main.mjs", ...given])]);
    expect(ours.stdout).toBe(theirs.stdout);
    return JSON.parse(ours.stderr);
  }
  const build = (file: string, to: string, ...flags: string[]) =>
    run([bunExe(), join(import.meta.dir, "../cli.ts"), file, "-o", to, "--without", "inference", ...flags]);
  beforeAll(async () => {
    cwd = tempDir("bun-static-dikes", {
      "main.mjs": PROGRAM,
      "pace.mjs": String.raw`import { readFileSync } from "node:fs";
const diary = () => readFileSync("diary." + process.pid, "latin1").trim().split("\n").map(line => JSON.parse(line));
const dikes = () => diary().filter(row => row.n_dike).length;
const sum = size => {
  let text = "";
  while (text.length < size) text += Buffer.alloc(65536, "\x1b[1mthis is the start of a line that is not short at all\n").toString();
  return text;
};
async function output(text) {
  for (const step of [sum, text => text.replace(/\x1b\[\d*m/g, ""), text => ["<", text, ">"].join(""), text => text.toUpperCase(), text => text.length])
    text = await step(text);
}
async function work() {
  for (let n = 0; n < 200; n++) (globalThis.garbage = Array.from({ length: 5000 }, (_, n) => ({ n }))), await Bun.sleep(5);
}
const cases = {
  async allowance() {
    await work(), Bun.gc(true), await output(1e7);
    // The last match would keep the text alive.
    globalThis.garbage = /\d/.exec(process.pid);
    await work();
    return diary().at(-1).b_allowance < 7e6;
  },
  async pages() {
    await work(), Bun.gc(true), await output(7e6), await work(), await work();
    return diary().at(-1).b_free < 9e6;
  },
  async waves() {
    const wave = () => Array.from({ length: 500 }, () => Buffer.alloc(1e6, 1)).length;
    for (let n = 0; n < 8; n++) wave(), sum(5e6).search(/z/);
    return dikes() < 4;
  },
  async flood() {
    globalThis.garbage = [new Uint8Array(6e6), new Uint8Array(2.5e8)];
    await work(), Bun.gc(true);
    const before = dikes();
    await output(1e7);
    return dikes() > before;
  },
};
await Bun.sleep(1);
globalThis.kept = Array.from({ length: 8e4 + process.argv.length }, (_, n) => ({ n, list: [n, { n }] }));
console.log(await cases[process.argv[2]]());`,
      "strip.mjs": String.raw`for (const unit of ["a", "\x1b[1m", "a\x1b[1m", "\u2192\x1b[1m", "\x9c", "a long \xe9 line\x1b[1m", "a long \u2192 line\x1b[1m"])
  for (const length of [2 ** 20 - 20, 2 ** 20 + 20, 2 ** 22]) {
    const text = Bun.stripANSI(unit.repeat(length / unit.length + process.argv.length));
    console.log(text.length, Bun.hash(text));
  }`,
    });
    await Promise.all([
      build("main.mjs", "main", "--with", "dikes"),
      build("pace.mjs", "pace", "--with", "dikes"),
      build("main.mjs", "checked", "--with", "dikes", "--check"),
    ]);
  }, 300_000);
  afterAll(() => cwd?.[Symbol.dispose]());

  test.each(["joined", "replaced", "stripped"])(
    "a huge text is only there twice while it is %s",
    async name => {
      expect((await compare("./main", [name, "24e6", "1"])).copies).toBeLessThan(2.55);
    },
    300_000,
  );
  test("they stop if such texts keep coming", async () => {
    const { pid } = await compare("./main", ["replaced", "12e6", "60"], { BUN_STATIC_DIARY: "diary" });
    const count = (await Bun.file(join(String(cwd), "diary." + pid)).text()).split("n_dike").length - 1;
    expect(count).toBeWithin(1, 40);
  }, 300_000);
  test.each(["joined", "replaced", "stripped", "wide"])(
    "under stress: %s",
    async name => {
      for (const seed of [1, 2, 3])
        await compare("./checked", [name, "1e5", "10"], { BUN_STATIC_STRESS: seed + "x20" });
    },
    300_000,
  );
  test.each([
    ["garbage does not take the place of the text", "allowance"],
    ["the pages of the last copies go back too", "pages"],
    ["they pay for all the pages that they give back", "waves"],
    ["they come again after a cell that was too large for one", "flood"],
  ])(
    "%s",
    async (_, name) => {
      expect((await run(["./pace", name], { BUN_STATIC_DIARY: "diary" })).stdout).toBe("true\n");
    },
    300_000,
  );
  test("a long text is stripped as in Bun", async () => {
    await build("strip.mjs", "strip");
    expect(await run(["./strip"])).toEqual(await run([bunExe(), "strip.mjs"]));
  }, 300_000);
});
