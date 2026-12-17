import { SQL } from "bun";
import { heapStats } from "bun:jsc";
import { deepStrictEqual as same, ok, rejects } from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";

const [adapter, name] = process.argv.slice(2);
const closed = { code: `ERR_${adapter.toUpperCase()}_CONNECTION_CLOSED` };
const unsafe = { code: `ERR_${adapter.toUpperCase()}_UNSAFE_TRANSACTION` };
const refused = { name: "ConcurrentAccessError" };

const state = {
  changes: 0,
  port: 0,
  opened: 0,
  open: 0,
  limit: 1000,
  held: 0,
  released: 0,
  step: 0,
  warnings: 0,
  unlistened: 0,
  stopped: 0,
};
const get = key => Atomics.load(state, key);
function add(key, amount = 1) {
  const value = Atomics.add(state, key, amount) + amount;
  Atomics.add(state, "changes", 1);
  Atomics.notify(state, "changes");
  return value;
}
async function until(key, value) {
  for (let seen; (seen = get("changes")), get(key) !== value;) await Atomics.waitAsync(state, "changes", seen).value;
}
function blockUntil(key, value) {
  for (let seen; (seen = get("changes")), get(key) !== value;) Atomics.wait(state, "changes", seen);
}

const bytes = (...parts) => Buffer.concat(parts.map(part => Buffer.from(part)));
const message = (type, body) => bytes(type, [0, 0, 0, body.length + 4], body);
const packet = (sequence, ...parts) => bytes([bytes(...parts).length, 0, 0, sequence], ...parts);
// Simple queries only. The count of a result is the number of its connection.
const protocol = {
  postgres: {
    greeting: "",
    full: message("E", "SFATAL\0C53300\0MToo many connections\0\0"),
    welcome: bytes(message("R", [0, 0, 0, 0]), message("Z", "I")),
    length: (unread, isIn) => (isIn ? unread.readInt32BE(1) + 1 : unread.readInt32BE(0)),
    text: received => received[0] === 0x51 && received.toString("latin1", 5, received.length - 1),
    answer: ({ id, isInTransaction }) =>
      bytes(message("C", `UPDATE ${id}\0`), message("Z", isInTransaction ? "T" : "I")),
  },
  mysql: {
    greeting: packet(
      0,
      "\n8.0.0\0\x01\0\0\x0012345678\0",
      [0x0f, 0xa2, 45, 2, 0, 0x0b, 0x01, 21],
      Buffer.alloc(10),
      "123456789012\0mysql_native_password\0",
    ),
    full: packet(2, [0xff, 0x10, 0x04], "#08004Too many connections"),
    welcome: packet(2, [0, 0, 0, 2, 0, 0, 0]),
    length: unread => unread.readUIntLE(0, 3) + 4,
    text: received => received[4] === 3 && received.toString("latin1", 5),
    answer: ({ id, isInTransaction }) => packet(1, [0, 0xfc, id, id >> 8, 0, isInTransaction ? 3 : 2, 0, 0, 0]),
  },
}[adapter];

const log = [];
const sockets = new Set();
function receive(socket, text) {
  if (!text.startsWith("SET")) log.push({ id: socket.data.id, text });
  if (text.startsWith("LISTEN")) socket.data.listens = true;
  if (text.startsWith("UNLISTEN")) add("unlistened");
  if (text === "NOTIFY")
    for (const other of sockets) if (other.data.listens) other.write(message("A", "\0\0\0\0news\0hello\0"));
  if (/BEGIN|START|autocommit=0|COMMIT|ROLLBACK$/.test(text))
    socket.data.isInTransaction = /BEGIN|START|autocommit=0/.test(text);
  const answer = () => socket.write(protocol.answer(socket.data));
  if (text === "HANG UP") return socket.end();
  if (text !== "HOLD") return answer();
  add("held");
  until("released", 1).then(answer);
}

// On a thread, so that the main thread can block.
new Thread(async () => {
  const server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(socket) {
        socket.data = { id: add("opened"), isTooMany: add("open") > get("limit"), unread: bytes() };
        sockets.add(socket);
        socket.write(protocol.greeting);
      },
      close(socket) {
        sockets.delete(socket);
        add("open", -1);
      },
      data(socket, chunk) {
        const { data } = socket;
        data.unread = bytes(data.unread, chunk);
        while (data.unread.length > 4) {
          const length = protocol.length(data.unread, data.isIn);
          if (data.unread.length < length) break;
          const text = protocol.text(data.unread.subarray(0, length));
          data.unread = data.unread.subarray(length);
          if (!data.isIn) socket.write(data.isTooMany ? protocol.full : protocol.welcome);
          else if (text) receive(socket, text);
          data.isIn = true;
        }
      },
    },
  });
  add("port", server.port);
  await until("stopped", 1);
  server.stop(true);
});
await Atomics.waitAsync(state, "changes", 0).value;

const url = `${adapter}://user:password@127.0.0.1:${get("port")}/db?sslmode=disable`;
const connect = options => new SQL(url, { max: 3, ...options });
const send = async (sql, text) => (await sql.unsafe(text)).count;
const sent = () => log.map(({ text }) => text);
const onThread = fn => new Thread(async () => await fn()).asyncJoin();
/** Stands for work. */
const blockFor = ms => Atomics.wait({ never: 0 }, "never", 0, ms);
const times = (length, fn) => Promise.all(Array.from({ length }, (_, i) => fn(i)));
const onThreads = (length, fn) => times(length, i => onThread(() => fn(i)));

async function crowd(max) {
  const length = Number(process.env.THREADS);
  await using sql = connect({ max });
  await send(sql, "main");
  async function work(k) {
    const { id } = Thread.current;
    await send(sql, "out");
    if (k % 4 === 0)
      await sql.begin(async tx => (same(Thread.current.id, id), await send(tx, `in ${k}`), await send(tx, `in ${k}`)));
    same(Thread.current.id, id);
  }
  const results = Array.from({ length }, (_, k) => new Thread(work, k)).map(thread => thread.join());
  await Promise.all(results);
  same(log.length, 1 + 2 * length);
  ok(get("opened") <= 2 * max, `${get("opened")} connections`);
  for (const entries of Map.groupBy(log.slice(1), ({ id }) => id).values()) {
    const texts = entries.map(({ text }) => text + ";").join("");
    same(texts.replace(/out;|(?:BEGIN|START TRANSACTION);(in \d+;)\1COMMIT;/g, ""), "");
  }
}

/** HOLD stands for a query that waits for a lock of the blocked thread's transaction. */
async function closeBehindLock(runsHold, isCreatorBlocked) {
  process.removeAllListeners("warning").on("warning", () => add("warnings"));
  let sql = isCreatorBlocked ? undefined : connect();
  const blocked = onThread(() => (sql ??= connect()).begin(() => (add("step"), blockUntil("released", 1))));
  await until("step", 1);
  const waiting = runsHold(() => send(sql, "HOLD"));
  await until("held", 1);
  await sql.close();
  add("released");
  await Promise.all([blocked, waiting, until("warnings", 1)]);
  same(sent().slice(1), ["HOLD", "COMMIT"]);
}

const cases = {
  async "real server: parameters, rows, modes and columns"() {
    await using sql = new SQL(process.env.SERVER_URL, { max: 2 });
    const results = await onThreads(3, async k => {
      const text = `é'${k}`;
      for (const use of [fn => fn(sql), sql.begin]) {
        await use(async handle => {
          const query = () => handle`SELECT ${text} AS ${sql("word")}, 7 AS n WHERE 1 IN ${sql([1, k])}`;
          same([...(await query())], [{ word: text, n: 7 }]);
          same([...(await query().values())], [[text, 7]]);
          same((await query().raw())[0][0], Buffer.from(text));
          const running = query().execute();
          await rejects(async () => running.values(), refused);
          await running;
        });
      }
      await rejects(send(sql, "SELECT missing"), SQL.SQLError);
      return await sql.unsafe("SELECT 1 AS a; SELECT 2 AS b");
    });
    for (const result of results)
      same(
        result.map(({ columns }) => columns[0].name),
        ["a", "b"],
      );
  },

  async "real server: listen() hears notify() of a transaction that commits"() {
    await using sql = new SQL(process.env.SERVER_URL, { max: 1 });
    const channel = crypto.randomUUID();
    const { promise, resolve } = Promise.withResolvers();
    await sql.listen(channel, resolve);
    await onThread(async () => {
      await rejects(
        sql.begin(async tx => (await tx.notify(channel, "undone"), await send(tx, "SELECT missing"))),
        /missing/,
      );
      await sql.begin(tx => tx.notify(channel, "committed"));
    });
    same(await promise, "committed");
  },

  async "a failed connection is tried again while the other is reserved"() {
    await using sql = connect({ onclose: () => Atomics.store(state, "limit", 1000) });
    Atomics.store(state, "limit", 1);
    same(await onThread(() => sql.begin(() => send(sql, "second"))), 3);
  },

  async "a query that gets no connection fails after connectionTimeout"() {
    await using sql = connect({ connectionTimeout: 2 });
    Atomics.store(state, "limit", 1);
    await onThread(() => sql.begin(() => rejects(send(sql, "second"), /Too many connections/)));
  },

  async "a full server does not get a login for each query"() {
    await using sql = connect({ max: 2 });
    Atomics.store(state, "limit", 1);
    const start = performance.now();
    await onThread(async () => {
      await sql.connect();
      for (let i = 0; i < 40; i++) await times(2, () => send(sql, "query"));
    });
    // The pause doubles from 20 ms to 1 s.
    ok(get("opened") <= 9 + (performance.now() - start) / 1000, `${get("opened")} logins`);
  },

  async "real server: a reservation of the main thread lets the process exit"() {
    const sql = await onThread(() => new SQL(process.env.SERVER_URL, { max: 1 }));
    globalThis.reserved = await sql.reserve();
    await send(globalThis.reserved, "SELECT 1");
  },

  async "a thread's work keeps its order over a long turn, and close() lets it run"() {
    const sql = connect({ max: 1 });
    await onThread(async () => {
      await sql.connect();
      const pending = [..."ABC"].map(text => sql.begin(tx => send(tx, text)));
      pending.push(sql.unsafe("D").execute());
      blockFor(500);
      await Promise.all([...pending, sql.close()]);
    });
    same(
      sent().filter(text => text.length === 1),
      [..."ABCD"],
    );
  },

  async "a query that leaves a transaction open fails"() {
    await using sql = connect({ max: 1 });
    await onThread(async () => {
      await rejects(send(sql, "DO 0; SET autocommit=0; INSERT"), unsafe);
      same(await send(sql, "next"), 2);
    });
  },

  async "a transaction by hand cannot be ended on another thread"() {
    const texts = [
      "COMMIT",
      "/* */ rollback",
      "END",
      "ABORT",
      "SAVEPOINT a",
      "RELEASE a",
      "PREPARE TRANSACTION 'a'",
      "SET autocommit = 0",
      "BEGIN",
    ];
    async function refuses(sql) {
      for (const text of texts) await rejects(send(sql, text), unsafe);
      await sql.commitDistributed("a");
      await sql.rollbackDistributed("a");
    }
    await using ofMain = connect({ max: 1 });
    await using ofThread = await onThread(() => connect({ max: 1 }));
    await send(ofMain, "BEGIN");
    await onThread(() => refuses(ofMain));
    await refuses(ofThread);
    same(log.length, 5);
  },

  async "real server: a parameter is converted in the async context of its query"() {
    await using sql = new SQL(process.env.SERVER_URL, { max: 1 });
    const storage = new AsyncLocalStorage();
    const type = sql.unsafe(adapter === "postgres" ? "::json" : "");
    const seen = [];
    const query = k => sql`SELECT ${{ toJSON: () => (seen[k] = storage.getStore() ?? null) }}${type}`.execute();
    await onThread(async () => {
      await query(0);
      await times(4, k => storage.run(k, query, k));
    });
    same(seen, [0, 1, 2, 3]);
  },

  async "password() is called in the async context of the query that needs it"() {
    const storage = new AsyncLocalStorage();
    const seen = [];
    await using sql = connect({ password: () => (seen.push(storage.getStore()), "password") });
    await onThread(async () => {
      for (const reserved of await times(3, k => storage.run(k, sql.reserve))) reserved.release();
    });
    ok(
      seen.every((store, k) => store === k),
      String(seen),
    );
  },

  async "listen() calls every listener although the first closes the client"() {
    const sql = connect();
    const { promise, resolve } = Promise.withResolvers();
    let calls = 0;
    await sql.listen("news", () => resolve(sql.close()));
    await sql.listen("news", () => calls++);
    await send(sql, "NOTIFY");
    await promise;
    same(calls, 1);
  },

  async "close() does not keep its thread alive for an idle reservation"() {
    const [first, second] = [connect(), connect()];
    const ofMain = await first.reserve();
    let closing;
    await onThread(async () => {
      globalThis.reserved = await second.reserve();
      closing = Promise.all([first.close(), second.close()]).then(() => add("step"));
    });
    same(Bun.peek.status(closing), "pending");
    ofMain.release();
    await until("step", 1);
  },

  async "a thread with long turns gets a connection that others want"() {
    await using sql = connect({ max: 1 });
    const others = onThreads(2, async () => {
      while (get("step") === 0) await send(sql, "other");
    });
    await onThread(async () => {
      const reserving = sql.reserve().then(reserved => (add("step"), reserved.release()));
      // Stands for work.
      while (Atomics.wait(state, "step", 0, 500) === "timed-out") await new Promise(setImmediate);
      await reserving;
    });
    await others;
  },

  async "connect() needs no connection for itself"() {
    await using sql = connect({ max: 1 });
    await onThread(async () => {
      const [reserved] = await Promise.all([sql.reserve(), sql.connect(), sql.connect()]);
      same(await sql.connect(), sql);
      reserved.release();
    });
  },

  async "close() warns when a thread waits for the lock of a blocked one"() {
    await closeBehindLock(onThread, false);
  },

  async "close() warns when the creator waits for the lock of a blocked thread"() {
    await closeBehindLock(fn => fn(), false);
  },

  async "close() warns when a thread waits for the lock of the blocked creator"() {
    await closeBehindLock(onThread, true);
  },

  async "close() keeps its timeout while password() blocks"() {
    const sql = connect({ password: () => (add("step"), blockUntil("step", 2), "password") });
    const thread = onThread(() => sql.connect().catch(error => same(error.code, closed.code)));
    await until("step", 1);
    await sql.close({ timeout: 0.01 });
    add("step");
    await thread;
  },

  async "onconnect can block, and go on to use the client"() {
    async function onconnect() {
      blockUntil("step", 1);
      await sql.begin(tx => send(tx, "onconnect"));
      add("step");
    }
    await using sql = connect({ max: 1, onconnect: () => (add("held"), onconnect()) });
    const first = onThread(sql.connect);
    await until("held", 1);
    await onThread(async () => (await send(sql, "other"), add("step")));
    await Promise.all([first, until("step", 2)]);
  },

  async "a dropped client is closed while its user lives"() {
    const box = { sql: connect({ max: 1 }) };
    const thread = onThread(async () => (await send(box.sql, "query"), add("step"), await until("open", 0)));
    await until("step", 1);
    box.sql = undefined;
    using _ = setInterval(() => Bun.gc(true), 150);
    await thread;
  },

  async "a thread that has ended can query, but neither commit nor begin"() {
    await using sql = connect({ max: 1 });
    // The client can notice first that the thread has ended.
    for (const next of ["2", "3", "4", "5"]) {
      const response = await onThread(async () => {
        const reserved = await sql.reserve();
        await send(reserved, "BEGIN");
        async function pull(controller) {
          for (const use of [() => send(reserved, "COMMIT"), () => sql.begin(() => {}), sql.reserve])
            await rejects(use(), /has ended/);
          controller.enqueue(String(await send(sql, "query")));
          controller.close();
        }
        return new Response(new ReadableStream({ pull }, { highWaterMark: 0 }));
      });
      same([await response.text(), sent().slice(-2)], [next, ["BEGIN", "query"]]);
    }
  },

  async "many threads stay apart on 10 connections while the creator is blocked"() {
    await crowd(10);
  },

  async "many threads stay apart on 1 connection while the creator is blocked"() {
    await crowd(1);
  },

  async "a thread that blocks holds no connection, whether idle, in use or released"() {
    await using sql = connect({ max: 1 });
    await onThread(async () => {
      await send(sql, "idle");
      const reserved = await sql.reserve();
      const pending = [reserved.unsafe("released").execute(), reserved.release(), sql.unsafe("in flight").execute()];
      new Thread(async () => await send(sql, "other")).join();
      await Promise.all(pending);
    });
    same([sent(), get("opened")], [["idle", "released", "in flight", "other"], 1]);
  },

  async "a thread that ends in a transaction loses its connection"() {
    await using sql = connect({ max: 1 });
    await rejects(
      onThread(() => sql.begin(() => new Promise(() => {}))),
      /its thread has ended/,
    );
    const reserved = await onThread(async () => {
      const reserved = await sql.reserve();
      await send(reserved, "BEGIN");
      return reserved;
    });
    same(await onThread(() => send(sql, "next")), 3);
    await rejects(send(reserved, "COMMIT"), refused);
  },

  async "no statement gets into the bare BEGIN of another thread"() {
    await using sql = connect({ max: 1 });
    same(await send(sql, "BEGIN"), 1);
    await onThread(async () => {
      await rejects(send(sql, "BEGIN"), /Only use sql.begin/);
      const disguised = sql.unsafe("disguised; BEGIN").execute();
      same(await Promise.all([rejects(disguised, unsafe), onThread(() => send(sql, "next"))]), [undefined, 3]);
    });
    same(await send(sql, "COMMIT"), 1);
  },

  async "real server: a client that is not closed lets the process exit"() {
    globalThis.sql = new SQL(process.env.SERVER_URL);
    await onThread(() => send(globalThis.sql, "SELECT 1"));
  },

  async "answers come in order on one connection"() {
    await using sql = connect({ max: 1 });
    await onThread(async () => {
      const query = sql.unsafe("query").execute();
      using _ = await sql.reserve();
      same(Bun.peek.status(query), "fulfilled");
    });
  },

  async "a query that waits for a connection can be cancelled"() {
    await using sql = connect({ max: 1 });
    await onThread(async () => {
      using _ = await sql.reserve();
      await rejects(async () => await sql.unsafe("cancelled").execute().cancel(), /Query cancelled/);
    });
    same(sent(), []);
  },

  async "a transaction fails when its connection is lost"() {
    await using sql = connect({ max: 1 });
    await onThread(async () => {
      await rejects(
        sql.begin(tx => tx.savepoint(inner => send(inner, "HANG UP"))),
        closed,
      );
      await (await sql.reserve()).close();
      same(await send(sql, "next"), 3);
    });
  },

  async "a thread opens the connections that it needs, up to max"() {
    await using sql = connect();
    await onThread(async () => {
      same(await sql.connect(), sql);
      await send(sql, "one");
      await sql.begin(tx => send(tx, "two"));
      sql.flush();
      same(get("opened"), 1);
      const reserved = await times(3, () => sql.reserve());
      const controller = new AbortController();
      const fourth = sql.reserve({ signal: controller.signal });
      controller.abort();
      await rejects(fourth, { name: "AbortError" });
      for (const one of reserved) one.release();
      await times(9, () => send(sql, "many"));
    });
    same(get("opened"), 3);
  },

  async "a full server fails the query"() {
    await using sql = connect();
    Atomics.store(state, "limit", 0);
    await onThread(() => rejects(send(sql, "query"), /Too many connections/));
    await onThread(() => rejects(sql.connect(), /Too many connections/));
  },

  async "a query outlasts a failed connection if another is released"() {
    await using sql = connect({ onclose: () => add("step") });
    Atomics.store(state, "limit", 1);
    await onThread(async () => {
      const reserved = await sql.reserve();
      await Promise.all([send(sql, "queued"), until("step", 1).then(reserved.release)]);
    });
    same(sent(), ["queued"]);
  },

  async "what has one session refuses other threads"() {
    await using sqlite = new SQL(":memory:");
    await using sql = connect();
    const refuses = (handle, ...uses) =>
      onThread(async () => {
        for (const use of [() => send(handle, "stray"), handle.close, ...uses])
          await rejects(async () => use(() => {}), refused);
      });
    await refuses(sqlite, sqlite.begin);
    await onThread(() =>
      rejects(
        sql.listen("news", () => {}),
        refused,
      ),
    );
    if (adapter === "postgres") await onThread(() => rejects(sql`stray`.readable().getReader().read(), refused));
    async function useHandles() {
      await sql.begin(tx => refuses(tx, tx.savepoint, tx.flush));
      using reserved = await sql.reserve();
      await refuses(reserved, reserved.begin, reserved.release);
      await rejects(send(sql, "BEGIN"), /Only use sql.begin/);
    }
    await useHandles();
    await onThread(useHandles);
    const restricted = Thread.restrict(sql.unsafe("stray"));
    await onThread(() => rejects(async () => sql``.execute.call(restricted), refused));
    ok(!sent().includes("stray"));
  },

  async "a query runs once, on the thread that starts it"() {
    await using sql = await onThread(connect);
    const fragment = new Thread(() => sql`fragment`).join();
    const outer = sql`with ${fragment}`.simple();
    await new Thread(async () => await outer).join();
    await new Thread(() => sql.unsafe("returned")).asyncJoin();
    const cancelled = sql.unsafe("cancelled").cancel();
    await onThread(() => rejects(async () => await cancelled, /Query cancelled/));
    await rejects(async () => outer.cancel(), refused);
    same(sent(), ["with fragment", "returned"]);

    const texts = Array.from({ length: 40 }, (_, i) => `query ${i + 10}`);
    const queries = texts.map(text => sql.unsafe(text));
    await onThreads(3, async () => {
      await sql.connect();
      add("step");
      blockUntil("step", 3);
      for (const query of queries) query.execute();
    });
    await Promise.all(queries);
    same(sent().slice(2).sort(), texts);
  },

  async "close() waits for the transaction of another thread"() {
    const sql = connect();
    const thread = onThread(() => sql.begin(async tx => (await send(tx, "HOLD"), await send(tx, "last"))));
    await until("held", 1);
    const closing = sql.close().then(() => [Thread.current.id, sent().slice(1)]);
    await onThread(async () => {
      for (const use of [() => send(sql, "late"), () => sql.begin(() => {}), sql.reserve, sql.connect])
        await rejects(use(), closed);
    });
    add("released");
    same(await closing, [0, ["HOLD", "last", "COMMIT"]]);
    await thread;
  },

  async "close() with a timeout fails the query of another thread"() {
    const sql = connect();
    const thread = onThread(() => rejects(send(sql, "HOLD"), closed));
    await until("held", 1);
    await sql.close({ timeout: 0 });
    await thread;
    add("released");
  },

  async "close() does not wait for a blocked thread that has no queries"() {
    const sql = connect();
    await send(sql, "first");
    const thread = new Thread(async () => await sql.close());
    same(Bun.peek.status(thread.join()), "fulfilled");
    await rejects(send(sql, "late"), closed);
  },

  async "close() warns of a blocked thread, whose transaction goes on"() {
    const clients = [connect()];
    const warnings = [];
    process.removeAllListeners("warning").on("warning", ({ message }) => (warnings.push(message), add("step")));
    const thread = onThread(() => {
      clients.push(connect());
      const block = () => (add("step"), blockUntil("step", 4));
      return clients[0].begin(() => clients[1].begin(block));
    });
    await until("step", 1);
    await Promise.all(clients.map(sql => sql.close()));
    add("step");
    await thread;
    same(sent().slice(2), ["COMMIT", "COMMIT"]);
    same(
      warnings.map(text => text.startsWith("sql.close() stopped waiting")),
      [true, true],
    );
  },

  async "a query that races with close() is answered before it or refused"() {
    const sql = connect();
    let sentAtClose;
    const counts = await onThreads(4, async k => {
      for (let count = 0; ; count++) {
        if (k === 0 && count === 5) sentAtClose = (await sql.close({ timeout: 600 }), log.length);
        try {
          await send(sql, "query");
        } catch (error) {
          same(error.code, closed.code);
          return count;
        }
      }
    });
    same([log.length, counts.reduce((a, b) => a + b)], [sentAtClose, sentAtClose]);
  },

  async "onconnect and onclose run in the async context of the creator"() {
    const storage = new AsyncLocalStorage();
    const calls = [];
    const note = what => (calls.push(what, storage.getStore()), add("step"));
    const sql = storage.run("creator", connect, { onconnect: () => note("onconnect"), onclose: () => note("onclose") });
    const work = () => sql.begin(async tx => (await send(tx, "query"), storage.getStore()));
    same(await storage.run("user", onThread, work), "user");
    await Promise.all([sql.close(), until("step", 2)]);
    same(calls, ["onconnect", "creator", "onclose", "creator"]);
  },

  async "threads that have ended leave nothing behind"() {
    await using sql = connect();
    // There is one for each thread that uses the client.
    const countMaps = () => (Bun.gc(true), heapStats().objectTypeCounts.Map);
    const use = k => (k === 0 ? sql.begin(tx => send(tx, "query")) : send(sql, "query"));
    await onThreads(3, use);
    const before = countMaps();
    for (let i = 0; i < 10; i++) await onThreads(3, use);
    const more = countMaps() - before;
    ok(more < 8, `${more} more Maps`);
  },

  async "listen() calls back on its thread until another closes the client"() {
    let sql, heard;
    const thread = onThread(async () => {
      sql = connect();
      await sql.listen("news", payload => ((heard = [payload, Thread.current.id]), add("step")));
      add("step");
      return Thread.current.id;
    });
    await until("step", 1);
    await send(sql, "NOTIFY");
    await until("step", 2);
    await sql.close();
    same(heard, ["hello", await thread]);
  },

  async "listen() can be ended by other threads while its own is blocked"() {
    await using sql = connect();
    const [first, ...rest] = await times(4, i => sql.listen("channel" + i, () => {}));
    same(Bun.peek.status(new Thread(() => first.unlisten()).join()), "fulfilled");
    await until("unlistened", 1);
    const end = subscription => (add("step"), blockUntil("step", 6), subscription.unlisten());
    await Promise.all([...rest, ...rest].map(one => new Thread(end, one)).map(thread => thread.join()));
    await until("open", 0);
  },

  async "listen() does not call back after another thread has ended it"() {
    for (const way of ["unlisten", "close"]) {
      await using sql = connect();
      const { promise, resolve } = Promise.withResolvers();
      let calls = 0;
      // The second listener is due before the event loop of this thread turns.
      await sql.listen("news", () => resolve(new Thread(() => (way === "close" ? sql : second)[way]()).join()));
      const second = await sql.listen("news", () => calls++);
      await using sender = connect();
      await send(sender, "NOTIFY");
      await promise;
      same({ way, calls }, { way, calls: 0 });
    }
  },
};

try {
  await cases[name]();
} catch (error) {
  console.error(error);
  process.exit(1);
}
await until("open", 0);
add("stopped");
console.log("done");
