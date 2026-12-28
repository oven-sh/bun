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
type Program = { start?: string; step: string; count: number; end?: string; rules?: string; size?: string[] };
const [PEAK, TOUCHED] = [
  ["status", "VmHWM"],
  ["smaps_rollup", "Referenced"],
];
/** The peak grows by less than that many megabytes, and "sum" and the end are as in Bun. */
function lasts(title: string, modes: string, most: number, program: Program) {
  const { start = "", step, count, end = "", rules = "", size = PEAK } = program;
  const awaits = step.includes("await");
  const text = `import { readFileSync } from "node:fs";
    const peak = () => parseInt(readFileSync("/proc/self/${size[0]}", "utf8").split("${size[1]}:")[1]) >> 10;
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
  const large = "const live = []; for (let n = 0; n < 5e5 * process.argv.length; n++) live.push({ n, list: [n] });";
  lasts("beside a large heap", "closed", 300, {
    start: large,
    step: "const [owner, text] = [new HTMLRewriter(), 'a'.repeat(1000) + n]; owner.read = () => owner.n + text;",
    count: 1e6,
    end: "live.at(-1).list[0]",
  });
  lasts("or handles that die old, beside a large heap", "closed", 400, {
    start: `${large} const latest = [];`,
    step: "(latest[n % 5000] = new HTMLRewriter()).text = 'a'.repeat(2000) + n;",
    count: 6e5,
    end: "live.at(-1).list[0], latest[0].text.slice(-9)",
  });
  lasts("after the heap has been large for a while", "open", 55, {
    // Up to 64 MB of free pages may stay resident, so only those count that are used again.
    size: TOUCHED,
    start: `import { writeFileSync } from "node:fs";
      const large = [];`,
    step: `const [owner, list] = [new HTMLRewriter(), new Array(1300).fill(n + 0.5)];
      owner.read = () => owner.n + list[0];
      if (n === 2e4) for (let k = 0; k < 800; k++) large.push(new Array(1e4).fill(k + 0.5));
      if (n === 4e4) sum += large.splice(0).length;
      if (n === 22e4) writeFileSync("/proc/self/clear_refs", "1");
      if (n % 500 === 0) await new Promise(resolve => void setTimeout(resolve, 4));`,
    count: 25e4,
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
  lasts("that are weak keys, and that the engine has seen", ALL, 60, {
    start: "const [weak, box, values, ours] = [new WeakMap(), new HTMLRewriter(), new HTMLRewriter(), []];",
    step: `const key = (box.a = Symbol());
      sum += weak.set(key, n).get(key);
      if (n % 1000 === 0) values[n] = key;
      if (n % 1000 === 1) ours.push(key);`,
    count: 8e5,
    end: "ours.every((key, n) => weak.get(values[1000 * n]) + 1 === weak.get(((box.a = key), box.a)))",
  });
  lasts("that the engine only has as keys", DYNAMIC, 60, {
    start: `const [weak, ours] = [new WeakMap(), []];
      const theirs = new Function(process.argv[9] ?? \`/* bun:jsc */ const o = {}, weak = new WeakMap();
        return (key, n) => !key ? Reflect.ownKeys(o) : n % 1000 === 0 ? (o[key] = n) : n % 1000 === 1 ? weak.getOrInsert(key, n) : 0\`)();`,
    step: `const key = Symbol();
      sum += theirs(key, weak.set(key, n).get(key));
      if (n % 1000 < 2) ours.push(key);`,
    count: 8e5,
    end: "theirs().map(key => weak.get(key)).join(), ours.map(key => theirs(key, 1)).join()",
  });
  lasts("that are the targets and tokens of a FinalizationRegistry", DYNAMIC, 300, {
    start: "const [registry, kept] = [new FinalizationRegistry(() => {}), []];",
    step: `const token = Symbol();
      registry.register(token, [n], token);
      if (n % 1000 === 0) kept.push(token);`,
    count: 2e6,
    end: "kept.every(token => registry.unregister(token))",
  });
  lasts("for which there is no room behind the image", ALL, 700, {
    start: `const many = Array.from({ length: 3e6 * process.argv.length }, () => Symbol());
      const [weak, box, theirs, ours] = [new WeakMap(), new HTMLRewriter(), new HTMLRewriter(), []];`,
    step: `const [key, registered] = [Symbol("s" + n), Symbol.for("r" + n)];
      for (let k = 0; k < 20; k++) many[k] = Symbol();
      sum += weak.set(key, new Array(300).fill(n + 0.5)).get(key)[0] + +(registered === Symbol.for("r" + n));
      if (n % 10 === 0) sum += +((box.a = key) === box.a);
      if (n % 1000 === 0) ((theirs[n] = key), (theirs[n + 1] = Symbol("t" + n)), ours.push(registered));`,
    count: 1e6,
    end: `typeof many.at(-1), ours.every((s, n) => s === Symbol.for("r" + 1000 * n)),
      ours.map((_, n) => weak.get(theirs[1000 * n])[0] + theirs[1000 * n + 1].description).join()`,
  });
  lasts("in a long chain of weak entries", ALL, 40, {
    start: `const [weak, first] = [new WeakMap(), Symbol(process.argv[2])];
      let last = first;
      const lengthFrom = key => (weak.has(key) ? 1 + lengthFrom(weak.get(key)) : 0);`,
    step: `n % 20000 ? weak.set(Symbol(), first) : weak.set(last, (last = Symbol()));`,
    count: 2e6,
    end: "lengthFrom(first)",
  });
  lasts("that are in their own values, beside such a chain", ALL, 40, {
    start: `const [weak, first] = [new WeakMap(), Symbol(process.argv[2])];
      let last = first;
      const lengthFrom = key => (weak.has(key) ? 1 + lengthFrom(weak.get(key).key) : 0);`,
    step: `const key = Symbol();
      weak.set(n < 50 ? last : key, { key });
      if (n < 50) last = key;`,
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
  lasts("still calls an inherited setter", DYNAMIC, 30, {
    start: "const list = [];",
    step: `if (n === 2e6) for (const at of [n + 5, n + 6]) Object.defineProperty(Array.prototype, at, { get: () => 7, set: x => (sum += x) });
      n % 2 ? (list[n] = n) : list.push(n);
      sum += list[n] ?? 0;
      delete list[n - 9];`,
    count: 2e6 + 9,
    end: "Object.keys(list).join()",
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
  lasts("of diagnostics channels", "closed open", 20, {
    start: `import { channel } from "node:diagnostics_channel";
      const kept = [];`,
    step: `const made = channel("c" + n);
      sum += +(channel("c" + (n >> 1)).name === "c" + (n >> 1)) + +(made === channel("c" + n));
      if (n % 1000 === 0) kept.push(made);`,
    count: 1e6,
    end: `kept.every((made, n) => made === channel("c" + 1000 * n))`,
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
  lasts("the first node of a queue, among numbers that look like its address", "closed open", 60, {
    start: `let head = { n: 0, next: null }, tail = head;
      const rows = [];`,
    step: `if (!n) for (let at = 0x30000000; at < 0x30040000; at += 4) rows.push({ at, large: 2 ** 52 + at, mixed: [at, "" + n] });
      tail = tail.next = { n, next: null };
      sum += (head = head.next).n;`,
    count: 1e7,
    end: "JSON.stringify(rows).length",
  });
  lasts("long texts that the engine has seen", "closed open", 70, {
    // Otherwise the peak depends on how soon the engine's collector gets a processor.
    step: `Bun.gc(true);
      sum += Bun.stringWidth(String(n % 10).repeat(16e6 + n), { countAnsiEscapeCodes: true });`,
    count: 30,
  });
});

describe.concurrent.skipIf(!hasTier)("the targets of weak references in a queue are kept by", () => {
  const first = "let tail = { o: null, next: null }; const unused = (function f() { return () => (f = 1); })();";
  for (const [title, start] of Object.entries({
    "a field that nothing reads": `${first} const log = { head: tail, count: 0 };`,
    "a variable that only the build reads": `${first} const head = tail, log = { count: 0, isEmpty: () => !head.next }; log.isEmpty();`,
    "an object that the image lacks": `${first} const log = { marks: new Map([["start", [tail]]]), count: 0 };`,
  }))
    lasts(title, "open", 200, {
      start: `${start} const refs = [];`,
      step: `tail = tail.next = { o: { n }, next: null };
        if (log.count++ % 1000 === 0) refs.push(new WeakRef(tail.o));`,
      count: 2e6,
      end: "(Bun.gc(true), refs.filter(ref => ref.deref()).length), tail.next, log.count",
    });
});
