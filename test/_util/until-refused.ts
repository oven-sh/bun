import net from "node:net";

function connect(port: number, host: string): Promise<string | undefined> {
  const { promise, resolve } = Promise.withResolvers<string | undefined>();
  const socket = net.connect(port, host);
  // A socket that got this very port for its own end connects to itself.
  socket.on("connect", () => resolve(socket.localPort === port ? "ECONNREFUSED" : "a connection"));
  socket.on("error", (error: NodeJS.ErrnoException) => resolve(error.code));
  return promise.finally(() => socket.destroy());
}

/**
 * Whether a TCP connection to the port is refused. A number that is free for UDP can be taken for TCP: Windows hands
 * out UDP ports in turn, and from 49664 on RPC listens on them, which accepts and never answers.
 */
export async function isRefused(port: number, host = "127.0.0.1"): Promise<boolean> {
  return (await connect(port, host)) === "ECONNREFUSED";
}

/**
 * Resolves once a connection to the port is refused. A server that has been closed may still take connections for a
 * moment: on Windows they are reset.
 */
export async function untilRefused(port: number, host = "127.0.0.1"): Promise<void> {
  let last: string | undefined;
  for (let i = 0; i < 100; i++) {
    last = await connect(port, host);
    if (last === "ECONNREFUSED") return;
    await Bun.sleep(10);
  }
  throw new Error(`${host}:${port} does not refuse connections: the last one got ${last}`);
}
