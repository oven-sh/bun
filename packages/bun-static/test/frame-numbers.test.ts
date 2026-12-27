// Each of these programs has numbers in a frame that spell the address of a node of a linked queue, and that are still needed.
// If one passed for a reference, it would keep all later nodes.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { readUnlinked } from "../src/stale";
import { hasTier } from "./tier";

const { RUNTIME } = hasTier ? await import("../src/runtime") : ({} as never);

const WITHOUT = { closed: "parts", open: "closed,parts", parts: "inference", sealed: "inference" };
const MODES = ["closed", "open", "parts"] as const;
/** The heap begins near one of so many multiples of 2 MB. */
const PLACES = 260;

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout.split("\n");
}

async function expectNoLeak(mode: keyof typeof WITHOUT, body: string, { count = 3, limit = 80 } = {}) {
  using cwd = tempDir("bun-static-frame-numbers", {
    "main.mjs": `import { openSync, readFileSync, readSync } from "node:fs";
      const one = process.argv.length - 1, place = n => ${RUNTIME.HEAP + 500_008} + n * one * 2 ** 21;
      function findHeap() {
        const fd = openSync("/proc/self/pagemap", "r"), entry = new Uint8Array(8);
        const page = parseInt(readFileSync("/proc/self/smaps", "utf8").split("KernelPageSize:")[1]) * 1024;
        for (let n = 1; n < ${PLACES}; n++) if (readSync(fd, entry, 0, 8, 8 * Math.floor(place(n) / page)) && entry[7] >> 6) return place(n);
        throw new Error("no heap");
      }
      const kept = [];
      function stored(value) { return kept[kept.push({ value }) - one].value; }
      function weigh(o, n) { return n < 0 ? weigh(o, n + 1) + weigh(o, n + 2) : (o.uses++, o.rate * n); }
      function main() {
        let head = { id: 0, batch: null, next: null }, tail = head, size = 0, sum = 0;
        ${body}
        return sum;
      }
      console.log(main() > 0);
      console.log(parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10);`,
  });
  const cli = join(import.meta.dir, "../cli.ts");
  const build = (...flags: string[]) =>
    run(`${cwd}`, bunExe(), cli, "main.mjs", "-o", "main", "--without", WITHOUT[mode], ...flags);
  if (mode === "sealed") {
    await build("--sealed", "--record", "profile");
    await run(`${cwd}`, "./main");
    await build("--sealed", "--profile", "profile");
  } else await build();
  // Some other word may keep a node in any one run.
  const runs = await Promise.all(Array.from({ length: count }, () => run(`${cwd}`, "./main")));
  const [result, peak] = runs.sort((a, b) => +a[1] - +b[1])[count - 3];
  expect(result).toBe("true");
  expect(+peak).toBeLessThan(limit);
}

const nodes = (count: number, work = "", length = 60_000) => `
  for (let id = 0; id < ${count}; id++) {
    tail = tail.next = { id, batch: null, next: null };
    ${work}
    if (++size > ${length}) ((sum += head.id & 1), (head = head.next), size--);
  }`;
const batches = (count: number, work = "") => `
  for (let id = 0; id < ${count}; id++) {
    tail = tail.next = { id, batch: null, next: null };
    tail.batch = new Array(6000).fill(tail);
    ${work}
    if (++size > 200) ((head = head.next), (sum += head.batch[id % 6000].id), size--);
  }`;

const KINDS = {
  doubles: [(at: string) => `1 + ${at} / 2 ** 52`, (k: string) => `sum += ${k} * id;`],
  "stored doubles": [(at: string) => `stored(1 + ${at} / 2 ** 52)`, (k: string) => `sum += ${k} * id;`],
  times: [(at: string) => `2 ** 40 + (${at} & -8192) / 4096`, (k: string) => `sum += ${k} / (id + 1);`],
  seconds: [
    (at: string) => `stored(2 ** 30 + (${at} >>> 22) + (one - 1) / 2)`,
    (k: string) => `sum += ${k} / (id + 1);`,
  ],
  deadlines: [(at: string) => `stored(${at} | 0)`, (k: string) => `if (head.id > ${k}) sum++;`],
  objects: [(at: string) => `{ rate: 1 + ${at} / 2 ** 52, uses: 0 }`, (k: string) => `sum += weigh(${k}, id);`],
  hashes: [(at: string) => `Math.imul(${at}, one)`, (k: string) => `sum += (${k} ^ id) & 7;`],
};
/** One for each place: their declarations, and a statement that needs them. */
function everywhere(kind: keyof typeof KINDS) {
  const [make, use] = KINDS[kind];
  const all = (text: (n: number) => string) => Array.from({ length: PLACES }, (_, n) => text(n)).join("\n");
  return [all(n => `const k${n} = ${make(`place(${n})`)};`), `if (id % 1024 === 0) { ${all(n => use(`k${n}`))} }`];
}

describe.concurrent.skipIf(!hasTier || isASAN).each(MODES)("numbers that are older than a queue, %s", mode => {
  test.each(["doubles", "times", "hashes"] as const)(
    "%s keep no node",
    async kind => {
      const [numbers, work] = everywhere(kind);
      await expectNoLeak(mode, numbers + nodes(10_000_000, work));
    },
    600_000,
  );

  test("keep no long array", async () => {
    const [numbers, work] = everywhere("doubles");
    await expectNoLeak(mode, numbers + batches(10_000, work));
  }, 600_000);
});

test.concurrent.skipIf(!hasTier || isASAN).each(["closed", "open"] as const)(
  "an array in a frame keeps no long array at 2 GB, %s",
  mode =>
    expectNoLeak(
      mode,
      `let [done, count] = [false, 0];
      for (let n = 0; n < 16; n++) kept.push({ value: new Uint8Array(1 << 17).fill(one) });
      kept.push({ value: new Uint8Array(2 ** 31 - findHeap() - (5 << 20)) });
      ${batches(10_000, "if (!done) done = ++count > 1e6; if (id % 100 === 0) Bun.gc(true);")}
      sum += kept[16].value[count];`,
      // The engine and the tables for the ballast take up to 100 MB.
      { limit: 160 },
    ),
  600_000,
);

/** What the back end says of the frame during the first call, without the words that are not needed. */
function contents(...lines: string[]) {
  const stdin = Buffer.from(`Block 0\n${lines.join("\n")}\n\n`);
  const cmd = [bunExe(), "--static-tier", "--assemble", "--unlinked", "--live-words"];
  const [{ live }] = readUnlinked(Bun.spawnSync(cmd, { env: bunEnv, stdin }).stdout);
  expect(live[0] % 2).toBe(1);
  const kindOf = (word: number) =>
    ["", "any", "whole", "number"][((live[2] >> word) & 1) + 2 * ((live[3] >> word) & 1)];
  return [...new Set([...Array(live[0] >> 2).keys()].map(kindOf))].filter(Boolean).sort().join();
}

test.skipIf(!hasTier)("the back end takes no address for a number", () => {
  // The first line of a case is number 5. Its last one is the value that has to outlast the call, as number 20.
  const across = (before: string[], ...after: string[]) =>
    contents(
      ...["Parameters", "Const i 4096", "Load i 2 0 0", "Const w 32", ...before.slice(0, -1)],
      ...[...Array(16 - before.length).fill("Const i 0"), before.at(-1)!, "Call v 1", ...after, "Oops"],
    );
  const [NUMBER, WHOLE] = ["Load iN 2 8 0", "Load iV 2 16 0"];
  const of = (...lines: string[]) => across(lines, "Store 20 2 0 0");
  expect({
    declared: of(NUMBER),
    square: of(NUMBER, "Mul 5 5"),
    remainder: of(NUMBER, "Load iN 2 24 0", "MulHigh 5 6", "Mod 7 6"),
    whole: of(WHOLE),
    undeclared: of("Load i 2 8 0"),
    sameLoad: of("Store 3 2 24 0", "Load iN 2 0 0"),
    timesFlag: of(NUMBER, "Mul 3 5"),
    rounded: of(NUMBER, "Div 3 5", "Mul 6 5"),
    inside: of(NUMBER, "Add 3 5"),
    converted: of("IToD 3"),
    convertedWhole: of(WHOLE, "IToD 5"),
    packed: of(WHOLE, "Shl 5 4", "BitOr 5 6"),
  }).toEqual({
    ...{
      declared: "number",
      square: "number",
      remainder: "number",
      whole: "number,whole",
      undeclared: "any",
      sameLoad: "any",
    },
    ...{ timesFlag: "any", rounded: "any", inside: "any", converted: "any", convertedWhole: "any", packed: "any" },
  });
});

test.concurrent.skipIf(!hasTier || isASAN)(
  "a double in an object in a frame keeps no node",
  async () => {
    const [make, use] = KINDS.objects;
    await expectNoLeak("sealed", `${nodes(500_000)} const k = ${make("findHeap()")}; ${nodes(10_000_000, use("k"))}`);
  },
  600_000,
);

describe.concurrent.skipIf(!hasTier || isASAN).each(MODES)("numbers that are younger than a queue, %s", mode => {
  test.each(["doubles", "stored doubles", "hashes"] as const)(
    "%s keep no node",
    async kind => {
      const [numbers, work] = everywhere(kind);
      await expectNoLeak(mode, nodes(500_000) + numbers + nodes(10_000_000, work));
    },
    600_000,
  );

  test.each(["stored doubles", "hashes", "deadlines"] as const)(
    "%s that each round needs keep no node",
    async kind => {
      const [make, use] = KINDS[kind];
      await expectNoLeak(mode, `${nodes(500_000)} const k = ${make("findHeap()")}; ${nodes(10_000_000, use("k"))}`);
    },
    600_000,
  );

  test("a hash keeps no node if many collections start in the runtime", async () => {
    const work = `sum += (k ^ id) & 7; tail.batch = "n" + id; sum += head.batch?.length ?? 0;`;
    const start = `${nodes(500_000)} const k = Math.imul(findHeap(), one);`;
    await expectNoLeak(mode, start + nodes(4_000_000, work), { count: 16 });
  }, 600_000);
});

const lines = (count: number, text: (n: number) => string) =>
  Array.from({ length: count }, (_, n) => text(n)).join("\n");
const ballast = (count: number, work = "") => `for (let id = 0; id < ${count}; id++) { pile = { id, pile }; ${work} }`;

test.concurrent.skipIf(!hasTier || isASAN)(
  "numbers that come and go keep no node in a large heap",
  async () => {
    const [make, use] = KINDS.doubles;
    const near = (count: number, megabytes: number, loop: (work: string) => string) => `{
    ${lines(count, n => `const k${n} = ${make(`(heap + ${(megabytes << 20) + (n << 14)})`)};`)}
    ${loop(`if (id % 1024 === 0) { ${lines(count, n => use(`k${n}`))} }`)} }`;
    await expectNoLeak(
      "closed",
      `let pile = null; ${ballast(250_000)} const heap = findHeap();
    ${near(64, 8, work => ballast(1_000_000, work))}
    ${near(7, 22, work => ballast(300_000, work) + nodes(30_000_000, work, 600_000))}
    for (; pile; pile = pile.pile) sum += pile.id;`,
      { limit: 180 },
    );
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN).each(MODES)(
  "times in seconds that are younger than a queue keep no node, %s",
  async mode => {
    const [numbers, work] = everywhere("seconds");
    await expectNoLeak(mode, nodes(1_000_000, "", 300_000) + numbers + nodes(20_000_000, work, 300_000), {
      limit: 140,
    });
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN)(
  "a time in an object that a frame points at keeps no node",
  async () => {
    await expectNoLeak(
      "open",
      `let pile = null; ${ballast(250_000)}
    const start = n => n < 0 ? start(n + 1) ?? start(n + 2) : stored({ rate: ${KINDS.times[0]("(findHeap() + (5 << 20))")}, uses: 0 });
    const job = start(one);
    ${nodes(20_000_000, "job.uses++;", 400_000)}
    for (sum += job.rate + job.uses; pile; pile = pile.pile) sum += pile.id;`,
      { limit: 140 },
    );
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN)(
  "doubles that point at the pages of the start keep no node",
  async () => {
    const all = (count: number, text: (n: number) => string) =>
      Array.from({ length: count }, (_, n) => text(n)).join("");
    // No page of the start has cells of this size.
    const node = `{ ${all(21, n => `f${n}: id, `)} later: null }`;
    await expectNoLeak(
      "parts",
      `const fd = openSync("/proc/self/pagemap", "r"), entry = new Uint8Array(8);
      let start = place(${PLACES}) & -16384, id = 0;
      while (start > place(0) && !(readSync(fd, entry, 0, 8, start >> 9) && entry[7] >> 6)) start -= 16384;
      ${all(20, n => `const k${n} = 1 + (start - ${n * 16384 + 1000}) / 2 ** 52;`)}
      for (head = tail = ${node}; id < 2_000_000; id++) {
        tail = tail.later = ${node};
        if (id % 1024 === 0) { ${all(20, n => `sum += k${n} * id;`)} }
        if (++size > 20_000) ((head = head.later), size--);
      }`,
    );
  },
  600_000,
);
