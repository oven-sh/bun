import { bunEnv, bunExe, tempDir } from "harness";
import type { BroadcastChannelEventMap } from "node:worker_threads";
import util from "util";

test("postMessage results in correct event", done => {
  let c1 = new BroadcastChannel("eventType");
  let c2 = new BroadcastChannel("eventType");

  c2.onmessage = e => {
    expect(e).toBeInstanceOf(MessageEvent);
    expect(e.target).toBe(c2);
    expect(e.type).toBe("message");
    expect(e.origin).toBe("");
    expect(e.data).toBe("hello world");
    expect(e.source).toBe(null);
    c1.close();
    c2.close();
    done();
  };

  c1.postMessage("hello world");
});

test("broadcast channel properties", () => {
  let c1 = new BroadcastChannel("props");
  expect(c1.name).toBe("props");
  expect(c1.onmessage).toBe(null);
  expect(c1.onmessageerror).toBe(null);
  expect(c1.close).toBeInstanceOf(Function);
  expect(c1.postMessage).toBeInstanceOf(Function);
  expect(c1.ref).toBeInstanceOf(Function);
  expect(c1.unref).toBeInstanceOf(Function);
  c1.close();
});

test("ref() and unref() return the channel", () => {
  const channel = new BroadcastChannel("chain");
  expect(channel.unref()).toBe(channel);
  expect(channel.ref()).toBe(channel);
  channel.close();
  expect(channel.ref()).toBe(channel);
});

test("broadcast channel worker wait", done => {
  var worker = new Worker(new URL("broadcast-channel-worker-simple.ts", import.meta.url).href);
  worker.ref();
  Bun.sleepSync(500);
  var bc = new BroadcastChannel("sleep");
  bc.onmessage = e => {
    expect(e.data).toBe("done!");
    bc.close();
    worker.unref();
    done();
  };
  bc.postMessage("rise and shine!");
});

test("messages are delivered in port creation order", done => {
  let c1 = new BroadcastChannel("order");
  let c2 = new BroadcastChannel("order");
  let c3 = new BroadcastChannel("order");

  let events: BroadcastChannelEventMap["message"][] = [];
  let doneCount = 0;
  let handler = (e: BroadcastChannelEventMap["message"]) => {
    events.push(e);
    if (e.data == "done") {
      doneCount++;
      if (doneCount == 2) {
        expect(events.length).toBe(6);
        expect(events[0].target).toBe(c2);
        expect(events[0].data).toBe("from c1");
        expect(events[1].target).toBe(c3);
        expect(events[1].data).toBe("from c1");
        expect(events[2].target).toBe(c1);
        expect(events[2].data).toBe("from c3");
        expect(events[3].target).toBe(c2);
        expect(events[3].data).toBe("from c3");
        expect(events[4].target).toBe(c1);
        expect(events[4].data).toBe("done");
        expect(events[5].target).toBe(c3);
        expect(events[5].data).toBe("done");
        c1.close();
        c2.close();
        c3.close();
        done();
      }
    }
  };

  c1.onmessage = handler;
  c2.onmessage = handler;
  c3.onmessage = handler;

  c1.postMessage("from c1");
  c3.postMessage("from c3");
  c2.postMessage("done");
});

test("messages aren't deliverd to a closed port.", done => {
  let c1 = new BroadcastChannel("closed");
  let c2 = new BroadcastChannel("closed");
  let c3 = new BroadcastChannel("closed");

  c2.onmessage = () => {
    expect().fail();
  };
  c2.close();
  c3.onmessage = () => {
    c1.close();
    c3.close();
    done();
  };
  c1.postMessage("test");
});

test("close broadcast channel and create another with the same name", done => {
  let c1 = new BroadcastChannel("close-and-create");
  c1.close();
  let c2 = new BroadcastChannel("close-and-create");
  let c3 = new BroadcastChannel("close-and-create");
  c2.onmessage = e => {
    expect(e.data).toBe("done");
    c2.close();
    c3.close();
    done();
  };
  c3.postMessage("done");
});

test("messages aren't delivered to a port closed after calling postMessage.", done => {
  let c1 = new BroadcastChannel("closed");
  let c2 = new BroadcastChannel("closed");
  let c3 = new BroadcastChannel("closed");

  c2.onmessage = () => expect().fail();
  c3.onmessage = () => {
    c1.close();
    c3.close();
    done();
  };
  c1.postMessage("test");
  c2.close();
});

test("closing and creating channels during message delivery works correctly.", done => {
  let c1 = new BroadcastChannel("create-in-onmessage");
  let c2 = new BroadcastChannel("create-in-onmessage");

  c2.onmessage = e => {
    expect(e.data).toBe("first");
    c2.close();
    let c3 = new BroadcastChannel("create-in-onmessage");
    c3.onmessage = event => {
      expect(event.data).toBe("done");
      c1.close();
      c3.close();
      done();
    };
    c1.postMessage("done");
  };
  c1.postMessage("first");
  c2.postMessage("second");
});

test("Closing a channel in onmessage prevents already queued tasks from firing onmessage events", done => {
  let c1 = new BroadcastChannel("close-in-onmessage");
  let c2 = new BroadcastChannel("close-in-onmessage");
  let c3 = new BroadcastChannel("close-in-onmessage");

  let events: string[] = [];
  c1.onmessage = e => events.push("c1: " + e.data);
  c2.onmessage = e => events.push("c2: " + e.data);
  c3.onmessage = e => events.push("c3: " + e.data);

  // c2 closes itself when it receives the first message
  c2.addEventListener("message", e => {
    c2.close();
  });

  c3.addEventListener("message", e => {
    if (e.data == "done") {
      expect(events).toEqual(["c2: first", "c3: first", "c3: done"]);
      c1.close();
      c3.close();
      done();
    }
  });
  c1.postMessage("first");
  c1.postMessage("done");
});

test("broadcast channel used with workers", async () => {
  const batchSize = 1;
  for (let total = 0; total < 100; total++) {
    let bc = new BroadcastChannel("hello test");

    let promises: Promise<void>[] = [];
    let resolveFns: (() => void)[] = [];

    for (var i = 0; i < batchSize; i++) {
      const { promise, resolve } = Promise.withResolvers<void>();
      promises.push(promise);
      resolveFns.push(resolve);
    }
    bc.onmessage = e => {
      expect(e).toBeInstanceOf(MessageEvent);
      expect(e.target).toBe(bc);
      expect(e.data).toBe("hello from worker");
      const resolve = resolveFns.shift();
      if (resolve) {
        resolve();
      } else {
        console.warn("resolve fn not found");
      }
      console.count("resolve fn called");
    };

    for (let i = 0; i < batchSize; i++) {
      new Worker(new URL("./broadcast-channel-worker.ts", import.meta.url).href);
    }

    await Promise.all(promises);
    bc.close();
    console.count("Batch complete");
  }
}, 99999);

test("objects posted to channels in two workers", async () => {
  using dir = tempDir("broadcast-channel-two-workers", {
    "main.mjs": `import { Worker, isMainThread, parentPort } from "node:worker_threads";
      const bc = new BroadcastChannel("objects");
      if (isMainThread) {
        const workers = [new Worker(new URL(import.meta.url)), new Worker(new URL(import.meta.url))];
        await Promise.all(workers.map(w => new Promise(r => w.once("message", r))));
        for (let r = 0; r < 50; r++) {
          bc.postMessage([{ ["key" + r]: r }]);
          bc.postMessage({ ["obj" + r]: r });
        }
        bc.postMessage("end");
        const counts = await Promise.all(workers.map(w => new Promise(r => w.once("message", r))));
        console.log(counts.join(" "));
        bc.close();
        await Promise.all(workers.map(w => w.terminate()));
      } else {
        const seen = {};
        bc.onmessage = e => {
          if (e.data === "end") {
            bc.close();
            Bun.gc(true);
            parentPort.postMessage(Object.keys(seen).length);
            return;
          }
          for (const obj of Array.isArray(e.data) ? e.data : [e.data]) for (const k in obj) seen[k] = obj[k];
        };
        parentPort.postMessage("ready");
      }`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.mjs"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe("100 100");
  expect(exitCode).toBe(0);
});

// A message shares a long string with its receivers: the sender and every receiver hold the same string. The first
// thread that names a property with it makes that string the atom of the process, in place, at any moment of what
// the other threads do with it. Here the sender registers a File that has the string as its name.
test("a string that a channel shares with two Workers names a property in every thread", async () => {
  using dir = tempDir("broadcast-channel-one-string", {
    "main.mjs": `import { jscDescribe } from "bun:jsc";
      import { resolveObjectURL } from "node:buffer";
      import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

      const ROUNDS = 400, RECEIVERS = 2;
      // state[0]: how often a receiver has named a property with a message. state[1]: how often that came out wrong.
      const NAMED = 0, WRONG = 1;
      const channel = new BroadcastChannel("one string");
      if (isMainThread) {
        const state = new Int32Array(new SharedArrayBuffer(8));
        const workers = Array.from({ length: RECEIVERS }, () => new Worker(new URL(import.meta.url), { workerData: state }));
        const failed = Promise.withResolvers();
        for (const worker of workers) worker.on("error", failed.reject);
        const ready = workers.map(worker => new Promise(resolve => worker.once("message", resolve)));
        await Promise.race([failed.promise, Promise.all(ready)]);
        const isAtom = string => jscDescribe(string).startsWith("String (atomic)");
        // Long enough that a message shares the string and does not copy it.
        const narrow = Buffer.alloc(1024, "a").toString();
        const wide = Buffer.alloc(1024, String.fromCharCode(0x4e2d), "utf16le").toString("utf16le");
        let atomsBefore = 0, atomsAfter = 0, wrong = 0;
        for (let round = 0; round < ROUNDS; round++) {
          // Made by join(): once this code is compiled, a concatenation that also names a property is an atom from the start.
          const text = [round % 2 ? wide : narrow, round, "of", process.pid].join(" ");
          if (isAtom(text)) atomsBefore++;
          // The File has the string as its name before the receivers get it. They name a property with it while it is registered.
          const file = new File(["x"], text);
          channel.postMessage(text);
          let url = URL.createObjectURL(file);
          for (let calls = 1; Atomics.load(state, NAMED) < RECEIVERS * (round + 1); calls++) {
            URL.revokeObjectURL(url);
            url = URL.createObjectURL(file);
            // The events of the Workers run now and then, so that an error of one ends this loop.
            if (calls % 4096 === 0) await Promise.race([failed.promise, new Promise(resolve => setImmediate(resolve))]);
          }
          // Only the receivers have named a property with it, and it is the atom in this thread too.
          if (isAtom(text)) atomsAfter++;
          const own = {};
          own[text] = round;
          if (own[text] !== round || Object.keys(own)[0] !== text || resolveObjectURL(url).name !== text) wrong++;
          URL.revokeObjectURL(url);
        }
        console.log(JSON.stringify({ rounds: ROUNDS, atomsBefore, atomsAfter, wrong: wrong + Atomics.load(state, WRONG) }));
        channel.close();
        await Promise.all(workers.map(worker => worker.terminate()));
      } else {
        const state = workerData;
        let round = 0;
        channel.onmessage = ({ data }) => {
          // Another moment of the sender's call each time.
          for (let wait = (round % 16) << (round >> 4) % 6; wait > 0; wait--) Atomics.load(state, NAMED);
          const table = {};
          table[data] = round;
          const isRight = table[data] === round && Object.keys(table)[0] === data && data.endsWith(" " + round + " of " + process.pid);
          if (!isRight) Atomics.add(state, WRONG, 1);
          round++;
          Atomics.add(state, NAMED, 1);
        };
        parentPort.postMessage("ready");
      }`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.mjs"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe('{"rounds":400,"atomsBefore":0,"atomsAfter":400,"wrong":0}');
  expect(exitCode).toBe(0);
});

test("user options are forwarded through custom inspect", () => {
  const bc = new BroadcastChannel("hello");
  expect(util.inspect(bc, { compact: true, breakLength: 2 })).toBe(
    "BroadcastChannel { name:\n   'hello',\n  active:\n   true }",
  );
});

test("custom inspect handles options with numeric keys", () => {
  const bc = new BroadcastChannel("hello");
  bc.unref();
  const inspectCustom = bc[Symbol.for("nodejs.util.inspect.custom")];
  const opts = { 0: "a", 1: "b", depth: 2 };
  expect(inspectCustom.call(bc, 2, opts, util.inspect)).toBe("BroadcastChannel { name: 'hello', active: true }");
  bc.close();
});

const collect = (create: string) => `
  (() => { for (let i = 0; i < 20; i++) ${create}; })();
  Bun.gc(true);
  if (require("bun:jsc").heapStats().objectTypeCounts.BroadcastChannel >= 20) console.log("nothing was collected");`;
test.concurrent.each([
  ["a closed channel does not", `const channel = new BroadcastChannel("x"); channel.close(); channel.ref();`, ""],
  ["an open channel that was collected does", collect(`new BroadcastChannel("x")`), "alive\n"],
  ["an open channel that was collected with unref() does not", collect(`new BroadcastChannel("x").unref()`), ""],
  [
    "an open channel of a realm that was collected does not",
    `let realm = new ShadowRealm();
     realm.evaluate('new BroadcastChannel("x"); 0');
     realm = null;
     Bun.gc(true);`,
    "",
  ],
])("%s keep the process alive", async (_, code, expected) => {
  const whenAlive = expected ? `setTimeout(() => (console.log("alive"), process.exit()), 1).unref();` : "";
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code + whenAlive], env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: expected, stderr: "", exitCode: 0 });
});

test.concurrent("a message is not delivered in a realm that is dead and has yet to be swept", async () => {
  const code = `
    const sender = new BroadcastChannel("x");
    const receiver = new BroadcastChannel("x");
    // The first few cells of a class are swept at once.
    for (const count of [24, 24, 16, 32]) {
      let realms = Array.from({ length: count }, () => new ShadowRealm());
      for (const realm of realms) realm.evaluate('new BroadcastChannel("x").unref(); 0');
      realms = null;
      await new Promise(resolve => setImmediate(resolve));
      require("bun:jsc").fullGC();
      for (const message of [1, 2]) {
        await new Promise(resolve => ((receiver.onmessage = resolve), sender.postMessage(message)));
      }
    }
    sender.close();
    receiver.close();
    console.log("done");`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", code], env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
});
