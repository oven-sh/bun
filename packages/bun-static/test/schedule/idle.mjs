// Prints the bytes that each idle connection takes, in the heap and in all.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { leaf as cert, key } from "../system/peers/network.json";

const [name, bun] = process.argv.slice(2);
const COUNT = 4000;
const CLIENT = `
  const [module, port, name] = process.argv.slice(1), sockets = [];
  const { once } = require("node:events");
  async function connect() {
    const socket = require(module).connect({ port: +port, host: "127.0.0.1", rejectUnauthorized: false });
    sockets.push(socket.on("error", () => {}).on("close", () => process.exit()));
    if (name === "silent") return once(socket, "connect");
    socket.write("GET / HTTP/1.1\\r\\nHost: a\\r\\nCookie: " + "a".repeat(850) + "\\r\\n\\r\\n");
    await once(socket, "data");
  }
  for await (const count of console) {
    while (sockets.length < count) await Promise.all(Array.from({ length: 4 }, connect));
    console.log();
  }
  process.exit();`;

const measure = () => {
  Bun.gc(true);
  const all = 1024 * parseInt(readFileSync("/proc/self/status", "utf8").split("RssAnon:")[1]);
  return { heap: process.memoryUsage().heapUsed, all };
};
async function costOf(growTo) {
  await growTo(COUNT / 2);
  const before = measure();
  await growTo(COUNT / 2 + COUNT);
  const after = measure();
  return { heap: (after.heap - before.heap) / COUNT, all: (after.all - before.all) / COUNT };
}
async function serve({ createServer }, module, identity) {
  const answer = (request, response) => response.end(request.rawHeaders.at(-1).slice(0, 300));
  const server = createServer({ ...identity, keepAliveTimeout: 600_000 }, answer);
  await once(server.listen(0, "127.0.0.1"), "listening");
  const stdio = ["pipe", "pipe", "inherit"];
  const { stdin, stdout } = spawn(bun, ["-e", CLIENT, module, server.address().port, name], { stdio }).on("exit", () =>
    process.exit(1),
  );
  let accepted = 0;
  server.on("connection", () => accepted++);
  return costOf(async count => {
    (stdin.write(count + "\n"), await once(stdout, "data"));
    while (accepted < count) await once(server, "connection");
  });
}

/** As a socket, it has many fields, and gets more later. */
// prettier-ignore
class Large {
  a0; a1; a2; a3; a4; a5; a6; a7; a8; a9; b0; b1; b2; b3; b4; b5; b6; b7; b8; b9; c0; c1; c2; c3; c4; c5; c6; c7; c8; c9;
  d0; d1; d2; d3; d4; d5; d6; d7; d8; d9; e0; e1; e2; e3; e4; e5; e6; e7; e8; e9;
}
// prettier-ignore
class Huge extends Large {
  g0; g1; g2; g3; g4; g5; g6; g7; g8; g9; h0; h1; h2; h3; h4; h5; h6; h7; h8; h9; i0; i1; i2; i3; i4; i5; i6; i7; i8; i9;
  j0; j1; j2; j3; j4; j5; j6; j7; j8; j9; k0; k1; k2; k3; k4; k5; k6; k7; k8; k9;
}
const kept = (globalThis.kept = []);
function addInstances(count) {
  while (kept.length < count) {
    const instance = kept[kept.push(new Large()) - 1];
    instance.f0 = instance.f1 = instance.f2 = count;
  }
}

const CASES = {
  http: () => serve(http, "node:net"),
  https: () => serve(https, "node:tls", { key, cert }),
  silent: () => serve(https, "node:net", { key, cert }),
  instance: () => costOf(addInstances),
  outlier() {
    const first = kept[kept.push(new Large()) - 1];
    for (const key of Object.getOwnPropertyNames(Math)) first[key] = 0;
    return costOf(count => {
      while (kept.length < count) kept.push(new Large());
    });
  },
  huge() {
    while (kept.length < 200) {
      const early = kept[kept.push(new Huge()) - 1];
      for (const key of Object.getOwnPropertyNames(Math).slice(0, 30)) early[key] = 0;
    }
    return costOf(count => {
      while (kept.length < count) kept.push(new Huge());
    });
  },
};
console.log(JSON.stringify(await CASES[name]()));
process.exit();
