import { describe, expect, test } from "bun:test";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import { Duplex } from "node:stream";

async function exchange(listener: net.Server, write: (client: net.Socket) => Promise<void> | void) {
  await once(listener.listen(0, "127.0.0.1"), "listening");
  try {
    const client = net.connect((listener.address() as net.AddressInfo).port, "127.0.0.1");
    let wire = "";
    client.setEncoding("latin1").on("data", text => (wire += text));
    client.on("error", () => {});
    const closed = once(client, "close");
    await write(client);
    await closed;
    return wire;
  } finally {
    listener.close();
  }
}

test.each(["value", "name"])("a header %s that cannot become a string leaves the response unsent", async part => {
  const unprintable = {
    toString() {
      throw new Error("no text");
    },
  };
  const server = http.createServer((req, res) => {
    const values = ["a=1", "b=2"];
    res.setHeader("x-first", "1");
    res.setHeader("cookie", values);
    if (part === "value") values.join = () => unprintable as any;
    else (res as any)._headerNames = { cookie: unprintable };
    try {
      res.end("first");
    } catch {
      res.removeHeader("cookie");
      res.statusCode = 500;
      res.end("second");
    }
  });
  const wire = await exchange(server, client => {
    client.write("GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
  });
  expect(wire).toStartWith("HTTP/1.1 500 ");
  expect(wire.match(/x-first/g)).toHaveLength(1);
  expect(wire).toEndWith("second");
});

type Options = { uniqueHeaders?: string[]; insecureHTTPParser?: boolean };
type Send<Message = http.OutgoingMessage> = (message: Message) => void;

function get(client: net.Socket) {
  client.write("GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
}

function wireOfResponse(send: Send<http.ServerResponse>, options: Options = {}) {
  const server = http.createServer(options, (req, res) => send(res));
  return exchange(server, get);
}

function wireOfResponseOnEmittedConnection(send: Send, options: Options = {}) {
  const server = http.createServer(options, (req, res) => send(res));
  const listener = net.createServer(socket => server.emit("connection", socket));
  return exchange(listener, get);
}

async function wireOfRequest(send: Send, options: Options = {}) {
  let wire = "";
  const socket = new Duplex({
    read() {},
    write(chunk, encoding, callback) {
      wire += chunk.toString("latin1");
      callback();
    },
  });
  const req = http.request({ ...options, method: "POST", createConnection: () => socket });
  try {
    send(req);
    await once(req, "finish");
    return wire;
  } finally {
    req.on("error", () => {}).destroy();
  }
}

function valuesOf(wire: string, name: string) {
  return wire.split("\r\n").flatMap(line => (line.startsWith(name + ": ") ? line.slice(name.length + 2) : []));
}

function counter(): any {
  let count = 0;
  return { toString: () => String(++count) };
}

describe.each([
  ["a response", wireOfResponse],
  ['a response on emit("connection")', wireOfResponseOnEmittedConnection],
  ["a request", wireOfRequest],
])("the header values of %s", (_, wireOf) => {
  test.each([
    ["set-cookie", ["a", "b\tc", "d e f g h"]],
    ["cookie", ["a; b\tc; d e f g h"]],
    ["x-unique", ["a; b\tc; d e f g h"]],
    ["content-disposition", ["a", "b\tc", "d e f g h"]],
  ])("%s: elements added after setHeader() are sent, with spaces for invalid characters", async (name, expected) => {
    const wire = await wireOf(
      message => {
        const values = ["a"];
        message.setHeader(name, values);
        values.push("b\tc", "d\x01e\nf\rg\u0100h");
        message.end("ok");
      },
      { uniqueHeaders: ["x-unique"] },
    );
    expect(valuesOf(wire, name)).toEqual(expected);
    expect(wire).toEndWith("\r\n\r\nok");
  });

  test("an object is checked by the text it has when it is sent", async () => {
    const wire = await wireOf(message => {
      const value = Buffer.from("abc");
      message.setHeader("x-a", value as any);
      value[1] = 1;
      message.flushHeaders();
      message.end();
    });
    expect(valuesOf(wire, "x-a")).toEqual(["a c"]);
  });

  test("lenient validation applies to elements added later", async () => {
    const wire = await wireOf(
      message => {
        message.appendHeader("x-a", "a").appendHeader("x-a", "b");
        (message.getHeader("x-a") as string[]).push("c\x01d", "e\0f");
        message.write("ok");
        message.end();
      },
      { insecureHTTPParser: true },
    );
    expect(valuesOf(wire, "x-a")).toEqual(["a", "b", "c\x01d", "e f"]);
  });

  test("a trailer becomes a string once", async () => {
    const wire = await wireOf(message => {
      message.write("ok");
      message.addTrailers({ "x-a": counter(), "x-b": [counter(), counter()] });
      message.end();
    });
    expect(wire).toEndWith("0\r\nx-a: 1\r\nx-b: 1\r\nx-b: 1\r\n\r\n");
  });

  test("a valid non-ASCII element is sent unchanged", async () => {
    const value = Buffer.from('attachment; filename="é漢.txt"').toString("latin1");
    const wire = await wireOf(message => message.setHeader("content-disposition", [value]).end("ok"));
    expect(valuesOf(wire, "content-disposition")).toEqual([value]);
  });
});

test("a header value of an informational response becomes a string once", async () => {
  const wire = await wireOfResponse(res => {
    res.writeEarlyHints({ link: "</a.css>; rel=preload", "x-a": counter() });
    res.end();
  });
  expect(valuesOf(wire, "x-a")).toEqual(["1"]);
});

test('emit("connection"): a parse error does not write into a response that has started', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Length": "30" });
    res.write("0123456789");
  });
  const wire = await exchange(
    net.createServer(socket => server.emit("connection", socket)),
    async client => {
      client.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
      let seen = "";
      while (!seen.endsWith("0123456789")) seen += (await once(client, "data"))[0];
      client.write("this is not http\r\n\r\n");
    },
  );
  expect(wire).toEndWith("\r\n\r\n0123456789");
});

test('emit("connection"): clientError fires once when its listener destroys with the error', async () => {
  const codes: string[] = [];
  const server = http.createServer(() => {});
  server.on("clientError", (error: NodeJS.ErrnoException, socket) => {
    codes.push(error.code!);
    socket.destroy(error);
  });
  const { promise: closed, resolve } = Promise.withResolvers<void>();
  await exchange(
    net.createServer(socket => {
      socket.on("close", () => resolve());
      server.emit("connection", socket);
    }),
    client => {
      client.write("this is not http\r\n\r\n");
    },
  );
  await closed;
  expect(codes).toEqual(["HPE_INVALID_METHOD"]);
});
