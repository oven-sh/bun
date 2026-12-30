import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

test("Worker from a Blob", async () => {
  const worker = new Worker(
    URL.createObjectURL(
      new Blob(
        [
          `self.onmessage = e => {
            self.postMessage(e.data);
          };`,
        ],
        { type: "application/javascript" },
      ),
    ),
  );

  const result = await new Promise(resolve => {
    worker.onmessage = e => {
      worker.onmessage = () => {};
      resolve(e.data);
    };
    worker.postMessage("hello");
  });

  expect(result).toBe("hello");
});

test("TypeScript Worker from a Blob", async () => {
  const worker = new Worker(
    URL.createObjectURL(
      new File(
        [
          `
            export function supportsTypescript(): boolean {
              return true;
            }

            self.onmessage = e => {
              self.postMessage(supportsTypescript() ? e.data : "typescript not supported" );
            };
            `,
        ],
        "worker.ts",
      ),
    ),
  );

  const result = await new Promise(resolve => {
    worker.onmessage = e => {
      worker.onmessage = () => {};
      resolve(e.data);
    };
    worker.postMessage("i support typescript");
  });

  expect(result).toBe("i support typescript");
});

test("Worker from a blob errors on invalid blob", async () => {
  const { promise, reject } = Promise.withResolvers();
  const worker = new Worker("blob:i dont exist!");
  worker.addEventListener("error", e => reject(e.message));
  expect(promise).rejects.toBe('BuildMessage: Could not find the entry point "blob:i dont exist!"');
});

test("Revoking an object URL after a Worker is created before it loads should throw an error", async () => {
  const blob = new Blob([`self.postMessage("I survived. I should not have survived. That is a bug.");`], {
    type: "application/javascript",
  });

  // This is inherently kind of racy.
  // So we try a few times to make sure it's not just a fluke.
  for (let attempt = 0; attempt < 10; attempt++) {
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    URL.revokeObjectURL(url);

    try {
      const result = await new Promise((resolve, reject) => {
        worker.onmessage = reject;
        worker.onerror = resolve;
      });
      expect(result).toBeInstanceOf(ErrorEvent);
      expect((result as ErrorEvent).message).toBe("BuildMessage: Blob URL is missing");
      break;
    } catch (e) {
      if (attempt === 9) {
        throw e;
      }
    }
  }
});

test("Worker on a revoked blob still works", async () => {
  const blob = new Blob(
    [
      `self.onmessage = e => {
        self.postMessage(e.data);
      };`,
    ],
    { type: "application/javascript" },
  );

  const url = URL.createObjectURL(blob);
  const worker = new Worker(url);

  const result = await new Promise(resolve => {
    worker.onmessage = e => {
      worker.onmessage = () => {};
      resolve(e.data);
    };
    worker.postMessage("hello");
  });
  expect(result).toBe("hello");

  const revoked = await new Promise(resolve => {
    URL.revokeObjectURL(url);
    worker.onmessage = e => {
      worker.onmessage = () => {};
      resolve(e.data);
    };
    worker.postMessage("revoked.");
  });

  expect(revoked).toBe("revoked.");
});

test("Response.blob() does not change the type of a Blob that another thread reads through an object URL", async () => {
  using dir = tempDir("worker-blob-type", {
    "main.mjs": `
      // None of these is in the MIME table, so each one is its own heap allocation.
      const types = Array.from({ length: 8 }, (_, i) => "x-race/t" + i + "-" + Buffer.alloc(1024 + i * 37, "a").toString());
      const blob = new Blob(["hello"]);
      const url = URL.createObjectURL(blob);
      const state = new Int32Array(new SharedArrayBuffer(4)); // [0] the main thread is done

      const worker = new Worker(new URL("./worker.mjs", import.meta.url));
      const ready = Promise.withResolvers();
      const done = Promise.withResolvers();
      worker.onmessage = ({ data }) => (data === "ready" ? ready : done).resolve(data);
      worker.onerror = event => {
        ready.reject(event.error ?? event.message);
        done.reject(event.error ?? event.message);
      };
      worker.postMessage({ url, shared: state.buffer });
      await ready.promise;

      // The Worker reads while this loop runs, and stops when it ends.
      for (let i = 0; i < 200; i++) {
        new Response(blob, { headers: { "content-type": types[i % types.length] } }).blob();
      }
      Atomics.store(state, 0, 1);

      console.log(JSON.stringify({ ...(await done.promise), type: blob.type }));
      URL.revokeObjectURL(url);
      worker.terminate();
    `,
    "worker.mjs": `
      import { resolveObjectURL } from "node:buffer";

      self.onmessage = ({ data: { url, shared } }) => {
        const state = new Int32Array(shared);
        const blob = resolveObjectURL(url);
        let unexpected = blob.type === "" ? 0 : 1;
        self.postMessage("ready");
        while (Atomics.load(state, 0) === 0) {
          if (blob.type !== "") unexpected++;
        }
        self.postMessage({ unexpected });
      };
    `,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.mjs"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe(JSON.stringify({ unexpected: 0, type: "" }));
  expect(exitCode).toBe(0);
});

test("object URL created in one worker is usable and revocable across threads", async () => {
  using dir = tempDir("worker-object-url", {
    "main.mjs": `import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
      if (isMainThread) {
        const a = new Worker(new URL(import.meta.url), { workerData: "a" });
        const b = new Worker(new URL(import.meta.url), { workerData: "b" });
        a.on("message", urls => b.postMessage(urls));
        b.on("message", result => { console.log(JSON.stringify(result)); a.postMessage("revoke"); });
        a.on("exit", code => { console.log("a exited", code); b.terminate(); });
      } else if (workerData === "a") {
        const urls = [];
        globalThis.files = [];
        for (let i = 0; i < 100; i++) {
          const f = new File(["x"], "nm" + i + Math.random().toString(36).slice(2));
          f.name;
          files.push(f);
          urls.push(URL.createObjectURL(f));
        }
        parentPort.postMessage(urls);
        parentPort.on("message", () => {
          for (const url of urls) URL.revokeObjectURL(url);
          globalThis.files = null;
          Bun.gc(true);
          Bun.gc(true);
          process.exit(0);
        });
      } else {
        parentPort.on("message", async urls => {
          let count = 0, ok = true;
          for (const url of urls) {
            const blob = await (await fetch(url)).blob();
            const o = {};
            o[blob.name] = 1; // use the name as a property key on this thread
            ok &&= blob.name.startsWith("nm");
            count++;
          }
          Bun.gc(true);
          Bun.gc(true);
          parentPort.postMessage({ count, ok });
          setInterval(() => {}, 1000); // stay alive while "a" drops the last references
        });
      }
      `,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.mjs"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe('{"count":100,"ok":true}\na exited 0');
  expect(exitCode).toBe(0);
});

// Every thread that resolves an object URL holds the name of its File, the same string. The first thread that names a
// property with it makes that string the atom of the process, at any moment of another thread's createObjectURL().
test("URL.createObjectURL() of a File while another thread names a property with the name of the File", async () => {
  using dir = tempDir("worker-object-url-name", {
    "main.mjs": `import { jscDescribe } from "bun:jsc";
      import { resolveObjectURL } from "node:buffer";
      import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

      const COUNT = 1000;
      // turn[0]: the files up to this one are being registered again. turn[1]: the names up to this one are property keys.
      const REGISTERING = 0, NAMED = 1;
      if (isMainThread) {
        const turn = new Int32Array(new SharedArrayBuffer(8));
        const files = Array.from({ length: COUNT }, (_, i) => new File(["x"], "name " + i + " of " + process.pid));
        const urls = files.map(file => URL.createObjectURL(file));
        const worker = new Worker(new URL(import.meta.url), { workerData: { turn, urls } });
        const ready = Promise.withResolvers(), result = Promise.withResolvers();
        worker.on("error", error => {
          ready.reject(error);
          result.reject(error);
        });
        worker.on("message", data => (data === "ready" ? ready : result).resolve(data));
        await ready.promise;
        const isAtom = string => jscDescribe(string).startsWith("String (atomic)");
        // The Worker has every name now. It names a property with one while this thread registers that file again.
        let atomsBefore = 0, atomsAfter = 0;
        const again = [];
        for (let i = 0; i < COUNT; i++) {
          if (isAtom(files[i].name)) atomsBefore++;
          Atomics.store(turn, REGISTERING, i + 1);
          Atomics.notify(turn, REGISTERING);
          let url = URL.createObjectURL(files[i]);
          for (let calls = 1; Atomics.load(turn, NAMED) <= i; calls++) {
            URL.revokeObjectURL(url);
            url = URL.createObjectURL(files[i]);
            // The events of the Worker run now and then, so that an error of it ends this loop.
            if (calls % 4096 === 0) await Promise.race([result.promise, new Promise(resolve => setImmediate(resolve))]);
          }
          // Only the Worker has named a property with it, and it is the atom in this thread too.
          if (isAtom(files[i].name)) atomsAfter++;
          again.push(url);
        }
        const own = {};
        for (let i = 0; i < COUNT; i++) own[resolveObjectURL(again[i]).name] = i;
        const wrongHere = files.filter((file, i) => own["name " + i + " of " + process.pid] !== i || own[file.name] !== i);
        const { named, wrong } = await result.promise;
        const keys = Object.keys(own).length;
        console.log(JSON.stringify({ named, atomsBefore, atomsAfter, keys, wrong: wrong + wrongHere.length }));
        for (const url of urls.concat(again)) URL.revokeObjectURL(url);
        await worker.terminate();
      } else {
        const { turn, urls } = workerData;
        const names = urls.map(url => resolveObjectURL(url).name);
        const table = {};
        parentPort.postMessage("ready");
        for (let i = 0; i < names.length; i++) {
          // The notify() for the file before can come late.
          while (Atomics.load(turn, REGISTERING) === i) Atomics.wait(turn, REGISTERING, i);
          // Another moment of the other thread's call each time.
          for (let wait = (i % 16) << (i >> 4) % 6; wait > 0; wait--) Atomics.load(turn, REGISTERING);
          table[names[i]] = i;
          Atomics.store(turn, NAMED, i + 1);
        }
        const wrong = names.filter((name, i) => table[name] !== i || table["name " + i + " of " + process.pid] !== i);
        parentPort.postMessage({ named: Object.keys(table).length, wrong: wrong.length });
      }
      `,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.mjs"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe('{"named":1000,"atomsBefore":0,"atomsAfter":1000,"keys":1000,"wrong":0}');
  expect(exitCode).toBe(0);
});
