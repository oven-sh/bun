// Differences from Bun that ordinary programs could run into.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import * as wire from "../../../test/js/sql/wire-frames";
import { CALLERS, DETOURS, OWNERS, PLACES, programOf } from "./fuzzers/modules/detours";
import { together } from "./fuzzers/modules/states";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const SEALED = ["--without", "inference", "--sealed"];
const MODES = { inferred: ["--without", "parts"], sealed: SEALED };

/** In little time, with Bun or with "out". The first file is the entry. */
async function agrees(given: string | Record<string, unknown>, flags = SEALED, out?: string) {
  using directory = scratch();
  const files =
    typeof given === "string" ? { "main.mjs": "const zero = Math.min(process.argv.length, 0);\n" + given } : given;
  for (const [name, text] of Object.entries(files)) await Bun.write(directory.file(name), String(text));
  let [source, exe] = [Object.keys(files)[0], "exe"].map(directory.file);
  if (flags.includes("--no-bundle")) {
    const { outputs } = await Bun.build({ entrypoints: [source], target: "bun" });
    await Bun.write((source = directory.file("bundle.js")), outputs[0]);
  }
  const expected = out ? { out, errors: "", code: 0 } : await run([process.execPath, source], {}, 60);
  expect(expected).toMatchObject({ code: 0 });
  expect(
    await run([process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, ...flags], {}, 600),
  ).toMatchObject({ code: 0 });
  expect(await run([exe], {}, 10)).toEqual(expected);
}
const check = (name: string, ...args: Parameters<typeof agrees>) =>
  test.concurrent.skipIf(!hasTier)(name, () => agrees(...args), 900_000);

test.concurrent.skipIf(!hasTier).each(Object.entries(MODES))(
  "Bun.SQL takes and refuses the same objects, %s",
  async (_, flags) => {
    const [JSONB, TEXT] = [3802, 25];
    // Answers with the parameter.
    const { port, server } = await wire.pgMockServer((type, body) => {
      if (type === "P") return wire.pgParseComplete();
      if (type === "D")
        return [wire.pgParameterDescription([JSONB]), wire.pgRowDescription([{ name: "v", typeOid: TEXT }])];
      if (type === "B") return [wire.pgBindComplete(), wire.pgDataRow(wire.pgBindParameters(body))];
      if (type === "E") return wire.pgCommandComplete("SELECT 1");
      if (type === "S") return wire.pgReadyForQuery();
    });
    await using _server = server;
    const source = `const sql = new Bun.SQL("postgres://user@127.0.0.1:${port}/db", { max: 1 });
    for (const value of [{ zero }, [zero], new Map([[zero, 1]]), new Set([zero])])
      console.log(await sql.unsafe("SELECT $1 AS v", [value]).then(rows => rows[0].v, error => error.code));
    await sql.close();`;
    await agrees(source, flags, '{"zero":0}\n[0]\nERR_INVALID_ARG_TYPE\nERR_INVALID_ARG_TYPE\n');
  },
  900_000,
);

test.concurrent.skipIf(!hasTier).each(Object.entries(MODES))(
  "a fatal error restores the terminal, %s",
  async (_, flags) => {
    using directory = scratch();
    const [source, exe] = ["main.mjs", "exe"].map(directory.file);
    await Bun.write(
      source,
      `process.stdin.setRawMode(true);
    const rows = [];
    while (rows.length < 1e6) rows.push(new Array(1000).fill(rows.length + 0.5));
    console.log(rows[process.argv.length][0]);`,
    );
    expect(
      await run([process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, ...flags], {}, 600),
    ).toMatchObject({ code: 0 });
    await using terminal = new Bun.Terminal({ data() {} });
    const { localFlags } = terminal;
    await using proc = Bun.spawn([exe], { terminal, env: { ...process.env, BUN_STATIC_BYTES_INSIDE: "1" } });
    expect([await proc.exited, terminal.localFlags]).toEqual([70, localFlags]);
  },
  900_000,
);

const REQUIRES = `import fs from "node:fs"; import https from "node:https"; import { createRequire } from "node:module";
  console.log(createRequire(process.cwd() + "/")("fs") === fs);
  console.log(createRequire(process.cwd() + "/")("node:https").globalAgent === https.globalAgent);`;
check("createRequire gives the modules that are imported", REQUIRES);
check(
  "createRequire does in a finished bundle, and is otherwise Bun's",
  `${REQUIRES}
  const load = createRequire(import.meta.url);
  console.log(load("fs") === fs, load.name, load.length, Object.keys(load).join(), load.resolve("node:fs"), typeof load.cache);
  try { load("./missing.js"); } catch (error) { console.log(error.code); }`,
  ["--sealed", "--no-bundle"],
);

const cases = PLACES.flatMap((place, k) => [
  ...OWNERS.map((owner, n) => programOf(owner, [], CALLERS[(n + k) % CALLERS.length], place)),
  ...DETOURS.map((detour, n) => programOf(OWNERS[(n + k) % 6], [detour], CALLERS[n % CALLERS.length], place)),
]);
// Only with encapsulation does the build have to find each of them.
for (const flags of ["--with records", "--with encapsulation,records", "--with encapsulation --without records"])
  check("a declaration waits for a store by a detour, " + flags, together(cases).join!(cases), [
    "--sealed",
    "--no-bundle",
    ...flags.split(" "),
  ]);
check("it does in a single file", programOf(OWNERS[1], [DETOURS[12]], CALLERS[2], "alone"));

check(
  "it does if an earlier module calls the same function",
  {
    "main.mjs": `async function main() { const { load, seen } = await import("./late.mjs"); load(); console.log(seen); } main();`,
    "late.mjs": `const all = []; export function load() { all.push(process.argv.length); } export const done = load(), seen = all.join();`,
  },
  ["--sealed", "--no-bundle"],
);

check("a CommonJS file that has thrown starts afresh", {
  "main.cjs": `
    globalThis.readers = [];
    for (let n = 0; n < 2 + process.argv.length; n++) try { console.log(require("./late.cjs").round); } catch (error) { console.log(error.message); }
    console.log(readers.map(read => read()), new Set(readers).size);`,
  "late.cjs": `
    const round = readers.push(read);
    function read() { return round; }
    Object.defineProperty(read, "round", { value: round });
    if (round < 3) throw new Error("not yet");
    module.exports = read;`,
});

check(
  "a sealed program has resources at its top level",
  `const open = name => (console.log("open", name), { name, [Symbol.dispose]: () => console.log("close", name) });
  const before = ["kept"].concat();
  using first = open("first" + zero);
  before.push(first.name);
  await using second = open(later());
  function later() { return before.join(); }
  console.log(second.name);`,
);

describe.each(Object.entries(MODES))("%s", (_, flags) => {
  check(
    "an import that nothing uses still decides when the first tick runs",
    {
      "main.mjs": `import { readFileSync } from "node:fs";
        import { log } from "./log.mjs";
        setTimeout(async () => { await 0; Promise.resolve("job").then(log); process.nextTick(log, "tick"); }, 1);`,
      "log.mjs": "export const log = text => console.log(text);",
    },
    flags,
  );
  check(
    "await using takes as many ticks as in Bun",
    `let tick = zero, log;
    const note = fails => { log.push(tick); if (fails) throw 1; };
    const [sync, failing] = [0, 1].map(fails => ({ [Symbol.dispose]: () => note(fails) }));
    const all = [null, sync, failing, ...[0, 1].flatMap(fails => [() => note(fails), async () => note(fails)]).map(f => ({ [Symbol.asyncDispose]: f }))];
    for (const f of [
      async (a, b, fails) => { await using x = a; note(fails); },
      async (a, b, fails) => { await using x = a, y = b; return note(fails); },
      async (a, b, fails) => { await using x = a; using y = sync; await using z = b; note(fails); },
      async (a, b, fails) => { using w = failing; await using x = a; if (fails) return; await using y = null, z = b; },
      async (a, b, fails) => { await using x = a; { await using y = b; note(fails); }},
      async (a, b, fails) => { for (await using x of [a, b]) { await using y = b, z = null; if (fails) break; } },
      async (a, b, fails) => { for (const r of [a, b]) { await using x = r, y = r; if (fails) continue; } },
    ])
      for (const a of all) for (const b of all) for (const fails of [0, 1]) {
        log = [];
        f(a, b, fails).then(() => note(), () => log.push(-tick));
        for (tick = 0; tick < 12; tick++) await 0;
        console.log(log.join());
      }`,
    flags,
  );
  check(
    "splice near the front of a long array takes constant time",
    `const many = length => Array.from({ length: length + zero }, (_, n) => ({ n }));
    let wrong = 0;
    for (const [at, count] of [[0, 1], [2, 3]]) {
      const queue = many(3e6);
      for (let n = at; queue.length > at; n += count) wrong += queue.splice(at, count)[0].n !== n;
      console.log(queue.map(item => item.n).join());
    }
    for (const length of [2 ** 20 - 1, 2 ** 20]) {
      const queue = many(length);
      for (let n = 0; n < 3e6; n++) (wrong += queue.splice(0, 1)[0].n !== n), queue.push({ n: length + n });
    }
    console.log(wrong);`,
    flags,
    "\n0,1\n0\n",
  );
  check(
    "replace uses up a text from either end in linear time",
    String.raw`for (const line of ["some word\n", "some w€rd\n"]) for (const target of [/^.*\n/, line, /some w.rd\n$/]) {
      let count = 0;
      for (let s = line.repeat(4e5 + zero); s; count++) s = s.replace(target, "");
      console.log(count);
    }`,
    flags,
    "400000\n".repeat(6),
  );
});

for (const [name, field] of Object.entries({
  "a value of JSON": `JSON.parse('["' + id + '","' + rest + '"]')[0]`,
  "a wide value of JSON": `JSON.parse('["' + id + '","あ' + rest + '"]')[0]`,
  "a key of JSON": `Object.keys(JSON.parse('{"' + id + '":"' + rest + '"}'))[0]`,
  "an escaped value of JSON": `JSON.parse('["' + id + '\\\\n","' + rest + '"]')[0].trim()`,
  "a path": `require("node:path").normalize(read(id + "&" + rest).split("&")[0])`,
  "a text in lower case": `read(id + "я&" + rest).split("&")[0].toLowerCase().slice(0, -1)`,
  "a parameter": `new URLSearchParams(read("a=" + id + "&b=" + rest)).get("a")`,
  "a component": `decodeURIComponent(read(id + "&" + rest).split("&")[0])`,
  "an encoded component": `encodeURIComponent(read(id + "&" + rest).split("&")[0])`,
  "a clone": `structuredClone(read(id + "&" + rest).split("&")[0])`,
}))
  check(
    name + " does not keep its document alive",
    `import { readFileSync } from "node:fs";
    const rest = "y".repeat(5e5 + zero), ids = Array.from({ length: 1000 }, (_, n) => String(n).padEnd(36, "x"));
    const size = () => +/VmRSS:\\s*(\\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1], before = size();
    const read = text => Buffer.from(text).toString(), kept = ids.map(id => ${field});
    console.log(size() - before < 250_000, kept.join() === ids.join());`,
    [],
    "true true\n",
  );
for (const flags of [[], ["--without", "closed"], ["--without", "inference"]])
  check(
    `what replace leaves does not keep its document alive ${flags.join(" ")}`.trim(),
    `import { readFileSync } from "node:fs";
    const rest = "y".repeat(5e5 + zero), read = text => Buffer.from(text).toString();
    const ids = Array.from({ length: 1000 }, (_, n) => String(n).padEnd(n % 4 ? 600 : 36, "x"));
    const size = () => +/VmRSS:\\s*(\\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1], before = size();
    const kept = [
      id => read(id + "&" + rest).replace(/&.*/, () => ""),
      id => read(rest + "&" + id).replace(/^[^&]*&/, () => ""),
      id => read(rest + "&&" + id).replace(/[^&]*&/g, () => ""),
      id => read(id + "&" + rest).replace(/^([^&]*)&.*/, "$1"),
      id => read(id + "&" + rest).replace(/^([^&]*)&.*/, (_, head) => head),
    ].map(cut => ids.map(cut));
    console.log(size() - before < 250_000, kept.every(list => list.join() === ids.join()));`,
    flags,
    "true true\n",
  );
check(
  "a clone does not copy a long slice for each mention",
  `const text = Buffer.alloc(3e6 + zero, 97).toString().slice(5, 1e6);
  console.log(structuredClone(Array.from({ length: 4000 }, () => ({ text }))).at(-1).text === text);`,
  [],
);

/** Builds with inference. The script runs in its directory, and has the executable as $0. */
async function inShell(source: string, script: string, ...flags: string[]) {
  using directory = scratch();
  const [file, exe] = ["main.mjs", "exe"].map(directory.file);
  await Bun.write(file, source);
  expect(
    await run([process.execPath, join(import.meta.dir, "../cli.ts"), file, "-o", exe, ...flags], {}, 600),
  ).toMatchObject({ code: 0 });
  return await run(["bash", "-c", 'cd "$1"; ' + script, exe, directory.file(".")]);
}
describe.concurrent.skipIf(!hasTier)("a write to the standard output that fails", () => {
  test.each([
    ["with text", 'process.stdout.write("a")', ["--strict"]],
    ["with bytes", 'process.stdout.write(Buffer.from("a"))', []],
    ["in an open program", 'setInterval(() => process.stdout.write("a"), 1)', ["--without", "closed"]],
  ])(
    "ends the program, %s",
    async (_, source, flags) => {
      expect(await inShell(source, 'timeout 10 "$0" >/dev/full', ...flags)).toEqual({
        out: "",
        errors: "error: ENOSPC: no space left on device, write\n",
        code: 1,
      });
    },
    900_000,
  );
  test("is reported once if the engine writes in the same turn", async () => {
    const source = `while (process.stdout.write("y\\n"));
      process.stdout.once("error", error => console.error(error.code));
      process.stdout.write("y\\n");`;
    expect(await inShell(source, 'set -o pipefail; timeout 10 "$0" | true', "--without", "parts")).toEqual({
      out: "",
      errors: "EPIPE\n",
      code: 0,
    });
  }, 900_000);
  test("reaches a loop that waits for room", async () => {
    const source = `import { once } from "node:events";
      try { for (;;) if (!process.stdout.write("y\\n")) await once(process.stdout, "drain"); }
      catch (error) { console.error(error.code); }`;
    expect(await inShell(source, 'set -o pipefail; timeout 10 "$0" | head -1')).toEqual({
      out: "y\n",
      errors: "EPIPE\n",
      code: 0,
    });
  }, 900_000);
});

for (const [mode, flags] of Object.entries(MODES))
  test.concurrent.skipIf(!hasTier)(
    "no file takes the place of a standard stream that is closed, " + mode,
    async () => {
      const source = `import { openSync, readFileSync, writeSync } from "node:fs";
      const files = [0, 1, 2].map(() => openSync("data", "a"));
      console.log("output"), console.error("errors");
      writeSync(files[0], readFileSync(0).length + ";");`;
      const script = 'exec </dev/null; "$0" <&- >&- 2>&-; "$0" >&-; "$0" 2>&-; cat data';
      expect(await inShell(source, script, ...flags)).toEqual({ out: "output\n0;0;0;", errors: "errors\n", code: 0 });
    },
    900_000,
  );

check(
  "all bytes of a subclass of Uint8Array are written and sent",
  `import { mkdtempSync, rmSync } from "node:fs";
  import { tmpdir } from "node:os";
  class Text extends Uint8Array { constructor(text) { super(Buffer.from(String(text))); } }
  class Bits extends Text { get length() { return 8 * super.length; } }
  class Stack extends Text { length = 2; }
  function Own(text) { return Object.defineProperty(Buffer.from(" " + text + " ").subarray(1, -1), "length", { value: 2 }); }
  const directory = mkdtempSync(tmpdir() + "/bytes-");
  let count = 0;
  const inFile = async (write, path = directory + "/" + count++) => (await write(path), Bun.file(path).text());
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async request => (server.upgrade(request) ? undefined : new Response(await request.bytes())),
    websocket: { message: (socket, bytes) => socket.send(String(bytes)) },
  });
  const post = async body => (await fetch(server.url, { method: "POST", body })).text();
  const uses = {
    write: bytes => inFile(path => Bun.write(path, bytes)),
    writer: bytes => inFile((path, sink = Bun.file(path).writer()) => (sink.write(bytes), sink.end())),
    spawn: stdin => Bun.spawn(["cat"], { stdin }).stdout.text(),
    post,
    stream: bytes => post(new ReadableStream({ start: c => (c.enqueue(bytes), c.close()) })),
    socket: bytes => new Promise(resolve => {
      const socket = new WebSocket("ws://127.0.0.1:" + server.port);
      socket.onopen = () => socket.send(bytes);
      socket.onmessage = ({ data }) => (socket.close(), resolve(data));
    }),
  };
  for (const name in uses)
    for (const C of [Text, Bits, Stack, Own])
      for (const text of ["abc", "abc".repeat(2e5)]) console.log(name, C.name, (await uses[name](new C(text))) === text);
  server.stop(true);
  rmSync(directory, { recursive: true });`,
  ["--without", "inference"],
);

const WITHOUT_PROC = `unshare -rm sh -c 'mount -t tmpfs none /proc && exec "$0" "$@"'`;
const startsWithoutProc =
  hasTier && !(await run(["bash", "-c", WITHOUT_PROC + ' "$0" --version', process.execPath])).code;
for (const [mode, flags] of Object.entries(MODES))
  test.concurrent.skipIf(!startsWithoutProc)(
    "a program starts without /proc, " + mode,
    async () => {
      const result = await inShell("console.log(process.argv[2]);", WITHOUT_PROC + " ./exe word", ...flags);
      expect(result).toEqual({ out: "word\n", errors: "", code: 0 });
    },
    900_000,
  );

for (const flags of [["--without", "inference"], SEALED])
  check(
    "a pattern reads an array that becomes irregular meanwhile, " + flags.at(-1),
    `const changes = [
      list => Object.defineProperty(list, 1, { get: () => "got" }),
      list => Object.defineProperties(list, { 0: { value: 5, writable: false }, 1: { writable: false } }),
      list => Object.defineProperty(list, 1, { get() { throw "thrown"; } }),
      list => (delete list[1], Object.setPrototypeOf(list, [0, "inherited", 0, "behind the end"])),
    ];
    const patterns = [
      (list, change) => { const [a = change(list), b] = list; return b; },
      (list, change) => { const [a = change(list), b = change.length, c, d] = list; return [b, c, d]; },
      (list, change, o = {}) => (([o[(change(list), "a")], o.b, o.c] = list), o),
    ];
    for (const pattern of patterns)
      for (const change of changes)
        try { console.log(pattern([undefined, 7 + zero, 8], change)); } catch (error) { console.log(error); }`,
    flags,
  );

for (const [mode, flags] of Object.entries(MODES))
  check(
    "Buffer.from refuses a length that it cannot have, " + mode,
    `for (const length of [2, -1, 1e11])
      try { console.log(Buffer.from(JSON.parse('{"length":' + (length + zero) + "}")).length); } catch (error) { console.log(String(error)); }`,
    flags,
  );

for (const flags of [[], ["--without", "closed"]])
  check(
    "long encodings and many large buffers fit, " + (flags.length ? "open" : "closed"),
    `const attempt = f => { try { console.log(f().length); } catch (error) { console.log(error.name); } };
    const size = 5e8 + zero, kept = [Buffer.alloc(size)];
    for (const encoding of ["hex", "base64"]) attempt(() => kept[0].toString(encoding));
    attempt(() => { while (kept.length < 9) kept.push(Buffer.alloc(size)); return kept; });
    attempt(() => new Float64Array(size / 8));
    attempt(() => new Uint8Array(new ArrayBuffer(size)));
    attempt(() => new TextDecoder().decode(kept[0]));
    console.log(kept.every(bytes => !bytes[zero]));`,
    flags,
    "1000000000\n666666668\n9\n62500000\n500000000\n500000000\ntrue\n",
  );

for (const without of ["parts", "closed,parts"])
  for (const [what, source] of Object.entries({
    socket: `import net from "node:net";
      import http from "node:http";
      if (zero) http.get("");
      const server = net.createServer(socket => socket.end("a")).listen(0, "127.0.0.1", async () => {
        await net.connect(server.address().port, "127.0.0.1").map(x => x + "b").forEach(x => console.log(x));
        server.close();
      });`,
    "secure socket": `import { TLSSocket } from "tls";
      import "stream";
      console.log(typeof new TLSSocket().filter, "reduce" in new TLSSocket());`,
    "child's further pipe": `import { spawn } from "node:child_process";
      import "node:stream";
      const child = spawn("sh", ["-c", "echo a >&3"], { stdio: ["ignore", "ignore", "ignore", "pipe"] });
      console.log(String(await child.stdio[3].toArray()));`,
    "child's only pipe": `import { spawn } from "child_process";
      import "stream";
      console.log(String(await spawn("echo", ["a"], { stdio: ["ignore", "pipe", "ignore"] }).stdout.toArray()));`,
    cipher: `import { createCipheriv } from "node:crypto";
      process.stdout.write("This loads them too.");
      console.log(await createCipheriv("aes-128-ctr", Buffer.alloc(16), Buffer.alloc(16)).end("a").toArray());`,
  }))
    check(`a ${what} has the operators of streams, without ${without}`, source, ["--without", without]);

check(
  "the output of a worker has the operators of streams",
  `import { Worker } from "node:worker_threads";
  import "node:stream";
  console.log(String(await new Worker("console.log(1)", { eval: true, stdout: true }).stdout.toArray()));`,
  ["--without", "inference"],
);

const REGISTRY = 'Symbol.for("registry")';
check(
  "a sealed namespace gets a value under a registered symbol, but no accessor",
  `const attempt = (...args) => { try { return !!Object.defineProperty(...args); } catch { return false; } };
  const read = () => Reflect[${REGISTRY}]?.list[0];
  function main() {
    console.log(read(), attempt(Reflect, ${REGISTRY}, { value: { list: [zero] }, writable: true }), read());
    Reflect[Object.getOwnPropertySymbols(Reflect).at(-1)].list = ["other"];
    console.log(read(), attempt(Reflect, ${REGISTRY}, { value: { list: [1.5] } }), read());
    console.log(attempt(Math, ${REGISTRY}, { get() {} }));
  }
  main();`,
  SEALED,
  "undefined true 0\nother true 1.5\nfalse\n",
);

check("a declaration sees what a polyfill has added to Reflect", {
  "main.mjs": `const define = (o, key, value) => !!Object.defineProperty(o, key, { value });
    const isAdded = define(Reflect, "metadata", () => "added");
    const tested = typeof Reflect === "object" && typeof Reflect.metadata === "function" && Reflect.metadata();
    const optional = globalThis.Reflect.metadata?.();
    const computed = typeof Reflect["meta".concat("data")];
    const isIn = "metadata" in Reflect;
    const isOwn = Reflect.hasOwnProperty("metadata");
    const passed = (o => typeof o.metadata)(Reflect);
    const { ownKeys, metadata } = Reflect;
    console.log(isAdded, tested, optional, computed, isIn, isOwn, passed, typeof metadata);`,
});

check(
  "performance inherits toJSON",
  `for (const o of [performance, Object.create(performance)]) for (const key in o) if (key === "toJSON") console.log(key);
  console.log(Object.hasOwn(performance, "toJSON"), JSON.parse(JSON.stringify(performance)).timeOrigin === performance.timeOrigin);
  const { toJSON } = performance;
  Object.getPrototypeOf(performance).toJSON = function () { return Object.keys(toJSON.call(this)); };
  console.log(JSON.stringify(performance));`,
  ["--without", "inference"],
);
