// Something has a node of a linked queue for a few turns. Once it has died, it must not keep the rest. See static_tier/reviews.h.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cmd: string[]) {
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return { stdout, megabytes: Number(/VmHWM:\s*(\d+)/.exec(stdout)?.[1]) / 1024 };
}
const MODES = { closed: "--without=parts", open: "--without=closed,parts", parts: "--without=inference" };
const PLAIN_NODES = `const make = id => ({ value: item(id), next: null });
  const link = (a, b) => (a.next = b), after = a => a.next, valueOf = a => a.value;`;
/** All nodes take more than 200 MB. */
async function expectNoLeak(mode: keyof typeof MODES, declarations: string, job = "") {
  using directory = tempDir("bun-static-reviews", {
    "main.mjs": `import { readFileSync } from "node:fs";
      const item = id => ({ id, name: ("n" + id).padEnd(400, "x").toUpperCase() });
      ${declarations}
      let head = make(0), tail = head, sum = 0, turns = 0, count = 0;
      function turn() {
        turns++;
        ${job}
        for (let n = 0; n < 3000; n++) {
          (tail = link(tail, make(++count))), (head = after(head));
          sum += valueOf(head).id + valueOf(head).name.charCodeAt(0);
        }
        turns < 200 ? setImmediate(turn) : console.log(sum, readFileSync("/proc/self/status", "utf8"));
      }
      setImmediate(turn);`,
  });
  const exe = `${directory}/main`;
  await run([bunExe(), join(import.meta.dir, "../cli.ts"), exe + ".mjs", "-o", exe, MODES[mode]]);
  expect((await run([exe])).megabytes).toBeLessThan(150);
}

test.concurrent.skipIf(!hasTier || isASAN)(
  "a dropped WeakMap of the build is not cleared amid a search for unused symbols",
  async () => {
    using directory = tempDir("bun-static-reviews", {
      "main.mjs": `const boxes = Array.from({ length: 40 }, () => ({ map: new WeakMap() })), other = new WeakMap(), kept = [];
        let turns = 0, sum = 0;
        setImmediate(function turn() {
          const box = boxes[turns];
          for (let id = 0; id < 20000; id++) {
            const key = Symbol(), map = id < 20 ? box.map : other;
            sum += map.set(key, { id }).get(key).id;
            kept.push("n" + id);
            if (id === 20) box.map = new WeakMap();
          }
          ++turns < boxes.length ? setImmediate(turn) : console.log(sum, kept.at(-1));
        });`,
    });
    const exe = `${directory}/main`;
    await run([bunExe(), join(import.meta.dir, "../cli.ts"), exe + ".mjs", "-o", exe, MODES.open]);
    expect((await run([exe])).stdout).toBe("7999600000 n19999\n");
  },
  300_000,
);

describe.concurrent.skipIf(!hasTier || isASAN)("a queue is not kept by", () => {
  // See static_tier/weak.h.
  describe.each(["closed", "open"] as const)("a WeakMap: %s", mode => {
    test.each([
      [1, "key = null"],
      [1, "map = new WeakMap()"],
      [12, "map = new WeakMap()"],
    ])(
      "with %d entries, after %s",
      (entries, drop) =>
        expectNoLeak(
          mode,
          PLAIN_NODES + "let map = new WeakMap(), key = null;",
          `if (turns === 2) for (let id = 0; id < ${entries}; id++) map.set((key = { id }), head);
          if (map.has(key)) sum += valueOf(map.get(key)).id;
          if (turns === 6) ${drop};`,
        ),
      300_000,
    );
  });

  test.each(["open", "parts"] as const)(
    "a dead prototype that a site has seen, %s",
    mode =>
      expectNoLeak(
        mode,
        PLAIN_NODES + "let heir = null;",
        `if (turns === 2) heir = Object.create({ node: head });
        if (heir) sum += valueOf(heir.node).id;
        if (turns === 6) heir = null;`,
      ),
    300_000,
  );
});

test.concurrent.skipIf(!hasTier || isASAN).each([
  ["parts", [MODES.parts]],
  ["sealed", [MODES.parts, "--sealed"]],
])(
  "stretches that run rarely do not keep the classes of earlier jobs in a turn, %s",
  async (_, flags) => {
    const uses = Array.from({ length: 8 }, (_, n) => `if (id === ${n}) sum += new Model(rows[0]).rank;`);
    using directory = tempDir("bun-static-reviews", {
      "main.mjs": `const sizes = [];
        function job(id) {
          const rows = [], text = ("n" + id).padEnd(32 << 20, "x").toUpperCase();
          for (let n = 0; n < 2000; n++) rows.push({ id: id + n });
          class Model {
            constructor(row) { this.row = row; }
            get rank() { return this.row.id % text.length; }
          }
          let sum = 0;
          for (const row of rows) sum += new Model(row).rank;
          ${uses.join("")}
          return sum;
        }
        setImmediate(() => {
          for (let id = 0; id < 12; id++) if (job(id)) (Bun.gc(true), sizes.push(process.memoryUsage().heapUsed));
          console.log(Math.max(...sizes) / sizes[0]);
        });`,
    });
    const exe = `${directory}/main`;
    await run([bunExe(), join(import.meta.dir, "../cli.ts"), exe + ".mjs", "-o", exe, ...flags]);
    // The first class has a struct, and the sites have the last.
    expect(Number((await run([exe])).stdout)).toBeLessThan(2.5);
  },
  300_000,
);
