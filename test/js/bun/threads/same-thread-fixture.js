// The code after an `await`, and a callback of a promise, run on the thread that has registered them. Prints "ok".
import { deepStrictEqual as eq, rejects, throws } from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter, once } from "node:events";
import { connect, createServer } from "node:net";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { callbackify } from "node:util";

const id = () => Thread.current.id;
const deferred = () => Promise.withResolvers();
const onThread = (run, ...args) => new Thread(run, ...args).asyncJoin();
const times = (count, run) => Promise.all(Array.from({ length: count }, (_, i) => run(i)));
const nextTask = () => new Promise(resolve => setImmediate(resolve));
const compute = ms => {
  for (const end = performance.now() + ms; performance.now() < end;);
};
const deadlock = { message: /^Deadlock: / };

function createGate() {
  const word = { isOpen: 0 };
  return {
    open: () => void (Atomics.store(word, "isOpen", 1), Atomics.notify(word, "isOpen")),
    wait: () => void Atomics.wait(word, "isOpen", 0),
    asyncWait: () => Atomics.waitAsync(word, "isOpen", 0).value,
  };
}

// The other thread blocks right behind `settle`, so it runs no job until `promise` has settled.
async function whileSettlerBlocks(promise, settle) {
  const gate = createGate();
  const settler = onThread(() => (settle(), gate.wait()));
  try {
    return await promise;
  } finally {
    gate.open();
    await settler;
  }
}

// On the main thread, on a Thread without an event loop, with one, and with one that polls.
async function everywhere(run) {
  await run();
  await onThread(run);
  await onThread(() => nextTask().then(run));
  await onThread(async () => {
    using _server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    await run();
  });
}

class Subclass extends Promise {}
const forms = {
  "await": async (promise, look) => (await promise, look()),
  "await in a callee": async (promise, look) => (await forms.await(promise, look), look()),
  "await of a returned promise": async (promise, look) => (await (async () => promise)(), look()),
  "then": (promise, look) => promise.then(look),
  "then with both handlers": (promise, look) => promise.then(look, look),
  "a chain": (promise, look) =>
    promise
      .catch(() => look())
      .then(() => look())
      .then(() => look()),
  "finally"(promise, look) {
    let seen;
    return promise
      .finally(() => (seen = look()))
      .then(
        () => seen,
        () => seen,
      );
  },
  async "for await"(promise, look) {
    for await (const _ of [promise]) return look();
  },
  async "an async generator"(promise, look) {
    async function* generate() {
      await promise;
      yield look();
    }
    for await (const seen of generate()) return seen;
  },
  async "yield"(promise, look) {
    async function* generate() {
      yield promise;
    }
    for await (const _ of generate()) return look();
  },
  async "await using"(promise, look) {
    {
      await using _ = { [Symbol.asyncDispose]: () => promise };
    }
    return look();
  },
  "Array.fromAsync": async (promise, look) => (await Array.fromAsync([promise], look))[0],
  "a subclass": (promise, look) => Subclass.resolve(promise).then(look),
  "all": (promise, look) => Promise.all([1, promise]).then(look),
  "allSettled": (promise, look) => Promise.allSettled([promise]).then(look),
  "any": (promise, look) => Promise.any([promise]).then(look),
  "race": (promise, look) => Promise.race([promise]).then(look),
};

async function checkForms(look, settle) {
  for (const [name, form] of Object.entries(forms)) {
    const [expected, source] = [look(), deferred()];
    const seen = form(source.promise, look).catch(look);
    for (let i = 0; i < 5; i++) await null;
    eq([name, await whileSettlerBlocks(seen, () => settle(source)), look()], [name, expected, expected]);
  }
}

function createPool(work) {
  const [lock, wake, jobs] = [new Lock(), new Condition(), []];
  let isClosed = false;
  const take = () =>
    lock.hold(() => {
      while (!jobs.length && !isClosed) wake.wait(lock);
      return jobs.shift();
    });
  const done = times(4, () => onThread(work, take));
  return {
    run: fn => new Promise(resolve => lock.hold(() => (jobs.push({ fn, resolve }), wake.notify()))),
    [Symbol.asyncDispose]: () => (lock.hold(() => ((isClosed = true), wake.notifyAll())), done),
  };
}

// Each makes it have an event loop of another kind, with nothing left in it.
const pasts = [() => {}, nextTask, () => Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }).unref()];

const cases = {
  "fulfilled": () => everywhere(() => checkForms(id, source => source.resolve({}))),
  "rejected": () => everywhere(() => checkForms(id, source => source.reject(new Error()))),
  "resolved with a promise": () =>
    everywhere(async () => {
      for (const form of Object.values(forms)) {
        const [own, source] = [id(), deferred()];
        const seen = form(source.promise, id);
        new Thread(() => source.resolve(Promise.resolve(1)));
        eq(await seen, own);
      }
    }),

  "AsyncLocalStorage"() {
    const storage = new AsyncLocalStorage();
    const look = () => [id(), storage.getStore()];
    return everywhere(() => storage.run("own", checkForms, look, source => storage.run("other", source.resolve)));
  },

  "a thenable": () =>
    everywhere(async () => {
      const [own, asked] = [id(), deferred()];
      const seen = forms.await({ then: resolve => asked.resolve(resolve) }, id);
      eq(await whileSettlerBlocks(seen, await asked.promise), own);
    }),

  "a value with a getter for then": () =>
    everywhere(async () => {
      const [own, source, readers] = [id(), deferred(), []];
      const value = Object.defineProperty({}, "then", { get: () => void readers.push(id() === own) });
      await whileSettlerBlocks(Promise.race([source.promise]).then(id), () => source.resolve(value));
      eq(readers, [false, true]);
    }),

  "the promise of another thread's async function": () =>
    everywhere(async () => {
      const [own, started, gate] = [id(), deferred(), createGate()];
      const callee = async () => void (await gate.asyncWait());
      const thread = onThread(() => started.resolve([callee()]));
      const seen = forms.await((await started.promise)[0], id);
      gate.open();
      eq(await seen, own);
      await thread;
    }),

  "the promise of another thread's then()": () =>
    everywhere(async () => {
      const [own, started, gate] = [id(), deferred(), createGate()];
      const thread = onThread(() => started.resolve([gate.asyncWait().then(() => 1)]));
      const seen = forms.await((await started.promise)[0], id);
      gate.open();
      eq(await seen, own);
      await thread;
    }),

  "events.once": () =>
    everywhere(async () => {
      const [own, emitter] = [id(), new EventEmitter()];
      eq(await whileSettlerBlocks(once(emitter, "event").then(id), () => emitter.emit("event")), own);
    }),

  async "callbacks keep their order"() {
    const [source, order] = [deferred(), []];
    const note = number => () => order.push(number);
    const last = Promise.all([source.promise]).then(note(3));
    source.promise.then(note(1));
    source.promise.then(note(2));
    await whileSettlerBlocks(last, source.resolve);
    eq(order, [1, 2, 3]);
  },

  "they do with another thread's between them": () =>
    everywhere(async () => {
      for (let round = 0; round < 50; round++) {
        const [source, order] = [deferred(), []];
        const first = Promise.all([source.promise]).then(() => order.push("second step"));
        new Thread(() => void Array.from({ length: 1000 }, () => source.promise.then(id))).join();
        const last = source.promise.then(() => order.push("first step"));
        await Promise.all([first, last, onThread(source.resolve)]);
        eq(order, ["first step", "second step"]);
      }
    }),

  async "many threads race to await and to settle"() {
    const rounds = Array.from({ length: 300 }, deferred);
    async function play(player) {
      const own = id();
      await pasts[player % 3]();
      for (const [i, { promise, resolve }] of rounds.entries()) {
        const seen = [promise.then(id), forms.race(promise, id), forms.await(promise, id)];
        if (i % 7 === player) resolve([i]);
        if (i % 100 === player) Bun.gc(i > 200);
        eq([await promise, await Promise.all(seen)], [[i], [own, own, own]]);
      }
    }
    await times(7, player => (player ? onThread(play, player) : play(0)));
  },

  async "a long chain without callbacks"() {
    const source = deferred();
    let last = source.promise;
    for (let i = 0; i < 20_000; i++) last = Promise.race([last]);
    eq(await whileSettlerBlocks(last, () => source.resolve(1)), 1);
  },

  async "a pool of async workers"() {
    await using pool = createPool(async take => {
      for (let job; (job = take());) job.resolve(await job.fn());
    });
    eq(await times(1000, i => pool.run(() => i)), [...Array(1000).keys()]);
    for (const word of "abc") eq(await pool.run(() => nextTask().then(() => word)), word);
  },

  "the error of an async job can be caught": () =>
    everywhere(async () => {
      for (const job of [async () => JSON.parse("{"), () => nextTask().then(() => JSON.parse("{"))]) {
        for (let round = 0; round < 10; round++) {
          await rejects(onThread(job), SyntaxError);
          await rejects(new Promise(resolve => new Thread(() => resolve(job()))), SyntaxError);
          await rejects(new Thread(job).join(), SyntaxError);
        }
      }
    }),

  async "a pool behind a server"() {
    await using pool = createPool(take => {
      for (let job; (job = take());) job.resolve(job.fn());
    });
    const routes = {
      "/0": async () => new Response(await pool.run(() => "ok")),
      "/1": () => pool.run(() => new Response("ok")),
    };
    await using server = Bun.serve({ port: 0, routes });
    await times(30, async i => eq(await (await fetch(server.url.href + (i % 2))).text(), "ok"));
  },

  async "each thread stops its own server"() {
    const listen = () => Bun.serve({ port: 0, fetch: () => new Response("ok") });
    const [primary, shutdown, ready] = [listen(), deferred(), [deferred(), deferred()]];
    const done = times(2, i =>
      onThread(async () => {
        const server = listen();
        ready[i].resolve();
        await shutdown.promise;
        await server.stop(true);
      }),
    );
    await times(2, i => Promise.race([ready[i].promise, done]));
    shutdown.resolve();
    await primary.stop(true);
    await done;
  },

  async "a Thread that is awaiting stays"() {
    for (const past of pasts) {
      const [ready, source, local] = [deferred(), deferred(), new ThreadLocal()];
      const thread = new Thread(async () => {
        local.value = "own";
        await past();
        ready.resolve();
        await source.promise;
        return local.value;
      });
      await ready.promise;
      await onThread(nextTask);
      source.resolve();
      eq(Bun.peek(thread.join()), "own");
    }
  },

  async "and so do its idle sockets"() {
    await using server = createServer(socket => socket.pipe(socket));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const [ready, source, { port }] = [deferred(), deferred(), server.address()];
    const answer = onThread(async () => {
      const socket = connect(port, "127.0.0.1");
      await once(socket, "connect");
      socket.unref();
      ready.resolve();
      const text = await source.promise;
      return String(await once(socket.ref().end(text), "data"));
    });
    await ready.promise;
    await onThread(nextTask);
    source.resolve("echo");
    eq(await answer, "echo");
  },

  async "a Thread ends when another settles its result"() {
    for (const past of pasts) {
      const [ready, source] = [deferred(), deferred()];
      const result = onThread(async () => (await past(), ready.resolve(), source.promise));
      await ready.promise;
      await onThread(nextTask);
      eq(await whileSettlerBlocks(result, () => source.resolve(1)), 1);
    }
  },

  async "a callback of a Thread that has ended runs on the settler"() {
    const source = deferred();
    const [seen] = new Thread(() => [source.promise.then(id)]).join();
    eq(await onThread(() => (source.resolve(), id())), await seen);
  },

  async "every form of a Thread that has ended goes on on the settler, with its store"() {
    const storage = new AsyncLocalStorage();
    const look = () => [id(), storage.getStore()];
    for (const how of ["resolve", "reject"]) {
      for (const [name, form] of Object.entries(forms)) {
        const source = deferred();
        const [seen] = await onThread(() => storage.run(name, () => [form(source.promise, look).catch(look)]));
        const settler = await onThread(() => (source[how](), id()));
        eq(await seen, [settler, name]);
      }
    }
  },

  async "the streams of a Thread that has ended call back on its heir"() {
    function later(value) {
      const [caller, { promise, resolve }] = [Thread.current, deferred()];
      new Thread(() => (caller.join(), resolve(value)));
      return promise;
    }
    async function* letters() {
      for (const letter of "abc") yield await later(letter);
    }
    const sink = note => new Writable({ write: (chunk, _, done) => (note(chunk), done()) });
    const consumers = [
      note => ReadableStream.from([..."abc"]).pipeTo(new WritableStream({ write: chunk => later(note(chunk)) })),
      note => ReadableStream.from(letters()).pipeTo(new WritableStream({ write: note })),
      note => once(Readable.from(letters()).on("data", note), "end"),
      note =>
        once(
          Readable.from([..."abc"])
            .map(later)
            .on("data", note),
          "end",
        ),
      note => pipeline(letters(), sink(note)),
      note => pipeline(letters(), new WritableStream({ write: note })),
    ];
    for (const consume of consumers) {
      let seen = "";
      const [done] = await onThread(() => {
        // Any other thread gets a ConcurrentAccessError.
        const own = new WritableStream();
        return [consume(chunk => (own.getWriter().releaseLock(), void (seen += chunk)))];
      });
      await done;
      eq(seen, "abc");
    }
  },

  async "a Thread does not stay for a promise that starts with then()"() {
    class Lazy extends Promise {
      then = onFulfilled => onFulfilled(1);
    }
    eq(await onThread(() => new Lazy(() => {})), 1);
  },

  async "no callback is lost while its Thread ends"() {
    for (let i = 0; i < 600; i++) {
      const [source, state] = [deferred(), { seen: null }];
      const thread = onThread(() => {
        if (i % 2) clearTimeout(setTimeout(id, 1));
        Atomics.store(
          state,
          "seen",
          source.promise.then(() => i),
        );
      });
      while (!Atomics.load(state, "seen"));
      for (let spins = (i % 50) * 4; spins--;) Atomics.load(state, "seen");
      source.resolve();
      eq(await state.seen, i);
      await thread;
    }
  },

  "Threads that only await do not keep the process"() {
    for (const past of pasts) new Thread(async () => (await past(), await deferred().promise));
  },

  // In "beforeExit" nothing has been keeping it.
  async "but one that is woken or started does"() {
    const finished = [];
    const finish = name => (Bun.sleepSync(20), finished.push(name));
    const steps = pasts.map((past, i) => {
      const source = deferred();
      new Thread(async () => (await past(), await source.promise, finish(i)));
      return source.resolve;
    });
    steps.unshift(() => new Thread(finish, "new"));
    process.on("beforeExit", () => {
      eq(finished.length + steps.length, pasts.length + 1);
      // A Thread that is done before the listener returns brings no further "beforeExit".
      if (steps.length) (steps.shift()(), setImmediate(id));
    });
    process.on("exit", () => eq(finished, ["new", 0, 1, 2]));
  },

  "a reaction without a callback takes its turn like any other": () =>
    everywhere(async () => {
      const shapes = [
        ...["all", "allSettled", "any", "race"].map(name => promise => Promise[name]([promise])),
        promise => new Promise(resolve => resolve(promise)),
        promise => promise.catch(id),
      ];
      for (const shape of shapes) {
        const source = deferred();
        let cache;
        source.promise.then(value => void (cache = value));
        const shaped = shape(source.promise);
        await null;
        new Thread(source.resolve, 1).join();
        const seen = onThread(async () => (await shaped, cache));
        eq(Bun.peek.status(shaped), "pending");
        await shaped;
        eq([cache, await seen], [1, 1]);
      }
    }),

  async "the callbacks of the promise that a Thread has returned run on that Thread"() {
    for (let round = 0; round < 40; round++) {
      const [source, state] = [deferred(), { added: 0, stayed: 0 }];
      const results = times(32, i =>
        onThread(() => {
          const own = id();
          if (round & 1) clearTimeout(setTimeout(id, 1));
          (i & 1 ? source.promise : Promise.all([source.promise])).then(() =>
            Atomics.add(state, "stayed", +(id() === own)),
          );
          // The last ones return while it is being settled.
          if (Atomics.add(state, "added", 1) === 23) new Thread(source.resolve);
          else for (let spins = 20000; spins-- && state.added > 16 && Bun.peek.status(source.promise) === "pending";);
          return source.promise;
        }),
      );
      await results;
      eq(state.stayed, 32);
    }
  },

  async "join() of a Thread that needs a callback of the joiner"() {
    for (const past of pasts.slice(0, 2)) {
      const source = deferred();
      const cached = source.promise.then(value => value + 1);
      const thread = new Thread(async () => (await past(), source.resolve(1), await cached));
      throws(() => thread.join(), deadlock);
      eq(await thread.asyncJoin(), 2);
    }
  },

  async "join() of a Thread that needs the joiner's event loop"() {
    const later = nextTask();
    const thread = new Thread(async () => (await later, 1));
    throws(() => thread.join(), deadlock);
    eq(await thread.asyncJoin(), 1);
  },

  async "hold() of a Lock whose holder needs a callback"() {
    const [lock, source, gate] = [new Lock(), deferred(), createGate()];
    const cached = source.promise.then(id);
    const thread = onThread(() => lock.asyncHold(async () => (gate.open(), source.resolve(), await cached)));
    gate.wait();
    throws(() => lock.hold(id), deadlock);
    eq(await thread, lock.hold(id));
  },

  async "no deadlock while something can still settle it"() {
    const waits = [
      resolve => new Thread(() => (Bun.sleepSync(30), resolve())),
      resolve => new Thread(() => setTimeout(resolve, 30)),
      resolve => setTimeout(resolve, 30).unref(),
    ];
    for (const wait of waits) eq(Bun.peek(new Thread(async () => (await new Promise(wait), 1)).join()), 1);
  },

  "a consumer is done when its join() returns": () =>
    everywhere(async () => {
      const lock = new Lock();
      for (const joinBoth of [
        (consumer, producer) => (consumer.join(), producer.join()),
        (consumer, producer) => (new Thread(() => void consumer.join()).join(), producer.join()),
        (consumer, producer) => (consumer.join(), producer.asyncJoin()),
        (consumer, producer) => (consumer.join().catch(id), producer.join()),
        consumer => (consumer.join(), lock.hold(() => new Thread(id).join())),
        consumer => void consumer.join(),
      ]) {
        const source = deferred();
        let result;
        const consumer = new Thread(async () => {
          const value = await source.promise;
          Bun.sleepSync(2);
          lock.hold(() => (result = value));
        });
        await joinBoth(consumer, new Thread(() => (Bun.sleepSync(8), source.resolve(1))));
        eq(result, 1, String(joinBoth));
      }
    }),

  async "asyncJoin() works where join() cannot"() {
    async function check() {
      const [config, source] = [Bun.file(process.execPath).slice(0, 1).bytes(), deferred()];
      eq(await onThread(async () => (await config).length), 1);
      const joined = onThread(async () => await source.promise);
      source.resolve(2);
      eq(await joined, 2);
    }
    await everywhere(check);
    const isOver = deferred();
    new Thread(async () => {
      using _timer = setInterval(id, 100);
      await isOver.promise;
    });
    await everywhere(check);
    isOver.resolve();
  },

  "nothing is left to do once all Threads have been joined, in any order": () =>
    everywhere(() => {
      for (let round = 0; round < 24; round++) {
        const links = Array.from({ length: 7 }, deferred);
        let count = 0;
        async function passOn(first) {
          for (const i of [first, first + 3]) {
            await links[i].promise;
            await pasts[round % 3]();
            Bun.sleepSync(0.2);
            links[i + 1].resolve(count++);
          }
        }
        const threads = [2, 0, 1].map(first => new Thread(passOn, first));
        const producer = new Thread(() => (Bun.sleepSync(2), links[0].resolve()));
        for (const thread of threads.toSpliced(round % 4, 0, producer)) thread.join();
        eq(count, 6);
      }
    }),

  // In these two nothing of the main thread keeps the process, which exits if it finds that nothing can settle its top-level await.
  async "a result on its way keeps the process"() {
    const preludes = [
      () => {},
      nextTask,
      () => Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }).stop(),
    ];
    for (let round = 0; round < 18; round++) {
      eq(await new Promise(resolve => new Thread(resolve, round)), round);
      const links = Array.from({ length: 4 }, deferred);
      for (const i of [0, 1, 2]) {
        new Thread(async () => {
          await preludes[round % 3]();
          const value = await links[i].promise;
          Bun.sleepSync(round & 1);
          links[i + 1].resolve(value);
        });
      }
      // Before, while and after the Threads are found to be only awaiting.
      await new Promise(resolve => setTimeout(resolve, round * 5).unref());
      links[0].resolve(round);
      eq(await links[3].promise, round);
    }
  },

  async "so does what is unref'd on a Thread that awaits it"() {
    for (const wait of [
      () => once(AbortSignal.timeout(100), "abort"),
      () => new Promise(resolve => setTimeout(resolve, 100).unref()),
      async () => {
        for (let i = 0; i < 20; i++)
          await new Promise(resolve => setTimeout(() => resolve(Bun.sleepSync(3)), 1).unref());
      },
    ]) {
      await new Promise(resolve => new Thread(() => wait().then(wait).then(resolve)));
      new Thread(wait).join();
    }
  },

  async "a deadlock with a Thread whose I/O is over"() {
    const { promise, resolve } = deferred();
    const thread = new Thread(async () => {
      Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }).stop();
      await Bun.sleep(1);
      await promise;
    });
    throws(() => thread.join(), { message: /^Deadlock: .* Use asyncJoin\(\) instead of join\(\)$/ });
    resolve();
    thread.join();
  },

  "no deadlock while a result is on its way to such a Thread"() {
    const end = performance.now() + 500;
    let turns = 0;
    const link = () => ({ ...deferred(), isLast: ++turns > 500 && performance.now() > end });
    async function takeTurns(turn, isFirst) {
      Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }).stop();
      for (let isOwn = isFirst; !turn.isLast; isOwn = !isOwn) {
        if (isOwn) turn.resolve(link());
        turn = await turn.promise;
      }
    }
    const first = link();
    for (const thread of [true, false].map(isFirst => new Thread(takeTurns, first, isFirst))) thread.join();
  },

  async "Threads that have used a socket take turns"() {
    let turns = 0;
    const link = () => ({ ...deferred(), isLast: ++turns === 1000 });
    async function takeTurns(turn, isFirst) {
      for (let isOwn = isFirst; !turn.isLast; isOwn = !isOwn) {
        if (turns % 50 < 3) (await Bun.udpSocket({})).close();
        if (isOwn) turn.resolve(link());
        turn = await turn.promise;
      }
    }
    const first = link();
    for (const thread of [true, false].map(isFirst => new Thread(takeTurns, first, isFirst))) thread.join();
    eq(turns, 1000);
  },

  "a later await does not overtake one whose result is on its way": () =>
    everywhere(async () => {
      for (const [name, form] of Object.entries(forms)) {
        for (let round = 0; round < 10; round++) {
          const [ready, order] = [deferred(), []];
          const first = form(ready.promise, () => order.push(1));
          await nextTask();
          const settler = new Thread(ready.resolve);
          if (round & 1) settler.join();
          while (Bun.peek.status(ready.promise) === "pending");
          await Promise.all([first, form(ready.promise, () => order.push(2))]);
          eq(order[0], 1, name);
        }
      }
    }),

  async "the first result wins a race, whatever it is"() {
    for (const value of [new Error(), new Proxy({}, {}), new (class {})()]) {
      const [first, second] = [deferred(), deferred()];
      const results = ["race", "any"].map(name => Promise[name]([first.promise, second.promise]));
      new Thread(() => (first.resolve(value), second.resolve("late"))).join();
      for (const result of results) eq((await result) === value, true);
    }
  },

  "results that keep coming do not hold up other waits": () =>
    onThread(async () => {
      const gate = createGate();
      let isOpen = false;
      gate.asyncWait().then(() => (isOpen = true));
      gate.open();
      for (let turns = 0; !isOpen; turns++) {
        eq(turns < 10, true);
        const { promise, resolve } = deferred();
        const delivered = promise.then(id);
        new Thread(resolve).join();
        await delivered;
      }
    }),

  async "a failure after a deadlock is reported"() {
    const { promise, reject } = deferred();
    const thread = new Thread(async () => await promise);
    throws(() => thread.join(), deadlock);
    reject(new Error("late"));
    eq((await once(process, "uncaughtException"))[0].message, "late");
  },

  async "so is one that was left to the joiner before the deadlock"() {
    const [reported, started, gate] = [once(process, "uncaughtException"), deferred(), createGate()];
    new Thread(() => deferred().promise);
    new Thread(() => {
      started.resolve(
        new Thread(() => {
          gate.asyncWait();
          throw new Error("early");
        }),
      );
      // It checks its child's failure as it ends, which should be during the join. Nothing tells that a join has begun.
      Bun.sleepSync(100);
    });
    const failed = await started.promise;
    throws(() => failed.join(), deadlock);
    gate.open();
    eq((await reported)[0].message, "early");
  },

  async "a writer that one Thread has left does not hide the child process of another"() {
    const writer = new Thread(() => {
      const writer = Bun.stdout.writer();
      return (writer.write("\n"), writer.flush(), [writer]);
    }).join();
    // It has to exit during the join, and a thread that could release it would rule out a deadlock.
    function spawn() {
      const child = Bun.spawn([process.env.PLAIN_BUN, "-e", "Bun.sleepSync(200)"], { stdout: "ignore" });
      return [child.exited, child.unref()];
    }
    const [exited] = new Thread(spawn).join();
    eq([await new Thread(async () => await exited).join(), writer.length], [0, 1]);
  },

  async "a child process that has exited does not hide a deadlock"() {
    const [exited, pid] = new Thread(() => {
      const child = Bun.spawn([process.env.PLAIN_BUN, "-e", "Bun.sleepSync(1e5)"], { stdout: "ignore" });
      return [child.exited, child.pid, child.unref()];
    }).join();
    process.kill(pid, "SIGKILL");
    await onThread(() => exited);
    throws(() => new Thread(() => deferred().promise).join(), deadlock);
  },

  async "what an ended Thread has left can still settle a promise"() {
    const leave = () => new Thread(() => AbortSignal.timeout(200)).join();
    const abortOf = signal => signal.aborted || once(signal, "abort");
    new Thread(abortOf, leave()).join();

    const [exited] = new Thread(() => {
      const child = Bun.spawn([process.env.PLAIN_BUN, "-e", "Bun.sleepSync(100)"]);
      return [child.exited, child.unref()];
    }).join();
    eq(await new Thread(async () => await exited).join(), 0);

    // But not for longer than that, even if it has been collected and the scheduler has fallen asleep.
    new Thread(() => void AbortSignal.timeout(800)).join();
    Bun.gc(true);
    throws(() => new Thread(() => deferred().promise).join(), deadlock);
  },

  "is handled: a promise that is awaited after one that another thread has cached": () =>
    everywhere(async () => {
      for (const run of [setImmediate, reject => new Thread(reject)]) {
        const [source, cache] = [deferred(), deferred()];
        const done = onThread(() => {
          const cached = source.promise.finally(() => compute(5));
          cache.resolve([cached]);
          return cached.catch(id);
        });
        const promises = [...(await cache.promise), source.promise.then(id)];
        run(() => source.reject(new RangeError()));
        for (const promise of promises) await rejects(promise, RangeError);
        await done;
      }
    }),

  "is handled: a batch that is settled in another order than it is awaited in": () =>
    everywhere(async () => {
      for (const [length, pause] of [
        [2, compute],
        [2, Bun.sleepSync],
        [1100, compute],
      ]) {
        const batch = Array.from({ length }, deferred);
        const results = batch.map(it => it.promise.then(id));
        new Thread(() => (batch.slice(1).forEach(it => it.reject(1)), pause(5), batch[0].reject(1)));
        for (const result of results) eq(await result.catch(Number), 1);
      }
    }),

  "is handled: the failure of a Thread that is handed to a supervisor": () =>
    everywhere(async () => {
      for (const fail of [() => JSON.parse("{"), async () => JSON.parse("{")]) {
        for (const start of [
          hand => hand(new Thread(fail)),
          hand => new Thread(() => (hand(Thread.current), fail())),
        ]) {
          const [handed, added] = [deferred(), createGate()];
          const done = onThread(async () => {
            queueMicrotask(added.open);
            const thread = await handed.promise;
            compute(5);
            await rejects(thread.asyncJoin(), SyntaxError);
          });
          added.wait();
          start(handed.resolve);
          await done;
        }
      }
    }),

  async "is handled: the same if its starter has ended"() {
    const [handed, added, failing] = [deferred(), createGate(), { isDue: 0 }];
    const done = onThread(async () => {
      queueMicrotask(added.open);
      const thread = await handed.promise;
      while (!Atomics.load(failing, "isDue")) Bun.sleepSync(1);
      compute(20);
      await rejects(thread.asyncJoin(), SyntaxError);
    });
    added.wait();
    const fail = starter => (starter.join(), Atomics.store(failing, "isDue", 1), JSON.parse("{"));
    new Thread(() => handed.resolve(new Thread(fail, Thread.current)));
    await done;
  },

  async "is reported without the deadline: beside a reaction that joins"() {
    const [source, added, reported] = [deferred(), createGate(), createGate()];
    process.on("unhandledRejection", reported.open);
    const done = onThread(() => [source.promise.then(() => new Thread(reported.wait).join()), added.open()][0]);
    added.wait();
    source.resolve();
    Promise.reject();
    await done;
  },

  "is handled: a promise that another thread awaits next": () =>
    everywhere(async () => {
      for (const settle of [
        (first, second) => (first(), second()),
        (first, second) => (first(), setTimeout(second, 1)),
        (first, second) => new Thread(() => (first(), second())),
      ]) {
        for (const past of pasts) {
          const [first, second, added] = [deferred(), deferred(), createGate()];
          const done = onThread(async () => {
            await past();
            queueMicrotask(added.open);
            await first.promise;
            while (Bun.peek.status(second.promise) === "pending") Bun.sleepSync(1);
            compute(5);
            await rejects(second.promise, RangeError);
          });
          added.wait();
          settle(first.resolve, () => second.reject(new RangeError()));
          await done;
        }
      }
    }),

  async "is handled: rejected promises that two threads hand each other"() {
    const [boxes, added] = [[deferred(), deferred()], { count: 0 }];
    await times(2, i =>
      onThread(() => {
        const caught = boxes[i].promise.then(([rejected]) => (compute(5), rejected.catch(id)));
        Atomics.add(added, "count", 1);
        while (Atomics.load(added, "count") < 2) Bun.sleepSync(1);
        boxes[1 - i].resolve([Promise.reject(i)]);
        return caught;
      }),
    );
  },

  "is reported without the deadline: after the reactions of its turn": () =>
    everywhere(async () => {
      const [source, state, reported] = [deferred(), { added: 0, ran: 0 }, once(process, "unhandledRejection")];
      const react = () => (compute(5), Atomics.add(state, "ran", 1));
      const done = times(4, () => onThread(() => [source.promise.then(react), Atomics.add(state, "added", 1)][0]));
      while (Atomics.load(state, "added") < 4) await nextTask();
      source.resolve();
      Promise.reject("lost");
      eq([(await reported)[0], state.ran], ["lost", 4]);
      await done;
    }),

  "is reported without the deadline: after a result of a worker that blocks": () =>
    everywhere(async () => {
      const [source, reported] = [deferred(), once(process, "unhandledRejection")];
      source.promise.then(id);
      eq((await whileSettlerBlocks(reported, () => source.reject("lost")))[0], "lost");
    }),

  async "is reported without the deadline: after a result of an event loop that goes to sleep"() {
    for (const later of [setImmediate, setTimeout, queueMicrotask]) {
      const [source, reported] = [deferred(), once(process, "unhandledRejection")];
      source.promise.then(id);
      await onThread(async () => {
        using _server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
        await Bun.sleep(1);
        later(() => source.reject("lost"));
        eq((await reported)[0], "lost");
      });
    }
  },

  async "is reported without the deadline: amid steady traffic, beside a Thread that computes"() {
    const state = { reports: 0, next: deferred() };
    process.on("unhandledRejection", () => Atomics.add(state, "reports", 1));
    new Thread(() => {
      while (!Atomics.load(state, "reports"));
    });
    new Thread(async () => {
      for (let answer; (answer = await state.next.promise); answer()) state.next = deferred();
    });
    for (let round = 0; !Atomics.load(state, "reports"); round++) {
      await new Promise(state.next.resolve);
      if (round === 10) Promise.reject();
    }
    state.next.resolve();
  },

  "no deadlock while a listener for a rejection has left a job"() {
    for (let round = 0; round < 10; round++) {
      new Thread(async () => {
        await Bun.sleep(1);
        Promise.reject();
        await once(process, "unhandledRejection");
      }).join();
    }
  },

  "is reported without the deadline: beside a reaction that is stuck": () =>
    everywhere(async () => {
      // Into a task. After an immediate or a timer, a busy event loop can sleep before the listener's jobs.
      await new Promise(resolve => setImmediate(() => new Thread(resolve)));
      for (const blocks of ["before", "in the reaction"]) {
        const [source, added, gate, reported] = [
          deferred(),
          createGate(),
          createGate(),
          once(process, "unhandledRejection"),
        ];
        const done = onThread(() => {
          const result = source.promise.then(() => blocks === "in the reaction" && gate.wait());
          added.open();
          if (blocks === "before") gate.wait();
          return result;
        });
        added.wait();
        source.resolve();
        Promise.reject(blocks);
        eq((await reported)[0], blocks);
        gate.open();
        await done;
      }
    }),

  "an unref'd interval of a Thread that only awaits does not keep the process"() {
    new Thread(async () => {
      setInterval(id, 20).unref();
      await deferred().promise;
    });
  },

  "asyncJoin() does not overtake what the Thread has settled": () =>
    onThread(async () => {
      const [order, first, last, gate] = [[], deferred(), deferred(), createGate()];
      const child = new Thread(() => (gate.wait(), last.resolve()));
      last.promise.then(() => order.push("settled"));
      const joined = child.asyncJoin().then(() => order.push("joined"));
      first.promise.then(() => (gate.open(), child.join()));
      // The check of its failure is a task that `first` gets ahead of.
      const failing = new Thread(() => {
        first.resolve();
        throw new Error("failed");
      });
      Bun.sleepSync(20);
      throws(() => failing.join(), { message: "failed" });
      await joined;
      eq(order, ["settled", "joined"]);
    }),

  "nor does asyncJoin() of a Thread that has finished": () =>
    everywhere(async () => {
      const [source, seen] = [deferred(), []];
      source.promise
        .then(Number)
        .then(Math.abs)
        .then(value => seen.push(value));
      const child = new Thread(source.resolve, "-1");
      child.join();
      await child.asyncJoin();
      eq(seen, [1]);
    }),

  "a child's failure is checked after the callbacks of what it has settled": () =>
    onThread(async () => {
      const [done, failed] = [deferred(), createGate()];
      const caught = done.promise.then(() => throws(() => child.join(), { message: "of child" }));
      const child = new Thread(() => {
        done.resolve();
        queueMicrotask(failed.open);
        throw new Error("of child");
      });
      failed.wait();
      await caught;
    }),

  async "a reaction that waits for a blocked thread does not starve the tasks of others"() {
    const [ready, added, gate] = [deferred(), createGate(), createGate()];
    new Thread(() => (ready.promise.then(id), added.open(), gate.wait()));
    added.wait();
    ready.resolve();
    for (const length of [1, 2000]) {
      const others = Array.from({ length }, deferred);
      let delivered = 0;
      const all = Promise.all(others.map(other => other.promise.then(() => delivered++)));
      new Thread(() => others.forEach(other => other.resolve())).join();
      for (let i = 0; i < 20; i++) await ready.promise;
      eq(delivered, 0);
      await all;
    }
    gate.open();
  },

  async "built-ins that wait for a promise of the program"() {
    const elsewhere = value => new Promise(resolve => setImmediate(() => new Thread(resolve, value)));
    await everywhere(async () => {
      const own = id();
      eq(await new Promise(resolve => callbackify(elsewhere)(1, () => resolve(id()))), own);
      async function* pass(chunks) {
        for await (const chunk of chunks) yield await elsewhere(chunk);
        eq(id(), own);
      }
      await pipeline(Readable.from(["", ""]), pass, process.stdout, { end: false });
    });
  },

  async "a download whose reader waits for another thread"() {
    using server = Bun.serve({ port: 0, fetch: () => new Response(Buffer.alloc(1e7)) });
    const writes = [];
    using _timer = setInterval(() => writes.shift()?.(), 1);
    let size = 0;
    const write = chunk => ((size += chunk.length), new Promise(resolve => writes.push(resolve)));
    await onThread(async url => (await fetch(url)).body.pipeTo(new WritableStream({ write })), server.url.href);
    eq(size, 1e7);
  },

  async "an error behind the await goes to the joiner"() {
    const source = deferred();
    const result = onThread(async () => {
      new Thread(source.resolve);
      await source.promise;
      throw new Error("late");
    });
    await rejects(result, { message: "late" });
  },
};

const name = process.argv[2];
if (name === "top-level await") {
  const [own, source, gate] = [id(), deferred(), createGate()];
  setImmediate(() => new Thread(() => (source.resolve(), gate.wait())));
  await source.promise;
  gate.open();
  eq(id(), own);
} else if (name) await cases[name]();
console.log(name ? "ok" : [...Object.keys(cases), "top-level await"].join("\n"));
