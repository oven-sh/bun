// What keeps a process alive. A child makes things, changes them, and says if it is still there a moment later.
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import readline from "node:readline";
import timers from "node:timers/promises";
import tls from "node:tls";
import zlib from "node:zlib";
import { begin, chance, log, main, nothing, pick, sleep, steps } from "./kit.js";
import { listen, secured } from "./wire.js";

async function child(seed, [port, securePort]) {
  begin(seed);
  const note = line => fs.writeSync(1, line + "\n");
  const choose = (...names) => ((names = pick(...names)), note(">" + names), names);
  const changes = {};
  const offer = (label, o, names) => names.split(" ").forEach(name => (changes[`${label}.${name}`] = () => o[name]()));
  const stream = (label, s, more = "") => (offer(label, s.on("error", nothing), "pause resume read destroy" + more), s);
  const socket = (label, s) => (
    (changes[`${label}.write`] = () => s.write("x")),
    (changes[`${label}.timeout`] = () => s.setTimeout(1e5)),
    stream(label, s, " ref unref end")
  );
  function web(label, s, reader) {
    changes[`${label}.read`] = () => (reader ??= s.getReader()).read();
    changes[`${label}.release`] = () => (reader = reader?.releaseLock());
    changes[`${label}.cancel`] = () => (reader ?? s).cancel();
  }
  const signal = (controller = new AbortController()) => (offer("signal", controller, "abort"), controller.signal);
  const url = () => `http://127.0.0.1:${port}/${choose("whole", "part", "silent")}`;
  const script = () => ["-c", choose("exec sleep 2", "echo a; exec sleep 2", "sleep 2 &", "echo a", "exec cat")];
  const THINGS = {
    timer: () => offer("timer", pick(setTimeout, setInterval)(nothing, 1e5), "ref unref refresh close"),
    promise: () => void timers.setTimeout(1e5, 0, { ref: choose(true, false), signal: signal() }).catch(nothing),
    timeout: () => (AbortSignal.timeout(1e5).onabort = nothing),
    listener: () => process.on("SIGUSR2", nothing),
    server: () =>
      offer("server", { net, http }[choose("net", "http")].createServer().listen(0, "127.0.0.1"), "ref unref close"),
    serve: () => offer("serve", Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: nothing }), "ref unref stop"),
    socket: () => socket("socket", net.connect(port, "127.0.0.1")),
    secure: () => socket("secure", tls.connect({ port: securePort, host: "127.0.0.1", rejectUnauthorized: false })),
    async accepted() {
      const server = { net, http }[choose("net", "http")].createServer().listen(0, "127.0.0.1");
      await once(server, "listening");
      net.connect(server.address().port, "127.0.0.1").on("error", nothing).unref();
      (stream("accepted", (await once(server, "connection"))[0], " ref unref end"), server[choose("unref", "close")]());
    },
    fetch: () => void fetch(url(), { signal: signal() }).then(response => web("body", response.body), nothing),
    get: () =>
      offer(
        "request",
        http
          .get(
            url(),
            { agent: choose(undefined, false), signal: signal() },
            response => (stream("response", response), offer("its", response.socket, "unref")),
          )
          .on("error", nothing),
        "destroy",
      ),
    websocket: () => offer("websocket", new WebSocket(`ws://127.0.0.1:${port}/silent`), "close terminate"),
    spawn() {
      const c = spawn("sh", script(), {
        stdio: [choose("pipe", "ignore"), choose("pipe", "ignore"), "ignore"],
        detached: chance(0.3),
      });
      if (choose("detach", "keep") === "detach") (c.unref(), c.stdout?.resume());
      (offer("child", c, "ref unref kill"),
        c.stdout && stream("stdout", c.stdout, " ref unref"),
        c.stdin && offer("stdin", c.stdin.on("error", nothing), "end destroy"));
    },
    execFile: () =>
      offer("exec", execFile("sh", script(), { timeout: choose(0, 1e5), signal: signal() }, nothing), "unref kill"),
    subprocess(
      c = Bun.spawn(["sh", ...script()], {
        stdout: choose("pipe", "ignore"),
        stderr: "ignore",
        timeout: choose(undefined, 1e5),
      }),
    ) {
      if (choose("detach", "keep") === "detach") c.unref();
      (offer("subprocess", c, "ref unref kill"), choose(true, false) && c.stdout && web("output", c.stdout));
    },
    watch: () =>
      offer(
        "watch",
        fs.watch(".", { persistent: choose(true, false), recursive: chance(0.3), signal: signal() }),
        "ref unref close",
      ),
    watchFile: () => (
      offer("watchFile", fs.watchFile("x", { persistent: choose(true, false) }, nothing), "ref unref"),
      (changes.unwatch = () => fs.unwatchFile("x"))
    ),
    input: () => (
      stream("input", process.stdin, " ref unref"),
      ["on", "off"].forEach(how =>
        ["data", "readable"].forEach(name => (changes[`${how}.${name}`] = () => process.stdin[how](name, nothing))),
      )
    ),
    lines: () => offer("lines", readline.createInterface({ input: process.stdin }), "pause resume close"),
    bunInput: () => web("bunInput", Bun.stdin.stream()),
    gzip: () => stream("gzip", zlib.createGzip(), " end flush").write(Buffer.alloc(1e5)),
  };
  await THINGS[choose(...Object.keys(THINGS))]();
  for (const _ of steps(4)) {
    await sleep(25);
    if (chance(0.06)) (choose("engine"), new FormData());
    else if (chance(0.7)) Promise.try(changes[choose(...Object.keys(changes))]).catch(nothing);
  }
  setTimeout(() => (note("held"), process.exit()), 250).unref();
}
async function parent() {
  const reply = head => `HTTP/1.1 200 OK\r\nContent-Length: ${head.includes("whole") ? 1 : 2}\r\n\r\na`;
  const port = await listen(
    socket => socket.on("data", head => /whole|part/.test(head) && socket.write(reply(head))),
    "PORT",
  );
  const ports = `${port} ${await secured(port)}`;
  main(async seed => {
    const self = [
      process.execPath,
      ...(process.execPath === process.env.PLAIN_BUN ? [process.argv[1]] : []),
      `${seed}`,
      "1",
      process.argv[4] ?? "",
    ];
    const running = Bun.spawn(self, {
      stdin: "pipe",
      stderr: "ignore",
      env: { ...process.env, PORTS: ports },
      timeout: 30e3,
    });
    const lines = (await running.stdout.text()).trim().split("\n");
    const end = lines.at(-1) === "held" ? lines.pop() : "free";
    for (const line of lines) log(line);
    (log(`${end} ${lines[0].slice(1)}`, await running.exited), running.stdin.end(), [...steps(4)]);
  });
}
process.env.PORTS ? child(+process.argv[2], process.env.PORTS.split(" ").map(Number)) : parent();
