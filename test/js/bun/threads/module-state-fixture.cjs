// `module-state-fixture.cjs <name>` runs one row of module-state.test.ts on threads that share no objects of their own.
// Each value is distinct for each thread and step, so one that passes through the state of a built-in module shows up.
const { deepStrictEqual: same } = require("node:assert");

const ids = [1, 2, 3, 4];
const host = "127.0.0.1";
const rows = new Map();

/** `setUp(id, atEnd)` returns `step(word, number)`. What a step returns must be what it returns with no thread running. */
function row(name, steps, setUp) {
  rows.set(name, { steps: Math.ceil(steps / Number(process.env.SLOWDOWN ?? 1)), setUp });
}

const bytes = (...parts) => Buffer.concat(parts.map(part => Buffer.from(part)));
const text = stream => require("node:stream/consumers").text(stream);
const once = (emitter, name) => require("node:events").once(emitter, name);

async function listen(server, atEnd) {
  await once(server.listen(0, host), "listening");
  atEnd(() => server.close());
  return server.address().port;
}

/** `answer` returns the length of the first message, or nothing if that is incomplete. */
function serveMessages(atEnd, answer, greeting) {
  const server = Bun.listen({
    hostname: host,
    port: 0,
    socket: {
      open(socket) {
        socket.data = { unread: bytes() };
        if (greeting) socket.write(greeting);
      },
      data(socket, chunk) {
        let unread = bytes(socket.data.unread, chunk);
        for (let length; unread.length > 4 && (length = answer(socket, unread));) unread = unread.subarray(length);
        socket.data.unread = unread;
      },
    },
  });
  atEnd(() => server.stop(true));
  return `${host}:${server.port}`;
}

row("bun:sqlite", 1000, id => {
  const db = new (require("bun:sqlite").Database)(":memory:");
  db.run("CREATE TABLE t (id INTEGER PRIMARY KEY, word)");
  const insert = db.prepare("INSERT INTO t VALUES (?, ?)");
  return (word, number) => {
    same(insert.run(number, word), { changes: 1, lastInsertRowid: number });
    same(db.run("DELETE FROM t WHERE id = 0"), { changes: 0, lastInsertRowid: number });
    same(db.query(`SELECT word AS c${id} FROM t WHERE id = ?`).get(number)["c" + id], word);
  };
});

row("node:sqlite", 500, () => {
  const db = new (require("node:sqlite").DatabaseSync)(":memory:");
  db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, word)");
  const insert = db.prepare("INSERT INTO t VALUES (?, ?)");
  return (word, number) => same(insert.run(number, word).lastInsertRowid, number);
});

row("Bun.SQL with SQLite", 300, async (_, atEnd) => {
  const sql = new Bun.SQL(":memory:");
  atEnd(() => sql.close());
  await sql`CREATE TABLE t (id INTEGER PRIMARY KEY, word)`;
  return async (word, number) => same((await sql`INSERT INTO t VALUES (${number}, ${word})`).lastInsertRowid, number);
});

row("Bun.SQL with PostgreSQL", 50, (id, atEnd) => {
  const int32 = n => [n >> 24, n >> 16, n >> 8, n];
  const message = (type, ...parts) => bytes(type, int32(bytes(...parts).length + 4), ...parts);
  const textColumn = message("T", [0, 1], `c${id}\0`, int32(0), [0, 0], int32(25), [255, 255], int32(-1), [0, 0]);
  const address = serveMessages(atEnd, (socket, unread) => {
    const { hasStarted, word } = socket.data;
    const length = hasStarted ? unread.readInt32BE(1) + 1 : unread.readInt32BE(0);
    if (unread.length < length) return;
    socket.data.hasStarted = true;
    const received = unread.toString("latin1", 0, length);
    switch (hasStarted ? received[0] : "startup") {
      case "startup":
        socket.write(bytes(message("R", int32(0)), message("Z", "I")));
        break;
      case "P":
        socket.write(message("1"));
        break;
      case "D":
        socket.write(received[5] === "S" ? bytes(message("t", [0, 1], int32(25)), textColumn) : textColumn);
        break;
      case "B":
        socket.data.word = /w\d{7}/.exec(received)[0];
        socket.write(message("2"));
        break;
      case "E":
        socket.write(bytes(message("D", [0, 1], int32(word.length), word), message("C", `UPDATE ${word.slice(1)}\0`)));
        break;
      case "S":
        socket.write(message("Z", "I"));
    }
    return length;
  });
  const sql = new Bun.SQL(`postgres://user@${address}/db?sslmode=disable`, { max: 1 });
  atEnd(() => sql.close());
  return async (word, number) => {
    const result = await sql`UPDATE ${word}`;
    same([result[0]["c" + id], result.count], [word, number]);
  };
});

row("Bun.SQL with MySQL", 50, (id, atEnd) => {
  const packet = (sequence, ...parts) => bytes([bytes(...parts).length, 0, 0, sequence], ...parts);
  const capabilities = bytes([0x0f, 0xa2, 45, 2, 0, 0x0b, 0x01, 21], Buffer.alloc(10));
  const handshake = packet(
    0,
    [10],
    "8.0.0\0",
    [1, 0, 0, 0],
    "12345678\0",
    capabilities,
    "123456789012\0mysql_native_password\0",
  );
  function answerOK(socket, unread) {
    const length = unread.readUIntLE(0, 3) + 4;
    if (unread.length < length) return;
    const rowid = Number(/INSERT (\d+)/.exec(unread.toString("latin1", 4, length))?.[1] ?? 0);
    const isQuit = length === 5 && unread[4] === 1;
    if (!isQuit) socket.write(packet(unread[3] + 1, [0, id, 0xfd, rowid, rowid >> 8, rowid >> 16, 2, 0, 0, 0]));
    return length;
  }
  const sql = new Bun.SQL(`mysql://user:password@${serveMessages(atEnd, answerOK, handshake)}/db`, { max: 1 });
  atEnd(() => sql.close());
  return async (_, number) => {
    const result = await sql.unsafe("INSERT " + number).simple();
    same([result.lastInsertRowid, result.affectedRows], [number, id]);
  };
});

row("Bun.RedisClient", 50, (id, atEnd) => {
  const address = serveMessages(atEnd, (socket, unread) => {
    const lines = unread.toString().split("\r\n");
    const count = 1 + 2 * lines[0].slice(1);
    if (lines.length <= count) return;
    socket.write(lines[2] === "HELLO" ? "%1\r\n+proto\r\n:3\r\n" : `%1\r\n+k${id}\r\n+${lines[4]}\r\n`);
    return lines.slice(0, count).join("\r\n").length + 2;
  });
  const client = new Bun.RedisClient("redis://" + address);
  atEnd(() => client.close());
  return async word => same({ ...(await client.hgetall(word)) }, { ["k" + id]: word });
});

row("node:crypto", 100, id => word => {
  const crypto = require("node:crypto");
  const algorithm = ["md5", "sha1", "sha256", "sha512"][id - 1];
  const key = crypto.hash("sha256", word, "buffer");
  const cipher = crypto.createCipheriv("aes-256-gcm", key, key.subarray(0, 12));
  return [
    crypto.createHash(algorithm).update(word).digest("hex"),
    crypto.createHmac(algorithm, word).update(word).digest(),
    cipher.update(word, "utf8", "base64") + cipher.final("base64"),
    cipher.getAuthTag(),
    crypto.pbkdf2Sync(word, word, 1, 8, algorithm),
    crypto.hkdfSync(algorithm, word, word, word, 8),
  ];
});

row("node:zlib", 50, id => word => {
  const zlib = require("node:zlib");
  const { BROTLI_PARAM_LGWIN, BROTLI_PARAM_QUALITY, ZSTD_c_checksumFlag } = zlib.constants;
  const data = Buffer.alloc(300, word);
  const gzip = zlib.gzipSync(data, { level: id * 2 - 2 });
  const brotli = zlib.brotliCompressSync(data, {
    params: { [BROTLI_PARAM_QUALITY]: id, [BROTLI_PARAM_LGWIN]: 10 + id },
  });
  const zstd = zlib.zstdCompressSync(data, { params: { [ZSTD_c_checksumFlag]: id % 2 } });
  same([zlib.gunzipSync(gzip), zlib.brotliDecompressSync(brotli), zlib.zstdDecompressSync(zstd)], [data, data, data]);
  return [gzip, brotli, zstd];
});

row("node:fs", 10, id => {
  const fs = require("node:fs");
  const cwd = fs.mkdtempSync("thread");
  return async (word, number) => {
    const file = `${cwd}/${word}`;
    const content = Buffer.alloc(id * 10, word).toString();
    await once(fs.createWriteStream(file).end(content), "close");
    fs.utimesSync(file, number, number);
    same([fs.statSync(file).mtimeMs, fs.statSync(file, { bigint: true }).size], [number * 1000, BigInt(id * 10)]);
    same(fs.globSync(`{${word},none}*`, { cwd }), [word]);
    same(await text((await fs.promises.open(file)).createReadStream()), content);
  };
});

row("streams", 10, () => async word => {
  const { Readable, promises } = require("node:stream");
  const { createGzip, createGunzip } = require("node:zlib");
  same(await promises.pipeline(Readable.from([word, word]), createGzip(), createGunzip(), text), word + word);
  same(await text(Readable.fromWeb(Readable.toWeb(Readable.from([bytes(word)])))), word);
  const lines = require("node:readline").createInterface({ input: Readable.from([word + "\r\na", "\n" + word]) });
  same(await Array.fromAsync(lines), [word, "a", word]);
});

async function setUpHTTP(http, tls, id, atEnd) {
  const sendDate = id % 2 === 0;
  const server = http.createServer(tls, async (req, res) => {
    const word = await text(req);
    res.sendDate = sendDate;
    res.setHeader("X-" + word, req.headers["x-list"]);
    res.writeHead(199 + id, word).end(word);
  });
  server.keepAliveTimeout = id * 100_000;
  const options = { host, port: await listen(server, atEnd), ca: tls.cert, method: "POST" };
  return async word => {
    const [res] = await once(http.request({ ...options, headers: { "x-list": [word, "b"] } }).end(word), "response");
    const { headers } = res;
    same([res.statusCode, res.statusMessage, await text(res)], [199 + id, word, word]);
    same([headers["x-" + word], "date" in headers, headers["keep-alive"]], [word + ", b", sendDate, `timeout=${id}00`]);
  };
}

row("node:http", 20, (id, atEnd) => setUpHTTP(require("node:http"), {}, id, atEnd));
row("node:https", 10, (id, atEnd) => setUpHTTP(require("node:https"), JSON.parse(process.env.TLS_OPTIONS), id, atEnd));

row("node:http2", 20, async (id, atEnd) => {
  const http2 = require("node:http2");
  const server = http2.createServer({ settings: { maxConcurrentStreams: 10 + id } }, (req, res) => res.end(req.url));
  const client = http2.connect(`http://${host}:${await listen(server, atEnd)}`);
  atEnd(() => client.close());
  return async (word, number) => {
    same(await text(client.request({ ":path": "/" + word })), "/" + word);
    same(client.remoteSettings.maxConcurrentStreams, 10 + id);
    same(http2.getUnpackedSettings(http2.getPackedSettings({ initialWindowSize: number })).initialWindowSize, number);
  };
});

const arrivals = new Int32Array(new SharedArrayBuffer(4));

// Threads that were woken would be too far apart. Each round shows that all of them are running at the moment.
function meet(rounds) {
  while (rounds--) {
    const goal = (Math.floor(Atomics.add(arrivals, 0, 1) / ids.length) + 1) * ids.length;
    while (Atomics.load(arrivals, 0) < goal);
  }
}

// Only the first such requests of a process can race.
row("node:http2 with a destroyed session", 1, async (_, atEnd) => {
  const http2 = require("node:http2");
  const server = http2.createServer((req, res) => res.end());
  const port = await listen(server, atEnd);
  const client = http2.connect(`http://${host}:${port}`).on("error", () => {});
  await once(client.request().resume(), "close");
  client.destroy(new Error());
  return async () => {
    meet(5);
    client.request().on("error", () => {});
    meet(1);
    same(client.socket?.remotePort, port);
    await null;
    same(client.socket, undefined);
  };
});

row("ws", 50, async (id, atEnd) => {
  const { WebSocket, WebSocketServer } = require("ws");
  const server = require("node:http").createServer();
  new WebSocketServer({ server, perMessageDeflate: id % 2 === 0 }).on("connection", socket => {
    socket.on("message", message => socket.send(message));
  });
  const client = new WebSocket(`ws://${host}:${await listen(server, atEnd)}`);
  await once(client, "open");
  atEnd(() => (client.close(), once(client, "close")));
  return async word => {
    client.send(Buffer.alloc(2000, word));
    same((await once(client, "message"))[0], Buffer.alloc(2000, word));
  };
});

row("formatting and parsing", 30, id => (word, number) => {
  const util = require("node:util");
  const querystring = require("node:querystring");
  const { AssertionError } = require("node:assert");
  return [
    util.inspect({ [word + "\n"]: new Map([[word, "\0'" + word]]) }, { colors: id % 2 === 0 }),
    util.stripVTControlCharacters(`\x1b[3${id}m${word}\x1b[0m`),
    util.styleText("#" + number.toString(16).padStart(6, "0"), word, { validateStream: false }),
    new AssertionError({ actual: [word, 1], expected: [word, 2], operator: "deepStrictEqual" }).message,
    querystring.stringify(querystring.parse(`a=%e9${word}`)),
    require("node:url").pathToFileURL(`#${word}%`).href,
    require("node:path").matchesGlob(word, `w${id}*`),
    require("node:v8").deserialize(require("node:v8").serialize({ word })),
  ];
});

row("AsyncLocalStorage", 100, () => {
  const storage = new (require("node:async_hooks").AsyncLocalStorage)();
  return async word => {
    await storage.run(word, async () => {
      await new Promise(resolve => process.nextTick(resolve));
      storage.run("inner", () => storage.disable());
      same(storage.getStore(), word);
    });
    same(storage.getStore(), undefined);
  };
});

async function run({ steps, setUp }, id, gate) {
  const cleanUps = [];
  const step = await setUp(id, cleanUp => cleanUps.unshift(cleanUp));
  if (Atomics.sub(gate, "waiting", 1) === 1) Atomics.notify(gate, "waiting");
  for (let waiting; (waiting = Atomics.load(gate, "waiting")) !== 0;) Atomics.wait(gate, "waiting", waiting);
  const results = [];
  for (let number = id * 1e6; results.length < steps; number++) results.push(await step("w" + number, number));
  for (const cleanUp of cleanUps) await cleanUp();
  return results;
}

// A thread that has failed can have a server open, which a join would wait for.
function fail(error) {
  console.error(error);
  process.exit(1);
}

async function main(chosen) {
  const gate = { waiting: ids.length };
  const raced = await Promise.all(ids.map(id => new Thread(() => run(chosen, id, gate).catch(fail)).asyncJoin()));
  for (const id of ids) {
    if (raced[id - 1][0] !== undefined) same(raced[id - 1], await run(chosen, id, { waiting: 1 }));
  }
  console.log("done");
}

main(rows.get(process.argv[2]));
