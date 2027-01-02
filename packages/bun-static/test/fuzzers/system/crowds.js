// Many operations at once, of which some are aborted. Each checks its own result and its asynchronous context.
import { AsyncLocalStorage } from "node:async_hooks";
import { execFile, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { buffer } from "node:stream/consumers";
import tls from "node:tls";
import zlib from "node:zlib";
import { bytes, chance, int, log, main, nothing, pick, sleep, steps, times, turn } from "./kit.js";
import { listen, secured } from "./wire.js";

const storage = new AsyncLocalStorage();
const echo = await listen(socket => socket.pipe(socket), "ECHO");
const server = http.createServer({ keepAliveTimeout: 0 }, async (request, response) => {
  const [body, how] = [await buffer(request).catch(nothing), +request.url.slice(1)];
  if (!body) return;
  if (how % 7 === 0) response.setHeader("connection", "close");
  if (how > 99) return response.writeHead(307, { location: `/${how - 100}` }).end("moved");
  if (how % 3 === 0 && request.headers["accept-encoding"])
    return response.setHeader("content-encoding", "gzip").end(zlib.gzipSync(body));
  (response.write(body.subarray(0, how)), how % 2 && (await sleep(1)), response.end(body.subarray(how)));
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const [secureEcho, securePort] = [await secured(echo), await secured(port)];
const agents = [http, https].map(m => new m.Agent({ keepAlive: true, maxSockets: 3, rejectUnauthorized: false }));
const urlOf = how => (how & 4 ? `https://localhost:${securePort}/${how}` : `http://127.0.0.1:${port}/${how}`);
const called = (f, { here }) =>
  new Promise((resolve, reject) => f((error, value) => (error ? reject(error) : (here("callback"), resolve(value)))));
const heard = (emitter, names, { here }) => (
  names.split(" ").forEach(name => emitter.on(name, () => here(name))),
  emitter
);
const drained = (s, all = []) =>
  new Promise((resolve, reject) =>
    s
      .on("data", x => all.push(x))
      .on("error", reject)
      .on("close", () => resolve(Buffer.concat(all))),
  );
/** Each gives the bytes back. */
const TRIPS = {
  files: async ({ b, path, signal }) => (
    await fs.promises.writeFile(path, b, { signal }),
    fs.promises.readFile(path, { signal })
  ),
  callbacks: async o => (
    await called(f => fs.writeFile(o.path, o.b, f), o),
    await called(f => fs.copyFile(o.path, o.path + "c", f), o),
    called(f => fs.readFile(o.path + "c", f), o)
  ),
  async handle({ b, path }) {
    await using handle = await fs.promises.open(path, "w+");
    await Promise.all([handle.write(b.subarray(0, 1), 0, 1, 0), handle.writev([b], 0), handle.stat()]);
    return await handle.readFile();
  },
  streams: async o => (
    await drained(heard(fs.createWriteStream(o.path, { signal: o.signal }), "open finish", o).end(o.b)),
    drained(heard(fs.createReadStream(o.path, { signal: o.signal }), "open data end", o))
  ),
  bunFile: async ({ b, path }) => (await Bun.write(path, b), Bun.file(path).bytes()),
  async fifo({ b, path }) {
    spawnSync("mkfifo", [path]);
    Bun.spawn(["sh", "-c", `cat > ${path}`], { stdin: b });
    return fs.promises.readFile(path);
  },
  execFile: o =>
    called(
      f =>
        heard(execFile("cat", { signal: o.signal, encoding: "buffer", maxBuffer: 1e8 }, f), "spawn exit", o)
          .stdin.on("error", nothing)
          .end(o.b),
      o,
    ),
  spawn: (o, child = spawn("cat", { signal: o.signal }).on("error", nothing)) => (
    child.stdin.on("error", nothing).end(o.b, () => o.here("written")),
    drained(heard(child.stdout, "data end", o))
  ),
  spawnSync: ({ b }) => spawnSync("cat", { input: b, maxBuffer: 1e8 }).stdout,
  subprocess: async (
    { b, signal, here },
    child = Bun.spawn(["cat"], { stdin: b, signal, onExit: () => here("exit") }),
  ) => (await Promise.all([child.stdout.bytes(), child.exited]))[0],
  fetch: async ({ b, signal, how }) =>
    (
      await fetch(urlOf(how + (how % 5 ? 0 : 100)), {
        method: "POST",
        body: b,
        signal,
        tls: { rejectUnauthorized: false },
      })
    ).bytes(),
  async upload({ b, signal, how, here }) {
    const body = new ReadableStream({ pull: c => (here("pull"), c.enqueue(b), c.close()) }, { highWaterMark: 0 });
    const response = await fetch(urlOf(how), { method: "POST", body, signal, tls: { rejectUnauthorized: false } });
    return buffer(
      response.body.pipeThrough(new TransformStream({ transform: (x, c) => (here("transform"), c.enqueue(x)) })),
    );
  },
  request: async o =>
    drained(
      await called(
        f =>
          (o.how & 4 ? https : http)
            .request(urlOf(o.how), { method: "POST", agent: agents[(o.how >> 2) & 1], signal: o.signal }, response =>
              f(null, response.on("error", nothing)),
            )
            .on("error", f)
            .end(o.b),
        o,
      ),
    ),
  socket(o, left = o.b.length) {
    const socket = (o.how & 1 ? tls : net).connect({
      port: o.how & 1 ? secureEcho : echo,
      host: "localhost",
      rejectUnauthorized: false,
      signal: o.signal,
    });
    heard(socket, "connect secureConnect data", o)
      .on("data", x => (left -= x.length) || socket.destroy())
      .write(o.b);
    return drained(socket);
  },
  async zlib(o) {
    const packed = await called(f => zlib.gzip(o.b, f), o);
    return drained(heard(zlib.createGunzip({ signal: o.signal }), "data end", o).end(packed));
  },
  crypto: async o => (
    await called(f => crypto.randomBytes(o.b.length, f), o),
    await crypto.subtle.digest("SHA-1", o.b),
    o.b
  ),
  lookup: async o => (await called(f => dns.lookup("localhost", f), o), o.b),
  timers: async o => (
    await called(f => setTimeout(f, o.how % 4).refresh(), o),
    await called(setImmediate, o),
    await called(process.nextTick, o),
    o.b
  ),
  async watch(o) {
    fs.writeFileSync(o.path, "");
    await called(f => {
      const watcher = fs.watch(o.path, () => (watcher.close(), f()));
      fs.appendFileSync(o.path, "x");
    }, o);
    return o.b;
  },
  collect: ({ b }) => (Bun.gc(true), b),
  engine: ({ b, how }) => (how < 5 && new FormData(), b),
};
main(
  async seed => {
    fs.mkdirSync(`r${seed}`);
    const problems = new Set();
    async function travel(name, id, b, how, delay, abortsAfter) {
      const controller = new AbortController();
      const here = where =>
        controller.signal.aborted || storage.getStore() === id || problems.add(`${name} loses its context at ${where}`);
      while (delay--) await turn();
      (async () => {
        for (; abortsAfter > 0; await turn()) if (!--abortsAfter) controller.abort();
      })();
      const result = await Promise.try(TRIPS[name], {
        b,
        how,
        here,
        signal: controller.signal,
        path: `r${seed}/${id}`,
      }).catch(error => error);
      if (
        result instanceof Error
          ? !controller.signal.aborted
          : !(controller.signal.aborted ? b.subarray(0, result.length) : b).equals(result)
      )
        problems.add(`${name} is wrong: ${result.message ?? result.length}`);
      here("the end");
    }
    const all = Array.from(steps(10), step => {
      const name = pick(...Object.keys(TRIPS));
      const [count, isCut] = [name === "fetch" && chance(0.05) ? 300 : pick(1, 1, 2, 5), chance(0.4)];
      log(">" + name, count, isCut);
      return times(count, (n, id = 1000 * step + n) =>
        storage.run(
          id,
          travel,
          name,
          id,
          Buffer.concat([Buffer.from(`${id}`), bytes(count > 9 ? 9 : undefined)]),
          int(100),
          int(4),
          isCut ? int(9) : 0,
        ),
      );
    });
    await Promise.all(all.flat());
    for (const problem of [...problems].sort()) log(problem);
    fs.rmSync(`r${seed}`, { recursive: true, force: true });
  },
  () => (server.closeAllConnections(), sleep(100)),
);
