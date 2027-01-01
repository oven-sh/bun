// Databases, files and data formats without the engine. The programs are like those of system.test.ts.

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statfsSync, symlinkSync } from "node:fs";
import { release, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { bunEnv, bunExe, isASAN, tempDir, tls } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const PROGRAMS = join(import.meta.dir, "storage");
const INLINE = ["--file-calls", "inline"];

/** In an empty directory. What it leaves there is part of the result. */
async function run(cmd: string[], variables = {}) {
  using cwd = tempDir("bun-static-storage", {});
  const env = { ...bunEnv, ...variables };
  const stdin = Buffer.from("a\r\n\nstop\né\n");
  await using proc = Bun.spawn({
    cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
    stdin,
    stderr: "pipe",
    env,
    cwd: `${cwd}`,
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr: stderr.replace(/^collections.*\n/gm, ""), exitCode, files: readdirSync(`${cwd}`).sort() };
}
const build = (source: string, output: string, ...flags: string[]) =>
  buildWithout("inference", source, output, ...flags);
async function buildWithout(without: string, source: string, output: string, ...flags: string[]) {
  const cli = join(import.meta.dir, "../cli.ts");
  expect(await run([bunExe(), cli, source, "-o", output, "--without", without, ...flags])).toMatchObject({
    exitCode: 0,
  });
}

async function expectOutput(text: string, stdout: string, variables = {}, without = "inference") {
  using directory = tempDir("bun-static-storage", { "main.mjs": text });
  const output = `${directory}/main`;
  await buildWithout(without, `${output}.mjs`, output);
  for (const cmd of [[bunExe(), `${output}.mjs`], [output]])
    expect(await run(cmd, variables)).toMatchObject({ stdout, stderr: "", exitCode: 0 });
}

const testOfMemory = test.skipIf(isASAN || !!process.env.BUN_STATIC_TARGET);
const testOfLimits = test.skipIf(
  isASAN || !!process.env.BUN_STATIC_TARGET || !Bun.which("prlimit") || totalmem() < 2 ** 33,
);
const testOfThreads = test.skipIf(!existsSync("/proc/thread-self/io"));
const [EXT4, XFS] = [0xef53, 0x58465342];
const testOfCache = test.skipIf(
  !existsSync("/proc/thread-self/io") ||
    ![EXT4, XFS].includes(statfsSync(tmpdir()).type) ||
    !Bun.semver.satisfies(release().match(/^\d+\.\d+/) + ".0", ">=6.5") ||
    /^Seccomp:\s*[12]/m.test(readFileSync("/proc/self/status", "utf8")),
);
/** Puts "file" where the loop of a server does not read it from the cache. */
const IN_TMPFS = `const inTmpfs = "/dev/shm/bun-static-" + process.pid + Math.random();
  fs.rmSync("file", { force: true }), fs.writeFileSync(inTmpfs, ""), fs.symlinkSync(inTmpfs, "file");
  process.on("exit", () => fs.unlinkSync(inTmpfs));`;
/** After this, a server counts without a client. That of the engine only ages from the next turn. */
const AGE = "await Bun.sleep(1), await Bun.sleep(1050);";
const READS_ON_LOOP = `import fs from "node:fs";
  ${IN_TMPFS}
  const readByThisThread = () => parseInt(fs.readFileSync("/proc/thread-self/io", "utf8").slice("rchar:".length));
  async function readsOnLoop(read) {
    fs.writeFileSync("file", "x".repeat(2 ** 17));
    const before = readByThisThread();
    await read();
    return readByThisThread() - before >= 2 ** 17;
  }`;

describe.concurrent.skipIf(!hasTier)("storage", () => {
  test.each(readdirSync(PROGRAMS).filter(name => /(?<!^common|^huge)\.js$/.test(name)))("%s", async name => {
    using directory = tempDir("bun-static-storage", {});
    const [source, output] = [join(PROGRAMS, name), `${directory}/main`];
    const checkpoints = readFileSync(source, "utf8").match(/\bcheckpoint\b/g)?.length ?? 1;
    const expected = await run([bunExe(), source]);
    // Only the HTTP client of Bun logs these.
    expected.stderr = expected.stderr.replace(/^Decompression error: \w+\n/gm, "");
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    // Only the second reuses memory.
    for (const flags of [["--check"], []]) {
      await build(source, output, ...flags);
      for (let at = 0; at <= checkpoints; at++) {
        const variables = at ? { ENGINE_AT: `${at}` } : { BUN_STATIC_STATS: "requests" };
        expect({ at, ...(await run([output], variables)) }).toEqual({ at, ...expected });
      }
      if (flags.length) expect(await run([output], { BUN_STATIC_STRESS: "1" })).toEqual(expected);
    }
  });

  test("an end that comes during an abort does not complete a download", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `let peer, reply;
        const socket = { data: x => void ((peer = x).setNoDelay(true), x.write("HTTP/1.1 200 OK\\r\\n" + reply)) };
        for (const tls of [undefined, ${JSON.stringify(tls)}])
          for (const isChunked of [false, true]) {
            const { port } = Bun.listen({ hostname: "127.0.0.1", port: 0, tls, socket });
            const controller = new AbortController();
            const options = { signal: AbortSignal.any([controller.signal]), tls: { rejectUnauthorized: false } };
            reply = isChunked ? "Transfer-Encoding: chunked\\r\\n\\r\\n1\\r\\na\\r\\n" : "\\r\\na";
            const written = Bun.write("file", await fetch((tls ? "https" : "http") + "://127.0.0.1:" + port, options));
            controller.signal.onabort = () => (isChunked ? peer.write("0\\r\\n\\r\\n") : peer.end());
            controller.abort();
            console.log(await written.catch(error => error.name));
          }
        process.exit();`,
    });
    await build(`${directory}/main.mjs`, `${directory}/main`);
    expect(await run([`${directory}/main`])).toMatchObject({ stdout: "AbortError\n".repeat(4), exitCode: 0 });
  });

  test("an idle program gives up the lock of a dropped statement", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `import { Database } from "bun:sqlite";
        const db = new Database(process.argv[2]);
        db.run("create table t (a); insert into t values (1), (2)");
        setImmediate(() => console.log(db.prepare("select a from t").iterate().next().done));
        setTimeout(() => db.close(), 1e6);`,
    });
    const [output, file] = [`${directory}/main`, `${directory}/data`];
    await build(`${output}.mjs`, output);
    await using idle = Bun.spawn([...(isASAN ? ["setarch", "-R"] : []), output, file], { env: bunEnv });
    await idle.stdout.getReader().read();
    const write = `new (require("bun:sqlite").Database)(process.argv[1]).run("pragma busy_timeout = 30000; delete from t")`;
    expect(await run([bunExe(), "-e", write, file])).toMatchObject({ stderr: "", exitCode: 0 });
  });

  test.each([
    ["bun:sqlite", "Database", ""],
    ["node:sqlite", "DatabaseSync", ""],
    ["node:sqlite", "DatabaseSync", "Bun.gc(true), await Bun.sleep(1);"],
  ])("so does one that waits in the engine, with %s %s %s", async (module, name, aging) => {
    await expectOutput(
      `import { ${name} as Database } from "${module}";
      const db = new Database("data");
      db.exec("create table t (a); insert into t values (1), (2)");
      async function drop() {
        const statement = db.prepare("select a from t");
        statement.iterate().next();
        ${aging}
        return typeof statement.get;
      }
      require("node:vm").runInThisContext(process.env.CODE);
      await drop();
      const write = 'new (require("bun:sqlite").Database)("data").run("pragma busy_timeout = 30000; delete from t")';
      const { exitCode } = await Bun.$\`\${process.env.BUN} -e \${write}\`.nothrow();
      console.log(exitCode, db.prepare("select a from t").all().length);`,
      "0 0\n",
      { BUN: bunExe(), CODE: "globalThis.hasEngine = Math.random()" },
    );
  });

  test("and so does a dropped connection of node:sqlite", async () => {
    await expectOutput(
      `import { DatabaseSync } from "node:sqlite";
      await Bun.$\`true\`;
      const db = new DatabaseSync("data");
      db.exec("create table t (a)");
      (() => void new DatabaseSync("data").exec("begin; insert into t values (1)"))();
      const write = 'new (require("bun:sqlite").Database)("data").run("pragma busy_timeout = 30000; delete from t")';
      console.log(await Bun.spawn([process.env.BUN, "-e", write]).exited, db.prepare("select a from t").all().length);`,
      "0 0\n",
      { BUN: bunExe(), BUN_IDLE_GC_SECONDS: "0" },
    );
  });

  test("the Blob of a descriptor has one stream in both tiers", async () => {
    await expectOutput(
      `import fs from "node:fs";
      const [inEngine, keep] = require("node:vm").runInThisContext(process.env.CODE);
      const [own, crossed] = [file => file.stream(), file => (keep(file), file.stream())];
      fs.writeFileSync("file", "abc");
      const open = () => Bun.file(fs.openSync("file"));
      for (const [first, second] of [[own, inEngine], [inEngine, own], [crossed, inEngine]])
        for (const file of [open(), new File([open()], "name"), open().slice(1)]) {
          const stream = first(file);
          const text = await stream.text();
          console.log(text, second(file) === stream, await second(file).text().catch(() => "used"));
        }
      function dropBlob() {
        const file = open();
        return (file.stream().mark = 1), keep(file);
      }
      const later = dropBlob();
      Bun.gc(true), await Bun.sleep(1), Bun.gc(true);
      console.log(later().mark, await later().text());`,
      "abc true used\nabc true used\nbc false bc\n".repeat(3) + "1 abc\n",
      { CODE: "[file => file.stream(), file => () => file.stream()]" },
    );
  });

  test("abandoned streams give up their descriptors when there are none left", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `import fs from "node:fs";
        import net from "node:net";
        const cross = process.env.CODE ? require("node:vm").runInThisContext(process.env.CODE) : () => {};
        const large = Buffer.alloc(3e6, "a");
        fs.writeFileSync("large", large), fs.writeFileSync("small", "abc");
        const fd = fs.openSync("large", "r+");
        const answer = socket => void socket.end("HTTP/1.1 204 OK\\r\\nConnection: close\\r\\n\\r\\n");
        using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: answer } });
        const { hostname, port } = server;
        async function begin(target) {
          const stream = Bun.file(target).stream();
          const reader = stream.getReader();
          const { length } = (await reader.read()).value;
          return cross(stream), { reader, length };
        }
        async function finish({ reader, length }) {
          for (let step; !(step = await reader.read()).done; ) length += step.value.length;
          return length;
        }
        const calls = {
          stream: async () => finish(await begin("large")),
          duplicate: async () => finish(await begin(fd)),
          readSync: () => fs.readFileSync("small", "utf8"),
          listSync: () => fs.readdirSync(".").length,
          read: () => Bun.file("small").text(),
          match: async () => (await Promise.all([/(q)/.test("q"), fs.promises.readFile("small"), RegExp.$1])).join(),
          append: async () => (await fs.promises.appendFile("out", large), fs.statSync("out").size),
          async overtaken() {
            const written = Bun.write("out", large.subarray(1));
            for (let n = 0; n < 500 && fs.statSync("out").size !== large.length - 1; n++) Bun.sleepSync(10);
            fs.writeFileSync("out", "newer");
            return await written, fs.statSync("out").size;
          },
          write: () => Bun.write("out", "ab"),
          copy: () => Bun.write("out", Bun.file("small")),
          writer: () => Bun.file("out").writer().end(),
          glob: () => [...new Bun.Glob("s*").scanSync()].join(),
          spawn: () => Bun.spawnSync(["/bin/sh", "-c", "exit 7"]).exitCode,
          fetch: async () => (await fetch("http://" + hostname + ":" + port)).status,
          connect: async () => (await Bun.connect({ hostname, port, socket: { data() {} } })).unref(),
          net: () => new Promise((resolve, reject) => void net.connect(port, hostname, resolve).on("error", reject).unref()),
        };
        globalThis.objects = Array.from({ length: +process.env.OBJECTS }, (_, n) => ({ n, next: [n] }));
        const inUse = await begin("large");
        await Bun.write("/dev/null", large);
        for (const name in calls) {
          const [streams, rest] = [[], []];
          while (streams.length < 100) streams.push(await begin("large"));
          try {
            for (;;) rest.push(Bun.listen({ hostname, port: 0, socket: { data() {} } }));
          } catch {}
          streams.length = 0;
          console.log(name, await calls[name]());
          for (const listener of rest) listener.stop();
        }
        console.log(await finish(inUse));
        process.exit();`,
    });
    const output = `${directory}/main`;
    await build(`${output}.mjs`, output);
    const stdout =
      "stream 3000000\nduplicate 3000000\nreadSync abc\nlistSync 2\nread abc\nmatch true,abc,q\n" +
      "append 3000000\novertaken 5\nwrite 2\ncopy 3\nwriter 0\nglob small\nspawn 7\n" +
      "fetch 204\nconnect undefined\nnet undefined\n3000000\n";
    const cmd = ["/bin/sh", "-c", 'ulimit -n 160; exec "$0"', output];
    for (const variables of [{}, { CODE: "x => typeof x" }, { CODE: "Object", OBJECTS: "2e5" }])
      expect(await run(cmd, variables)).toMatchObject({ stdout, stderr: "", exitCode: 0 });
  });

  test.skipIf(isASAN)(
    "owners that stay do not make each search for descriptors a full collection",
    async () => {
      using directory = tempDir("bun-static-storage", {});
      const output = join(String(directory), "main");
      await build(join(import.meta.dir, "scarcity/held-descriptors.mjs"), output);
      const cmd = ["/bin/sh", "-c", 'ulimit -n 200; exec "$0"', output];
      await using proc = Bun.spawn({ cmd, cwd: String(directory), env: bunEnv });
      expect(parseInt(await proc.stdout.text())).toBeLessThan(40);
      expect(await proc.exited).toBe(0);
    },
    600_000,
  );

  test("any kind of owner that was dropped gives up its descriptor for any kind of call", async () => {
    const source = join(import.meta.dir, "scarcity/descriptors.mjs");
    using directory = tempDir("bun-static-storage", {});
    const output = join(String(directory), "main");
    await build(source, output);
    const env = {
      ...bunEnv,
      UV_THREADPOOL_SIZE: "2",
      OCCUPIER:
        "for (const salt of 'ab') process.getBuiltinModule('crypto').pbkdf2('', salt, 2e9, 8, 'sha1', () => {})",
      WRITER: "Bun.file('out').writer()",
      OPENER:
        "(length, fs = process.getBuiltinModule('fs')) => { for (const fd of Array.from({ length }, () => fs.openSync('large'))) fs.closeSync(fd) }",
    };
    const calls = "open serve listen net udp watch database tree cp lookup accept".split(" ");
    const cases = ["stream", "device", "writer", "database", "child"].flatMap(kind => [
      [kind, ...calls],
      [kind, "start", "accept"],
      [kind, "busy"],
      [kind, "idle"],
    ]);
    cases.push(
      ["engine", "open"],
      ["engine", "accept"],
      ["engine", "idle"],
      ["stream", "start", "open", "grow", "open"],
    );
    cases.push(["stream", "grow", "insist"], ["engine", "occupy", "open"]);
    if (!isASAN) cases.push(["stream", "endure"], ["stream", "age"], ["writer", "grow", "approach"]);
    for (const [kind, ...uses] of cases) {
      using cwd = tempDir("bun-static-storage", {});
      const cmd = ["/bin/sh", "-c", 'ulimit -n 200; exec "$@"', "", ...(isASAN ? ["setarch", "-R"] : []), output];
      await using proc = Bun.spawn({ cmd: [...cmd, kind, ...uses], cwd: String(cwd), env, timeout: 60_000 });
      const lines: string[] = [];
      for await (const line of createInterface(Readable.from(proc.stdout)))
        if (line.startsWith("http:")) fetch(line, { keepalive: false }).catch(() => {});
        else lines.push(line);
      expect([kind, lines, await proc.exited]).toEqual([kind, [...uses, "true"], 0]);
    }
  });

  test("files that no collection would close bring one on only at the limit", async () => {
    using directory = tempDir("bun-static-storage", {});
    const output = join(String(directory), "main");
    await build(join(import.meta.dir, "scarcity/unowned-descriptors.mjs"), output);
    const IN_ENGINE = `(fs => ({
      open: () => fs.openSync("large"),
      close: fd => fs.closeSync(fd),
      handle: () => fs.promises.open("large"),
      sink: () => Bun.file("out").writer(),
      fetch: url => fetch(url),
      register(fd, owner = {}) {
        (globalThis.registry ??= new FinalizationRegistry(held => fs.closeSync(held.fd))).register(owner, { fd });
        return owner;
      },
      channel: () => void (globalThis.channel ??= process.getBuiltinModule("diagnostics_channel").channel("name")),
      port: Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(Bun.file("large")) }).port,
    }))(process.getBuiltinModule("fs"))`;
    const [without, withOwner] = ["kept EMFILE collected\n", "collected EMFILE collected\n"];
    const expected: Record<string, string> = {
      number: without,
      stream: without,
      response: without,
      numberOfEngine: without,
      responseOfEngine: without,
      handle: withOwner,
      handleOfEngine: withOwner,
      sinkAfterNumber: withOwner,
      sinkAfterCloseInEngine: withOwner,
      registered: withOwner,
      registeredInEngine: withOwner,
      besideRequest: withOwner,
      besideChannel: without,
      sinkBetweenSamples: withOwner,
    };
    const found: Record<string, string> = {};
    await Promise.all(
      Object.keys(expected).map(async kind => {
        // A search is due within a second.
        const time = expected[kind] === without ? "1500" : "30000";
        const limit = kind === "sinkBetweenSamples" ? 1024 : 200;
        const cmd = ["/bin/sh", "-c", `ulimit -n ${limit}; exec "$0" "$@"`, output, kind, time];
        const { stdout, stderr } = await run(cmd, { IN_ENGINE });
        found[kind] = stdout + stderr;
      }),
    );
    expect(found).toEqual(expected);
  });

  test("a file that a thread could not open gets a descriptor that has been closed before its reply", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `import fs from "node:fs";
        import net from "node:net";
        import { promisify } from "node:util";
        if (process.env.CODE) require("node:vm").runInThisContext(process.env.CODE);
        // A server leaves its files to threads.
        await new Promise(resolve => net.createServer().unref().listen(0, "127.0.0.1", resolve));
        await fs.promises.writeFile("file", "text");
        const taken = [];
        for (const frees of [true, false])
          for (const call of [promisify(fs.open), fs.promises.readFile, path => Bun.file(path).text()]) {
            try {
              while (true) taken.push(fs.openSync("/dev/null"));
            } catch {}
            const result = call("file").then(() => "done", error => error.code);
            // Like a collection, it keeps the loop from its closes.
            Bun.sleepSync(100);
            if (frees) fs.closeSync(taken.pop());
            console.log(await result);
          }`,
    });
    const output = join(String(directory), "main");
    await build(`${output}.mjs`, output);
    const stdout = "done\ndone\ndone\nEMFILE\nEMFILE\nEMFILE\n";
    for (const variables of [{}, { CODE: "Bun.version" }])
      expect(await run(["/bin/sh", "-c", 'ulimit -n 100; exec "$0"', output], variables)).toMatchObject({
        stdout,
        stderr: "",
        exitCode: 0,
      });
  });

  test("a relative path gets no second try in another directory", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `import fs from "node:fs";
        import { resolve } from "node:path";
        const chdir = process.env.CODE ? require("node:vm").runInThisContext(process.env.CODE) : to => process.chdir(to);
        for (const name of "ab") (fs.mkdirSync(name), await fs.promises.writeFile(name + "/file", name));
        await fs.promises.copyFile("a/file", "a/copy");
        chdir("a");
        for (const path of ["file", Buffer.from("file"), resolve("file"), Buffer.from(resolve("file"))]) {
          const taken = [];
          try {
            while (true) taken.push(fs.openSync("/dev/null"));
          } catch {}
          const result = fs.promises.readFile(path, "utf8").catch(error => error.code);
          Bun.sleepSync(100);
          chdir("../b");
          for (const fd of taken) fs.closeSync(fd);
          console.log(await result);
          chdir("../a");
        }`,
    });
    const output = join(String(directory), "main");
    await build(`${output}.mjs`, output);
    for (const variables of [{}, { CODE: "Bun.version, to => process.chdir(to)" }])
      expect(await run(["/bin/sh", "-c", 'ulimit -n 100; exec "$0"', output], variables)).toMatchObject({
        stdout: "EMFILE\nEMFILE\na\na\n",
        stderr: "",
        exitCode: 0,
      });
  });

  test("a form's file without a name has none in the engine", async () => {
    await expectOutput(
      `const form = new FormData();
      form.set("a", Bun.file(require("node:fs").openSync("file", "w+")));
      console.log(require("node:vm").runInThisContext(process.env.CODE)(form.get("a")));`,
      "undefined\n",
      { CODE: "file => typeof file.name" },
    );
  });

  test("an element of Array.prototype that a query cannot see gets a warning", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `const query = new Bun.SQL(":memory:").unsafe("select ?1 a, ?2 b, ?3 c", ["a", , "c"]);
        Array.prototype[process.env.INDEX] = "b";
        await query;`,
    });
    const output = `${directory}/main`;
    await build(`${output}.mjs`, output);
    const stderr = expect.stringContaining("does not see a new element of Array.prototype");
    expect(await run([output], { INDEX: "1" })).toMatchObject({ stderr, exitCode: 0 });
    expect(await run([output], { INDEX: "2" })).toMatchObject({ stderr: "", exitCode: 0 });
  });

  test("a pipe's bytes move only once if there is no descriptor to wait with", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `import fs from "node:fs";
        const { WAY } = process.env;
        const { O_RDWR, O_WRONLY, O_NONBLOCK } = fs.constants;
        const isRead = WAY !== "many";
        Bun.spawnSync(["mkfifo", "pipe"]);
        const script = "(for n in 1 2 3 4 5; do sleep 0.1; head -c 4096; done; cat) < pipe | wc -c";
        const child = isRead && Bun.spawn(["/bin/sh", "-c", script], { stdout: "inherit" });
        await Bun.write("/dev/null", Buffer.alloc(3e6));
        const mode = isRead ? O_WRONLY : O_RDWR;
        const all = [fs.openSync("pipe", mode), fs.openSync("pipe", mode | O_NONBLOCK)];
        const write = () => Bun.write(Bun.file(all[1]), Buffer.alloc(1e6));
        const first = WAY === "second" && write();
        if (first) await Bun.sleep(50);
        try {
          for (;;) all.push(fs.openSync("/dev/null"));
        } catch {}
        if (!isRead) {
          for (let n = 0; n < 40; n++) write();
          await Bun.sleep(200);
          // There is still a thread for this.
          await new Promise(resolve => fs.fsync(all[2], resolve));
          console.log("synced"), process.exit();
        }
        console.log(await write());
        await first;
        all.forEach(fd => fs.closeSync(fd));
        await child.exited;`,
    });
    const output = `${directory}/main`;
    await build(`${output}.mjs`, output);
    const cmd = ["/bin/sh", "-c", 'ulimit -n 160; exec "$0"', output];
    expect(await Promise.all(["many", "write", "second"].map(WAY => run(cmd, { WAY })))).toMatchObject(
      ["synced\n", "1000000\n1000000\n", "1000000\n2000000\n"].map(stdout => ({ stdout, stderr: "", exitCode: 0 })),
    );
  });

  test("both tiers remember the same size of a Bun.file", async () => {
    await expectOutput(
      `import fs from "node:fs";
      const [sizeInEngine, writeInEngine] = require("node:vm").runInThisContext(process.env.CODE);
      const streamed = async file => Buffer.concat(await Array.fromAsync(file.stream())).toString();
      const fresh = () => (fs.writeFileSync("file", "abc"), Bun.file("file"));
      let file = fresh();
      file.size, await writeInEngine(file, "abcdef");
      console.log(await streamed(file), await file.slice(1).text(), file.size);
      file = fresh();
      sizeInEngine(file), await Bun.write(file, "abcdef");
      console.log(sizeInEngine(file));
      file = fresh();
      sizeInEngine(file), fs.writeFileSync("file", "abcdef");
      console.log(await streamed(file), file.size);`,
      "abcdef bcdef 6\n6\nabc 3\n",
      { CODE: "[file => file.size, (file, text) => Bun.write(file, text)]" },
    );
  });

  test("the engine's Bun.write leaves its destination alone if a static stream has failed or reads it", async () => {
    await expectOutput(
      `import fs from "node:fs";
      const write = require("node:vm").runInThisContext(process.env.CODE);
      fs.writeFileSync("file", Buffer.alloc(3e6));
      const begun = Bun.file("file").stream();
      const unreadable = Bun.file(fs.openSync("other", "w")).stream();
      for (const stream of [begun, unreadable]) stream.getReader().releaseLock();
      await new Promise(setImmediate);
      for (const stream of [begun, unreadable]) console.log(await write(stream), fs.statSync("file").size);`,
      "ERR_INVALID_STATE 3000000\nEBADF 3000000\n",
      { CODE: "stream => Bun.write('file', stream).catch(error => error.code)" },
    );
  });

  test("a Bun.file shares what it has seen with its copies in the engine", async () => {
    await expectOutput(
      `import fs from "node:fs";
      const exists = require("node:vm").runInThisContext(process.env.CODE);
      fs.writeFileSync("file", "abc");
      const [a, b] = [Bun.file("file"), Bun.file("file")];
      const copy = new Blob([b]);
      await exists(new Blob([a]));
      fs.unlinkSync("file");
      console.log(await a.exists(), a.size, await exists(copy));
      fs.writeFileSync("file", "abc"), b.size, fs.unlinkSync("file");
      console.log(await exists(copy));
      const cloned = Bun.file("file");
      fs.writeFileSync("file", "abc"), new Response(cloned.stream()).clone(), fs.unlinkSync("file");
      console.log(cloned.size);`,
      "true 3 false\ntrue\n3\n",
      { CODE: "file => file.exists()" },
    );
  });

  test("a Bun.file remembers the time of what it has read, and nothing else", async () => {
    await expectOutput(
      `import fs from "node:fs";
      async function read() {
        for (const size of [3, 3e6]) for (const target of [() => "file", () => fs.openSync("file")]) {
          fs.writeFileSync("file", Buffer.alloc(size)), fs.utimesSync("file", 5, 5.25), fs.readFileSync("file");
          const file = Bun.file(target());
          await file.bytes();
          fs.writeFileSync("file", "a");
          console.log(file.lastModified, fs.writeFileSync("file", "ab") ?? file.size);
        }
        const file = Bun.file("file");
        await file.text(), file.lastModified, fs.unlinkSync("file");
        console.log(await file.exists());
      }
      await read();
      using server = Bun.serve({ port: 0, fetch: async () => new Response(await read()) });
      await fetch(server.url);`,
      `${"5250 2\n".repeat(4)}false\n`.repeat(2),
    );
  });

  test("an empty slice crosses with its store", async () => {
    await expectOutput(`console.log((await new Bun.Archive(new Blob(["abc"]).slice(1, 1)).bytes()).length);`, "0\n");
  });

  test("the end of a missing file limits a copy to it", async () => {
    await expectOutput(
      `await Bun.write("from", "abcd");
      console.log(await Bun.write(Bun.file("to").slice(-2), Bun.file("from")));`,
      "2\n",
    );
  });

  testOfLimits("SQLite refuses a text that is too long as UTF-8", () =>
    expectOutput(
      `import { Database } from "bun:sqlite";
      const [db, text] = [new Database(":memory:"), "\\u3042".repeat(72e7 + process.argv.length)];
      db.function("long", () => text);
      for (const [sql, ...values] of [["select ?", text], ["select long()"]])
        try {
          db.query(sql).get(...values);
        } catch (error) {
          console.log(error.name, error.message);
        }
      console.log(db.query("select ?").values("short").join());`,
      "RangeError Out of memory\nRangeError Out of memory\nshort\n",
    ),
  );

  testOfLimits("a Blob that only the engine has room for is written without a copy", async () => {
    await expectOutput(
      `const blob = new Blob([...Array(600).fill(Buffer.alloc(2 ** 20, "a")), "end"]);
      const before = process.resourceUsage().maxRSS;
      console.log(await Bun.write("new/file", blob), await Bun.file("new/file").slice(-4).text());
      console.log(process.resourceUsage().maxRSS - before < 4e5);`,
      "629145603 aend\ntrue\n",
    );
  });

  test.skipIf(isASAN || !Bun.which("cc"))("a regular file is read again after EAGAIN", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": "console.log(await Bun.file(process.argv[2]).text())",
      file: "hello",
    });
    const [output, file, supervisor] = ["main", "file", "supervisor"].map(name => `${directory}/${name}`);
    const source = join(import.meta.dir, "../../../test/js/bun/io/fail-nth-read.c");
    expect(await run(["cc", "-o", supervisor, source])).toMatchObject({ exitCode: 0 });
    await build(`${output}.mjs`, output);
    const [nth, EAGAIN] = ["1", "11"];
    expect(await run([supervisor, file, nth, EAGAIN, "--", output, file])).toMatchObject({
      stdout: "hello\n",
      exitCode: 0,
    });
  });

  test("an empty buffer is no path", async () => {
    await expectOutput(
      `import fs from "node:fs/promises";
      console.log(await fs.rm(Buffer.alloc(0), { force: true }).catch(error => error.code));`,
      "ERR_INVALID_ARG_TYPE\n",
    );
  });

  test("a getter changes the bytes of an earlier argument", async () => {
    await expectOutput(
      `import fs from "node:fs";
      let bytes;
      function fresh(options = { maxByteLength: 3 }) {
        bytes = new Uint8Array(new ArrayBuffer(3, options));
        return (bytes.set([97, 98, 99]), bytes);
      }
      const options = { get flag() { return (bytes.buffer.resize(2), "w"); } };
      const listWith = ([change, options]) => Object.defineProperty([fresh(options)], 1, { get: () => (change(), Buffer.from("z")) });
      const show = () => console.log(fs.readFileSync("abc", "utf8"));
      fs.writeFileSync(fresh(), "path", options), show();
      fs.writeFileSync("abc", fresh(), options), show();
      for (const change of [[() => bytes.buffer.resize(1)], [() => bytes.buffer.transfer(), {}]]) {
        fs.writevSync(fs.openSync("abc", "w"), listWith(change)), show();
        await Bun.write("abc", listWith(change)), show();
      }`,
      "path\nab\naz\nabcz\nz\nabcz\n",
    );
  });

  test.skipIf(!Bun.which("mkfifo"))("writeFile of an iterable waits for room in a pipe", async () => {
    await expectOutput(
      `import fs from "node:fs";
      Bun.spawnSync(["mkfifo", "pipe"]);
      const fd = fs.openSync("pipe", fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
      const written = fs.promises.writeFile(fd, [Buffer.alloc(1e6), "end"]);
      const reader = Bun.spawn(["sh", "-c", "head -c 1000003 pipe | tail -c 3"], { stderr: "ignore" });
      await written;
      console.log(await reader.stdout.text());`,
      "end\n",
    );
  });

  test("writeFile of a small stream rejects on a full disk", async () => {
    await expectOutput(
      `import fs from "node:fs";
      import { Readable } from "node:stream";
      fs.writeFileSync("file", "abc");
      for (let n = 0; n < 2; n++) {
        for (const make of [() => Bun.file("file").stream(), () => Readable.from(["a", "b"])])
          console.log(await fs.promises.writeFile("/dev/full", make()).catch(error => error.code));
        require("node:vm").runInThisContext(process.env.CODE);
      }`,
      "ENOSPC\n".repeat(4),
      { CODE: "1" },
    );
  });

  test("an embedded file can be used after it has crossed", async () => {
    using assets = tempDir("bun-static-storage", { "a.txt": "abcdef" });
    await expectOutput(
      `import path from ${JSON.stringify(`${assets}/a.txt`)} with { type: "file" };
      for (const name of [path, require("node:path").relative(".", path)]) for (const n of [0, 1]) {
        const file = Bun.file(name);
        const slice = file.slice(0, 5);
        URL.createObjectURL([file, slice][n]);
        console.log(file.size, await file.exists(), await slice.exists(), await file.slice(-50).text());
      }`,
      "6 true true abcdef\n".repeat(4),
    );
  });

  test("an exported connection keeps its lock", async () => {
    await expectOutput(
      `import { Database } from "bun:sqlite";
      const locked = db => (db.run("begin exclusive"), db);
      export const kept = locked(new Database("file"));
      setTimeout(() => Bun.gc(true), 1);
      setTimeout(() => Bun.gc(true), 20);
      setTimeout(() => {
        try {
          Bun.gc(true), locked(new Database("file"));
        } catch (error) {
          console.log(error.code);
        }
      }, 40);`,
      "SQLITE_BUSY\n",
      {},
      "parts",
    );
  });

  const LOCALE_FILES = "/usr/lib/locale/C.utf8";
  test.skipIf(!existsSync(LOCALE_FILES)).each(["inference", "parts"])(
    "the default locale follows setlocale without %s",
    async without => {
      using locales = tempDir("bun-static-storage", {});
      symlinkSync(LOCALE_FILES, `${locales}/tr_TR`);
      await expectOutput(
        `import { dlopen } from "bun:ffi";
      const { setlocale } = dlopen("libc.so.6", { setlocale: { args: ["int", "ptr"], returns: "ptr" } }).symbols;
      const LC_CTYPE = 0;
      const one = +!!setlocale(LC_CTYPE, Buffer.from("tr_TR\\0"));
      const date = new Date(1e12 * one);
      console.log(new Intl.DateTimeFormat().resolvedOptions().locale, new Intl.NumberFormat("xx").format(1234.5 * one));
      console.log((1234 * one).toLocaleString(), (0.5 * one).toLocaleString(), (1234 * one).toLocaleString("en"));
      console.log(date.toLocaleDateString(), date.toTimeString());
      console.log(new Intl.DisplayNames(undefined, { type: "region" }).of("JP"));
      console.log("i".repeat(one).toLocaleUpperCase(), "ça".repeat(one).localeCompare("cb"), new Intl.Collator().compare("ça", "cb"));`,
        "tr-TR 1.234,5\n1.234 0,5 1,234\n9.9.2001 01:46:40 GMT+0000 (Eş Güdümlü Evrensel Zaman)\nJaponya\nİ 1 1\n",
        { LOCPATH: `${locales}` },
        without,
      );
    },
  );

  test.skipIf(isASAN || !Bun.which("cc"))("calls on a slow disk go to threads", async () => {
    using directory = tempDir("bun-static-storage", {
      // Only the main thread asks this, before each call that it might make itself.
      "slow.c": `#define _GNU_SOURCE
        #include <dlfcn.h>
        #include <stdio.h>
        #include <sys/syscall.h>
        #include <time.h>
        enum { DONT_SYNC = 0x4000 };
        long syscall(long n, long a, long b, long c, long d, long e, long f) {
          static long (*real)(long, ...);
          if (!real) real = dlsym(RTLD_NEXT, "syscall");
          if (n == SYS_statx && c & DONT_SYNC) fputc('.', stderr), nanosleep(&(struct timespec) { 0, 1000000 }, 0);
          return real(n, a, b, c, d, e, f);
        }`,
      "main.mjs": `import { readFile, writeFile } from "node:fs/promises";
        await writeFile("file", Buffer.alloc(+process.argv[2]));
        async function read() {
          for (let n = 0; n < 100; n++) await readFile("file");
        }
        await Promise.all([read(), read(), read(), read()]);`,
    });
    const [output, LD_PRELOAD] = [`${directory}/main`, `${directory}/slow.so`];
    expect(await run(["cc", "-shared", "-fPIC", `${directory}/slow.c`, "-o", LD_PRELOAD, "-ldl"])).toMatchObject({
      exitCode: 0,
    });
    await build(`${output}.mjs`, output, ...INLINE);
    for (const size of [10, 2 ** 20 + 1]) {
      const { stderr, exitCode } = await run([output, `${size}`], { LD_PRELOAD });
      expect(stderr.length).toBeWithin(1, 200);
      expect(exitCode).toBe(0);
    }
  });

  test.each([
    ["a collection is asked for", 50, "Bun.gc(true)"],
    ["there are thousands", 16000, "Bun.isStandaloneExecutable || Bun.gc(true)"],
  ])("lost FileHandles are closed once %s", (_, count, collect) =>
    expectOutput(
      `import fs from "node:fs";
      let errors = 0;
      process.on("uncaughtException", error => (errors += error.code === "ERR_INVALID_STATE"));
      for (let n = 0; n < ${count}; n++) await fs.promises.open(".");
      for (let n = 0; n < 500 && !errors; n++, await Bun.sleep(10)) ${collect};
      console.log(errors > 0);`,
      "true\n",
    ),
  );

  const INPUT = `import { once } from "node:events";
    import { stat } from "node:fs/promises";
    import net from "node:net";
    const server = net.createServer().listen("socket");
    const reader = net.connect("socket");
    const [writer] = await once(server, "connection");
    server.close();
    await Bun.sleep(1);`;
  test.each([
    ["input", 'once(reader, "data")', 'writer.write("a")', 18],
    ["a signal", 'once(process, "SIGUSR2")', 'process.kill(process.pid, "SIGUSR2")', 0],
  ])("a chain of calls does not run far ahead of %s", (_, receive, send, most) =>
    expectOutput(
      `${INPUT}
      let late = 0;
      for (let round = 0; round < 50; round++) {
        await stat("."), await stat(".");
        let [count, isThere] = [0, false];
        ${receive}.then(() => (isThere = true)), ${send};
        while ((await stat("."), !isThere)) count++;
        late += count > ${most};
      }
      console.log(late), process.exit();`,
      "0\n",
    ),
  );

  test("beside the engine, a chain of calls does not make timeouts ever later", () =>
    expectOutput(
      `import { stat } from "node:fs/promises";
      new Function("/* bun:jsc */")();
      let most = 0;
      for (let round = 0; round < 100; round++) {
        let [count, hasFired] = [0, false];
        setTimeout(() => (hasFired = true), 1), Bun.sleepSync(2);
        while ((await stat("."), !hasFired)) most = Math.max(most, ++count);
      }
      console.log(most < 30 || most);`,
      "true\n",
    ));

  test("the immediate that follows a call comes before input", () =>
    expectOutput(
      `${INPUT}
      const winners = new Set();
      for (let round = 0; round < 20; round++) {
        await stat("."), await stat(".");
        const both = [once(reader, "data"), new Promise(done => setImmediate(done, "immediate"))];
        writer.write("input"), Bun.sleepSync(1);
        winners.add("" + (await Promise.race(both))), await Promise.all(both);
      }
      console.log(...winners), process.exit();`,
      "immediate\n",
    ));

  test("immediates that messages clear do not keep a chain of calls from its timeouts", () =>
    expectOutput(
      `import { stat } from "node:fs/promises";
      const { port1, port2 } = new MessageChannel();
      let [immediate, hasFired] = [undefined, false];
      port2.onmessage = () => (clearImmediate(immediate), port1.postMessage(0));
      port1.postMessage(0);
      for (let n = 0; n < 200 && !hasFired; n++) {
        await stat(".");
        immediate = setImmediate(() => {});
        if (n === 20) setTimeout(() => (hasFired = true), 1), Bun.sleepSync(2);
      }
      console.log(hasFired), process.exit();`,
      "true\n",
    ));

  test("the last immediate after a call is followed by the timeouts that are due", () =>
    expectOutput(
      `import { stat } from "node:fs";
      stat(".", () => {
        setTimeout(console.log, 1, "timeout").unref(), setTimeout(console.log, 1e6, "never").unref();
        setImmediate(console.log, "immediate"), Bun.sleepSync(3);
      });`,
      "immediate\ntimeout\n",
    ));

  test("a signal to itself comes before the immediates of a call, and does not revive the loop", () =>
    expectOutput(
      `import { stat } from "node:fs";
      const send = () => process.kill(process.pid, "SIGUSR2");
      process.on("SIGUSR2", () => console.log("signal")).once("beforeExit", send);
      const next = () => stat(".", () => (setImmediate(console.log, "second"), send(), stat(".", () => {})));
      stat(".", () => (setImmediate(() => (console.log("first"), next())), send()));`,
      "signal\nfirst\nsignal\nsecond\n",
    ));

  test("a collection does not revive the loop for a FileHandle that was closed", () =>
    expectOutput(
      `import { open } from "node:fs/promises";
      await (await open(".")).close();
      let count = 0;
      process.on("beforeExit", () => count++ < 3 && Bun.gc(true));
      process.on("exit", () => console.log(count));`,
      "1\n",
    ));

  test("reads that wait hold no thread, even if their descriptor is closed", () =>
    expectOutput(
      `import fs from "node:fs";
      Bun.spawnSync(["mkfifo", "fifo"]);
      for (let n = 0; n < 200; n++) {
        const fd = fs.openSync("fifo", fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
        Bun.file(fd).text().catch(() => {});
        await fs.promises.readdir(".", { recursive: true });
        await Bun.sleep(1);
        if (n < 50) fs.closeSync(fd);
      }
      console.log(fs.readdirSync("/proc/self/task").length < 100);
      process.exit();`,
      "true\n",
      { UV_THREADPOOL_SIZE: "8" },
    ));

  // The limit does not hold for root.
  const testOfLimit = test.skipIf(!Bun.which("prlimit") || process.getuid?.() === 0);
  testOfLimit.each([0, 1])(
    "reads and writes wait when no thread can be started, and the pool has %d",
    async threads => {
      using directory = tempDir("bun-static-storage", {
        "main.mjs": `import fs from "node:fs";
      const names = Array.from({ length: 100 }, (_, n) => "fifo" + n);
      Bun.spawnSync(["mkfifo", ...names]);
      const fds = names.map(name => fs.openSync(name, "r+"));
      if (${threads}) await fs.promises.readdir(".", { recursive: true });
      console.log(Bun.spawnSync(["prlimit", "--nproc=1", "--pid=" + process.pid]).exitCode);
      const reads = fds.map(fd => Bun.file(fd).slice(0, 2).text());
      for (const piece of "ab") {
        await fs.promises.readdir(".", { recursive: true });
        await Bun.sleep(1);
        fs.writeSync(fds.at(-1), piece);
      }
      console.log(await reads.pop());
      for (const fd of fds) fs.writeSync(fd, "cd");
      console.log(...new Set(await Promise.all(reads)));
      const pairs = names.slice(0, 4).flatMap((name, n) => {
        const writer = Bun.file(fs.openSync(name, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK));
        const write = () => Bun.write(writer, Buffer.alloc(1e6));
        return [Bun.file(fds[n]).slice(0, 2e6).bytes().then(bytes => bytes.length), write(), write()];
      });
      console.log(...new Set(await Promise.all(pairs)));`,
      });
      await build(`${directory}/main.mjs`, `${directory}/main`);
      const stdout = "0\nab\ncd\n2000000 1000000\n";
      expect(await run(["timeout", "30", `${directory}/main`])).toMatchObject({ stdout, stderr: "", exitCode: 0 });
    },
  );

  // It collects in malloc, which the loop may call with the lock of the pool.
  testOfLimit("and so they do under the inspector", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `import fs from "node:fs";
      const names = Array.from({ length: 100 }, (_, n) => "fifo" + n);
      Bun.spawnSync(["mkfifo", ...names]);
      const fds = names.map(name => fs.openSync(name, "r+"));
      Bun.spawnSync(["prlimit", "--nproc=1", "--pid=" + process.pid]);
      const reads = fds.map(fd => Bun.file(fd).slice(0, 2).text());
      for (let n = 0; n < 20; n++) await fs.promises.readdir(".", { recursive: true }), await Bun.sleep(1);
      for (const fd of fds) fs.writeSync(fd, "cd");
      console.log(...new Set(await Promise.all(reads)));`,
    });
    const [cli, exe, env] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`, { BUN_STATIC_INSPECT: "2" }];
    await run([bunExe(), cli, exe + ".mjs", "-o", exe, "--without", "inference"], env);
    expect(await run(["timeout", "30", exe], env)).toMatchObject({ stdout: "cd\n", stderr: "", exitCode: 0 });
  });

  test("several writes wait for one descriptor", () =>
    expectOutput(
      `import fs from "node:fs";
      Bun.spawnSync(["mkfifo", "fifo"]);
      const [reader, writer] = [0, fs.constants.O_WRONLY].map(flags => fs.openSync("fifo", flags | fs.constants.O_NONBLOCK));
      const writes = [1, 2, 3].map(() => Bun.write(Bun.file(writer), Buffer.alloc(1e6)));
      await Bun.sleep(20);
      let size = 0;
      const counts = Promise.all(writes).finally(() => fs.closeSync(writer));
      for await (const chunk of Bun.file(reader).stream()) size += chunk.length;
      console.log(size, ...(await counts));`,
      "3000000 1000000 1000000 1000000\n",
    ));

  test("a FileHandle is transferred to a Worker", () =>
    expectOutput(
      `import { once } from "node:events";
      import { open } from "node:fs/promises";
      import { Worker } from "node:worker_threads";
      await Bun.write("file", "text");
      const code = "const t = require('worker_threads'), { handle } = t.workerData; handle.readFile('utf8').then(x => (handle.close(), t.parentPort.postMessage(x)))";
      for (const Class of [Worker, class extends Worker {}]) {
        const handle = await open("file");
        const start = other => new Class(code, { eval: true, workerData: { handle, other }, transferList: [handle] });
        await Promise.try(start, Symbol()).catch(error => console.log(error.name, handle.fd > 0));
        const busy = handle.stat();
        await Promise.try(start).catch(error => console.log(error.name, handle.fd > 0));
        await busy;
        console.log(...(await once(start(), "message")), handle.fd);
      }`,
      "DataCloneError true\nDataCloneError true\ntext -1\n".repeat(2),
    ));

  test("a Bun.ModuleGraph cancels its read of a FIFO", () =>
    expectOutput(
      `import { openSync } from "node:fs";
      Bun.spawnSync(["mkfifo", "fifo"]);
      const graph = new Bun.ModuleGraph();
      graph.run(() => void Bun.file(openSync("fifo", "r+")).text());
      await Bun.sleep(1);
      graph.dispose();`,
      "",
    ));

  test("a write copies no more of the engine's bytes than it writes", () =>
    expectOutput(
      `import fs from "node:fs";
      const view = new Function("/* bun:jsc */ return new Uint16Array(new ArrayBuffer(2 ** 28), 2)")();
      view.set([0x6261, 0x6463, 0x6665]);
      const before = process.resourceUsage().maxRSS;
      fs.writeSync(1, view, 1, 2);
      await new Promise(resolve => fs.write(1, view, 3, 3, null, resolve));
      for (const [from, count] of [[-1, 1], [1, -1], [view.byteLength, 1]])
        await Promise.try(fs.writeSync, 1, view, from, count).catch(error => console.log("", error.code));
      console.log(process.resourceUsage().maxRSS - before < 2 ** 16);`,
      "bcdef" + " ERR_OUT_OF_RANGE\n".repeat(3) + "true\n",
    ));

  test("a Map makes no empty zip archive", () =>
    expectOutput(
      `const map = new Map([["a", "b"]]);
      for (const data of [map, new Proxy(map, {}), new Set("a"), {}, new Proxy({}, {}), new (class {})(), { __proto__: null }])
        console.log(await Promise.try(() => !!new Bun.Archive(data, { format: "zip" })).catch(error => error.name));`,
      "TypeError\n".repeat(3) + "true\n".repeat(4),
    ));

  test.skipIf(!Bun.which("prlimit"))("a write to a FileSink that fails part way only loses its own bytes", () =>
    expectOutput(
      `const limit = size => Bun.spawnSync(["prlimit", "--pid=" + process.pid, "--fsize=" + size + ":"]);
      const sink = Bun.file("file").writer();
      limit(4);
      sink.write("0123456789");
      const failed = sink.write("x".repeat(40000));
      limit("unlimited");
      sink.end();
      console.log(await failed.catch(error => error.code), await Bun.file("file").text());`,
      "EFBIG 0123456789\n",
    ),
  );

  test.skipIf(isASAN || !Bun.which("cc"))("errors that Node.js has no name for", async () => {
    using directory = tempDir("bun-static-storage", {
      "fail.c": "#include <errno.h>\nint fsync(int fd) { return errno = fd, -1; }",
    });
    const LD_PRELOAD = `${directory}/fail.so`;
    expect(await run(["cc", "-shared", "-fPIC", `${directory}/fail.c`, "-o", LD_PRELOAD])).toMatchObject({
      exitCode: 0,
    });
    await expectOutput(
      `import { fsyncSync } from "node:fs";
      for (const errno of [117, 524]) await Promise.try(fsyncSync, errno).catch(error => console.log(error.code));`,
      "EUCLEAN\nEUNKNOWN\n",
      { LD_PRELOAD },
    );
  });

  test.each([
    ["collation-identical", `["b", "a"].sort(new Intl.Collator("en").compare).join()`, "b,a\n"],
    ["zone-aliases", "new Date(1.72e12).getTimezoneOffset()", "-270\n"],
  ])("ICU_DATA has %s", async (name, value, stdout) => {
    const all = readFileSync(join(import.meta.dir, "../../../test/js/web/intl/intl-golden/data-files.json.gz"));
    const files = Object.entries<string>(JSON.parse(Buffer.from(Bun.gunzipSync(all)).toString())[name]);
    using data = tempDir(
      "bun-static-storage",
      Object.fromEntries(files.map(([path, text]) => [path, Buffer.from(text, "base64")])),
    );
    await expectOutput(`console.log(${value});`, stdout, { ICU_DATA: `${data}`, TZ: "Europe/Paris" });
  });

  testOfThreads("the loop reads a file with one call", () =>
    expectOutput(
      `import fs from "node:fs";
      const reads = () => parseInt(fs.readFileSync("/proc/self/io", "utf8").split("syscr:")[1]);
      const text = "aé".repeat(5000);
      fs.writeFileSync("file", text);
      let least = Bun.isStandaloneExecutable ? Infinity : 1;
      // A slow call sends the next ones to threads.
      for (let n = 0; n < 100 && least > 1; n++, await Bun.sleep(20)) {
        const [first, second] = [reads(), reads()];
        if ((await fs.promises.readFile("file", "utf8")) !== text) console.log("wrong");
        least = Math.min(least, reads() - second - (second - first));
      }
      console.log(least);`,
      "1\n",
    ),
  );

  testOfThreads("calls go to threads while a server listens", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `import { once } from "node:events";
        import fs from "node:fs";
        import http from "node:http";
        import net from "node:net";
        ${IN_TMPFS}
        const bytes = Buffer.alloc(2 ** 18);
        function movedByThisThread() {
          const [read, written] = fs.readFileSync("/proc/thread-self/io", "utf8").match(/[0-9]+/g);
          return +read + +written;
        }
        // Not through the link, which always takes a thread on a machine with a remote mount.
        async function usesLoop() {
          const before = movedByThisThread();
          await fs.promises.writeFile(inTmpfs, bytes);
          await new Promise(resolve => fs.readFile(inTmpfs, resolve));
          await Bun.write(inTmpfs, bytes);
          await Bun.file(inTmpfs).bytes();
          return movedByThisThread() - before >= bytes.length;
        }
        // A slow call also sends the next ones to threads, for up to five seconds.
        async function returnsToLoop() {
          for (const end = performance.now() + 30e3; performance.now() < end; ) if (await usesLoop()) return true;
          return false;
        }
        const place = { port: 0, hostname: "127.0.0.1" };
        const fetch = () => new Response();
        async function ofNode(server) {
          await once(server.listen(0, place.hostname), "listening");
          return { stop: () => server.close() };
        }
        const listen = {
          serve: () => Bun.serve({ ...place, fetch }),
          listen: () => Bun.listen({ ...place, socket: { data() {} } }),
          http: () => ofNode(http.createServer()),
          net: () => ofNode(net.createServer()),
          engine: () => Bun.serve({ ...place, fetch, http2: true }),
        }[process.argv[2]];
        const seen = { before: await returnsToLoop() };
        const [first, second] = [await listen(), await listen()];
        ${AGE}
        seen.withTwo = await usesLoop();
        first.stop(), first.stop();
        seen.withOne = await usesLoop();
        second.stop();
        console.log(JSON.stringify({ ...seen, after: await returnsToLoop() }));`,
    });
    const output = `${directory}/main`;
    await build(`${output}.mjs`, output, ...INLINE);
    const stdout = JSON.stringify({ before: true, withTwo: false, withOne: false, after: true }) + "\n";
    for (const kind of ["serve", "listen", "http", "net", "engine"]) {
      const result = await run([output, kind], { BUN_STATIC_STATS: "requests" });
      expect({ kind, ...result }).toMatchObject({ kind, stdout, exitCode: 0 });
      expect(result.stderr !== "").toBe(kind === "engine");
    }
  });

  testOfThreads("a new server counts while a client waits, or after a second", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `${READS_ON_LOOP}
        import { once } from "node:events";
        import { readFile } from "node:fs/promises";
        import http from "node:http";
        import net from "node:net";
        const usesLoop = () => readsOnLoop(() => readFile(inTmpfs));
        let count = 0;
        function ofBun(unix) {
          if (process.argv[2] === "listen") return Bun.listen({ unix, socket: { data() {} } });
          return Bun.serve({ unix, fetch: () => new Response(), ...(process.argv[2] === "engine" && { http2: true }) });
        }
        async function listen() {
          const [path, module] = ["socket" + count++, { net, http }[process.argv[2]]];
          const server = module?.createServer().listen(path) ?? ofBun(path);
          if (module) await once(server, "listening");
          return { path, unref: () => server.unref(), stop: () => (module ? server.close() : server.stop()) };
        }
        // A slow machine may miss the second, and a slow call sends the next ones to threads.
        async function listenOnLoop() {
          for (const end = performance.now() + 30e3; performance.now() < end; ) {
            const server = await listen();
            if (await usesLoop()) return server;
            server.stop();
          }
          console.log("a new server always counts"), process.exit();
        }
        const visit = ({ path }) => net.connect(path).on("error", () => {}).resume().end();
        const steps = {
          // The loop gets no turn to accept it.
          async queued(server) {
            visit(server);
            await new Promise(process.nextTick);
            Bun.sleepSync(50);
          },
          old: () => Bun.sleepSync(1050),
        };
        for (const [name, step] of Object.entries(steps)) {
          const server = await listenOnLoop();
          await step(server);
          const [alone, other] = [await usesLoop(), await listen()];
          console.log(name, alone || (name === "old" && (await usesLoop())));
          other.stop(), server.unref();
        }`,
    });
    const output = `${directory}/main`;
    await build(`${output}.mjs`, output, ...INLINE);
    for (const kind of ["net", "http", "listen", "serve", "engine"]) {
      const result = await run([output, kind], { BUN_STATIC_STATS: "requests" });
      expect({ kind, ...result }).toMatchObject({ kind, stdout: "queued false\nold false\n", exitCode: 0 });
      expect([kind, result.stderr !== ""]).toEqual([kind, kind === "engine"]);
    }
  });

  const AFTER_TRAFFIC = `
    // A slow call also sends the next ones to threads, for up to five seconds.
    async function returnsToLoop() {
      for (const end = performance.now() + 20e3; performance.now() < end; ) if (await usesLoop()) return true;
      return false;
    }
    // Traffic counts for 100 ms, which a slow machine may miss.
    async function usesLoopAfter(send) {
      for (;;) {
        const start = performance.now();
        await send(), await Bun.sleep(1);
        if (!(await usesLoop())) return false;
        if (performance.now() - start < 50) return true;
      }
    }`;

  testOfThreads.each(["", "--sealed"])("after unref(), a server only counts just after traffic %s", async flag => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `${READS_ON_LOOP}
        ${AFTER_TRAFFIC}
        import { once } from "node:events";
        import { readFile } from "node:fs/promises";
        import http from "node:http";
        import http2 from "node:http2";
        import net from "node:net";
        import tls from "node:tls";
        const usesLoop = () => readsOnLoop(() => readFile(inTmpfs));
        const [kind, hostname, keys] = [process.argv[2], "127.0.0.1", ${JSON.stringify(tls)}];
        const serve = more => Bun.serve({
          port: 0, hostname, idleTimeout: 0, ...more,
          fetch: (request, server) => (server.upgrade(request) ? undefined : new Response()),
          websocket: { message: peer => peer.send("a") },
        });
        const mayStartEngine = at => at === process.argv[3] && serve({ http2: true }).stop();
        const echo = socket => socket.on("error", () => {}).pipe(socket);
        const socket = { data: socket => socket.write("" + socket.fd) };
        async function ofNode(server) {
          await once(server.listen(0, hostname), "listening");
          return Object.assign(server, { port: server.address().port, stop: server.close });
        }
        const listen = {
          listen: () => Bun.listen({ port: 0, hostname, socket }),
          net: () => ofNode(net.createServer(echo)),
          tls: () => ofNode(tls.createServer(keys, echo)),
          http: () => ofNode(http.createServer({ keepAliveTimeout: 0 }, (_, response) => response.end())),
          http2: () => ofNode(http2.createServer()),
          serve,
          ws: serve,
          "engine-serve": () => serve({ http2: true }),
          "engine-ws": () => serve({ http2: true }),
          "engine-serve-tls": () => serve({ http2: true, tls: keys }),
          "engine-listen-tls": () => Bun.listen({ port: 0, hostname, socket, tls: keys }),
        }[kind];
        async function connect({ port }) {
          if (kind.endsWith("ws")) {
            const client = new WebSocket("ws://" + hostname + ":" + port);
            await once(client, "open");
            return { send: () => (client.send("a"), once(client, "message")), end: () => client.close() };
          }
          const client = kind === "http2"
            ? http2.connect("http://" + hostname + ":" + port)
            : (kind.endsWith("tls") ? tls : net).connect({ port, host: hostname, ca: keys.cert });
          await once(client.on("error", () => {}), "connect");
          const ask = () => (client.write("GET / HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n"), once(client, "data"));
          return { send: kind === "http2" ? () => new Promise(done => client.ping(done)) : ask, end: () => client.destroy() };
        }
        function check(name, isRight) {
          if (!isRight) console.log(name), process.exit();
        }
        mayStartEngine("first");
        const [server, other] = [await listen(), await listen()];
        mayStartEngine("listening");
        other.unref(), other.unref();
        ${AGE}
        check("one is held", !(await usesLoop()));
        server.ref(), server.unref();
        check("no client", await returnsToLoop());
        other.stop(), other.unref(), server.ref();
        check("held again", !(await usesLoop()));
        const client = await connect(server);
        mayStartEngine("connected");
        other.ref(), server.unref();
        for (let n = 0; n < 2; n++) {
          check("traffic", !(await usesLoopAfter(client.send)));
          check("silent client", await returnsToLoop());
        }
        // Not even the first call pays for old traffic.
        let isFree = false;
        for (let n = 0; n < 100 && !isFree; n++) await client.send(), await Bun.sleep(200), (isFree = await usesLoop());
        check("old traffic", isFree);
        client.end();
        check("client has left", await returnsToLoop());
        server.ref(), server.stop();
        check("stopped", await returnsToLoop());
        console.log("done");`,
    });
    const output = `${directory}/main`;
    await build(`${output}.mjs`, output, ...INLINE, ...(flag ? [flag] : []));
    const own = ["net", "tls", "http", "http2", "listen", "serve", "ws"];
    const beside = ["net", "serve"].flatMap(kind => ["first", "listening", "connected"].map(at => `${kind} ${at}`));
    const kinds = [...own, ...beside, "engine-serve", "engine-ws", "engine-serve-tls", "engine-listen-tls"];
    const results = kinds.map(async kind => {
      const { stdout, stderr, exitCode } = await run([output, ...kind.split(" ")], { BUN_STATIC_STATS: "requests" });
      return { kind, stdout, hasEngine: stderr !== "", exitCode };
    });
    expect(await Promise.all(results)).toEqual(
      kinds.map(kind => ({ kind, stdout: "done\n", hasEngine: !own.includes(kind), exitCode: 0 })),
    );
  });

  testOfThreads.each(["parts", "closed,parts"])("a server without %s only counts just after traffic", async without => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `${READS_ON_LOOP}
        ${AFTER_TRAFFIC}
        const usesLoop = () => readsOnLoop(() => Bun.file("file").text());
        // The whole turn of a request counts.
        const answer = async () => (Bun.sleepSync(150), new Response("" + (await usesLoop())));
        const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: request => (request.url.endsWith("/read") ? answer() : new Response()) });
        server.unref();
        const get = async path => (await fetch("http://127.0.0.1:" + server.port + path)).text();
        console.log(await usesLoop(), await get("/read"), await returnsToLoop());
        console.log(await usesLoopAfter(() => get("/")), await returnsToLoop());
        await Bun.file("missing").bytes().catch(error => console.log(error.code));`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    const built = await run([bunExe(), cli, `${output}.mjs`, "-o", output, "--without", without, ...INLINE]);
    expect((built.stdout + built.stderr).includes("some objects are dynamic")).toBe(without !== "parts");
    const stdout = "true false true\nfalse true\nENOENT\n";
    expect(await run([output])).toMatchObject({ stdout, stderr: "", exitCode: 0 });
  });

  testOfThreads.each(["parts", "closed,parts"])("a server without %s reads a Bun.file on a thread", async without => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `${READS_ON_LOOP}
        const read = () => Bun.file("file").text();
        const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
        ${AGE}
        console.log(await readsOnLoop(read), (await read()).length);
        await Bun.file("missing").bytes().catch(error => console.log(error.code));
        await server.stop();
        console.log(await readsOnLoop(read));`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    const built = await run([bunExe(), cli, `${output}.mjs`, "-o", output, "--without", without, ...INLINE]);
    expect((built.stdout + built.stderr).includes("some objects are dynamic")).toBe(without !== "parts");
    expect(await run([output])).toMatchObject({ stdout: "false 131072\nENOENT\ntrue\n", stderr: "", exitCode: 0 });
  });

  testOfCache.each(["inference", "parts", "closed,parts"])(
    "a server without %s reads from the cache",
    async without => {
      using directory = tempDir("bun-static-storage", {
        "main.mjs": `import fs from "node:fs";
        const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
        ${AGE}
        const readByThisThread = () => parseInt(fs.readFileSync("/proc/thread-self/io", "utf8").slice("rchar:".length));
        const text = "aé".repeat(2 ** 16);
        async function place(path) {
          const before = readByThisThread();
          if ((await Bun.file(path).text()) !== text) return "wrong";
          return readByThisThread() - before >= text.length ? "loop" : "thread";
        }
        // A slow call sends the next ones to threads.
        async function lastPlace(path) {
          let found = "thread";
          for (const end = performance.now() + 30e3; found === "thread" && performance.now() < end; ) found = await place(path);
          return found;
        }
        const shell = command => Bun.spawn(["sh", "-c", command]).exited;
        fs.writeFileSync("file", text);
        await shell("ln -s file link; mkfifo fifo");
        console.log("cached", await lastPlace("file"), await lastPlace("link"));
        for (const encoding of ["utf8", "latin1", "hex", "base64"])
          if ((await fs.promises.readFile("file", encoding)) !== fs.readFileSync("file", encoding)) console.log(encoding);
        console.log(await Bun.file("file").slice(0, 3).text(), (await Bun.file("file").slice(3).text()).length);
        for (let n = 0; n < ${without === "inference" ? 20 : 0}; n++) {
          const [, where] = await Promise.all([fs.promises.appendFile("file", ""), place("file")]);
          if (where !== "thread") console.log("ahead of a change");
        }
        await shell("sync file; dd if=file iflag=nocache count=0 status=none");
        console.log("evicted", await place("file"), await lastPlace("file"));
        await shell("touch -a -d @1 file");
        const [where, keepsTime] = [await place("file"), fs.statSync("file").atimeMs === 1000];
        console.log("old", where === "thread" || keepsTime);
        const writer = shell("echo piped > fifo");
        console.log((await fs.promises.readFile("fifo", "utf8")).trim(), await writer);
        server.stop();`,
      });
      const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
      const built = await run([bunExe(), cli, `${output}.mjs`, "-o", output, "--without", without]);
      expect((built.stdout + built.stderr).includes("dynamic")).toBe(without !== "parts");
      const stdout = "cached loop loop\naé 131070\nevicted thread loop\nold true\npiped 0\n";
      expect(await run([output])).toMatchObject({ stdout, stderr: "", exitCode: 0 });
    },
  );

  testOfMemory.each([
    "zlib.brotliCompress(input, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }, callback)",
    "zlib.zstdCompress(input, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 15 } }, callback)",
    "Bun.zstdCompress(input, { level: 15 }).then(() => callback(null))",
  ])("a result that waits for a busy program does not keep its encoder: %s", call =>
    expectOutput(
      `import fs from "node:fs";
      import zlib from "node:zlib";
      const input = crypto.getRandomValues(new Uint8Array(6000)).toHex();
      const before = process.memoryUsage.rss();
      const errors = Array.from({ length: 1000 }, () => new Promise(callback => ${call}));
      const stateOf = id => fs.readFileSync("/proc/self/task/" + id + "/stat", "latin1");
      do Bun.sleepSync(100);
      while (fs.readdirSync("/proc/self/task").filter(id => stateOf(id).includes(") R")).length > 1);
      const growth = process.memoryUsage.rss() - before;
      console.log(growth < 2e8 || growth, ...new Set(await Promise.all(errors)));`,
      "true null\n",
    ),
  );

  testOfMemory("a server's threads go on while its loop is busy", () =>
    expectOutput(
      `import fs from "node:fs";
      ${IN_TMPFS}
      using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
      ${AGE}
      fs.writeFileSync("file", Buffer.alloc(2 ** 19));
      let took = Infinity;
      for (let round = 0; round < 30 && took > 200; round++) {
        const start = performance.now();
        const reads = Array.from({ length: 200 }, () => fs.promises.readFile("file"));
        fs.promises.writeFile("last" + round, "");
        while (!fs.existsSync("last" + round));
        took = performance.now() - start;
        if ((await Promise.all(reads)).some(x => x.length !== 2 ** 19)) console.log("short");
      }
      console.log(took <= 200);`,
      "true\n",
    ),
  );

  testOfMemory.each([
    ["a server", 'Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });' + AGE, 3e5],
    // These read smaller ones on the loop.
    ["a new listener", 'Bun.listen({ port: 0, hostname: "127.0.0.1", socket: { data() {} } })', 3e6],
    ["an idle server", 'Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() }).unref()', 3e6],
  ])("%s's heap gets one file at a time", async (_, server, size) => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `import fs from "node:fs";
        ${IN_TMPFS}
        const field = (file, name) => parseInt(fs.readFileSync("/proc/self/" + file, "utf8").split(name + ":")[1]);
        using server = ${server};
        fs.writeFileSync("file", Buffer.alloc(${size}));
        const before = field("status", "VmHWM");
        const reads = Array.from({ length: ${6e7 / size} }, () => new Promise(done => fs.readFile("file", () => done())));
        while (field("io", "rchar") < 6e7) Bun.sleepSync(5);
        await Promise.all(reads);
        console.log((field("status", "VmHWM") - before) / 6e4);`,
    });
    const output = `${directory}/main`;
    await build(`${output}.mjs`, output);
    expect(parseFloat((await run([output])).stdout)).toBeLessThan(1.6);
  });

  test.each(["inference", "parts", "closed,parts"])("what the threads of a server without %s read", async without => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `import fs from "node:fs";
        ${IN_TMPFS}
        const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
        ${AGE}
        function sum(text) {
          let hash = 0;
          for (let n = 0; n < text.length; n++) hash = (hash * 31 + text.charCodeAt(n)) | 0;
          return text.length + ":" + hash;
        }
        const readers = [
          async path => (await fs.promises.readFile(path)).toString("latin1"),
          path => fs.promises.readFile(path, "utf8"),
          path => fs.promises.readFile(path, { encoding: "hex" }),
          path => Bun.file(path).text(),
          async path => Buffer.from(await Bun.file(path).arrayBuffer()).toString("latin1"),
        ];
        async function show(path) {
          const failure = error => [error.code, error.syscall, error.path, error.message].join();
          console.log((await Promise.all(readers.map(read => read(path).then(sum, failure)))).join(" "));
        }
        for (const size of [0, 1, 15, 16382, 16383, 16384, 65535, 65536, 65537, 131072, 400001])
          for (const at of [-1, 0, 65535, size - 1]) {
            const bytes = Buffer.alloc(size, "the quick brown fox");
            if (at >= 0 && at < size) bytes.set([0xef, 0xbb, 0xbf].slice(0, size - at), at);
            fs.writeFileSync("file", bytes), await show("file");
          }
        // Every so often, a thread reads in its other way.
        const expected = fs.readFileSync("file");
        for (let n = 0; n < 500; n++) if (!expected.equals(await fs.promises.readFile("file"))) console.log("wrong");
        for (const path of ["missing", "file/below", ".", "/dev/null", "/proc/version"]) await show(path);
        await Bun.spawn(["mkfifo", "fifo"]).exited;
        const writer = Bun.spawn(["sh", "-c", "cat file > fifo"]);
        console.log(sum(await fs.promises.readFile("fifo", "utf8")), await writer.exited);
        show("file"), server.stop();`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    const built = await run([bunExe(), cli, `${output}.mjs`, "-o", output, "--without", without]);
    expect((built.stdout + built.stderr).includes("dynamic")).toBe(without !== "parts");
    expect(await run([output])).toEqual({ ...(await run([bunExe(), `${output}.mjs`])), stderr: "", exitCode: 0 });
  });

  testOfLimits("a server's text is not empty when there is no memory to decode it", () =>
    expectOutput(
      `import { spawn } from "node:child_process";
      import fs from "node:fs";
      using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
      const field = (file, name) => parseInt(fs.readFileSync("/proc/self/" + file, "utf8").split(name + ":")[1]);
      const read = () => fs.promises.readFile("file", "utf8").then(x => x.length === 12e6 + 1, error => error.code === "ENOMEM");
      fs.writeFileSync("file", Buffer.alloc(12e6, "a")), fs.appendFileSync("file", "\\u3042");
      // The threads start before the limit, which ends before the loop takes their results.
      await Promise.all(Array.from({ length: 16 }, read));
      const script = "prlimit -p $PPID --as=$0:; : > limited; timeout 60 cat fifo > /dev/null; prlimit -p $PPID --as=unlimited:; : > lifted";
      await Bun.spawn(["mkfifo", "fifo"]).exited;
      spawn("sh", ["-c", script, "" + (field("status", "VmSize") + 2e4) * 1024], { stdio: "inherit" });
      while (!fs.existsSync("limited")) Bun.sleepSync(1);
      const reads = Array.from({ length: 120 }, read);
      fs.promises.appendFile("fifo", "\\n");
      while (!fs.existsSync("lifted")) Bun.sleepSync(1);
      console.log((await Promise.all(reads)).every(Boolean));`,
      "true\n",
      // So that libc has room for what a thread sets up on first use.
      { MALLOC_ARENA_MAX: "1", MALLOC_TOP_PAD_: "4000000" },
    ),
  );

  testOfThreads("other jobs pass the files that paused threads have yet to read", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `import { pbkdf2 } from "node:crypto";
        import fs from "node:fs";
        ${IN_TMPFS}
        using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
        ${AGE}
        fs.writeFileSync("file", Buffer.alloc(2 ** 19));
        let passed = 0;
        for (let round = 0; round < 30 && passed < 50; round++) {
          let left = 1000;
          function use() {
            for (const end = performance.now() + 0.5; performance.now() < end; );
            left--;
          }
          const reads = Array.from({ length: left }, () => new Promise(done => fs.readFile("file", () => done(use()))));
          await reads[10 + round];
          passed = await new Promise(done => pbkdf2("a", "b", 1, 8, "sha1", () => done(left)));
          await Promise.all(reads);
        }
        console.log(passed >= 50);`,
    });
    const output = `${directory}/main`;
    await build(`${output}.mjs`, output);
    expect(await run([output])).toMatchObject({ stdout: "true\n", stderr: "", exitCode: 0 });
  });

  testOfMemory.each([
    'Bun.file("file").text()',
    'fs.promises.readFile("file")',
    'fs.promises.readFile("file", "utf8")',
  ])("a closed server does not keep what %s has read", async read => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `import fs from "node:fs";
        ${IN_TMPFS}
        const peak = () => parseInt(fs.readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) / 1024;
        const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
        ${AGE}
        fs.writeFileSync("file", "x".repeat(9e5));
        const before = peak();
        let total = 0;
        for (let n = 0; n < 1000; n++) total += (await ${read}).length;
        console.log(total, peak() - before);
        server.stop();`,
    });
    const [cli, output] = [join(import.meta.dir, "../cli.ts"), `${directory}/main`];
    await run([bunExe(), cli, `${output}.mjs`, "-o", output, "--without", "parts"]);
    const [total, megabytes] = (await run([output], { UV_THREADPOOL_SIZE: "2" })).stdout.split(" ").map(Number);
    expect(total).toBe(9e8);
    expect(megabytes).toBeLessThan(25);
  });

  testOfThreads("calls go to threads in a worker whose primary listens for it", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `${READS_ON_LOOP}
        import cluster from "node:cluster";
        import net from "node:net";
        if (cluster.isPrimary) cluster.fork();
        else
          net.createServer().listen(0, "127.0.0.1", async () => {
            console.log(await readsOnLoop(() => fs.promises.readFile("file")));
            process.exit();
          });`,
    });
    const output = `${directory}/main`;
    await build(`${output}.mjs`, output, ...INLINE);
    expect(await run([output])).toMatchObject({ stdout: "false\n", stderr: "", exitCode: 0 });
  });

  testOfThreads("a server streams a Bun.file on the loop, as in Bun", async () => {
    using directory = tempDir("bun-static-storage", {
      "main.mjs": `${READS_ON_LOOP}
        using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
        ${AGE}
        console.log(await readsOnLoop(() => Array.fromAsync(Bun.file("file").stream())));`,
    });
    const output = `${directory}/main`;
    await build(`${output}.mjs`, output);
    for (const cmd of [[bunExe(), `${output}.mjs`], [output]])
      expect(await run(cmd)).toMatchObject({ stdout: "true\n", stderr: "", exitCode: 0 });
  });

  test.skipIf(totalmem() < 12 * 2 ** 30)("huge.js", async () => {
    using directory = tempDir("bun-static-storage", {});
    const [source, output] = [join(PROGRAMS, "huge.js"), `${directory}/main`];
    const expected = await run([bunExe(), source]);
    expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
    await build(source, output);
    expect(await run([output])).toEqual(expected);
  });
});
