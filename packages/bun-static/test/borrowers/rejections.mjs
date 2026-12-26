// The program rejects a promise in an event that leaves the engine quiet. The engine rejects one in the next event.
import { createServer } from "node:http";
import { connect } from "node:net";
import { runInThisContext } from "node:vm";

const [nothing, theirs] = runInThisContext(`[() => {}, () => void Promise.reject("second")]`);
const ours = () => void Promise.reject("first");
const first = {
  event: () => (ours(), process.nextTick(() => {})),
  tick: () => process.nextTick(ours),
  job: () => queueMicrotask(ours),
}[process.argv[2]];
const steps = [() => (nothing(), first()), theirs];
process.on("unhandledRejection", reason => console.log(reason));
const server = createServer((request, response) => {
  request.on("data", () => steps.shift()());
  request.on("end", () => (response.end(), server.close()));
  response.flushHeaders();
}).listen(0, "127.0.0.1", () => {
  const socket = connect(server.address().port, "127.0.0.1");
  socket.write("POST / HTTP/1.1\r\nHost: a\r\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n");
  socket.once("data", () => socket.write("1\r\na\r\n1\r\nb\r\n0\r\n\r\n"));
});
