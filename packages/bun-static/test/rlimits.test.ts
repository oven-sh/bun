// Programs under limits on addresses and on data. See "Under a limit" in DESIGN.md.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { inShort, spawnWatched } from "./shortage";
import { hasTier } from "./tier";

const PROGRAM = `
  function fill(megabytes) {
    const kept = [];
    for (let n = 0; n < megabytes * 4000; n++) {
      const item = { text: String(n).padEnd(160), numbers: [n, n / 2] };
      if (String(n).repeat(40).length) kept.push(item);
    }
    return kept.every((item, n) => +item.text === n && item.numbers[0] === n);
  }
  const depthOf = n => (n ? (depthOf(n - 1) % 1e9) + 1 : 0);
  function allocate(megabytes) {
    try {
      return new Uint8Array(megabytes << 20).fill(1).lastIndexOf(1) > 0;
    } catch (error) {
      return error.name;
    }
  }
  function attempt(name, megabytes) {
    try {
      const list = [], pieces = new Array(megabytes << 10).fill("x".repeat(1021));
      if (name === "concatenate") return pieces.join(" - ").indexOf("y");
      if (name === "stringify") return JSON.stringify(pieces).indexOf("y");
      if (name === "repeat") return "x".repeat(megabytes << 20).toUpperCase().indexOf("y");
      if (name === "pad") return "y".padStart(megabytes << 20).indexOf("z");
      if (name === "escape") return encodeURIComponent("a\u{1f600}".repeat(megabytes << 16)).length / (megabytes << 16);
      if (name === "from") return Array.from({ length: megabytes << 17 }, (_, n) => n + 0.5).indexOf(0);
      if (name === "sort") return new Array(megabytes << 17).fill(0.5).fill(0.25, 9, 99).sort((a, b) => a - b).indexOf(0.25, 90);
      if (name === "compare") return new Array(megabytes << 17).fill(0.5).fill(0.25, 9, 99).sort((a, b) => (a > b) - (a < b)).length;
      if (name === "map") for (const map = new Map(); ; ) map.set(map.size, 0.5);
      for (let n = 0; n < megabytes << 17; n++) name === "push" ? list.push(n + 0.5) : (list[n] = n + 0.5);
      return list.indexOf(0);
    } catch (error) {
      return error.name;
    }
  }
  function exhaust(size) {
    const kept = [];
    try {
      while (true) kept.push(new Uint8Array(size).fill(1));
    } catch (error) {
      return kept.length * size > 6e8 && (kept.fill(kept[0]), error.name);
    }
  }
  for (const step of process.argv.slice(2)) {
    const [name, size] = step.split("=");
    if (name === "fill") console.log(fill(+size));
    else if (name === "recurse") console.log(depthOf(+size));
    else if (name === "join") console.log(JSON.stringify(new Array(size << 10).fill("x".repeat(1021))).length >> 20);
    else if (name === "allocate") console.log(allocate(+size));
    else if (name === "exhaust") console.log(exhaust(+size));
    else if (size) console.log(attempt(name, +size));
    else console.log(typeof new HTMLRewriter());
  }`;
const AT_THE_END = `
  function main(name, state, size) {
    const list = new Array(size).fill(0.5), lists = [], ballast = [];
    const times = (count, start, step) => {
      for (let n = 0; n < count; n++) start = step(start, n);
      return start;
    };
    function step() {
      switch (name) {
        case "slice": return lists.push(list.slice(1));
        case "concat": return lists.push(list.concat(list));
        case "spread": return lists.push([1.5, ...list]);
        case "iterate": return lists.push([...list.values()]);
        case "rest": return lists.push((([, ...rest]) => rest)(list));
        case "map": return lists.push(list.map(x => x + 1));
        case "filter": return lists.push(list.filter(x => x > 0));
        case "flat": return lists.push([list, list].flat());
        case "from": return lists.push(Array.from(list.values(), x => x + 1));
        case "sort": return lists.push(list.toSorted((a, b) => (a > b) - (a < b)));
        case "new": return lists.push(times(size, new Array(size), (made, n) => ((made[n] = 0.5), made)));
      }
    }
    for (const megabytes of state === "empty" ? [] : [16, 2])
      try {
        while (true) ballast.push(new Uint8Array(megabytes << 20));
      } catch {}
    try {
      for (let n = 0; n < 60; n++) step();
      return ballast.length >= 0;
    } catch (error) {
      return error.name;
    }
  }
  console.log(main(process.argv[2], process.argv[3], process.argv.length * 7e5));`;
const WITH_ROPES = `
  function main(name, state, size) {
    const text = "x".repeat(size), rope = text + size + "y", ballast = [], kept = [];
    for (const megabytes of [16, 2])
      try {
        while (true) ballast.push(new Uint8Array(megabytes << 20));
      } catch {}
    if (state === "garbage") ballast.fill(null);
    function read(n) {
      switch (name) {
        case "find": return rope.indexOf("x" + size) === size - 1 && rope.lastIndexOf("xx") === size - 2;
        case "same": return rope === text + (size + "y") && rope !== text + (size + "z");
        case "code": return rope.charCodeAt(n) === 120;
        case "slice": return rope.slice(size - 999 + n).endsWith(size + "y");
        case "pattern": return /^x/.test(rope);
        case "split": return rope.split("y").length === 2;
        case "unread": return kept.push(text + n + text, rope + n) > 0;
      }
    }
    let isRight = true;
    for (let n = 0; n < 60; n++) isRight &&= read(n);
    return isRight && ballast.length > 0 && kept.every(s => s.length > text.length);
  }
  console.log(main(process.argv[2], process.argv[3], process.argv.length * 1e7));`;
const SERVER = `
  import { promisify } from "node:util";
  import { gunzip, gzip } from "node:zlib";
  const answer = async request => new Response(await promisify(gzip)(await request.text()));
  using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: answer });
  async function ask(_, n) {
    const response = await fetch(server.url, { method: "POST", body: "x".repeat(1e5 + n) });
    return (await promisify(gunzip)(await response.bytes())).length === 1e5 + n;
  }
  console.log((await Promise.all(Array.from({ length: 20 }, ask))).every(Boolean));`;
const MODES = {
  closed: "--without=parts",
  open: "--without=closed,parts",
  "in parts": "--without=inference",
  sealed: "--sealed",
};

async function run(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, cwd: String(cwd), stderr: "pipe", env: bunEnv });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const expectOutcome = (outcome: Awaited<ReturnType<typeof run>>) => expect(outcome, inShort(outcome));
async function build(source: string, flag: string) {
  const cwd = tempDir("bun-static-rlimits", { "main.js": source });
  const cli = join(import.meta.dir, "../cli.ts");
  expectOutcome(await run(cwd, bunExe(), cli, "main.js", "-o", "main", flag)).toMatchObject({ exitCode: 0 });
  return cwd;
}
/** Without --trimmable, an executable has all of Bun, which takes so many more megabytes of addresses. */
const surplusIn = (cwd: string) => (Bun.file(`${cwd}/main`).size > Bun.file(bunExe()).size ? 100 : 0);
const within = (cwd: string, limit: string, megabytes: number, steps = "") =>
  run(
    cwd,
    "sh",
    "-c",
    `ulimit ${limit} ${(megabytes + (limit === "-v" ? surplusIn(cwd) : 0)) << 10}; exec ./main ${steps}`,
  );
const prints = (...lines: unknown[]) => ({ stdout: lines.join("\n") + "\n", stderr: "", exitCode: 0 });

describe.skipIf(!hasTier || isASAN).each(Object.entries(MODES))("a program that is %s", (_, flag) => {
  let cwd: Awaited<ReturnType<typeof build>>;
  beforeAll(async () => void (cwd = await build(PROGRAM, flag)));
  afterAll(() => cwd[Symbol.dispose]());

  describe.concurrent.each(["-v", "-d"])("under ulimit %s", limit => {
    test("starts, and reaches the engine", async () => {
      for (const megabytes of [512, 1024, 2048, 4096, 6000, 9000])
        expectOutcome(await within(cwd, limit, megabytes, "fill=20 engine fill=20")).toEqual(
          prints(true, "object", true),
        );
    });
    test("can use most of it", async () => {
      expectOutcome(await within(cwd, limit, 1024, "fill=500")).toEqual(prints(true));
      expectOutcome(await within(cwd, limit, 1536, "engine fill=700")).toEqual(prints("object", true));
    });
    test("gets back what a long text has taken", async () => {
      expectOutcome(await within(cwd, limit, 1024, "join=200 fill=400")).toEqual(prints(200, true));
    });
    test("can use for anything what buffers have had", async () => {
      expectOutcome(await within(cwd, limit, 1024, "exhaust=2e6 fill=550")).toEqual(prints("RangeError", true));
      expectOutcome(await within(cwd, limit, 1024, "exhaust=2e6 engine fill=300")).toEqual(
        prints("RangeError", "object", true),
      );
      expectOutcome(await within(cwd, limit, 1024, "exhaust=2e6 join=200")).toEqual(prints("RangeError", 200));
    });
    test("can catch a text beyond it", async () => {
      const result = await within(cwd, limit, 500, "concatenate=500 stringify=500 concatenate=220");
      expectOutcome(result).toEqual(prints("RangeError", "RangeError", -1));
    });
    test("can catch the last of many shorter buffers", async () => {
      expectOutcome(await within(cwd, limit, 1024, "exhaust=2e5")).toEqual(prints("RangeError"));
    });
    test.each(["repeat=500", "repeat=260", "pad=500", "from=500", "compare=250"])("can catch %s", async step => {
      expectOutcome(await within(cwd, limit, 500, step)).toEqual(prints("RangeError"));
    });
    test("makes a text in the room for the result", async () => {
      expectOutcome(await within(cwd, limit, 500, "pad=260")).toEqual(prints(-1));
      expectOutcome(await within(cwd, limit, 500, "escape=190")).toEqual(prints(13));
    });
    test("has a list that cannot double", async () => {
      expectOutcome(await within(cwd, limit, 1024, "push=680")).toEqual(prints(-1));
    });
    test("can catch a list beyond it", async () => {
      for (const step of ["push=600", "store=600", ...(flag.includes("parts") ? [] : ["map=1"])])
        expectOutcome(await within(cwd, limit, 512, step)).toEqual(prints("RangeError"));
    });
    test("sorts numbers in place", async () => {
      expectOutcome(await within(cwd, limit, 500, "sort=250")).toEqual(prints(-1));
    });
    test("has all of its stack", async () => {
      expectOutcome(await within(cwd, limit, 512, "recurse=300000")).toEqual(prints(300000));
    });
    test("can catch an allocation beyond it", async () => {
      const result = await within(cwd, limit, 1024, "allocate=1500 allocate=500 allocate=500");
      expectOutcome(result).toEqual(prints("RangeError", true, true));
    });
  });
});

describe.skipIf(!hasTier || isASAN).each(Object.entries(MODES))("at the end of its heap, one that is %s", (_, flag) => {
  let cwd: Awaited<ReturnType<typeof build>>;
  beforeAll(async () => void (cwd = await build(AT_THE_END, flag)));
  afterAll(() => cwd[Symbol.dispose]());

  const growers = "slice concat spread iterate rest map filter flat from sort new".split(" ");
  test.concurrent.each(growers)("can catch %s", async name => {
    for (const state of ["empty", "full"])
      expectOutcome(await within(cwd, "-v", 800, `${name} ${state}`)).toEqual(prints("RangeError"));
  });
});

test.skipIf(!hasTier || isASAN)("an engine that does not start needs no room", async () => {
  using cwd = await build(`import "node:net";${PROGRAM}`, "--sealed");
  expectOutcome(await within(cwd, "-v", 240, "fill=5")).toEqual(prints(true));
});

test.skipIf(!hasTier)("a limit that is high enough for ASan is no obstacle", async () => {
  using cwd = await build(PROGRAM, "--without=parts");
  expectOutcome(await run(cwd, "sh", "-c", "ulimit -d 900000000000; exec ./main fill=5")).toEqual(prints(true));
});

// The heap of libc starts at a random address, which one time in fifteen is among the cards.
test.skipIf(!hasTier || isASAN)("nothing is in the way of what grows on touch", async () => {
  const { CARDS, STATE } = (await import("../src/runtime")).RUNTIME;
  using cwd = await build(`console.log(require("node:fs").readFileSync("/proc/self/maps", "latin1"));`, "--sealed");
  for (let n = 0; n < 200; n++) {
    const outcome = await within(cwd, "-v", 512);
    const closed = outcome.stdout.split("\n").filter(line => line.includes(" ---p "));
    const inTheWay = closed.filter(line => parseInt(line, 16) >= CARDS && parseInt(line, 16) < STATE);
    expect([inTheWay, outcome.exitCode], inShort({ ...outcome, stdout: inTheWay.join() })).toEqual([[], 0]);
  }
});

describe.skipIf(!hasTier || isASAN).each(Object.entries(MODES))("a rope in a full heap that is %s", (_, flag) => {
  let cwd: Awaited<ReturnType<typeof build>>;
  beforeAll(async () => void (cwd = await build(WITH_ROPES, flag)));
  afterAll(() => cwd[Symbol.dispose]());

  test.concurrent.each([
    ...["find", "same", "code", "slice", "pattern", "split"].map(name => name + " garbage"),
    ...["find", "same", "code", "slice", "unread"].map(name => name + " live"),
  ])("%s", async steps => expectOutcome(await within(cwd, "-v", 800, steps)).toEqual(prints(true)));
});

describe.skipIf(!hasTier || isASAN)("repetitions that are read one after another get the room of garbage", () => {
  let cwd: Awaited<ReturnType<typeof build>>;
  const source = `
    const [name, size] = process.argv.slice(2), make = n => (1e8 + n + "-").repeat(size / 10);
    const texts = Array.from({ length: 5e7 / size }, (_, n) => make(n)), others = texts.map((_, n) => make(n)), ballast = [];
    const reads = { find: s => s.lastIndexOf("#") < 0, same: (s, n) => s === others[n], less: s => s < "a", number: s => isNaN(s) };
    for (const megabytes of [16, 2])
      try {
        while (true) ballast.push(new Uint8Array(megabytes << 20));
      } catch {}
    ballast.fill(null);
    console.log(texts.every(reads[name]));`;
  beforeAll(async () => void (cwd = await build(source, "--without=inference")), 600_000);
  afterAll(() => cwd[Symbol.dispose]());

  test.concurrent.each(["find", "same", "less", "number"])("%s", async name => {
    for (const size of [3e3, 5e4, 9e5])
      expectOutcome(await within(cwd, "-v", 800, `${name} ${size}`)).toEqual(prints(true));
  });
});

describe.skipIf(!hasTier || isASAN).each([MODES.open, MODES["in parts"]])("so do many at once, with %s", flag => {
  let cwd: Awaited<ReturnType<typeof build>>;
  const reads = {
    sort: "texts.reverse().sort()[0] === others[0]",
    toSorted: "texts.toSorted()[0] === others[0]",
    includes: "!texts.includes(absent)",
    deepEquals: "Bun.deepEquals(texts, others)",
    Set: "new Set(texts).size === texts.length",
    Map: "new Map(pairs).size === texts.length",
    fromEntries: "Object.keys(Object.fromEntries(pairs)).length === texts.length",
    groupBy: "Map.groupBy(texts, s => s).size === texts.length",
    stringify: "JSON.stringify(texts).length > 4e7",
    map: "texts.map(Number).length === texts.length",
    from: "Array.from(texts, parseFloat)[0] === 1e8",
    forEach: "!texts.forEach(Set.prototype.add, new Set())",
    filter: "texts.values().filter(Number).next().done",
    lastIndexOf: "texts.reduce((a, b) => a + b).lastIndexOf('#') < 0",
  };
  const source = `
    const [name, size] = process.argv.slice(2), make = n => (1e8 + n + "-").repeat(size / 10), absent = make(9e7), ballast = [];
    const texts = Array.from({ length: 5e7 / size }, (_, n) => make(n)), others = texts.map((_, n) => make(n)), pairs = texts.map(s => [s, ""]);
    const reads = { ${Object.entries(reads).map(([name, read]) => `${name}: () => ${read}`)} };
    for (const megabytes of [16, 2])
      try {
        while (true) ballast.push(new Uint8Array(megabytes << 20));
      } catch {}
    ballast.fill(null);
    console.log(reads[name]());`;
  beforeAll(async () => void (cwd = await build(source, flag)), 600_000);
  afterAll(() => cwd[Symbol.dispose]());

  test.concurrent.each(Object.keys(reads))("%s", async name => {
    for (const size of [3e3, 5e4, 9e5])
      expectOutcome(await within(cwd, "-v", 800, `${name} ${size}`)).toEqual(prints(true));
  });
});

// Under stress, half of them would share their text, and a later read could not throw.
test.skipIf(!hasTier || isASAN)("an edit that does not fit in a full heap throws", async () => {
  using cwd = await build(
    `const half = "x".repeat(process.argv.length * 2e5), text = [half, half].join("@"), ballast = [], edits = [];
    for (const megabytes of [16, 2])
      try {
        while (true) ballast.push(new Uint8Array(megabytes << 20));
      } catch {}
    for (let n = 0; n < 200; n++)
      try {
        edits.push(text.replace("@", () => "" + n));
      } catch {}
    console.log(edits.every(s => /^x/.test(s)) && edits.length < 50 && ballast.length > 0);`,
    "--check",
  );
  const command = `ulimit -v ${(800 + surplusIn(cwd)) << 10}; BUN_STATIC_STRESS=2 exec ./main`;
  expectOutcome(await run(cwd, "sh", "-c", command)).toEqual(prints(true));
});

test.skipIf(!hasTier || isASAN)("threads leave room for a server", async () => {
  using cwd = await build(SERVER, "--sealed");
  for (let megabytes = 448; megabytes < 800; megabytes += 16)
    expectOutcome(await within(cwd, "-v", megabytes)).toEqual(prints(true));
});

test.skipIf(!hasTier || isASAN).each(["inference", "parts"])(
  "each crowd gets the room of the last, --without %s",
  async without => {
    using cwd = await build(
      `async function fetch(request) {
      const list = await request.json();
      return await new Promise(resolve => setTimeout(resolve, 300)), new Response(String(list.length));
    }
    console.log(String(Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch }).port));`,
      "--without=" + without,
    );
    await using server = Bun.spawn(["sh", "-c", "ulimit -v 700000 && exec ./main"], { cwd: String(cwd), env: bunEnv });
    const port = parseInt(Buffer.from((await server.stdout.getReader().read()).value!).toString());
    const body = JSON.stringify(Array(3000).fill(Buffer.alloc(1000, "x").toString()));
    const ask = () => fetch("http://127.0.0.1:" + port, { method: "POST", body }).then(reply => reply.text(), String);
    for (let n = 0; n < 5; n++) {
      const replies = new Set(await Promise.all(Array.from({ length: 50 }, ask)));
      expect(replies, JSON.stringify([server.exitCode ?? server.signalCode, ...replies])).toEqual(new Set(["3000"]));
    }
  },
);

test.skipIf(!hasTier || isASAN)("a server has room to search for cycles until a full heap ends it", async () => {
  using cwd = await build(
    `const kept = [];
    let chain = null;
    function fetch({ url }) {
      if (url.endsWith("/count")) return new Response(String(kept.length > 600));
      while (url.endsWith("/fill")) chain = { next: chain };
      if (url.endsWith("/chain")) return new Response(String(chain?.next));
      const rows = [];
      for (let id = 0; id < 4000; id++) {
        const row = [];
        for (let n = 0; n < 60; n++) row.push(id + n + 0.5);
        rows.push({ row, id });
      }
      return kept.push(rows), new Response("kept");
    }
    console.log(String(Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch }).port));`,
    "--without=parts",
  );
  const cmd = ["sh", "-c", "ulimit -d 2400000 && exec ./main"];
  await using server = spawnWatched(cmd, String(cwd), bunEnv);
  const port = parseInt(Buffer.from((await server.stdout.getReader().read()).value!).toString());
  // A GET would be sent again after a reset.
  const ask = (path: string) =>
    fetch(`http://127.0.0.1:${port}/${path}`, { method: "POST" }).then(reply => reply.text(), String);
  let n = 0;
  while (n < 2000 && !server.shortages() && (await ask("")) === "kept") n++;
  const soFar = (stdout: string) =>
    inShort({ stdout, stderr: server.errors(), exitCode: server.exitCode ?? server.signalCode });
  const counted = await ask("count");
  expect(counted, soFar(counted)).toBe("true");
  while (n < 2000 && (await ask("")) === "kept") n++;
  expect(n, soFar(n + " kept")).toBeLessThan(2000);
  // If it is an array that has found no room, that has only thrown.
  const filled = await ask("fill");
  expect(server.errors(), soFar(filled)).toContain("fatal: out of memory");
  expect(await server.exited, soFar(filled)).toBe(70);
});

test.skipIf(!hasTier || isASAN)("under a distant limit, the search for cycles is as frugal as ever", async () => {
  using cwd = await build(`import ${JSON.stringify(join(import.meta.dir, "scarcity/held.mjs"))};`, "--without=parts");
  const outcome = await run(cwd, "sh", "-c", "ulimit -d 3000000 && BUN_STATIC_MEMORY_MB=512 exec ./main");
  expect(parseInt(outcome.stdout.replace("true", "")), inShort(outcome)).toBeLessThan(512);
  expectOutcome(outcome).toMatchObject({ exitCode: 0 });
});

test.skipIf(!hasTier || isASAN)("without memory, decoders and forms throw, and a stream of text goes on", async () => {
  using cwd = await build(
    `const input = Buffer.alloc(2 ** 26, "a"), stream = { stream: true };
    const body = Buffer.concat([Buffer.from('--b\\r\\nContent-Disposition: form-data; name="'), input, Buffer.from('"\\r\\n\\r\\nv\\r\\n--b--')]);
    const response = new Response(body, { headers: { "content-type": "multipart/form-data; boundary=b" } });
    const held = [];
    try {
      while (true) held.push(new ArrayBuffer(2 ** 25));
    } catch {}
    console.log(await response.formData().catch(error => error.name));
    const outcomes = new Set();
    // As memory returns, a later allocation is the one that fails.
    for (let round = 0; round < 32; round++, held.pop()?.transfer(0), Bun.gc(true))
      for (const [encoding, first, second] of [["utf-16be", 0xac, 0], ["euc-kr", 0xb0, 0xa1]]) {
        const decoder = new TextDecoder(encoding);
        for (const options of [stream, undefined])
          try {
            decoder.decode(Uint8Array.of(first), stream);
            decoder.decode(input, options);
            decoder.decode();
          } catch (error) {
            outcomes.add(error.code + " " + decoder.decode(options ? Uint8Array.of(second) : Uint8Array.of(first, second)));
          }
      }
    console.log(...outcomes);`,
    "--without=inference",
  );
  expectOutcome(await run(cwd, "sh", "-c", "ulimit -v 4194304 && exec ./main")).toEqual({
    stdout: "RangeError\nERR_MEMORY_ALLOCATION_FAILED \uac00\n",
    stderr: "",
    exitCode: 0,
  });
});

describe.skipIf(!hasTier || isASAN)("a long data: URL or MIME type throws until there is memory for it", () => {
  let cwd: Awaited<ReturnType<typeof build>>;
  const source = `import ${JSON.stringify(join(import.meta.dir, "scarcity/types-and-data-urls.mjs"))};`;
  beforeAll(async () => void (cwd = await build(source, "--without=inference")), 600_000);
  afterAll(() => cwd[Symbol.dispose]());
  const SIZE = 2 ** 26;
  test.each([
    ["plain", SIZE],
    ["base64", SIZE * 0.75],
    ["sum", SIZE * 0.75],
    ["escaped", SIZE / 2],
    ["fragment", SIZE],
    ["parameter", 1],
    ["parameter-name", 1],
    ["redirect", SIZE + 6],
    ["blob", SIZE + 2],
    ["header", SIZE + 2],
    ["form", "b"],
    ["file", SIZE + 2],
    ["extension", SIZE + 2],
  ])("%s", async (name, result) => {
    expectOutcome(await run(cwd, "sh", "-c", 'ulimit -v 4194304 && exec ./main "$0"', name)).toEqual({
      stdout: result + "\n",
      stderr: "",
      exitCode: 0,
    });
  });
});

test.skipIf(!hasTier || isASAN)("a huge URL has no copies but those of the parser", async () => {
  const source = `import ${JSON.stringify(join(import.meta.dir, "scarcity/huge-urls.mjs"))};`;
  using cwd = await build(source, "--without=inference");
  for (const [name, most] of Object.entries({ kept: 0, rewritten: 2, relative: 2, port: 1, hash: 1 })) {
    const { stdout, stderr, exitCode } = await run(cwd, "env", "BUN_STATIC_MEMORY_MB=400", "./main", name);
    const [isRight, copies] = stdout.split(" ");
    expect([name, isRight, Math.max(+copies, most), stderr, exitCode], inShort({ stdout, stderr, exitCode })).toEqual([
      name,
      "true",
      most,
      "",
      0,
    ]);
  }
  const nearLimit = await run(cwd, "env", "BUN_STATIC_MEMORY_MB=130", "./main", "decoded");
  expectOutcome(nearLimit).toEqual({ stdout: "true 1\n", stderr: "", exitCode: 0 });
});

test.skipIf(!hasTier || isASAN)("a long URL that has hardly grown shares no pages with the parser", async () => {
  const source = `import ${JSON.stringify(join(import.meta.dir, "scarcity/many-urls.mjs"))};`;
  using cwd = await build(source, "--without=inference");
  const { stdout, stderr, exitCode } = await run(cwd, "env", "BUN_STATIC_MEMORY_MB=200", "./main");
  const [areRight, megabytes] = stdout.split(" ");
  expect([areRight, +megabytes < 12, stderr, exitCode], inShort({ stdout, stderr, exitCode })).toEqual([
    "true",
    true,
    "",
    0,
  ]);
});

test.skipIf(!hasTier || isASAN)("the parser of URLs gets the addresses of the heap's free pages", async () => {
  using cwd = await build(
    `const text = Buffer.alloc(2 ** 25, "a ").toString("latin1");
    const held = [];
    try {
      while (true) held.push(new ArrayBuffer(2 ** 25));
    } catch {}
    for (let n = 0; n < 19; n++) held.pop().transfer(0);
    Bun.gc(true);
    console.log(String(URL.canParse(text, "http://a/")));`,
    "--without=inference",
  );
  expectOutcome(await run(cwd, "sh", "-c", "ulimit -v 4194304 && exec ./main")).toEqual({
    stdout: "true\n",
    stderr: "",
    exitCode: 0,
  });
});

// The text would take the free end of the heap, and more. Each length is a little closer to the limit.
test.skipIf(!hasTier || isASAN)("a URL that is a sum throws at every length that just does not fit", async () => {
  using cwd = await build(
    `const piece = Buffer.alloc(2 ** 18, "a").toString("latin1");
    function sumOf(n) {
      let text = "?";
      while (n--) text += piece;
      return text;
    }
    const held = [];
    try {
      while (true) held.push(new ArrayBuffer(2 ** 25));
    } catch {}
    held.pop().transfer(0), Bun.gc(true);
    let n = 800;
    for (; n; n--)
      try {
        console.log(String(URL.canParse(sumOf(n))));
        break;
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
    console.log(String([n > 128, n < 800, held.length > 0]));`,
    "--without=inference",
  );
  expectOutcome(await run(cwd, "sh", "-c", "ulimit -d 1000000 && exec ./main")).toEqual({
    stdout: "false\ntrue,true,true\n",
    stderr: "",
    exitCode: 0,
  });
});

// The heap grows by 2 MB, so what the longest one leaves depends on the limit. The short URLs need more pages of malloc.
test.skipIf(!hasTier || isASAN)("a URL that is a sum and just fits leaves room for the parser", async () => {
  using cwd = await build(
    `const piece = Buffer.alloc(2 ** 20, "a").toString("latin1");
    const held = [];
    try {
      while (true) held.push(new ArrayBuffer(2 ** 24));
    } catch {}
    let n = 100;
    for (; n; n--)
      try {
        let text = "?";
        for (let k = 0; k < n; k++) text += piece;
        URL.canParse(text), held.push(text);
        break;
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
    const areValid = [40, 80, 160, 320, 640, 1280].every(length => URL.canParse("A:" + piece.slice(0, length)));
    console.log(String([areValid, n > 8, n < 100, held.length > 1]));`,
    "--without=inference",
  );
  for (let limit = 500_000; limit < 502_048; limit += 32)
    expectOutcome(await run(cwd, "sh", "-c", `ulimit -d ${limit} && exec ./main`)).toEqual(
      prints("true,true,true,true"),
    );
});

test.skipIf(!hasTier || isASAN)("a URL or MIME type does not keep the text that it was cut from", async () => {
  using cwd = await build(
    `function pageWith(start) {
      const bytes = Buffer.alloc(2 ** 25, "a");
      return bytes.write(start), bytes.toString("latin1");
    }
    const held = [];
    for (let n = 0; n < 40; n++)
      held.push(
        new URL(pageWith("data:,").slice(0, 22e5)),
        await fetch(pageWith("data:," + "b".repeat(2000) + "#")),
        await new Response("", { headers: { "content-type": pageWith("a/").slice(0, 2000) } }).blob(),
      );
    console.log(String([held.length, held[0].href.length, held[1].url.length, held[2].type.length]));
    /(q)/.test("q");
    await fetch("data:,a#b");
    console.log(RegExp.$1);`,
    "--without=inference",
  );
  expectOutcome(await run(cwd, "sh", "-c", "ulimit -d 1000000 && exec ./main")).toEqual({
    stdout: "120,2200000,2006,2000\nq\n",
    stderr: "",
    exitCode: 0,
  });
});

describe.skipIf(!hasTier || isASAN)("a WebSocket fails if there is no room for a message", () => {
  const SIZE = 40 << 20;
  let cwd: Awaited<ReturnType<typeof build>>;
  beforeAll(async () => {
    cwd = await build(
      `import { WebSocketServer } from "ws";
      const [role, action, form, port] = process.argv.slice(2);
      const [url, perMessageDeflate] = ["ws://127.0.0.1:" + port, form === "deflated"];
      const end = outcome => (console.log(outcome), process.exit());
      let hasError = false;
      function open(socket) {
        if (action === "receives") return socket.send("send");
        try {
          socket.send(Buffer.alloc(${SIZE}));
        } catch (error) {
          end(error.name === "RangeError" ? "failed" : error);
        }
      }
      const message = data => end([${SIZE}, ${SIZE / 2}].includes(data.length) || data == ${SIZE} ? "delivered" : "cut");
      const close = code => end(code === 1006 && (hasError || role === "serve") ? "failed" : code);
      const error = () => (hasError = true);
      const watch = socket => socket.on("message", message).on("error", error).on("close", close);
      const invite = port => void (new WebSocket(url).onopen = ({ target }) => target.send(String(port)));
      if (role === "ws-server") {
        const options = { host: "127.0.0.1", port: 0, perMessageDeflate };
        const server = new WebSocketServer(options, () => invite(server.address().port));
        server.on("connection", socket => open(watch(socket)));
      } else {
        const handlers = { open, message: (_, data) => message(data), close: (_, code) => close(code) };
        const websocket = { perMessageDeflate, maxPayloadLength: ${SIZE}, ...handlers };
        const fetch = (request, server) => void server.upgrade(request);
        invite(Bun.serve({ hostname: "127.0.0.1", port: 0, fetch, websocket }).port);
      }`,
      "--without=inference",
    );
  });
  afterAll(() => cwd[Symbol.dispose]());

  const cases = [
    ...["ws-server", "serve"].flatMap(role => ["bytes", "text", "deflated"].map(form => [role, "receives", form])),
    ...["bytes", "deflated"].map(form => ["ws-server", "sends", form]),
  ];
  test.each(cases)("%s %s %s", async (role, action, form) => {
    const data = form === "text" ? Buffer.alloc(SIZE, "\u0101").toString() : Buffer.alloc(SIZE);
    const perMessageDeflate = form === "deflated";
    function answer(message: string | Buffer, send: (reply: typeof data) => void) {
      if (typeof message !== "string") return send(`${message.length}`);
      if (message === "send") return send(data);
      const socket = new WebSocket(`ws://127.0.0.1:${message}`);
      socket.onmessage = event => answer(event.data, reply => socket.send(reply));
    }
    using peer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request, server) => void server.upgrade(request),
      websocket: {
        perMessageDeflate,
        maxPayloadLength: SIZE,
        message: (socket, message) => answer(message, reply => void socket.send(reply, perMessageDeflate)),
      },
    });
    const outcomeWithin = (megabytes: number) => within(cwd, "-d", megabytes, `${role} ${action} ${form} ${peer.port}`);
    let outcome = await outcomeWithin(100);
    expectOutcome(outcome).toEqual(prints("failed"));
    // Each copy of the message is the one that does not fit under some limit.
    for (let megabytes = 110; megabytes < 500 && outcome.stdout === "failed\n"; megabytes += 10)
      outcome = await outcomeWithin(megabytes);
    expectOutcome(outcome).toEqual(prints("delivered"));
  });
});
