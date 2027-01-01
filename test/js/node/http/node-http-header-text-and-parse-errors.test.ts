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

test("a header value that cannot become a string leaves the response unsent", async () => {
  const unprintable = {
    toString() {
      throw new Error("no text");
    },
  };
  const server = http.createServer((req, res) => {
    const values = ["a=1", "b=2"];
    res.setHeader("x-first", "1");
    res.setHeader("cookie", values);
    values.join = () => unprintable as any;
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

test("_headerNames throws for a name that cannot become a string and keeps the old one", () => {
  const unprintable = {
    toString() {
      throw new Error("no text");
    },
  };
  const message: any = new http.OutgoingMessage().setHeader("Cookie", "a=1");
  expect(() => (message._headerNames = { cookie: unprintable })).toThrow("no text");
  expect(message.getRawHeaderNames()).toEqual(["Cookie"]);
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

async function wireOfRequest(
  send: Send<http.ClientRequest>,
  options: http.RequestOptions = {},
  defaultEncoding?: string,
) {
  let wire = "";
  const socket = new Duplex({
    defaultEncoding: defaultEncoding as BufferEncoding,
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

function codeThrownBy(action: () => unknown) {
  try {
    action();
  } catch (error) {
    return (error as NodeJS.ErrnoException).code;
  }
}

const disposition = Buffer.from('attachment; filename="éč上😀.txt"').toString("latin1");

// What http-proxy-agent does.
function renderQueuedHeadAgain(req: any) {
  req._header = null;
  req._implicitHeader();
  const [first] = req.outputData;
  first.data = req._header + first.data.slice(first.data.indexOf("\r\n\r\n") + 4);
}

function withTexts(texts: { toString: string; valueOf: string }): any {
  return { toString: () => texts.toString, valueOf: () => texts.valueOf };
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

  // A response with a native handle sends toString(). The others send valueOf(), like Node.
  const sentAs = (sent: string, other: string) =>
    wireOf === wireOfResponse
      ? withTexts({ toString: sent, valueOf: other })
      : withTexts({ toString: other, valueOf: sent });

  test.each([
    ["chunked", "identity", "2\r\nok\r\n0\r\nx-a: a\r\n\r\n"],
    ["identity", "chunked", "ok"],
  ])("the body is framed by the Transfer-Encoding that is sent: %s", async (sent, other, body) => {
    for (const value of [sentAs(sent, other), [sentAs(sent, other)]]) {
      const wire = await wireOf(message => {
        message.setHeader("Transfer-Encoding", value);
        message.addTrailers({ "x-a": "a" });
        message.end("ok");
      });
      expect(valuesOf(wire, "Transfer-Encoding")).toEqual([sent]);
      expect(wire.slice(wire.indexOf("\r\n\r\n") + 4)).toBe(body);
    }
  });

  test("strictContentLength compares with the Content-Length that is sent", async () => {
    const wire = await wireOf((message: any) => {
      message.strictContentLength = true;
      message.setHeader("Content-Length", sentAs("2", "5"));
      message.end("ok");
    });
    expect(valuesOf(wire, "Content-Length")).toEqual(["2"]);
    expect(wire).toEndWith("\r\n\r\nok");
  });

  test("strictContentLength refuses a body that is not of the Content-Length that is sent", async () => {
    let code: unknown;
    await wireOf((message: any) => {
      message.strictContentLength = true;
      message.setHeader("Content-Length", sentAs("5", "2"));
      message.flushHeaders();
      code = codeThrownBy(() => message.end("ok"));
      message.strictContentLength = false;
      if (code) message.end("hello");
    });
    expect(code).toBe("ERR_HTTP_CONTENT_LENGTH_MISMATCH");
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

  test.each([
    ["_headers", { "x b": "b" }, "ERR_INVALID_HTTP_TOKEN"],
    ["_headers", { "x-b": "b\x01" }, "ERR_INVALID_CHAR"],
    ["_headers", { "x-b": undefined }, "ERR_HTTP_INVALID_HEADER_VALUE"],
    ["_headerNames", { "x-a": "x a" }, "ERR_INVALID_HTTP_TOKEN"],
    ["_headerNames", { "x-a": undefined }, "ERR_INVALID_HTTP_TOKEN"],
    ["_headerNames", { "x-a": null }, "ERR_INVALID_HTTP_TOKEN"],
    ["_headerNames", { "x-a": ["x a"] }, "ERR_INVALID_HTTP_TOKEN"],
  ])("%s = %j throws like setHeader() and keeps the headers", async (property, value, expected) => {
    let code: unknown;
    const wire = await wireOf(message => {
      message.setHeader("x-a", "a");
      code = codeThrownBy(() => (message[property] = value));
      message.end();
    });
    expect({ code, values: valuesOf(wire, "x-a") }).toEqual({ code: expected, values: ["a"] });
  });

  test("_headerNames renames nothing when a later name is invalid", async () => {
    let code: unknown;
    const wire = await wireOf((message: any) => {
      message.setHeader("x-a", "a");
      message.setHeader("x-b", "b");
      code = codeThrownBy(() => (message._headerNames = { "x-a": "X-A", "x-b": "x b" }));
      message.end();
    });
    expect(code).toBe("ERR_INVALID_HTTP_TOKEN");
    expect(wire).toContain("\r\nx-a: a\r\nx-b: b\r\n");
  });

  test("_headers and _headerNames take what setHeader() takes", async () => {
    const wire = await wireOf(
      (message: any) => {
        message._headers = { "x-a": "a\x01b" };
        message._headerNames = { "x-a": "X-A" };
        message.end();
      },
      { insecureHTTPParser: true },
    );
    expect(valuesOf(wire, "X-A")).toEqual(["a\x01b"]);
  });

  test("a name in _headerNames becomes a string once", async () => {
    const wire = await wireOf((message: any) => {
      message.setHeader("x-a", "a").setHeader("x-b", "b");
      message._headerNames = { "x-a": new String("X-A"), "x-b": counter() };
      message.end();
    });
    expect([valuesOf(wire, "X-A"), valuesOf(wire, "1")]).toEqual([["a"], ["b"]]);
  });

  test("a trailer becomes a string once", async () => {
    const wire = await wireOf(message => {
      message.write("ok");
      message.addTrailers({ "x-a": counter(), "x-b": [counter(), counter()] });
      message.end();
    });
    expect(wire).toEndWith("0\r\nx-a: 1\r\nx-b: 1\r\nx-b: 1\r\n\r\n");
  });

  test("a file name added later gets spaces for characters that are not bytes", async () => {
    const wire = await wireOf(message => {
      const values = ["a"];
      message.setHeader("content-disposition", values);
      values.push("b字c");
      message.end("ok");
    });
    expect(valuesOf(wire, "content-disposition")).toEqual(["a", "b c"]);
  });

  test("a valid non-ASCII element is sent unchanged", async () => {
    const value = Buffer.from('attachment; filename="é漢.txt"').toString("latin1");
    const wire = await wireOf(message => message.setHeader("content-disposition", [value]).end("ok"));
    expect(valuesOf(wire, "content-disposition")).toEqual([value]);
  });

  test.each<[string, Send, string]>([
    ["a string", message => message.end("é"), "\xc3\xa9"],
    ["a UTF-8 string", message => message.end("é", "utf8"), "\xc3\xa9"],
    ["a Latin-1 string", message => message.end("é", "latin1"), "\xe9"],
    ["a hex string", message => message.end("e9", "hex"), "\xe9"],
    ["a Buffer", message => message.end(Buffer.from("é")), "\xc3\xa9"],
  ])("a file name beyond Latin-1 keeps its bytes when the body is %s", async (_, end, body) => {
    for (const value of [disposition, [disposition]]) {
      const wire = await wireOf(message => end(message.setHeader("Content-Disposition", value)));
      expect(valuesOf(wire, "Content-Disposition")).toEqual([disposition]);
      expect(wire).toEndWith("\r\n\r\n" + body);
    }
  });
});

test.each([
  ["a string", "ok", "\xc3\xa9"],
  ["a Buffer", Buffer.from("ok"), "\xe9"],
])("a file name does not change the rest of a request's head when the body is %s", async (_, body, sent) => {
  const headers = { "Content-Disposition": disposition, "x-a": "é" };
  const wire = await wireOfRequest(req => req.end(body), { path: "/é", headers });
  expect(wire).toStartWith(`POST /${sent} `);
  expect(valuesOf(wire, "x-a")).toEqual([sent]);
  expect(valuesOf(wire, "Content-Disposition")).toEqual([disposition]);
});

test.each(["before", "after"])("a file name and a body written %s a Latin-1 socket is assigned", async when => {
  const wire = await wireOfRequest(req => {
    const send = () => {
      req.setHeader("Content-Length", 2).setHeader("Content-Disposition", disposition).write("é");
      req.end("é");
    };
    req.on("socket", socket => socket.setDefaultEncoding("latin1"));
    if (when === "before") send();
    else req.on("socket", send);
  });
  expect(valuesOf(wire, "Content-Disposition")).toEqual([disposition]);
  expect(wire).toEndWith("\r\n\r\n\xe9\xe9");
});

test.each<[string, Send]>([
  ["end() of a string", req => req.end("ok")],
  ["end() of a Latin-1 string", req => req.end("ok", "latin1")],
  ["write() of a Buffer", req => (req.write(Buffer.from("ok")), req.end())],
  ["flushHeaders()", req => (req.flushHeaders(), req.end("ok"))],
  ["end() without a body", req => req.end()],
])("a file name keeps its bytes when the head is sent by %s", async (_, send) => {
  for (const rendersAgain of [false, true]) {
    const wire = await wireOfRequest((req: any) => {
      send(req.setHeader("Content-Length", 2).setHeader("Content-Disposition", disposition));
      if (rendersAgain) renderQueuedHeadAgain(req);
    });
    expect(valuesOf(wire, "Content-Disposition")).toEqual([disposition]);
  }
});

test.each(["UTF-8", "UTF8", "utf-8", "latin1"])(
  "a queued file name on a socket that defaults to %s",
  async encoding => {
    for (const body of ["ok", Buffer.from("ok")]) {
      const send = (req: any) => {
        req.end(body);
        // What http-proxy-agent does before it reuses a socket.
        req._header = null;
      };
      const wire = await wireOfRequest(send, { headers: { "Content-Disposition": disposition } }, encoding);
      expect(valuesOf(wire, "Content-Disposition")).toEqual([disposition]);
    }
  },
);

test.each(["latin1", "binary", "UTF-8"] as const)(
  "a %s body that repeats a file name's head is kept",
  async encoding => {
    let body = "";
    const wire = await wireOfRequest((req: any) => {
      req.setHeader("Content-Length", 1000).setHeader("Content-Disposition", disposition)._implicitHeader();
      req.end((body = req._header), encoding);
    });
    expect(wire.slice(wire.indexOf("\r\n\r\n") + 4)).toBe(Buffer.from(body, encoding as any).toString("latin1"));
  },
);

test.each(["before", "after"])("a file name added %s the first write, in a head that is rendered again", async when => {
  for (const body of ["ok", Buffer.from("ok")]) {
    const wire = await wireOfRequest(req => {
      const values = when === "before" ? [disposition] : [];
      req.setHeader("Content-Disposition", values).setHeader("Content-Length", 2).write(body, "latin1");
      req.end();
      if (when === "after") values.push(disposition);
      renderQueuedHeadAgain(req);
    });
    expect(valuesOf(wire, "Content-Disposition")).toEqual([disposition]);
    expect(wire).toEndWith("\r\n\r\nok");
  }
});

test("a file name in a header array is checked also when it follows Content-Length", () => {
  const headers = ["Content-Length", "2", "Content-Disposition", "b字c"];
  const createConnection = () => new Duplex({ read() {}, write() {} });
  expect(codeThrownBy(() => http.request({ method: "POST", headers, createConnection }))).toBe("ERR_INVALID_CHAR");
});

test.each([
  ["\xff", "\xff"],
  ["\u0100", "\xc4\x80"],
])("a file name in front of a Buffer is sent as Latin-1 only if it fits: %s", async (name, sent) => {
  const headers = { "Content-Disposition": Buffer.from(name).toString("latin1") };
  const wire = await wireOfRequest(req => req.end(Buffer.from("ok")), { headers });
  expect(valuesOf(wire, "Content-Disposition")).toEqual([sent]);
});

test.each([
  ["transfer-encoding", "chunked", "identity", 2],
  ["transfer-encoding", "identity", "chunked", 1],
  ["connection", "keep-alive", "close", 2],
  ["connection", "close", "keep-alive", 1],
])("an emitted connection is kept or closed by the %s that is sent: %s", async (name, sent, other, responses) => {
  for (const [value, uniqueHeaders] of [
    [withTexts({ valueOf: sent, toString: other }), []],
    [[withTexts({ valueOf: sent, toString: other })], []],
    [[withTexts({ valueOf: other, toString: sent })], [name]],
    [Object.assign([sent], { valueOf: () => other }), [name]],
  ]) {
    const server = http.createServer({ uniqueHeaders }, (req, res) => {
      if (req.url === "/first") res.setHeader(name, value);
      res.end("ok");
    });
    const listener = net.createServer(socket => server.emit("connection", socket));
    const wire = await exchange(listener, client => {
      client.write("GET /first HTTP/1.1\r\nHost: x\r\n\r\nGET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
    });
    expect(valuesOf(wire, name)).toEqual([sent]);
    expect(wire.match(/HTTP\/1\.1 200/g)).toHaveLength(responses);
  }
});

test.each([
  ["chunked", "identity", undefined],
  ["identity", "chunked", "ERR_HTTP_TRAILER_INVALID"],
])("a Trailer header is checked against the Transfer-Encoding that is sent: %s", (sent, other, expected) => {
  const res = new http.ServerResponse({ method: "GET", httpVersionMajor: 1, httpVersionMinor: 1, headers: {} } as any);
  res.setHeader("Transfer-Encoding", withTexts({ valueOf: sent, toString: other }));
  res.setHeader("Trailer", "x-a");
  expect(codeThrownBy(() => res.writeHead(200))).toBe(expected);
});

test("a request does not convert its Content-Length again after sending it", async () => {
  const wire = await wireOfRequest((req: any) => {
    let length = 2;
    req.strictContentLength = true;
    req.setHeader("content-length", { toString: () => "2", valueOf: () => length++ });
    req.flushHeaders();
    req.end("ok");
  });
  expect(valuesOf(wire, "content-length")).toEqual(["2"]);
  expect(wire).toEndWith("\r\n\r\nok");
});

test("a header value of an informational response becomes a string once", async () => {
  const wire = await wireOfResponse(res => {
    res.writeEarlyHints({ link: "</a.css>; rel=preload", "x-a": counter() });
    res.end();
  });
  expect(valuesOf(wire, "x-a")).toEqual(["1"]);
});

test("a method assigned to a request is sent once it is a token", async () => {
  let code: unknown;
  const wire = await wireOfRequest(req => {
    req.method = "P UT";
    code = codeThrownBy(() => req.write("ok"));
    req.method = "PUT";
    req.end();
  });
  expect(code).toBe("ERR_INVALID_HTTP_TOKEN");
  expect(wire).toStartWith("PUT / HTTP/1.1\r\n");
});

describe.each([undefined, "first"])("end(%p) that throws for the method leaves the request as it was", chunk => {
  test.each([
    ["chunked", {}, [], "4\r\nbody\r\n0\r\n\r\n"],
    ["with a strict length", { "Content-Length": 4 }, ["4"], "body"],
  ])("%s", async (_, headers, lengths, body) => {
    let state: unknown;
    const wire = await wireOfRequest(
      req =>
        req.on("socket", socket => {
          (req as any).strictContentLength = true;
          req.method = "P UT";
          const code = codeThrownBy(() => req.end(chunk));
          const corked = socket.writableCorked;
          req.method = "PUT";
          const retry = codeThrownBy(() => (req.write("body"), req.end()));
          state = { code, corked, retry };
          if (retry) req.destroy(new Error(retry));
        }),
      { headers },
    );
    expect(state).toEqual({ code: "ERR_INVALID_HTTP_TOKEN", corked: 0, retry: undefined });
    expect(valuesOf(wire, "Content-Length")).toEqual(lengths);
    expect(wire).toEndWith("\r\n\r\n" + body);
  });
});

test.each([undefined, "first"])("end(%p) that throws for the status leaves no Content-Length behind", async chunk => {
  let code: unknown;
  const wire = await wireOfResponseOnEmittedConnection((res: any) => {
    res.statusCode = 0;
    code = codeThrownBy(() => res.end(chunk));
    res.writeHead(500).end("body");
  });
  expect(code).toBe("ERR_HTTP_INVALID_STATUS_CODE");
  expect(wire).toEndWith("\r\n\r\n4\r\nbody\r\n0\r\n\r\n");
});

test.each([
  ["abc", 0],
  ["abcde", 1],
])("end(%p) against a strict Content-Length of 4 leaves %d corks", async (chunk, corked) => {
  const socket = new Duplex({ read() {}, write: (chunk, encoding, callback) => callback() });
  const req = http.request({ method: "POST", headers: { "Content-Length": 4 }, createConnection: () => socket });
  try {
    await once(req, "socket");
    (req as any).strictContentLength = true;
    expect(codeThrownBy(() => req.end(chunk))).toBe("ERR_HTTP_CONTENT_LENGTH_MISMATCH");
    expect({ corked: socket.writableCorked, held: socket.writableLength > 0 }).toEqual({ corked, held: corked > 0 });
  } finally {
    req.on("error", () => {}).destroy();
  }
});

test("the path of a request is checked by the text it has when it is sent", async () => {
  let code: unknown;
  const path = ["/a"];
  const wire = await wireOfRequest(
    req => {
      path[0] = "/a b";
      code = codeThrownBy(() => req.write("ok"));
      path[0] = "/b";
      req.end();
    },
    { path: path as any },
  );
  expect(code).toBe("ERR_UNESCAPED_CHARACTERS");
  expect(wire).toStartWith("POST /b HTTP/1.1\r\n");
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
