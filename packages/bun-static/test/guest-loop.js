// The order of callbacks while the static loop is a guest of the engine's. The argument is where the engine is needed.
import { connect, createServer } from "node:net";
import { runInThisContext } from "node:vm";
const place = process.argv[2];
const inEngine = runInThisContext("(f, delay) => delay === undefined ? f() : void setTimeout(f, delay)");
const log = what => (console.log(what), what === place && inEngine(() => {}));
const sleep = delay => new Promise(resolve => setTimeout(resolve, delay));
const server = createServer(peer => peer.pipe(peer))
  .listen("socket")
  .unref();
const socket = connect(server.address());
function burst(name) {
  process.nextTick(log, name + " tick");
  queueMicrotask(() => (log(name + " job"), process.nextTick(log, name + " late tick")));
  queueMicrotask(() => log(name + " second job"));
  log(name);
}
process.on("unhandledRejection", log);
for (let n = 0; n < 200; n++) await sleep(1);
await new Promise(resolve => {
  socket.once("data", () => {
    setImmediate(() => (burst("first"), setImmediate(burst, "third")));
    (setImmediate(burst, "second"), burst("input"), setTimeout(resolve, 100));
  });
  socket.write("x");
});
for (const name of ["early", "late"]) setTimeout(burst, name === "early" ? 100 : 300, name);
inEngine(() => burst("between"), 200);
await sleep(400);
(Promise.reject("rejected"), await sleep(50));
if (place === "throw")
  setTimeout(() => {
    throw "thrown";
  }, 50);
else (socket.end(), setTimeout(log, 1e6, "never").unref());
