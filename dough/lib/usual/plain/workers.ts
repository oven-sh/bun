"use dough";
// A worker is a process that runs the same executable. It traps on what two threads would share.
import { EventEmitter } from "node:events";
import * as raw from "node:io/raw";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { outcomeOf, start } from "./child-start.ts";
import "./messages-of-node.ts";
import { portTo, receive } from "./messages.ts";
import { adopted } from "./net-sockets.ts";
import { packed, unpacked } from "./packing.ts";
import { environment, SHARE_ENV } from "./worker-facts.ts";

const MARK = "DOUGH_IS_A_WORKER", PARENT = 3, errors = require("internal/errors");

function framed(...parts) {
  const bytes = packed(parts), head = Buffer.alloc(4);
  head.writeUInt32LE(bytes.length);
  return Buffer.concat([head, bytes]);
}

function splitter(use) {
  let held = [], size = 0, wanted = 4, hasHead = false;
  return chunk => {
    held.push(chunk);
    for (size += chunk.length; size >= wanted; hasHead = !hasHead) {
      const all = Buffer.concat(held), part = all.subarray(0, wanted);
      [held, size] = [[all.subarray(wanted)], size - wanted];
      wanted = hasHead ? 4 : part.readUInt32LE(0);
      if (hasHead) use(...unpacked(part));
    }
  };
}

function sendNow(bytes) {
  for (let left = bytes; left.length > 0; ) {
    const count = raw.send(PARENT, left);
    if (count < 0) $$leave(1);
    if ((left = left.subarray(count)).length > 0) raw.poll([PARENT, 4], -1);
  }
}

function begin() {
  let first, waiting, isHeld = false;
  const port = portTo({ post: value => sendNow(framed("message", value)), hold: is => void (waiting.isWaitedFor = isHeld = is) });
  const take = splitter((kind, value) => (kind === "start" ? (first = value) : receive(port, { data: value })));
  const read = () => {
    const chunk = raw.receive(PARENT);
    if (typeof chunk !== "number" && chunk.length === 0) $$leave(1);
    if (typeof chunk !== "number") take(chunk);
  };
  const listen = () => void ((waiting = raw.watch(PARENT, false, () => (listen(), read()))).isWaitedFor = isHeld);
  delete process.env[MARK];
  raw.adopt(PARENT);
  while (first === undefined) raw.poll([PARENT, 1], -1), read();
  listen();
  for (const [key, value] of first.environment) environment.set(key, value);
  $$failsBy(e => {
    sendNow(framed("error", structuredClone(e), e instanceof Error && typeof e.code === "string" && { code: e.code }));
    process.exit(1);
  });
  return { ...first, port };
}

const me = process.env[MARK] === undefined ? undefined : begin();
export const isMainThread = me === undefined, parentPort = me?.port ?? null, workerData = me === undefined ? null : me.data, threadId = me?.id ?? 0, threadName = me?.name ?? "";
let count = 0;

export class Worker extends EventEmitter {
  #socket;
  #over;
  #pid;
  #id;
  #isStopped = false;
  #gone = Promise.withResolvers();
  stdin = null;
  stdout = new PassThrough();
  stderr = new PassThrough();

  constructor(file, options = {}) {
    super();
    if (typeof file !== "string" && !(file instanceof URL)) throw errors.ERR_INVALID_ARG_TYPE("filename", "of type string or an instance of URL", file);
    const { workerData: data, argv = [], env = process.env, name = "", transferList = [] } = options;
    $$check(isMainThread && !options.eval && !options.stdin && !options.stdout && !options.stderr && env !== SHARE_ENV && transferList.length === 0);
    if (typeof file === "string" && !/^(\.{0,2}\/|file:)/.test(file)) throw $$coded("TypeError", "ERR_WORKER_PATH", `The worker script or module filename must be an absolute path or a relative path starting with './' or '../'. Received ${JSON.stringify(file)}`);
    $$check((typeof file !== "string" || file.startsWith("file:") ? fileURLToPath(file) : file) === process.argv[1]);
    const first = framed("start", structuredClone({ data, id: count + 1, name, environment }));
    const { pid, ends } = start("/proc/self/exe", [process.argv[1], ...argv.map(it => `${it}`)], { env: { ...env, [MARK]: "1" }, stdio: [undefined, 1, 2, "pipe"] }), over = raw.follow(pid);
    [this.#pid, this.#id, this.#socket] = [pid, ++count, adopted(ends[PARENT], { allowHalfOpen: true })];
    this.#socket.on("error", () => {}).write(first);
    let left = 2, code;
    const end = () => {
      if (--left > 0) return;
      this.#id = -1;
      this.#socket.destroy();
      this.emit("exit", code);
      this.#gone.resolve(code);
    };
    const take = splitter((kind, value, more) => $$asTask(() => this.#isStopped || this.emit(kind, more ? Object.assign(value, more) : value)));
    $$asTask(() => this.emit("online"));
    this.#socket.on("data", take).on("close", () => $$asTask(end)).on("end", () => this.#socket.destroy());
    this.#over = raw.watch(over, false, () => {
      const [status] = outcomeOf(pid);
      raw.close(over);
      this.#over = undefined;
      $$check(status !== null || this.#isStopped);
      code = status ?? 1;
      end();
    });
  }

  postMessage(value, transfer) {
    const bytes = framed("message", structuredClone(value));
    $$check(!((transfer?.transfer ?? transfer)?.length > 0) || [...(transfer.transfer ?? transfer)].every(it => $$isUnshared(it) && $$detaches(it)));
    if (this.#socket.writable) this.#socket.write(bytes);
  }

  terminate() {
    if (this.#id < 0) return Promise.resolve();
    this.#isStopped = true;
    this.ref();
    if (this.#over !== undefined) raw.kill(this.#pid, 9);
    return this.#gone.promise;
  }

  ref() {
    this.#socket.ref();
    if (this.#over !== undefined) this.#over.isWaitedFor = true;
  }

  unref() {
    this.#socket.unref();
    if (this.#over !== undefined) this.#over.isWaitedFor = false;
  }

  get threadId() {
    return this.#id;
  }

  async [Symbol.asyncDispose]() {
    await this.terminate();
  }
}
