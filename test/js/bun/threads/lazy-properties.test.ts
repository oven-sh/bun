import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, isWindows, libcPathForDlopen, tempDir, tls } from "harness";
import { join } from "node:path";
import { isHardened } from "../../../aot/hardened";
import { pgCommandComplete, pgMockServer, pgReadyForQuery, pgRowDescription } from "../../sql/wire-frames";
import helpers from "./lazy-properties-fixture.cjs";

const fixture = join(import.meta.dir, "lazy-properties-fixture.cjs");
const names = Object.keys(helpers.cases);
const prelude = `const { ${Object.keys(helpers)} } = require(${JSON.stringify(fixture)});`;
const passed = { stdout: "done\n", stderr: "", exitCode: 0 };

async function run(cmd: string[], env: Record<string, string> = {}, files: Record<string, string> = {}) {
  using dir = tempDir("threads-lazy", { "empty.mjs": "export {};", ...files });
  await using proc = Bun.spawn({
    cmd,
    cwd: String(dir),
    env: { ...bunEnv, STEPS: isDebug ? "50" : "500", TLS: JSON.stringify(tls), ...env },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const withQuicStreams = (check: string) => `
  const { connect, listen } = require("node:quic"), { key, cert } = JSON.parse(process.env.TLS);
  const sni = { "*": { keys: [require("node:crypto").createPrivateKey(key)], certs: [Buffer.from(cert)] } };
  const server = await listen(() => {}, { sni, alpn: ["test"] });
  const client = await connect(server.address, { alpn: "test", verifyPeer: "manual" });
  await client.opened;
  const streams = await Promise.all(many(() => client.createBidirectionalStream(), process.env.STEPS / 5));
  const agree = key => checkFirstReadsAgree(i => streams[i], key, streams.length);
  ${check}`;

const scripts = {
  "the specifiers of a vm.SourceTextModule": `
    checkFirstReadsAgree(() => new (require("node:vm").SourceTextModule)(""), "dependencySpecifiers");`,
  "opened of a QUIC stream": withQuicStreams(`agree("opened");`),
  "closed of a QUIC stream": withQuicStreams(`agree("closed");`),
  "stats of a QUIC stream": withQuicStreams(`agree("stats");`),
  "the writer of a destroyed QUIC stream": withQuicStreams(`streams.forEach(it => it.destroy()); agree("writer");`),
  "a thread is refused the writer of a QUIC stream": withQuicStreams(`
    const [stream] = streams, before = Object.getOwnPropertyDescriptors(stream);
    require("node:assert").throws(() => elsewhere(() => stream.writer), { name: "ConcurrentAccessError" });
    same(Object.getOwnPropertyDescriptors(stream), before);
    same(stream.writer.writeSync("a"), true);`),
  "the parser of the REPL": `
    const { isValidSyntax } = require("node:repl"), used = [];
    let copies = 0;
    const value = () => exports => {
      const copy = ++copies;
      if (copy === 1) elsewhere(() => isValidSyntax(""));
      exports.Parser = { parse: () => used.push(copy) };
    };
    Object.defineProperty(require("node:vm").Script.prototype, "runInThisContext", { value });
    isValidSyntax("");
    same(used, [2, 2]);`,
  "a frozen node:fs ignores a store, whatever descriptors inherit": `
    const fs = Object.freeze(require("node:fs"));
    Object.prototype.enumerable = true;
    fs.ReadStream = 1;
    delete Object.prototype.enumerable;
    same(typeof fs.ReadStream, "function");`,
  "node:http without __lookupGetter__()": `
    require("node:stream");
    delete Object.prototype.__lookupGetter__;
    delete Object.prototype.__lookupSetter__;
    const message = new (require("node:http").IncomingMessage)();
    message._addHeaderLines(["a", "1"], 2);
    same([message.headers, message.trailers], [{ a: "1" }, {}]);`,
};

const withSpies = (check: string) => `
  import { spyOn, test } from "bun:test";
  const check = () => { ${check} };
  test("a", () => (elsewhere(check), check()));`;

const testFiles = {
  "a spy on a date stays": withSpies(`
    const stats = require("node:fs").statSync("."), spy = spyOn(stats, "mtime", "get");
    stats.mtime;
    spy.mockReturnValue(new Date(0));
    same(+stats.mtime, 0);`),
  "stdout of a child is assigned after a spy has read it": withSpies(`
    const child = require("node:child_process").spawn("./missing").on("error", () => {});
    spyOn(child, "stdout", "get");
    child.stdout;
    child.stdout = "mine";
    same(child.stdout, "mine");`),
  ...Object.fromEntries(
    ["tests.signal", "tests.assert", "tests.mock", "tests.tags", "suites.signal", "trackers.timers"].map(path => [
      `${path} of node:test`,
      `import { mock, suite, test } from "node:test";
      const steps = process.env.STEPS / 5, tests = [], suites = [], trackers = many(() => new mock.constructor(), steps);
      many(() => suite("a", it => void suites.push(it)), steps);
      many(() => test("b", { tags: ["tag"] }, it => void tests.push(it)), steps);
      test("c", () => checkFirstReadsAgree(i => ${path.split(".")[0]}[i], "${path.split(".")[1]}", steps));`,
    ]),
  ),
};

describe.each(["0", "1"])("bun --useJSThreads, JIT %s", jit => {
  const env = { BUN_JSC_useJSThreadsJIT: jit };

  test.concurrent.each(names)("%s", async name => {
    expect(await run([bunExe(), "--useJSThreads", fixture, name], env)).toEqual(passed);
  });

  test.concurrent.each(Object.entries(scripts))("%s", async (_, script) => {
    const files = { "main.mjs": `${prelude}${script} console.log("done"); process.exit();` };
    expect(await run([bunExe(), "--no-warnings", "--useJSThreads", "main.mjs"], env, files)).toEqual(passed);
  });

  test.concurrent.each(Object.entries(testFiles))("%s", async (_, file) => {
    const cmd = [bunExe(), "test", "--useJSThreads", "--only-failures"];
    const { stderr, exitCode } = await run(cmd, env, { "a.test.js": prelude + file });
    expect(stderr).toMatch(/ [1-9]\d* pass\n 0 fail/);
    expect(exitCode).toBe(0);
  });
});

test.concurrent("the thread that ran an unprepared query reads its columns first", async () => {
  const reply = [pgRowDescription([{ name: "a", typeOid: 23 }]), pgCommandComplete("SELECT 0"), pgReadyForQuery()];
  const mock = await pgMockServer(type => (type === "Q" ? reply : undefined));
  await using _ = mock.server;
  const script = `${prelude}
    const result = await new Bun.SQL("postgres://u@127.0.0.1:${mock.port}/d?sslmode=disable", { max: 1 }).unsafe("SELECT");
    const read = () => result.columns[0].name;
    require("node:assert").throws(() => elsewhere(read), { name: "ConcurrentAccessError" });
    same([read(), elsewhere(read)], ["a", "a"]);
    console.log("done");
    process.exit();`;
  expect(await run([bunExe(), "--useJSThreads", "main.mjs"], {}, { "main.mjs": script })).toEqual(passed);
});

// A hardened build refuses --aot-allow-code-from-disk.
describe.skipIf(isHardened)("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-lazy-compiled", {});
    executable = join(String(dir), isWindows ? "lazy.exe" : "lazy");
    const cmd = [bunExe(), "compile", "--aot-allow-code-from-disk", fixture, "--outfile", executable];
    expect(await run(cmd)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each(names)("%s", async name => {
    expect(await run([executable, name])).toEqual(passed);
  });
});

async function compile(dir: string, name: string) {
  const executable = join(dir, name + (isWindows ? ".exe" : ""));
  expect(await run([bunExe(), "compile", join(dir, name + ".js"), "--outfile", executable])).toMatchObject({
    exitCode: 0,
  });
  return executable;
}

async function sizeOfProgram(source: string) {
  using dir = tempDir("threads-lazy-size", { "main.js": source });
  return Bun.file(await compile(String(dir), "main")).size;
}

const withThread = (source: string) => `${source} new Thread(() => {}).join();`;
const sizesOf = (source: string) => Promise.all([source, withThread(source)].map(sizeOfProgram));
let sizesOfEmptyProgram: Promise<number[]> | undefined;

/** `added` is without the runtime of threads, which a release build leaves out of a program that has none. */
async function sizeWithThreads(source: string) {
  sizesOfEmptyProgram ??= sizesOf("console.log(1);");
  const [[emptyPlain, emptyThreads], [plain, threads]] = await Promise.all([sizesOfEmptyProgram, sizesOf(source)]);
  return { total: threads, added: threads - plain - (emptyThreads - emptyPlain) };
}

// The fixture hands the modules to code that the compiler does not follow. In these it knows every use.
test.concurrent.skipIf(isWindows)(
  "a first read in a compiled program does not stop the other threads",
  async () => {
    using dir = tempDir("threads-lazy-stop", {
      "main.js": `
      import fs from "node:fs";
      import https from "node:https";
      import net from "node:net";
      import zlib from "node:zlib";
      import { dlopen } from "bun:ffi";
      const symbols = { socketpair: { args: ["i32", "i32", "i32", "ptr"] }, write: { args: ["i32", "ptr", "usize"], returns: "i32" } };
      const libc = () => dlopen(${JSON.stringify(libcPathForDlopen())}, symbols).symbols;
      const fds = new Int32Array(2), buffer = Buffer.alloc(1 << 16), pages = 64;
      libc().socketpair(1, 1, 0, fds);
      const copy = Object.defineProperty({ mtimeMs: 5 }, "mtime", Object.getOwnPropertyDescriptor(fs.Stats.prototype, "mtime"));
      globalThis.kept = [copy, fs.WriteStream, https.createServer(), zlib.ZipBuffer];
      // A call that uses a memory which can move is not interrupted, and the first few cannot move.
      const writer = new Thread(() => {
        globalThis.memories = Array.from({ length: 20 }, () => new WebAssembly.Memory({ initial: pages }));
        libc().write(fds[0], new Uint8Array(memories.at(-1).buffer), pages << 16);
      });
      let left = (pages << 16) - fs.readSync(fds[1], buffer);
      console.log(typeof fs.ReadStream, typeof https.Server, typeof zlib.ZipFile, +copy.mtime);
      fs.FileReadStream = net.BlockList = 6;
      for (const [it, key] of [[fs, "ReadStream"], [https, "Server"], [zlib, "ZipFile"], [fs, "FileReadStream"], [net, "BlockList"]])
        if (!Object.getOwnPropertyDescriptor(it, key).value) console.log(key, "is still an accessor");
      while (left) left -= fs.readSync(fds[1], buffer);
      writer.join();`,
    });
    expect(await run([await compile(String(dir), "main")])).toEqual({
      ...passed,
      stdout: "function function function 5\n",
    });
  },
  120_000,
);

test.concurrent(
  "a compiled program that assigns a lazy export does not get the whole module",
  async () => {
    const program = (use: string) => `import util from "node:util"; ${use};`;
    const [reads, assigns] = await Promise.all([
      sizeOfProgram(withThread(program("console.log(util.inspect(5))"))),
      sizeWithThreads(program("util.inspect = 5")),
    ]);
    expect(assigns.total - reads).toBeLessThan(500_000);
    expect(assigns.added).toBeLessThan(500_000);
  },
  120_000,
);

test.concurrent(
  "a lazy export does not bring the others into a compiled program",
  async () => {
    const { added } = await sizeWithThreads(`import https from "node:https"; console.log(typeof https.Server);`);
    expect(added).toBeLessThan(500_000);
  },
  120_000,
);

test.concurrent.each([
  ["fs", ["ReadStream", "WriteStream", "FileReadStream", "FileWriteStream", "Utf8Stream"], ""],
  ["zlib", ["ZipFile", "ZipEntry", "ZipBuffer"], ""],
  // To replace an accessor of a prototype that they use, the engine stops the other threads.
  [
    "zlib",
    ["ZipFile", "ZipEntry", "ZipBuffer"],
    "for (let i = 0; i < 2000; i++) (gate.heir ??= Object.create(it)).crc32.length;",
  ],
])(
  "a compiled program defines exports of node:%s that it names at their first read (%#)",
  async (module, keys, use) => {
    using dir = tempDir("threads-lazy-exports", {
      "main.js": `
      import it from "node:${module}";
      const gate = { arrived: 0 };
      const meet = () => { ${use} for (const before = Atomics.add(gate, "arrived", 1); Atomics.load(gate, "arrived") <= (before | 1); ); };
      const reader = new Thread(() => [${keys.map(key => `(meet(), it.${key})`)}]);
      ${keys.map(key => `meet(), Object.defineProperty(it, "${key}", { value: 1 })`)};
      reader.join();
      console.log([${keys.map(key => `it.${key}`)}].every(value => value === 1) ? "done" : "lost");`,
    });
    const executable = await compile(String(dir), "main");
    for (let i = 0; i < 10; i++) expect(await run([executable])).toEqual(passed);
  },
  120_000,
);
