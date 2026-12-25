// What the library on a thread shares by itself. harness/sharing.ts says how the programs are checked.
import { expect } from "bun:test";
import {
  analyze,
  analyzeAsIs,
  apart,
  besideMain,
  inBothModes,
  isExact,
  needlessly,
  nothingAdded,
  passed,
  withLog,
  type HeadsAndBodies,
} from "./harness/sharing";
import { test } from "./supported";

inBothModes("the library on a thread", flags => {
  const programs: HeadsAndBodies = {
    "timers and ticks": [
      `import { setTimeout as sleep } from "node:timers/promises";
      function note(list, done) { done(list.push({})); }`,
      `await new Promise(done => setTimeout(note, 1, own, done));
      await new Promise(done => process.nextTick(note, own, done));
      await new Promise(done => { const timer = setInterval(() => (clearInterval(timer), note(own, done)), 1); });
      return (await sleep(1, own)).length === 3;`,
    ],
    "fetch and Bun.serve": [
      ``,
      `using server = Bun.serve({ port: 0, fetch: async request => Response.json([own.push(await request.json())]) });
      const response = await fetch(server.url, { method: "POST", body: "{}", headers: { a: "b" }, signal: new AbortController().signal });
      return (await response.json())[0] === own.length && response.headers.has("content-type");`,
    ],
    "Bun.file, the console and the process": [
      `const name = process.argv.slice(2)[0] ?? "main.mjs", path = process.env.PATH;`,
      `own.push(await Bun.file(name).text(), structuredClone({ own }), import.meta.dirname);
      process.stdout.write("");
      if (!own.length) console.log(own);
      return own[0].includes("Thread") && process.env.PATH?.length === path?.length;`,
    ],
    "node:fs and node:path": [
      `import fs, { readFileSync } from "node:fs";
      import * as path from "node:path";
      import { readFile } from "node:fs/promises";
      const names = fs.readdirSync(".").filter(name => name.endsWith(".mjs")), options = { encoding: "utf8" };`,
      `for (const name of names) {
        own.push(readFileSync(path.join(".", name), options), await readFile(name, options), await fs.promises.readFile(name, "utf8"));
        own.push(await new Promise(done => fs.readFile(path.parse(name).base, "utf8", (error, text) => done(text))));
        try { require("node:fs").statSync(name + path.sep + "none"); } catch (error) { if (!error.code) return false; }
      }
      return own.length === 4 && own.every(text => text.length === fs.statSync("main.mjs").size);`,
    ],
    "node:crypto, node:zlib and node:os": [
      `import { createHash, randomUUID } from "node:crypto";
      import { gzipSync, gunzipSync } from "node:zlib";
      import os from "node:os";
      const cpus = os.cpus(), cores = os.availableParallelism() + cpus.length, id = randomUUID();`,
      `own.push(createHash("md5").update(gunzipSync(gzipSync(id + os.EOL + os.tmpdir()))).digest("hex"));
      if (cpus.length && !("value" in Object.getOwnPropertyDescriptor(cpus[0], "model"))) return false;
      return own[0].length === 32 && cores > 0 && crypto.randomUUID() !== id;`,
    ],
    "node:events and node:stream": [
      `import { Readable, Transform, Writable } from "node:stream";
      import { pipeline } from "node:stream/promises";
      class Wrap extends Transform { _transform(item, encoding, done) { done(null, { item }); } }`,
      `const mine = new EventEmitter().on("item", item => own.push(item));
      const sink = new Writable({ objectMode: true, write: (item, encoding, done) => done(void mine.emit("item", item)) });
      await pipeline(Readable.from([1, 2]), new Wrap({ objectMode: true }), sink);
      return own[1].item === 2;`,
    ],
    "node:http": [
      `import http from "node:http";
      import { once } from "node:events";`,
      `const server = http.createServer((request, response) => response.writeHead(200, { connection: "close" }).end(request.url));
      await once(server.listen(0), "listening");
      const response = await new Promise(done => http.get({ port: server.address().port, path: "/a" }, done));
      for await (const chunk of response) own.push(chunk);
      server.close();
      return own.join("") === "/a";`,
    ],
    "the name and the length of a callback": [
      `function work(a, b) {} work.limit = 1;
      function renamed(a) {} Object.defineProperty(renamed, "name", { value: "other" }); delete renamed.length;`,
      `const mine = new EventEmitter().on("job", job => own.push(job.name, job.length));
      mine.emit("job", work);
      mine.emit("job", renamed);
      return own.join() === "work,2,other,0";`,
    ],
    "built-ins that have no model": [
      ``,
      `own.push(...[1].values().map(n => ({ n })), JSON.parse("{}", (key, value) => value), await { then: done => done({}) });
      return new Proxy(own, {}).length === 3 && new Intl.NumberFormat("en").format(1) === "1";`,
    ],
  };
  const isApart = flags.includes(apart);
  const expected = (name: string) =>
    isApart
      ? { missed: [], ...needlessly(`apart: ${name}`), run: passed }
      : {
          missed: [],
          untracked: expect.arrayContaining([expect.stringContaining("may run untracked code")]),
          run: passed,
        };
  async function check(name: string, program: string) {
    expect(await analyzeAsIs(program, ...flags)).toMatchObject(expected(name));
    expect(await analyzeAsIs(program, nothingAdded, ...flags)).toMatchObject(isApart ? isExact : expected(name));
  }
  test.each(Object.keys(programs))(
    isApart ? "shares only what is listed: %s" : "is untracked code by default: %s",
    async name => {
      await check(name, besideMain(...programs[name]));
    },
  );

  const narrow: typeof programs = {
    "a listener for warnings": [
      `process.removeAllListeners("warning"); process.on("warning", note);`,
      `process.emitWarning("w"); await new Promise(done => setImmediate(done));`,
    ],
    "a subscriber of a channel": [
      `import { subscribe } from "node:diagnostics_channel"; import net from "node:net";
      subscribe("net.client.socket", note);`,
      `net.connect({ path: "none" }).on("error", () => {});`,
    ],
    "a patched export": [`import fs from "node:fs"; fs.readFileSync = note;`, `fs.readFileSync("none");`],
    "an export that is patched under another name": [
      `import fs from "node:fs"; import promises from "node:fs/promises"; fs.promises.stat = note;`,
      `promises.stat("none");`,
    ],
    "a patched method": [`EventEmitter.prototype.eventNames = note;`, `new EventEmitter().eventNames();`],
    "an option of all calls": [
      `import { inspect } from "node:util"; inspect.defaultOptions.sorted = note;`,
      `inspect({ a: 1, b: 2 });`,
    ],
  };
  test.each(Object.keys(narrow))(`shares ${isApart ? "only" : "also"} what goes through %s`, async name => {
    await check(name, withLog(narrow[name]));
  });

  // The next thread gets the VM of the one that has ended.
  const nextThread = (body: string) => `await new Thread(async () => { ${body} }).asyncJoin();`;
  const child = `[process.execPath, "child"]`;
  test.each([
    [
      "a child process",
      `Bun.spawn(${child}, { onExit: note, stdout: "ignore" }).unref();`,
      nextThread("await Bun.sleep(1);"),
    ],
    [
      "the promise of a child process",
      `const child = Bun.spawn(${child}, { stdout: "ignore" }); (async () => await child.exited)().then(note); child.unref();`,
      nextThread("await Bun.sleep(1);"),
    ],
    [
      "a performance mark",
      `performance.mark("", { detail: [] }).detail.push(note);`,
      nextThread("performance.getEntries()[0]?.detail[0]();"),
    ],
  ])("a join does not hand over what is left with %s", async (_, leave, use) => {
    const program = `
      if (process.argv.length > 2) process.exit();
      const list = new Thread(() => {
        const list = [];
        const note = () => void list.push(1); // shared
        ${leave}
        return list;
      }).join();
      ${use}
      console.log(list.push(0) > 0); // shared`;
    expect(await analyze(program, ...flags)).toMatchObject({ missed: [], run: passed });
  });

  test("a join does not hand over a promise that the library has yet to settle", async () => {
    const program = `
      if (process.argv.length > 2) process.exit();
      const list = [];
      const [exited] = new Thread(() => {
        const child = Bun.spawn(${child}, { stdout: "ignore" }), { exited } = child;
        child.unref();
        return [exited];
      }).join();
      (async () => {
        await exited; // shared
        list.push(1); // shared
      })();
      ${nextThread("await Bun.sleep(1);")}
      console.log(list.push(0) > 0); // shared`;
    expect(await analyze(program, ...flags)).toMatchObject({ missed: [], run: passed });
  });

  test("the next thread does not inherit the timeline of the one that has created `performance`", async () => {
    const program = `
      const count = () => (performance.mark(""), performance.getEntries().length);
      console.log([0, 1].every(() => new Thread(count).join() === 1));`;
    expect((await analyze(program, ...flags)).run).toEqual(passed);
  });
});
