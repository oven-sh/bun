import assert from "node:assert/strict";

const steps = Number(process.env.STEPS ?? 100);
const tls = process.env.TLS && JSON.parse(process.env.TLS);
const times = (length, fn) => Array.from({ length }, (_, i) => fn(i));
const onThread = fn => new Thread(fn).join();
const joinAll = threads => Promise.all(threads.map(thread => thread.asyncJoin()));
const turn = () => new Promise(resolve => setImmediate(resolve));
const refusal = { name: "ConcurrentAccessError" };

function listen(websocket) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    tls,
    fetch: (request, server) => void server.upgrade(request, { data: { list: [] } }),
    websocket: { message() {}, ...websocket },
  });
}

function dial(port) {
  const client = new WebSocket(`${tls ? "wss" : "ws"}://127.0.0.1:${port}`, { tls: { rejectUnauthorized: false } });
  const messages = [];
  client.onmessage = ({ data }) => messages.push(typeof data === "string" ? data : `binary ${data}`);
  for (const type of ["ping", "pong"]) client.addEventListener(type, ({ data }) => messages.push(`${type} ${data}`));
  const until = (type, isDone = () => true) =>
    new Promise((resolve, reject) => {
      client.addEventListener(type, event => isDone(event) && resolve());
      client.addEventListener("error", ({ message }) => reject(new Error(message)));
      client.addEventListener("close", ({ code }) => reject(new Error(`Closed with ${code} before "${type}"`)));
    });
  return {
    until,
    client,
    opened: until("open"),
    received: new Promise(resolve => (client.onclose = () => resolve(messages))),
  };
}

function start(options) {
  const accepted = [];
  const server = listen({ ...options, open: ws => (ws.subscribe("all"), accepted.push(ws)) });
  async function connect() {
    const peer = dial(server.port);
    await peer.opened;
    return { ...peer, ws: accepted.pop() };
  }
  return { server, connect };
}

export const cases = {
  async everyMethod() {
    for (const publishToSelf of [false, true]) {
      const { server, connect } = start({ publishToSelf, perMessageDeflate: true });
      const { ws, received } = await connect();
      const other = await connect();
      const results = onThread(() => {
        const bytes = Buffer.from("abc");
        const results = [
          ws.readyState,
          ws.send("é", true),
          ws.send(new Blob(["blob"])),
          ws.sendText("text"),
          ws.sendBinary(bytes),
          ws.ping("i"),
          ws.pong("o"),
          ws.publish("all", 12),
          ws.publishText("all", "t"),
          ws.publishBinary("all", bytes),
          server.publish("all", "last"),
        ];
        bytes.fill(0);
        return results;
      });
      assert.deepEqual(results, [1, 2, 4, 4, 3, 1, 1, 2, 1, 3, 4]);
      // Nothing but the posted task flushes these.
      await other.until("message", ({ data }) => data === "last");
      ws.close();
      other.ws.close();
      const sent = ["é", "binary blob", "text", "binary abc", "ping i", "pong o"];
      const published = ["12", "t", "binary abc"];
      assert.deepEqual(await received, [...sent, ...(publishToSelf ? published : []), "last"]);
      assert.deepEqual(await other.received, [...published, "last"]);
      server.stop(true);
    }
  },

  async errorsGoToTheCaller() {
    const { server, connect } = start();
    const { ws, received } = await connect();
    const restricted = Thread.restrict({});
    onThread(() => {
      assert.throws(() => ws.sendText(1), { message: "sendText expects a string" });
      assert.throws(() => ws.ping(Buffer.alloc(126)), RangeError);
      assert.throws(() => server.publish("", "a"), { message: "publish requires a topic string" });
      assert.throws(() => ws.send(restricted), refusal);
      assert.throws(() => ws.close(), refusal);
      assert.throws(() => ws.terminate(), refusal);
      assert.throws(() => ws.subscribe("a"), refusal);
      assert.throws(() => ws.getBufferedAmount(), refusal);
      assert.throws(() => ws.cork(() => {}), refusal);
      assert.throws(() => (ws.data = {}), refusal);
    });
    server.stop(true);
    assert.deepEqual(await received, []);
  },

  async ownerDoesNotOvertake() {
    for (const [act, ...more] of [
      [ws => ws.send("c"), "c"],
      [(ws, server) => server.publish("all", "c"), "c"],
      [ws => ws.publish("all", "c"), "c"],
      [ws => ws.pong("c"), "pong c"],
      [ws => ws.subscribe("later")],
      [ws => ws.unsubscribe("all")],
      [ws => ws.close()],
      [ws => ws.terminate()],
      [(ws, server) => server.stop()],
      [(ws, server) => server.stop(true)],
      [(ws, server) => server.reload({ fetch() {}, websocket: { message() {} } })],
    ]) {
      const { server, connect } = start({ publishToSelf: true });
      const { ws, received } = await connect();
      onThread(() => (ws.send("a"), ws.publish("all", "b"), server.publish("later", "too early")));
      act(ws, server);
      server.stop(true);
      assert.deepEqual(await received, ["a", "b", ...more]);
      assert.deepEqual(
        onThread(() => [ws.readyState, ws.send("a"), ws.publish("all", "a"), server.publish("all", "a")]),
        [3, 0, 0, 0],
      );
    }
  },

  async lockGivesTheOrder() {
    const { server, connect } = start();
    const { ws, received } = await connect();
    const lock = new Lock();
    let next = 0;
    function step(i) {
      ws.data.list.push({ i });
      lock.hold(() => (i % 2 ? ws.send(String(next++)) : server.publish("all", String(next++))));
    }
    const threads = times(4, () => new Thread(() => times(steps, step)));
    for (let i = 0; i < steps; i++) (step(i), await turn());
    await joinAll(threads);
    ws.close();
    assert.deepEqual(await received, times(5 * steps, String));
    assert.equal(ws.data.list.length, 5 * steps);
    server.stop(true);
  },

  async whatIsAcceptedBeforeTheCloseArrives() {
    for (let round = 0; round < 4; round++) {
      const { server, connect } = start();
      const { ws, until, received } = await connect();
      function sendUntilRefused(id) {
        let count = 0;
        while (count < 5 * steps && ws.send(`${id} ${count}`)) count++;
        while (ws.readyState === 1);
        return count;
      }
      const threads = times(3, id => new Thread(sendUntilRefused, id));
      await until("message");
      round % 2 ? ws.close() : server.stop(true);
      const messages = await received;
      for (const [id, count] of (await joinAll(threads)).entries()) {
        assert.deepEqual(
          messages.filter(message => message.startsWith(id)),
          times(count, i => `${id} ${i}`),
        );
      }
      server.stop(true);
    }
  },

  async closingPublisherDoesNotGetItsOwnMessages() {
    const { server, connect } = start();
    const other = await connect();
    let published = 0;
    for (let round = 0; round < 8; round++) {
      const { ws, received } = await connect();
      const state = { ready: 0, count: 0 };
      function publishUntilClosed() {
        Atomics.add(state, "ready", 1);
        while (Atomics.load(state, "ready") < 5);
        for (let i = 0; i < steps && ws.readyState === 1; i++) {
          ws.publish("all", "a");
          Atomics.add(state, "count", 1);
        }
      }
      const threads = times(4, () => new Thread(publishUntilClosed));
      Atomics.add(state, "ready", 1);
      while (Atomics.load(state, "count") < 16);
      round % 2 ? ws.close() : ws.terminate();
      await joinAll(threads);
      assert.deepEqual(await received, []);
      published += state.count;
    }
    server.stop(true);
    assert.equal((await other.received).length, published);
  },

  async publishersCloseAndAreCollected() {
    const { server, connect } = start();
    const { ws, received } = await connect();
    async function publishWhileClosing() {
      const { ws, client } = await connect();
      const thread = new Thread(() => times(steps, i => (ws.send("a"), ws.publish("all", String(i)))));
      client.terminate();
      await thread.asyncJoin();
    }
    for (let round = 0; round < 4; round++) (await publishWhileClosing(), Bun.gc(true));
    ws.close();
    assert.deepEqual(await received, times(4, () => times(steps, String)).flat());
    server.stop(true);

    times(4, () => {
      const server = listen();
      onThread(() => server.publish("all", "a"));
      server.stop();
    });
    Bun.gc(true);
    await turn();
    Bun.gc(true);
  },

  async fullQueueThrowsAndLosesNothing() {
    const { server, connect } = start();
    const { ws, client, until } = await connect();
    client.onmessage = null;
    const megabyte = new Uint8Array(1 << 20);
    for (const [limit, send] of [
      [16, () => server.publish("all", megabyte)],
      [64, () => ws.send(megabyte)],
    ]) {
      onThread(() => {
        times(limit, () => assert.equal(send(), megabyte.length));
        assert.throws(send, { ...refusal, message: /^Too many WebSocket messages/ });
      });
      let count = 0;
      await until("message", () => ++count === limit);
    }
    server.stop(true);
  },

  async backlogOfAFlushCostsNoMessages() {
    for (const closeOnBackpressureLimit of [false, true]) {
      for (const [backpressureLimit, method, count, size] of [
        [1 << 20, "publish", 15, 1 << 20],
        [1 << 20, "publish", 1000, 15_000],
        [undefined, "send", 32, 1 << 20],
      ]) {
        const { server, connect } = start({ backpressureLimit, closeOnBackpressureLimit });
        const { ws, client, until } = await connect();
        const got = [];
        client.onmessage = ({ data }) => got.push(typeof data === "string" ? data : data.length);
        const bytes = new Uint8Array(size);
        onThread(() => {
          times(count, () => (method === "send" ? ws.send(bytes) : server.publish("all", bytes)));
          server.publish("all", "same flush");
        });
        ws.getBufferedAmount();
        onThread(() => server.publish("all", "next flush"));
        assert.notEqual(ws.send("owner"), 0);
        await until("message", ({ data }) => data === "owner");
        assert.deepEqual(got, [...times(count, () => size), "same flush", "next flush", "owner"]);
        assert.equal(ws.readyState, 1);
        server.stop(true);
      }
    }
  },

  async stalledSubscriberStaysBounded() {
    const megabyte = new Uint8Array(1 << 20);
    const { server, connect } = start({ backpressureLimit: megabyte.length });
    const { ws } = await connect();
    for (let i = 0; i < 40; i++) {
      onThread(() => server.publish("all", megabyte));
      assert.ok(ws.getBufferedAmount() < 5 * megabyte.length);
    }
    server.stop(true);
  },

  async slowClientRefusesLaterMessages() {
    const { server, connect } = start({ backpressureLimit: 1024 });
    const { ws, client, until } = await connect();
    client.onmessage = null;
    const megabyte = new Uint8Array(1 << 20);
    const send = () => onThread(() => ws.send(megabyte));
    let accepted = 0;
    while (send()) (accepted++, ws.getBufferedAmount());
    await until("message", () => --accepted === 0);
    assert.equal(send(), megabyte.length);
    server.stop(true);
  },

  async ownerIsAThreadThatEnds() {
    const state = { server: null, ws: null, isDone: false };
    const set = (key, value) => (Atomics.store(state, key, value), Atomics.notify(state, key));
    const owner = new Thread(async () => {
      set("server", listen({ open: ws => set("ws", ws) }).unref());
      await Atomics.waitAsync(state, "isDone", false).value;
      onThread(() => state.ws.send("last"));
    });
    await Atomics.waitAsync(state, "server", null).value;
    const { client, opened, until, received } = dial(state.server.port);
    await opened;
    await Atomics.waitAsync(state, "ws", null).value;
    state.ws.send("first");
    await until("message");
    set("isDone", true);
    await until("message");
    // On Windows an open WebSocket keeps its event loop alive.
    if (process.platform === "win32") client.close();
    while (state.server.publish("all", "a")) await turn();
    await owner.asyncJoin();
    assert.deepEqual(await received, ["first", "last"]);
    assert.deepEqual([state.ws.readyState, state.ws.send("a"), state.ws.publish("all", "a")], [3, 0, 0]);
  },
};

if (import.meta.main) {
  const name = process.argv[2];
  if (name.startsWith("exit")) {
    const server = listen({
      open: ws => ws.subscribe("all"),
      message(ws) {
        setImmediate(() => {
          onThread(() => (ws.send("a"), server.publish("all", "b"), name === "exitOnThread" && process.exit(0)));
          process.exit(0);
        });
      },
    });
    console.log(server.port);
  } else {
    await cases[name]();
    console.log("done");
  }
}
