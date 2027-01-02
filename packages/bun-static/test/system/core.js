import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, parse } from "node:url";
import { promisify } from "node:util";
import { checkpoint, log } from "./common.js";

const storage = new AsyncLocalStorage();
const via = start => new Promise(resolve => start(() => resolve(storage.getStore())));
const ways = [setTimeout, setImmediate, process.nextTick, queueMicrotask, f => Promise.resolve().then(f)];
const pending = [1, 2].map(n => storage.run(n, async () => [await Promise.all(ways.map(via)), storage.getStore()]));
const bound = storage.run("bound", () => AsyncResource.bind(() => storage.getStore()));
storage.run("engine", checkpoint);
log(await Promise.all(pending), bound(), storage.getStore(), await Promise.all(ways.map(via)));
log(storage.run(1, () => [storage.exit(() => storage.getStore()), storage.getStore()]));

const chunks = [];
await pipeline(Readable.from(["a", "b"]), new Writable({ write: (x, _, done) => (chunks.push(`${x}`), done()) }));
log(chunks, (await import("node:stream")).Readable === Readable, process.getBuiltinModule("url").parse === parse);
log(fileURLToPath("file:///a%20b"), await promisify(done => done(null, 1))());
log(Object.keys(Object.getOwnPropertyDescriptor(globalThis, "reportError")));

if (process.env.ENGINE_AT)
  log(
    await storage.run(3, () => via(f => require("node:crypto").scrypt("a", "b", 1, { N: 2 }, f))),
    storage.getStore(),
  );
