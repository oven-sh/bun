// What Bun's server does with the promises of handlers, and in which order. Inference can do this one.
import { connect } from "node:net";

const log = what => console.log(what);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const after = (promise, text) => promise.then(() => new Response(text));
process.on("unhandledRejection", error => log("unhandled " + error.message));

async function failing(turns, text) {
  while (turns--) await 0;
  throw new Error(text);
}
function watched(promise) {
  const note = what => () => log(what);
  promise.then(note("first"), note("first failed")).then(note("behind first"));
  queueMicrotask(() => void promise.then(note("second"), note("second failed")));
  process.nextTick(note("tick"));
  setImmediate(() => void promise.then(note("third"), note("third failed")));
  return promise;
}
/** The server is the first to subscribe, and its reaction has jobs on both sides. */
function amidJobs(start, settle) {
  const own = Promise.withResolvers();
  const chain = name =>
    void Promise.resolve(name + 1)
      .then(log)
      .then(() => log(name + 2));
  start(() => {
    own.promise.then(
      () => log("behind " + server.pendingRequests),
      () => log("behind failure"),
    );
    (chain("before"), settle(own), chain("after"));
  });
  return own.promise;
}
const afterPause = f => void pause(1).then(f);
let gate, client;
const HANDLERS = {
  plain: () => new Response("plain"),
  throws() {
    throw new Error("throws");
  },
  fulfilled: async () => new Response("fulfilled"),
  job: () => after(Promise.resolve(), "job"),
  tick: () => after(new Promise(resolve => process.nextTick(resolve)), "tick"),
  timer: () => after(pause(1), "timer"),
  body: async request => new Response(await request.text()),
  theirs: () => fetch(server.url + "plain"),
  nested: async () => new Response("nested " + (await (await server.fetch(server.url + "job")).text())),
  rejected: () => failing(0, "rejected"),
  rejectedInJob: () => failing(3, "in a job"),
  rejectedInTick: () => new Promise((_, reject) => process.nextTick(() => reject(new Error("in a tick")))),
  rejectedLater: () => pause(1).then(() => failing(0, "later")),
  beside: () => (failing(1, "beside"), failing(2, "own")),
  watchedJob: () => watched(after(Promise.resolve(), "job")),
  watchedLater: () => watched(after(new Promise(resolve => setImmediate(() => setImmediate(resolve))), "later")),
  watchedFailure: () => watched(failing(2, "job")),
  watchedLateFailure: () =>
    watched(new Promise(resolve => setImmediate(() => setImmediate(resolve))).then(() => failing(0, "later"))),
  fulfilledInTask: () => amidJobs(setImmediate, own => own.resolve(new Response("in a task"))),
  rejectedInTask: () => amidJobs(setImmediate, own => own.reject(new Error("in a task"))),
  adoptedInTask: () => amidJobs(setImmediate, own => own.resolve(failing(0, "adopted"))),
  fulfilledAmidJobs: () => amidJobs(afterPause, own => own.resolve(new Response("amid jobs"))),
  rejectedAmidJobs: () => amidJobs(afterPause, own => own.reject(new Error("amid jobs"))),
  adoptedAmidJobs: () => amidJobs(afterPause, own => own.resolve(failing(0, "adopted"))),
  async handledLate() {
    throw new Error("late");
  },
  // Two requests wait for the same promise.
  shared() {
    if (gate) return (setImmediate(() => gate.reject(new Error("shared"))), gate.promise);
    gate = Promise.withResolvers();
    return (fetch(server.url + "shared").then(response => response.text()), gate.promise);
  },
  aborted(request) {
    client.destroy();
    return new Promise((_, reject) => request.signal.addEventListener("abort", () => reject(new Error("aborted"))));
  },
  upgrade: async request => void server.upgrade(request),
  upgradeInJob: async request => (await 0, void server.upgrade(request)),
  upgradeLater: async request => (await pause(1), void server.upgrade(request)),
  upgradeAndFail: request => (server.upgrade(request), failing(1, "upgraded")),
  upgradeAndFailLater: request => (server.upgrade(request), pause(1).then(() => failing(0, "upgraded later"))),
  upgradeAndCatch(request) {
    const promise = (server.upgrade(request), pause(1).then(() => failing(0, "caught")));
    return (promise.catch(() => {}), promise);
  },
  stop: () => (server.stop(true), pause(1).then(() => failing(0, "stopped"))),
};
const handlers = new Map(Object.entries(HANDLERS));
const handle = request => handlers.get(request.url.slice(request.url.lastIndexOf("/") + 1))(request);
const options = {
  hostname: "127.0.0.1",
  port: 0,
  routes: { "/route/:name": handle },
  fetch: handle,
  error: error => (log("error " + error.message), new Response(error.message, { status: 500 })),
  websocket: { open: socket => socket.close(), message() {} },
};
const server = Bun.serve(options);

for (const prefix of ["route/", ""])
  for (const name of handlers.keys()) {
    if (prefix && name === "stop") continue;
    const url = server.url + prefix + name;
    log("- " + prefix + name);
    gate = undefined;
    let outcome = "";
    if (name.startsWith("upgrade")) await new Promise(resolve => (new WebSocket(url).onclose = resolve));
    else if (name === "aborted") {
      client = connect(server.port, "127.0.0.1");
      client.write("GET /" + prefix + "aborted HTTP/1.1\r\nHost: a\r\n\r\n");
      await new Promise(resolve => client.on("close", resolve));
    } else
      try {
        const response = await fetch(url, { method: "POST", body: "sent" });
        outcome = response.status + " " + (await response.text());
      } catch (error) {
        outcome = error.name;
      }
    await pause(20);
    while (server.pendingRequests) await pause(5);
    // Rejections are reported after all the timers that are due.
    await new Promise(resolve => setImmediate(resolve));
    log(outcome);
  }
