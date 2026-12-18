// The server of node:http and Bun.serve, against a client that sends anything, with handlers that do anything.

import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import {
  bytes,
  call,
  chance,
  cut,
  data,
  hide,
  int,
  junk,
  log,
  main,
  nothing,
  odd,
  one,
  pick,
  pieces,
  rarely,
  sleep,
  some,
  steps,
  text,
  times,
  turn,
} from "./kit.js";
import { FIELDS, message, quiet, raw, send } from "./wire.js";

function request() {
  const method = rarely(
    pick("GET", "POST", "POST", "HEAD", "PUT"),
    "OPTIONS",
    "DELETE",
    "get",
    "QUERY",
    "NOPE",
    "M-SEARCH",
    "TRACE",
  );
  const fields = [
    ...rarely(["Host: h"], [], ["Host: a", "Host: b"], ["Host:"], ["Host: H:80"], ["Host: a/b"], ["Host: u@h"]),
    ...times(int(3), () =>
      rarely(
        pick(...FIELDS),
        "Expect: 100-continue",
        "Expect: x",
        "Upgrade: x\r\nConnection: upgrade",
        "TE: trailers",
        "Range: bytes=0-1",
        `Big: ${"x".repeat(pick(9000, 17000))}`,
      ),
    ),
  ];
  const first = `${method} ${rarely("/", "/a/../b?c#d", "*", "http://x/y", "//a", "/\xc3\xa9", "/\xe9", "/%", "/a\\b", "?", "HTTP://x")} HTTP/1.${rarely(1, 0, 0, 2)}`;
  return method[0] === "P" || chance(0.1)
    ? message(first, fields, bytes(), undefined, 0.15)
    : message(first, fields, raw(), "none", 0.15);
}
const field = () =>
  pick(
    ["X-A", "1"],
    ["x-a", ["2", "3"]],
    ["Set-Cookie", "a"],
    ["Content-Type", "a/b"],
    ["Content-Length", pick("0", "2", "2", "x")],
    ["Transfer-Encoding", pick("chunked", "identity")],
    ["Connection", pick("close", "keep-alive")],
    ["Date", "now"],
    ["Trailer", "T"],
    ["X-É".slice(0, odd(2, 3)), odd("é", "あ", "a\r\nb: c")],
    ["Keep-Alive", "max=1"],
    ["X-E", ""],
  );
const status = () => odd(pick(200, 200, 201, 204, 205, 304, 404, 599), 100, 101, 999, 99);
const chunk = () => junk(pick("ab", text(), bytes()));
function nodeHandler(note) {
  const reads = chance(0.7);
  const calls = Array.from(steps(4), () =>
    pick(
      ["setHeader", ...field()],
      ["setHeader", ...field()],
      ["removeHeader", field()[0]],
      ["writeHead", status(), ...cut(0, pick("Why", "", "é"), Object.fromEntries([field()]))],
      ["write", chunk()],
      ["write", "6162", pick("hex", "utf16le", "latin1")],
      ["flushHeaders"],
      ["addTrailers", { T: "1" }],
      [pick("cork", "uncork", "writeContinue", "writeProcessing")],
      ["turn"],
      ["turn"],
      rarely(["turn"], ["destroy"], ["end"]),
    ),
  );
  calls.push(["end", ...cut(0, chunk())]);
  log(">handler", reads, calls);
  return async (req, res) => {
    note("request", req.method, req.url, req.httpVersion, req.rawHeaders, req.headers);
    res.on("error", error => note("res.error", error)).on("close", () => note("res.close", res.writableFinished));
    try {
      if (reads) note("body", Buffer.concat(await Array.fromAsync(req)), req.rawTrailers);
    } catch (error) {
      return note("body fails", error);
    }
    for (const [key, ...args] of calls)
      try {
        key === "turn" ? await turn() : res[key](...args);
      } catch (error) {
        note(`${key} throws`, error);
      }
  };
}
function bunHandler(note) {
  const [reads, kind, content, list] = [
    chance(0.7),
    pick("data", "data", "none", "blob", "stream", "slow", "json"),
    data(),
    times(int(3), () => pick(text(), bytes())),
  ];
  const init = {
    status: pick(200, 200, 201, 204, 205, 304, 404, 599),
    statusText: rarely("", "Why"),
    headers: Array.from(steps(2), field).filter(pair => !/[Éあ\n]/.test(pair)),
  };
  log(">handler", reads, kind, /stream|slow/.test(kind) ? list : content, init);
  async function* slowly() {
    for (const b of list) yield (await sleep(1), b);
  }
  function respond() {
    return kind === "json"
      ? Response.json([1], init)
      : new Response(
          {
            data: () => content,
            none: () => null,
            blob: () => new Blob([content]),
            stream: () => ReadableStream.from(list),
            slow: () => ReadableStream.from(slowly()),
          }[kind](),
          init,
        );
  }
  return req => {
    note("request", req.method, req.url, [...req.headers]);
    return reads
      ? req
          .arrayBuffer()
          .then(
            b => note("body", b),
            error => note("body fails", error),
          )
          .then(respond)
      : respond();
  };
}
/** Where chunks end is free. So is, for Bun.serve, the order of fields and whether a stream that ends at once has a length. */
function logReplies(wire, isNode) {
  for (const reply of wire.split(/(?=HTTP\/1\.[01] \d\d\d)/)) {
    const end = reply.indexOf("\r\n\r\n");
    let [[first, ...fields], body] = [
      reply
        .slice(0, end)
        .replace(/: \w+, .* GMT/, ": D")
        .split("\r\n"),
      reply.slice(end + 4),
    ];
    if (fields.some(line => /^transfer-encoding: chunked/i.test(line))) {
      let [joined, found] = [""];
      for (let n; (found = /^([1-9a-f][\da-f]*)\r\n/i.exec(body)); body = body.slice(found[0].length + n + 2))
        joined += body.substr(found[0].length, (n = parseInt(found[1], 16)));
      if (!isNode && body === "0\r\n\r\n")
        [fields, body] = [
          fields.map(line => line.replace(/^transfer-encoding.*/i, `Content-Length: ${joined.length}`)),
          "",
        ];
      body = joined + body;
    }
    // The framing of Bun.serve and the types that it guesses are known to differ. A length has to be right if there is one.
    const isFree = line =>
      /^(connection|transfer-encoding|trailer|content-type: (text.plain|application.octet))/i.test(line) ||
      (/^content-length/i.test(line) && (!body || +line.slice(15) === body.length));
    if (!isNode) fields = fields.filter(line => !isFree(line)).map(line => line.trimEnd());
    log(
      `${isNode ? "node" : "bun"} status ${first.slice(13).replace(/\W|HM|unknown/g, "")}`,
      isNode ? first : first.slice(0, 12),
    );
    for (const line of isNode ? fields : fields.map(line => line.toLowerCase()).sort())
      log(`field ${line.split(":")[0]}`, line);
    log("content", body);
  }
}
main(async () => {
  const [isNode, notes] = [chance(0.65), []];
  const note = (...entry) => void notes.push(entry);
  let server, port;
  if (isNode) {
    const options = some(
      {
        requireHostHeader: false,
        insecureHTTPParser: true,
        maxHeaderSize: 200,
        joinDuplicateHeaders: true,
        rejectNonStandardBodyWrites: true,
        keepAliveTimeout: 0,
      },
      0.06,
    );
    const events = Object.keys(some({ clientError: 1, upgrade: 1, checkContinue: 1 }, 0.2));
    log(">server", options, events);
    const handler = nodeHandler(note);
    server = http.createServer(options, handler).listen(0, "127.0.0.1");
    for (const event of events)
      server.on(
        event,
        event === "checkContinue"
          ? handler
          : (x, socket) => (note(event, x.url ?? x), socket.on("error", nothing).end("bye")),
      );
    port = (await once(server, "listening"), server.address().port);
  } else ({ port } = server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: bunHandler(note) }));
  let [wire, isClosed] = ["", false];
  const socket = net
    .connect({ port, host: "127.0.0.1", noDelay: true })
    .on("error", nothing)
    .on("data", b => (wire += b.toString("latin1")))
    .on("close", () => (isClosed = true));
  await once(socket, "connect");
  const settle = () => quiet(() => wire.length + notes.length + socket.bytesWritten, 3);
  for (const _ of steps(1 + int(3))) {
    if (isClosed) continue;
    const list = pieces(chance(0.15) ? raw(request(), request()) : request(), int(3));
    log(">send", ...list.map(b => b.toString("latin1")));
    for (const b of list) (socket.write(b), await settle());
    if (chance(0.1)) (log(">end"), socket.end(), await settle());
    for (const [label, ...values] of notes.splice(0).sort(([a], [b]) => (a < b ? 1 : -(a > b))))
      log(
        `${isNode ? "node" : "bun"} ${label}`,
        ...values.map(x => (typeof x === "string" ? x.replace(port, "PORT") : x)),
      );
    if (wire) logReplies(wire, isNode);
    log(`${isNode ? "node" : "bun"} closed`, isClosed);
    wire = "";
  }
  socket.destroy();
  isNode
    ? (server.closeAllConnections(), await new Promise(resolve => server.close(resolve)))
    : await server.stop(true);
});
