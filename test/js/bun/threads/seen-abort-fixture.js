import assert, { deepStrictEqual as same } from "node:assert";
import { once } from "node:events";
import http2 from "node:http2";

const ignore = () => {};
const onThread = (fn, ...args) => new Thread(fn, ...args).asyncJoin();
const ofRequest = signal => new Request("data:,", { signal }).signal;
// No task runs on this thread meanwhile.
const abortElsewhere = controller => new Thread(() => controller.abort("reason")).join();

async function until(condition) {
  for (const end = Date.now() + 60_000; !condition(); await Bun.sleep(1)) assert(Date.now() < end, String(condition));
}

/** Lets an end that should not be sent get out before this thread's event loop runs. */
async function holdUpEventLoop() {
  for (let i = 0; i < 50; i++) await null;
  await new Promise(process.nextTick);
  Bun.sleepSync(20);
}

/** The Thread stays away from its event loop until the result is disposed of. */
async function onBlockedThread(fn) {
  const state = { go: 0 };
  const thread = new Thread(() => {
    state.result = { value: fn() };
    Atomics.wait(state, "go", 0);
  });
  await until(() => state.result);
  const release = () => (Atomics.store(state, "go", 1), Atomics.notify(state, "go"), thread.asyncJoin());
  return { ...state.result, [Symbol.asyncDispose]: release };
}

/** For one upload. `outcome` says whether the client has ended the body, or cut it off. */
function serve() {
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      try {
        for await (const _ of request.body) peer.hasBegun = true;
        peer.outcome = "complete";
      } catch {
        peer.outcome = "cut";
      }
      return new Response();
    },
  });
  const peer = { url: server.url.href, [Symbol.dispose]: () => server.stop(true) };
  return peer;
}

async function serveHTTP2() {
  const server = http2.createSecureServer(JSON.parse(process.env.TLS));
  const sessions = [];
  server.on("session", session => sessions.push(session.on("error", ignore)));
  server.on("stream", stream => {
    stream.on("error", ignore).on("data", () => (peer.hasBegun = true));
    stream.on("end", () => stream.rstCode || stream.aborted || (peer.outcome ??= "complete"));
    stream.on("close", () => (peer.outcome ??= "cut"));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const stop = () => (sessions.forEach(it => it.destroy()), server.close());
  const peer = { url: `https://127.0.0.1:${server.address().port}/`, [Symbol.dispose]: stop };
  return peer;
}

async function expectCut(peer) {
  await until(() => peer.outcome);
  same(peer.outcome, "cut");
}

async function* rows(peer, stop) {
  yield "half";
  await until(() => peer.hasBegun);
  stop();
  holdUpEventLoop();
}

const uploads = {
  "a generator": (peer, stop) => ({ body: rows(peer, stop) }),
  "a direct stream": (peer, stop) => ({
    body: new ReadableStream({
      type: "direct",
      async pull(sink) {
        for await (const row of rows(peer, stop)) sink.write(row);
        sink.close();
      },
    }),
  }),
  "a known length": (peer, stop) => ({
    headers: { "Content-Length": "8" },
    body: (async function* () {
      yield* rows(peer, stop);
      yield "rest";
    })(),
  }),
  "HTTP/2": (peer, stop) => ({ body: rows(peer, stop), protocol: "http2", tls: { rejectUnauthorized: false } }),
};

async function upload(peer, signal, options) {
  return fetch(peer.url, { method: "POST", signal, ...options }).catch(it => it);
}

const cases = {
  async "an upload is cut off by another thread's timeout"() {
    using peer = serve();
    const state = {};
    const waitForTimeout = signal => {
      state.isWaiting = true;
      while (!signal.aborted) Bun.sleepSync(1);
    };
    // It can only fire once its Thread is released.
    const maker = await onBlockedThread(() => AbortSignal.timeout(1));
    const result = onThread(
      signal => upload(peer, signal, { body: rows(peer, () => waitForTimeout(signal)) }),
      maker.value,
    );
    await until(() => state.isWaiting);
    await maker[Symbol.asyncDispose]();
    same((await result).name, "TimeoutError");
    await expectCut(peer);
  },

  async "an ended Thread's upload is cut off though its listener closes the stream"() {
    using peer = serve();
    const [controller, later, state] = [new AbortController(), new AbortController(), {}];
    const { signal } = controller;
    await onThread(() => {
      const request = new Request(peer.url, { signal, method: "POST" });
      const start = source => {
        source.enqueue("half");
        signal.onabort = () => Promise.try(() => source.close()).catch(ignore);
      };
      later.signal.onabort = () =>
        fetch(request, { body: new ReadableStream({ start }) }).catch(it => (state.reason = it));
    });
    await using _ = await onBlockedThread(() => void (signal.onabort = ignore));
    later.abort();
    await until(() => peer.hasBegun);
    controller.abort("reason");
    await expectCut(peer);
    await until(() => state.reason === "reason");
  },
};

for (const [name, optionsFor] of Object.entries(uploads)) {
  cases[`an upload with ${name} is cut off by an abort that has not reached its thread`] = async () => {
    const check = async (run, derive, pass = it => it) => {
      using peer = await (name === "HTTP/2" ? serveHTTP2() : serve());
      const controller = new AbortController();
      await using maker = await onBlockedThread(() => pass(controller.signal));
      const reason = await run(() =>
        upload(
          peer,
          derive(maker.value),
          optionsFor(peer, () => abortElsewhere(controller)),
        ),
      );
      same(reason, "reason");
      await expectCut(peer);
    };
    for (const derive of [it => it, ofRequest, it => AbortSignal.any([AbortSignal.timeout(1e9), it])]) {
      await check(onThread, derive);
      await check(fn => fn(), derive);
      await check(onThread, derive, ofRequest);
    }
  };
}

export const names = Object.keys(cases);

if (import.meta.main) {
  await cases[process.argv[2]]();
  console.log("done");
}
