// Bun.serve, fetch, WebSocket, Bun.listen, Bun.udpSocket and node:dns
const { Resolver } = require("node:dns").promises;
const { rounds, tls } = require("./common.js");

const here = { port: 0, hostname: "127.0.0.1" }, trusting = { tls: { rejectUnauthorized: false } };
const prose = Buffer.from(Array.from({ length: 30_000 }, (_, i) => ((i * i) % 7919).toString(30)).join(" "));
const large = Buffer.alloc(700_000, "z"), row = { id: 7, name: "a name", tags: ["x", "y"] };
const packed = { gzip: Bun.gzipSync(prose), deflate: Bun.deflateSync(prose), zstd: Bun.zstdCompressSync(prose), br: require("node:zlib").brotliCompressSync(prose.subarray(0, 40_000)) };
const parts = (count, part) => new ReadableStream({ pull: c => (count-- > 0 ? c.enqueue(part) : c.close()) });
const atOnce = (count, each) => Promise.all(Array.from({ length: count }, (_, i) => each(i)));

const site = {
  routes: {
    "/fixed": new Response("always the same", { headers: { "cache-control": "max-age=60" } }),
    "/own": Bun.file(__filename),
    "/rows/:id": request => Response.json({ ...row, id: request.params.id }),
    "/moved": () => Response.redirect("/fixed", 302),
    "/packed/:as": request => new Response(packed[request.params.as], { headers: { "content-encoding": request.params.as } }),
  },
  async fetch(request, server) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/ws") return server.upgrade(request) ? undefined : new Response(null, { status: 400 });
    if (pathname === "/large") return new Response(large);
    if (pathname === "/file") return new Response(Bun.file(__filename));
    if (pathname === "/parts") return new Response(parts(6, prose.subarray(0, 3000)));
    if (pathname === "/direct") return new Response(new ReadableStream({ type: "direct", pull: c => (c.write("one"), c.write(prose), c.close()) }));
    if (pathname === "/back") return new Response(request.body);
    if (pathname === "/count") return new Response(String((await request.arrayBuffer()).byteLength));
    if (pathname === "/row") return Response.json(await request.json(), { status: 201, headers: { etag: '"1"', "set-cookie": "a=b" } });
    return new Response("hello " + (searchParams.get("to") ?? request.headers.get("x-to")));
  },
  websocket: { open: ws => ws.subscribe("all"), message: (ws, data) => (data === "all" ? ws.publish("all", "news") : ws.send(data)), perMessageDeflate: true },
};

async function requests(at, more) {
  const get = (path, init) => fetch(at + path, { ...more, ...init });
  await rounds(150, async i => {
    await atOnce(i % 5 === 0 ? 24 : 1, async k => (await get("/?to=" + k)).text());
    await rounds(6, async k => (await get(["/fixed", "/moved", "/own", "/file", "/parts", "/direct"][k], { headers: { "x-to": "you" } })).text());
    await rounds(4, async k => (await get("/rows/" + k)).json());
    await (await get("/row", { method: "POST", body: JSON.stringify(row), headers: { "content-type": "application/json" } })).json();
    await (await get("/packed/" + Object.keys(packed)[i & 3])).text();
    if (i % 5 !== 0) return;
    await (await get("/large")).bytes();
    for await (const part of (await get("/large")).body) part.length;
    await (await get("/count", { method: "POST", body: large })).text();
    await (await get("/count", { method: "POST", body: parts(5, prose) })).text();
    await (await get("/back", { method: "POST", body: prose })).arrayBuffer();
  });
  await rounds(more.protocol ? 0 : 150, async () => (await get("/", { keepalive: false })).text());
}

async function messages(at) {
  await rounds(40, async i => {
    const ws = new WebSocket(at + "/ws", { ...trusting, perMessageDeflate: i % 8 === 0 });
    let left = 0, next;
    ws.onmessage = () => --left === 0 && next();
    await new Promise(done => (ws.onopen = done));
    await rounds(60, k => new Promise(done => {
      (next = done), (left = k % 10 === 0 ? 20 : 1);
      for (let n = left; n > 0; n--) ws.send(k % 15 === 0 ? prose.subarray(0, 50_000) : k & 1 ? '{"a":1}' : prose.subarray(0, 90));
    }));
    ws.send("all");
    await new Promise(done => ((ws.onclose = done), ws.close()));
  });
}

async function bytes(secure) {
  const { port } = Bun.listen({ ...here, tls: secure, socket: { data: (s, part) => s.write(part) } });
  await rounds(60, async () => {
    let left = 0, next;
    const opened = new Promise(done => (next = done));
    const socket = { data: (_, part) => (left -= part.length) === 0 && next(), close: () => next(), [secure ? "handshake" : "open"]: () => next() };
    const s = await Bun.connect({ ...here, port, tls: secure && trusting.tls, socket });
    await opened;
    await rounds(60, k => new Promise(done => ((next = done), (left = 200 + 30 * k), s.write(prose.subarray(0, left)))));
    await new Promise(done => ((next = done), s.end()));
  });
}

async function datagrams() {
  let next;
  const b = await Bun.udpSocket({ ...here, socket: { data: (s, part, port, address) => s.send(part, port, address) } });
  const a = await Bun.udpSocket({ connect: { hostname: here.hostname, port: b.port }, socket: { data: () => next() } });
  await rounds(3000, i => new Promise(done => ((next = done), a.send(i & 1 ? "text" : prose.subarray(0, 300)))));
}

async function names() {
  const answer = question => {
    const isSix = question[question.length - 3] === 28, address = isSix ? [32, 1, 13, 184, ...Array(11).fill(0), 1] : [192, 0, 2, 1];
    const all = Buffer.concat([question, Buffer.from([192, 12, 0, isSix ? 28 : 1, 0, 1, 0, 0, 0, 30, 0, address.length, ...address])]);
    (all[2] |= 128), (all[7] = 1);
    return all;
  };
  const server = await Bun.udpSocket({ ...here, socket: { data: (s, question, port, address) => s.send(answer(question), port, address) } });
  const resolver = new Resolver();
  resolver.setServers([here.hostname + ":" + server.port]);
  await rounds(600, i => atOnce(i % 3 === 0 ? 10 : 1, k => resolver[k % 4 === 3 ? "resolve6" : "resolve4"](`n${i >> 1}-${k}.example`)));
}

const plain = Bun.serve({ ...here, ...site }), secure = Bun.serve({ ...here, ...site, tls, http2: true, http3: true });
requests(plain.url.origin, {})
  .then(() => rounds(3, i => requests(secure.url.origin, { ...trusting, ...[{}, { protocol: "http2" }, { protocol: "http3" }][i] })))
  .then(() => messages("ws://" + plain.url.host))
  .then(() => messages("wss://" + secure.url.host))
  .then(() => bytes(undefined))
  .then(() => bytes(tls))
  .then(datagrams)
  .then(names)
  .then(() => process.exit(0));
