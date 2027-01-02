// Sockets of node:net whose connections end at an awkward moment.
import { once } from "node:events";
import net from "node:net";
import { checkpoint, log } from "./common.js";

const server = net.createServer({ pauseOnConnect: true });
await once(server.listen(0, "127.0.0.1"), "listening");
const place = { port: server.address().port, host: "127.0.0.1" };
const closed = socket => new Promise(resolve => socket.once("close", resolve));
async function connect(client = new net.Socket()) {
  const [[served]] = await Promise.all([once(server, "connection"), once(client.connect(place), "connect")]);
  return [client, served];
}
const TOO_MUCH = Buffer.alloc(32 * 2 ** 20);

{
  // A socket that does not read still hears of a reset, behind what has arrived.
  const [client, served] = await connect();
  served.on("error", error => log(error.code, error.syscall, served.bytesRead));
  await new Promise(resolve => client.write("before", resolve));
  (checkpoint(), client.resetAndDestroy());
  log(await closed(served));
}
{
  const [client, served] = await connect();
  client.on("error", error => log(error.code, error.syscall));
  const written = new Promise(resolve => client.write(TOO_MUCH, resolve));
  served.resetAndDestroy();
  log(await closed(client), (await written)?.code);
}
{
  // Connecting again drops the first connection.
  const [client, first] = await connect();
  const dropped = closed(first.on("error", () => {}).resume());
  const [, second] = await connect(client);
  second.end("second").resume();
  log(`${await once(client, "data")}`, await dropped);
}
server.unref();
// Until it has connected, a socket keeps the process alive in any case.
server.on("connection", socket => socket.unref());
net.connect(place, () => log("connected")).unref();
