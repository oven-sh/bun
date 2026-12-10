import { once } from "node:events";
import net from "node:net";
import { untilRefused } from "./until-refused";

/**
 * A port of `host` that nothing listens on. For a minute it goes only to whoever asks for it by number. Linux picks
 * ports at random, also one that was just closed, but not one that a connection in TIME_WAIT has. The other systems go
 * round in order.
 */
export async function reservedPort(host = "127.0.0.1"): Promise<number> {
  // The end that closes first is the one that stays in TIME_WAIT.
  const server = net.createServer(socket => socket.resume().end());
  await once(server.listen(0, host), "listening");
  const { port } = server.address() as net.AddressInfo;
  if (process.platform === "linux") await once(net.connect(port, host).resume(), "close");
  await once(server.close(), "close");
  await untilRefused(port, host);
  return port;
}
