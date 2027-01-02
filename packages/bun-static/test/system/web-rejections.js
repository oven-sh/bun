// The handler of a message can still catch what was rejected as it was sent.
import net from "node:net";

// If it imported a file, Bun would run this in a task, unless it is compiled.
const { log } = console;
const startEngine = () => process.env.ENGINE_AT && new Function("/* bun:jsc */")();
process.on("unhandledRejection", reason => log("unhandled", reason));
function rejectAndPost(where, next) {
  const { port1, port2 } = new MessageChannel();
  const caught = Promise.reject(`caught in ${where}`);
  Promise.reject(`left in ${where}`);
  port1.onmessage = () => (log("message", where), caught.catch(() => {}), port1.close(), next && setImmediate(next));
  port2.postMessage(0);
}
const inTimeout = next => setTimeout(rejectAndPost, 1, "timeout", next);
function inSocket(next) {
  const server = net.createServer(socket =>
    socket.once("data", () => rejectAndPost("socket", () => (socket.end(), server.close(next)))),
  );
  server.listen(0, "127.0.0.1", () => net.connect(server.address().port, "127.0.0.1").write("a"));
}
const inBoth = next => inTimeout(() => inSocket(next));
rejectAndPost("top level", () => inBoth(() => (startEngine(), inBoth())));
process.once("beforeExit", () => rejectAndPost("beforeExit"));
