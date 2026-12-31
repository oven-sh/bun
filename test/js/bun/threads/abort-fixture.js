import { heapStats } from "bun:jsc";
import assert, { deepStrictEqual as same } from "node:assert";
import { getEventListeners } from "node:events";
import fs from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const ignore = () => {};
const onThread = (fn, ...args) => new Thread(fn, ...args).asyncJoin();
const followBriefly = signal => void ((signal.onabort = ignore), (signal.onabort = null));
const requestWith = signal => new Request("data:,", { signal });
// No task runs on this thread meanwhile.
const abortElsewhere = controller => new Thread(() => controller.abort("reason")).join();

async function until(condition, what = String(condition)) {
  for (const end = Date.now() + Number(process.env.PATIENCE_MS); !condition(); await Bun.sleep(1)) {
    assert(Date.now() < end, what);
  }
}

function countSignals() {
  // The first collection lets go of what a dead signal has kept.
  for (let i = 0; i < 3; i++) Bun.gc(true);
  return heapStats().objectTypeCounts.AbortSignal;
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

/** `prepare` runs on a Thread, which ends. The result has the function that it returned called by its heir. */
async function leaveToHeir(prepare) {
  const later = new AbortController();
  await onThread(() => void (later.signal.onabort = prepare()));
  return () => later.abort();
}

/** Calls `fn` on this Thread after its event loop has ended. */
function afterEventLoop(fn) {
  let isCalled = false;
  globalThis.registry = new FinalizationRegistry(() => isCalled || ((isCalled = true), fn()));
  for (let i = 0; i < 100; i++) registry.register({}, i);
  Bun.gc(true);
}

const derivations = {
  "a Request": signal => requestWith(signal).signal,
  "a clone": signal => requestWith(signal).clone().signal,
  "a copy": signal => new Request(requestWith(signal)).signal,
  "a changed copy": signal => new Request(requestWith(signal), { method: "PUT" }).signal,
  "any()": signal => AbortSignal.any([signal]),
  "any() of a Request and a timeout": signal => AbortSignal.any([requestWith(signal).signal, AbortSignal.timeout(1e9)]),
};

async function passOn(signal, derive, hops) {
  const all = [signal];
  while (hops--) all.push(await onThread(derive, all.at(-1)));
  return all;
}

const consumers = {
  fetch: signal => fetch(server.url, { signal, method: "POST", body: "a" }),
  "fetch of a Request": signal => fetch(new Request(server.url, { signal, method: "POST", body: "a" })),
  "fetch with any()": signal => fetch(server.url, { signal: AbortSignal.any([signal]) }),
  writeFile: signal => fs.promises.writeFile("written", "a", { signal }),
  writeFileSync: signal => fs.writeFileSync("written", "a", { signal }),
  readFile: signal => fs.promises.readFile("missing", { signal }),
  spawn: signal => Bun.spawn([process.execPath], { signal }),
  spawnSync: signal => Bun.spawnSync([process.execPath], { signal }),
  pipeTo: signal => new Response("a").body.pipeTo(new WritableStream({ write: () => server.requests++ }), { signal }),
  sleep: signal => sleep(1e6, undefined, { signal }),
  throwIfAborted: signal => signal.throwIfAborted(),
};

const thatWait = ["fetch", "fetch of a Request", "fetch with any()", "pipeTo", "sleep"];

const server = { url: "", requests: 0 };
function serve(respond = () => new Response()) {
  const it = Bun.serve({ port: 0, idleTimeout: 0, fetch: request => (server.requests++, respond(request)) });
  server.url = it.url.href;
  return it;
}

/** `state.outcome` says whether the client has ended the body, or cut it off. */
function serveUpload(state) {
  return serve(async request => {
    try {
      for await (const _ of request.body) state.hasBegun = true;
      state.outcome = "complete";
    } catch {
      state.outcome = "cut";
    }
    return new Response();
  });
}

function streamThatClosesOn(signal) {
  return new ReadableStream({
    start(source) {
      source.enqueue("half");
      signal.addEventListener("abort", () => Promise.try(() => source.close()).catch(ignore));
    },
  });
}

async function uploadOfHeir(polls) {
  const [controller, state] = [new AbortController(), {}];
  using _ = serveUpload(state);
  const run = await leaveToHeir(() => {
    const request = new Request(server.url, { signal: controller.signal, method: "POST" });
    let copy;
    async function* rows() {
      yield "half";
      await until(() => state.hasBegun);
      state.isWaiting = true;
      if (!polls) return await until(() => state.reason);
      for (; !copy.signal.aborted; Bun.sleepSync(5)) await Bun.sleep(0);
    }
    return () => {
      if (polls) copy = request.clone();
      fetch(request, { body: rows() }).catch(it => (state.reason = it));
      copy ??= request.clone();
    };
  });
  await onThread(followBriefly, controller.signal);
  run();
  await until(() => state.isWaiting);
  controller.abort("reason");
  await until(() => state.outcome && state.reason);
  same([state.outcome, state.reason], ["cut", "reason"]);
}

const cases = {
  async "an ended Thread's upload is cut off though its listener closes the stream"() {
    for (const laterThread of [ignore, onThread, onBlockedThread]) {
      const [controller, state] = [new AbortController(), {}];
      const { signal } = controller;
      using _ = serveUpload(state);
      const callHeir = await leaveToHeir(() => {
        const request = new Request(server.url, { signal, method: "POST" });
        return () => fetch(request, { body: streamThatClosesOn(signal) }).catch(ignore);
      });
      await using later = await laterThread(() => void (signal.onabort = ignore));
      callHeir();
      await until(() => state.hasBegun);
      controller.abort();
      await until(() => state.outcome);
      same(state.outcome, "cut");
    }
  },

  async "an upload is cut off though its stream closes before its thread has heard of the abort"() {
    for (const derive of [it => it, derivations["a Request"], derivations["any()"]]) {
      const [controller, state] = [new AbortController(), {}];
      using _ = serveUpload(state);
      await onThread(async () => {
        const signal = derive(controller.signal);
        const body = new ReadableStream({ start: it => (state.source = it).enqueue("half") });
        const response = fetch(server.url, { signal, method: "POST", body }).catch(it => it);
        await until(() => state.hasBegun);
        abortElsewhere(controller);
        state.source.close();
        for (let i = 0; i < 20; i++) await null;
        // Time for the HTTP thread to send the end, if it was asked to.
        Bun.sleepSync(20);
        same(await response, "reason");
      });
      await until(() => state.outcome);
      same(state.outcome, "cut");
    }
  },

  async "a pipe on another thread's dependent is aborted though a listener of the signal closes the stream"() {
    for (const abort of [it => it.abort("reason"), abortElsewhere]) {
      const check = async controller => {
        const signal = await onThread(derivations["any()"], controller.signal);
        const piped = streamThatClosesOn(controller.signal).pipeTo(new WritableStream(), { signal });
        await new Promise(setImmediate);
        abort(controller);
        same(await piped.catch(it => it), "reason");
      };
      await check(new AbortController());
      await onThread(check, new AbortController());
    }
  },

  async "an ended Thread's upload follows a dependent that nothing else has"() {
    const controller = new AbortController();
    const state = { signal: AbortSignal.any([controller.signal]) };
    using _ = serveUpload(state);
    const callHeir = await leaveToHeir(() => {
      const body = new ReadableStream({ start: it => it.enqueue("a") });
      const requests = [new Request(server.url, { signal: state.signal, method: "POST", body })];
      return () => void fetch(requests.pop()).catch(reason => (state.reason = reason));
    });
    for (let i = 0; i < 20; i++) await onThread(() => followBriefly(state.signal));
    state.signal = null;
    callHeir();
    await until(() => state.hasBegun);
    countSignals();
    controller.abort("reason");
    await until(() => state.reason === "reason");
  },

  async "a pipe follows a dependent whose source other Threads use while it is made"() {
    const [controller, state] = [new AbortController(), {}];
    function* sources() {
      yield controller.signal;
      for (let i = 0; i < 20; i++) new Thread(followBriefly, controller.signal).join();
    }
    await onThread(() => {
      followBriefly(controller.signal);
      afterEventLoop(() => {
        const signal = AbortSignal.any(sources());
        new ReadableStream().pipeTo(new WritableStream(), { signal }).catch(reason => (state.reason = reason));
      });
    });
    controller.abort("reason");
    await until(() => state.reason === "reason");
  },

  async "a cancelled Request of another Thread is not sent"() {
    using _ = serve();
    for (const run of [onThread, (fn, signal) => onThread(() => ((signal.onabort = ignore), fn())), fn => fn()]) {
      for (const copies of [0, 1, 12]) {
        const controller = new AbortController();
        let request = await onThread(() => new Request(server.url, { signal: controller.signal, method: "POST" }));
        for (let i = 0; i < copies; i++) request = await onThread(() => request.clone());
        const send = () => {
          controller.abort("reason");
          const response = fetch(request);
          response.catch(ignore);
          same([Bun.peek(response), request.signal.reason], ["reason", "reason"]);
        };
        await run(send, controller.signal);
      }
    }
  },

  async "a listener that is added after a failed call and an await gets the event, once"() {
    const check = async (controller, derive) => {
      const [signal, heard] = [derive(controller.signal), []];
      const listen = name => signal.addEventListener("abort", () => (heard.push(name), listen("in a listener")));
      listen("before");
      abortElsewhere(controller);
      await Promise.try(consumers.pipeTo, signal).catch(ignore);
      listen("after");
      await until(() => heard.length > 1);
      await new Promise(setImmediate);
      same(heard, ["before", "after"]);
    };
    for (const derive of [it => it, it => new Thread(derivations["any()"], it).join()]) {
      await check(new AbortController(), derive);
      await onThread(check, new AbortController(), derive);
    }
  },

  async "a dependent has the reason of the first abort, whichever its thread hears of first"() {
    const [first, second, heard] = [new AbortController(), new AbortController(), []];
    const signal = AbortSignal.any([second.signal, first.signal]);
    using _ = serve(() => new Promise(ignore));
    const response = fetch(server.url, { signal }).catch(it => it);
    signal.onabort = () => heard.push(signal.reason);
    abortElsewhere(first);
    second.abort("second");
    same([[...heard], await response], [["reason"], "reason"]);
  },

  async "a dependent of a blocked Thread keeps its reason when the rest is collected"() {
    const controllers = Array.from({ length: 20 }, () => new AbortController());
    await using maker = await onBlockedThread(() => controllers.map(it => AbortSignal.any([it.signal])));
    await onThread(() => controllers.splice(0).forEach((it, index) => it.abort({ index })));
    await new Promise(setImmediate);
    countSignals();
    maker.value.forEach((it, index) => same(it.reason, { index }));
  },

  async "a dependent of another thread's dependent follows a timeout that nothing else has"() {
    const signals = Array.from({ length: 20 }, () => AbortSignal.any([AbortSignal.timeout(1)]));
    const reasons = new Set();
    countSignals();
    const follow = signal => (AbortSignal.any([signal]).onabort = event => reasons.add(event.target.reason));
    new Thread(() => signals.splice(0).forEach(follow)).join();
    countSignals();
    await until(() => reasons.size === 20);
  },

  async "a thread hears of a signal before it hears of another thread's dependent of that"() {
    const [controller, heard] = [new AbortController(), []];
    await onThread(
      dependent => {
        dependent.onabort = () => heard.push("dependent");
        controller.signal.onabort = () => heard.push("signal");
      },
      AbortSignal.any([controller.signal]),
    );
    controller.abort();
    await until(() => heard.length > 1);
    same(heard, ["signal", "dependent"]);
  },

  async "a thread that is told of an abort first does not get ahead of the aborting thread"() {
    for (let i = 0; i < Number(process.env.STEPS); i++) {
      const [controller, heard] = [new AbortController(), []];
      // The aborting thread tells these too, after the main thread.
      const listen = () => void (controller.signal.onabort = ignore);
      const addOthers = () => Promise.all(Array.from({ length: 100 }, () => onThread(listen)));
      await addOthers();
      const first = await onThread(derivations["any()"], controller.signal);
      const second = AbortSignal.any([first]);
      const heardByMain = new Promise(resolve => (controller.signal.onabort = () => resolve()));
      await onThread(async () => {
        first.onabort = () => heard.push("first");
        second.onabort = () => heard.push("second");
        controller.signal.onabort = () => (heard.push("signal"), queueMicrotask(() => heard.push("microtask")));
        await addOthers();
        await Promise.all([heardByMain.then(() => heard.push("main")), onThread(() => controller.abort())]);
        await until(() => heard.length > 4);
      });
      same(heard, ["signal", "first", "second", "microtask", "main"]);
    }
  },

  async "a listener of a signal is called though a later abort removes it"() {
    const [first, second, state] = [new AbortController(), new AbortController(), {}];
    first.signal.addEventListener("abort", () => (state.heard = true), { signal: second.signal });
    new Thread(() => (first.abort(), second.abort())).join();
    await until(() => state.heard);
  },

  async "a thread that has read that a signal is aborted gets no event, however many it has checked"() {
    const [controller, state] = [new AbortController(), {}];
    const others = Array.from({ length: 600 }, () => new AbortController().signal);
    await onThread(async () => {
      assert([controller.signal, ...others].every(it => !it.aborted));
      abortElsewhere(controller);
      assert(controller.signal.aborted);
      controller.signal.onabort = () => (state.heard = true);
      await Bun.sleep(1);
    });
    same(state, {});
  },

  async "a signal that lives on does not keep the dependents of a burst of work"() {
    const shutdown = new AbortController();
    async function burst(finish) {
      const all = Array.from({ length: 1000 }, () => new AbortController());
      const signals = all.map(it => AbortSignal.any([shutdown.signal, it.signal]));
      await onThread(async () => {
        signals.forEach(it => (it.onabort = ignore));
        all.splice(0).forEach(it => finish(it, signals.shift()));
        await Bun.sleep(1);
      });
    }
    for (const finish of [it => it.abort(), (_, signal) => (signal.onabort = null)]) {
      await burst(finish);
      await until(() => countSignals() < 300);
    }
    shutdown.abort();
  },

  async "a dependent of a timeout is collected once other threads no longer follow it"() {
    for (const use of [followBriefly, requestWith]) {
      for (let i = 1; i <= 1000; i++) {
        use(new Thread(derivations["any()"], AbortSignal.timeout(1e9)).join());
        if (i % 50 === 0) await Bun.sleep(1).then(() => Bun.gc(true));
      }
      await until(() => countSignals() < 2000);
    }
  },

  async "an heir's pipe is aborted after its event loop has ended"() {
    const [controller, state] = [new AbortController(), {}];
    const { signal } = controller;
    using _ = serveUpload(state);
    async function* rows() {
      yield "half";
      await until(() => state.hasBegun);
      abortElsewhere(controller);
      await fetch(server.url, { signal }).catch(ignore);
    }
    const run = await leaveToHeir(() => () => {
      signal.onabort = ignore;
      afterEventLoop(() => {
        const body = ReadableStream.from(rows()).pipeThrough(new TransformStream(), { signal });
        fetch(server.url, { method: "POST", body }).catch(ignore);
      });
    });
    run();
    await until(() => state.outcome);
    same(state.outcome, "cut");
  },

  async "a listener of a Request's signal lives as long as the signal that it was given"() {
    const [kept, state] = [new AbortController(), {}];
    await onThread(() => void (requestWith(kept.signal).signal.onabort = () => (state.heard = true)));
    for (let i = 0; i < 300; i++) {
      await onThread(it => void (requestWith(it.signal).signal.onabort = () => it), new AbortController());
    }
    await until(() => countSignals() < 150);
    kept.abort();
    await until(() => state.heard);
  },

  async "the signal of a Request waits for its listeners though another Request is shared"() {
    await onThread(controller => {
      const [mine, other] = [requestWith(controller.signal), requestWith(controller.signal)];
      new Thread(() => void other.clone()).join();
      abortElsewhere(controller);
      assert(!mine.signal.aborted);
    }, new AbortController());
  },

  async "a Response does not keep the signal of its Request alive through a listener"() {
    using _ = serve();
    for (let i = 0; i < 200; i++) {
      await onThread(async signal => {
        const request = new Request(server.url, { signal });
        const response = await fetch(request);
        request.signal.onabort = () => [signal, response];
        await response.text();
      }, new AbortController().signal);
    }
    await until(() => countSignals() < 150);
  },

  async "an abandoned pipe does not keep the signal of its Request alive"() {
    using _ = serve(() => new Response("body"));
    for (let i = 0; i < 200; i++) {
      await onThread(async signal => {
        const request = new Request(server.url, { signal });
        const response = await fetch(request);
        response.body.pipeThrough(new TransformStream({ flush: () => [signal, response] }), { signal: request.signal });
      }, new AbortController().signal);
    }
    await until(() => countSignals() < 150);
  },

  async "an abandoned download is closed though the signal of its Request has a listener or a pipe"() {
    let [closed, isDone] = [0, false];
    using source = serve(
      () =>
        new Response(
          new ReadableStream({ start: it => it.enqueue(Buffer.alloc(1 << 20)), cancel: () => void closed++ }),
        ),
    );
    const thread = onThread(async () => {
      async function abandon(signal, pipes) {
        const request = new Request(server.url, { signal });
        const response = await fetch(request);
        const flush = () => [signal, response];
        if (pipes) response.body.pipeThrough(new TransformStream({ flush }), { signal: request.signal });
        else request.signal.onabort = flush;
      }
      for (let i = 0; i < 20; i++) await abandon(await onThread(() => new AbortController().signal), i % 2);
      await until(() => (Bun.gc(true), closed >= 15));
      isDone = true;
    });
    await Promise.race([thread, until(() => isDone)]);
    // A download that is still open would keep the Thread running until the next collection.
    source.stop(true);
    await thread;
  },

  async "a loop that retries an upload to S3 ends, and that of a Request does not start"() {
    using _ = serve();
    const s3 = { endpoint: server.url, accessKeyId: "a", secretAccessKey: "b" };
    const put = (to, options) =>
      fetch(to, { method: "PUT", body: ReadableStream.from(["a"]), s3, ...options }).catch(it => it);
    await onThread(async controller => {
      const [signal, request] = [
        AbortSignal.any([controller.signal]),
        new Request("s3://bucket/key", { signal: controller.signal }),
      ];
      abortElsewhere(controller);
      same([await put(request), server.requests], ["reason", 0]);
      for (let tries = 0; !signal.aborted; await put("s3://bucket/key", { signal })) assert(tries++ < 100);
    }, new AbortController());
  },

  async "a check is remembered however many follow it"() {
    const [controller, state] = [new AbortController(), {}];
    const others = Array.from({ length: 600 }, () => new AbortController().signal);
    await onThread(() => {
      controller.signal.throwIfAborted();
      assert(others.every(it => !it.aborted && !requestWith(it).signal.aborted));
      abortElsewhere(controller);
      controller.signal.onabort = () => (state.heard = true);
    });
    await until(() => state.heard);
  },

  async "a signal and its dependents are seen aborted together, each with one reason"() {
    for (let round = 0; round < Number(process.env.STEPS); round++) {
      const [controllers, state] = [[new AbortController(), new AbortController()], { ready: 0 }];
      const roots = controllers.map(it => it.signal);
      const dependents = await onThread(() => Array.from({ length: 200 }, () => AbortSignal.any(roots)));
      dependents.push(await onThread(() => AbortSignal.any([dependents[0]])));
      const look = first => {
        for (Atomics.add(state, "ready", 1); Atomics.load(state, "ready") < 4;) Bun.sleepSync(0);
        first();
        assert(dependents.findLast(it => !it.aborted) === undefined && roots.some(it => it.aborted));
        same(new Set(dependents.map(it => it.reason)).size, 1);
        return dependents.map(it => it.reason);
      };
      const poll = signal => () => {
        while (!signal.aborted) Bun.sleepSync(0);
      };
      const firsts = [...controllers.map((it, i) => () => it.abort(i)), poll(roots[0]), poll(dependents[0])];
      for (const reasons of await Promise.all(firsts.map(it => onThread(look, it)))) {
        same(
          reasons,
          dependents.map(it => it.reason),
        );
      }
    }
  },

  async "Threads that follow a signal briefly do not pile up beside those that still follow it"() {
    const { signal } = new AbortController();
    const follow = () => void (signal.onabort = ignore);
    const followWithOthers = others => {
      follow();
      if (others) new Thread(followWithOthers, others - 1).join();
      signal.onabort = null;
    };
    for (let i = 0; i < 100; i++) await onThread(follow);
    for (let i = 0; i < 250; i++) await onThread(followWithOthers, 7);
    const count = countSignals();
    assert(count < 260, String(count));
  },

  async "an abort does not wait for later Threads that have used the signal"() {
    using _ = serve(() => new Promise(ignore));
    for (const copy of [it => it, it => it.clone(), it => new Request(it)]) {
      const [controller, state, before] = [new AbortController(), {}, server.requests];
      const { signal } = controller;
      const callHeir = await leaveToHeir(() => {
        const request = new Request(server.url, { signal });
        return () => fetch(copy(request)).catch(reason => (state.reasons = [reason, request.signal.reason]));
      });
      for (let i = 0; i < 20; i++) await onThread(followBriefly, signal);
      await using first = await onBlockedThread(() => followBriefly(signal));
      callHeir();
      await using second = await onBlockedThread(() => followBriefly(signal));
      await until(() => server.requests > before);
      Bun.gc(true);
      controller.abort("reason");
      await until(() => state.reasons);
      same(state.reasons, ["reason", "reason"]);
    }
  },

  async "an ended Thread's upload is cancelled while it connects"() {
    const [controller, state] = [new AbortController(), {}];
    using listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: () => controller.abort("reason") } });
    const url = `https://127.0.0.1:${listener.port}/`;
    const callHeir = await leaveToHeir(() => {
      const body = new ReadableStream({ cancel: reason => void (state.reason = reason) });
      const request = new Request(url, { signal: controller.signal, method: "POST", body });
      return () => fetch(request).catch(ignore);
    });
    await onThread(() => void (controller.signal.onabort = ignore));
    callHeir();
    await until(() => state.reason === "reason");
  },

  async "a listener that is added after the event loop has ended stays its Thread's"() {
    for (const derive of [it => it, derivations["a Request"]]) {
      const [controller, heard] = [new AbortController(), {}];
      const useElsewhere = () => {
        for (let i = 0; i < 20; i++) new Thread(followBriefly, controller.signal).join();
        new Thread(() => void (controller.signal.onabort = () => (heard.other = true))).join();
      };
      await onThread(() => {
        const [signal, stream] = [derive(controller.signal), new ReadableStream()];
        followBriefly(signal);
        afterEventLoop(() => {
          const options = Object.defineProperty({}, "once", { get: useElsewhere });
          signal.addEventListener("abort", () => (heard.listener = stream.getReader()), options);
          signal.onabort = () => (heard.handler = true);
          const count = () => getEventListeners(signal, "abort").length;
          same([new Thread(count).join(), count()], [0, 2]);
        });
      });
      Bun.gc(true);
      controller.abort();
      await until(() => heard.other && heard.listener && heard.handler);
    }
  },

  async "an heir can remove its listener after its event loop has ended"() {
    for (const use of [ignore, ...Object.values(derivations)]) {
      const [controller, state] = [new AbortController(), { heard: [] }];
      const { signal } = controller;
      const callHeir = await leaveToHeir(() => () => {
        const removed = () => state.heard.push("removed");
        signal.addEventListener("abort", removed);
        afterEventLoop(() => {
          use(signal);
          signal.removeEventListener("abort", removed);
          signal.addEventListener("abort", () => state.heard.push("added"));
          state.isDone = true;
        });
      });
      callHeir();
      await until(() => state.isDone);
      controller.abort();
      await until(() => state.heard.includes("added"));
      same(state.heard, ["added"]);
    }
  },

  async "an heir can use a signal again after its event loop has ended"() {
    const uses = {
      request: (signal, done) => (requestWith(signal), done()),
      listener: (signal, done) => (signal.onabort = done),
    };
    for (const name in uses) {
      const [controller, state] = [new AbortController(), {}];
      const run = await leaveToHeir(() => () => {
        followBriefly(controller.signal);
        afterEventLoop(() => (uses[name](controller.signal, () => (state.isDone = true)), (state.isUsed = true)));
      });
      run();
      await until(() => state.isUsed);
      controller.abort();
      await until(() => state.isDone, name);
    }
  },

  "an ended Thread's upload is cut off though its Request is cloned meanwhile": () => uploadOfHeir(false),
  "an ended Thread's upload is cut off though its source polls the signal of a clone": () => uploadOfHeir(true),

  async "an ended Thread's upload of a clone is cut off by a Thread that has used the signal"() {
    const [controller, state] = [new AbortController(), {}];
    const { signal } = controller;
    using _ = serveUpload(state);
    const run = await leaveToHeir(() => {
      const request = new Request(server.url, { signal, method: "POST" });
      async function* rows() {
        yield "half";
        await until(() => state.hasBegun);
        state.isWaiting = true;
        while (!signal.aborted) Bun.sleepSync(1);
      }
      return () => void fetch(request.clone(), { body: rows() }).catch(ignore);
    });
    await onThread(async () => {
      signal.onabort = null;
      run();
      await until(() => state.isWaiting);
      controller.abort();
    });
    await until(() => state.outcome);
    same(state.outcome, "cut");
  },

  async "the signal of an ended Thread's Request hears no other abort once that of its clone is collected"() {
    const [{ signal }, state] = [new AbortController(), { events: 0 }];
    const run = await leaveToHeir(() => {
      const request = requestWith(signal);
      state.first = request.signal;
      return () => void (state.second = request.clone().signal);
    });
    await onThread(() => void (signal.onabort = null));
    run();
    await until(() => state.second);
    await onThread(() => void (state.second.onabort = null));
    state.second = null;
    for (let i = 0; i < 3; i++) await onThread(() => Bun.gc(true));
    const others = await onThread(() =>
      Array.from({ length: 200 }, () => new AbortController()).filter(it => it.signal),
    );
    const last = await leaveToHeir(() => ((state.first.onabort = () => state.events++), () => (state.isDone = true)));
    others.forEach(it => it.abort());
    last();
    await until(() => state.isDone);
    same(state.events, 0);
  },

  async "an heir can fetch a clone of its Request after its event loop has ended"() {
    using _ = serve(() => new Response("ok"));
    const [{ signal }, state] = [new AbortController(), {}];
    const run = await leaveToHeir(() => {
      const template = new Request(server.url, { signal });
      const send = () => fetch(template.clone()).then(it => it.text());
      return () => send().then(() => afterEventLoop(async () => (state.text = await send())));
    });
    await onThread(followBriefly, signal);
    run();
    await until(() => state.text === "ok");
  },

  async "an ended Thread's download is aborted after another Thread has used the signal"() {
    using _ = serve(() => new Response(new ReadableStream({ start: it => it.enqueue("half") })));
    const [controller, state] = [new AbortController(), {}];
    const run = await leaveToHeir(() => {
      const request = new Request(server.url, { signal: controller.signal });
      return async () => {
        const reader = (await fetch(request)).body.getReader();
        state.hasBegun = await reader.read();
        state.reason = await reader.read().catch(it => it);
      };
    });
    await using other = await onBlockedThread(() => void (controller.signal.onabort = ignore));
    run();
    await until(() => state.hasBegun);
    controller.abort("reason");
    await until(() => state.reason === "reason");
  },

  async "to use a signal after the event loop has ended does not hold up the Thread's tasks"() {
    const [controller, state] = [new AbortController(), { heard: 0 }];
    await onThread(signal => {
      signal.addEventListener("abort", ignore);
      const response = new Response(new ReadableStream({ start: it => (it.enqueue(Buffer.from("a")), it.close()) }));
      afterEventLoop(async () => {
        signal.onabort = () => (Atomics.store(state, "heard", 1), Atomics.notify(state, "heard"));
        signal.removeEventListener("abort", ignore);
        state.text = await onThread(() => response.text());
        abortElsewhere(controller);
        assert.notEqual(await Atomics.waitAsync(state, "heard", 0, Number(process.env.PATIENCE_MS)).value, "timed-out");
        state.isDone = true;
      });
    }, controller.signal);
    await until(() => state.isDone);
    same(state, { heard: 1, text: "a", isDone: true });
  },
};

for (const [name, derive] of Object.entries(derivations)) {
  cases[`the signal of ${name} starts nothing after an abort`] = async () => {
    using _ = serve();
    fs.writeFileSync("written", "");
    const check = async (consumer, controller, signal) => {
      signal.throwIfAborted();
      abortElsewhere(controller);
      const error = await Promise.try(consumers[consumer], signal).then(ignore, it => it);
      assert(error === "reason" || error?.name === "AbortError" || error?.code === "EINTR", `${consumer}: ${error}`);
    };
    for (const consumer in consumers) {
      if (thatWait.includes(consumer))
        await onThread(it => check(consumer, it, derive(it.signal)), new AbortController());
      const controller = new AbortController();
      await using maker = await onBlockedThread(() => derive(controller.signal));
      await onThread(check, consumer, controller, maker.value);
    }
    same([server.requests, fs.readFileSync("written", "utf8")], [0, ""]);
  };

  cases[`the signal of ${name} ends a loop that retries`] = async () => {
    using _ = serve();
    const conditions = {
      aborted: signal => () => signal.aborted,
      listener: (signal, heard = false) => ((signal.onabort = () => (heard = true)), () => heard),
      "earlier any()":
        (signal, any = AbortSignal.any([signal])) =>
        () =>
          any.aborted,
      "new any()": signal => () => AbortSignal.any([signal]).aborted,
    };
    for (const consumer of [...thatWait, "readFile", "writeFile"]) {
      // These go by the signal that the Request was given.
      if (!name.startsWith("any()") && ["fetch", "fetch of a Request", "pipeTo"].includes(consumer)) continue;
      for (const condition in conditions) {
        const controller = new AbortController();
        const retry = async passed => {
          const signal = derive(passed);
          const shouldStop = conditions[condition](signal);
          signal.throwIfAborted();
          abortElsewhere(controller);
          for (let tries = 0; !shouldStop(); tries++) {
            assert(tries < 100, `${consumer}, ${condition}`);
            await Promise.try(consumers[consumer], signal).catch(ignore);
          }
        };
        await onThread(retry, await onThread(derive, controller.signal));
      }
    }
  };

  cases[`the signal of ${name} is aborted together with its listeners on its own thread`] = async () => {
    await onThread(async controller => {
      const [early, heard] = [derive(controller.signal), []];
      abortElsewhere(controller);
      const all = [early, derive(early)];
      assert(derive(controller.signal).aborted);
      for (const signal of all) {
        same([signal.aborted, signal.reason, signal.throwIfAborted()], [false, undefined, undefined]);
        signal.addEventListener("abort", () => heard.push(signal.reason));
      }
      await until(() => all.some(it => it.aborted));
      same(heard, ["reason", "reason"]);
    }, new AbortController());
  };

  cases[`the signal of ${name} is aborted on its own thread once another has stopped because of it`] = async () => {
    await onThread(controller => {
      const signal = derive(controller.signal);
      same([new Thread(() => (controller.abort("reason"), signal.aborted)).join(), signal.reason], [true, "reason"]);
    }, new AbortController());
  };

  cases[`the signal of ${name} fires if the abort came just after a check`] = async () => {
    const use = signal => new EventTarget().addEventListener("event", ignore, { signal });
    for (const between of [ignore, use, signal => new Thread(use, signal).join()]) {
      for (const checked of ["signal", "ofRequest"]) {
        const [controller, state] = [new AbortController(), { events: 0 }];
        await onThread(signal => {
          const ofRequest = requestWith(signal).signal;
          ({ signal, ofRequest })[checked].throwIfAborted();
          abortElsewhere(controller);
          between(ofRequest);
          derive(ofRequest).addEventListener("abort", () => state.events++);
        }, controller.signal);
        same([String(between), checked, state.events], [String(between), checked, 1]);
      }
    }
  };

  cases[`the signal of ${name} can be passed on`] = async () => {
    for (const hops of [1, 8, 12]) {
      const [controller, heard] = [new AbortController(), []];
      const all = await passOn(controller.signal, derive, hops);
      await using maker = await onBlockedThread(() => derive(all.at(-1)));
      Bun.gc(true);
      await onThread(signal => {
        const removed = () => heard.push("removed");
        signal.addEventListener("abort", removed);
        derive(signal).onabort = () => heard.push([signal, ...all].every(it => it.aborted));
        signal.removeEventListener("abort", removed);
      }, maker.value);
      controller.abort();
      await until(() => heard.length);
      same(heard, [true]);
    }
  };

  // A dependent has all the timeouts before it, as without threads.
  if (name.includes("timeout")) continue;
  cases[`the signal of ${name} leaves nothing behind when it is passed on`] = async () => {
    const controller = new AbortController();
    let last = controller.signal;
    for (let i = 1; i <= 400; i++) {
      last = await onThread(derive, last);
      if (i % 20 === 0) Bun.gc(true);
    }
    const count = countSignals();
    assert(count < 150, String(count));
    controller.abort();
    assert(last.aborted);
  };
}

export const names = Object.keys(cases);

// Without a name it is the child that should not have been started.
if (import.meta.main && process.argv[2]) {
  await cases[process.argv[2]]();
  console.log("done");
}
