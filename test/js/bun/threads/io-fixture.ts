/// <reference path="../../../../packages/bun-types/threads.d.ts" />
// Runs the scenario that is named by its argument, in an empty directory, and prints the result.
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";

const THREADS = 4;
const range = (length: number) => Array.from({ length }, (_, index) => index);
const onThread = async <T>(fn: () => T) => await new Thread(fn).asyncJoin();
const onThreads = <T>(fn: (index: number) => T) => Promise.all(range(THREADS).map(i => onThread(() => fn(i))));
const serve = (fetch: (request: Request) => any, options = {}) =>
  Bun.serve({ port: 0, hostname: "127.0.0.1", fetch, ...options });
const get = async (url: string) => (await fetch(url)).text();

/** Awaits `work` and says whether that came back to the calling thread. */
async function here<T>(work: Promise<T>) {
  const before = Thread.current;
  const result = await work;
  return Thread.current === before ? result : "resumed on another thread";
}

/** Returns once a thread is about to call `fn`, and after some collections that it must not hold up. */
function collectDuring<T>(fn: () => T) {
  const state = { started: 0 };
  const thread = new Thread(() => {
    Atomics.store(state, "started", 1);
    Atomics.notify(state, "started");
    return fn();
  });
  Atomics.wait(state, "started", 0);
  for (let i = 0; i < 10; i++) Bun.gc(true);
  return thread;
}

function writeUntilQueued() {
  while (process.stdout.write(Buffer.alloc(1 << 20, ".")));
  console.error("queued");
}

function makeFifo() {
  Bun.spawnSync(["mkfifo", "fifo"]);
  return fs.openSync("fifo", "r+");
}

const scenarios: Record<string, () => unknown> = {
  async "console lines"() {
    await onThreads(i => {
      const long = Buffer.alloc(5000, String(i)).toString();
      for (let n = 0; n < 25; n++) console.log(i, long, [long]);
    });
  },

  async "dropped writers"() {
    function write(prefix: string) {
      const names = range(20).map(i => prefix + i);
      for (const name of names) Bun.file(name).writer().write(name);
      new Thread(() => Bun.gc(true)).join();
      // These need the cells of the others, which finalizes them.
      for (const i of range(100)) Bun.file("other").writer().end();
      return names;
    }
    const names = [...write("main"), ...(await onThread(() => write("thread")))];
    const lost = () => names.filter(name => fs.readFileSync(name, "utf8") !== name);

    const inodes = names.map(name => fs.statSync(name).ino);
    function isOpen(fd: number) {
      try {
        return inodes.includes(fs.fstatSync(fd).ino);
      } catch {
        return false;
      }
    }
    for (const end = performance.now() + 20_000; performance.now() < end;) {
      await Bun.sleep(1);
      Bun.gc(true);
      if (!lost().length && !range(256).some(isOpen)) break;
    }
    return { lost: lost(), open: range(256).filter(isOpen) };
  },

  async "dropped requests of a thread that never yields"() {
    const state = { open: 4, collections: 0 };
    const collecting = new Thread(() => {
      while (Atomics.load(state, "open")) {
        Bun.gc(true);
        Atomics.add(state, "collections", 1);
        Atomics.notify(state, "collections");
        Atomics.wait(state, "open", state.open, 1);
      }
    });
    const threads = Array.from({ length: state.open }, () =>
      new Thread(async () => {
        const { promise: received, resolve: onReceive } = Promise.withResolvers<void>();
        const server = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch() {
            onReceive();
            return new Promise<Response>(() => {});
          },
        });
        const client = new AbortController();
        const response = fetch(server.url, { signal: client.signal }).catch(error => error.name);
        await received;
        for (let i = 0; i < 2; i++) await Atomics.waitAsync(state, "collections", state.collections).value;
        client.abort();
        const result = await response;
        await server.stop();
        Atomics.sub(state, "open", 1);
        return result;
      }).asyncJoin(),
    );
    const results = await Promise.all(threads);
    await collecting.asyncJoin();
    return results;
  },
  "dropped writers of a thread that never yields"() {
    const large = Buffer.alloc(100_000, "y").toString();
    const endings: Record<string, (writer: Bun.FileSink) => string> = {
      flushed: writer => (writer.flush(), "x"),
      overflowed: writer => (writer.write(large), "x" + large),
    };
    function job(name: string) {
      const writer = Bun.file(name).writer();
      writer.write("x");
      return endings[name.split(".")[0]](writer);
    }
    function inodeOf(fd: number) {
      try {
        return fs.fstatSync(fd).ino;
      } catch {}
    }
    return onThread(() => {
      const names = Object.keys(endings).flatMap(ending => range(10).map(i => `${ending}.${i}`));
      const contents = names.map(job);
      Bun.gc(true);
      // A finalizer leaves close() to the thread pool.
      let open = names;
      for (const end = performance.now() + 3000; open.length && performance.now() < end;) {
        const inodes = range(256).map(inodeOf);
        open = open.filter(name => inodes.includes(fs.statSync(name).ino));
      }
      return { lost: names.filter((name, i) => fs.readFileSync(name, "utf8") !== contents[i]), open };
    });
  },

  async "dropped writers of a pipe"() {
    Bun.spawnSync(["mkfifo", "pipe"]);
    const fd = fs.openSync("pipe", fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    await onThread(() => {
      range(10).forEach(i => Bun.file("pipe").writer().write(String(i)));
      Bun.gc(true);
      return new Promise(setImmediate);
    });
    const buffer = Buffer.alloc(64);
    return buffer.toString("latin1", 0, fs.readSync(fd, buffer));
  },

  async "console state"() {
    console.count("c");
    console.time("t");
    console.group();
    await onThread(() => {
      console.count("c");
      console.log("indented");
      console.groupEnd();
      console.timeLog("t", 1);
      console.timeEnd("t");
    });
    console.count("c");
    console.timeEnd("t");
  },

  "console waits for a thread that prints"() {
    console.log("outer", { [Bun.inspect.custom]: () => new Thread(() => (console.log("inner"), "end")).join() });
  },

  "synchronous fs": () =>
    onThreads(i => {
      const seen = new Set<string>();
      for (let n = 0; n < 20; n++) {
        fs.mkdirSync(`${i}/a/b`, { recursive: true });
        fs.writeFileSync(Buffer.from(`${i}/a/file`), Buffer.from(`${i}`));
        const fd = fs.openSync(`${i}/a/file`, "a+");
        fs.writevSync(fd, [Buffer.from("x"), Buffer.from("y")]);
        const parts = [Buffer.alloc(1), Buffer.alloc(2)];
        fs.readvSync(fd, parts, 0);
        fs.closeSync(fd);
        fs.copyFileSync(`${i}/a/file`, `${i}/copy`);
        let missing;
        try {
          fs.statSync(`${i}/missing`);
        } catch (error: any) {
          missing = error.path.replaceAll("\\", "/").slice(-9);
        }
        const names = fs.readdirSync(`${i}/a`).sort();
        seen.add([parts, fs.readFileSync(`${i}/copy`), fs.statSync(`${i}/copy`).size, names, missing].join(" "));
        fs.rmSync(`${i}`, { recursive: true });
      }
      return [...seen].join("|");
    }),

  "asynchronous fs": () =>
    onThreads(async i => {
      await fs.promises.writeFile(`a${i}`, `${i}`);
      await Bun.write(`b${i}`, Bun.file(`a${i}`));
      const writer = Bun.file(`c${i}`).writer();
      writer.write(`${i}`);
      await writer.end();
      return [
        await here(fs.promises.readFile(`a${i}`, "utf8")),
        await here(Bun.file(`b${i}`).text()),
        await here(new Promise(resolve => fs.readFile(`c${i}`, "utf8", (_, text) => resolve(text)))),
        await here(fs.createReadStream(`a${i}`).toArray()),
      ].join("");
    }),

  "fs.watch": () =>
    onThreads(async i => {
      fs.mkdirSync(`${i}`);
      const { promise, resolve } = Promise.withResolvers();
      const watcher = fs.watch(`${i}`, (_, name) => name?.startsWith("file") && resolve(name));
      const writing = setInterval(() => fs.writeFileSync(`${i}/file${i}`, "x"), 5);
      const name = await here(promise);
      clearInterval(writing);
      watcher.close();
      return name;
    }),

  "buffer is transferred during readSync"() {
    const fd = makeFifo();
    const bytes = new Uint8Array(1 << 20);
    const thread = collectDuring(() => {
      try {
        fs.readSync(fd, bytes);
      } catch (error) {
        if (bytes.length) throw error;
      }
    });
    const moved = new Uint8Array(bytes.buffer.transfer());
    fs.writeSync(fd, "abc");
    thread.join();
    return [...moved.subarray(0, 3)];
  },

  "path changes after it is validated"() {
    fs.writeFileSync("a", "truncated");
    fs.writeFileSync("ab", "whole");
    const path = Buffer.from("ab");
    const options = {
      get encoding() {
        new Thread(() => (path[1] = 0)).join();
        return "utf8" as const;
      },
    };
    return fs.readFileSync(path, options);
  },

  "readSync into WebAssembly memory"() {
    fs.writeFileSync("file", "abc");
    const bytes = new Uint8Array(new WebAssembly.Memory({ initial: 1 }).buffer);
    const fd = fs.openSync("file", "r");
    fs.readSync(fd, bytes, 1, 3, 0);
    fs.readvSync(fd, [bytes.subarray(5, 7)], 0);
    return [...bytes.subarray(0, 8)];
  },

  "collects during readFileSync"() {
    Bun.spawnSync(["mkfifo", "fifo"]);
    const thread = collectDuring(() => fs.readFileSync("fifo"));
    fs.writeFileSync("fifo", "abc");
    return String(thread.join());
  },

  async "collects during spawnSync"() {
    using server = serve(() => (Bun.gc(true), new Response("7")));
    const cmd = [process.env.TEST_BUN!, "-e", `process.exit(await (await fetch("${server.url}")).json())`];
    return await Promise.all([
      onThread(() => Bun.spawnSync(cmd).exitCode),
      onThread(() => Bun.spawnSync(cmd, { stdio: ["ignore", "ignore", "ignore"] }).exitCode),
    ]);
  },

  "collects during calls that do not end"() {
    const { pbkdf2Sync } = require("node:crypto");
    collectDuring(() => Bun.sleepSync(2 ** 30));
    collectDuring(() => Bun.password.hashSync("a", { algorithm: "bcrypt", cost: 31 }));
    collectDuring(() => pbkdf2Sync("a", "b", 2 ** 31 - 1, 64, "sha512"));
    console.log("true");
    process.exit(0);
  },

  "collects during prompt"() {
    const thread = collectDuring(() => prompt(""));
    console.error("collected");
    return thread.join();
  },

  "one question at a time"() {
    const threads = [
      collectDuring(() => confirm("A")),
      collectDuring(() => alert("B")),
      collectDuring(() => confirm("C")),
      collectDuring(() => prompt("E", { toString: () => prompt("D") } as any)),
    ];
    console.log("ready");
    return threads.map(thread => thread.join());
  },

  "a question behind a long write"() {
    const threads = range(2).map(() => {
      const message = { isConverted: false, toString: () => ((message.isConverted = true), "Q") };
      const thread = new Thread(() => confirm(message as any));
      while (!message.isConverted) Bun.sleepSync(1);
      // The thread is in line before it next lets a collection run.
      Bun.gc(true);
      return thread;
    });
    writeUntilQueued();
    return threads.map(thread => thread.join());
  },

  "a question ahead of a long write"() {
    const first = confirm("Q");
    writeUntilQueued();
    return [first, confirm("Q")];
  },

  "compression and key derivation": () =>
    onThreads(async i => {
      const zlib = require("node:zlib");
      const { scryptSync } = require("node:crypto");
      const data = Buffer.alloc(100_000, `data${i}`);
      const hash = await here(Bun.password.hash(`${i}`, { algorithm: "bcrypt", cost: 4 }));
      return [
        data.equals(Bun.gunzipSync(Bun.gzipSync(data))),
        data.equals(Bun.zstdDecompressSync(Bun.zstdCompressSync(data))),
        data.equals(zlib.inflateSync(zlib.deflateSync(data))),
        Bun.password.verifySync(`${i}`, hash),
        scryptSync("password", "NaCl", 4, { N: 1024, r: 8, p: 16 }).toString("hex"),
      ].join();
    }),

  async "fetch"() {
    using server = serve(async request => new Response(await request.text()));
    const url = server.url.href;
    return await onThreads(async i => {
      const post = async (n: number) => (await fetch(url, { method: "POST", body: `${i}${n}` })).text();
      return (await Promise.all(range(3).map(n => here(post(n))))).join();
    });
  },

  async "location of another thread's server"() {
    using server = serve(() => new Response());
    const location = () => `${server.url} ${server.hostname} ${server.port}`;
    return (await onThreads(location)).map(seen => seen.replaceAll(`${server.port}`, "PORT"));
  },

  async "a server on each thread, over shared state"() {
    const stats = { requests: 0 };
    const results = await onThreads(async () => {
      const self = Thread.current;
      using server = serve(() => (Atomics.add(stats, "requests", 1), new Response(`${Thread.current === self}`)));
      return [...new Set(await Promise.all(range(10).map(() => get(server.url.href))))].join();
    });
    return [results, stats.requests];
  },

  async "handler that another thread resumes"() {
    const storage = new AsyncLocalStorage<string>();
    const self = Thread.current;
    const settledElsewhere = () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      setImmediate(() => new Thread(resolve));
      return promise;
    };
    using server = storage.run("store", () =>
      serve(
        async ({ url }) => {
          await settledElsewhere();
          if (url.endsWith("throw")) throw new Error("thrown");
          return Response.json(Thread.current === self, { headers: { "x-made": "elsewhere" } });
        },
        { error: (error: Error) => new Response(`${error.message} ${Thread.current === self} ${storage.getStore()}`) },
      ),
    );
    const response = await fetch(server.url);
    return [await response.json(), response.headers.get("x-made"), await get(`${server.url}throw`)];
  },

  async "handler that races with the thread that settles it"() {
    using server = serve(() => {
      const response = new Response("ok");
      return new Promise(resolve => new Thread(resolve, response));
    });
    let count = 0;
    while (count < 100 && (await get(server.url.href)) === "ok") count++;
    return count;
  },

  "WebSocket": () =>
    onThreads(async i => {
      using server = Bun.serve({
        port: 0,
        fetch: (request, server) => void server.upgrade(request),
        websocket: { message: (socket, message) => void socket.send(message) },
      });
      const { promise, resolve, reject } = Promise.withResolvers();
      const socket = new WebSocket(server.url);
      socket.onopen = () => socket.send(`${i}`);
      socket.onmessage = ({ data }) => (resolve(data), socket.close());
      socket.onerror = reject;
      return await here(promise);
    }),

  "TCP and UDP": () =>
    onThreads(async i => {
      const hostname = "127.0.0.1";
      const [tcp, udp] = [Promise.withResolvers(), Promise.withResolvers()];
      using listener = Bun.listen({ hostname, port: 0, socket: { data: (socket, data) => void socket.end(data) } });
      await Bun.connect({
        hostname,
        port: listener.port,
        socket: { open: socket => void socket.write(`${i}`), data: (_, data) => tcp.resolve(data) },
      });
      const socket = await Bun.udpSocket({ hostname, socket: { data: (_, data) => udp.resolve(data) } });
      socket.send(`${i}`, socket.port, hostname);
      const result = `${await here(tcp.promise)}${await here(udp.promise)}`;
      socket.close();
      return result;
    }),

  "node:http": () =>
    onThreads(async i => {
      const server = require("node:http").createServer((_: unknown, response: any) => response.end(`${i}`));
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      const text = await get(`http://127.0.0.1:${server.address().port}`);
      server.close();
      return text;
    }),

  async "handles of another thread"() {
    using server = serve(() => new Response());
    using listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const writer = Bun.file("file").writer();
    const { promise, resolve } = Promise.withResolvers<any>();
    const http = require("node:http").createServer((_: unknown, response: unknown) => resolve(response));
    await new Promise(resolve => http.listen(0, "127.0.0.1", resolve));
    const reply = get(`http://127.0.0.1:${http.address().port}`);
    const response = await promise;
    const { socket } = response;
    const connection = Reflect.ownKeys(socket)
      .map(key => socket[key])
      .find(value => value && typeof value === "object" && "closeIfIdle" in value);

    const uses = [() => server.stop(), () => listener.stop(), () => writer.write("x"), () => connection.close()];
    const errors = await Promise.all(uses.map(use => onThread(use).then(String, error => error.name)));
    response.end("still open");
    const text = await reply;
    http.close();
    return [errors, text];
  },

  "spawn and shell": () =>
    onThreads(async i => {
      const child = Bun.spawn([process.env.TEST_BUN!, "-p", `"${i}"`]);
      const results = [here(child.stdout.text()), here(child.exited), here(Bun.$`echo ${i} > f${i}; ls f${i}`.text())];
      return (await Promise.all(results)).join("");
    }),

  async "dns"() {
    const dns = require("node:dns");
    const server = await Bun.udpSocket({
      hostname: "127.0.0.1",
      socket: {
        data(socket, query, port, address) {
          const question = query.subarray(12, query.indexOf(0, 12) + 5);
          const header = [query[0], query[1], 0x81, 0x80, 0, 1, 0, 1, 0, 0, 0, 0];
          const answer = [0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 10, 0, 0, query[13] - 48];
          socket.send(Buffer.from([...header, ...question, ...answer]), port, address);
        },
      },
    });
    const address = `127.0.0.1:${server.port}`;
    dns.getServers();
    await onThread(() => dns.setServers([address]));
    if (dns.getServers().join() !== address) throw new Error("The servers are not shared");
    const results = await onThreads(async i => {
      const local: any = await here(dns.promises.lookup("localhost", 4));
      return `${local.address} ${await here(dns.promises.resolve4(`${i}.test`))}`;
    });
    server.close();
    return results;
  },

  async "TLS defaults"() {
    const tls = JSON.parse(process.env.TEST_TLS!);
    const { setDefaultCACertificates } = require("node:tls");
    using server = serve(() => new Response("trusted", { headers: { connection: "close" } }), { tls });
    const url = server.url.href;
    const attempt = () => get(url).catch(() => "refused");
    const both = async () => `${await attempt()} ${await onThread(attempt)}`;
    const results = [await both()];
    setDefaultCACertificates([tls.cert]);
    results.push(await both());
    await onThread(() => setDefaultCACertificates([]));
    results.push(await both());
    await onThread(() => (process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"));
    results.push(await both());
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "1";
    results.push(await both());
    return results;
  },

  async "Bun.Transpiler after the proxy variables have changed"() {
    using origin = serve(() => new Response("direct"));
    using proxy = serve(() => new Response("proxied"));
    const url = origin.url.href;
    process.env.http_proxy = proxy.url.href;
    delete process.env.no_proxy;
    const ofThread = await onThread(() => {
      new Bun.Transpiler();
      // This hands the thread's copy of all of them to the others.
      process.env.https_proxy = "";
      return get(url);
    });
    return [ofThread, await get(url)];
  },

  "spawn while the environment changes"() {
    const junk = Buffer.alloc(Buffer.byteLength(process.env.PATH!), "x");
    const blobs: Blob[] = [];
    const spawnDuring = (change: () => unknown) =>
      Bun.spawnSync([process.env.TEST_COMMAND!, "--version"], {
        get cwd() {
          change();
          for (let i = 0; i < 500; i++) blobs.push(new Blob([junk]));
          return undefined;
        },
      }).exitCode;
    return onThread(() => [
      // This gives the thread its own copy of the environment.
      spawnDuring(() => (process.env.no_proxy = "a")),
      spawnDuring(() => new Bun.Transpiler()),
      spawnDuring(() => delete process.env.no_proxy),
    ]);
  },

  async "proxy variables"() {
    using origin = serve(() => new Response("direct"));
    using proxy = serve(() => new Response("proxied"));
    const [url, proxyURL] = [origin.url.href, proxy.url.href];
    const both = async () => `${await get(url)} ${await onThread(() => get(url))}`;
    const results = [await both()];
    await onThread(() => (process.env.http_proxy = proxyURL));
    results.push(await both());
    delete process.env.http_proxy;
    results.push(await both());
    return results;
  },

  async "children get the proxy variables that another thread has changed"() {
    const cmd = [process.env.TEST_BUN!, "-e", "console.write(process.env.https_proxy ?? 'none')"];
    new Thread(() => (process.env.https_proxy = "a")).join();
    const first = Bun.spawnSync(cmd).stdout.toString();
    new Thread(() => delete process.env.https_proxy).join();
    await using second = Bun.spawn(cmd);
    const state = { step: 0 };
    const advance = () => (Atomics.add(state, "step", 1), Atomics.notify(state, "step"));
    const third = new Thread(() => {
      advance();
      Atomics.wait(state, "step", 1);
      return Bun.spawnSync(cmd).stdout.toString();
    });
    Atomics.wait(state, "step", 0);
    process.env.https_proxy = "b";
    advance();
    return [first, await second.stdout.text(), third.join()];
  },

  async "settings that a joined thread has changed"() {
    using proxy = serve(() => new Response("proxied"));
    using origin = serve(() => new Response("direct"));
    const url = proxy.url.href;
    new Thread(() => (process.env.http_proxy = url)).join();
    return await get(origin.url.href);
  },

  "development mode"() {
    const isInDevelopment = () => {
      using server = serve(() => new Response());
      return server.development;
    };
    // Under --hot the process would stay.
    setImmediate(() => process.exit());
    return [isInDevelopment(), new Thread(isInDevelopment).join()];
  },

  "error in the handler of a thread's server": () =>
    onThread(async () => {
      const handle = ({ url }: Request) => {
        if (url.endsWith("throw")) throw new Error("not handled");
        return new Response("still serving");
      };
      using server = serve(handle, { development: false });
      return [(await fetch(`${server.url}throw`)).status, await get(server.url.href)];
    }),

  async "TLS over a duplex of another thread"() {
    const { Duplex } = require("node:stream");
    const { promise: hello, resolve } = Promise.withResolvers();
    const duplex = new Duplex({ read() {}, write: resolve });
    const socket = require("node:tls").connect({ socket: duplex });
    await hello;
    const listeners: Function[] = duplex.listeners("data");
    const emit = () => listeners.forEach(listener => listener(Buffer.from("x")));
    const error = await onThread(emit).then(String, error => error.name);
    socket.destroy();
    return error;
  },

  async "process.send"() {
    new Thread(() => {
      const message = { connected: process.connected };
      process.send!(message);
      message.connected = false;
    }).join();
    process.send!("after join");
    const { promise: sent, resolve } = Promise.withResolvers();
    await onThread(() => process.send!("with callback", resolve));
    const withHandle = await onThread(() => process.send!("", {} as any)).catch(error => error.name);
    const connected = new Thread(() => (process.send!("last"), process.disconnect!(), process.connected)).join();
    return [await sent, withHandle, connected, process.connected];
  },

  "callback of process.send": () =>
    onThread(() => {
      const state = { calledOn: -1 };
      process.send!("sent", () => (state.calledOn = Thread.current.id));
      while (state.calledOn < 0);
      return state.calledOn;
    }),

  "process.channel.unref"() {
    process.on("message", () => {});
    new Thread(() => process.channel!.unref());
  },

  "process.send is the last thing that the process does"() {
    new Thread(() => setImmediate(() => process.send!("last")));
  },

  "process.send, then the main thread exits"() {
    new Thread(() => process.send!("last", () => console.log("called back"))).join();
    process.exit();
  },

  "process.send, then the sender exits"() {
    process.on("exit", () => process.send!("last"));
    new Thread(() => process.exit()).join();
  },

  "process.send while the main thread exits"() {
    const state = { sent: 0 };
    new Thread(() => {
      for (; ; Atomics.add(state, "sent", 1)) process.send!("more", () => {});
    });
    while (!Atomics.load(state, "sent"));
    process.exit();
  },

  async "Redis"() {
    // The first thread that asks for it makes it, and a later one reuses that native thread.
    const results = [await onThread(() => Bun.redis.echo("first")), await onThread(() => Bun.redis.echo("second"))];
    const { redis } = Bun;
    results.push(await redis.echo("main"), ...(await onThreads(i => here(redis.echo(`${i}`)))));

    let connections = 0;
    const client = await onThread(async () => {
      const client = new Bun.RedisClient();
      client.onconnect = () => connections++;
      await client.echo("left open");
      return client;
    });
    return [results.join(), connections, await Promise.try(() => client.echo("")).catch(error => error.name)];
  },

  async "CSRF secret"() {
    return (await onThreads(() => Bun.CSRF.generate())).map(token => Bun.CSRF.verify(token));
  },

  async "Postgres"() {
    const message = (type: string, body: string) => `${type}\0\0\0${String.fromCharCode(body.length + 4)}${body}`;
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(socket, data) {
          if (data[0] === 0) socket.write(message("R", "\0\0\0\0") + message("Z", "I"));
          else if (data.includes("delete")) socket.write(message("C", "DELETE 3\0") + message("Z", "I"));
          else socket.end();
        },
      },
    });
    const url = `postgres://user@127.0.0.1:${server.port}/db`;
    const query = async () => {
      await using sql = new Bun.SQL(url, { max: 1 });
      return (await sql`delete from t`.simple()).count;
    };
    return [await query(), ...(await onThreads(query))];
  },
};

const HEAD = "HTTP/1.1 200 OK\r\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n";
const UPGRADE_HEAD = "HTTP/1.1 101 Switching Protocols\r\nConnection: upgrade\r\nUpgrade: test\r\n\r\n";
const chunk = (text: string) => `${text.length.toString(16)}\r\n${text}\r\n`;
const FLOOD_LIMIT = 1024;
const filler = Buffer.alloc(1 << 16, ".").toString();

/** The thread that would report an error may be blocked. */
function fail(error: unknown): never {
  console.error(error);
  process.exit(1);
}

/** The server of one request, on its own thread. `tell()` makes it act. The body is `<p id=0><p id=1>...`. */
function startPeer(tls?: Bun.TLSOptions, upgrades = false) {
  const state = { url: "", control: "", received: "", sent: 0, hasEnded: false, isReady: 0 };
  async function listen() {
    const connected = Promise.withResolvers<Bun.Socket>();
    connected.promise.catch(fail);
    let socket: Bun.Socket;
    let unsent = "";
    let head = upgrades ? UPGRADE_HEAD : HEAD;
    let floods = false;
    let isOver = false;
    const frame = upgrades ? String : chunk;
    const next = (padding = "") => frame(`<p id=${state.sent++}>${padding}`);
    function send(text: string) {
      unsent += head + text;
      head = "";
      unsent = unsent.slice(Math.max(0, socket.write(unsent)));
      if (upgrades && isOver && !unsent) socket.shutdown();
    }
    function flood() {
      while (floods && !unsent && state.sent < FLOOD_LIMIT) send(next(filler));
    }
    const listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls,
      allowHalfOpen: upgrades,
      socket: {
        end: () => void (state.hasEnded = true),
        handshake: it => connected.resolve(it),
        data: (it, data) => ((state.received += data), connected.resolve(it)),
        drain: () => void (unsent && (send(""), flood())),
        error: (_, error) => connected.reject(error),
        close: () => connected.reject(new Error("closed before the request")),
      },
    });
    const actions: Record<string, () => unknown> = {
      nothing() {},
      head: () => send(""),
      chunk: () => send(next()),
      large: () => send(next(filler)),
      flood: () => ((floods = true), flood()),
      last: () => ((floods = false), (isOver = true), send(next() + frame(""))),
      reset: () => socket.terminate(),
      redirect: () =>
        socket.write(`HTTP/1.1 303 See Other\r\nLocation: ${control.url}nothing\r\nContent-Length: 0\r\n\r\n`),
    };
    const control = serve(async request => {
      const action = new URL(request.url).pathname.slice(1);
      if (action === "stop") (listener.stop(true), control.stop());
      else ((socket = await connected.promise), actions[action]());
      return new Response("<p id=control>");
    });
    state.url = `${tls ? "https" : "http"}://127.0.0.1:${listener.port}/`;
    state.control = control.url.href;
    Atomics.store(state, "isReady", 1);
    Atomics.notify(state, "isReady");
  }
  new Thread(() => listen().catch(fail));
  Atomics.wait(state, "isReady", 0);

  /** Blocks until the HTTP thread has seen what the peer did: it has finished a later request. */
  function tell(...actions: string[]) {
    new Thread(async () => {
      for (const action of actions) for (const path of [action, "nothing"]) await get(state.control + path).catch(fail);
    }).join();
  }
  return { state, tell, stop: () => get(state.control + "stop") };
}

type Transfer = ReturnType<typeof startPeer> & {
  tls?: Bun.TLSOptions;
  controller: AbortController;
  ids: string[];
  callback(): any;
  onLaterElement?(): void;
};

async function upload(it: Transfer, pull: () => void, didStart = () => {}) {
  const body = new ReadableStream({ pull }, { highWaterMark: 0 });
  const tls = it.tls && checking(it, () => it.tell("nothing"));
  const response = fetch(it.state.url, { method: "POST", body, tls, signal: it.controller.signal });
  didStart();
  for (const [, id] of (await (await response).text()).matchAll(/id=(\w+)/g)) it.ids.push(id);
}

const checking = ({ tls, state }: Transfer, check: () => any) => ({
  ca: tls!.cert,
  checkServerIdentity() {
    const verdict = check();
    return state.received ? fail("sent before the verdict") : verdict;
  },
});

function rewrite(it: Transfer, response: Response) {
  const element = (p: any) => (it.ids.push(p.getAttribute("id")) === 1 ? it.callback() : it.onLaterElement?.());
  const text = new HTMLRewriter().on("p", { element }).transform(response).text();
  it.tell("chunk");
  return text;
}

async function upgrade(it: Transfer, { halfCloses = false } = {}) {
  const body = new ReadableStream({ pull: stream => void (halfCloses && stream.close()) }, { highWaterMark: 0 });
  const headers = { Connection: "upgrade", Upgrade: "test" };
  const response = fetch(it.state.url, { headers, body, signal: it.controller.signal });
  it.tell("head");
  const upgraded = await response;
  it.tell("nothing");
  if (it.state.hasEnded !== halfCloses) fail(`half-closed: ${it.state.hasEnded}`);
  return rewrite(it, upgraded);
}

/** Each calls `callback` once, while it handles news from the HTTP thread. */
const callbacksOfTransfer: Record<string, (it: Transfer) => Promise<unknown>> = {
  "the first pull": it => upload(it, it.callback),
  "the first pull after checkServerIdentity": it => upload(it, it.callback),
  // Microtasks run right after that pull if the response is there already.
  "a microtask of the first pull": it =>
    upload(
      it,
      () => queueMicrotask(it.callback),
      () => it.tell("chunk"),
    ),
  async "a handler of the body"(it) {
    const response = fetch(it.state.url, { signal: it.controller.signal });
    it.tell("head");
    return rewrite(it, await response);
  },
  "a handler of an upgraded connection": it => upgrade(it),
  "a handler of a half-closed upgraded connection": it => upgrade(it, { halfCloses: true }),
  "a handler of an S3 download"(it) {
    const client = new Bun.S3Client({ endpoint: it.state.url, bucket: "b", accessKeyId: "a", secretAccessKey: "s" });
    return rewrite(it, new Response(client.file("key").stream()));
  },
  "checkServerIdentity": it => fetch(it.state.url, { tls: checking(it, it.callback), signal: it.controller.signal }),
};

const eventsOfTransfer: Record<string, (it: Transfer) => unknown> = {
  "more chunks": ({ tell }) => (tell("chunk", "chunk"), void setImmediate(tell, "last")),
  "the last chunk": ({ tell }) => tell("chunk", "last"),
  "a reset": ({ tell }) => tell("reset"),
  "a chunk and a reset": ({ tell }) => tell("chunk", "reset"),
  "a reset and a refusal": ({ tell }) => (tell("reset"), new RangeError("refused")),
  "a reset in a getter of the result": ({ tell }) =>
    Object.defineProperty(Promise.resolve(), "constructor", { get: () => (tell("reset"), Promise) }),
  "a redirect": ({ tell }) => tell("redirect", "nothing", "nothing"),
  "an abort": ({ tell, controller }) => (tell("nothing"), controller.abort(), tell("nothing")),
  "a flood"({ tell, state }) {
    tell("flood");
    for (let before = -1; before !== state.sent; tell("nothing", "nothing")) before = state.sent;
    if (state.sent >= FLOOD_LIMIT) fail("no backpressure");
    tell("last");
  },
  "a chunk for each call, one in each turn of the event loop"(it) {
    let callsInTurn = 0;
    it.onLaterElement = () => {
      if (!callsInTurn++)
        setImmediate(() => (callsInTurn > 1 ? fail(`${callsInTurn} calls in a turn`) : (callsInTurn = 0)));
      if (it.ids.length <= 12) it.tell(it.ids.length < 12 ? "chunk" : "last");
    };
    it.onLaterElement();
  },
};

async function transfer(place: string, event: (it: Transfer) => unknown) {
  const tls = place.includes("checkServerIdentity") ? JSON.parse(process.env.TEST_TLS!) : undefined;
  const it: Transfer = {
    ...startPeer(tls, place.includes("upgraded")),
    tls,
    controller: new AbortController(),
    ids: [],
    callback() {
      const result = event(it);
      Bun.gc(true);
      return result;
    },
  };
  const outcome = await callbacksOfTransfer[place](it).then(
    () => (it.ids.length && it.ids.join() === range(it.state.sent).join() ? "whole" : it.ids.join()),
    error => [...it.ids, typeof error.code === "string" ? error.code : error.name].join(),
  );
  await it.stop();
  return outcome;
}

for (const place in callbacksOfTransfer) {
  for (const [name, event] of Object.entries(eventsOfTransfer))
    scenarios[`${name} during ${place}`] = async () => [
      await transfer(place, event),
      await onThread(() => transfer(place, event)),
    ];

  scenarios[`the thread is terminated during ${place}`] = () => {
    const state = { isInside: 0 };
    function stay({ tell }: Transfer) {
      tell("chunk");
      Atomics.store(state, "isInside", 1);
      Atomics.notify(state, "isInside");
      Atomics.wait(state, "isInside", 1);
    }
    new Thread(() => transfer(place, stay).then(fail, fail));
    Atomics.wait(state, "isInside", 0);
    console.log('"exiting"');
    process.exit(0);
  };
}

scenarios["unread body"] = async () => {
  const { heapStats } = await import("bun:jsc");
  const extra = () => heapStats().extraMemorySize - process.memoryUsage().arrayBuffers;
  const { state, tell, stop } = startPeer();
  const body = new ReadableStream({ pull: () => tell("head") }, { highWaterMark: 0 });
  const response = await fetch(state.url, { method: "POST", body });
  await new Promise(setImmediate);
  const before = extra();
  tell("large", "large", "large");
  // With small socket buffers they take many round trips.
  let isCounted = false;
  for (let i = 0; i < 100 && !isCounted; i++) {
    await Bun.sleep(30);
    isCounted = extra() - before >= 3 * filler.length;
  }
  tell("last");
  const text = await response.text();
  await stop();
  return [isCounted, text.replaceAll(filler, "")];
};

scenarios["downloads after an uncaught error"] = () =>
  void setImmediate(async () => {
    reportError("uncaught");
    for (const place of ["a handler of the body", "a handler of an S3 download"])
      console.log(await transfer(place, eventsOfTransfer["the last chunk"]));
    process.exit(0);
  });

scenarios["download() for the REPL"] = () => {
  const download = (place: string) =>
    void transfer(place, it => (Object.assign(globalThis, { ids: it.ids }), it.tell("chunk", "chunk")));
  Object.assign(globalThis, { download });
};

const result = await scenarios[process.argv[2]]();
if (result !== undefined) console.log(JSON.stringify(result));
