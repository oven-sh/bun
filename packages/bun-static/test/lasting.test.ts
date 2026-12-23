// A program that repeats a step for weeks needs no more memory for that, and loses nothing that it still has.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cwd: string, ...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}
const FLAGS = { closed: "--without=parts", open: "--without=closed,parts", parts: "--without=inference" };
type Program = { start?: string; step: string; count: number; end?: string; rules?: string };
/** The peak grows by less than that many megabytes, and "sum" and the end are as in Bun. */
function lasts(title: string, modes: string, most: number, { start = "", step, count, end = "", rules = "" }: Program) {
  const awaits = step.includes("await");
  const text = `import { readFileSync } from "node:fs";
    const peak = () => parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10;
    let sum = 0;
    ${start}
    ${awaits ? "async" : ""} function step(n) { ${step} }
    let before = peak();
    for (let n = 0, count = +process.argv[2]; n < count; n++) {
      ${awaits ? "await" : ""} step(n);
      if (n % 1000 === 0) await new Promise(resolve => void setImmediate(resolve));
      if (!n) before = peak();
    }
    console.log(peak() - before);
    console.log(sum, ${end});
    process.exit(0);`;
  test.each(modes.split(" "))(
    `${title}, %s`,
    async mode => {
      using cwd = tempDir("bun-static-lasting", { "main.mjs": text, rules });
      const flags = [FLAGS[mode], ...(rules ? ["--signatures", "rules"] : [])];
      const note = await run(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", ...flags);
      if (mode === "closed") expect(note).not.toContain("are dynamic");
      const [growth, ...rest] = (await run(cwd, "./main", `${count}`)).split("\n");
      expect(rest).toEqual((await run(cwd, bunExe(), "main.mjs", `${count}`)).split("\n").slice(1));
      if (!isASAN) expect(+growth).toBeLessThan(most);
    },
    600_000,
  );
}
const [ALL, DYNAMIC] = ["closed open parts", "open parts"];

describe.concurrent.skipIf(!hasTier)("cycles through both heaps", () => {
  lasts("of a request and its listeners", "closed", 40, {
    start: `import http from "node:http";
      const server = http.createServer((request, response) => {
        request.on("end", () => void response.end(request.url)).resume();
      });
      await new Promise(resolve => void server.listen(0, "127.0.0.1", resolve));`,
    step: `sum += (await (await fetch("http://127.0.0.1:" + server.address().port + "/" + n)).text()).length;`,
    count: 4e4,
  });
  lasts("of which the engine still has some", "closed", 60, {
    start: `const kept = new HTMLRewriter(), weak = new WeakMap();
      function* pass(list) { for (const o of list) yield o.n; }`,
    step: `const made = (o = new HTMLRewriter()) => ((o.n = n), o), owner = made();
      const [list, map, byName, key, steps] = [[{ o: made() }], new Map([[n, made()]]), {}, made(), pass([made()])];
      byName["k" + n] = made();
      weak.set(key, made());
      owner.read = () => owner.n + list[0].o.n + map.get(n).n + byName["k" + n].n + weak.get(key).n + steps.next().value;
      if (n % 97 === 0) (owner.next = kept.next), (kept.next = owner);
      if (n % 30000 === 29999) for (; kept.next; kept.next = kept.next.next) sum += kept.next.read();`,
    count: 1e5,
  });
  lasts("that are heavy, among objects in none", ALL, 300, {
    start: `const text = "a".repeat(5e5);`,
    step: `new HTMLRewriter().read = () => n;
      const owner = new HTMLRewriter();
      (owner.text = text + n), (owner.read = () => owner.text);`,
    count: 4000,
  });
});

describe.concurrent.skipIf(!hasTier)("new symbols", () => {
  lasts("that the engine sees", ALL, 60, {
    start: `const [ours, theirs, box, weak] = [[], new HTMLRewriter(), new HTMLRewriter(), new WeakMap()];`,
    step: `const symbol = (box.a = Symbol("s" + n));
      sum += +(box.a === symbol);
      if (n % 1000 < 3) theirs[n] = symbol;
      if (n % 1000 === 0) ours.push(symbol);
      if (n % 1000 === 1) weak.set(symbol, n);`,
    count: 6e5,
    end: `ours.every((s, n) => s === theirs[1000 * n] && weak.get(theirs[1000 * n + 1]) === 1000 * n + 1),
      theirs[2].description, theirs[2] === theirs[2], theirs[2] === theirs[1002]`,
  });
  lasts("that are registered", ALL, 60, {
    start: "const [ours, theirs] = [[], new HTMLRewriter()];",
    step: `const symbol = Symbol.for("s" + n);
      sum += +(Symbol.keyFor(Symbol.for("s" + (n >> 1))) === "s" + (n >> 1));
      if (n % 1000 === 0) ours.push(symbol);
      if (n % 1000 === 1) theirs[n] = symbol;`,
    count: 1e6,
    end: `ours.every((s, n) => s === Symbol.for("s" + 1000 * n) && theirs[1000 * n + 1] === Symbol.for("s" + (1000 * n + 1)))`,
  });
  lasts("that are weak keys", ALL, 40, {
    start: `const [weak, seen, kept] = [new WeakMap(), new WeakSet(), []];`,
    step: `const [key, next] = [Symbol(), Symbol()];
      sum += +weak.has(key) + +seen.has(next);
      (weak.set(key, { n, key, next }), weak.set(next, { n: -n, key, next }), seen.add(next));
      if (n % 10000 === 0) kept.push(key);`,
    count: 1e6,
    end: `kept.map(key => weak.get(weak.get(key).next).n + "" + seen.has(weak.get(key).next)).join()`,
  });
  lasts("in a long chain of weak entries", ALL, 40, {
    start: `const [weak, first] = [new WeakMap(), Symbol(process.argv[2])];
      let last = first;
      const lengthFrom = key => (weak.has(key) ? 1 + lengthFrom(weak.get(key)) : 0);`,
    step: `n % 20000 ? weak.set(Symbol(), first) : weak.set(last, (last = Symbol()));`,
    count: 2e6,
    end: "lengthFrom(first)",
  });
  lasts("that are the weak keys of large values", ALL, 60, {
    start: "const weak = new WeakMap();",
    step: "const key = Symbol(); sum += weak.set(key, new Array(20000).fill(n + 0.5)).get(key)[5];",
    count: 3000,
  });
});

describe.concurrent.skipIf(!hasTier)("an array whose elements are deleted", () => {
  for (const value of ["{ n }", "-n | 0", "n + 0.5", "n % 3 ? n | 0 : null", 'n % 3 ? n : "a"'])
    lasts(`under ever new ids: ${value}`, value === "{ n }" ? ALL : "closed", 30, {
      start: "const list = [];",
      step: `n % 2 ? (list[n] = ${value}) : list.push(${value});
        if (n > 9 && (n - 9) % 100003 && (n < 1030 || n > 1036)) (sum += +(list[n - 9] !== undefined)), delete list[n - 9];`,
      count: 1.2e7,
      end: `list.length, 1024 in list, 500 in list, 2000 in list, Object.keys(list).join(),
        JSON.stringify([list[1025], list[300009], list.pop(), list.at(-2), list.filter(() => true)]), (list.length = 2e5), Object.keys(list).join()`,
    });
});

describe.concurrent.skipIf(!hasTier)("ever new names", () => {
  const inEngine = (text: string) => `new Function(process.argv[9] ?? "/* bun:jsc */ return ${text}")()`;
  for (const holder of ["globalThis", "process.env", "process"])
    lasts(`in ${holder}`, DYNAMIC, holder === "process" ? 110 : 30, {
      step: `${holder}["n" + n] = "v" + n;
        if (n % 1e5 !== 1) delete ${holder}["n" + (n - 1)];`,
      count: 4e5,
      end: inEngine(`Object.entries(${holder}).filter(([key]) => /^n[0-9]/.test(key)).join()`),
    });
});

describe.concurrent.skipIf(!hasTier)("nothing is kept by", () => {
  lasts("a signal that would remove listeners", DYNAMIC, 30, {
    start: `const [controller, kept] = [new AbortController(), []];
      const fire = () => (kept.forEach(target => target.dispatchEvent(new Event("a"))), sum);`,
    step: `const target = new EventTarget();
      target.addEventListener("a", () => (sum += kept.indexOf(target)), { signal: controller.signal });
      if (n % 1000 === 0) kept.push(target);`,
    count: 4e5,
    end: "fire(), controller.abort(), fire()",
  });
  lasts("a promise of the engine that has settled", "closed", 100, {
    step: `const reader = Bun.file(process.execPath).stream().getReader();
      sum += +((await reader.read()).value.length > 0);
      await reader.cancel();`,
    count: 2e4,
  });
  lasts("millions of timeouts that are far off", "parts", 170, {
    start: `async function expire() {
      using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Promise(() => {}) });
      const signal = AbortSignal.any([new AbortController().signal, AbortSignal.timeout(20)]);
      return await fetch(server.url, { signal }).catch(error => error.name);
    }`,
    step: "sum += +AbortSignal.timeout(864e5).aborted;",
    count: 2.5e7,
    end: "await expire()",
  });
  lasts("a WeakMap of moved code", "open", 60, {
    rules: "aot remember",
    start: `let weak;
      const kept = [];
      function remember(key, n) { return (weak ??= new WeakMap()).get(key) ?? weak.set(key, n).get(key); }`,
    step: `const key = [{ n }, [n], () => n, new Map()][n % 4];
      sum += remember(key, n);
      if (n % 1001 === 0) kept.push(key);`,
    count: 5e5,
    end: "kept.map(key => remember(key, -1)).join()",
  });
  lasts("the first node of a queue, in a program with a WeakRef", "open", 30, {
    start: "let head = { n: 0, next: null }, tail = head;",
    step: `tail = tail.next = { n, next: null };
      sum += (head = head.next).n;
      if (n === 5) sum += new WeakRef({ n }).deref().n;`,
    count: 1e7,
  });
});
