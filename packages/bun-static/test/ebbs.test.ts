import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

/** This is too much work for a rest, even on a busy machine, and too little garbage for a collection. */
const ANIMATION = `const work = ({ user, system } = process.cpuUsage()) => user + system;
const animation = setInterval(() => {
  for (const enough = work() + 4000; work() < enough; ) for (const end = performance.now() + 5; performance.now() < end; );
}, 50);`;
const PROGRAM = String.raw`import { readFileSync } from "node:fs";
const status = name => +readFileSync("/proc/self/status", "latin1").match(new RegExp("^" + name + ":\\s*(\\d+)", "m"))[1];
const megabytes = () => status("RssAnon") / 1024;
const sleep = time => new Promise(resolve => setTimeout(resolve, time));
const name = process.argv[2], kept = [];
const rows = count => Array.from({ length: count }, (_, n) => ({ n, text: "row " + n, bytes: new Array(100).fill(n / 8) }));
const lasting = rows(100 * process.argv.length);
const buffers = (count, size) => void kept.push(Array.from({ length: count }, () => Buffer.alloc(size, 1)));
const surges = {
  objects: () => void kept.push(rows(30000)),
  buffers: () => buffers(300, 1e5),
  held: () => buffers(10, 3e6),
};
${ANIMATION}
await sleep(1);
const before = megabytes();
surges[name]();
// It is old, and still alive at the last full collection.
for (let n = 0; n < 3; n++) Bun.gc(true), await sleep(name === "held" ? 2000 : 100);
const hasGrown = megabytes() > before + 20;
kept.length = 0;
for (let n = 0; n < 30 && megabytes() > before + 10; n++) await sleep(1500);
console.log(hasGrown, megabytes() <= before + 10, Bun.deepEquals(lasting, rows(lasting.length)));
clearInterval(animation);`;

describe.concurrent.skipIf(!hasTier || isASAN || targetsASAN)("ebbs", () => {
  let cwd: ReturnType<typeof tempDir>;
  async function run(...cmd: string[]) {
    await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: bunEnv });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return stdout;
  }
  const build = (file: string, to: string, ...flags: string[]) =>
    run(bunExe(), join(import.meta.dir, "../cli.ts"), file, "-o", to, "--without", "inference", ...flags);
  beforeAll(async () => {
    cwd = tempDir("bun-static-ebbs", {
      "main.mjs": PROGRAM,
      "waves.mjs": `${ANIMATION}
let drops = 0;
for (let n = 0; n < 10; n++) {
  globalThis.kept = Array.from({ length: 120 }, () => Buffer.alloc(1e5, 1));
  globalThis.kept = null;
  await Bun.sleep(1), Bun.gc(true);
  const before = process.memoryUsage.rss();
  await Bun.sleep(3000);
  drops += process.memoryUsage.rss() < before - 3e6;
}
clearInterval(animation);
console.log(drops);`,
      "young.mjs": String.raw`import { readFileSync } from "node:fs";
const last = () => JSON.parse(readFileSync("diary." + process.pid, "latin1").trim().split("\n").at(-1));
${ANIMATION}
await Bun.sleep(1);
globalThis.lasting = Array.from({ length: 2e4 * process.argv.length }, (_, n) => ({ n, items: [n] }));
function collectYoung() {
  for (const { ms } = last(); last().ms === ms; ) for (let n = 0; n < 1e4; n++) globalThis.garbage = { n };
}
const grow = () => void (globalThis.text = Buffer.alloc(12e6 * process.argv.length, "a").toString());
// Only some collections leave their survivors young.
for (let n = 0; n < 30 && last().b_allowance <= 2e7; n++) {
  for (let k = 0; k < 20 + n; k++) collectYoung();
  grow(), Bun.gc(true), Bun.gc(true);
  globalThis.text = null;
  await Bun.sleep(1), collectYoung();
}
const hasGrown = last().b_allowance > 2e7;
for (let n = 0; n < 30 && last().b_allowance > 1e7; n++) await Bun.sleep(1500);
console.log(hasGrown, last().b_allowance <= 1e7);
clearInterval(animation);`,
      // The second rest takes 30 seconds of waiting. Amid those, the buffers bring a collection that is too long to pass for that.
      "waits.mjs": String.raw`import { readFileSync } from "node:fs";
const reasons = () => readFileSync("diary." + process.pid, "latin1").trim().split("\n").map(line => JSON.parse(line).reason);
const [FULLY, TIGHTLY, ON_REQUEST] = [2, 256, 2048];
const isRest = reason => reason & TIGHTLY, isEbb = reason => (reason & (FULLY | TIGHTLY | ON_REQUEST)) === FULLY;
globalThis.lasting = Array.from({ length: 4e5 * process.argv.length }, (_, n) => ({ n, text: "row " + n, items: [n] }));
// This pays for half of it.
const work = ({ user, system } = process.cpuUsage()) => user + system;
while (work() < 18e5);
do await Bun.sleep(3000);
while (!reasons().some(isRest));
globalThis.buffers = Array.from({ length: 10 }, () => Buffer.alloc(4e6, 1));
await Bun.sleep(1);
const before = reasons().length;
await Bun.sleep(40e3);
console.log(reasons().slice(before).some(isEbb), reasons().slice(before).some(isRest));`,
    });
    await Promise.all([build("main.mjs", "main", "--with", "ebbs"), build("main.mjs", "without")]);
  }, 300_000);
  afterAll(() => cwd?.[Symbol.dispose]());

  test.each(["objects", "buffers", "held"])(
    "the memory of a surge goes back during light work: %s",
    async name => {
      const outputs = await Promise.all([run("./main", name), run("./without", name)]);
      expect(outputs).toEqual(["true true true\n", "true false true\n"]);
    },
    300_000,
  );

  test("garbage does not take the place of a surge that has died young", async () => {
    await build("young.mjs", "young", "--with", "ebbs");
    expect(await run("env", "BUN_STATIC_DIARY=diary", "./young")).toBe("true true\n");
  }, 300_000);

  test("pages that are needed again and again mostly stay", async () => {
    await build("waves.mjs", "waves", "--with", "ebbs");
    expect(+(await run("./waves"))).toBeLessThan(5);
  }, 300_000);

  test("their collections do not put off a rest", async () => {
    await build("waits.mjs", "waits", "--with", "ebbs");
    expect(await run("env", "BUN_STATIC_DIARY=diary", "./waits")).toBe("true true\n");
  }, 300_000);
});
