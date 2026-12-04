// Coverage for the fifth parameter of Bun.udpSocket's `data` callback
// (`ReceiveFlags.truncated` from MSG_TRUNC) and for which sockets get ICMP errors.

import { udpSocket, type udp } from "bun";
import { describe, expect, test } from "bun:test";
import { isWindows } from "harness";

describe("udpSocket() receive flags", () => {
  test("data callback receives flags object with truncated=false for normal packets", async () => {
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    const client = await udpSocket({});
    const server = await udpSocket({
      socket: {
        data(_socket, _data, _port, _address, flags) {
          resolve(flags);
        },
        error(_socket, err) {
          reject(err);
        },
      },
    });
    function sendRec() {
      if (!client.closed) {
        client.send("hello", server.port, "127.0.0.1");
        setTimeout(sendRec, 10);
      }
    }
    sendRec();
    try {
      const flags = await promise;
      expect(flags).toEqual({ truncated: false, ipv6: false });
    } finally {
      client.close();
      server.close();
    }
  });
});

describe("udpSocket() and a closed port", () => {
  const hostname = "127.0.0.1";

  async function closedPort() {
    const socket = await udpSocket({ hostname });
    const { port } = socket;
    socket.close();
    return port;
  }

  async function receiver(onData?: (socket: udp.Socket<"buffer">) => void) {
    const events: string[] = [];
    let wake = () => {};
    const socket = await udpSocket({
      hostname,
      socket: {
        data(socket, data) {
          events.push(data.toString());
          onData?.(socket);
          wake();
        },
        error: (err: any) => void events.push(err.code),
      },
    });
    async function until(event: string) {
      while (!events.includes(event)) await new Promise<void>(resolve => (wake = resolve));
    }
    return { port: socket.port, events, until, [Symbol.dispose]: () => socket.close() };
  }

  // SIO_UDP_CONNRESET is off on Windows.
  test.skipIf(isWindows)("a connected socket gets ECONNREFUSED and stays open", async () => {
    const codes: string[] = [];
    const peer = await udpSocket({ hostname });
    using socket = await udpSocket({
      connect: { hostname, port: peer.port },
      socket: { error: (err: any) => void codes.push(err.code) },
    });
    peer.close();
    // macOS limits the rate of these replies, and send() can be first to see one.
    let sentAfterError = false;
    for (let i = 0; i < 300 && codes.length < 2; i++) {
      try {
        if (socket.send("a") && codes.length) sentAfterError = true;
      } catch (err: any) {
        if (err.code !== "ECONNREFUSED") throw err;
      }
      await Bun.sleep(10);
    }
    expect({ codes, sentAfterError, closed: socket.closed }).toEqual({
      codes: ["ECONNREFUSED", "ECONNREFUSED"],
      sentAfterError: true,
      closed: false,
    });
  });

  test("an unconnected socket sends the next datagram", async () => {
    using target = await receiver();
    const socket = await udpSocket({ hostname });
    const closed = await closedPort();
    try {
      expect([
        socket.send("a", closed, hostname),
        socket.send("b", target.port, hostname),
        socket.sendMany(["c", closed, hostname, "d", target.port, hostname]),
      ]).toEqual([true, true, 2]);
      await target.until("d");
      expect(target.events).toEqual(["b", "d"]);
    } finally {
      socket.close();
    }
  });

  test("an unconnected socket gets no error", async () => {
    using target = await receiver(socket => socket.send("reply", closed, hostname));
    const socket = await udpSocket({ hostname });
    const closed = await closedPort();
    try {
      for (const message of ["a", "b"]) {
        socket.send(message, target.port, hostname);
        await target.until(message);
      }
      expect(target.events).toEqual(["a", "b"]);
    } finally {
      socket.close();
    }
  });
});
