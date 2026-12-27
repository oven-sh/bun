// For each chunk of a request, the engine and the program leave something to do, or nothing. All of that comes before the next chunk.
import { statSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { runInThisContext } from "node:vm";

const lines = [];
const log = what => void lines.push(what);
const theirs = runInThisContext(`log => {
  const storage = new (process.getBuiltinModule("async" + "_hooks")["AsyncLocal" + "Storage"])();
  const file = (process.getBuiltinModule("fs").writeFileSync("written", ""), Bun.file("written").writer());
  return {
    n() {},
    s: () => log("store " + storage.getStore()),
    e: () => storage["enter" + "With"](1),
    t: () => process.nextTick(log, "their tick"),
    j: () => queueMicrotask(() => log("their job")),
    // This is flushed behind the jobs.
    w: () => void file.write("x"),
  };
}`)(log);
const ours = [
  step => step(),
  step => (process.nextTick(log, "tick"), queueMicrotask(() => log("job")), step()),
  step => (step(), process.nextTick(log, "tick"), queueMicrotask(() => log("job"))),
  step => (theirs.n(), process.nextTick(step), process.nextTick(log, "tick"), queueMicrotask(() => log("job"))),
  step => (theirs.n(), queueMicrotask(step), queueMicrotask(() => (log("job"), process.nextTick(log, "tick")))),
];
const isPlain = process.argv[2] === "plain";
let seed = Number(process.argv[2]);
const below = n => (isPlain ? 0 : ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 12) % n);
const server = createServer((request, response) => {
  request.on("data", chunk => {
    log(`${chunk} ${statSync("written").size}`);
    ours[below(ours.length)](() => theirs[chunk]());
  });
  request.on("end", () => (response.end(), server.close(), console.log(lines.join("\n"))));
  response.flushHeaders();
}).listen(0, "127.0.0.1", () => {
  const socket = connect(server.address().port, "127.0.0.1");
  const body = Array.from({ length: 1000 }, () => `1\r\n${"nnssetjw"[below(8)]}\r\n`).join("");
  socket.write("POST / HTTP/1.1\r\nHost: a\r\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n");
  socket.once("data", () => socket.write(body + "0\r\n\r\n"));
});
