// Holds many files while the engine runs. Prints whether that brings on a full collection within
// so many milliseconds, and then whether there has been one once no descriptor is left.
import { spawn } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import vm from "node:vm";

// The clients are in another process, since their sockets could be collected.
if (process.argv[2] === "clients") {
  for await (const port of process.stdin) {
    const socket = net.connect(+port.toString(), "127.0.0.1");
    socket.write("GET / HTTP/1.1\r\nHost: a\r\n\r\n");
    (await once(socket, "readable"), console.log());
  }
  process.exit();
}

const inEngine = vm.runInThisContext(process.env.IN_ENGINE);
(fs.writeFileSync("large", ""), fs.truncateSync("large", 1e9));

const hostname = "127.0.0.1";
const { port } = Bun.serve({ hostname, port: 0, development: false, fetch: () => new Response(Bun.file("large")) });
let clients;
function download(port) {
  clients ??= spawn(process.execPath, ["clients"], { stdio: ["pipe", "pipe", "ignore"] });
  return (clients.stdin.write(`${port}`), once(clients.stdout, "data"));
}
const registry = new FinalizationRegistry(fd => fs.closeSync(fd));
function register(fd) {
  const owner = { fd };
  return (registry.register(owner, fd), owner);
}
const open = {
  number: () => fs.openSync("large"),
  stream: () => once(fs.createReadStream("large"), "open"),
  response: () => download(port),
  numberOfEngine: () => inEngine.open(),
  responseOfEngine: () => download(inEngine.port),
  handle: () => fs.promises.open("large"),
  handleOfEngine: () => inEngine.handle(),
  // The sink gets the same number.
  sinkAfterNumber: () => (fs.closeSync(inEngine.open()), inEngine.sink()),
  sinkAfterCloseInEngine: () => (inEngine.close(fs.openSync("large")), inEngine.sink()),
  registered: () => register(fs.openSync("large")),
  registeredInEngine: () => inEngine.register(fs.openSync("large")),
  besideRequest: () => (fs.openSync("large"), inEngine.fetch(`http://${hostname}:${port}`)),
  besideChannel: () => ((globalThis.own ??= channel("own")), inEngine.channel(), fs.openSync("large")),
  // With a limit of 1024, the samples are 16, 21, 26 and so on.
  sinkBetweenSamples() {
    while (fs.openSync("large") % 5 !== 2);
    return inEngine.sink();
  },
}[process.argv[2]];

function keepObject() {
  globalThis.kept = { time: Date.now() };
  return new WeakRef(globalThis.kept);
}
const reference = keepObject();
const state = () => (reference.deref() ? "kept" : "collected");
globalThis.owners = [await open()];
(Bun.gc(true), Bun.gc(true), await Bun.sleep(0));

globalThis.kept = undefined;
while (owners.length < 40) owners.push(await open());
for (const end = performance.now() + +process.argv[3]; performance.now() < end && state() === "kept";)
  await Bun.sleep(50);
const withRoom = state();
await Bun.sleep(0);
try {
  while (true) fs.openSync("large");
} catch (error) {
  console.log(withRoom, error.code, state());
}
process.exit();
