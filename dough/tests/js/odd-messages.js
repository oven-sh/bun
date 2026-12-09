// What servers and clients make of messages that are unusual
const net = require("net"), http = require("http"), crypto = require("crypto");
const local = { port: 0, hostname: "127.0.0.1" }, bytes = text => Buffer.from(text, "latin1");
const shown = value => JSON.stringify(value).replace(/[^ -~]/g, c => "\\x" + c.charCodeAt(0).toString(16)).replace(/:\d{4,5}/g, ":port");

/** All that comes back until the other side ends, or `enough` has come */
function ask(port, text, enough) {
  const { promise, resolve } = Promise.withResolvers(), socket = net.connect(port, "127.0.0.1");
  let got = "";
  socket.on("error", () => {}).on("close", () => resolve(got.replace(/Date: .*\r\n/, "")));
  socket.on("data", part => enough?.test((got += part.toString("latin1"))) && socket.destroy()).write(text, "latin1");
  return promise;
}

async function answering(answer, use) {
  let connections = 0;
  const all = [], server = net.createServer(socket => {
    connections++;
    all.push(socket.on("error", () => {}).on("data", asked => socket.write(answer(String(asked)), "latin1")));
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const result = await use(server.address().port);
  all.forEach(socket => socket.destroy());
  server.close();
  return [result, connections];
}

async function types() {
  const bodies = {
    words: () => new Blob(["a"]),
    "their stream": () => new Blob(["a"]).stream(),
    "a file": () => new File([bytes("a")], "n.bin"),
    "its stream": () => new File([bytes("a")], "n.bin").stream(),
    "a number": () => 1,
    "like a picture": () => "GIF89a",
    "bytes like a picture": () => bytes("GIF89a"),
    "a blob like a picture": () => new Blob(["GIF89a"]),
  };
  const ways = [make => new Response(make()), make => new Response(make()).clone(), make => new Response(new Response(make()).body), make => new Response(make(), { headers: { "content-type": "" } })];
  for (const [name, make] of Object.entries(bodies)) {
    const said = [];
    for (const way of ways) {
      using server = Bun.serve({ ...local, fetch: () => way(make) });
      const { headers } = await fetch(server.url);
      said.push(headers.get("content-type") + " " + headers.get("content-disposition"));
    }
    console.log(name, shown(said));
  }
}

async function requests() {
  using server = Bun.serve({
    ...local,
    routes: { "/fixed": new Response("x", { headers: { etag: '"e"' } }) },
    fetch(request, server) {
      if (server.upgrade(request)) return;
      request.headers.delete("range");
      return new Response(Bun.file(__filename));
    },
    websocket: { message: (socket, message) => void socket.send(message) },
  });
  const other = http.createServer((request, response) => response.end()).listen(0, "127.0.0.1");
  await new Promise(done => other.once("listening", done));
  for (const length of [2n ** 53n, 2n ** 59n - 1n, 2n ** 59n]) {
    const text = `POST / HTTP/1.1\r\nHost: a\r\nContent-Length: ${length}\r\n\r\n`;
    console.log("length", length, (await ask(server.port, text, /\r\n/)).slice(9, 12), (await ask(other.address().port, text, /\r\n/)).slice(9, 12));
  }
  console.log("no tunnel", shown(await ask(other.address().port, "CONNECT / HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: chunked\r\n\r\nx", /^$/)));
  other.close();
  for (const [path, ...fields] of [["/", "Range: bytes=0-1", "Range: x"], ["/", "Range: x", "Range: bytes=0-1"], ["/fixed", 'If-None-Match: "f"', 'If-None-Match: "e"']]) {
    console.log(fields.join(), (await ask(server.port, `GET ${path} HTTP/1.1\r\nHost: a\r\n${fields.join("\r\n")}\r\n\r\n`, /\r\n/)).slice(9, 12));
  }
  for (const framing of ["X: 1", "Content-Length: 1", "Transfer-Encoding: chunked"]) {
    const socket = net.connect(server.port, "127.0.0.1"), { promise, resolve } = Promise.withResolvers();
    let got = "";
    socket.once("data", () => socket.write(bytes("\x81\x81\0\0\0\0z")));
    socket.on("data", part => (got += part.toString("latin1")).endsWith("z") && socket.destroy()).on("close", resolve);
    socket.write(bytes(`GET / HTTP/1.1\r\nHost: a\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${"A".repeat(22)}==\r\n${framing}\r\n\r\n\x81\x81\0\0\0\0a`));
    await promise;
    console.log("early, after", framing, shown(got.split("\r\n\r\n").slice(1)));
  }
}

async function responses() {
  const rest = "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n";
  for (const [method, first] of [
    ["GET", "101 S\r\nContent-Length: x\r\n\r\n"],
    ["GET", "205 R\r\nContent-Length: 5\r\n\r\nhello"],
    ["POST", "307 T\r\nContent-Length: 0\r\n\r\n"],
    ["GET", "302 F\r\nLocation: /a\r\nLocation: /b\r\nContent-Length: 0\r\n\r\n"],
    ["GET", "200 OK\r\nContent-Length: " + "0".repeat(30) + "1\r\n\r\na"],
    ["HEAD", "200 OK\r\nContent-Length: 18446744073709551615\r\n\r\n"],
    ["HEAD", "200 OK\r\nContent-Length: 18446744073709551616\r\n\r\n"],
  ]) {
    let asked = 0;
    const result = await answering(() => (asked++ === 0 ? "HTTP/1.1 " + first : rest), async port => {
      const one = await fetch(`http://u:p@127.0.0.1:${port}/#f`, { method }).then(async r => [r.status, r.url, await r.text()], e => e.code);
      await fetch(`http://127.0.0.1:${port}/`);
      return one;
    });
    console.log(method, shown(first), shown(result));
  }
  console.log(await fetch("http://127.0.0.1:1/", { body: "a", headers: { upgrade: "H2C, h2" } }).catch(e => e.code));
}

async function sockets() {
  const accept = asked => crypto.createHash("sha1").update(/Key: (.*)\r/i.exec(asked)[1] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  for (const [upgrade, accepted, more, frames] of [
    ["x, websocket", "$"],
    ["websocket", "$, $"],
    ["websocket", "$\r\nSec-WebSocket-Accept: x", "", "\x88\x00"],
    ["websocket", "$", "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Version: 13\r\n", "\x88\x00"],
    ["websocket", "$", "Sec-WebSocket-Extensions: x\r\nSec-WebSocket-Version: 8\r\n"],
    ...["\xc0\x00", "\xcf\x00", "\x49\x00", "\xc9\x00", "\xa1\x80", "\x01\x00\xc1\x7e"].map(frames => ["websocket", "$", "", frames]),
  ]) {
    const head = asked => `HTTP/1.1 101 S\r\nUpgrade: ${upgrade}\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accepted.replaceAll("$", accept(asked))}\r\n${more ?? ""}\r\n`;
    const [said] = await answering(asked => (asked.startsWith("GET") ? head(asked) + (frames ?? "") : ""), port => new Promise(done => {
      const socket = new WebSocket("ws://127.0.0.1:" + port);
      socket.onerror = e => done(e.message.split("failed: ")[1]);
      if (frames === "\x88\x00") socket.onopen = () => (done("open"), socket.terminate());
    }));
    console.log(shown([upgrade, accepted, more, frames]), said);
  }
  using server = Bun.serve({ ...local, fetch: (request, server) => void server.upgrade(request), websocket: { open: socket => socket.close(65536), message() {} } });
  console.log("closed with", await new Promise(done => (new WebSocket(server.url.href.replace("http", "ws")).onclose = e => done(e.code))));
}

async function endings() {
  const four = async (port, text, arrived) => {
    for (let i = 0; i < 4; i++) net.connect(port, "127.0.0.1").on("error", () => {}).resume().write(text(i)), await arrived();
    await new Promise(setImmediate);
  };
  let next, order = [];
  const arrival = () => new Promise(done => (next = done));
  const server = Bun.serve({ ...local, fetch: request => ((request.signal.onabort = () => order.push(request.url.at(-1))), next(), new Promise(() => {})) });
  await four(server.port, i => `GET /${i} HTTP/1.1\r\nHost: a\r\n\r\n`, arrival);
  server.stop(true);
  const listener = Bun.listen({ ...local, socket: { data: (socket, part) => ((socket.data = String(part)), next()), close: socket => void order.push(socket.data) } });
  await four(listener.port, String, arrival);
  listener.stop(true);
  while (order.length < 8) await Bun.sleep(1);
  console.log("the newest first", order.join(""));
  const { promise, resolve } = Promise.withResolvers(), datagrams = await Bun.udpSocket({ hostname: "127.0.0.1", socket: { drain: resolve } });
  console.log("there is room at first", (await promise) === datagrams, datagrams.setMulticastInterface("0"));
  datagrams.close();
  console.log(["/k", "//k", "s3://b/k", "k\\"].map(key => new Bun.S3Client({ bucket: "b" }).file(key).name));
}

(async () => {
  for (const part of [types, requests, responses, sockets, endings]) await part();
  process.exit();
})();
