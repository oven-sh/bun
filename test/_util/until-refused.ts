import net from "node:net";

/**
 * Resolves once a connection to the port is refused. A server that has been closed may still take connections for a
 * moment: on Windows they are reset.
 */
export async function untilRefused(port: number, host = "127.0.0.1"): Promise<void> {
  let last: string | undefined;
  for (let i = 0; i < 100; i++) {
    const { promise, resolve } = Promise.withResolvers<string | undefined>();
    const socket = net.connect(port, host);
    socket.on("connect", () => resolve("a connection"));
    socket.on("error", (error: NodeJS.ErrnoException) => resolve(error.code));
    last = await promise;
    socket.destroy();
    if (last === "ECONNREFUSED") return;
    await Bun.sleep(10);
  }
  throw new Error(`${host}:${port} does not refuse connections: the last one got ${last}`);
}
