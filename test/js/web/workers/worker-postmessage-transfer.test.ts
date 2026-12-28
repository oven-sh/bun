// Worker-side self.postMessage(message, transfer) overload resolution.
//
// jsFunctionPostMessage() must accept both postMessage(msg, [transferable]) and
// postMessage(msg, { transfer: [transferable] }) just like the parent-side
// Worker#postMessage / MessagePort#postMessage do. Previously the array form
// was treated as an options object whose .transfer is undefined, so buffers
// were cloned (not detached) and MessagePorts failed to serialize.
//
// https://github.com/oven-sh/bun/issues/18705
// https://github.com/oven-sh/bun/issues/23294
// https://github.com/oven-sh/bun/issues/15931

import { describe, expect, test } from "bun:test";
import { Worker as NodeWorker } from "node:worker_threads";

describe("self.postMessage transfer list", () => {
  async function roundtrip(body: string, expectedMessages: number) {
    const url = URL.createObjectURL(new Blob([body]));
    const worker = new Worker(url);
    try {
      const results: any[] = [];
      const { promise, resolve, reject } = Promise.withResolvers<any[]>();
      worker.onerror = e => reject(e.error ?? e.message ?? e);
      worker.onmessage = e => {
        results.push(e.data);
        if (results.length === expectedMessages) resolve(results);
      };
      return await promise;
    } finally {
      worker.terminate();
      URL.revokeObjectURL(url);
    }
  }

  test("postMessage(msg, [ArrayBuffer]) transfers and detaches the buffer", async () => {
    const results = await roundtrip(
      `
        const buf = new ArrayBuffer(16);
        new Uint8Array(buf).fill(7);
        self.postMessage(buf, [buf]);
        self.postMessage({ detached: buf.byteLength === 0 });
      `,
      2,
    );
    expect(results[0]).toBeInstanceOf(ArrayBuffer);
    expect(results[0].byteLength).toBe(16);
    expect(new Uint8Array(results[0])[0]).toBe(7);
    expect(results[1]).toEqual({ detached: true });
  });

  test("postMessage(msg, { transfer: [ArrayBuffer] }) transfers and detaches the buffer", async () => {
    const results = await roundtrip(
      `
        const buf = new ArrayBuffer(16);
        self.postMessage(buf, { transfer: [buf] });
        self.postMessage({ detached: buf.byteLength === 0 });
      `,
      2,
    );
    expect(results[0]).toBeInstanceOf(ArrayBuffer);
    expect(results[0].byteLength).toBe(16);
    expect(results[1]).toEqual({ detached: true });
  });

  // https://html.spec.whatwg.org/multipage/workers.html#dom-dedicatedworkerglobalscope-postmessage
  // The transfer list is a WebIDL sequence<object>: an invalid entry throws a
  // TypeError before serialization, so nothing in the list gets detached.
  test("postMessage(msg, [ArrayBuffer, null]) throws TypeError and detaches nothing", async () => {
    const results = await roundtrip(
      `
        const buf = new ArrayBuffer(16);
        let name = "no throw";
        try {
          self.postMessage(buf, [buf, null]);
        } catch (err) {
          name = err.constructor.name;
        }
        self.postMessage({ name, byteLength: buf.byteLength });
      `,
      1,
    );
    expect(results[0]).toEqual({ name: "TypeError", byteLength: 16 });
  });

  test("postMessage(msg, invalidOptions) throws TypeError", async () => {
    const results = await roundtrip(
      `
        const names = [];
        for (const options of [42, "abc", { transfer: 42 }, { transfer: [null] }]) {
          try {
            self.postMessage("x", options);
            names.push("no throw");
          } catch (err) {
            names.push(err.constructor.name);
          }
        }
        self.postMessage(names);
      `,
      1,
    );
    expect(results[0]).toEqual(["TypeError", "TypeError", "TypeError", "TypeError"]);
  });

  // Serializing the message runs the getter, which closes a port that is in the
  // transfer list. The transfer then fails as a whole: DataCloneError, with the
  // buffer listed ahead of the port still intact (it used to be detached before
  // the port was rejected).
  test("postMessage with a listed port closed during serialization detaches nothing", async () => {
    const results = await roundtrip(
      `
        const { port1 } = new MessageChannel();
        const buf = new ArrayBuffer(16);
        const message = {
          buf,
          get closeIt() {
            port1.close();
            return 1;
          },
          port1,
        };
        let name = "no throw";
        try {
          self.postMessage(message, [buf, port1]);
        } catch (err) {
          name = err.name;
        }
        self.postMessage({ name, byteLength: buf.byteLength });
      `,
      1,
    );
    expect(results[0]).toEqual({ name: "DataCloneError", byteLength: 16 });
  });

  test("postMessage(msg, [MessagePort]) transfers the port", async () => {
    // Don't reuse roundtrip() here: it terminates the worker as soon as the
    // first message lands, which can race the port-channel delivery. Keep the
    // worker alive until the transferred port has received its message.
    const url = URL.createObjectURL(
      new Blob([
        `
          const { port1, port2 } = new MessageChannel();
          // Queue the message into port1's buffer *before* transferring it so
          // it travels with the port regardless of worker-teardown timing.
          port2.postMessage("via-port");
          try {
            self.postMessage(port1, [port1]);
          } catch (err) {
            self.postMessage({ err: String(err) });
          }
        `,
      ]),
    );
    const worker = new Worker(url);
    try {
      const first = await new Promise<any>((resolve, reject) => {
        worker.onerror = e => reject(e.error ?? e.message ?? e);
        worker.onmessage = e => resolve(e.data);
      });
      expect(first).toBeInstanceOf(MessagePort);
      const received = await new Promise<string>(resolve => {
        first.onmessage = (e: MessageEvent) => resolve(e.data);
      });
      expect(received).toBe("via-port");
      first.close();
    } finally {
      worker.terminate();
      URL.revokeObjectURL(url);
    }
  });
});

// Parent-side Worker#postMessage: same rule as above, observed directly on the caller's
// buffer. The message is serialized (and the transfer list applied) whether or not the
// worker has started, so the worker body can be empty.
describe("Worker#postMessage transfer list", () => {
  test("a listed port closed during serialization fails the transfer without detaching the buffer", () => {
    const url = URL.createObjectURL(new Blob([""]));
    const worker = new Worker(url);
    const { port1, port2 } = new MessageChannel();
    try {
      const buf = new ArrayBuffer(16);
      const message = {
        buf,
        get closeIt() {
          port1.close();
          return 1;
        },
        port1,
      };
      let name = "no throw";
      try {
        worker.postMessage(message, [buf, port1]);
      } catch (err) {
        name = (err as Error).name;
      }
      expect({ name, byteLength: buf.byteLength }).toEqual({ name: "DataCloneError", byteLength: 16 });
    } finally {
      worker.terminate();
      URL.revokeObjectURL(url);
      port2.close();
    }
  });
});

test("a Worker that is terminated while it reads a transfer list catches nothing", async () => {
  const caught = new Int32Array(new SharedArrayBuffer(4));
  const source = `
    const { parentPort, workerData } = require("node:worker_threads");
    const transfer = new Set();
    structuredClone(1, { transfer });
    parentPort.postMessage(0);
    for (;;) try { structuredClone(1, { transfer }) } catch { workerData[0] = 1 }`;
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      await using worker = new NodeWorker(source, { eval: true, workerData: caught });
      await new Promise((resolve, reject) => {
        worker.on("message", resolve).on("error", reject);
        worker.on("exit", code => reject(new Error(`exited with ${code}`)));
      });
      await worker.terminate();
    }),
  );
  expect(caught[0]).toBe(0);
});
