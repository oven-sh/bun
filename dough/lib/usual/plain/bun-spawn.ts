"use dough";
import * as raw from "node:io/raw";
import "./body-streams.ts";
import { numberOf, outcomeOf, run, start, which as find } from "./child-start.ts";
import { adopted } from "./net-sockets.ts";
import { ReadableStream } from "./stream-web-core.ts";

function prepared(cmd, options, usual) {
  const all = Array.isArray(cmd) ? { ...options, cmd } : cmd, given = ["stdin", "stdout", "stderr"].map((name, i) => all.stdio?.[i] ?? all[name] ?? usual[i]);
  if (!Array.isArray(all.cmd)) throw $$coded("TypeError", "ERR_INVALID_ARG_TYPE", "cmd must be an array");
  if (all.cmd.length === 0) throw $$coded("TypeError", "ERR_INVALID_ARG_TYPE", "cmd must not be empty");
  $$unheeded(all, "ipc terminal onDisconnect serialization lazy cgroup");
  $$check(!(all.stdio?.length > 3) && given.slice(1).every(it => typeof it !== "object"));
  const stdio = given.map((it, i) => (it === "inherit" ? i : it === "ignore" ? undefined : typeof it === "object" ? "pipe" : it)), args = all.cmd.map(it => `${it}`);
  return { ...all, env: all.env ?? $$firstVariables(), stdio, file: args[0], args: args.with(0, all.argv0 ?? args[0]), input: typeof given[0] === "object" ? given[0] : undefined, killSignal: numberOf(all.killSignal ?? 15) };
}

function readerOf(socket) {
  return new ReadableStream({
    start(it) {
      socket.on("data", chunk => it.enqueue(new Uint8Array(chunk)));
      socket.on("error", e => it.error(e));
      socket.on("end", () => it.close());
    },
    cancel: () => void socket.destroy(),
  });
}

function writerOf(socket) {
  const made = {
    write: chunk => (socket.write(chunk instanceof ArrayBuffer ? new Uint8Array(chunk) : chunk), Buffer.byteLength(chunk)),
    flush: () => (socket.writableLength === 0 ? 0 : new Promise(done => socket.write("", () => done(0)))),
    end: () => (socket.end(), socket.writableLength === 0 ? 0 : new Promise(done => socket.once("close", () => done(0)))),
    ref: () => void socket.ref(),
    unref: () => void socket.unref(),
    [Symbol.toStringTag]: "FileSink",
  };
  $$unlisted(made, "close start _getFd sinkId constructor");
  return made;
}

class Subprocess {
  #over;
  #outcome = [null, null];
  #streams;
  #made;

  constructor(options) {
    const { pid, ends } = start(options.file, options.args, options), sockets = ends.map((fd, i) => (fd === undefined ? undefined : adopted(fd, { readable: i > 0, writable: i === 0 }).on("error", () => {})));
    const { promise, resolve } = Promise.withResolvers(), over = raw.follow(pid), stop = () => this.kill(options.killSignal), timer = options.timeout > 0 ? setTimeout(stop, options.timeout).unref() : undefined;
    this.#made = { pid, exited: promise };
    this.#streams = sockets.map((it, i) => (it === undefined ? (options.stdio[i] === i ? undefined : options.stdio[i]) : i > 0 ? readerOf(it) : options.input === undefined ? writerOf(it) : undefined));
    if (options.input !== undefined) (options.input instanceof Response || options.input instanceof Request ? options.input : new Response(options.input)).bytes().then(bytes => sockets[0].end(bytes));
    options.signal?.addEventListener("abort", stop);
    this.#over = raw.watch(over, false, () => {
      const [code, signal] = (this.#outcome = outcomeOf(pid));
      raw.close(over);
      this.#over = undefined;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", stop);
      sockets[0]?.destroy();
      resolve(code ?? 128 + numberOf(signal));
      if (options.onExit) $$asTask(() => options.onExit(this, code, signal, undefined));
    });
  }

  kill(signal = 15) {
    const number = numberOf(signal);
    if (this.#over !== undefined) raw.kill(this.pid, number);
  }

  ref() {
    if (this.#over !== undefined) this.#over.isWaitedFor = true;
  }

  unref() {
    if (this.#over !== undefined) this.#over.isWaitedFor = false;
  }

  get pid() {
    return this.#made.pid;
  }

  get exited() {
    return this.#made.exited;
  }

  get stdin() {
    return this.#streams[0];
  }

  get stdout() {
    return this.#streams[1];
  }

  get stderr() {
    return this.#streams[2];
  }

  get exitCode() {
    return this.#outcome[0];
  }

  get signalCode() {
    return this.#outcome[1];
  }

  get killed() {
    return this.#over === undefined;
  }

  async [Symbol.asyncDispose]() {
    this.kill();
    await this.exited;
  }
}

delete Subprocess.prototype.constructor;
Object.defineProperty(Subprocess.prototype, Symbol.toStringTag, { value: "Subprocess", configurable: true });
$$unlisted(Subprocess.prototype, "connected disconnect readable resourceUsage send stdio terminal writable");

export function spawn(cmd, options) {
  return new Subprocess(prepared(cmd, options, ["ignore", "pipe", "inherit"]));
}

export function spawnSync(cmd, options) {
  const all = prepared(cmd, options, ["ignore", "pipe", "pipe"]), made = start(all.file, all.args, all), input = all.input && $$wholeBody(new Response(all.input));
  const { outcome: [exitCode, signalCode], output, why } = run(made, { ...all, input }), resourceUsage = {};
  $$unlisted(resourceUsage, "contextSwitches cpuTime maxRSS messages ops shmSize signalCount swapCount");
  const limits = { ...(all.timeout > 0 && { exitedDueToTimeout: why === "ETIMEDOUT" }), ...(all.maxBuffer !== undefined && { exitedDueToMaxBuffer: why === "ENOBUFS" }) };
  return { exitCode, ...(signalCode !== null && { signalCode }), stdout: output[1] ?? undefined, stderr: output[2] ?? undefined, success: exitCode === 0, resourceUsage, ...limits, pid: made.pid };
}

export function which(name, options) {
  return find(`${name}`, options?.PATH, options?.cwd);
}
