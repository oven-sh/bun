// Each of these programs sends millions of nodes through a short linked queue. Some word that is no reference has the address of an early one.
// If that passed for a root in every collection, it would keep all later nodes.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const WITHOUT = { closed: "parts", open: "closed,parts", parts: "inference", sealed: "inference" };
type Mode = keyof typeof WITHOUT;

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout.trim().split("\n");
}
const build = (cwd: string, mode: Mode, ...flags: string[]) =>
  run(
    cwd,
    bunExe(),
    join(import.meta.dir, "../cli.ts"),
    "main.mjs",
    "-o",
    "main",
    "--without",
    WITHOUT[mode],
    ...(mode === "sealed" ? ["--sealed"] : []),
    ...flags,
  );

/** In each case, "@" becomes its number, so that it has classes of its own. It declares "main@". */
async function expectNoLeak(mode: Mode, cases: string[]) {
  using cwd = tempDir("bun-static-queues", {
    "main.mjs": `import { readFileSync } from "node:fs";
      const one = process.argv.length - 2, few = [1, 2, 3, one], kept = [];
      ${cases.map((text, n) => `${text}\nif (process.argv[2] === "@") console.log(main@() > 0);`.replaceAll("@", `${n}`)).join("\n")}
      console.log(parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10);`,
  });
  await build(`${cwd}`, mode);
  const leaks = async (n: number) => {
    const [result, peak] = (await run(`${cwd}`, "./main", `${n}`)).slice(-2);
    return (expect(result).toBe("true"), +peak > 80);
  };
  const leaking: number[] = [];
  // Some other word may keep a node in any one run.
  for (const n of cases.keys()) if ((await leaks(n)) && (await leaks(n))) leaking.push(n);
  expect(leaking).toEqual([]);
}

const list = (count: number, text: (n: number) => string) => Array.from({ length: count }, (_, n) => text(n));
const literal = (fields: number) => `{ id, ${list(fields, n => `f${n}: id & 1023, `).join("")}next@: null }`;
const loop = (node: string, work = "") => `
  for (let id = 0, size = 0; id < 10_000_000; id++) {
    tail = tail.next@ = ${node};
    ${work}
    if (++size > 1000) ((sum += head.id & 1), (head = head.next@), size--);
  }`;
const main = (node: string, body: string) => `function main@() {
  let sum = 0, id = 0, head = ${node}, tail = head;
  ${body}
  return sum;
}`;
/** A function that fills some of the stack with the head, and a call of it. */
function walk(width: number) {
  const names = list(width, n => `a${n}`);
  const declaration = `function walk@(n, ${names}) {
    if (n <= 0) return 0;
    const result = walk@(n - 1, ${[...names.slice(1), "a0"]}) + walk@(n - 99, ${names});
    return (a0.id = result & 1), result + ${names.map(name => `${name}.id`).join(" + ")};
  }`;
  return [declaration, `sum += walk@(20 * one, ${names.map(() => "head")});`];
}

describe.concurrent.skipIf(!hasTier || isASAN)("no node is kept", () => {
  test.each(["closed", "open"] as const)(
    "by what a call before the loop has left in the frame of the allocator, %s",
    mode =>
      expectNoLeak(
        mode,
        [
          `console.log("start", head.id);`,
          `sum += parseFloat((one / 3).toFixed(2));`,
          `sum += process.argv[2].split("").map(c => c.toUpperCase()).join().length;`,
        ].map(call => main(literal(0), call + loop(literal(0)))),
      ),
    600_000,
  );

  test.each([
    ["a wide", "parts", 4],
    ["an owned", "sealed", 0],
  ] as const)(
    "by the frame in which %s object is allocated",
    (_, mode, fields) =>
      expectNoLeak(
        mode,
        [
          "sum += Object.keys(head).length;",
          `console.log("start", head.id);`,
          `sum += process.argv[2].split("").map(c => c.toUpperCase()).join().length;`,
        ].map(
          call => `function make@(id) { return ${literal(fields)}; }
          function count@(node) { return new Set([node]).size; }
          function main@() {
            let sum = 0, size = 1, head = null, tail = null;
            head = tail = make@(0);
            ${call} ${mode === "sealed" ? "sum += count@(head);" : ""}
            for (let id = 0; id < 10_000_000; id++) {
              const node = ${literal(fields)};
              if (tail) tail.next@ = node; else head = node;
              tail = node;
              if (++size > 1000) { sum += head.id & 1; head = head.next@; if (!head) tail = null; size--; }
            }
            return sum;
          }`,
        ),
      ),
    600_000,
  );

  test.each([
    ["an empty array", "const list = [];"],
    ["an emptied array", "const list = [one, 2]; while (list.length) list.shift();"],
    ["an empty list of keys", "const list = Object.keys(Object.fromEntries(few.slice(4)));"],
  ])(
    "by %s that lies in front of it",
    async (_, array) => {
      await expectNoLeak(
        "open",
        [1, 3, 5].map(
          fields => `function empty@() { ${array} return kept.push(list), list; }
            function main@() {
              let list, sum = 0, id = 0;
              for (let n = 0; n < one; n++) list = empty@();
              let head = ${literal(fields)}, tail = head;
              ${loop(literal(fields), `if (id === -one) list.push(id); ${list(fields, n => `sum += head.f${n};`).join("")}`)}
              return sum + list.length;
            }`,
        ),
      );
    },
    600_000,
  );

  test("by the end of a longer list of arguments", async () => {
    const [declaration, call] = walk(7);
    const drain = `function drain@(a, b, c, d, sum) { if (a < 0) drain@(b, c, d, a, 0); ${loop(literal(0))} return sum; }`;
    await expectNoLeak("parts", [
      declaration + main(literal(4), call + loop(literal(4))),
      `let head, tail; ${declaration} ${drain}
      function main@() { let sum = 0, id = 0; head = tail = ${literal(0)}; ${call} return 1 + drain@(one, one, one, one, sum); }`,
    ]);
  }, 600_000);

  test.each(["closed", "open", "sealed"] as const)(
    "by an object that a frame has been done with, %s",
    mode => {
      const helpers = `function weigh@(o) { return o.depth > 9 ? weigh@(o) + 1 : (o.depth++, o.from.id); }
      function total@(...all) { let sum = 0; for (const node of all) sum += node.id; return sum; }
      class Queue@ {
        constructor(node) { this.head = this.tail = node; this.size = 0; }
        push(node) { this.tail.next@ = node; this.tail = node; return ++this.size; }
        shift() { const node = this.head; this.head = node.next@; this.size--; return node; }
      }`;
      const options = "sum += weigh@({ from: head, depth: one });";
      const shortRun = `for (let n = 0; n < one; n++) tail = tail.next@ = ${literal(0)}; head = tail;`;
      const uses = [
        options,
        "const [first, count] = [head, one]; sum += first.id + count;",
        `let count; [head, count] = [${literal(0)}, one]; tail = head; sum += count;`,
        "sum += total@(head, head);",
        "for (const node of [head, head]) sum += node.id;",
        // Without a profile, a sealed function still owns what it makes in a loop.
        ...(mode === "sealed" ? [] : ["for (const depth of few) sum += weigh@({ from: head, depth });"]),
        ...(mode === "sealed"
          ? []
          : [
              `for (let k = 0; k < 99_999; k++) { const all = [head]; if (k & 1) all.push(head); sum += all[k & 1].id; ${shortRun} }`,
            ]),
        "sum += (node => weigh@({ from: node, depth: one }))(head);",
        "for (const todo = [head]; todo.length; sum++) { const { next@ } = todo.shift(); if (next@) todo.push(next@); }",
      ];
      const bodies = [
        ...uses.map(use => use + loop(literal(0))),
        `${options} new Set([one]).forEach(() => { ${loop(literal(0))} });`,
        `${options} const queue = new Queue@(head);
      for (; id < 10_000_000; id++) if (queue.push(${literal(0)}) > 1000) sum += queue.shift().id & 1;`,
      ];
      return expectNoLeak(
        mode,
        bodies.map(body => helpers + main(literal(0), body)),
      );
    },
    600_000,
  );

  test("by such an object if the nodes are caught errors", () => {
    const helpers = `function fail@(id) { throw ${literal(0)}; }
      function attempt@(id) { try { fail@(id); } catch (error) { return error; } }`;
    const use = "for (const node of [head, head]) sum += node.id;";
    const loops = [
      loop("attempt@(id)"),
      "let last = head;" + loop("last", "try { fail@(id); } catch (error) { last = error; }"),
    ];
    return expectNoLeak(
      "closed",
      loops.map(body => helpers + main("attempt@(id)", use + body)),
    );
  }, 600_000);

  test.each([
    ["is gone at its end", "const o = pair@(queue, id); sum += o.from.id + o.size.depth; add@(queue, node@(id));"],
    ["outlasts it", "const o = flat@(queue, id); add@(queue, { id, next@: null }); sum += weigh@(o);"],
  ])(
    "by an object of the frame that a stretch makes no more, and that %s",
    (_, use) => {
      // The stretch fails once, so the usual code runs for a while.
      const helpers = `class Size@ { constructor(id) { if (id === 5000) kept.push(id); this.depth = id & 1; } }
      function pair@(queue, id) { return { from: queue.head, size: new Size@(id) }; }
      function flat@(queue, id) { return { from: queue.head, depth: new Size@(id).depth }; }
      function node@(id) { return { id: new Size@(id).depth, next@: null }; }
      function weigh@(o) { return o.depth > 9 ? weigh@(o) + 1 : (o.depth++, o.from.id); }
      function add@(queue, node) { (queue.tail = queue.tail.next@ = node), (queue.head = queue.head.next@); }
      function queue@() { const queue = { head: node@(one), tail: null }; return (queue.tail = queue.head), kept.push(queue), queue; }
      const first@ = queue@();`;
      const rounds = (body: string) => `function main@() {
        let sum = 0;
        for (let id = 0, queue = first@; id < 10_000_000; id++) { ${body} }
        return sum;
      }`;
      const step = `function step@(queue, id) { let sum = id < 0 ? step@(queue, 0) + step@(queue, 1) : 0; ${use} return sum; }`;
      return expectNoLeak("sealed", [helpers + rounds(use), helpers + step + rounds("sum += step@(queue, id);")]);
    },
    600_000,
  );

  test("by an object of the frame that a second copy of the loop has made", () => {
    // One round has a string, against the hunch.
    const source = `function weigh@(o) { return o.depth > 9 ? weigh@(o) + 1 : (o.depth++, o.from.id); }
      function add@(queue, node) { (queue.tail = queue.tail.next@ = node), (queue.head = queue.head.next@); }
      const factors@ = [one, "1"], queue@ = { head: null, tail: null };
      function main@() {
        let sum = 0;
        queue@.head = queue@.tail = { id: one, next@: null };
        for (let id = 0; id < 10_000_000; id++) {
          const x = factors@[id === 5000 ? 1 : 0];
          sum += x * x * 3 + x * 5 - x / 7;
          const o = { from: queue@.head, depth: 1 };
          add@(queue@, { id, next@: null });
          sum += weigh@(o);
          sum += ((x * sum) % 3) - x * 2;
        }
        return sum;
      }`;
    return expectNoLeak("sealed", [source]);
  }, 600_000);
});

test.concurrent.skipIf(!hasTier).each(["closed", "open"] as const)(
  "an object in a frame keeps its nodes for as long as any way needs it, %s",
  async mode => {
    const [make, use] = [
      "const o = { from: head, depth: n }, pair = [head, tail];",
      "sum += weigh(o) + pair[n & 1].id;",
    ];
    const bodies = [
      `${make} turn(n); ${use}`,
      `${make} if (n & 1) { turn(n); ${use} } turn(n);`,
      `for (let k = 0; k < n; k++) { turn(k); ${make} turn(n); if (k & 1) continue; ${use} }`,
      `${make} try { turn(n); if (n & 2) throw head; } catch { turn(n); ${use} } finally { turn(n); }`,
      `${make} sum += both(tail, head) + both(head, tail); ${use}`,
      `sum += weigh(new Cursor(n)) + weigh(new Cursor(n));`,
    ];
    using cwd = tempDir("bun-static-queues", {
      "main.mjs": `let count = process.argv.length, head = { id: count, next: null }, tail = head;
        function turn(n) { while (n--) (tail = tail.next = { id: count++, next: null }), (head = head.next); }
        function weigh(o) { return o.depth > 99 ? weigh(o) + 1 : (o.depth++, o.from.id); }
        function both(...nodes) { return turn(2), nodes[count & 1].id; }
        class Cursor { constructor(n) { this.from = head; turn(n); this.depth = n; } }
        ${bodies.map((body, n) => `function f${n}(n) { let sum = 0; ${body} return sum; }`).join("\n")}
        for (let n = 0; n < 6; n++) console.log(${bodies.map((_, n) => `f${n}(n)`)});`,
    });
    await build(`${cwd}`, mode);
    expect(await run(`${cwd}`, "./main")).toEqual(await run(`${cwd}`, bunExe(), "main.mjs"));
  },
  600_000,
);

test.concurrent.skipIf(!hasTier || isASAN).each(["closed", "open"] as const)(
  "a short run in a busy loop does not pay for the objects of other cases, %s",
  async mode => {
    const dispatcher = (name: string, work: string) => `function ${name}(op) {
      let sum = 0;
      for (let round = 0; round < 3_000_000; round++)
        switch (op) {
          ${list(60, n => `case ${n}: { ${work} sum += ${n}; break; }`).join("\n")}
          default: turn(round & 1);
        }
      return sum;
    }`;
    using cwd = tempDir("bun-static-queues", {
      "main.mjs": `let count = process.argv.length, head = { id: count, next: null }, tail = head;
        function turn(n) { while (n--) (tail = tail.next = { id: count++ & 1023, next: null }), (head = head.next); }
        ${dispatcher("plain", "sum += head.id;")}
        ${dispatcher("littered", "const all = [head]; if (round & 64) all.push(tail); sum += all[all.length - 1].id;")}
        let least = Infinity, leastLittered = Infinity, other = -count & 255;
        for (let n = 0; n < 15; n++) {
          const start = performance.now(), middle = plain(other) + performance.now();
          least = Math.min(least, middle - start);
          leastLittered = Math.min(leastLittered, littered(other) + performance.now() - middle);
        }
        console.log(leastLittered / least);`,
    });
    await build(`${cwd}`, mode);
    expect(+(await run(`${cwd}`, "./main"))[0]).toBeLessThan(5);
  },
  600_000,
);
